"""Match the wrist stain to the adjoining wood while retaining its pore relief."""
import numpy as np
from scipy.ndimage import gaussian_filter

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38SeatFit import STOCK
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp
from Script_Type38WoodTone import Band


def RestoreWristStain(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    pbr = material['pbrMetallicRoughness']
    layer = material['extensions']['KHR_materials_clearcoat']
    baseIndex, base = Texture(doc, views, pbr['baseColorTexture'])
    coatIndex, coat = Texture(doc, views, layer['clearcoatTexture'])
    _, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, base.shape[1::-1], span)
    length, nx, ny = field[:,:,2], field[:,:,3], field[:,:,4]
    pigment = Resize(base[:,:,:3], field)
    packed = Resize(orm, field)
    varnish = Resize(coat, field)
    timber = covered*(1-Ramp(23,83,packed[:,:,2]))
    exposed = (timber>.96)&(packed[:,:,0]>150)&(pigment[:,:,0]>32)&(varnish[:,:,0]>50)
    left = 1-Ramp(-.35,.35,nx)
    crest = Ramp(.35,.86,ny)
    surfaceWeights = (left*(1-crest),(1-left)*(1-crest),crest)

    # Sample intact stain before and after the washed-out patch. The crest
    # and the two flanks have different finishes, especially in side light.
    references = [(-.174,-.133),(.038,.078)]
    centers = [(.5*(lo+hi)) for lo,hi in references]
    blend = np.clip((length-centers[0])/(centers[1]-centers[0]),0,1)
    targetG = np.zeros_like(length)
    targetB = np.zeros_like(length)
    redLift = np.zeros_like(length)
    targetCoat = np.zeros_like(length)
    targetRoughness = np.zeros_like(length)
    for surface in surfaceWeights:
        sample = exposed&(surface>.55)
        stops = []
        for lo,hi in references:
            patch = sample&(length>=lo)&(length<=hi)
            if np.count_nonzero(patch)<24:
                raise ValueError('Insufficient neighbouring wood in the wrist atlas')
            rgb = pigment[patch]
            hue = np.median(rgb[:,1:]/rgb[:,:1],axis=0)
            stops.append([np.median(rgb[:,0]),*hue,np.median(varnish[patch,0]),np.median(varnish[patch,1])])
        a,b = np.asarray(stops)
        red,gRatio,bRatio,film,rough = [start+(end-start)*blend for start,end in zip(a,b)]
        targetG += surface*(.96*gRatio+.04)
        targetB += surface*(.96*bRatio+.04)
        targetCoat += surface*film
        targetRoughness += surface*rough

        # Correct only the broad dip in stain density, keeping small fibres
        # and dark dents in the red channel as the local grain carrier.
        bins = np.linspace(centers[0],centers[1],16)
        medians = []
        stations = []
        for z in bins:
            patch = sample&(abs(length-z)<.012)
            if np.count_nonzero(patch)>=12:
                medians.append(np.median(pigment[patch,0]))
                stations.append(z)
        if len(stations)<2:
            raise ValueError('Missing longitudinal wrist samples')
        current = np.interp(length,stations,medians)
        redLift += surface*.62*np.clip(red-current,-14,44)

    red = np.maximum(pigment[:,:,0],1)
    wash = np.maximum(pigment[:,:,2]/red-targetB,pigment[:,:,1]/red-targetG)
    mask = timber*Band(-.155,-.109,.010,.052,length)*Ramp(-.54,-.12,ny)
    mask *= Ramp(.028,.245,wash)*Ramp(45,83,varnish[:,:,0])
    # Smooth within the timber mask to avoid following individual pale fibres.
    density = gaussian_filter(timber,2.)
    amount = np.divide(gaussian_filter(mask,2.),np.maximum(.001,density))*timber
    amount = np.clip(.96*amount,0,1)
    rgb = base[:,:,:3].astype('f')
    grain = rgb[:,:,0]+Resize(redLift,base)
    hue = np.stack((np.ones_like(grain),Resize(targetG,base),Resize(targetB,base)),axis=2)
    woodMask = Resize(timber,base)*(1-Ramp(23,83,Resize(orm[:,:,2],base)))
    luma = np.array([.2126,.7152,.0722],dtype='f')
    gain = hue@luma
    lightChange = rgb@luma-grain*gain
    localChange = gaussian_filter(lightChange*woodMask,3.)/np.maximum(.001,gaussian_filter(woodMask,3.))
    # Carry the original light/dark detail of pores through the hue change.
    grain += np.clip((lightChange-localChange)/gain,-15,15)
    stain = grain[:,:,None]*hue
    weight = Resize(amount,base)*woodMask*Ramp(45,83,Resize(coat[:,:,0],base))
    color = base.copy()
    color[:,:,:3] = np.rint(np.clip(rgb+weight[:,:,None]*(stain-rgb),0,255))

    # Reduce only the excess broad coat. The finer gloss variation from use
    # remains on top of the restored pigment and still reacts to moving light.
    result = coat.copy()
    openFilm = Ramp(60,100,coat[:,:,0].astype('f'))
    for channel,target,strength in [(0,targetCoat,.87),(1,targetRoughness,.56)]:
        low = gaussian_filter(varnish[:,:,channel]*timber,2.)/np.maximum(.001,density)
        excess = amount*np.maximum(0,low-target)
        corrected = coat[:,:,channel].astype('f')-strength*openFilm*Resize(excess,coat)
        result[:,:,channel] = np.rint(np.clip(corrected,0,255))
    return (BlendImage(doc,views,baseIndex,base,color)
            + BlendImage(doc,views,coatIndex,coat,result))
