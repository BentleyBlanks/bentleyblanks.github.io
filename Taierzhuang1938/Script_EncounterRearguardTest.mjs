// 方案一「北沙河穿院破墙与救护所北口焦土断后」纯逻辑与运行时门禁测试（纯 Node，毫秒级）：
// 覆盖 09c 炸墙替代便门、10c 零站桩/零纯计时过关、柴草火障（F/打马灯/炮击引燃）熏盲 tank4、
// 铁桶延时鞭炮诱偏日军听声掷弹筒、缴获八九式交刘文财（T 键校射）、双红信号弹衔接 10d 空袭与 Reset 清理。

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { CompileEncounterVariant } from "./Script_EncounterVariants.mjs";
import { EncounterPlayPlan } from "./Script_EncounterPlayPlan.mjs";
import { CompileDestructionBlueprint } from "./Script_DestructionCompiler.mjs";
import { DestructionCore, FieldFromBlast } from "./Script_DestructionCore.mjs";

const threeVendorUrl = new URL("./vendor/three/build/three.module.js", import.meta.url).href;
const threeHooks = registerHooks({
  resolve(id, context, next) {
    if (id === "three") return { url: threeVendorUrl, shortCircuit: true };
    return next(id, context);
  },
});
const THREE = await import("three");
const { EncounterRearguardRuntime } = await import("./Script_EncounterRearguardRuntime.mjs");
threeHooks.deregister();

const merged = CompileEncounterVariant("L1_BeishaheMerged");
assert.ok(merged.rearguard?.arenas?.["10c"], "L1_BeishaheMerged 挂载 10c 焦土断后纯数据配置");
assert.ok(merged.rearguard?.breachHooks?.["09c"], "L1_BeishaheMerged 挂载 09c 隔墙爆破替代便门钩子");

function CreateFakeHost() {
  const registered = new Map();
  const audioLog = [];
  const shells = [];
  const vfxEffects = [];
  const removedFx = [];
  const stimuli = [];
  const hints = [];
  let nextFx = 1;
  const wallBlocks = [
    { id: "MA3_WallR_South", x: 125.1, y: 1.1, z: 572.1, w: 0.5, h: 2.2, d: 13.0, ry: 0, destructible: true, destructionMaterial: "rammedEarth", destructionPolicy: "full" },
    { id: "S2_MCW_5_SplitWall_Mid", x: 102.6, y: 0.94, z: 672.8, w: 0.38, h: 1.88, d: 11.88, ry: 0, destructible: true, destructionMaterial: "rammedEarth", destructionPolicy: "full" },
  ];
  const blueprint = CompileDestructionBlueprint({ blocks: wallBlocks, policies: { defaultPolicy: "full" } });
  const destructionCore = new DestructionCore(blueprint, { keepStubs: false });

  const player = {
    Alive: true,
    position: new THREE.Vector3(121, 0, 722.5),
    EyePosition: new THREE.Vector3(121, 1.6, 722.5),
    eyeHeight: 1.6,
    yaw: 0,
    pitch: 0,
    viewDir: new THREE.Vector3(0, 0, -1),
    ViewDirection(out) { return out.copy(this.viewDir).normalize(); },
  };
  const camera = {
    getWorldDirection(out) { return out.copy(player.viewDir).normalize(); },
  };
  const host = {
    scene: new THREE.Group(),
    player,
    camera,
    state: { playerShots: 0, grenades: 3, bundles: 2 },
    battlefield: {
      GroundHeight: () => 0,
      Raycast: () => null,
      destruction: { core: destructionCore },
    },
    interact: {
      points: registered,
      Register(spec) { registered.set(spec.id, spec); return spec.id; },
      Clear(tag) {
        for (const [id, pt] of [...registered]) if (!tag || pt.tag === tag) registered.delete(id);
      },
      Query() { return null; },
    },
    combat: {
      FireShell(from, target, opts) { shells.push({ from: from.clone(), target: target.clone(), opts }); return {}; },
    },
    vfx: {
      Explosion(pos, opts) { vfxEffects.push({ kind: "Explosion", pos: pos.clone(), opts }); },
      SceneEffect(pos, id, opts) { const h = nextFx++; vfxEffects.push({ kind: "SceneEffect", id, handle: h, pos: pos.clone(), opts }); return h; },
      SmokeSource(pos, opts) { const h = nextFx++; vfxEffects.push({ kind: "SmokeSource", handle: h, pos, opts }); return h; },
      RemoveSmokeSource(h) { removedFx.push(h); },
      IncomingMarker(pos, flight, opts) { vfxEffects.push({ kind: "IncomingMarker", pos: pos.clone(), flight, opts }); },
      Impact(pos) { vfxEffects.push({ kind: "Impact", pos: pos.clone() }); },
      MuzzleFlash(pos) { vfxEffects.push({ kind: "MuzzleFlash", pos: pos.clone() }); },
    },
    audio: {
      Play(cue, opts) { audioLog.push({ cue, opts }); },
    },
    ai: {
      NoteStimulus(kind, pos, opts) { stimuli.push({ kind, pos: pos.clone(), opts }); },
    },
    hud: {
      ShowHint(text) { hints.push(text); },
    },
  };
  return { host, registered, audioLog, shells, vfxEffects, removedFx, stimuli, hints, destructionCore };
}

