
"""Bake hand-authored Donggua materials in the character's bind space."""

import argparse
import json
from random import Random
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage


CLOTH, FACE, CAP, HAND_L, HAND_R, FOOT_L, FOOT_R = range(7)
UNUSED = 255
SIZE = 4096
LUMA = np.array([.2126, .7152, .0722], dtype=np.float32)
WARM_DUST = np.array([.453, .420, .369], dtype=np.float32)
YARN_DYE = np.array([.89, .97, 1.04], dtype=np.float32)
COTTON = np.array([.282, .304, .331], dtype=np.float32)
TROUSERS = np.array([.270, .291, .316], dtype=np.float32)
WRAPS = np.array([.304, .297, .277], dtype=np.float32)
CAP_COTTON = np.array([.263, .284, .312], dtype=np.float32)
BUTTONS = (
    (.002, 1.474, .011, .011), (-.002, 1.368, .011, .013),
    (.002, 1.234, .010, .011), (.001, 1.140, .011, .012), (.002, 1.052, .011, .012),
    (-.118, 1.348, .011, .013), (.115, 1.344, .011, .014),
    (-.148, 1.046, .011, .013), (.145, 1.043, .012, .013),
)
POCKET_STITCHES = (
    ((-.173, 1.330), (-.163, 1.242), (-.149, 1.230), (-.085, 1.228), (-.064, 1.237), (-.058, 1.335)),
    ((.048, 1.330), (.058, 1.247), (.075, 1.229), (.150, 1.229), (.163, 1.242), (.168, 1.335)),
    ((-.215, 1.040), (-.205, .919), (-.184, .901), (-.075, .900), (-.065, 1.042)),
    ((.075, 1.040), (.076, .905), (.096, .896), (.184, .901), (.203, 1.050)),
    ((-.024, .856), (-.021, 1.073), (-.023, 1.246), (-.024, 1.463)),
)


def Smooth(low, high, value):
    amount = np.clip((value - low) / (high - low), 0, 1)
    return amount * amount * (3 - 2 * amount)


def ReadRGB(file):
    with Image.open(file) as image:
        return np.array(image.convert('RGB'), dtype=np.uint8)


def Sample(image, u, v, mode='nearest'):
    return ndimage.map_coordinates(image, (v, u), order=1, mode=mode, prefilter=False)


def Noise(points, scale, seed):
    pos = points * scale
    floor = np.floor(pos)
    weight = (pos-floor).T
    weight = weight * weight * (3 - 2 * weight)
    ix, iy, iz = floor.astype(np.int32).astype(np.uint32).T
    salt = np.uint32(seed*2654435761 & 0xffffffff)
    value = np.zeros(len(points), dtype=np.float32)
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                code = (ix+dx)*374761393 ^ (iy+dy)*668265263 ^ (iz+dz)*2246822519 ^ salt
                code = (code ^ (code >> 13))*1274126177
                code = code ^ (code >> 16)
                sample = (code & 0x00ffffff).astype(np.float32) / 16777215
                value += sample * (weight[0] if dx else 1-weight[0]) * (weight[1] if dy else 1-weight[1]) * (weight[2] if dz else 1-weight[2])
    return value


def RasterSurface(geometry):
    triangles = geometry['triangles']
    uv = geometry['uv'].copy() * SIZE - .5
    uv[:, :, 1] = SIZE - 1 - uv[:, :, 1]
    pointData, normalData, groups = geometry['points'], geometry['normals'], geometry['region']
    regions = np.full((SIZE, SIZE), UNUSED, np.uint8)
    points = np.zeros((SIZE, SIZE, 3), np.float32)
    normals = np.zeros_like(points)
    metric = np.zeros((SIZE, SIZE, 2), np.float32)
    for i, uvTri in enumerate(uv):
        start, end = np.ceil(uvTri.min(0)).astype(int), np.floor(uvTri.max(0)).astype(int)
        x0, y0 = np.maximum(start, 0)
        x1, y1 = np.minimum(end, SIZE - 1)
        if x1 < x0 or y1 < y0:
            continue
        origin, u, v = uvTri[0], uvTri[1]-uvTri[0], uvTri[2]-uvTri[0]
        det = u[0]*v[1]-u[1]*v[0]
        if abs(det) < 1e-8:
            continue
        px = np.arange(x0, x1+1)[None, :] - origin[0]
        py = np.arange(y0, y1+1)[:, None] - origin[1]
        wb = (v[1]*px-v[0]*py) / det
        wc = (u[0]*py-u[1]*px) / det
        wa = 1 - wb - wc
        row, col = np.nonzero((wa >= -1e-4) & (wb >= -1e-4) & (wc >= -1e-4))
        if not len(row):
            continue
        bary = np.array([wa[row, col], wb[row, col], wc[row, col]], dtype=np.float32).T
        row, col = row+y0, col+x0
        indices = triangles[i]
        surface = pointData[indices]
        points[row, col] = bary @ surface
        normals[row, col] = bary @ normalData[indices]
        regions[row, col] = groups[indices[0]]
        d1, d2 = surface[1]-surface[0], surface[2]-surface[0]
        du = (v[1]*d1-u[1]*d2) / det
        dv = (u[0]*d2-v[0]*d1) / det
        metric[row, col] = np.clip([np.linalg.norm(du), np.linalg.norm(dv)], .00013, .0014)
    return regions, points, normals, metric


def ReadWeave(file):
    yarn = ReadRGB(file).astype(np.float32) @ LUMA / 255
    relief = yarn - ndimage.gaussian_filter(yarn, 12)
    for axis in range(2):
        tile = np.moveaxis(relief, axis, 0)
        for offset in range(24):
            weight = .5*(1-offset/24)**2
            low, high = tile[offset].copy(), tile[-offset-1].copy()
            tile[offset] = low + weight*(high-low)
            tile[-offset-1] = high + weight*(low-high)
    return np.clip(relief, -.17, .17)


