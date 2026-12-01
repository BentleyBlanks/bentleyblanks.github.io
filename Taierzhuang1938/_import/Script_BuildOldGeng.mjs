// Rebuild Old Geng's weathered surface on the shared X Bot bind.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const project = path.resolve(import.meta.dirname, "..");
const repository = path.dirname(project);
const authoring = path.resolve(process.env.OLD_GENG_AUTHORING ||
  "C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/OldGeng/WeatheredReference_20261201");
const reference = path.resolve(process.env.OLD_GENG_REFERENCES ||
  "C:/Users/Bentl/OneDrive/Sync/饮河/FPS/角色/Tripo/07_老耿");
const original = path.resolve(process.env.OLD_GENG_BIND_DONOR || path.join(reference, "Model_OldGeng_Merged_V10_Bones.glb"));
const weathered = path.resolve(process.env.OLD_GENG_WEATHERED_BODY ||
  path.join(reference, "临时文件/修复与合并/Dirty/Model_OldGeng_DirtyMerged_V5.glb"));
const weave = path.resolve(process.env.OLD_GENG_WEAVE ||
  path.join(authoring, "Inputs/Texture_OldGengHempRelief.png"));
const portrait = path.resolve(process.env.OLD_GENG_PORTRAIT ||
  path.join(reference, "拆件图/风尘与战损/Ref_OldGeng_HeadBald_2K_Weathered_V3.png"));
const prepared = path.join(authoring, "Rebuild/Source_OldGengWeatheredRigged.glb");
const converter = path.join(import.meta.dirname, "Script_BuildXBotRigCharacter.mjs");
const crown = "1.809205174446106";
const args = process.argv.slice(2);
const regenerate = args[0] === "--prepare";
if (regenerate) args.shift();
if (args.length > 1 || (regenerate && args.length) || args[0]?.startsWith("--")) {
  throw new Error("Usage: node Taierzhuang1938/_import/Script_BuildOldGeng.mjs [prepared.glb | --prepare]");
}

function RunNode(args) {
  const result = spawnSync(process.execPath, args, { cwd: repository, stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error("Old Geng build stage failed: " + args[0]);
}
function Describe(file) {
  return { file: path.basename(file), sha256: createHash("sha256").update(fs.readFileSync(file)).digest("hex") };
}

const source = path.resolve(regenerate ? prepared : args[0] || process.env.OLD_GENG_SOURCE || prepared);
if (regenerate) {
  for (const file of [original, weathered, weave, portrait]) fs.accessSync(file, fs.constants.R_OK);
  fs.mkdirSync(path.join(repository, "tmp"), { recursive: true });
  fs.mkdirSync(authoring, { recursive: true });
  const scratch = fs.mkdtempSync(path.join(repository, "tmp/OldGengBuild-"));
  const donor = path.join(scratch, "Model_OldGengBindDonor.glb");
  RunNode([converter, original, "--crown", crown, "--out", donor]);
  const job = path.join(scratch, "Data_OldGengBake.json");
  fs.writeFileSync(job, JSON.stringify({
    donor, body: weathered, rigged: source, scratch, weave, portrait,
    blend: path.join(authoring, "Model_OldGengWeathered.blend"),
    atlasScript: path.join(import.meta.dirname, "Script_BakeOldGengAtlas.py"),
    python: process.env.OLD_GENG_PYTHON || "python",
  }));
  const argumentsFile = path.join(scratch, "Data_BlenderArgs.json");
  fs.writeFileSync(argumentsFile, JSON.stringify([job]));
  RunNode([path.join(repository, "scripts/Script_BlenderMcp.mjs"), "start", "--batch",
    path.join(project, "_blender/Script_PrepareOldGeng.py"), "--batch-args", argumentsFile]);
}

const sourceBytes = fs.readFileSync(source);
const sourceDoc = JSON.parse(sourceBytes.subarray(20, 20 + sourceBytes.readUInt32LE(12)));
if (sourceDoc.skins?.length !== 1 || sourceDoc.materials?.length !== 1 || sourceDoc.images?.length !== 3) {
  throw Error("Old Geng needs one X Bot skin and one material with color, normal and roughness atlases");
}

RunNode([converter, source, "--crown", crown, "--out", "Model/Character/Model_OldGeng.glb"]);
const reportFile = path.join(project, "Model/Character/Data_OldGeng.json");
const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
report.script = "_import/Script_BuildOldGeng.mjs";
report.input = { file: path.basename(source), sha256: report.source.sha256, skins: sourceDoc.skins.length, joints: sourceDoc.skins[0].joints.length };
if (source === prepared) {
  report.appearance = {
    geometry: Describe(weathered), bindDonor: Describe(original),
    clothRelief: { ...Describe(weave), role: "cotton-hemp yarn relief", provider: "OpenAI built-in imagegen", tier: 1 },
    faceGuide: "_import/Data_OldGengFace.json", portrait: Describe(portrait),
    skinPreparation: "_blender/Script_PrepareOldGeng.py", textureBake: "_import/Script_BakeOldGengAtlas.py",
  };
}
report.reconstructionScope = [
  "老耿的脸型、灰发、灰色旧中式上衣、束腰、绑腿及草鞋按角色风尘与战损参考设计，属于本作创作外观。",
  "手腕、领口、腰摆及下肢接缝、骨架、蒙皮与动作适配属于游戏表现。",
];
report.historicalReferences = [];
report.facing = { sourceForward: "+Z", actorForward: "-Z", evidence: "Script_ModelFacingTest.mjs" };
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");

RunNode([path.join(import.meta.dirname, "Script_BakeOldGengContacts.mjs")]);
RunNode([path.join(import.meta.dirname, "Script_HairGroomBuild.mjs"), "OldGeng_Cast", "Game_OldGeng"]);
