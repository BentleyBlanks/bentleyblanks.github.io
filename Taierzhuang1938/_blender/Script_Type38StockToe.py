"""Refine the visible wooden toe and its steel edge on the game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38SeatFit import Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StockHeel import ApplyContour, CheckHeelJoint, HEEL, STOCK, ReadGlb, Store, Track
from Script_Type38Surface import Ramp, Sample, SaveType38Assets, WoodUseDents
from Script_Type38WoodFigure import LocalMean, RegisteredScans


def RoundToe(doc, views):
    before = {part: Track(doc, views, part) for part in (STOCK, HEEL)}
    cap = before[HEEL][1][0]
    low, high = cap.min(axis=0), cap.max(axis=0)
    width, height, depth = high - low
    toeEnd = .27
    rimEnd = .56

    def Region(points):
        x, y, z = points.T
        across = abs((2 * x - low[0] - high[0]) / width)
        level = (y - low[1]) / height
        phase = (z - low[2]) / depth
        return across, level, phase

    def Fair(points):
        across, level, phase = Region(points)
        center = 1 - Ramp(.10, .88, across)
        toe = 1 - Ramp(.02, toeEnd, level)
        blend = Ramp(-2., -.04, phase) * (1 - Ramp(.08, rimEnd, phase))
        revised = points.copy()
        # The flatter bottom return continues across the wood and the steel.
        # A long blend spreads the change over the original stock triangles.
        revised[:, 2] += .29 * depth * center * toe * blend
        return revised

    moved = {}
    for part, (_, original) in before.items():
        moved[part] = ApplyContour(doc, views, part, Fair)
        changed, fresh = Track(doc, views, part)
        np.testing.assert_allclose(fresh[0], Fair(original[0].astype('d')), rtol=0, atol=2e-7)
        across, level, phase = Region(original[0])
        active = (across < .88) & (level < toeEnd) & (phase > -2.) & (phase < rimEnd)
        local = [np.where(active[:, None], new, old) for old, new in zip(original, fresh, strict=True)]
        Store(doc, views, changed, local)

    after = {part: Track(doc, views, part) for part in before}
    return moved, CheckHeelJoint(before, after, Fair)


def FinishToeWood(doc, views, scans):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    _, (cap, _, _) = Track(doc, views, HEEL)
    phase = (length - cap[:, 2].min()) / np.ptp(cap[:, 2])
    underside = covered * Ramp(-3.5, -1.25, phase) * Ramp(.32, .89, -ny)
    timber = (1 - Ramp(24, 88, orm[:, :, 2].astype('f'))) * Ramp(127, 220, orm[:, :, 0].astype('f'))
    dents, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    intact = 1 - .92 * np.maximum(dents, chips)
    weight = Resize(underside * intact, orm) * timber

    # Continue the scanned longitudinal fibres from the lower stock. Use the
    # same sample coordinates for color, micro-relief and lacquer variation.
    u, v = .284 + 2.04 * side, .710 + 1.16 * length
    grain = Sample(scans['grain'], u, v)
    body = Sample(scans['body'], u, v)
    fibre = np.clip((grain - body) / 21., -1, 1)
    stripe = np.clip((body - Sample(scans['carrier'], u, v)) / 28., -1, 1)
    gloss = (Sample(scans['gloss'], u, v) - 128) / 127
    rgb = color[:, :, :3].astype('f')
    valid = Resize(Resize(covered, orm) * timber, color)
    smooth = LocalMean(rgb, valid, 32., 34.)
    tint = np.array([7, 15, 8], dtype='f') * Resize(1 - .34 * Ramp(.02, .72, phase), color)[..., None]
    detail = Resize(.68 * stripe + .36 * fibre, color)[..., None] * [18, 12, 6]
    pigments = color.copy()
    pigments[:, :, :3] = np.rint(np.clip(rgb + Resize(weight, color)[..., None] * (
        .63 * (smooth - rgb) + tint + detail), 0, 255))

    lacquer = coat.copy()
    coatWeight = Resize(weight, coat)
    roughness = coat[:, :, 1].astype('f')
    satin = Resize(89 + 14 * gloss - 8 * fibre + 16 * Ramp(-.2, .75, phase), coat)
    lacquer[:, :, 1] = np.rint(roughness + .68 * coatWeight * (satin - roughness))

    normalWeight = Resize(weight, normal)
    active = normalWeight > .008
    scan = Resize(.64 * fibre + .36 * stripe, normal)
    dv, du = np.gradient(cv2.GaussianBlur(scan, (0, 0), .63))
    vectors = normal[active, :3].astype('f') / 127.5 - 1
    vectors[:, :2] *= 1 - .52 * normalWeight[active, None]
    vectors[:, 0] -= .49 * du[active] * normalWeight[active]
    vectors[:, 1] += .49 * dv[active] * normalWeight[active]
    normals = normal.copy()
    normals[active, :3] = np.rint((Unit(vectors) + 1) * 127.5)

    return (BlendImage(doc, views, colorIndex, color, pigments)
            + BlendImage(doc, views, coatIndex, coat, lacquer)
            + BlendImage(doc, views, normalIndex, normal, normals))


def FinishStockToe(doc, views, cache):
    moved, checked = RoundToe(doc, views)
    images = FinishToeWood(doc, views, RegisteredScans(cache))
    doc['asset']['extras']['version'] = 'Type38_StockToe87'
    return {'vertices': moved, 'clearanceSamples': checked, 'images': sorted(images),
            'referencePhotos': [21, 60]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2] / 'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_StockHeel86'
    manifest['stockToe'] = FinishStockToe(doc, views, args.cache)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
