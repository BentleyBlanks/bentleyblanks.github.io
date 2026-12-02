// 第一关 EncounterPlay / 战役 3D 实时北方远距炮击与掷弹筒密集弹幕运行时控制器。
// 1. 远距校射炮击（schedule）：按节拍时间与玩家推进距离触发真实抛物线炮弹（Combat.FireShell）+ 地面落点提示圈
//    + HUD 边缘预警 + 友军 AI 避弹姿态；
// 2. 密集掷弹筒弹幕（barrages）：完全数据驱动（Data_LevelFlowArtillery.FLOW_MORTAR_BARRAGES），按近 / 中 / 远三层
//    在玩家前后及北沿高坡持续打出真实弹道 50mm 掷弹筒弹（feedbackOnly + launcherPop + 共享震屏/扬尘/耳压），
//    严守玩家/友军净距与禁落区；重试或切段时彻底清零。

import * as THREE from "three";
import { FLOW_ARTILLERY_CONFIG } from "./Scenes/FirstLevelEncounter/Data_LevelFlowArtillery.mjs";

const DEFAULT_BARRAGE_SEED = 19380317;

function NextSeeded(state) {
  let t = (state + 0x6D2B79F5) >>> 0;
  const nextState = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  const value = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  return { state: nextState, value };
}

function LerpRange(range, u, fallback = 1) {
  if (!Array.isArray(range) || range.length < 2) return Number.isFinite(range) ? range : fallback;
  return range[0] + (range[1] - range[0]) * u;
}

function InsideAnyBox(x, z, boxes) {
  if (!Array.isArray(boxes) || !boxes.length) return false;
  for (const box of boxes) {
    if (x >= box.minX && x <= box.maxX && z >= box.minZ && z <= box.maxZ) return true;
  }
  return false;
}

export class EncounterArtilleryRuntime {
  constructor(host, variant, { groundAt, barrageSeed = DEFAULT_BARRAGE_SEED } = {}) {
    this.host = host;
    this.variant = variant;
    this.groundAt = groundAt || null;
    this.barrageSeed = barrageSeed >>> 0;
    this.schedule = variant?.artillery || [];
    this.barrages = variant?.mortarBarrages || [];
    this.fired = new Set();
    this.active = [];
    this.beatClock = new Map();
    this.lastBeatId = null;
    this.barrageState = new Map();
    this.barrageSeq = 0;
    this.rngState = this.barrageSeed;
    this.barrageStats = { total: 0, byBand: { near: 0, mid: 0, far: 0 }, recent: [] };
  }

  SetVariant(variant) {
    this.variant = variant;
    this.schedule = variant?.artillery || [];
    this.barrages = variant?.mortarBarrages || [];
    this.Reset();
  }

  Reset() {
    this.fired.clear();
    this.active.length = 0;
    this.beatClock.clear();
    this.lastBeatId = null;
    this.barrageState.clear();
    this.barrageSeq = 0;
    this.rngState = this.barrageSeed;
    this.barrageStats = { total: 0, byBand: { near: 0, mid: 0, far: 0 }, recent: [] };
  }

  NextRand() {
    const out = NextSeeded(this.rngState);
    this.rngState = out.state;
    return out.value;
  }

  GroundY(x, z) {
    if (this.groundAt) return this.groundAt(x, z);
    return this.host?.battlefield?.GroundHeight?.(x, z) ?? 0;
  }

  Update(dt, frame, { playerPos = null, playerYaw = null, allies = null, stealthActive = false } = {}) {
    if (dt > 0) {
      const blastS = FLOW_ARTILLERY_CONFIG.blastVisualS ?? 1.6;
      for (let i = this.active.length - 1; i >= 0; i--) {
        this.active[i].elapsed += dt;
        if (this.active[i].elapsed > this.active[i].warnS + blastS) {
          this.active.splice(i, 1);
        }
      }
    }
    if (!frame?.beat || stealthActive || !(dt > 0) || (!this.schedule.length && !this.barrages.length)) return;
    const beatId = frame.beat.id;
    const prevElapsed = this.beatClock.get(beatId) || 0;
    const beatElapsed = prevElapsed + dt;
    this.beatClock.set(beatId, beatElapsed);
    this.lastBeatId = beatId;

    for (const strike of this.schedule) {
      if (strike.beat !== beatId || this.fired.has(strike.id)) continue;
      const trig = strike.playTrigger || {};
      const maxBehindZ = trig.maxBehindZ ?? 16;
      // 玩家若已大幅南撤甩开该落点，跳过陈旧炮弹，避免在身后几十米无意义炸响
      if (playerPos && (playerPos.z - strike.p[1]) > maxBehindZ) {
        this.fired.add(strike.id);
        continue;
      }
      const warnOffset = Math.max(0.5, strike.at - strike.warnS);
      const minBeatS = trig.minBeatS ?? Math.max(1, warnOffset * 0.65);
      const nearM = trig.nearM ?? (strike.role === "dodge" ? 24 : 45);
      const dist = playerPos
        ? Math.hypot(playerPos.x - strike.p[0], playerPos.z - strike.p[1])
        : Infinity;
      if (beatElapsed >= warnOffset || (beatElapsed >= minBeatS && dist <= nearM)) {
        this.Launch(strike);
      }
    }

    if (this.barrages.length && playerPos) {
      this.UpdateBarrages(dt, beatId, { playerPos, playerYaw, allies });
    }
  }

