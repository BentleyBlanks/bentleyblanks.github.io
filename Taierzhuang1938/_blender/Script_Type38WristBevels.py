"""Blend the visible wrist bevels into the worn lacquer and steel trim."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38HeelPatina import FilterScan, ReadGrain
from Script_Type38RearDisplayFairing import FaceAreas
from Script_Type38SeatFit import PLATE, STOCK, Store, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, StockShadingBasis, SurfaceAtlas
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def ShoulderBand(position):
    _, up, length = np.moveaxis(position, -1, 0)
    return Band(-.107, -.069, -.024, .024, length)*Ramp(.002, .016, up)


def BlendBevelNormals(doc, views, part):
    entry, (positions, normals, tangents) = Track(doc, views, part)
    side = positions[:,0]
    weight = ShoulderBand(positions)
    target = normals.copy()
    if part == STOCK:
        # Smooth the transition between the vertical wood side and the top
        # lacquer without disturbing the outermost tangent of either face.
        weight *= Band(.12,.36,.78,.94, normals[:,1]) * Ramp(.26,.60,abs(normals[:,0]))
        target[:,0] = np.sign(normals[:,0])*.64
        target[:,1] = .69
        target[:,2] = .34
        weight *= .49
    else:
        # Roll the upper highlight into both margins of the visible steel.
        # The inset plate and the timber carry the same lengthwise curve.
        weight *= Ramp(.32,.85,normals[:,1])
        target[:,0] += .41*np.tanh(side/.0056)
        target[:,2] += .28
        weight *= .82
    adjusted = Unit(normals + weight[:,None]*(Unit(target)-normals))
    active = weight > 0
    result = normals.copy()
    result[active] = adjusted[active]
    basis = tangents.copy()
    original = basis[active,:3]
    basis[active,:3] = Unit(original - result[active]*(original*result[active]).sum(1)[:,None])
    faces = entry[3]
    areas = FaceAreas(positions,faces)
    before = (areas*normals[faces].mean(1)).sum(1)
    after = (areas*result[faces].mean(1)).sum(1)
    if np.any((before>0)&(after<=0)):
        raise ValueError('Inverted bevel shading')
    Store(doc,views,entry,(positions,result,basis))


def DressWornLacquer(doc, views, cache):
    primitive, material, span = Surface(doc, STOCK)
    layer = material['extensions']['KHR_materials_clearcoat']
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    coatIndex, coat = Texture(doc, views, layer['clearcoatTexture'])
    field, covered, _ = SurfaceAtlas(doc, views, primitive, base.shape[1::-1], padding=4,indexSpan=span)
    weight = ShoulderBand(field[:,:,:3])*covered
    weight *= (1-Ramp(25,93,Resize(orm[:,:,2],base)))*Ramp(60,115,Resize(coat[:,:,0],base))
    weight *= Ramp(96,227,Resize(orm[:,:,0],base))
    upper = Ramp(-.08,.70,field[:,:,4])
    # Project the scanned pore heights across the rolled surface. Both
    # projections run lengthwise along the grain and meet across UV seams.
    rows,cols,n,t,b = StockShadingBasis(doc,views,primitive,field,weight>.001)
    side,up,along = field[rows,cols,:3].T
    blend = n[:,1]**2 / np.maximum(.001, n[:,0]**2+n[:,1]**2)
    poreScan = gaussian_filter(FilterScan(cache,'pores',7),1.05)
    def PoreHeight(x,y,z):
        sidePores = ReadGrain(poreScan,.31+3.7*y,.29+2.45*z)
        topPores = ReadGrain(poreScan,.61+3.7*x,.47+2.45*z)
        return np.tanh(((1-blend)*sidePores+blend*topPores)/13.)
    height = PoreHeight(side,up,along)
    fleck = np.zeros_like(weight)
    fleck[rows,cols] = height
    # Use the same heightfield for microrelief, colour, and varnish breakup.
    delta = .000085
    gradient = np.column_stack([(PoreHeight(side+dx,up+dy,along+dz)
                                 -PoreHeight(side-dx,up-dy,along-dz))/(2*delta)
                                for dx,dy,dz in delta*np.eye(3)])
    prior = normal[rows,cols,:3].astype('f')/127.5-1
    slope = np.column_stack(((gradient*t).sum(1),(gradient*b).sum(1),np.zeros_like(height)))
    relief = normal.copy()
    relief[rows,cols,:3] = np.rint((1+Unit(prior-.000046*weight[rows,cols,None]*slope))*127.5)
    color = base.copy()
    rgb = base[:,:,:3].astype('f')
    # Stain in the dark fibres survives wear. Reduce the red cast of the
    # exposed grain while preserving its luminance variation.
    luma = rgb @ np.array([.35,.51,.14],dtype='f')
    exposed = weight*(.27+.46*upper)*(.62+.38*Ramp(57,140,luma))
    pale = luma[...,None]*[1.02,1.00,.98]+[1.,2.,4.]
    rgb += exposed[...,None]*(pale-rgb)
    rgb += (weight*fleck)[...,None]*[12.,11.,10.]
    color[:,:,:3] = np.rint(np.clip(rgb,0,255))
    maps = orm.copy()
    rough = orm[:,:,1].astype('f')
    maps[:,:,1] = np.rint(np.clip(rough-Resize(13*weight*fleck,orm),0,255))
    film = coat.copy()
    contact = Resize(weight*upper,coat)
    strength = coat[:,:,0].astype('f')
    film[:,:,0] = np.rint(strength+.68*contact*(233-strength))
    roughness = coat[:,:,1].astype('f')
    film[:,:,1] = np.rint(np.clip(roughness+.62*contact*(100-roughness)-Resize(18*weight*fleck,coat),0,255))
    return (BlendImage(doc,views,baseIndex,base,color)+BlendImage(doc,views,coatIndex,coat,film)
            + BlendImage(doc,views,ormIndex,orm,maps)+BlendImage(doc,views,normalIndex,normal,relief))


def DressSteelTrim(doc, views, cache):
    primitive, material, span = Surface(doc, PLATE)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc,views,primitive,orm.shape[1::-1],span)
    side, _, along, nx, ny, _, _ = np.moveaxis(field,-1,0)
    weight = ShoulderBand(field[:,:,:3])*covered*Ramp(.06,.59,ny)
    weight *= Ramp(135,225,Resize(orm[:,:,2],field))
    texture = gaussian_filter(FilterScan(cache,'steel',7),.8)
    active = weight > 0
    grain = np.zeros_like(weight)
    grain[active] = np.tanh(ReadGrain(texture,.39+6.2*side[active],.44+3.8*along[active])/13.)
    worn = Ramp(-.48,.65,grain)*(.44+.56*Ramp(.15,.55,abs(nx)))
    oxide = weight*(1-worn)
    rgb = base[:,:,:3].astype('f')
    rgb += Resize(oxide,base)[...,None]*[0,-4,-10]
    rgb += Resize(weight*grain,base)[...,None]*[8,7,6]
    color = base.copy()
    color[:,:,:3] = np.rint(np.clip(rgb,0,255))
    maps = orm.copy()
    maps[:,:,1] = np.rint(np.clip(orm[:,:,1].astype('f')+Resize(weight*(7-18*worn),orm),0,255))
    metal = orm[:,:,2].astype('f')
    maps[:,:,2] = np.rint(metal+Resize(weight,orm)*(Resize(249-5*(1-worn),orm)-metal))
    return BlendImage(doc,views,baseIndex,base,color)+BlendImage(doc,views,ormIndex,orm,maps)


def FinishWristBevels(doc, views, cache):
    for part in (STOCK,PLATE):
        BlendBevelNormals(doc,views,part)
    images = DressWornLacquer(doc,views,cache)+DressSteelTrim(doc,views,cache)
    doc['asset']['extras']['version'] = 'Type38_WristBevels113'
    return {'images':sorted(set(images)), 'referencePhotos':[40,44]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--cache',type=Path,default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_RearSurfaceTone112'
    manifest['wristBevels'] = FinishWristBevels(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
