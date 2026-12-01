"""Edit the original game mesh in Blender and export its shape in glTF vertex order."""

import hashlib
import json
import struct
import sys
from pathlib import Path

import bpy
import numpy as np


BASELINE_HASH = 'd5947eae49624bc4e822f81f3dd6ff82cebfbefa2d92cbcc15d68d0bad58f5a6'
OBJECT_NAME = 'Nier'
SHAPE_NAME = 'Weathered V7 and V2 fit'
REGION_ENDS = (16592, 25026, 27581, 30136, 31757, 33374)


def ReadBaseline(path):
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != BASELINE_HASH:
        raise ValueError('Expected the original game Model_Nier.glb from 6e0ff44db')
    jsonLength = struct.unpack_from('<I', data, 12)[0]
    doc = json.loads(data[20:20 + jsonLength])
    binary = memoryview(data)[28 + jsonLength:]
    return doc, binary


def ReadArray(doc, binary, index):
    accessor = doc['accessors'][index]
    view = doc['bufferViews'][accessor['bufferView']]
    dtype = np.dtype({5126: '<f4', 5125: '<u4', 5121: 'u1'}[accessor['componentType']])
    width = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[accessor['type']]
    stride = dtype.itemsize * width
    assert view.get('byteStride', stride) == stride
    offset = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
    return np.frombuffer(binary, dtype, accessor['count'] * width, offset).reshape(-1, width)


def Smooth(start, end, value):
    amount = np.clip((value - start) / (end - start), 0, 1)
    return amount * amount * (3 - 2 * amount)


def Bell(value, center, width):
    return np.exp(-((value-center) / width) ** 2)


def Unit(vectors):
    return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-12)


def RelaxCotton(points, triangles, cloth):
    # Weld only for evaluating the displacement. Every UV split retains
    # its own vertex, joint influences and shading information in the GLB.
    _, first, welded = np.unique(np.rint(points * 1e6).astype(np.int32), axis=0,
                                 return_index=True, return_inverse=True)
    count = len(first)
    triangle = welded[triangles]
    edges = np.vstack((triangle[:, [0, 1]], triangle[:, [1, 2]], triangle[:, [2, 0]]))
    edges = np.sort(edges, axis=1)
    edges, uses = np.unique(edges[edges[:, 0] != edges[:, 1]], axis=0, return_counts=True)
    boundary = np.zeros(count, dtype=bool)
    boundary[edges[uses == 1].ravel()] = True
    starts, ends = np.concatenate((edges, np.fliplr(edges))).T
    neighbors = np.bincount(starts, minlength=count)
    original = points[first]
    weight = (.32 * cloth[first] * (neighbors >= 4) * np.where(boundary, .20, 1))
    shifted = original.copy()
    for factor in (1, -.58, .6):
        average = np.stack([np.bincount(starts, weights=column[ends], minlength=count)
                            for column in shifted.T], axis=1)
        delta = average / np.maximum(1, neighbors[:, None]) - shifted
        limit = np.minimum(1, .0038 / np.maximum(1e-9, np.linalg.norm(delta, axis=1)))
        shifted += delta * (factor * weight * limit)[:, None]
    return (shifted - original)[welded]