// 1. 09c 炸穿土坯隔墙 MA3_WallR_South 自动解锁 SideGateOpen 替代便门
{
  const env = CreateFakeHost();
  const plan = new EncounterPlayPlan(merged.defaultDocument, merged.BeatById("09c").start, merged);
  const rt = new EncounterRearguardRuntime(env.host, merged, { groundAt: () => 0 });
  const frame09c = plan.Frame();
  rt.Update(0.1, frame09c, { plan });
  assert.equal(plan.interacted.has("09c"), false, "墙未炸穿时 09c 便门未提前解锁");

  const blastRes = env.destructionCore.ApplyField(FieldFromBlast([125.1, 1.0, 572.1], 3.8, 92, "grenade", "Grenade"));
  assert.ok(blastRes.breachedAny, "手榴弹应真实炸开 MA3_WallR_South 土坯墙集群");
  const step = rt.Update(0.1, frame09c, { plan });
  assert.equal(plan.interacted.has("09c"), true, "炸开 MA3_WallR_South 后自动视同打开老耿家入口通道");
  assert.ok(step.facts.includes("SideGateOpen"), "同时写入 SideGateOpen 信号");
  assert.ok(rt.ActiveSpeech()?.text.includes("炸通了"), "刘文财发出炸墙破口语音提示");
  rt.Dispose();
}

// 2. 10c 零纯计时过关 & 零读心炮击：原地挂机 300s 进度恒为 0、无敌炮偷袭
{
  const env = CreateFakeHost();
  const plan = new EncounterPlayPlan(merged.defaultDocument, merged.BeatById("10c").start, merged);
  const rt = new EncounterRearguardRuntime(env.host, merged, { groundAt: () => 0 });
  const frame10c = plan.Frame();
  for (let i = 0; i < 600; i++) rt.Update(0.5, frame10c, { plan });
  const st = rt.State();
  assert.equal(st.active, true, "进入 10c 自动挂载断后据点");
  assert.equal(st.evacProgress, 0, "原地挂机 300s 后送进度仍为 0%（绝无纯计时过关）");
  assert.equal(st.tankStalled, false, "未点火障前 tank4 保持威胁态");
  assert.equal(st.completed, false);
  assert.equal(env.shells.length, 0, "玩家未开火也未敲桶时，日军掷弹筒绝不读心乱砸");
  assert.equal(env.registered.size, 5, "挂载 2 处火障 + 2 只铁桶 + 1 处八九式交接箱共 5 个交互点");

  // 步枪跳弹提示
  rt.OnTankBulletHit("tank4");
  assert.ok(env.hints.some((h) => h.includes("跳弹")), "步枪命中九四式跳弹时给出点火/打马灯提示");
  rt.Dispose();
}

