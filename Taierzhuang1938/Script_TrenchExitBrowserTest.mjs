// ===========================================================================
// Script_TrenchExitBrowserTest.mjs —— 第一关正片：壕沟出不去、出沟点出得去、AI 顺沟走（2026-11-30，浏览器）
//
// 跑法：node Taierzhuang1938/Script_TrenchExitBrowserTest.mjs
// 口径：Script_TrenchExitTest（纯 Node 那一半）、Data_Traversal.terrainClimbMaxDeg 头注。
//
//   1. 03a 进正片 Play：物理与导航开了地形陡壁；沟沿那圈空气墙（KeepIn_*）在场。
//   2. 沟里 8 处 × 8 个方向，按住 W（后半加 Shift）每 0.5 s 一下空格三秒：每一帧都没上沟沿 ——
//      一遍带着空气墙（03a），一遍空气墙已撤（06a 之后，只靠陡壁）。
//   3. 出沟点出得去：交通沟南头的坡道顺着走上坡顶、进干沟集结处。
//   4. AI 顺沟走：沟里放一个兵，叫他去拐弯后面的沟底，走得到、全程没上沟沿。
// ===========================================================================

import path from "node:path";
import { LaunchBrowser } from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import { ServeRoot } from "./Script_DevServer.mjs";
import { CompileEncounterVariant } from "./Script_EncounterVariants.mjs";
import { FIRST_LEVEL_CAMPAIGN_VARIANT_ID } from "./Data_FirstLevelCampaign.mjs";

