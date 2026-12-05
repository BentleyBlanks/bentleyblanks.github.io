// 八九式重掷弹筒攻防测试场与 Step 1 共用曲射规则单测（纯 Node，毫秒级）：
//   1. 敌军协同曲射（Step 1）：三发校射收敛、玩家换坑 >7m 重置校射、正面观察手全灭散布放大×2.15、
//      距离 <34m 安全否决并触发收筒换步枪、己方/受保护目标安全否决、主射手阵亡后优先派绑定护卫接手捡筒；
//   2. 玩家缴获盲射（模式二）：45° 物理抛物线距离精度与地形高差修正、滚花旋钮量化与刻线挡位、
//      观察手口语校射（偏短/偏远/偏左/偏右/擦边惊散/直击命中）；
//   3. 场景文档 `TestType89Mortar` 与纯 JSON 数据通过 ValidateScene 校验。

import assert from "node:assert/strict";
import { MORTAR_TACTICS } from "./Data_Tuning_AiTactics.mjs";
import {
  TYPE89_MORTAR_RANGE_PHASE, TYPE89_FIRING_BAYS, TYPE89_LANDMARKS,
  TYPE89_PLAYER_SPEC, TYPE89_PLAYER_BEATS, TYPE89_ENEMY_SCENARIOS,
} from "./Data_Type89MortarRange.mjs";
import {
  ShouldMortarStow, CheckMortarSafety, EvaluateEnemyMortarShot, PickMortarRecoveryGuard,
  QuantizeKnobRange, SolveType89Trajectory, EvaluateSpotterCorrection,
  ComputeThumbJumpSpan, EstimateRangeFromThumbSpan, EvaluateThumbEstimateAccuracy,
} from "./Script_Type89MortarRules.mjs";
import { ValidateScene } from "./Script_SceneDoc.mjs";
import { ReadSceneSync } from "./Script_SceneNode.mjs";

let checks = 0;
const Check = (ok, msg) => { assert.ok(ok, msg); checks += 1; };

// 1. 场景 JSON 校验与纯 JSON 序列化检查
{
  const { doc } = ReadSceneSync("TestType89Mortar");
  const v = ValidateScene(doc);
  Check(v.ok, `TestType89Mortar 场景通过校验：${v.errors.join("；")}`);
  Check(TYPE89_FIRING_BAYS.length === 3, "南侧存在三处可轮换墙垛阵位");
  Check(TYPE89_LANDMARKS.length >= 4, "中段与北侧具备充足肉眼估距地标");
  Check(JSON.parse(JSON.stringify(TYPE89_MORTAR_RANGE_PHASE)).id === "Type89MortarRange", "阶段表可纯 JSON 序列化");
  Check(TYPE89_PLAYER_BEATS.beat2GullySquad.waypoints.length >= 3, "第 2 拍地隙小队具备多段跃进路点");
  Check(TYPE89_ENEMY_SCENARIOS.intro.members.length >= 2 && TYPE89_ENEMY_SCENARIOS.combined.members.length >= 4, "模式一具备初见与协同两套预设");
}

