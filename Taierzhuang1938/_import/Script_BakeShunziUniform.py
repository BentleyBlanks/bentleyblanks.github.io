"""Match Shunzi's uniform to the accepted V6 character sheets.

The current skinning and decoded skin texels are retained. Original cloth
detail is registered from the front garment sheet, with the full-size side,
back and front sheets supplying panels, nape and puttees. A separate, physical
yarn and seam relief bake produces the tangent normal and roughness.
"""
import argparse
import io
import json
from pathlib import Path
import subprocess

import cv2
import numpy as np
from PIL import Image
from scipy.interpolate import RBFInterpolator
from scipy.spatial.transform import Rotation

from Script_BakeShunziAtlas import Raster, ReadRgb, Smooth
from Script_BuildShunziReference import (
    Decode, Describe, Encode, GeometryOnly, Hash, Job, MODEL, MODELS, PROJECT,
    Prepare, REFS, REPO, REPORT, SetGeometry, SetImages, SourceData, View,
)


BASE_REVISION = 'fa72188aafb1d6d755a6b9327823220e2fb38c83'
DEFAULT_WORK = REPO / 'tmp/ShunziCloth'
LUMA = np.array([.2126, .7152, .0722], dtype='float32')


def GitAsset(relative):
    return subprocess.check_output(['git', '-C', str(REPO), 'show', f'{BASE_REVISION}:{PROJECT.name}/{relative}'])


def LoadUniform(source, segmentation):
    doc, _, model = SourceData(source)
    rig = doc['nodes'][doc['scenes'][doc['scene']]['nodes'][0]]
    rotation = Rotation.from_quat(rig['rotation']).as_matrix()
    transform = rotation @ np.diag(rig['scale'])
    points = (model['POSITION'] @ transform.T).astype('float32')
    normals = (model['NORMAL'] @ rotation.T).astype('float32')
    count = len(segmentation['PART'])
    prefix = points[:count]
    if len(points) != 52100 or len(model['TRIS']) != 61703 or np.max(np.linalg.norm(prefix - segmentation['WORLD'], axis=1)) > .022:
        raise ValueError('Uniform segmentation must match the frozen game mesh')
    # V6 appended 5,062 rigid face vertices, then five corners closing a chest pocket.
    parts = np.concatenate([segmentation['PART'], np.ones(5062, dtype='uint8'), np.zeros(5, dtype='uint8')])
    if not (parts[model['TRIS']] == parts[model['TRIS'][:, :1]]).all():
        raise ValueError('An atlas face crosses a source part boundary')
    return {**model, 'PART': parts, 'WORLD': points, 'WORLD_NORMAL': normals}


def LoadImage(doc, binary, index):
    source = View(doc, binary, doc['images'][index]['bufferView'])
    with Image.open(io.BytesIO(source)) as image:
        return np.array(image.convert('RGB'))


def Gaussian(image, sigma):
    return cv2.GaussianBlur(image, (0, 0), sigma)


def SubjectMask(image):
    luminance = image @ LUMA
    silhouette = np.uint8((luminance < .84) & (image.min(axis=2) < .79))
    _, regions, stats, _ = cv2.connectedComponentsWithStats(silhouette)
    main = np.argmax(stats[1:, cv2.CC_STAT_AREA]) + 1
    return np.uint8(regions == main)


def MaskedBlur(image, mask, sigma):
    return Gaussian(image * mask, sigma) / np.maximum(Gaussian(mask, sigma), .001)


def Sample(image, x, y):
    # Vectorised bilinear sampling works for atlas row bands larger than OpenCV's
    # 32k remap dimension limit. Values outside the photograph receive no weight.
    ix = np.floor(x).astype('int32').clip(0, image.shape[1] - 2)
    iy = np.floor(y).astype('int32').clip(0, image.shape[0] - 2)
    tx = (x - ix).clip(0, 1)
    ty = (y - iy).clip(0, 1)
    if image.ndim == 3:
        tx, ty = tx[:, None], ty[:, None]
    return ((1 - ty) * ((1 - tx) * image[iy, ix] + tx * image[iy, ix + 1])
            + ty * ((1 - tx) * image[iy + 1, ix] + tx * image[iy + 1, ix + 1]))


