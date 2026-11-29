"""Build and bake the editable Type92Hmg game exterior in BlenderMCP."""
import json
import math
import os
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from Type92HmgExterior import (ASSET_ID, ATLAS_UV, BASE_REV, GAME_TO_BLEND, REST_POSE, Exterior,
                               ReadBaseline, SourcePath)
from Type92PhotoShape import Along, BuildPhotoExterior, PHOTO_SCALE, Up, WoodHandleEndpoints

WOOD_FINISH = ((.056, .051, .041), (.130, .119, .100), None, .57, .00, .00015)

SURFACES = {
    # Linear reflectance of coating and exposed steel, roughness, metalness, micro-relief in metres.
    "ReceiverSteel": ((.165, .177, .169), (.261, .278, .260), (.342, .353, .332), .43, .70, .000025),
    "RailSteel": ((.173, .185, .176), (.243, .259, .250), (.344, .360, .344), .382, .84, .000020),
    "CollarSteel": ((.120, .131, .125), (.225, .239, .227), (.324, .339, .318), .367, .83, .000023),
    "ShoulderSteel": ((.128, .134, .125), (.245, .253, .231), (.358, .364, .341), .348, .84, .000022),
    "RecessSteel": ((.022, .025, .024), (.056, .061, .058), (.091, .100, .094), .59, .70, .000013),
    "FinSteel": ((.114, .129, .132), (.197, .217, .212), (.289, .307, .297), .416, .79, .000023),
    "ContactSteel": ((.140, .154, .148), (.224, .243, .228), (.317, .335, .316), .385, .83, .000020),
    "PolishedSteel": ((.163, .177, .166), (.308, .328, .309), (.367, .383, .368), .307, .92, .000014),
    "TripodSteel": ((.111, .113, .093), (.213, .221, .189), (.282, .283, .256), .55, .54, .000031),
    "TripodGripSteel": ((.155, .143, .113), (.245, .217, .167), (.335, .295, .233), .405, .80, .000020),
    "NearHandleWood": WOOD_FINISH,
    "FarHandleWood": WOOD_FINISH,
}
SURFACES["NearCuffSteel"] = SURFACES["TripodSteel"]
SURFACES["RearShoeSteel"] = SURFACES["TripodSteel"]
SURFACES["FootPlateSteel"] = SURFACES["TripodSteel"]
SURFACES["FrontCastingSteel"] = SURFACES["ReceiverSteel"]


def ReadAtlasLayout(source):
    """Read the editable model's per-corner UV layout before rebuilding the scene."""
    bpy.ops.wm.open_mainfile(filepath=str(source))
    model = bpy.data.collections[REST_POSE]
    return {
        obj.name: (
            tuple(tuple(face.vertices) for face in obj.data.polygons),
            [tuple(value.vector) for value in obj.data.uv_layers[ATLAS_UV].uv],
        )
        for obj in model.objects
    }


def AssignAtlasUvs(objects, referenceLayout=None):
    """A single unwrap across every visible piece keeps charts from overlapping."""
    allPoints, allFaces, allMaterials, shading = [], [], [], []
    for obj in objects:
        mesh = obj.data
        first = len(allPoints)
        allPoints.extend(obj.matrix_world @ vertex.co for vertex in mesh.vertices)
        allFaces.extend(tuple(first + i for i in face.vertices) for face in mesh.polygons)
        allMaterials.extend(mesh.materials[polygon.material_index].name for polygon in mesh.polygons)
        shading.extend(polygon.use_smooth for polygon in mesh.polygons)
    mesh = bpy.data.meshes.new("Mesh_AtlasBake")
    mesh.from_pydata(allPoints, [], allFaces)
    materials = [bpy.data.materials[key] for key in SURFACES]
    for material in materials:
        mesh.materials.append(material)
    indices = {material.name: index for index, material in enumerate(materials)}
    for polygon, name, smooth in zip(mesh.polygons, allMaterials, shading, strict=True):
        polygon.material_index = indices[name]
        polygon.use_smooth = smooth
    mesh.set_sharp_from_angle(angle=math.radians(47))
    obj = bpy.data.objects.new("AtlasBake", mesh)
    bpy.context.scene.collection.objects.link(obj)
    for other in bpy.context.view_layer.objects:
        other.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    layer = mesh.uv_layers.new(name=ATLAS_UV)
    if referenceLayout is None:
        with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj],
                                       selected_editable_objects=[obj], edit_object=obj):
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(angle_limit=math.radians(69), island_margin=.0035,
                                    margin_method="FRACTION", area_weight=.25, scale_to_bounds=True)
            bpy.ops.object.mode_set(mode="OBJECT")
        coords = [tuple(value.vector) for value in mesh.uv_layers.active.uv]
    else:
        if referenceLayout.keys() != {item.name for item in objects}:
            raise RuntimeError("UV reference must contain the same model pieces")
        coords = []
        for item in objects:
            faces, corners = referenceLayout[item.name]
            current = tuple(tuple(face.vertices) for face in item.data.polygons)
            if current != faces or len(corners) != len(item.data.loops):
                raise RuntimeError(f"{item.name}: UV reference topology differs")
            coords.extend(corners)
        for destination, value in zip(layer.uv, coords, strict=True):
            destination.vector = value
    offset = 0
    for item in objects:
        layer = item.data.uv_layers.new(name=ATLAS_UV)
        for destination, value in zip(layer.uv, coords[offset:offset + len(layer.uv)], strict=True):
            destination.vector = value
        offset += len(layer.uv)
    if offset != len(mesh.loops):
        raise RuntimeError("UV chart transfer lost one or more mesh corners")
    return obj


