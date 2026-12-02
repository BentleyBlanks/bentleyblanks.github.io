"""Settle the wood edge below the visible relief on the game prop's static shell."""

from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangRearContourFit import FitSurfaceFrames
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261202R83'
VERSION = '173R-20261202R84'


def FitInlet(points):
    x, y, z = points.T
    # Remove the wedge of wood that shows through the shoulder of the relief.
    shoulder = Smoothstep(.008,.014,-x) * Smoothstep(.026,.0363,y)
    shoulder *= Smoothstep(-.1146,-.1095,z) * (1.-Smoothstep(-.104,-.091,z))
    return np.column_stack((x+.0012*shoulder,y-.00215*shoulder,z))


def Main(source, output):
    assert source.resolve() != output.resolve()
    baseline = sha256((source / MODEL).read_bytes()).hexdigest()
    report = json.loads((source / REPORT).read_text(encoding='utf8'))
    assert report['gameSha256'] == baseline and report['exteriorFinish']['version'] == BASE

    doc, blocks = ReadAsset(source / MODEL)
    nodes = [node for node in doc['nodes'] if node['name'] == STOCK]
    (stock, _, streams, indices), = PartStreams(doc, blocks, nodes)
    inset, moved = FitSurfaceFrames(streams, indices, FitInlet, (0, 1))
    StoreStreams(doc, blocks, stock, inset, indices, streams)

    description = 'R84 continuous wood seam beneath the visible side relief'
    report['exteriorFinish'].update(version=VERSION, oppositeStockInlet={
        'baseSha256': baseline, 'stockVerticesMoved': moved,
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
