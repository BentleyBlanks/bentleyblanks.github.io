"""Bake Shunzi's original UV atlas with separate cloth and skin response.

Uses the reference portrait only for aligned fine relief and pigment. The atlas
retains the source fold, repair, pocket and sandal layouts. Existing project cotton
and skin detail packs supply the repeating yarn and pore detail.
"""
import json
import sys
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from Script_ShunziFacialDetail import Bell, Eye, Lips, Nose, Smooth


def ReadRgb(path):
    with Image.open(path) as image:
        return np.array(image.convert('RGB'))


def Raster(data, size):
    uv = data['TEXCOORD_0'] * size - .5
    part = data['PART']
    # World coordinates make material scale independent of atlas-island size.
    geometry = np.column_stack((data['WORLD'], data['WORLD_NORMAL'])).astype('float32')
    surface = np.zeros((size, size, geometry.shape[1]), dtype='float32')
    labels = np.zeros((size, size), dtype='uint8')
    for vertices in data['TRIS']:
        a, b, c = uv[vertices]
        x0, y0 = np.maximum(0, np.floor(np.minimum(np.minimum(a, b), c)).astype(int))
        x1, y1 = np.minimum(size, np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1)
        if x0 >= x1 or y0 >= y1:
            continue
        v = b - a
        w = c - a
        det = v[0] * w[1] - v[1] * w[0]
        if abs(det) < 1e-5:
            continue
        x = np.arange(x0, x1, dtype='float32')[None, :] - a[0]
        y = np.arange(y0, y1, dtype='float32')[:, None] - a[1]
        f = (x * w[1] - y * w[0]) / det
        g = (v[0] * y - v[1] * x) / det
        h = 1 - f - g
        inside = (np.minimum(np.minimum(f, g), h) >= -2e-5)
        if not inside.any():
            continue
        labels[y0:y1, x0:x1][inside] = 1 + part[vertices[0]]
        av, bv, cv = geometry[vertices]
        surface[y0:y1, x0:x1][inside] = h[inside, None] * av + f[inside, None] * bv + g[inside, None] * cv
    return surface, labels


def Periodic(tile, u, v):
    height, width = tile.shape
    x = (u % 1) * width
    y = (v % 1) * height
    ix, iy = x.astype('int32'), y.astype('int32')
    fx, fy = x - ix, y - iy
    ix %= width
    iy %= height
    nextX, nextY = (ix + 1) % width, (iy + 1) % height
    return ((1 - fy) * ((1 - fx) * tile[iy, ix] + fx * tile[iy, nextX])
            + fy * ((1 - fx) * tile[nextY, ix] + fx * tile[nextY, nextX]))


def SurfaceSample(tile, x, y, z, nx, ny, nz, period):
    wx, wy, wz = np.abs(nx) ** 4, np.abs(ny) ** 4, np.abs(nz) ** 4
    total = np.maximum(wx + wy + wz, 1e-6)
    return (wx * Periodic(tile, z / period, y / period)
            + wy * Periodic(tile, x / period, z / period)
            + wz * Periodic(tile, x / period, y / period)) / total


def PortraitSignal(path):
    rgb = ReadRgb(path).astype('float32') / 255
    luma = rgb[:, :, 0] * .2126 + rgb[:, :, 1] * .7152 + rgb[:, :, 2] * .0722
    fine = cv2.GaussianBlur(luma, (0, 0), .85)
    small = cv2.GaussianBlur(luma, (0, 0), 5.5)
    broad = cv2.GaussianBlur(luma, (0, 0), 21)
    return np.clip(fine - small + .24 * (small - broad), -.16, .16)


def FacialDetail(portrait, x, y, z, facing):
    # The correspondences are the chin, lip line, philtrum, alae, bridge, eyes
    # and brow as registered on the portrait and the original mesh projection.
    v = np.interp(y,
        [1.554, 1.577, 1.600, 1.619, 1.638, 1.649, 1.661, 1.678, 1.692, 1.710, 1.739, 1.769],
        [.924, .842, .783, .709, .660, .628, .600, .540, .488, .427, .341, .288])
    u = .492 + x * 3.25 - .045 * x * Bell(y, 1.626, .029)
    face = Smooth(.32, .73, facing) * Smooth(.046, .083, z)
    face *= (1 - Smooth(.057, .078, np.abs(x))) * Smooth(1.578, 1.600, y) * (1 - Smooth(1.740, 1.760, y))
    eyes = Bell(np.abs(x), .033, .017) * Bell(y, 1.6928, .008)
    lip = Bell(x, 0, .028) * Bell(y, 1.621, .006)
    face *= 1 - .90 * np.maximum(eyes, lip)
    sampled = Periodic(portrait, u, v)
    return face * sampled


