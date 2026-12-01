"""Fit Shunzi's V6 face, cap and puttees on the existing X Bot bind pose.

Run through the worktree's BlenderMCP with SHUNZI_JOB set to the bake job path,
or pass that path after -- when rebuilding in batch. Dimensions are in metres,
with Y up and +Z forward as in the game's mesh.
"""
import json
import runpy
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

# Live Blender persists imported modules between MCP calls. Read the current
# feature recipe on each rebuild, just as a fresh batch process does.
features = runpy.run_path(str(Path(__file__).resolve().parents[1] / '_import/Script_ShunziFacialDetail.py'))
FacialRelief = features['FacialRelief']
RefineMask = features['RefineMask']


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Bell(value, centre, spread):
    return np.exp(-((value - centre) / spread) ** 2)


def ToBlender(points):
    return points[:, [0, 2, 1]] * [1, -1, 1]


def FromBlender(points):
    return points[:, [0, 2, 1]] * [1, 1, -1]


def FitFace(points):
    x, y, z = points.T
    side = np.abs(x)
    front = Smooth(.040, .082, z)
    nose = Bell(x, -.0005, .0165) * Bell(y, 1.659, .022) * front
    bridge = Bell(x, -.0005, .011) * Bell(y, 1.682, .020) * front
    alar = Bell(side, .0165, .009) * Bell(y, 1.647, .011) * front
    chin = Bell(x, 0, .032) * Bell(y, 1.587, .020) * front
    cheek = Bell(side, .052, .022) * Bell(y, 1.661, .021) * front
    eye = Bell(side, .0325, .0155) * Bell(y, 1.693, .009) * front
    lip = Bell(x, .0005, .026) * Bell(y, 1.6205, .011) * front
    pinna = Smooth(.075, .098, side) * Bell(y, 1.675, .026)
    return points + np.column_stack((
        np.sign(x) * (.0012 * alar - .0023 * pinna),
        -(y - 1.693) * .27 * eye - .0012 * chin,
        -.0032 * nose - .0011 * bridge - .0008 * lip + .0014 * cheek + .0016 * chin,
    ))


def FitCap(points, innerLining):
    x, y, z = points.T
    brim = Smooth(.099, .167, z) * (1 - Smooth(1.755, 1.776, y))
    seam = Bell(y, 1.745, .019) * Smooth(.055, .135, z)
    result = points.copy()
    result[:, 1] += .0033 * brim - .0012 * seam
    # Tuck the existing cloth return into the scalp. Its outer seam follows the brim.
    offset = points[innerLining][:, [0, 2]] - [-.0015, -.005]
    offset /= np.linalg.norm(offset, axis=1)[:, None]
    result[np.ix_(innerLining, [0, 2])] -= .0026 * offset
    return result


def LegCentre(y, side):
    return np.stack((side * (.165 + .026 * (y - .135)), -.050 - .15 * (y - .135)), axis=-1)


def ReadPutteeRadii(tree, yValues, angles, side):
    radii = np.full((len(yValues), len(angles)), np.nan)
    for iy, y in enumerate(yValues):
        x, z = LegCentre(np.array(y), side)
        for ia, phi in enumerate(angles):
            dx, dz = side * np.sin(phi), np.cos(phi)
            point, _, _, _ = tree.ray_cast(Vector((x + .10 * dx, y, z + .10 * dz)), Vector((-dx, 0, -dz)), .098)
            if point is not None:
                radii[iy, ia] = (point.x - x) * dx + (point.z - z) * dz
    # A few rays through the original cut edge have no hit. Fill around the ring only.
    cyclic = np.arange(-len(angles), len(angles) * 2)
    for iy, row in enumerate(radii):
        values = np.tile(row, 3)
        valid = np.isfinite(values)
        if valid.any():
            radii[iy] = np.interp(np.arange(len(angles)), cyclic[valid], values[valid])
    return radii


def SampleRadii(grid, y, phi, firstY, lastY):
    row = np.clip((y - firstY) / (lastY - firstY), 0, 1) * (grid.shape[0] - 1)
    column = ((phi / (2 * np.pi)) % 1) * grid.shape[1]
    r0 = row.astype(int).clip(0, grid.shape[0] - 2)
    c0 = column.astype(int) % grid.shape[1]
    c1 = (c0 + 1) % grid.shape[1]
    t = row - r0
    u = column - c0
    low = (1 - u) * grid[r0, c0] + u * grid[r0, c1]
    high = (1 - u) * grid[r0 + 1, c0] + u * grid[r0 + 1, c1]
    return (1 - t) * low + t * high


