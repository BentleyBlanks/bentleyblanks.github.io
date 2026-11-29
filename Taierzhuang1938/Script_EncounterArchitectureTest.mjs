// 遭遇设计与关卡架构防回退门禁（纯 Node，毫秒级，零 three 依赖）。
//
// 守三条硬红线：
//   1. 遭遇/场景/变体数据模块 100% 纯 JSON（零旧账、零函数/RegExp/Set/Map/非有限数），
//      同时校验 Timeline/*.timeline.json 均通过 Timeline v2 资产契约（已登记的旧 v1 夹具除外）；
//   2. 通用遭遇/时间轴运行时模块（Script_Encounter* / Script_Timeline* 等）严禁新增具体节拍 ID
//      （如 "08d" / "09b" / "10c"）的硬编码特判；历史存量记在 Data_EncounterArchitectureBaseline.json，
//      实行「只减不增」棘轮，清理后须同步收紧基线；
//   3. 场景目录脚本（Scenes/**/Script_*.mjs）严禁反向依赖渲染/战斗引擎模块，且新增场景脚本
//      零节拍硬编码、既有过程脚本节拍字面量只减不增。
//
// 用法：
//   node Taierzhuang1938/Script_EncounterArchitectureTest.mjs            运行全部门禁与自测
//   node Taierzhuang1938/Script_EncounterArchitectureTest.mjs --report   打印剩余旧账明细
//   node Taierzhuang1938/Script_EncounterArchitectureTest.mjs --shrink   清理旧账后收紧基线（只允许减少，禁止增加）

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { TIMELINE_V2_SCHEMA, ValidateTimelineAsset } from "./Script_TimelineAsset.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const BASELINE_PATH = path.join(here, "Data_EncounterArchitectureBaseline.json");

const CORE_DATA_MODULES = Object.freeze([
  "Data_EncounterVariants.mjs",
  "Data_FirstLevelCampaign.mjs",
  "Data_Tuning_EncounterPlayStartup.mjs",
  "Data_XBotCharacters.mjs",
]);

const RUNTIME_FILE_RE = /^Script_(?:Encounter|Timeline|VillageStealth|MissionAreaGuard|FirstLevelOpeningTimeline|FirstLevelSquad|FirstLevelSpeaking|SandboxPlugin_Encounter).*\.mjs$/;
const BEAT_LITERAL_RE = /(["'`])((?:0[1-9]|1[0-8])[a-z])\1/gi;
const FORBIDDEN_SCENE_IMPORT_RE = /^(?:three$|\.\.?\/(?:.*\/)?Script_(?:Main|Combat|Vfx|Audio|Ai|Player|Hud|Post|EncounterPlay)\b)/;

/** 返回第一处不能原样写成 JSON 的路径与原因；完全纯 JSON 返回 null。 */
export function JsonProblem(value, at = "", seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return null;
  if (typeof value === "number") return Number.isFinite(value) ? null : `${at} = ${value}`;
  if (typeof value === "undefined") return `${at} 是 undefined`;
  if (typeof value === "function") return `${at} 是函数`;
  if (typeof value !== "object") return `${at} 是 ${typeof value}`;
  if (seen.has(value)) return null;
  seen.add(value);
  const proto = Object.getPrototypeOf(value);
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const problem = JsonProblem(value[i], `${at}[${i}]`, seen);
      if (problem) return problem;
    }
    return null;
  }
  if (proto !== Object.prototype && proto !== null) {
    return `${at} 是 ${value.constructor?.name || "非普通对象"}`;
  }
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    const problem = JsonProblem(v, `${at}.${k}`, seen);
    if (problem) return problem;
  }
  return null;
}

