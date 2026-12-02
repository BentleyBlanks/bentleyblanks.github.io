"""Bake UV-stable cotton, road dust and skin relief for the Er Ya game atlas.

Input comes from CaptureSource in Script_ModelErYaWeathering.py. The existing
folds, tears, pigment and garment layout are the substrate for this bake.
Run with Python, NumPy, Pillow and OpenCV:
    python Script_ErYaSurfaceBake.py <bake-directory> --face-reference <approved-portrait.png>
"""
import argparse
import hashlib
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image

from Script_ErYaFaceDetail import (
    Bell, EYES, EYE_TEXTURE_HALF_HEIGHT, EYE_TEXTURE_HALF_WIDTH, EYE_TILES,
    HEAD_HASH, LIP_CENTER, LIP_TEXTURE_RADIUS, LIP_TILE, NARES, NOSE_TILES,
    NOSE_TEXTURE_RADII, NARE_TRACES, EyeOpening, ReferencePixels, Smooth, TracedCurve,
)


SIZE = 4096
TILE = SIZE // 2
TILES = ("Garment", "Footwear", "Hands", "Head")


def Mix(a, b, mask):
    return a + (b - a) * mask


def Noise(rng, count):
    low = rng.standard_normal((count, count)).astype(np.float32)
    return cv2.resize(low, (TILE, TILE), interpolation=cv2.INTER_CUBIC)


def RasterTile(data, column, row):
    """Sample model-space positions at the texel centers of the selected UV tile."""
    uv = data["uvs"][data["triLoops"]] * SIZE - np.float32(.5)
    coords = data["coords"][data["triVertices"]]
    uv -= np.array([column * TILE, row * TILE], dtype=np.float32)
    valid = np.all((uv >= -1) & (uv < TILE), axis=(1, 2))
    xyz = np.zeros((TILE, TILE, 3), dtype=np.float32)
    inside = np.zeros((TILE, TILE), dtype=bool)
    for pts, values in zip(uv[valid], coords[valid]):
        lower = np.maximum(np.ceil(pts.min(0)).astype(int), 0)
        upper = np.minimum(np.floor(pts.max(0)).astype(int), TILE - 1)
        if np.any(upper < lower):
            continue
        a, b, c = pts
        ab, ac = b - a, c - a
        divisor = ab[0] * ac[1] - ab[1] * ac[0]
        if abs(divisor) < 1e-8:
            continue
        dx = np.arange(lower[0], upper[0] + 1, dtype=np.float32)[None, :] - a[0]
        dy = np.arange(lower[1], upper[1] + 1, dtype=np.float32)[:, None] - a[1]
        wb = (dx * ac[1] - dy * ac[0]) / divisor
        wc = (ab[0] * dy - ab[1] * dx) / divisor
        wa = 1 - wb - wc
        use = (wa >= -1e-5) & (wb >= -1e-5) & (wc >= -1e-5)
        sy, sx = (slice(low, high + 1) for low, high in zip(lower[::-1], upper[::-1]))
        xyz[sy, sx][use] = wa[use, None] * values[0] + wb[use, None] * values[1] + wc[use, None] * values[2]
        inside[sy, sx] |= use
    return xyz, inside


def Furrow(x, y, z, center, size):
    dx = (x - center[0]) / size[0]
    dy = (y - center[1]) / size[1]
    dz = (z - center[2]) / size[2]
    return np.exp(-.5 * (dx * dx + dy * dy + dz * dz))


def CottonWeave(medium, fine):
    u, v = np.arange(TILE, dtype=np.float32)[None, :], np.arange(TILE, dtype=np.float32)[:, None]
    warp = np.cos(math.tau * (.263 * u + .071 * v) + medium * .44)
    weft = np.cos(math.tau * (.249 * v - .072 * u) + medium * .55)
    return warp * .23 + weft * .16 + warp * weft * .38 + fine * .14