def Weave(relief, points, normals, rotation=0, scale=9230):
    weight = np.abs(normals)**5
    weight /= np.maximum(weight.sum(axis=1)[:,None], 1e-5)
    detail = np.zeros(len(points), dtype=np.float32)
    cosAngle, sinAngle = np.cos(rotation), np.sin(rotation)
    for axis, (a,b) in enumerate(((1,2),(0,2),(0,1))):
        x0, y0 = points[:,a], points[:,b]
        x = x0*cosAngle-y0*sinAngle
        y = x0*sinAngle+y0*cosAngle
        u = scale*(x + .00069*np.sin(y*143+x*32)) + 271*axis
        v = scale*(y + .00062*np.sin(x*177-y*68)) + 431*axis
        detail += weight[:,axis] * Sample(relief,u,v,mode='grid-wrap')
    return detail


def StitchLine(x, y, path, pitch=.0047):
    seam = np.zeros(len(x), dtype=np.float32)
    thread = np.zeros_like(seam)
    passed = 0
    for start, end in zip(path, path[1:]):
        ax, ay = start
        bx, by = end
        dx, dy = bx-ax, by-ay
        length = float(np.hypot(dx,dy))
        u = np.clip(((x-ax)*dx+(y-ay)*dy)/(length*length),0,1)
        distance = np.hypot(x-(ax+u*dx),y-(ay+u*dy))
        edge = np.exp(-(distance/.00165)**2)
        along = passed+u*length
        dash = Smooth(.30,.77,np.cos(along*2*np.pi/pitch + .31*np.sin(along*185)))
        seam = np.maximum(seam, edge)
        thread = np.maximum(thread, np.exp(-(distance/.00080)**2)*dash)
        passed += length
    return seam, thread


def Patch(x, y, cx, cy, halfX, halfY, direction, facing):
    px, py = x-cx, y-cy
    cosAngle, sinAngle = np.cos(direction), np.sin(direction)
    s, t = px*cosAngle+py*sinAngle, py*cosAngle-px*sinAngle
    irregular = .00072*np.sin(352*s+422*t)+.00063*np.sin(529*s-119*t)
    a, b = abs(s)-halfX+irregular, abs(t)-halfY-.46*irregular
    nearest = np.maximum(a,b)
    layer = (1-Smooth(-.0014,.0016,nearest))*facing
    seam = np.exp(-((nearest+.0010)/.00175)**2)*facing
    along = np.where(a>b,t,s)
    stitch = seam*Smooth(.37,.81,np.cos(along*1450+.49*np.sin(208*along)))
    return layer, seam, stitch


def ButtonMaterial(color, roughness, height, points, front, buttons):
    x, _, z = points.T
    for px, pz, rx, rz in buttons:
        lx, lz = (x-px)/rx, (z-pz)/rz
        radius = np.hypot(lx,lz)
        cover = (1-Smooth(.86,1.04,radius))*front
        rim = np.exp(-((radius-.76)/.08)**2)
        holes = np.zeros(len(x), dtype=np.float32)
        for a,b in ((-.24,-.21),(-.24,.21),(.24,-.21),(.24,.21)):
            holes += np.exp(-((lx-a)**2+(lz-b)**2)/.018)
        pigment = np.array([.154,.151,.133]) + (.057*rim-.083*holes)[:,None]
        color += (pigment-color)*cover[:,None]
        roughness += (.49+.13*rim-.12*holes-roughness)*cover
        height += (.00010*rim - .00016*holes - height)*cover



def Twill(relief, points, normal, rotation=0):
    weights = np.abs(normal)**6
    weights /= np.maximum(weights.sum(axis=1)[:,None], 1e-5)
    volume = np.zeros(len(points), np.float32)
    dye = np.zeros_like(volume)
    c, s = np.cos(rotation), np.sin(rotation)
    for axis, (a,b) in enumerate(((1,2),(0,2),(0,1))):
        u = c*points[:,a] - s*points[:,b]
        v = s*points[:,a] + c*points[:,b]
        u += .00022*np.sin(v*82 + axis)
        v += .00018*np.sin(u*127 - axis)
        # Over two, under two, with consecutive picks offset by one warp.
        x, y = u / .00109, v / .00094
        warp = np.exp(-((x - np.floor(x) - .5) / .35)**2)
        pick = np.exp(-((y - np.floor(y) - .5) / .34)**2)
        phase = np.sin((y - x)*np.pi/2 + .15)
        raised = Smooth(-.48,.48,phase)
        profile = raised*warp + (1-raised)*pick
        grain = Sample(relief, u*10800 + 191*axis, v*10800 + 317*axis, mode='grid-wrap')
        volume += weights[:,axis]*(.75*(profile-.67)+1.26*grain)
        dye += weights[:,axis]*(.052*(profile-.60)+.45*grain)
    return volume,dye


