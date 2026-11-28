"""Match the exposed steel shoulders of the decorative game model."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import Part, Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas


HEAD = 'Exterior_ShortTransverseHead71'
SHOULDERS = ('Exterior_FoldedRoundShoulder47_-1', 'Exterior_FoldedRoundShoulder47_1')


def FairOuterNormals(doc, views):
    source = Part(doc,views,HEAD,allowTranslation=True)
    points,normals,tangents = [channel[source[2]] for channel in source[1]]
    low, high = points.min(0), points.max(0)
    phase = (points-low)/(high-low)
    across, up, along = phase.T
    side = 2*across-1
    length = 2*along-1
    visible = Ramp(.44,.87,abs(side))*Ramp(.37,.78,up)*Ramp(.34,.87,normals[:,1])
    corner = Ramp(.02,.88,abs(length))
    offset = np.column_stack((.27*side,np.zeros(len(side)),.21*length*corner))
    active = visible > .001
    smoothed = normals.copy()
    smoothed[active] = Unit(normals[active]+visible[active,None]*offset[active])
    frame = tangents.copy()
    forward = tangents[active,:3]
    forward -= smoothed[active]*(forward*smoothed[active]).sum(1,keepdims=True)
    frame[active,:3] = Unit(forward)
    Store(doc,views,source,(points,smoothed,frame))
    return int(active.sum())


def DressOuterSteel(doc, views, part):
    primitive, material, indices = Surface(doc,part)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
    field, coverage, _ = SurfaceAtlas(doc,views,primitive,orm.shape[:2][::-1],
                                     padding=2,indexSpan=indices)
    source = Part(doc,views,part,allowTranslation=True)
    points = source[1][0][source[2]]
    side, up, length, nx, ny, nz, bend = np.moveaxis(field,-1,0)
    low, high = points.min(0),points.max(0)
    elevation = (up-low[1])/(high[1]-low[1])
    plane = coverage*Ramp(.33,.73,elevation)*Ramp(.32,.85,ny)
    curve = Ramp(.17,.63,np.hypot(nx,nz))*Ramp(.31,.84,ny)
    curve *= .68+.32*Ramp(.09,.37,bend)
    offset = next((node.get('translation',(0.,0.,0.)) for node in doc['nodes']
                   if node['extras']['SourceObject']==part),(0.,0.,0.))
    worldSide,worldLength = side+offset[0],length+offset[2]
    patina = GrainNoise(399*worldSide,281*worldLength,1673)
    scuffs = GrainNoise(1803*worldSide,984*worldLength,1997)
    if part==HEAD:
        edge = abs(2*(side-low[0])/(high[0]-low[0])-1)
        plane *= .33+.67*Ramp(.32,.88,edge)
        satin = 141
        tone = [92,95,91]
        strength = .62
    else:
        satin = 131
        tone = [83,87,84]
        strength = .45
    ambient = Ramp(128,226,orm[:,:,0].astype('f'))
    visible = plane*(.72+.28*ambient)
    worn = curve*visible*(.55+.45*patina)
    speckle = Resize(11*(patina-.5)+12*(scuffs-.5),color)
    target = np.array(tone,dtype='f')+speckle[...,None]
    rgb = color[:,:,:3].astype('f')
    adjusted = rgb + strength*Resize(visible-.63*worn,color)[...,None]*(target-rgb)
    adjusted += Resize(worn,color)[...,None]*[13,14,12]
    painted = color.copy()
    painted[:,:,:3] = np.rint(np.clip(adjusted,0,255))
    rough = orm[:,:,1].astype('f')
    finish = rough + .79*visible*(satin+16*(scuffs-.5)-rough)
    finish += .49*worn*(98-finish)
    packed = orm.copy()
    packed[:,:,1] = np.rint(np.clip(finish,0,255))
    return BlendImage(doc,views,colorIndex,color,painted)+BlendImage(doc,views,ormIndex,orm,packed)


def FinishSteelShoulders(doc, views):
    rounded = FairOuterNormals(doc,views)
    images = []
    for part in (HEAD,*SHOULDERS):
        images += DressOuterSteel(doc,views,part)
    assert rounded>35
    doc['asset']['extras']['version'] = 'Type38_SteelShoulders50'
    result = {'outerNormals': rounded, 'images': sorted(set(images))}
    print('Steel shoulders',result,flush=True)
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest=ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest=json.loads((args.input/'Data_Type38_511.json').read_text(encoding='utf8'))
    lod=json.loads((args.input/'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_PlateGlint49'
    manifest['steelShoulders']=FinishSteelShoulders(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
