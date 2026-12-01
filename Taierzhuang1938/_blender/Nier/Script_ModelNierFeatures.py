"""Replace Nier's scanned eye and mouth surfaces with reference-traced topology in Blender."""
from collections import Counter, defaultdict
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.geometry import delaunay_2d_cdt


SCALE = 7320.0             # V2 portrait pixels per metre on the frontal plane.
PUPIL_PLANE = 1.1939
LEFT = (
    [735,751,773,796,819,841,863,883,897,907,915],
    [846,836,824,818,815,815,819,830,846,861,878],
    [846,854,866,875,879,879,877,875,875,876,878],
)
RIGHT = (
    [1136,1142,1153,1169,1189,1212,1236,1261,1283,1300,1312],
    [878,860,842,827,818,814,814,819,829,839,846],
    [878,877,876,876,880,880,877,868,858,850,846],
)
MOUTH = (
    [897,918,942,962,981,996,1017,1035,1054,1072,1096,1121,1146],
    [1260,1246,1229,1218,1204,1201,1210,1203,1200,1207,1223,1243,1260],
    [1260,1259,1253,1248,1245,1246,1249,1247,1244,1245,1251,1258,1260],
    [1260,1272,1289,1296,1302,1305,1307,1306,1303,1300,1291,1276,1260],
)


def Photo(p):
    return np.stack((1019+(p[...,0]+.00025)*SCALE,837-(p[...,1]-PUPIL_PLANE)*SCALE),axis=-1)


def World(uv, depth):
    return [(uv[0]-1019)/SCALE-.00025,PUPIL_PLANE+(837-uv[1])/SCALE,depth]


def Catmull(x, knots, values):
    slopes = np.gradient(values,knots)
    index = np.clip(np.searchsorted(knots,x)-1,0,len(knots)-2)
    width = knots[index+1]-knots[index]
    t = (x-knots[index])/width
    return ((2*t**3-3*t*t+1)*values[index] + (t**3-2*t*t+t)*width*slopes[index]
            +(-2*t**3+3*t*t)*values[index+1] + (t**3-t*t)*width*slopes[index+1])


def Normalize(vectors):
    return vectors/np.maximum(1e-10,np.linalg.norm(vectors,axis=-1,keepdims=True))


