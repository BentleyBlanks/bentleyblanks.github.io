"""Match the visible rear metal of the HanYang 173R game prop to the review photograph."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

import cv2
import moderngl
import numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit, TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangPhotographDetails import Tile
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import AtlasImage, Bake, MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261130R78'
VERSION = '173R-20261202R79'
CENTER_Y = .04194
WING = 'RearTab'
BODY = 'RearCockingExterior'
CAP = 'RearSmallCover'
PIN = 'RearSmallPin'
STRIP = 'RearTopExternalLever'

# Stations of the exterior visible in the review. All points are in the
# normalized 173R asset space. The gameplay pivots and hierarchy are untouched.
# Each row is axial position, height, crosswise centre, half-width,
# half-height, slope across the face, and the rise of its lips.
WING_SECTIONS = [
    (.00330,.05108,-.07355,.00105,.00142,0.,0.),
    (.00270,.05119,-.07350,.00184,.00190,0.,0.),
    (.00075,.05140,-.07340,.00204,.00199,-.00020,.00006),
    (-.00190,.05184,-.07303,.00226,.00153,-.00043,.00012),
    (-.00460,.05208,-.07184,.00269,.00075,-.00063,.00018),
    (-.00715,.05175,-.06926,.00314,.00049,-.00090,.00037),
    (-.01020,.05110,-.06585,.00371,.00041,-.00136,.00059),
    (-.01382,.05114,-.06230,.00440,.00042,-.00163,.00084),
    (-.01605,.05178,-.06183,.00433,.00041,-.00164,.00094),
    (-.01765,.05224,-.06151,.00376,.00038,-.00132,.00082),
    (-.01884,.05263,-.06143,.00242,.00031,-.00070,.00059),
    (-.01909,.05289,-.06146,.00112,.00019,-.00031,.00008),
]
STRIP_SECTIONS = [
    (-.1351,.05084,0.,.00102,.00111,0.,0.),
    (-.13470,.05117,0.,.00194,.00194,0.,0.),
    (-.13319,.05160,0.,.00258,.00270,0.,0.),
    (-.11240,.05152,0.,.00272,.00291,0.,0.),
    (-.08360,.05169,0.,.00271,.00291,0.,0.),
    (-.08020,.05178,0.,.00317,.00308,0.,0.),
    (-.07745,.05157,0.,.00322,.00290,0.,0.),
    (-.07627,.05116,0.,.00246,.00229,0.,0.),
]


def FitTailBody(points):
    x, y, z = points.T
    shoulder = Smoothstep(-.108, -.076, z)
    upper = Smoothstep(CENTER_Y, CENTER_Y+.0078, y)
    return np.column_stack((x*(1.-.09*shoulder),
                            y+.00105*shoulder*upper, z+.0038*shoulder))


# Spread the tight R78 bevel rings over the neck and the round lip.
CAP_DEPTH = PchipInterpolator(
    [-.0780, -.05681, -.05658, -.05631, -.05617, -.05534, -.05513, -.05491, -.05480],
    [-.0784, -.06430, -.06260, -.06010, -.05838, -.05584, -.05524, -.05491, -.05480],
)
CAP_RADIUS = PchipInterpolator(
    [-.078, -.0643, -.0626, -.0601, -.05838, -.05584, -.0548],
    [1.12, .88, .89, .93, .97, 1.00, 1.02],
)


def FitCap(points):
    x, y, z = points.T
    depth = np.clip(z, CAP_DEPTH.x[0], CAP_DEPTH.x[-1])
    aft = CAP_DEPTH(depth)+z-depth
    radius = CAP_RADIUS(np.clip(aft,CAP_RADIUS.x[0],CAP_RADIUS.x[-1]))
    bottom = 1.-Smoothstep(-.0075, -.0058, y-CENTER_Y)
    foot = .00095*bottom*(1.-Smoothstep(.0009,.0019,abs(x)))*Smoothstep(-.0584,-.0559,aft)
    return np.column_stack((x*radius, CENTER_Y+(y-CENTER_Y)*radius-foot, aft))


def FitPin(points):
    x, y, z = points.T
    return np.column_stack((x, y, -.05480+(z+.05480)*.38))


def FitCheeks(points):
    x, y, z = points.T
    flank = Smoothstep(.006, .0105, abs(x))
    span = Smoothstep(-.119, -.105, z)*(1.-Smoothstep(-.086, -.0756, z))
    wall = Smoothstep(.0353, .0455, y)
    shoulder = flank*span*wall
    lowerLip = Smoothstep(.005, .0068, abs(x))*(1.-Smoothstep(.0095, .0114, abs(x)))
    lowerLip *= Smoothstep(-.087, -.076, z)*(1.-Smoothstep(-.060, -.049, z))
    lowerLip *= Smoothstep(.033, .041, y)
    return np.column_stack((x+np.sign(x)*.00085*shoulder,
                            y+.0049*shoulder+.0015*lowerLip, z+.0028*shoulder))


def Unit(vectors):
    return vectors/np.linalg.norm(vectors, axis=-1, keepdims=True)


def Loft(sections, sideCount, axis, tile, atlas, padding, *, shape=None, centerCaps=False):
    """Closed, smooth section mesh with a lengthwise chart and two end islands."""
    angle = np.arange(sideCount)*2.*np.pi/sideCount-np.pi/2.
    cosine, sine = np.cos(angle), np.sin(angle)
    axial, height, centre, width, halfHeight, slope, curl = np.asarray(sections).T
    otherAxis = 2-axis
    curve = np.empty((len(sections), sideCount, 3))
    curve[:,:,axis] = axial[:,None]
    curve[:,:,otherAxis] = centre[:,None]+width[:,None]*cosine
    curve[:,:,1] = (height[:,None]+halfHeight[:,None]*sine
                    +slope[:,None]*cosine+curl[:,None]*cosine**2)
    if shape is not None:
        curve = shape(curve)

    ringVector = np.roll(curve,-1,axis=1)-np.roll(curve,1,axis=1)
    lengthVector = np.gradient(curve, abs(axial-axial[0]), axis=0)
    normals = Unit(np.cross(ringVector,lengthVector))
    tangent = Unit(lengthVector-(lengthVector*normals).sum(axis=2,keepdims=True)*normals)
    stride = sideCount+1
    faces = []
    for row in range(len(sections)-1):
        for side in range(sideCount):
            a=row*stride+side
            b=a+stride
            faces.extend(((a,a+1,b+1),(a,b+1,b)))

    seam = np.arange(stride)%sideCount
    points = list(curve[:,seam].reshape(-1,3))
    vertexNormals = list(normals[:,seam].reshape(-1,3))
    frames = list(np.column_stack((tangent[:,seam].reshape(-1,3),-np.ones(len(points)))))
    u = .025+.95*(axial-axial[0])/(axial[-1]-axial[0])
    v = np.linspace(.035,.716,stride)
    texcoords = list(np.stack(np.meshgrid(u,v,indexing='ij'),axis=-1).reshape(-1,2))

    sign = np.sign(axial[-1]-axial[0])
    for end, facing, centreU in ((0,-sign,.22),(-1,sign,.48)):
        start = len(points)
        points.extend(curve[end])
        capNormal = np.eye(3)[axis]*facing
        capTangent = np.eye(3)[otherAxis]
        handedness = np.cross(capNormal,capTangent)[1]
        vertexNormals.extend([capNormal]*sideCount)
        frames.extend([np.r_[capTangent,handedness]]*sideCount)
        texcoords.extend(np.column_stack((centreU+.075*cosine,.856+.092*sine)))
        if centerCaps:
            center = len(points)
            points.append(curve[end].mean(axis=0))
            vertexNormals.append(capNormal)
            frames.append(np.r_[capTangent,handedness])
            texcoords.append((centreU,.856))
            capFaces = [(center,start+corner,start+(corner+1)%sideCount) for corner in range(sideCount)]
        else:
            capFaces = [(start,start+corner,start+corner+1) for corner in range(1,sideCount-1)]
        faces.extend((a,c,b) if end==0 else (a,b,c) for a,b,c in capFaces)

    x,y,w,h = tile
    texcoords = (np.array([x+padding,y+padding])
                 +np.asarray(texcoords)*np.array([w-2*padding,h-2*padding])) / atlas
    indices = np.asarray(faces,dtype='<u2')
    points = np.asarray(points,dtype='<f4')
    normals = np.asarray(vertexNormals,dtype='<f4')
    a,b,c = points[indices].transpose(1,0,2)
    faceNormals = np.cross(b-a,c-a)
    assert np.all((faceNormals*normals[indices].mean(axis=1)).sum(axis=1)>0)
    return {'POSITION':points,'NORMAL':normals,'TEXCOORD_0':texcoords.astype('<f4'),
            'TANGENT':np.asarray(frames,dtype='<f4')},indices.ravel()


FITS = {BODY: FitTailBody, CAP: FitCap, PIN: FitPin, TAIL: FitCheeks}
PROFILES = {WING: (WING_SECTIONS, 12, 0), STRIP: (STRIP_SECTIONS, 16, 2)}


def FitFinish(name, tile, base, orm, normal):
    """Continuous neutral steel over the new surfaces and chart padding."""
    x,y,w,h = tile
    region = np.s_[y:y+h,x:x+w]
    rng = np.random.default_rng(793 if name==WING else 1979)

    def Grain(width, height):
        sample = rng.standard_normal((height,width)).astype('f4')
        return cv2.resize(sample,(w,h),interpolation=cv2.INTER_CUBIC)

    satin = .7*Grain(11,12)+.24*Grain(53,37)
    steel = .7*satin+.36*Grain(13,98)+.25*Grain(157,151)
    hNoise = .33*Grain(20,63)+.65*Grain(139,176)
    dy,dx = np.gradient(hNoise)
    frame = Unit(np.stack((dx*.19,-dy*.19,np.ones_like(dx)),axis=2))
    pigment = 76. if name==WING else 69.
    rough = 91. if name==WING else 118.
    base[region] = ToByte(pigment+7.2*steel[:,:,None]+np.array([2.,0.,-3.]))
    orm[region + (0,)] = 255
    orm[region + (1,)] = ToByte(rough+11.*satin)
    orm[region + (2,)] = ToByte(238.+8.*satin)
    normal[region] = ToByte(127.5+127.5*frame)


def ToByte(samples):
    return np.clip(samples,0.,255.).round().astype(np.uint8)


VERTEX = """#version 330
in vec2 uv;
in vec3 point, normal;
out vec3 p, n;
void main() {
    gl_Position = vec4(2.*uv-1.,0.,1.);
    p = point;
    n = normal;
}
"""

FRAGMENT = """#version 330
uniform int fitting;
in vec3 p, n;
out vec2 masks;
void main() {
    if (fitting==0) {
        float flank = smoothstep(.15,.58,abs(normalize(n).x));
        float raised = smoothstep(.040,.049,p.y);
        float run = smoothstep(-.123,-.108,p.z)*(1.-smoothstep(-.081,-.074,p.z));
        float lip = smoothstep(.034,.042,p.y)*(1.-smoothstep(-.056,-.046,p.z));
        masks = vec2(flank*max(raised*run,.35*lip),0.);
    } else {
        float disc = smoothstep(-.0575,-.0550,p.z)*smoothstep(.15,.86,normalize(n).z);
        float neck = smoothstep(-.075,-.069,p.z)*(1.-smoothstep(-.059,-.056,p.z));
        masks = vec2(disc,neck*(1.-disc));
    }
}
"""


def RefineFittedSteel(context, program, name, streams, indices, tile, base, orm, normal):
    x,y,w,h = tile
    height,width = base.shape[:2]
    uv = (streams['TEXCOORD_0']*(width,height)-(x,y))/(w,h)
    program['fitting'] = 0 if name==TAIL else 1
    masks, = Bake(context,program,(w,h),(2,),[({
        'uv':uv.astype('f4'), 'point':streams['POSITION'], 'normal':streams['NORMAL'],
    },indices)])
    row,col = np.where(masks.any(axis=2))
    primary,secondary = masks[row,col].T.astype('f4')/255.
    samples = (row+y,col+x)
    pigment,surface,frames = (item[samples].astype('f4') for item in (base,orm,normal))
    if name==TAIL:
        sheen = np.maximum(63.-pigment.mean(axis=1),0.)*.36*primary
        pigment += sheen[:,None]
        surface[:,0] += (np.maximum(surface[:,0],215.)-surface[:,0])*.87*primary
        surface[:,1] += (123.-surface[:,1])*.56*primary
        weight = .39*primary
    else:
        sheen = np.maximum(94.-pigment.mean(axis=1),0.)*.62*primary
        pigment += sheen[:,None]
        surface[:,0] += (np.maximum(surface[:,0],226.)-surface[:,0])*.69*secondary
        surface[:,1] += (108.-surface[:,1])*(.43*primary+.46*secondary)
        weight = .55*primary+.66*secondary
    frames += (np.array([128.,128.,255.])-frames)*weight[:,None]
    base[samples],orm[samples],normal[samples] = map(ToByte,(pigment,surface,frames))

def RetouchAtlas(doc, blocks, report, slot, parts, context, program, *, refine=None):
    material = doc['materials'][slot]
    pbr = material['pbrMetallicRoughness']
    maps = [AtlasImage(doc, item) for item in
            (pbr['baseColorTexture'], pbr['metallicRoughnessTexture'], material['normalTexture'])]
    pixels = []
    for item in maps:
        with Image.open(BytesIO(blocks[item['bufferView']])) as picture:
            pixels.append(np.array(picture.convert('RGB')))
    for name, streams, indices in parts:
        tile = Tile(report,name,pixels[0].shape)
        if refine is not None:
            refine(context,program,name,streams,indices,tile,pixels)
        elif name in PROFILES:
            FitFinish(name,tile,*pixels)
        else:
            RefineFittedSteel(context,program,name,streams,indices,tile,*pixels)
    changed = []
    records = {item['name']:item for item in report['texturePayloads']}
    for item, values in zip(maps,pixels):
        stream = BytesIO()
        Image.fromarray(values).save(stream,'WEBP',lossless=True,method=4)
        payload = stream.getvalue()
        with Image.open(BytesIO(payload)) as decoded:
            assert np.array_equal(np.asarray(decoded.convert('RGB')),values),item['name']
        blocks[item['bufferView']] = payload
        records[item['name']].update(sha256=sha256(payload).hexdigest(),
                                     sourceSha256=sha256(values.tobytes()).hexdigest())
        changed.append(item['name'])
    return changed


def Main(source, output):
    assert source.resolve()!=output.resolve()
    baseline = sha256((source/MODEL).read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert report['gameSha256']==baseline and report['exteriorFinish']['version']==BASE
    doc, blocks = ReadAsset(source/MODEL)
    names = FITS.keys() | PROFILES.keys()
    nodes = [node for node in doc['nodes'] if node.get('name') in names]
    assert names=={node['name'] for node in nodes}
    stats, finishGroups = {}, {}
    for node, slot, streams, indices in PartStreams(doc, blocks, nodes):
        name = node['name']
        assert not {'translation','rotation','scale','matrix'}.intersection(node), name
        if name in PROFILES:
            tile = report['batching']['tiles'][name]
            fitted, faces = Loft(*PROFILES[name], tile['placement'], tile['size'], report['batching']['gutter'])
            assert len(faces)==len(indices)
            WritePart(doc,blocks,node,fitted,faces.astype(indices.dtype))
            stats[name] = {'profileVertices': len(fitted['POSITION'])}
        else:
            fitted, changed = ApplyFit(streams, FITS[name])
            StoreStreams(doc, blocks, node, fitted, indices, streams)
            stats[name] = {'movedVertices': int(changed.sum())}
            faces = indices
        if name in PROFILES or name in (CAP,TAIL):
            finishGroups.setdefault(slot,[]).append((name,fitted,faces))

    context = moderngl.create_standalone_context(require=330)
    program = context.program(vertex_shader=VERTEX,fragment_shader=FRAGMENT)
    changedMaps = []
    try:
        for slot, parts in finishGroups.items():
            changedMaps.extend(RetouchAtlas(doc,blocks,report,slot,parts,context,program))
    finally:
        program.release()
        context.release()
    description = 'R79 photographed rear exterior fit'
    report['exteriorFinish'].update(version=VERSION, rearPhotoFit={
        'baseSha256': baseline, 'parts': stats, 'changedMaps': sorted(changedMaps),
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION, rebake=description)
    output.mkdir(parents=True, exist_ok=True)
    target = output/MODEL
    WriteGlb(target, doc, blocks)
    report['gameSha256'] = sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION, report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
