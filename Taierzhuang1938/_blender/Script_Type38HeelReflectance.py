"""Rebake the lacquer and inset steel response on the Type 38 display stock."""
import argparse
import json
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import distance_transform_edt

from Script_Type38AlbumFinish import ReadGlb, Surface, Texture
from Script_Type38PhotoFinish import HEEL
from Script_Type38ReferenceFit import HeelInset
from Script_Type38SeatFit import STOCK, ShapeQuery, Unit
from Script_Type38ServiceWear import GrainNoise
from Script_Type38SpecimenDetails import BlendImage, Raster, Resize
from Script_Type38Surface import Attribute, Ramp, ReadSample, SaveType38Assets, SurfaceAtlas
from Script_Type38TailProfile import Track
from Script_Type38WoodTone import Band


def EnlargeHeelChart(doc, views, primitive, material):
    # The v109 top strip ends here in the stock's 2048-square authored UV
    # layout. Copy its last patch to a free tile, including its filter gutter.
    start = np.array([1295, 5]) / 2048
    end = np.array([1411, 155]) / 2048
    destination = np.array([420, 520]) / 2048
    scale = 3
    attrs = primitive['attributes']
    uv = Attribute(doc, views, attrs['TEXCOORD_0'], 2)
    points = Attribute(doc, views, attrs['POSITION'], 3)
    faces = Attribute(doc, views, primitive['indices'], 3).copy()
    inside = np.all((uv >= start) & (uv <= end), axis=1)
    chosen = inside[faces].all(1) & (points[faces, 2].mean(1) > .196)
    if not chosen.any():
        raise ValueError('Missing upper heel UV patch')
    # Check the destination against all original triangles, including islands
    # whose vertices lie outside the tile but whose interiors cross it.
    occupied = np.zeros((2048, 2048), 'uint8')
    corners = np.rint(uv * 2048 - .5).astype('int32')
    for face in faces:
        cv2.fillConvexPoly(occupied, corners[face], 1)
    x0, y0 = np.rint(destination * 2048).astype(int)
    x1, y1 = np.rint((destination + scale*(end-start))*2048).astype(int)
    if occupied[y0-8:y1+8, x0-8:x1+8].any():
        raise ValueError('Heel atlas destination overlaps an existing island')

    moved = np.unique(faces[chosen])
    seam = np.intersect1d(moved, faces[~chosen])
    remap = np.arange(len(uv))
    remap[seam] = np.arange(len(seam)) + len(uv)
    faces[chosen] = remap[faces[chosen]]

    def StoreAccessor(index, values):
        accessor = doc['accessors'][index]
        views[accessor['bufferView']] = values.tobytes()
        accessor['count'] = len(values)
        if 'min' in accessor:
            accessor['min'] = values.min(axis=0).tolist()
            accessor['max'] = values.max(axis=0).tolist()

    for name, index in attrs.items():
        width = {'TEXCOORD_0': 2, 'POSITION': 3, 'NORMAL': 3, 'TANGENT': 4}[name]
        old = Attribute(doc, views, index, width)
        values = np.concatenate((old, old[seam]))
        if name == 'TEXCOORD_0':
            values[remap[moved]] = destination + scale*(old[moved]-start)
        StoreAccessor(index, values)
    StoreAccessor(primitive['indices'], faces.reshape(-1, 1))

    pbr = material['pbrMetallicRoughness']
    extensions = material['extensions']
    channels = (pbr['baseColorTexture'], material['occlusionTexture'], material['normalTexture'],
                extensions['KHR_materials_clearcoat']['clearcoatTexture'],
                extensions['KHR_materials_specular']['specularTexture'])
    images = []
    for channel in channels:
        index, old = Texture(doc, views, channel)
        h, w = old.shape[:2]
        x, y = np.floor(destination * [w, h]).astype(int)
        right, bottom = np.ceil((destination + scale*(end-start)) * [w,h]).astype(int)
        yy, xx = np.mgrid[y:bottom, x:right].astype('f')
        sx = (xx+.5-w*destination[0])/scale + w*start[0] - .5
        sy = (yy+.5-h*destination[1])/scale + h*start[1] - .5
        texels = old.copy()
        texels[y:bottom, x:right] = cv2.remap(old, sx.astype('f'), sy.astype('f'), cv2.INTER_LINEAR)
        images += BlendImage(doc, views, index, old, texels)
    return images, len(seam)


