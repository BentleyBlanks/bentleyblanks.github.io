"""Calibrate visible wood and steel across the Type38 prop under shared lighting."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN, MIDDLE_BAND, SIDE_BLOCK
from Script_Type38RearSurface import RearFacetHeight
from Script_Type38SeatFit import STOCK, Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import COVER, DISK, Track


LOWER_COVER = 'T38_430B_ContinuousLowerFacing_VisualOnly'


def MatchWood(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, coat)
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    flank = coverage * Ramp(.30, .82, np.abs(nx))
    right = Ramp(.38, .85, nx)
    left = Ramp(.38, .85, -nx)
    timber = 1 - Ramp(24, 94, orm[:, :, 2].astype('f'))
    ambient = Ramp(133, 236, orm[:, :, 0].astype('f'))
    pigment = GrainNoise(25 * length + 1.7, 304 * (up + .27 * side), 7803)
    grains = .80 + .40 * pigment

    if part == STOCK:
        fore = Ramp(-.895, -.853, length) * (1 - Ramp(-.675, -.615, length))
        groove = Ramp(-.486, -.440, length) * (1 - Ramp(-.268, -.225, length))
        wrist = Ramp(-.190, -.120, length) * (1 - Ramp(.032, .096, length))
        outline = GrooveProfile(up, length)
        outside = Ramp(.77, 1.18, outline)
        windows = flank * (fore + groove * outside + wrist)
        amber = flank * (.030 * fore + (.102 * right + .022 * left) * groove * outside + .024 * wrist)
        mellow = flank * (.024 * fore + .044 * groove * right * outside + .057 * wrist)
        texture = flank * (.34 * wrist + .28 * right * groove * outside)
        lacquer = flank * (.23 * wrist + .13 * right * groove * outside)
        corner = np.exp(-((outline - 1.09) / .32)**2) * np.maximum(
            1 - Ramp(-.453, -.425, length), Ramp(-.294, -.265, length))
        polished = .31 * corner * groove * flank
    else:
        crown = coverage * Ramp(.18, .77, np.maximum(0, ny) + .36 * abs(nx))
        along = Ramp(-.607, -.572, length) * (1 - Ramp(-.405, -.371, length))
        windows = crown * along
        amber = .022 * crown * along
        mellow = .020 * crown * along
        texture = .14 * crown * along
        lacquer = .11 * crown * along
        polished = np.zeros_like(lacquer)

    rgb = color[:, :, :3].astype('f')
    amount = Resize(timber * ambient, color)
    delta = cv2.GaussianBlur(rgb, (0, 0), 1.12) - cv2.GaussianBlur(rgb, (0, 0), 12.7)
    revised = rgb - Resize(texture, color)[..., None] * amount[..., None] * delta
    shade = Resize(mellow * grains, color) * amount
    revised *= 1 - shade[..., None]
    revised[:, :, 1] += Resize(amber * grains, color) * amount * rgb[:, :, 0]
    revised[:, :, 2] *= 1 - .087 * amount * Resize(windows, color)
    colored = color.copy()
    colored[:, :, :3] = np.rint(np.clip(revised, 0, 255))

    varnish = film.copy()
    reduced = Resize(lacquer * grains, film) * Resize(timber * ambient, film)
    glint = Resize(polished, film) * Resize(timber * ambient, film)
    varnish[:, :, 0] = np.rint(film[:, :, 0] * (1 - .53 * reduced))
    varnish[:, :, 1] = np.rint(np.clip(film[:, :, 1].astype('f') + 20 * reduced - 18 * glint, 0, 255))
    return BlendImage(doc, views, colorIndex, color, colored) + BlendImage(doc, views, filmIndex, film, varnish)


def MatchCoverSteel(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, bend = np.moveaxis(field, -1, 0)
    air = Ramp(151, 232, orm[:, :, 0].astype('f'))
    alloy = Ramp(160, 222, orm[:, :, 2].astype('f'))
    patina = GrainNoise(91 * length + 1.3, 354 * (up + .24*side), 5413)
    flecks = GrainNoise(783 * length, 941 * (up + .18*side), 1609)
    plane = coverage * Ramp(.33, .84, abs(nx)) * (1 - Ramp(.27, .80, abs(nz)))
    ends = Ramp(-.240, -.224, length) * (1 - Ramp(-.070, -.062, length))
    if part == SIDE_BLOCK:
        inside = Ramp(-.129, -.121, length) * (1 - Ramp(-.082, -.074, length))
        plane *= inside * Ramp(.033, .037, up) * (1 - Ramp(.044, .049, up))
        tone = np.array([58, 60, 56], dtype='f')
        rough = 88 + 8 * (flecks - .5)
        gain = .42
        grain = 8 * (patina-.5) + 6 * (flecks-.5)
    elif part == LOWER_COVER:
        stripe = Ramp(.031, .036, up) * (1 - Ramp(.0417, .0434, up))
        plane *= stripe * Ramp(-.218, -.196, length) * (1 - Ramp(-.091, -.075, length))
        tone = np.array([74, 77, 75], dtype='f')
        rough = 131 + 14 * (flecks - .5)
        gain = .69
        grain = 11 * (patina-.5) + 9 * (flecks-.5)
    else:
        rolled = np.exp(-((ny-.52)/.32)**2)
        plane *= ends * (.36 + .64 * rolled) * (1 - .47 * Ramp(.16, .47, bend))
        tone = np.array([87, 89, 87], dtype='f')
        rough = 124 + 18 * (flecks - .5) - 18 * rolled
        gain = .49
        grain = 18 * (patina-.5) + 9 * (flecks-.5)
    strength = Resize(plane, orm) * air * alloy
    cast = tone + Resize(grain, color)[..., None]
    rgb = color[:, :, :3].astype('f')
    shaded = color.copy()
    shaded[:, :, :3] = np.rint(np.clip(rgb + gain * Resize(strength, color)[..., None] * (cast-rgb), 0, 255))
    forward = orm[:, :, 1].astype('f')
    mapped = orm.copy()
    mapped[:, :, 1] = np.rint(forward + .48 * strength * (Resize(rough, orm) - forward))
    return (BlendImage(doc, views, colorIndex, color, shaded)
            + BlendImage(doc, views, ormIndex, orm, mapped)
            + RefineMicroNormal(doc, views, material, (.67 if part == LOWER_COVER else .48) * strength, 1.))


def FairBandWall(doc, views):
    source, (points, normals, tangents) = Track(doc, views, MIDDLE_BAND)
    minimum, maximum = points.min(axis=0), points.max(axis=0)
    width, height, span = maximum - minimum
    center = .5 * (minimum + maximum)
    x, y, z = points.T
    along = (z - minimum[2]) / span
    wall = Ramp(.19, .35, along) * (1 - Ramp(.68, .83, along))
    flank = Ramp(.34, .84, abs(normals[:, 0])) * (1 - Ramp(.10, .29, abs(normals[:, 2])))
    crossSection = Unit(np.column_stack(((x-center[0]) / width**2,
                                        (y-center[1]) / height**2)))
    weight = .63 * wall * flank * Ramp(-.015, -.002, y)
    active = weight > .001
    normal = normals.copy()
    radial = Unit(normals[active, :2])
    radial = Unit(radial + weight[active, None] * (crossSection[active] - radial))
    normal[active, :2] = radial * np.sqrt(1 - normals[active, 2:3]**2)
    tangent = tangents.copy()
    direction = tangent[active, :3]
    tangent[active, :3] = Unit(direction - (direction * normal[active]).sum(1, keepdims=True)*normal[active])
    Store(doc, views, source, (points, normal, tangent))
    return int(active.sum())


def MatchRearGlints(doc, views):
    primitive, material, span = Surface(doc, DISK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], span)
    side, up, length, _, _, nz, _ = np.moveaxis(field, -1, 0)
    source, (points, _, _) = Track(doc, views, DISK)
    uv = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)[source[2]]
    center = points[np.argmin(np.sum((uv - [.408, .48])**2, axis=1))]
    d = (side-center[0], up-center[1])
    radius = np.hypot(*d) / (.5 * np.ptp(points[:, 1]))
    angle = np.arctan2(d[1], d[0])
    age = GrainNoise(630*side, 667*up, 5179)
    facet = RearFacetHeight(radius, angle, age)
    polished = Ramp(.17,.66,facet) * coverage * Ramp(.40,.86,nz) * Ramp(-.0540,-.0518,length)
    polished *= .52 + .48 * GrainNoise(119 * side, 215 * up, 2617)
    rgb = color[:, :, :3].astype('f')
    revised = color.copy()
    revised[:, :, :3] = np.rint(np.clip(rgb + Resize(polished,color)[...,None]*[13,14,15],0,255))
    mapped = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    metal = orm[:, :, 2].astype('f')
    shine = Resize(polished, orm)
    mapped[:, :, 1] = np.rint(roughness - .43 * shine * np.maximum(0,roughness-72))
    mapped[:, :, 2] = np.rint(metal + .29 * shine * (248 - metal))
    return BlendImage(doc, views, colorIndex, color, revised) + BlendImage(doc, views, ormIndex, orm, mapped)


def FinishMaterialMatch(doc, views):
    images = MatchRearGlints(doc, views)
    for part in (STOCK, CROWN):
        images += MatchWood(doc, views, part)
    for part in (*COVER, SIDE_BLOCK, LOWER_COVER):
        images += MatchCoverSteel(doc, views, part)
    normals = FairBandWall(doc, views)
    doc['asset']['extras']['version'] = 'Type38_MaterialMatch42'
    result = {'bandNormals': normals, 'images': sorted(set(images))}
    print('Material match', result, flush=True)
    return result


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
    assert doc['asset']['extras']['version'] == 'Type38_RearSurface41'
    manifest['materialMatch'] = FinishMaterialMatch(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
