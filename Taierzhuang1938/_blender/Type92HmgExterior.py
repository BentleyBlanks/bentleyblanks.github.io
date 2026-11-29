"""Editable Type92Hmg game exterior and TZM export."""
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess

import bmesh
import bpy
from mathutils import Matrix, Vector

from AssetBudgets import TriangleTarget, WEAPON_TRIANGLE_LIMIT
from TzmCore import AUTHORED_NORMAL_LAYER, Node

PROJECT = Path(__file__).resolve().parents[1]
ASSET_ID = "Type92Hmg"
SOURCE_ROOT = Path(os.environ.get("TZ1938_TYPE92_HMG_SOURCE") or
                   Path.home() / "OneDrive/AI/Models/Blender/Taierzhuang1938/Type92Hmg/PhotoShape_20261128/TripodCheekContour")
REST_POSE = "Type92HmgExterior"
ATLAS_UV = "FinishAtlas"
GAME_TO_BLEND = Matrix(((1, 0, 0), (0, 0, -1), (0, 1, 0)))
BASE_REV = "12fc8b4eebbb55ddcedefa924166e22ec4487cf4"
BASE_SHA = "0b1d9c3e4ad737ae953035ae88b34ec3b7817f9e50d881ba7ffd2a0e418134f6"
AUTHORING_NOTE = ("Photo-built game exterior after AWM RELAWM28834.001/.002 and 026540. "
                  "CadNav.com is credited for the original game datum.")


def SourcePath():
    return SOURCE_ROOT / "Model_Type92HmgExterior.blend"


def ReadBaseline():
    relative = "Taierzhuang1938/Model/Model_Type92Hmg.tzm.json"
    data = subprocess.check_output(["git", "show", f"{BASE_REV}:{relative}"], cwd=PROJECT)
    if hashlib.sha256(data).hexdigest() != BASE_SHA:
        raise RuntimeError("Type92Hmg: unexpected original game datum")
    return json.loads(data)


class Exterior:
    def __init__(self, collection, nodes):
        self.collection = collection
        self.nodes = {node["name"]: node for node in nodes}

    def Mesh(self, name, part, surface, points, faces, *, edgeBevel=0):
        if not faces:
            return None
        pivot = Vector(self.nodes[part]["t"])
        mesh = bpy.data.meshes.new("Mesh_" + name)
        mesh.from_pydata([GAME_TO_BLEND @ (point - pivot) for point in points], [], faces)
        edit = bmesh.new()
        edit.from_mesh(mesh)
        bmesh.ops.remove_doubles(edit, verts=edit.verts[:], dist=0.000024)
        bmesh.ops.dissolve_degenerate(edit, edges=edit.edges[:], dist=0.000010)
        if edgeBevel:
            edit.normal_update()
            edges = [edge for edge in edit.edges if edge.is_manifold and edge.calc_face_angle() > math.radians(28)]
            bmesh.ops.bevel(edit, geom=edges, offset=edgeBevel, offset_type="OFFSET", segments=2,
                           affect="EDGES", profile=.5, clamp_overlap=True)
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



def ExportNodes(collection):
    """Preserve hierarchy, explicit joint pivots and per-corner normals during export."""
    schema = json.loads(collection["TzmNodes"])
    nodes = []
    for item in schema:
        args = dict(t=item["t"], r=item["r"], s=item.get("s", 1.0), joint=item.get("joint", False))
        parent = item["parent"]
        nodes.append(nodes[parent].Child(item["name"], **args) if parent >= 0 else Node(item["name"], **args))
    nodeByName = {node.name: node for node in nodes}
    material = "type92Exterior"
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


def Builder():
    source = SourcePath()
    if not source.is_file():
        # Public checkouts already contain the finished TZM and atlas runtime
        # assets. Absence of a private authoring file must not replace them.
        return None

    def Build():
        with bpy.data.libraries.load(str(source), link=False) as (inventory, loaded):
            if REST_POSE not in inventory.collections:
                raise RuntimeError(f"{ASSET_ID}: missing {REST_POSE} in {source}")
            loaded.collections = [REST_POSE]
        model = loaded.collections[0]
        try:
            for obj in model.objects:
                if obj.type == "MESH":
                    obj.data.calc_loop_triangles()
            Build.sourceTriangles = sum(len(obj.data.loop_triangles) for obj in model.objects if obj.type == "MESH")
            Build.targetTriangles = TriangleTarget(ASSET_ID, "weapon", Build.sourceTriangles)
            Build.triangleLimit = WEAPON_TRIANGLE_LIMIT
            Build.budget = Build.targetTriangles
            return ExportNodes(model)
        finally:
            for obj in list(model.objects):
                bpy.data.objects.remove(obj, do_unlink=True)
            bpy.data.collections.remove(model)

    Build.imported = True
    return Build
