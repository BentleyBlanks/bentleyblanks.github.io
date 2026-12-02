"""Fit the Taierzhuang game prop's visible tail profiles to the marked close-up."""

from hashlib import sha256
import json
from pathlib import Path
import sys

import moderngl
import numpy as np
from scipy.interpolate import PchipInterpolator

from Script_HanYang173RDilateTextures import WriteGlb
from Script_HanYangFitCleanup import ApplyFit, TAIL
from Script_HanYangFrontReturn import WritePart
from Script_HanYangPhotographDetails import Tile
from Script_HanYangRearExterior import BODY, CAP, CENTER_Y, FitFinish, Loft, PIN, RetouchAtlas, STRIP, ToByte, VERTEX, WING
from Script_HanYangReferenceFinish import StoreStreams
from Script_HanYangWearAndEdges import Bake, MODEL, PartStreams, ReadAsset, REPORT, Smoothstep


BASE = '173R-20261202R79'
VERSION = '173R-20261202R80'
STOCK = 'MainWood_ContinuousLowerShoulder'
# Game-space review direction. A displacement along this vector preserves the
# registered image silhouette, allowing the visible folds to be set in depth.
REVIEW_DIRECTION = np.array([.752,.394,.529])

# Game-space silhouette stations fitted in the photograph camera. The wing
# goes from the rounded end of its wide face to the short raised root.
WING_SECTIONS = [
    (-.01890,.05002,-.06130,.00080,.00046,-.00065,.00010),
    (-.01855,.05099,-.06150,.00268,.00069,-.00116,.00022),
    (-.01760,.05064,-.06256,.00388,.00071,-.00165,.00031),
    (-.01610,.05043,-.06358,.00490,.00071,-.00240,.00048),
    (-.01450,.04928,-.06417,.00467,.00077,-.00270,.00061),
    (-.01290,.04792,-.06518,.00446,.00077,-.00287,.00064),
    (-.01090,.04795,-.06599,.00442,.00078,-.00231,.00061),
    (-.00840,.04845,-.06700,.00312,.00080,-.00182,.00047),
    (-.00590,.04932,-.06862,.00287,.00095,-.00111,.00029),
    (-.00370,.05068,-.06943,.00248,.00118,-.00063,.00018),
    (-.00110,.05165,-.06923,.00243,.00145,-.00032,.00010),
    ( .00120,.05230,-.06945,.00174,.00143,-.00035,.00006),
]

# Short crown followed by the raised skirt at the wing seat. The bottom of the
# skirt goes into the decorative shell so the edge reads as a metal return.
STRIP_SECTIONS = [
    (-.11345,.05045, .00000,.00098,.00176,0.,0.),
    (-.11250,.05072, .00000,.00205,.00280,0.,0.),
    (-.10890,.05100, .00000,.00262,.00322,0.,0.),
    (-.09470,.05202, .00000,.00284,.00317,0.,0.),
    (-.07875,.05215, .00000,.00276,.00316,0.,0.),
    (-.07525,.05068, .00026,.00334,.00455,0.,0.),
    (-.07344,.04954, .00084,.00373,.00540,0.,0.),
    (-.07124,.04940, .00072,.00292,.00460,0.,0.),
]


# The face stays on the registered cap plane. The neck bows inward and
# the lower index is formed by the cap surface rather than by a painted mark.
CAP_SECTIONS = [
    (z,CENTER_Y,0.,radius,radius,0.,0.) for z,radius in [
        (-.07612,.00570),(-.07360,.00605),(-.07060,.00653),(-.06792,.00685),
        (-.06510,.00640),(-.06275,.00556),(-.06025,.00527),(-.05845,.00562),
        (-.05735,.00628),(-.05643,.00715),(-.05539,.00765),(-.05480,.00743),
    ]
]
CHEEK_Z = PchipInterpolator(
    [-.14250,-.13960,-.13100,-.11950,-.10020,-.08325,-.07400,-.06150,-.05230,-.04720],
    [-.14250,-.13960,-.1171,-.11305,-.10020,-.08380,-.07400,-.06120,-.05190,-.04380],
)
CHEEK_LIFT = PchipInterpolator(
    [-.14250,-.13960,-.13100,-.11950,-.10020,-.08325,-.07400,-.06150,-.05230,-.04720],
    [0.,-.0015,-.00545,.0039,.00050,.00444,-.00270,.00304,.00187,.00085],
)


def Sample(curve, values):
    return curve(np.clip(values,curve.x[0],curve.x[-1]))


