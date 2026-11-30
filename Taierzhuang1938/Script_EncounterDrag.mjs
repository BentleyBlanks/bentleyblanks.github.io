// 遭遇战双人协同单被拖拽状态机（纯规则，零 three 依赖，零节拍硬编码）。
//
// 驱动依据完全来自关卡编排数据：
//   - beat.winter === "drag"          ：需要玩家按住 [F] 与何有田共揪单被两角拖走冬瓜
//   - beat.winter === "ground"        ：冬瓜留在刚拖到的位置，单被继续垫在身下，可随时交火
//   - gate.action === "bandageWinter" ：冬瓜已铺好单被等待勒伤口，随后无缝进入拖拽段
//
// 拖拽动力学采用牵引系绳（tow-tether）模型：
//   无论玩家面向前方往前拉（W）还是面向敌军后退拖（S），只要按住 [F] 移动，单被头端就会顺着
//   牵引方向自然跟着走、过弯时平滑转向，并按地形/壕沟通行校验防穿墙。松开 [F] 立刻松手举枪。

export const ENCOUNTER_DRAG = Object.freeze({
  grabReachM: 3.2,
  dropDistanceM: 4.8,
  tetherLenM: 1.02,
  headHalfLenM: 0.95,
  cornerHalfWidthM: 0.56,
  playerSidePullM: 0.42,
  maxDragSpeedMps: 3.6,
  turnRateRadS: 5.0,
  playerSpeedScale: 0.58,
  heFollowAheadM: 1.02,
  heReachGripM: 2.6,
  playerGripForwardM: 0.34,
  playerGripHeightM: 0.72,
  blanketBodyLiftM: 0.028,
});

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
    this.velocity = [0, 0];
    this.playerSide = 1; // +1 = headL, -1 = headR
    this.heHelping = false;
    this.heTarget = null;
    this.heYaw = 0;
    this.goal = null;
    this.startGoalDist = 0;
    this.distanceToPlayer = Infinity;
    this.distanceToGoal = Infinity;
    this.canGrab = false;
    this.lastBeatId = null;
  }

  SetKeyHeld(held) {
    this.keyHeld = !!held;
    if (!this.keyHeld) this.dragging = false;
  }

  Release() {
    this.keyHeld = false;
    this.dragging = false;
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
   *   hePos         [x, z] | null（何有田存活时传实时位置）
   *   goal          [x, z] | null（当前拖拽目标掩体中心）
   *   canStand      (x, z) => boolean（壕沟/障碍可站校验，默认恒 true）
   */
  Step(dt, ctx = {}) {
    const {
      beat = null,
      gate = null,
      winterActor = null,
      hasCarriers = false,
      playerPos = null,
      hePos = null,
      goal = null,
      canStand = null,
    } = ctx;

    const winterMode = beat?.winter || null;
    const isDragBeat = winterMode === "drag";
    const isGroundBlanketBeat = winterMode === "ground";
    const isBandageBeat = gate?.action === "bandageWinter";
    const isStretcherOrCart = winterMode === "dragStretcher" || !!winterActor?.parentId || !!hasCarriers;

    const wantBlanket = !isStretcherOrCart && !!winterActor
      && (isDragBeat || isGroundBlanketBeat || isBandageBeat || this.hasBeenSpread);

    if (!wantBlanket) {
      this.blanketVisible = false;
      this.dragBeat = false;
      this.dragging = false;
      this.heHelping = false;
      this.heTarget = null;
      this.canGrab = false;
      this.velocity = [0, 0];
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

    const { fx, fz, lx, lz } = BlanketBasis(this.yaw);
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

    if (!isDragBeat) {
      this.dragging = false;
    } else if (this.dragging) {
      if (!this.keyHeld || this.distanceToPlayer > this.cfg.dropDistanceM) {
        this.dragging = false;
      }
    } else if (this.keyHeld && this.canGrab && playerPos) {
      this.dragging = true;
      const sideDot = (playerPos[0] - this.position[0]) * lx + (playerPos[1] - this.position[1]) * lz;
      this.playerSide = sideDot >= 0 ? 1 : -1;
    }

    const prevX = this.position[0], prevZ = this.position[1];
    if (this.dragging && playerPos && dt > 0) {
      // 玩家在单被头端一侧（playerSide），中线锚点位于玩家向单被中线回偏一点的位置
      const anchorX = playerPos[0] - lx * (this.playerSide * this.cfg.playerSidePullM);
      const anchorZ = playerPos[1] - lz * (this.playerSide * this.cfg.playerSidePullM);
      const tx = anchorX - this.position[0];
      const tz = anchorZ - this.position[1];
      const tDist = Math.hypot(tx, tz);
      if (tDist > this.cfg.tetherLenM + 1e-4) {
        const ux = tx / tDist, uz = tz / tDist;
        const pull = Math.min(tDist - this.cfg.tetherLenM, this.cfg.maxDragSpeedMps * dt);
        const nx = this.position[0] + ux * pull;
        const nz = this.position[1] + uz * pull;
        const ok = (x, z) => (typeof canStand === "function" ? !!canStand(x, z) : true);
        if (ok(nx, nz)) {
          this.position[0] = nx;
          this.position[1] = nz;
        } else if (ok(nx, this.position[1])) {
          this.position[0] = nx;
        } else if (ok(this.position[0], nz)) {
          this.position[1] = nz;
        }
        const wantedYaw = Math.atan2(-ux, -uz);
        this.yaw = ApproachAngle(this.yaw, wantedYaw, this.cfg.turnRateRadS * dt);
      }
    }

    if (dt > 1e-4) {
      this.velocity = [(this.position[0] - prevX) / dt, (this.position[1] - prevZ) / dt];
    } else {
      this.velocity = [0, 0];
    }

    const b2 = BlanketBasis(this.yaw);
    const heSide = -this.playerSide;
    const okStand = (x, z) => (typeof canStand === "function" ? !!canStand(x, z) : true);
    let heX = this.position[0] + b2.fx * this.cfg.heFollowAheadM + b2.lx * (heSide * this.cfg.cornerHalfWidthM);
    let heZ = this.position[1] + b2.fz * this.cfg.heFollowAheadM + b2.lz * (heSide * this.cfg.cornerHalfWidthM);
    if (!okStand(heX, heZ)) {
      const innerX = this.position[0] + b2.fx * (this.cfg.heFollowAheadM + 0.15) + b2.lx * (heSide * 0.25);
      const innerZ = this.position[1] + b2.fz * (this.cfg.heFollowAheadM + 0.15) + b2.lz * (heSide * 0.25);
      if (okStand(innerX, innerZ)) { heX = innerX; heZ = innerZ; }
      else { heX = this.position[0] + b2.fx * 0.8; heZ = this.position[1] + b2.fz * 0.8; }
    }
    this.heTarget = isDragBeat ? [heX, heZ] : null;
    this.heYaw = this.yaw;

    if (this.dragging && hePos) {
      const headNowX = this.position[0] + b2.fx * this.cfg.headHalfLenM;
      const headNowZ = this.position[1] + b2.fz * this.cfg.headHalfLenM;
      this.heHelping = Math.hypot(hePos[0] - headNowX, hePos[1] - headNowZ) <= this.cfg.heReachGripM;
    } else {
      this.heHelping = false;
    }

    this.distanceToGoal = this.goal
      ? Math.hypot(this.goal[0] - this.position[0], this.goal[1] - this.position[1])
      : Infinity;

    return this.State();
  }

  /** 计算玩家与何有田当前对应的单被角键（headL / headR）与目标抓点（世界 XZ）。 */
  GripSpec(playerPos) {
    const playerKey = this.playerSide > 0 ? "headL" : "headR";
    const heKey = this.playerSide > 0 ? "headR" : "headL";
    if (!this.dragging || !playerPos) {
      return { playerKey, heKey, playerGripXZ: null, heHelping: false };
    }
    const dx = this.position[0] - playerPos[0];
    const dz = this.position[1] - playerPos[1];
    const dist = Math.hypot(dx, dz) || 1;
    const step = Math.min(this.cfg.playerGripForwardM, dist * 0.45);
    return {
      playerKey,
      heKey,
      playerGripXZ: [playerPos[0] + (dx / dist) * step, playerPos[1] + (dz / dist) * step],
      heHelping: this.heHelping,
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
      heHelping: this.heHelping,
      position: [this.position[0], this.position[1]],
      yaw: this.yaw,
      yawDeg: this.yaw * 180 / Math.PI,
      playerSide: this.playerSide,
      distanceToPlayer: this.distanceToPlayer,
      distanceToGoal: this.distanceToGoal,
      progress: this.Progress(),
    };
  }
}