def Cloth(base, roughness, x, y, z, broad, medium, fine, shoes):
    # Preserve the source repair layout. Red cotton, gray twill, exposed
    # backing and the blue-gray patches receive different responses.
    cloth = CottonWeave(medium, fine)
    r, g, b = np.moveaxis(base, 2, 0)
    red = Smooth(12, 37, r - g) * Smooth(14, 39, r - b)
    faded = Smooth(54, 120, (r + g + b) / 3)
    abrasion = np.maximum.reduce([
        Furrow(x, y, z, (-.370, -.11, .974), (.11, .073, .050)) * .68,
        Furrow(x, y, z, (.282, -.092, .952), (.052, .055, .060)) * .68,
        Furrow(x, y, z, (-.106, -.110, .337), (.051, .065, .071)) * .83,
        Furrow(x, y, z, (.093, -.100, .375), (.052, .064, .061)) * .72,
    ])
    if shoes:
        ankle = Smooth(9, 24, r - g) * Smooth(15, 39, r - b) * Smooth(.042, .071, z)
        abrasion = np.maximum(1 - Smooth(-.153, -.07, y), 1 - Smooth(.008, .035, z)) * (1 - ankle)
        roadDust = abrasion * Smooth(-.85, .92, broad + medium * .48)
        delta = (cloth * 3.7 + medium * 1.3 - 4.0 + 4.5 * roadDust) * (1 - ankle)
        base += delta[..., None] * np.array([1, .96, .97], dtype=np.float32)
        base += roadDust[..., None] * np.array([2.9, 2.4, 1.5], dtype=np.float32)
        roughness[:, :, 1] = Mix(roughness[:, :, 1], 234 + 10 * roadDust, .64 * (1 - ankle))
        roughness[:, :, 2] *= .2
        return cloth * (1 - ankle) * 2.6 + fine * .25

    jacket = Smooth(.568, .595, z)
    blue = Smooth(-1, 9, b - r) * jacket
    originalEdge = base - cv2.GaussianBlur(base, (0, 0), .8)
    base -= originalEdge * (.13 + .09 * abrasion)[..., None]
    grime = Smooth(-.36, 1.30, broad * .61 + medium * .52) * (.32 + abrasion * .68)
    seam = Furrow(x, y, z, (-.090, -.090, .651), (.119, .065, .170))
    weather = np.clip(grime * .14 + seam * .061 + (1 - jacket) * .035, 0, .25)
    dirtColor = np.array([102, 87, 77], dtype=np.float32)
    base[:] = Mix(base, dirtColor, weather[..., None])
    rose = jacket * red * (1 - faded * .27)
    base += rose[..., None] * np.array([1.5, -3.4, -4.1], dtype=np.float32)
    base -= blue[..., None] * np.array([2.3, 1.3, 1.0], dtype=np.float32)
    deepFold = 1 - Smooth(36, 80, (r + g + b) / 3)
    kneeBacking = Furrow(x, y, z, (-.107, -.101, .336), (.035, .065, .009))
    backing = kneeBacking * Smooth(6, 23, r - g) * deepFold
    base[:] = Mix(base, np.array([61, 54, 49], dtype=np.float32), (.62 * backing)[..., None])
    base += (cloth * (4.1 - abrasion * 1.90 - .55 * grime) - .9 * medium * grime)[..., None]
    roughness[:, :, 1] = np.clip(234 + 6.5 * cloth + 10.2 * grime + 5.9 * faded, 220, 253)
    roughness[:, :, 2] *= .15
    return cloth * (2.25 + .66 * faded - .68 * abrasion) + fine * .34


