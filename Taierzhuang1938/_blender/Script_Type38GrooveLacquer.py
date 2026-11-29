"""Tune varnish on the rounded finger-groove edges of the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StockHeel import STOCK, ReadGlb
from Script_Type38Surface import Ramp, SaveType38Assets, VarnishTraces, WoodUseDents
from Script_Type38WoodTone import Band


def FinishGrooveEdgeLacquer(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    _, orm = Texture(doc, views, material['occlusionTexture'])
    extensions = material['extensions']
    coatIndex, coat = Texture(doc, views, extensions['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, specular = Texture(doc, views, extensions['KHR_materials_specular']['specularTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    profile = GrooveProfile(up, length)
    left = Ramp(.22, .82, -nx) * Ramp(.007, .016, -side)
    right = Ramp(.22, .82, nx) * Ramp(.007, .016, side)
    front = Band(-.478, -.450, -.433, -.390, length)
    rear = Band(-.311, -.280, -.253, -.224, length)
    ends = covered * (left + right) * (front + .56 * rear)
    pits, chips, _ = WoodUseDents(side, up, length, nx, 0, False)
    leftScratch, leftLoss = VarnishTraces(length, up, False)
    rightScratch, rightLoss = VarnishTraces(length, up, True)
    wear = np.where(side < 0, np.maximum(leftScratch, leftLoss), np.maximum(rightScratch, rightLoss))
    intact = 1 - .88 * np.maximum.reduce((pits, chips, wear))
    wood = 1 - Ramp(25, 88, orm[:, :, 2].astype('f'))
    air = Ramp(117, 222, orm[:, :, 0].astype('f'))

    # Follow the existing roundover. Fade the polish into the surrounding
    # grain and reduce the white reflection on the recessed floor.
    turn = .62 + .38 * Ramp(.045, .37, np.hypot(ny, nz))
    rim = ends * intact * turn * Band(.69, .97, 1.65, 2.22, profile)
    floor = ends * intact * (1 - Ramp(.38, .81, profile))
    weight = Resize(rim, orm) * wood * air
    recessed = Resize(floor, orm) * wood * (.45 + .55 * air)
    grain = GrainNoise(153 * length, 1070 * (up + .19 * side), 7039)
    amount = Resize(weight, coat)
    deep = Resize(recessed, coat)
    aged = Resize(grain, coat)
    coverage = coat[:, :, 0].astype('f')
    finish = coat.copy()
    polished = coverage + (.58 + .20 * Resize(right, coat)) * amount * (218 - coverage)
    polished -= (.13 + .35 * Resize(left, coat)) * deep * coverage
    finish[:, :, 0] = np.rint(np.clip(polished, 0, 255))
    roughness = coat[:, :, 1].astype('f')
    satin = 75 + 15 * (aged - .5) + 15 * Resize(Ramp(1.08, 1.85, profile), coat)
    finish[:, :, 1] = np.rint(np.clip(roughness + .73 * amount * (satin - roughness)
                                        + .32 * deep * np.maximum(0, 112 - roughness), 0, 255))

    spec = specular.copy()
    alpha = specular[:, :, 3].astype('f')
    amber = 36 * Resize(weight * Resize(.52 + .48 * right, orm), specular)
    spec[:, :, 3] = np.rint(np.clip(alpha + amber * (1 - Ramp(124, 196, alpha)), 0, 255))
    images = (BlendImage(doc, views, coatIndex, coat, finish)
              + BlendImage(doc, views, specIndex, specular, spec))
    doc['asset']['extras']['version'] = 'Type38_GrooveLacquer91'
    return {'images': sorted(images), 'referencePhotos': [8, 67]}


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
    assert doc['asset']['extras']['version'] == 'Type38_ForewoodLacquer90'
    manifest['grooveEdgeLacquer'] = FinishGrooveEdgeLacquer(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
