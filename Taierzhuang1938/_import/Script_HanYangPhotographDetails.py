"""Refine the photographed walnut and exposed steel on the existing R41 exterior."""

from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import sys

import moderngl
import numpy as np
from PIL import Image
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import distance_transform_edt

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit
from Script_HanYangReferenceFinish import LEAF, STOCK, ReduceNormal, StoreStreams
from Script_HanYangUsageWear import Byte, Linear, Srgb
from Script_HanYangWearAndEdges import AtlasImage, Bake, ConvexTurns, MODEL, PartStreams, ReadAsset, REPORT, Smoothstep

BASE = '173R-20261128R41'
VERSION = '173R-20261128R42'
CROSS = 'Sight_LowCrossPiece'
SIDE_HEADS = ('Sight_SideRoundHead_1','Sight_SideRoundHead_-1')
SHOULDER_WIDTH_GAIN = .24
TUBE = 'LongOuterSteel_TrueRound'
REAR_BAND = 'RearBand_ControlledCrown'
FORE_BAND = 'FrontBand_ContinuousEnvelopeContact'
TARGETS = {STOCK: 0, CROSS: 1, LEAF: 2, TUBE: 3, REAR_BAND: 4, FORE_BAND: 4}
STOCK_DARKEN = .32
STOCK_COAT = .49
STOCK_COAT_ROUGHNESS = .222
VERTEX = """#version 330
in vec2 uv;
in vec3 position, normal;
in float rounded;
out vec3 point, faceNormal;
out float bevel;
void main() {
    gl_Position = vec4(uv*2.-1.,0.,1.);
    point = position;
    faceNormal = normal;
    bevel = rounded;
}
"""


def RoundShoulders(streams):
    points = streams['POSITION'].astype(np.float64)
    low, high = points.min(axis=0), points.max(axis=0)
    extent = high-low
    midpoint = .5*(high+low)
    crown = PchipInterpolator([0.,.12,.35,.59,.89,1.],[0.,.12,.803,.879,.946,1.])

    def Profile(positions):
        relative = (positions-low)/extent
        u,v,w = relative.T
        across = abs(2.*u-1.)
        along = abs(2.*w-1.)
        raised = Smoothstep(.305,.408,u)*(1.-Smoothstep(.592,.695,u))
        height = np.clip(v,.0,1.)
        repaired = v + raised*(crown(height)-height)
        # Round the exposed corners and leave the part's seating faces in place.
        top = Smoothstep(.485,.91,v)
        offset = positions[:,[0,2]]-midpoint[[0,2]]
        radius = .174*min(extent[0],extent[2])
        cornerStart = .5*extent[[0,2]]-radius
        corner = np.maximum(abs(offset)-cornerStart,0.)
        length = np.linalg.norm(corner,axis=1)
        correction = .82*top*np.maximum(length-radius,0.)/np.maximum(length,1.e-12)
        rounded = midpoint[[0,2]]+offset-np.sign(offset)*corner*correction[:,None]
        x,z = rounded.T
        y = low[1]+extent[1]*(repaired-.070*top*Smoothstep(.76,.99,across)*Smoothstep(.54,.91,along))
        return np.column_stack((x,y,z))

    result = ApplyFit(streams,Profile)[0]
    bottom = points[:,1] <= low[1]+.10*extent[1]
    assert np.array_equal(result['POSITION'][bottom],streams['POSITION'][bottom])
    centre = ((points[:,0]-low[0])/extent[0] > .40) & ((points[:,0]-low[0])/extent[0] < .60)
    assert (result['POSITION'][centre,1]-points[centre,1]).max() > .19*extent[1]
    return result, int(bottom.sum()), int(centre.sum())


