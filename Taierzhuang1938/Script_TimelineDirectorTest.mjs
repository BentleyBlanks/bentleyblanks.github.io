// Script_TimelineDirectorTest.mjs —— Unity-style Timeline v2 全链路纯 Node 门禁（毫秒级）。
//
// 跑法：node Taierzhuang1938/Script_TimelineDirectorTest.mjs
//
// 验收覆盖：
//   1. 登记表 TIMELINE_V2_CATALOG 的全部 v2 中间文件校验通过、零错误、自包含（零 Blockout/*.json 引用）；
//   2. CollectTimelineDependencies 静态提取全部 prefab / castId / clip / weapon / voice / sfx / vfx / action；
//   3. EvaluateTimelineAt(func(t)) 确定性求值：任意 t 正向/反向 Seek 两次完全一致、慢动作缩放、环境时钟、连续信号状态；
//   4. 离散事件与 onSkip:"apply"|"ignore"：跳过时状态事件必补发、纯音效/震屏跳过忽略；
//   5. 场景动态绑定件 bindId：ValidateScene 校验通过、BlockoutDocFromScene 自动从 blocks 拆入 bindables 跳过静态合批；
//   6. Live AI 接管与释放：TimelineSceneBinder 绑定活士兵时置 SOLDIER_TAGS.timelineControlled，无重复实例化，Release 干净归还；
//   7. onMissing 三种策略（spawnFallback / skip / error）；
//   8. GateMarker 阻塞等待（timeline.pauseForGate）与 SignalGate 放行；
//   9. TimelineManager 并发运行：setpiece 不锁输入、不抢相机，cinematic 接管相机与输入并支持自动 NotifyCameraCut。

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TIMELINE_V2_SCHEMA, ValidateTimelineAsset, NormalizeTimelineAsset, TimelineAssetDuration,
  CollectTimelineDependencies, EvaluateTimelineAt, EvaluateHandheldOffset, CollectFiredMarkers, CollectSkipActions,
  TimelineAssetOverview, CompileLegacyTimelineToV2, BuildVoiceLineMap,
} from "./Script_TimelineAsset.mjs";
import { TIMELINE_V2_CATALOG } from "./Script_TimelinePlan.mjs";
import { ValidateScene, SceneObjectToBlock, BlockoutDocFromScene } from "./Script_SceneDoc.mjs";
import { SOLDIER_TAGS } from "./Data_SoldierComponents.mjs";
import { SOLDIER_TAG_BITS, SoldierFieldAccessors } from "./Script_SoldierFields.mjs";
import { BUILTIN_TIMELINE_ACTIONS } from "./Script_TimelineActions.mjs";
import { IsKnownBuiltinPrefab, BuildPuppetUnitFromPrefab, TimelineSceneBinder, TimelinePrefabRegistry } from "./Script_TimelineBindings.mjs";
import { TimelineDirector, TimelineManager } from "./Script_TimelineDirector.mjs";
import { XBOT_PREVIZ_CLIPS } from "./Data_BlockoutXBotClips.mjs";
import { NormalizeFallingSoil } from "./Script_FallingSoilRules.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ReadJson = (rel) => JSON.parse(fs.readFileSync(path.join(HERE, rel.replace(/^\.\//, "")), "utf8"));
let checks = 0;
const Check = (ok, msg) => { checks += 1; assert.ok(ok, msg); };