const root = path.resolve(import.meta.dirname, "..");
const server = await ServeRoot(root, 0);
const origin = `http://127.0.0.1:${server.address().port}`;
const variant = CompileEncounterVariant(FIRST_LEVEL_CAMPAIGN_VARIANT_ID);
const results = [];
function Check(name, ok, detail = "") {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? "  — " + detail : ""}`);
}
const J = (v) => JSON.stringify(v);

// 沟底取样点（FirstLevelEncounter 01–05 的沟：支沟、交通沟、前沿沟）
// 沟壁上没有贴着堆箱子、沙袋（那是能踩着上去的出沟点）的几段
// （交通沟 z 72–92 两侧、北段 z 40–50 是敌人下沟的坡道（TrafficFlank / NorthPursuit），本来就上得去，不在这里试）
const WALL_SPOTS = [
  ["支沟 防炮洞外", 46, 65.6], ["支沟 中段", 40, 66.2], ["支沟 西段", 35, 66.6], ["交通沟 南段", 32.5, 101],
  ["交通沟 南段二", 34, 108], ["交通沟 拐弯", 17.6, 59.5],
];
// 都在 03a 的任务范围里（离开范围会判任务失败，世界就停了）
const SPOTS = [
  ["支沟 防炮洞外", 46, 65.6], ["支沟 东段", 55, 65.2], ["支沟 西段", 35, 66.6], ["交通沟 支沟口南", 26, 76],
  ["交通沟 中段", 30, 86], ["交通沟 南段", 32.5, 101], ["交通沟 拐弯", 17.6, 59.5], ["交通沟 北段", 12, 44],
];

const browser = await LaunchBrowser({ extraArgs: ["--mute-audio"] });
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => errors.push(String(e?.message || e)));
  const Begin = async (beatId) => {
    const payload = { variantId: variant.id, document: variant.defaultDocument, time: variant.BeatById(beatId).start, token: "TrenchExit" + beatId };
    await page.evaluate((p) => window.Tengxian.Debug.EncounterPlay.Begin(p), payload);
    await page.waitForFunction(() => window.Tengxian.Debug.EncounterPlay.State().ready, null, { timeout: 300000 });
    await page.evaluate(() => { const T = window.Tengxian; T.player.SetDebugOptions({ invincible: true }); T.StepFrames(30, 1 / 60, false); });
  };
  const first = { variantId: variant.id, document: variant.defaultDocument, time: variant.BeatById("03a").start, token: "TrenchExitBoot" };
  await page.addInitScript((payload) => {
    localStorage.setItem("tengxian1938_audio_v1", JSON.stringify({ master: 0 }));
    localStorage.setItem("tengxian1938_tools_volume_v1", JSON.stringify({ volume: 0, muted: true }));
    sessionStorage.setItem("tengxian1938_encounter_play_session_v1", JSON.stringify(payload));
  }, first);
  await page.goto(`${origin}/Taierzhuang1938/?encounterPlay=1&manual=1&quality=low&audio=0`, { waitUntil: "load", timeout: 300000 });
  await page.waitForFunction(() => window.Tengxian?.Debug?.EncounterPlay?.State?.().ready, null, { timeout: 600000 });
  await page.locator("#bootStart").click();
  await page.locator("#boot").waitFor({ state: "hidden", timeout: 60000 });
  await Begin("03a");

  const setup = await page.evaluate(() => {
    const T = window.Tengxian, bf = T.battlefield;
    const walls = [...bf.gates.values()].filter((g) => /^KeepIn_/.test(g.spec.id) && bf.colliders.includes(g.collider));
    return { physics: T.physics?.terrainCliffs ?? bf.physics?.terrainCliffs, nav: !!T.ai?.ctx?.nav?.climb,
      cliffEdges: T.ai?.ctx?.nav?.cliffEdges || 0, keepIn: walls.length, field: bf.terrainCliffs };
  });
  Check("03a 正片：物理与导航开了地形陡壁，沟沿空气墙在场", setup.physics && setup.nav && setup.field && setup.keepIn > 40, J(setup));

  /**
   * ring：8 个方向冲刺连跳三秒，看有没有离开沟和沟沿那一圈空气墙围住的范围（离沟的开挖边 > 3.5 m）。
   *       沟头的缓坡、沟里堆的箱子能把人送上沟沿那一窄条，空气墙拦着出不去 —— 01–05 要的就是这个。
   * wall：顶着沟壁（垂直与斜 30°）往外连跳三秒，看沟壁本身拦不拦得住（站到开挖范围外、脚踩实、高出沟底 1 m 算出去了）。
   *       这一遍把翻越关掉：沟里贴壁堆的沙袋、箱子、踏垛按空格翻上去再迈上沟沿，是场景布置给的出沟点（01–05 有空气墙兜着），
   *       这里只量沟壁这面土本身。
   */
  async function Escape(label, mode, spots) {
    const runs = await page.evaluate(({ spots, mode }) => {
      const T = window.Tengxian, D = T.Debug, P = T.player, bf = T.battlefield, plan = bf.TrenchPlan();
      const probe = P.ProbeVault;
      if (mode === "wall") P.ProbeVault = () => null;
      // 只量沟壁：把会扔手榴弹、开枪的日军撤掉（爆炸把人掀上沟沿是另一回事），飞着的弹也清掉
      const Quiet = () => {
        for (const s of [...T.ai.soldiers]) if (s.side === "ija") T.ai.Remove(s);
        T.combat?.ClearProjectiles?.();
      };
      Quiet();
      const Out = (y0) => {
        const c = plan.Corridor(P.position.x, P.position.z);
        if (mode === "ring") return !c || c.d - c.halfTop > 3.5;
        return P.grounded && P.position.y - y0 > 1.0 && (!c || !c.inCut);
      };
      const out = [];
      for (const [name, x, z] of spots) {
        const c0 = plan.Corridor(x, z);
        const base = Math.atan2(-(c0?.side ?? 1), 0);
        const yaws = mode === "ring" ? [0, 1, 2, 3, 4, 5, 6, 7].map((k) => k * Math.PI / 4) : [];
        if (mode === "wall") {
          // 沟的法线：沿 Corridor 的 s 往前后各取一点算切向，法线两侧各 ±30°
          const e = 0.5, a = plan.Corridor(x + e, z), b = plan.Corridor(x, z + e);
          const gx = (a?.d ?? c0.d) - c0.d, gz = (b?.d ?? c0.d) - c0.d, gl = Math.hypot(gx, gz) || 1;
          const nx = gx / gl, nz = gz / gl;            // 离中线越远的方向 = 朝沟壁
          for (const sgn of [1, -1]) for (const off of [0, Math.PI / 6, -Math.PI / 6]) {
            const dx = nx * sgn, dz = nz * sgn, yaw = Math.atan2(-dx, -dz) + off;
            yaws.push(yaw);
          }
        }
        void base;
        for (const yaw of yaws) {
          const y0 = bf.GroundHeight(x, z);
          Quiet();
          // 上一趟可能停在翻越半路：不清掉的话曲线接着把人送到上一趟的落点
          P.vault.active = false; D.Key("KeyW", false); D.Key("ShiftLeft", false);
          P.position.set(x, y0, z); P.body.Teleport(x, y0, z); P.velocity.set(0, 0, 0);
          P.yaw = yaw; P.pitch = 0; P.stance = "stand";
          T.StepFrames(6, 1 / 60, false);
          let at = null;
          D.Key("KeyW", true);
          for (let i = 0; i < 180 && !at; i++) {
            if (mode === "ring" && i === 90) D.Key("ShiftLeft", true);
            if (i % 30 === 5) { P.stamina = 1; D.Key("Space"); }
            T.StepFrames(1, 1 / 60, false);
            if (Out(y0)) at = [+P.position.x.toFixed(1), +P.position.z.toFixed(1), +(P.position.y - y0).toFixed(2)];
          }
          D.Key("ShiftLeft", false); D.Key("KeyW", false);
          out.push({ name, yaw: Math.round(yaw * 180 / Math.PI), at });
        }
      }
      P.ProbeVault = probe;
      return { out, failed: !!T.Debug.EncounterPlay.State().failed };
    }, { spots, mode });
    Check(`${label}：试的时候任务没判失败（世界一直在走）`, !runs.failed);
    const escaped = runs.out.filter((r) => r.at);
    const what = mode === "ring" ? `${spots.length} 处沟底 × 8 个方向冲刺连跳三秒，没有一次离开沟和沟沿空气墙围住的范围`
      : `${spots.length} 处沟底顶着两侧沟壁（正对与斜 30°）连跳三秒，沟壁一次也没让人上去`;
    Check(`${label}：${what}`, escaped.length === 0,
      escaped.length ? escaped.slice(0, 6).map((r) => `${r.name} ${r.yaw}° → ${J(r.at)}`).join("；") : `${runs.out.length} 趟`);
  }
  await Escape("03a（空气墙在）", "ring", SPOTS);

  // 撤掉沟沿空气墙（同 06a 起的状态），只靠沟壁
  await page.evaluate(() => { const bf = window.Tengxian.battlefield; bf.RestoreScenario({ signalled: (id) => id === "Stage0105Done" }); window.Tengxian.StepFrames(2, 1 / 60, false); });
  const hidden = await page.evaluate(() => [...window.Tengxian.battlefield.gates.values()]
    .filter((g) => /^KeepIn_/.test(g.spec.id) && window.Tengxian.battlefield.colliders.includes(g.collider)).length);
  Check("撤掉沟沿空气墙之后再试一遍", hidden === 0, `${hidden} 段还在`);
  await Escape("空气墙已撤（只靠沟壁）", "wall", WALL_SPOTS);
  // AI 顺沟走：从支沟里去交通沟（直线隔着支沟口拐角那一块土，得顺沟走到岔口再南拐）
  const ai = await page.evaluate(() => {
    const T = window.Tengxian, bf = T.battlefield;
    const from = [35, 66.6], to = [26, 76];
    const y0 = bf.GroundHeight(...from);
    const s = T.ai.Spawn("nra", from[0], from[1], { weapon: "HanYang", navPlacement: "authored", squadId: "TrenchExitProbe" });
    if (!s) return { spawned: false };
    s.tags?.add?.("timelineControlled");
    let maxRise = -Infinity, frames = 0, d = Infinity, cliff = T.ai.TerrainCliffTo(s, to[0], to[1]);
    for (; frames < 1800; frames++) {
      T.ai.DirectActor(s, { x: to[0], z: to[1], combat: false, moving: true, speed: 3, arrivalRadius: 0.8 });
      T.StepFrames(1, 1 / 60, false);
      maxRise = Math.max(maxRise, s.position.y - y0);
      d = Math.hypot(s.position.x - to[0], s.position.z - to[1]);
      if (d < 1.2) break;
    }
    const at = [+s.position.x.toFixed(1), +s.position.z.toFixed(1)];
    T.ai.Remove?.(s);
    return { spawned: true, cliff, frames, d: +d.toFixed(2), maxRise: +maxRise.toFixed(2), at };
  });
  Check("AI 从支沟去交通沟：直线隔着沟壁，顺沟绕岔口走到，全程没上沟沿", ai.spawned && ai.cliff && ai.d < 1.2 && ai.maxRise < 1.0, J(ai));
  await Begin("03h");
  // 出沟点：交通沟南头的坡道 → 坡顶 → 干沟集结处
  const walk = await page.evaluate(() => {
    const T = window.Tengxian, D = T.Debug, P = T.player, bf = T.battlefield;
    const wps = [[32.5, 101], [35, 116], [35, 129], [35, 136], [35, 141.5], [40, 146], [46, 149]];
    const [sx, sz] = wps[0], sy = bf.GroundHeight(sx, sz);
    P.position.set(sx, sy, sz); P.body.Teleport(sx, sy, sz); P.velocity.set(0, 0, 0);
    T.StepFrames(6, 1 / 60, false);
    D.Key("KeyW", true);
    let k = 1, frames = 0, best = Infinity, stuck = 0, top = -Infinity;
    while (k < wps.length && frames < 3600) {
      const [tx, tz] = wps[k], dx = tx - P.position.x, dz = tz - P.position.z, d = Math.hypot(dx, dz);
      if (d < 0.8) { k++; best = Infinity; stuck = 0; continue; }
      P.yaw = Math.atan2(-dx, -dz);
      if (d > best - 0.003) stuck++; else stuck = 0;
      best = Math.min(best, d);
      if (stuck > 60) { P.stamina = 1; D.Key("Space"); stuck = 0; best = Infinity; }
      T.StepFrames(1, 1 / 60, false); frames++;
      top = Math.max(top, P.position.y);
    }
    D.Key("KeyW", false);
    return { reached: k >= wps.length, k, frames, at: [+P.position.x.toFixed(1), +P.position.z.toFixed(1)], rise: +(top - sy).toFixed(2) };
  });
  Check("出沟点：顺交通沟南头的坡道走上坡顶、进干沟集结处（走上坡顶时比交通沟南段沟底高出 0.8 m 以上）", walk.reached && walk.rise > 0.8, J(walk));

  await Begin("06a");
  const later = await page.evaluate(() => [...window.Tengxian.battlefield.gates.values()]
    .filter((g) => /^KeepIn_/.test(g.spec.id) && window.Tengxian.battlefield.colliders.includes(g.collider)).length);
  Check("06a 起沟沿空气墙撤掉", later === 0, `${later} 段`);

  Check("全程无页面错误", errors.length === 0, errors.slice(0, 3).join(" | "));
} finally {
  await browser.close();
  server.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} 通过`);
process.exitCode = failed.length ? 1 : 0;