def StockFrame(doc, views, field, weight):
    rows, cols = np.nonzero(weight > .001)
    if not len(rows):
        raise ValueError('Missing top surface on stock chart')
    data, (points, normals, tangents) = Track(doc, views, STOCK)
    origins = field[rows, cols, :3].copy()
    origins[:, 1] += .03
    scene, mesh = ShapeQuery(points, data[3])
    hit = scene.run(origins, np.broadcast_to([0, -1, 0], origins.shape).astype('f'), output=1)
    faces = data[3][np.maximum(0, hit['primID'])]
    bary = np.column_stack((1 - hit['u'] - hit['v'], hit['u'], hit['v']))
    uv = Attribute(doc, views, data[0]['TEXCOORD_0'], 2)[data[2]]
    projected = (uv[faces] * bary[..., None]).sum(1)
    height, width = weight.shape
    lookup = np.column_stack(((cols + .5) / width, (rows + .5) / height))
    good = (hit['geomID'] >= 0) & (np.linalg.norm(projected - lookup, axis=1) < 2 / width)
    rows, cols, faces, bary = rows[good], cols[good], faces[good], bary[good]
    n = Unit((normals[faces] * bary[..., None]).sum(1))
    tangent = (tangents[faces] * bary[..., None]).sum(1)
    t = Unit(tangent[:, :3] - n * np.sum(n * tangent[:, :3], axis=1, keepdims=True))
    b = np.cross(n, t) * np.sign(tangent[:, 3:4])
    return rows, cols, n, t, b


def PaintHeadNormal(doc, views, field, across, along, weight, normalMap):
    rows, cols, n, t, b = StockFrame(doc, views, field, weight)
    def Relief(x, y):
        radius = np.hypot(x, y)
        slot = (1 - Ramp(.046, .13, abs(.87*x + .50*y))) * (1 - Ramp(.79, .98, radius))
        return .23 * np.maximum(0, 1-radius**2) - .062 * slot

    x, y = across[rows, cols], along[rows, cols]
    step = .025
    gradient = np.column_stack(((Relief(x+step, y)-Relief(x-step, y))/(2*step), np.zeros_like(x),
                                (Relief(x, y+step)-Relief(x, y-step))/(2*step)))
    target = Unit(n - gradient + n * np.sum(n*gradient, axis=1, keepdims=True))
    local = np.column_stack([np.sum(target * axis, axis=1) for axis in (t, b, n)])
    prior = normalMap[rows, cols, :3].astype('f') / 127.5 - 1
    strength = weight[rows, cols, None]
    normalMap[rows, cols, :3] = np.rint(127.5 * (1 + Unit(prior + strength * (local - prior))))
    return len(rows)


def ToneHeelEdge(doc, views):
    primitive, material, span = Surface(doc, HEEL)
    baseIndex, base = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    field, covered = Raster(doc, views, primitive, orm.shape[1::-1], span)
    points = Track(doc, views, HEEL)[1][0]
    height = (field[:, :, 1] - points[:, 1].min()) / np.ptp(points[:, 1])
    roll = Ramp(.86, .975, height) * Ramp(.10, .65, field[:, :, 4] + .28*abs(field[:, :, 5]))
    worn = Resize(covered * roll, orm) * Ramp(144, 220, orm[:, :, 2].astype('f'))
    pigment = base.copy()
    rgb = base[:, :, :3].astype('f')
    pigment[:, :, :3] = np.rint(rgb * (1 - .36*Resize(worn, base)[..., None]))
    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    maps[:, :, 1] = np.rint(rough + .72*worn*np.maximum(0, 136-rough))
    return BlendImage(doc, views, baseIndex, base, pigment) + BlendImage(doc, views, ormIndex, orm, maps)


