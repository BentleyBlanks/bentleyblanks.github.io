// 村庄破坏测试场（?destruction=1）真实浏览器验收：
// 覆盖：进场渲染、左侧实验面板、步枪打木窗 vs 厚砖墙分级、82mm 迫击炮实弹破口 + Rapier 射线穿洞 +
// 保底残垣、局部 NavGrid.RefreshRect 增量刷新、剧情锁关帝庙解锁前后对比、避难洞无敌保护、
// 承重墙击毁触发塌顶预警→整栋坍塌 + 压伤屋内敌兵、动态碎块落地自动休眠归零（activeDebris=0）、
// 骨架与导航脏框调试可视化、以及毫秒级整场复原。
// 截图保存至 Taierzhuang1938/_shots/DestructionRange/（已忽略目录，不入库）。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LaunchBrowser } from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import { ServeRoot } from "./Script_DevServer.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, "_shots", "DestructionRange");
fs.mkdirSync(out, { recursive: true });

const server = await ServeRoot(path.resolve(here, ".."), 0);
const browser = await LaunchBrowser();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => { errors.push(String(e)); console.log("PAGE ERROR", String(e)); });
page.on("console", (m) => {
  if (m.type() === "error") {
    errors.push(m.text());
    console.log("CONSOLE ERROR", m.text().slice(0, 300));
  }
});

