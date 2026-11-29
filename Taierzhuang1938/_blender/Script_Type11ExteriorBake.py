"""Build and bake the editable Type 11 game exterior in BlenderMCP."""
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

from Type11Exterior import (ATLAS_UV, BASE_REV, REST_POSE, Exterior,
                            PrepareType11, ReadBaseline, SourcePath)

SURFACES = {
    # Linear oxide and polished-steel reflectance, dry roughness, metalness,
    # shallow normal texture and bake-only edge radius (metres).
    "ReceiverSteel": ((.289, .301, .305), (.528, .544, .535), .415, .635, .00014, .00110),
    "TubeSteel": ((.172, .184, .190), (.417, .444, .448), .447, .681, .00009, .00065),
    "FinSteel": ((.163, .174, .173), (.479, .496, .483), .423, .771, .00007, .00029),
    "HopperSteel": ((.186, .189, .181), (.433, .454, .435), .441, .640, .00013, .00092),
    "HopperInnerSteel": ((.067, .069, .065), (.433, .454, .435), .441, .640, .00013, .00092),
    "HopperOuterSheetSteel": ((.186, .189, .181), (.433, .454, .435), .441, .640, .00013, .00092),
    "ContactSteel": ((.231, .235, .223), (.544, .549, .520), .383, .719, .00012, .00078),
    "StockInsetPlate": ((.133, .128, .115), (.360, .337, .299), .51, .73, .000095, .00036),
    "StockFittingSteel": ((.167, .157, .140), (.497, .472, .427), .426, .77, .000095, .00033),
    "StockHardware": ((.092, .091, .080), (.318, .316, .291), .447, .70, .00012, .00044),
    "StockWood": ((.069, .066, .061), (.177, .169, .155), .50, .00, .00016, 0),
    "StockSeam": ((.017, .016, .015), (.044, .040, .036), .71, .00, .00008, 0),
}


