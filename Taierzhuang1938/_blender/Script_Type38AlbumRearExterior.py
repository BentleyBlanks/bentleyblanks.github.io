"""Sculpt the closed exterior display surfaces for the album 44 game-art variant."""
import argparse
import copy
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.spatial.transform import Rotation

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38RearDisplayFairing import FaceAreas, WeightedNormals
from Script_Type38RearFinish import BakeRearFinish
from Script_Type38SeatFit import AXES, PLATE, STOCK, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38HeelPatina import FilterScan, ReadGrain
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets, StockShadingBasis, SurfaceAtlas
from Script_Type38TailProfile import COLLAR, COVER, DISK, Track, Transform
from Script_Type38WoodTone import Band

BACK = 'T38_435F2_VisualBackingRearEnd'


def BackingChart(doc, views):
    node = next(n for n in doc['nodes'] if n['extras'].get('SourceObject') == BACK)
    primitive, = doc['meshes'][node['mesh']]['primitives']
    attrs = primitive['attributes']
    arrays = [Attribute(doc,views,attrs[key],size) for key,size in zip(AXES,(3,3,4))]
    faces = Attribute(doc,views,primitive['indices'],3).astype('i')
    entry = (attrs,arrays,slice(0,len(arrays[0])),faces)
    return (entry,arrays), Rotation.from_quat(node.get('rotation',[0,0,0,1])).as_matrix(), np.asarray(node.get('translation',[0,0,0]))


def BuildOpaqueTrim(doc, views):
    """A closed decorative loft with two shoulders and a continuous dark top."""
    old,rot,loc = BackingChart(doc,views)
    original = old[1][0]@rot.T+loc
    low,high = original.min(0),original.max(0)
    middle = .5*(low+high)
    half = .5*(high-low)
    depth = high[2]-low[2]
    stations = [0,.008,.023,.56,.67,.72,.752,.778,.80,.835,.875,.912,.935,.955,.985,1.]
    sizes = [47]+[48]*14+[47]
    points,uv,faces,tangents,handed = [],[],[],[],[]
    loops=[]
    def Section(theta,z):
        a,b=np.cos(theta),np.sin(theta)
        dressed=Ramp(.65,.83,z)
        x=np.sign(a)*abs(a)**(1-.27*dressed)
        y=np.sign(b)*abs(b)**(1-.29*dressed)
        wings=Ramp(.22,.70,abs(x))*Ramp(.08,.56,b)
        top=Ramp(.12,.77,b)
        panel=Ramp(.707,.81,z)
        rim=Band(.918,.949,.983,1.,z)
        roll=1-.041*(1-Ramp(0,.023,z))-.060*Ramp(.976,1.,z)
        x*=roll*(1+.10*dressed+.045*rim)
        y=roll*y+.32*wings*panel-.39*top*panel+.095*top*rim
        return np.array([middle[0]+x*half[0],middle[1]+y*half[1],low[2]+z*depth])
    for z,count in zip(stations,sizes):
        ids=[]
        for j in range(count+1):
            t=2*np.pi*(j%count)/count
            ids.append(len(points))
            points.append(Section(t,z))
            uv.append([.014+.746*j/count,.012+.976*z])
            tangents.append(Section(t+.001,z)-Section(t-.001,z))
            handed.append(1.)
        loops.append(ids)
    for lower,upper in zip(loops,loops[1:]):
        m,n=len(lower)-1,len(upper)-1
        i=j=0
        while i<m or j<n:
            if i<m and (j==n or (i+1)*n<=(j+1)*m):
                faces.append([lower[i],lower[i+1],upper[j]])
                i+=1
            else:
                faces.append([lower[i],upper[j+1],upper[j]])
                j+=1
    sideCount=len(faces)
    capStart=len(points)
    for loop,sgn,vCenter in [(loops[0],-1.,.24),(loops[-1],1.,.73)]:
        center=len(points)
        pos=middle.copy()
        pos[2]=points[loop[0]][2]
        if sgn>0:
            pos[1]-=.39*half[1]
        points.append(pos)
        uv.append([.88,vCenter+.145*(pos[1]-middle[1])/half[1]])
        tangents.append([1,0,0])
        handed.append(sgn)
        border=[]
        for i in loop[:-1]:
            pt=points[i]
            border.append(len(points))
            points.append(pt)
            uv.append([.88+.092*(pt[0]-middle[0])/half[0],vCenter+.145*(pt[1]-middle[1])/half[1]])
            tangents.append([1,0,0])
            handed.append(sgn)
        for j,i in enumerate(border):
            k=border[(j+1)%len(border)]
            faces.append([center,i,k] if sgn>0 else [center,k,i])
    points=np.asarray(points)
    faces=np.asarray(faces)
    areas=FaceAreas(points,faces)
    if len(faces)!=len(old[0][3]) or np.any(np.linalg.norm(areas,axis=1)<1e-12):
        raise ValueError('Invalid display trim triangulation')
    normals=np.zeros_like(points)
    _,weld=np.unique(np.round(points[:capStart],9),axis=0,return_inverse=True)
    normals[:capStart]=WeightedNormals(areas[:sideCount],weld[faces[:sideCount]],int(weld.max()+1))[weld]
    normals[capStart:,2]=np.array(handed[capStart:])
    # Turn the narrow edge strips into the flat end face. Blending the cap
    # normals across its fan would cast long spokes over the entire face.
    for loop,sign in [(loops[0],-1.),(loops[-1],1.)]:
        normals[loop]=Unit(.48*normals[loop]+[0.,0.,.52*sign])
    if np.any((normals[faces].mean(1)*areas).sum(1)<=0):
        raise ValueError('Front-facing normals required on the closed trim')
    tangents=np.asarray(tangents)
    tangents=Unit(tangents-normals*(normals*tangents).sum(1,keepdims=True))
    pr,_,_=Surface(doc,BACK)
    def Write(index,values,dtype):
        data=values.astype(dtype)
        accessor=doc['accessors'][index]
        slot=accessor['bufferView']
        views[slot]=data.tobytes()
        doc['bufferViews'][slot]['byteLength']=len(views[slot])
        accessor['count']=len(data)
        if 'min' in accessor:
            accessor['min']=data.min(0).tolist()
        if 'max' in accessor:
            accessor['max']=data.max(0).tolist()
    attrs=pr['attributes']
    Write(attrs['POSITION'],(points-loc)@rot,'<f4')
    Write(attrs['NORMAL'],normals@rot,'<f4')
    Write(attrs['TEXCOORD_0'],np.asarray(uv),'<f4')
    Write(attrs['TANGENT'],np.column_stack((tangents@rot,handed)),'<f4')
    indexType=doc['accessors'][pr['indices']]['componentType']
    Write(pr['indices'],faces.reshape(-1,1),{5123:'<u2',5125:'<u4'}[indexType])


