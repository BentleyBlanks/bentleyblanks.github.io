"""Rebuild the static outer panel, close the timber seams and align their pore shading."""
import argparse
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import moderngl
import numpy as np
from PIL import Image

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangMaterialOcclusion import StrengthenVisibility
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangStockGrain import MASK_VERTEX, PaddedSamples
from Script_HanYangWearAndEdges import AtlasImage, Bake, MODEL, PartStreams, ReadAsset, REPORT, TimberTextures, WoodBake


BASE_SHA = 'd8c3b07d2b737ec42a0ce4c97e4d74c5196e62c5bf8ce9c13cc99d9e001625fb'
VERSION = '173R-20261206R94'
FLANK_MASK = """#version 330
in vec3 position;
out vec2 coverage;
void main() {
    float along = -position.z;
    float flank = 1.-smoothstep(-.013,-.004,position.x);
    float lengthWeight = smoothstep(.057,.082,along)*(1.-smoothstep(.127,.150,along));
    float heightWeight = smoothstep(.005,.019,position.y)*(1.-smoothstep(.043,.056,position.y));
    coverage = vec2(flank*lengthWeight*heightWeight,1.);
}
"""


def ApplyArtwork(original, indices, art, prefix):
    def ReplaceRows(array, label):
        rows = art[prefix+label+'Rows']
        revised = np.concatenate((array, art[prefix+label+'Extra']))
        assert len(np.unique(rows)) == len(rows) and np.all(rows < len(array))
        revised[rows] = art[prefix+label+'Values']
        return revised

    streams = {name:ReplaceRows(data, name) for name, data in original.items()}
    faces = ReplaceRows(indices.reshape(-1, 3), 'Face')
    assert faces.max() < len(streams['POSITION'])
    return streams, faces


def ReduceFlatCharts(streams, faces, art):
    removed = art['woodChartVertices']
    dropped = art['woodChartDropped']
    rows = art['woodChartRows']
    assert len(np.unique(removed)) == 99 and len(np.unique(dropped)) == 198
    assert len(np.intersect1d(rows, dropped)) == 0
    surviving = np.ones(len(streams['POSITION']), dtype=bool)
    surviving[removed] = False
    revised = faces.copy()
    revised[rows] = art['woodChartFaces']
    revised = np.delete(revised, dropped, axis=0)
    assert np.all(surviving[revised])
    remap = np.cumsum(surviving)-1
    return {key:values[surviving] for key, values in streams.items()}, remap[revised].astype(faces.dtype)


def CheckWoodJoins(before, after, faces):
    # Each repaired chart boundary must have one incident triangle in each direction.
    chains = ((22484, 23427, 23005, 23364), (22763, 22746, 22784, 22794, 22862, 22912, 22853, 22763),
              (23009, 22952, 23134))
    points = np.rint(after['POSITION'].astype(float)*1.e7).astype(np.int64)
    unique, weld = np.unique(points, axis=0, return_inverse=True)
    vertex = {tuple(point):i for i, point in enumerate(unique)}
    original = np.rint(before['POSITION'].astype(float)*1.e7).astype(np.int64)
    triangles = weld[faces]
    edges = Counter(map(tuple, triangles[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)))
    for chain in chains:
        for a, b in zip(chain, chain[1:]):
            left, right = vertex[tuple(original[a])], vertex[tuple(original[b])]
            assert edges[left, right] == edges[right, left] == 1, 'Open timber chart seam'


