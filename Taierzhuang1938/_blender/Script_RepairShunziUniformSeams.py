"""Tessellate the six small missing faces along Shunzi's jacket pockets and hem."""
import json
from pathlib import Path
import sys

import bpy
from mathutils import Vector
from mathutils.geometry import tessellate_polygon
import numpy as np


def ClothBoundaries(mesh):
    points = mesh['WORLD']
    fabric = mesh['TRIS'][mesh['PART'][mesh['TRIS'][:, 0]] == 0]
    key = np.rint(points * 1e6).astype('int64')
    _, welded = np.unique(key, axis=0, return_inverse=True)
    sides = np.vstack([fabric[:, [0, 1]], fabric[:, [1, 2]], fabric[:, [2, 0]]])
    common = np.sort(welded[sides], axis=1)
    _, index, copies = np.unique(common, axis=0, return_index=True, return_counts=True)
    borders = sides[index[copies == 1]]
    keep = np.logical_and(
        (points[borders, 1] > .906) & (points[borders, 1] < 1.095),
        points[borders, 2] > .012).all(axis=1)
    borders = borders[keep]
    successors = {welded[a]: (int(a), welded[b]) for a, b in borders}
    if len(successors) != len(borders):
        raise ValueError('The missing cloth faces must have simple closed borders')
    loops = []
    while successors:
        first = k = min(successors)
        ordered = []
        while k in successors:
            a, k = successors.pop(k)
            ordered.append(a)
        if k != first or len(ordered) not in (3, 4, 7):
            raise ValueError('Unexpected open border in the original pocket/hem mesh')
        loops.append(np.asarray(ordered[::-1]))
    if sorted(map(len, loops)) != [3, 4, 4, 4, 7, 7]:
        raise ValueError('The approved Shunzi V6 seam topology changed')
    return sorted(loops, key=lambda r: tuple(points[r].mean(axis=0)))


def Repair(sourceFile, targetFile, reportFile):
    mesh = np.load(sourceFile)
    points = mesh['WORLD']
    baseCount = len(points)
    donors, faces, coordinates, sizes = [], [], [], []
    atlasSlots = [354, 430, 506, 582, 658, 1116]
    rings=ClothBoundaries(mesh)
    for i, ids in enumerate(rings):
        p = points[ids]
        # Project only the new cloth UV island. Original vertices and weighting
        # are copied verbatim so adjacent cloth moves together in every pose.
        mean = p.mean(axis=0)
        _, _, axes = np.linalg.svd(p - mean, full_matrices=False)
        flat = (p - mean) @ axes[:2].T
        uv = (flat - flat.min(axis=0)) / max(np.ptp(flat, axis=0).max(), 1e-8)
        uv = (uv * 43 + [atlasSlots[i], 854]) / 4096
        corners = tessellate_polygon([[Vector(row) for row in p]])
        if len(corners) != len(ids) - 2:
            raise ValueError(f'Unable to tessellate uniform border {i + 1}')
        faces.extend((np.asarray(corners) + baseCount + len(donors)).tolist())
        coordinates.extend(uv.tolist())
        donors.extend(ids.tolist())
        sizes.append(float(np.ptp(p, axis=0).max()))
    donors, faces = np.asarray(donors), np.asarray(faces)
    np.savez(targetFile, donors=donors, uv=np.asarray(coordinates, dtype='float32'), triangles=faces, groups=np.asarray(list(map(len,rings))))
    report = {'holesClosed': len(sizes), 'newTriangles': len(faces), 'newSeamVertices': len(donors),
              'longestEdgesM': sizes, 'blenderVersion': bpy.app.version_string}
    Path(reportFile).write_text(json.dumps(report, indent=2)+'\n', encoding='utf-8')
    print('Shunzi jacket seams', report)


if __name__ == '__main__' or 'SHUNZI_UNIFORM_JOB' in globals():
    source = globals().get('SHUNZI_UNIFORM_JOB') or sys.argv[sys.argv.index('--') + 1]
    job = json.loads(Path(source).read_text(encoding='utf-8-sig'))
    Repair(job['mesh'],job['patch'],job['report'])
