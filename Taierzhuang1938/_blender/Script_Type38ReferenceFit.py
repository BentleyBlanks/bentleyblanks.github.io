"""Fit visible game-prop contours, edge response and wood tone to the reference photos."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.interpolate import PchipInterpolator

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN, FRONT_BAND, GUARD, HEEL, MIDDLE_BAND, SIDE_BLOCK
from Script_Type38SeatFit import STOCK, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import DISK, CheckDiskClearance, Track


# Normalized side-image spans, measured at corresponding heights in the
# visible bow of photos 19 and 70. The shoulder width is the image scale.
DEPTH = np.array([.31, .40, .48, .56, .64, .70, .77, .83, .88])
PHOTO_SPAN = np.array([1, .981, .961, .937, .8915, .8425, .7685, .6915, .6075])


def HeelTongue(side, length, photoHeel=False):
    shoulder, width, lead = (.22425, .01018, .01245) if photoHeel else (.2257, .0092, .0117)
    front = np.maximum(0, shoulder - length)
    return np.hypot((side+.00038) / width, front / lead)


def HeelInset(side, length, photoHeel):
    center, scale = (.22645, 1.60) if photoHeel else (.2314, 1.)
    return (side+.00038) / scale, (length-center) / scale


def BowSpan(points, faces):
    triangles = points[faces][:, :, [1, 2]]
    nextCorner = np.roll(triangles, 1, axis=1)
    width = np.empty(len(DEPTH))
    for index, depth in enumerate(DEPTH):
        level = points[:, 1].max() - np.ptp(points[:, 1]) * depth
        hit = (triangles[:, :, 0] <= level) != (nextCorner[:, :, 0] <= level)
        a, b = triangles[hit], nextCorner[hit]
        t = (level - a[:, 0]) / (b[:, 0] - a[:, 0])
        width[index] = np.ptp(a[:, 1] + t * (b[:, 1] - a[:, 1]))
    return width / width[0]


def EaseInnerBow(doc, views):
    entry, (points, _, _) = Track(doc, views, GUARD)
    tri = points[entry[3]][:, :, [1, 2]]
    other = np.roll(tri, 1, axis=1)
    high, height = points[:, 1].max(), np.ptp(points[:, 1])
    depths = np.linspace(.232, .916, 83)
    left, right = [], []
    for depth in depths:
        y = high - depth * height
        cross = (tri[:, :, 0] <= y) != (other[:, :, 0] <= y)
        a, b = tri[cross], other[cross]
        fraction = (y - a[:, 0]) / (b[:, 0] - a[:, 0])
        length = a[:, 1] + fraction * (b[:, 1] - a[:, 1])
        left.append(length.min())
        right.append(length.max())
    low = PchipInterpolator(depths, left)
    highEdge = PchipInterpolator(depths, right)
    # Follow the opening sampled between the sides of the photographed bow.
    marks = [.23, .31, .40, .48, .56, .64, .70, .77, .83, .91]
    near = PchipInterpolator(marks, [0, .10, .23, .34, .42, .39, .34, .29, .18, 0])
    far = PchipInterpolator(marks, [0, .09, .25, .32, .31, .33, .30, .26, .14, 0])

    def Ease(vertices):
        result = vertices.copy()
        depth = (high - vertices[:, 1]) / height
        sample = np.clip(depth, depths[0], depths[-1])
        enabled = (depth > marks[0]) & (depth < marks[-1])
        front, back = low(sample), highEdge(sample)
        across = 2 * (vertices[:, 2] - front) / np.maximum(.0003, back - front) - 1
        towardFront = np.maximum(0, vertices[:, 2] - front) * near(sample) * Ramp(.45,.67,-across)
        towardRear = np.maximum(0, back - vertices[:, 2]) * far(sample) * Ramp(.45,.67,across)
        result[:, 2] += enabled * (towardRear - towardFront)
        return result

    return ApplyContour(doc, views, GUARD, Ease)


def FitProfiles(doc, views, photoHeel=False):
    entry, (bow, _, _) = Track(doc, views, GUARD)
    before = BowSpan(bow, entry[3])
    high, span = bow[:, 1].max(), np.ptp(bow[:, 1])
    middle = (bow[:, 2].max() + bow[:, 2].min()) * .5
    measured = np.clip(PHOTO_SPAN / before, .94, 1.065)
    scale = PchipInterpolator(np.r_[0, .2, DEPTH, 1.], np.r_[1, 1, measured, 1])

    def WarpBow(points):
        result = points.copy()
        depth = np.clip((high - points[:, 1]) / span, 0, 1)
        result[:, 2] = middle + (points[:, 2] - middle) * scale(depth)
        return result

    def RollPlate(points):
        result = points.copy()
        side, up, length = points.T
        visible = Ramp(.01965, .02029, -side)
        lower = 1 - Ramp(.0346, .0396, up)
        front = 1 - Ramp(-.1293, -.1219, length)
        rear = Ramp(-.0788, -.0729, length)
        edge = np.maximum(front, .77 * rear)
        result[:, 0] += visible * lower * (.00016 + .00015 * edge)
        result[:, 1] += visible * lower * .00041 * edge
        return result

    def RollStock(points):
        result = points.copy()
        side, up, length = points.T
        exposed = Ramp(.011, .019, np.abs(side))
        cheek = Ramp(.039, .105, length) * (1 - Ramp(.213, .242, length))
        top = Ramp(-.015, .002, up) * (1 - Ramp(.008, .018, up))
        fore = Ramp(-.881, -.827, length) * (1 - Ramp(-.669, -.632, length))
        shoulder = Ramp(.025, .032, up) * (1 - Ramp(.036, .040, up))
        result[:, 0] *= 1 - .034 * exposed * np.maximum(cheek * top, .84 * fore * shoulder)
        tongue = (1 - Ramp(.79, 1.09, HeelTongue(side, length, photoHeel)))
        tongue *= Ramp(-.010, -.001, up) * (1 - Ramp(.242, .249, length))
        result[:, 1] += .00037 * tongue
        return result

    contours = {part: ApplyContour(doc, views, part, warp)
                for part, warp in ((GUARD, WarpBow), (SIDE_BLOCK, RollPlate), (STOCK, RollStock))}
    opening = EaseInnerBow(doc, views)
    entry, (bow, _, _) = Track(doc, views, GUARD)
    after = BowSpan(bow, entry[3])
    error = lambda values: np.mean(np.abs(values - PHOTO_SPAN))
    assert error(after) < error(before) * .45, (before, after)
    return contours, {'before': before.round(4).tolist(), 'after': after.round(4).tolist(),
                      'photo': PHOTO_SPAN.tolist(), 'openingVertices': opening}


def CalibrateWood(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    clearcoat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, clearcoat)
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, ns, nu, _, bend = np.moveaxis(field, -1, 0)
    flank = Ramp(.26, .82, np.abs(ns))
    if part == STOCK:
        fore = Ramp(-.902, -.852, length) * (1 - Ramp(-.670, -.614, length))
        groove = Ramp(-.472, -.425, length) * (1 - Ramp(-.278, -.231, length))
        wrist = Ramp(-.197, -.147, length) * (1 - Ramp(.048, .086, length))
        heel = Ramp(.067, .123, length)
        recess = groove * flank * (1 - Ramp(.58, 1.06, GrooveProfile(up, length)))
        darkness = .07 + .035 * fore + .105 * groove + .04 * wrist - .032 * heel + .17 * recess
        amber = .031 + .046 * fore + .025 * groove + .052 * wrist + .066 * heel
        blueLoss = .24 + .31 * fore + .34 * groove + .30 * wrist + .48 * heel
        shoulder = Ramp(.038, .095, length) * (1 - Ramp(.212, .242, length))
        shoulder *= np.exp(-((up+.005) / .014)**2)
        openPanel = np.maximum(fore, .81 * heel) * flank
        openPanel *= 1 - .86 * heel * np.exp(-((up+.048) / .0036)**2)
    else:
        ends = np.maximum(Ramp(-.396, -.364, length), 1 - Ramp(-.624, -.594, length))
        darkness = .092 + .048 * ends
        amber = .041 - .014 * ends
        blueLoss = .14 + .039 * ends
        shoulder = Ramp(.28, .83, np.maximum(nu, 0)) * Ramp(-.620, -.582, length)
        shoulder *= 1 - Ramp(-.399, -.372, length)
        openPanel = np.zeros_like(shoulder)

    # Use the diffuse amber-to-brown transitions in photos 6, 8, 20 and
    # 50. The photograph's flash and coloured background do not enter the maps.
    timber = 1 - Ramp(25, 94, orm[:, :, 2].astype('f'))
    occlusion = orm[:, :, 0].astype('f')
    exposed = Resize(timber * (.32 + .68 * Ramp(108, 224, occlusion)), color)
    across = up + .33 * side
    mottling = GrainNoise(20 * length, 157 * across, 6449)
    grain = GrainNoise(52 * length, 381 * across, 4376)
    patina = .23 * (mottling - .5) + .059 * (grain - .5)
    warm = Resize(coverage * amber * (.73 + .42 * mottling), color) * exposed
    shade = Resize(coverage * (darkness + patina), color) * exposed
    muteBlue = Resize(coverage * blueLoss, color) * exposed
    base = color[:, :, :3].astype('f')
    hue = base.copy()
    hue[:, :, 0] *= 1 - shade
    hue[:, :, 1] = (base[:, :, 1] + warm * base[:, :, 0]) * (1 - shade)
    hue[:, :, 2] *= 1 - muteBlue
    output = color.copy()
    output[:, :, :3] = np.rint(np.clip(hue, 0, 255))

    # Carry the varnish reflection around the visible shoulder. Keep the
    # existing roughness in occluded joints and the recessed side channel.
    wear = coverage * np.maximum(shoulder * flank * (.49 + .51 * Ramp(.06, .27, bend)), .78 * openPanel)
    filmMask = Resize(wear, film) * Resize(timber * Ramp(147, 228, occlusion), film)
    broken = Resize(coverage * (.75 * Ramp(.22, .56, mottling) + .25 * grain), film)
    polished = film.copy()
    roughness = film[:, :, 1].astype('f')
    polished[:, :, 1] = np.rint(roughness - filmMask * broken * np.maximum(0, roughness - 37) * .75)
    polished[:, :, 0] = np.rint(film[:, :, 0] * (1 - filmMask * (1 - broken) * .20))
    return BlendImage(doc, views, colorIndex, color, output) + BlendImage(doc, views, filmIndex, film, polished)


def GuardFaceField(doc, views, field):
    entry, (points, _, _) = Track(doc, views, GUARD)
    yz = points[:, [2, 1]]
    start = yz.min(0)
    scale = 416 / np.ptp(yz, axis=0).max()
    pixels = np.rint(6 + (yz - start) * scale).astype('i')
    mask = np.zeros((430, 430), dtype='u1')
    for triangle in pixels[entry[3]]:
        cv2.fillConvexPoly(mask, triangle, 1)
    distance = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    x = (6 + (field[:, :, 2] - start[0]) * scale).astype('f')
    y = (6 + (field[:, :, 1] - start[1]) * scale).astype('f')
    return cv2.remap(distance, x, y, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)


def SteelShoulder(doc, views, part, photoFinish=False):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], indices)
    side, up, length, ns, nu, nz, bend = np.moveaxis(field, -1, 0)
    turn = BevelMask(field, coverage > .9, False, False)
    if part == HEEL:
        roll = Ramp(.15, .78, np.abs(ns)) * Ramp(.12, .79, np.abs(nz))
        turn = np.maximum(turn * .68, roll * coverage)
    elif part in (FRONT_BAND, MIDDLE_BAND):
        roll = Ramp(.14, .86, np.abs(nz)) * (1 - Ramp(.91, .997, np.abs(nz)))
        turn = np.maximum(.72 * turn, roll * coverage * .94)
    else:
        turn = np.maximum(.73 * turn, .68 * Ramp(.12, .52, bend) * coverage)
    ao, roughness, alloy = (orm[:, :, channel].astype('f') for channel in range(3))
    polish = Resize(turn * coverage, orm) * Ramp(136, 235, ao) * Ramp(165, 233, alloy)
    revised = orm.copy()
    forward = roughness - polish * np.maximum(0, roughness - 78) * .41
    rgb = color[:, :, :3].astype('f')
    rgb += Resize(polish, color)[..., None] * [11, 10, 8]
    smooth = polish * .31
    if photoFinish and part in (FRONT_BAND, MIDDLE_BAND):
        across = up + .28 * side
        grain = GrainNoise(length * 177 + 2.8, across * 153, 2379)
        scuffs = GrainNoise(length * 595, across * 731, 2545)
        body = coverage * (1 - Ramp(.18, .70, np.abs(nz)))
        body *= .65 + .35 * Ramp(.38, .91, np.abs(ns))
        face = Resize(body, orm) * Ramp(131, 232, ao) * Ramp(127, 212, alloy)
        target = np.array([61, 65, 64], dtype='f') + Resize(17 * (grain-.5) + 13 * (scuffs-.5), color)[..., None]
        rgb += .61 * Resize(face, color)[..., None] * (target - rgb)
        forward += .66 * face * (128 + 21 * Resize(grain-.5, orm) - forward)
        smooth = np.maximum(smooth, .36 * face)
    if part == SIDE_BLOCK:
        along = (length + .13225) / .0611
        y = (up - .03251) / .01605
        margin = np.minimum.reduce((along, 1-along, y, 1-y))
        flat = Ramp(.031, .143, margin) * Ramp(.40, .89, -ns) * coverage
        mass = Resize(flat, orm) * Ramp(150, 223, alloy)
        rgb += .84 * Resize(mass, color)[..., None] * ([52, 50, 47] - rgb)
        forward += .81 * mass * (74 - forward)
        smooth = np.maximum(smooth, .90 * mass)
    if part == GUARD:
        points = Track(doc, views, GUARD)[1][0]
        span = np.ptp(points[:, 2])
        along = (length - points[:, 2].min()) / span - .112
        y = (up - points[:, 1].max() + .166 * np.ptp(points[:, 1])) / span
        radius = np.hypot(along, y)
        depth = GuardFaceField(doc, views, field)
        face = Ramp(.8, 2.7, depth) * (.33 + .67 * Ramp(.34, .85, np.abs(ns))) * coverage
        face *= Ramp(.035, .070, radius)
        mass = Resize(face, orm) * Ramp(147, 216, alloy)
        rgb += .66 * Resize(mass, color)[..., None] * ([54, 52, 48] - rgb)
        forward += .64 * mass * (116 - forward)
        smooth = np.maximum(smooth, .68 * mass)
        flank = Ramp(.48, .91, ns) * coverage
        head = (1 - Ramp(.021, .033, radius)) * flank
        rim = np.exp(-((radius - .033) / .007)**2) * flank
        slot = head * (1 - Ramp(.0045, .0093, np.abs(.58 * along - .81 * y)))
        rgb += Resize(41 * head - 37 * slot - 17 * rim, color)[..., None] * [1, .98, .93]
        forward += Resize(-14 * head + 40 * slot + 13 * rim, orm)
    revised[:, :, 1] = np.rint(np.clip(forward, 0, 255))
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(rgb, 0, 255))
    images = BlendImage(doc, views, colorIndex, color, painted)
    images += BlendImage(doc, views, ormIndex, orm, revised)
    images += RefineMicroNormal(doc, views, material, smooth, 1.)
    return images


def ShadeBandSeats(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatRoughnessTexture']
    filmIndex, film = Texture(doc, views, coat)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], indices)
    side, up, length, ns, _, _, _ = np.moveaxis(field, -1, 0)
    flank = Ramp(.26, .82, np.abs(ns)) * covered
    wood = 1 - Ramp(28, 95, orm[:, :, 2].astype('f'))
    sector = GrainNoise(length * 47, (up + .15 * side) * 340, 1583)
    proximity = np.zeros_like(length)
    crease = np.zeros_like(length)
    for band in (FRONT_BAND, MIDDLE_BAND):
        points = Track(doc, views, band)[1][0]
        left, right = points[:, 2].min(), points[:, 2].max()
        edge = np.minimum(abs(length-left), abs(length-right))
        proximity = np.maximum(proximity, 1 - Ramp(.003, .032, edge))
        crease = np.maximum(crease, 1 - Ramp(.0008, .0059, edge))
    worn = Resize(flank * proximity * (.60 + .40 * sector), orm) * wood
    contact = Resize(flank * crease * (.70 + .30 * sector), orm) * wood
    stained = color.copy()
    stained[:, :, :3] = np.rint(color[:, :, :3] * (1 - Resize(.15*worn + .045*contact, color)[..., None]))
    pbr = orm.copy()
    pbr[:, :, 0] = np.rint(orm[:, :, 0] * (1 - .16 * contact))
    coatRoughness = film[:, :, 1].astype('f')
    satin = film.copy()
    satin[:, :, 1] = np.rint(np.clip(coatRoughness + Resize(15*worn + 9*contact, film), 0, 255))
    return (BlendImage(doc, views, colorIndex, color, stained)
            + BlendImage(doc, views, ormIndex, orm, pbr)
            + BlendImage(doc, views, filmIndex, film, satin))


def HeelTongueFinish(doc, views, photoHeel=False):
    primitive, material, indices = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    filmIndex, film = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, _, nu, _, _ = np.moveaxis(field, -1, 0)
    outline = HeelTongue(side, length, photoHeel)
    visible = Ramp(.24, .68, nu) * Ramp(-.016, -.004, up) * coverage
    metal = (1 - Ramp(.927, 1.024, outline)) * visible
    edge = Ramp(.69, .948, outline) * metal
    joint = np.exp(-((outline - .993) / .060)**2) * visible
    across, along = HeelInset(side, length, photoHeel)
    radius = np.hypot(across, along)
    head = (1 - Ramp(.00302, .00360, radius)) * metal
    ring = np.exp(-((radius - .00355) / .00033)**2) * metal
    brushed = 2.5 * np.sin(5204 * across + .5 * np.cos(319 * length))
    if photoHeel:
        # Derived from the relative shapes in photo 50. The disk, slot and
        # contact ring are painted relief on the prop's exterior chart.
        slot = head * (1 - Ramp(.00021, .00057, np.abs(.87*across + .50*along)))
        slot *= 1 - Ramp(.00241, .00330, np.abs(.50*across - .87*along))
        crown = head * (1 - np.minimum(1, (radius / .0036)**2))
        marked = 8 * head - 15 * crown - 37 * slot - 19 * ring
        headRoughness = 12 * head - 44 * crown + 34 * slot
        detail = 2.74 * crown + .11 * head - .72 * slot
    else:
        slot = head * (1 - Ramp(.00032, .00069, np.abs(.76*across - .65*along)))
        slot *= 1 - Ramp(.00236, .00329, np.abs(.65*across + .76*along))
        marked = 33 * head - 52 * slot - 14 * ring
        headRoughness = -38 * head + 32 * slot
        detail = .18 * head - .42 * slot
    finish = Resize(brushed + 18 * edge + marked, color)
    mask = Resize(metal, color)[..., None]
    tone = np.array([85, 84, 81], dtype='f') + finish[..., None]
    tinted = color.copy()
    tinted[:, :, :3] = np.rint(np.clip(color[:, :, :3] * (1 - mask) + tone * mask, 0, 255))
    tinted[:, :, :3] = np.rint(tinted[:, :, :3] * (1 - .14 * Resize(joint, color)[..., None]))
    pbr = orm.copy()
    coverageOrm = Resize(metal, orm)
    pbr[:, :, 0] = np.rint(orm[:, :, 0] * (1 - Resize(.20*joint + .18*ring + .39*slot, orm)))
    pbr[:, :, 1] = np.rint(orm[:, :, 1] * (1 - coverageOrm) + Resize(136 - 41*edge + headRoughness, orm)*coverageOrm)
    pbr[:, :, 2] = np.rint(orm[:, :, 2] * (1 - coverageOrm) + 239 * coverageOrm)
    varnish = film.copy()
    varnish[:, :, 0] = np.rint(film[:, :, 0] * (1 - Resize(metal, film)))
    relief = Resize(.16*metal - .145*edge + detail, normal)
    dv, du = np.gradient(cv2.GaussianBlur(relief, (0, 0), .55))
    metalNormal = Resize(metal, normal)
    affected = (metalNormal > .01) | (np.abs(du) + np.abs(dv) > .001)
    vectors = normal[affected,:3].astype('f') / 127.5 - 1
    vectors[:, :2] *= 1 - .82 * metalNormal[affected, None]
    vectors[:, 0] -= .79 * du[affected]
    vectors[:, 1] += .79 * dv[affected]
    shaded = normal.copy()
    shaded[affected,:3] = np.rint((Unit(vectors)+1)*127.5)
    images = BlendImage(doc, views, colorIndex, color, tinted)
    images += BlendImage(doc, views, ormIndex, orm, pbr)
    images += BlendImage(doc, views, filmIndex, film, varnish)
    images += BlendImage(doc, views, normalIndex, normal, shaded)
    return images


def FinishReferenceFit(doc, views, photoFinish=False):
    profile, bow = FitProfiles(doc, views, photoFinish)
    images = CalibrateWood(doc, views, STOCK) + CalibrateWood(doc, views, CROWN)
    images += HeelTongueFinish(doc, views, photoFinish)
    for part in (SIDE_BLOCK, GUARD, FRONT_BAND, MIDDLE_BAND, HEEL):
        images += SteelShoulder(doc, views, part, photoFinish)
    if photoFinish:
        for part in (STOCK, CROWN):
            images += ShadeBandSeats(doc, views, part)
    entry, (disk, _, _) = Track(doc, views, DISK)
    clearance = CheckDiskClearance(doc, views, disk, entry[3])
    doc['asset']['extras']['version'] = 'Type38_ReferenceFit37'
    result = {'profiles': profile, 'bow': bow, 'images': sorted(set(images)),
              'diskClearanceSamples': clearance}
    print('Reference fit', result, flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_SpecimenContrast36'
    manifest['referenceFit'] = FinishReferenceFit(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
