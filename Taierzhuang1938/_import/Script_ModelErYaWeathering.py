"""Model Er Ya's loose weft, stitches and frayed edges on the approved Dirty rig.

Run CaptureSource in an isolated BlenderMCP project, bake the atlas with
Script_ErYaSurfaceBake.py, then run ModelWear in the same Blender instance.
The exported geometry uses Blender world metres and the source bone names.
"""
import json
import math
from pathlib import Path
import random

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt
from Script_ErYaFaceDetail import (
    EYES, EYE_TEXTURE_HALF_HEIGHT, EYE_TEXTURE_HALF_WIDTH, EYE_TILES,
    Bell, EyeGlobe, RefineAt, NARES, NOSE_RADII, NOSE_TEXTURE_RADII, NOSE_TILES, Smooth, LIP_CENTER, LIP_RADII, LIP_TILE,
    LIP_TEXTURE_RADIUS, LIP_COLS, LIP_JOIN, LIP_OUTER_COLS, LIP_UPPER, LIP_LOWER,
    LipOpening, MouthProfile, NareAperture, PlateToWorld, LidRows, LIDS, ORBIT_RADII, TracedCurve,
)


PALETTE = {
    "Cotton": (3912, 2804),
    "TanThread": (3956, 2804),
    "RedThread": (4000, 2804),
    "DarkThread": (4044, 2804),
}


