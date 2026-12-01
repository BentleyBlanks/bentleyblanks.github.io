"""Rebuild Nier's weathered game GLB from the original bind and the Blender sculpt."""

import argparse
import hashlib
import io
import json
import struct
from pathlib import Path

import numpy as np
from PIL import Image

from Script_BakeNierWeatheredAtlas import Bake


BASELINE = 'd5947eae49624bc4e822f81f3dd6ff82cebfbefa2d92cbcc15d68d0bad58f5a6'
PROJECT = Path(__file__).resolve().parents[1]
LAYERS = ('BaseColor', 'Roughness', 'Normal')
REFERENCES = (
    ('三视图', 'Character_Nier_Front_2K_3x4_Weathered_V7.png'),
    ('三视图', 'Character_Nier_Side_2K_3x4_Weathered_V7.png'),
    ('三视图', 'Character_Nier_Back_2K_3x4_Weathered_V7.png'),
    ('拆件图', 'Ref_Nier_Body_2K_Weathered_V2.png'),
    ('拆件图', 'Ref_Nier_HeadBald_2K_Weathered_V2.png'),
    ('拆件图', 'Ref_Nier_LeftFoot_1K_Weathered_V2.png'),
    ('拆件图', 'Ref_Nier_LeftHand_1K_Weathered_V2.png'),
)


def Hash(data):
    return hashlib.sha256(data).hexdigest()


def Load(baseline):
    data = baseline.read_bytes()
    if Hash(data) != BASELINE:
        raise ValueError('Nier requires the game Model_Nier.glb from 6e0ff44db')
    jsonLength = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20+jsonLength]), memoryview(data)[28+jsonLength:]


def Slice(doc, binary, index):
    view = doc['bufferViews'][index]
    start = view.get('byteOffset', 0)
    return binary[start:start+view['byteLength']]


def Extract(doc, binary, work):
    for index, name in [(0, 'NierBaseOriginal.webp'), (2, 'NierNormalOriginal.webp')]:
        target = work/name
        data = Slice(doc,binary,doc['images'][index]['bufferView'])
        if not target.exists() or target.read_bytes() != data:
            target.write_bytes(data)


def Align(chunk, pad):
    return chunk+pad*((-len(chunk))%4)


def Pack(doc, views):
    offset = 0
    chunks = []
    for view, data in zip(doc['bufferViews'], views, strict=True):
        view.update(byteOffset=offset, byteLength=len(data))
        chunks.append(Align(data,b'\0'))
        offset += len(chunks[-1])
    doc['buffers'][0]['byteLength'] = offset
    readable = Align(json.dumps(doc, ensure_ascii=False, separators=(',',':')).encode(), b' ')
    return (struct.pack('<4sIIII', b'glTF', 2, 28+len(readable)+offset, len(readable), 0x4e4f534a)
            + readable + struct.pack('<II',offset,0x004e4942) + b''.join(chunks))


