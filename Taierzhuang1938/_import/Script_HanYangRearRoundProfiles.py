"""Refine the visible curves of the game prop's static decorative cover."""

from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangRearContourFit import FaceNormals, FitAxis, FitSurfaceFrames, InterpolatedVertex, WeldPoints
from Script_HanYangRearOppositeRelief import SIDE_PATCH
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261202R84'
VERSION = '173R-20261202R85'
REVIEW_ANCHOR = np.array([0., .04194, -.0548])
NEAR_REVIEW = (2.528492647454539, .405, .048, 8649.265891627261, (78.78234100341797, 370.3161926269531))
OPPOSITE_REVIEW = (.642995, .285, .0579645, 6301.72, (1008.508, 405.127))
ROTATION = np.array([[0., 0., 1.], [0., 1., 0.], [-1., 0., 0.]])

# The artwork is fitted in review pixels. Six earlier subpixel edge cuts
# near the end of the lower return supply the samples for the visible bend.
LOWER_CUTS = [(889, 933), (888, 932), (893, 937), (892, 936), (891, 935), (879, 923)]
BEND_CUTS = [
    ((302, 2), (835, 2), .57),
    ((300, 2), (833, 2), .43),
    ((299, 1), (832, 1), .57),
    ((304, 2), (837, 2), .57),
    ((297, 0), (827, 0), .57),
    ((306, 2), (839, 2), .57),
]
RELIEF_OFFSETS = np.array([
    [4., 9.], [1., 2.], [3., -1.],
    [0., 0.], [1., 1.], [0., 1.],
    [7., 2.], [14., 10.], [8., 15.],
])


def ReviewProjection(yaw, pitch, roll, scale, centre):
    horizontal = np.array([np.cos(yaw), 0., -np.sin(yaw)])
    direction = np.array([np.sin(yaw)*np.cos(pitch), np.sin(pitch), np.cos(yaw)*np.cos(pitch)])
    vertical = np.cross(direction, horizontal)
    right = horizontal*np.cos(roll) + vertical*np.sin(roll)
    up = vertical*np.cos(roll) - horizontal*np.sin(roll)

    def Project(points):
        position = (points - REVIEW_ANCHOR) @ ROTATION.T
        return np.column_stack((centre[0] + scale*(position @ right), centre[1] - scale*(position @ up)))

    return Project


def Normalize(vectors):
    return vectors / np.maximum(np.linalg.norm(vectors, axis=-1, keepdims=True), 1.e-10)


def RoundRelief(streams, faces):
    roof = np.unique(faces[SIDE_PATCH])
    assert len(roof) == len(RELIEF_OFFSETS)
    points = streams['POSITION'].astype(float)
    target = points.copy()
    project = ReviewProjection(*OPPOSITE_REVIEW)
    screen = project(np.eye(3))[1:] - project(np.zeros((2, 3)))
    target[roof, 1:] += RELIEF_OFFSETS @ np.linalg.inv(screen)
    fitted = points.copy()
    leaders, joined = WeldPoints(points)
    for axis in (2, 1):
        FitAxis(points, fitted, target, faces, axis, leaders, joined)

    # Use the angle-weighted normals of the new curved surface to carry
    # the highlight across the rounded end.
    surface = fitted[faces]
    faceNormals = Normalize(FaceNormals(fitted, faces))
    normals = streams['NORMAL'].astype(float)
    tangents = streams['TANGENT'].astype(float)
    for vertex in roof:
        rows, corners = np.where(faces == vertex)
        first = Normalize(surface[rows, (corners+1)%3] - surface[rows, corners])
        second = Normalize(surface[rows, (corners+2)%3] - surface[rows, corners])
        angles = np.arccos(np.clip((first*second).sum(1), -1., 1.))
        average = Normalize(angles @ faceNormals[rows])
        normal = Normalize(.36*normals[vertex] + .64*average)
        tangent = tangents[vertex, :3]
        normals[vertex] = normal
        tangents[vertex, :3] = Normalize(tangent - normal*np.dot(normal, tangent))
    return {**streams, 'POSITION':fitted.astype('f4'), 'NORMAL':normals.astype('f4'),
            'TANGENT':tangents.astype('f4')}


