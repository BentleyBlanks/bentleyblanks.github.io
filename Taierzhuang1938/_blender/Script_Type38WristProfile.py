"""Match the game prop's visible wooden wrist to the assembled side photos."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import ApplyContour
from Script_Type38StockFinish import RebakeWoodCavities
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band
from Script_Type38WristFinish import StockProfile


def FitWristProfile(doc, views):
    entry, (wood, _, _) = Track(doc, views, STOCK)
    section = np.linspace(-.052, .140, 441)
    floor, ceiling = StockProfile(wood, entry[3], section)
    height = ceiling - floor

    # The visible back of the wrist in photos 1 and 61 runs into the stock
    # without the raised shoulder on the previous display mesh.
    keys = [.024, .121]
    shoulder = np.interp(section, keys, np.interp(keys, section, ceiling))
    upperWindow = Band(.022, .043, .083, .124, section)
    upperDrop = .92 * upperWindow * np.minimum(0, shoulder - ceiling)
    # Lift the lower profile over the full width, tapering in behind the
    # visible steel tip and blending out along the stock shoulder.
    lowerRise = .14 * height * Band(-.024, -.006, .025, .112, section)

    def Fair(points):
        revised = points.copy()
        _, up, length = points.T
        bottom = np.interp(length, section, floor)
        thickness = np.interp(length, section, height)
        depth = (up - bottom) / thickness
        upper = Ramp(.54, .94, depth)
        lower = 1 - Ramp(.028, .53, depth)
        revised[:, 1] += upper * np.interp(length, section, upperDrop, left=0, right=0)
        revised[:, 1] += lower * np.interp(length, section, lowerRise, left=0, right=0)
        return revised

    moved = ApplyContour(doc, views, STOCK, Fair)
    revised, (points, _, _) = Track(doc, views, STOCK)
    afterFloor, afterCeiling = StockProfile(points, revised[3], section)
    grip = (section > -.014) & (section < .029)
    rear = (section > .043) & (section < .082)
    relative = (afterCeiling - afterFloor) / height
    assert np.array_equal(wood[:, [0, 2]], points[:, [0, 2]])
    assert moved and np.median(relative[grip]) < .885 and np.median(relative[rear]) < .92
    inset = np.maximum(0, ceiling - shoulder)
    remaining = np.maximum(0, afterCeiling - shoulder)
    assert (remaining * upperWindow).sum() < (inset * upperWindow).sum()
    return {
        'vertices': moved,
        'gripRelativeThickness': float(np.median(relative[grip])),
        'rearRelativeThickness': float(np.median(relative[rear])),
    }


def FinishWristProfile(doc, views):
    result = FitWristProfile(doc, views)
    images, aoSamples = RebakeWoodCavities(doc, views, window=(-.024, -.006, .092, .116))
    doc['asset']['extras']['version'] = 'Type38_WristProfile79'
    return {**result, 'images': images, 'aoSamples': aoSamples, 'referencePhotos': [1, 61]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_SidePlate78'
    manifest['wristProfile'] = FinishWristProfile(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