def SculptDisplay(doc, views, center, span):
    def CoverSkin(p):
        q = (p-center)/span
        side,up,along = q.T
        # A single affine taper keeps the long, thin triangles at the
        # shared paint seam planar even where the two UV charts split.
        end = (along+5.09)/4.64
        q[:,2] -= .66*end+.15*side+.10*up
        q[:,1] -= .093*end
        return center+span*q

    disk = Track(doc,views,DISK)
    collar = Track(doc,views,COLLAR)
    front = disk[1][0][949].astype('d')
    pivot = front.copy()
    neckStart = collar[1][0][:,2].min()
    neckDepth = np.ptp(collar[1][0][:,2])
    scale = .85
    roll = -.49
    cs,sn = np.cos(roll),np.sin(roll)
    rotation = np.array([[cs,-sn,0],[sn,cs,0],[0,0,1]])
    def EndTrim(p):
        return pivot+scale*((p-pivot)@rotation.T)

    def Apply(entry,warp):
        before = entry[1][0].astype('d')
        faces = entry[0][3]
        after = Transform(doc,views,entry,warp)
        if np.any((FaceAreas(before,faces)*FaceAreas(after,faces)).sum(1)<=0):
            raise ValueError('Reversed triangle in exterior display surface')
    for name in COVER:
        Apply(Track(doc,views,name),CoverSkin)
    BuildOpaqueTrim(doc,views)
    Apply(disk,EndTrim)
    def NeckTrim(p):
        result=EndTrim(p)
        offset=(1-scale)*(front[2]-neckStart)
        result[:,2]-=offset*(1-(p[:,2]-neckStart)/neckDepth)
        return result
    Apply(collar,NeckTrim)
    return dict(displayScale=scale,displayRoll=roll,displayPivot=pivot.tolist())


