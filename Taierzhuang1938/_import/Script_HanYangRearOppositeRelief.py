"""Finish the two visible side profiles of the game's rear decorative cover."""

from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import sys

import moderngl
import numpy as np

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit, TAIL
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangFrontReturn import WritePart
from Script_HanYangRearExterior import RetouchAtlas, ToByte
from Script_HanYangRearContourFit import Control, FitSurfaceFrames
from Script_HanYangWearAndEdges import Bake, MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261202R82'
VERSION = '173R-20261202R83'
# Four connected face pairs on the left outer skin of the pinned R82 cover.
SIDE_PATCH = [165,696,166,697,218,750,219,751]


def FitReliefInlet(points):
    x,y,z = points.T
    side = 1.-Smoothstep(-.01355,-.0089,x)
    along = Smoothstep(-.1155,-.1086,z)*(1.-Smoothstep(-.089,-.080,z))
    top = Smoothstep(.025,.0395,y)
    outside = .00086*Smoothstep(.0104,.0151,-x)*Smoothstep(.030,.0371,y)
    outside *= Smoothstep(-.1173,-.1121,z)*(1.-Smoothstep(-.0818,-.0761,z))
    lip = .00067*Control(points[:,[0,2]],[.01382,-.07912],[.00226,.00492])
    return np.column_stack((x+outside,y-.00306*side*along*top+lip*Smoothstep(.033,.0369,y),z))


def FitCoverClearance(points):
    x,y,z = points.T
    inner = Smoothstep(.0087,.01115,-x)*(1.-Smoothstep(.01225,.01407,-x))
    along = Smoothstep(-.1198,-.1098,z)*(1.-Smoothstep(-.095,-.086,z))
    height = Smoothstep(.0326,.0373,y)*(1.-Smoothstep(.0434,.0477,y))
    lip = Smoothstep(.0119,.01335,-x)*(1.-Smoothstep(.0156,.01715,-x))
    lip *= Smoothstep(.0395,.0410,y)*(1.-Smoothstep(.04225,.04410,y))
    lip *= Smoothstep(-.110,-.104,z)*(1.-Smoothstep(-.084,-.079,z))
    return np.column_stack((x-.00084*inner*along*height,y-.00048*lip,z))


def AddOppositeRelief(streams, indices):
    """Raise the visible side relief in the game's existing static cover."""
    triangles = indices.reshape(-1,3)
    patch = triangles[SIDE_PATCH]
    ids,inside = np.unique(patch,return_inverse=True)
    assert len(patch)==8 and len(ids)==9
    profile = {key:values[ids] for key,values in streams.items()}
    points = profile['POSITION'].astype(np.float64)
    ctr = points.mean(axis=0)
    assert -.016<ctr[0]<-.013 and -.105<ctr[2]<-.095
    assert (points[:,0]<-.0116).all()
    height = np.max(np.abs(points[:,1]-ctr[1]))

    pairs = defaultdict(list)
    for row in patch:
        for j,a in enumerate(row):
            b = row[(j+1)%3]
            pairs[tuple(sorted((a,b)))].append((a,b))
    border = [value[0] for value in pairs.values() if len(value)==1]
    assert len(border)==8 and all(len(value)<=2 for value in pairs.values())
    assert len({a for a,b in border})==len(border)
    assert {a for a,b in border}=={b for a,b in border}

    # The photo's outline expands toward the rounded end. The base and bevel
    # are part of the same static mesh as the surrounding game cover.
    def Raise(points):
        x,y,z = points.T
        bulge = Smoothstep(-.114,-.094,z)
        shoulder = (.00094*bulge)*np.clip(abs(y-ctr[1])/height,0.,1.)**2
        crown = .00158*Smoothstep(ctr[1]-.00042,ctr[1]+.00165,y)
        crown *= 1.-.68*Smoothstep(-.103,-.091,z)
        rounded = .00089*Smoothstep(-.098,-.086,z)
        rounded *= 1.-Smoothstep(.00046,.00291,abs(y-ctr[1]))
        return np.column_stack((x-.00181-.00204*bulge-rounded,
            ctr[1]+.83*(y-ctr[1])+.00062+crown,
            ctr[2]+.89*(z-ctr[2])-shoulder))

    raised,_ = ApplyFit(profile,Raise)
    uv = profile['TEXCOORD_0']
    raised['TEXCOORD_0'] = (.80*uv+.20*uv.mean(axis=0)).astype(uv.dtype)
    start = len(streams['POSITION'])
    newIndex = dict(zip(ids,np.arange(start,start+len(ids))))
    bridge = [(a,b,newIndex[b]) for a,b in border]+[(a,newIndex[b],newIndex[a]) for a,b in border]
    replaced = triangles.copy()
    replaced[SIDE_PATCH] = inside.reshape(-1,3)+start
    result = np.vstack((replaced,np.asarray(bridge,dtype=indices.dtype))).ravel()
    return ({key:np.concatenate((array,raised[key])) for key,array in streams.items()},result)


