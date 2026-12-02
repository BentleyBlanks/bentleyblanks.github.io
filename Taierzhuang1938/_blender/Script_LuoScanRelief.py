"""Preserve the actual character scan's eyelid and lip cross sections inside the traced V2 outlines."""

import json
from pathlib import Path
import numpy as np
from mathutils.bvhtree import BVHTree
from Script_LuoFaceFeatures import EYES, Smooth

# Original battleworn sheet pixels -> orthographic +X view of the archive head.
# Eye corners, high/low lids, iris centres and the three lip boundaries are
# paired separately. The deformation acts on depth only in the target mesh.
REGISTRATION = [
    [822,810,450,359],[1174,810,636,359],
    [713,840,393,378],[909,835,494,375],[822,799,450,352],[822,839,450,375],
    [1089,835,586,375],[1284,842,699,379],[1174,800,636,352],[1174,839,636,375],
    [737,745,401,324],[865,733,478,320],[1128,738,606,320],[1250,749,676,328],
    [997,723,540,315],[1001,995,540,472],[929,1054,510,489],[1055,1054,573,489],
    [997,1105,540,507],[839,1221,457,579],[1153,1221,618,579],
    [951,1166,516,550],[994,1175,540,555],[1035,1165,563,550],
    [956,1205,518,568],[998,1206,540,569],[1040,1205,566,568],
    [998,1252,541,591],[995,1392,540,663],[690,992,387,475],[1322,995,698,477],
    [729,1194,400,566],[1280,1190,678,563],
]


def Spline(source, target, smooth):
    """Thin-plate spline on well-scaled 2D landmarks; linear terms reproduce tilt."""
    source=np.asarray(source,float)
    target=np.asarray(target,float)
    def Kernel(q):
        r2=np.square(q[:,None,:]-source[None,:,:]).sum(2)
        return r2*np.log(np.maximum(r2,1e-15))*.5
    a=np.column_stack((np.ones(len(source)),source))
    lhs=np.block([[Kernel(source)+np.eye(len(source))*smooth,a],[a.T,np.zeros((3,3))]])
    values=target.reshape(len(source),-1)
    weights=np.linalg.solve(lhs,np.vstack((values,np.zeros((3,values.shape[1])))))
    def Evaluate(q):
        q=np.asarray(q,float).reshape(-1,2)
        return np.column_stack((Kernel(q),np.ones(len(q)),q)) @ weights
    return Evaluate


