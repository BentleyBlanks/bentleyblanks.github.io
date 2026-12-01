"""Rebuild the decorative disk's straight brushed band and front-face return."""
import argparse
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38AlbumRearExterior import BACK, ContactPass
from Script_Type38HeelPatina import FilterScan, ReadGrain
from Script_Type38RoundDisplayDisk import StoreDiskSurface
from Script_Type38SeatFit import PLATE, STOCK, Unit
from Script_Type38SpecimenDetails import BlendImage
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets, StockShadingBasis, SurfaceAtlas
from Script_Type38TailProfile import COLLAR, DISK, Track
from Script_Type38WristStain import RestoreWristStain


def WornSector(row):
    return Ramp(23,28,row)*(1-Ramp(44,49,row))


def StraightenBand(doc, views):
    entry, (old, _, tangents) = Track(doc,views,DISK)
    points = old.astype('d').copy()
    uvIndex = entry[0]['TEXCOORD_0']
    allUv = Attribute(doc,views,uvIndex,2).copy()
    uv = allUv[entry[2]]
    starts = [i*73+int(i>=13) for i in range(24)]
    hub = starts[13]-1
    if len(points)!=1754 or not np.allclose(uv[hub],[.408,.48]):
        raise ValueError('Unexpected display-disk UV layout')

    def Ring(i):
        return points[starts[i]:starts[i]+73]

    center = points[hub,:2]
    directions = Unit(Ring(22)[:,:2]-center)
    radius = np.median(np.linalg.norm(Ring(17)[:26,:2]-center,axis=1))
    # Confine the closed decorative hollow to the front return. The entire
    # cylindrical wall has an identical section at every axial station.
    front = Ring(13)
    frontRadius = np.linalg.norm(front[:,:2]-center,axis=1)/radius
    inset = np.maximum(0.,.978-frontRadius)
    plane = front[0,2]+.012*radius
    for i,rad,weight,depth,drop in [(14,.991,.93,.022,.26),(15,.998,.18,.035,.13)]:
        row=Ring(i)
        row[:,:2]=center+radius*(rad-weight*inset[:,None])*directions
        row[:,2]=plane-radius*(depth+drop*inset)
    for i,rad in [(16,1.),(17,1.),(18,1.),(19,1.),(20,1.),(21,.993)]:
        Ring(i)[:,:2]=center+radius*rad*directions

    # Allocate UV width to the front return according to its surface length.
    # Both chart boundaries and the rest of the disk retain their original UVs.
    sides=np.stack([Ring(i) for i in range(13,23)])
    distance=np.linalg.norm(np.diff(sides,axis=0),axis=2)
    fractions=np.vstack((np.zeros(73),np.cumsum(distance,axis=0)/distance.sum(0)))
    remap=Ramp(.006,.068,inset)
    for i,station in enumerate(fractions,start=13):
        chart=uv[starts[i]:starts[i]+73,0]
        chart+=remap*(.75+.23*station-chart)

    accessor=doc['accessors'][uvIndex]
    views[accessor['bufferView']]=allUv.astype('<f4').tobytes()
    if 'min' in accessor:
        accessor['min']=allUv.min(0).tolist()
        accessor['max']=allUv.max(0).tolist()
    radialNormals=np.column_stack((directions,np.zeros(73)))
    StoreDiskSurface(doc,views,entry,points,uv,starts,tangents,sideNormals=radialNormals)
    return center.copy(),radius


