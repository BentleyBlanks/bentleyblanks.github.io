"""Shape the moving glint on the decorative steel cover of the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ScaleFinish import BACKING
from Script_Type38SeatFit import Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track


def CrownBackingNormal(doc, views, primitive, material, indices):
    index, normal = Texture(doc, views, material['normalTexture'])
    field, coverage, _ = SurfaceAtlas(doc,views,primitive,normal.shape[:2][::-1],
                                     padding=2,indexSpan=indices)
    _, (points, normals, tangents) = Track(doc,views,BACKING)
    side, _, length, _, ny, _, _ = np.moveaxis(field,-1,0)
    center = .5*(points.min(0)+points.max(0))
    span = np.ptp(points,axis=0)
    across = np.clip(2*(side-center[0])/span[0],-1,1)
    along = np.clip(2*(length-center[2])/span[2],-1,1)
    amount = coverage*Ramp(.52,.93,ny)
    used = amount > .001
    # The broad crown is a shading field on the existing exterior artwork.
    # Tangent orientation is read from the asset, including its UV handedness.
    surface, tangent = Unit(normals.mean(0)), Unit(tangents[:,:3].mean(0))
    binormal = np.cross(surface,tangent)*np.sign(tangents[:,3].mean())
    offset = np.column_stack((
        .083*across[used]+.012*along[used],
        np.zeros(used.sum()),
        .328*along[used]+.029*along[used]**3,
    ))
    visible = amount[used,None]
    n = normal[used,:3].astype('f')/127.5-1
    n[:,:2] += visible*(offset@np.column_stack((tangent,binormal)))
    shading = normal.copy()
    shading[used,:3] = np.rint((Unit(n)+1)*127.5)
    return BlendImage(doc,views,index,normal,shading),field,amount


def FinishPlateGlint(doc, views):
    primitive, material, indices = Surface(doc,BACKING)
    images, field, amount = CrownBackingNormal(doc,views,primitive,material,indices)
    index, orm = Texture(doc,views,material['occlusionTexture'])
    side, _, length, _, _, _, _ = np.moveaxis(field,-1,0)
    steel = GrainNoise(688*side+4.7,143*length,7657)
    weight = Resize(amount,orm)
    rough = orm[:,:,1].astype('f')
    satin = Resize(137+17*(steel-.5),orm)
    revised = orm.copy()
    revised[:,:,1] = np.rint(np.clip(rough+.71*weight*(satin-rough),0,255))
    images += BlendImage(doc,views,index,orm,revised)
    doc['asset']['extras']['version'] = 'Type38_PlateGlint49'
    result = {'images': sorted(set(images))}
    print('Plate glint',result,flush=True)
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
    assert doc['asset']['extras']['version']=='Type38_ScaleFinish48'
    manifest['plateGlint']=FinishPlateGlint(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
