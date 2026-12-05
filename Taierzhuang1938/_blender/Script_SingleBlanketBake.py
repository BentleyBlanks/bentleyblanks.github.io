"""Rebuild the approved five-patch single blanket (1.4 cm shell) in Blender 5.1, without simulation.

GUI authoring uses scripts/Script_BlenderMcp.mjs. Headless reproduction:
blender --background --python Script_SingleBlanketBake.py -- --output-dir <dir>
Textures are loaded from the committed 1024-square PBR set. To regenerate them,
run _import/Script_SingleBlanketTextureBake.py with ordinary Python first.
"""
import argparse
import hashlib
import json
import math
import random
import struct
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector
from mathutils.kdtree import KDTree

projectDir = Path(globals()["SingleBlanketProject"]) if "SingleBlanketProject" in globals() else Path(__file__).resolve().parents[1]
sourceDir = Path("C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/SingleBlanket")
boneRowCount, boneColumnCount = 18, 12
xColumns = tuple(0.70-1.40*c/(boneColumnCount-1) for c in range(boneColumnCount))
yRows = tuple(-0.95+1.90*r/(boneRowCount-1) for r in range(boneRowCount))
ySpacing = 1.90/(boneRowCount-1)
clipNames = ("Blanket_Flat", "Blanket_DragPose", "Blanket_Released", "Blanket_Crumpled", "Blanket_Unfold")
cornerNames = {(0, 0): "Blanket_CornerHeadL", (0, boneColumnCount-1): "Blanket_CornerHeadR",
               (boneRowCount-1, 0): "Blanket_CornerTailL", (boneRowCount-1, boneColumnCount-1): "Blanket_CornerTailR"}
widthSegments, lengthSegments = 50, 60


def BoneName(row, column):
    return cornerNames.get((row, column), f"Blanket_Grid_r{row}_c{column}")


