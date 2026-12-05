// 八九式重掷弹筒双侧纯规则模块（零 three 依赖，可供纯 Node 毫秒级单测、测试场与正式关卡共用）。
//
// 包含两套对称的纯规则：
//   1. 敌打我（Step 1 共用基建）：三发校射收敛、玩家换坑重置、观测链路衰减（打掉机枪/观察手变歪）、
//      近距/友军/受保护目标安全否决与收筒换步枪、主射手阵亡后护卫步枪兵接手捡筒；
//   2. 我打敌（缴获盲射玩法）：45° 仰角物理抛物线与滚花旋钮射程解算、落点相对敌军小队/火力点的
//      距离与左右偏差分类、队友高处观察手口语校射指令生成。

import { MORTAR_TACTICS } from "./Data_Tuning_AiTactics.mjs";
import { TYPE89_PLAYER_SPEC, TYPE89_THUMB_JUMP_SPEC } from "./Data_Type89MortarRange.mjs";

const GRAVITY = 9.81;
const DEG2RAD = Math.PI / 180;

function Clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

// ===========================================================================
// 一、敌军八九式掷弹筒 AI 协同规则（Step 1 共用基建）
// ===========================================================================

/**
 * 判断掷弹筒手是否必须收筒改用备用步枪（贴脸近战或弹药打空）。
 * @returns {{ stow: boolean, reason: "ammo"|"tooClose"|null, distM: number }}
 */
export function ShouldMortarStow(gunner, targetPos, tuning = MORTAR_TACTICS) {
  if (!gunner || !gunner.alive) return { stow: false, reason: null, distM: Infinity };
  const ammo = Number.isFinite(gunner.mortarAmmo) ? gunner.mortarAmmo : 0;
  if (ammo <= 0) return { stow: true, reason: "ammo", distM: Infinity };
  if (!targetPos) return { stow: false, reason: null, distM: Infinity };
  const distM = Math.hypot(targetPos.x - gunner.position.x, targetPos.z - gunner.position.z);
  if (distM < tuning.rangeMinM) return { stow: true, reason: "tooClose", distM };
  return { stow: false, reason: null, distM };
}

/**
 * 检查目标点是否触发安全否决（离自己太近/超射程、离己方同阵营太近、离受保护目标如冬瓜太近）。
 * @returns {{ ok: boolean, reason: string|null, distM: number }}
 */
export function CheckMortarSafety(gunnerPos, aimPos, {
  allies = [],
  protectedPoints = [],
  tuning = MORTAR_TACTICS,
} = {}) {
  const distM = Math.hypot(aimPos.x - gunnerPos.x, aimPos.z - gunnerPos.z);
  if (distM < tuning.rangeMinM) return { ok: false, reason: "rangeMin", distM };
  if (distM > tuning.rangeMaxM) return { ok: false, reason: "rangeMax", distM };
  const allySafeSq = tuning.friendlySafetyM * tuning.friendlySafetyM;
  for (const ally of allies) {
    if (!ally || ally.alive === false) continue;
    const ax = ally.position ? ally.position.x : ally.x;
    const az = ally.position ? ally.position.z : ally.z;
    const dx = aimPos.x - ax, dz = aimPos.z - az;
    if (dx * dx + dz * dz < allySafeSq) return { ok: false, reason: "friendlyClose", distM };
  }
  for (const pt of protectedPoints) {
    if (!pt) continue;
    const r = Number.isFinite(pt.radiusM) ? pt.radiusM : tuning.friendlySafetyM;
    const dx = aimPos.x - pt.x, dz = aimPos.z - pt.z;
    if (dx * dx + dz * dz < r * r) return { ok: false, reason: "protectedVeto", distM };
  }
  return { ok: true, reason: null, distM };
}