def CaptureSource(sourceFile, bakeDirectory):
    bakeDirectory = Path(bakeDirectory)
    bakeDirectory.mkdir(parents=True, exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    bpy.ops.object.delete(use_global=False)
    bpy.ops.import_scene.gltf(filepath=str(sourceFile))
    mesh = next(o for o in bpy.context.scene.objects if o.type == "MESH")
    mesh.name = "ErYa_DirtyBoundSurface"
    data = mesh.data
    data.calc_loop_triangles()
    coords = np.array([tuple(mesh.matrix_world @ v.co) for v in data.vertices], dtype=np.float32)
    uvLayer = data.uv_layers.active.data
    uvs = np.array([(d.uv.x, 1 - d.uv.y) for d in uvLayer], dtype=np.float32)
    triVertices = np.array([tuple(t.vertices) for t in data.loop_triangles], dtype=np.int32)
    triLoops = np.array([tuple(t.loops) for t in data.loop_triangles], dtype=np.int32)
    np.savez_compressed(bakeDirectory / "Data_ErYaSurface.npz", coords=coords, uvs=uvs,
                        triVertices=triVertices, triLoops=triLoops)
    tree = mesh.active_material.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    base = shader.inputs["Base Color"].links[0].from_node
    normal = shader.inputs["Normal"].links[0].from_node.inputs["Color"].links[0].from_node
    roughness = shader.inputs["Roughness"].links[0].from_node.inputs[0].links[0].from_node
    for name, texture in (("Base", base), ("Normal", normal), ("Roughness", roughness)):
        (bakeDirectory / ("Input_ErYa" + name + ".webp")).write_bytes(bytes(texture.image.packed_file.data))
    print(f"Er Ya source: {len(coords)} vertices, {len(triVertices)} triangles")


class Overcloth:
    """Project every end of a repair to the same skinned surface as its fabric."""

    def __init__(self, mesh, uvLimits):
        self.mesh = mesh
        self.coords = [mesh.matrix_world @ v.co for v in mesh.data.vertices]
        uvLayer = mesh.data.uv_layers.active.data
        left, right, low, high = uvLimits
        self.faces = [
            tuple(tri.vertices) for tri in mesh.data.loop_triangles
            if all(left < uvLayer[index].uv.x < right and low < uvLayer[index].uv.y < high
                   for index in tri.loops)
        ]
        self.tree = BVHTree.FromPolygons(self.coords, self.faces, all_triangles=True)

    def Hit(self, origin, direction):
        point, normal, faceIndex, _ = self.tree.ray_cast(origin, direction, 1.0)
        if point is None:
            return None
        vertexIndices = self.faces[faceIndex]
        a, b, c = (self.coords[index] for index in vertexIndices)
        ab, ac, ap = b - a, c - a, point - a
        bb, cc, bc = ab.dot(ab), ac.dot(ac), ab.dot(ac)
        divisor = bb * cc - bc * bc
        if divisor < 1e-13:
            return None
        u = (cc * ap.dot(ab) - bc * ap.dot(ac)) / divisor
        v = (bb * ap.dot(ac) - bc * ap.dot(ab)) / divisor
        groups = {}
        for index, amount in zip(vertexIndices, (1 - u - v, u, v)):
            for group in self.mesh.data.vertices[index].groups:
                groups[group.group] = groups.get(group.group, 0) + max(0, amount) * group.weight
        return point, normal, groups

    def Front(self, x, z, side=-1):
        return self.Hit((x, side * .44, z), (0, -side, 0))


class Sewing:
    """Short tapered tubes with separate palette cells and inherited joint weights."""

    def __init__(self, mesh, rig, collection):
        self.mesh = mesh
        self.rig = rig
        self.collection = collection
        self.groupNames = [group.name for group in mesh.vertex_groups]
        self.payload = {}
        self.manifest = {}
        self.layerName = ""

    def Layer(self, name):
        self.layerName = name
        self.coords, self.indices, self.uvs, self.bindings = [], [], [], []
        self.strands = 0

    def Stroke(self, start, end, bow, radius, palette, taper=.68, sections=4):
        a, b, bend = start[0], end[0], Vector(bow)
        tangent = (b - a).normalized()
        side = tangent.cross(bend)
        if side.length < .000001:
            side = tangent.cross(Vector((0, 1, 0)))
        if side.length < .000001:
            side = tangent.cross(Vector((0, 0, 1)))
        side.normalize()
        offset = len(self.coords)
        texel = PALETTE[palette]
        self.strands += 1
        for i in range(sections):
            t = i / (sections - 1)
            localTangent = ((b - a) + bend * (4 - 8 * t)).normalized()
            ring = localTangent.cross(side).normalized()
            point = a.lerp(b, t) + bend * (4 * t * (1 - t))
            currentRadius = radius * (1 + (taper - 1) * t)
            scores = {key: start[2].get(key, 0) * (1 - t) + end[2].get(key, 0) * t
                      for key in start[2].keys() | end[2].keys()}
            strongest = sorted(scores.items(), key=lambda item: (-item[1], item[0]))[:4]
            total = sum(weight for _, weight in strongest)
            weights = [(self.groupNames[key], weight / total) for key, weight in strongest if weight > .000001]
            for j in range(3):
                angle = j * math.tau / 3
                self.coords.append(point + (math.cos(angle) * side + math.sin(angle) * ring) * currentRadius)
                self.uvs.append(((texel[0] + t * 5) / 4096, (texel[1] + (j - 1) * 5) / 4096))
                self.bindings.append(weights)
            if i:
                previous = offset + (i - 1) * 3
                current = previous + 3
                for j in range(3):
                    k = (j + 1) % 3
                    self.indices.extend(((previous + j, previous + k, current + j),
                                         (previous + k, current + k, current + j)))
        self.indices.extend(((offset, offset + 2, offset + 1),
                             (offset + (sections - 1) * 3, offset + (sections - 1) * 3 + 1,
                              offset + (sections - 1) * 3 + 2)))

    def Loose(self, anchor, delta, bow, radius, palette):
        point, normal, groups = anchor
        root = (point + normal * .00018, normal, groups)
        end = (point + Vector(delta), normal, groups)
        self.Stroke(root, end, bow, radius, palette, taper=.23)

    def Repair(self, cloth, a, b, bow, radius, palette):
        start = cloth.Front(*a)
        end = cloth.Front(*b)
        if not start or not end:
            raise ValueError(f"Repair ends miss the garment in {self.layerName}: {a}, {b}")
        self.Stroke(start, end, bow, radius, palette)

    def Finish(self):
        data = bpy.data.meshes.new("Mesh_ErYa_" + self.layerName)
        data.from_pydata(self.coords, [], self.indices)
        data.update()
        uvLayer = data.uv_layers.new(name="UVMap")
        for face in data.polygons:
            face.use_smooth = True
            for loop in face.loop_indices:
                u, v = self.uvs[data.loops[loop].vertex_index]
                uvLayer.data[loop].uv = (u, 1 - v)
        obj = bpy.data.objects.new("ErYa_" + self.layerName, data)
        data.materials.append(self.mesh.active_material)
        self.collection.objects.link(obj)
        for name in sorted({bone for weights in self.bindings for bone, weight in weights}):
            obj.vertex_groups.new(name=name)
        for index, groupWeights in enumerate(self.bindings):
            for bone, weight in groupWeights:
                obj.vertex_groups[bone].add([index], weight, "REPLACE")
        modifier = obj.modifiers.new("Bind to Er Ya", "ARMATURE")
        modifier.object = self.rig
        self.payload[self.layerName] = {
            "positions": [tuple(p) for p in self.coords],
            "normals": [tuple(v.normal) for v in data.vertices],
            "uvs": self.uvs, "indices": self.indices, "bindings": self.bindings,
        }
        self.manifest[self.layerName] = {"strokes": self.strands, "triangles": len(self.indices)}


def JacketEdge(cloth, x, side):
    # The first sharp recess below the rolled edge is the trousers behind
    # the jacket. Follow that boundary over the asymmetric closure and slit.
    previous = cloth.Front(x, .608, side)
    for millimeters in range(606, 559, -2):
        current = cloth.Front(x, millimeters / 1000, side)
        if previous and (not current or (previous[0].y - current[0].y) * side > .012):
            return previous
        previous = current
    return None


def SewHems(sew, cloth, rng):
    sew.Layer("JacketHem")
    for side in (-1, 1):
        clumps = [(-.167, .021, 8), (-.112, .050, 12), (-.068, .023, 8),
                  (.021, .048, 9), (.103, .039, 14), (.151, .028, 8)]
        for center, width, density in clumps:
            for i in range(density):
                x = center + width * (i / (density - 1) - .5) + rng.uniform(-.002, .002)
                a = JacketEdge(cloth, x, side)
                if not a or abs(a[0].y) < .055:
                    continue
                length = rng.uniform(.006, .015) * (1 if side == -1 else .78)
                sew.Loose(a, (rng.uniform(-.005, .005), side * rng.uniform(.001, .003), -length),
                          (rng.uniform(-.002, .002), side * .0017, .001), rng.uniform(.00022, .00048),
                          rng.choices(["Cotton", "RedThread", "TanThread"], [3, 4, 3])[0])
    sew.Finish()

    sew.Layer("SleeveCuffs")
    for side in (-1, 1):
        for i in range(27):
            angle = (i / 27 + rng.uniform(-.013, .013)) * math.tau
            cy, cz = -.026, .979
            candidates = [cloth.Hit((side * .68, cy + math.cos(angle) * r, cz + math.sin(angle) * r * 1.04),
                                    (-side, 0, 0)) for r in (.035, .042, .050, .056)]
            candidates = [a for a in candidates if a and a[0].x * side > .466]
            if not candidates:
                continue
            a = max(candidates, key=lambda point: point[0].x * side)
            offset = rng.uniform(.001, .004)
            length = rng.uniform(.0035, .0115)
            sew.Loose(a, (side * length, math.cos(angle) * offset, math.sin(angle) * offset - .0031),
                      (0, math.cos(angle) * .0020, math.sin(angle) * .0020), rng.uniform(.00024, .00044),
                      rng.choices(["Cotton", "TanThread", "RedThread"], [2, 5, 4])[0])
    sew.Finish()

    sew.Layer("TrouserCuffs")
    for center, z, width in [(-.100, .105, .089), (.079, .113, .085)]:
        for side in (-1, 1):
            for i in range(14):
                x = center + (i / 13 - .5) * width + rng.uniform(-.003, .003)
                a = cloth.Front(x, z + rng.uniform(-.006, .006), side)
                if not a:
                    continue
                sew.Loose(a, (rng.uniform(-.003, .003), side * .0025, -rng.uniform(.004, .008)),
                          (.0011, side * .0018, 0), rng.uniform(.00017, .00029),
                          rng.choices(["DarkThread", "TanThread"], [4, 1])[0])
    sew.Finish()


def SewRepairs(sew, cloth, shoes, rng):
    sew.Layer("KneeAndJacketRepairs")
    # These four rifts are present in the Dirty geometry. Endpoints land on
    # the surviving weave above and below the tears.
    tears = [(-.109, .337, .051, .011, -.15, "TanThread", 7),
             (.093, .371, .044, .009, .30, "DarkThread", 5),
             (-.030, .952, .029, .008, .57, "TanThread", 4),
             (-.079, .742, .024, .006, -.4, "RedThread", 4)]
    for cx, cz, width, gap, tilt, color, count in tears:
        for i in range(count):
            x = cx + width * (i / (count - 1) - .5) + rng.uniform(-.001, .001)
            z = cz + (x - cx) * tilt + rng.uniform(-.0011, .0011)
            angle = rng.uniform(-.0027, .0027)
            sew.Repair(cloth, (x - angle, z - gap * .61), (x + angle, z + gap * .6),
                       (angle * .3, -rng.uniform(.0018, .0033), .0005), rng.uniform(.00026, .0004), color)

    for startX, endX, startZ, endZ, count in [
            (-.209, -.116, .977, .958, 11), (.043, .133, .673, .666, 10),
            (.361, .422, .969, .960, 8)]:
        for i in range(count):
            t = i / (count - 1)
            x = startX + (endX - startX) * t
            z = startZ + (endZ - startZ) * t + rng.uniform(-.0018, .0018)
            sew.Repair(cloth, (x, z - rng.uniform(.002, .0035)),
                       (x + rng.uniform(-.002, .002), z + rng.uniform(.002, .0035)),
                       (.0005, -.0017, 0), rng.uniform(.00022, .00033),
                       rng.choice(["TanThread", "DarkThread", "TanThread"]))
    sew.Finish()

    sew.Layer("ShoeToeSeams")
    for xCenter, z in [(-.091, .043), (.075, .037)]:
        for i in range(8):
            x = xCenter + (i / 7 - .5) * .041
            a = shoes.Front(x, z + rng.uniform(-.005, .006))
            if not a:
                continue
            delta = (rng.uniform(-.003, .003), -.0019, rng.uniform(-.004, .002))
            radius = rng.uniform(.00016, .00029)
            palette = rng.choice(["DarkThread", "TanThread"])
            # This toe station contacts the ground in KneelingInspecting_V1.
            if xCenter < 0 and i == 5:
                continue
            sew.Loose(a, delta, (.0014, -.0013, .001), radius, palette)
    sew.Finish()


def RefineTriangles(triangles, positions, normals, uvs, passIndex):
    # Key edges within each UV chart. Duplicate vertices on UV boundaries
    # receive the same split geometrically so the seam stays watertight.
    split = {}

    def Midpoint(a, b):
        edge = (min(a, b), max(a, b))
        if edge not in split:
            point = (positions[a] + positions[b]) * .5
            if not RefineAt(point, passIndex):
                split[edge] = None
                return None
            split[edge] = len(positions)
            positions.append(point)
            normal = normals[a] + normals[b]
            normals.append(normal / np.linalg.norm(normal))
            uvs.append((uvs[a] + uvs[b]) * .5)
        return split[edge]

    result = []
    for corners in triangles:
        mids = [Midpoint(a, b) for a, b in zip(corners, corners[1:] + corners[:1])]
        count = sum(mid is not None for mid in mids)
        if count == 0:
            result.append(corners)
        elif count == 3:
            a, b, c = corners
            ab, bc, ca = mids
            result.extend(((a, ab, ca), (b, bc, ab), (c, ca, bc), (ab, bc, ca)))
        elif count == 1:
            index = next(i for i, mid in enumerate(mids) if mid is not None)
            a, b, c = corners[index:] + corners[:index]
            middle = mids[index]
            result.extend(((a, middle, c), (middle, b, c)))
        else:
            index = mids.index(None)
            a, b, c = corners[index:] + corners[:index]
            bc, ca = mids[(index + 1) % 3], mids[(index + 2) % 3]
            result.extend(((a, b, bc), (a, bc, ca), (ca, bc, c)))
    return result


def CutFeatureOpenings(triangles, positions, normals, uvs):
    rimSegments = {}
    for eye in (*EYES, LIP_CENTER, *NARES):
        xyz = np.array(positions)
        radii = NOSE_RADII if eye in NARES else LIP_RADII if eye == LIP_CENTER else ORBIT_RADII
        opening = (1 - np.hypot((xyz[:, 0] - eye[0]) / radii[0], (xyz[:, 2] - eye[1]) / radii[1])) * radii[1]
        field = np.minimum(opening, -.078 - xyz[:, 1])
        border = {}
        remaining = []
        rimSegments[eye] = []
        for corners in triangles:
            polygon, crossings = [], []
            for a, b in zip(corners, corners[1:] + corners[:1]):
                if field[a] <= 0:
                    polygon.append(a)
                if (field[a] > 0) == (field[b] > 0):
                    continue
                key = (min(a, b), max(a, b))
                if key not in border:
                    t = float(field[a] / (field[a] - field[b]))
                    border[key] = len(positions)
                    positions.append((1 - t) * positions[a] + t * positions[b])
                    n = (1 - t) * normals[a] + t * normals[b]
                    normals.append(n / np.linalg.norm(n))
                    uvs.append((1 - t) * uvs[a] + t * uvs[b])
                polygon.append(border[key])
                crossings.append(border[key])
            if len(crossings) == 2:
                rimSegments[eye].append(tuple(crossings))
            remaining.extend((polygon[0], polygon[i], polygon[i + 1]) for i in range(1, len(polygon) - 1))
        triangles = remaining
    return triangles, rimSegments


def PatchContour(segments, positions, remap, eye):
    # glTF duplicates vertices at UV seams. Weld the contour in the
    # projection plane so the cornea and skin have the same closed border.
    keyToIndex = {}
    neighbors = {}
    for a, b in segments:
        welded = []
        for node in (a, b):
            index = remap[node]
            key = tuple(round(float(c) * 500000) for c in positions[index][[0, 2]])
            welded.append(keyToIndex.setdefault(key, index))
        a, b = welded
        if a != b:
            neighbors.setdefault(a, set()).add(b)
            neighbors.setdefault(b, set()).add(a)
    if not neighbors:
        raise ValueError(f"Missing eyelid contour at x={eye[0]:.4f}")
    # All crossing endpoints lie on the almond; ordering around its center
    # eliminates winding flips between the left and right eye.
    loop = sorted(neighbors, key=lambda i: math.atan2(positions[i][2] - eye[1], positions[i][0] - eye[0]))
    return loop


def ContourRows(center):
    if center == LIP_CENTER:
        cols = np.linspace(881.3, 1163.7, 61)
        join = TracedCurve(cols, LIP_COLS, LIP_JOIN)
        top = TracedCurve(cols, LIP_OUTER_COLS, LIP_UPPER)
        bottom = TracedCurve(cols, LIP_OUTER_COLS, LIP_LOWER)
        rows = [top - 16, top - 7, top, .60 * top + .40 * join, .30 * top + .70 * join,
                .10 * top + .90 * join, join - 2.3, join, join + 2.3, .87 * join + .13 * bottom, .63 * join + .37 * bottom,
                .34 * join + .66 * bottom, bottom, bottom + 7, bottom + 16]
    else:
        sample, hi, lo = LIDS[EYES.index(center)]
        cols = np.linspace(sample[0] + .12, sample[-1] - .12, 59)
        top, bottom = TracedCurve(cols, sample, hi), TracedCurve(cols, sample, lo)
        rows = [top - 55, top - 46, top - 36, top - 28, top - 21, top - 15, top - 10, top - 6, top - 3, top,
                .92 * top + .08 * bottom, .72 * top + .28 * bottom, .50 * (top + bottom),
                .28 * top + .72 * bottom, .08 * top + .92 * bottom, bottom,
                bottom + 3, bottom + 7, bottom + 11, bottom + 16, bottom + 22, bottom + 30, bottom + 38, bottom + 47]
    return cols, rows


def BuildFacialPatch(positions, normals, uvs, triangles, segments, remap, headSurface, sourceNormals, center):
    mouth = center == LIP_CENTER
    radii = LIP_RADII if mouth else ORBIT_RADII
    texRadii = LIP_TEXTURE_RADIUS if mouth else (EYE_TEXTURE_HALF_WIDTH, EYE_TEXTURE_HALF_HEIGHT)
    left, topPx, width, height = LIP_TILE if mouth else EYE_TILES[EYES.index(center)]
    contour = PatchContour(segments[center], positions, remap, center)
    coords = [(float(positions[i][0]), float(positions[i][2])) for i in contour]
    count = len(contour)
    edges = [(i, (i + 1) % count) for i in range(count)]
    border = {tuple(np.rint(np.array(point) * 1e7).astype(int)): i for point, i in zip(coords, contour)}
    cols, guides = ContourRows(center)
    for rows in guides:
        begin = len(coords)
        xx, zz = PlateToWorld(cols, rows)
        coords.extend(zip(xx.tolist(), zz.tolist()))
        edges.extend((begin + i, begin + i + 1) for i in range(len(cols) - 1))

    def Margin(x, z):
        return (1 - np.hypot((x - center[0]) / radii[0], (z - center[1]) / radii[1])) * radii[1]

    # Regular samples in the surrounding skin keep the triangulated transition
    # smooth. The closer-spaced traced rows control the anatomical edges.
    for x in np.arange(center[0] - radii[0], center[0] + radii[0], .0014):
        for z in np.arange(center[1] - radii[1], center[1] + radii[1], .0014):
            if Margin(x, z) > .0004:
                coords.append((x, z))
    verts, _, faces, _, _, _ = delaunay_2d_cdt([Vector(pair) for pair in coords], edges, [list(range(count))], 1, 1e-8)

    # Sample the actual scan around the patch. It supplies the three-dimensional
    # facial profile and the boundary depths independently of the portrait.
    step = .00065
    xs = np.arange(center[0] - radii[0] - .008, center[0] + radii[0] + .009, step)
    zs = np.arange(center[1] - radii[1] - .008, center[1] + radii[1] + .009, step)
    depths = np.array([[headSurface.tree.ray_cast((x, -.4, z), (0, 1, 0))[0].y for x in xs] for z in zs])
    sigma = (.0051 if mouth else .0024) / step
    radius = math.ceil(3 * sigma)
    kernel = np.exp(-.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    kernel /= kernel.sum()
    filtered = depths
    for axis in (0, 1):
        filtered = np.apply_along_axis(lambda row: np.convolve(np.pad(row, radius, mode="edge"), kernel, mode="valid"), axis, filtered)

    def Sample(field, x, z):
        xx, zz = (x - xs[0]) / step, (z - zs[0]) / step
        ix, iz = np.floor(xx).astype(int), np.floor(zz).astype(int)
        sx, sz = xx - ix, zz - iz
        return ((1 - sz) * ((1 - sx) * field[iz, ix] + sx * field[iz, ix + 1]) +
                sz * ((1 - sx) * field[iz + 1, ix] + sx * field[iz + 1, ix + 1]))

    if mouth:
        sampleX, sampleZ = np.meshgrid(xs, zs)
        centerStrip = np.array([np.interp(0., xs, row) for row in filtered])[:, None]
        target = MouthProfile(sampleX.ravel(), sampleZ.ravel(), np.broadcast_to(centerStrip, filtered.shape).ravel(),
                              (filtered - centerStrip).ravel()).reshape(filtered.shape)
        aligned = target
        # Soften the reconstructed depth between reference stations before
        # resampling the explicit contour loops. This keeps tangents continuous
        # in three-quarter views and prevents ledges between guides.
        smoothKernel = np.array([1., 4., 6., 4., 1.]) / 16.
        for axis in (0, 1):
            aligned = np.apply_along_axis(lambda row: np.convolve(np.pad(row, 2, mode="edge"),
                                                                  smoothKernel, mode="valid"), axis, aligned)

    if not mouth:
        lidCols, topRows, bottomRows = LIDS[EYES.index(center)]
        # Fit the orientation and placement from samples at both eyelid
        # margins. The whole exposed cornea has one uninterrupted curvature.
        px = np.linspace(lidCols[0] + 4, lidCols[-1] - 4, 40)
        upper = TracedCurve(px, lidCols, topRows)
        lower = TracedCurve(px, lidCols, bottomRows)
        xx, zz = PlateToWorld(np.tile(px, 2), np.r_[upper, lower])
        residual = Sample(filtered, xx, zz) - EyeGlobe(xx, zz, center)[0]
        basis = np.column_stack((np.ones_like(xx), xx - center[0], zz - center[1]))
        offset, slopeX, slopeZ = np.linalg.lstsq(basis, residual, rcond=None)[0]

    def SurfaceY(x, z):
        base = Sample(filtered, x, z)
        if mouth:
            sculpt = Sample(aligned, x, z)
        else:
            col, row, high, low, stations = LidRows(x, z, center)
            vertical = np.maximum(np.maximum(high - row, row - low), 0)
            horizontal = np.maximum(np.maximum(stations[0] - col, col - stations[-1]), 0)
            d = np.hypot(vertical, horizontal) / 6500.
            above = row < (high + low) * .5
            gate = Smooth(stations[0] - 7, stations[0] + 17, col) * (1 - Smooth(stations[-1] - 17, stations[-1] + 7, col))
            globe, _ = EyeGlobe(x, z, center)
            globe += offset + slopeX * (x - center[0]) + slopeZ * (z - center[1])
            # Carry only the difference at the lid margin into the surrounding
            # skin. Extending the globe's curvature up the orbit creates an
            # artificial trench above the upper lid.
            edgeRow = np.where(above, high, low)
            _, edgeZ = PlateToWorld(col, edgeRow)
            globeAtEdge, _ = EyeGlobe(x, edgeZ, center)
            globeAtEdge += offset + slopeX * (x - center[0]) + slopeZ * (edgeZ - center[1])
            baseAtEdge = Sample(filtered, x, edgeZ)
            width = np.where(above, .0040, .0031)
            join = (1 - Smooth(.00015, width, d)) * gate
            roll = np.where(above, .00031, .00016) * Bell(d - .00092, .00067)
            roll *= Smooth(0, .00064, d) * gate
            lid = base + (globeAtEdge - baseAtEdge) * join - roll
            inside = (vertical <= 1e-9) & (horizontal <= 1e-9)
            roundCorner = Smooth(stations[0], stations[0] + 7, col) * (1 - Smooth(stations[-1] - 7, stations[-1], col))
            sculpt = np.where(inside, base + (globe - base) * roundCorner, lid)
        w = Smooth(0, .0047, Margin(x, z))
        return Sample(depths, x, z) * (1 - w) + sculpt * w

    points2 = np.asarray([(float(v.x), float(v.y)) for v in verts], dtype=np.float64)
    x, z = points2.T
    y = SurfaceY(x, z)
    eps = .00016
    gx = (SurfaceY(x + eps, z) - SurfaceY(x - eps, z)) / (2 * eps)
    gz = (SurfaceY(x, z + eps) - SurfaceY(x, z - eps)) / (2 * eps)
    surfaceNormals = np.column_stack((gx, -np.ones_like(gx), gz))
    surfaceNormals /= np.linalg.norm(surfaceNormals, axis=1, keepdims=True)
    patchPoints = np.column_stack((x, y, z))
    for i, point in enumerate(points2):
        boundary = border.get(tuple(np.rint(point * 1e7).astype(int)))
        if boundary is not None:
            patchPoints[i] = positions[boundary]
            surfaceNormals[i] = normals[boundary]
            continue
        blend = float(Smooth(.00045, .0068, Margin(*point)))
        if blend >= 1:
            continue
        hit, _, triangle, _ = headSurface.tree.ray_cast((point[0], -.4, point[1]), (0, 1, 0))
        ids = headSurface.faces[triangle]
        a, b, c = (headSurface.coords[j] for j in ids)
        ab, ac, ap = b-a, c-a, hit-a
        bb, cc, bc = ab.dot(ab), ac.dot(ac), ab.dot(ac)
        determinant = bb * cc - bc * bc
        if determinant > 1e-14:
            u = (cc * ap.dot(ab) - bc * ap.dot(ac)) / determinant
            v = (bb * ap.dot(ac) - bc * ap.dot(ab)) / determinant
            old = (1-u-v)*sourceNormals[ids[0]] + u*sourceNormals[ids[1]] + v*sourceNormals[ids[2]]
            surfaceNormals[i] = (1-blend)*old + blend*surfaceNormals[i]
            surfaceNormals[i] /= np.linalg.norm(surfaceNormals[i])
    u = .5 + (x - center[0]) / (2 * texRadii[0])
    v = .5 - (z - center[1]) / (2 * texRadii[1])
    patchUv = np.column_stack(((left + .5 + u * (width - 1)) / 4096,
                               1 - (topPx + .5 + v * (height - 1)) / 4096))
    faces = np.array(faces, dtype=np.int32)
    first = len(positions)
    if np.cross(patchPoints[faces[:, 1]] - patchPoints[faces[:, 0]],
                patchPoints[faces[:, 2]] - patchPoints[faces[:, 0]])[:, 1].sum() > 0:
        faces = faces[:, [0, 2, 1]]
    positions.extend(patchPoints)
    normals.extend(surfaceNormals)
    uvs.extend(patchUv)
    triangles.extend((faces + first).tolist())


def BuildNostril(positions, normals, uvs, triangles, segments, remap, center):
    contour = PatchContour(segments[center], positions, remap, center)
    left, top, width, height = NOSE_TILES[NARES.index(center)]
    rim = np.array([positions[i] for i in contour])
    rx, rz = NOSE_RADII
    angle = np.arctan2((rim[:, 2]-center[1])/rz, (rim[:, 0]-center[0])/rx)
    basis = np.column_stack((np.ones(len(rim)), np.cos(angle), np.sin(angle),
                             np.cos(2*angle), np.sin(2*angle)))
    fit = np.linalg.lstsq(basis, rim[:, 1], rcond=None)[0]
    ringDepth = basis @ fit
    centerY = fit[0]
    apertureX, apertureZ = NareAperture(angle, NARES.index(center))
    first, n = len(positions), len(contour)
    patch, texturePoints, faces = [], [], []
    # Connect the preserved alar surface to the asymmetric slit traced on V2.
    # The vestibule turns up behind the rim. Its UVs stay within the dark
    # original opening while the mesh retreats into the nose.
    rings = (
        (0., 1., 0., 0.),
        (.35, 1., -.00010, 0.),
        (.70, 1., -.00022, 0.),
        (1., 1., -.00029, 0.),
        (1., .89, .00052, .00023),
        (1., .76, .00225, .00084),
        (1., .59, .00450, .00188),
        (1., .45, .00655, .00310),
        (1., .28, .0078, .00412),
    )
    for k, (approach, contraction, setback, rise) in enumerate(rings):
        for j, point in enumerate(rim):
            holeX = center[0] + contraction * (apertureX[j] - center[0])
            holeZ = center[1] + contraction * (apertureZ[j] - center[1])
            x = (1 - approach) * point[0] + approach * holeX
            z = (1 - approach) * point[2] + approach * holeZ
            shoulderDepth = point[1] if k == 0 else ringDepth[j]
            y = centerY + (shoulderDepth - centerY) * (1 - .52 * approach) * contraction + setback
            patch.append((x, y, z + rise))
            inside = Smooth(0., 1.0, (k - 3) / 3)
            texturePoints.append((x + inside * .83 * (center[0] - x),
                                  z + inside * .83 * (center[1] - z)))
            if k:
                prev = (k - 1) * n
                a, b = prev + j, prev + (j + 1) % n
                faces.extend(((a, b, a+n), (b, b+n, a+n)))
    tip = len(patch)
    patch.append((center[0], centerY + .00835, center[1] + .00495))
    texturePoints.append(center)
    last = (len(rings) - 1) * n
    for j in range(n):
        faces.append((last + j, last + (j + 1) % n, tip))
    patch = np.asarray(patch, dtype=np.float32)
    faces = np.asarray(faces, dtype=np.int32)
    fn = np.cross(patch[faces[:, 1]]-patch[faces[:, 0]], patch[faces[:, 2]]-patch[faces[:, 0]])
    if fn[:, 1].sum() > 0:
        faces = faces[:, [0,2,1]]
        fn *= -1
    smooth = np.zeros_like(patch)
    for k in range(3):
        np.add.at(smooth, faces[:, k], fn)
    smooth /= np.maximum(1e-12, np.linalg.norm(smooth, axis=1, keepdims=True))
    smooth[:n] = np.array([normals[i] for i in contour])
    texturePoints = np.asarray(texturePoints)
    u = .5 + (texturePoints[:,0] - center[0])/(2*NOSE_TEXTURE_RADII[0])
    v = .5 - (texturePoints[:,1] - center[1])/(2*NOSE_TEXTURE_RADII[1])
    uvs.extend(np.column_stack(((left+.5+u*(width-1))/4096,1-(top+.5+v*(height-1))/4096)))
    positions.extend(patch)
    normals.extend(smooth)
    triangles.extend((faces + first).tolist())


def SculptFace(mesh, rig, bakeDirectory):
    original = mesh.data
    oldCount = len(original.vertices)
    loopVertices = np.empty(len(original.loops), dtype=np.int32)
    original.loops.foreach_get("vertex_index", loopVertices)
    uvValues = np.empty(len(original.loops) * 2, dtype=np.float32)
    original.uv_layers.active.data.foreach_get("uv", uvValues)
    vertexUv = np.zeros((oldCount, 2), dtype=np.float32)
    vertexUv[loopVertices] = uvValues.reshape(-1, 2)
    vertexNormal = np.zeros((oldCount, 3), dtype=np.float32)
    normalToWorld = mesh.matrix_world.to_3x3().inverted().transposed()
    sourceCorners = np.empty(len(original.loops) * 3, dtype=np.float32)
    original.corner_normals.foreach_get("vector", sourceCorners)
    vertexNormal[loopVertices] = sourceCorners.reshape(-1, 3) @ np.array(normalToWorld).T
    vertexNormal /= np.maximum(.001, np.linalg.norm(vertexNormal, axis=1, keepdims=True))

    positions = [np.array(mesh.matrix_world @ v.co, dtype=np.float32) for v in original.vertices]
    uvs, normals = list(vertexUv), list(vertexNormal)
    triangles = [tuple(tri.vertices) for tri in original.loop_triangles]
    for passIndex in range(2):
        triangles = RefineTriangles(triangles, positions, normals, uvs, passIndex)

    triangles, rimSegments = CutFeatureOpenings(triangles, positions, normals, uvs)
    used = sorted({index for triangle in triangles for index in triangle if index >= oldCount})
    remap = {index: oldCount + i for i, index in enumerate(used)}
    triangles = [tuple(remap.get(index, index) for index in triangle) for triangle in triangles]
    positions = positions[:oldCount] + [positions[index] for index in used]
    normals = normals[:oldCount] + [normals[index] for index in used]
    uvs = uvs[:oldCount] + [uvs[index] for index in used]
    xyz = np.array(positions, dtype=np.float32)
    headSurface = Overcloth(mesh, (.5, 1, 0, .5))
    # The surrounding scan is preserved exactly. Only the bounded feature
    # patches and their subdivision vertices require new surface data.
    adjusted = np.asarray(normals, dtype=np.float32)
    positions, normals = list(xyz), list(adjusted)
    for center in (*EYES, LIP_CENTER):
        BuildFacialPatch(positions, normals, uvs, triangles, rimSegments, remap, headSurface, vertexNormal, center)
    for center in NARES:
        BuildNostril(positions, normals, uvs, triangles, rimSegments, remap, center)
    xyz, adjusted = np.array(positions, dtype=np.float32), np.array(normals, dtype=np.float32)
    extraUv = np.array(uvs[oldCount:], dtype=np.float32)
    extraUv[:, 1] = 1 - extraUv[:, 1]
    sculpt = {
        "added": {"positions": xyz[oldCount:].tolist(), "normals": adjusted[oldCount:].tolist(),
                  "uvs": extraUv.tolist()},
        "triangles": triangles,
        "eyePatches": 2, "lipPatches": 1, "nostrilPockets": 2,
    }
    (bakeDirectory / "Data_ErYaFaceMesh.json").write_text(
        json.dumps(sculpt, separators=(",", ":")) + "\n", encoding="utf8")

    previous = bpy.data.objects.get("ErYa_SculptedBoundSurface")
    if previous:
        bpy.data.objects.remove(previous, do_unlink=True)
    data = bpy.data.meshes.new("Mesh_ErYa_FaceSculpt")
    data.from_pydata(xyz.tolist(), [], triangles)
    data.update()
    uvLayer = data.uv_layers.new(name="UVMap")
    flatUvs = np.array(uvs, dtype=np.float32)[np.array(triangles).ravel()]
    uvLayer.data.foreach_set("uv", flatUvs.ravel())
    for face in data.polygons:
        face.use_smooth = True
    data.normals_split_custom_set_from_vertices(adjusted.tolist())
    sculpted = bpy.data.objects.new("ErYa_SculptedBoundSurface", data)
    data.materials.append(mesh.active_material)
    bpy.context.scene.collection.objects.link(sculpted)
    for group in mesh.vertex_groups:
        sculpted.vertex_groups.new(name=group.name)
    for vertex in original.vertices:
        for influence in vertex.groups:
            sculpted.vertex_groups[influence.group].add([vertex.index], influence.weight, "REPLACE")
    sculpted.vertex_groups["Head"].add(list(range(oldCount, len(xyz))), 1, "REPLACE")
    modifier = sculpted.modifiers.new("Bind to Er Ya", "ARMATURE")
    modifier.object = rig
    mesh.hide_set(True)
    mesh.hide_render = True
    return sculpted, {"newVertices": len(xyz) - oldCount,
                      "eyePatches": 2, "lipPatches": 1, "nostrilPockets": 2}


def InstallAtlas(mesh, bakeDirectory):
    tree = mesh.active_material.node_tree
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    base = shader.inputs["Base Color"].links[0].from_node
    normalMap = shader.inputs["Normal"].links[0].from_node
    normal = normalMap.inputs["Color"].links[0].from_node
    roughness = shader.inputs["Roughness"].links[0].from_node.inputs[0].links[0].from_node
    for node, name, space in [(base, "Base", "sRGB"), (normal, "Normal", "Non-Color"),
                              (roughness, "Roughness", "Non-Color")]:
        texture = bpy.data.images.load(str(bakeDirectory / ("Texture_ErYa" + name + ".png")), check_existing=False)
        texture.colorspace_settings.name = space
        texture.pack()
        node.image = texture
    normalMap.inputs["Strength"].default_value = 1.0


def ModelWear(bakeDirectory, blendFile):
    bakeDirectory, blendFile = Path(bakeDirectory), Path(blendFile)
    mesh = bpy.data.objects["ErYa_DirtyBoundSurface"]
    rig = next(o for o in bpy.context.scene.objects if o.type == "ARMATURE")
    mesh.data.calc_loop_triangles()
    collectionName = "Er Ya · Frayed Cotton and Repairs"
    previous = bpy.data.collections.get(collectionName)
    if previous:
        for detail in list(previous.objects):
            bpy.data.objects.remove(detail, do_unlink=True)
        bpy.data.collections.remove(previous)
    collection = bpy.data.collections.new(collectionName)
    bpy.context.scene.collection.children.link(collection)
    sew = Sewing(mesh, rig, collection)
    rng = random.Random(250112)
    cloth = Overcloth(mesh, (0, .5, .5, 1))
    shoes = Overcloth(mesh, (.5, 1, .5, 1))
    SewHems(sew, cloth, rng)
    SewRepairs(sew, cloth, shoes, rng)
    InstallAtlas(mesh, bakeDirectory)
    sculpted, faceReport = SculptFace(mesh, rig, bakeDirectory)
    (bakeDirectory / "Data_ErYaWearMesh.json").write_text(
        json.dumps({"layers": sew.payload, "counts": sew.manifest}, separators=(",", ":")) + "\n", encoding="utf8")
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = sculpted
    for area in bpy.context.screen.areas:
        if area.type == "VIEW_3D":
            region = area.spaces.active.region_3d
            region.view_distance, region.view_location = 2.6, Vector((0, 0, .67))
    bpy.ops.wm.save_as_mainfile(filepath=str(blendFile), compress=True)
    print(json.dumps({"wear": sew.manifest, "face": faceReport}))