def FinishHeelReflectance(doc, views, cache):
    primitive, material, span = Surface(doc, STOCK)
    if span is not None:
        raise ValueError('Expected the stock to have its own render mesh')
    images, seamVertices = EnlargeHeelChart(doc, views, primitive, material)
    colorIndex, color = Texture(doc, views, material['pbrMetallicRoughness']['baseColorTexture'])
    ormIndex, orm = Texture(doc, views, material['occlusionTexture'])
    normalIndex, normal = Texture(doc, views, material['normalTexture'])
    coatIndex, coat = Texture(doc, views, material['extensions']['KHR_materials_clearcoat']['clearcoatTexture'])
    specIndex, spec = Texture(doc, views, material['extensions']['KHR_materials_specular']['specularTexture'])
    if any(image.shape[:2] != color.shape[:2] for image in (orm, normal, coat)):
        raise ValueError('Stock maps must use the common authored chart')

    # Work at the native atlas resolution so the thin contact rim and slot
    # are sampled once in all PBR channels.
    field, covered, _ = SurfaceAtlas(doc, views, primitive, color.shape[:2][::-1], padding=4, indexSpan=span)
    side, _, length, _, ny, _, _ = np.moveaxis(field, -1, 0)
    top = covered * Ramp(.37, .82, ny) * Band(.045, .098, .247, .254, length)
    alloy = orm[:, :, 2].astype('f')
    local = top * Ramp(.190, .208, length)
    across, along = HeelInset(side, length, True)
    across, along = across/.0035, along/.0035
    # Redraw the paint boundary in the new chart: a rounded tip and two
    # curved returns into the existing rim. This also removes the stepped
    # outline left by the old low-resolution metallic map.
    flare = .75 * Ramp(2.85, 4.35, along)**2
    outline = np.hypot((across-.09)/(1.53+flare), np.maximum(0, -along-1.01)/1.66)
    metal = 1 - Ramp(.988, 1.018, outline)
    plate = local * metal
    contact = local * np.exp(-((outline-1.005)/.039)**2)
    heelEdge = Ramp(1.65, 4.15, along)
    roll = .27 * heelEdge
    # Normalize the circular head separately from its surrounding field.
    across, along = across/1.14, along/1.14
    radius = np.hypot(across, along)
    cap = 1 - Ramp(.97, 1.04, radius)
    ring = np.exp(-((radius-1.025)/.061)**2)
    slot = (1-Ramp(.048, .135, abs(.87*across + .50*along))) * (1-Ramp(.82, .995, radius))
    rgb = color[:, :, :3].astype('f')
    value = rgb @ np.array([.213, .715, .072], dtype='f')
    grain = np.clip(value-cv2.GaussianBlur(value, (0, 0), 2.3), -16, 16)
    flecks = np.zeros_like(value)
    active = plate > 0
    flecks[active] = (GrainNoise(26*across[active], 29*along[active], 4357) - .5)
    # Dark oxidized steel still returns a strong reflection under the close
    # flash. Separate metal reflectance from the painted contact shadows.
    steel = np.array([84, 87, 85], dtype='f') + (.50*grain + 9*flecks)[..., None]
    steel *= (1 - .28*heelEdge)[..., None]
    head = np.array([125, 127, 121], dtype='f') + (.37*grain + 11*flecks)[..., None]
    finish = steel + cap[..., None] * (head - steel)
    finish *= (1 - .53*slot - .34*ring)[..., None]
    stain = color.copy()

    maps = orm.copy()
    rough = orm[:, :, 1].astype('f')
    handled = 1 - Ramp(.34, .89, abs(across) + .16 * flecks)
    satin = 156 - 67*handled + .30*grain + 12*flecks + 13*heelEdge
    satin += cap*(93 - satin) + 39*slot + 21*ring
    shoulder = covered * Band(.151, .199, .246, .254, length) * Ramp(.14, .66, ny)
    wood = np.maximum(top, shoulder) * (1-metal*Ramp(.190, .208, length)) * Ramp(115, 222, orm[:, :, 0].astype('f'))
    grainTint = np.clip(grain, -8, 8)
    # Reproject fine scanned pores on the larger lacquer patch. Sample in
    # object space so the pattern continues across the new UV seam.
    pores = ReadSample(cache, 'pores').astype('f')
    pores -= cv2.GaussianBlur(pores, (0, 0), 4)
    woodPixels = wood > 0
    u = np.mod(.17 + 2.8*side[woodPixels] + .48*field[:, :, 1][woodPixels], 1)
    v = np.mod(.41 + .96*length[woodPixels], 1)
    ph, pw = pores.shape[:2]
    poreDetail = np.zeros_like(wood)
    poreDetail[woodPixels] = np.clip(pores[(v*(ph-1)).astype(int), (u*(pw-1)).astype(int)], -26, 26)
    fibre = ReadSample(cache, 'grain').astype('f')
    fibre -= cv2.GaussianBlur(fibre, (0, 0), 12)
    fh, fw = fibre.shape[:2]
    poreDetail[woodPixels] += .70*np.clip(fibre[(v*(fh-1)).astype(int), (u*(fw-1)).astype(int)], -27, 27)
    stain[:, :, :3] = np.rint(np.clip(rgb + plate[..., None]*(finish-rgb)
                                      + wood[..., None]*([4, 5, 8] + .25*grainTint[..., None]
                                                        + poreDetail[..., None]*[.92,.59,.28]), 0, 255))
    maps[:, :, 1] = np.rint(np.clip(rough + plate*(satin-rough) - .42*wood*np.maximum(0, rough-63), 0, 255))
    maps[:, :, 2] = np.rint(alloy + local*((239+11*cap)*metal - alloy))
    ao = orm[:, :, 0].astype('f')
    maps[:, :, 0] = np.rint(ao + plate*cap*(244 - 93*slot - 74*ring - ao))

    film = coat.copy()
    gloss = coat[:, :, 1].astype('f')
    glossTarget = 72 - 23*Ramp(.16, .52, abs(field[:, :, 3]))
    film[:, :, 1] = np.rint(np.clip(gloss + wood*(.70*(glossTarget-gloss) - .43*poreDetail), 0, 255))
    # Trade some of the broad amber substrate reflection for the neutral
    # flash glint on the clear finish. The diffuse stain still carries hue.
    film[:, :, 0] = np.rint(coat[:, :, 0] + .64*wood*np.maximum(0, 188-coat[:, :, 0].astype('f')))
    specular = spec.copy()
    strength = spec[:, :, 3].astype('f')
    specular[:, :, 3] = np.rint(strength * (1 - .46*Resize(wood, spec)))
    relief = normal.copy()
    # Restore wood wherever the refined silhouette uncovers the old paint.
    erased = local*(1-metal)*Ramp(15, 159, alloy)
    lost = erased > .005
    if lost.any():
        nearest = distance_transform_edt(~(covered & (alloy < 10)), return_distances=False, return_indices=True)
        iy, ix = nearest[:, lost]
        for target, source in ((stain, color), (maps, orm), (relief, normal), (film, coat)):
            current = target[lost].astype('f')
            target[lost] = np.rint(current + erased[lost, None]*(source[iy, ix] - current))
    stain[:, :, :3] = np.rint(stain[:, :, :3] * (1 - .22*contact[..., None]))
    maps[:, :, 0] = np.rint(maps[:, :, 0] * (1 - .27*contact))
    film[:, :, 0] = np.rint(film[:, :, 0] * (1 - plate))
    # Suppress the sharp repeated fibre glints within the worn top varnish.
    rows, cols, n, t, b = StockFrame(doc, views, field, wood)
    amount = wood[rows, cols, None]
    rolled = n.copy()
    rolled[:, 0] *= 1.42
    change = Unit(rolled) - n
    detail = relief[rows, cols, :3].astype('f')/127.5 - 1
    detail[:, :2] *= 1 - .64*amount
    detail += amount * np.column_stack([np.sum(change*axis, axis=1) for axis in (t,b,n)])
    relief[rows, cols, :3] = np.rint(127.5*(1 + Unit(detail)))
    rows, cols, n, t, b = StockFrame(doc, views, field, plate)
    tilted = n.copy()
    tilted[:, 2] += roll[rows, cols]
    tilted = Unit(tilted)
    brushed = np.column_stack([np.sum(tilted*axis, axis=1) for axis in (t,b,n)])
    brushed[:, 0] += .035*flecks[rows, cols]
    prior = relief[rows, cols, :3].astype('f')/127.5 - 1
    relief[rows, cols, :3] = np.rint(127.5*(1 + Unit(prior + plate[rows, cols, None]*(brushed-prior))))
    samples = PaintHeadNormal(doc, views, field, across, along, plate*(1-Ramp(1.02, 1.13, radius)), relief)
    for index, previous, revised in ((colorIndex, color, stain), (ormIndex, orm, maps),
                                     (normalIndex, normal, relief), (coatIndex, coat, film),
                                     (specIndex, spec, specular)):
        images += BlendImage(doc, views, index, previous, revised)
    images += ToneHeelEdge(doc, views)
    doc['asset']['extras']['version'] = 'Type38_HeelReflectance110'
    return {'images': sorted(set(images)), 'headNormalTexels': samples, 'uvSeamVertices': seamVertices,
            'referencePhotos': [49, 50]}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', required=True, type=Path)
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--cache', type=Path, default=Path(__file__).resolve().parents[2] / 'tmp/Type38SurfaceSources')
    args = parser.parse_args()
    if args.input.resolve() == args.output.resolve():
        parser.error('Use a separate output directory')
    doc, views, digest = ReadGlb((args.input / 'Model_Type38_511.glb').read_bytes())
    manifest = json.loads((args.input / 'Data_Type38_511.json').read_bytes())
    lod = json.loads((args.input / 'Data_Type38NpcLod.json').read_bytes())
    assert digest == manifest['runtimeSha256'] == lod['sourceSha256']
    assert doc['asset']['extras']['version'] == 'Type38_StockAndBands109'
    manifest['heelReflectance'] = FinishHeelReflectance(doc, views, args.cache)
    SaveType38Assets(args.output, doc, views, manifest, lod, author=manifest['renderMeshes'] == manifest['parts'])
