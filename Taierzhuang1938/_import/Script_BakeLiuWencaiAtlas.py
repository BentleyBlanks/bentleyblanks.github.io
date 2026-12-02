"""Rebake Liu Wencai's existing atlas against his supplied Battleworn plates."""

import io
import json
from pathlib import Path
import struct
import sys

import numpy as np
from PIL import Image
from scipy import ndimage
import Script_LiuWencaiPortrait as portrait


CLOTH, FACE, CAP, HAND, FOOT = range(5)
SIZE = 4096
LUMA = np.array([.2126, .7152, .0722], dtype=np.float32)
DUST = np.array([.60, .51, .40], dtype=np.float32)
SOOT = np.array([.29, .28, .26], dtype=np.float32)
FACE_LIGHT = np.array([.95, .95, .96], dtype=np.float32)
POCKETS = (
    ((-.165, 1.350), (-.159, 1.275), (-.145, 1.257), (-.081, 1.253), (-.059, 1.271), (-.052, 1.352)),
    ((.053, 1.352), (.060, 1.275), (.076, 1.258), (.145, 1.260), (.164, 1.278), (.168, 1.350)),
    ((-.165, 1.383), (-.172, 1.349), (-.112, 1.337), (-.057, 1.354), (-.049, 1.387)),
    ((.044, 1.383), (.054, 1.354), (.117, 1.338), (.163, 1.351), (.167, 1.378)),
    ((-.196, 1.055), (-.200, .930), (-.188, .914), (-.106, .903), (-.093, .936), (-.085, 1.078)),
    ((.071, 1.073), (.081, .933), (.102, .905), (.185, .915), (.200, .932), (.194, 1.068)),
    ((-.197, 1.095), (-.198, 1.062), (-.148, 1.050), (-.090, 1.057), (-.081, 1.104)),
    ((.079, 1.105), (.083, 1.057), (.145, 1.051), (.190, 1.061), (.190, 1.101)),
    ((-.018, .862), (-.018, 1.048), (-.018, 1.201), (-.020, 1.386), (-.020, 1.487)),
)
RIP = ((-.160, 1.152), (-.144, 1.155), (-.126, 1.172), (-.099, 1.183), (-.083, 1.177))


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Bell(value, center, width):
    return np.exp(-((value - center) / width) ** 2)


def Noise(points, scale, seed):
    at = points * scale
    lower = np.floor(at)
    x, y, z = lower.astype(np.int32).astype(np.uint32).T
    u, v, w = (at - lower).T
    u, v, w = (k * k * (3 - 2 * k) for k in (u, v, w))
    result = np.zeros(len(points), dtype=np.float32)
    salt = np.uint32(seed * 2654435761 & 0xFFFFFFFF)
    for ix in (0, 1):
        for iy in (0, 1):
            for iz in (0, 1):
                hashed = (x + ix) * 374761393 ^ (y + iy) * 668265263 ^ (z + iz) * 2246822519 ^ salt
                hashed = (hashed ^ (hashed >> 13)) * 1274126177
                value = ((hashed ^ (hashed >> 16)) & 0x00FFFFFF) * (1 / 16777215)
                result += value * (u if ix else 1 - u) * (v if iy else 1 - v) * (w if iz else 1 - w)
    return result