  UpdateBarrages(dt, beatId, { playerPos, playerYaw, allies }) {
    for (const barrage of this.barrages) {
      if (!Array.isArray(barrage.beats) || !barrage.beats.includes(beatId)) continue;
      let st = this.barrageState.get(barrage.id);
      if (!st) {
        st = {
          globalGap: 0,
          bands: new Map(),
        };
        for (const band of barrage.bands || []) {
          st.bands.set(band.id, LerpRange(band.initialDelayS, this.NextRand(), 0.6));
        }
        this.barrageState.set(barrage.id, st);
      }
      st.globalGap = Math.max(0, st.globalGap - dt);
      const density = Math.max(0.25, Number(barrage.beatDensity?.[beatId]) || 1);
      const maxInFlight = Math.max(1, Number(barrage.maxInFlight) || 5);
      let inFlight = 0;
      for (const item of this.active) {
        if (item.ambient && item.barrageId === barrage.id && item.elapsed < item.warnS) inFlight += 1;
      }

      for (const band of barrage.bands || []) {
        const nextCooldown = (st.bands.get(band.id) ?? 0) - dt * density;
        st.bands.set(band.id, nextCooldown);
        if (nextCooldown > 0) continue;
        if (st.globalGap > 0 || inFlight >= maxInFlight) continue;

        const target = this.PickBarrageTarget(barrage, band, { playerPos, playerYaw, allies });
        const interval = LerpRange(band.intervalS, this.NextRand(), 2.4);
        if (!target) {
          st.bands.set(band.id, Math.min(0.6, interval * 0.35));
          continue;
        }
        this.LaunchBarrageShell(barrage, band, beatId, target.x, target.z, target.distM);
        inFlight += 1;
        st.globalGap = Math.max(0.15, Number(barrage.minGlobalGapS) || 0.42);
        st.bands.set(band.id, interval);
      }
    }
  }

  PickBarrageTarget(barrage, band, { playerPos, playerYaw, allies }) {
    const px = playerPos.x, pz = playerPos.z;
    const py = Number.isFinite(playerPos.y) ? playerPos.y : this.GroundY(px, pz);
    const minPlayerM = Math.max(4, Number(barrage.minPlayerClearanceM) || 7.5);
    const minAllyM = Math.max(2, Number(barrage.minAllyClearanceM) || 5.0);
    const rimRiseM = Number.isFinite(barrage.rimMinHeightAbovePlayerM) ? barrage.rimMinHeightAbovePlayerM : 0.65;
    const preferRim = !!band.preferRim;
    const hasYaw = Number.isFinite(playerYaw);
    // 约定：yaw=0 朝 -Z（正北），前向 = (-sin(yaw), -cos(yaw))
    const fwdX = hasYaw ? -Math.sin(playerYaw) : -1;
    const fwdZ = hasYaw ? -Math.cos(playerYaw) : 0;
    const baseFwdAngle = Math.atan2(fwdX, -fwdZ);

    let best = null;
    for (let attempt = 0; attempt < 10; attempt++) {
      const dist = LerpRange(band.distM, this.NextRand(), 18);
      let angle;
      const rMode = this.NextRand();
      if (rMode < (band.northBias ?? 0.6)) {
        // 北翼与西北/东北沟沿：[-100°, +100°] 围绕正北 (-Z)
        angle = (this.NextRand() * 2 - 1) * (Math.PI * 0.56);
      } else if (rMode < (band.northBias ?? 0.6) + (band.forwardBias ?? 0.65) * (1 - (band.northBias ?? 0.6))) {
        // 玩家视向扇面：[-70°, +70°]
        angle = baseFwdAngle + (this.NextRand() * 2 - 1) * (Math.PI * 0.39);
      } else {
        angle = (this.NextRand() * 2 - 1) * Math.PI;
      }
      const tx = px + Math.sin(angle) * dist;
      const tz = pz - Math.cos(angle) * dist;
      if (InsideAnyBox(tx, tz, barrage.excludeBoxes)) continue;

      const dPlayer = Math.hypot(tx - px, tz - pz);
      if (dPlayer < minPlayerM) continue;

      let allyTooClose = false;
      if (Array.isArray(allies)) {
        for (const a of allies) {
          if (!a) continue;
          const ax = Array.isArray(a) ? a[0] : a.x;
          const az = Array.isArray(a) ? a[1] : a.z;
          if (Number.isFinite(ax) && Number.isFinite(az) && Math.hypot(tx - ax, tz - az) < minAllyM) {
            allyTooClose = true;
            break;
          }
        }
      }
      if (allyTooClose) continue;

      const gy = this.GroundY(tx, tz);
      if (!Number.isFinite(gy)) continue;
      const rise = gy - py;
      const score = preferRim ? rise : (1 - Math.abs(rise) * 0.05);
      if (!best || score > best.score) {
        best = { x: tx, z: tz, y: gy, distM: dPlayer, rise, score };
      }
      if (!preferRim || rise >= rimRiseM) {
        return best;
      }
    }
    return best;
  }

