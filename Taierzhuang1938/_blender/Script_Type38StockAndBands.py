"""Grade the exposed wood stain and the worn steel bands of the Type 38 game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN, FRONT_BAND, MIDDLE_BAND
from Script_Type38ReferenceFit import HeelInset
from Script_Type38SeatFit import STOCK, Store, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, RefineMicroNormal, Resize, SmoothColor
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def GradeStock(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coatIndex, coat = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    dents, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    intact = coverage * (1 - .76 * np.maximum(dents, chips))
    flank = Ramp(.16, .76, abs(nx))
    fore = Band(-.94, -.88, -.68, -.62, length) * flank
    bandFront = Band(-.73, -.68, -.615, -.596, length) * Ramp(.21, .77, -nx)
    bandRear = Band(-.622, -.603, -.55, -.50, length) * Ramp(.21, .77, nx)
    worn = coverage * (bandFront + bandRear) * (1 - Ramp(.68, .96, abs(ny)))
    heel = Band(.041, .094, .222, .248, length)
    left = heel * Ramp(.20, .75, -nx)
    upperCheek = left * Ramp(-.041, -.019, up)
    lowerCheek = left * (1 - Ramp(-.043, -.017, up))
    right = heel * Ramp(.20, .75, nx)
    top = heel * Ramp(.42, .87, ny)
    finish = Ramp(126, 219, orm[:, :, 0].astype('f')) * (1 - Ramp(22, 84, orm[:, :, 2].astype('f')))
    # The left cheek has a warmer upper field. The forewood and opposite
    # flank are darker under the same flash, with the grain visible through it.
    tint = (fore[..., None] * [-.24, -.27, -.19] + upperCheek[..., None] * [.10, .16, 0]
            + lowerCheek[..., None] * [-.28, -.25, -.08] + right[..., None] * [-.20, -.14, 0]
            + top[..., None] * [-.05, -.16, -.21])
    stain = base.copy()
    rgb = base[:, :, :3].astype('f')
    gate = Resize(finish, base) * Resize(intact, base)
    tinted = rgb * (1 + gate[..., None] * Resize(tint, base))
    tinted[:, :, 2] += 3.5 * gate * Resize(right, base)
    # In the overhead photograph the wood catches the flash beside a dark
    # steel inset. Its worn edge and bright screw head remain distinct.
    alloy = orm[:, :, 2].astype('f')
    insetX, insetY = HeelInset(side, length, True)
    outsideHead = Ramp(.0038, .0064, np.hypot(insetX, insetY))
    plate = coverage * Ramp(.47, .84, ny) * Band(.15, .185, .244, .253, length) * outsideHead
    inside = distance_transform_edt(alloy > 128) * 2048 / max(orm.shape[:2])
    oxide = Resize(plate, orm) * Ramp(155, 225, alloy) * Ramp(1, 6, inside)
    tinted *= 1 - .56 * Resize(oxide, base)[..., None]
    # Beside the bands the aged wood retains scattered chips, but the scan's
    # raised fibres should not reflect as a stack of pale parallel ridges.
    wornWood = Resize(worn, orm) * (1 - Ramp(22, 84, alloy))
    chipWeight = Resize(wornWood, base)
    local = SmoothColor(base, Resize(coverage, base), 9.)
    tinted -= .73 * chipWeight[..., None] * np.maximum(0, rgb - local)
    stain[:, :, :3] = np.rint(np.clip(tinted, 0, 255))

    # A tighter reflection leaves more of the midtone stain visible between
    # the moving highlight and the shaded side. Keep dents and chips satin.
    sheen = np.maximum.reduce((fore, left, .62 * right, .92 * top))
    weight = Resize(sheen * intact, orm) * finish
    filmWeight = Resize(weight, coat)
    film = coat.copy()
    coatRough = coat[:, :, 1].astype('f')
    film[:, :, 1] = np.rint(coatRough - filmWeight * .72 * np.maximum(0, coatRough - 61))
    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    maps[:, :, 1] = np.rint(rough - weight * .74 * np.maximum(0, rough - 66))
    maps[:, :, 1] = np.rint(maps[:, :, 1] + .68 * wornWood * np.maximum(0, 119 - rough))
    return (BlendImage(doc, views, baseIndex, base, stain) + BlendImage(doc, views, ormIndex, orm, maps)
            + BlendImage(doc, views, coatIndex, coat, film)
            + RefineMicroNormal(doc, views, material, wornWood, .84))


def GradeHandguard(doc, views):
    primitive, material, span = Surface(doc, CROWN)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatIndex, coat = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    nx, ny = np.moveaxis(field[:, :, 3:5], -1, 0)
    exposed = coverage * Ramp(-.50, .18, ny + .78 * abs(nx))
    wood = (1 - Ramp(22, 84, orm[:, :, 2].astype('f'))) * Ramp(56, 177, orm[:, :, 0].astype('f'))
    weight = Resize(exposed, orm) * wood
    stain = base.copy()
    rgb = base[:, :, :3].astype('f')
    stain[:, :, :3] = np.rint(rgb * (1 - Resize(weight, base)[..., None] * [.115, .176, .080]))
    # In the two reverse views the upper wood has darker, broken varnish.
    # Keep the strongest narrow reflection on the turn into the crown.
    flank = Resize(exposed * Ramp(.39, .84, abs(nx)), orm) * wood
    film = coat.copy()
    amount = coat[:, :, 0].astype('f')
    film[:, :, 0] = np.rint(amount - .33 * Resize(flank, coat) * np.maximum(0, amount - 68))
    return BlendImage(doc, views, baseIndex, base, stain) + BlendImage(doc, views, coatIndex, coat, film)


def SmoothBandShading(doc, views):
    entry, (points, normals, tangents) = Track(doc, views, MIDDLE_BAND)
    # Give the outward arcs a continuous turn across the painted steel and
    # fade back to the beveled end rings on each side of the band.
    radial, height, width = ((points - points.min(axis=0)) / np.ptp(points, axis=0)).T
    side = 2 * radial - 1
    outward = Ramp(.32, .70, side * normals[:, 0])
    weight = outward * (1 - Ramp(.28, .76, abs(normals[:, 2])))
    weight *= Band(.014, .075, .925, .986, width)
    latitude = np.clip(2 * height - 1, -.99, .99)
    vertical = latitude * (.78 + .22 * latitude**2)
    target = np.column_stack((np.sign(side) * np.sqrt(1 - vertical**2), vertical, np.zeros_like(side)))
    updated = normals.copy()
    active = weight > 0
    if not np.any(active):
        raise ValueError('No outward band surface found')
    updated[active] = Unit(normals[active] + weight[active, None] * (target - normals)[active])
    basis = tangents.copy()
    basis[active, :3] = Unit(tangents[active, :3] - updated[active] *
                              np.sum(updated[active] * tangents[active, :3], axis=1, keepdims=True))
    Store(doc, views, entry, (points, updated, basis))
    return int(active.sum())


def GradeBand(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    index, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    nx, ny, nz = np.moveaxis(field[:, :, 3:6], -1, 0)
    curve = coverage * Ramp(.12, .74, abs(nx) + .35 * abs(ny)) * (1 - Ramp(.57, .94, abs(nz)))
    edge = BevelMask(field, coverage > .9, False, False) * coverage
    bare = Ramp(157, 229, orm[:, :, 2].astype('f')) * Ramp(109, 219, orm[:, :, 0].astype('f'))
    face = Resize(curve, orm) * bare
    rolled = Resize(edge, orm) * bare
    # Keep the dark oxide on the face while narrowing its specular lobe.
    # Smooth only the fine roughness noise so long wear marks survive.
    rough = orm[:, :, 1].astype('f')
    local = cv2.GaussianBlur(rough, (0, 0), 1.2)
    maps = orm.copy()
    target = rough + .52 * (local - rough) - (19 if part == FRONT_BAND else 26)
    maps[:, :, 1] = np.rint(np.clip(rough + face * (np.maximum(29, target) - rough) - 8 * rolled, 0, 255))
    rgb = color[:, :, :3].astype('f')
    neutral = rgb @ np.array([.213, .715, .072], dtype='f')
    tint = color.copy()
    revised = rgb + Resize(face, color)[..., None] * (.58 * (neutral[..., None] - rgb) - 8)
    revised += Resize(rolled, color)[..., None] * 12
    tint[:, :, :3] = np.rint(np.clip(revised, 0, 255))
    return BlendImage(doc, views, colorIndex, color, tint) + BlendImage(doc, views, index, orm, maps)


def FinishStockAndBands(doc, views):
    smoothed = SmoothBandShading(doc, views)
    images = GradeStock(doc, views) + GradeHandguard(doc, views)
    for part in (FRONT_BAND, MIDDLE_BAND):
        images += GradeBand(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_StockAndBands109'
    return {'images': sorted(set(images)), 'smoothedBandVertices': smoothed,
            'referencePhotos': [5, 7, 20, 49, 61, 64, 65, 66]}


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
    assert doc['asset']['extras']['version'] == 'Type38_RearRimRecess108b'
    manifest['stockAndBands'] = FinishStockAndBands(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
