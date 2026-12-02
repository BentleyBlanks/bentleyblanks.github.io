"""Fit Luo's battleworn sculpt to his shipped skeleton and turn both sleeve hems."""

from pathlib import Path
import json
import sys

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from Script_LuoScanRelief import FitDepth
from Script_ModelLuoEyes import AddEyes, EYE, LID
from Script_ModelLuoLips import AddClosedLips, LIP
from Script_LuoFaceFeatures import EYES, NOSTRILS, Eyelid, LipSeam, NoseRadius, Oval



CLOTH, FACE, CAP, LEFT_HAND, RIGHT_HAND, LEFT_FOOT, RIGHT_FOOT = range(7)


def Smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def Unit(values):
    return values / np.maximum(np.linalg.norm(values, axis=-1, keepdims=True), 1e-9)


def ImportSkin(file):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(file))
    objects = set(bpy.data.objects) - before
    armature = next(obj for obj in objects if obj.type == "ARMATURE")
    mesh = max((obj for obj in objects if obj.type == "MESH"), key=lambda obj: len(obj.data.vertices))
    bones = {bone.name: (armature.matrix_world @ bone.head_local)[:] for bone in armature.data.bones}
    return mesh, armature, objects, bones


def Geometry(mesh, names):
    data = mesh.data
    data.calc_loop_triangles()
    triangles = np.array([tri.vertices[:] for tri in data.loop_triangles], dtype=np.int32)
    loops = np.array([tri.loops[:] for tri in data.loop_triangles], dtype=np.int32)
    uv = np.array([tuple(corner.uv) for corner in data.uv_layers.active.data], dtype=np.float32)
    points = np.array([tuple(mesh.matrix_world @ vert.co) for vert in data.vertices])
    matrix = mesh.matrix_world.to_3x3()
    normals = Unit(np.array([tuple(matrix @ vert.normal) for vert in data.vertices]))
    groupIndex = [names.index(group.name) for group in mesh.vertex_groups]
    weights = np.zeros((len(points), len(names)), dtype=np.float32)
    for vert in data.vertices:
        for group in vert.groups:
            weights[vert.index, groupIndex[group.group]] = group.weight
    if not np.allclose(weights.sum(1), 1, atol=.001):
        raise ValueError("Luo donor has unweighted vertices")
    return points, normals, triangles, uv[loops], weights


def PartLabels(points, triangles):
    _, welded = np.unique(np.rint(points * 1e5).astype(np.int32), axis=0, return_inverse=True)
    roots = np.arange(welded.max() + 1, dtype=np.int32)

    def Root(index):
        while roots[index] != index:
            roots[index] = roots[roots[index]]
            index = roots[index]
        return index

    for i, j, k in welded[triangles]:
        a, b, c = Root(i), Root(j), Root(k)
        roots[b] = roots[c] = a
    components = np.array([Root(i) for i in welded])
    regions = np.full(len(points), CLOTH, dtype=np.uint8)
    for component in np.unique(components):
        mask = components == component
        low, high = points[mask].min(0), points[mask].max(0)
        if low[2] >= 1.65:
            region = CAP
        elif low[2] > 1.37 and max(abs(low[0]), abs(high[0])) < .14:
            region = FACE
        elif low[0] > .66 and low[2] > 1.27:
            region = LEFT_HAND
        elif high[0] < -.66 and low[2] > 1.27:
            region = RIGHT_HAND
        elif high[2] < .21 and low[0] > .08:
            region = LEFT_FOOT
        elif high[2] < .21 and high[0] < -.08:
            region = RIGHT_FOOT
        else:
            region = CLOTH
        regions[mask] = region
    return welded, regions


def WeldedAverage(values, welded):
    count = np.bincount(welded)
    return np.column_stack([np.bincount(welded, weights=axis) / count for axis in values.T])[welded]


