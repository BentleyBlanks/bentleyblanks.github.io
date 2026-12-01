"""Deterministic V6 appearance rebuild for Shunzi's existing game asset.

The frozen V5 runtime GLB supplies the UVs, joints and inverse bind matrices.
The original OneDrive V5 merge supplies the part map and untranscoded atlases.
A BlenderMCP step edits the fit and weights. The following pack step replaces
the fitted mesh streams and three atlas images.
"""
import argparse
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess
import sys

import numpy as np
from PIL import Image
from scipy.spatial import cKDTree
from scipy.spatial.transform import Rotation

from Script_BakeShunziAtlas import Bake


PROJECT = Path(__file__).resolve().parents[1]
REPO = PROJECT.parent
MODEL = 'Model/Character/Model_Shunzi.glb'
REPORT = 'Model/Character/Data_Shunzi.json'
V5 = '88eeaef5cbc36e28fe991fea184cd79df6f98041'
REFS = Path.home() / 'OneDrive/Sync/饮河/FPS/角色/Tripo/01_顺子'
MODELS = Path.home() / 'OneDrive/AI/Models/Blender/Taierzhuang1938'
DEFAULT_WORK = REPO / 'tmp/ShunziReference'
IMAGE_ROLES = ('normal', 'baseColor', 'metallicRoughness')
IMAGE_NAMES = ('ShunziNormal', 'ShunziColor', 'ShunziSurface')
SCALARS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
TYPES = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}


def Hash(blob):
    return hashlib.sha256(blob).hexdigest()


def Describe(file):
    return {'file': file.name, 'sha256': Hash(file.read_bytes())}


def Pinned(file):
    return subprocess.check_output(['git', '-C', str(REPO), 'show', f'{V5}:{PROJECT.name}/{file}'])


def Decode(data):
    magic, version, size, count, kind = struct.unpack_from('<IIIII', data)
    if (magic, version, size, kind) != (0x46546c67, 2, len(data), 0x4e4f534a):
        raise ValueError('Expected a complete GLB 2 file')
    return json.loads(data[20:20 + count]), data[28 + count:]


def Encode(document, binary):
    j = json.dumps(document, separators=(',', ':'), ensure_ascii=True).encode()
    j += b' ' * (-len(j) % 4)
    binary = bytes(binary) + b'\0' * (-len(binary) % 4)
    return (struct.pack('<IIIII', 0x46546c67, 2, 28 + len(j) + len(binary), len(j), 0x4e4f534a)
            + j + struct.pack('<II', len(binary), 0x004e4942) + binary)


def ReadAccessor(document, binary, index):
    accessor = document['accessors'][index]
    view = document['bufferViews'][accessor['bufferView']]
    width = SCALARS[accessor['type']]
    dtype = np.dtype(TYPES[accessor['componentType']])
    if view.get('byteStride', width * dtype.itemsize) != width * dtype.itemsize:
        raise ValueError('Shunzi V5 accessors must be tightly packed')
    offset = view.get('byteOffset', 0) + accessor.get('byteOffset', 0)
    return np.frombuffer(binary, dtype, accessor['count'] * width, offset).reshape(-1, width)


def View(document, binary, index):
    view = document['bufferViews'][index]
    start = view.get('byteOffset', 0)
    return binary[start:start + view['byteLength']]


def AppendView(document, binary, data):
    binary.extend(b'\0' * (-len(binary) % 4))
    index = len(document['bufferViews'])
    document['bufferViews'].append({'buffer': 0, 'byteOffset': len(binary), 'byteLength': len(data)})
    binary.extend(data)
    return index


def GeometryOnly(document, binary):
    views = document['bufferViews']
    imageViews = {image['bufferView'] for image in document['images']}
    cutoff = min(imageViews)
    if imageViews != set(range(cutoff, len(views))):
        raise ValueError('Shunzi V5 stores its textures after the geometry')
    boundary = max(view.get('byteOffset', 0) + view['byteLength'] for view in views[:cutoff])
    del views[cutoff:]
    return bytearray(binary[:boundary])


