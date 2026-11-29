"""Fit the visible steel inset on the game prop's heel to the top-view photos."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt

from Script_Type38AlbumFinish import Surface, Texture
from Script_Type38ExteriorFinish import ReadGlb
from Script_Type38SeatFit import STOCK, ShapeQuery
from Script_Type38SpecimenDetails import BlendImage
from Script_Type38Surface import Attribute, Ramp, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def HeelUvDisplacement(doc, views, primitive, span, size):
    field, _, valid = SurfaceAtlas(doc, views, primitive, size, padding=0, indexSpan=span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    lateral = side + .00038
    radius = np.hypot(lateral, .90 * (length - .22645))
    # Keep the circular screw detail in its old place while drawing the
    # surrounding material boundary closer to it. Return to the heel seam
    # and the lacquer outside the inset without a jump in the map.
    shift = .272 * lateral * Ramp(.0057, .0091, radius)
    shift *= (1 - Ramp(.0106, .0175, abs(lateral))) * Band(.198, .212, .246, .253, length)
    shift *= Ramp(.51, .89, ny)
    active = valid & (abs(shift) > 1e-7)

    entry, (wood, _, _) = Track(doc, views, STOCK)
    coords = Attribute(doc, views, primitive['attributes']['TEXCOORD_0'], 2)[entry[2]]
    scene, stockMesh = ShapeQuery(wood, entry[3])
    rows, cols = np.where(active)
    origins = np.column_stack((side[active], np.full(len(rows), .16), length[active])).astype('f')
    rays = np.tile(np.array([0, -1, 0], dtype='f'), (len(origins), 1))

    def TopUv(start):
        hit = scene.run(start, rays, dists=np.full(len(start), .45, dtype='f'), output=1)
        face = entry[3][np.maximum(0, hit['primID'])]
        weights = np.column_stack((1 - hit['u'] - hit['v'], hit['u'], hit['v']))
        return hit['geomID'] >= 0, (coords[face] * weights[..., None]).sum(axis=1)

    validOrigin, original = TopUv(origins)
    moved = origins.copy()
    moved[:, 0] += shift[active]
    validMoved, target = TopUv(moved)
    gridUv = np.column_stack(((cols + .5) / size[0], (rows + .5) / size[1]))
    registered = validOrigin & (np.linalg.norm(original - gridUv, axis=1) < .0012)
    local = validMoved & (np.linalg.norm(target - original, axis=1) < .018)

    # Ease the displacement before recasting at chart boundaries. Mixing UV
    # offsets across different atlas islands can pull unrelated dark pixels.
    seams = np.zeros_like(valid)
    breaks = ~(registered & local)
    seams[rows[breaks], cols[breaks]] = True
    fade = Ramp(1.0, 6.0, distance_transform_edt(~seams)[active])
    moved[:, 0] = origins[:, 0] + fade * shift[active]
    validMoved, target = TopUv(moved)
    matched = registered & local & validMoved & (np.linalg.norm(target - original, axis=1) < .018)
    assert matched.sum() > .70 * active.sum()
    displacement = np.zeros((size[1], size[0], 2), dtype='f')
    displacement[rows[matched], cols[matched]] = target[matched] - original[matched]
    return displacement, int(matched.sum())


def FinishHeelInsetProfile(doc, views):
    primitive, material, span = Surface(doc, STOCK)
    color = material['pbrMetallicRoughness']['baseColorTexture']
    _, base = Texture(doc, views, color)
    displacement, pixels = HeelUvDisplacement(doc, views, primitive, span, base.shape[:2][::-1])
    channels = (color, material['normalTexture'], material['occlusionTexture'],
                material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    images = []
    for info in channels:
        index, existing = Texture(doc, views, info)
        height, width = existing.shape[:2]
        assert existing.shape[:2] == displacement.shape[:2]
        x, y = np.meshgrid(np.arange(width, dtype='f'), np.arange(height, dtype='f'))
        shifted = cv2.remap(existing, x + width * displacement[:, :, 0], y + height * displacement[:, :, 1],
                            cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)
        images += BlendImage(doc, views, index, existing, shifted)
    doc['asset']['extras']['version'] = 'Type38_HeelInsetProfile81'
    return {'images': sorted(set(images)), 'registeredSamples': pixels, 'referencePhotos': [49, 50]}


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
    assert doc['asset']['extras']['version'] == 'Type38_ForewoodProfile80'
    manifest['heelInsetProfile'] = FinishHeelInsetProfile(doc, views)
    SaveType38Assets(args.output, doc, views, manifest, lod,
                     author=manifest['renderMeshes'] == manifest['parts'])
