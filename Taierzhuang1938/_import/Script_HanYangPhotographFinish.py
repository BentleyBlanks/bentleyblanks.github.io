"""Refine the visible oil and steel wear on the photographed R42 exterior."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

import moderngl
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangPhotographDetails import CROSS, FORE_BAND, REAR_BAND, TUBE, Tile
from Script_HanYangReferenceFinish import LEAF, SEAT, FOREWOOD, STOCK, ReduceNormal
from Script_HanYangUsageWear import Byte, Linear, Srgb
from Script_HanYangWearAndEdges import AtlasImage, Bake, ConvexTurns, MODEL, PartStreams, ReadAsset, REPORT, Smoothstep

BASE = '173R-20261128R42'
VERSION = '173R-20261128R43'
TARGETS = {STOCK:0, FOREWOOD:1, LEAF:2, SEAT:3, CROSS:4, TUBE:5, REAR_BAND:6, FORE_BAND:6}
FILMS = {STOCK: (.55,.145), FOREWOOD: (.62,.216)}
VERTEX = """#version 330
in vec2 uv;
in vec3 position, normal;
in vec4 tangent;
in float edge;
out vec3 point, faceNormal;
out vec4 frameTangent;
out float bevel;
void main() {
    gl_Position = vec4(uv*2.-1.,0.,1.);
    point=position;
    faceNormal=normal;
    frameTangent=tangent;
    bevel=edge;
}
"""


def Raster(context, program, name, streams, indices, tile, atlas):
    x,y,w,h=tile
    height,width=atlas[:2]
    uv=(streams['TEXCOORD_0']*(width,height)-(x,y))/(w,h)
    assert np.all(uv>=0) and np.all(uv<=1),name
    uv=uv.astype(np.float32)
    p,n=streams['POSITION'],streams['NORMAL']
    edge=np.zeros(len(p),np.float32) if name in FILMS else ConvexTurns(p,n,indices)
    program['surface']=TARGETS[name]
    program['lower']=tuple(p.min(axis=0))
    program['upper']=tuple(p.max(axis=0))
    draw={'uv':uv,'position':p,'normal':n,'tangent':streams['TANGENT'],'edge':edge}
    masks,slopes,hit=Bake(context,program,(w,h),(4,2,1),[(draw,indices)])
    covered=hit[:,:,0]==255
    assert covered.any(),name
    if not covered.all():
        nearest=distance_transform_edt(~covered,return_distances=False,return_indices=True)
        masks=masks[nearest[0],nearest[1]]
        slopes=slopes[nearest[0],nearest[1]]
    return masks,slopes,covered


def ResizeMask(channel, shape):
    return np.asarray(Image.fromarray(channel).resize(shape,Image.Resampling.BOX),np.float32)/255.


def DressWood(name, base, orm, normal, oil, masks, slopes, beforeWeight):
    zone,polish,matte,scuff=(masks.astype(np.float32)/255.).transpose(2,0,1)
    active=zone>=1./255.
    marks,outside=scuff[active],zone[active]
    rgb=Linear(base[active])
    oldAo=orm[:,:,0][active].astype(np.float32)/255.
    rough=orm[:,:,1][active].astype(np.float32)/255.
    if name==STOCK:
        rgb+=.0085*marks[:,None]*np.array([1.,.83,.66],np.float32)
        rough+=.064*matte[active]+.095*marks-.033*polish[active]
        dents=(slopes[active].astype(np.float32)-128.)/380.
        normal[active]=ReduceNormal(normal[active],np.ones(len(dents),np.float32),dents)
    else:
        # Weathered fibres shift towards a subdued grey-brown in the rubbed areas.
        weather=outside*(.23+.47*matte[active]+.30*marks)
        depth=Smoothstep(.13,.61,1.-oldAo)
        luma=rgb@np.array([.2126,.7152,.0722],np.float32)
        rgb+=(luma[:,None]-rgb)*(.54*weather)[:,None]
        rgb*=(1.-.145*outside*(.43+.57*weather))[:,None]
        rgb+=(.0045*weather+.021*outside*depth)[:,None]*np.array([1.,.88,.76],np.float32)
        rough+=.083*marks-.075*polish[active]
        normal[active]=ReduceNormal(normal[active],1.-.29*outside*depth)
    base[active]=Byte(Srgb(rgb))
    orm[:,:,1][active]=Byte(np.clip(rough,.16,.86))

    shape=oil.shape[1::-1]
    side=ResizeMask(masks[:,:,0],shape)
    shine=ResizeMask(masks[:,:,1],shape)
    breaks=ResizeMask(masks[:,:,3],shape)
    old=oil[:,:,0].astype(np.float32)/255.
    newWeight=FILMS[name][0]
    if name==STOCK:
        matteFilm=ResizeMask(masks[:,:,2],shape)
        hold=1.-.24*side*(1.-shine)
        strength=(beforeWeight*hold+(newWeight-beforeWeight)*shine)*(1.-.14*matteFilm)
        absorbed=.49
    else:
        islands=Smoothstep(.28,.78,shine)*side
        strength=beforeWeight+(newWeight-beforeWeight)*islands
        absorbed=.17
    oil[:,:,0]=Byte(old*strength*(1.-absorbed*breaks)/newWeight)


def DressSteel(name, base, orm, normal, masks, slopes):
    zone,polish,oxide,grain=(masks.astype(np.float32)/255.).transpose(2,0,1)
    rgb=Linear(base)
    rough,metal=orm[:,:,1:].astype(np.float32).transpose(2,0,1)/255.
    if name==LEAF:
        exposed=Smoothstep(.075,.70,polish)
        panel=zone*(1.-exposed)
        rgb*=(1.-.76*panel)[:,:,None]
        abrasion=(grain-.5)*(.52+.48*oxide)
        rgb*=(1.+.58*panel*abrasion)[:,:,None]
        add=.156*polish+.003*panel*grain
        rough+=(.72+.07*oxide-rough)*(.62*panel)
    elif name in (SEAT,CROSS):
        rgb*=(1.-.20*zone*(1.-.66*polish))[:,:,None]
        add=.043*polish+.005*zone*grain
    else:
        rgb*=(1.-.135*zone*oxide*(1.-.77*polish))[:,:,None]
        add=.045*polish+.004*zone*grain*(1.-oxide)
    tone=np.array([.97,1.005,1.032] if name in (TUBE,REAR_BAND,FORE_BAND)
                  else [1.,.975,.943],np.float32)
    rgb+=add[:,:,None]*tone
    base[:]=Byte(Srgb(rgb))
    rough+=(.014 if name==LEAF else .06)*zone*oxide*(1.-polish)
    polishedRoughness=.187 if name==LEAF else .224
    rough+=(polishedRoughness+.052*oxide-rough)*(.82*polish)
    metal+=(.993-metal)*(.61*polish)
    orm[:,:,1]=Byte(np.clip(rough,.16,.85))
    orm[:,:,2]=Byte(metal)
    d=(slopes.reshape(-1,2).astype(np.float32)-128.)/380.
    normal[:]=ReduceNormal(normal.reshape(-1,3),(1.-.30*polish).ravel(),d).reshape(normal.shape)


def Main(source, output):
    if source.resolve()==output.resolve():
        raise ValueError('Use a separate staging directory')
    model=source/MODEL
    report=json.loads((source/REPORT).read_text(encoding='utf8'))
    baseline=sha256(model.read_bytes()).hexdigest()
    assert baseline==report['gameSha256'] and report['exteriorFinish']['version']==BASE
    doc,blocks=ReadAsset(model)
    original=blocks.copy()
    nodes=[n for n in doc['nodes'] if n['name'] in TARGETS]
    groups={}
    for node,slot,streams,indices in PartStreams(doc,blocks,nodes):
        groups.setdefault(slot,[]).append((node['name'],streams,indices))
    assert {part for items in groups.values() for part,_,_ in items}==TARGETS.keys()

    records={row['name']:row for row in report['texturePayloads']}
    changed=set()

    def Pixels(image):
        with Image.open(BytesIO(blocks[image['bufferView']])) as picture:
            return np.array(picture.convert('RGB'))

    def Store(image,pixels):
        pixels=np.ascontiguousarray(pixels)
        stream=BytesIO()
        Image.fromarray(pixels).save(stream,'WEBP',lossless=True,method=4)
        payload=stream.getvalue()
        index=image['bufferView']
        if payload==blocks[index]:
            return
        with Image.open(BytesIO(payload)) as decoded:
            assert np.array_equal(np.asarray(decoded.convert('RGB')),pixels),image['name']
        blocks[index]=payload
        records[image['name']].update(sha256=sha256(payload).hexdigest(),
                                      sourceSha256=sha256(pixels.tobytes()).hexdigest())
        changed.add(image['name'])

    statistics={}
    context=moderngl.create_standalone_context()
    shader='#version 330\n'+Path(__file__).with_name('Shader_HanYangPhotographFinish.frag').read_text(encoding='utf-8-sig')
    program=context.program(vertex_shader=VERTEX,fragment_shader=shader)
    films={}
    try:
        for slot,parts in groups.items():
            material=doc['materials'][slot]
            pbr=material['pbrMetallicRoughness']
            images=[AtlasImage(doc,ref) for ref in (pbr['baseColorTexture'],pbr['metallicRoughnessTexture'],material['normalTexture'])]
            base,orm,normal=map(Pixels,images)
            assert base.shape==orm.shape==normal.shape
            ao=orm[:,:,0].copy()
            for name,streams,indices in parts:
                tile=Tile(report,name,base.shape)
                x,y,w,h=tile
                area=np.s_[y:y+h,x:x+w]
                masks,slopes,covered=Raster(context,program,name,streams,indices,tile,base.shape)
                if name in FILMS:
                    assert len(parts)==1 and not orm[:,:,2].any()
                    coat=material['extensions']['KHR_materials_clearcoat']
                    film=AtlasImage(doc,coat['clearcoatTexture'])
                    oil=Pixels(film)
                    DressWood(name,base[area],orm[area],normal[area],oil,masks,slopes,coat['clearcoatFactor'])
                    strength,roughness=FILMS[name]
                    coat.update(clearcoatFactor=strength,clearcoatRoughnessFactor=roughness)
                    films[name]={'weight':strength,'roughness':roughness,'map':film['name']}
                    Store(film,oil)
                else:
                    DressSteel(name,base[area],orm[area],normal[area],masks,slopes)
                stats={'tile':list(tile),'coverageMeans':np.round(masks[covered].mean(axis=0)/255.,5).tolist()}
                statistics[name]=stats
                print(name,stats['coverageMeans'],flush=True)
            assert np.array_equal(ao,orm[:,:,0]),material['name']
            for image,data in zip(images,(base,orm,normal)):
                Store(image,data)
    finally:
        program.release()
        context.release()

    imageViews={i['bufferView']:i['name'] for i in doc['images']}
    assert {imageViews[i] for i,(a,b) in enumerate(zip(original,blocks)) if a!=b}==changed
    description='R43: broken oil and pale fibres, rubbed sight rails and localized fore-end wear.'
    exterior=report['exteriorFinish']
    exterior.update(version=VERSION, photographSurfaceFinish={
        'previousSha256':baseline,'parts':statistics,'films':films,'changedMaps':sorted(changed),
    })
    exterior['referenceFinish']['woodFilms'].update(stockClearcoatFactor=FILMS[STOCK][0],
        stockFilmRoughness=FILMS[STOCK][1],forewoodClearcoatFactor=FILMS[FOREWOOD][0],
        forewoodFilmRoughness=FILMS[FOREWOOD][1])
    report['materialMatch']['version']=VERSION
    report['rebake']=description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    target=output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256']=sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
    print(VERSION,len(changed),'image payloads',report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(arg) for arg in sys.argv[1:]))
