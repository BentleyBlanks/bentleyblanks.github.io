"""Align the scanned wood fibres and worn lacquer on the visible game prop."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import BandScoop, GrooveProfile, Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import CROWN
from Script_Type38SeatFit import STOCK, Unit
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import (
    FineScanBand,
    Ramp,
    ReadSample,
    Sample,
    SaveType38Assets,
    VarnishTraces,
    WoodUseDents,
)


def LocalMean(values, valid, cross, along):
    weight = valid[..., None] if values.ndim == 3 else valid
    width, height = values.shape[:2][::-1]
    grid = (width//4, height//4)
    numerator = cv2.resize(values * weight, grid, interpolation=cv2.INTER_AREA)
    denominator = cv2.resize(valid, grid, interpolation=cv2.INTER_AREA)
    numerator = cv2.GaussianBlur(numerator, (0, 0), sigmaX=cross/4, sigmaY=along/4)
    denominator = cv2.GaussianBlur(denominator, (0, 0), sigmaX=cross/4, sigmaY=along/4)
    numerator = cv2.resize(numerator, (width,height), interpolation=cv2.INTER_LINEAR)
    denominator = cv2.resize(denominator, (width,height), interpolation=cv2.INTER_LINEAR)
    if values.ndim == 3:
        denominator = denominator[..., None]
    return np.divide(numerator, denominator, out=values.copy(), where=denominator > .002)


def RegisteredScans(cache):
    grain = ReadSample(cache, 'grain')
    pores = ReadSample(cache, 'pores')
    gloss = ReadSample(cache, 'woodGloss')
    body = cv2.GaussianBlur(grain, (0, 0), sigmaX=4.4, sigmaY=18.)
    carrier = cv2.GaussianBlur(grain, (0, 0), sigmaX=21., sigmaY=76.)
    return {
        'grain': grain,
        'body': body,
        'carrier': carrier,
        'pores': FineScanBand(pores, 3.8, 5.7),
        'gloss': FineScanBand(gloss, 4.1, 3.8),
    }


def MatchWoodFigure(doc, views, part, scans):
    primitive, material, indices = Surface(doc, part)
    extensions = material['extensions']
    pbr = material['pbrMetallicRoughness']
    colorIndex, color = Texture(doc, views, pbr['baseColorTexture'])
    roughIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    filmIndex, film = Texture(doc, views, extensions['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, spec = Texture(doc, views, extensions['KHR_materials_specular']['specularTexture'])
    field, coverage = Raster(doc, views, primitive, color.shape[:2][::-1], indices)
    side, up, length, nx, ny, _, bend = np.moveaxis(field, -1, 0)
    crown = part == CROWN
    aged = np.zeros_like(coverage)
    if crown:
        u = .764 + 1.46*up + 2.31*side + .006*np.sin(8.4*length)
        v = .18 + .66*(length + .91)
        region = Ramp(-.622,-.601,length) * (1 - Ramp(-.410,-.369,length))
        visible = coverage * region * (.41 + .35 * Ramp(.14,.81,abs(nx)+.42*ny))
    else:
        u = .227 + 1.60*up + 2.38*side + .005*np.sin(7.3*length + .19)
        v = .145 + .70*(length + .91)
        band = Ramp(-.784,-.682,length) * (1 - Ramp(-.525,-.452,length))
        fore = Ramp(-.912,-.853,length) * (1 - Ramp(-.710,-.650,length))
        wrist = Ramp(-.197,-.136,length) * (1 - Ramp(.014,.085,length))
        flank = Ramp(.23,.72,abs(nx)) * coverage
        visible = flank * np.maximum.reduce((.92*band, .53*fore, .32*wrist))
        recess = 1 - Ramp(.67,1.27,GrooveProfile(up,length))
        visible *= (1 - .92*recess) * (1 - .89*BandScoop(up,length)*Ramp(.30,.83,-nx))
        scratch, chip = VarnishTraces(length,up,side>0)
        visible *= 1 - .92*np.maximum(scratch,chip)
        # Photos 7 and 66 put the old, dark lacquer on opposite sides of
        # the band. Feather each patch through the exposed wood fibres.
        ahead = Ramp(-.787,-.700,length) * (1 - Ramp(-.607,-.588,length))
        behind = Ramp(-.609,-.584,length) * (1 - Ramp(-.525,-.481,length))
        aged = coverage * (.34*ahead*Ramp(.26,.80,-nx) + .47*behind*Ramp(.24,.82,nx))
        aged *= 1 - .66*np.maximum(scratch,chip)
    visible *= 1 - .52*Ramp(.13,.49,bend)
    grain = Sample(scans['grain'],u,v)
    body = Sample(scans['body'],u,v)
    carrier = Sample(scans['carrier'],u,v)
    fibres = np.clip((grain-body)/23,-1,1)
    ribbons = np.clip((body-carrier)/19,-1,1)
    pores = (Sample(scans['pores'],u,v)-128)/127
    satin = (Sample(scans['gloss'],u,v)-128)/127
    dent, loss, shoulder = WoodUseDents(side,up,length,nx,fibres,crown)
    visible *= 1 - .87*np.maximum.reduce((dent,loss,.67*shoulder))
    timber = 1 - Ramp(21,92,orm[:,:,2].astype('f'))
    ao = orm[:,:,0].astype('f')
    openWood = timber*Ramp(141,232,ao)
    mask = Resize(visible,orm)*openWood
    valid = Resize(coverage,orm)*timber*Ramp(122,197,ao)

    base = color[:,:,:3].astype('f')
    pigment = LocalMean(base,Resize(valid,color),24.,93.)
    fiberTone = Resize(.098*ribbons+.074*fibres+.031*pores,color)
    scanned = pigment * (1 + fiberTone[...,None])
    colorOut = base + Resize(mask,color)[...,None]*(scanned-base)
    filmStain = Resize(aged*(.91+.09*ribbons),orm)*openWood
    colorOut *= 1 - Resize(filmStain,color)[...,None]*[1.,1.12,1.16]
    revised = color.copy()
    revised[:,:,:3] = np.rint(np.clip(colorOut,0,255))

    relief = Resize(.76*pores+.63*fibres+.26*ribbons,normal)
    dv,du = np.gradient(cv2.GaussianBlur(relief,(0,0),.57))
    strength = Resize(mask,normal)
    active = strength > .003
    vectors = normal[active,:3].astype('f')/127.5 - 1
    vectors[:, :2] *= 1 - .86*strength[active,None]
    vectors[:, 0] -= .76*du[active]*strength[active]
    vectors[:, 1] += .76*dv[active]*strength[active]
    details = normal.copy()
    details[active,:3] = np.rint((Unit(vectors)+1)*127.5)

    rough = orm[:,:,1].astype('f')
    target = LocalMean(rough,valid,21.,79.) + Resize(19*satin-9*pores-6*fibres,orm)
    mapped = orm.copy()
    mapped[:,:,1] = np.rint(np.clip(rough + .88*mask*(target-rough),0,255))
    oldGloss = film[:,:,1].astype('f')
    cleanCoat = Resize(valid,film)
    maskedFilm = Resize(mask,film)
    filmGlaze = LocalMean(oldGloss,cleanCoat,14.,52.) + Resize(12*satin-6*fibres-8*pores,film)
    glaze = film.copy()
    glaze[:,:,1] = np.rint(np.clip(oldGloss + .78*maskedFilm*(filmGlaze-oldGloss),0,255))
    amount = film[:,:,0].astype('f')
    filmAmount = LocalMean(amount,cleanCoat,14.,52.) - Resize(14*np.maximum(0,-pores),film)
    amount += .54*maskedFilm*(filmAmount-amount)
    glaze[:,:,0] = np.rint(np.clip(amount*(1-.29*Resize(filmStain,film)),0,255))

    reflection = spec.copy()
    old = spec[:,:,3].astype('f')
    coherent = LocalMean(old,Resize(valid,spec),14.,45.) + Resize(11*fibres,spec)
    reflection[:,:,3] = np.rint(np.clip(old+.47*Resize(mask,spec)*(coherent-old),0,255))
    return (BlendImage(doc,views,colorIndex,color,revised)
            + BlendImage(doc,views,normalIndex,normal,details)
            + BlendImage(doc,views,roughIndex,orm,mapped)
            + BlendImage(doc,views,filmIndex,film,glaze)
            + BlendImage(doc,views,specIndex,spec,reflection))


def FinishWoodFigure(doc, views, cache):
    scans = RegisteredScans(cache)
    images = MatchWoodFigure(doc,views,STOCK,scans) + MatchWoodFigure(doc,views,CROWN,scans)
    doc['asset']['extras']['version'] = 'Type38_WoodFigure45'
    result = {'images': sorted(set(images))}
    print('Wood figure',result,flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    parser.add_argument('--cache',type=Path,default=Path(__file__).resolve().parents[2]/'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_MiddleBandFinish44'
    manifest['woodFigure'] = FinishWoodFigure(doc,views,args.cache)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
