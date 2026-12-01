"""Fit Liu Wencai's Battleworn reference on the original 65-bone bind rig."""

import json
import struct
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


# Blender metres are X right, Y back, Z up. The existing glTF mesh is in
# centimetres under its canonical Armature transform.
TO_METRES = np.array([.01, -.01, -.01])
CLOTH, FACE, CAP, HAND, FOOT, FIBER = range(6)
FIBER_TILE = (928, 912, 1024, 976)
LABEL_TILE = (898, 998, 1057, 1075)
COLLAR_TILE = (880, 900, 922, 965)
SHOULDER_TILE = (1058, 901, 1108, 957)
ATLAS_SIZE = 4096


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Bell(value, center, width):
    return np.exp(-((value - center) / width) ** 2)


def BindMesh(file):
    raw = file.read_bytes()
    size = struct.unpack_from("<I", raw, 12)[0]
    doc = json.loads(raw[20:20 + size])
    prim = doc["meshes"][0]["primitives"][0]
    attributes = prim["attributes"]
    binary = memoryview(raw)[28 + size:]

    def Read(index, dtype, width):
        accessor = doc["accessors"][index]
        view = doc["bufferViews"][accessor["bufferView"]]
        offset = view["byteOffset"] + accessor.get("byteOffset", 0)
        return np.frombuffer(binary, dtype, accessor["count"] * width, offset).reshape(-1, width).copy()

    points = Read(attributes["POSITION"], "<f4", 3) * TO_METRES
    normals = Read(attributes["NORMAL"], "<f4", 3) * np.sign(TO_METRES)
    uv = Read(attributes["TEXCOORD_0"], "<f4", 2)
    indices = Read(prim["indices"], "<u4", 1).reshape(-1, 3)
    joints = Read(attributes["JOINTS_0"], "u1", 4)
    weights = Read(attributes["WEIGHTS_0"], "<f4", 4)
    names = [doc["nodes"][index]["name"] for index in doc["skins"][0]["joints"]]
    if len(names) != 65 or abs(points[:, 2].max() - 1.83) > 1e-5:
        raise ValueError("Expected the original metre-scale Liu Wencai bind rig")
    return points, normals, uv, indices, joints, weights, names


def Regions(points, triangles):
    # glTF splits the same location at UV and normal boundaries.
    _, weld = np.unique(np.rint(points * 100000).astype(np.int32), axis=0, return_inverse=True)
    parents = list(range(weld.max() + 1))

    def Find(index):
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    for a, b, c in weld[triangles]:
        first = Find(a)
        parents[Find(b)] = first
        parents[Find(c)] = first
    labels = np.array([Find(index) for index in weld])
    result = np.zeros(len(points), dtype=np.uint8)
    for label in np.unique(labels):
        selected = labels == label
        part = points[selected]
        lo, hi = part.min(axis=0), part.max(axis=0)
        if lo[2] >= 1.714:
            region = CAP
        elif lo[2] >= 1.48 and hi[2] < 1.815 and max(abs(lo[0]), abs(hi[0])) < .10:
            region = FACE
        elif lo[0] > .63 or hi[0] < -.63:
            region = HAND if 1.38 < lo[2] < 1.46 else CLOTH
        elif hi[2] < .186:
            region = FOOT
        else:
            region = CLOTH
        result[selected] = region
    return result