try {
  const url = `http://127.0.0.1:${server.address().port}/Taierzhuang1938/?destruction=1&shot=1&manual=1&quality=high&scale=small`;
  await page.goto(url, { timeout: 180000 });
  await page.waitForFunction(() => window.Taierzhuang?.state?.ready, null, { timeout: 300000 });
  console.log("SCENE ready");

  // ---- 1. 开机与初始完好态 --------------------------------------------------
  const boot = await page.evaluate(() => {
    const t = window.Taierzhuang;
    t.player.debug.invincible = true;
    t.StepFrames(20, 1 / 60, false);
    const rangeState = t.Debug.DestructionRange?.State?.();
    const dState = t.Debug.Destruction?.State?.();
    return {
      level: t.Debug.Level().id,
      pinned: t.state.pinned,
      hasRangeApi: !!t.Debug.DestructionRange,
      hasWorldApi: !!t.Debug.Destruction,
      panelTitle: document.querySelector(".shellImpactLab .siHead b")?.textContent || "",
      panelButtons: document.querySelectorAll(".shellImpactLab button").length,
      deformable: t.scene.children.filter((c) => c.userData.deformableTerrain).length,
      rangeState,
      dState,
      drawCalls: t.renderer.info.render.calls,
      triangles: t.renderer.info.render.triangles,
    };
  });
  assert.equal(boot.level, "DestructionRange", "关卡 ID 应为 DestructionRange");
  assert.ok(boot.pinned, "测试场应固定在本关");
  assert.ok(boot.hasRangeApi && boot.hasWorldApi, "Debug.DestructionRange 与 Debug.Destruction 均已挂出");
  assert.ok(boot.panelButtons >= 14, `左侧实验面板按钮齐全（实测 ${boot.panelButtons}）`);
  assert.ok(boot.deformable > 0, "地面支持弹坑形变");
  assert.equal(boot.dState.buildings.total, 5, "测试场应编译出 5 组建筑");
  assert.equal(boot.dState.buildings.intact, 5, "开场全部建筑完好");
  assert.equal(boot.dState.clusters.broken, 0, "开场无破损簇");
  assert.equal(boot.dState.runtime.activeDebris, 0, "开场无活跃物理碎块");
  assert.equal(boot.dState.runtime.debrisGroundTiles, 0, "开场无临时碎片地面");
  assert.ok(boot.dState.runtime.intactDrawCalls <= 8, `完好合批 draw call 受控（实测 ${boot.dState.runtime.intactDrawCalls}）`);

  await page.evaluate(() => {
    const t = window.Taierzhuang;
    t.player.position.set(4200, 0, 4236);
    t.player.body?.Teleport?.(4200, 0, 4236);
    t.player.yaw = 0;
    t.player.pitch = -0.04;
    t.StepFrames(6, 1 / 60, true);
  });
  await page.screenshot({ path: path.join(out, "01_intact_village.png") });
  console.log(`PASS boot (buildings=${boot.dState.buildings.total}, pieces=${boot.dState.pieces.total}, clusters=${boot.dState.clusters.total}, calls=${boot.drawCalls})`);

  // ---- 2. 步枪分级：打木窗可碎、打厚砖墙不垮 --------------------------------
  const bulletTier = await page.evaluate(() => {
    const t = window.Taierzhuang;
    const d = t.battlefield.destruction;
    const brickBefore = d.core.buildings.get("EastCourtyard").brokenClusters;
    const hitBrick = d.BulletHit([4212.6, 1.5, 4197.8], [0, 0, 1], { kind: "rifle", damage: 52 });
    const brickAfter = d.core.buildings.get("EastCourtyard").brokenClusters;

    // 连打两发中正式步枪到木窗框
    const winPiece = [...d.core.pieces.values()].find((p) => p.spec.sourceBlockId === "EastCourtyard_House1_WinFrameL");
    let brokenWood = 0;
    for (let i = 0; i < 4; i += 1) {
      const r = d.BulletHit(winPiece.spec.center, [0, 0, 1], { kind: "rifle", damage: 55 }, { destructionPieceId: winPiece.id });
      brokenWood += (r?.brokenClusters?.length || 0);
    }
    t.StepFrames(4, 1 / 60, false);
    return {
      brickDelta: brickAfter - brickBefore,
      hitBrickBreached: !!hitBrick?.breachedAny,
      brokenWood,
      winAlive: winPiece.aliveClusters,
    };
  });
  assert.equal(bulletTier.brickDelta, 0, "普通步枪弹不得打垮厚青砖墙");
  assert.ok(bulletTier.brokenWood > 0 && bulletTier.winAlive === 0, `步枪应可打碎木窗（brokenWood=${bulletTier.brokenWood}）`);
  console.log("PASS bullet tiering (wood shattered, thick brick intact)");

  // ---- 3. 82mm 迫击炮实弹破口 + Rapier 射线穿洞 + 保底残垣 + 局部导航刷新 ----
  const breach = await page.evaluate(async () => {
    const t = window.Taierzhuang;
    const { Vector3 } = await import("three");
    const rayDir = new Vector3(0, 0, -1);
    const probeHighBefore = t.physics.Raycast(new Vector3(4207.8, 1.75, 4218.5), rayDir, 7);
    const navBefore = t.Debug.DestructionRange.State().navRevisions;

    // 经真实 Combat.Blast 炮击东院南墙
    t.Debug.DestructionRange.FireOrdnance("Shell82", { x: 4207.8, y: 1.55, z: 4215.2 });
    t.StepFrames(10, 1 / 60, false);

    const probeHighAfter = t.physics.Raycast(new Vector3(4207.8, 1.75, 4218.5), rayDir, 7);
    const probeStubAfter = t.physics.Raycast(new Vector3(4207.8, 0.38, 4218.5), rayDir, 7);
    const st = t.Debug.DestructionRange.State();
    return {
      hitBeforeTag: probeHighBefore?.box?.tag || null,
      hitAfterHighTag: probeHighAfter?.box?.tag || null,
      hitAfterHighDist: probeHighAfter?.t ?? null,
      hitAfterStubTag: probeStubAfter?.box?.tag || null,
      hitAfterStubDist: probeStubAfter?.t ?? null,
      navBefore,
      navAfter: st.navRevisions,
      lastNavRefresh: st.destruction.runtime.lastNavRefresh,
      broken: st.destruction.clusters.broken,
      promoted: st.destruction.pieces.promoted,
      activeDebris: st.destruction.runtime.activeDebris,
    };
  });
  assert.equal(breach.hitBeforeTag, "destructibleWall", "轰炸前 1.75m 高度射线应被东院南墙挡住");
  assert.ok(!breach.hitAfterHighTag || breach.hitAfterHighDist > 5.0,
    `轰炸后 1.75m 破口处射线应穿过去（实测 tag=${breach.hitAfterHighTag}, t=${breach.hitAfterHighDist}）`);
  assert.equal(breach.hitAfterStubTag, "destructibleWall", "默认保底残垣开启时，0.38m 墙脚残垣仍提供物理遮蔽");
  assert.ok(breach.broken > 0 && breach.promoted > 0, "爆炸应触发惰性升格与碎块断裂");
  assert.ok(breach.navAfter > breach.navBefore, `局部导航版本号应递增（${breach.navBefore} -> ${breach.navAfter}）`);
  assert.ok(breach.lastNavRefresh && breach.lastNavRefresh.ms < 25,
    `局部脏框导航刷新应极快（实测 ${breach.lastNavRefresh?.ms?.toFixed(2)} ms）`);

  // 切到东院门前拍破口实景
  await page.evaluate(() => {
    const t = window.Taierzhuang;
    t.player.position.set(4208.5, 0, 4224.2);
    t.player.body?.Teleport?.(4208.5, 0, 4224.2);
    t.player.yaw = 0.08;
    t.player.pitch = -0.05;
    t.StepFrames(6, 1 / 60, true);
  });
  await page.screenshot({ path: path.join(out, "02_wall_breach.png") });
  console.log(`PASS 82mm breach (broken=${breach.broken}, navRefresh=${breach.lastNavRefresh.ms.toFixed(2)}ms, activeDebris=${breach.activeDebris})`);

  // ---- 4. 剧情护栏：关帝庙未解锁免伤 → 解锁可毁；避难洞永久无敌 ---------------
  const policies = await page.evaluate(() => {
    const t = window.Taierzhuang;
    const findB = (id) => t.Debug.Destruction.State().buildingsDetail.find((b) => b.id === id);

    // 4a) 50kg 航弹直击未解锁关帝庙
    t.Debug.DestructionRange.FireOrdnance("Bomb50kg", { x: 4200, y: 1.5, z: 4184.5 });
    t.StepFrames(4, 1 / 60, false);
    const templeLockedBroken = findB("NorthTemple").brokenClusters;

    // 4b) 发送剧情解锁信号再轰击关帝庙
    t.Debug.DestructionRange.UnlockStoryTemple();
    t.Debug.DestructionRange.FireOrdnance("Shell82", { x: 4200, y: 1.5, z: 4184.5 });
    t.StepFrames(4, 1 / 60, false);
    const templeUnlockedBroken = findB("NorthTemple").brokenClusters;

    // 4c) 50kg 航弹直击永久无敌避难洞
    t.Debug.DestructionRange.FireOrdnance("Bomb50kg", { x: 4218.5, y: 1.2, z: 4224.0 });
    t.StepFrames(4, 1 / 60, false);
    const shelterBroken = findB("SouthShelter").brokenClusters;

    return { templeLockedBroken, templeUnlockedBroken, shelterBroken };
  });
  assert.equal(policies.templeLockedBroken, 0, "未收到剧情解锁信号前，北街关帝庙必须 0 损伤");
  assert.ok(policies.templeUnlockedBroken > 0, `解锁后关帝庙应正常受损（实测 ${policies.templeUnlockedBroken}）`);
  assert.equal(policies.shelterBroken, 0, "避难洞为 indestructible 策略，50kg 航弹亦必须 0 损伤");
  console.log(`PASS narrative policies (templeLocked=0, templeUnlocked=${policies.templeUnlockedBroken}, shelter=0)`);

  // ---- 5. 承重塌房 + AI 压伤 + 碎块自动休眠归零（activeDebris === 0） --------
  const collapse = await page.evaluate(() => {
    const t = window.Taierzhuang;
    const findB = (id) => t.Debug.Destruction.State().buildingsDetail.find((b) => b.id === id);
    const spawned = t.Debug.DestructionRange.SpawnSquad();
    t.StepFrames(4, 1 / 60, false);
    const defendersBefore = t.Debug.DestructionRange.State().squad.defendersAlive;

    // 西夯土院：连续炮击承重墙，触发自然承重失稳预警→塌顶
    t.Debug.DestructionRange.FireOrdnance("Shell105", { x: 4184.0, y: 1.5, z: 4201.5 });
    t.Debug.DestructionRange.FireOrdnance("Shell105", { x: 4190.5, y: 1.5, z: 4201.5 });
    t.Debug.DestructionRange.FireOrdnance("Shell105", { x: 4187.4, y: 1.5, z: 4198.2 });
    t.StepFrames(12, 1 / 60, false);
    const westAfterBlast = findB("WestFarmhouse").state;

    // 推进 1.2 秒，走完 0.58s 预警→塌顶
    t.StepFrames(75, 1 / 60, false);
    const westAfterWarning = findB("WestFarmhouse").state;

    // 东青砖院：整栋主动坍塌，压伤屋内守军
    t.Debug.DestructionRange.CollapseBuilding("EastCourtyard");
    t.StepFrames(15, 1 / 60, false);
    const eastState = findB("EastCourtyard").state;
    const defendersAfter = t.Debug.DestructionRange.State().squad.defendersAlive;
    const activeMid = t.Debug.Destruction.State().runtime.activeDebris;

    // 推进 6.5 秒，验证所有活跃物理碎块全部自动休眠并冻结成静态瓦砾，动态刚体与临时地面归零
    t.StepFrames(390, 1 / 60, false);
    const afterSettle = t.Debug.Destruction.State().runtime;
    return {
      spawned,
      defendersBefore,
      defendersAfter,
      westAfterBlast,
      westAfterWarning,
      eastState,
      activeMid,
      activeAfterSettle: afterSettle.activeDebris,
      frozenRubble: afterSettle.frozenRubble,
      debrisGroundTiles: afterSettle.debrisGroundTiles,
    };
  });
  assert.ok(collapse.spawned >= 4, `测试场应成功刷出 AI 演练班组（实测 ${collapse.spawned}）`);
  assert.ok(collapse.westAfterBlast === "warning" || collapse.westAfterBlast === "collapsed",
    `西夯土院承重墙遭重创后应进入预警或直接坍塌（实测 ${collapse.westAfterBlast}）`);
  assert.equal(collapse.westAfterWarning, "collapsed", "预警期满后西夯土院屋顶应完成连锁坍塌");
  assert.equal(collapse.eastState, "collapsed", "东青砖院应完成整栋坍塌");
  assert.ok(collapse.defendersAfter < collapse.defendersBefore,
    `塌顶应压伤屋内守军（${collapse.defendersBefore} -> ${collapse.defendersAfter}）`);
  assert.equal(collapse.activeAfterSettle, 0, "碎块静止后动态刚体必须全部冻结归零");
  assert.equal(collapse.debrisGroundTiles, 0, "动态碎块归零后临时地形刚体必须清理归零");
  assert.ok(collapse.frozenRubble > 0, `静态冻结瓦砾批应记录落地废墟（实测 ${collapse.frozenRubble}）`);

  // 拍塌房废墟全景 + 骨架/导航脏框调试图
  await page.evaluate(() => {
    const t = window.Taierzhuang;
    if (t.viewmodel?.root) t.viewmodel.root.visible = false;
    t.player.position.set(4200, 7.5, 4235);
    t.player.body?.Teleport?.(4200, 7.5, 4235);
    t.player.yaw = 0;
    t.player.pitch = -0.22;
    t.StepFrames(3, 1 / 60, true);
  });
  await page.screenshot({ path: path.join(out, "03_collapsed_village.png") });

  await page.evaluate(() => {
    const t = window.Taierzhuang;
    t.Debug.DestructionRange.ToggleSkeleton(true);
    t.Debug.DestructionRange.ToggleNavDirty(true);
    t.player.position.set(4200, 7.5, 4235);
    t.player.body?.Teleport?.(4200, 7.5, 4235);
    t.StepFrames(2, 1 / 60, true);
  });
  await page.screenshot({ path: path.join(out, "04_debug_overlay.png") });
  await page.evaluate(() => {
    const t = window.Taierzhuang;
    if (t.viewmodel?.root) t.viewmodel.root.visible = true;
  });
  console.log(`PASS collapse & settle (west=${collapse.westAfterWarning}, east=${collapse.eastState}, defenders=${collapse.defendersBefore}->${collapse.defendersAfter}, frozenRubble=${collapse.frozenRubble})`);

  // ---- 6. 毫秒级整场复原 ----------------------------------------------------
  const reset = await page.evaluate(async () => {
    const t = window.Taierzhuang;
    const { Vector3 } = await import("three");
    t.Debug.DestructionRange.ToggleSkeleton(false);
    t.Debug.DestructionRange.ToggleNavDirty(false);
    const t0 = performance.now();
    t.Debug.DestructionRange.Reset();
    const resetMs = performance.now() - t0;
    t.StepFrames(6, 1 / 60, false);
    const probeAfterReset = t.physics.Raycast(new Vector3(4207.8, 1.75, 4218.5), new Vector3(0, 0, -1), 7);
    const st = t.Debug.DestructionRange.State();
    return {
      resetMs,
      broken: st.destruction.clusters.broken,
      promoted: st.destruction.pieces.promoted,
      intactBuildings: st.destruction.buildings.intact,
      activeDebris: st.destruction.runtime.activeDebris,
      frozenRubble: st.destruction.runtime.frozenRubble,
      templeUnlocked: st.templeUnlocked,
      probeAfterResetTag: probeAfterReset?.box?.tag || null,
    };
  });
  assert.equal(reset.broken, 0, "复原后破损簇应归零");
  assert.equal(reset.promoted, 0, "复原后升格件应归零");
  assert.equal(reset.intactBuildings, 5, "复原后全部 5 组建筑回到 intact");
  assert.equal(reset.activeDebris, 0, "复原后活跃碎块应归零");
  assert.equal(reset.frozenRubble, 0, "复原后冻结瓦砾应归零");
  assert.equal(reset.templeUnlocked, false, "复原后剧情锁状态应重置");
  assert.equal(reset.probeAfterResetTag, "destructibleWall", "复原后原破口位置静态碰撞体应立刻恢复阻挡");
  assert.ok(reset.resetMs < 150, `整场复原应在毫秒级完成（实测 ${reset.resetMs.toFixed(1)} ms）`);
  console.log(`PASS reset (${reset.resetMs.toFixed(1)} ms)`);

  assert.deepEqual(errors, [], `不应有页面或控制台报错：${errors.join(" | ")}`);
  console.log("[destructionRangeBrowser] ALL PASS");
} finally {
  await browser.close();
  server.close();
}
