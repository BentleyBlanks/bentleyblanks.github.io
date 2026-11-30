"""Refine the scanned steel wear on the game prop's two visible bands."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import FRONT_BAND, MIDDLE_BAND
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, ReadSample, Sample, SaveType38Assets
from Script_Type38TailProfile import Track


def FinishBandWear(doc, views, part, scan, broad):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    roughIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field, -1, 0)
    _, (points, _, _) = Track(doc, views, part)
    along = length - points[:, 2].min()
    face = covered * Ramp(.19, .82, abs(nx)) * (1 - Ramp(.55, .91, abs(ny)))
    steel = Ramp(160, 224, orm[:, :, 2].astype('f')) * Ramp(127, 223, orm[:, :, 0].astype('f'))
    weight = Resize(face, orm) * steel

    # Project the scan over the side of the curved steel. Let the fine part
    # of the scan drive roughness, with restrained pigment in the worn steel.
    u = .273 + 17.8 * (along + .055 * (up - .21 * side))
    v = .464 + 13.8 * (up + .09 * side)
    grains = np.clip((Sample(scan, u, v) - Sample(broad, u, v)) / 26., -1, 1)
    oxide = GrainNoise(420 * (length + .22 * up), 510 * up, 6283)
    streak = GrainNoise(440 * along, 2375 * (up + .16 * side + .18 * along), 6629)
    texture = .70 * grains + .30 * (2 * streak - 1)

    bend = BevelMask(field, covered > .9, False, False)
    rim = face * Ramp(.13, .71, bend) * Ramp(.17, .58, abs(nz))
    polish = Resize(rim * (.44 + .56 * Ramp(.24, .75, oxide)), orm) * steel
    tint = Resize(-7 * texture + 6 * (oxide - .5), color)[..., None]
    rgb = color[:, :, :3].astype('f')
    shaded = rgb + Resize(weight, color)[..., None] * tint
    shaded += Resize(polish, color)[..., None] * [12, 12, 10]
    pigment = color.copy()
    pigment[:, :, :3] = np.rint(np.clip(shaded, 0, 255))

    rough = orm[:, :, 1].astype('f')
    maps = orm.copy()
    contrast = Resize(18 * texture + 8 * (oxide - .5), orm)
    maps[:, :, 1] = np.rint(np.clip(rough + weight * contrast - 16 * polish, 0, 255))

    return (BlendImage(doc, views, colorIndex, color, pigment)
            + BlendImage(doc, views, roughIndex, orm, maps))


def FinishBandSteelWear(doc, views, cache):
    scan = ReadSample(cache, 'steel').astype('f')
    broad = cv2.GaussianBlur(scan, (0, 0), 5.5)
    images = []
    for part in (FRONT_BAND, MIDDLE_BAND):
        images += FinishBandWear(doc, views, part, scan, broad)
    doc['asset']['extras']['version'] = 'Type38_BandSteelWear93'
    return {'images': sorted(set(images)), 'referencePhotos': [5, 7, 64, 66]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_GrooveRoundovers92'
    manifest['bandSteelWear'] = FinishBandSteelWear(doc, views, args.cache)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
