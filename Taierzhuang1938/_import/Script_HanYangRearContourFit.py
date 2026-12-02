"""Fit the visible contours of the game prop's rear cover to the review image."""

from collections import defaultdict
from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.optimize import LinearConstraint, minimize

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit, TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261202R81'
VERSION = '173R-20261202R82'

# Screen measurements guide these offsets on the original game mesh.
PAD_HEIGHT = PchipInterpolator(
    [-.074,-.0674,-.0625,-.0578,-.0530,-.0479,-.0434,-.0408,-.0384,-.0361,-.035],
    [0.,.00034,-.00058,-.00141,-.00084,-.00068,-.00087,-.00175,-.00111,-.00067,0.],
)
PAD_WIDTH = PchipInterpolator(
    [-.074,-.060,-.053,-.047,-.041,-.035],
    [.0112,.0112,.0077,.0066,.0041,.0035],
)


def PadOffset(x, z):
    depth = np.clip(z,PAD_HEIGHT.x[0],PAD_HEIGHT.x[-1])
    width = PAD_WIDTH(depth)
    return PAD_HEIGHT(depth)*Smoothstep(0.,.0012,x)*(1.-Smoothstep(.72*width,width,x))


def Control(points, centre, extent):
    radius = np.sum(((points-centre)/extent)**2,axis=1)
    return 1.-Smoothstep(0.,1.,radius)


# Matching vertical profiles move the inner and outer walls together where
# the visible edge rises out of the return.
CURVE_HEIGHTS = [.030,.0338,.0379,.0417,.0466,.0509,.0536,.057]
CURVE_Y = PchipInterpolator(CURVE_HEIGHTS,
    [0.,.00016,.00115,.00018,-.00094,-.00041,0.,0.])
CURVE_Z = PchipInterpolator(CURVE_HEIGHTS,
    [0.,.00029,.00121,.00024,-.00104,-.00045,0.,0.])


def FitCover(points):
    x,y,z = points.T
    side = Smoothstep(.0056,.0092,x)
    bend = side*Smoothstep(-.096,-.0855,z)*(1.-Smoothstep(-.0754,-.0709,z))
    height = np.clip(y,CURVE_HEIGHTS[0],CURVE_HEIGHTS[-1])
    return np.column_stack((x,y+PadOffset(x,z)+bend*CURVE_Y(height),
        z+bend*CURVE_Z(height)))


def FitStock(points):
    x,y,z = points.T
    top = Smoothstep(.025,.0314,y)
    relief = .00023*Control(points[:,[0,2]],[.00161,-.04277],[.00117,.00188])
    inset = .00106*Control(points[:,[0,2]],[.0118,-.0749],[.00315,.0049])
    taper = .00122*Smoothstep(.0009,.00155,x)*(1.-Smoothstep(.00245,.0040,x))
    taper *= Smoothstep(-.0418,-.0395,z)
    return np.column_stack((x,y+(PadOffset(x,z)-relief+inset+taper)*top,z))


def FaceNormals(points, triangles):
    a,b,c = points[triangles].astype(np.float64).transpose(1,0,2)
    return np.cross(b-a,c-a)


def InterpolatedVertex(arrays, first, second, weight, point):
    index = len(arrays['POSITION'])
    for values in arrays.values():
        values.append((1.-weight)*values[first]+weight*values[second])
    arrays['POSITION'][index] = point
    normal = arrays['NORMAL'][index]
    normal /= np.linalg.norm(normal)
    tangent = arrays['TANGENT'][index]
    tangent[:3] -= normal*np.dot(normal,tangent[:3])
    tangent[:3] /= np.linalg.norm(tangent[:3])
    tangent[3] = 1. if tangent[3]>=0. else -1.
    return index


