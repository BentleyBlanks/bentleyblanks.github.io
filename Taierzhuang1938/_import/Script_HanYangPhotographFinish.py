"""Refine the visible oil and steel wear on the photographed R42 exterior."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

import moderngl
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, find_objects, gaussian_filter, label

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit
from Script_HanYangFrontReturn import PART as FRONT_RETURN, FinishFrontReturn, ReturnAssetCoordinates
from Script_HanYangInsetEdge import FitInsetEdge, RetouchInsetEdge
from Script_HanYangPhotographDetails import CROSS, FORE_BAND, REAR_BAND, TUBE, Tile
from Script_HanYangReferenceFinish import LEAF, SEAT, FOREWOOD, HANDGUARD, STOCK, ReduceNormal, StoreStreams
from Script_HanYangUsageWear import Byte, Linear, Srgb
from Script_HanYangWearAndEdges import AtlasImage, Bake, ConvexTurns, MODEL, PartStreams, ReadAsset, REPORT, Smoothstep

BASE = '173R-20261128R42'
VERSION = '173R-20261130R78'
LOWER_PLATE = 'LowerPlateGuard_FlatSideNarrowReturn'
TARGETS = {STOCK:0, FOREWOOD:1, LEAF:2, SEAT:3, CROSS:4, TUBE:5, REAR_BAND:6, FORE_BAND:8, HANDGUARD:7, FRONT_RETURN:9}
FILMS = {STOCK: (.99,.32), FOREWOOD: (.99,.29)}
COAT_NORMAL_RELIEF = {STOCK: .36, FOREWOOD: .49}
TIMBER = {STOCK, HANDGUARD, FOREWOOD}
LUMA = np.array([.2126,.7152,.0722],np.float32)
VERTEX = """#version 330
in vec2 uv;
in vec3 position, normal;
in vec4 tangent;
in float edge;
out vec3 point, faceNormal;
out vec4 frameTangent;
out float bevel;
void main() {
    gl_Position = vec4(uv*2.-1.,0.,1.);
    point=position;
    faceNormal=normal;
    frameTangent=tangent;
    bevel=edge;
}
"""


def Raster(context, program, name, streams, indices, tile, atlas):
    x,y,w,h=tile
    height,width=atlas[:2]
    uv=(streams['TEXCOORD_0']*(width,height)-(x,y))/(w,h)
    assert np.all(uv>=0) and np.all(uv<=1),name
    uv=uv.astype(np.float32)
    p,n=streams['POSITION'],streams['NORMAL']
    edge=np.zeros(len(p),np.float32) if name in TIMBER else ConvexTurns(p,n,indices)
    program['surface']=TARGETS[name]
    program['lower']=tuple(p.min(axis=0))
    program['upper']=tuple(p.max(axis=0))
    draw={'uv':uv,'position':p,'normal':n,'tangent':streams['TANGENT'],'edge':edge}
    sizes=(4,2,4,4)
    if name in FILMS:
        sizes+=(3,4,1,3)
    if name==LEAF:
        sizes+=(3,)
    if name==FORE_BAND:
        sizes+=(3,4)
    masks,slopes,hit,woodTreatment,*finishRegions=Bake(context,program,(w,h),sizes,[(draw,indices)])
    if finishRegions:
        woodTreatment=np.concatenate((woodTreatment,*finishRegions),axis=2)
    covered=hit[:,:,0]==255
    flank=hit[:,:,1]
    detail=hit[:,:,2:]
    assert covered.any(),name
    if not covered.all():
        nearest=distance_transform_edt(~covered,return_distances=False,return_indices=True)
        masks=masks[nearest[0],nearest[1]]
        slopes=slopes[nearest[0],nearest[1]]
        flank=flank[nearest[0],nearest[1]]
        detail=detail[nearest[0],nearest[1]]
        woodTreatment=woodTreatment[nearest[0],nearest[1]]
    return masks,slopes,covered,flank,detail,woodTreatment


def ResizeMask(channel, shape):
    return np.asarray(Image.fromarray(channel).resize(shape,Image.Resampling.BOX),np.float32)/255.


def RefineTimberAlbedo(base, masks, detail):
    """Use the authored walnut pigment and add subtle colour in exposed fibres."""
    active=masks[:,:,0]>0
    if not active.any():
        return
    stain=masks[:,:,0][active].astype(np.float32)/255.
    grain=detail[:,:,0][active].astype(np.float32)/255.
    cuts=Smoothstep(.070,.590,masks[:,:,3][active].astype(np.float32)/255.)
    rgb=Linear(base[active])
    rgb*=(1.+.10*stain*(grain-.5))[:,None]
    fibres=cuts*(.0015+.149*(rgb@LUMA))*(.72+.28*grain)
    rgb+=fibres[:,None]*np.array([1.15,.98,.72],np.float32)
    base[active]=Byte(Srgb(rgb))


def PatinaContrast(values, coverage, scale):
    centre=np.average(values,weights=coverage+1.e-7)
    return np.clip(1.+scale*coverage*(values-centre),.41,1.7)


def RefineStockPolish(oil, polishing, roughnessFactor, weightFactor):
    weight=oil[:,:,0].astype(np.float32)*weightFactor/255.
    rough=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    glossy=ResizeMask(polishing,oil.shape[1::-1])*Smoothstep(.74,.99,weight)
    rough+=(.067-rough)*(.93*glossy)
    oil[:,:,1]=Byte(rough/roughnessFactor)


def RefineStockSatin(oil, fields, roughnessFactor, weightFactor):
    shape=oil.shape[1::-1]
    coverage=oil[:,:,0].astype(np.float32)*weightFactor/255.
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    unbroken=Smoothstep(.12,.57,coverage)
    heel=ResizeMask(fields[:,:,4],shape)*unbroken
    wrist=ResizeMask(fields[:,:,5],shape)*unbroken
    roughness+=np.maximum(.293-roughness,0.)*.86*heel
    roughness+=np.maximum(.215-roughness,0.)*.82*wrist
    coverage*=1.-.31*heel-.324*wrist
    oil[:,:,0]=Byte(coverage/weightFactor)
    oil[:,:,1]=Byte(roughness/roughnessFactor)


def RefineForewoodShoulders(oil, fields):
    """Reduce the surviving oil film across the abraded shoulder."""
    coverage=oil[:,:,0].astype(np.float32)/255.
    shoulder=ResizeMask(fields[:,:,6],oil.shape[1::-1])
    surviving=1.-.52*Smoothstep(.66,.96,coverage)
    coverage*=1.-.50*shoulder*surviving
    oil[:,:,0]=Byte(coverage)


def RefineForewoodVarnish(orm, oil, masks, fields):
    """Follow the changing width of the surviving varnish along the forewood."""
    wear,end,heel,crown=fields[:,:,7:11].astype(np.float32).transpose(2,0,1)/255.
    dents=Smoothstep(.06,.44,masks[:,:,3].astype(np.float32)/255.)
    intact=1.-.76*dents
    surface=orm[:,:,1].astype(np.float32)/255.
    surface+=.53*wear*np.maximum(.79-surface,0.)
    orm[:,:,1]=Byte(surface)

    weightFactor,roughnessFactor=FILMS[FOREWOOD]
    shape=oil.shape[1::-1]
    wornFilm,nearBand,earlyFilm,upperFilm=(ResizeMask(Byte(v*intact),shape) for v in (wear,end,heel,crown))
    coverage=oil[:,:,0].astype(np.float32)*weightFactor/255.
    remainingFilm=Smoothstep(.035,.086,coverage)
    coverage*=1.-.67*wornFilm*Smoothstep(.127,.411,coverage)
    surviving=np.maximum.reduce((.43*nearBand,.155*earlyFilm,.135*upperFilm))
    coverage+=surviving*remainingFilm*(weightFactor-coverage)
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    wornCoat=wornFilm*Smoothstep(.14,.48,coverage)
    roughness+=.76*wornCoat*np.maximum(.278-roughness,0.)
    roughness+=(.227-roughness)*np.maximum(.68*nearBand,.39*earlyFilm)*remainingFilm
    lowerAbrasion=ResizeMask(fields[:,:,11],shape)
    coverage*=1.-.79*lowerAbrasion
    oil[:,:,0]=Byte(coverage/weightFactor)
    oil[:,:,1]=Byte(roughness/roughnessFactor)


def RefineStockHandledSide(orm, oil, brush, roughnessFactor):
    """Soften the worn side of the wrist while the remaining varnish catches light."""
    handled=ResizeMask(brush,oil.shape[1::-1])
    coverage=oil[:,:,0].astype(np.float32)/255.
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    coverage*=1.-.983*handled
    roughness+=(np.maximum(.310,roughness)-roughness)*.82*handled
    oil[:,:,0]=Byte(coverage)
    oil[:,:,1]=Byte(roughness/roughnessFactor)
    body=brush.astype(np.float32)/255.
    surface=orm[:,:,1].astype(np.float32)/255.
    surface+=(np.maximum(.826,surface)-surface)*.90*body
    orm[:,:,1]=Byte(surface)


def RefineStockCrownWear(orm, oil, masks, detail, treatment):
    facing=masks[:,:,0].astype(np.float32)/255.
    impressions=Smoothstep(.048,.37,masks[:,:,3].astype(np.float32)/255.)
    finish=detail[:,:,1].astype(np.float32)/128.
    handled=treatment[:,:,6].astype(np.float32)/255.
    waist=facing*(1.-handled)*Smoothstep(.023,.339,1.-finish)
    remnant=facing*(1.-impressions)*Smoothstep(.006,.035,finish-1.)
    remnant*=treatment[:,:,5].astype(np.float32)/255.

    surface=orm[:,:,1].astype(np.float32)/255.
    surface+=.56*waist*np.maximum(.800-surface,0.)
    orm[:,:,1]=Byte(surface)

    weightFactor,roughnessFactor=FILMS[STOCK]
    shape=oil.shape[1::-1]
    wornFilm=ResizeMask(Byte(waist),shape)
    survivingFilm=ResizeMask(Byte(remnant),shape)
    coverage=oil[:,:,0].astype(np.float32)*weightFactor/255.
    coverage*=1.-.80*wornFilm
    coverage+=.105*survivingFilm*(weightFactor-coverage)
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    wornCoat=wornFilm*Smoothstep(.22,.48,coverage)
    roughness+=.91*wornCoat*np.maximum(.306-roughness,0.)
    roughness+=(.165-roughness)*.48*survivingFilm
    oil[:,:,0]=Byte(coverage/weightFactor)
    oil[:,:,1]=Byte(roughness/roughnessFactor)


def RefineWristPolish(oil, masks, fields):
    impressions=Smoothstep(.06,.45,masks[:,:,3].astype(np.float32)/255.)
    crest=fields[:,:,8].astype(np.float32)/255.
    retained=ResizeMask(Byte(crest*(1.-impressions)),oil.shape[1::-1])
    abraded=ResizeMask(fields[:,:,9],oil.shape[1::-1])
    weightFactor,roughnessFactor=FILMS[STOCK]
    coverage=oil[:,:,0].astype(np.float32)*weightFactor/255.
    coverage+=.77*retained*(weightFactor-coverage)
    coverage*=1.-.69*abraded
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    roughness+=(.313-roughness)*.95*retained
    oil[:,:,0]=Byte(coverage/weightFactor)
    oil[:,:,1]=Byte(roughness/roughnessFactor)


def RefineWristGlint(oil, masks, fields):
    dents=Smoothstep(.06,.44,masks[:,:,3].astype(np.float32)/255.)
    polish=fields[:,:,10].astype(np.float32)/255.
    core=ResizeMask(Byte(polish*(1.-dents)),oil.shape[1::-1])
    core=Smoothstep(.13,.84,core)
    worn=ResizeMask(fields[:,:,11],oil.shape[1::-1])
    weightFactor,roughnessFactor=FILMS[STOCK]
    coverage=oil[:,:,0].astype(np.float32)*weightFactor/255.
    coverage+=.64*core*(weightFactor-coverage)
    coverage*=1.-.38*worn
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    roughness+=(np.minimum(.222,roughness)-roughness)*.92*core
    oil[:,:,0]=Byte(coverage/weightFactor)
    oil[:,:,1]=Byte(roughness/roughnessFactor)


def RefineVarnishGrain(name, oil, fields):
    """Break up intact varnish with longitudinal fibre wear and rubbed patches."""
    shape=oil.shape[1::-1]
    region,grain,rubbed=(ResizeMask(channel,shape) for channel in fields[:,:,12:15].transpose(2,0,1))
    weightFactor,roughnessFactor=FILMS[name]
    coverage=oil[:,:,0].astype(np.float32)*weightFactor/255.
    roughness=oil[:,:,1].astype(np.float32)*roughnessFactor/255.
    texture=region*Smoothstep(.14,.52,coverage)*(grain-.5)
    coverage*=1.+.62*texture
    roughness+=np.maximum(-.22*texture,np.minimum(.085-roughness,0.))
    if name==STOCK:
        core=Smoothstep(.59,.91,ResizeMask(fields[:,:,10],shape))
        polish=core*Smoothstep(.27,.61,coverage)
        coverage+=.24*polish*(weightFactor-coverage)
        roughness+=.91*polish*np.minimum(.140-roughness,0.)
        coverage*=1.-.176*rubbed
    else:
        coverage*=1.-.63*rubbed
        roughness+=.61*rubbed*np.maximum(.281-roughness,0.)
    oil[:,:,0]=Byte(coverage/weightFactor)
    oil[:,:,1]=Byte(roughness/roughnessFactor)


def DressWood(name, orm, normal, oil, masks, slopes, detail, woodTreatment, beforeWeight, covered):
    zone,polish,matte,scuff=(masks.astype(np.float32)/255.).transpose(2,0,1)
    active=zone>=1./255.
    marks,outside=scuff[active],zone[active]
    oldAo=orm[:,:,0][active].astype(np.float32)/255.
    rough=orm[:,:,1][active].astype(np.float32)/255.
    relief=(slopes[active].astype(np.float32)-128.)/380.
    patina=detail[:,:,0][active].astype(np.float32)/255.
    if name==STOCK:
        patches=matte[active]
        finishProfile=detail[:,:,1][active].astype(np.float32)/128.
        dry=Smoothstep(.19,.77,1.-finishProfile)
        burnish=Smoothstep(.03,.49,finishProfile-1.)*(1.-Smoothstep(.07,.48,marks))
        rough+=.118*patches+.221*marks-.054*polish[active]+.102*outside*(.5-patina)+.241*dry
        rough-=.151*burnish
        grainAo=.065*outside*Smoothstep(.04,.35,.5-patina)
        ao=oldAo*(1.-np.maximum(grainAo,.20*Smoothstep(.045,.54,marks)))
        polished=woodTreatment[:,:,2][active].astype(np.float32)/255.
        polished*=(1.-Smoothstep(.044,.279,marks))*(1.-.62*dry)
        normal[active]=ReduceNormal(normal[active],1.-.91*polished,
                                    relief*(1.-.76*polished)[:,None])
    else:
        depth=Smoothstep(.13,.61,1.-oldAo)
        rough+=.164*marks+.093*matte[active]-.082*polish[active]+.070*outside*(.5-patina)
        grainAo=.039*outside*Smoothstep(.07,.37,.5-patina)
        ao=oldAo*(1.-np.maximum(grainAo,.108*Smoothstep(.14,.68,marks)))
        normal[active]=ReduceNormal(normal[active],1.-.31*outside*depth,relief)
    filmArea,filmGrain=woodTreatment[active,12:14].astype(np.float32).T/255.
    porousWear=filmArea*(1.-Smoothstep(.23,.48,filmGrain))
    surfaceWear=filmArea
    if name==STOCK:
        surfaceWear=surfaceWear*(1.-.89*woodTreatment[active,10].astype(np.float32)/255.)
    rough+=.064*surfaceWear*(.5-filmGrain)
    fineAo=.021*surfaceWear*(1.-Smoothstep(.23,.48,filmGrain))
    orm[:,:,0][active]=Byte(ao*(1.-.032*porousWear-fineAo))
    orm[:,:,1][active]=Byte(np.clip(rough,.16,.86))

    shape=oil.shape[1::-1]
    side=ResizeMask(masks[:,:,0],shape)
    shine=ResizeMask(masks[:,:,1],shape)
    breaks=ResizeMask(masks[:,:,3],shape)
    old=oil[:,:,0].astype(np.float32)/255.
    newWeight=FILMS[name][0]
    if name==STOCK:
        matteFilm=ResizeMask(masks[:,:,2],shape)
        hold=1.-.27*side*(1.-shine)
        strength=(beforeWeight*hold+(.96-beforeWeight)*shine)*(1.-.39*matteFilm*matteFilm)
        absorbed=.91
    else:
        islands=Smoothstep(.28,.70,shine)*side
        retained=beforeWeight*(1.-.47*side*(1.-islands))
        strength=retained+(newWeight-beforeWeight)*islands
        absorbed=.62
    # Retune the coverage of the original oil mask before packing the layer.
    coat=old*strength*(1.-absorbed*breaks)
    if name==STOCK:
        contrast=1.17+1.17*Smoothstep(.255,.55,coat)
    else:
        contrast=.36+1.99*Smoothstep(.42,.74,coat)
    weight=1.+Smoothstep(.06,.58,side)*(contrast-1.)
    finishMap=ResizeMask(detail[:,:,1],shape)*(255./128.)
    intact=1.-Smoothstep(.16,.57,breaks)
    gain=np.maximum(finishMap-1.,0.)*intact
    coat*=weight*(np.minimum(finishMap,1.)+gain)
    if name==STOCK:
        # Intact varnish widens the satin lobe around the crown's rubbed shoulder.
        satin=Smoothstep(.035,.38,gain)
        coat+=.095*satin*side*shine*intact
        roundedShoulder=ResizeMask(woodTreatment[:,:,1],shape)
        coatRoughness=.109+.116*satin+.093*roundedShoulder*intact
        polishedCrest=ResizeMask(woodTreatment[:,:,2],shape)*intact*Smoothstep(.61,.91,coat)
        coatRoughness+=(.104-coatRoughness)*(.96*Smoothstep(.231,.763,polishedCrest))
    else:
        satin=Smoothstep(.035,.52,gain)
        coat+=.37*gain*side*(.34+.66*islands)*Smoothstep(.08,.58,old)
        rubbedFlank=ResizeMask(woodTreatment[:,:,0],shape)
        retained=rubbedFlank*(1.-Smoothstep(.055,.36,breaks))*Smoothstep(.105,.44,coat)
        coat+=.158*retained*(.66+.34*islands)
        coat*=.69+.31*Smoothstep(.16,.41,coat)
        sweep=ResizeMask(woodTreatment[:,:,1],shape)
        unbroken=(1.-Smoothstep(.032,.235,breaks))*Smoothstep(.176,.44,old)
        sheen=sweep*unbroken
        coat+=.335*sheen*(1.-coat)
        burnished=Smoothstep(.135,.665,sheen)*Smoothstep(.115,.415,coat)
        coat+=.123*burnished*(1.-coat)
        shoulder=Smoothstep(.15,.63,retained)*(1.-Smoothstep(.29,.72,sheen))
        coatRoughness=.136+.058*np.maximum.reduce((satin,.74*retained,.87*sheen))
        coatRoughness+=.024*shoulder-.077*burnished
        survivingFilm=ResizeMask(woodTreatment[:,:,2],shape)
        survivingFilm*=Smoothstep(.177,.435,old)*(1.-Smoothstep(.032,.211,breaks))
        satinShoulder=Smoothstep(.304,.765,survivingFilm)*(1.-.73*burnished)
        coat=np.maximum(coat,.458*survivingFilm+.049*satinShoulder)
        satinReturn=Smoothstep(.174,.596,survivingFilm)*(1.-.73*burnished)
        coatRoughness+=(.272-coatRoughness)*(.94*satinReturn)
        thinFilm=1.-Smoothstep(.153,.337,coat)
        coat*=1.-.219*thinFilm
        lacquerShoulder=ResizeMask(woodTreatment[:,:,3],shape)
        unbrokenWood=1.-Smoothstep(.042,.211,breaks)
        oldFilm=Smoothstep(.05,.31,old)
        residual=1.06*lacquerShoulder*unbrokenWood*(.66+.34*oldFilm)
        residual*=Smoothstep(.032,.073,coat)
        retainedShoulder=Smoothstep(.14,.62,residual)
        coat=np.maximum(coat,residual)
        coatRoughness+=(.248-coatRoughness)*.87*retainedShoulder
    oil[:,:,0]=Byte(np.clip(coat/newWeight,0.,1.))
    oil[:,:,1]=Byte(coatRoughness/FILMS[name][1])
    if name==STOCK:
        RefineStockPolish(oil,woodTreatment[:,:,3],FILMS[name][1],newWeight)
        RefineStockSatin(oil,woodTreatment,FILMS[name][1],newWeight)
        RefineStockHandledSide(orm,oil,woodTreatment[:,:,7],FILMS[name][1])
        RefineStockCrownWear(orm,oil,masks,detail,woodTreatment)
        RefineWristPolish(oil,masks,woodTreatment)
        RefineWristGlint(oil,masks,woodTreatment)
    elif name==FOREWOOD:
        RefineForewoodShoulders(oil,woodTreatment)
        RefineForewoodVarnish(orm,oil,masks,woodTreatment)
    RefineVarnishGrain(name,oil,woodTreatment)
    BalanceVarnishDetail(name,oil,masks,woodTreatment,covered)


def WeightedBlur(values, coverage, sigma):
    weights=gaussian_filter(coverage,sigma)
    return gaussian_filter(values*coverage,sigma)/np.maximum(weights,1.e-6)


def BalanceVarnishDetail(name, oil, masks, fields, covered):
    """Reduce broad varnish bands and retain detail inside each UV island."""
    shape=oil.shape[1::-1]
    valid=ResizeMask(Byte(covered),shape)>.50
    charts,count=label(valid)
    region=Smoothstep(.04,.74,ResizeMask(fields[:,:,12],shape))
    grain=ResizeMask(fields[:,:,13],shape)
    marks=Smoothstep(.088,.54,ResizeMask(masks[:,:,3],shape))
    weightFactor,roughnessFactor=FILMS[name]
    scales=np.array([weightFactor,roughnessFactor],np.float32)/255.
    original=oil[:,:,:2].astype(np.float32)*scales
    delta=np.zeros_like(original)
    if name==STOCK:
        short,broad,strength,fine=1.13,6.1,(.82,.62),(.192,.223)
        core=Smoothstep(.25,.80,ResizeMask(fields[:,:,10],shape))
        intactPeak=Smoothstep(.48,.78,original[:,:,0])
        region*=(1.-.71*core)*(1.-.86*intactPeak)
    else:
        short,broad,strength,fine=2.3,10.4,(.38,.31),(.11,.156)
    region*=1.-.96*marks
    for chart,bounds in enumerate(find_objects(charts,count),1):
        weights=region[bounds]*(charts[bounds]==chart)
        if float(weights.max())<.065:
            continue
        film=original[bounds]
        signal=grain[bounds]-WeightedBlur(grain[bounds],weights,short)
        signal*=Smoothstep(.08,.54,film[:,:,0])
        secondaryFilm=Smoothstep(.096,.31,film[:,:,0])
        for i in range(2):
            values=film[:,:,i]
            spread=WeightedBlur(values,weights,short)-WeightedBlur(values,weights,broad)
            # Use the surviving film to bound changes that would add gloss.
            accent=signal*fine[i]*(-1. if i==1 else 1.)
            adjustment=accent-strength[i]*spread
            if name==STOCK:
                if i==0:
                    adjustment-=.108*values
                    adjustment=np.minimum(adjustment,0.)+secondaryFilm*np.maximum(adjustment,0.)
                else:
                    adjustment=np.maximum(adjustment,0.)+secondaryFilm*np.minimum(adjustment,0.)
            else:
                gloss=np.maximum(spread,0.) if i==0 else np.minimum(spread,0.)
                adjustment=accent-strength[i]*gloss
            delta[bounds][:,:,i]+=weights*adjustment
    # Extend the varnish correction into the nearest UV padding for mip filtering.
    nearest=distance_transform_edt(~valid,return_distances=False,return_indices=True)
    delta[~valid]=delta[nearest[0][~valid],nearest[1][~valid]]
    result=original+delta
    if name==STOCK:
        polished=Smoothstep(.64,.92,core)*Smoothstep(.58,.84,original[:,:,0])
        result[:,:,0]+=.56*polished*np.maximum(weightFactor-result[:,:,0],0.)
    oil[:,:,:2]=Byte(result/(scales*255.))


def RetouchVarnish(context, program, name, streams, indices, oil, masks, fields):
    """Place the surviving polish on the wrist crest and exposed forewood."""
    points,normals=streams['POSITION'],streams['NORMAL']
    program['surface']=TARGETS[name]
    program['lower']=tuple(points.min(axis=0))
    program['upper']=tuple(points.max(axis=0))
    draw={'uv':streams['TEXCOORD_0'],'position':points,'normal':normals}
    shape=oil.shape[1::-1]
    patches,=Bake(context,program,shape,(3,),[(draw,indices)])
    covered=patches[:,:,2]==255
    assert covered.any(),name
    if not covered.all():
        nearest=distance_transform_edt(~covered,return_distances=False,return_indices=True)
        patches=patches[nearest[0],nearest[1]]
    burnished,worn=patches[:,:,:2].astype(np.float32).transpose(2,0,1)/255.
    factor=FILMS[name][0]
    coverage=oil[:,:,0].astype(np.float32)*factor/255.
    if name==STOCK:
        scars=Smoothstep(.058,.44,ResizeMask(masks[:,:,3],shape))
        grain=ResizeMask(fields[:,:,13],shape)
        retained=.560+.084*(grain-.5)
        coverage+=.88*burnished*(1.-scars)*np.maximum(retained-coverage,0.)
        coverage*=1.-.57*worn
    else:
        coverage-=.84*worn*np.maximum(coverage-.14,0.)
    oil[:,:,0]=Byte(coverage/factor)


def RefineLeafPatina(base, orm, masks):
    """Set the scale of the visible patina on the face, with the rounded rails masked out."""
    zone,edge=masks[:,:,:2].astype(np.float32).transpose(2,0,1)/255.
    face=Smoothstep(.30,.89,zone*(1.-Smoothstep(.073,.68,edge)))
    rgb=Linear(base)
    luminance=rgb@LUMA
    small=WeightedBlur(luminance,face,1.76)
    broad=WeightedBlur(luminance,face,10.0)
    grain=luminance-small
    broadVariation=broad-WeightedBlur(luminance,face,19.5)
    levels=luminance+face*(1.63*grain-.975*(small-broad)+.48*broadVariation)
    rgb*=(np.maximum(.0001,levels)/np.maximum(.0001,luminance))[:,:,None]
    rgb*=1.+face[:,:,None]*np.array([.059,-.136,-.096],np.float32)
    base[:]=Byte(Srgb(rgb))
    rough=orm[:,:,1].astype(np.float32)/255.
    variation=WeightedBlur(rough,face,1.26)-WeightedBlur(rough,face,5.8)
    rough-=variation*.76*face
    orm[:,:,1]=Byte(np.clip(rough,.16,.85))


def RefineSightRailWear(base, orm, masks, detail, treatment):
    upper,lower=treatment[:,:,:2].astype(np.float32).transpose(2,0,1)/255.
    edge=masks[:,:,1].astype(np.float32)/255.
    lowerPolish=lower*(.46+.54*Smoothstep(.159,.666,edge))
    mottling=detail[:,:,0].astype(np.float32)/255.
    rgb=Linear(base)
    rgb*=(1.-.169*upper+.348*lowerPolish+.31*lower*(mottling-.5))[:,:,None]
    rgb*=PatinaContrast(mottling,upper,.65)[:,:,None]
    rgb*=1.+upper[:,:,None]*np.array([.045,-.013,-.029],np.float32)
    rgb*=1.+lowerPolish[:,:,None]*np.array([.103,.001,-.049],np.float32)
    base[:]=Byte(Srgb(rgb))
    rough=orm[:,:,1].astype(np.float32)/255.
    rough+=(np.minimum(.243,rough)-rough)*.70*lowerPolish
    orm[:,:,1]=Byte(np.clip(rough,.16,.85))


def RefineSightRailGrain(base, orm, treatment):
    rails=Smoothstep(.12,.86,np.max(treatment[:,:,:2],axis=2).astype(np.float32)/255.)
    rgb=Linear(base)
    value=rgb@LUMA
    around=WeightedBlur(value,rails,1.86)
    grain=np.clip((value-around)/np.maximum(around,.004),-.53,.53)
    rgb*=(1.+.48*rails*grain)[:,:,None]
    base[:]=Byte(Srgb(rgb))
    roughness=orm[:,:,1].astype(np.float32)/255.
    roughness-=.084*rails*grain
    orm[:,:,1]=Byte(np.clip(roughness,.16,.85))


def RefineSightEdgeFinish(base, orm, treatment):
    """Break up the exposed steel and spread the reflection over the convex return."""
    upper,lower,turn,grain=treatment[:,:,:4].astype(np.float32).transpose(2,0,1)/255.
    rail=Smoothstep(.10,.85,np.maximum(upper,lower))
    exposed=Smoothstep(.31,.77,grain)
    flat=1.-Smoothstep(.05,.65,turn)
    flatLower=lower*flat
    flatUpper=upper*flat
    color=Linear(base)
    exposedSteel=1.+.76*turn*(.76+.24*exposed)
    oxide=1.-.58*flatLower-.168*flatUpper
    abrasion=1.+1.13*rail*(grain-.5)
    color*=(exposedSteel*oxide*abrasion)[:,:,None]
    color*=1.+flatLower[:,:,None]*np.array([.058,-.011,-.061],np.float32)*(1.-.5*exposed[:,:,None])
    base[:]=Byte(Srgb(color))

    roughness=orm[:,:,1].astype(np.float32)/255.
    residual=roughness-WeightedBlur(roughness,rail,1.45)
    satin=.27+.176*(1.-exposed)
    roughness+=(satin-roughness)*.69*rail+.81*rail*residual
    roughness+=(np.maximum(.367,roughness)-roughness)*.74*turn
    orm[:,:,1]=Byte(np.clip(roughness,.16,.85))


def RefineSightSeatOcclusion(orm, treatment):
    """Restore the sampled ambient visibility along the exposed shoulders."""
    left,right=treatment[:,:,:2].astype(np.float32).transpose(2,0,1)/255.
    ambient=orm[:,:,0].astype(np.float32)/255.
    ambient+=left*np.maximum(.597-ambient,0.)+right*np.maximum(.625-ambient,0.)
    orm[:,:,0]=Byte(ambient)


def RefineFrontSteel(name, base, orm, masks, detail, exposedEnd, treatment):
    zone,polish=masks[:,:,:2].astype(np.float32).transpose(2,0,1)/255.
    rgb=Linear(base)
    rough=orm[:,:,1].astype(np.float32)/255.
    if name==TUBE:
        intact=Smoothstep(.163,.814,exposedEnd.astype(np.float32)/255.)
        shoulder=Smoothstep(.161,.60,treatment[:,:,0].astype(np.float32)/255.)
        saturation=intact[:,:,None]*np.array([.029,.006,-.064],np.float32)
        rgb*=(1.-(.33*intact+.09*shoulder))[:,:,None]*(1.-saturation)
        rough+=.022*intact
    else:
        blue=Smoothstep(.092,.59,detail[:,:,1].astype(np.float32)/255.)
        face=blue*zone
        exposed=face*(1.-.47*Smoothstep(.23,.71,polish))
        rgb*=(1.+.175*exposed)[:,:,None]
        rgb*=1.+zone[:,:,None]*np.array([-.041,.006,.042],np.float32)
        rough+=np.maximum(.665-rough,0.)*(.84*face)
    base[:]=Byte(Srgb(rgb))
    orm[:,:,1]=Byte(np.clip(rough,.16,.85))


def RefineFrontPatina(name, base, orm, masks, detail, exposedEnd, treatment):
    """Balance old bluing across the rounded exposed shoulder and the worn band."""
    zone,polish=masks[:,:,:2].astype(np.float32).transpose(2,0,1)/255.
    rgb=Linear(base)
    rough=orm[:,:,1].astype(np.float32)/255.
    if name==TUBE:
        shade,returning=(treatment[:,:,i].astype(np.float32)/255. for i in (1,2))
        oxides=detail[:,:,0].astype(np.float32)/255.
        face=Smoothstep(.09,.62,exposedEnd.astype(np.float32)/255.)
        grain=oxides-np.average(oxides,weights=face+1.e-6)
        rgb*=(1.+(-.195*shade+.168*returning+1.4*face*grain))[:,:,None]
        rough+=.021*shade
    else:
        body=Smoothstep(.10,.62,detail[:,:,1].astype(np.float32)/255.)*zone
        coating=body*(1.-.67*Smoothstep(.23,.69,polish))
        rough+=np.maximum(.722-rough,0.)*(.49*coating)
        rgb*=(1.-.062*coating)[:,:,None]
        rgb*=1.+body[:,:,None]*np.array([-.167,.028,.121],np.float32)
    base[:]=Byte(Srgb(rgb))
    orm[:,:,1]=Byte(np.clip(rough,.16,.85))


def RefineBandPolish(base, orm, detail, treatment):
    """Follow the polished stripe across the curved front band."""
    rubbed,peak=(treatment[:,:,i].astype(np.float32)/255. for i in (0,1))
    fine=detail[:,:,0].astype(np.float32)/255.
    color=Linear(base)
    color*=(1.+.192*rubbed*(.88+.12*fine))[:,:,None]
    color*=1.+rubbed[:,:,None]*np.array([-.148,.002,.182],np.float32)
    color*=(1.+.552*peak)[:,:,None]
    base[:]=Byte(Srgb(color))
    roughness=orm[:,:,1].astype(np.float32)/255.
    roughness+=(np.minimum(.465,roughness)-roughness)*.91*rubbed
    roughness+=(np.minimum(.238,roughness)-roughness)*.79*peak
    orm[:,:,1]=Byte(roughness)


def RefineBandOxide(base, orm, detail, treatment):
    faded,oxides=treatment[:,:,2:4].astype(np.float32).transpose(2,0,1)/255.
    grain=detail[:,:,0].astype(np.float32)/255.
    color=Linear(base)
    color*=1.+faded[:,:,None]*np.array([.55,.85,1.10],np.float32)
    color*=(1.-.56*oxides*(.83+.17*grain))[:,:,None]
    base[:]=Byte(Srgb(color))
    roughness=orm[:,:,1].astype(np.float32)/255.
    roughness+=(.48-roughness)*.33*faded
    roughness+=np.maximum(.441-roughness,0.)*.67*oxides
    orm[:,:,1]=Byte(roughness)


def BalanceBandWear(base, orm, treatment):
    lower,upper,oxidized=treatment[:,:,4:7].astype(np.float32).transpose(2,0,1)/255.
    color=Linear(base)
    color*=1.-lower[:,:,None]*np.array([.22,.19,.15],np.float32)
    color*=1.+upper[:,:,None]*np.array([.21,.24,.32],np.float32)
    color*=(1.-.38*oxidized)[:,:,None]
    base[:]=Byte(Srgb(color))
    roughness=orm[:,:,1].astype(np.float32)/255.
    roughness+=np.maximum(.481-roughness,0.)*.32*oxidized
    orm[:,:,1]=Byte(roughness)


def RefineBandRimFinish(base, orm, detail, treatment):
    lower,upper,oxide=treatment[:,:,4:7].astype(np.float32).transpose(2,0,1)/255.
    rim=np.maximum(lower,upper)
    fine=detail[:,:,0].astype(np.float32)/255.
    grain=fine-np.average(fine,weights=rim+1.e-6)
    color=Linear(base)
    color*=1.+upper[:,:,None]*np.array([.289,.234,.172],np.float32)
    color*=1.+lower[:,:,None]*np.array([-.058,-.030,.052],np.float32)
    color*=(1.+(.97*rim+.094*oxide)*grain)[:,:,None]
    base[:]=Byte(Srgb(color))
    roughness=orm[:,:,1].astype(np.float32)/255.
    roughness-=.172*rim*grain
    orm[:,:,1]=Byte(np.clip(roughness,.16,.85))


def RefineMetalScuffs(name, orm, normal, treatment):
    """Give the exposed steel a worn micro-surface across the existing rounded parts."""
    roughness=orm[:,:,1].astype(np.float32)/255.
    if name==LEAF:
        upper,lower,turn=treatment[:,:,:3].astype(np.float32).transpose(2,0,1)/255.
        rail=Smoothstep(.08,.84,np.maximum(upper,lower))
        worn=np.maximum(rail,.88*turn)
        lowerTurn=turn*Smoothstep(.035,.37,lower)*(1.-.65*upper)
        roughness+=(np.maximum(.468,roughness)-roughness)*.64*lowerTurn
        abrasion=treatment[:,:,4:7]
        amount=1.32
        variation=.32
    else:
        lower,upper=treatment[:,:,4:6].astype(np.float32).transpose(2,0,1)/255.
        worn=np.maximum(lower,upper)
        roughness+=(np.maximum(.514,roughness)-roughness)*.61*lower
        abrasion=treatment[:,:,7:10]
        amount=.77
        variation=.196

    grain=abrasion[:,:,2].astype(np.float32)/255.
    roughness-=variation*worn*(grain-.5)
    orm[:,:,1]=Byte(np.clip(roughness,.16,.85))
    active=worn>=1./255.
    relief=(abrasion[active,:2].astype(np.float32)-128.)/380.
    normal[active]=ReduceNormal(normal[active],np.ones(int(active.sum()),np.float32),
                                relief*(amount*worn[active])[:,None])


def ReturnFinishStreams(streams):
    frame=streams.copy()
    for kind in ("POSITION","NORMAL"):
        frame[kind]=ReturnAssetCoordinates(streams[kind])
    frame["TANGENT"]=streams["TANGENT"].copy()
    frame["TANGENT"][:,:3]=ReturnAssetCoordinates(streams["TANGENT"][:,:3])
    return frame


def RefineReturnFinish(base, orm, normal, slopes, treatment):
    """Give the recessed seam a soft shadow and let the worn rim reflect light."""
    groove,body,upper,lip=(treatment[:,:,i].astype(np.float32)/255. for i in (0,1,2,3))
    rgb=Linear(base)
    rgb*=(1.-.161*body-.668*groove-.235*upper-.132*lip)[:,:,None]
    rgb*=1.+groove[:,:,None]*np.array([-.058,.009,.087],np.float32)
    base[:]=Byte(Srgb(rgb))
    roughness=orm[:,:,1].astype(np.float32)/255.
    roughness+=(np.maximum(.767,roughness)-roughness)*.91*groove
    roughness+=(np.maximum(.633,roughness)-roughness)*.35*upper
    orm[:,:,1]=Byte(roughness)
    visibility=orm[:,:,0].astype(np.float32)/255.
    orm[:,:,0]=Byte(visibility*(1.-.081*Smoothstep(.43,.91,groove)))
    relief=(slopes.astype(np.float32)-128.)/380.
    raised=np.any(relief!=0.,axis=2)
    normal[raised]=ReduceNormal(normal[raised],np.ones(int(raised.sum()),np.float32),relief[raised])


def DressSteel(name, base, orm, normal, masks, slopes, detail, exposedEnd, treatment):
    zone,polish,oxide,grain=(masks.astype(np.float32)/255.).transpose(2,0,1)
    rgb=Linear(base)
    rough,metal=orm[:,:,1:].astype(np.float32).transpose(2,0,1)/255.
    if name==LEAF:
        exposed=Smoothstep(.075,.70,polish)
        panel=zone*(1.-exposed)
        rgb*=(1.-.85*panel)[:,:,None]
        abrasion=(grain-.508)*(.64+.36*oxide)
        grainCentre=np.average(grain,weights=panel*(rgb@LUMA)+1.e-8)
        patina=2.45*abrasion+1.38*(grain-grainCentre)
        rgb*=np.maximum(.25,1.+panel*patina)[:,:,None]
        fine=detail[:,:,0].astype(np.float32)/255.
        lane=detail[:,:,1].astype(np.float32)/255.
        rgb*=PatinaContrast(fine,panel,10.2)[:,:,None]
        end=exposedEnd.astype(np.float32)/255.*panel
        rgb*=PatinaContrast(fine,end,2.51)[:,:,None]
        rgb*=(1.+.442*end-.135*lane)[:,:,None]
        rgb*=1.+panel[:,:,None]*np.array([.059,.006,-.071],np.float32)
        rust=.0047*panel*oxide*(.31+.69*grain)
        rgb+=rust[:,:,None]*np.array([1.,.62,.43],np.float32)
        add=.172*polish+.002*panel*grain+.0043*end*(1.-.49*oxide)
        rough+=(.71+.098*oxide+.074*(grain-.5)-rough)*(.63*panel)+.214*panel*(.5-fine)+.052*lane
    elif name in (SEAT,CROSS):
        body=zone*(1.-Smoothstep(.08,.76,polish))
        flecks=detail[:,:,0].astype(np.float32)/255.
        rgb*=(1.-.52*body)[:,:,None]
        rgb*=PatinaContrast(flecks,body,3.05)[:,:,None]
        rgb+=(.0083*body*oxide*grain)[:,:,None]*np.array([1.,.61,.39],np.float32)
        rough+=(.51+.089*oxide-rough)*(.59*body)+.091*body*(.5-flecks)
        add=.053*polish+.003*zone*grain
    elif name==TUBE:
        oxideFlecks=detail[:,:,0].astype(np.float32)/255.
        exposed=zone*(.44+.56*polish)
        rgb*=PatinaContrast(oxideFlecks,zone,2.24)[:,:,None]
        rgb*=(1.+.44*exposed-.22*zone*oxide*(1.-polish))[:,:,None]
        add=.121*polish+.0165*zone*(.38+.62*grain)*(1.-.44*oxide)
        blueing=detail[:,:,1].astype(np.float32)/255.
        rgb*=(1.-.43*blueing)[:,:,None]
        add*=1.-.58*blueing
        rough+=(.479+.098*oxide+.051*(.5-oxideFlecks)-rough)*(.73*zone)
        rough+=.129*blueing
        intactBlueing=exposedEnd.astype(np.float32)/255.
        rgb*=(1.-.881*intactBlueing)[:,:,None]
        add*=1.-.929*intactBlueing
        rough+=.118*intactBlueing
        metal+=(.981-metal)*(.46*exposed)
        metal+=(.994-metal)*(.78*intactBlueing)
    else:
        rgb*=(1.-.155*zone*oxide*(1.-.77*polish))[:,:,None]
        add=.045*polish+.004*zone*grain*(1.-oxide)
    if name==FORE_BAND:
        bandBlueing=detail[:,:,1].astype(np.float32)/255.
        rgb*=(1.-.52*bandBlueing)[:,:,None]
        add*=1.-.61*bandBlueing
        rough+=.112*bandBlueing*(1.-.48*polish)
    tone=np.array([.97,1.005,1.032] if name in (TUBE,REAR_BAND,FORE_BAND)
                  else [1.,.975,.943],np.float32)
    rgb+=add[:,:,None]*tone
    base[:]=Byte(Srgb(rgb))
    rough+=(.014 if name==LEAF else .06)*zone*oxide*(1.-polish)
    polishedRoughness={LEAF:.169,TUBE:.373}.get(name,.217)
    rough+=(polishedRoughness+.052*oxide-rough)*(.82*polish)
    if name==TUBE:
        satinSteel=.733+.031*oxideFlecks
        roundedSide=treatment[:,:,0].astype(np.float32)/255.
        scattering=np.maximum(Smoothstep(.158,.685,intactBlueing),
                              .92*Smoothstep(.128,.664,roundedSide))
        rough+=np.maximum(satinSteel-rough,0.)*scattering
    metal+=(.993-metal)*(.61*polish)
    orm[:,:,1]=Byte(np.clip(rough,.16,.85))
    orm[:,:,2]=Byte(metal)
    d=(slopes.reshape(-1,2).astype(np.float32)-128.)/380.
    normal[:]=ReduceNormal(normal.reshape(-1,3),(1.-.30*polish).ravel(),d).reshape(normal.shape)
    if name==LEAF:
        RefineLeafPatina(base,orm,masks)
        RefineSightRailWear(base,orm,masks,detail,treatment)
        RefineSightRailGrain(base,orm,treatment)
        RefineSightEdgeFinish(base,orm,treatment)
    elif name in (TUBE,FORE_BAND):
        RefineFrontSteel(name,base,orm,masks,detail,exposedEnd,treatment)
        RefineFrontPatina(name,base,orm,masks,detail,exposedEnd,treatment)
        if name==FORE_BAND:
            RefineBandPolish(base,orm,detail,treatment)
            RefineBandOxide(base,orm,detail,treatment)
            BalanceBandWear(base,orm,treatment)
            RefineBandRimFinish(base,orm,detail,treatment)
    if name in (LEAF,FORE_BAND):
        RefineMetalScuffs(name,orm,normal,treatment)


def FitHandguardCrown(streams):
    points=streams['POSITION'].astype(np.float64)
    low,high=points.min(axis=0),points.max(axis=0)
    size=high-low

    def Profile(points):
        height=(points[:,1]-low[1])/size[1]
        length=(high[2]-points[:,2])/size[2]
        crest=Smoothstep(.50,.96,height)
        middle=Smoothstep(0.38,0.53,length)*(1.-Smoothstep(0.65,0.85,length))
        result=points.copy()
        result[:,1]-=0.145*size[1]*crest*middle
        return result

    fitted,changed=ApplyFit(streams,Profile)
    assert changed.any()
    assert np.array_equal(fitted['POSITION'][:,[0,2]],streams['POSITION'][:,[0,2]])
    return fitted, {
        'part':HANDGUARD,
        'vertices':int(changed.sum()),
        'peakCrownReductionFraction':round(float(((points[:,1]-fitted['POSITION'][:,1])/size[1]).max()),5),
    }


def FitForewoodFlank(streams, inset, limit, rolloff):
    points=streams['POSITION'].astype(np.float64)
    low,high=points.min(axis=0),points.max(axis=0)
    extent=high-low
    q=(points-low)/extent
    length=1.-q[:,2]
    flank=(q[:,0]>.82)&(q[:,1]>.36)&(q[:,1]<.62)
    samples=[]
    for start in np.arange(0.,1.,.1):
        band=flank&(length>=start)&(length<start+.1)
        if band.sum()>=4:
            samples.append((np.median(length[band]),np.percentile(q[band,0],82)))
    assert len(samples)>=6
    stations,widths=np.array(samples).T
    envelope=np.polyfit(stations,widths,2)

    def Profile(points):
        normalized=(points-low)/extent
        x,y,z=normalized.T
        length=1.-z
        crown=np.polyval(envelope,length)
        protrusion=np.maximum(x-(crown-inset),0.)
        reduction=protrusion+.0065*np.expm1(-protrusion/.0065)
        overshoot=np.maximum(reduction-limit,0.)
        reduction=np.minimum(reduction,limit)-rolloff*np.expm1(-overshoot/rolloff)
        central=Smoothstep(.144,.24,length)*(1.-Smoothstep(.759,.866,length))
        rounded=Smoothstep(.183,.294,y)*(1.-Smoothstep(.713,.826,y))
        adjusted=points.copy()
        adjusted[:,0]-=.84*extent[0]*reduction*central*rounded
        return adjusted

    fitted,changed=ApplyFit(streams,Profile)
    assert changed.any()
    assert np.array_equal(fitted['POSITION'][:,1:],streams['POSITION'][:,1:])
    travel=(points[:,0]-fitted['POSITION'][:,0])/extent[0]
    assert travel.max()<.065
    return fitted,{
        'part':FOREWOOD,
        'vertices':int(changed.sum()),
        'maximumFlankReductionFraction':round(float(travel.max()),5),
    }


def FitReflectiveForewood(streams):
    """Fit a continuous shallow curve within the two rounded transitions of the walnut flank."""
    points=streams["POSITION"].astype(np.float64)
    low,high=points.min(axis=0),points.max(axis=0)
    extent=high-low
    x,y,z=((points-low)/extent).T
    length=1.-z
    crest=(x>.79)&(y>.39)&(y<.64)
    samples=[]
    for start in np.arange(0.,1.,.1):
        station=crest&(length>=start)&(length<start+.1)
        if station.sum()>=4:
            samples.append((np.median(length[station]),np.median(x[station])))
    assert len(samples)>=7
    station,width=np.array(samples).T
    centre=np.polyfit(station,width,3)

    def Reshape(points):
        x,y,z=((points-low)/extent).T
        along=1.-z
        height=y-.51
        reference=np.polyval(centre,along)-.009
        flank=reference+.046*height-.147*height**2
        transverse=Smoothstep(.153,.311,y)*(1.-Smoothstep(.855,.928,y))
        axial=Smoothstep(.126,.232,along)*(1.-Smoothstep(.852,.976,along))
        side=Smoothstep(.719,.872,x)
        adjusted=points.copy()
        adjusted[:,0]+=extent[0]*.83*(flank-x)*transverse*axial*side
        return adjusted

    fitted,changed=ApplyFit(streams,Reshape)
    assert np.array_equal(fitted["POSITION"][:,1:],streams["POSITION"][:,1:])
    travel=np.abs(fitted["POSITION"][:,0]-points[:,0])/extent[0]
    assert changed.any() and travel.max()<.075
    return fitted,{
        'part':FOREWOOD,
        'vertices':int(changed.sum()),
        'maximumShoulderTravelFraction':round(float(travel.max()),6),
    }


def FitStockShoulder(streams):
    """Broaden the satin reflection where the photographed walnut crown rounds over."""
    points=streams['POSITION'].astype(np.float64)
    normals=streams['NORMAL']
    low,high=points.min(axis=0),points.max(axis=0)
    extent=high-low
    x,y,_=((points-low)/extent).T
    length=(.258-points[:,2])/(.258+.087)
    shoulder=(normals[:,1]>.824)&(normals[:,0]>.055)&(normals[:,0]<.424)
    samples=[]
    for start in np.arange(.088,.515,.061):
        indices=np.flatnonzero(shoulder&(length>=start)&(length<start+.061))
        if len(indices)<3:
            continue
        slopes=normals[indices,0]/normals[indices,1]
        nearest=np.argsort(np.abs(slopes-.188))[:4]
        selected=indices[nearest]
        samples.append((np.median(length[selected]),np.median(x[selected]),
                        np.median(y[selected]),np.median(slopes[nearest])*extent[0]/extent[1]))
    assert len(samples)>=5
    stations,positions,heights,slopes=np.array(samples).T
    centre=np.polyfit(stations,positions,2)
    crest=np.polyfit(stations,heights,2)
    tangent=np.polyfit(stations,slopes,2)

    def Profile(points):
        x,y,_=((points-low)/extent).T
        length=(.258-points[:,2])/(.258+.087)
        distance=x-np.polyval(centre,length)
        plane=np.polyval(crest,length)-np.polyval(tangent,length)*distance-.0062
        protrusion=np.maximum(y-plane,0.)
        reduction=protrusion+.0018*np.expm1(-protrusion/.0018)
        overshoot=np.maximum(reduction-.0092,0.)
        reduction=np.minimum(reduction,.0092)-.006*np.expm1(-overshoot/.006)
        span=Smoothstep(.105,.187,length)*(1.-Smoothstep(.426,.514,length))
        crossfall=1.-Smoothstep(.079,.161,np.abs(distance))
        adjusted=points.copy()
        adjusted[:,1]-=.85*extent[1]*reduction*span*crossfall
        return adjusted

    fitted,changed=ApplyFit(streams,Profile)
    assert changed.any() and np.array_equal(fitted['POSITION'][:,[0,2]],streams['POSITION'][:,[0,2]])
    travel=(points[:,1]-fitted['POSITION'][:,1])/extent[1]
    assert travel.max()<.025
    return fitted,{
        'part':STOCK,
        'vertices':int(changed.sum()),
        'maximumShoulderReductionFraction':round(float(travel.max()),5),
    }


def FitLowerPlateReturn(doc, blocks):
    """Fit the continuous exterior silhouette of the game model's lower plate."""
    node=next(n for n in doc['nodes'] if n['name']==LOWER_PLATE)
    assert not {'matrix','translation','rotation','scale'}.intersection(node)
    _,_,streams,indices=next(PartStreams(doc,blocks,[node]))
    points=streams['POSITION']
    low,high=points.min(axis=0),points.max(axis=0)
    depth=high[1]-low[1]
    length=high[2]-low[2]

    def Profile(vertices):
        x,y,z=vertices.T
        along=(high[2]-z)/length
        # Stretch the visible depth from the wood seam along the full sloping edge.
        seam = low[1] + depth * (.805 + .17 * along)
        belowSeam = np.minimum(y - seam, 0.)
        stretch = .224 + .105 * along
        return np.column_stack((x, y + belowSeam * stretch, z))

    fitted,changed=ApplyFit(streams,Profile)
    assert changed.any()
    StoreStreams(doc,blocks,node,fitted,indices,streams)
    primitive,=doc['meshes'][node['mesh']]['primitives']
    views={doc['accessors'][primitive['attributes'][key]]['bufferView']
           for key in ('POSITION','NORMAL','TANGENT')
           if not np.array_equal(fitted[key],streams[key])}
    return {'part':LOWER_PLATE,'vertices':int(changed.sum())},views