/**
 * 评估敌军掷弹筒手这一拍的曲射决策（黑板 LKP + 三发校射 + 换坑重置 + 观测衰减）。
 *
 * @param {object} gunner 掷弹筒手（读 position / mortarAmmo / mortarBracketCount / mortarLastTargetX/Z / mortarCooldownUntil）
 * @param {object} intel  班组敌情 `{ x, z, y?, stationaryS, hasSpotters, time }`
 * @param {object} opts   `{ allies, protectedPoints, rnd, tuning }`
 * @returns {{
 *   fire: boolean, reason: string|null, stow: boolean,
 *   target: { x: number, z: number } | null,
 *   spreadRadiusM: number, nextBracketCount: number, nextCooldownS: number,
 *   flightS: number, bracketReset: boolean, blindPenalty: boolean
 * }}
 */
export function EvaluateEnemyMortarShot(gunner, intel, {
  allies = [],
  protectedPoints = [],
  rnd = () => 0.5,
  tuning = MORTAR_TACTICS,
} = {}) {
  if (!gunner || gunner.alive === false) {
    return { fire: false, reason: "dead", stow: false, target: null, spreadRadiusM: 0, nextBracketCount: 0, nextCooldownS: 0, flightS: 0, bracketReset: false, blindPenalty: false };
  }
  const now = Number.isFinite(intel?.time) ? intel.time : 0;
  const stowCheck = ShouldMortarStow(gunner, intel, tuning);
  if (stowCheck.stow) {
    return {
      fire: false, reason: stowCheck.reason, stow: true, target: null,
      spreadRadiusM: 0, nextBracketCount: 0, nextCooldownS: 0, flightS: 0, bracketReset: false, blindPenalty: false,
    };
  }
  if (!intel || !Number.isFinite(intel.x) || !Number.isFinite(intel.z)) {
    return { fire: false, reason: "noIntel", stow: false, target: null, spreadRadiusM: 0, nextBracketCount: gunner.mortarBracketCount || 0, nextCooldownS: 0, flightS: 0, bracketReset: false, blindPenalty: false };
  }
  if (Number.isFinite(gunner.mortarCooldownUntil) && now < gunner.mortarCooldownUntil) {
    return { fire: false, reason: "cooldown", stow: false, target: null, spreadRadiusM: 0, nextBracketCount: gunner.mortarBracketCount || 0, nextCooldownS: gunner.mortarCooldownUntil - now, flightS: 0, bracketReset: false, blindPenalty: false };
  }

  // 检测目标是否相对上一发校射点换坑（超过 relocateResetM 立即重置校射！）
  let bracket = Number.isFinite(gunner.mortarBracketCount) ? gunner.mortarBracketCount : 0;
  let bracketReset = false;
  if (Number.isFinite(gunner.mortarLastTargetX) && Number.isFinite(gunner.mortarLastTargetZ)) {
    const movedM = Math.hypot(intel.x - gunner.mortarLastTargetX, intel.z - gunner.mortarLastTargetZ);
    if (movedM >= tuning.relocateResetM) {
      bracket = 0;
      bracketReset = true;
    }
  }

  const safety = CheckMortarSafety(gunner.position, intel, { allies, protectedPoints, tuning });
  if (!safety.ok) {
    return {
      fire: false, reason: safety.reason, stow: safety.reason === "rangeMin", target: null,
      spreadRadiusM: 0, nextBracketCount: bracket, nextCooldownS: 1.5, flightS: 0, bracketReset, blindPenalty: false,
    };
  }

  const hasSpotters = intel.hasSpotters !== false;
  const blindPenalty = !hasSpotters;
  const radii = tuning.bracketRadiiM;
  const stationaryBonus = (intel.stationaryS || 0) >= tuning.stationaryTriggerS ? 1 : 0;
  // 没观察手时最高只收敛到第 1 档，绝不缩到精准点名；有观察手按 0 → 1 → 2 逐发缩圈
  const effectiveIdx = hasSpotters
    ? Clamp(bracket + (bracket === 0 && stationaryBonus ? 0 : 0), 0, radii.length - 1)
    : 0;
  const baseRadius = radii[effectiveIdx];
  const spreadRadiusM = baseRadius * (hasSpotters ? 1 : tuning.blindSpotterSpreadScale);

  // 确定性散布偏移（第 1 发保持在 55%~100% 环带，确保“警示但不冤死”）
  const angle = rnd() * Math.PI * 2;
  const frac = effectiveIdx === 0 ? (0.55 + rnd() * 0.45) : (0.25 + rnd() * 0.75);
  const r = spreadRadiusM * frac;
  const target = {
    x: intel.x + Math.cos(angle) * r,
    z: intel.z + Math.sin(angle) * r,
  };

  // 落地前再做一次散布点安全复核，防止偏进己方或受保护点
  const impactSafety = CheckMortarSafety(gunner.position, target, { allies, protectedPoints, tuning });
  if (!impactSafety.ok) {
    return {
      fire: false, reason: impactSafety.reason, stow: false, target: null,
      spreadRadiusM, nextBracketCount: bracket, nextCooldownS: 1.5, flightS: 0, bracketReset, blindPenalty,
    };
  }

  const nextBracketCount = hasSpotters ? Math.min(radii.length - 1, bracket + 1) : 0;
  const nextCooldownS = tuning.fireIntervalS * (hasSpotters ? 1 : tuning.blindSpotterIntervalScale);
  const distNorm = Clamp((safety.distM - tuning.rangeMinM) / Math.max(1, tuning.rangeMaxM - tuning.rangeMinM), 0, 1);
  const flightS = tuning.flightMinS + (tuning.flightMaxS - tuning.flightMinS) * distNorm;

  return {
    fire: true,
    reason: null,
    stow: false,
    target,
    spreadRadiusM,
    nextBracketCount,
    nextCooldownS,
    flightS,
    bracketReset,
    blindPenalty,
  };
}

