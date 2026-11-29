"""Calibrate the scanned wood's base colour against the exterior photo album."""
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


def ColorWood(doc, views, part):
    primitive, material, span = Surface(doc, part)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], span)
    _, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    left = Ramp(.20, .80, -nx)
    right = Ramp(.20, .80, nx)
    flank = left + right
    fore = Ramp(-.952, -.906, length) * (1 - Ramp(-.718, -.654, length))
    ahead = Ramp(-.742, -.688, length) * (1 - Ramp(-.619, -.599, length))
    behind = Ramp(-.627, -.594, length) * (1 - Ramp(-.553, -.492, length))
    gain = np.broadcast_to(np.array([.025, .026, -.135], dtype='f'), (*coverage.shape, 3)).copy()

    # The album shows different lacquer colour around each side of the band.
    gain += ((left * behind)[..., None] * [-.14, -.23, -.27]
             + (right * ahead)[..., None] * [.15, -.018, -.22])
    if part == STOCK:
        # Photos 6, 8 and 67 show warm timber ahead of the band and more
        # saturated lacquer around the groove, particularly on the right.
        groove = Ramp(-.490, -.449, length) * (1 - Ramp(-.265, -.218, length))
        openGrain = Ramp(.66, 1.15, GrooveProfile(up, length))
        grip = Ramp(-.301, -.249, length) * (1 - Ramp(-.053, .021, length))
        stock = Ramp(.029, .091, length)
        spine = stock * Ramp(.43, .84, ny)
        gain += ((fore * flank)[..., None] * [.315, .245, -.26]
                 + (groove * openGrain * left)[..., None] * [-.01, -.155, -.11]
                 + (groove * openGrain * right)[..., None] * [.06, -.12, -.17]
                 + (grip * flank)[..., None] * [-.17, -.15, -.18]
                 + (stock * flank)[..., None] * [.01, .04, -.045]
                 + spine[..., None] * [.07, -.02, -.13])
    else:
        crown = Ramp(.21, .78, abs(nx) + .41 * ny)
        gain += crown[..., None] * [.06, -.012, -.07]

    timber = 1 - Ramp(23, 90, orm[:, :, 2].astype('f'))
    exposed = timber * Ramp(123, 225, orm[:, :, 0].astype('f'))
    base = color[:, :, :3].astype('f')
    # Multiplying the existing diffuse colour retains the scanned fibres,
    # dark pores, bright scratches and small variation within each region.
    graded = base * (1 + Resize(coverage[..., None] * gain, color)
                     * Resize(exposed, color)[..., None])
    result = color.copy()
    result[:, :, :3] = np.rint(np.clip(graded, 0, 255))
    return BlendImage(doc, views, index, color, result)


def FinishWoodColor(doc, views):
    images = ColorWood(doc, views, STOCK) + ColorWood(doc, views, CROWN)
    doc['asset']['extras']['version'] = 'Type38_WoodColor53'
    result = {'images': sorted(set(images))}
    print('Wood colour', result, flush=True)
    return result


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
    assert doc['asset']['extras']['version'] == 'Type38_FrontPatina52'
    manifest['woodColor'] = FinishWoodColor(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
