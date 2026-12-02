// Build the approved Battleworn Liu Wencai from the canonical old rig and local Blender inputs.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import sharp from "sharp";
import { LoadGlb, SerializeGlb } from "./Script_LugouGlbPose.mjs";

const project = path.resolve(import.meta.dirname, "..");
const repository = path.dirname(project);
const authoring = path.resolve(process.env.LIU_WENCAI_AUTHORING ||
  "C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/LiuWencaiReference_20261201");
const interactive = process.argv[2] === "--mcp";
if (process.argv.length > 2 + Number(interactive)) {
  throw new Error("Usage: node Taierzhuang1938/_import/Script_BuildLiuWencaiReference.mjs [--mcp]");
}
const bind = path.join(authoring, "Baseline/Model_LiuWencaiBind.glb");
const bindReportPath = path.join(authoring, "Baseline/Data_LiuWencaiBind.json");
const scene = path.join(authoring, "Scene_LiuWencaiBattlewornDetail.blend");
const inputs = path.join(authoring, "Inputs");
const fabricSource = JSON.parse(fs.readFileSync(path.join(inputs, "Data_LiuWencaiFabricSource.json"), "utf8"));
const fabricSample = path.join(inputs, fabricSource.file);
const albedoCorrection = path.join(inputs, "Texture_LiuWencaiPortraitGain.png");
const threeViews = path.join(inputs, "Depth_LiuWencaiThreeAngles_Imagegen.png");
const depthGuide = path.join(inputs, "Depth_LiuWencaiHeadBaldV2_Imagegen.png");
const headReference = path.join(inputs, "Ref_LiuWencai_HeadBald_Battleworn_2K_V2.png");
const bodyReferences = ["Front", "Side", "Back"].map(view =>
  path.join(inputs, "Character_LiuWencai_Battleworn" + view + "_2K_V1.png"));
const partReferences = ["Body", "Hat", "LeftHand", "LeftFoot"].map(part =>
  path.join(inputs, "Ref_LiuWencai_" + part + "_Battleworn_" + (part === "Body" ? "2K" : "1K") + "_V1.png"));
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const describe = file => ({ file: path.basename(file), sha256: hash(fs.readFileSync(file)) });
const bindReport = JSON.parse(fs.readFileSync(bindReportPath, "utf8"));
const glb = LoadGlb(bind);
assert.equal(hash(glb.buffer), bindReport.output.sha256, "Use the original Liu Wencai bind model");
for (const asset of [headReference, depthGuide, threeViews, albedoCorrection, fabricSample, ...bodyReferences, ...partReferences]) fs.accessSync(asset, fs.constants.R_OK);

function Run(program, args) {
  const child = spawnSync(program, args, { cwd: repository, stdio: "inherit", windowsHide: true });
  if (child.error) throw child.error;
  if (child.status !== 0) throw Error(path.basename(program) + " failed (" + child.status + "): " + args[0]);
}

fs.mkdirSync(path.join(repository, "tmp"), { recursive: true });
const scratch = fs.mkdtempSync(path.join(repository, "tmp/LiuWencaiReferenceBuild-"));
const jobFile = path.join(scratch, "Data_BakeJob.json");
fs.writeFileSync(jobFile, JSON.stringify({ bind, scratch, scene, headReference, depthGuide, threeViews, albedoCorrection, fabricSample }));
const bridge = path.join(repository, "scripts/Script_BlenderMcp.mjs");
const sculpt = path.join(project, "_blender/Script_PrepareLiuWencai.py");
const atlas = path.join(import.meta.dirname, "Script_BakeLiuWencaiAtlas.py");
const python = process.env.LIU_WENCAI_PYTHON || "python";

function Blender(stage) {
  if (interactive) {
    const command = path.join(scratch, "Script_BlenderCommand.py");
    fs.writeFileSync(command, "import runpy\nrunpy.run_path(" + JSON.stringify(sculpt) + ")[\"Run\"](" +
      JSON.stringify(jobFile) + ", " + JSON.stringify(stage) + ")\n");
    Run(process.execPath, [bridge, "exec", "--file", command]);
  } else {
    const args = path.join(scratch, "Data_BlenderArgs.json");
    fs.writeFileSync(args, JSON.stringify([jobFile, stage]));
    Run(process.execPath, [bridge, "start", "--batch", sculpt, "--batch-args", args]);
  }
}

Blender("fit");
Run(python, [atlas, jobFile]);
Blender("scene");

