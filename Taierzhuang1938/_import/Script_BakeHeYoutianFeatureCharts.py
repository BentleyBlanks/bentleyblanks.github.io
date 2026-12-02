"""Pack the Blender-made facial topology into the existing He Youtian game skin."""

from pathlib import Path
import sys

import numpy as np
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "_blender"))
from Script_ModelHeYoutianFeatures import EyeLines, EyePhotoLines, FEATURES, MouthLines, MouthPhotoLines, Project
from Script_BakeDongguaAtlas import LUMA, SIZE, Smooth


def Unit(v):
    return v / np.maximum(np.linalg.norm(v,axis=-1,keepdims=True), 1e-12)


def WeightedNormals(points, triangles):
    _,joined=np.unique(np.round(points,6),axis=0,return_inverse=True)
    tri=points[triangles]
    face=Unit(np.cross(tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]))
    normals=np.zeros((joined.max()+1,3))
    for k in range(3):
        a=tri[:,(k+1)%3]-tri[:,k]
        b=tri[:,(k+2)%3]-tri[:,k]
        angle=np.arctan2(np.linalg.norm(np.cross(a,b),axis=1),(a*b).sum(1))
        np.add.at(normals,joined[triangles[:,k]],face*angle[:,None])
    return Unit(normals)[joined]


def BindNewPoints(source, topology):
    primitive=source.doc["meshes"][0]["primitives"][0]
    oldJoints=source.read(primitive["attributes"]["JOINTS_0"])
    oldWeights=source.read(primitive["attributes"]["WEIGHTS_0"])
    newJoints=[]
    newWeights=[]
    boneCount=len(source.joints())
    head=source.joints().index("Head")
    for target,parents,bary in zip(topology["points"],topology["donor"],topology["bary"]):
        if np.all(parents==parents[0]):
            newJoints.append(oldJoints[parents[0]])
            newWeights.append(oldWeights[parents[0]])
            continue
        if target[1]>1.69871:
            newJoints.append([head,0,0,0])
            newWeights.append([1,0,0,0])
            continue
        combined=np.bincount(oldJoints[parents].ravel(),weights=(oldWeights[parents]*bary[:,None]).ravel(),minlength=boneCount)
        order=np.argsort(-combined,kind="stable")[:4]
        weights=combined[order]
        newJoints.append(order);newWeights.append(weights/weights.sum())
    return (np.vstack((oldJoints,newJoints)).astype(oldJoints.dtype),
            np.vstack((oldWeights,newWeights)).astype(oldWeights.dtype))


def ComposeGeometry(source, topo, base, originalNormals, oldUV):
    count=len(base)
    xyz=np.vstack((base+topo["noseDelta"],topo["points"]))
    indices=topo["faces"]
    fresh=WeightedNormals(xyz,indices)
    donors=topo["donor"]
    onBoundary=(donors==donors[:,:1]).all(1)
    boundary=np.zeros(count,bool)
    boundary[donors[onBoundary,0]]=True
    _,welded=np.unique(np.round(base,6),axis=0,return_inverse=True)
    boundary=np.isin(welded,welded[boundary])
    newSurface=boundary|(np.linalg.norm(topo["noseDelta"],axis=1)>1e-8)
    old=originalNormals.copy()
    valid=newSurface&(np.linalg.norm(fresh[:count],axis=1)>.95)
    old[valid]=fresh[:count][valid]
    normals=np.vstack((old,fresh[count:]))
    normals[topo["opticalIndices"]]=topo["opticalNormals"]
    newUV=topo["uv"].copy()
    newUV[topo["regions"]==3]=oldUV[topo["nasalEdges"]].mean(1)
    uv=np.vstack((oldUV,newUV))
    joints,weights=BindNewPoints(source,topo)
    assert np.isfinite(xyz).all() and np.isfinite(normals).all()
    assert np.all(np.linalg.norm(normals[np.unique(indices)],axis=1)>.97)
    assert np.allclose(weights.sum(1),1,atol=1e-5)
    return xyz, normals, uv, joints, weights, indices


def SampleRgb(image,x,y):
    return np.stack([ndimage.map_coordinates(image[:,:,k],(y,x),order=1,mode="nearest",prefilter=False)
                     for k in range(3)],axis=-1)


