"""Fair the visible groove ends and refresh wood contact shadows on the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38GrooveFinish import GrooveContactDelta
from Script_Type38SeatFit import ColumnHeight, ShapeQuery, STOCK, Store, Unit
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def EndWindow(up, length):
    front = Band(-.478, -.454, -.420, -.388, length)
    rear = Band(-.327, -.293, -.252, -.225, length)
    rim = Band(.28, .63, 1.13, 1.47, GrooveProfile(up, length))
    return (front + .82 * rear) * rim


def FairGrooveEnds(doc, views):
    entry, original = Track(doc, views, STOCK)
    points = original[0]
    y = np.linspace(.010, .042, 166)
    z = np.linspace(-.490, -.218, 667)
    dy, dz = y[1] - y[0], z[1] - z[0]
    region = EndWindow(y[:, None], z[None, :]) > .60

    def Sample(vertices, sign):
        scene, mesh = ShapeQuery(vertices[:, [1, 0, 2]], entry[3])
        surface = sign * ColumnHeight(scene, y[:, None], z[None, :], sign)
        return np.nan_to_num(surface, nan=0), np.isfinite(surface)

    def Smooth(surface, valid, sigma):
        return gaussian_filter(surface, sigma) / np.maximum(.002, gaussian_filter(valid.astype('f'), sigma))

    fields = {}
    before = {}
    for sign in (-1, 1):
        surface, valid = Sample(points, sign)
        support = Ramp(.79, .995, gaussian_filter(valid.astype('f'), (5., 12.)))
        fields[sign] = (Smooth(surface, valid, (5., 12.)) - Smooth(surface, valid, (.7, 1.2))) * support * valid
        residual = abs(surface - Smooth(surface, valid, (2.1, 5.2)))
        before[sign] = float(np.percentile(residual[region & valid], 90))

    def Fair(vertices):
        revised = vertices.copy()
        side, up, length = vertices.T
        coords = np.vstack(((up - y[0]) / dy, (length - z[0]) / dz))
        edge = EndWindow(up, length)
        # Keep the footprint of the groove. Fair only its transition in depth,
        # using the observed surface on each side independently.
        for sign, offsets in fields.items():
            blend = edge * Ramp(.010, .017, sign * side)
            revised[:, 0] += sign * blend * map_coordinates(offsets, coords, order=1, mode='constant', cval=0)
        return revised

    moved = ApplyContour(doc, views, STOCK, Fair)
    entry, changed = Track(doc, views, STOCK)
    active = (EndWindow(points[:, 1], points[:, 2]) > 0) & (abs(points[:, 0]) > .010)
    localized = np.where(active[:, None], changed[0], points)
    assert moved and np.array_equal(points[:, 1:], localized[:, 1:])
    normals = original[1].copy()
    ratios = []
    side, up, length = localized.T
    coords = np.vstack(((up - y[0]) / dy, (length - z[0]) / dz))
    edge = EndWindow(up, length)
    for sign in (-1, 1):
        surface, valid = Sample(localized, sign)
        residual = abs(surface - Smooth(surface, valid, (2.1, 5.2)))
        ratios.append(float(np.percentile(residual[region & valid], 90) / before[sign]))
        smooth = Smooth(surface, valid, (3.0, 7.0))
        slopeY, slopeZ = np.gradient(smooth, dy, dz)
        # Blend the independently fitted surface normal into the authored
        # frame. Avoid the hidden faces under the groove and adjoining steel.
        height = map_coordinates(surface, coords, order=1, mode='constant', cval=0)
        support = map_coordinates(valid.astype('f'), coords, order=1, mode='constant', cval=0)
        near = 1 - Ramp(.00055, .0021, abs(sign * side - height))
        blend = .84 * edge * near * support * Ramp(.010, .017, sign * side)
        blend *= Ramp(.22, .87, sign * original[1][:, 0])
        mask = active & (blend > .002)
        selected = coords[:, mask]
        fitted = Unit(np.column_stack((np.full(mask.sum(), sign),
                                       -map_coordinates(slopeY, selected, order=1),
                                       -map_coordinates(slopeZ, selected, order=1))))
        normals[mask] = Unit(normals[mask] + blend[mask, None] * (fitted - normals[mask]))
    tangents = original[2].copy()
    tangent = tangents[active, :3]
    normalsAtEdge = normals[active]
    tangents[active, :3] = Unit(tangent - (tangent * normalsAtEdge).sum(axis=1, keepdims=True) * normalsAtEdge)
    Store(doc, views, entry, (localized, normals, tangents))
    assert max(ratios) < .95
    return moved, ratios


def RefreshGrooveShadows(repo, doc, views, original):
    primitive, material, span = Surface(doc, STOCK)
    index, orm = Texture(doc, views, material['occlusionTexture'])
    size = orm.shape[:2][::-1]
    ratio = min(1, 1480 / max(size))
    grid = tuple(round(axis * ratio) for axis in size)
    oldField, _, oldValid = SurfaceAtlas(doc, original, primitive, grid, padding=0,
                                        indexSpan=span, faceDirections=True)
    field, _, valid = SurfaceAtlas(doc, views, primitive, grid, padding=0,
                                   indexSpan=span, faceDirections=True)
    side, up, length = np.moveaxis(field[:, :, :3], -1, 0)
    area = EndWindow(up, length) * Ramp(.010, .017, abs(side))
    active = oldValid & valid & (area > .004)
    delta = GrooveContactDelta(repo, doc, views, original, oldField, field, active, size)
    wood = 1 - Ramp(25, 89, orm[:, :, 2].astype('f'))
    shaded = orm.copy()
    shaded[:, :, 0] = np.rint(np.clip(orm[:, :, 0].astype('f') + 206 * wood * delta * Resize(area, orm), 0, 255))
    return BlendImage(doc, views, index, orm, shaded), int(active.sum())


def FinishGrooveRoundovers(repo, doc, views):
    original = views.copy()
    moved, ratios = FairGrooveEnds(doc, views)
    images, samples = RefreshGrooveShadows(repo, doc, views, original)
    doc['asset']['extras']['version'] = 'Type38_GrooveRoundovers92'
    return {'vertices': moved, 'relativeSurfaceResidual': ratios, 'aoSamples': samples,
            'images': sorted(images), 'referencePhotos': [8, 67]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    repo = Path(__file__).resolve().parents[2]
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_GrooveLacquer91'
    manifest['grooveRoundovers'] = FinishGrooveRoundovers(repo, doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
