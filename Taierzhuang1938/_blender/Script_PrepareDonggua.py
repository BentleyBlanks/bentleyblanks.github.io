
"""Prepare Donggua's battle-worn mesh in Blender's metre-scale bind space."""

from collections import Counter
import json
from pathlib import Path
from random import Random
from math import cos, sin, tau
import subprocess
import sys

import bpy
import numpy as np
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree


def Smooth(low, high, value):
    fraction = np.clip((value - low) / (high - low), 0, 1)
    return fraction * fraction * (3 - 2 * fraction)


def Positions(mesh):
    return np.array([tuple(mesh.matrix_world @ v.co) for v in mesh.data.vertices], dtype=np.float32)


def Components(points, triangles):
    # Import splits corners at UV/normal seams. Work on welded positions so the
    # material classification and the skin both agree on those seams.
    _, inverse = np.unique(np.rint(points * 100000).astype(np.int32), axis=0, return_inverse=True)
    parent = np.arange(inverse.max() + 1, dtype=np.int32)
    def Root(index):
        while parent[index] != index:
            parent[index] = parent[parent[index]]
            index = parent[index]
        return index

    pairs = np.concatenate((triangles[:, :2], triangles[:, 1:]))
    for a, b in inverse[pairs]:
        a, b = Root(a), Root(b)
        if a != b:
            parent[b] = a
    labels = np.array([Root(i) for i in range(len(parent))])[inverse]
    return inverse, labels


CLOTH, FACE, CAP, HAND_L, HAND_R, FOOT_L, FOOT_R = range(7)


def Regions(points, labels):
    result = np.zeros(len(points), dtype=np.uint8)
    for label in np.unique(labels):
        mask = labels == label
        part = points[mask]
        lo, hi = part.min(axis=0), part.max(axis=0)
        if lo[2] >= 1.64:
            region = CAP if len(part) > 50 or lo[2] > 1.705 else FACE
        elif lo[2] >= 1.40 and max(abs(lo[0]), abs(hi[0])) < .13:
            region = FACE
        elif lo[0] > .60 and lo[2] > 1.33 and hi[2] < 1.45:
            region = HAND_L
        elif hi[0] < -.60 and lo[2] > 1.33 and hi[2] < 1.45:
            region = HAND_R
        elif hi[2] < .23 and lo[0] > .08:
            region = FOOT_L
        elif hi[2] < .23 and hi[0] < -.08:
            region = FOOT_R
        else:
            region = CLOTH
        result[mask] = region
    return result


def Geometry(mesh):
    data = mesh.data
    data.calc_loop_triangles()
    tri = np.array([t.vertices[:] for t in data.loop_triangles], dtype=np.int32)
    points = Positions(mesh)
    welded, labels = Components(points, tri)
    return points, tri, welded, Regions(points, labels)


def ImportMesh(file):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(file))
    objects = set(bpy.data.objects) - before
    mesh = max((ob for ob in objects if ob.type == 'MESH'), key=lambda ob: len(ob.data.vertices))
    return mesh, objects



FACE_GUIDE = json.loads((Path(__file__).resolve().parents[1]/'_import/Data_DongguaFace.json').read_text(encoding='utf8'))
FACE_FRAME = FACE_GUIDE['frame']
FACE_SCALE = FACE_FRAME['width']/FACE_FRAME['orthoWidth']


def FacePixels(points):
    return (points[:,0]*FACE_SCALE + FACE_FRAME['centerX'],
            (FACE_FRAME['heightM']-points[:,2])*FACE_SCALE + FACE_FRAME['centerY'])


def NoseOpening(points):
    x,y,z=points.T
    section=np.full(len(x), 10., dtype=np.float32)
    for cx,cz,rx,rz,angle in FACE_GUIDE['nostrils']:
        a,b=x-cx,z-cz
        r=np.hypot((cos(angle)*a+sin(angle)*b)/rx,(-sin(angle)*a+cos(angle)*b)/rz)
        section=np.minimum(section,r)
    return section,1-Smooth(-.087,-.071,y)


