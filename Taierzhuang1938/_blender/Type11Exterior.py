"""Editable visual meshes and the stock TZM export for the Type 11 game asset."""
import base64
import hashlib
import json
import math
import os
from pathlib import Path
import struct
import subprocess

import bmesh
import bpy
from mathutils import Matrix, Vector

from AssetBudgets import SPECIAL_TRIANGLE_TARGETS
from Type11ReferenceShape import BuildReferenceShape
from TzmCore import AUTHORED_NORMAL_LAYER, Node

PROJECT = Path(__file__).resolve().parents[1]
SOURCE_ROOT = Path(os.environ.get("TZ1938_TYPE11_EXTERIOR_SOURCE") or
                   Path.home() / "OneDrive/AI/Models/Blender/Taierzhuang1938/Type11Exterior_20261128/ReferenceShape")
REST_POSE = "MachineGunExterior"
ATLAS_UV = "FinishAtlas"
GAME_TO_BLEND = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
BASE_REV = "12fc8b4eebbb55ddcedefa924166e22ec4487cf4"
BASE_SHA = "ecdc42dc80241f786ee554100186ef7876f11a10a62bc9e23b7560f01e2ee733"
NOTES = ("Visual game exterior rebuilt from NAM 1981-01-9-1 and AWM RELAWM24898. "
         "Retains the legacy charging handle and animation mounts. Historical comparison model: buh (CC BY 4.0).")


def SourcePath():
    return SOURCE_ROOT / "Model_Type11Exterior.blend"


def ReadBaseline():
    relative = "Taierzhuang1938/Model/Model_Type11.tzm.json"
    data = subprocess.check_output(["git", "show", f"{BASE_REV}:{relative}"], cwd=PROJECT)
    if hashlib.sha256(data).hexdigest() != BASE_SHA:
        raise RuntimeError("Type11: unexpected original game mesh")
    return json.loads(data)


def Decode(block):
    count = block["count"]
    raw = struct.unpack("<" + "H" * (count * 3), base64.b64decode(block["pos"]))
    positions = [Vector(tuple(block["posMin"][j] + raw[i + j] * block["posScale"][j]
                              for j in range(3))) for i in range(0, len(raw), 3)]
    size = "H" if block["idxBits"] == 16 else "I"
    indices = struct.unpack("<" + size * block["idxCount"], base64.b64decode(block["idx"]))
    return positions, [indices[i:i + 3] for i in range(0, len(indices), 3)]


def Selection(points, faces, transform=lambda point: point, invert=False):
    selected = sorted({index for face in faces for index in face})
    indexMap = {old: new for new, old in enumerate(selected)}
    return ([transform(points[old].copy()) for old in selected],
            [tuple(indexMap[index] for index in (face[::-1] if invert else face)) for face in faces])


class Exterior:
    def __init__(self, collection, nodes):
        self.collection = collection
        self.nodes = {node["name"]: node for node in nodes}

    def Mesh(self, name, part, surface, points, faces):
        if not faces:
            return None
        pivot = Vector(self.nodes[part]["t"])
        mesh = bpy.data.meshes.new("Mesh_" + name)
        mesh.from_pydata([GAME_TO_BLEND @ (point - pivot) for point in points], [], faces)
        edit = bmesh.new()
        edit.from_mesh(mesh)
        bmesh.ops.remove_doubles(edit, verts=edit.verts[:], dist=0.000024)
        bmesh.ops.dissolve_degenerate(edit, edges=edit.edges[:], dist=0.000010)
        edit.to_mesh(mesh)
        edit.free()
        mesh.validate()
        for face in mesh.polygons:
            face.use_smooth = True
        mesh.set_sharp_from_angle(angle=math.radians(47))
        obj = bpy.data.objects.new(name, mesh)
        obj.location = GAME_TO_BLEND @ pivot
        obj["TzmNode"] = part
        obj["FinishSurface"] = surface
        self.collection.objects.link(obj)
        return obj

    def Select(self, name, part, surface, points, faces, **options):
        return self.Mesh(name, part, surface, *Selection(points, faces, **options))

    def Profile(self, name, part, surface, profile, *, sides=24, x=0.0, y=.035):
        """Revolve a visual silhouette around the model's longitudinal axis."""
        points = [Vector((x + r * math.cos(math.tau * i / sides),
                          y + r * math.sin(math.tau * i / sides), z))
                  for z, r in profile for i in range(sides)]
        faces = []
        for ring in range(len(profile) - 1):
            for side in range(sides):
                a = ring * sides + side
                b = ring * sides + ((side + 1) % sides)
                faces.append((a, b, b + sides, a + sides))
        return self.Mesh(name, part, surface, points, faces)



