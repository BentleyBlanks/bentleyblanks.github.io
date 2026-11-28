"""Match the front steel and the right-side lacquer of the Type38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track


FRONT_SHELL = 'Exterior_FrontOuterTube76'
UPPER_GUARDS = ('Exterior_FrontUpperRoot80', 'Exterior_FrontUpperDetail76_Neg',
                'Exterior_FrontUpperDetail76_Pos')


def FinishFrontMetal(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage, valid = SurfaceAtlas(doc, views, primitive, orm.shape[:2][::-1],
                                         padding=3, indexSpan=indices)
    side, up, length, nx, ny, nz, bend = np.moveaxis(field, -1, 0)
    turn = BevelMask(field, valid, False, False)
    grain = GrainNoise(946 * length, 753 * (up + .36*side), 4613)
    age = GrainNoise(232 * length, 235 * (up + .41*side), 7593)
    ao, rough, metal = (orm[:, :, c].astype('f') for c in range(3))
    air = Ramp(143, 226, ao)
    if part == FRONT_SHELL:
        _, (points, _, _) = Track(doc, views, part)
        center = .5 * (points[:, :2].min(0) + points[:, :2].max(0))
        width = .5 * np.ptp(points[:, 0])
        d = (side - center[0], up - center[1])
        radius = np.hypot(*d) / width
        forward = (points[:, 2].max() - length) / np.ptp(points[:, 2])
        outward = Ramp(.13, .66, (nx*d[0] + ny*d[1])/width)
        wall = Ramp(.75, .97, radius) * outward * coverage
        # Sample the outside radius from the game's shell for the painted roll.
        edge = Ramp(.86, .991, radius) * (1 - Ramp(.993, 1.03, radius))
        edge *= Ramp(.92, .999, forward) * Ramp(.14, .76, abs(nz)) * coverage
        foil = np.maximum(Resize(.69 * turn, orm) * wall, edge)
        outer = np.maximum(wall * (.42 + .58 * Ramp(.02, .81, forward)), edge)
        stain = .62 + .38 * age
        base = [104, 103, 96]
        darkMetal = 185
        satin = 134
    else:
        exterior = np.maximum(Ramp(.32, .76, abs(nx)) * Ramp(0, .0045, side*nx),
                              .70 * Ramp(.25, .85, np.maximum(0, ny)))
        outer = exterior * coverage
        foil = np.maximum(turn * .76, Ramp(.07, .47, bend)*exterior*.45) * coverage
        stain = .66 + .34 * age
        base = [108, 108, 102]
        darkMetal = 191
        satin = 147
    visible = outer * air
    polished = foil * air * (.60 + .40 * Ramp(.26, .77, age))
    oxide = visible * stain * (1 - .79 * polished)
    tone = np.array(base, dtype='f') + Resize(19 * (age-.5) + 13 * (grain-.5),color)[..., None]
    rgb = color[:, :, :3].astype('f')
    revised = rgb + .69 * Resize(visible, color)[..., None] * (tone - rgb)
    revised += Resize(polished,color)[...,None] * [30,31,29]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(revised, 0, 255))
    maps = orm.copy()
    target = satin + 14 * (age-.5) + 13 * (grain-.5)
    scatter = rough + .62 * visible * (target - rough)
    scatter -= .69 * polished * np.maximum(0, scatter - 75)
    maps[:, :, 1] = np.rint(np.clip(scatter, 0, 255))
    metalness = metal + .73 * oxide * (darkMetal - metal)
    metalness += .40 * polished * (247 - metalness)
    maps[:, :, 2] = np.rint(np.clip(metalness, 0, 255))
    return BlendImage(doc, views, colorIndex, color, painted) + BlendImage(doc, views, ormIndex, orm, maps)


def MatchRightLacquer(doc, views):
    primitive, material, indices = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, coat)
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, nx, _, _, _ = np.moveaxis(field, -1, 0)
    exposed = Ramp(.18, .79, nx) * coverage
    region = Ramp(-.494, -.437, length) * (1 - Ramp(-.278, -.211, length))
    groove = GrooveProfile(up, length)
    window = region * exposed * Ramp(.59, 1.19, groove)
    grain = GrainNoise(27 * length, 162 * (up + .24*side), 5519)
    timber = 1 - Ramp(30, 93, orm[:, :, 2].astype('f'))
    air = Ramp(143, 233, orm[:, :, 0].astype('f'))
    shade = Resize(window * (.66 + .34*grain), color) * Resize(timber*air,color)
    rgb = color[:, :, :3].astype('f')
    warmth = (rgb[:, :, 1] - rgb[:, :, 2]) / np.maximum(18, rgb[:, :, 0] - rgb[:, :, 2])
    shade *= 1 - Ramp(.552, .742, warmth)
    tone = rgb.copy()
    tone[:, :, 0] *= 1 - .026 * shade
    tone[:, :, 1] += .145 * shade * rgb[:, :, 0]
    tone[:, :, 2] *= 1 - .17 * shade
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(tone, 0, 255))
    rim = np.exp(-((groove - 1.15) / .31)**2)
    lacquer = Resize(window * (1 - .89 * rim), film) * Resize(timber * air, film)
    matte = film.copy()
    matte[:, :, 0] = np.rint(film[:, :, 0] * (1 - .12 * lacquer))
    matte[:, :, 1] = np.rint(np.clip(film[:, :, 1].astype('f') + 14 * lacquer, 0, 255))
    return BlendImage(doc, views, colorIndex, color, painted) + BlendImage(doc, views, filmIndex, film, matte)


def FinishForeExterior(doc, views):
    images = MatchRightLacquer(doc, views)
    for part in (FRONT_SHELL, *UPPER_GUARDS):
        images += FinishFrontMetal(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_ForeFinish43'
    result = {'images': sorted(set(images))}
    print('Fore finish', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_MaterialMatch42'
    manifest['foreExterior'] = FinishForeExterior(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