def SculptFace(mesh, points, region):
    x,y,z=points.T
    mask=region==FACE
    front=1-Smooth(-.075,-.034,y)
    jaw=np.exp(-((np.abs(x)-.055)/.034)**2)
    shaped=points.copy()
    shaped[:,0]=x*(1-mask*.046*np.exp(-((z-1.585)/.042)**2)*jaw*(1-Smooth(.01,.055,y)))
    bridge=.00191*np.exp(-(x/.014)**2-((z-1.653)/.033)**2)
    brow=.0012*np.exp(-((np.abs(x)-.032)/.022)**2-((z-1.704)/.008)**2)
    shaped[:,1] -= mask*front*(bridge+brow)

    # Build the closed lip volumes around the traced contact line. The outer
    # tissue stays attached to the face and the seam falls into the oral side.
    px,py=FacePixels(points)
    lips=FACE_GUIDE['lips']
    upper,closed,lower=(np.interp(px,lips['x'],lips[key]) for key in ('upper','closure','lower'))
    extent=Smooth(591,608,px)*(1-Smooth(675,691,px))*front*mask
    upperVolume=np.exp(-((py-(upper+closed)*.5)/5.2)**2)*Smooth(-.5,2.8,closed-py)
    lowerVolume=np.exp(-((py-(lower+closed)*.5)/5.0)**2)*Smooth(-.5,2.8,py-closed)
    fold=np.exp(-((py-closed)/2.18)**2)
    shaped[:,1] += extent*(.00069*fold+.00080*upperVolume-.00036*lowerVolume)

    radius,nasal=NoseOpening(points)
    hollow=np.exp(-radius**2*1.04)
    rim=np.exp(-((radius-1.07)/.34)**2)
    shaped[:,1] += mask*nasal*(.00475*hollow-.00013*rim)
    shaped[:,2] += mask*nasal*(.00061*hollow-.00018*rim)
    for vertex, point in zip(mesh.data.vertices, shaped):
        vertex.co = point
    mesh.data.update()
    SmoothFacialNormals(mesh,points,mask,extent,py,radius,nasal)


def SmoothFacialNormals(mesh,points,face,mouth,py,nose,nasal):
    data=mesh.data
    data.calc_loop_triangles()
    xyz=np.array([tuple(v.co) for v in data.vertices],dtype=np.float32)
    tri=np.array([tuple(t.vertices) for t in data.loop_triangles],dtype=np.int32)
    _,welded=np.unique(np.rint(points*1e5).astype(np.int32),axis=0,return_inverse=True)
    direction=np.cross(xyz[tri[:,1]]-xyz[tri[:,0]],xyz[tri[:,2]]-xyz[tri[:,0]])
    sums=np.zeros((welded.max()+1,3),np.float32)
    np.add.at(sums,welded[tri].ravel(),np.repeat(direction,3,axis=0))
    reference=sums[welded]
    reference/=np.maximum(np.linalg.norm(reference,axis=1)[:,None],1e-8)
    lipVolume=mouth*Smooth(429,437,py)*(1-Smooth(461,469,py))
    # Keep a rounded lower-facing lip with a narrow shadow at the contact seam.
    reference[:,2]=np.maximum(reference[:,2],-.95+.60*lipVolume)
    affected=face*np.maximum(.88*lipVolume,.68*nasal*(1-Smooth(.53,1.73,nose)))
    normals=[value.vector.copy() for value in data.corner_normals]
    for loop in data.loops:
        index=loop.vertex_index
        if affected[index]>.002:
            normals[loop.index]=normals[loop.index].lerp(Vector(reference[index]),affected[index]).normalized()
    data.normals_split_custom_set(normals)
    data.update()


def MakeEyeMesh(target, coordinates, faces, texture, name, skinNormals=None):
    data=bpy.data.meshes.new(name)
    data.from_pydata(coordinates,[],faces)
    data.update()
    material=target.data.materials[0]
    data.materials.append(material)
    uv=data.uv_layers.new(name=target.data.uv_layers.active.name)
    for loop in data.loops:
        uv.uv[loop.index].vector=texture[loop.vertex_index]
    for polygon in data.polygons:
        polygon.use_smooth=True
    if skinNormals:
        blended=[]
        for vertex,(normal,blend) in zip(data.vertices,skinNormals):
            blended.append(vertex.normal.lerp(Vector(normal),blend).normalized())
        data.normals_split_custom_set_from_vertices(blended)
    globe=bpy.data.objects.new(name,data)
    bpy.context.scene.collection.objects.link(globe)
    globe.vertex_groups.new(name='Head').add(list(range(len(coordinates))),1.0,'REPLACE')
    return globe



