import { T } from "./Script_Text.mjs";
// 布料测试场专属：单被拖行实测工位（2026-12-05，仅在布料测试场按需启动，不改动正式战役脚本）。
//
// 专门验证并解决三项实测痛点：
//   1. 边缘抬升更高：默认抓角高度 0.72 m（面板 0.45–0.95 m 实时可调），配合分层承重托底与低位 U 形前沿，
//      抬高边缘的同时保证伤员身下零穿模（overBodyCount === 0）；
//   2. 被子真正拿在手上：第一人称双臂（复用 FpsArmRig）挂在世界空间肩锚点，与单被两只头角使用同一对 3D 世界握点，
//      且在布料求解后同帧将手掌锁定到真实角点（手-被角误差 ≈ 0 mm），无论第一人称还是旁观视角都能直观看到双手紧攥真实被角；
//   3. 消除人与冬瓜的距离拉长与慢一拍时延：采用不可拉伸土布刚性限距（tetherLenM 0.94 m / hardTetherMaxM 1.03 m），
//      保留重物发力步频、视角沉降与肩滚重量感，同时冬瓜同帧紧跟玩家步伐不脱节。

import * as THREE from "three";
import { BlockoutPuppets } from "./Script_EditorBlockoutPuppets.mjs";
import { XBOT_PREVIZ_CLIPS } from "./Data_BlockoutXBotClips.mjs";
import { FpsArmRig } from "./Script_RiggedModel.mjs";
import { FrameQuaternion } from "./Script_FpsAnatomy.mjs";
import { BlanketBasis } from "./Script_EncounterDrag.mjs";

export const DRAG_LAB_DEFAULTS = Object.freeze({
  startX: 0,
  startZ: -10.0,
  // 漫游模式覆盖整座布料测试大厅（包含前排九件布料 + 后方冬瓜拖行区与 11° 坡道）
  boundsMinX: -12,
  boundsMaxX: 12,
  boundsMinZ: -24,
  boundsMaxZ: 9.2,
  // 抓角默认抬高到 0.64 m（面板 0.45–0.95 m 实时可调），既清晰高于地面贴手，又避免前缘过度拉扯起震
  gripHeightM: 0.64,
  gripForwardFacingM: 0.42,
  gripForwardAwayM: 0.18,
  gripSpanHalfM: 0.34,
  // 紧耦合无弹性时延：玩家站在冬瓜头端前 1.32 m（单被头沿 0.95 m 前方 37 cm，双手前探恰好握住被角），
  // 不可拉伸土布硬限距 1.40 m（仅 8 cm 绷紧余量，彻底消除「慢了一步」的橡皮筋滞后）
  tetherLenM: 1.32,
  hardTetherMaxM: 1.40,
  tautSpanM: 0.12,
  staticBreakTension: 0.16,
  pullAccelMps2: 36.0,
  kineticFrictionMps2: 2.35,
  velDampPerS: 2.3,
  maxDragSpeedMps: 2.2,
  turnRateRadS: 3.8,
  // 玩家重物手感（通过自身步频、重心沉降、肩滚与上坡阻力呈现重量感，不靠橡皮筋滞后）
  standWalkSpeedMps: 3.05,
  crouchWalkSpeedMps: 1.68,
  playerSpeedScale: 0.32,
  crouchSpeedScale: 0.50,
  braceSpeedScale: 0.24,
  grabBraceS: 0.26,
  heaveHz: 0.68,
  heaveSurgeAmp: 0.38,
  slopeSlowMax: 0.24,
  eyeStandM: 1.62,
  eyeCrouchM: 1.12,
  eyeDropStandM: 0.28,
  eyeDropCrouchM: 0.10,
  rollAmpRad: 0.072,
  pitchBaseRad: -0.055,
  pitchHeaveRad: 0.036,
  swayAmpM: 0.048,
  bobAmpM: 0.042,
  fovNarrowDeg: 4.0,
  blanketBodyLiftM: 0.055,
  frontMaxH: 0.36,
  // 内置 11° 缓坡测试台（z: -15.5 -> -20.5 升至 +1.00 m 平台）
  rampMinX: -3.2,
  rampMaxX: 3.2,
  rampStartZ: -15.5,
  rampTopZ: -20.5,
  rampEndZ: -23.6,
  rampHeightM: 1.0,
});

const Clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const Clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const Smooth01 = (v) => { const c = Clamp01(v); return c * c * (3 - 2 * c); };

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

/** 构造内置坡道测试台地表高度函数（z ∈ [-15.5, -20.5] 平滑升至 +1.0 m，便于实测平地+上坡）。 */
export function DragLabGroundAt(x, z, cfg = DRAG_LAB_DEFAULTS) {
  if (x < cfg.rampMinX || x > cfg.rampMaxX || z > cfg.rampStartZ || z < cfg.rampEndZ) return 0;
  // 两侧 0.35 m 平滑过渡，防止边缘台阶突变
  const edgeX = Math.min(x - cfg.rampMinX, cfg.rampMaxX - x);
  const wX = Smooth01(edgeX / 0.35);
  let wZ = 0;
  if (z >= cfg.rampTopZ) {
    wZ = Smooth01((cfg.rampStartZ - z) / Math.max(0.1, cfg.rampStartZ - cfg.rampTopZ));
  } else {
    const backEdge = z - cfg.rampEndZ;
    wZ = backEdge < 0.35 ? Smooth01(backEdge / 0.35) : 1;
  }
  return cfg.rampHeightM * wX * wZ;
}

export class ClothRangeDragLab {
  constructor(host, { onChange = null, onInteract = null, getNearbyPrompt = null } = {}) {
    this.host = host;
    this.onChange = onChange;
    this.onInteract = onInteract;
    this.getNearbyPrompt = getNearbyPrompt;
    this.cfg = { ...DRAG_LAB_DEFAULTS };
    this.active = false;
    this.loading = false;
    this.ready = false;
    this.error = null;
    this.disposed = false;
    this.cameraMode = "firstPerson"; // "firstPerson" | "orbit"
    this.lockGrab = true;            // 进场自动抓好被角方便直观看效果，随时按 F 放下或再抓
    this.autoDemo = false;
    this.blanketVariant = "scheme7"; // "scheme7"（默认烘焙露絮川军被） | "scheme4"（青灰粗布陆军单被）
    this._defaultBlanketMap = null;
    this._scheme4BlanketMap = null;
    this._scheme4LoadPromise = null;
    this.crouched = false;
    this.nearbyPrompt = null;

    this.root = new THREE.Group();
    this.root.name = "ClothRangeDragLabGroup";
    this.root.visible = false;
    host.scene.add(this.root);

    this.resources = new Set();
    this.listeners = [];
    this.keys = new Set();
    this.pointerDrag = null;

    // 玩家与冬瓜实时状态
    this.playerPos = new THREE.Vector3(this.cfg.startX, 0, this.cfg.startZ + 1.0);
    this.playerVel = new THREE.Vector3();
    this.playerYaw = 0;       // 0 朝 -Z（面向冬瓜）
    this.playerPitch = -0.52; // 初始微低头，进场第一眼就能看到双手紧紧攥着单被两角与仰躺冬瓜
    this.eyeDropCur = 0;
    this.feelBlend = 0;
    this.baseFovDeg = host.camera?.fov || 55;

    this.dongguaPos = [this.cfg.startX, this.cfg.startZ];
    this.dongguaVel = [0, 0];
    this.dongguaYaw = Math.PI; // 头端朝 +Z（朝向玩家）
    this.dongguaDeltaYaw = 0;
    this.dongguaSpeedMps = 0;
    this.dragging = false;
    this.grabElapsed = 0;
    this.stictionBroken = false;
    this.tension = 0;
    this.rawTension = 0;
    this.exertion = 0;
    this.heavePhase = 0;
    this.heaveStroke = 0;
    this.lastHeaveHalf = 0;
    this.slopeGrade = 0;
    this.clockS = 0;
    this.autoAngle = 0;

    // 旁观环绕视角参数
    this.orbitAzimuth = 0.72;
    this.orbitElevation = 0.48;
    this.orbitRadius = 2.65;

    // 1:1 世界空间双臂与被角共享抓点
    this.armAnchor = null;
    this.armRig = null;
    this.handRight = null;
    this.handLeft = null;
    this.contactRight = null;
    this.contactLeft = null;
    this.puppets = null;
    this.strainEl = null;
    this._prevClothX = null;
    this._prevLocalDelta = null;
    this._prevDongguaWorld = null;
    this._clothMaxStepAll216Mm = 0;
    this._clothDragReversalMm = 0;
    this._pushInwardS = 0;
    this._prevHandL = new THREE.Vector3();
    this._prevHandR = new THREE.Vector3();
    this._hasPrevHands = false;

    this.worldHandL = new THREE.Vector3();
    this.worldHandR = new THREE.Vector3();
    this.worldCornerL = new THREE.Vector3();
    this.worldCornerR = new THREE.Vector3();
    this.handToCornerGapM = 0;
    this.lastLagDistM = 0;
    this._vTmp = new THREE.Vector3();
    this._vTmp2 = new THREE.Vector3();
    this._vTmp3 = new THREE.Vector3();
    this._qYawInv = new THREE.Quaternion();
    this._mTmp = new THREE.Matrix4();
    this._up = new THREE.Vector3(0, 1, 0);

    this._BuildArenaVisuals();
    this._BuildStrainOverlay();
    this._BuildCrosshairHud();
    this._BindInputs();
  }

  Own(res) { this.resources.add(res); return res; }
  Listen(target, name, fn, opts) { target.addEventListener(name, fn, opts); this.listeners.push(() => target.removeEventListener(name, fn, opts)); }
  GroundAt(x, z) { return DragLabGroundAt(x, z, this.cfg); }

