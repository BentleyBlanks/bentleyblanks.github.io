"""Bake the registered V3 photographic details into Old Geng's four facial UV charts."""

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image
from scipy import ndimage

from Script_BakeDongguaAtlas import Smooth

GUIDE = json.loads(Path(__file__).with_name('Data_OldGengFace.json').read_text(encoding='utf8'))
FRAME = GUIDE['frame']
SCALE = FRAME['width']/FRAME['orthoWidth']
SIZE = 4096
TILE_X = GUIDE['sourceWidth']+14


def WarpPortrait(chart, px, py):
    # Match the same anatomical boundaries at every column. This keeps the
    # real, asymmetric pupil, wet corners and lip fissures inside their mesh.
    knots = chart['x']
    xs = np.interp(px,knots,chart['refX'])
    levels = ['upper','crease','lower'] if chart['name']=='Mouth' else ['upper','lower']
    native = [np.interp(px,knots,chart[key]) for key in levels]
    target = [np.interp(px,knots,chart['ref'+key.capitalize()]) for key in levels]
    ys = target[0]+(py-native[0])*chart['neutralScale']
    for a,b,c,d in zip(native,native[1:],target,target[1:]):
        inside = (py>=a)&(py<=b)
        ys[inside] = (c+(d-c)*np.clip((py-a)/np.maximum(b-a,.45),0,1))[inside]
    return xs,np.where(py>native[-1],target[-1]+(py-native[-1])*chart['neutralScale'],ys)


def ChartSources(sourceUv, targetUv, chart, dims):
    height,width = dims
    source = np.zeros((height,width,2),np.float32)
    valid = np.zeros((height,width),bool)
    # Each original UV seam must be looked up on the actual source face.
    coords = targetUv.copy()*SIZE
    coords[:,:,0] -= TILE_X+.5
    coords[:,:,1] = SIZE-coords[:,:,1]-chart['tileY']-.5
    for tex,old in zip(coords,sourceUv):
        lo = np.maximum(np.ceil(tex.min(0)).astype(int),0)
        hi = np.minimum(np.floor(tex.max(0)).astype(int),[width-1,height-1])
        if np.any(hi<lo):
            continue
        a,b,c = tex
        e,f = b-a,c-a
        det = e[0]*f[1]-e[1]*f[0]
        if abs(det)<.0001:
            continue
        rx = np.arange(lo[0],hi[0]+1)[None,:]-a[0]
        ry = np.arange(lo[1],hi[1]+1)[:,None]-a[1]
        u = (f[1]*rx-f[0]*ry)/det
        v = (e[0]*ry-e[1]*rx)/det
        rows,cols = np.nonzero((u>=-.0001)&(v>=-.0001)&(u+v<=1.0001))
        if len(rows)==0:
            continue
        sampled = old[0] + u[rows,cols,None]*(old[1]-old[0]) + v[rows,cols,None]*(old[2]-old[0])
        rr,cc = rows+lo[1],cols+lo[0]
        source[rr,cc] = sampled
        valid[rr,cc] = True
    if not np.any(valid):
        raise RuntimeError('Missing chart '+chart['name'])
    _,near = ndimage.distance_transform_edt(~valid,return_indices=True)
    return source[tuple(near)],valid


def Remap(image,x,y):
    return cv2.remap(image,np.asarray(x,np.float32),np.asarray(y,np.float32),cv2.INTER_LINEAR,borderMode=cv2.BORDER_REPLICATE)