def CurveAt(x, knots, values):
    # Hermite interpolation keeps the lid edge tangent continuous at the
    # measured landmarks, including the gradual taper into each canthus.
    x=float(np.clip(x,knots[0],knots[-1]))
    index=int(np.clip(np.searchsorted(knots,x)-1,0,len(knots)-2))
    length=knots[index+1]-knots[index]
    t=(x-knots[index])/length
    slope=np.gradient(values,knots)
    a,b=values[index:index+2]
    c,d=slope[index:index+2]*length
    return (2*t**3-3*t*t+1)*a+(t**3-2*t*t+t)*c+(-2*t**3+3*t*t)*b+(t**3-t*t)*d


def EyeRay(x,y,tree,xyz,triangles,triangleUvs,sourceNormals):
    xPos=(x-FACE_FRAME['centerX'])/FACE_SCALE
    zPos=FACE_FRAME['heightM']-(y-FACE_FRAME['centerY'])/FACE_SCALE
    point,_,index,_=tree.ray_cast(Vector((xPos,-1,zPos)),Vector((0,1,0)),2)
    if point is None:
        raise RuntimeError('Eyelid contour missed the face')
    p,q,r=xyz[triangles[index]]
    v,w=q-p,r-p
    a,b,c=float(v@v),float(v@w),float(w@w)
    delta=np.asarray(point)-p
    determinant=a*c-b*b
    if determinant<=1e-16:
        return point.y,triangleUvs[index][0],sourceNormals[triangles[index][0]]
    k=(c*float(delta@v)-b*float(delta@w))/determinant
    m=(a*float(delta@w)-b*float(delta@v))/determinant
    uv=triangleUvs[index]
    normal=sourceNormals[triangles[index]]
    return point.y,uv[0]+k*(uv[1]-uv[0])+m*(uv[2]-uv[0]),normal[0]+k*(normal[1]-normal[0])+m*(normal[2]-normal[0])


