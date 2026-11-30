"""Atlas coordinates shared by the Blender model and the Dadao texture bake."""

from itertools import accumulate
import math

import numpy as np


ATLAS_SIZE = 1024
BLADE_FACE = (16, 20, 992, 216)
GRIP = (16, 276, 608, 216)
FACES = {"Guard": (640, 276, 128, 216), "Pommel": (784, 276, 224, 216)}
RIMS = {
    "Guard": ((716, 532, 284, 54), (716, 603, 232, 43), (716, 663, 232, 53)),
    "Pommel": ((716, 788, 284, 54), (716, 859, 134, 47), (866, 859, 134, 47)),
}
RIM_DEPTH = {"Pommel": 8}


def Plane(frame, x, y):
    return x * frame["cos"] + y * frame["sin"], -x * frame["sin"] + y * frame["cos"]


def PhotoPosition(frame, position):
    x, y, z = position
    scale = frame["scale"]
    return (z - frame["zMin"]) / scale + frame["left"], y / scale + frame["center"], x / scale


def AtlasUv(rect, u, v):
    x, y, w, h = rect
    return (x + w * u) / ATLAS_SIZE, 1 - (y + h * v) / ATLAS_SIZE


def GripRange(fit):
    beginning = fit["grip"][0][0] - 12
    if "gripJoint" in fit:
        beginning = min(beginning, min(row[1] for row in fit["gripJoint"]) - 12)
    return beginning, fit["grip"][-1][0] + 18


def GripJointEdges(fit, across):
    positions, steel, fabric = np.asarray(fit["gripJoint"]).T
    return np.interp(across, positions, steel), np.interp(across, positions, fabric)


def BladeSeatEdge(fit, across):
    stations, leading = np.asarray(fit["bladeSeat"]).T
    return np.interp(across, stations, leading)


def GripStart(fit):
    end = max(Plane(fit["frame"], *point)[0] for point in fit["parts"]["Guard"]["loops"][0])
    return next(i for i, row in enumerate(fit["grip"]) if row[0] > end + 3)


def FaceBounds(fit, name):
    u, v = zip(*(Plane(fit["frame"], *point) for point in fit["parts"][name]["loops"][0]))
    return min(u) - 3, max(u) + 3, min(v) - 3, max(v) + 3


def RimPaths(fit, name):
    for points in fit["parts"][name]["loops"]:
        contour = [Plane(fit["frame"], *point) for point in points]
        # Start the seam on the side nearest the cloth junction.
        first = max(range(len(contour)), key=lambda i: contour[i][0] * (1 if name == "Guard" else -1))
        contour = contour[first:] + contour[:first]
        lengths = [math.dist(a, b) for a, b in zip(contour, contour[1:] + contour[:1])]
        yield contour, [0, *accumulate(lengths)]


def GuardProfiles(fit):
    paths = tuple(RimPaths(fit, "Guard"))
    contours = [np.asarray(points) for points, _ in paths]
    starts = np.concatenate(contours)
    edges = np.concatenate([np.roll(points, -1, axis=0) - points for points in contours])
    groups = np.repeat(np.arange(len(contours)), [len(points) for points in contours])
    _, _, top, bottom = FaceBounds(fit, "Guard")
    angles = np.linspace(-np.pi / 2, np.pi / 2, 7)[:, None]
    for index, ((_, stations), points) in enumerate(zip(paths, contours)):
        forward = np.roll(points, -1, axis=0) - points
        unit = forward / np.linalg.norm(forward, axis=1, keepdims=True)
        tangent = unit + np.roll(unit, 1, axis=0)
        tangent /= np.linalg.norm(tangent, axis=1, keepdims=True)
        sign = np.sign(np.sum(np.linalg.det(np.stack((points, forward), axis=1)))) * (-1 if index else 1)
        inward = tangent[:, ::-1] * (-sign, sign)
        delta = starts[None, :] - points[:, None]
        det = inward[:, None, 0] * edges[:, 1] - inward[:, None, 1] * edges[:, 0]
        valid = np.abs(det) > 1e-7
        det = np.where(valid, det, 1)
        hit = (delta[..., 0] * edges[:, 1] - delta[..., 1] * edges[:, 0]) / det
        station = (delta[..., 0] * inward[:, None, 1] - delta[..., 1] * inward[:, None, 0]) / det
        span = np.min(np.where(valid & (hit > .05) & (station >= 0) & (station <= 1), hit, 28), axis=1)
        # Two facing rims must leave room for both shoulders at a narrow neck.
        fraction = np.clip(np.sum(delta * edges, axis=2) / np.sum(edges * edges, axis=1), 0, 1)
        gap = np.linalg.norm(delta - fraction[..., None] * edges, axis=2)
        nearest = np.min(np.where(groups != index, gap, 28), axis=1)
        across = points[:, 1]
        curl = np.clip((74 - np.minimum(across - top, bottom - across)) / 34, 0, 1)
        radius = np.minimum(4.5 + 2.9 * curl, .36 * np.minimum(span, nearest))
        depth = 4.55 + .40 * radius + curl
        # Keep a narrow bearing surface under the bar where the cloth seats.
        # The rims at either end still turn through the whole roll.
        shoulder = np.clip((across - 28) / 5, 0, 1) * np.clip((174 - across) / 7, 0, 1)
        if "gripJoint" in fit:
            steel, _ = GripJointEdges(fit, across)
            seat = np.clip((points[:, 0] - steel + 6) / 4, 0, 1)
        else:
            seat = np.clip((points[:, 0] - 1250) / 10, 0, 1)
        bearing = .59 * shoulder * seat
        flat = np.maximum(.31 * (1 - curl), bearing)
        if "bladeSeat" in fit and not index:
            joint = BladeSeatEdge(fit, across)
            section = np.clip((across - 43) / 10, 0, 1) * np.clip((174 - across) / 12, 0, 1)
            lip = section * (1 - np.clip(np.abs(points[:, 0] - joint) / 4, 0, 1))
            # Lay the lip flatter at the blade so its roll blends into the heel.
            flat *= 1 - .92 * lip
            radius *= 1 + .19 * lip
            depth *= 1 - .13 * lip
        bend = np.maximum(0, (np.abs(angles) - flat) / (np.pi / 2 - flat)) * (np.pi / 2)
        inset = radius * (1 - np.cos(bend))
        uv = points[None, :] + inward[None, :] * inset[..., None]
        yield np.asarray(stations), np.dstack((uv, np.sin(angles) * depth))


def ClosestOnRim(u, v, path):
    points, distance = path
    closest, station = math.inf, 0.
    for i, (a, b) in enumerate(zip(points, points[1:] + points[:1])):
        du, dv = b[0] - a[0], b[1] - a[1]
        length = distance[i + 1] - distance[i]
        fraction = min(1., max(0., ((u - a[0]) * du + (v - a[1]) * dv) / (length * length)))
        error = (u - a[0] - du * fraction) ** 2 + (v - a[1] - dv * fraction) ** 2
        if error < closest:
            closest = error
            station = (distance[i] + fraction * length) / distance[-1]
    return closest, station