def RestoreCut(faces, vertex):
    rows, corners = np.where(faces == vertex)
    assert len(rows) == 2
    for first, second in ((0, 1), (1, 0)):
        row, otherRow = rows[[first, second]]
        corner, otherCorner = corners[[first, second]]
        a, opposite = faces[row, [(corner+2)%3, (corner+1)%3]]
        b, otherOpposite = faces[otherRow, [(otherCorner+1)%3, (otherCorner+2)%3]]
        if opposite == otherOpposite:
            faces[row] = (a, b, opposite)
            return otherRow
    raise ValueError('Could not recover the two sides of a previous cut')


def RelocateCuts(streams, faces):
    faces = faces.copy()
    points = streams['POSITION'].astype(float)
    leaders, joined = WeldPoints(points)
    arrays = {name:list(data.astype(float)) for name, data in streams.items()}
    for vertices, (left, right, ratio) in zip(LOWER_CUTS, BEND_CUTS, strict=True):
        empty = [RestoreCut(faces, vertex) for vertex in vertices]
        row, side = left
        edge = np.sort(joined[faces[row, [side, (side+1)%3]]])
        a, b = points[leaders[edge]]
        position = a*(1.-ratio) + b*ratio
        for (row, side), newRow, vertex in zip((left, right), empty, vertices, strict=True):
            a, b, opposite = faces[row, (side+np.arange(3))%3]
            assert np.array_equal(edge, np.sort(joined[[a, b]]))
            weight = ratio if joined[a] == edge[0] else 1.-ratio
            InterpolatedVertex(arrays, a, b, weight, position)
            for values in arrays.values():
                values[vertex] = values.pop()
            faces[row] = (a, vertex, opposite)
            faces[newRow] = (vertex, b, opposite)
    return {name:np.asarray(data, dtype=streams[name].dtype) for name, data in arrays.items()}, faces


def RoundNearBend(points):
    sample = points.copy()
    sample[:, 0] = .0115
    review = ReviewProjection(*NEAR_REVIEW)
    basis = review(np.eye(3))[1:] - review(np.zeros((2, 3)))
    offset = np.array([7., 7.85]) @ np.linalg.inv(basis)
    distance = np.sum(((review(sample)-[313., 325.])/[61., 71.])**2, axis=1)
    weight = (1.-Smoothstep(0., 1., distance))*Smoothstep(.002, .0058, points[:, 0])
    # The inner and outer halves of the bend share the curved profile.
    return np.column_stack((points[:, 0], points[:, 1:] + weight[:, None]*offset))


def Main(source, output):
    assert source.resolve() != output.resolve()
    baseline = sha256((source / MODEL).read_bytes()).hexdigest()
    report = json.loads((source / REPORT).read_text(encoding='utf8'))
    assert report['gameSha256'] == baseline and report['exteriorFinish']['version'] == BASE
    doc, blocks = ReadAsset(source / MODEL)
    nodes = [node for node in doc['nodes'] if node['name'] == TAIL]
    (cover, _, streams, indices), = PartStreams(doc, blocks, nodes)
    faces = indices.reshape(-1, 3)
    rounded = RoundRelief(streams, faces)
    sectioned, reassigned = RelocateCuts(rounded, faces)
    fitted, moved = FitSurfaceFrames(sectioned, reassigned.ravel(), RoundNearBend, (2, 1))
    WritePart(doc, blocks, cover, fitted, reassigned.ravel())

    description = 'R85 rounded side relief and continuous visible cheek bend'
    report['exteriorFinish'].update(version=VERSION, roundedRearProfiles={
        'baseSha256':baseline, 'reliefSamples':len(RELIEF_OFFSETS),
        'reassignedCuts':len(BEND_CUTS), 'bendVerticesMoved':moved,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    WriteGlb(output / MODEL, doc, blocks)
    report['gameSha256'] = sha256((output / MODEL).read_bytes()).hexdigest()
    (output / REPORT).write_text(json.dumps(report, indent=2)+'\n', encoding='utf8', newline='\n')
    print(VERSION, report['triangles'], report['gameSha256'])


if __name__ == '__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