def Dump(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def BilinearWeights(point):
    x = min(0.70, max(-0.70, point.x))
    y = min(0.95, max(-0.95, point.y))
    column = next((c for c in range(boneColumnCount-1) if x >= xColumns[c+1]), boneColumnCount-2)
    row = min(boneRowCount-2, max(0, int(math.floor((y+0.95)/ySpacing + 1e-10))))
    u = min(1.0, max(0.0, (xColumns[column]-x)/(xColumns[column]-xColumns[column+1])))
    v = min(1.0, max(0.0, (y-yRows[row])/ySpacing))
    return [(BoneName(row, column), (1-u)*(1-v)),
            (BoneName(row, column+1), u*(1-v)),
            (BoneName(row+1, column), (1-u)*v),
            (BoneName(row+1, column+1), u*v)]


# 2026-10-23 (user: the dragged sheet's thickness was wrong; read as a hide): a closed 1.4 cm shell instead
# of a zero-thickness sheet. Top and bottom copies of the 50x60 grid sit +/- half the thickness about the
# bone plane Z=0 (bones, weights and sockets are unchanged: each vertex keeps the bilinear weights of its
# X/Y position, so the bone surface frames carry the offset along the cloth normal), and a two-strip
# rounded hem joins them through a ring that bulges outward at Z=0.
thicknessM, hemBulgeM = 0.014, 0.004


def BoundaryLoop():
    """Grid (i, j) of the boundary, counter-clockwise seen from +Z, with the in-plane outward direction."""
    loop = [(i, 0) for i in range(widthSegments)]
    loop += [(widthSegments, j) for j in range(lengthSegments)]
    loop += [(i, lengthSegments) for i in range(widthSegments, 0, -1)]
    loop += [(0, j) for j in range(lengthSegments, 0, -1)]
    def Outward(i, j):
        x = -1 if i == 0 else 1 if i == widthSegments else 0
        y = -1 if j == 0 else 1 if j == lengthSegments else 0
        return Vector((x, y, 0)).normalized()
    return [(i, j, Outward(i, j)) for i, j in loop]


def CreateMesh():
    rng = random.Random(19380317)
    # Paired inward offsets keep the geometric centre exactly at the origin.
    edgeX = [rng.uniform(0, 0.015) for _ in range(11)]
    edgeY = [rng.uniform(0, 0.015) for _ in range(8)]
    def EdgeOffset(index, segments, controls):
        phase = min(index, segments-index)*2/segments*(len(controls)-1)
        lower = min(len(controls)-2, int(phase))
        amount = phase-lower
        amount = amount*amount*(3-2*amount)
        return controls[lower]*(1-amount)+controls[lower+1]*amount

    stride = widthSegments+1
    gridCount = stride*(lengthSegments+1)
    plane = []
    for j in range(lengthSegments+1):
        for i in range(widthSegments+1):
            x, y = -0.70 + 1.40*i/widthSegments, -0.95 + 1.90*j/lengthSegments
            if i in (0, widthSegments):
                x += (1 if i == 0 else -1)*EdgeOffset(j, lengthSegments, edgeX)
            if j in (0, lengthSegments):
                y += (1 if j == 0 else -1)*EdgeOffset(i, widthSegments, edgeY)
            plane.append((x, y))
    half = thicknessM/2
    vertices = [(x, y, half) for x, y in plane] + [(x, y, -half) for x, y in plane]
    boundary = BoundaryLoop()
    ringStart = len(vertices)
    for i, j, outward in boundary:
        x, y = plane[j*stride+i]
        vertices.append((x+outward.x*hemBulgeM, y+outward.y*hemBulgeM, 0.0))
    faces = []
    for j in range(lengthSegments):
        for i in range(widthSegments):
            k = j*stride+i
            faces.append((k, k+1, k+stride+1, k+stride))
    for j in range(lengthSegments):
        for i in range(widthSegments):
            k = gridCount+j*stride+i
            faces.append((k, k+stride, k+stride+1, k+1))
    for n, (i, j, _) in enumerate(boundary):
        a, b = j*stride+i, boundary[(n+1) % len(boundary)][1]*stride+boundary[(n+1) % len(boundary)][0]
        ma, mb = ringStart+n, ringStart+(n+1) % len(boundary)
        faces.append((a, ma, mb, b))
        faces.append((ma, gridCount+a, gridCount+b, mb))
    meshData = bpy.data.meshes.new("Blanket_Geometry")
    meshData.from_pydata(vertices, [], faces)
    meshData.update()
    mesh = bpy.data.objects.new("Blanket_Mesh", meshData)
    bpy.context.collection.objects.link(mesh)
    uv = meshData.uv_layers.new(name="UVMap")
    ringGrid = {ringStart+n: j*stride+i for n, (i, j, _) in enumerate(boundary)}
    for polygon in meshData.polygons:
        polygon.use_smooth = True
        for loopIndex in polygon.loop_indices:
            vertexIndex = meshData.loops[loopIndex].vertex_index
            # Bottom copies and the hem ring share the top vertex's UV (no seams; the hem is the edge colour).
            gridIndex = ringGrid.get(vertexIndex, vertexIndex % gridCount)
            i, j = gridIndex % stride, gridIndex // stride
            # Head-up top views show +X (L) on image left.
            uv.data[loopIndex].uv = (1-i/widthSegments, 1-j/lengthSegments)
    mesh.shape_key_add(name="Basis")
    mesh.shape_key_add(name="Crumpled")
    mesh["Layers"] = {"gridCount": gridCount, "ringStart": ringStart}
    return mesh


def CreateRig(mesh):
    armature = bpy.data.armatures.new("Blanket_Armature")
    rig = bpy.data.objects.new("Blanket_Rig", armature)
    bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.context.view_layer.update()
    bpy.ops.object.mode_set(mode="EDIT")
    root = armature.edit_bones.new("Blanket_Root")
    root.head, root.tail, root.roll = (0, 0, 0), (0, 0, 0.10), 0
    root.use_deform = False
    for row, y in enumerate(yRows):
        for column, x in enumerate(xColumns):
            bone = armature.edit_bones.new(BoneName(row, column))
            bone.head, bone.tail, bone.roll = (x, y, 0), (x, y, 0.05), 0
            bone.parent, bone.use_connect, bone.use_deform = root, False, True
    bpy.ops.object.mode_set(mode="OBJECT")
    rig.show_in_front = True
    armature.display_type = "STICK"
    mesh.parent = rig
    modifier = mesh.modifiers.new("Armature", "ARMATURE")
    modifier.object = rig
    groups = {BoneName(r, c): mesh.vertex_groups.new(name=BoneName(r, c))
              for r in range(boneRowCount) for c in range(boneColumnCount)}
    for vertex in mesh.data.vertices:
        for name, weight in BilinearWeights(vertex.co):
            if weight > 1e-12:
                groups[name].add([vertex.index], weight, "REPLACE")
    return rig


def CreateSockets(rig):
    specs = [("Socket_GripHeadL", "Blanket_CornerHeadL", (0.70, -0.95, 0)),
             ("Socket_GripHeadR", "Blanket_CornerHeadR", (-0.70, -0.95, 0)),
             ("Socket_BodyHead", "Blanket_Root", (0, -0.70, 0)),
             ("Socket_BodyPelvis", "Blanket_Root", (0, 0.05, 0))]
    sockets = []
    for name, parentName, position in specs:
        socket = bpy.data.objects.new(name, None)
        bpy.context.collection.objects.link(socket)
        socket.empty_display_type, socket.empty_display_size = "ARROWS", 0.07
        socket.parent, socket.parent_type, socket.parent_bone = rig, "BONE", parentName
        # Blender's bone-parent anchor is the tail. Invert the entire rest
        # anchor so that both the world position AND local Z-up are correct.
        bone = rig.data.bones[parentName]
        anchor = bone.matrix_local @ Matrix.Translation((0, bone.length, 0))
        socket.matrix_parent_inverse = anchor.inverted()
        socket.matrix_basis = Matrix.Translation(position)
        sockets.append(socket)
    bpy.context.view_layer.update()
    return sockets


# 2026-10-23 cloth shading (user: renders like a hide): opaque (closed shell, no alpha cut-outs), soft
# cotton sheen, low specular, and a tiling crease + plain-weave detail normal instead of the near-flat
# atlas normal. The detail map repeats every 0.25 m via a Mapping node -> KHR_texture_transform.
sheenTint, sheenRoughness, specularLevel = (0.32, 0.30, 0.28), 0.65, 0.30
detailTileM, detailNormalStrength = 0.25, 1.0


def CreateMaterial():
    material = bpy.data.materials.new("Mat_SingleBlanket")
    material.use_nodes = True
    material.use_backface_culling = False
    tree = material.node_tree
    bsdf = tree.nodes.get("Principled BSDF")
    bsdf.inputs["Metallic"].default_value = 0
    bsdf.inputs["Roughness"].default_value = 0.92
    bsdf.inputs["Specular IOR Level"].default_value = specularLevel
    # glTF encodes sheen strength in its colour factor, rather than a separate
    # weight. Keep Blender and the exported MeshPhysicalMaterial consistent.
    bsdf.inputs["Sheen Weight"].default_value = 1.0
    bsdf.inputs["Sheen Tint"].default_value = (*sheenTint, 1.0)
    bsdf.inputs["Sheen Roughness"].default_value = sheenRoughness
    for channel in ("Base", "DetailNormal", "Orm"):
        imagePath = projectDir / f"Texture/Texture_SingleBlanket{channel}.webp"
        if not imagePath.exists():
            raise FileNotFoundError(imagePath)
        image = bpy.data.images.load(str(imagePath), check_existing=True)
        image.colorspace_settings.name = "sRGB" if channel == "Base" else "Non-Color"
        image.pack()
        node = tree.nodes.new("ShaderNodeTexImage")
        node.name, node.image, node.extension = f"Texture_SingleBlanket{channel}", image, "EXTEND"
        if channel == "Base":
            tree.links.new(node.outputs["Color"], bsdf.inputs["Base Color"])
        elif channel == "DetailNormal":
            node.extension = "REPEAT"
            coordinates = tree.nodes.new("ShaderNodeTexCoord")
            mapping = tree.nodes.new("ShaderNodeMapping")
            mapping.vector_type = "POINT"
            mapping.inputs["Scale"].default_value = (1.40/detailTileM, 1.90/detailTileM, 1.0)
            tree.links.new(coordinates.outputs["UV"], mapping.inputs["Vector"])
            tree.links.new(mapping.outputs["Vector"], node.inputs["Vector"])
            normal = tree.nodes.new("ShaderNodeNormalMap")
            normal.inputs["Strength"].default_value = detailNormalStrength
            tree.links.new(node.outputs["Color"], normal.inputs["Color"])
            tree.links.new(normal.outputs["Normal"], bsdf.inputs["Normal"])
        else:
            split = tree.nodes.new("ShaderNodeSeparateColor")
            tree.links.new(node.outputs["Color"], split.inputs["Color"])
            tree.links.new(split.outputs["Green"], bsdf.inputs["Roughness"])
            tree.links.new(split.outputs["Blue"], bsdf.inputs["Metallic"])
            group = bpy.data.node_groups.get("glTF Material Output")
            if group is None:
                group = bpy.data.node_groups.new("glTF Material Output", "ShaderNodeTree")
                group.interface.new_socket(name="Occlusion", in_out="INPUT", socket_type="NodeSocketFloat")
            output = tree.nodes.new("ShaderNodeGroup")
            output.node_tree = group
            tree.links.new(split.outputs["Red"], output.inputs["Occlusion"])
    return material


def RestTargets():
    return {BoneName(r, c): Vector((x, y, 0)) for r, y in enumerate(yRows) for c, x in enumerate(xColumns)}


def SmoothProfile(amount, values):
    phase = min(1.0, max(0.0, amount))*(len(values)-1)
    lower = min(len(values)-2, int(phase))
    fraction = phase-lower
    fraction = fraction*fraction*(3-2*fraction)
    return values[lower]*(1-fraction)+values[lower+1]*fraction


def DrapeAngle(x):
    side = min(1.0, max(0.0, (abs(x)-0.25)/0.45))
    return math.copysign(min(math.radians(70), math.atan(0.217/0.29*math.tan(side*math.pi/2))), x)


def CreatePoses(mesh):
    rest = RestTargets()
    poses = {name: {n: v.copy() for n, v in rest.items()} for name in clipNames[:4]}
    def FoldProfile(centers, halfWidth, length):
        # Integrate a fabric tangent through loose rounded hairpin folds. The
        # positive rises keep successive panels in separate overlapping layers.
        samples, x, z = [], 0.0, 0.0
        count = 2049
        for index in range(count):
            coordinate = -1+2*index/(count-1)
            angle = 0.0
            for fold, center in enumerate(centers):
                t = min(1.0, max(0.0, (coordinate-center+halfWidth)/(2*halfWidth)))
                angle += (1 if fold % 2 == 0 else -1)*math.pi*t*t*(3-2*t)
            if index:
                x += math.cos(angle)*length/(count-1)
                z += math.sin(angle)*length/(count-1)
            samples.append((x, z))
        middle = (min(p[0] for p in samples)+max(p[0] for p in samples))/2
        def At(coordinate):
            phase = min(count-1, max(0.0, (coordinate+1)*(count-1)/2))
            lower = min(count-2, int(phase))
            amount = phase-lower
            a, b = samples[lower], samples[lower+1]
            return (a[0]*(1-amount)+b[0]*amount-middle, a[1]*(1-amount)+b[1]*amount)
        return At

    widthProfile = FoldProfile((-0.30, 0.38), 0.14, 1.40)
    lengthProfile = FoldProfile((-0.52, -0.01, 0.55), 0.085, 1.90)
    def FoldedSurface(u, v):
        du = u+0.09*math.sin(2.1*v+0.5*u)*(1-u*u)
        dv = v+0.08*math.sin(2.7*u-0.7*v)*(1-v*v)
        x, widthRise = widthProfile(du)
        y, lengthRise = lengthProfile(dv)
        twist = 0.65*math.sin(2.2*u)+0.65*v+0.22*math.sin(1.7*math.pi*v)
        return Vector((x*math.cos(twist)-y*math.sin(twist)+0.016*math.sin(3*v+u),
                       x*math.sin(twist)+y*math.cos(twist)+0.012*math.sin(4*u-v),
                       2.5*widthRise+0.45*lengthRise+0.035*math.sin(5*u+1.4*v)+
                       0.026*math.sin(4*v-u)-0.055*math.exp(-((u-0.92)/0.22)**2-((v+0.55)/0.45)**2)))
    for r in range(boneRowCount):
        for c in range(boneColumnCount):
            name = BoneName(r, c)
            longitudinal, lateral = r/(boneRowCount-1), xColumns[c]/0.70
            side = abs(lateral)**2
            flat = poses["Blanket_Flat"][name]
            flat.z = 0.010+0.006*math.sin(longitudinal*8.5+lateral*3)*math.cos(longitudinal*2.7-lateral)
            drag = poses["Blanket_DragPose"][name]
            centreHeight = SmoothProfile(longitudinal, (0.36, 0.15, 0.070, 0.025, 0, 0))
            edgeHeight = SmoothProfile(longitudinal, (0.70, 0.23, 0.080, 0.080, 0, 0))
            drag.z = centreHeight*(1-side)+edgeHeight*side
            headGather = max(0.0, 1-longitudinal/0.30)**2
            drag.x -= 0.15*lateral*headGather
            drag.y -= (0.12+0.08*side)*headGather
            drag.y += 0.03*side*max(0.0, (longitudinal-0.85)/0.15)**2
            released = poses["Blanket_Released"][name]
            released.x += 0.018*math.sin(longitudinal*9.5+lateral*2.2)
            released.y += 0.025*math.cos(longitudinal*8+lateral*2.5)
            released.z = 0.030*abs(math.sin(longitudinal*10+lateral*2.5))
            if r == 0 and c in (0, boneColumnCount-1):
                released.z = 0
            poses["Blanket_Crumpled"][name] = FoldedSurface(rest[name].x/0.7, rest[name].y/0.95)
    # Crumpled mid-surface on the 51x61 grid (the old single sheet), then each layer is offset along it.
    layers = mesh["Layers"]
    gridCount, ringStart = layers["gridCount"], layers["ringStart"]
    stride = widthSegments+1
    def Desired(co):
        u, v = co.x/0.7, co.y/0.95
        point = FoldedSurface(u, v)
        point.z += 0.0025*math.sin(9*u+2*v)*math.sin(11*v-1.3*u)
        return point
    gridPoints = [Desired(mesh.data.vertices[k].co) for k in range(gridCount)]
    low = Vector(tuple(min(v[k] for v in gridPoints) for k in range(3)))
    high = Vector(tuple(max(v[k] for v in gridPoints) for k in range(3)))
    scale = Vector((0.45/(high.x-low.x), 0.45/(high.y-low.y), 0.25/(high.z-low.z)))
    offset = Vector((-(high.x+low.x)*0.5*scale.x, -(high.y+low.y)*0.5*scale.y, -low.z*scale.z))
    surface = [Vector(tuple(p[k]*scale[k]+offset[k] for k in range(3))) for p in gridPoints]
    def GridAt(i, j):
        return surface[min(lengthSegments, max(0, j))*stride+min(widthSegments, max(0, i))]
    normals, outwards = [], {}
    for j in range(lengthSegments+1):
        for i in range(widthSegments+1):
            du = GridAt(i+1, j)-GridAt(i-1, j)
            dv = GridAt(i, j+1)-GridAt(i, j-1)
            normals.append(du.cross(dv).normalized())
    for n, (i, j, outward) in enumerate(BoundaryLoop()):
        k = j*stride+i
        tangent = (GridAt(i+int(outward.x > 0.1)-int(outward.x < -0.1), j)-GridAt(i, j))*abs(outward.x) +                   (GridAt(i, j+int(outward.y > 0.1)-int(outward.y < -0.1))-GridAt(i, j))*abs(outward.y)
        tangent -= normals[k]*tangent.dot(normals[k])
        outwards[ringStart+n] = (k, tangent.normalized() if tangent.length > 1e-9 else Vector((0, 0, 0)))
    for name, value in poses["Blanket_Crumpled"].items():
        poses["Blanket_Crumpled"][name] = Vector(tuple(value[k]*scale[k]+offset[k] for k in range(3)))
    key = mesh.data.shape_keys.key_blocks["Crumpled"]
    half = thicknessM/2
    for vertex in mesh.data.vertices:
        index = vertex.index
        if index in outwards:
            k, tangent = outwards[index]
            desired = surface[k]+tangent*hemBulgeM
        else:
            k = index % gridCount
            desired = surface[k]+normals[k]*(half if index < gridCount else -half)
        # Pre-skin position: skinning only translates in this pose, by the bilinear bone displacement.
        displacement = Vector((0, 0, 0))
        for name, weight in BilinearWeights(vertex.co):
            displacement += weight*(poses["Blanket_Crumpled"][name]-rest[name])
        key.data[index].co = desired-displacement
    lift = {n: v.copy() for n, v in rest.items()}
    lift["Blanket_CornerHeadL"].z = lift["Blanket_CornerHeadR"].z = 0.8
    drape = {n: v.copy() for n, v in rest.items()}
    for r in range(boneRowCount):
        for c in range(boneColumnCount):
            value = drape[BoneName(r, c)]
            longitudinal, lateral = r/(boneRowCount-1), xColumns[c]/0.70
            distance = abs(xColumns[c])
            if distance <= 0.25:
                value.x = math.copysign(distance*0.90, value.x)
                value.z = 0.227+0.007*math.cos(distance/0.25*math.pi/2)
            else:
                side = (distance-0.25)/0.45
                value.x = math.copysign(0.225+0.29*math.sin(side*math.pi/2), value.x)
                value.z = 0.010+0.217*math.cos(side*math.pi/2)
                value.x += lateral*0.012*side*math.sin(longitudinal*8+2*lateral)
                value.y += 0.012*side*math.sin(longitudinal*9.5+lateral)
                value.z += 0.008*side*(0.5+0.5*math.sin(longitudinal*11+lateral))
            if r in (0, boneRowCount-1):
                value.z -= 0.075*max(0.0, 1-distance/0.5)
    poses["Test_LiftHeadCorners"], poses["Test_DrapeOverBody"] = lift, drape
    return poses


def ApplyTargets(rig, targets):
    for name, target in targets.items():
        bone = rig.data.bones[name]
        rig.pose.bones[name].location = bone.matrix_local.to_3x3().inverted() @ (target-bone.head_local)


def ActionCurves(action):
    for layer in action.layers:
        for strip in layer.strips:
            for slot in action.slots:
                channelBag = strip.channelbag(slot, ensure=False)
                if channelBag:
                    yield from channelBag.fcurves


def CreateActions(rig, mesh, poses):
    keys = mesh.data.shape_keys
    actions, shapeActions = {}, {}
    for name in (*clipNames, "Test_LiftHeadCorners", "Test_DrapeOverBody"):
        action = bpy.data.actions.new(name)
        action.use_fake_user = True
        rig.animation_data_create().action = action
        shapeAction = None
        if name in clipNames:
            shapeAction = bpy.data.actions.new(name + "_Shape")
            shapeAction.use_fake_user = True
            keys.animation_data_create().action = shapeAction
        frames = range(1, 46) if name == "Blanket_Unfold" else (1,)
        for frame in frames:
            if name == "Blanket_Unfold":
                amount = (frame-1)/44
                targets = {}
                for r in range(boneRowCount):
                    for c in range(boneColumnCount):
                        boneName = BoneName(r, c)
                        value = poses["Blanket_Crumpled"][boneName].lerp(poses["Blanket_Flat"][boneName], amount)
                        wave = math.sin(math.pi*amount)**1.7
                        longitudinal, lateral = r/(boneRowCount-1), xColumns[c]/0.70
                        value.z += wave*(0.38+0.26*abs(lateral)**6)*(1-longitudinal)**1.7
                        value.y -= wave*0.08*(1-longitudinal)
                        targets[boneName] = value
                morph = (1-amount)**1.6
            else:
                targets, morph = poses[name], 1.0 if name == "Blanket_Crumpled" else 0.0
            ApplyTargets(rig, targets)
            for r in range(boneRowCount):
                for c in range(boneColumnCount):
                    boneName = BoneName(r, c)
                    angleX, angleY = 0.0, 0.0
                    if name == "Test_DrapeOverBody":
                        angleY = DrapeAngle(xColumns[c])
                        if r in (0, boneRowCount-1):
                            core = max(0.0, 1-abs(xColumns[c])/0.5)
                            angleX = math.radians(55 if r == 0 else -55)*core
                    elif name == "Blanket_DragPose":
                        longitudinal = r/(boneRowCount-1)
                        angleX = math.radians(SmoothProfile(longitudinal, (-12, -12, -6, -2, 0, 0)))
                        angleY = math.radians(8)*xColumns[c]/0.70*math.sin(math.pi*longitudinal)
                    restRotation = rig.data.bones[boneName].matrix_local.to_quaternion()
                    worldRotation = Euler((angleX, angleY, 0)).to_quaternion()
                    poseBone = rig.pose.bones[boneName]
                    poseBone.rotation_mode = "QUATERNION"
                    poseBone.rotation_quaternion = restRotation.inverted() @ worldRotation @ restRotation
            for boneName in targets:
                rig.pose.bones[boneName].keyframe_insert(data_path="location", frame=frame, group=boneName)
                rig.pose.bones[boneName].keyframe_insert(data_path="rotation_quaternion", frame=frame, group=boneName)
            if shapeAction:
                keys.key_blocks["Crumpled"].value = morph
                keys.key_blocks["Crumpled"].keyframe_insert(data_path="value", frame=frame)
        for curve in ActionCurves(action):
            for point in curve.keyframe_points:
                point.interpolation = "LINEAR"
        actions[name] = action
        if shapeAction:
            shapeActions[name] = shapeAction
    rig.animation_data.action = None
    keys.animation_data.action = None
    for name in clipNames:
        for data, action in ((rig, actions[name]), (keys, shapeActions[name])):
            track = data.animation_data.nla_tracks.new()
            track.name = name
            strip = track.strips.new(name, 1, action)
            strip.action_slot = action.slots[0]
            strip.extrapolation, strip.blend_type = "NOTHING", "REPLACE"
    ClearPose(rig, mesh)
    return actions, shapeActions


def ClearPose(rig, mesh):
    if rig.animation_data:
        rig.animation_data.action = None
        rig.animation_data.use_nla = False
    if mesh.data.shape_keys.animation_data:
        mesh.data.shape_keys.animation_data.action = None
        mesh.data.shape_keys.animation_data.use_nla = False
    for bone in rig.pose.bones:
        bone.matrix_basis = Matrix.Identity(4)
    mesh.data.shape_keys.key_blocks["Crumpled"].value = 0
    bpy.context.view_layer.update()


def EvaluatedPoints(mesh):
    evaluated = mesh.evaluated_get(bpy.context.evaluated_depsgraph_get())
    data = evaluated.to_mesh()
    points = [evaluated.matrix_world @ v.co for v in data.vertices]
    evaluated.to_mesh_clear()
    return points


def CheckSource(rig, mesh, sockets, poses):
    ClearPose(rig, mesh)
    gridCount, sheetQuads, hemEdges = (widthSegments+1)*(lengthSegments+1), widthSegments*lengthSegments, 2*(widthSegments+lengthSegments)
    assert len(mesh.data.vertices) == 2*gridCount+hemEdges
    assert len(mesh.data.polygons) == 2*sheetQuads+2*hemEdges
    polygons = mesh.data.polygons
    assert all(len(p.vertices) == 4 and p.area > 1e-8 for p in polygons)
    assert all(p.normal.z > 0.99 for p in polygons[:sheetQuads]) and all(p.normal.z < -0.99 for p in polygons[sheetQuads:2*sheetQuads])
    # Hem quads face outward (away from the sheet centre in X/Y).
    assert all(p.normal.to_2d().dot(p.center.to_2d()) > 0 for p in polygons[2*sheetQuads:])
    edgeUses = {}
    for polygon in mesh.data.polygons:
        for edge in polygon.edge_keys:
            edgeUses[edge] = edgeUses.get(edge, 0)+1
    # A closed, manifold shell: every edge shared by exactly two faces, genus 0.
    assert all(count == 2 for count in edgeUses.values())
    assert len(mesh.data.vertices)-len(mesh.data.edges)+len(mesh.data.polygons) == 2
    edgeLengths = [(mesh.data.vertices[e.vertices[0]].co-mesh.data.vertices[e.vertices[1]].co).length for e in mesh.data.edges]
    topology = {"gridSegments": [widthSegments, lengthSegments], "layers": 2, "thicknessM": thicknessM,
                "hemBulgeM": hemBulgeM, "hemQuads": 2*hemEdges, "closedShell": True,
                "boundaryEdges": sum(count == 1 for count in edgeUses.values()),
                "minQuadAreaM2": min(p.area for p in mesh.data.polygons),
                "minEdgeLengthM": min(edgeLengths), "maxEdgeLengthM": max(edgeLengths)}
    original = [v.co.copy() for v in mesh.data.vertices]
    evaluated = EvaluatedPoints(mesh)
    restError = max((a-b).length for a, b in zip(original, evaluated))
    assert restError < 0.0001, restError
    counts, sumError = {}, 0.0
    for vertex in mesh.data.vertices:
        weights = [g.weight for g in vertex.groups if g.weight > 1e-8]
        counts[str(len(weights))] = counts.get(str(len(weights)), 0)+1
        sumError = max(sumError, abs(sum(weights)-1))
        assert 1 <= len(weights) <= 4 and abs(sum(weights)-1) < 0.001
    boneName = "Blanket_CornerHeadL"
    targets = RestTargets()
    targets[boneName].z = 0.60
    ApplyTargets(rig, targets)
    bpy.context.view_layer.update()
    lifted = EvaluatedPoints(mesh)
    outsideError, interpolationError, affected = 0.0, 0.0, 0
    for vertex, before, after in zip(mesh.data.vertices, original, lifted):
        weight = dict(BilinearWeights(vertex.co)).get(boneName, 0)
        expected = before+Vector((0, 0, 0.60*weight))
        interpolationError = max(interpolationError, (after-expected).length)
        if weight > 1e-8:
            affected += 1
        else:
            outsideError = max(outsideError, (after-before).length)
    assert outsideError < 1e-7 and interpolationError < 1e-6
    grip = next(s for s in sockets if s.name == "Socket_GripHeadL")
    gripError = (grip.matrix_world.translation-Vector((0.70, -0.95, 0.60))).length
    assert gripError < 1e-6, gripError
    ClearPose(rig, mesh)
    socketReport = []
    for socket in sockets:
        socketReport.append({"name": socket.name, "parentBone": socket.parent_bone,
                             "positionBlender": list(socket.matrix_world.translation),
                             "matrixBasis": [list(row) for row in socket.matrix_basis],
                             "zAxisBlender": list(socket.matrix_world.to_3x3() @ Vector((0, 0, 1)))})
    ApplyTargets(rig, poses["Blanket_Crumpled"])
    mesh.data.shape_keys.key_blocks["Crumpled"].value = 1
    bpy.context.view_layer.update()
    crumpled = EvaluatedPoints(mesh)
    size = [max(p[k] for p in crumpled)-min(p[k] for p in crumpled) for k in range(3)]
    # The mid-surface is fitted to 0.45 x 0.45 x 0.25 m; the shell adds at most its thickness and hem.
    assert all(-1e-5 < a-b < thicknessM+2*hemBulgeM for a, b in zip(size, (0.45, 0.45, 0.25))), size
    ClearPose(rig, mesh)
    return {"restMaxDeviationM": restError, "weightSumMaxError": sumError,
            "nonzeroInfluences": counts, "liftHeadLHeightM": 0.60, "liftAffectedVertices": affected,
            "liftOutsideSupportMaxDeviationM": outsideError, "liftInterpolationMaxErrorM": interpolationError,
            "gripLiftMaxErrorM": gripError, "crumpledSizeM": size, "sockets": socketReport,
            "topology": topology}


def CanonicalizeGlb(path):
    raw = path.read_bytes()
    jsonLength = struct.unpack_from("<I", raw, 12)[0]
    document = json.loads(raw[20:20+jsonLength])
    binary = bytearray(raw[28+jsonLength:])
    # Blender 5.1 filters influences below 0.0001 before exporting. Preserve
    # the requested exact bilinear kernel instead of accepting that pruning.
    def AccessorLayout(index):
        accessor = document["accessors"][index]
        view = document["bufferViews"][accessor["bufferView"]]
        size = {5121: 1, 5123: 2, 5126: 4}[accessor["componentType"]]
        components = {"VEC3": 3, "VEC4": 4}[accessor["type"]]
        offset = view.get("byteOffset", 0)+accessor.get("byteOffset", 0)
        return accessor, offset, view.get("byteStride", size*components)
    meshNode = next(node for node in document["nodes"] if "mesh" in node)
    assert not any(key in meshNode for key in ("matrix", "translation", "rotation", "scale"))
    primitive = document["meshes"][meshNode["mesh"]]["primitives"][0]
    positionAccessor, positionOffset, positionStride = AccessorLayout(primitive["attributes"]["POSITION"])
    jointAccessor, jointOffset, jointStride = AccessorLayout(primitive["attributes"]["JOINTS_0"])
    weightAccessor, weightOffset, weightStride = AccessorLayout(primitive["attributes"]["WEIGHTS_0"])
    skin = document["skins"][meshNode["skin"]]
    jointNames = {document["nodes"][node]["name"]: index for index, node in enumerate(skin["joints"])}
    jointFormat = "<4"+{5121: "B", 5123: "H"}[jointAccessor["componentType"]]
    assert weightAccessor["componentType"] == 5126
    for index in range(positionAccessor["count"]):
        px, py, pz = struct.unpack_from("<3f", binary, positionOffset+index*positionStride)
        values = BilinearWeights(Vector((px, -pz, py)))
        storedWeights = struct.unpack("<4f", struct.pack("<4f", *(weight for _, weight in values)))
        # A zero-weight slot is padding: glTF expects joint index zero there.
        # This leaves the bilinear weights and every effective influence intact.
        storedJoints = [jointNames[name] if weight != 0.0 else 0 for (name, _), weight in zip(values, storedWeights)]
        struct.pack_into(jointFormat, binary, jointOffset+index*jointStride, *storedJoints)
        struct.pack_into("<4f", binary, weightOffset+index*weightStride, *storedWeights)
    nodeNames = {i: node.get("name", "") for i, node in enumerate(document["nodes"])}
    for animation in document["animations"]:
        channels = [ch for ch in animation["channels"] if
                    (nodeNames[ch["target"]["node"]].startswith("Blanket_") and
                     nodeNames[ch["target"]["node"]] not in ("Blanket_Root", "Blanket_Rig") and
                     ch["target"]["path"] in ("translation", "rotation", "weights"))]
        used = sorted(set(ch["sampler"] for ch in channels))
        remap = {old: new for new, old in enumerate(used)}
        animation["samplers"] = [animation["samplers"][i] for i in used]
        animation["channels"] = channels
        for channel in channels:
            channel["sampler"] = remap[channel["sampler"]]
        if animation["name"] != "Blanket_Unfold":
            # NLA requires a positive strip length. Authoring has one keyed
            # frame; collapse the exporter's duplicated constant sample.
            for sampler in animation["samplers"]:
                inputAccessor = document["accessors"][sampler["input"]]
                outputAccessor = document["accessors"][sampler["output"]]
                inputAccessor["count"] = outputAccessor["count"] = 1
                inputAccessor["min"] = inputAccessor["max"] = [0.0]
                view = document["bufferViews"][inputAccessor["bufferView"]]
                offset = view.get("byteOffset", 0)+inputAccessor.get("byteOffset", 0)
                struct.pack_into("<f", binary, offset, 0.0)
    document["animations"].sort(key=lambda item: clipNames.index(item["name"]))
    encoded = json.dumps(document, separators=(",", ":"), ensure_ascii=True, sort_keys=True).encode()
    encoded += b" "*((-len(encoded)) % 4)
    binary += b"\0"*((-len(binary)) % 4)
    totalLength = 12+8+len(encoded)+8+len(binary)
    path.write_bytes(struct.pack("<4sII", b"glTF", 2, totalLength)+struct.pack("<I4s", len(encoded), b"JSON")+
                     encoded+struct.pack("<I4s", len(binary), b"BIN\0")+binary)
    return document


def Export(rig, mesh, sockets, path):
    ClearPose(rig, mesh)
    rig.animation_data.use_nla = True
    mesh.data.shape_keys.animation_data.use_nla = True
    bpy.context.scene.frame_set(0)
    bpy.ops.object.select_all(action="DESELECT")
    for obj in (rig, mesh, *sockets):
        obj.hide_set(False)
        obj.select_set(True)
    bpy.context.view_layer.objects.active = rig
    path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", use_selection=True,
        export_yup=True, export_apply=False, export_texcoords=True, export_normals=True,
        export_tangents=True, export_image_format="WEBP", export_image_quality=100,
        export_materials="EXPORT", export_animations=True, export_animation_mode="NLA_TRACKS",
        export_frame_range=False, export_frame_step=1, export_force_sampling=True,
        export_anim_slide_to_zero=True, export_rest_position_armature=True,
        export_optimize_animation_size=False, export_def_bones=False,
        export_skins=True, export_all_influences=False, export_morph=True, export_morph_normal=True,
        export_morph_animation=True, export_draco_mesh_compression_enable=False, export_extras=False)
    ClearPose(rig, mesh)
    return CanonicalizeGlb(path)