// 2. 敌军三发校射收敛、换坑重置与观测衰减（Step 1）
{
  const gunner = {
    id: 10, alive: true, weaponId: "Type89Launcher",
    position: { x: 4594, y: 0, z: 4602 },
    mortarAmmo: 6, mortarBracketCount: 0,
    mortarLastTargetX: NaN, mortarLastTargetZ: NaN,
    mortarCooldownUntil: 0,
  };
  const intel = { x: 4600, z: 4689, stationaryS: 3.0, hasSpotters: true, time: 10 };
  const s1 = EvaluateEnemyMortarShot(gunner, intel, { rnd: () => 0.4 });
  Check(s1.fire && s1.nextBracketCount === 1, "第 1 发开火并推进到第 2 档校射");
  Check(s1.spreadRadiusM === MORTAR_TACTICS.bracketRadiiM[0], "第 1 发采用外圈警示散布");

  gunner.mortarBracketCount = s1.nextBracketCount;
  gunner.mortarLastTargetX = intel.x;
  gunner.mortarLastTargetZ = intel.z;
  const s2 = EvaluateEnemyMortarShot(gunner, { ...intel, time: 20 }, { rnd: () => 0.4 });
  Check(s2.fire && s2.spreadRadiusM < s1.spreadRadiusM && s2.nextBracketCount === 2, "第 2 发散布显著收敛");

  gunner.mortarBracketCount = s2.nextBracketCount;
  const s3 = EvaluateEnemyMortarShot(gunner, { ...intel, time: 30 }, { rnd: () => 0.4 });
  Check(s3.fire && s3.spreadRadiusM < s2.spreadRadiusM, "第 3 发收敛到直砸精度");

  // 玩家横移换墙垛（+16 m > 7 m relocateResetM）→ 校射重置回第 1 档
  gunner.mortarBracketCount = 2;
  const relocated = EvaluateEnemyMortarShot(gunner, { ...intel, x: 4616, time: 40 }, { rnd: () => 0.4 });
  Check(relocated.fire && relocated.bracketReset && relocated.spreadRadiusM === MORTAR_TACTICS.bracketRadiiM[0], "玩家换坑超 7 m 重置三发校射");

  // 正面机枪/观察兵全灭（hasSpotters = false）→ 散布放大、间隔拉长
  gunner.mortarBracketCount = 2;
  const blind = EvaluateEnemyMortarShot(gunner, { ...intel, hasSpotters: false, time: 50 }, { rnd: () => 0.4 });
  Check(blind.fire && blind.blindPenalty, "失去观察手触发失明标记");
  Check(blind.spreadRadiusM > MORTAR_TACTICS.bracketRadiiM[0] * 2.0, "失明后散布放大超过 2 倍");
  Check(blind.nextCooldownS > MORTAR_TACTICS.fireIntervalS * 1.4, "失明后发射间隔拉长");
}

// 3. 安全否决、近距收筒与护卫捡筒替补（Step 1）
{
  const gunner = { id: 10, alive: true, weaponId: "Type89Launcher", position: { x: 4600, y: 0, z: 4620 }, mortarAmmo: 4 };
  const closeCheck = ShouldMortarStow(gunner, { x: 4600, z: 4645 });
  Check(closeCheck.stow && closeCheck.reason === "tooClose", "玩家贴近至 25 m (<34 m) 触发收筒换步枪");

  const emptyCheck = ShouldMortarStow({ ...gunner, mortarAmmo: 0 }, { x: 4600, z: 4690 });
  Check(emptyCheck.stow && emptyCheck.reason === "ammo", "弹药打空触发收筒换步枪");

  const friendlyVeto = CheckMortarSafety(gunner.position, { x: 4600, z: 4690 }, {
    allies: [{ alive: true, position: { x: 4603, z: 4688 } }],
  });
  Check(!friendlyVeto.ok && friendlyVeto.reason === "friendlyClose", "落点靠近己方日军触发安全否决");

  const protectedVeto = CheckMortarSafety(gunner.position, { x: 4600, z: 4690 }, {
    protectedPoints: [{ x: 4601, z: 4692, radiusM: 10 }],
  });
  Check(!protectedVeto.ok && protectedVeto.reason === "protectedVeto", "落点靠近受保护目标（如冬瓜）触发安全否决");

  const guards = [
    { id: 21, alive: true, weaponId: "Type11", suppression: 0.1, position: { x: 4601, z: 4621 }, mortarGuardingId: null },
    { id: 22, alive: true, weaponId: "Type38", suppression: 0.85, position: { x: 4602, z: 4620 }, mortarGuardingId: 10 },
    { id: 23, alive: true, weaponId: "Type38", suppression: 0.2, position: { x: 4606, z: 4620 }, mortarGuardingId: 10 },
    { id: 24, alive: true, weaponId: "Type38", suppression: 0.1, position: { x: 4604, z: 4620 }, mortarGuardingId: null },
  ];
  const picked = PickMortarRecoveryGuard({ x: 4600, z: 4620 }, 10, guards);
  Check(picked?.id === 23, "跳过轻机枪手与重压制兵，优先挑未被压制的绑定护卫接筒");
}

