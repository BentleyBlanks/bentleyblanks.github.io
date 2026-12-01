"""Bake Old Geng's dust, cotton, dry skin and straw into the production atlas."""

from pathlib import Path
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

from Script_BakeDongguaAtlas import AddClothRidgeWear, LUMA, Noise, RasterSurface, ReadWeave, Smooth, Weave

from Script_BakeOldGengPortrait import BakePortrait, GUIDE

CLOTH, FACE, LEFT_HAND, RIGHT_HAND, LEFT_FOOT, RIGHT_FOOT = range(6)


def ReadAtlas(file, size):
    width = GUIDE['sourceWidth']
    with Image.open(file) as image:
        source = np.array(image.convert('RGB').resize((width,size),Image.Resampling.LANCZOS),dtype=np.uint8)
    return np.pad(source,((0,0),(0,size-width),(0,0)),mode='edge')


def Cloth(points, normals, color, weave, shoe):
    x, y, z = points.T
    broad = Noise(points, 13, 71)
    dust = Noise(points, 44, 230)
    cotton = Weave(weave, points, normals, rotation=.18 if shoe else -.04, scale=13400 if shoe else 10300)
    raisedYarn = Smooth(-.042,.047,cotton)
    warm = np.array([.632, .546, .430], np.float32)
    value = color @ LUMA
    exposed = Smooth(.19, .66, value) * Smooth(.24, .8, broad)
    deepFolds = Smooth(.16, .43, value)
    if shoe:
        rough = .886 + .057*dust + .036*raisedYarn
        dustAmount = (.035+.085*exposed) + .075*(1-Smooth(.007,.081,z))
        color *= .82 + .18*deepFolds[:, None]
        color += (warm-color)*dustAmount[:, None]
        fiberHeight = .00048
    else:
        # Dust belongs on thread and raised folds, not equally across creases.
        rough = .826 + .112*exposed + .039*raisedYarn + .022*broad
        color *= (.77 + .18*deepFolds)[:,None]
        dustAmount = (.009+.093*exposed)*Smooth(.22,.73,dust)*(.65+.52*raisedYarn)
        color += (warm-color)*dustAmount[:,None]
        dye = np.array([.287,.277,.254])
        color += (dye-color)*(.12*(1-exposed)*Smooth(.20,.38,value))[:,None]
        fiberHeight = .00086
    yarnContrast = .48 if shoe else .69
    color += (cotton*yarnContrast+(.016*dust-.008))[:,None]*np.array([1,.94,.86])
    return color, rough, cotton*fiberHeight


def BackTears(points, normals, color, height):
    x,y,z = points.T
    back = Smooth(.25,.69,normals[:,1]) * Smooth(.017,.056,y)
    wool = Noise(points, 860, 201)
    grain = Noise(points, 214, 63)
    # Wear where the back of each elbow contacts a rough surface. Two
    # smaller openings on the coat and lower trousers expose the lining.
    scars = ((-.519, 1.357, .053, .018, -.23), (.539, 1.365, .054, .018, .19),
             (-.151,.883,.048,.010,.19), (.161,1.050,.035,.007,-.39),
             (-.108,.459,.043,.016,.24), (.138,.500,.050,.016,-.20))
    lining = np.array([.438,.363,.285])
    thread = np.array([.585,.495,.372])
    oxide = np.array([.113,.092,.069])
    for cx,cz,rx,rz,angle in scars:
        cosine,sine = np.cos(angle),np.sin(angle)
        px,pz=x-cx,z-cz
        u,v=(px*cosine+pz*sine)/rx, (pz*cosine-px*sine)/rz
        turn=np.arctan2(v,u)
        border=1-np.hypot(u,v)
        border+=.092*np.sin(9*turn)+.046*np.sin(16*turn+1.6)+.09*(grain-.5)
        body=Smooth(.013,.31,border)*back
        shadow=np.exp(-((border-.16)/.20)**2)*back*(.52+.35*Smooth(-.7,.72,v))
        broken=Smooth(.28,.65,wool)*(.75+.25*np.sin(34*u+7*v))
        rim=np.exp(-(border/.118)**2)*back*(.37+.57*broken)
        tuft=lining[None,:]*(.82+.21*grain[:,None]+.16*wool[:,None])
        color += (tuft-color)*(.94*body)[:,None]
        color += (oxide-color)*(.47*shadow)[:,None]
        color += (thread-color)*(.89*rim)[:,None]
        height += -.00078*body + .00040*rim