def FitShape(points, region):
    x, y, z = points.T
    absX = np.abs(x)
    face = region == FACE
    cap = region == CAP
    body = region == CLOTH
    front = (1 - Smooth(-.070, -.023, y)) * face
    shaped = points.copy()

    # HeadBald V2 has a wider lower cheek, a less protruding chin and narrower
    # upper lip relief. Keep the neck and the buried cap fit outside this mask.
    cheek = Bell(z, 1.647, .028) * Bell(absX, .051, .025)
    jaw = Bell(z, 1.615, .034) * Bell(absX, .046, .026)
    shaped[:, 0] += front * np.sign(x) * (.0022 * cheek + .0032 * jaw)
    chin = Bell(x, -.001, .037) * Bell(z, 1.596, .015)
    lip = Bell(x, -.001, .022) * Bell(z, 1.624, .0053)
    nose = Bell(x, -.002, .013) * Bell(z, 1.659, .013)
    shaped[:, 1] += front * (.0024 * chin - .0018 * lip + .0011 * nose)

    eyeDelta = x - np.where(x < 0, -.0319, .0294)
    eyeU = eyeDelta / .016
    eyeSpan = np.maximum(0, 1 - eyeU ** 2)
    eyeMid = 1.6965 - .0008 * eyeU * np.sign(x)
    top = Bell(z, eyeMid + .0044 * eyeSpan, .0017)
    bottom = Bell(z, eyeMid - .0034 * eyeSpan, .00165)
    shaped[:, 1] -= front * eyeSpan * (.0011 * top + .00185 * bottom)

    # Keep ground contact and the hat-top height as fixed anchors.
    waist = Bell(z, 1.167, .094) * Bell(absX, .158, .079)
    shaped[:, 0] += body * np.sign(x) * (.006 * waist - .003 * Bell(z, .879, .028))
    shaped[:, 1] += body * (.0041 * Bell(z, 1.125, .15) * Smooth(.063, .13, y))
    sleeve = body * Smooth(.19, .29, absX) * (1 - Smooth(.60, .706, absX))
    sleeve *= Smooth(1.33, 1.385, z)
    fold = .0018 * np.sin(absX * 118 + (z - 1.42) * 79 + y * 40)
    fold += .0014 * np.sin(absX * 184 - z * 147 + y * 61) * Bell(absX, .39, .14)
    shaped[:, 1] += sleeve * fold * np.tanh((y - .02) * 35)
    shaped[:, 2] += sleeve * fold * np.tanh((z - 1.429) * 52)
    shaped[:, 1] += cap * .0025 * Bell(z, 1.799, .025) * np.sin(x * 18 + .3) * Smooth(.017, .112, y)
    return shaped


def SculptNormals(points, shaped, normals, region):
    # Transform the original custom normals with the inverse deformation
    # Jacobian, retaining smooth shading between duplicated UV corners.
    epsilon = .00005
    columns = []
    for axis in np.eye(3):
        columns.append((FitShape(points + axis * epsilon, region) - shaped) / epsilon)
    jacobian = np.stack(columns, axis=2)
    corrected = np.linalg.solve(jacobian.transpose(0, 2, 1), normals[..., None]).squeeze(-1)
    return corrected / np.linalg.norm(corrected, axis=1, keepdims=True)


def FitSkin(points, triangles, region, joints, weights, bones):
    # Smooth neighboring folds in welded space. The armature accepts only
    # four influences, so remove distant joints before packing the result.
    _, first, weld = np.unique(np.rint(points * 100000).astype(np.int32),
                               axis=0, return_index=True, return_inverse=True)
    t = weld[triangles]
    edges = np.concatenate((t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]))
    edges = np.unique(np.sort(edges, axis=1), axis=0)
    a, b = edges[edges[:, 0] != edges[:, 1]].T
    bind = points[first]
    distance = np.linalg.norm(bind[a] - bind[b], axis=1)
    conductance = (1 / np.clip(distance, .0025, .022) ** 1.30).astype(np.float32)

    x, _, z = bind.T
    width = np.abs(x)
    body = region[first] == CLOTH
    waist = body * Smooth(.755, .855, z) * (1 - Smooth(1.20, 1.306, z)) * (1 - Smooth(.215, .25, width))
    throat = (region[first] == FACE) * Smooth(1.491, 1.515, z) * (1 - Smooth(1.562, 1.583, z))
    collar = body * Smooth(1.46, 1.51, z) * (1 - Smooth(.072, .14, width))
    factor = np.minimum(.82 * (waist + throat + collar), 1).astype(np.float32)

    source = np.zeros((len(points), len(bones)), dtype=np.float32)
    np.add.at(source, (np.arange(len(points))[:, None], joints), weights)
    dense = source[first]
    neighbor = np.concatenate((a, b))
    linked = np.concatenate((b, a))
    connection = np.tile(conductance, 2)
    totals = np.maximum(1, np.bincount(neighbor, weights=connection, minlength=len(dense)))[:, None]
    for _ in range(2):
        summed = np.zeros_like(dense)
        np.add.at(summed, neighbor, connection[:, None] * dense[linked])
        dense += ((summed / totals - dense) * factor[:, None]).astype(np.float32)

    def Move(sourceBone, targetBone, influence):
        old, new = bones.index(sourceBone), bones.index(targetBone)
        amount = dense[:, old] * influence
        dense[:, old] -= amount
        dense[:, new] += amount

    # The old jacket alternated between thighs across the center-seam UV
    # splits. Above the pelvis, share that small weight with Hips instead.
    thighBleed = .99 * Smooth(.888, 1.058, z) * waist
    for side in ("Left", "Right"):
        Move(side + "UpLeg", "Hips", thighBleed)
        Move(side + "Arm", side + "Shoulder", .94 * collar)
    Move("Spine1", "Spine2", .90 * collar)

    head = Smooth(1.509, 1.584, z)
    blend = .82 * throat
    dense *= (1 - blend)[:, None]
    dense[:, bones.index("Head")] += head * blend
    dense[:, bones.index("Neck")] += (1 - head) * blend
    affected = factor[weld] > 1e-7
    source[affected] = dense[weld[affected]]
    return source, affected, {
        "waistVertices": int((waist[weld] > 1e-7).sum()),
        "throatVertices": int((throat[weld] > 1e-7).sum()),
        "collarVertices": int((collar[weld] > 1e-7).sum()),
    }


