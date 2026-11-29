"""Refine the visible guard ears and their steel finish in the Type38 prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ForeFinish import UPPER_GUARDS
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track


def FairGuardEars(doc, views):
    _, *ears = UPPER_GUARDS
    envelope = np.concatenate([Track(doc, views, part)[1][0] for part in ears])
    center = .5 * (envelope[:, 2].min() + envelope[:, 2].max())

    def Fair(points):
        revised = points.copy()
        # Keep the narrow bevel triangles distinct after float32 export and
        # the runtime's coordinate translation.
        revised[:, 2] = center + 1.0805 * (points[:, 2] - center)
        return revised

    return {part: ApplyContour(doc, views, part, Fair) for part in ears}


def FinishGuardSteel(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered, valid = SurfaceAtlas(doc, views, primitive, orm.shape[:2][::-1],
                                         padding=2, indexSpan=span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    air = Ramp(117, 219, orm[:, :, 0].astype('f'))
    outward = covered * Ramp(.22, .75, abs(nx)) * Ramp(.0025, .0048, side * nx)
    age = GrainNoise(461 * length, 483 * (up + .22 * side), 5641)
    pits = GrainNoise(1624 * length, 1726 * up, 9403)
    bevel = BevelMask(field, valid, False, False)
    rim = covered * bevel * (.35 + .65 * Ramp(.25, .75, abs(nx) + .22 * np.maximum(0, ny)))
    junction = np.exp(-((up - .0442) / .0028)**2)
    worn = rim * air * (.53 + .47 * Ramp(.22, .74, age)) * (1 - .57 * junction)
    broad = outward * air * (1 - .58 * bevel * (1 - junction))
    left = broad * Ramp(.20, .77, -nx)
    right = broad * Ramp(.20, .77, nx)
    pattern = 17 * (age - .5) + 10 * (pits - .5)
    texture = Resize(pattern, color)[..., None]
    warm = np.array([98, 86, 73], dtype='f') + texture
    cool = np.array([78, 87, 89], dtype='f') + texture
    rgb = color[:, :, :3].astype('f')
    revised = rgb + .75 * Resize(left, color)[..., None] * (warm - rgb)
    revised += .75 * Resize(right, color)[..., None] * (cool - revised)
    revised += Resize(worn, color)[..., None] * [13, 14, 12]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(revised, 0, 255))

    rough = orm[:, :, 1].astype('f')
    satin = pattern + 19 * junction
    aged = rough + .70 * left * (153 + satin - rough)
    aged += .72 * right * (152 + satin - aged)
    metal = orm[:, :, 2].astype('f')
    steel = metal + .66 * left * (198 - metal)
    steel += .68 * right * (214 - steel)
    maps = orm.copy()
    maps[:, :, 1] = np.rint(np.clip(aged - .46 * worn * np.maximum(0, aged - 92), 0, 255))
    maps[:, :, 2] = np.rint(np.clip(steel, 0, 255))
    return BlendImage(doc, views, colorIndex, color, painted) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishFrontHood(doc, views):
    ears = FairGuardEars(doc, views)
    images = []
    for part in UPPER_GUARDS:
        images += FinishGuardSteel(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_FrontHood71'
    return {'images': sorted(set(images)), 'earVertices': ears, 'referencePhotos': [4, 63]}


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
    assert doc['asset']['extras']['version'] == 'Type38_BandPatina70'
    manifest['frontHood'] = FinishFrontHood(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