def ScreenRaster(model, u, v, depth, width, height):
    uv = np.column_stack([u, v])
    z = np.full((height, width), -2., dtype='float32')
    for corners in model['TRIS']:
        a, b, c = uv[corners]
        low = np.maximum(0, np.floor(np.minimum(np.minimum(a, b), c)).astype(int))
        high = np.minimum([width, height], np.ceil(np.maximum(np.maximum(a, b), c)).astype(int) + 1)
        x0, y0 = low
        x1, y1 = high
        if x0 >= x1 or y0 >= y1:
            continue
        e, f = b - a, c - a
        determinant = e[0] * f[1] - e[1] * f[0]
        if abs(determinant) < 1e-5:
            continue
        x = np.arange(x0, x1)[None, :] - a[0]
        y = np.arange(y0, y1)[:, None] - a[1]
        s = (x * f[1] - y * f[0]) / determinant
        t = (e[0] * y - e[1] * x) / determinant
        r = 1 - s - t
        value = r * depth[corners[0]] + s * depth[corners[1]] + t * depth[corners[2]]
        old = z[y0:y1, x0:x1]
        passing = (np.minimum(np.minimum(r, s), t) >= -2e-5) & (value > old)
        old[passing] = value[passing]
    return z


# Pixel registration on the approved sheets. Y levels are the waist, jacket,
# shoulder and cuffs measured on the bound mesh. The garment insert is nudged
# at the sleeve ends because its sleeve silhouette is a few pixels lower.
REGISTRATION = {
    'body': (1029., 1162., 1972., 1132.),
    'front': (768., 754., 1743., 769.),
    'back': (767., 757., 1743., 768.),
    'side': (772., 757., 1743., 769.),
}


# Each row is an observed point on the current mesh's unlit image paired with
# the corresponding point on a V6 photograph, in that photograph's pixels.
# The controls follow the collar, buttons, pocket corners, cuffs and hems.
SHEET_CONTROLS = {
    'body': (
        (275,365,274,350),(805,355,804,344),(820,510,820,498),
        (832,366,829,355),(961,362,959,353),(848,526,849,513),(934,521,931,509),
        (891,404,890,397),(1026,272,1024,267),(1028,383,1025,375),
        (1028,506,1025,494),(1026,628,1023,612),(1029,742,1025,730),
        (1093,364,1089,353),(1227,364,1219,353),(1110,528,1108,513),(1206,525,1200,512),
        (1163,403,1159,395),(1124,320,1120,310),(1196,320,1186,309),
        (1125,359,1121,349),(1197,358,1187,347),
        (806,728,809,716),(930,728,930,716),(844,793,844,782),(919,790,916,781),
        (810,946,810,934),(937,949,936,937),(1145,727,1145,715),(1267,733,1266,721),
        (1204,799,1204,785),(1146,797,1144,785),(1270,946,1270,935),(1150,950,1150,938),
        (776,981,771,966),(1030,1002,1022,986),(1288,982,1280,965),
        (827,1288,819,1280),(915,1294,918,1286),(810,1431,802,1429),(889,1451,889,1437),
        (1218,1173,1206,1162),(1266,1246,1259,1237),
        (842,1530,842,1530),(1225,1538,1225,1534),(827,1822,827,1822),(1211,1830,1211,1830),
        (1480,411,1480,401),(1589,303,1601,289),(1713,309,1720,295),
        (1584,375,1598,361),(1706,384,1710,371),
        (1765,418,1769,403),(1871,425,1877,410),(1897,323,1903,309),(1896,452,1892,439)
    ),
    'back': (
        (620,575,610,570),(910,576,916,569),(638,683,628,686),(906,684,915,689),
        (770,553,765,549),(771,700,764,699),(772,854,765,852),(772,1029,768,1041),
        (601,1046,592,1055),(767,1049,765,1065),(937,1050,957,1058),
        (605,1070,592,1080),(769,1074,769,1084),(936,1072,948,1084),
        (326,683,328,683),(377,658,380,659),(1211,701,1213,702)
    ),
    'side': (
        (803,550,809,548),(726,626,731,625),(881,699,884,698),
        (746,727,751,728),(794,773,802,772),(789,885,803,885),
        (681,893,679,893),(762,894,773,894),(695,929,719,931),
        (755,1038,759,1040),(779,1049,805,1052),
        (672,1078,660,1067),(882,1065,892,1068),(792,1248,793,1248)
    ),
}


