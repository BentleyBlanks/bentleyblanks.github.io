"""Fit the exposed cornea and both lid margins to the registered V2 eye photographs."""
import numpy as np
from mathutils.bvhtree import BVHTree

from Script_LuoFaceFeatures import EYES, Smooth, TraceCurve
from Script_LuoFeatureLoops import HoleLoop, JoinSurface, InterpolatedNormal, ProjectedWeights

EYE, LID = 7, 8
MM_PER_PIXEL = .0001760
PUPIL_HEIGHT = 1.65675
# Sampling order runs from the left edge of the photograph to the right edge.
CONTOURS = (
    (822., (711, 726, 749, 773, 798, 822, 846, 870, 894, 909),
     (840, 835, 823, 810, 802, 799, 798, 802, 815, 835),
     (840, 837, 832, 830, 835, 839, 837, 831, 830, 835)),
    (1174., (1089, 1106, 1126, 1150, 1175, 1198, 1224, 1248, 1267, 1284),
     (835, 816, 804, 799, 800, 803, 809, 819, 832, 842),
     (835, 832, 835, 838, 839, 838, 836, 837, 841, 842)),
)


def EyePixel(x, z, side):
    return CONTOURS[side][0] + (x - EYES[side]) / MM_PER_PIXEL, 810. - (z - PUPIL_HEIGHT) / MM_PER_PIXEL


