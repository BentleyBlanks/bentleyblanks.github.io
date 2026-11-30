"""Fair a local crease in the Type 38 game prop's visible rear trim."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import Store, Unit
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodTone import Band


def FaceAreas(points, faces):
    triangles = points[faces]
    return np.cross(triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0])


def WeightedNormals(areas, faces, size):
    normals = np.zeros((size, 3))
    for corner in faces.T:
        np.add.at(normals, corner, areas)
    return Unit(normals)


def FinishRearDisplayFairing(doc, views):
    entry, (positions, normals, tangents) = Track(doc, views, DISK)
    points, weld = np.unique(positions.astype('d'), axis=0, return_inverse=True)
    faces = weld[entry[3]]
    segments = np.concatenate((faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]))
    edges = np.unique(np.sort(segments, axis=1), axis=0)
    left, right = edges[edges[:, 0] != edges[:, 1]].T
    degree = np.bincount(np.concatenate((left, right)), minlength=len(points))[:, None]

    center, halfSpan, front, depth = DiscFrame(doc, views)
    side, height = ((points[:, :2] - center[:2]) / halfSpan).T
    phase = (points[:, 2] - front) / depth
    corner = Band(-1.15, -.98, -.81, -.68, side) * Band(-.38, -.23, .14, .30, height)
    corner *= Band(.43, .62, .86, .95, phase)
    middle = .5 * (points[:, :2].min(axis=0) + points[:, :2].max(axis=0))
    extremity = np.max(abs((points[:, :2] - middle) / halfSpan), axis=1)
    weight = corner * (1 - Ramp(.97, .9995, extremity))

    # Follow the existing ring topology across UV seams, and restore some
    # volume after each smoothing step to keep the broader turn intact.
    fitted = points.copy()
    for amount in (.73, -.16) * 6:
        total = np.zeros_like(fitted)
        np.add.at(total, left, fitted[right])
        np.add.at(total, right, fitted[left])
        target = np.divide(total, degree, out=fitted.copy(), where=degree > 0)
        fitted += amount * weight[:, None] * (target - fitted)

    oldAreas = FaceAreas(points, faces)
    valid = np.linalg.norm(oldAreas, axis=1) > 1e-11
    shift = fitted - points
    for scale in (1., .5, .25, .125):
        fitted = (points + scale * shift).astype('f')
        areas = FaceAreas(fitted, faces)
        if np.all(np.sum(oldAreas[valid] * areas[valid], axis=1) > 0):
            break
    else:
        raise ValueError('Rear trim fairing reverses a face')

    oldSurface = WeightedNormals(oldAreas, faces, len(points))
    newSurface = WeightedNormals(areas, faces, len(points))
    active = weight[weld] > 0
    priorNormals = normals.copy()
    smooth = .38 * weight[weld[active], None]
    returned = priorNormals[active] + (newSurface - oldSurface)[weld[active]]
    priorNormals[active] = Unit(returned + smooth * (newSurface[weld[active]] - returned))
    priorTangents = tangents.copy()
    facing = priorNormals[active]
    priorTangents[active, :3] = Unit(tangents[active, :3] - facing * np.sum(tangents[active, :3] * facing, axis=1)[:, None])

    updated = fitted[weld]
    Store(doc, views, entry, (updated, priorNormals, priorTangents))
    checked = CheckDiskClearance(doc, views, updated, entry[3])
    doc['asset']['extras']['version'] = 'Type38_RearDisplayFairing107'
    return {'vertices': int(np.count_nonzero(np.any(updated != positions, axis=1))),
            'clearanceSamples': checked, 'referencePhotos': [39, 40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_RearDisplayShoulder106'
    manifest['rearDisplayFairing'] = FinishRearDisplayFairing(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
