"""Refine the visible wear on the heel and its top steel inlay."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ReferenceFit import HEEL, STOCK, HeelInset, HeelTongue
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


def FinishHeelSteel(doc, views, part):
    primitive, material, span = Surface(doc, part)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    ao, rough, alloy = (orm[:, :, i].astype('f') for i in range(3))
    air = Ramp(142, 229, ao)
    fine = GrainNoise(1893*side, 2047*(up + .18*length), 8427)
    patina = GrainNoise(265*side, 233*(up + .41*length), 8783)
    base = color[:, :, :3].astype('f')
    maps = orm.copy()
    if part == HEEL:
        _, (points, _, _) = Track(doc, views, part)
        tall = np.ptp(points[:, 1])
        centerY = points[:, 1].min() + .21*tall
        distance = np.hypot(side + .00025, up - centerY) / (.034*tall)
        face = coverage * Ramp(.49, .91, nz)
        wear = face * (1 - Ramp(.78, 1.03, distance))
        rim = face * np.exp(-((distance - 1.) / .087)**2)
        roll = coverage * Ramp(.10, .62, nz) * (1 - Ramp(.71, .96, nz))
        roll *= Ramp(.24, .76, np.hypot(nx, ny)) * (.68 + .32 * fine)
        weight = Resize(face, orm) * air
        steel = np.array([90, 96, 94], dtype='f') + Resize(
            21*(fine - .5) + 11*(patina - .5), color)[..., None]
        tinted = base + .78 * Resize(weight, color)[..., None] * (steel - base)
        tinted += Resize(53*wear - 16*rim + 8*roll, color)[..., None] * [1., .96, .86]
        satin = rough + .62 * weight * (136 + Resize(14*(fine - .5) + 10*(patina - .5), orm) - rough)
        maps[:, :, 1] = np.rint(np.clip(satin - Resize(28*wear - 17*rim + 11*roll, orm), 0, 255))
        maps[:, :, 2] = np.rint(np.clip(alloy + .38*Resize(wear, orm)*(232 - alloy), 0, 255))
        maps[:, :, 0] = np.rint(np.clip(ao - Resize(15*rim, orm), 0, 255))
    else:
        x, z = HeelInset(side, length, True)
        head = 1 - Ramp(.0028, .0043, np.hypot(x, z))
        outline = HeelTongue(side, length, True)
        tongue = coverage * (1 - Ramp(.86, 1.002, outline)) * Ramp(.38, .86, ny)
        brightEdge = np.exp(-((outline - .895) / .062)**2)
        visible = Resize(tongue * (1 - .91*head), orm) * air * Ramp(143, 217, alloy)
        edge = Resize(brightEdge, orm)
        body = visible * (1 - .74 * edge)
        tinted = base * (1 - Resize(body, color)[..., None] * [.135, .105, .047])
        maps[:, :, 1] = np.rint(np.clip(
            rough + body*(15 + Resize(9*(fine - .5), orm)) - 6*visible*edge, 0, 255))
    shaded = color.copy()
    shaded[:, :, :3] = np.rint(np.clip(tinted, 0, 255))
    return BlendImage(doc, views, index, color, shaded) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishHeelWear(doc, views):
    images = FinishHeelSteel(doc, views, HEEL) + FinishHeelSteel(doc, views, STOCK)
    doc['asset']['extras']['version'] = 'Type38_HeelWear60'
    result = {'images': sorted(set(images))}
    print('Heel wear', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_WoodLacquer59'
    manifest['heelWear'] = FinishHeelWear(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
