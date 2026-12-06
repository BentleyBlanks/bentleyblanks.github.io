"""Apply the R93 exterior shoulder artwork and local steel normal detail to the R92 game asset."""
import argparse
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path

import numpy as np
from PIL import Image

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFrontReturn import WritePart
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import AtlasImage, MODEL, REPORT, PartStreams, ReadAsset


BASE_SHA = '3e9db01eaaf9e255fb2e4f62791f0cd38962e9bdac9bc0553039f965f86347e8'
VERSION = '173R-20261206R93'


def CheckSurface(streams, indices):
    faces = indices.reshape(-1, 3)
    points = streams['POSITION'].astype(float)
    assert faces.size == 796*3 and faces.max() < len(points)
    weld = np.unique(np.rint(points*1.e7), axis=0, return_inverse=True)[1][faces]
    edges = np.concatenate((weld[:, [0, 1]], weld[:, [1, 2]], weld[:, [2, 0]]))
    _, group, counts = np.unique(np.sort(edges, axis=1), axis=0, return_counts=True, return_inverse=True)
    winding = np.where(edges[:, 0] < edges[:, 1], 1, -1)
    assert np.all(counts == 2) and np.all(np.bincount(group, weights=winding) == 0)
    a, b, c = points[faces].transpose(1, 0, 2)
    normals = np.cross(b-a, c-a)
    assert np.all(np.einsum('ij,ij->i', normals, streams['NORMAL'][faces].mean(1)) > 1.e-13)
    a, b, c = streams['TEXCOORD_0'][faces].astype(float).transpose(1, 0, 2)
    assert np.all(np.abs(np.linalg.det(np.stack((b-a, c-a), axis=1))) > 1.e-12)


def PaintLocalNormals(doc, blocks, report, node, slot, art):
    image = AtlasImage(doc, doc['materials'][slot]['normalTexture'])
    view = image['bufferView']
    with Image.open(BytesIO(blocks[view])) as source:
        pixels = np.array(source.convert('RGB'))
    top, left = map(int, art['colorOrigin'])
    patch = art['normalPatch']
    height, width = patch.shape[:2]
    x, y, w, h = report['batching']['tiles'][node['name']]['placement']
    assert x <= left and left+width <= x+w and y <= top and top+height <= y+h
    target = pixels[top:top+height, left:left+width]
    modified = int(np.count_nonzero(np.any(target != patch, axis=2)))
    assert modified == 1787
    target[:] = patch
    output = BytesIO()
    Image.fromarray(pixels).save(output, 'WEBP', lossless=True, method=4)
    blocks[view] = output.getvalue()
    with Image.open(BytesIO(blocks[view])) as check:
        assert np.array_equal(np.asarray(check.convert('RGB')), pixels)
    record = next(row for row in report['texturePayloads'] if row['name'] == image['name'])
    record.update(sha256=sha256(blocks[view]).hexdigest(), sourceSha256=sha256(pixels.tobytes()).hexdigest())
    return modified


def Main(source, output):
    if source.resolve() == output.resolve():
        raise ValueError('Choose a separate build directory')
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    if sha256((source/MODEL).read_bytes()).hexdigest() != BASE_SHA or report['gameSha256'] != BASE_SHA:
        raise ValueError('The shoulder artwork requires the R92 model')
    doc, blocks = ReadAsset(source/MODEL)
    nodes = [n for n in doc['nodes'] if n.get('name') in ('HandleNeck', 'HandleRoot')]
    parts = {n['name']:(n, slot, s, i) for n, slot, s, i in PartStreams(doc, blocks, nodes)}
    with np.load(Path(__file__).with_name('Data_HanYangPaintedShoulder.npz'), allow_pickle=False) as art:
        node, _, original, indices = parts['HandleNeck']
        skin = {key:art['skin'+key] for key in original}
        faces = art['faces']
        assert faces.size == indices.size
        CheckSurface(skin, faces)
        WritePart(doc, blocks, node, skin, faces)
        node, slot, original, indices = parts['HandleRoot']
        rows = art['shadingRows']
        assert len(np.unique(rows)) == len(rows) and rows.max() < len(original['POSITION'])
        shading = {**original, 'NORMAL':original['NORMAL'].copy(), 'TANGENT':original['TANGENT'].copy()}
        shading['NORMAL'][rows] = art['capNormal']
        shading['TANGENT'][rows] = art['capTangent']
        StoreStreams(doc, blocks, node, shading, indices, original)
        modified = PaintLocalNormals(doc, blocks, report, node, slot, art)
    description = 'R93 flared exterior shoulder, shared highlight transition and local surface marks'
    report['exteriorFinish'].update(version=VERSION, shoulderArtwork={
        'baseSha256':BASE_SHA, 'triangles':int(faces.size//3), 'capShadingVertices':len(rows),
        'normalTexels':modified,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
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
