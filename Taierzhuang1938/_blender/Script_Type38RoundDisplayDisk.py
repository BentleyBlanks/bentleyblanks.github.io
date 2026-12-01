"""Give the B exterior's decorative end disk a flat face and cylindrical band."""
import argparse
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38AlbumRearExterior import BACK, ContactPass
from Script_Type38RearDisplayFairing import FaceAreas
from Script_Type38SeatFit import PLATE, STOCK, Store, Unit
from Script_Type38SpecimenDetails import BlendImage
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets
from Script_Type38TailProfile import COLLAR, DISK, CheckDiskClearance, Track


def RoundDisk(doc, views):
    entry, (original, _, oldTangents) = Track(doc, views, DISK)
    points = original.astype('d').copy()
    uv = Attribute(doc, views, entry[0]['TEXCOORD_0'], 2)[entry[2]]
    starts = [i*73 + int(i>=13) for i in range(24)]
    hub = starts[13]-1
    if len(points)!=1754 or not np.allclose(uv[hub],[.408,.48]):
        raise ValueError('Unexpected display disk chart')

    def Ring(i):
        return points[starts[i]:starts[i]+73]

    # Fit the uninterrupted arc of the artwork, excluding the local recess.
    outside = np.r_[0:26, 48:72]
    rim = Ring(12)[:72,:2].copy()
    arc = rim[outside]
    design = np.column_stack((2*arc, np.ones(len(arc))))
    x,y,constant = np.linalg.lstsq(design,(arc*arc).sum(axis=1),rcond=None)[0]
    center = np.array([x,y])
    radius = float(np.sqrt(constant+x*x+y*y))
    direction = Unit(rim-center)
    columns = np.arange(72)
    cut = Ramp(26,31,columns)*(1-Ramp(41,46,columns))
    inset = cut*np.maximum(0,1-np.linalg.norm(rim-center,axis=1)/radius)
    # The same angular directions run through the face, side and back.
    # This avoids twisted edges beside the recess and waviness along the band.
    direction = np.vstack((direction,direction[0]))
    inset = np.r_[inset,inset[0]]
    faceZ = .74*points[hub,2]+.26*np.median(Ring(12)[outside,2])
    backZ = np.median(Ring(22)[outside,2])

    def Profile(i,radial,z,relief):
        row = Ring(i)
        row[:,:2] = center+radius*(radial-relief*inset[:,None])*direction
        row[:,2] = z

    # Preserve the small dished centre. Most of the engraved area lies on
    # one plane; only the last rows turn into the bevel.
    faceRadii = [.049,.108,.15,.18,.205,.236,.30,.465,.66,.817,.925,.962,.978]
    faceDepths = [-.038,-.037,-.027,-.008,0,.001,0,0,0,0,-.001,-.004,-.012]
    for i,(r,z) in enumerate(zip(faceRadii,faceDepths)):
        weight = .94*Ramp(.295,.98,r)
        Profile(i,r,faceZ+radius*z,weight)
    points[hub] = [x,y,faceZ-.038*radius]
    Ring(13)[:] = Ring(12)
    Profile(14,.991,faceZ-.022*radius,.94)
    Profile(15,.998,faceZ-.035*radius,.94)
    Profile(16,1.,faceZ-.050*radius,.94)
    for i,fraction in [(17,.22),(18,.49),(19,.74)]:
        Profile(i,1.,faceZ+fraction*(backZ-faceZ),.94*(1-Ramp(.42,.95,fraction)))
    Profile(20,1.,backZ+.051*radius,.09)
    Profile(21,.993,backZ+.020*radius,0.)
    Profile(22,.971,backZ,0.)
    Ring(23)[:] = Ring(22)
    points[-1] = [x,y,backZ]

    StoreDiskSurface(doc, views, entry, points, uv, starts, oldTangents)


