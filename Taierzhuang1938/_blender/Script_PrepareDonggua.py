
"""Prepare Donggua's battle-worn mesh in Blender's metre-scale bind space."""

from collections import Counter
import json
from pathlib import Path
from random import Random
from math import cos, sin, tau
import subprocess
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


def Smooth(low, high, value):
    fraction = np.clip((value - low) / (high - low), 0, 1)
    return fraction * fraction * (3 - 2 * fraction)


def Positions(mesh):
    return np.array([tuple(mesh.matrix_world @ v.co) for v in mesh.data.vertices], dtype=np.float32)


def Components(points, triangles):
    # Import splits corners at UV/normal seams. Work on welded positions so the
    # material classification and the skin both agree on those seams.
    _, inverse = np.unique(np.rint(points * 100000).astype(np.int32), axis=0, return_inverse=True)
    parent = np.arange(inverse.max() + 1, dtype=np.int32)
    def Root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    pairs = np.concatenate((triangles[:, :2], triangles[:, 1:]))
    for a, b in inverse[pairs]:
        a, b = Root(a), Root(b)
        if a != b:
            parent[b] = a
    labels = np.array([Root(i) for i in range(len(parent))])[inverse]
    return inverse, labels


CLOTH, FACE, CAP, HAND_L, HAND_R, FOOT_L, FOOT_R = range(7)


def Regions(points, labels):
    result = np.zeros(len(points), dtype=np.uint8)
    for label in np.unique(labels):
        mask = labels == label
        part = points[mask]
        lo, hi = part.min(axis=0), part.max(axis=0)
        if lo[2] >= 1.64:
            region = CAP if len(part) > 50 or lo[2] > 1.705 else FACE
        elif lo[2] >= 1.40 and max(abs(lo[0]), abs(hi[0])) < .13:
            region = FACE
        elif lo[0] > .60 and lo[2] > 1.33 and hi[2] < 1.45:
            region = HAND_L
        elif hi[0] < -.60 and lo[2] > 1.33 and hi[2] < 1.45:
            region = HAND_R
        elif hi[2] < .23 and lo[0] > .08:
            region = FOOT_L
        elif hi[2] < .23 and hi[0] < -.08:
            region = FOOT_R
        else:
            region = CLOTH
        result[mask] = region
    return result


def Geometry(mesh):
    data = mesh.data
    data.calc_loop_triangles()
    tri = np.array([t.vertices[:] for t in data.loop_triangles], dtype=np.int32)
    points = Positions(mesh)
    welded, labels = Components(points, tri)
    return points, tri, welded, Regions(points, labels)


def ImportMesh(file):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(file))
    objects = set(bpy.data.objects) - before
    mesh = max((ob for ob in objects if ob.type == 'MESH'), key=lambda ob: len(ob.data.vertices))
    return mesh, objects


def SculptFace(mesh, points, region):
    x, y, z = points.T
    mask = region == FACE
    front = 1 - Smooth(-.075, -.034, y)
    lower = np.exp(-((z - 1.585) / .042)**2)
    jaw = np.exp(-((np.abs(x) - .055) / .034)**2)
    shaped = points.copy()
    shaped[:, 0] = x * (1 - mask * .046 * lower * jaw * (1 - Smooth(.01, .055, y)))
    # Preserve the reference's narrow nasal bridge, lower lid and defined
    # philtrum. The map samples the pre-sculpt surface and stays registered.
    bridge = .0025 * np.exp(-(x / .014)**2 - ((z - 1.653) / .033)**2)
    brow = .0012 * np.exp(-((np.abs(x) - .032) / .022)**2 - ((z - 1.704) / .008)**2)
    lip = .0015 * np.exp(-(x / .023)**2 - ((z - 1.612) / .007)**2)
    eyeLid = .0010 * np.exp(-((np.abs(x) - .034) / .020)**2 - ((z - 1.681) / .0045)**2)
    shaped[:, 1] = y - mask * front * (bridge + brow + lip + eyeLid)
    for vertex, point in zip(mesh.data.vertices, shaped):
        vertex.co = point
    mesh.data.update()


