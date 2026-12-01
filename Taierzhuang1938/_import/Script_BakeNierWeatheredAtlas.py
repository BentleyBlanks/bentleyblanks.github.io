"""Bake the reference finish in Nier's original UVs, using metre-scale surface coordinates."""

import argparse
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from Script_NierPortrait import NierPortrait
from scipy.ndimage import map_coordinates
from scipy.sparse import coo_array
from scipy.sparse.csgraph import connected_components


SIZE = 4096
LUMA = np.array([.2126, .7152, .0722], np.float32)
EXTRA = 255
COAT_STITCHES = (
    ((.039, 1.064), (-.026, 1.021), (-.096, .948), (-.114, .858), (-.120, .779), (-.156, .652)),
    ((.048, 1.014), (.056, .922), (.064, .807), (.075, .715), (.086, .625)),
)
KNEE_PATCH = ((-.145, .400), (-.077, .395), (-.083, .325), (-.114, .309), (-.148, .326), (-.145, .400))
ASIDE_PATCH = ((-.072, .776), (-.046, .783), (-.041, .749), (-.063, .737), (-.079, .749), (-.072, .776))


def Smooth(lo, hi, value):
    mix = np.clip((value-lo) / (hi-lo), 0, 1)
    return mix * mix * (3 - 2 * mix)


def Bell(value, center, width):
    return np.exp(-((value-center) / width) ** 2)


def Mix(first, second, amount):
    if first.ndim > amount.ndim:
        amount = amount[:, None]
    return first + (second - first) * amount


def ReadRgb(file):
    with Image.open(file) as image:
        return np.asarray(image.convert('RGB'), dtype=np.float32) / 255


def Filter(image, radius):
    return cv2.GaussianBlur(image, (0, 0), sigmaX=radius, sigmaY=radius, borderType=cv2.BORDER_REFLECT)


class Portrait:
    def __init__(self, path, radius):
        photo = ReadRgb(path)
        foreground = (photo.min(axis=2) < .72) | (np.ptp(photo, axis=2) > .14)
        canvas = np.pad((~foreground).astype(np.uint8),1,constant_values=1)
        cv2.floodFill(canvas,None,(0,0),2,flags=8)
        foreground = canvas[1:-1,1:-1] != 2
        self.edge = cv2.distanceTransform(foreground.astype(np.uint8), cv2.DIST_L2, cv2.DIST_MASK_PRECISE)
        # Fill the white stage from its nearest subject pixel before filtering.
        # Otherwise a white halo enters the appearance at narrow frayed edges.
        _, labels = cv2.distanceTransformWithLabels((~foreground).astype(np.uint8), cv2.DIST_L2, 5,
                                                     labelType=cv2.DIST_LABEL_PIXEL)
        nearest = np.zeros((labels.max()+1, 3), np.float32)
        nearest[labels[foreground]] = photo[foreground]
        self.photo = nearest[labels]
        self.detail = np.clip(self.photo - Filter(self.photo, radius), -.22, .22)

    def Sample(self, x, y):
        pixels = (y, x)
        def Read(image):
            return np.stack([map_coordinates(channel, pixels, order=1, mode='nearest', prefilter=False)
                             for channel in np.moveaxis(image, -1, 0)], axis=1)
        edge = map_coordinates(self.edge, pixels, order=1, mode='constant', cval=0, prefilter=False)
        return Read(self.photo), Read(self.detail), Smooth(3, 19, edge)


class Cotton:
    def __init__(self, path):
        # Keep the yarn and small slubs. Remove illumination and make the
        # opposing edges periodic before sampling in rest-space metres.
        photo = ReadRgb(path)
        margin = (min(photo.shape[:2]) - 1024) // 2
        self.tile = photo[margin:margin+1024,margin:margin+1024].copy()
        self.tile -= Filter(self.tile, 23)
        for axis in (0, 1):
            edge = np.moveaxis(self.tile,axis,0)
            for row in range(17):
                strength = .5*(1-row/17)**2
                first,last = edge[row].copy(),edge[-row-1].copy()
                edge[row] = first+(last-first)*strength
                edge[-row-1] = last+(first-last)*strength
        self.tile = np.clip(self.tile,-.185,.185)

    def Surface(self, points, normals):
        influence = np.abs(normals)**7
        influence /= np.maximum(influence.sum(axis=1)[:,None],1e-8)
        material = np.zeros_like(points)
        for axis, (first, second) in enumerate(((2,1),(0,2),(0,1))):
            u,v = points[:,[first,second]].T
            # A tenth of a metre per swatch. The slight shear follows cloth
            # around each fold without linking the direction to UV islands.
            p = 10240*(u + .0015*np.sin(v*97+u*33)) + axis*398
            q = 10240*(v + .0013*np.sin(u*111-v*21)) + axis*617
            yarn = np.stack([map_coordinates(channel,(q,p),order=1,mode='grid-wrap',prefilter=False)
                             for channel in np.moveaxis(self.tile,-1,0)],axis=1)
            material += yarn*influence[:,axis,None]
        return material

