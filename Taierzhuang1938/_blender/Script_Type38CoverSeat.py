"""Dress the visible wood and steel where the exterior cover meets the stock."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38AmbientOcclusion import OcclusionScene, TraceOcclusion
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Resize
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas


SHOULDER = 'T38_430L_VisibleUpperShoulderCoordination'


def SeatWoodLip(doc, views):
    def Settle(points):
        result = points.copy()
        side, up, length = points.T
        inner = 1 - Ramp(.00040, .00138, abs(side - .010))
        opening = Ramp(-.264, -.2568, length) * (1 - Ramp(-.2484, -.2413, length))
        above = Ramp(.026, .0300, up) * (1 - Ramp(.0370, .0414, up))
        result[:, 0] -= .0078 * inner * opening * above
        return result

    return ApplyContour(doc, views, STOCK, Settle)


def JoinAtlas(doc, views, primitive, span, size):
    ratio = min(1, 1550 / max(size))
    grid = tuple(round(axis*ratio) for axis in size)
    return SurfaceAtlas(doc, views, primitive, grid, padding=3, indexSpan=span,
                        faceDirections=True)


def ShadeSeatedWood(doc, views, scene, groups):
    primitive, material, span = Surface(doc, STOCK)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    filmIndex, film = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    size = orm.shape[:2][::-1]
    field, covered, valid = JoinAtlas(doc, views, primitive, span, size)
    side, up, length = np.moveaxis(field[:, :, :3], -1, 0)
    below = (1 - Ramp(.008, .014, side))*Ramp(.0003, .0035, side)
    window = Ramp(-.2638, -.2575, length)*(1 - Ramp(-.2491, -.2428, length))
    ledge = Ramp(.026, .030, up)*(1 - Ramp(.0354, .0398, up))
    shade = covered*window*ledge*below
    active = valid & (shade > .006)
    geometric = np.ones_like(side)
    geometric[active] = TraceOcclusion(scene, field[active, :3], field[active, 3:6], groups, 0,
                                       sampleCount=112, distanceLimit=.012, bias=.00019,
                                       faceDirections=field[active, 7:10])
    timber = 1 - Ramp(26, 94, orm[:, :, 2].astype('f'))
    mask = Resize(shade, orm)*timber

    # Keep the exposed side grain intact. The tiny face inside the joint
    # reads as worn wood under the dark steel, including under the flash.
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(
        color[:, :, :3]*(1 - Resize(mask, color)[..., None]*[.72, .745, .69]), 0, 255))
    maps = orm.copy()
    ao = orm[:, :, 0].astype('f')
    geometric = cv2.resize(255*cv2.GaussianBlur(geometric, (0, 0), .62), size)
    maps[:, :, 0] = np.rint(np.clip(ao - .80*mask*np.maximum(0, ao-geometric), 0, 255))
    maps[:, :, 1] = np.rint(np.clip(orm[:, :, 1].astype('f') + 33*mask, 0, 255))
    glaze = film.copy()
    glaze[:, :, 0] = np.rint(film[:, :, 0]*(1 - .71*Resize(mask, film)))
    images = (BlendImage(doc, views, index, color, painted)
              + BlendImage(doc, views, ormIndex, orm, maps)
              + BlendImage(doc, views, filmIndex, film, glaze))
    return images, int(active.sum())


def DressShoulderLip(doc, views, oldScene, oldGroups, scene, groups):
    primitive, material, span = Surface(doc, SHOULDER)
    index, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    size = orm.shape[:2][::-1]
    field, covered, valid = JoinAtlas(doc, views, primitive, span, size)
    side, up, length, nx, ny, nz, bend = np.moveaxis(field[:, :, :7], -1, 0)
    lengthMask = Ramp(-.264, -.257, length) * (1 - Ramp(-.248, -.2415, length))
    heightMask = Ramp(.027, .031, up) * (1 - Ramp(.0358, .0402, up))
    wall = covered * lengthMask * heightMask * Ramp(.001, .0085, side)
    wall *= .41 + .59*Ramp(.18, .76, nx)
    thinRoll = np.maximum(Ramp(.073, .31, bend), Ramp(.20, .76, np.hypot(ny, nz)))
    grain = GrainNoise(907*length, 1104*(up + .26*side), 5569)
    age = GrainNoise(353*length, 524*(up + .28*side), 6643)
    alloy = Ramp(133, 212, orm[:, :, 2].astype('f'))
    face = Resize(wall, orm)*alloy
    polish = Resize(wall*thinRoll*(.63 + .37*grain), orm)*alloy
    base = color[:, :, :3].astype('f')
    alloyColor = np.array([72, 79, 78], dtype='f') + Resize(13*(age-.5) + 9*(grain-.5), color)[..., None]
    tinted = base + .66*Resize(face, color)[..., None]*(alloyColor - base)
    tinted += Resize(polish, color)[..., None]*[16, 17, 15]
    painted = color.copy()
    painted[:, :, :3] = np.rint(np.clip(tinted, 0, 255))

    active = valid & (wall > .003)
    exposure = []
    for bakeScene, bakeGroups in ((oldScene, oldGroups), (scene, groups)):
        exposure.append(TraceOcclusion(bakeScene, field[active, :3], field[active, 3:6],
            bakeGroups, 0, sampleCount=88, distanceLimit=.011, bias=.0002,
            faceDirections=field[active, 7:10]))
    delta = np.zeros_like(side)
    delta[active] = np.clip(exposure[1] - exposure[0], -.22, .22)
    shade = cv2.resize(cv2.GaussianBlur(delta, (0, 0), .64), size)
    maps = orm.copy()
    ao, rough = (orm[:, :, i].astype('f') for i in (0, 1))
    maps[:, :, 0] = np.rint(np.clip(ao+207*shade*alloy, 0, 255))
    satin = rough + .67*face*(144 + Resize(11*(age-.5), orm) - rough)
    maps[:, :, 1] = np.rint(np.clip(satin - .69*polish*np.maximum(0, satin-91), 0, 255))
    return (BlendImage(doc, views, index, color, painted)
            + BlendImage(doc, views, ormIndex, orm, maps), int(active.sum()))


def FinishCoverSeat(repo, doc, views):
    # Keep the geometry owners alive for the two ray scenes.
    oldScene, oldGroups, oldMeshes = OcclusionScene(repo, doc, views)
    vertices = SeatWoodLip(doc, views)
    scene, groups, meshes = OcclusionScene(repo, doc, views)
    images, woodSamples = ShadeSeatedWood(doc, views, scene, groups)
    steelImages, steelSamples = DressShoulderLip(doc, views, oldScene, oldGroups, scene, groups)
    images += steelImages
    doc['asset']['extras']['version'] = 'Type38_CoverSeat62'
    result = {'vertices': vertices, 'woodSamples': woodSamples, 'steelSamples': steelSamples,
              'images': sorted(set(images))}
    print('Cover seat', result, flush=True)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    repo = Path(__file__).resolve().parents[2]
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_text(encoding='utf8'))
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_text(encoding='utf8'))
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_GrooveFinish61'
    manifest['coverSeat'] = FinishCoverSeat(repo, doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