class FaceMesh:
    def __init__(self, source):
        self.base = source['points']
        self.baseUv = source['uv']
        self.baseNormal = source['normals']
        self.originalCount = len(self.base)
        self.points = self.base.tolist()
        self.uv = self.baseUv.tolist()
        self.layout = self.baseUv.tolist()
        self.normals = self.baseNormal.tolist()
        self.anatomy = [0]*self.originalCount
        self.faces = []
        self.collars = []
        self.sourceTriangles = source['triangles']
        self.headTriangles = self.sourceTriangles[source['regions'][self.sourceTriangles[:,0]]==1]
        self.bvh = BVHTree.FromPolygons(self.base.tolist(),self.headTriangles.tolist(),all_triangles=True)
        self.keep = np.ones(len(self.sourceTriangles),bool)
        self.metric = {}

    def Surface(self, uv):
        origin = World(uv,.2)
        hit,_,face,_ = self.bvh.ray_cast(Vector(origin),Vector((0,0,-1)),.25)
        if hit is None:
            raise ValueError(f'No head surface under {uv}')
        ids = self.headTriangles[face]
        a,b,c = self.base[ids]
        ab,ac,q = b-a,c-a,np.array(hit)-a
        b1,b2 = np.linalg.lstsq(np.stack((ab,ac),axis=1),q,rcond=None)[0]
        return hit.z,(1-b1-b2)*self.baseUv[ids[0]]+b1*self.baseUv[ids[1]]+b2*self.baseUv[ids[2]]

    def Vertex(self, uv, depth, kind, texture=None, surround=None):
        if texture is None:
            _,texture = self.Surface(uv)
        self.uv.append(texture)
        self.layout.append(np.asarray(uv)/4096)
        self.points.append(World(uv,depth))
        self.normals.append([0,0,1] if surround is None else surround)
        self.anatomy.append(kind)
        return len(self.points)-1

    def Bridge(self, ring, nextRing):
        for i,a in enumerate(ring):
            j=(i+1)%len(ring)
            self.faces.extend([(a,ring[j],nextRing[j]),(a,nextRing[j],nextRing[i])])

    def RemovePatch(self, center, radii):
        # Use geometric welding to find the *actual* cut edge across the atlas seams.
        tri = self.sourceTriangles
        pts = self.base[tri].mean(axis=1)
        xy = (Photo(pts)-center)/radii
        cut = (np.sum(xy*xy,axis=1)<1) & (pts[:,2]>.031) & (tri.min(axis=1)>=16592) & (tri.max(axis=1)<25026)
        self.keep &= ~cut
        _,weld = np.unique(np.rint(self.base*1e6).astype(np.int32),axis=0,return_inverse=True)
        edges = Counter()
        endpoints = {}
        for face in tri[cut]:
            for i in range(3):
                a,b = face[i],face[(i+1)%3]
                key = tuple(sorted((weld[a],weld[b])))
                edges[key]+=1
                endpoints[weld[a]]=a
                endpoints[weld[b]]=b
        graph = defaultdict(list)
        for (a,b),uses in edges.items():
            if uses==1:
                graph[a].append(b)
                graph[b].append(a)
        if any(len(neighbors)!=2 for neighbors in graph.values()):
            raise ValueError('Non-manifold boundary around facial patch')
        start=next(iter(graph))
        ordered=[start]
        prev=None
        while True:
            node=ordered[-1]
            nxt=next(i for i in graph[node] if i!=prev)
            if nxt==start:
                break
            prev=node
            ordered.append(nxt)
        if len(ordered)!=len(graph):
            raise ValueError('Disconnected facial patch')
        border=[]
        for encoded in ordered:
            index=endpoints[encoded]
            uv=Photo(self.base[index])
            duplicate=self.Vertex(uv,self.base[index,2],1,self.baseUv[index],self.baseNormal[index])
            border.append(duplicate)
            self.collars.append((duplicate,index))
        return border,int(cut.sum())

    def Surround(self, border, inner, center, radii):
        # Constrain both loops. The triangulation is confined to the removed
        # patch, with several interior samples to carry the original cheek/brow.
        ids = border+inner
        coords = [Photo(np.asarray(self.points[k])) for k in ids]
        innerPolygon=[Vector(tuple(point)) for point in coords[len(border):]]
        outerPolygon=[Vector(tuple(point)) for point in coords[:len(border)]]
        def Inside(p,polygon):
            crossings=0
            a=polygon[-1]
            for b in polygon:
                if (a.y>p[1])!=(b.y>p[1]) and p[0]<(b.x-a.x)*(p[1]-a.y)/(b.y-a.y)+a.x:
                    crossings+=1
                a=b
            return crossings%2==1
        for v in np.arange(center[1]-radii[1],center[1]+radii[1],12):
            for u in np.arange(center[0]-radii[0],center[0]+radii[0],15):
                q=np.array([u+(6 if int(v)%2 else 0),v])
                if Inside(q,outerPolygon) and not Inside(q,innerPolygon) and min(np.linalg.norm(p-q) for p in coords[:len(border)+len(inner)])>7.5:
                    z,texture=self.Surface(q)
                    ids.append(self.Vertex(q,z,1,texture))
                    coords.append(q)
        edges=[(i,(i+1)%len(border)) for i in range(len(border))]
        edges.extend((len(border)+i,len(border)+(i+1)%len(inner)) for i in range(len(inner)))
        verts,_,faces,orig,_,_=delaunay_2d_cdt([Vector(tuple(p)) for p in coords],edges,[],0,.0001,True)
        if any(len(item)!=1 for item in orig):
            raise ValueError(f'Overlapping constraints at {center}, border {len(border)}: {[(tuple(verts[i]),item) for i,item in enumerate(orig) if len(item)!=1][:7]}')
        for face in faces:
            q=np.mean([tuple(verts[i]) for i in face],axis=0)
            if Inside(q,outerPolygon) and not Inside(q,innerPolygon):
                self.faces.append(tuple(ids[orig[i][0]] for i in face))

    def Eye(self, name, trace, pupil):
        knots,upper,lower=map(np.asarray,trace)
        center=np.array([np.mean(knots[[0,-1]]),846.0])
        radii=np.array([165.,104.])
        border,removed=self.RemovePatch(center,radii)
        u=np.linspace(knots[0],knots[-1],45)
        top=Catmull(u,knots,upper)
        bottom=Catmull(u,knots,lower)
        contour=np.vstack((np.c_[u,top],np.c_[u[-2:0:-1],bottom[-2:0:-1]]))
        n=len(contour)
        # Fit the corneoscleral front shell in the socket plane. The outside
        # canthus sits further back in profile and the cornea protrudes centrally.
        far=(np.array([knots[0],center[1]]),np.array([knots[-1],center[1]]))
        slope=np.clip((self.Surface(far[1])[0]-self.Surface(far[0])[0])/(knots[-1]-knots[0]),-.000045,.000045)
        pole=self.Surface(pupil)[0]+.00042
        def Globe(p):
            d=(p-center)/SCALE
            s=max(.035,1-(d[0]/.0175)**2-(d[1]/.0120)**2)
            cornea=.00044*np.exp(-np.sum(((p-pupil)/41)**2))
            return pole+(p[0]-pupil[0])*slope+.0104*(np.sqrt(s)-1)+cornea

        # Explicit lid thickness, rounded margins and a second crease above
        # the upper lid. The free rims overlap the globe at all view angles.
        rings=[]
        for expansion,depthAdd in [(0,-.00016),(.025,.00021),(.071,.00052),(.15,.00070),(.29,.00043),(.48,0)]:
            ring=[]
            for i,row in enumerate(contour):
                a=np.pi*i/(len(u)-1)
                # The feathered external envelope approaches the brow and malar surface.
                vertical = (row[1]-center[1])*expansion*1.63
                p=np.array([row[0]+(row[0]-center[0])*expansion*.43, row[1]+vertical])
                z0,texture=self.Surface(p)
                t=min(1,(expansion/.48)**1.15)
                z=(1-t)*(Globe(row)+depthAdd) + t*z0
                if expansion==.29 and i<len(u):
                    z-=.00037*max(0,np.sin(a))
                ring.append(self.Vertex(p,z,2,texture))
            rings.append(ring)
        for a,b in zip(rings,rings[1:]): self.Bridge(a,b)
        self.Surround(border,rings[-1],center,radii)

        # A separately closed ocular surface. Its overscan is hidden behind
        # the lid. Its posterior cap sits inside the orbital opening.
        startGlobe=len(self.faces)
        rel=contour-pupil
        angles=np.unique(np.round(np.r_[np.linspace(0,2*np.pi,64,endpoint=False),
                                      np.mod(np.arctan2(rel[:,1],rel[:,0]),2*np.pi)],7))
        angles=angles[np.r_[True,np.diff(angles)>.002]]
        if 2*np.pi-angles[-1]<.002:
            angles=angles[:-1]
        rays=np.c_[np.cos(angles),np.sin(angles)]
        eyeRadius=np.array([118.,83.])
        edgeDistance=1/np.sqrt(np.sum((rays/eyeRadius)**2,axis=1))
        def Cross(a,b):
            return a[...,0]*b[...,1]-a[...,1]*b[...,0]
        segment=np.roll(rel,-1,axis=0)-rel
        openings=[]
        for ray in rays:
            denom=Cross(ray,segment)
            denom=np.where(np.abs(denom)<1.e-10,1.e-10,denom)
            t=Cross(rel,segment)/denom
            s=Cross(rel,ray)/denom
            valid=(s>=-1.e-6)&(s<=1+1.e-6)&(t>0)
            openings.append(np.min(t[valid]))
        aperture=np.array(openings)
        edgeDistance=np.maximum(edgeDistance,aperture+3)
        middle=self.Vertex(pupil,Globe(pupil),3)
        previous=None
        def Cap(row):
            # Sclera rolls behind the less convex orbital margin. The cornea
            # changes curvature at the measured iris radius (5.2 mm).
            rad=np.linalg.norm(row-pupil)
            lidU=np.clip(row[0],u[0],u[-1])
            hidden=max(np.interp(lidU,u,top)-row[1],row[1]-np.interp(lidU,u,bottom),
                       u[0]-row[0],row[0]-u[-1],0.)
            return Globe(row)+.00028*max(0,1-(rad/38.)**2)**2-.00006*hidden
        def OpticalNormal(row):
            # The visible optical surface remains smooth right up to its lid.
            # Hidden return faces must not pull its rim normals backwards.
            dx=(Globe(row+[.5,0])-Globe(row-[.5,0]))*SCALE
            dy=(Globe(row+[0,.5])-Globe(row-[0,.5]))*SCALE
            return Normalize(np.array([-dx,dy,1.]))
        radiiList=[np.minimum(aperture,r) for r in (6,14,20,28,35,38,42,49,57)]
        last=radiiList[-1]
        radiiList.extend(last+(aperture-last)*t for t in (.33,.66,1.0))
        radiiList.extend(aperture+(edgeDistance-aperture)*t for t in (.05,.13,.26,.55,1.))
        for rr in radiiList:
            xy=pupil+rays*np.broadcast_to(rr,(len(rays),))[:,None]
            # A measured rim loop seats the visible globe under the skin.
            # Retract the hidden sclera immediately behind the canthi.
            tucked=.009*(1-np.exp(-np.maximum(0,rr-aperture)/3.0))
            ring=[self.Vertex(row,Cap(row)-depth,3,surround=OpticalNormal(row))
                  for row,depth in zip(xy,tucked)]
            if previous is None:
                self.faces.extend((middle,ring[i],ring[(i+1)%len(ring)]) for i in range(len(ring)))
            else: self.Bridge(previous,ring)
            previous=ring
        backZ=pole-.016
        rear=[]
        for ix,row in enumerate(xy):
            k=self.Vertex(row,self.points[previous[ix]][2],7)
            self.layout[k]=np.array([.04,.04])+(row-pupil)/4096*.075
            rear.append(k)
        for step in np.linspace(.18,1.0,7):
            nextRing=[]
            for i,row in enumerate(xy):
                q=pupil+(row-pupil)*np.cos(step*1.48)
                z=self.points[previous[i]][2]*(1-step)+step*backZ-.006*np.sin(step*np.pi)
                k=self.Vertex(q,z,7)
                self.layout[k]=np.array([.04,.04])+(q-pupil)/4096*.075
                nextRing.append(k)
            self.Bridge(rear,nextRing)
            rear=nextRing
        back=self.Vertex(pupil,backZ-.0001,7)
        self.layout[back]=[.040,.040]
        self.faces.extend((back,rear[(i+1)%len(rear)],rear[i]) for i in range(len(rear)))
        self.metric[name]={'apertureWidthMm':float(u[-1]-u[0])/7.32,
                           'apertureHeightMm':float(np.max(bottom-top))/7.32,
                           'removedTriangles':removed,'closedGlobeFaces':len(self.faces)-startGlobe,
                           'irisDiameterMm':76/7.32,'pupilDiameterMm':28/7.32,
                           'contourPx':contour.tolist()}

    def Mouth(self):
        knots,upper,seam,lower=map(np.asarray,MOUTH)
        center=np.array([1020.,1251.])
        radii=np.array([182.,110.])
        border,removed=self.RemovePatch(center,radii)
        u=np.linspace(knots[0],knots[-1],63)
        top,contact,bottom=[Catmull(u,knots,v) for v in (upper,seam,lower)]
        outerTop,outerBottom=[],[]
        contacts=[]
        # Separate vermilion rolls ending against a shallow, recessed oral slit.
        for side,outline in [(-1,top),(1,bottom)]:
            layers=[]
            for t in [0,.023,.11,.25,.43,.63,.82,.95,1.0]:
                strip=[]
                for i,(x,edge,line) in enumerate(zip(u,outline,contact)):
                    strength=np.sin(np.pi*i/(len(u)-1))**1.04
                    v=line+(edge-line)*t+side*(1-t)*.76*strength
                    p=np.array([x,v])
                    atEdge=self.Surface([x,edge])[0]
                    oralBase=self.Surface([x,line])[0]
                    roll=(.00172 if side<0 else .00223)*np.sin(np.pi*t)**1.48
                    fold=.00092*np.exp(-(t/.15)**2)
                    z=(1-t)*oralBase + t*atEdge + strength*(roll-fold)
                    if side<0: z+=.00051*np.exp(-((x-1018)/24)**2)*np.sin(np.pi*t)
                    strip.append(self.Vertex(p,z,5 if side<0 else 6))
                layers.append(strip)
            for a,b in zip(layers,layers[1:]):
                for i in range(len(u)-1):
                    self.faces.extend([(a[i],a[i+1],b[i+1]),(a[i],b[i+1],b[i])])
            contacts.append(layers[0])
            if side<0: outerTop=layers[-1]
            else: outerBottom=layers[-1]
        a,b=contacts
        for i in range(len(u)-1):
            self.faces.extend([(a[i],a[i+1],b[i+1]),(a[i],b[i+1],b[i])])
        outer=outerTop+outerBottom[-2:0:-1]
        self.Surround(border,outer,center,radii)
        self.metric['mouth']={'widthMm':float(u[-1]-u[0])/7.32,
            'upperHeightMm':float(np.max(contact-top))/7.32,'lowerHeightMm':float(np.max(bottom-contact))/7.32,
            'removedTriangles':removed,'lipLinePx':np.c_[u,contact].tolist()}

    def Finish(self, source):
        points=np.asarray(self.points,np.float64)
        new=np.asarray(self.faces,dtype=np.int32)
        facePoints=points[new]
        areas=np.cross(facePoints[:,1]-facePoints[:,0], facePoints[:,2]-facePoints[:,0])
        meaningful=np.linalg.norm(areas,axis=1)>1e-12
        rear=np.all(np.asarray(self.anatomy)[new]==7,axis=1)
        flip=(areas[:,2]<0)^rear
        new[flip]=new[flip][:,[0,2,1]]
        faces=np.concatenate((self.sourceTriangles[self.keep],new[meaningful]))
        # Radii pinned to the lid can coincide. Weld those rings but keep the
        # back-cap UV seam and the material boundary between separate tissues.
        added=np.arange(self.originalCount,len(points))
        key=np.c_[np.round(points[added]*1e7),np.round(np.asarray(self.layout)[added]*1e8),
                  np.asarray(self.anatomy)[added]]
        _,first,inverse=np.unique(key,axis=0,return_index=True,return_inverse=True)
        merge=np.arange(len(points))
        merge[added]=added[first][inverse]
        faces=merge[faces]
        a,b,c=faces.T
        faces=faces[(a!=b)&(a!=c)&(b!=c)]
        oldNormals=np.asarray(self.normals,np.float64)
        q=points[faces]
        area=np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0])
        # Weld for smooth normals across the cut, the corners and UV splits.
        _,welded=np.unique(np.rint(points*1e6).astype('i'),axis=0,return_inverse=True)
        totals=np.zeros((welded.max()+1,3))
        for j in range(3): np.add.at(totals,welded[faces[:,j]],area)
        normals=Normalize(totals)[welded]
        # The transition goes from many eyelid loops to much coarser cheek
        # faces. Diffuse normals by physical distance, leaving the aperture
        # edge and the separate eyeballs untouched.
        from mathutils.kdtree import KDTree
        kind=np.asarray(self.anatomy)
        field=np.flatnonzero((kind==1)|(kind==2)|(kind==5)|(kind==6))
        kd=KDTree(len(field))
        for i in field: kd.insert(points[i],i)
        kd.balance()
        softened=normals.copy()
        for i in field:
            radius=.0033 if kind[i]==1 else .00155
            neighbors=kd.find_range(points[i],radius)
            adjacent=np.array([j for _,j,_ in neighbors],int)
            distance=np.array([d for _,_,d in neighbors])
            weight=np.exp(-(distance/(radius*.54))**2)
            softened[i]=Normalize(np.sum(normals[adjacent]*weight[:,None],axis=0))
        normals[field]=softened[field]
        for duplicate,original in self.collars:
            normals[duplicate]=oldNormals[original]
        newMask=np.arange(len(points))>=self.originalCount
        computed=newMask & (kind!=3)
        oldNormals[computed]=normals[computed]
        used=np.unique(faces)
        remap=np.full(len(points),-1,np.int32);remap[used]=np.arange(len(used))
        for direction in (-1,1):
            ocular=np.isin(kind[faces],[3,7]).all(axis=1) & (points[faces,0].mean(axis=1)*direction>0)
            shell=welded[faces[ocular]]
            shell=shell[(shell[:,0]!=shell[:,1])&(shell[:,0]!=shell[:,2])&(shell[:,1]!=shell[:,2])]
            edges=np.sort(np.vstack([shell[:,[0,1]],shell[:,[1,2]],shell[:,[2,0]]]),axis=1)
            if np.any(np.unique(edges,axis=0,return_counts=True)[1]!=2):
                raise ValueError('Nier ocular shell has a non-manifold edge')
        extra=np.count_nonzero(newMask)
        headPalette=source['joints'][np.argmax(self.base[:,1]),0]
        addJoints=np.zeros((extra,4),dtype=np.uint8);addJoints[:,0]=headPalette
        addWeights=np.zeros((extra,4),dtype=np.float32);addWeights[:,0]=1
        return dict(original=np.concatenate((source['original'],points[self.originalCount:]))[used],
                    points=points[used],triangles=remap[faces],normals=oldNormals[used],
                    uv=np.asarray(self.uv)[used],layout=np.asarray(self.layout)[used],
                    regions=np.r_[source['regions'],np.ones(extra,np.uint8)][used],
                    anatomy=np.asarray(self.anatomy,np.uint8)[used],sourceIndex=np.where(used<self.originalCount,used,-1),
                    joints=np.vstack((source['joints'],addJoints))[used],weights=np.vstack((source['weights'],addWeights))[used],
                    weightCounts=source['weightCounts'])