def FitPuttees(points, triangles, parts):
    result = points.copy()
    ys = np.linspace(.107, .175, 35)
    angles = np.linspace(0, 2 * np.pi, 96, endpoint=False)
    source = [Vector(p) for p in points]
    stats = []
    for side, sandal in [(-1, 4), (1, 6)]:
        near = (points[:, 0] * side > .10) & (points[:, 1] < .245)
        group = [part for part in (0, sandal)]
        rings = []
        for part in group:
            selected = (parts[triangles[:, 0]] == part) & near[triangles].any(axis=1)
            tree = BVHTree.FromPolygons(source, triangles[selected].tolist(), all_triangles=True)
            rings.append(ReadPutteeRadii(tree, ys, angles, side))
        for index, part in enumerate(group):
            chosen = near & (parts == part) & (points[:, 1] >= .095) & (points[:, 1] < .226)
            xyz = points[chosen]
            y = xyz[:, 1]
            radial = xyz[:, [0, 2]] - LegCentre(y, side)
            radius = np.linalg.norm(radial, axis=1)
            phi = np.arctan2(side * radial[:, 0], radial[:, 1])
            seam = .130 + .005 * np.sin(phi + .48)
            body, foot = [SampleRadii(grid, y, phi, ys[0], ys[-1]) for grid in rings]
            own = (body, foot)[index]
            common = (body + foot) * .5
            close = 1 - Smooth(.013, .029, np.abs(y - seam))
            overlap = Smooth(-.006, .006, y - seam)
            # Use the shoe's wrap at the bottom and the trouser's wrap above.
            # The hidden layer is inset enough to stay under the visible lip in motion.
            bias = (-.010 * (1 - overlap) + .0020 * overlap if part == 0
                    else .0020 * (1 - overlap) - .010 * overlap)
            lower = Smooth(.095, .114, y)
            upper = 1 - Smooth(.157, .182, y)
            exposedWindow = lower * upper
            hide = (1 - Smooth(.110, .123, y) if part == 0 else Smooth(.150, .174, y))
            delta = np.nan_to_num((common - own) * close * exposedWindow)
            delta += bias * exposedWindow - .010 * hide
            if part != 0:
                delta -= .0047 * Smooth(.155, .175, y)
            delta = np.clip(delta, -.021, .010)
            result[np.ix_(chosen, [0, 2])] += delta[:, None] * radial / np.maximum(radius[:, None], .016)
            stats.append({"leg": side, "part": part, "vertices": int(chosen.sum()), "maxShiftM": float(np.abs(delta).max())})
    return result, stats


def FitCollar(points, triangles, parts):
    tree = BVHTree.FromPolygons([Vector(p) for p in points], triangles[parts[triangles[:, 0]] == 0].tolist(), all_triangles=True)
    x, y, z = points.T
    affected = (Smooth(-.078, -.061, x) * (1 - Smooth(-.029, -.018, x)) *
                Smooth(1.498, 1.511, y) * (1 - Smooth(1.535, 1.549, y)) * Smooth(.021, .033, z))
    result = points.copy()
    count = 0
    for i in np.flatnonzero((parts == 0) & (affected > .001)):
        current, _, _, _ = tree.ray_cast(Vector((x[i], y[i], .30)), Vector((0, 0, -1)), .29)
        if current is None or current.z > z[i] + .006:
            continue
        pair, _, _, _ = tree.ray_cast(Vector((-x[i] - .004, y[i] - .002, .30)), Vector((0, 0, -1)), .29)
        if pair is not None:
            result[i, 2] += .50 * affected[i] * np.clip(pair.z - z[i], -.007, .007)
            count += 1
    return result, count




