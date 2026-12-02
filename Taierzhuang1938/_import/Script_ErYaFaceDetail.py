"""Front registration of Er Ya's approved 2048 px Weathered V2 head."""
import numpy as np

# Pupil centres in the rest mesh, tracked individually on the V2 plate.
EYES = ((-.03130, 1.19050), (.03100, 1.19065))
EYE_TILES = ((2682, 2070, 264, 164), (1782, 3126, 264, 164))
EYE_TEXTURE_HALF_WIDTH = .0315
EYE_TEXTURE_HALF_HEIGHT = .0200
ORBIT_RADII = (.0287, .0172)
LIP_CENTER = (-.00135, 1.1227)
LIP_RADII = (.0325, .0203)
LIP_TEXTURE_RADIUS = (.0345, .0216)
LIP_TILE = (1138, 2058, 300, 174)
HEAD_HASH = "ddd8e1f3397fe304515a3cb4248ad9cfcca90eba8a1529203397163aa5785a0c"
HEAD_HEIGHTS = (1.035, 1.082, 1.1223, 1.1492, 1.1905, 1.210, 1.300)
PLATE_ROWS = (1873, 1592, 1335, 1175, 895, 766, 170)
PLATE_CENTERS = (1026, 1029, 1033.5, 1026.5, 1030.5, 1030, 1023)
PIXELS_PER_METER = 6500.0
LIDS = (
    ((735, 755, 782, 814, 844, 875, 895, 906, 909),
     (901, 890, 877, 870, 870, 880, 898, 915, 925),
     (901, 911, 922, 930, 931, 927, 923, 924, 925)),
    ((1155, 1161, 1179, 1201, 1231, 1264, 1290, 1313, 1330),
     (924, 902, 883, 869, 865, 867, 876, 887, 898),
     (924, 924, 924, 929, 930, 927, 917, 907, 898)),
)
NARES = ((-.00880, 1.14879), (.01053, 1.14903))
# Visible inner contours read from the Weathered V2 portrait in source pixels.
NARE_TRACES = (
    ((948, 951, 957, 963, 969, 975, 981, 987, 990),
     (1180, 1177, 1173, 1172, 1171, 1171, 1172, 1174, 1177),
     (1180, 1184, 1183, 1184, 1185, 1186, 1184, 1180, 1177)),
    ((1073, 1077, 1083, 1089, 1095, 1101, 1107, 1113, 1117),
     (1176, 1173, 1171, 1170, 1169, 1170, 1171, 1174, 1178),
     (1176, 1179, 1183, 1186, 1185, 1183, 1181, 1181, 1178)),
)
NOSE_RADII = (.0074, .0050)
NOSE_TEXTURE_RADII = (.0081, .0062)
NOSE_TILES = ((3920, 2680, 120, 76), (3920, 2870, 120, 76))
LIP_COLS = (881, 905, 935, 965, 992, 1017, 1036, 1060, 1085, 1110, 1138, 1164)
LIP_JOIN = (1346, 1343, 1339, 1332, 1331, 1335, 1336, 1333, 1331, 1335, 1341, 1346)

# From the original left-view edge, checked against the relative-depth mask.
# Side rows 279 and 324 align to the tip of the nose and the closed lip seam.
SIDE_MOUTH_ROWS = (294, 297, 300, 306, 312, 315, 318, 321, 324, 327, 330, 333,
                   336, 339, 342, 345, 348, 354, 360)
SIDE_MOUTH_COLS = (846, 847, 846, 843, 841, 841, 842, 844, 848, 848, 847, 847,
                   849, 851, 853, 855, 856, 856, 856)
SIDE_PIXELS_PER_METER = 1355.42

# V2 frontal inverse-depth drop relative to the middle at each height.
# These are coarse samples from the 16-bit guide. The original side edge
# supplies the scale, and the bound scan supplies the transverse depth scale.
LIP_DEPTH_X = (-.033, -.022, -.011, 0., .011, .022, .033)
LIP_DEPTH_Z = (1.102, 1.108, 1.114, 1.118, 1.122, 1.126, 1.132, 1.138, 1.143)
LIP_DEPTH_LOSS = (
    (.753, .326, .109, 0., .061, .237, .639),
    (.537, .224, .009, 0., -.026, .153, .490),
    (.719, .520, .233, 0., .167, .464, .684),
    (.660, .560, .243, 0., .149, .494, .623),
    (.507, .329, .208, 0., .159, .316, .479),
    (.676, .444, .226, 0., .181, .430, .653),
    (.651, .437, .203, 0., .137, .398, .622),
    (.503, .350, .159, 0., .101, .314, .466),
    (.449, .332, .187, 0., .114, .312, .401),
)


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Bell(value, radius):
    return np.exp(-.5 * (value / radius) ** 2)


