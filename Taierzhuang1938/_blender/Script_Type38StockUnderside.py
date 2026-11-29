"""Fit and finish the visible wood and steel on the underside of the game stock."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh
from scipy.ndimage import distance_transform_edt
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38AmbientOcclusion import TraceOcclusion
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import ShapeQuery, STOCK, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Attribute, Ramp, Sample, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track
from Script_Type38WoodFigure import LocalMean, RegisteredScans


SWIVEL = 'Mesh_Type38_adsNear_3'


def SeatOutline(points, faces):
    unique, weld = np.unique(points.round(5), axis=0, return_inverse=True)
    welded = weld[faces]
    pairs = np.column_stack((welded.ravel(), np.roll(welded, 1, axis=1).ravel()))
    graph = coo_matrix((np.ones(len(pairs), dtype='u1'), pairs.T), shape=(len(unique), len(unique)))
    count, labels = connected_components(graph.tocsr(), directed=False)
    assert count == 2
    seat = labels[weld] != np.bincount(labels).argmax()
    seatTriangles = seat[faces].all(axis=1)
    seatFaces = np.flatnonzero(seatTriangles)
    assert len(seatFaces) == seatFaces[-1] - seatFaces[0] + 1
    edges = np.column_stack((faces.ravel(), np.roll(faces, -1, axis=1).ravel()))
    edges = edges[np.repeat(seatTriangles, 3)]
    _, first, uses = np.unique(np.sort(weld[edges], axis=1), axis=0,
                              return_index=True, return_counts=True)
    return seat, edges[first[uses == 1]], (3 * seatFaces[0], 3 * len(seatFaces))


def RimDistance(side, length, rim):
    closest = np.full_like(side, np.inf)
    for (x0, z0), (x1, z1) in rim:
        dx, dz = x1 - x0, z1 - z0
        if dx == 0 and dz == 0:
            continue
        t = np.clip((dx * (side - x0) + dz * (length - z0)) / (dx*dx + dz*dz), 0, 1)
        np.minimum(closest, np.hypot(side - x0 - t*dx, length - z0 - t*dz), out=closest)
    return closest


def ExposeSeatShoulders(doc, views, original, seat):
    ends = original[seat, 2]
    center = .5 * (ends.min() + ends.max())
    half = .5 * np.ptp(ends)
    def TightenToStock(vertices):
        result = vertices.copy()
        axial = (vertices[seat, 2] - center) / half
        front = .00255 * Ramp(.22, .53, -axial)
        rear = .00212 * Ramp(.25, .51, axial)
        result[seat, 1] -= front + rear
        return result

    moved = ApplyContour(doc, views, SWIVEL, TightenToStock)
    _, (revised, _, _) = Track(doc, views, SWIVEL)
    assert np.array_equal(original[~seat], revised[~seat])
    return moved


def WriteAccessor(doc, views, index, values):
    accessor = doc['accessors'][index]
    accessor['count'] = len(values)
    views[accessor['bufferView']] = values.tobytes()
    if 'min' in accessor:
        accessor['min'] = np.atleast_1d(values.min(axis=0)).tolist()
    if 'max' in accessor:
        accessor['max'] = np.atleast_1d(values.max(axis=0)).tolist()


def CloseSeatEdge(doc, views, original, boundary, localSpan):
    primitive, _, span = Surface(doc, SWIVEL)
    source, (points, normals, _) = Track(doc, views, SWIVEL)
    index = primitive['indices']
    first = source[2].start
    insert = source[2].stop
    runs = points[:, 1] < original[:, 1] - .000012
    active = boundary[runs[boundary].any(axis=1)]
    edge, edges = np.unique(active, return_inverse=True)
    edges = edges.reshape(-1, 2)
    rim = points[edge]
    core = original[edge]
    radial = np.zeros_like(rim)
    radial[:, 0] = rim[:, 0] - .5 * (rim[:, 0].min() + rim[:, 0].max())
    radial[:, 2] = rim[:, 2] - np.clip(rim[:, 2], .0602, .0804)
    radial = Unit(radial)
    topNormals = Unit(.35 * normals[edge] + .65 * radial)
    wallNormals = np.concatenate((topNormals, radial))
    tangent = np.zeros((2 * len(edge), 4), dtype='f')
    tangent[:, :3] = Unit(np.cross([0, 1, 0], wallNormals))
    tangent[:, 3] = 1
    uv = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)
    additions = {
        'POSITION': np.concatenate((rim, core)),
        'NORMAL': wallNormals,
        'TEXCOORD_0': np.tile(uv[first + edge], (2, 1)),
        'TANGENT': tangent,
    }
    wall = []
    for (a, b), (va, vb) in zip(edges, active, strict=True):
        topA, topB = insert + a, insert + b
        lowA, lowB = topA + len(edge), topB + len(edge)
        if runs[va]:
            wall.append((topB, topA, lowA))
        if runs[vb]:
            wall.append((topB, lowA, lowB))
    for name, generated in additions.items():
        accessor = primitive['attributes'][name]
        originalValues = Attribute(doc, views, accessor, generated.shape[1])
        values = np.concatenate((originalValues[:insert], generated, originalValues[insert:]))
        WriteAccessor(doc, views, accessor, values.astype('<f4'))
    indices = Attribute(doc, views, index, 1).flatten().copy()
    assert doc['accessors'][index]['componentType'] == 5123
    vertexCount = 2 * len(edge)
    indices[indices >= insert] += vertexCount
    start = span[0] if span else 0
    at = start + localSpan[0] + localSpan[1]
    wallIndices = np.array(wall, dtype='<u2').ravel()
    WriteAccessor(doc, views, index, np.concatenate((indices[:at], wallIndices, indices[at:])).astype('<u2'))
    for node in doc['nodes']:
        if 'mesh' not in node or doc['meshes'][node['mesh']]['primitives'][0] is not primitive:
            continue
        for row in node['extras'].get('SourceRanges', []):
            if row['part'] == SWIVEL:
                row['vertexCount'] += vertexCount
                row['indexCount'] += len(wallIndices)
            elif row['vertexStart'] >= insert:
                row['vertexStart'] += vertexCount
                row['indexStart'] += len(wallIndices)
    return len(wall), (localSpan[0], localSpan[1] + len(wallIndices))


def ContactDelta(doc, views, primitive, span, size, oldScene, newScene, center):
    ratio = min(1, 1440 / max(size))
    grid = tuple(round(value * ratio) for value in size)
    field, _, valid = SurfaceAtlas(doc, views, primitive, grid, padding=0,
                                   indexSpan=span, faceDirections=True)
    side, _, length, _, ny, _, _ = np.moveaxis(field[:, :, :7], -1, 0)
    patch = valid & (ny < -.20) & (abs(side) < .020) & (abs(length - center) < .031)
    points = field[patch, :3]
    normals = field[patch, 3:6]
    supports = field[patch, 7:10]
    groups = np.zeros(3, dtype='u1')
    settings = dict(sampleCount=96, distanceLimit=.0105, bias=.00022, faceDirections=supports)
    before = TraceOcclusion(oldScene, points, normals, groups, 0, **settings)
    after = TraceOcclusion(newScene, points, normals, groups, 0, **settings)
    delta = np.zeros_like(side)
    delta[patch] = after - before
    distance, near = distance_transform_edt(~valid, return_indices=True)
    margin = (~valid) & (distance <= 4)
    delta[margin] = delta[near[0, margin], near[1, margin]]
    return cv2.resize(cv2.GaussianBlur(delta, (0, 0), .7), size), len(points)


def FinishUndersideWood(doc, views, scans, oldScene, newScene, center):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coatIndex, coat = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    size = orm.shape[:2][::-1]
    field, coverage = Raster(doc, views, primitive, size, span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    region = Ramp(-.040, -.006, length) * (1 - Ramp(.158, .197, length))
    underside = Ramp(.27, .83, -ny)
    timber = 1 - Ramp(25, 92, orm[:, :, 2].astype('f'))
    air = Ramp(121, 227, orm[:, :, 0].astype('f'))
    strength = Resize(coverage * region * underside, orm) * timber * air
    mask = Resize(strength, color)
    across = .284 + 2.04*side + .0013*np.sin(12*length)
    along = .710 + 1.16*length
    grain = Sample(scans['grain'], across, along)
    body = Sample(scans['body'], across, along)
    carrier = Sample(scans['carrier'], across, along)
    fibre = np.clip((grain - body) / 20, -1, 1)
    ribbon = np.clip((body - carrier) / 24, -1, 1)
    pore = (Sample(scans['pores'], across, along) - 128) / 127
    gloss = (Sample(scans['gloss'], across, along) - 128) / 127
    warmth = Ramp(-.016, .062, length)
    target = np.array([99, 45, 16], dtype='f') + Resize(warmth, color)[..., None] * [17, 11, 3]
    target *= 1 + Resize(.32*ribbon + .17*fibre + .09*pore, color)[..., None]
    base = color[:, :, :3].astype('f')
    medium = LocalMean(base, Resize(Resize(coverage, orm) * timber * air, color), 36., 44.)
    scrape = np.clip((base[:, :, 0] - medium[:, :, 0]) / 58, 0, .67)
    weight = .91 * mask * (1 - .45 * scrape)
    tinted = color.copy()
    tinted[:, :, :3] = np.rint(np.clip(base + weight[..., None] * (target - base), 0, 255))

    aoDelta, samples = ContactDelta(doc, views, primitive, span, size, oldScene, newScene, center)
    revised = orm.copy()
    revised[:, :, 0] = np.rint(np.clip(orm[:, :, 0].astype('f') + 216 * aoDelta * timber, 0, 255))
    rough = orm[:, :, 1].astype('f')
    revised[:, :, 1] = np.rint(np.clip(rough + .78*strength*(125 + Resize(13*gloss - 7*fibre, orm) - rough), 0, 255))
    lacquer = coat.copy()
    coatWeight = Resize(strength, coat)
    lacquer[:, :, 0] = np.rint(coat[:, :, 0] * (1 - .18 * coatWeight))
    lacquer[:, :, 1] = np.rint(np.clip(coat[:, :, 1].astype('f') +
                                       coatWeight * Resize(20 + 12*gloss - 8*fibre, coat), 0, 255))
    relief = Resize(.55*pore + .48*fibre + .20*ribbon, normal)
    dv, du = np.gradient(cv2.GaussianBlur(relief, (0, 0), .58))
    factor = Resize(strength, normal)
    active = factor > .003
    vectors = normal[active, :3].astype('f') / 127.5 - 1
    vectors[:, :2] *= 1 - .85 * factor[active, None]
    vectors[:, 0] -= .69 * du[active] * factor[active]
    vectors[:, 1] += .69 * dv[active] * factor[active]
    details = normal.copy()
    details[active, :3] = np.rint((Unit(vectors) + 1) * 127.5)
    images = (BlendImage(doc, views, colorIndex, color, tinted)
              + BlendImage(doc, views, ormIndex, orm, revised)
              + BlendImage(doc, views, coatIndex, coat, lacquer)
              + BlendImage(doc, views, normalIndex, normal, details))
    return images, samples


def FinishSeatSteel(doc, views, rim, localSpan, scene):
    primitive, material, span = Surface(doc, SWIVEL)
    start = span[0] if span else 0
    seatSpan = (start + localSpan[0], localSpan[1])
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    size = orm.shape[:2][::-1]
    ratio = min(1, 1200 / max(size))
    grid = tuple(round(value * ratio) for value in size)
    field, coverage, valid = SurfaceAtlas(doc, views, primitive, grid, padding=4,
                                          indexSpan=seatSpan, faceDirections=True)
    side, up, length, _, ny, _, _ = np.moveaxis(field[:, :, :7], -1, 0)
    rimDistance = RimDistance(side, length, rim)
    face = coverage * (.30 + .70 * Ramp(.08, .85, -ny))
    polish = face * Ramp(.00016, .00078, rimDistance) * (1 - Ramp(.0020, .0041, rimDistance))
    age = GrainNoise(473*length, 660*(side + .25*up), 2819)
    fine = GrainNoise(1324*length, 1518*side, 5827)
    polish *= .53 + .47 * age
    stops = rim.reshape(-1, 2)
    extent = np.ptp(stops[:, 1])
    x = (side - stops[:, 0].mean()) / (.103 * extent)
    z = (length - stops[:, 1].min() - .158 * extent) / (.103 * extent)
    radius = np.hypot(x, z)
    disc = (1 - Ramp(.74, .93, radius)) * face
    lip = np.exp(-((radius - .96) / .11)**2) * face
    slit = (1 - Ramp(.10, .205, abs(z + .11*x))) * disc
    oxide = np.array([87, 83, 74], dtype='f') + Resize(18*(age - .5) + 12*(fine - .5), color)[..., None]
    rgb = color[:, :, :3].astype('f')
    tinted = rgb + .79 * Resize(face, color)[..., None] * (oxide - rgb)
    tint = 20 * polish + 24 * disc - 31 * slit - 15 * lip
    tinted += Resize(tint, color)[..., None] * [1., .96, .88]
    colored = color.copy()
    colored[:, :, :3] = np.rint(np.clip(tinted, 0, 255))
    revised = orm.copy()
    satin = Resize(face, orm)
    rimShine = Resize(polish, orm)
    rough = orm[:, :, 1].astype('f')
    rough += .81 * satin * (137 + Resize(15*(age - .5) + 10*(fine - .5), orm) - rough)
    rough -= .60 * rimShine * np.maximum(0, rough - 82)
    revised[:, :, 1] = np.rint(np.clip(rough + Resize(28*slit - 24*disc + 12*lip, orm), 0, 255))

    exposed = valid & (ny < -.16)
    ao = np.ones_like(side)
    ao[exposed] = TraceOcclusion(scene, field[exposed, :3], field[exposed, 3:6],
                                  np.zeros(3, dtype='u1'), 0, sampleCount=72, distanceLimit=.009,
                                  bias=.00024, faceDirections=field[exposed, 7:10])
    distance, near = distance_transform_edt(~exposed, return_indices=True)
    adjacent = ~exposed & (distance <= 4) & coverage
    ao[adjacent] = ao[near[0, adjacent], near[1, adjacent]]
    prior = orm[:, :, 0].astype('f')
    baked = Resize(255 * ao, orm)
    shade = prior + .88 * Resize(exposed | adjacent, orm) * (baked - prior) - Resize(30*slit + 25*lip, orm)
    revised[:, :, 0] = np.rint(np.clip(shade, 0, 255))

    relief = Resize((.47 - .31*radius**2)*disc - .42*lip - .60*slit, normal)
    dv, du = np.gradient(cv2.GaussianBlur(relief, (0, 0), .6))
    strength = Resize(face, normal)
    patch = strength > .004
    directions = normal[patch, :3].astype('f') / 127.5 - 1
    directions[:, :2] *= 1 - .83 * strength[patch, None]
    directions[:, 0] -= du[patch]
    directions[:, 1] += dv[patch]
    details = normal.copy()
    details[patch, :3] = np.rint(np.clip((Unit(directions) + 1)*127.5, 0, 255))
    images = (BlendImage(doc, views, colorIndex, color, colored)
              + BlendImage(doc, views, ormIndex, orm, revised)
              + BlendImage(doc, views, normalIndex, normal, details))
    return images, int(exposed.sum())


def FinishStockUnderside(doc, views, cache):
    seatData, (original, _, _) = Track(doc, views, SWIVEL)
    woodData, (wood, _, _) = Track(doc, views, STOCK)
    seat, boundary, span = SeatOutline(original, seatData[3])
    rim = original[boundary][:, :, [0, 2]]
    moved = ExposeSeatShoulders(doc, views, original, seat)
    extra, span = CloseSeatEdge(doc, views, original, boundary, span)
    newData, (revised, _, _) = Track(doc, views, SWIVEL)
    center = .5 * (original[seat, 2].min() + original[seat, 2].max())
    oldScene, oldWood = ShapeQuery(wood, woodData[3])
    oldSwivel = TriangleMesh(oldScene, original.astype('f'), seatData[3])
    newScene, newWood = ShapeQuery(wood, woodData[3])
    newSwivel = TriangleMesh(newScene, revised.astype('f'), newData[3])
    images, samples = FinishUndersideWood(doc, views, RegisteredScans(cache), oldScene, newScene, center)
    steelImages, steelSamples = FinishSeatSteel(doc, views, rim, span, newScene)
    images += steelImages
    doc['asset']['extras']['version'] = 'Type38_StockUnderside55'
    result = {'seatVertices': moved, 'contactSamples': samples + steelSamples, 'addedTriangles': extra,
              'images': sorted(set(images))}
    print('Stock underside', result, flush=True)
    return result


def RecordStockUnderside(doc, views, cache, manifest, lod):
    result = FinishStockUnderside(doc, views, cache)
    extra = result['addedTriangles']
    manifest['stockUnderside'] = result
    manifest['triangles'] += extra
    manifest['exteriorTriangleDeltas'][SWIVEL] = manifest['exteriorTriangleDeltas'].get(SWIVEL, 0) + extra
    doc['asset']['extras']['runtimeTriangles'] += extra
    lod['fpsTriangles'] += extra
    lod['npcTriangles'] += extra
    assert doc['asset']['extras']['runtimeTriangles'] == manifest['triangles'] <= 80000


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_BandJunction54'
    RecordStockUnderside(doc, views, args.cache, manifest, lod)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
