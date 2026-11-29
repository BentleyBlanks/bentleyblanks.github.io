"""Match the visible timber tones to the assembled specimen photos."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets


def Band(low, rise, fall, high, value):
    return Ramp(low, rise, value) * (1 - Ramp(fall, high, value))


def MatchWoodTone(doc, views, part):
    primitive, material, span = Surface(doc, part)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    left = Ramp(.24, .82, -nx)
    right = Ramp(.24, .82, nx)
    fore = Band(-.958, -.907, -.708, -.648, length)
    groove = Band(-.514, -.466, -.258, -.214, length)
    lacquer = Ramp(.38, .82, GrooveProfile(up, length))
    foreEnd = fore * (1 - Ramp(-.810, -.742, length))
    rightReturn = right * groove * Ramp(-.382, -.277, length)

    gain = np.zeros((*covered.shape, 3), dtype='f')
    if part == STOCK:
        underCover = Band(-.245, -.205, -.090, -.047, length)
        heel = Band(.025, .081, .22, .244, length)
        top = Ramp(.35, .83, ny)
        upper = Ramp(.017, .035, up)
        topAhead = top * heel * (1 - Ramp(.149, .189, length))
        topHeel = top * heel * Ramp(.158, .209, length)
        lowerRight = right * groove * (1 - upper) * lacquer
        lowerLeft = left * groove * lacquer

        # #6 and #10 distinguish uneven amber flanks from darker aged ends.
        gain += (foreEnd * (left + right))[..., None] * [-.25, -.27, -.44]
        gain += (fore * (left + right))[..., None] * [.01, .09, -.20]
        gain += (underCover * left)[..., None] * [.19, .30, -.25]
        gain += (underCover * right)[..., None] * [.085, .19, -.15]
        # #67 has dark orange timber below the right groove with a recessed
        # darker return. The left flank in #8 carries a different finish.
        gain += lowerRight[..., None] * [-.20, -.27, -.50]
        gain += (lowerRight * Ramp(-.384, -.304, length))[..., None] * [-.08, -.13, -.14]
        gain += (rightReturn * upper)[..., None] * [-.17, -.22, -.42]
        gain += lowerLeft[..., None] * [.08, .015, -.16]
        # #20, #49 and #61 constrain the flanks and the upper strip separately.
        gain += (heel * left)[..., None] * [-.04, -.07, -.18]
        gain += (heel * right)[..., None] * [-.12, -.09, -.30]
        gain += topAhead[..., None] * [-.29, -.34, -.37]
        gain += topHeel[..., None] * [.12, .16, -.15]
    else:
        gain += (fore * (left + right))[..., None] * [-.03, .02, .01]
        crownEnd = right * Band(-.535, -.492, -.433, -.383, length)
        gain += (right * groove)[..., None] * [-.035, -.075, -.025]
        gain += crownEnd[..., None] * [-.24, -.23, -.27]

    # The ORM metallic channel excludes non-timber islands. Strong contact
    # shadows and the scanned grain remain in their existing channels.
    timber = 1 - Ramp(23, 90, orm[:, :, 2].astype('f'))
    strength = timber * Ramp(108, 211, orm[:, :, 0].astype('f'))
    correction = Resize(gain * covered[..., None], color) * Resize(strength, color)[..., None]
    result = color.copy()
    result[:, :, :3] = np.rint(np.clip(color[:, :, :3] * (1 + correction), 0, 255))
    return BlendImage(doc, views, index, color, result)


def FinishWoodTone(doc, views):
    images = MatchWoodTone(doc, views, STOCK) + MatchWoodTone(doc, views, CROWN)
    doc['asset']['extras']['version'] = 'Type38_WoodTone63'
    return {'images': sorted(set(images)), 'referencePhotos': [6, 8, 10, 20, 49, 61, 67]}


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
    assert doc['asset']['extras']['version'] == 'Type38_CoverSeat62'
    manifest['woodTone'] = FinishWoodTone(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
