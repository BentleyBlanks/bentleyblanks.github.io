"""Sculpt the existing He Youtian bind mesh in Blender without rebinding it."""

from pathlib import Path
import runpy

import bpy
import numpy as np
from mathutils import Vector

SHADER_IMAGES = {
    "Base Color": ("Base color", "sRGB", "BaseColor"),
    "Roughness": ("Roughness / metalness", "Non-Color", "Roughness"),
    "Normal": ("Relief normal", "Non-Color", "Normal"),
}


def Smooth(edge0, edge1, value):
    t = np.clip((value - edge0) / (edge1 - edge0), 0, 1)
    return t * t * (3 - 2 * t)


def Oval(x, y, cx, cy, rx, ry):
    return np.exp(-((x-cx)/rx)**2 - ((y-cy)/ry)**2)


def RelaxCap(points, triangles, first, inverse, parts):
    """Relax short ridges on the cloth crown while keeping the broad folds and bill."""
    unique = points[first]
    sides = inverse[triangles][:, [0, 1, 1, 2, 2, 0]].reshape(-1, 2)
    inCap = np.all(parts[first[sides]] == 5, axis=1)
    capEdges = np.unique(np.concatenate((sides[inCap], sides[inCap, ::-1])), axis=0)
    head, neighbor = capEdges.T
    length = np.linalg.norm(unique[head] - unique[neighbor], axis=1)
    weight = 1 / np.maximum(.0018, length)
    total = np.bincount(head, weights=weight, minlength=len(unique))
    x, y, z = unique.T
    # The crown slopes back. Ease out the sculpt at the band; the button is separate.
    aboveBand = y - .36 * z
    crown = Smooth(1.715, 1.763, aboveBand)
    bill = Smooth(.085, .126, z) * (1 - Smooth(1.782, 1.80, y))
    strength = (crown * (1-bill) + .31*bill) * (parts[first] == 5)
    relaxed = unique.copy()
    for factor in (.39, -.28, .33, -.23, .29):
        mean = np.column_stack([
            np.bincount(head, weights=weight*relaxed[neighbor, j], minlength=len(unique))
            for j in range(3)
        ]) / np.maximum(total[:, None], 1e-8)
        relaxed += factor * strength[:, None] * (mean - relaxed)
    delta = relaxed - unique
    delta[:, 1] -= .0027 * bill * (parts[first] == 5)
    # Keep the cap's current seating height and characteristic crown volume.
    cap = parts[first] == 5
    lostHeight = unique[cap, 1].max() - (unique+delta)[cap, 1].max()
    delta[:, 1] += lostHeight * Smooth(1.791, 1.825, y) * cap
    return delta[inverse]


def Sculpt(points, triangles, first, inverse, parts):
    x, y, z = points.T
    output = points.copy()
    output += RelaxCap(points, triangles, first, inverse, parts)
    face = (parts == 4) * Smooth(.061, .083, z)
    # The lower rims project in the old mesh. Sculpt back their volume along the
    # real eyes and blend into the cheeks, keeping the corners and iris centres.
    for cx, cy in ((-.030, 1.6946), (.032, 1.6941)):
        rim = Oval(x, y, cx, cy, .022, .0072)
        eyeFold = Oval(x, y, cx, cy + .003, .017, .0029)
        slit = Oval(x, y, cx, cy+.0067, .0145, .0045)
        upperFold = Oval(x, y, cx, cy+.014, .021, .0028)
        output[:, 2] += face * (.00145*slit - .0028*rim - .00048*eyeFold - .00127*upperFold)
        output[:, 1] += face * .00062 * rim
    output[:, 2] -= face * .0010 * Oval(x, y, 0, 1.662, .020, .014)
    # Carve each nostril into the underside of the existing scan, with a softer
    # shoulder at the alar rim. The bridge and nasal tip remain one surface.
    for cx, slope in ((-.0132, -.29), (.0134, .26)):
        alongRim = y - slope*(x-cx)
        recess = Oval(x, alongRim, cx, 1.65445, .0068, .00345)*Smooth(.097,.115,z)
        output[:, 2] -= .0037*face*recess
        output[:, 1] += .00088*face*recess
    width = np.abs(x-.0006)
    lintel = 1.62635-.0021*(width/.026)**1.8
    seam = np.exp(-((y-lintel)/.0020)**2)*np.exp(-(width/.022)**4)*Smooth(.094,.119,z)
    lowerLip = Oval(x,y,.0006,1.6197,.023,.0045)*Smooth(.095,.117,z)
    output[:, 2] += face*(.00084*lowerLip - .0019*seam)
    output[:, 1] += face * (
        .0010 * Oval(x, y, -.023, 1.624, .011, .007)
        - .0012 * Oval(x, y, .024, 1.626, .011, .007)
    )
    # Duplicate vertices on different UV islands receive identical movement.
    return points + (output - points)[first][inverse]


