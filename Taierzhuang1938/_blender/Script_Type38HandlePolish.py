"""Match photographed wear on the visible handle head and adjacent cover."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import HANDLE
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, RefineMicroNormal, Resize, SmoothColor
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COVER


BACKING = 'T38_435F2_VisualBackingRearEnd'


def PolishSteel(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, nz, bend = np.moveaxis(field, -1, 0)
    ao, roughness, alloy = np.moveaxis(orm[:, :, :3].astype('f'), -1, 0)
    grain = GrainNoise(843 * (side + length), 1017 * (up + .23 * length), 4663)
    patina = GrainNoise(275 * (side + length), 514 * up, 4819)
    solid = Ramp(145, 231, ao) * Ramp(171, 222, alloy)
    rgb = color[:, :, :3].astype('f')
    if part == HANDLE:
        # Repeated handling smooths the large end. Retain the stronger
        # directional finish of the neck and small patches on the edges.
        head = coverage * Ramp(.047, .068, side)
        touched = head * (.52 + .48 * Ramp(.15, .76, nx + .26 * ny))
        weight = Resize(touched, orm) * solid
        target = 132 + .47 * (roughness - 118) + Resize(17 * (patina - .5) + 9 * (grain - .5), orm)
        smooth = SmoothColor(color, Resize(coverage, color), 5.6)
        mixing = Resize(weight, color)[..., None]
        tint = np.array([95, 94, 90], dtype='f')
        revised = rgb + .43 * mixing * (smooth - rgb) + .13 * mixing * (tint - rgb)
        micro = .67
    elif part == COVER[1]:
        # Photos 69 and 72 show the broad worn side picking up a cool
        # reflection. Feather the polishing out before the edges.
        face = coverage * Ramp(.52, .88, nx) * (1 - Ramp(.23, .66, abs(nz)))
        face *= Ramp(-.224, -.186, length) * (1 - Ramp(-.129, -.102, length))
        crown = np.exp(-((ny - .28) / .48)**2)
        weight = Resize(face * crown * (1 - .7 * Ramp(.17, .48, bend)), orm) * solid
        target = 129 + Resize(13 * (patina - .5) + 10 * (grain - .5), orm)
        tint = np.array([123, 128, 129], dtype='f') + Resize(18 * (patina - .5), color)[..., None]
        revised = rgb + .58 * Resize(weight, color)[..., None] * (tint - rgb)
        micro = .56
    else:
        # This part's node rotates its local Y axis along the prop and its
        # local -Z axis upward. Restrict wear to the exposed corner.
        facet = coverage * Ramp(.0057, .0107, -length) * Ramp(.001, .007, side)
        facet *= Ramp(.026, .034, up) * (1 - Ramp(.040, .048, up))
        weight = Resize(facet, orm) * solid
        target = 126 + Resize(11 * (grain - .5), orm)
        tint = np.array([139, 143, 141], dtype='f') + Resize(16 * (patina - .5), color)[..., None]
        revised = rgb + .78 * Resize(weight, color)[..., None] * (tint - rgb)
        micro = .55

    updated = color.copy()
    updated[:, :, :3] = np.rint(np.clip(revised, 0, 255))
    maps = orm.copy()
    maps[:, :, 1] = np.rint(roughness + .61 * weight * (target - roughness))
    return (BlendImage(doc, views, colorIndex, color, updated)
            + BlendImage(doc, views, ormIndex, orm, maps)
            + RefineMicroNormal(doc, views, material, weight, micro))


def FinishHandlePolish(doc, views):
    images = []
    for part in (HANDLE, COVER[1], BACKING):
        images += PolishSteel(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_HandlePolish66'
    return {'images': sorted(set(images)), 'referencePhotos': [69, 72]}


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
    assert doc['asset']['extras']['version'] == 'Type38_CoverEdge65'
    manifest['handlePolish'] = FinishHandlePolish(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