def FitSleeve(points, fitted, weights, region, names, donor, bind, side):
    sign = 1 if side == "Left" else -1
    chain = [side + name for name in ("Arm", "ForeArm", "Hand")]
    donorAxis = np.array([donor[name] for name in chain])
    bindAxis = np.array([bind[name] for name in chain])
    donorChainX = sign * donorAxis[:, 0]
    across = sign * points[:, 0]
    sleeve = (region == CLOTH) & (across > .245) & (points[:, 2] > 1.25)
    blend = Smooth(.245, .34, across[sleeve])
    correction = np.column_stack([
        np.interp(across[sleeve], donorChainX, delta)
        for delta in (bindAxis - donorAxis).T
    ])
    fitted[sleeve] = fitted[sleeve] * (1 - blend[:, None]) + (points[sleeve] + correction) * blend[:, None]

    # Measure the uneven cloth edge around the wrist.  Turn the existing
    # densely modelled edge outwards instead of wrapping it in a floating tube.
    wrist = bindAxis[-1]
    axis = Unit(wrist - bindAxis[-2])
    radialY = Unit(np.cross((0, 0, 1), axis)) * sign
    radialZ = Unit(np.cross(axis * sign, radialY))
    toWrist = fitted - wrist
    along = toWrist @ axis
    offsets = toWrist - along[:, None] * axis
    theta = np.arctan2(offsets @ radialZ, offsets @ radialY)
    hem = sleeve & (along > -.058)
    angles = np.arange(32) * np.pi / 16 - np.pi
    rim = np.array([
        np.quantile(along[hem & (np.cos(theta - angle) > .94)], .94)
        for angle in angles
    ])
    rim = (.25 * np.roll(rim, 1) + .50 * rim + .25 * np.roll(rim, -1))
    measured = np.interp(theta, np.append(angles, np.pi), np.append(rim, rim[0]))
    depth = measured - along
    lip = np.exp(-((depth - .006) / .0066) ** 2)
    turn = np.exp(-((depth - .0155) / .010) ** 2)
    amount = (lip * .0042 + turn * .0031) * (1 + .21 * np.sin(3 * theta + sign))
    fitted[hem] += Unit(offsets[hem]) * amount[hem, None]
    fitted[hem] += axis * (lip[hem] * .0021)[:, None]

    forearm, hand = [names.index(name) for name in chain[-2:]]
    edge = sleeve & (along > -.095)
    handShare = .31 * Smooth(-.065, .024, along[edge])
    weights[edge] = 0
    weights[edge, forearm], weights[edge, hand] = 1 - handShare, handShare

    return {
        "wrist": wrist.tolist(), "axis": axis.tolist(),
        "radialY": radialY.tolist(), "radialZ": radialZ.tolist(),
        "angles": angles.tolist(), "rim": rim.tolist(),
    }


def FitWrist(points, weights, region, names, sleeves):
    for side, skin in (("Left", LEFT_HAND), ("Right", RIGHT_HAND)):
        picked = region == skin
        seam = sleeves[side]
        axis, wrist = np.asarray(seam["axis"]), np.asarray(seam["wrist"])
        along = (points - wrist) @ axis
        # Keep the game's finger alignment and palm profile. Only extend the
        # concealed forearm stub and align its weights with the sleeve.
        reach = 1 - Smooth(-.025, .004, along[picked])
        points[picked] -= (reach * .012)[:, None] * axis
        blendMask = picked & (along < -.010)
        mixed = Smooth(-.034, -.010, along[blendMask])
        forearm = names.index(side + "ForeArm")
        weights[blendMask] *= mixed[:, None]
        weights[blendMask, forearm] += 1 - mixed


def PlaceUV(uv, rectangle):
    x, y, width, height = rectangle
    uv = uv.copy()
    uv[..., 0] = (x + width * uv[..., 0]) / 4096
    uv[..., 1] = 1 - (y + height * (1 - uv[..., 1])) / 4096
    return uv


def ExtractPart(points, normals, triangles, uv, weights, region, mask, rectangle):
    face = mask[triangles].all(axis=1)
    used, indices = np.unique(triangles[face], return_inverse=True)
    return points[used], normals[used], indices.reshape(-1, 3), PlaceUV(uv[face], rectangle), weights[used], region[used]