def FinishBandMaps(doc,views,cache,center,radius):
    primitive,material,span=Surface(doc,DISK)
    pbr=material['pbrMetallicRoughness']
    baseIndex,base=Texture(doc,views,pbr['baseColorTexture'])
    normIndex,normal=Texture(doc,views,material['normalTexture'])
    ormIndex,orm=Texture(doc,views,material['occlusionTexture'])
    if base.shape[:2]!=normal.shape[:2] or base.shape[:2]!=orm.shape[:2]:
        raise ValueError('Expected a shared resolution on the display-band maps')
    h,w=base.shape[:2]
    field,covered,_=SurfaceAtlas(doc,views,primitive,(w,h),padding=4,indexSpan=span)
    u=(np.arange(w)+.5)/w
    row=((np.arange(h)+.5)/h-.025)*72/.83
    zone=covered*(u>.74)*(row[:,None]<73)*WornSector(row[:,None])
    rows,cols=np.nonzero(zone>0)
    position=field[rows,cols,:3].copy()
    p=Attribute(doc,views,primitive['attributes']['POSITION'],3)
    pivot=np.r_[center,p[949,2]]
    point=(position-pivot)/radius

    # Sample the existing unaffected side finish at the same axial depth.
    # This avoids restoring the obsolete oblique crease on the new unwrap.
    chart=Attribute(doc,views,primitive['attributes']['TEXCOORD_0'],2)
    cleanRings=1+73*np.arange(13,23)
    sourceU=np.interp(position[:,2],p[cleanRings,2][::-1],chart[cleanRings,0][::-1])
    donorCols=np.clip(np.rint(sourceU*w-.5).astype(int),0,w-1)
    donorRows=((row>6)&(row<21))|((row>52)&(row<67))
    colourProfile=np.median(base[donorRows,:,:3],axis=0)
    ormProfile=np.median(orm[donorRows,:,:3],axis=0)
    scan=gaussian_filter(FilterScan(cache,'steel',6),1.)
    axes=abs(field[rows,cols,3:6])**4
    axes/=np.maximum(1e-8,axes.sum(1,keepdims=True))
    def Grain(q):
        result=np.zeros(len(q))
        for axis in range(3):
            a,b=q[:,(axis+1)%3],q[:,(axis+2)%3]
            result+=axes[:,axis]*ReadGrain(scan,.37+.22*a+.045*b,.43+.27*b-.032*a)
        return np.tanh(result/15.)
    grain=Grain(point)
    face=Ramp(.25,.83,field[rows,cols,5])
    color=base.copy()
    maps=orm.copy()
    weight=zone[rows,cols]
    desired=colourProfile[donorCols]+(3*grain+9*face)[:,None]
    prior=base[rows,cols,:3].astype('f')
    color[rows,cols,:3]=np.rint(np.clip(prior+weight[:,None]*(desired-prior),0,255))
    for channel,target in [(0,255.),(1,ormProfile[donorCols,1]+4*grain-9*face),(2,ormProfile[donorCols,2]-4*face)]:
        prior=orm[rows,cols,channel].astype('f')
        maps[rows,cols,channel]=np.rint(np.clip(prior+weight*(target-prior),0,255))

    # Very fine wear follows the surface. The cylindrical reflection comes
    # from the true radial mesh normals instead of a painted wave in this map.
    _,_,n,t,b=StockShadingBasis(doc,views,primitive,field,zone>0)
    step=.002
    gradient=np.column_stack([(Grain(point+offset)-Grain(point-offset))/(2*step) for offset in step*np.eye(3)])
    micro=Unit(np.column_stack((-.00016*(gradient*t).sum(1),-.00016*(gradient*b).sum(1),np.ones(len(rows)))))
    prior=normal[rows,cols,:3].astype('f')/127.5-1
    relief=normal.copy()
    relief[rows,cols,:3]=np.rint(127.5*(1+Unit(prior+weight[:,None]*(micro-prior))))
    changes=(BlendImage(doc,views,baseIndex,base,color)+BlendImage(doc,views,normIndex,normal,relief)
             +BlendImage(doc,views,ormIndex,orm,maps))
    return changes,ormIndex,zone


def ApplyBandContact(doc,views,oldAO,sideIndex,zone):
    newAO,samples=ContactPass(doc,views,{DISK,COLLAR,BACK,STOCK,PLATE})
    images=[]
    for index,new in newAO.items():
        with Image.open(io.BytesIO(views[doc['images'][index]['bufferView']])) as bitmap:
            original=np.array(bitmap)
        maps=original.copy()
        corrected=original[:,:,0].astype('f')+new.astype('f')-oldAO[index].astype('f')
        if index==sideIndex:
            corrected+=zone*(new-corrected)
        maps[:,:,0]=np.rint(np.clip(corrected,0,255))
        images+=BlendImage(doc,views,index,original,maps)
    return images,samples


def FinishStraightBand(doc,views,cache):
    oldAO,_=ContactPass(doc,views,{DISK,COLLAR,BACK,STOCK,PLATE})
    center,radius=StraightenBand(doc,views)
    images,sideIndex,zone=FinishBandMaps(doc,views,cache,center,radius)
    contacts,samples=ApplyBandContact(doc,views,oldAO,sideIndex,zone)
    images+=contacts
    stainImages=RestoreWristStain(doc,views)
    doc['asset']['extras']['version']='Type38_BandAndStain117'
    return {'images':sorted(set(images+stainImages)),'stainImages':stainImages,'aoSamples':samples}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--cache',type=Path,default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args=parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest=ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest=json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod=json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_RoundDisplayDisk116'
    manifest['straightBand']=FinishStraightBand(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
