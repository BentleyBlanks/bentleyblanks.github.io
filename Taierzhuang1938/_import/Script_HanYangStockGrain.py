"""Reproject the scanned walnut onto the finished display mesh at the rear crest."""

from hashlib import sha256
from io import BytesIO
from pathlib import Path

import moderngl
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

from Script_HanYangWearAndEdges import AtlasImage, Bake, TimberTextures, WoodBake


MASK_VERTEX = """#version 330
in vec2 uv;
in vec3 point;
out vec3 position;
void main() {
    gl_Position = vec4(uv*2.-1., 0., 1.);
    position = point;
}
"""
MASK_FRAGMENT = """#version 330
in vec3 position;
out vec2 coverage;
void main() {
    float along = -position.z;
    float ends = smoothstep(.005, .033, along) * (1.-smoothstep(.139, .170, along));
    // The angular origin and its underside seam stay outside the patch.
    float crest = max(smoothstep(.019, .025, position.y), smoothstep(.004, .011, abs(position.x-.001)));
    coverage = vec2(ends * crest * smoothstep(.003, .023, position.y), 1.);
}
"""

UPPER_CREST_MASK = """#version 330
in vec3 position;
uniform vec2 lengthRange, heightRange;
out vec2 coverage;
void main() {
    float along = (-position.z-lengthRange.x)/(lengthRange.y-lengthRange.x);
    float height = (position.y-heightRange.x)/(heightRange.y-heightRange.x);
    coverage = vec2((1.-smoothstep(.075,.175,along))*smoothstep(.32,.58,height),1.);
}
"""


def PaddedSamples(fields, padding=18):
    """Find the nearest occupied texel *of any island* before testing the feather mask."""
    height, width = fields.shape[:2]
    tiles = []
    for top in range(0, height, 512):
        for left in range(0, width, 512):
            bottom, right = min(top+512, height), min(left+512, width)
            y0, x0 = max(0, top-padding), max(0, left-padding)
            halo = fields[y0:bottom+padding, x0:right+padding]
            if not np.any(halo[:, :, 0]):
                continue
            distance, nearest = distance_transform_edt(halo[:, :, 1] == 0, return_indices=True)
            tile = np.s_[top-y0:bottom-y0, left-x0:right-x0]
            sy, sx = nearest[:, tile[0], tile[1]]
            weight = halo[sy, sx, 0]
            selected = (weight > 0) & (distance[tile] <= padding)
            y, x = np.nonzero(selected)
            tiles.append((y+top, x+left, sy[selected]+y0, sx[selected]+x0, weight[selected]))
    y, x, sy, sx, weight = (np.concatenate(values) for values in zip(*tiles, strict=True))
    return y, x, sy, sx, weight.astype('f4') / 255.


