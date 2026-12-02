"""HeadBald V2 registration and continuous facial surfaces, in Blender metres."""

import numpy as np


# Pixel coordinates on the 650-pixel portrait. The conversion is one similarity
# transform, fixed by the two pupils. All five facial contours use that frame.
PORTRAIT_IPD = 110.8
BIND_IPD = 168.0
FOCAL_PX = 360 / np.tan(np.deg2rad(6))
LEFT_EYE = (
    (237, 244, 251, 260, 269, 278, 285, 291, 295),
    (234.7, 229.4, 224.8, 222.6, 221.9, 222.7, 225.0, 229.3, 236.3),
    (234.7, 233.1, 234.1, 236.1, 237.1, 236.4, 235.1, 235.3, 236.3),
)
RIGHT_EYE = (
    (354, 359, 366, 373, 380, 388, 395, 402, 409),
    (236.0, 227.4, 222.4, 220.5, 220.2, 221.1, 223.0, 227.0, 233.3),
    (236.0, 234.1, 234.2, 235.3, 235.7, 235.0, 232.8, 230.4, 233.3),
)
LIP_X = (278, 287, 298, 307, 315, 325, 336, 345, 356, 367, 374)
LIP_TOP = (368, 359.6, 354.6, 351.4, 348.9, 352.5, 347.9, 351.0, 355.1, 361.2, 368.1)
LIP_JOIN = (368, 366.1, 364.2, 363.0, 362.6, 364.2, 362.6, 363.1, 365.4, 367.2, 368.1)
LIP_BOTTOM = (368, 372.6, 377.2, 379.5, 380.0, 379.1, 379.7, 379.2, 377.1, 373.2, 368.1)


def Smooth(lo, hi, x):
    u = np.clip((x - lo) / (hi - lo), 0, 1)
    return u * u * (3 - 2 * u)


def Project(points):
    x, depth, z = points.T
    gain = FOCAL_PX * PORTRAIT_IPD / (BIND_IPD * (1.331 + depth))
    return np.column_stack(
        (
            324.1 + (640 - 637.8) * PORTRAIT_IPD / BIND_IPD + x * gain,
            227.4 + (360 - 243.5) * PORTRAIT_IPD / BIND_IPD - (z - 1.655) * gain,
        )
    )


def Curve(x, knots, values):
    # Hermite interpolation keeps eyelid and vermilion tips smooth.
    knots = np.asarray(knots)
    values = np.asarray(values)
    slopes = np.gradient(values, knots)
    i = np.clip(np.searchsorted(knots, x, side="right") - 1, 0, len(knots) - 2)
    h = knots[i + 1] - knots[i]
    u = np.clip((x - knots[i]) / h, 0, 1)
    return (
        ((2 * u - 3) * u * u + 1) * values[i]
        + ((u - 2) * u + 1) * u * h * slopes[i]
        + (3 - 2 * u) * u * u * values[i + 1]
        + (u - 1) * u * u * h * slopes[i + 1]
    )


def EyeDistances(px, py, outline):
    knots, top, bottom = outline
    upper = Curve(px, knots, top)
    lower = Curve(px, knots, bottom)
    edge = np.minimum(py - upper, lower - py)
    edge = np.minimum(edge, np.minimum(px - knots[0], knots[-1] - px))
    return upper, lower, edge


def Blur(field, sigma):
    width = int(np.ceil(3 * sigma))
    axis = np.arange(-width, width + 1)
    kernel = np.exp(-0.5 * (axis / sigma) ** 2)
    kernel /= kernel.sum()
    result = field
    for dimension in (0, 1):
        result = np.apply_along_axis(
            lambda v: np.convolve(np.pad(v, width, mode="edge"), kernel, mode="valid"), dimension, result
        )
    return result


def Lookup(grid, x, z, x0, z0, spacing):
    xx = np.clip((x - x0) / spacing, 0, grid.shape[1] - 1.001)
    zz = np.clip((z - z0) / spacing, 0, grid.shape[0] - 1.001)
    col = xx.astype(np.int32)
    row = zz.astype(np.int32)
    u, v = xx - col, zz - row
    return (
        (1 - u) * (1 - v) * grid[row, col]
        + u * (1 - v) * grid[row, col + 1]
        + (1 - u) * v * grid[row + 1, col]
        + u * v * grid[row + 1, col + 1]
    )


# The target field is constructed from references before the shipping mesh is
# sampled. Distances, bounds and pose are fixed; no target is computed from
# the residual of the model being checked.
FIELD_ORIGIN = (185.0, 145.0)
FIELD_STEP = 0.55


