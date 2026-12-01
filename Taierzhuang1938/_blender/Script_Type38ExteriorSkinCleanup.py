"""Resolve intersecting exterior skins and bake fine, even steel on the forward trim."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt, gaussian_filter

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38AmbientOcclusion import OcclusionScene, TraceOcclusion
from Script_Type38AlbumRearExterior import BACK, BackingChart
from Script_Type38RearDisplayFairing import FaceAreas
from Script_Type38HeelPatina import FilterScan, ReadGrain
from Script_Type38SpecimenDetails import BlendImage
from Script_Type38SeatFit import ColumnHeight, ShapeQuery, Store, Unit
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import COVER, Track, Transform

BAND = 'T38_407F_VisualSkin_Exterior_FrontBandBody78'
END = 'Exterior_FrontBandEnd78'
TUBE = 'Exterior_FrontOuterTube76'


def SeparateSurfaces(doc, views):
    backing, rotation, location = BackingChart(doc,views)
    points = backing[1][0]@rotation.T+location
    low,high = points.min(0),points.max(0)
    span = high-low
    centerX = .5*(low[0]+high[0])
    lowerY = low[1]+.045*span[1]
    shell = np.concatenate([Track(doc,views,part)[1][0] for part in COVER])
    hem = (shell[:,2].max()-low[2])/span[2]

    def TuckUnderPaint(local):
        world = local@rotation.T+location
        phase = (world[:,2]-low[2])/span[2]
        hidden = 1-Ramp(hem+.003, min(.99,hem+.115), phase)
        compression = hidden*(.067+.067*phase+.139*Ramp(.48,hem,phase))
        world[:,1] -= compression*(world[:,1]-lowerY)
        world[:,0] -= .07*hidden*(world[:,0]-centerX)
        return (world-location)@rotation

    before = backing[1][0].astype('d')
    moved = Transform(doc,views,backing,TuckUnderPaint)
    faces = backing[0][3]
    if np.any((FaceAreas(before,faces)*FaceAreas(moved.astype('d'),faces)).sum(1)<=0):
        raise ValueError('Folded backing surface')

    # The old end plate sat in the front bevel. Its triangles alternated
    # with the triangles of the rim in a close-up. Set the whole flat patch
    # behind the rolled edge, retaining its coverage and UV seams.
    assembly = Track(doc,views,BAND)[1][0]
    patch = Track(doc,views,END)
    bandDepth = np.ptp(assembly[:,2])
    target = assembly[:,2].min()+.075*bandDepth
    shift = target-np.median(patch[1][0][:,2])
    if shift<=0:
        raise ValueError('Unexpected front cap depth order')
    Transform(doc,views,patch,lambda p:p+np.array([0.,0.,shift]))


def ChartField(doc, views, primitive, indices, size, maxEdge):
    # Work at the source tile's texel density in either a packed game atlas
    # or a separate Blender image. Restrict all writes to the selected island.
    uvIndex = primitive['attributes']['TEXCOORD_0']
    uv = Attribute(doc,views,uvIndex,2)
    faces = Attribute(doc,views,primitive['indices'],3)
    if indices:
        start,count = indices
        faces = faces[start//3:(start+count)//3]
    sample = uv[np.unique(faces)]*size
    low = np.maximum(0,np.floor(sample.min(0)).astype(int)-7)
    high = np.minimum(size,np.ceil(sample.max(0)).astype(int)+7)
    dims = high-low
    coords = (uv*size-low)/dims
    rasterViews = list(views)
    rasterViews[doc['accessors'][uvIndex]['bufferView']] = coords.astype('<f4').tobytes()
    resolution = tuple(np.maximum(1,np.rint(dims*min(1,maxEdge/max(dims))).astype(int)))
    field,padded,valid = SurfaceAtlas(doc,rasterViews,primitive,resolution,padding=5,
                                     indexSpan=indices,faceDirections=True)
    return field,padded,valid,(slice(low[1],high[1]),slice(low[0],high[0]))


def BrushSteel(cache, positions, normals):
    # Equal surface distances sample equivalent lengths of the scanned steel
    # on all three planes, including around the tube and across its UV seam.
    scan = gaussian_filter(FilterScan(cache,'steel',7),.85)
    h,w = scan.shape
    weights = abs(normals)**4
    weights /= np.maximum(1e-8,weights.sum(1,keepdims=True))
    fine = np.zeros(len(positions))
    patina = np.zeros_like(fine)
    for axis in range(3):
        x,y = positions[:,(axis+1)%3],positions[:,(axis+2)%3]
        u = .94*x+.342*y
        v = (w/h)*(.94*y-.342*x)
        fine += weights[:,axis]*ReadGrain(scan,.32+.46*u,.47+.46*v)
        patina += weights[:,axis]*ReadGrain(scan,.64+.12*u,.26+.12*v)
    return np.tanh(fine/12),np.tanh(patina/15)


def BakeSurfaces(doc,views,cache):
    scene,groups,subjects = OcclusionScene(Path(__file__).resolve().parents[2],doc,views)
    selected = {*COVER,BACK,END,BAND,TUBE}
    output = set()
    partStats = {}
    backEntry,backRot,backLoc = BackingChart(doc,views)
    back = backEntry[1][0]@backRot.T+backLoc
    low = back.min(0)
    extent = np.ptp(back,axis=0)
    band = Track(doc,views,BAND)[1][0]
    shell = Track(doc,views,TUBE)[1][0]
    origin = .5*(shell.min(0)+shell.max(0))
    diameter = np.ptp(shell[:,0])
    for node,primitive,source,rotation,location,group,_,_mesh in subjects:
        ranges = node['extras'].get('SourceRanges')
        pieces = [(r['part'],(r['indexStart'],r['indexCount'])) for r in ranges] if ranges else [(source,None)]
        for name,indices in pieces:
            if name not in selected:
                continue
            material = doc['materials'][primitive['material']]
            pbr = material['pbrMetallicRoughness']
            ormIndex,orm = Texture(doc,views,material['occlusionTexture'])
            field,padded,valid,tile = ChartField(doc,views,primitive,indices,orm.shape[1::-1],
                                                1024 if name in (TUBE,END) else 640)
            pos = field[:,:,:3]@rotation.T+location
            normal = field[:,:,3:6]@rotation.T
            facing = field[:,:,7:10]@rotation.T
            if name in COVER or name==BACK:
                phase = (pos-low)/extent
                coverage = Ramp(-.10,.015,phase[:,:,2])*Ramp(.12,.56,phase[:,:,1])
            elif name==BAND:
                phase = (pos[:,:,2]-band[:,2].min())/np.ptp(band[:,2])
                coverage = 1-Ramp(.13,.43,phase)
            elif name==TUBE:
                xy = (pos[:,:,:2]-origin[:2])/(.5*diameter)
                outward = (normal[:,:,:2]*xy).sum(2)
                coverage = Ramp(.67,.94,outward)*(1-Ramp(.12,.60,abs(normal[:,:,2])))
            else:
                coverage = np.ones_like(valid,dtype='f')
            weight = padded*coverage
            active = valid&(coverage>.001)
            if not active.any():
                raise ValueError(f'Empty exterior chart for {name}')
            visibility = np.ones_like(coverage,dtype='f')
            visibility[active] = TraceOcclusion(scene,pos[active],normal[active],groups,group,
                                                sampleCount=144,distanceLimit=.020,bias=.00014,
                                                faceDirections=facing[active])
            margin = padded&~valid
            near = distance_transform_edt(~valid,return_distances=False,return_indices=True)
            visibility[margin] = visibility[near[0,margin],near[1,margin]]
            dims = orm[tile].shape[1::-1]
            def Resize(a):
                return cv2.resize(a.astype('f'),dims,interpolation=cv2.INTER_LINEAR)
            alpha = Resize(weight)
            maps = orm.copy()
            src = orm[tile]
            ao = src[:,:,0].astype('f')
            maps[tile][:,:,0] = np.rint(ao+alpha*(255*Resize(visibility)-ao))
            if name in (TUBE,END):
                baseIndex,base = Texture(doc,views,pbr['baseColorTexture'])
                if base.shape[:2]!=orm.shape[:2]:
                    raise ValueError('Expected matching steel atlas resolutions')
                use = weight>.001
                grain,patina = BrushSteel(cache,(pos[use]-origin)/diameter,normal[use])
                polish = Ramp(.14,.82,grain)*Ramp(-.50,.46,patina)
                baseTone = [87,88,85] if name==TUBE else [74,74,71]
                tone = np.zeros((*weight.shape,3),dtype='f')
                tone[use] = np.array(baseTone)+(2.6*grain+1.45*patina+1.6*polish)[:,None]
                color = base.copy()
                rgb = base[tile][:,:,:3].astype('f')
                # Premultiply before upsampling so other packed islands cannot bleed in.
                color[tile][:,:,:3] = np.rint(np.clip(rgb*(1-alpha[:,:,None])+Resize(tone*weight[:,:,None]),0,255))
                for channel,value in [(1,(123 if name==TUBE else 135)+2*patina+2.3*grain-4.2*polish),
                                      (2,(226 if name==TUBE else 234)+3*polish-1.4*patina)]:
                    target = np.zeros_like(weight)
                    target[use] = value
                    maps[tile][:,:,channel] = np.rint(src[:,:,channel]*(1-alpha)+Resize(target*weight))
                output.update(BlendImage(doc,views,baseIndex,base,color))
            output.update(BlendImage(doc,views,ormIndex,orm,maps))
            partStats[name] = int(active.sum())
    if partStats.keys()!=selected:
        raise ValueError('Exterior bake missed a selected surface')
    return {'images':sorted(output),'samples':144,'texels':partStats}


def BlendCoverCrown(doc,views,cache):
    # The two cover UV islands meet at the crown. One island still carried
    # a bright wear stripe along this internal chart boundary.
    left,right=[Track(doc,views,name)[1][0] for name in COVER]
    cover=np.concatenate((left,right))
    seam=.5*(left[:,0].max()+right[:,0].min())
    width=np.ptp(cover[:,0])
    length=np.ptp(cover[:,2])
    stations=np.linspace(0,1,41)
    charts=[]
    donors=[]
    for name in COVER:
        primitive,material,span=Surface(doc,name)
        pbr=material['pbrMetallicRoughness']
        _,base=Texture(doc,views,pbr['baseColorTexture'])
        _,orm=Texture(doc,views,material['occlusionTexture'])
        field,covered,valid,tile=ChartField(doc,views,primitive,span,base.shape[1::-1],1024)
        across=(field[:,:,0]-seam)/width
        along=(field[:,:,2]-cover[:,2].min())/length
        take=valid&(abs(across)>.085)&(abs(across)<.20)&(field[:,:,4]>.64)&(abs(field[:,:,5])<.38)
        shape=valid.shape[::-1]
        values=np.concatenate((cv2.resize(base[tile][:,:,:3],shape),cv2.resize(orm[tile][:,:,1:3],shape)),axis=2)
        samples=[]
        for station in stations:
            patch=take&(abs(along-station)<.034)
            if patch.sum()>=10:
                samples.append((station,np.median(values[patch],axis=0)))
        if len(samples)<4:
            raise ValueError('Not enough adjacent painted roof for the crown')
        donors.append((np.array([t for t,_ in samples]),np.stack([v for _,v in samples])))
        charts.append((material,field,covered,tile,across,along))

    images=[]
    for material,field,covered,tile,across,along in charts:
        influence=covered*(1-Ramp(.036,.139,abs(across)))*Ramp(.55,.86,field[:,:,4])
        influence*=1-Ramp(.29,.76,abs(field[:,:,5]))
        use=influence>.001
        blend=Ramp(-.14,.14,across[use])
        bounds=[np.column_stack([np.interp(along[use],z,values[:,i]) for i in range(5)]) for z,values in donors]
        target=bounds[0]+blend[:,None]*(bounds[1]-bounds[0])
        grain,_=BrushSteel(cache,field[use,:3]/width,field[use,3:6])
        target[:,:3]+=2.6*grain[:,None]
        target[:,3]+=2.3*grain
        pbr=material['pbrMetallicRoughness']
        for info,channels,cols in [(pbr['baseColorTexture'],slice(0,3),slice(0,3)),
                                   (material['occlusionTexture'],slice(1,3),slice(3,5))]:
            index,original=Texture(doc,views,info)
            updated=original.copy()
            old=original[tile][:,:,channels].astype('f')
            dims=old.shape[:2][::-1]
            alpha=cv2.resize(influence.astype('f'),dims)[:,:,None]
            values=np.zeros((*influence.shape,old.shape[2]),'f')
            values[use]=target[:,cols]*influence[use,None]
            updated[tile][:,:,channels]=np.rint(np.clip(old*(1-alpha)+cv2.resize(values,dims),0,255))
            images+=BlendImage(doc,views,index,original,updated)
        # Let the shared curved mesh carry the reflection across its UV seam.
        index,normal=Texture(doc,views,material['normalTexture'])
        relief=normal.copy()
        vector=normal[tile][:,:,:3].astype('f')/127.5-1
        alpha=cv2.resize(influence.astype('f'),vector.shape[:2][::-1])
        vector[:,:,:2]*=(1-.9*alpha)[:,:,None]
        encoded=np.rint(127.5*(1+Unit(vector)))
        relief[tile][:,:,:3]=np.where(alpha[:,:,None]>0,encoded,normal[tile][:,:,:3])
        images+=BlendImage(doc,views,index,normal,relief)
    return images


def FinishExteriorSkinCleanup(doc, views, cache):
    SeparateSurfaces(doc,views)
    finish = BakeSurfaces(doc,views,cache)
    finish['images'] = sorted(set(finish['images']+BlendCoverCrown(doc,views,cache)))
    doc['asset']['extras']['version'] = 'Type38_ExteriorSkinCleanup119'
    return finish


def FinishCoverJoin(doc, views):
    skins = [Track(doc, views, name) for name in COVER]
    original = [arrays[0].copy() for _, arrays in skins]
    width = np.ptp(np.concatenate(original)[:, 0])
    start = original[0][:, 2].min()
    length = np.ptp(original[0][:, 2])
    stations = start + length * np.linspace(.03, .965, 2600)

    # The UV islands have different longitudinal subdivisions. Sample each
    # roof just inside its painted face, then extrapolate to the join.
    heights = []
    for (data, arrays), side in zip(skins, (-1, 1)):
        scene, mesh = ShapeQuery(arrays[0], data[3])
        step = side * .0025 * width
        heights.append(2 * ColumnHeight(scene, step, stations, 1)
                       - ColumnHeight(scene, 2 * step, stations, 1))
    offset = heights[0] - heights[1]
    if not np.isfinite(offset).all():
        raise ValueError('Missing painted face along the cover join')

    def AlignRoof(points):
        x, y, z = points.T
        along = (z - start) / length
        weight = Ramp(.48, .58, along) * (1 - Ramp(.926, .97, along))
        weight *= 1 - Ramp(.08, .26, abs(x) / width)
        moved = points.copy()
        moved[:, 1] = y + weight * np.interp(z, stations, offset)
        return moved

    Transform(doc, views, skins[1], AlignRoof)
    for name, prior in zip(COVER, original):
        data, (points, normals, tangents) = Track(doc, views, name)
        faces = data[3]
        areas = FaceAreas(prior.astype('d'), faces)
        # Cut faces can have their own corners at UV splits. Recess their
        # interior vertices without pulling the visible border down with them.
        walls = ((abs(Unit(areas)[:, 0]) > .80)
                 & (abs(prior[faces, 0]).max(axis=1) < .003 * width))
        inside = np.zeros(len(points), dtype=bool)
        inside[faces[walls]] = True
        inside[faces[~walls]] = False
        along = (prior[inside, 2] - start) / length
        taper = Ramp(.42, .55, along) * (1 - Ramp(.95, .993, along))
        moved = points.copy()
        moved[inside, 1] = prior[inside, 1] - .016 * width * taper
        if np.any((areas * FaceAreas(moved.astype('d'), faces)).sum(axis=1) <= 0):
            raise ValueError(f'Folded cover triangle in {name}')
        Store(doc, views, data, (moved, normals, tangents))

    # Re-bake contact only on the corrected roof. Keep the adjacent opening,
    # the rest of the shared atlas, and both other packed PBR channels intact.
    scene, groups, subjects = OcclusionScene(Path(__file__).resolve().parents[2], doc, views)
    images = set()
    samples = 192
    for name in COVER:
        primitive, material, indices = Surface(doc, name)
        index, orm = Texture(doc, views, material['occlusionTexture'])
        field, padded, _, tile = ChartField(doc, views, primitive, indices, orm.shape[1::-1], 2048)
        along = (field[:, :, 2] - start) / length
        weight = padded * (1 - Ramp(.04, .11, abs(field[:, :, 0]) / width))
        weight *= Ramp(.44, .57, along) * (1 - Ramp(.94, .977, along))
        weight *= Ramp(.55, .9, field[:, :, 4])
        active = weight > .0001
        group = next(subject[5] for subject in subjects if subject[1] is primitive)
        exposure = np.zeros(weight.shape, dtype='f')
        exposure[active] = TraceOcclusion(
            scene, field[active, :3], field[active, 3:6], groups, group,
            sampleCount=samples, distanceLimit=.020, bias=.00014,
            faceDirections=field[active, 7:10])
        updated = orm.copy()
        old = orm[tile][:, :, 0]
        size = old.shape[::-1]
        alpha = cv2.resize(weight.astype('f'), size)
        value = cv2.resize((255 * exposure * weight).astype('f'), size)
        updated[tile][:, :, 0] = np.rint(old * (1 - alpha) + value)
        images.update(BlendImage(doc, views, index, orm, updated))
    doc['asset']['extras']['version'] = 'Type38_ContinuousCover120'
    return {'aoSamples': samples, 'images': sorted(images)}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--cache',type=Path,default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args=parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest=ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest=json.loads((args.input/'Data_Type38_511.json').read_bytes())
    lod=json.loads((args.input/'Data_Type38NpcLod.json').read_bytes())
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_ConcaveDisplayRim118'
    manifest['exteriorSkinCleanup']=FinishExteriorSkinCleanup(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