def FitWeights(points, triangles, parts, joints, weights, names):
    lookup = {str(name): i for i, name in enumerate(names)}
    x, y, _ = points.T
    editedJoints, editedWeights = joints.copy(), weights.copy()
    waist = np.flatnonzero((parts == 0) & (y > .956) & (y < 1.193) & (np.abs(x) < .290))
    for i in waist:
        values = {int(b): float(w) for b, w in zip(joints[i], weights[i]) if w > 0}
        stabilize = .87 * Smooth(.959, 1.105, y[i]) * (1 - Smooth(1.153, 1.193, y[i]))
        moved = 0.0
        for name in ['LeftUpLeg', 'RightUpLeg']:
            bone = lookup[name]
            pull = values.get(bone, 0) * stabilize
            if pull:
                values[bone] -= pull
                moved += pull
        if moved:
            spine = .52 * Smooth(1.002, 1.137, y[i])
            for name, weight in [('Hips', moved * (1 - spine)), ('Spine', moved * spine)]:
                bone = lookup[name]
                values[bone] = values.get(bone, 0) + weight
            StoreWeights(editedJoints, editedWeights, i, values)
    seam = ((parts == 0) | np.isin(parts, (4, 6))) & (np.abs(x) > .10) & (y > .084) & (y < .195)
    for i in np.flatnonzero(seam):
        side = 'Left' if x[i] > 0 else 'Right'
        t = Smooth(.084, .111, y[i]) * (1 - Smooth(.167, .195, y[i]))
        values = {int(b): float(w) * (1 - t) for b, w in zip(joints[i], weights[i]) if w > 0}
        calf = Smooth(.103, .159, y[i])
        for name, weight in [(side + 'Leg', t * calf), (side + 'Foot', t * (1 - calf))]:
            bone = lookup[name]
            values[bone] = values.get(bone, 0) + weight
        StoreWeights(editedJoints, editedWeights, i, values)

    neckFaces = triangles[(parts[triangles[:, 0]] == 1) & (y[triangles] < 1.580).any(axis=1)]
    neckSurface = BVHTree.FromPolygons([Vector(p) for p in points], neckFaces.tolist(), all_triangles=True)
    collar = np.flatnonzero((parts == 0) & (np.abs(x) < .135) & (y > 1.473) & (y < 1.578))
    for i in collar:
        nearest, _, _, distance = neckSurface.find_nearest(Vector(points[i]), .025)
        if nearest is None:
            continue
        t = .94 * (1 - Smooth(.004, .025, distance)) * Smooth(1.473, 1.509, y[i])
        if t < .001:
            continue
        values = {int(b): float(w) * (1 - t) for b, w in zip(joints[i], weights[i]) if w > 0}
        head = Smooth(1.522, 1.565, nearest.y)
        for name, weight in [('Neck', t * (1 - head)), ('Head', t * head)]:
            bone = lookup[name]
            values[bone] = values.get(bone, 0) + weight
        StoreWeights(editedJoints, editedWeights, i, values)
    return editedJoints, editedWeights


def StoreWeights(joints, weights, vertex, values):
    kept = sorted(((bone, w) for bone, w in values.items() if w > 1e-7), key=lambda v: (-v[1], v[0]))[:4]
    total = sum(w for _, w in kept)
    joints[vertex] = [b for b, _ in kept] + [0] * (4 - len(kept))
    weights[vertex] = [w / total for _, w in kept] + [0] * (4 - len(kept))


def FitNormals(before, after, normals, triangles, parts):
    # Rotate the authored split normals by the change in the weld-aware geometric normal.
    # Keeping the original normal as the input preserves shading across UV seams.
    key = np.column_stack((np.rint(before * 1e6).astype(int), parts))
    _, groups = np.unique(key, axis=0, return_inverse=True)
    geometry = []
    for points in (before, after):
        trianglesP = points[triangles]
        face = np.cross(trianglesP[:, 1] - trianglesP[:, 0], trianglesP[:, 2] - trianglesP[:, 0])
        summed = np.zeros((int(groups.max()) + 1, 3))
        for corner in triangles.T:
            np.add.at(summed, groups[corner], face)
        direction = summed[groups]
        geometry.append(direction / np.maximum(np.linalg.norm(direction, axis=1)[:, None], 1e-20))
    old, new = geometry
    axis = np.cross(old, new)
    first = np.cross(axis, normals)
    correction = first + np.cross(axis, first) / np.maximum(1 + (old * new).sum(axis=1)[:, None], .05)
    fitted = normals + correction
    fitted /= np.maximum(np.linalg.norm(fitted, axis=1)[:, None], 1e-20)
    return fitted