def FitShoulderWidth(doc, blocks, geometry):
    # Use a common profile so the exposed round heads follow the shoulders.
    names = (CROSS,*SIDE_HEADS)
    parts = {n['name']:(n,s,i) for n,_,s,i in
             PartStreams(doc,blocks,[n for n in doc['nodes'] if n['name'] in names])}
    assert set(parts) == set(names)
    node,streams,_ = parts[CROSS]
    origin = np.array(node['translation'],dtype=np.float64)
    points = streams['POSITION'].astype(np.float64)+origin
    low,high = points.min(axis=0),points.max(axis=0)
    centre = .5*(low[0]+high[0])
    height = high[1]-low[1]
    width = (high[0]-low[0])*(1.+SHOULDER_WIDTH_GAIN)

    def Profile(part, data):
        assert not any(key in part for key in ('rotation','scale','matrix'))
        offset = np.array(part['translation'],dtype=np.float64)
        # Seat the heads against the interpolated round shoulders.
        inset = .0125*width*np.sign(offset[0]-centre) if part['name'] in SIDE_HEADS else 0.

        def Fit(points):
            x,y,z = (points+offset).T
            layer = Smoothstep(.14,.53,(y-low[1])/height)
            across = centre+(x-centre)*(1.+SHOULDER_WIDTH_GAIN*layer)-inset
            return np.column_stack((across,y,z))-offset

        return ApplyFit(data,Fit)[0]

    for name in names:
        part,data,indices = parts[name]
        refined = Profile(part,data)
        StoreStreams(doc,blocks,part,refined,indices,data)
        geometry.setdefault(name,{})['upperWidthGain'] = SHOULDER_WIDTH_GAIN


def Tile(report, part, shape):
    height,width = shape[:2]
    entry = report['batching']['tiles'].get(part)
    if entry:
        assert entry['size'] == [width,height],part
        x,y,w,h = entry['placement']
    else:
        x,y,w,h = 0,0,width,height
    assert 0 <= x < x+w <= width and 0 <= y < y+h <= height
    return x,y,w,h


def BakedFields(context, program, part, streams, indices, tile, atlasShape):
    x,y,w,h = tile
    height,width = atlasShape[:2]
    uv = streams['TEXCOORD_0'].copy()
    uv *= (width,height)
    uv -= (x,y)
    uv /= (w,h)
    assert np.all(uv >= 0.) and np.all(uv <= 1.),part
    points = streams['POSITION']
    normals = streams['NORMAL']
    edges = np.zeros(len(points),np.float32) if part == STOCK else ConvexTurns(points,normals,indices)
    program['surface'] = TARGETS[part]
    program['lower'] = tuple(points.min(axis=0))
    program['upper'] = tuple(points.max(axis=0))
    draw = [({'uv':uv,'position':points,'normal':normals,'rounded':edges},indices)]
    raw, hit = Bake(context,program,(w,h),(4,1),draw)
    covered = hit[:,:,0] == 255
    assert covered.any(),part
    if covered.all():
        return raw,covered
    near = distance_transform_edt(~covered,return_distances=False,return_indices=True)
    return raw[near[0],near[1]],covered


def DressWalnut(base, orm, oil, fields):
    stain = fields[:,:,0].astype(np.float32)/255.
    active = stain >= 1./255.
    tint = fields[:,:,2][active].astype(np.float32)/255.
    rgb = Linear(base[active])
    scuff = fields[:,:,3][active].astype(np.float32)/255.
    rgb *= (1.-STOCK_DARKEN*stain[active]*(.81+.28*tint))[:,None]
    rgb += .006*scuff[:,None]*np.array([1.,.81,.61],np.float32)
    base[active] = Byte(Srgb(rgb))
    polish = fields[:,:,1][active].astype(np.float32)/255.
    orm[:,:,1][active] = Byte(np.clip(orm[:,:,1][active]/255.-.023*polish+.034*scuff,.21,1.))
    # Carry the original chipped mask forward and strengthen intact oil on the crown.
    crown = np.asarray(Image.fromarray(fields[:,:,0]).resize(oil.shape[1::-1],Image.Resampling.BOX),
                       np.float32)/255.
    brokenFilm = np.asarray(Image.fromarray(fields[:,:,3]).resize(oil.shape[1::-1],Image.Resampling.BOX),
                            np.float32)/255.
    original = oil[:,:,0].astype(np.float32)/255.
    layer = original * (.36+(STOCK_COAT-.36)*crown)*(1.-.22*brokenFilm)
    oil[:,:,0] = Byte(layer/STOCK_COAT)