MASK_VERTEX = """#version 330
in vec2 uv;
void main() { gl_Position=vec4(2.*uv-1.,0.,1.); }
"""
MASK_FRAGMENT = """#version 330
uniform float weight;
out float mask;
void main() { mask=weight; }
"""


def FinishRelief(context, program, _name, streams, indices, tile, pixels):
    x,y,w,h = tile
    height,width = pixels[0].shape[:2]
    uv = (streams['TEXCOORD_0']*(width,height)-(x,y))/(w,h)
    mapped = {'uv':uv.astype('f4')}
    countRoof = len(SIDE_PATCH)*3
    weights = np.zeros((h,w),dtype='f4')
    for part, amount in ((indices[:countRoof],.84),(indices[countRoof:],.47)):
        program['weight'] = amount
        field, = Bake(context,program,(w,h),(1,),[(mapped,part)])
        weights = np.maximum(weights,field[:,:,0].astype('f4')/255.)
    rows,cols = np.where(weights>.001)
    assert len(rows)>100
    blend = weights[rows,cols]
    index = (rows+y,cols+x)
    color,orm,normal = (p[index].astype('f4') for p in pixels)
    color += ((96.-color.mean(axis=1))*.72*blend)[:,None]
    orm[:,0] += (np.maximum(226.,orm[:,0])-orm[:,0])*.74*blend
    orm[:,1] += (109.-orm[:,1])*.62*blend
    orm[:,2] += (221.-orm[:,2])*.35*blend
    normal += ((np.array([128.,128.,255.])-normal)*(.21*blend[:,None]))
    for image,values in zip(pixels,(color,orm,normal)):
        image[index] = ToByte(values)


def RefineReliefFinish(doc, blocks, report, slot, streams, faces):
    chart = faces.reshape(-1,3)
    selected = np.vstack((chart[SIDE_PATCH],chart[-16:])).ravel()
    context = moderngl.create_standalone_context(require=330)
    program = context.program(vertex_shader=MASK_VERTEX,fragment_shader=MASK_FRAGMENT)
    try:
        return RetouchAtlas(doc,blocks,report,slot,[(TAIL,streams,selected)],
            context,program,refine=FinishRelief)
    finally:
        program.release()
        context.release()


def Main(source, output):
    assert source.resolve()!=output.resolve()
    baseline = sha256((source/MODEL).read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert report['gameSha256']==baseline and report['exteriorFinish']['version']==BASE
    doc,blocks = ReadAsset(source/MODEL)
    nodes = [node for node in doc['nodes'] if node.get('name') in {TAIL,STOCK}]
    parts = {node['name']:(node,material,streams,indices)
             for node,material,streams,indices in PartStreams(doc,blocks,nodes)}
    node,slot,streams,indices = parts[TAIL]
    shell,clearanceMoved = FitSurfaceFrames(streams,indices,FitCoverClearance,(0,1))
    finished,newIndices = AddOppositeRelief(shell,indices)
    added = (len(newIndices)-len(indices))//3
    assert added==16 and report['triangles']+added<=report['exteriorFinish']['triangleLimit']
    WritePart(doc,blocks,node,finished,newIndices)
    stock,_,wood,faces = parts[STOCK]
    inset,moved = FitSurfaceFrames(wood,faces,FitReliefInlet,(0,1))
    StoreStreams(doc,blocks,stock,inset,faces,wood)
    finish = RefineReliefFinish(doc,blocks,report,slot,finished,newIndices)
    next(part for part in report['parts'] if part['part']==TAIL)['gameTriangles']+=added
    report['triangles']+=added
    doc['asset']['extras']['gameTriangles']=report['triangles']
    description = 'R83 fitted side relief and clean cover seam'
    report['exteriorFinish'].update(version=VERSION,oppositeRelief={
        'baseSha256':baseline,'addedCoverTriangles':added,'inletVerticesMoved':moved,'clearanceVerticesMoved':clearanceMoved,
        'changedMaps':finish,
    })
    report['materialMatch']['version']=VERSION
    report['rebake']=description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    target = output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256'] = sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION,report['triangles'],report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