// 4. 玩家缴获八九式 45° 物理抛物线、旋钮量化与队友口语校射（模式二）
{
  const qLo = QuantizeKnobRange(20);
  const qHi = QuantizeKnobRange(999);
  const qMid = QuantizeKnobRange(115);
  Check(qLo.rangeM === TYPE89_PLAYER_SPEC.rangeMinM && qHi.rangeM === TYPE89_PLAYER_SPEC.rangeMaxM, "旋钮射程夹紧在 50–190 m");
  Check(qMid.nearestNotchM === 115 && qMid.knobTurns > 0, "旋钮刻度与圈数正确映射");

  const origin = { x: 4600, y: 0, z: 4689 };
  const traj = SolveType89Trajectory(origin, 0, 120, { groundAt: () => 0 });
  Check(Math.abs(traj.actualDistM - 120) < 0.5, `平地 45° 标称 120 m 实际落距 ${traj.actualDistM.toFixed(2)} m`);
  Check(traj.land.z < origin.z - 119 && Math.abs(traj.land.x - origin.x) < 0.1, "yaw=0 严格射向正北 -Z");
  Check(traj.flightS >= 3.0 && traj.flightS <= 5.2, "120 m 抛物线飞行时间符合高抛物理");

  const target = { x: 4600, z: 4589 }; // 正北 100 m
  const cShort = EvaluateSpotterCorrection(origin, { x: 4600, z: 4615 }, target);
  Check(cShort.textKey === "mortar.spotter.missShort" && cShort.rangeErrM < -20, "落点偏短触发往远里拧校射");
  const cLong = EvaluateSpotterCorrection(origin, { x: 4600, z: 4555 }, target);
  Check(cLong.textKey === "mortar.spotter.missLong" && cLong.rangeErrM > 20, "落点飞过头触发往近里收校射");
  const cLeft = EvaluateSpotterCorrection(origin, { x: 4578, z: 4589 }, target);
  Check(cLeft.textKey === "mortar.spotter.missLeft" && cLeft.lateralErrM < -15, "落点偏西触发往东挪校射");
  const cRight = EvaluateSpotterCorrection(origin, { x: 4622, z: 4589 }, target);
  Check(cRight.textKey === "mortar.spotter.missRight" && cRight.lateralErrM > 15, "落点偏东触发往西挪校射");
  const cHit = EvaluateSpotterCorrection(origin, { x: 4601, z: 4590 }, target, { killsOnShot: 2, targetMovedAfter: true });
  Check(cHit.tier === "direct" && cHit.textKey === "mortar.spotter.hitScatter", "炸中并惊散小队触发追打提前量喊话");
  const cSilence = EvaluateSpotterCorrection(origin, { x: 4601, z: 4590 }, target, { killsOnShot: 1, lmgSilenced: true });
  Check(cSilence.tier === "direct" && cSilence.textKey === "mortar.spotter.hitSilence", "打哑机枪触发哑火战果喊话");
  const cFlush = EvaluateSpotterCorrection(origin, { x: 4600, z: 4598 }, target, { flushedCount: 2 });
  Check(cFlush.tier === "near" && cFlush.textKey === "mortar.spotter.nearFlush", "擦边惊散敌军触发蹿出掩体喊话");
}

// 5. 跳眼法（拇指 1:10 测距）光学视差与估距换算规则
{
  const s110 = ComputeThumbJumpSpan(110);
  Check(Math.abs(s110.ratio - 10) < 1e-6 && Math.abs(s110.jumpWidthM - 11) < 1e-6, "110 m 处 1:10 跳眼横跳宽度严格等于 11 m");
  Check(Math.abs(s110.jumpAngleRad - Math.atan(0.1)) < 1e-6, "跳眼视差角严格等于 atan(0.1)");

  const est = EstimateRangeFromThumbSpan(11.5);
  Check(est.jumpSpanM === 11.5 && est.rangeM === 115, "目测跳宽 11.5 m 按 ×10 换算为 115 m 旋轮刻度");
  const estLo = EstimateRangeFromThumbSpan(1);
  const estHi = EstimateRangeFromThumbSpan(40);
  Check(estLo.rangeM === TYPE89_PLAYER_SPEC.rangeMinM && estHi.rangeM === TYPE89_PLAYER_SPEC.rangeMaxM, "跳眼法换算射程夹紧在 50–190 m 合法射程内");

  const accSharp = EvaluateThumbEstimateAccuracy(110, 113);
  const accOff = EvaluateThumbEstimateAccuracy(70, 113);
  Check(accSharp.grade === "sharp" && accOff.grade === "off", "跳眼法练习复盘精度分档正确");
  Check(TYPE89_MORTAR_RANGE_PHASE.groundImpactDust === true, "测试场已启用真实地形贴地炮击扬尘");
}

console.log(`[mortar] 八九式掷弹筒攻防规则与场景校验通过：${checks} 条断言`);
