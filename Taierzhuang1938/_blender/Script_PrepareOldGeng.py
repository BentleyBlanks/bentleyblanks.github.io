"""Fit Old Geng's weathered sculpt to the shipped X Bot bind in Blender."""

from collections import Counter
import json
from pathlib import Path
import subprocess
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from Script_PrepareDonggua import Components, ImportMesh, NearestSkin, Positions, Smooth
from Script_OldGengFace import GUIDE, FRAME, MatchSculptNormals, RegisterFaceCharts, SculptFaceDetails
from Script_OldGengContours import FitPortraitTopology

CLOTH, FACE, LEFT_HAND, RIGHT_HAND, LEFT_FOOT, RIGHT_FOOT = range(6)
CROWN = 1.809205174446106


def Surface(mesh):
    mesh.data.calc_loop_triangles()
    triangles = np.array([triangle.vertices[:] for triangle in mesh.data.loop_triangles], dtype=np.int32)
    points = Positions(mesh)
    welded, labels = Components(points, triangles)
    region = Regions(points, labels)
    return points, triangles, welded, labels, region


def Regions(points, labels):
    region = np.full(len(points), CLOTH, np.uint8)
    for group in np.unique(labels):
        slots = np.flatnonzero(labels == group)
        lo, hi = points[slots].min(0), points[slots].max(0)
        mx = max(abs(lo[0]), abs(hi[0]))
        if lo[2] > 1.34 and mx < .123:
            region[slots] = FACE
        elif lo[2] > 1.28 and hi[2] < 1.49 and mx > .75 and min(abs(lo[0]), abs(hi[0])) > .27:
            region[slots] = LEFT_HAND if lo[0] > 0 else RIGHT_HAND
        elif hi[2] < .29 and min(abs(lo[0]), abs(hi[0])) > .05:
            region[slots] = LEFT_FOOT if lo[0] > 0 else RIGHT_FOOT
    return region