def DressSteel(part, base, orm, normal, fields):
    zone, rub, old, raised = (fields.astype(np.float32)/255.).transpose(2,0,1)
    rgb = Linear(base)
    # Retain the black-blue field and reserve bare colour for the rubbed edges.
    attenuation = {CROSS:.57,LEAF:.48,TUBE:.47,REAR_BAND:.23,FORE_BAND:.19}[part]
    rgb *= (1.-attenuation*zone*(1.-.70*rub)*(.79+.21*old))[:,:,None]
    bias = np.array([.95,1.,1.045] if part==TUBE else [1.024,.985,.948],np.float32)
    rgb *= 1.+zone[:,:,None]*(bias-1.)
    rgb += (.018*rub*(1.-.40*old))[:,:,None]*np.array([1.,1.008,1.017],np.float32)
    base[:] = Byte(Srgb(rgb))
    roughness,metal = orm[:,:,1:].astype(np.float32).transpose(2,0,1)/255.
    roughness += .064*old*(1.-rub)-.104*rub
    if part==TUBE:
        roughness = .36*roughness+.64*(.284+.142*old-.065*rub)
    metal = metal*(1.-.042*old*(1.-rub))+(.985-metal)*(.34*rub)
    orm[:,:,1] = Byte(np.clip(roughness,.19,.79))
    orm[:,:,2] = Byte(metal)
    if part==CROSS:
        # The high central pad reveals more of the formerly recessed surface.
        visibility = orm[:,:,0].astype(np.float32)/255.
        orm[:,:,0] = Byte(visibility+.48*raised*(1.-visibility))
    smooth = .64 if part==TUBE else .13
    normal[:] = ReduceNormal(normal.reshape(-1,3),(1.-smooth*zone).ravel()).reshape(normal.shape)


