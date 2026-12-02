"""Close the visible break in the wood surface of the game prop."""

from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangRearContourFit import FitAxis, WeldPoints
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset


BASE = '173R-20261202R85'
VERSION = '173R-20261202R86'

# Endpoints on the two sides of the visible break in the R85 game mesh.
SEAM_ENDS = ((7726, 8252, 7732), (7730, 8257))


def StitchWood(streams, indices):
    points = streams['POSITION'].astype(float)
    leaders, joined = WeldPoints(points)
    target = points.copy()
    for end in SEAM_ENDS:
        mates = np.isin(joined, joined[list(end)])
        target[mates] = points[list(end)].mean(0)

    triangles = indices.reshape(-1, 3)
    fitted = points.copy()
    for axis in (2, 1, 0):
        FitAxis(points, fitted, target, triangles, axis, leaders, joined)
    moved = int((np.linalg.norm(fitted-points, axis=1)>1.e-8).sum())
    return {**streams, 'POSITION':fitted.astype('f4')}, moved


def Main(source, output):
    assert source.resolve() != output.resolve()
    baseline = sha256((source / MODEL).read_bytes()).hexdigest()
    report = json.loads((source / REPORT).read_text(encoding='utf8'))
    assert report['gameSha256'] == baseline and report['exteriorFinish']['version'] == BASE
    doc, blocks = ReadAsset(source / MODEL)
    nodes = [node for node in doc['nodes'] if node['name'] == STOCK]
    (wood, _, streams, indices), = PartStreams(doc, blocks, nodes)
    fitted, moved = StitchWood(streams, indices)
    StoreStreams(doc, blocks, wood, fitted, indices, streams)

    description = 'R86 continuous near-side wood surface at the rear cover'
    report['exteriorFinish'].update(version=VERSION, rearWoodSeamStitch={
        'baseSha256':baseline, 'stockVerticesMoved':moved,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output / MODEL, doc, blocks)
    report['gameSha256'] = sha256((output / MODEL).read_bytes()).hexdigest()
    (output / REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, report['triangles'], report['gameSha256'])


if __name__ == '__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