def SetImages(document, binary, images, mime):
    for index, (name, data) in enumerate(zip(IMAGE_NAMES, images, strict=True)):
        document['images'][index] = {'bufferView': AppendView(document, binary, data), 'mimeType': mime, 'name': name}
        texture = document['textures'][index]
        if mime == 'image/webp':
            texture.pop('source', None)
            texture['extensions'] = {'EXT_texture_webp': {'source': index}}
        else:
            texture.pop('extensions', None)
            texture['source'] = index
    if mime == 'image/webp':
        document['extensionsUsed'] = ['EXT_texture_webp']
    else:
        document.pop('extensionsUsed', None)
    document.pop('extensionsRequired', None)
    document['buffers'][0]['byteLength'] = len(binary)


def SourceData(blob):
    document, binary = Decode(blob)
    primitive = document['meshes'][0]['primitives'][0]
    arrays = {name: ReadAccessor(document, binary, index) for name, index in primitive['attributes'].items()}
    arrays['TRIS'] = ReadAccessor(document, binary, primitive['indices']).reshape(-1, 3)
    return document, binary, arrays


def MeasureParts(source, positions, sourceLabels, atlas):
    _, _, original = SourceData(source)
    distance, index = cKDTree(original['POSITION']).query(positions)
    if distance.max() >= 2e-6 or len(sourceLabels) != len(original['POSITION']):
        raise ValueError('Original V5 part map and the frozen game pose differ')
    labels = sourceLabels[index].astype('uint8')
    originalInner = np.unique(original['TRIS'][-192:][1::2, 1:])
    originalLookup = np.column_stack((original['POSITION'], original['TEXCOORD_0'] * .1))
    runtimeLookup = np.column_stack((positions, atlas * .1))
    distance, _ = cKDTree(originalLookup[originalInner]).query(runtimeLookup)
    inner = (distance < 2e-6) & (labels == 2)
    if inner.sum() != 192:
        raise ValueError('Expected the full set of 192 V5 inner lining corners')
    return labels, inner


def Prepare(job):
    studio = Path(job['studioBase'])
    studio.parent.mkdir(parents=True, exist_ok=True)
    document, binary, arrays = SourceData(Pinned(MODEL))
    root = document['nodes'][document['scenes'][document['scene']]['nodes'][0]]
    rotation = Rotation.from_quat(root['rotation']).as_matrix()
    toWorld = rotation @ np.diag(root['scale'])
    points = (arrays['POSITION'] @ toWorld.T).astype('float32')
    directions = (arrays['NORMAL'] @ rotation.T).astype('float32')
    parts, lining = MeasureParts(Path(job['merge']).read_bytes(), points,
                                 np.load(job['parts']), arrays['TEXCOORD_0'])
    if (parts[arrays['TRIS']] != parts[arrays['TRIS'][:, :1]]).any():
        raise ValueError('Part labels must classify complete source faces')
    names = [document['nodes'][k]['name'] for k in document['skins'][0]['joints']]
    np.savez(job['geometry'], **arrays, PART=parts, CAP_INNER=lining, WORLD=points,
             WORLD_NORMAL=directions, TO_WORLD=toWorld, ROTATION=rotation, BONE_NAMES=names)

    original, sourceBytes = Decode(Path(job['rigSource']).read_bytes())
    pngs = []
    for index, image in enumerate(original['images']):
        with Image.open(io.BytesIO(View(original, sourceBytes, image['bufferView']))) as texture:
            target = studio.parent / f'Original_{index}.png'
            texture.convert('RGB').save(target, compress_level=2)
            pngs.append(target.read_bytes())
    binary = GeometryOnly(document, binary)
    SetImages(document, binary, pngs, 'image/png')
    studio.write_bytes(Encode(document, binary))
    print('Shunzi frozen source is ready', len(points), 'vertices')



def SetGeometry(document, binary, values):
    replacement = {}
    for index, stream in values.items():
        accessor = document['accessors'][index]
        raw = np.asarray(stream, dtype=TYPES[accessor['componentType']])
        replacement[accessor['bufferView']] = raw.tobytes()
        accessor['count'] = len(raw)
        if 'min' in accessor:
            accessor.update(min=raw.min(axis=0).tolist(), max=raw.max(axis=0).tolist())
    compiled = bytearray()
    for index, view in enumerate(document['bufferViews']):
        payload = replacement.get(index, View(document, binary, index))
        compiled.extend(b'\0' * (-len(compiled) % 4))
        view.update(byteOffset=len(compiled), byteLength=len(payload))
        compiled.extend(payload)
    return compiled