  LaunchBarrageShell(barrage, band, beatId, tx, tz, distM) {
    const ty = this.GroundY(tx, tz);
    const target = new THREE.Vector3(tx, ty, tz);
    const spread = Number(barrage.originLateralSpreadM) || 22;
    const fx = tx + (this.NextRand() * 2 - 1) * spread;
    const fz = tz - (Number(barrage.originNorthOffsetZ) || 76);
    const flight = LerpRange(barrage.flightS, this.NextRand(), 1.6);
    const baseHeight = Number(barrage.arcApexHeightM) || 28;
    const radius = Number(band.radiusM) || 5.5;

    let from = new THREE.Vector3(fx, ty + baseHeight, fz);
    const combat = this.host?.combat;
    if (combat?.PredictShellImpact) {
      for (const extraY of [0, 18, 42, 72]) {
        const candidate = new THREE.Vector3(fx, ty + baseHeight + extraY, fz);
        const predicted = combat.PredictShellImpact(candidate, target, { flight });
        if (!predicted || Math.hypot(predicted.x - tx, predicted.z - tz) <= 4.0) {
          from = candidate;
          break;
        }
      }
    }

    combat?.FireShell?.(from, target, {
      flight,
      kind: "Launcher50",
      radius,
      damage: 0,
      incoming: true,
      report: false,
      feedbackOnly: true,
      warn: false,
    });

    if (this.host?.audio) {
      const popX = tx + (fx - tx) * 0.35;
      const popZ = tz + (fz - tz) * 0.35;
      const popPos = new THREE.Vector3(popX, this.GroundY(popX, popZ) + 0.6, popZ);
      this.host.audio.Play("launcherPop", { position: popPos, volume: band.popVolume ?? 0.55 });
    }

    this.barrageSeq += 1;
    const id = `${barrage.id}_${band.id}_${this.barrageSeq}`;
    this.active.push({
      id,
      beat: beatId,
      role: "suppress",
      caliber: barrage.caliber || "50mm",
      label: band.label || barrage.label || "日军掷弹筒",
      dodgeHint: "",
      p: [tx, tz],
      from: [fx, fz],
      radius,
      warnS: flight,
      elapsed: 0,
      ambient: true,
      barrageId: barrage.id,
      band: band.id,
    });

    this.barrageStats.total += 1;
    this.barrageStats.byBand[band.id] = (this.barrageStats.byBand[band.id] || 0) + 1;
    this.barrageStats.recent.push({
      id,
      beat: beatId,
      band: band.id,
      p: [+tx.toFixed(2), +tz.toFixed(2)],
      distM: +distM.toFixed(1),
      radius,
    });
    if (this.barrageStats.recent.length > 12) this.barrageStats.recent.shift();
  }

  BarrageStats() {
    let inFlight = 0;
    for (const item of this.active) {
      if (item.ambient && item.elapsed < item.warnS) inFlight += 1;
    }
    return {
      total: this.barrageStats.total,
      byBand: { ...this.barrageStats.byBand },
      inFlight,
      recent: this.barrageStats.recent.slice(-6),
    };
  }

