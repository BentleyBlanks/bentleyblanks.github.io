"""Refine the directional sheen of the game prop's exposed steel panels."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import SIDE_BLOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COVER, Track
from Script_Type38WoodTone import Band


def SatinPanel(doc, views, part):
    primitive, material, span = Surface(doc, part)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    _, (points, _, _) = Track(doc, views, part)
    phase = (length - points[:, 2].min()) / np.ptp(points[:, 2])
    exposure = Ramp(147, 231, orm[:, :, 2].astype('f')) * Ramp(155, 226, orm[:, :, 0].astype('f'))
    age = GrainNoise(79 * length, 191 * up, 7937)
    grain = GrainNoise(1640 * length, 2970 * (up + .13 * length), 5167)

    if part == SIDE_BLOCK:
        height = (up - points[:, 1].min()) / np.ptp(points[:, 1])
        face = covered * Ramp(.63, .94, -nx) * Band(.16, .32, .77, .88, height)
        face *= Band(.07, .19, .93, .997, phase)
        wear = face * Ramp(.48, .71, phase) * (1 - Ramp(.85, .98, phase))
        wear *= .70 + .30 * Ramp(.15, .73, age)
        # The dark face reflects in a concentrated patch toward the rear.
        tint = face[..., None] * np.array([-9, -7, -7], dtype='f')
        tint += wear[..., None] * np.array([18, 20, 17], dtype='f')
        satin = 61 + 9 * (grain - .5)
    else:
        face = covered * Ramp(.40, .81, nx) * Band(-.37, -.17, .53, .74, ny)
        face *= (1 - Ramp(.22, .68, abs(nz))) * Band(.10, .25, .87, .97, phase)
        # The rounded side carries a broader, broken satin reflection.
        wear = face * Band(.17, .31, .66, .91, phase) * (.59 + .41 * Ramp(.16, .82, age))
        tint = wear[..., None] * np.array([3, 6, 8], dtype='f')
        satin = 91 + 15 * (grain - .5)

    rgb = base[:, :, :3].astype('f')
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(rgb + Resize(tint, base) * Resize(exposure, base)[..., None], 0, 255))
    roughness = orm[:, :, 1].astype('f')
    maps = orm.copy()
    polished = Resize(wear, orm) * exposure
    maps[:, :, 1] = np.rint(roughness - .91 * polished * np.maximum(0, roughness - Resize(satin, orm)))
    return BlendImage(doc, views, baseIndex, base, color) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishCoverSatin(doc, views):
    images = SatinPanel(doc, views, SIDE_BLOCK) + SatinPanel(doc, views, COVER[1])
    doc['asset']['extras']['version'] = 'Type38_CoverSatin103'
    return {'images': sorted(set(images)), 'referencePhotos': [18, 69, 72]}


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
    assert doc['asset']['extras']['version'] == 'Type38_HeelEdgeGloss102'
    manifest['coverSatin'] = FinishCoverSatin(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
