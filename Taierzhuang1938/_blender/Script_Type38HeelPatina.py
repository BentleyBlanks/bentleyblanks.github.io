"""Round the visible heel junction and break up the stock's worn lacquer."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter, gaussian_filter1d

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38HeelReflectance import StockFrame
from Script_Type38HeelTransition import SampleUpper
from Script_Type38PhotoFinish import HEEL
from Script_Type38ReferenceFit import HeelInset
from Script_Type38SeatFit import STOCK, Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, ReadSample, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def FairHeel(doc, views):
    stock = Track(doc, views, STOCK)
    entry, (old, normals, tangents) = Track(doc, views, HEEL)
    lateral = np.linspace(-.0178, .0178, 241)
    sample = SampleUpper(stock, lateral[None, :], np.array([.240, .245])[:, None])
    if not np.isfinite(sample).all():
        raise ValueError('Missing upper stock surface beside the heel')
    crown = gaussian_filter1d(sample[1], 2.5)
    grade = gaussian_filter1d(np.clip((sample[1]-sample[0])/.005, -.20, .13), 3)
    x, y, z = old.astype('d').T
    height = np.interp(x, lateral, crown) + (z-.245)*np.interp(x, lateral, grade)
    sides = 1-Ramp(.0143, .0178, abs(x))
    near = sides * Band(.241, .247, .2518, .255, z)
    # Ease the exposed inner lip under the extrapolated wood crown. The two
    # coincident surfaces otherwise cast tiny shadows into the visible face.
    excess = y - height + .00029
    lower = .88 * near * .5*(excess + np.hypot(excess, .00009))
    faces = entry[3]
    before = old[faces].astype('d')
    oldArea = np.cross(before[:, 1]-before[:, 0], before[:, 2]-before[:, 0])
    valid = np.linalg.norm(oldArea, axis=1) > 1e-11
    for amount in (1., .72, .50, .32):
        points = old.copy()
        points[:, 1] -= amount*lower
        tri = points[faces].astype('d')
        area = np.cross(tri[:, 1]-tri[:, 0], tri[:, 2]-tri[:, 0])
        if np.all(np.sum(area[valid]*oldArea[valid], axis=1) > 0):
            break
    else:
        raise ValueError('Upper heel fairing reverses a triangle')

    crossSlope = np.interp(x, lateral, np.gradient(crown, lateral))
    crossSlope += (z-.245)*np.interp(x, lateral, np.gradient(grade, lateral))
    turn = Ramp(.250, .255, z)
    target = Unit(np.column_stack((-crossSlope, np.ones_like(y), .23+.65*turn-np.interp(x, lateral, grade))))
    weight = sides * Band(.240, .2465, .2523, .2549, z)
    weight *= Ramp(-.05, .60, normals[:, 1]) * (1-Ramp(.0014, .0045, abs(y-height)))
    active = weight > 0
    nz = normals.copy()
    nz[active] = Unit(normals[active] + weight[active, None]*(target-normals)[active])
    tangent = tangents.copy()
    tangent[active, :3] = Unit(tangent[active, :3] - nz[active] *
                               np.sum(tangent[active, :3]*nz[active], axis=1, keepdims=True))
    Store(doc, views, entry, (points, nz, tangent))
    return int(np.any(points != old, axis=1).sum())


def FilterScan(cache, name, radius):
    scan = ReadSample(cache, name).astype('f')
    return scan - gaussian_filter(scan, radius)


def ReadGrain(scan, u, v):
    h, w = scan.shape
    x, y = np.mod(u, 1)*w, np.mod(v, 1)*h
    left, top = x.astype('i') % w, y.astype('i') % h
    right, bottom = (left+1) % w, (top+1) % h
    fx, fy = x-np.floor(x), y-np.floor(y)
    return ((1-fy)*((1-fx)*scan[top,left]+fx*scan[top,right])
            + fy*((1-fx)*scan[bottom,left]+fx*scan[bottom,right]))


def DressHeelWood(doc, views, cache):
    primitive, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    coatIndex, coat = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    field, covered, _ = SurfaceAtlas(doc, views, primitive, color.shape[1::-1], padding=4, indexSpan=span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    across, along = HeelInset(side, length, True)
    across, along = across/.0035, along/.0035
    upper = covered * Ramp(.14, .67, ny) * Band(.152, .195, .249, .254, length)
    # A circular inside corner joins the straight inset to the outer rim.
    # Evaluate the same contour for pigment, metalness, AO and normal relief.
    sideGap = abs(across-.09)-1.53
    endGap = 3.76 - along - .075*np.maximum(0, abs(across)-2.3)**2
    radius = .84
    inside = radius - np.hypot(np.maximum(0, radius-sideGap), np.maximum(0, radius-endGap))
    junction = upper * Ramp(2.21, 2.76, along) * (1-Ramp(3.05, 3.62, abs(across)))
    newSteel = 1 - Ramp(-.022, .024, inside)
    alloy = orm[:, :, 2].astype('f')
    edge = np.exp(-(inside/.052)**2) * junction
    oldSteel = Ramp(35, 218, alloy)
    steel = junction * newSteel
    timber = (1 - oldSteel) * (1-steel)
    flank = covered * Band(.088, .126, .219, .249, length) * Ramp(.50, .88, abs(nx))
    area = np.maximum(upper, .37*flank) * timber * Ramp(98, 217, orm[:, :, 0].astype('f'))
    active = area > .001
    x, y, z = side[active], up[active], length[active]
    fleck = np.zeros_like(area)
    figure = np.zeros_like(area)
    rubbed = np.zeros_like(area)
    # Sample two decorrelated spatial bands. Long fibres follow the timber;
    # shorter torn pores interrupt their reflection in the handled patches.
    u = .401 + 2.63*x + 1.07*y + .002*np.sin(53*z)
    v = .273 + 2.13*z
    fibre = FilterScan(cache, 'grain', 14.)
    figure[active] = np.clip(ReadGrain(fibre, u, v)/19., -2.35, 2.35)
    pores = FilterScan(cache, 'pores', 5.)
    fleck[active] = np.clip(ReadGrain(pores, .638+3.07*x+1.53*y, .247+2.96*z)/17., -2.25, 2.25)
    aged = GrainNoise(92*z-13*x, 264*(x+.49*y), 5813)
    rubbed[active] = Ramp(.27, .83, aged + .15*figure[active] + .10*fleck[active])
    outside = Ramp(.90, 1.90, abs(across)) * upper
    colorShift = np.clip(.34*figure+.23*fleck+.20*(rubbed-.5), -.76, .72)
    rgb = color[:, :, :3].astype('f')
    newRgb = rgb + area[..., None]*(rgb*(np.exp(colorShift)[..., None]-1)
             + (outside*(.45+.80*rubbed))[..., None]*[31, 19, 9])
    oxidized = np.array([66., 70., 68.], dtype='f') + (8*figure+6*fleck)[..., None]
    seamColor = newRgb + steel[..., None]*(oxidized-newRgb)*(.30+.70*(1-oldSteel))[..., None]
    stain = color.copy()
    stain[:, :, :3] = np.rint(np.clip(seamColor*(1-.15*edge[..., None]), 0, 255))

    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    worn = np.clip(.55 + .23*fleck + .19*figure, 0, 1)
    timberRough = rough + area*(17*fleck+10*figure+18*(rubbed-.5))
    maps[:, :, 1] = np.rint(np.clip(timberRough+steel*(139+8*fleck-timberRough), 0, 255))
    maps[:, :, 2] = np.rint(alloy + steel*(239-alloy))
    ao = orm[:, :, 0].astype('f')
    maps[:, :, 0] = np.rint(np.clip((ao + steel*(233-ao))*(1-.22*edge), 0, 255))
    film = coat.copy()
    strength = coat[:, :, 0].astype('f')
    film[:, :, 0] = np.rint(np.clip((strength + area*(16-44*rubbed-21*worn))*(1-steel), 0, 255))
    film[:, :, 1] = np.rint(np.clip(coat[:, :, 1] + area*(17*fleck+9*(rubbed-.5)), 0, 255))

    relief = normal.copy()
    rows, cols, n, t, b = StockFrame(doc, views, field, upper*timber)
    z = fleck[rows, cols]; g = figure[rows, cols]
    uneven = np.column_stack((.095*g+.075*z, np.zeros_like(z), .105*z))
    prior = normal[rows, cols, :3].astype('f')/127.5-1
    amount = area[rows, cols, None]
    perturb = np.column_stack([np.sum(uneven*axis, axis=1) for axis in (t,b,n)])
    relief[rows, cols, :3] = np.rint(127.5*(1+Unit(prior+amount*perturb)))
    rows, cols, n, t, b = StockFrame(doc, views, field, steel)
    target = n.copy()
    target[:, 2] += .22 + .20*Ramp(3.4, 4.35, along[rows,cols])
    target = Unit(target)
    planar = np.column_stack([np.sum(target*axis, axis=1) for axis in (t,b,n)])
    prior = relief[rows,cols,:3].astype('f')/127.5-1
    relief[rows,cols,:3] = np.rint(127.5*(1+Unit(prior+steel[rows,cols,None]*(planar-prior))))
    images = []
    for index, old, new in ((colorIndex,color,stain),(ormIndex,orm,maps),
                            (coatIndex,coat,film),(normalIndex,normal,relief)):
        images += BlendImage(doc, views, index, old, new)
    return images


def FinishHeelPatina(doc, views, cache):
    moved = FairHeel(doc, views)
    images = DressHeelWood(doc, views, cache)
    doc['asset']['extras']['version'] = 'Type38_HeelPatina111'
    return {'images': sorted(set(images)), 'heelVertices': moved, 'referencePhotos': [20, 49, 50, 61]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_HeelReflectance110'
    manifest['heelPatina'] = FinishHeelPatina(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