  Launch(strike) {
    this.fired.add(strike.id);
    const tx = strike.p[0], tz = strike.p[1];
    const ty = this.GroundY(tx, tz);
    const target = new THREE.Vector3(tx, ty, tz);
    const fx = strike.from?.[0] ?? (tx + (strike.fromDx ?? 0));
    const fz = strike.from?.[1] ?? (tz - (FLOW_ARTILLERY_CONFIG.originNorthOffsetZ ?? 165));
    const flight = strike.warnS;
    const baseHeight = FLOW_ARTILLERY_CONFIG.arcApexHeightM ?? 48;

    let from = new THREE.Vector3(fx, ty + baseHeight, fz);
    const combat = this.host?.combat;
    // 若北方高坡或建筑半途挡住抛物线，则逐档抬高来弹发射仰角，确保真实落点与落点提示圈一致
    if (combat?.PredictShellImpact) {
      for (const extraY of [0, 28, 60, 96]) {
        const candidate = new THREE.Vector3(fx, ty + baseHeight + extraY, fz);
        const predicted = combat.PredictShellImpact(candidate, target, { flight });
        if (!predicted || Math.hypot(predicted.x - tx, predicted.z - tz) <= 3.5) {
          from = candidate;
          break;
        }
      }
    }

    const is50mm = strike.caliber === "50mm";
    const kind = is50mm ? "Launcher50" : "Shell75";
    const dmgTable = FLOW_ARTILLERY_CONFIG.playDamage || {};
    const damage = strike.role === "dodge"
      ? (is50mm ? (dmgTable.dodge50mm ?? 44) : (dmgTable.dodge75mm ?? 52))
      : (dmgTable.suppress75mm ?? 34);

    combat?.FireShell?.(from, target, {
      flight,
      kind,
      radius: strike.radius,
      damage,
      incoming: true,
      report: !is50mm,
      occludedSuppression: true,
      warn: strike.role === "dodge",
      warnRadius: strike.radius * 1.45,
      npcDamageScale: FLOW_ARTILLERY_CONFIG.playNpcDamageScale ?? 0.15,
    });

    if (is50mm && this.host?.audio) {
      const popPos = new THREE.Vector3(
        tx + (fx - tx) * 0.35,
        this.GroundY(tx + (fx - tx) * 0.35, tz + (fz - tz) * 0.35) + 0.6,
        tz + (fz - tz) * 0.35,
      );
      this.host.audio.Play("launcherPop", { position: popPos, volume: 0.85 });
    }

    // 地面收缩落点提示圈（dodge 必显；suppress 也在中近距提供清晰视觉落点）
    this.host?.vfx?.IncomingMarker?.(target, flight, { radius: strike.radius });

    this.active.push({
      id: strike.id,
      beat: strike.beat,
      role: strike.role,
      caliber: strike.caliber || "75mm",
      label: strike.label,
      dodgeHint: strike.dodgeHint || "",
      p: [tx, tz],
      from: [fx, fz],
      radius: strike.radius,
      warnS: flight,
      elapsed: 0,
    });
  }

  /** 返回某位置在当前是否受到需躲避来袭炮弹的近距威胁（供友军 AI 主动伏低侧避）。 */
  EvasionFor(position) {
    if (!position || !this.active.length) return null;
    const pad = FLOW_ARTILLERY_CONFIG.evadeMaxDistancePadM ?? 4.5;
    for (const item of this.active) {
      if (item.role !== "dodge" || item.elapsed >= item.warnS) continue;
      const dx = position.x - item.p[0];
      const dz = position.z - item.p[1];
      const dist = Math.hypot(dx, dz);
      if (dist > item.radius + pad) continue;
      const len = Math.max(0.01, dist);
      return {
        id: item.id,
        away: [dx / len, dz / len],
        distance: dist,
        remainingS: Math.max(0, item.warnS - item.elapsed),
      };
    }
    return null;
  }

  State() {
    const blastS = FLOW_ARTILLERY_CONFIG.blastVisualS ?? 1.6;
    return this.active.map((item) => {
      const warning = item.elapsed < item.warnS;
      return {
        id: item.id,
        beat: item.beat,
        role: item.role,
        caliber: item.caliber,
        label: item.label,
        dodgeHint: item.dodgeHint,
        p: item.p,
        from: item.from,
        radius: item.radius,
        warnS: item.warnS,
        elapsed: item.elapsed,
        remainingS: warning ? Math.max(0, item.warnS - item.elapsed) : 0,
        progress: warning
          ? Math.min(1, item.elapsed / Math.max(0.001, item.warnS))
          : Math.min(1, (item.elapsed - item.warnS) / Math.max(0.1, blastS)),
        phase: warning ? "warn" : "blast",
        ...(item.ambient ? { ambient: true, band: item.band || null } : {}),
      };
    });
  }
}
