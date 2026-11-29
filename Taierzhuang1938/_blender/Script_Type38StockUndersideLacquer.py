"""Refine the varnish reflections on the game prop's visible wooden heel."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StockHeel import HEEL, STOCK, ReadGlb, Track
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodTone import Band


def FinishUndersideLacquer(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    _, orm = Texture(doc, views, material['occlusionTexture'])
    extensions = material['extensions']
    coatIndex, coat = Texture(doc, views, extensions['KHR_materials_clearcoat']['clearcoatTexture'])
    specularIndex, specular = Texture(doc, views, extensions['KHR_materials_specular']['specularTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    _, (cap, _, _) = Track(doc, views, HEEL)
    phase = (length - cap[:, 2].min()) / np.ptp(cap[:, 2])
    heel = covered * Band(-4.9, -2.0, .62, 1.02, phase) * Ramp(.31, .90, -ny)
    timber = (1 - Ramp(24, 88, orm[:, :, 2].astype('f'))) * Ramp(128, 227, orm[:, :, 0].astype('f'))
    dents, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    protected = 1 - .92 * np.maximum(dents, chips)
    weight = Resize(heel * protected, orm) * timber

    # Concentrate the long clear highlight on the underside. The varnish
    # remains subtly uneven across the grain and around worn spots.
    fibres = GrainNoise(142 * length, 1280 * (side + .083 * up), 4741)
    film = coat.copy()
    coverage = Resize(weight, coat)
    grain = Resize(fibres, coat)
    film[:, :, 0] = np.rint(coat[:, :, 0] * (1 - coverage * (.58 - .12 * grain)))
    roughness = coat[:, :, 1].astype('f')
    gloss = 74 + 12 * (grain - .5) + Resize(11 * Ramp(.02, .76, phase), coat)
    film[:, :, 1] = np.rint(roughness + .22 * coverage * (gloss - roughness))

    # Attenuate the broad reflection below the clear film. Keep the existing
    # warm tint and the packed RGB channels of the specular image.
    reflection = specular.copy()
    reflection[:, :, 3] = np.rint(specular[:, :, 3] * (1 - .30 * Resize(weight, specular)))
    images = BlendImage(doc, views, coatIndex, coat, film)
    images += BlendImage(doc, views, specularIndex, specular, reflection)
    doc['asset']['extras']['version'] = 'Type38_StockUndersideLacquer89'
    return {'images': sorted(images), 'referencePhotos': [60]}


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
    assert doc['asset']['extras']['version'] == 'Type38_StockLowerEdge88'
    manifest['stockUndersideLacquer'] = FinishUndersideLacquer(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
