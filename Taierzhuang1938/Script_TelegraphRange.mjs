// 王铭章绝笔电报发报玩法测试场运行时（?telegraph=1）：
//   · 进场直接置身 1938 年 3 月 17 日午后滕县城内临时师部电台桌前（可随时 E/WASD 起身巡视师部、
//     查看旁侧弹药箱上前两封电报底稿，走回桌前按 F 继续发报，进度原样保留）；
//   · 亲手按 Space / 左键 / J 按压 3D 黄铜电键：短点发「·」、长按发「—」，
//     同步驱动 720 Hz 军用无线电实时侧音（直连 audio.sfxBus，遵守全局静音与耳鸣低通）、
//     实录黄铜按键点击音、50 Hz 电台电流底噪、3D 压杆与触点火花、毫安表实跳指针及真实第一人称蒙皮双臂；
//   · 炮击近爆触发真实 Combat.BlastFeedback 震屏/耳鸣/房梁落灰并震松电台电源接头，
//     按电键空响无效，须按住 F/R 1.2 秒推紧接头恢复供电后敲完「以报国家，以报知遇。职王铭章叩铣」。
//
// 工程纪律：全部玩家可见 UI 走 T("telegraphLab.*")；零裸 PointLight（簇光走 lights.AddFire）；
// 确定性随机 Mulberry32；士兵字段写入一律经由主人 Script_Ai 公开方法。

import * as THREE from "three";
import { T } from "./Script_Text.mjs";
import { Mulberry32, Clamp, Clamp01 } from "./Script_Noise.mjs";
import {
  TELEGRAPH_RANGE_SPAWN,
  TELEGRAPH_ANCHORS,
  TELEGRAPH_TIMING,
  TELEGRAPH_KEYING_MODES,
  TELEGRAPH_TEXT_PRESETS,
  TELEGRAPH_ERROR_POLICIES,
} from "./Data_TelegraphRange.mjs";
import { TelegraphKeySession, STROKE_DAH } from "./Script_TelegraphKeyRules.mjs";
import { TelegraphRangeLab } from "./Script_TelegraphRangeLab.mjs";

export class TelegraphRange {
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
    this.lights = host.ctx?.lights || null;
    this.CanUse = host.CanUse;
    this.SetViewmodelHidden = host.SetViewmodelHidden;

    this.rnd = Mulberry32(19380317);
    this.time = 0;

    // 玩家姿势与自由浏览态（默认入座直面电键，可随时起身看师部和前两封底稿）
    this.seated = true;
    this.seatBlend = 1;
    this.seatLookYaw = 0;
    this.seatLookPitch = -0.34;
    this.draftsOpen = false;
    this.showDoneOverlay = false;

    // 炮击、火花、音频、底噪状态
    this.shellShake = 0;
    this.ambientShellTimer = 6.0;
    this.humTimer = 0;
    this.humVoice = null;
    this.sidetoneNodes = null;
    this.burstFlashTimer = 0;

    // 簇光与窗外烟柱句柄（Dispose 时回收）
    this.lampLightHandle = null;
    this.yardFireLightHandle = null;
    this.yardSmokeHandle = null;

    // 师部室内人物（王铭章 + 通信参谋）
    this.wangNpc = null;
    this.staffNpc = null;

    // 规则层状态机
    this.session = new TelegraphKeySession({
      mode: "morse",
      preset: "full",
      errorPolicy: "forgiving",
      shellingEnabled: true,
      onEvent: (type, payload) => this._OnSessionEvent(type, payload),
    });

    // 绑定输入、初始化灯光/烟雾/人物/双臂/UI
    this.lab = new TelegraphRangeLab(this);
    this.battlefield.AttachTelegraphArmRig?.(host.actorFactory, host.library);
    this._InstallAtmosphere();
    this._SpawnHqOfficers();
    this._ResetPlayerAtDesk(true);
    this._BindInputs();

    // 开场静默一句史实定调对白提示
    this.hud?.Hint?.(T("telegraphLab.cue.open"), 5.5);