def Alignment(view, width, height):
    rows = np.asarray(SHEET_CONTROLS.get(view, ()), dtype='float32')
    if not len(rows):
        return None
    unit = np.array([width, height])
    neutral = np.array([[.01,.02],[.50,.015],[.99,.02],[.015,.49],[.985,.49],
                        [.02,.96],[.50,.985],[.98,.96]], dtype='float32')
    controls = np.vstack([rows[:, :2] / unit, neutral])
    displacement = np.vstack([rows[:, 2:] - rows[:, :2], np.zeros_like(neutral)])
    surface = RBFInterpolator(controls, displacement, smoothing=4e-5)
    tx, ty = np.meshgrid(np.linspace(0,1,161),np.linspace(0,1,161))
    offsets = surface(np.column_stack((tx.ravel(),ty.ravel()))).reshape(161,161,2).astype('float32')
    return offsets


def Align(u, v, warp, width, height):
    if warp is None:
        return u, v
    coordinates = Sample(warp,u*160/(width-1),v*160/(height-1))
    # The registration measures small cloth shifts. This guard keeps the
    # spline stable beyond the body's trace, around isolated fingers and tips.
    return u+np.clip(coordinates[:,0],-29,29), v+np.clip(coordinates[:,1],-23,23)




def Project(view, x, y, z, nx=None, nz=None):
    cx, sx, cy, sy = REGISTRATION[view]
    if view == 'side':
        return cx - sx * z, cy - sy * y, x, nx
    if view == 'back':
        return cx - sx * x, cy - sy * y, -z, -nz if nz is not None else None
    u, v = cx + sx * x, cy - sy * y
    if view == 'body':
        v += 6 * Smooth(.36, .73, np.abs(x))
    return u, v, z, nz


