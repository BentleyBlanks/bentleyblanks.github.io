"""Apply the two-sided exterior timber sculpt to the R91 game art and reproject its walnut grain."""
import argparse
from hashlib import sha256
import json
from pathlib import Path

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangRearContactFinish import CarrySurfaceFrames
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangStockGrain import BakeStock
from Script_HanYangUpperTimberCrest import TIMBER, VIEWS
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset


BASE_SHA = '994a8f3c57cc9c1814c35734064fc9fcdec5c8d0c52040df44b4570083117280'
VERSION = '173R-20261206R92'


def Main(source, output, scans):
    if source.resolve() == output.resolve():
        raise ValueError('Choose a separate build directory')
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    if sha256((source/MODEL).read_bytes()).hexdigest() != BASE_SHA or report['gameSha256'] != BASE_SHA:
        raise ValueError('The visible wood artwork fits the R91 source asset')
    doc, blocks = ReadAsset(source/MODEL)
    node, slot, streams, indices = next(PartStreams(doc, blocks, [n for n in doc['nodes'] if n.get('name') == TIMBER]))
    positions = streams['POSITION'].copy()
    with np.load(Path(__file__).with_name('Data_HanYangVisibleTimber.npz'), allow_pickle=False) as artwork:
        rows = artwork['rows']
        assert len(np.unique(rows)) == len(rows) and rows.min() >= 0 and rows.max() < len(positions)
        positions[rows, 1:] = artwork['heightAndLength']
        referenceFaces = artwork['referenceFaces'].tolist()
    fitted = CarrySurfaceFrames(streams, {**streams, 'POSITION':positions}, indices.reshape(-1, 3))
    StoreStreams(doc, blocks, node, fitted, indices, streams)
    grain = BakeStock(doc, blocks, node, slot, fitted, indices, report, scans, upperCrest=True)
    description = 'R92 short rolled timber end and broad shoulder with reprojected walnut'
    report['exteriorFinish'].update(version=VERSION, visibleTimberArtwork={
        'part':TIMBER, 'baseSha256':BASE_SHA, 'movedVertices':len(rows),
        'referenceFaces':dict(zip(('near', 'opposite'), referenceFaces, strict=True)),
        'referenceSha256':{key:value[0] for key, value in VIEWS.items()},
        'grain':grain,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output/MODEL, doc, blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, len(rows), report['gameSha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ('source', 'output', 'scans'):
        parser.add_argument(name, type=Path)
    Main(**vars(parser.parse_args()))