def Surface(name):
    dark, light, bare, roughness, metalness, bumpDistance = SURFACES[name]
    isWood = not metalness
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*dark, 1)
    material.use_nodes = True
    graph = material.node_tree
    nodes, links = graph.nodes, graph.links
    shader = nodes.get("Principled BSDF")
    output = nodes.get("Material Output")
    position = nodes.new("ShaderNodeNewGeometry")

    def Math(operation, a, b=0):
        node = nodes.new("ShaderNodeMath")
        node.operation = operation
        for socket, value in zip(node.inputs, (a, b)):
            if isinstance(value, (int, float)):
                socket.default_value = value
            else:
                links.new(value, socket)
        return node.outputs[0]

    def Noise(scale, detail, stretch, coordinates=None):
        mapping = nodes.new("ShaderNodeVectorMath")
        mapping.operation = "MULTIPLY"
        mapping.inputs[1].default_value = stretch
        links.new(position.outputs["Position"] if coordinates is None else coordinates, mapping.inputs[0])
        node = nodes.new("ShaderNodeTexNoise")
        node.inputs["Scale"].default_value = scale
        node.inputs["Detail"].default_value = detail
        node.inputs["Roughness"].default_value = .62
        links.new(mapping.outputs["Vector"], node.inputs["Vector"])
        return node.outputs["Fac"]

    def Ramp(driver, colorA, colorB, start, end):
        node = nodes.new("ShaderNodeValToRGB")
        for stop, color, threshold in zip(node.color_ramp.elements, (colorA, colorB), (start, end)):
            stop.color = (*color, 1)
            stop.position = threshold
        links.new(driver, node.inputs["Fac"])
        return node.outputs["Color"]

    def Range(value, low, high, toMin=0.0, toMax=1.0):
        node = nodes.new("ShaderNodeMapRange")
        node.interpolation_type = "SMOOTHERSTEP"
        node.clamp = True
        node.inputs["From Min"].default_value = low
        node.inputs["From Max"].default_value = high
        node.inputs["To Min"].default_value = toMin
        node.inputs["To Max"].default_value = toMax
        links.new(value, node.inputs["Value"])
        return node.outputs["Result"]

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = bumpDistance
    if isWood:
        # Align elongated grain with each grip in the assembled presentation pose.
        base, tip = WoodHandleEndpoints(-1 if name == "NearHandleWood" else 1)
        lengthwise = (GAME_TO_BLEND @ (tip - base)).normalized()
        side = lengthwise.cross(Vector((0, 0, 1))).normalized()
        thickness = side.cross(lengthwise).normalized()
        coordinates = nodes.new("ShaderNodeCombineXYZ")
        for direction, socket in zip((side, lengthwise, thickness), coordinates.inputs):
            projected = nodes.new("ShaderNodeVectorMath")
            projected.operation = "DOT_PRODUCT"
            projected.inputs[1].default_value = direction
            links.new(position.outputs["Position"], projected.inputs[0])
            links.new(projected.outputs["Value"], socket)
        axis = coordinates.outputs["Vector"]
        coarse = Noise(18, 3, (2.0, .32, 2.0), axis)
        grain = Noise(255, 2, (2.3, .062, 2), axis)
        micro = Noise(940, 1, (1, .32, 1), axis)
        finish = Math("ADD", Math("MULTIPLY", coarse, .57), Math("MULTIPLY", grain, .43))
        color = Ramp(finish, dark, light, .29, .84)
        rough = Math("ADD", roughness, Math("MULTIPLY", Math("SUBTRACT", coarse, .5), .22))
        height = Math("ADD", Math("MULTIPLY", grain, .72), Math("MULTIPLY", micro, .28))
        bump.inputs["Strength"].default_value = .27
        metallic = nodes.new("ShaderNodeValue").outputs[0]
        metallic.default_value = 0.0
    else:
        # Lengthwise machining and smooth oxidation drive colour and reflection at
        # different scales. Keep relief in the fine striations instead of it
        # following the much larger tonal changes across each flat steel face.
        tripod = name in ("TripodSteel", "NearCuffSteel", "RearShoeSteel", "FootPlateSteel")
        oxidation = Noise(42 if tripod else 24, 2, (1.32, .62 if tripod else .30, 1.18))
        machining = Noise(460, 1, (1.22, .083 if not tripod else .24, 1.54))
        finish = Math("ADD", Math("MULTIPLY", oxidation, .83), Math("MULTIPLY", machining, .17))
        coating = Ramp(finish, dark, light, .25, .77)

        abrasion = Range(machining, .57, .83)
        wear = Math("MULTIPLY", abrasion, .16 if name == "PolishedSteel" else .077)
        steel = nodes.new("ShaderNodeMixRGB")
        steel.inputs[2].default_value = (*bare, 1.0)
        links.new(wear, steel.inputs[0])
        links.new(coating, steel.inputs[1])
        color = steel.outputs[0]
        oxideRoughness = Range(oxidation, .23, .77, .045, -.041)
        rough = Math("SUBTRACT", Math("ADD", roughness, oxideRoughness), Math("MULTIPLY", wear, .157))
        metallic = Math("ADD", metalness, Math("MULTIPLY", wear, .98 - metalness))
        height = machining
        bump.inputs["Strength"].default_value = .18 if not tripod else .24
        if name == "FootPlateSteel":
            # The photograph separates the flat, oxidized top from the worn bevel.
            facing = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Normal"], facing.inputs[0])
            up = facing.outputs["Z"]
            bevel = Math("MULTIPLY", Range(up, .14, .48), Range(up, .74, .98, 1, 0))
            wear = Math("MULTIPLY", bevel, Range(oxidation, .28, .72, .13, .58))
            surface = nodes.new("ShaderNodeMixRGB")
            links.new(wear, surface.inputs[0])
            links.new(color, surface.inputs[1])
            surface.inputs[2].default_value = (*bare, 1.0)
            color = surface.outputs[0]
            rough = Math("SUBTRACT", rough, Math("MULTIPLY", wear, .14))
            metallic = Math("ADD", metallic, Math("MULTIPLY", wear, .19))
        if name == "FrontCastingSteel":
            # Match the warm mark on the photographed casting face.
            axis = nodes.new("ShaderNodeSeparateXYZ")
            facing = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Position"], axis.inputs[0])
            links.new(position.outputs["Normal"], facing.inputs[0])
            horizontal = Math("MULTIPLY", Math("ADD", axis.outputs["Y"], Along(264.2)), 1 / (3.8 * PHOTO_SCALE))
            vertical = Math("MULTIPLY", Math("SUBTRACT", axis.outputs["Z"], Up(69)), 1 / (4.2 * PHOTO_SCALE))
            radius = Math("ADD", Math("MULTIPLY", horizontal, horizontal), Math("MULTIPLY", vertical, vertical))
            fringe = Math("MULTIPLY", Math("SUBTRACT", Noise(430, 2, (1, 1, 1)), .5), .20)
            coverage = Range(Math("ADD", radius, fringe), .28, 1.20, .95, 0)
            tint = nodes.new("ShaderNodeMixRGB")
            links.new(Math("MULTIPLY", coverage, Range(facing.outputs["X"], .35, .68)), tint.inputs[0])
            links.new(color, tint.inputs[1])
            tint.inputs[2].default_value = (.395, .303, .247, 1)
            color = tint.outputs[0]
        if name == "ShoulderSteel":
            # The side photograph has a dark circumferential boundary between
            # the narrower polished rim and the long satin face.
            axis = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Position"], axis.inputs[0])
            distance = Math("ABSOLUTE", Math("ADD", axis.outputs["Y"], Along(420.4)))
            seam = Range(distance, .0006, .0029, 1, 0)
            tint = nodes.new("ShaderNodeMixRGB")
            links.new(Math("MULTIPLY", seam, .58), tint.inputs[0])
            links.new(color, tint.inputs[1])
            tint.inputs[2].default_value = (.054, .055, .050, 1)
            color = tint.outputs[0]
            rim = Range(axis.outputs["Y"], -Along(415), -Along(420.4), 1, 0)
            rough = Math("ADD", Math("SUBTRACT", rough, Math("MULTIPLY", rim, .044)),
                         Math("MULTIPLY", seam, .074))
        if name == "NearCuffSteel":
            # The narrow dark band belongs to the visible finish on the photographed cuff face.
            relative = nodes.new("ShaderNodeVectorMath")
            relative.operation = "SUBTRACT"
            relative.inputs[1].default_value = (-0.236500, 0.400089, -0.372274)
            links.new(position.outputs["Position"], relative.inputs[0])

            def CuffDot(direction):
                dot = nodes.new("ShaderNodeVectorMath")
                dot.operation = "DOT_PRODUCT"
                dot.inputs[1].default_value = direction
                links.new(relative.outputs["Vector"], dot.inputs[0])
                return dot.outputs["Value"]

            axial = CuffDot((-0.495844, -0.868356, 0.009789))
            face = CuffDot((0.858273, -0.491741, -0.146829))
            band = Range(Math("ABSOLUTE", Math("SUBTRACT", axial, -0.042659)), .0025, .0053, 1, 0)
            stain = Math("MULTIPLY", band, Range(face, .0012, .009))
            finish = nodes.new("ShaderNodeMixRGB")
            links.new(Math("MULTIPLY", stain, .86), finish.inputs[0])
            links.new(color, finish.inputs[1])
            finish.inputs[2].default_value = (.047, .045, .034, 1)
            color = finish.outputs[0]
            rough = Math("ADD", rough, Math("MULTIPLY", stain, .13))
            metallic = Math("SUBTRACT", metallic, Math("MULTIPLY", stain, .08))
        if name == "RearShoeSteel":
            # The photograph shows a dark round marking on the exposed casting face.
            axes = nodes.new("ShaderNodeSeparateXYZ")
            facing = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Position"], axes.inputs[0])
            links.new(position.outputs["Normal"], facing.inputs[0])
            horizontal = Math("MULTIPLY", Math("ADD", axes.outputs["Y"], .216), 1 / .0046)
            vertical = Math("MULTIPLY", Math("ADD", axes.outputs["Z"], .4098), 1 / .0037)
            radius = Math("ADD", Math("MULTIPLY", horizontal, horizontal), Math("MULTIPLY", vertical, vertical))
            mark = Math("MULTIPLY", Range(radius, .50, 1.20, 1, 0), Range(facing.outputs["X"], .25, .62))
            stain = nodes.new("ShaderNodeMixRGB")
            links.new(Math("MULTIPLY", mark, .88), stain.inputs[0])
            links.new(color, stain.inputs[1])
            stain.inputs[2].default_value = (.028, .027, .022, 1)
            color = stain.outputs[0]
            rough = Math("ADD", rough, Math("MULTIPLY", mark, .12))

    links.new(height, bump.inputs["Height"])
    links.new(color, shader.inputs["Base Color"])
    links.new(rough, shader.inputs["Roughness"])
    links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    links.new(metallic, shader.inputs["Metallic"])

    occlusion = nodes.new("ShaderNodeAmbientOcclusion")
    occlusion.samples = 24
    occlusion.inputs["Distance"].default_value = .034 if isWood else .029
    channels = nodes.new("ShaderNodeCombineColor")
    channels.mode = "RGB"
    links.new(Math("ADD", .24, Math("MULTIPLY", occlusion.outputs["AO"], .76)), channels.inputs["Red"])
    links.new(rough, channels.inputs["Green"])
    links.new(metallic, channels.inputs["Blue"])
    return material, output, shader, color, channels.outputs[0]


