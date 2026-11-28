"""Reconcile the exterior finish with the long rifle in the Lu photographs."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

import moderngl
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt
from scipy.spatial import ConvexHull, cKDTree

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit, TAIL, TailFit
from Script_HanYangUsageWear import Byte, Linear, Srgb, WOOD
from Script_HanYangWearAndEdges import (
    AtlasImage, AuthoredEdges, Bake, ConvexTurns, MODEL, PartStreams, ReadAsset, REPORT, Smoothstep,
)


BASE = '173R-20261128R40'
VERSION = '173R-20261128R41'
STOCK, HANDGUARD, FOREWOOD = WOOD
LEAF = 'Sight_LowContinuousLeaf_NoUnknownNumbers'
SEAT = 'Sight_ShallowRoundSeat'
STOCK_COAT = .36
FOREWOOD_COAT = .36
# The discrete circular profile was authored in Script_HanYangInspectionBevel.
# Reuse its vertices and UVs while increasing the exposed top transitions.
TOP_LIPS = {
    LEAF: (.00033, .00019),
    SEAT: (.00035, .00020),
}
PHOTO_NAMES = (
    'Photo_LuLengthComparison.jpg', 'Photo_LuUpperSurfaces.jpg', 'Photo_LuStockComparison.jpg',
)
VERTEX = """#version 330
in vec2 uv;
in vec3 position, normal;
in float rounded;
in vec4 tangent;
out vec4 basis;
out vec3 point, faceNormal;
out float bevel;
void main() {
    gl_Position = vec4(uv*2.-1.,0.,1.);
    point = position;
    faceNormal = normal;
    bevel = rounded;
    basis = tangent;
}
"""


def WiderTopLip(points, originalRadius, extraRadius):
    profile = np.unique(np.round(points[:, [0, 2]].astype(np.float64), 7), axis=0)
    outline = profile[ConvexHull(profile).vertices]
    edges = np.roll(outline, -1, axis=0)-outline
    edges /= np.linalg.norm(edges, axis=1)[:, None]
    outside = np.column_stack((edges[:, 1], -edges[:, 0]))
    bisector = outside+np.roll(outside, 1, axis=0)
    offset = bisector/np.einsum('ij,ij->i', bisector, outside)[:, None]
    angles = np.linspace(0, np.pi/2, 4)
    inwards = 1.-np.sin(angles)
    patterns = outline[None] - originalRadius*inwards[:, None, None]*offset
    projected = points[:, [0, 2]].astype(np.float64)
    error, nearest = cKDTree(patterns.reshape(-1, 2)).query(projected)
    assert error.max() < .000004, float(error.max())
    angleIndex, cornerIndex = np.divmod(nearest, len(outline))

    # The lower half retains the original rounded shape and its contact with
    # the wood. Fitting the top plane also preserves the slope of the leaf.
    height = points[:, 1].astype(np.float64)
    top = height > .5*(height.min()+height.max())
    flat = top & (angleIndex == 0)
    slope = np.linalg.lstsq(np.column_stack((projected[flat], np.ones(flat.sum()))),
                            height[flat], rcond=None)[0][:2]
    shift = -extraRadius*inwards[angleIndex[top], None]*offset[cornerIndex[top]]
    result = points.copy()
    result[top, 0] += shift[:, 0]
    result[top, 2] += shift[:, 1]
    result[top, 1] += shift@slope-extraRadius*(1.-np.cos(angles[angleIndex[top]]))
    assert np.array_equal(result[~top], points[~top])
    return result, top


def NarrowLeafTip(streams):
    projected = streams['POSITION']
    xMin, _, zMin = projected.min(axis=0)
    xMax, _, zMax = projected.max(axis=0)
    centre = .5*(xMin+xMax)

    def Fit(points):
        x,y,z = points.T
        along = (zMax-z)/(zMax-zMin)
        taper = .24*Smoothstep(.744,.902,along)
        return np.column_stack((centre+(x-centre)*(1.-taper),y,z))

    return ApplyFit(streams,Fit)[0]


def StoreStreams(doc, blocks, node, streams, indices, beforeStreams):
    positions, previous = streams['POSITION'], beforeStreams['POSITION']
    before = previous[indices.reshape(-1, 3)]
    after = positions[indices.reshape(-1, 3)]
    old = np.cross(before[:, 1]-before[:, 0], before[:, 2]-before[:, 0])
    new = np.cross(after[:, 1]-after[:, 0], after[:, 2]-after[:, 0])
    usable = np.linalg.norm(old, axis=1) > 1.e-12
    assert (np.einsum('ij,ij->i',old[usable],new[usable]) > 0).all(), node['name']
    primitive, = doc['meshes'][node['mesh']]['primitives']
    for name in ('POSITION','NORMAL','TANGENT'):
        array = streams[name]
        if np.array_equal(array,beforeStreams[name]):
            continue
        accessor = doc['accessors'][primitive['attributes'][name]]
        view = doc['bufferViews'][accessor['bufferView']]
        assert not accessor.get('byteOffset') and not view.get('byteStride')
        assert len(blocks[accessor['bufferView']]) == array.nbytes
        blocks[accessor['bufferView']] = array.tobytes()
        for op, key in ((np.min, 'min'), (np.max, 'max')):
            if key in accessor:
                accessor[key] = op(array, axis=0).tolist()


def Surface(name):
    if name in WOOD:
        return {STOCK: 1, HANDGUARD: 2, FOREWOOD: 3}[name]
    if name.startswith('Sight_'):
        return 4
    if name.startswith(('ButtCap_', 'ReceiverOuterCollar', 'RearOuterCover_', 'LowerPlateGuard_')):
        return 5
    if name.startswith(('FrontBand_', 'RearBand_')):
        return 6
    if name.startswith(('LongOuterSteel_', 'HY150_VisualFrontSleeve')):
        return 7
    return 8


def Draw(program, parts):
    for node, data, indices, edge in parts:
        name = node['name']
        points = data['POSITION']
        left, right = float(points[:, 0].min()), float(points[:, 0].max())
        program['across'] = ((left+right)*.5, (right-left)*.5)
        program['axial'] = (float(points[:, 2].min()), float(points[:, 2].max()))
        program['raisedRails'] = name == LEAF
        program['seatReturn'] = name == SEAT
        program['surface'] = Surface(name)
        program['seed'] = (node['mesh']*.691+.93)%31.
        yield {'uv': data['TEXCOORD_0'], 'position': points, 'normal': data['NORMAL'],
               'tangent': data['TANGENT'], 'rounded': edge}, indices


def ReduceNormal(pixels, factor, slopes=None):
    vector = pixels.astype(np.float32)/127.5-1.
    vector[:, :2] *= factor[:, None]
    if slopes is not None:
        vector[:, :2] += vector[:, 2,None]*slopes
    vector /= np.maximum(np.linalg.norm(vector, axis=1, keepdims=True), 1.e-8)
    return Byte(vector*.5+.5)


def DressWood(base, orm, normal, masks, stock):
    active = (masks[:, :, 0:3] >= 1).any(axis=2)
    polish, rubbed, edge, _ = (masks[active].astype(np.float32)/255.).T
    visibility = orm[active, 0].astype(np.float32)/255.
    sound = Smoothstep(.62,.92,visibility)
    polish *= sound
    rubbed *= Smoothstep(.47,.83,visibility)
    edge *= sound
    rgb = Linear(base[active])
    colourWeight = {'stock': .006, 'handguard': .025, 'forewood': .010}[stock]
    warm = np.array([1., .72, .388], np.float32)
    rgb *= (1.-(.267 if stock=='stock' else .060)*polish)[:, None]
    rgb += (colourWeight*rubbed+.0045*edge)[:, None]*warm
    base[active] = Byte(Srgb(rgb))
    rough = orm[active, 1].astype(np.float32)/255.
    # Old depressions retain their darker AO and rough opened fibres.
    relief = Smoothstep(.08,.30,1.-visibility)
    target = {'stock': .255, 'handguard': .346, 'forewood': .402}[stock]
    rough += (target-rough)*(.94*polish) + .024*rubbed*relief
    orm[active, 1] = Byte(np.clip(rough,.27,.82))
    normal[active] = ReduceNormal(normal[active], 1.-.40*polish-.085*rubbed)


def DressFilm(film, masks, stock):
    polish = np.asarray(Image.fromarray(masks[:, :, 0]).resize(film.shape[1::-1], Image.Resampling.BOX),
                        np.float32)/255.
    original = film[:, :, 0].astype(np.float32)/255.
    matte = Smoothstep(.12,.46,original)
    if stock:
        layer = .20*original+.252*polish*matte*(1.-.44*original)
        film[:, :, 0] = Byte(layer/STOCK_COAT)
    else:
        film[:, :, 0] = Byte(original+.45*polish*matte*(1.-original))


def DressSteel(base, orm, normal, masks, covered, slopes, panel):
    edge, satin, oxide, rail = (masks.astype(np.float32)/255.).transpose(2,0,1)
    sample = covered & (edge < .16)
    rgb = Linear(base)
    beforeLuma = rgb@np.array([.2126,.7152,.0722],np.float32)
    middle = float(np.median(beforeLuma[sample]))
    # Compress the mottling on satiny faces around the material's own
    # median. The original faint colour variation and patina are retained.
    smoother = middle+(beforeLuma-middle)*(1.-.44*satin)
    rgb *= ((smoother+.003)/(beforeLuma+.003)*(1.-.16*oxide))[:, :, None]
    rgb += (.034*edge+.024*rail)[:, :, None]*np.array([1.,1.015,1.02],np.float32)
    if panel is not None:
        rgb *= (1.-.472*panel*(1.-.63*edge))[:, :, None]
    base[:] = Byte(Srgb(rgb))
    rough, metal = orm[:, :, 1:].astype(np.float32).transpose(2,0,1)/255.
    shine = np.maximum(edge,.72*rail)
    rough += -.052*satin + .088*oxide - .148*shine
    metal = metal*(1.-.086*oxide)+(.984-metal)*(.72*shine)
    if panel is not None:
        rough += .047*panel
        metal += (.955-metal)*(.46*panel)
    orm[:, :, 1] = Byte(np.clip(rough,.195,.78))
    orm[:, :, 2] = Byte(metal)
    factor = (1.-.38*satin-.20*shine).ravel()
    normal[:] = ReduceNormal(normal.reshape(-1, 3),factor,slopes).reshape(normal.shape)


def References(archive):
    folder = archive/'Reference'
    manifest = json.loads((folder/'Data_PhotoSources.json').read_text(encoding='utf8'))['photos']
    byName = {item['local']: item for item in manifest}
    result = []
    for name in PHOTO_NAMES:
        item = byName[name]
        assert sha256((folder/name).read_bytes()).hexdigest() == item['sha256'], name
        result.append({key: item[key] for key in ('image', 'sha256', 'size')})
    return result


def Main(source, archive, output):
    assert source.resolve() != output.resolve(), 'Write the finish to a staging directory'
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    baseHash = sha256((source/MODEL).read_bytes()).hexdigest()
    assert baseHash == report['gameSha256'] and report['exteriorFinish']['version'] == BASE
    doc, blocks = ReadAsset(source/MODEL)
    before = blocks.copy()
    authored = AuthoredEdges(archive)
    records = {row['name']: row for row in report['texturePayloads']}
    groups, shapes, painted = {}, {}, set()
    nodes = [node for node in doc['nodes'] if 'mesh' in node]
    indexAndUvs = set()
    for node, slot, data, indices in PartStreams(doc, blocks, nodes):
        name = node['name']
        primitive, = doc['meshes'][node['mesh']]['primitives']
        indexAndUvs.update(doc['accessors'][i]['bufferView']
                           for i in (primitive['indices'], primitive['attributes']['TEXCOORD_0']))
        if name.startswith('Trigger_'):
            continue
        points = data['POSITION']
        if name in TOP_LIPS:
            oldRadius, extra = TOP_LIPS[name]
            positions, moved = WiderTopLip(points, oldRadius, extra)
            fitted = {**data, 'POSITION': positions}
            if name == LEAF:
                fitted = NarrowLeafTip(fitted)
            StoreStreams(doc, blocks, node, fitted, indices, data)
            data = fitted
            shapes[name] = {'vertices': int(moved.sum()), 'priorRadiusM': oldRadius,
                            'newRadiusM': oldRadius+extra, 'lowerContactExact': name == SEAT,
                            'tipTaper': name == LEAF}
        if name in authored:
            original, edge = authored[name]
            if name == TAIL:
                original = TailFit(original.astype(np.float64)).astype('<f4')
            assert np.array_equal(points, original), name
        else:
            edge = ConvexTurns(data['POSITION'], data['NORMAL'], indices)
        groups.setdefault(slot, []).append((node, data, indices, edge))
    assert set(shapes) == TOP_LIPS.keys()

    def Pixels(image):
        with Image.open(BytesIO(blocks[image['bufferView']])) as picture:
            return np.array(picture.convert('RGB'))

    def Pack(image, pixels):
        pixels = np.ascontiguousarray(pixels)
        stream = BytesIO()
        Image.fromarray(pixels).save(stream, 'WEBP', lossless=True, method=4)
        payload = stream.getvalue()
        with Image.open(BytesIO(payload)) as decoded:
            assert np.array_equal(np.asarray(decoded.convert('RGB')), pixels), image['name']
        view = image['bufferView']
        if payload != blocks[view]:
            assert view not in painted and view not in indexAndUvs
            painted.add(view)
            blocks[view] = payload
            records[image['name']].update(sha256=sha256(payload).hexdigest(),
                                           sourceSha256=sha256(pixels.tobytes()).hexdigest())

    shader = Path(__file__).with_name('Shader_HanYangReferenceFinish.frag').read_text(encoding='utf8')
    context = moderngl.create_standalone_context()
    program = context.program(vertex_shader=VERTEX, fragment_shader=shader)
    statistics = {}
    try:
        for slot, parts in groups.items():
            material = doc['materials'][slot]
            pbr = material['pbrMetallicRoughness']
            references = (pbr['baseColorTexture'], pbr['metallicRoughnessTexture'], material['normalTexture'])
            images = tuple(AtlasImage(doc, ref) for ref in references)
            base, orm, normal = map(Pixels, images)
            assert base.shape == orm.shape == normal.shape
            size = base.shape[:2][::-1]
            raw, hit, detail = Bake(context, program, size, (4, 4, 1), Draw(program, parts))
            covered = hit[:, :, 0] == 255
            assert covered.any(), material['name']
            near = distance_transform_edt(~covered, return_distances=False, return_indices=True)
            fields = raw[near[0], near[1]]
            ridge = any(node['name']==LEAF for node, *_ in parts)
            slopes, panel, pocket = None, None, None
            if ridge:
                slopes = (hit[near[0], near[1],1:3].reshape(-1,2).astype(np.float32)-128.)*(.55/127.)
                panel = hit[near[0], near[1],3].astype(np.float32)/255.
                pocket = detail[near[0], near[1],0].astype(np.float32)/255.
            del near
            part = parts[0][0]['name']
            previousAo = orm[:, :, 0].copy()
            if part in WOOD:
                assert len(parts) == 1 and not orm[:, :, 2].any(), part
                stock = {STOCK: 'stock', HANDGUARD: 'handguard', FOREWOOD: 'forewood'}[part]
                DressWood(base, orm, normal, fields, stock)
                extensions = material['extensions']
                if part == HANDGUARD:
                    extensions['KHR_materials_specular']['specularFactor'] = .29
                clearcoat = extensions.get('KHR_materials_clearcoat', {})
                if part == STOCK:
                    clearcoat.update(clearcoatFactor=STOCK_COAT,clearcoatRoughnessFactor=.26)
                elif part == FOREWOOD:
                    clearcoat.update(clearcoatFactor=FOREWOOD_COAT,clearcoatRoughnessFactor=.31)
                filmSlot = clearcoat.get('clearcoatTexture')
                if filmSlot:
                    filmImage = AtlasImage(doc, filmSlot)
                    film = Pixels(filmImage)
                    DressFilm(film,fields,part == STOCK)
                    Pack(filmImage, film)
            else:
                DressSteel(base, orm, normal, fields, covered, slopes, panel)
            if pocket is not None:
                pocket = .23*pocket
                orm[:, :, 0] = Byte((previousAo.astype(np.float32)/255.)*(1.-pocket))
                assert np.any(previousAo[covered] > orm[:, :, 0][covered]), material['name']
                assert np.all(orm[:, :, 0] <= previousAo), material['name']
            else:
                assert np.array_equal(previousAo, orm[:, :, 0]), material['name']
            for image, pixels in zip(images, (base, orm, normal)):
                Pack(image, pixels)
            means = np.round(raw[covered].mean(axis=0)/255.,5).tolist()
            statistics[material['name']] = {'parts': [n['name'] for n, *_ in parts], 'fieldMeans': means}
            print(material['name'], means, flush=True)
    finally:
        program.release()
        context.release()

    assert all(before[view] == blocks[view] for view in indexAndUvs)
    description = 'R41: wider sight rolls, continuous oiled walnut crowns and directional satin steel.'
    report['exteriorFinish'].update(version=VERSION, referenceFinish={
        'previousSha256': baseHash, 'photographs': References(archive), 'picturedProfile': 'bottom standard rifle',
        'upperRolls': shapes, 'finishAtlases': statistics,
        'woodFilms': {'stockClearcoatFactor': STOCK_COAT, 'stockFilmRoughness': .26, 'handguardSpecularFactor': .29,
                      'forewoodClearcoatFactor': FOREWOOD_COAT, 'forewoodFilmRoughness': .31},
        'sightRelief': 'Visible outer witness rails and the dark circular witness use the normal, finish and local cavity maps.',
        'changedMaps': sorted(i['name'] for i in doc['images'] if i['bufferView'] in painted),
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    target = output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256'] = sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
    print(VERSION, 'painted', len(painted), 'atlases', report['gameSha256'])


if __name__ == '__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