def Rebuild(workDir):
    import json
    import runpy
    workDir=Path(workDir)
    with np.load(workDir/'NierSurface.npz') as source:
        fit=FaceMesh(source)
        fit.Eye('rightEye',LEFT,np.array([831.,836.]))
        fit.Eye('leftEye',RIGHT,np.array([1217.,835.]))
        fit.Mouth()
        data=fit.Finish(source)
    profile=runpy.run_path(str(Path(__file__).with_name('Script_FitNierProfile.py')))
    fit.metric['sideProfile']=profile['Fit'](data)
    np.savez(workDir/'NierProduction.npz',**data)
    (workDir/'NierContours.json').write_text(json.dumps(fit.metric,indent=2),encoding='utf-8')
    cage=next(ob for ob in bpy.context.scene.objects if ob.get('NierWeatheredSource'))
    previous=bpy.data.objects.get('Nier')
    if previous is not None and previous!=cage:
        assert previous.get('NierReferenceRetopology')
        bpy.data.objects.remove(previous,do_unlink=True)
    cage.name='Nier_SculptCage'
    surface=bpy.data.meshes.new('Nier fitted facial topology')
    surface.from_pydata((data['points']*100).tolist(),[],data['triangles'].tolist())
    surface.update()
    surface.polygons.foreach_set('use_smooth',np.ones(len(surface.polygons),bool))
    body=bpy.data.objects.new('Nier',surface)
    cage.users_collection[0].objects.link(body)
    body.parent=cage.parent
    body.matrix_world=cage.matrix_world.copy()
    surface.materials.append(cage.data.materials[0].copy())
    body['NierReferenceRetopology']=True
    skin=body.modifiers.new('Nier skeleton','ARMATURE')
    skin.object=cage.find_armature()
    names=[group.name for group in cage.vertex_groups]
    for name in names: body.vertex_groups.new(name=name)
    for i,(indices,weights) in enumerate(zip(data['joints'],data['weights'])):
        for joint,weight in zip(indices,weights):
            if weight>0: body.vertex_groups[names[joint]].add([i],float(weight),'REPLACE')
    indices=np.asarray([loop.vertex_index for loop in surface.loops])
    surface.normals_split_custom_set(data['normals'][indices].tolist())
    layer=surface.uv_layers.new(name='Weathered Atlas')
    uv=data['uv'].copy();uv[:,1]=1-uv[:,1]
    layer.data.foreach_set('uv',uv[indices].ravel())
    for key,ids in [('EyeSocketsAndLids',[2]),('Eyeballs',[3,7]),('UpperLip',[5]),('LowerLip',[6])]:
        group=body.vertex_groups.new(name=key)
        group.add(np.flatnonzero(np.isin(data['anatomy'],ids)).tolist(),1,'REPLACE')
    cage.hide_set(True);cage.hide_render=True
    bpy.context.view_layer.objects.active=body
    body.select_set(True)
    print('Nier reconstructed',len(surface.vertices),'vertices,',len(surface.polygons),'triangles.',fit.metric['mouth']['widthMm'])
    return body
