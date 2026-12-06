// ===========================================================================
// Script_EncounterRearguardRuntime.mjs —— 通用据点断后与可破坏穿院玩法运行时
//
// 纯数据驱动（配置全部来自 variant.playConfig.rearguard），本模块严守：
//   · 零节拍 ID 硬编码（遵守 Script_EncounterArchitectureTest 门禁）
//   · 零玩家可见硬编码中文（全部提示语与台词由 Data_LevelFlow*.mjs 纯 JSON 提供）
//   · 零 Math.random（全走确定性哈希）
//   · 零新增着色器采样器（全部道具使用标准 MeshStandardMaterial + 引擎既有 VFX/Combat/Audio/Interact 接口）
//
// 支持两类数据驱动机制：
//   1. breachHooks[beatId]：监听指定可破坏土坯墙被炸出豁口后自动解锁替代通道（如炸穿隔墙免等便门）；
//   2. arenas[beatId]：据点焦土断后循环——
//        · 柴草火障（长按 F / 步枪打爆红马灯 / 爆炸或友军掷弹筒引燃）→ 真火烟 VFX + 熏盲逼停突破战车；
//        · 铁桶延时鞭炮诱饵（单击 F 踢响并点延时引线）→ 4.5s 后爆响假机枪并引偏敌伴随 50mm 掷弹筒；
//        · 听声急袭的敌伴随八九式掷弹筒（严格按开火/诱饵热度触发，绝无读心计时器，实炸可破坏院墙）；
//        · 缴获八九式交友军（单击 F 交接，按 T 呼 5 发间瞄 50mm 校射，可轰敌群或远程点火障）；
//        · 全事件驱动撤退收尾（必须火障阻断战车且牵制进度达标或清敌，吹哨发双红信号弹衔接空袭）。
// ===========================================================================
import * as THREE from "three";

const INTERACT_TAG = "encounterRearguard";
const UP = new THREE.Vector3(0, 1, 0);

function FormatTemplate(template, vars = {}) {
  if (typeof template !== "string" || !template) return "";
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_, key) => (vars[key] !== undefined ? String(vars[key]) : ""));
}

function HashUnit(seed) {
  let h = 2166136261;
  const text = String(seed);
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 16777619) >>> 0;
  }
  return (h % 10000) / 10000;
}

function PointInBounds(x, z, bounds) {
  if (!Array.isArray(bounds) || bounds.length < 4) return false;
  return x >= bounds[0] && x <= bounds[1] && z >= bounds[2] && z <= bounds[3];
}

function RayDistanceToPoint(origin, dir, target) {
  const vx = target.x - origin.x;
  const vy = target.y - origin.y;
  const vz = target.z - origin.z;
  const along = vx * dir.x + vy * dir.y + vz * dir.z;
  if (along <= 0) return { along, perp: Infinity };
  const px = vx - dir.x * along;
  const py = vy - dir.y * along;
  const pz = vz - dir.z * along;
  return { along, perp: Math.hypot(px, py, pz) };
}

function DisposeMeshTree(group) {
  if (!group) return;
  const geometries = new Set();
  const materials = new Set();
  group.traverse((obj) => {
    if (obj.geometry) geometries.add(obj.geometry);
    if (obj.material) {
      for (const m of [obj.material].flat()) if (m) materials.add(m);
    }
  });
  group.removeFromParent();
  for (const g of geometries) g.dispose?.();
  for (const m of materials) m.dispose?.();
}

export class EncounterRearguardRuntime {
  constructor(host, variant = null, { groundAt = null } = {}) {
    this.host = host;
    this.variant = variant;
    this.groundAt = groundAt;
    this.config = variant?.playConfig?.rearguard || variant?.rearguard || null;
    this.activeBeatId = null;
    this.activeArena = null;
    this.disposed = false;

    this.root = null;
    this.fxHandles = [];
    this.flares = [];
    this.barricades = new Map();
    this.decoys = new Map();
    this.crateVisual = null;
    this.crateTubeMesh = null;

    this.breachedBlocks = new Set();
    this.scoredWallBreaches = 0;
    this.breachHooksFired = new Set();

    this.evacProgress = 0;
    this.tankStalled = false;
    this.tankHaltPos = null;
    this.lastTankRicochetHintAt = -99;
    this.scoredKillIds = new Set();

    this.allyMortarEquipped = false;
    this.allyMortarShells = 0;
    this.allyMortarCooldown = 0;
    this.allySalvos = [];

    this.yardHeat = new Map();
    this.enemyMortarCooldown = 0;
    this.enemyMortarSalvo = null;
    this.pendingFooledChecks = [];
    this.fooledMortars = 0;

    this.retreatTriggered = false;
    this.retreatTimer = 0;
    this.completed = false;
    this.pendingFacts = [];

    this.elapsed = 0;
    this.lastPlayerShots = host?.state?.playerShots ?? 0;
    this.lastPlayerGrenades = (host?.state?.grenades ?? 0) + (host?.state?.bundles ?? 0);

    this.speechLine = null;
    this.speechUntil = 0;
    this.bannerText = "";
    this.bannerUntil = 0;

    this.tmpA = new THREE.Vector3();
    this.tmpB = new THREE.Vector3();
    this.tmpDir = new THREE.Vector3();
  }

  Ground(x, z) {
    if (this.groundAt) {
      const y = this.groundAt(x, z);
      if (Number.isFinite(y)) return y;
    }
    return this.host?.battlefield?.GroundHeight?.(x, z) ?? 0;
  }

  SetVariant(variant) {
    this.variant = variant;
    this.config = variant?.playConfig?.rearguard || variant?.rearguard || null;
    this.Reset();
  }

  PushSpeech(speech, durationS = 5.5) {
    if (!speech || !speech.text) return;
    this.speechLine = {
      id: `rearguard_speech_${Math.round(this.elapsed * 10)}_${speech.actorId || "ally"}`,
      actorId: speech.actorId || null,
      name: speech.name || "",
      text: speech.text,
      order: false,
    };
    this.speechUntil = this.elapsed + durationS;
  }

  PushBanner(text, durationS = 4.2) {
    if (!text) return;
    this.bannerText = text;
    this.bannerUntil = this.elapsed + durationS;
    this.host?.hud?.ShowHint?.(text, Math.min(4.5, durationS));
  }

  ActiveSpeech() {
    if (!this.speechLine || this.elapsed > this.speechUntil) return null;
    return this.speechLine;
  }

  ActiveBanner() {
    if (!this.bannerText || this.elapsed > this.bannerUntil) return "";
    return this.bannerText;
  }

