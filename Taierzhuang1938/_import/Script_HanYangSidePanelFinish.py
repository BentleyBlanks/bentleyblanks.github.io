"""Rebuild the faceted static side ornament and the two lower decorative strips."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangInsetEdge import SectionExtents, TRIMS
from Script_HanYangRearContactFinish import CarrySurfaceFrames
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE_SHA = 'fb2cb91f6b2cef136ad1ebd50e0093f144002cca559bea60e25c5ba7f673a799'
VERSION = '173R-20261206R90'


def PatchBoundary(points, faces):
    # Position keys join UV and shading splits along the authored patch boundary.
    corners = np.rint(points.astype(float)*1.e7).astype(np.int64)
    edges = Counter()
    for triangle in faces:
        for a, b in zip(triangle, np.roll(triangle, -1)):
            edges[tuple(sorted((tuple(corners[a]), tuple(corners[b]))))] += 1
    assert max(edges.values()) == 2
    return {edge for edge, count in edges.items() if count == 1}


def SideArtwork(streams, indices):
    faces = indices.reshape(-1, 3)
    oldCount = len(streams['POSITION'])
    with np.load(Path(__file__).with_name('Data_HanYangSidePanelArtwork.npz'), allow_pickle=False) as art:
        vertices, rows = art['vertexIds'], art['faceIds']
        assert len(np.unique(vertices)) == len(vertices) and len(np.unique(rows)) == len(rows) == 114
        assert int(rows.max()) < len(faces)
        added = vertices[vertices >= oldCount]
        assert np.array_equal(added, np.arange(oldCount, oldCount+3))
        fitted = {}
        for key, original in streams.items():
            values = art[key]
            assert values.shape == (len(vertices), original.shape[1]) and np.isfinite(values).all()
            result = np.concatenate((original, values[vertices >= oldCount]))
            result[vertices] = values
            fitted[key] = result
        revised = faces.copy()
        revised[rows] = art['triangles']
    assert np.all(revised[rows] < oldCount+len(added))
    assert PatchBoundary(streams['POSITION'], faces[rows]) == PatchBoundary(fitted['POSITION'], revised[rows])
    for coordinates in (fitted['POSITION'], fitted['TEXCOORD_0']):
        a,b,c = coordinates[revised[rows]].astype(float).transpose(1,0,2)
        if coordinates.shape[1] == 3:
            area = np.linalg.norm(np.cross(b-a,c-a),axis=1)
        else:
            area = (b[:,0]-a[:,0])*(c[:,1]-a[:,1])-(b[:,1]-a[:,1])*(c[:,0]-a[:,0])
        assert np.all(area > 1.e-12), 'Collapsed decorative face or reversed UV'
    return fitted, revised.ravel()


def LowerEdging(streams, indices):
    points = streams['POSITION'].astype(float)
    faces = indices.reshape(-1, 3)
    z = points[:,2]
    knots = np.linspace(z.min()+1.e-8,z.max()-1.e-8,321)
    lower, upper = SectionExtents(points,faces,knots).T
    floor = np.interp(z,knots,lower)
    thickness = np.interp(z,knots,upper)-floor
    t = np.clip((points[:,1]-floor)/np.maximum(thickness,1.e-10),0.,1.)
    along = (z-z.min())/np.ptp(z)
    fade = Smoothstep(.015,.13,along)*(1.-Smoothstep(.69,.84,along))
    # Broaden the straight stretch into a shallow band. The ends follow the original turn.
    shaped = points.copy()
    shaped[:,1] += fade*thickness*(1.45*t-.55+.09*np.sin(np.pi*t))
    shaped[:,0] += np.sign(points[:,0])*fade*thickness*(.07*np.sin(np.pi*t)-.12)
    return CarrySurfaceFrames(streams, {**streams,'POSITION':shaped.astype('f4')}, faces)


def Main(source, output):
    assert source.resolve() != output.resolve(), 'Use a staging directory'
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert sha256((source/MODEL).read_bytes()).hexdigest() == BASE_SHA == report['gameSha256']
    doc, blocks = ReadAsset(source/MODEL)
    requested = {TAIL,*TRIMS}
    nodes = [n for n in doc['nodes'] if n.get('name') in requested]
    assert {n['name'] for n in nodes} == requested
    counts = {}
    for node, _, streams, indices in PartStreams(doc,blocks,nodes):
        if node['name'] == TAIL:
            fitted, revised = SideArtwork(streams,indices)
            WritePart(doc,blocks,node,fitted,revised)
        else:
            fitted = LowerEdging(streams,indices)
            StoreStreams(doc,blocks,node,fitted,indices,streams)
        positions = streams['POSITION']
        counts[node['name']] = int(np.any(fitted['POSITION'][:len(positions)]!=positions,axis=1).sum())
    description = 'R90 faceted cast side ornament and broader lower edging'
    report['exteriorFinish'].update(version=VERSION, sidePanelArtwork={
        'baseSha256':BASE_SHA, 'retopologizedFaces':114, 'shadingSplits':3, 'movedVertices':counts,
    })
    report['rebake'] = description
    report['materialMatch']['version'] = VERSION
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    WriteGlb(output/MODEL,doc,blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION, counts, report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source',type=Path)
    parser.add_argument('output',type=Path)
    Main(**vars(parser.parse_args()))
