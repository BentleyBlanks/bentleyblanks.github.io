"""Soften the visible steel reflection below the game prop's front band."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets


LOWER_STEP = 'T38_407F_VisualSkin_Exterior_FrontBandLowerStep78'


def FinishBandLowerStep(doc, views):
    primitive, material, span = Surface(doc, LOWER_STEP)
    index, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, _, _, nx, _, nz, _ = np.moveaxis(field, -1, 0)
    metal = Ramp(161, 223, orm[:, :, 2].astype('f'))
    air = Ramp(90, 219, orm[:, :, 0].astype('f'))
    exposed = covered * Ramp(.22, .83, abs(nx) + .25 * abs(nz))
    weight = Resize(exposed, orm) * metal * air

    # The exposed side returns in photos 5 and 64 carry a softer reflection.
    # Lift only the smooth end of the existing roughness range.
    roughness = orm[:, :, 1].astype('f')
    shaded = orm.copy()
    shaded[:, :, 1] = np.rint(roughness + .87 * weight * np.maximum(0, 151 - roughness))
    images = BlendImage(doc, views, index, orm, shaded)
    doc['asset']['extras']['version'] = 'Type38_FrontBandLowerFinish94'
    return {'images': images, 'referencePhotos': [5, 64]}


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
    assert doc['asset']['extras']['version'] == 'Type38_BandSteelWear93'
    manifest['bandLowerFinish'] = FinishBandLowerStep(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