def RefineCover(streams, indices, budget):
    """Split a shared edge on both faces whenever the fitted profile bends."""
    points = streams['POSITION'].astype(np.float64)
    triangles = indices.reshape(-1,3)
    leaders,joined = WeldPoints(points)
    edges = defaultdict(list)
    for face, triangle in enumerate(triangles):
        for side,first in enumerate(triangle):
            second = triangle[(side+1)%3]
            key = tuple(sorted((joined[first],joined[second])))
            if key[0] != key[1]:
                edges[key].append((face,side))

    candidates = [key for key,faces in edges.items() if len(faces)==2]
    a,b = points[leaders[np.asarray(candidates)]].transpose(1,0,2)
    offsets = np.array((.28,.43,.57,.72))
    samples = a[:,None,:]+(b-a)[:,None,:]*offsets[None,:,None]
    straight = FitCover(a)[:,None,:]*(1.-offsets[None,:,None])+FitCover(b)[:,None,:]*offsets[None,:,None]
    bent = FitCover(samples.reshape(-1,3)).reshape(samples.shape)
    error = np.linalg.norm(bent-straight,axis=2)
    strongest = np.argmax(error,axis=1)
    rank = np.argsort(-error.max(axis=1),kind='stable')
    selected = {}
    for row in rank:
        which = strongest[row]
        if error[row,which]<.00011 or len(selected)+2>budget:
            break
        key = candidates[row]
        adjacent = edges[key]
        if any(face in selected for face,_ in adjacent):
            continue
        position,weight = samples[row,which],offsets[which]
        for face,side in adjacent:
            selected[face] = (side,position,weight,key[0])

    arrays = {name:list(array.astype(np.float64)) for name,array in streams.items()}
    result = []
    for face,tri in enumerate(triangles):
        if face not in selected:
            result.append(tri.tolist())
            continue
        side,point,weight,leader = selected[face]
        first,second,opposite = (tri[(side+i)%3] for i in range(3))
        t = weight if joined[first]==leader else 1.-weight
        vertex = InterpolatedVertex(arrays,first,second,t,point)
        result.extend(((first,vertex,opposite),(vertex,second,opposite)))
    return ({key:np.asarray(arrays[key],dtype=array.dtype) for key,array in streams.items()},
            np.asarray(result,dtype=indices.dtype).ravel())


def WeldPoints(points):
    return np.unique(np.rint(points*1.e7).astype(np.int64),axis=0,
        return_index=True,return_inverse=True)[1:]


def FitAxis(points, fitted, targets, triangles, axis, leaders, joined):
    """Fit one coordinate with a linear bound on each face's signed area."""
    delta = (targets[leaders,axis]-fitted[leaders,axis])*1000.
    active = np.flatnonzero(np.abs(delta)>1.e-5)
    variable = np.full(len(leaders),-1,dtype=np.int32)
    variable[active] = np.arange(len(active))
    columns = variable[joined[triangles]]
    old = FaceNormals(points,triangles)
    oldArea = np.linalg.norm(old,axis=1)
    local = (oldArea>1.e-12)&(columns>=0).any(1)
    unit = np.eye(3)[axis]
    a,b,c = fitted[triangles[local]].transpose(1,0,2)
    u,v = b-a,c-a
    gradients = np.stack((np.cross(unit,u-v),np.cross(unit,v),np.cross(u,unit)),axis=1)
    normal = old[local]/oldArea[local,None]
    along = points[triangles[local,1]]-points[triangles[local,0]]
    along /= np.linalg.norm(along,axis=1,keepdims=True)
    across = np.cross(normal,along)
    tilt = .52 if axis!=1 else .67
    directions = np.stack((normal, tilt*normal+along, tilt*normal-along,
                           tilt*normal+across, tilt*normal-across))
    coefficients = np.einsum('fvc,pfc->pfv',gradients,directions)/(1000.*oldArea[None,local,None])
    base = np.einsum('fc,pfc->pf',np.cross(u,v),directions)/oldArea[None,local]
    rows,corner = np.where(columns[local]>=0)
    system = np.zeros((directions.shape[0],len(a),len(active)))
    for plane,matrix in enumerate(system):
        np.add.at(matrix,(rows,columns[local][rows,corner]),coefficients[plane,rows,corner])
    system = system.reshape(-1,len(active))
    target = delta[active]
    margin = np.zeros_like(base)
    margin[0] = .22
    wanted = (margin-base).ravel()
    if np.all(system@target>=wanted):
        fitted[:,axis] += delta[joined]*.001
        return

    links = variable[joined[triangles[:,[0,1,1,2,2,0]]]].reshape(-1,2)
    links = np.unique(np.sort(links[(links>=0).all(1)],axis=1),axis=0)
    head,tail = links.T
    def Objective(offsets):
        residual = offsets-target
        contrast = residual[head]-residual[tail]
        gradient = residual.copy()
        np.add.at(gradient,head,.38*contrast)
        np.add.at(gradient,tail,-.38*contrast)
        return .5*(residual@residual+.38*(contrast@contrast)),gradient

    scale = np.maximum(np.linalg.norm(system,axis=1),1e-7)
    result = minimize(Objective,np.zeros(len(active)),jac=True,method='SLSQP',
        constraints=[LinearConstraint(system/scale[:,None],wanted/scale,np.inf)],
        bounds=[(-2.8,2.8)]*len(active),options={'maxiter':100,'ftol':1.e-11})
    assert result.success and np.all(system@result.x>=wanted-1.e-6),result.message
    settled = np.zeros(len(leaders))
    settled[active] = result.x
    fitted[:,axis] += settled[joined]*.001


