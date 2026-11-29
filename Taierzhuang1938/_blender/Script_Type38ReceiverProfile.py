"""Match the game prop's visible rear steel profile and side reflections."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import SIDE_BLOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COLLAR, DISK, CheckDiskClearance, Track


def SettleDiskCrown(points):
    result = points.copy()
    center = np.array([0, .042])
    result[:, :2] = center + .967 * (points[:, :2] - center)
    result[:, 1] -= .00082
    # Shorten the exposed neck in side view while keeping the visible disc thick.
    result[:, 2] -= .0024
    return result


def RoundCollarShoulder(points):
    result = points.copy()
    _, up, length = points.T
    # Round off the front ridge and lift the shoulders of the visible dip.
    ridge = np.exp(-((length + .0692) / .00125)**2)
    dip = Ramp(-.0677, -.0646, length) * (1 - Ramp(-.0614, -.0589, length))
    result[:, 1] += Ramp(.047, .0552, up) * (.00060 * dip - .00039 * ridge)
    return result


def ShadeSideSteel(doc, views, part, target, satin):
    primitive, material, span = Surface(doc, part)
    baseIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    exterior = covered * Ramp(.23, .85, abs(nx))
    if part == DISK:
        exterior *= 1 - Ramp(.37, .73, abs(nz))
    finish = Resize(exterior, orm) * Ramp(126, 215, orm[:, :, 2].astype('f'))
    # Keep a narrower polished return while the broad face reads as old steel.
    roll = Resize(Ramp(.10, .52, np.hypot(ny, nz)), orm)
    patina = GrainNoise(251 * length, 471 * (up + .20 * side), 3923)
    flecks = GrainNoise(1324 * length, 872 * (up + .20 * side), 4199)
    tone = np.array(target, dtype='f') + Resize(10 * (patina - .5) + 8 * (flecks - .5), color)[..., None]
    rgb = color[:, :, :3].astype('f')
    shaded = color.copy()
    strength = Resize(finish * (.80 - .25 * roll), color)[..., None]
    shaded[:, :, :3] = np.rint(np.clip(rgb + strength * (tone - rgb), 0, 255))
    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    aged = satin - 18 * roll + Resize(13 * (patina - .5), orm)
    maps[:, :, 1] = np.rint(np.clip(rough + .73 * finish * (aged - rough), 0, 255))
    return BlendImage(doc, views, baseIndex, color, shaded) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishReceiverProfile(doc, views):
    _, (original, _, _) = Track(doc, views, DISK)
    moved = {
        DISK: ApplyContour(doc, views, DISK, SettleDiskCrown),
        COLLAR: ApplyContour(doc, views, COLLAR, RoundCollarShoulder),
    }
    disk, (points, _, _) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, disk[3])
    images = ShadeSideSteel(doc, views, SIDE_BLOCK, [58, 64, 62], 132)
    images += ShadeSideSteel(doc, views, COLLAR, [95, 101, 96], 148)
    images += ShadeSideSteel(doc, views, DISK, [98, 103, 100], 142)
    doc['asset']['extras']['version'] = 'Type38_ReceiverProfile75'
    depth = float(np.ptp(points[:, 2]))
    previousDepth = float(np.ptp(original[:, 2]))
    assert abs(depth - previousDepth) < 1e-7
    return {'images': sorted(set(images)), 'outlineVertices': moved, 'clearanceSamples': checked,
            'previousSidewallToFace': previousDepth / float(np.ptp(original[:, 1])),
            'sidewallToFace': depth / float(np.ptp(points[:, 1])),
            'referencePhotos': [1, 10, 61, 69, 72]}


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
    assert doc['asset']['extras']['version'] == 'Type38_StockFigure74'
    manifest['receiverProfile'] = FinishReceiverProfile(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
