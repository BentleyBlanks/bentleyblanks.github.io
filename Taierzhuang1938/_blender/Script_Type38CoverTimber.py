"""Match the visible timber below the Type38 game prop's receiver cover."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodFigure import LocalMean
from Script_Type38WoodTone import Band


def FinishCoverTimber(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)

    underCover = Band(-.258, -.208, -.060, -.028, length)
    flank = Band(-.006, .008, .031, .041, up) * (1 - Ramp(.42, .80, abs(ny)))
    left = covered * underCover * flank * Ramp(.28, .84, -nx)
    right = covered * underCover * flank * Ramp(.31, .84, nx)
    timber = 1 - Ramp(24, 88, orm[:, :, 2].astype('f'))
    openWood = timber * Ramp(121, 222, orm[:, :, 0].astype('f'))
    dents, chips, shoulder = WoodUseDents(side, up, length, nx, 0, False)
    unworn = 1 - .86 * np.maximum.reduce((dents, chips, .66 * shoulder))

    # Photo 10 darkens toward the grip while keeping a warm mid-side patch.
    rear = Ramp(-.151, -.074, length)
    leftGrade = left[..., None] * ([-.04, -.10, -.21] + rear[..., None] * [-.21, -.28, -.26])
    # Photo 69 shows an amber centre patch with a darker transition forward.
    centre = np.exp(-((length + .143) / .054)**2 - ((up - .018) / .018)**2)
    forward = 1 - Ramp(-.222, -.164, length)
    rightGrade = right[..., None] * (centre[..., None] * [.09, .23, -.07]
                                      + forward[..., None] * [-.16, -.18, -.30])
    tint = (leftGrade + rightGrade) * unworn[..., None]
    rgb = base[:, :, :3].astype('f')
    valid = Resize(covered, orm) * openWood
    blendedGrain = LocalMean(rgb, Resize(valid, base), 6., 11.)
    soften = Resize(Resize((.29 * left + .22 * right) * unworn, orm) * openWood, base)
    graded = rgb + soften[..., None] * (blendedGrain - rgb)
    graded *= 1 + Resize(tint, base) * Resize(openWood, base)[..., None]
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(graded, 0, 255))

    # Broaden the highlight along the flat wood, feathering into the rounded seam.
    reflector = Ramp(.007, .019, up) * (1 - Ramp(.030, .040, up))
    filmWeight = Resize((.48 * left + .72 * right) * reflector * unworn, coat)
    filmWeight *= Resize(openWood, coat)
    film = coat.copy()
    roughness = coat[:, :, 1].astype('f')
    film[:, :, 1] = np.rint(roughness + filmWeight * np.maximum(0, 113 - roughness))
    images = BlendImage(doc, views, baseIndex, base, color) + BlendImage(doc, views, coatIndex, coat, film)
    doc['asset']['extras']['version'] = 'Type38_CoverTimber77'
    return {'images': sorted(set(images)), 'referencePhotos': [10, 69]}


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
    assert doc['asset']['extras']['version'] == 'Type38_TailFace76'
    manifest['coverTimber'] = FinishCoverTimber(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
