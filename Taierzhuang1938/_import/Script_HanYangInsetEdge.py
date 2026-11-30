"""Fit the visible inboard fold of the game model's lower steel side."""

import numpy as np

from Script_HanYangFitCleanup import ApplyFit
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import Bake, PartStreams, Smoothstep

PART = 'LowerPlateGuard_FlatSideNarrowReturn'
TRIMS = ('HY155_ContinuousInnerEdgeTrim_Neg', 'HY155_ContinuousInnerEdgeTrim_Pos')
SAMPLES = np.linspace(.00001, .99999, 513)

VERTEX = """#version 330
in vec2 uv;
in vec3 point, normal;
out vec3 p, n;
void main() {
    gl_Position = vec4(uv*2.-1., 0., 1.);
    p = point;
    n = normal;
}
"""
FRAGMENT = """#version 330
uniform sampler2D lowerProfile;
uniform bool contact;
in vec3 p, n;
out vec2 zones;
void main() {
    float along = clamp(p.z, 0., 1.);
    float run = smoothstep(.135,.200,along);
    if (contact) {
        float floorY = texture(lowerProfile, vec2((along*512.+.5)/513., .5)).r;
        float gap = p.y-floorY;
        float groove = smoothstep(.067,.085,gap)*(1.-smoothstep(.102,.116,gap));
        float flank = smoothstep(.4,.6,abs(n.x))*smoothstep(.42,.485,abs(p.x));
        zones = vec2(groove*flank*run*(1.-smoothstep(.866,.879,along)),0.);
    } else {
        float outward = smoothstep(.02,.55,n.x*sign(p.x));
        float bevel = .52+.48*smoothstep(-.15,.56,n.y);
        float exposed = smoothstep(.5,.524,abs(p.x));
        zones = vec2(0.,outward*bevel*exposed*run);
    }
}
"""


def SectionExtents(vertices, faces, depths):
    edges = vertices[faces[:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)]
    a, b = edges.transpose(1, 0, 2)
    sections = []
    for z in depths:
        cut = (np.minimum(a[:, 2], b[:, 2])<=z) & (np.maximum(a[:, 2], b[:, 2])>z)
        first, second = a[cut], b[cut]
        weight = (z-first[:, 2])/(second[:, 2]-first[:, 2])
        y = first[:, 1]+weight*(second[:, 1]-first[:, 1])
        sections.append((y.min(),y.max()))
    return np.asarray(sections)


def FitInsetEdge(doc, blocks):
    plate = next(n for n in doc['nodes'] if n['name']==PART)
    _, plateSlot, surface, faces = next(PartStreams(doc,blocks,[plate]))
    points = surface['POSITION']
    low, high = points.min(axis=0), points.max(axis=0)
    span = high-low
    depth = high[2]-span[2]*SAMPLES
    floor = SectionExtents(points,faces.reshape(-1,3),depth)[:,0]
    section = (low,high,floor)
    stats, edited = {}, set()
    textureParts = {plateSlot: [(PART,surface,faces)]}
    nodes = [n for n in doc['nodes'] if n['name'] in TRIMS]
    assert {n['name'] for n in nodes}==set(TRIMS)
    for node, slot, streams, indices in PartStreams(doc,blocks,nodes):
        z = streams['POSITION'][:,2].astype(np.float64)
        path = np.linspace(z.min()+1.e-8,z.max()-1.e-8,257)
        center = SectionExtents(streams['POSITION'],indices.reshape(-1,3),path).mean(axis=1)

        def FollowInset(vertices):
            along = (high[2]-vertices[:,2])/span[2]
            shortened = along-.101*Smoothstep(.57,.98,along)
            oldCenter = np.interp(vertices[:,2],path,center)
            newCenter = np.interp(shortened,SAMPLES,floor)+.062*span[1]
            blend = Smoothstep(.025,.145,along)
            fitted = vertices.copy()
            fitted[:,1] += blend*(newCenter-oldCenter)
            fitted[:,2] = high[2]-span[2]*shortened
            return fitted

        fitted, moving = ApplyFit(streams, FollowInset)
        assert moving.any()
        assert np.array_equal(fitted['POSITION'][:,0],streams['POSITION'][:,0])
        StoreStreams(doc,blocks,node,fitted,indices,streams)
        primitive, = doc['meshes'][node['mesh']]['primitives']
        edited.update(doc['accessors'][primitive['attributes'][key]]['bufferView']
                      for key in ('POSITION','NORMAL','TANGENT'))
        stats[node['name']] = {'vertices':int(moving.sum())}
        textureParts.setdefault(slot,[]).append((node['name'],fitted,indices))
    return stats, edited, textureParts, section


def RetouchInsetEdge(context, name, streams, indices, tile, section, base, orm, normal):
    """Bake the contact shade onto the plate and a worn glint onto the two folds."""
    x,y,w,h = tile
    height,width = base.shape[:2]
    uv = (streams['TEXCOORD_0']*(width,height)-(x,y))/(w,h)
    low,high,floor = section
    span = high-low
    p = streams['POSITION'].copy()
    p[:,0] = (p[:,0]-(high[0]+low[0])*.5)/span[0]
    p[:,1] = (p[:,1]-low[1])/span[1]
    p[:,2] = (high[2]-p[:,2])/span[2]
    profile = ((floor-low[1])/span[1]).astype('f4')
    texture = context.texture((len(profile),1),1,profile.tobytes(),dtype='f4')
    texture.repeat_x = False
    program = context.program(vertex_shader=VERTEX,fragment_shader=FRAGMENT)
    try:
        texture.use(0)
        program['lowerProfile'] = 0
        program['contact'] = name==PART
        masks, = Bake(context,program,(w,h),(2,),[(
            {'uv':uv.astype('f4'),'point':p,'normal':streams['NORMAL']},indices)])
    finally:
        program.release()
        texture.release()

    region = np.s_[y:y+h,x:x+w]
    color,surface,detail = (image[region] for image in (base,orm,normal))
    row,col = np.where(np.any(masks>0,axis=2))
    cavity,polish = (masks[row,col].astype(np.float32)/255.).T
    pigment = color[row,col].astype(np.float32)
    wear = np.clip(pigment.mean(axis=1)/125.,.18,.88)
    lit = 92.+39.*wear
    pigment *= 1.-.25*cavity[:,None]
    pigment += np.maximum(lit[:,None]-pigment,0.)*(.72*polish[:,None])
    color[row,col] = np.rint(pigment)
    surface[row,col,0] = np.rint(surface[row,col,0]*(1.-.35*cavity))
    roughness = surface[row,col,1].astype(np.float32)
    surface[row,col,1] = np.rint(roughness+(82.+23.*(1.-wear)-roughness)*(.79*polish))
    metal = surface[row,col,2].astype(np.float32)
    surface[row,col,2] = np.rint(metal+(249.-metal)*(.62*polish))
    detail[row,col] = np.rint(detail[row,col]*(1.-.43*polish[:,None])+
                              np.array([128.,128.,255.])*(.43*polish[:,None]))
    return int(len(row))