def Webp(file, quality):
    with Image.open(file) as image:
        stream = io.BytesIO()
        image.save(stream, format='WEBP', quality=quality, method=6)
        return stream.getvalue()


def Finish(job):
    base = Pinned(MODEL)
    document, binary, old = SourceData(base)
    binary = GeometryOnly(document, binary)
    source = np.load(job['geometry'])
    edit = np.load(job['deformation'])

    oldCount = len(old['POSITION'])
    points = np.vstack((old['POSITION'], edit['points'][oldCount:] @ np.linalg.inv(source['TO_WORLD']).T))
    normals = np.vstack((old['NORMAL'], edit['normals'][oldCount:] @ source['ROTATION']))
    moved = np.linalg.norm(source['WORLD'] - edit['points'][:oldCount], axis=1) > 2e-6
    normalChange = np.linalg.norm(source['WORLD_NORMAL'] - edit['normals'][:oldCount], axis=1) > 2e-6
    points[np.flatnonzero(moved)] = edit['points'][np.flatnonzero(moved)] @ np.linalg.inv(source['TO_WORLD']).T
    normals[np.flatnonzero(normalChange)] = edit['normals'][np.flatnonzero(normalChange)] @ source['ROTATION']
    primitive = document['meshes'][0]['primitives'][0]
    attributes = primitive['attributes']
    binary = SetGeometry(document, binary, {
        attributes['POSITION']: points,
        attributes['NORMAL']: normals,
        attributes['TEXCOORD_0']: edit['uv'],
        attributes['JOINTS_0']: edit['joints'],
        attributes['WEIGHTS_0']: edit['weights'],
        primitive['indices']: edit['triangles'].reshape(-1),
    })
    if not np.isfinite(points).all() or not np.allclose(edit['weights'].sum(axis=1), 1, atol=1e-5):
        raise ValueError('Revised geometry and skin weights must be finite and normalized')
    wrists = np.flatnonzero((np.abs(source['WORLD'][:, 0]) > .660) & (source['WORLD'][:, 1] > 1.30))
    if not (np.array_equal(old['JOINTS_0'][wrists], edit['joints'][wrists])
            and np.array_equal(old['WEIGHTS_0'][wrists], edit['weights'][wrists])):
        raise ValueError('The existing sleeve-to-wrist transition must be preserved')
    frozen = Decode(base)
    inverseBindView = document['accessors'][document['skins'][0]['inverseBindMatrices']]['bufferView']
    priorBindView = frozen[0]['accessors'][frozen[0]['skins'][0]['inverseBindMatrices']]['bufferView']
    if not (View(document, binary, inverseBindView) == View(*frozen, priorBindView)
            and np.array_equal(old['TEXCOORD_0'], edit['uv'][:oldCount])):
        raise ValueError('Existing UV coordinates and inverse bind matrices must match V5')
    oldOutside = old['TRIS'][source['PART'][old['TRIS'][:, 0]] != 1]
    newOutside = edit['triangles'][edit['parts'][edit['triangles'][:, 0]] != 1]
    if not np.array_equal(oldOutside, newOutside[:-3]):
        raise ValueError('Only facial subdivision and the three-triangle pocket repair can change topology')

    scratch = Path(job['studioBase']).parent.parent
    pngFiles = [scratch / f'Atlas_{i}.png' for i in range(3)]
    studio = Path(job['studioFinal'])
    studioDoc = json.loads(json.dumps(document))
    studioBinary = bytearray(binary)
    SetImages(studioDoc, studioBinary, [file.read_bytes() for file in pngFiles], 'image/png')
    studio.write_bytes(Encode(studioDoc, studioBinary))
    webps = [Webp(file, q) for file, q in zip(pngFiles, (94, 94, 89), strict=True)]
    SetImages(document, binary, webps, 'image/webp')
    payload = Encode(document, binary)
    output = Path(job['output'])
    output.write_bytes(payload)
    legacy = json.loads(Pinned(REPORT))
    report = {field: legacy[field] for field in [
        'schema', 'scale', 'crownM', 'triangles', 'vertices', 'bones', 'addedEndBones',
        'rigidHead', 'hipsY', 'xbotHipsY', 'hipsScale', 'headY', 'xbotHeadY']}
    report.update(
        built='2026-12-02',
        script='_import/Script_BuildShunziReference.py',
        source={'file': output.name, 'revision': V5, 'sha256': Hash(base),
                'untranscodedAtlases': Describe(Path(job['rigSource']))},
        output={'file': MODEL, 'bytes': len(payload), 'sha256': Hash(payload)},
        images=[{'index': i, 'role': role, 'width': 4096, 'height': 4096, 'bytes': len(webps[i])}
                for i, role in enumerate(IMAGE_ROLES)],
        triangles=len(edit['triangles']),
        vertices=len(points),
        appearance={'reference': Describe(Path(job['face'])),
                    'cottonSwatch': {**Describe(Path(job['cottonSample'])), 'provider': 'OpenAI built-in imagegen', 'tier': 1},
                    'surfacePacks': [Describe(Path(job[k])) for k in ['cotton', 'pores']],
                    'blender': '_blender/Script_PrepareShunziReference.py',
                    'atlas': '_import/Script_BakeShunziAtlas.py',
                    **json.loads(Path(job['sculptReport']).read_text(encoding='utf-8'))},
        preservation={'sameTopologyOutsideFaceAndPocket': True, 'sameOriginalUv': True, 'sameBindMatrices': True,
                      'sameBoneNodes': document['nodes'] == frozen[0]['nodes'],
                      'wristWeightsUnchanged': True},
    )
    Path(job['report']).write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print('Shunzi game asset', len(payload), Hash(payload), flush=True)


