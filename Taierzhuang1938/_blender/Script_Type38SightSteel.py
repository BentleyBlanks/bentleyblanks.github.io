"""Match the visible old steel on the game prop's scale and outer shoulders."""
import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import FrameEngraving, ReadGlb
from Script_Type38PhotoFinish import SIGHT
from Script_Type38ScaleFinish import BACKING
from Script_Type38SeatFit import Part, Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38SteelShoulders import HEAD, SHOULDERS
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas


def FinishScaleOxide(doc, views):
    primitive, material, span = Surface(doc, SIGHT)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    _, normal = Texture(doc, views, material['normalTexture'])
    assert color.shape[:2] == orm.shape[:2] == normal.shape[:2]
    engraving = FrameEngraving(Image.fromarray(normal))
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, _, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    rails = covered * Ramp(.34, .80, ny) * Ramp(-.369, -.362, length)
    rails *= 1 - Ramp(-.310, -.301, length)
    age = (1 - Ramp(-.346, -.329, length)) * (.73 + .27 * Ramp(.12, .83, abs(side) / .017))
    flecks = GrainNoise(1758 * side, 1139 * length, 3893)
    patina = GrainNoise(211 * side, 245 * length, 7741)
    exposed = Ramp(129, 227, orm[:, :, 0].astype('f'))
    protected = 1 - Ramp(.065, .43, engraving)
    amount = Resize(rails * age, orm) * protected * exposed
    worn = covered * BevelMask(field, covered > .90, False, False)
    worn *= Ramp(.25, .72, np.hypot(nx, nz)) * Ramp(.35, .83, ny)
    edge = Resize(worn * (.44 + .56 * patina), orm) * protected * exposed
    noise = Resize(13 * (patina - .5) + 9 * (flecks - .5), color)[..., None]
    oldSteel = np.array([83, 91, 89], dtype='f') + noise
    rgb = color[:, :, :3].astype('f')
    adjusted = rgb + .74 * amount[..., None] * (oldSteel - rgb)
    adjusted += edge[..., None] * [8, 9, 8]
    revised = color.copy()
    revised[:, :, :3] = np.rint(np.clip(adjusted, 0, 255))
    roughness = orm[:, :, 1].astype('f')
    satin = roughness + .86 * amount * np.maximum(0, 190 + Resize(13 * (flecks - .5), orm) - roughness)
    maps = orm.copy()
    maps[:, :, 1] = np.rint(np.clip(satin - 14 * edge, 0, 255))
    assert np.array_equal(revised[engraving > .68], color[engraving > .68])
    return BlendImage(doc, views, colorIndex, color, revised) + BlendImage(doc, views, ormIndex, orm, maps)


def RoundShoulderShading(doc, views, part):
    entry = Part(doc, views, part, allowTranslation=True)
    points, normal, tangent = [channel[entry[2]] for channel in entry[1]]
    limits = points.min(0)
    relative = (points - limits) / np.maximum(1e-7, np.ptp(points, axis=0))
    side, top, depth = relative.T
    side = 2 * side - 1
    depth = 2 * depth - 1
    roll = Ramp(.28, .74, top) * Ramp(.35, .80, normal[:, 1])
    roll *= Ramp(.46, .89, np.maximum(abs(side), abs(depth)))
    active = roll > .002
    offset = np.column_stack((.105 * side, np.zeros(len(side)), .107 * depth))
    curved = normal.copy()
    curved[active] = Unit(normal[active] + roll[active, None] * offset[active])
    frame = tangent.copy()
    forward = tangent[active, :3]
    frame[active, :3] = Unit(forward - curved[active] * (forward * curved[active]).sum(1, keepdims=True))
    Store(doc, views, entry, (points, curved, frame))
    return int(active.sum())


def FinishShoulderOxide(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered, valid = SurfaceAtlas(doc, views, primitive, orm.shape[:2][::-1],
                                         padding=2, indexSpan=span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    air = Ramp(130, 230, orm[:, :, 0].astype('f'))
    face = covered * np.maximum(Ramp(.18, .78, ny), .66 * Ramp(.32, .91, abs(nx))) * air
    turn = BevelMask(field, valid, False, False)
    oxide = GrainNoise(426 * side, 319 * (length + .21 * up), 6629)
    flecks = GrainNoise(1507 * side, 1251 * length, 8539)
    worn = face * turn * Ramp(.30, .76, np.hypot(nx, nz)) * (.41 + .59 * oxide)
    sat = face * (1 - .61 * turn)
    cast = np.array([81, 89, 86], dtype='f') + Resize(16 * (oxide - .5) + 12 * (flecks - .5), color)[..., None]
    rgb = color[:, :, :3].astype('f')
    adjusted = rgb + .59 * Resize(sat, color)[..., None] * (cast - rgb)
    adjusted += Resize(worn, color)[..., None] * [14, 15, 14]
    output = color.copy()
    output[:, :, :3] = np.rint(np.clip(adjusted, 0, 255))
    rough = orm[:, :, 1].astype('f')
    satin = 151 + 15 * (oxide - .5) + 9 * (flecks - .5)
    finish = rough + .68 * sat * (satin - rough)
    finish -= .68 * worn * np.maximum(0, finish - 91)
    maps = orm.copy()
    maps[:, :, 1] = np.rint(np.clip(finish, 0, 255))
    return BlendImage(doc, views, colorIndex, color, output) + BlendImage(doc, views, ormIndex, orm, maps)


def ShadePlateMargins(doc, views):
    primitive, material, span = Surface(doc, BACKING)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    exposed = covered * Ramp(.31, .81, ny)
    sideValues = side[covered > 0]
    depthValues = length[covered > 0]
    width = max(1e-7, np.ptp(sideValues))
    depth = max(1e-7, np.ptp(depthValues))
    lateral = abs(2 * (side - sideValues.min()) / width - 1)
    axial = abs(2 * (length - depthValues.min()) / depth - 1)
    margin = Ramp(.39, .98, np.maximum(lateral, .84 * axial))
    oxide = GrainNoise(683 * side, 391 * length, 5126)
    weight = Resize(exposed * margin * (.72 + .28 * oxide), orm)
    rgb = color[:, :, :3].astype('f')
    cast = np.array([76, 84, 81], dtype='f') + Resize(14 * (oxide - .5), color)[..., None]
    revised = color.copy()
    revised[:, :, :3] = np.rint(np.clip(
        rgb + .66 * Resize(weight, color)[..., None] * (cast - rgb), 0, 255))
    maps = orm.copy()
    roughness = orm[:, :, 1].astype('f')
    maps[:, :, 1] = np.rint(roughness + .79 * weight * np.maximum(0, 169 - roughness))
    return BlendImage(doc, views, colorIndex, color, revised) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishSightSteel(doc, views):
    images = FinishScaleOxide(doc, views) + ShadePlateMargins(doc, views)
    normals = {}
    for part in (HEAD, *SHOULDERS):
        normals[part] = RoundShoulderShading(doc, views, part)
        images += FinishShoulderOxide(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_SightSteel72'
    return {'images': sorted(set(images)), 'shoulderNormals': normals, 'referencePhotos': [26, 28, 30]}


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
    assert doc['asset']['extras']['version'] == 'Type38_FrontHood71'
    manifest['sightSteel'] = FinishSightSteel(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
