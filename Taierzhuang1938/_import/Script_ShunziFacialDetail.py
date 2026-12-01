"""Landmarks measured on Shunzi's original V6 portrait and bind-pose face.

All distances are in the project's +Z-front glTF metre space. The same
apertures drive the Blender relief and the UV bake so their edges stay aligned.
"""
import numpy as np


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Bell(value, centre, spread):
    return np.exp(-((value - centre) / spread) ** 2)


def Eye(x, y):
    centreX = np.where(x < 0, .0328, .0331)
    t = (np.abs(x) - centreX) / .0178
    middle = 1.6930 - .0032 * np.minimum(1, t ** 2) + .0002 * np.clip(t, -1, 1)
    width = np.sqrt(np.maximum(0, 1 - t ** 2))
    upper = y - (middle + .00375 * width)
    lower = y - (middle - .00325 * width)
    span = 1 - Smooth(.86, 1.08, np.abs(t))
    opening = span * Smooth(-.0010, .00065, lower) * (1 - Smooth(-.00018, .0010, upper))
    return t, middle, upper, lower, span, opening


def Nose(x, y, z):
    across = (np.abs(x) - .0106) / .0050
    axis = 1.6472 + .0012 * across
    oval = ((y - axis) / .0028) ** 2 + across ** 2
    front = Smooth(.095, .113, z)
    cavity = np.exp(-oval) * front
    rim = Bell(oval, 1.30, .84) * front
    return cavity, rim


def Lips(x, y):
    across = x / .028
    shift = np.clip(np.abs(across), 0, 1)
    line = (1.6202 + .0012 * Bell(shift, .24, .20)
            - .0016 * Smooth(.39, 1, shift) - .00055 * Bell(shift, 0, .10))
    off = y - line
    span = 1 - Smooth(.70, 1.08, np.abs(across))
    return off, span


def RefineMask(points, parts, fine):
    x, y, z = points.T
    _, _, upper, lower, span, _ = Eye(x, y)
    eyeDistance = np.minimum(np.abs(upper), np.abs(lower))
    eye = (span > (0.25 if fine else .01)) & (eyeDistance < (.0029 if fine else .0075))
    nose = (np.abs(x) < (.017 if fine else .023)) & (np.abs(y - 1.647) < (.0040 if fine else .0090))
    lipOff, lipSpan = Lips(x, y)
    mouth = (lipSpan > (.40 if fine else .02)) & (np.abs(lipOff) < (.0029 if fine else .0088))
    return (parts == 1) & (y >= 1.590) & (z > .062) & (eye | nose | mouth)


def FacialRelief(points):
    x, y, z = points.T
    t, middle, upper, lower, span, opening = Eye(x, y)
    socket = Smooth(.067, .106, z)
    globe = .00105 * Bell(t, -.03, .70) * Bell(y, middle, .0045) * opening
    eyelids = (.00057 * Bell(upper, .00055, .00125)
               + .00062 * Bell(lower, -.00045, .00110)
               - .00039 * Bell(upper, .00285, .00155)) * span
    wetLine = .00023 * Bell(lower, .00042, .00066) * span
    eyeDepth = (globe + eyelids + wetLine) * socket

    nostril, alar = Nose(x, y, z)
    lip, lipSpan = Lips(x, y)
    front = Smooth(.089, .115, z)
    lipDepth = front * lipSpan * (.00052 * Bell(lip, .00325, .00200)
                                + .00075 * Bell(lip, -.0031, .00230)
                                - .00079 * Bell(lip, 0, .00086))
    return np.column_stack((
        np.sign(x) * (.00046 * alar),
        .00135 * nostril - .00013 * alar,
        eyeDepth - .00218 * nostril + .00053 * alar + lipDepth,
    ))
