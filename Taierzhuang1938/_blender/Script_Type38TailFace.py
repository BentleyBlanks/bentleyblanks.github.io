"""Refine the rear silhouette and weathered end face of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearFinish import KnurlCavity
from Script_Type38RearSurface import RearFacetHeight
from Script_Type38SeatFit import Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import COVER, DISK, CheckDiskClearance, Track


def BakeFace(doc, views, center, radius, front, depth, widthScale):
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    x, y, z, _, _, nz, _ = np.moveaxis(field, -1, 0)
    dx = (x - center[0]) / (radius * widthScale)
    dy = (y - center[1]) / radius
    ratio = np.hypot(dx, dy)
    angle = np.arctan2(dy, dx)
    phase = (z - front) / depth
    flecks = GrainNoise(1020 * x, 1115 * y, 4193)
    age = GrainNoise(346 * x, 482 * y, 5563)

    # The polished patch in photos 40 and 44 breaks up the rows in the centre.
    wornRadius = np.hypot(dx + .036, dy - .027) + .062 * (age - .5)
    tooth = RearFacetHeight(ratio, angle + .09 * ratio, age)
    tooth *= Ramp(.10, .29, wornRadius) * (1 - Ramp(.94, 1.10, ratio))
    face = covered * Ramp(.25, .75, nz) * Ramp(.65, .93, phase)
    patch = covered * (1 - Ramp(.10, .31, wornRadius)) * Ramp(.65, .90, phase)
    rim = covered * Ramp(.79, 1.04, ratio) * Ramp(.68, .96, phase) * Ramp(.18, .81, nz)
    polishing = covered * np.exp(-((ratio - .173) / .035)**2) * Ramp(.65, .93, phase)

    tone = [129, 130, 125] + Resize(32 * tooth + 18 * (age - .5)
                                   + 10 * (flecks - .5) + 6 * patch + 11 * rim
                                   + 11 * face * Ramp(.28, .52, ratio), base)[..., None]
    strength = Resize(np.maximum(face, .97 * patch) * (1 - Ramp(1.03, 1.16, ratio)), base)[..., None]
    pixels = base.copy()
    rgb = base[:, :, :3].astype('f')
    pixels[:, :, :3] = np.rint(np.clip(rgb + .93 * strength * (tone - rgb), 0, 255))

    weight = Resize(face * (1 - Ramp(1.00, 1.15, ratio)), normal)
    core = Resize(patch, normal)
    dv, du = np.gradient(cv2.GaussianBlur(Resize(tooth * face, normal), (0, 0), .52))
    active = np.maximum(weight, core) > .006
    vectors = normal[active, :3].astype('f') / 127.5 - 1
    vectors[:, :2] *= 1 - .79 * np.maximum(weight, core)[active, None]
    vectors[:, 0] -= 1.78 * du[active] * weight[active]
    vectors[:, 1] += 1.78 * dv[active] * weight[active]
    details = normal.copy()
    details[active, :3] = np.rint((Unit(vectors) + 1) * 127.5)

    maps = orm.copy()
    amount = Resize(np.maximum(face, patch) * (1 - Ramp(1.03, 1.16, ratio)), orm)
    roughness = orm[:, :, 1].astype('f')
    satin = Resize(141 - 31 * tooth - 3 * patch - 29 * polishing - 21 * rim + 10 * (age - .5), orm)
    maps[:, :, 1] = np.rint(np.clip(roughness + .88 * amount * (satin - roughness), 0, 255))
    ao = orm[:, :, 0].astype('f')
    oldCavity = Resize(KnurlCavity(normal), orm)
    newCavity = Resize(KnurlCavity(details), orm)
    surfaceAo = np.minimum(255, ao / (1 - .82 * oldCavity))
    targetAo = surfaceAo * (1 - .82 * newCavity)
    targetAo += Resize(patch, orm) * np.maximum(0, 251 - targetAo)
    maps[:, :, 0] = np.rint(np.clip(ao + .88 * amount * (targetAo - ao), 0, 255))
    return (BlendImage(doc, views, baseIndex, base, pixels)
            + BlendImage(doc, views, ormIndex, orm, maps)
            + BlendImage(doc, views, normalIndex, normal, details))


def FinishTailFace(doc, views):
    entry, (original, _, _) = Track(doc, views, DISK)
    primitive, _, _ = Surface(doc, DISK)
    uv = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)[entry[2]]
    center = original[np.argmin(np.sum((uv - [.408, .48])**2, axis=1))]
    radius = .5 * np.ptp(original[:, 1])
    depth = np.ptp(original[:, 2])
    front = original[:, 2].min()
    widthScale = .91

    def RoundShoulder(points):
        result = points.copy()
        distance = np.hypot(points[:, 0] - center[0], points[:, 1] - center[1]) / radius
        phase = (points[:, 2] - front) / depth
        band = Ramp(.72, .93, distance) * (1 - Ramp(1.06, 1.19, distance))
        turn = Ramp(.55, .81, phase) * (1 - Ramp(.94, .999, phase))
        result[:, 2] -= .00060 * band * turn
        result[:, 0] = center[0] + widthScale * (points[:, 0] - center[0])
        return result

    count = ApplyContour(doc, views, DISK, RoundShoulder)
    entry, (points, normals, tangents) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, entry[3])
    coverWidth = np.ptp(np.concatenate([Track(doc, views, name)[1][0] for name in COVER])[:, 0])
    assert abs(float(np.ptp(points[:, 2]) - depth)) < 1e-7
    assert np.array_equal(points[:, 1], original[:, 1])
    # Wear softens the specular transition across the shallow pressed centre.
    x, y = (points[:, :2] - center[:2]).T
    local = np.hypot(x / widthScale, y) / radius
    polishedCenter = (1 - Ramp(.17, .36, local)) * Ramp(.65, .91, (points[:, 2] - front) / depth)
    smooth = (polishedCenter > .001) & (normals[:, 2] > .50)
    normals = normals.copy()
    tangents = tangents.copy()
    normals[smooth, :2] *= 1 - .54 * polishedCenter[smooth, None]
    normals[smooth] = Unit(normals[smooth])
    tangent = tangents[smooth, :3]
    tangents[smooth, :3] = Unit(tangent - (tangent * normals[smooth]).sum(axis=1, keepdims=True) * normals[smooth])
    Store(doc, views, entry, (points, normals, tangents))
    images = BakeFace(doc, views, center, radius, front, depth, widthScale)
    doc['asset']['extras']['version'] = 'Type38_TailFace76'
    return {'images': sorted(set(images)), 'outlineVertices': count, 'clearanceSamples': checked,
            'widthScale': float(np.ptp(points[:, 0]) / np.ptp(original[:, 0])),
            'widthToCover': float(np.ptp(points[:, 0]) / coverWidth),
            'referencePhotos': [39, 40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_ReceiverProfile75'
    manifest['tailFace'] = FinishTailFace(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