def RefineFace(points, fitted, normals, uv, parts, triangles, joints, weights, headBone):
    for fine in (False, True):
        enabled = RefineMask(points, parts, fine)
        corners = triangles[:, [0, 1, 2, 0]]
        edges = np.sort(np.stack((corners[:, :3], corners[:, 1:]), axis=2), axis=2)
        # Split an edge only once. The adjacent face sees the same midpoint,
        # including when only one edge on that triangle reaches the feature.
        candidates = edges[enabled[edges].all(axis=2)]
        chosen = np.unique(candidates, axis=0)
        longEnough = np.linalg.norm(points[chosen[:, 0]] - points[chosen[:, 1]], axis=1) > (.00082 if fine else .00145)
        chosen = chosen[longEnough]
        if not len(chosen):
            continue
        mid = {tuple(pair): len(points) + i for i, pair in enumerate(chosen.tolist())}
        faces = []
        for (a, b, c), three in zip(triangles.tolist(), edges.tolist()):
            m = [mid.get(tuple(pair)) for pair in three]
            count = sum(v is not None for v in m)
            if count == 0:
                faces.append((a, b, c))
            elif count == 3:
                ab, bc, ca = m
                faces.extend(((a, ab, ca), (ab, b, bc), (ca, bc, c), (ab, bc, ca)))
            else:
                vertices = [a, b, c]
                first = (m.index(None) + 1) % 3 if count == 2 else next(i for i, v in enumerate(m) if v is not None)
                a, b, c = [vertices[(first + i) % 3] for i in range(3)]
                ab, bc, _ = [m[(first + i) % 3] for i in range(3)]
                if count == 2:
                    faces.extend(((ab, b, bc), (a, ab, c), (ab, bc, c)))
                else:
                    faces.extend(((a, ab, c), (ab, b, c)))
        points = np.vstack([points, points[chosen].mean(axis=1)])
        fitted = np.vstack([fitted, fitted[chosen].mean(axis=1)])
        uv = np.vstack([uv, uv[chosen].mean(axis=1)])
        newNormals = normals[chosen].mean(axis=1)
        newNormals /= np.maximum(np.linalg.norm(newNormals, axis=1)[:, None], 1e-12)
        normals = np.vstack([normals, newNormals])
        parts = np.concatenate([parts, np.ones(len(chosen), dtype=parts.dtype)])
        triangles = np.asarray(faces, dtype=triangles.dtype)
        inherited = np.sum(np.where(joints[chosen] == headBone, weights[chosen], 0), axis=2)
        if inherited.min() < .99999:
            raise ValueError('Facial refinement must use the original rigid head band')
        joints = np.vstack([joints, np.tile([headBone, 0, 0, 0], (len(chosen), 1)).astype(joints.dtype)])
        weights = np.vstack([weights, np.tile([1, 0, 0, 0], (len(chosen), 1)).astype(weights.dtype)])
    return points, fitted, normals, uv, parts, triangles, joints, weights


def CloseChestPocket(points, fitted, normals, uv, parts, triangles, joints, weights):
    # Five boundary corners on the original left chest pocket. UV splits give
    # some corners multiple source indices, but the rest positions agree.
    ring = np.asarray([1041, 1042, 10682, 10674, 10676])
    ringPoints = points[ring]
    if not (np.all(parts[ring] == 0) and np.all(ringPoints[:, 2] > .085)
            and np.ptp(ringPoints[:, 1]) < .025 and np.ptp(ringPoints[:, 0]) < .026):
        raise ValueError('The frozen left pocket boundary changed')
    flat = ringPoints[:, [0, 1]]
    flat = (flat - flat.min(axis=0)) / np.ptp(flat, axis=0)
    patchUv = np.column_stack((1879 + 78 * flat[:, 0], 3767 - 78 * flat[:, 1])) / 4096
    patchFaces = np.asarray([[0, 2, 1], [0, 3, 2], [0, 4, 3]]) + len(points)
    return (np.vstack([points, ringPoints]), np.vstack([fitted, fitted[ring]]),
            np.vstack([normals, normals[ring]]), np.vstack([uv, patchUv]),
            np.concatenate([parts, parts[ring]]), np.vstack([triangles, patchFaces]),
            np.vstack([joints, joints[ring]]), np.vstack([weights, weights[ring]]))




def WriteBlenderMesh(current, points, normals, uv, triangles, joints, weights, names):
    matrix = current.matrix_world.copy()
    inverse = matrix.inverted()
    material = current.data.materials[0]
    mesh = bpy.data.meshes.new('Shunzi V6 Skin and Uniform')
    localPositions = [(inverse @ Vector(p))[:] for p in ToBlender(points)]
    mesh.from_pydata(localPositions, [], triangles.tolist(), shade_flat=False)
    mesh.materials.append(material)
    layer = mesh.uv_layers.new(name='Shunzi Original Atlas')
    layerData = uv[np.array([loop.vertex_index for loop in mesh.loops], dtype=np.int32)].copy()
    layerData[:, 1] = 1 - layerData[:, 1]
    layer.data.foreach_set('uv', layerData.ravel())
    localNormals = ToBlender(normals) @ np.asarray(matrix.to_3x3())
    localNormals /= np.linalg.norm(localNormals, axis=1)[:, None]
    mesh.normals_split_custom_set_from_vertices(localNormals)
    current.data = mesh
    current.vertex_groups.clear()
    groups = [current.vertex_groups.new(name=str(name)) for name in names]
    for i, (vertexJoints, vertexWeights) in enumerate(zip(joints, weights)):
        for bone, weight in zip(vertexJoints, vertexWeights):
            if weight > 0:
                groups[bone].add([i], float(weight), 'REPLACE')
    mesh.update()




