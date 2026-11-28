"""Match the visible cover shoulder and right-side aged lacquer of the prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38MaterialMatch import LOWER_COVER
from Script_Type38SeatFit import ColumnHeight, ShapeQuery, STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COVER, Track


def SideSections(entry, heights, span):
    source, (points, _, _) = entry
    scene, mesh = ShapeQuery(points[:, [1, 0, 2]], source[3])
    return ColumnHeight(scene, heights[:, None], span[None, :], -1)


def RollCoverJoint(doc, views):
    span = np.linspace(-.217, -.078, 193)
    cover = Track(doc, views, COVER[0])
    facing = Track(doc, views, LOWER_COVER)
    upper = SideSections(cover, np.linspace(.04765,.0501,9), span)
    fore = SideSections(facing, np.array([.0470]), span)[0]
    available = np.isfinite(upper).any(0) & np.isfinite(fore)
    assert available.sum()>130
    first = np.isfinite(upper).argmax(0)
    lip = upper[first,np.arange(len(span))]
    gap = fore[available] - lip[available]
    fitted = gaussian_filter1d(np.clip(gap,0,.00137), 4.7)

    def Roll(points):
        moved = points.copy()
        side, up, length = points.T
        strength = Ramp(.0430,.0473,up) * Ramp(.0142,.01585,-side)
        lengthMask = Ramp(-.223,-.205,length) * (1 - Ramp(-.090,-.071,length))
        curve = np.interp(length,span[available],fitted)
        moved[:, 0] -= .79 * lengthMask * strength * curve
        return moved

    vertices = ApplyContour(doc, views, LOWER_COVER, Roll)
    after = Track(doc, views, LOWER_COVER)
    matched = SideSections(after,np.array([.0470]),span)[0]
    sampled = available & np.isfinite(matched)
    beforeGap = float(np.mean(np.maximum(0,fore[sampled]-lip[sampled])))
    afterGap = float(np.mean(np.maximum(0,matched[sampled]-lip[sampled])))
    assert vertices>90 and sampled.sum()>130 and afterGap < .67*beforeGap
    return {'vertices': vertices, 'samples': int(sampled.sum()),
            'remainingShoulderStep': round(afterGap/beforeGap,5)}


def DressCoverJoint(doc, views):
    primitive, material, indices = Surface(doc,LOWER_COVER)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc,views,material['occlusionTexture'])
    field, coverage = Raster(doc,views,primitive,orm.shape[:2][::-1],indices)
    side, up, length, nx, ny, nz, _ = np.moveaxis(field,-1,0)
    outer = coverage * Ramp(.42,.85,-nx) * Ramp(.037,.042,up)
    outer *= Ramp(-.221,-.205,length) * (1 - Ramp(-.086,-.071,length))
    age = GrainNoise(180*length,692*(up+.31*side),9447)
    fine = GrainNoise(1370*length,1560*up,5361)
    curved = Ramp(.13,.51,abs(ny)) * (1 - Ramp(.39,.75,abs(nz)))
    alloy = Ramp(174,227,orm[:,:,2].astype('f'))
    air = Ramp(150,233,orm[:,:,0].astype('f'))
    visible = Resize(outer,orm)*alloy*air
    polish = Resize(curved*(.47+.53*fine),orm)*visible
    base = color[:,:,:3].astype('f')
    tone = np.array([79,81,78],dtype='f') + Resize(15*(age-.5)+9*(fine-.5),color)[...,None]
    painted = color.copy()
    chosen = base + .58*Resize(visible,color)[...,None]*(tone-base)
    chosen += Resize(polish,color)[...,None]*[11,12,10]
    painted[:,:,:3] = np.rint(np.clip(chosen,0,255))
    rough = orm[:,:,1].astype('f')
    target = 126+Resize(12*(fine-.5),orm)
    maps = orm.copy()
    maps[:,:,1] = np.rint(rough + .53*visible*(target-rough) -
                           .39*polish*np.maximum(0,rough-81))
    return (BlendImage(doc,views,colorIndex,color,painted)
            + BlendImage(doc,views,ormIndex,orm,maps)
            + RefineMicroNormal(doc,views,material,.66*visible,1.))


def BalanceRightWood(doc, views):
    primitive, material, indices = Surface(doc,STOCK)
    colorIndex, color = Texture(doc,views,material['pbrMetallicRoughness']['baseColorTexture'])
    _, orm = Texture(doc,views,material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc,views,coat)
    field, coverage = Raster(doc,views,primitive,color.shape[:2][::-1],indices)
    side, up, length, nx, _, _, bend = np.moveaxis(field,-1,0)
    right = coverage * Ramp(.31,.81,nx)
    oldLacquer = Ramp(-.611,-.584,length) * (1 - Ramp(-.535,-.472,length))
    fine = GrainNoise(71*length,390*(up+.22*side),5810)
    solid = 1 - Ramp(29,98,orm[:,:,2].astype('f'))
    air = Ramp(157,232,orm[:,:,0].astype('f'))
    patch = right * oldLacquer * (.68+.32*fine) * (1 - .37*Ramp(.12,.43,bend))
    stain = Resize(patch,orm)*solid*air
    old = color[:,:,:3].astype('f')
    aged = color.copy()
    aged[:,:,:3] = np.rint(np.clip(old*(1-Resize(stain,color)[...,None]*[.183,.203,.211]),0,255))
    lacquer = film.copy()
    filmMask = Resize(stain,film)
    lacquer[:,:,0] = np.rint(film[:,:,0]*(1-.16*filmMask))
    gloss = film[:,:,1].astype('f')
    lacquer[:,:,1] = np.rint(np.clip(gloss+10*filmMask,0,255))
    return BlendImage(doc,views,colorIndex,color,aged) + BlendImage(doc,views,filmIndex,film,lacquer)


def FinishSideAppearance(doc, views):
    shoulder = RollCoverJoint(doc,views)
    images = DressCoverJoint(doc,views) + BalanceRightWood(doc,views)
    doc['asset']['extras']['version'] = 'Type38_SideFinish46'
    result = {'shoulder': shoulder, 'images': sorted(set(images))}
    print('Side finish', result, flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input',required=True,type=Path)
    parser.add_argument('--output',required=True,type=Path)
    args = parser.parse_args()
    if args.input.resolve()==args.output.resolve():
        parser.error('Use a separate output directory')
    doc,views,digest = ReadGlb((args.input/'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input/'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input/'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest==manifest['runtimeSha256']==lod['sourceSha256']
    assert doc['asset']['extras']['version']=='Type38_WoodFigure45'
    manifest['sideFinish'] = FinishSideAppearance(doc,views)
    SaveType38Assets(args.output,doc,views,manifest,lod,author=manifest['renderMeshes']==manifest['parts'])