def FitWeathered(points, triangles, regions):
    x, height, front = points.T
    absX = np.abs(x)
    cloth = regions == 0
    head = regions == 1
    offset = RelaxCotton(points, triangles, cloth)
    # V7 shows less bare ankle and a lower, uneven edge on the padded coat.
    trouserEnd = (1 - Smooth(.181, .315, height)) * cloth
    coatEnd = Smooth(.56, .60, height) * (1 - Smooth(.617, .711, height))
    coatEdge = np.maximum(Smooth(.10, .166, absX), Smooth(.056, .103, np.abs(front)))
    offset[:, 1] -= .024 * trouserEnd
    offset[:, 1] -= (.010 + .002 * np.sin(x * 63 + front * 27)) * coatEnd * coatEdge * cloth
    offset[:, 0] -= np.sign(x) * .0028 * Smooth(.103, .163, absX) * Bell(height, .77, .16) * cloth

    # Small corrections to the child's lid margins, nose profile, lower lip
    # and cheeks. Ellipsoidal falloffs leave the cranium, ears and neck intact.
    face = Smooth(.035, .077, front) * head
    center = x - .0006
    eyes = np.abs(center) - .0262
    lowerLids = face * Bell(eyes, 0, .012) * Bell(height, 1.1877, .0038)
    upperLids = face * Bell(eyes, 0, .014) * Bell(height, 1.1994, .0030)
    offset[:, 1] += .0009 * lowerLids - .00028 * upperLids
    cornea = face * Bell(eyes, 0, .007) * Bell(height, 1.1926, .0048)
    offset[:, 2] += .00080 * lowerLids + .00074 * upperLids + .00060 * cornea
    nose = face * Bell(center, 0, .014) * Bell(height, 1.161, .010)
    # The scan has shallow alar shelves. Cut two small, curved sockets and
    # preserve the outer nostril wall instead of darkening the whole nose.
    nostrilReach = np.abs(x + .0006) - .0101
    nostrilHeight = height - (1.1572 - .17 * nostrilReach)
    nostril = head * Smooth(.060,.081,front) * Bell(nostrilReach,0,.0049) * Bell(nostrilHeight,0,.00185)
    nostrilRim = head * Smooth(.061,.079,front) * Bell(nostrilReach,0,.0068) * Bell(nostrilHeight,.00245,.00128)
    lowerLip = face * Bell(center, 0, .016) * Bell(height, 1.1305, .004)
    mouthLine = (1.1352 - .003 * np.clip((center / .0189)**2,0,1))
    lipSeam = face * Bell(center,0,.0188) * Bell(height,mouthLine,.00145)
    cupid = face * Bell(np.abs(center),.0047,.0032) * Bell(height,1.1392,.0022)
    cheek = Smooth(.036, .068, front) * head * Bell(absX, .046, .018) * Bell(height, 1.143, .020)
    offset[:, 2] += -.0012*nose - .00090*nostril + .00025*nostrilRim
    offset[:, 2] += .00102*lowerLip - .00073*lipSeam + .00066*cupid + .0012*cheek
    offset[:, 0] += np.sign(center) * .00076 * cheek
    # Fit in the V2 portrait plane after registering the eyes and chin.
    # The previous lip seam was low and the chin-facing lobe was too full.
    lipField = face * Bell(center,0,.026) * Bell(height,1.133,.015)
    offset[:,1] += .00255*lipField + .00048*cupid
    offset[:,0] -= center*.041*lipField
    offset[:,2] += .00036*cupid - .00058*lowerLip
    lidField = face * Bell(eyes,0,.017) * Bell(height,1.193,.012)
    offset[:,1] -= .00072*lidField
    offset[:,0] += .00077*lidField
    offset[:,2] += .00052*cornea
    return points + offset


def SmoothNormals(points, edited, original, triangles, regions):
    _, welded = np.unique(np.rint(points * 1e6).astype(np.int32), axis=0, return_inverse=True)
    # Blend the change of the smooth limit surface into the authored normal.
    # The coat also uses part of the smooth limit to take the crease out of
    # scan polygons while keeping the hard edges around actual openings.
    def Average(surface):
        face = surface[triangles]
        area = np.cross(face[:, 1] - face[:, 0], face[:, 2] - face[:, 0])
        vertices = welded[triangles].ravel()
        summed = np.stack([np.bincount(vertices, np.repeat(axis, 3)) for axis in area.T], axis=1)
        return Unit(summed)[welded]

    before = Average(points)
    after = Average(edited)
    roundness = .44 * (regions == 0) * Smooth(.37, .89, np.sum(before * original, axis=1))
    result = Unit(original + after - before + roundness[:, None] * (after - original))
    x, height, depth = edited.T
    nasalWing = (regions == 1)*Smooth(.050,.070,depth)*Bell(x,0,.022)*Bell(height,1.158,.012)
    result = Unit(result + .80*nasalWing[:,None]*(after-result))
    return np.where((regions <= 1)[:, None], result, original)


