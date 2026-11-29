"""Round and finish the exposed steel side plate on the Type38 game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38PhotoFinish import SIDE_BLOCK
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import ApplyContour, BlendImage, Raster, Resize
from Script_Type38Surface import Ramp, SaveType38Assets
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def RoundLowerLip(doc, views):
    _, (original, _, _) = Track(doc, views, SIDE_BLOCK)
    low = original.min(axis=0)
    size = np.ptp(original, axis=0)

    def Roll(points):
        result = points.copy()
        side, height, along = ((points - low) / size).T
        lip = Band(.017, .092, .111, .170, height)
        exposed = 1 - Ramp(.45, .73, side)
        length = Band(.12, .39, .91, .997, along)
        result[:, 0] += .24 * size[0] * lip * exposed * length
        return result

    moved = ApplyContour(doc, views, SIDE_BLOCK, Roll)
    _, (points, _, _) = Track(doc, views, SIDE_BLOCK)
    assert np.array_equal(original[:, 1:], points[:, 1:])
    assert points[:, 0].max() == original[:, 0].max()
    assert moved > 15
    return moved


def BakePlateWear(doc, views):
    primitive, material, span = Surface(doc, SIDE_BLOCK)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[:2][::-1], span)
    _, up, length, nx, ny, _, _ = np.moveaxis(field, -1, 0)
    _, (points, _, _) = Track(doc, views, SIDE_BLOCK)
    height = (up - points[:, 1].min()) / np.ptp(points[:, 1])
    along = (length - points[:, 2].min()) / np.ptp(points[:, 2])
    face = covered * Ramp(.27, .79, -nx)
    fine = GrainNoise(1480 * (length + .70 * up), 4520 * up, 7819)
    flakes = GrainNoise(247 * length, 272 * up, 9127)
    scuff = Ramp(.42, .88, fine) * (.37 + .63 * Ramp(.18, .94, flakes))

    # Photo 18 shows a thin polished lip with diagonal traces toward the rear.
    # Let the rougher face and raised catch near the front keep their dark steel.
    lower = Band(.014, .044, .096, .148, height) * Ramp(.24, .79, along) * face
    upper = Band(.74, .91, .96, 1.03, height) * face
    roll = .69 + .31 * Ramp(.05, .45, abs(ny))
    wear = lower * roll * (.61 + .39 * scuff) + .34 * upper
    metal = Ramp(135, 220, orm[:, :, 2].astype('f'))
    openness = .52 + .48 * Ramp(80, 205, orm[:, :, 0].astype('f'))
    strength = Resize(wear, orm) * metal * openness

    tone = [132, 133, 126] + Resize(31 * scuff + 12 * (flakes - .5), base)[..., None]
    color = base.copy()
    rgb = base[:, :, :3].astype('f')
    color[:, :, :3] = np.rint(np.clip(rgb + .83 * Resize(strength, base)[..., None] * (tone - rgb), 0, 255))
    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    polished = Resize(89 - 25 * scuff, orm)
    maps[:, :, 1] = np.rint(np.clip(rough + .88 * strength * (polished - rough), 0, 255))
    return BlendImage(doc, views, baseIndex, base, color) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishSidePlate(doc, views):
    moved = RoundLowerLip(doc, views)
    images = BakePlateWear(doc, views)
    doc['asset']['extras']['version'] = 'Type38_SidePlate78'
    return {'images': sorted(set(images)), 'roundedVertices': moved, 'referencePhotos': [10, 18]}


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
    assert doc['asset']['extras']['version'] == 'Type38_CoverTimber77'
    manifest['sidePlate'] = FinishSidePlate(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
