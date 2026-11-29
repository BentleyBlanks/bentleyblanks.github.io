"""Match the two sides of the game prop's buttstock to the photographed wood."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets


def FinishStockLacquer(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    coatInfo = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, coat = Texture(doc, views, coatInfo)
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    timber = 1 - Ramp(24, 88, orm[:, :, 2].astype('f'))
    exposed = timber * Ramp(116, 221, orm[:, :, 0].astype('f'))
    cheek = covered * Ramp(.073, .118, length) * (1 - Ramp(.229, .249, length))
    left = cheek * Ramp(.28, .84, -nx)
    right = cheek * Ramp(.29, .87, nx)

    # Keep the longitudinal grain and the dark impressions in the baked color.
    # Photo 20 shows a muted front shoulder and warmer wood toward the heel.
    front = np.exp(-((length - .127) / .037)**2 - ((up + .041) / .030)**2)
    upper = np.exp(-((length - .200) / .035)**2 - ((up + .024) / .031)**2)
    lower = np.exp(-((length - .223) / .030)**2 - ((up + .072) / .028)**2)
    leftTint = (front[..., None] * [-13, 3, 15]
                + upper[..., None] * [8, 1, -5]
                + lower[..., None] * [17, 4, -2])

    # Photo 61's shaded side retains warm red-brown wood at the heel. The
    # smoother forward cheek is less red and carries less pale varnish glare.
    rear = Ramp(.180, .228, length)
    middle = np.exp(-((length - .191) / .035)**2)
    lead = 1 - Ramp(.154, .189, length)
    rightTint = (rear[..., None] * [16, 6, -3]
                 + middle[..., None] * [5, 3, -5]
                 + lead[..., None] * [-10, 1, -5])

    rgb = color[:, :, :3].astype('f')
    tint = left[..., None] * leftTint + right[..., None] * rightTint
    weight = Resize(exposed, color)[..., None]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(rgb + weight * Resize(tint, color), 0, 255))

    flatCheek = right * (1 - Ramp(.24, .68, abs(ny))) * Ramp(.56, .94, nx)
    film = coat.copy()
    wash = Resize(exposed, coat) * Resize(flatCheek, coat)
    film[:, :, 0] = np.rint(coat[:, :, 0] * (1 - .43 * wash))
    images = BlendImage(doc, views, colorIndex, color, painted)
    images += BlendImage(doc, views, coatIndex, coat, film)

    doc['asset']['extras']['version'] = 'Type38_StockLacquer73'
    return {'images': sorted(images), 'referencePhotos': [20, 61]}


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
    assert doc['asset']['extras']['version'] == 'Type38_SightSteel72'
    manifest['stockLacquer'] = FinishStockLacquer(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
