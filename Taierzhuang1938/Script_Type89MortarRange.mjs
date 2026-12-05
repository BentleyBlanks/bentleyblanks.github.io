// 八九式重掷弹筒双模式验证测试场运行时（?mortar=1）：
//   · 模式一（enemyStrike）：验证日军轻机枪 + 掷弹筒三发校射、换坑重置、打瞎观察手散布放大、
//     贴脸收筒换三八式、主射手阵亡后护卫跑去接筒（Step 1–3 共用规则）；
//   · 模式二（playerStrike）：验证缴获八九式 + 有限 6 发弹药、无小地图纯物理盲射（抵地 45° +
//     筒顶白线对地标 + 滚轮/WS 拧滚花旋钮估距 + 右键探头观察）、三拍递进与队友高处川话校射；
//   · 联动模式（linked）：先挨打 → 击毙敌掷弹筒手缴获 → 反砸北侧地隙增援小队。
//
// 工程纪律：
//   · 全部玩家可见文案走 T("mortar.*")，零硬编码中文；
//   · 士兵字段写入一律经由主人 Script_Ai 的公开方法，零外写；
//   · 确定性随机 Mulberry32，不使用 Math.random。

import * as THREE from "three";
import { T } from "./Script_Text.mjs";
import { Mulberry32 } from "./Script_Noise.mjs";
import { MORTAR_TACTICS } from "./Data_Tuning_AiTactics.mjs";
import {
  TYPE89_MORTAR_SPAWN, TYPE89_MORTAR_MODES, TYPE89_ENEMY_PRESETS, TYPE89_GAUGE_MODES,
  TYPE89_FIRING_BAYS, TYPE89_SPOTTER_POST, TYPE89_PICKUP_ANCHOR, TYPE89_LANDMARKS,
  TYPE89_PLAYER_SPEC, TYPE89_THUMB_JUMP_SPEC, TYPE89_PLAYER_BEATS, TYPE89_ENEMY_SCENARIOS,
} from "./Data_Type89MortarRange.mjs";
import {
  EvaluateEnemyMortarShot, PickMortarRecoveryGuard,
  QuantizeKnobRange, SolveType89Trajectory, EvaluateSpotterCorrection,
  EstimateRangeFromThumbSpan, EvaluateThumbEstimateAccuracy,
} from "./Script_Type89MortarRules.mjs";
import { Type89MortarLab } from "./Script_Type89MortarLab.mjs";

const Clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const DEG2RAD = Math.PI / 180;
const LinearTriple = (hex) => { const c = new THREE.Color().setHex(hex); return [c.r, c.g, c.b]; };
const IMPACT_SMOKE_A = LinearTriple(0x4f4942);
const IMPACT_SMOKE_B = LinearTriple(0x887f72);

export class Type89MortarRange {
  constructor(host) {
    this.host = host;
    this.battlefield = host.battlefield;
    this.combat = host.combat;
    this.player = host.player;
    this.ai = host.ai;
    this.hud = host.hud;
    this.vfx = host.vfx;
    this.audio = host.audio;
    this.camera = host.camera;
    this.state = host.state;
    this.CanUse = host.CanUse;
    this.SetViewmodelHidden = host.SetViewmodelHidden;

    this.rnd = Mulberry32(19380316);
    this.time = 0;

    // 玩家与模式状态
    this.mode = "playerStrike";       // "playerStrike" | "enemyStrike" | "linked"
    this.enemyPreset = "combined";    // "intro" | "combined"
    this.gaugeMode = "coarseMeters";  // "coarseMeters" | "markOnly"
    this.debugOverlay = false;
    this.invincible = true;
    this.playerBeat = 1;              // 1 | 2 | 3

    // 缴获八九式状态
    this.carrying = false;
    this.emplaced = false;
    this.activeBayId = "center";
    this.emplacedPos = { x: TYPE89_MORTAR_SPAWN.x, z: TYPE89_MORTAR_SPAWN.z };
    this.shellsLeft = TYPE89_PLAYER_SPEC.defaultShells;
    this.knobRangeM = TYPE89_PLAYER_SPEC.rangeDefaultM;
    this.fireCooldown = 0;
    this.recoil = 0;
    this.peeking = false;
    this.peekBlend = 0;
    this.inFlight = 0;
    this.shotsFromBay = 0;
    this.exposedDanger = false;
    this.shownEggHint = false;
    this.playerKills = 0;
    this.playerShotsFired = 0;
    this.lastShotReport = null;
    this.softEndAnnounced = false;
    this.linkedCaptured = false;

    // 跳眼法（拇指 1:10 测距）状态
    this.thumbMode = false;
    this.thumbPhase = "align";        // "align"（右眼对目标） | "measure"（切左眼估跳距）
    this.thumbEye = "right";          // "right" | "left"
    this.thumbRaiseBlend = 0;
    this.thumbEyeBlend = 0;           // 0 = 右眼，1 = 左眼（严格 1:10 横跳）
    this.thumbSpanM = TYPE89_THUMB_JUMP_SPEC.spanDefaultM;
    this.thumbAnchorDir = new THREE.Vector3(0, 0, -1);
    this.thumbJumpDir = new THREE.Vector3(0, 0, -1);
    this.thumbAnchorOrigin = new THREE.Vector3();
    this.thumbTrueDistM = null;
    this.thumbScreen = null;          // { anchorX, anchorY, jumpX, jumpY, visible }
    this.lastThumbEstimate = null;    // { spanM, estimatedM, actualM, accuracy }
    this.rangedLock = null;           // { rangeM, yawRad, frac, active } — 跳眼锁定后自动转刻度、记方位并收紧散布
    this.activePlayerShells = [];     // { shell, trailAccum }
    this.impactPlumes = [];           // { handle, point, until }
    this._projTmp = new THREE.Vector3();
    this._dirTmp = new THREE.Vector3();
    this._rightTmp = new THREE.Vector3();
    this._guideProjTmp = new THREE.Vector3();
    this._ProjectGuidePoint = (point) => {
      if (!this.camera || !point) return { x: NaN, y: NaN, behind: true, visible: false };
      const p = this._guideProjTmp;
      p.set(point.x, point.y, point.z).applyMatrix4(this.camera.matrixWorldInverse);
      const behind = p.z >= 0;
      p.set(point.x, point.y, point.z).project(this.camera);
      return {
        x: (p.x * 0.5 + 0.5) * window.innerWidth,
        y: (-p.y * 0.5 + 0.5) * window.innerHeight,
        behind,
        visible: !behind && p.z > -1 && p.z < 1 && Math.abs(p.x) < 1 && Math.abs(p.y) < 1,
      };
    };

    // 6 步交互式教学引导（先讲透 1:10 原理 → 114m 示范墙 → 89m 秃树独立实操考 → 出师自由实战）
    this.guideActive = true;
    this.guideStep = 1;               // 1..6（0 = 已完成或关闭）
    this.guideShotsBase = 0;
    this.guideLockCount = 0;
    this.guideStepLockBase = 0;
    this.guideObserveTimer = 0;
    this.guideSeenImpact = false;
    this.guideEvalText = "";

    // 场地兵力追踪
    this.spotter = null;
    this.enemySquad = [];          // { soldier, role, squadTag, alive }
    this.fallenLauncherPos = null;
    this.fallenLauncherId = null;
    this.fallenLauncherAmmo = 0;
    this.recoveringGuard = null;
    this.enemyLastBracketPos = null;
    this.enemyLastBracketRadius = 0;
    this.enemyBlindNotified = false;
    this.enemyResetNotified = false;
    this.enemyStowNotified = false;
    this.playerAnchorX = TYPE89_MORTAR_SPAWN.x;
    this.playerAnchorZ = TYPE89_MORTAR_SPAWN.z;
    this.playerStationaryS = 0;
    this.gullyWaypointIdx = 0;
    this.gullyBoundTimer = 0;
    this.smokeTimer = 0;
    this.paintAccum = 0;

    this._muzzleTmp = new THREE.Vector3();

    this.lab = new Type89MortarLab(this);
    this.battlefield.AttachThumbArmRig?.(host.actorFactory, host.library);
    this._BindInputs();
    this._SpawnSpotter();
    this.SetMode("playerStrike");

    this.api = {
      State: () => this.State(),
      SetMode: (mode) => this.SetMode(mode),
      SetEnemyPreset: (preset) => this.SetEnemyPreset(preset),
      SetGaugeMode: (mode) => this.SetGaugeMode(mode),
      SetGuide: (on) => this.SetGuide(on),
      SetDebugOverlay: (on) => this.SetDebugOverlay(on),
      SetInvincible: (on) => this.SetInvincible(on),
      StartPlayerBeat: (beat) => this.StartPlayerBeat(beat),
      Emplace: (bayId) => this.EmplaceAtBay(bayId),
      PackUp: () => this.PackUp(),
      SetKnobRange: (m) => this.SetKnobRange(m),
      SetPeeking: (on) => { this.peeking = !!on; return this.peeking; },
      FirePlayerShot: () => this.FirePlayerShot(),
      ToggleThumbJump: (on) => this.ToggleThumbJump(on),
      SwitchThumbEye: () => this.SwitchThumbEye(),
      SetThumbSpan: (m) => this.SetThumbSpan(m),
      ConfirmThumbEstimate: () => this.ConfirmThumbEstimate(),
      RefillShells: () => this.RefillShells(),
      RespawnCurrentWave: () => this.RespawnCurrentWave(),
      Reset: () => this.Reset(),
    };
  }