def BakeMaps(model, size, folder, sources):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.render.threads_mode = "FIXED"
    scene.render.threads = min(10, os.cpu_count() or 4)
    for channel, bakeType, colorSpace in (("Base", "EMIT", "sRGB"), ("Normal", "NORMAL", "Non-Color"),
                                          ("Orm", "EMIT", "Non-Color")):
        image = bpy.data.images.new(f"Texture_{ASSET_ID}Exterior{channel}", width=size, height=size,
                                    alpha=False, float_buffer=False)
        image.colorspace_settings.name = colorSpace
        active = []
        for material, output, shader, base, orm in sources:
            graph = material.node_tree
            target = graph.nodes.new("ShaderNodeTexImage")
            target.image = image
            graph.nodes.active = target
            emission = None
            if bakeType == "EMIT":
                emission = graph.nodes.new("ShaderNodeEmission")
                graph.links.new(base if channel == "Base" else orm, emission.inputs[0])
                graph.links.new(emission.outputs[0], output.inputs["Surface"])
            active.append((graph, output, shader, target, emission))
        with bpy.context.temp_override(object=model, active_object=model, selected_objects=[model],
                                       selected_editable_objects=[model]):
            bpy.ops.object.bake(type=bakeType, use_clear=True, margin=5, margin_type="EXTEND",
                                uv_layer=ATLAS_UV)
        image.file_format = "PNG"
        image.filepath_raw = str(folder / f"{image.name}.png")
        image.save()
        for graph, output, shader, target, emission in active:
            graph.nodes.remove(target)
            if emission:
                graph.nodes.remove(emission)
                graph.links.new(shader.outputs[0], output.inputs["Surface"])
        bpy.data.images.remove(image)
    bpy.data.objects.remove(model, do_unlink=True)


