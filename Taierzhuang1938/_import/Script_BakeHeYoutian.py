"""Rebuild He Youtian's V6 look on his existing, pinned NeckFix game mesh.

Run from the worktree with Python (NumPy, SciPy and Pillow) and its BlenderMCP:
    node scripts/Script_BlenderMcp.mjs start --task HeYoutian
    python Taierzhuang1938/_import/Script_BakeHeYoutian.py --install
"""

import argparse
from copy import deepcopy
import hashlib
import io
import json
from pathlib import Path
import struct
import subprocess

import numpy as np
from PIL import Image
from scipy import ndimage
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree

from Script_BakeCampaignAppearances import Model, PROJECT, ROOT
from Script_BakeDongguaAtlas import LUMA, Noise, Pad, RasterSurface, ReadWeave, SIZE, Smooth, StitchLine, UNUSED, Weave
from Script_PaintHeYoutianFace import OpenFace, PaintFace
from Script_BakeHeYoutianFeatureCharts import ComposeGeometry, PaintFeatureCharts


SOURCE_REVISION = "6e0ff44db7d82ef1292aae83842eff6b29437caf"
BIND_SHA256 = "6921bd9fd402470bfdccaa317b7d1a7af2d4d6c4fefac9b2f8d237fc7dcca780"
MODEL_PATH = "Taierzhuang1938/Model/Character/Model_HeYoutian.glb"
REPORT_PATH = "Taierzhuang1938/Model/Character/Data_HeYoutian.json"
AUTHORING = Path("C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/HeYoutianReference_20261201")
WEAVE_PATH = "Inputs/Texture_HeYoutianCottonTwill_Imagegen.png"
DEPTH_PATH = "Inputs/Depth_HeYoutianMouth_Imagegen.png"
FACE_PATH = "Inputs/Ref_HeYoutian_HeadBald_2K_V1.png"
MESH_SCRIPT = PROJECT / "_blender/Script_PrepareHeYoutian.py"
MAPS = ("BaseColor", "Roughness", "Normal")
# Connected surfaces in the pinned asset after gathering coincident UV-split vertices.
UNIFORM, HEAD, CAP, NECK_PATCH, CAP_BUTTON = 1, 4, 5, 6, 7
SANDALS = (2, 3, 8, 9)
CHEST_SEAMS = (
    ((-.167, 1.344), (-.165, 1.282), (-.139, 1.253), (-.099, 1.251), (-.068, 1.257), (-.056, 1.278), (-.053, 1.343)),
    ((.064, 1.350), (.071, 1.291), (.081, 1.266), (.099, 1.255), (.136, 1.255), (.158, 1.268), (.163, 1.348)),
    ((-.169, 1.374), (-.152, 1.382), (-.112, 1.384), (-.074, 1.383), (-.056, 1.376)),
    ((.064, 1.375), (.081, 1.380), (.121, 1.386), (.145, 1.383), (.161, 1.375)),
    ((-.003, 1.397), (-.007, 1.322), (-.009, 1.275), (-.012, 1.229), (-.014, 1.178),
     (-.016, 1.131), (-.019, 1.072), (-.022, .999), (-.024, .913)),
)
HEM_REPAIR = ((-.064,.864),(-.057,.881),(-.054,.899),(-.043,.916),(-.031,.922),(-.024,.917))