def FitClothingWeights(mesh, points, regions, boneNames, sourceJoints, sourceWeights):
    x, y, front = points.T
    cloth = regions == 0
    radius = np.hypot(x / .079, (front-.002) / .088)
    collarBlend = .97 * Smooth(1.006, 1.061, y) * (1-Smooth(.73, 1.23, radius)) * cloth
    rearPanel = (1-Smooth(.036,.115,np.abs(x))) * Smooth(.057,.107,-front)
    waistBlend = .86 * Smooth(.643,.718,y) * (1-Smooth(.773,.879,y)) * rearPanel * cloth
    changed = np.flatnonzero(np.maximum(collarBlend, waistBlend) > .001)
    byName = {name: i for i, name in enumerate(boneNames)}
    dense = np.zeros((len(changed),len(boneNames)),np.float32)
    np.add.at(dense,(np.arange(len(changed))[:,None],sourceJoints[changed]),sourceWeights[changed])
    yChanged = y[changed]
    base = collarBlend[changed]
    waist = waistBlend[changed]
    dense *= (1-base-waist)[:,None]

    # The standing collar belongs to the central torso and neck. Remove the
    # abrupt Shoulder/Arm handoff from the nearest vertices of the collar lip.
    neck = .34 + .42*Smooth(1.031,1.095,yChanged)
    head = .10*Smooth(1.054,1.096,yChanged)
    dense[:,byName['Neck']] += base*neck
    dense[:,byName['Head']] += base*head
    dense[:,byName['Spine2']] += base*(1-neck-head)

    # Taper the crease above the seat along the rear coat panel. The lower
    # hem and thigh-driven trousers retain their local bend.
    hips = .73-.49*Smooth(.678,.831,yChanged)
    spine1 = .20*Smooth(.722,.858,yChanged)
    dense[:,byName['Hips']] += waist*hips
    dense[:,byName['Spine1']] += waist*spine1
    dense[:,byName['Spine']] += waist*(1-hips-spine1)
    joints, weights = sourceJoints.copy(), sourceWeights.copy()
    joints[changed] = np.argsort(-dense,axis=1,kind='stable')[:,:4]
    prepared = np.take_along_axis(dense,joints[changed],axis=1)
    weights[changed] = prepared / prepared.sum(axis=1)[:,None]

    for vertex in changed:
        original = mesh.data.vertices[vertex]
        for group in list(original.groups):
            mesh.vertex_groups[group.group].remove([int(vertex)])
        for joint, weight in zip(joints[vertex],weights[vertex]):
            if weight > 0:
                mesh.vertex_groups[boneNames[joint]].add([int(vertex)],float(weight),'REPLACE')
    assert np.allclose(weights.sum(axis=1), 1, atol=1e-5)
    return joints, weights, [int(np.count_nonzero(mask > .001)) for mask in (waistBlend,collarBlend)]