def TopWeights(dense):
    indexes = np.argsort(-dense, kind="stable", axis=1)[:, :4]
    values = np.take_along_axis(dense, indexes, axis=1)
    return np.where(values > 0, indexes, 0).astype(np.uint8), values / values.sum(axis=1, keepdims=True)


def AddFray(points, normals, triangles, region, dense):
    clothTriangles = triangles[region[triangles[:, 0]] == CLOTH]
    hatTriangles = triangles[region[triangles[:, 0]] == CAP]
    coords = [Vector(point) for point in points]
    clothTree = BVHTree.FromPolygons(coords, clothTriangles, all_triangles=True)
    hatTree = BVHTree.FromPolygons(coords, hatTriangles, all_triangles=True)
    random = np.random.default_rng(38812)
    added, shading, uv, indices, skin = [], [], [], [], []
    threads = {"jacketRip": 0, "jacketHem": 0, "cuffs": 0, "capBrim": 0, "capCrown": 0,
               "shoulderFray": 0, "collarFray": 0}

    def Thread(anchor, normal, weights, direction, length, radius):
        startIndex = len(points) + len(added)
        direction = np.asarray(direction) + random.normal(0, .18, 3)
        direction /= np.linalg.norm(direction)
        axis = np.cross(direction, normal)
        axis /= np.linalg.norm(axis)
        second = np.cross(direction, axis)
        tone = random.uniform(.12, .88)
        for ring, t in enumerate((0, .31, .64, 1)):
            center = anchor + direction * t * length + normal * np.sin(t * 2.4) * .0018
            center += axis * (t * t - t * .4) * length * random.uniform(-.25, .25)
            for side in range(3):
                theta = side * 2 * np.pi / 3
                radial = np.cos(theta) * axis + np.sin(theta) * second
                added.append(center + radial * radius * (1 - .70 * t))
                shading.append(radial)
                uv.append(((952 + tone * 44 + side * 1.25) / ATLAS_SIZE, (932 + 24 * t) / ATLAS_SIZE))
                skin.append(weights)
            if ring:
                for side in range(3):
                    a = startIndex + (ring - 1) * 3 + side
                    b = startIndex + (ring - 1) * 3 + (side + 1) % 3
                    indices.extend(((a, b, b + 3), (a, b + 3, a + 3)))

    def Row(name, samples, tree, meshFaces, cast, direction, lengths, minRadius=.00022):
        for start in samples:
            hit, normal, index, _ = tree.ray_cast(Vector(start), Vector(cast), .50)
            if hit is None:
                continue
            face = meshFaces[index]
            tri = points[face]
            a, b, c = tri
            edges = np.column_stack((b - a, c - a))
            u, v = np.linalg.lstsq(edges, np.asarray(hit) - a, rcond=None)[0]
            weights = np.maximum([1 - u - v, u, v], 0)
            weights /= weights.sum()
            n = weights @ normals[face]
            n /= np.linalg.norm(n)
            Thread(np.asarray(hit) - n * .00058, n, weights @ dense[face], direction,
                   random.uniform(*lengths), random.uniform(minRadius, minRadius * 1.55))
            threads[name] += 1

    x = np.linspace(-.157, -.082, 27)
    z = 1.143 + (x + .157) * .55 + .0036 * np.sin(x * 128)
    Row("jacketRip", zip(x, [-.30] * len(x), z), clothTree, clothTriangles,
        (0, 1, 0), (-.25, -.37, -.80), (.003, .011))
    x = np.r_[np.linspace(-.198, -.062, 18), np.linspace(.047, .190, 18)]
    z = .855 + .0031 * np.sin(x * 52)
    Row("jacketHem", zip(x, [-.30] * len(x), z), clothTree, clothTriangles,
        (0, 1, 0), (.03, -.21, -1), (.003, .012))
    x = np.r_[np.linspace(-.715, -.694, 8), np.linspace(.692, .712, 8)]
    z = 1.382 + .007 * np.sin(x * 20)
    Row("cuffs", zip(x, [-.23] * len(x), z), clothTree, clothTriangles,
        (0, 1, 0), (.11, -.19, -1), (.005, .013))
    x = np.linspace(-.046, .059, 17)
    z = 1.730 + .0072 * (x / .06) ** 2
    Row("capBrim", zip(x, [-.27] * len(x), z), hatTree, hatTriangles,
        (0, 1, 0), (.05, -.77, -.45), (.002, .0055), .00016)
    x = np.linspace(-.063, .073, 18)
    y = .053 + .008 * np.sin(x * 37)
    Row("capCrown", zip(x, y, [1.94] * len(x)), hatTree, hatTriangles,
        (0, 0, -1), (.45, .19, .39), (.0022, .006), .00016)

    x = np.r_[np.linspace(-.240, -.171, 12), np.linspace(.171, .238, 12)]
    y = .045 + .014 * np.sin(x * 35)
    Row("shoulderFray", zip(x, y, [1.67] * len(x)), clothTree, clothTriangles,
        (0, 0, -1), (.47, -.45, .27), (.003, .008), .00017)
    x = np.linspace(-.054, .054, 22)
    z = 1.552 - .004 * (np.abs(x) / .054) ** 1.5
    Row("collarFray", zip(x, [.28] * len(x), z), clothTree, clothTriangles,
        (0, -1, 0), (.15, .45, -.75), (.002, .007), .00017)


    return tuple(np.asarray(values) for values in (added, shading, uv, indices, skin)), threads