def ClearLooseFragments(target, points, triangles, labels, regions):
    # The original decimation left a few dozen disconnected grains hovering
    # around the cloth. Retain real frays and trim only detached mesh grains.
    import bmesh
    grain = np.zeros(len(points), dtype=bool)
    substantial = {i for i, count in Counter(labels).items() if count >= 650}
    coords = [Vector(point) for point in points]
    for region in np.unique(regions):
        main = (regions == region) & np.isin(labels, list(substantial))
        faces = triangles[np.all(main[triangles], axis=1)]
        tree = BVHTree.FromPolygons(coords, faces, all_triangles=True)
        for label in np.unique(labels[(regions == region) & ~main]):
            ids = np.flatnonzero(labels == label)
            areaPoints = points[ids]
            if np.ptp(areaPoints, axis=0).max(initial=0) > .017:
                continue
            _, _, _, gap = tree.find_nearest(Vector(areaPoints.mean(0)))
            if gap is not None and gap > .003 and all(
                tree.find_nearest(Vector(point))[3] > .002 for point in areaPoints[::max(1,len(areaPoints)//16)]
            ):
                grain[ids] = True
    mesh = bmesh.new()
    mesh.from_mesh(target.data)
    mesh.verts.ensure_lookup_table()
    bmesh.ops.delete(mesh, geom=[mesh.verts[i] for i in np.flatnonzero(grain)], context='VERTS')
    mesh.to_mesh(target.data)
    mesh.free()
    return np.count_nonzero(grain)


def FitSurface(target, points, region):
    fitted = points * (CROWN / points[:, 2].max())
    x, y, z = fitted.copy().T
    side = np.sign(x)
    hand = np.isin(region, (LEFT_HAND, RIGHT_HAND))
    sleeve = (region == CLOTH) * Smooth(.43, .718, abs(x))
    outwards = .011 * Smooth(.60, .90, abs(x)) + .013 * np.exp(-((abs(x)-.72)/.095)**2)
    fitted[:, 0] += side * outwards * (hand + sleeve)
    fitted[:, 2] -= (.0145 + .006 * (side > 0)) * Smooth(.47, .80, abs(x)) * (hand + sleeve)
    # The wrist is already centred over the X Bot pivot. Narrow only the palm
    # and fingers' spread so their flex axes pass through each digit's flesh.
    finger = Smooth(.731, .881, abs(x)) * hand
    fitted[:, 1] = y + finger * (-.25 * y + .008)
    foot = np.isin(region, (LEFT_FOOT, RIGHT_FOOT))
    lowerLeg = (region == CLOTH) * (1 - Smooth(.258, .475, z))
    fitted[:, 0] -= side * np.where(side > 0, .018, .029) * (foot + lowerLeg)
    sole = (1 - Smooth(.11, .275, z)) * foot
    fitted[:, 1] += sole * (-.099 * y + .027 * Smooth(-.018, .167, -y))
    fitted[:, 1] += .020 * (foot + lowerLeg) * Smooth(-.04, .095, y)
    wrapTop = Smooth(.196,.270,z) * foot
    fitted[:,0] -= .125*(x - side*.176)*wrapTop
    fitted[:,1] -= .135*(y + .014)*wrapTop
    fitted[:,2] -= .008*wrapTop
    torso = (region == CLOTH) * Smooth(.527,.795,z) * (1-Smooth(1.397,1.548,z))
    torso *= 1-Smooth(.172,.315,abs(x))
    fitted[:, 1] -= (y-.012) * torso * np.where(y > 0, .15, .105)
    # The sculpt is already elderly. Tighten the sag below the lower lid,
    # increase the separation of cheek and jaw, and soften the brow furrow.
    face = region == FACE
    front = 1 - Smooth(-.067, -.026, y)
    lower = np.exp(-((z - 1.607) / .056)**2)
    fitted[:, 0] -= .0025 * side * face * lower * Smooth(.034,.067,abs(x)) * front
    lowerLid = np.exp(-((abs(x)-.038)/.027)**4 - ((z-1.698)/.0055)**2)
    browKnot = np.exp(-(x/.018)**2-((z-1.729)/.010)**2)
    cheek = np.exp(-((abs(x)-.065)/.022)**2-((z-1.665)/.025)**2)
    fitted[:, 1] += face * front * (.0015 * browKnot - .0015 * lowerLid - .0014 * cheek)
    fitted, normalBlend = SculptFaceDetails(fitted, face)
    inverse = target.matrix_world.inverted()
    for vertex, point in zip(target.data.vertices, fitted):
        vertex.co = inverse @ Vector(point)
    target.data.update()
    MatchSculptNormals(target, fitted, normalBlend)
    return fitted


def TransferSkin(target, fitted, welded, region, donor, armature):
    bank = {bone.name: i for i, bone in enumerate(armature.data.bones)}
    source, triangles, _, _, sourceRegions = Surface(donor)
    groupToBone = [bank.get(group.name) for group in donor.vertex_groups]
    sourceWeights = np.zeros((len(source), len(bank)), dtype=np.float32)
    for vertex in donor.data.vertices:
        for influence in vertex.groups:
            index = groupToBone[influence.group]
            if index is not None:
                sourceWeights[vertex.index, index] = influence.weight

    coords = [Vector(point) for point in source]
    faces = {kind: triangles[sourceRegions[triangles[:, 0]] == kind] for kind in np.unique(sourceRegions)}
    trees = {kind: BVHTree.FromPolygons(coords, group, all_triangles=True) for kind, group in faces.items()}
    _, first = np.unique(welded, return_index=True)
    x, y, z = fitted[first].T
    # One continuous lumbar-to-hip field ties the belt, trousers, lining and
    # jacket together. Outer frayed edges inherit the matching coat panel.
    outside = np.maximum(abs(y-.010), abs(x)*.74)
    panel = Smooth(.104, .163, outside) * Smooth(.765, .883, z)
    crossLeg = 1 - Smooth(.625, .803, z) * (1 - Smooth(.022, .143, abs(x)))
    thigh = (1-Smooth(.680, 1.012, z)) * (1-.62*panel) * crossLeg
    lumbar = Smooth(.906, 1.173, z)
    spine = Smooth(1.024, 1.240, z)
    waist = Smooth(.644,.795,z) * (1-Smooth(1.128,1.256,z)) * (1-Smooth(.222,.319,abs(x)))
    waist *= (region[first] == CLOTH) * .90

    corrected = np.zeros((len(first), len(bank)), dtype=np.float32)
    corrected[:,bank['LeftUpLeg']] = thigh * (x >= 0)
    corrected[:,bank['RightUpLeg']] = thigh * (x < 0)
    corrected[:,bank['Hips']] = (1-thigh)*(1-lumbar)
    corrected[:,bank['Spine']] = (1-thigh)*lumbar*(1-spine)
    corrected[:,bank['Spine1']] = (1-thigh)*lumbar*spine

    # The chin and jaw turn with the skull. The sternum and trapezius
    # transition independently, keeping the back collar clear during turns.
    chin = Smooth(.040,.137,-y) * Smooth(1.510,1.580,z)
    head = np.maximum(Smooth(1.552,1.635,z), chin)
    neck = Smooth(1.379, 1.541, z)
    collar = Smooth(1.412, 1.516, z) * (1-Smooth(.068,.128,abs(x))) * .92
    collar *= region[first] == CLOTH
    collarNeck = Smooth(1.418, 1.592, z) * .77

    normalMatrix = target.matrix_world.to_3x3().inverted().transposed()
    result, distances = [], []
    for k, i in enumerate(first):
        kind = region[i]
        if kind == FACE:
            values = np.zeros(len(bank))
            values[bank['Head']] = head[k]
            values[bank['Neck']] = (1-head[k])*neck[k]
            values[bank['Spine2']] = (1-head[k])*(1-neck[k])
        else:
            normal = (normalMatrix @ target.data.vertices[i].normal).normalized()
            values, distance = NearestSkin(Vector(fitted[i]), normal, trees[kind], faces[kind], source, sourceWeights)
            distances.append(distance)
            values = (1-waist[k])*values + waist[k]*corrected[k]
            values *= 1-collar[k]
            values[bank['Neck']] += collar[k]*collarNeck[k]
            values[bank['Spine2']] += collar[k]*(1-collarNeck[k])
        order = np.argsort(-values, kind='stable')[:4]
        active = order[values[order] > .0001]
        if not len(active):
            raise RuntimeError(f'Weight transfer failed on Old Geng vertex {i}')
        result.append((active, values[active]/values[active].sum()))

    byBone = [target.vertex_groups.new(name=name) for name in bank]
    for i, group in enumerate(welded):
        ids, weights = result[group]
        for index, weight in zip(ids, weights):
            byBone[index].add([i], float(weight), 'REPLACE')
    print('Bind surface distance P95/max m:', np.quantile(distances, .95), max(distances))
    print('Welded positions:', len(first), 'lumbar transitions:', np.count_nonzero(waist > .01))


def ReadMaterial(material):
    shader = next(node for node in material.node_tree.nodes if node.type == 'BSDF_PRINCIPLED')
    normal = shader.inputs['Normal'].links[0].from_node
    rough = shader.inputs['Roughness'].links[0].from_node
    return {
        'BaseColor': shader.inputs['Base Color'].links[0].from_node,
        'Normal': normal.inputs['Color'].links[0].from_node,
        'Orm': rough.inputs[0].links[0].from_node,
    }, shader, normal, rough


def Prepare(job):
    scene = bpy.context.scene
    scene.view_layers[0].material_override = None
    before = set(bpy.data.objects)
    donor, donorObjects = ImportMesh(job['donor'])
    armature, = [obj for obj in donorObjects if obj.type == 'ARMATURE']
    body, imported = ImportMesh(job['body'])
    body.name = body.data.name = 'OldGeng'
    bpy.context.view_layer.update()
    if not np.allclose(np.array(body.matrix_world), np.identity(4), atol=1e-6):
        raise RuntimeError('Weathered Old Geng must be in Blender metre bind space')
    points, triangles, _, labels, region = Surface(body)
    removed = ClearLooseFragments(body, points, triangles, labels, region)
    points, triangles, welded, _, region = Surface(body)
    print('Weathered regions:', sorted(Counter(region).items()), 'detached vertices removed:', removed)
    if len(np.unique(region)) != 6:
        raise RuntimeError('Missing a Weathered Old Geng body part')
    fitted = FitSurface(body, points, region)
    # Preserve the pre-retopology UV surface. Newly tessellated faces may
    # cross old UV islands and cannot be used to re-rasterize the body atlas.
    donorCoords = fitted.copy()
    donorTriangles = triangles.copy()
    donorRegions = region.copy()
    uvLayer = body.data.uv_layers.active.uv
    donorUv = np.array([[tuple(uvLayer[i].vector) for i in tri.loops] for tri in body.data.loop_triangles],np.float32)
    donorUv[:,:,0] *= GUIDE['sourceWidth']/4096
    donorNormals = np.array([tuple(v.normal) for v in body.data.vertices],np.float32)
    FitPortraitTopology(body, GUIDE["features"], FRAME, GUIDE["shapeDepth"])
    fitted, triangles, welded, _, region = Surface(body)
    TransferSkin(body, fitted, welded, region, donor, armature)

    tmp = Path(job['scratch'])
    tmp.mkdir(parents=True, exist_ok=True)
    uvData, oldUv, charts = RegisterFaceCharts(body, fitted, triangles, region == FACE)
    normals = np.array([tuple(v.normal) for v in body.data.vertices], dtype=np.float32)
    np.savez_compressed(tmp/'Surface.npz', points=fitted, triangles=triangles, uv=uvData,
                        region=region, normals=normals, oldUv=oldUv, charts=charts, donorCoords=donorCoords, donorTriangles=donorTriangles,
                        donorRegions=donorRegions, donorUv=donorUv, donorNormals=donorNormals)
    material = body.data.materials[0]
    inputs, shader, strength, rough = ReadMaterial(material)
    for role, node in inputs.items():
        (tmp/f'Source{role}.image').write_bytes(node.image.packed_file.data)
    subprocess.run([job['python'], '-X', 'utf8', job['atlasScript'], str(tmp), job['weave'], job['portrait']], check=True)

    material.name = 'M_OldGengWeathered'
    for role, node in inputs.items():
        image = bpy.data.images.load(str(tmp/f'Texture_OldGeng{role}.png'), check_existing=False)
        if role != 'BaseColor':
            image.colorspace_settings.name = 'Non-Color'
        image.pack()
        node.image = image
    # Metallic is absent from the cloth, skin and cord.
    material.node_tree.links.remove(shader.inputs['Metallic'].links[0])
    shader.inputs['Metallic'].default_value = 0
    strength.inputs['Strength'].default_value = .92

    world = armature.matrix_world.copy()
    armature.parent = None
    armature.matrix_world = world
    body.parent = armature
    body.matrix_world = Matrix.Identity(4)
    body.modifiers.new('Old Geng X Bot', 'ARMATURE').object = armature
    for ob in before | donorObjects | imported:
        if ob not in (body, armature) and ob.name in bpy.data.objects:
            bpy.data.objects.remove(ob, do_unlink=True)
    bpy.data.orphans_purge(do_recursive=True)
    body.name = body.data.name = 'OldGeng'
    armature.name = 'Armature'
    scene['BlenderMcpTask'] = 'OldGengWeatheredReference'
    bpy.context.view_layer.update()
    for ob in bpy.context.view_layer.objects:
        ob.select_set(ob in (body, armature))
    bpy.context.view_layer.objects.active = body
    out = Path(job['rigged'])
    out.parent.mkdir(parents=True, exist_ok=True)
    version = bpy.context.preferences.filepaths.save_version
    bpy.context.preferences.filepaths.save_version = 0
    try:
        bpy.ops.wm.save_as_mainfile(filepath=job['blend'], compress=True)
    finally:
        bpy.context.preferences.filepaths.save_version = version
    bpy.ops.export_scene.gltf(filepath=str(out), use_selection=True, export_format='GLB',
        export_yup=True, export_animations=False, export_skins=True, export_def_bones=False,
        export_image_format='AUTO', export_all_influences=False)
    print('Old Geng ready', out)


if __name__ == '__main__':
    Prepare(json.loads(Path(sys.argv[sys.argv.index('--')+1]).read_text(encoding='utf-8')))
