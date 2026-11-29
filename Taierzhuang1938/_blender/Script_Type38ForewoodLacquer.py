"""Refine the visible forewood lacquer and grain on the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38PhotoFinish import FRONT_BAND, MIDDLE_BAND
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38StockHeel import ReadGlb, STOCK, Track
from Script_Type38Surface import Ramp, Sample, SaveType38Assets, VarnishTraces, WoodUseDents
from Script_Type38WoodFigure import LocalMean, RegisteredScans
from Script_Type38WoodTone import Band


def AdjacentPigment(rgb, length, sampled):
    small = Resize(rgb, length)
    sections = np.linspace(-.554, -.221, 34)
    pigments, centers = [], []
    for section in sections:
        selected = small[sampled & (abs(length - section) < .008)]
        if len(selected) >= 12:
            centers.append(section)
            pigments.append(np.median(selected, axis=0))
    assert len(centers) > 12
    return np.stack([np.interp(length, centers, channel) for channel in np.array(pigments).T], axis=-1)


def FinishForewoodLacquer(doc, views, cache):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    extensions = material['extensions']
    coatIndex, coat = Texture(doc, views, extensions['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, specular = Texture(doc, views, extensions['KHR_materials_specular']['specularTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    front = Track(doc, views, FRONT_BAND)[1][0][:, 2].max()
    rear = Track(doc, views, MIDDLE_BAND)[1][0][:, 2].min()
    phase = (length - front) / (rear - front)
    cheek = covered * Ramp(.35, .86, abs(nx)) * (1 - Ramp(.43, .83, abs(ny)))
    fore = cheek * Band(.03, .23, .80, .97, phase)

    profile = GrooveProfile(up, length)
    right = covered * Ramp(.22, .75, nx) * Ramp(.006, .013, side)
    groove = right * Band(-.552, -.492, -.276, -.223, length)
    flank = groove * Band(.92, 1.18, 2.08, 2.56, profile)
    floor = groove * (1 - Ramp(.72, 1.09, profile))
    dents, chips, shoulder = WoodUseDents(side, up, length, nx, 0, False)
    intact = 1 - .88 * np.maximum.reduce((dents, chips, .67 * shoulder))
    timber = 1 - Ramp(24, 91, orm[:, :, 2].astype('f'))
    air = Ramp(119, 222, orm[:, :, 0].astype('f'))
    clear = timber * air
    foreWeight = Resize(fore * intact, orm) * clear
    grooveWeight = Resize(flank * intact, orm) * clear
    scratch, loss = VarnishTraces(length, up, True)
    floorWeight = Resize(floor * intact * (1 - .84*np.maximum(scratch, loss)), orm) * timber * (.27 + .73 * air)

    # Continue the long wood fibres around the groove using the existing scan.
    scans = RegisteredScans(cache)
    u, v = .237 + 2.25 * side + 1.63 * up, .145 + .69 * (length + .91)
    scan = Sample(scans['grain'], u, v)
    body = Sample(scans['body'], u, v)
    fibre = np.clip((scan - body) / 23., -1, 1)
    ribbons = np.clip((body - Sample(scans['carrier'], u, v)) / 21., -1, 1)
    rgb = color[:, :, :3].astype('f')
    valid = Resize(Resize(covered, orm) * clear, color)
    local = LocalMean(rgb, valid, 7., 12.)
    grain = Resize(.52 * fibre + .48 * ribbons, color)[..., None]
    revised = rgb + Resize(foreWeight, color)[..., None] * [20, 14, 3]
    revised += Resize(grooveWeight, color)[..., None] * (
        .49 * (local - rgb) + [11, 10, 2] + grain * [9, 7, 3])
    sampled = (flank > .37) & (Resize(clear, field) > .74)
    adjacent = AdjacentPigment(rgb, length, sampled)
    target = Resize(adjacent * [.92, .90, .87], color) * (1 + .11 * grain)
    revised += .87 * Resize(floorWeight, color)[..., None] * (target - rgb)
    stain = color.copy()
    stain[:, :, :3] = np.rint(np.clip(revised, 0, 255))

    variation = Resize(GrainNoise(130 * length, 1270 * (up + .21 * side), 6169), coat)
    film = coat.copy()
    rough = coat[:, :, 1].astype('f')
    foreCoat = Resize(foreWeight, coat)
    grooveCoat = Resize(grooveWeight, coat)
    floorCoat = Resize(floorWeight, coat)
    film[:, :, 1] = np.rint(np.clip(rough + .83 * foreCoat * (100 + 14 * (variation - .5) - rough)
                                     + .61 * grooveCoat * (96 + 10 * (variation - .5) - rough)
                                     + .65 * floorCoat * (119 + 12 * (variation - .5) - rough), 0, 255))
    coverage = coat[:, :, 0].astype('f')
    film[:, :, 0] = np.rint(np.clip(coverage + 17 * foreCoat * (1 - Ramp(134, 192, coverage))
                                     - .37 * floorCoat * coverage, 0, 255))

    spec = specular.copy()
    spec[:, :, 3] = np.rint(np.clip(specular[:, :, 3] + 15 * Resize(foreWeight, specular), 0, 255))
    images = (BlendImage(doc, views, colorIndex, color, stain)
              + BlendImage(doc, views, coatIndex, coat, film)
              + BlendImage(doc, views, specIndex, specular, spec))
    images += RefineMicroNormal(doc, views, material, floorWeight, .55)
    doc['asset']['extras']['version'] = 'Type38_ForewoodLacquer90'
    return {'images': sorted(images), 'referencePhotos': [6, 65, 67]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2] / 'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_StockUndersideLacquer89'
    manifest['forewoodLacquer'] = FinishForewoodLacquer(doc, views, args.cache)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
