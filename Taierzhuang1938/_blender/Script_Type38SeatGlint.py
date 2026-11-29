"""Match the compact reflection on the visible rear seat of the game prop."""
import argparse
import json
from pathlib import Path

import numpy as np

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38StockUnderside import SWIVEL, SeatOutline
from Script_Type38Surface import Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track


def FinishSeatGlint(doc, views):
    primitive, material, span = Surface(doc, SWIVEL)
    source, (points, _, _) = Track(doc, views, SWIVEL)
    seat, _, localSpan = SeatOutline(points, source[3])
    start = span[0] if span else 0
    index, orm = Texture(doc, views, material['occlusionTexture'])
    size = orm.shape[:2][::-1]
    field, covered = Raster(doc, views, primitive, size, (start + localSpan[0], localSpan[1]))
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    outline = points[seat][:, [0, 2]]
    center = .5 * (outline.min(axis=0) + outline.max(axis=0))
    scale = np.ptp(outline[:, 1])
    x = (side - center[0]) / scale
    z = (length - center[1]) / scale
    polish = np.exp(-((z - .038) / .051)**2 - ((x - .006) / .063)**2)
    exposed = covered * Ramp(.23, .78, -ny)
    exposure = Ramp(102, 185, orm[:, :, 0].astype('f'))
    steel = Ramp(155, 222, orm[:, :, 2].astype('f'))
    visible = Resize(exposed, orm) * exposure * steel
    body = visible * Resize(Ramp(-.245, -.145, z) * (1 - Ramp(.285, .418, z)), orm)
    strength = visible * Resize(polish, orm)
    inset = visible * Resize(1 - Ramp(.057, .105, np.hypot(x, z + .324)), orm)
    grain = GrainNoise(1153 * side, 1031 * length, 1529)
    variation = Resize(11 * (grain - .5), orm)
    roughness = orm[:, :, 1].astype('f')

    # The seat and hanging ring share an atlas. Preserve the ring chart and
    # keep the polished patch in roughness so its response follows the light.
    ringFaces = np.flatnonzero((~seat[source[3]]).all(axis=1))
    assert len(ringFaces) == ringFaces[-1] - ringFaces[0] + 1
    ringSpan = (start + 3 * ringFaces[0], 3 * len(ringFaces))
    _, ring, _ = SurfaceAtlas(doc, views, primitive, size, padding=3, indexSpan=ringSpan)
    body[ring] = 0
    strength[ring] = 0
    inset[ring] = 0
    satin = roughness + .88 * body * np.maximum(0, 193 + variation - roughness)
    satin += .73 * inset * np.maximum(0, 156 + variation - satin)
    revised = orm.copy()
    revised[:, :, 1] = np.rint(satin - .94 * strength * np.maximum(0, satin - 88 - variation))
    images = BlendImage(doc, views, index, orm, revised)
    doc['asset']['extras']['version'] = 'Type38_SeatGlint69'
    return {'images': images, 'referencePhotos': [58]}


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
    assert doc['asset']['extras']['version'] == 'Type38_SeatFinish68'
    manifest['seatGlint'] = FinishSeatGlint(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
