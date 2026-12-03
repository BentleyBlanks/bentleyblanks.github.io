"""Refine the curved exterior surfaces at the rear of the game prop."""

from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangRearContourFit import FaceNormals, FitAxis, FitSurfaceFrames, InterpolatedVertex, WeldPoints
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangRearOppositeRelief import SIDE_PATCH
from Script_HanYangRearRoundProfiles import NEAR_REVIEW, ROTATION, ReviewProjection
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261202R86'
BASE_SHA256 = 'acfc762f0d569edfbe2648923d0f384ec40b6b2a10abd2873159de2eb9922ebc'
VERSION = '173R-20261203R87'
TRIANGLE_LIMIT = 80400
WOOD_SPLIT_BUDGET = 180
COVER_SPLIT_BUDGET = 220
PROJECT = ReviewProjection(*NEAR_REVIEW)

# The depth check on the refined game mesh identified a few points on the
# lower decorative cover to recess along the review direction.
COVER_RECESS = {
    1087: .0003779978001943584,
    1083: .00005793152402379572,
}
CONTACT_VERTICES = (490, 491, 492, 493, 494, 1084)


def EdgeData(points, faces):
    leaders, groups = WeldPoints(points)
    uses = defaultdict(int)
    for face in groups[faces]:
        for first, second in zip(face, np.roll(face, -1)):
            if first != second:
                uses[tuple(sorted((first, second)))] += 1
    return leaders, groups, np.array(list(uses)), np.array(list(uses.values()))


def ChooseEdges(scores, counts, budget, required=()):
    chosen = set(required)
    cost = int(counts[list(chosen)].sum()) if chosen else 0
    assert cost <= budget
    for index in np.argsort(-scores, kind='stable'):
        if scores[index] <= 0 or cost >= budget:
            break
        if index in chosen:
            continue
        added = int(counts[index])
        if cost + added <= budget:
            chosen.add(int(index))
            cost += added
    return sorted(chosen)


def SplitFace(face, midpoints):
    sides = [side for side, vertex in enumerate(midpoints) if vertex is not None]
    if not sides:
        return [face]
    if len(sides) == 3:
        a, b, c = face
        ab, bc, ca = midpoints
        return [(a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)]
    side = next(value for value in sides if (value-1) % 3 not in sides)
    a, b, c = face[(side + np.arange(3)) % 3]
    ab, bc = midpoints[side], midpoints[(side+1) % 3]
    if bc is None:
        return [(a, ab, c), (ab, b, c)]
    return [(a, ab, c), (ab, bc, c), (ab, b, bc)]


def Subdivide(streams, faces, groups, selection):
    arrays = {name:list(values.astype(float)) for name, values in streams.items()}
    children = []
    corrections = []
    sharedMidpoints = {}
    for face in faces:
        midpoints = []
        for first, second in zip(face, np.roll(face, -1)):
            edge = tuple(sorted((groups[first], groups[second])))
            if edge not in selection:
                midpoints.append(None)
                continue
            # Match positions across UV seams while interpolating each
            # chart from its own corner attributes.
            pair = tuple(sorted((int(first), int(second))))
            if pair not in sharedMidpoints:
                midpoint, delta = selection[edge]
                vertex = InterpolatedVertex(arrays, first, second, .5, midpoint.copy())
                sharedMidpoints[pair] = vertex
                corrections.append((vertex, delta))
            midpoints.append(sharedMidpoints[pair])
        children.extend(SplitFace(face, midpoints))

    triangles = np.asarray(children, dtype=faces.dtype)
    result = {name:np.asarray(values, dtype=streams[name].dtype) for name, values in arrays.items()}
    if not corrections:
        return result, triangles
    locations = np.array([index for index, _ in corrections])
    delta = np.array([offset for _, offset in corrections])
    positions = result['POSITION'].astype(float)
    normals = FaceNormals(positions, triangles)
    lengths = np.linalg.norm(normals, axis=1)
    visible = lengths > 1.e-12
    for fraction in (1., .65, .4, .2, 0.):
        curved = positions.copy()
        curved[locations] += fraction*delta
        curvedNormals = FaceNormals(curved, triangles)
        if np.all((normals[visible]*curvedNormals[visible]).sum(1) > .22*lengths[visible]**2):
            result['POSITION'] = curved.astype(result['POSITION'].dtype)
            break
    return result, triangles


