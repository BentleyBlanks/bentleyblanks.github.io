"""Fit Nier's sagittal depth and underside of jaw to her weathered V7 side view."""
import numpy as np


# Original V7 side PNG, measured in its native 1536 x 2048 frame. The
# standing assembly fixes the floor at v=1744 and 0.92 mm per pixel.
METRES_PER_PIXEL = .00092
ORIGIN_U = 761
FLOOR_V = 1744
# The visible skin edge runs continuously from just below the fringe down
# to the chin. Flyaway hairs and the obscured upper forehead are excluded.
FACE_V = np.array([433,439,443,449,453,459,465,471,477,481,485,488,491,493,495,497,499,
                   501,505,508,511,513,515,517,519,522,525,527,529,532,537,541,545,549,551])
FACE_U = np.array([662,663,665,667,669,669,668,665,661,658,656,656,658,659,662,667,668,
                   668,666,665,665,666,669,671,670,669,670,673,676,677,677,677,679,682,684])


def Smooth(lo, hi, value):
    t=np.clip((value-lo)/(hi-lo),0,1)
    return t*t*(3-2*t)


def SectionEdge(points, triangles, axis, level, measuredAxis, extreme):
    tri=points[triangles]
    low=tri[:,:,axis].min(axis=1)
    high=tri[:,:,axis].max(axis=1)
    cut=tri[(low<=level)&(high>=level)]
    pointsAtPlane=[]
    for i,j in ((0,1),(1,2),(2,0)):
        a,b=cut[:,i],cut[:,j]
        span=b[:,axis]-a[:,axis]
        cross=((a[:,axis]-level)*(b[:,axis]-level)<=0)&(np.abs(span)>1.e-12)
        t=(level-a[cross,axis])/span[cross]
        pointsAtPlane.extend(a[cross,measuredAxis]+t*(b[cross,measuredAxis]-a[cross,measuredAxis]))
    if not pointsAtPlane:
        raise ValueError('Side reference escaped the head geometry')
    return extreme(pointsAtPlane)


