// 遭遇战主角单人单被拖拽状态机（纯规则，零 three 依赖，零节拍硬编码）。
//
// 驱动依据完全来自关卡编排数据：
//   - beat.winter === "drag"          ：需要主角按住 [F] 双手揪住单被两角把冬瓜拖到掩体
//   - beat.winter === "ground"        ：冬瓜留在刚拖到的位置，单被继续垫在身下，可随时交火
//   - gate.action === "bandageWinter" ：冬瓜已铺好单被等待勒伤口，随后无缝进入拖拽段
//
// 拖拽动力学采用带质量、静/动摩擦与弹性系绳（mass-friction tow-tether）的模型：
//   - 揪起被角时有短暂俯身发力期（grabBraceS），重心下沉并收紧单被余量；
//   - 冬瓜与单被具有静摩擦阈值（staticBreakTension）与贴地动摩擦（kineticFrictionMps2）：
//     起步要先拉紧被角、突破静摩擦才开始滑动，拖行时随玩家重步发力节奏（heaveHz）一蹬一拉，
//     并按绳张力把阻力反馈回玩家移速与加速度；拐角卡住时能真实感受到背后拽不动；
//   - 两只抓角点严格限幅在单被实际头角附近，并配合布料质心锚定防止布料从冬瓜身下抽走；
//   - 松开 [F] 立刻松手举枪，冬瓜沉落原地不滑行。

export const ENCOUNTER_DRAG = Object.freeze({
  grabReachM: 2.6,
  dropDistanceM: 3.0,
  tetherLenM: 0.86,
  tautSpanM: 0.54,
  headHalfLenM: 0.95,
  cornerHalfWidthM: 0.58,
  handHalfSpanM: 0.42,
  maxGripLateralM: 0.30,
  maxDragSpeedMps: 1.55,
  turnRateRadS: 1.18,
  // 站姿 3.05 × 0.30 ≈ 0.92 m/s 基速（受静/动摩擦、张力阻力与强脉冲发力调制，每步在 ~0.42–1.02 m/s 明显起伏）；
  // 蹲姿 1.62 × 0.50 ≈ 0.81 m/s 基速（03a 过场交还蹲姿，沉实有分量而不至于原地踏步）。
  playerSpeedScale: 0.30,
  crouchSpeedScale: 0.50,
  proneSpeedScale: 0.60,
  braceSpeedScale: 0.18,
  grabBraceS: 0.42,
  // 质量与地面摩擦：静摩擦突破阈值、拉动加速度、库仑动摩擦、坡度阻力与回拉阻力
  staticBreakTension: 0.34,
  staticBreakImpulseMps: 0.24,
  staticSpeedEpsMps: 0.08,
  pullAccelMps2: 6.4,
  kineticFrictionMps2: 2.55,
  velDampPerS: 2.65,
  tensionSlowMax: 0.32,
  slopeSlowMax: 0.22,
  tetherPullBackMps2: 9.2,
  // 玩家负重操控惯性（仅拖拽期间生效，松手立即恢复）
  playerAccelScale: 0.18,
  playerLookScale: 0.62,
  staminaDrainPerS: 0.068,
  staminaFloor: 0.16,
  // 吃力迈步发力周期：0.62 Hz 完整左右周期（约每 0.81 秒一记狠蹬发力 + 换气停顿）
  heaveHz: 0.62,
  heaveSurgeAmp: 0.44,
  heaveDongguaAmp: 0.36,
  heaveDongguaLagRad: 0.58,
  // 第一人称镜头重量姿态（非破坏性叠加，不改 player.yaw / pitch）
  eyeDropStandM: 0.28,
  eyeDropCrouchM: 0.12,
  braceDipM: 0.11,
  rollAmpRad: 0.082,
  pitchBaseRad: -0.055,
  pitchHeaveRad: 0.042,
  bracePitchRad: -0.085,
  yawSwayAmpRad: 0.022,
  swayAmpM: 0.058,
  bobAmpM: 0.048,
  strainTremorRad: 0.0085,
  fovNarrowDeg: 4.5,
  feelBlendInRate: 6.8,
  feelBlendOutRate: 12.0,
  // 抓角（低位宽距 U 形兜托防勒脸）与仰躺冬瓜贴被抬高（高于 1.4 cm 双层布壳 + 贴地偏移）
  playerGripForwardM: 0.38,
  playerGripHeightM: 0.36,
  gripHeaveLiftM: 0.065,
  gripBraceDropM: 0.09,
  maxCornerPullM: 0.30,
  blanketBodyLiftM: 0.055,
  trailStepM: 0.30,
  breathIntervalS: 2.0,
  stallEmitS: 0.50,
  stallCooldownS: 1.15,
});

function Clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function Clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function WrapAngle(a) {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function ApproachAngle(current, target, maxStep) {
  const delta = WrapAngle(target - current);
  if (Math.abs(delta) <= maxStep) return target;
  return WrapAngle(current + Math.sign(delta) * maxStep);
}

/** 根据 game yaw（前方 = [-sin(yaw), -cos(yaw)]）返回前向与左侧单位向量。 */
export function BlanketBasis(yaw) {
  const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
  const lx = -Math.cos(yaw), lz = Math.sin(yaw);
  return { fx, fz, lx, lz };
}

export class EncounterWinterDrag {
  constructor(config = {}) {
    this.cfg = { ...ENCOUNTER_DRAG, ...config };
    this.Reset();
  }

  Reset() {
    this.initialized = false;
    this.blanketVisible = false;
    this.dragBeat = false;
    this.hasBeenSpread = false;
    this.dragging = false;
    this.keyHeld = false;
    this.position = [0, 0];
    this.yaw = 0;
    this.deltaYaw = 0;
    this.velocity = [0, 0];
    this.speedMps = 0;
    this.goal = null;
    this.startGoalDist = 0;
    this.distanceToPlayer = Infinity;
    this.distanceToGoal = Infinity;
    this.canGrab = false;
    this.lastBeatId = null;
    // 重量感 / 物理张力 / 节奏状态
    this.tension = 0;
    this.rawTension = 0;
    this.exertion = 0;
    this.grabElapsed = 0;
    this.braceBlend = 0;
    this.feelBlend = 0;
    this.heavePhase = 0;
    this.heaveStroke = 0;
    this.lastHeaveHalf = 0;
    this.stictionBroken = false;
    this.tetherDir = [0, 0]; // 单位向量：从玩家指向冬瓜（回拉方向）
    this.slopeGrade = 0;     // 沿拖行方向的地形坡度（上坡为正）
    this.stallTimerS = 0;
    this.stallCooldownS = 0;
    this.trailAccumM = 0;
    this.breathCooldownS = 0;
    this.clockS = 0;
    this.events = [];
  }

  SetKeyHeld(held) {
    this.keyHeld = !!held;
    if (!this.keyHeld && this.dragging) {
      this._EndDrag();
    }
  }

  Release() {
    this.keyHeld = false;
    if (this.dragging) this._EndDrag();
  }

  _EndDrag() {
    this.dragging = false;
    this.velocity = [0, 0];
    this.speedMps = 0;
    this.rawTension = 0;
    this.stictionBroken = false;
    this.events.push({ kind: "released", position: [this.position[0], this.position[1]] });
  }

  /** 取走这一帧攒下的拖拽反馈事件（音频 / 震屏 / 拖痕 / 扬尘）。取完即清。 */
  ConsumeEvents() {
    if (this.events.length === 0) return null;
    const out = this.events.slice();
    this.events.length = 0;
    return out;
  }

  /** 有机低频抖动（确定性三角叠加，无需外部噪声模块）。 */
  _StrainWave(freq) {
    const t = this.clockS * freq;
    return Math.sin(t * 7.3) * 0.55 + Math.sin(t * 13.7 + 1.1) * 0.30 + Math.cos(t * 21.1 + 2.4) * 0.15;
  }

  /**
   * 每帧更新。
   * @param {number} dt
   * @param {object} ctx
   *   beat          当前节拍对象（读 beat.id / beat.winter）
   *   gate          当前过关条件对象（读 gate.action）
   *   winterActor   当前帧里的冬瓜演员（可空）
   *   hasCarriers   场上是否已有抬担架的老乡（有担架后单被退场）
   *   playerPos     [x, z]
   *   playerVel     [vx, vz] | null（可选，用于同步发力迈步节奏）
   *   goal          [x, z] | null（当前拖拽目标掩体中心）
   *   canStand      (x, z) => boolean（壕沟/障碍可站校验，默认恒 true）
   */
  Step(dt, ctx = {}) {
    const stepDt = Math.max(0, Number.isFinite(dt) ? dt : 0);
    this.clockS += stepDt;

    const {
      beat = null,
      gate = null,
      winterActor = null,
      hasCarriers = false,
      playerPos = null,
      playerVel = null,
      goal = null,
      canStand = null,
      slopeGrade = 0,
    } = ctx;
    this.slopeGrade = Number.isFinite(slopeGrade) ? Clamp(slopeGrade, -0.45, 0.45) : 0;

    const winterMode = beat?.winter || null;
    const isDragBeat = winterMode === "drag";
    const isGroundBlanketBeat = winterMode === "ground";
    const isBandageBeat = gate?.action === "bandageWinter";
    const isStretcherOrCart = winterMode === "dragStretcher" || !!winterActor?.parentId || !!hasCarriers;

    const wantBlanket = !isStretcherOrCart && !!winterActor
      && (isDragBeat || isGroundBlanketBeat || isBandageBeat || this.hasBeenSpread);

    if (!wantBlanket) {
      if (this.dragging) this._EndDrag();
      this.blanketVisible = false;
      this.dragBeat = false;
      this.canGrab = false;
      this.velocity = [0, 0];
      this.speedMps = 0;
      this.tension = 0;
      this.rawTension = 0;
      this.exertion = 0;
      this.feelBlend = Math.max(0, this.feelBlend - stepDt * this.cfg.feelBlendOutRate);
      if (isStretcherOrCart) {
        this.initialized = false;
        this.hasBeenSpread = false;
      }
      this.lastBeatId = beat?.id || null;
      return this.State();
    }

    this.blanketVisible = true;
    this.dragBeat = isDragBeat;
    if (isDragBeat || isGroundBlanketBeat || isBandageBeat) this.hasBeenSpread = true;

    const beatChanged = beat?.id !== this.lastBeatId;
    this.lastBeatId = beat?.id || null;

    if (!this.initialized) {
      this.position = [winterActor.p[0], winterActor.p[1]];
      if (goal && Math.hypot(goal[0] - this.position[0], goal[1] - this.position[1]) > 0.2) {
        this.yaw = Math.atan2(-(goal[0] - this.position[0]), -(goal[1] - this.position[1]));
      } else if (Number.isFinite(winterActor.heading)) {
        this.yaw = -winterActor.heading;
      }
      this.initialized = true;
    }

    this.goal = goal ? [goal[0], goal[1]] : null;
    if (beatChanged && isDragBeat && this.goal) {
      this.startGoalDist = Math.max(1, Math.hypot(this.goal[0] - this.position[0], this.goal[1] - this.position[1]));
    }

    const { fx, fz } = BlanketBasis(this.yaw);
    const headX = this.position[0] + fx * this.cfg.headHalfLenM;
    const headZ = this.position[1] + fz * this.cfg.headHalfLenM;

    if (playerPos) {
      const dCenter = Math.hypot(playerPos[0] - this.position[0], playerPos[1] - this.position[1]);
      const dHead = Math.hypot(playerPos[0] - headX, playerPos[1] - headZ);
      this.distanceToPlayer = Math.min(dCenter, dHead);
    } else {
      this.distanceToPlayer = Infinity;
    }

    this.canGrab = isDragBeat && this.distanceToPlayer <= this.cfg.grabReachM;

    const wasDragging = this.dragging;
    if (!isDragBeat) {
      if (this.dragging) this._EndDrag();
    } else if (this.dragging) {
      if (!this.keyHeld || this.distanceToPlayer > this.cfg.dropDistanceM) {
        this._EndDrag();
      }
    } else if (this.keyHeld && this.canGrab && playerPos) {
      this.dragging = true;
      this.grabElapsed = 0;
      this.braceBlend = 0;
      this.stictionBroken = false;
      this.velocity = [0, 0];
      this.speedMps = 0;
      this.heavePhase = 0.12;
      this.lastHeaveHalf = 0;
      this.breathCooldownS = 1.6;
      this.events.push({ kind: "grabbed", position: [this.position[0], this.position[1]] });
    }

    // 相机与操控重量过渡（松手后快速回正，避免视角瞬跳）
    const blendTarget = this.dragging ? 1 : 0;
    const blendRate = this.dragging ? this.cfg.feelBlendInRate : this.cfg.feelBlendOutRate;
    this.feelBlend += (blendTarget - this.feelBlend) * (1 - Math.exp(-stepDt * blendRate));
    if (Math.abs(this.feelBlend - blendTarget) < 1e-4) this.feelBlend = blendTarget;

    const prevX = this.position[0], prevZ = this.position[1], prevYaw = this.yaw;

    if (this.dragging && playerPos && stepDt > 0) {
      this.grabElapsed += stepDt;
      const b = Clamp01(this.grabElapsed / Math.max(0.05, this.cfg.grabBraceS));
      this.braceBlend = b * b * (3 - 2 * b);

      const tx = playerPos[0] - this.position[0];
      const tz = playerPos[1] - this.position[1];
      const tDist = Math.hypot(tx, tz);
      const ux = tDist > 1e-5 ? tx / tDist : 0;
      const uz = tDist > 1e-5 ? tz / tDist : 0;
      this.tetherDir = [-ux, -uz];

      const stretch = Math.max(0, tDist - this.cfg.tetherLenM);
      const rawTension = Clamp01(stretch / Math.max(0.05, this.cfg.tautSpanM));
      this.rawTension = rawTension;
      const tRate = rawTension > this.tension ? 14 : 9;
      this.tension += (rawTension - this.tension) * (1 - Math.exp(-stepDt * tRate));

      // 发力迈步节奏：玩家拉动或张力绷紧时推进重步相位
      const pSpeed = Array.isArray(playerVel) ? Math.hypot(playerVel[0] || 0, playerVel[1] || 0) : 0;
      const effortSignal = Math.max(Clamp01(pSpeed / 1.05), Clamp01(this.speedMps / 1.05), rawTension * 0.65);
      const pulling = pSpeed > 0.12 || rawTension > 0.18 || this.speedMps > 0.12;
      const targetExertion = pulling ? Clamp01(0.35 + effortSignal * 0.65) : 0.12;
      this.exertion += (targetExertion - this.exertion) * (1 - Math.exp(-stepDt * 6));

      if (pulling) {
        const paceScale = 0.62 + 0.48 * Clamp01(Math.max(pSpeed, this.speedMps) / 1.05);
        const prevPhase = this.heavePhase;
        this.heavePhase += stepDt * this.cfg.heaveHz * paceScale;
        const curHalf = Math.floor(this.heavePhase * 2);
        if (curHalf > this.lastHeaveHalf) {
          this.lastHeaveHalf = curHalf;
          this.events.push({
            kind: "heaveStep",
            side: curHalf % 2 === 0 ? -1 : 1,
            tension: this.tension,
            slideSpeed: this.speedMps,
            position: [this.position[0], this.position[1]],
          });
        }
        // 避免长时间拖拽后相位浮点变大
        if (prevPhase > 100) {
          const drop = Math.floor(this.heavePhase);
          this.heavePhase -= drop;
          this.lastHeaveHalf -= drop * 2;
        }
      }
      const heaveRad = this.heavePhase * Math.PI * 2;
      // 非对称强脉冲波形：蹬地瞬间猛拽冲峰，随后阻力拖尾换气（不再像均匀滑步）
      this.heaveStroke = Math.pow(0.5 - 0.5 * Math.cos(heaveRad * 2), 2.0);

      // 粗喘计时（持续吃力拖动时触发，上坡/高张力更急促）
      const uphillEffort = Math.max(0, this.slopeGrade) * 1.4;
      this.breathCooldownS = Math.max(0, this.breathCooldownS - stepDt * (1 + uphillEffort));
      if (this.breathCooldownS <= 0 && rawTension >= 0.22 && effortSignal > 0.34) {
        this.breathCooldownS = this.cfg.breathIntervalS;
        this.events.push({ kind: "breath", tension: this.tension, uphill: this.slopeGrade > 0.06 });
      }
      this.stallCooldownS = Math.max(0, this.stallCooldownS - stepDt);

      // 静摩擦判定：静止时需拉紧被角突破 staticBreakTension 才会破静摩擦开始滑动
      let vx = this.velocity[0], vz = this.velocity[1];
      const curSpeed = Math.hypot(vx, vz);
      if (!this.stictionBroken) {
        if (rawTension >= this.cfg.staticBreakTension && tDist > this.cfg.tetherLenM + 1e-4) {
          this.stictionBroken = true;
          vx += ux * this.cfg.staticBreakImpulseMps;
          vz += uz * this.cfg.staticBreakImpulseMps;
          this.events.push({
            kind: "breakaway",
            tension: rawTension,
            position: [this.position[0], this.position[1]],
          });
        }
      } else if (rawTension < this.cfg.staticBreakTension * 0.55 && curSpeed < this.cfg.staticSpeedEpsMps) {
        this.stictionBroken = false;
        vx = 0;
        vz = 0;
      }

      if (this.stictionBroken && tDist > this.cfg.tetherLenM + 1e-4) {
        const wantedYaw = Math.atan2(-ux, -uz);
        const angErr = WrapAngle(wantedYaw - this.yaw);
        // 拖车式牵引：玩家若绕到冬瓜脚端（>110°）反拉，先减速原地顺转再拉走，防止把被子从脚端 180° 倒掀
        const reversePull = Math.abs(angErr) > 1.92;
        // 冬瓜受力相对玩家迈步发力有短暂相位滞后（质量拖滞感）
        const dongguaWave = 1 + Math.sin(heaveRad * 2 - this.cfg.heaveDongguaLagRad) * this.cfg.heaveDongguaAmp;
        const pullAccel = this.cfg.pullAccelMps2 * Math.pow(rawTension, 0.85) * dongguaWave * (reversePull ? 0.35 : 1);
        vx += ux * pullAccel * stepDt;
        vz += uz * pullAccel * stepDt;

        // 库仑贴地动摩擦（上坡时叠加重力分量）+ 阻尼
        const slopeFric = Math.max(0, this.slopeGrade) * 3.4;
        const spdBefore = Math.hypot(vx, vz);
        if (spdBefore > 1e-5) {
          const fricDrop = Math.min(spdBefore, (this.cfg.kineticFrictionMps2 + slopeFric) * stepDt);
          const scale = ((spdBefore - fricDrop) / spdBefore) * Math.exp(-this.cfg.velDampPerS * stepDt);
          vx *= scale;
          vz *= scale;
        }
        const spdNow = Math.hypot(vx, vz);
        if (spdNow > this.cfg.maxDragSpeedMps) {
          const cap = this.cfg.maxDragSpeedMps / spdNow;
          vx *= cap;
          vz *= cap;
        }

        // 不越过系绳松弛边界（防止冲进玩家脚下）
        const stepX = vx * stepDt, stepZ = vz * stepDt;
        const stepLen = Math.hypot(stepX, stepZ);
        const maxPull = Math.max(0, tDist - this.cfg.tetherLenM);
        const clampScale = stepLen > maxPull && stepLen > 1e-6 ? maxPull / stepLen : 1;
        const dx = stepX * clampScale, dz = stepZ * clampScale;
        const nx = this.position[0] + dx;
        const nz = this.position[1] + dz;
        const ok = (x, z) => (typeof canStand === "function" ? !!canStand(x, z) : true);
        if (ok(nx, nz)) {
          this.position[0] = nx;
          this.position[1] = nz;
        } else if (ok(nx, this.position[1])) {
          this.position[0] = nx;
          vz = 0;
        } else if (ok(this.position[0], nz)) {
          this.position[1] = nz;
          vx = 0;
        } else {
          // 窄弯或贴壁时沿左右 ±35° 切线滑过，避免冬瓜被壕沟拐角卡死
          let slid = false;
          const pullMag = Math.hypot(dx, dz);
          for (const angle of [0.61, -0.61]) {
            const c = Math.cos(angle), s = Math.sin(angle);
            const sx = this.position[0] + (ux * c - uz * s) * pullMag * 0.82;
            const sz = this.position[1] + (ux * s + uz * c) * pullMag * 0.82;
            if (ok(sx, sz)) { this.position[0] = sx; this.position[1] = sz; slid = true; break; }
          }
          if (!slid) { vx = 0; vz = 0; }
        }

        const moved = Math.hypot(this.position[0] - prevX, this.position[1] - prevZ);
        if (rawTension > 0.62 && moved < 0.002) {
          this.stallTimerS += stepDt;
          if (this.stallTimerS >= this.cfg.stallEmitS && this.stallCooldownS <= 0) {
            this.stallCooldownS = this.cfg.stallCooldownS;
            this.events.push({ kind: "stalled", tension: this.tension, position: [this.position[0], this.position[1]] });
          }
        } else {
          this.stallTimerS = Math.max(0, this.stallTimerS - stepDt * 2.5);
        }
        const turnScale = reversePull ? 0.85 : Math.min(1, 0.28 + moved / Math.max(1e-4, 1.4 * stepDt));
        this.yaw = ApproachAngle(this.yaw, wantedYaw, this.cfg.turnRateRadS * turnScale * stepDt);

        // 地面拖痕与贴地扬尘步进
        if (moved > 1e-4) {
          this.trailAccumM += moved;
          if (this.trailAccumM >= this.cfg.trailStepM) {
            this.trailAccumM %= this.cfg.trailStepM;
            this.events.push({
              kind: "trailStep",
              x: this.position[0],
              z: this.position[1],
              dirX: (this.position[0] - prevX) / moved,
              dirZ: (this.position[1] - prevZ) / moved,
              speed: moved / stepDt,
            });
          }
        }
      } else {
        // 尚未破静摩擦或绳已松弛：动摩擦快速刹停
        const spd = Math.hypot(vx, vz);
        if (spd > 1e-5) {
          const drop = Math.min(spd, this.cfg.kineticFrictionMps2 * 2.2 * stepDt);
          const scale = (spd - drop) / spd;
          vx *= scale;
          vz *= scale;
        } else {
          vx = 0;
          vz = 0;
        }
      }

      this.velocity = [vx, vz];
      this.speedMps = Math.hypot(this.position[0] - prevX, this.position[1] - prevZ) / stepDt;
    } else if (!this.dragging) {
      this.velocity = [0, 0];
      this.speedMps = 0;
      this.rawTension = 0;
      this.tension += (0 - this.tension) * (1 - Math.exp(-stepDt * 12));
      this.exertion += (0 - this.exertion) * (1 - Math.exp(-stepDt * 10));
      if (!wasDragging && this.tension < 1e-4) this.tension = 0;
    }

    this.deltaYaw = WrapAngle(this.yaw - prevYaw);

    this.distanceToGoal = this.goal
      ? Math.hypot(this.goal[0] - this.position[0], this.goal[1] - this.position[1])
      : Infinity;

    return this.State();
  }

  /** 当前帧写入 player.carrySpeedScale 的动态负重移速乘数（融合姿态、俯身发力、绳张力阻力与迈步脉冲）。 */
  PlayerSpeedScale(stance = "stand") {
    if (!this.dragging) return 1;
    const cfg = this.cfg;
    const base = stance === "crouch"
      ? cfg.crouchSpeedScale
      : stance === "prone"
        ? cfg.proneSpeedScale
        : cfg.playerSpeedScale;
    const braceMult = cfg.braceSpeedScale + (1 - cfg.braceSpeedScale) * this.braceBlend;
    const tensionMult = 1 - cfg.tensionSlowMax * Math.pow(this.tension, 1.25);
    const uphill = Clamp01(Math.max(0, this.slopeGrade) / 0.25);
    const slopeMult = 1 - (cfg.slopeSlowMax ?? 0.22) * uphill;
    const heaveWeight = Math.max(0.45, this.tension);
    const heaveMult = 1 + (this.heaveStroke - 0.42) * 2 * cfg.heaveSurgeAmp * heaveWeight;
    return Clamp(base * braceMult * tensionMult * slopeMult * heaveMult, 0.12, 0.85);
  }

  /** 传给 Script_Player 的通用重物拖拽触感包（含操控惯性、系绳回拉、镜头沉降与发力摇晃；松手平滑退零）。 */
  PlayerFeel({ stance = "stand" } = {}) {
    const w = this.feelBlend;
    if (!(w > 1e-4)) return null;
    const cfg = this.cfg;
    const bracePulse = this.dragging
      ? Math.sin(Clamp01(this.grabElapsed / Math.max(0.05, cfg.grabBraceS)) * Math.PI)
      : 0;
    const effort = Clamp01(0.25 + this.tension * 0.75) * Clamp01(this.exertion);
    const phaseRad = this.heavePhase * Math.PI * 2;
    const baseDrop = stance === "crouch"
      ? cfg.eyeDropCrouchM
      : stance === "prone"
        ? 0.02
        : cfg.eyeDropStandM;
    const eyeDropM = (baseDrop + bracePulse * cfg.braceDipM) * w;
    const tremor = this.dragging ? this.tension : 0;
    const rollRad = (
      Math.sin(phaseRad) * cfg.rollAmpRad * (0.25 + 0.75 * effort)
      + this._StrainWave(1.7) * cfg.strainTremorRad * tremor
    ) * w;
    const pitchRad = (
      cfg.pitchBaseRad * (0.5 + 0.5 * this.tension)
      + bracePulse * cfg.bracePitchRad
      - Math.cos(phaseRad * 2) * cfg.pitchHeaveRad * effort
      + this._StrainWave(2.9) * cfg.strainTremorRad * 0.7 * tremor
    ) * w;
    const yawRad = (
      Math.sin(phaseRad) * cfg.yawSwayAmpRad * effort
      + this._StrainWave(4.1) * cfg.strainTremorRad * 0.5 * tremor
    ) * w;
    const swayX = Math.sin(phaseRad) * cfg.swayAmpM * effort * w;
    const bobY = (-Math.cos(phaseRad * 2) * 0.5 - 0.5) * cfg.bobAmpM * effort * w;
    const fovDeltaDeg = cfg.fovNarrowDeg * (0.35 + 0.65 * this.tension) * w;

    // 系绳回拉阻力：仅当绷紧时沿指向冬瓜的方向抵抗玩家远离（破静摩擦前更沉）
    let pullBackX = 0, pullBackZ = 0;
    if (this.dragging && this.rawTension > 0.15) {
      const resist = cfg.tetherPullBackMps2 * (this.rawTension - 0.15) * (this.stictionBroken ? 0.55 : 1.15);
      pullBackX = this.tetherDir[0] * resist;
      pullBackZ = this.tetherDir[1] * resist;
    }

    const strain = Clamp01((0.30 + 0.55 * this.tension + 0.25 * this.heaveStroke + Math.max(0, this.slopeGrade) * 0.8) * effort) * w;
    return {
      weight: w,
      strain,
      accelScale: 1 - (1 - cfg.playerAccelScale) * w,
      lookScale: 1 - (1 - cfg.playerLookScale) * w,
      blockJump: this.dragging,
      pullBackX,
      pullBackZ,
      eyeDropM,
      rollRad,
      pitchRad,
      yawRad,
      swayX,
      bobY,
      fovDeltaDeg,
      staminaDrainPerS: this.dragging && this.exertion > 0.25 ? cfg.staminaDrainPerS * (0.4 + 0.6 * this.tension + Math.max(0, this.slopeGrade)) : 0,
      staminaFloor: cfg.staminaFloor,
    };
  }

  /** 单被抓角随俯身与发力迈步的竖直偏移（米）。 */
  GripHeightOffsetM() {
    if (!this.dragging) return 0;
    const bracePulse = Math.sin(Clamp01(this.grabElapsed / Math.max(0.05, this.cfg.grabBraceS)) * Math.PI);
    const heaveLift = (this.heaveStroke - 0.4) * this.cfg.gripHeaveLiftM * Clamp01(this.exertion);
    return -bracePulse * this.cfg.gripBraceDropM + heaveLift;
  }

  /** 单被头端左右角的世界 XZ（side > 0 为 headL，side < 0 为 headR）。 */
  CornerPosition(side) {
    const { fx, fz, lx, lz } = BlanketBasis(this.yaw);
    const s = side >= 0 ? 1 : -1;
    return [
      this.position[0] + fx * this.cfg.headHalfLenM + lx * (s * this.cfg.cornerHalfWidthM),
      this.position[1] + fz * this.cfg.headHalfLenM + lz * (s * this.cfg.cornerHalfWidthM),
    ];
  }

  /** 把手部抓点限制在单被对应头角的物理伸展半径内，防止拉扯把单被从冬瓜身下抽走。 */
  ClampGripXZ(gx, gz, side) {
    const [cx, cz] = this.CornerPosition(side);
    const dx = gx - cx, dz = gz - cz;
    const dist = Math.hypot(dx, dz);
    const lim = this.cfg.maxCornerPullM;
    if (dist <= lim || dist < 1e-6) return [gx, gz];
    const k = lim / dist;
    return [cx + dx * k, cz + dz * k];
  }

  /** 主角双手同时揪住单被头端两角的世界 XZ（在单被局部系限幅于头端前方扇区，保证 headL 恒在左、headR 恒在右，不交叉不倒掀）。 */
  GripSpec(playerPos) {
    if (!this.dragging || !playerPos) {
      return { headL: null, headR: null };
    }
    const { fx, fz, lx, lz } = BlanketBasis(this.yaw);
    const dx = this.position[0] - playerPos[0];
    const dz = this.position[1] - playerPos[1];
    const dist = Math.hypot(dx, dz) || 1;
    const step = Math.min(this.cfg.playerGripForwardM, dist * 0.45);
    const rawMidX = playerPos[0] + (dx / dist) * step;
    const rawMidZ = playerPos[1] + (dz / dist) * step;
    const relX = rawMidX - this.position[0];
    const relZ = rawMidZ - this.position[1];
    const rawFwd = relX * fx + relZ * fz;
    const rawLeft = relX * lx + relZ * lz;
    const minFwd = this.cfg.headHalfLenM - 0.18;
    const maxFwd = this.cfg.headHalfLenM + this.cfg.maxCornerPullM;
    const clampedFwd = Math.max(minFwd, Math.min(maxFwd, rawFwd));
    const maxLat = this.cfg.maxGripLateralM ?? 0.34;
    const clampedLeft = Math.max(-maxLat, Math.min(maxLat, rawLeft));
    const span = this.cfg.handHalfSpanM;
    const leftL = clampedLeft + span;
    const leftR = clampedLeft - span;
    return {
      headL: this.ClampGripXZ(
        this.position[0] + fx * clampedFwd + lx * leftL,
        this.position[1] + fz * clampedFwd + lz * leftL,
        1,
      ),
      headR: this.ClampGripXZ(
        this.position[0] + fx * clampedFwd + lx * leftR,
        this.position[1] + fz * clampedFwd + lz * leftR,
        -1,
      ),
    };
  }

  /** 单被头端世界坐标（供 3D 浮标投影与提示定位）。 */
  HeadPosition() {
    const { fx, fz } = BlanketBasis(this.yaw);
    return [this.position[0] + fx * this.cfg.headHalfLenM, this.position[1] + fz * this.cfg.headHalfLenM];
  }

  /** 拖拽进度 0..1。 */
  Progress() {
    if (!this.dragBeat || !Number.isFinite(this.distanceToGoal) || !(this.startGoalDist > 0)) return 0;
    return Math.max(0, Math.min(1, 1 - this.distanceToGoal / this.startGoalDist));
  }

  State() {
    return {
      blanketVisible: this.blanketVisible,
      dragBeat: this.dragBeat,
      dragging: this.dragging,
      canGrab: this.canGrab,
      position: [this.position[0], this.position[1]],
      yaw: this.yaw,
      yawDeg: this.yaw * 180 / Math.PI,
      speedMps: +this.speedMps.toFixed(3),
      tension: +this.tension.toFixed(3),
      exertion: +this.exertion.toFixed(3),
      stictionBroken: this.stictionBroken,
      heavePhase: +(this.heavePhase % 1).toFixed(3),
      distanceToPlayer: this.distanceToPlayer,
      distanceToGoal: this.distanceToGoal,
      progress: this.Progress(),
    };
  }
}
