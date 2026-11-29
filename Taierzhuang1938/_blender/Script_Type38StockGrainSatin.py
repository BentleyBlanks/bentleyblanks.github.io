"""Refine the stock's stained grain and the lacquer on its rounded flanks."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38StockFigure import StockRibbons
from Script_Type38Surface import Ramp, SaveType38Assets, WoodUseDents
from Script_Type38WoodFigure import LocalMean
from Script_Type38WoodTone import Band


def FinishStockGrainSatin(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)

    timber = 1 - Ramp(24, 88, orm[:, :, 2].astype('f'))
    exposed = timber * Ramp(128, 222, orm[:, :, 0].astype('f'))
    dents, chips, shoulder = WoodUseDents(side, up, length, nx, 0, False)
    intact = covered * (1 - .94 * np.maximum.reduce((dents, chips, .70 * shoulder)))
    pores = GrainNoise(51 * length, 370 * up, 6833)
    _, ribbons = StockRibbons(up, length)

    # The curved bands in photo 20 branch and fade within the lower stock.
    cheek = (Ramp(.30, .83, -nx) * (1 - Ramp(.37, .73, abs(ny)))
             * Ramp(.021, .039, -up) * Band(.093, .127, .221, .246, length))
    interruption = GrainNoise(99 * (length + .42 * up), 135 * up, 5647)
    figure = cheek * intact * (.34 + .55 * Ramp(.23, .72, interruption))
    removedTint = np.array([27, 23, 6], dtype='f') * Resize(figure * ribbons, color)[..., None]

    # Photo 69 shows finer pores and amber stain below the right steel face.
    flank = (Ramp(.31, .84, nx) * Band(-.246, -.194, -.071, -.031, length)
             * Band(-.007, .009, .029, .040, up) * (1 - Ramp(.45, .79, abs(ny))))
    polished = intact * flank
    amber = polished * np.exp(-((length + .128) / .060)**2 - ((up - .014) / .018)**2)
    rgb = color[:, :, :3].astype('f')
    valid = Resize(Resize(covered, orm) * exposed, color)
    local = LocalMean(rgb, valid, 3.5, 6.)
    # Keep deep scratches and stains while softening the shallower pores.
    contrast = np.divide(rgb[:, :, 0], np.maximum(local[:, :, 0], 1))
    poresOnly = Ramp(.62, .90, contrast)
    blend = Resize(polished, color) * poresOnly
    tint = Resize(amber, color)[..., None] * np.array([4, 10, -2], dtype='f')
    revised = rgb + Resize(exposed, color)[..., None] * (
        .61 * blend[..., None] * (local - rgb) + tint - removedTint)
    pixels = color.copy()
    pixels[:, :, :3] = np.rint(np.clip(revised, 0, 255))

    # Keep a slightly smoother band where the exposed wood curves into the edge.
    edge = intact * Band(.22, .42, .71, .88, abs(ny)) * (
        cheek + .82 * Ramp(.28, .72, nx) * Band(-.246, -.188, -.078, -.035, length))
    lacquer = coat.copy()
    roughness = coat[:, :, 1].astype('f')
    shoulderPolish = Resize(edge, coat) * np.maximum(0, roughness - Resize(80 + 14 * pores, coat))
    fibreVariation = Resize(figure * ribbons * 10, coat)
    lacquer[:, :, 1] = np.rint(np.clip(roughness - Resize(exposed, coat) * (
        .66 * shoulderPolish + fibreVariation), 0, 255))

    images = BlendImage(doc, views, colorIndex, color, pixels)
    images += BlendImage(doc, views, coatIndex, coat, lacquer)
    images += RefineMicroNormal(doc, views, material, Resize(polished, orm) * exposed, .34)
    doc['asset']['extras']['version'] = 'Type38_StockGrainSatin84'
    return {'images': sorted(images), 'referencePhotos': [20, 69]}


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
    assert doc['asset']['extras']['version'] == 'Type38_TailSatin83'
    manifest['stockGrainSatin'] = FinishStockGrainSatin(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
