// ===========================================================================
// Script_TrenchExitTest.mjs —— 壕沟出不去、出沟走出沟点（2026-11-30，纯 Node）
//
// 跑法：node Taierzhuang1938/Script_TrenchExitTest.mjs [--report]
// 口径：Data_Traversal.terrainClimbMaxDeg 头注、docs/Data_TrenchDetails.md「出沟与陡壁」。
//
//   1. 判据本身（Script_Traversal.TerrainCliffAhead）：陡壁挡、缓坡与矮坎过、半空里撞壁也挡、往下不挡、
//      墙脚有台阶就不算墙。
//   2. 第一关正片场景（FirstLevelMerged 继承 FirstLevelEncounter）01–07 的壕沟：从沟底往两侧走，
//      几乎每一处都被沟壁挡住（漏的那几处是缓坡、塌口、台阶 —— 本来就该是出沟点）。
//   3. 玩家剧本动线（每个可玩拍的 p 点，前一拍的终点接这一拍的起点）在新规则下都走得到：
//      01–05 沟沿那圈只挡玩家的空气墙（KeepIn_*）在 06a 之前算墙，之后撤掉。
//   4. 编排里的 AI 士兵（敌我双方的 person，正片里都是物理角色）：模型位置一步步连起来都走得到，
//      绕路不离谱 —— 运行时 AI 用带陡壁的导航（NavGrid.Steer / LocalSteer）顺沟绕到出沟点。
//   5. 不寻路的木偶（平民、担架、被子）：模型轨迹本身不翻沟壁。
// ===========================================================================

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { TRAVERSAL } from "./Data_Traversal.mjs";
import { TerrainCliffAhead, TerrainCliffBetween, TerrainVaultPlan } from "./Script_Traversal.mjs";
import { NavGrid } from "./Script_Navigation.mjs";
import { DecodeSceneHeights, BlockoutDocFromScene } from "./Script_SceneDoc.mjs";
import { DecodeTrenchDatum, EncodeTrenchDatum, PrepareSceneTerrain, GridSampler } from "./Script_SceneTrenches.mjs";
import { ResolveInheritedScene } from "./Script_SceneInherit.mjs";
import { CompileEncounterVariant } from "./Script_EncounterVariants.mjs";
import { EncounterSceneSignals, EncounterCanPlay } from "./Script_EncounterPlayPlan.mjs";
import { FIRST_LEVEL_CAMPAIGN_VARIANT_ID } from "./Data_FirstLevelCampaign.mjs";
import { BlockStandSampler } from "./Script_EditorBlockoutPrevizPlan.mjs";