def Noise(points, frequency, salt):
    point = points * frequency
    base = np.floor(point)
    ix, iy, iz = base.astype(np.int32).astype(np.uint32).T
    wx, wy, wz = (point - base).T
    weights = [Smooth(0, 1, weight) for weight in (wx, wy, wz)]
    result = np.zeros(len(points), np.float32)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                key = ((ix+dx)*374761393 ^ (iy+dy)*668265263 ^ (iz+dz)*2246822519
                       ^ np.uint32(salt*2654435761 & 0xffffffff))
                key = (key ^ (key >> 13))*1274126177
                sample = ((key ^ (key >> 16)) & 0xffff).astype(np.float32) / 65535
                for pick, weight in zip((dx, dy, dz), weights):
                    sample *= weight if pick else 1 - weight
                result += sample
    return result


def RepackUv(surface):
    """Keep the source charts and give the padded garments more atlas area."""
    uv = surface['layout'] * SIZE
    triangles = surface['triangles']
    regions = surface['regions']
    points = surface['original']
    feature = surface['anatomy']
    edges = np.vstack([triangles[:, [a,b]] for a,b in [(0,1),(1,2),(2,0)]])
    count, membership = connected_components(
        coo_array((np.ones(len(edges), np.uint8), edges.T), shape=(len(uv),len(uv))), directed=False)
    ordered = np.argsort(membership, kind='stable')
    islands = np.split(ordered, np.cumsum(np.bincount(membership, minlength=count))[:-1])
    scales = (2.10, .67, .64, .64, .60, .60)
    padding = 6
    rectangles = []
    for vertices in islands:
        source = uv[vertices]
        region = regions[vertices[0]]
        scale = scales[region]
        if region == 1:
            x,y,z = points[vertices].T
            onFeatures = (z > .056) & (np.abs(x) < .047) & (y > 1.118) & (y < 1.206)
            scale += .32*np.sqrt(np.mean(onFeatures))
            if np.any(feature[vertices]):
                scale = 1.45 if np.max(feature[vertices]) != 7 else .65
        start = source.min(axis=0)
        width, depth = np.ceil((source.max(axis=0)-start)*scale).astype(int) + (2*padding+1)
        rectangles.append((int(width),int(depth),vertices,(source-start)*scale))
    rectangles.sort(key=lambda item: (max(item[:2]),item[0]*item[1]), reverse=True)
    atlas = np.empty_like(uv)
    skyline = np.zeros((1,SIZE),np.float32)
    for width, depth, vertices, coordinates in rectangles:
        # Dilation yields the highest occupied row across each candidate span.
        placement = cv2.dilate(skyline,np.ones((1,width),np.uint8),anchor=(0,0))[0,:SIZE-width+1]
        x = int(np.argmin(placement))
        y = placement[x]
        if y+depth > SIZE:
            raise ValueError('Nier UV charts exceed the texture budget')
        skyline[0,x:x+width] = y+depth
        atlas[vertices] = coordinates + np.array([x+padding,y+padding])
    return atlas / SIZE