def RepairCloth(points, normals, triangles, region, dense):
    # These two rectangular holes are missing surfaces on the original jacket.
    # Use their actual boundary and deform the patch with the same weights.
    cloth = triangles[region[triangles[:, 0]] == CLOTH]
    _, first, weld = np.unique(np.rint(points * 100000).astype(np.int32),
                               axis=0, return_index=True, return_inverse=True)
    t = weld[cloth]
    pairs, counts = np.unique(np.sort(np.concatenate((t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]])), axis=1),
                              axis=0, return_counts=True)
    neighbors = {}
    for a, b in pairs[counts == 1]:
        neighbors.setdefault(a, []).append(b)
        neighbors.setdefault(b, []).append(a)

    shown, shading, mapped, faces, weights = [], [], [], [], []

    def Add(point, normal, uvPixel, skin):
        index = len(points) + len(shown)
        shown.append(point)
        shading.append(normal)
        mapped.append(np.asarray(uvPixel) / ATLAS_SIZE)
        weights.append(skin)
        return index

    def Fill(target, tile, axes):
        start = min((i for i, n in neighbors.items() if len(n) == 2),
                    key=lambda i: np.linalg.norm(points[first[i]] - target))
        ring = [start]
        following = neighbors[start][0]
        while following != start:
            if following in ring or len(ring) >= 30 or len(neighbors[following]) != 2:
                raise ValueError(f"Expected a closed boundary for {target}")
            tail = ring[-1]
            ring.append(following)
            following = next(i for i in neighbors[following] if i != tail)
        ids = first[ring]
        rim = points[ids]
        center = rim.mean(axis=0)
        if np.linalg.norm(center - target) > .008:
            raise ValueError(f"Unexpected collar or shoulder boundary {center}")

        normal = normals[ids].mean(axis=0)
        normal /= np.linalg.norm(normal)
        if np.dot(np.cross(rim - center, np.roll(rim, -1, axis=0) - center).sum(axis=0), normal) < 0:
            ids, rim = ids[::-1], rim[::-1]
        xp, yp, xq, yq = tile
        flat = rim[:, axes]
        lo, hi = flat.min(axis=0), flat.max(axis=0)
        tileUv = np.array([xp + 7, yp + 7]) + (flat - lo) / (hi - lo) * [xq - xp - 14, yq - yp - 14]
        edge = [Add(points[i], normals[i], tileUv[k], dense[i]) for k, i in enumerate(ids)]
        middle = Add(center + .0005 * normal, normal, tileUv.mean(axis=0), dense[ids].mean(axis=0))
        faces.extend((middle, a, b) for a, b in zip(edge, edge[1:] + edge[:1]))
        return len(edge)

    patching = {
        "collarBoundary": Fill(np.array([-.075, -.021, 1.504]), COLLAR_TILE, (0, 2)),
        "shoulderBoundary": Fill(np.array([.192, .027, 1.515]), SHOULDER_TILE, (0, 1)),
    }

    # Replace the broken front label with the intact flax tab shown in V1.
    # Project its small, beveled panel onto the chest in the bind pose.
    tree = BVHTree.FromPolygons([Vector(p) for p in points], cloth, all_triangles=True)
    left, right = .069, .149
    bottom, top = 1.390, 1.434
    x0, y0, x1, y1 = LABEL_TILE
    grid = []
    for v in (0, .06, .27, .53, .78, .94, 1):
        row = []
        for u in (0, .05, .22, .39, .57, .75, .93, 1):
            x = (1 - u) * left + u * right
            z = (1 - v) * bottom + v * top - .0035 * (u - .5)
            hit, n, index, _ = tree.ray_cast(Vector((x, -.33, z)), Vector((0, 1, 0)), .40)
            y = (z - 1.39) * .36 - .071
            if hit is not None and hit.y < -.043:
                y = min(y, hit.y - .0011)
            y -= .0009 * np.sin(u * np.pi) * np.sin(v * np.pi)

            nearest, _, source, _ = tree.find_nearest(Vector((x, y, z)))
            face = cloth[source]
            distance = np.linalg.norm(points[face] - nearest, axis=1)
            mix = 1 / np.maximum(distance, .001)
            skin = (mix / mix.sum()) @ dense[face]
            normal = np.array([0, -1, .29])
            normal /= np.linalg.norm(normal)
            pixel = (x0 + 9 + u * (x1 - x0 - 18), y0 + 9 + (1 - v) * (y1 - y0 - 18))
            row.append(Add((x, y, z), normal, pixel, skin))
        grid.append(row)
    for topRow, bottomRow in zip(grid[1:], grid):
        for ll, lr, ul, ur in zip(bottomRow, bottomRow[1:], topRow, topRow[1:]):
            faces.extend(((ll, lr, ur), (ll, ur, ul)))
    patching["clothLabel"] = sum(map(len, grid))
    return tuple(np.asarray(values) for values in (shown, shading, mapped, faces, weights)), patching