def Fabric(points, normal, region, fabric):
    x,y,z = points.T
    front = Smooth(.066,.102,-y)*Smooth(.22,.64,-normal[:,1])
    facingUp = Smooth(.08,.72,normal[:,2])
    side = Smooth(.29,.87,np.abs(normal[:,0]))
    isCrown = Smooth(1.757,1.799,z)*facingUp
    clothFace = np.clip(Smooth(.1,.52,abs(normal[:,1]))+.45*facingUp,0,1)
    knit = Noise(points, 132,84)
    bleaching = Noise(points*np.array([.60,1.54,1.95]),67,43)
    particles = Noise(points*np.array([.91,1.03,.87]),730,31)
    pills = Smooth(.58,.86,Noise(points*np.array([.47,2.26,1.80]),178,27))*Smooth(.42,.71,knit)
    diffuseFade = .043*(bleaching-.50) + .028*(knit-.50)
    edge = np.zeros(len(x),np.float32)
    stitching = np.zeros_like(edge)
    panels = np.zeros_like(edge)

    if region == CAP:
        color = np.broadcast_to(CAP_COTTON,(len(x),3)).copy()
        band = z-(1.736-.38*(y+.106))
        darkBand = (1-Smooth(.013,.023,np.abs(band)))*Smooth(.24,.67,1-np.abs(normal[:,2]))
        color *= 1-.115*darkBand[:,None]
        bandStitch = np.exp(-((np.abs(band)-.018)/.0013)**2)*darkBand
        clock = np.arctan2(x-.003,y-.012)
        edge = np.maximum(edge,bandStitch)
        stitching = np.maximum(stitching,bandStitch*Smooth(.4,.83,np.cos(139*clock+.46*np.sin(23*clock))))
        # The old cap is panelled cloth, with a differently dyed hand repair.
        for a,b,face,cx,cy,rx,ry,angle in ((y,z,side,.052,1.755,.035,.025,-.39),
                (x,y,isCrown,-.040,-.017,.033,.038,.37),(y,z,.75*side,-.057,1.785,.018,.025,.24)):
            panel, rim, yarn = Patch(a,b,cx,cy,rx,ry,angle,face)
            panels = np.maximum(panels,panel)
            edge = np.maximum(edge,rim)
            stitching = np.maximum(stitching,yarn)
        bill = (1-Smooth(1.731,1.755,z))*Smooth(.103,.145,-y)
        rail = np.exp(-((y+.136-.28*(x-.003)**2)/.00165)**2)*bill
        edge = np.maximum(edge,rail*.77)
        stitching = np.maximum(stitching,rail*Smooth(.16,.68,np.cos(x*1630)))
        exposure = .15*bill+.065*isCrown
        buttons = ((.009,1.799,.012,.013),)
    else:
        color = np.broadcast_to(COTTON,(len(x),3)).copy()
        color += (TROUSERS-color)*(1-Smooth(.810,.850,z))[:,None]
        color += (WRAPS-color)*(1-Smooth(.389,.436,z))[:,None]
        for px,pz,rx,rz,angle in ((-.162,.546,.042,.049,.07),(.155,.535,.043,.057,-.06),
                                     (.520,1.420,.045,.039,-.075)):
            panel,rim,yarn = Patch(x,z,px,pz,rx,rz,angle,front)
            panels = np.maximum(panels,panel)
            edge = np.maximum(edge,rim)
            stitching = np.maximum(stitching,yarn)
        for chain in POCKET_STITCHES:
            rim,yarn = StitchLine(x,z,chain)
            edge = np.maximum(edge,rim*front*.83)
            stitching = np.maximum(stitching,yarn*front*.88)
        for px,pz in ((-.108,1.370),(.109,1.371),(-.139,1.063),(.146,1.064)):
            flap = ((px-.064,pz-.006),(px-.020,pz-.009),(px,pz-.014),(px+.023,pz-.009),(px+.065,pz-.005))
            rim,yarn = StitchLine(x,z,flap)
            edge = np.maximum(edge,rim*front*.72)
            stitching = np.maximum(stitching,yarn*front*.96)
        label, rim, yarn = Patch(x,z,.115,1.413,.035,.019,.025,front)
        color += (np.array([.555,.523,.476])-color)*label[:,None]*.82
        edge = np.maximum(edge,rim*.72)
        stitching = np.maximum(stitching,yarn*.76)
        shoulderSeam = np.exp(-((np.abs(x)-.233-.37*(z-1.48))/.0038)**2)*Smooth(1.386,1.470,z)
        cuff = np.exp(-((np.abs(x)-.717)/.0070)**2)*Smooth(1.25,1.37,z)
        edge = np.maximum(edge,np.maximum(shoulderSeam*.74,cuff*.62))
        stitching = np.maximum(stitching,shoulderSeam*Smooth(.3,.80,np.sin((z+.24*y)*1980))*.65)
        hem = np.exp(-((z-.865)/.0088)**2)*Smooth(.093,.140,np.abs(y))
        knee = np.exp(-((z-.542)/.078)**2)*Smooth(.048,.116,np.abs(x))
        exposure = .10*knee*clothFace+.15*hem+.15*cuff+.10*shoulderSeam
        buttons = BUTTONS

    panelDye=np.array([.326,.329,.327]) if region==CAP else np.array([.268,.283,.303])
    color += (panelDye-color)*panels[:,None]*.63
    loft, warpDye = Twill(fabric,points,normal)
    redirected = np.clip(panels + Smooth(.26,.40,np.abs(x))*Smooth(1.25,1.38,z),0,1)
    rotated = redirected > .005
    rotary, rotaryDye = Twill(fabric,points[rotated]-np.array([.015,.028,.134]),normal[rotated],1.16)
    loft[rotated] += (rotary-loft[rotated])*redirected[rotated]
    warpDye[rotated] += (rotaryDye-warpDye[rotated])*redirected[rotated]
    # Silt collects on the turned edges and frayed fibers. The exposed fabric
    # only receives separate sparse grains and abrasion within the weave.
    flakes = Smooth(.65,.85,particles)*Smooth(.43,.76,knit)
    # Short bright grains follow a warp direction where the yarn is rubbed.
    strand = Smooth(.58,.87,Noise(points*np.array([.41,2.18,1.71]),186,23))
    along=Smooth(.39,.71,Noise(points*np.array([1.8,.83,1.3]),82,72))
    abrasion=strand*along*np.clip(.17+.82*edge+2.8*exposure,0,1)
    residue = np.clip((.022+.26*edge+exposure)*(.21+.79*Smooth(.37,.81,bleaching))*Smooth(.23,.72,particles),0,.24)
    retained = 1-.24*residue
    color += (warpDye*retained + diffuseFade + .026*pills + .020*edge)[:,None]*YARN_DYE
    color += (WARM_DUST-color)*residue[:,None]
    color += ((.031*flakes*(.24+.7*edge+2*exposure))[:,None])*np.array([1.0,.96,.92])
    color += stitching[:,None]*np.array([.136,.124,.107])
    color += abrasion[:,None]*np.array([.119,.110,.099])
    roughness = np.clip(.765 + .14*residue+.100*(knit-.50)+.053*loft+.065*edge, .64, .93)
    height = loft*.000165*retained + .000046*pills + .000196*edge + .000231*stitching + .000075*abrasion
    ButtonMaterial(color,roughness,height,points,front,buttons)
    return color,roughness,height


