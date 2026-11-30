"""Refine the rounded rear trim on the digital Type 38 prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HANDLE
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame


def ShapeRearTrim(doc, views):
    center, halfSpan, front, depth = DiscFrame(doc, views)
    _, (diskVertices, _, _) = Track(doc, views, DISK)
    bounds = diskVertices[:, :2]
    boundsCenter = (bounds.min(axis=0) + bounds.max(axis=0)) / 2

    def RollExistingRim(points):
        shaped = points.copy()
        radial = (points[:, :2] - center[:2]) / halfSpan
        radius = np.linalg.norm(radial, axis=1)
        phase = (points[:, 2] - front) / depth
        # Round the outer return into the shoulder without shrinking the overall silhouette.
        roll = Ramp(.68, .96, radius) * Ramp(.58, .97, phase)
        silhouette = np.abs((points[:, :2] - boundsCenter) / halfSpan)
        falloff = 1 - Ramp(.81, .998, silhouette)
        shaped[:, :2] -= .075 * roll[:, None] * falloff * (points[:, :2] - center[:2])
        return shaped

    _, (vertices, _, _) = Track(doc, views, HANDLE)
    start, stop = vertices[:, 0].min(), vertices[:, 0].max()
    bulb = vertices[(vertices[:, 0] - start) / (stop - start) > .63]
    bulbCenter = (bulb.min(axis=0) + bulb.max(axis=0)) / 2

    def FlattenHandleTip(points):
        shaped = points.copy()
        # Blend into the existing slender neck.
        end = Ramp(.44, .84, (points[:, 0] - start) / (stop - start))
        shaped[:, 1:] -= end[:, None] * np.array([.17, .08]) * (points[:, 1:] - bulbCenter[1:])
        return shaped

    return (ApplyContour(doc, views, DISK, RollExistingRim),
            ApplyContour(doc, views, HANDLE, FlattenHandleTip))


def ToneDiscFace(doc, views):
    center, halfSpan, front, depth = DiscFrame(doc, views)
    primitive, material, span = Surface(doc, DISK)
    index, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    field, covered = Raster(doc, views, primitive, base.shape[:2][::-1], span)
    x, y, z, _, _, nz, _ = np.moveaxis(field, -1, 0)
    radius = np.hypot((x - center[0]) / halfSpan[0], (y - center[1]) / halfSpan[1])
    phase = (z - front) / depth
    face = covered * Ramp(.54, .93, phase) * Ramp(.29, .86, nz)
    edge = Ramp(.68, .94, radius)
    strength = Resize(face * (1 - .77 * edge), base)
    replacement = base.copy()
    replacement[:, :, :3] = np.rint(base[:, :, :3] * (1 - strength[..., None] * np.array([.05, .085, .12])))
    return BlendImage(doc, views, index, base, replacement)


def FinishRearTrim(doc, views):
    diskVertices, handleVertices = ShapeRearTrim(doc, views)
    disk, (points, _, _) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, disk[3])
    images = ToneDiscFace(doc, views)
    doc['asset']['extras']['version'] = 'Type38_RearTrim95'
    return {'images': images, 'roundedDiskVertices': diskVertices, 'sculptedHandleVertices': handleVertices,
            'clearanceSamples': checked, 'referencePhotos': [34, 39, 40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_FrontBandLowerFinish94'
    manifest['rearTrim'] = FinishRearTrim(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