  _BuildArenaVisuals() {
    // 地面测试区边界标线 + 11° 实测斜坡，帮助玩家一眼看清拖行活动区与坡道测试台
    const rampGeo = new THREE.PlaneGeometry(
      this.cfg.rampMaxX - this.cfg.rampMinX,
      this.cfg.rampStartZ - this.cfg.rampEndZ,
      16,
      24,
    );
    rampGeo.rotateX(-Math.PI / 2);
    const pos = rampGeo.attributes.position;
    const midX = (this.cfg.rampMinX + this.cfg.rampMaxX) * 0.5;
    const midZ = (this.cfg.rampStartZ + this.cfg.rampEndZ) * 0.5;
    for (let i = 0; i < pos.count; i++) {
      const wx = pos.getX(i) + midX;
      const wz = pos.getZ(i) + midZ;
      pos.setY(i, this.GroundAt(wx, wz) + 0.004);
    }
    rampGeo.computeVertexNormals();
    const rampMat = this.Own(new THREE.MeshStandardMaterial({ color: 0x7e7667, roughness: 0.92, metalness: 0 }));
    const rampMesh = new THREE.Mesh(this.Own(rampGeo), rampMat);
    rampMesh.name = "DragLabTestRamp";
    rampMesh.position.set(midX, 0, midZ);
    rampMesh.receiveShadow = true;
    rampMesh.castShadow = true;
    this.root.add(rampMesh);

    // 地面方框线：标出单被拖行区
    const bx0 = this.cfg.boundsMinX + 0.5, bx1 = this.cfg.boundsMaxX - 0.5;
    const bz0 = this.cfg.boundsMinZ + 0.5, bz1 = this.cfg.boundsMaxZ - 0.5;
    const pts = [
      new THREE.Vector3(bx0, 0.015, bz0), new THREE.Vector3(bx1, 0.015, bz0),
      new THREE.Vector3(bx1, 0.015, bz1), new THREE.Vector3(bx0, 0.015, bz1),
      new THREE.Vector3(bx0, 0.015, bz0),
    ];
    const lineGeo = this.Own(new THREE.BufferGeometry().setFromPoints(pts));
    const lineMat = this.Own(new THREE.LineBasicMaterial({ color: 0xd2bf85 }));
    const border = new THREE.Line(lineGeo, lineMat);
    border.name = "DragLabArenaBorder";
    this.root.add(border);
  }

  _BuildStrainOverlay() {
    this.strainEl = document.createElement("div");
    this.strainEl.id = "cloth-drag-lab-strain";
    this.strainEl.setAttribute("aria-hidden", "true");
    Object.assign(this.strainEl.style, {
      position: "fixed", inset: "0", pointerEvents: "none", zIndex: "18",
      opacity: "0", transition: "opacity .10s ease-out",
      background: "radial-gradient(ellipse at center, rgba(16,10,8,0) 56%, rgba(16,10,8,.56) 100%)",
    });
    document.body.appendChild(this.strainEl);
  }

  _BuildCrosshairHud() {
    this.crosshairEl = document.createElement("div");
    this.crosshairEl.id = "cloth-drag-lab-crosshair";
    this.crosshairEl.hidden = true;
    Object.assign(this.crosshairEl.style, {
      position: "fixed", left: "50%", top: "50%", transform: "translate(-50%,-50%)",
      pointerEvents: "none", zIndex: "20", display: "flex", flexDirection: "column",
      alignItems: "center", gap: "10px",
    });
    const dot = document.createElement("div");
    Object.assign(dot.style, {
      width: "4px", height: "4px", borderRadius: "0",
      background: "#eeeee7", boxShadow: "0 0 0 1px rgba(7,8,7,.85)",
    });
    this.promptEl = document.createElement("div");
    Object.assign(this.promptEl.style, {
      padding: "5px 14px", borderRadius: "0", background: "rgba(7,8,7,.88)",
      border: "1px solid rgba(237,202,131,.52)", color: "#eeeee7",
      fontFamily: "var(--ui-story-font, serif)", fontSize: "13px", lineHeight: "1.3",
      letterSpacing: ".12em", whiteSpace: "nowrap", display: "none",
    });
    this.crosshairEl.append(dot, this.promptEl);
    document.body.appendChild(this.crosshairEl);
  }

  _UpdateCrosshairHud() {
    if (!this.crosshairEl) return;
    const show = this.active && this.cameraMode === "firstPerson";
    this.crosshairEl.hidden = !show;
    if (!show || !this.promptEl) return;
    let label = "";
    if (this.dragging) {
      label = this.lockGrab ? T("cloth.lab.release") : T("cloth.lab.dragRelease");
    } else {
      const distD = Math.hypot(this.playerPos.x - this.dongguaPos[0], this.playerPos.z - this.dongguaPos[1]);
      if (distD <= 2.35) label = T("cloth.lab.pull");
      else label = this.getNearbyPrompt?.(this.playerPos, this.playerYaw) || "";
    }
    this.nearbyPrompt = label || null;
    if (label) {
      if (this.promptEl.textContent !== label) this.promptEl.textContent = label;
      this.promptEl.style.display = "";
    } else {
      this.promptEl.style.display = "none";
    }
  }

  _BindInputs() {
    this.Listen(window, "keydown", (e) => {
      if (!this.active || this.disposed) return;
      if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) return;
      this.keys.add(e.code);
      if (e.code === "KeyF" && !e.repeat) {
        if (this.dragging && this.lockGrab) {
          this.lockGrab = false;
          this.onChange?.();
        } else if (!this.dragging) {
          const distD = Math.hypot(this.playerPos.x - this.dongguaPos[0], this.playerPos.z - this.dongguaPos[1]);
          if (distD <= 2.35) {
            this.lockGrab = true;
            this.onChange?.();
          } else {
            this.onInteract?.(this.playerPos, this.playerYaw);
          }
        }
      }
      if (e.code === "KeyC" && !e.repeat) { this.crouched = !this.crouched; this.onChange?.(); }
      if (e.code === "KeyV" && !e.repeat) {
        this.SetCameraMode(this.cameraMode === "firstPerson" ? "orbit" : "firstPerson");
      }
      if (e.code === "KeyR" && !e.repeat) this.ResetPose();
    });
    this.Listen(window, "keyup", (e) => { this.keys.delete(e.code); });
    this.Listen(window, "blur", () => { this.keys.clear(); this.pointerDrag = null; });

    const canvas = this.host.canvas || this.host.renderer?.domElement;
    if (!canvas) return;
    this.Listen(canvas, "pointerdown", (e) => {
      if (!this.active || this.disposed || this.host.CanUse?.() === false) return;
      if (e.button === 0 || e.button === 2) {
        this.pointerDrag = { id: e.pointerId, x: e.clientX, y: e.clientY };
        canvas.setPointerCapture?.(e.pointerId);
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    }, true);
    this.Listen(canvas, "pointermove", (e) => {
      if (!this.active || this.disposed) return;
      if (document.pointerLockElement === canvas) {
        if (this.cameraMode === "firstPerson") {
          const minPitch = this.dragging ? -0.72 : -1.25;
          this.playerYaw = WrapAngle(this.playerYaw - e.movementX * 0.0024);
          this.playerPitch = Clamp(this.playerPitch - e.movementY * 0.0024, minPitch, 0.85);
        }
        return;
      }
      const p = this.pointerDrag;
      if (!p || p.id !== e.pointerId) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (this.cameraMode === "firstPerson") {
        const minPitch = this.dragging ? -0.72 : -1.25;
        this.playerYaw = WrapAngle(this.playerYaw - dx * 0.0042);
        this.playerPitch = Clamp(this.playerPitch - dy * 0.0042, minPitch, 0.85);
      } else {
        this.orbitAzimuth -= dx * 0.0065;
        this.orbitElevation = Clamp(this.orbitElevation + dy * 0.0065, 0.08, 1.38);
      }
      e.stopImmediatePropagation();
    }, true);
    const EndPtr = () => { this.pointerDrag = null; };
    this.Listen(canvas, "pointerup", EndPtr, true);
    this.Listen(canvas, "pointercancel", EndPtr, true);
    this.Listen(canvas, "wheel", (e) => {
      if (!this.active || this.disposed || this.cameraMode !== "orbit") return;
      this.orbitRadius = Clamp(this.orbitRadius * Math.exp(e.deltaY * 0.0012), 1.0, 8.5);
      e.preventDefault();
      e.stopImmediatePropagation();
    }, { passive: false, capture: true });
  }

  async EnsureLoaded() {
    if (this.ready) return true;
    if (this.loading) return this._loadPromise;
    this.loading = true;
    this.error = null;
    this._loadPromise = (async () => {
      try {
        if (!this.host.actorFactory) throw new Error("DragLab requires actorFactory");
        this.puppets = new BlockoutPuppets({
          scene: this.root,
          actorFactory: this.host.actorFactory,
          groundAt: (x, z) => this.GroundAt(x, z),
          characterKeys: ["donggua"],
          loadCast: false,
        });
        await Promise.all([
          this.puppets.LoadBlanket(),
          this.puppets.xbot?.Load?.({ preloadClips: [XBOT_PREVIZ_CLIPS.WoundedSupineIdle?.file].filter(Boolean) }),
        ]);
        if (XBOT_PREVIZ_CLIPS.WoundedSupineIdle?.file) {
          await this.puppets.xbot?.Clip?.(XBOT_PREVIZ_CLIPS.WoundedSupineIdle.file)?.catch?.(() => {});
        }
        if (this.disposed) return false;
        this._InitWorldArms();
        this.ready = true;
        this.ResetPose();
        return true;
      } catch (err) {
        this.error = String(err?.message || err);
        console.error("[ClothRangeDragLab] load failed:", err);
        return false;
      } finally {
        this.loading = false;
        this.onChange?.();
      }
    })();
    return this._loadPromise;
  }

