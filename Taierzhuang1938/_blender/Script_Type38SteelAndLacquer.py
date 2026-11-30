"""Refine steel wear and the exposed stock lacquer on the display prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38HeelPatina import FilterScan, ReadGrain
from Script_Type38RearDiskStep import FacetPlanes
from Script_Type38SeatFit import STOCK, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, StockShadingBasis, SurfaceAtlas
from Script_Type38TailProfile import DISK
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodTone import Band


def FinishDiskWear(doc, views, cache):
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    if not (base.shape[:2] == orm.shape[:2] == normal.shape[:2]):
        raise ValueError('The exterior disk maps must use the same chart resolution')
    field, covered, valid = SurfaceAtlas(doc,views,primitive,base.shape[1::-1],padding=3,indexSpan=span)
    center, halfSpan, _, _ = DiscFrame(doc,views)
    x,y = np.moveaxis((field[:,:,:2]-center[:2])/halfSpan,-1,0)
    radius = np.hypot(x,y)
    u = (np.arange(base.shape[1])+.5)/base.shape[1]
    face = covered*(u<.74)*Ramp(.23,.68,field[:,:,5])
    engraving = face*Ramp(.177,.244,radius)
    centerMask = face*(1-Ramp(.12,.172,radius))
    rim = face*Ramp(.105,.145,radius)*(1-Ramp(.19,.23,radius))
    scan = gaussian_filter(FilterScan(cache,'steel',7.),.8)
    broad = np.tanh(ReadGrain(scan,.34+.062*x+.021*y,.54+.066*y-.012*x)/13.)
    fleck = np.tanh(ReadGrain(scan,.59+.38*x-.17*y,.26+.32*y+.12*x)/12.)
    main,cross = FacetPlanes(x,y)
    oldField = np.minimum(main,.065+.935*cross)
    primary = .23-.09*Ramp(.27,.90,radius)+.12*broad
    wornField = oldField+primary*(main-oldField)
    crest = Ramp(.42,.86,wornField)
    wear = np.clip(.53+.25*broad+.23*fleck,0,1)
    oxide = engraving*(1-.63*crest)*(.33+.67*wear)
    rubbed = engraving*crest*(.65+.35*(1-wear))
    # The diffuse colour follows wear and oxidation. Highlights move with
    # the light through the normal and roughness maps.
    rgb = base[:,:,:3].astype('f')
    rgb += oxide[...,None]*[-14,-17,-22] + rubbed[...,None]*[9,9,7]
    rgb += (5*fleck*engraving)[...,None]
    # Thin, interrupted scuffs cross the small worn central patch.
    def CenterWear(px,py):
        # Three patches of short, broken marks cross the softer surface grain.
        # The marks share one heightfield across all PBR channels.
        grit = np.tanh(ReadGrain(scan,.74+1.28*px-.26*py,.33+1.04*py+.19*px)/14.)
        lines = np.zeros_like(px)
        for cx,cy,extent,tilt in [(-.022,.024,.055,.16),(.037,-.041,.038,.24),(-.062,-.052,.031,-.08)]:
            along = (px-cx)+(py-cy)*tilt
            across = (py-cy)-(px-cx)*tilt
            for offset,shift,gain in [(0.,0.,1.),(.012,.009,.69),(-.009,-.012,.43)]:
                mark = np.exp(-((across-offset)/.0038)**2-((along-shift)/extent)**4)
                lines = np.maximum(lines,gain*mark)
        return grit,lines*(.65+.35*Ramp(-.58,.42,grit))
    cupGrain,scratch = CenterWear(x,y)
    centerColor = np.array([106.,101.,88.])+(18*cupGrain)[...,None]+scratch[...,None]*[44.,46.,48.]
    rgb += centerMask[...,None]*(centerColor-rgb)
    rimColor = np.array([158.,156.,148.])+(10*fleck+11*scratch)[...,None]
    rgb += rim[...,None]*(rimColor-rgb)
    color = base.copy()
    color[:,:,:3] = np.rint(np.clip(rgb,0,255))

    maps = orm.copy()
    rough, metal = orm[:,:,1].astype('f'), orm[:,:,2].astype('f')
    bare = engraving*Ramp(193,249,orm[:,:,0].astype('f'))*(1-.77*wear)
    rough += 10*oxide-9*rubbed-8*bare+engraving*4*fleck
    rough += centerMask*(123+18*cupGrain-49*scratch-rough)
    metal += oxide*(195-metal)+rubbed*(244-metal)
    metal += .56*bare*(246-metal)
    metal += centerMask*(218+7*cupGrain+26*scratch-metal)
    rough += rim*(88+9*fleck-rough)
    metal += rim*(230+6*fleck-metal)
    # Occlusion in the cross grooves fades where the surface has worn flat.
    ao = orm[:,:,0].astype('f')
    maps[:,:,0] = np.rint(ao+.58*engraving*(wornField-oldField)*(253-ao))
    maps[:,:,1] = np.rint(np.clip(rough,0,255))
    maps[:,:,2] = np.rint(np.clip(metal,0,255))

    rows,cols,n,t,b = StockShadingBasis(doc,views,primitive,field,(engraving>.001)&valid)
    # Separate the two slopes of the radial grain. Burnishing flattens
    # the sharp crosswise slopes first. The broad outer bevel still turns
    # into a moving glint when viewed in grazing light.
    old = normal[rows,cols,:3].astype('f')/127.5-1
    radial = np.column_stack((x[rows,cols],y[rows,cols],np.zeros(len(rows))))
    radial = Unit(radial-n*(radial*n).sum(1,keepdims=True))
    around = np.cross(n,radial)
    slope = (t*old[:,0:1]+b*old[:,1:2])/np.maximum(.12,old[:,2:3])
    def PrimaryHeight(px,py):
        ridge,_ = FacetPlanes(px,py)
        return (.016+.021*np.hypot(px,py))*np.minimum(.91,ridge)
    px,py = x[rows,cols],y[rows,cols]
    step = .0026
    gx = (PrimaryHeight(px+step,py)-PrimaryHeight(px-step,py))/(2*step)
    gy = (PrimaryHeight(px,py+step)-PrimaryHeight(px,py-step))/(2*step)
    firstSlope = -np.column_stack((gx*halfSpan.mean()/halfSpan[0],
                                   gy*halfSpan.mean()/halfSpan[1],np.zeros_like(gx)))
    firstSlope -= n*(firstSlope*n).sum(1,keepdims=True)
    slope += primary[rows,cols,None]*(firstSlope-slope)
    ring = radius[rows,cols]
    worn = wear[rows,cols]
    rounding = Ramp(.54,.97,ring)
    across = (slope*around).sum(1)*(.55+.32*rounding-.12*worn)
    outward = (slope*radial).sum(1)*(.91+.13*rounding-.10*worn)
    outward += .31*Ramp(.20,.72,ring)+.10*rounding
    # Bend the last few texels of the face towards its perimeter. Derive
    # the outward direction from the UV chart in the local surface frame.
    chart = valid & (u<.74)
    distance = gaussian_filter(distance_transform_edt(chart).astype('f'),1.7)
    dv,du = np.gradient(distance)
    dy,dx = np.gradient(field[:,:,:3],axis=(0,1))
    alongU,alongV = dx[rows,cols],dy[rows,cols]
    a = (alongU*alongU).sum(1)
    bUV = (alongU*alongV).sum(1)
    c = (alongV*alongV).sum(1)
    # Only the direction is needed, so the common Gram determinant cancels.
    edge = alongU*(bUV*dv[rows,cols]-c*du[rows,cols])[:,None]
    edge += alongV*(bUV*du[rows,cols]-a*dv[rows,cols])[:,None]
    edge -= n*(n*edge).sum(1,keepdims=True)
    edge /= np.maximum(1e-25,np.linalg.norm(edge,axis=1,keepdims=True))
    roll = .91*(1-Ramp(0,.051*base.shape[1],distance[rows,cols]))
    target = Unit(n+across[:,None]*around+outward[:,None]*radial+roll[:,None]*edge)
    local = np.column_stack([(target*axis).sum(1) for axis in (t,b,n)])
    relief = normal.copy()
    blend = engraving[rows,cols,None]
    relief[rows,cols,:3] = np.rint(127.5*(1+Unit(old+blend*(local-old))))
    # Interrupt the reflection on the worn centre with the same small
    # scratches used in the colour and roughness. Keep their relief shallow.
    rows,cols,n,t,b = StockShadingBasis(doc,views,primitive,field,(centerMask>.001)&valid)
    cx,cy=x[rows,cols],y[rows,cols]
    def ScuffedHeight(px,py):
        fine,marks=CenterWear(px,py)
        return .00058*fine-.0017*marks
    spacing=.0016
    gx=(ScuffedHeight(cx+spacing,cy)-ScuffedHeight(cx-spacing,cy))/(2*spacing)
    gy=(ScuffedHeight(cx,cy+spacing)-ScuffedHeight(cx,cy-spacing))/(2*spacing)
    reliefSlope=-np.column_stack((gx,gy,np.zeros(len(rows))))
    correction=np.column_stack([(reliefSlope*axis).sum(1) for axis in (t,b,n)])
    local=normal[rows,cols,:3].astype('f')/127.5-1
    relief[rows,cols,:3]=np.rint(127.5*(1+Unit(local+centerMask[rows,cols,None]*correction)))
    padding = (engraving>.001)&~valid
    if np.any(padding):
        nearest = distance_transform_edt(~valid,return_distances=False,return_indices=True)
        relief[padding] = relief[nearest[0][padding],nearest[1][padding]]
    images = (BlendImage(doc,views,baseIndex,base,color)
              + BlendImage(doc,views,normalIndex,normal,relief)
              + BlendImage(doc,views,ormIndex,orm,maps))
    return images


def GradeStockTop(doc,views):
    primitive, material, span = Surface(doc,STOCK)
    coatSlot = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    baseIndex,base = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    coatIndex,coat = Texture(doc,views,coatSlot)
    _,orm = Texture(doc,views,material['occlusionTexture'])
    field,covered = Raster(doc,views,primitive,orm.shape[1::-1],span)
    top = covered*Band(.085,.124,.216,.246,field[:,:,2])*Ramp(.29,.85,field[:,:,4])
    # The exposed wood continues underneath the bright moving reflection.
    # Preserve the dark inlay, dents and the matte cut end.
    top *= 1-Ramp(22,86,Resize(orm[:,:,2],field))
    top *= Ramp(103,221,Resize(orm[:,:,0],field))*Ramp(52,115,Resize(coat[:,:,0],field))
    rgb = base[:,:,:3].astype('f')
    grain = Ramp(52,133,rgb[:,:,0])
    colour = base.copy()
    gain = (.68+.32*grain)*Resize(top,base)
    colour[:,:,:3] = np.rint(np.clip(rgb+gain[...,None]*([.062,.048,-.02]*rgb+[11,6,0]),0,255))
    film = coat.copy()
    weight = Resize(top,coat)
    film[:,:,0] = np.rint(coat[:,:,0]+.39*weight*(231-coat[:,:,0].astype('f')))
    roughness = coat[:,:,1].astype('f')
    film[:,:,1] = np.rint(np.maximum(0,roughness-3.*weight))
    return BlendImage(doc,views,baseIndex,base,colour)+BlendImage(doc,views,coatIndex,coat,film)


def FinishSteelAndLacquer(doc, views, cache):
    images = FinishDiskWear(doc,views,cache) + GradeStockTop(doc,views)
    doc['asset']['extras']['version'] = 'Type38_SteelAndLacquer114'
    return {'images':sorted(set(images)),'referencePhotos':[40,44,49]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--cache',type=Path,default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_WristBevels113'
    manifest['steelAndLacquer'] = FinishSteelAndLacquer(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