def Sheet(file, view, model):
    rgb = ReadRgb(file).astype('float32') / 255
    height, width = rgb.shape[:2]
    mask = SubjectMask(rgb)
    clear = cv2.distanceTransform(mask, cv2.DIST_L2, 3)
    luma = rgb @ LUMA
    edge = MaskedBlur(luma, mask, .78)
    small = MaskedBlur(luma, mask, 2.15)
    medium = MaskedBlur(luma, mask, 7.0)
    broad = MaskedBlur(luma, mask, 26.)
    # Bring down low-frequency studio falloff. Retain the dust, mends, exposed
    # fibres on raised folds and the cloth's original cool/warm pigment changes.
    correction = np.clip((.419 / np.maximum(broad, .16)) ** .18, .88, 1.19)
    dye = np.clip(rgb * correction[:, :, None], 0, 1)
    relief = (.40 * (luma - edge) + .96 * (edge - small)
              + .80 * (small - medium) + .23 * (medium - broad))
    u, v, depth, _ = Project(view, *model['WORLD'].T)
    # Half-size depth resolves fold occlusion without baking light or skin colour
    # onto the opposite side of a jacket or behind the crossed surface layers.
    visible = ScreenRaster(model, u * .5, v * .5, depth, (width + 1) // 2, (height + 1) // 2)
    return {'name': view, 'dye': dye, 'relief': relief, 'boundary': clear, 'depth': visible,
            'width': width, 'height': height, 'warp': Alignment(view,width,height)}


def SwatchSet(refs, model):
    def Find(folder, name):
        return next((refs / folder).glob(f'*{name}*.png'))
    names = {key: Find('三视图/原造型', key.title()) for key in ('front', 'back', 'side')}
    names['body'] = Find('拆件图/原造型', 'Body')
    return [Sheet(path, key, model) for key, path in names.items()], names


def ReferenceSamples(sheets, x, y, z, nx, nz, part):
    mixed = np.zeros((len(x), 3), dtype='float32')
    relief = np.zeros(len(x), dtype='float32')
    weight = np.zeros(len(x), dtype='float32')
    body = part == 0
    cap = part == 2
    for sheet in sheets:
        view = sheet['name']
        u, v, depth, facing = Project(view, x, y, z, nx, nz)
        strong = Smooth(.19, .76, facing)
        if view == 'body':
            strong *= body * Smooth(.11,.19,y) * (1 - Smooth(1.52,1.60,y))
        elif view == 'front':
            strong *= np.maximum(cap, 1 - Smooth(.129, .24, y))
        elif view == 'side':
            strong *= .94 * (1 - Smooth(.275,.40,np.abs(x))*Smooth(1.32,1.42,y))
        outer = Smooth(.680,.744,np.abs(x)) * Smooth(1.33,1.40,y)
        strong *= 1-.91*outer*(1-Smooth(.78,.95,facing))
        choose = strong > .003
        if not choose.any():
            continue
        i = np.flatnonzero(choose)
        uu, vv = u[i], v[i]
        mappedU,mappedV=Align(uu,vv,sheet['warp'],sheet['width'],sheet['height'])
        edge = Smooth(4.4, 13.0, Sample(sheet['boundary'], mappedU, mappedV))
        near = Sample(sheet['depth'], uu * .5, vv * .5)
        confidence = strong[i] * edge * (1 - Smooth(.007, .020, np.maximum(0, near - depth[i])))
        dye = Sample(sheet['dye'], mappedU, mappedV)
        r, g, b = dye.T
        # Source plates include exposed hands, ankles and neck. Their warm skin
        # belongs to the skin material, while muted brown darning remains cloth.
        confidence *= 1 - Smooth(.101, .153, r - b) * Smooth(.55, .68, (r+g+b) / 3)
        skinAtAnkle = (1-Smooth(.118,.175,y[i])) * Smooth(.095,.142,r-b) * Smooth(.035,.070,r-g)
        confidence *= 1-skinAtAnkle
        mixed[i] += dye * confidence[:, None]
        relief[i] += Sample(sheet['relief'], mappedU, mappedV) * confidence
        weight[i] += confidence
    total = np.maximum(weight, 1e-5)
    return mixed / total[:, None], relief / total, np.minimum(weight, 1)


def Noise(value):
    # Stable slub and fibre widths assigned by yarn, not by atlas triangle.
    raw = np.sin(value * 127.1 + 943.7) * 43758.5453
    return raw - np.floor(raw)


def Yarn(u, v):
    warp = u / .00079
    fill = v / .00096
    warp += .24 * np.sin(fill * .109) + .14 * np.sin(fill * .251 + warp * .024)
    fill += .23 * np.sin(warp * .071) + .14 * np.sin(warp * .194 - fill * .019)
    warpId, fillId = np.floor(warp + .5), np.floor(fill + .5)
    warpFace = .5 + .5 * np.cos(warp * (2*np.pi))
    fillFace = .5 + .5 * np.cos(fill * (2*np.pi))
    topping = .5 + .5 * np.cos((warp + fill) * (2*np.pi/3))
    slubW = .74 + .34 * Noise(warpId) + .12 * np.sin(fill * .19 + warpId * 1.7)
    slubF = .80 + .32 * Noise(fillId + 31.) + .10 * np.sin(warp * .22 + fillId * 2.3)
    warpFibre = warpFace * slubW
    fillFibre = fillFace * slubF
    return ((.33 + .67 * topping) * warpFibre + (1 - .67 * topping) * fillFibre) * .72 - .48


def CottonField(x,y,z,nx,ny,nz):
    a, b, c = np.abs(nx) ** 6, np.abs(ny) ** 6, np.abs(nz) ** 6
    return (a*Yarn(z+.008,y+.012) + b*Yarn(x-.014,z+.009) + c*Yarn(x,y)) / np.maximum(a+b+c, 1e-6)


# The low jersey seam and the different grain of the mended panels are visible
# on the reference. Body values are expressed in the frozen character's metres.
REPAIR_BORDER = ((.494, 1.470), (.487, 1.430), (.484, 1.412), (.511, 1.405),
                 (.555, 1.403), (.580, 1.405), (.588, 1.466))


def SeamTrace(x, y, segments, spacing, width):
    nearest = np.full(len(x), .4, dtype='float32')
    along = np.zeros(len(x), dtype='float32')
    length = 0.
    for (x0, y0), (x1, y1) in zip(segments, segments[1:]):
        dx, dy = x1 - x0, y1 - y0
        span = np.hypot(dx, dy)
        t = np.clip(((x-x0)*dx + (y-y0)*dy) / span**2, 0, 1)
        gap = np.hypot(x-x0-dx*t,y-y0-dy*t)
        winner = gap < nearest
        along[winner] = length + span * t[winner]
        nearest[winner] = gap[winner]
        length += span
    stitch = along / spacing
    n = Noise(np.floor(stitch) + 14.)
    dash = 1 - Smooth(.12, .37, np.abs((stitch % 1.) - .5))
    yarn = np.exp(-(nearest / (width * (.87+.24*n))) ** 2) * dash * (.54+.46*n)
    welt = np.exp(-(nearest / (width*3.1)) ** 2)
    return yarn, welt


def SewnRelief(x,y,z,nz,part):
    stitch, welt = (np.zeros(len(x), dtype='float32') for _ in range(2))
    regions = (
      ((x>.466)&(x<.607)&(y>1.39)&(y<1.484)&(z>.005),
       REPAIR_BORDER, .0041, .00060, nz),
      (np.abs(x)<.023, ((-.004, .882),(.002,1.065),(.001,1.296),(.002,1.527)),
       .0043,.00049,-nz),
      ((np.abs(x)<.245)&(y>.856)&(y<.927),
       ((-.241,.900),(-.141,.894),(0,.892),(.146,.894),(.239,.901)),.0041,.00051,np.abs(nz))
    )
    for mask,guides,spacing,width,facing in regions:
        chosen = mask & (part==0) & (facing > .45)
        a,b = SeamTrace(x[chosen],y[chosen],guides,spacing,width)
        gate=Smooth(.45,.82,facing[chosen])
        stitch[chosen] = np.maximum(stitch[chosen],a*gate)
        welt[chosen] = np.maximum(welt[chosen],b*gate)
    return stitch,welt


def FiberNap(x,y,z):
    position=np.column_stack([x,y,z]) / .00122
    anchor=np.floor(position)
    t=position-anchor
    t=t*t*(3-2*t)
    value=np.zeros(len(x),dtype='float32')
    for i,j,k in ((0,0,0),(1,0,0),(0,1,0),(1,1,0),(0,0,1),(1,0,1),(0,1,1),(1,1,1)):
        salt=(anchor[:,0]+i)*13.17+(anchor[:,1]+j)*57.29+(anchor[:,2]+k)*21.73
        basis=(t[:,0] if i else 1-t[:,0])*(t[:,1] if j else 1-t[:,1])*(t[:,2] if k else 1-t[:,2])
        value+=(Noise(salt)-.5)*basis
    return value


def GarmentEdges(x,y,z,nz,part):
    u,v,_,_=Project('body',x,y,z)
    front=Smooth(.32,.78,nz)*(part==0)
    chestRim=Smooth(1080,1104,u)*(1-Smooth(1209,1240,u))
    chestRim*=Smooth(502,522,v)*(1-Smooth(546,570,v))
    collar=Smooth(-.079,-.061,x)*(1-Smooth(-.026,-.015,x))
    collar*=Smooth(1.498,1.515,y)*(1-Smooth(1.531,1.547,y))
    return np.maximum(chestRim,collar)*front




def CollarCloth(sheet,x,y,z,nz,part):
    # The old reflected flap left several different UV islands at its point.
    # Read the original V6 cloth from the opposed flap in this small region.
    edge=Smooth(-.080,-.063,x)*(1-Smooth(-.026,-.014,x))
    edge*=Smooth(1.496,1.507,y)*(1-Smooth(1.524,1.542,y))
    edge*=Smooth(.022,.031,z)*(part==0)*Smooth(.14,.47,nz)
    suitable=edge>.002
    change=np.zeros(len(x),dtype='float32')
    dye=np.zeros((len(x),3),dtype='float32')
    u,v,_,_=Project('body',-x[suitable]-.002,y[suitable]-.0031,z[suitable])
    u,v=Align(u,v,sheet['warp'],sheet['width'],sheet['height'])
    picked=Sample(sheet['dye'],u,v)
    lum=picked@LUMA
    picked+=np.maximum(0,.503-lum)[:,None]*np.array([1.,.98,.96])
    dye[suitable]=np.clip(picked,0,1)
    change[suitable]=.97*edge[suitable]*Smooth(2,7,Sample(sheet['boundary'],u,v))
    return dye,change




def UpdatePixels(pictures, model, views, originalNormal, legacyColor):
    normal, color, rough = pictures
    atlas, labels = Raster(model, color.shape[0])
    height = np.zeros(labels.shape, dtype='float32')
    weights = np.zeros(labels.shape, dtype='float32')
    legacyGain = np.zeros(labels.shape, dtype='float32')
    original = color.copy()
    dyeFallback = Gaussian(original, 4.0)
    antiqueNormal = Gaussian(originalNormal, 1.10)
    bodySheet = next(sheet for sheet in views if sheet['name']=='body')
    legacySmooth = Gaussian(legacyColor, 6.1)
    for y0 in range(0,len(labels),96):
        rows = slice(y0,y0+96)
        material = labels[rows]
        selected = np.isin(material,(1,3,5,7))
        feet = (material == 5) | (material == 7)
        selected &= ~feet | (atlas[rows,:,1]>.082)
        if not selected.any():
            continue
        x,y,z,nx,ny,nz = atlas[rows][selected].T
        part=material[selected]-1
        wraps = np.isin(part,(4,6))
        cloth = np.where(wraps, Smooth(.082,.105,y),1.)
        raw = original[rows][selected].astype('float32')/255
        base = dyeFallback[rows][selected].astype('float32')/255
        ref,fiber,visibility = ReferenceSamples(views,x,y,z,nx,nz,part)
        pocketEdge = GarmentEdges(x,y,z,nz,part)
        oldFootBand=wraps*(1-Smooth(.120,.165,y))
        visibility *= (1-.83*pocketEdge)*(1-.92*oldFootBand)
        seam, welt = SewnRelief(x,y,z,nz,part)
        thread = CottonField(x,y,z,nx,ny,nz)
        nap = FiberNap(x,y,z)

        legacy = legacyColor[rows][selected].astype('float32')/255
        legacySoft = legacySmooth[rows][selected].astype('float32')/255
        # Preserve the original folds on the grazing side of a sleeve, where
        # none of the photographs observes that surface cleanly.
        legacyWear = np.clip(legacy-legacySoft,-.16,.16)
        dye = base + (legacySoft-base)*.32 + .64*legacyWear
        dye += (raw-dye)*(.96*oldFootBand)[:,None]
        confidence = .89 * visibility
        dye += (ref - dye) * confidence[:,None]
        dye += (.009 * thread + .017 * nap + .022 * seam + .004*welt)[:,None] * np.array([1.04,1.,.93])
        opposed, collarFit=CollarCloth(bodySheet,x,y,z,nz,part)
        dye += (opposed-dye)*collarFit[:,None]
        updated = raw + (dye-raw) * cloth[:,None]
        color[rows][selected] = np.uint8(np.rint(np.clip(updated,0,1) * 255))
        height[rows][selected] = cloth * (3.42 * fiber * visibility + .245*thread + .13*nap + .17 * seam + .024*welt)
        current = rough[rows][selected].copy()
        surface = .864 - .16 * fiber * visibility - .028*thread + .046*nap + .033*seam
        current[:,1] = np.uint8(np.rint(current[:,1]*(1-cloth) + 255*np.clip(surface,.69,.96)*cloth))
        rough[rows][selected] = current
        weights[rows][selected] = cloth
        rim = Smooth(.686,.747,np.abs(x))*Smooth(1.450,1.469,y)*(part==0)
        height[rows][selected] *= (1-.50*rim)*(1-.63*collarFit)
        legacyGain[rows][selected] = (.30 + .35*(1-visibility))*(1-.35*rim)*(1-.68*collarFit)
    del original, dyeFallback, legacySmooth
    body = weights > .001
    distance, nearest = cv2.distanceTransformWithLabels(
        np.uint8(labels==0),cv2.DIST_L2,cv2.DIST_MASK_5,labelType=cv2.DIST_LABEL_PIXEL)
    indexed = np.flatnonzero(labels)
    pad = (labels == 0) & (distance < 6.25)
    near = indexed[nearest[pad]-1]
    nearby = body.ravel()[near]
    flatPadding = np.flatnonzero(pad)[nearby]
    nearestPadding = near[nearby]
    height.ravel()[flatPadding] = height.ravel()[nearestPadding]
    blurred = Gaussian(height,.59)
    dV,dU = np.gradient(blurred)
    # Two neighbouring atlas texels may lie on unrelated triangles. Reject
    # the spurious slope created by filtering through those chart edges.
    for axis,delta in ((0,dV),(1,dU)):
        toNext=np.roll(atlas[:,:,:3],-1,axis=axis)-atlas[:,:,:3]
        same=np.sum(toNext*toNext,axis=2)<.009**2
        valid=same & np.roll(same,1,axis=axis)
        delta *= np.where(valid,1.,.22)
    del atlas
    for y0 in range(0,len(labels),96):
        rows = slice(y0,y0+96)
        selected=body[rows]
        w=weights[rows][selected,None]
        prior=normal[rows][selected].astype('float32')/127.5-1
        old=antiqueNormal[rows][selected].astype('float32')/127.5-1
        fit=prior.copy()
        response=legacyGain[rows][selected]
        fit[:,0]=response*old[:,0]-dU[rows][selected]
        fit[:,1]=response*old[:,1]+dV[rows][selected]
        fit[:,:2]=np.clip(fit[:,:2],-.70,.70)
        fit[:,2]=np.sqrt(np.maximum(.10,1-(fit[:,:2]**2).sum(axis=1)))
        vector=prior+(fit-prior)*w
        vector/=np.linalg.norm(vector,axis=1)[:,None]
        normal[rows][selected]=np.uint8(np.rint(np.clip(vector*.5+.5,0,1)*255))
    for image in pictures:
        buffer=image.reshape(-1,3)
        buffer[flatPadding]=buffer[nearestPadding]
    return int(body.sum())


def PatchGeometry(model, patchFile):
    patch = np.load(patchFile)
    donors = patch['donors']
    if len(donors) != 29 or not (model['PART'][donors] == 0).all():
        raise ValueError('The seam repair may only duplicate the 29 cloth corners')
    stitched = {key: np.vstack([v,v[donors]]) for key,v in model.items()
                if key not in ('TRIS','TEXCOORD_0','PART')}
    stitched['PART'] = np.concatenate([model['PART'],model['PART'][donors]])
    stitched['TEXCOORD_0'] = np.vstack([model['TEXCOORD_0'],patch['uv']])
    stitched['TRIS'] = np.vstack([model['TRIS'],patch['triangles']]).astype('uint32')
    return stitched


def PrimePatchAtlas(pictures, legacyNormal, legacyColor, baseModel, fitted, patchFile):
    shape = pictures[0].shape[0]
    untouched = np.zeros((shape,shape),dtype='uint8')
    px = np.rint(baseModel['TEXCOORD_0']*shape).astype('int32')
    for tri in baseModel['TRIS']:
        cv2.fillConvexPoly(untouched,px[tri],1)
    start = len(px)
    donors = fitted['WORLD'][start:]
    ranges=np.concatenate(([0],np.cumsum(np.load(patchFile)['groups'])))
    for lo,hi in zip(ranges,ranges[1:]):
        # A group occupies one padded 43-pixel island. Its tone comes from
        # nearby cloth in metre-space, including the shadow under a pocket lip.
        uv = fitted['TEXCOORD_0'][start+lo:start+hi]*shape
        minX,minY = np.floor(uv.min(axis=0)).astype(int)-8
        maxX,maxY = np.ceil(uv.max(axis=0)).astype(int)+8
        if untouched[minY:maxY,minX:maxX].any():
            raise ValueError('A new pocket island overlaps the approved skin or garment UVs')
        centre = donors[lo:hi].mean(axis=0)
        distance = np.linalg.norm(baseModel['WORLD']-centre,axis=1)
        near = np.argsort(np.where(baseModel['PART']==0,distance,1e3),kind='stable')[:28]
        coord = px[near].clip(0,shape-1)
        dye = np.median(pictures[1][coord[:,1],coord[:,0]],axis=0)
        pictures[1][minY:maxY,minX:maxX] = np.uint8(np.rint(dye*.92))
        pictures[0][minY:maxY,minX:maxX] = [128,128,255]
        pictures[2][minY:maxY,minX:maxX] = [255,211,0]
        legacyNormal[minY:maxY,minX:maxX] = [128,128,255]
        legacyColor[minY:maxY,minX:maxX] = np.uint8(np.rint(dye*.92))


def PrepareUniform(args, work):
    source=Job(args)
    if not Path(source['geometry']).is_file():
        Prepare(source)
    mesh=LoadUniform(GitAsset(MODEL),np.load(source['geometry']))
    np.savez(work/'UniformMesh.npz',**mesh)
    jobFile=work/'Data_UniformSeamJob.json'
    jobFile.write_text(json.dumps({'mesh':str(work/'UniformMesh.npz'),
        'patch':str(work/'UniformSeams.npz'),'report':str(work/'Data_UniformSeams.json')},indent=2),encoding='utf-8')
    return jobFile





def BakeUniform(args):
    work=args.work.resolve()
    work.mkdir(parents=True,exist_ok=True)
    meshFile=work/'UniformMesh.npz'
    if args.stage in ('prepare','all'):
        jobFile=PrepareUniform(args,work)
        if args.stage=='prepare':
            return
        argumentFile=work/'Data_UniformBlenderArguments.json'
        argumentFile.write_text(json.dumps([str(jobFile)]),encoding='utf-8')
        repair=PROJECT/'_blender/Script_RepairShunziUniformSeams.py'
        subprocess.run(['node','scripts/Script_BlenderMcp.mjs','start','--batch',str(repair),
                        '--batch-args',str(argumentFile)],cwd=REPO,check=True)
    baseline=GitAsset(MODEL)
    baseModel=dict(np.load(meshFile))
    model=PatchGeometry(baseModel,work/'UniformSeams.npz')
    document,binary=Decode(baseline)
    originals=[LoadImage(document,binary,i) for i in range(3)]
    legacy,legacyBinary=Decode((work/'Baseline/Model_ShunziBaseStudio.glb').read_bytes())
    oldNormals=LoadImage(legacy,legacyBinary,0)
    oldColor=LoadImage(legacy,legacyBinary,1)
    pictures=[a.copy() for a in originals]
    PrimePatchAtlas(pictures,oldNormals,oldColor,baseModel,model,work/'UniformSeams.npz')
    views,refs=SwatchSet(args.refs,model)
    covered=UpdatePixels(pictures,model,views,oldNormals,oldColor)
    print('Rebaked cloth texels:',covered,flush=True)
    materialFiles=[]
    encodings=[]
    for image,name in zip(pictures,('Normal','Color','Surface'),strict=True):
        picture=Image.fromarray(image)
        dest=work/f'Texture_ShunziUniform{name}.png'
        picture.save(dest,compress_level=3)
        materialFiles.append(dest)
        encoded=io.BytesIO()
        picture.save(encoded,format='WEBP',lossless=True,method=5)
        encodings.append(encoded.getvalue())

    rawGeom=GeometryOnly(document,binary)
    primitive=document['meshes'][0]['primitives'][0]
    streams={index:model[name] for name,index in primitive['attributes'].items()}
    streams[primitive['indices']]=model['TRIS'].reshape(-1)
    rawGeom=SetGeometry(document,rawGeom,streams)
    studioDocument=json.loads(json.dumps(document))
    studioBinary=bytearray(rawGeom)
    SetImages(studioDocument,studioBinary,[file.read_bytes() for file in materialFiles],'image/png')
    (work/'Model_ShunziUniformStudio.glb').write_bytes(Encode(studioDocument,studioBinary))
    SetImages(document,rawGeom,encodings,'image/webp')
    output=Encode(document,rawGeom)
    args.output.write_bytes(output)
    report=json.loads(GitAsset(REPORT))
    report.update(built='2026-12-02',script='_import/Script_BakeShunziUniform.py',
        vertices=len(model['POSITION']),triangles=len(model['TRIS']),
        uniformReference={'sourceRevision':BASE_REVISION,'sourceSha256':Hash(baseline),
            'sheets':{label: Describe(file) for label,file in refs.items()},
            'clothTexels':covered,
            'pocketSeams':json.loads((work/'Data_UniformSeams.json').read_text(encoding='utf-8')),'layers':['registered V6 dye and wear','directional yarn and stitch relief','matte cotton roughness']},
        output={'file':MODEL,'bytes':len(output),'sha256':Hash(output)})
    for texture,data in zip(report['images'],encodings,strict=True):
        texture['bytes']=len(data)
    args.report.write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
    print('Shunzi uniform asset',len(output),Hash(output),flush=True)


def Main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage',choices=['all','prepare','finish'],default='all')
    parser.add_argument('--work',type=Path,default=DEFAULT_WORK)
    parser.add_argument('--refs',type=Path,default=REFS)
    parser.add_argument('--parts',type=Path,default=MODELS/'ShunziRevision_20261104/Data_ShunziV5Parts.npy')
    parser.add_argument('--authoring',type=Path,default=MODELS/'ShunziReference_20261201')
    parser.add_argument('--output',type=Path,default=PROJECT/MODEL)
    parser.add_argument('--report',type=Path,default=PROJECT/REPORT)
    BakeUniform(parser.parse_args())


if __name__=='__main__':
    Main()
