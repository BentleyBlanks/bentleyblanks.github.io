"""Refine the lacquer and worn inset steel at the game prop's heel."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import distance_transform_edt

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ReferenceFit import HeelInset, STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38WoodTone import Band


def FinishHeelInset(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    heel = covered * Ramp(.37, .83, ny) * Band(.152, .187, .244, .253, length)
    insetX, insetY = HeelInset(side, length, True)
    headDistance = np.hypot(insetX, insetY)
    surround = Ramp(.0038, .0064, headDistance)
    ao, roughness, alloy = np.moveaxis(orm[:, :, :3].astype('f'), -1, 0)

    # Find the existing baked wood-steel boundary after the inset was narrowed.
    metallic = alloy >= 128
    woodDistance = distance_transform_edt(~metallic).astype('f')
    steelDistance = distance_transform_edt(metallic).astype('f')
    scale = max(orm.shape[:2]) / 2048
    timber = Resize(heel, orm) * (1 - Ramp(33, 83, alloy))
    metal = Ramp(156, 224, alloy)
    steel = Resize(heel * surround, orm) * metal
    woodSeam = timber * (1 - Ramp(1.2, 6.4, woodDistance / scale))
    plateEdge = steel * Band(.7, 2.9, 10, 18, steelDistance / scale)
    plateEdge *= Resize(1 - Ramp(.234, .246, length), orm)

    # Keep fine grain and give the top of the wood a warmer hue as it turns.
    woodTone = timber * Ramp(4, 30, woodDistance / scale) * Ramp(130, 237, ao)
    woodTone *= Resize(.79 + .21 * GrainNoise(99 * length, 706 * side, 7901), orm)
    flecks = Resize(GrainNoise(870 * side, 1460 * length, 9511), orm)
    steelFinish = steel * Ramp(147, 225, ao)
    rgb = base[:, :, :3].astype('f')
    # Leave the screw slot dark and bring out the existing curved head.
    head = Resize(heel * (1 - Ramp(.0027, .0047, headDistance)), orm) * metal
    head *= Ramp(158, 235, ao) * Ramp(63, 92, Resize(rgb[:, :, 0], orm))
    tone = np.array([105, 110, 108], dtype='f') + Resize(15 * (flecks - .5), base)[..., None]
    shade = rgb + .41 * Resize(steelFinish, base)[..., None] * (tone - rgb)
    shade += Resize(woodTone, base)[..., None] * np.array([7, 11, 1], dtype='f')
    shade += Resize(plateEdge, base)[..., None] * np.array([14, 16, 14], dtype='f')
    shade += Resize(head, base)[..., None] * np.array([19, 20, 17], dtype='f')
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(shade, 0, 255))

    # Darken the wood contact only in the narrow seam and give the exposed
    # steel round end a shorter, smoother highlight than the satin face.
    maps = orm.copy()
    maps[:, :, 0] = np.rint(ao * (1 - .15 * woodSeam))
    smooth = np.maximum(0, roughness - (96 + 14 * flecks))
    headPolish = np.maximum(0, roughness - 106)
    maps[:, :, 1] = np.rint(roughness - np.maximum(.77 * plateEdge * smooth, .68 * head * headPolish))
    film = coat.copy()
    coatWarm = Resize(woodTone, coat) * Resize(Band(.18, .38, .79, .94, ny), coat)
    coverage = coat[:, :, 0].astype('f')
    film[:, :, 0] = np.rint(np.minimum(255, coverage + 20 * coatWarm))
    film[:, :, 1] = np.rint(coat[:, :, 1] - .31 * coatWarm * np.maximum(0, coat[:, :, 1].astype('f') - 78))

    images = BlendImage(doc, views, baseIndex, base, color)
    images += BlendImage(doc, views, ormIndex, orm, maps)
    images += BlendImage(doc, views, coatIndex, coat, film)
    doc['asset']['extras']['version'] = 'Type38_HeelInsetFinish100'
    return {'images': sorted(set(images)), 'referencePhotos': [49, 50]}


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
    assert doc['asset']['extras']['version'] == 'Type38_KnurlPolish99'
    manifest['heelInsetFinish'] = FinishHeelInset(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