def FlankOcclusion(doc, blocks, report, node, slot, streams, faces, contactPath, scans):
    if sha256(contactPath.read_bytes()).hexdigest() != report['exteriorFinish']['materialOcclusion']['baseSha256']:
        raise ValueError('The unmixed R35 contact atlas is required')
    sourceDoc, sourceBlocks = ReadAsset(contactPath)
    _, sourceSlot, sourceStreams, _ = next(PartStreams(sourceDoc, sourceBlocks, [
        n for n in sourceDoc['nodes'] if n.get('name') == STOCK]))
    sourceUv = sourceStreams['TEXCOORD_0']
    assert np.array_equal(streams['TEXCOORD_0'][:len(sourceUv)], sourceUv)
    image = AtlasImage(doc, doc['materials'][slot]['occlusionTexture'])
    contact = AtlasImage(sourceDoc, sourceDoc['materials'][sourceSlot]['occlusionTexture'])
    assert contact['name'] == image['name']
    with Image.open(BytesIO(blocks[image['bufferView']])) as pic:
        pixels = np.array(pic.convert('RGB'))
        size = pic.size
    with Image.open(BytesIO(sourceBlocks[contact['bufferView']])) as pic:
        assert pic.size == size
        macro = StrengthenVisibility(np.array(pic.convert('RGB'))[:, :, 0])

    ctx = moderngl.create_standalone_context(require=330)
    textures = []
    try:
        mask = ctx.program(vertex_shader=MASK_VERTEX, fragment_shader=FLANK_MASK)
        try:
            inputs = {'uv':streams['TEXCOORD_0'], 'point':streams['POSITION']}
            fields, = Bake(ctx, mask, size, (2,), [(inputs, faces.ravel())])
        finally:
            mask.release()
        y, x, sy, sx, weight = PaddedSamples(fields)
        corners = streams['POSITION'][faces]
        use = (corners[:, :, 2].min(1)<-.056) & (corners[:, :, 2].max(1)>-.151) & (corners[:, :, 0].min(1)<-.003)
        textures = TimberTextures(ctx, scans, report['materialMatch']['sourceAssets'])
        shader = Path(__file__).with_name('Shader_HanYangMaterial.frag').read_text(encoding='utf8')
        shader = shader.replace('#version 330', '#version 330\n#define LONGITUDINAL_STOCK_GRAIN', 1)
        count = len(streams['POSITION'])
        pigment, _, _, _, cavity = WoodBake(
            ctx, shader, textures, node, streams, faces[use].ravel(),
            np.full(count, .5, dtype='f4'), np.zeros(count, dtype='f4'), size)
        assert np.all(pigment[sy, sx, 3] == 255)
    finally:
        for texture in textures:
            texture.release()
        ctx.release()

    old = pixels[y, x, 0]
    target = cavity[sy, sx, 0].astype('f4') * macro[y, x]
    revised = np.rint(old.astype('f4')*(1-weight) + target*weight).clip(0, 255).astype('u1')
    pixels[y, x, 0] = revised
    stream = BytesIO()
    Image.fromarray(pixels).save(stream, 'WEBP', lossless=True, method=4)
    packed = stream.getvalue()
    with Image.open(BytesIO(packed)) as check:
        assert np.array_equal(np.asarray(check.convert('RGB')), pixels)
    blocks[image['bufferView']] = packed
    record = next(row for row in report['texturePayloads'] if row['name'] == image['name'])
    record.update(sha256=sha256(packed).hexdigest(), sourceSha256=sha256(pixels.tobytes()).hexdigest())
    return int(np.count_nonzero(revised != old))


def Main(source, output, contact, scans):
    if source.resolve() == output.resolve():
        raise ValueError('Choose a separate build directory')
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    if sha256((source/MODEL).read_bytes()).hexdigest() != BASE_SHA or report['gameSha256'] != BASE_SHA:
        raise ValueError('The exterior artwork requires the R93 model')
    doc, blocks = ReadAsset(source/MODEL)
    nodes = [node for node in doc['nodes'] if node.get('name') in (STOCK, TAIL)]
    assert len(nodes) == 2
    additions = {}
    with np.load(Path(__file__).with_name('Data_HanYangFlankArtwork.npz'), allow_pickle=False) as art:
        for node, slot, original, indices in PartStreams(doc, blocks, nodes):
            name = node['name']
            shaped, faces = ApplyArtwork(original, indices, art, 'wood' if name == STOCK else 'metal')
            if name == STOCK:
                modified = FlankOcclusion(doc, blocks, report, node, slot, shaped, faces, contact, scans)
                stitched = shaped
                shaped, faces = ReduceFlatCharts(stitched, faces, art)
                CheckWoodJoins(stitched, shaped, faces)
            WritePart(doc, blocks, node, shaped, faces.ravel())
            additions[name] = len(faces) - indices.size//3
            next(row for row in report['parts'] if row['part'] == name)['gameTriangles'] += additions[name]
    assert additions == {STOCK:-193, TAIL:194}
    report['triangles'] += sum(additions.values())
    assert report['triangles'] <= report['exteriorFinish']['triangleLimit']
    report['exteriorFinish'].update(version=VERSION, flankArtwork={
        'baseSha256':BASE_SHA, 'panelTrianglesAdded':194, 'panelVerticesAdded':97,
        'woodStitchTrianglesAdded':5, 'woodFlatTrianglesRemoved':198, 'woodPoreTexels':modified,
    })
    description = 'R94 raised exterior side detail, stitched timber and longitudinal pore shading'
    report['rebake'] = description
    report['materialMatch']['version'] = VERSION
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description, gameTriangles=report['triangles'])
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output/MODEL, doc, blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, report['triangles'], report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'output', 'contact', 'scans'):
        parser.add_argument(name, type=Path)
    Main(**vars(parser.parse_args()))