def Skin(points, normals, color, hand):
    x, y, z = points.T
    xy = abs(x)
    mottling = Noise(points, 72, 390)
    dust = Noise(points, 211, 36)
    follicle = Noise(points, 1650, 81)
    pores = (Smooth(.19,.63,follicle)-.5)*.000048
    pigment = Smooth(.19,.53,mottling) * Smooth(.2,.68,dust)
    color *= np.array([.86,.84,.81], np.float32)
    # Diffuse pigmentation and wear remain below the relief normals.
    color += ((pigment-.36) * (.096 if hand else .068))[:, None] * np.array([.82,.73,.52])
    darkSpots = Smooth(.58,.91,dust)*Smooth(.31,.67,mottling)
    color -= (.044*darkSpots)[:,None]*np.array([.83,.92,1.13])
    dry = .80 + .106*Smooth(.15,.86,mottling) + .042*dust
    if hand:
        # Faint, tapering veins sit on the back of the hand and stop at the
        # knuckles. Thin, rough raised ridges read as older skin when gripping.
        t = xy-.792
        dorsal = Smooth(.30,.86,normals[:,2]) * Smooth(.755,.793,xy) * (1-Smooth(.850,.885,xy))
        vein = np.exp(-((y-.006+.30*t+.006*np.sin(61*t))/.0037)**2)
        vein += .55*np.exp(-((y+.023-.12*t-.006*np.sin(92*t))/.0031)**2)
        tendon = dorsal * vein
        color += (.046*tendon)[:,None] * np.array([-.87,-.37,.22])
        pores += .00010*tendon
        return color, dry, pores

    front = 1 - Smooth(-.083,-.047,y)
    eye = Smooth(.015,.022,xy)*(1-Smooth(.054,.062,xy))
    browShade = np.exp(-((z-1.718)/.0087)**2-((xy-.034)/.028)**2)*front
    color += (.039*browShade*(1-Smooth(.16,.35,color@LUMA)))[:,None]
    nose = np.exp(-(x/.020)**2-((z-1.670)/.027)**2)*front
    eyelid = np.exp(-((z-1.690)/.0070)**2)*eye*front
    cheek = np.exp(-((xy-.062)/.027)**2-((z-1.658)/.027)**2)*front
    color += (.043*eyelid + .038*nose + .025*cheek)[:,None]*np.array([.73,-.11,-.26])
    dry = dry - .087*nose - .028*eyelid
    dry += .022*front*np.exp(-((z-1.729)/.027)**2)
    return color, dry, pores


