// Script_TelegraphRangeTest.mjs — 王铭章绝笔电报发报玩法测试场纯 Node 回归（毫秒级）。
//
// 守六件事：
//   1. Data_TelegraphRange.mjs 零 three、纯 JSON 可序列化、史实电文与标准四位电码完整；
//   2. Scenes/TestTelegraph/Scene_TestTelegraph.json 过 ValidateScene 校验；
//   3. 点划时长分类与实时按压预览（ClassifyKeyStroke / PreviewKeyHold）边界准确；
//   4. 点划实按模式（morse）完整敲完王铭章 6 段史实绝笔电报，期间按预定报段触发炮击断线、
//      断线时按电键空响无效、长按重接松手缓退不清零、接回后发毕全电；
//   5. 错码策略对照：forgiving 单码重按 vs strictGroup 整组作废重拍；
//   6. 简拍按组模式（tapGroup）与四位全码模式（strictDigits）均可完整发毕。

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TELEGRAPH_RANGE_ID,
  TELEGRAPH_ANCHORS,
  TELEGRAPH_KEYING_MODES,
  TELEGRAPH_TEXT_PRESETS,
  TELEGRAPH_ERROR_POLICIES,
  MORSE_DIGITS,
  TELEGRAPH_TIMING,
  WANG_TELEGRAM_FULL,
  WANG_TELEGRAM_CORE,
  WANG_TELEGRAM_META,
  TELEGRAPH_EARLIER_DRAFTS,
  TELEGRAPH_RANGE_PHASE,
} from "./Data_TelegraphRange.mjs";
import {
  STROKE_DIT,
  STROKE_DAH,
  ClassifyKeyStroke,
  PreviewKeyHold,
  BuildTelegramPlan,
  TelegraphKeySession,
} from "./Script_TelegraphKeyRules.mjs";
import { ValidateScene } from "./Script_SceneDoc.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let checks = 0;
const Check = (ok, msg) => { assert.ok(ok, msg); checks += 1; };