def FitGuideTail(obj):
    # Add a section at the start of the visible tail adjustment so the
    # original faces forward of it stay straight during the game animation.
    cut = -.071
    edit = bmesh.new()
    edit.from_mesh(obj.data)
    bmesh.ops.bisect_plane(edit, geom=[*edit.verts, *edit.edges, *edit.faces],
                          dist=.000003, plane_co=(0, -cut - obj.location.y, 0),
                          plane_no=(0, 1, 0), clear_inner=False, clear_outer=False)
    for vertex in edit.verts:
        height = vertex.co.z + obj.location.z
        station = -(vertex.co.y + obj.location.y)
        tail = max(0, min(1, (station - cut) / .0365))
        if height >= .042:
            vertex.co.y += .0019 * tail
        else:
            vertex.co.z -= .0015 * tail
    edit.to_mesh(obj.data)
    edit.free()
    obj.data.update()
    obj.data.set_sharp_from_angle(angle=math.radians(47))


def PrepareType11(exterior, baseline):
    BuildReferenceShape(exterior)
    handleOffset = Vector((-.044, -.092, -.093))
    originalNodes = {node["name"]: node for node in baseline["nodes"]}

    def HandlePosition(point, fitTop):
        position = point + handleOffset
        if fitTop:
            # The legacy top protrudes above the shelf in both specimen views.
            # Taper the visible upper face away from the existing hand contact.
            crown = max(0, min(1, (position.y - .057) / .012))
            taper = max(-1, min(1, (position.z + .158) / .007))
            position.y -= crown * (.01005 + .00034 * taper)
        return position

    for nodeName in ("operatingHandleGuide", "operatingHandle"):
        node = originalNodes[nodeName]
        handlePoints, handleFaces = Decode(baseline["meshes"][node["meshes"][0]])
        piece = exterior.Select(nodeName, nodeName, "ContactSteel", handlePoints, handleFaces,
                                transform=lambda point: HandlePosition(point, nodeName == "operatingHandle"))
        if nodeName == "operatingHandleGuide":
            FitGuideTail(piece)


def ExportNodes(collection):
    """Preserve hierarchy, explicit joint pivots and per-corner normals during export."""
    schema = json.loads(collection["TzmNodes"])
    nodes = []
    for item in schema:
        args = dict(t=item["t"], r=item["r"], s=item.get("s", 1.0), joint=item.get("joint", False))
        parent = item["parent"]
        nodes.append(nodes[parent].Child(item["name"], **args) if parent >= 0 else Node(item["name"], **args))
    nodeByName = {node.name: node for node in nodes}
    material = "type11Exterior"
    for obj in sorted(collection.objects, key=lambda ob: ob.name):
        if obj.type != "MESH":
            continue
        mesh = obj.data
        local = GAME_TO_BLEND.to_4x4()
        local.translation = GAME_TO_BLEND @ Vector(nodeByName[obj["TzmNode"]].t)
        modelToNode = local.inverted() @ obj.matrix_basis
        normalMatrix = modelToNode.to_3x3().inverted().transposed()
        normals = [normalMatrix @ normal.vector for normal in mesh.corner_normals]
        edit = bmesh.new()
        edit.from_mesh(mesh)
        edit.transform(modelToNode)
        layer = edit.loops.layers.float_vector.new(AUTHORED_NORMAL_LAYER)
        edit.faces.ensure_lookup_table()
        for face, polygon in zip(edit.faces, mesh.polygons, strict=True):
            for loop, index in zip(face.loops, polygon.loop_indices, strict=True):
                loop[layer] = normals[index]
        node = nodeByName[obj["TzmNode"]]
        # The .blend holds each authored mesh origin at its original node pivot.
        # Export node-local data and preserve intentional object-space edits.
        edit.normal_update()
        node.parts.append((material, edit, None))
    return nodes[0]


def BuilderFor():
    source = SourcePath()
    if not source.is_file():
        # Public checkouts already contain the finished TZM and atlas runtime
        # assets. Absence of a private authoring file must not replace them.
        return None

    def Build():
        with bpy.data.libraries.load(str(source), link=False) as (inventory, loaded):
            if REST_POSE not in inventory.collections:
                raise RuntimeError(f"Type11: missing {REST_POSE} in {source}")
            loaded.collections = [REST_POSE]
        model = loaded.collections[0]
        try:
            meshObjects = [obj for obj in model.objects if obj.type == "MESH"]
            for obj in meshObjects:
                obj.data.calc_loop_triangles()
            Build.sourceTriangles = sum(len(obj.data.loop_triangles) for obj in meshObjects)
            return ExportNodes(model)
        finally:
            for obj in list(model.objects):
                bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.collections.remove(model)

    Build.imported = True
    Build.budget = 60_000
    Build.targetTriangles = SPECIAL_TRIANGLE_TARGETS.get("Type11", Build.budget)
    return Build