def Raster(surface, atlasUv):
    uv = atlasUv * SIZE - .5
    originalUv = surface['uv'] * SIZE - .5
    triangles = surface['triangles']
    region = surface['regions']
    anatomy = surface['anatomy']
    original, edited, normal = (surface[key] for key in ('original', 'points', 'normals'))
    parts = np.full((SIZE,SIZE), EXTRA, dtype=np.uint8)
    tissue = np.zeros_like(parts)
    points = np.zeros((SIZE,SIZE,3), np.float32)
    newHeight = np.zeros((SIZE,SIZE), np.float32)
    normals = np.zeros_like(points)
    metric = np.zeros((SIZE,SIZE,2), np.float32)
    source = np.zeros_like(metric)
    portraitXY = np.zeros_like(metric)
    frontal = surface['portraitPoints']
    for ids in triangles:
        uvTri = uv[ids]
        low = np.maximum(np.ceil(uvTri.min(axis=0)).astype(int), 0)
        high = np.minimum(np.floor(uvTri.max(axis=0)).astype(int), SIZE - 1)
        if (high < low).any():
            continue
        origin, ab, ac = uvTri[0], uvTri[1]-uvTri[0], uvTri[2]-uvTri[0]
        det = ab[0]*ac[1] - ab[1]*ac[0]
        if abs(det) < 1e-9:
            continue
        u = np.arange(low[0], high[0]+1, dtype=np.float32)[None, :] - origin[0]
        v = np.arange(low[1], high[1]+1, dtype=np.float32)[:, None] - origin[1]
        b = (ac[1]*u - ac[0]*v) / det
        c = (ab[0]*v - ab[1]*u) / det
        a = 1 - b - c
        row, col = np.nonzero((a >= -1e-4) & (b >= -1e-4) & (c >= -1e-4))
        bary = np.stack((a[row,col], b[row,col], c[row,col]), axis=1)
        row, col = row + low[1], col + low[0]
        actual = edited[ids]
        edge1, edge2 = actual[1] - actual[0], actual[2] - actual[0]
        du = (ac[1]*edge1 - ab[1]*edge2) / det
        dv = (ab[0]*edge2 - ac[0]*edge1) / det
        parts[row,col] = region[ids[0]]
        tissue[row,col] = anatomy[ids[0]]
        points[row,col] = bary @ (actual if region[ids[0]] == 1 else original[ids])
        if region[ids[0]] == 1:
            portraitXY[row,col] = bary @ frontal[ids,:2]
        newHeight[row,col] = bary @ actual[:,1]
        normals[row,col] = bary @ normal[ids]
        metric[row,col] = np.clip([np.linalg.norm(du), np.linalg.norm(dv)], .00013, .0015)
        source[row,col] = bary @ originalUv[ids]
    return parts, points, newHeight, normals, metric, source, tissue, portraitXY


def Weave(points, normal):
    # A plain weave with alternating warp and weft. The larger, irregular
    # band is still readable through the publication mip chain.
    direction = np.abs(normal) ** 5
    direction /= np.maximum(direction.sum(axis=1)[:,None], 1e-9)
    thread = np.zeros(len(points), np.float32)
    for axis, (first, second) in enumerate(((2,1), (0,2), (0,1))):
        a, b = points[:, first], points[:, second]
        stretchA = a + .0016*np.sin(117*b+49*a) + .0005*np.sin(324*b+91*a)
        stretchB = b + .0012*np.sin(95*a-38*b) + .0004*np.sin(245*a+124*b)
        u, v = stretchA/.00116 + 17*axis, stretchB/.00136 + 9*axis
        warp = (.5+.5*np.cos(2*np.pi*u)) ** 3
        weft = (.5+.5*np.cos(2*np.pi*v)) ** 3
        over = .5+.5*np.cos(np.pi*(u+v))
        thread += direction[:,axis] * (warp*(.62+.38*over) + weft*(1-.38*over) - .48)
    return thread


def Stitch(x, y, path, pitch, width=.00072):
    distance = np.full(len(x), np.inf)
    lengthAtPoint = np.zeros(len(x))
    arc = 0
    for (ax, ay), (bx, by) in zip(path, path[1:]):
        dx, dy = bx-ax, by-ay
        length = np.hypot(dx,dy)
        p = np.clip(((x-ax)*dx+(y-ay)*dy) / length**2, 0, 1)
        dist = np.hypot(x-(ax+p*dx),y-(ay+p*dy))
        found = dist < distance
        distance[found] = dist[found]
        lengthAtPoint[found] = arc + p[found]*length
        arc += length
    groove = np.exp(-(distance/.00155)**2)
    dash = Smooth(-.23,.55,np.cos(lengthAtPoint * 2*np.pi / pitch + .35*np.sin(301*lengthAtPoint)))
    yarn = np.exp(-((distance/width)**2)) * dash
    return groove, yarn