def PortraitTargets(frontImage, views):
    step = FIELD_STEP
    x0, y0 = FIELD_ORIGIN
    px, py = np.meshgrid(x0 + step * np.arange(508), y0 + step * np.arange(596))
    frontImage = Blur(frontImage, frontImage.shape[0] / 650 * 1.28)
    imageH, imageW = frontImage.shape
    raw = Lookup(frontImage, px * imageW / 650, py * imageH / 650, 0, 0, 1)
    # Nose is the near-face datum. The profile at the upper and lower lip
    # crests independently constrains the grayscale-to-metre conversion.
    noseGray = float(
        np.percentile(
            frontImage[
                round(287 * imageH / 650) : round(309 * imageH / 650),
                round(313 * imageW / 650) : round(337 * imageW / 650),
            ],
            97,
        )
    )
    metresPerGray = 0.00032
    target = -0.1200 + metresPerGray * (noseGray - raw)
    xyz = Unproject(px, py, target)
    x, y, z = np.moveaxis(xyz, -1, 0)
    h, w = views.shape
    ax = (1540.215 * x + 1230.130 * y + 19.853 * z + 1046.184) * w / 2160
    ay = (-6.465 * x + 61.830 * y - 2025.776 * z + 3690.125) * h / 720
    angular = Lookup(views, ax, ay, 0, 0, 1)
    localOblique = np.clip(-0.00013 * (Blur(angular, 3.0) - Blur(angular, 15.0)), -0.0013, 0.0013)
    fullTarget = target.copy()
    # The bridge and alae share the same nose-tip datum as the lips. Bring
    # their centre forward/back with the reference to keep the side contour
    # continuous between the sockets, tip, philtrum and chin.
    weights = (1 - Smooth(20, 49, np.abs(px - 325))) * Smooth(193, 225, py) * (1 - Smooth(288, 312, py))
    for eye, outline in enumerate((LEFT_EYE, RIGHT_EYE)):
        knots = outline[0]
        upper, lower, edge = EyeDistances(px, py, outline)
        horizontal = np.maximum(knots[0] - px, px - knots[-1])
        outer = np.maximum(upper - py, py - lower)
        footprint = (1 - Smooth(1, 21, horizontal)) * (1 - Smooth(9, 30, outer))
        globe = EyeDepth(px, py, eye)
        lid = np.where(py < (upper + lower) * 0.5, 0.00058, 0.00037)
        globeBlend = (1 - Smooth(-0.6, 2.3, outer)) * Smooth(-1.5, 2.5, -horizontal)
        tissue = target + 0.38 * localOblique * Smooth(2.0, 9.0, outer)
        # Change from the recessed socket to the free edge of each actual
        # lid over its thickness. Away from the margin retain the reference's
        # broad orbital depth rather than extending the globe to the eyebrow.
        frontOfGlobe = np.minimum(tissue, globe - 0.00020)
        physical = tissue + (frontOfGlobe - tissue) * (1 - Smooth(4, 15, outer)) * Smooth(
            -2, 4, -horizontal
        )
        surface = physical + (globe - lid - physical) * globeBlend
        fullTarget += footprint * (surface - target)
        weights = np.maximum(weights, footprint)

    upper, join, lower = [Curve(px, LIP_X, line) for line in (LIP_TOP, LIP_JOIN, LIP_BOTTOM)]
    mouthWeight = (1 - Smooth(3, 34, np.maximum(LIP_X[0] - px, px - LIP_X[-1]))) * (
        1 - Smooth(5, 23, np.maximum(upper - py, py - lower))
    )
    sideRows = (484, 488, 492, 494, 496, 498, 500, 502, 504, 506, 508, 510, 512, 514, 516, 520)
    sideX = (685, 686, 685, 684, 683, 683, 684, 686, 689, 688, 687, 687, 689, 693, 694, 696)
    row = np.interp(py, (325, 343, 350, 354, 364, 374, 381, 392), (484, 491, 495, 497, 504, 509, 512, 519))
    profile = -0.1200 + (Curve(row, sideRows, sideX) - 673) * 1.83 / 1409
    sidePanel = views[:, round(w * 1450 / 2160) : round(w * 1750 / 2160)]
    outlineX = (np.argmax(sidePanel > 30, axis=1) + round(w * 1450 / 2160)) * 2160 / w
    viewRow = np.interp(
        py, (325, 343, 350, 354, 364, 374, 381, 392), (354, 373, 380, 384, 400, 415, 423, 433)
    )
    other = -0.1200 + (np.interp(viewRow * h / 720, np.arange(h), outlineX) - 1520) * 0.000635
    profile += 0.32 * np.clip(other - profile, -0.0015, 0.0015)
    # Use the photographed side envelope to set the sagittal datum of the
    # relative frontal slices. Preserve transverse relief directly from depth.
    centerCols = (px[0] >= 304) & (px[0] <= 346)
    frontLine = np.percentile(target[:, centerCols], 4, axis=1)
    # Apply the sagittal constraint in local lip coordinates. A horizontal
    # correction through the whole mouth would cut across the Cupid's bow.
    atUpper = Curve(np.array([325.0]), LIP_X, LIP_TOP)[0]
    atJoin = Curve(np.array([325.0]), LIP_X, LIP_JOIN)[0]
    atLower = Curve(np.array([325.0]), LIP_X, LIP_BOTTOM)[0]
    centralY = np.where(
        py < join,
        atJoin + (py - join) * (atJoin - atUpper) / np.maximum(4.0, join - upper),
        atJoin + (py - join) * (atLower - atJoin) / np.maximum(4.0, lower - join),
    )
    centralY = np.where(py < upper, atUpper + (py - upper), centralY)
    centralY = np.where(py > lower, atLower + (py - lower), centralY)
    adjust = Blur(profile - frontLine[:, None], 2.8)
    correction = np.interp(centralY, py[:, 0], adjust[:, 0])
    taper = (1 - Smooth(24, 60, np.abs(px - 325))) * Smooth(322, 343, py) * (1 - Smooth(383, 403, py))
    mouth = (
        target
        + np.clip(correction, -0.0054, 0.0054) * taper
        + 0.18 * localOblique * (1 - np.exp(-(((px - 325) / 20) ** 2)))
    )
    # Depth predictions carry slight high-frequency tonal variation at the
    # philtrum. Roll those transitions as a surface, not as displacement noise.
    mouthCap = 1 - Smooth(
        1.0, 7.0, np.minimum(np.abs(py - join), np.minimum(np.abs(py - upper), np.abs(py - lower)))
    )
    mouth = Blur(mouth, 3.9) * (1 - mouthCap * 0.43) + mouth * (mouthCap * 0.43)
    fullTarget += mouthWeight * (Blur(mouth, 1.75) - target)
    weights = np.maximum(weights, mouthWeight)
    # The cheek next to a commissure can occlude the reference lip from the
    # side even when the frontal lip itself coincides. Carry the fitted oral
    # plane across the surrounding muzzle before feathering it into the jaw.
    muzzle = (1 - Smooth(58, 86, np.abs(px - 325))) * Smooth(308, 334, py) * (1 - Smooth(391, 416, py))
    weights = np.maximum(weights, muzzle)
    # Corneal domes and tear beds are genuinely different surfaces from the
    # drawn skin. Their silhouettes are fixed by the traced lid margins.
    for i, outline in enumerate((LEFT_EYE, RIGHT_EYE)):
        _, _, inside = EyeDistances(px, py, outline)
        b = Smooth(-0.15, 0.38, inside)
        globe = EyeDepth(px, py, i)
        fullTarget += (globe - fullTarget) * b
    return fullTarget, weights, raw


