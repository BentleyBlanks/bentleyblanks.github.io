"""Refine regional stain and lacquer on the game prop's visible wood."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodTone import Band


def GradeTimber(doc, views, part):
    primitive, material, span = Surface(doc, part)
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    flank = Ramp(.26, .84, abs(nx)) * (1 - Ramp(.53, .91, abs(ny)))
    fore = Band(-.958, -.885, -.230, -.191, length)
    brightEdge = BevelMask(field, covered > .90, True, False)
    dents, chips, shoulder = WoodUseDents(side, up, length, nx, 0, part == CROWN)
    surface = covered * (1 - .88 * np.maximum.reduce((dents, chips, .55 * shoulder)))
    timber = (1 - Ramp(22, 85, orm[:, :, 2].astype('f'))) * Ramp(125, 222, orm[:, :, 0].astype('f'))
    images = []

    if part == STOCK:
        heel = Band(.065, .103, .218, .247, length)
        left = heel * flank * Ramp(.22, .80, -nx)
        leftUpper = left * (1 - Ramp(.026, .049, -up))
        leftLower = left * Band(.028, .047, .070, .094, -up)
        right = heel * flank * Ramp(.22, .80, nx)
        top = heel * Ramp(.61, .93, ny)
        wrist = flank * Band(-.224, -.160, .025, .074, length)
        fore *= flank
        # Separate the amber forewood and left cheek from the darker right face.
        stain = (fore[..., None] * [-.155, -.222, -.31]
                 + wrist[..., None] * [.060, -.090, -.18]
                 + leftUpper[..., None] * [.087, -.097, -.28]
                 + leftLower[..., None] * [-.080, -.135, -.20]
                 + right[..., None] * [-.123, -.272, -.35]
                 + top[..., None] * [-.084, -.122, -.26])
        haze = (.36 * fore + .26 * wrist + .43 * leftUpper
                + .18 * leftLower + .39 * right + .48 * top)
        baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
        rgb = base[:, :, :3].astype('f')
        grade = Resize(Resize(surface[..., None] * stain, orm) * timber[..., None], base)
        color = base.copy()
        color[:, :, :3] = np.rint(np.clip(rgb * (1 + grade), 0, 255))
        images += BlendImage(doc, views, baseIndex, base, color)
    else:
        # The upper wood already has its darker, muted stain.
        exposed = fore * (.65 * flank + .35 * Ramp(.16, .80, ny))
        haze = .25 * exposed

    # Preserve the stronger response at rounded edges and retain a clear film.
    haze = Resize(surface * haze * (1 - .82 * brightEdge), orm) * timber
    film = coat.copy()
    coverage = coat[:, :, 0].astype('f')
    film[:, :, 0] = np.rint(np.minimum(coverage, np.maximum(53, coverage * (1 - Resize(haze, coat)))))
    return images + BlendImage(doc, views, coatIndex, coat, film)


def FinishTimberGrade(doc, views):
    images = GradeTimber(doc, views, STOCK) + GradeTimber(doc, views, CROWN)
    doc['asset']['extras']['version'] = 'Type38_TimberGrade101'
    return {'images': sorted(set(images)), 'referencePhotos': [6, 10, 20, 49, 61, 65, 69]}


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
    assert doc['asset']['extras']['version'] == 'Type38_HeelInsetFinish100'
    manifest['timberGrade'] = FinishTimberGrade(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