def RefineFace(points, triangles, uv, weights, normals, region):
    # Split both sides of each welded edge covered by the feature patches. This
    # makes the creases editable without opening cracks along the UV islands.
    x, y, z = points[triangles].mean(1).T
    mask = (region[triangles[:, 0]] == FACE) & (y < -.033) & (abs(x) < .056)
    features = ((z > 1.642) & (z < 1.670)) | ((z > 1.571) & (z < 1.631) & (abs(x) < .038))
    wanted = triangles[mask & features]
    welded, _ = PartLabels(points, triangles)

    def Edge(a, b):
        return (a, b) if a < b else (b, a)
    split = {Edge(*welded[pair]) for tri in wanted for pair in (tri[[0, 1]], tri[[1, 2]], tri[[2, 0]])}
    edgeIndex, newTriangles, newUV = {}, [], []
    arrays = (points, weights, normals, region)
    newVertices = [list(array) for array in arrays]
    for tri, corners in zip(triangles, uv):
        hit = [Edge(welded[tri[k]], welded[tri[(k + 1) % 3]]) in split for k in range(3)]
        count = sum(hit)
        if not count:
            newTriangles.append(tri)
            newUV.append(corners)
            continue
        if count < 3:
            first = hit.index(True) if count == 1 else (hit.index(False) + 1) % 3
            tri = np.roll(tri, -first)
            corners = np.roll(corners, -first, axis=0)
            hit = hit[first:] + hit[:first]
        ids = list(tri)
        values = list(corners)
        for k in range(3):
            a, b = tri[k], tri[(k + 1) % 3]
            idx = -1
            if hit[k]:
                edge = Edge(a, b)
                if edge not in edgeIndex:
                    idx = len(newVertices[0])
                    edgeIndex[edge] = idx
                    for j, array in enumerate(arrays):
                        midpoint = (array[a] + array[b]) * .5 if j != 3 else array[a]
                        newVertices[j].append(midpoint)
                else:
                    idx = edgeIndex[edge]
            ids.append(idx)
            values.append((corners[k] + corners[(k + 1) % 3]) * .5)
        faces = {
            1: ((0, 3, 2), (3, 1, 2)),
            2: ((0, 3, 2), (3, 1, 4), (3, 4, 2)),
            3: ((0, 3, 5), (3, 1, 4), (5, 4, 2), (3, 4, 5)),
        }[count]
        for face in faces:
            newTriangles.append([ids[i] for i in face])
            newUV.append([values[i] for i in face])

    points, weights, normals, region = [np.asarray(layer) for layer in newVertices]
    triangles = np.asarray(newTriangles, dtype="i4")
    old = points.copy()
    x, y, z = points.T
    front = (1 - Smooth(-.035, .005, y)) * (region == FACE)
    displacement = np.zeros(len(points))
    for center in EYES:
        lower, upper, ends = Eyelid(x, center)
        crease = np.exp(-((z - upper - .0025) / .0019) ** 2) * ends
        upperRim = np.exp(-((z - upper + .00055) / .0019) ** 2) * ends
        lowerRim = np.exp(-((z - lower + .0005) / .0018) ** 2) * ends
        globe = Oval(x, z, center, 1.6569, .012, .0040)
        duct = Oval(x, z, center - np.sign(center) * .019, 1.6551, .0037, .0023)
        displacement += .00070 * crease - .00085 * upperRim - .00065 * lowerRim - .00053 * globe + .00065 * duct
    for center in NOSTRILS:
        radius = NoseRadius(x, z, center)
        cavity = 1 - Smooth(.30, 1.12, radius)
        wing = Oval(x, z, center + np.sign(center) * .0068, 1.6207, .0051, .0042)
        rim = np.exp(-((radius - 1.08) / .23) ** 2)
        displacement += .00185 * cavity - .00058 * rim - .00072 * wing
    seam = LipSeam(x)
    ends = 1 - Smooth(.021, .034, abs(x))
    lipUpper = np.exp(-((z - seam - .0045) / .0037) ** 2)
    lipLower = np.exp(-((z - seam + .0047) / .0040) ** 2)
    closure = np.exp(-((z - seam) / .00135) ** 2)
    displacement += ends * (.00083 * closure - .00105 * lipUpper - .00130 * lipLower)
    y += front * displacement
    welded, _ = PartLabels(old, triangles)
    points = WeldedAverage(points, welded)
    normals = UpdateNormals(old, points, triangles, Unit(normals), welded)
    return points, normals, triangles, np.asarray(newUV, dtype="f4"), weights, region