def ReferencePixels(x, z):
    col = np.interp(z, HEAD_HEIGHTS, PLATE_CENTERS) + x * PIXELS_PER_METER
    row = np.interp(z, HEAD_HEIGHTS, PLATE_ROWS)
    return col, row


def TracedCurve(x, columns, rows):
    """Shape-preserving cubic interpolation through the labelled contour pixels."""
    knots = np.asarray(columns, dtype=float)
    levels = np.asarray(rows, dtype=float)
    h = np.diff(knots)
    d = np.diff(levels) / h
    tangent = np.zeros_like(levels)
    tangent[0], tangent[-1] = d[0], d[-1]
    monotone = d[:-1] * d[1:] > 0
    w0, w1 = 2*h[1:] + h[:-1], h[1:] + 2*h[:-1]
    tangent[1:-1][monotone] = (w0[monotone] + w1[monotone]) / (
        w0[monotone] / d[:-1][monotone] + w1[monotone] / d[1:][monotone])
    x = np.clip(x, knots[0], knots[-1])
    i = np.clip(np.searchsorted(knots, x, side="right") - 1, 0, len(h)-1)
    t = (x - knots[i]) / h[i]
    return ((2*t**3 - 3*t**2 + 1) * levels[i] + (t**3 - 2*t**2 + t) * h[i] * tangent[i]
            + (-2*t**3 + 3*t**2) * levels[i+1] + (t**3 - t**2) * h[i] * tangent[i+1])


def LidRows(x, z, eye):
    col, row = ReferencePixels(x, z)
    cols, upper, lower = LIDS[0 if eye[0] < 0 else 1]
    return col, row, TracedCurve(col, cols, upper), TracedCurve(col, cols, lower), cols


def EyeOpening(x, z, eye):
    col, row, upper, lower, cols = LidRows(x, z, eye)
    return np.minimum.reduce([row - upper, lower - row, col - cols[0], cols[-1] - col]) / PIXELS_PER_METER


def EyeGlobe(x, z, eye):
    dx, dz = x - eye[0], z - eye[1]
    radius = .0178
    # Effective glancing cross-section of the globe in frontal projection.
    span = np.maximum(.00002, radius ** 2 - (.82 * dx) ** 2 - (.97 * dz) ** 2)
    chord = np.sqrt(span)
    lens = np.exp(-(dx / .0064) ** 2 - (dz / .0061) ** 2)
    slope = np.sign(eye[0]) * .32
    y = -.11200 + radius - chord + slope * dx - .00055 * lens
    gx = .82 ** 2 * dx / chord + slope + .00110 * lens * dx / .0064 ** 2
    gz = .97 ** 2 * dz / chord + .00110 * lens * dz / .0061 ** 2
    normal = np.stack((gx, -np.ones_like(gx), gz), axis=-1)
    return y, normal / np.linalg.norm(normal, axis=-1, keepdims=True)


LIP_OUTER_COLS = (881, 904, 930, 955, 978, 994, 1018, 1033, 1050, 1064, 1080, 1103, 1126, 1146, 1164)
LIP_UPPER = (1346, 1334, 1314, 1296, 1282, 1279, 1287, 1290, 1285, 1281, 1284, 1298, 1317, 1333, 1346)
LIP_LOWER = (1346, 1356, 1369, 1380, 1387, 1390, 1393, 1393, 1392, 1390, 1386, 1378, 1367, 1356, 1346)


def LipOpening(x, z):
    dx, dz = (x - LIP_CENTER[0]) / LIP_RADII[0], (z - LIP_CENTER[1]) / LIP_RADII[1]
    return (1 - np.hypot(dx, dz)) * LIP_RADII[1]


def PlateToWorld(col, row):
    z = np.interp(row, PLATE_ROWS[::-1], HEAD_HEIGHTS[::-1])
    x = (col - np.interp(z, HEAD_HEIGHTS, PLATE_CENTERS)) / PIXELS_PER_METER
    return x, z


