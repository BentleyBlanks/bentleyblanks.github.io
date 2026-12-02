"""Bind-space landmarks shared by Luo's facial sculpt and surface bake."""

import numpy as np


EYES = (-.0302, .0318)
NOSTRILS = (-.0104, .0127)


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Oval(x, z, cx, cz, rx, rz):
    return np.exp(-((x - cx) / rx) ** 2 - ((z - cz) / rz) ** 2)


def TraceCurve(x, knots, values):
    xs, ys = np.asarray(knots,float), np.asarray(values,float)
    h, delta = np.diff(xs), np.diff(ys)/np.diff(xs)
    tangent = np.zeros_like(xs)
    tangent[0], tangent[-1] = delta[0], delta[-1]
    agree = delta[:-1]*delta[1:] > 0
    tangent[1:-1][agree] = 2*delta[:-1][agree]*delta[1:][agree]/(delta[:-1][agree]+delta[1:][agree])
    i = np.clip(np.searchsorted(xs,x)-1,0,len(h)-1)
    t = np.clip((x-xs[i])/h[i],0,1)
    return ((2*t**3-3*t*t+1)*ys[i] + (t**3-2*t*t+t)*h[i]*tangent[i]
            +(-2*t**3+3*t*t)*ys[i+1]+(t**3-t*t)*h[i]*tangent[i+1])


def Eyelid(x, center):
    u = (x - center) / .0205
    bend = np.clip(u, -1.2, 1.2)
    tilt = (1 if center > 0 else -1) * .00055 * bend
    lower = 1.6518 + .0040 * bend ** 2 + tilt
    upper = 1.6616 - .0052 * bend ** 2 + tilt
    ends = 1 - Smooth(.74, 1.10, abs(u))
    return lower, upper, ends


def LipSeam(x):
    u = (x - .0003) / .031
    return 1.5910 + .0009 * np.exp(-((abs(u) - .30) / .25) ** 2) - .00265 * u ** 2


def NoseRadius(x, z, center):
    side = 1 if center > 0 else -1
    local = (x - center) / .0062
    height = (z - 1.6172 + side * .20 * (x - center)) / .00355
    return np.hypot(local, height)