/**
 * 主射手阵亡后，从活着的护卫步枪兵中挑选一名去接手捡筒的人。
 * 优先选绑定的护卫（`mortarGuardingId === fallenGunnerId`），且未被重压制、在赶赴半径内。
 */
export function PickMortarRecoveryGuard(fallenPos, fallenId, candidates, tuning = MORTAR_TACTICS) {
  if (!fallenPos || !Array.isArray(candidates) || !candidates.length) return null;
  let best = null;
  let bestScore = Infinity;
  for (const s of candidates) {
    if (!s || s.alive === false) continue;
    if (s.weaponId === "Type89Launcher" || s.weaponId === "Type11" || s.weaponId === "Type92Hmg") continue;
    const supp = Number.isFinite(s.suppression) ? s.suppression : 0;
    if (supp > tuning.recoverSuppressionMax) continue;
    const dist = Math.hypot(s.position.x - fallenPos.x, s.position.z - fallenPos.z);
    if (dist > tuning.recoverRadiusM) continue;
    const isBound = fallenId != null && s.mortarGuardingId === fallenId;
    const score = dist - (isBound ? 8 : 0);
    if (score < bestScore) { bestScore = score; best = s; }
  }
  return best;
}

// ===========================================================================
// 二、玩家缴获八九式掷弹筒物理抛物线与队友校射规则（模式二）
// ===========================================================================

/**
 * 把滚花旋钮射程夹紧到合法窗口，并给出对应刻度档号与旋钮转动圈数（驱动模型动画/读数）。
 */
export function QuantizeKnobRange(rangeM, spec = TYPE89_PLAYER_SPEC) {
  const clamped = Clamp(Number.isFinite(rangeM) ? rangeM : spec.rangeDefaultM, spec.rangeMinM, spec.rangeMaxM);
  const frac = (clamped - spec.rangeMinM) / Math.max(1, spec.rangeMaxM - spec.rangeMinM);
  const notches = spec.knobNotchesM;
  let nearestIdx = 0;
  let bestDiff = Infinity;
  for (let i = 0; i < notches.length; i += 1) {
    const d = Math.abs(notches[i] - clamped);
    if (d < bestDiff) { bestDiff = d; nearestIdx = i; }
  }
  return {
    rangeM: Math.round(clamped),
    frac,
    knobTurns: frac * 4.5, // 旋钮从最短到最远旋转约 4.5 圈
    nearestNotchIdx: nearestIdx,
    nearestNotchM: notches[nearestIdx],
  };
}

/**
 * 按八九式真实 45° 抵地抛射物理，计算初速、飞行时长与预计落点（含地形高差迭代修正）。
 * 朝向沿用全仓：yaw = 0 朝 -Z，水平前向 (-sin(yaw), -cos(yaw))。
 */