def SimulationMetadata(path, document):
    """Exported vertex indices and rest offsets for future runtime corner pins."""
    raw = path.read_bytes()
    jsonLength = struct.unpack_from("<I", raw, 12)[0]
    binary = raw[28+jsonLength:]
    primitive = document["meshes"][0]["primitives"][0]
    accessor = document["accessors"][primitive["attributes"]["POSITION"]]
    view = document["bufferViews"][accessor["bufferView"]]
    offset = view.get("byteOffset", 0)+accessor.get("byteOffset", 0)
    stride = view.get("byteStride", 12)
    points = [Vector(struct.unpack_from("<3f", binary, offset+i*stride)) for i in range(accessor["count"])]
    assert len(set(tuple(p) for p in points)) == len(points), "Simulation surface must share vertices"
    pins = []
    for socket, position in [("Socket_GripHeadL", (0.70, 0, 0.95)),
                             ("Socket_GripHeadR", (-0.70, 0, 0.95))]:
        target = Vector(position)
        index = min(range(len(points)), key=lambda i: (points[i]-target).length_squared)
        pins.append({"socket": socket, "vertexGlb": index, "restOffsetGltfM": list(points[index]-target)})
    return {"gridSegments": [widthSegments, lengthSegments],
            "nominalCellSizeM": [1.40/widthSegments, 1.90/lengthSegments],
            "welded": True, "initialPose": "Rest", "cornerPins": pins,
            "note": "Read structural/bending connectivity from the GLB index buffer; runtime solver is not included. Reset morph and animation before simulation, then apply pins in the same world space."}


