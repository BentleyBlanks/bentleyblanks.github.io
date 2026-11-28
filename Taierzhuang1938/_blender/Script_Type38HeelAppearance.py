"""Refine the heel, worn lacquer and steel finish of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ReferenceFit import HEEL, STOCK, FinishReferenceFit, HeelInset, HeelTongue
from Script_Type38SeatFit import Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas


def RollHeel(doc, views):
    def Crown(points):
        result = points.copy()
        side, up, length = points.T
        heel = Ramp(.240, .248, length) * (1 - Ramp(.251, .258, length))
        upper = Ramp(-.015, -.003, up)
        rim = Ramp(.005, .013, np.abs(side))
        result[:, 1] += heel * upper * (.00048 + .00036 * rim)
        return result

    def Wood(points):
        result = points.copy()
        side, up, length = points.T
        sweep = Ramp(.207, .244, length) * (1 - Ramp(.248, .253, length))
        upper = Ramp(-.020, -.007, up) * (1 - Ramp(-.002, .003, up))
        flank = Ramp(.006, .016, np.abs(side))
        result[:, 0] *= 1 - .040 * sweep * upper * flank
        result[:, 1] += .00028 * sweep * upper * flank
        return result

    return {part: ApplyContour(doc, views, part, profile)
            for part, profile in ((STOCK, Wood), (HEEL, Crown))}


def DressHeelWood(doc, views, photoHeel):
    primitive, material, indices = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, coat)
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    behindGrip = Ramp(.054, .126, length)
    curve = up + .20 * side + .11 * (length - .14)
    figure = GrainNoise(28 * length, 178 * curve, 2169)
    fibre = GrainNoise(61 * length, 538 * curve, 2968)
    fleck = GrainNoise(850 * length, 920 * curve, 3519)
    exposed = covered * behindGrip * (.72 + .28 * Ramp(.32, .91, np.abs(nx) + np.maximum(0, ny)))
    cheek = np.exp(-((up + .039 + .13 * (length - .16)) / .045)**2)
    shoulder = np.exp(-((up + .006) / .016)**2) * Ramp(.50, .87, np.abs(nx))
    polished = exposed * np.maximum(.87 * cheek, .88 * shoulder)
    polished *= .57 + .43 * Ramp(.27, .70, .74 * figure + .26 * fibre)
    top = exposed * Ramp(.40, .86, ny)
    wood = 1 - Ramp(45, 135, orm[:, :, 2].astype('f'))
    air = Ramp(142, 228, orm[:, :, 0].astype('f'))
    stain = exposed * (.050 + .24 * (figure - .5) + .063 * (fibre - .5))
    stain -= .103 * top + .049 * polished
    shade = Resize(stain, color) * wood
    amber = Resize(.029 * exposed + .069 * top + .031 * cheek * polished, color) * wood * air
    rgb = color[:, :, :3].astype('f')
    tinted = rgb * (1 - shade[..., None])
    tinted[:, :, 0] *= 1 + .065 * Resize(polished, color) * wood
    tinted[:, :, 1] += amber * rgb[:, :, 0]
    revised = color.copy()

    # Compare the exposed steel and the wood independently in the two top photos.
    # Keep the steel edge and the existing inset in the authored UV chart.
    alloy = (1 - Ramp(.88, 1.01, HeelTongue(side, length, photoHeel))) * covered * Ramp(.25, .68, ny)
    metal = Ramp(140, 224, orm[:, :, 2].astype('f'))
    mottle = (figure - .5) * 13 + (fleck - .5) * 32
    alloyMask = Resize(alloy, color) * Resize(metal, color)
    fieldTone = np.array([96, 98, 93], dtype='f') + Resize(mottle, color)[..., None]
    across, along = HeelInset(side, length, photoHeel)
    inset = np.exp(-(across**2 + along**2) / .0039**2)
    exposedPlate = alloy * (1 - .82 * inset)
    steelFilm = Resize(exposedPlate, color) * Resize(metal, color)
    tinted += .32 * steelFilm[..., None] * (fieldTone - tinted)
    tinted *= 1 - .21 * alloyMask[..., None] * Resize(inset, color)[..., None]
    revised[:, :, :3] = np.rint(np.clip(tinted, 0, 255))

    patches = Resize(exposed * (.42 + .58 * fibre), film) * Resize(wood * air, film)
    gloss = Resize(polished, film) * Resize(wood * air, film)
    finish = film.copy()
    finish[:, :, 0] = np.rint(film[:, :, 0] * (1 - .36 * patches * (1 - gloss)))
    filmRoughness = film[:, :, 1].astype('f')
    roughen = Resize(exposed * (1 - Ramp(.32, .70, figure)), film) * Resize(wood * air, film)
    finish[:, :, 1] = np.rint(np.clip(filmRoughness + 18 * roughen - 9 * gloss,
                                       np.minimum(filmRoughness, 34), 255))

    mapped = orm.copy()
    mapped[:, :, 1] = np.rint(np.clip(orm[:, :, 1].astype('f') +
                                      metal * Resize(alloy * (3 + 21 * inset + 20 * (fleck - .5)), orm),
                                      0, 255))
    grain = Resize(alloy * (fleck - .5), normal) * Resize(metal, normal)
    dv, du = np.gradient(cv2.GaussianBlur(grain, (0, 0), .70))
    valid = np.abs(du) + np.abs(dv) > .001
    slopes = normal[valid, :3].astype('f') / 127.5 - 1
    slopes[:, 0] -= .33 * du[valid]
    slopes[:, 1] += .33 * dv[valid]
    relief = normal.copy()
    relief[valid, :3] = np.rint((Unit(slopes) + 1) * 127.5)
    return (BlendImage(doc, views, colorIndex, color, revised)
            + BlendImage(doc, views, ormIndex, orm, mapped)
            + BlendImage(doc, views, filmIndex, film, finish)
            + BlendImage(doc, views, normalIndex, normal, relief))


def DressHeelCap(doc, views, photoHeel):
    primitive, material, indices = Surface(doc, HEEL)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered, _ = SurfaceAtlas(doc, views, primitive, orm.shape[:2][::-1],
                                     padding=3, indexSpan=indices)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    air = Ramp(120, 232, orm[:, :, 0].astype('f'))
    face = covered * Ramp(.46, .93, nz)
    curved = covered * Ramp(.12, .58, nz) * Ramp(.19, .70, np.hypot(nx, ny))
    fine = GrainNoise(1250 * side, 1250 * up, 9431)
    patina = GrainNoise(212 * side, 169 * up + 83 * length, 1799)
    fragment = .60 + .40 * Ramp(.22, .75, patina)
    old = color[:, :, :3].astype('f')
    texture = Resize(24 * (fine - .5) + 13 * (patina - .5), color)
    facing = Resize(air * face, color)
    highlights = Resize(air * curved * fragment, color)
    # Keep the visible tool marks around the worn rim. Replace the even
    # directional pattern across the broad face with small irregular specks.
    steel = np.array([106, 108, 103], dtype='f') + texture[..., None]
    revised = old + .63 * facing[..., None] * (steel - old)
    revised += highlights[..., None] * [13, 14, 15]
    pbr = orm.copy()
    oldRoughness = orm[:, :, 1].astype('f')
    roughness = oldRoughness + .61 * air * face * (120 + 27 * (patina - .5) - oldRoughness)
    roughness -= 14 * air * curved * fragment
    alloy = orm[:, :, 2].astype('f')
    oxide = face * air * (.56 + .44 * Ramp(.27, .75, patina)) * (1 - .74 * curved)
    metalness = alloy + .68 * oxide * (180 - alloy)
    if photoHeel:
        top = covered * Ramp(.29, .81, ny) * (1 - Ramp(.0074, .0106, np.abs(side)))
        top *= Ramp(-.016, -.004, up) * air
        transition = Resize(top, color)[..., None]
        revised += .50 * transition * (steel - revised)
        roughness += .53 * top * (116 + 22 * (fine - .5) - roughness)
        metalness += .56 * top * (208 - metalness)
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(revised, 0, 255))
    pbr[:, :, 1] = np.rint(np.clip(roughness, 52, 255) * covered + oldRoughness * (1 - covered))
    pbr[:, :, 2] = np.rint(metalness)
    return BlendImage(doc, views, colorIndex, color, painted) + BlendImage(doc, views, ormIndex, orm, pbr)


def FinishHeelAppearance(doc, views, photoHeel=False):
    contours = RollHeel(doc, views)
    images = DressHeelWood(doc, views, photoHeel) + DressHeelCap(doc, views, photoHeel)
    doc['asset']['extras']['version'] = 'Type38_PhotoExterior39' if photoHeel else 'Type38_HeelAppearance38'
    result = {'contours': contours, 'images': sorted(set(images))}
    print('Heel appearance', result, flush=True)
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
    version = doc['asset']['extras']['version']
    assert version in ('Type38_SpecimenContrast36', 'Type38_ReferenceFit37')
    photoHeel = version == 'Type38_SpecimenContrast36'
    if photoHeel:
        manifest['referenceFit'] = FinishReferenceFit(doc, views, photoFinish=True)
    manifest['heelAppearance'] = FinishHeelAppearance(doc, views, photoHeel)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