export function SolveType89Trajectory(origin, yawRad, rangeM, {
  elevationDeg = TYPE89_PLAYER_SPEC.elevationDeg,
  gravity = GRAVITY,
  groundAt = null,
} = {}) {
  const elev = elevationDeg * DEG2RAD;
  const sin2 = Math.max(0.1, Math.sin(2 * elev));
  const clampedR = Clamp(rangeM, TYPE89_PLAYER_SPEC.rangeMinM, TYPE89_PLAYER_SPEC.rangeMaxM);
  // 平地基准初速 v0 = sqrt(R * g / sin(2θ))
  const v0 = Math.sqrt((clampedR * gravity) / sin2);
  const dirX = -Math.sin(yawRad);
  const dirZ = -Math.cos(yawRad);
  const vh = v0 * Math.cos(elev);
  const vy = v0 * Math.sin(elev);

  // 两步高差迭代求真实落点（处理地隙下陷 2.6 m 或土坡抬升）
  let t = (2 * vy) / gravity;
  let landX = origin.x + dirX * vh * t;
  let landZ = origin.z + dirZ * vh * t;
  let landY = typeof groundAt === "function" ? groundAt(landX, landZ) : origin.y;
  for (let iter = 0; iter < 3; iter += 1) {
    const dy = (origin.y ?? 0) - landY;
    const disc = vy * vy + 2 * gravity * dy;
    t = disc > 0 ? (vy + Math.sqrt(disc)) / gravity : (2 * vy) / gravity;
    landX = origin.x + dirX * vh * t;
    landZ = origin.z + dirZ * vh * t;
    landY = typeof groundAt === "function" ? groundAt(landX, landZ) : (origin.y ?? 0);
  }
  const actualDistM = Math.hypot(landX - origin.x, landZ - origin.z);
  return {
    v0,
    flightS: Clamp(t, 1.8, 5.2),
    dirX,
    dirZ,
    land: { x: landX, y: landY, z: landZ },
    actualDistM,
    requestedRangeM: clampedR,
  };
}

/**
 * 计算落点相对活跃目标的距离/左右偏差，输出队友高处观察手（Spotter）应喊的川话校射条目。
 *
 * 坐标系约定：从玩家到目标的射线为前向 F，右侧向量 R = (-Fz, Fx)（右手系 Y-up）。
 * - `rangeErrM < 0`：打近了（短了）；`rangeErrM > 0`：打远了（飞过头了）
 * - `lateralErrM < 0`：偏左（偏西）；`lateralErrM > 0`：偏右（偏东）
 */