def Skin(base, roughness, x, y, z, broad, medium, fine, head, plate, maskDistance):
    r, g, b = np.moveaxis(base.copy(), 2, 0)
    tan = Smooth(12, 32, r - g) * Smooth(19, 38, r - b)
    pores = Smooth(.38, 1.88, fine * .96 + medium * .35)
    if not head:
        knuckles = Furrow(x, y, z, (-.552, -.080, .983), (.040, .058, .021))
        knuckles += Furrow(x, y, z, (.548, -.070, .985), (.036, .055, .019))
        contact = np.clip(.27 + knuckles * .37 + Smooth(.53, .63, np.abs(x)) * .27, 0, 1)
        dirt = Smooth(-.51, 1.4, broad * .57 + medium * .61 + pores * .31) * contact
        base[:] = Mix(base, np.array([111, 84, 63], dtype=np.float32), (dirt * .32 * tan)[..., None])
        base += (tan * (2.2 - 4.7 * pores + fine * .72))[..., None]
        roughness[:, :, 1] = np.maximum(roughness[:, :, 1], 163 + 33 * dirt + 7 * pores)
        roughness[:, :, 2] = 0
        return pores * .87 - .24 * fine

    grime = np.maximum.reduce([
        Furrow(x, y, z, (-.054, -.068, 1.151), (.017, .029, .022)) * .82,
        Furrow(x, y, z, (.054, -.073, 1.164), (.018, .031, .021)) * .63,
        Furrow(x, y, z, (-.026, -.066, 1.229), (.028, .047, .038)) * .58,
        Furrow(x, y, z, (.015, -.029, 1.072), (.064, .084, .030)) * .86,
    ])
    dirt = Smooth(-.45, 1.36, broad * .61 + medium * .61 + pores * .47) * grime
    lip = Furrow(x, y, z, (-.002, -.111, 1.122), (.026, .040, .010))
    eligible = tan * (1 - .70 * lip)
    base[:] = Mix(base, np.array([112, 91, 76], dtype=np.float32), (dirt * .31 * eligible)[..., None])
    base += (eligible * (.8 + medium * .76 - pores * 4.3 + fine * .45))[..., None]
    nose = Furrow(x, y, z, (-.002, -.134, 1.160), (.017, .021, .025))
    roughness[:, :, 1] = Mix(roughness[:, :, 1], 188 + 22 * dirt + 8 * pores,
                               eligible * (.56 + .27 * nose))
    roughness[:, :, 2] = 0
    col, row = ReferencePixels(x, z)
    sample = SamplePlate(plate, col, row)
    # The projection dies off before the ears and under the jaw. Preserve
    # the original side and rear atlas while registering the full frontal skin.
    face = (1 - Smooth(.055, .081, np.abs(x))) * (1 - Smooth(-.061, -.020, y))
    face *= Smooth(1.062, 1.091, z) * (1 - Smooth(1.259, 1.293, z))
    distance = cv2.remap(maskDistance, col.astype(np.float32), row.astype(np.float32),
                         cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    face *= Smooth(12, 50, distance)
    base[:] = Mix(base, sample, face[..., None])
    roughness[:, :, 1] = Mix(roughness[:, :, 1], 184 + 9 * pores, face * .73)
    return (pores * .70 + fine * .17) * eligible


def SamplePlate(plate, col, row):
    return cv2.remap(plate, np.asarray(col, dtype=np.float32), np.asarray(row, dtype=np.float32),
                     cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE).astype(np.float32)


def BakeFaceTiles(atlas, occupied, plate):
    plates = [(eye, (EYE_TEXTURE_HALF_WIDTH, EYE_TEXTURE_HALF_HEIGHT), tile, "eye")
              for eye, tile in zip(EYES, EYE_TILES)]
    plates.append((LIP_CENTER, LIP_TEXTURE_RADIUS, LIP_TILE, "lip"))
    plates.extend((center, NOSE_TEXTURE_RADII, tile, "nose")
                  for center, tile in zip(NARES, NOSE_TILES))
    for center, (radiusX, radiusZ), (left, top, width, height), kind in plates:
        area = np.s_[top:top+height, left:left+width]
        if occupied[area].any():
            raise ValueError("Face atlas overlaps the source UV layout")
        x, z = np.meshgrid(np.linspace(center[0] - radiusX, center[0] + radiusX, width),
                           np.linspace(center[1] + radiusZ, center[1] - radiusZ, height))
        col, row = ReferencePixels(x, z)
        color = SamplePlate(plate, col, row)
        roughness = np.full(x.shape, 181, dtype=np.uint8)
        if kind == "eye":
            # Sclera and cornea share the scan's frontal registration but use
            # a lower roughness only behind the traced eyelid margin.
            opening = Smooth(0, .00060, EyeOpening(x, z, center))
            roughness = np.rint(181 - 70 * opening).astype(np.uint8)
        elif kind == "lip":
            lips = np.exp(-.5 * ((x - center[0])/.0187) ** 2 - .5 * ((z - center[1])/.0073) ** 2)
            roughness = np.rint(181 - 30 * lips).astype(np.uint8)
        else:
            cols, topRows, bottomRows = NARE_TRACES[NARES.index(center)]
            high = TracedCurve(col, cols, topRows)
            low = TracedCurve(col, cols, bottomRows)
            edge = np.minimum.reduce((row - high, low - row, col - cols[0], cols[-1] - col))
            opening = Smooth(-1.0, 4.0, edge)
            # The inner vestibule receives the reference's deepest pigment.
            # Exterior skin and the traced edge still sample the original.
            color = Mix(color, np.array([15., 8., 6.]), .89 * opening[..., None])
            roughness = np.rint(181 + 53 * opening).astype(np.uint8)
        atlas["Base"][area] = np.clip(np.rint(color), 0, 255).astype(np.uint8)
        atlas["Roughness"][area] = np.stack((np.full_like(roughness, 255), roughness,
                                              np.zeros_like(roughness)), axis=-1)
        atlas["Normal"][area] = [128, 128, 255]


def PadAndEncode(target, changed, inside, distance, labels):
    """Extend the altered edge under texture filtering, using the source gutter."""
    collar = (distance <= 5.0) & ~inside
    lookup = np.zeros((int(labels.max()) + 1, 3), dtype=np.uint8)
    converted = np.clip(np.rint(changed[inside]), 0, 255).astype(np.uint8)
    lookup[labels[inside]] = converted
    target[inside] = converted
    target[collar] = lookup[labels[collar]]


def Bake(bakeDirectory, reference):
    if hashlib.sha256(reference.read_bytes()).hexdigest() != HEAD_HASH:
        raise ValueError("Expected the approved 2048 px Er Ya Weathered V2 head plate")
    plate = np.array(Image.open(reference).convert("RGB"))
    toneRange = plate.max(axis=2).astype(np.int16) - plate.min(axis=2)
    foreground = ((toneRange > 20) | (plate.min(axis=2) < 212)).astype(np.uint8)
    maskDistance = cv2.distanceTransform(foreground, cv2.DIST_L2, cv2.DIST_MASK_5)
    source = np.load(bakeDirectory / "Data_ErYaSurface.npz")
    data = {name: source[name] for name in source.files}
    names = ["Base", "Roughness", "Normal"]
    atlas = {name: np.array(Image.open(bakeDirectory / f"Input_ErYa{name}.webp").convert("RGB"))
             for name in names}
    occupied = np.zeros((SIZE, SIZE), dtype=bool)
    for i, part in enumerate(TILES):
        column, row = i % 2, i // 2
        area = np.s_[row * TILE:(row + 1) * TILE, column * TILE:(column + 1) * TILE]
        xyz, inside = RasterTile(data, column, row)
        occupied[area] = inside
        x, y, z = np.moveaxis(xyz, 2, 0)
        rng = np.random.default_rng(25111 + i)
        broad, medium = Noise(rng, 31), Noise(rng, 169)
        fine = rng.standard_normal((TILE, TILE)).astype(np.float32)
        base, roughness, normals = [atlas[name][area].astype(np.float32) for name in names]
        if i < 2:
            height = Cloth(base, roughness, x, y, z, broad, medium, fine, i == 1)
        else:
            height = Skin(base, roughness, x, y, z, broad, medium, fine, i == 3, plate, maskDistance)
        distance, labels = cv2.distanceTransformWithLabels((~inside).astype(np.uint8), cv2.DIST_L2,
                                                            5, labelType=cv2.DIST_LABEL_PIXEL)
        height[~inside] = 0
        gradients = np.gradient(cv2.GaussianBlur(height, (3, 3), .50))
        normals = normals / np.float32(127.5) - 1
        normals[:, :, 0] -= (gradients[1] * .057).clip(-.20, .20)
        normals[:, :, 1] += (gradients[0] * .057).clip(-.20, .20)
        normals /= np.maximum(.001, np.linalg.norm(normals, axis=2, keepdims=True))
        normals = (normals + 1) * np.float32(127.5)
        for name, tile in zip(names, [base, roughness, normals]):
            PadAndEncode(atlas[name][area], tile, inside, distance, labels)
        print(f"{part}: {int(inside.sum())} active texels", flush=True)

    # Unused head-quadrant margin, eight aligned BC blocks per solid swatch.
    for x, color in [(3912, (132, 115, 92)), (3956, (107, 85, 66)),
                     (4000, (104, 55, 50)), (4044, (75, 67, 60))]:
        area = np.s_[2772:2836, x-22:x+22]
        if occupied[area].any():
            raise ValueError("Thread palette overlaps the source UV layout")
        atlas["Base"][area] = color
        atlas["Roughness"][area] = [255, 241, 0]
        atlas["Normal"][area] = [128, 128, 255]
    BakeFaceTiles(atlas, occupied, plate)
    for name in names:
        Image.fromarray(atlas[name]).save(bakeDirectory / f"Texture_ErYa{name}.png", compress_level=4)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("bakeDirectory", type=Path)
    parser.add_argument("--face-reference", type=Path, required=True)
    args = parser.parse_args()
    Bake(args.bakeDirectory, args.face_reference)