def Build(baseline, work, refRoot, swatch, extractOnly):
    doc, binary = Load(baseline)
    work.mkdir(parents=True,exist_ok=True)
    Extract(doc,binary,work)
    if extractOnly:
        return
    Bake(work,refRoot,swatch)
    primitive = doc['meshes'][0]['primitives'][0]
    views = [bytes(Slice(doc,binary,index)) for index in range(len(doc['bufferViews']))]
    with np.load(work/'NierProduction.npz') as surface:
        before = surface['original']
        after = surface['points']
        previousIndex = surface['sourceIndex']
        retained = previousIndex >= 0
        vertexCount = len(after)
        triangles = surface['triangles'].astype('<u4')
        triangleCount = len(triangles)
        indexAccessor = doc['accessors'][primitive['indices']]
        indexAccessor.update(count=3*triangleCount,min=[int(triangles.min())],max=[int(triangles.max())])
        views[indexAccessor['bufferView']] = triangles.tobytes()
        arrays = {'POSITION': after, 'NORMAL': surface['normals']}
        reports = []
        for key, values in arrays.items():
            accessor = doc['accessors'][primitive['attributes'][key]]
            accessor['count'] = vertexCount
            assert values.shape == (vertexCount,3) and np.isfinite(values).all()
            assert accessor.get('byteOffset',0) == 0 and accessor['componentType'] == 5126
            cooked = values[:,[0,2,1]].copy()
            cooked[:,2] *= -1
            if key == 'POSITION':
                # Store in the original centimetre-space basis. Leave the
                # crown, shoe soles and every unchanged vertex bit-identical.
                original = np.frombuffer(views[accessor['bufferView']],'<f4').reshape(-1,3)
                delta = (after-before)[:,[0,2,1]]
                delta[:,2] *= -1
                cooked *= 100
                cooked[retained] = original[previousIndex[retained]] + delta[retained]*100
                assert cooked[:,2].min() == original[:,2].min() and cooked[:,2].max() == original[:,2].max()
                accessor.update(min=cooked.min(axis=0).tolist(),max=cooked.max(axis=0).tolist())
            views[accessor['bufferView']] = cooked.astype('<f4').tobytes()
        travel = np.linalg.norm(after - before, axis=1)
        for part in range(6):
            reports.append(round(float(travel[surface['regions']==part].max())*1000,3))
        for key, source, dtype in [('JOINTS_0','joints','u1'), ('WEIGHTS_0','weights','<f4')]:
            accessor = doc['accessors'][primitive['attributes'][key]]
            accessor['count'] = vertexCount
            values = surface[source]
            assert values.shape == (accessor['count'],4) and np.isfinite(values).all()
            views[accessor['bufferView']] = values.astype(dtype).tobytes()
        weightCounts = dict(zip(('waist','collar'),surface['weightCounts'].tolist()))
        featureParts = surface['anatomy'][triangles]
        ocular = np.isin(featureParts,[3,7]).all(axis=1)
        ocularSides = after[triangles,0].mean(axis=1)>0
        faceTopology = {'newVertices': int(np.count_nonzero(~retained)),
                        'closedEyeballTriangles': [int(np.sum(ocular & side)) for side in (~ocularSides,ocularSides)],
                        'upperLipTriangles': int(np.sum((featureParts==5).all(axis=1))),
                        'lowerLipTriangles': int(np.sum((featureParts==6).all(axis=1)))}

    uvAccessor = doc['accessors'][primitive['attributes']['TEXCOORD_0']]
    uvAccessor['count'] = vertexCount
    packedUv = np.load(work/'NierAtlasUv.npy')
    assert packedUv.shape == (uvAccessor['count'],2) and np.all((packedUv >= 0) & (packedUv <= 1))
    views[uvAccessor['bufferView']] = packedUv.astype('<f4').tobytes()
    for i, name in enumerate(LAYERS):
        with Image.open(work/f'Texture_Nier_{name}.png') as image:
            output = io.BytesIO()
            image.save(output,'WEBP',quality=95,method=6,lossless=(name=='Roughness'))
        imageView = doc['images'][i]['bufferView']
        views[imageView] = output.getvalue()

    doc['asset']['generator'] = 'Script_BuildNierWeathered.py'
    doc['materials'][0]['extensions']['KHR_materials_specular']['specularTexture'] = {'index':1}
    cooked = Pack(doc,views)
    destination = PROJECT/'Model/Character/Model_Nier.glb'
    reportFile = PROJECT/'Model/Character/Data_Nier.json'
    report = json.loads(reportFile.read_bytes())
    report['built'] = '2026-12-02'
    report['script'] = '_import/Script_BuildNierWeathered.py'
    report['appearanceVersion'] = 'Nier Weathered V7 / V2'
    report.update(vertices=vertexCount,triangles=triangleCount)
    report['output'].update(bytes=len(cooked),sha256=Hash(cooked))
    report['referenceFit'] = {
        'baselineRevision': '6e0ff44db7d82ef1292aae83842eff6b29437caf',
        'baselineSha256': BASELINE,
        'references': [{'file': f'{folder}/风尘与战损/{name}',
                        'sha256': Hash((refRoot/folder/'风尘与战损'/name).read_bytes())}
                       for folder, name in REFERENCES],
        'maxTravelMm': dict(zip(('clothing','head','leftHand','rightHand','leftFoot','rightFoot'),reports)),
        'clothingWeightVertices': weightCounts,
        'facialTopology': faceTopology,
        'sideProfile': json.loads((work/'NierContours.json').read_bytes())['sideProfile'],
        'cottonSwatch': {'file': swatch.name, 'sha256': Hash(swatch.read_bytes())},
    }
    report['reconstructionScope'][0] = '妮儿的儿童脸型，旧棉衣、补丁裤与布鞋按 Weathered V7 三视图和 Weathered V2 拆件调整，属于本作创作外观。'
    for index, row in enumerate(report['images']):
        row.update(width=4096,height=4096,bytes=len(views[doc['images'][index]['bufferView']]),
                   sourceBytes=(work/f'Texture_Nier_{LAYERS[index]}.png').stat().st_size)
    temporary = destination.with_suffix('.glb.tmp')
    temporary.write_bytes(cooked)
    temporary.replace(destination)
    reportFile.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8',newline='\n')
    print(destination, len(cooked), Hash(cooked), flush=True)


if __name__ == '__main__':
    command = argparse.ArgumentParser(description=__doc__)
    command.add_argument('baseline',type=Path)
    command.add_argument('work',type=Path)
    command.add_argument('references',type=Path,nargs='?')
    command.add_argument('--cloth-swatch',type=Path)
    command.add_argument('--extract-only',action='store_true')
    options = command.parse_args()
    if not options.extract_only and options.references is None:
        command.error('references are required to bake the game model')
    swatch = options.cloth_swatch or options.work.parent/'Inputs/Texture_NierCottonSwatch.png'
    Build(options.baseline,options.work,options.references,swatch,options.extract_only)