const dirHere = path.dirname(fileURLToPath(import.meta.url));
const REPORT = process.argv.includes("--report");
// 校验按半米格（编排在物理上走不走得通）；运行时导航是一米格，近处由 LocalSteer + 物理判据兜着
const AI_CELL = Number(process.env.AI_CELL || 0.5);
const results = [];
function Check(name, ok, detail = "") {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? "  — " + detail : ""}`);
}
const J = (v) => JSON.stringify(v);

// --- 1. 判据 ----------------------------------------------------------------
{
  const Profile = (fn) => (x) => fn(x);                       // 沿 +x 的剖面，z 不管
  const Wall = (x0, h, run) => Profile((x) => (x < x0 ? 0 : x > x0 + run ? h : (x - x0) / run * h));
  const G = (prof) => (x) => prof(x);
  const ahead = (prof, feet = 0, reach = 0.41) => TerrainCliffAhead(prof, 0, 0, feet, 1, 0, reach);
  const wall70 = G(Wall(0.3, 1.85, 1.85 / Math.tan(70 * Math.PI / 180)));
  Check("1.85 m、70° 的沟壁在胶囊前沿挡住", ahead(wall70) >= 0);
  Check("还没走到墙根（墙脚在半米外）不挡", ahead(wall70, 0, 0.2) < 0);
  Check("40° 的长坡走得上去", ahead(G(Wall(0.2, 3, 3 / Math.tan(40 * Math.PI / 180)))) < 0);
  Check("0.45 m 的陡坎一步跨上去（同碰撞体的自动抬腿）", ahead(G(Wall(0.2, 0.45, 0.05))) < 0);
  Check("0.7 m 的陡坎挡住", ahead(G(Wall(0.2, 0.7, 0.05))) >= 0);
  Check("跳在半空（脚底 0.72 m）贴着 1.85 m 的壁照样挡", ahead(G(Wall(0.05, 1.85, 0.67)), 0.72) >= 0);
  Check("站在 1.4 m 高的台子上，离沟沿只差 0.45 m：上得去", ahead(wall70, 1.4) < 0);
  Check("往下（沟沿往沟里）不挡", TerrainCliffAhead((x) => wall70(-x), 0, 0, 0, 1, 0, 0.41) < 0);
  const stairs = (x) => (x < 0.3 ? 0 : Math.min(1.85, Math.floor((x - 0.3) / 0.3 + 1) * 0.37));
  stairs.tread = (x) => x >= 0.3;
  Check("墙脚砌了台阶（实体，每级 0.37 m、踏面 0.3 m）：一级一级上去，不算墙", ahead(stairs) < 0);
  const kinked = (x) => (x < 0.3 ? 0 : x < 0.55 ? (x - 0.3) / 0.25 * 0.9 : x < 0.7 ? 0.9 : x < 0.95 ? 0.9 + (x - 0.7) / 0.25 * 0.95 : 1.85);
  Check("沟壁半腰插值出来的窄缓台（15 cm）不把墙切成两截：整面 1.85 m 照样挡、也翻不上去",
    ahead(kinked) >= 0 && TerrainVaultPlan(kinked, 0, 0, 0, 1, 0) === null);
  Check("TerrainCliffBetween：沟底走到沟沿外是撞墙，反过来不是",
    TerrainCliffBetween((x) => wall70(x), -1, 0, 3, 0) && !TerrainCliffBetween((x) => wall70(x), 3, 0, -1, 0));
  Check("坡度上限取虚幻默认可走坡度那一档（≤ 45°，比碰撞体的 52° 严）", TRAVERSAL.terrainClimbMaxDeg <= 45);
  const bank = (h) => (x) => (x < 0.25 ? 0 : x < 0.45 ? (x - 0.25) / 0.2 * h : h);
  const vault09 = TerrainVaultPlan(bank(0.9), 0, 0, 0, 1, 0);
  Check("0.9 m 的土坎（浅路沟沿）按空格翻越上去，落在坎顶", vault09?.plan.kind === "vault" && Math.abs(vault09.landY - 0.9) < 0.05, J(vault09 && { kind: vault09.plan.kind, landY: vault09.landY }));
  Check("1.85 m 的沟壁没有地形攀爬", TerrainVaultPlan(bank(1.85), 0, 0, 0, 1, 0) === null);
  Check("坎顶后面还是墙（翻上去没地方站）不翻", TerrainVaultPlan((x) => (x < 0.25 ? 0 : x < 0.45 ? (x - 0.25) / 0.2 * 0.9 : x < 1.2 ? 0.9 : 3), 0, 0, 0, 1, 0) === null);
}

// --- 场景：正片第一关（FirstLevelMerged 继承 FirstLevelEncounter z<355） -----------------
function Disk(id) {
  const dir = path.join(dirHere, "Scenes", id);
  const doc = JSON.parse(fs.readFileSync(path.join(dir, `Scene_${id}.json`), "utf8"));
  const heights = DecodeSceneHeights(fs.readFileSync(path.join(dir, doc.terrain.file)), doc.terrain);
  const datum = doc.trenches?.datum?.file ? DecodeTrenchDatum(doc.trenches.datum, fs.readFileSync(path.join(dir, doc.trenches.datum.file))) : [];
  return { doc, heights, datum };
}
const merged = Disk("FirstLevelMerged");
const resolved = ResolveInheritedScene(merged.doc, merged.heights, merged.datum, Disk("FirstLevelEncounter"));
const { heights, plan } = PrepareSceneTerrain(resolved.doc, resolved.heights, resolved.datum?.length ? EncodeTrenchDatum(resolved.datum) : null);
const G = GridSampler(resolved.doc.terrain, heights), Pre = GridSampler(resolved.doc.terrain, resolved.heights);
// 正片同 Script_EncounterPlayScene：不当任何信号已发生，随信号开关的块（含 KeepIn_* 空气墙）都是闸门
const sceneDoc = BlockoutDocFromScene(resolved.doc, heights, { level: "FirstLevelEncounter", priorSignals: [], trenchPlan: plan });

/** 白盒块 → 导航用的碰撞记录（AABB + 朝向），与 FirstLevelWhiteboxField 一样只收实心块。 */
function Collider(b) {
  const top = Number.isFinite(b.y) ? b.y + b.h / 2 : G(b.x, b.z) + b.h;
  const ry = b.ry || 0, c = Math.abs(Math.cos(ry)), s = Math.abs(Math.sin(ry));
  const hx = (b.w / 2) * c + (b.d / 2) * s, hz = (b.w / 2) * s + (b.d / 2) * c;
  return { min: [b.x - hx, top - b.h, b.z - hz], max: [b.x + hx, top, b.z + hz], tag: b.tag, id: b.id, ry, c: [b.x, top - b.h / 2, b.z], h: [b.w / 2, b.h / 2, b.d / 2], signal: b.signal, appearSignal: b.appearSignal };
}
const SKIP = new Set(["water", "void", "foliage"]);
const allBlocks = [...sceneDoc.blocks, ...(sceneDoc.gates || [])].filter((b) => b.solid !== false && b.w > 0 && b.d > 0 && b.h > 0 && !SKIP.has(b.semantic));
const allColliders = allBlocks.map(Collider);
/** vaultable：腰高以下的盒子（沙袋、柴垛）不算墙 —— AI 卡住时自己翻过去（Script_Ai.TryVault），玩家按空格翻。 */
function Field(signals, { vaultable = false } = {}) {
  const live = allColliders.filter((b) => (b.signal ? !signals.has(b.signal) : b.appearSignal ? signals.has(b.appearSignal) : true)
    && !(vaultable && b.tag !== "airWall" && b.max[1] - G(b.c[0], b.c[2]) <= TRAVERSAL.vaultMax));
  const hash = new Map(), S = 4;
  for (const box of live) for (let gx = Math.floor(box.min[0] / S); gx <= Math.floor(box.max[0] / S); gx++) for (let gz = Math.floor(box.min[2] / S); gz <= Math.floor(box.max[2] / S); gz++) {
    const k = gx * 100003 + gz; (hash.get(k) || hash.set(k, []).get(k)).push(box);
  }
  return {
    bounds: resolved.doc.bounds, colliders: live, terrainCliffs: true, GroundHeight: (x, z) => G(x, z),
    NearbyColliders(x, z, r) {
      const out = new Set();
      for (let gx = Math.floor((x - r) / S); gx <= Math.floor((x + r) / S); gx++) for (let gz = Math.floor((z - r) / S); gz <= Math.floor((z + r) / S); gz++) for (const b of hash.get(gx * 100003 + gz) || []) out.add(b);
      return [...out];
    },
  };
}

// --- 2. 沟壁 -----------------------------------------------------------------
{
  const FRONT = /^(Front|Bay|Branch|Support|Traffic|Crest|Litter|Outpost)/;
  let rays = 0, leaks = 0; const where = [];
  for (const seg of plan.segments) {
    if (!FRONT.test(seg.id)) continue;
    for (const st of seg.stations) {
      if (st.junctionClear) continue;
      const depth = Pre(st.x, st.z) - G(st.x, st.z);
      if (depth < 1.0) continue;
      for (const sgn of [1, -1]) {
        let px = st.x, pz = st.z, out = true;
        for (let i = 0; i < 120 && out; i++) {
          if (TerrainCliffAhead(G, px, pz, G(px, pz), st.nx * sgn, st.nz * sgn, 0.41) >= 0) out = false;
          px += st.nx * sgn * 0.05; pz += st.nz * sgn * 0.05;
        }
        rays++;
        if (out && Pre(px, pz) - G(px, pz) < 0.4 && G(px, pz) - G(st.x, st.z) > 1) { leaks++; where.push(`${seg.id}(${st.x.toFixed(0)},${st.z.toFixed(0)})`); }
      }
    }
  }
  Check("01–07 壕沟：从沟底垂直往两侧走，≥ 98% 被沟壁挡住", rays > 1000 && leaks / rays < 0.02,
    `${rays} 次，出得去 ${leaks} 次${where.length ? "：" + where.slice(0, 8).join("、") : ""}`);
}

// --- 3. 玩家动线 ----------------------------------------------------------------
const variant = CompileEncounterVariant(FIRST_LEVEL_CAMPAIGN_VARIANT_ID);
const keepInIds = new Set(allBlocks.filter((b) => b.tag === "airWall" && b.signal === "Stage0105Done").map((b) => b.id));
Check("正片里 01–05 的沟沿空气墙建成随 Stage0105Done 撤掉的闸门（不再开局就当已发生）", keepInIds.size >= 17, `${keepInIds.size} 段`);
Check("Stage0105Done 在 06a 给出", (() => {
  const before = EncounterSceneSignals({ beat: variant.BeatById("05c"), time: 0 }, [], variant);
  const after = EncounterSceneSignals({ beat: variant.BeatById("06a"), time: 0 }, [], variant);
  return !before.has("Stage0105Done") && after.has("Stage0105Done");
})());

const playerGrids = new Map();
function PlayerGrid(signals) {
  const key = [...signals].filter((s) => allColliders.some((b) => b.signal === s || b.appearSignal === s)).sort().join(",");
  if (playerGrids.has(key)) return playerGrids.get(key);
  const field = Field(signals);
  const grid = new NavGrid(field, { cell: 0.5, terrainCliffs: true });
  const flat = new NavGrid(field, { cell: 0.5, terrainCliffs: false });
  // 空气墙只挡玩家：导航不收它（Script_Navigation），这里另画一层「玩家过不去」的格
  const mask = new Uint8Array(grid.width * grid.height);
  for (const w of field.colliders) {
    if (w.tag !== "airWall") continue;
    const cs = Math.cos(w.ry), sn = Math.sin(w.ry);
    for (let x = w.min[0] - 0.5; x <= w.max[0] + 0.5; x += 0.25) for (let z = w.min[2] - 0.5; z <= w.max[2] + 0.5; z += 0.25) {
      const dx = x - w.c[0], dz = z - w.c[2], lx = dx * cs - dz * sn, lz = dx * sn + dz * cs;
      if (Math.abs(lx) > w.h[0] + 0.15 || Math.abs(lz) > w.h[2] + 0.15) continue;
      const gx = grid._Cx(x), gz = grid._Cz(z);
      if (gx >= 0 && gz >= 0 && gx < grid.width && gz < grid.height) mask[gz * grid.width + gx] = 1;
    }
  }
  const entry = { grid, flat, wall: (gx, gz) => mask[gz * grid.width + gx] === 1 };
  playerGrids.set(key, entry);
  return entry;
}
/** 剧本点常常画在桌子、车上：吸到 1.5 m 内最近的空格。 */
function Snap(grid, wall, [x, z]) {
  let best = null, bestD = Infinity;
  for (let dz = -1.5; dz <= 1.5; dz += 0.25) for (let dx = -1.5; dx <= 1.5; dx += 0.25) {
    const gx = grid._Cx(x + dx), gz = grid._Cz(z + dz);
    if (gx < 0 || gz < 0 || gx >= grid.width || gz >= grid.height) continue;
    if (grid.blocked[gz * grid.width + gx] || (wall && wall(gx, gz))) continue;
    const d = Math.hypot(dx, dz);
    if (d < bestD) { bestD = d; best = [x + dx, z + dz]; }
  }
  return best || [x, z];
}
{
  const fails = [], detours = [];
  let legs = 0, prevEnd = null;
  for (const beat of variant.timeline) {
    if (!EncounterCanPlay(beat.start, variant) || !beat.p?.length) { prevEnd = beat.p?.at(-1) || prevEnd; continue; }
    const signals = EncounterSceneSignals({ beat, time: beat.start }, [], variant);
    const { grid, flat, wall } = PlayerGrid(signals);
    const pts = [...(prevEnd ? [prevEnd] : []), ...beat.p];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = Snap(grid, wall, pts[i]), b = Snap(grid, wall, pts[i + 1]);
      const straight = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (straight < 0.6) continue;
      legs++;
      // 只算陡壁带来的变化：不开陡壁本来就走不到 / 绕远的（导航格太粗的门洞、屋里）不是这一轮的事
      const base = flat.PathCells(a[0], a[1], b[0], b[1], wall);
      const n = grid.PathCells(a[0], a[1], b[0], b[1], wall);
      if (n < 0 && base >= 0) fails.push(`${beat.id} ${J(pts[i])}→${J(pts[i + 1])}`);
      else if (n >= 0 && base >= 0 && (n - base) * 0.5 > Math.max(12, straight)) detours.push(`${beat.id} ${J(pts[i])}→${J(pts[i + 1])} 绕 ${(n * 0.5).toFixed(0)} m（原来 ${(base * 0.5).toFixed(0)} m）`);
    }
    prevEnd = beat.p.at(-1);
  }
  Check("玩家剧本动线每一段都走得到（陡壁 + 06a 之前的沟沿空气墙）", fails.length === 0, `${legs} 段${fails.length ? "；走不到：" + fails.slice(0, 8).join("；") : ""}`);
  Check("玩家剧本动线不因陡壁绕远（多出来的路 ≤ max(12 m, 直线距离)）", detours.length === 0, detours.slice(0, 8).join("；"));
}

// --- 4 / 5. NPC -----------------------------------------------------------------
{
  const aiField = Field(new Set(), { vaultable: true });
  const aiGrid = new NavGrid(aiField, { cell: AI_CELL, terrainCliffs: true });
  const aiFlat = new NavGrid(aiField, { cell: AI_CELL, terrainCliffs: false });
  const PUPPET_KINDS = new Set(["quilt", "stretcher"]);
  // 木偶站在「脚下地面」上（Script_EncounterPlay → BlockStandSampler：地形与能一步踩上去的块顶、桥面）
  const signalsAt = (frame) => EncounterSceneSignals(frame, [], variant);
  const standCache = new Map();
  const StandAt = (frame) => {
    const sig = signalsAt(frame), key = [...sig].sort().join(",");
    if (!standCache.has(key)) {
      const S = BlockStandSampler(sceneDoc.blocks, sceneDoc.gates || [], G, (n) => sig.has(n));
      const Stand = (x, z) => S(x, z);
      Stand.tread = (x, z) => S(x, z) > G(x, z) + 0.01;
      standCache.set(key, Stand);
    }
    return standCache.get(key);
  };
  const prev = new Map(), aiFails = new Map(), puppetFails = new Map();
  const step = 0.5;
  for (let t = 0; t < variant.duration; t += step) {
    const frame = variant.evaluate(t);
    for (const a of frame.actors) {
      const isAi = a.kind === "person" && (a.side === "friend" || a.side === "enemy") && a.id !== "player";
      const isPuppet = (a.kind === "person" && a.side === "civilian") || PUPPET_KINDS.has(a.kind);
      if (!isAi && !isPuppet) continue;
      const p = prev.get(a.id); prev.set(a.id, a.p);
      if (!p || a.pose === "dead") continue;
      const d = Math.hypot(a.p[0] - p[0], a.p[1] - p[1]);
      if (d < 0.05 || d > 6) continue;
      if (isAi) {
        const s = Snap(aiGrid, null, p), e = Snap(aiGrid, null, a.p);
        const base = aiFlat.PathCells(s[0], s[1], e[0], e[1], null, 1.2);
        const n = base < 0 ? -1 : aiGrid.PathCells(s[0], s[1], e[0], e[1], null, 1.2);
        if (base >= 0 && (n < 0 || (n - base) * AI_CELL > 8)) {
          const key = `${a.id}@${Math.round(p[0] / 3)},${Math.round(p[1] / 3)}`;
          if (!aiFails.has(key)) aiFails.set(key, `${frame.beat.id} ${a.id} ${J(p.map((v) => +v.toFixed(1)))}→${J(a.p.map((v) => +v.toFixed(1)))}${n < 0 ? " 走不到" : ` 绕 ${n} m`}`);
        }
      } else if (TerrainCliffBetween(StandAt(frame), p[0], p[1], a.p[0], a.p[1], undefined, TRAVERSAL.vaultMax)
        && TerrainCliffBetween(G, p[0], p[1], a.p[0], a.p[1], undefined, TRAVERSAL.vaultMax)) {
        const key = `${a.id}@${Math.round(p[0] / 3)},${Math.round(p[1] / 3)}`;
        if (!puppetFails.has(key)) puppetFails.set(key, `${frame.beat.id} ${a.id} ${J(p.map((v) => +v.toFixed(1)))}→${J(a.p.map((v) => +v.toFixed(1)))}`);
      }
    }
  }
  const ai = [...aiFails.values()], puppets = [...puppetFails.values()];
  if (REPORT) { console.log(ai.join("\n")); console.log("--- puppets"); console.log(puppets.join("\n")); }
  Check("编排里的 AI 士兵：每 0.5 s 的位置连起来都走得到，绕路 ≤ 8 m（运行时顺沟走到出沟点）", ai.length === 0, `${ai.length} 处${ai.length ? "：" + ai.slice(0, 6).join("；") : ""}`);
  Check("不寻路的木偶（平民、担架、被子）：轨迹不翻沟壁", puppets.length === 0, `${puppets.length} 处${puppets.length ? "：" + puppets.slice(0, 6).join("；") : ""}`);
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
process.exitCode = failed.length ? 1 : 0;