def Main(source, output):
    if source.resolve() == output.resolve():
        raise ValueError('Use a staging directory')
    model = source/MODEL
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    beforeSha = sha256(model.read_bytes()).hexdigest()
    assert beforeSha == report['gameSha256'] and report['exteriorFinish']['version'] == BASE
    doc, blocks = ReadAsset(model)
    before = blocks.copy()
    groups, geometry, protected = {}, {}, set()
    nodes = [node for node in doc['nodes'] if 'mesh' in node]
    recorded = set()
    for node,slot,streams,indices in PartStreams(doc,blocks,nodes):
        part = node['name']
        primitive, = doc['meshes'][node['mesh']]['primitives']
        protected.update(doc['accessors'][i]['bufferView'] for i in
                         (primitive['indices'],primitive['attributes']['TEXCOORD_0']))
        if part not in TARGETS:
            continue
        if part == CROSS:
            fitted,baseVertices,insertVertices = RoundShoulders(streams)
            StoreStreams(doc,blocks,node,fitted,indices,streams)
            geometry[part] = {'seatVertices':baseVertices,'centreVertices':insertVertices}
            streams = fitted
        groups.setdefault(slot,[]).append((part,streams,indices))
        recorded.add(part)
    assert recorded == TARGETS.keys()

    records = {row['name']:row for row in report['texturePayloads']}
    changed = []

    def ReadPixels(image):
        with Image.open(BytesIO(blocks[image['bufferView']])) as picture:
            return np.array(picture.convert('RGB'))

    def WritePixels(image, pixels):
        pixels = np.ascontiguousarray(pixels)
        out = BytesIO()
        Image.fromarray(pixels).save(out,'WEBP',lossless=True,method=4)
        payload = out.getvalue()
        view = image['bufferView']
        if payload == blocks[view]:
            return
        with Image.open(BytesIO(payload)) as decoded:
            assert np.array_equal(np.asarray(decoded.convert('RGB')),pixels),image['name']
        blocks[view] = payload
        records[image['name']].update(sha256=sha256(payload).hexdigest(),
                                       sourceSha256=sha256(pixels.tobytes()).hexdigest())
        changed.append(image['name'])

    statistics = {}
    context = moderngl.create_standalone_context()
    shader = '#version 330\n'+Path(__file__).with_name('Shader_HanYangPhotographDetails.frag').read_text(encoding='utf-8-sig')
    program = context.program(vertex_shader=VERTEX,fragment_shader=shader)
    try:
        for slot, group in groups.items():
            material = doc['materials'][slot]
            pbr = material['pbrMetallicRoughness']
            images = tuple(AtlasImage(doc,tex) for tex in
                (pbr['baseColorTexture'],pbr['metallicRoughnessTexture'],material['normalTexture']))
            base,orm,normal = map(ReadPixels,images)
            assert base.shape == orm.shape == normal.shape
            for part,streams,indices in group:
                tile = Tile(report,part,base.shape)
                x,y,w,h = tile
                rect = np.s_[y:y+h,x:x+w]
                fields,covered = BakedFields(context,program,part,streams,indices,tile,base.shape)
                oldAo = orm[rect][:,:,0].copy()
                if part == STOCK:
                    assert len(group) == 1
                    coat = material['extensions']['KHR_materials_clearcoat']
                    oilImage = AtlasImage(doc,coat['clearcoatTexture'])
                    oil = ReadPixels(oilImage)
                    DressWalnut(base[rect],orm[rect],oil,fields)
                    coat.update(clearcoatFactor=STOCK_COAT,clearcoatRoughnessFactor=STOCK_COAT_ROUGHNESS)
                    WritePixels(oilImage,oil)
                    assert not orm[:,:,2].any()
                else:
                    DressSteel(part,base[rect],orm[rect],normal[rect],fields)
                currentAo = orm[rect][:,:,0]
                if part == CROSS:
                    assert np.all(currentAo >= oldAo)
                else:
                    assert np.array_equal(currentAo,oldAo)
                statistics[part] = {'atlasBounds': list(tile),'aoTexelsUpdated':int(np.count_nonzero(currentAo!=oldAo)),
                                    'weights':np.round(fields[covered].mean(axis=0)/255.,5).tolist()}
                print(part, statistics[part]['weights'], flush=True)
            for image,pixels in zip(images,(base,orm,normal)):
                WritePixels(image,pixels)
    finally:
        program.release()
        context.release()

    FitShoulderWidth(doc,blocks,geometry)
    assert all(before[view]==blocks[view] for view in protected)
    assert len(changed) == len(set(changed))
    description = 'R42: rounded sight shoulders, smoked walnut crowns and locally polished bluing.'
    exterior = report['exteriorFinish']
    exterior.update(version=VERSION, photographDetails={
        'previousSha256': beforeSha, 'geometry': geometry, 'parts': statistics,
        'changedMaps': sorted(changed),
        'stockGlaze': {'darkening':STOCK_DARKEN,'weight':STOCK_COAT,'roughness':STOCK_COAT_ROUGHNESS},
    })
    exterior['referenceFinish']['woodFilms'].update(stockClearcoatFactor=STOCK_COAT,
                                                     stockFilmRoughness=STOCK_COAT_ROUGHNESS)
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    file = output/MODEL
    WriteGlb(file,doc,blocks)
    report['gameSha256'] = sha256(file.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8')
    print(VERSION, 'painted', len(changed), 'atlases', report['gameSha256'])


if __name__ == '__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
