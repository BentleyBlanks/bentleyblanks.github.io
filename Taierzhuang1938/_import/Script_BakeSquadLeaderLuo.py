"""Bake Luo's registered weathering and package the fitted mesh on the existing GLB rig."""

import argparse
import copy
from hashlib import sha256
import io
import json
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

from Script_BakeCampaignAppearances import Model, Writer
from Script_BakeDongguaAtlas import Noise, RasterSurface, SIZE, Smooth, UNUSED


CLOTH, FACE, CAP, LEFT_HAND, RIGHT_HAND, LEFT_FOOT, RIGHT_FOOT = range(7)
LUMA = np.array([.2126, .7152, .0722], dtype="f4")


def Mix(a, b, amount):
    return a + (b - a) * np.asarray(amount)[..., None]


def Oval(x, z, cx, cz, rx, rz):
    return np.exp(-((x - cx) / rx) ** 2 - ((z - cz) / rz) ** 2)


def DonorMaps(source):
    prim = source.doc["meshes"][0]["primitives"][0]
    mat = source.doc["materials"][prim["material"]]
    pbr = mat["pbrMetallicRoughness"]
    for tex in (pbr["baseColorTexture"], pbr["metallicRoughnessTexture"], mat["normalTexture"]):
        texture = source.doc["textures"][tex["index"]]
        imageIndex = texture.get("source")
        if imageIndex is None:
            imageIndex = texture["extensions"]["EXT_texture_webp"]["source"]
        image = source.doc["images"][imageIndex]
        view = source.doc["bufferViews"][image["bufferView"]]
        offset = view.get("byteOffset", 0)
        with Image.open(io.BytesIO(source.data[offset:offset + view["byteLength"]])) as decoded:
            if decoded.size != (SIZE, SIZE):
                raise ValueError("Luo's source atlas must match the bake resolution")
            yield np.asarray(decoded.convert("RGB"), dtype=np.uint8)


def AtlasInputs(donor, clean, rectangles):
    for battleworn, original in zip(DonorMaps(donor), DonorMaps(clean)):
        atlas = Image.new("RGB", (SIZE, SIZE))
        for part, raw in (("body", battleworn), ("left", original), ("right", original)):
            x, y, width, height = rectangles[part]
            chart = Image.fromarray(raw).resize((width, height), Image.Resampling.LANCZOS)
            atlas.paste(chart, (x, y))
        yield np.asarray(atlas, dtype=np.uint8)


def CuffWeather(points, seam):
    wrist, axis, y, z = [np.asarray(seam[name]) for name in ("wrist", "axis", "radialY", "radialZ")]
    offset = points - wrist
    angle = np.arctan2(offset @ z, offset @ y)
    rim = np.interp(angle, seam["angles"], seam["rim"], period=2 * np.pi)
    depth = rim - offset @ axis
    edge = np.exp(-((depth - .005) / .0042) ** 2)
    seamLine = np.exp(-((depth - .0145) / .0024) ** 2)
    stitch = seamLine * Smooth(-.16, .78, np.cos(69 * angle + .27 * np.sin(8 * angle)))
    shadow = np.exp(-((depth - .024) / .0038) ** 2)
    blend = Smooth(-.029, -.010, depth) * (1 - Smooth(.037, .055, depth))
    return edge * blend, stitch * blend, shadow * blend


def Yarn(points, normals):
    weights = np.abs(normals) ** 5
    weights /= np.maximum(weights.sum(axis=1, keepdims=True), 1e-5)
    detail = np.zeros(len(points), dtype="f4")
    phase = Noise(points, 112, 36)
    for axis, (a, b) in enumerate(((1, 2), (0, 2), (0, 1))):
        u = 2 * np.pi * (975 * points[:, a] + phase * .31)
        v = 2 * np.pi * (1040 * points[:, b] - phase * .24)
        over = np.cos(u * .50 - v * .50)
        warp = np.cos(u) * (.56 + .44 * over)
        weft = np.cos(v) * (.56 - .44 * over)
        detail += weights[:, axis] * (.57 * warp + .43 * weft)
    return detail