def PaintFeatureCharts(images, portrait, topology, baseline, triangles, parts, originalUV, occupied):
    """The geometry sets every visible eye/lip border. Register the portrait
    within those borders on three UV charts in previously unoccupied texels."""
    base,packed,normal=images
    photo,detail=portrait
    centers=baseline[triangles].mean(1)
    for index,(name,spec) in enumerate(FEATURES.items()):
        cx,cy,rx,ry,minZ,(left,top,w,h)=spec
        section=np.s_[top:top+h,left:left+w]
        assert not occupied[section].any(), f"{name} chart overlaps a donor island"
        selected=topology["points"][topology["regions"]==index]
        low=selected[:,:2].min(0)
        span=np.ptp(selected[:,:2],axis=0)
        row,col=np.mgrid[0:h,0:w]
        x=low[0]+(col+.5-9)/(w-18)*span[0]
        y=low[1]+(1-(row+.5-9)/(h-18))*span[1]
        radius=((centers[:,0]-cx)/rx)**2+((centers[:,1]-cy)/ry)**2
        neighbors=triangles[(radius<2.25)&(parts[triangles[:,0]]==4)&(centers[:,2]>minZ)]
        donor,bary=Project(np.column_stack((x.ravel(),y.ravel())),baseline,neighbors)
        uv=(originalUV[donor]*bary[:,:,None]).sum(1).reshape(h,w,2)*SIZE-.5
        old=SampleRgb(base,uv[:,:,0],uv[:,:,1]).astype(np.float32)/255
        sampledRough=SampleRgb(packed,uv[:,:,0],uv[:,:,1])[:,:,1]/255
        if name=="Mouth":
            sx=MouthPhotoLines(x,cx)[0]
            sy=497-(y-1.62915)/.000231
            seam,upper,lower=MouthLines(x,cx)
            inside=Smooth(lower-.0011,lower+.0009,y)*(1-Smooth(upper-.0008,upper+.0010,y))*(1-Smooth(.026,.029,abs(x-cx)))
            skinRough=.71-.19*inside
        else:
            sx=EyePhotoLines(x,cx)[0]
            sy=199-(y-1.70145)/.000232
            upper,lower=EyeLines(x,cx)
            inside=Smooth(lower-.00035,lower+.00045,y)*(1-Smooth(upper-.00035,upper+.00045,y))*(1-Smooth(.0166,.0176,abs(x-cx)))
            lid=np.exp(-((y-lower)/.0012)**2)*(1-Smooth(.015,.019,abs(x-cx)))
            skinRough=.71-.38*inside-.055*lid
        px=sx*(photo.shape[1]-1)/733
        py=sy*(photo.shape[0]-1)/719
        color=SampleRgb(photo,px,py)
        fine=SampleRgb(detail,px,py)@LUMA
        rr=np.sqrt(((x-cx)/rx)**2+((y-cy)/ry)**2)
        rim=(rr>.70)&(rr<.88)
        gain=np.clip(np.median(old[rim],axis=0)/np.maximum(np.median(color[rim],axis=0),.15),.76,1.15)
        color=color*gain
        if name=="Mouth":
            # Separate the portrait's baked upper-lip shadow from pigmentation.
            # The new vermilion surface receives the studio/game light itself.
            above=Smooth(seam-.0006,seam+.0006,y)
            upperTone=np.array([.607,.388,.343])
            lowerTone=np.array([.651,.420,.377])
            pigment=lowerTone+(upperTone-lowerTone)*above[:,:,None]
            shade=.74*above+.31*(1-above)
            color+=(pigment+fine[:,:,None]*.68-color)*(shade*inside)[:,:,None]
        if name!="Mouth":
            iris=(np.hypot(x-cx+np.sign(cx)*.00175,y-cy)<.0060)*inside
            color-= (iris*Smooth(.57,.82,color@LUMA)*.21)[:,:,None]
        blend=1-Smooth(.64,.95,rr)
        result=old+(color-old)*blend[:,:,None]
        rough=sampledRough+(skinRough-sampledRough)*blend
        height=fine*.00032*blend*(1-.90*inside if name!="Mouth" else 1)
        dy,dx=np.gradient(height)
        tangent=Unit(np.stack((-dx/(span[0]/(w-18)),dy/(span[1]/(h-18)),np.ones_like(dx)),axis=-1))
        base[section]=np.rint(result*255).clip(0,255).astype(np.uint8)
        packed[section]=np.stack((np.full_like(rough,255),rough*255,np.zeros_like(rough)),axis=-1).clip(0,255).astype(np.uint8)
        normal[section]=np.rint((.5+.5*tangent)*255).clip(0,255).astype(np.uint8)