def Assemble(online, dirty, names, donor, bind, job):
    points, normals, triangles, uv, weights = Geometry(dirty, names)
    welded, region = PartLabels(points, triangles)
    fitted, sleeves = Sculpt(points, weights, region, names, donor, bind)
    fitted = WeldedAverage(fitted, welded)
    weights = WeldedAverage(weights, welded)
    normals = UpdateNormals(points, fitted, triangles, normals, welded)
    fitted, normals, triangles, uv, weights, region = RefineFace(fitted, triangles, uv, weights, normals, region)
    rectangles = {
        "body": (0, 0, 3200, 4096), "left": (3208, 8, 880, 1444), "right": (3208, 1468, 880, 1444),
        "eye0": (3208, 2932, 424, 242), "eye1": (3652, 2932, 424, 242),
        "face": (3208, 3200, 880, 888)
    }
    parts = [ExtractPart(
        fitted, normals, triangles, uv, weights, region,
        (region != LEFT_HAND) & (region != RIGHT_HAND), rectangles["body"],
    )]

    points, normals, triangles, uv, weights = Geometry(online, names)
    before = points.copy()
    welded, region = PartLabels(points, triangles)
    FitWrist(points, weights, region, names, sleeves)
    points = WeldedAverage(points, welded)
    weights = WeldedAverage(weights, welded)
    normals = UpdateNormals(before, points, triangles, normals, welded)
    for label, skin in (("left", LEFT_HAND), ("right", RIGHT_HAND)):
        parts.append(ExtractPart(points, normals, triangles, uv, weights, region, region == skin, rectangles[label]))
    for i in range(1, len(parts)):
        parts[i][2][:] += sum(len(part[0]) for part in parts[:i])
    merged = [np.concatenate(group, axis=0) for group in zip(*parts)]
    fittedFeatures = AddClosedLips(AddEyes(merged, names), names)
    merged = list(FitDepth(fittedFeatures, merged, job["headDepth"], job["guideRelief"], Path(job["scratch"]) / "Data_LuoScanFit.json"))
    vertices, _, triangles, originalUV, _, region = merged
    centers = vertices[triangles].mean(1)
    x, y, z = centers.T
    facial = (region[triangles[:,0]] == FACE) & (abs(x) < .064) & (y < -.023) & (z > 1.562) & (z < 1.689)
    facial |= np.isin(region[triangles[:,0]], [EYE, LID, LIP])
    coords = vertices[triangles[facial]][:,:,[0,2]].copy()
    coords -= [-.077, 1.551]
    coords /= [.154, .151]
    merged[3] = originalUV.copy()
    merged[3][facial] = PlaceUV(coords, rectangles["face"])
    for i,cx in enumerate(EYES):
        ocular = (region[triangles[:,0]] == EYE) & (abs(x-cx) < .026)
        globeUV = vertices[triangles[ocular]][:,:,[0,2]].copy()
        globeUV -= [cx-.025, 1.64575]
        globeUV /= [.050, .022]
        merged[3][ocular] = PlaceUV(globeUV, rectangles["eye"+str(i)])
    return merged, {"wrists": sleeves, "atlas": rectangles}, originalUV, facial