  AddEvacProgress(amount) {
    if (!this.activeArena || !(amount > 0)) return 0;
    const target = this.activeArena.evacTarget || 100;
    const prev = this.evacProgress;
    this.evacProgress = Math.min(target, this.evacProgress + amount);
    return this.evacProgress - prev;
  }

  _UnmountArena() {
    this.host?.interact?.Clear?.(INTERACT_TAG);
    for (const handle of this.fxHandles) {
      if (handle != null) this.host?.vfx?.RemoveSmokeSource?.(handle);
    }
    this.fxHandles.length = 0;
    for (const flare of this.flares) {
      if (flare.smokeHandle != null) this.host?.vfx?.RemoveSmokeSource?.(flare.smokeHandle);
      if (flare.mesh) DisposeMeshTree(flare.mesh);
    }
    this.flares.length = 0;
    if (this.root) {
      DisposeMeshTree(this.root);
      this.root = null;
    }
    this.barricades.clear();
    this.decoys.clear();
    this.crateVisual = null;
    this.crateTubeMesh = null;
    this.activeArena = null;
  }

  Reset() {
    this._UnmountArena();
    this.activeBeatId = null;
    this.breachedBlocks.clear();
    this.scoredWallBreaches = 0;
    this.breachHooksFired.clear();
    this.evacProgress = 0;
    this.tankStalled = false;
    this.tankHaltPos = null;
    this.lastTankRicochetHintAt = -99;
    this.scoredKillIds.clear();
    this.allyMortarEquipped = false;
    this.allyMortarShells = 0;
    this.allyMortarCooldown = 0;
    this.allySalvos.length = 0;
    this.yardHeat.clear();
    this.enemyMortarCooldown = 0;
    this.enemyMortarSalvo = null;
    this.pendingFooledChecks.length = 0;
    this.fooledMortars = 0;
    this.retreatTriggered = false;
    this.retreatTimer = 0;
    this.completed = false;
    this.pendingFacts.length = 0;
    this.elapsed = 0;
    this.lastPlayerShots = this.host?.state?.playerShots ?? 0;
    this.lastPlayerGrenades = (this.host?.state?.grenades ?? 0) + (this.host?.state?.bundles ?? 0);
    this.speechLine = null;
    this.speechUntil = 0;
    this.bannerText = "";
    this.bannerUntil = 0;
  }