def Reposition(curve, values):
    return values+Sample(curve,values)-np.clip(values,curve.x[0],curve.x[-1])


def ShapeCap(curve):
    shaped = curve.copy()
    x,y,z = curve.transpose(2,0,1)
    bottom = 1.-Smoothstep(CENTER_Y-.0073,CENTER_Y-.0060,y)
    toe = bottom*(1.-Smoothstep(.00056,.00138,abs(x)))*Smoothstep(-.0575,-.05530,z)
    shaped[:,:,1] -= .00170*toe
    return shaped


def ShapeWing(curve):
    x,_,z = curve.transpose(2,0,1)
    crossSection = (z-z.mean(axis=1,keepdims=True))/np.ptp(z,axis=1,keepdims=True)
    liftedLip = Smoothstep(.035,.465,crossSection)
    paddle = Smoothstep(-.0187,-.0161,x)*(1.-Smoothstep(-.0091,-.0040,x))
    roll = .0037*paddle*liftedLip
    return curve+roll[:,:,None]*REVIEW_DIRECTION


def FitPin(points):
    x,y,z = points.T
    return np.column_stack((x*1.12,CENTER_Y+(y-CENTER_Y)*1.12,-.0548+(z+.0548)*.81))


def FitBody(points):
    x,y,z = points.T
    rear = Smoothstep(-.099,-.071,z)
    above = Smoothstep(CENTER_Y,CENTER_Y+.0098,y)
    underRail = Smoothstep(-.118,-.107,z)*(1.-Smoothstep(-.078,-.070,z))
    flatShoulder = underRail*Smoothstep(.0446,.0482,y)*Smoothstep(.0023,.0056,abs(x))
    return np.column_stack((x*(1.-.065*rear)+np.sign(x)*.00138*flatShoulder,
        y+rear*above*(.00055+.00242*(1.-Smoothstep(-.0035,-.0009,x))),z+.00272*rear))


def FitCheeks(points):
    x,y,z = points.T
    aft = Reposition(CHEEK_Z,z)
    end = Smoothstep(-.073,-.055,z)
    height = Smoothstep(.028,.045-.010*end,y)
    # Stretch the raised wall and keep the lower bearing surface seated.
    farSide = 1.-Smoothstep(-.010,-.006,x)
    farCrest = Smoothstep(-.132,-.119,z)*(1.-Smoothstep(-.080,-.074,z))
    lift = (Sample(CHEEK_LIFT,z)-.00655*farSide*farCrest)*height
    side = Smoothstep(.0070,.0106,abs(x))
    flare = .00052*side*Smoothstep(-.119,-.100,z)*(1.-Smoothstep(-.083,-.075,z))*height
    returnBend = Smoothstep(-.092,-.082,z)*(1.-Smoothstep(-.079,-.073,z))*side*Smoothstep(0.,.006,x)
    rim = Smoothstep(.040,.050,y)
    aft += returnBend*(.00064-.00210*rim)
    lift += returnBend*(.00120-.00202*rim)
    web = Smoothstep(-.0552,-.0522,aft)*(1.-Smoothstep(-.0505,-.0438,aft))
    web *= (1.-Smoothstep(.0011,.0037,abs(x)))*Smoothstep(.026,.030,y)
    loweredEnd = .00163*Smoothstep(-.049,-.0438,aft)*height
    recessedFace = Smoothstep(.0084,.0122,x)*Smoothstep(-.117,-.104,z)
    recessedFace *= (1.-Smoothstep(-.087,-.076,z))*Smoothstep(.036,.047,y)
    surface = np.column_stack((x+np.sign(x)*flare,y+lift+.00335*web-loweredEnd,aft))
    surface -= .00128*recessedFace[:,None]*REVIEW_DIRECTION
    sideSeat = Smoothstep(-.079,-.0756,aft)*(1.-Smoothstep(-.07455,-.0725,aft))
    sideSeat *= Smoothstep(.0087,.0115,x)*(1.-Smoothstep(.0377,.0397,surface[:,1]))
    returnSeat = Smoothstep(-.071,-.065,aft)*(1.-Smoothstep(-.062,-.058,aft))
    returnSeat *= Smoothstep(.0058,.0084,x)*(1.-Smoothstep(.03425,.03523,surface[:,1]))
    surface[:,1] -= .00132*sideSeat+.00124*returnSeat
    farPad = (1.-Smoothstep(-.0131,-.0093,x))*Smoothstep(-.141,-.134,z)
    farPad *= (1.-Smoothstep(-.111,-.103,z))*Smoothstep(.0335,.0383,y)
    farPad *= 1.-Smoothstep(.0428,.0472,y)
    surface[:,0] -= .00263*farPad
    surface[:,1] += .00103*farPad
    return surface


