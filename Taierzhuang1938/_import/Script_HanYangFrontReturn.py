"""Round the exposed lower return on the front fitting of the game model."""
import numpy as np
from Script_HanYangFitCleanup import ApplyFit
from Script_HanYangWearAndEdges import PartStreams, Smoothstep

PART="FrontSideBoss_LowRoundedExterior"
CUTS=(.124,.223,.777,.876)


def AddReturnCuts(streams, indices):
    """Split the long faces and interpolate their original UV charts."""
    positions=streams["POSITION"]
    low,high=positions[:,2].min(),positions[:,2].max()
    arrays={name:list(array.astype(np.float64)) for name,array in streams.items()}
    polygons=indices.reshape(-1,3).tolist()
    for level in CUTS:
        plane=float(low)+(float(high)-float(low))*level
        cache={}
        divided=[]
        def Crossing(first,second):
            key=tuple(sorted((first,second)))
            if key in cache:
                return cache[key]
            if arrays["POSITION"][first][2]>arrays["POSITION"][second][2]:
                first,second=second,first
            lo=arrays["POSITION"][first][2]
            hi=arrays["POSITION"][second][2]
            t=(plane-lo)/(hi-lo)
            if t<1.e-8:return first
            if t>1.-1.e-8:return second
            new=len(arrays["POSITION"])
            for name,array in arrays.items():
                value=(1.-t)*array[first]+t*array[second]
                array.append(value)
            arrays["POSITION"][new][2]=plane
            n=arrays["NORMAL"][new]
            n/=np.linalg.norm(n)
            tangent=arrays["TANGENT"][new]
            axis=tangent[:3]
            axis-=n*np.dot(n,axis)
            axis/=np.linalg.norm(axis)
            tangent[3]=1. if tangent[3]>=0 else -1.
            cache[key]=new
            return new

        for polygon in polygons:
            sides=[arrays["POSITION"][i][2]-plane for i in polygon]
            if min(sides)>=0. or max(sides)<=0.:
                divided.append(polygon)
                continue
            below,above=[],[]
            for i,a in enumerate(polygon):
                b=polygon[(i+1)%len(polygon)]
                c,d=sides[i],sides[(i+1)%len(polygon)]
                if c<=0.:below.append(a)
                if c>=0.:above.append(a)
                if c*d<0.:
                    j=Crossing(a,b)
                    below.append(j)
                    above.append(j)
            for ring in (below,above):
                cleaned=[]
                for index in ring:
                    if not cleaned or index!=cleaned[-1]:
                        cleaned.append(index)
                if cleaned and cleaned[0]==cleaned[-1]:cleaned.pop()
                if len(cleaned)>=3:divided.append(cleaned)
        polygons=divided

    triangles=[]
    points=np.asarray(arrays["POSITION"],np.float32)
    for face in polygons:
        for j in range(1,len(face)-1):
            tri=(face[0],face[j],face[j+1])
            a,b,c=points[list(tri)]
            if np.linalg.norm(np.cross(b-a,c-a))>1.e-13:
                triangles.append(tri)
    return {key:np.asarray(arrays[key],dtype=value.dtype) for key,value in streams.items()},np.asarray(triangles,dtype=indices.dtype).ravel()


def ReturnAssetCoordinates(vectors):
    """Map the rotated lower-return mesh into the shared asset axes."""
    return vectors[:,[1,0,2]]*np.array([1.,-1.,1.],dtype=vectors.dtype)


def RoundLowerReturn(streams):
    points=streams["POSITION"].astype(np.float64)
    reference=ReturnAssetCoordinates(points)
    low,high=reference.min(axis=0),reference.max(axis=0)
    extent=high-low
    def Profile(verts):
        p=ReturnAssetCoordinates(verts)
        x,y,z=((p-low)/extent).T
        tip=1.-Smoothstep(.067,.504,y)
        edge=Smoothstep(.43,.989,np.abs(2.*z-1.))
        curve=tip*edge
        p[:,1]+=extent[1]*(.015*tip+.202*curve)
        p[:,2]-=extent[2]*.094*curve*np.sign(z-.5)
        return p[:,[1,0,2]]*np.array([-1.,1.,1.])
    updated,c=ApplyFit(streams,Profile)
    fixed=((reference[:,1]-low[1])/extent[1])>=.5041
    assert np.array_equal(updated["POSITION"][fixed],streams["POSITION"][fixed])
    assert np.array_equal(updated["NORMAL"][fixed],streams["NORMAL"][fixed])
    return updated,int(c.sum())


def WritePart(doc,blocks,node,streams,indices):
    primitive,=doc["meshes"][node["mesh"]]["primitives"]
    attributes={**primitive["attributes"],"indices":primitive["indices"]}
    edited=set()
    for name,index in attributes.items():
        data=indices if name=="indices" else streams[name]
        item=doc["accessors"][index]
        view=item["bufferView"]
        assert not item.get("byteOffset") and not doc["bufferViews"][view].get("byteStride")
        assert sum(a["bufferView"]==view for a in doc["accessors"])==1
        edited.add(view)
        item["count"]=len(data)
        blocks[view]=data.tobytes()
        for key,measure in (("min",np.min),("max",np.max)):
            if key in item:item[key]=np.atleast_1d(measure(data,axis=0)).tolist()
    return edited


def FinishFrontReturn(doc, blocks):
    node=next(n for n in doc["nodes"] if n["name"]==PART)
    assert np.allclose(node["rotation"],[0.,0.,-np.sqrt(.5),np.sqrt(.5)],atol=1.e-12)
    assert not {"matrix","scale"}.intersection(node)
    _,_,streams,indices=next(PartStreams(doc,blocks,[node]))
    sectioned,faces=AddReturnCuts(streams,indices)
    fitted,moved=RoundLowerReturn(sectioned)
    tris=faces.reshape(-1,3)

    def FaceNormals(points):
        corners=points.astype(np.float64)[tris]
        return np.cross(corners[:,1]-corners[:,0],corners[:,2]-corners[:,0])

    before,after=(FaceNormals(s["POSITION"]) for s in (sectioned,fitted))
    visible=np.linalg.norm(before,axis=1)>1.e-12
    assert (np.einsum("ij,ij->i",before[visible],after[visible])>0).all(),PART
    buffers=WritePart(doc,blocks,node,fitted,faces)
    return {"part":PART,"before":indices.size//3,"after":faces.size//3,"movedVertices":moved},buffers