def Job(args):
    work = args.work.resolve()
    authoring = args.authoring.resolve()
    return {key: str(value) for key, value in {
        'work': work,
        'studioBase': work / 'Baseline/Model_ShunziBaseStudio.glb',
        'studioFinal': work / 'Model_ShunziReferenceStudio.glb',
        'geometry': work / 'Baseline/GeometryData.npz',
        'deformation': work / 'Deformation.npz',
        'sculptReport': work / 'Data_SculptReport.json',
        'merge': args.refs / '临时文件/修复与合并/Shunzi_Merged_V5.glb',
        'parts': args.parts,
        'rigSource': args.refs / 'Shunzi_Merged_V5_Bones.glb',
        'face': args.refs / '拆件图/原造型/Ref_Shunzi_Head_2K_V1.png',
        'cotton': PROJECT / 'Texture/Texture_NraUniformClothDetail.webp',
        'cottonSample': authoring / 'Inputs/Texture_ShunziCottonReference.png',
        'pores': PROJECT / 'Texture/Texture_CharacterSkinDetail.webp',
        'blend': authoring / 'Scene_ShunziV6Reference.blend',
        'output': args.output.resolve(),
        'report': args.report.resolve(),
    }.items()}


def Main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('phase', choices=['prepare', 'atlas', 'finish', 'all'])
    parser.add_argument('--work', type=Path, default=DEFAULT_WORK)
    parser.add_argument('--refs', type=Path, default=REFS)
    parser.add_argument('--parts', type=Path, default=MODELS / 'ShunziRevision_20261104/Data_ShunziV5Parts.npy')
    parser.add_argument('--authoring', type=Path, default=MODELS / 'ShunziReference_20261201')
    parser.add_argument('--output', type=Path, default=PROJECT / MODEL)
    parser.add_argument('--report', type=Path, default=PROJECT / REPORT)
    args = parser.parse_args()
    job = Job(args)
    work = Path(job['work'])
    jobFile = work / 'Job.json'
    if args.phase in ('prepare', 'all'):
        work.mkdir(parents=True, exist_ok=True)
        jobFile.write_text(json.dumps(job, ensure_ascii=False, indent=2), encoding='utf-8')
        Prepare(job)
    if args.phase == 'all':
        argumentFile = work / 'Data_BlenderArgs.json'
        argumentFile.write_text(json.dumps([str(jobFile)]), encoding='utf-8')
        subprocess.run(['node', 'scripts/Script_BlenderMcp.mjs', 'start',
                        '--batch', str(PROJECT / '_blender/Script_PrepareShunziReference.py'),
                        '--batch-args', str(argumentFile)], cwd=REPO, check=True)
    if args.phase in ('atlas', 'all'):
        Bake(job)
    if args.phase in ('finish', 'all'):
        Finish(job)


if __name__ == '__main__':
    Main()
