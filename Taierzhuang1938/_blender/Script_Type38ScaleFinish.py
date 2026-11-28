"""Calibrate the decorative scale's aged steel finish on the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from PIL import Image

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38EdgeHighlights import BevelMask
from Script_Type38ExteriorFinish import FrameEngraving, ReadGlb
from Script_Type38PhotoFinish import SIGHT
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets


BACKING = 'SightDetail335_CentralVisibleBacking_ART_ASSUMED_DEPTH'


def DressScaleRails(doc, views):
    primitive, material, indices = Surface(doc,SIGHT)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
    _, normal = Texture(doc,views,material['normalTexture'])
    field, coverage = Raster(doc,views,primitive,orm.shape[:2][::-1],indices)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field,-1,0)
    assert color.shape[:2] == normal.shape[:2] == orm.shape[:2]
    marks = FrameEngraving(Image.fromarray(normal))
    rangeFace = Ramp(-.369,-.359,length) * (1 - Ramp(-.316,-.306,length))
    rails = coverage * rangeFace * Ramp(.38,.82,ny)
    exposed = Ramp(132,223,orm[:,:,0].astype('f'))
    protection = 1 - Ramp(.07,.44,marks)
    strength = Resize(rails,orm)*protection*(.80+.20*exposed)
    curve = BevelMask(field,coverage>.9,False,False)
    narrowTurn = Ramp(.24,.66,np.hypot(nx,nz)) * Ramp(.39,.85,ny)
    oldFinish = GrainNoise(128*side,212*length,5803)
    grain = GrainNoise(1461*side,1146*length,7463)
    polish = np.maximum(.56*curve,.75*narrowTurn)*(.51+.49*Ramp(.26,.79,oldFinish))
    polish = Resize(polish,orm)*strength
    tone = np.array([107,109,102],dtype='f')+Resize(19*(oldFinish-.5)+11*(grain-.5),color)[...,None]
    base = color[:,:,:3].astype('f')
    revised = base + .90*strength[...,None]*(tone-base)
    revised += polish[...,None]*[21,21,19]
    painted = color.copy()
    painted[:,:,:3] = np.rint(np.clip(revised,0,255))
    pbr = orm.copy()
    rough = orm[:,:,1].astype('f')
    satin = 167+Resize(16*(grain-.5)+13*(oldFinish-.5),orm)
    pbr[:,:,1] = np.rint(np.clip(rough + .64*strength*(satin-rough)
                               - .55*polish*np.maximum(0,rough-95),0,255))
    alloy = orm[:,:,2].astype('f')
    pbr[:,:,2] = np.rint(np.clip(alloy+.57*strength*(234-alloy)+.33*polish*(246-alloy),0,255))
    markPixels = marks>.68
    assert np.array_equal(painted[markPixels],color[markPixels])
    return BlendImage(doc,views,colorIndex,color,painted)+BlendImage(doc,views,ormIndex,orm,pbr)


def DressDecorativeBacking(doc, views):
    primitive, material, indices = Surface(doc,BACKING)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
    field, coverage = Raster(doc,views,primitive,orm.shape[:2][::-1],indices)
    side, up, length, _, ny, _, _ = np.moveaxis(field,-1,0)
    visible = coverage*Ramp(.52,.91,ny)
    oxidation = GrainNoise(394*side,129*length,9153)
    brushed = GrainNoise(1791*side,185*length,6017)
    matte = .72*Resize(visible,orm)
    toned = np.array([105,109,103],dtype='f')+Resize(15*(oxidation-.5)+12*(brushed-.5),color)[...,None]
    base = color[:,:,:3].astype('f')
    painted = color.copy()
    painted[:,:,:3] = np.rint(np.clip(base+Resize(matte,color)[...,None]*(toned-base),0,255))
    pbr = orm.copy()
    rough = orm[:,:,1].astype('f')
    pbr[:,:,1] = np.rint(rough+matte*(Resize(144+16*(oxidation-.5),orm)-rough))
    metal = orm[:,:,2].astype('f')
    pbr[:,:,2] = np.rint(metal+matte*(222-metal))
    return BlendImage(doc,views,colorIndex,color,painted)+BlendImage(doc,views,ormIndex,orm,pbr)


def FinishScaleAppearance(doc, views):
    images = DressScaleRails(doc,views) + DressDecorativeBacking(doc,views)
    doc['asset']['extras']['version'] = 'Type38_ScaleFinish48'
    result = {'images': sorted(set(images))}
    print('Scale finish',result,flush=True)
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
    assert doc['asset']['extras']['version']=='Type38_WristFinish47'
    manifest['scaleFinish']=FinishScaleAppearance(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