// Keep the shipping node table, local joint transforms and inverse bind
// matrices byte-for-byte. Replace only the authored mesh and image buffers.
const fit = JSON.parse(fs.readFileSync(path.join(scratch, "Fit.json"), "utf8"));
const { json: doc } = glb;
const prim = doc.meshes[0].primitives[0];
const bindAccessor = doc.accessors[doc.skins[0].inverseBindMatrices];
const bindView = doc.bufferViews[bindAccessor.bufferView];
const inverseBind = glb.bin.subarray(bindView.byteOffset, bindView.byteOffset + bindView.byteLength);
const chunks = [];
let byteOffset = 0;
doc.bufferViews = [];
function AddView(bytes, target) {
  const pad = (4 - byteOffset % 4) % 4;
  if (pad) chunks.push(Buffer.alloc(pad));
  byteOffset += pad;
  const index = doc.bufferViews.length;
  doc.bufferViews.push({ buffer: 0, byteOffset, byteLength: bytes.length, ...(target ? { target } : {}) });
  chunks.push(bytes);
  byteOffset += bytes.length;
  return index;
}
for (const [field, name, width, componentBytes] of [
  ["POSITION", "Position", 3, 4], ["NORMAL", "Normal", 3, 4], ["TEXCOORD_0", "Texcoord", 2, 4],
  ["JOINTS_0", "Joints", 4, 1], ["WEIGHTS_0", "Weights", 4, 4],
]) {
  const accessor = doc.accessors[prim.attributes[field]];
  const geometry = fs.readFileSync(path.join(scratch, name + ".bin"));
  assert.equal(geometry.length, fit.vertices * width * componentBytes, name);
  accessor.bufferView = AddView(geometry, 34962);
  accessor.count = fit.vertices;
  if (field !== "POSITION") continue;
  accessor.min = [Infinity, Infinity, Infinity];
  accessor.max = [-Infinity, -Infinity, -Infinity];
  for (let offset = 0; offset < geometry.length; offset += 12) {
    for (let axis = 0; axis < 3; axis++) {
      const value = geometry.readFloatLE(offset + axis * 4);
      assert.ok(Number.isFinite(value), "Non-finite Blender position");
      accessor.min[axis] = Math.min(accessor.min[axis], value);
      accessor.max[axis] = Math.max(accessor.max[axis], value);
    }
  }
  assert.ok(Math.abs(accessor.min[2] * -.01 - bindReport.crownM) < 1e-5, "Preserve hat height");
}
const indexBytes = fs.readFileSync(path.join(scratch, "Indices.bin"));
assert.equal(indexBytes.length, fit.triangles * 3 * 4);
const indexAccessor = doc.accessors[prim.indices];
indexAccessor.bufferView = AddView(indexBytes, 34963);
indexAccessor.count = fit.triangles * 3;
bindAccessor.bufferView = AddView(inverseBind);

const images = [];
for (const [index, name, role, quality] of [
  [0, "BaseColor", "baseColor", 93], [1, "MetallicRoughness", "metallicRoughness", 93], [2, "Normal", "normal", 97],
]) {
  const source = fs.readFileSync(path.join(scratch, name + ".png"));
  const raster = sharp(source);
  const { width, height } = await raster.metadata();
  const compressed = await raster.webp({ quality, effort: 6, smartSubsample: true }).toBuffer();
  Object.assign(doc.images[index], { bufferView: AddView(compressed), mimeType: "image/webp" });
  images.push({ index, role, width, height, sourceBytes: source.length, bytes: compressed.length });
}
doc.asset.generator = "Taierzhuang1938 Script_BuildLiuWencaiReference.mjs";
doc.buffers[0].byteLength = Math.ceil(byteOffset / 4) * 4;
const bytes = SerializeGlb(doc, Buffer.concat(chunks, byteOffset));
const outputFile = path.join(project, bindReport.output.file);
const reportFile = path.join(project, "Model/Character/Data_LiuWencai.json");
const report = {
  ...bindReport,
  built: "2026-12-02",
  script: "_import/Script_BuildLiuWencaiReference.mjs",
  output: { ...bindReport.output, bytes: bytes.length, sha256: hash(bytes) },
  triangles: fit.triangles, vertices: fit.vertices, images,
  appearanceVersion: "Battleworn V1 / HeadBald V2",
  referenceFit: {
    bindDonor: describe(bind),
    fullBody: bodyReferences.map(describe),
    head: describe(headReference),
    parts: partReferences.map(describe),
    geometry: "_blender/Script_PrepareLiuWencai.py",
    portraitSurface: "_import/Script_LiuWencaiPortrait.py",
    albedoCorrection: describe(albedoCorrection),
    threeAngleGuide: { ...describe(threeViews), views: ["front", "oblique", "profile"], provider: "OpenAI built-in imagegen" },
    auxiliaryDepth: { ...describe(depthGuide), provider: "OpenAI built-in imagegen", use: "relative local relief" },
    atlas: "_import/Script_BakeLiuWencaiAtlas.py",
    skin: fit.skin,
    sculptMaxM: fit.sculptMaxM,
    threads: fit.threads,
    repairs: fit.repairs,
    faceDetail: fit.faceDetail,
    fabricSample: { ...describe(fabricSample), provider: fabricSource.provider },
  },
};

fs.writeFileSync(outputFile, bytes);
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
Run(process.execPath, [path.join(import.meta.dirname, "Script_BakeLiuWencaiContacts.mjs")]);
Run(process.execPath, [path.join(import.meta.dirname, "Script_HairGroomBuild.mjs"), "Game_LiuWencai"]);
console.log("Liu Wencai bundle " + report.output.sha256 + " in " + outputFile);
console.log("Local Blender source " + scene);
