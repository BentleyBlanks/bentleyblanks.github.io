/** Merge the Blender-authored wear and atlas into Er Ya's existing shared rig. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import * as THREE from "../vendor/three/build/three.module.js";
import { LoadGlb, ReadAccessor, ReadAccessorInt, SerializeGlb } from "./Script_LugouGlbPose.mjs";
import { XBOT_CHARACTERS } from "../Data_XBotCharacters.mjs";

const [referenceGlb, bakeDirectory] = process.argv.slice(2);
assert.ok(referenceGlb && bakeDirectory, "Script_BuildErYaWeathered.mjs <Dirty game GLB> <Blender bake directory>");
const project = path.resolve(import.meta.dirname, "..");
const modelFile = path.join(project, "Model/Character/Model_ErYa.glb");
const reportFile = path.join(project, "Model/Character/Data_ErYa.json");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const source = LoadGlb(referenceGlb);
assert.equal(digest(source.buffer), "03f62db644a2251776635d32e980357ceaca49adda4003863517fefa23167bfd");
const document = structuredClone(source.json);
const { attributes, indices } = document.meshes[0].primitives[0];
const oldVertices = document.accessors[attributes.POSITION].count;
const oldTriangleIndices = ReadAccessorInt(source, indices).data;
const bake = JSON.parse(await fs.readFile(path.join(bakeDirectory, "Data_ErYaWearMesh.json"), "utf8"));
const face = JSON.parse(await fs.readFile(path.join(bakeDirectory, "Data_ErYaFaceMesh.json"), "utf8"));
const refinedVertices = oldVertices + face.added.positions.length;
const jointByName = new Map(document.skins[0].joints.map((node, index) => [document.nodes[node].name, index]));
const meshNode = document.nodes.findIndex(node => node.mesh === 0);
const parents = new Map();
document.nodes.forEach((node, index) => node.children?.forEach(child => parents.set(child, index)));

function WorldMatrix(index) {
  const node = document.nodes[index];
  const local = node.matrix ? new THREE.Matrix4().fromArray(node.matrix) : new THREE.Matrix4().compose(
    new THREE.Vector3(...(node.translation ?? [0, 0, 0])),
    new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
    new THREE.Vector3(...(node.scale ?? [1, 1, 1])));
  const parent = parents.get(index);
  return parent === undefined ? local : WorldMatrix(parent).multiply(local);
}
const worldToMesh = WorldMatrix(meshNode).invert();
const normalToMesh = new THREE.Matrix3().getNormalMatrix(worldToMesh);
const ToGltf = ([x, y, z]) => new THREE.Vector3(x, z, -y);
const buffers = document.bufferViews.map(view => {
  const start = view.byteOffset ?? 0;
  return source.bin.subarray(start, start + view.byteLength);
});

function WriteAccessor(index, values, count) {
  const accessor = document.accessors[index];
  assert.equal(accessor.byteOffset ?? 0, 0);
  assert.equal(document.bufferViews[accessor.bufferView].byteStride, undefined);
  buffers[accessor.bufferView] = Buffer.from(values.buffer, values.byteOffset, values.byteLength);
  accessor.count = count;
}

// Keep the bind transforms and the original vertex weights. The new face and
// thread vertices share the same skinned draw, with no new material.
const layers = Object.entries(bake.layers);
const vertices = layers.reduce((sum, [, layer]) => sum + layer.positions.length, refinedVertices);
const position = new Float32Array(vertices * 3);
const normal = new Float32Array(vertices * 3);
const uv = new Float32Array(vertices * 2);
const joints = new Uint8Array(vertices * 4);
const weights = new Float32Array(vertices * 4);
const triangles = new Uint32Array(layers.reduce((sum, [, layer]) => sum + layer.indices.length * 3, face.triangles.length * 3));
position.set(ReadAccessor(source, attributes.POSITION).data);
normal.set(ReadAccessor(source, attributes.NORMAL).data);
uv.set(ReadAccessor(source, attributes.TEXCOORD_0).data);
joints.set(ReadAccessorInt(source, attributes.JOINTS_0).data);
weights.set(ReadAccessor(source, attributes.WEIGHTS_0).data);
const bounds = new THREE.Box3(new THREE.Vector3(...document.accessors[attributes.POSITION].min),
  new THREE.Vector3(...document.accessors[attributes.POSITION].max));
function WriteVertex(vertex, coordinates, vertexNormal) {
  const point = ToGltf(coordinates).applyMatrix4(worldToMesh);
  const direction = ToGltf(vertexNormal).applyNormalMatrix(normalToMesh);
  assert.ok(point.toArray().every(Number.isFinite));
  assert.ok(direction.length() > .99);
  bounds.expandByPoint(point);
  point.toArray(position, vertex * 3);
  direction.toArray(normal, vertex * 3);
}
const head = jointByName.get("Head");
assert.ok(Number.isInteger(head));
for (const [added, point] of face.added.positions.entries()) {
  const index = oldVertices + added;
  WriteVertex(index, point, face.added.normals[added]);
  uv.set(face.added.uvs[added], index * 2);
  joints[4 * index] = head;
  weights[4 * index] = 1;
}
let indexOffset = 0;
for (const triangle of face.triangles) {
  assert.equal(triangle.length, 3);
  for (const index of triangle) {
    assert.ok(Number.isInteger(index) && index >= 0 && index < refinedVertices);
    triangles[indexOffset++] = index;
  }
}
const sizes = {};
let vertexOffset = refinedVertices;
for (const [name, layer] of layers) {
  assert.equal(layer.positions.length, layer.bindings.length);
  assert.equal(layer.positions.length, layer.normals.length);
  assert.equal(layer.positions.length, layer.uvs.length);
  const firstVertex = vertexOffset;
  for (let vertex = 0; vertex < layer.positions.length; vertex++, vertexOffset++) {
    WriteVertex(vertexOffset, layer.positions[vertex], layer.normals[vertex]);
    uv.set(layer.uvs[vertex], vertexOffset * 2);
    const influences = layer.bindings[vertex];
    assert.ok(influences.length > 0 && influences.length <= 4);
    assert.ok(Math.abs(influences.reduce((total, [, weight]) => total + weight, 0) - 1) < .00001);
    for (const [slot, [bone, weight]] of influences.entries()) {
      assert.ok(jointByName.has(bone), bone);
      joints[4 * vertexOffset + slot] = jointByName.get(bone);
      weights[4 * vertexOffset + slot] = weight;
    }
  }
  for (const triangle of layer.indices) {
    assert.equal(triangle.length, 3);
    for (const point of triangle) {
      assert.ok(Number.isInteger(point) && point >= 0 && point < layer.positions.length);
      triangles[indexOffset++] = firstVertex + point;
    }
  }
  sizes[name] = { ...bake.counts[name], firstVertex, vertices: layer.positions.length };
}
assert.equal(vertexOffset, vertices);
assert.equal(indexOffset, triangles.length);
document.accessors[attributes.POSITION].min = bounds.min.toArray();
document.accessors[attributes.POSITION].max = bounds.max.toArray();
WriteAccessor(attributes.POSITION, position, vertices);
WriteAccessor(attributes.NORMAL, normal, vertices);
WriteAccessor(attributes.TEXCOORD_0, uv, vertices);
WriteAccessor(attributes.JOINTS_0, joints, vertices);
WriteAccessor(attributes.WEIGHTS_0, weights, vertices);
WriteAccessor(indices, triangles, triangles.length);

const channels = [["Base", "baseColor", 95], ["Roughness", "metallicRoughness", 93], ["Normal", "normal", 97]];
const images = await Promise.all(channels.map(async ([channel, role, quality], index) => {
  const png = await fs.readFile(path.join(bakeDirectory, "Texture_ErYa" + channel + ".png"));
  const image = sharp(png).removeAlpha();
  const { width, height } = await image.metadata();
  assert.equal(width, 4096);
  assert.equal(height, 4096);
  const webp = await image.webp({ quality, effort: 5, smartSubsample: true }).toBuffer();
  document.images[index].name = "ErYa_" + role;
  buffers[document.images[index].bufferView] = webp;
  return { index, role, width, height, sourceBytes: png.length, bytes: webp.length };
}));
let byteLength = 0;
const chunks = [];
for (const [index, buffer] of buffers.entries()) {
  const padding = (4 - byteLength % 4) % 4;
  chunks.push(Buffer.alloc(padding), buffer);
  byteLength += padding;
  document.bufferViews[index].byteOffset = byteLength;
  document.bufferViews[index].byteLength = buffer.length;
  byteLength += buffer.length;
}
document.buffers[0].byteLength = byteLength;
const output = SerializeGlb(document, Buffer.concat(chunks, byteLength));
const report = JSON.parse(await fs.readFile(reportFile, "utf8"));
report.built = "2026-12-02";
report.atlas.originalGeometryPreserved = false;
report.output = { file: "Model/Character/Model_ErYa.glb", bytes: output.length, sha256: digest(output) };
report.vertices = vertices;
report.triangles = triangles.length / 3;
report.images = images;
report.appearance = {
  revision: "weathered-depth-20261202",
  blender: "_import/Script_ModelErYaWeathering.py",
  atlas: "_import/Script_ErYaSurfaceBake.py",
  package: "_import/Script_BuildErYaWeathered.mjs",
  source: { revision: "fc464b4ac6876fe9c8e804c138b988f4fb049a16", sha256: digest(source.buffer) },
  references: ["ErYa original front/left/back", "ErYa four Weathered V2 parts", "Image_ErYa_Tattered_Imagegen.png"],
  originalVertices: oldVertices,
  originalWeightsPreserved: true,
  face: { landmarks: "_import/Script_ErYaFaceDetail.py",
    newVertices: face.added.positions.length, newTriangles: face.triangles.length - oldTriangleIndices.length / 3,
    orbitalPatches: face.eyePatches, lipPatch: face.lipPatches, nostrilPockets: face.nostrilPockets,
    depthGuide: "Depth Anything V2 relative depth, registered to the Weathered V2 portrait and original left view" },
  wear: sizes,
};
await fs.writeFile(modelFile, output);
await fs.writeFile(reportFile, JSON.stringify(report, null, 2) + "\n");
const contactClips = Object.keys(XBOT_CHARACTERS.erya.clipOverrides).map(file => file.replace(/^Animation_Mixamo_|\.glb$/g, ""));
const contactBake = spawnSync(process.execPath, [path.join(import.meta.dirname, "Script_BakeNierContacts.mjs"),
  "erya", "ErYa", ...contactClips], { cwd: path.dirname(project), stdio: "inherit", windowsHide: true });
assert.equal(contactBake.status, 0, "Er Ya floor contact bake");

console.log(JSON.stringify({ output: report.output, triangles: report.triangles, vertices, face: report.appearance.face, wear: sizes, images }, null, 2));