def AddEyes(target, points, triangles, regions, scratch):
    # Keep the exposed eye convex throughout. The separate upper/lower skin
    # strips bridge from the sphere to the original face and hide the cut.
    current=Positions(target)
    tree=BVHTree.FromPolygons([Vector(p) for p in current],triangles,all_triangles=True)
    sourceNormals=np.array([tuple(v.normal) for v in target.data.vertices],np.float32)
    data=target.data
    data.calc_loop_triangles()
    layer=data.uv_layers.active.uv
    triangleUvs=np.array([[tuple(layer[i].vector) for i in t.loops] for t in data.loop_triangles],dtype=np.float32)
    px,py=FacePixels(points)
    socket=np.zeros(len(px),np.float32)
    opt=FACE_GUIDE['eyeAtlas']
    atlasCenter=np.array([opt['x'],opt['y']])+opt['size']*.5
    parts=[]
    lidSamples=[]
    cols,rows=48,14

    def Point(x,y,depth):
        return ((x-FACE_FRAME['centerX'])/FACE_SCALE,depth,
                FACE_FRAME['heightM']-(y-FACE_FRAME['centerY'])/FACE_SCALE)

    def GridFaces(cols,rows,flip=False):
        faces=[]
        stride=rows+1
        for col in range(cols):
            for row in range(rows):
                a=col*stride+row
                quad=(a,a+1,a+stride+1,a+stride)
                faces.append(quad[::-1] if flip else quad)
        return faces

    for eye in FACE_GUIDE['eyes']:
        knots,top,bottom=(eye[key] for key in ('x','upper','lower'))
        cx,cy=eye['pupil']
        u,v=np.interp(px,knots,top),np.interp(px,knots,bottom)
        opening=np.minimum(py-u,v-py)
        limit=Smooth(knots[0]-1,knots[0]+4.7,px)*(1-Smooth(knots[-1]-4.7,knots[-1]+1,px))
        rim=.24*np.exp(-((opening+.4)/2.8)**2)
        socket=np.maximum(socket,np.maximum(Smooth(.20,4.3,opening),rim)*limit)
        center=(knots[0]+knots[-1])*.5
        horizontal=(knots[-1]-knots[0])*.5+7.5
        apex=EyeRay(cx,cy,tree,current,triangles,triangleUvs,sourceNormals)[0]-.00055

        def GlobeY(x,y):
            radial=((x-center)/horizontal)**2+((y-cy)/27.5)**2
            ySurface=apex+.0127*(1-np.sqrt(max(.095,1-radial)))
            lens=max(0,1-((x-cx)**2+(y-cy)**2)/(opt['irisRadiusPx']*1.13)**2)
            return ySurface-opt['corneaRiseM']*lens*lens

        xSamples=np.linspace(knots[0],knots[-1],cols+1)
        vertices,uv=[],[]
        for x in xSamples:
            upper=CurveAt(x,knots,top)-1.05
            lower=CurveAt(x,knots,bottom)+1.05
            for y in np.linspace(upper,lower,rows+1):
                vertices.append(Point(x,y,GlobeY(x,y)))
                tex=atlasCenter+opt['texelsPerPixel']*np.array([x-cx,y-cy])
                uv.append((tex[0]/4096,1-tex[1]/4096))
        stride=rows+1
        faces=GridFaces(cols,rows)
        border=([i*stride for i in range(cols+1)]+[cols*stride+i for i in range(1,rows+1)]
                +[i*stride+rows for i in range(cols-1,-1,-1)]+list(range(rows-1,0,-1)))
        back=len(vertices)
        vertices.append(Point(cx,cy,apex+.021))
        uv.append((atlasCenter[0]/4096,1-atlasCenter[1]/4096))
        faces.extend((a,b,back) for a,b in zip(border,border[1:]+border[:1]))
        parts.append(MakeEyeMesh(target,vertices,faces,uv,f'Donggua {eye["label"]} Eye Globe'))

        for upperLid,edge in ((True,top),(False,bottom)):
            vertices,uv=[],[]
            skinNormals=[]
            direction=-1 if upperLid else 1
            uvTop,uvBottom=opt['lidRows'][len(lidSamples)]
            texels=opt['size']-8

            def LidPoint(x,band):
                t=(x-knots[0])/(knots[-1]-knots[0])
                taper=Smooth(.0,.08,t)*(1-Smooth(.92,1.,t))
                edgeY=CurveAt(x,knots,edge)
                width=(7.0 if upperLid else 5.8)*(.38+.62*taper)
                return edgeY+direction*(-.63+band*width),taper

            for x in xSamples:
                u=(x-knots[0])/(knots[-1]-knots[0])
                for band in (0.,.12,.26,.44,.64,.83,1.):
                    y,taper=LidPoint(x,band)
                    faceY,_,normal=EyeRay(x,y,tree,current,triangles,triangleUvs,sourceNormals)
                    bulge=.00039*np.exp(-((band-.20)/.22)**2)
                    marginY=GlobeY(x,y)-(.00032+bulge)*(.45+.55*taper)
                    blend=Smooth(.20,.94,band)
                    depth=marginY+(faceY+.00011-marginY)*blend
                    skinNormals.append((normal,.85*Smooth(.44,.95,band)))
                    vertices.append(Point(x,y,depth))
                    uv.append(((opt['x']+4.5+u*(texels-1))/4096,1-(opt['y']+uvTop+.5+band*(uvBottom-uvTop-1))/4096))

            # Resample the authored skin into its own continuous chart. Each
            # texel queries the real source triangle independently at seams.
            chart=np.empty((uvBottom-uvTop,texels,2),np.float32)
            for i,x in enumerate(np.linspace(knots[0],knots[-1],texels)):
                for j,band in enumerate(np.linspace(0,1,uvBottom-uvTop)):
                    y,_=LidPoint(x,band)
                    _,tex,_=EyeRay(x,y+direction*.37*(1-band),tree,current,triangles,triangleUvs,sourceNormals)
                    chart[j,i]=tex
            lidSamples.append(chart)
            lidSide='Upper' if upperLid else 'Lower'
            parts.append(MakeEyeMesh(target,vertices,GridFaces(cols,6,upperLid),uv,
                                     f'Donggua {eye["label"]} {lidSide} Lid',skinNormals))

    np.savez_compressed(scratch/'EyelidAtlasSamples.npz',*lidSamples)
    depth=socket*(regions==FACE)*(1-Smooth(-.053,-.034,points[:,1]))
    for index in np.flatnonzero(depth>0):
        target.data.vertices[index].co.y+=.0141*depth[index]
    target.data.update()
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    for obj in [target,*parts]:
        obj.select_set(True)
    bpy.context.view_layer.objects.active=target
    bpy.ops.object.join()
    print('Donggua eyes: two closed globes, four sculpted eyelid strips, rigidly bound to Head')