def Main(source, output):
    if source.resolve()==output.resolve():
        raise ValueError('Use a separate staging directory')
    model=source/MODEL
    report=json.loads((source/REPORT).read_text(encoding='utf8'))
    baseline=sha256(model.read_bytes()).hexdigest()
    assert baseline==report['gameSha256'] and report['exteriorFinish']['version']==BASE
    doc,blocks=ReadAsset(model)
    original=blocks.copy()
    nodes=[n for n in doc['nodes'] if n['name'] in TARGETS]
    groups={}
    profileFit=None
    forewoodFit=None
    stockFit=None
    frontReturn,fittedViews=FinishFrontReturn(doc,blocks)
    lowerPlate,plateViews=FitLowerPlateReturn(doc,blocks)
    fittedViews.update(plateViews)
    for node,slot,streams,indices in PartStreams(doc,blocks,nodes):
        fitted=None
        finishStreams=streams
        if node['name']==HANDGUARD:
            fitted,profileFit=FitHandguardCrown(streams)
            finishStreams=fitted
        elif node['name']==FOREWOOD:
            fitted,forewoodFit=FitForewoodFlank(streams,.071,.059,.015)
            fitted,forewoodShoulder=FitReflectiveForewood(fitted)
            forewoodFit['roundShoulder']=forewoodShoulder
            finishStreams,_=FitForewoodFlank(streams,.039,.037,.013)
        elif node['name']==STOCK:
            fitted,stockFit=FitStockShoulder(streams)
        elif node['name']==FRONT_RETURN:
            finishStreams=ReturnFinishStreams(streams)
        if fitted is not None:
            StoreStreams(doc,blocks,node,fitted,indices,streams)
            primitive,=doc['meshes'][node['mesh']]['primitives']
            fittedViews.update(doc['accessors'][primitive['attributes'][key]]['bufferView']
                               for key in ('POSITION','NORMAL','TANGENT'))
        # Keep wear and AO registered to the surface used to map the photographs.
        groups.setdefault(slot,[]).append((node['name'],finishStreams,indices))
    assert all(fit is not None for fit in (profileFit,forewoodFit,stockFit))
    assert {part for items in groups.values() for part,_,_ in items}==TARGETS.keys()

    records={row['name']:row for row in report['texturePayloads']}
    changed=set()

    def Pixels(image):
        with Image.open(BytesIO(blocks[image['bufferView']])) as picture:
            return np.array(picture.convert('RGB'))

    def Store(image,pixels):
        pixels=np.ascontiguousarray(pixels)
        stream=BytesIO()
        Image.fromarray(pixels).save(stream,'WEBP',lossless=True,method=4)
        payload=stream.getvalue()
        index=image['bufferView']
        if payload==blocks[index]:
            return
        with Image.open(BytesIO(payload)) as decoded:
            assert np.array_equal(np.asarray(decoded.convert('RGB')),pixels),image['name']
        blocks[index]=payload
        records[image['name']].update(sha256=sha256(payload).hexdigest(),
                                      sourceSha256=sha256(pixels.tobytes()).hexdigest())
        changed.add(image['name'])

    statistics={}
    context=moderngl.create_standalone_context()
    shader=Path(__file__).with_name('Shader_HanYangPhotographFinish.frag').read_text(encoding='utf-8-sig')
    program=context.program(vertex_shader=VERTEX,fragment_shader='#version 330\n'+shader)
    varnishProgram=context.program(vertex_shader=VERTEX,fragment_shader='#version 330\n#define VARNISH_MICRODETAIL\n'+shader)
    retouchShader=Path(__file__).with_name('Shader_HanYangVarnishRetouch.frag').read_text(encoding='utf-8-sig')
    retouchProgram=context.program(vertex_shader=VERTEX,fragment_shader='#version 330\n'+retouchShader)
    films={}
    try:
        for slot,parts in groups.items():
            material=doc['materials'][slot]
            pbr=material['pbrMetallicRoughness']
            images=[AtlasImage(doc,ref) for ref in (pbr['baseColorTexture'],pbr['metallicRoughnessTexture'],material['normalTexture'])]
            base,orm,normal=map(Pixels,images)
            assert base.shape==orm.shape==normal.shape
            ao=orm[:,:,0].copy()
            for name,streams,indices in parts:
                tile=Tile(report,name,base.shape)
                x,y,w,h=tile
                area=np.s_[y:y+h,x:x+w]
                partProgram=varnishProgram if name in FILMS else program
                masks,slopes,covered,flank,detail,woodTreatment=Raster(context,partProgram,name,streams,indices,tile,base.shape)
                if name in TIMBER:
                    RefineTimberAlbedo(base[area],masks,detail)
                if name in FILMS:
                    assert len(parts)==1 and not orm[:,:,2].any()
                    coat=material['extensions']['KHR_materials_clearcoat']
                    film=AtlasImage(doc,coat['clearcoatTexture'])
                    oil=Pixels(film)
                    DressWood(name,orm[area],normal[area],oil,masks,slopes,detail,woodTreatment,coat['clearcoatFactor'],covered)
                    RetouchVarnish(context,retouchProgram,name,streams,indices,oil,masks,woodTreatment)
                    strength,roughness=FILMS[name]
                    coatNormal=dict(material['normalTexture'])
                    coatNormal['scale']=coatNormal.get('scale',1.)*COAT_NORMAL_RELIEF[name]
                    coat.update(clearcoatFactor=strength,clearcoatRoughnessFactor=roughness,
                                clearcoatNormalTexture=coatNormal)
                    coat['clearcoatRoughnessTexture']=dict(coat['clearcoatTexture'])
                    films[name]={'weight':strength,'roughness':roughness,'map':film['name'],
                                 'normalScale':coatNormal['scale']}
                    Store(film,oil)
                elif name==FRONT_RETURN:
                    RefineReturnFinish(base[area],orm[area],normal[area],slopes,woodTreatment)
                    assert np.all(orm[area][:,:,0]<=ao[area])
                    ao[area]=orm[area][:,:,0]
                elif name not in TIMBER:
                    DressSteel(name,base[area],orm[area],normal[area],masks,slopes,detail,flank,woodTreatment)
                    if name==SEAT:
                        RefineSightSeatOcclusion(orm[area],woodTreatment)
                        assert np.all(orm[area][:,:,0]>=ao[area])
                        ao[area]=orm[area][:,:,0]
                stats={'tile':list(tile),'coverageMeans':np.round(masks[covered].mean(axis=0)/255.,5).tolist()}
                if name in TIMBER:
                    stats['flankCoverageMean']=round(float(flank[covered].mean())/255.,5)
                statistics[name]=stats
                print(name,stats['coverageMeans'],flush=True)
            if any(name in FILMS for name,_,_ in parts):
                assert np.all(orm[:,:,0]<=ao),material['name']
            else:
                assert np.array_equal(ao,orm[:,:,0]),material['name']
            for image,data in zip(images,(base,orm,normal)):
                Store(image,data)

        inset, insetViews, insetGroups, insetSection = FitInsetEdge(doc, blocks)
        fittedViews.update(insetViews)
        insetTexels = {}
        for slot, parts in insetGroups.items():
            material = doc['materials'][slot]
            pbr = material['pbrMetallicRoughness']
            images = [AtlasImage(doc, ref) for ref in (pbr['baseColorTexture'], pbr['metallicRoughnessTexture'], material['normalTexture'])]
            maps = list(map(Pixels, images))
            for part, streams, indices in parts:
                tile = Tile(report, part, maps[0].shape)
                insetTexels[part] = RetouchInsetEdge(context, part, streams, indices, tile, insetSection, *maps)
            for image, pixels in zip(images, maps):
                Store(image, pixels)
    finally:
        retouchProgram.release()
        varnishProgram.release()
        program.release()
        context.release()

    imageViews={i['bufferView']:i['name'] for i in doc['images']}
    changedViews={i for i,(a,b) in enumerate(zip(original,blocks)) if a!=b}
    assert changedViews-fittedViews=={i for i,name in imageViews.items() if name in changed}
    assert fittedViews<=changedViews
    description='R78 lower plate inset edge'
    exterior=report['exteriorFinish']
    exterior['deviationScope']+=' The surfaceComparisons entries document the exterior bake before the R45 crown and R52 forewood refinements.'
    exterior.update(version=VERSION, photographSurfaceFinish={
        'previousSha256':baseline,'parts':statistics,'films':films,'changedMaps':sorted(changed),
        'handguardProfile':profileFit,'forewoodProfile':forewoodFit,'stockProfile':stockFit,
        'frontReturn':frontReturn,'lowerPlateProfile':lowerPlate,
        'lowerPlateInset':{'parts':inset,'finishedTexels':insetTexels},
    })
    exterior['referenceFinish']['woodFilms'].update(stockClearcoatFactor=FILMS[STOCK][0],
        stockFilmRoughness=FILMS[STOCK][1],forewoodClearcoatFactor=FILMS[FOREWOOD][0],
        forewoodFilmRoughness=FILMS[FOREWOOD][1])
    report['materialMatch']['version']=VERSION
    report['rebake']=description
    report['triangles']+=frontReturn['after']-frontReturn['before']
    assert report['triangles']<=exterior['triangleLimit']
    next(p for p in report['parts'] if p['part']==frontReturn['part'])['gameTriangles']=frontReturn['after']
    doc['asset']['extras']['gameTriangles']=report['triangles']
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    target=output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256']=sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION,len(changed),'image payloads',report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(arg) for arg in sys.argv[1:]))
