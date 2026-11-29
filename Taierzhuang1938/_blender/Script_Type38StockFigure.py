"""Match the curved wood figure visible in the lower left buttstock."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, ReadSample, Sample, SaveType38Assets, WoodUseDents
from Script_Type38WoodFigure import LocalMean


def StockRibbons(up, length):
    # Photo 20 shows the lower splice's grain bending toward the heel. The
    # darker strips between the amber bands narrow and turn beneath the join.
    below = np.clip((-.031 - up) / .058, 0, 1)
    turn = .013 * below + .038 * below**2
    fleck = GrainNoise(142 * length, 161 * up, 3709) - .5
    across = length - turn + .0024 * fleck
    ribbons = np.zeros_like(across)
    for start, width, contrast in ((.113,.006,.38),(.134,.0072,.66),(.152,.0055,1.),
                                   (.168,.0048,.86),(.186,.0074,.51),(.213,.0085,.28)):
        offset = (across - start) / width
        amber = np.exp(-offset**2)
        dark = np.exp(-((offset - 1.03) / .62)**2)
        ribbons += contrast * (amber - .40 * dark)
    return across, ribbons * (.93 + .24 * fleck)


def FinishStockFigure(doc, views, cache):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    across, ribbons = StockRibbons(up, length)

    grain = ReadSample(cache, 'grain')
    carrier = cv2.GaussianBlur(grain, (0, 0), sigmaX=5., sigmaY=24.)
    u = .347 + 4.7 * across
    v = .271 - 1.84 * up + .27 * length
    fibres = np.clip((Sample(grain, u, v) - Sample(carrier, u, v)) / 25., -1, 1)
    sideFace = Ramp(.30, .83, -nx) * (1 - Ramp(.37, .73, abs(ny)))
    lowerSplice = Ramp(.021, .039, -up)
    lengthWindow = Ramp(.093, .127, length) * (1 - Ramp(.221, .246, length))
    timber = 1 - Ramp(24, 88, orm[:, :, 2].astype('f'))
    ao = orm[:, :, 0].astype('f')
    dents, chips, shoulder = WoodUseDents(side, up, length, nx, fibres, False)
    clear = 1 - .92 * np.maximum.reduce((dents, chips, .70 * shoulder))
    allowed = timber * Ramp(126, 224, ao)
    weight = Resize(covered * sideFace * lowerSplice * lengthWindow * clear, orm) * allowed

    base = color[:, :, :3].astype('f')
    pigment = LocalMean(base, Resize(Resize(covered, orm) * allowed, color), 5.5, 9.)
    tint = ribbons[..., None] * [27, 23, 6] + fibres[..., None] * [10, 7, 2]
    blend = Resize(weight, color)[..., None]
    revised = color.copy()
    revised[:, :, :3] = np.rint(np.clip(base + blend * (.72 * (pigment - base) + Resize(tint, color)), 0, 255))

    strength = Resize(weight, normal)
    active = strength > .005
    dv, du = np.gradient(cv2.GaussianBlur(Resize(fibres, normal), (0, 0), .69))
    vectors = normal[active, :3].astype('f') / 127.5 - 1
    vectors[:, :2] *= 1 - .57 * strength[active, None]
    vectors[:, 0] -= .54 * du[active] * strength[active]
    vectors[:, 1] += .54 * dv[active] * strength[active]
    detail = normal.copy()
    detail[active, :3] = np.rint((Unit(vectors) + 1) * 127.5)

    film = coat.copy()
    film[:, :, 1] = np.rint(np.clip(coat[:, :, 1] + Resize(weight, coat)
                                   * Resize(13 * ribbons - 8 * fibres, coat), 0, 255))

    images = (BlendImage(doc, views, baseIndex, color, revised)
              + BlendImage(doc, views, normalIndex, normal, detail)
              + BlendImage(doc, views, coatIndex, coat, film))
    doc['asset']['extras']['version'] = 'Type38_StockFigure74'
    return {'images': sorted(images), 'referencePhotos': [20]}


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
    assert doc['asset']['extras']['version'] == 'Type38_StockLacquer73'
    manifest['stockFigure'] = FinishStockFigure(doc, views, args.cache)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