def NearestSkin(point, normal, tree, polygons, coords, weights):
    hit, hitNormal, face, distance = tree.find_nearest(point)
    if hit is None:
        raise RuntimeError(f'Unbound position {tuple(point)}')
    if normal.dot(hitNormal) < .38:
        hits = tree.find_nearest_range(point, distance + .013)
        hit, _, face, distance = min(hits, key=lambda entry:
            entry[3] + .008 * (1 - normal.dot(entry[1])))
    ids = polygons[face]
    a, b, c = coords[ids]
    v0, v1, v2 = b-a, c-a, np.asarray(hit)-a
    d00, d01, d11 = np.dot(v0,v0), np.dot(v0,v1), np.dot(v1,v1)
    divisor = d00*d11-d01*d01
    if divisor < 1e-17:
        return weights[ids[np.argmin(np.linalg.norm(coords[ids]-hit, axis=1))]].copy(), distance
    d20, d21 = np.dot(v2,v0), np.dot(v2,v1)
    beta = (d11*d20-d01*d21) / divisor
    gamma = (d00*d21-d01*d20) / divisor
    factors = np.maximum([1-beta-gamma, beta, gamma], 0)
    factors /= factors.sum()
    return factors @ weights[ids], distance


def TransferSkin(target, points, welded, region, donor, armature):
    bank = {bone.name: i for i, bone in enumerate(armature.data.bones)}
    sourcePoints, sourceTriangles, _, sourceRegions = Geometry(donor)
    groups = [bank.get(group.name) for group in donor.vertex_groups]
    source = np.zeros((len(sourcePoints), len(bank)), dtype=np.float32)
    for vertex in donor.data.vertices:
        for entry in vertex.groups:
            index = groups[entry.group]
            if index is not None:
                source[vertex.index, index] = entry.weight

    # Separate the shirt from the palms, fingers and sandals during transfer.
    # A skin sample on the nearest cuff would otherwise bridge a skin seam.
    coords = [Vector(point) for point in sourcePoints]
    donorFaces = {reg: sourceTriangles[sourceRegions[sourceTriangles[:, 0]] == reg] for reg in np.unique(sourceRegions)}
    trees = {reg: BVHTree.FromPolygons(coords, faces, all_triangles=True) for reg, faces in donorFaces.items()}
    _, first = np.unique(welded, return_index=True)
    # Centre an anatomical weight field around the pelvis and lumbar joints.
    # Trouser loads fade gradually over the hips. The front/back coat hem
    # takes less thigh influence, so extreme flexion cannot pull a whole flap.
    x, y, z = points[first].T
    frontHem = Smooth(.103, .174, np.abs(y - .002))
    hemLimit = 1 - .52 * frontHem * Smooth(.794, .856, z)
    # The inseam is pinned to the pelvis across both legs. Each thigh only
    # takes over beyond the fold, with enough lateral room to bend or sit.
    crossCrotch = Smooth(.643, .730, z)
    sideLeg = 1 - crossCrotch * (1 - Smooth(.012, .159, np.abs(x)))
    thigh = (1 - Smooth(.625, .929, z)) * sideLeg * hemLimit
    lumbar = Smooth(.862, 1.172, z)
    chest = Smooth(1.006, 1.278, z)
    corrected = np.zeros((len(first), len(bank)), dtype=np.float32)
    corrected[:, bank['LeftUpLeg']] = thigh * (x >= 0)
    corrected[:, bank['RightUpLeg']] = thigh * (x < 0)
    corrected[:, bank['Hips']] = (1 - thigh) * (1 - lumbar)
    corrected[:, bank['Spine']] = (1 - thigh) * lumbar * (1 - chest)
    corrected[:, bank['Spine1']] = (1 - thigh) * lumbar * chest
    waist = (region[first] == CLOTH) * Smooth(.602, .738, z) * (1 - Smooth(1.185, 1.305, z))
    waist *= 1 - Smooth(.245, .305, np.abs(x))
    head = Smooth(1.496, 1.561, z - .033 * Smooth(-.074, .065, y))
    neck = Smooth(1.454, 1.514, z)

    result = []
    distances = []
    for k, i in enumerate(first):
        reg = region[i]
        if reg == CAP:
            values = np.zeros(len(bank))
            values[bank['Head']] = 1
        elif reg == FACE:
            values = np.zeros(len(bank))
            values[bank['Head']] = head[k]
            values[bank['Neck']] = (1-head[k]) * neck[k]
            values[bank['Spine2']] = (1-head[k]) * (1-neck[k])
        else:
            normal = target.data.vertices[i].normal
            point = Vector(points[i])
            values, distance = NearestSkin(point, normal, trees[reg], donorFaces[reg], sourcePoints, source)
            if values.sum() < .999:
                raise RuntimeError(f'Invalid source skin at {tuple(point)}: {values.sum()}')
            distances.append(distance)
            values = values * (1 - waist[k]) + corrected[k] * waist[k]
        order = np.argsort(-values, kind='stable')[:4]
        active = order[values[order] > 0.0001]
        result.append((active, values[active] / values[active].sum()))

    byBone = [target.vertex_groups.new(name=name) for name in bank]
    for i, group in enumerate(welded):
        ids, weights = result[group]
        for index, weight in zip(ids, weights):
            byBone[index].add([i], weight, 'REPLACE')
    print('Transfer distance P95/max m', np.quantile(distances, .95), max(distances))
    print('Welded skin positions', len(first), 'waist transitions', np.count_nonzero(waist > .01))