def ShadeShoulder(doc,views,name,center,span,cache):
    primitive,material,indices=Surface(doc,name)
    pbr=material['pbrMetallicRoughness']
    baseIndex,base=Texture(doc,views,pbr['baseColorTexture'])
    ormIndex,orm=Texture(doc,views,material['occlusionTexture'])
    field,covered=Raster(doc,views,primitive,base.shape[1::-1],indices)
    points=field[:,:,:3]
    normals=field[:,:,3:6]
    if name==BACK:
        _,rot,loc=BackingChart(doc,views)
        points=points@rot.T+loc
        normals=normals@rot.T
    side,up,along=np.moveaxis((points-center)/span,-1,0)
    weight=covered*Ramp(-2.12,-1.34,along)*Ramp(-.15,.19,up)
    variation=np.clip((Resize(base[:,:,0],field)-105)/55.,-1,1)
    if name==BACK:
        weight=covered
        crest=Ramp(.14,.32,abs(side))*(1-Ramp(.35,.43,abs(side)))
        scan=FilterScan(cache,'steel',6.)
        variation=np.tanh(ReadGrain(scan,.27+.34*side+.11*up,.43+.19*along)/14.)
        face=Ramp(.30,.74,normals[:,:,1])
        nose=Ramp(.20,.79,normals[:,:,2])
        shine=np.clip(crest*(.42+.58*face)+.47*nose+.38*Ramp(.27,.63,abs(normals[:,:,0])),0,1)
        tone=np.array([71,72,69])+(47*shine+5*variation)[...,None]
        roughTarget=133-43*shine+4*variation
    else:
        # Existing bent faces supply the reflection on the short rolled edge.
        shine=Ramp(.10,.64,normals[:,:,2])+ .32*Ramp(.40,.82,abs(normals[:,:,0]))
        shine=np.clip(shine,0,1)
        tone=np.array([73,76,75])+(45*shine+12*variation)[...,None]
        roughTarget=127-41*shine+6*variation
    rgb=base[:,:,:3].astype('f')
    color=base.copy()
    color[:,:,:3]=np.rint(np.clip(rgb+Resize(weight,base)[...,None]*(Resize(tone,base)-rgb),0,255))
    maps=orm.copy()
    rough=orm[:,:,1].astype('f')
    metal=orm[:,:,2].astype('f')
    maps[:,:,1]=np.rint(rough+Resize(weight,orm)*(Resize(roughTarget,orm)-rough))
    maps[:,:,2]=np.rint(metal+Resize(weight,orm)*(Resize(228+13*shine,orm)-metal))
    images=BlendImage(doc,views,baseIndex,base,color)+BlendImage(doc,views,ormIndex,orm,maps)
    if name==BACK:
        index,old=Texture(doc,views,material['normalTexture'])
        relief=old.copy()
        dv,du=np.gradient(variation)
        normal=Unit(np.dstack((-.034*du,.034*dv,np.ones_like(variation))))
        relief[:,:,:3]=np.rint(127.5*(1+Unit(Resize(normal,old))))
        images+=BlendImage(doc,views,index,old,relief)
    return images


def DressDisplayScallop(doc,views):
    pr,m,indices=Surface(doc,DISK)
    pbr=m['pbrMetallicRoughness']
    baseIndex,base=Texture(doc,views,pbr['baseColorTexture'])
    mapIndex,orm=Texture(doc,views,m['occlusionTexture'])
    reliefIndex,normal=Texture(doc,views,m['normalTexture'])
    h,w=normal.shape[:2]
    field,padded,valid=SurfaceAtlas(doc,views,pr,(w,h),padding=3,indexSpan=indices)
    u=(np.arange(w)+.5)/w
    v=(np.arange(h)[:,None]+.5)/h
    row=(v-.025)*72/.83
    across=(u-.75)/.23
    side=padded*(u>.74)*(v<.87)*Band(29,31.5,41.5,44,row)*(1-Ramp(.66,.92,across))
    # Give the closed scallop two readable planes under a moving light.
    # Preserve the fine brushed grain already baked into its side chart.
    broad=side*Band(.035,.13,.58,.77,across)
    rows,cols,n,t,b=StockShadingBasis(doc,views,pr,field,valid&(broad>.001))
    def WallNormal(low,high):
        selection=valid&(row>low)&(row<high)&(across>.15)&(across<.46)
        if not selection.any():
            raise ValueError('Missing sidewall shading region')
        return Unit(np.mean(field[selection,3:6],axis=0))
    left,right=WallNormal(31.7,34.3),WallNormal(39.1,41.2)
    blend=Ramp(34.8,38.4,row[rows])
    plane=Unit((1-blend)*left+blend*right)
    difference=plane-n
    change=np.column_stack([(difference*axis).sum(1) for axis in (t,b,n)])
    prior=normal[rows,cols,:3].astype('f')/127.5-1
    relief=normal.copy()
    relief[rows,cols,:3]=np.rint((1+Unit(prior+.70*broad[rows,cols,None]*change))*127.5)
    lip=side*(1-Ramp(.04,.19,across))
    satin=side*Ramp(.15,.58,across)
    color=base.copy()
    rgb=base[:,:,:3].astype('f')
    rgb+=Resize(lip,base)[...,None]*[23,24,22]-Resize(satin,base)[...,None]*[11,10,8]
    color[:,:,:3]=np.rint(np.clip(rgb,0,255))
    maps=orm.copy()
    maps[:,:,1]=np.rint(np.clip(orm[:,:,1].astype('f')-Resize(26*lip-7*satin,orm),0,255))
    return (BlendImage(doc,views,baseIndex,base,color)+BlendImage(doc,views,mapIndex,orm,maps)
            +BlendImage(doc,views,reliefIndex,normal,relief))