SKIN_TAN = np.array([.492,.361,.266], dtype=np.float32)
FOOT_STRAPS = (
    ((.1496,-.1080,.0376),(.1729,-.1093,.0464),(.1898,-.0958,.0474),(.2081,-.0845,.0469),
     (.2258,-.0699,.0404),(.2295,-.0417,.0222)),
    ((.1665,-.1069,.0482),(.1612,-.0826,.0526),(.1629,-.0669,.0600),(.1612,-.0513,.0696),
     (.1532,-.0297,.0746),(.1646,-.0269,.0856),(.1758,-.0200,.0882),(.1916,.0049,.0808),
     (.1845,.0621,.0483)),
    ((.1404,-.0130,.0904),(.1678,-.0231,.0897),(.1833,-.0162,.0767),(.1922,-.0083,.0622),
     (.2104,-.0154,.0465),(.2175,-.0127,.0290)),
    ((.1880,.0530,.0840),(.1786,.0773,.0633),(.1854,.0723,.0538),(.1914,.0644,.0462),(.1945,.0603,.0370)),
)
FINGERNAILS = (
    (.8659,.0834,.0074,.0047,.43), (.9015,.0550,.0085,.0047,.27),
    (.9168,.0229,.0092,.0050,.16), (.9057,-.0173,.0088,.0046,-.17),
    (.8258,-.0768,.0080,.0049,-.81),
)
TOENAILS = (
    (.1772,-.1376,.0082,.0077,-.56), (.1970,-.1316,.0068,.0054,-.67),
    (.2088,-.1257,.0059,.0045,-.74), (.2162,-.1075,.0048,.0043,-.79),
    (.2235,-.0928,.0047,.0039,-.87),
)


def Oval(x, y, cx, cy, width, height):
    return np.exp(-((x-cx)/width)**2-((y-cy)/height)**2)


def Paint(color, value, alpha):
    color += (value-color)*alpha[:,None]


def RenderBrows(color, rough, height, x, z, front):
    sites=np.flatnonzero((np.abs(x)>.014)&(np.abs(x)<.065)&(z>1.690)&(z<1.725)&(front>.05))
    if not len(sites):
        return
    sx=x[sites]
    sz=z[sites]
    bx=np.abs(sx-.001)
    t=np.clip((bx-.016)/.043,0,1)
    curve=1.7035+.0076*np.exp(-((t-.53)/.40)**2)-.0032*t
    mass=np.exp(-((sz-curve)/(.00180-.00061*t))**2)
    mass*=Smooth(.014,.023,bx)*(1-Smooth(.055,.066,bx))
    fibers=np.zeros(len(sites),dtype=np.float32)
    for side,seed in ((-1,39),(1,81)):
        rng=Random(seed)
        for index in range(92):
            along=np.clip((index+rng.uniform(-.8,.8))/92,0,1)
            root=.016 + .044*along
            upper=1.7035+.0076*np.exp(-((along-.53)/.40)**2)-.0032*along
            rootZ=upper+rng.uniform(-.0020,.0015)*(1-.36*along)
            endX=root+rng.uniform(.00036,.0037)*(.43+.62*along)
            endZ=rootZ+rng.uniform(.00084,.0033)*(1.06-.70*along)
            dx,dz=endX-root,endZ-rootZ
            f=np.clip(((bx-root)*dx+(sz-rootZ)*dz)/(dx*dx+dz*dz),0,1)
            distance=np.hypot(bx-(root+f*dx),sz-(rootZ+f*dz))
            radius=rng.uniform(.00009,.00026)*(1-.68*f)
            line=np.exp(-(distance/np.maximum(radius,1e-5))**2)
            fibers=np.maximum(fibers,line*(sx*side>0))
    coverage=np.clip((.50*mass+.56*fibers)*front[sites],0,.88)
    color[sites]+=(np.array([.160,.105,.071])-color[sites])*coverage[:,None]
    rough[sites]+=.10*coverage
    height[sites]+=.00007*fibers




FACE_GUIDE = json.loads((Path(__file__).parent/'Data_DongguaFace.json').read_text(encoding='utf8'))
FACE_FRAME = FACE_GUIDE['frame']
FACE_VIEW_SCALE = FACE_FRAME['width']/FACE_FRAME['orthoWidth']


def FaceCoordinates(points):
    x,_,z=points.T
    return x*FACE_VIEW_SCALE+FACE_FRAME['centerX'], (FACE_FRAME['heightM']-z)*FACE_VIEW_SCALE+FACE_FRAME['centerY']