  // -------------------------------------------------------------------------
  // 输入监听（仅在架设八九式时接管滚轮调距、左键击发、右键探头）
  // -------------------------------------------------------------------------

  _BindInputs() {
    this._onWheel = (e) => {
      if (!this.CanUse?.()) return;
      if (this.thumbMode) {
        e.preventDefault();
        const step = e.shiftKey ? TYPE89_THUMB_JUMP_SPEC.spanFineStepM : TYPE89_THUMB_JUMP_SPEC.spanStepM;
        this.AdjustThumbSpan(e.deltaY < 0 ? step : -step);
        return;
      }
      if (!this.emplaced) return;
      e.preventDefault();
      const step = e.shiftKey ? TYPE89_PLAYER_SPEC.knobFineStepM : TYPE89_PLAYER_SPEC.knobStepM;
      // 向上滚（deltaY < 0）加远射程，向下滚（deltaY > 0）收近射程
      this.AdjustKnob(e.deltaY < 0 ? step : -step);
    };
    this._onMouseDown = (e) => {
      if (!this.CanUse?.()) return;
      if (this.thumbMode) {
        if (e.button === 0) {
          if (this.thumbPhase === "align") this.SwitchThumbEye("left");
          else this.ConfirmThumbEstimate();
        } else if (e.button === 2) {
          this.SwitchThumbEye();
        }
        return;
      }
      if (!this.emplaced) return;
      if (e.button === 2) {
        this.peeking = true;
      } else if (e.button === 0) {
        this.FirePlayerShot();
      }
    };
    this._onMouseUp = (e) => {
      if (e.button === 2) this.peeking = false;
    };
    this._onKeyDown = (e) => {
      if (!this.CanUse?.()) return;
      if (this.thumbMode) {
        if (e.code === "KeyW" || e.code === "ArrowUp") {
          const step = e.shiftKey ? TYPE89_THUMB_JUMP_SPEC.spanFineStepM : TYPE89_THUMB_JUMP_SPEC.spanStepM;
          this.AdjustThumbSpan(step);
        } else if (e.code === "KeyS" || e.code === "ArrowDown") {
          const step = e.shiftKey ? TYPE89_THUMB_JUMP_SPEC.spanFineStepM : TYPE89_THUMB_JUMP_SPEC.spanStepM;
          this.AdjustThumbSpan(-step);
        } else if (e.code === "Space" && !e.repeat && this.thumbPhase === "measure") {
          e.preventDefault();
          this.ConfirmThumbEstimate();
        }
        return;
      }
      if (!this.emplaced) return;
      if (e.code === "KeyW" || e.code === "ArrowUp") {
        this.AdjustKnob(e.shiftKey ? TYPE89_PLAYER_SPEC.knobFineStepM : TYPE89_PLAYER_SPEC.knobStepM);
      } else if (e.code === "KeyS" || e.code === "ArrowDown") {
        this.AdjustKnob(-(e.shiftKey ? TYPE89_PLAYER_SPEC.knobFineStepM : TYPE89_PLAYER_SPEC.knobStepM));
      }
    };
    window.addEventListener("wheel", this._onWheel, { passive: false });
    window.addEventListener("mousedown", this._onMouseDown);
    window.addEventListener("mouseup", this._onMouseUp);
    window.addEventListener("keydown", this._onKeyDown);
  }

  OnKey(detail) {
    if (!detail || !this.CanUse?.()) return undefined;
    if (detail.code === "KeyV") {
      if (!detail.down || detail.repeat) return true;
      this.ToggleThumbJump();
      return true;
    }
    if (this.thumbMode && detail.code === "KeyE") {
      if (detail.down && !detail.repeat) this.SwitchThumbEye();
      return true;
    }
    if (detail.code === "KeyF") {
      if (!detail.down || detail.repeat) return this.mode === "enemyStrike" ? undefined : true;
      if (this.thumbMode) this.ToggleThumbJump(false);
      return this.ToggleEmplaceOrPickup() ? true : undefined;
    }
    return undefined;
  }

  CapturesInput() {
    return !!(this.emplaced || this.thumbMode);
  }

  IsBlockingFire() {
    return !!(this.emplaced || this.thumbMode);
  }

  // -------------------------------------------------------------------------
  // 跳眼法（拇指 1:10 测距）完整交互状态机
  // -------------------------------------------------------------------------

  ToggleThumbJump(on) {
    const next = on === undefined ? !this.thumbMode : !!on;
    if (next === this.thumbMode) return this.thumbMode;
    this.thumbMode = next;
    if (next) {
      this.battlefield.AttachThumbArmRig?.(this.host.actorFactory, this.host.library);
      this.thumbPhase = "align";
      this.thumbEye = "right";
      this.thumbEyeBlend = 0;
      this.thumbSpanM = Math.round(Clamp(this.knobRangeM / TYPE89_THUMB_JUMP_SPEC.ratio,
        TYPE89_THUMB_JUMP_SPEC.spanMinM, TYPE89_THUMB_JUMP_SPEC.spanMaxM) * 10) / 10;
      this.thumbTrueDistM = null;
      this.thumbScreen = null;
      if (!this.emplaced) this.SetViewmodelHidden?.(true);
    } else {
      this.thumbPhase = "align";
      this.thumbEye = "right";
      this.thumbScreen = null;
      if (!this.emplaced) {
        this.SetViewmodelHidden?.(false);
        if (this.camera && Math.abs(this.camera.fov - 70) > 0.1) {
          this.camera.fov = 70;
          this.camera.updateProjectionMatrix();
        }
      }
      this.battlefield.UpdateThumbRig?.(this.camera, { visible: false });
    }
    this.PaintPanel();
    return this.thumbMode;
  }

  SwitchThumbEye(forceEye = null) {
    if (!this.thumbMode) return this.thumbEye;
    const nextEye = forceEye || (this.thumbEye === "right" ? "left" : "right");
    // 第一次从右眼切到左眼时，锁下右眼对准的真实 3D 方向并采样物理距离（仅作事后练习复盘）
    if (this.thumbPhase === "align" && nextEye === "left") {
      this.thumbPhase = "measure";
      if (this.camera) {
        this.camera.updateMatrixWorld(true);
        this.thumbAnchorOrigin.copy(this.camera.position);
        this.camera.getWorldDirection(this.thumbAnchorDir).normalize();
        const rightAxis = this._rightTmp.set(1, 0, 0).applyQuaternion(this.camera.quaternion).normalize();
        this.thumbJumpDir.copy(this.thumbAnchorDir)
          .addScaledVector(rightAxis, Math.tan(TYPE89_THUMB_JUMP_SPEC.jumpAngleRad))
          .normalize();
        const hit = this.battlefield?.Raycast?.(this.thumbAnchorOrigin, this.thumbAnchorDir, 260, { terrain: true });
        this.thumbTrueDistM = hit && Number.isFinite(hit.t) ? hit.t : null;
      }
    }
    this.thumbEye = nextEye;
    this.PaintPanel();
    return this.thumbEye;
  }

  AdjustThumbSpan(deltaM) {
    return this.SetThumbSpan(this.thumbSpanM + deltaM);
  }

  SetThumbSpan(meters) {
    const est = EstimateRangeFromThumbSpan(meters);
    this.thumbSpanM = est.jumpSpanM;
    this.PaintPanel();
    return this.thumbSpanM;
  }

  ConfirmThumbEstimate() {
    if (!this.thumbMode) return null;
    const est = EstimateRangeFromThumbSpan(this.thumbSpanM);
    this.knobRangeM = est.rangeM;
    if (this.camera) {
      this.camera.updateMatrixWorld(true);
      this.camera.getWorldDirection(this.thumbAnchorDir).normalize();
    }
    const lockYaw = Math.atan2(-this.thumbAnchorDir.x, -this.thumbAnchorDir.z);
    this.rangedLock = {
      rangeM: est.rangeM,
      yawRad: Number.isFinite(lockYaw) ? lockYaw : this.player.yaw,
      frac: est.knob.frac,
      active: true,
    };
    const accuracy = EvaluateThumbEstimateAccuracy(est.rangeM, this.thumbTrueDistM);
    this.lastThumbEstimate = {
      spanM: est.jumpSpanM,
      estimatedM: est.rangeM,
      actualM: Number.isFinite(this.thumbTrueDistM) ? Math.round(this.thumbTrueDistM) : null,
      accuracy,
    };
    this.guideLockCount += 1;
    this.ToggleThumbJump(false);
    // 随堂考（第 5 步）测秃树孤墙时，按与秃树真距即时复盘估距准度，教会“近窄远宽”
    if (this.guideActive && this.guideStep === 5) {
      const willow = TYPE89_LANDMARKS.find((l) => l.id === "willow") || { x: 4580, z: 4602 };
      const trueDist = Math.round(Math.hypot(willow.x - this.player.position.x, willow.z - this.player.position.z));
      const acc = EvaluateThumbEstimateAccuracy(est.rangeM, trueDist);
      const evalKey = acc.grade === "sharp" ? "mortar.guide.evalSharp"
        : acc.grade === "close" ? "mortar.guide.evalClose"
          : (acc.errorM < 0 ? "mortar.guide.evalShort" : "mortar.guide.evalLong");
      this.guideEvalText = T(evalKey, { est: est.rangeM, act: trueDist });
      this.hud?.Hint?.(this.guideEvalText, 5.0);
    } else {
      this.hud?.Hint?.(T("mortar.thumb.applied", { m: est.rangeM }), 3.8);
    }
    this.PaintPanel();
    return this.lastThumbEstimate;
  }

