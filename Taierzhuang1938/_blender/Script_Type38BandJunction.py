"""Match the visible wood and steel transition around the middle band."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN, MIDDLE_BAND
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


def RoundBandCorners(doc, views):
    _, (points, _, _) = Track(doc, views, MIDDLE_BAND)
    bottom = points[:, 1].min()
    center = .5 * (points[:, 2].min() + points[:, 2].max())
    halfWidth = .5 * np.ptp(points[:, 2])

    def RoundCorners(vertices):
        result = vertices.copy()
        side, up, length = vertices.T
        tail = 1 - Ramp(bottom + .002, bottom + .0084, up)
        axialCorner = Ramp(.42, .94, abs(length - center) / halfWidth)
        underside = 1 - Ramp(.0070, .0140, abs(side))
        roll = tail * (.47 + .53 * underside) * axialCorner
        result[:, 2] -= .24 * roll * (length - center)
        result[:, 1] += .0007 * roll
        return result

    return ApplyContour(doc, views, MIDDLE_BAND, RoundCorners)


def AgeJunctionLacquer(doc, views, part):
    primitive, material, span = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    coatIndex, film = Texture(doc, views, coat)
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    left = Ramp(.26, .80, -nx)
    right = Ramp(.25, .81, nx)
    across = up + .23 * side
    fibres = GrainNoise(83 * length, 646 * across, 7419)
    deposit = GrainNoise(121 * length, 186 * across, 4097)
    bandFront = Ramp(-.710, -.658, length) * (1 - Ramp(-.614, -.597, length))
    bandRear = Ramp(-.620, -.602, length) * (1 - Ramp(-.571, -.523, length))
    aged = (.78 * left * bandFront + .84 * right * bandRear)
    aged *= Ramp(.20, .78, .76 * deposit + .24 * fibres)
    amber = (.57 * left * bandRear + .63 * right * bandFront)
    amber *= .42 + .58 * fibres
    # The exposed part of the worn recess in photo 7 reaches into the
    # middle of the side panel. Keep the dark patch inside that footprint.
    hollowRadius = np.hypot((up - .0208) / .0074, (length + .5980) / .0066)
    scoop = left * (1 - Ramp(.44, 1.05, hollowRadius)) if part == STOCK else np.zeros_like(aged)
    seam = left * bandRear * np.exp(-((up - .0341) / .0020)**2)
    groove = Ramp(-.476, -.444, length) * (1 - Ramp(-.268, -.222, length))
    shoulder = groove * right * Ramp(.0308, .0330, up) * (1 - Ramp(.036, .040, up))
    shoulder *= Ramp(.84, 1.14, GrooveProfile(up, length))

    timber = 1 - Ramp(23, 88, orm[:, :, 2].astype('f'))
    air = Ramp(124, 225, orm[:, :, 0].astype('f'))
    visible = Resize(coverage, orm) * timber
    oldFilm = Resize(np.maximum(aged, .65 * seam), orm) * visible * air
    warm = Resize(amber, orm) * visible * air * (1 - .8 * oldFilm)
    edge = Resize(shoulder, orm) * visible * air
    hollow = Resize(scoop, orm) * visible
    rgb = color[:, :, :3].astype('f')
    grade = 1 - (Resize(oldFilm, color)[..., None] * [.40, .43, .31]
                 + Resize(hollow, color)[..., None] * [.35, .37, .28])
    grade += (Resize(warm, color)[..., None] * [.14, .07, -.16]
              + Resize(edge, color)[..., None] * [.055, -.055, -.13])
    colored = color.copy()
    colored[:, :, :3] = np.rint(np.clip(rgb * grade, 0, 255))

    maps = orm.copy()
    maps[:, :, 0] = np.rint(orm[:, :, 0] * (1 - .13 * hollow))
    rough = orm[:, :, 1].astype('f')
    maps[:, :, 1] = np.rint(np.clip(rough + 34 * oldFilm + 19 * hollow - 8 * warm, 0, 255))
    varnish = film.copy()
    settled = Resize(oldFilm, film)
    polish = Resize(warm * Resize(Ramp(.18, .65, ny), orm), film)
    varnish[:, :, 0] = np.rint(film[:, :, 0] * (1 - .45 * settled - .25 * Resize(hollow, film)))
    varnish[:, :, 1] = np.rint(np.clip(film[:, :, 1].astype('f') + 37 * settled
                                      + 18 * Resize(hollow, film) - 11 * polish, 0, 255))
    return (BlendImage(doc, views, colorIndex, color, colored)
            + BlendImage(doc, views, ormIndex, orm, maps)
            + BlendImage(doc, views, coatIndex, film, varnish)
            + RefineMicroNormal(doc, views, material, .72 * oldFilm, 1.))


def FinishBandSatin(doc, views):
    primitive, material, span = Surface(doc, MIDDLE_BAND)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, _, nz, _ = np.moveaxis(field, -1, 0)
    alloy = Ramp(138, 218, orm[:, :, 2].astype('f'))
    air = Ramp(127, 230, orm[:, :, 0].astype('f'))
    face = Resize(coverage * Ramp(.28, .86, abs(nx)) * (1 - Ramp(.19, .72, abs(nz))), orm) * air * alloy
    turn = BevelMask(field, coverage > .9, False, False)
    edge = Resize(turn * coverage * Ramp(.20, .72, abs(nx)), orm) * air * alloy
    wear = Resize(GrainNoise(1157 * length, 640 * (up + .24 * side), 1139), orm)
    weather = Resize(GrainNoise(232 * length, 318 * (up + .18 * side), 9941), orm)
    rgb = color[:, :, :3].astype('f')
    grain = Resize(15 * (weather - .5) + 8 * (wear - .5), color)
    satin = np.array([70, 69, 64], dtype='f') + grain[..., None]
    polished = np.array([109, 106, 98], dtype='f') + grain[..., None]
    tinted = rgb + .45 * Resize(face, color)[..., None] * (satin - rgb)
    tinted += .40 * Resize(edge, color)[..., None] * (polished - tinted)
    colored = color.copy()
    colored[:, :, :3] = np.rint(np.clip(tinted, 0, 255))
    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    satinRough = rough + .59 * face * (136 + 16 * (weather - .5) - rough)
    maps[:, :, 1] = np.rint(satinRough - .55 * edge * np.maximum(0, satinRough - 82))
    return (BlendImage(doc, views, index, color, colored)
            + BlendImage(doc, views, ormIndex, orm, maps)
            + RefineMicroNormal(doc, views, material, .47 * face + .30 * edge, 1.))


def FinishBandJunction(doc, views):
    rounded = RoundBandCorners(doc, views)
    images = FinishBandSatin(doc, views)
    for part in (STOCK, CROWN):
        images += AgeJunctionLacquer(doc, views, part)
    doc['asset']['extras']['version'] = 'Type38_BandJunction54'
    result = {'roundedVertices': rounded, 'images': sorted(set(images))}
    print('Band junction', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_WoodColor53'
    manifest['bandJunction'] = FinishBandJunction(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