def Bake(folder, weaveFile, portrait):
    surface = np.load(folder/'Surface.npz')
    original = dict(points=surface['donorCoords'],normals=surface['donorNormals'],triangles=surface['donorTriangles'],
                    region=surface['donorRegions'],uv=surface['donorUv'])
    regions, points, normal, metric = RasterSurface(original)
    del original
    size = regions.shape[0]
    color = ReadAtlas(folder/'SourceBaseColor.image', size)
    nrm = ReadAtlas(folder/'SourceNormal.image', size)
    orm = ReadAtlas(folder/'SourceOrm.image', size)
    weave = ReadWeave(weaveFile)
    rough = np.full((size, size), 235, np.uint8)
    height = np.zeros((size, size), np.float32)
    for i in range(6):
        rows, cols = (regions == i).nonzero()
        for start in range(0, len(rows), 500_000):
            r, c = rows[start:start+500_000], cols[start:start+500_000]
            pointsLocal = points[r,c]
            normalLocal = normal[r,c]
            normalLocal /= np.maximum(np.linalg.norm(normalLocal,axis=1,keepdims=True),.0001)
            albedo = color[r,c].astype(np.float32)/255
            if i == FACE or i in (LEFT_HAND, RIGHT_HAND):
                albedo, dry, depth = Skin(pointsLocal, normalLocal, albedo, i != FACE)
                if i==FACE:
                    # Shade each surface at its own position in the worn
                    # scan UV, including the underside of the nostril.
                    px = pointsLocal[:,0]*(1280/.46)+639.5
                    py = (1.675-pointsLocal[:,2])*(1280/.46)+359.5
                    side = np.where(px<640,-1.,1.)
                    dx = px-np.where(px<640,607.,673.)
                    dy = py-np.where(px<640,440.,439.)
                    opening = np.hypot((dx-side*.31*dy)/22.,(dy+side*.30*dx)/18.)
                    depthM = pointsLocal[:,1]-(-.122+.00065*dy+side*.00036*dx)
                    originalCavity = (1-Smooth(.165,.30,albedo@LUMA))
                    cavity = np.maximum(Smooth(.004,.012,depthM),originalCavity)* (1-Smooth(.82,1.42,opening))
                    cavity *= (1-Smooth(-.089,-.077,pointsLocal[:,1]))
                    albedo += (np.array([.096,.059,.045])-albedo)*cavity[:,None]
                    dry += (.948-dry)*cavity

            else:
                albedo, dry, depth = Cloth(pointsLocal, normalLocal, albedo, weave, i != CLOTH)
                if i == CLOTH:
                    BackTears(pointsLocal, normalLocal, albedo, depth)
                    AddClothRidgeWear(albedo, dry, nrm, r, c)
            color[r,c] = np.rint(np.clip(albedo,0,1)*255).astype(np.uint8)
            originalRoughness = orm[r,c,1].astype(np.float32)/255
            rough[r,c] = np.rint(np.clip(.80*dry+.20*originalRoughness,.32,.99)*255).astype(np.uint8)
            height[r,c] = depth
    del points, normal

    # Dilation prevents UV island edge colors or empty normal texels entering
    # upper mip levels. The nearest valid metric stays on the same island.
    occupied = regions != 255
    distance, nearest = ndimage.distance_transform_edt(~occupied, return_indices=True)
    missing = (distance <= 8) & ~occupied
    at = tuple(axis[missing] for axis in nearest)
    height[missing] = height[at]
    color[missing] = color[at]
    rough[missing] = rough[at]
    del distance, nearest
    du = (height[1:-1,2:]-height[1:-1,:-2])*.5
    dv = (height[2:,1:-1]-height[:-2,1:-1])*.5
    active = occupied[1:-1,1:-1]
    regionNormal = nrm[1:-1,1:-1]
    steps = metric[1:-1,1:-1][active]
    signed = regionNormal[active].astype(np.float32)/127.5-1
    kinds = regions[1:-1,1:-1][active]
    normalWeights = np.array([.64,.31,.74,.74,.83,.83])
    signed[:,:2] *= normalWeights[kinds,None]
    signed[:,0] -= np.clip(du[active]/steps[:,0],-.32,.32)
    signed[:,1] += np.clip(dv[active]/steps[:,1],-.32,.32)
    signed /= np.maximum(np.linalg.norm(signed,axis=1,keepdims=True),.001)
    regionNormal[active] = np.rint(np.clip(signed*.5+.5,0,1)*255).astype(np.uint8)
    nrm[missing] = nrm[at]
    roughImage = np.zeros_like(color)
    roughImage[:,:,0] = 255
    roughImage[:,:,1] = rough
    BakePortrait(color,nrm,roughImage,surface,portrait)
    for role, image in [('BaseColor', color), ('Normal', nrm), ('Orm', roughImage)]:
        Image.fromarray(image).save(folder/f'Texture_OldGeng{role}.png', compress_level=4)
    print('Atlas size:', size, 'covered texels:', np.count_nonzero(occupied))


if __name__ == '__main__':
    Bake(Path(sys.argv[1]), Path(sys.argv[2]), Path(sys.argv[3]))
