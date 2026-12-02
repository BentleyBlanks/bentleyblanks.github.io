// Rebuild Luo from the archived Tripo donor, the verified V13 bind source and Blender's sculpt recipe.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";

const project = path.resolve(import.meta.dirname, "..");
const root = path.dirname(project);
const blender = path.join(root, "scripts/Script_BlenderMcp.mjs");
const prepare = path.join(project, "_blender/Script_PrepareSquadLeaderLuo.py");
const python = process.env.LUO_PYTHON || "python";
const baseRevision = "6e0ff44db7d82ef1292aae83842eff6b29437caf";
const assets = path.join(project, "Model/Character");
const fixedInputs = {
  headScan: ["Model_LuoOriginalHeadHigh.glb", "fdd5a636103d21574e8c0907297a1cd0e439e57a0e632e0fbbbc7c58a8f39a46"],
  depthGuide: ["Depth_LuoFaceImagegen.png", "d660e5be7822f4ccf0d641f9142ff1872dc514557916cef044ea472578ec790f"],
  cotton: ["Texture_LuoCottonDrillMacro.png", "b82c8f2d1087deba297f96e67a3f123e57f30c4eefa50cb614da6b9b29554208"],
  face: ["Ref_SquadLeaderLuo_Head_Battleworn_2K_V2.png", "0033589572ffeefa8000a746826f85895832230aa87ae2f09b8a770ff2e9e047"],
  bind: ["Model_SquadLeaderLuoOnlineRig.glb", "643047adfec7216b844d3c4de02bd4aa14399d39a44b9ef1aac04dc2d296b4fa"],
  dirty: ["Model_SquadLeaderLuoDirty_Merged_V4_Bones.glb", "c2a1984ad8d075cf964794d34c73484f22aa0766c531f202eb87aa92c607cf3a"],
};

const args = process.argv.slice(2);
const saveSource = args.includes("--save-source");
const paths = args.filter(arg => arg !== "--save-source");
if (paths.length > 1 || paths.some(arg => arg.startsWith("--"))) {
  throw new Error("Usage: node Script_BuildSquadLeaderLuo.mjs [authoring directory] [--save-source]");
}
const authoring = path.resolve(paths[0] || process.env.LUO_AUTHORING ||
  "C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/LuoBattlewornReference_20261201");

function Run(command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd: root, stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit", windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error("Build stage failed: " + args[0] + " (" + result.status + ")");
  return result.stdout;
}

const inputs = {};
for (const [key, [name, expected]] of Object.entries(fixedInputs)) {
  const file = path.join(authoring, "Inputs", name);
  const hash = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  if (hash !== expected) throw new Error("Unexpected Luo source hash: " + file);
  inputs[key] = file;
}

fs.mkdirSync(path.join(root, "tmp"), { recursive: true });
const scratch = fs.mkdtempSync(path.join(root, "tmp/LuoBuild-"));
const job = {
  ...inputs, scratch,
  headDepth: path.join(scratch, "Data_LuoHeadDepth.f32"),
  guideRelief: path.join(scratch, "Data_LuoGuideRelief.f32"),
  normalized: path.join(scratch, "Source_SquadLeaderLuoV4Normalized.glb"),
  report: path.join(scratch, "Data_SquadLeaderLuoV13.json"),
  blend: saveSource ? path.join(authoring, "Scene_SquadLeaderLuoFacialFabric.blend") : null,
};
fs.writeFileSync(job.report, Run("git", ["show", baseRevision + ":Taierzhuang1938/Model/Character/Data_SquadLeaderLuo.json"], true));
const jobFile = path.join(scratch, "Data_LuoJob.json");
const batchArgs = path.join(scratch, "Data_BlenderArgs.json");
fs.writeFileSync(jobFile, JSON.stringify(job));
fs.writeFileSync(batchArgs, JSON.stringify([jobFile]));
Run(process.execPath, [
  path.join(import.meta.dirname, "Script_BuildXBotRigCharacter.mjs"),
  job.dirty, "--crown", "1.791", "--out", job.normalized,
]);
Run(process.execPath, [path.join(import.meta.dirname, "Script_LuoHeadDepth.mjs"), job.headScan, job.headDepth, job.depthGuide, job.guideRelief]);
Run(process.execPath, [blender, "start", "--task", "LuoRebuild", "--batch", prepare, "--batch-args", batchArgs]);
const bake = path.join(import.meta.dirname, "Script_BakeSquadLeaderLuo.py");
Run(python, ["-X", "utf8", bake, jobFile]);
if (saveSource) {
  fs.writeFileSync(batchArgs, JSON.stringify([jobFile, "--maps"]));
  Run(process.execPath, [blender, "start", "--task", "LuoPackMaps", "--batch", prepare, "--batch-args", batchArgs]);
}
for (const name of ["Model_SquadLeaderLuo.glb", "Data_SquadLeaderLuo.json"]) {
  fs.copyFileSync(path.join(scratch, name), path.join(assets, name));
}
Run(process.execPath, [path.join(import.meta.dirname, "Script_HairGroomBuild.mjs"), "Game_SquadLeaderLuo"]);
Run(python, ["-X", "utf8", path.join(import.meta.dirname, "Script_BakeCampaignAppearances.py"), "--appearance", "SquadLeaderLuo"]);