def MouthProfile(x, z, sourceCenter, sourceOffset):
    col, row = ReferencePixels(x, z)
    upper = TracedCurve(col, LIP_OUTER_COLS, LIP_UPPER)
    lower = TracedCurve(col, LIP_OUTER_COLS, LIP_LOWER)
    join = TracedCurve(col, LIP_COLS, LIP_JOIN)
    _, middleRow = ReferencePixels(np.zeros_like(x), z)
    centerCol = np.interp(z, HEAD_HEIGHTS, PLATE_CENTERS)
    middleJoin = TracedCurve(centerCol, LIP_COLS, LIP_JOIN)
    middleTop = TracedCurve(centerCol, LIP_OUTER_COLS, LIP_UPPER)
    middleBottom = TracedCurve(centerCol, LIP_OUTER_COLS, LIP_LOWER)
    rx = (col - 1023) / 142.
    up = row < join
    fraction = (row - join) / np.maximum(23., np.where(up, join-upper, lower-join))
    middleSpan = np.where(up, middleJoin-middleTop, middleBottom-middleJoin)
    localRow = middleJoin + fraction * middleSpan
    warp = (1 - Smooth(1.05, 1.68, np.abs(fraction))) * (1 - Smooth(.77, 1.09, np.abs(rx)))
    warpRow = row + (localRow - row) * warp
    _, warpedHeight = PlateToWorld(col, warpRow)
    sideRow = 279 + (1.1555 - warpedHeight) * SIDE_PIXELS_PER_METER
    sideColumn = TracedCurve(sideRow, SIDE_MOUTH_ROWS, SIDE_MOUTH_COLS)
    sideDepth = -.14065 + (sideColumn - 832) / SIDE_PIXELS_PER_METER
    broadSide = -.14065 + (847 + (np.clip(middleRow, 1259, 1431)-1259) * (8/172) - 832) / SIDE_PIXELS_PER_METER
    amplitude = (1 - Smooth(.25, 1.00, np.abs(rx))) * .90 + .10
    sideTarget = broadSide + (sideDepth - broadSide) * amplitude
    sideUse = Smooth(288, 299, sideRow) * (1 - Smooth(350, 363, sideRow))
    sideUse *= .64 * (1 - Smooth(.68, 1.20, np.abs(rx)))
    central = sourceCenter + (sideTarget - sourceCenter) * sideUse

    rowValues = np.stack([TracedCurve(x, LIP_DEPTH_X, values) for values in LIP_DEPTH_LOSS])
    height = np.clip(z, LIP_DEPTH_Z[0], LIP_DEPTH_Z[-1])
    stations = np.asarray(LIP_DEPTH_Z)
    index = np.clip(np.searchsorted(stations, height) - 1, 0, len(stations) - 2)
    weight = (height - stations[index]) / (stations[index+1] - stations[index])
    columns = np.arange(rowValues.shape[1])
    transverse = rowValues[index, columns] * (1 - weight) + rowValues[index+1, columns] * weight
    depthUse = (1 - Smooth(.021, .031, np.abs(x))) * Smooth(1.104, 1.115, z) * (1 - Smooth(1.132, 1.143, z))
    offset = sourceOffset + (.012 * transverse - sourceOffset) * (.37 * depthUse)

    envelope = np.maximum(0, 1 - rx * rx) ** 1.2
    upperRoll = .00082 * Bell(fraction + .64, .43)
    bow = .00021 * Bell(np.abs(rx) - .30, .17) * Bell(fraction + .74, .30)
    lowerRoll = .00181 * Bell(fraction - .51, .46)
    crease = .00068 * Bell(row - join, 7.25)
    corners = .00016 * Bell(np.abs(rx) - .91, .15) * Bell(row - join, 11.)
    return central + offset + (crease - bow - upperRoll - lowerRoll) * envelope + corners


def NareAperture(angle, index):
    cols, high, low = NARE_TRACES[index]
    col = .5 * (cols[0]+cols[-1]) + .5 * (cols[-1]-cols[0]) * np.cos(angle)
    row = np.where(np.sin(angle) > 0, TracedCurve(col, cols, high),
                   TracedCurve(col, cols, low))
    return PlateToWorld(col, row)


def RefineAt(point, passIndex):
    x, y, z = point
    if y > -.081 or not 1.107 < z < 1.209:
        return False
    if passIndex == 0:
        return (abs(abs(x) - .031) < .025 and abs(z - 1.190) < .013
                or abs(x) < .021 and abs(z - 1.149) < .0075
                or abs(x) < .027 and abs(z - 1.122) < .011)
    return (abs(abs(x) - .031) < .017 and abs(z - 1.190) < .006
            or abs(abs(x) - .010) < .008 and abs(z - 1.149) < .005
            or abs(x) < .023 and abs(z - 1.122) < .006)