def AssignAtlasUvs(objects):
    """A single unwrap across every visible piece keeps charts from overlapping."""
    allPoints, allFaces, allMaterials = [], [], []
    for obj in objects:
        mesh = obj.data
        first = len(allPoints)
        allPoints.extend(obj.matrix_world @ vertex.co for vertex in mesh.vertices)
        allFaces.extend(tuple(first + i for i in face.vertices) for face in mesh.polygons)
        allMaterials.extend([obj["FinishSurface"]] * len(mesh.polygons))
    mesh = bpy.data.meshes.new("Mesh_AtlasBake")
    mesh.from_pydata(allPoints, [], allFaces)
    materials = [bpy.data.materials[key] for key in SURFACES]
    for material in materials:
        mesh.materials.append(material)
    indices = {material.name: index for index, material in enumerate(materials)}
    for polygon, name in zip(mesh.polygons, allMaterials, strict=True):
        polygon.material_index = indices[name]
        polygon.use_smooth = True
    mesh.set_sharp_from_angle(angle=math.radians(47))
    obj = bpy.data.objects.new("AtlasBake", mesh)
    bpy.context.scene.collection.objects.link(obj)
    for other in bpy.context.view_layer.objects:
        other.select_set(False)
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    mesh.uv_layers.new(name=ATLAS_UV)
    with bpy.context.temp_override(object=obj, active_object=obj, selected_objects=[obj],
                                   selected_editable_objects=[obj], edit_object=obj):
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=math.radians(69), island_margin=.0035,
                                margin_method="FRACTION", area_weight=.25, scale_to_bounds=True)
        bpy.ops.object.mode_set(mode="OBJECT")
    coords = [tuple(value.vector) for value in mesh.uv_layers.active.uv]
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
    dark, light, roughness, metalness, bumpDistance, bevelRadius = SURFACES[name]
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

    def Noise(scale, detail, stretch):
        mapping = nodes.new("ShaderNodeVectorMath")
        mapping.operation = "MULTIPLY"
        mapping.inputs[1].default_value = stretch
        links.new(position.outputs["Position"], mapping.inputs[0])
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

    def Range(value, start, end, minimum=0, maximum=1):
        node = nodes.new("ShaderNodeMapRange")
        node.interpolation_type = "SMOOTHERSTEP"
        node.clamp = True
        links.new(value, node.inputs["Value"])
        for label, limit in (("From Min", start), ("From Max", end),
                             ("To Min", minimum), ("To Max", maximum)):
            node.inputs[label].default_value = limit
        return node.outputs["Result"]

    def MixColor(weight, darkColor, lightColor):
        node = nodes.new("ShaderNodeMixRGB")
        links.new(weight, node.inputs[0])
        links.new(darkColor, node.inputs[1])
        links.new(lightColor, node.inputs[2])
        return node.outputs[0]

    bump = nodes.new("ShaderNodeBump")
    bump.inputs["Distance"].default_value = bumpDistance
    if isWood:
        coarse = Noise(18, 3, (2.0, .32, 2.0))
        grain = Noise(255, 2, (2.3, .062, 2))
        micro = Noise(940, 1, (1, .32, 1))
        finish = Math("ADD", Math("MULTIPLY", coarse, .57), Math("MULTIPLY", grain, .43))
        edge = Math("MAXIMUM", 0, Math("SUBTRACT", position.outputs["Pointiness"], .53))
        patch = Math("MAXIMUM", 0, Math("SUBTRACT", Noise(30, 2, (1.8, .36, 1.3)), .44))
        wear = Math("MULTIPLY", Math("MULTIPLY", edge, .72),
                    Math("ADD", .55, Math("MULTIPLY", patch, 2.0)))
        color = Ramp(Math("ADD", finish, wear), dark, light, .28, .82)
        rough = Math("ADD", roughness, Math("MULTIPLY", Math("SUBTRACT", coarse, .5), .20))
        rough = Math("SUBTRACT", rough, Math("MULTIPLY", wear, .14))
        # The side photos show faded varnish and elongated wear on the
        # retaining curves, with grey-brown wood underneath.
        if name == "StockWood":
            wornVarnish = Math("MULTIPLY", Range(patch, .05, .24), Range(edge, .004, .063, .10, .75))
            faded = Ramp(grain, (.090, .086, .080), (.183, .174, .163), .30, .79)
            color = MixColor(wornVarnish, color, faded)

            # Use the patchy warm abrasion seen below the right inset.
            center = nodes.new("ShaderNodeVectorMath")
            center.operation = "SUBTRACT"
            center.inputs[1].default_value = (.071, -.130, -.088)
            links.new(position.outputs["Position"], center.inputs[0])
            scale = nodes.new("ShaderNodeVectorMath")
            scale.operation = "MULTIPLY"
            scale.inputs[1].default_value = (122, 35, 54)
            links.new(center.outputs["Vector"], scale.inputs[0])
            distance = nodes.new("ShaderNodeVectorMath")
            distance.operation = "LENGTH"
            links.new(scale.outputs["Vector"], distance.inputs[0])
            aroundInset = Range(distance.outputs["Value"], .18, 1.10, 1, 0)
            brokenWear = Range(Noise(101, 3, (1.7, .46, 2.3)), .35, .72, .14, .77)
            warmth = Ramp(grain, (.117, .078, .047), (.188, .136, .088), .29, .75)
            color = MixColor(Math("MULTIPLY", aroundInset, brokenWear), color, warmth)

            location = nodes.new("ShaderNodeSeparateXYZ")
            normal = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Position"], location.inputs[0])
            links.new(position.outputs["Normal"], normal.inputs[0])
            left = Range(normal.outputs["X"], -.78, -.24, 1, 0)
            along = location.outputs["Y"]
            height = location.outputs["Z"]
            wrist = Math("MULTIPLY", Range(along, -.089, -.042), Range(along, .064, .120, 1, 0))
            heel = Range(along, -.093, -.041, 1, 0)

            streaks = Noise(56, 2, (1.65, .22, 2.65))
            mottling = Noise(24, 3, (1.38, .43, 1.76))
            agedCoat = Math("ADD", Math("MULTIPLY", streaks, .56), Math("MULTIPLY", mottling, .44))
            brokenSheen = Range(agedCoat, .33, .68, .45, 1)
            grime = Range(agedCoat, .38, .66, 1, .66)
            wornDark = Ramp(grain, (.023, .020, .017), (.048, .043, .036), .24, .79)
            polishedWood = Ramp(grain, (.222, .209, .187), (.354, .335, .301), .26, .75)

            # The left wrist has a dark pocket behind the burnished turn.
            embedded = Math("MULTIPLY", Range(along, -.046, .002, 1, 0),
                            Range(height, -.097, -.066, 1, 0))
            wristDull = Math("MULTIPLY", Math("MULTIPLY", left, wrist),
                             Math("MULTIPLY", embedded, .87))
            turn = Math("MULTIPLY", Range(along, -.025, .004), Range(along, .037, .098, 1, 0))
            exposedTurn = Math("MULTIPLY", wrist, Math("MULTIPLY", turn,
                               Math("ADD", .43, Math("MULTIPLY", left, .39))))

            # The high part of the left heel retains a mottled coat above the
            # darker wood. The right face has a narrower satin highlight.
            upperHeel = Range(height, -.089, -.024)
            towardNeck = Range(along, -.206, -.117)
            leftHeel = Math("MULTIPLY", left, Math("MULTIPLY", upperHeel, towardNeck))
            rightHeel = Math("MULTIPLY", Math("SUBTRACT", 1, left), Range(height, -.059, -.012))
            retainedCoat = Math("SUBTRACT", .105, Math("MULTIPLY", left, .055))
            heelCoat = Math("MULTIPLY", heel, Math("ADD", retainedCoat, Math("ADD",
                                  Math("MULTIPLY", leftHeel, .80), Math("MULTIPLY", rightHeel, .27))))
            polish = Math("MULTIPLY", Math("ADD", exposedTurn, heelCoat), brokenSheen)
            polish = Math("MULTIPLY", polish, Math("SUBTRACT", 1, Math("MULTIPLY", aroundInset, .72)))
            darkened = Math("MULTIPLY", wristDull, grime)
            color = MixColor(darkened, color, wornDark)
            satin = Math("MULTIPLY", Math("MULTIPLY", wrist, Math("SUBTRACT", 1, left)),
                         Math("MULTIPLY", Range(along, -.061, -.021), Range(along, -.021, -.002, .39, 0)))
            satinWood = Ramp(grain, (.171, .159, .144), (.241, .224, .203), .25, .75)
            color = MixColor(satin, color, satinWood)
            color = MixColor(Math("MINIMUM", polish, .91), color, polishedWood)
            # Scattered scratches in the surviving coat follow the grain and
            # end where the lacquer has already worn through.
            scratchNoise = Noise(181, 2, (2.2, .105, 1.95))
            lacquerCuts = Math("MULTIPLY", Range(scratchNoise, .61, .76),
                                Math("MULTIPLY", leftHeel, Range(mottling, .37, .64, .10, .65)))
            color = MixColor(lacquerCuts, color, wornDark)
            rough = Math("SUBTRACT", rough, Math("MULTIPLY", polish, .33))
            rough = Math("ADD", rough, Math("MULTIPLY", darkened, .13))
            rough = Math("SUBTRACT", rough, Math("MULTIPLY", satin, .10))
            rough = Math("ADD", rough, Math("MULTIPLY", lacquerCuts, .11))
            rough = Math("MAXIMUM", rough, .24)
        bump.inputs["Strength"].default_value = .27
        links.new(Math("ADD", Math("MULTIPLY", grain, .72), Math("MULTIPLY", micro, .28)), bump.inputs["Height"])
        metalness = Math("MULTIPLY", coarse, 0)
    else:
        # Use the actual exterior edges for the baked normals and interrupt the
        # exposed steel with oxide that follows the handling and polishing marks.
        bevel = nodes.new("ShaderNodeBevel")
        bevel.samples = 6
        bevel.inputs["Radius"].default_value = bevelRadius
        links.new(bevel.outputs["Normal"], bump.inputs["Normal"])
        agreement = nodes.new("ShaderNodeVectorMath")
        agreement.operation = "DOT_PRODUCT"
        links.new(position.outputs["Normal"], agreement.inputs[0])
        links.new(bevel.outputs["Normal"], agreement.inputs[1])
        bevelMask = Range(agreement.outputs["Value"], .915, .9985, 1, 0)
        convex = Range(position.outputs["Pointiness"], .484, .522, .15, 1)
        raised = Range(position.outputs["Pointiness"], .506, .551)
        contour = Math("MAXIMUM", Math("MULTIPLY", bevelMask, convex), Math("MULTIPLY", raised, .62))

        patina = Noise(26, 3, (1.35, .71, 1.4))
        patch = Noise(64, 2, (1.5, .52, 2.1))
        machining = Noise(316, 2, (1.5, .077, 3.0) if name != "FinSteel" else (2.2, .48, 2.2))
        scratchSeeds = Noise(121, 2, (2.3, .052, 2.9))
        scratch = Math("MULTIPLY", Range(scratchSeeds, .60, .76), Range(patch, .34, .65, .12, .86))
        pits = nodes.new("ShaderNodeTexVoronoi")
        pits.voronoi_dimensions = "3D"
        pits.inputs["Scale"].default_value = 570
        links.new(position.outputs["Position"], pits.inputs["Vector"])
        pitting = Math("MULTIPLY", Range(pits.outputs["Distance"], .090, .235, 1, 0),
                       Range(patina, .39, .71, .16, .9))
        exposed = Math("MULTIPLY", contour, Range(patch, .29, .69, .35, .88))
        burnish = Math("MINIMUM", .84, Math("ADD", exposed, Math("MULTIPLY", scratch, .31)))
        stain = Math("ADD", Math("MULTIPLY", patina, .71), Math("MULTIPLY", patch, .29))
        bluing = Ramp(stain, tuple(channel * .77 for channel in dark),
                      tuple(channel * 1.41 for channel in dark), .27, .78)
        polished = Ramp(machining, tuple(channel * .68 for channel in light), light, .30, .73)
        color = MixColor(burnish, bluing, polished)
        darkPits = Ramp(pitting, (1, 1, 1), (.55, .57, .59), .10, 1)
        shade = nodes.new("ShaderNodeMixRGB")
        shade.blend_type = "MULTIPLY"
        shade.inputs[0].default_value = 1
        links.new(color, shade.inputs[1])
        links.new(darkPits, shade.inputs[2])
        color = shade.outputs[0]

        rough = Math("ADD", roughness, Range(stain, .28, .75, -.067, .072))
        rough = Math("ADD", rough, Math("MULTIPLY", pitting, .11))
        rough = Math("SUBTRACT", rough, Math("MULTIPLY", burnish, .153))
        height = Math("ADD", Math("MULTIPLY", machining, .62), Math("MULTIPLY", scratch, .13))
        height = Math("SUBTRACT", height, Math("MULTIPLY", pitting, .46))
        bump.inputs["Strength"].default_value = .36
        links.new(height, bump.inputs["Height"])


        # Bluing absorbs some diffuse light at the surface. Exposed and polished
        # patches approach bare metal as their roughness falls.
        metalness = Math("SUBTRACT", Math("ADD", metalness, Math("MULTIPLY", burnish, .94 - metalness)),
                         Math("MULTIPLY", pitting, .044))
        if name == "HopperOuterSheetSteel":
            # From the right side, the exposed back of this sheet has the
            # dark finish of the hopper interior and a bright worn edge.
            orientation = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Normal"], orientation.inputs[0])
            inward = Range(orientation.outputs["X"], .18, .86)
            innerOxide = Math("MULTIPLY", inward, Math("SUBTRACT", 1, Math("MULTIPLY", burnish, .86)))
            oxide = nodes.new("ShaderNodeMixRGB")
            oxide.blend_type = "MULTIPLY"
            links.new(innerOxide, oxide.inputs[0])
            links.new(color, oxide.inputs[1])
            oxide.inputs[2].default_value = (.37, .39, .36, 1)
            color = oxide.outputs[0]
            rough = Math("ADD", rough, Math("MULTIPLY", innerOxide, .026))
        if name in ("ReceiverSteel", "ContactSteel", "TubeSteel"):
            location = nodes.new("ShaderNodeSeparateXYZ")
            orientation = nodes.new("ShaderNodeSeparateXYZ")
            links.new(position.outputs["Position"], location.inputs[0])
            links.new(position.outputs["Normal"], orientation.inputs[0])
            if name == "ReceiverSteel":
                # The rear cover retains more of its oxide than the worn side rails.
                rear = Range(location.outputs["Y"], .083, .248, 1, 0)
                cover = Math("MAXIMUM", Range(orientation.outputs["Z"], .34, .87),
                             Range(orientation.outputs["Y"], -.92, -.46, 1, 0))
                retained = Math("MULTIPLY", Math("MULTIPLY", rear, cover), Math("SUBTRACT", 1, burnish))
                oxide = nodes.new("ShaderNodeMixRGB")
                oxide.blend_type = "MULTIPLY"
                links.new(retained, oxide.inputs[0])
                links.new(color, oxide.inputs[1])
                oxide.inputs[2].default_value = (.52, .60, .67, 1)
                color = oxide.outputs[0]
                rough = Math("ADD", rough, Math("MULTIPLY", retained, .038))
                metalness = Math("ADD", metalness, Math("MULTIPLY", retained, .089))

            # The NAM left receiver flats keep a darker oxide between the polished edges.
            side = Range(orientation.outputs["X"], -.89, -.29, 1, 0)
            height = Range(location.outputs["Z"], -.019, .007)
            back = Range(location.outputs["Y"], .091, .120)
            front = Range(location.outputs["Y"], .350, .385, 1, 0)
            receiver = Math("MULTIPLY", Math("MULTIPLY", height, back), front)
            remainingOxide = Math("SUBTRACT", 1, Math("MULTIPLY", burnish, .48))
            coverage = Math("MULTIPLY", Math("MULTIPLY", side, receiver), remainingOxide)
            sideOxide = nodes.new("ShaderNodeMixRGB")
            sideOxide.blend_type = "MULTIPLY"
            links.new(coverage, sideOxide.inputs[0])
            links.new(color, sideOxide.inputs[1])
            sideOxide.inputs[2].default_value = (
                (.39, .40, .413, 1) if name == "ReceiverSteel" else (.51, .52, .53, 1)
            )
            color = sideOxide.outputs[0]

    links.new(color, shader.inputs["Base Color"])
    links.new(rough, shader.inputs["Roughness"])
    links.new(bump.outputs["Normal"], shader.inputs["Normal"])
    links.new(metalness, shader.inputs["Metallic"])

    occlusion = nodes.new("ShaderNodeAmbientOcclusion")
    occlusion.samples = 12 if isWood else 32
    occlusion.inputs["Distance"].default_value = .034 if isWood else .024
    channels = nodes.new("ShaderNodeCombineColor")
    channels.mode = "RGB"
    aoFloor = .24 if isWood else .29
    links.new(Math("ADD", aoFloor, Math("MULTIPLY", occlusion.outputs["AO"], 1 - aoFloor)), channels.inputs["Red"])
    links.new(rough, channels.inputs["Green"])
    links.new(metalness, channels.inputs["Blue"])
    return material, output, shader, color, channels.outputs[0]