def FitPortrait(points, triangles, regions, normals, faceRegion, guide, threeViews):
    target, weight, _ = PortraitTargets(guide, threeViews)
    sx, sy = Project(points).T
    y = points[:, 1]
    depth = Lookup(target, sx, sy, *FIELD_ORIGIN, FIELD_STEP)
    amount = (
        Lookup(weight, sx, sy, *FIELD_ORIGIN, FIELD_STEP)
        * (regions == faceRegion)
        * (1 - Smooth(-0.050, -0.025, y))
    )
    from mathutils import Vector
    from mathutils.bvhtree import BVHTree

    origin = Vector((0, -1.331, 1.655))
    frontFaces = triangles[regions[triangles[:, 0]] == faceRegion]
    tree = BVHTree.FromPolygons([Vector(p) for p in points], frontFaces, all_triangles=True)
    frontY = y.copy()
    for i in np.flatnonzero(amount > 0):
        direction = (Vector(points[i]) - origin).normalized()
        hit, _, _, _ = tree.ray_cast(origin, direction, 1.60)
        if hit is not None:
            frontY[i] = min(y[i], hit.y)
    # Preserve the thickness of self-occluded surfaces (in particular the
    # nostril sill) instead of collapsing different layers onto one Z value.
    fitted = Unproject(sx, sy, y + (depth - frontY) * amount)
    normalMask = amount * (1 - Smooth(0.00020, 0.0018, y - frontY))
    # Surface normals come from physical depth derivatives and welded
    # geometry. A hard ramp in an 8-bit guide must not become a shading seam.
    gx, gy = np.meshgrid(
        FIELD_ORIGIN[0] + np.arange(target.shape[1]) * FIELD_STEP,
        FIELD_ORIGIN[1] + np.arange(target.shape[0]) * FIELD_STEP,
    )
    xyz = Unproject(gx, gy, target)
    dv, du = np.gradient(xyz, axis=(0, 1))
    n = np.cross(dv, du)
    n /= np.maximum(1e-15, np.linalg.norm(n, axis=2, keepdims=True))
    surface = np.stack([Lookup(n[:, :, k], sx, sy, *FIELD_ORIGIN, FIELD_STEP) for k in range(3)], axis=1)
    surface /= np.maximum(1e-12, np.linalg.norm(surface, axis=1, keepdims=True))
    adjusted = normals * (1 - normalMask[:, None]) + surface * normalMask[:, None]
    adjusted /= np.maximum(1e-12, np.linalg.norm(adjusted, axis=1, keepdims=True))
    return fitted, FinishSkinNormals(fitted, triangles, regions, faceRegion, adjusted)


