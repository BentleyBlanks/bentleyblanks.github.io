"""Match the seat and adjoining timber in the photographed underside view."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from embreex.mesh_construction import TriangleMesh

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import ShapeQuery, STOCK, Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38StockUnderside import ContactDelta, SWIVEL, SeatOutline
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track


def FairSeat(doc, views, source, original, seat):
    shape = original[0][seat][:, [0, 2]]
    center = .5 * (shape.min(axis=0) + shape.max(axis=0))
    half = .5 * np.ptp(shape, axis=0)
    anchor = center[1] + .34 * half[1]

    def Fair(points):
        updated = points.copy()
        fromAnchor = points[seat, 2] - anchor
        blend = Ramp(.19, .55, abs(fromAnchor) / half[1])
        updated[seat, 2] += .082 * fromAnchor * blend
        return updated

    count = ApplyContour(doc, views, SWIVEL, Fair)
    _, current = Track(doc, views, SWIVEL)
    revised = [channel.copy() for channel in current]
    for updated, before in zip(revised, original, strict=True):
        updated[~seat] = before[~seat]
    Store(doc, views, source, revised)
    shape = revised[0][seat][:, [0, 2]]
    fit = (.5 * (shape.min(axis=0) + shape.max(axis=0)), .5 * np.ptp(shape, axis=0))
    return count, fit, revised[0]


def FinishSeatMetal(doc, views, bounds, seatSpan, ringSpan):
    primitive, material, span = Surface(doc, SWIVEL)
    start = span[0] if span else 0
    chart = (start + seatSpan[0], seatSpan[1])
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], chart)
    side, up, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    center, half = bounds
    x = (side - center[0]) / (2 * half[1])
    t = .5 + (length - center[1]) / (2 * half[1])
    face = covered * Ramp(.04, .70, -ny)
    patina = GrainNoise(327 * length, 585 * (side + .23 * up), 4639)
    grain = GrainNoise(1362 * length, 1517 * side, 7853)

    # The exposed round inset and the narrow tip carry the strongest wear.
    # Use the photographed inset-to-seat ratio to place the relief.
    z = t - .176
    radius = np.hypot(x, z) / .123
    disc = face * (1 - Ramp(.81, .98, radius))
    slot = disc * (1 - Ramp(.009, .023, abs(z + .052 * x)))
    ring = face * np.exp(-((radius - 1.018) / .085)**2)
    rounded = face * Ramp(.05, .48, 1 - abs(ny))
    tip = face * Ramp(.82, .955, t)
    rubbed = face * np.exp(-((t - .56) / .125)**2 - (x / .13)**2)
    openSteel = Ramp(126, 224, orm[:, :, 0].astype('f'))
    amount = Resize(face, orm) * openSteel
    base = color[:, :, :3].astype('f')
    matte = np.array([74, 77, 73], dtype='f') + Resize(
        13 * (patina - .5) + 8 * (grain - .5), color)[..., None]
    matte += Resize(42 * disc - 36 * slot - 21 * ring + 8 * rounded
                    + 3 * tip + 14 * rubbed, color)[..., None]
    tinted = color.copy()
    tinted[:, :, :3] = np.rint(np.clip(
        base + .87 * Resize(amount, color)[..., None] * (matte - base), 0, 255))

    baked = orm.copy()
    rough = orm[:, :, 1].astype('f')
    satin = 170 + Resize(16 * (patina - .5) - 55 * disc + 33 * slot
                         + 24 * ring - 26 * tip - 43 * rubbed, orm)
    baked[:, :, 1] = np.rint(np.clip(rough + .93 * amount * (satin - rough), 0, 255))

    oldRadius = np.hypot(x, t - .158) / .103
    oldDisc = face * (1 - Ramp(.74, .93, oldRadius))
    oldSlot = (1 - Ramp(.10, .205, abs((t - .158 + .11 * x) / .103))) * oldDisc
    oldLip = face * np.exp(-((oldRadius - .96) / .11)**2)
    baked[:, :, 0] = np.rint(np.clip(orm[:, :, 0].astype('f')
        + Resize(20 * oldSlot + 18 * oldLip - 25 * slot - 22 * ring, orm), 0, 255))

    height = Resize((.42 - .25 * radius**2) * disc - .46 * ring - .56 * slot, normal)
    dv, du = np.gradient(cv2.GaussianBlur(height, (0, 0), .68))
    strength = Resize(face * (1 - Ramp(1.01, 1.45, radius)), normal)
    active = (strength > .004) | (np.abs(du) + np.abs(dv) > .0006)
    directions = normal[active, :3].astype('f') / 127.5 - 1
    directions[:, :2] *= 1 - .88 * strength[active, None]
    directions[:, 0] -= du[active]
    directions[:, 1] += dv[active]
    details = normal.copy()
    details[active, :3] = np.rint((Unit(directions) + 1) * 127.5)
    # The seat and ring use one atlas. Protect the ring's UVs at each
    # texture's native resolution before storing the seat finish.
    images = []
    masks = {}
    ringChart = (start + ringSpan[0], ringSpan[1])
    for index, original, finished in ((colorIndex, color, tinted),
                                      (ormIndex, orm, baked),
                                      (normalIndex, normal, details)):
        size = original.shape[:2][::-1]
        if size not in masks:
            _, masks[size], _ = SurfaceAtlas(doc, views, primitive, size, padding=3,
                                             indexSpan=ringChart)
        finished[masks[size]] = original[masks[size]]
        images += BlendImage(doc, views, index, original, finished)
    return images


def FinishAdjacentWood(doc, views, bounds, oldScene, newScene):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, coat)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    center, half = bounds
    axial = (length - center[1]) / half[1]
    wood = 1 - Ramp(23, 88, orm[:, :, 2].astype('f'))
    air = Ramp(116, 222, orm[:, :, 0].astype('f'))
    underside = covered * Ramp(.34, .79, -ny)
    figure = GrainNoise(42 * length, 189 * side, 4857)
    toward = Ramp(-2.6, -1.25, axial) * (1 - Ramp(1.08, 1.84, axial))
    along = Ramp(-4.8, -3.3, axial) * (1 - Ramp(-1.78, -1.09, axial))
    edge = Ramp(.54, 1.08, abs(side - center[0]) / half[0])
    edge *= 1 - Ramp(1.00, 1.82, abs(axial))
    gain = ((along * underside)[..., None] * [.09, .19, .18]
            + (edge * underside)[..., None] * [-.12, -.16, -.21])
    weight = Resize(wood * air, color)
    rgb = color[:, :, :3].astype('f')
    updated = color.copy()
    updated[:, :, :3] = np.rint(np.clip(
        rgb * (1 + weight[..., None] * Resize(gain, color)), 0, 255))

    # Reduce the broad white strip immediately beside the seat. Retain
    # the exposed patch farther along the timber and the existing grain.
    satin = Resize(underside * toward * (.77 + .23 * figure), film) * Resize(wood * air, film)
    varnish = film.copy()
    varnish[:, :, 0] = np.rint(film[:, :, 0] * (1 - .52 * satin))
    varnish[:, :, 1] = np.rint(np.minimum(255, film[:, :, 1] + 39 * satin))
    delta, samples = ContactDelta(doc, views, primitive, span, orm.shape[:2][::-1],
                                  oldScene, newScene, center[1])
    shade = orm.copy()
    shade[:, :, 0] = np.rint(np.clip(orm[:, :, 0].astype('f') + 216 * delta * wood, 0, 255))
    return (BlendImage(doc, views, colorIndex, color, updated)
            + BlendImage(doc, views, filmIndex, film, varnish)
            + BlendImage(doc, views, ormIndex, orm, shade)), samples


def FinishSeatAppearance(doc, views):
    source, original = Track(doc, views, SWIVEL)
    seat, _, seatSpan = SeatOutline(original[0], source[3])
    ringFaces = np.flatnonzero((~seat[source[3]]).all(axis=1))
    assert len(ringFaces) == ringFaces[-1] - ringFaces[0] + 1
    ringSpan = (3 * ringFaces[0], 3 * len(ringFaces))
    vertices, bounds, revised = FairSeat(doc, views, source, original, seat)
    wood, (positions, _, _) = Track(doc, views, STOCK)
    oldScene, oldWood = ShapeQuery(positions, wood[3])
    oldSeat = TriangleMesh(oldScene, original[0].astype('f'), source[3])
    newScene, newWood = ShapeQuery(positions, wood[3])
    newSeat = TriangleMesh(newScene, revised.astype('f'), source[3])
    metal = FinishSeatMetal(doc, views, bounds, seatSpan, ringSpan)
    timber, samples = FinishAdjacentWood(doc, views, bounds, oldScene, newScene)
    doc['asset']['extras']['version'] = 'Type38_SeatFinish68'
    return {'images': sorted(set(metal + timber)), 'referencePhotos': [58],
            'seatVertices': vertices, 'contactSamples': samples}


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
    assert doc['asset']['extras']['version'] == 'Type38_WristBlend67'
    manifest['seatFinish'] = FinishSeatAppearance(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