def NearestSkin(point, normal, tree, polygons, coords, weights):
    hit, hitNormal, face, distance = tree.find_nearest(point)
    if hit is None:
        raise RuntimeError(f'Unbound position {tuple(point)}')
    if normal.dot(hitNormal) < .38:
        hits = tree.find_nearest_range(point, distance + .013)
        hit, _, face, distance = min(hits, key=lambda entry:
            entry[3] + .008 * (1 - normal.dot(entry[1])))
    ids = polygons[face]
    a, b, c = coords[ids]
    v0, v1, v2 = b-a, c-a, np.asarray(hit)-a
    d00, d01, d11 = np.dot(v0,v0), np.dot(v0,v1), np.dot(v1,v1)
    divisor = d00*d11-d01*d01
    if divisor < 1e-17:
        return weights[ids[np.argmin(np.linalg.norm(coords[ids]-hit, axis=1))]].copy(), distance
    d20, d21 = np.dot(v2,v0), np.dot(v2,v1)
    beta = (d11*d20-d01*d21) / divisor
    gamma = (d00*d21-d01*d20) / divisor
    factors = np.maximum([1-beta-gamma, beta, gamma], 0)
    factors /= factors.sum()
    return factors @ weights[ids], distance


def TransferSkin(target, points, welded, region, donor, armature):
    bank = {bone.name: i for i, bone in enumerate(armature.data.bones)}
    sourcePoints, sourceTriangles, _, sourceRegions = Geometry(donor)
    groups = [bank.get(group.name) for group in donor.vertex_groups]
    source = np.zeros((len(sourcePoints), len(bank)), dtype=np.float32)
    for vertex in donor.data.vertices:
        for entry in vertex.groups:
            index = groups[entry.group]
            if index is not None:
                source[vertex.index, index] = entry.weight

    # Separate the shirt from the palms, fingers and sandals during transfer.
    # A skin sample on the nearest cuff would otherwise bridge a skin seam.
    coords = [Vector(point) for point in sourcePoints]
    donorFaces = {reg: sourceTriangles[sourceRegions[sourceTriangles[:, 0]] == reg] for reg in np.unique(sourceRegions)}
    trees = {reg: BVHTree.FromPolygons(coords, faces, all_triangles=True) for reg, faces in donorFaces.items()}
    _, first = np.unique(welded, return_index=True)
    # Centre an anatomical weight field around the pelvis and lumbar joints.
    # Trouser loads fade gradually over the hips. The front/back coat hem
    # takes less thigh influence, so extreme flexion cannot pull a whole flap.
    x, y, z = points[first].T
    frontHem = Smooth(.103, .174, np.abs(y - .002))
    hemLimit = 1 - .52 * frontHem * Smooth(.794, .856, z)
    # The inseam is pinned to the pelvis across both legs. Each thigh only
    # takes over beyond the fold, with enough lateral room to bend or sit.
    crossCrotch = Smooth(.643, .730, z)
    sideLeg = 1 - crossCrotch * (1 - Smooth(.012, .159, np.abs(x)))
    thigh = (1 - Smooth(.625, .929, z)) * sideLeg * hemLimit
    lumbar = Smooth(.862, 1.172, z)
    chest = Smooth(1.006, 1.278, z)
    corrected = np.zeros((len(first), len(bank)), dtype=np.float32)
    corrected[:, bank['LeftUpLeg']] = thigh * (x >= 0)
    corrected[:, bank['RightUpLeg']] = thigh * (x < 0)
    corrected[:, bank['Hips']] = (1 - thigh) * (1 - lumbar)
    corrected[:, bank['Spine']] = (1 - thigh) * lumbar * (1 - chest)
    corrected[:, bank['Spine1']] = (1 - thigh) * lumbar * chest
    waist = (region[first] == CLOTH) * Smooth(.602, .738, z) * (1 - Smooth(1.185, 1.305, z))
    waist *= 1 - Smooth(.245, .305, np.abs(x))
    head = Smooth(1.496, 1.561, z - .033 * Smooth(-.074, .065, y))
    neck = Smooth(1.454, 1.514, z)

    result = []
    distances = []
    for k, i in enumerate(first):
        reg = region[i]
        if reg == CAP:
            values = np.zeros(len(bank))
            values[bank['Head']] = 1
        elif reg == FACE:
            values = np.zeros(len(bank))
            values[bank['Head']] = head[k]
            values[bank['Neck']] = (1-head[k]) * neck[k]
            values[bank['Spine2']] = (1-head[k]) * (1-neck[k])
        else:
            normal = target.data.vertices[i].normal
            point = Vector(points[i])
            values, distance = NearestSkin(point, normal, trees[reg], donorFaces[reg], sourcePoints, source)
            if values.sum() < .999:
                raise RuntimeError(f'Invalid source skin at {tuple(point)}: {values.sum()}')
            distances.append(distance)
            values = values * (1 - waist[k]) + corrected[k] * waist[k]
        order = np.argsort(-values, kind='stable')[:4]
        active = order[values[order] > 0.0001]
        result.append((active, values[active] / values[active].sum()))

    byBone = [target.vertex_groups.new(name=name) for name in bank]
    for i, group in enumerate(welded):
        ids, weights = result[group]
        for index, weight in zip(ids, weights):
            byBone[index].add([i], weight, 'REPLACE')
    print('Transfer distance P95/max m', np.quantile(distances, .95), max(distances))
    print('Welded skin positions', len(first), 'waist transitions', np.count_nonzero(waist > .01))