# Iris center, anterior cornea depth and globe radii in metres.
GLOBES = ((268.9, 227.7, -0.0858), (380.1, 226.2, -0.0861))
RADII = np.array([0.0137, 0.01215, 0.01215])


def Unproject(px, py, depth):
    factor = (1.331 + depth) * BIND_IPD / (FOCAL_PX * PORTRAIT_IPD)
    return np.stack(
        (
            (px - 324.1 - 2.2 * PORTRAIT_IPD / BIND_IPD) * factor,
            depth,
            1.655 - (py - 227.4 - 116.5 * PORTRAIT_IPD / BIND_IPD) * factor,
        ),
        axis=-1,
    )


def GlobeCenter(index):
    sx, sy, front = GLOBES[index]
    return Unproject(sx, sy, front) + [0, RADII[1], 0]


def EyeDepth(px, py, index):
    center = GlobeCenter(index)
    unit = Unproject(px, py, np.zeros_like(px)) - np.array([0, -1.331, 1.655])
    unit /= 1.331
    origin = np.array([0, -1.331, 1.655]) - center
    a = np.sum((unit / RADII) ** 2, axis=-1)
    b = np.sum(unit * (origin / RADII**2), axis=-1)
    c = np.sum((origin / RADII) ** 2) - 1.0
    disc = b * b - a * c
    # Continue the tangent region under the canthus without the infinite
    # slope at the sphere's equator. In the visible central eye use exact rays.
    r = np.sqrt(np.maximum(disc, 0)) / a
    edge = 0.0031
    relaxed = np.maximum(0.0010, 0.5 * edge + disc / (2 * edge * a * a))
    radius = np.where(r >= edge, r, relaxed)
    depth = -1.331 - b / a - radius
    pos = Unproject(px, py, depth)
    t = np.clip(np.hypot(pos[..., 0] - center[0], pos[..., 2] - center[2]) / 0.00635, 0, 1)
    return depth - 0.00065 * (1 - t * t) ** 2


def Globes():
    points, normals, uv, faces, counts = [], [], [], [], []
    irisRadius, pupilRadius = 0.00565, 0.00245
    for side, tile in enumerate(CORNEA_CHARTS):
        first = len(points)
        center = GlobeCenter(side)
        frontAxis = np.array([0.0, -1.0, 0.0])
        # The cornea is a shallow aspherical cap over the globe. Two exact
        # concentric loops locate the limbus and pupil on the optical axis.
        angles = np.unique(
            np.r_[
                np.linspace(0, np.pi, 35),
                np.arcsin(pupilRadius / RADII[0]),
                np.arcsin(irisRadius / RADII[0]),
                np.arcsin(0.00635 / RADII[0]),
            ]
        )
        sectors = 60
        local = [frontAxis]
        for angle in angles[1:-1]:
            for phi in np.arange(sectors) * 2 * np.pi / sectors:
                local.append((np.sin(angle) * np.cos(phi), -np.cos(angle), np.sin(angle) * np.sin(phi)))
        local.append(-frontAxis)
        unit = np.asarray(local)
        coords = center + unit * RADII
        front = unit[:, 1] < 0
        radial = np.hypot(coords[:, 0] - center[0], coords[:, 2] - center[2])
        t = np.clip(radial / 0.00635, 0, 1)
        cornea = front * 0.00065 * (1 - t * t) ** 2
        coords[:, 1] -= cornea
        n = unit / RADII
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        slope = front * 4 * 0.00065 * t * (1 - t * t) / 0.00635
        n[:, 0] += slope * (coords[:, 0] - center[0]) / np.maximum(radial, 1e-9)
        n[:, 2] += slope * (coords[:, 2] - center[2]) / np.maximum(radial, 1e-9)
        n /= np.linalg.norm(n, axis=1, keepdims=True)
        tex = ChartUv(Project(coords), GLOBES[side][:2], (31, 26), tile)
        localFaces = []
        rows = len(angles) - 1
        for i in range(sectors):
            a, b = 1 + i, 1 + (i + 1) % sectors
            localFaces.append((0, a, b))
            for j in range(rows - 2):
                low, adjacent = a + j * sectors, b + j * sectors
                localFaces.extend(
                    ((low, low + sectors, adjacent + sectors), (low, adjacent + sectors, adjacent))
                )
            localFaces.append((a + (rows - 2) * sectors, len(unit) - 1, b + (rows - 2) * sectors))
        points.extend(coords)
        normals.extend(n)
        uv.extend(tex)
        faces.extend(np.asarray(localFaces) + first)
        counts.append(len(coords))
    return np.asarray(points), np.asarray(normals), np.asarray(uv), np.asarray(faces), counts