// 3. 10c 全套玩法闭环：打马灯点火熏盲 tank4 + 踢铁桶延时鞭炮诱偏敌炮 + 交八九式给刘文财按 T 远距引燃第二火障 + 破墙 + 双红信号弹切入 10d
{
  const env = CreateFakeHost();
  const plan = new EncounterPlayPlan(merged.defaultDocument, merged.BeatById("10c").start, merged);
  const rt = new EncounterRearguardRuntime(env.host, merged, { groundAt: () => 0 });
  let frame = plan.Frame();
  rt.Update(0.05, frame, { plan });

  // A) 瞄准西火障红马灯 [131.0, 2.08, 688.5] 开一枪直接引燃！
  env.host.player.position.set(121, 0, 693);
  env.host.player.EyePosition.set(121, 1.6, 693);
  env.host.player.viewDir.set(131.0 - 121, 2.08 - 1.6, 688.5 - 693).normalize();
  env.host.state.playerShots += 1;
  const shotStep = rt.Update(0.05, frame, { plan });
  assert.equal(rt.State().tankStalled, true, "击碎红马灯立即点起火障并熏盲 tank4");
  assert.equal(shotStep.tankOverrides.get("tank4")?.smokeBlinded, true, "输出 tank4 smokeBlinded=true 覆写");
  assert.ok(shotStep.facts.includes("VillageScorched"), "点起第一道火障写入 VillageScorched 信号");
  assert.equal(rt.State().evacProgress, 35, "首道火障贡献 +35% 牵制进度");
  assert.ok(env.vfxEffects.some((e) => e.kind === "SceneEffect" && e.id === "FireMedium"), "生成真实 FireMedium 火焰 VFX");
  assert.ok(rt.ActiveSpeech()?.actorId === "geng", "触发老耿鲁南话呐喊");

  // B) 踢响西院铁桶并点 4.5s 延时鞭炮，随后撤到东院 [134, 675] 戏耍敌掷弹筒
  assert.equal(rt.TriggerDecoy("RearguardDecoy_West"), true, "触发西院铁桶延时鞭炮");
  assert.ok(env.audioLog.some((a) => a.cue === "impactMetal"), "铁桶立即响金属撞击声");
  assert.ok(env.audioLog.some((a) => a.cue === "grenadeFuseHiss"), "同时响起引信滋滋声");
  env.host.player.position.set(134, 0, 675);
  for (let i = 0; i < 115; i++) rt.Update(0.1, frame, { plan });
  assert.ok(env.audioLog.some((a) => a.cue === "whistleShort"), "假机枪响起后敌前哨吹响急哨");
  assert.ok(env.shells.filter((s) => s.opts.side === "ija" && s.opts.kind === "Shell50").length >= 3, "敌伴随掷弹筒打出 3 发 50mm 急袭弹");
  assert.equal(rt.State().fooledMortars, 1, "玩家提前换院躲开炮击记 1 次戏耍成功");
  assert.equal(rt.State().evacProgress, 57, "戏耍掷弹筒贡献 +22%（累计 57%）");

  // C) 炸穿西院隔墙 S2_MCW_5_SplitWall_Mid 获穿院捷径加分
  env.destructionCore.ApplyField(FieldFromBlast([102.6, 0.9, 672.8], 4.2, 118, "launcher", "Shell50"));
  rt.Update(0.1, frame, { plan });
  assert.equal(rt.State().scoredWallBreaches, 1);
  assert.equal(rt.State().evacProgress, 67, "破墙开捷径贡献 +10%（累计 67%）");

  // D) 把缴获八九式交刘文财（F），校验近距防误伤拒绝，再按 T 瞄准东火障 [152, 683.5] 远程引燃！
  assert.equal(rt.EquipAllyMortar(), true);
  assert.equal(rt.State().allyMortarEquipped, true);
  assert.equal(rt.State().allyMortarShells, 5);
  assert.ok(rt.ActiveSpeech()?.text.includes("莫抵大腿上"), "刘文财说出历史口诀台词");
  assert.ok(rt.ActionPrompts()?.some((p) => p.keys === "T"), "交接后暴露 T 键校射提示");
  // 太近 (<12m) 应拒绝
  assert.equal(rt.CallAllyMortar([134, 678]), false, "落点距离小于 12m 时拒绝发射防炸伤自己");
  assert.equal(rt.State().allyMortarShells, 5, "拒绝发射不消耗炮弹");
  // 瞄准东火障远程引燃
  assert.equal(rt.CallAllyMortar([152.0, 683.5]), true, "瞄准 18m 外东火障成功呼叫刘文财炮击");
  assert.equal(rt.State().allyMortarShells, 4);
  for (let i = 0; i < 45; i++) rt.Update(0.1, frame, { plan });
  assert.ok(rt.State().litBarricades.includes("RearguardFire_East"), "刘文财 50mm 榴弹落地远程引燃东火障");
  assert.ok(rt.State().evacProgress >= 86, `双火障 + 诱炮 + 破墙累计牵制 >=86%（实测 ${rt.State().evacProgress}%）`);

  // E) 补一发刘文财校射压制步兵，达 100% 触发撤退哨 + 双红信号弹 → 2.8s 后输出 rearguardHeld 推进至 10d
  assert.equal(rt.CallAllyMortar([162.0, 682.0]), true);
  let emittedFacts = [];
  for (let i = 0; i < 80; i++) {
    const res = rt.Update(0.1, frame, { plan });
    if (res.facts.length) emittedFacts.push(...res.facts);
  }
  assert.equal(rt.State().retreatTriggered, true, "满额牵制且战车受阻触发日军吹哨撤退");
  assert.ok(env.audioLog.some((a) => a.cue === "whistle"), "吹响日军长撤退哨");
  assert.ok(env.audioLog.filter((a) => a.cue === "flareLaunch").length === 2, "发射两颗红信号弹召唤空袭");
  assert.equal(rt.State().completed, true);
  assert.ok(emittedFacts.includes("rearguardHeld"), "信号弹收尾后输出 rearguardHeld 推进节拍");

  // 将事实送入 EncounterPlayPlan 验证直切 10d 空袭！
  plan.Step(0.1, [121, 722.5], new Set(), { facts: emittedFacts });
  assert.equal(plan.beat.id, "10d", "10c 焦土断后完成后无缝转入 10d 日机空袭回马枪");

  // F) Reset 彻底清理全部 VFX 与交互点
  rt.Reset();
  assert.equal(env.registered.size, 0, "Reset 清空全部断后交互点");
  assert.ok(env.removedFx.length >= 4, "Reset 回收全部火障与信号弹烟源句柄");
  assert.equal(rt.State().active, false);
  rt.Dispose();
}

