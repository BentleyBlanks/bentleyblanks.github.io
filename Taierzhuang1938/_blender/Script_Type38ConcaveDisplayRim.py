"""Give the existing decorative face cutout a concave side silhouette."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38AlbumRearExterior import BACK, ContactPass
from Script_Type38RoundDisplayDisk import StoreDiskSurface
from Script_Type38SeatFit import PLATE, STOCK, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StraightBand import ApplyBandContact, FinishBandMaps
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import COLLAR, DISK, Track


def ContinueFaceOutline(doc, views):
    entry, (old, _, tangents) = Track(doc, views, DISK)
    points = old.astype('d').copy()
    sideCount = 72
    starts = [i*(sideCount+1)+int(i>=13) for i in range(24)]
    hub = starts[13]-1
    uvIndex = entry[0]['TEXCOORD_0']
    allUv = Attribute(doc, views, uvIndex, 2).copy()
    uv = allUv[entry[2]]
    if len(points)!=1754 or not np.allclose(uv[hub],[.408,.48]):
        raise ValueError('Unknown decorative disk chart')

    def Ring(i):
        return points[starts[i]:starts[i]+sideCount+1]

    # Carry the already-authored front outline around the band. The short
    # rear bevel follows the same silhouette instead of crossing the opening.
    center = points[hub,:2].copy()
    front = Ring(12)[:,:2]-center
    outside = np.r_[0:24,50:72]
    faceRadius = np.median(np.linalg.norm(front[outside],axis=1))
    radius = np.median(np.linalg.norm(Ring(17)[outside,:2]-center,axis=1))
    profile = front/faceRadius
    radial = Unit(profile)
    inset = 1-np.linalg.norm(profile,axis=1)
    affected = inset>1e-5
    affected |= np.roll(affected,1) | np.roll(affected,-1)
    for i in range(14,24):
        row = Ring(i)
        outer = np.median(np.linalg.norm(row[outside,:2]-center,axis=1))
        row[affected,:2] = center+outer*profile[affected]
        row[affected,2] = np.median(row[outside,2])
    # Allocate texels by distance along each meridian. Only the local
    # cutout needs a different allocation; keep both chart boundaries pinned.
    sides = np.stack([Ring(i) for i in range(13,23)])
    lengths = np.linalg.norm(np.diff(sides,axis=0),axis=2)
    fractions = np.vstack((np.zeros(sideCount+1),np.cumsum(lengths,axis=0)/lengths.sum(0)))
    for i,fraction in enumerate(fractions,start=13):
        strip = uv[starts[i]:starts[i]+sideCount+1]
        strip[affected,0] = .75+.23*fraction[affected]

    # The wall normals follow the concave contour, not a convex cylinder.
    # Use the same normal along each generator, including the floor of the
    # cut, to avoid diagonal highlights under side lighting.
    edges = Unit(np.roll(profile[:-1],-1,axis=0)-profile[:-1])
    along = Unit(edges+np.roll(edges,1,axis=0))
    outward = np.column_stack((along[:,1],-along[:,0]))
    outward = np.vstack((outward,outward[0]))
    outward = np.where(affected[:,None],outward,radial)
    normals = np.column_stack((outward,np.zeros(len(outward))))
    views[doc['accessors'][uvIndex]['bufferView']] = allUv.astype('<f4').tobytes()
    StoreDiskSurface(doc,views,entry,points,uv,starts,tangents,sideNormals=normals)
    return center,radius,Unit(np.sum(radial*inset[:,None],axis=0))


def DressInset(doc, views, center, radius, direction):
    images=[]
    for part in (DISK,COLLAR):
        primitive,material,span=Surface(doc,part)
        pbr=material['pbrMetallicRoughness']
        baseIndex,base=Texture(doc,views,pbr['baseColorTexture'])
        ormIndex,orm=Texture(doc,views,material['occlusionTexture'])
        field,covered=Raster(doc,views,primitive,base.shape[1::-1],span)
        xy=(field[:,:,:2]-center)/radius
        sector=Ramp(.68,.91,Unit(xy)@direction)
        if part==DISK:
            u=(np.arange(field.shape[1])+.5)/field.shape[1]
            v=(np.arange(field.shape[0])[:,None]+.5)/field.shape[0]
            weight=covered*(u>.74)*(v<.87)*sector*(1-Ramp(.77,.99,np.linalg.norm(xy,axis=2)))
            # Wear is stronger on the exposed shoulders of the relief. Its
            # concave floor retains a darker satin finish under moving light.
            across=np.array([-direction[1],direction[0]])
            flank=Ramp(.24,.83,abs(field[:,:,3:5]@across))
            tint=np.array([104.,106.,102.])+(32.*flank)[:,:,None]
            roughness=140.-36.*flank
            metalness=213.+24.*flank
        else:
            # Reduce the isolated mirror glint on the exposed painted backing.
            weight=covered*sector*Ramp(.04,.58,field[:,:,5])
            tint=np.broadcast_to([66.,67.,64.],field[:,:,:3].shape)
            roughness,metalness=182.,233.
            coat=material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
            index,film=Texture(doc,views,coat)
            result=film.copy()
            result[:,:,0]=np.rint(film[:,:,0]*(1-.91*Resize(weight,film)))
            images+=BlendImage(doc,views,index,film,result)
        color=base.copy()
        rgb=base[:,:,:3].astype('f')
        grain=np.clip((rgb[:,:,0]-103)*.21,-7.,7.)
        color[:,:,:3]=np.rint(np.clip(rgb+Resize(weight,base)[:,:,None]*(Resize(tint,base)+grain[:,:,None]-rgb),0,255))
        maps=orm.copy()
        for channel,target in [(1,roughness),(2,metalness)]:
            prior=orm[:,:,channel].astype('f')
            maps[:,:,channel]=np.rint(prior+.9*Resize(weight,orm)*(Resize(np.broadcast_to(target,field.shape[:2]),orm)-prior))
        images+=BlendImage(doc,views,baseIndex,base,color)+BlendImage(doc,views,ormIndex,orm,maps)
    return images


def FinishConcaveDisplayRim(doc, views, cache):
    oldAO,_ = ContactPass(doc,views,{DISK,COLLAR,BACK,STOCK,PLATE})
    center,radius,direction = ContinueFaceOutline(doc,views)
    images,sideIndex,zone = FinishBandMaps(doc,views,cache,center,radius)
    images+=DressInset(doc,views,center,radius,direction)
    contacts,samples = ApplyBandContact(doc,views,oldAO,sideIndex,zone)
    doc['asset']['extras']['version'] = 'Type38_ConcaveDisplayRim118'
    return {'images':sorted(set(images+contacts)),'aoSamples':samples}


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
    assert doc['asset']['extras']['version']=='Type38_BandAndStain117'
    manifest['concaveDisplayRim']=FinishConcaveDisplayRim(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