// 1. 纯数据契约与史实电文完整性
{
  const dataSrc = fs.readFileSync(path.join(here, "Data_TelegraphRange.mjs"), "utf8");
  const rulesSrc = fs.readFileSync(path.join(here, "Script_TelegraphKeyRules.mjs"), "utf8");
  const stripComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  Check(!/from\s+["']three["']/.test(stripComments(dataSrc)), "Data_TelegraphRange.mjs 零 three 依赖");
  Check(!/from\s+["']three["']/.test(stripComments(rulesSrc)), "Script_TelegraphKeyRules.mjs 零 three 依赖");
  Check(!/Math\.random/.test(stripComments(rulesSrc)), "Script_TelegraphKeyRules.mjs 禁止 Math.random");

  const payload = {
    TELEGRAPH_RANGE_ID,
    TELEGRAPH_ANCHORS,
    TELEGRAPH_KEYING_MODES,
    TELEGRAPH_TEXT_PRESETS,
    TELEGRAPH_ERROR_POLICIES,
    MORSE_DIGITS,
    TELEGRAPH_TIMING,
    WANG_TELEGRAM_FULL,
    WANG_TELEGRAM_CORE,
    WANG_TELEGRAM_META,
    TELEGRAPH_EARLIER_DRAFTS,
    TELEGRAPH_RANGE_PHASE,
  };
  assert.deepEqual(JSON.parse(JSON.stringify(payload)), payload, "Data_TelegraphRange 全部导出可无损 JSON 序列化");
  checks += 1;

  const joined = WANG_TELEGRAM_FULL.map((s) => s.phrase).join("");
  Check(joined === WANG_TELEGRAM_META.fullText, `6 段拼接与史实全电逐字一致：${joined}`);
  Check(WANG_TELEGRAM_CORE.map((s) => s.phrase).join("") === WANG_TELEGRAM_META.coreText, "核心短版与 4 段拼接一致");
  Check(Object.keys(MORSE_DIGITS).length === 10 && Object.values(MORSE_DIGITS).every((p) => p.length === 5),
    "国际摩尔斯 0–9 数字码表齐备且均为 5 码长");
}

// 2. 独立场景 JSON 校验
{
  const sceneDoc = JSON.parse(fs.readFileSync(path.join(here, "Scenes", "TestTelegraph", "Scene_TestTelegraph.json"), "utf8"));
  const v = ValidateScene(sceneDoc);
  Check(v.ok, `TestTelegraph 场景 JSON 通过 ValidateScene：${v.errors.join("；")}`);
  Check(sceneDoc.id === "TestTelegraph" && sceneDoc.markers.some((m) => m.id === "Key_Brass"),
    "场景包含黄铜电键锚点 Key_Brass");
}

// 3. 点划时长判定与按压实时预览
{
  Check(ClassifyKeyStroke(0) === null, "0 秒不产出有效电码");
  Check(ClassifyKeyStroke(0.03) === STROKE_DIT, "极快轻点识别为点 (.)");
  Check(ClassifyKeyStroke(TELEGRAPH_TIMING.ditDahSplitS - 0.01) === STROKE_DIT, "分界以下识别为点 (.)");
  Check(ClassifyKeyStroke(TELEGRAPH_TIMING.ditDahSplitS) === STROKE_DAH, "达到分界阈值识别为划 (-)");
  Check(ClassifyKeyStroke(0.36) === STROKE_DAH, "长按识别为划 (-)");

  const pShort = PreviewKeyHold(0.08);
  const pLong = PreviewKeyHold(0.26);
  Check(pShort.active && !pShort.crossedSplit && pShort.symbol === STROKE_DIT, "短按预览显示点");
  Check(pLong.active && pLong.crossedSplit && pLong.symbol === STROKE_DAH && pLong.ratio > pLong.splitFrac, "长按过线预览切换为划");
}

// 4. 点划实按完整跑通王铭章 6 段史实绝笔 + 炮击断线 + 缓退重接
{
  const events = [];
  const sess = new TelegraphKeySession({
    mode: "morse",
    preset: "full",
    errorPolicy: "forgiving",
    shellingEnabled: true,
    onEvent: (type, payload) => events.push({ type, ...payload }),
  });

  const plan = BuildTelegramPlan("full", "morse");
  Check(plan.totalSegments === 6 && plan.totalGroups === 12, "史实全电点划模式为 6 报段 / 12 码组");

  let hitBreak = false;
  let guard = 0;
  while (sess.phase !== "done" && guard < 200) {
    guard += 1;
    if (sess.phase === "broken") {
      hitBreak = true;
      // 断线状态下按电键必须无效且记录空响
      const dead = sess.KeyDown("player");
      Check(!dead.accepted && dead.deadClick && !dead.sidetone, "断线时按电键空响无效且不出侧音");

      // 长按 0.6 s 后故意松手 0.2 s，验证缓退不清零，再按满接通
      sess.SetReconnectHolding(true);
      for (let i = 0; i < 6; i += 1) sess.Update(0.1);
      const midProg = sess.reconnectProgress;
      Check(midProg > 0.45 && midProg < 0.6, `重接长按 0.6 s 进度约 50%（实测 ${midProg.toFixed(2)}）`);
      sess.SetReconnectHolding(false);
      sess.Update(0.1);
      sess.Update(0.1);
      Check(sess.reconnectProgress > 0.3 && sess.reconnectProgress < midProg,
        `松手后进度缓退但不清零（${midProg.toFixed(2)} → ${sess.reconnectProgress.toFixed(2)}）`);
      sess.SetReconnectHolding(true);
      for (let i = 0; i < 12 && sess.phase === "broken"; i += 1) sess.Update(0.1);
      Check(sess.phase === "ready" && sess.reconnectCount === 1, "接满 1.2 s 后恢复 ready 发报状态");
      continue;
    }

    const want = sess.ExpectedSymbol;
    Check(want === STROKE_DIT || want === STROKE_DAH, `当前期望合法点划符号：${want}`);
    const res = sess.SendStroke(want, "player");
    Check(res.accepted && res.matched, "按期望点划敲入命中");
  }

  Check(hitBreak, "发报中途在既定报段自动触发了炮击震松接头事件");
  Check(sess.phase === "done" && sess.completedSegments === 6, "6 段史实绝笔电报全部发毕");
  Check(sess.AccuracyPct === 100 && sess.stats.mistakes === 0, "全中敲完准确率 100%");
  Check(events.some((e) => e.type === "wireBreak") && events.some((e) => e.type === "wireReconnect")
    && events.some((e) => e.type === "complete"), "事件流完整覆盖 wireBreak → wireReconnect → complete");
}

// 5. 错码策略对照（forgiving vs strictGroup）
{
  const forg = new TelegraphKeySession({ mode: "morse", preset: "core", errorPolicy: "forgiving", shellingEnabled: false });
  const firstSym = forg.ExpectedSymbol;
  forg.SendStroke(firstSym);
  Check(forg.symbolIndex === 1, "forgiving 第 1 拍敲对进入第 2 拍");
  const wrong2 = forg.ExpectedSymbol === STROKE_DIT ? STROKE_DAH : STROKE_DIT;
  const r1 = forg.SendStroke(wrong2);
  Check(!r1.matched && !r1.groupReset && forg.symbolIndex === 1 && forg.stats.mistakes === 1,
    "forgiving 错码留在当前拍，不重置本组");

  const strict = new TelegraphKeySession({ mode: "morse", preset: "core", errorPolicy: "strictGroup", shellingEnabled: false });
  strict.SendStroke(strict.ExpectedSymbol);
  Check(strict.symbolIndex === 1, "strictGroup 第 1 拍敲对进入第 2 拍");
  const wrongStrict = strict.ExpectedSymbol === STROKE_DIT ? STROKE_DAH : STROKE_DIT;
  const r2 = strict.SendStroke(wrongStrict);
  Check(!r2.matched && r2.groupReset && strict.symbolIndex === 0 && strict.stats.groupResets === 1,
    "strictGroup 错码作废本组，从第 0 拍重来");
}

// 6. 简拍按组模式（tapGroup）与四位全码模式（strictDigits）全通
{
  const tap = new TelegraphKeySession({ mode: "tapGroup", preset: "core", shellingEnabled: false });
  let steps = 0;
  while (tap.phase !== "done" && steps < 30) {
    steps += 1;
    const d = tap.KeyDown("player");
    Check(d.accepted, `tapGroup 第 ${steps} 组允许触发`);
    // 正在发码期间连点应被拒绝（防半秒连点发完）
    Check(!tap.KeyDown("player").accepted, "tapGroup 发码中拒绝连点");
    for (let i = 0; i < 12; i += 1) tap.Update(0.1);
  }
  Check(tap.phase === "done" && tap.completedSegments === 4, "tapGroup 核心短版 4 段全部发毕");

  const strictDigits = new TelegraphKeySession({ mode: "strictDigits", preset: "core", shellingEnabled: false });
  const sdPlan = BuildTelegramPlan("core", "strictDigits");
  Check(sdPlan.totalGroups === 16 && sdPlan.totalStrokes === 80, "strictDigits 核心 4 段 = 16 位数字 = 80 拍标准摩尔斯");
  let sCount = 0;
  while (strictDigits.phase !== "done" && sCount < 120) {
    sCount += 1;
    const r = strictDigits.SendStroke(strictDigits.ExpectedSymbol);
    Check(r.matched, "strictDigits 按标准数字码表逐拍敲对");
  }
  Check(strictDigits.phase === "done" && strictDigits.stats.correctStrokes === 80, "strictDigits 80 拍全部发毕");
}

console.log(`[telegraph-range] 王铭章绝笔电报玩法纯规则与场景门禁：${checks} 条全过`);
