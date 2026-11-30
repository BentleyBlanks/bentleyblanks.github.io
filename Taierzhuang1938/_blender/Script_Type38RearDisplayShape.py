"""Sculpt the visible rear trim of the Type 38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38RearShoulder import ShoulderWeight
from Script_Type38SeatFit import ColumnHeight, PLATE, ShapeQuery, STOCK
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COLLAR, DISK, CheckDiskClearance, Track
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodFigure import LocalMean
from Script_Type38WoodTone import Band


def DisplayShoulder(side, height):
    along = -.956 * side + .295 * height
    across = .295 * side + .956 * height
    return Ramp(.42, .64, along) * Band(-.48, -.30, .17, .31, across)


def SculptDisc(doc, views, frame):
    center, halfSpan, front, depth = frame
    _, (vertices, _, _) = Track(doc, views, DISK)
    silhouetteCenter = .5 * (vertices[:, :2].max(axis=0) + vertices[:, :2].min(axis=0))

    def Shape(points):
        fitted = points.copy()
        side, height = ((points[:, :2] - center[:2]) / halfSpan).T
        phase = (points[:, 2] - front) / depth
        # Remove the earlier rounded depression before laying in the
        # flatter shoulder. Restrict the turn to the visible rear face.
        prior = ShoulderWeight(side, height)
        smoothFace = phase.copy()
        for _ in range(18):
            smoothFace = phase + .28 * prior * Ramp(.39, .96, smoothFace)
        restored = np.minimum(smoothFace - phase, .87 * np.maximum(0, 1 - phase))
        smoothFace = phase + restored
        shoulder = DisplayShoulder(side, height)
        facet = .775 + .085 * side + .025 * height
        smoothFace -= .83 * shoulder * np.maximum(0, smoothFace - facet)
        fitted[:, 2] = front + depth * smoothFace

        # Continue that flat into the visible side of the game mesh. Fade
        # into the endpoint silhouette and leave the seating edge in place.
        along = -.956 * side + .295 * height
        excess = np.maximum(0, along - .72)
        sidewall = shoulder * Band(.12, .34, .76, .97, smoothFace)
        extremity = np.abs((points[:, :2] - silhouetteCenter) / halfSpan)
        fade = 1 - Ramp(.84, .998, extremity)
        direction = np.array([-.956, .295])
        fitted[:, :2] -= .61 * (excess * sidewall)[:, None] * direction * halfSpan * fade
        return fitted

    return ApplyContour(doc, views, DISK, Shape)


def SculptCollar(doc, views, frame):
    center, halfSpan, _, _ = frame
    _, (vertices, _, _) = Track(doc, views, COLLAR)
    front = vertices[:, 2].min()
    depth = np.ptp(vertices[:, 2])

    def Shape(points):
        fitted = points.copy()
        phase = (points[:, 2] - front) / depth
        offset = points[:, :2] - center[:2]
        radius = np.linalg.norm(offset / halfSpan, axis=1)
        # Subdue the barrel-shaped outer roll between the existing seams.
        band = Band(.07, .33, .82, .995, phase) * Ramp(.48, .83, radius)
        fitted[:, :2] -= .105 * band[:, None] * offset
        return fitted

    return ApplyContour(doc, views, COLLAR, Shape)


def SculptBacking(doc, views):
    plate, (vertices, _, _) = Track(doc, views, PLATE)
    mins = vertices.min(axis=0)
    span = np.ptp(vertices, axis=0)
    face = plate[3]

    def Shape(points):
        fitted = points.copy()
        side, height, length = ((points - mins) / span).T
        crown = (1 - Ramp(.14, .46, abs(side - .5))) * Ramp(.57, .82, height)
        fitted[:, 1] -= .085 * span[1] * crown * Band(.19, .39, .74, .95, length)
        return fitted

    stock, (wood, _, _) = Track(doc, views, STOCK)
    woodScene, woodMesh = ShapeQuery(wood, stock[3])
    grid = np.meshgrid(np.linspace(.08, .92, 85), np.linspace(.19, .95, 113))
    x = mins[0] + span[0] * grid[0]
    z = mins[2] + span[2] * grid[1]
    woodHeight = ColumnHeight(woodScene, x, z, 1)
    oldScene, oldMesh = ShapeQuery(vertices, face)
    oldHeight = ColumnHeight(oldScene, x, z, 1)
    exposed = np.isfinite(woodHeight) & (oldHeight > woodHeight)

    moved = ApplyContour(doc, views, PLATE, Shape)
    _, (fitted, _, _) = Track(doc, views, PLATE)
    newScene, newMesh = ShapeQuery(fitted, face)
    newHeight = ColumnHeight(newScene, x, z, 1)
    assert exposed.any() and np.all(newHeight[exposed] > woodHeight[exposed]), 'Backing exposes wood'
    return moved, int(exposed.sum())


def FollowShoulderSurface(doc, views, frame, priorShoulder=ShoulderWeight, newShoulder=DisplayShoulder):
    center, halfSpan, front, depth = frame
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    x, y, z, _, _, nz, _ = np.moveaxis(field, -1, 0)
    side, height = (x - center[0]) / halfSpan[0], (y - center[1]) / halfSpan[1]
    phase = (z - front) / depth
    face = covered * Ramp(.48, .76, phase) * Ramp(.27, .78, nz)
    old = priorShoulder(side, height)
    shoulder = newShoulder(side, height)
    reveal = face * old * (1 - Ramp(.12, .70, shoulder))
    dark = covered * shoulder * Ramp(.36, .69, phase)

    # Carry the surrounding steel into the area exposed by the new contour.
    # Its neighboring patina sets the tone instead of leaving the old patch.
    clean = face * (1 - np.maximum(old, shoulder))
    rgb = base[:, :, :3].astype('f')
    nearby = LocalMean(rgb, Resize(clean, base), 22., 22.)
    tint = rgb + .81 * Resize(reveal, base)[..., None] * (nearby - rgb)
    tint += .76 * Resize(dark, base)[..., None] * ([67, 70, 68] - tint)
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(tint, 0, 255))
    maps = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    satin = roughness + .66 * reveal * (113 - roughness)
    satin += .78 * dark * (132 - satin)
    maps[:, :, 1] = np.rint(np.clip(satin, 0, 255))
    return (BlendImage(doc, views, baseIndex, base, color)
            + BlendImage(doc, views, ormIndex, orm, maps)
            + RefineMicroNormal(doc, views, material, dark, .83))


def FinishRearDisplayShape(doc, views):
    frame = DiscFrame(doc, views)
    disc = SculptDisc(doc, views, frame)
    collar = SculptCollar(doc, views, frame)
    plate, visible = SculptBacking(doc, views)
    entry, (points, _, _) = Track(doc, views, DISK)
    checked = CheckDiskClearance(doc, views, points, entry[3])
    images = FollowShoulderSurface(doc, views, frame)
    doc['asset']['extras']['version'] = 'Type38_RearDisplayShape104'
    return {'discVertices': disc, 'collarVertices': collar, 'backingVertices': plate,
            'backingSamples': visible, 'clearanceSamples': checked, 'images': sorted(images),
            'referencePhotos': [40, 44]}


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
    assert doc['asset']['extras']['version'] == 'Type38_CoverSatin103'
    manifest['rearDisplayShape'] = FinishRearDisplayShape(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
