"""Refine the stock and buttplate silhouettes of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HEEL
from Script_Type38SeatFit import ShapeQuery, STOCK, Store
from Script_Type38SpecimenDetails import ApplyContour
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


def RearDepth(entry, origins):
    part, (points, _, _) = entry
    scene, mesh = ShapeQuery(points, part[3])
    rays = np.broadcast_to([0, 0, -1], origins.shape).astype('f')
    hit = scene.run(origins, rays, output=1)
    return np.where(hit['geomID'] >= 0, hit['tfar'], np.inf)


def CheckHeelJoint(before, after, warp):
    plate = before[HEEL][1][0]
    low, high = plate.min(axis=0), plate.max(axis=0)
    # Follow the same rear-view locations through the common wood/metal warp.
    x, y = np.meshgrid(np.linspace(low[0], high[0], 181), np.linspace(low[1], high[1], 281))
    origins = np.column_stack((x.ravel(), y.ravel(), np.full(x.size, high[2] + .1)))
    oldPlate = RearDepth(before[HEEL], origins.astype('f'))
    oldWood = RearDepth(before[STOCK], origins.astype('f'))
    mapped = warp(origins).astype('f')
    newPlate = RearDepth(after[HEEL], mapped)
    newWood = RearDepth(after[STOCK], mapped)
    visible = np.isfinite(oldPlate) & np.isfinite(newPlate)
    oldCovered = visible & (oldWood < oldPlate - .00005)
    newCovered = visible & (newWood < newPlate - .00005)
    assert visible.sum() > 30_000
    assert (np.isfinite(oldPlate) ^ np.isfinite(newPlate)).sum() < 20
    assert not np.any(newCovered & ~oldCovered), 'Wood projects through the outer steel face'
    return int(visible.sum())


def FinishStockHeel(doc, views):
    before = {part: Track(doc, views, part) for part in (STOCK, HEEL)}
    cap = before[HEEL][1][0]
    height = float(np.ptp(cap[:, 1]))
    pivot = cap[:, 1].min() + .80 * height
    back = cap[:, 2].max()
    start, full = back - 1.24 * height, back - .36 * height
    assert full < cap[:, 2].min()

    def Taper(points):
        fitted = points.copy()
        # Blend behind the strap mount. At the heel the same affine transform
        # carries both sides of the existing wood-to-steel join.
        weight = Ramp(start, full, points[:, 2])
        fitted[:, 1] -= .09 * weight * (points[:, 1] - pivot)
        return fitted

    moved = {}
    for part, (_, original) in before.items():
        moved[part] = ApplyContour(doc, views, part, Taper)
        changed, fresh = Track(doc, views, part)
        np.testing.assert_allclose(fresh[0], Taper(original[0].astype('d')), rtol=0, atol=2e-7)
        # Retain the original frames ahead of the local blend, including in
        # the front of the continuous wood mesh.
        outside = original[0][:, 2, None] <= start
        localized = [np.where(outside, old, updated) for old, updated in zip(original, fresh, strict=True)]
        Store(doc, views, changed, localized)

    after = {part: Track(doc, views, part) for part in before}
    checked = CheckHeelJoint(before, after, Taper)
    doc['asset']['extras']['version'] = 'Type38_StockHeel86'
    return {'vertices': moved, 'clearanceSamples': checked, 'referencePhotos': [1, 20, 21, 61]}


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
    assert doc['asset']['extras']['version'] == 'Type38_SideSteel85'
    manifest['stockHeel'] = FinishStockHeel(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