    this.api = this._BuildDebugApi();
    this.PaintPanel();
  }

  // -------------------------------------------------------------------------
  // 场景气氛：煤油灯簇光、窗外焦烟、师部人物（零裸 PointLight）
  // -------------------------------------------------------------------------

  _InstallAtmosphere() {
    if (this.lights?.AddFire) {
      const lPos = TELEGRAPH_ANCHORS.lamp;
      this.lampLightHandle = this.lights.AddFire(
        { x: lPos.x, y: lPos.y + 0.18, z: lPos.z },
        { intensity: 24.0, radius: 8.5, color: 0xffa64a, flicker: true, priority: 4 },
      );
      // 北窗外院落隐约火光
      this.yardFireLightHandle = this.lights.AddFire(
        { x: 4999.2, y: 1.5, z: 4986.2 },
        { intensity: 20.0, radius: 16.0, color: 0xff6b26, flicker: true, priority: 1 },
      );
    }

    if (typeof this.vfx?.SmokeSource === "function") {
      this.yardSmokeHandle = this.vfx.SmokeSource(
        new THREE.Vector3(4999.2, 0.8, 4985.5),
        { radius: 2.8, height: 14, rate: 0.75, color: 0x3b3630, rise: 1.8 },
      );
    }
  }

  _SpawnHqOfficers() {
    this._ClearOfficers();
    if (!this.ai?.Spawn) return;

    const wPos = TELEGRAPH_ANCHORS.wangMingzhang;
    const wang = this.ai.Spawn("nra", wPos.x, wPos.z, {
      archetype: "nraOfficer",
      squadId: "HqWangMingzhang",
      navPlacement: "authored",
    });
    if (wang) {
      this.ai.ConfigureRangeTarget(wang, {
        holdZone: { id: "HqWang", x: wPos.x, z: wPos.z, radius: 0.4 },
        defensive: false,
        holdFire: true,
        dummy: true,
        yaw: wPos.yawRad,
      });
      this.wangNpc = wang;
    }

    const sPos = TELEGRAPH_ANCHORS.staffOfficer;
    const staff = this.ai.Spawn("nra", sPos.x, sPos.z, {
      archetype: "nraOfficer",
      squadId: "HqStaffOfficer",
      navPlacement: "authored",
    });
    if (staff) {
      this.ai.ConfigureRangeTarget(staff, {
        holdZone: { id: "HqStaff", x: sPos.x, z: sPos.z, radius: 0.4 },
        defensive: false,
        holdFire: true,
        dummy: true,
        yaw: sPos.yawRad,
      });
      this.staffNpc = staff;
    }
  }

  _ClearOfficers() {
    if (this.wangNpc) { this.ai?.Remove?.(this.wangNpc); this.wangNpc = null; }
    if (this.staffNpc) { this.ai?.Remove?.(this.staffNpc); this.staffNpc = null; }
  }

  _ResetPlayerAtDesk(seated = true) {
    this.player?.Spawn?.(TELEGRAPH_RANGE_SPAWN.x, TELEGRAPH_RANGE_SPAWN.z, TELEGRAPH_RANGE_SPAWN.ry);
    this.seated = !!seated;
    this.seatBlend = this.seated ? 1 : 0;
    this.seatLookYaw = 0;
    this.seatLookPitch = -0.34;
    if (this.player) {
      this.player.yaw = 0;
      this.player.pitch = this.seated ? -0.34 : -0.14;
    }
    this.SetViewmodelHidden?.(this.seated);
  }

  // -------------------------------------------------------------------------
  // 输入绑定：Space / 左键 / J 实按电键；F / R 长按重接；E / WASD 起身；鼠标微转头
  // -------------------------------------------------------------------------

  _BindInputs() {
    this._onKeyDown = (event) => {
      if (event.repeat) return;
      if (!this.CanUse?.()) return;
      if (this.draftsOpen) {
        if (event.code === "KeyF" || event.code === "Escape") {
          event.preventDefault();
          this.SetDraftsOpen(false);
        }
        return;
      }

      if (this.seated && (event.code === "Space" || event.code === "KeyJ")) {
        event.preventDefault();
        this.PressTelegraphKey("keyboard");
        return;
      }

      if (this.session.phase === "broken" && (event.code === "KeyF" || event.code === "KeyR")) {
        if (this.seated || this._NearDesk()) {
          event.preventDefault();
          this.session.SetReconnectHolding(true);
          this.PaintPanel();
        }
        return;
      }

      if (this.seated && (event.code === "KeyE" || event.code === "KeyW" || event.code === "KeyS" || event.code === "KeyA" || event.code === "KeyD")) {
        event.preventDefault();
        this.SetSeated(false);
      }
    };

    this._onKeyUp = (event) => {
      if (event.code === "Space" || event.code === "KeyJ") {
        if (this.session.holdingKey) {
          event.preventDefault();
          this.ReleaseTelegraphKey("keyboard");
        }
      }
      if (event.code === "KeyF" || event.code === "KeyR") {
        if (this.session.reconnectHolding) {
          this.session.SetReconnectHolding(false);
          this.PaintPanel();
        }
      }
    };

    this._onMouseDown = (event) => {
      if (event.button !== 0) return;
      if (!this.CanUse?.() || this.draftsOpen || this.showDoneOverlay) return;
      if (!this.seated) return;
      // 如果鼠标未锁且点在面板上，面板已 stopPropagation；此处仅处理点在游戏画布上的按电键
      this.PressTelegraphKey("mouse");
    };

    this._onMouseUp = (event) => {
      if (event.button !== 0) return;
      if (this.session.holdingKey) {
        this.ReleaseTelegraphKey("mouse");
      }
    };

    this._onMouseMove = (event) => {
      if (!this.seated || !this.CanUse?.() || this.draftsOpen) return;
      if (!document.pointerLockElement) return;
      const sens = 0.0017;
      this.seatLookYaw = Clamp(this.seatLookYaw - event.movementX * sens, -0.68, 0.68);
      this.seatLookPitch = Clamp(this.seatLookPitch - event.movementY * sens, -0.74, 0.36);
    };

    this._onBlur = () => {
      if (this.session.holdingKey) this.ReleaseTelegraphKey("blur");
      if (this.session.reconnectHolding) this.session.SetReconnectHolding(false);
    };

    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("mousedown", this._onMouseDown);
    window.addEventListener("mouseup", this._onMouseUp);
    window.addEventListener("mousemove", this._onMouseMove);
    window.addEventListener("blur", this._onBlur);
  }

  OnKey(detail) {
    if (!detail || !this.CanUse?.()) return undefined;
    if (this.draftsOpen) {
      if (detail.down && !detail.repeat && (detail.code === "KeyF" || detail.code === "Escape")) {
        this.SetDraftsOpen(false);
        return true;
      }
      return true;
    }

    if (detail.code === "KeyF") {
      if (!detail.down) {
        if (this.session.reconnectHolding) this.session.SetReconnectHolding(false);
        return this.seated ? true : undefined;
      }
      if (detail.repeat) return true;
      // 断线状态在桌边按 F → 长按重接接头（不误切起身）
      if (this.session.phase === "broken" && (this.seated || this._NearDesk())) {
        this.session.SetReconnectHolding(true);
        return true;
      }
      // 站立状态靠近底稿箱 → 查看前两封底稿
      if (!this.seated && this._NearDrafts()) {
        this.SetDraftsOpen(true);
        return true;
      }
      // 站立状态靠近电台桌 → 坐回桌前继续发报
      if (!this.seated && this._NearDesk()) {
        this.SetSeated(true);
        return true;
      }
      return this.seated ? true : undefined;
    }

    if (this.seated && detail.code === "KeyR" && detail.down && !detail.repeat) {
      if (this.session.phase === "broken") {
        this.session.SetReconnectHolding(true);
        return true;
      }
      if (this.session.phase === "done") {
        this.Reset();
        return true;
      }
    }

    return undefined;
  }

  CapturesInput() {
    return !!(this.seated || this.draftsOpen);
  }

  // -------------------------------------------------------------------------
  // 音频：实时 720 Hz CW 无线电侧音 + 黄铜按键实录 + 50 Hz 电流底噪
  // -------------------------------------------------------------------------

  _StartSidetone() {
    this._StopSidetone();
    const ctx = this.audio?.ctx;
    const bus = this.audio?.sfxBus;
    if (!ctx || !bus || ctx.state !== "running") return;

    try {
      const now = ctx.currentTime;
      const mainOsc = ctx.createOscillator();
      mainOsc.type = "sine";
      mainOsc.frequency.setValueAtTime(TELEGRAPH_TIMING.sidetoneHz, now);

      const harmOsc = ctx.createOscillator();
      harmOsc.type = "triangle";
      harmOsc.frequency.setValueAtTime(TELEGRAPH_TIMING.sidetoneHz * 2, now);

      const harmGain = ctx.createGain();
      harmGain.gain.setValueAtTime(0.08, now);

      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(0.16, now + 0.006);

      mainOsc.connect(env);
      harmOsc.connect(harmGain);
      harmGain.connect(env);
      env.connect(bus);

      mainOsc.start(now);
      harmOsc.start(now);
      this.sidetoneNodes = { ctx, mainOsc, harmOsc, env };
    } catch {
      this.sidetoneNodes = null;
    }
  }

  _StopSidetone() {
    const n = this.sidetoneNodes;
    if (!n) return;
    this.sidetoneNodes = null;
    try {
      const now = n.ctx.currentTime;
      n.env.gain.cancelScheduledValues(now);
      n.env.gain.setValueAtTime(Math.max(0.0001, n.env.gain.value), now);
      n.env.gain.exponentialRampToValueAtTime(0.0001, now + 0.009);
      n.mainOsc.stop(now + 0.015);
      n.harmOsc.stop(now + 0.015);
    } catch { /* ignore stopped node */ }
  }

  _PlayTonePulse(freqHz, durationS, peakGain = 0.13) {
    const ctx = this.audio?.ctx;
    const bus = this.audio?.sfxBus;
    if (!ctx || !bus || ctx.state !== "running") return;
    try {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = freqHz < 300 ? "sawtooth" : "sine";
      osc.frequency.setValueAtTime(freqHz, now);
      const lp = ctx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.setValueAtTime(freqHz < 300 ? 680 : 2200, now);
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peakGain, now + 0.006);
      env.gain.setValueAtTime(peakGain, now + Math.max(0.012, durationS - 0.014));
      env.gain.exponentialRampToValueAtTime(0.0001, now + durationS);
      osc.connect(lp).connect(env).connect(bus);
      osc.start(now);
      osc.stop(now + durationS + 0.01);
    } catch { /* audio unavailable */ }
  }

  _PlayBrassClick(volume = 0.78) {
    const k = TELEGRAPH_ANCHORS.key;
    this.audio?.Play?.("telegraphKey", { position: { x: k.x, y: k.y, z: k.z }, volume });
  }

  _EnsureHum(step) {
    if (this.session.phase === "broken" || this.session.phase === "done") {
      this._StopHum();
      return;
    }
    this.humTimer -= step;
    if (this.humTimer > 0) return;
    this.humTimer = 5.5;
    const r = TELEGRAPH_ANCHORS.radio;
    this.humVoice = this.audio?.Play?.("telegraphHum", {
      position: { x: r.x, y: r.y, z: r.z },
      volume: 0.28,
    }) || null;
  }

  _StopHum() {
    if (this.humVoice) {
      this.audio?.StopVoice?.(this.humVoice);
      this.humVoice = null;
    }
    this.humTimer = 0;
  }

  // -------------------------------------------------------------------------
  // 发报动作与事件响应
  // -------------------------------------------------------------------------

  PressTelegraphKey(source = "player") {
    if (!this.seated && !this._NearDesk()) return { accepted: false, reason: "tooFar" };
    const res = this.session.KeyDown(source);
    if (res.deadClick) {
      // 断线时按电键：只发一声空洞的黄铜机械响，没有无线电侧音
      this._PlayBrassClick(0.38);
      this.hud?.Hint?.(T("telegraphLab.paper.brokenTitle"), 2.0);
      this.PaintPanel();
      return res;
    }
    if (!res.accepted) return res;

    this._PlayBrassClick(0.80);
    if (res.reason === "holdStart") {
      this._StartSidetone();
    } else if (res.reason === "burst") {
      this.burstFlashTimer = 0.14;
      this._PlayTonePulse(TELEGRAPH_TIMING.sidetoneHz, 0.09, 0.12);
    }
    this.PaintPanel();
    return res;
  }

  ReleaseTelegraphKey(source = "player", forcedDurationS = null) {
    this._StopSidetone();
    const res = this.session.KeyUp(source, forcedDurationS);
    this.PaintPanel();
    return res;
  }

  _OnSessionEvent(type, payload) {
    if (type === "burstDit" && payload.index !== 0) {
      this._PlayBrassClick(0.74);
      this.burstFlashTimer = 0.11;
      this._PlayTonePulse(TELEGRAPH_TIMING.sidetoneHz, 0.08, 0.11);
    } else if (type === "strokeMismatch") {
      this._PlayTonePulse(TELEGRAPH_TIMING.errorToneHz, 0.12, 0.14);
    } else if (type === "segmentDone") {
      // 每完成一段绝笔文字，略加远处炮火低鸣并播参谋提示
      if (this.session.shellingEnabled && payload.completedSegments < payload.totalSegments) {
        this._TriggerDistantShell(0.55);
      }
      if (payload.completedSegments < payload.totalSegments) {
        const nextSeg = this.session.CurrentSegment;
        if (nextSeg?.staffCue) this.hud?.Hint?.(nextSeg.staffCue, 3.2);
      }
    } else if (type === "wireBreak") {
      this._StopSidetone();
      this._StopHum();
      this._TriggerCloseShellStrike();
      this.hud?.Hint?.(T("telegraphLab.cue.break"), 4.5);
    } else if (type === "wireReconnect") {
      this._PlayBrassClick(0.85);
      this._PlayTonePulse(520, 0.07, 0.10);
      this.humTimer = 0; // 立刻恢复电流低鸣
      this.hud?.Hint?.(T("telegraphLab.paper.reconnected"), 3.2);
    } else if (type === "complete") {
      this._StopSidetone();
      this._StopHum();
      this._PlayTonePulse(TELEGRAPH_TIMING.sidetoneHz, 0.22, 0.12);
      this.showDoneOverlay = true;
      this.hud?.Hint?.(`${T("telegraphLab.cue.done1")} / ${T("telegraphLab.cue.done2")}`, 6.0);
    }
    this.PaintPanel();
  }

  /** 近爆炮击：触发通用 Combat.BlastFeedback + 院外闪光 + 室内房梁落灰。 */
  _TriggerCloseShellStrike() {
    const p = TELEGRAPH_ANCHORS.shellNearYard;
    this.shellShake = 1.0;
    this.combat?.BlastFeedback?.(new THREE.Vector3(p.x, p.y, p.z), 18, "artillery");
    this.lights?.FlashExplosion?.(p, { intensity: 72, radius: 28, duration: 0.65 });
    this._SpawnCeilingDust(5);
  }

  _TriggerDistantShell(strength = 0.45) {
    const p = this.rnd() > 0.5 ? TELEGRAPH_ANCHORS.shellFarEast : TELEGRAPH_ANCHORS.shellFarWest;
    this.shellShake = Math.max(this.shellShake, strength * 0.65);
    this.combat?.BlastFeedback?.(new THREE.Vector3(p.x, p.y, p.z), 12, "artillery");
    this.lights?.FlashExplosion?.(p, { intensity: 36, radius: 20, duration: 0.48 });
    this._SpawnCeilingDust(2);
  }

  _SpawnCeilingDust(count = 3) {
    if (!this.vfx?.SmokePuff) return;
    for (let i = 0; i < count; i += 1) {
      const dx = (this.rnd() - 0.5) * 2.2;
      const dz = (this.rnd() - 0.5) * 1.4;
      this.vfx.SmokePuff(
        new THREE.Vector3(5000.0 + dx, 2.75, 4999.3 + dz),
        { radius: 0.72 + this.rnd() * 0.45, life: 2.8 + this.rnd() * 1.4, rise: -0.32, color: 0xb9ae99 },
      );
    }
  }

  // -------------------------------------------------------------------------
  // 空间与姿势控制
  // -------------------------------------------------------------------------

  _NearDesk() {
    if (!this.player?.position) return true;
    const d = TELEGRAPH_ANCHORS.desk;
    return Math.hypot(this.player.position.x - d.x, this.player.position.z - d.z) <= TELEGRAPH_TIMING.deskInteractRadiusM;
  }

  _NearDrafts() {
    if (!this.player?.position) return false;
    const d = TELEGRAPH_ANCHORS.drafts;
    return Math.hypot(this.player.position.x - d.x, this.player.position.z - d.z) <= TELEGRAPH_TIMING.draftInteractRadiusM;
  }

  SetSeated(on) {
    const next = !!on;
    if (next === this.seated) return this.seated;
    if (!next && this.session.holdingKey) this.ReleaseTelegraphKey("stand");
    if (!next && this.session.reconnectHolding) this.session.SetReconnectHolding(false);
    this.seated = next;
    this.draftsOpen = false;
    if (!next) this.showDoneOverlay = false;
    if (next) {
      this.seatLookYaw = 0;
      this.seatLookPitch = -0.34;
      this.player?.Spawn?.(TELEGRAPH_RANGE_SPAWN.x, TELEGRAPH_RANGE_SPAWN.z, 0);
      this.SetViewmodelHidden?.(true);
    } else {
      this.player?.Spawn?.(TELEGRAPH_RANGE_SPAWN.x, TELEGRAPH_RANGE_SPAWN.z + 0.52, 0);
      if (this.player) {
        this.player.yaw = 0;
        this.player.pitch = -0.08;
      }
      this.SetViewmodelHidden?.(false);
      if (this.camera && Math.abs(this.camera.fov - 70) > 0.1) {
        this.camera.fov = 70;
        this.camera.updateProjectionMatrix();
      }
    }
    this.PaintPanel();
    return this.seated;
  }

  ToggleSeated() {
    return this.SetSeated(!this.seated);
  }

  SetDraftsOpen(open) {
    this.draftsOpen = !!open;
    if (this.draftsOpen) this.showDoneOverlay = false;
    this.PaintPanel();
    return this.draftsOpen;
  }

  DismissDoneOverlay() {
    this.showDoneOverlay = false;
    this.PaintPanel();
  }

  // -------------------------------------------------------------------------
  // 面板与调试参数切换
  // -------------------------------------------------------------------------

  SetMode(mode) {
    if (!TELEGRAPH_KEYING_MODES.includes(mode)) return this.session.mode;
    this._StopSidetone();
    this.showDoneOverlay = false;
    this.session.Begin({ mode });
    this.PaintPanel();
    return this.session.mode;
  }

  SetPreset(preset) {
    if (!TELEGRAPH_TEXT_PRESETS.includes(preset)) return this.session.preset;
    this._StopSidetone();
    this.showDoneOverlay = false;
    this.session.Begin({ preset });
    this.PaintPanel();
    return this.session.preset;
  }

  SetErrorPolicy(policy) {
    if (!TELEGRAPH_ERROR_POLICIES.includes(policy)) return this.session.errorPolicy;
    this.session.errorPolicy = policy;
    this.PaintPanel();
    return this.session.errorPolicy;
  }

  SetShellingEnabled(on) {
    const next = on === undefined ? !this.session.shellingEnabled : !!on;
    this.session.shellingEnabled = next;
    this.PaintPanel();
    return next;
  }

  TriggerDisconnect(reason = "manual") {
    return this.session.ForceDisconnect(reason);
  }

  Reset() {
    this._StopSidetone();
    this._StopHum();
    this.showDoneOverlay = false;
    this.draftsOpen = false;
    this.shellShake = 0;
    this.session.Begin({});
    this._ResetPlayerAtDesk(true);
    this.hud?.Hint?.(T("telegraphLab.cue.open"), 4.2);
    this.PaintPanel();
    return true;
  }

  // -------------------------------------------------------------------------
  // 相机、帧更新与原生底部操作提示
  // -------------------------------------------------------------------------

  ApplyCamera(camera) {
    if (!camera) return false;
    if (!this.seated) {
      this.battlefield.UpdateArmRig?.(camera, { seated: false });
      return false;
    }
    const eye = TELEGRAPH_ANCHORS.seatEye;
    // 炮击微震叠加在坐姿视角上（不过度晕眩，保留电键清晰可读）
    const shakeX = this.shellShake > 0.01 ? Math.sin(this.time * 43) * 0.016 * this.shellShake : 0;
    const shakeY = this.shellShake > 0.01 ? Math.cos(this.time * 51) * 0.014 * this.shellShake : 0;
    // 断线重接时视角自然微向左倾看电源接头
    const plugGlance = this.session.phase === "broken" && this.session.reconnectHolding ? 0.24 : 0;

    camera.position.set(eye.x + shakeX, eye.y + shakeY, eye.z);
    camera.rotation.order = "YXZ";
    camera.rotation.set(this.seatLookPitch, this.seatLookYaw + plugGlance, shakeX * 0.8);

    const targetFov = 62;
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }
    const v = this.session.View();
    this.battlefield.UpdateArmRig?.(camera, {
      seated: true,
      keyDown: v.holdingKey || this.burstFlashTimer > 0,
      broken: v.broken,
      reconnectHolding: v.reconnectHolding,
      reconnectProgress: v.reconnectProgress,
      dt: 1 / 60,
    });
    return true;
  }

  Update(dt) {
    const step = Clamp(Number(dt) || 0, 0, 0.1);
    this.time += step;
    this.shellShake = Math.max(0, this.shellShake - step * 1.15);
    this.burstFlashTimer = Math.max(0, this.burstFlashTimer - step);

    // 推进发报规则层
    const view = this.session.Update(step);

    // 维持 50 Hz 发报机电流底噪
    this._EnsureHum(step);

    // 炮击环境压迫：随着报段推进间隔缩短，窗外落炮、房梁落灰
    if (this.session.shellingEnabled && this.session.phase !== "done") {
      const intensity = view.currentSegment?.shellIntensity ?? 0.3;
      this.ambientShellTimer -= step * (0.7 + intensity * 0.85);
      if (this.ambientShellTimer <= 0) {
        const span = TELEGRAPH_TIMING.ambientShellIntervalMaxS - TELEGRAPH_TIMING.ambientShellIntervalMinS;
        this.ambientShellTimer = TELEGRAPH_TIMING.ambientShellIntervalMinS + this.rnd() * span;
        this._TriggerDistantShell(0.35 + intensity * 0.45);
      }
    }

    // 若构造瞬间第一人称手臂尚未预热完，补挂一次真实蒙皮双臂
    if (!this.battlefield.armRig && this.host.actorFactory?.riggedAssets) {
      this.battlefield.AttachTelegraphArmRig?.(this.host.actorFactory, this.host.library);
    }

    // 同步 3D 电键、电子管、毫安表、可松脱插头、报码纸画布与真实蒙皮第一人称双臂
    const keyVisualDown = view.holdingKey || this.burstFlashTimer > 0;
    this.battlefield.UpdateStationVisuals?.(step, {
      time: this.time,
      seated: this.seated,
      camera: this.camera,
      keyDown: keyVisualDown,
      powered: !view.broken,
      broken: view.broken,
      reconnectHolding: view.reconnectHolding,
      reconnectProgress: view.reconnectProgress,
      shellShake: this.shellShake,
      view,
    });

    // 若按住电键或重接中，每帧顺滑刷新进度条
    if (view.holdingKey || view.reconnectHolding || view.broken || view.errorFlashS > 0) {
      this.PaintPanel();
    }
  }

  ActionPrompts() {
    if (this.draftsOpen) {
      return [{ key: "F / Esc", label: T("telegraphLab.draft.close") }];
    }
    const v = this.session.View();
    const out = [];

    if (v.broken) {
      out.push({ key: "F / R", label: T("telegraphLab.prompt.reconnect"), urgent: true });
    } else if (v.done) {
      out.push({ key: "R", label: T("telegraphLab.prompt.replay") });
    } else if (this.seated) {
      if (v.mode === "tapGroup") {
        out.push({ key: "Space / LMB", label: T("telegraphLab.prompt.keyGroup") });
      } else {
        out.push({
          key: "Space / LMB",
          label: v.expectedSymbol === STROKE_DAH
            ? T("telegraphLab.prompt.keyDah")
            : T("telegraphLab.prompt.keyDit"),
        });
      }
    } else {
      if (this._NearDrafts()) out.push({ key: "F", label: T("telegraphLab.prompt.drafts") });
      if (this._NearDesk()) out.push({ key: "F", label: T("telegraphLab.prompt.sit") });
    }

    if (this.seated) out.push({ key: "E / WASD", label: T("telegraphLab.prompt.stand") });
    out.push({ key: "Alt", label: T("telegraphLab.prompt.panel") });
    return out;
  }

  UpdatePanel() {
    this.PaintPanel();
  }

  PaintPanel() {
    this.lab?.Update({
      menu: !!this.state?.menu,
      seated: this.seated,
      draftsOpen: this.draftsOpen,
      showDoneOverlay: this.showDoneOverlay,
      view: this.session.View(),
    });
  }

  // -------------------------------------------------------------------------
  // Debug / 自动化验收取证口（window.Tengxian.Debug.TelegraphRange）
  // -------------------------------------------------------------------------

  _BuildDebugApi() {
    return {
      State: () => ({
        seated: this.seated,
        draftsOpen: this.draftsOpen,
        showDoneOverlay: this.showDoneOverlay,
        shellShake: this.shellShake,
        hasArmRig: !!this.battlefield.armRig,
        hasOfficers: !!this.wangNpc && !!this.staffNpc,
        ...this.session.State(),
      }),
      SetSeated: (on) => this.SetSeated(on),
      SetDraftsOpen: (on) => this.SetDraftsOpen(on),
      SetMode: (mode) => this.SetMode(mode),
      SetPreset: (preset) => this.SetPreset(preset),
      SetErrorPolicy: (policy) => this.SetErrorPolicy(policy),
      SetShellingEnabled: (on) => this.SetShellingEnabled(on),
      KeyDown: () => this.PressTelegraphKey("debug"),
      KeyUp: (durS = null) => this.ReleaseTelegraphKey("debug", durS),
      SendStroke: (sym) => {
        const res = this.session.SendStroke(sym, "debug");
        this.PaintPanel();
        return res;
      },
      CompleteCurrentSegment: () => {
        const startSeg = this.session.completedSegments;
        let guard = 0;
        while (
          this.session.phase !== "done"
          && this.session.phase !== "broken"
          && this.session.completedSegments === startSeg
          && guard < 40
        ) {
          guard += 1;
          this.session.SendStroke(this.session.ExpectedSymbol || ".", "debug");
        }
        this.PaintPanel();
        return this.session.View();
      },
      TriggerDisconnect: (reason = "debug") => this.TriggerDisconnect(reason),
      Reconnect: () => {
        const ok = this.session.CompleteReconnect("debug");
        this.PaintPanel();
        return ok;
      },
      Reset: () => this.Reset(),
    };
  }

  Dispose() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("mousedown", this._onMouseDown);
    window.removeEventListener("mouseup", this._onMouseUp);
    window.removeEventListener("mousemove", this._onMouseMove);
    window.removeEventListener("blur", this._onBlur);

    this._StopSidetone();
    this._StopHum();
    if (this.lampLightHandle != null) {
      this.lights?.RemoveFire?.(this.lampLightHandle);
      this.lampLightHandle = null;
    }
    if (this.yardFireLightHandle != null) {
      this.lights?.RemoveFire?.(this.yardFireLightHandle);
      this.yardFireLightHandle = null;
    }
    if (this.yardSmokeHandle != null) {
      this.vfx?.RemoveSmokeSource?.(this.yardSmokeHandle);
      this.yardSmokeHandle = null;
    }
    this._ClearOfficers();
    this.SetViewmodelHidden?.(false);
    this.lab?.Dispose();
    this.lab = null;
  }
}

export default TelegraphRange;