/** 剥离 JS 单行/多行注释，保留换行与字符串/正则字面量，便于准确行号扫描。 */
export function StripComments(src) {
  let out = "";
  let i = 0;
  let mode = "code";
  let quote = "";
  let prevToken = "";
  let inRegexClass = false;
  const regexAllowedAfter = new Set(["", "(", "[", "{", ",", ";", "=", ":", "?", "!", "&", "|", "^", "~", "+", "-", "*", "%", "<", ">", "\n"]);
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1];
    if (mode === "code") {
      if (ch === "/" && next === "/") { mode = "line"; out += "  "; i += 2; continue; }
      if (ch === "/" && next === "*") { mode = "block"; out += "  "; i += 2; continue; }
      if (ch === '"' || ch === "'" || ch === "`") { mode = "str"; quote = ch; out += ch; prevToken = ch; i++; continue; }
      if (ch === "/" && regexAllowedAfter.has(prevToken)) {
        mode = "regex"; inRegexClass = false; out += "/"; i++; continue;
      }
      out += ch;
      if (!/[ \t\r]/.test(ch)) prevToken = ch;
      i++;
    } else if (mode === "line") {
      if (ch === "\n") { mode = "code"; out += "\n"; prevToken = "\n"; }
      else out += " ";
      i++;
    } else if (mode === "block") {
      if (ch === "*" && next === "/") { mode = "code"; out += "  "; i += 2; }
      else { out += ch === "\n" ? "\n" : " "; i++; }
    } else if (mode === "str") {
      if (ch === "\\") { out += ch + (next || ""); i += 2; continue; }
      if (ch === quote) { mode = "code"; prevToken = quote; }
      out += ch;
      i++;
    } else if (mode === "regex") {
      if (ch === "\\") { out += ch + (next || ""); i += 2; continue; }
      if (ch === "[") inRegexClass = true;
      else if (ch === "]") inRegexClass = false;
      else if (ch === "/" && !inRegexClass) { mode = "code"; prevToken = "/"; }
      else if (ch === "\n") { mode = "code"; prevToken = "\n"; }
      out += ch;
      i++;
    }
  }
  return out;
}

/** 扫描 JS 源码中的具体节拍 ID 字符串字面量（跳过注释）。 */
export function ScanBeatLiterals(src) {
  const clean = StripComments(src);
  const lines = clean.split("\n");
  const counts = {};
  const hits = [];
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    for (const match of lines[lineIdx].matchAll(BEAT_LITERAL_RE)) {
      const beat = match[2].toLowerCase();
      counts[beat] = (counts[beat] || 0) + 1;
      hits.push({ line: lineIdx + 1, beat });
    }
  }
  return { counts, hits, total: hits.length };
}

/** 校验按「文件 → 节拍 ID → 次数」登记的只减不增棘轮。 */
export function EvaluateBeatRatchet(actualByFile, debtByFile) {
  const violations = [];
  const stale = [];
  const allFiles = new Set([...Object.keys(actualByFile), ...Object.keys(debtByFile)]);
  for (const file of [...allFiles].sort()) {
    const actual = actualByFile[file] || { counts: {}, hits: [], total: 0 };
    const debt = debtByFile[file] || null;
    if (!debt) {
      if (actual.total > 0) {
        const sample = actual.hits.slice(0, 5).map((h) => `L${h.line}:"${h.beat}"`).join(", ");
        violations.push(`${file} 出现 ${actual.total} 处节拍硬编码（${sample}）——通用运行时禁止按节拍写特判，请迁到 Data_Play*.mjs 或 Timeline/*.timeline.json`);
      }
      continue;
    }
    if (!(file in actualByFile)) {
      stale.push(`基线中登记的 ${file} 已不存在，请运行 --shrink 删除`);
      continue;
    }
    for (const [beat, count] of Object.entries(actual.counts)) {
      const max = debt[beat] || 0;
      if (count > max) {
        const lines = actual.hits.filter((h) => h.beat === beat).map((h) => `L${h.line}`).join(",");
        violations.push(`${file} 中节拍 "${beat}" 硬编码增加（实际 ${count} > 基线 ${max}，行 ${lines}）——禁止新增节拍硬编码`);
      }
    }
    for (const [beat, max] of Object.entries(debt)) {
      const count = actual.counts[beat] || 0;
      if (count < max) {
        stale.push(`${file} 中节拍 "${beat}" 旧账已减少（${max} → ${count}），请运行 --shrink 收紧基线`);
      }
    }
  }
  return { violations, stale };
}

