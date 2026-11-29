"""Match the worn lacquer and the rounded steel edge at the visible heel."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ReferenceFit import STOCK, HeelInset, HeelTongue
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets


def FinishHeelLacquer(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    pbr = material['pbrMetallicRoughness']
    coat = material['extensions']['KHR_materials_clearcoat']
    colorIndex, color = Texture(doc, views, pbr['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    filmIndex, film = Texture(doc, views, coat['clearcoatTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    ao, roughness, metallic = np.moveaxis(orm[:, :, :3].astype('f'), -1, 0)
    air = Ramp(135, 229, ao)
    wood = 1 - Ramp(24, 86, metallic)
    top = covered * Ramp(.46, .91, ny) * Ramp(.102, .133, length)
    top *= 1 - Ramp(.232, .247, length)
    figure = GrainNoise(51 * length, 184 * side, 6417)

    # Photo 49 shows a concentrated polished patch surrounded by old satin
    # lacquer. Fade the gloss to the shoulders and just ahead of the inlay.
    spine = np.exp(-((side + .0012) / .0084)**2)
    polish = spine * np.exp(-((length - .177) / .024)**2)
    satin = Resize(top * (1 - .95 * polish) * (.76 + .24 * figure), film)
    satin *= Resize(wood * air, film)
    revisedFilm = film.copy()
    revisedFilm[:, :, 0] = np.rint(film[:, :, 0] * (1 - .61 * satin))
    revisedFilm[:, :, 1] = np.rint(np.minimum(255, film[:, :, 1] + 43 * satin))

    # Soften the overly pale wood immediately before the steel. This stain
    # remains visible in diffuse light and does not encode a reflection.
    ahead = top * Ramp(.178, .209, length) * (1 - Ramp(.220, .239, length))
    agedWood = Resize(ahead * (.74 + .26 * figure), color) * Resize(wood * air, color)
    base = color[:, :, :3].astype('f')
    adjusted = base * (1 - agedWood[..., None] * [.16, .18, .12])

    # Photo 50 has a short worn silver edge around the round end, with a
    # darker bend toward the plate. Restrict it to the mapped steel surface.
    profile = HeelTongue(side, length, True)
    across, along = HeelInset(side, length, True)
    inset = 1 - Ramp(.0028, .0044, np.hypot(across, along))
    leading = 1 - Ramp(.224, .237, length)
    bevel = np.exp(-((profile - .81) / .18)**2) * leading
    steel = covered * Ramp(.36, .84, ny) * (1 - Ramp(.91, 1.02, profile))
    steel *= Ramp(.210, .222, length) * (1 - Ramp(.239, .249, length)) * (1 - .84 * inset)
    wear = Resize(steel * (.32 + .68 * bevel), orm) * Ramp(154, 222, metallic) * air
    flecks = Resize(GrainNoise(1160 * side, 1250 * length, 6443) - .5, color)
    adjusted += Resize(wear, color)[..., None] * (np.array([26, 27, 25]) + 11 * flecks[..., None])
    revisedColor = color.copy()
    revisedColor[:, :, :3] = np.rint(np.clip(adjusted, 0, 255))
    revisedOrm = orm.copy()
    revisedOrm[:, :, 1] = np.rint(np.maximum(0, roughness - 15 * wear))

    images = (BlendImage(doc, views, filmIndex, film, revisedFilm)
              + BlendImage(doc, views, ormIndex, orm, revisedOrm)
              + BlendImage(doc, views, colorIndex, color, revisedColor))
    doc['asset']['extras']['version'] = 'Type38_HeelLacquer64'
    return {'images': sorted(set(images)), 'referencePhotos': [49, 50]}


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
    assert doc['asset']['extras']['version'] == 'Type38_WoodTone63'
    manifest['heelLacquer'] = FinishHeelLacquer(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
