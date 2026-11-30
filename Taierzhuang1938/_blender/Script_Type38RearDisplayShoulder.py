"""Raise and facet the visible shoulder of the Type 38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearDisplaySilhouette import OrientDisplayFace
from Script_Type38SpecimenDetails import ApplyContour
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodTone import Band


def FacetDisplayShoulder(doc, views, frame):
    center, halfSpan, front, depth = frame
    _, (vertices, _, _) = Track(doc, views, DISK)
    outlineCenter = .5 * (vertices[:, :2].min(axis=0) + vertices[:, :2].max(axis=0))

    def Shape(points):
        result = points.copy()
        side, height = ((points[:, :2] - center[:2]) / halfSpan).T
        phase = (points[:, 2] - front) / depth
        along = -.79 * side + .61 * height
        across = .61 * side + .79 * height
        shoulder = Ramp(.42, .60, along) * Band(-.34, -.22, .24, .37, across)

        # Build the broad outer plane and the short transition into the
        # end face on the display mesh, with a protected crown and seat.
        face = shoulder * Ramp(.29, .65, phase) * (1 - .54 * Ramp(.94, .997, phase))
        target = np.minimum(.966, .913 + .032 * along - .041 * across)
        result[:, 2] += .80 * depth * face * (target - phase)
        exterior = Band(.15, .34, .79, .965, phase)
        exterior *= Ramp(.51, .80, np.hypot(side, height))
        weight = .77 * shoulder * exterior
        extremity = abs((points[:, :2] - outlineCenter) / halfSpan)
        fade = 1 - Ramp(.84, .998, extremity)
        chord = (.858 - .09 * across) - along
        result[:, :2] += (weight * chord)[:, None] * np.array([-.79, .61]) * halfSpan * fade
        return result

    return ApplyContour(doc, views, DISK, Shape)


def FinishRearDisplayShoulder(doc, views):
    frame = DiscFrame(doc, views)
    oriented = OrientDisplayFace(doc, views, frame, angle=-.35, preserveSeat=True)
    changed = FacetDisplayShoulder(doc, views, DiscFrame(doc, views))
    entry, (points, _, _) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, entry[3])
    doc['asset']['extras']['version'] = 'Type38_RearDisplayShoulder106'
    return {'orientedVertices': oriented, 'shoulderVertices': changed,
            'clearanceSamples': checked, 'referencePhotos': [40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_RearDisplaySilhouette105'
    manifest['rearDisplayShoulder'] = FinishRearDisplayShoulder(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