def Cloth(base, points, height, normals, photos):
    x,y,z = points.T
    nx,_,nz = normals.T
    sx = 640 + x*(1280/2.49)
    sy = 360 + (.645-y)*(1280/2.49)
    front = Smooth(.20,.73,nz) * Smooth(.011,.055,z)
    back = Smooth(.19,.77,-nz) * Smooth(.006,.058,-z)
    collar = 1 - .73 * Smooth(.998,1.052,y) * (1-Smooth(.051,.075,np.abs(x)))
    # The rear and profile portraits have a braid *in front of* their cloth.
    # Keep that silhouette in the groom, leaving clean cotton underneath.
    braidGuard = 1 - Smooth(.837,.913,y) * (1-Smooth(.022,.048,np.abs(x)))
    sideGuard = 1 - Smooth(.854,.959,y) * (1-Smooth(-.094,-.068,z))
    frontalY = np.interp(sy, [122,150,172,202,236,276,319,346,376,395,434,479,505,537,588,601],
                        [212,284,355,450,550,706,824,942,1033,1100,1210,1310,1431,1504,1748,1795])
    wider = Smooth(.15,.42,np.abs(x)) * Smooth(.79,.96,y)
    frontalX = 1019 + (sx-640)*Mix(np.full_like(x,2.91),np.full_like(x,3.35),wider)
    faceColor, faceDetail, close = photos['body'].Sample(frontalX, frontalY)
    rearColor, rearDetail, rearClose = photos['back'].Sample(768-x/.00091,1743-height/.00091)
    sideColor, sideDetail, sideClose = photos['side'].Sample(761-z/.00092,1744-height/.00091)
    side = (.30 * Smooth(.34,.85,np.abs(nx)) * (1-np.maximum(front,back))
            * (1-Smooth(.15,.29,np.abs(x))) * sideClose * sideGuard)
    coating = Smooth(.50,.69,y)
    baseLuma = base @ LUMA
    paint = Mix(base, baseLuma[:,None] * Mix(np.full_like(base,[1.05,1.01,.96]),
                                           np.full_like(base,[.97,1.01,1.037]), coating), .23*np.ones(len(x)))
    # Keep the part's dyed colour and inherit photograph detail in registered
    # panels. Fade in back and side reads only where facing those photographs.
    for color, detail, weight in [(faceColor,faceDetail,front * close * .66 * collar),
                                  (rearColor,rearDetail,back * rearClose * .66 * braidGuard),
                                  (sideColor,sideDetail,side)]:
        matching = 1 - Smooth(.12,.29,np.abs((color @ LUMA)-baseLuma))
        paint = Mix(paint, color*.92 + detail*.12, weight * (.46 + .54*matching))

    grit = Noise(points, 232, 8)
    dustNoise = Noise(points, 61, 4)
    fibres = photos['cotton'].Surface(points,normals)
    yarn = fibres @ LUMA
    weave = Weave(points,normals) * (.72 + .28*Noise(points, 136, 3))
    corner = np.maximum(Smooth(.446,.491,np.abs(x)), 1-Smooth(.185,.235,y))
    dust = (.11*Smooth(.54,.81,dustNoise) + .11*corner) * (.55+.45*grit)
    paint = Mix(paint,np.full_like(paint,[.43,.380,.321]),dust)
    # Clay specks sit above the yarn. Keep them in loose patches and on
    # exposed edges, leaving large areas of dyed cotton clean enough to read.
    specks = Smooth(.69,.88,Noise(points,440,83)) * Smooth(.39,.73,dustNoise)
    specks *= .55+.23*corner+.12*front
    paint = Mix(paint,np.full_like(paint,[.62,.493,.357]),specks)
    paint += fibres*.93 + (weave*.007 + (grit-.5)*.014)[:,None]

    seam = np.zeros(len(x), np.float32)
    thread = np.zeros_like(seam)
    for path, pitch, weight in [(COAT_STITCHES[0],.0045,front), (COAT_STITCHES[1],.0046,front*.77),
                                (KNEE_PATCH,.0041,front*.85), (ASIDE_PATCH,.0043,back*.58)]:
        groove, yarn = Stitch(x,y,path,pitch)
        seam = np.maximum(seam,groove * weight)
        thread = np.maximum(thread,yarn * weight)

    # Fade stitches through the worn spots and add the exposed cotton where
    # the torn lip or hem already exists in the mesh.
    thread *= .36 + .64*Smooth(.20,.56,dustNoise)
    warmFibre = Smooth(.040,.126,base[:,0]-base[:,2]) * Smooth(.32,.47,baseLuma)
    damage = warmFibre * (1-.55*Smooth(.47,.65,baseLuma))
    torn = np.zeros_like(seam)
    for tx,ty,rx,ry in [(.236,1.018,.028,.017),(-.075,.705,.028,.018),
                        (.084,.830,.017,.018),(.112,.370,.028,.014)]:
        torn = np.maximum(torn, Bell(x,tx,rx)*Bell(y,ty,ry)*front)
    fuzz = np.clip(thread*.62 + damage*.24 + torn*damage*.45, 0, 1)
    paint *= (1-.10*seam-.086*torn*(1-damage))[:,None]
    paint = Mix(paint,np.full_like(paint,[.59,.483,.353]),fuzz)
    rough = .81 + .10*dustNoise + .08*damage + .048*thread + .21*yarn + .07*specks
    relief = .00122*yarn + weave*.000035 + (grit-.5)*.000042 + thread*.00035 - seam*.000091
    relief += torn * (damage*.00029 - (1-damage)*.00023)
    return paint, rough, relief, np.full(len(x), .53, np.float32)