def SeatEyes(points, normals, triangles, uv, joints, weights, inside):
    """Open the traced skin, then turn its thickness into the socket bed."""
    retained = triangles[~(inside[0] | inside[1])]
    allPoints, allNormals, allUv = [points], [normals], [uv]
    allJoints, allWeights, faces = [joints], [weights], [retained]
    first = len(points)
    counts, bedRanges = [], []
    for i, chosen in enumerate(inside):
        originals, local = np.unique(triangles[chosen], return_inverse=True)
        local = local.reshape(-1, 3)
        parent = points[originals]
        samples = Project(parent)
        sx, sy = samples.T
        pupilX, pupilY, _ = GLOBES[i]
        # Upper and lower lid margins turn inward at their common boundary.
        # Original and inset ring share reference coordinates and skin weights.
        xKnots = (LEFT_EYE, RIGHT_EYE)[i][0]
        endFade = Smooth(xKnots[0] + 0.2, xKnots[0] + 6, sx) * (
            1 - Smooth(xKnots[-1] - 6, xKnots[-1] - 0.2, sx)
        )
        x1 = sx + 0.004 * endFade * (pupilX - sx)
        y1 = sy + 0.085 * endFade * (pupilY - sy)
        depth = EyeDepth(x1, y1, i) + 0.00080
        center = GlobeCenter(i)
        rad = np.hypot((parent[:, 0] - center[0]) / RADII[0], (parent[:, 2] - center[2]) / RADII[2])
        central = 1 - Smooth(0.76, 1.02, rad)
        depth = central * depth + (1 - central) * (parent[:, 1] + 0.00019 * endFade)
        bed = Unproject(x1, y1, depth)
        baseNormals = bed - GlobeCenter(i)
        baseNormals /= np.linalg.norm(baseNormals, axis=1, keepdims=True)
        bedRanges.append((sum(len(part) for part in faces), len(local)))
        faces.append(local + first)
        _, weld = np.unique(np.rint(parent * 1e6).astype(np.int32), axis=0, return_inverse=True)
        directed = np.vstack((local[:, [0, 1]], local[:, [1, 2]], local[:, [2, 0]]))
        pairs = np.sort(weld[directed], axis=1)
        _, index, n = np.unique(pairs, axis=0, return_index=True, return_counts=True)
        boundary = directed[index[n == 1]]
        edgeCenters = samples[boundary].mean(axis=1)
        _, _, margin = EyeDistances(*edgeCenters.T, (LEFT_EYE, RIGHT_EYE)[i])
        boundary = boundary[np.abs(margin) < 1.2]
        allPoints.append(bed)
        allNormals.append(baseNormals)
        allUv.append(uv[originals])
        allJoints.append(joints[originals])
        allWeights.append(weights[originals])
        first += len(bed)

        # The cut edge of a lid faces the eye, not the camera. Give this
        # narrow return its own bevel normals instead of interpolating from
        # the broad forehead/cheek surface straight onto the globe.
        edgeVertices, remapped = np.unique(boundary, return_inverse=True)
        e0, e1 = remapped.reshape(-1, 2).T
        idx = originals[edgeVertices]
        pc = samples[edgeVertices]
        upper, lower, _ = EyeDistances(*pc.T, (LEFT_EYE, RIGHT_EYE)[i])
        upperEdge = np.abs(pc[:, 1] - upper) < np.abs(pc[:, 1] - lower)
        sectionNormals = np.column_stack(
            (0.23 * (pc[:, 0] - pupilX) / 30, -0.56 * np.ones(len(pc)), np.where(upperEdge, -0.80, 0.74))
        )
        bevel = (0.30 + 0.70 * endFade[edgeVertices])[:, None]
        sectionNormals = sectionNormals * bevel + normals[idx] * (1 - bevel)
        sectionNormals /= np.linalg.norm(sectionNormals, axis=1, keepdims=True)
        length = len(idx)
        outer = first
        inner = first + length
        faces.extend(
            (
                np.stack((outer + e0, outer + e1, inner + e1), axis=1),
                np.stack((outer + e0, inner + e1, inner + e0), axis=1),
            )
        )
        allPoints.extend((points[idx], bed[edgeVertices]))
        allNormals.extend((sectionNormals, sectionNormals))
        allUv.extend((uv[idx], uv[idx]))
        allJoints.extend((joints[idx], joints[idx]))
        allWeights.extend((weights[idx], weights[idx]))
        first += 2 * length
        counts.append(int(len(boundary)))
    return (
        tuple(np.vstack(x) for x in (allPoints, allNormals, allUv, faces, allJoints, allWeights)),
        counts,
        bedRanges,
    )


