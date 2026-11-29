"""Match photographed oxidation and timber wear at the two visible bands."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN, FRONT_BAND, MIDDLE_BAND
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


def BandBounds(doc, views, part):
    _, (points, _, _) = Track(doc, views, part)
    return float(points[:, 2].min()), float(points[:, 2].max())


def FinishBandMetal(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    air = Ramp(144, 226, orm[:, :, 0].astype('f'))
    alloy = Ramp(161, 222, orm[:, :, 2].astype('f'))
    opposed = covered * (1 - Ramp(.17, .64, abs(nz)))
    left = opposed * Ramp(.16, .78, -nx)
    right = opposed * Ramp(.16, .78, nx)
    worn = BevelMask(field, covered > .9, False, False)
    rim = covered * worn * Ramp(.17, .68, abs(nx))

    patches = GrainNoise(275 * length, 364 * (up + .28 * side), 6607)
    grain = GrainNoise(1477 * length, 1975 * (up + .17 * side), 9107)
    pitting = Ramp(.61, .91, grain * (.75 + .30 * patches))
    flecks = Resize(18 * (patches - .5) + 8 * (grain - .5) - 6 * pitting, color)[..., None]
    if part == FRONT_BAND:
        leftTone, rightTone = [79, 88, 89], [91, 88, 82]
        leftRoughness, rightRoughness = 138, 145
        polish = np.exp(-((ny - .08) / .49)**2)
    else:
        leftTone, rightTone = [75, 84, 83], [88, 83, 76]
        leftRoughness, rightRoughness = 146, 136
        polish = np.exp(-((ny - .21) / .53)**2)
    rgb = color[:, :, :3].astype('f')
    leftTone = np.array(leftTone, dtype='f') + flecks
    rightTone = np.array(rightTone, dtype='f') + flecks
    finishLeft = Resize(left * (1 - .57 * worn), orm) * alloy * air
    finishRight = Resize(right * (1 - .57 * worn), orm) * alloy * air
    reflection = Resize(rim * (.30 + .70 * Ramp(.35, .78, patches)), orm) * alloy * air
    revised = rgb + .74 * Resize(finishLeft, color)[..., None] * (leftTone - rgb)
    revised += .74 * Resize(finishRight, color)[..., None] * (rightTone - revised)
    revised += Resize(reflection, color)[..., None] * [9, 10, 9]
    colored = color.copy()
    colored[:, :, :3] = np.rint(np.clip(revised, 0, 255))

    rough = orm[:, :, 1].astype('f')
    pattern = Resize(18 * (patches - .5) + 7 * (grain - .5) - 13 * polish + 9 * pitting, orm)
    satin = rough + .69 * finishLeft * (leftRoughness + pattern - rough)
    satin += .69 * finishRight * (rightRoughness + pattern - satin)
    maps = orm.copy()
    maps[:, :, 1] = np.rint(np.clip(satin - 16 * reflection, 0, 255))

    return BlendImage(doc, views, colorIndex, color, colored) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishBandWood(doc, views, part, front, middle):
    primitive, material, span = Surface(doc, part)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, coat)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    figure = GrainNoise(83 * length, 391 * (up + .18 * side), 5551)
    face = covered * Ramp(.17, .81, abs(nx) + .24 * np.maximum(0, ny))
    left = Ramp(.16, .72, -nx)
    right = Ramp(.16, .72, nx)
    shoulder = Ramp(front[0], front[1], length) * (1 - Ramp(front[1] + .006, front[1] + .039, length))
    ahead = Ramp(middle[0] - .022, middle[0] - .003, length) * (1 - Ramp(middle[0], middle[1], length))
    behind = Ramp(middle[0], middle[1], length) * (1 - Ramp(middle[1] + .004, middle[1] + .024, length))
    frontLeft = shoulder * left
    frontRight = shoulder * right
    middleLeft = behind * left
    aged = (.66 * right + .38 * left) * ahead + .51 * right * behind
    timber = 1 - Ramp(24, 88, orm[:, :, 2].astype('f'))
    ambient = Ramp(103, 221, orm[:, :, 0].astype('f'))
    weight = Resize(face * (.66 + .34 * figure), orm) * timber * ambient
    grade = (frontLeft[..., None] * [.13, .31, .33]
             + frontRight[..., None] * [-.36, .12, .46]
             + middleLeft[..., None] * [.11, .24, .26]
             - aged[..., None] * [.14, .15, .09])
    tone = Resize(Resize(grade, orm) * weight[..., None], color)
    rgb = color[:, :, :3].astype('f')
    colored = color.copy()
    colored[:, :, :3] = np.rint(np.clip(rgb * (1 + tone), 0, 255))
    matte = Resize(Resize(frontRight + aged + .22 * frontLeft, orm) * weight, film)
    varnish = film.copy()
    varnish[:, :, 0] = np.rint(film[:, :, 0] * (1 - .28 * matte))
    varnish[:, :, 1] = np.rint(np.minimum(255, film[:, :, 1] + 25 * matte))
    return BlendImage(doc, views, index, color, colored) + BlendImage(doc, views, filmIndex, film, varnish)


def FinishBandPatina(doc, views):
    front = BandBounds(doc, views, FRONT_BAND)
    middle = BandBounds(doc, views, MIDDLE_BAND)
    images = FinishBandMetal(doc, views, FRONT_BAND) + FinishBandMetal(doc, views, MIDDLE_BAND)
    for part in (STOCK, CROWN):
        images += FinishBandWood(doc, views, part, front, middle)
    doc['asset']['extras']['version'] = 'Type38_BandPatina70'
    return {'images': sorted(set(images)), 'referencePhotos': [5, 7, 64, 66]}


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
    assert doc['asset']['extras']['version'] == 'Type38_SeatGlint69'
    manifest['bandPatina'] = FinishBandPatina(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