def DressExposedTimber(doc,views,center,span):
    pr,m,indices=Surface(doc,STOCK)
    index,base=Texture(doc,views,m['pbrMetallicRoughness']['baseColorTexture'])
    _,orm=Texture(doc,views,m['occlusionTexture'])
    field,covered=Raster(doc,views,pr,base.shape[1::-1],indices)
    side,height,length=np.moveaxis((field[:,:,:3]-center)/span,-1,0)
    pocket=covered*Band(-.95,-.63,-.09,.21,length)*Band(-.64,-.46,-.13,.01,height)
    pocket*=(1-Ramp(.43,.62,abs(side)))*(1-Ramp(26,88,Resize(orm[:,:,2],field)))
    rgb=base[:,:,:3].astype('f')
    weight=Resize(pocket,base)*Ramp(10,47,rgb[:,:,0]-rgb[:,:,2])
    grain=rgb@np.array([.53,.37,.10],dtype='f')
    stain=grain[...,None]*[.65,.52,.45]+[9,8,7]
    color=base.copy()
    color[:,:,:3]=np.rint(np.clip(rgb+weight[...,None]*(stain-rgb),0,255))
    return BlendImage(doc,views,index,base,color)


def ContactPass(doc, views, parts):
    baked=list(views)
    report=BakeRearFinish(Path(__file__).resolve().parents[2],copy.deepcopy(doc),baked,
                         polishMetal=False,partsFilter=parts)
    channels={}
    for index in report['images']:
        with Image.open(io.BytesIO(baked[doc['images'][index]['bufferView']])) as bitmap:
            channels[index]=np.asarray(bitmap)[:,:,0].copy()
    return channels,report['samples']


def FinishAlbumRearExterior(doc, views, cache):
    points=Track(doc,views,DISK)[1][0].astype('d')
    center=points.mean(0)
    span=np.ptp(points[:,0])
    nearby={*COVER,DISK,COLLAR,STOCK,PLATE}
    before,_=ContactPass(doc,views,nearby)
    info=SculptDisplay(doc,views,center,span)
    images=[]
    for name in (*COVER,BACK):
        images+=ShadeShoulder(doc,views,name,center,span,cache)
    images+=DressDisplayScallop(doc,views)
    images+=DressExposedTimber(doc,views,center,span)
    # Keep the hand-authored pore and groove AO on the original charts.
    # The closed trim has a new unwrap and receives a fresh bake instead.
    _,material,_=Surface(doc,BACK)
    backIndex,packed=Texture(doc,views,material['occlusionTexture'])
    clean=packed.copy()
    clean[:,:,0]=255
    BlendImage(doc,views,backIndex,packed,clean)
    after,samples=ContactPass(doc,views,nearby|{BACK})
    for index,newAo in after.items():
        with Image.open(io.BytesIO(views[doc['images'][index]['bufferView']])) as bitmap:
            original=np.array(bitmap)
        maps=original.copy()
        if index==backIndex:
            maps[:,:,0]=newAo
        else:
            delta=newAo.astype('i2')-before[index].astype('i2')
            maps[:,:,0]=np.clip(original[:,:,0].astype('i2')+delta,0,255)
        images+=BlendImage(doc,views,index,original,maps)
    doc['asset']['extras']['version']='Type38_AlbumRearExterior115'
    return dict(**info,images=sorted(set(images)),aoSamples=samples,referencePhotos=[44,40])


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--cache',type=Path,default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args=parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest=ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest=json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod=json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_SteelAndLacquer114'
    manifest['albumRearExterior']=FinishAlbumRearExterior(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