# A 512-pixel strip reserved for the two sockets and the lips. The original
# body islands are downsampled vertically only, at final atlas assembly.
ATLAS = 4096
ORIGINAL_HEIGHT = 3584
PATCHES = (
    ((268.9, 228.0), (48.0, 29.0), (16, 16, 772, 492)),
    ((380.1, 226.5), (48.0, 29.0), (788, 16, 1544, 492)),
    ((325.0, 363.7), (65.0, 39.0), (1560, 16, 2540, 492)),
)
CORNEA_CHARTS = ((2560, 16, 3300, 492), (3320, 16, 4060, 492))


def ChartUv(samples, center, halfSize, tile):
    # Staging V coordinates above 1 distinguish these from existing body UVs.
    k = (samples - np.asarray(center)) / (2 * np.asarray(halfSize)) + 0.5
    xy = np.asarray(tile[:2]) + k * (np.asarray(tile[2:]) - tile[:2])
    return xy / ATLAS + [0, 1]


def HeadContourPatch(points, normals, uv, tris, region, dense, faceRegion):
    from mathutils import Vector
    from mathutils.geometry import delaunay_2d_cdt
    from mathutils.bvhtree import BVHTree

    plate = Project(points)
    faceIndices = tris[region[tris[:, 0]] == faceRegion]
    tree = BVHTree.FromPolygons([Vector(p) for p in points], faceIndices, all_triangles=True)
    _, welded = np.unique(np.rint(points * 100000).astype(np.int32), axis=0, return_inverse=True)
    origin = Vector((0, -1.331, 1.655))
    head = np.median(
        dense[
            faceIndices[
                (points[faceIndices, 2].mean(1) > 1.61) & (points[faceIndices, 1].mean(1) < -0.07)
            ].ravel()
        ],
        axis=0,
    )
    head /= head.sum()
    newPoints, newNormals, newUv, newWeights, patchFaces = [], [], [], [], []
    removed = np.zeros(len(tris), dtype=bool)
    apertureFaces = [[], []]
    lowerLipFaces = []
    contact = []
    report = []
    centers = plate[tris].mean(axis=1)
    for i, (center, selectionSize, chart) in enumerate(PATCHES):
        metric = ((centers - center) / selectionSize) ** 2
        inside = (
            (metric.sum(axis=1) < 1)
            & (region[tris[:, 0]] == faceRegion)
            & (points[tris, 1].mean(1) < -0.051)
        )
        removed |= inside
        selected = tris[inside]
        edge = np.vstack((selected[:, [0, 1]], selected[:, [1, 2]], selected[:, [2, 0]]))
        pair = np.sort(welded[edge], axis=1)
        k, first, counts = np.unique(pair, axis=0, return_index=True, return_counts=True)
        boundary = edge[first[counts == 1]]
        adjacency = {}
        representative = {}
        for a, b in boundary:
            aKey, bKey = welded[a], welded[b]
            adjacency.setdefault(aKey, []).append(bKey)
            adjacency.setdefault(bKey, []).append(aKey)
            representative[aKey], representative[bKey] = a, b
        if any(len(n) != 2 for n in adjacency.values()):
            raise ValueError("Non-manifold outer portrait boundary")
        start = next(iter(adjacency))
        loop = [start]
        previous = None
        current = start
        while True:
            following = next(v for v in adjacency[current] if v != previous)
            if following == start:
                break
            if following in loop:
                raise ValueError("Overlapping portrait boundary")
            loop.append(following)
            previous, current = current, following
        if len(loop) != len(adjacency):
            raise ValueError("Multiple portrait boundaries")
        rim = np.array([representative[id] for id in loop])
        coords = list(plate[rim])
        segments = []
        contourData = []

        def Trace(xs, ys):
            begin = len(coords)
            coords.extend(np.c_[xs, ys])
            segments.extend((begin + j, begin + j + 1) for j in range(len(xs) - 1))

        if i < 2:
            knots, top, bottom = (LEFT_EYE, RIGHT_EYE)[i]
            xs = np.unique(np.r_[knots, np.linspace(knots[0], knots[-1], 49)])
            t = Curve(xs, knots, top)
            b = Curve(xs, knots, bottom)
            taper = np.sin(np.pi * (xs - xs[0]) / (xs[-1] - xs[0]))
            for lift in (-14.0, -8.0, -4.0, -1.3, 0.0):
                Trace(xs, t + lift * taper)
            for drop in (0.0, 1.25, 3.6, 7.0, 13.0):
                Trace(xs, b + drop * taper)
            Trace(xs, 0.5 * (t + b))
            contourData = (xs, t, b)
        else:
            xs = np.unique(np.r_[LIP_X, np.linspace(LIP_X[0], LIP_X[-1], 63)])
            t, j, b = [Curve(xs, LIP_X, line) for line in (LIP_TOP, LIP_JOIN, LIP_BOTTOM)]
            taper = np.sin(np.pi * (xs - xs.min()) / np.ptp(xs))
            for border in (
                t - 9 * taper,
                t - 3 * taper,
                t,
                0.70 * t + 0.30 * j,
                0.44 * t + 0.56 * j,
                0.18 * t + 0.82 * j,
                0.06 * t + 0.94 * j,
                j,
                0.93 * j + 0.07 * b,
                0.73 * j + 0.27 * b,
                0.48 * j + 0.52 * b,
                0.25 * j + 0.75 * b,
                b,
                b + 4 * taper,
                b + 9 * taper,
            ):
                Trace(xs, border)
        # Auxiliary vertices distribute curvature through the transition into
        # the cheek. Constraint rows, not a texture edge, define the features.
        for row in np.arange(-selectionSize[1], selectionSize[1] + 1.0, 3.3):
            for column in np.arange(-selectionSize[0], selectionSize[0] + 1.0, 3.3):
                if (column / selectionSize[0]) ** 2 + (row / selectionSize[1]) ** 2 < 0.93:
                    coords.append(np.asarray(center) + [column, row])
        outV, _, outTris, lookup, _, _ = delaunay_2d_cdt(
            [Vector(p) for p in coords], segments, [list(range(len(rim)))], 1, 0.00009, True
        )

        # Filter by the nonconvex outer polygon as well as the CDT constraints.
        def InsidePolygon(xy):
            x, y = xy
            ring = plate[rim]
            x1, y1 = ring.T
            x2, y2 = np.roll(ring, -1, axis=0).T
            selected = (y1 > y) != (y2 > y)
            return bool(
                np.count_nonzero(
                    x
                    < (x2[selected] - x1[selected]) * (y - y1[selected]) / (y2[selected] - y1[selected])
                    + x1[selected]
                )
                % 2
            )

        originIndex = len(points) + len(newPoints)
        inputSources = [next((idx for idx in matches if idx < len(rim)), None) for matches in lookup]
        chartHalf = np.array(selectionSize) + 10
        for xy, border in zip(outV, inputSources):
            sample = np.asarray(xy)
            if border is not None:
                p = points[rim[border]]
                n = normals[rim[border]]
                w = dense[rim[border]]
            else:
                ray = Vector(Unproject(sample[0], sample[1], 0.0)) - origin
                hit, _, faceIndex, _ = tree.ray_cast(origin, ray.normalized(), 1.6)
                if hit is None:
                    raise ValueError("Eye or lip sample missed the donor head")
                p = np.asarray(hit)
                tri = faceIndices[faceIndex]
                a, b, c = points[tri]
                v0, v1, v2 = b - a, c - a, p - a
                d00, d01, d11 = v0 @ v0, v0 @ v1, v1 @ v1
                denom = d00 * d11 - d01 * d01
                if abs(denom) < 1e-21:
                    bary = np.array([1.0, 0.0, 0.0])
                else:
                    beta = (d11 * (v2 @ v0) - d01 * (v2 @ v1)) / denom
                    gamma = (d00 * (v2 @ v1) - d01 * (v2 @ v0)) / denom
                    bary = np.array([1 - beta - gamma, beta, gamma])
                n = bary @ normals[tri]
                n /= np.linalg.norm(n)
                w = head
            newPoints.append(p)
            newNormals.append(n)
            newWeights.append(w)
            newUv.append(ChartUv(sample, center, chartHalf, chart))
        if i == 2:
            seamKnots = np.unique(np.r_[LIP_X, np.linspace(LIP_X[0], LIP_X[-1], 63)])
            contactLine = Curve(seamKnots, LIP_X, LIP_JOIN)
            for j, xy in enumerate(outV):
                x, y = xy
                if (
                    seamKnots[0] - 0.0002 <= x <= seamKnots[-1] + 0.0002
                    and abs(y - np.interp(x, seamKnots, contactLine)) < 0.0005
                ):
                    contact.append((x, j + originIndex))
        insideCount = 0
        for face in outTris:
            tri = list(face)
            corners = np.array([outV[j] for j in tri])
            mid = corners.mean(axis=0)
            if not InsidePolygon(mid):
                continue
            # In the portrait, +Y is down. Winding must face Blender -Y.
            if np.linalg.det(np.stack((corners[1] - corners[0], corners[2] - corners[0]))) > 0:
                tri.reverse()
            indices = np.asarray(tri) + originIndex
            if i < 2:
                xs, upper, lower = contourData
                if xs[0] < mid[0] < xs[-1] and np.interp(mid[0], xs, upper) < mid[1] < np.interp(
                    mid[0], xs, lower
                ):
                    apertureFaces[i].append(len(patchFaces))
            elif mid[1] > np.interp(mid[0], seamKnots, contactLine):
                lowerLipFaces.append(len(patchFaces))
            patchFaces.append(indices)
            insideCount += 1
        report.append({"outerBoundaryVertices": len(rim), "surfaceTriangles": insideCount})
    existing = tris[~removed]
    masks = []
    for indices in apertureFaces:
        mask = np.zeros(len(existing) + len(patchFaces), dtype=bool)
        mask[len(existing) + np.asarray(indices)] = True
        masks.append(mask)
    lips = (
        np.array([index for _, index in sorted(contact)], dtype=np.int32),
        len(existing) + np.asarray(lowerLipFaces),
    )
    return (
        np.vstack((points, newPoints)),
        np.vstack((normals, newNormals)),
        np.vstack((uv, newUv)),
        np.vstack((existing, patchFaces)),
        np.r_[region, np.full(len(newPoints), faceRegion, dtype=np.uint8)],
        np.vstack((dense, newWeights)),
        masks,
        report,
        lips,
    )


