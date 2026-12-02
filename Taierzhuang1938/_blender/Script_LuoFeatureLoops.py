"""Join traced feature rims to the original face along welded, closed boundary loops."""
from collections import Counter, defaultdict
import numpy as np


def HoleLoop(points, triangles, mask):
    keys = np.rint(points * 1e5).astype(np.int64)
    _, welded = np.unique(keys, axis=0, return_inverse=True)
    edges = Counter()
    representatives = {}
    for face in triangles[mask]:
        for a,b in zip(face, np.roll(face,-1)):
            wa,wb = int(welded[a]),int(welded[b])
            if wa != wb:
                edges[tuple(sorted((wa,wb)))] += 1
                representatives[wa] = a
                representatives[wb] = b
    graph = defaultdict(set)
    for (a,b), count in edges.items():
        if count == 1:
            graph[a].add(b)
            graph[b].add(a)
    if not graph or any(len(neighbors)!=2 for neighbors in graph.values()):
        raise ValueError("Feature boundary is not a closed manifold loop")
    loops = []
    remaining = set(graph)
    while remaining:
        start = min(remaining)
        cycle = []
        previous, current = None, start
        while current in remaining:
            remaining.remove(current)
            cycle.append(representatives[current])
            following = min(graph[current] - {previous})
            previous, current = current, following
        if current != start:
            raise ValueError("Broken feature loop")
        loops.append(cycle)
    if len(loops) != 1:
        raise ValueError(f"Found {len(loops)} disconnected outlines at the feature")
    return loops[0]


def JoinSurface(points, normals, outer, inner, faceTris, tree, spacing=.00155):
    from mathutils.geometry import delaunay_2d_cdt
    # Preserve positions on both existing boundary loops and project the
    # interior tessellation to the original perioral/periorbital skin.
    def Unique(loop):
        result = []
        for i in loop:
            if not result or np.linalg.norm(points[i][[0,2]] - points[result[-1]][[0,2]]) > 1e-7:
                result.append(i)
        if np.linalg.norm(points[result[0]][[0,2]] - points[result[-1]][[0,2]]) < 1e-7:
            result.pop()
        return result
    outer, inner = Unique(outer), Unique(inner)
    xyOuter, xyInner = [points[loop][:,[0,2]] for loop in (outer,inner)]
    ids = outer + inner
    coordinates = list(xyOuter) + list(xyInner)
    edges=[]
    offset=0
    for loop in (outer,inner):
        edges.extend((offset+i,offset+(i+1)%len(loop)) for i in range(len(loop)))
        offset+=len(loop)
    def InPolygon(x,z,poly):
        a=poly; b=np.roll(poly,-1,axis=0)
        crosses=((a[:,1]>z)!=(b[:,1]>z))
        return bool(np.count_nonzero(crosses & (x < (b[:,0]-a[:,0])*(z-a[:,1]) /
                    np.where(crosses,b[:,1]-a[:,1],1.) + a[:,0]))%2)
    low, high = xyOuter.min(0), xyOuter.max(0)
    for row,z in enumerate(np.arange(low[1]+spacing*.3,high[1],spacing*.866)):
        for x in np.arange(low[0]+spacing*(.25+.5*(row%2)),high[0],spacing):
            if InPolygon(x,z,xyOuter) and not InPolygon(x,z,xyInner):
                coordinates.append((x,z))
    vertices,_,faces,orig,_,_=delaunay_2d_cdt(coordinates,edges,[],0,1e-8)
    extra, extraNormals, mapped=[],[],[]
    for (x,z), source in zip(vertices,orig):
        shared=[i for i in source if i<len(ids)]
        if shared:
            mapped.append(ids[shared[0]])
            continue
        hit,_,faceIndex,_=tree.ray_cast((x,-.3,z),(0,1,0),.42)
        if hit is None:
            raise ValueError("Feature patch did not project onto the face")
        t=faceTris[faceIndex]
        p,q,r=points[t]
        matrix=np.column_stack(((q-p)[[0,2]],(r-p)[[0,2]]))
        bary=np.linalg.lstsq(matrix,np.array((x,z))-p[[0,2]],rcond=None)[0]
        n=np.array((1-bary.sum(),*bary))@normals[t]
        mapped.append(len(points)+len(extra))
        extra.append((x,hit.y,z))
        extraNormals.append(n/max(np.linalg.norm(n),1e-10))
    triangles=[]
    for f in faces:
        xy=np.array([vertices[i][:] for i in f])
        x,z=xy.mean(0)
        if InPolygon(x,z,xyOuter) and not InPolygon(x,z,xyInner):
            triangles.append([mapped[i] for i in f])
    return np.asarray(extra),np.asarray(extraNormals),np.asarray(triangles,dtype="i4")


def InterpolatedNormal(tree, faceTris, points, normals, x, z):
    _,normal,index,_=tree.ray_cast((x,-.3,z),(0,1,0),.42)
    if normal is None:
        return np.array((0.,-1.,0.))
    t=faceTris[index]
    p,q,r=points[t]
    matrix=np.column_stack(((q-p)[[0,2]],(r-p)[[0,2]]))
    b=np.linalg.lstsq(matrix,np.array((x,z))-p[[0,2]],rcond=None)[0]
    n=np.array((1-b.sum(),*b))@normals[t]
    return n/max(float(np.linalg.norm(n)),1e-10)

def ProjectedWeights(tree, faceTris, points, weights, samples):
    result=np.zeros((len(samples),weights.shape[1]),dtype="f4")
    for i,(x,_,z) in enumerate(samples):
        _,_,index,_=tree.ray_cast((x,-.3,z),(0,1,0),.42)
        if index is None:
            raise ValueError("Facial patch has no skin donor")
        t=faceTris[index]
        p,q,r=points[t]
        matrix=np.column_stack(((q-p)[[0,2]],(r-p)[[0,2]]))
        b=np.linalg.lstsq(matrix,np.array((x,z))-p[[0,2]],rcond=None)[0]
        bary=np.clip([1-b.sum(),*b],0,1)
        result[i]=(bary/bary.sum())@weights[t]
    return result