def GamePointData(source, folder):
    primitive = source.doc["meshes"][0]["primitives"][0]
    attrs = {key: source.read(index) for key, index in primitive["attributes"].items()}
    matrix = source.world[next(i for i, node in enumerate(source.doc["nodes"]) if "mesh" in node)]
    raw = attrs["POSITION"]
    points = raw @ matrix[:3, :3].T + matrix[:3, 3]
    normals = Unit(attrs["NORMAL"] @ np.linalg.inv(matrix[:3, :3]))
    triangles = source.read(primitive["indices"]).reshape(-1, 3)
    _, first, inverse = np.unique(np.rint(raw * 1e5).astype(np.int32), axis=0,
                                  return_index=True, return_inverse=True)
    edge = inverse[triangles][:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
    graph = coo_matrix((np.ones(len(edge), np.uint8), edge.T), shape=(len(first), len(first))).tocsr()
    count, components = connected_components(graph, directed=False)
    assert count == 11 and len(triangles) == 54365
    np.savez_compressed(folder / "Data_Surface.npz", points=points, first=first,
                        inverse=inverse, parts=components[inverse], triangles=triangles)
    return points, normals, attrs["TEXCOORD_0"], triangles, first, inverse, components[inverse], matrix


def Unit(vector):
    return vector / np.maximum(np.linalg.norm(vector, axis=-1, keepdims=True), 1e-10)


def SurfaceNormals(points, triangles, inverse, count):
    triangle = points[triangles]
    face = np.cross(triangle[:, 1] - triangle[:, 0], triangle[:, 2] - triangle[:, 0])
    joined = np.zeros((count, 3))
    np.add.at(joined, inverse[triangles].ravel(), np.repeat(face, 3, axis=0))
    return Unit(joined)[inverse]


def MatchNeckNormals(points, normals, first, parts):
    """Align the shading fields where the existing nape overlap changes surfaces."""
    patch = np.flatnonzero(parts == NECK_PATCH)
    head = np.flatnonzero((parts == HEAD) & (points[:, 1] < 1.620) & (points[:, 2] < .065))
    uniqueHead = first[np.isin(first, head)]
    uniquePatch = first[np.isin(first, patch)]
    result = normals.copy()
    for target, donor, strength in ((patch, uniqueHead, .77), (head, uniquePatch, .32)):
        distances, near = cKDTree(points[donor]).query(points[target], k=8)
        directions = normals[donor[near]]
        compatible = Smooth(.50, .82, np.einsum("ijk,ik->ij", directions, normals[target]))
        influence = compatible * (1-Smooth(.002, .010, distances))
        reference = Unit((directions * influence[..., None]).sum(1))
        blend = strength * influence.max(1, keepdims=True)
        result[target] = Unit(normals[target] + blend * (reference - normals[target]))
    return result


def OldImages(source):
    for image in source.doc["images"]:
        view = source.doc["bufferViews"][image["bufferView"]]
        position = view.get("byteOffset", 0)
        with Image.open(io.BytesIO(source.data[position:position + view["byteLength"]])) as imageFile:
            yield np.array(imageFile.convert("RGB"), np.uint8)


def Oval(x, y, cx, cy, rx, ry):
    return np.exp(-((x-cx)/rx)**2 - ((y-cy)/ry)**2)


def ClothLowFrequency(rgb, region):
    marked = np.isin(region, (UNIFORM, CAP)).astype(np.float32)
    luminance = (rgb.astype(np.float32) @ LUMA) / 255
    filteredCoverage = ndimage.gaussian_filter(marked, 2.1)
    return ndimage.gaussian_filter(luminance * marked, 2.1) / np.maximum(filteredCoverage, .06)


def SewChest(points, normals, color, roughness, relief):
    x, y, z = points.T
    front = Smooth(.034,.061,z)*Smooth(.10,.45,normals[:,2])
    work = np.flatnonzero((np.abs(x)<.185)&(y>.851)&(y<1.405)&(front>.01))
    if not len(work):
        return
    fold = np.zeros(len(work), np.float32)
    stitch = np.zeros_like(fold)
    for line in CHEST_SEAMS:
        crease, thread = StitchLine(x[work], y[work], line, pitch=.0044)
        fold = np.maximum(fold, crease)
        stitch = np.maximum(stitch, thread)
    facing = front[work]
    # Recess the crease beside the raised, worn cotton thread.
    color[work] -= (.045*fold*facing)[:,None]*np.array([1,.94,.84])
    color[work] += (.123*stitch*facing)[:,None]*np.array([1,.91,.74])
    relief[work] += (.00023*stitch-.00016*fold)*facing
    roughness[work] += .06*stitch*facing
    repair, _ = StitchLine(x[work], y[work], HEM_REPAIR, pitch=.0052)
    breaks = Smooth(.46,.85,np.cos((x[work]+.36*y[work])*1220))
    repair *= facing * breaks
    color[work] += (np.array([.255,.207,.163])-color[work])*(.37*repair)[:,None]
    relief[work] += .00023*repair


def Fabric(points, normals, original, oldRough, lowBase, part, weave):
    x, y, z = points.T
    brightness = original @ LUMA
    dyed = Smooth(.13, .30, brightness)
    # A named chest patch and the brown knee repair are visible in the original V6.
    patch = Oval(x, y, .106, 1.433, .061, .038) * Smooth(.063, .119, z) * Smooth(.55, .69, brightness)
    warmRepair = Smooth(.019, .082, original[:, 0] - original[:, 2])
    if part == CAP_BUTTON:
        return original*.94, np.clip(.68 + .18*(oldRough-.65), .62, .78), np.zeros_like(y)
    # Use the scan for low-frequency drape and the impressed seams. The
    # independent swatch supplies the visible yarn at the next frequency.
    drift = (.287 if part == CAP else .303) + .78*(lowBase-.37) + .40*(brightness-lowBase)
    dye = drift[:,None] + np.array([-.009,.001,.014])
    retained = np.clip(.18+.56*patch+.42*warmRepair+.42*(1-dyed),0,.93)
    base = dye + (original-dye)*retained[:,None]
    scale = 7150 if part == CAP else 6100
    nap = Weave(weave, points, normals, rotation=.15 if part == CAP else .02, scale=scale)
    sleeves = (part == UNIFORM) & (np.abs(x) > .235) & (y > 1.26)
    if sleeves.any():
        sleeveWeave = Weave(weave, points[sleeves], normals[sleeves], rotation=1.01, scale=6650)
        turn = Smooth(.235,.360,np.abs(x[sleeves]))
        nap[sleeves] += turn*(sleeveWeave-nap[sleeves])
    wraps = (1 - Smooth(.32, .43, y)) if part == UNIFORM else np.zeros_like(y)
    if wraps.any():
        wrapTexels = wraps > .01
        wrap = Weave(weave, points[wrapTexels], normals[wrapTexels], rotation=.60, scale=9100)
        nap[wrapTexels] += wraps[wrapTexels] * (wrap - nap[wrapTexels])
    toSoil = (Noise(points, 11, 32)*.55 + Noise(points, 38, 9)*.45)
    grit = Noise(points, 175, 5)
    if part == CAP:
        # Wear follows the front peak and crown rather than coating the cap uniformly.
        wear = .46*Smooth(.071, .128, z) + .27*Smooth(1.785, 1.824, y)
    else:
        knee = np.exp(-((y-.55)/.14)**2) * Smooth(.019, .086, z)
        cuff = np.exp(-((np.abs(x)-.584)/.032)**2) * Smooth(1.30, 1.40, y)
        hem = np.exp(-((y-.864)/.050)**2)
        wear = .29*knee + .26*cuff + .15*hem + .37*wraps
    dust = Smooth(.48, .78, toSoil)*wear*(1-patch)
    color = base + dust[:, None] * np.array([.107, .084, .058])
    color += (nap * (.76 + .12*wraps) * (1-.68*patch) * dyed)[:, None]
    color += (grit-.5)[:, None] * dust[:, None] * .066
    rough = .78 + .102*oldRough + .09*dust - .040*warmRepair + .19*nap
    relief = nap*(.00056 if part == CAP else .00131)*(.3+.7*dyed)*(1-.74*patch) + (grit-.5)*dust*.00012
    if part == UNIFORM:
        SewChest(points,normals,color,rough,relief)
    return color, np.clip(rough, .53, .96), relief


def Skin(points, normals, original, oldRough, part, portrait):
    x, y, z = points.T
    tone = original @ LUMA
    lightSkin = Smooth(.15, .49, tone)
    color = original + lightSkin[:, None] * np.array([-.027, -.014, .006])
    broad = Noise(points, 34, 231)
    grain = .59*Noise(points, 310, 96) + .41*Noise(points, 580, 29)
    pores = 1 - Smooth(.19, .43, grain)
    dry = Smooth(.48, .77, broad)
    rough = .63 + .15*(oldRough-.62) + .10*dry + .08*pores
    relief = -.000075*pores + (grain-.5)*.000051
    color += (grain - .5 - .14*pores)[:, None] * lightSkin[:, None] * np.array([.047, .040, .031])

    if part in (HEAD, NECK_PATCH):
        front = Smooth(.063, .089, z)
        # Uniform pigment/roughness across the two overlapping neckline surfaces.
        # Upper cheeks, mouth and the top of the nape keep their distinct colours.
        neck = (1 - Smooth(1.594, 1.619, y)) * (1 - Smooth(.064, .090, z))
        neck = np.ones_like(neck) if part == NECK_PATCH else neck
        nape = np.column_stack((
            .681 + .024*broad + .012*front,
            .489 + .018*broad + .009*front,
            .367 + .019*broad + .009*front
        ))
        nape += (grain-.5)[:, None] * np.array([.030, .026, .019])
        color += .88*neck[:, None] * (nape-color)
        rough += neck*(.741+.027*(broad-.5)-rough)
        cheek = (Oval(x, y, -.047, 1.680, .022, .027)+Oval(x, y, .047, 1.680, .022, .027))*front
        cheekColor = cheek * (.006 + .018*dry)
        color += cheekColor[:, None] * np.array([.78, -.14, -.10])
        color -= (cheek*Smooth(.60,.79,grain)*.026)[:, None] * np.array([1.0,.70,.53])
        oil = .64*Oval(x, y, 0, 1.669, .025, .038)*front
        oil += .40*Oval(x, y, 0, 1.737, .044, .041)*front
        rough -= .15*oil
        if part == HEAD:
            facial = (z>.065)&(y>1.594)&(y<1.739)
            c, r, h = color[facial], rough[facial], relief[facial]
            PaintFace(portrait, points[facial], normals[facial], c, r, h)
            color[facial], rough[facial], relief[facial] = c, r, h
    else:
        # The hands in the part board have dry knuckles and lighter nail plates.
        dorsal = Smooth(.19, .80, normals[:, 1])
        wear = dorsal * Smooth(.46,.76,broad) * lightSkin
        color -= (.024*wear)[:, None] * np.array([.95,.71,.36])
        rough += .08*wear
    return color, np.clip(rough, .28, .90), relief


def EncodeNormals(original, height, points, metric, region, pad):
    result = original.copy()
    occupied = region != UNUSED
    Pad(height, *pad)
    for row in range(0, SIZE, 192):
        yy, xx = np.nonzero(occupied[row:row+192])
        yy += row
        surface = original[yy, xx].astype(np.float32) / 127.5 - 1
        part = region[yy, xx]
        sampled = points[yy, xx]
        baseHeight = height[yy, xx]
        derivatives = []
        for dy, dx in ((0, 1), (-1, 0)):
            offsets = []
            for sign in (-1, 1):
                vv = np.clip(yy+sign*dy, 0, SIZE-1)
                uu = np.clip(xx+sign*dx, 0, SIZE-1)
                valid = (~occupied[vv, uu]) | ((region[vv, uu] == part) &
                    (np.linalg.norm(points[vv, uu]-sampled, axis=1) < .008))
                offsets.append(np.where(valid, height[vv, uu], baseHeight))
            derivatives.append(offsets[1]-offsets[0])
        slope = surface[:, :2] / np.maximum(surface[:, 2:3], .37)
        neck = ((part == HEAD) & (sampled[:, 2] < .068)) * (1-Smooth(1.592,1.624,sampled[:, 1]))
        neck = np.maximum(neck, part == NECK_PATCH)
        cloth = np.isin(part, (UNIFORM, CAP))
        strength = np.where(part == CAP, .71, np.where(cloth, .84, .88)) * (1-.77*neck)
        slope *= strength[:, None]
        slope -= np.clip(np.column_stack(derivatives)/(2*metric[yy, xx]), -.36, .36)
        baked = Unit(np.column_stack((slope, np.ones(len(slope)))))
        result[yy, xx] = np.rint((.5+.5*baked)*255).clip(0,255).astype(np.uint8)
    return result


def BakeMaps(source, folder, weavePath, facePath, points, normals, uv, triangles, parts, topo, sculpt):
    flipped = uv.copy()
    flipped[:, 1] = 1-flipped[:, 1]
    region, position, normal, metric = RasterSurface({
        "triangles": triangles, "uv": flipped[triangles], "points": points,
        "normals": normals, "region": parts
    })
    base, material, lowRelief = OldImages(source)
    weave = ReadWeave(weavePath)
    portrait = OpenFace(facePath)
    lowBase = ClothLowFrequency(base, region)
    height = np.zeros((SIZE, SIZE), np.float32)
    for part in range(11):
        yy, xx = np.nonzero(region == part)
        print("Material texels", part, len(yy), flush=True)
        for start in range(0, len(yy), 240000):
            rows, cols = yy[start:start+240000], xx[start:start+240000]
            p, n = position[rows, cols], Unit(normal[rows, cols])
            original = base[rows, cols].astype(np.float32)/255
            oldRough = material[rows, cols, 1].astype(np.float32)/255
            if part in (UNIFORM, CAP, CAP_BUTTON):
                color, rough, relief = Fabric(p, n, original, oldRough, lowBase[rows,cols], part, weave)
            else:
                color, rough, relief = Skin(p, n, original, oldRough, part, portrait)
                if part in SANDALS:
                    # The sandal scan shares both feet. Warm rope carries less red than skin.
                    skin = Smooth(.055, .131, original[:,0]-original[:,1]) * Smooth(.016,.049,p[:,1])
                    color = original + skin[:,None]*(color-original)
                    rough = (1-skin)*(.77+.13*oldRough) + skin*rough
                    relief *= skin
            base[rows, cols] = np.rint(color*255).clip(0,255).astype(np.uint8)
            material[rows, cols, 1] = np.rint(rough*255).clip(0,255).astype(np.uint8)
            height[rows, cols] = relief
    del normal, lowBase
    unused = region == UNUSED
    distances, nearest = ndimage.distance_transform_edt(unused, return_indices=True)
    padding = (*np.nonzero((distances > 0) & (distances <= 10)), nearest)
    del distances
    relief = EncodeNormals(lowRelief, height, position, metric, region, padding)
    images = (base, material, relief)
    for image in images:
        Pad(image, *padding)
    PaintFeatureCharts(images, portrait, topo, sculpt, triangles, parts, uv, ~unused)
    for image, name in zip(images, MAPS):
        Image.fromarray(image).save(folder / f"Texture_HeYoutian{name}.png", compress_level=4)
    return images


def MakeAsset(source, path, geometry, delta, oldNormals, matrix, images):
    doc = deepcopy(source.doc)
    views = doc["bufferViews"]
    primitive = doc["meshes"][0]["primitives"][0]
    xyz, normals, uv, joints, weights, indices = geometry
    raw = source.read(primitive["attributes"]["POSITION"])
    count = len(raw)
    inv = np.linalg.inv(matrix[:3,:3])
    raw += (delta @ inv.T).astype(np.float32)
    extra = ((xyz[count:]-matrix[:3,3]) @ inv.T).astype(np.float32)
    rawPoints = np.vstack((raw,extra))
    raw = source.read(primitive["attributes"]["NORMAL"])
    changed = np.linalg.norm(oldNormals-normals[:count],axis=1)>.000001
    raw[changed] = Unit(normals[:count][changed] @ matrix[:3,:3])
    rawNormals = np.vstack((raw, Unit(normals[count:] @ matrix[:3,:3]))).astype(np.float32)
    attributes = {"POSITION":rawPoints, "NORMAL":rawNormals, "TEXCOORD_0":uv.astype(np.float32),
                  "JOINTS_0":joints, "WEIGHTS_0":weights}
    replaced = {}
    def Replace(accessor, array):
        acc = doc["accessors"][accessor]
        acc["count"] = len(array)
        if "min" in acc:
            acc["min"] = array.min(0).reshape(-1).tolist()
            acc["max"] = array.max(0).reshape(-1).tolist()
        replaced[acc["bufferView"]] = array.tobytes()
    for name, array in attributes.items():
        Replace(primitive["attributes"][name],array)
    Replace(primitive["indices"],indices.astype(source.read(primitive["indices"]).dtype).reshape(-1,1))
    binary = bytearray()
    imageViews = {image["bufferView"] for image in doc["images"]}
    for i,view in enumerate(views):
        if i in imageViews:continue
        off = view.get("byteOffset",0)
        block = replaced.get(i,source.data[off:off+view["byteLength"]])
        binary.extend(bytes(-len(binary)%4))
        view.update(byteOffset=len(binary),byteLength=len(block))
        binary.extend(block)
    sizes = []
    for index, (image, data, quality) in enumerate(zip(doc["images"], images, (93, 91, 94))):
        stream = io.BytesIO()
        Image.fromarray(data).save(stream, format="WEBP", quality=quality, method=6, exact=True)
        view = views[image["bufferView"]]
        binary.extend(bytes(-len(binary) % 4))
        view.update(byteOffset=len(binary), byteLength=stream.tell())
        binary.extend(stream.getvalue())
        sizes.append({"index": index, "role": ("baseColor", "metallicRoughness", "normal")[index],
                      "width": SIZE, "height": SIZE, "bytes": stream.tell()})
    binary.extend(bytes(-len(binary) % 4))
    doc["asset"]["generator"] = "Taierzhuang1938 He Youtian V6 reference bake"
    doc["buffers"][0]["byteLength"] = len(binary)
    metadata = json.dumps(doc, separators=(",", ":"), ensure_ascii=False).encode()
    metadata += b" " * (-len(metadata) % 4)
    path.write_bytes(struct.pack("<5I", 0x46546C67, 2, 28+len(metadata)+len(binary), len(metadata), 0x4E4F534A)
                     + metadata + struct.pack("<2I", len(binary), 0x004E4942) + binary)
    return sizes


def Blender(stage, folder, blendFile):
    variables = dict(STAGE=stage, BAKE_DIR=str(folder), BLEND_FILE=str(blendFile))
    expression = "import runpy; runpy.run_path(" + repr(str(MESH_SCRIPT)) + ", init_globals=" + repr(variables) + ", run_name='__main__')"
    subprocess.run(["node", str(ROOT / "scripts/Script_BlenderMcp.mjs"), "exec", "--timeout", "180",
                    "--code", expression], cwd=ROOT, check=True)


def Main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--authoring", type=Path, default=AUTHORING)
    parser.add_argument("--scratch", type=Path, default=ROOT / "tmp/HeYoutianBake")
    parser.add_argument("--install", action="store_true", help="Install the runtime GLB and its report")
    parser.add_argument("--save-scene", action="store_true", help="Pack maps into the editable OneDrive scene")
    options = parser.parse_args()
    folder = options.scratch.resolve()
    authoring = options.authoring.resolve()
    folder.mkdir(parents=True, exist_ok=True)
    weave = authoring / WEAVE_PATH
    portrait = authoring / FACE_PATH
    assert weave.is_file() and portrait.is_file(), f"Reference inputs missing under {authoring}"
    blendFile = authoring / "Scene_HeYoutianReferenceV6.blend"
    donor = subprocess.check_output(["git", "show", f"{SOURCE_REVISION}:{MODEL_PATH}"], cwd=ROOT)
    source = Model(donor)
    assert source.sha256 == BIND_SHA256
    (folder / "Source_NeckFix.glb").write_bytes(donor)
    p, n, uv, tris, first, inverse, parts, matrix = GamePointData(source, folder)
    depthPath = authoring / DEPTH_PATH
    with Image.open(depthPath) as ref:
        depth = np.asarray(ref.convert("L").resize((1024,1024),Image.Resampling.LANCZOS), np.float32)/255
    depth = ndimage.gaussian_filter(depth, 3.1)
    seam = ndimage.gaussian_filter1d(435+np.argmin(depth[435:520],axis=0).astype(float),4.0)
    np.savez_compressed(folder / "Data_MouthDepthGuide.npz", depth=depth, seam=seam)
    Blender("deform", folder, blendFile)
    delta = np.load(folder / "Data_Deformation.npy")
    assert np.isfinite(delta).all() and np.linalg.norm(delta, axis=1).max() < .012
    assert np.count_nonzero(delta[parts == NECK_PATCH]) == 0
    assert np.count_nonzero(delta[(parts == HEAD) & (p[:,2] < .061)]) == 0
    posed = p + delta
    adjusted = n.copy()
    edited = np.linalg.norm(delta, axis=1) > 1e-7
    transitions = SurfaceNormals(posed, tris, inverse, len(first)) - SurfaceNormals(p, tris, inverse, len(first))
    adjusted[edited] = Unit(n[edited] + .88*transitions[edited])
    adjusted = MatchNeckNormals(p, adjusted, first, parts)
    np.save(folder / "Data_FinalNormals.npy", adjusted)
    with np.load(folder / "Data_FacialTopology.npz") as topo:
        geometry = ComposeGeometry(source, topo, posed, adjusted, uv)
        baked = BakeMaps(source, folder, weave, portrait, p, adjusted, uv, tris, parts, topo, posed)
        output = folder / "Model_HeYoutian.glb"
        images = MakeAsset(source, output, geometry, delta+topo["noseDelta"], n, matrix, baked)
        counts = topo["measures"].tolist()
        noseVertices = len(topo["nasalEdges"])
    digest = hashlib.sha256(output.read_bytes()).hexdigest()
    originalReport = subprocess.check_output(["git", "show", f"{SOURCE_REVISION}:{REPORT_PATH}"], cwd=ROOT)
    report = json.loads(originalReport)
    report.update({
        "built": "2026-12-02",
        "triangles": len(geometry[-1]),
        "vertices": len(geometry[0]),
        "script": "_import/Script_BakeHeYoutian.py",
        "images": images,
        "referencePass": {
            "design": "Original V6 turnaround and original parts (He Youtian)",
            "bindRevision": SOURCE_REVISION,
            "bindSha256": BIND_SHA256,
            "donorVertexWeightsPreserved": len(p),
            "facialTopology": {"regions": ["LeftEye","RightEye","Mouth"],
                               "removedFacesAddedFacesAddedVertices": counts,
                               "newNasalVertices": noseVertices},
            "neckPatchPositionsUnchanged": True,
            "maxSculptDisplacementMeters": round(float(np.linalg.norm(geometry[0][:len(p)]-p, axis=1).max()), 6),
            "relativeMouthDepth": {"file": depthPath.name, "provider": "OpenAI built-in imagegen",
                                   "sha256": hashlib.sha256(depthPath.read_bytes()).hexdigest()},
            "faceReference": {"file": portrait.name, "sha256": hashlib.sha256(portrait.read_bytes()).hexdigest()},
            "materialSample": {
                "file": weave.name,
                "provider": "OpenAI built-in imagegen (tier 1)",
                "sha256": hashlib.sha256(weave.read_bytes()).hexdigest(),
            },
        },
    })
    report["output"].update(bytes=output.stat().st_size, sha256=digest)
    reportData = json.dumps(report, ensure_ascii=False, indent=1)+"\n"
    (folder / "Data_HeYoutian.json").write_bytes(reportData.encode())
    if options.save_scene or options.install:
        Blender("save", folder, blendFile)
    if options.install:
        (ROOT / MODEL_PATH).write_bytes(output.read_bytes())
        (ROOT / REPORT_PATH).write_bytes(reportData.encode())
    print(output, output.stat().st_size, digest)


if __name__ == "__main__":
    Main()