def StoreDiskSurface(doc, views, entry, points, uv, starts, oldTangents, sideNormals=None):
    faces = entry[3]
    triangles = points[faces]
    areas = FaceAreas(points,faces)
    if (np.any(np.linalg.norm(areas,axis=1)<1e-12)
            or np.any(areas[:1800,2]<=0) or np.any(areas[-72:,2]>=0)):
        raise ValueError('Invalid decorative disk winding')
    # Angle-weighted normals are independent of the different triangle areas
    # on the narrow bevel and on the large flat face. Weld the UV seams only
    # for smoothing, and keep the back face normal separate.
    backChart = np.arange(len(points))>=starts[23]
    _, weld = np.unique(np.column_stack((points,backChart)),axis=0,return_inverse=True)
    total = np.zeros((weld.max()+1,3))
    tangentSum = np.zeros_like(points)
    bitangentSum = np.zeros_like(points)
    faceNormals = Unit(areas)
    dp1 = triangles[:,1]-triangles[:,0]
    dp2 = triangles[:,2]-triangles[:,0]
    du1,du2 = uv[faces[:,1]]-uv[faces[:,0]],uv[faces[:,2]]-uv[faces[:,0]]
    determinant = du1[:,0]*du2[:,1]-du1[:,1]*du2[:,0]
    use = abs(determinant)>1e-10
    # Normalise the two UV derivatives per triangle before weighting.
    # Only the sign of the reciprocal determinant affects their directions.
    sign = np.sign(determinant)[:,None]*use[:,None]
    texU = sign*Unit(dp1*du2[:,1:2]-dp2*du1[:,1:2])
    texV = sign*Unit(dp2*du1[:,0:1]-dp1*du2[:,0:1])
    for corner in range(3):
        a = triangles[:,(corner+1)%3]-triangles[:,corner]
        b = triangles[:,(corner+2)%3]-triangles[:,corner]
        angle = np.arctan2(np.linalg.norm(np.cross(a,b),axis=1),(a*b).sum(1))
        np.add.at(total,weld[faces[:,corner]],angle[:,None]*faceNormals)
        np.add.at(tangentSum,faces[:,corner],angle[:,None]*texU)
        np.add.at(bitangentSum,faces[:,corner],angle[:,None]*texV)
    normal = Unit(total)[weld]
    if sideNormals is not None:
        for ring in range(16,21):
            normal[starts[ring]:starts[ring]+73] = sideNormals
    tangent = oldTangents.copy()
    tangentSum = np.where(np.linalg.norm(tangentSum,axis=1,keepdims=True)>1e-8,tangentSum,tangent[:,:3])
    tangent[:,:3] = Unit(tangentSum-normal*(normal*tangentSum).sum(1,keepdims=True))
    handedness = (np.cross(normal,tangent[:,:3])*bitangentSum).sum(1)
    tangent[:,3] = np.where(abs(handedness)>1e-8,np.sign(handedness),tangent[:,3])
    if np.any((areas*normal[faces].mean(1)).sum(1)<=0):
        raise ValueError('Inverted shading on the display disk')
    Store(doc,views,entry,(points,normal,tangent))
    CheckDiskClearance(doc,views,points.astype('f'),faces)


def FlattenFaceShading(doc, views):
    _,mat,_ = Surface(doc,DISK)
    index,old = Texture(doc,views,mat['normalTexture'])
    h,w=old.shape[:2]
    u=(np.arange(w)+.5)/w
    v=(np.arange(h)[:,None]+.5)/h
    # The normal map carries a second, broad crown in addition to the old
    # mesh curvature. Remove its low-frequency tilt on the face chart only.
    # Mask the edges in the convolution so adjacent UV islands cannot bleed in.
    _,orm=Texture(doc,views,mat['occlusionTexture'])
    face=(u<.74)&(orm[:,:,1]>0)
    n=old[:,:,:3].astype('f')/127.5-1
    slopes=n[:,:,:2]/np.maximum(.12,n[:,:,2:3])
    sigma=.015*w
    density=gaussian_filter(face.astype('f'),sigma)
    broad=np.stack([gaussian_filter(slopes[:,:,k]*face,sigma)/np.maximum(.001,density) for k in range(2)],axis=-1)
    core=np.hypot((u-.408)/.30,(v-.48)/.40)
    slopes-=.97*(face*Ramp(.17,.34,core))[...,None]*broad
    result=old.copy()
    changed=face&(core>.17)
    result[changed,:3]=np.rint(127.5*(1+Unit(np.dstack((slopes,np.ones((h,w),dtype='f')))[changed])))
    return BlendImage(doc,views,index,old,result)


def FinishRoundDisplayDisk(doc,views):
    parts={DISK,COLLAR,BACK,STOCK,PLATE}
    before,_=ContactPass(doc,views,parts)
    RoundDisk(doc,views)
    images=FlattenFaceShading(doc,views)
    after,samples=ContactPass(doc,views,parts)
    for i,visibility in after.items():
        with Image.open(io.BytesIO(views[doc['images'][i]['bufferView']])) as im:
            original=np.array(im)
        maps=original.copy()
        delta=visibility.astype('i2')-before[i].astype('i2')
        maps[:,:,0]=np.clip(original[:,:,0].astype('i2')+delta,0,255)
        images+=BlendImage(doc,views,i,original,maps)
    doc['asset']['extras']['version']='Type38_RoundDisplayDisk116'
    return {'images':sorted(set(images)),'aoSamples':samples}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args=parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest=ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest=json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod=json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_AlbumRearExterior115'
    manifest['roundDisplayDisk']=FinishRoundDisplayDisk(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
