"""Refine the wooden stock's visible lower edge and underside stain."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ForewoodProfile import ConstrainLift
from Script_Type38PhotoFinish import HEEL
from Script_Type38SeatFit import ShapeQuery, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StockHeel import ReadGlb, STOCK, Store, Track
from Script_Type38StockUnderside import SeatOutline, SWIVEL, WriteAccessor
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodTone import Band
from Script_Type38WristFinish import StockProfile


def MountWitness(stock, mount):
    mountPart, (metal, _, _) = mount
    seat, _, _ = SeatOutline(metal, mountPart[3])
    low, high = metal[seat].min(axis=0), metal[seat].max(axis=0)
    x, z = np.meshgrid(np.linspace(low[0], high[0], 151), np.linspace(low[2], high[2], 181))
    part, (wood, _, _) = stock
    origins = np.column_stack((x.ravel(), np.full(x.size, wood[:, 1].min() - .02), z.ravel())).astype('f')
    rays = np.broadcast_to([0, 1, 0], origins.shape).astype('f')
    scene, mesh = ShapeQuery(wood, part[3])
    hits = scene.run(origins, rays, output=1)
    visible = hits['geomID'] >= 0
    assert visible.sum() > 20_000
    _, weld = np.unique(wood, axis=0, return_inverse=True)
    locked = np.isin(weld, weld[part[3][hits['primID'][visible]]])
    return locked, origins, rays, hits


def SplitMountFaces(doc, views, stock, mountHits, position):
    part, (wood, normals, tangents) = stock
    primitive, _, span = Surface(doc, STOCK)
    assert span is None
    faces = part[3]
    locations, weld = np.unique(wood, axis=0, return_inverse=True)
    supporting = faces[np.unique(mountHits['primID'][mountHits['geomID'] >= 0])]
    cut = set()
    for face in supporting:
        for a, b in zip(face, np.roll(face, -1), strict=True):
            if (wood[a, 2] - position) * (wood[b, 2] - position) < 0:
                cut.add(tuple(sorted((weld[a], weld[b]))))
    shared = {}
    for edge in cut:
        a, b = locations[list(edge)].astype('d')
        point = a + (position - a[2]) / (b[2] - a[2]) * (b - a)
        point[2] = position
        shared[edge] = point.astype('f')

    uvIndex = primitive['attributes']['TEXCOORD_0']
    uv = Attribute(doc, views, uvIndex, 2)
    newPoints, newNormals, newTangents, newUv = [], [], [], []
    vertices = {}

    def Vertex(a, b, edge):
        key = tuple(sorted((a, b)))
        if key not in vertices:
            offset = (position - wood[a, 2]) / (wood[b, 2] - wood[a, 2])
            normal = Unit(normals[a] + offset * (normals[b] - normals[a]))
            tangent = tangents[a, :3] + offset * (tangents[b, :3] - tangents[a, :3])
            assert tangents[a, 3] == tangents[b, 3]
            vertices[key] = len(wood) + len(newPoints)
            newPoints.append(shared[edge])
            newNormals.append(normal)
            newTangents.append(np.r_[Unit(tangent - normal * (normal @ tangent)), tangents[a, 3]])
            newUv.append(uv[a] + offset * (uv[b] - uv[a]))
        return vertices[key]

    # Split both sides of every crossed welded edge, including UV duplicates.
    refined = []
    for face in faces:
        splits = {}
        for i, (a, b) in enumerate(zip(face, np.roll(face, -1), strict=True)):
            edge = tuple(sorted((weld[a], weld[b])))
            if edge in cut:
                splits[i] = Vertex(a, b, edge)
        if len(splits) == 1:
            i, point = next(iter(splits.items()))
            a, b, c = np.roll(face, -i)
            refined.extend(((a, point, c), (point, b, c)))
        elif len(splits) == 2:
            uncut = next(i for i in range(3) if i not in splits)
            a, b, c = np.roll(face, -(uncut + 1))
            p, q = splits[(uncut + 1) % 3], splits[(uncut + 2) % 3]
            refined.extend(((a, p, c), (p, b, q), (p, q, c)))
        else:
            assert not splits
            refined.append(face)

    attributes = primitive['attributes']
    for key, old, added in (('POSITION', wood, newPoints), ('NORMAL', normals, newNormals),
                            ('TANGENT', tangents, newTangents), ('TEXCOORD_0', uv, newUv)):
        WriteAccessor(doc, views, attributes[key], np.vstack((old, added)).astype('<f4'))
    index = primitive['indices']
    kind = {5123: '<u2', 5125: '<u4'}[doc['accessors'][index]['componentType']]
    assert len(wood) + len(newPoints) <= np.iinfo(np.dtype(kind)).max + 1
    WriteAccessor(doc, views, index, np.asarray(refined, dtype=kind).ravel())
    return len(refined) - len(faces)


def FitStockLowerEdge(doc, views):
    cap = Track(doc, views, HEEL)[1][0]
    mount = Track(doc, views, SWIVEL)
    part, original = Track(doc, views, STOCK)
    _, origins, rays, before = MountWitness((part, original), mount)
    height = np.ptp(cap[:, 1])
    start = mount[1][0][:, 2].max() + .02 * height
    end = cap[:, 2].min() - .40 * height
    added = SplitMountFaces(doc, views, (part, original), before, start)
    part, original = Track(doc, views, STOCK)
    locked, _, _, _ = MountWitness((part, original), mount)
    sections = np.linspace(start, end, 271)
    floor, top = StockProfile(original[0], part[3], sections)
    roof = float(np.median(top))

    def Sweep(points):
        revised = points.copy()
        _, up, length = points.T
        phase = (length - start) / (end - start)
        # Lift the broad underside behind the loop and blend back into the toe.
        # Hold the faces directly beneath the existing mount in place.
        revised[:, 1] += .17 * np.maximum(0., roof - up) * Band(0, .43, .55, 1, phase) * ~locked
        return revised

    moved, faceRatio = ConstrainLift(doc, views, (part, original), Sweep)
    changed, revised = Track(doc, views, STOCK)
    outside = locked | (original[0][:, 2] <= start) | (original[0][:, 2] >= end) | (original[0][:, 1] >= roof)
    localized = [np.where(outside[:, None], old, new) for old, new in zip(original, revised, strict=True)]
    Store(doc, views, changed, localized)
    lower, upper = StockProfile(localized[0], changed[3], sections)
    assert moved and np.median(lower - floor) > 0
    assert np.all(np.diff(lower) <= .000025)
    assert np.max(abs(upper - top)) < .015 * height
    scene, mesh = ShapeQuery(localized[0], changed[3])
    after = scene.run(origins, rays, output=1)
    visible = before['geomID'] >= 0
    assert np.array_equal(visible, after['geomID'] >= 0)
    np.testing.assert_allclose(before['tfar'][visible], after['tfar'][visible], rtol=0, atol=2e-6)
    return moved, faceRatio, int(visible.sum()), added


def GradeUndersideStain(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    _, (cap, _, _) = Track(doc, views, HEEL)
    heel = (length - cap[:, 2].min()) / np.ptp(cap[:, 2])
    underside = covered * Ramp(-3.6, -1.42, heel) * Ramp(.34, .87, -ny)
    underside *= 1 - .37 * Ramp(.04, .73, heel)
    dents, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    intact = 1 - .93 * np.maximum(dents, chips)
    wood = (1 - Ramp(24, 88, orm[:, :, 2].astype('f'))) * Ramp(127, 222, orm[:, :, 0].astype('f'))
    weight = Resize(Resize(underside * intact, orm) * wood, color)

    # Pull the midtone stain toward the amber of photo 60. Around the warm
    # axis, keep the brightness close and taper the change before clipping.
    rgb = color[:, :, :3].astype('f')
    luminance = rgb @ np.array([.2126, .7152, .0722], dtype='f')
    chroma = rgb - luminance[..., None]
    lowest, highest = rgb.min(axis=2), rgb.max(axis=2)
    lower = .84 * lowest / np.maximum(luminance - lowest, 1.)
    upper = (255 - highest) / np.maximum(highest - luminance, 1.)
    boost = np.minimum(.34 * weight, np.minimum(lower, upper))
    revised = color.copy()
    amber = rgb + boost[..., None] * chroma + weight[..., None] * [1, 3.5, 0]
    revised[:, :, :3] = np.rint(np.clip(amber, 0, 255))
    return BlendImage(doc, views, index, color, revised)


def FinishStockLowerEdge(doc, views, manifest, lod):
    moved, faceRatio, samples, added = FitStockLowerEdge(doc, views)
    images = GradeUndersideStain(doc, views)
    manifest['triangles'] += added
    assert manifest['triangles'] <= 80_000
    doc['asset']['extras']['runtimeTriangles'] = manifest['triangles']
    lod['fpsTriangles'] += added
    lod['npcTriangles'] += added
    doc['asset']['extras']['version'] = 'Type38_StockLowerEdge88'
    return {'vertices': moved, 'trianglesAdded': added, 'minimumProjectedFaceRatio': faceRatio,
            'mountSamples': samples, 'images': images,
            'referencePhotos': [1, 60, 61]}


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
    assert doc['asset']['extras']['version'] == 'Type38_StockToe87'
    manifest['stockLowerEdge'] = FinishStockLowerEdge(doc, views, manifest, lod)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