def FitNearWood(points):
    xy = PROJECT(points)
    x, y = xy.T
    centers = np.array([[249., 413.], [295., 397.]])
    extent = np.array([[40., 31.], [35., 34.]])
    distance = np.sum(((xy[:, None, :]-centers[None, :, :])/extent[None, :, :])**2, axis=2)
    weight = 1. - Smoothstep(0., 1., distance)
    weight[:, 0] *= Smoothstep(216., 241., x)*(1.-Smoothstep(422., 438., y))
    side = Smoothstep(.006, .013, points[:, 0])*Smoothstep(.027, .037, points[:, 1])
    fitted = points.copy()
    fitted[:, 1] += side*(weight @ np.array([-.00117, .00096]))
    return fitted


def SetWoodPositions(streams, faces, shift, join=()):
    points = streams['POSITION'].astype(float)
    leaders, groups = WeldPoints(points)
    target = points.copy()
    for vertex, height in shift.items():
        target[groups == groups[vertex], 1] += height
    if join:
        target[np.isin(groups, groups[list(join)])] = points[list(join)].mean(0)
    fitted = points.copy()
    for axis in (2, 1, 0):
        if np.any(np.abs(target[leaders, axis]-fitted[leaders, axis]) > 1.e-8):
            FitAxis(points, fitted, target, faces, axis, leaders, groups)
    return {**streams, 'POSITION':fitted.astype('f4')}


def RefineWood(streams, faces):
    points = streams['POSITION'].astype(float)
    leaders, groups, keys, counts = EdgeData(points, faces)
    a, b = points[leaders[keys]].transpose(1, 0, 2)
    midpoint = (a+b)*.5
    target = FitNearWood(midpoint)
    straight = (FitNearWood(a)+FitNearWood(b))*.5
    length = np.linalg.norm(PROJECT(a)-PROJECT(b), axis=1)
    error = np.linalg.norm(target-straight, axis=1)
    score = np.where((error > 3.e-6) & (length > 3.) & (counts <= 2), error*np.sqrt(length), 0.)
    chosen = ChooseEdges(score, counts, WOOD_SPLIT_BUDGET)
    edits = {tuple(keys[i]):(midpoint[i], np.zeros(3)) for i in chosen}
    divided, triangles = Subdivide(streams, faces, groups, edits)
    fitted, _ = FitSurfaceFrames(divided, triangles.ravel(), FitNearWood, (1,))
    fitted = SetWoodPositions(fitted, triangles, {23529:-.00022}, join=(23533, 23535))
    fitted = SetWoodPositions(fitted, triangles, {23459:.00017, 23529:-.00018})
    return fitted, triangles


def RoundCover(streams, faces):
    points = streams['POSITION'].astype(float)
    leaders, groups, keys, counts = EdgeData(points, faces)
    a, b = points[leaders[keys]].transpose(1, 0, 2)
    midpoint = (a+b)*.5
    pa, pb = PROJECT(a), PROJECT(b)
    x, y = ((pa+pb)*.5).T
    length = np.linalg.norm(b-a, axis=1)
    projection = np.linalg.norm(pb-pa, axis=1)
    first, second = streams['NORMAL'][leaders[keys]].astype(float).transpose(1, 0, 2)
    bend = np.linalg.norm(first-second, axis=1)
    nearBend = (midpoint[:, 0] > .005) & (x > 239) & (x < 426) & (y > 238) & (y < 433)
    reliefFaces = np.vstack((faces[SIDE_PATCH], faces[-16:]))
    reliefEdges = set(map(tuple, np.sort(groups[reliefFaces[:, [0,1,1,2,2,0]]].reshape(-1, 2), axis=1)))
    required = [index for index, key in enumerate(keys) if tuple(key) in reliefEdges]
    score = np.where(nearBend & (projection > 3.) & (bend > .06) & (counts == 2), bend*np.sqrt(projection), 0.)
    chosen = ChooseEdges(score, counts, COVER_SPLIT_BUDGET, required)

    firstDelta = ((midpoint-a)*first).sum(1)[:, None]*first
    secondDelta = ((midpoint-b)*second).sum(1)[:, None]*second
    delta = -.34*(firstDelta+secondDelta)
    limit = np.minimum(.00038, length*.12)
    delta *= np.minimum(1., limit/np.maximum(np.linalg.norm(delta, axis=1), 1.e-10))[:, None]
    delta[(first*second).sum(1) < .30] = 0.
    edits = {tuple(keys[i]):(midpoint[i], delta[i]) for i in chosen}
    return Subdivide(streams, faces, groups, edits)