def FacialPigment(color, rough, height, points, normal):
    x,y,z=points.T
    px,py=FaceCoordinates(points)
    front=Smooth(.042,.079,-y)*Smooth(.19,.54,-normal[:,1])
    for eye in FACE_GUIDE['eyes']:
        knots=eye['x']
        upper,lower=(np.interp(px,knots,eye[key]) for key in ('upper','lower'))
        frontLip=Smooth(knots[0],knots[0]+4,px)*(1-Smooth(knots[-1]-4,knots[-1],px))*front
        lash=np.exp(-((py-upper+.05)/.96)**2)*frontLip
        Paint(color,np.array([.302,.202,.163]),.22*lash)
        waterline=np.exp(-((py-lower-.45)/1.06)**2)*frontLip
        Paint(color,np.array([.473,.344,.291]),.22*waterline)
        rough+=(.49-rough)*waterline*.58

    RenderBrows(color,rough,height,x,z,front)
    lips=FACE_GUIDE['lips']
    top,closed,lower=(np.interp(px,lips['x'],lips[key]) for key in ('upper','closure','lower'))
    corners=Smooth(592,608,px)*(1-Smooth(675,690,px))*front
    lip=Smooth(-.25,3.6,np.minimum(py-top,lower-py))*corners
    blend=Smooth(closed-.4,closed+3.2,py)
    tint=np.array([.478,.340,.278])+blend[:,None]*np.array([.029,.026,.025])
    grooves=(Noise(points*np.array([3.21,1.17,.43]),775,227)-.5)*corners
    tint+=grooves[:,None]*np.array([.025,.020,.015])
    Paint(color,tint,lip*.69)
    rough+=(.572+.069*grooves-rough)*lip*.80
    height+=grooves*.000038*lip
    crease=np.exp(-((py-closed)/1.02)**2)*corners
    Paint(color,np.array([.322,.220,.170]),.40*crease)

    nasal=Smooth(.072,.090,-y)
    for cx,cz,rx,rz,angle in FACE_GUIDE['nostrils']:
        a,b=x-cx,z-cz
        radius=np.hypot((np.cos(angle)*a+np.sin(angle)*b)/rx,
                        (-np.sin(angle)*a+np.cos(angle)*b)/rz)
        cavity=(1-Smooth(.44,1.13,radius))*nasal
        Paint(color,np.array([.184,.107,.081]),cavity*.85)
        rough+=(.75-rough)*cavity*.84


def PaintEyeTile(base,normal,roughness,occupied):
    spec=FACE_GUIDE['eyeAtlas']
    x,y,size=spec['x'],spec['y'],spec['size']
    tile=np.s_[y:y+size,x:x+size]
    if occupied[tile].any():
        raise ValueError('Eye atlas tile intersects a visible character UV island')
    py,px=np.mgrid[:size,:size].astype(np.float32)
    px=(px+.5-size*.5)/spec['texelsPerPixel']
    py=(py+.5-size*.5)/spec['texelsPerPixel']
    r=np.hypot(px,py)/spec['irisRadiusPx']
    atan=np.arctan2(py,px)
    corners=Smooth(10.5,30,np.abs(px))
    branches=np.exp(-((np.sin(9.6*atan+.59*r+1.15*np.sin(r*3.6))/ .121)**2))
    veins=.052*branches*corners*Smooth(1.26,2.25,r)
    sclera=(np.array([.460,.431,.402])+corners[:,:,None]*np.array([.018,-.031,-.042]))
    sclera*= (.82+.18*Smooth(-5.5,2.9,py))[:,:,None]
    sclera+=veins[:,:,None]*np.array([.085,-.275,-.26])
    radii=(.016*np.sin(42*atan+7*r)+.011*np.sin(57*atan+2.3*r+.75*np.sin(19*atan)))
    iris=np.array([.160,.097,.050])+radii[:,:,None]*np.array([1.,.75,.55])
    border=Smooth(.76,1.0,r)*.68
    iris+=(np.array([.076,.047,.029])-iris)*border[:,:,None]
    pupil=1-Smooth(.41,.49,r)
    iris+=(np.array([.031,.023,.021])-iris)*pupil[:,:,None]
    irisArea=1-Smooth(.92,1.025,r)
    color=sclera+(iris-sclera)*irisArea[:,:,None]
    base[tile]=np.round(np.clip(color,0,1)*255).astype(np.uint8)
    normal[tile]=(128,128,255)
    detail=np.clip(.562-.166*(1-Smooth(.88,1.16,r))+.033*corners,0,1)
    roughness[tile]=np.stack((np.full(r.shape,255),np.round(detail*255),np.zeros(r.shape)),axis=-1).astype(np.uint8)


def PaintLidTiles(base,normal,roughness,samples):
    spec=FACE_GUIDE['eyeAtlas']
    left=spec['x']+4
    # Take all four inputs before writing their new atlas charts.
    lidMaps=[]
    for i in range(4):
        uv=samples[f'arr_{i}']
        x=uv[:,:,0]*SIZE-.5
        y=(1-uv[:,:,1])*SIZE-.5
        tint=np.stack([Sample(base[:,:,c],x,y) for c in range(3)],axis=-1)
        surface=Sample(roughness[:,:,1],x,y).astype(np.float32)
        tone=np.linspace(0,1,len(y))[:,None]
        wetness=(1-Smooth(.01,.39,tone))*.20
        surface+=(119-surface)*wetness
        lidMaps.append((tint,np.round(surface).astype(np.uint8)))
    gutters=((0,45),(45,87),(188,222),(222,spec['size']))
    for (start,stop),(low,high),(tint,surface) in zip(spec['lidRows'],gutters,lidMaps):
        tile=np.s_[spec['y']+low:spec['y']+high,left-4:spec['x']+spec['size']]
        padding=((start-low,high-stop),(4,4))
        base[tile]=np.pad(tint,(*padding,(0,0)),mode='edge')
        normal[tile]=(128,128,255)
        roughness[tile][:,:,1]=np.pad(surface,padding,mode='edge')