/** 校验按「文件 → 总次数」登记的只减不增棘轮（用于场景过程脚本防膨胀）。 */
export function EvaluateTotalRatchet(actualTotals, debtTotals) {
  const violations = [];
  const stale = [];
  const allFiles = new Set([...Object.keys(actualTotals), ...Object.keys(debtTotals)]);
  for (const file of [...allFiles].sort()) {
    const actual = actualTotals[file];
    const max = debtTotals[file];
    if (max === undefined) {
      if (actual > 0) {
        violations.push(`${file} 新增了 ${actual} 处节拍硬编码——新场景脚本禁止手写节拍过程演出，请改用纯数据表与 Timeline v2`);
      }
      continue;
    }
    if (actual === undefined) {
      stale.push(`基线中登记的 ${file} 已不存在，请运行 --shrink 删除`);
      continue;
    }
    if (actual > max) {
      violations.push(`${file} 节拍硬编码数膨胀（实际 ${actual} > 基线 ${max}）——禁止向既有过程脚本继续堆砌节拍分支`);
    } else if (actual < max) {
      stale.push(`${file} 节拍硬编码已减少（${max} → ${actual}），请运行 --shrink 收紧基线`);
    }
  }
  return { violations, stale };
}

function RunSelfTests() {
  assert.equal(JsonProblem({ a: 1, b: [true, null, "x"], c: Object.freeze({ d: 0 }) }), null);
  assert.ok(JsonProblem({ fn: () => {} })?.includes("函数"));
  assert.ok(JsonProblem({ re: /abc/ })?.includes("RegExp"));
  assert.ok(JsonProblem({ s: new Set([1]) })?.includes("Set"));
  assert.ok(JsonProblem({ n: Number.NaN })?.includes("NaN"));
  assert.ok(JsonProblem({ arr: [1, undefined] })?.includes("undefined"));

  const sample = [
    '// 注释里的 "09b" 与 \'10c\' 必须忽略',
    '/* 块注释里的 "08d" 也必须忽略 */',
    'const url = "http://example.com/09b";',
    'const re = /["\']09b["\']/;',
    'if (beat.id === "09b" || beat.id === \'10c\') return `08d`;',
    'const ok = "10cm" + "99z" + "00a";',
  ].join("\n");
  const scanned = ScanBeatLiterals(sample);
  assert.deepEqual(scanned.counts, { "09b": 1, "10c": 1, "08d": 1 }, "StripComments/ScanBeatLiterals must ignore comments, URLs, regexes, and non-beat strings");
  assert.deepEqual(scanned.hits.map((h) => h.line), [5, 5, 5], "Line numbers must stay intact after stripping comments");

  const rNewFile = EvaluateBeatRatchet({ "Script_New.mjs": ScanBeatLiterals('if (id === "10c") {}') }, {});
  assert.equal(rNewFile.violations.length, 1, "Unlisted runtime file with beat literal must fail");
  const rGrow = EvaluateBeatRatchet({ "A.mjs": { counts: { "09b": 3 }, hits: [{ line: 1, beat: "09b" }], total: 3 } }, { "A.mjs": { "09b": 2 } });
  assert.equal(rGrow.violations.length, 1, "Increased beat debt must fail");
  const rNewBeat = EvaluateBeatRatchet({ "A.mjs": { counts: { "09b": 2, "10c": 1 }, hits: [{ line: 2, beat: "10c" }], total: 3 } }, { "A.mjs": { "09b": 2 } });
  assert.equal(rNewBeat.violations.length, 1, "New beat ID in listed file must fail");
  const rShrink = EvaluateBeatRatchet({ "A.mjs": { counts: { "09b": 1 }, hits: [{ line: 1, beat: "09b" }], total: 1 } }, { "A.mjs": { "09b": 2 } });
  assert.equal(rShrink.violations.length, 0);
  assert.equal(rShrink.stale.length, 1, "Reduced debt must trigger baseline shrink reminder");
}