def Extremities(base, points, normals, regions, photos):
    x,y,z = points.T
    hands = regions < 4
    skin = np.maximum(hands, Smooth(.039,.085,y)*Smooth(.07,.158,base[:,0]-base[:,2]))
    skin = np.maximum(skin,Smooth(.079,.098,y))
    rx = 117 + (np.abs(x)-.467)*5100
    ry = 442 + z*6200
    hand, handDetail, valid = photos['hand'].Sample(rx,ry)
    dorsum = Smooth(.26,.85,normals[:,1])*valid*hands
    noise = Noise(points, 160, 21)
    smudge = Noise(points, 49, 20)
    pores = Smooth(.61,.86,Noise(points, 870, 22))
    dust = .17*Smooth(.40,.77,smudge) + .08*Smooth(.52,.82,noise)
    ankle = 1-hands
    shoeWear = (1-skin)*Smooth(.025,.116,z) * (.47+.53*noise)
    cloth = Weave(points,normals)
    color = Mix(base,hand*.94+handDetail*.39,.49*dorsum)
    color = Mix(color,np.full_like(color,[.44,.31,.218]),dust*skin*(.9+.2*ankle))
    # Foot V2 records the navy weave, the layered tan sole and toe abrasion.
    shoe, shoeDetail, validShoe = photos['foot'].Sample(460-(z-.035)*1740+(np.abs(x)-.115)*1170,
                                                       742-(y-.04)*3170-(z-.035)*1640)
    shoeFacing = Smooth(.27,.79,.70*normals[:,1]+.48*normals[:,2]+.37*np.abs(normals[:,0]))
    sole = (1-skin)*(1-Smooth(.005,.022,y))
    color = Mix(color,shoe*.93+shoeDetail*.50,.44*(1-skin)*shoeFacing*validShoe*(1-.82*sole))
    color += ((1-skin)*cloth*.025 + shoeWear*.018 - skin*pores*.015)[:,None]
    rough = (.65+.14*smudge)*skin + (.84+.08*noise)*(1-skin)
    relief = -skin*pores*.000037 + (.000079*cloth+.000078*(noise-.5))*(1-skin)
    strength = .40*skin + .61*(1-skin)
    return color, rough, relief, strength


def Encode(image):
    return np.clip(np.rint(image * 255), 0, 255).astype(np.uint8)


