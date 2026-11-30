"""Give the knurled display disk a visible overhang above the adjoining tube."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.linalg import spsolve
from scipy.interpolate import RBFInterpolator

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38AmbientOcclusion import OcclusionScene, TraceOcclusion
from Script_Type38RearDisplayFairing import FaceAreas, WeightedNormals
from Script_Type38RearFinish import BakeRearFinish
from Script_Type38SeatFit import Store, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Resize
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import COLLAR, COVER, DISK, CheckDiskClearance, Track, Transform
from Script_Type38TailSatin import DiscFrame


def FacetPlanes(x, y):
    radius = np.hypot(x, y)
    angle = np.arctan2(y, x)
    # Two families of curved grooves fan out from the central dimple. Their
    # intersections produce planar diamond faces and wider teeth at the rim.
    around = 44 * angle/(2*np.pi) + .83*(radius-.18)**2
    rows = 5.08 * np.maximum(0, (radius-.17)/.84)**1.56 + .13
    first, second = np.mod(around+rows+.5,1), np.mod(around-rows+.5,1)
    main = np.minimum(first/.40, (1-first)/.60)
    crossing = np.minimum(second/.56, (1-second)/.44)
    return main, crossing


def FacetField(x, y):
    main, crossing = FacetPlanes(x,y)
    return np.minimum(main,.065+.935*crossing)


def DressDiskFace(doc, views):
    primitive, material, span = Surface(doc, DISK)
    if span is not None:
        raise ValueError('Expected a dedicated display-face chart')
    channels = (material['pbrMetallicRoughness']['baseColorTexture'],
                material['normalTexture'], material['occlusionTexture'])
    original = [Texture(doc, views, channel) for channel in channels]
    size = (1024, 1024)
    base, normal, orm = [cv2.resize(pixels, size, interpolation=cv2.INTER_LINEAR)
                         for _, pixels in original]
    field, padded, valid = SurfaceAtlas(doc, views, primitive, size, padding=3)
    center, halfSpan, _, _ = DiscFrame(doc, views)
    x, y = ((field[:, :, :2]-center[:2])/halfSpan).transpose(2,0,1)
    radius = np.hypot(x,y)
    faceChart = (np.arange(size[0])+.5)/size[0] < .74
    face = padded * faceChart * Ramp(.12, .64, field[:,:,5])
    pattern = face * Ramp(.193, .239, radius)
    tooth = FacetField(x,y)
    age = GrainNoise(6.4*x, 6.2*y, 5117)
    speckle = GrainNoise(133*x, 141*y, 9613)-.5
    exposed = Ramp(.15,.76,tooth)
    crest = Ramp(.61,.94,tooth)
    # Repaint the face at its new position so diamonds end at the actual
    # notch. The old UV-based relief stretched large cells across the cut.
    steel = np.array([154,155,150],dtype='f') + (21*exposed+25*crest+18*(age-.5)+9*speckle)[...,None]
    cup = face * (1 - Ramp(.100,.155,radius))
    nicks = Ramp(.60,.86,GrainNoise(68*x+31*y,181*y-39*x,5939))
    scuffed = nicks * Ramp(.025,.075,radius)
    cupSteel = np.array([157,152,142],dtype='f')+(34*speckle+22*(age-.5)+16*scuffed)[...,None]
    rgb = base[:,:,:3].astype('f')
    stain = base.copy()
    stain[:,:,:3] = np.rint(np.clip(rgb + pattern[...,None]*(steel-rgb)
                                     + .88*cup[...,None]*(cupSteel-rgb), 0,255))

    maps = orm.copy()
    ao, rough, metal = np.moveaxis(orm[:,:,:3].astype('f'),-1,0)
    groove = 1 - Ramp(.047,.24,tooth)
    maps[:,:,0] = np.rint(ao + pattern*(253-62*groove-ao))
    maps[:,:,1] = np.rint(rough + pattern*(121-37*exposed-12*crest+13*(age-.5)+7*speckle-rough)
                          - cup*scuffed*np.maximum(0,rough-81))
    maps[:,:,2] = np.rint(metal + pattern*(228-49*groove-metal))
    # The recessed wall is smooth dark steel. Preserve the freshly traced AO
    # at its back edge and let the curved wall pick up a broad moving glint.
    chartU = (np.arange(size[0])+.5)/size[0]
    chartV = (np.arange(size[1])[:,None]+.5)/size[1]
    sideChart = (~faceChart) & (chartV < .87)
    sector = (chartV-.025)*72/.83
    advance = (chartU-.75)/.23
    scoop = padded * sideChart * Ramp(29,32,sector)*(1-Ramp(41,44,sector))
    scoop *= 1-Ramp(.73,.96,advance)
    scuffs = GrainNoise(182*x+32*y, 145*y-29*x, 3203)-.5
    scoopSteel = np.array([113,115,109],dtype='f')+(20*(age-.5)+16*speckle+14*scuffs)[...,None]
    stain[:,:,:3] = np.rint(stain[:,:,:3] + scoop[...,None]*(scoopSteel-stain[:,:,:3]))
    maps[:,:,1] = np.rint(maps[:,:,1] + scoop*(131+16*(age-.5)+18*scuffs-maps[:,:,1]))
    maps[:,:,2] = np.rint(maps[:,:,2] + scoop*(202.-maps[:,:,2]))
    returnCrease = np.exp(-((advance-.57)/.019)**2) * scoop
    maps[:,:,0] = np.rint(maps[:,:,0]*(1-.18*returnCrease))
    polish = padded * sideChart * (1-Ramp(.024,.089,advance))*(1-scoop)
    polish *= .62+.38*age
    rolledSteel = np.array([166,168,163],dtype='f')+(8*speckle)[...,None]
    stain[:,:,:3] = np.rint(stain[:,:,:3]+.63*polish[...,None]*(rolledSteel-stain[:,:,:3]))
    maps[:,:,1] = np.rint(maps[:,:,1]-.67*polish*np.maximum(0,maps[:,:,1].astype('f')-83))

    attrs = primitive['attributes']
    uv = Attribute(doc, views, attrs['TEXCOORD_0'], 2)
    tangents = Attribute(doc, views, attrs['TANGENT'], 4)
    faces = Attribute(doc, views, primitive['indices'], 3).astype('i')
    chart = np.rint(uv*size-.5).astype('int32')
    indexMap = np.full(valid.shape, -1, 'int32')
    for index, corners in enumerate(faces):
        cv2.fillConvexPoly(indexMap, chart[corners], index)
    rows, cols = np.nonzero((pattern>.001)&(indexMap>=0)&valid)
    chosen = faces[indexMap[rows,cols]]
    n = Unit(field[rows,cols,3:6])
    direction = tangents[chosen].mean(1)
    t = Unit(direction[:,:3] - n*np.sum(n*direction[:,:3],axis=1,keepdims=True))
    b = np.cross(n,t)*np.sign(direction[:,3:4])

    def Relief(horizontal,vertical):
        height = .017 + .022*np.hypot(horizontal,vertical)
        rubbed = GrainNoise(29*horizontal, 31*vertical, 733)
        return height*(.88+.25*rubbed)*np.minimum(.86+.09*rubbed,FacetField(horizontal,vertical))

    horizontal, vertical = x[rows,cols],y[rows,cols]
    step = .0018
    dx = (Relief(horizontal+step,vertical)-Relief(horizontal-step,vertical))/(2*step)
    dy = (Relief(horizontal,vertical+step)-Relief(horizontal,vertical-step))/(2*step)
    slope = np.column_stack((dx*halfSpan.mean()/halfSpan[0],dy*halfSpan.mean()/halfSpan[1],np.zeros_like(dx)))
    target = Unit(n - slope + n*np.sum(n*slope,axis=1,keepdims=True))
    local = np.column_stack([np.sum(target*axis,axis=1) for axis in (t,b,n)])
    prior = normal[rows,cols,:3].astype('f')/127.5-1
    relief = normal.copy()
    relief[rows,cols,:3] = np.rint(127.5*(1+Unit(prior+pattern[rows,cols,None]*(local-prior))))
    changed = []
    for (index,_), before, after in zip(original,(base,normal,orm),(stain,relief,maps)):
        changed += BlendImage(doc,views,index,before,after)
    return sorted(changed)


def ShadeTube(doc, views, center, halfSpan):
    entry, (points, normals, tangents) = Track(doc, views, COLLAR)
    phase = (points[:,2]-points[:,2].min())/np.ptp(points[:,2])
    across = (points[:,:2]-center[:2])/halfSpan
    across[:,1] -= .105
    radial = Unit(np.column_stack((across/halfSpan, np.zeros(len(across)))))
    facing = np.sum(normals*radial, axis=1)
    blend = Ramp(.27,.63,facing) * Ramp(.48,.71,np.linalg.norm(across,axis=1))
    blend *= Ramp(.09,.22,phase)
    roll = Ramp(.944,.999,phase)
    target = radial * np.cos(roll*np.pi*.35)[:,None]
    target[:,2] = np.sin(roll*np.pi*.35)
    updated = Unit(normals + blend[:,None]*(target-normals))
    # Give the now-exposed end a shallow rounded reflection. A continuous
    # field makes the UV splits and the triangles in the old cap fan agree.
    end = phase>.9999
    updated[end] = Unit(np.column_stack((.49*across[end], np.ones(end.sum()))))
    basis = tangents.copy()
    basis[:,:3] = Unit(tangents[:,:3] - updated*np.sum(updated*tangents[:,:3],axis=1,keepdims=True))
    Store(doc, views, entry, (points,updated,basis))


def DressOuterLip(doc, views, center, halfSpan):
    # The crest wraps from the covered side onto the exposed end face. Blend
    # the frames through that turn so the flash can follow its full width.
    for part in COVER:
        entry, (points, normals, tangents) = Track(doc, views, part)
        end = points[:,2].max()
        roll = Ramp(end-.0067,end-.0013,points[:,2]) * Ramp(-.15,.45,(points[:,1]-center[1])/halfSpan[1])
        roll *= Ramp(-.25,.18,normals[:,2])*Ramp(.02,.45,normals[:,1]+.30*abs(normals[:,0]))
        active = roll > 0
        shading = normals.copy()
        shading[active] = Unit(normals[active] + roll[active,None]*[0.,0.,.68])
        basis = tangents.copy()
        basis[active,:3] = Unit(tangents[active,:3]-shading[active]*
                                np.sum(tangents[active,:3]*shading[active],axis=1,keepdims=True))
        Store(doc,views,entry,(points,shading,basis))
    scene, groups, subjects = OcclusionScene(Path(__file__).resolve().parents[2],doc,views)
    exposedParts = {*COVER, 'T38_435F2_VisualBackingRearEnd'}
    images = []
    for node,primitive,source,rotation,location,group,_,_mesh in subjects:
        ranges = node['extras'].get('SourceRanges')
        parts = [(r['part'], (r['indexStart'],r['indexCount'])) for r in ranges] if ranges else [(source,None)]
        for part,span in parts:
            if part not in exposedParts:
                continue
            material = doc['materials'][primitive['material']]
            baseIndex, base = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
            ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
            h,w = orm.shape[:2]
            scale = min(1.,1024/max(w,h))
            grid = (round(w*scale),round(h*scale))
            field, _, valid = SurfaceAtlas(doc,views,primitive,grid,padding=0,indexSpan=span,faceDirections=True)
            points = field[:,:,:3]@rotation.T + location
            normals = field[:,:,3:6]@rotation.T
            depth = points[:,:,2]
            end = depth[valid].max()
            # Only the visible rolled end and its exposed crescent catch
            # this wear. Trace the surrounding geometry after the resize.
            weight = valid * Ramp(end-.0067,end-.0013,depth)
            weight *= Ramp(-.20,.37,(points[:,:,1]-center[1])/halfSpan[1])
            weight *= Ramp(-.17,.42,normals[:,:,2]+.42*normals[:,:,1])
            selected = weight > .001
            if not selected.any():
                continue
            ao = np.ones(weight.shape,'f')
            ao[selected] = TraceOcclusion(scene,points[selected].astype('f'),normals[selected].astype('f'),
                                          groups,group,sampleCount=144,distanceLimit=.018,bias=.00018,
                                          faceDirections=(field[selected,7:]@rotation.T).astype('f'))
            metallic = Ramp(150,225,orm[:,:,2].astype('f'))
            metal = Resize(weight,orm)*metallic
            rgb = base[:,:,:3].astype('f')
            fine = rgb - cv2.GaussianBlur(rgb,(0,0),2.2)
            tone = np.array([170,169,161],dtype='f') + .82*fine
            stain = base.copy()
            stain[:,:,:3] = np.rint(np.clip(rgb + .87*Resize(metal,base)[...,None]*(tone-rgb),0,255))
            maps = orm.copy()
            maps[:,:,0] = np.rint(orm[:,:,0] + metal*(255*Resize(ao,orm)-orm[:,:,0]))
            rough = orm[:,:,1].astype('f')
            maps[:,:,1] = np.rint(rough + metal*(112+.38*(rough-112)-rough))
            alloy = orm[:,:,2].astype('f')
            maps[:,:,2] = np.rint(alloy + .67*metal*(221-alloy))
            images += BlendImage(doc,views,baseIndex,base,stain) + BlendImage(doc,views,ormIndex,orm,maps)
    return images


def FairFrontChart(points, starts):
    # Fill the annulus between the dished centre and the traced notch. A
    # harmonic chart gives the near-radial lips usable face area on both sides.
    radii = [.045,.10,.143,.175,.201,.225,.285,.43,.62,.79,.93,.954,.975]
    active = [(i,j) for i in range(7,12) for j in range(22,52)]
    slots = {pair:idx for idx,pair in enumerate(active)}
    row, col, data = [], [], []
    rhs = np.zeros((len(active),3))
    da = 2*np.pi/72
    for idx,(i,j) in enumerate(active):
        inward = .5*(radii[i]+radii[i-1])*da/(radii[i]-radii[i-1])
        outward = .5*(radii[i]+radii[i+1])*da/(radii[i+1]-radii[i])
        around = .5*(radii[i+1]-radii[i-1])/(radii[i]*da)
        row.append(idx); col.append(idx); data.append(inward+outward+2*around)
        for ni,nj,w in ((i-1,j,inward),(i+1,j,outward),(i,j-1,around),(i,j+1,around)):
            if (ni,nj) in slots:
                row.append(idx); col.append(slots[ni,nj]); data.append(-w)
            else:
                rhs[idx] += w*points[starts[ni]+nj]
    matrix = coo_matrix((data,(row,col)),shape=(len(active),len(active))).tocsc()
    result = spsolve(matrix,rhs)
    selected = np.array([starts[i]+j for i,j in active])
    oldXY = points[selected,:2].copy()
    triangles = []
    for i in range(6,12):
        for j in range(21,52):
            a, b = starts[i]+j, starts[i+1]+j
            triangles.extend(((a,b,b+1),(a,b+1,a+1)))
    triangles = np.asarray(triangles)
    def Quality():
        tri = points[triangles,:2]
        a,b = tri[:,1]-tri[:,0],tri[:,2]-tri[:,0]
        return (a[:,0]*b[:,1]-a[:,1]*b[:,0])/np.maximum(1e-20,
                 np.sum(a*a+b*b+(a-b)**2,axis=1))
    best = oldXY
    score = np.percentile(Quality(),10)
    for blend in (.15,.30,.45,.60,.75,1.):
        points[selected,:2] = oldXY + blend*(result[:,:2]-oldXY)
        quality = Quality()
        if quality.min()>0 and np.percentile(quality,10)>score:
            best,score = points[selected,:2].copy(),np.percentile(quality,10)
    points[selected,:2] = best
    # Fair height in the actual face plane; interpolating heights along
    # nearly radial UV spokes left a diagonal ridge under the lower lip.
    fixed = sorted({starts[i]+j for i in (6,12) for j in range(72)}
                   | {starts[i]+j for i in range(7,12) for j in (20,21,52,53)})
    center = points[949]
    unit = np.ptp(points[:949,0])*.5
    anchors = (points[fixed]-center)/unit
    patch = RBFInterpolator(anchors[:,:2],anchors[:,2],kernel='thin_plate_spline',smoothing=.000015)
    points[selected,2] = center[2] + unit*patch((points[selected,:2]-center[:2])/unit)


def SculptMarkedBand(points, starts):
    """Shape the visible band and both lips of its decorative recess."""
    axis = .5*(points[:,:2].max(0)+points[:,:2].min(0))
    radius = .5*np.ptp(points[:,:2],axis=0).mean()
    depth = np.ptp(points[:,2])
    units = np.array([radius,radius,depth])
    columns = np.arange(73)
    sector = Ramp(18,30,columns)*(1-Ramp(43,55,columns))
    # Offset the back edge in proportion to its distance from the textured
    # face. The user's marked forward edge already lines up at this camera.
    rearward = [0,.03,.08,.15,.34,.69,.955,1,1,1,1]
    for i,start in enumerate(starts):
        ring = points[start:start+73]
        xy = ring[:,:2]-axis
        angle = .25*sector*Ramp(.18,.48,np.linalg.norm(xy,axis=1)/radius)
        co,si = np.cos(angle),np.sin(angle)
        ring[:,:2] = axis+np.column_stack((co*xy[:,0]-si*xy[:,1],si*xy[:,0]+co*xy[:,1]))
        if i>=13:
            seat = Ramp(-.73,-.36,xy[:,1]/radius)
            ring[:,2] -= .122*depth*rearward[i-13]*seat
    points[-1,2] -= .122*depth

    # Shape keys are in the display mesh's own normalized frame. They follow
    # the traced curved front edge and the return across the thick sidewall.
    faceEdit = np.array([
        [0.03110, -0.00933, -0.00048],
        [0.02210, -0.01545, 0.00666],
        [0.00953, -0.01637, 0.01811],
        [-0.00932, -0.01300, 0.03649],
        [-0.03776, -0.00495, 0.07012],
        [-0.05469, -0.00757, 0.09060],
        [-0.05715, -0.02100, 0.09322],
        [-0.05675, -0.03114, 0.08080],
        [-0.04553, -0.03730, 0.05244],
        [-0.03120, -0.02716, 0.01735],
        [-0.01165, -0.03570, -0.01106],
        [0.00624, -0.03134, -0.05395],
    ])
    wallVector = np.array([
        [-0.09429, -0.02146, -0.59304],
        [-0.09356, -0.03692, -0.62431],
        [-0.09184, -0.05159, -0.65996],
        [-0.08635, -0.05994, -0.69835],
        [-0.07087, -0.06035, -0.74499],
        [-0.05606, -0.04932, -0.77961],
        [-0.03737, -0.02826, -0.79441],
        [-0.01853, -0.00343, -0.78457],
        [-0.00843, 0.02627, -0.75232],
        [-0.00739, 0.04012, -0.70069],
        [-0.01255, 0.04086, -0.65133],
        [-0.02351, 0.02915, -0.60013],
    ])

    def ApplyArc(ring, delta, amount=1.):
        offsets = np.zeros((73,3))
        offsets[31:43] = delta
        offsets[26:31] = Ramp(26,31,columns[26:31,None])*delta[0]
        offsets[43:49] = (1-Ramp(42,49,columns[43:49,None]))*delta[-1]
        ring += amount*offsets

    front = points[starts[12]:starts[12]+73]
    frontRadius = np.linalg.norm(front[:,:2]-axis,axis=1)
    for i in range(13):
        ring = points[starts[i]:starts[i]+73]
        fraction = np.linalg.norm(ring[:,:2]-axis,axis=1)/frontRadius
        ApplyArc(ring,faceEdit*units,(fraction*Ramp(.18,.61,fraction))[:,None])
    points[starts[13]:starts[13]+73] = front

    arc = front[31:43].copy()
    end = arc+wallVector*units
    chord = end[-1,:2]-end[0,:2]
    progress = np.clip(((end[:,:2]-end[0,:2])@chord)/(chord@chord),0,1)
    edge = end[0,:2]+progress[:,None]*chord
    for i in range(14,24):
        ring = points[starts[i]:starts[i]+73]
        if i<=20:
            target = arc+rearward[i-13]*(end-arc)
        else:
            target = ring[31:43].copy()
            target[:,:2] = end[:,:2] + .165*(edge-end[:,:2])
            if i==21:
                target[:,2] = end[:,2]-.037*depth
            else:
                target[:,:2] = axis + .895*(end[:,:2]+.105*(edge-end[:,:2])-axis)
        ApplyArc(ring,target-ring[31:43])
    points[starts[23]:starts[23]+73]=points[starts[22]:starts[22]+73]
    FairFrontChart(points,starts)


def FinishRearDiskStep(doc, views):
    entry, (old, normals, tangents) = Track(doc, views, DISK)
    uv = Attribute(doc, views, entry[0]['TEXCOORD_0'], 2)[entry[2]].astype('d')
    center, halfSpan, _, _ = DiscFrame(doc, views)
    starts = [73*i + int(i>=13) for i in range(24)]
    if len(old)!=1754 or not np.allclose(uv[[949,-1]], [[.408,.48],[.804,.936]]):
        raise ValueError('Unexpected display disk chart topology')

    points = old.astype('d').copy()
    # Keep the decorated face and the inward notch together. The broad outer
    # band holds its diameter up to a short rounded return at its back edge.
    faceScale = 1.101
    lift = .066 * halfSpan[1]
    sideScales = [faceScale,1.102,1.103,1.101,1.086,1.068,1.064,1.079,.929,.895]
    for i, start in enumerate(starts):
        ring = points[start:start+73]
        scale = faceScale if i<13 else sideScales[min(i-13,9)]
        ring[:, :2] = center[:2] + (old[start:start+73,:2]-center[:2])*scale
    points[949, :2] = center[:2] + (old[949, :2]-center[:2])*faceScale
    points[-1, :2] = center[:2] + (old[-1, :2]-center[:2])*sideScales[-1]
    # Distribute the existing relief across the face. A flat area surrounded
    # by a steep bevel broke the fan of highlights around the middle rows.
    def FaceRing(i):
        return points[starts[i]:starts[i]+73]
    inner, rim = FaceRing(6), FaceRing(12)
    def RadiusSquared(row):
        return np.sum(((row[:,:2]-center[:2])/halfSpan)**2,axis=1)
    r0, r1 = RadiusSquared(inner), RadiusSquared(rim)
    for i in range(7,12):
        row = FaceRing(i)
        fraction = np.clip((RadiusSquared(row)-r0)/(r1-r0),0,1)
        crown = inner[:,2]+fraction*(rim[:,2]-inner[:,2])
        row[:,2] += .85*(crown-row[:,2])
    points[:, 1] += lift
    outside = slice(starts[20],starts[20]+73)
    inside = slice(starts[21],starts[21]+73)
    back = old[starts[22]:starts[22]+73,2].astype('d')
    points[outside,2] = back + .32*(old[outside,2]-back)
    points[inside,2] = back + .26*(old[inside,2]-back)
    # Terminate the scoop in a curved return within the thickness of the
    # display band. The old cut looked straight through to the neck's bevel.
    pole = Unit(np.array([-.74,.673]))
    across = np.array([-pole[1],pole[0]])
    for i, reach in ((19,.790),(20,.750)):
        row = FaceRing(i)
        xy = (row[:,:2]-center[:2]-[0,lift])/halfSpan
        along, width = xy@pole, xy@across
        weight = Ramp(.65,.89,along/np.maximum(np.linalg.norm(xy,axis=1),1e-8))
        curvedEnd = reach + .12*Ramp(.06,.30,abs(width))
        boundary = np.sqrt(np.maximum(0,curvedEnd**2-width**2))
        step = weight*np.maximum(0,boundary-along)
        row[:,:2] += step[:,None]*pole*halfSpan
        if i==19:
            row[:,2] += .22*Ramp(.003,.045,step)*(FaceRing(18)[:,2]-row[:,2])
        else:
            row[:,2] += .12*Ramp(.003,.035,step)*(FaceRing(19)[:,2]-row[:,2])
    # Carry the scoop slightly farther around the visible rim. Keep the lip,
    # recessed wall and return in the same angular frame through the UV cuts.
    xy = (points[:,:2]-center[:2]-[0,lift])/halfSpan
    radius = np.linalg.norm(xy,axis=1)
    angle = .18*Ramp(.23,.55,radius)*Ramp(.38,.94,(xy@pole)/np.maximum(radius,1e-8))
    cs,sn = np.cos(angle),np.sin(angle)
    points[:,:2] = center[:2] + [0,lift] + np.column_stack((
        cs*xy[:,0]-sn*xy[:,1], sn*xy[:,0]+cs*xy[:,1]))*halfSpan
    # The dished centre sits forward on the crown in the two oblique views.
    # Taper its offset to zero before the rolled rim and its notch.
    centreStart = starts[13]
    faceRadius = radius[:949].reshape(13,73)
    crownWeight = np.r_[(1-Ramp(.23,.86,faceRadius/faceRadius[-1])).ravel(),1.]
    points[:centreStart,:2] += crownWeight[:,None]*halfSpan*[.063,-.021]
    points[:centreStart,2] += .042*np.ptp(old[:,2])*crownWeight
    # Straight-on, the intact perimeter was an ellipse even away from the
    # cut. Circularize the intact arc and carry that correction through the
    # whole display piece, retaining the tested width and lower silhouette.
    rim = FaceRing(12)[:-1,:2]
    clean = (Unit((rim-center[:2])/halfSpan)@pole) < .63
    fitted, axes, degrees = cv2.fitEllipse(np.asarray(rim[clean]*10000,dtype='f'))
    origin = np.asarray(fitted)/10000
    theta = np.radians(degrees)
    rotation = np.array([[np.cos(theta),-np.sin(theta)],[np.sin(theta),np.cos(theta)]])
    correction = rotation @ np.diag(np.sqrt(np.prod(axes))/np.asarray(axes)) @ rotation.T
    previous = points[:,:2].copy()
    circular = (previous-origin) @ correction.T
    circular *= np.ptp(previous[:,0])/np.ptp(circular[:,0])
    points[:,:2] = circular + previous.min(0)-circular.min(0)
    SculptMarkedBand(points,starts)
    points = points.astype('f')
    for a,b in ((12,13),(22,23)):
        if not np.array_equal(points[starts[a]:starts[a]+73], points[starts[b]:starts[b]+73]):
            raise ValueError('Open UV seam on stepped display disk')

    faces = entry[3]
    areas = FaceAreas(points.astype('d'),faces)
    oldAreas = FaceAreas(old.astype('d'),faces)
    if (np.any(np.linalg.norm(areas,axis=1) < 1e-12)
            or np.any(areas[:1800,2]<=0) or np.any(areas[-72:,2]>=0)):
        raise ValueError('Inverted or collapsed triangle at the display lip')
    # A recessed end can face forward where the old shoulder faced back.
    # Check winding against the local contour of each rebuilt quad instead.
    for i in range(13,22):
        nearRing, farRing = FaceRing(i), FaceRing(i+1)
        if np.any(nearRing[:,2]<=farRing[:,2]):
            raise ValueError('Crossed display sidewall rings')
        nearEdge, farEdge = np.diff(nearRing[:,:2],axis=0), np.diff(farRing[:,:2],axis=0)
        alongEdge = np.stack((farEdge,nearEdge),axis=1).reshape(-1,2)
        outward = np.column_stack((alongEdge[:,1],-alongEdge[:,0]))
        first = 1800+144*(i-13)
        if np.any(np.sum(areas[first:first+144,:2]*outward,axis=1)<=0):
            raise ValueError('Folded display sidewall')
    hardBack = np.arange(len(points))>=starts[23]
    weld, group = np.unique(np.column_stack((old,hardBack)),axis=0,return_inverse=True)
    smooth = WeightedNormals(areas,group[faces],len(weld))[group]
    original = WeightedNormals(oldAreas,group[faces],len(weld))[group]
    shading = Unit(normals + smooth-original)
    shading[starts[10]:949] = smooth[starts[10]:949]
    shading[starts[13]:] = smooth[starts[13]:]
    shading[949] = normals[949]
    # The front chart and the recessed side meet at a short cut edge. Share
    # the large rolled rim elsewhere; keep the cut wall's normals out of the
    # narrow front triangles at the two lips.
    faceNormals = WeightedNormals(areas[:1800],group[faces[:1800]],len(weld))[group]
    cols = np.arange(73)
    lip = Ramp(26,31,cols)*(1-Ramp(42,48,cols))
    for i in range(7,13):
        s = slice(starts[i],starts[i]+73)
        shading[s] = Unit(shading[s]+lip[:,None]*(faceNormals[s]-shading[s]))
    if np.any(np.sum(areas*shading[faces].mean(axis=1),axis=1) <= 0):
        raise ValueError('Display shading faces into the new rim')
    basis = tangents.copy()
    basis[:,:3] = Unit(tangents[:,:3]-shading*np.sum(shading*tangents[:,:3],axis=1,keepdims=True))
    Store(doc,views,entry,(points,shading,basis))

    neck = Track(doc,views,COLLAR)
    low = neck[1][0][:,2].min()
    backStop = points[starts[20]+31:starts[20]+43,2].min()
    tubeEnd = backStop - .018*np.ptp(points[:,2])
    axialScale = (tubeEnd-low)/np.ptp(neck[1][0][:,2])
    # The existing neck has a flared waist. Bring that waist out to a
    # cylindrical profile while tucking its two rolled ends inside the disk.
    tubeCenter = center[:2] + [0,.13*halfSpan[1]]
    def ShapeTube(vertices):
        part = vertices.copy()
        offset = vertices[:,:2] - tubeCenter
        radius = np.linalg.norm(offset/(halfSpan*[1,.9]),axis=1)
        scale = 1.16 - .27*Ramp(.59,1.0,radius)
        part[:,:2] = tubeCenter + offset*scale[:,None]
        part[:,1] -= .018*halfSpan[1]
        # Keep the closed end under the disk so its rounded face is visible
        # through the scoop at an oblique camera angle.
        part[:,2] = low + axialScale*(vertices[:,2]-low)
        return part

    tube = Transform(doc,views,neck,ShapeTube)
    oldTubeAreas = FaceAreas(neck[1][0].astype('d'),neck[0][3])
    tubeAreas = FaceAreas(tube.astype('d'),neck[0][3])
    if np.any(np.sum(oldTubeAreas*tubeAreas,axis=1)<=0):
        raise ValueError('Deformed tube reverses a triangle')
    ShadeTube(doc,views,center,halfSpan)
    checked = CheckDiskClearance(doc,views,points,faces)
    face = points[starts[12]:starts[12]+72]
    drum = points[starts[22]:starts[22]+72]
    ratio = np.ptp(face[:,:2],axis=0)/np.ptp(tube[:,:2],axis=0)
    backRatio = np.ptp(face[:,:2],axis=0)/np.ptp(drum[:,:2],axis=0)
    if min(*ratio,*backRatio) < 1.15:
        raise ValueError('The front disk must overhang the tube on both axes')
    cover = np.concatenate([Track(doc,views,name)[1][0] for name in COVER])
    ao = BakeRearFinish(Path(__file__).resolve().parents[2],doc,views,polishMetal=False,partsFilter={COLLAR,DISK})
    images = sorted(set(ao['images'] + DressDiskFace(doc,views) + DressOuterLip(doc,views,center,halfSpan)))
    doc['asset']['extras']['version'] = 'Type38_RearDiskStep111'
    return {'faceToTube':ratio.tolist(), 'faceToBase':backRatio.tolist(),
            'widthToCover':float(np.ptp(points[:,0])/np.ptp(cover[:,0])),
            'sidewallToFace':float(np.ptp(points[:,2])/np.ptp(points[:,1])),
            'clearanceSamples':checked, 'images':images, 'aoSamples':ao['samples'], 'referencePhotos':[39,40,44]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_HeelPatina111'
    manifest['rearDiskStep'] = FinishRearDiskStep(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