def RefineTornPocket(target, points, materials):
    # Fit the original outer cloth around the tear. Keeping the x/z layout
    # also keeps the side of every UV seam attached to the same surface.
    x,y,z=points.T
    u,v=(x-.127)/.047,(z-1.218)/.054
    radius=np.hypot(u,v)
    front=(materials==CLOTH)&(y<-.036)&(y>-.145)
    around=front&(radius>.84)&(radius<1.41)
    basis=np.column_stack((np.ones(len(x)),u,v,u*u,u*v,v*v))
    if np.count_nonzero(around)<30:
        raise RuntimeError('Chest pocket tear is outside the expected bind surface')
    fit,*_=np.linalg.lstsq(basis[around],y[around],rcond=None)
    spread=1-Smooth(.52,1.10,radius)
    # Two small depressions give the hand-shaped frayed rim a few mm of depth.
    nick=.0027*np.exp(-((u+.18)/.47)**2-((v+.01)/.10)**2)
    nick+=.0014*np.exp(-((u-.04)/.36)**2-((v+.38)/.092)**2)
    surface=basis@fit+nick
    corrected=points.copy()
    corrected[:,1]+=np.clip(surface-y,-.026,.026)*spread
    inverse=target.matrix_world.inverted()
    core=front&(spread>0)
    for i in np.flatnonzero(core):
        target.data.vertices[i].co=inverse@Vector(corrected[i])
    target.data.update()
    normals=[entry.vector.copy() for entry in target.data.corner_normals]
    slopeX=(fit[1]+2*fit[3]*u+fit[4]*v)/.047
    slopeZ=(fit[2]+fit[4]*u+2*fit[5]*v)/.054
    for loop in target.data.loops:
        i=loop.vertex_index
        if i<len(points) and core[i]:
            clean=Vector((slopeX[i],-1,slopeZ[i])).normalized()
            normals[loop.index]=normals[loop.index].lerp(clean,.83*spread[i]).normalized()
    target.data.normals_split_custom_set(normals)
    target.data.update()