def Bake(work, refRoot, swatch):
    views, pieces = (refRoot / folder / '风尘与战损' for folder in ('三视图', '拆件图'))
    photos = {
        'face': Portrait(pieces / 'Ref_Nier_HeadBald_2K_Weathered_V2.png', 9),
        'body': Portrait(pieces / 'Ref_Nier_Body_2K_Weathered_V2.png', 6),
        'hand': Portrait(pieces / 'Ref_Nier_LeftHand_1K_Weathered_V2.png', 5),
        'foot': Portrait(pieces / 'Ref_Nier_LeftFoot_1K_Weathered_V2.png', 5),
        'back': Portrait(views / 'Character_Nier_Back_2K_3x4_Weathered_V7.png', 5),
        'side': Portrait(views / 'Character_Nier_Side_2K_3x4_Weathered_V7.png', 5),
        'cotton': Cotton(swatch),
    }
    face = NierPortrait(photos['face'],work,photos['side'])
    with np.load(work/'NierProduction.npz') as surface:
        atlasUv = RepackUv(surface)
        parts, points, height, normals, metric, source, tissue, portraitXY = Raster(surface, atlasUv)
    np.save(work/'NierAtlasUv.npy', atlasUv)
    current = ReadRgb(work/'NierBaseOriginal.webp')
    clothBase = Filter(current,2.6)
    oldNormal = Filter(ReadRgb(work/'NierNormalOriginal.webp'), .64)
    out = np.full((SIZE,SIZE,3), 96, np.uint8)
    rough = np.full((SIZE,SIZE), 223, np.uint8)
    relief = np.zeros((SIZE,SIZE), np.float32)
    normalWeight = np.zeros_like(relief)
    for part in range(3):
        mask = parts == part if part < 2 else ((parts >= 2) & (parts < EXTRA))
        rows, cols = np.nonzero(mask)
        for start in range(0,len(rows),500_000):
            row, col = rows[start:start+500_000], cols[start:start+500_000]
            p = points[row,col]
            n = normals[row,col]
            n /= np.maximum(1e-9,np.linalg.norm(n,axis=1,keepdims=True))
            s = source[row,col].T[::-1]
            color = np.stack([map_coordinates(channel,s,order=1,mode='nearest',prefilter=False)
                              for channel in np.moveaxis(current,-1,0)],axis=1)
            if part == 0:
                color = Mix(color,np.stack([map_coordinates(channel,s,order=1,mode='nearest',prefilter=False)
                                            for channel in np.moveaxis(clothBase,-1,0)],axis=1),.38*np.ones(len(color)))
                layers = Cloth(color,p,height[row,col],n,photos)
            elif part == 1:
                layers = face.Shade(color,p,n,tissue[row,col],portraitXY[row,col])
            else:
                layers = Extremities(color,p,n,parts[row,col],photos)
            color, gloss, relief[row,col], normalWeight[row,col] = layers
            out[row,col] = Encode(color)
            rough[row,col] = Encode(gloss)
        print('Shaded', len(rows), 'texels in part', part, flush=True)

    active = parts != EXTRA
    hole = (~active).astype(np.uint8)
    distance, labels = cv2.distanceTransformWithLabels(hole, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL)
    # Do not use zero height on the other side of an island boundary when
    # taking derivatives. Dilation also gives a bleed-safe compressed mip.
    nearestRow, nearestCol = np.nonzero(active)
    index = np.zeros(labels.max()+1, np.int32)
    index[labels[active]] = np.arange(len(nearestRow))
    rows, cols = np.nonzero((distance > 0) & (distance <= 6))
    nearest = index[labels[rows,cols]]
    nearTuple = (nearestRow[nearest], nearestCol[nearest])
    relief[rows,cols] = relief[nearTuple]
    out[rows,cols] = out[nearTuple]
    rough[rows,cols] = rough[nearTuple]
    normal = np.full_like(out, (128,128,255))
    finalRows, finalCols = nearestRow, nearestCol
    # Differences along image x and y become tangent -X and +Y.
    gy,gx = np.gradient(relief)
    for start in range(0,len(finalRows),700_000):
        row, col = finalRows[start:start+700_000], finalCols[start:start+700_000]
        dx = -gx[row,col] / metric[row,col,0]
        dy = gy[row,col] / metric[row,col,1]
        s = source[row,col].T[::-1]
        vector = np.stack([map_coordinates(channel,s,order=1,mode='nearest',prefilter=False)
                           for channel in np.moveaxis(oldNormal,-1,0)],axis=1) * 2 - 1
        vector[:,:2] *= normalWeight[row,col,None]
        vector[:,0] += np.clip(dx,-.54,.54)
        vector[:,1] += np.clip(dy,-.54,.54)
        vector[:,2] = np.maximum(.56,vector[:,2])
        vector /= np.maximum(1e-9,np.linalg.norm(vector,axis=1,keepdims=True))
        normal[row,col] = Encode(.5+.5*vector)
    normal[rows,cols] = normal[nearTuple]
    specular = np.where(tissue==3,43,np.where(tissue==6,162,255)).astype(np.uint8)
    specular[rows,cols] = specular[nearTuple]
    orm = np.stack((np.full_like(rough,255),rough,np.zeros_like(rough),specular),axis=2)
    for name,img in [('BaseColor',out),('Roughness',orm),('Normal',normal)]:
        Image.fromarray(img).save(work/f'Texture_Nier_{name}.png',compress_level=4)


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('work', type=Path)
    args.add_argument('references', type=Path)
    args.add_argument('swatch', type=Path)
    options = args.parse_args()
    Bake(options.work, options.references, options.swatch)
