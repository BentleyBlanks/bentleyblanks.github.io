
// Rebuild Donggua from a Blender-prepared source, or rebuild the source from the reference and bind donor.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const project = path.resolve(import.meta.dirname, "..");
const repository = path.dirname(project);
const authoring = path.resolve(process.env.DONGGUA_AUTHORING ||
  "C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/DongguaReference_20261201");
const references = path.resolve(process.env.DONGGUA_REFERENCES ||
  "C:/Users/Bentl/OneDrive/Sync/饮河/FPS/角色/Tripo/03_冬瓜");
const legacy = path.resolve(process.env.DONGGUA_BIND_DONOR || path.join(references, "Donggua_Merged_V3_Local_Bones.glb"));
const body = path.resolve(process.env.DONGGUA_BATTLEWORN_BODY ||
  path.join(references, "临时文件/修复与合并/Dirty/Model_DongguaDirty_Merged_V8.glb"));
const weave = path.resolve(process.env.DONGGUA_WEAVE || path.join(authoring, "Inputs/Texture_DongguaCottonTwill_Imagegen.png"));
const skinSample = path.resolve(process.env.DONGGUA_SKIN_SAMPLE || path.join(authoring, "Inputs/Texture_DongguaSkinPores_Imagegen.png"));
const rigged = path.join(authoring, "Rebuild/Source_DongguaBattlewornRigged.glb");
const converter = path.join(import.meta.dirname, "Script_BuildXBotRigCharacter.mjs");
const crown = "1.8350000381469727";
const args = process.argv.slice(2);
const regenerate = args[0] === "--prepare";
if (regenerate) args.shift();
if (args.length > 1 || (regenerate && args.length) || args[0]?.startsWith("--")) {
  throw new Error("Usage: node Taierzhuang1938/_import/Script_BuildDonggua.mjs [prepared.glb | --prepare]");
}

function RunNode(args) {
  const result = spawnSync(process.execPath, args, {
    cwd: repository, stdio: "inherit", windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Build stage failed: " + args[0] + " (" + result.status + ")");
}
function Describe(file) {
  const bytes = fs.readFileSync(file);
  return { file: path.basename(file), sha256: createHash("sha256").update(bytes).digest("hex") };
}

const source = path.resolve(regenerate ? rigged : args[0] || process.env.DONGGUA_SOURCE || rigged);
if (regenerate) {
  for (const file of [legacy, body, weave, skinSample]) fs.accessSync(file, fs.constants.R_OK);
  fs.mkdirSync(path.join(repository, "tmp"), { recursive: true });
  const scratch = fs.mkdtempSync(path.join(repository, "tmp/DongguaBuild-"));
  const donor = path.join(scratch, "Model_DongguaBindDonor.glb");
  RunNode([converter, legacy, "--crown", crown, "--out", donor]);
  const job = path.join(scratch, "Data_DongguaBake.json");
  fs.writeFileSync(job, JSON.stringify({
    donor, body, scratch, rigged, weave, skinSample, standalone: true,
    atlasScript: path.join(import.meta.dirname, "Script_BakeDongguaAtlas.py"),
    python: process.env.DONGGUA_PYTHON || "python",
  }));
  const blenderArgs = path.join(scratch, "Data_BlenderArgs.json");
  fs.writeFileSync(blenderArgs, JSON.stringify([job]));
  RunNode([
    path.join(repository, "scripts/Script_BlenderMcp.mjs"), "start",
    "--batch", path.join(project, "_blender/Script_PrepareDonggua.py"), "--batch-args", blenderArgs,
  ]);
}

const sourceBytes = fs.readFileSync(source);
const doc = JSON.parse(sourceBytes.subarray(20, 20 + sourceBytes.readUInt32LE(12)));
if (doc.skins?.length !== 1) throw new Error("冬瓜输入需要一套完整骨架与蒙皮");

RunNode([converter, source, "--crown", crown, "--out", "Model/Character/Model_Donggua.glb"]);

const reportFile = path.join(project, "Model/Character/Data_Donggua.json");
const report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
report.script = "_import/Script_BuildDonggua.mjs";
report.input = { file: path.basename(source), sha256: report.source.sha256, skins: doc.skins.length };
if (source === rigged || path.basename(source) === path.basename(rigged)) {
  report.appearance = {
    geometry: Describe(body),
    bindDonor: Describe(legacy),
    materialSamples: [
      { ...Describe(weave), role: "cotton yarn relief", provider: "OpenAI built-in imagegen", tier: 1 },
      { ...Describe(skinSample), role: "skin pore relief", provider: "OpenAI built-in imagegen", tier: 1 },
    ],
    layers: ["cotton twill and dust", "pigmentation and pores", "surface abrasions"],
    textureBake: "_import/Script_BakeDongguaAtlas.py",
    skinPreparation: "_blender/Script_PrepareDonggua.py",
  };
}
report.reconstructionScope = [
  "冬瓜的脸型、灰色旧军服、补丁、软军帽、绑腿和草鞋按风尘与战损参考设计，属于本作创作外观。",
  "人物骨架、蒙皮与动作适配属于游戏表现。",
];
report.historicalReferences = [];
fs.writeFileSync(reportFile, JSON.stringify(report, null, 2) + "\n");
