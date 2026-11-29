"""Refine the rounded heel rim's wear on the Type38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HEEL
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band
from Script_Type38WristFinish import StockProfile


def RoundHeelRim(doc, views):
    entry, (points, _, _) = Track(doc, views, HEEL)
    floor, top = points[:, 1].min(), points[:, 1].max()
    height = top - floor
    levels = np.linspace(floor + .003 * height, top - .003 * height, 301)
    left, right = StockProfile(points[:, [2, 0, 1]], entry[3], levels)
    front, back = StockProfile(points[:, [0, 2, 1]], entry[3], levels)

    def Roll(vertices):
        fitted = vertices.copy()
        x, y, z = vertices.T
        center = np.interp(y, levels, .5 * (left + right))
        width = np.interp(y, levels, .5 * (right - left))
        seat = np.interp(y, levels, front)
        depth = np.interp(y, levels, back - front)
        across = abs(x - center) / np.maximum(width, .0001)
        visible = (z - seat) / np.maximum(depth, .0001)
        heel = (y - floor) / height
        # Roll the exposed shoulder into the side, with the seating face
        # ahead of the affected area.
        fitted[:, 2] -= .145 * depth * Ramp(.58, .95, across) * Ramp(.54, .92, visible) * Band(.08, .262, .75, .940, heel)
        return fitted

    moved = ApplyContour(doc, views, HEEL, Roll)
    _, (fitted, _, _) = Track(doc, views, HEEL)
    assert moved and np.array_equal(points[:, :2], fitted[:, :2])
    return moved


def FinishHeelRim(doc, views):
    moved = RoundHeelRim(doc, views)
    primitive, material, span = Surface(doc, HEEL)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, _, nz, _ = np.moveaxis(field, -1, 0)
    _, (points, _, _) = Track(doc, views, HEEL)
    tall = np.ptp(points[:, 1])
    bottom = points[:, 1].min()
    relativeY = (up - bottom) / tall
    wearMark = np.hypot(side + .00025, up - (bottom + .21 * tall))
    exposed = covered * Ramp(.042 * tall, .072 * tall, wearMark)
    face = exposed * Ramp(.56, .94, nz)
    rim = exposed * Band(.12, .37, .86, .985, nz) * Ramp(.14, .51, abs(nx))
    rim *= Band(.07, .30, .79, .98, relativeY)

    # Photo 21 shows small pits in the satin face and a narrow polished turn
    # down the side. Separate those changes in the base color and roughness.
    grain = GrainNoise(2050 * side, 2330 * (up + .11 * length), 8153)
    pits = Ramp(.54, .88, GrainNoise(2910 * (side + .13 * up), 2460 * up, 6131))
    age = GrainNoise(187 * side, 251 * up, 6481)
    openSteel = Ramp(125, 211, orm[:, :, 0].astype('f')) * Ramp(132, 205, orm[:, :, 2].astype('f'))
    faceWeight = Resize(face, orm) * openSteel
    edgeWeight = Resize(rim * (.71 + .29 * grain), orm) * openSteel

    rgb = base[:, :, :3].astype('f')
    tone = [89, 94, 92] + Resize(13 * (grain - .5) - 16 * pits + 12 * (age - .5), base)[..., None]
    shade = rgb + .82 * Resize(faceWeight, base)[..., None] * (tone - rgb)
    shade += Resize(edgeWeight, base)[..., None] * np.array([31, 32, 29])
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(shade, 0, 255))

    maps = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    satin = Resize(155 + 15 * (grain - .5) + 12 * pits, orm)
    polished = Resize(98 + 10 * (grain - .5), orm)
    roughness += .84 * faceWeight * (satin - roughness)
    roughness += .84 * edgeWeight * (polished - roughness)
    maps[:, :, 1] = np.rint(np.clip(roughness, 0, 255))

    images = (BlendImage(doc, views, baseIndex, base, color)
              + BlendImage(doc, views, ormIndex, orm, maps))
    doc['asset']['extras']['version'] = 'Type38_HeelRim82'
    return {'images': sorted(set(images)), 'roundedVertices': moved, 'referencePhotos': [21]}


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
    assert doc['asset']['extras']['version'] == 'Type38_HeelInsetProfile81'
    manifest['heelRim'] = FinishHeelRim(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