def ReadCottonTile(path):
    rgb = ReadRgb(path).astype('float32') / 255
    luma = rgb @ np.array([.2126, .7152, .0722], dtype='float32')
    reduced = cv2.GaussianBlur(luma, (0, 0), .75) - cv2.GaussianBlur(luma, (0, 0), 15)
    band = 92
    # Pick an in-phase crop before cross-fading the original macro image to a repeat.
    for axis in (1, 0):
        image = np.moveaxis(reduced, axis, 0)
        anchor = image[:band:3, ::5]
        anchor = (anchor - anchor.mean()) / (anchor.std() + 1e-7)
        best = (float('-inf'), 800)
        for period in range(800, min(1100, len(image) - band)):
            tail = image[period:period + band:3, ::5]
            score = ((tail - tail.mean()) * anchor).mean() / (tail.std() + 1e-7)
            best = max(best, (score, period))
        period = best[1]
        progress = np.linspace(0, 1, band, dtype='float32')[:, None]
        window = image[:period].copy()
        tail = image[period:period + band]
        window[:band] = progress * window[:band] + (1 - progress) * tail
        reduced = np.moveaxis(window, 0, axis)
    tile = cv2.resize(reduced, (480, 480), interpolation=cv2.INTER_AREA)
    return np.clip((tile - tile.mean()) / (tile.std() * 5 + 1e-7), -.55, .55)


def ClothThread(tile, x, y, z, nx, ny, nz, part):
    torso = SurfaceSample(tile, x, y, z, nx, ny, nz, .116)
    isUniform = part == 0
    sleeve = Smooth(.210, .440, np.abs(x)) * isUniform
    sleeveAngle = np.arctan2(y - 1.420, z + .002) * .075
    arm = Periodic(tile, x / .119, sleeveAngle / .116 + .17 * np.sign(x))
    trouser = isUniform * (1 - Smooth(.76, .935, y))
    legCentre = np.sign(x) * (.160 - .065 * Smooth(.47, .91, y))
    legAngle = np.arctan2(x - legCentre, z + .027) * (.067 + .030 * Smooth(.49, .85, y))
    leg = Periodic(tile, legAngle / .114 + y * .48, y / .116)
    return torso + sleeve * (arm - torso) + trouser * (leg - torso)


def StitchLine(x, y, along, line, step, width, phase):
    minimum = np.full(len(x), 1.0, dtype='float32')
    coordinate = np.zeros(len(x), dtype='float32')
    distanceAlong = phase
    for (x0, y0), (x1, y1) in zip(line, line[1:]):
        dx, dy = x1 - x0, y1 - y0
        length = np.hypot(dx, dy)
        t = np.clip(((x - x0) * dx + (y - y0) * dy) / (length * length), 0, 1)
        distance = np.hypot(x - x0 - dx * t, y - y0 - dy * t)
        closest = distance < minimum
        minimum[closest] = distance[closest]
        coordinate[closest] = distanceAlong + t[closest] * length
        distanceAlong += length
    stitchPhase = coordinate / step
    stitchId = np.floor(stitchPhase)
    variation = .79 + .21 * np.sin(stitchId * 1.617 + .8)
    dash = 1 - Smooth(.18, .37, np.abs((stitchPhase % 1) - .5))
    fibre = np.exp(-((minimum / width) ** 2)) * dash * variation * along
    seam = np.exp(-((minimum / (width * 2.8)) ** 2)) * along
    return fibre, seam


# Guide traces follow the placket and the rim of the left-arm repair as
# projected from the source pattern. Distances and thread spacing are metres.
PLACKET = [(-.024, 1.438), (-.023, 1.374), (-.024, 1.311), (-.027, 1.245),
           (-.023, 1.176), (-.020, 1.111), (-.016, 1.041), (-.008, .965)]
REPAIR = [(.494, 1.471), (.488, 1.433), (.485, 1.414), (.509, 1.408),
          (.559, 1.405), (.579, 1.405), (.587, 1.464)]