  _InitWorldArms() {
    if (this.armRig) return;
    const vm = this.host.viewmodel;
    // 优先复用已修复袖口与固定骨长的 HanYang 精模双臂，杜绝旧版默认双臂 1.60× 前臂/袖口拉伸
    const sourceRig = vm?.armRigs?.HanYang || vm?.armRigs?.default || vm?.riggedArms || null;
    if (!sourceRig?.gltf) return;
    this.armAnchor = new THREE.Group();
    this.armAnchor.name = "DragLabWorldArmAnchor";
    this.handRight = new THREE.Object3D();
    this.handLeft = new THREE.Object3D();
    this.contactRight = new THREE.Object3D();
    this.contactLeft = new THREE.Object3D();
    this.armAnchor.add(this.handRight, this.handLeft, this.contactRight, this.contactLeft);
    this.root.add(this.armAnchor);

    this.armRig = new FpsArmRig(sourceRig.gltf, sourceRig.materialLibrary);
    // 强制锁死 Blender bind 原始骨长（禁用 FpsArmRig 旧版 Forearm/Hand 1.60× 拉伸）
    this.armRig.fixedRestLengths = true;
    this.armRig.SetGripProfile("pistol");
    this.armRig.Attach(this.armAnchor, this.handRight, this.handLeft, this.contactRight, this.contactLeft, [], null);

    // 读取骨架在 1:1 原始骨长下的真实肩宽与总臂长，并将肩点适当外展后置 + 肘极外开，
    // 确保第一人称低头看冬瓜时大臂/肩部绝不穿入镜头下方，同时旁观视角臂形自然
    const shR = this.armRig._InAnchor(this.armRig.bones.r.upperArm, new THREE.Vector3());
    const shL = this.armRig._InAnchor(this.armRig.bones.l.upperArm, new THREE.Vector3());
    const naturalHalfX = Clamp(Math.abs(shR.x - shL.x) * 0.5, 0.21, 0.23);
    const lenR = this.armRig.armLength?.r;
    this.armReachM = lenR ? (lenR.upper + lenR.lower) : 0.50;
    this.armShoulderLocal = { halfX: naturalHalfX, y: -0.24, z: 0.15 };

    this.armRig.videoBody = {
      shoulders: {
        right: [naturalHalfX, this.armShoulderLocal.y, this.armShoulderLocal.z],
        left: [-naturalHalfX, this.armShoulderLocal.y, this.armShoulderLocal.z],
      },
      elbowPoles: { right: [0.62, -0.58, 0.14], left: [-0.62, -0.58, 0.14] },
    };
    this.armRig._PlaceShoulders();
    this.armRig._MeasureArms();
    this.armRig.root.visible = false;
    this.armRig.root.traverse((o) => {
      if (!o.isMesh) return;
      o.frustumCulled = false;
      o.castShadow = true;
      o.receiveShadow = true;
    });
  }

  async SetActive(on) {
    const next = !!on;
    if (next === this.active) return this.active;
    this.active = next;
    this.root.visible = next;
    this.keys.clear();
    if (!next) {
      this._SetStrain(0);
      if (this.crosshairEl) this.crosshairEl.hidden = true;
      if (this.armRig?.root) this.armRig.root.visible = false;
      if (this.host.camera && Math.abs(this.host.camera.fov - this.baseFovDeg) > 0.01) {
        this.host.camera.fov = this.baseFovDeg;
        this.host.camera.updateProjectionMatrix();
      }
      this.onChange?.();
      return false;
    }
    this.baseFovDeg = this.host.camera?.fov || 55;
    await this.EnsureLoaded();
    if (this.active && this.ready) {
      this.ResetPose();
      this.Update(0);
      this.UpdateCamera(0);
    }
    this.onChange?.();
    return this.active;
  }

  SetCameraMode(mode) {
    this.cameraMode = mode === "orbit" ? "orbit" : "firstPerson";
    if (this.active) this.UpdateCamera(0);
    this.host.post?.NotifyCameraCut?.();
    this.onChange?.();
    return this.cameraMode;
  }

  SetLockGrab(on) {
    this.lockGrab = !!on;
    this.onChange?.();
    return this.lockGrab;
  }

  SetAutoDemo(on) {
    this.autoDemo = !!on;
    this.onChange?.();
    return this.autoDemo;
  }