def WriteScene(bindFile, sceneFile, maps, bindPoints, points, normals, uv, triangles, joints, weights, bones):
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=str(bindFile), merge_vertices=False)
    model = next(ob for ob in bpy.context.scene.objects if ob.type == "MESH" and ob.vertex_groups)
    sourceMaterial = model.data.materials[0]
    oldData = model.data
    mesh = bpy.data.meshes.new("LiuWencai_BattlewornV1")
    # Imported local axes are the original glTF mesh axes.
    inverse = model.matrix_world.inverted()
    local = np.array([tuple(inverse @ Vector(p)) for p in points])
    original = np.array([tuple(inverse @ Vector(p)) for p in bindPoints[:3]])
    if np.max(np.abs(original - np.array([v.co[:] for v in oldData.vertices[:3]]))) > .0001:
        raise RuntimeError("Unexpected imported bind orientation")
    mesh.from_pydata(local, [], triangles.tolist())
    mesh.update()
    model.data = mesh
    bpy.data.meshes.remove(oldData)
    model.name = "LiuWencai_BattlewornV1"
    layer = mesh.uv_layers.new(name="Battleworn")
    uvForLoop = uv[triangles.ravel()].copy()
    uvForLoop[:, 1] = 1 - uvForLoop[:, 1]
    layer.uv.foreach_set("vector", uvForLoop.astype(np.float32).ravel())
    mesh.polygons.foreach_set("use_smooth", np.ones(len(triangles), dtype=bool))
    localNormals = normals * np.sign(TO_METRES)
    mesh.normals_split_custom_set_from_vertices(localNormals.tolist())

    # Import retains the Armature modifier and transforms. Groups on the new
    # mesh are filled by name, as Blender's group order is independent of GLB.
    for jointIndex, boneName in enumerate(bones):
        group = model.vertex_groups.get(boneName) or model.vertex_groups.new(name=boneName)
        for row, slot in zip(*np.where((joints == jointIndex) & (weights > 0))):
            group.add([int(row)], float(weights[row, slot]), "REPLACE")

    material = sourceMaterial
    material.name = "LiuWencai_BattlewornV1"
    mesh.materials.append(material)
    bsdf = next(n for n in material.node_tree.nodes if n.type == "BSDF_PRINCIPLED")

    def Feed(socket, file, colorSpace):
        node = socket.links[0].from_node
        while node.type != "TEX_IMAGE":
            link = next(i.links[0] for i in node.inputs if i.is_linked)
            node = link.from_node
        node.image = bpy.data.images.load(str(maps / file), check_existing=True)
        node.image.colorspace_settings.name = colorSpace
        node.image.pack()

    Feed(bsdf.inputs["Base Color"], "BaseColor.png", "sRGB")
    Feed(bsdf.inputs["Roughness"], "MetallicRoughness.png", "Non-Color")
    Feed(bsdf.inputs["Normal"], "Normal.png", "Non-Color")
    for oldMaterial in list(bpy.data.materials):
        if oldMaterial.users == 0:
            bpy.data.materials.remove(oldMaterial)
    for oldImage in list(bpy.data.images):
        if oldImage.users == 0:
            bpy.data.images.remove(oldImage)
    model["FullBodyReference"] = "Battleworn V1"
    model["HeadReference"] = "HeadBald Battleworn V2"
    bpy.context.view_layer.objects.active = model
    model.select_set(True)
    bpy.context.scene.render.resolution_x = 1280
    bpy.context.scene.render.resolution_y = 720
    bpy.context.preferences.filepaths.save_version = 0
    bpy.ops.wm.save_as_mainfile(filepath=str(sceneFile))