def Sewing(x, y, z, facing, uniform):
    selectPlacket = uniform & (np.abs(x) < .040) & (y > .955) & (y < 1.450) & (z > .048)
    selectRepair = uniform & (x > .472) & (x < .602) & (y > 1.388) & (z > .012)
    fibre, rim = [np.zeros(len(x), dtype='float32') for _ in range(2)]
    for select, guide, step, width, phase in (
        (selectPlacket, PLACKET, .0041, .00060, .000),
        (selectRepair, REPAIR, .0045, .00079, .0015),
    ):
        coverage = Smooth(.05, .64, facing[select])
        fibre[select], rim[select] = StitchLine(x[select], y[select], coverage, guide, step, width, phase)
    return fibre, rim


def PhotoColor(portrait, u, v):
    return np.column_stack([Periodic(portrait[:, :, k], u, v) for k in range(3)])


def FeaturedSkin(portrait, current, x, y, z, normalZ, face):
    selected = face & (np.abs(x) < .067) & (y > 1.597) & (y < 1.719) & (z > .064)
    a, b, c, f = x[selected], y[selected], z[selected], normalZ[selected]
    color = current[selected].copy()
    facing = Smooth(.10, .58, f) * Smooth(.069, .097, c)
    sx = np.where(a < 0, -.0328, .0331)
    profile = np.where(a < 0, .395, .596)
    eyeV = np.where(a < 0, .4845, .4892)
    _, _, upper, lower, eyeSpan, globe = Eye(a, b)
    opening = globe * facing
    eyeMask = (1 - Smooth(.0131, .0213, np.abs(a - sx))) * (1 - Smooth(.0049, .012, np.abs(b - 1.6934)))
    nose, noseRim = Nose(a, b, c)
    nostrilMask = (1 - Smooth(.014, .023, np.abs(a))) * (1 - Smooth(.0052, .0132, np.abs(b - 1.6479)))
    lipOff, lipSpan = Lips(a, b)
    lipMask = (1 - Smooth(.0235, .033, np.abs(a))) * (1 - Smooth(.007, .014, np.abs(b - 1.6207)))
    for active, u, v in (
        (.86 * eyeMask, profile + 3.00 * (a - sx), eyeV - 2.90 * (b - 1.6934)),
        (.88 * nostrilMask, .4914 + 3.10 * a, .630 - 2.96 * (b - 1.6477)),
        (.92 * lipMask, .4932 + 3.01 * a, .706 - 3.04 * (b - 1.6204)),
    ):
        sample = PhotoColor(portrait, u, v)
        sample = sample * np.array([.958, .985, 1.005]) + .012
        color += ((sample - color) * (active * facing)[:, None]).astype('float32')
    innerCorners = np.exp(-((np.abs(a) - .017) / .0024) ** 2) * Bell(b, 1.689, .0027)
    color *= (1 - .082 * nose - .028 * innerCorners)[:, None]
    current[selected] = color
    cavity = Bell(lipOff, 0, .00088) * lipSpan
    lipSurface = (1 - Smooth(.0041, .0075, np.abs(lipOff))) * lipSpan * facing
    wetRim = .093 * Bell(lower, .00022, .001) * eyeSpan * facing
    vertical = np.sin(a * 4730 + 1.18 * np.sin(a * 730) + lipOff * 160)
    skinRelief = (.035 * vertical * lipSurface + .038 * noseRim - .056 * nose
                  + .025 * Bell(upper, .0007, .0013) * eyeSpan - .032 * cavity) * facing
    roughening = .113 * nose - .19 * opening - wetRim - .079 * lipSurface + .040 * cavity
    relief, roughness = [np.zeros(len(x), dtype='float32') for _ in range(2)]
    relief[selected], roughness[selected] = skinRelief, roughening
    return relief, roughness




LAPEL_X = (.012, .094)
LAPEL_Y = (1.487, 1.561)
LAPEL_SIZE = 384


