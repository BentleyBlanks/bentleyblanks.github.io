"""Rebuild the lid margins and the closed lips from registered portrait contours."""

import math
import bmesh
import numpy as np
from mathutils import Vector, geometry
from mathutils.bvhtree import BVHTree
from Script_PrepareDonggua import CurveAt


def FitPortraitTopology(target, features, frame, shapeDepth):
    scale = frame['width']/frame['orthoWidth']
    def Project(v):
        return (v.x*scale+frame['centerX'], (frame['heightM']-v.z)*scale+frame['centerY'])
    def Point(x,y,depth):
        return Vector(((x-frame['centerX'])/scale,depth,frame['heightM']-(y-frame['centerY'])/scale))

    data = target.data
    data.calc_loop_triangles()
    original = [v.co.copy() for v in data.vertices]
    originalTris = [tuple(t.vertices) for t in data.loop_triangles]
    uv = data.uv_layers.active.uv
    uvTris = [[uv[i].vector.copy() for i in t.loops] for t in data.loop_triangles]
    cornerNormals = [entry.vector.copy() for entry in data.corner_normals]
    normalTris = [[cornerNormals[i] for i in t.loops] for t in data.loop_triangles]
    def ScanNormal(x,y):
        hit,_,i,_ = tree.ray_cast(Point(x,y,-1),Vector((0,1,0)),2)
        if hit is None:
            return Vector((0,-1,0))
        a,b,c = (original[j] for j in originalTris[i])
        n = geometry.barycentric_transform(hit,a,b,c,*normalTris[i])
        return n.normalized()

    tree = BVHTree.FromPolygons(original,originalTris,all_triangles=True)
    def Sample(x,y):
        p,_,i,_ = tree.ray_cast(Point(x,y,-1),Vector((0,1,0)),2)
        if p is None:
            raise ValueError('Facial sample outside the scan')
        a,b,c = (original[j] for j in originalTris[i])
        tex = uvTris[i]
        st = geometry.barycentric_transform(p,a,b,c,*[Vector((q.x,q.y,0)) for q in tex])
        return p.y,(st.x,st.y)

    bm = bmesh.new()
    bm.from_mesh(data)
    layer = bm.loops.layers.uv.active
    areaVerts = [v for v in bm.verts if v.co.z>1.570 and v.co.y<-.045]
    bmesh.ops.remove_doubles(bm,verts=areaVerts,dist=.0000007)
    smoothNormals = {}
    for feature in features[:3]:
        eye = feature['name'].endswith('Eye')
        knots = feature['x'][1:-1]
        lo,hi = knots[0],knots[-1]
        centerX = (lo+hi)*.5
        centerY = np.mean(feature['upper'][1:-1])+ (4 if eye else 6)
        rx,ry = ((hi-lo)*.5+(23 if eye else 25),34 if eye else 43)
        selected = set()
        for face in bm.faces:
            center = face.calc_center_median()
            if center.y>-.053:
                continue
            x,y = Project(center)
            if ((x-centerX)/rx)**2+((y-centerY)/ry)**2<1:
                selected.add(face)
        boundary = {e for face in selected for e in face.edges
                    if any(adj not in selected for adj in e.link_faces) or len(e.link_faces)==1}
        neighbors = {}
        for edge in boundary:
            a,b = edge.verts
            neighbors.setdefault(a,[]).append(b)
            neighbors.setdefault(b,[]).append(a)
        loops = []
        while neighbors:
            start = min(neighbors,key=lambda v:tuple(v.co))
            ring,previous,current = [],None,start
            while True:
                ring.append(current)
                following = sorted((v for v in neighbors.pop(current,[]) if v!=previous),key=lambda v:tuple(v.co))
                if not following:
                    break
                nxt = next((v for v in following if v in neighbors),start)
                previous,current = current,nxt
                if current==start:
                    break
            if len(ring)>2:
                loops.append(ring)
        def Area(ring):
            p = [Project(v.co) for v in ring]
            return abs(sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(p,p[1:]+p[:1]))*.5)
        outline = max(loops,key=Area)
        perimeter = [Project(v.co) for v in outline]
        if Area(outline)<math.pi*rx*ry*.68:
            raise ValueError(f"Incomplete {feature['name']} patch perimeter")
        winding = sum(a[0]*b[1]-a[1]*b[0] for a,b in zip(perimeter,perimeter[1:]+perimeter[:1]))
        if winding<0:
            outline.reverse()
            perimeter.reverse()
        for v in outline:
            smoothNormals[v] = ScanNormal(*Project(v.co))
            for edge in v.link_edges:
                neighbor = edge.other_vert(v)
                if neighbor not in smoothNormals:
                    smoothNormals[neighbor] = ScanNormal(*Project(neighbor.co))
        inputXY = list(perimeter)
        depths = [v.co.y for v in outline]
        constraints = [(i,(i+1)%len(outline)) for i in range(len(outline))]
        rows = []
        def Row(xs, ys, ds):
            ids = []
            for x,y,d in zip(xs,ys,ds):
                ids.append(len(inputXY))
                inputXY.append((float(x),float(y)))
                edgeDistance = min(x-lo,hi-x)
                t = max(0.,min(1.,edgeDistance/(11 if eye else 14)))
                t = t*t*(3-2*t)
                baseDepth = Sample(x,y)[0] if t<1 else d
                depths.append(float(baseDepth+(d-baseDepth)*t))
            constraints.extend(zip(ids,ids[1:]))
            rows.append(ids)

        # All rails are real edges on the same surface. A shared canthus and
        # shared lip commissure keep the opening attached around its perimeter.
        xs = np.linspace(lo,hi,45 if eye else 55)
        def Rail(key):
            return np.array([CurveAt(x,feature['x'],feature[key]) for x in xs])
        top,bot = Rail('upper'),Rail('lower')
        mid = (top+bot)*.5 if eye else Rail('crease')
        phase = (xs-lo)/(hi-lo)
        fullness = np.maximum(np.sin(np.pi*phase),0)**.82
        def Depths(heights):
            return np.array([Sample(x,y)[0] for x,y in zip(xs,heights)])
        nativeTop = Depths(top-(15 if eye else 11))
        nativeBottom = Depths(bot+(12 if eye else 13))
        if not eye:
            # Millimetres of profile setback through the vermilion planes.
            # The upper roll is ahead of the lower roll and fades at the commissures.
            nativeTop += .00085*fullness
            nativeBottom += .00114*fullness
        if eye:
            # The convex exposed cornea sits behind the overhanging upper lid,
            # with asymmetric depth following the native orbital bone.
            endDepth = np.linspace(Sample(lo,mid[0])[0],Sample(hi,mid[-1])[0],len(xs))
            centerDepth = Sample(centerX,mid[len(mid)//2])[0]
            globe = endDepth + (centerDepth-.00065-endDepth[len(xs)//2])*fullness
            inner = np.minimum(top+.42,mid)
            lowerInner = np.maximum(bot-.42,mid)
            upperCover = shapeDepth['eyeUpperRimM']*fullness
            lowerCover = shapeDepth['eyeLowerRimM']*fullness
            for yp,dp in (
                (top-16,nativeTop),(top-10,nativeTop+.00023*fullness),
                (top-6,globe-1.25*upperCover),(top-3.30,globe-1.16*upperCover),
                (top-1.55,globe-upperCover),(top,globe-.61*upperCover),
                (inner,globe+.00004*fullness),(top*.65+bot*.35,globe-.00016*fullness),
                (mid,globe-.00026*fullness),(top*.25+bot*.75,globe-.00014*fullness),
                (lowerInner,globe+.00011*fullness),(bot,globe-.52*lowerCover),
                (bot+1.65,globe-lowerCover),(bot+4.5,globe-1.05*lowerCover),
                (bot+10,nativeBottom),(bot+15,Depths(bot+15))
            ):
                Row(xs,yp,dp)
        else:
            # Distinct upper and lower vermilion rolls meet at the recessed
            # closure. The lower roll turns back into the sublabial depression.
            seamDepth = .60*nativeTop+.40*nativeBottom-.00005*fullness
            upperRoll = shapeDepth['lipUpperRollM']*fullness
            lowerRoll = shapeDepth['lipLowerRollM']*fullness
            for yp,dp in (
                (top-12,nativeTop),(top-5,Depths(top-5)),
                (top,.65*nativeTop+.35*(seamDepth-.63*upperRoll)),
                (.61*top+.39*mid,seamDepth-upperRoll),
                (.27*top+.73*mid,seamDepth-.75*upperRoll),
                (mid-1.1,seamDepth-.17*upperRoll),(mid,seamDepth),
                (mid+1.3,seamDepth-.31*lowerRoll),
                (.61*mid+.39*bot,seamDepth-lowerRoll),
                (.31*mid+.69*bot,seamDepth-.88*lowerRoll),
                (bot,.68*nativeBottom+.32*(seamDepth-.44*lowerRoll)),
                (bot+4,.31*seamDepth+.69*nativeBottom),(bot+11,nativeBottom)
            ):
                Row(xs,yp,dp)

        # Support the original philtrum, orbital fold, chin and lateral skin
        # before joining the scan boundary. Avoid long thin corner triangles.
        for yy in np.arange(centerY-ry+2,centerY+ry,4.0):
            for xx in np.arange(centerX-rx+2,centerX+rx,4.8):
                if ((xx-centerX)/(rx-3))**2+((yy-centerY)/(ry-3))**2>=1:
                    continue
                if lo-1.5<=xx<=hi+1.5:
                    topAt = np.interp(xx,xs,top)
                    lowAt = np.interp(xx,xs,bot)
                    if topAt-(18 if eye else 14)<=yy<=lowAt+(17 if eye else 13):
                        continue
                inputXY.append((float(xx),float(yy)))
                depths.append(Sample(xx,yy)[0])

        # Delaunay honours all rim and closure constraints and stitches the
        # fine loops to the exact, irregular scan boundary without overlays.
        railNormals = {}
        for r,rail in enumerate(rows):
            for col,i in enumerate(rail):
                x,y = inputXY[i]
                def Vertex(j):
                    return Point(*inputXY[j],depths[j])
                du = Vertex(rail[min(col+1,len(rail)-1)])-Vertex(rail[max(col-1,0)])
                dv = Vertex(rows[min(r+1,len(rows)-1)][col])-Vertex(rows[max(r-1,0)][col])
                n = du.cross(dv).normalized()
                if n.y>0: n.negate()
                smooth = min(1.,min(r,len(rows)-1-r)/1.75,min(col,len(rail)-1-col)/4.)
                railNormals[i] = ScanNormal(x,y).lerp(n,smooth).normalized()
        verts2,_,faces,sourceIds,_,_ = geometry.delaunay_2d_cdt(
            [Vector(p) for p in inputXY],constraints,[list(range(len(outline)))],1,.00001,True)
        boundarySet = set(outline)
        oldVerts = {v for face in selected for v in face.verts}
        bmesh.ops.delete(bm,geom=list(selected),context='FACES_ONLY')
        oldEdges = {e for v in oldVerts for e in v.link_edges if not e.link_faces and e not in boundary}
        if oldEdges:
            bmesh.ops.delete(bm,geom=list(oldEdges),context='EDGES')
        unused = [v for v in oldVerts if v.is_valid and v not in boundarySet and not v.link_faces]
        if unused:
            bmesh.ops.delete(bm,geom=unused,context='VERTS')
        result = []
        for coord,ids in zip(verts2,sourceIds):
            anchor = next((i for i in ids if i<len(outline)),None)
            if anchor is not None:
                result.append(outline[anchor])
                continue
            x,y = coord
            depth = np.mean([depths[i] for i in ids]) if ids else Sample(x,y)[0]
            vertex = bm.verts.new(Point(x,y,depth))
            result.append(vertex)
            smoothNormals[vertex] = next((railNormals[i] for i in ids if i in railNormals),ScanNormal(x,y))
        polygon = np.array(perimeter,np.float64)
        startX,startY = polygon.T
        endX,endY = np.roll(polygon,-1,axis=0).T
        drawn = 0
        for ids in faces:
            x,y = np.mean([verts2[i] for i in ids],axis=0)
            crossing = (startY>y)!=(endY>y)
            intersections = startX[crossing]+(y-startY[crossing])*(endX[crossing]-startX[crossing])/(endY[crossing]-startY[crossing])
            if np.count_nonzero(intersections>x)%2!=1:
                continue
            drawn += 1
            if len(ids)!=3:
                raise RuntimeError('Expected triangular portrait surface')
            a,b,c = (result[i] for i in ids)
            if (b.co-a.co).cross(c.co-a.co).y>0:
                b,c = c,b
            new = bm.faces.new((a,b,c))
            new.smooth = True
            for loop in new.loops:
                loop[layer].uv = Sample(*Project(loop.vert.co))[1]
        if drawn < len(xs)*len(rows):
            raise RuntimeError('Incomplete meshed feature: '+feature['name'])
        print(feature['name'],'outline',len(outline),'rails',len(rows),'triangles',len(faces))
    bm.normal_update()
    bm.verts.index_update()
    modified = {v.index:n for v,n in smoothNormals.items() if v.is_valid and v.link_faces}
    bm.to_mesh(data)
    bm.free()
    data.update()
    split = [corner.vector.copy() for corner in data.corner_normals]
    for loop in data.loops:
        index = loop.vertex_index
        if index in modified:
            split[loop.index] = modified[index]
    data.normals_split_custom_set(split)
    data.update()
