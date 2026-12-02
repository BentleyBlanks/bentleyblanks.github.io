"""Build continuous eyelid and lip contours in the metre-space game bind.

The portrait is registered by its two iris centres. All front-view contour
curves are defined in geometry. The colour bake can be disabled independently.
"""

import numpy as np


# (centre X, height, cut radii, minimum forward depth, free chart in the old atlas)
FEATURES = {
    "LeftEye": (-.03325, 1.7013, .0291, .0215, .055, (1040,1000,224,120)),
    "RightEye": (.03415, 1.7013, .0291, .0215, .055, (208,1008,208,112)),
    "Mouth": (.0005, 1.6263, .0375, .0244, .080, (1376,1000,256,120)),
}
SEGMENTS = 72


def InsidePolygon(samples, loop):
    x,y=samples.T
    inside=np.zeros(len(samples),bool)
    for a,b in zip(loop,np.roll(loop,-1,axis=0)):
        if abs(b[1]-a[1])<1e-12:
            continue
        crossing=((a[1]>y)!=(b[1]>y)) & (x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])
        inside ^= crossing
    return inside


def SmoothCurve(t, knots, values):
    # Cubic Hermite interpolation. Use shape-preserving slopes beside extrema.
    k, v = np.asarray(knots), np.asarray(values)
    gradient = np.diff(v)/np.diff(k)
    m = np.r_[gradient[0], (gradient[:-1]+gradient[1:])*.5, gradient[-1]]
    m[1:-1] *= gradient[:-1]*gradient[1:] > 0
    j = np.clip(np.searchsorted(k,t,side="right")-1,0,len(k)-2)
    h = k[j+1]-k[j]
    a = np.clip((t-k[j])/h,0,1)
    return (1+2*a)*(1-a)**2*v[j] + a*(1-a)**2*h*m[j] + a*a*(3-2*a)*v[j+1] + a*a*(a-1)*h*m[j+1]


def OuterLoop(cut, first, inverse, points, cx, cy):
    welded = inverse[cut]
    edges = np.sort(welded[:,[0,1,1,2,2,0]].reshape(-1,2), axis=1)
    edges, counts = np.unique(edges,axis=0,return_counts=True)
    adjacent = {}
    for a,b in edges[counts==1]:
        adjacent.setdefault(a,[]).append(b)
        adjacent.setdefault(b,[]).append(a)
    assert all(len(link)==2 for link in adjacent.values()), "Facial cut has a branched boundary"
    start = next(iter(adjacent))
    loop = [start,adjacent[start][0]]
    while len(loop)<len(adjacent):
        a,b=loop[-2:]
        nxt=next(c for c in adjacent[b] if c!=a)
        assert nxt!=start, "Facial cut contains more than one boundary"
        loop.append(nxt)
    ids=first[np.asarray(loop)]
    xy=points[ids,:2]-[cx,cy]
    if np.sum(xy[:,0]*np.roll(xy[:,1],-1)-xy[:,1]*np.roll(xy[:,0],-1))<0:
        ids=ids[::-1]
    return ids


def Project(xy, points, faces):
    """Frontmost original triangle and its barycentric coordinates; closest
    triangle in projection for samples at the cut perimeter."""
    triangles=points[faces]
    a=triangles[:,0]; b=triangles[:,1]-a; c=triangles[:,2]-a
    det=b[:,0]*c[:,1]-b[:,1]*c[:,0]
    det=np.where(abs(det)>1e-10,det,np.inf)
    selected=[]; bary=[]
    for begin in range(0,len(xy),128):
        dx=xy[begin:begin+128,0,None]-a[:,0]
        dy=xy[begin:begin+128,1,None]-a[:,1]
        u=(dx*c[:,1]-dy*c[:,0])/det
        v=(dy*b[:,0]-dx*b[:,1])/det
        w=1-u-v
        depth=a[:,2]+u*b[:,2]+v*c[:,2]
        edge=np.minimum(w,np.minimum(u,v))
        score=np.where(np.isfinite(det),np.where(edge>=-.00001,depth,-10+np.clip(edge,-100000,0)),-1e9)
        idx=np.argmax(score,axis=1); row=np.arange(len(idx))
        weights=np.column_stack((w[row,idx],u[row,idx],v[row,idx])).clip(0,1)
        weights/=np.maximum(weights.sum(1)[:,None],1e-10)
        selected.append(faces[idx]); bary.append(weights)
    return np.vstack(selected), np.vstack(bary)


