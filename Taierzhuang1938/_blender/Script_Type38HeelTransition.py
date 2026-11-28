"""Smooth the visible heel joint and calibrate its worn wood and blued steel."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, map_coordinates

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ReferenceFit import HEEL, STOCK, HeelTongue
from Script_Type38SeatFit import ColumnHeight, ShapeQuery, Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track


def SampleUpper(entry, side, length):
    source, (points, _, _) = entry
    scene, mesh = ShapeQuery(points, source[3])
    return ColumnHeight(scene, side, length, 1)


def FitHeelJoint(doc, views):
    side = np.linspace(-.0155, .0155, 193)
    length = np.linspace(.239, .2552, 271)
    ds, dz = side[1] - side[0], length[1] - length[0]
    stock = Track(doc, views, STOCK)
    oldCap = Track(doc, views, HEEL)
    wood = SampleUpper(stock, side[None, :], length[:, None])
    old = SampleUpper(oldCap, side[None, :], length[:, None])
    measured = SampleUpper(stock, side[None, :], np.array([.241, .2454])[:, None])
    assert np.isfinite(measured).all()
    grade = gaussian_filter1d(np.clip((measured[1] - measured[0]) / .0044, -.24, .13), 2.4)
    seat = gaussian_filter1d(measured[1], 2.2)

    def LowerCrown(points):
        result = points.copy()
        across, up, z = points.T
        predicted = np.interp(across, side, seat) + (z - .2454) * np.interp(across, side, grade)
        limit = predicted + .00023 + .00021 * Ramp(.247, .251, z)
        excess = np.maximum(0, up - limit)
        strength = Ramp(.243, .247, z) * (1 - Ramp(.2528, .2552, z))
        strength *= 1 - Ramp(.0102, .0150, np.abs(across))
        result[:, 1] -= .94 * strength * excess * Ramp(.00004, .00038, excess)
        return result

    moved = ApplyContour(doc, views, HEEL, LowerCrown)
    newCap = Track(doc, views, HEEL)
    cap = SampleUpper(newCap, side[None, :], length[:, None])
    before = np.fmax(wood, old)
    envelope = np.fmax(wood, cap)
    visible = np.isfinite(envelope)
    assert np.array_equal(np.isfinite(before), visible)

    # Blend the shading frame across the union of the two exterior surfaces.
    # Each UV island follows the same fitted crown while keeping its own chart.
    nearest = distance_transform_edt(~visible, return_indices=True, return_distances=False)
    filled = envelope[nearest[0], nearest[1]]
    filtered = gaussian_filter(filled, (.00058 / dz, .00046 / ds))
    dzSlope, dxSlope = np.gradient(filtered, dz, ds)
    shaded = {}
    for name, (source, (points, normals, tangents)) in ((STOCK, stock), (HEEL, newCap)):
        x, y, z = points.T
        uv = np.vstack(((z - length[0]) / dz, (x - side[0]) / ds))
        height = map_coordinates(filled, uv, order=1, mode='nearest')
        match = (1 - Ramp(.00019, .00124, np.abs(y - height))) * Ramp(.21, .73, normals[:, 1])
        match *= Ramp(.2442, .2472, z) * (1 - Ramp(.2519, .2541, z))
        match *= 1 - Ramp(.0088, .0139, np.abs(x))
        active = match > .001
        reference = Unit(np.column_stack((
            -map_coordinates(dxSlope, uv[:, active], order=1, mode='nearest'),
            np.ones(active.sum()),
            -map_coordinates(dzSlope, uv[:, active], order=1, mode='nearest'),
        )))
        norm = normals.copy()
        norm[active] = Unit(norm[active] + .79 * match[active, None] * (reference - norm[active]))
        tan = tangents.copy()
        tangent = tan[active, :3]
        tan[active, :3] = Unit(tangent - norm[active] * (tangent * norm[active]).sum(1, keepdims=True))
        Store(doc, views, source, (points, norm, tan))
        shaded[name] = int(active.sum())

    span = (abs(side) < .0081)
    join = (length[:-1] > .246) & (length[:-1] < .253)
    rise = lambda top: float(np.maximum(0, np.diff(top[:, span], axis=0)[join]).sum(0).mean())
    riseBefore, riseAfter = rise(before), rise(envelope)
    assert riseAfter < .66 * riseBefore and moved > 60, (riseBefore, riseAfter, moved)
    return {'movedCapVertices': moved, 'shadedVertices': shaded,
            'relativeCrownRise': round(riseAfter / riseBefore, 5),
            'surfaceSamples': int(visible.sum())}


def FinishJointTextures(doc, views, part):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    if part == HEEL:
        field, covered, _ = SurfaceAtlas(doc, views, primitive, orm.shape[:2][::-1],
                                         padding=3, indexSpan=indices)
    else:
        field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], indices)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    filmZone = covered * Ramp(.23, .73, ny) * Ramp(.239, .248, length)
    filmZone *= (1 - Ramp(.251, .255, length)) * (1 - Ramp(.0077, .0101, np.abs(side)))
    metallic = orm[:, :, 2].astype('f')
    oldRoughness = orm[:, :, 1].astype('f')
    joint = Resize(filmZone, orm) * Ramp(137, 213, metallic)
    if part == STOCK:
        tongue = 1 - Ramp(.82, .995, HeelTongue(side, length, photoHeel=True))
        joint *= Resize(tongue, orm)
    mottle = Resize(GrainNoise(416*side, 651*length, 2217)-.5, color)
    steelTint = np.array([91, 93, 88], dtype='f') + 9 * mottle[..., None]
    rgb = color[:, :, :3].astype('f')
    tinted = rgb + .60 * Resize(joint, color)[..., None] * (steelTint - rgb)

    ao = orm[:, :, 0].astype('f')
    pbr = orm.copy()
    pbr[:, :, 0] = np.rint(ao + .72 * joint * np.maximum(0, 227 - ao))
    pbr[:, :, 1] = np.rint(oldRoughness + .58 * joint * (111 - oldRoughness))
    pbr[:, :, 2] = np.rint(metallic + .49 * joint * (224 - metallic))
    images = []
    if part == STOCK:
        wood = 1 - Ramp(31, 121, metallic)
        top = covered * Ramp(.43, .87, ny)
        along = Ramp(.065, .112, length) * (1 - Ramp(.173, .205, length))
        nearSteel = Ramp(.188, .211, length)
        cheek = Ramp(.26, .83, np.abs(nx)) * np.exp(-((up+.031)/.057)**2)
        variation = GrainNoise(25 * length, 168 * (up + .30*side), 4731)
        amber = .065 * top * along + .024 * cheek * along * covered
        amber -= .071 * top * nearSteel
        tone = Resize(amber * (.74 + .46 * variation), color) * wood
        tinted[:, :, 1] = np.clip(tinted[:, :, 1] + rgb[:, :, 0] * tone, 0, 255)
        # Feather the cooler lacquer spill on the flat near the heel. Gloss
        # on the exposed shoulder stays available to the moving light.
        coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
        filmIndex, finish = Texture(doc, views, coat)
        film = finish.copy()
        haze = covered * Ramp(.084, .150, length) * (.49 + .51*variation) * cheek
        haze *= 1 - .89 * np.exp(-((up+.005)/.016)**2)
        local = Resize(haze, film) * Resize(wood, film)
        film[:, :, 0] = np.rint(film[:, :, 0] * (1 - .27 * local))
        images += BlendImage(doc, views, filmIndex, finish, film)
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(tinted, 0, 255))
    images += BlendImage(doc, views, colorIndex, color, painted)
    images += BlendImage(doc, views, ormIndex, orm, pbr)
    return images


def FinishHeelTransition(doc, views):
    fit = FitHeelJoint(doc, views)
    images = FinishJointTextures(doc, views, HEEL) + FinishJointTextures(doc, views, STOCK)
    doc['asset']['extras']['version'] = 'Type38_HeelTransition40'
    result = {'fit': fit, 'images': sorted(set(images))}
    print('Heel transition', result, flush=True)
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
    assert doc['asset']['extras']['version'] == 'Type38_PhotoExterior39'
    manifest['heelTransition'] = FinishHeelTransition(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