def Prepare(baseline, workDir, rebuildFit=False):
    scene = bpy.context.scene
    doc, binary = ReadBaseline(baseline)
    primitive = doc['meshes'][0]['primitives'][0]
    attributes = primitive['attributes']
    raw = ReadArray(doc, binary, attributes['POSITION'])
    points = raw[:, [0, 2, 1]].copy() * .01   # runtime X, height, forward in metres
    points[:, 1] *= -1
    regions = np.repeat(np.arange(len(REGION_ENDS)), np.diff((0, *REGION_ENDS)))
    triangles = ReadArray(doc, binary, primitive['indices']).astype(np.int32).reshape(-1, 3)
    assert len(points) == len(regions)
    assert (regions[triangles] == regions[triangles][:, :1]).all()

    mesh = next((item for item in scene.objects if item.get('NierWeatheredSource') == BASELINE_HASH), None)
    if mesh is None:
        objects = set(scene.objects)
        bpy.ops.import_scene.gltf(filepath=str(baseline), import_pack_images=True)
        mesh, = [item for item in scene.objects if item not in objects and item.type == 'MESH'
                 and len(item.data.vertices) == REGION_ENDS[-1]]
        mesh.name = OBJECT_NAME
        mesh['NierWeatheredSource'] = BASELINE_HASH
    coords = np.array([vertex.co[:] for vertex in mesh.data.vertices])
    if coords.shape != points.shape or np.max(np.abs(coords * .01 - points)) > .000002:
        raise ValueError('Imported Blender vertex order does not match the baseline GLB')

    keys = mesh.data.shape_keys
    if keys is None:
        mesh.shape_key_add(name='Dirty V4 bind', from_mix=False)
    shape = mesh.data.shape_keys.key_blocks.get(SHAPE_NAME)
    if shape is None:
        shape = mesh.shape_key_add(name=SHAPE_NAME, from_mix=False)
        rebuildFit = True
    if rebuildFit:
        edited = FitWeathered(points, triangles, regions)
        shape.data.foreach_set('co', (coords + (edited - points) * 100).ravel())
    shape.value = 1
    bpy.context.view_layer.update()
    edited = points + (np.array([vertex.co[:] for vertex in shape.data]) - coords) * .01
    oldNormals = ReadArray(doc, binary, attributes['NORMAL'])[:, [0, 2, 1]].copy()
    oldNormals[:, 1] *= -1
    normals = SmoothNormals(points, edited, oldNormals, triangles, regions)
    # Preserve the source's split-normal layout with the edited mesh in Blender.
    indices = np.asarray([loop.vertex_index for loop in mesh.data.loops])
    mesh.data.normals_split_custom_set(normals[indices].tolist())
    names = [doc['nodes'][joint]['name'] for joint in doc['skins'][0]['joints']]
    joints, weights, weightCounts = FitClothingWeights(mesh, points, regions, names,
        ReadArray(doc,binary,attributes['JOINTS_0']), ReadArray(doc,binary,attributes['WEIGHTS_0']))
    workDir.mkdir(parents=True, exist_ok=True)
    np.savez(workDir / 'NierSurface.npz', original=points, points=edited, normals=normals,
             uv=ReadArray(doc, binary, attributes['TEXCOORD_0']), triangles=triangles, regions=regions,
             joints=joints, weights=weights, weightCounts=weightCounts)
    print('Nier max vertex travel [mm] by part:',
          [round(float(np.max(np.linalg.norm((edited-points)[regions == part], axis=1))) * 1000, 3)
           for part in range(len(REGION_ENDS))])
    print('New garment weights [waist, collar]:', weightCounts)
    return mesh


def AttachAtlases(mesh, workDir):
    """Use baked atlas layers in the packed, editable Blender source project."""
    tree = mesh.data.materials[0].node_tree
    principled = next(node for node in tree.nodes if node.type == 'BSDF_PRINCIPLED')
    base = principled.inputs['Base Color'].links[0].from_node
    roughness = principled.inputs['Roughness'].links[0].from_node.inputs[0].links[0].from_node
    normal = principled.inputs['Normal'].links[0].from_node.inputs['Color'].links[0].from_node
    uv = np.load(workDir/'NierAtlasUv.npy').copy()
    uv[:,1] = 1-uv[:,1]
    indices = np.asarray([loop.vertex_index for loop in mesh.data.loops])
    atlas = mesh.data.uv_layers.get('Weathered Atlas') or mesh.data.uv_layers.new(name='Weathered Atlas')
    atlas.data.foreach_set('uv', uv[indices].ravel())
    mesh.data.uv_layers.active = atlas
    atlas.active_render = True
    for node, name, space in [(base, 'BaseColor', 'sRGB'), (roughness, 'Roughness', 'Non-Color'),
                              (normal, 'Normal', 'Non-Color')]:
        image = bpy.data.images.load(str(workDir / f'Texture_Nier_{name}.png'), check_existing=False)
        image.colorspace_settings.name = space
        image.pack()
        node.image = image
        node.label = f'Weathered Nier • {name}'
    intensity = tree.nodes.get('Nier surface specular weight')
    if intensity is None:
        intensity = tree.nodes.new('ShaderNodeMath')
        intensity.name = 'Nier surface specular weight'
        intensity.operation = 'MULTIPLY'
        intensity.inputs[1].default_value = principled.inputs['Specular IOR Level'].default_value
        tree.links.new(roughness.outputs['Alpha'],intensity.inputs[0])
        tree.links.new(intensity.outputs[0],principled.inputs['Specular IOR Level'])


if __name__ == '__main__' and '--' in sys.argv:
    baseline, workDir = (Path(path) for path in sys.argv[sys.argv.index('--') + 1:])
    if not bpy.data.filepath:
        bpy.ops.wm.read_factory_settings(use_empty=True)
    Prepare(baseline, workDir)
