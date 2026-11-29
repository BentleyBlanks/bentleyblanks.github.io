"""Soften the exposed left steel junction on the Type38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38MaterialMatch import LOWER_COVER
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SideFinish import SideSections
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, RefineMicroNormal, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import COVER, Track


def JunctionProfile(doc, views):
    length = np.linspace(-.219, -.070, 299)
    height = np.linspace(.0465, .04935, 144)
    upper = SideSections(Track(doc, views, COVER[0]), height, length)
    lower = SideSections(Track(doc, views, LOWER_COVER), height, length)
    valid = np.isfinite(upper).any(axis=0) & np.isfinite(lower).any(axis=0)
    upperEdge = np.isfinite(upper).argmax(axis=0)
    lowerEdge = len(height) - 1 - np.isfinite(lower[::-1]).argmax(axis=0)
    columns = np.flatnonzero(valid)
    nearUpper = upper[np.minimum(len(height) - 1, upperEdge[columns] + 6), columns]
    nearLower = lower[np.maximum(0, lowerEdge[columns] - 5), columns]
    finite = np.isfinite(nearUpper) & np.isfinite(nearLower)
    columns = columns[finite]
    depth = np.clip(nearLower[finite] - nearUpper[finite], 0, .00092)
    turn = height[lowerEdge[columns]]
    return length[columns], gaussian_filter1d(turn, 3.0), gaussian_filter1d(depth, 3.0)


def EndFade(length):
    return Ramp(-.222, -.207, length) * (1 - Ramp(-.079, -.0685, length))


def RoundFacing(doc, views, span, edge, depth):
    def Round(points):
        result = points.copy()
        side, up, length = points.T
        reach = np.interp(length, span, edge) - up
        shoulder = (1 - Ramp(.00005, .00255, reach)) * Ramp(.0135, .0158, -side)
        result[:, 0] -= .80 * shoulder * EndFade(length) * np.interp(length, span, depth)
        return result

    return ApplyContour(doc, views, LOWER_COVER, Round)


def FinishShoulder(doc, views, part, span, edge):
    primitive, material, indices = Surface(doc, part)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, coverage = Raster(doc, views, primitive, orm.shape[:2][::-1], indices)
    _, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    distance = up - np.interp(length, span, edge)
    belt = 1 - Ramp(.00030, .00235, abs(distance))
    exposed = coverage * EndFade(length) * Ramp(.47, .86, -nx)
    metal = Ramp(134, 220, orm[:, :, 2].astype('f'))
    finish = Resize(belt * exposed, orm) * metal
    fine = GrainNoise(1090 * length, 1270 * up, 1781)
    patina = GrainNoise(142 * length, 550 * (up + .14 * length), 6103)

    # The reference shows a dark, narrow parting line. Share the surrounding
    # aged steel tone across both charts and let the rounded edge catch light.
    tone = np.array([83, 84, 81], dtype='f') + Resize(
        8 * (fine - .5) + 12 * (patina - .5), color)[..., None]
    base = color[:, :, :3].astype('f')
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(
        base + .89 * Resize(finish, color)[..., None] * (tone - base), 0, 255))
    satin = 139 + Resize(10 * (fine - .5), orm)
    rollover = Resize(Ramp(.15, .51, abs(ny)), orm)
    roughness = orm[:, :, 1].astype('f')
    mapped = orm.copy()
    mapped[:, :, 1] = np.rint(roughness + .63 * finish * (satin - 14 * rollover - roughness))
    return (BlendImage(doc, views, colorIndex, color, painted)
            + BlendImage(doc, views, ormIndex, orm, mapped)
            + RefineMicroNormal(doc, views, material, finish, .60))


def FinishCoverEdge(doc, views):
    span, edge, depth = JunctionProfile(doc, views)
    vertices = RoundFacing(doc, views, span, edge, depth)
    images = []
    for part in (COVER[0], LOWER_COVER):
        images += FinishShoulder(doc, views, part, span, edge)
    doc['asset']['extras']['version'] = 'Type38_CoverEdge65'
    return {'images': sorted(set(images)), 'facingVertices': vertices, 'sections': len(span)}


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
    assert doc['asset']['extras']['version'] == 'Type38_HeelLacquer64'
    manifest['coverEdge'] = FinishCoverEdge(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