def EyePhotoLines(x,cx):
    t=np.clip(.5+.5*np.sign(cx)*(x-cx)/.0171,-.5,1.5)
    knots=(0,.08,.22,.40,.57,.74,.90,1)
    if cx<0:
        sx=295-148*t
        upper=(212,201,191,184,183,186,196,205)
        lower=(212,212.5,212.5,212,210.5,208.8,205.8,205)
    else:
        sx=446+145*t
        upper=(213,202,190,182.5,183,187.5,198,205)
        lower=(213,213.4,213.2,213,211.4,209.4,206.6,205)
    return sx,SmoothCurve(t,knots,upper),SmoothCurve(t,knots,lower)


def EyeLines(x,cx):
    _,upper,lower=EyePhotoLines(x,cx)
    return 1.70145+(199-upper)*.000232, 1.70145+(199-lower)*.000232


def Globe(x,y,cx):
    u=(x-cx)/.0213; v=(y-1.7014)/.0145
    globe=.08165+.01145*np.sqrt(np.maximum(.035,1-u*u-v*v))
    innerBias=-np.sign(cx)*.173*(x-cx)
    cornea=.00083*np.exp(-(((x-cx+np.sign(cx)*.00175)/.0059)**2+((y-1.7015)/.0059)**2)**1.20)
    temporal=np.clip((np.sign(cx)*(x-cx)/.0171-.39)/.61,0,1)
    return globe + innerBias + cornea - .00425*temporal*temporal*(3-2*temporal)


MOUTH_HALF_WIDTH = .02555
MOUTH_KNOTS = (142,166,200,260,320,384,444,500,550,604,664,730,800,845,882)
MOUTH_SEAM = (490,486,485,480,469,460,466,472,469,464,467,476,486,487,489)


def MouthPhotoLines(x,cx):
    sx=368+(x-cx)/.000231
    q=(sx-215)*1024/306
    seam=SmoothCurve(q,MOUTH_KNOTS,MOUTH_SEAM)
    upper=SmoothCurve(q,MOUTH_KNOTS,(490,478,460,421,386,351,365,384,372,351,378,414,452,476,489))
    lower=SmoothCurve(q,MOUTH_KNOTS,(490,504,516,539,559,576,588,592,591,584,572,552,532,512,489))
    return sx,*(357+line*306/1024 for line in (seam,upper,lower))


def MouthDepth(x,y,cx,guide):
    # The two lip corners and the measured contact line register the generated
    # relative depth to the reference. Native bind-space dimensions set scale.
    sx,seam,_,_=MouthPhotoLines(x,cx)
    px=np.clip((sx-215)*1024/306,0,1023)
    sy=497-(y-1.62915)/.000231
    sourceRow=(seam-357)*1024/306
    guideRow=np.interp(px,np.arange(1024),guide["seam"])
    py=np.clip((sy-357)*1024/306+guideRow-sourceRow,0,1023)
    def Read(row):
        x0=px.astype(int); y0=row.astype(int)
        x1=np.minimum(1023,x0+1); y1=np.minimum(1023,y0+1)
        dx=px-x0;dy=row-y0
        a=guide["depth"]
        return (1-dy)*((1-dx)*a[y0,x0]+dx*a[y0,x1])+dy*((1-dx)*a[y1,x0]+dx*a[y1,x1])
    surface=Read(py)
    contact=Read(np.clip(guideRow,0,1023))
    side=np.minimum(abs((x-cx)/MOUTH_HALF_WIDTH),1.48)
    return .1182-.0089*side**1.74+.0105*(contact-.416)+.0161*(surface-contact)


def MouthLines(x,cx):
    _,seam,upper,lower=MouthPhotoLines(x,cx)
    return tuple(1.62915+(497-val)*.000231 for val in (seam,upper,lower))


