"""Sculpt the inward scallop on the visible rim of the Type 38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from scipy.interpolate import PchipInterpolator

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearDisplayFairing import WeightedNormals
from Script_Type38SeatFit import Store, Unit
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import COLLAR, COVER, DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame


def SmoothExposedBacking(doc, views, center, halfSpan):
    entry, (points, normals, tangents) = Track(doc, views, COLLAR)
    xy = (points[:, :2] - center[:2]) / halfSpan
    along = Unit(xy) @ Unit(np.array([-.74, .673]))
    cap = np.isclose(points[:, 2], points[:, 2].max(), atol=1e-8, rtol=0)
    # The cap is planar. Alternating bevel normals on its perimeter produced
    # fan-shaped highlights when the recess first exposed these triangles.
    blend = (cap * Ramp(.58, .87, along))[:, None]
    facing = Unit(normals * (1 - blend) + np.array([0., 0., 1.]) * blend)
    active = blend[:, 0] > 0
    basis = tangents.copy()
    basis[active, :3] = Unit(basis[active, :3] - facing[active] *
                              np.sum(basis[active, :3] * facing[active], axis=1, keepdims=True))
    updated = normals.copy()
    updated[active] = facing[active]
    Store(doc, views, entry, (points, updated, basis))


def FinishRearRimRecess(doc, views):
    entry, (positions, normals, tangents) = Track(doc, views, DISK)
    center, halfSpan, _, _ = DiscFrame(doc, views)
    uv = Attribute(doc, views, entry[0]['TEXCOORD_0'], 2)[entry[2]].astype('d')
    faces = entry[3]
    # ShapeRearMedallion emits 13 face rings, a center, 10 wall rings,
    # then a back ring and its center. The last sample closes each UV seam.
    starts = [73 * ring + int(ring >= 13) for ring in range(24)]
    if len(positions) != 1754 or not np.allclose(uv[[949, -1]], [[.408, .48], [.804, .936]]):
        raise ValueError('Unexpected medallion UV layout')
    points = positions.astype('d').copy()
    normalDirection = Unit(np.array([-.74, .673]))
    across = np.array([-normalDirection[1], normalDirection[0]])
    span = [0, .13, .26, .39, .52, .65, .78, .94]
    angleMap = PchipInterpolator(span, [0, .136, .248, .302, .328, .43, .62, .94])
    hollow = PchipInterpolator(span, [1, .83, .52, .23, .025, 0, 0, 0])
    for row, start in enumerate(starts):
        ring = points[start:start+73]
        if not np.array_equal(ring[0], ring[-1]):
            raise ValueError('Open medallion ring')
        # The previous raised feature distorted consecutive rows differently.
        # Borrow the opposite arc of each row to recover its rounded profile.
        other = np.roll(ring[:-1].copy(), 36, axis=0)
        xy = (center[:2] - other[:, :2]) / halfSpan
        radius = np.linalg.norm(xy, axis=1)
        angle = np.arctan2(xy @ across, xy @ normalDirection)
        distance = np.abs(angle)
        blend = (1 - Ramp(.76, 1.34, distance)) * Ramp(.23, .63, radius)
        # The unmarked top of the rolled rim already defines the model height.
        top = (ring[:-1, 1] - positions[:, 1].min()) / np.ptp(positions[:, 1])
        blend *= 1 - Ramp(.972, .993, top)
        blend *= 1 - Ramp(19, 22, row) * Ramp(.4, .65, distance)
        sample = np.minimum(distance, span[-1])
        wrap = 1 - .58 * Ramp(18, 22, row)
        bend = distance + wrap * (angleMap(sample) - sample)
        direction = (np.cos(bend)[:, None] * normalDirection +
                     (np.sign(angle) * np.sin(bend))[:, None] * across)
        inset = .30 * hollow(sample) * Ramp(.25, .85, radius) * (.55 + .45 * wrap)
        # Keep the fuller rolled lip on the outside of the opening.
        lip = .12 * np.exp(-((angle - .77)/.43)**2) * Ramp(.5, .95, radius)
        target = other.copy()
        target[:, :2] = center[:2] + radius[:, None] * ((1 + lip[:, None]) * direction - inset[:, None] * normalDirection) * halfSpan
        ring[:-1] += blend[:, None] * (target - ring[:-1])
        ring[-1] = ring[0]

    points = points.astype('f')
    for start, duplicate in ((starts[12], starts[13]), (starts[22], starts[23])):
        seam = points[start:start+73]
        if not np.allclose(seam, points[duplicate:duplicate+73], atol=5e-9, rtol=0):
            raise ValueError('Disconnected wall at a UV boundary')
        points[duplicate:duplicate+73] = seam

    triangles = points.astype('d')[faces]
    edgeA, edgeB = triangles[:, 1] - triangles[:, 0], triangles[:, 2] - triangles[:, 0]
    areas = np.cross(edgeA, edgeB)
    # The cap and wall share positions but meet at a hard shading edge.
    cap = np.arange(len(points)) >= starts[-1]
    welded, mapping = np.unique(np.column_stack((points, cap)), axis=0, return_inverse=True)
    smooth = WeightedNormals(areas, mapping[faces], len(welded))[mapping]
    changed = np.any(points != positions, axis=1)
    changedFaces = np.any(changed[faces], axis=1)
    active = np.isin(mapping, mapping[faces[changedFaces]])
    if np.any(np.linalg.norm(areas[changedFaces], axis=1) < 1e-12):
        raise ValueError('Collapsed recess triangle')
    shading = normals.copy()
    shading[active] = smooth[active]
    if np.any(np.sum(areas * shading[faces].mean(axis=1), axis=1) <= 0):
        raise ValueError('Inconsistent triangle winding around the recess')

    diffA, diffB = uv[faces[:, 1]] - uv[faces[:, 0]], uv[faces[:, 2]] - uv[faces[:, 0]]
    determinant = diffA[:, 0]*diffB[:, 1] - diffA[:, 1]*diffB[:, 0]
    tangent = (edgeA*diffB[:, 1, None] - edgeB*diffA[:, 1, None]) / determinant[:, None]
    side = np.zeros_like(points, dtype='d')
    for corner in faces.T:
        np.add.at(side, corner, tangent)
    basis = tangents.copy()
    side -= shading * np.sum(side*shading, axis=1, keepdims=True)
    basis[active, :3] = Unit(side[active])
    Store(doc, views, entry, (points, shading, basis))
    SmoothExposedBacking(doc, views, center, halfSpan)
    checked = CheckDiskClearance(doc, views, points, faces)
    cover = np.concatenate([Track(doc, views, part)[1][0] for part in COVER])
    doc['asset']['extras']['version'] = 'Type38_RearRimRecess108b'
    return {'vertices': int(changed.sum()), 'clearanceSamples': checked,
            'widthToCover': float(np.ptp(points[:, 0]) / np.ptp(cover[:, 0])), 'referencePhotos': [40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_RearDisplayFairing107'
    manifest['rearRimRecess'] = FinishRearRimRecess(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