def Fabric(color, roughness, points, normals, region, sleeves):
    x, y, z = points.T
    grit = Noise(points, 66, 39)
    ash = Noise(points, 15, 41)
    grey = color @ LUMA
    charcoal = np.column_stack((grey * 1.014, grey * 1.021, grey * 1.032))
    dyed = Mix(color, charcoal, .49)
    fabric = Yarn(points, normals)
    front = 1 - Smooth(-.122, -.047, y)
    # Keep the V4 pocket, seam and tear shapes. Weather the raised areas and
    # the seams where the front draft and jacket part actually show dust.
    shoulder = Oval(abs(x), z, .181, 1.438, .124, .050)
    sleeve = Smooth(.23, .49, abs(x)) * Smooth(1.28, 1.41, z)
    knee = Oval(abs(x), z, .163, .533, .104, .142)
    hems = Oval(x, z, .01, .872, .235, .037)
    dry = (.18 * shoulder + .08 * sleeve + .16 * knee + .09 * hems) * front
    dry *= Smooth(.27, .74, ash) * (.60 + .40 * grit)
    dustyColor = np.array([.504, .469, .419])
    dyed = Mix(dyed, dustyColor, dry)
    dyed += (fabric * (.014 + .012 * grit))[:, None]
    rough = .57 * roughness + .43 * (.76 + .088 * grit + .055 * dry)
    height = fabric * .000071 * (.61 + .39 * grit)

    for side, sign in (("Left", 1), ("Right", -1)):
        mask = (region == CLOTH) & (sign * x > .565) & (z > 1.265)
        edge, stitches, shadow = CuffWeather(points[mask], sleeves[side])
        dyed[mask] += (edge * .035 + stitches * .097 - shadow * .040)[:, None]
        rough[mask] += edge * .037 + stitches * .044
        height[mask] += stitches * .00020 - shadow * .000095
    return dyed, rough, height


def Skin(color, roughness, points, normals, region):
    x, y, z = points.T
    pores = Noise(points, 1920, 17)
    granular = Noise(points, 385, 51)
    broken = Noise(points, 87, 14)
    grey = color @ LUMA
    dustySkin = np.column_stack((grey * 1.15, grey * .993, grey * .862))
    tone = Mix(color, dustySkin, .43)
    rough = .50 * roughness + .50 * (.57 + .16 * granular)
    height = (.45 - pores) * .000055 + (granular - .5) * .000040
    skin = region == FACE
    hand = (region == LEFT_HAND) | (region == RIGHT_HAND)
    faceFront = (1 - Smooth(-.056, -.027, y)) * (1 - Smooth(-.2, .3, normals[:, 1]))
    # Ash on the upper cheekbones, forehead and knuckles. Leave the existing
    # cuts visible and spare the bare lip, lid and nail edges.
    faceDust = (
        .31 * Oval(x, z, -.057, 1.637, .037, .022)
        + .22 * Oval(x, z, .058, 1.634, .035, .023)
        + .32 * Oval(x, z, .038, 1.688, .042, .039)
        + .19 * Oval(x, z, -.046, 1.687, .040, .036)
        + .17 * Oval(x, z, .005, 1.555, .084, .038)
    ) * skin * faceFront
    dorsal = Smooth(-.08, .61, normals[:, 2])
    knuckles = Oval(abs(x), y, .779, .040, .050, .065)
    wrist = Oval(abs(x), y, .703, .048, .047, .078)
    handDust = hand * dorsal * (.57 * knuckles + .30 * wrist)
    residue = (faceDust + handDust * (.82 + .34 * (region == LEFT_HAND))) * Smooth(.16, .69, broken) * (.64 + .36 * granular)
    tone = Mix(tone, np.array([.333, .318, .288]), residue)
    tone += ((pores - .54) * .015 + (granular - .50) * (.021 + .049 * hand))[:, None]
    rough += residue * .20

    # Register the iris and the lower lid in bind space. The dyed donor's
    # nearly white arc reads as a glare strip under the engine key light.
    for cx, offset in ((-.0302, -.0005), (.0318, .0003)):
        shape = (x - cx) / .020
        lower = 1.6518 + .0041 * shape ** 2
        upper = 1.6610 - .0044 * shape ** 2
        side = 1 - Smooth(.85, 1.02, abs(shape))
        opening = Smooth(-.0016, .00045, z - lower) * Smooth(-.0012, .00040, upper - z) * side * faceFront * skin
        irisRadius = np.hypot((x - cx - offset) / .0060, (z - 1.6563) / .00585)
        iris = 1 - Smooth(.80, 1.10, irisRadius)
        pupil = 1 - Smooth(.33, .49, irisRadius)
        darkRing = np.exp(-((irisRadius - .88) / .15) ** 2)
        sclera = np.array([.477, .429, .387]) * (1 - .16 * abs(shape.clip(-1, 1)))[:, None]
        inner = Mix(sclera, np.array([.126, .075, .047]), iris)
        inner = Mix(inner, np.array([.042, .028, .021]), pupil)
        inner -= (darkRing * .052)[:, None]
        highlight = Oval(x, z, cx - .0013, 1.6589, .00083, .00074)
        inner += (highlight * .17)[:, None]
        tone = Mix(tone, inner, opening * .96)
        rough = rough * (1 - opening * .84) + opening * .84 * (.74 + iris * .055)
        lid = np.exp(-((z - lower) / .0016) ** 2) * side * faceFront * skin
        height += lid * .00010
    return tone, rough, height


