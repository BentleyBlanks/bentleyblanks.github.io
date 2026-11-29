"""Fit the game prop's exposed forewood to the assembled side references."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.optimize import linprog
from scipy.sparse import coo_matrix, vstack

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import FRONT_BAND, MIDDLE_BAND
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38TailProfile import Track, Transform
from Script_Type38WoodTone import Band
from Script_Type38WristFinish import StockProfile


def ConstrainLift(doc, views, stock, warp):
    entry, (wood, _, _) = stock
    points = wood.astype('d')
    faces = entry[3]
    _, first, weld = np.unique(points, axis=0, return_index=True, return_inverse=True)
    proposed = warp(points)[:, 1] - points[:, 1]
    requested = np.maximum(proposed[first], 0)
    triangles = points[faces]
    edgeB = triangles[:, 1] - triangles[:, 0]
    edgeC = triangles[:, 2] - triangles[:, 0]
    normal = np.cross(edgeB, edgeC)
    areaSquared = (normal * normal).sum(axis=1)
    visited = (requested[weld[faces]] > 1e-10).any(axis=1) & (areaSquared > 1e-22)
    assert visited.any()

    # Vertical offsets change each triangle's projected area linearly. Keep
    # the long faces facing outward and keep adjacent offsets smooth.
    yAxis = np.array([0., 1., 0.])
    alongB = (np.cross(yAxis, edgeC[visited]) * normal[visited]).sum(axis=1) / areaSquared[visited]
    alongC = (np.cross(edgeB[visited], yAxis) * normal[visited]).sum(axis=1) / areaSquared[visited]
    coefficients = np.column_stack((-(alongB + alongC), alongB, alongC))
    active = weld[faces[visited]]
    length = len(active)
    area = coo_matrix((-coefficients.ravel(), (np.repeat(np.arange(length), 3), active.ravel())),
                      shape=(length, len(first)))
    pairs = active[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    edges = np.unique(np.sort(pairs, axis=1), axis=0)
    a, b = edges.T
    expected = requested[b] - requested[a]
    distance = np.linalg.norm(points[first[b]] - points[first[a]], axis=1)
    slack = np.maximum(abs(expected), .16 * distance + .000025)
    smooth = coo_matrix((np.tile([-1., 1.], len(edges)),
                         (np.repeat(np.arange(len(edges)), 2), edges.ravel())), shape=(len(edges), len(first)))
    result = linprog(-np.ones(len(first)), A_ub=vstack((area, smooth, -smooth)).tocsc(),
                     b_ub=np.r_[np.full(length, .79), slack + expected, slack - expected],
                     bounds=list(zip(np.zeros_like(requested), requested)), method='highs')
    if not result.success:
        raise ValueError(result.message)
    fraction = np.divide(result.x[weld], proposed, out=np.zeros_like(proposed), where=proposed > 1e-10)
    fitted = Transform(doc, views, stock, lambda sample: sample + (warp(sample) - sample) * fraction[:, None])
    resultFaces = fitted.astype('f').astype('d')[faces[visited]]
    actual = np.cross(resultFaces[:, 1] - resultFaces[:, 0], resultFaces[:, 2] - resultFaces[:, 0])
    ratio = (actual * normal[visited]).sum(axis=1) / areaSquared[visited]
    assert ratio.min() > .17
    return int(np.count_nonzero(abs(fitted[:, 1] - points[:, 1]) > .000005)), float(ratio.min())


def FitForewood(doc, views, front, rear):
    stock = Track(doc, views, STOCK)
    entry, (wood, _, _) = stock
    span = rear - front
    section = np.linspace(front, rear, 321)
    floor, ceiling = StockProfile(wood, entry[3], section)
    height = ceiling - floor
    phase = (section - front) / span
    # Photos 6 and 65 show almost parallel sides between the two bands.
    # Scale each section about the upper seam so the thin loft faces retain
    # their orientation as the lower outline rises.
    roof = float(np.median(ceiling[(phase > .21) & (phase < .79)]))
    scale = 1 - (.151 + .047 * phase) * Band(.020, .145, .840, .982, phase)

    def Fair(points):
        output = points.copy()
        _, up, length = points.T
        profile = np.interp(length, section, scale, left=1, right=1)
        output[:, 1] += (up - roof) * (profile - 1)
        return output

    moved, faceRatio = ConstrainLift(doc, views, stock, Fair)
    entry, (fitted, _, _) = Track(doc, views, STOCK)
    lower, upper = StockProfile(fitted, entry[3], section)
    middle = (phase > .23) & (phase < .77)
    ratio = np.median((upper[middle] - lower[middle]) / height[middle])
    assert moved and .74 < ratio < .95
    assert np.array_equal(wood[:, [0, 2]], fitted[:, [0, 2]])
    assert np.array_equal(wood[wood[:, 2] >= rear], fitted[wood[:, 2] >= rear])
    return moved, float(ratio), faceRatio


def ToneForewood(doc, views, front, rear):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    phase = (length - front) / (rear - front)
    exposed = covered * Band(.004, .055, .931, .993, phase) * (1 - Ramp(.34, .76, abs(ny)))
    left = exposed * Ramp(.30, .81, -nx)
    right = exposed * Ramp(.29, .81, nx)
    timber = 1 - Ramp(24, 88, orm[:, :, 2].astype('f'))
    openWood = timber * Ramp(105, 204, orm[:, :, 0].astype('f'))
    age = GrainNoise(53 * length, 290 * (up + .17 * side), 8071)
    dents, chips, shoulder = WoodUseDents(side, up, length, nx, 0, False)
    intact = 1 - .82 * np.maximum.reduce((dents, chips, .60 * shoulder))

    # The left keeps a warm patch toward the middle band. The right has its
    # amber patch nearer the front and a darker return into the middle band.
    frontStain = 1 - Ramp(.09, .36, phase)
    leftAmber = Band(.30, .51, .69, .90, phase)
    rightAmber = Band(.13, .29, .45, .66, phase)
    rightEnd = Ramp(.47, .76, phase)
    leftTint = (frontStain[..., None] * [-.38, -.48, -.56]
                + leftAmber[..., None] * [.22, .24, -.11])
    rightTint = (rightAmber[..., None] * [.27, .35, -.052]
                 + rightEnd[..., None] * [-.23, -.32, -.39])
    variation = intact * (.87 + .26 * age)
    tint = (left[..., None] * leftTint + right[..., None] * rightTint) * variation[..., None]
    rgb = base[:, :, :3].astype('f')
    color = base.copy()
    amount = Resize(tint, base) * Resize(openWood, base)[..., None]
    color[:, :, :3] = np.rint(np.clip(rgb * (1 + amount), 0, 255))

    film = coat.copy()
    roughness = coat[:, :, 1].astype('f')
    diffuseCoat = left * (.42 * frontStain + .15 * leftAmber) + right * (.16 + .43 * rightEnd)
    blend = Resize(diffuseCoat * variation, coat) * Resize(openWood, coat)
    film[:, :, 1] = np.rint(roughness + blend * np.maximum(0, 110 - roughness))
    return BlendImage(doc, views, baseIndex, base, color) + BlendImage(doc, views, coatIndex, coat, film)


def FinishForewoodProfile(doc, views):
    _, (frontBand, _, _) = Track(doc, views, FRONT_BAND)
    _, (middleBand, _, _) = Track(doc, views, MIDDLE_BAND)
    front = float(frontBand[:, 2].max())
    rear = float(middleBand[:, 2].min())
    vertices, ratio, faceRatio = FitForewood(doc, views, front, rear)
    images = ToneForewood(doc, views, front, rear)
    doc['asset']['extras']['version'] = 'Type38_ForewoodProfile80'
    return {'vertices': vertices, 'relativeThickness': ratio, 'minimumProjectedFaceRatio': faceRatio,
            'images': sorted(set(images)), 'referencePhotos': [6, 7, 65, 66]}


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
    assert doc['asset']['extras']['version'] == 'Type38_WristProfile79'
    manifest['forewoodProfile'] = FinishForewoodProfile(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