class FacialPatch:
    def __init__(self, name, spec, points, triangles, first, inverse, parts, mouthGuide):
        self.name=name
        cx,cy,rx,ry,minZ,self.tile=spec
        self.center=np.array([cx,cy])
        self.scale=np.array([rx,ry])
        centroid=points[triangles].mean(1)
        radius=np.square((centroid[:,:2]-self.center)/self.scale).sum(1)
        area=(parts[triangles[:,0]]==4)&(centroid[:,2]>minZ)
        self.remove=area&(radius<1)
        self.near=triangles[area&(radius<1.48)]
        self.source=points
        self.boundary=OuterLoop(triangles[self.remove],first,inverse,points,cx,cy)
        self.ocular={}
        self.positions=[]
        self.faces=[]
        self.rings=[]
        self.add(points[self.boundary])
        theta=np.arange(SEGMENTS)*2*np.pi/SEGMENTS
        self.h,self.v=np.cos(theta),np.sin(theta)
        self.upper=self.v>=0
        if name=="Mouth":
            self.lips(cx,mouthGuide)
        else:
            self.eye(cx)
        self.stitch()
        if name=="Mouth":
            # Apply the registered field beyond the vermilion too. Otherwise
            # the old philtrum and fold can leave a second surface ridge.
            pp=np.asarray(self.positions)
            xx,yy=pp[:,0],pp[:,1]
            _,upper,lower=MouthLines(xx,cx)
            dist=np.maximum(yy-upper,lower-yy)
            fringe=np.arange(len(pp))>=len(self.boundary)
            mix=np.clip(1-np.maximum(0,dist)/np.where(yy<lower,.019,.010),0,1)
            mix=mix*mix*(3-2*mix)
            across=np.clip((.036-np.abs(xx-cx))/.010,0,1)
            fitted=MouthDepth(xx,yy,cx,mouthGuide)
            keepCrease=(dist<0)
            mix*=fringe*across*(~keepCrease)
            pp[:,2]+=mix*(fitted-pp[:,2])
            self.positions=pp.tolist()

    def add(self, pts):
        offset=len(self.positions)
        self.positions.extend(pts)
        self.rings.append(np.arange(offset,offset+len(pts)))

    def depth(self, x,y):
        needs,bary=Project(np.column_stack((x,y)),self.source,self.near)
        return (self.source[needs,2]*bary).sum(1)

    def ring(self,x,y,z):
        self.add(np.column_stack((x,y,z)))

    def eye(self,cx):
        x=cx+.0171*self.h
        upper,lower=EyeLines(x,cx)
        y=np.where(self.upper,upper,lower)
        z=Globe(x,y,cx)
        soft=np.sqrt(abs(self.v))
        # Outside-in topology: socket, upper fold/lower trough, lid pad,
        # rounded free margin, posterior edge, then the curved ocular surface.
        for dx,dy,skinMix,upperZ,lowerZ in (
            (.0059,.0102, .92, .0011,-.0002),
            (.0046,.0076, .72, .0006,-.00035),
            (.0034,.0053, .41,-.00072,-.00033),
            (.0022,.0034, .13, .0007, .00050),
            (.0011,.0016, .01, .00155, .00050),
            (.0004,.00055, 0, .00145,.00070),
            (0,0,0,.00090,.00045),
            (0,0,0,0,0),
        ):
            xx=x+dx*self.h
            yy=y+dy*self.v
            skin=z+soft*np.where(self.upper,upperZ,lowerZ)
            if skinMix:
                skin=skin*(1-skinMix)+self.depth(xx,yy)*skinMix
            self.ring(xx,yy,skin)
        # A single column grid tiles the open aperture. Each column runs from
        # the lower free edge to the upper edge. Using concentric contracted
        # rings here produces overlapping triangles close to both canthi.
        edge=self.rings[-1]
        surface=[]
        steps=9
        for i in range(SEGMENTS//2+1):
            xx=x[i]
            hi=np.asarray(self.positions[edge[i]])
            lo=np.asarray(self.positions[edge[-i%SEGMENTS]])
            column=[]
            for k in range(steps+1):
                if i in (0,SEGMENTS//2) and k:
                    column.append(column[0])
                    continue
                ratio=k/steps
                yy=(1-ratio)*lo[1]+ratio*hi[1]
                zz=Globe(xx,yy,cx)
                vertex=len(self.positions)
                self.positions.append([xx,yy,zz])
                # The cornea has its own optical normal right up to the tear
                # margin, independent of the adjoining eyelid's steep wall.
                step=.00005
                dx=(Globe(xx+step,yy,cx)-Globe(xx-step,yy,cx))/(2*step)
                dy=(Globe(xx,yy+step,cx)-Globe(xx,yy-step,cx))/(2*step)
                n=np.array([-dx,-dy,1.0]);self.ocular[vertex]=n/np.linalg.norm(n)
                column.append(vertex)
            surface.append(column)
        for right,left in zip(surface,surface[1:]):
            for k in range(steps):
                for tri in ((right[k],right[k+1],left[k+1]),(right[k],left[k+1],left[k])):
                    if len(set(tri))==3:self.faces.append(tri)

    def lips(self,cx,guide):
        x=cx+MOUTH_HALF_WIDTH*self.h
        line,upper,lower=MouthLines(x,cx)
        rim=np.where(self.upper,upper,lower)
        for dx,dy,original in ((.0071,.0088,.91),(.0048,.0060,.64),(.0029,.0040,.29),(.0013,.0020,.07)):
            xx=x+dx*self.h; yy=rim+dy*self.v
            z=original*self.depth(xx,yy)+(1-original)*MouthDepth(xx,yy,cx,guide)
            self.ring(xx,yy,z)
        for t in (1,.88,.72,.56,.40,.26,.14,.065,.026,.009):
            xx=cx+(x-cx)*(1-.0028*(1-t))
            yy=line+t*(rim-line)
            recess=.00018*(1-min(t/.14,1))**2*abs(self.v)
            self.ring(xx,yy,MouthDepth(xx,yy,cx,guide)-recess)
        inner=self.rings[-1]
        for i in range(SEGMENTS//2):
            a,b=inner[i],inner[i+1]
            c,d=inner[(-i-1)%SEGMENTS],inner[-i%SEGMENTS]
            if len({a,b,c})==3:self.faces.append((a,b,c))
            if len({a,c,d})==3:self.faces.append((a,c,d))

    def stitch(self):
        outer=self.rings[0]
        inner=self.rings[1]
        arr=np.asarray(self.positions)
        from mathutils import Vector
        from mathutils.geometry import delaunay_2d_cdt
        edgeIds=np.r_[outer,inner].tolist()
        edgeXY=arr[edgeIds,:2]
        old=np.unique(self.near)
        vertices=self.source[old]
        mask=InsidePolygon(vertices[:,:2],arr[outer,:2]) & ~InsidePolygon(vertices[:,:2],arr[inner,:2])
        extra=vertices[mask]
        extra=np.unique(np.round(extra,7),axis=0)
        # Keep the grade of the brow ridge and cheek where they meet the
        # new eyelids. Constrain both loops so no zipper triangle can fold.
        for point in extra:
            if np.min(np.linalg.norm(edgeXY-point[:2],axis=1))<.0012:
                continue
            edgeIds.append(len(self.positions))
            self.positions.append(point)
        coordinates=np.asarray(self.positions)[edgeIds,:2]
        edges=[]
        for offset,count in ((0,len(outer)),(len(outer),len(inner))):
            edges.extend((offset+i,offset+(i+1)%count) for i in range(count))
        verts,_,faces,origins,_,_=delaunay_2d_cdt(
            [Vector(tuple(p)) for p in coordinates],edges,[],0,1e-8)
        index=[]
        for links in origins:
            assert links, "A facial boundary unexpectedly intersected itself"
            index.append(edgeIds[links[0]])
        merged=np.asarray(verts)
        for face in faces:
            if len(face)!=3:continue
            xy=merged[list(face)]
            center=xy.mean(0).reshape(1,2)
            if InsidePolygon(center,arr[outer,:2])[0] and not InsidePolygon(center,arr[inner,:2])[0]:
                self.faces.append(tuple(index[k] for k in face))
        # Smooth the small transition triangles between old and new surfaces
        # in depth only. Leave the traced aperture and outer boundary fixed.
        transition=set(edgeIds[len(outer):])
        neighbors={i:set() for i in transition}
        for tri in self.faces:
            for i in tri:
                if i in neighbors:neighbors[i].update(j for j in tri if j!=i)
        pts=np.asarray(self.positions)
        for _ in range(3):
            previous=pts[:,2].copy()
            for i, adjacent in neighbors.items():
                if not adjacent:continue
                near=list(adjacent)
                w=1/np.maximum(.0003,np.linalg.norm(pts[near,:2]-pts[i,:2],axis=1))
                pts[i,2]=.60*previous[i]+.40*np.average(previous[near],weights=w)
        self.positions=pts.tolist()
        for a,b in zip(self.rings[1:-1],self.rings[2:]):
            for i in range(SEGMENTS):
                k=(i+1)%SEGMENTS
                self.faces.extend(((a[i],a[k],b[i]),(a[k],b[k],b[i])))


def InNasalFrame(points, inverse=False):
    c,s=np.cos(.71),np.sin(.71)
    result=points.copy()
    if inverse:
        result[:,1]=1.6554+c*points[:,1]-s*points[:,2]
        result[:,2]=.113+s*points[:,1]+c*points[:,2]
    else:
        y,z=points[:,1]-1.6554,points[:,2]-.113
        result[:,1]=c*y+s*z
        result[:,2]=-s*y+c*z
    return result


def NasalSubdivision(points, triangles, retained, parts, inverse):
    """Split marked edges on both sides of every UV seam before carving the sill."""
    faces=triangles[retained]
    local=InNasalFrame(points)
    x,y,z=local.T
    cx=np.where(x<0,-.0130,.0133)
    dy=y-.17*np.sign(x)*(x-cx)
    radius=((x-cx)/.010)**2+(dy/.0072)**2
    boundary=np.unique(inverse[triangles[~retained]])
    protected=np.isin(inverse,boundary)
    zone=(parts==4)&~protected&(radius<1.30)&(abs(z)<.0105)
    edges=faces[:,[0,1,1,2,2,0]].reshape(-1,2)
    selected=zone[edges].any(1)&~protected[edges].any(1)&(np.linalg.norm(points[edges[:,0]]-points[edges[:,1]],axis=1)>.00145)
    keys=np.unique(np.sort(inverse[edges[selected]],axis=1),axis=0)
    marked=set(map(tuple,keys.tolist()))
    split={}
    result=[]
    for face in faces.tolist():
        mids=[]
        for j in range(3):
            a,b=face[j],face[(j+1)%3]
            if tuple(sorted((int(inverse[a]),int(inverse[b])))) not in marked:
                mids.append(None)
                continue
            key=tuple(sorted((a,b)))
            if key not in split:
                split[key]=len(points)+len(split)
            mids.append(split[key])
        count=sum(n is not None for n in mids)
        if count==0:
            result.append(face)
        elif count==3:
            a,b,c=face;ab,bc,ca=mids
            result.extend(((a,ab,ca),(ab,b,bc),(ca,bc,c),(ab,bc,ca)))
        else:
            start=next(i for i in range(3) if (mids[i] is not None)==(count==1))
            a,b,c=[face[(start+i)%3] for i in range(3)]
            ab,bc,ca=[mids[(start+i)%3] for i in range(3)]
            if count==1: result.extend(((a,ab,c),(ab,b,c)))
            else: result.extend(((a,b,bc),(a,bc,ca),(ca,bc,c)))
    edge=np.asarray(list(split),dtype=int)
    flat=np.vstack((points,points[edge].mean(1)))
    q=InNasalFrame(flat)
    x,y,z=q.T
    center=np.where(x<0,-.0130,.0133)
    dx=x-center
    dy=y-.17*np.sign(x)*dx
    r=np.sqrt((dx/.00565)**2+(dy/.00335)**2)
    cover=np.clip((.0105-abs(z))/.0030,0,1)
    basin=np.clip((1.16-r)/.83,0,1)
    basin*=basin*(3-2*basin)
    depth=cover*(.00058*np.exp(-((r-1.17)/.22)**2)-.0047*basin)
    depth[:len(points)]*=(parts==4)&~protected
    shift=np.column_stack((np.zeros(len(flat)),-np.sin(.71)*depth,np.cos(.71)*depth))
    posed=flat+shift
    _, representative, joined=np.unique(np.round(flat,6),axis=0,return_index=True,return_inverse=True)
    sections=np.asarray(result)
    tips=joined[sections][:,[0,1,1,2,2,0]].reshape(-1,2)
    tips=np.unique(np.concatenate((tips,tips[:,::-1])),axis=0)
    pts=posed[representative].copy()
    amount=(cover*np.clip((2.65-r)/.93,0,1))[representative]
    protectedAll=np.r_[protected,protected[edge].any(1)]
    amount *= ~protectedAll[representative]
    keep=(amount[tips[:,0]]>0)
    near,other=tips[keep].T
    dist=1/np.maximum(np.linalg.norm(pts[near]-pts[other],axis=1),.0006)
    total=np.bincount(near,weights=dist,minlength=len(pts))
    for factor in (.46,.40,.33,.26):
        mean=np.column_stack([np.bincount(near,weights=pts[other,k]*dist,minlength=len(pts)) for k in range(3)])
        mean/=np.maximum(total[:,None],1e-8)
        pts+=(factor*amount*(total>0))[:,None]*(mean-pts)
    shift+=(pts-posed[representative])[joined]
    return dict(points=flat[len(points):]+shift[len(points):],delta=shift[:len(points)],
                faces=np.asarray(result,dtype=int),edge=edge)


def BuildFacialTopology(points,triangles,first,inverse,parts,mouthGuide):
    retained=np.ones(len(triangles),bool)
    opticalIndices=[];opticalNormals=[]
    verts=[]; addFaces=[]; sourceFaces=[]; weights=[]; charts=[]; regions=[]; measured=[]
    for region,(name,spec) in enumerate(FEATURES.items()):
        chartSpace=points
        patch=FacialPatch(name,spec,chartSpace,triangles,first,inverse,parts,mouthGuide)
        assert not (patch.remove & ~retained).any(), "Overlapping cuts"
        retained &= ~patch.remove
        pp=np.asarray(patch.positions)
        donor,bary=Project(pp[:,:2],chartSpace,patch.near)
        # Coincident edge duplicates inherit exactly the old boundary binding.
        boundary=patch.boundary
        donor[:len(boundary)]=boundary[:,None];bary[:len(boundary)]=[1,0,0]
        face=np.asarray(patch.faces)
        normals=np.cross(pp[face[:,1]]-pp[face[:,0]],pp[face[:,2]]-pp[face[:,0]])
        valid=np.linalg.norm(normals,axis=1)>1e-11
        face=face[valid]
        offset=len(points)+sum(len(chunk) for chunk in verts)
        addFaces.append(face+offset)
        for vertex,direction in patch.ocular.items():
            opticalIndices.append(vertex+offset)
            opticalNormals.append(direction)
        left,top,width,height=spec[-1]
        xy=(pp[:,:2]-pp[:,:2].min(0))/np.maximum(np.ptp(pp[:,:2],axis=0),1e-7)
        chart=(np.column_stack((left+9+xy[:,0]*(width-18),top+9+(1-xy[:,1])*(height-18))))/4096
        verts.append(pp);sourceFaces.append(donor);weights.append(bary);charts.append(chart)
        regions.append(np.full(len(pp),region,np.uint8))
        measured.append((name,int(patch.remove.sum()),len(face),len(pp)))
    nasal=NasalSubdivision(points,triangles,retained,parts,inverse)
    extraOffset=sum(len(chunk) for chunk in verts)
    nasalFaces=nasal["faces"].copy()
    nasalFaces[nasalFaces>=len(points)] += extraOffset
    noseIndices=nasal["edge"]
    verts.append(nasal["points"])
    sourceFaces.append(np.column_stack((noseIndices,noseIndices[:,0])))
    weights.append(np.tile([.5,.5,0],(len(noseIndices),1)))
    charts.append(np.zeros((len(noseIndices),2)))
    regions.append(np.full(len(noseIndices),3,np.uint8))
    return dict(points=np.vstack(verts),faces=np.vstack([nasalFaces,*addFaces]),
                opticalIndices=np.asarray(opticalIndices),opticalNormals=np.asarray(opticalNormals),
                noseDelta=nasal["delta"],nasalEdges=noseIndices,
                donor=np.vstack(sourceFaces),bary=np.vstack(weights),uv=np.vstack(charts),
                regions=np.concatenate(regions),retainedFaces=np.flatnonzero(retained),
                measures=np.array([row[1:] for row in measured],dtype=np.int32))