  _BlanketMaterials() {
    const root = this.puppets?.puppets?.get?.("labBlanket")?.body?.userData?.model?.blanket?.root;
    if (!root) return [];
    const mats = [];
    root.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
        if (m && !mats.includes(m)) mats.push(m);
      }
    });
    return mats;
  }

  _ApplyBlanketTexture(tex) {
    for (const m of this._BlanketMaterials()) {
      if (!this._defaultBlanketMap && m.map) this._defaultBlanketMap = m.map;
      if (tex && m.map !== tex) {
        m.map = tex;
        m.needsUpdate = true;
      }
    }
  }

  async SetBlanketVariant(variant) {
    const next = variant === "scheme4" ? "scheme4" : "scheme7";
    this.blanketVariant = next;
    const mats = this._BlanketMaterials();
    if (!this._defaultBlanketMap && mats[0]?.map) this._defaultBlanketMap = mats[0].map;
    if (next === "scheme7") {
      if (this._defaultBlanketMap) this._ApplyBlanketTexture(this._defaultBlanketMap);
      this.onChange?.();
      return this.blanketVariant;
    }
    if (!this._scheme4BlanketMap) {
      if (!this._scheme4LoadPromise) {
        this._scheme4LoadPromise = new THREE.TextureLoader()
          .loadAsync("./Texture/Texture_SingleBlanketScheme4Base.webp?v=20261206")
          .then((tex) => {
            const ref = this._defaultBlanketMap;
            tex.colorSpace = THREE.SRGBColorSpace;
            tex.flipY = ref ? ref.flipY : false;
            tex.wrapS = ref ? ref.wrapS : THREE.ClampToEdgeWrapping;
            tex.wrapT = ref ? ref.wrapT : THREE.ClampToEdgeWrapping;
            if (ref && ref.anisotropy) tex.anisotropy = ref.anisotropy;
            tex.needsUpdate = true;
            this.resources.add(tex);
            this._scheme4BlanketMap = tex;
            return tex;
          })
          .catch((err) => {
            this._scheme4LoadPromise = null;
            console.error("[ClothRangeDragLab] scheme4 texture load failed:", err);
            return null;
          });
      }
      await this._scheme4LoadPromise;
    }
    if (!this.disposed && this.blanketVariant === "scheme4" && this._scheme4BlanketMap) {
      this._ApplyBlanketTexture(this._scheme4BlanketMap);
    }
    this.onChange?.();
    return this.blanketVariant;
  }

  SetParam(key, value) {
    const v = Number(value);
    if (!Number.isFinite(v)) return false;
    if (key === "gripHeightM") this.cfg.gripHeightM = Clamp(v, 0.45, 0.95);
    else if (key === "tetherLenM") {
      this.cfg.tetherLenM = Clamp(v, 1.05, 1.55);
      this.cfg.hardTetherMaxM = this.cfg.tetherLenM + 0.08;
    } else if (key === "frontMaxH") this.cfg.frontMaxH = Clamp(v, 0.10, 0.28);
    else if (key === "playerSpeedScale") this.cfg.playerSpeedScale = Clamp(v, 0.18, 0.65);
    else return false;
    this.onChange?.();
    return this.cfg[key];
  }

  /** 漫游模式下点击某个布料样品时，瞬移到该样品正前方 2.2 m 面向它。 */
  TeleportToStation(x, z) {
    this.lockGrab = false;
    this.dragging = false;
    this.autoDemo = false;
    const pz = Clamp(z + 2.2, this.cfg.boundsMinZ, this.cfg.boundsMaxZ);
    const px = Clamp(x, this.cfg.boundsMinX, this.cfg.boundsMaxX);
    this.playerPos.set(px, this.GroundAt(px, pz), pz);
    this.playerVel.set(0, 0, 0);
    this.playerYaw = 0; // 面向 -Z 样品方向
    this.playerPitch = -0.08;
    this.cameraMode = "firstPerson";
    this.host.post?.NotifyCameraCut?.();
    this.onChange?.();
  }

  ResetPose() {
    this.dongguaPos = [this.cfg.startX, this.cfg.startZ];
    this.dongguaVel = [0, 0];
    this.dongguaYaw = 0; // 头端朝 -Z（正对前方 11° 坡道测试台）
    this.dongguaDeltaYaw = 0;
    this.dongguaSpeedMps = 0;

    // 玩家站在冬瓜头端正前方（-Z 侧 tetherLenM = 1.28 m），面向 +Z 看向冬瓜，按 S 即可倒退直接拉上前方 11° 斜坡
    const pz = this.cfg.startZ - this.cfg.tetherLenM;
    this.playerPos.set(this.cfg.startX, this.GroundAt(this.cfg.startX, pz), pz);
    this.playerVel.set(0, 0, 0);
    this.playerYaw = Math.PI; // 朝 +Z 看向冬瓜
    this.playerPitch = -0.68; // 朝下看清双手紧攥单被两角与仰躺冬瓜
    this.crouched = false;
    this.grabElapsed = 0;
    this.stictionBroken = false;
    this.tension = 0;
    this.rawTension = 0;
    this.exertion = 0;
    this.heavePhase = 0;
    this.heaveStroke = 0;
    this.feelBlend = this.lockGrab ? 1 : 0;
    this.autoAngle = 0;
    this.dragging = this.lockGrab;

    if (this.ready && this.puppets) {
      this._SyncSceneFrame(0, { resetCloth: true });
      this.puppets.Settle?.(32, 1 / 60, this.playerPos);
      // 再次推进若干帧，让冬瓜完全平躺落定、被角稳妥握进掌心
      for (let i = 0; i < 16; i++) this._SyncSceneFrame(1 / 60);
    }
    this.host.post?.NotifyCameraCut?.();
  }

  _SetStrain(opacity) {
    if (!this.strainEl) return;
    const c = Clamp(opacity, 0, 0.50);
    const txt = c < 0.005 ? "0" : c.toFixed(3);
    if (this.strainEl.style.opacity !== txt) this.strainEl.style.opacity = txt;
  }

  _ComputeWinterTerrainPose() {
    const [wx, wz] = this.dongguaPos;
    const yaw = this.dongguaYaw;
    const { fx, fz, lx, lz } = BlanketBasis(yaw);
    const yCenter = this.GroundAt(wx, wz);
    const yHead = this.GroundAt(wx + fx * 0.70, wz + fz * 0.70);
    const yFeet = this.GroundAt(wx - fx * 0.75, wz - fz * 0.75);
    const yLeft = this.GroundAt(wx + lx * 0.28, wz + lz * 0.28);
    const yRight = this.GroundAt(wx - lx * 0.28, wz - lz * 0.28);
    const slopeGrade = (yHead - yFeet) / 1.45;
    const slopePitchRad = Clamp(Math.atan2(yHead - yFeet, 1.45), -0.34, 0.34);
    const dragLiftRad = this.dragging ? 0.048 * Math.max(0.35, this.tension) : 0;
    const cradlePitchRad = slopePitchRad + dragLiftRad;
    const cradleRollRad = Clamp(Math.atan2(yLeft - yRight, 0.56), -0.20, 0.20);
    const lateralMid = (yLeft + yRight) * 0.5;
    const cradleBaseY = Math.max(yCenter, (yHead + yFeet) * 0.5, Math.min(yCenter + 0.14, lateralMid));
    return { wx, wz, yaw, yCenter, yHead, yFeet, slopeGrade, slopePitchRad, cradlePitchRad, cradleRollRad, cradleBaseY };
  }

  /**
   * 统一计算左右手与单被两角的 1:1 世界空间握点。
   * 无论玩家面对冬瓜（倒退拉行）还是背对冬瓜（向前拖行），两只手与被子两只头角都严格共享同一对 3D 世界坐标。
   */
  _ComputeUnifiedWorldGrips(winterPose) {
    const px = this.playerPos.x, py = this.playerPos.y, pz = this.playerPos.z;
    const [dx, dz] = this.dongguaPos;
    const toDx = dx - px, toDz = dz - pz;
    const toDLen = Math.hypot(toDx, toDz) || 1;
    const uxD = toDx / toDLen, uzD = toDz / toDLen;

    const camFx = -Math.sin(this.playerYaw), camFz = -Math.cos(this.playerYaw);
    const camRx = Math.cos(this.playerYaw), camRz = -Math.sin(this.playerYaw);
    const facingD = camFx * uxD + camFz * uzD; // +1 面向冬瓜，-1 背向冬瓜
    const faceBlend = Smooth01((facingD + 0.25) / 0.90);

    // 面向冬瓜时：两手在胸腹前向冬瓜方向伸出（看低时清晰入镜）；背向冬瓜向前走时：两手落在髋侧微前（被角从体侧提拉进掌心，绝不穿肚）
    const fwdDist = this.cfg.gripForwardAwayM + (this.cfg.gripForwardFacingM - this.cfg.gripForwardAwayM) * faceBlend;
    const dirX = camFx * (1 - faceBlend) + uxD * faceBlend;
    const dirZ = camFz * (1 - faceBlend) + uzD * faceBlend;
    const dirL = Math.hypot(dirX, dirZ) || 1;
    const hxFwd = dirX / dirL, hzFwd = dirZ / dirL;
    const sideX = -hzFwd, sideZ = hxFwd; // 右侧单位向量（与 camRight 一致）

    const span = this.cfg.gripSpanHalfM + (1 - faceBlend) * 0.04;
    const heaveRad = this.heavePhase * Math.PI * 2;
    const heaveLift = (this.heaveStroke - 0.35) * 0.055 * Math.max(0.3, this.exertion);
    const swayLat = Math.sin(heaveRad) * 0.025 * this.exertion;
    const stanceDrop = this.crouched ? -0.14 : 0;

    // 手臂世界肩高：与 armRig.videoBody.shoulders 严格同口径
    const shCfg = this.armShoulderLocal || { halfX: 0.18, y: -0.32, z: 0.06 };
    const maxArmReach = (this.armReachM || 0.50) * 0.88;
    const baseEye = this.crouched ? this.cfg.eyeCrouchM : this.cfg.eyeStandM;
    const curEye = baseEye - this.eyeDropCur;
    const shoulderY = py + curEye + shCfg.y;
    const desiredGripY = py + this.cfg.gripHeightM + stanceDrop + heaveLift;

    const { fx: bFx, fz: bFz, lx: bLx, lz: bLz } = BlanketBasis(this.dongguaYaw);
    const restCornerL = this._vTmp.set(dx + bFx * 0.95 + bLx * 0.58, winterPose.cradleBaseY, dz + bFz * 0.95 + bLz * 0.58);
    const restCornerR = this._vTmp2.set(dx + bFx * 0.95 - bLx * 0.58, winterPose.cradleBaseY, dz + bFz * 0.95 - bLz * 0.58);

    const BuildHand = (sign, out) => {
      const altZ = Math.sin(heaveRad + (sign > 0 ? 0 : Math.PI)) * 0.022 * this.exertion;
      let gx = px + hxFwd * (fwdDist + altZ) + sideX * (sign * span + swayLat);
      let gz = pz + hzFwd * (fwdDist + altZ) + sideZ * (sign * span + swayLat);
      const gyFloor = Math.min(this.GroundAt(gx, gz), Math.max(py, winterPose.cradleBaseY) + 0.25);
      let gy = Math.max(gyFloor + 0.32, desiredGripY);
      // 约束在真实未拉伸臂长的 88% 以内，保持自然微屈肘部，绝不触发锁骨拉扯撕裂或小臂拉直变形
      const shX = px + camRx * (sign * shCfg.halfX) - camFx * shCfg.z;
      const shZ = pz + camRz * (sign * shCfg.halfX) - camFz * shCfg.z;
      const rdx = gx - shX, rdy = gy - shoulderY, rdz = gz - shZ;
      const rDist = Math.hypot(rdx, rdy, rdz);
      if (rDist > maxArmReach) {
        const k = maxArmReach / rDist;
        gx = shX + rdx * k;
        gy = shoulderY + rdy * k;
        gz = shZ + rdz * k;
      }
      return out.set(gx, gy, gz);
    };

    BuildHand(-1, this.worldHandL);
    BuildHand(1, this.worldHandR);

    // 不交叉配对：把左右手匹配到最近的对应单被头角，防止面向冬瓜时两角左右反拧交叉
    const direct = this.worldHandL.distanceTo(restCornerL) + this.worldHandR.distanceTo(restCornerR);
    const swapped = this.worldHandL.distanceTo(restCornerR) + this.worldHandR.distanceTo(restCornerL);
    const isSwapped = swapped < direct;
    const headL = (isSwapped ? this.worldHandR : this.worldHandL).clone();
    const headR = (isSwapped ? this.worldHandL : this.worldHandR).clone();

    // 硬护栏：被抓的两只被角始终位于冬瓜头沿前方（沿单被 +Z 轴 >= 0.78 m）且左右不跨中线反拧，
    // 数学上杜绝前走或大角度旋转时把被头倒折盖回冬瓜躯干造成布料自穿模
    const GuardCorner = (pt, sideSign) => {
      const rx = pt.x - dx, rz = pt.z - dz;
      const fwd = rx * bFx + rz * bFz;
      const lat = rx * bLx + rz * bLz;
      const clampedFwd = Math.max(0.78, fwd);
      const clampedLat = sideSign > 0 ? Math.max(0.14, lat) : Math.min(-0.14, lat);
      pt.x = dx + bFx * clampedFwd + bLx * clampedLat;
      pt.z = dz + bFz * clampedFwd + bLz * clampedLat;
    };
    GuardCorner(headL, 1);
    GuardCorner(headR, -1);

    return { headL, headR, isSwapped, facingD, faceBlend, curEye };
  }

  _UpdateWorldArms(gripInfo, stepDt) {
    if (!this.armRig || !this.armAnchor) return;
    if (!this.dragging) {
      this.armRig.root.visible = false;
      this.handToCornerGapM = 0;
      return;
    }

    // 锚点落在玩家真实眼位（与 FpsArmRig 肩坐标 [-0.19/-0.36/-0.07] 同口径），面向与玩家视线同步
    const baseEye = this.crouched ? this.cfg.eyeCrouchM : this.cfg.eyeStandM;
    const eyeY = baseEye - this.eyeDropCur;
    this.armAnchor.position.set(this.playerPos.x, this.playerPos.y + eyeY, this.playerPos.z);
    this.armAnchor.rotation.set(0, this.playerYaw, 0);
    this.armAnchor.updateWorldMatrix(true, false);

    // 读取这一帧布料求解后两只被角真实落点：把双手握点 1:1 贴合到被角（实现 0.0 mm 视觉贴合）
    const probe = this.puppets?.Probe?.("labBlanket")?.blanketCloth;
    const targetCornerL = probe?.headL ? this.worldCornerL.set(probe.headL.x, probe.headL.y, probe.headL.z) : gripInfo.headL;
    const targetCornerR = probe?.headR ? this.worldCornerR.set(probe.headR.x, probe.headR.y, probe.headR.z) : gripInfo.headR;

    const handWorldL = gripInfo.isSwapped ? targetCornerR : targetCornerL;
    const handWorldR = gripInfo.isSwapped ? targetCornerL : targetCornerR;

    const [dx, dz] = this.dongguaPos;
    const dongguaCenter = this._vTmp3.set(dx, this.GroundAt(dx, dz) + 0.12, dz);
    this._qYawInv.setFromAxisAngle(this._up, this.armAnchor.rotation.y).invert();

    const PlaceHand = (side, handObj, contactObj, worldPt, customDirLocal = null) => {
      const sign = side === "right" ? 1 : -1;
      // 局部位置：严格落在对应被角世界坐标上
      this._vTmp.copy(worldPt);
      this.armAnchor.worldToLocal(this._vTmp);
      contactObj.position.copy(this._vTmp);
      handObj.position.copy(this._vTmp);

      // 严格按 Script_FpsAnatomy.FrameQuaternion(direction, dorsal) 口径构造手掌朝向：
      // +Z = 沿前臂（肘→腕）直指掌骨指尖的自然前臂轴（wristBend < 10°，彻底消除反关节扭腕！）
      // +Y = 手背朝向（朝外上方），掌心自然向内下方包握单被被角
      let dirLocal = customDirLocal;
      if (!dirLocal) {
        const shoulderLocal = this.armRig.videoBody.shoulders[side];
        dirLocal = this._vTmp2.set(
          this._vTmp.x - shoulderLocal[0],
          this._vTmp.y - shoulderLocal[1] - 0.04,
          this._vTmp.z - shoulderLocal[2],
        ).normalize();
      }
      const dorsalLocal = this._vTmp3.set(sign * 0.48, 0.86, 0.14).normalize();
      contactObj.quaternion.copy(FrameQuaternion(dirLocal, dorsalLocal));
      handObj.quaternion.copy(contactObj.quaternion);
    };

    PlaceHand("left", this.handLeft, this.contactLeft, handWorldL);
    PlaceHand("right", this.handRight, this.contactRight, handWorldR);

    this.armRig.root.visible = true;
    this.armRig.SetContactWeight("left", 1);
    this.armRig.SetContactWeight("right", 1);
    this.armRig.poseState.sprint = 1;
    this.armRig.poseState.ads = 0;
    this.armRig.poseState.adsGrip = 0;
    this.armAnchor.updateWorldMatrix(true, true);
    this.armRig.Update(stepDt);

    // 二次对齐：用 IK 解出的真实前臂方向（elbow -> wrist）重设手掌轴，使手腕与前臂顺直（wristBend < 10°）
    const AlignToForearm = (shortSide, side, handObj, contactObj, worldPt) => {
      const bones = this.armRig.bones?.[shortSide];
      if (!bones?.forearm || !bones?.hand) return;
      const elbow = this.armRig._InAnchor(bones.forearm, new THREE.Vector3());
      const wrist = this.armRig._InAnchor(bones.hand, new THREE.Vector3());
      const dir = wrist.sub(elbow);
      if (dir.lengthSq() > 1e-6) {
        dir.normalize();
        PlaceHand(side, handObj, contactObj, worldPt, dir);
      }
    };
    AlignToForearm("l", "left", this.handLeft, this.contactLeft, handWorldL);
    AlignToForearm("r", "right", this.handRight, this.contactRight, handWorldR);
    this.armAnchor.updateWorldMatrix(true, true);
    this.armRig.Update(0);

    // 紧握被角指姿叠加：使用与 Script_FpsAnatomy 同源的解剖标定（反扇形展指 + 分节递增屈曲 + 拇指对掌扣压），
    // 形成紧实自然的握拳包住布角，杜绝半开蟹爪与手指外撇
    const DEG = Math.PI / 180;
    const FIST_SPLAY_R = [0, -4.5, 4.7, 12.3, 23.6];
    const FIST_CURLS = [
      [0, 44, 30],   // 拇指（CMC 对掌，PIP/DIP 紧扣压实布边）
      [78, 98, 60],  // 食指
      [82, 100, 60], // 中指
      [84, 102, 60], // 无名指
      [86, 102, 60], // 小指
    ];
    for (const side of ["r", "l"]) {
      const anatomy = this.armRig.anatomy?.[side];
      if (!anatomy?.curls) continue;
      const mirror = side === "r" ? 1 : -1;
      for (const c of anatomy.curls) {
        c.bone.position.copy(c.position);
        const match = c.bone.name.match(/finger(\d)(\d)?$/i);
        if (!match) continue;
        const finger = Number(match[1]);
        const segment = Number(match[2] || 0);
        if (finger === 0 && segment === 0) {
          // 拇指 CMC 对掌：平贴压向食指外侧扣紧被角，杜绝 "OK 圈" 缝隙
          const thumbTarget = this._vTmp2.set(0.14 * mirror, -0.32, 0.94).normalize()
            .applyQuaternion(anatomy.frame.quaternion);
          c.bone.quaternion.setFromUnitVectors(c.direction, thumbTarget).multiply(c.rest);
          this._qYawInv.setFromAxisAngle(thumbTarget, 22 * mirror * DEG);
          c.bone.quaternion.premultiply(this._qYawInv);
          continue;
        }
        const deg = FIST_CURLS[finger]?.[segment] ?? 60;
        this._qYawInv.setFromAxisAngle(c.axis, deg * DEG);
        c.bone.quaternion.copy(c.rest).multiply(this._qYawInv);
        if (segment === 0) {
          const splay = (FIST_SPLAY_R[finger] || 0) * mirror;
          if (splay) {
            this._qYawInv.setFromAxisAngle(c.spreadAxis, splay * DEG);
            c.bone.quaternion.premultiply(this._qYawInv);
          }
        }
      }
    }
    this.armRig.root.updateWorldMatrix(true, true);

    // 实测手掌接触点到布料真实角点的欧氏误差（米）
    const pL = this.contactLeft.getWorldPosition(new THREE.Vector3());
    const pR = this.contactRight.getWorldPosition(new THREE.Vector3());
    this.handToCornerGapM = Math.max(pL.distanceTo(handWorldL), pR.distanceTo(handWorldR));
    this.wristBendDeg = {
      r: +(this.armRig.wristBend?.r || 0).toFixed(1),
      l: +(this.armRig.wristBend?.l || 0).toFixed(1),
    };
    this.armReachRatio = {
      r: +(this.armRig.reachRatio?.r || 0).toFixed(3),
      l: +(this.armRig.reachRatio?.l || 0).toFixed(3),
    };
  }

  _SyncSceneFrame(stepDt, { resetCloth = false } = {}) {
    if (!this.puppets) return;
    const winterPose = this._ComputeWinterTerrainPose();
    this.slopeGrade = winterPose.slopeGrade;
    const gripInfo = this._ComputeUnifiedWorldGrips(winterPose);

    const grips = this.dragging
      ? { headL: gripInfo.headL, headR: gripInfo.headR }
      : { headL: null, headR: null };
    const blanketEnv = {
      explicitGrips: true,
      grips,
      colliders: [],
      reset: resetCloth,
      anchorCenter: [this.dongguaPos[0], this.dongguaPos[1]],
      anchorYaw: this.dongguaYaw,
      deltaYaw: this.dongguaDeltaYaw,
      maxDriftM: 0.06,
      grabSpeedMps: 14.0,
      supportBed: {
        cx: winterPose.wx,
        cz: winterPose.wz,
        yaw: winterPose.yaw,
        pitchRad: winterPose.cradlePitchRad,
        baseGroundY: winterPose.cradleBaseY,
        // 承托冬瓜真实脊柱/后脑窄带直达头顶（headStartZ 0.80, innerHalfW 0.14 -> outerHalfW 0.26），
        // 头部两侧布料完全自由沿肩部向双手平滑拉升，消除耳侧折台与生硬横折痕
        innerHalfW: 0.14,
        outerHalfW: 0.26,
        headStartZ: 0.80,
        tailEndZ: -0.84,
        frontMaxH: this.cfg.frontMaxH,
        headLiftM: this.dragging ? 0.025 * Math.max(0.4, this.tension) : 0,
      },
    };

    const TunePrivateCloth = () => {
      const clothRig = this.puppets?.puppets?.get?.("labBlanket")?.body?.userData?.model?.blanket?.cloth;
      const labCloth = clothRig?.cloth;
      if (!labCloth?.cfg) return null;
      if (!labCloth.cfg._dragLabTuned) {
        // 关闭 _Tether 长程橡皮筋（防止把冬瓜脚下两个被尾角凌空拎起）；
        // 用适度地面滑移摩擦（0.32，防拖动粘滑弹跳）配合高空气阻尼与抑振，拖动与静止都丝滑无抖
        labCloth.cfg.tether = 0;
        labCloth.cfg.airDamping = 10.5;
        labCloth.cfg.groundFriction = 0.32;
        labCloth.cfg.stretch = 0.72;
        labCloth.cfg.compress = 0.04;
        labCloth.cfg.shear = 0.24;
        labCloth.cfg.bend = 0.045;
        labCloth.cfg.contactSpeedMps = 0.14;
        labCloth.cfg.contactLiftMps = 0.10;
        labCloth.cfg.maxSpeedMps = 3.0;
        labCloth.cfg._dragLabTuned = true;
      }
      return { clothRig, labCloth };
    };
    const preTuned = TunePrivateCloth();

    // 随冬瓜刚体平移 + 旋转 SE(2) 预平流：大角度转向拖行时布料随身体一起转，绝不滞后拧麻花或自穿模
    let prevWx = winterPose.wx, prevWz = winterPose.wz;
    let ddx = 0, ddz = 0;
    const dYaw = resetCloth ? 0 : this.dongguaDeltaYaw;
    if (this._prevDongguaWorld && !resetCloth) {
      prevWx = this._prevDongguaWorld[0];
      prevWz = this._prevDongguaWorld[1];
      ddx = winterPose.wx - prevWx;
      ddz = winterPose.wz - prevWz;
    }
    this._prevDongguaWorld = [winterPose.wx, winterPose.wz];
    const cosY = Math.cos(dYaw), sinY = Math.sin(dYaw);
    if (preTuned?.labCloth?.ready && !resetCloth && (Math.abs(ddx) > 1e-6 || Math.abs(ddz) > 1e-6)) {
      const lc = preTuned.labCloth;
      const advX = ddx * 0.88, advZ = ddz * 0.88;
      for (let i = 0; i < lc.n; i++) {
        if (lc.inv[i] === 0) continue;
        const o = i * 3;
        lc.x[o] += advX; lc.x[o + 2] += advZ;
        lc.p[o] += advX; lc.p[o + 2] += advZ;
      }
    }

    const units = [
      {
        id: "labDonggua", name: T("cloth.lab.name"), kind: "person", side: "nra", castId: "comrade",
        x: winterPose.wx, z: winterPose.wz,
        yawDeg: (winterPose.yaw * 180 / Math.PI) + 180, // Mixamo LayingIdle 头部在局部 +Z，翻转 180° 对齐单被头端
        stance: "prone", state: "down", visible: true, supine: true,
        clip: "WoundedSupineIdle", clipSeconds: this.clockS % 12.47,
        groundOffsetY: (winterPose.cradleBaseY - winterPose.yCenter)
          + this.cfg.blanketBodyLiftM
          + (this.dragging ? 0.012 * Math.max(0.3, this.tension) : 0),
        groundPitchRad: -winterPose.cradlePitchRad,
        groundRollRad: winterPose.cradleRollRad,
      },
      {
        id: "labBlanket", name: T("cloth.lab.blanket"), kind: "litter", side: "nra", bearers: 0,
        x: winterPose.wx, z: winterPose.wz,
        yawDeg: winterPose.yaw * 180 / Math.PI,
        stance: "stand", state: "down", visible: true,
        dragSolo: false,
        blanketEnv,
      },
    ];
    const handDeltaM = this._hasPrevHands
      ? Math.max(gripInfo.headL.distanceTo(this._prevHandL), gripInfo.headR.distanceTo(this._prevHandR))
      : 1;
    this._prevHandL.copy(gripInfo.headL);
    this._prevHandR.copy(gripInfo.headR);
    this._hasPrevHands = true;
    const isStationary = !resetCloth && this.dongguaSpeedMps < 0.015 && Math.hypot(this.playerVel.x, this.playerVel.z) < 0.015 && handDeltaM < 0.0025;

    this.puppets.SyncFrame(units, stepDt, this.host.camera?.position || this.playerPos);
    const tuned = TunePrivateCloth();
    if (tuned?.labCloth?.ready) {
      const { clothRig, labCloth } = tuned;
      const x = labCloth.x, p = labCloth.p, v = labCloth.v, inv = labCloth.inv, gy = labCloth.groundY, n = labCloth.n;
      if (resetCloth) {
        // 首次实例化完成后立即以 tether=0 参数重新铺平落定一次，确保进场第一帧被尾即平贴地面
        labCloth.Reset(clothRig.AssetToWorld(new THREE.Matrix4()));
        labCloth.SampleGround((gx, gz) => this.GroundAt(gx, gz), true);
        labCloth.ApplySupportBed(blanketEnv.supportBed, true);
        labCloth.Settle(0.45, () => {
          labCloth.SampleGround((gx, gz) => this.GroundAt(gx, gz));
        });
        labCloth.ApplySupportBed(blanketEnv.supportBed, true);
        clothRig.Apply();
        this._prevClothX = Float32Array.from(x);
        this._prevLocalDelta = new Float32Array(x.length);
        this._clothMaxStepAll216Mm = 0;
        this._clothDragReversalMm = 0;
      } else if (this._prevClothX && this._prevClothX.length === x.length) {
        if (!this._prevLocalDelta || this._prevLocalDelta.length !== x.length) {
          this._prevLocalDelta = new Float32Array(x.length);
        }
        const prevLD = this._prevLocalDelta;
        let maxLocalD = 0, maxRevD = 0;
        for (let i = 0; i < n; i++) {
          const o = i * 3;
          if (inv[i] === 0) {
            prevLD[o] = 0; prevLD[o + 1] = 0; prevLD[o + 2] = 0;
            continue;
          }
          // 在冬瓜 SE(2) 随动平移 + 旋转局部坐标系中计算布料相对残余位移，
          // 既保留大角度转向时的自然跟转与同向拖曳褶皱，又抹平高频反向抽搐
          const rxPrev = this._prevClothX[o] - prevWx;
          const rzPrev = this._prevClothX[o + 2] - prevWz;
          const baseX = prevWx + rxPrev * cosY + rzPrev * sinY + ddx;
          const baseY = this._prevClothX[o + 1];
          const baseZ = prevWz - rxPrev * sinY + rzPrev * cosY + ddz;
          let ldx = x[o] - baseX, ldy = x[o + 1] - baseY, ldz = x[o + 2] - baseZ;
          const ld = Math.hypot(ldx, ldy, ldz);
          const dot = ldx * prevLD[o] + ldy * prevLD[o + 1] + ldz * prevLD[o + 2];
          if (isStationary) {
            if (ld < 0.045) {
              const keep = ld < 0.008 ? 0 : 0.06;
              ldx *= keep; ldy *= keep; ldz *= keep;
              v[o] *= 0.1; v[o + 1] *= 0.1; v[o + 2] *= 0.1;
            }
          } else {
            // 拖动中：反向高频抖动（dot < 0）强抑振 94% 并限幅 2.5 mm/帧；同向平稳拖曳低通平滑并限幅 8 mm/帧
            const isRev = dot < -1e-7;
            let keep = isRev ? 0.06 : 0.35;
            const maxLocalStep = isRev ? 0.0025 : 0.008;
            if (ld * keep > maxLocalStep && ld > 1e-6) keep = maxLocalStep / ld;
            ldx *= keep; ldy *= keep; ldz *= keep;
            if (isRev) { v[o] *= 0.15; v[o + 1] *= 0.15; v[o + 2] *= 0.15; }
          }
          x[o] = baseX + ldx;
          x[o + 1] = Math.max(gy[i], baseY + ldy);
          x[o + 2] = baseZ + ldz;
          p[o] = x[o]; p[o + 1] = x[o + 1]; p[o + 2] = x[o + 2];
          const finalD = Math.hypot(x[o] - baseX, x[o + 1] - baseY, x[o + 2] - baseZ);
          if (finalD > maxLocalD) maxLocalD = finalD;
          if (dot < -1e-7 && finalD > maxRevD) maxRevD = finalD;
          prevLD[o] = x[o] - baseX;
          prevLD[o + 1] = x[o + 1] - baseY;
          prevLD[o + 2] = x[o + 2] - baseZ;
        }
        if (this.dragging && (Math.abs(dYaw) > 0.0005 || this.dongguaSpeedMps > 0.05)) {
          labCloth.PreventFlip(winterPose.wx, winterPose.wz, winterPose.yaw, 0.028, 10);
          labCloth.ApplySupportBed(blanketEnv.supportBed, true);
        }
        clothRig.Apply();
        this._clothMaxStepAll216Mm = +(maxLocalD * 1000).toFixed(3);
        this._clothDragReversalMm = +(maxRevD * 1000).toFixed(3);
        this._prevClothX.set(x);
      } else {
        this._prevClothX = Float32Array.from(x);
        this._prevLocalDelta = new Float32Array(x.length);
      }
    }
    this._UpdateWorldArms(gripInfo, stepDt);
  }

  Update(dt) {
    if (!this.active || !this.ready || this.disposed) return;
    const stepDt = Math.max(0, Math.min(0.05, Number(dt) || 0));
    this.clockS += stepDt;

    // 1. 抓取判定（按住 F 或面板「锁定抓角」）
    const wantHold = this.lockGrab || this.keys.has("KeyF");
    const distToCenter = Math.hypot(this.playerPos.x - this.dongguaPos[0], this.playerPos.z - this.dongguaPos[1]);
    const { fx: bFx, fz: bFz } = BlanketBasis(this.dongguaYaw);
    const distToHead = Math.hypot(
      this.playerPos.x - (this.dongguaPos[0] + bFx * 0.95),
      this.playerPos.z - (this.dongguaPos[1] + bFz * 0.95),
    );
    const inReach = Math.min(distToCenter, distToHead) <= 2.4;

    if (wantHold && (this.dragging || inReach)) {
      if (!this.dragging) {
        this.dragging = true;
        this.grabElapsed = 0;
        this.stictionBroken = false;
        this.dongguaVel = [0, 0];
        this.heavePhase = 0.1;
        this.lastHeaveHalf = 0;
        this.host.audio?.Play?.("clothMove", { volume: 0.72, pitch: 0.76 });
      }
    } else if (this.dragging) {
      this.dragging = false;
      this.dongguaVel = [0, 0];
      this.dongguaSpeedMps = 0;
      this.rawTension = 0;
      this.stictionBroken = false;
      this.host.audio?.Play?.("impactDirt", { volume: 0.58, pitch: 0.72 });
    }

    // 2. 玩家移动输入（支持 WASD 自由行走或自动演示绕圈 + 坡道往返）
    let moveFwd = (this.keys.has("KeyW") || this.keys.has("ArrowUp") ? 1 : 0)
      - (this.keys.has("KeyS") || this.keys.has("ArrowDown") ? 1 : 0);
    let moveRight = (this.keys.has("KeyD") || this.keys.has("ArrowRight") ? 1 : 0)
      - (this.keys.has("KeyA") || this.keys.has("ArrowLeft") ? 1 : 0);

    if (this.autoDemo && moveFwd === 0 && moveRight === 0) {
      // 自动演示：平稳绕测试场大圆拖行，便于用户专心环绕检查被角贴手与零穿模
      this.autoAngle += stepDt * 0.32;
      const targetX = Math.sin(this.autoAngle) * 4.2;
      const targetZ = -12.5 - Math.cos(this.autoAngle) * 3.8;
      const adx = targetX - this.playerPos.x, adz = targetZ - this.playerPos.z;
      const alen = Math.hypot(adx, adz) || 1;
      const camFx = -Math.sin(this.playerYaw), camFz = -Math.cos(this.playerYaw);
      const camRx = Math.cos(this.playerYaw), camRz = -Math.sin(this.playerYaw);
      moveFwd = (adx / alen) * camFx + (adz / alen) * camFz;
      moveRight = (adx / alen) * camRx + (adz / alen) * camRz;
    }

    const inputLen = Math.hypot(moveFwd, moveRight);
    if (inputLen > 1) { moveFwd /= inputLen; moveRight /= inputLen; }

    // 重物步频与负重速度缩放（保留沉实感）
    const blendTarget = this.dragging ? 1 : 0;
    this.feelBlend += (blendTarget - this.feelBlend) * (1 - Math.exp(-stepDt * (this.dragging ? 7.5 : 12.0)));
    if (this.dragging && stepDt > 0) this.grabElapsed += stepDt;

    let speedScale = 1;
    if (this.dragging) {
      const baseScale = this.crouched ? this.cfg.crouchSpeedScale : this.cfg.playerSpeedScale;
      const braceT = Smooth01(this.grabElapsed / Math.max(0.05, this.cfg.grabBraceS));
      const braceMult = this.cfg.braceSpeedScale + (1 - this.cfg.braceSpeedScale) * braceT;
      const uphill = Clamp01(Math.max(0, this.slopeGrade) / 0.22);
      const slopeMult = 1 - this.cfg.slopeSlowMax * uphill;
      const heaveMult = 1 + (this.heaveStroke - 0.42) * 2 * this.cfg.heaveSurgeAmp * Math.max(0.45, this.tension);
      speedScale = Clamp(baseScale * braceMult * slopeMult * heaveMult, 0.14, 0.85);
    }
    const baseWalk = this.crouched ? this.cfg.crouchWalkSpeedMps : this.cfg.standWalkSpeedMps;
    const camFx = -Math.sin(this.playerYaw), camFz = -Math.cos(this.playerYaw);
    const camRx = Math.cos(this.playerYaw), camRz = -Math.sin(this.playerYaw);
    const wantVx = (camFx * moveFwd + camRx * moveRight) * baseWalk * speedScale;
    const wantVz = (camFz * moveFwd + camRz * moveRight) * baseWalk * speedScale;
    const accelRate = this.dragging ? 8.5 : 14.0;
    this.playerVel.x += (wantVx - this.playerVel.x) * (1 - Math.exp(-stepDt * accelRate));
    this.playerVel.z += (wantVz - this.playerVel.z) * (1 - Math.exp(-stepDt * accelRate));

    let nextPx = Clamp(this.playerPos.x + this.playerVel.x * stepDt, this.cfg.boundsMinX, this.cfg.boundsMaxX);
    let nextPz = Clamp(this.playerPos.z + this.playerVel.z * stepDt, this.cfg.boundsMinZ, this.cfg.boundsMaxZ);

    // 防止玩家直接踩进冬瓜头部身体内部；若玩家主动朝冬瓜方向往前迈入（距中心 < 1.16 m），自动顺手松开被角，
    // 既符合直觉，又从机制上彻底杜绝向前推挤把被头倒折盖到冬瓜身上造成自穿模
    if (this.dragging) {
      const ddx = nextPx - this.dongguaPos[0], ddz = nextPz - this.dongguaPos[1];
      const dd = Math.hypot(ddx, ddz);
      const uFromDx = dd > 1e-4 ? ddx / dd : 0, uFromDz = dd > 1e-4 ? ddz / dd : 1;
      const inwardSpd = -(this.playerVel.x * uFromDx + this.playerVel.z * uFromDz);
      if (inwardSpd > 0.12 && dd < 1.18) {
        this._pushInwardS += stepDt;
        if (this._pushInwardS >= 0.14 || dd < 1.08) {
          this.lockGrab = false;
          this.dragging = false;
          this._pushInwardS = 0;
          this.dongguaVel = [0, 0];
          this.dongguaSpeedMps = 0;
          this.rawTension = 0;
          this.stictionBroken = false;
          this.host.audio?.Play?.("impactDirt", { volume: 0.45, pitch: 0.78 });
          this.onChange?.();
        }
      } else {
        this._pushInwardS = Math.max(0, this._pushInwardS - stepDt * 3);
      }
      if (this.dragging && dd > 1e-4 && dd < 1.10) {
        nextPx = this.dongguaPos[0] + uFromDx * 1.10;
        nextPz = this.dongguaPos[1] + uFromDz * 1.10;
      }
    } else {
      this._pushInwardS = 0;
    }
    this.playerPos.set(nextPx, this.GroundAt(nextPx, nextPz), nextPz);

    // 3. 紧耦合零滞后冬瓜牵引物理：同帧响应，绝不落后一步
    const prevDx = this.dongguaPos[0], prevDz = this.dongguaPos[1], prevYaw = this.dongguaYaw;
    if (this.dragging && stepDt > 0) {
      const tx = this.playerPos.x - this.dongguaPos[0];
      const tz = this.playerPos.z - this.dongguaPos[1];
      const tDist = Math.hypot(tx, tz);
      const ux = tDist > 1e-5 ? tx / tDist : 0;
      const uz = tDist > 1e-5 ? tz / tDist : 0;

      const stretch = Math.max(0, tDist - this.cfg.tetherLenM);
      const rawTension = Clamp01(stretch / Math.max(0.04, this.cfg.tautSpanM));
      this.rawTension = rawTension;
      this.tension += (rawTension - this.tension) * (1 - Math.exp(-stepDt * 18));

      const pSpd = Math.hypot(this.playerVel.x, this.playerVel.z);
      const pulling = pSpd > 0.08 || rawTension > 0.14;
      const targetEx = pulling ? Clamp01(0.38 + Math.max(pSpd / 1.0, rawTension * 0.8) * 0.62) : 0.10;
      this.exertion += (targetEx - this.exertion) * (1 - Math.exp(-stepDt * 8));

      if (pulling) {
        this.heavePhase += stepDt * this.cfg.heaveHz * (0.72 + 0.45 * Clamp01(pSpd / 1.0));
        const curHalf = Math.floor(this.heavePhase * 2);
        if (curHalf > this.lastHeaveHalf) {
          this.lastHeaveHalf = curHalf;
          this.host.audio?.Play?.(curHalf % 2 ? "footstepDirt" : "footstepRubble", { volume: 0.42, pitch: 0.72 });
        }
      }
      const heaveRad = this.heavePhase * Math.PI * 2;
      this.heaveStroke = Math.pow(0.5 - 0.5 * Math.cos(heaveRad * 2), 1.85);

      let vx = this.dongguaVel[0], vz = this.dongguaVel[1];
      if (!this.stictionBroken && rawTension >= this.cfg.staticBreakTension) {
        this.stictionBroken = true;
      } else if (this.stictionBroken && rawTension < 0.06 && pSpd < 0.05 && Math.hypot(vx, vz) < 0.05) {
        this.stictionBroken = false;
        vx = 0; vz = 0;
      }

      if (this.stictionBroken && tDist > this.cfg.tetherLenM + 1e-4) {
        const pullA = this.cfg.pullAccelMps2 * Math.pow(rawTension, 0.75);
        vx += ux * pullA * stepDt;
        vz += uz * pullA * stepDt;
        const spd = Math.hypot(vx, vz);
        if (spd > 1e-5) {
          const drop = Math.min(spd, (this.cfg.kineticFrictionMps2 + Math.max(0, this.slopeGrade) * 2.5) * stepDt);
          const sc = ((spd - drop) / spd) * Math.exp(-this.cfg.velDampPerS * stepDt);
          vx *= sc; vz *= sc;
        }
        const spdNow = Math.hypot(vx, vz);
        if (spdNow > this.cfg.maxDragSpeedMps) {
          const cap = this.cfg.maxDragSpeedMps / spdNow;
          vx *= cap; vz *= cap;
        }
        const stepLen = Math.hypot(vx * stepDt, vz * stepDt);
        const maxPull = Math.max(0, tDist - this.cfg.tetherLenM);
        const k = stepLen > maxPull && stepLen > 1e-6 ? maxPull / stepLen : 1;
        this.dongguaPos[0] += vx * stepDt * k;
        this.dongguaPos[1] += vz * stepDt * k;

        // 不可拉伸土布刚性限距：绝不让冬瓜落后超过 hardTetherMaxM（消除「慢了一步」的橡皮筋时延）
        const rx = this.playerPos.x - this.dongguaPos[0];
        const rz = this.playerPos.z - this.dongguaPos[1];
        const rDist = Math.hypot(rx, rz);
        if (rDist > this.cfg.hardTetherMaxM && rDist > 1e-5) {
          const pullExtra = rDist - this.cfg.hardTetherMaxM;
          this.dongguaPos[0] += (rx / rDist) * pullExtra;
          this.dongguaPos[1] += (rz / rDist) * pullExtra;
        }

      } else {
        vx *= Math.exp(-stepDt * 12);
        vz *= Math.exp(-stepDt * 12);
      }
      // 全程角向随动：无论后退、横移还是大角度绕转，冬瓜与单被头端始终顺滑转向玩家（最大偏角硬限 ±18°），
      // 彻底杜绝玩家绕到冬瓜侧面把单被头角横拖穿模翻转
      if (tDist > 0.2) {
        const wantedYaw = Math.atan2(-ux, -uz);
        const yawErr = WrapAngle(wantedYaw - this.dongguaYaw);
        const maxAngularLagRad = 0.32; // ≈ 18.3°
        if (Math.abs(yawErr) > maxAngularLagRad) {
          this.dongguaYaw = WrapAngle(wantedYaw - Math.sign(yawErr) * maxAngularLagRad);
        } else if (Math.abs(yawErr) > 0.02) {
          const moved = Math.hypot(this.dongguaPos[0] - prevDx, this.dongguaPos[1] - prevDz);
          const turnScale = Math.min(1, 0.55 + moved / Math.max(1e-4, 0.9 * stepDt));
          this.dongguaYaw = ApproachAngle(this.dongguaYaw, wantedYaw, this.cfg.turnRateRadS * turnScale * stepDt);
        }
      }
      this.dongguaVel = [vx, vz];
      this.dongguaSpeedMps = Math.hypot(this.dongguaPos[0] - prevDx, this.dongguaPos[1] - prevDz) / stepDt;
    } else if (!this.dragging) {
      this.tension += (0 - this.tension) * (1 - Math.exp(-stepDt * 12));
      this.exertion += (0 - this.exertion) * (1 - Math.exp(-stepDt * 10));
      this.dongguaSpeedMps = 0;
    }
    this.dongguaDeltaYaw = WrapAngle(this.dongguaYaw - prevYaw);
    this.lastLagDistM = Math.hypot(this.playerPos.x - this.dongguaPos[0], this.playerPos.z - this.dongguaPos[1]);

    // 4. 更新重心沉降与屏幕发力暗角
    const targetDrop = this.dragging
      ? (this.crouched ? this.cfg.eyeDropCrouchM : this.cfg.eyeDropStandM)
      : 0;
    this.eyeDropCur += (targetDrop - this.eyeDropCur) * (1 - Math.exp(-stepDt * 8.5));
    const strain = Clamp01((0.25 + 0.55 * this.tension + 0.25 * this.heaveStroke) * this.exertion) * this.feelBlend;
    this._SetStrain(this.cameraMode === "firstPerson" ? strain * 0.44 : 0);

    // 5. 同帧更新单被布料 + 冬瓜 + 1:1 贴合世界空间双臂 + 第一人称准星交互提示
    this._SyncSceneFrame(stepDt);
    this._UpdateCrosshairHud();
  }

  UpdateCamera(dt = 0) {
    void dt;
    if (!this.active || this.disposed) return;
    const cam = this.host.camera;
    if (!cam) return;

    if (this.cameraMode === "orbit") {
      cam.clearViewOffset?.();
      const [dx, dz] = this.dongguaPos;
      const midX = (dx + this.playerPos.x) * 0.5;
      const midZ = (dz + this.playerPos.z) * 0.5;
      const midY = Math.max(this.GroundAt(midX, midZ), this.playerPos.y) + 0.48;
      const horiz = this.orbitRadius * Math.cos(this.orbitElevation);
      cam.position.set(
        midX + Math.sin(this.orbitAzimuth) * horiz,
        Math.max(0.20, midY + this.orbitRadius * Math.sin(this.orbitElevation)),
        midZ + Math.cos(this.orbitAzimuth) * horiz,
      );
      cam.lookAt(midX, midY, midZ);
      if (Math.abs(cam.fov - this.baseFovDeg) > 0.01) {
        cam.fov = this.baseFovDeg;
        cam.updateProjectionMatrix();
      }
      cam.updateMatrixWorld();
      return;
    }

    cam.clearViewOffset?.();
    const w = this.feelBlend;
    const effort = Clamp01(0.25 + this.tension * 0.75) * Clamp01(this.exertion);
    const phaseRad = this.heavePhase * Math.PI * 2;
    const swayX = Math.sin(phaseRad) * this.cfg.swayAmpM * effort * w;
    const bobY = (-Math.cos(phaseRad * 2) * 0.5 - 0.5) * this.cfg.bobAmpM * effort * w;
    const rollRad = Math.sin(phaseRad) * this.cfg.rollAmpRad * (0.25 + 0.75 * effort) * w;
    const pitchAdd = (this.cfg.pitchBaseRad * (0.45 + 0.55 * this.tension) - Math.cos(phaseRad * 2) * this.cfg.pitchHeaveRad * effort) * w;

    const baseEye = this.crouched ? this.cfg.eyeCrouchM : this.cfg.eyeStandM;
    const rightX = Math.cos(this.playerYaw), rightZ = -Math.sin(this.playerYaw);
    cam.position.set(
      this.playerPos.x + rightX * swayX,
      this.playerPos.y + baseEye - this.eyeDropCur + bobY,
      this.playerPos.z + rightZ * swayX,
    );
    cam.rotation.order = "YXZ";
    const minPitch = this.dragging ? -0.72 : -1.25;
    if (this.dragging && this.playerPitch < minPitch) this.playerPitch = minPitch;
    cam.rotation.set(Clamp(this.playerPitch + pitchAdd, minPitch - 0.04, 1.05), this.playerYaw, rollRad);

    const targetFov = this.baseFovDeg - this.cfg.fovNarrowDeg * (0.35 + 0.65 * this.tension) * w;
    if (Math.abs(cam.fov - targetFov) > 0.01) {
      cam.fov = targetFov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  /** 供测试脚本直接设置测试输入（按键 / 视角），不改变真实运行逻辑。 */
  SetTestInput({ keys = null, yaw = null, pitch = null, crouch = null } = {}) {
    if (Array.isArray(keys)) {
      this.keys.clear();
      for (const k of keys) this.keys.add(k);
    }
    if (Number.isFinite(yaw)) this.playerYaw = yaw;
    if (Number.isFinite(pitch)) this.playerPitch = Clamp(pitch, -1.25, 0.85);
    if (typeof crouch === "boolean") this.crouched = crouch;
  }

  State() {
    const blanket = this.puppets?.Probe?.("labBlanket")?.blanketCloth ?? null;
    const labCloth = this.puppets?.puppets?.get?.("labBlanket")?.body?.userData?.model?.blanket?.cloth?.cloth || null;
    let clothDiag = null;
    if (labCloth?.ready) {
      const rTail = labCloth.rows - 1, cols = labCloth.cols;
      const iTailL = rTail * cols, iTailR = rTail * cols + (cols - 1);
      clothDiag = {
        tuned: !!labCloth.cfg?._dragLabTuned,
        tether: labCloth.cfg?.tether ?? null,
        maxStepAll216Mm: this._clothMaxStepAll216Mm,
        dragReversalMm: this._clothDragReversalMm,
        tailLeftAboveGroundM: +(labCloth.x[iTailL * 3 + 1] - labCloth.groundY[iTailL]).toFixed(4),
        tailRightAboveGroundM: +(labCloth.x[iTailR * 3 + 1] - labCloth.groundY[iTailR]).toFixed(4),
      };
    }
    return {
      active: this.active,
      loading: this.loading,
      ready: this.ready,
      error: this.error,
      cameraMode: this.cameraMode,
      lockGrab: this.lockGrab,
      autoDemo: this.autoDemo,
      blanketVariant: this.blanketVariant,
      crouched: this.crouched,
      dragging: this.dragging,
      playerPos: [+this.playerPos.x.toFixed(3), +this.playerPos.y.toFixed(3), +this.playerPos.z.toFixed(3)],
      playerYaw: +this.playerYaw.toFixed(3),
      playerPitch: +this.playerPitch.toFixed(3),
      dongguaPos: [+this.dongguaPos[0].toFixed(3), +this.dongguaPos[1].toFixed(3)],
      dongguaYaw: +this.dongguaYaw.toFixed(3),
      dongguaSpeedMps: +this.dongguaSpeedMps.toFixed(3),
      lagDistM: +this.lastLagDistM.toFixed(3),
      handToCornerGapM: +this.handToCornerGapM.toFixed(4),
      wristBendDeg: this.wristBendDeg || { r: 0, l: 0 },
      armReachRatio: this.armReachRatio || { r: 0, l: 0 },
      armReachM: +(this.armReachM || 0).toFixed(3),
      fixedRestLengths: !!this.armRig?.fixedRestLengths,
      clothDiag,
      nearbyPrompt: this.nearbyPrompt,
      tension: +this.tension.toFixed(3),
      slopeGrade: +this.slopeGrade.toFixed(3),
      armsVisible: !!this.armRig?.root?.visible,
      cfg: {
        gripHeightM: this.cfg.gripHeightM,
        tetherLenM: this.cfg.tetherLenM,
        hardTetherMaxM: this.cfg.hardTetherMaxM,
        frontMaxH: this.cfg.frontMaxH,
        playerSpeedScale: this.cfg.playerSpeedScale,
      },
      blanket: blanket ? {
        headL: blanket.headL,
        headR: blanket.headR,
        overBodyCount: blanket.bodyClip?.overBodyCount ?? 0,
        maxOverBodyM: blanket.bodyClip?.maxOverBodyM ?? 0,
        coreMaxAboveBedM: blanket.bodyClip?.coreMaxAboveBedM ?? 0,
        flippedNormals: blanket.orientation?.flippedNormals ?? 0,
        twistedCorners: !!blanket.orientation?.twistedCorners,
        maxStretch: blanket.maxStretch,
        pressed: blanket.pressed,
      } : null,
    };
  }

  Dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.active = false;
    for (const off of this.listeners) off();
    this.listeners.length = 0;
    this.strainEl?.remove();
    this.strainEl = null;
    this.crosshairEl?.remove();
    this.crosshairEl = null;
    if (this.armRig) {
      const skels = new Set();
      this.armRig.root?.traverse?.((o) => { if (o.isSkinnedMesh) skels.add(o.skeleton); });
      this.armRig.Dispose?.();
      for (const sk of skels) sk.dispose();
      this.armRig = null;
    }
    this.puppets?.Dispose?.();
    this.puppets = null;
    this.root.removeFromParent();
    for (const res of this.resources) res?.dispose?.();
    this.resources.clear();
  }
}
