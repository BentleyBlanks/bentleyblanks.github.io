"""Match the visible wood lacquer under both close and diffuse light."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets


def AdjustWoodLacquer(doc, views, part):
    primitive, material, span = Surface(doc, part)
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    layers = material['extensions']
    specular = layers['KHR_materials_specular']
    warm = [1., .64, .15] if part == STOCK else [1., .70, .24]
    # The amber substrate tints its dielectric response. The clearcoat
    # continues to give the strongest pale glints along the curved edges.
    specular['specularColorFactor'] = warm
    coatIndex, coat = Texture(doc, views, layers['KHR_materials_clearcoat']['clearcoatTexture'])
    timber = 1 - Ramp(23, 91, orm[:, :, 2].astype('f'))
    bevel = BevelMask(field, covered > .90, True, False)
    broad = covered * (.72 + .28 * Ramp(.18, .81, abs(nx) + .30 * ny))
    broad *= 1 - .58 * bevel
    wash = Resize(broad, coat) * Resize(timber, coat)
    film = coat.copy()
    film[:, :, 0] = np.rint(coat[:, :, 0] * (1 - .31 * wash))
    images = BlendImage(doc, views, coatIndex, coat, film)

    if part == STOCK:
        index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
        left = Ramp(.25, .82, -nx)
        right = Ramp(.26, .85, nx)
        sides = left + right
        fore = Ramp(-.947, -.886, length) * (1 - Ramp(-.729, -.656, length))
        heel = Ramp(.065, .111, length) * (1 - Ramp(.224, .249, length))
        wrist = Ramp(-.252, -.211, length) * (1 - Ramp(-.080, -.036, length))
        groove = Ramp(-.498, -.442, length) * (1 - Ramp(-.269, -.223, length))
        yellowLip = right * groove * Ramp(.027, .034, up) * (1 - Ramp(.039, .043, up))
        gain = ((fore * sides)[..., None] * [.072, .022, 0]
                + (heel * left)[..., None] * [.052, -.013, 0]
                + (wrist * left)[..., None] * [.046, .005, 0]
                + yellowLip[..., None] * [-.052, -.053, 0])
        openWood = timber * Ramp(126, 230, orm[:, :, 0].astype('f'))
        strength = Resize(openWood, color)[..., None]
        rgb = color[:, :, :3].astype('f')
        adjusted = color.copy()
        adjusted[:, :, :3] = np.rint(np.clip(
            rgb * (1 + strength * Resize(gain * covered[..., None], color)), 0, 255))
        images += BlendImage(doc, views, index, color, adjusted)
    return images, warm


def FinishWoodLacquer(doc, views):
    images = []
    tint = {}
    for part in (STOCK, CROWN):
        edited, tint[part] = AdjustWoodLacquer(doc, views, part)
        images += edited
    doc['asset']['extras']['version'] = 'Type38_WoodLacquer59'
    result = {'images': sorted(set(images)), 'substrateReflection': tint}
    print('Wood lacquer', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_TailWear58'
    manifest['woodLacquer'] = FinishWoodLacquer(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
