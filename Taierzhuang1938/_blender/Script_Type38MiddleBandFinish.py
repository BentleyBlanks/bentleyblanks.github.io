"""Match the visible middle band, loop and adjacent lacquer of the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

from Script_Type38AlbumFinish import BandScoop, Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import MIDDLE_BAND
from Script_Type38SeatFit import STOCK, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track


LOOP = 'Exterior_RetainedImportedBody74'


def HangDisplayLoop(doc, views):
    _, (points, _, _) = Track(doc, views, LOOP)
    unique = np.unique(points.round(7), axis=0)
    top, span = unique[:, 1].max(), np.ptp(unique[:, 1])
    depth = (top - unique[:, 1]) / span
    pivot = unique[depth < .116].mean(0)
    _, axes = np.linalg.eigh(np.cov(unique[(depth > .22) & (depth < .93)].T))
    normal = axes[:, 0] * np.sign(axes[2, 0])
    up = Unit((np.array([0.,1.,0.]) - normal*normal[1])[None, :])[0]
    across = np.cross(up, normal)
    basis = np.column_stack((across, up, normal))
    destination = Rotation.from_euler('y', 4.5, degrees=True).as_matrix()
    rock = Rotation.from_matrix(destination @ basis.T).as_rotvec()

    def Hang(vertices):
        lower = (top - vertices[:, 1]) / span
        swing = Ramp(.11, .41, lower)
        bend = Rotation.from_rotvec(swing[:, None] * rock)
        return pivot + bend.apply(vertices - pivot)

    moved = ApplyContour(doc, views, LOOP, Hang)
    _, (after, _, _) = Track(doc, views, LOOP)
    vertexDepth = (top - points[:, 1]) / span
    display = vertexDepth > .39
    anchor = vertexDepth <= .11
    sideBefore = np.ptp(points[display, 2])
    sideAfter = np.ptp(after[display, 2])
    topPinned = np.max(abs(points[anchor] - after[anchor]))
    assert moved>275 and sideAfter<.67*sideBefore and topPinned<1e-7
    return {'vertices': moved, 'relativeSideWidth': round(float(sideAfter/sideBefore), 4)}


def RoundBandTail(doc, views):
    _, (points, _, _) = Track(doc, views, MIDDLE_BAND)
    lower, upper = points.min(0), points.max(0)
    center = .5 * (lower + upper)
    halfWidth = .5 * (upper[2] - lower[2])

    def Curve(vertices):
        revised = vertices.copy()
        side, up, length = vertices.T
        bottom = 1 - Ramp(lower[1]+.0022, lower[1]+.0096, up)
        along = abs(length-center[2]) / halfWidth
        taper = 1 - Ramp(.18, .94, along)
        roundover = .00161 * taper - .00020 * Ramp(.59, .95, along)
        align = 1 - Ramp(.0080, .0154, abs(side-center[0]))
        revised[:, 1] -= bottom * align * roundover
        return revised

    return ApplyContour(doc, views, MIDDLE_BAND, Curve)


def DressBandJunction(doc, views):
    patch, material, span = Surface(doc, STOCK)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    coat = material['extensions']['KHR_materials_clearcoat']['clearcoatTexture']
    filmIndex, film = Texture(doc, views, coat)
    field, coverage = Raster(doc, views, patch, orm.shape[:2][::-1], span)
    side, up, length, nx, _, _, _ = np.moveaxis(field, -1, 0)
    wood = 1 - Ramp(28, 97, orm[:, :, 2].astype('f'))
    air = Ramp(134, 233, orm[:, :, 0].astype('f'))
    left = coverage * Ramp(.32,.87,-nx)
    right = coverage * Ramp(.33,.84,nx)
    grain = GrainNoise(89 * length, 356 * (up + .22*side), 2999)
    scoop = BandScoop(up, length) * left
    anchored = Ramp(-.661,-.631,length) * (1-Ramp(-.602,-.574,length))
    after = Ramp(-.604,-.586,length) * (1-Ramp(-.566,-.542,length))
    handling = (.68*anchored + .47*after) * (.69+.31*grain)
    haze = handling * (.77*left + right)
    contact = Resize(scoop, orm) * wood
    timber = Resize(wood * air, color)
    affected = Resize(haze, color) * timber
    rgb = color[:, :, :3].astype('f')
    revised = rgb * (1 - (.16 * affected + .10 * Resize(contact,color))[..., None])
    revised[:, :, 1] += .038 * Resize(right*handling,color) * timber * rgb[:, :, 0]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(revised,0,255))
    pbr = orm.copy()
    pbr[:, :, 0] = np.rint(orm[:, :, 0] * (1 - .24 * contact))
    matte = film.copy()
    rough = Resize(haze, film) * Resize(wood*air,film)
    matte[:, :, 0] = np.rint(film[:, :, 0] * (1 - .25*rough))
    matte[:, :, 1] = np.rint(np.clip(film[:, :, 1].astype('f')+20*rough+13*Resize(contact,film),0,255))
    return (BlendImage(doc, views, colorIndex, color, painted)
            + BlendImage(doc, views, ormIndex, orm, pbr)
            + BlendImage(doc, views, filmIndex, film, matte))


def FinishMiddleBand(doc, views):
    loop = HangDisplayLoop(doc, views)
    rounded = RoundBandTail(doc, views)
    images = DressBandJunction(doc, views)
    doc['asset']['extras']['version'] = 'Type38_MiddleBandFinish44'
    result = {'loop': loop, 'roundedBandVertices': rounded, 'images': sorted(set(images))}
    print('Middle band finish', result, flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_ForeFinish43'
    manifest['middleBandFinish'] = FinishMiddleBand(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
