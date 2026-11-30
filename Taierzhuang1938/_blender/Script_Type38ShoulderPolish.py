"""Restore narrow, worn steel reflections along the game prop's rear shoulder."""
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


def FinishShoulderPolish(doc, views):
    center, halfSpan, front, depth = DiscFrame(doc, views)
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    x, y, z, _, _, nz, _ = np.moveaxis(field, -1, 0)
    side, up = (x - center[0]) / halfSpan[0], (y - center[1]) / halfSpan[1]
    phase = (z - front) / depth
    shoulder = ShoulderWeight(side, up)
    age = GrainNoise(6 * side, 15 * up, 5719)

    # Follow the existing shoulder into the perimeter of the textured face.
    # Retain patchy wear along the edge and leave the centre of the shoulder dark.
    turn = covered * Band(.10, .30, .49, .74, shoulder) * Ramp(.46, .83, phase)
    turn *= Ramp(.17, .65, nz) * Ramp(-.46, .20, up)
    steel = Ramp(146, 220, orm[:, :, 2].astype('f'))
    edge = turn * steel * (.56 + .44 * Ramp(.23, .78, age))
    # The upper return carries broader satin wear where it turns away from the face.
    crown = covered * Band(.23, .46, .78, .98, phase) * Ramp(.20, .62, up)
    crown *= (1 - Ramp(.20, .59, nz)) * steel
    wear = np.maximum(edge, .62 * crown)

    color = base.copy()
    rgb = base[:, :, :3].astype('f')
    tone = np.array([147, 148, 145], dtype='f')
    color[:, :, :3] = np.rint(rgb + .65 * Resize(wear, base)[..., None] * (tone - rgb))
    shaded = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    target = 76 + 17 * age
    satin = np.maximum(0, roughness - (106 + 11 * age))
    polished = .91 * edge * np.maximum(0, roughness - target)
    shaded[:, :, 1] = np.rint(roughness - np.maximum(polished, .76 * crown * satin))
    images = BlendImage(doc, views, baseIndex, base, color)
    images += BlendImage(doc, views, ormIndex, orm, shaded)
    doc['asset']['extras']['version'] = 'Type38_ShoulderPolish98'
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
    assert doc['asset']['extras']['version'] == 'Type38_StockFlankReflection97'
    manifest['shoulderPolish'] = FinishShoulderPolish(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