class Cotton:
    """Sample cross-grain fibre relief and lint from the supplied flat textile."""
    def __init__(self, file):
        with Image.open(file) as image:
            size = min(image.size)
            start = ((image.width - size) // 2, (image.height - size) // 2)
            crop = image.crop((start[0], start[1], start[0] + size, start[1] + size))
            color = np.asarray(crop.resize((1024, 1024), Image.Resampling.LANCZOS).convert("RGB"),
                               dtype=np.float32) / 255
        luminance = color @ LUMA
        low = ndimage.gaussian_filter(luminance, 19)
        grain = ndimage.gaussian_filter(luminance - low, .72)
        nap = ndimage.gaussian_filter(luminance, .55) - ndimage.gaussian_filter(luminance, 5.5)
        self.layers = [self.Tile(signal) for signal in (grain, nap)]

    @staticmethod
    def Tile(values):
        # Feather the opposite edges before cyclic sampling in 3-D.
        copy = values.copy()
        for axis in range(2):
            work = np.moveaxis(copy, axis, 0)
            for offset in range(31):
                amount = .50 * (1 - offset / 31) ** 2
                low, high = work[offset].copy(), work[-1 - offset].copy()
                work[offset] = low + (high - low) * amount
                work[-1 - offset] = high + (low - high) * amount
        return copy / max(.012, float(np.percentile(np.abs(copy), 93)))

    def Sample(self, points, normal, region):
        weight = np.abs(normal) ** 5
        weight /= np.maximum(weight.sum(axis=1, keepdims=True), 1e-5)
        yarn, lint = [np.zeros(len(points), dtype=np.float32) for _ in self.layers]
        size = .192 if region == CAP else .260 if region == FOOT else .232
        texelsPerMeter = 1024 / size
        for axis, (a, b) in enumerate(((1, 2), (0, 2), (0, 1))):
            x, y = points[:, a], points[:, b]
            skew = -.11 + .16 * np.sin(points[:, 2] * 4.3 + axis)
            u = (x + y * skew + .0012 * np.sin(y * 73 - x * 29)) * texelsPerMeter + axis * 329
            v = (.91 * y - x * skew * .56 + .0011 * np.sin(x * 103 + y * 38)) * texelsPerMeter + axis * 201
            yarn += weight[:, axis] * ndimage.map_coordinates(self.layers[0], (v, u), order=1,
                                        mode="grid-wrap", prefilter=False)
            lint += weight[:, axis] * ndimage.map_coordinates(self.layers[1], (v, u), order=1,
                                        mode="grid-wrap", prefilter=False)
        return np.clip(yarn, -1.65, 1.65), np.clip(lint, -1.50, 1.50)



def Stitch(x, z, lines, pitch=.00425, width=.0010):
    seam = np.zeros(len(x), dtype=np.float32)
    thread = np.zeros_like(seam)
    for line in lines:
        passed = 0
        for (x0, z0), (x1, z1) in zip(line, line[1:]):
            dx, dz = x1 - x0, z1 - z0
            length = np.hypot(dx, dz)
            along = np.clip(((x - x0) * dx + (z - z0) * dz) / length, 0, length)
            dist = np.hypot(x - x0 - dx * along / length, z - z0 - dz * along / length)
            offset = along + passed
            waviness = .00027 * np.sin(418 * offset)
            seam = np.maximum(seam, np.exp(-(dist / (width * 2.5)) ** 2))
            thread = np.maximum(thread, np.exp(-((dist - waviness) / width) ** 2)
                                * Smooth(-.50, .39, np.cos(offset / pitch * 2 * np.pi)))
            passed += length
    return seam, thread


def OriginalMaps(file):
    data = file.read_bytes()
    size = struct.unpack_from("<I", data, 12)[0]
    doc, binary = json.loads(data[20:20 + size]), memoryview(data)[28 + size:]
    result = []
    for image in doc["images"]:
        view = doc["bufferViews"][image["bufferView"]]
        start = view["byteOffset"]
        with Image.open(io.BytesIO(binary[start:start + view["byteLength"]])) as decoded:
            if decoded.size != (SIZE, SIZE):
                raise ValueError("The bind donor requires its original 4K atlas")
            result.append(np.array(decoded.convert("RGB")))
    return result


def SurfaceRaster(surface):
    uv = surface["uv"][surface["triangles"]] * SIZE - .5
    triangles = surface["triangles"]
    points = surface["points"]
    faceId = np.full((SIZE, SIZE), -1, dtype=np.int32)
    baryU = np.zeros((SIZE, SIZE), dtype=np.float16)
    baryV = np.zeros_like(baryU)
    basisLength = np.zeros((len(triangles), 2), dtype=np.float32)
    for index, tri in enumerate(uv):
        lo = np.maximum(0, np.ceil(tri.min(0)).astype(int))
        hi = np.minimum(SIZE - 1, np.floor(tri.max(0)).astype(int))
        origin, u, v = tri[0], tri[1] - tri[0], tri[2] - tri[0]
        det = u[0] * v[1] - v[0] * u[1]
        if abs(det) < 1e-7 or np.any(lo > hi):
            continue
        px = np.arange(lo[0], hi[0] + 1)[None, :] - origin[0]
        py = np.arange(lo[1], hi[1] + 1)[:, None] - origin[1]
        wb = (px * v[1] - py * v[0]) / det
        wc = (py * u[0] - px * u[1]) / det
        row, col = np.nonzero((wb >= -.0001) & (wc >= -.0001) & (wb + wc <= 1.0001))
        y, x = row + lo[1], col + lo[0]
        faceId[y, x] = index
        baryU[y, x], baryV[y, x] = wb[row, col], wc[row, col]
        p0, p1, p2 = points[triangles[index]]
        pu = (v[1] * (p1 - p0) - u[1] * (p2 - p0)) / det
        pv = (u[0] * (p2 - p0) - v[0] * (p1 - p0)) / det
        basisLength[index] = np.clip([np.linalg.norm(pu), np.linalg.norm(pv)], .00005, .004)
    return faceId, baryU, baryV, basisLength


class HeadBald:
    def __init__(self, path, correction):
        with Image.open(correction) as image:
            self.logGain=(np.array(image.convert("RGB"),np.float32)/255-.5)/.74
        with Image.open(path) as image:
            self.image = np.array(image.convert("RGB"), dtype=np.float32) / 255
    def Pixel(self, samples):
        pixel = samples * (self.image.shape[0] / 650)
        return np.stack([ndimage.map_coordinates(self.image[:, :, channel],
                         (pixel[:, 1], pixel[:, 0]), order=1, mode="nearest", prefilter=False)
                         for channel in range(3)], axis=1)

    def Pigment(self, samples):
        pigment = self.Pixel(samples)
        gain = np.stack([
            ndimage.map_coordinates(self.logGain[:, :, channel], (samples[:, 1], samples[:, 0]),
                                    order=1, mode="nearest", prefilter=False)
            for channel in range(3)
        ], axis=1)
        # Fit the broad illumination response and retain the full-resolution
        # pigment. Compression toward the gamut boundary scales all channels
        # together, preserving the hue of the source vermilion and tear line.
        corrected = (pigment + .012) * np.exp(gain) - .012
        peak = np.maximum(.02, corrected.max(axis=1))
        return np.clip(corrected * np.minimum(1, .981 / peak)[:, None], 0, 1)



def Skin(points, normal, source, rough, face, reference):
    x, y, z = points.T
    macro = Noise(points, 26, 27)
    dispersed = Noise(points, 143, 89)
    pores = Noise(points, 1330, 47)
    skin = source * np.array([.97, 1.012, 1.025], dtype=np.float32)
    soot = Smooth(.39, .76, .59 * macro + .41 * dispersed)
    soot *= Smooth(.02, .069, np.abs(x)) * .32 + .18
    skin += (SOOT - skin) * soot[:, None]
    skin += (.014 * (pores - .54) + .015 * (dispersed - .5))[:, None]
    height = -.000070 * Smooth(.45, .89, 1 - pores) + .000043 * (dispersed - .5)
    roughness = .72 + .115 * soot + .10 * dispersed + .12 * (rough - .5)
    strength = np.full(len(points), .67, dtype=np.float32)

    if face:
        samples = portrait.Project(points)
        px, py = samples.T
        ref = reference.Pixel(samples)
        side = (1 - Smooth(.055, .073, np.abs(x))) * (1 - Smooth(-.052, -.015, y))
        edge = 1 - Smooth(.84, .97, ref @ LUMA)
        mask = side * edge * Smooth(136, 159, py) * (1 - Smooth(444, 510, py))
        # One portrait frame covers lids, globes and lips. Preserve its subtle
        # pigmentation where the shape and the measured image align.
        color = reference.Pigment(samples)
        skin += (color - skin) * mask[:, None]
        strength *= 1 - .78 * mask
        height *= 1 - .80 * mask
        wet = np.zeros(len(x), dtype=np.float32)
        for outline in (portrait.LEFT_EYE, portrait.RIGHT_EYE):
            _, _, distance = portrait.EyeDistances(px, py, outline)
            wet = np.maximum(wet, Smooth(-1.1, 2.0, distance))
        lipTop, lipBase = [portrait.Curve(px, portrait.LIP_X, curve)
                           for curve in (portrait.LIP_TOP, portrait.LIP_BOTTOM)]
        vermilion = (Smooth(276, 289, px) * (1 - Smooth(360, 377, px))
                     * Smooth(-1, 3, py - lipTop) * Smooth(-1, 3, lipBase - py))
        roughness += mask * (.77 - roughness) - .27 * mask * wet - .10 * mask * vermilion
        strength *= 1 - .83 * wet * mask

    return skin, roughness, height, strength


def Fabric(points, normal, source, rough, region, cotton):
    x, y, z = points.T
    cap = region == CAP
    foot = region == FOOT
    large = Noise(points, 7, 18)
    mid = Noise(points, 42, 39)
    fine = Noise(points, 207, 42)
    yarn, fuzz = cotton.Sample(points, normal, region)
    nap = Noise(points, 720, 94)

    luma = source @ LUMA
    color = source * .88 + luma[:, None] * .12
    color *= np.array([.934, .972, 1.016], dtype=np.float32)
    # Dust settles along upper-facing folds, and rubs away at regularly
    # handled edges. A higher frequency grain separates loose soil from dye.
    above = Smooth(.12, .95, normal[:, 2])
    ridgeDust = .12 * above * Smooth(.23, .75, .65 * mid + .35 * fine)
    shoulder = Smooth(1.37, 1.51, z) * (1 - Smooth(1.52, 1.575, z)) * Smooth(.035, .095, y)
    ankles = 1 - Smooth(.29, .44, z)
    abrasion = (.38 * shoulder + .22 * ankles) * Smooth(.43, .74, .35 * large + .65 * mid)
    grit = Smooth(.47, .75, .58 * large + .42 * mid) * (.22 + .13 * fine)
    dust = np.minimum(.58, ridgeDust + abrasion + grit)
    if cap:
        dust = np.clip(dust + .10 * above, 0, .65)
    color += (DUST - color) * dust[:, None]
    color += (.036 * yarn + .016 * fuzz + .022 * (nap - .55))[:, None] * (1 - .54 * dust)[:, None]
    roughness = .80 + .10 * dust + .043 * yarn + .059 * fuzz + .091 * (rough - .5)
    height = (.000112 if cap else .000137) * yarn + .000041 * fuzz + .000049 * (nap - .45)
    strength = np.full(len(points), .67 if cap else .72, dtype=np.float32)

    if region == CLOTH:
        frontMask = (1 - Smooth(-.055, -.025, y)) * (1 - Smooth(-.20, -.025, normal[:, 1]))
        pocketMask = (1 - Smooth(.21, .237, np.abs(x))) * Smooth(.831, .889, z) * (1 - Smooth(1.49, 1.54, z))
        frontMask *= pocketMask
        seam, thread = Stitch(x, z, POCKETS)
        rip, ripThread = Stitch(x, z, [RIP], pitch=.003, width=.0011)
        color += (-.030 * seam * (1 - thread) + .109 * thread + .105 * ripThread)[:, None] * frontMask[:, None]
        height += frontMask * (.00020 * seam + .00041 * thread + .00083 * rip * (fine - .25))
        # Keep the worn label in the existing cloth, with a muted flax dye.
        patch = Smooth(.074, .082, x) * (1 - Smooth(.145, .153, x))
        patch *= Smooth(1.395, 1.406, z) * (1 - Smooth(1.423, 1.435, z)) * frontMask
        patch *= Smooth(.41, .59, luma) * .75
        color += (np.array([.60, .56, .46]) + (.039 * yarn)[:, None] - color) * patch[:, None]
        roughness += .035 * frontMask * thread
    if cap:
        arc = np.arctan2(y + .010, x - .004)
        ring = Bell(z, 1.784 + .006 * np.sin(arc + .44), .00165)
        links = ring * Smooth(-.48, .4, np.cos(arc * 116))
        peak = Bell(y, -.145 + .008 * (x / .080) ** 2, .00165) * Smooth(1.723, 1.731, z) * (1 - Smooth(1.739, 1.750, z))
        peak *= Smooth(-.23, .50, np.cos(x * 2 * np.pi / .0042))
        color += (.073 * links + .058 * peak)[:, None]
        height += .00028 * links + .00018 * peak
    if foot:
        # The sandal and the toes share a UV island. Within the toe zone,
        # keep the original variation so the straw straps stay separate.
        toes = (1 - Smooth(.055, .090, z)) * (1 - Smooth(-.005, .068, y))
        color += (source * .97 - color) * (toes * .65)[:, None]
        height *= 1 - .65 * toes

    return color, roughness, height, strength


def Format(color):
    return np.round(np.clip(color, 0, 1) * 255).astype(np.uint8)


def CalibratePortrait(referenceFile, captureFile, outputFile):
    """Remove the studio illumination visible in the photographic albedo."""
    original = np.asarray(Image.open(referenceFile).convert("RGB"),np.float32)/255
    captured = np.asarray(Image.open(captureFile).convert("RGB"),np.float32)/255
    if captured.shape[:2] != (720,1280):
        raise ValueError("Expected the registered 1280 by 720 frontal bind view")
    y,x = np.mgrid[:650,:650].astype(np.float32)
    ex = (x-324.1)*portrait.BIND_IPD/portrait.PORTRAIT_IPD+637.8
    ey = (y-227.4)*portrait.BIND_IPD/portrait.PORTRAIT_IPD+243.5
    border = (Smooth(191,235,x)*(1-Smooth(414,456,x))
              * Smooth(158,190,y)*(1-Smooth(403,439,y)))
    target=np.asarray(Image.fromarray(Format(original)).resize((650,650),Image.Resampling.LANCZOS),np.float32)/255
    gain=[]
    for channel in range(3):
        signal=ndimage.map_coordinates(captured[:,:,channel],(ey,ex),order=1,mode="nearest",prefilter=False)
        # Work on locally averaged irradiance. High-frequency edges, limbus,
        # pores and lip lines come only from the registered original.
        ref=ndimage.gaussian_filter(target[:,:,channel],1.7)
        observed=ndimage.gaussian_filter(signal,1.7)
        value=np.log((ref+.035)/(observed+.035))
        value=ndimage.gaussian_filter(value,1.8)
        gain.append(np.clip(value,-.24,.53)*border)
    Image.fromarray(Format(.5+.74*np.stack(gain,axis=2))).save(outputFile)



def DiffuseSurfaceNormals(job):
    """Estimate the broad skin normal around each fold in model space."""
    with Image.open(job["depthGuide"]) as image:
        guide = np.asarray(image.convert("L"), dtype=np.float32)
    with Image.open(job["threeViews"]) as image:
        views = np.asarray(image.convert("L"), dtype=np.float32)
    depth, _, _ = portrait.PortraitTargets(guide, views)
    y, x = np.indices(depth.shape)
    sx = portrait.FIELD_ORIGIN[0] + x*portrait.FIELD_STEP
    sy = portrait.FIELD_ORIGIN[1] + y*portrait.FIELD_STEP

    def Frame(z):
        dv, du = np.gradient(portrait.Unproject(sx, sy, z), axis=(0, 1))
        normal = np.cross(dv, du)
        normal /= np.maximum(1e-12, np.linalg.norm(normal, axis=2, keepdims=True))
        tangent = du / np.maximum(1e-12, np.linalg.norm(du, axis=2, keepdims=True))
        return normal, tangent

    surfaceNormal, tangent = Frame(ndimage.gaussian_filter(depth, 1.4))
    smoothNormal, _ = Frame(ndimage.gaussian_filter(depth, 11.5))
    # The measured mesh provides silhouette, occlusion and specular form.
    # Preserve the broad roll and moderate abrupt normal changes on the thin
    # lids and vermilion, where the color photograph already carries creases.
    final = .20*surfaceNormal + .80*smoothNormal
    final /= np.maximum(1e-12, np.linalg.norm(final, axis=2, keepdims=True))
    bitangent = np.cross(surfaceNormal, tangent)
    local = np.stack([(final*axis).sum(2) for axis in (tangent,bitangent,surfaceNormal)],axis=2)
    local[:,:,:2] = np.clip(local[:,:,:2],-.59,.59)
    local[:,:,2] = np.sqrt(np.maximum(.10,1-(local[:,:,:2]**2).sum(2)))
    return local





def BakePortraitCharts(base, material, normals, photo, skinFrame):
    """Reserve native texel density for the eyelids, eyeballs and lip margins."""
    bodyHeight = portrait.ORIGINAL_HEIGHT
    edge = SIZE
    for image in (base, material, normals):
        compressed = Image.fromarray(image).resize((edge, bodyHeight), Image.Resampling.LANCZOS)
        image[:bodyHeight] = np.asarray(compressed)
        image[bodyHeight:] = image[bodyHeight-1]
    common = [(center,np.asarray(half)+10,tile,False) for center,half,tile in portrait.PATCHES]
    common += [(globe[:2],(31,26),tile,True) for globe,tile in zip(portrait.GLOBES,portrait.CORNEA_CHARTS)]
    for center, half, tile, ocular in common:
        x0,y0,x1,y1=tile
        # The 8-pixel gutter on each edge protects these charts at lower mips.
        y,x=np.mgrid[y0-8:y1+8, x0-8:x1+8]
        px=center[0]+(((x+.5-x0)/(x1-x0))-.5)*2*half[0]
        py=center[1]+(((y+.5-y0)/(y1-y0))-.5)*2*half[1]
        sx,sy=px.ravel(),py.ravel()
        rgb=photo.Pigment(np.column_stack((sx,sy))).reshape((*x.shape,3))
        base[y+bodyHeight,x]=Format(rgb)
        upper,lower=[portrait.Curve(px,portrait.LIP_X,v) for v in (portrait.LIP_TOP,portrait.LIP_BOTTOM)]
        lip=Smooth(278,289,px)*(1-Smooth(360,374,px))*Smooth(-1,3,py-upper)*Smooth(-1,3,lower-py)
        roughness=np.full(x.shape, .54 if ocular else .77)-.105*lip
        material[y+bodyHeight,x]=np.stack((255*np.ones(x.shape),255*roughness,np.zeros(x.shape)),axis=2).astype(np.uint8)
        if ocular:
            normals[y+bodyHeight,x]=[128,128,255]
        else:
            local=np.stack([portrait.Lookup(skinFrame[:,:,i],px,py,*portrait.FIELD_ORIGIN,portrait.FIELD_STEP)
                            for i in range(3)],axis=2)
            # Fade to the original island normal at the coarse outer patch edge.
            falloff=(1-Smooth(.71,.94,np.hypot((px-center[0])/half[0],(py-center[1])/half[1])))
            local[:,:,:2] *= falloff[:,:,None]
            local[:,:,2] = np.sqrt(np.maximum(.12,1-(local[:,:,:2]**2).sum(2)))
            normals[y+bodyHeight,x]=Format(.5+.5*local)





def FeatherFaceIslands(directory, base, material, normal):
    """Match the new facial charts to the neighboring skin at their actual shared edges."""
    points = np.fromfile(directory / "Position.bin", "<f4").reshape(-1, 3)
    uv = np.fromfile(directory / "Texcoord.bin", "<f4").reshape(-1, 2) * SIZE - .5
    triangles = np.fromfile(directory / "Indices.bin", "<u4").reshape(-1, 3)
    _, weld = np.unique(np.rint(points * 10000).astype(np.int32), axis=0, return_inverse=True)
    edgeList = np.vstack([triangles[:, [i, (i + 1) % 3]] for i in range(3)])
    original = {}
    patches = {}
    for a, b in edgeList:
        if weld[a] > weld[b]:
            a, b = b, a
        key = (weld[a], weld[b])
        bucket = original if uv[a, 1] < portrait.ORIGINAL_HEIGHT else patches
        bucket.setdefault(key, (a, b))
    commonEdges = original.keys() & patches.keys()
    if not commonEdges:
        raise ValueError("Facial charts have no common edge with the surrounding head")
    for _, _, (x0, top, x1, bottom) in portrait.PATCHES:
        y0, y1 = top + portrait.ORIGINAL_HEIGHT, bottom + portrait.ORIGINAL_HEIGHT
        donors, receivers = [], []
        for key in commonEdges:
            ends = uv[list(patches[key])]
            if not (x0 <= ends[0, 0] < x1 and y0 <= ends[0, 1] < y1):
                continue
            n = max(3, int(np.ceil(np.linalg.norm(ends[1] - ends[0]) * 1.5)))
            donors.append(np.linspace(*uv[list(original[key])], n))
            receivers.append(np.linspace(*ends, n))
        if not receivers:
            raise ValueError("Missing face panel rim")
        donor, sample = np.vstack(donors), np.vstack(receivers)
        xx = np.clip(np.rint(sample[:, 0]).astype(int) - x0, 0, x1 - x0 - 1)
        yy = np.clip(np.rint(sample[:, 1]).astype(int) - y0, 0, y1 - y0 - 1)
        counts = np.zeros((y1-y0,x1-x0), np.int32)
        np.add.at(counts,(yy,xx),1)
        distance, indices = ndimage.distance_transform_edt(counts==0,return_indices=True)
        alpha = (1-Smooth(1.,21.,distance))[:, :, None]
        for image in (base,material):
            delta = np.zeros((y1-y0,x1-x0,3),np.float32)
            for channel in range(3):
                plane = image[:, :, channel]
                a = ndimage.map_coordinates(plane, (donor[:,1],donor[:,0]), order=1, mode="nearest")
                b = ndimage.map_coordinates(plane, (sample[:,1],sample[:,0]), order=1, mode="nearest")
                np.add.at(delta[:,:,channel],(yy,xx),a.astype(np.float32)-b)
            delta /= np.maximum(1,counts)[:, :, None]
            delta = ndimage.gaussian_filter(delta[tuple(indices)],(1.4,1.4,0))
            area = image[y0:y1,x0:x1]
            area[:] = np.clip(np.rint(area.astype(np.float32)+alpha*delta),0,255).astype(np.uint8)
        # Tangent frames differ across a UV seam; fade the added fold normal
        # toward a neutral normal at that seam rather than copying tangent RGB.
        area=normal[y0:y1,x0:x1]
        area[:]=np.rint(area*(1-alpha)+np.array([128,128,255])*alpha).astype(np.uint8)



def Run(jobFile):
    job = json.loads(Path(jobFile).read_text(encoding="utf-8-sig"))
    directory = Path(job["scratch"])
    baseline = Path(job["bind"])
    base, material, normals = OriginalMaps(baseline)
    face = HeadBald(Path(job["headReference"]),Path(job["albedoCorrection"]))
    cotton = Cotton(Path(job["fabricSample"]))
    fit = json.loads((directory / "Fit.json").read_text(encoding="utf-8"))
    with np.load(directory / "Surface.npz") as src:
        surface = {key: src[key] for key in src.files}
    owner, w1, w2, metrics = SurfaceRaster(surface)
    heights = np.zeros(owner.shape, dtype=np.float32)
    strength = np.empty(owner.shape, dtype=np.float16)
    strength.fill(1)
    regionOfFace = surface["region"][surface["triangles"][:, 0]]

    for row in range(0, SIZE, 64):
        rr, col = np.nonzero(owner[row:row + 64] >= 0)
        rr += row
        faceIndex = owner[rr, col]
        tri = surface["triangles"][faceIndex]
        b, c = w1[rr, col].astype(np.float32), w2[rr, col].astype(np.float32)
        bary = np.stack((1 - b - c, b, c), axis=1)
        coords = np.einsum("bi,bik->bk", bary, surface["points"][tri])
        nrm = np.einsum("bi,bik->bk", bary, surface["normals"][tri])
        nrm /= np.maximum(1e-6, np.linalg.norm(nrm, axis=1, keepdims=True))
        regions = regionOfFace[faceIndex]
        for region in (CLOTH, FACE, CAP, HAND, FOOT):
            mask = regions == region
            if not np.any(mask):
                continue
            y, x = rr[mask], col[mask]
            arguments = (coords[mask], nrm[mask], base[y, x].astype(np.float32) / 255,
                         material[y, x, 1].astype(np.float32) / 255)
            if region in (FACE, HAND):
                rgb, roughness, depth, blend = Skin(*arguments, region == FACE, face)
            else:
                rgb, roughness, depth, blend = Fabric(*arguments, region, cotton)
            base[y, x] = Format(rgb)
            material[y, x] = 0
            material[y, x, 0] = 255
            material[y, x, 1] = Format(np.clip(roughness, .30, .965))
            heights[y, x], strength[y, x] = depth, blend

    for row in range(0, SIZE, 64):
        rr, col = np.nonzero(owner[row:row + 64] >= 0)
        rr += row
        here = owner[rr, col]
        slopes = []
        for dy, dx, component in ((0, 1, 0), (1, 0, 1)):
            fr, fc = np.clip(rr + dy, 0, SIZE - 1), np.clip(col + dx, 0, SIZE - 1)
            br, bc = np.clip(rr - dy, 0, SIZE - 1), np.clip(col - dx, 0, SIZE - 1)
            # Do not read height across unrelated UV islands.
            F, B = owner[fr, fc], owner[br, bc]
            center = surface["triangles"][here]
            shares = []
            for neighbor in (F, B):
                other = surface["triangles"][np.maximum(0, neighbor)]
                common = (center[:, :, None] == other[:, None, :]).sum(axis=(1, 2))
                shares.append((neighbor >= 0) & (common >= 2))
            dh = (heights[fr, fc] - heights[rr, col]) * shares[0]
            dh += (heights[rr, col] - heights[br, bc]) * shares[1]
            run = metrics[here, component] * (shares[0].astype(np.float32) + shares[1])
            slopes.append(np.clip(-dh / np.maximum(run, .00005), -.43, .43))
        old = (normals[rr, col].astype(np.float32) / 255) * 2 - 1
        new = (old[:, :2] / np.maximum(.20, old[:, 2:])) * strength[rr, col, None]
        new += np.stack(slopes, axis=1)
        new = np.column_stack((new, np.ones(len(new), dtype=np.float32)))
        new /= np.linalg.norm(new, axis=1, keepdims=True)
        normals[rr, col] = Format(.5 + .5 * new)

    # Extend the finished UV color into the original island gutters for mips.
    for row in range(0, SIZE, 128):
        lo, hi = max(0, row - 10), min(SIZE, row + 138)
        empty = owner[lo:hi] < 0
        distance, near = ndimage.distance_transform_edt(empty, return_indices=True)
        y, x = np.nonzero(empty & (distance <= 9))
        keep = (y + lo >= row) & (y + lo < row + 128)
        y, x = y[keep], x[keep]
        sy, sx = near[:, y, x]
        for image in (base, material, normals):
            image[y + lo, x] = image[sy + lo, sx]

    for area, (x0, y0, x1, y1) in fit["tiles"].items():
        if np.any(owner[y0:y1, x0:x1] >= 0):
            raise ValueError("The " + area + " repair swatch overlaps an existing UV island")
        h, w = y1 - y0, x1 - x0
        y, x = np.mgrid[0:h, 0:w].astype(np.float32)
        wave = np.sin(x * 1.5) * np.cos(y * 1.91)
        coarse = np.cos(x * .13 + y * .09) * np.sin(x * .032 - y * .216)
        if area == "fiber":
            tone = x / (w - 1)
            color = np.array([.375, .318, .251]) + (.20 * tone)[:, :, None]
            sway = np.zeros_like(wave)
        elif area == "label":
            edge = np.minimum.reduce([x - 8.8, w - 10 - x, y - 8.8, h - 10 - y])
            seam = Bell(edge, 4.7, 1.0) * Smooth(-.4, .35, np.cos((x + y) * .83))
            color = np.array([.600, .553, .474]) + (.026 * coarse + .016 * wave
                       + .078 * seam - .069 * (1 - Smooth(0, 4, edge)))[:, :, None]
            sway = .025 * wave
        else:
            cotton = [.427, .390, .334] if area == "shoulder" else [.358, .323, .277]
            color = np.array(cotton) + (.028 * coarse + .017 * wave)[:, :, None]
            sway = .035 * wave
        base[y0:y1, x0:x1] = Format(color)
        material[y0:y1, x0:x1] = [255, 218, 0]
        normals[y0:y1, x0:x1] = Format(np.stack((.5 + sway, .5 - sway, np.ones_like(sway)), axis=2))
    BakePortraitCharts(base, material, normals, face, DiffuseSurfaceNormals(job))
    FeatherFaceIslands(directory,base,material,normals)
    for name, array in (("BaseColor", base), ("MetallicRoughness", material), ("Normal", normals)):
        Image.fromarray(array).save(directory / (name + ".png"), compress_level=3)


if __name__ == "__main__":
    if sys.argv[1:2] == ["--calibrate"]:
        CalibratePortrait(*sys.argv[2:])
    else:
        Run(sys.argv[1])