def FitStockInlet(points):
    x,y,z = points.T
    along = Smoothstep(-.130,-.107,z)*(1.-Smoothstep(-.066,-.046,z))
    shoulder = Smoothstep(.0041,.0092,abs(x))*(1.-Smoothstep(.0122,.0164,abs(x)))
    high = Smoothstep(.0268,.0400,y)
    side = .68+.32*Smoothstep(-.005,.005,x)
    acrossCheek = Smoothstep(-.115,-.101,z)*(1.-Smoothstep(-.088,-.078,z))
    inlet = (.00358*along+.00174*acrossCheek*Smoothstep(0.,.007,x))*shoulder*high*side
    return np.column_stack((x,y-inlet,z))


PROFILES = {WING:(WING_SECTIONS[::-1],12,0),STRIP:(STRIP_SECTIONS,16,2),CAP:(CAP_SECTIONS,48,2)}
FITS = {BODY:FitBody,PIN:FitPin,TAIL:FitCheeks,STOCK:FitStockInlet}

FRAGMENT = """#version 330
uniform int part;
in vec3 p, n;
out vec3 masks;
void main() {
    vec3 normal = normalize(n);
    if (part == 0) {
        float side = smoothstep(.12,.85,abs(normal.x));
        float lip = smoothstep(.018,.90,normal.y);
        float inView = smoothstep(-.134,-.119,p.z);
        float tang = smoothstep(-.086,-.073,p.z)*(1.-smoothstep(.034,.044,p.y));
        masks = vec3(side*inView,lip*inView,tang);
    } else if (part == 1) {
        float front = smoothstep(-.0573,-.0548,p.z)*smoothstep(.18,.86,normal.z);
        float waist = smoothstep(-.075,-.068,p.z)*(1.-smoothstep(-.060,-.057,p.z));
        float radial = length(vec2(p.x,p.y-.04194));
        float discLip = smoothstep(.0067,.0076,radial)*front;
        masks = vec3(front,waist,discLip);
    } else if (part == 2) {
        float shell = smoothstep(-.114,-.075,p.z)*(1.-smoothstep(.25,.80,normal.y));
        float formerSeat = smoothstep(.0485,.0508, p.y)*(1.-smoothstep(-.116,-.112,p.z));
        float ledge = smoothstep(-.118,-.105,p.z)*(1.-smoothstep(-.076,-.070,p.z));
        ledge *= smoothstep(.0438,.047,p.y)*smoothstep(.16,.64,abs(normal.x));
        masks = vec3(shell,formerSeat,ledge);
    } else if (part == 5) {
        float radius = length(vec2(p.x,p.y-.04194));
        float ring = smoothstep(.00140,.00171,radius)*(1.-smoothstep(.00195,.00213,radius));
        masks = vec3(smoothstep(.07,.94,normal.z),ring,0.);
    } else {
        float roll = max(0.,normal.y);
        float sheen = .65*roll+.35*abs(normal.z);
        float aft = smoothstep(-.083,-.070,p.z);
        masks = vec3(sheen,aft,0.);
    }
}
"""