def FitSurfaceFrames(streams, indices, shape, axes):
    points = streams['POSITION'].astype(np.float64)
    triangles = indices.reshape(-1,3)
    leaders,joined = WeldPoints(points)
    fitted = points.copy()
    target = shape(points)
    for axis in axes:
        FitAxis(points,fitted,target,triangles,axis,leaders,joined)

    # Preserve the smooth fitted frame on the sparsely faceted surface.
    # The constrained vertex solution keeps the actual triangle orientation.
    before,after = (FaceNormals(p,triangles) for p in (points,fitted))
    area = np.linalg.norm(before,axis=1)
    visible = area>1.e-12
    assert np.all((before[visible]*after[visible]).sum(1)>.07*area[visible]**2)
    assert np.all(np.linalg.norm(after[visible],axis=1)>1.e-12)
    smoothFrames,_ = ApplyFit(streams,shape)
    smoothFrames['POSITION'] = fitted.astype('f4')
    return smoothFrames,int((np.linalg.norm(fitted-points,axis=1)>1.e-8).sum())


def Main(source, output):
    assert source.resolve()!=output.resolve()
    baseline = sha256((source/MODEL).read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert report['gameSha256']==baseline and report['exteriorFinish']['version']==BASE
    doc,blocks = ReadAsset(source/MODEL)
    nodes = [node for node in doc['nodes'] if node.get('name') in {TAIL,STOCK}]
    parts = {node['name']:(node,streams,indices)
             for node,_,streams,indices in PartStreams(doc,blocks,nodes)}
    cover,streams,indices = parts[TAIL]
    sectioned,edges = RefineCover(streams,indices,min(88,report['exteriorFinish']['triangleLimit']-report['triangles']))
    fitted,changed = FitSurfaceFrames(sectioned,edges,FitCover,(2,1))
    WritePart(doc,blocks,cover,fitted,edges)
    stock,streams,faces = parts[STOCK]
    settled,stockChanged = FitSurfaceFrames(streams,faces,FitStock,(1,))
    StoreStreams(doc,blocks,stock,settled,faces,streams)

    added = (len(edges)-len(indices))//3
    for part in report['parts']:
        if part['part']==TAIL:
            part['gameTriangles'] += added
    report['triangles'] += added
    doc['asset']['extras']['gameTriangles'] = report['triangles']
    description = 'R82 refined cheek bend and seated visible lower contour'
    report['exteriorFinish'].update(version=VERSION,rearContourFit={
        'baseSha256':baseline,'addedCoverTriangles':added,
        'coverVerticesMoved':changed,'stockVerticesMoved':stockChanged,
    })
    report['materialMatch']['version']=VERSION
    report['rebake']=description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    target = output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256'] = sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION,report['triangles'],report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
