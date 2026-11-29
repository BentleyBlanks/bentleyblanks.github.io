"""Separate the visible guard face, polished rim and dark inner finish."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import GUARD
from Script_Type38ReferenceFit import GuardFaceField
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


def FinishGuardSteel(doc, views):
    primitive, material, indices = Surface(doc,GUARD)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
    field, coverage = Raster(doc,views,primitive,orm.shape[:2][::-1],indices)
    side, up, length, nx, ny, _, _ = np.moveaxis(field,-1,0)
    _, (points, _, _) = Track(doc,views,GUARD)
    depth = (points[:,1].max()-up)/np.ptp(points[:,1])
    inset = GuardFaceField(doc,views,field)
    age = GrainNoise(173*length,628*(up+.2*side),8049)
    flecks = GrainNoise(1360*length,1348*(up+.28*side),5172)
    bow = coverage * Ramp(.259,.47,depth)
    flank = bow * Ramp(.35,.82,abs(nx)) * Ramp(.49,2.15,inset)
    bevel = bow * Ramp(.23,.63,abs(nx)) * (1 - Ramp(1.25,3.8,inset))
    inside = bow * Ramp(.44,.83,ny) * (1 - Ramp(.30,.61,abs(nx))) * Ramp(.47,.65,depth)
    air = Ramp(174,231,orm[:,:,0].astype('f'))
    openFace = Resize(flank,orm) * air
    exposedEdge = Resize(bevel*(.52+.48*age),orm) * air
    darkFace = Resize(inside,orm)

    brightSteel = np.array([106,109,105],dtype='f')+Resize(16*(age-.5)+17*(flecks-.5),color)[...,None]
    darkSteel = np.array([39,41,38],dtype='f')+Resize(11*(age-.5),color)[...,None]
    base = color[:,:,:3].astype('f')
    revised = base + .74*Resize(openFace,color)[...,None]*(brightSteel-base)
    revised += .68*Resize(darkFace,color)[...,None]*(darkSteel-revised)
    revised += Resize(exposedEdge,color)[...,None]*[23,25,22]
    painted = color.copy()
    painted[:,:,:3] = np.rint(np.clip(revised,0,255))

    rough = orm[:,:,1].astype('f')
    satin = 124+Resize(18*(flecks-.5)+12*(age-.5),orm)
    finish = rough + .59*openFace*(satin-rough)
    finish += .70*darkFace*(154-finish)
    finish -= .47*exposedEdge*np.maximum(0,finish-83)
    packed = orm.copy()
    packed[:,:,1] = np.rint(np.clip(finish,0,255))
    alloy = orm[:,:,2].astype('f')
    oxidized = alloy + .79*openFace*(165-alloy)
    oxidized += .53*exposedEdge*(248-oxidized)
    packed[:,:,2] = np.rint(np.clip(oxidized,0,255))
    images = BlendImage(doc,views,colorIndex,color,painted)
    images += BlendImage(doc,views,ormIndex,orm,packed)
    images += RefineMicroNormal(doc,views,material,.32*openFace+.34*exposedEdge,1.)
    doc['asset']['extras']['version']='Type38_GuardFinish51'
    result = {'images':sorted(set(images))}
    print('Guard finish',result,flush=True)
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
    assert doc['asset']['extras']['version']=='Type38_SteelShoulders50'
    manifest['guardFinish']=FinishGuardSteel(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
