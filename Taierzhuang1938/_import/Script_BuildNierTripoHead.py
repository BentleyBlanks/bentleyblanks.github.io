"""Replace only the head of the 2026-12-02 Nier game GLB."""
import argparse
from copy import deepcopy
from hashlib import sha256
import io
import json
from pathlib import Path
import struct

import numpy as np
from PIL import Image

from Script_BuildNierWeathered import Pack, Slice


BODY_SHA = '229640a59020fd1201fdf377704e784431b162ef8ad45f6189d2a4686b5e2081'
HEAD_SHA = 'a3339e145ad159ced53d9e36d7c9c2810c13733f40945f8fd999608e340f13df'
# Head-only spans from the sculpt's region map, tied to this exact baseline hash.
OLD_HEAD_SPANS = ((16592, 24348), (32696, 41979))
HEAD_SCALE = .246
FORWARD_M = .010
NECK_LIMIT_M = 1.102
NECK_BLEND_START_M = 1.048
JAW_DEPTH_M = .041
DTYPES = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTHS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}


def Load(path, expectedSha):
    data = path.read_bytes()
    if sha256(data).hexdigest() != expectedSha:
        raise ValueError(f'Unexpected source revision: {path}')
    size = struct.unpack_from('<I', data, 12)[0]
    return json.loads(data[20:20 + size]), memoryview(data)[28 + size:]


def Access(doc, binary, index):
    acc = doc['accessors'][index]
    view = doc['bufferViews'][acc['bufferView']]
    dtype = np.dtype(DTYPES[acc['componentType']])
    width = WIDTHS[acc['type']]
    return np.ndarray((acc['count'], width), dtype=dtype, buffer=Slice(doc, binary, acc['bufferView']),
                      offset=acc.get('byteOffset', 0), strides=(view.get('byteStride', width*dtype.itemsize), dtype.itemsize))


def Smooth(start, end, value):
    t = np.clip((value-start)/(end-start), 0, 1)
    return t*t*(3-2*t)


def FitNeck(points, normals):
    # World space is metres, Y up and +Z forward. The stem passes behind the
    # original collar and tapers into the neck bone as it reaches the garment.
    def Fit(local):
        fitted = local.copy()
        y, z = local[:, 1], local[:, 2]
        clearance = np.interp(y, [1.042, 1.050, 1.060, 1.070, 1.080, 1.090, NECK_LIMIT_M],
                              [.027, .031, .029, .021, .012, .005, 0])
        fitted[:, 2] += Smooth(.009, .052, -z)*clearance
        # Keep the lower stem inside the standing collar as the head yaws.
        inset = (1-Smooth(1.074, NECK_LIMIT_M, y))*(1-Smooth(.031, JAW_DEPTH_M, z))
        fitted[:, 0] *= 1-.21*inset
        fitted[:, 2] = -.014+(fitted[:, 2]+.014)*(1-.17*inset)
        fitted[:, 1] -= .043*(1-Smooth(1.043, 1.071, y))
        return fitted

    stem = (points[:, 1] < NECK_LIMIT_M) & (points[:, 2] < JAW_DEPTH_M)
    original = points[stem]
    step = np.eye(3)*1e-5
    jacobian = np.stack([(Fit(original+d)-Fit(original-d))/(2e-5) for d in step], axis=-1)
    changed = np.linalg.solve(jacobian.transpose(0, 2, 1), normals[stem, :, None])[:, :, 0]
    normals[stem] = changed / np.linalg.norm(changed, axis=1, keepdims=True)
    points[stem] = Fit(original)
    return int(stem.sum())


