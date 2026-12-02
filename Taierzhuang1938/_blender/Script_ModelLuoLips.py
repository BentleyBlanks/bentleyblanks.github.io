"""Closed lip volumes traced on Luo's V2 front sheet, constructed in bind-space metres."""
import numpy as np
from mathutils.bvhtree import BVHTree

from Script_LuoFaceFeatures import Smooth, TraceCurve
from Script_LuoFeatureLoops import HoleLoop, JoinSurface, InterpolatedNormal, ProjectedWeights

LIP = 9
SCALE = .0001760
PIXELS = np.array([839,850,871,900,927,951,974,994,1014,1035,1057,1087,1114,1136,1153], dtype=float)
TOP = [1221,1211,1199,1185,1173,1166,1168,1175,1170,1165,1171,1182,1193,1207,1221]
CONTACT = [1221,1219,1216,1212,1208,1205,1204,1207,1207,1205,1206,1208,1212,1216,1221]
BOTTOM = [1221,1228,1237,1243,1248,1251,1252,1252,1251,1250,1249,1245,1240,1232,1221]


def LipContours(x):
    px = 998 + (x-.0008)/SCALE
    return tuple(1.65675 + (810 - TraceCurve(px, PIXELS, bank))*SCALE for bank in (TOP, CONTACT, BOTTOM))


def AddClosedLips(geometry, names):
    points, normals, tris, uv, weights, regions = geometry
    face = regions[tris[:,0]] == 1
    tree = BVHTree.FromPolygons(points.tolist(), tris[face].tolist(), all_triangles=True)
    def Surface(x,z):
        hit,_,_,_ = tree.ray_cast((x,-.30,z),(0,1,0),.42)
        if hit is None:
            raise ValueError("Luo lip profile is outside the face")
        return hit.y

    xmin,xmax=.0008+(PIXELS[[0,-1]]-998)*SCALE
    x,y,z=points[tris].mean(1).T
    top,_,bottom=LipContours(x)
    mid=(xmin+xmax)/2
    inside=(x>xmin-.0065)&(x<xmax+.0065)&(z<top+.009)&(z>bottom-.0098)
    cut=face&inside&(y<-.042)
    kept=~cut
    outer=HoleLoop(points,tris,cut)
    outlines=[]
    vertices,triangles=[],[]
    for bank in (1,-1):
        grid=[]
        for x in np.linspace(xmin,xmax,73):
            top,contact,bottom=LipContours(x)
            profile=top if bank>0 else bottom
            span=profile-contact
            margin=.0063 if bank>0 else .0068
            width=Smooth(xmin-.002,xmin+.006,x)*(1-Smooth(xmax-.006,xmax+.002,x))
            upperRoll=.00139 + .00072*np.exp(-((abs(x)-.0087)/.0047)**2) + .00029*np.exp(-(x/.006)**2)
            fullness=upperRoll if bank>0 else .00213
            seamDepth=Surface(x,contact+.00365)-.00030
            skinDepth=Surface(x,profile+bank*margin)
            column=[]
            for v in (0,.07,.15,.24,.35,.46,.59,.72,.86,1.,1.20,1.43,1.64,1.8):
                z=contact+span*min(v,1.)+bank*margin*max(v-1.,0)/.8
                support=Smooth(0.,1.8,v)
                base=(1-support)*seamDepth+support*skinDepth
                crest=np.sin(np.pi*min(v,1.))**1.40
                peak=fullness*crest*width
                depth=base-peak
                rim=np.exp(-((v-.95)/.13)**2)*width*(.0005 if bank>0 else .00026)
                depth-=rim
                # The outer skin lies against the original perioral surface.
                exterior=Smooth(1.1,1.8,v)
                depth=depth*(1-exterior)+(Surface(x,z)+.00005)*exterior
                tip=1-width
                depth=depth*(1-tip)+(Surface(x,z)-.00017)*tip
                column.append(len(vertices))
                vertices.append((x,depth,z))
            grid.append(column)
        outlines.append(grid[0][:-1]+[column[-1] for column in grid]+grid[-1][-2::-1])
        for a,b in zip(grid,grid[1:]):
            for j in range(len(a)-1):
                t1,t2=(a[j],b[j],b[j+1]),(a[j],b[j+1],a[j+1])
                triangles.extend((t1,t2) if bank>0 else (t1[::-1],t2[::-1]))
    v=np.array(vertices)
    idx=np.array(triangles,dtype="i4")
    a,b,c=v[idx].transpose(1,0,2)
    cross=np.cross(b-a,c-a)
    n=np.zeros_like(v)
    for column in idx.T:
        np.add.at(n,column,cross)
    ln=np.linalg.norm(n,axis=1,keepdims=True)
    n/=np.maximum(ln,1e-10)
    n[ln[:,0]<1e-10]=[0,-1,0]
    boundary=list(dict.fromkeys(outlines[0]+outlines[1][::-1]))
    for i in boundary:
        x,_,z=v[i]
        n[i]=InterpolatedNormal(tree,tris[face],points,normals,x,z)
    allPoints=np.vstack((points,v))
    add,addNormals,bridge=JoinSurface(allPoints,np.vstack((normals,n)),outer,
        [i+len(points) for i in boundary],tris[face],tree)
    v=np.vstack((v,add))
    n=np.vstack((n,addNormals))
    allTriangles=np.vstack((tris[kept],idx+len(points),np.asarray(bridge)))
    bone=ProjectedWeights(tree,tris[face],points,weights,v)
    return (np.vstack((points,v)),np.vstack((normals,n)),allTriangles,
            np.concatenate((uv[kept],np.zeros((len(idx)+len(bridge),3,2)))),np.vstack((weights,bone)),
            np.r_[regions,np.full(len(v),LIP,dtype="u1")])