// 4. 玩家在东院直接开枪 3 发同样触发听声急袭掷弹筒（无铁桶）
{
  const env = CreateFakeHost();
  const plan = new EncounterPlayPlan(merged.defaultDocument, merged.BeatById("10c").start, merged);
  const rt = new EncounterRearguardRuntime(env.host, merged, { groundAt: () => 0 });
  const frame = plan.Frame();
  rt.Update(0.05, frame, { plan });
  env.host.player.position.set(134, 0, 672);
  env.host.player.EyePosition.set(134, 1.6, 672);
  env.host.player.viewDir.set(0, 0, -1);
  env.host.state.playerShots += 3;
  rt.Update(0.05, frame, { plan });
  for (let i = 0; i < 60; i++) rt.Update(0.1, frame, { plan });
  assert.ok(env.shells.some((s) => s.opts.side === "ija" && s.opts.kind === "Shell50"), "在东院连开 3 枪直接招来伴随掷弹筒听声拆墙急袭");
  rt.Dispose();
}

console.log("[EncounterRearguardTest] PASS: 09c wall-breach gate, zero-AFK 10c rearguard, fire barricades (shot/mortar/interact), delayed firecracker decoy, reactive knee-mortar, Liu Type 89 call-in, red flares -> 10d transition & clean Reset");
