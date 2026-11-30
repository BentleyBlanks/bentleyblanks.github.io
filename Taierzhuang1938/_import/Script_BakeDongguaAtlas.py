
"""Bake hand-authored Donggua materials in the character's bind space."""

import argparse
from random import Random
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage


CLOTH, FACE, CAP, HAND_L, HAND_R, FOOT_L, FOOT_R = range(7)
UNUSED = 255
SIZE = 4096
LUMA = np.array([.2126, .7152, .0722], dtype=np.float32)
WARM_DUST = np.array([.605, .519, .408], dtype=np.float32)
YARN_DYE = np.array([1.0, .94, .83], dtype=np.float32)
COTTON = np.array([.289, .287, .278], dtype=np.float32)
TROUSERS = np.array([.272, .273, .265], dtype=np.float32)
WRAPS = np.array([.299, .276, .234], dtype=np.float32)
CAP_COTTON = np.array([.277, .276, .264], dtype=np.float32)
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


def Fabric(points, normal, region, fabric):
    x,y,z = points.T
    broad = Noise(points, 10, 4)
    mottled = Noise(points, 34, 38)
    nap = Noise(points, 125, 80)
    front = Smooth(.066,.102,-y) * Smooth(.27,.64,-normal[:,1])
    litHem = np.exp(-((z-.866)/.017)**2) * Smooth(.093,.141,np.abs(y))
    top = Smooth(.12,.61,normal[:,2])
    shoulders = np.exp(-((z-1.515)/.064)**2) * Smooth(.095,.37,np.abs(x))
    cuffs = np.exp(-((np.abs(x)-.730)/.029)**2) * Smooth(1.25,1.38,z)
    knees = np.exp(-((z-.54)/.13)**2) * Smooth(.038,.112,np.abs(x))
    grounded = (1-Smooth(.19,.50,z))*Smooth(.025,.12,abs(x))
    packed = Noise(points*np.array([1.27, .88, .62]),58,132)
    dustAmount = (.14+.80*top*shoulders+.53*knees+.55*cuffs+.60*litHem+.60*grounded)
    clumps = .32*broad + .30*mottled + .27*packed + .11*nap
    dust = Smooth(.38,.77,clumps)*np.clip(dustAmount,0,1)
    rubbed = np.exp(-((z-1.265)/.23)**2)*np.exp(-((np.abs(x)-.143)/.10)**2)
    dryFlakes = Smooth(.68,.87,packed)*Smooth(.30,.63,broad)*(.24+.63*top*shoulders+.33*rubbed)
    dust = np.clip(dust + .30*dryFlakes,0,.83)
    worn = Smooth(.41,.85,.42*broad+.58*nap)*(top*.35 + .38*knees+.36*cuffs+.50*litHem)
    grease = (1-Smooth(.20,.58,.45*broad+.55*mottled)) * (1-top)*.22
    stitch = np.zeros(len(x), np.float32)
    edge = np.zeros_like(stitch)
    patches = np.zeros_like(stitch)

    if region == CAP:
        color = np.broadcast_to(CAP_COTTON,(len(x),3)).copy()
        band = z-(1.736-.38*(y+.106))
        trim = (1-Smooth(.014,.027,np.abs(band)))*Smooth(.24,.67,1-np.abs(normal[:,2]))
        color *= 1-.23*trim[:,None]
        edging = np.exp(-((np.abs(band)-.021)/.0017)**2)*trim
        edge = np.maximum(edge,edging*.59)
        side = Smooth(.39,.81,np.abs(normal[:,0]))
        patches, selvedge, yarn = Patch(y,z,.052,1.755,.033,.024,-.39,side)
        edge = np.maximum(edge,selvedge)
        stitch = np.maximum(stitch,yarn)
        dust = (.21 + .62*top + .29*edging)*Smooth(.34,.77,.41*broad+.28*mottled+.31*packed)
        buttons = ((.009,1.799,.012,.013),)
    else:
        color = np.broadcast_to(COTTON,(len(x),3)).copy()
        color += (TROUSERS-color)*(1-Smooth(.810,.850,z))[:,None]
        color += (WRAPS-color)*(1-Smooth(.389,.436,z))[:,None]
        for px,pz,rx,rz,angle in ((-.162,.546,.042,.049,.07),(.155,.535,.043,.057,-.06),
                                     (.520,1.420,.045,.039,-.075)):
            cover, selvedge, yarn = Patch(x,z,px,pz,rx,rz,angle,front)
            patches = np.maximum(patches,cover)
            edge = np.maximum(edge,selvedge)
            stitch = np.maximum(stitch,yarn)
        for path in POCKET_STITCHES:
            selvedge, yarn = StitchLine(x,z,path)
            edge = np.maximum(edge,selvedge*front*.62)
            stitch = np.maximum(stitch,yarn*front*.73)
        nameTag, selvedge, yarn = Patch(x,z,.115,1.413,.035,.019,.025,front)
        color += (np.array([.55,.497,.388])-color)*nameTag[:,None]*.86
        edge = np.maximum(edge,selvedge*.54)
        stitch = np.maximum(stitch,yarn*.54)
        buttons = BUTTONS

    color *= (1 - .32*patches[:,None])
    fibers = Weave(fabric, points, normal)
    sleeves = Smooth(.26,.40,np.abs(x)) * Smooth(1.25,1.38,z) * (1-patches)
    sleeve = sleeves > .004
    sleeveFiber = Weave(fabric, points[sleeve]-np.array([0,.012,1.411]), normal[sleeve], 1.48)
    fibers[sleeve] += (sleeveFiber-fibers[sleeve])*sleeves[sleeve]
    repaired = patches > .004
    patchFiber = Weave(fabric, points[repaired]-np.array([.034,.051,.275]), normal[repaired], .69, 10700)
    fibers[repaired] += (patchFiber-fibers[repaired])*patches[repaired]
    retained = 1-.68*np.clip(dust,0,1)
    dye = .115*(broad-.5)+.063*(mottled-.5)+.040*(packed-.5)-grease*.23
    color += dye[:,None]*YARN_DYE
    color += (WARM_DUST-color)*dust[:,None]
    color += (fibers*retained*.63 + .033*worn + .026*edge)[:,None]*YARN_DYE
    color += stitch[:,None]*np.array([.125,.098,.060])
    roughness = np.clip(.82 + .13*dust + .088*(nap-.5) + .034*worn, .74, .96)
    height = fibers*.00083*retained + (nap-.5)*.000051 + .00014*edge + .00023*stitch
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