def FinishSkinNormals(points, triangles, region, faceRegion, normals):
    faceTris = triangles[region[triangles[:, 0]] == faceRegion]
    ids, inverse = np.unique(np.rint(points * 1e6).astype(np.int32), axis=0, return_inverse=True)
    unit = np.zeros((len(ids), 3))
    edges = np.roll(points[faceTris], -1, axis=1) - points[faceTris]
    faceN = np.cross(edges[:, 0], -edges[:, 2])
    faceN /= np.maximum(1e-16, np.linalg.norm(faceN, axis=1, keepdims=True))
    edges /= np.maximum(1e-16, np.linalg.norm(edges, axis=2, keepdims=True))
    for side in range(3):
        angle = np.arccos(np.clip(np.sum(-edges[:, side] * edges[:, (side - 1) % 3], axis=1), -1, 1))
        np.add.at(unit, inverse[faceTris[:, side]], faceN * angle[:, None])
    unit /= np.maximum(1e-16, np.linalg.norm(unit, axis=1, keepdims=True))
    pairs = np.unique(
        np.sort(np.concatenate([inverse[faceTris[:, [i, (i + 1) % 3]]] for i in range(3)]), axis=1), axis=0
    )
    a, b = pairs.T
    for step in range(2):
        average = np.zeros_like(unit)
        np.add.at(average, a, unit[b])
        np.add.at(average, b, unit[a])
        average /= np.maximum(1e-16, np.linalg.norm(average, axis=1, keepdims=True))
        unit = 0.54 * unit + 0.46 * average
        unit /= np.maximum(1e-16, np.linalg.norm(unit, axis=1, keepdims=True))
    sx, sy = Project(points).T
    mask = np.zeros(len(points))
    for center, half, _ in PATCHES:
        radius = np.hypot((sx - center[0]) / half[0], (sy - center[1]) / half[1])
        mask = np.maximum(mask, 1 - Smooth(0.55, 1.35, radius))
    mask *= (region == faceRegion) & (points[:, 1] < -0.053)
    result = normals * (1 - (0.32 * mask[:, None])) + unit[inverse] * (0.32 * mask[:, None])
    return result / np.maximum(1e-12, np.linalg.norm(result, axis=1, keepdims=True))