def AddFrayedYarn(target, points, materialRegions):
    """Model the loose yarn at sleeve openings and the lower jacket edge."""
    rng = Random(703421)
    x,y,z = points.T
    candidates = np.flatnonzero(materialRegions == CLOTH)
    cuffs = [candidates[(side*x[candidates] > .704) & (z[candidates] > 1.341) & (z[candidates] < 1.493)]
             for side in (-1,1)]
    outerHem = (np.abs(y[candidates]) > .119) | (np.abs(x[candidates]) > .186)
    hem = candidates[(z[candidates] > .834) & (z[candidates] < .887) & outerHem]
    if min(len(hem),*(len(cuff) for cuff in cuffs)) < 20:
        raise RuntimeError('Missing cuff or hem edge for yarn anchors')

    basePosition = []
    faces = []
    uv = []
    roots = []
    used = set()
    regionEdge = (cuffs[0], cuffs[1], hem)
    for part, count in enumerate((21,23,42)):
        pool = sorted(regionEdge[part],key=lambda i:(-abs(x[i]) if part<2 else z[i]))[:120]
        rng.shuffle(pool)
        picked = 0
        for i in pool:
            key = tuple(np.rint(points[i]*620))
            if key in used:
                continue
            used.add(key)
            point = Vector(points[i])
            surface = target.data.vertices[i].normal
            outgoing = Vector(((-1 if part==0 else 1) if part<2 else 0,0,-.16 if part<2 else -1))
            outgoing += surface*.37
            outgoing += Vector((rng.uniform(-.15,.15),rng.uniform(-.39,.39),rng.uniform(-.19,.33)))
            outgoing.normalize()
            roll = Vector((0,1,0)).cross(outgoing).normalized()
            cross = outgoing.cross(roll).normalized()
            length = rng.uniform(.003,.016) if picked%5 else rng.uniform(.013,.024)
            radius = rng.uniform(.00015,.00037)
            phase = rng.uniform(0,tau)
            pigment = rng.uniform(4058,4080)
            first = len(basePosition)
            for ring in range(5):
                t = ring/4
                bend = sin(t*3.9+phase)-sin(phase)
                center = point + outgoing*(t*length-.0004)
                center += roll*(bend*.14*length*t) + Vector((0,0,-1))*(.26*length*t*t)
                for side in range(4):
                    angle=tau*side/4+phase
                    radial=cos(angle)*roll+sin(angle)*cross
                    basePosition.append(tuple(center+radial*radius*(1-.86*t)))
                    uv.append(((pigment+side*.73)/4096,1-(1450+105*t)/4096))
                    roots.append(int(i))
            for ring in range(4):
                for side in range(4):
                    a=first+4*ring+side
                    b=first+4*ring+(side+1)%4
                    faces.append((a,b,b+4,a+4))
            picked += 1
            if picked==count:
                break

    # Joining a temporary object keeps the original mesh UVs and the existing
    # mesh's armature modifier. Each strand uses the same skin as its root.
    world = target.matrix_world.copy()
    inverse = world.inverted()
    yarn = bpy.data.meshes.new('Loose Cotton Yarn')
    yarn.from_pydata([inverse @ Vector(p) for p in basePosition],[],faces)
    yarn.update()
    yarn.materials.append(target.data.materials[0])
    texture = yarn.uv_layers.new(name=target.data.uv_layers.active.name)
    for loop in yarn.loops:
        texture.uv[loop.index].vector = uv[loop.vertex_index]
    fibers = bpy.data.objects.new('Loose Cotton Yarn',yarn)
    bpy.context.scene.collection.objects.link(fibers)
    fibers.matrix_world=world
    groups=[fibers.vertex_groups.new(name=g.name) for g in target.vertex_groups]
    for number, Root in enumerate(roots):
        for weight in target.data.vertices[Root].groups:
            groups[weight.group].add([number],weight.weight,'REPLACE')
    for polygon in yarn.polygons:
        polygon.use_smooth=True
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    fibers.select_set(True)
    target.hide_set(False)
    target.select_set(True)
    bpy.context.view_layer.objects.active=target
    bpy.ops.object.join()
    print('Frayed cotton yarn strands',len(roots)//20)


def Prepare(job):
    scene = bpy.context.scene
    objectsBefore = set(bpy.data.objects)
    donor, donorObjects = ImportMesh(job['donor'])
    armature, = [obj for obj in donorObjects if obj.type == 'ARMATURE']
    target, targetObjects = ImportMesh(job['body'])
    target.name = 'Donggua'
    target.data.name = 'Donggua'
    bpy.context.view_layer.update()
    if not np.allclose(np.asarray(target.matrix_world), np.identity(4), atol=1e-6):
        raise RuntimeError('The battle-worn mesh must be in metre-scale review coordinates')
    points, triangles, welded, region = Geometry(target)
    totals = Counter(region)
    if len(totals) != 7 or totals[FACE] < 8000 or totals[CLOTH] < 12000:
        raise RuntimeError(f'Incomplete body parts {totals}')
    print('Surface vertices by material region', sorted(totals.items()))

    folder = Path(job['scratch'])
    folder.mkdir(parents=True, exist_ok=True)
    data = target.data
    normals = np.array([tuple(v.normal) for v in data.vertices], dtype=np.float32)
    uvData = data.uv_layers.active.uv
    uv = np.array([[tuple(uvData[i].vector) for i in t.loops] for t in data.loop_triangles], dtype=np.float32)
    np.savez_compressed(folder/'Surface.npz', points=points, triangles=triangles, uv=uv, region=region, normals=normals)
    mat = data.materials[0]
    normal = next(node for node in mat.node_tree.nodes if node.type == 'NORMAL_MAP')
    sourceNormal = normal.inputs['Color'].links[0].from_node.image
    (folder / 'SourceNormal.png').write_bytes(sourceNormal.packed_file.data)

    TransferSkin(target, points, welded, region, donor, armature)
    SculptFace(target, points, region)
    RefineTornPocket(target, points, region)
    AddEyes(target, points, triangles, region, folder)
    AddFrayedYarn(target, points, region)
    target.parent = armature
    target.matrix_world = Matrix.Identity(4)
    modifier = target.modifiers.new('Donggua skin', 'ARMATURE')
    modifier.object = armature
    # Runtime glTF uses linear blend skinning. Review the same deformation.
    modifier.use_deform_preserve_volume = False
    donor.hide_render = True
    donor.hide_set(True)
    keep = {'Donggua': target, 'Armature': armature}
    for ob in (target, armature):
        ob['dongguaReviewTake'] = 'After'
    if job.get('standalone'):
        armatureWorld = armature.matrix_world.copy()
        armature.parent = None
        armature.matrix_world = armatureWorld
        bpy.context.view_layer.update()
        target.matrix_world = Matrix.Identity(4)
        for ob in objectsBefore | donorObjects | targetObjects:
            if ob not in keep.values() and ob.name in bpy.data.objects:
                bpy.data.objects.remove(ob, do_unlink=True)
        if job.get('task'):
            scene['BlenderMcpTask'] = job['task']
    bpy.context.view_layer.update()
    return keep


def MaterialImages(material):
    shader=next(node for node in material.node_tree.nodes if node.type=='BSDF_PRINCIPLED')
    normal=shader.inputs['Normal'].links[0].from_node
    channels=shader.inputs['Roughness'].links[0].from_node
    return (
        ('BaseColor',shader.inputs['Base Color'].links[0].from_node),
        ('Roughness',channels.inputs[0].links[0].from_node),
        ('Normal',normal.inputs['Color'].links[0].from_node),
    ),normal


def SaveSource(job, objects):
    folder = Path(job['scratch'])
    target, armature = objects['Donggua'], objects['Armature']
    mat = target.data.materials[0]
    mat.name = 'M_DongguaBattleworn'
    images,normal = MaterialImages(mat)
    for name,node in images:
        image = bpy.data.images.load(str(folder/f'Texture_Donggua{name}.png'), check_existing=False)
        if name != 'BaseColor':
            image.colorspace_settings.name = 'Non-Color'
        image.pack()
        node.image = image
    normal.inputs['Strength'].default_value = .92

    bpy.context.view_layer.update()
    for ob in bpy.context.view_layer.objects:
        if ob is not None:
            ob.select_set(False)
    for ob in (target, armature):
        ob.hide_set(False)
        ob.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.context.view_layer.update()
    out = Path(job['rigged'])
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out), use_selection=True, export_format='GLB',
        export_yup=True, export_animations=False, export_skins=True, export_def_bones=False,
        export_image_format='AUTO', export_all_influences=False)
    print('Rigged source', out)


def Run(job):
    objects = Prepare(job)
    subprocess.run([
        job['python'], '-X', 'utf8', job['atlasScript'],
        job['scratch'], job['weave'], job['skinSample'], '--scars',
    ], check=True)
    SaveSource(job, objects)


if __name__ == '__main__':
    settings = json.loads(Path(sys.argv[sys.argv.index('--') + 1]).read_text(encoding='utf8'))
    Run(settings)