def EyesAndLips(color, rough, height, points, normal, organic):
    x,y,z=points.T
    front=Smooth(.043,.082,-y)*Smooth(.18,.57,-normal[:,1])
    for center,side,eyeHeight in ((-.0348,-1,1.6887),(.0374,1,1.6888)):
        spread=(x-center)/.0159
        arch=np.maximum(0,1-spread**2)**.68
        crease=eyeHeight+.00085*side*spread
        upper=crease+.00352*arch
        lower=crease-.00342*arch
        coverage=Smooth(-.00040,.00037,np.minimum(z-lower,upper-z))
        coverage*=1-Smooth(.91,1.02,np.abs(spread))
        coverage*=front
        sclera=np.broadcast_to(np.array([.429,.406,.372]), color.shape).copy()
        edge=Smooth(.54,.94,np.abs(spread))
        sclera+=(np.array([.400,.265,.230])-sclera)*(.50*edge)[:,None]
        irisRad=np.hypot((x-center)/.00598,(z-eyeHeight)/.00545)
        radial=np.arctan2((z-eyeHeight)/.00545,(x-center)/.00598)
        striae=.015*np.sin(34*radial+irisRad*9)+.013*np.sin(49*radial+.42*organic)
        iris=np.broadcast_to(np.array([.117,.080,.050]),color.shape).copy()+striae[:,None]
        Paint(iris,np.array([.072,.055,.040]),Smooth(.76,1.0,irisRad)*.63)
        Paint(iris,np.array([.037,.029,.022]),1-Smooth(.38,.54,irisRad))
        Paint(sclera,iris,1-Smooth(.91,1.05,irisRad))
        Paint(color,sclera,coverage)
        rough+=(.449 + .093*edge-rough)*coverage
        height*=1-.78*coverage
        rim=np.exp(-((z-upper)/.00105)**2)*arch*front*(1-Smooth(.90,1.03,np.abs(spread)))
        Paint(color,np.array([.265,.155,.105]),rim*.43)
        under=np.exp(-((z-lower+.0014)/.00185)**2)*arch*front
        color+=under[:,None]*np.array([.036,-.012,-.012])

    RenderBrows(color,rough,height,x,z,front)

    t=(x-.0008)/.0271
    shape=np.maximum(0,1-t*t)**.65
    seam=1.6074+.00120*np.exp(-((t-.03)/.48)**2)-.00085*t
    upper=seam+shape*(.0050+.0026*np.exp(-((np.abs(t)-.31)/.19)**2))
    lower=seam-.0080*shape
    vermilion=Smooth(-.0007,.0008,np.minimum(z-lower,upper-z))*(1-Smooth(.91,1.03,np.abs(t)))*front
    upperLip=np.array([.431,.268,.199])
    lowerLip=np.array([.530,.338,.274])
    lipTint=upperLip+(lowerLip-upperLip)*(1-Smooth(seam-.0017,seam+.0014,z))[:,None]
    lipCoords=points*np.array([3.21,1.17,.43])
    lines=(Noise(lipCoords,775,227)-.5)*(1-Smooth(.82,1,np.abs(t)))
    lipTint+=lines[:,None]*np.array([.031,.023,.016])
    Paint(color,lipTint,vermilion*.86)
    rough+=(.558+.095*lines-rough)*vermilion*.80
    height+=lines*.000047*vermilion
    part=np.exp(-((z-seam)/.00105)**2)*shape*front
    Paint(color,np.array([.213,.117,.089]),part*.80)
    height-=part*.00014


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
        EyesAndLips(color,rough,height,points,normal,broad)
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


def Pad(image, rows, cols, closest):
    yy, xx = closest[0,rows,cols], closest[1,rows,cols]
    image[rows,cols] = image[yy,xx]


def PaintYarnTile(base,normal,roughness,occupied):
    tile=np.s_[1422:1584,4045:4090]
    if occupied[tile].any():
        raise ValueError('Loose yarn UV tile intersects a garment island')
    v,u=np.mgrid[0:162,0:45]
    tow=.048*np.sin(u*.66+v*.237)+.035*np.sin(u*1.35-v*.40)
    dye=np.array([.509,.462,.386])+tow[:,:,None]*np.array([1.0,.90,.76])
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
        slope *= np.where(onCloth, .54, .72)[:,None]
        slope -= np.stack((du,dv),axis=1)/(2*metric[yy,xx])
        baked = np.column_stack((slope,np.ones(len(slope))))
        baked /= np.linalg.norm(baked,axis=1)[:,None]
        normalImage[yy,xx] = np.round(np.clip(.5+.5*baked,0,1)*255).astype(np.uint8)

    out.mkdir(parents=True,exist_ok=True)
    maps=(('BaseColor',base),('Normal',normalImage),('Roughness',roughness))
    for _, image in maps:
        Pad(image,padRows,padCols,closest)
    PaintYarnTile(base,normalImage,roughness,used)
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
