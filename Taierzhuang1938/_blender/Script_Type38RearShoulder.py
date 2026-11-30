"""Shape the visible shoulder and handle head of the digital Type 38 prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HANDLE
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame


def ShoulderWeight(side, up):
    along = -.982 * side - .189 * up
    cross = .189 * side - .982 * up
    chord = Ramp(.34, .76, along)
    return chord * (1 - Ramp(.32, .58, np.abs(cross)))


def ShapeShoulder(doc, views, frame):
    center, halfSpan, front, depth = frame

    def RecessShoulder(points):
        side, up = ((points[:, :2] - center[:2]) / halfSpan).T
        phase = (points[:, 2] - front) / depth
        shaped = points.copy()
        # Turn the crescent down toward the sidewall and blend into the face.
        shaped[:, 2] -= .28 * depth * ShoulderWeight(side, up) * Ramp(.39, .96, phase)
        return shaped

    return ApplyContour(doc, views, DISK, RecessShoulder)


def RoundHandleHead(doc, views):
    _, (points, _, _) = Track(doc, views, HANDLE)
    minimum = points[:, 0].min()
    span = np.ptp(points[:, 0])
    head = points[(points[:, 0] - minimum) / span > .64, 1:]
    center = .5 * (head.min(axis=0) + head.max(axis=0))

    def ShapeHead(points):
        phase = (points[:, 0] - minimum) / span
        swell = Ramp(.53, .79, phase) * (1 - Ramp(.93, 1.01, phase))
        shaped = points.copy()
        shaped[:, 1:] += swell[:, None] * np.array([.09, .13]) * (points[:, 1:] - center)
        return shaped

    return ApplyContour(doc, views, HANDLE, ShapeHead)


def ShadeShoulder(doc, views, frame):
    center, halfSpan, front, depth = frame
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    x, y, z, _, _, nz, _ = np.moveaxis(field, -1, 0)
    side, up = (x - center[0]) / halfSpan[0], (y - center[1]) / halfSpan[1]
    phase = (z - front) / depth
    strength = covered * ShoulderWeight(side, up) * Ramp(.27, .49, phase)
    age = GrainNoise(5 * side, 6 * up, 9905) - .5

    # Retain the mottled steel while the smooth shoulder interrupts the knurling.
    rgb = base[:, :, :3].astype('f')
    tone = np.array([63, 65, 63], dtype='f') + Resize(17 * age, base)[..., None]
    weight = Resize(strength, base)[..., None]
    color = base.copy()
    color[:, :, :3] = np.rint(rgb + .78 * weight * (tone - rgb))
    shaded = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    satin = 139 + 24 * age
    shaded[:, :, 1] = np.rint(roughness + .85 * strength * (satin - roughness))
    contact = strength * Ramp(.68, .94, nz)
    shaded[:, :, 0] = np.rint(orm[:, :, 0] * (1 - .22 * contact))

    return (BlendImage(doc, views, baseIndex, base, color)
            + BlendImage(doc, views, ormIndex, orm, shaded)
            + RefineMicroNormal(doc, views, material, strength, .92))


def FinishRearShoulder(doc, views):
    frame = DiscFrame(doc, views)
    shoulderVertices = ShapeShoulder(doc, views, frame)
    handleVertices = RoundHandleHead(doc, views)
    disk, (points, _, _) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, disk[3])
    images = ShadeShoulder(doc, views, frame)
    doc['asset']['extras']['version'] = 'Type38_RearShoulder96'
    return {'images': sorted(set(images)), 'shoulderVertices': shoulderVertices,
            'handleVertices': handleVertices, 'clearanceSamples': checked, 'referencePhotos': [40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_RearTrim95'
    manifest['rearShoulder'] = FinishRearShoulder(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