def LoadMesh(folder, model="Source_NeckFix.glb"):
    for obj in list(bpy.context.scene.objects):
        bpy.data.objects.remove(obj, do_unlink=True)
    bpy.ops.import_scene.gltf(filepath=str(folder / model), merge_vertices=False)
    mesh = bpy.data.objects.get("HeYoutian")
    assert mesh and mesh.type == "MESH", "He Youtian source mesh missing"
    assert mesh.parent.type == "ARMATURE" and len(mesh.parent.data.bones) == 65
    bpy.context.view_layer.update()
    return mesh


def LocalToGame(mesh):
    matrix = np.asarray(mesh.matrix_world, dtype=np.float64)
    # Blender Z-up, character faces -Y. glTF Y-up, character faces +Z.
    return np.array([[1, 0, 0, 0], [0, 0, 1, 0], [0, -1, 0, 0], [0, 0, 0, 1]]) @ matrix


def ReadPositions(mesh, transform):
    xyz = np.empty(len(mesh.data.vertices) * 3, np.float32)
    mesh.data.vertices.foreach_get("co", xyz)
    return xyz.reshape(-1, 3) @ transform[:3, :3].T + transform[:3, 3]


def WritePositions(mesh, points, transform):
    inv = np.linalg.inv(transform)
    local = points @ inv[:3, :3].T + inv[:3, 3]
    mesh.data.vertices.foreach_set("co", local.astype(np.float32).ravel())
    mesh.data.update()


def Deform(folder):
    mesh = LoadMesh(folder)
    transform = LocalToGame(mesh)
    with np.load(folder / "Data_Surface.npz") as data:
        positions = ReadPositions(mesh, transform)
        assert positions.shape == data["points"].shape
        assert np.abs(positions - data["points"]).max() < .000005, "Source vertex order mismatch"
        desired = Sculpt(data["points"], data["triangles"], data["first"], data["inverse"], data["parts"])
        WritePositions(mesh, desired, transform)
        actual = ReadPositions(mesh, transform)
        assert np.abs(desired - actual).max() < .000005
        np.save(folder / "Data_Deformation.npy", desired - data["points"])
        study = runpy.run_path(str(Path(__file__).with_name("Script_ModelHeYoutianFeatures.py")))
        with np.load(folder / "Data_MouthDepthGuide.npz") as guide:
            facial = study["BuildFacialTopology"](desired, data["triangles"], data["first"], data["inverse"], data["parts"], guide)
        np.savez_compressed(folder / "Data_FacialTopology.npz", **facial)
    print("He Youtian sculpt exported", len(positions), "vertices")


def SaveScene(folder, output):
    mesh = LoadMesh(folder, "Model_HeYoutian.glb")
    material = mesh.data.materials[0]
    shader = next(node for node in material.node_tree.nodes if node.type == "BSDF_PRINCIPLED")
    for channel, (label, space, filename) in SHADER_IMAGES.items():
        node = shader.inputs[channel].links[0].from_node
        if node.type != "TEX_IMAGE":
            node = next(link.from_node for socket in node.inputs for link in socket.links)
        assert node.type == "TEX_IMAGE", f"Missing atlas for {channel}"
        image = bpy.data.images.load(str(folder / f"Texture_HeYoutian{filename}.png"), check_existing=False)
        image.colorspace_settings.name = space
        image.pack()
        node.image = image
        node.label = label
    material.diffuse_color = (.16, .17, .19, 1.0)
    mesh.data.name = "HeYoutian_ReferenceV6"
    mesh["Source"] = "Game bind, Tripo NeckFix, 65 Mixamo bones"
    mesh["Appearance"] = "Original V6 and original part boards"
    mesh["Groom"] = "Taierzhuang1938/Hair/Grooms/Groom_Game_HeYoutian.bin (runtime Head attachment)"
    mesh["Neck"] = "Existing neckline skin weights and overlap are retained"
    bpy.ops.object.select_all(action="DESELECT")
    mesh.select_set(True)
    bpy.context.view_layer.objects.active = mesh
    bpy.context.scene.render.engine = "CYCLES"
    bpy.context.scene.unit_settings.system = "METRIC"
    for screen in bpy.data.screens:
        for area in screen.areas:
            if area.type == "VIEW_3D":
                space = area.spaces.active
                space.region_3d.view_distance = 2.8
                space.region_3d.view_location = (0, 0, .97)
                space.region_3d.view_rotation = Vector((-.57, 1, -.09)).to_track_quat("-Z", "Y")
                space.shading.type = "MATERIAL"
    bpy.ops.wm.save_as_mainfile(filepath=str(output))
    print("He Youtian editable scene saved", output)


if __name__ == "__main__":
    if STAGE == "deform":
        Deform(Path(BAKE_DIR))
    else:
        SaveScene(Path(BAKE_DIR), Path(BLEND_FILE))
