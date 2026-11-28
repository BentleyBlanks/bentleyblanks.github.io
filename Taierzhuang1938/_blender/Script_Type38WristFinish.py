"""Refine the stock silhouette and the narrow steel shoulder of the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicHermiteSpline
from scipy.ndimage import gaussian_filter1d

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38MaterialMatch import LOWER_COVER
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


def StockProfile(points, faces, samples):
    triangles = points[faces]
    adjacent = np.roll(triangles, -1, axis=1)
    limits = []
    for length in samples:
        crossing = (triangles[:,:,2] < length) != (adjacent[:,:,2] < length)
        a, b = triangles[crossing], adjacent[crossing]
        weight = (length-a[:,2])/(b[:,2]-a[:,2])
        heights = a[:,1] + weight*(b[:,1]-a[:,1])
        limits.append((heights.min(),heights.max()))
    return np.asarray(limits).T


def FairWoodShoulder(doc, views):
    base, (points, _, _) = Track(doc,views,STOCK)
    samples = np.linspace(.0128,.1128,251)
    low, high = StockProfile(points,base[3],samples)
    length0, length1 = .0237,.0902
    heel = (samples>.090)&(samples<.110)
    wrist = (samples>.021)&(samples<.031)
    slopes = [min(0,np.polyfit(samples[wrist],low[wrist],1)[0]),
              np.polyfit(samples[heel],low[heel],1)[0]]
    curve = CubicHermiteSpline([length0,length1],np.interp([length0,length1],samples,low),slopes)
    between = Ramp(length0,length0+.007,samples) * (1 - Ramp(length1-.009,length1,samples))
    lowerOffset = between * (curve(np.clip(samples,length0,length1)) - low)
    topWeight = Ramp(.017,.028,samples)*(1 - Ramp(.061,.082,samples))
    upperOffset = .77 * topWeight * (gaussian_filter1d(high,12.) - high)

    def Fair(vertices):
        result = vertices.copy()
        _, up, length = vertices.T
        floor = np.interp(length,samples,low)
        ceiling = np.interp(length,samples,high)
        depth = (up-floor)/np.maximum(.001,ceiling-floor)
        below = 1 - Ramp(.07,.49,depth)
        above = Ramp(.58,.95,depth)
        result[:,1] += below*np.interp(length,samples,lowerOffset,left=0,right=0)
        result[:,1] += above*np.interp(length,samples,upperOffset,left=0,right=0)
        return result

    moved = ApplyContour(doc,views,STOCK,Fair)
    updated, (vertices, _, _) = Track(doc,views,STOCK)
    after, _ = StockProfile(vertices,updated[3],samples)
    turn = (samples[1:-1]>.037)&(samples[1:-1]<.070)
    curvature = lambda curve: float(np.percentile(abs(np.diff(curve,n=2))[turn],95))
    beforeTurn, afterTurn = curvature(low), curvature(after)
    assert moved>25 and afterTurn<.79*beforeTurn,(moved,beforeTurn,afterTurn)
    return {'vertices': moved, 'curvature95Ratio': round(afterTurn/beforeTurn,4),
            'profileSamples': len(samples)}


def PolishCoverArc(doc, views):
    primitive, material, indices = Surface(doc,LOWER_COVER)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
    field, coverage = Raster(doc,views,primitive,orm.shape[:2][::-1],indices)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field,-1,0)
    longFace = Ramp(-.216,-.201,length)*(1 - Ramp(-.088,-.071,length))
    shell = coverage * longFace * Ramp(.27,.78,-nx) * Ramp(.0365,.0415,up)
    shell *= 1 - .86*Ramp(.30,.77,abs(nz))
    arc = Ramp(.17,.58,abs(ny)) * Ramp(.041,.0468,up)
    air = Ramp(135,227,orm[:,:,0].astype('f'))
    metal = Ramp(157,222,orm[:,:,2].astype('f'))
    strength = Resize(shell,orm)*air*metal
    polish = Resize(arc,orm)*strength
    specks = GrainNoise(767*length,1041*(up+.21*side),1853)
    tone = np.array([67,69,66],dtype='f')+Resize(12*(specks-.5),color)[...,None]
    rgb = color[:,:,:3].astype('f')
    value = rgb + .54*Resize(strength-.68*polish,color)[...,None]*(tone-rgb)
    value += Resize(polish,color)[...,None]*[9,10,10]
    painted = color.copy()
    painted[:,:,:3] = np.rint(np.clip(value,0,255))
    roughness = orm[:,:,1].astype('f')
    mapped = orm.copy()
    expected = 146+Resize(13*(specks-.5),orm)
    altered = roughness + .56*(strength-polish)*(expected-roughness)
    altered += .47*polish*(97-altered)
    mapped[:,:,1] = np.rint(np.clip(altered,0,255))
    return BlendImage(doc,views,colorIndex,color,painted)+BlendImage(doc,views,ormIndex,orm,mapped)


def FinishWristShape(doc, views):
    shaping = FairWoodShoulder(doc,views)
    images = PolishCoverArc(doc,views)
    doc['asset']['extras']['version'] = 'Type38_WristFinish47'
    result = {'wrist': shaping, 'images': sorted(set(images))}
    print('Wrist finish',result,flush=True)
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args=parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest=ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest=json.loads((args.input/'Data_Type38_511.json').read_text(encoding='utf8'))
    lod=json.loads((args.input/'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_SideFinish46'
    manifest['wristFinish']=FinishWristShape(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
