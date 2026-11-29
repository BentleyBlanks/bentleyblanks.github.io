"""Refine the visible steel finish of the game prop's rear disk."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearSurface import RearFacetHeight
from Script_Type38SeatFit import Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, Track


def FinishTailWear(doc, views):
    primitive, material, span = Surface(doc, DISK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, _, _, nz, _ = np.moveaxis(field, -1, 0)
    entry, (points, _, _) = Track(doc, views, DISK)
    uv = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)[entry[2]]
    center = points[np.argmin(np.sum((uv - [.408, .48])**2, axis=1))]
    radius = np.hypot(side-center[0], up-center[1]) / (.5 * np.ptp(points[:, 1]))
    angle = np.arctan2(up-center[1], side-center[0])
    face = covered * Ramp(.23, .77, nz) * Ramp(-.0540, -.0518, length)
    centerWear = face * (1 - Ramp(.197, .289, radius))
    sideWall = covered * (1 - Ramp(.16, .70, abs(nz))) * Ramp(-.063, -.056, length)
    fine = GrainNoise(1370*side, 1199*up, 8191)
    age = GrainNoise(595*side, 626*up, 6719)
    crests = RearFacetHeight(radius, angle, age)
    burnish = face * Ramp(.45, .86, crests) * Ramp(.27, .36, radius)
    burnish *= (1 - Ramp(.90, .975, radius)) * (.48 + .52 * fine)

    # Soften the circular texture contrast in the old wear patch while the
    # neighbouring diamond crests retain their individual metal highlights.
    rgb = color[:, :, :3].astype('f')
    surround = Resize(face * Ramp(.290, .330, radius) * (1 - Ramp(.36, .41, radius)), color) > .60
    assert surround.any()
    tone = np.median(rgb[surround], axis=0) * [.91, .91, .89]
    target = tone + Resize(11*(age - .5) + 7*(fine - .5), color)[..., None]
    shaded = rgb + .875 * Resize(centerWear, color)[..., None] * (target - rgb)
    shaded *= 1 - Resize(sideWall, color)[..., None] * [.19, .15, .09]
    shaded += Resize(burnish, color)[..., None] * [19, 20, 19]
    adjusted = color.copy()
    adjusted[:, :, :3] = np.rint(np.clip(shaded, 0, 255))

    maps = orm.copy()
    centerAmount = Resize(centerWear, orm)
    matteCore = Resize(centerWear * (1 - Ramp(.100, .158, radius)), orm)
    sideAmount = Resize(sideWall, orm)
    polish = Resize(burnish, orm)
    ao, rough, metal = (orm[:, :, c].astype('f') for c in range(3))
    maps[:, :, 0] = np.rint(np.clip(ao + .85 * centerAmount * np.maximum(0, 235 - ao), 0, 255))
    satin = rough + .74 * matteCore * (146 + Resize(13*(age - .5), orm) - rough)
    maps[:, :, 1] = np.rint(np.clip(satin + 12*sideAmount - 26*polish, 0, 255))
    maps[:, :, 2] = np.rint(np.clip(metal + .32*polish*(248 - metal), 0, 255))

    details = normal.copy()
    weight = Resize(centerWear, normal)
    active = weight > .003
    values = normal[active, :3].astype('f') / 127.5 - 1
    values[:, :2] *= 1 - .86 * weight[active, None]
    details[active, :3] = np.rint(np.clip((Unit(values) + 1) * 127.5, 0, 255))
    images = (BlendImage(doc, views, colorIndex, color, adjusted)
              + BlendImage(doc, views, ormIndex, orm, maps)
              + BlendImage(doc, views, normalIndex, normal, details))
    doc['asset']['extras']['version'] = 'Type38_TailWear58'
    result = {'images': sorted(set(images))}
    print('Tail wear', result, flush=True)
    return result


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
    assert doc['asset']['extras']['version'] == 'Type38_WristContour57'
    manifest['tailWear'] = FinishTailWear(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