  ApplyCamera(camera) {
    if (!camera) return false;
    const active = this.emplaced || this.thumbMode || this.thumbRaiseBlend > 0.01;
    if (!active) {
      this.battlefield.UpdateThumbRig?.(camera, { visible: false });
      return false;
    }
    if (this.emplaced) {
      const pos = this.emplacedPos || this._BayById(this.activeBayId);
      const groundY = this.battlefield?.GroundHeight?.(pos.x, pos.z) ?? 0;
      const eyeY = groundY + 1.04 + this.peekBlend * TYPE89_PLAYER_SPEC.peekRiseM;
      const fwdX = -Math.sin(this.player.yaw);
      const fwdZ = -Math.cos(this.player.yaw);
      const rightX = Math.cos(this.player.yaw);
      const rightZ = -Math.sin(this.player.yaw);
      // 跳眼切眼时的真实 6.3 cm 双眼瞳距微移
      const eyeShift = this.thumbMode ? (0.5 - this.thumbEyeBlend) * TYPE89_THUMB_JUMP_SPEC.pupilSpanM : 0;
      camera.position.set(
        pos.x + fwdX * (0.16 * this.peekBlend) + rightX * eyeShift,
        eyeY,
        pos.z + fwdZ * (0.16 * this.peekBlend) + rightZ * eyeShift,
      );
      const pitch = Clamp(this.player.pitch, -0.58, 0.42);
      camera.rotation.order = "YXZ";
      camera.rotation.set(pitch, this.player.yaw, 0);
      const targetFov = this.thumbMode
        ? TYPE89_THUMB_JUMP_SPEC.focusFovDeg
        : (70 - this.peekBlend * 14);
      if (Math.abs(camera.fov - targetFov) > 0.05) {
        camera.fov = targetFov;
        camera.updateProjectionMatrix();
      }
      this._SyncThumbVisuals(camera);
      return true;
    }

    // 站立持枪时使用跳眼法：保持玩家当前站位与朝向，收窄焦距便于看清远墙/地标并同步 3D 拇指
    const rightX = Math.cos(this.player.yaw);
    const rightZ = -Math.sin(this.player.yaw);
    const eyeShift = this.thumbMode ? (0.5 - this.thumbEyeBlend) * TYPE89_THUMB_JUMP_SPEC.pupilSpanM : 0;
    camera.position.x += rightX * eyeShift;
    camera.position.z += rightZ * eyeShift;
    const targetFov = this.thumbMode ? TYPE89_THUMB_JUMP_SPEC.focusFovDeg : 70;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov += (targetFov - camera.fov) * 0.25;
      camera.updateProjectionMatrix();
    }
    this._SyncThumbVisuals(camera);
    return this.thumbMode;
  }

  _SyncThumbVisuals(camera) {
    this.battlefield.UpdateThumbRig?.(camera, {
      visible: this.thumbMode || this.thumbRaiseBlend > 0.01,
      raiseBlend: this.thumbRaiseBlend,
      eyeBlend: this.thumbEyeBlend,
      swayT: this.time,
    });
    if (!this.thumbMode || this.thumbPhase !== "measure") {
      this.thumbScreen = null;
      return;
    }
    camera.updateMatrixWorld(true);
    // 标尺左右两端实时紧锁相机中心（右眼位）与大拇指 1:10 横跳位（左眼位），轻微转头也不会与大拇指脱节
    camera.getWorldDirection(this._dirTmp).normalize();
    const rightAxis = this._rightTmp.set(1, 0, 0).applyQuaternion(camera.quaternion).normalize();
    const jumpDir = this.thumbJumpDir.copy(this._dirTmp)
      .addScaledVector(rightAxis, Math.tan(TYPE89_THUMB_JUMP_SPEC.jumpAngleRad))
      .normalize();
    const ProjectDir = (dir) => {
      const p = this._projTmp.copy(camera.position).addScaledVector(dir, 120).project(camera);
      return {
        xPct: (p.x * 0.5 + 0.5) * 100,
        yPct: (-p.y * 0.5 + 0.5) * 100,
        inFront: p.z < 1,
      };
    };
    const a = ProjectDir(this._dirTmp);
    const b = ProjectDir(jumpDir);
    const gapPx = Math.abs(b.xPct - a.xPct) * 0.01 * (window.innerWidth || 1280);
    this.thumbScreen = {
      visible: a.inFront && b.inFront,
      anchorX: a.xPct,
      anchorY: a.yPct,
      jumpX: b.xPct,
      jumpY: b.yPct,
      gapPx,
    };
  }

  // -------------------------------------------------------------------------
  // 观察手与模式切换
  // -------------------------------------------------------------------------

  _SpawnSpotter() {
    if (this.spotter) {
      this.ai.Remove(this.spotter);
      this.spotter = null;
    }
    const post = TYPE89_SPOTTER_POST;
    const s = this.ai.Spawn("nra", post.x, post.z, {
      weapon: "HanYang",
      squadId: "MortarSpotter",
      navPlacement: "authored",
    });
    if (s) {
      this.ai.ConfigureRangeTarget(s, {
        holdZone: { id: "SpotterRoof", x: post.x, z: post.z, radius: 1.0 },
        defensive: true,
        holdFire: true,
        dummy: true,
        yaw: post.yawRad,
      });
      this.spotter = s;
    }
  }

  _BayById(id) {
    return TYPE89_FIRING_BAYS.find((b) => b.id === id) || TYPE89_FIRING_BAYS[1];
  }

  _NearestBay(maxDist = TYPE89_PLAYER_SPEC.bayInteractRadiusM) {
    let best = null, bestD = maxDist;
    const px = this.player.position.x, pz = this.player.position.z;
    for (const bay of TYPE89_FIRING_BAYS) {
      const d = Math.hypot(px - bay.x, pz - bay.z);
      if (d < bestD) { bestD = d; best = bay; }
    }
    return best;
  }

  _ClearEnemies() {
    for (const entry of this.enemySquad) {
      if (entry.soldier) this.ai.Remove(entry.soldier);
    }
    this.enemySquad.length = 0;
    this.fallenLauncherPos = null;
    this.fallenLauncherId = null;
    this.fallenLauncherAmmo = 0;
    this.recoveringGuard = null;
    this.enemyLastBracketPos = null;
    this.enemyLastBracketRadius = 0;
    this.enemyBlindNotified = false;
    this.enemyResetNotified = false;
    this.enemyStowNotified = false;
  }

  SetMode(mode) {
    if (!TYPE89_MORTAR_MODES.includes(mode)) return this.mode;
    this.mode = mode;
    this.PackUp({ silent: true });
    this._ClearEnemies();
    this.playerKills = 0;
    this.playerShotsFired = 0;
    this.lastShotReport = null;
    this.shotsFromBay = 0;
    this.exposedDanger = false;
    this.softEndAnnounced = false;
    this.linkedCaptured = false;
    this.ToggleThumbJump(false);
    this._ClearImpactPlumes();
    this.activePlayerShells.length = 0;
    this.lastThumbEstimate = null;
    this.rangedLock = null;
    this.shellsLeft = TYPE89_PLAYER_SPEC.defaultShells;
    this.knobRangeM = TYPE89_PLAYER_SPEC.rangeDefaultM;

    if (mode === "enemyStrike") {
      this.carrying = false;
      this.guideActive = false;
      this.guideStep = 0;
      this.hud?.SetMissionGuide?.(null);
      this.battlefield.SetPickupVisible?.(false);
      this._SpawnEnemyScenario(this.enemyPreset);
    } else if (mode === "playerStrike") {
      this.carrying = false;
      this.battlefield.SetPickupVisible?.(true);
      this.StartPlayerBeat(1);
      if (this.guideActive) this._RestartGuideSteps();
    } else {
      // linked：先吃敌军协同压制，打掉掷弹筒手后立刻解锁缴获反打
      this.carrying = false;
      this.guideActive = false;
      this.guideStep = 0;
      this.hud?.SetMissionGuide?.(null);
      this.battlefield.SetPickupVisible?.(false);
      this.playerBeat = 1;
      this._SpawnEnemyScenario("combined");
      this._SpotterSay("mortar.spotter.linkedStart", 5.5);
    }
    this.PaintPanel();
    return this.mode;
  }

  SetGuide(on) {
    const next = on === undefined ? !this.guideActive : !!on;
    this.guideActive = next;
    if (next) {
      if (this.mode !== "playerStrike") this.SetMode("playerStrike");
      else this._RestartGuideSteps();
    } else {
      this.guideStep = 0;
      this.hud?.SetMissionGuide?.(null);
    }
    this.PaintPanel();
    return this.guideActive;
  }

  _RestartGuideSteps() {
    this.guideActive = true;
    this.guideStep = this.emplaced ? 2 : 1;
    this.guideShotsBase = this.playerShotsFired;
    this.guideStepLockBase = this.guideLockCount;
    this.guideObserveTimer = 0;
    this.guideSeenImpact = false;
    this.guideEvalText = "";
  }

  _StepTutorialGuide(dt) {
    if (!this.guideActive || this.guideStep <= 0 || this.mode !== "playerStrike" || this.state?.menu) {
      this.hud?.SetMissionGuide?.(null);
      return;
    }

    // 6 步教学自动推进：1架筒 → 2右眼对山墙左角 → 3左眼看1:10横跳并锁距 → 4试射山墙看烟柱 → 5独立实操测秃树 → 6实战开火出师
    if (this.guideStep === 1 && this.emplaced) {
      this.guideStep = 2;
    } else if (this.guideStep === 2 && this.thumbMode && this.thumbPhase === "measure") {
      this.guideStep = 3;
      this.guideStepLockBase = this.guideLockCount;
    } else if (this.guideStep === 3 && this.guideLockCount > this.guideStepLockBase) {
      this.guideStep = 4;
      this.guideShotsBase = this.playerShotsFired;
      this.guideObserveTimer = 0;
      this.guideSeenImpact = false;
    } else if (this.guideStep === 4) {
      if (this.playerShotsFired > this.guideShotsBase) {
        if (this.inFlight === 0) {
          this.guideSeenImpact = true;
          this.guideObserveTimer += dt * (this.peeking ? 2.5 : 1.0);
          if (this.guideObserveTimer >= 3.4) {
            this.guideStep = 5;
            this.guideStepLockBase = this.guideLockCount;
            this.guideEvalText = "";
            this.PaintPanel();
          }
        }
      }
    } else if (this.guideStep === 5 && this.guideLockCount > this.guideStepLockBase) {
      this.guideStep = 6;
      this.guideShotsBase = this.playerShotsFired;
      this.PaintPanel();
    } else if (this.guideStep === 6 && this.playerShotsFired > this.guideShotsBase) {
      this.guideActive = false;
      this.guideStep = 0;
      this.hud?.SetMissionGuide?.(null);
      this.hud?.Hint?.(T("mortar.guide.done"), 5.5);
      this.PaintPanel();
      return;
    }

    // 复用原生 hud.SetMissionGuide 在 3D 世界里标出当前要看/要交互的点
    const px = this.player.position.x, pz = this.player.position.z;
    let wp = null;
    if (this.guideStep === 1) {
      const targetPos = this.carrying ? this._BayById("center") : TYPE89_PICKUP_ANCHOR;
      const gy = this.battlefield?.GroundHeight?.(targetPos.x, targetPos.z) ?? 0;
      wp = {
        target: { x: targetPos.x, y: gy + 1.0, z: targetPos.z },
        action: T("mortar.guide.wpPickup"),
        name: T("mortar.guide.wpPickup"),
        label: "pickup",
        distance: Math.hypot(targetPos.x - px, targetPos.z - pz),
      };
    } else if (this.guideStep === 2) {
      // 塌房山墙（宽 11 m，中心 x=4606, z=4576.2）左角 x=4600.5
      const x = 4600.5, z = 4576.2;
      const gy = this.battlefield?.GroundHeight?.(x, z) ?? 0;
      wp = {
        target: { x, y: gy + 2.35, z },
        action: T("mortar.guide.wpWallLeft"),
        name: T("mortar.guide.wpWallLeft"),
        label: "align",
        distance: Math.hypot(x - px, z - pz),
      };
    } else if (this.guideStep === 3) {
      // 塌房山墙右角 x=4611.5（距离左角正好 11 m，玩家切左眼时大指恰好跳到这里！）
      const x = 4611.5, z = 4576.2;
      const gy = this.battlefield?.GroundHeight?.(x, z) ?? 0;
      wp = {
        target: { x, y: gy + 2.35, z },
        action: T("mortar.guide.wpWallRight"),
        name: T("mortar.guide.wpWallRight"),
        label: "measure",
        distance: Math.hypot(x - px, z - pz),
      };
    } else if (this.guideStep === 4 && this.playerShotsFired <= this.guideShotsBase) {
      const x = 4606, z = 4576.2;
      const gy = this.battlefield?.GroundHeight?.(x, z) ?? 0;
      wp = {
        target: { x, y: gy + 2.2, z },
        action: T("mortar.guide.wpWallCenter"),
        name: T("mortar.guide.wpWallCenter"),
        label: "fire",
        distance: Math.hypot(x - px, z - pz),
      };
    } else if (this.guideStep === 5) {
      // 随堂考：指秃树孤墙方位，但通过 near 类隐藏底部距离数字，不剧透真实米数！
      const x = 4578.0, z = 4602.0;
      const gy = this.battlefield?.GroundHeight?.(x, z) ?? 0;
      wp = {
        target: { x, y: gy + 2.8, z },
        action: T("mortar.guide.wpWillow"),
        name: T("mortar.guide.wpWillow"),
        label: "exam",
        distance: 1, // < nearMarkerM → 隐藏距离读数，保留 3D 金菱标与文字指引！
      };
    } else if (this.guideStep === 6) {
      const x = 4582.0, z = 4598.0;
      const gy = this.battlefield?.GroundHeight?.(x, z) ?? 0;
      wp = {
        target: { x, y: gy + 2.2, z },
        action: T("mortar.guide.wpWillowFire"),
        name: T("mortar.guide.wpWillowFire"),
        label: "examFire",
        distance: 1,
      };
    }

    if (wp) {
      this.hud?.SetMissionGuide?.({ ...wp, leaderTarget: false }, {
        Project: this._ProjectGuidePoint,
        player: this.player,
      });
    } else {
      this.hud?.SetMissionGuide?.(null);
    }
  }

  SetEnemyPreset(preset) {
    if (!TYPE89_ENEMY_PRESETS.includes(preset)) return this.enemyPreset;
    this.enemyPreset = preset;
    if (this.mode === "enemyStrike") {
      this._ClearEnemies();
      this._SpawnEnemyScenario(preset);
    }
    this.PaintPanel();
    return this.enemyPreset;
  }

  SetGaugeMode(mode) {
    if (!TYPE89_GAUGE_MODES.includes(mode)) return this.gaugeMode;
    this.gaugeMode = mode;
    this.PaintPanel();
    return this.gaugeMode;
  }

  SetDebugOverlay(on) {
    this.debugOverlay = on === undefined ? !this.debugOverlay : !!on;
    this.PaintPanel();
    return this.debugOverlay;
  }

  SetInvincible(on) {
    this.invincible = on === undefined ? !this.invincible : !!on;
    this.PaintPanel();
    return this.invincible;
  }

  RefillShells() {
    this.shellsLeft = TYPE89_PLAYER_SPEC.defaultShells;
    this.softEndAnnounced = false;
    if (this.mode !== "enemyStrike") this.carrying = true;
    this.PaintPanel();
    return this.shellsLeft;
  }

  RespawnCurrentWave() {
    if (this.mode === "enemyStrike") {
      this._ClearEnemies();
      this._SpawnEnemyScenario(this.enemyPreset);
    } else if (this.mode === "playerStrike") {
      this.StartPlayerBeat(this.playerBeat);
    } else {
      this.SetMode("linked");
    }
    return true;
  }

  Reset() {
    this.battlefield.ResetTerrain?.();
    this.player.position.set(TYPE89_MORTAR_SPAWN.x, 0, TYPE89_MORTAR_SPAWN.z);
    this.player.yaw = 0;
    this.player.pitch = 0;
    this.player.health = 100;
    this.player.bleeding = false;
    this.SetMode(this.mode);
    return true;
  }

  // -------------------------------------------------------------------------
  // 敌军刷兵（模式一预设 & 模式二三拍目标）
  // -------------------------------------------------------------------------

  _SpawnEnemyUnit({ x, z, weapon, role, squadId, mortarAmmo = 0, guardingId = null, holdFire = false, yaw = Math.PI }) {
    const s = this.ai.Spawn("ija", x, z, {
      weapon,
      squadId,
      mortarAmmo,
      mortarGuardingId: guardingId,
      navPlacement: "authored",
    });
    if (!s) return null;
    this.ai.ConfigureRangeTarget(s, {
      holdZone: { id: `${squadId}_${role}_${s.id}`, x, z, radius: role === "grenadier" ? 2.4 : 4.2 },
      defensive: role !== "assault",
      holdFire: holdFire || weapon === "Type89Launcher",
      dummy: false,
      yaw,
    });
    if (weapon === "Type89Launcher") {
      this.ai.ConfigureMortarState(s, {
        mortarAmmo: mortarAmmo || MORTAR_TACTICS.defaultAmmo,
        mortarBracketCount: 0,
        mortarCooldownUntil: this.time + MORTAR_TACTICS.firstShotDelayS,
      });
    }
    const entry = { soldier: s, role, squadId, alive: true, hitCounted: false };
    this.enemySquad.push(entry);
    return entry;
  }

  _SpawnEnemyScenario(presetId) {
    const spec = TYPE89_ENEMY_SCENARIOS[presetId] || TYPE89_ENEMY_SCENARIOS.combined;
    let gunnerId = null;
    // 先刷主射手以拿到 id 供护卫绑定
    const grenadierSpec = spec.members.find((m) => m.role === "grenadier");
    if (grenadierSpec) {
      const g = this._SpawnEnemyUnit({ ...grenadierSpec, squadId: spec.squadId });
      gunnerId = g?.soldier?.id ?? null;
    }
    for (const m of spec.members) {
      if (m === grenadierSpec) continue;
      this._SpawnEnemyUnit({
        ...m,
        squadId: spec.squadId,
        guardingId: m.role === "guard" ? gunnerId : null,
      });
    }
    this._SpotterSay(presetId === "intro" ? "mortar.spotter.introEnemy" : "mortar.spotter.introCombined", 5.5);
  }

  StartPlayerBeat(beat) {
    const nextBeat = Clamp(Number(beat) || 1, 1, 3);
    this.playerBeat = nextBeat;
    this._ClearEnemies();
    this.shotsFromBay = 0;
    this.exposedDanger = false;

    if (nextBeat === 1) {
      const b1 = TYPE89_PLAYER_BEATS.beat1LmgNest;
      for (const m of b1.crew) {
        this._SpawnEnemyUnit({
          x: b1.x + m.dx,
          z: b1.z + m.dz,
          weapon: m.weapon,
          role: m.role,
          squadId: "Beat1LmgNest",
          holdFire: false,
        });
      }
      this._SpotterSay("mortar.spotter.beat1Start", 6.0);
    } else if (nextBeat === 2) {
      const b2 = TYPE89_PLAYER_BEATS.beat2GullySquad;
      this.gullyWaypointIdx = 0;
      this.gullyBoundTimer = 7.5;
      const wp = b2.waypoints[0];
      for (let i = 0; i < b2.offsets.length; i += 1) {
        const [ox, oz] = b2.offsets[i];
        this._SpawnEnemyUnit({
          x: wp.x + ox,
          z: wp.z + oz,
          weapon: i === 2 ? "Type11" : "Type38",
          role: "assault",
          squadId: "Beat2GullySquad",
          holdFire: false,
        });
      }
      this._SpotterSay("mortar.spotter.beat2Start", 6.0);
    } else {
      const b3 = TYPE89_PLAYER_BEATS.beat3CounterTeam;
      let gunnerId = null;
      const gSpec = b3.crew.find((m) => m.role === "grenadier");
      if (gSpec) {
        const g = this._SpawnEnemyUnit({
          x: b3.x + gSpec.dx, z: b3.z + gSpec.dz,
          weapon: gSpec.weapon, role: gSpec.role,
          squadId: "Beat3CounterTeam", mortarAmmo: 6,
        });
        gunnerId = g?.soldier?.id ?? null;
      }
      for (const m of b3.crew) {
        if (m === gSpec) continue;
        this._SpawnEnemyUnit({
          x: b3.x + m.dx, z: b3.z + m.dz,
          weapon: m.weapon, role: m.role,
          squadId: "Beat3CounterTeam",
          guardingId: m.role === "guard" ? gunnerId : null,
        });
      }
      this.exposedDanger = true;
      this._SpotterSay("mortar.spotter.beat3Start", 6.0);
    }
    this.PaintPanel();
    return this.playerBeat;
  }

  // -------------------------------------------------------------------------
  // 玩家拾取 / 架设 / 拧旋钮 / 发射（模式二核心交互）
  // -------------------------------------------------------------------------

  ToggleEmplaceOrPickup() {
    if (this.mode === "enemyStrike") return false;
    if (this.mode === "linked" && !this.linkedCaptured) return false;
    if (this.emplaced) return this.PackUp();
    if (!this.carrying) {
      const distPickup = Math.hypot(
        this.player.position.x - TYPE89_PICKUP_ANCHOR.x,
        this.player.position.z - TYPE89_PICKUP_ANCHOR.z,
      );
      if (distPickup <= TYPE89_PLAYER_SPEC.pickupRadiusM || this._NearestBay()) {
        this.carrying = true;
        this.battlefield.SetPickupVisible?.(false);
        const bay = this._NearestBay();
        return this.EmplaceAtBay(bay ? bay.id : null);
      }
      return false;
    }
    const bay = this._NearestBay();
    return this.EmplaceAtBay(bay ? bay.id : null);
  }

  EmplaceAtBay(bayId = null) {
    if (this.shellsLeft <= 0) {
      this.hud?.Hint?.(T("mortar.hud.empty"), 2.8);
      return false;
    }
    const bay = bayId ? this._BayById(bayId) : this._NearestBay();
    const prevPos = this.emplacedPos || { x: this.player.position.x, z: this.player.position.z };
    const nextPos = bay
      ? { x: bay.x, z: bay.z }
      : { x: this.player.position.x, z: this.player.position.z };
    const movedM = Math.hypot(nextPos.x - prevPos.x, nextPos.z - prevPos.z);

    this.carrying = true;
    this.battlefield.SetPickupVisible?.(false);
    this.activeBayId = bay ? bay.id : null;
    this.emplacedPos = nextPos;
    this.emplaced = true;
    this.peeking = false;
    this.peekBlend = 0;
    if (movedM >= 6.0) {
      this.shotsFromBay = 0;
      this.exposedDanger = false;
    }
    this.player.position.set(nextPos.x, this.battlefield?.GroundHeight?.(nextPos.x, nextPos.z) ?? 0, nextPos.z);
    if (bay) this.player.yaw = Clamp(this.player.yaw, -1.15, 1.15);
    this.player.pitch = -0.18;
    this.SetViewmodelHidden?.(true);
    if (!this.shownEggHint) {
      this.shownEggHint = true;
      this.hud?.Say?.(T("mortar.speaker.spotter"), T("mortar.hint.eggBaseplate"), 4.2);
    }
    this.PaintPanel();
    return true;
  }

  PackUp({ silent = false } = {}) {
    if (!this.emplaced) return false;
    this.emplaced = false;
    this.peeking = false;
    this.peekBlend = 0;
    this.SetViewmodelHidden?.(false);
    this.battlefield.UpdateEmplacedPose?.({ visible: false });
    if (this.camera && Math.abs(this.camera.fov - 70) > 0.1) {
      this.camera.fov = 70;
      this.camera.updateProjectionMatrix();
    }
    if (!silent) this.PaintPanel();
    return true;
  }

  AdjustKnob(deltaM) {
    return this.SetKnobRange(this.knobRangeM + deltaM);
  }

  SetKnobRange(meters) {
    const q = QuantizeKnobRange(meters);
    this.knobRangeM = q.rangeM;
    this.PaintPanel();
    return this.knobRangeM;
  }

  FirePlayerShot() {
    if (!this.emplaced || this.fireCooldown > 0) return false;
    if (this.shellsLeft <= 0) {
      this.hud?.Hint?.(T("mortar.hud.empty"), 2.8);
      this.PackUp();
      return false;
    }
    const pos = this.emplacedPos || this._BayById(this.activeBayId);
    const groundY = this.battlefield?.GroundHeight?.(pos.x, pos.z) ?? 0;
    const muzzle = this.battlefield.GetEmplacedMuzzleWorld?.(this._muzzleTmp)
      || new THREE.Vector3(pos.x - Math.sin(this.player.yaw) * 0.65, groundY + 0.88, pos.z - Math.cos(this.player.yaw) * 0.65);

    // 已通过跳眼法定距且方位对齐时，散布收紧 40%（真实奖励测距瞄准）
    const lockAligned = this._IsRangedLockAligned();
    const spreadScale = lockAligned ? 0.58 : 1.0;
    const yawJitter = (this.rnd() - 0.5) * 2 * TYPE89_PLAYER_SPEC.yawSpreadDeg * spreadScale * DEG2RAD;
    const rangeJitter = (this.rnd() - 0.5) * 2 * TYPE89_PLAYER_SPEC.rangeSpreadM * spreadScale;
    const traj = SolveType89Trajectory(
      { x: muzzle.x, y: muzzle.y, z: muzzle.z },
      this.player.yaw + yawJitter,
      this.knobRangeM + rangeJitter,
      { groundAt: (x, z) => this.battlefield?.GroundHeight?.(x, z) ?? 0 },
    );

    const targetVec = new THREE.Vector3(traj.land.x, traj.land.y, traj.land.z);
    const originSnapshot = { x: pos.x, z: pos.z };
    const aliveBefore = this._AliveEnemyCount();
    const lmgAliveBefore = this._AliveLmgCount();

    this.shellsLeft -= 1;
    this.playerShotsFired += 1;
    this.shotsFromBay += 1;
    this.fireCooldown = TYPE89_PLAYER_SPEC.fireCooldownS;
    this.recoil = 1.0;
    this.inFlight += 1;

    const shell = this.combat.FireShell(muzzle.clone(), targetVec, {
      flight: traj.flightS,
      kind: "Shell50",
      radius: TYPE89_PLAYER_SPEC.shellRadiusM,
      damage: TYPE89_PLAYER_SPEC.shellDamage,
      byPlayer: true,
      incoming: true,
      OnImpact: (impact) => this._OnPlayerShellImpact(originSnapshot, impact, aliveBefore, lmgAliveBefore),
    });
    if (shell) this.activePlayerShells.push({ shell, trailAccum: 0 });

    if (this.audio) {
      this.audio.Play("launcherPop", { position: muzzle.clone(), volume: 0.98, priority: true });
    }
    if (this.vfx) {
      const puffDir = new THREE.Vector3(-Math.sin(this.player.yaw) * 0.7, 0.72, -Math.cos(this.player.yaw) * 0.7).normalize();
      this.vfx.MuzzleFlash?.(muzzle, puffDir, { scale: 1.9 });
      this.vfx.SmokePuff?.(muzzle, { radius: 1.35, life: 3.8, rise: 1.25, color: 0xdedbd0 });
    }

    // 同一墙垛连射 2 发后白烟暴露阵位 → 触发敌方反压警示（模式二 3 拍或 2 拍后半）
    if (this.shotsFromBay >= TYPE89_PLAYER_SPEC.smokeExposeShots && !this.exposedDanger) {
      this.exposedDanger = true;
      this.hud?.Hint?.(T("mortar.hint.smokeExposed"), 4.2);
      if (this.playerBeat === 3 || this.enemySquad.some((e) => e.soldier?.alive && e.soldier.weaponId === "Type89Launcher")) {
        this._TriggerCounterBatterySoon();
      }
    }

    if (this.shellsLeft <= 0 && !this.softEndAnnounced) {
      this.softEndAnnounced = true;
      this.hud?.Hint?.(T("mortar.hint.softEnd"), 4.5);
    }

    this.PaintPanel();
    return true;
  }

  _SpawnImpactSmokeColumn(impact) {
    if (!this.vfx || !impact) return;
    const groundY = this.battlefield?.GroundHeight?.(impact.x, impact.z) ?? impact.y ?? 0;
    const base = new THREE.Vector3(impact.x, groundY + 0.4, impact.z);
    // 1. 落地瞬间掀起三层渐高黄土碎砖烟柱（90–160 m 远一眼可见，便于读墙前/墙后遮挡）
    this.vfx.SmokePuff?.(base, { radius: 3.1, life: 6.5, rise: 2.8, color: 0xbda886 });
    this.vfx.SmokePuff?.(new THREE.Vector3(impact.x, groundY + 2.8, impact.z), { radius: 3.6, life: 9.0, rise: 3.2, color: 0x6f685e });
    this.vfx.SmokePuff?.(new THREE.Vector3(impact.x, groundY + 5.2, impact.z), { radius: 4.2, life: 11.5, rise: 3.4, color: 0x524c44 });
    // 2. 持久空间“烟钉子”：16 秒慢散灰黑烟柱，供玩家探头通过与地标的前后遮挡关系读距离
    if (typeof this.vfx.SmokeSource === "function") {
      const near = this.impactPlumes.find((p) => p.point.distanceTo(base) < 5.5);
      if (near) {
        near.until = this.time + TYPE89_THUMB_JUMP_SPEC.smokePlumeDurationS;
        return;
      }
      while (this.impactPlumes.length >= TYPE89_THUMB_JUMP_SPEC.maxSmokePlumes) {
        const old = this.impactPlumes.shift();
        this.vfx.RemoveSmokeSource?.(old.handle);
      }
      const handle = this.vfx.SmokeSource(base, {
        kind: "black",
        rate: 10,
        radius: 1.85,
        rise: 3.1,
        sizeStart: 2.2,
        sizeEnd: 8.6,
        life: 12.0,
        opacity: 0.68,
        turbulence: 0.38,
        colorA: IMPACT_SMOKE_A,
        colorB: IMPACT_SMOKE_B,
      });
      this.impactPlumes.push({ handle, point: base, until: this.time + TYPE89_THUMB_JUMP_SPEC.smokePlumeDurationS });
    }
  }

  _ClearImpactPlumes() {
    for (const p of this.impactPlumes) {
      this.vfx?.RemoveSmokeSource?.(p.handle);
    }
    this.impactPlumes.length = 0;
  }

  _StepPlayerShellTrails(dt) {
    if (!this.activePlayerShells.length) return;
    const liveSet = new Set(this.combat?.shells || []);
    for (let i = this.activePlayerShells.length - 1; i >= 0; i -= 1) {
      const entry = this.activePlayerShells[i];
      if (!liveSet.has(entry.shell)) {
        this.activePlayerShells.splice(i, 1);
        continue;
      }
      entry.trailAccum += dt;
      if (entry.trailAccum >= TYPE89_THUMB_JUMP_SPEC.trailIntervalS) {
        entry.trailAccum = 0;
        this.vfx?.SmokePuff?.(entry.shell.position, {
          radius: 0.28,
          life: 2.0,
          rise: 0.32,
          color: 0xe2dfd6,
        });
      }
    }
  }

  _StepImpactPlumes() {
    for (let i = this.impactPlumes.length - 1; i >= 0; i -= 1) {
      if (this.time >= this.impactPlumes[i].until) {
        this.vfx?.RemoveSmokeSource?.(this.impactPlumes[i].handle);
        this.impactPlumes.splice(i, 1);
      }
    }
  }

  _OnPlayerShellImpact(origin, impact, aliveBefore, lmgAliveBefore = 0) {
    this.inFlight = Math.max(0, this.inFlight - 1);
    const aliveAfter = this._AliveEnemyCount();
    const lmgAliveAfter = this._AliveLmgCount();
    const kills = Math.max(0, aliveBefore - aliveAfter);
    this.playerKills += kills;

    // 1. 持久空间烟柱 + 音速延迟远爆回响（先见掀土白烟，延迟 d/340 s 闻沉闷炸响）
    this._SpawnImpactSmokeColumn(impact);
    const distToPlayer = Math.hypot(impact.x - this.player.position.x, impact.z - this.player.position.z);
    if (this.audio && distToPlayer >= 30) {
      this.audio.Play("explosionFar", {
        position: impact.clone(),
        delay: distToPlayer / TYPE89_THUMB_JUMP_SPEC.soundSpeedMps,
        volume: 0.85,
        priority: true,
      });
    }

    // 2. “惊鸟出林”连锁反应：18–20 m 内的存活敌军被压制/震哑机枪并被迫翻出掩体乱窜暴露
    let flushedCount = 0;
    let lmgSilenced = lmgAliveAfter < lmgAliveBefore;
    const bounds = this.battlefield?.bounds || { minX: 4526, maxX: 4674, minZ: 4512, maxZ: 4718 };
    for (const entry of this.enemySquad) {
      const s = entry.soldier;
      if (!s?.alive) continue;
      const dx = s.position.x - impact.x;
      const dz = s.position.z - impact.z;
      const d = Math.hypot(dx, dz);
      if (d <= TYPE89_THUMB_JUMP_SPEC.suppressRadiusM) {
        this.ai.SuppressSoldier?.(s, d <= 10 ? 0.98 : 0.68);
        if (entry.role === "lmg") lmgSilenced = true;
        if (d <= TYPE89_THUMB_JUMP_SPEC.flushRadiusM && this.playerBeat !== 2) {
          const inv = d > 0.2 ? 1 / d : 1;
          const sideSign = ((s.id || 1) % 2 === 0 ? 1 : -1);
          const dirX = d > 0.2 ? dx * inv : sideSign;
          const dirZ = d > 0.2 ? dz * inv : -0.35;
          const fleeDist = 9 + (this.rnd() * 4);
          const fleeX = Clamp(s.position.x + dirX * fleeDist + (-dirZ) * sideSign * 3.5, bounds.minX + 6, bounds.maxX - 6);
          const fleeZ = Clamp(s.position.z + dirZ * fleeDist, bounds.minZ + 6, bounds.maxZ - 14);
          this.ai.OrderMoveTarget(s, fleeX, fleeZ, {
            radius: 2.2, defensive: false, holdFire: true, yaw: Math.PI,
          });
          flushedCount += 1;
        }
      }
    }

    // 找当前主要目标群中心，计算观察手校射修正
    const center = this._PrimaryEnemyClusterCenter();
    let scatteredNextName = "";
    let movedAfter = false;

    // 2 拍地隙小队遇袭：幸存者立刻受惊向下一个掩体跃进，逼玩家打提前量
    if (this.playerBeat === 2 && aliveAfter > 0 && center) {
      const dist = Math.hypot(impact.x - center.x, impact.z - center.z);
      if (dist <= 18) {
        const nextWp = this._AdvanceGullySquad();
        if (nextWp) {
          movedAfter = true;
          const lm = TYPE89_LANDMARKS.find((l) => l.id === nextWp.landmarkId);
          scatteredNextName = lm ? T(lm.nameKey) : "";
        }
      }
    }

    const report = EvaluateSpotterCorrection(origin, impact, center, {
      killsOnShot: kills,
      targetMovedAfter: movedAfter,
      flushedCount,
      lmgSilenced,
    });
    this.lastShotReport = report;
    this._SpotterSay(report.textKey, 4.8, {
      m: report.metersStep,
      next: scatteredNextName,
      k: Math.max(1, kills),
      n: Math.max(1, flushedCount),
    });

    // 1 拍机枪窝清空 → 自动推进到 2 拍地隙小队；2 拍清空 → 推进到 3 拍反压组
    if (this.mode === "playerStrike" && aliveAfter === 0) {
      if (this.playerBeat === 1 && this.shellsLeft > 0) {
        this.StartPlayerBeat(2);
      } else if (this.playerBeat === 2 && this.shellsLeft > 0) {
        this.StartPlayerBeat(3);
      }
    }
    // 打空最后一发且落地完 → 软收尾，自动收筒切回步枪
    if (this.shellsLeft <= 0 && this.inFlight === 0 && this.emplaced) {
      this.PackUp();
    }
    this.PaintPanel();
  }

  _AdvanceGullySquad() {
    const wps = TYPE89_PLAYER_BEATS.beat2GullySquad.waypoints;
    if (this.gullyWaypointIdx >= wps.length - 1) return null;
    this.gullyWaypointIdx += 1;
    this.gullyBoundTimer = 9.0;
    const wp = wps[this.gullyWaypointIdx];
    const offsets = TYPE89_PLAYER_BEATS.beat2GullySquad.offsets;
    let idx = 0;
    for (const entry of this.enemySquad) {
      if (!entry.soldier?.alive) continue;
      const [ox, oz] = offsets[idx % offsets.length];
      idx += 1;
      this.ai.OrderMoveTarget(entry.soldier, wp.x + ox, wp.z + oz, {
        radius: 2.2, defensive: false, holdFire: false, yaw: Math.PI,
      });
    }
    return wp;
  }

  _TriggerCounterBatterySoon() {
    for (const entry of this.enemySquad) {
      const s = entry.soldier;
      if (s?.alive && s.weaponId === "Type89Launcher") {
        this.ai.ConfigureMortarState(s, { mortarCooldownUntil: Math.min(s.mortarCooldownUntil || Infinity, this.time + 1.2) });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 敌军掷弹筒 AI 协同循环（模式一 & 联动 & 3 拍反压共用）
  // -------------------------------------------------------------------------

  _StepEnemyMortarAi(dt) {
    // 追踪玩家原地滞留时间与换坑
    const px = this.player.position.x, pz = this.player.position.z;
    const movedFromAnchor = Math.hypot(px - this.playerAnchorX, pz - this.playerAnchorZ);
    if (movedFromAnchor > 2.6) {
      this.playerAnchorX = px;
      this.playerAnchorZ = pz;
      this.playerStationaryS = 0;
    } else {
      this.playerStationaryS += dt;
    }

    // 1. 检查主射手生死与护卫接手（Step 1 核心机制）
    let activeGunner = null;
    let liveSpotters = 0;
    for (const entry of this.enemySquad) {
      const s = entry.soldier;
      if (!s) continue;
      if (s.alive) {
        if (s.weaponId === "Type89Launcher") activeGunner = s;
        else if (entry.role === "lmg" || entry.role === "guard" || entry.role === "assault") liveSpotters += 1;
      } else if (entry.alive) {
        entry.alive = false;
        if (s.weaponId === "Type89Launcher") {
          this.fallenLauncherPos = { x: s.position.x, z: s.position.z };
          this.fallenLauncherId = s.id;
          this.fallenLauncherAmmo = Math.max(2, s.mortarAmmo || 0);
          // 联动模式：敌掷弹筒手阵亡 → 立刻解锁玩家缴获反打！
          if (this.mode === "linked" && !this.linkedCaptured) {
            this.linkedCaptured = true;
            this.battlefield.SetPickupVisible?.(true);
            this.hud?.Hint?.(T("mortar.hint.linkedCapture"), 5.5);
            this.StartPlayerBeat(2);
            return;
          }
        }
      }
    }

    if (!activeGunner && this.fallenLauncherPos && this.fallenLauncherAmmo > 0 && this.mode === "enemyStrike") {
      if (!this.recoveringGuard || !this.recoveringGuard.alive) {
        const candidates = this.enemySquad.map((e) => e.soldier).filter((s) => s?.alive);
        const picked = PickMortarRecoveryGuard(this.fallenLauncherPos, this.fallenLauncherId, candidates);
        if (picked) {
          this.recoveringGuard = picked;
          this.ai.OrderMoveTarget(picked, this.fallenLauncherPos.x, this.fallenLauncherPos.z, {
            radius: MORTAR_TACTICS.recoverArriveM, defensive: false, holdFire: true,
          });
          this.hud?.Hint?.(T("mortar.hint.enemyRecover"), 3.6);
        }
      } else {
        const d = Math.hypot(
          this.recoveringGuard.position.x - this.fallenLauncherPos.x,
          this.recoveringGuard.position.z - this.fallenLauncherPos.z,
        );
        if (d <= MORTAR_TACTICS.recoverArriveM + 0.7) {
          this.ai.SwitchWeapon(this.recoveringGuard, "Type89Launcher", {
            mortarAmmo: this.fallenLauncherAmmo, backupWeapon: "Type38",
          });
          this.ai.ConfigureMortarState(this.recoveringGuard, {
            mortarBracketCount: 0,
            mortarCooldownUntil: this.time + 2.4,
          });
          activeGunner = this.recoveringGuard;
          this.recoveringGuard = null;
          this.fallenLauncherPos = null;
        }
      }
    }

    if (!activeGunner) return;

    // 观察链路失明提醒（正面轻机枪与步枪兵全灭）
    const hasSpotters = liveSpotters > 0;
    if (!hasSpotters && !this.enemyBlindNotified && this.enemySquad.length > 1) {
      this.enemyBlindNotified = true;
      this.hud?.Hint?.(T("mortar.hint.enemyBlind"), 3.8);
    }

    const allies = this.enemySquad
      .map((e) => e.soldier)
      .filter((s) => s?.alive && s.id !== activeGunner.id);

    const decision = EvaluateEnemyMortarShot(
      activeGunner,
      {
        x: px,
        z: pz,
        stationaryS: this.playerStationaryS,
        hasSpotters,
        time: this.time,
      },
      { allies, rnd: this.rnd },
    );

    if (decision.stow) {
      const backup = activeGunner.mortarBackupWeapon || "Type38";
      this.ai.SwitchWeapon(activeGunner, backup);
      this.ai.ConfigureRangeTarget(activeGunner, {
        holdZone: { id: `Stow_${activeGunner.id}`, x: activeGunner.position.x, z: activeGunner.position.z, radius: 6 },
        defensive: false,
        holdFire: false,
      });
      if (!this.enemyStowNotified) {
        this.enemyStowNotified = true;
        this.hud?.Hint?.(T("mortar.hint.enemyStow"), 3.8);
      }
      return;
    }

    if (decision.bracketReset && !this.enemyResetNotified) {
      this.enemyResetNotified = true;
      this.hud?.Hint?.(T("mortar.hint.enemyReset"), 3.5);
    } else if (!decision.bracketReset) {
      this.enemyResetNotified = false;
    }

    if (decision.fire && decision.target) {
      this.enemyLastBracketPos = { x: decision.target.x, y: this.battlefield?.GroundHeight?.(decision.target.x, decision.target.z) ?? 0, z: decision.target.z };
      this.enemyLastBracketRadius = decision.spreadRadiusM;
      this.ai.ConfigureMortarState(activeGunner, {
        mortarBracketCount: decision.nextBracketCount,
        mortarLastTargetX: px,
        mortarLastTargetZ: pz,
        mortarCooldownUntil: this.time + decision.nextCooldownS,
      });
      this.ai.FireType89Mortar(activeGunner, this.enemyLastBracketPos, {
        flight: decision.flightS,
        warn: true,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 主帧更新、提示条与取证口
  // -------------------------------------------------------------------------

  Update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    this.time += dt;

    if (this.invincible && this.player) {
      this.player.health = Math.max(this.player.health, 100);
      this.player.bleeding = false;
    }

    if (this.fireCooldown > 0) this.fireCooldown = Math.max(0, this.fireCooldown - dt);
    if (this.recoil > 0) this.recoil = Math.max(0, this.recoil - dt * 4.5);

    const peekTarget = this.emplaced && (this.peeking || this.thumbMode) ? 1 : 0;
    this.peekBlend += (peekTarget - this.peekBlend) * Math.min(1, dt * TYPE89_PLAYER_SPEC.peekSpeed);

    const raiseTarget = this.thumbMode ? 1 : 0;
    this.thumbRaiseBlend += (raiseTarget - this.thumbRaiseBlend) * Math.min(1, dt * 12);
    const eyeTarget = this.thumbMode && this.thumbEye === "left" ? 1 : 0;
    this.thumbEyeBlend += (eyeTarget - this.thumbEyeBlend) * Math.min(1, dt * TYPE89_THUMB_JUMP_SPEC.eyeSwitchSpeed);

    this._StepPlayerShellTrails(dt);
    this._StepImpactPlumes();
    this._StepTutorialGuide(dt);
    if (this.thumbMode) this.lab?.UpdateThumbOverlay?.(this.State());

    // 同步博物馆级八九式 3D 模型姿态（墙垛位限前向射界，空地 360° 自由架设）
    if (this.emplaced) {
      if (this.activeBayId) this.player.yaw = Clamp(this.player.yaw, -1.14, 1.14);
      const pos = this.emplacedPos || this._BayById(this.activeBayId);
      const gy = this.battlefield?.GroundHeight?.(pos.x, pos.z) ?? 0;
      const q = QuantizeKnobRange(this.knobRangeM);
      const fwdX = -Math.sin(this.player.yaw), fwdZ = -Math.cos(this.player.yaw);
      const rightX = Math.cos(this.player.yaw), rightZ = -Math.sin(this.player.yaw);
      this.battlefield.UpdateEmplacedPose?.({
        visible: true,
        x: pos.x + fwdX * 0.42 + rightX * 0.04,
        y: gy + 0.54,
        z: pos.z + fwdZ * 0.42 + rightZ * 0.04,
        yaw: this.player.yaw,
        knobTurns: q.knobTurns,
        knobFrac: q.frac,
        recoil: this.recoil,
      });
    }

    // 2 拍地隙小队定时推进跃进（即使玩家一直不开火，小队也会逐步前压）
    if (this.mode !== "enemyStrike" && this.playerBeat === 2 && this._AliveEnemyCount() > 0) {
      this.gullyBoundTimer -= dt;
      if (this.gullyBoundTimer <= 0) {
        this._AdvanceGullySquad();
      }
    }

    // 敌军火力点定期冒出一点硝烟线索（方便无小地图玩家通过视觉侦察盲区目标）
    this.smokeTimer -= dt;
    if (this.smokeTimer <= 0) {
      this.smokeTimer = 2.6;
      for (const entry of this.enemySquad) {
        const s = entry.soldier;
        if (!s?.alive) continue;
        if (entry.role === "lmg" || s.weaponId === "Type89Launcher") {
          const p = new THREE.Vector3(s.position.x, s.position.y + 1.05, s.position.z);
          this.vfx?.SmokePuff?.(p, { radius: 1.05, life: 3.0, rise: 1.45, color: 0xd5d2c8 });
        }
      }
    }

    this._StepEnemyMortarAi(dt);

    // 可选调试环（默认关，只在左侧面板打开「调试透视」才画）
    let playerLand = null;
    if (this.debugOverlay && this.emplaced) {
      const pos = this.emplacedPos || this._BayById(this.activeBayId);
      const gy = this.battlefield?.GroundHeight?.(pos.x, pos.z) ?? 0;
      const traj = SolveType89Trajectory({ x: pos.x, y: gy + 0.88, z: pos.z }, this.player.yaw, this.knobRangeM, {
        groundAt: (x, z) => this.battlefield?.GroundHeight?.(x, z) ?? 0,
      });
      playerLand = traj.land;
    }
    this.battlefield.UpdateDebugOverlay?.({
      show: this.debugOverlay,
      playerLand,
      enemyBracket: this.enemyLastBracketPos ? { ...this.enemyLastBracketPos, radiusM: this.enemyLastBracketRadius } : null,
    });

    this.paintAccum += dt;
    if (this.paintAccum >= 0.16) {
      this.paintAccum = 0;
      this.PaintPanel();
    }
  }

  ActionPrompts() {
    if (this.thumbMode) {
      if (this.thumbPhase === "align") {
        return [
          { keys: "LMB", label: T("mortar.thumb.promptSwitch") },
          { keys: "V", label: T("mortar.thumb.promptExit") },
        ];
      }
      return [
        { keys: "W/S", label: T("mortar.thumb.promptSpan") },
        { keys: "RMB", label: T("mortar.thumb.promptBlink") },
        { keys: "LMB", label: T("mortar.thumb.promptConfirm", { m: EstimateRangeFromThumbSpan(this.thumbSpanM).rangeM }) },
        { keys: "V", label: T("mortar.thumb.promptExit") },
      ];
    }
    if (this.mode === "enemyStrike") {
      return [{ keys: "V", label: T("mortar.prompt.thumb") }];
    }
    if (this.mode === "linked" && !this.linkedCaptured) {
      return [{ keys: "V", label: T("mortar.prompt.thumb") }];
    }
    if (this.emplaced) {
      return [
        { keys: "LMB", label: T("mortar.prompt.fire", { shells: this.shellsLeft }) },
        { keys: "V", label: T("mortar.prompt.thumb") },
        { keys: "RMB", label: T("mortar.prompt.peek") },
        { keys: "W/S", label: T("mortar.prompt.knob") },
        { keys: "F", label: T("mortar.prompt.pack") },
      ];
    }
    const distPickup = Math.hypot(
      this.player.position.x - TYPE89_PICKUP_ANCHOR.x,
      this.player.position.z - TYPE89_PICKUP_ANCHOR.z,
    );
    if (!this.carrying && distPickup <= TYPE89_PLAYER_SPEC.pickupRadiusM) {
      return [
        { keys: "F", label: T("mortar.prompt.pickup") },
        { keys: "V", label: T("mortar.prompt.thumb") },
      ];
    }
    const bay = this._NearestBay();
    if (bay && this.shellsLeft > 0) {
      return [
        { keys: "F", label: T("mortar.prompt.emplace", { bay: T(bay.labelKey), shells: this.shellsLeft }) },
        { keys: "V", label: T("mortar.prompt.thumb") },
      ];
    }
    if (this.carrying && this.shellsLeft > 0) {
      const label = this.rangedLock?.active
        ? T("mortar.prompt.emplaceRanged", { m: this.rangedLock.rangeM, shells: this.shellsLeft })
        : T("mortar.prompt.emplaceGround", { shells: this.shellsLeft });
      return [
        { keys: "F", label },
        { keys: "V", label: T("mortar.prompt.thumb") },
      ];
    }
    return [{ keys: "V", label: T("mortar.prompt.thumb") }];
  }

  UpdatePanel() {
    this.PaintPanel();
  }

  PaintPanel() {
    this.lab?.Update(this.State());
  }

  _SpotterSay(key, seconds = 4.6, params = {}) {
    this.hud?.Say?.(T("mortar.speaker.spotter"), T(key, params), seconds);
  }

  _AliveEnemyCount() {
    let n = 0;
    for (const e of this.enemySquad) if (e.soldier?.alive) n += 1;
    return n;
  }

  _RangedLockBearingDiffDeg() {
    if (!this.rangedLock?.active || !this.player) return null;
    let diff = this.player.yaw - this.rangedLock.yawRad;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    return diff * (180 / Math.PI);
  }

  _IsRangedLockAligned() {
    const deg = this._RangedLockBearingDiffDeg();
    return deg !== null && Math.abs(deg) <= 4.5 && Math.abs(this.knobRangeM - this.rangedLock.rangeM) <= 10;
  }

  _AliveLmgCount() {
    let n = 0;
    for (const e of this.enemySquad) if (e.soldier?.alive && e.role === "lmg") n += 1;
    return n;
  }

  _PrimaryEnemyClusterCenter() {
    let sx = 0, sz = 0, n = 0;
    for (const e of this.enemySquad) {
      if (!e.soldier?.alive) continue;
      sx += e.soldier.position.x;
      sz += e.soldier.position.z;
      n += 1;
    }
    if (!n) return null;
    return { x: sx / n, z: sz / n };
  }

  State() {
    let enemyStatus = "off";
    let enemyMortarAmmo = 0;
    let enemyBracket = 0;
    let enemyHasSpotters = false;
    let anyAlive = false;
    let hasGunner = false;
    for (const e of this.enemySquad) {
      const s = e.soldier;
      if (!s?.alive) continue;
      anyAlive = true;
      if (s.weaponId === "Type89Launcher") {
        hasGunner = true;
        enemyMortarAmmo = s.mortarAmmo || 0;
        enemyBracket = s.mortarBracketCount || 0;
      } else {
        enemyHasSpotters = true;
      }
    }
    if (hasGunner) enemyStatus = "active";
    else if (this.recoveringGuard?.alive) enemyStatus = "recover";
    else if (this.enemyStowNotified && anyAlive) enemyStatus = "stowed";
    else if (this.enemySquad.length > 0 && !anyAlive) enemyStatus = "dead";

    return {
      menu: !!this.state?.menu,
      mode: this.mode,
      enemyPreset: this.enemyPreset,
      gaugeMode: this.gaugeMode,
      debugOverlay: this.debugOverlay,
      invincible: this.invincible,
      playerBeat: this.playerBeat,
      carrying: this.carrying,
      emplaced: this.emplaced,
      activeBayId: this.activeBayId,
      shellsLeft: this.shellsLeft,
      knob: QuantizeKnobRange(this.knobRangeM),
      fireCooldown: this.fireCooldown,
      inFlight: this.inFlight,
      peeking: this.peeking,
      exposedDanger: this.exposedDanger,
      playerKills: this.playerKills,
      playerShotsFired: this.playerShotsFired,
      lastShotReport: this.lastShotReport,
      aliveEnemies: this._AliveEnemyCount(),
      enemyStatus,
      enemyMortarAmmo,
      enemyBracket,
      enemyHasSpotters,
      thumb: {
        active: this.thumbMode,
        phase: this.thumbPhase,
        eye: this.thumbEye,
        spanM: this.thumbSpanM,
        estRangeM: EstimateRangeFromThumbSpan(this.thumbSpanM).rangeM,
        trueDistM: Number.isFinite(this.thumbTrueDistM) ? Math.round(this.thumbTrueDistM) : null,
        screen: this.thumbScreen,
        lastEstimate: this.lastThumbEstimate,
        lock: this.rangedLock?.active ? {
          rangeM: this.rangedLock.rangeM,
          frac: this.rangedLock.frac,
          bearingDiffDeg: this._RangedLockBearingDiffDeg(),
          aligned: this._IsRangedLockAligned(),
        } : null,
      },
      impactPlumeCount: this.impactPlumes.length,
      guide: {
        active: this.guideActive && this.guideStep > 0 && this.mode === "playerStrike",
        step: this.guideStep,
        firedInStep: this.playerShotsFired > this.guideShotsBase,
        seenImpact: this.guideSeenImpact,
        evalText: this.guideEvalText,
      },
    };
  }

  Dispose() {
    window.removeEventListener("wheel", this._onWheel);
    window.removeEventListener("mousedown", this._onMouseDown);
    window.removeEventListener("mouseup", this._onMouseUp);
    window.removeEventListener("keydown", this._onKeyDown);
    this.hud?.SetMissionGuide?.(null);
    this.ToggleThumbJump(false);
    this._ClearImpactPlumes();
    this.activePlayerShells.length = 0;
    this.PackUp({ silent: true });
    this._ClearEnemies();
    if (this.spotter) {
      this.ai.Remove(this.spotter);
      this.spotter = null;
    }
    this.lab?.Dispose();
    this.lab = null;
  }
}

export default Type89MortarRange;