def LapelReference(data, color):
    points, uv = data['WORLD'], data['TEXCOORD_0']
    x, y, z = points.T
    px = (x - LAPEL_X[0]) / (LAPEL_X[1] - LAPEL_X[0]) * LAPEL_SIZE
    py = (LAPEL_Y[1] - y) / (LAPEL_Y[1] - LAPEL_Y[0]) * LAPEL_SIZE
    coords = np.column_stack((px, py))
    depth = np.full((LAPEL_SIZE, LAPEL_SIZE), -.2, dtype='float32')
    texture = np.zeros((LAPEL_SIZE, LAPEL_SIZE, 2), dtype='float32')
    for vertices in data['TRIS'][data['PART'][data['TRIS'][:, 0]] == 0]:
        a, b, c = coords[vertices]
        x0, y0 = np.maximum(0, np.floor(np.minimum(np.minimum(a, b), c)).astype(int))
        x1, y1 = np.minimum(LAPEL_SIZE, np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1)
        if x0 >= x1 or y0 >= y1:
            continue
        v, w = b - a, c - a
        det = v[0] * w[1] - v[1] * w[0]
        if abs(det) < 1e-5:
            continue
        dx = np.arange(x0, x1, dtype='float32')[None, :] - a[0]
        dy = np.arange(y0, y1, dtype='float32')[:, None] - a[1]
        f = (dx * w[1] - dy * w[0]) / det
        g = (v[0] * dy - v[1] * dx) / det
        h = 1 - f - g
        value = h * z[vertices[0]] + f * z[vertices[1]] + g * z[vertices[2]]
        local = depth[y0:y1, x0:x1]
        mask = (np.minimum(np.minimum(f, g), h) >= -2e-5) & (value > local)
        local[mask] = value[mask]
        texture[y0:y1, x0:x1][mask] = np.column_stack((h[mask], f[mask], g[mask])) @ uv[vertices]
    rgb = cv2.remap(color, texture * color.shape[0] - .5, None, cv2.INTER_LINEAR)
    return rgb.astype('float32') / 255, depth


def RepairLapel(reference, x, y, z):
    rgb, depth = reference
    u = (-x - .004 - LAPEL_X[0]) / (LAPEL_X[1] - LAPEL_X[0])
    v = (LAPEL_Y[1] - y + .002) / (LAPEL_Y[1] - LAPEL_Y[0])
    ix, iy = [np.int32(np.clip(p * LAPEL_SIZE, 0, LAPEL_SIZE - 1)) for p in (u, v)]
    near = ((u > 0) & (u < 1) & (v > 0) & (v < 1)) * Smooth(.021, .035, z)
    near *= 1 - Smooth(.010, .025, np.abs(z - depth[iy, ix]))
    mask = (Smooth(-.078, -.061, x) * (1 - Smooth(-.029, -.018, x))
            * Smooth(1.499, 1.509, y) * (1 - Smooth(1.535, 1.549, y)))
    return rgb[iy, ix], .93 * near * mask




def AddPocketAtlas(data, deformation, originalNormal, originalColor, originalSurface):
    # The tiny pocket insert uses a free rectangle in the existing atlas. Its
    # dye comes from the neighbouring pocket cloth, then it receives the same
    # world-scale twill and roughness treatment as the rest of the jacket.
    uv = deformation['uv'][-5:]
    px = uv * originalColor.shape[0]
    x0, y0 = np.floor(px.min(axis=0)).astype(int) - 8
    x1, y1 = np.ceil(px.max(axis=0)).astype(int) + 8
    source = originalColor[3264:3312, 171:215]
    dye = cv2.resize(source, (x1 - x0, y1 - y0), interpolation=cv2.INTER_CUBIC)
    shade = np.linspace(.87, .99, len(dye), dtype='float32')[:, None, None]
    originalColor[y0:y1, x0:x1] = np.uint8(np.rint(dye * shade))
    originalNormal[y0:y1, x0:x1] = [128, 128, 255]
    originalSurface[y0:y1, x0:x1] = [255, 212, 0]
    keys = ('TEXCOORD_0', 'WORLD', 'WORLD_NORMAL', 'PART', 'TRIS')
    inputs = {key: data[key] for key in keys}
    inputs['TEXCOORD_0'] = np.vstack([inputs['TEXCOORD_0'], uv])
    inputs['WORLD'] = np.vstack([inputs['WORLD'], deformation['points'][-5:]])
    inputs['WORLD_NORMAL'] = np.vstack([inputs['WORLD_NORMAL'], deformation['normals'][-5:]])
    inputs['PART'] = np.concatenate([inputs['PART'], np.zeros(5, dtype='uint8')])
    start = len(deformation['points']) - 5
    triangles = deformation['triangles'][-3:] - start + len(data['WORLD'])
    inputs['TRIS'] = np.vstack([inputs['TRIS'], triangles])
    return inputs