def Build(bodyPath, headPath, reportPath, outputDir):
    doc, binary = Load(bodyPath, BODY_SHA)
    donor, donorBin = Load(headPath, HEAD_SHA)
    report = json.loads(reportPath.read_bytes())
    if report['output']['sha256'] != BODY_SHA:
        raise ValueError(f'Expected the baseline model report: {reportPath}')
    body = doc['meshes'][0]['primitives'][0]
    sourceHead, = donor['meshes'][0]['primitives']
    views = [bytes(Slice(doc, binary, i)) for i in range(len(doc['bufferViews']))]

    def ReplaceAccessor(index, values, replaceView=False):
        acc = doc['accessors'][index]
        viewIndex = acc['bufferView']
        if not replaceView:
            viewIndex = len(views)
            sourceView = doc['bufferViews'][acc['bufferView']]
            doc['bufferViews'].append({k: v for k, v in sourceView.items() if k in ('buffer', 'target')})
            views.append(b'')
            acc = {k: v for k, v in acc.items() if k != 'byteOffset'}
            acc['bufferView'] = viewIndex
            index = len(doc['accessors'])
            doc['accessors'].append(acc)
        acc['count'] = len(values)
        for key, reduced in [('min', values.min(axis=0)), ('max', values.max(axis=0))]:
            if key in acc:
                acc[key] = reduced.tolist()
        views[viewIndex] = values.astype(DTYPES[acc['componentType']], copy=False).tobytes()
        return index

    bodyPositions = Access(doc, binary, body['attributes']['POSITION'])
    keep = np.ones(len(bodyPositions), bool)
    for start, end in OLD_HEAD_SPANS:
        keep[start:end] = False
    sourceBodyTris = Access(doc, binary, body['indices']).reshape(-1, 3)
    bodyTris = sourceBodyTris[keep[sourceBodyTris].all(axis=1)]
    if len(bodyTris) != 28004 or len(bodyTris) + (~keep[sourceBodyTris]).all(axis=1).sum() != len(sourceBodyTris):
        raise ValueError('The deleted head must have no shared triangles with the body')
    remap = np.cumsum(keep, dtype=np.uint32)-1
    ReplaceAccessor(body['indices'], remap[bodyTris].reshape(-1, 1), replaceView=True)
    bodyHashes = {}
    for channel, index in body['attributes'].items():
        values = Access(doc, binary, index)[keep]
        ReplaceAccessor(index, values, replaceView=True)
        bodyHashes[channel] = sha256(values.tobytes()).hexdigest()
    bodyHashes['indices'] = sha256(views[doc['accessors'][body['indices']]['bufferView']]).hexdigest()

    donorAttr = sourceHead['attributes']
    points = Access(donor, donorBin, donorAttr['POSITION']).astype(np.float64)*HEAD_SCALE
    points[:, 1] += report['crownM'] - points[:, 1].max()
    points[:, 2] += FORWARD_M
    normals = Access(donor, donorBin, donorAttr['NORMAL']).copy()
    stemCount = FitNeck(points, normals)
    # The baseline uses centimetres in its mesh accessor and a rotated root.
    position = points[:, [0, 2, 1]]*100
    position[:, 2] *= -1
    normal = normals[:, [0, 2, 1]]
    normal[:, 2] *= -1
    names = [doc['nodes'][index]['name'] for index in doc['skins'][0]['joints']]
    joints = np.zeros((len(points), 4), np.uint8)
    joints[:, :3] = [names.index('Head'), names.index('Neck'), names.index('Spine2')]
    weights = np.zeros((len(points), 4), np.float32)
    height = points[:, 1]
    # Lock the donor's projecting chin to the same bone as the rest of the face.
    weights[:, 0] = np.maximum(Smooth(NECK_BLEND_START_M, NECK_LIMIT_M, height),
                               Smooth(.031, JAW_DEPTH_M, points[:, 2]))
    # The submerged stem follows the upper back as the original collar does.
    weights[:, 2] = .82*(1-Smooth(1.033, 1.080, height))
    weights[:, 1] = 1-weights[:, 0]-weights[:, 2]
    headArrays = dict(POSITION=position, NORMAL=normal, TEXCOORD_0=Access(donor, donorBin, donorAttr['TEXCOORD_0']),
                      JOINTS_0=joints, WEIGHTS_0=weights)
    headTriangles = Access(donor, donorBin, sourceHead['indices'])
    head = {'attributes': {name: ReplaceAccessor(body['attributes'][name], values) for name, values in headArrays.items()},
            'indices': ReplaceAccessor(body['indices'], headTriangles),
            'material': 1, 'mode': 4, 'extras': {'part': 'head'}}
    doc['meshes'][0]['primitives'].append(head)

    bodyImageHashes = [sha256(views[image['bufferView']]).hexdigest() for image in doc['images']]
    imageOffset, textureOffset, samplerOffset = (len(doc[key]) for key in ('images', 'textures', 'samplers'))
    material = deepcopy(donor['materials'][sourceHead['material']])
    material['name'] = 'M_NierTripoHead'
    pbr = material['pbrMetallicRoughness']
    slots = {'baseColor': pbr['baseColorTexture'], 'metallicRoughness': pbr['metallicRoughnessTexture'],
             'normal': material['normalTexture']}
    roles = {donor['textures'][slot['index']]['source']: role for role, slot in slots.items()}
    for slot in slots.values():
        slot['index'] += textureOffset
    doc['materials'].append(material)
    doc['samplers'].extend(donor['samplers'])
    for texture in donor['textures']:
        doc['textures'].append(dict(texture, source=texture['source']+imageOffset, sampler=texture['sampler']+samplerOffset))
    for i, image in enumerate(donor['images']):
        data = bytes(Slice(donor, donorBin, image['bufferView']))
        doc['images'].append(dict(image, bufferView=len(views)))
        doc['bufferViews'].append({'buffer': 0})
        views.append(data)
        with Image.open(io.BytesIO(data)) as decoded:
            width, height = decoded.size
        report['images'].append(dict(index=i+imageOffset, role=roles[i], width=width, height=height,
                                     sourceBytes=len(data), bytes=len(data), sha256=sha256(data).hexdigest()))

    doc['asset']['generator'] = Path(__file__).name
    cooked = Pack(doc, views)
    report.update(built='2026-12-04', script=f'_import/{Path(__file__).name}',
                  appearanceVersion='Nier Tripo head on existing Weathered V7 / V2 body',
                  vertices=int(keep.sum())+len(points), triangles=len(bodyTris)+len(headTriangles)//3)
    report['output'].update(bytes=len(cooked), sha256=sha256(cooked).hexdigest())
    report['referenceFit'].pop('facialTopology', None)
    report['referenceFit'].pop('sideProfile', None)
    report['referenceFit']['maxTravelMm'].pop('head', None)
    report.pop('headSkinRepair', None)
    rigidLimit = report['headY'] + report['rigidHead']['aboveHeadJointM'][1]
    report['rigidHead'].update(vertices=int((points[:, 1] > rigidLimit).sum()), otherInfluenceVertices=0)
    report['headAttachment'] = {
        'body': {'sha256': BODY_SHA, 'vertices': int(keep.sum()), 'triangles': len(bodyTris),
                 'attributesSha256': bodyHashes, 'imagesSha256': bodyImageHashes},
        'head': {'file': headPath.name, 'sha256': HEAD_SHA, 'vertices': len(points), 'triangles': len(headTriangles)//3,
                 'uniformScale': HEAD_SCALE, 'forwardM': FORWARD_M, 'neckFitBelowM': NECK_LIMIT_M,
                 'neckBlendStartM': NECK_BLEND_START_M, 'preservedJawDepthM': JAW_DEPTH_M, 'neckFitVertices': stemCount},
    }
    report['reconstructionScope'][0] = '保持上版妮儿的身体、衣料及原骨架，接入用户提供的 Tripo 头部。'
    outputDir.mkdir(parents=True, exist_ok=True)
    destination = outputDir/'Model_Nier.glb'
    temporary = destination.with_suffix('.glb.tmp')
    temporary.write_bytes(cooked)
    temporary.replace(destination)
    (outputDir/'Data_Nier.json').write_text(json.dumps(report, ensure_ascii=False, indent=2)+'\n', encoding='utf-8', newline='\n')
    print(destination, len(cooked), report['output']['sha256'])


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path)
    parser.add_argument('head', type=Path)
    parser.add_argument('--baseline-report', type=Path)
    parser.add_argument('--output-dir', type=Path, default=Path(__file__).resolve().parents[1]/'Model/Character')
    args = parser.parse_args()
    Build(args.baseline, args.head, args.baseline_report or args.baseline.with_name('Data_Nier.json'), args.output_dir)