def BakeMaps(geometry, donor, clean, tuning, folder):
    regions, points, normals, metric = RasterSurface(geometry)
    base, rm, oldNormal = AtlasInputs(donor, clean, tuning["atlas"])
    sleeves = tuning["wrists"]
    color = base.copy()
    roughness = rm.copy()
    relief = np.zeros((SIZE, SIZE), dtype="f4")
    for yStart in range(0, SIZE, 128):
        rows = slice(yStart, yStart + 128)
        chart = regions[rows]
        for fabric in (True, False):
            cloth = (chart == CLOTH) | (chart == CAP)
            mask = (chart != UNUSED) & (cloth == fabric)
            p, n = points[rows][mask], normals[rows][mask]
            n = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-6)
            shaders = Fabric if fabric else Skin
            args = [base[rows][mask] / np.float32(255), rm[rows, :, 1][mask] / np.float32(255), p, n, chart[mask]]
            tint, surface, height = shaders(*args, sleeves) if fabric else shaders(*args)
            color[rows][mask] = np.rint(np.clip(tint, 0, 1) * 255).astype("u1")
            roughness[rows, :, 1][mask] = np.rint(np.clip(surface, .28, .96) * 255).astype("u1")
            relief[rows][mask] = height
    del points, normals

    empty = regions == UNUSED
    distance, nearest = ndimage.distance_transform_edt(empty, return_indices=True)
    edge = empty & (distance <= 8)
    del distance
    r, c = nearest[:, edge]
    del nearest
    relief[edge], metric[edge] = relief[r, c], metric[r, c]
    color[edge], roughness[edge] = color[r, c], roughness[r, c]
    dh, dw = np.gradient(relief)
    normal = oldNormal.copy()
    for yStart in range(0, SIZE, 256):
        rows = slice(yStart, yStart + 256)
        on = (regions[rows] != UNUSED) | edge[rows]
        normalRows = oldNormal[rows][on].astype("f4") / 127.5 - 1
        scale = np.maximum(metric[rows][on], .00015)
        normalRows[:, 0] -= np.clip(dw[rows][on] / scale[:, 0], -.29, .29)
        normalRows[:, 1] += np.clip(dh[rows][on] / scale[:, 1], -.29, .29)
        normalRows[:, 2] = np.maximum(normalRows[:, 2], .1)
        normalRows /= np.linalg.norm(normalRows, axis=1, keepdims=True)
        normal[rows][on] = np.rint((normalRows + 1) * 127.5).astype("u1")

    files = []
    for channel, image in (("BaseColor", color), ("Roughness", roughness), ("Normal", normal)):
        file = folder / ("Texture_Luo" + channel + ".png")
        Image.fromarray(image).save(file, compress_level=4)
        files.append(file)
    return files