def Fit(data):
    points=data['points'].copy()
    before=points.copy()
    head=data['regions']==1
    faces=data['triangles'][head[data['triangles'][:,0]]]
    x,y,depth=points.T.copy()
    front=Smooth(.015,.055,depth)*head
    oldV=FLOOR_V-y/METRES_PER_PIXEL
    # Eye centre, nose tip, subnasale, lip closure and mental fold were a
    # few pixels high in the standing side view. Carry the globe and its
    # lids together, easing into the skull and the free end of the chin.
    vKnots=[386,407,421,438,449,462,478,490,505,513,522,532,543,551,559,570]
    movePx=[0,1.0,3.6,5.4,5.4,5.4,7.1,6.1,5.4,5.4,5.4,4.0,3.1,2.3,0,0]
    points[:,1]-=METRES_PER_PIXEL*front*np.interp(oldV,vKnots,movePx)
    # Position the ear from the helix and lobe, protecting the scalp used
    # to grow hair. The lobe and concha are distinct relief changes.
    ear=(Smooth(.048,.069,np.abs(x))*(1-Smooth(.020,.041,np.abs(depth+.011)))*head
         *Smooth(1.133,1.151,y)*(1-Smooth(1.198,1.211,y)))
    points[:,1]-=ear*(.0016+.0023*(1-Smooth(1.147,1.182,y)))
    points[:,2]+=ear*.0014
    concha=np.exp(-((depth+.016)/.0078)**2-((y-1.170)/.0095)**2)
    helix=np.exp(-((np.hypot((depth+.017)/.013,(y-1.173)/.021)-.88)/.20)**2)
    points[:,0]+=np.sign(x)*ear*(.0011*helix-.0014*concha)

    currentV=FLOOR_V-points[:,1]/METRES_PER_PIXEL
    # Measure the actual triangle-plane intersections; a vertex envelope
    # undershoots the nose and the sharp upper-lip / lower-lip transition.
    rows=np.arange(432.,551.1,.75)
    heights=(FLOOR_V-rows)*METRES_PER_PIXEL
    wanted=(ORIGIN_U-np.interp(rows,FACE_V,FACE_U))*METRES_PER_PIXEL
    targetDepth=np.array([SectionEdge(points,faces,1,h,2,max) for h in heights])
    correction=wanted-targetDepth
    correction=np.convolve(np.pad(correction,(1,1),mode='edge'),[.18,.64,.18],mode='valid')
    falloff=Smooth(391,431,currentV)*(1-Smooth(551,558,currentV))
    fullDelta=np.interp(currentV,rows,correction)
    kernel=np.exp(-.5*(np.arange(-30,31)/13)**2)
    broad=np.convolve(np.pad(correction,(30,30),mode='edge'),kernel/kernel.sum(),mode='valid')
    broadDelta=np.interp(currentV,rows,broad)
    breadth=np.interp(currentV,[433,455,475,495,507,525,538,551],[.032,.028,.010,.012,.021,.023,.024,.030])
    detail=1-Smooth(breadth,breadth+.024,np.abs(x))
    delta=broadDelta+(fullDelta-broadDelta)*detail
    # Use the same depth correction across lips and the nasal pyramid,
    # retaining their local curves and the V2 frontal aperture widths.
    points[:,2]+=front*falloff*delta
    # Match the full turn under the chin. This is measured along depth at
    # the underside, where a horizontal silhouette can jump straight from
    # chin to throat in a single scan line.
    jawU=np.array([682,686,690,696,704,711,717,722,725,728,731,735,738])
    jawV=np.array([549.5,552.0,553.4,553.7,553.0,551.7,550.1,549.4,549.8,550.6,555.3,564.2,572.0])
    us=np.arange(683.,735.1,1.)
    zs=(ORIGIN_U-us)*METRES_PER_PIXEL
    edgeHeight=np.array([SectionEdge(points,faces,2,z,1,min) for z in zs])
    wantedHeight=(FLOOR_V-np.interp(us,jawU,jawV))*METRES_PER_PIXEL
    push=np.clip(wantedHeight-edgeHeight,-.006,.006)
    push=np.convolve(np.pad(push,(2,2),mode='edge'),[.08,.22,.4,.22,.08],mode='valid')
    pu=ORIGIN_U-points[:,2]/METRES_PER_PIXEL
    tangent=np.interp(pu,us,edgeHeight)
    chin=head*(1-Smooth(.001,.020,points[:,1]-tangent))*Smooth(679,688,pu)*(1-Smooth(730,739,pu))
    points[:,1]+=chin*np.interp(pu,us,push)
    # Update shading normals by the change of the smooth surface, retaining
    # the optical normal of the cornea and source seams.
    def SurfaceNormals(surface):
        _,weld=np.unique(np.round(before,7),axis=0,return_inverse=True)
        t=surface[faces]; area=np.cross(t[:,1]-t[:,0],t[:,2]-t[:,0])
        total=np.zeros((weld.max()+1,3))
        for column in range(3):
            np.add.at(total,weld[faces[:,column]],area)
        return total[weld]/np.maximum(1.e-12,np.linalg.norm(total[weld],axis=1,keepdims=True))
    normal=data['normals']+SurfaceNormals(points)-SurfaceNormals(before)
    data['normals']=normal/np.maximum(np.linalg.norm(normal,axis=1,keepdims=True),1.e-10)
    # V2 is the frontal portrait; carry its material coordinates along with
    # the side deformation instead of sliding the iris and vermilion over it.
    data['portraitPoints']=before
    data['points']=points
    report={}
    for label,surf in [('before',before),('after',points)]:
        dx=np.array([ORIGIN_U-SectionEdge(surf,faces,1,h,2,max)/METRES_PER_PIXEL for h in heights])
        error=np.abs(dx-np.interp(rows,FACE_V,FACE_U))*METRES_PER_PIXEL*1000
        report[label]={'meanMm':round(float(error.mean()),3),'p95Mm':round(float(np.quantile(error,.95)),3),
                       'maxMm':round(float(error.max()),3)}
    return report