def RefineTile(context, program, name, streams, indices, tile, maps):
    x,y,w,h = tile
    height,width = maps[0].shape[:2]
    uv = (streams['TEXCOORD_0']*(width,height)-(x,y))/(w,h)
    if name==CAP:
        FitFinish(CAP,tile,*maps)
    program['part'] = {TAIL:0,CAP:1,BODY:2,STRIP:3,WING:4,PIN:5}[name]
    masks, = Bake(context,program,(w,h),(3,),[({
        'uv':uv.astype('f4'),'point':streams['POSITION'],'normal':streams['NORMAL'],
    },indices)])
    rows,columns = np.where(masks.any(axis=2))
    c,d,lower = masks[rows,columns].T.astype('f4')/255.
    select = (rows+y,columns+x)
    pigment,surface,normals = (image[select].astype('f4') for image in maps)
    if name==TAIL:
        # Dark satin across the tall cheek, almost black along the lower rail.
        pigment *= 1.-.24*c[:,None]-.37*lower[:,None]
        surface[:,0] += (np.maximum(surface[:,0],211.)-surface[:,0])*.91*c
        surface[:,1] += (102.-surface[:,1])*(.62*c+.15*d+.18*lower)
        quiet = .36*c+.13*lower
    elif name==CAP:
        pigment += (.47*np.maximum(107.-pigment.mean(axis=1),0.)*c)[:,None]
        surface[:,1] += (88.-surface[:,1])*(.45*c+.58*d)
        pigment *= 1.-.23*d[:,None]
        pigment += ((111.-pigment.mean(axis=1))*.21*lower)[:,None]
        quiet = .57*c+.77*d
    elif name==BODY:
        pigment *= 1.-.19*c[:,None]
        surface[:,1] += (112.-surface[:,1])*.45*c
        pigment += (np.maximum(54.-pigment.mean(axis=1),0.)*.57*d)[:,None]
        surface[:,0] += (255.-surface[:,0])*.96*d
        pigment += ((96.-pigment.mean(axis=1))*.74*lower)[:,None]
        surface[:,1] += (101.-surface[:,1])*.48*lower
        quiet = .41*c+.32*d+.12*lower
    elif name==PIN:
        pigment += ((95.-pigment.mean(axis=1))*(.36*c+.44*d))[:,None]
        surface[:,1] += (107.-surface[:,1])*.51*c
        quiet = .55*c
    else:
        target = 99. if name==WING else 83.
        pigment += ((target-pigment.mean(axis=1))*(.30*c))[:,None]
        surface[:,1] += (92.-surface[:,1])*(.34*c+.12*d)
        quiet = .27*c
    normals += (np.array([128.,128.,255.])-normals)*quiet[:,None]
    for image,values in zip(maps,(pigment,surface,normals)):
        image[select] = ToByte(values)


def RefineAtlases(doc, blocks, report, groups):
    context = moderngl.create_standalone_context(require=330)
    program = context.program(vertex_shader=VERTEX,fragment_shader=FRAGMENT)
    try:
        return sorted(image for slot,parts in groups.items() for image in
            RetouchAtlas(doc,blocks,report,slot,parts,context,program,refine=RefineTile))
    finally:
        program.release()
        context.release()


def Main(source, output):
    assert source.resolve()!=output.resolve()
    sourceModel = source/MODEL
    baseline = sha256(sourceModel.read_bytes()).hexdigest()
    report = json.loads((source/REPORT).read_text(encoding='utf8'))
    assert report['gameSha256']==baseline and report['exteriorFinish']['version']==BASE
    doc,blocks = ReadAsset(sourceModel)
    names = PROFILES.keys()|FITS.keys()
    nodes = [node for node in doc['nodes'] if node.get('name') in names]
    assert names=={node['name'] for node in nodes}
    groups,changes = {},{}
    for node,slot,streams,indices in PartStreams(doc,blocks,nodes):
        name = node['name']
        assert not {'translation','rotation','scale','matrix'}.intersection(node),name
        if name in PROFILES:
            tile = report['batching']['tiles'][name]
            fitted,newIndices = Loft(*PROFILES[name],tile['placement'],tile['size'],report['batching']['gutter'],
                shape={CAP:ShapeCap,WING:ShapeWing}.get(name),centerCaps=name==CAP)
            assert len(newIndices)==len(indices)
            indices = newIndices.astype(indices.dtype)
            WritePart(doc,blocks,node,fitted,indices)
            changes[name] = {'profileVertices':len(fitted['POSITION'])}
        else:
            fitted,changed = ApplyFit(streams,FITS[name])
            StoreStreams(doc,blocks,node,fitted,indices,streams)
            changes[name] = {'movedVertices':int(changed.sum())}
        if name!=STOCK:
            groups.setdefault(slot,[]).append((name,fitted,indices))
    changedMaps = RefineAtlases(doc,blocks,report,groups)
    description = 'R80 registered photo contours and relative surface depth'
    report['exteriorFinish'].update(version=VERSION,rearPhotoRegistration={
        'baseSha256':baseline,'parts':changes,'changedMaps':changedMaps,
    })
    report['materialMatch']['version'] = VERSION
    report['rebake'] = description
    doc['asset']['extras'].update(materialMatch=VERSION,rebake=description)
    output.mkdir(parents=True,exist_ok=True)
    target = output/MODEL
    WriteGlb(target,doc,blocks)
    report['gameSha256'] = sha256(target.read_bytes()).hexdigest()
    (output/REPORT).write_text(json.dumps(report,indent=2)+'\n',encoding='utf8',newline='\n')
    print(VERSION,report['gameSha256'])


if __name__=='__main__':
    Main(*(Path(value) for value in sys.argv[1:]))