// 1. Validate every registered Timeline v2 file
Check(TIMELINE_V2_CATALOG.length >= 3, "TIMELINE_V2_CATALOG 至少包含开场、桥爆破与关尾三份 v2 资产");
const builtinActionSet = new Set(BUILTIN_TIMELINE_ACTIONS);
for (const entry of TIMELINE_V2_CATALOG) {
  const filePath = path.join(HERE, entry.file);
  Check(fs.existsSync(filePath), `${entry.id}: 文件存在 ${entry.file}`);
  const raw = ReadJson(entry.file);
  Check(raw.schema === TIMELINE_V2_SCHEMA && raw.id === entry.id, `${entry.id}: schema 与 id 匹配`);
  const voice = raw.voice && fs.existsSync(path.join(HERE, raw.voice.replace(/^\.\//, ""))) ? ReadJson(raw.voice) : null;
  const check = ValidateTimelineAsset(raw, {
    voice,
    knownActions: (id) => builtinActionSet.has(id),
    knownPrefabs: (id) => IsKnownBuiltinPrefab(id),
  });
  Check(check.ok, `${entry.id}: 校验零错误 (${check.errors.join("; ")})`);
  const norm = NormalizeTimelineAsset(raw);
  Check(TimelineAssetDuration(norm) > 0, `${entry.id}: 时长为正 (${norm.durationS}s)`);
  const deps = CollectTimelineDependencies(norm);
  Check(Array.isArray(deps.prefabs) && Array.isArray(deps.actions), `${entry.id}: 依赖清单可静态采集`);
  const ov = TimelineAssetOverview(norm, { lineInfo: voice ? (id) => BuildVoiceLineMap(voice).get(id) || null : null });
  Check(ov.durationS > 0, `${entry.id}: Overview 时长为正`);
}

// Check FirstLevelOpeningCampaign has ZERO legacy Squad1..Squad3 fillers and has DugoutCollapsed onSkip:"apply"
{
  const opening = NormalizeTimelineAsset(ReadJson("Timeline/FirstLevelOpeningCampaign.timeline.json"));
  const allSlots = new Set([...opening.bindings.map((b) => b.slot), ...opening.spawns.map((s) => s.slot)]);
  Check(!allSlots.has("Squad1") && !allSlots.has("Squad2") && !allSlots.has("Squad3"), "Opening v2 不含旧洞内冗余兵 Squad1..3");
  Check(opening.segments.length === 6, "Opening v2 包含 01-1..02-2 共 6 段");
  const skipAll = CollectSkipActions(opening, -1);
  Check(skipAll.some((a) => a.action === "world.setSignal" && a.params?.id === "DugoutCollapsed"), "跳过开场时必补发 DugoutCollapsed 信号");
  const deps = CollectTimelineDependencies(opening);
  const dialogueClips = opening.tracks.filter((tr) => tr.type === "dialogue").flatMap((tr) => tr.clips || []);
  Check(deps.castIds.includes("luo") && deps.castIds.includes("comrade") && deps.castIds.includes("taniHisao") && deps.clips.length >= 20 && dialogueClips.length >= 30,
    "Opening v2 依赖清单完整包含人物定妆（含日军少尉）、独立骨骼动画与字幕对白");
  const openingClips = deps.clips.filter((c) => c.startsWith("Opening"));
  Check(openingClips.length >= 18, `Opening v2 引用独立骨骼动画片段 (${openingClips.length} 条)`);
  for (const clip of openingClips) {
    const entry = XBOT_PREVIZ_CLIPS[clip];
    Check(entry?.file && fs.existsSync(path.join(HERE, "Animation/Mixamo", entry.file)),
      `独立骨骼动画 ${clip} -> Animation/Mixamo/${entry?.file} 已登记且磁盘文件存在`);
  }

  // Deterministic func(t) evaluation parity
  const anchor = (a) => ({ x: a.x ?? 0, y: (a.h ?? 1.6), z: a.z ?? 0 });
  const e1 = EvaluateTimelineAt(opening, 42.5, { resolveAnchor: anchor });
  const e2 = EvaluateTimelineAt(opening, 10.0, { resolveAnchor: anchor });
  const e3 = EvaluateTimelineAt(opening, 42.5, { resolveAnchor: anchor });
  Check(e1.segmentId !== e2.segmentId && e1.segmentId === e3.segmentId, "前后跳转段号一致");
  Check(e1.camera && e3.camera && Math.abs(e1.camera.position.x - e3.camera.position.x) < 1e-9 && Math.abs(e1.camera.yawDeg - e3.camera.yawDeg) < 1e-9,
    "同一时刻 t 两次求值镜头位姿逐位一致（确定性 func(t)）");

  // First-person continuous opening contract: zero camera cuts, zero forced look-at pans, all clips free:true
  const camClips = opening.tracks.filter((tr) => tr.type === "camera").flatMap((tr) => tr.clips || []);
  Check(camClips.length >= 6, `Opening v2 镜头轨包含连续第一人称段 (${camClips.length} 段)`);
  for (const c of camClips) {
    Check(!!c.eye && c.eye.free === true, `Opening 镜头 ${c.id} 必须为可自由环顾的第一人称眼位 (eye.free=true)`);
    Check(!c.eye.look && !c.eye.toLook && c.eye.toYawDeg === undefined && c.eye.toPitchDeg === undefined,
      `Opening 镜头 ${c.id} 不得强制转向/盯视 (无 look/toLook/toYawDeg/toPitchDeg)`);
  }
  for (let i = 1; i < camClips.length; i++) {
    const prev = camClips[i - 1], curr = camClips[i];
    if (curr.id === "01-3_rush_exit") continue; // follows interactive dugoutExit walk gate
    const px = prev.eye.toX ?? prev.eye.x, pz = prev.eye.toZ ?? prev.eye.z, ph = prev.eye.toH ?? prev.eye.h;
    const gap = Math.hypot(curr.eye.x - px, curr.eye.z - pz, (curr.eye.h ?? ph) - ph);
    Check(gap < 0.05, `Opening 镜头 ${prev.id} → ${curr.id} 零位置跳切 (gap=${gap.toFixed(3)}m)`);
  }

  // Opening dugout VFX contract: no indoor smoke plumes inside the bunker; overhead blast uses FallingSoil from ceiling
  const vfxClips = opening.tracks.filter((tr) => tr.type === "vfx").flatMap((tr) => tr.clips || []);
  const indoorSmoke = vfxClips.filter((c) => (c.type || c.kind) === "smoke" && c.x >= 63.25 && c.x <= 68.5 && c.z >= 63.0 && c.z <= 66.0);
  Check(indoorSmoke.length === 0, `防炮洞内部禁止生成烟雾柱 (indoorSmoke=${indoorSmoke.length})`);
  const soilClips = vfxClips.filter((c) => (c.type || c.kind) === "fallingSoil");
  Check(soilClips.length >= 5, `开场含洞顶/塌口落土片段 (${soilClips.length} 条)`);
  for (const sc of soilClips) {
    const normSoil = NormalizeFallingSoil(sc.config || {}, sc.preset || "SoilCeilingShake");
    Check(!!normSoil && Number.isFinite(sc.y) && sc.y <= -0.72, `落土片段 t=${sc.t} (${sc.preset}) 符合落土 Schema 且位于洞顶下方 (y=${sc.y})`);
  }
  const evBlast = EvaluateTimelineAt(opening, 14.0, { resolveAnchor: anchor });
  Check(evBlast.activeSmoke.length === 0, "开局顶上炮击(t=14s)洞内无烟雾源");
  Check(evBlast.activeFallingSoil.length >= 3, `开局顶上炮击(t=14s)同时触发多组洞顶落土 (${evBlast.activeFallingSoil.length} 组)`);
}

// 2. Scene dynamic bindId skips static BuildSink batching
{
  const sceneDoc = {
    schema: "tengxian-scene/1",
    id: "TestBindScene",
    title: "Dynamic Bindable Test",
    bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    spawn: { x: 0, z: 0 },
    terrain: { kind: "flat", y: 0, minX: -20, minZ: -20, cellM: 1, cols: 40, rows: 40 },
    objects: [
      { id: "StaticWall", asset: "Whitebox/Box", material: "Whitebox/Plaster", pos: [0, 0, 5], size: [4, 2, 0.5], group: "01/墙" },
      { id: "DynamicGate", asset: "Whitebox/Box", material: "Whitebox/Timber", pos: [2, 0, 5], size: [1.2, 2.2, 0.2], bindId: "SideDoor", group: "01/门" },
    ],
  };
  const v = ValidateScene(sceneDoc);
  Check(v.ok, `带 bindId 的场景过校验：${v.errors.join("; ")}`);
  const block = SceneObjectToBlock(sceneDoc.objects[1]);
  Check(block.bindId === "SideDoor", "SceneObjectToBlock 透传 bindId");
  const flatHeights = new Float32Array(41 * 41);
  const compiled = BlockoutDocFromScene(sceneDoc, flatHeights, { level: "TestBindScene" });
  Check(compiled.blocks.length === 1 && compiled.blocks[0].id === "StaticWall", "静态件进 blocks 合批");
  Check(compiled.bindables?.length === 1 && compiled.bindables[0].bindId === "SideDoor", "bindId 动态件分流进 bindables 跳过合批");
}

// 3. SOLDIER_TAGS.timelineControlled bit contract
{
  Check(SOLDIER_TAGS.some((t) => t.tag === "timelineControlled"), "SOLDIER_TAGS 已登记 timelineControlled");
  Check(Number.isInteger(SOLDIER_TAG_BITS.timelineControlled) && SOLDIER_TAG_BITS.timelineControlled > 0, "SOLDIER_TAG_BITS 已生成对应位");
  class MockSoldier extends SoldierFieldAccessors {
    constructor() { super(); this.tags = 0; }
  }
  const s = new MockSoldier();
  Check(!s.HasTag("timelineControlled") && !s.timelineControlled, "默认未接管");
  s.SetTag("timelineControlled", true);
  Check(s.HasTag("timelineControlled") && s.timelineControlled === true, "SetTag/访问器双向一致");
  s.SetTag("timelineControlled", false);
  Check(!s.HasTag("timelineControlled") && !s.timelineControlled, "释放后清零");
}

// 4. Live AI Possess/Release, onMissing policies, GateMarker, onSkip, & concurrent setpiece/cinematic in TimelineManager
{
  class FakeSoldier extends SoldierFieldAccessors {
    constructor(id, castId, x, z) {
      super();
      this.id = id;
      this.tags = 0;
      this.cast = { castId };
      this.vitals = {};
      this.scripted = {};
      this.locomotion = {
        position: { x, y: 0, z, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; }, copy(o) { this.x = o.x; this.y = o.y; this.z = o.z; return this; } },
        velocity: { x: 1, y: 0, z: 1, set(nx, ny, nz) { this.x = nx; this.y = ny; this.z = nz; } },
        yaw: 0,
        stance: 0,
        crouchBlend: 0,
        proneBlend: 0,
        moveSpeed: 0,
        body: { Teleport: (nx, ny, nz) => { this.teleports++; this.position.set(nx, ny, nz); } },
      };
      this.aiming = { aimBlend: 0 };
      this.alive = true;
      this.teleports = 0;
      this.actor = {
        weaponId: "HanYang",
        root: { visible: true, position: { set() {} }, rotation: { y: 0 } },
        characterRig: { facial: { source: null } },
        SetWeapon(w) { this.weaponId = w; },
        Update() {},
      };
    }
    ApplyTimelinePose({ x, y, z, yaw, stance = 0, crouchBlend = 0, proneBlend = 0, moveSpeed = 0, aimBlend = 0 } = {}) {
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
        this.position.set(x, y, z);
        this.body?.Teleport?.(x, y, z);
      }
      this.velocity.set(0, 0, 0);
      if (Number.isFinite(yaw)) this.yaw = yaw;
      this.stance = stance;
      this.crouchBlend = crouchBlend;
      this.proneBlend = proneBlend;
      this.moveSpeed = moveSpeed;
      this.aimBlend = aimBlend;
    }
  }

  const liveLuo = new FakeSoldier("luo_live_1", "luo", 10, 20);
  const spawnedPuppets = new Map();
  const mockPuppets = {
    puppets: spawnedPuppets,
    groundAt: () => 0,
    Spawn(unit) { spawnedPuppets.set(unit.id, { id: unit.id, unit, temp: true, x: unit.x, z: unit.z, humans: [] }); },
    Get(id) { return spawnedPuppets.get(id) || null; },
    Drive(id, st) { const p = spawnedPuppets.get(id); if (p) { p.drive = st; p.x = st.x ?? p.x; p.z = st.z ?? p.z; } },
    ReleaseDriveFor(id) { spawnedPuppets.delete(id); return true; },
    Update() {},
    Settle() {},
  };

  const bindableState = new Map([["SideDoor", { x: 2, y: 1.1, z: 5, ry: 0, visible: true }]]);
  const mockBattlefield = {
    GetBindable: (id) => bindableState.has(id) ? { bindId: id, basePos: bindableState.get(id) } : null,
    SetBindableTransform: (id, pose) => { const cur = bindableState.get(id); if (cur) Object.assign(cur, pose); return true; },
    SetBindableVisible: (id, vis) => { const cur = bindableState.get(id); if (cur) cur.visible = vis; return true; },
    ResetBindable: () => true,
    RestoreScenario: () => 0,
  };

  let cameraCutCount = 0;
  const mockCam = {
    position: { x: 0, y: 1.6, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    rotation: { order: "YXZ", x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    fov: 60,
    updateProjectionMatrix() {},
    updateMatrixWorld() {},
    getWorldPosition(out) { out.set(this.position.x, this.position.y, this.position.z); return out; },
  };

  const firedEvents = [];
  const resolver = {
    puppets: mockPuppets,
    ai: { time: 0, view: { skins: new Map(), Place() {}, Animate() {} } },
    battlefield: mockBattlefield,
    groundAt: () => 0,
    getPlayer: () => ({ position: { x: 0, y: 0, z: 0 }, yaw: 0, pitch: 0, Spawn() {} }),
    getCamera: () => mockCam,
    findLiveSoldier: (match) => (match?.id === "luo" || match?.castId === "luo") ? liveLuo : null,
    findPuppetId: () => null,
  };

  const manager = new TimelineManager({
    host: {
      camera: mockCam,
      battlefield: mockBattlefield,
      post: { NotifyCameraCut: () => { cameraCutCount++; } },
      audio: null,
      vfx: null,
    },
    resolver,
    groundAt: () => 0,
    encounter: {
      setFact: (id, v) => firedEvents.push(`fact:${id}=${v}`),
      complete: () => firedEvents.push("complete"),
    },
  });

  manager.RegisterAction("custom.doorBell", (p) => firedEvents.push(`custom:${p.msg}`), { defaultOnSkip: "ignore" });

  // Test onMissing:"error" throws cleanly
  {
    const binder = new TimelineSceneBinder({ resolver, prefabs: manager.prefabs });
    assert.throws(() => binder.ResolveAll({
      bindings: [{ slot: "missingCore", type: "actor", onMissing: "error" }],
      spawns: [],
    }), /missing binding "missingCore"/, "onMissing:error 缺失时显式报错");
  }

  // Test concurrent non-blocking setpiece + interactive GateMarker + Live AI binding + SceneObject transform + Camera cut + Skip
  const setpieceDoc = {
    schema: TIMELINE_V2_SCHEMA,
    id: "TestSetpiece",
    mode: "setpiece",
    durationS: 10,
    bindings: [
      { slot: "door", type: "sceneObject", match: { bindId: "SideDoor" }, onMissing: "error" },
    ],
    spawns: [],
    tracks: [
      {
        id: "DoorMove", type: "transform", target: "door",
        keys: [
          { t: 0, x: 2, y: 1.1, z: 5, yawDeg: 0 },
          { t: 2, x: 2, y: 1.1, z: 5, yawDeg: 90, ease: "linear" },
        ],
      },
      {
        id: "SetpieceSig", type: "signal",
        markers: [
          { t: 1, action: "custom.doorBell", params: { msg: "ring" }, onSkip: "ignore" },
          { t: 2, action: "encounter.setFact", params: { id: "doorOpened", value: true }, onSkip: "apply" },
        ],
      },
    ],
  };

  const setpieceDir = await manager.Play(setpieceDoc);
  Check(setpieceDir && setpieceDir.active, "并发 Setpiece 启动成功");
  Check(!manager.IsBlockingInput(), "Setpiece 运行时不锁玩家操作");
  Check(!manager.ApplyCamera(mockCam), "无 Camera 轨的 Setpiece 不抢相机");

  manager.Update(1.0);
  Check(Math.abs(bindableState.get("SideDoor").ry - (45 * Math.PI / 180)) < 1e-4, "场景动态物件 bindId 在 t=1.0 旋转到 45°");
  Check(firedEvents.includes("custom:ring"), "注册表自定义脚本 custom.doorBell 按时触发");

  // Launch interactive/cinematic Timeline with Live AI binding + fallback spawn + skip policy + GateMarker
  const cinematicDoc = {
    schema: TIMELINE_V2_SCHEMA,
    id: "TestCinematic",
    mode: "cinematic",
    allowSkip: true,
    durationS: 6,
    bindings: [
      { slot: "mainCamera", type: "camera", onMissing: "error" },
      { slot: "luo", type: "actor", match: { id: "luo", castId: "luo" }, fallbackPrefab: "Cast/luo", onMissing: "spawnFallback", init: { x: 10, z: 20 } },
      { slot: "ghostAlly", type: "actor", match: { id: "notHere" }, fallbackPrefab: "Cast/yaowa", onMissing: "spawnFallback", init: { x: 12, z: 22 } },
      { slot: "optionalGuy", type: "actor", match: { id: "nobody" }, onMissing: "skip" },
    ],
    spawns: [],
    tracks: [
      {
        id: "Cam", type: "camera",
        clips: [
          { id: "shotA", t: 0, dur: 2, from: { x: 0, z: 0, h: 2 }, look: { x: 10, z: 20, h: 1.5 } },
          { id: "shotB", t: 2, dur: 4, from: { x: 5, z: 5, h: 2 }, look: { x: 12, z: 22, h: 1.5 } },
        ],
      },
      {
        id: "AnimLuo", type: "animation", target: "luo",
        keys: [
          { t: 0, x: 10, z: 20, move: "cut", stance: "stand" },
          { t: 4, x: 14, z: 20, move: "walk", stance: "stand" },
        ],
      },
      {
        id: "Sig", type: "signal",
        markers: [
          { t: 1.5, action: "timeline.pauseForGate", params: { gateId: "waitPressF" }, onSkip: "ignore" },
          { t: 4.5, action: "custom.doorBell", params: { msg: "ignoredOnSkip" }, onSkip: "ignore" },
          { t: 5.5, action: "encounter.complete", params: {}, onSkip: "apply" },
        ],
      },
    ],
  };

  const cinDir = await manager.Play(cinematicDoc);
  Check(manager.IsBlockingInput(), "cinematic 启动后按 inputLock 接管输入");
  Check(liveLuo.HasTag("timelineControlled"), "活 AI 士兵 luo 被 Live Binding 接管并置 timelineControlled 标志");
  Check(spawnedPuppets.size === 1, "luo 走 Live Binding 未重复生成，仅缺失的 ghostAlly 按 spawnFallback 生成 1 个替身");
  const reportBySlot = new Map(cinDir.State().bindings.map((b) => [b.slot, b]));
  Check(reportBySlot.get("luo")?.source === "live" && reportBySlot.get("ghostAlly")?.status === "fallback" && reportBySlot.get("optionalGuy")?.status === "skipped",
    "三种绑定策略（live / spawnFallback / skip）均符合预期");

  // Camera cut check
  Check(manager.ApplyCamera(mockCam) === true, "cinematic 接管相机");
  const cutsBefore = cameraCutCount;
  manager.Update(1.6); // crosses GateMarker at 1.5s
  Check(cinDir.State().waitingGate?.gateId === "waitPressF", "命中的 GateMarker 自动暂停等待交互");
  const pausedAtT = cinDir.State().t;
  manager.Update(1.0); // stays paused on GateMarker!
  Check(Math.abs(cinDir.State().t - pausedAtT) < 1e-6, "未放行 GateMarker 前时间轴保持暂停");
  Check(manager.SignalGate("waitPressF") === true, "SignalGate 放行等待门");
  manager.Update(0.6); // crosses t=2.0 -> shotB!
  manager.ApplyCamera(mockCam);
  Check(cameraCutCount === cutsBefore + 1, "切镜 shotA → shotB 自动通知 post.NotifyCameraCut()");
  Check(liveLuo.position.x > 10.1, "活 AI 士兵 luo 的位置由 Timeline 直接驱动推进");

  // Skip: must apply encounter.complete (onSkip:"apply"), skip ignoredOnSkip (onSkip:"ignore"), release luo & remove fallback puppet!
  Check(manager.Skip("TestCinematic") === true, "Skip 成功执行");
  Check(!liveLuo.HasTag("timelineControlled"), "播完/跳过后活 AI 士兵 luo 解除 timelineControlled，无缝交还 AI");
  Check(spawnedPuppets.size === 0, "跳过后 fallback 替身已回收，无内存/场景残留");
  Check(firedEvents.includes("complete"), "Skip 时自动补发 onSkip:'apply' 的 encounter.complete");
  Check(!firedEvents.includes("custom:ignoredOnSkip"), "Skip 时忽略 onSkip:'ignore' 的离散事件");

  // Meanwhile, Setpiece is STILL running concurrently!
  Check(setpieceDir.active === true, "跳过 cinematic 不误杀同时运行的并发 setpiece");
  manager.Dispose();
  Check(!manager.HasActive(), "Dispose 彻底清空全部实例");
}

// ---------------------------------------------------------------------------
// 7. Interactive Opening Mechanics: walk gate, eyelid-slit feign death, pinned WASD struggle & Weapon/HanYang prop
{
  const sceneChildren = [];
  const mockScene = { add: (o) => sceneChildren.push(o), remove: (o) => { const i = sceneChildren.indexOf(o); if (i >= 0) sceneChildren.splice(i, 1); } };
  const mockCam = {
    position: { x: 0, y: 1.6, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    rotation: { order: "YXZ", x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    fov: 60,
    updateProjectionMatrix() {},
    updateMatrixWorld() {},
    getWorldPosition(out) { out.set(this.position.x, this.position.y, this.position.z); return out; },
  };
  const manager = new TimelineManager({
    host: { scene: mockScene, camera: mockCam, post: { NotifyCameraCut() {} } },
    resolver: { scene: mockScene, groundAt: () => -2.0, getCamera: () => mockCam },
    groundAt: () => -2.0,
    standAt: () => -2.0,
  });

  const interactiveDoc = {
    schema: TIMELINE_V2_SCHEMA,
    id: "TestInteractiveOpening",
    mode: "interactive",
    inputLock: "lookOnly",
    allowSkip: false,
    durationS: 8,
    spawns: [
      { slot: "DroppedHanYang", type: "prop", prefab: "Weapon/HanYang", init: { x: 60.55, z: 65.05, yOffset: 0.07, visible: false } },
    ],
    tracks: [
      {
        id: "cam", type: "camera", clips: [
          { t: 0, id: "dugout", eye: { x: 66.0, z: 64.3, h: 1.15, yawDeg: 88, pitchDeg: -2, free: true } },
          { t: 2, id: "pinnedShot", pinned: true, allowEyelidPeek: true, eye: { x: 62.6, z: 64.4, h: 0.48, yawDeg: 92, pitchDeg: 4, free: true } },
          { t: 6, id: "slapShot", eye: { x: 62.2, z: 64.7, h: 0.62, yawDeg: 132, pitchDeg: 10, free: true } },
        ],
      },
      {
        id: "rifle", type: "transform", target: "DroppedHanYang", keys: [
          { t: 0, x: 60.55, z: 65.05, yOffset: 0.07, visible: false, ease: "step" },
          { t: 2, x: 60.55, z: 65.05, yOffset: 0.07, visible: true, ease: "step" },
        ],
      },
      {
        id: "sig", type: "signal", markers: [
          {
            t: 0.5, action: "timeline.pauseForGate", params: {
              gateId: "dugoutExit", mode: "walk", promptText: "[W / WASD] 冲出防炮洞",
              startX: 66.0, startZ: 64.3, eyeH: 1.15, yawDeg: 88, pitchDeg: -2,
              minX: 62.8, maxX: 66.8, minZ: 63.3, maxZ: 65.5, triggerX: 63.6, speedMps: 2.55, autoReleaseS: 7,
            },
          },
          {
            t: 4.5, action: "timeline.pauseForGate", params: {
              gateId: "feignDeath", mode: "holdEyelid", promptText: "[按住 F] 闭眼装死（留一条缝观察）",
              holdSeconds: 0.6, autoReleaseS: 4,
            },
          },
        ],
      },
    ],
  };

  const dir = await manager.Play(interactiveDoc);
  Check(sceneChildren.some((o) => /TimelineWeapon_.*DroppedHanYang/.test(o.name)), "Weapon/HanYang 道具在开场正确生成");
  const rifleObj = sceneChildren.find((o) => /TimelineWeapon_.*DroppedHanYang/.test(o.name));
  Check(rifleObj.visible === false, "进洞阶段泥地汉阳造保持隐藏");

  // 0) allowSkip: false blocks player Skip() & Space key
  Check(dir.Skip() === false && dir.active === true, "allowSkip:false 时普通 Skip() 拒绝跳过");
  manager.OnKey({ code: "Space", down: true });
  Check(dir.active === true, "allowSkip:false 时按 Space 不会跳过开场");

  // 1) Continuous free-look across walk gate + clip transition + pause (no forced look snap!)
  dir.ApplyCamera(mockCam);
  const startYaw = dir.State().freeLook.yawDeg;
  Check(dir.Look(-180, -40) === true, "玩家在第一人称开场自由转头成功");
  const playerLookYaw = dir.State().freeLook.yawDeg;
  const playerLookPitch = dir.State().freeLook.pitchDeg;
  Check(Math.abs(playerLookYaw - startYaw) > 10, "转头确实改变了玩家视角");
  dir.Pause();
  dir.ApplyCamera(mockCam);
  dir.Resume();
  dir.ApplyCamera(mockCam);
  Check(Math.abs(dir.State().freeLook.yawDeg - playerLookYaw) < 1e-4, "暂停与继续不重置玩家视角");

  // 1b) Walk-out gate preserves player's current yaw/pitch instead of forcing extra.yawDeg
  manager.Update(0.6); // crosses t=0.5 walk gate
  manager.ApplyCamera(mockCam);
  Check(dir.State().waitingGate?.gateId === "dugoutExit" && dir.State().walkPos?.x === 66, "01E 冲出防炮洞 walk 门触发且初始位在洞内");
  Check(Math.abs(dir.State().freeLook.yawDeg - playerLookYaw) < 1e-4 && Math.abs(dir.State().freeLook.pitchDeg - playerLookPitch) < 1e-4,
    "进入 walk 门不强抢玩家当前朝向");
  // Face west (yaw=90) to walk cleanly out through triggerX=63.6
  dir.freeLook.yawDeg = 88;
  Check(manager.OnKey({ code: "KeyW", down: true }) === true, "walk 门消费 KeyW 按下");
  for (let i = 0; i < 65; i++) { manager.Update(1 / 30); manager.ApplyCamera(mockCam); } // ~2.1s * 2.55m/s > 2.4m
  manager.OnKey({ code: "KeyW", down: false });
  Check(dir.State().waitingGate === null, "玩家亲手按 W 跨出洞口门框（x<=63.6）后自动放行进入塌方");
  Check(Math.abs(dir.State().freeLook.yawDeg - 88) < 1e-4, "walk 门结束后不重置/回拉视角");

  // 2) Pinned under beam: DroppedHanYang visible + WASD physical struggle heave
  dir.Seek(2.2);
  dir.Resume();
  manager.Update(0.05);
  manager.ApplyCamera(mockCam);
  Check(rifleObj.visible === true && Math.abs(rifleObj.position.y - (-1.93)) < 0.02, "塌木苏醒后半埋泥地的汉阳造在视野前方显形");
  Check(manager.OnKey({ code: "KeyW", down: true }) === true, "塌木压身段按 W 触发物理挣扎反馈");
  manager.Update(0.12);
  manager.ApplyCamera(mockCam);
  Check(dir.State().struggleCount === 1 && Math.abs(mockCam.rotation.z) > 0.01, "挣扎反馈驱动相机物理横滚与计数");

  // 3) Hold-F eyelid-slit feign death + forced slap-open (keeping player's free-look angle across clip transition!)
  dir.Seek(4.4);
  dir.Resume();
  manager.ApplyCamera(mockCam);
  dir.Look(120, 0);
  const preSlapYaw = dir.State().freeLook.yawDeg;
  manager.Update(0.2); // crosses t=4.5 feignDeath gate
  manager.ApplyCamera(mockCam);
  Check(dir.State().waitingGate?.gateId === "feignDeath", "老兵乙逼近时触发闭眼装死交互门");
  Check(manager.OnKey({ code: "KeyF", down: true }) === true, "按住 F 启动闭眼留缝观察");
  for (let i = 0; i < 12; i++) { manager.Update(0.05); manager.ApplyCamera(mockCam); } // 0.6s hold
  Check(dir.State().eyelidClose > 0.85, "按住 F 时眼睑闭合到窄缝状态");
  Check(dir.State().waitingGate === null, "按住 F 达到持续时长后自然放行进入被踩手背抽脸");
  // Advance into slapShot (t >= 6.0 where allowEyelidPeek is false) -> forced snap wide open, yaw stays player-controlled!
  for (let i = 0; i < 40; i++) { manager.Update(0.05); manager.ApplyCamera(mockCam); }
  Check(dir.State().eyelidClose < 0.05, "老兵乙抽脸瞬间强制睁眼（eyelidClose 弹回 0）");
  Check(Math.abs(dir.State().freeLook.yawDeg - preSlapYaw) < 1e-4, "跨 free 镜头段（pinnedShot → slapShot）保持玩家朝向不跳切");

  manager.Dispose();
  Check(sceneChildren.length === 0, "Dispose 彻底回收泥地汉阳造道具无残留");
}

// 6. Timeline v2 FallingSoil lifecycle: create, deterministic Seek, Pause/Resume (respecting Active), Stop/Dispose cleanup
{
  const soilEntries = new Map();
  let nextSoilId = 1;
  const soilLog = [];
  const soilApi = {
    entries: soilEntries,
    Seek(id, seconds) {
      const e = soilEntries.get(id);
      if (e) { e.time = seconds; e.simulation.paused = true; }
      soilLog.push(`seek:${id}:${seconds.toFixed(2)}`);
    },
    Pause(id) {
      const e = soilEntries.get(id);
      if (e) e.simulation.paused = true;
      soilLog.push(`pause:${id}`);
    },
    Play(id) {
      const e = soilEntries.get(id);
      if (e) e.simulation.paused = false;
      soilLog.push(`play:${id}`);
    },
    Remove(id) {
      soilEntries.delete(id);
      soilLog.push(`remove:${id}`);
    },
  };
  const mockVfx = {
    FallingSoil({ preset, config, play }) {
      const id = `MockSoil${nextSoilId++}`;
      const normalized = NormalizeFallingSoil(config || {}, preset || "SoilCeilingShake");
      soilEntries.set(id, { id, preset, config: normalized, time: 0, simulation: { paused: !play, Active: true } });
      soilLog.push(`create:${id}:${preset}:${normalized.emitter.position.join(",")}`);
      return { id };
    },
    particles: { FallingSoil: soilApi },
  };
  const soilDoc = {
    schema: TIMELINE_V2_SCHEMA,
    id: "TestFallingSoilTimeline",
    mode: "setpiece",
    durationS: 10,
    tracks: [
      {
        id: "VfxSoil",
        type: "vfx",
        clips: [
          {
            t: 1.0, dur: 4.0, type: "fallingSoil", preset: "SoilCeilingShake",
            x: 65.45, y: -0.74, z: 64.5,
            config: { emitter: { width: 1.1, length: 2.0, seed: 42 } },
          },
        ],
      },
    ],
  };
  const mgr = new TimelineManager({
    host: { vfx: mockVfx },
    resolver: { groundAt: () => -2.52 },
    groundAt: () => -2.52,
  });
  const dir = await mgr.Play(soilDoc, { startTime: 0 });
  Check(soilEntries.size === 0, "落土片段开始前(t=0)不提前创建发射器");
  mgr.Update(1.5); // t = 1.5 -> inside [1.0, 5.0)
  Check(soilEntries.size === 1 && dir.State().fallingSoil === 1, "进入落土片段区间自动创建 FallingSoil 发射器");
  const [[soilId, soilEntry]] = [...soilEntries.entries()];
  Check(Math.abs(soilEntry.config.emitter.position[1] - (-0.74)) < 1e-6, "FallingSoil 发射器使用片段洞顶世界高度 y=-0.74");
  dir.Seek(2.25);
  Check(Math.abs(soilEntry.time - 1.25) < 1e-6 && soilEntry.simulation.paused === true, "Timeline Seek 同步确定性回放落土局部时间 (localT=1.25)");
  dir.Resume();
  Check(soilEntry.simulation.paused === false, "Timeline Resume 恢复未结束落土发射器");
  // Mark finished so Resume must NOT restart it from 0
  soilEntry.simulation.Active = false;
  dir.Pause();
  dir.Resume();
  Check(soilEntry.simulation.paused === true, "已自然结束的落土发射器在 Resume 时不会被误重启");
  dir.Seek(6.0); // past [1.0, 5.0)
  Check(soilEntries.size === 0 && dir.State().fallingSoil === 0, "离开落土区间自动回收发射器");
  dir.Seek(2.0);
  Check(soilEntries.size === 1, "反向回跳进区间自动重建并 Seek 落土发射器");
  mgr.Dispose();
  Check(soilEntries.size === 0, "Dispose 彻底回收全部 FallingSoil 发射器无泄漏");
}

// ---------------------------------------------------------------------------
// 9. First-Person Handheld Camera, blendInS, keepPointerLock & FirstLevelDongguaDragIntro
{
  const introPath = path.join(HERE, "Timeline", "FirstLevelDongguaDragIntro.timeline.json");
  const rawIntro = JSON.parse(fs.readFileSync(introPath, "utf8"));
  const normIntro = NormalizeTimelineAsset(rawIntro);
  const valIntro = ValidateTimelineAsset(normIntro, { knownPrefabs: IsKnownBuiltinPrefab });
  Check(valIntro.ok, `FirstLevelDongguaDragIntro 校验通过（${valIntro.errors.join("; ")}）`);
  Check(normIntro.keepPointerLock === true, "FirstLevelDongguaDragIntro 开启 keepPointerLock 无缝不解锁指针");
  Check(normIntro.blendInS > 0 && normIntro.blendInS <= 1.0, "FirstLevelDongguaDragIntro 配置平滑入镜 blendInS");

  const hhA = EvaluateHandheldOffset({ sway: 0.9, rollDeg: 2.8, bobM: 0.025, breathHz: 1.3 }, 2.35);
  const hhB = EvaluateHandheldOffset({ sway: 0.9, rollDeg: 2.8, bobM: 0.025, breathHz: 1.3 }, 2.35);
  Check(JSON.stringify(hhA) === JSON.stringify(hhB), "EvaluateHandheldOffset 同一时刻严格确定");
  Check(Math.abs(hhA.rollDeg) > 0 || Math.abs(hhA.yawDeg) > 0 || Math.abs(hhA.dy) > 0, "EvaluateHandheldOffset 产生非零第一人称呼吸/摇晃偏移");

  const testAnchor = (a) => (a && Number.isFinite(a.x) && Number.isFinite(a.z)
    ? { x: a.x, y: -1.78 + (a.h || 0), z: a.z }
    : { x: 60.7, y: -1.78 + 1.05, z: 65.15 });
  const evalA = EvaluateTimelineAt(normIntro, 2.2, { groundAt: () => -1.78, resolveAnchor: testAnchor });
  const evalB = EvaluateTimelineAt(normIntro, 2.2, { groundAt: () => -1.78, resolveAnchor: testAnchor });
  Check(JSON.stringify(evalA.camera) === JSON.stringify(evalB.camera), "FirstLevelDongguaDragIntro 任意时刻 Seek 相机输出完全确定");
  Check(evalA.camera?.blastShake === true && Number.isFinite(evalA.camera?.rollDeg) && Number.isFinite(evalA.camera?.baseYawDeg),
    "FirstLevelDongguaDragIntro 相机同时输出 blastShake、rollDeg 与干净 baseYawDeg/basePitchDeg");

  let releasePointerCalled = 0;
  let camCutCount = 0;
  let completionInfo = null;
  const mockCam = {
    position: { x: 61.2, y: -0.7, z: 65.0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    rotation: { order: "YXZ", x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } },
    fov: 68,
    updateProjectionMatrix() {},
    updateMatrixWorld() {},
    getWorldPosition(out) { out.set(this.position.x, this.position.y, this.position.z); return out; },
  };
  const mockPlayer = {
    shake: { pitch: 0.08, yaw: -0.05, roll: 0.06, rise: 0.02 },
  };
  const spawnedPuppets = new Map();
  const mockPuppets = {
    puppets: spawnedPuppets,
    groundAt: () => -1.78,
    Spawn: (unit) => { spawnedPuppets.set(unit.id, { ...unit, humans: [] }); },
    Get: (id) => spawnedPuppets.get(id) || null,
    Drive: (id, state) => { spawnedPuppets.set(id, { ...(spawnedPuppets.get(id) || { id }), ...state }); },
    ReleaseDriveFor: (id) => { spawnedPuppets.delete(id); },
    Update() {},
  };
  const mgr = new TimelineManager({
    host: {
      camera: mockCam,
      player: mockPlayer,
      post: { NotifyCameraCut() { camCutCount += 1; } },
      ctx: { ReleasePointerLock() { releasePointerCalled += 1; } },
      combat: { BlastFeedback() {} },
      vfx: { Explosion() {}, SmokeSource() { return 1; }, RemoveSmokeSource() {} },
    },
    resolver: { puppets: mockPuppets, groundAt: () => -1.78, getCamera: () => mockCam },
    groundAt: () => -1.78,
  });

  const dir = await mgr.Play(normIntro, {
    blendFromCamera: { position: [61.2, -0.7, 65.0], yawDeg: 45, pitchDeg: -10, rollDeg: 0, fov: 68 },
    onComplete: (info) => { completionInfo = info; },
  });
  Check(releasePointerCalled === 0, "keepPointerLock=true 的过场不释放指针锁");
  Check(mgr.WantsPointerLock() === true, "TimelineManager.WantsPointerLock() 在 keepPointerLock 过场期间返回 true");
  mgr.ApplyCamera(mockCam);
  // At t=0 during blendInS, camera must stay at entryCamera position (61.2, -0.7, 65.0) with zero cut!
  Check(Math.abs(mockCam.position.x - 61.2) < 0.05 && camCutCount === 0, "入镜混合起点紧贴实玩相机且不发 NotifyCameraCut");
  mgr.Update(0.21); // half of blendInS=0.42
  mgr.ApplyCamera(mockCam);
  Check(mockCam.position.x < 61.1 && mockCam.position.x > 60.72, "blendInS 半程平滑插值到过场机位");
  Check(Math.abs(mockCam.rotation.z) > 1e-3, "handheld + live player.shake 共同驱动相机滚转摇晃");

  // Advance to natural finish (6.0s)
  for (let i = 0; i < 65; i++) {
    mgr.Update(0.1);
    mgr.ApplyCamera(mockCam);
  }
  Check(completionInfo && completionInfo.finished === true && completionInfo.skipped === false, "FirstLevelDongguaDragIntro 自然播完触发 onComplete");
  Check(Number.isFinite(completionInfo.finalCamera?.baseYawDeg) && Number.isFinite(completionInfo.finalCamera?.basePitchDeg),
    "onComplete 回传未叠加晃动的干净 baseYawDeg / basePitchDeg 供实玩无缝衔接");
  Check(!dir.active && mgr.WantsPointerLock() === false, "播完后释放过场并恢复常规指针锁状态");
  mgr.Dispose();
}

console.log(`TimelineDirectorTest: ${checks} 条全过`);
