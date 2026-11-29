"""Round and weather the visible rear trim of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HANDLE
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, CheckDiskClearance, Track
from Script_Type38WoodTone import Band


def DiscFrame(doc, views):
    entry, (points, _, _) = Track(doc, views, DISK)
    primitive, _, _ = Surface(doc, DISK)
    uv = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)[entry[2]]
    center = points[np.argmin(np.sum((uv - [.408, .48])**2, axis=1))]
    halfSpan = .5 * np.ptp(points[:, :2], axis=0)
    return center, halfSpan, points[:, 2].min(), np.ptp(points[:, 2])


def RollDisc(doc, views, frame):
    center, halfSpan, front, depth = frame

    def RoundOuterFace(points):
        fitted = points.copy()
        x, y = ((points[:, :2] - center[:2]) / halfSpan).T
        radius = np.hypot(x, y)
        crown = Ramp(.67, .96, radius) * (1 - Ramp(1.01, 1.16, radius))
        phase = (points[:, 2] - front) / depth
        turn = Band(.44, .73, .93, .999, phase)
        fitted[:, 2] -= .085 * depth * crown * turn
        return fitted

    moved = ApplyContour(doc, views, DISK, RoundOuterFace)
    entry, (points, _, _) = Track(doc, views, DISK)
    return moved, CheckDiskClearance(doc, views, points, entry[3])


def SatinSteel(doc, views, part, frame):
    primitive, material, span = Surface(doc, part)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    roughness = orm[:, :, 1].astype('f')
    age = GrainNoise(202 * side + 94 * length, 187 * up - 63 * length, 5959)
    flecks = GrainNoise(1227 * (side + .38 * length), 1373 * up, 6179)
    steel = Ramp(140, 213, orm[:, :, 2].astype('f'))

    if part == DISK:
        center, halfSpan, front, depth = frame
        x, y = (side - center[0]) / halfSpan[0], (up - center[1]) / halfSpan[1]
        radius = np.hypot(x, y)
        phase = (length - front) / depth
        face = covered * Ramp(.45, .90, phase) * Ramp(.33, .77, nz)
        lip = covered * Ramp(.45, .80, phase) * Band(.71, .88, 1.03, 1.15, radius)
        lip *= Band(.10, .38, .80, .99, nz)
        # Interrupted polish along the turn, with most of the face still dark.
        contact = lip * (.23 + .77 * Ramp(-.30, .56, y - .44 * x + .40 * (age - .5)))
        cup = face * (1 - Ramp(.058, .138, radius))
        ring = face * Band(.084, .139, .191, .260, radius)
        upperFacets = face * Ramp(.16, .60, y) * Ramp(-.45, .44, -x)
        weight = Resize(np.maximum(.90 * face, .94 * lip), orm) * steel
        rgb = base[:, :, :3].astype('f')
        tone = .39 * rgb + np.array([53, 56, 57], dtype='f')
        tint = 42 * contact + 43 * upperFacets + 2 * cup + 13 * (age - .5) + 9 * (flecks - .5)
        target = 128 + 28 * (age - .5) + 10 * (flecks - .5) - 56 * contact - 32 * ring + 13 * cup
    else:
        # Broken gloss on the handle head. Keep its directional reflection.
        head = covered * Ramp(.048, .067, side)
        facing = Ramp(-.20, .75, ny + .18 * nz)
        contact = head * facing * Ramp(.23, .68, age)
        weight = Resize(head, orm) * steel
        rgb = base[:, :, :3].astype('f')
        tone = .70 * rgb + np.array([16, 18, 19], dtype='f')
        tint = 15 * contact + 8 * (age - .5) + 5 * (flecks - .5)
        target = 136 - 49 * contact + 17 * (age - .5)

    color = base.copy()
    tone += Resize(tint, base)[..., None]
    shaded = rgb + Resize(weight, base)[..., None] * (tone - rgb)
    color[:, :, :3] = np.rint(np.clip(shaded, 0, 255))
    maps = orm.copy()
    mixed = roughness + .83 * weight * (Resize(target, orm) - roughness)
    maps[:, :, 1] = np.rint(np.clip(mixed, 0, 255))
    return BlendImage(doc, views, baseIndex, base, color) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishTailSatin(doc, views):
    frame = DiscFrame(doc, views)
    moved, checked = RollDisc(doc, views, frame)
    images = SatinSteel(doc, views, DISK, frame) + SatinSteel(doc, views, HANDLE, frame)
    doc['asset']['extras']['version'] = 'Type38_TailSatin83'
    return {'images': sorted(set(images)), 'roundedVertices': moved, 'clearanceSamples': checked,
            'referencePhotos': [39, 40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_HeelRim82'
    manifest['tailSatin'] = FinishTailSatin(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