def RefineTornPocket(target, points, materials):
    # Fit the original outer cloth around the tear. Keeping the x/z layout
    # also keeps the side of every UV seam attached to the same surface.
    x,y,z=points.T
    u,v=(x-.127)/.047,(z-1.218)/.054
    radius=np.hypot(u,v)
    front=(materials==CLOTH)&(y<-.036)&(y>-.145)
    around=front&(radius>.84)&(radius<1.41)
    basis=np.column_stack((np.ones(len(x)),u,v,u*u,u*v,v*v))
    if np.count_nonzero(around)<30:
        raise RuntimeError('Chest pocket tear is outside the expected bind surface')
    fit,*_=np.linalg.lstsq(basis[around],y[around],rcond=None)
    spread=1-Smooth(.52,1.10,radius)
    # Two small depressions give the hand-shaped frayed rim a few mm of depth.
    nick=.0027*np.exp(-((u+.18)/.47)**2-((v+.01)/.10)**2)
    nick+=.0014*np.exp(-((u-.04)/.36)**2-((v+.38)/.092)**2)
    surface=basis@fit+nick
    corrected=points.copy()
    corrected[:,1]+=np.clip(surface-y,-.026,.026)*spread
    inverse=target.matrix_world.inverted()
    core=front&(spread>0)
    for i in np.flatnonzero(core):
        target.data.vertices[i].co=inverse@Vector(corrected[i])
    target.data.update()
    normals=[entry.vector.copy() for entry in target.data.corner_normals]
    slopeX=(fit[1]+2*fit[3]*u+fit[4]*v)/.047
    slopeZ=(fit[2]+fit[4]*u+2*fit[5]*v)/.054
    for loop in target.data.loops:
        i=loop.vertex_index
        if i<len(points) and core[i]:
            clean=Vector((slopeX[i],-1,slopeZ[i])).normalized()
            normals[loop.index]=normals[loop.index].lerp(clean,.83*spread[i]).normalized()
    target.data.normals_split_custom_set(normals)
    target.data.update()