def BakeMaps(name, model, size, folder, sources):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 12
    scene.render.threads_mode = "FIXED"
    scene.render.threads = min(10, os.cpu_count() or 4)
    for channel, bakeType, colorSpace in (("Base", "EMIT", "sRGB"), ("Normal", "NORMAL", "Non-Color"),
                                          ("Orm", "EMIT", "Non-Color")):
        image = bpy.data.images.new(f"Texture_{name}Exterior{channel}", width=size, height=size,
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


def NodeSchema(baseline):
    nodes = [{key: value for key, value in item.items() if key != "meshes"} for item in baseline["nodes"]]
    for node in nodes:
        if node["name"] == "fpsOperatingHandleContact":
            node["t"] = [-.044, .054, -.158]
        if node["name"] == "sight":
            node["t"] = [.019, .094, -.2022]
    nodes.append(dict(name="hopperFollower", parent=1, t=[-.044, .072, -.388], r=[0, 0, 0], joint=True))
    nodes.append(dict(name="hopperSeat", parent=1, t=[-.071, .023, -.325], r=[0, 0, 0]))
    nodes.append(dict(name="ejection", parent=1, t=[.034, .0585, -.264], r=[0, 0, 0]))
    return nodes


def PreviewRig():
    scene = bpy.context.scene
    scene.world = bpy.data.worlds.new("FinishStudioWorld")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (.55, .56, .58, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = .35
    studio = bpy.data.collections.new("ReferenceStudio")
    scene.collection.children.link(studio)
    target = Vector((0, .300, .018))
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


def Bake(*, size=2048):
    name = "Type11"
    path = SourcePath()
    path.parent.mkdir(parents=True, exist_ok=True)
    maps = path.parent / "Bakes"
    maps.mkdir(exist_ok=True)
    baseline = ReadBaseline()
    bpy.ops.wm.read_homefile(use_factory_startup=True, use_empty=True)
    scene = bpy.context.scene
    scene["BlenderMcpTask"] = "Type11Exterior20261128"
    scene["GameBaseline"] = BASE_REV
    model = bpy.data.collections.new(REST_POSE)
    scene.collection.children.link(model)
    model["AssetId"] = name
    schema = NodeSchema(baseline)
    model["TzmNodes"] = json.dumps(schema)
    exterior = Exterior(model, schema)
    PrepareType11(exterior, baseline)
    sources = [Surface(key) for key in SURFACES]
    objects = sorted(model.objects, key=lambda obj: obj.name)
    for item in objects:
        item.data.materials.append(bpy.data.materials[item["FinishSurface"]])
    bpy.context.view_layer.update()
    atlas = AssignAtlasUvs(objects)
    # The atlas proxy provides both shading and occlusion during baking.
    # Hide the corresponding editable objects so surfaces do not occlude themselves.
    for item in objects:
        item.hide_render = True
    BakeMaps(name, atlas, size, maps, sources)
    for item in objects:
        item.hide_render = False
    PreviewRig()
    bpy.ops.wm.save_as_mainfile(filepath=str(path), compress=True)
    return {"asset": name, "blend": str(path), "maps": str(maps), "objects": len(objects)}
