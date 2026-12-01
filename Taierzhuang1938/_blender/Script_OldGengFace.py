"""Register Old Geng's continuous orbital, nasal and lip surfaces to the V3 portrait."""

import json
from pathlib import Path

import numpy as np
from mathutils import Vector

from Script_PrepareDonggua import Smooth

GUIDE = json.loads((Path(__file__).resolve().parents[1]/'_import/Data_OldGengFace.json').read_text(encoding='utf8'))
FRAME = GUIDE['frame']
SCALE = FRAME['width']/FRAME['orthoWidth']
SIZE = 4096
TILE_X = GUIDE['sourceWidth']+14


def FacePixels(points):
    return points[:,0]*SCALE+FRAME['centerX'], (FRAME['heightM']-points[:,2])*SCALE+FRAME['centerY']


def SculptFaceDetails(points, face):
    px,py = FacePixels(points)
    front = (1-Smooth(-.083,-.057,points[:,1]))*face
    shaped = points.copy()
    # Keep the complete native vestibule topology. Move each oval in its
    # own tangent plane with a smooth taper across the alar margin.
    side = np.where(px<640,-1.,1.)
    centerX = np.where(px<640,608.,673.)
    centerY = np.where(px<640,442.,442.)
    dx,dy = px-centerX,py-centerY
    support = 1-Smooth(.74,1.65,np.hypot(dx/22.,dy/14.))
    recess,_ = NasalDepth(points)
    shaped[:,0] += front*support*(side*.00034+dx*.000013)
    shaped[:,2] += front*support*(.00120+dy*.000017)
    shaped[:,1] += front*.00112*recess
    return shaped,front*support*.68


def MatchSculptNormals(mesh, points, blend):
    data = mesh.data
    data.calc_loop_triangles()
    triangles = np.array([t.vertices[:] for t in data.loop_triangles],dtype=np.int32)
    _, welded = np.unique(np.rint(points*100000).astype(np.int32),axis=0,return_inverse=True)
    cross = np.cross(points[triangles[:,1]]-points[triangles[:,0]],points[triangles[:,2]]-points[triangles[:,0]])
    average = np.zeros((int(welded.max())+1,3),np.float32)
    np.add.at(average,welded[triangles].ravel(),np.repeat(cross,3,axis=0))
    average /= np.maximum(np.linalg.norm(average,axis=1,keepdims=True),1e-8)
    normals = [corner.vector.copy() for corner in data.corner_normals]
    for loop in data.loops:
        index = loop.vertex_index
        if blend[index]>.001:
            normals[loop.index] = normals[loop.index].lerp(Vector(average[welded[index]]),float(blend[index])).normalized()
    data.normals_split_custom_set(normals)
    data.update()


def NasalDepth(points):
    px,py = FacePixels(points)
    side = np.where(px<640,-1.,1.)
    cx = np.where(px<640,607.,673.)
    cy = np.where(px<640,440.,439.)
    dx,dy = px-cx,py-cy
    angle = side*.45
    radius = np.hypot((np.cos(angle)*dx-np.sin(angle)*dy)/17.0,
                      (np.sin(angle)*dx+np.cos(angle)*dy)/10.7)
    wall = -.1220+.00065*dy+side*.00036*dx
    depth = Smooth(.0012,.0085,points[:,1]-wall)
    return depth*(1-Smooth(.89,1.35,radius)),radius


def RegisterFaceCharts(mesh, points, triangles, face):
    layer = mesh.data.uv_layers.active.uv
    for loop in mesh.data.loops:
        uv = layer[loop.index].vector.copy()
        uv.x *= GUIDE['sourceWidth']/SIZE
        layer[loop.index].vector = uv
    loops = np.array([t.loops[:] for t in mesh.data.loop_triangles],dtype=np.int32)
    oldUv = np.array([[tuple(layer[i].vector) for i in indices] for indices in loops],dtype=np.float32)
    px,py = FacePixels(points)
    areas = np.full(len(triangles),-1,dtype=np.int8)
    for feature,chart in enumerate(GUIDE['features'][:3]):
        x0,y0,x1,y1 = chart['box']
        chosen = ((px>x0)&(px<x1)&(py>y0)&(py<y1)&(points[:,1]<-.053)&face)[triangles].all(axis=1)
        ids = np.flatnonzero(chosen & (areas<0))
        for i in ids:
            for v,loop in zip(triangles[i],loops[i]):
                u = TILE_X+(py[v]-y0)*chart['scale']
                t = chart['tileY']+(px[v]-x0)*chart['scale']
                layer[loop].vector = (u/SIZE,1-t/SIZE)
        areas[ids] = feature
    counts = [int(np.count_nonzero(areas==i)) for i in range(3)]
    if min(counts)<140:
        raise RuntimeError(f'Incomplete Old Geng portrait charts: {counts}')
    newUv = np.array([[tuple(layer[i].vector) for i in indices] for indices in loops],dtype=np.float32)
    print('Old Geng V3 registered surface triangles:', counts)
    return newUv,oldUv,areas
