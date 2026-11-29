"""Refine the light response of the exposed steel side plate on the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import SIDE_BLOCK
from Script_Type38SeatFit import Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def FinishSideSteel(doc, views):
    primitive, material, span = Surface(doc, SIDE_BLOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, up, length, nx, _, _, _ = np.moveaxis(field, -1, 0)
    _, (points, _, _) = Track(doc, views, SIDE_BLOCK)
    height = (up - points[:, 1].min()) / np.ptp(points[:, 1])
    along = (length - points[:, 2].min()) / np.ptp(points[:, 2])

    # Keep the prominent rim and recess, and give the broad face a darker
    # oxide layer with a smoother area of light wear across the rear half.
    face = covered * Ramp(.48, .88, -nx) * Band(.104, .25, .79, .91, height)
    face *= Band(.045, .22, .94, .997, along)
    oxide = GrainNoise(245 * length, 435 * up, 9281)
    grain = GrainNoise(3190 * (length + .46 * up), 6310 * up, 6697)
    smooth = .28 + .72 * Ramp(.31, .79, along)
    polish = smooth * (.72 + .28 * Ramp(.21, .76, oxide))
    exposed = Ramp(132, 220, orm[:, :, 2].astype('f')) * Ramp(125, 216, orm[:, :, 0].astype('f'))
    weight = Resize(face, orm) * exposed

    rgb = color[:, :, :3].astype('f')
    tone = np.array([61, 64, 64], dtype='f') + Resize(
        24 * polish + 7 * (grain - .5) + 5 * (oxide - .5), color)[..., None]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(rgb + .83 * Resize(weight, color)[..., None] * (tone - rgb), 0, 255))

    rough = orm[:, :, 1].astype('f')
    satin = Resize(117 - 46 * polish + 19 * (grain - .5), orm)
    maps = orm.copy()
    maps[:, :, 1] = np.rint(rough + .90 * weight * (satin - rough))

    # Add shallow texture to the steel without turning it into a stamped
    # pattern. Existing bevel normals dominate at the edge of the chart.
    fine = Resize(grain, normal)
    dv, du = np.gradient(fine)
    strength = Resize(weight, normal)
    active = strength > .008
    normals = normal[active, :3].astype('f') / 127.5 - 1
    normals[:, 0] -= .16 * du[active] * strength[active]
    normals[:, 1] += .16 * dv[active] * strength[active]
    detail = normal.copy()
    detail[active, :3] = np.rint((Unit(normals) + 1) * 127.5)

    images = (BlendImage(doc, views, colorIndex, color, painted)
              + BlendImage(doc, views, ormIndex, orm, maps)
              + BlendImage(doc, views, normalIndex, normal, detail))
    doc['asset']['extras']['version'] = 'Type38_SideSteel85'
    return {'images': sorted(images), 'referencePhotos': [18]}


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
    assert doc['asset']['extras']['version'] == 'Type38_StockGrainSatin84'
    manifest['sideSteel'] = FinishSideSteel(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