def Sculpt(points, weights, region, names, donor, bind):
    delta = {name: np.array(bind[name]) - donor[name] for name in names}
    # The source rigs place the centre of the chest differently. Anchor the
    # cloth to the shoulder and hip level, leaving the seam lengths in the sculpt.
    for name in ("Spine", "Spine1", "Spine2"):
        delta[name] = np.array((0, .009, .010))
    fitted = points + weights @ np.array([delta[name] for name in names])
    face = region == FACE
    cap = region == CAP
    rigid = Smooth(1.51, 1.59, points[face, 2])[:, None]
    fitted[face] = fitted[face] * (1 - rigid) + (points[face] + delta["Head"]) * rigid
    fitted[cap] = points[cap] + delta["Head"]
    fitted[cap, 0] *= 1 - .038 * Smooth(1.65, 1.775, points[cap, 2])
    fitted[cap, 2] += (points[:, 2].max() - fitted[cap, 2].max()) * Smooth(1.67, 1.785, points[cap, 2])
    capWeights = names.index("Head")
    weights[cap] = 0
    weights[cap, capWeights] = 1

    x, y, z = fitted.T
    front = 1 - Smooth(-.064, -.025, y)
    cheek = np.exp(-((np.abs(x) - .048) / .020) ** 2 - ((z - 1.628) / .017) ** 2)
    bridge = np.exp(-(x / .013) ** 2 - ((z - 1.649) / .027) ** 2)
    lowerLid = np.exp(-((np.abs(x) - .031) / .019) ** 4 - ((z - 1.652) / .0035) ** 2)
    brow = np.exp(-((np.abs(x) - .038) / .026) ** 2 - ((z - 1.673) / .006) ** 2)
    y -= face * front * (.0010 * cheek + .0012 * bridge + .0020 * lowerLid + .0009 * brow)
    z += face * front * lowerLid * .00065
    seams = {side: FitSleeve(points, fitted, weights, region, names, donor, bind, side) for side in ("Left", "Right")}
    fitted[:, 2] -= min(0, fitted[:, 2].min())
    return fitted, seams


def UpdateNormals(before, after, triangles, normals, welded):
    def SurfaceNormals(points):
        p, q, r = points[triangles].transpose(1, 0, 2)
        vectors = np.cross(q - p, r - p)
        result = np.zeros_like(points)
        for corner in triangles.T:
            np.add.at(result, corner, vectors)
        return Unit(WeldedAverage(result, welded))

    # Use the change in welded surface normals to keep authored hard shading
    # and make the roll read continuously across the atlas seams.
    return Unit(normals + SurfaceNormals(after) - SurfaceNormals(before))


def Prepare(job):
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    onlineMesh, armature, baseObjects, bind = ImportSkin(Path(job["bind"]))
    donorMesh, _, donorObjects, donor = ImportSkin(Path(job["normalized"]))
    names = list(bind)
    geometry, tuning, originalUV, facialChart = Assemble(onlineMesh, donorMesh, names, donor, bind, job)
    fitted, finalNormals, triangles, uv, weights, region = geometry
    order = np.argsort(-weights, axis=1, kind="stable")[:, :4]
    normalized = np.take_along_axis(weights, order, axis=1)
    normalized /= normalized.sum(axis=1, keepdims=True)
    scratch = Path(job["scratch"])
    np.savez(
        scratch / "Data_LuoSurface.npz", points=fitted.astype("f4"),
        normals=finalNormals.astype("f4"), triangles=triangles, uv=uv,
        region=region, joints=order, weights=normalized.astype("f4"),
        sourceUV=originalUV.astype("f4"), facialChart=facialChart,
        names=np.array(names),
    )
    (scratch / "Data_LuoCuffs.json").write_text(json.dumps(tuning, indent=2), encoding="utf-8")
    print("Luo mesh", len(fitted), "vertices", len(triangles), "triangles, regions", np.bincount(region).tolist())

    for obj in donorObjects | (baseObjects - {armature}):
        # Detach the retained armature without inheriting the donor basis.
        if obj is armature.parent:
            matrix = armature.matrix_world.copy()
            armature.parent = None
            armature.matrix_world = matrix
        bpy.data.objects.remove(obj, do_unlink=True)
    armature.name = "Rig_SquadLeaderLuo"
    data = bpy.data.meshes.new("Mesh_SquadLeaderLuoBattleworn")
    data.from_pydata(fitted.tolist(), [], triangles.tolist())
    mesh = bpy.data.objects.new("SquadLeaderLuo", data)
    bpy.context.collection.objects.link(mesh)
    uvLayer = data.uv_layers.new(name="Atlas")
    uvLayer.data.foreach_set("uv", uv.astype("f4").ravel())
    for polygon in data.polygons:
        polygon.use_smooth = True
    data.normals_split_custom_set_from_vertices(finalNormals.tolist())
    modifier = mesh.modifiers.new("Squad Leader Luo skin", "ARMATURE")
    modifier.object = armature
    for joint, name in enumerate(names):
        group = mesh.vertex_groups.new(name=name)
        for row, column in np.argwhere((order == joint) & (normalized > 1e-6)):
            group.add([int(row)], float(normalized[row, column]), "REPLACE")
    mesh["Source"] = "Historical battleworn V4 donor fitted to the shipped bind pose"
    mesh["Cuffs"] = "Sculpted cloth roll and extended inner forearm"
    bpy.context.view_layer.objects.active = mesh
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1.0
    if job.get("blend"):
        bpy.ops.wm.save_as_mainfile(filepath=job["blend"])