  _BuildBarricadeVisual(spec, gy) {
    if (!this.root) return null;
    const g = new THREE.Group();
    g.name = `RearguardProp_${spec.id}`;
    g.position.set(spec.pos[0], gy, spec.pos[1]);
    g.rotation.y = ((spec.yawDeg || 0) * Math.PI) / 180;

    const woodMat = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.92, metalness: 0.04 });
    const strawMat = new THREE.MeshStandardMaterial({ color: 0xb99a56, roughness: 0.96, metalness: 0.0 });
    const oilMat = new THREE.MeshStandardMaterial({ color: 0x221b14, roughness: 0.42, metalness: 0.15 });
    const lanternMat = new THREE.MeshStandardMaterial({
      color: 0xff4c1e,
      emissive: 0xff3b12,
      emissiveIntensity: 2.3,
      roughness: 0.25,
      metalness: 0.1,
    });
    const ironMat = new THREE.MeshStandardMaterial({ color: 0x2e2e30, roughness: 0.6, metalness: 0.75 });

    // Cart bed / timber frame
    const bed = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.42, 1.35), woodMat);
    bed.position.set(0, 0.56, 0);
    bed.castShadow = true;
    bed.receiveShadow = true;
    g.add(bed);

    // Two spoked wooden wheels (simplified cylinders)
    const wheelGeo = new THREE.CylinderGeometry(0.45, 0.45, 0.12, 14);
    wheelGeo.rotateX(Math.PI / 2);
    for (const side of [-0.74, 0.74]) {
      const wheel = new THREE.Mesh(wheelGeo, woodMat);
      wheel.position.set(0, 0.45, side);
      wheel.castShadow = true;
      g.add(wheel);
    }

    // Dry straw / brushwood pile loaded high on cart
    const strawA = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.72, 1.24), strawMat);
    strawA.position.set(-0.08, 1.06, 0);
    strawA.rotation.z = 0.06;
    strawA.castShadow = true;
    strawA.receiveShadow = true;
    g.add(strawA);

    const strawB = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.55, 1.02), strawMat);
    strawB.position.set(0.18, 1.32, 0.04);
    strawB.rotation.y = 0.18;
    strawB.castShadow = true;
    g.add(strawB);

    // Broken oil jug stain on top
    const stain = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.46, 0.06, 12), oilMat);
    stain.position.set(0.1, 1.59, 0);
    g.add(stain);

    // Lantern hanger pole + crossbar + bright shootable red kerosene lantern hanging cleanly above straw
    const off = spec.lanternOffset || [0, 2.08, 0];
    const poleH = Math.max(2.1, off[1] + 0.32);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, poleH, 8), woodMat);
    pole.position.set(off[0] - 0.42, poleH * 0.5, off[2]);
    g.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.06, 0.06), woodMat);
    arm.position.set(off[0] - 0.16, poleH - 0.06, off[2]);
    g.add(arm);

    const lanternPivot = new THREE.Group();
    lanternPivot.position.set(off[0], off[1], off[2]);
    const lanternCap = new THREE.Mesh(new THREE.ConeGeometry(0.18, 0.14, 10), ironMat);
    lanternCap.position.y = 0.21;
    const lanternGlass = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 0.34, 10), lanternMat);
    const lanternBase = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.18, 0.09, 10), ironMat);
    lanternBase.position.y = -0.20;
    lanternPivot.add(lanternCap, lanternGlass, lanternBase);
    g.add(lanternPivot);

    this.root.add(g);
    return { group: g, lanternPivot, strawMat, woodMat };
  }

  _BuildDecoyVisual(spec, gy) {
    if (!this.root) return null;
    const g = new THREE.Group();
    g.name = `RearguardProp_${spec.id}`;
    g.position.set(spec.pos[0], gy, spec.pos[1]);

    const tinMat = new THREE.MeshStandardMaterial({ color: 0x7c848c, roughness: 0.42, metalness: 0.78 });
    const crackerMat = new THREE.MeshStandardMaterial({ color: 0xb92c24, roughness: 0.78, metalness: 0.05 });
    const sparkMat = new THREE.MeshStandardMaterial({
      color: 0xffc84a,
      emissive: 0xff8c1a,
      emissiveIntensity: 0,
      roughness: 0.3,
    });

    const bucket = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.19, 0.44, 14), tinMat);
    bucket.position.y = 0.22;
    bucket.castShadow = true;
    bucket.receiveShadow = true;
    g.add(bucket);

    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.02, 8, 16), tinMat);
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.44;
    g.add(rim);

    const crackers = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.16, 10), crackerMat);
    crackers.position.set(0.03, 0.46, 0);
    g.add(crackers);

    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), sparkMat);
    spark.position.set(0.05, 0.58, 0);
    spark.visible = false;
    g.add(spark);

    this.root.add(g);
    return { group: g, bucket, spark, sparkMat };
  }

  _BuildMortarCrateVisual(spec, gy) {
    if (!this.root) return null;
    const g = new THREE.Group();
    g.name = `RearguardProp_${spec.crateId}`;
    g.position.set(spec.pos[0], gy, spec.pos[1]);

    const crateMat = new THREE.MeshStandardMaterial({ color: 0x5d4c33, roughness: 0.9, metalness: 0.05 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x32363a, roughness: 0.48, metalness: 0.82 });
    const brassMat = new THREE.MeshStandardMaterial({ color: 0xb5954b, roughness: 0.42, metalness: 0.65 });

    const crate = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.44, 0.54), crateMat);
    crate.position.y = 0.22;
    crate.castShadow = true;
    crate.receiveShadow = true;
    g.add(crate);

    const tubeGroup = new THREE.Group();
    tubeGroup.position.set(0, 0.52, 0);
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.048, 0.68, 12), steelMat);
    tube.rotation.z = 0.62;
    tube.castShadow = true;
    const basePlate = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.05, 0.14), steelMat);
    basePlate.position.set(0.24, -0.06, 0);
    tubeGroup.add(tube, basePlate);
    g.add(tubeGroup);

    // 5 brass-tipped 50mm shells racked beside the tube
    for (let i = 0; i < 5; i += 1) {
      const shell = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.14, 8), brassMat);
      shell.position.set(-0.28 + i * 0.075, 0.50, 0.16);
      g.add(shell);
    }

    this.root.add(g);
    this.crateVisual = g;
    this.crateTubeMesh = tubeGroup;
    return g;
  }

  _MountArena(beatId, arenaSpec) {
    this._UnmountArena();
    this.activeBeatId = beatId;
    this.activeArena = arenaSpec;
    this.evacProgress = 0;
    this.tankStalled = false;
    this.tankHaltPos = null;
    this.scoredKillIds.clear();
    this.scoredWallBreaches = 0;
    this.allyMortarEquipped = false;
    this.allyMortarShells = arenaSpec.allyMortar?.shells ?? 5;
    this.allyMortarCooldown = 0;
    this.allySalvos.length = 0;
    this.yardHeat.clear();
    for (const yard of arenaSpec.yards || []) this.yardHeat.set(yard.id, 0);
    this.enemyMortarCooldown = 0.5;
    this.enemyMortarSalvo = null;
    this.pendingFooledChecks.length = 0;
    this.fooledMortars = 0;
    this.retreatTriggered = false;
    this.retreatTimer = 0;
    this.completed = false;
    this.pendingFacts.length = 0;

    if (this.host?.scene?.add) {
      this.root = new THREE.Group();
      this.root.name = `EncounterRearguard_${beatId}`;
      this.host.scene.add(this.root);
    }

    for (const spec of arenaSpec.fireBarricades || []) {
      const gy = this.Ground(spec.pos[0], spec.pos[1]);
      const visual = this._BuildBarricadeVisual(spec, gy);
      const off = spec.lanternOffset || [0, 1.48, 0];
      const lanternWorld = new THREE.Vector3(spec.pos[0] + off[0], gy + off[1], spec.pos[1] + off[2]);
      this.barricades.set(spec.id, { spec, gy, lit: false, visual, lanternWorld });
      this.host?.interact?.Register?.({
        id: spec.id,
        kind: "fire",
        gesture: "hold",
        seconds: spec.holdSeconds ?? 1.0,
        label: spec.label,
        position: { x: spec.pos[0], y: gy + 0.9, z: spec.pos[1] },
        reachM: spec.reachM ?? 3.4,
        facingDot: 0.15,
        priority: 90,
        once: true,
        tag: INTERACT_TAG,
        Enabled: () => {
          const entry = this.barricades.get(spec.id);
          return !!entry && !entry.lit && !this.completed;
        },
        OnComplete: () => this.IgniteBarricade(spec.id, "interact"),
      });
    }

    for (const spec of arenaSpec.decoyBuckets || []) {
      const gy = this.Ground(spec.pos[0], spec.pos[1]);
      const visual = this._BuildDecoyVisual(spec, gy);
      this.decoys.set(spec.id, {
        spec,
        gy,
        visual,
        fuseLeft: 0,
        burstLeft: 0,
        burstTimer: 0,
        cooldownLeft: 0,
        triggeredCount: 0,
      });
      this.host?.interact?.Register?.({
        id: spec.id,
        kind: "interact",
        gesture: "tap",
        label: spec.label,
        position: { x: spec.pos[0], y: gy + 0.55, z: spec.pos[1] },
        reachM: spec.reachM ?? 2.9,
        facingDot: null,
        priority: 84,
        once: false,
        cooldownS: spec.cooldownS ?? 10.0,
        tag: INTERACT_TAG,
        Enabled: () => {
          const entry = this.decoys.get(spec.id);
          return !!entry && entry.fuseLeft <= 0 && entry.cooldownLeft <= 0 && !this.completed;
        },
        OnComplete: () => this.TriggerDecoy(spec.id),
      });
    }

    if (arenaSpec.allyMortar) {
      const am = arenaSpec.allyMortar;
      const gy = this.Ground(am.pos[0], am.pos[1]);
      this._BuildMortarCrateVisual(am, gy);
      this.host?.interact?.Register?.({
        id: am.crateId,
        kind: "interact",
        gesture: "tap",
        label: am.pickupLabel,
        position: { x: am.pos[0], y: gy + 0.65, z: am.pos[1] },
        reachM: am.reachM ?? 3.2,
        facingDot: null,
        priority: 92,
        once: true,
        tag: INTERACT_TAG,
        Enabled: () => !this.allyMortarEquipped && !this.completed,
        OnComplete: () => this.EquipAllyMortar(),
      });
    }
  }

  IgniteBarricade(id, source = "interact") {
    const entry = this.barricades.get(id);
    if (!entry || entry.lit || !this.activeArena) return false;
    entry.lit = true;
    const { spec, gy, visual } = entry;
    const pos = new THREE.Vector3(spec.pos[0], gy + 0.35, spec.pos[1]);

    if (visual) {
      if (visual.lanternPivot) visual.lanternPivot.visible = false;
      visual.strawMat?.color?.setHex(0x28211b);
      visual.woodMat?.color?.setHex(0x221a14);
    }

    const vfx = this.host?.vfx;
    vfx?.Explosion?.(pos, { kind: "grenade", radius: 4.5 });
    const hFire = vfx?.SceneEffect?.(pos, "FireMedium", { scale: 1.3 });
    if (hFire) this.fxHandles.push(hFire);
    const hGround = vfx?.SceneEffect?.(new THREE.Vector3(spec.pos[0], gy + 0.12, spec.pos[1]), "GroundFire", { scale: 1.35 });
    if (hGround) this.fxHandles.push(hGround);
    const hSmoke = vfx?.SmokeSource?.(
      { x: spec.pos[0], y: gy + 0.65, z: spec.pos[1] },
      { kind: "black", rate: 10, radius: 1.9, rise: 1.45, sizeStart: 1.9, sizeEnd: 7.4, life: 5.8, opacity: 0.34 },
    );
    if (hSmoke) this.fxHandles.push(hSmoke);

    this.host?.audio?.Play?.("explosionMid", { position: pos, volume: 0.9 });
    this.host?.ai?.NoteStimulus?.("explosion", pos, { side: "nra", loudnessM: 46 });

    const firstLit = !this.tankStalled;
    this.tankStalled = true;
    if (firstLit || !this.tankHaltPos) this.tankHaltPos = [...(spec.tankHaltPos || [spec.pos[0] + 8, spec.pos[1]])];
    if (this.activeArena.scorchedSignal) this.pendingFacts.push(this.activeArena.scorchedSignal);

    const pts = this.activeArena.points?.fireBarricade ?? 35;
    this.AddEvacProgress(firstLit ? pts : Math.round(pts * 0.55));
    if (spec.speech) this.PushSpeech(spec.speech, 6.0);
    if (this.activeArena.ui?.tankStalledBadge) {
      const srcLabel = this.activeArena.ui.igniteSourceLabels?.[source] || this.activeArena.ui.igniteSourceLabels?.interact || "";
      const banner = srcLabel && this.activeArena.ui.igniteBannerFmt
        ? FormatTemplate(this.activeArena.ui.igniteBannerFmt, { badge: this.activeArena.ui.tankStalledBadge, source: srcLabel })
        : this.activeArena.ui.tankStalledBadge;
      this.PushBanner(banner, 4.0);
    }
    return true;
  }

  TriggerDecoy(id) {
    const entry = this.decoys.get(id);
    if (!entry || entry.fuseLeft > 0 || entry.cooldownLeft > 0 || !this.activeArena) return false;
    const { spec, gy } = entry;
    const pos = new THREE.Vector3(spec.pos[0], gy + 0.45, spec.pos[1]);
    entry.fuseLeft = spec.delaySeconds ?? 4.5;
    entry.cooldownLeft = spec.cooldownS ?? 10.0;
    entry.triggeredCount += 1;

    this.host?.audio?.Play?.("impactMetal", { position: pos, volume: 0.96, pitch: 0.84 });
    this.host?.audio?.Play?.("grenadeFuseHiss", { position: pos, volume: 0.72 });
    this.host?.ai?.NoteStimulus?.("gunshot", pos, { side: "nra", loudnessM: (spec.noiseRadiusM ?? 42) * 0.65 });
    if (this.activeArena.ui?.decoyClankHint) this.PushBanner(this.activeArena.ui.decoyClankHint, 3.8);
    return true;
  }

  EquipAllyMortar() {
    if (this.allyMortarEquipped || !this.activeArena?.allyMortar) return false;
    const am = this.activeArena.allyMortar;
    this.allyMortarEquipped = true;
    this.allyMortarShells = am.shells ?? 5;
    this.allyMortarCooldown = 0;
    if (this.crateTubeMesh) this.crateTubeMesh.visible = false;
    this.host?.audio?.Play?.("gearRattle", { volume: 0.85, pitch: 0.92 });
    if (am.pickupSpeech) this.PushSpeech(am.pickupSpeech, 6.2);
    return true;
  }

  _ResolveAimTarget(maxRangeM = 85) {
    const player = this.host?.player;
    const camera = this.host?.camera;
    const bf = this.host?.battlefield;
    if (!player) return null;
    const eye = player.EyePosition
      ? this.tmpA.copy(player.EyePosition)
      : this.tmpA.set(player.position.x, (player.position.y || 0) + (player.eyeHeight || 1.55), player.position.z);
    if (camera?.getWorldDirection) {
      camera.getWorldDirection(this.tmpDir);
    } else if (player.ViewDirection) {
      player.ViewDirection(this.tmpDir);
    } else {
      const yaw = player.yaw || 0;
      const pitch = player.pitch || 0;
      this.tmpDir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).normalize();
    }

    const hit = bf?.Raycast?.(eye, this.tmpDir, maxRangeM, { terrain: true });
    if (hit) {
      const dist = hit.t ?? hit.distance ?? 0;
      if (dist > 0.5) {
        return new THREE.Vector3(eye.x + this.tmpDir.x * dist, eye.y + this.tmpDir.y * dist, eye.z + this.tmpDir.z * dist);
      }
    }
    const flatDist = Math.min(maxRangeM, Math.max(18, this.tmpDir.y < -0.05 ? Math.min(maxRangeM, (eye.y - this.Ground(eye.x, eye.z)) / Math.max(0.05, -this.tmpDir.y)) : 36));
    const tx = eye.x + this.tmpDir.x * flatDist;
    const tz = eye.z + this.tmpDir.z * flatDist;
    return new THREE.Vector3(tx, this.Ground(tx, tz), tz);
  }

  CallAllyMortar(explicitTarget = null) {
    if (!this.activeArena?.allyMortar || !this.allyMortarEquipped || this.completed) return false;
    const am = this.activeArena.allyMortar;
    if (this.allyMortarCooldown > 0) return false;
    if (this.allyMortarShells <= 0) {
      this.PushBanner(am.emptyHint, 3.0);
      return false;
    }
    const target = explicitTarget
      ? new THREE.Vector3(explicitTarget.x ?? explicitTarget[0], explicitTarget.y ?? this.Ground(explicitTarget.x ?? explicitTarget[0], explicitTarget.z ?? explicitTarget[1]), explicitTarget.z ?? explicitTarget[1])
      : this._ResolveAimTarget(am.maxRangeM ?? 85);
    if (!target) return false;
    const playerPos = this.host?.player?.position;
    if (playerPos) {
      const dist = Math.hypot(target.x - playerPos.x, target.z - playerPos.z);
      if (dist < (am.minRangeM ?? 12)) {
        this.PushBanner(am.tooCloseHint, 2.8);
        return false;
      }
    }
    this.allyMortarShells -= 1;
    this.allyMortarCooldown = am.cooldownS ?? 3.5;
    this.allySalvos.push({
      target,
      relayLeft: am.relayDelayS ?? 1.25,
      fired: false,
      impactLeft: am.flightS ?? 2.5,
    });
    if (am.callSpeech) this.PushSpeech(am.callSpeech, 3.6);
    return true;
  }

  OnKey(detail) {
    if (!this.activeArena || this.completed) return undefined;
    if (detail?.code === "KeyT" && this.allyMortarEquipped) {
      if (detail.down && !detail.repeat) this.CallAllyMortar();
      return true;
    }
    return undefined;
  }

  OnBlast(event) {
    if (!this.activeArena || !event?.position || this.completed) return;
    const bp = event.position;
    const bx = bp.x ?? bp[0] ?? 0;
    const bz = bp.z ?? bp[2] ?? bp[1] ?? 0;
    for (const [id, entry] of this.barricades) {
      if (entry.lit) continue;
      const maxR = (entry.spec.burnRadiusM ?? 5.5) + 1.5;
      if (Math.hypot(bx - entry.spec.pos[0], bz - entry.spec.pos[1]) <= maxR) {
        this.IgniteBarricade(id, event.kind === "Shell50" ? "mortar" : "blast");
      }
    }
  }

  OnTankBulletHit(tankId) {
    if (!this.activeArena || this.tankStalled || tankId !== this.activeArena.tankId) return;
    if (this.elapsed - this.lastTankRicochetHintAt >= 6.0) {
      this.lastTankRicochetHintAt = this.elapsed;
      this.PushBanner(this.activeArena.ui?.needFireTank, 4.2);
    }
  }

  _CheckLanternShot() {
    const player = this.host?.player;
    const camera = this.host?.camera;
    if (!player) return;
    const eye = player.EyePosition
      ? this.tmpA.copy(player.EyePosition)
      : this.tmpA.set(player.position.x, (player.position.y || 0) + (player.eyeHeight || 1.55), player.position.z);
    if (camera?.getWorldDirection) camera.getWorldDirection(this.tmpDir);
    else if (player.ViewDirection) player.ViewDirection(this.tmpDir);
    else {
      const yaw = player.yaw || 0;
      const pitch = player.pitch || 0;
      this.tmpDir.set(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)).normalize();
    }
    const bf = this.host?.battlefield;
    for (const [id, entry] of this.barricades) {
      if (entry.lit) continue;
      const { along, perp } = RayDistanceToPoint(eye, this.tmpDir, entry.lanternWorld);
      const hitRadius = entry.spec.lanternRadiusM ?? 0.65;
      if (along < 0.5 || along > 58 || perp > hitRadius) continue;
      const wallHit = bf?.Raycast?.(eye, this.tmpDir, along, { terrain: true });
      const wallDist = wallHit ? (wallHit.t ?? wallHit.distance ?? Infinity) : Infinity;
      if (wallDist >= along - 0.9) {
        this.IgniteBarricade(id, "shot");
        return;
      }
    }
  }

  _FindYardForPoint(x, z) {
    for (const yard of this.activeArena?.yards || []) {
      if (PointInBounds(x, z, yard.bounds)) return yard;
    }
    return null;
  }

  _QueueEnemyMortarSalvo(yard) {
    const em = this.activeArena?.enemyMortar;
    if (!em || !yard || this.enemyMortarSalvo || this.enemyMortarCooldown > 0 || this.retreatTriggered) return false;
    this.yardHeat.set(yard.id, 0);
    const spotterPos = new THREE.Vector3(em.spotterPos[0], this.Ground(em.spotterPos[0], em.spotterPos[1]) + 1.4, em.spotterPos[1]);
    this.host?.audio?.Play?.("whistleShort", { position: spotterPos, volume: 0.95 });
    if (em.spotterHint) this.PushBanner(em.spotterHint, 3.6);

    const wallTargets = yard.wallTargets || [];
    const pickIdx = Math.floor(HashUnit(`${yard.id}:${Math.round(this.elapsed * 2)}`) * Math.max(1, wallTargets.length));
    const wallPt = wallTargets[pickIdx] || yard.center;
    const angle = HashUnit(`${yard.id}:bracket:${Math.round(this.elapsed)}`) * Math.PI * 2;
    const offsetM = em.bracketOffsetM ?? 3.4;
    const targets = [
      [yard.center[0] + Math.cos(angle) * offsetM, yard.center[1] + Math.sin(angle) * offsetM],
      [wallPt[0], wallPt[1]],
      [yard.center[0], yard.center[1]],
    ].slice(0, em.salvoRounds ?? 3);

    this.enemyMortarSalvo = {
      yardId: yard.id,
      yardCenter: [...yard.center],
      targets,
      roundIndex: 0,
      nextFireIn: em.whistleLeadS ?? 1.4,
    };
    this.enemyMortarCooldown = (em.cooldownS ?? 9.0) + (em.whistleLeadS ?? 1.4) + targets.length * (em.salvoIntervalS ?? 1.35);
    return true;
  }

  _FireEnemyMortarRound(salvo) {
    const em = this.activeArena.enemyMortar;
    const targetXZ = salvo.targets[salvo.roundIndex];
    const pitY = this.Ground(em.pitPos[0], em.pitPos[1]);
    const from = new THREE.Vector3(em.pitPos[0], pitY + 1.1, em.pitPos[1]);
    const ty = this.Ground(targetXZ[0], targetXZ[1]);
    const target = new THREE.Vector3(targetXZ[0], ty, targetXZ[1]);
    const flight = em.flightS ?? 2.8;

    this.host?.audio?.Play?.("launcherPop", { position: from, volume: 0.85 });
    this.host?.audio?.Play?.("shellIncoming", { position: target, volume: 0.72 });
    this.host?.vfx?.Impact?.(new THREE.Vector3(em.pitPos[0], pitY + 4.4, em.pitPos[1]), UP, "dirt", { weaponKind: "grenade" });
    this.host?.vfx?.IncomingMarker?.(target, flight, { radius: em.blastRadiusM ?? 5.4, color: 0xff5a2c });

    this.host?.combat?.FireShell?.(from, target, {
      flight,
      kind: "Shell50",
      radius: em.blastRadiusM ?? 5.4,
      damage: salvo.roundIndex === 0 ? Math.round((em.blastDamage ?? 46) * 0.65) : (em.blastDamage ?? 46),
      warn: true,
      warnRadius: (em.blastRadiusM ?? 5.4) + 2.2,
      side: "ija",
    });

    if (salvo.roundIndex === Math.min(1, salvo.targets.length - 1)) {
      this.pendingFooledChecks.push({
        yardId: salvo.yardId,
        yardCenter: [...salvo.yardCenter],
        timeLeft: flight + 0.15,
      });
    }
  }

  _UpdateDestructionHooks(beatId, plan) {
    const core = this.host?.battlefield?.destruction?.core;
    if (!core?.piecesBySourceBlock) return;

    const CheckBlockBroken = (blockId) => {
      if (this.breachedBlocks.has(blockId)) return false;
      const list = core.piecesBySourceBlock.get(blockId);
      if (!list?.length) return false;
      for (const item of list) {
        const piece = typeof item === "string" ? core.pieces.get(item) : item;
        if (piece && piece.aliveClusters < piece.clusters.length) {
          this.breachedBlocks.add(blockId);
          return true;
        }
      }
      return false;
    };

    const hook = this.config?.breachHooks?.[beatId];
    if (hook && !this.breachHooksFired.has(beatId)) {
      let breached = false;
      for (const blockId of hook.blockIds || []) {
        if (CheckBlockBroken(blockId)) breached = true;
      }
      if (breached) {
        this.breachHooksFired.add(beatId);
        for (const sig of hook.signals || []) this.pendingFacts.push(sig);
        if (plan && hook.grantAction && plan.gate?.action === hook.grantAction && !plan.interacted.has(beatId)) {
          plan.Interact();
        }
        if (hook.speech) this.PushSpeech(hook.speech, 5.2);
        if (hook.hint) this.PushBanner(hook.hint, 4.0);
      }
    }

    if (this.activeArena?.destructibleWallIds?.length) {
      const maxScored = this.activeArena.maxScoredWallBreaches ?? 3;
      const pts = this.activeArena.points?.wallBreach ?? 10;
      for (const blockId of this.activeArena.destructibleWallIds) {
        if (!CheckBlockBroken(blockId)) continue;
        if (this.scoredWallBreaches < maxScored) {
          this.scoredWallBreaches += 1;
          this.AddEvacProgress(pts);
          const msg = FormatTemplate(this.activeArena.ui?.wallBreachedFmt, { pts });
          if (msg) this.PushBanner(msg, 3.6);
        }
      }
    }
  }

  _LaunchRetreatFlares() {
    const arena = this.activeArena;
    if (!arena) return;
    for (const spec of arena.flares || []) {
      const gy = this.Ground(spec.from[0], spec.from[1]);
      let mesh = null;
      if (this.root) {
        const grp = new THREE.Group();
        const orbMat = new THREE.MeshStandardMaterial({
          color: 0xff2222,
          emissive: 0xff1e14,
          emissiveIntensity: 3.4,
          roughness: 0.2,
        });
        const orb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 10, 10), orbMat);
        grp.add(orb);
        grp.position.set(spec.from[0], gy + 1.5, spec.from[1]);
        grp.visible = false;
        this.root.add(grp);
        mesh = grp;
      }
      this.flares.push({
        spec,
        gy,
        delayLeft: spec.delayS ?? 0,
        launched: false,
        age: 0,
        mesh,
        smokeHandle: null,
      });
    }
  }

  _UpdateFlares(dt) {
    for (const flare of this.flares) {
      if (!flare.launched) {
        flare.delayLeft -= dt;
        if (flare.delayLeft > 0) continue;
        flare.launched = true;
        const from = new THREE.Vector3(flare.spec.from[0], flare.gy + 1.8, flare.spec.from[1]);
        this.host?.audio?.Play?.("flareLaunch", { position: from, volume: 0.92 });
        this.host?.audio?.Play?.("flareIgnite", { position: from, volume: 0.85 });
        if (flare.mesh) flare.mesh.visible = true;
        flare.smokeHandle = this.host?.vfx?.SmokeSource?.(
          { x: from.x, y: from.y + 4.0, z: from.z },
          { kind: "smoke", rate: 6, radius: 0.55, rise: 1.8, sizeStart: 0.65, sizeEnd: 3.2, life: 3.5, opacity: 0.28 },
        ) ?? null;
      }
      flare.age += dt;
      const t = Math.min(1, flare.age / 2.2);
      const x = flare.spec.from[0] + (flare.spec.at[0] - flare.spec.from[0]) * t;
      const z = flare.spec.from[1] + (flare.spec.at[1] - flare.spec.from[1]) * t;
      const y = flare.gy + 1.8 + 42.0 * (2 * t - t * t);
      if (flare.mesh) flare.mesh.position.set(x, y, z);
    }
  }

  Update(dt, frame, { plan = null, entries = null } = {}) {
    const out = { facts: [], tankOverrides: new Map() };
    if (this.disposed || !this.config) return out;

    const beatId = frame?.beat?.id || null;
    const arenaSpec = beatId ? (this.config.arenas?.[beatId] || null) : null;
    if (arenaSpec && this.activeBeatId !== beatId) {
      this._MountArena(beatId, arenaSpec);
    } else if (!arenaSpec && this.activeArena) {
      this._UnmountArena();
      this.activeBeatId = beatId;
    }

    const safeDt = Math.max(0, Number(dt) || 0);
    this.elapsed += safeDt;

    this._UpdateDestructionHooks(beatId, plan);

    const state = this.host?.state;
    const currentShots = state?.playerShots ?? this.lastPlayerShots;
    const currentGrenades = (state?.grenades ?? 0) + (state?.bundles ?? 0);
    const shotDelta = Math.max(0, currentShots - this.lastPlayerShots);
    const grenadeDelta = Math.max(0, this.lastPlayerGrenades - currentGrenades);
    this.lastPlayerShots = currentShots;
    this.lastPlayerGrenades = currentGrenades;

    if (!this.activeArena) {
      if (this.pendingFacts.length) {
        out.facts.push(...this.pendingFacts);
        this.pendingFacts.length = 0;
      }
      return out;
    }

    const arena = this.activeArena;
    const player = this.host?.player;

    // 1. Animate swaying kerosene lanterns & check direct gunshot ignition
    for (const entry of this.barricades.values()) {
      if (!entry.lit && entry.visual?.lanternPivot) {
        entry.visual.lanternPivot.rotation.z = Math.sin(this.elapsed * 2.7 + entry.spec.pos[0]) * 0.12;
      }
    }
    if (shotDelta > 0) this._CheckLanternShot();

    // 2. Track player shots/grenades inside yards for reactive Japanese mortar (zero telepathic timer)
    const em = arena.enemyMortar;
    if (em) {
      if (this.enemyMortarCooldown > 0) this.enemyMortarCooldown = Math.max(0, this.enemyMortarCooldown - safeDt);
      for (const yard of arena.yards || []) {
        const cur = this.yardHeat.get(yard.id) || 0;
        this.yardHeat.set(yard.id, Math.max(0, cur - (em.heatDecayPerS ?? 12) * safeDt));
      }
      if ((shotDelta > 0 || grenadeDelta > 0) && player?.position) {
        const yard = this._FindYardForPoint(player.position.x, player.position.z);
        if (yard) {
          const added = shotDelta * (em.shotHeat ?? 36) + grenadeDelta * (em.grenadeHeat ?? 65);
          this.yardHeat.set(yard.id, (this.yardHeat.get(yard.id) || 0) + added);
        }
      }
      if (!this.enemyMortarSalvo && this.enemyMortarCooldown <= 0) {
        let hottest = null;
        let maxHeat = em.heatThreshold ?? 100;
        for (const yard of arena.yards || []) {
          const h = this.yardHeat.get(yard.id) || 0;
          if (h >= maxHeat) { maxHeat = h; hottest = yard; }
        }
        if (hottest) this._QueueEnemyMortarSalvo(hottest);
      }
    }

    // 3. Update decoy buckets (fuse countdown → rapid fake-MG firecracker burst → lure mortar)
    for (const entry of this.decoys.values()) {
      if (entry.cooldownLeft > 0) entry.cooldownLeft = Math.max(0, entry.cooldownLeft - safeDt);
      if (entry.fuseLeft > 0) {
        entry.fuseLeft = Math.max(0, entry.fuseLeft - safeDt);
        if (entry.visual?.spark) {
          entry.visual.spark.visible = true;
          entry.visual.sparkMat.emissiveIntensity = 1.6 + Math.sin(this.elapsed * 26) * 0.8;
        }
        if (entry.fuseLeft <= 0) {
          entry.burstLeft = 6;
          entry.burstTimer = 0;
          if (entry.visual?.spark) entry.visual.spark.visible = false;
          const pos = new THREE.Vector3(entry.spec.pos[0], entry.gy + 0.5, entry.spec.pos[1]);
          this.host?.ai?.NoteStimulus?.("gunshot", pos, { side: "nra", loudnessM: entry.spec.noiseRadiusM ?? 42 });
          const targetYard = (arena.yards || []).find((y) => y.id === entry.spec.yardId);
          if (targetYard && em) {
            const next = (this.yardHeat.get(targetYard.id) || 0) + (em.decoyHeat ?? 110);
            this.yardHeat.set(targetYard.id, next);
            this.enemyMortarCooldown = Math.min(this.enemyMortarCooldown, 0.35);
            this._QueueEnemyMortarSalvo(targetYard);
          }
        }
      }
      if (entry.burstLeft > 0) {
        entry.burstTimer -= safeDt;
        if (entry.burstTimer <= 0) {
          entry.burstLeft -= 1;
          entry.burstTimer = 0.14;
          const pos = new THREE.Vector3(entry.spec.pos[0], entry.gy + 0.55, entry.spec.pos[1]);
          this.host?.audio?.Play?.(entry.burstLeft % 2 === 0 ? "zb26" : "rifleNra", { position: pos, volume: 0.92, pitch: 1.06 });
          this.host?.audio?.Play?.("impactMetal", { position: pos, volume: 0.65, pitch: 1.12 });
          this.host?.vfx?.MuzzleFlash?.(pos, UP, { scale: 0.42, player: false, kind: "mg" });
        }
      }
    }

    // 4. Advance enemy mortar salvo & check fooled-mortar bonus
    if (this.enemyMortarSalvo) {
      this.enemyMortarSalvo.nextFireIn -= safeDt;
      if (this.enemyMortarSalvo.nextFireIn <= 0) {
        this._FireEnemyMortarRound(this.enemyMortarSalvo);
        this.enemyMortarSalvo.roundIndex += 1;
        if (this.enemyMortarSalvo.roundIndex >= this.enemyMortarSalvo.targets.length) {
          this.enemyMortarSalvo = null;
        } else {
          this.enemyMortarSalvo.nextFireIn = em?.salvoIntervalS ?? 1.35;
        }
      }
    }
    for (let i = this.pendingFooledChecks.length - 1; i >= 0; i -= 1) {
      const check = this.pendingFooledChecks[i];
      check.timeLeft -= safeDt;
      if (check.timeLeft > 0) continue;
      this.pendingFooledChecks.splice(i, 1);
      if (player?.Alive && player.position) {
        const dist = Math.hypot(player.position.x - check.yardCenter[0], player.position.z - check.yardCenter[1]);
        const curYard = this._FindYardForPoint(player.position.x, player.position.z);
        if (dist >= (em?.fooledMinDistM ?? 8.5) || (curYard && curYard.id !== check.yardId)) {
          this.fooledMortars += 1;
          const pts = arena.points?.fooledMortar ?? 22;
          this.AddEvacProgress(pts);
          const msg = FormatTemplate(em?.fooledHint, { pts });
          if (msg) this.PushBanner(msg, 4.0);
        }
      }
    }

    // 5. Advance Liu Wencai's captured Type 89 mortar salvos
    if (this.allyMortarCooldown > 0) this.allyMortarCooldown = Math.max(0, this.allyMortarCooldown - safeDt);
    const am = arena.allyMortar;
    for (let i = this.allySalvos.length - 1; i >= 0; i -= 1) {
      const salvo = this.allySalvos[i];
      if (!salvo.fired) {
        salvo.relayLeft -= safeDt;
        if (salvo.relayLeft > 0) continue;
        salvo.fired = true;
        const liuEntry = entries?.get?.("liu");
        const lx = liuEntry?.soldier?.alive ? liuEntry.soldier.position.x : am.liuPos[0];
        const lz = liuEntry?.soldier?.alive ? liuEntry.soldier.position.z : am.liuPos[1];
        const ly = this.Ground(lx, lz);
        const from = new THREE.Vector3(lx, ly + 1.15, lz);
        this.host?.audio?.Play?.("launcherPop", { position: from, volume: 0.92 });
        this.host?.vfx?.Impact?.(from, UP, "dirt", { weaponKind: "grenade" });
        this.host?.combat?.FireShell?.(from, salvo.target, {
          flight: am.flightS ?? 2.5,
          kind: "Shell50",
          radius: am.blastRadiusM ?? 6.2,
          damage: am.blastDamage ?? 78,
          warn: false,
          side: "nra",
        });
      } else {
        salvo.impactLeft -= safeDt;
        if (salvo.impactLeft > 0) continue;
        this.allySalvos.splice(i, 1);
        // Remote ignition of unlit fire barricade OR enemy suppression credit
        let ignited = false;
        for (const [bid, bEntry] of this.barricades) {
          if (bEntry.lit) continue;
          if (Math.hypot(salvo.target.x - bEntry.spec.pos[0], salvo.target.z - bEntry.spec.pos[1]) <= (am.igniteBarricadeRadiusM ?? 7.0)) {
            this.IgniteBarricade(bid, "mortar");
            ignited = true;
          }
        }
        if (!ignited) {
          this.AddEvacProgress(arena.points?.allyMortarHit ?? 15);
        }
      }
    }

    // 6. Score kills against arena assault groups
    const enemyGroups = arena.enemyGroups || [];
    if (plan?.killed && enemyGroups.length) {
      const killPts = arena.points?.enemyKill ?? 8;
      for (const deadId of plan.killed) {
        if (this.scoredKillIds.has(deadId)) continue;
        if (enemyGroups.some((g) => deadId.startsWith(`${g}_`))) {
          this.scoredKillIds.add(deadId);
          this.AddEvacProgress(killPts);
        }
      }
    }

    // Check whether all arena enemy waves are completely cleared
    let allEnemiesCleared = false;
    if (plan?.compiled?.groups && enemyGroups.length) {
      const activeSpecs = plan.compiled.groups.filter((g) => g.enabled && enemyGroups.includes(g.id));
      if (activeSpecs.length > 0) {
        allEnemiesCleared = activeSpecs.every((spec) => {
          const st = plan.groups?.get?.(spec.id);
          if (!st || st.count < spec.count) return false;
          for (let i = 0; i < spec.count; i += 1) {
            if (!plan.dead?.has?.(`${spec.id}_${i}`)) return false;
          }
          return true;
        });
      }
    }

    // 7. Tank override output (live smokeBlinded + reverse halt once fire barricade is lit)
    if (arena.tankId) {
      out.tankOverrides.set(arena.tankId, {
        smokeBlinded: this.tankStalled,
        haltPos: this.tankStalled ? this.tankHaltPos : null,
      });
    }

    // 8. Event-driven completion sequence (NO pure AFK timer — requires tankStalled AND real tactical progress)
    if (!this.retreatTriggered && this.tankStalled && (this.evacProgress >= (arena.evacTarget ?? 100) || allEnemiesCleared)) {
      this.retreatTriggered = true;
      this.retreatTimer = arena.retreatDelayS ?? 2.8;
      const spotter = arena.enemyMortar?.spotterPos || [150, 676];
      const wPos = new THREE.Vector3(spotter[0], this.Ground(spotter[0], spotter[1]) + 1.4, spotter[1]);
      this.host?.audio?.Play?.("whistle", { position: wPos, volume: 0.96 });
      this._LaunchRetreatFlares();
      if (arena.retreatSpeech) this.PushSpeech(arena.retreatSpeech, 6.0);
      if (arena.ui?.retreatBanner) this.PushBanner(arena.ui.retreatBanner, 4.5);
    }

    if (this.retreatTriggered) {
      this._UpdateFlares(safeDt);
      if (!this.completed) {
        this.retreatTimer -= safeDt;
        if (this.retreatTimer <= 0) {
          this.completed = true;
          if (arena.completionFact) this.pendingFacts.push(arena.completionFact);
          if (arena.scorchedSignal) this.pendingFacts.push(arena.scorchedSignal);
        }
      }
    }

    if (this.pendingFacts.length) {
      out.facts.push(...this.pendingFacts);
      this.pendingFacts.length = 0;
    }
    return out;
  }

  ActionPrompts() {
    if (!this.activeArena || this.completed) return null;
    const am = this.activeArena.allyMortar;
    if (this.allyMortarEquipped && am && this.allyMortarShells > 0 && this.allyMortarCooldown <= 0) {
      return [{
        keys: am.callKeyLabel || "T",
        label: FormatTemplate(am.callPromptLabel, { left: this.allyMortarShells }),
        kind: "interact",
      }];
    }
    return null;
  }

  HudHint() {
    if (!this.activeArena) return this.ActiveBanner();
    const ui = this.activeArena.ui || {};
    for (const entry of this.decoys.values()) {
      if (entry.fuseLeft > 0) {
        return FormatTemplate(ui.delayedFuseFmt, { sec: entry.fuseLeft.toFixed(1) });
      }
    }
    if (this.retreatTriggered && ui.retreatBanner) return ui.retreatBanner;
    const banner = this.ActiveBanner();
    if (banner) return banner;
    const parts = [
      this.tankStalled ? ui.tankStalledBadge : ui.tankActiveBadge,
      FormatTemplate(ui.evacProgressFmt, { pct: Math.round(this.evacProgress) }),
    ];
    if (this.allyMortarEquipped && this.activeArena.allyMortar) {
      parts.push(FormatTemplate(ui.mortarBadgeFmt, { left: this.allyMortarShells, max: this.activeArena.allyMortar.shells ?? 5 }));
    } else if (ui.mortarPickupHint) {
      parts.push(ui.mortarPickupHint);
    }
    return parts.filter(Boolean).join(" · ");
  }

  State() {
    if (!this.activeArena) {
      return {
        active: false,
        beatId: this.activeBeatId,
        breachedBlocks: [...this.breachedBlocks],
      };
    }
    return {
      active: true,
      beatId: this.activeBeatId,
      evacProgress: Math.round(this.evacProgress),
      evacTarget: this.activeArena.evacTarget ?? 100,
      tankStalled: this.tankStalled,
      litBarricades: [...this.barricades.values()].filter((b) => b.lit).map((b) => b.spec.id),
      decoysArmed: [...this.decoys.values()].filter((d) => d.fuseLeft > 0).map((d) => ({ id: d.spec.id, fuseLeft: +d.fuseLeft.toFixed(2) })),
      fooledMortars: this.fooledMortars,
      allyMortarEquipped: this.allyMortarEquipped,
      allyMortarShells: this.allyMortarShells,
      breachedBlocks: [...this.breachedBlocks],
      scoredWallBreaches: this.scoredWallBreaches,
      retreatTriggered: this.retreatTriggered,
      completed: this.completed,
      yardHeat: Object.fromEntries([...this.yardHeat.entries()].map(([k, v]) => [k, Math.round(v)])),
    };
  }

  Dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this._UnmountArena();
  }
}
