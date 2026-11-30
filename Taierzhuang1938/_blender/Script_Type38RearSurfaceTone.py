"""Grade the aged timber shoulder and exposed steel around the display disk."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38HeelPatina import FilterScan, ReadGrain
from Script_Type38RearDisplayFairing import FaceAreas, WeightedNormals
from Script_Type38SeatFit import PLATE, STOCK, Store, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import DISK, Track
from Script_Type38TailSatin import DiscFrame
from Script_Type38WoodTone import Band


def GradeTimber(doc, views, cache):
    primitive, material, span = Surface(doc, STOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    mapIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coatIndex, coat = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, spec = Texture(doc, views, material['extensions']['KHR_materials_specular']['specularTexture'])
    field, covered, _ = SurfaceAtlas(doc, views, primitive, base.shape[1::-1], padding=4, indexSpan=span)
    side, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    region = covered * Band(-.123, -.074, -.017, .036, length) * Ramp(-.009, .012, up)
    upper = Ramp(-.23, .69, ny)
    region *= (.57 + .43 * upper) * (1 - Ramp(25, 93, orm[:, :, 2].astype('f')))
    region *= .46 + .54 * Ramp(90, 224, orm[:, :, 0].astype('f'))
    # Only exposed varnish picks up this wear. Cut end grain at the wood
    # seam has a distinct low-coat finish in the existing lacquer map.
    region *= Ramp(60, 112, Resize(coat[:,:,0].astype('f'), base))
    used = region > 0
    # Worn pores retain some dark stain between the lighter fibres. Sample
    # the grain in object space so the finish follows the rolled wood edge.
    fibre = np.zeros_like(region)
    fibre[used] = np.clip(ReadGrain(FilterScan(cache, 'grain', 9),
                                    .21 + 2.7*side[used] + 1.9*up[used],
                                    .48 + 1.33*length[used]) / 26., -1.7, 1.7)
    rgb = base[:, :, :3].astype('f')
    lightness = .73*rgb[:, :, 0] + .27*rgb[:, :, 1]
    target = lightness[..., None] * [.98, .94, .86] + [12, 13, 14]
    target += fibre[..., None] * [8, 6, 4]
    rubbed = np.sqrt(region) * np.clip(.93 + .07*fibre, .73, 1)
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(rgb + rubbed[..., None]*(target-rgb), 0, 255))

    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    maps[:, :, 1] = np.rint(rough + region*(115-16*upper+6*fibre-rough))
    film = coat.copy()
    filmMask = Resize(region, coat)
    clear = coat[:, :, 0].astype('f')
    film[:, :, 0] = np.rint(clear + filmMask*(Resize(159 + 48*upper, coat)-clear))
    gloss = coat[:, :, 1].astype('f')
    film[:, :, 1] = np.rint(gloss + filmMask*(Resize(109-18*upper+7*fibre, coat)-gloss))
    reflection = spec.copy()
    reflection[:, :, 3] = np.rint(spec[:, :, 3] * (1-.43*Resize(region*upper, spec)))
    return (BlendImage(doc, views, baseIndex, base, color)
            + BlendImage(doc, views, mapIndex, orm, maps)
            + BlendImage(doc, views, coatIndex, coat, film)
            + BlendImage(doc, views, specIndex, spec, reflection))


def GradePlate(doc, views, cache):
    primitive, material, span = Surface(doc, PLATE)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    mapIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[1::-1], span)
    side, _, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    weight = covered * Ramp(.05, .62, ny) * Band(-.067, -.057, -.012, -.004, length)
    curved = Ramp(.10, .57, abs(nx))
    materialMask = Resize(weight, orm) * Ramp(132, 225, orm[:, :, 2].astype('f'))
    materialMask *= .27 + .19*Resize(curved, orm)
    materialMask *= .42 + .58*Ramp(65, 211, orm[:, :, 0].astype('f'))
    used = weight > 0
    grain = np.zeros_like(weight)
    grain[used] = np.clip(ReadGrain(FilterScan(cache, 'steel', 4),
                                    .33+25*side[used], .62+8*length[used]) / 30., -2, 2)
    steel = np.array([142, 143, 136], dtype='f') + (24*curved+13*grain)[..., None]
    rgb = base[:, :, :3].astype('f')
    color = base.copy()
    color[:, :, :3] = np.rint(np.clip(rgb + Resize(materialMask,base)[...,None]*(Resize(steel,base)-rgb),0,255))
    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    metal = orm[:, :, 2].astype('f')
    maps[:, :, 1] = np.rint(rough + materialMask*(Resize(137-35*curved+8*grain,orm)-rough))
    maps[:, :, 2] = np.rint(metal + materialMask*(Resize(212+22*curved+4*grain,orm)-metal))
    return BlendImage(doc, views, baseIndex, base, color) + BlendImage(doc, views, mapIndex, orm, maps)


def LevelOuterBand(doc, views):
    entry, (original, normals, tangents) = Track(doc, views, DISK)
    # The two UV charts share the face rim. Only adjust the centre of the
    # outside band, leaving the face, the curved ends and the recess in place.
    starts = [73*i + int(i >= 13) for i in range(24)]
    if len(original) != starts[-1]+74:
        raise ValueError('Unexpected exterior display-band chart')
    points = original.copy()
    rows = np.stack([original[start:start+73, 1] for start in starts[16:21]])
    low, high = original[:, 1].min(), original[:, 1].max()
    middle = .5*(high+low)
    crown = np.where(rows[1]>middle, rows.max(axis=0), rows.min(axis=0))
    apex = Ramp(.73, .92, abs((crown-middle)/(.5*(high-low))))
    for row, amount in [(16,.76),(17,1.),(18,1.),(19,1.),(20,.96)]:
        band = points[starts[row]:starts[row]+73, 1]
        band += amount*apex*(crown-band)
    # Preserve the authored smooth shading across UV seams.
    faces = entry[3]
    oldAreas = FaceAreas(original.astype('d'), faces)
    newAreas = FaceAreas(points.astype('d'), faces)
    if np.any((newAreas*oldAreas).sum(1)<=0):
        raise ValueError('Reversed triangle on the outer band')
    _, weld = np.unique(original,axis=0,return_inverse=True)
    before = WeightedNormals(oldAreas,weld[faces],weld.max()+1)[weld]
    after = WeightedNormals(newAreas,weld[faces],weld.max()+1)[weld]
    shading = Unit(normals + after-before)
    tangent = tangents.copy()
    tangent[:,:3] = Unit(tangent[:,:3] - shading*(shading*tangent[:,:3]).sum(1,keepdims=True))
    Store(doc,views,entry,(points,shading,tangent))


def DressSidewall(doc, views, cache):
    primitive, material, span = Surface(doc, DISK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    field, covered, _ = SurfaceAtlas(doc, views, primitive, base.shape[1::-1], padding=4, indexSpan=span)
    center, halfSpan, _, _ = DiscFrame(doc, views)
    point = (field[:,:,:3]-center)/(2*halfSpan.mean())
    height, width = covered.shape
    u = (np.arange(width)+.5)/width
    v = (np.arange(height)[:,None]+.5)/height
    row = (v-.025)*72/.83
    along = (u-.75)/.23
    mask = covered * ((u>.74)&(v<.87)) * (1-Ramp(.78,.98,along))
    mask = mask * Ramp(27,31,row)*(1-Ramp(42,46,row))
    used = mask>0
    # Sample all three planes so a wall viewed edge-on by one projection
    # still receives the same short scuffs as its neighbouring facets.
    axes = abs(field[used,3:6])**4
    axes /= np.maximum(1e-8, axes.sum(1,keepdims=True))
    scan = FilterScan(cache,'steel',6)
    grain = np.zeros((height,width),np.float32)
    coarse = np.zeros_like(grain)
    for i in range(3):
        a = point[used,(i+1)%3]
        b = point[used,(i+2)%3]
        grain[used] += axes[:,i]*ReadGrain(scan,.32+.36*a+.083*b,.47+.25*b-.04*a)
        coarse[used] += axes[:,i]*ReadGrain(scan,.63+.13*a-.032*b,.53+.11*b+.02*a)
    grain = np.tanh(grain/12)
    coarse = np.tanh(coarse/15)
    fresh = Ramp(.22,.82,grain)*Ramp(-.48,.44,coarse)
    shade = 5*grain+3*coarse+3*fresh
    target = np.array([114,115,111])+shade[...,None]
    color = base.copy()
    rgb = base[:,:,:3].astype('f')
    color[:,:,:3] = np.rint(rgb + mask[...,None]*(target-rgb))
    maps = orm.copy()
    for channel,target in [(1,121+6*coarse+5*grain-14*fresh),(2,222+7*fresh-4*coarse)]:
        prior = orm[:,:,channel].astype('f')
        maps[:,:,channel] = np.rint(prior+Resize(mask,orm)*(Resize(target,orm)-prior))

    # Convert height derivatives to slopes using the surface distance of
    # adjacent texels. Both texture axes can expand near a UV boundary.
    dv,du = np.gradient(gaussian_filter(.75*grain+.25*coarse,.75))
    tangentV,tangentU = np.gradient(point,axis=(0,1))
    slopes = np.stack((-du/np.maximum(.0003,np.linalg.norm(tangentU,axis=2)),
                        dv/np.maximum(.0003,np.linalg.norm(tangentV,axis=2))),axis=-1)
    micro = np.dstack((np.clip(.00027*slopes,-.065,.065),np.ones_like(mask)))
    prior = normal[:,:,:3].astype('f')/127.5-1
    weight = Resize(mask,normal)[...,None]
    relief = normal.copy()
    encoded = np.rint((Unit(prior+weight*(Resize(micro,normal)-prior))+1)*127.5)
    relief[:,:,:3] = np.where(weight>0,encoded,normal[:,:,:3])
    return (BlendImage(doc,views,baseIndex,base,color)
            + BlendImage(doc,views,ormIndex,orm,maps)
            + BlendImage(doc,views,normalIndex,normal,relief))


def FinishRearSurfaceTone(doc, views, cache):
    LevelOuterBand(doc,views)
    images = GradeTimber(doc, views, cache) + GradePlate(doc, views, cache) + DressSidewall(doc, views, cache)
    doc['asset']['extras']['version'] = 'Type38_RearSurfaceTone112'
    return {'images':sorted(set(images)), 'referencePhotos':[10, 18, 40, 44]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_RearDiskStep111'
    manifest['rearSurfaceTone'] = FinishRearSurfaceTone(doc, views, args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
