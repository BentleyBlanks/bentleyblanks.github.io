"""Lay out the portrait and reconstruct donor atlas samples on its original skin."""

import numpy as np
from scipy import ndimage


def SourceLookup(geometry, rectangle):
    x0,y0,width,height=rectangle
    field=np.full((height,width,2),-1,dtype="f4")
    atlas=geometry["uv"][geometry["facialChart"]].astype("f8")*4096-.5
    atlas[:,:,1]=4095-atlas[:,:,1]
    atlas-=[x0,y0]
    native=geometry["sourceUV"][geometry["facialChart"]]
    for triangle,source in zip(atlas,native):
        if not source.any():
            continue
        low=np.maximum(0,np.ceil(triangle.min(0)).astype(int))
        high=np.minimum((width-1,height-1),np.floor(triangle.max(0)).astype(int))
        if np.any(high<low):
            continue
        a,b=triangle[1:]-triangle[0]
        det=a[0]*b[1]-a[1]*b[0]
        if abs(det)<1e-10:
            continue
        x=np.arange(low[0],high[0]+1)[None,:]-triangle[0,0]
        y=np.arange(low[1],high[1]+1)[:,None]-triangle[0,1]
        u=(b[1]*x-b[0]*y)/det
        v=(a[0]*y-a[1]*x)/det
        rr,cc=np.nonzero((u>=-1e-6)&(v>=-1e-6)&(u+v<=1.000001))
        field[rr+low[1],cc+low[0]]=source[0]+u[rr,cc,None]*(source[1]-source[0])+v[rr,cc,None]*(source[2]-source[0])
    return field


def PopulatePortrait(maps, geometry, rectangles, reference):
    base,rm,normal=[a.copy() for a in maps]
    x,y,w,h=rectangles["face"]
    field=SourceLookup(geometry,rectangles["face"])
    valid=field[:,:,0]>=0
    row,col=np.indices((h,w))
    xx=-.077+.154*(col+.5)/w
    zz=1.702-.151*(row+.5)/h
    raw=reference.Front(xx.ravel(),zz.ravel())[0].reshape(h,w,3)
    source=np.vstack(((1-field[valid,1])*4096-.5,field[valid,0]*4096-.5))
    for target, fallback in zip((base,rm,normal),(np.rint(raw*255),[255,178,0],[128,128,255])):
        values=np.column_stack([ndimage.map_coordinates(target[:,:,c],source,order=1,mode="nearest",prefilter=False) for c in range(3)])
        tile=target[y:y+h,x:x+w]
        tile[:]=fallback
        if target is not normal:
            tile[valid]=values
        # The portrait has its own tangent frame. Its normal detail is baked
        # from the registered surface relief in the new chart.
    for key in ("eye0","eye1"):
        x,y,w,h=rectangles[key]
        base[y:y+h,x:x+w]=[158,145,137]
        rm[y:y+h,x:x+w]=[255,183,0]
        normal[y:y+h,x:x+w]=[128,128,255]
    return base,rm,normal