export function EvaluateSpotterCorrection(origin, impact, target, {
  directHitM = 6.0,
  nearHitM = 12.5,
  targetMovedAfter = false,
  killsOnShot = 0,
  flushedCount = 0,
  lmgSilenced = false,
} = {}) {
  if (!origin || !impact || !target) {
    return { tier: "blind", rangeErrM: 0, lateralErrM: 0, distToTargetM: Infinity, textKey: "mortar.spotter.noTarget", metersStep: 0 };
  }
  const toTx = target.x - origin.x;
  const toTz = target.z - origin.z;
  const targetDist = Math.hypot(toTx, toTz) || 1;
  const fx = toTx / targetDist;
  const fz = toTz / targetDist;
  // 右手系（Y-up）：面对目标时，右手边向量 = (-fz, fx)
  const rx = -fz;
  const rz = fx;

  const ex = impact.x - target.x;
  const ez = impact.z - target.z;
  const distToTargetM = Math.hypot(ex, ez);
  const rangeErrM = ex * fx + ez * fz;
  const lateralErrM = ex * rx + ez * rz;
  const absRange = Math.abs(rangeErrM);
  const absLat = Math.abs(lateralErrM);
  const metersStep = Math.max(5, Math.round(absRange / 5) * 5);

  if (killsOnShot > 0 || distToTargetM <= directHitM) {
    let textKey = "mortar.spotter.hitDirect";
    if (killsOnShot > 0 && lmgSilenced && !targetMovedAfter) textKey = "mortar.spotter.hitSilence";
    else if (killsOnShot === 0 && lmgSilenced && !targetMovedAfter) textKey = "mortar.spotter.nearSilence";
    else if (killsOnShot === 0 && flushedCount > 0 && !targetMovedAfter) textKey = "mortar.spotter.nearFlush";
    else if (targetMovedAfter) textKey = "mortar.spotter.hitScatter";
    return {
      tier: "direct",
      rangeErrM,
      lateralErrM,
      distToTargetM,
      metersStep: 0,
      textKey,
    };
  }
  if (distToTargetM <= nearHitM) {
    let textKey = rangeErrM < 0 ? "mortar.spotter.nearShort" : "mortar.spotter.nearLong";
    if (targetMovedAfter) textKey = "mortar.spotter.nearScatter";
    else if (lmgSilenced) textKey = "mortar.spotter.nearSilence";
    else if (flushedCount > 0) textKey = "mortar.spotter.nearFlush";
    return {
      tier: "near",
      rangeErrM,
      lateralErrM,
      distToTargetM,
      metersStep,
      textKey,
    };
  }
  if (absLat > absRange * 1.15 && absLat >= 8) {
    return {
      tier: "miss",
      rangeErrM,
      lateralErrM,
      distToTargetM,
      metersStep,
      textKey: lateralErrM < 0 ? "mortar.spotter.missLeft" : "mortar.spotter.missRight",
    };
  }
  return {
    tier: "miss",
    rangeErrM,
    lateralErrM,
    distToTargetM,
    metersStep,
    textKey: rangeErrM < 0 ? "mortar.spotter.missShort" : "mortar.spotter.missLong",
  };
}

// ===========================================================================
// 三、跳眼法（拇指 1:10 测距）纯几何与估距换算规则
// ===========================================================================

/**
 * 给定目标真实距离，返回严格按 1:10 相似三角形（瞳距 / 臂长）算出的背景横跳宽度与视差角。
 */
export function ComputeThumbJumpSpan(distanceM, spec = TYPE89_THUMB_JUMP_SPEC) {
  const d = Math.max(1, Number.isFinite(distanceM) ? distanceM : 100);
  const ratio = spec.armReachM / Math.max(1e-4, spec.pupilSpanM);
  return {
    jumpWidthM: d / ratio,
    jumpAngleRad: Math.atan(1 / ratio),
    ratio,
  };
}

/**
 * 把玩家目测的“拇指跳开宽度（米）”按 ×10 换算为射程并夹紧到八九式旋轮范围。
 */
export function EstimateRangeFromThumbSpan(estimatedJumpM, spec = TYPE89_THUMB_JUMP_SPEC, playerSpec = TYPE89_PLAYER_SPEC) {
  const raw = Number.isFinite(estimatedJumpM) ? estimatedJumpM : spec.spanDefaultM;
  const jumpSpanM = Math.round(Clamp(raw, spec.spanMinM, spec.spanMaxM) * 10) / 10;
  const knob = QuantizeKnobRange(jumpSpanM * spec.ratio, playerSpec);
  return {
    jumpSpanM,
    rangeM: knob.rangeM,
    knob,
  };
}

/**
 * 评估玩家本次跳眼法估距相对真实光学射距的误差（供测试场练习反馈，不干预弹道）。
 */
export function EvaluateThumbEstimateAccuracy(estimatedRangeM, actualDistanceM) {
  if (!Number.isFinite(estimatedRangeM) || !Number.isFinite(actualDistanceM) || actualDistanceM <= 1) {
    return { errorM: 0, absErrorM: 0, pctError: 0, grade: "unknown" };
  }
  const errorM = estimatedRangeM - actualDistanceM;
  const absErrorM = Math.abs(errorM);
  const pctError = absErrorM / actualDistanceM;
  const grade = absErrorM <= 8 || pctError <= 0.08 ? "sharp"
    : absErrorM <= 18 || pctError <= 0.17 ? "close" : "off";
  return {
    errorM: Math.round(errorM),
    absErrorM: Math.round(absErrorM),
    pctError,
    grade,
  };
}