def AddEyes(geometry, names):
    points, normals, triangles, uv, weights, regions = geometry
    faceTris = triangles[regions[triangles[:, 0]] == 1]
    tree = BVHTree.FromPolygons(points.tolist(), faceTris.tolist(), all_triangles=True)
    def Surface(x, z):
        hit, _, _, _ = tree.ray_cast((x, -.3, z), (0, 1, 0), .42)
        if hit is None:
            raise ValueError("Eye contour left the face")
        return float(hit.y)

    newPoints, newNormals, newTriangles, newRegions = [], [], [], []
    keep = np.ones(len(triangles), dtype=bool)
    borders = []
    seamNormals = {}
    faceCenter = points[triangles].mean(1)
    for side, (pupil, knots, upper, lower) in enumerate(CONTOURS):
        cx = EYES[side]
        x0, x1 = cx + (np.array([knots[0], knots[-1]]) - pupil) * MM_PER_PIXEL
        half = (x1 - x0) / 2
        mid = (x0 + x1) / 2
        def Lids(x):
            pix = pupil + (x - cx) / MM_PER_PIXEL
            top = PUPIL_HEIGHT + (810 - TraceCurve(pix, knots, upper)) * MM_PER_PIXEL
            bottom = PUPIL_HEIGHT + (810 - TraceCurve(pix, knots, lower)) * MM_PER_PIXEL
            return top, bottom

        # Quadratic frontal section of the globe through the two measured canthi.
        # Use the shaft of the optical axis for the corneal crown.
        def EndDepth(x):
            top, bottom = Lids(x)
            return Surface(x, (top + bottom) / 2)
        profile = np.polyfit([-1, (cx-mid)/half, 1], [EndDepth(x0), Surface(cx, PUPIL_HEIGHT) - .00165, EndDepth(x1)], 2)
        def Globe(x, z):
            u = (x - mid) / half
            cornea = np.exp(-((x - cx)/.0056)**2 - ((z - PUPIL_HEIGHT)/.0060)**2)
            return np.polyval(profile, u) + (z-PUPIL_HEIGHT)**2/.027 - .00075 * cornea

        x, y, z = faceCenter.T
        top, bottom = Lids(x)
        within = ((x-mid)/.0275)**2 + ((z-PUPIL_HEIGHT)/.0156)**2 < 1
        cut = (regions[triangles[:,0]] == 1) & (y < -.019) & within
        outer = HoleLoop(points, triangles, cut)
        keep &= ~cut


        def Add(point, normal, region):
            newPoints.append(point)
            newNormals.append(normal / np.maximum(np.linalg.norm(normal), 1e-9))
            newRegions.append(region)
            return len(points) + len(newPoints) - 1

        def Quad(a, b, c, d):
            for ids in ((a, b, c), (a, c, d)):
                p, q, r = [np.asarray(newPoints[i - len(points)]) for i in ids]
                if np.cross(q-p,r-p)[1] > 0:
                    ids = ids[::-1]
                newTriangles.append(ids)

        # Concentric corneal, pupillary and limbal rings give both eyes real
        # geometry in the plain-clay and material-ID reviews. Hidden sclera
        # tucks beneath the lid, including at the tear duct.
        def OpticalSurface(x,z):
            u=(x-cx)/.00517
            v=(z-PUPIL_HEIGHT)/.00517
            radius=np.hypot(u,v)
            top,bottom=Lids(x)
            hidden=max(z-top,bottom-z,0.)
            return (Globe(x,z) + .0036*Smooth(.0004,.0044,hidden)
                    - .00038*np.exp(-((radius/.84)**4)) + .00013*np.exp(-((radius-.97)/.13)**2))

        def EyePoint(x,z):
            d=.000055
            normal=np.array([(OpticalSurface(x+d,z)-OpticalSurface(x-d,z))/(2*d),-1.,
                             (OpticalSurface(x,z+d)-OpticalSurface(x,z-d))/(2*d)])
            return Add((x,OpticalSurface(x,z),z),normal,EYE)

        pole=EyePoint(cx,PUPIL_HEIGHT)
        disc=[]
        for radius in (.00105,.00205,.0034,.00465,.00517,.00555,.00675):
            ring=[]
            for a in np.arange(64)*np.pi/32:
                ring.append(EyePoint(cx+radius*np.cos(a),PUPIL_HEIGHT+radius*np.sin(a)))
            disc.append(ring)
        for scale in (.32,.67,1.):
            ring=[]
            for a in np.arange(64)*np.pi/32:
                xInner=cx+.00675*np.cos(a)
                zInner=PUPIL_HEIGHT+.00675*np.sin(a)
                xOuter=mid+(half+.00275)*np.cos(a)
                zOuter=PUPIL_HEIGHT+.0090*np.sin(a)
                ring.append(EyePoint(xInner*(1-scale)+xOuter*scale,zInner*(1-scale)+zOuter*scale))
            disc.append(ring)
        for i in range(64):
            newTriangles.append((pole,disc[0][i],disc[0][(i+1)%64]))
        for a,b in zip(disc,disc[1:]):
            for i in range(64):
                j=(i+1)%64
                Quad(a[i],b[i],b[j],a[j])

        angle = np.arange(96) * (2 * np.pi / 96)
        boundaryX = mid + half*np.cos(angle)
        zTop, zBottom = Lids(boundaryX)
        boundaryZ = np.where(np.sin(angle)>=0, zTop, zBottom)
        rings = []
        for step in (0., .09, .18, .33, .51, .70, .86, 1.):
            row = []
            for a,x,z in zip(angle,boundaryX,boundaryZ):
                ox = x + .0060*np.cos(a)*step
                oz = z + .0057*np.sin(a)*step
                original = Surface(ox,oz)
                innerY = Globe(x,z) - (.00046 if np.sin(a)>0 else .00025)
                mix = step*(.60+.40*step)
                depth = innerY*(1-mix) + original*mix
                lowerBag = .00028 if np.sin(a)<0 else .00033
                depth -= lowerBag*np.sin(np.pi*step)**1.5 * abs(np.sin(a))**.9
                if np.sin(a)>0:
                    depth += .00042*np.exp(-((step-.66)/.15)**2)*abs(np.sin(a))
                row.append(Add((ox,depth,oz), np.array((0,-1.,0)), LID))
            rings.append(row)
        borders.append((outer,rings[-1],mid,PUPIL_HEIGHT,.0285,.0182))
        for i in rings[-1]:
            xx,_,zz = newPoints[i-len(points)]
            seamNormals[i-len(points)] = InterpolatedNormal(tree,faceTris,points,normals,xx,zz)
        for a,b in zip(rings,rings[1:]):
            for i in range(len(a)):
                j=(i+1)%len(a)
                Quad(a[i],a[j],b[j],b[i])

    added = np.array(newPoints)
    indices = np.array(newTriangles, dtype='i4')
    local = indices - len(points)
    computed = np.zeros_like(added)
    p, q, r = added[local].transpose(1,0,2)
    faceNormals = np.cross(q-p,r-p)
    for vertex in local.T:
        np.add.at(computed, vertex, faceNormals)
    computed /= np.maximum(np.linalg.norm(computed,axis=1,keepdims=True),1e-10)
    lid = np.array(newRegions)==LID
    newNormals = np.asarray(newNormals)
    newNormals[lid] = computed[lid]
    for i,n in seamNormals.items():
        newNormals[i] = n
    for outer,inner,*_ in borders:
        allPoints=np.concatenate((points,added))
        allNormals=np.concatenate((normals,newNormals))
        skinPoints,skinNormals,bridge=JoinSurface(allPoints,allNormals,outer,inner,faceTris,tree)
        added=np.concatenate((added,skinPoints))
        newNormals=np.concatenate((newNormals,skinNormals))
        newRegions.extend([LID]*len(skinPoints))
        indices=np.concatenate((indices,bridge))
    extraWeights = ProjectedWeights(tree,faceTris,points,weights,added)
    ocular=np.asarray(newRegions)==EYE
    for cx in EYES:
        which=ocular & (abs(added[:,0]-cx)<.026)
        local=extraWeights[which].mean(0)
        extraWeights[which]=local/local.sum()
    return (np.concatenate((points,added)), np.concatenate((normals,newNormals)),
            np.concatenate((triangles[keep],indices)), np.concatenate((uv[keep],np.zeros((len(indices),3,2)))),
            np.concatenate((weights,extraWeights)),np.concatenate((regions,np.asarray(newRegions,dtype='u1'))))