def BakePortrait(color,normal,orm,surface,file):
    portrait = np.asarray(Image.open(file).convert('RGB'))
    if portrait.shape!=(2048,2048,3):
        raise ValueError('Old Geng registration requires the original 2048x2048 Weathered V3 face')
    donorFaces=surface['donorTriangles']
    face=surface['donorRegions'][donorFaces[:,0]]==1
    donorFaces=donorFaces[face]
    points=surface['donorCoords'][donorFaces]
    coordX=points[:,:,0]*SCALE+FRAME['centerX']
    coordY=(FRAME['heightM']-points[:,:,2])*SCALE+FRAME['centerY']
    donorUv=surface['donorUv'][face]
    for number,chart in enumerate(GUIDE['features'][:3]):
        sel = surface['charts']==number
        x0,y0,x1,y1 = chart['box']
        scale = chart['scale']
        size = (int(np.ceil((x1-x0)*scale))+1,int(np.ceil((y1-y0)*scale))+1)
        if TILE_X+size[1]+6>=SIZE:
            raise ValueError('Old Geng portrait chart exceeds atlas')
        # Visibility is resolved on the original surface. A source UV
        # discontinuity at the canthus cannot smear a neighboring island.
        potential=((coordX.max(1)>x0)&(coordX.min(1)<x1)&(coordY.max(1)>y0)&(coordY.min(1)<y1)&(points[:,:,1].min(1)<-.042))
        ix=np.flatnonzero(potential)
        ix=ix[np.argsort(-points[ix,:,1].mean(1))]
        targetUv=np.stack(((TILE_X+(coordY[ix]-y0)*scale)/SIZE,1-(chart['tileY']+(coordX[ix]-x0)*scale)/SIZE),axis=-1)
        orig,_=ChartSources(donorUv[ix],targetUv,chart,size)
        _,valid=ChartSources(surface['oldUv'][sel],surface['uv'][sel],chart,size)
        sx = orig[:,:,0]*SIZE-.5
        sy = (1-orig[:,:,1])*SIZE-.5
        base = Remap(color,sx,sy).astype(np.float32)/255
        rough = Remap(orm[:,:,1],sx,sy).astype(np.float32)/255
        row,col = np.mgrid[:size[0],:size[1]]
        px,py = x0+(row+.5)/scale,y0+(col+.5)/scale
        rx,ry = WarpPortrait(chart,px,py)
        photo = Remap(portrait,rx,ry).astype(np.float32)/255
        # Preserve the portrait's local coloration, aged lip grooves and
        # tear film. Remove a broad illumination gradient before game lighting.
        luma = photo@np.array([.213,.715,.072],np.float32)
        broad = ndimage.gaussian_filter(luma,24)
        balance = np.clip((.48/np.maximum(broad,.20))**.21,.90,1.15)
        photo *= balance[:,:,None]
        dx = np.minimum(px-x0,x1-px)
        dy = np.minimum(py-y0,y1-py)
        distanceToSeam = ndimage.distance_transform_edt(np.pad(valid,1))[1:-1,1:-1]
        edge = Smooth(9,37,dx)*Smooth(10,34,dy)*Smooth(1.0,13.0,distanceToSeam)
        # Reproject the original atlas for a clean blend into the adjacent skin.
        if chart['name']=='Mouth':
            closed = np.interp(px,chart['x'],chart['crease'])
            seam = np.exp(-((py-closed)/2.0)**2)
            photo += (np.array([.50,.355,.284])-photo)*(.28*seam)[:,:,None]
        base += (photo-base)*edge[:,:,None]
        upper,lower = [np.interp(px,chart['x'],chart[key]) for key in ('upper','lower')]
        aperture = Smooth(-1.4,1.6,np.minimum(py-upper,lower-py))
        span = Smooth(chart['x'][1],chart['x'][2],px)*(1-Smooth(chart['x'][-3],chart['x'][-2],px))
        if chart['name'].endswith('Eye'):
            r = .84-.46*aperture*span
            amplitude = .032*(1-aperture*span)
        else:
            r = .84-.13*aperture*span
            amplitude = .070
        rough += (r-rough)*edge
        # Red and green correspond to the rotated chart axes. Keep the relief
        # of lip fissures subtle and the exposed eye entirely smooth.
        micro = luma-ndimage.gaussian_filter(luma,2.0)
        dhdv,dhdu = np.gradient(micro)
        vec = np.stack((-dhdu*amplitude*8,dhdv*amplitude*8,np.ones(size)),axis=-1)
        vec /= np.linalg.norm(vec,axis=-1,keepdims=True)
        result = (
            np.uint8(np.rint(np.clip(base,0,1)*255)),
            np.uint8(np.rint((vec*.5+.5)*255)),
            np.stack((np.full(size,255,np.uint8),np.uint8(np.rint(rough*255)),np.zeros(size,np.uint8)),axis=-1)
        )
        for dest,values in zip((color,normal,orm),result):
            padded = np.pad(values,((5,5),(5,5),(0,0)),mode='edge')
            y,x = chart['tileY']-5,TILE_X-5
            dest[y:y+padded.shape[0],x:x+padded.shape[1]] = padded