function ListRecursive(dir, relPrefix = "") {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...ListRecursive(path.join(dir, entry.name), rel));
    else out.push(rel);
  }
  return out.sort();
}

async function Main() {
  RunSelfTests();
  const reportMode = process.argv.includes("--report");
  const shrinkMode = process.argv.includes("--shrink");
  const baseline = JSON.parse(fs.readFileSync(BASELINE_PATH, "utf8"));
  assert.equal(baseline.schema, "tengxian-encounter-architecture-baseline/1");
  assert.equal(baseline.version, 1);

  const failures = [];
  let checks = 0;
  const Check = (ok, message) => { checks += 1; if (!ok) failures.push(message); };

  // --- 1. 遭遇与关卡数据 100% 纯 JSON（零旧账） + Timeline v2 资产校验 ---------------------
  const sceneFiles = ListRecursive(path.join(here, "Scenes"), "Scenes");
  const sceneDataModules = sceneFiles.filter((f) => /(?:^|\/)Data_[^/]+\.mjs$/.test(f));
  const toolLevelFlowData = fs.readdirSync(path.join(here, "AdvancedTools"))
    .filter((f) => /^Data_LevelFlow.*\.mjs$/.test(f))
    .map((f) => `AdvancedTools/${f}`)
    .sort();
  const dataModules = [...new Set([...CORE_DATA_MODULES, ...sceneDataModules, ...toolLevelFlowData])].sort();

  for (const rel of dataModules) {
    const mod = await import(pathToFileURL(path.join(here, rel)).href);
    const problems = [];
    for (const [name, value] of Object.entries(mod)) {
      const problem = JsonProblem(value, name);
      if (problem) problems.push(problem);
    }
    Check(problems.length === 0, `${rel} 必须保持 100% 纯 JSON（禁止函数或非 JSON 值）：${problems.slice(0, 3).join("；")}`);
  }

  const sceneJsonFiles = sceneFiles.filter((f) => f.endsWith(".json"));
  for (const rel of sceneJsonFiles) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(path.join(here, rel), "utf8")); }
    catch { Check(false, `${rel} 不是合法 JSON`); continue; }
    const hasVersion = doc && typeof doc === "object" && !Array.isArray(doc)
      && ["schema", "format", "version", "schemaVersion"].some((k) => k in doc);
    Check(hasVersion, `${rel} 缺少版本号字段（schema / format / version 之一）`);
  }

  const legacyV1 = new Set(baseline.legacyTimelineV1 || []);
  const timelineFiles = ListRecursive(path.join(here, "Timeline"), "Timeline").filter((f) => f.endsWith(".timeline.json"));
  for (const rel of timelineFiles) {
    let doc = null;
    try { doc = JSON.parse(fs.readFileSync(path.join(here, rel), "utf8")); }
    catch { Check(false, `${rel} 不是合法 JSON`); continue; }
    if (legacyV1.has(rel)) {
      Check(doc && typeof doc === "object", `${rel}（旧 v1 夹具）应为合法对象`);
      continue;
    }
    Check(doc?.schema === TIMELINE_V2_SCHEMA, `${rel} 必须使用 ${TIMELINE_V2_SCHEMA} schema`);
    const validation = ValidateTimelineAsset(doc);
    Check(validation.ok, `${rel} 未通过 Timeline v2 校验：${(validation.errors || []).slice(0, 3).join("；")}`);
  }

  // --- 2. 通用运行时零节拍硬编码棘轮（只减不增） --------------------------------------------
  const runtimeFiles = fs.readdirSync(here)
    .filter((f) => RUNTIME_FILE_RE.test(f) && !/Test/.test(f))
    .sort();
  const actualRuntime = {};
  for (const rel of runtimeFiles) {
    actualRuntime[rel] = ScanBeatLiterals(fs.readFileSync(path.join(here, rel), "utf8"));
  }
  const runtimeRatchet = EvaluateBeatRatchet(actualRuntime, baseline.runtimeBeatDebt || {});

  // --- 3. 场景目录脚本纯净度与防膨胀棘轮 ---------------------------------------------------
  const sceneScripts = sceneFiles.filter((f) => /(?:^|\/)Script_[^/]+\.mjs$/.test(f));
  const actualSceneTotals = {};
  for (const rel of sceneScripts) {
    const raw = fs.readFileSync(path.join(here, rel), "utf8");
    const stripped = StripComments(raw);
    for (const match of stripped.matchAll(/(?:from|import\s*\()\s*["']([^"']+)["']/g)) {
      const spec = match[1];
      Check(!FORBIDDEN_SCENE_IMPORT_RE.test(spec), `${rel} 禁止依赖运行时/渲染模块 "${spec}"（场景脚本须保持纯规则、零引擎耦合）`);
    }
    actualSceneTotals[rel] = ScanBeatLiterals(raw).total;
  }
  const sceneRatchet = EvaluateTotalRatchet(actualSceneTotals, baseline.sceneScriptBeatDebt || {});

  if (reportMode) {
    const rtTotal = Object.values(actualRuntime).reduce((s, r) => s + r.total, 0);
    const scTotal = Object.values(actualSceneTotals).reduce((s, n) => s + n, 0);
    console.log(`[encounterArch] 剩余节拍硬编码旧账：运行时 ${rtTotal} 处，场景脚本 ${scTotal} 处`);
    for (const [file, info] of Object.entries(actualRuntime)) {
      if (info.total) console.log(`  runtime ${file}: ${JSON.stringify(info.counts)}`);
    }
    for (const [file, count] of Object.entries(actualSceneTotals)) {
      if (count) console.log(`  scene   ${file}: ${count}`);
    }
  }

  if (shrinkMode) {
    const blocked = [...runtimeRatchet.violations, ...sceneRatchet.violations];
    assert.equal(blocked.length, 0, `--shrink 只能收紧基线，发现新增/超标项已拒绝写入：\n  ${blocked.join("\n  ")}`);
    const nextRuntimeDebt = {};
    for (const file of Object.keys(baseline.runtimeBeatDebt || {}).sort()) {
      const counts = actualRuntime[file]?.counts || {};
      const kept = {};
      for (const beat of Object.keys(counts).sort()) {
        if (counts[beat] > 0) kept[beat] = counts[beat];
      }
      if (Object.keys(kept).length) nextRuntimeDebt[file] = kept;
    }
    const nextSceneDebt = {};
    for (const file of Object.keys(baseline.sceneScriptBeatDebt || {}).sort()) {
      const total = actualSceneTotals[file] || 0;
      if (total > 0) nextSceneDebt[file] = total;
    }
    const next = { ...baseline, runtimeBeatDebt: nextRuntimeDebt, sceneScriptBeatDebt: nextSceneDebt };
    fs.writeFileSync(BASELINE_PATH, JSON.stringify(next, null, 2) + "\n", "utf8");
    console.log("[encounterArch] 已收紧 Data_EncounterArchitectureBaseline.json");
    return;
  }

  for (const msg of [...runtimeRatchet.violations, ...runtimeRatchet.stale, ...sceneRatchet.violations, ...sceneRatchet.stale]) {
    Check(false, msg);
  }

  assert.equal(failures.length, 0, `遭遇架构防回退门禁：${failures.length} 条不通过\n  ${failures.slice(0, 30).join("\n  ")}`);
  const rtDebtCount = Object.values(actualRuntime).reduce((s, r) => s + r.total, 0);
  const scDebtCount = Object.values(actualSceneTotals).reduce((s, n) => s + n, 0);
  console.log(`ok  遭遇架构防回退门禁：${checks} 项检查全过（${dataModules.length} 份纯 JSON 数据零旧账，${timelineFiles.length} 份时间轴校验，${runtimeFiles.length} 份运行时模块 / 剩余节拍旧账 ${rtDebtCount} 处，${sceneScripts.length} 份场景脚本零引擎耦合 / 剩余旧账 ${scDebtCount} 处）`);
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  await Main();
}
