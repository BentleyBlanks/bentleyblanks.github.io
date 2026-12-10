import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PUBLISH_SOURCE_PATHS, ScopePublication, CheckPublication, PublicationHome } from "./Script_PublishScope.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "PublishScopeTest-"));
function Write(file, value = "fixture") {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), value);
}
try {
  Write("Taierzhuang1938/index.html", "game");
  Write("Taierzhuang1938/Scenes/FirstLevel/Scene_FirstLevel.json");
  Write("Taierzhuang1938/Animation/BackRifleRun/Animation_BackRifleRunMotion.glb", "glb");
  Write("Taierzhuang1938/Animation/BackRifleRun/Data_BackRifleRun.json", "{}");
  Write("Taierzhuang1938/Animation/BackRifleRun/index.html", "review-subpage");
  Write("Taierzhuang1938/BgmReview/index.html", "bgm-review");
  Write("Taierzhuang1938/BgmReview/Audio/Candidate.mp3", "audio");
  Write("Taierzhuang1938/docs/Data_AgentReference.md", "doc");
  Write("Taierzhuang1938/EnvironmentEditor.html", "env-editor");
  Write("Taierzhuang1938/Probe.html", "probe");
  Write("Taierzhuang1938/Tool_FirstLevelSpaceMap.html", "space-map");
  Write("Taierzhuang1938/FutureSubpage/Demo.html", "future-subpage");
  Write("Taierzhuang1938/AdvancedTools/ControlCenter.html");
  Write("Taierzhuang1938/AssetPipeline/Data_AssetStandards.json");
  for (const file of PUBLISH_SOURCE_PATHS.slice(1)) Write(file, "mat");
  for (const file of ["TunnelLight1943/index.html", "BehindTheLines/Play/index.wasm", "Model/Unused/Old.glb", "2016/index.html", "index.html"])
    Write(file, "old-project");
  const initialProblems = CheckPublication(root);
  assert.ok(initialProblems.some(problem => problem.includes("TunnelLight1943")));
  assert.ok(initialProblems.some(problem => problem.includes("AdvancedTools")), "AdvancedTools 不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("AssetPipeline")), "资产导出规范不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("BgmReview")), "BgmReview 不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("Taierzhuang1938/docs")), "docs 不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("BackRifleRun/index.html")), "动作审查子页不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("EnvironmentEditor.html")), "环境编辑器子页不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("Probe.html")), "渲染探针子页不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("Tool_FirstLevelSpaceMap.html")), "空间图模板子页不属于发布范围");
  assert.ok(initialProblems.some(problem => problem.includes("FutureSubpage/Demo.html")), "任何新增子页面都不属于发布范围");
  ScopePublication(root, { revision: "test-revision" });
  assert.deepEqual(CheckPublication(root), []);
  assert.equal(fs.readFileSync(path.join(root, "index.html"), "utf8"), PublicationHome());
  assert.equal(fs.readFileSync(path.join(root, "Taierzhuang1938/index.html"), "utf8"), "game");
  assert.equal(fs.readFileSync(path.join(root, "Taierzhuang1938/Animation/BackRifleRun/Animation_BackRifleRunMotion.glb"), "utf8"), "glb");
  assert.equal(fs.readFileSync(path.join(root, "Taierzhuang1938/Animation/BackRifleRun/Data_BackRifleRun.json"), "utf8"), "{}");
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, "Data_Publication.json"))).revision, "test-revision");
  assert.equal(fs.existsSync(path.join(root, "TunnelLight1943")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/AdvancedTools")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/AssetPipeline")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/BgmReview")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/docs")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/Animation/BackRifleRun/index.html")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/EnvironmentEditor.html")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/Probe.html")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/Tool_FirstLevelSpaceMap.html")), false);
  assert.equal(fs.existsSync(path.join(root, "Taierzhuang1938/FutureSubpage")), false);
  assert.equal(fs.existsSync(path.join(root, "Model/Unused")), false);
  assert.equal(ScopePublication(root).removedBytes, 0, "重复裁剪保持有效");
  Write(".git", "gitdir: elsewhere");
  assert.throws(() => ScopePublication(root), /拒绝/);
  assert.equal(fs.readFileSync(path.join(root, "Taierzhuang1938/index.html"), "utf8"), "game", "拒绝修改 worktree");
  console.log("PublishScopeTest ok: old projects excluded, current game and shared assets preserved, root routing and worktree guard");
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
