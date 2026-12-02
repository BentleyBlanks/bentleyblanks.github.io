"""Refine the visible seating of the HanYang game prop's rear cover."""

from hashlib import sha256
import json
from pathlib import Path
import sys

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter1d

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit, TAIL
from Script_HanYangRearExteriorPhoto import STOCK
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import MODEL, REPORT, PartStreams, ReadAsset, Smoothstep


BASE = '173R-20261202R80'
VERSION = '173R-20261202R81'
# This samples the finished game asset to seat its decorative rear cover in
# the local wooden surface. The outer rim rolls into the stock at the end.
RETURN_STATIONS = (-.0612, -.0519, -.0438)


def SurfaceHeights(streams, indices, depth, lateral):
    vertices = streams['POSITION'].astype(np.float64)
    triangles = vertices[indices.reshape(-1,3)]
    crosses = ((triangles[:,:,2].min(axis=1)<depth)
               & (triangles[:,:,2].max(axis=1)>depth))
    a,b,c = triangles[crosses].transpose(1,0,2)
    u,v = b-a,c-a
    cross = u[:,0]*v[:,2]-u[:,2]*v[:,0]
    valid = np.abs(cross)>1.e-14
    a,u,v,cross = a[valid],u[valid],v[valid],cross[valid]
    dX = lateral[:,None]-a[:,0]
    dZ = depth-a[:,2]
    s = (dX*v[:,2]-dZ*v[:,0])/cross
    t = (u[:,0]*dZ-u[:,2]*dX)/cross
    inside = (s>=-1.e-6)&(t>=-1.e-6)&(s+t<=1.+1.e-6)
    y = a[:,1]+u[:,1]*s+v[:,1]*t
    return np.max(np.where(inside,y,-np.inf),axis=1)


def SeatingProfile(cover, stock, station, placed, width, reveal, edge, shoulder):
    xs = np.linspace(-width,width,49)
    # Sample just inside the station to avoid counting coplanar end polygons.
    z = station-.000015
    metal = SurfaceHeights(*cover,z,xs)
    wood = SurfaceHeights(*stock,placed,xs)
    assert np.isfinite(wood).all() and np.isfinite(metal).sum()>35
    usable = np.flatnonzero(np.isfinite(metal))
    metal = np.interp(xs,xs[usable],metal[usable])
    target = wood+reveal-edge*Smoothstep(width*shoulder,width*.96,np.abs(xs))
    return PchipInterpolator(xs,gaussian_filter1d(target-metal,.68,mode='nearest'))


def Evaluate(profile, x):
    return profile(np.clip(x,profile.x[0],profile.x[-1]))


def LowerShoulder(x, z):
    right = Smoothstep(.0010,.0035,x)*(1.-Smoothstep(.0041,.0062,x))
    return .00124*right*Smoothstep(-.058,-.051,z)*(1.-Smoothstep(-.039,-.036,z))


def CoverFit(cover, stock):
    entry,middle,end = RETURN_STATIONS
    pad = SeatingProfile(cover,stock,middle,-.0478,.00510,.00095,.00140,.62)
    tip = SeatingProfile(cover,stock,end,-.0361,.00308,-.00023,.00152,.09)

    def Shape(points):
        x,y,z = points.T
        side = Smoothstep(.005,.0108,x)
        foot = Smoothstep(-.085,-.079,z)*(1.-Smoothstep(-.077,-.074,z))*side
        foot *= (1.-Smoothstep(.0392,.0432,y))
        bend = Smoothstep(-.091,-.085,z)*(1.-Smoothstep(-.080,-.075,z))*side
        bend *= Smoothstep(.0392,.0440,y)*(1.-Smoothstep(.0475,.0518,y))
        crown = Smoothstep(-.112,-.105,z)*(1.-Smoothstep(-.089,-.083,z))*side
        crown *= Smoothstep(.0445,.0525,y)
        fromEntry = Smoothstep(entry,middle,z)
        toEnd = Smoothstep(middle,end,z)
        seated = (fromEntry*(1.-toEnd)*Evaluate(pad,x)+toEnd*Evaluate(tip,x))
        extension = .00410*fromEntry+.00360*toEnd
        slope = LowerShoulder(x,z+extension)
        return np.column_stack((x,
            y+seated+.00105*foot-.00123*bend+.00069*crown-slope,
            z+extension+.00069*foot-.00114*bend))
    return Shape


def FitStock(points):
    x,y,z = points.T
    run = Smoothstep(-.115,-.106,z)*(1.-Smoothstep(-.093,-.084,z))
    edge = Smoothstep(.0111,.0151,x)
    top = Smoothstep(.0357,.0431,y)
    # Local relief of the stock ledge exposes the lower edge of the dark face.
    ledge = .00192*run*edge*top
    toe = (1.-Smoothstep(.0023,.0046,abs(x)))*Smoothstep(-.0561,-.05466,z)
    toe *= (1.-Smoothstep(-.0519,-.0493,z))*Smoothstep(.0288,.0338,y)
    return np.column_stack((x,y-ledge-.00216*toe-LowerShoulder(x,z)*Smoothstep(.026,.0331,y),z))


def Main(source, output):
    assert source.resolve()!=output.resolve()
    baseline = sha256((source/MODEL).read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert report['gameSha256']==baseline and report['exteriorFinish']['version']==BASE
    doc,blocks = ReadAsset(source/MODEL)
    nodes = [node for node in doc['nodes'] if node.get('name') in {TAIL,STOCK}]
    parts = {node['name']:(node,streams,indices) for node,_,streams,indices
             in PartStreams(doc,blocks,nodes)}
    stats = {}
    for name,shape in [(TAIL,CoverFit(parts[TAIL][1:],parts[STOCK][1:])),(STOCK,FitStock)]:
        node,streams,indices = parts[name]
        fitted,moved = ApplyFit(streams,shape)
        StoreStreams(doc,blocks,node,fitted,indices,streams)
        stats[name] = {'movedVertices':int(moved.sum())}
    description = 'R81 seated rear cover and rounded lower return'
    report['exteriorFinish'].update(version=VERSION,rearCoverSeating={
        'baseSha256':baseline,'parts':stats,
    })
    report['materialMatch']['version']=VERSION
    report['rebake']=description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    target = output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256'] = sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION,report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
