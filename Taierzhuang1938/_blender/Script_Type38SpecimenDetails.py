"""Refine photographed exterior shapes and finishes of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture, StoreTexture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN, FRONT_BAND, GUARD, HANDLE, HEEL, MIDDLE_BAND, SIDE_BLOCK, SIGHT, RestoreAnisotropy
from Script_Type38SeatFit import PLATE, STOCK, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import COLLAR, COVER, DISK, CheckDiskClearance, Track, Transform


FORE_STEEL = 'Exterior_LongRound44'
SATIN_ROUGHNESS = {
    COVER[0]: 105, COVER[1]: 105, SIDE_BLOCK: 91, COLLAR: 128,
    HANDLE: 121, GUARD: 98, HEEL: 102, FRONT_BAND: 113, MIDDLE_BAND: 113,
    SIGHT: 119, PLATE: 115, FORE_STEEL: 113,
}


def RefineContours(doc, views):
    guard = Track(doc, views, GUARD)
    points = guard[1][0]
    top = points[:, 1].max()
    height = np.ptp(points[:, 1])
    center = (points[:, 2].min() + points[:, 2].max()) * .5
    half = np.ptp(points[:, 2]) * .5

    def GuardBow(vertices):
        result = vertices.copy()
        depth = (top - vertices[:, 1]) / height
        along = (vertices[:, 2] - center) / half
        bow = Ramp(.28, .64, depth) * (1 - Ramp(.81, .98, depth))
        result[:, 2] = center + (vertices[:, 2] - center) * (1 + .026 * bow)
        result[:, 1] += height * bow * (.021 * along**2 - .008)
        shoulder = Ramp(.04, .20, depth) * (1 - Ramp(.34, .61, depth)) * Ramp(.48, .88, -along)
        result[:, 2] -= .030 * half * shoulder
        result[:, 0] *= 1 + .055 * shoulder
        return result

    def WoodShoulders(vertices):
        result = vertices.copy()
        side, up, length = vertices.T
        exterior = Ramp(.010, .016, np.abs(side))
        across = (up - .0266) / .0093
        grooveWall = exterior * (1 - Ramp(.22, 1.02, np.abs(across)))
        # Ease each short return into the long side of the carved recess.
        lead = np.exp(-((length + .448) / .0090)**2)
        trail = np.exp(-((length + .258) / .0090)**2)
        result[:, 2] += .00155 * grooveWall * (trail - lead)
        cheek = Ramp(.040, .107, length) * (1 - Ramp(.211, .242, length))
        shoulder = Ramp(-.009, .003, up) * (1 - Ramp(.007, .017, up))
        result[:, 0] *= 1 - .033 * cheek * shoulder * exterior
        return result

    def RaisedPlate(vertices):
        result = vertices.copy()
        side, up, length = vertices.T
        outward = Ramp(.012, .018, -side)
        longFace = Ramp(-.130, -.116, length) * (1 - Ramp(-.075, -.067, length))
        turn = Ramp(.019, .031, up) * (1 - Ramp(.043, .052, up))
        result[:, 0] -= .00049 * outward * longFace * turn
        result[:, 1] += .00058 * outward * longFace * Ramp(.030, .044, up)
        return result

    counts = {}
    for part, warp in ((GUARD, GuardBow), (STOCK, WoodShoulders), (SIDE_BLOCK, RaisedPlate)):
        entry = Track(doc, views, part)
        source = entry[1][0].astype('d')
        faces = entry[0][3]
        _, weld = np.unique(source, axis=0, return_inverse=True)
        weight = np.ones(weld.max() + 1)

        def Area(points):
            rows = points[faces]
            return np.cross(rows[:, 1] - rows[:, 0], rows[:, 2] - rows[:, 0])

        change = warp(source) - source
        before = Area(source.astype('f'))
        valid = np.linalg.norm(before, axis=1) > 1e-11
        for attempt in range(24):
            after = Area((source + change * weight[weld, None]).astype('f'))
            folded = valid & (np.sum(before * after, axis=1) <= 0)
            if not folded.any():
                break
            affected = np.unique(weld[faces[folded]])
            if attempt < 6:
                weight[affected] *= .22
            else:
                weight[affected] = 0
        else:
            raise ValueError(f'{part} has a flipped exterior face')
        moved = Transform(doc, views, entry, lambda sample: sample + (warp(sample) - sample) * weight[weld, None])
        counts[part] = int(np.count_nonzero(np.linalg.norm(moved - entry[1][0], axis=1) > .000005))
    return counts


def Raster(doc, views, primitive, size, indices):
    grid = tuple(round(axis * min(1, 1200 / max(size))) for axis in size)
    field, padded, _ = SurfaceAtlas(doc, views, primitive, grid, padding=4, indexSpan=indices)
    return field, padded.astype('f')


def Resize(layer, image):
    return cv2.resize(layer.astype('f'), image.shape[:2][::-1], interpolation=cv2.INTER_LINEAR)


def SmoothColor(pixels, coverage, sigma):
    base = pixels[:, :, :3].astype('f')
    neighborhood = cv2.GaussianBlur(base * coverage[..., None], (0, 0), sigma)
    density = cv2.GaussianBlur(coverage, (0, 0), sigma)
    return neighborhood / np.maximum(density[..., None], .01)


def BlendImage(doc, views, index, original, pixels):
    RestoreAnisotropy(doc, index, original, pixels)
    if np.array_equal(original, pixels):
        return []
    StoreTexture(doc, views, index, pixels)
    return [index]


def RefineMicroNormal(doc, views, material, strength, amount):
    info = material.get('normalTexture')
    if info is None:
        return []
    index, normal = Texture(doc, views, info)
    prior = normal.copy()
    local = Resize(strength, normal)
    used = local > .008
    values = normal[used, :3].astype('f') / 127.5 - 1
    values[:, :2] *= 1 - amount * local[used, None]
    normal[used, :3] = np.rint((Unit(values) + 1) * 127.5)
    return BlendImage(doc, views, index, prior, normal)


def WoodFinish(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    pbr = material['pbrMetallicRoughness']
    colorIndex, color = Texture(doc, views, pbr['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    varnishInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, varnishInfo)
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, normalSide, _, _, bend = np.moveaxis(field, -1, 0)

    along = length
    cross = up + .17 * side
    flow = GrainNoise(along * 56 + 3, cross * 485 + 4, 2751)
    tone = GrainNoise(along * 12, cross * 126, 1567)
    flank = Ramp(.19, .79, np.abs(normalSide))
    fore = Ramp(-.872, -.785, length) * (1 - Ramp(-.66, -.603, length))
    fore *= .55 + .45 * np.exp(-((up - .015) / .015)**2)
    grip = Ramp(-.505, -.444, length) * (1 - Ramp(-.275, -.220, length))
    grip *= .72 * Ramp(-.003, .013, up)
    grip *= Ramp(-.438, -.369, length)
    wrist = Ramp(-.185, -.083, length) * (1 - Ramp(.033, .083, length))
    cheek = Ramp(.074, .135, length) * (1 - Ramp(.209, .242, length))
    cheek *= .93 * np.exp(-((up + .032 + .11 * (length - .14)) / .028)**2)
    handled = np.maximum.reduce((fore, grip, .76 * wrist, cheek)) * (.51 + .49 * flank)
    handled *= 1 - .93 * (1 - Ramp(.56, 1.07, GrooveProfile(up, length))) * flank
    handled *= 1 - .82 * Ramp(-.085, -.061, length) * (1 - Ramp(-.026, .002, length)) * Ramp(.013, .024, up)
    # Contact, open pores and the spliced edge keep their satin finish.
    if part == STOCK:
        join = up + .0465 + .050 * (length - .16)
        handled *= 1 - .94 * Ramp(.087, .120, length) * np.exp(-(join / .0024)**2)
    else:
        handled = (.37 + .43 * flank) * (1 - .44 * Ramp(.080, .43, bend))
    handled *= coverage * (.74 + .26 * flow)

    ao = orm[:, :, 0].astype('f')
    timber = (1 - Ramp(25, 101, orm[:, :, 2].astype('f'))) * (orm[:, :, 1] > 0)
    polished = np.minimum(1, 1.27 * Resize(handled, orm)) * timber * Ramp(141, 234, ao)
    openWood = Resize(timber * Ramp(130, 232, ao), color)
    colorPad = Resize(coverage, color)
    glow = Resize(polished, color)
    coarse = SmoothColor(color, colorPad, 2.7)
    base = color[:, :, :3].astype('f')
    amber = base + .55 * glow[..., None] * (coarse - base)
    hue = [11.5, 27.0, 14.0] if part == STOCK else [2.0, 7.0, 4.8]
    stain = Resize((tone - .5) * coverage, color)
    amber += (glow[..., None] * hue + stain[..., None] * [13, 8, 4]) * openWood[..., None]
    if part == STOCK:
        foreMounts = np.exp(-((length + .889) / .020)**2) + np.exp(-((length + .613) / .022)**2)
        mellow = Resize(.082 * np.minimum(1, foreMounts) * coverage, color) * openWood
        amber *= 1 - mellow[..., None] * [1, 1.12, 1.18]
    finished = color.copy()
    finished[:, :, :3] = np.rint(np.clip(amber, 0, 255))

    pbrMap = orm.copy()
    rough = orm[:, :, 1].astype('f')
    pbrMap[:, :, 1] = np.rint(rough - polished * np.maximum(0, rough - 89) * .50)
    lacquer = film.copy()
    spot = Resize(polished, film)
    filmAmount = film[:, :, 0].astype('f')
    filmRoughness = film[:, :, 1].astype('f')
    lacquer[:, :, 0] = np.rint(filmAmount + spot * np.maximum(0, 246 - filmAmount) * .72)
    lacquer[:, :, 1] = np.rint(filmRoughness - spot * np.maximum(0, filmRoughness - 34) * .79)
    images = BlendImage(doc, views, colorIndex, color, finished)
    images += BlendImage(doc, views, ormIndex, orm, pbrMap)
    images += BlendImage(doc, views, filmIndex, film, lacquer)
    images += RefineMicroNormal(doc, views, material, polished, .68)
    return images


def SteelFinish(doc, views, part, floor):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], indices)
    side, up, length, ns, nu, nz, bend = np.moveaxis(field, -1, 0)
    edge = Ramp(.065, .33, bend)
    polished = .60 + .22 * np.abs(ns) + .18 * np.abs(nu)
    cross = up + .45 * side
    patina = GrainNoise(length * 74 + 1, cross * 354 + 2, 691)
    speckle = GrainNoise(length * 1170 - 7, cross * 1560 + 3, 2870)
    if part in COVER:
        polished *= .58 + .42 * Ramp(.041, .054, up)
    elif part == SIDE_BLOCK:
        polished = Ramp(.25, .88, -ns) * Ramp(.014, .037, up)
        polished *= .88 + .12 * Ramp(-.129, -.073, length)
    elif part == HEEL:
        polished = .37 + .57 * Ramp(.18, .81, np.abs(ns) + .43 * np.abs(nz))
        screw = 1 - Ramp(.0038, .0065, np.hypot(side + .00035, up + .096))
        polished *= 1 - .86 * screw
    elif part == GUARD:
        polished = .27 + .66 * Ramp(.25, .85, np.abs(ns))
    elif part == HANDLE:
        polished *= .31
    elif part == COLLAR:
        polished *= .48 + .35 * np.abs(nu)
    elif part == SIGHT:
        polished *= 1 - Ramp(.55, .92, np.abs(nu))
    elif part == PLATE:
        polished *= .67 * Ramp(.30, .91, np.abs(nu))
    elif part == FORE_STEEL:
        polished *= .66
    polished *= (1 - .64 * edge) * coverage
    oxide = Ramp(.58, .87, .54 * patina + .46 * speckle)
    oxide *= (.28 + .72 * edge) * coverage
    ao, rough, metallic = (orm[..., channel].astype('f') for channel in range(3))
    openSteel = Ramp(153, 236, ao) * Ramp(136, 220, metallic) * (rough > 0)
    sheen = Resize(polished, orm) * openSteel
    marks = Resize(oxide, orm) * openSteel
    finishedOrm = orm.copy()
    roughFinish = rough + sheen * (floor - rough) * .62 + 15 * marks
    finishedColor = color.copy()
    pad = Resize(coverage, color)
    sheenColor = Resize(sheen, color)
    coarse = SmoothColor(color, pad, 1.75)
    rgb = color[:, :, :3].astype('f')
    lift = [23, 24, 23] if part == HEEL else [4, 6, 7]
    rgb += sheenColor[..., None] * (.27 * (coarse - rgb) + lift)
    rgb -= Resize(marks, color)[..., None] * [7, 8, 9]
    if part in (GUARD, SIDE_BLOCK):
        flat = (1 - .78 * Resize(edge, color)) * sheenColor
        rgb *= 1 - .155 * flat[..., None]
    if part == GUARD:
        points = Track(doc, views, GUARD)[1][0]
        span = np.ptp(points[:, 2])
        along = (length - points[:, 2].min()) / span - .112
        height = (up - points[:, 1].max() + .166 * np.ptp(points[:, 1])) / span
        radius = np.hypot(along, height)
        sideFace = Ramp(.48, .91, -ns) * coverage
        head = (1 - Ramp(.021, .033, radius)) * sideFace
        ring = np.exp(-((radius - .033) / .007)**2) * sideFace
        slot = head * (1 - Ramp(.0045, .0093, np.abs(.58 * along - .81 * height)))
        accent = Resize(41 * head - 37 * slot - 17 * ring, color)
        rgb += accent[..., None] * [1, .98, .93]
        roughFinish += Resize(-14 * head + 40 * slot + 13 * ring, orm)
    finishedOrm[:, :, 1] = np.rint(np.clip(roughFinish, 0, 255))
    finishedColor[:, :, :3] = np.rint(np.clip(rgb, 0, 255))
    images = BlendImage(doc, views, colorIndex, color, finishedColor)
    images += BlendImage(doc, views, ormIndex, orm, finishedOrm)
    images += RefineMicroNormal(doc, views, material, sheen, .42)
    return images


def FinishSpecimenDetails(doc, views):
    contours = RefineContours(doc, views)
    images = WoodFinish(doc, views, STOCK) + WoodFinish(doc, views, CROWN)
    for part, floor in SATIN_ROUGHNESS.items():
        images += SteelFinish(doc, views, part, floor)
    disk, (points, _, _) = Track(doc, views, DISK)
    clearance = CheckDiskClearance(doc, views, points, disk[3])
    doc['asset']['extras']['version'] = 'Type38_SpecimenDetails35'
    result = {'contours': contours, 'images': sorted(set(images)), 'diskClearanceSamples': clearance}
    print('Specimen details', result, flush=True)
    return result


def TemperSteel(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, ns, nu, _, bend = np.moveaxis(field, -1, 0)
    flat = 1 - Ramp(.065, .30, bend)
    if part == SIDE_BLOCK:
        panel = flat * Ramp(.57, .92, -ns)
        target, floor, textureAmount = [58, 57, 54], 85, .84
    elif part == GUARD:
        panel = flat * Ramp(.67, .94, np.abs(ns))
        points = Track(doc, views, GUARD)[1][0]
        span = np.ptp(points[:, 2])
        fastener = np.hypot((length - points[:, 2].min()) / span - .112,
                            (up - points[:, 1].max() + .166 * np.ptp(points[:, 1])) / span)
        panel *= Ramp(.034, .066, fastener)
        target, floor, textureAmount = [56, 56, 53], 105, .79
    else:
        panel = flat * Ramp(.27, .83, np.abs(ns) + .34 * np.abs(nu))
        panel *= .53 * (1 - Ramp(-.083, -.071, length))
        target, floor, textureAmount = [79, 77, 73], 108, .68

    steel = Ramp(157, 225, orm[:, :, 2].astype('f')) * (orm[:, :, 1] > 0)
    clear = Ramp(135, 241, orm[:, :, 0].astype('f'))
    strength = Resize(panel * coverage, orm) * steel * (.36 + .64 * clear)
    tone = np.asarray(target, dtype='f')
    oxide = GrainNoise(length * 57 + 3, (up + .23 * side) * 260, 457)
    shape = Resize(strength, color)
    luma = Resize((oxide - .5) * 8, color)
    rgb = color[:, :, :3].astype('f')
    revised = color.copy()
    revised[:, :, :3] = np.rint(np.clip(rgb + .80 * shape[..., None] * (tone + luma[..., None] - rgb), 0, 255))
    finish = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    finish[:, :, 1] = np.rint(roughness + strength * (floor - roughness) * .71)
    images = BlendImage(doc, views, colorIndex, color, revised)
    images += BlendImage(doc, views, ormIndex, orm, finish)
    images += RefineMicroNormal(doc, views, material, strength, textureAmount)
    return images


def CalibrateWoodTone(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    _, up, length, ns, _, _, _ = np.moveaxis(field, -1, 0)
    facing = coverage * (.50 + .50 * Ramp(.23, .79, np.abs(ns)))
    if part == STOCK:
        fore = Ramp(-.908, -.857, length) * (1 - Ramp(-.655, -.594, length))
        groove = Ramp(-.463, -.430, length) * (1 - Ramp(-.265, -.225, length))
        wrist = Ramp(-.208, -.147, length) * (1 - Ramp(.035, .074, length))
        cheek = Ramp(.083, .128, length) * (1 - Ramp(.234, .255, length))
        recess = groove * (1 - Ramp(.52, 1.08, GrooveProfile(up, length))) * Ramp(.28, .85, -ns)
        # Balance the open wood to the red-brown midtones between flash
        # highlights in the fore, recess, grip and butt photographs.
        falloff = np.stack((
            .164 * fore + .070 * groove + .079 * wrist + .105 * cheek + .036 * recess,
            .053 + .306 * fore + .186 * groove + .246 * wrist + .220 * cheek,
            .091 + .420 * fore + .280 * groove + .340 * wrist + .333 * cheek,
        ), axis=-1)
    else:
        ends = np.maximum(1 - Ramp(-.618, -.599, length), Ramp(-.387, -.365, length))
        falloff = np.stack((.025 + .020 * ends, .147 + .010 * ends, .371 + .035 * ends), axis=-1)
    wood = 1 - Ramp(28, 95, orm[:, :, 2].astype('f'))
    grade = Resize(falloff * facing[..., None], color) * Resize(wood, color)[..., None]
    tinted = color.copy()
    tinted[:, :, :3] = np.rint(color[:, :, :3] * (1 - grade))
    return BlendImage(doc, views, colorIndex, color, tinted)


def FinishSpecimenContrast(doc, views):
    images = CalibrateWoodTone(doc, views, STOCK) + CalibrateWoodTone(doc, views, CROWN)
    for part in (*COVER, SIDE_BLOCK, GUARD):
        images += TemperSteel(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_SpecimenContrast36'
    result = {'images': sorted(set(images))}
    print('Specimen contrast', result, flush=True)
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
    base = doc['asset']['extras']['version']
    if base == 'Type38_PhotoFinish34':
        manifest['specimenDetails'] = FinishSpecimenDetails(doc, views)
    else:
        assert base == 'Type38_SpecimenDetails35'
        manifest['specimenContrast'] = FinishSpecimenContrast(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