def Nails(color,rough,height,px,py,dorsal,spec,foot=False):
    for cx,cy,rx,ry,angle in spec:
        x,y=px-cx,py-cy
        a,b=np.cos(angle)*x+np.sin(angle)*y,-np.sin(angle)*x+np.cos(angle)*y
        ring=np.hypot(a/rx,b/ry)
        cover=(1-Smooth(.81,1.05,ring))*dorsal
        rim=Smooth(.47,.93,a/rx)*(1-Smooth(.70,1.06,ring))
        baseTint=np.array([.492,.376,.310]) if foot else np.array([.534,.406,.345])
        tint=baseTint+rim[:,None]*np.array([.064,.065,.048])
        Paint(color,tint,cover*.84)
        rough+=(.615+.074*rim-rough)*cover
        height+=.000048*np.cos(b*4030)*cover


def PathDistance(points,path):
    nearest=np.full(len(points),10,dtype=np.float32)
    for a,b in zip(path,path[1:]):
        advance=np.subtract(b,a)
        delta=points-np.array(a)
        factor=np.clip(delta@advance/np.dot(advance,advance),0,1)
        distance=np.linalg.norm(delta-factor[:,None]*advance,axis=1)
        nearest=np.minimum(nearest,distance)
    return nearest


def Skin(points,normal,region,pores):
    x,y,z=points.T
    broad=Noise(points,30,61)
    cellular=Noise(points,104,171)
    detail=Noise(points,388,31)
    blood=Noise(points*np.array([.41,.88,.45]),58,125)
    pigment=.065*(broad-.50)+.039*(cellular-.50)+.022*(detail-.50)
    color=SKIN_TAN+(pigment[:,None]*np.array([1,.83,.72]))
    color+=(blood-.5)[:,None]*np.array([.043,-.008,-.020])
    pore=Weave(pores,points,normal,scale=22500)
    rough=.639 + .135*(cellular-.5) + .065*(detail-.5)
    height=.00071*pore+.000066*(detail-.5)
    color+=pore[:,None]*np.array([.273,.210,.175])

    if region==FACE:
        cheek=Oval(np.abs(x),z,.055,1.653,.025,.039)*Smooth(.031,.089,-y)
        nose=Oval(x,z,.001,1.654,.027,.052)*Smooth(.091,.113,-y)
        ear=Smooth(.071,.104,np.abs(x))*Smooth(1.594,1.640,z)
        forehead=Oval(x,z,0,1.735,.061,.052)*Smooth(.058,.101,-y)
        redness=np.clip(.67*cheek+.74*nose+.95*ear,0,1)
        color+=redness[:,None]*np.array([.051,-.019,-.022])
        color+=forehead[:,None]*np.array([.019,.012,.004])
        sebum=np.clip(.74*nose + .38*forehead + .17*cheek,0,1)
        rough-=.113*sebum
        rough+=.063*ear
        height+=.00016*pore*(nose+cheek*.55)
        speckle=Smooth(.65,.86,detail)*Smooth(.24,.68,cellular)
        color-=speckle[:,None]*np.array([.056,.048,.035])
        under=Oval(np.abs(x),z,.0355,1.677,.024,.0072)*Smooth(.065,.093,-y)
        color+=under[:,None]*np.array([-.030,-.034,-.024])
        jaw=Smooth(1.524,1.559,z)*(1-Smooth(1.592,1.638,z))*Smooth(.020,.075,-y)
        upperLip=Oval(x,z,.001,1.625,.026,.006)*Smooth(.074,.097,-y)
        follicle=Noise(points,1480,234)
        stubble=(.71*jaw+.60*upperLip)*(.28+.72*Smooth(.63,.89,follicle))
        color-=stubble[:,None]*np.array([.094,.084,.069])
        FacialPigment(color,rough,height,points,normal)
    elif region in (HAND_L,HAND_R):
        dorsal=Smooth(.20,.80,normal[:,2])
        palm=Smooth(.13,.66,-normal[:,2])
        color+=palm[:,None]*np.array([.065,.039,.030])
        callus=Oval(np.abs(x),y,.798,.004,.079,.052)*palm
        rough+=.086*callus
        Nails(color,rough,height,np.abs(x),y,dorsal,FINGERNAILS)
    else:
        bare=1-Smooth(.011,.049,z)
        color-=bare[:,None]*np.array([.050,.038,.027])
        rough+=.11*bare
        local=points.copy()
        local[:,0]=np.abs(x)+(0 if region==FOOT_L else -.003)
        local[:,1]+=(0 if region==FOOT_L else -.002)
        straps=np.minimum.reduce([PathDistance(local,line) for line in FOOT_STRAPS])
        sole=(1-Smooth(.013,.025,z)) + .34*(1-Smooth(.025,.033,z))*(1-Smooth(-.32,.18,normal[:,2]))
        straw=np.maximum(np.clip(sole,0,1),1-Smooth(.0029,.0061,straps))
        wraps=Smooth(.102,.120,z+.010*normal[:,1])
        strands=Noise(points*np.array([2.40,.44,2.7]),235,228)
        yarn=.075*(strands-.5)+.085*(broad-.5)
        strawColor=np.array([.399,.318,.204])+yarn[:,None]*np.array([1.0,.93,.63])
        Paint(color,strawColor,straw)
        rough+=(.87-rough)*straw
        height+=straw*(strands-.5)*.00019
        Paint(color,np.array([.324,.292,.221])+yarn[:,None],wraps)
        rough+=(.91-rough)*wraps
        Nails(color,rough,height,np.abs(x),y,Smooth(.30,.77,normal[:,2])*(1-straw),TOENAILS,foot=True)
    return color,np.clip(rough,.24,.92),height