def CheckRoundTrip(path, originalPoints):
    originalScene = bpy.context.window.scene
    originalData = {name: set(getattr(bpy.data, name)) for name in ("objects", "actions", "meshes", "armatures", "materials", "images", "node_groups")}
    savedGltfGroup = bpy.data.node_groups.get("glTF Material Output")
    if savedGltfGroup is not None:
        savedGltfGroup.name = "__Orig_glTF_Material_Output"
    scene = bpy.data.scenes.new("SingleBlanket_RoundTripCheck")
    bpy.context.window.scene = scene
    try:
        bpy.ops.import_scene.gltf(filepath=str(path))
        mesh = next(o for o in scene.objects if o.type == "MESH")
        rig = next(o for o in scene.objects if o.type == "ARMATURE")
        if rig.animation_data:
            rig.animation_data.action = None
            rig.animation_data.use_nla = False
        for bone in rig.pose.bones:
            bone.matrix_basis = Matrix.Identity(4)
        if mesh.data.shape_keys:
            if mesh.data.shape_keys.animation_data:
                mesh.data.shape_keys.animation_data.action = None
                mesh.data.shape_keys.animation_data.use_nla = False
            for key in mesh.data.shape_keys.key_blocks:
                key.value = 0
        scene.frame_set(0)
        bpy.context.view_layer.update()
        tree = KDTree(len(originalPoints))
        for index, point in enumerate(originalPoints):
            tree.insert(point, index)
        tree.balance()
        evaluated = EvaluatedPoints(mesh)
        error = max(tree.find(point)[2] for point in evaluated)
        skinError = max((a-b).length for a, b in zip(evaluated, [mesh.matrix_world @ v.co for v in mesh.data.vertices]))
        assert error < 0.001 and skinError < 0.001, (error, skinError)
        result = {"roundTripMaxDeviationM": error, "roundTripSkinMaxDeviationM": skinError,
                  "roundTripVertexCount": len(evaluated), "roundTripBoneCount": len(rig.data.bones)}
    finally:
        bpy.context.window.scene = originalScene
        for name in originalData:
            collection = getattr(bpy.data, name)
            for item in set(collection)-originalData[name]:
                collection.remove(item, do_unlink=True)
        bpy.data.scenes.remove(scene)
        if savedGltfGroup is not None:
            savedGltfGroup.name = "glTF Material Output"
    return result


