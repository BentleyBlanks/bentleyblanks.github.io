"""Restore moving varnish highlights on the upper return of the game prop's stock."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodTone import Band


def FinishHeelEdgeGloss(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    _, orm = Texture(doc, views, material['occlusionTexture'])
    extensions = material['extensions']
    coatIndex, coat = Texture(doc, views, extensions['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, spec = Texture(doc, views, extensions['KHR_materials_specular']['specularTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)

    heel = Band(.061, .104, .216, .244, length)
    upperReturn = Band(.52, .76, .971, 1.001, ny) * Ramp(-.020, -.007, up)
    bend = BevelMask(field, covered > .9, True, False)
    dents, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    intact = covered * (1 - .93 * np.maximum(dents, chips))
    air = Ramp(139, 231, orm[:, :, 0].astype('f'))
    wood = 1 - Ramp(24, 86, orm[:, :, 2].astype('f'))
    grain = GrainNoise(72 * length, 918 * (side + .18 * up), 5629)
    polish = heel * upperReturn * intact * (.53 + .47 * bend)
    polish *= .72 + .28 * grain
    strength = Resize(polish, orm) * wood * air

    # A softer shoulder catches a narrow moving band. Use the stain and
    # the original grain to carry its color and local imperfections.
    filmWeight = Resize(strength, coat)
    film = coat.copy()
    coverage = coat[:, :, 0].astype('f')
    roughness = coat[:, :, 1].astype('f')
    film[:, :, 0] = np.rint(coverage + .82 * filmWeight * np.maximum(0, 190 - coverage))
    satin = 109 + 13 * Resize(grain - .5, coat)
    film[:, :, 1] = np.rint(roughness - .52 * filmWeight * np.maximum(0, roughness - satin))

    reflection = spec.copy()
    alpha = spec[:, :, 3].astype('f')
    reflection[:, :, 3] = np.rint(alpha + .61 * Resize(strength, spec) * np.maximum(0, 205 - alpha))
    images = BlendImage(doc, views, coatIndex, coat, film)
    images += BlendImage(doc, views, specIndex, spec, reflection)
    doc['asset']['extras']['version'] = 'Type38_HeelEdgeGloss102'
    return {'images': sorted(set(images)), 'referencePhotos': [20, 49, 61]}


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
    assert doc['asset']['extras']['version'] == 'Type38_TimberGrade101'
    manifest['heelEdgeGloss'] = FinishHeelEdgeGloss(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