def AddFrayedYarn(target, points, materialRegions):
    """Model the loose yarn at sleeve openings and the lower jacket edge."""
    rng = Random(703421)
    x,y,z = points.T
    candidates = np.flatnonzero(materialRegions == CLOTH)
    cuffs = [candidates[(side*x[candidates] > .704) & (z[candidates] > 1.341) & (z[candidates] < 1.493)]
             for side in (-1,1)]
    outerHem = (np.abs(y[candidates]) > .119) | (np.abs(x[candidates]) > .186)
    hem = candidates[(z[candidates] > .834) & (z[candidates] < .887) & outerHem]
    if min(len(hem),*(len(cuff) for cuff in cuffs)) < 20:
        raise RuntimeError('Missing cuff or hem edge for yarn anchors')

    basePosition = []
    faces = []
    uv = []
    roots = []
    used = set()
    regionEdge = (cuffs[0], cuffs[1], hem)
    for part, count in enumerate((21,23,42)):
        pool = sorted(regionEdge[part],key=lambda i:(-abs(x[i]) if part<2 else z[i]))[:120]
        rng.shuffle(pool)
        picked = 0
        for i in pool:
            key = tuple(np.rint(points[i]*620))
            if key in used:
                continue
            used.add(key)
            point = Vector(points[i])
            surface = target.data.vertices[i].normal
            outgoing = Vector(((-1 if part==0 else 1) if part<2 else 0,0,-.16 if part<2 else -1))
            outgoing += surface*.37
            outgoing += Vector((rng.uniform(-.15,.15),rng.uniform(-.39,.39),rng.uniform(-.19,.33)))
            outgoing.normalize()
            roll = Vector((0,1,0)).cross(outgoing).normalized()
            cross = outgoing.cross(roll).normalized()
            length = rng.uniform(.003,.016) if picked%5 else rng.uniform(.013,.024)
            radius = rng.uniform(.00015,.00037)
            phase = rng.uniform(0,tau)
            pigment = rng.uniform(4058,4080)
            first = len(basePosition)
            for ring in range(5):
                t = ring/4
                bend = sin(t*3.9+phase)-sin(phase)
                center = point + outgoing*(t*length-.0004)
                center += roll*(bend*.14*length*t) + Vector((0,0,-1))*(.26*length*t*t)
                for side in range(4):
                    angle=tau*side/4+phase
                    radial=cos(angle)*roll+sin(angle)*cross
                    basePosition.append(tuple(center+radial*radius*(1-.86*t)))
                    uv.append(((pigment+side*.73)/4096,1-(1450+105*t)/4096))
                    roots.append(int(i))
            for ring in range(4):
                for side in range(4):
                    a=first+4*ring+side
                    b=first+4*ring+(side+1)%4
                    faces.append((a,b,b+4,a+4))
            picked += 1
            if picked==count:
                break

    # Joining a temporary object keeps the original mesh UVs and the existing
    # mesh's armature modifier. Each strand uses the same skin as its root.
    world = target.matrix_world.copy()
    inverse = world.inverted()
    yarn = bpy.data.meshes.new('Loose Cotton Yarn')
    yarn.from_pydata([inverse @ Vector(p) for p in basePosition],[],faces)
    yarn.update()
    yarn.materials.append(target.data.materials[0])
    texture = yarn.uv_layers.new(name=target.data.uv_layers.active.name)
    for loop in yarn.loops:
        texture.uv[loop.index].vector = uv[loop.vertex_index]
    fibers = bpy.data.objects.new('Loose Cotton Yarn',yarn)
    bpy.context.scene.collection.objects.link(fibers)
    fibers.matrix_world=world
    groups=[fibers.vertex_groups.new(name=g.name) for g in target.vertex_groups]
    for number, Root in enumerate(roots):
        for weight in target.data.vertices[Root].groups:
            groups[weight.group].add([number],weight.weight,'REPLACE')
    for polygon in yarn.polygons:
        polygon.use_smooth=True
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    fibers.select_set(True)
    target.hide_set(False)
    target.select_set(True)
    bpy.context.view_layer.objects.active=target
    bpy.ops.object.join()
    print('Frayed cotton yarn strands',len(roots)//20)


def Prepare(job):
    scene = bpy.context.scene
    objectsBefore = set(bpy.data.objects)
    donor, donorObjects = ImportMesh(job['donor'])
    armature, = [obj for obj in donorObjects if obj.type == 'ARMATURE']
    target, targetObjects = ImportMesh(job['body'])
    target.name = 'Donggua'
    target.data.name = 'Donggua'
    bpy.context.view_layer.update()
    if not np.allclose(np.asarray(target.matrix_world), np.identity(4), atol=1e-6):
        raise RuntimeError('The battle-worn mesh must be in metre-scale review coordinates')
    points, triangles, welded, region = Geometry(target)
    totals = Counter(region)
    if len(totals) != 7 or totals[FACE] < 8000 or totals[CLOTH] < 12000:
        raise RuntimeError(f'Incomplete body parts {totals}')
    print('Surface vertices by material region', sorted(totals.items()))

    folder = Path(job['scratch'])
    folder.mkdir(parents=True, exist_ok=True)
    data = target.data
    normals = np.array([tuple(v.normal) for v in data.vertices], dtype=np.float32)
    uvData = data.uv_layers.active.uv
    uv = np.array([[tuple(uvData[i].vector) for i in t.loops] for t in data.loop_triangles], dtype=np.float32)
    np.savez_compressed(folder/'Surface.npz', points=points, triangles=triangles, uv=uv, region=region, normals=normals)
    mat = data.materials[0]
    normal = next(node for node in mat.node_tree.nodes if node.type == 'NORMAL_MAP')
    sourceNormal = normal.inputs['Color'].links[0].from_node.image
    (folder / 'SourceNormal.png').write_bytes(sourceNormal.packed_file.data)

    TransferSkin(target, points, welded, region, donor, armature)
    SculptFace(target, points, region)
    RefineTornPocket(target, points, region)
    AddFrayedYarn(target, points, region)
    target.parent = armature
    target.matrix_world = Matrix.Identity(4)
    modifier = target.modifiers.new('Donggua skin', 'ARMATURE')
    modifier.object = armature
    # Runtime glTF uses linear blend skinning. Review the same deformation.
    modifier.use_deform_preserve_volume = False
    donor.hide_render = True
    donor.hide_set(True)
    keep = {'Donggua': target, 'Armature': armature}
    for ob in (target, armature):
        ob['dongguaReviewTake'] = 'After'
    if job.get('standalone'):
        armatureWorld = armature.matrix_world.copy()
        armature.parent = None
        armature.matrix_world = armatureWorld
        bpy.context.view_layer.update()
        target.matrix_world = Matrix.Identity(4)
        for ob in objectsBefore | donorObjects | targetObjects:
            if ob not in keep.values() and ob.name in bpy.data.objects:
                bpy.data.objects.remove(ob, do_unlink=True)
        if job.get('task'):
            scene['BlenderMcpTask'] = job['task']
    bpy.context.view_layer.update()
    return keep


def MaterialImages(material):
    shader=next(node for node in material.node_tree.nodes if node.type=='BSDF_PRINCIPLED')
    normal=shader.inputs['Normal'].links[0].from_node
    channels=shader.inputs['Roughness'].links[0].from_node
    return (
        ('BaseColor',shader.inputs['Base Color'].links[0].from_node),
        ('Roughness',channels.inputs[0].links[0].from_node),
        ('Normal',normal.inputs['Color'].links[0].from_node),
    ),normal


def SaveSource(job, objects):
    folder = Path(job['scratch'])
    target, armature = objects['Donggua'], objects['Armature']
    mat = target.data.materials[0]
    mat.name = 'M_DongguaBattleworn'
    images,normal = MaterialImages(mat)
    for name,node in images:
        image = bpy.data.images.load(str(folder/f'Texture_Donggua{name}.png'), check_existing=False)
        if name != 'BaseColor':
            image.colorspace_settings.name = 'Non-Color'
        image.pack()
        node.image = image
    normal.inputs['Strength'].default_value = .92

    for ob in bpy.context.view_layer.objects:
        ob.select_set(False)
    for ob in (target, armature):
        ob.hide_set(False)
        ob.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.context.view_layer.update()
    out = Path(job['rigged'])
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out), use_selection=True, export_format='GLB',
        export_yup=True, export_animations=False, export_skins=True, export_def_bones=False,
        export_image_format='AUTO', export_all_influences=False)
    print('Rigged source', out)


def Run(job):
    objects = Prepare(job)
    subprocess.run([
        job['python'], '-X', 'utf8', job['atlasScript'],
        job['scratch'], job['weave'], job['skinSample'], '--scars',
    ], check=True)
    SaveSource(job, objects)


if __name__ == '__main__':
    settings = json.loads(Path(sys.argv[sys.argv.index('--') + 1]).read_text(encoding='utf8'))
    Run(settings)