def CreateProxy():
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0.025, 0.11))
    proxy = bpy.context.object
    proxy.name, proxy.dimensions = "Ref_BodyProxy", (0.45, 1.65, 0.22)
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    proxy.hide_render = True
    proxy.hide_set(True)
    return proxy


def Main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, default=projectDir / "Model")
    parser.add_argument("--no-save-blend", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    assert bpy.app.version[:2] >= (5, 1), bpy.app.version_string
    if bpy.data.filepath and sourceDir not in Path(bpy.data.filepath).parents:
        raise RuntimeError("Refusing to overwrite a Blender file belonging to another task")
    # Keep the MCP execution context and user preferences intact. This task's
    # own scene/data are cleared explicitly instead of reloading the UI file.
    for obj in list(bpy.data.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    for collection in (bpy.data.meshes, bpy.data.armatures, bpy.data.materials,
                       bpy.data.images, bpy.data.actions, bpy.data.node_groups):
        for block in list(collection):
            collection.remove(block, do_unlink=True)
    scene = bpy.context.scene
    scene.unit_settings.system, scene.unit_settings.scale_length = "METRIC", 1.0
    scene.unit_settings.length_unit = "METERS"
    scene.render.fps, scene.frame_start, scene.frame_end = 30, 1, 45
    mesh = CreateMesh()
    rig = CreateRig(mesh)
    sockets = CreateSockets(rig)
    mesh.data.materials.append(CreateMaterial())
    poses = CreatePoses(mesh)
    actions, shapeActions = CreateActions(rig, mesh, poses)
    checks = CheckSource(rig, mesh, sockets, poses)
    originalPoints = [v.co.copy() for v in mesh.data.vertices]
    path = args.output_dir / "Model_SingleBlanket.glb"
    document = Export(rig, mesh, sockets, path)
    assert len(document["skins"]) == 1 and len(document["skins"][0]["joints"]) == 1+boneRowCount*boneColumnCount
    assert "inverseBindMatrices" in document["skins"][0]
    assert [a["name"] for a in document["animations"]] == list(clipNames)
    assert len(document["meshes"][0]["primitives"][0]["targets"]) == 1
    material = document["materials"][0]
    assert material.get("alphaMode", "OPAQUE") == "OPAQUE"
    assert "KHR_texture_transform" in material["normalTexture"].get("extensions", {}), material["normalTexture"]
    checks.update(CheckRoundTrip(path, originalPoints))
    CreateProxy()
    rig.animation_data.use_nla = True
    mesh.data.shape_keys.animation_data.use_nla = True
    scene.frame_set(0)
    if not args.no_save_blend:
        sourceDir.mkdir(parents=True, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=str(sourceDir / "Scene_SingleBlanket.blend"), compress=True)
    report = {"asset": "SingleBlanket", "blenderVersion": bpy.app.version_string,
        "seed": 19380317, "vertices": len(mesh.data.vertices), "quads": len(mesh.data.polygons),
        "simulationMesh": SimulationMetadata(path, document),
        "rigTopology": {"rows": boneRowCount, "columns": boneColumnCount,
                        "controlBones": boneRowCount*boneColumnCount, "rootBones": 1,
                        "spacingM": [1.40/(boneColumnCount-1), ySpacing], "parent": "Blanket_Root"},
        "triangles": sum(len(p.vertices)-2 for p in mesh.data.polygons), "bones": [
            {"name": b.name, "headBlender": list(b.head_local), "tailBlender": list(b.tail_local),
             "parent": b.parent.name if b.parent else None, "deform": b.use_deform, "connected": b.use_connect}
            for b in rig.data.bones], "checks": checks,
        "animations": [{"name": n, "authoredFrames": 45 if n == "Blanket_Unfold" else 1,
                        "fps": 30, "durationS": 44/30 if n == "Blanket_Unfold" else 0} for n in clipNames],
        "testActionsBlendOnly": ["Test_LiftHeadCorners", "Test_DrapeOverBody"],
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest(), "bytes": path.stat().st_size,
        "sourceBlend": str(sourceDir / "Scene_SingleBlanket.blend"),
        "coordinates": "Blender (x,y,z) -> glTF (x,z,-y); head -Y -> +Z; L=+X",
        "reconstructionScope": "User-approved five crude patches, gray-white plain cotton, aging, dimensions and dragging poses are artistic reconstruction; not a documented standardized 1938 issue pattern",
        "historicalReferences": [{"url": "https://www.chinanews.com/cul/2014/09-03/6558063.shtml",
            "scope": "2014 museum interview lists one single blanket and one straw mat; does not establish this sheet's color, size, patches or dragging use"}]}
    Dump(args.output_dir / "Data_SingleBlanket.json", report)
    print("SINGLE_BLANKET_BAKE " + json.dumps({k: report[k] for k in ("vertices", "quads", "triangles", "checks", "sha256", "bytes")}))


if __name__ == "__main__":
    Main()