def BakeStock(doc, blocks, node, slot, streams, indices, report, scans, *, upperCrest=False):
    material = doc['materials'][slot]
    pbr = material['pbrMetallicRoughness']
    images = [AtlasImage(doc, use) for use in (
        pbr['baseColorTexture'], pbr['metallicRoughnessTexture'], material['normalTexture'])]
    with Image.open(BytesIO(blocks[images[0]['bufferView']])) as source:
        size = source.size

    context = moderngl.create_standalone_context(require=330)
    textures = []
    try:
        program = context.program(vertex_shader=MASK_VERTEX, fragment_shader=UPPER_CREST_MASK if upperCrest else MASK_FRAGMENT)
        try:
            inputs = {'uv':streams['TEXCOORD_0'], 'point':streams['POSITION']}
            if upperCrest:
                points = streams['POSITION']
                lengthRange = (float(-points[:, 2].max()), float(-points[:, 2].min()))
                heightRange = (float(points[:, 1].min()), float(points[:, 1].max()))
                program['lengthRange'] = lengthRange
                program['heightRange'] = heightRange
            fields, = Bake(context, program, size, (2,), [(inputs, indices)])
        finally:
            program.release()
        y, x, sy, sx, weight = PaddedSamples(fields)
        faces = indices.reshape(-1, 3)
        corners = streams['POSITION'][faces]
        along = -corners[:, :, 2]
        if upperCrest:
            selected = along.min(1) <= lengthRange[0] + .176*(lengthRange[1]-lengthRange[0])
        else:
            selected = (along.max(1) >= .0049) & (along.min(1) <= .1701) & (corners[:, :, 1].max(1) >= .0029)
        shader = Path(__file__).with_name('Shader_HanYangMaterial.frag').read_text(encoding='utf8')
        defines = '#version 330\n#define LONGITUDINAL_STOCK_GRAIN'
        if upperCrest:
            defines += '\n#define UPPER_TIMBER_END_GRAIN'
        shader = shader.replace('#version 330', defines, 1)
        textures = TimberTextures(context, scans, report['materialMatch']['sourceAssets'])
        count = len(streams['POSITION'])
        pigment, orm, normal, _, _ = WoodBake(
            context, shader, textures, node, streams, faces[selected].ravel(),
            np.full(count, .5, dtype='f4'), np.zeros(count, dtype='f4'), size)
        assert np.all(pigment[sy, sx, 3] == 255), 'Missing scan projection at a selected wood texel'
    finally:
        for texture in textures:
            texture.release()
        context.release()

    records = {row['name']:row for row in report['texturePayloads']}
    feather = (weight > .1) & (weight < .65)
    assert feather.sum() > 100 and (weight > .98).sum() > 100
    blend = weight[:, None]
    changes = {}
    for channel, image, fresh in zip(('pigment', 'roughness', 'normal'), images, (pigment, orm, normal), strict=True):
        view = image['bufferView']
        with Image.open(BytesIO(blocks[view])) as original:
            pixels = np.array(original.convert('RGB'))
        old = pixels[y, x].astype('f4')
        target = fresh[sy, sx, :3].astype('f4')
        if channel == 'pigment':
            gain = np.median(old[feather], axis=0) / np.maximum(np.median(target[feather], axis=0), 1.)
            target *= np.clip(gain, .5, 2.2)
        elif channel == 'roughness':
            # Keep the exact baked geometry AO and the wood's metallic channel.
            target[:, (0, 2)] = old[:, (0, 2)]
            target[:, 1] += np.median(old[feather, 1]) - np.median(target[feather, 1])

        if channel == 'normal':
            oldNormal, newNormal = old / 127.5 - 1., target / 127.5 - 1.
            oldAmplitude = np.linalg.norm(oldNormal[feather, :2], axis=1)
            newAmplitude = np.linalg.norm(newNormal[feather, :2], axis=1)
            gain = np.percentile(oldAmplitude, 75) / max(np.percentile(newAmplitude, 75), .015)
            newNormal[:, :2] *= np.clip(gain, .35, 1.6)
            newNormal /= np.maximum(np.linalg.norm(newNormal, axis=1, keepdims=True), 1.e-8)
            mixed = oldNormal*(1.-blend) + newNormal*blend
            mixed /= np.maximum(np.linalg.norm(mixed, axis=1, keepdims=True), 1.e-8)
            result = (mixed+1.)*127.5
        else:
            result = old + (target-old)*blend
        updated = np.rint(np.clip(result, 0, 255)).astype('u1')
        pixels[y, x] = updated
        output = BytesIO()
        Image.fromarray(pixels).save(output, 'WEBP', lossless=True, method=4)
        encoded = output.getvalue()
        with Image.open(BytesIO(encoded)) as check:
            assert np.array_equal(np.asarray(check.convert('RGB')), pixels)
        blocks[view] = encoded
        records[image['name']].update(sha256=sha256(encoded).hexdigest(), sourceSha256=sha256(pixels.tobytes()).hexdigest())
        changes[image['name']] = int(np.any(updated != old, axis=1).sum())
    return {'sampledTexels':len(weight), 'changedTexels':changes}