def FitCoverFoot(points):
    xy = PROJECT(points)
    distance = np.sum(((xy-[245., 429.])/[30., 26.])**2, axis=1)
    influence = (1.-Smoothstep(0., 1., distance))*Smoothstep(416., 426., xy[:, 1])
    influence *= Smoothstep(.0015, .009, points[:, 0])
    return points + influence[:, None]*np.array([-.00074, -.00086, 0.])


def RecessCover(points, offsets, direction):
    positions = points.astype(float)
    leaders, groups = WeldPoints(positions)
    step = np.zeros(len(leaders))
    for vertex, amount in offsets.items():
        step[groups[vertex]] = amount
    return (positions - step[groups, None]*direction).astype('f4')


def RefineCover(streams, faces):
    curved, triangles = RoundCover(streams, faces)
    points = curved['POSITION'].astype(float)
    leaders, groups = WeldPoints(points)
    edges = np.sort(groups[triangles[[447, 1065]][:, [0,1,1,2,2,0]]].reshape(-1, 2), axis=1)
    edits = {tuple(edge):(points[leaders[edge]].mean(0), np.zeros(3)) for edge in edges}
    divided, triangles = Subdivide(curved, triangles, groups, edits)
    fitted, _ = FitSurfaceFrames(divided, triangles.ravel(), FitCoverFoot, (0, 1))

    yaw, pitch, *_ = NEAR_REVIEW
    direction = ROTATION.T @ np.array([np.sin(yaw)*np.cos(pitch), np.sin(pitch), np.cos(yaw)*np.cos(pitch)])
    placed = fitted['POSITION'].copy()
    # Preserve the existing seating margin beneath the newly refined rim.
    original = divided['POSITION'].astype(float)
    _, groups = WeldPoints(original)
    moved = np.linalg.norm(placed-original, axis=1) > 1.e-8
    contact = np.isin(groups, groups[list(CONTACT_VERTICES)]) & moved
    placed[contact] = divided['POSITION'][contact]
    placed = RecessCover(placed, COVER_RECESS, direction)
    before = FaceNormals(original, triangles)
    after = FaceNormals(placed.astype(float), triangles)
    usable = np.linalg.norm(before, axis=1) > 1.e-12
    assert (np.einsum('ij,ij->i', before[usable], after[usable]) > 0).all()
    return {**fitted, 'POSITION':placed}, triangles


def Main(source, output):
    assert source.resolve() != output.resolve()
    baseline = sha256((source/MODEL).read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert baseline == BASE_SHA256 == report['gameSha256'] and report['exteriorFinish']['version'] == BASE
    doc, blocks = ReadAsset(source/MODEL)
    nodes = [node for node in doc['nodes'] if node['name'] in (TAIL, STOCK)]
    refinements = {}
    for node, _, streams, indices in PartStreams(doc, blocks, nodes):
        name = node['name']
        faces = indices.reshape(-1, 3)
        refine = RefineWood if name == STOCK else RefineCover
        fitted, triangles = refine(streams, faces)
        added = len(triangles) - len(faces)
        WritePart(doc, blocks, node, fitted, triangles.ravel())
        next(part for part in report['parts'] if part['part'] == name)['gameTriangles'] += added
        refinements[name] = added
    report['triangles'] += sum(refinements.values())
    assert report['triangles'] <= TRIANGLE_LIMIT
    description = 'R87 finer exterior curves and continuous wood contact'
    report['exteriorFinish'].update(version=VERSION, triangleLimit=TRIANGLE_LIMIT, tailSurfaceRefinement={
        'baseSha256':baseline, 'addedTriangles':refinements,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description, gameTriangles=report['triangles'])
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output/MODEL, doc, blocks)
    report['gameSha256'] = sha256((output/MODEL).read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, report['triangles'], report['gameSha256'])


if __name__ == '__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
