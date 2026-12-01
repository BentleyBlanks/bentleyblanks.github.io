// 遭遇战主角单人单被拖拽状态机（纯规则，零 three 依赖，零节拍硬编码）。
//
// 驱动依据完全来自关卡编排数据：
//   - beat.winter === "drag"          ：需要主角按住 [F] 双手揪住单被两角把冬瓜拖到掩体
//   - beat.winter === "ground"        ：冬瓜留在刚拖到的位置，单被继续垫在身下，可随时交火
//   - gate.action === "bandageWinter" ：冬瓜已铺好单被等待勒伤口，随后无缝进入拖拽段
//
// 拖拽动力学采用中心牵引系绳（tow-tether）模型：
//   主角按住 [F] 移动（前拉 W 或后退拖 S 均可）时，冬瓜与单被居中紧跟其后；
//   两只抓角点严格限幅在单被实际头角附近，并配合布料质心锚定防止布料从冬瓜身下抽走。
//   松开 [F] 立刻松手举枪，冬瓜停在原地。

export const ENCOUNTER_DRAG = Object.freeze({
  grabReachM: 2.6,
  dropDistanceM: 3.0,
  tetherLenM: 0.88,
  headHalfLenM: 0.95,
  cornerHalfWidthM: 0.56,
  handHalfSpanM: 0.36,
  maxGripLateralM: 0.34,
  maxDragSpeedMps: 4.8,
  turnRateRadS: 2.1,
  playerSpeedScale: 0.66,
  playerGripForwardM: 0.40,
  playerGripHeightM: 0.56,
  maxCornerPullM: 0.36,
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
    this.deltaYaw = 0;
    this.velocity = [0, 0];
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

    if (!isDragBeat) {
      this.dragging = false;
    } else if (this.dragging) {
      if (!this.keyHeld || this.distanceToPlayer > this.cfg.dropDistanceM) {
        this.dragging = false;
      }
    } else if (this.keyHeld && this.canGrab && playerPos) {
      this.dragging = true;
    }

    const prevX = this.position[0], prevZ = this.position[1], prevYaw = this.yaw;
    if (this.dragging && playerPos && dt > 0) {
      const tx = playerPos[0] - this.position[0];
      const tz = playerPos[1] - this.position[1];
      const tDist = Math.hypot(tx, tz);
      if (tDist > this.cfg.tetherLenM + 1e-4) {
        const ux = tx / tDist, uz = tz / tDist;
        const wantedYaw = Math.atan2(-ux, -uz);
        const angErr = WrapAngle(wantedYaw - this.yaw);
        // 拖车式牵引：玩家若绕到冬瓜脚端（>110°）反拉，先减速原地顺转再拉走，防止把被子从脚端 180° 倒掀
        const reversePull = Math.abs(angErr) > 1.92;
        const pull = Math.min(tDist - this.cfg.tetherLenM, this.cfg.maxDragSpeedMps * dt) * (reversePull ? 0.35 : 1);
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
        } else {
          // 窄弯或贴壁时沿左右 ±35° 切线滑过，避免冬瓜被壕沟拐角卡死
          for (const angle of [0.61, -0.61]) {
            const c = Math.cos(angle), s = Math.sin(angle);
            const sx = this.position[0] + (ux * c - uz * s) * pull * 0.85;
            const sz = this.position[1] + (ux * s + uz * c) * pull * 0.85;
            if (ok(sx, sz)) { this.position[0] = sx; this.position[1] = sz; break; }
          }
        }
        const moved = Math.hypot(this.position[0] - prevX, this.position[1] - prevZ);
        const turnScale = reversePull ? 0.9 : Math.min(1, 0.35 + moved / Math.max(1e-4, 1.8 * dt));
        this.yaw = ApproachAngle(this.yaw, wantedYaw, this.cfg.turnRateRadS * turnScale * dt);
      }
    }
    this.deltaYaw = WrapAngle(this.yaw - prevYaw);

    if (dt > 1e-4) {
      this.velocity = [(this.position[0] - prevX) / dt, (this.position[1] - prevZ) / dt];
    } else {
      this.velocity = [0, 0];
    }

    this.distanceToGoal = this.goal
      ? Math.hypot(this.goal[0] - this.position[0], this.goal[1] - this.position[1])
      : Infinity;

    return this.State();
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
      distanceToPlayer: this.distanceToPlayer,
      distanceToGoal: this.distanceToGoal,
      progress: this.Progress(),
    };
  }
}
