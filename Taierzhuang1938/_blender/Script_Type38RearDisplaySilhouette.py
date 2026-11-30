"""Rework the outer silhouette of the Type 38 game prop's rear trim."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearDisplayShape import DisplayShoulder, FollowShoulderSurface
from Script_Type38SeatFit import Store
from Script_Type38SpecimenDetails import ApplyContour
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COLLAR, DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodTone import Band


def RaisedShoulder(side, height):
    reach = -.93 * side + .367 * height
    across = .367 * side + .93 * height
    return Ramp(.30, .59, reach) * Band(-.40, -.24, .27, .43, across)


DISPLAY_TURN = -.39


def DisplaySource(doc, views):
    source = []
    for part in (DISK, COLLAR):
        entry, frames = Track(doc, views, part)
        source.append((part, entry[3], frames))
    return source


def RestoreDisplaySource(doc, views, source):
    for part, sourceFaces, sourceFrames in source:
        targetRange, _ = Track(doc, views, part)
        assert np.array_equal(sourceFaces, targetRange[3])
        Store(doc, views, targetRange, sourceFrames)


def OrientDisplayFace(doc, views, frame, angle=DISPLAY_TURN, preserveSeat=False):
    center, halfSpan, front, depth = frame
    _, (vertices, _, _) = Track(doc, views, DISK)
    mins, maxs = vertices[:, :2].min(axis=0), vertices[:, :2].max(axis=0)
    rotation = np.array([[np.cos(angle), -np.sin(angle)], [np.sin(angle), np.cos(angle)]])
    rotated = ((vertices[:, :2] - center[:2]) / halfSpan) @ rotation.T
    low, span = rotated.min(axis=0), np.ptp(rotated, axis=0)
    if preserveSeat:
        upperScale = (maxs - center[:2]) / rotated.max(axis=0)
        lowerScale = (mins - center[:2]) / low

    def Shape(points):
        result = points.copy()
        xy = ((points[:, :2] - center[:2]) / halfSpan) @ rotation.T
        remapped = mins + (xy - low) * ((maxs - mins) / span)
        if preserveSeat:
            phase = (points[:, 2] - front) / depth
            # Keep the displayed centre aligned with the neighboring trim.
            remapped = center[:2] + xy * np.where(xy < 0, lowerScale, upperScale)
            remapped = points[:, :2] + Ramp(.02, .42, phase)[:, None] * (remapped - points[:, :2])
        result[:, :2] = remapped
        return result

    return ApplyContour(doc, views, DISK, Shape)


def SculptRaisedShoulder(doc, views, frame):
    center, halfSpan, front, depth = frame
    _, (vertices, _, _) = Track(doc, views, DISK)
    extremeCenter = .5 * (vertices[:, :2].max(axis=0) + vertices[:, :2].min(axis=0))

    def Shape(points):
        result = points.copy()
        side, height = ((points[:, :2] - center[:2]) / halfSpan).T
        phase = (points[:, 2] - front) / depth
        reach = -.93 * side + .367 * height
        across = .367 * side + .93 * height
        shoulder = RaisedShoulder(side, height)
        radius = np.hypot(side, height)
        extremes = abs((result[:, :2] - extremeCenter) / halfSpan)
        fade = 1 - Ramp(.82, .998, extremes)

        # Lay in a shallow raised plane over the roll, rather than cutting
        # another pocket into the end face. Blend into the existing face.
        face = Ramp(.28, .63, phase)
        target = .907 + .018 * reach - .032 * across
        result[:, 2] += depth * .83 * face * shoulder * (np.minimum(.966, target) - phase)

        # Continue the planar cut through the visible front outline. Retain
        # the seating end and feather the corners across the round surface.
        turn = Ramp(.13, .43, phase)
        flat = shoulder * turn * Band(.48, .68, 1.00, 1.14, radius)
        trim = .66 * flat * np.maximum(0, reach - (.82 - .05 * across))
        priorBulge = Ramp(.57, .88, -side) * Band(-.70, -.47, -.02, .19, height)
        shape = trim[:, None] * np.array([-.93, .367])
        shape += .095 * (priorBulge * turn * (1 - shoulder))[:, None] * np.column_stack((side, height))
        result[:, :2] -= shape * halfSpan * fade
        return result

    return ApplyContour(doc, views, DISK, Shape)


def SlimVisibleCollar(doc, views, frame):
    center, halfSpan, _, _ = frame
    _, (vertices, _, _) = Track(doc, views, COLLAR)
    start = vertices[:, 2].min()
    span = np.ptp(vertices[:, 2])

    def Shape(points):
        result = points.copy()
        phase = (points[:, 2] - start) / span
        offset = points[:, :2] - center[:2]
        radius = np.linalg.norm(offset / halfSpan, axis=1)
        flank = Band(.035, .21, .81, .998, phase)
        # Take down the single exterior swell on the clean underlying profile.
        trim = .214 * flank * Ramp(.46, .83, radius)
        result[:, :2] -= trim[:, None] * offset
        return result

    return ApplyContour(doc, views, COLLAR, Shape)


def FinishRearDisplaySilhouette(doc, views, source):
    RestoreDisplaySource(doc, views, source)
    frame = DiscFrame(doc, views)
    oriented = OrientDisplayFace(doc, views, frame)
    frame = DiscFrame(doc, views)
    disc = SculptRaisedShoulder(doc, views, frame)
    collar = SlimVisibleCollar(doc, views, frame)
    entry, (points, _, _) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, entry[3])
    co, si = np.cos(DISPLAY_TURN), np.sin(DISPLAY_TURN)

    def PreviousShoulder(side, height):
        return DisplayShoulder(co * side + si * height, -si * side + co * height)

    images = FollowShoulderSurface(doc, views, frame, PreviousShoulder, RaisedShoulder)
    doc['asset']['extras']['version'] = 'Type38_RearDisplaySilhouette105'
    return {'orientedVertices': oriented, 'discVertices': disc, 'collarVertices': collar, 'clearanceSamples': checked,
            'images': sorted(images), 'referencePhotos': [40, 44]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--display-source', required=True, type=Path,
                        help='Clean game mesh from the v95 exterior stage')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_RearDisplayShape104'
    sourceDoc, sourceViews, _ = ReadGlb((args.display_source / 'Model_Type38_511.glb').read_bytes())
    assert sourceDoc['asset']['extras']['version'] == 'Type38_RearTrim95'
    source = DisplaySource(sourceDoc, sourceViews)
    manifest['rearDisplaySilhouette'] = FinishRearDisplaySilhouette(doc, views, source)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
