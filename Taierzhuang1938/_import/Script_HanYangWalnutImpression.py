"""Rebuild the photo-3 walnut impression on the R94 exterior game art."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import moderngl
import numpy as np
from PIL import Image

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFlankDetail import ApplyArtwork
from Script_HanYangFrontReturn import WritePart
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangSidePanelFinish import PatchBoundary
from Script_HanYangStockGrain import PaddedSamples
from Script_HanYangWearAndEdges import AtlasImage, Bake, MODEL, PartStreams, ReadAsset, REPORT


BASE_SHA = '5e06df3ba547eb548864c521d2e07459e295c589c5896a2a39a1354d3af0b400'
TRIPO_SHA = '185188967d39dc1a7cdc47fe2e7960b17ae3d49c8c43af83cf74e3c0eafb78ed'
VERSION = '173R-20261206R95'
VERTEX = """#version 330
in vec2 uv;
in float relief;
out float height;
void main() {
    gl_Position = vec4(uv*2.-1.,0.,1.);
    height = relief;
}
"""
FRAGMENT = """#version 330
in float height;
out vec3 data;
void main() {
    float bed = smoothstep(.012,.84,pow(clamp(-height,0.,1.3),.80));
    float lip = smoothstep(.02,.13,max(height,0.));
    data = vec3(bed,lip,1.);
}
"""


def Samples(ctx, program, inputs, indices, size, baseWidth):
    fields, = Bake(ctx, program, size, (3,), [(inputs, indices)])
    weights = np.maximum(fields[:, :, 0], fields[:, :, 1])
    y, x, sy, sx, _ = PaddedSamples(np.stack((weights, fields[:, :, 2]), axis=2),
                                     padding=max(2, round(14*size[0]/baseWidth)))
    return y, x, fields[sy, sx, 0].astype(float)/255., fields[sy, sx, 1].astype(float)/255.


def ApplyFinish(doc, blocks, report, slot, streams, faces, height):
    material = doc['materials'][slot]
    pbr = material['pbrMetallicRoughness']
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    channels = [('color', pbr['baseColorTexture']), ('occlusion', pbr['metallicRoughnessTexture']), ('film', coat)]
    samples = {}
    changes = {}
    ctx = moderngl.create_standalone_context(require=330)
    program = ctx.program(vertex_shader=VERTEX, fragment_shader=FRAGMENT)
    inputs = {'uv':streams['TEXCOORD_0'], 'relief':height/.00385}
    strength = .94
    try:
        for kind, texture in channels:
            image = AtlasImage(doc, texture)
            with Image.open(BytesIO(blocks[image['bufferView']])) as source:
                size = source.size
                pixels = np.array(source.convert('RGB'))
            if kind == 'color':
                baseWidth = size[0]
            if size not in samples:
                samples[size] = Samples(ctx, program, inputs, faces.ravel(), size, baseWidth)
            y, x, bed, lip = samples[size]
            old = pixels[y, x].astype(float)
            result = old.copy()
            if kind == 'color':
                result = old*(1-strength*bed[:, None]*[.48,.50,.52])+(4.5*lip*strength)[:, None]
            elif kind == 'occlusion':
                result[:, 0] = old[:, 0]*(1-.23*strength*bed)
                result[:, 1] = old[:, 1]+(255.-old[:, 1])*.26*strength*bed
            else:
                result[:, 0] = old[:, 0]*(1-.72*strength*bed)
                result[:, 1] = old[:, 1]+(255.-old[:, 1])*.15*strength*bed
            pixels[y, x] = np.rint(np.clip(result, 0, 255)).astype('u1')
            changes[kind] = int(np.count_nonzero(np.any(pixels[y, x] != old, axis=1)))
            output = BytesIO()
            Image.fromarray(pixels).save(output, 'WEBP', lossless=True, method=4)
            encoded = output.getvalue()
            with Image.open(BytesIO(encoded)) as check:
                assert np.array_equal(np.asarray(check.convert('RGB')), pixels)
            blocks[image['bufferView']] = encoded
            record = next(row for row in report['texturePayloads'] if row['name'] == image['name'])
            record.update(sha256=sha256(encoded).hexdigest(), sourceSha256=sha256(pixels.tobytes()).hexdigest())
    finally:
        program.release()
        ctx.release()
    return changes


def ReuseFlatFaces(streams, faces, art):
    removed, dropped = art['chartVertices'], art['chartDropped']
    assert len(np.unique(removed)) == 146 and len(np.unique(dropped)) == 292
    assert len(np.intersect1d(art['chartRows'], dropped)) == 0
    keep = np.ones(len(streams['POSITION']), dtype=bool)
    keep[removed] = False
    revised = faces.copy()
    revised[art['chartRows']] = art['chartFaces']
    revised = np.delete(revised, dropped, axis=0)
    assert np.all(keep[revised])
    return {key:data[keep] for key, data in streams.items()}, (np.cumsum(keep)-1)[revised].astype(faces.dtype)


def Main(source, output):
    if source.resolve() == output.resolve():
        raise ValueError('Choose a separate build directory')
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    if sha256((source/MODEL).read_bytes()).hexdigest() != BASE_SHA or report['gameSha256'] != BASE_SHA:
        raise ValueError('The walnut artwork requires the R94 source asset')
    doc, blocks = ReadAsset(source/MODEL)
    node, slot, original, indices = next(PartStreams(doc, blocks, [n for n in doc['nodes'] if n.get('name') == STOCK]))
    with np.load(Path(__file__).with_name('Data_HanYangWalnutImpression.npz'), allow_pickle=False) as art:
        sculpt, faces = ApplyArtwork(original, indices, art, 'wood')
        region = art['woodFaceRows']
        inserted = art['woodFaceExtra']
        assert len(region) == 5 and len(inserted) == 292
        boundary = PatchBoundary(original['POSITION'], indices.reshape(-1, 3)[region])
        revised = np.vstack((faces[region], inserted))
        assert PatchBoundary(sculpt['POSITION'], revised) == boundary
        height = np.zeros(len(sculpt['POSITION']), dtype='f4')
        height[art['wearRows']] = art['wearHeight']
        assert np.all(sculpt['POSITION'][height != 0, 0] > 0)
        changes = ApplyFinish(doc, blocks, report, slot, sculpt, faces, height)
        final, result = ReuseFlatFaces(sculpt, faces, art)
        assert result.size == indices.size
        WritePart(doc, blocks, node, final, result.ravel())

    description = 'R95 near-side wood impression from the visible Tripo surface of photograph 3'
    report['exteriorFinish'].update(version=VERSION, wristImpression={
        'baseSha256':BASE_SHA, 'donorSha256':TRIPO_SHA, 'woodPart':STOCK, 'sourceFaces':5,
        'reliefTrianglesAdded':292, 'flatTrianglesRemoved':292, 'changedTexels':changes,
    })
    report['rebake'] = description
    report['materialMatch']['version'] = VERSION
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output/MODEL, doc, blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, report['triangles'], report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('output', type=Path)
    Main(**vars(parser.parse_args()))