def PreviewRig():
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("FinishStudioWorld")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (.55, .56, .58, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .35
    studio = bpy.data.collections.new("ReferenceStudio")
    scene.collection.children.link(studio)
    target = Vector((0, .300, -.100))
    camera = bpy.data.objects.new("ReferenceCamera", bpy.data.cameras.new("ReferenceCamera"))
    studio.objects.link(camera)
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 1.26
    camera.location = target + Vector((2, .001, .055))
    camera.rotation_euler = (target - camera.location).to_track_quat("-Z", "Y").to_euler()
    scene.camera = camera
    for label, tip, power, size in (
        ("LargeKey", (1.35, .7, 1.2), 125, 1.18),
        ("OppositeFill", (-1.1, .08, .7), 95, 1.14),
        ("LongEdge", (.2, -.42, .98), 95, .82),
    ):
        data = bpy.data.lights.new(label, "AREA")
        data.energy = power
        data.shape = "DISK"
        data.size = size
        light = bpy.data.objects.new(label, data)
        studio.objects.link(light)
        light.location = tip
        light.rotation_euler = (target - light.location).to_track_quat("-Z", "Y").to_euler()
    scene.render.resolution_x = 1200
    scene.render.resolution_y = 700
    scene.render.resolution_percentage = 100
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 28


def Bake(*, size=1024, uvSource=None):
    path = SourcePath()
    path.parent.mkdir(parents=True, exist_ok=True)
    maps = path.parent / "Bakes"
    maps.mkdir(exist_ok=True)
    baseline = ReadBaseline()
    referenceLayout = ReadAtlasLayout(uvSource) if uvSource is not None else None
    bpy.ops.wm.read_homefile(use_factory_startup=True, use_empty=True)
    scene = bpy.context.scene
    scene["BlenderMcpTask"] = "Type92HmgExterior20261128"
    scene["GameBaseline"] = BASE_REV
    model = bpy.data.collections.new(REST_POSE)
    scene.collection.children.link(model)
    model["AssetId"] = ASSET_ID
    schema = [{key: value for key, value in node.items() if key != "meshes"} for node in baseline["nodes"]]
    model["TzmNodes"] = json.dumps(schema)
    exterior = Exterior(model, schema)
    BuildPhotoExterior(exterior)
    sources = [Surface(key) for key in SURFACES]
    objects = sorted(model.objects, key=lambda obj: obj.name)
    for item in objects:
        item.data.materials.append(bpy.data.materials[item["FinishSurface"]])
    bpy.context.view_layer.update()
    atlas = AssignAtlasUvs(objects, referenceLayout)
    # The atlas proxy provides both shading and occlusion during baking.
    # Hide the corresponding editable objects so surfaces do not occlude themselves.
    for item in objects:
        item.hide_render = True
    BakeMaps(atlas, size, maps, sources)
    for item in objects:
        item.hide_render = False
    PreviewRig()
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
    return {"asset": ASSET_ID, "blend": str(path), "maps": str(maps), "objects": len(objects)}