def Run(jobFile, passName):
    job = json.loads(Path(jobFile).read_text(encoding="utf-8-sig"))
    scratch = Path(job["scratch"])
    bind = Path(job["bind"])
    points, normals, uv, triangles, joints, weights, bones = BindMesh(bind)
    region = Regions(points, triangles)
    shaped = FitShape(points, region)
    adjustedNormals = SculptNormals(points, shaped, normals, region)
    dense, picked, skinReport = FitSkin(points, triangles, region, joints, weights, bones)
    joints[picked], weights[picked] = TopWeights(dense[picked])
    (fiberPoints, fiberNormals, fiberUv, fiberTris, fiberWeights), threads = AddFray(
        shaped, adjustedNormals, triangles, region, dense)
    fiberJoints, fiberSkin = TopWeights(fiberWeights)
    (panelPoints, panelNormals, panelUv, panelTris, panelWeights), repairs = RepairCloth(
        shaped, adjustedNormals, triangles, region, dense)
    panelJoints, panelSkin = TopWeights(panelWeights)
    finalPoints = np.vstack((shaped, panelPoints, fiberPoints))
    finalNormals = np.vstack((adjustedNormals, panelNormals, fiberNormals))
    finalUv = np.vstack((uv, panelUv, fiberUv))
    finalTris = np.vstack((triangles, panelTris, fiberTris + len(panelPoints)))
    finalJoints = np.vstack((joints, panelJoints, fiberJoints))
    finalWeights = np.vstack((weights, panelSkin, fiberSkin))
    if passName == "fit":
        np.savez_compressed(scratch / "Surface.npz", points=points.astype(np.float32),
                            normals=normals.astype(np.float32), triangles=triangles,
                            uv=uv, region=region)
        (finalPoints / TO_METRES).astype("<f4").tofile(scratch / "Position.bin")
        (finalNormals * np.sign(TO_METRES)).astype("<f4").tofile(scratch / "Normal.bin")
        finalUv.astype("<f4").tofile(scratch / "Texcoord.bin")
        finalTris.astype("<u4").tofile(scratch / "Indices.bin")
        finalJoints.astype("u1").tofile(scratch / "Joints.bin")
        finalWeights.astype("<f4").tofile(scratch / "Weights.bin")
        report = {"vertices": len(finalPoints), "triangles": len(finalTris), "bindVertices": len(points),
                  "sculptMaxM": dict(zip(("x", "depth", "height"), np.max(np.abs(shaped - points), axis=0))),
                  "skin": skinReport, "threads": threads, "repairs": repairs,
                  "tiles": {"fiber": FIBER_TILE, "label": LABEL_TILE, "collar": COLLAR_TILE, "shoulder": SHOULDER_TILE}}
        (scratch / "Fit.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        print(json.dumps(report))
    elif passName == "scene":
        WriteScene(bind, Path(job["scene"]), scratch, points, finalPoints, finalNormals, finalUv,
                   finalTris, finalJoints, finalWeights, bones)
    else:
        raise ValueError(f"Unknown Blender stage {passName}")


if __name__ == "__main__" and "--" in sys.argv:
    Run(*sys.argv[sys.argv.index("--") + 1:])