CHEEK_ABRASIONS = (
    (((.0647,-.0703,1.6655),(.0604,-.0732,1.6617),(.0572,-.0756,1.6562),
      (.0538,-.0774,1.6506),(.0517,-.0779,1.6453),(.0489,-.0788,1.6403)), .00162, .79),
    (((.0803,-.0179,1.6657),(.0786,-.0234,1.6605),(.0770,-.0294,1.6577),
      (.0764,-.0278,1.6550)), .00115, .47),
    (((-.0539,-.0707,1.6775),(-.0582,-.0716,1.6695),(-.0614,-.0709,1.6648),
      (-.0624,-.0703,1.6579),(-.0619,-.0700,1.6536)), .00125, .64),
)
KNUCKLE_ABRASION = ((.7915,.0082,1.4433),(.8010,.0079,1.4421),(.8101,.0030,1.4414),(.8147,.0005,1.4408))


def ScarStroke(color, rough, relief, points, path, width, strength, grit):
    center = PathDistance(points,path)
    along = (points[:,2] - path[-1][2])/max(abs(path[0][2]-path[-1][2]),.007)
    veins = .74+.31*np.sin(40*along+.7*grit)+.19*np.sin(105*along)
    broken=Smooth(.30,.81,grit+.28*np.sin(along*59))
    age = np.clip(.38+.46*grit + .25*np.sin(along*21),.18,1) * (.46+.54*broken)
    core = np.exp(-(center/(width*veins + .00018))**2) * age
    wornRing = np.exp(-((center-width*.96)/(width*.67))**2) * (1-.46*core)
    halo = np.exp(-(center/(width*3.1))**2)
    Paint(color,np.array([.454,.267,.192]),halo*strength*.46)
    Paint(color,np.array([.254,.112,.082]),core*strength)
    Paint(color,np.array([.533,.343,.244]),wornRing*strength*(.16+.27*grit))
    rough += (.896-rough)*core*strength
    relief += strength*(wornRing*(.000202+.000101*grit) - core*.000118 + core*(grit-.50)*.00029)


def WeatherSkin(color,rough,relief,points,normal,part):
    x,y,z=points.T
    dustClump = Noise(points*np.array([1.1,.89,1.31]),102,81)
    fragments = Noise(points,410,14)
    grit = Noise(points,670,127)
    broad = Noise(points,44,316)
    sharp = Smooth(.43,.79,.38*broad+.35*dustClump+.27*fragments)
    if part==FACE:
        cheekFalloff=Oval(x,z,.058,1.638,.038,.039)*Smooth(.010,.064,-y)
        opposite=Oval(x,z,-.057,1.647,.034,.045)*Smooth(.008,.056,-y)
        temples=Smooth(.041,.077,np.abs(x))*Smooth(1.668,1.714,z)
        belowJaw=Oval(x,z,-.018,1.532,.062,.036)*Smooth(.008,.044,-y)
        dryFilm=(.54*cheekFalloff+.35*opposite+.42*temples+.37*belowJaw+.06)*sharp
        cinder=(.64*opposite + .49*cheekFalloff + .14*belowJaw)
        cinder*=Smooth(.45,.79,.55*dustClump+.45*broad)
        freckles=Smooth(.61,.89,fragments)*Smooth(.38,.69,dustClump)
        eyeBuffer=(1-.89*Oval(np.abs(x),z,.035,1.689,.021,.0065))
        Paint(color,np.array([.501,.437,.341]),dryFilm*.49*eyeBuffer)
        Paint(color,np.array([.273,.233,.191]),cinder*.44*eyeBuffer)
        color-=freckles[:,None]*np.array([.059,.048,.040])*(.12+.81*cheekFalloff+.73*opposite)[:,None]
        rough+=.16*dryFilm
        relief+=dryFilm*(fragments-.50)*.00011
        for path,width,strength in CHEEK_ABRASIONS:
            ScarStroke(color,rough,relief,points,path,width,strength,grit)
    elif part in (HAND_L,HAND_R):
        dorsal=Smooth(.20,.80,normal[:,2])
        wrist=Oval(np.abs(x),y,.771,.009,.065,.058)
        knuckles=Oval(np.abs(x),y,.831,.020,.047,.063)
        dryFilm=sharp*(.22+.44*wrist+.39*knuckles)*dorsal
        Paint(color,np.array([.508,.437,.318]),dryFilm*.59)
        charcoal=Smooth(.50,.81,dustClump)*knuckles*dorsal
        Paint(color,np.array([.351,.277,.189]),charcoal*.31)
        rough+=.11*dryFilm
        relief+=.00015*dryFilm*(grit-.5)
        if part==HAND_L:
            ScarStroke(color,rough,relief,points,KNUCKLE_ABRASION,.0014,.65,grit)
        else:
            path=((-.784,.025,1.436),(-.793,.018,1.441),(-.808,.011,1.440))
            ScarStroke(color,rough,relief,points,path,.00123,.49,grit)
    else:
        dust=sharp*(1-Smooth(.040,.112,z))
        Paint(color,np.array([.452,.389,.291]),dust*.48)
        rough+=.09*dust
        relief+=dust*(grit-.5)*.00011
    return color,np.clip(rough,.24,.96),relief


def AddClothRidgeWear(color,rough,normalImage,rows,cols):
    # Divergence of the baked folds picks out raised yarn on actual creases,
    # pocket piping and torn edges. Keep the fade close to each fold.
    a=np.clip(cols-2,0,SIZE-1)
    b=np.clip(cols+2,0,SIZE-1)
    c=np.clip(rows-2,0,SIZE-1)
    d=np.clip(rows+2,0,SIZE-1)
    du=normalImage[rows,b,0].astype(np.float32)-normalImage[rows,a,0]
    dv=normalImage[c,cols,1].astype(np.float32)-normalImage[d,cols,1]
    ridge=Smooth(4.9,40,du+dv)
    valley=Smooth(7,51,-du-dv)
    color+=ridge[:,None]*np.array([.045,.042,.038])
    color-=valley[:,None]*np.array([.022,.024,.021])
    rough+=.037*ridge