def FitDepth(geometry, original, file, guideFile, audit):
    points,normals,tri,uv,weights,region=geometry
    originalPoints,_,originalTris,_,_,oldRegions=original
    headTree=BVHTree.FromPolygons(originalPoints.tolist(),originalTris[oldRegions[originalTris[:,0]]==1].tolist(),all_triangles=True)
    depth=np.fromfile(file,dtype="<f4").reshape(1024,1024)
    # Filter only measured pixels. Background sentinels at the ears and jaw
    # must never influence the millimetre calibration inside the central face.
    valid=(depth>-.25)&(depth<.65)
    mass=valid.astype("f4")
    depth=np.where(valid,depth,0)
    # The shipping mesh has millimetre-scale samples. Filter the scan at that
    # scale before it is transferred to geometry; fine pores belong in the maps.
    taps=np.exp(-.5*(np.arange(-11,12)/3.6)**2)
    taps/=taps.sum()
    for axis in (0,1):
        depth=sum(weight*np.roll(depth,k,axis) for k,weight in zip(range(-11,12),taps))
        mass=sum(weight*np.roll(mass,k,axis) for k,weight in zip(range(-11,12),taps))
    depth=np.where(mass>.97,depth/np.maximum(mass,.01),np.nan)
    guideBand=np.fromfile(guideFile,dtype="<f4").reshape(1024,1024)
    pairs=np.asarray(REGISTRATION,float)
    toSource=Spline((pairs[:,:2]-[998,810])/400,pairs[:,2:],.00008)
    scale=.062*1000/(636-450)
    def Measured(xz):
        ref=np.column_stack((998+(xz[:,0]-.0008)/.000176,810-(xz[:,1]-1.65675)/.000176))
        sx,sy=toSource((ref-[998,810])/400).T
        x=np.floor(sx).astype(int); y=np.floor(sy).astype(int)
        x=x.clip(0,1022); y=y.clip(0,1022)
        u=sx-x;v=sy-y
        sample=depth[y,x]*(1-u)*(1-v)+depth[y,x+1]*u*(1-v)+depth[y+1,x]*(1-u)*v+depth[y+1,x+1]*u*v
        return -sample*scale
    def LocalFit(cx,cz,rx,rz):
        anchors=[]
        for a in np.arange(12)*np.pi/6:
            x,z=cx+rx*np.cos(a),cz+rz*np.sin(a)
            hit,_,_,_=headTree.ray_cast((x,-.3,z),(0,1,0),.42)
            measured=Measured(np.array([[x,z]]))[0]
            if hit is not None and np.isfinite(measured) and -.14<hit.y<.012:
                anchors.append(((x-cx)/rx,(z-cz)/rz,hit.y-measured))
        anchors=np.array(anchors)
        if len(anchors)<6:
            raise ValueError("Insufficient valid skin for head-scan depth registration")
        basis=np.column_stack((np.ones(len(anchors)),anchors[:,:2]))
        coeff=np.linalg.lstsq(basis,anchors[:,2],rcond=None)[0]
        error=abs(basis@coeff-anchors[:,2])
        use=error<=max(.004,float(np.median(error))*2.8)
        coeff=np.linalg.lstsq(basis[use],anchors[use,2],rcond=None)[0]
        return np.array((cx,cz,rx,rz)),coeff

    fits=[LocalFit(c,1.6565,.028,.0175) for c in EYES]+[LocalFit(.0008,1.587,.037,.020)]
    def GuideBand(xz):
        px=(998+(xz[:,0]-.0008)/.000176)*.5-.5
        py=(810-(xz[:,1]-1.65675)/.000176)*.5-.5
        ix=px.astype(int).clip(0,1022); iy=py.astype(int).clip(0,1022)
        u=(px-ix).clip(0,1);v=(py-iy).clip(0,1)
        return (guideBand[iy,ix]*(1-u)*(1-v)+guideBand[iy,ix+1]*u*(1-v)
                +guideBand[iy+1,ix]*(1-u)*v+guideBand[iy+1,ix+1]*u*v)
    def Target(xz):
        coeffs=[]; corrections=[]
        for (cx,cz,rx,rz),coeff in fits:
            u=(xz[:,0]-cx)/rx;v=(xz[:,1]-cz)/rz
            coeffs.append(np.maximum(1e-16,np.exp(-2.2*(u*u+v*v))))
            corrections.append(coeff[0]+coeff[1]*u+coeff[2]*v)
        blend=np.array(coeffs)
        offset=(blend*np.array(corrections)).sum(0)/blend.sum(0)
        return Measured(xz)+offset+np.clip(GuideBand(xz),-.00065,.00065)
    mask=np.isin(region,[1,7,8,9])&(points[:,1]<-.017)&(abs(points[:,0])<.084)&(points[:,2]>1.55)&(points[:,2]<1.70)
    ids=np.flatnonzero(mask);x,y,z=points[ids].T
    q=points[ids][:,[0,2]]
    desired=Target(q)
    eye=np.maximum(*[np.exp(-((x-c)/.030)**4-((z-1.65675)/.019)**4) for c in EYES])
    lip=np.exp(-((x-.0008)/.038)**4-((z-1.587)/.020)**4)
    amount=.97*Smooth(.04,.78,np.maximum(eye,lip))*(1-Smooth(-.035,-.008,y))
    validTarget=np.isfinite(desired)
    amount=np.where(validTarget,amount,0)
    desired=np.where(validTarget,desired,y)
    distance=desired-y
    # The scan supplies the surrounding skin. Keep a small lens crown and
    # tuck the unseen sclera under the lid throughout the grazing views.
    ocular=region[ids]==7
    cx=np.where(x<0,EYES[0],EYES[1])
    radius=np.hypot(x-cx,z-1.65675)
    desired-=ocular*.00062*np.exp(-((radius/.00535)**4))
    desired+=ocular*.0018*Smooth(.0045,.0075,abs(z-1.65675))
    amount[ocular]=np.minimum(amount[ocular],.64)
    originalShape=points
    points=points.copy()
    points[ids,1]=y+np.clip(desired-y,-.0055,.0055)*amount
    # Transport the continuous cornea with its two lid margins. Depth at a
    # skin fold must not be stamped onto the optical surface underneath it.
    for centre in EYES:
        lidIds=np.flatnonzero((region==8)&(abs(points[:,0]-centre)<.029))[:96]
        upper=lidIds[:49]
        lower=np.r_[lidIds[48:],lidIds[0]]
        upper=upper[np.argsort(points[upper,0])]
        lower=lower[np.argsort(points[lower,0])]
        globe=np.flatnonzero((region==7)&(abs(points[:,0]-centre)<.027))
        gx,_,gz=points[globe].T
        high=np.interp(gx,points[upper,0],points[upper,2])
        low=np.interp(gx,points[lower,0],points[lower,2])
        # At a canthus both lid margins converge to the same displacement.
        mix=np.clip((gz-low)/np.maximum(high-low,.00025),0,1)
        da=np.interp(gx,points[upper,0],points[upper,1]-originalShape[upper,1])
        db=np.interp(gx,points[lower,0],points[lower,1]-originalShape[lower,1])
        sideClearance=Smooth(0.,.0018,np.maximum(points[upper,0].min()-gx,gx-points[upper,0].max()))
        points[globe,1]=originalShape[globe,1]+mix*da+(1-mix)*db+.0035*sideClearance
    # Derive normals from the final triangles, including the cap, contact line
    # and the transition to the untouched cheek. Preserve existing soft shading.
    _,welded=np.unique(np.rint(originalShape*1e5).astype("i4"),axis=0,return_inverse=True)
    def GeometricNormals(p):
        a,b,c=p[tri].transpose(1,0,2)
        raw=np.cross(b-a,c-a)
        result=np.zeros((welded.max()+1,3))
        for column in tri.T:np.add.at(result,welded[column],raw)
        result/=np.maximum(np.linalg.norm(result,axis=1,keepdims=True),1e-10)
        return result[welded]
    shift=GeometricNormals(points)-GeometricNormals(originalShape)
    normals=normals.copy()
    updated=normals[ids]+shift[ids]
    updated/=np.maximum(np.linalg.norm(updated,axis=1,keepdims=True),1e-10)
    step=.0011
    dx=np.nan_to_num((Target(q+[step,0])-Target(q-[step,0]))/(2*step)).clip(-2,2)
    dz=np.nan_to_num((Target(q+[0,step])-Target(q-[0,step]))/(2*step)).clip(-2,2)
    fittedNormal=np.column_stack((dx,-np.ones(len(dx)),dz))
    fittedNormal/=np.maximum(np.linalg.norm(fittedNormal,axis=1,keepdims=True),1e-8)
    gain=(.63*amount*(~ocular))[:,None]
    normals[ids]=updated*(1-gain)+fittedNormal*gain
    normals[ids]/=np.maximum(np.linalg.norm(normals[ids],axis=1,keepdims=True),1e-8)
    features={}
    for key, selected in (("eyelids",region[ids]==8),("closedLips",region[ids]==9)):
        sample=selected&(amount>.80)
        before=np.abs(distance[sample])*1000
        after=np.abs(Target(q[sample])-points[ids[sample],1])*1000
        features[key]={"samples":int(sample.sum()),"beforeMedianMm":float(np.median(before)),
                       "afterMedianMm":float(np.median(after)),"afterP95Mm":float(np.percentile(after,95))}
    xs=np.linspace(-.077,.077,650)
    zs=np.linspace(1.699,1.549,630)
    xx,zz=np.meshgrid(xs,zs)
    sampleGrid=np.column_stack((xx.ravel(),zz.ravel()))
    grid=np.concatenate([Target(sampleGrid[i:i+8192]) for i in range(0,len(sampleGrid),8192)])
    # Camera depth expressed as protrusion toward the front of the bind rig.
    np.save(Path(audit).with_name("Data_LuoCalibratedDepthM.npy"),-grid.reshape(xx.shape).astype("f4"))
    Path(audit).write_text(json.dumps({"sourceTriangles":1996352,"guideReliefLimitMm":.65,"features":features},indent=2),encoding="utf-8")
    return points,normals,tri,uv,weights,region
