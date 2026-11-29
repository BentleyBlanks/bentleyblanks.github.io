"""Rebake the visible stock cavities and refine its lacquer and steel finish."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh
from scipy.ndimage import distance_transform_edt

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38AmbientOcclusion import TraceOcclusion, WoodCavity
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN
from Script_Type38SeatFit import ShapeQuery, STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StockUnderside import SeatOutline, SWIVEL
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas, WoodUseDents
from Script_Type38TailProfile import Track


def RebakeWoodCavities(doc, views, window=None):
    primitive, material, span = Surface(doc, STOCK)
    index, orm = Texture(doc, views, material['occlusionTexture'])
    _, normal = Texture(doc, views, material['normalTexture'])
    size = orm.shape[:2][::-1]
    scale = min(1, 1536 / max(size))
    grid = tuple(round(axis * scale) for axis in size)
    field, padded, valid = SurfaceAtlas(doc, views, primitive, grid, padding=4,
                                        indexSpan=span, faceDirections=True)
    side, up, length, nx, ny, _, _ = np.moveaxis(field[:, :, :7], -1, 0)
    lengthRange = Ramp(-.045, -.007, length) * (1 - Ramp(.163, .211, length))
    if window is not None:
        start, full, fade, end = window
        lengthRange *= Ramp(start, full, length) * (1 - Ramp(fade, end, length))
    underside = padded * lengthRange * Ramp(.24, .80, -ny)
    active = valid & (underside > .004)
    wood, (woodPositions, _, _) = Track(doc, views, STOCK)
    swivel, (steelPositions, _, _) = Track(doc, views, SWIVEL)
    scene, woodMesh = ShapeQuery(woodPositions, wood[3])
    steelMesh = TriangleMesh(scene, steelPositions.astype('f'), swivel[3])
    ao = np.ones_like(side)
    ao[active] = TraceOcclusion(scene, field[active, :3], field[active, 3:6],
                                np.zeros(3, dtype='u1'), 0, sampleCount=112,
                                distanceLimit=.014, bias=.00024, faceDirections=field[active, 7:10])
    pad = padded & ~valid
    near = distance_transform_edt(~valid, return_distances=False, return_indices=True)
    ao[pad] = ao[near[0, pad], near[1, pad]]
    cast = cv2.resize(cv2.GaussianBlur(ao, (0, 0), .65), size, interpolation=cv2.INTER_LINEAR)
    dents, scuffs, _ = WoodUseDents(side, up, length, nx, 0, False)
    cavities = WoodCavity(Resize(normal[:, :, :3], orm), orm,
                           Resize((.58*dents + .16*scuffs) * padded, orm))
    timber = 1 - Ramp(24, 91, orm[:, :, 2].astype('f'))
    strength = .94 * Resize(underside, orm) * timber
    original = orm[:, :, 0].astype('f') / 255.
    occlusion = cast * np.clip(1 - 1.18 * (1 - cavities), .07, 1)
    revised = orm.copy()
    revised[:, :, 0] = np.rint(255 * np.clip(original + strength * (occlusion - original), 0, 1))
    return BlendImage(doc, views, index, orm, revised), int(active.sum())


def WarmRightLacquer(doc, views, part):
    primitive, material, span = Surface(doc, part)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    # Photos 61 and 67 show the amber face between the worn band and the
    # rear of the channel. Keep the recess and the old dark patch distinct.
    panel = Ramp(-.582, -.542, length) * (1 - Ramp(-.257, -.194, length))
    right = Ramp(.19, .82, nx)
    if part == STOCK:
        clear = .26 + .74 * Ramp(.62, 1.16, GrooveProfile(up, length))
        panel *= right * clear * Ramp(.005, .016, up)
    else:
        panel *= .65 * Ramp(.20, .81, nx + .25 * ny) * Ramp(.003, .013, side)
    patch = coverage * panel
    grain = GrainNoise(39 * length, 279 * (up + .18*side), 8069)
    timber = 1 - Ramp(23, 90, orm[:, :, 2].astype('f'))
    exposed = timber * Ramp(135, 229, orm[:, :, 0].astype('f'))
    weight = Resize(patch * (.78 + .22*grain), color) * Resize(exposed, color)
    rgb = color[:, :, :3].astype('f')
    tinted = color.copy()
    tinted[:, :, :3] = np.rint(np.clip(rgb * (1 + weight[..., None] * [.185, .285, .155]), 0, 255))
    return BlendImage(doc, views, index, color, tinted)


def SoftenSeatReflection(doc, views):
    primitive, material, span = Surface(doc, SWIVEL)
    index, orm = Texture(doc, views, material['occlusionTexture'])
    data, (points, _, _) = Track(doc, views, SWIVEL)
    seat, _, local = SeatOutline(points, data[3])
    start = span[0] if span else 0
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1],
                              (start + local[0], local[1]))
    side, up, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    footprint = points[seat][:, [0, 2]]
    center = .5 * (footprint.min(0) + footprint.max(0))
    half = .5 * np.ptp(footprint, axis=0)
    across = abs((side - center[0]) / half[0])
    along = abs((length - center[1]) / half[1])
    rolledFace = coverage * Ramp(.08, .70, -ny)
    shoulders = np.exp(-((along - .37) / .205)**2)
    satin = Resize(rolledFace * shoulders, orm)
    rim = Resize(Ramp(.33, .92, across), orm)
    grain = Resize(GrainNoise(755 * length, 960 * (side + .17 * up), 4733), orm)
    rough = orm[:, :, 1].astype('f')
    target = 155 + 28 * rim + 14 * (grain - .5)
    revised = orm.copy()
    revised[:, :, 1] = np.rint(np.clip(rough + .92 * satin * np.maximum(0, target - rough), 0, 255))
    return BlendImage(doc, views, index, orm, revised)


def FinishStockSurface(doc, views):
    images, samples = RebakeWoodCavities(doc, views)
    for part in (STOCK, CROWN):
        images += WarmRightLacquer(doc, views, part)
    images += SoftenSeatReflection(doc, views)
    doc['asset']['extras']['version'] = 'Type38_StockFinish56'
    result = {'woodAoSamples': samples, 'images': sorted(set(images))}
    print('Stock finish', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_StockUnderside55'
    manifest['stockFinish'] = FinishStockSurface(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
