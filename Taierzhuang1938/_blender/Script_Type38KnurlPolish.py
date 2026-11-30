"""Refine the worn steel reflections across the game prop's rear face."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearShoulder import ShoulderWeight
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodTone import Band


def FinishKnurlPolish(doc, views):
    center, halfSpan, front, depth = DiscFrame(doc, views)
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    x, y, z, _, _, nz, _ = np.moveaxis(field, -1, 0)
    side, up = (x - center[0]) / halfSpan[0], (y - center[1]) / halfSpan[1]
    radius = np.hypot(side, up)
    phase = (z - front) / depth
    steel = Ramp(160, 224, orm[:, :, 2].astype('f'))
    face = covered * Band(.22, .37, .86, 1.02, radius)
    face *= Ramp(.57, .89, phase) * Ramp(.46, .84, nz) * steel
    face *= 1 - Ramp(.10, .53, ShoulderWeight(side, up))

    # Distribute wear among the raised facets. The central dimple and the
    # dark shoulder keep their own finishes, and the valleys keep their AO.
    age = GrainNoise(4 * side, 7 * up + .19 * side, 1891)
    openSteel = Ramp(157, 242, orm[:, :, 0].astype('f'))
    wear = face * (.42 + .58 * openSteel) * (.58 + .42 * age)
    rgb = base[:, :, :3].astype('f')
    tone = np.array([158, 157, 151], dtype='f') + Resize(15 * (age - .5), base)[..., None]
    color = base.copy()
    color[:, :, :3] = np.rint(rgb + .57 * Resize(wear, base)[..., None] * (tone - rgb))
    shaded = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    roughTarget = 93 + 18 * age
    shaded[:, :, 1] = np.rint(roughness - .78 * wear * np.maximum(0, roughness - roughTarget))
    images = BlendImage(doc, views, baseIndex, base, color)
    images += BlendImage(doc, views, ormIndex, orm, shaded)
    doc['asset']['extras']['version'] = 'Type38_KnurlPolish99'
    return {'images': sorted(set(images)), 'referencePhotos': [40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_ShoulderPolish98'
    manifest['knurlPolish'] = FinishKnurlPolish(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