def Bake(job):
    work = Path(job['studioBase']).parent
    data = np.load(job['geometry'])
    originalNormal = ReadRgb(work / 'Original_0.png')
    originalColor = ReadRgb(work / 'Original_1.png')
    originalSurface = ReadRgb(work / 'Original_2.png')
    size = originalColor.shape[0]
    if size != 4096 or any(img.shape != originalColor.shape for img in (originalNormal, originalSurface)):
        raise ValueError('This bake expects the original three matching 4096-square atlases')
    sculpt = np.load(job['deformation'])
    inputs = AddPocketAtlas(data, sculpt, originalNormal, originalColor, originalSurface)
    surface, labels = Raster(inputs, size)
    print('Shunzi covered atlas texels', int((labels > 0).sum()), flush=True)
    originalMid = cv2.GaussianBlur(originalColor, (0, 0), 1.9)
    originalLow = cv2.GaussianBlur(originalColor, (0, 0), 8.7)
    clothPack = np.asarray(Image.open(job['cotton']).convert('RGBA'), dtype='float32') / 255
    skinPack = np.asarray(Image.open(job['pores']).convert('RGB'), dtype='float32') / 255
    weave = clothPack[:, :, 2] - .5
    grime = cv2.GaussianBlur(clothPack[:, :, 3] - .5, (0, 0), 2.8)
    pores = skinPack[:, :, 2] - .5
    cottonTile = ReadCottonTile(job['cottonSample'])
    portrait = ReadRgb(job['face']).astype('float32') / 255
    head = PortraitSignal(job['face'])
    lapel = LapelReference(data, originalColor)

    colorOut = originalColor.copy()
    materialOut = originalSurface.copy()
    normalOut = originalNormal.copy()
    relief = np.zeros((size, size), dtype='float32')
    normalGain = np.ones((size, size), dtype='float32')
    # Fixed row bands keep transient arrays small during a 4K bake.
    for y0 in range(0, size, 128):
        rows = slice(y0, y0 + 128)
        island = labels[rows]
        mask = island > 0
        x, y, z, nx, ny, nz = surface[rows][mask].T
        part = island[mask] - 1
        c = originalColor[rows][mask].astype('float32') / 255
        mid = originalMid[rows][mask].astype('float32') / 255
        low = originalLow[rows][mask].astype('float32') / 255
        r, g, b = c.T
        luma = .2126 * r + .7152 * g + .0722 * b
        feet = (part == 4) | (part == 6)
        wrapped = Smooth(.074, .105, y) * feet
        straw = feet * (1 - wrapped) * Smooth(.044, .115, g - b) * (1 - Smooth(.043, .096, r - g))
        fabric = np.maximum(np.isin(part, (0, 2)), wrapped)
        skin = (1 - fabric) * (1 - straw)
        face = (part == 1)
        uniform = part == 0
        cap = part == 2
        weaveValue = SurfaceSample(weave, x, y, z, nx, ny, nz, .137)
        cottonDye = ClothThread(cottonTile, x, y, z, nx, ny, nz, part)
        thread, stitchRim = Sewing(x, y, z, nz, uniform)
        soil = SurfaceSample(grime, x, y, z, nx, ny, nz, .408)
        pore = SurfaceSample(pores, x, y, z, nx, ny, nz, .021)
        freckles = FacialDetail(head, x, y, z, nz) * face
        lip = face * Smooth(.083, .111, z) * Bell(x, 0, .025) * Bell(y, 1.620, .008)
        eyelids = face * Smooth(.044, .101, z) * Bell(np.abs(x), .033, .015) * Bell(y, 1.692, .0065)
        cheek = face * Smooth(.046, .098, z) * Bell(np.abs(x), .052, .018) * Bell(y, 1.665, .017)
        sunSkin = face * Smooth(.004, .086, z) * Smooth(1.594, 1.645, y) * (1 - Smooth(1.716, 1.742, y))
        letter = uniform * Smooth(.074, .120, z) * Smooth(1.396, 1.415, y) * (1 - Smooth(1.465, 1.485, y))
        letter = letter * Smooth(.058, .085, np.abs(x)) * (1 - Smooth(.115, .147, np.abs(x))) * Smooth(.56, .69, luma)

        grain = cottonDye * .76 + weaveValue * .24
        cloth = c + .34 * (mid - c) + .63 * (low - mid)
        broad = uniform * (1 - Smooth(.070, .22, np.abs(luma - .402)))
        cloth += ((np.array([.352, .368, .389]) - cloth) * (.14 * broad)[:, None])
        cloth *= (.958 + .215 * grain + .13 * soil - .05 * letter)[:, None]
        cloth += (uniform + .35 * cap + wrapped)[:, None] * np.array([-.005, .000, .010], dtype='float32')
        cloth -= (.020 * wrapped)[:, None]
        painted, repair = RepairLapel(lapel, x, y, z)
        repair *= uniform
        painted = painted * (.968 + .09 * weaveValue)[:, None] + np.array([-.005, .000, .010])
        cloth += (painted - cloth) * repair[:, None]
        cloth += (.071 * thread - .015 * stitchRim)[:, None] * np.array([1.06, .98, .84])
        skinColor = c + .11 * (mid - c)
        skinColor *= (.979 + .066 * pore - .041 * lip - .045 * (feet | (part == 3) | (part == 5)))[:, None]
        skinColor += (1.35 * freckles + .012 * cheek - .0095 * eyelids)[:, None] * np.array([1.04, .98, .92], dtype='float32')
        skinColor += sunSkin[:, None] * np.array([-.006, -.008, -.011], dtype='float32')
        extraRelief, extraRoughness = FeaturedSkin(portrait, skinColor, x, y, z, nz, face)
        rope = c * (.923 + .16 * weaveValue + .13 * soil)[:, None]
        balanced = cloth * fabric[:, None] + skinColor * skin[:, None] + rope * straw[:, None]

        nose = face * Bell(x, 0, .018) * Bell(y, 1.673, .033)
        clothRough = .84 + .27 * soil - .129 * grain + .035 * letter + .027 * thread
        skinRough = .718 + .086 * pore - .082 * nose - .048 * lip + .039 * (feet | (part == 3) | (part == 5)) + extraRoughness
        finalRough = clothRough * fabric + skinRough * skin + .91 * straw
        result = originalSurface[rows][mask].copy()
        result[:, 1] = np.uint8(np.rint(np.clip(finalRough, .40, .96) * 255))
        materialOut[rows][mask] = result
        colorOut[rows][mask] = np.uint8(np.rint(np.clip(balanced, 0, 1) * 255))
        relief[rows][mask] = (1.38 * grain + .24 * thread - .048 * stitchRim) * fabric + .50 * pore * skin + .63 * weaveValue * straw + .56 * freckles + extraRelief
        normalGain[rows][mask] = .62 * fabric + .88 * skin + .94 * straw - .24 * repair

    del surface, originalMid, originalLow
    sizeMask = labels > 0
    distance, nearest = cv2.distanceTransformWithLabels(
        np.uint8(~sizeMask), cv2.DIST_L2, cv2.DIST_MASK_5, labelType=cv2.DIST_LABEL_PIXEL)
    padding = (~sizeMask) & (distance < 6.25)
    source = np.flatnonzero(sizeMask)
    seeds = nearest[padding] - 1
    if len(source) != int(nearest.max()) or not np.array_equal(nearest[sizeMask], np.arange(1, len(source) + 1)):
        raise ValueError('Atlas texel labels do not match the padding order')
    padTarget = source[seeds]
    relief[padding] = relief.ravel()[padTarget]
    dV, dU = np.gradient(relief)
    for y0 in range(0, size, 128):
        rows = slice(y0, y0 + 128)
        select = sizeMask[rows]
        block = originalNormal[rows][select].astype('float32') / 127.5 - 1
        block[:, :2] *= normalGain[rows][select, None]
        block[:, 0] -= dU[rows][select]
        block[:, 1] += dV[rows][select]
        block[:, :2] = np.clip(block[:, :2], -.91, .91)
        block[:, 2] = np.sqrt(np.maximum(.035, 1 - (block[:, :2] ** 2).sum(axis=1)))
        block /= np.linalg.norm(block, axis=1)[:, None]
        normalOut[rows][select] = np.uint8(np.rint(np.clip(block * .5 + .5, 0, 1) * 255))
    for image in (colorOut, normalOut, materialOut):
        image[padding] = image.reshape(-1, 3)[padTarget]
    outputs = [normalOut, colorOut, materialOut]
    for index, image in enumerate(outputs):
        filename = work.parent / f'Atlas_{index}.png'
        Image.fromarray(image).save(filename, compress_level=3)
        print('Shunzi atlas', filename.name, filename.stat().st_size, flush=True)


if __name__ == '__main__':
    Bake(json.loads(Path(sys.argv[1]).read_text(encoding='utf-8-sig')))
