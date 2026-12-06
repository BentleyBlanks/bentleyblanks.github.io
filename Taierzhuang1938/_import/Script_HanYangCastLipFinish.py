"""Apply the reviewed upper display skin and its steel finish to the R90 game asset."""
import argparse
from collections import Counter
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


BASE_SHA = '2351dd67d4b0788edfba331a6bc18c51de8ed020c35991d3c88bda9f391222ec'
VERSION = '173R-20261206R91'
UPPER_FACES = 194


def VerifyPaintSkin(streams, faces):
    # UV and normal splits share positions along the joint to the lower render surface.
    points = np.rint(streams['POSITION'].astype(float)*1.e7).astype(np.int64)
    sides = []
    for region in (faces[:-UPPER_FACES], faces[-UPPER_FACES:]):
        edges = Counter()
        for tri in points[region]:
            for a, b in zip(tri, np.roll(tri, -1, axis=0)):
                edges[tuple(a),tuple(b)] += 1
        sides.append(edges)
    lower, upper = sides
    boundary = [(a,b) for a,b in upper if (b,a) not in upper]
    assert len(boundary) == 36
    assert all(upper[a,b] == lower[b,a] == 1 for a,b in boundary)
    uv = streams['TEXCOORD_0'][faces[-UPPER_FACES:]].astype(float)
    a, b = uv[:,1]-uv[:,0], uv[:,2]-uv[:,0]
    assert np.all(a[:,0]*b[:,1]-a[:,1]*b[:,0] > 1.e-12)


def UpperSkin(streams, indices, art):
    reuse = art['reuse']
    preserved = reuse >= 0
    assert np.all(reuse[preserved] < len(streams['POSITION']))
    out = {}
    for key, old in streams.items():
        values = art[key]
        assert values.shape == ((~preserved).sum(),old.shape[1]) and np.isfinite(values).all()
        result = np.empty((len(reuse),old.shape[1]),dtype=old.dtype)
        result[preserved] = old[reuse[preserved]]
        result[~preserved] = values
        out[key] = result
    faces = art['triangles'].astype(indices.dtype)
    assert faces.max() < len(reuse) and faces.size == indices.size-3
    VerifyPaintSkin(out,faces)
    return out,faces.ravel()


def ApplyFinish(doc, blocks, report, node, slot, art):
    tile = report['batching']['tiles'][node['name']]
    left, top, tileWidth, tileHeight = tile['placement']
    material = doc['materials'][slot]
    image = AtlasImage(doc,material['pbrMetallicRoughness']['metallicRoughnessTexture'])
    view = image['bufferView']
    with Image.open(BytesIO(blocks[view])) as original:
        pixels = np.array(original.convert('RGB'))
    y, x = map(int,art['roughnessOrigin'])
    drop = art['roughnessDrop']
    height, width = drop.shape
    assert left <= x and x+width <= left+tileWidth and top <= y and y+height <= top+tileHeight
    surface = pixels[y:y+height,x:x+width,1]
    assert np.all(surface >= drop)
    surface -= drop
    stream = BytesIO()
    Image.fromarray(pixels).save(stream,'WEBP',lossless=True,method=4)
    content = stream.getvalue()
    with Image.open(BytesIO(content)) as check:
        assert np.array_equal(np.asarray(check.convert('RGB')),pixels)
    blocks[view] = content
    record = next(r for r in report['texturePayloads'] if r['name'] == image['name'])
    record.update(sha256=sha256(content).hexdigest(),sourceSha256=sha256(pixels.tobytes()).hexdigest())
    return int(np.count_nonzero(drop))


def Main(source, output):
    assert source.resolve() != output.resolve()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert sha256((source/MODEL).read_bytes()).hexdigest() == report['gameSha256'] == BASE_SHA
    doc, blocks = ReadAsset(source/MODEL)
    nodes = [n for n in doc['nodes'] if n.get('name') in ('HandleRoot','HandleNeck')]
    parts = {n['name']:(n,slot,s,i) for n,slot,s,i in PartStreams(doc,blocks,nodes)}
    with np.load(Path(__file__).with_name('Data_HanYangCastLipArtwork.npz'),allow_pickle=False) as art:
        node, slot, streams, indices = parts['HandleRoot']
        out, revised = UpperSkin(streams,indices,art)
        WritePart(doc,blocks,node,out,revised)
        change = (revised.size-indices.size)//3
        polished = ApplyFinish(doc,blocks,report,node,slot,art)
        node, _, streams, indices = parts['HandleNeck']
        rows = art['shadingRows']
        assert len(np.unique(rows)) == len(rows) and rows.max() < len(streams['POSITION'])
        shading = {**streams,'NORMAL':streams['NORMAL'].copy(),'TANGENT':streams['TANGENT'].copy()}
        shading['NORMAL'][rows] = art['neckNormals']
        shading['TANGENT'][rows] = art['neckTangents']
        StoreStreams(doc,blocks,node,shading,indices,streams)
    next(p for p in report['parts'] if p['part'] == 'HandleRoot')['gameTriangles'] += change
    report['triangles'] += change
    description = 'R91 rolled display crown and blended steel reflection on the near side'
    report['exteriorFinish'].update(version=VERSION,castCrownArtwork={
        'baseSha256':BASE_SHA,'upperFaces':UPPER_FACES,'triangleDelta':change,
        'neckShadingVertices':len(rows),'roughnessTexels':polished,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description,gameTriangles=report['triangles'])
    output.mkdir(parents=True,exist_ok=True)
    WriteGlb(output/MODEL,doc,blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION,report['triangles'],report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    args = parser.parse_args()
    Main(args.source,args.output)