def Prepare(job):
    data = np.load(job['geometry'])
    scene = bpy.context.scene
    current = scene.objects.get('Shunzi Reference Mesh')
    if current is None:
        for obj in list(scene.objects):
            if obj.type in ('MESH', 'ARMATURE', 'EMPTY'):
                bpy.data.objects.remove(obj, do_unlink=True)
        bpy.ops.import_scene.gltf(filepath=job['studioBase'], merge_vertices=False)
        current = next(obj for obj in scene.objects if obj.type == 'MESH')
        current.name = 'Shunzi Reference Mesh'
    bpy.context.view_layer.update()
    points = data['WORLD'].astype('float64')
    triangles, parts = data['TRIS'], data['PART']
    observed = FromBlender(np.array([current.matrix_world @ vertex.co for vertex in current.data.vertices]))
    if points.shape != observed.shape or np.linalg.norm(points - observed, axis=1).max() > 2e-6:
        raise ValueError('Blender import must retain the frozen mesh vertex order and pose')
    revised, puttees = FitPuttees(points, triangles, parts)
    revised, collarCount = FitCollar(revised, triangles, parts)
    head = parts == 1
    cap = parts == 2
    revised[head] = FitFace(revised[head])
    revised[cap] = FitCap(revised[cap], data['CAP_INNER'][cap])

    joints, weights = FitWeights(points, triangles, parts, data['JOINTS_0'], data['WEIGHTS_0'], data['BONE_NAMES'])
    originalVertices = len(points)
    originalTriangles = len(triangles)
    touched = int(np.count_nonzero((joints != data['JOINTS_0']).any(axis=1)
                                   | (weights != data['WEIGHTS_0']).any(axis=1)))
    names = data['BONE_NAMES']
    headBone = int(np.flatnonzero(names == 'Head')[0])
    points, revised, baseNormals, uv, parts, triangles, joints, weights = RefineFace(
        points, revised, data['WORLD_NORMAL'], data['TEXCOORD_0'], parts, triangles, joints, weights, headBone)
    faceAddedVertices = len(points) - originalVertices
    faceAddedTriangles = len(triangles) - originalTriangles
    points, revised, baseNormals, uv, parts, triangles, joints, weights = CloseChestPocket(
        points, revised, baseNormals, uv, parts, triangles, joints, weights)
    head = parts == 1
    cap = parts == 2
    revised[head] += FacialRelief(points[head])
    normals = FitNormals(points, revised, baseNormals, triangles, parts)
    WriteBlenderMesh(current, revised, normals, uv, triangles, joints, weights, names)

    # Read the fitted positions back from Blender. The bake reuses the original
    # inverse binds and accessors so exporter bone-axis choices cannot alter the rig.
    edited = FromBlender(np.array([current.matrix_world @ vertex.co for vertex in current.data.vertices]))
    if np.linalg.norm(edited - revised, axis=1).max() > 2e-6:
        raise ValueError('Blender coordinates differ from the fitted mesh')
    np.savez(job['deformation'], points=edited, normals=normals, joints=joints, weights=weights,
             uv=uv, triangles=triangles, parts=parts)
    delta = np.linalg.norm(revised - points, axis=1)
    report = {
        "faceMaxShiftM": float(delta[head].max()),
        "capMaxShiftM": float(delta[cap].max()),
        "collarVertices": collarCount,
        "capLiningVertices": int(data['CAP_INNER'].sum()),
        "adjustedSkinVertices": touched,
        "faceAddedVertices": faceAddedVertices,
        "faceAddedTriangles": faceAddedTriangles,
        "pocketClosedTriangles": 3,
        "puttees": puttees,
    }
    Path(job['sculptReport']).write_text(json.dumps(report, indent=2), encoding='utf-8')
    print('Shunzi geometry', report)


if __name__ == '__main__' or 'SHUNZI_JOB' in globals():
    jobPath = globals().get('SHUNZI_JOB') or sys.argv[sys.argv.index('--') + 1]
    Prepare(json.loads(Path(jobPath).read_text(encoding='utf-8-sig')))