def Package(template, geometry, images, folder):
    writer = Writer(template)
    doc = writer.doc
    skin = doc["skins"][0]
    oldSkin = template.doc["skins"][0]
    skin["inverseBindMatrices"] = writer.copy_accessor(template, oldSkin["inverseBindMatrices"])
    mesh = next(i for i, node in enumerate(doc["nodes"]) if "mesh" in node)
    inv = np.linalg.inv(template.world[mesh])
    # Blender is Z-up with the face towards -Y. glTF bind world is Y-up, facing +Z.
    pos = geometry["points"][:, [0, 2, 1]] * (1, 1, -1)
    nrm = geometry["normals"][:, [0, 2, 1]] * (1, 1, -1)
    pos = pos @ inv[:3, :3].T + inv[:3, 3]
    nrm = nrm @ template.world[mesh][:3, :3]
    lengths = np.linalg.norm(nrm, axis=1)
    nrm[lengths < 1e-8] = (0, 0, 1)
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    names = list(geometry["names"])
    jointOrder = np.array([template.joints().index(name) for name in names], dtype="u1")
    tri = geometry["triangles"]
    uv = geometry["uv"].reshape(-1, 2).copy()
    uv[:, 1] = 1 - uv[:, 1]
    # Attribute sharing includes UV seams and leaves their skin weights identical.
    corners = np.column_stack((tri.ravel(), uv))
    corners, index = np.unique(corners, axis=0, return_inverse=True)
    picked = corners[:, 0].astype("i4")
    attrs = {
        "POSITION": writer.add(pos[picked], "VEC3", bounds=True),
        "NORMAL": writer.add(nrm[picked], "VEC3"),
        "TEXCOORD_0": writer.add(corners[:, 1:], "VEC2"),
        "JOINTS_0": writer.add(jointOrder[geometry["joints"][picked]], "VEC4", 5123),
        "WEIGHTS_0": writer.add(geometry["weights"][picked], "VEC4"),
    }
    for key in ("meshes", "materials", "textures", "samplers", "extensionsUsed", "extensionsRequired"):
        if key in template.doc:
            doc[key] = copy.deepcopy(template.doc[key])
    doc["asset"]["generator"] = "Tengxian Squad Leader Luo appearance bake"
    prim = doc["meshes"][0]["primitives"][0]
    prim["attributes"] = attrs
    prim["indices"] = writer.add(index, "SCALAR", 5123 if len(picked) <= 65535 else 5125, bounds=True)
    doc["images"] = []
    imageReport = []
    for file, role, quality in zip(images, ("baseColor", "metallicRoughness", "normal"), (96, 93, 97)):
        with Image.open(file) as image:
            output = io.BytesIO()
            image.save(output, format="WEBP", quality=quality, method=5)
        data = output.getvalue()
        writer.data.extend(bytes(-len(writer.data) % 4))
        view = len(doc["bufferViews"])
        doc["bufferViews"].append({"buffer": 0, "byteOffset": len(writer.data), "byteLength": len(data)})
        writer.data.extend(data)
        doc["images"].append({"bufferView": view, "mimeType": "image/webp"})
        imageReport.append({"index": len(doc["images"]) - 1, "role": role, "width": SIZE, "height": SIZE, "bytes": len(data)})
    result = writer.encode()
    out = folder / "Model_SquadLeaderLuo.glb"
    out.write_bytes(result)
    return {"file": "Model/Character/Model_SquadLeaderLuo.glb", "bytes": len(result), "sha256": sha256(result).hexdigest()}, len(picked), imageReport


def Main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("job", type=Path)
    parser.add_argument("--package-only", action="store_true")
    args = parser.parse_args()
    job = json.loads(args.job.read_text(encoding="utf-8-sig"))
    folder = Path(job["scratch"])
    geom = np.load(folder / "Data_LuoSurface.npz")
    seams = json.loads((folder / "Data_LuoCuffs.json").read_text(encoding="utf-8"))
    donor = Model(Path(job["dirty"]).read_bytes())
    source = Model(Path(job["bind"]).read_bytes())
    if args.package_only:
        maps = [folder / ("Texture_Luo" + role + ".png") for role in ("BaseColor", "Roughness", "Normal")]
    else:
        maps = BakeMaps(geom, donor, source, seams, folder)
    output, vertices, images = Package(source, geom, maps, folder)
    report = json.loads(Path(job["report"]).read_text(encoding="utf-8"))
    report.update(
        built="2026-12-01", script="_import/Script_BuildSquadLeaderLuo.mjs",
        source={"file": Path(job["dirty"]).name, "sha256": donor.sha256},
        bindDonor={"file": Path(job["bind"]).name, "sha256": source.sha256},
        output=output, triangles=len(geom["triangles"]), vertices=vertices,
        sourceVertices=len(geom["points"]), images=images,
        preparation={"sculpt": "_blender/Script_PrepareSquadLeaderLuo.py", "atlases": "_import/Script_BakeSquadLeaderLuo.py",
                     "bindNodesPreserved": True, "cuffGeometryAndLining": "both wrists"},
    )
    report["rigidHead"]["vertices"] = int(np.sum(geom["points"][:, 2] > report["headY"] + report["rigidHead"]["aboveHeadJointM"][1]))
    (folder / "Data_SquadLeaderLuo.json").write_text(json.dumps(report, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({"output": output, "vertices": vertices, "triangles": len(geom["triangles"])}))


if __name__ == "__main__":
    Main()