def ApplyMaps(job):
    scratch = Path(job["scratch"])
    mesh = bpy.data.objects["SquadLeaderLuo"]
    material = bpy.data.materials.new("M_SquadLeaderLuo")
    material.use_nodes = True
    tree = material.node_tree
    shaders = tree.nodes.get("Principled BSDF")
    shaders.inputs["Metallic"].default_value = 0.0
    for label, colorspace in (("BaseColor", "sRGB"), ("Roughness", "Non-Color"), ("Normal", "Non-Color")):
        node = tree.nodes.new("ShaderNodeTexImage")
        node.label = label
        node.image = bpy.data.images.load(str(scratch / ("Texture_Luo" + label + ".png")), check_existing=False)
        node.image.pack()
        node.image.colorspace_settings.name = colorspace
        node.location = (-670, {"BaseColor": 360, "Roughness": 40, "Normal": -270}[label])
        if label == "Normal":
            normal = tree.nodes.new("ShaderNodeNormalMap")
            normal.location = (-300, -260)
            tree.links.new(node.outputs["Color"], normal.inputs["Color"])
            tree.links.new(normal.outputs["Normal"], shaders.inputs["Normal"])
        elif label == "Roughness":
            channels = tree.nodes.new("ShaderNodeSeparateColor")
            channels.location = (-335, -58)
            tree.links.new(node.outputs["Color"], channels.inputs["Color"])
            tree.links.new(channels.outputs["Green"], shaders.inputs["Roughness"])
        else:
            tree.links.new(node.outputs["Color"], shaders.inputs["Base Color"])
    tree.nodes.active = next(node for node in tree.nodes if node.label == "BaseColor")
    mesh.data.materials.clear()
    mesh.data.materials.append(material)
    bpy.data.orphans_purge(do_recursive=True)
    bpy.context.scene.view_settings.view_transform = "AgX"
    bpy.context.scene.display.shading.color_type = "MATERIAL"
    for area in bpy.context.screen.areas if bpy.context.screen else []:
        if area.type == "VIEW_3D":
            space = area.spaces.active
            space.shading.type = "SOLID"
            space.shading.color_type = "TEXTURE"
            space.shading.light = "STUDIO"
            space.shading.show_cavity = False
            space.overlay.show_overlays = False
            space.region_3d.view_distance = 2.8
            space.region_3d.view_location = (0, 0, .92)
    bpy.ops.wm.save_as_mainfile(filepath=job["blend"], compress=True)


if __name__ == "__main__":
    args = sys.argv[sys.argv.index("--") + 1:]
    job = json.loads(Path(args[0]).read_text(encoding="utf-8-sig"))
    if args[1:] == ["--maps"]:
        bpy.ops.wm.open_mainfile(filepath=job["blend"])
        ApplyMaps(job)
    else:
        Prepare(job)