def FaceNormalWeight(points):
    px,py=FaceCoordinates(points)
    lips=(Smooth(586,604,px)*(1-Smooth(677,697,px))*
          Smooth(427,435,py)*(1-Smooth(459,467,py)))
    nostrils=(np.maximum(np.exp(-((px-618)/9.2)**2),np.exp(-((px-662)/9.7)**2))*
              np.exp(-((py-393)/5.6)**2))
    return 1-np.maximum(.83*lips,.74*nostrils)


def Pad(image, rows, cols, closest):
    yy, xx = closest[0,rows,cols], closest[1,rows,cols]
    image[rows,cols] = image[yy,xx]


def PaintYarnTile(base,normal,roughness,occupied):
    tile=np.s_[1422:1584,4045:4090]
    if occupied[tile].any():
        raise ValueError('Loose yarn UV tile intersects a garment island')
    v,u=np.mgrid[0:162,0:45]
    tow=.048*np.sin(u*.66+v*.237)+.035*np.sin(u*1.35-v*.40)
    dye=np.array([.490,.460,.410])+tow[:,:,None]*np.array([1.0,.90,.76])
    base[tile]=np.round(np.clip(dye,0,1)*255).astype(np.uint8)
    normal[tile]=(128,128,255)
    roughness[tile]=(255,222,0)


def Bake(scratch, weaveFile, skinFile, scars, out):
    with np.load(scratch/'Surface.npz') as geometry:
        region, points, normals, metric = RasterSurface(geometry)
    fabric = ReadWeave(weaveFile)
    pores = ReadWeave(skinFile) if skinFile else None
    lowRelief = ReadRGB(scratch/'SourceNormal.png')
    # Unpainted skin stays on a neutral material in the fabric study.
    base = np.full((SIZE,SIZE,3),69,np.uint8)
    roughness = np.empty((SIZE,SIZE,3), np.uint8)
    roughness[:,:,:] = (255,180,0)
    normalImage = np.empty((SIZE,SIZE,3), np.uint8)
    normalImage[:,:,:] = (128,128,255)
    height = np.zeros((SIZE,SIZE), np.float32)
    for material in (range(7) if pores is not None else (CLOTH,CAP)):
        yy, xx = np.nonzero(region==material)
        print('Material texels', material, len(yy), flush=True)
        for start in range(0,len(yy),320000):
            rows, cols = yy[start:start+320000], xx[start:start+320000]
            p, n = points[rows,cols], normals[rows,cols]
            n /= np.maximum(np.linalg.norm(n,axis=1)[:,None],1e-5)
            if material in (CLOTH,CAP):
                color, rough, relief = Fabric(p,n,material,fabric)
                AddClothRidgeWear(color,rough,lowRelief,rows,cols)
            else:
                color, rough, relief = Skin(p,n,material,pores)
                if scars:
                    color, rough, relief = WeatherSkin(color,rough,relief,p,n,material)
            base[rows,cols] = np.round(np.clip(color,0,1)*255).astype(np.uint8)
            roughness[rows,cols,1] = np.round(np.clip(rough,0,1)*255).astype(np.uint8)
            height[rows,cols] = relief

    used = region != UNUSED
    distances, closest = ndimage.distance_transform_edt(~used,return_indices=True)
    padRows,padCols = np.nonzero((distances>0)&(distances<=14))
    Pad(height,padRows,padCols,closest)
    for rowStart in range(0,SIZE,256):
        yy,xx = np.nonzero(used[rowStart:rowStart+256])
        yy += rowStart
        du = height[yy,np.minimum(xx+1,SIZE-1)]-height[yy,np.maximum(xx-1,0)]
        dv = height[np.maximum(yy-1,0),xx]-height[np.minimum(yy+1,SIZE-1),xx]
        surface = lowRelief[yy,xx].astype(np.float32)/127.5-1
        slope = surface[:,:2]/np.maximum(surface[:,2:3],.35)
        onCloth = (region[yy,xx] == CLOTH) | (region[yy,xx] == CAP)
        strength=np.where(onCloth,.72,.69)
        onFace=region[yy,xx]==FACE
        strength[onFace]*=FaceNormalWeight(points[yy[onFace],xx[onFace]])
        slope*=strength[:,None]
        slope -= np.stack((du,dv),axis=1)/(2*metric[yy,xx])
        baked = np.column_stack((slope,np.ones(len(slope))))
        baked /= np.linalg.norm(baked,axis=1)[:,None]
        normalImage[yy,xx] = np.round(np.clip(.5+.5*baked,0,1)*255).astype(np.uint8)

    out.mkdir(parents=True,exist_ok=True)
    maps=(('BaseColor',base),('Normal',normalImage),('Roughness',roughness))
    for _, image in maps:
        Pad(image,padRows,padCols,closest)
    PaintYarnTile(base,normalImage,roughness,used)
    PaintEyeTile(base,normalImage,roughness,used)
    samples=scratch/'EyelidAtlasSamples.npz'
    if skinFile:
        with np.load(samples) as lids:
            PaintLidTiles(base,normalImage,roughness,lids)
    for name, image in maps:
        Image.fromarray(image).save(out/f'Texture_Donggua{name}.png',compress_level=4)
    print('Donggua material study written at', SIZE, 'px')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('scratch', type=Path)
    parser.add_argument('weave', type=Path)
    parser.add_argument('skin', type=Path, nargs='?')
    parser.add_argument('--out', type=Path)
    parser.add_argument('--scars', action='store_true')
    arguments = parser.parse_args()
    Bake(arguments.scratch, arguments.weave, arguments.skin, arguments.scars, arguments.out or arguments.scratch)
