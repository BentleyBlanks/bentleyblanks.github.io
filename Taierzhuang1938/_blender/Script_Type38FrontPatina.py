"""Match the asymmetric aged finish of the visible front steel."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ForeFinish import FRONT_SHELL, UPPER_GUARDS
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas


def FinishFrontPatinaMap(doc, views, part):
    primitive,material,indices=Surface(doc,part)
    colorIndex,color=Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex,orm=Texture(doc,views,material['occlusionTexture'])
    field,coverage,valid=SurfaceAtlas(doc,views,primitive,orm.shape[:2][::-1],
                                     padding=2,indexSpan=indices)
    side,up,length,nx,_,nz,_=np.moveaxis(field,-1,0)
    turn=BevelMask(field,valid,False,False)
    air=Ramp(133,229,orm[:,:,0].astype('f'))
    age=GrainNoise(231*length,327*(up+.19*side),4687)
    fine=GrainNoise(1721*length,1190*(up+.24*side),1771)
    # The warm deposit follows the broad visible side. Leave the small
    # polished roll free to return the light as the camera moves.
    ends=1-Ramp(.36,.77,abs(nz))
    worn=(1-.71*turn)*(.76+.24*age)*coverage*air*ends
    left=worn*Ramp(.21,.77,-nx)*Ramp(.0025,.006,-side)
    right=worn*Ramp(.22,.77,nx)*Ramp(.0025,.006,side)
    if part==FRONT_SHELL:
        left*=.26
        right*=.47
        leftTone=[109,97,81]
        rightTone=[72,90,102]
        leftRough,rightRough=147,139
        leftMetal,rightMetal=183,211
    else:
        if part==UPPER_GUARDS[0]:
            left*=.75
            right*=.77
        leftTone=[121,85,62]
        rightTone=[88,90,84]
        leftRough,rightRough=163,185
        leftMetal,rightMetal=174,196
    speckle=Resize(17*(age-.5)+13*(fine-.5),color)[...,None]
    warm=np.array(leftTone,dtype='f')+speckle
    cool=np.array(rightTone,dtype='f')+speckle
    rgb=color[:,:,:3].astype('f')
    result=rgb+.94*Resize(left,color)[...,None]*(warm-rgb)
    result+=.84*Resize(right,color)[...,None]*(cool-rgb)
    tinted=color.copy()
    tinted[:,:,:3]=np.rint(np.clip(result,0,255))
    ormOut=orm.copy()
    rough,metal=(orm[:,:,c].astype('f') for c in (1,2))
    fleck=13*(fine-.5)
    ormOut[:,:,1]=np.rint(np.clip(rough+.83*left*(leftRough+fleck-rough)
                                +.85*right*(rightRough+fleck-rough),0,255))
    ormOut[:,:,2]=np.rint(np.clip(metal+.58*left*(leftMetal-metal)
                                +.55*right*(rightMetal-metal),0,255))
    return BlendImage(doc,views,colorIndex,color,tinted)+BlendImage(doc,views,ormIndex,orm,ormOut)


def FinishFrontPatina(doc, views):
    images=[]
    for part in (FRONT_SHELL,*UPPER_GUARDS):
        images+=FinishFrontPatinaMap(doc,views,part)
    doc['asset']['extras']['version']='Type38_FrontPatina52'
    result={'images':sorted(set(images))}
    print('Front patina',result,flush=True)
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
    assert doc['asset']['extras']['version']=='Type38_GuardFinish51'
    manifest['frontPatina']=FinishFrontPatina(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
