"""Refine the right groove's rounded returns, wood grain, and worn finish."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter, map_coordinates

from Script_Type38AlbumFinish import GrooveProfile, Surface, Texture
from Script_Type38AmbientOcclusion import OcclusionScene, TraceOcclusion, WoodCavity
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN
from Script_Type38SeatFit import ColumnHeight, ShapeQuery, STOCK, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, Sample, SaveType38Assets, SurfaceAtlas, VarnishTraces, WoodUseDents
from Script_Type38TailProfile import Track
from Script_Type38WoodFigure import LocalMean, RegisteredScans


def RoundGrooveReturns(doc, views):
    entry, (points, _, _) = Track(doc, views, STOCK)
    scene, held = ShapeQuery(points[:, [1, 0, 2]], entry[3])
    y = np.linspace(.012, .039, 142)
    z = np.linspace(-.488, -.222, 643)
    raw = ColumnHeight(scene, y[:, None], z[None, :], 1)
    good = np.isfinite(raw)
    surface = np.nan_to_num(raw, nan=0)
    support = good.astype('f')

    def Smooth(sigma):
        return gaussian_filter(surface, sigma) / np.maximum(.002, gaussian_filter(support, sigma))

    inside = gaussian_filter(support, (4.1, 10.2))
    change = (Smooth((4.1, 10.2)) - Smooth((.63, 1.08))) * Ramp(.83, .999, inside) * good
    dy, dz = y[1] - y[0], z[1] - z[0]

    def EaseEnds(vertices):
        result = vertices.copy()
        side, up, length = vertices.T
        position = np.vstack(((up-y[0])/dy, (length-z[0])/dz))
        delta = map_coordinates(change, position, order=1, mode='constant', cval=0)
        profile = GrooveProfile(up, length)
        rim = (1-Ramp(.97, 1.35, profile))*Ramp(.34, .73, profile)
        ends = 1 - Ramp(-.446, -.417, length) + Ramp(-.293, -.256, length)
        mask = Ramp(.010, .017, side)*rim*ends
        result[:, 0] += .87*mask*delta
        return result

    return ApplyContour(doc, views, STOCK, EaseEnds)


def GrooveContactDelta(repo, doc, views, oldViews, oldField, field, active, size):
    exposure = []
    for buffers, atlas in ((oldViews, oldField), (views, field)):
        scene, groups, held = OcclusionScene(repo, doc, buffers)
        exposure.append(TraceOcclusion(scene, atlas[active, :3], atlas[active, 3:6], groups, 0,
                                       sampleCount=88, distanceLimit=.014, bias=.00024,
                                       faceDirections=atlas[active, 7:10]))
    delta = np.zeros_like(active, dtype='f')
    delta[active] = np.clip(exposure[1] - exposure[0], -.18, .18)
    return cv2.resize(cv2.GaussianBlur(delta, (0, 0), .72), size)


def FinishGrooveLacquer(repo, doc, views, oldViews, scans):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    filmIndex, film = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    size = orm.shape[:2][::-1]
    ratio = min(1, 1480 / max(size))
    grid = tuple(round(axis*ratio) for axis in size)
    field, covered, valid = SurfaceAtlas(doc, views, primitive, grid, padding=4,
                                        indexSpan=span, faceDirections=True)
    side, up, length, nx, _, _, _ = np.moveaxis(field[:, :, :7], -1, 0)
    profile = GrooveProfile(up, length)
    right = covered * Ramp(.21, .72, nx) * Ramp(.007, .014, side)
    zone = right * (1 - Ramp(1.16, 1.45, profile))
    ends = 1 - Ramp(-.444, -.416, length) + Ramp(-.295, -.265, length)
    roll = zone * ends * np.exp(-((profile - .92) / .27)**2)
    floor = zone * (1 - Ramp(.61, .95, profile))
    timber = 1 - Ramp(26, 92, orm[:, :, 2].astype('f'))
    air = Ramp(125, 230, orm[:, :, 0].astype('f'))

    # The right groove is part of the same wood. Register fibre direction,
    # pore relief and lacquer scatter to one longitudinal scan projection.
    u = .237 + 2.25*side + 1.63*up + .0035*np.sin(9*length)
    v = .145 + .69*(length + .91)
    grain = Sample(scans['grain'], u, v)
    grainBody = Sample(scans['body'], u, v)
    carrier = Sample(scans['carrier'], u, v)
    fibres = np.clip((grain-grainBody)/22, -1, 1)
    ribbons = np.clip((grainBody-carrier)/19, -1, 1)
    pores = (Sample(scans['pores'], u, v) - 128)/127
    satin = (Sample(scans['gloss'], u, v) - 128)/127
    dent, chipped, _ = WoodUseDents(side, up, length, nx, fibres, False)
    scratch, loss = VarnishTraces(length, up, True)
    preserved = np.maximum.reduce((dent, chipped, scratch, loss))
    signal = Resize(floor * (1 - .91*preserved), orm) * timber
    finish = signal * (.58 + .42*air)

    rgb = color[:, :, :3].astype('f')
    mean = LocalMean(rgb, Resize(Resize(covered, orm)*timber*air, color), 26., 77.)
    tone = Resize(.087*ribbons + .067*fibres + .035*pores, color)
    recessed = mean * (1 + tone[..., None]) * [.938, .925, .965]
    shaded = rgb + .67*Resize(finish, color)[..., None]*(recessed - rgb)
    lip = zone * Ramp(.028, .0345, up) * Ramp(.79, 1.15, profile)
    lipWeight = Resize(Resize(lip, orm)*timber*air, color)
    shaded *= 1 - lipWeight[..., None] * [.050, .091, .091]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(shaded, 0, 255))

    glaze = film.copy()
    baseFilm = Resize(finish, film)
    polish = Resize(Resize(roll, orm)*timber*air, film)
    glaze[:, :, 0] = np.rint(np.clip(film[:, :, 0]*(1 - .21*baseFilm)
        + 19*polish*(1-Ramp(143, 218, film[:, :, 0].astype('f'))), 0, 255))
    glaze[:, :, 1] = np.rint(np.clip(film[:, :, 1].astype('f')
        + baseFilm*Resize(21 + 9*satin, film) - 30*polish, 0, 255))

    relief = Resize(.56*pores + .45*fibres + .24*ribbons, normal)
    dv, du = np.gradient(cv2.GaussianBlur(relief, (0, 0), .55))
    strength = Resize(finish, normal)
    use = strength > .003
    vectors = normal[use, :3].astype('f')/127.5 - 1
    vectors[:, :2] *= 1 - .73*strength[use, None]
    vectors[:, 0] -= .68*du[use]*strength[use]
    vectors[:, 1] += .68*dv[use]*strength[use]
    newNormal = normal.copy()
    newNormal[use, :3] = np.rint(np.clip((Unit(vectors)+1)*127.5, 0, 255))

    oldField, _, oldValid = SurfaceAtlas(doc, oldViews, primitive, grid, padding=0,
                                         indexSpan=span, faceDirections=True)
    active = valid & oldValid & (zone*ends > .004)
    contact = GrooveContactDelta(repo, doc, views, oldViews, oldField, field, active, size)
    cavities = [WoodCavity(Resize(layer[:, :, :3], orm), orm, 0) for layer in (normal,newNormal)]
    reliefRatio = np.clip(cavities[1]/np.maximum(.12,cavities[0]), .82, 1.20)
    occlusion = (orm[:, :, 0].astype('f') + 208*contact*timber)*(1 + finish*(reliefRatio-1))
    maps = orm.copy()
    maps[:, :, 0] = np.rint(np.clip(occlusion, 0, 255))
    maps[:, :, 1] = np.rint(np.clip(orm[:, :, 1].astype('f') + 12*finish, 0, 255))
    images = (BlendImage(doc, views, colorIndex, color, painted)
              + BlendImage(doc, views, ormIndex, orm, maps)
              + BlendImage(doc, views, filmIndex, film, glaze)
              + BlendImage(doc, views, normalIndex, normal, newNormal))
    return images, int(active.sum())


def WarmCrownBesideGroove(doc, views):
    primitive, material, span = Surface(doc, CROWN)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    filmIndex, film = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    # In photo 67 the right crown beside the groove has a broad honey-coloured
    # patch. Feather it into the older darker lacquer at both ends.
    window = Ramp(-.540, -.480, length) * (1 - Ramp(-.413, -.391, length))
    right = Ramp(.14, .72, nx + .22*np.maximum(0, ny)) * Ramp(.002, .009, side)
    ageing = .86 + .14*GrainNoise(67*length, 410*(up + .19*side), 1649)
    mask = covered * window * right * ageing
    timber = 1 - Ramp(23, 91, orm[:, :, 2].astype('f'))
    exposure = .28 + .72*Ramp(132, 225, orm[:, :, 0].astype('f'))
    lacquer = Resize(mask, orm)*timber*exposure
    rgb = color[:, :, :3].astype('f')
    visibleWood = Resize(((orm[:, :, 1] > 0) & (orm[:, :, 2] <= 50)).astype('f'), color) > .96
    undertone = rgb[visibleWood].mean(axis=0)
    amount = Resize(lacquer, color)
    redLift = .37*amount*rgb[:, :, 0]
    greenLift = .66*amount*rgb[:, :, 1]
    # Keep the underlying wood's blue-to-red balance as the local patch warms.
    blueLift = redLift * (undertone[2]/undertone[0])
    shaded = rgb + np.dstack((redLift, greenLift, blueLift))
    tinted = color.copy()
    tinted[:, :, :3] = np.rint(np.clip(shaded, 0, 255))
    finish = film.copy()
    polish = Resize(lacquer, film)
    finish[:, :, 0] = np.rint(film[:, :, 0]*(1 - .06*polish))
    finish[:, :, 1] = np.rint(np.clip(film[:, :, 1].astype('f') + 12*polish, 0, 255))
    return (BlendImage(doc, views, index, color, tinted)
            + BlendImage(doc, views, filmIndex, film, finish))


def FinishGroove(repo, doc, views, cache):
    oldViews = views.copy()
    vertices = RoundGrooveReturns(doc, views)
    images, samples = FinishGrooveLacquer(repo, doc, views, oldViews, RegisteredScans(cache))
    images += WarmCrownBesideGroove(doc, views)
    doc['asset']['extras']['version'] = 'Type38_GrooveFinish61'
    result = {'vertices': vertices, 'aoSamples': samples, 'images': sorted(set(images))}
    print('Groove finish', result, flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    repo = Path(__file__).resolve().parents[2]
    parser.add_argument('--cache', type=Path, default=repo/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_HeelWear60'
    manifest['grooveFinish'] = FinishGroove(repo, doc, views, args.cache)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
