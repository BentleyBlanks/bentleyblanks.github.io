"""Control the broad lacquer haze on the visible stock flanks."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodTone import Band


def FinishStockFlankReflection(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    extensions = material['extensions']
    coatIndex, coat = Texture(doc, views, extensions['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, specular = Texture(doc, views, extensions['KHR_materials_specular']['specularTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)

    dents, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    intact = 1 - .90 * np.maximum(dents, chips)
    timber = (1 - Ramp(24, 88, orm[:, :, 2].astype('f'))) * Ramp(125, 224, orm[:, :, 0].astype('f'))
    # Retain the existing varnish on the rounded upper and lower returns.
    flank = covered * intact * Band(.062, .104, .216, .247, length)
    flank *= 1 - Ramp(.23, .63, abs(ny))
    left = flank * Ramp(.40, .88, -nx) * (1 - Ramp(.030, .053, -up))
    right = flank * Ramp(.40, .88, nx) * Band(-.073, -.051, -.020, .008, up)
    upperPigment = Resize(left * (1 - Ramp(.026, .043, -up)), orm) * timber
    left, right = Resize(left, orm) * timber, Resize(right, orm) * timber

    # Restore the warmer upper cheek seen outside the flash hotspot.
    color = base.copy()
    tint = Resize(upperPigment, base)[..., None] * np.array([13, 2, -5], dtype='f')
    color[:, :, :3] = np.rint(np.clip(base[:, :, :3] + tint, 0, 255))

    film = coat.copy()
    film[:, :, 0] = np.rint(coat[:, :, 0] * (1 - Resize(.53 * left + .31 * right, coat)))
    reflection = specular.copy()
    reflection[:, :, 3] = np.rint(specular[:, :, 3] * (1 - Resize(.59 * left + .43 * right, specular)))
    images = BlendImage(doc, views, baseIndex, base, color)
    images += BlendImage(doc, views, coatIndex, coat, film)
    images += BlendImage(doc, views, specIndex, specular, reflection)
    doc['asset']['extras']['version'] = 'Type38_StockFlankReflection97'
    return {'images': sorted(set(images)), 'referencePhotos': [20, 61]}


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
    assert doc['asset']['extras']['version'] == 'Type38_RearShoulder96'
    manifest['stockFlankReflection'] = FinishStockFlankReflection(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
