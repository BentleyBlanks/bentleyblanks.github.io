"""Match the visible rear steel and handle finish of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HANDLE
from Script_Type38RearFinish import KnurlCavity
from Script_Type38SeatFit import Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, Track


def FitHandleTip(doc, views):
    _, (shape, _, _) = Track(doc, views, HANDLE)
    lo, hi = shape[:, 0].min(), shape[:, 0].max()
    span = hi - lo
    phase = (shape[:, 0] - lo) / span
    center = np.mean(shape[(phase > .77) & (phase < .84), 1:], axis=0)

    def Warp(points):
        out = points.copy()
        along = (points[:, 0] - lo) / span
        swell = Ramp(.61, .80, along)
        out[:, 0] -= .042 * span * Ramp(.62, .98, along)
        out[:, 1:] = center + (points[:, 1:] - center) * (1 + .046 * swell[:, None])
        return out

    return ApplyContour(doc, views, HANDLE, Warp)


def RearFacetHeight(radius, angle, textureNoise):
    phase = (np.sqrt(np.maximum(radius, .12)) - .456) * 14.15
    row = np.rint(phase)
    count = np.maximum(14, np.rint((.456 + row / 14.15)**2 * 73))
    around = angle * count / (2 * np.pi) + .5 * (row % 2)
    across = around - np.rint(around)
    distance = 1.53 * abs(phase - row) + 2.20 * abs(across + .15 * (phase - row))
    facet = 1 - Ramp(.06, 1.005, distance)
    face = Ramp(.223, .30, radius) * (1 - Ramp(.937, 1.0, radius))
    return facet * face * (.78 + .22 * textureNoise)


def DressRearFace(doc, views):
    primitive, material, span = Surface(doc, DISK)
    pbr = material['pbrMetallicRoughness']
    colorIndex, color = Texture(doc, views, pbr['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered = Raster(doc, views, primitive, color.shape[:2][::-1], span)
    side, up, length, _, _, nz, _ = np.moveaxis(field, -1, 0)
    entry, (points, _, _) = Track(doc, views, DISK)
    uv = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)[entry[2]]
    center = points[np.argmin(np.sum((uv - [.408, .48])**2, axis=1))]
    radius = np.hypot(side-center[0], up-center[1]) / (.5 * np.ptp(points[:, 1]))
    angle = np.arctan2(up-center[1], side-center[0])
    facing = covered * Ramp(.31, .80, nz) * Ramp(-.0540, -.0518, length)
    age = GrainNoise(630 * side, 667 * up, 5179)
    micro = GrainNoise(1299 * side, 1189 * up, 1807)
    facets = RearFacetHeight(radius, angle, age)
    core = (1 - Ramp(.142, .228, radius)) * facing
    rim = np.exp(-((radius - .180) / .035)**2) * facing
    wear = Ramp(.18, .66, facets)
    steel = np.array([116, 117, 111], dtype='f') + (13*Resize(age-.5, color) + 9*Resize(micro-.5, color))[..., None]
    steel += Resize(Ramp(.194, .288, radius), color)[..., None] * [25, 25, 23]
    steel += Resize(wear, color)[..., None] * [27, 27, 25]
    steel += Resize(rim, color)[..., None] * [17, 16, 13]
    steel += Resize(core, color)[..., None] * [8, 4, 0]
    faceWeight = Resize(facing * np.maximum(core, .75 * Ramp(.185, .268, radius)) *
                        (1 - Ramp(.92, 1.02, radius)), color)
    rgb = color[:, :, :3].astype('f')
    updated = color.copy()
    updated[:, :, :3] = np.rint(np.clip(rgb + faceWeight[..., None]*(steel-rgb), 0, 255))

    maps = orm.copy()
    ro = orm[:, :, 1].astype('f')
    metal = orm[:, :, 2].astype('f')
    roughness = 132 - 49 * wear - 6 * core - 24 * rim + 11 * (age-.5)
    alloy = 218 + 24 * wear - 30 * core
    mixture = Resize(facing * (1 - Ramp(.94, 1.018, radius)) * (.59 + .32 * core), orm)
    maps[:, :, 1] = np.rint(ro + mixture * (Resize(roughness, orm) - ro))
    maps[:, :, 2] = np.rint(metal + mixture * (Resize(alloy, orm) - metal))
    ao = orm[:, :, 0].astype('f')
    maps[:, :, 0] = np.rint(ao + Resize(.48 * core, orm) * np.maximum(0, 245 - ao))

    height = Resize(1.54 * facets * facing + .24 * rim + .08 * facing * (micro-.5), normal)
    dv, du = np.gradient(cv2.GaussianBlur(height, (0, 0), .47))
    normalWeight = Resize(facing * (1 - Ramp(.942, 1.0, radius)), normal)
    active = normalWeight > .015
    vectors = normal[active, :3].astype('f') / 127.5 - 1
    vectors[:, :2] *= 1 - .91 * normalWeight[active, None]
    vectors[:, 0] -= du[active]
    vectors[:, 1] += dv[active]
    detail = normal.copy()
    detail[active, :3] = np.rint((Unit(vectors) + 1) * 127.5)
    annulus = Resize(facing * Ramp(.226, .295, radius) * (1 - Ramp(.91, .98, radius)), orm)
    oldCavity = Resize(KnurlCavity(normal), orm)
    baseAo = np.minimum(255, ao / (1 - .82 * oldCavity))
    reliefAo = baseAo * (1 - .91 * Resize(KnurlCavity(detail), orm))
    maps[:, :, 0] = np.rint(maps[:, :, 0] + .84 * annulus * (reliefAo - ao))
    images = BlendImage(doc, views, colorIndex, color, updated)
    images += BlendImage(doc, views, ormIndex, orm, maps)
    images += BlendImage(doc, views, normalIndex, normal, detail)
    sampled = Resize(core, color) > .82
    assert sampled.any()
    return images, [round(float(np.median(layer[:, :, 0][sampled])), 1) for layer in (color, updated)]


def DressHandleTip(doc, views):
    primitive, material, span = Surface(doc, HANDLE)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, _, _, nz, _ = np.moveaxis(field, -1, 0)
    elbow = covered * Ramp(.027, .058, side)
    patina = GrainNoise(side * 635, (up + .35*length) * 730, 2061)
    polish = Ramp(.35, .89, np.abs(nz)) * Ramp(.046, .070, side)
    rgb = color[:, :, :3].astype('f')
    tone = np.array([99, 97, 90], dtype='f') + Resize(19*(patina-.5) + 16*polish, color)[..., None]
    shaded = color.copy()
    shaded[:, :, :3] = np.rint(np.clip(rgb + .58 * Resize(elbow, color)[..., None] * (tone-rgb), 0, 255))
    pbr = orm.copy()
    rough = orm[:, :, 1].astype('f')
    wear = elbow * (8 * (patina-.5) - 7 * polish)
    pbr[:, :, 1] = np.rint(np.clip(rough + wear, 0, 255))
    return BlendImage(doc, views, colorIndex, color, shaded) + BlendImage(doc, views, ormIndex, orm, pbr)


def FinishRearSurface(doc, views):
    handle = FitHandleTip(doc, views)
    images, tone = DressRearFace(doc, views)
    images += DressHandleTip(doc, views)
    doc['asset']['extras']['version'] = 'Type38_RearSurface41'
    result = {'handleVertices': handle, 'centerRedMedian': tone, 'images': sorted(set(images))}
    print('Rear surface', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_HeelTransition40'
    manifest['rearSurface'] = FinishRearSurface(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
