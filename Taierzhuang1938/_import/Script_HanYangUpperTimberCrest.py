"""Sculpt the visible upper timber crest from the two single-view Tripo art references."""

import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np
from scipy.interpolate import PchipInterpolator

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangMaterialOcclusion import Accessor
from Script_HanYangRearContactFinish import CarrySurfaceFrames
from Script_HanYangRearContourFit import FaceNormals, WeldPoints
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangStockGrain import BakeStock
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE_SHA = '9d8e875a248128704028406383ce5c6b80b97edaf27d7ca319030961dd39c0b0'
VERSION = '173R-20261206R89'
TIMBER = 'UpperWood_Rebuilt_ShortRearShoulder_ContinuousFront'
STATIONS = np.array([0., .0125, .025, .05, .08, .12, .17, .24, .35, .5, .75, 1.])
# End and forward pixels of the exposed wooden skyline in the neutral art previews.
VIEWS = {
    'near': ('185188967d39dc1a7cdc47fe2e7960b17ae3d49c8c43af83cf74e3c0eafb78ed', 823., 947., 158., 195.),
    'opposite': ('49d3c7f39a93a7a0c9c98031c7ef52da48f4973128cc62cc61a29cd183ef7b12', 390., 233., 249., 285.),
}


def UpperEdge(horizontal, height, faces, samples):
    a, b = faces.ravel(), faces[:, [1, 2, 0]].ravel()
    x0, x1 = horizontal[a], horizontal[b]
    h0, h1 = height[a], height[b]
    left, right = np.minimum(x0, x1), np.maximum(x0, x1)
    result = []
    for station in samples:
        use = (left <= station) & (right >= station) & (right-left > 1.e-10)
        if not np.any(use):
            raise ValueError('Wooden silhouette does not span the selected crest')
        t = (station-x0[use])/(x1[use]-x0[use])
        result.append(np.max(h0[use]+t*(h1[use]-h0[use])))
    return np.array(result)


def ReadTimberRoll(path, side):
    expected, end, forward, top, bottom = VIEWS[side]
    if sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f'Use the original {side} Tripo GLB for this wood selection')
    doc, blocks = ReadAsset(path)
    primitive, = doc['meshes'][0]['primitives']
    points = Accessor(doc, blocks, primitive['attributes']['POSITION'])
    faces = Accessor(doc, blocks, primitive['indices']).reshape(-1, 3)
    x = 640.*(1.+1.85*points[:, 0])
    up = (points[:, 1]-.145-.24*points[:, 2])/np.sqrt(1.+.24**2)
    y = 360.*(1.-3.29*up)
    fx, fy = x[faces], y[faces]
    wood = (fx.max(1) >= min(end, forward)) & (fx.min(1) <= max(end, forward))
    wood &= (fy.max(1) >= top) & (fy.min(1) <= bottom)
    axis = np.linspace(0., 1., 101)
    edge = -UpperEdge(x, -y, faces[wood], end+axis*(forward-end))
    plateau = (axis >= .25) & (axis <= .70)
    tilt = np.polyval(np.polyfit(axis[plateau], edge[plateau], 1), axis)
    return np.interp(STATIONS, axis, np.maximum((edge-tilt)/abs(forward-end), 0.)).round(4)


def SculptCrest(streams, indices, rolls):
    points = streams['POSITION'].astype(float)
    low, high = points.min(0), points.max(0)
    span = .13*(high[2]-low[2])
    along = (high[2]-points[:, 2])/span
    probes = np.linspace(.007, 1.05, 140)
    faces = indices.reshape(-1, 3)
    crest = UpperEdge(along, points[:, 1], faces, probes)
    plateau = np.percentile(crest[(probes > .77) & (probes < .94)], 60)
    fraction = np.clip(along, 0., 1.)
    near, opposite = [PchipInterpolator(STATIONS, rolls[k])(fraction) for k in ('near', 'opposite')]
    across = points[:, 0]/max(abs(low[0]), high[0])
    side = Smoothstep(-.4, .4, across)
    roll = opposite*(1.-side)+near*side
    rise = np.maximum(plateau-span*roll-np.interp(fraction, probes, crest), 0.)
    rise *= 1.-Smoothstep(.67, 1., fraction)

    # Share the brush across UV splits. Pin the lower edge and the very end of the wood.
    height = (points[:, 1]-low[1])/(high[1]-low[1])
    radial = np.column_stack((across, height, np.zeros(len(points))))
    radial /= np.maximum(np.linalg.norm(radial, axis=1, keepdims=True), 1.e-12)
    leaders, groups = WeldPoints(points)
    exterior = np.zeros(len(leaders))
    np.maximum.at(exterior, groups, np.einsum('ij,ij->i', radial, streams['NORMAL']))
    weight = Smoothstep(.43, .83, height)*Smoothstep(.005, .14, fraction)*.87*Smoothstep(.02, .5, exterior[groups])
    shaped = points.copy()
    shaped[:, 1] += (rise*weight)[leaders][groups]
    fitted = {**streams, 'POSITION':shaped.astype('f4')}
    old, new = (FaceNormals(p, faces) for p in (points, fitted['POSITION'].astype(float)))
    good = np.linalg.norm(old, axis=1) > 1.e-12
    ratio = (old[good]*new[good]).sum(1)/(old[good]**2).sum(1)
    assert ratio.min() > .60, 'Collapsed upper wood triangle'
    return CarrySurfaceFrames(streams, fitted, faces)


def Main(source, output, near, opposite, scans):
    assert source.resolve() != output.resolve(), 'Bake into a staging directory'
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert sha256((source/MODEL).read_bytes()).hexdigest() == BASE_SHA == report['gameSha256']
    rolls = {side:ReadTimberRoll(path, side) for side, path in [('near', near), ('opposite', opposite)]}
    doc, blocks = ReadAsset(source/MODEL)
    node, slot, streams, indices = next(PartStreams(doc, blocks, [n for n in doc['nodes'] if n.get('name') == TIMBER]))
    fitted = SculptCrest(streams, indices, rolls)
    StoreStreams(doc, blocks, node, fitted, indices, streams)
    grain = BakeStock(doc, blocks, node, slot, fitted, indices, report, scans, upperCrest=True)
    description = 'R89 rolled upper timber crest and local walnut end grain'
    moved = int(np.any(fitted['POSITION'] != streams['POSITION'], axis=1).sum())
    report['exteriorFinish'].update(version=VERSION, upperTimberCrest={
        'part':TIMBER, 'baseSha256':BASE_SHA, 'movedVertices':moved, 'stations':STATIONS.tolist(),
        'visibleWoodRoll':{side:values.tolist() for side, values in rolls.items()},
        'referenceSha256':{side:view[0] for side, view in VIEWS.items()}, 'grain':grain,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output/MODEL, doc, blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, moved, report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'output', 'near', 'opposite', 'scans'):
        parser.add_argument(name, type=Path)
    Main(**vars(parser.parse_args()))
