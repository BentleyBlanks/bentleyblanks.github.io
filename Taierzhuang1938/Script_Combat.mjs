// 《台儿庄：血战滕县》战斗规则：投掷物、白刃、日军间接火力、胜负判定。
//
// 为什么单独一层：这些规则既不属于 AI（Script_Ai 管的是「一个兵怎么想」），
// 也不属于装配层（Script_Main 只管启动顺序与每帧调度）。
//
// 史实底子（见 docs/Data_HistoryMaterial.md 一·四 与 五）：
//   · 手榴弹是台儿庄真正的主战兵器，第 31 师一役用掉三十万余枚。
//     仗打完地上的弹皮积了十厘米厚，满地都是木柄。所以它不该是"备用道具"，
//     而该是玩家最常按的那个键。
//   · 打战车靠集束手榴弹：五到七枚去柄捆在一枚带柄弹上。全战区的战防炮就那么几门。
//     八九式中战车装甲最厚 17 mm，巷子窄它转不了身、也抬不起炮打屋顶 ——
//     所以正确解法是**从高处砸下去**，这条是史实推出来的玩法。
//   · 大刀是近身补充兵器，不是万能主武器。配合手榴弹用于夜袭与巷战。
//   · 八九式重掷弹筒没有两脚架，弧形驻钣抵地约 45° 手持发射，能越过院墙打进院子 ——
//     它是玩家躲在院子里时的持续压力源，也是"原地不动就是靶子"这条规则的来源。

import * as THREE from "three";
import { WEAPONS, GUN_MELEE } from "./Data_Weapons.mjs";
import { SUPPORT, COMBAT } from "./Data_Battle.mjs";
import { Mulberry32, HashString, Clamp, Clamp01 } from "./Script_Noise.mjs";
import { CloneGrenadeAsset } from "./Script_GrenadeAsset.mjs";
import { FindReturnableGrenade } from "./Script_GrenadeReturn.mjs";
import { GRENADE_RETURN } from "./Data_Explosives.mjs";
import { GRENADE_BLAST_CUES } from "./Data_Tuning_Audio.mjs";
import { ExplosiveIdFor } from "./Script_Explosives.mjs";
import { BlastExposure, BlastBearing, ChargeKgFor } from "./Script_BlastExposure.mjs";
import { ShellVisuals } from "./Script_ShellVisual.mjs";
import { T } from "./Script_Text.mjs";
import { BLAST_TARGETS } from "./Script_BlastTargets.mjs";
// 白刃劈中了哪一段：纯几何（实际高度与方向命中的肢段），断肢规则层要它当 shapeId。
import { PickMeleeShape } from "./Script_Dismemberment.mjs";
import { MELEE_RULES } from "./Data_MeleeCombat.mjs";
import {
  THROW, GRENADE_BODY, MELEE, BLAST, SHELL, INDIRECT, THREAT,
} from "./Data_Tuning_Combat.mjs";
import { AddWaterRipple } from "./Script_Water.mjs";
import { WATER_RIPPLES } from "./Data_Tuning_Water.mjs";

// 世界重力。Script_Player 的 JUMP.gravityMps2 与 Script_ShellVisual 各自还存着
// 同一个 19.6；三处合成一张世界表是待办（见本轮报告的集成请求）。
const GRAVITY = 19.6;

/**
 * 手榴弹创伤带的那一次骰子（BLAST.grenadeTraumaMinFalloff … grenadeCloseMinFalloff）。
 *
 * 随机数由**爆心与这个人的位置**（厘米取整）散列出来：不借 AI 的随机流（借了会把整场
 * 战斗的 AI 序列往后推，§11.6-5 那条账），也不看断肢开关 —— 同一颗弹、同一站位，开关
 * 开着关着都是同一个结果（GoreRangeTest 的「内容开关不改变近炸伤害」断言靠它）。
 */
export function GrenadeTrauma(falloff, blast, target) {
  const edge = BLAST.grenadeTraumaMinFalloff, inner = BLAST.grenadeCloseMinFalloff;
  if (!(falloff >= edge) || falloff >= inner) return false;
  const [outer, near] = BLAST.grenadeTraumaChance;
  const chance = outer + (near - outer) * (falloff - edge) / (inner - edge);
  const cm = (v) => Math.round(v * 100);
  const roll = Mulberry32(HashString(
    `grenadeTrauma|${cm(blast.x)}|${cm(blast.y)}|${cm(blast.z)}|${cm(target.x)}|${cm(target.z)}`))();
  return roll < chance;
}

/** 一枚在飞的投掷物。 */
class Projectile {
  constructor(kind, position, velocity, weapon, owner, ownerId = null) {
    this.kind = kind;                 // "Grenade" | "GrenadeBundle"
    this.position = position.clone();
    this.velocity = velocity.clone();
    this.weapon = weapon;
    this.owner = owner;               // "player" | "nra" | "ija"
    // Returning a grenade changes damage ownership while preserving its original sound.
    this.blastCue = kind === "Grenade" ? GRENADE_BLAST_CUES[owner === "ija" ? "ija" : "nra"] : null;
    /**
     * 投掷者的 `soldier.id`（玩家为 null）。感知层要它才能把这一声爆炸
     * 写成「那个方向有个敌人」而不是一条无主的响动（docs/Data_EnemyAi.md §4.1）。
     */
    this.ownerId = ownerId;
    this.fuse = weapon.fuseS ?? THROW.fuseFallbackS;
    // 刚脱手的己方弹会在镜头前掠过；给它一点离手宽限，避免每次正常投掷都闪一下警告。
    // 如果弹落回脚边，宽限结束后仍会按真实杀伤范围报警。
    this.age = 0;
    this.alive = true;
    this.spin = 0;
    this.mesh = null;
    /** 物理世界里的那颗刚体（有物理时才有；见 CombatSystem.Launch）。 */
    this.body = null;
  }
}

export class CombatSystem {
  /**
   * @param {object} host { battlefield, ai, vfx, audio, lights, player, library, scene, story }
   */
  constructor(host) {
    this.host = host;
    this.projectiles = [];
    this.incoming = [];               // 日军掷弹筒/重炮的在途弹
    this.shells = [];
    this.shellSerial = 0;
    this.returnCount = 0;
    this.shellVisuals = new ShellVisuals(host.scene);
    this.rnd = Mulberry32(19380324);
    this.time = 0;
    this.launcherTimer = INDIRECT.launcherFirstS;
    this.artilleryTimer = INDIRECT.artilleryFirstS;
    this.support = { mortar: SUPPORT.nra[0].uses, runner: SUPPORT.nra[1].uses };
    this.mortarCooldown = 0;
    this.runnerCooldown = 0;
    this.mortarInFlight = [];
    this.tmp = new THREE.Vector3();
    this.tmpB = new THREE.Vector3();
    this.grenadeAsset = host.grenadeAsset || null;

    // 投掷物的视觉：普通弹与七枚一束的集束弹共用池化外壳。投弹是最常用的动作，
    // 每次 new Mesh 会在半个小时的战斗里攒出上千个几何体。
    // 池子是「空闲表 + 不够就现建」，**不是**定长轮转：原来 12 个壳按序轮着发，
    // 在途弹一超过 12 颗（连扔、日军齐投一次就是 14 颗），新弹拿到的是旧弹还在用的壳 ——
    // 壳停在旧弹那儿，新弹看着像没扔出去；旧弹一炸把壳摘了，新弹整段飞行都看不见。
    this.pool = [];                   // 建过的全部外壳（ExplosionRange 读 pool[0] 当展示件源）
    this.freeShells = [];             // 其中眼下没挂在弹上的，先藏起来的先复用
    this.shellGeometry = {
      stick: new THREE.CylinderGeometry(0.028, 0.030, 0.22, 6).rotateX(Math.PI / 2),
      head: new THREE.CylinderGeometry(0.029, 0.029, 0.09, 8).rotateX(Math.PI / 2).translate(0, 0, -0.12),
      rope: new THREE.TorusGeometry(0.088, 0.005, 6, 14),
    };
    for (let i = 0; i < 12; i += 1) this.freeShells.push(this.BuildShell());
  }

  BuildShell() {
    const { stick, head, rope } = this.shellGeometry;
    const library = this.host.library;
    const group = new THREE.Group();
    const regular = new THREE.Group();
    const importedGrenade = CloneGrenadeAsset(this.grenadeAsset);
    if (importedGrenade) regular.add(importedGrenade);
    else regular.add(new THREE.Mesh(stick, library.Get("WoodStock")), new THREE.Mesh(head, library.Get("Steel")));
    const bundle = new THREE.Group();
    bundle.add(new THREE.Mesh(stick, library.Get("WoodStock")), new THREE.Mesh(head, library.Get("Steel")));
    // 一根带柄弹 + 六枚去柄弹，正是 Data_Weapons 记录的七枚集束外观。
    for (let j = 0; j < 6; j += 1) {
      const a = (j / 6) * Math.PI * 2;
      const body = new THREE.Mesh(head, library.Get("Steel"));
      body.position.set(Math.cos(a) * 0.057, Math.sin(a) * 0.057, 0);
      bundle.add(body);
    }
    for (const z of [-0.080, -0.030]) {
      const ring = new THREE.Mesh(rope, library.Get("WoodStock"));
      ring.position.z = z;
      bundle.add(ring);
    }
    bundle.visible = false;
    group.add(regular, bundle);
    group.userData.visuals = { regular, bundle };
    group.userData.inUse = false;
    group.visible = false;
    group.castShadow = false;
    // 池里的弹**不挂进场景图**，取用时才挂、藏起时摘（见 TakeMesh / HideMesh）：
    // 十二枚 × 十五个节点，挂着不显示也要被矩阵更新与三趟场景遍历每帧走一遍。
    this.pool.push(group);
    return group;
  }

  TakeMesh(kind) {
    // 从表头取：刚藏起来的壳排在表尾，同一帧炸一颗扔一颗时不会把爆点的旧矩阵
    // 接成新弹的上一帧（预通道的运动矢量只认连续两帧都画过的对象）。
    const m = this.freeShells.shift() || this.BuildShell();
    m.userData.inUse = true;
    const isBundle = kind === "GrenadeBundle";
    m.userData.visuals.regular.visible = !isBundle;
    m.userData.visuals.bundle.visible = isBundle;
    m.visible = true;
    if (m.parent !== this.host.scene) this.host.scene.add(m);
    return m;
  }

  /** 与 TakeMesh 成对：藏起来的同时从场景图摘下，池化的壳不再参与每帧遍历，并还回空闲表。 */
  HideMesh(m) {
    if (!m) return;
    m.visible = false;
    if (m.parent) m.parent.remove(m);
    if (!m.userData.inUse) return;
    m.userData.inUse = false;
    this.freeShells.push(m);
  }

  /**
   * 玩家投弹。
   * @param {string} kind "Grenade" | "GrenadeBundle"
   * @param {number} power 0..1 蓄力
   */
  Throw(kind, power, fromPosition, direction, cookedFor = 0, options = null) {
    const weapon = WEAPONS[kind];
    if (!weapon) return null;
    const speed = weapon.throwSpeedMin
      + (weapon.throwSpeedMax - weapon.throwSpeedMin) * Clamp01(power);
    const velocity = direction.clone().normalize().multiplyScalar(speed);
    velocity.y += speed * THROW.arcLift;            // 抛物线：手榴弹是抛出去的，不是打出去的
    const start = fromPosition.clone();
    if (!options?.handRelease) {
      start.addScaledVector(direction, THROW.muzzleAheadM);
      start.y += THROW.muzzleRiseM;
    }
    // owner 决定伤谁、算不算玩家的战绩（见 Detonate）。**默认仍是 "player"** ——
    // 玩家投掷与剧本齐投（VolleyThrow）那两条老路径一个字都不用改；
    // 日军投弹显式传 { owner: "ija", ownerId } 才会走另一条分支。
    const owner = (options && options.owner) || "player";
    const p = new Projectile(kind, start, velocity, weapon, owner,
      options && options.ownerId !== undefined ? options.ownerId : null);
    this.Attach(p);
    // 攥着数几秒再扔（cook）：老兵的做法，落地即炸不给对面时间踢回来。
    // 特制拉线木柄弹显式传入 exactFuse 时按精确剩余引信起爆（允许空爆与落地瞬爆），通用弹保持原下限。
    p.fuse = Number.isFinite(options?.exactFuse)
      ? Math.max(0.02, options.exactFuse)
      : Math.max(THROW.cookedFuseMinS, p.fuse - cookedFor);
    p.timedStick = !!options?.timedStick;
    p.mesh = this.TakeMesh(kind);
    p.mesh.position.copy(start);
    this.projectiles.push(p);
    if (this.host.audio) this.host.audio.Play("grenadeThrow", { position: start.clone(), volume: 0.8 });
    return p;
  }

  get Returning() { return this.projectiles.some((p) => p.returning); }

  ReturnCandidate() {
    if (this.Returning) return null;
    const player = this.host.player;
    return FindReturnableGrenade(this.projectiles, player, (p) => {
      const eye = player.EyePosition.clone(), delta = p.position.clone().sub(eye), distance = delta.length();
      const hit = this.host.battlefield.Raycast(eye, delta.normalize(), distance, { terrain: true });
      return !hit || hit.t >= distance - 0.14;
    });
  }

  BeginReturn() {
    const p = this.ReturnCandidate();
    if (!p) return false;
    this.Detach(p); p.returning = true; p.pickupLeft = GRENADE_RETURN.pickupS;
    return true;
  }

  StepReturn(p, dt) {
    const player = this.host.player;
    const direction = player.AimDirection(new THREE.Vector3()).clone();
    p.position.copy(player.EyePosition).addScaledVector(direction, THROW.returnAheadM);
    p.position.y -= THROW.returnDropM;
    if (p.mesh) p.mesh.position.copy(p.position);
    p.pickupLeft -= dt;
    if (p.pickupLeft > 0 && player.Alive) return;
    p.returning = false;
    if (!player.Alive) { p.velocity.set(0, 0, 0); this.Attach(p); return; }
    const speed = p.weapon.throwSpeedMin + (p.weapon.throwSpeedMax - p.weapon.throwSpeedMin) * GRENADE_RETURN.power;
    p.velocity.copy(direction).multiplyScalar(speed); p.velocity.y += speed * THROW.arcLift;
    // 返掷回去的那一颗从此归玩家：伤日军、算玩家的战绩，投掷者 id 也要清掉。
    p.owner = "player"; p.ownerId = null; p.age = 0; p.returned = true;
    this.Attach(p); this.returnCount++;
    this.host.audio?.Play("grenadeThrow", { position: p.position.clone(), volume: 0.8 });
  }

  /** Shared visible ballistic shell: no delayed explosion disconnected from a projectile. */
  FireShell(from, target, { flight = SHELL.flightFallbackS, kind = "Shell75",
    radius = SHELL.radiusFallbackM, damage = SHELL.damageFallback,
    OnImpact = null, byPlayer = false, sourceCollider = null,
    incoming = true, report = false, Elapsed = null, occludedSuppression = false, feedbackOnly = false,
    warn = false, warnRadius = null, npcDamageScale = 1 } = {}) {
    // 一发炮弹的三声里的前两声（第三声是落地，走 Blast）。**写在这儿而不是调用点**：
    // 见 SHELL.incomingCue 的抬头 —— 原来只有序章那两处自己补了啸声，
    // 第一关的军列炮击、前沿弹着点、战车主炮全程是哑的。
    const audio = this.host.audio;
    if (audio) {
      if (report) {
        audio.Play(SHELL.reportCue, { position: from.clone(), volume: SHELL.reportVolume, priority: true });
      }
      // 啸声摆在落点上、延到「正好压在落地之前」响：一条不会动的 Panner 位置比
      // 逐帧搬一条两秒的音便宜得多，而听感上的差别只在最后半秒。
      if (incoming && flight >= SHELL.incomingMinFlightS) {
        const sourceAge=Elapsed?.(),elapsed=Number.isFinite(sourceAge)?Math.max(0,sourceAge):0;
        audio.Play(SHELL.incomingCue, { position: target.clone(), volume: SHELL.incomingVolume,
          delay: Math.max(0, flight - SHELL.incomingSeconds - elapsed),
          ...(Elapsed?{offset:Math.max(0,elapsed-flight+SHELL.incomingSeconds)}:{}) });
      }
    }
    const velocity = target.clone().sub(from).divideScalar(flight);
    velocity.y += GRAVITY * flight * 0.5;
    const shell = { id: ++this.shellSerial, from: from.clone(), target: target.clone(), position: from.clone(),
      velocity, initialVelocity: velocity.clone(), age: 0, flight, kind: ExplosiveIdFor(kind), radius, damage, OnImpact, byPlayer, sourceCollider, Elapsed,
      occludedSuppression, feedbackOnly,
      warn: !!warn, warnRadius: Number.isFinite(warnRadius) ? warnRadius : null,
      npcDamageScale: Number.isFinite(npcDamageScale) ? npcDamageScale : 1 };
    this.shellVisuals.Create(shell);
    this.shells.push(shell); return shell;
  }

  /**
   * 一发炮弹实际会炸在哪：与 StepShells 同一条抛物线、同一种射线（瞄点前面的沟沿 / 墙先把它接住），
   * 打空的照样往前飞到 expireAfterFlightS。没撞上任何东西返回 null（半空过期，不起爆）。
   * 第一关战车拿它核对「弹着点离受保护的人够远」（Script_FirstLevelTankRuntime.SafeShellAim）。
   */
  PredictShellImpact(from, target, { flight, sourceCollider = null, stepS = 1 / 30 } = {}) {
    const bf = this.host.battlefield;
    const velocity = target.clone().sub(from).divideScalar(flight);
    velocity.y += GRAVITY * flight * 0.5;
    const previous = from.clone(), next = new THREE.Vector3(), delta = new THREE.Vector3();
    const end = flight + SHELL.expireAfterFlightS, steps = Math.max(1, Math.ceil(end / stepS));
    for (let i = 1; i <= steps; i++) {
      const age = Math.min(end, i * stepS);
      next.copy(from).addScaledVector(velocity, age);
      next.y -= GRAVITY * age * age * 0.5;
      delta.subVectors(next, previous);
      const distance = delta.length();
      if (distance > 1e-9) {
        const hit = bf.Raycast(previous, delta.clone().divideScalar(distance), distance, { terrain: true, excludeCollider: sourceCollider });
        if (hit) return previous.addScaledVector(delta, hit.t / distance);
      }
      const ground = bf.GroundHeight(next.x, next.z);
      if (next.y <= ground) return next.clone().setY(ground);
      previous.copy(next);
    }
    return null;
  }

  StepShells(dt) {
    this.shellVisuals.Step(dt);
    for (let i = this.shells.length - 1; i >= 0; i--) {
      const shell = this.shells[i]; let impact = null;
      // An explicitly clocked story shell follows its retained dialogue source,
      // including late launch frames and pauses. Every elapsed interval still
      // crosses the same short raycast steps as ordinary simulation-time shells.
      let advance=dt;
      if(shell.Elapsed){
        const elapsed=shell.Elapsed();
        const targetAge=Math.abs(elapsed-shell.flight)<1e-8?shell.flight:elapsed;
        const expiry=shell.flight+SHELL.expireAfterFlightS+1/SHELL.substepsPerS;
        advance=Number.isFinite(targetAge)?Math.max(0,Math.min(targetAge,expiry)-shell.age):0;
      }
      if(advance<=0)continue;
      const steps = Math.max(1, Math.ceil(advance * SHELL.substepsPerS)), step = advance / steps, startAge=shell.age;
      for (let j = 0; j < steps && !impact; j++) {
        const previous = shell.position.clone();
        shell.age = startAge+advance*(j+1)/steps;
        shell.velocity.copy(shell.initialVelocity); shell.velocity.y -= GRAVITY * shell.age;
        const next = shell.from.clone().addScaledVector(shell.initialVelocity, shell.age);
        next.y -= GRAVITY * shell.age * shell.age * 0.5;
        // A source may stop exactly at impact while the next line waits for it.
        // Remove endpoint roundoff without skipping the previous-to-target ray.
        if(shell.Elapsed&&shell.age===shell.flight)next.copy(shell.target);
        const delta = next.sub(previous), distance = delta.length();
        const hit = this.host.battlefield.Raycast(previous, delta.clone().normalize(), distance, { terrain: true, excludeCollider: shell.sourceCollider });
        if (hit) {
          impact = previous.addScaledVector(delta.normalize(), hit.t);
          shell.age -= step * (1 - hit.t / Math.max(distance, 1e-9));
          shell.velocity.y = shell.initialVelocity.y - GRAVITY * shell.age;
        }
        else shell.position.add(delta);
        const ground = this.host.battlefield.GroundHeight(shell.position.x, shell.position.z);
        if (!impact && shell.position.y <= ground) impact = shell.position.clone().setY(ground);
        // A miss must expire in the air, never teleport an explosion onto soil.
      }
      if (impact) shell.position.copy(impact);
      this.shellVisuals.Update(shell);
      if (!impact && shell.age > shell.flight + SHELL.expireAfterFlightS) {
        this.shellVisuals.Retire(shell); this.shells.splice(i, 1); continue;
      }
      if (!impact) continue;
      if(shell.feedbackOnly){
        // Scripted collapse owns its geometry. A cinematic shell keeps impact audio,
        // particles and shared concussion, without constructing a second terrain crater
        // or running zero-damage injury/destruction queries on the impact frame.
        const vfxKind = shell.kind === "Launcher50" ? "launcher" : "shell";
        this.host.onBlast?.({position:impact.clone(),radius:shell.radius,damage:0,kind:"shell",hurtSide:null,byPlayer:false,explosiveId:shell.kind,ownerId:null});
        this.host.vfx?.Explosion(impact,{radius:shell.radius,kind:vfxKind,explosiveId:shell.kind,incoming:shell.velocity.clone()});
        this.BlastFeedback(impact,shell.radius,shell.kind);
      }else this.Blast(impact, shell.radius, shell.damage, "shell", null, shell.byPlayer, null, shell.kind, null,
        // 来向给落地扬尘：斜着砸进去的弹，下游一侧抛得多（Vfx.GroundImpact）。
        { incoming: shell.velocity.clone(),
          ...(shell.occludedSuppression ? { occludedSuppression: true } : {}),
          ...(shell.npcDamageScale !== 1 ? { npcDamageScale: shell.npcDamageScale } : {}) });
      shell.OnImpact?.(impact); this.shellVisuals.Retire(shell); this.shells.splice(i, 1);
    }
  }

  /**
   * 给一枚投掷物挂上刚体。
   *
   * 木柄手榴弹在地上是**滚**的，而原来那套「射线撞到就按法线反射 + 落地衰减」
   * 滚不起来：弹到墙角会原地抖，落地之后水平速度每帧乘 0.62，十几帧就钉死。
   * 换成真刚体之后墙角、台阶、坡面这些地方的行为都不用再各写一条规则。
   *
   * 半径给 0.055 m —— 木柄弹的弹体直径约 5 cm，滚起来的手感由它决定。
   */
  Attach(p) {
    const physics = this.host.physics;
    if (!physics) return p;
    p.body = physics.MakeSphere({
      position: p.position,
      velocity: p.velocity,
      radius: GRENADE_BODY.radiusM,
      mass: p.kind === "GrenadeBundle" ? GRENADE_BODY.bundleMassKg : GRENADE_BODY.massKg,
      restitution: GRENADE_BODY.restitution,
      friction: GRENADE_BODY.friction,
    });
    return p;
  }

  /** 拆刚体。爆炸、换关、超时都要走这一条，不然刚体会一直攒着。 */
  Detach(p) {
    if (p.body && this.host.physics) this.host.physics.RemoveBody(p.body);
    p.body = null;
  }

  /**
   * 白刃：正前方一个扇形，够着谁算谁。
   *
   * 大刀走武器表自己的 damage/reachM（260 / 2.05，一刀流）。
   * 持枪白刃走 GUN_MELEE 三档：
   *   bash   枪托砸（没上刺刀）    60 伤，三下
   *   cut    刺刀挥砍（点按）      90 伤，两下，扇面宽
   *   thrust 蓄力劈刺（按住松手）  105 + 70·power，一下放倒；扇面窄、
   *          但臂展加上这支枪的 bayonetLengthM —— 三八式那半米刀长在这里兑现
   * @param {object} [opts] { mode: "slash"|"cut"|"thrust"|"bash", power: 0..1,
   *   WhipCorpse?: (reachM, sweep) => {soldier, shapeId, point}|null  扇形空了时找尸体（鞭尸） }
   */
  Melee(weaponId, fromPosition, direction, opts = {}) {
    const weapon = WEAPONS[weaponId] || WEAPONS.Dadao;
    const isBlade = weapon.kind === "melee";
    const mode = opts.mode || (isBlade ? "slash" : (weapon.bayonet ? "thrust" : "bash"));
    const power = Clamp01(opts.power ?? 1);
    let reach, damage, arcDot;
    if (isBlade || mode === "slash") {
      reach = weapon.reachM ?? MELEE.bladeReachFallbackM;
      damage = weapon.damage;
      arcDot = MELEE.bladeArcDot;
    } else {
      const spec = GUN_MELEE[mode === "cut" ? "slash" : mode] || GUN_MELEE.bash;
      reach = spec.reachM + (mode === "thrust" ? (weapon.bayonetLengthM || 0) : 0);
      damage = spec.damage + (mode === "thrust" ? (spec.chargedBonus || 0) * power : 0);
      arcDot = spec.arcDot ?? MELEE.bladeArcDot;
    }
    const ai = this.host.ai;
    let hit = null, best = 1e9;
    for (const s of ai.soldiers) {
      if (!s.alive || s.side === "nra") continue;
      const rel = this.tmp.subVectors(s.position, fromPosition);
      rel.y = 0;
      const dist = rel.length();
      if (dist > reach) continue;
      if (rel.normalize().dot(this.tmpB.set(direction.x, 0, direction.z).normalize()) < arcDot) continue;
      if (dist < best) { best = dist; hit = s; }
    }
    // 出手的风声：劈刺沉、挥砍利。命中与否都有，先响风再见血
    const bladed = isBlade || mode === "cut" || mode === "thrust";
    if (this.host.audio) {
      this.host.audio.Play("dadaoSwing",
        { volume: mode === "thrust" ? 0.75 : 0.6, pitch: mode === "thrust" ? 0.85 : 1.1 });
    }
    // 鞭尸：扇形里没有活人时，按玩家视线找够得着的尸体（宿主交 opts.WhipCorpse，
    // 见 Script_Main.PlayerWhipCorpse）。尸体只吃伤害结算：血、断肢，不重复计阵亡。
    if (!hit && opts.WhipCorpse) {
      const slashing = isBlade || mode === "cut";
      const corpse = opts.WhipCorpse(reach, slashing ? MELEE_RULES.bladeSweepRad : 0);
      if (corpse) {
        const s = corpse.soldier, shapeId = slashing ? corpse.shapeId : null;
        const shape = shapeId && s.actor?.characterRig?.GetHitboxes?.().find((entry) => entry.id === shapeId);
        const at = shape?.type === "capsule" ? shape.start.clone().add(shape.end).multiplyScalar(0.5)
          : shape?.center ? shape.center.clone()
            : corpse.point ? new THREE.Vector3(corpse.point.x, corpse.point.y, corpse.point.z)
              : s.position.clone();
        s.TakeHit(damage, "torso", direction,
          { kind: isBlade ? "blade" : mode, weaponId, mode, shapeId, point: at.clone() });
        if (this.host.vfx) this.host.vfx.Blood(at, direction, MELEE.bloodStrengthHit);
        if (this.host.audio) {
          this.host.audio.Play(bladed ? (isBlade ? "dadaoHit" : "bayonetHit") : "bodyFall",
            { position: at, volume: 0.9 });
        }
        return { hit: s, died: false, mode, corpse: true };
      }
    }
    if (hit) {
      const at = hit.position.clone(); at.y += MELEE.hitHeightM;
      // 断肢按**动作**分：大刀劈砍与刺刀挥砍才卸肢，捅刺与枪托砸不卸
      //（docs/Data_Dismemberment.md §3 的 SEVER_RULES.blade.modes）。
      // 扇形判定没有命中体，劈中哪一段由「实际高度与方向命中的肢段」定 ——
      // 不交 shapeId 的话规则层只能随机挑，大刀劈脖子会掉小腿（2026-09-10 测试场实测）。
      const slashing = isBlade || mode === "cut";
      const swingEye = this.host.player?.EyePosition || fromPosition;
      // 挥砍是横着扫过去的一刀：中线扎在躯干上时按刀刃扫过的角度取样再挑段
      //（与 Script_MeleeCombat 同一个 bladeSweepRad），不然对着胸口砍一段都卸不掉。
      const shapeId = slashing
        ? PickMeleeShape(swingEye, direction, hit.actor?.characterRig?.GetHitboxes?.() || null,
          null, undefined, MELEE_RULES.bladeSweepRad) : null;
      const died = hit.TakeHit(damage, "torso", direction,
        { kind: isBlade ? "blade" : mode, weaponId, mode, shapeId, point: at.clone() });
      if (this.host.vfx) {
        this.host.vfx.Blood(at, direction,
          died ? MELEE.bloodStrengthKill : MELEE.bloodStrengthHit);
      }
      if (this.host.audio) {
        this.host.audio.Play(bladed ? (isBlade ? "dadaoHit" : "bayonetHit") : "bodyFall",
          { position: at, volume: 0.9 });
      }
      return { hit, died, mode };
    }
    return null;
  }

  /**
   * 日军间接火力。掷弹筒能越过院墙打进院子 —— 这是"原地不动就是靶子"的物理来源。
   * 落点先给啸声与地面标记（warnLeadS），玩家有一秒半时间挪开。
   */
  CallIncoming(kind, targetPosition, options = {}) {
    const spec = kind === "artillery"
      ? SUPPORT.ija.find((s) => s.id === "artillery")
      : SUPPORT.ija.find((s) => s.id === "launcher");
    const jitter = kind === "artillery" ? INDIRECT.artillerySpreadM : INDIRECT.launcherSpreadM;
    const at = targetPosition.clone();
    at.x += (this.rnd() - 0.5) * jitter;
    at.z += (this.rnd() - 0.5) * jitter;
    at.y = this.host.battlefield.GroundHeight(at.x, at.z);
    const flight = kind === "artillery" ? INDIRECT.artilleryFlightS : INDIRECT.launcherFlightS;
    const angle = this.rnd() * Math.PI * 2;
    const from = at.clone().add(new THREE.Vector3(
      Math.cos(angle) * INDIRECT.incomingOriginM, INDIRECT.incomingOriginHeightM,
      Math.sin(angle) * INDIRECT.incomingOriginM));
    // incoming:false —— 这一条自己有一套**预警**用的啸声（见下面：早响、按兵器
    // 分音量），与 FireShell 那条「压在落地之前」的是两码事，不能叠。
    this.FireShell(from, at, { flight, kind, radius: spec.radius, damage: spec.damage, incoming: false,
      OnImpact: (point) => { options.OnImpact?.(point); this.host.story?.Signal("shelling"); } });
    if (this.host.vfx) this.host.vfx.IncomingMarker(at, flight, { radius: spec.radius });
    if (this.host.audio) {
      // 【2026-09-08】`launcherPop` 这条配方从来没有被播过 —— 掷弹筒是**先响后到**的：
      // 那一记闷响就在几十米外的院墙后头，接着才是 3.2 秒飞行与落点啸声。
      // 少了它，玩家听到的是「凭空来的一发炮弹」，而不是「有人在那边打我」；
      // 「原地不动就是靶子」这条规则也就失去了唯一的预警。
      // 位置给发射点而不是落点：这一声的全部价值就是告诉你**它从哪儿来**。
      // 但 `from` 是**画弹道用的**假起点（120 m 外、24 m 高），高度不能照抄 ——
      // 掷弹筒是抵着地打的，一个从二十四米高空传来的发射声会把方位读成「天上」。
      // 取同一个方位、把 y 落回地面。
      if (kind !== "artillery") {
        const pop = from.clone();
        pop.y = this.host.battlefield.GroundHeight(pop.x, pop.z) + 0.6;
        this.host.audio.Play("launcherPop", { position: pop, volume: 0.9 });
      }
      this.host.audio.Play("shellIncoming", { position: at.clone(),
        volume: kind === "artillery" ? INDIRECT.artilleryAudioVolume : INDIRECT.launcherAudioVolume });
    }
    return at;
  }

  /** 中方支援：二十年式 82 mm 迫击炮，全集团军就那么几门，一局两发。 */
  CallMortar(targetPosition) {
    const spec = SUPPORT.nra.find((s) => s.id === "mortar");
    if (this.support.mortar <= 0 || this.mortarCooldown > 0) {
      return { ok: false, reason: this.support.mortar <= 0
        ? T("gameplay.mortar.noShells") : T("gameplay.mortar.reloading") };
    }
    this.support.mortar -= 1;
    this.mortarCooldown = spec.cooldownS;
    const at = targetPosition.clone();
    at.x += (this.rnd() - 0.5) * INDIRECT.mortarSpreadM;
    at.z += (this.rnd() - 0.5) * INDIRECT.mortarSpreadM;
    at.y = this.host.battlefield.GroundHeight(at.x, at.z);
    const origin = INDIRECT.mortarOrigin;
    this.FireShell(at.clone().add(new THREE.Vector3(origin.x, origin.y, origin.z)), at,
      { flight: spec.delayS, kind: "Shell82", radius: spec.radius, damage: spec.damage, byPlayer: true });
    return { ok: true, at, left: this.support.mortar };
  }

  Update(dt, ctx) {
    this.host.battlefield.breakableTrees?.Update(dt);
    this.host.battlefield.destruction?.Update(dt);
    this.time += dt;
    if (this.mortarCooldown > 0) this.mortarCooldown -= dt;
    if (this.runnerCooldown > 0) this.runnerCooldown -= dt;

    this.StepProjectiles(dt);
    this.StepShells(dt);
    this.StepIncoming(dt, ctx);
    this.StepIjaSupport(dt, ctx);
    return null;
  }

  StepProjectiles(dt) {
    const bf = this.host.battlefield;
    const physics = this.host.physics;
    for (let i = this.projectiles.length - 1; i >= 0; i -= 1) {
      const p = this.projectiles[i];
      p.age += dt;
      p.fuse -= dt;
      if (p.returning) {
        this.StepReturn(p, dt);
      } else if (p.body) {
        // 刚体版：飞行、撞墙、弹跳归引擎。这里补两件引擎不知道的事 ——
        // 地表是解析式的（不在物理世界里），落到土地上那一下要手写；
        // 球没有滚动阻力，贴地之后要手动刹住，不然在地上溜冰（见 SettleThrown）。
        p.groundContact ||= { airS: 1 };
        physics.SettleThrown(p.body, dt, p.groundContact, {
          radius: GRENADE_BODY.radiusM,
          restitution: GRENADE_BODY.groundRestitution,
          impactFriction: GRENADE_BODY.groundImpactFriction,
          solidImpactFriction: GRENADE_BODY.solidImpactFriction,
          rollDrag: GRENADE_BODY.groundRollDragPerS,
          stopSpeed: GRENADE_BODY.groundStopSpeedMps,
        });
        const t = p.body.translation();
        p.position.set(t.x, t.y, t.z);
        // 弹跳与滚动的声音。刚体不发接触事件，所以按速度的突变判 ——
        // 判据与限频都在 Script_AudioWiring.GrenadeContact（数在 Data_Tuning_Audio）。
        // 这一层原来一声都没有：玩家看得见弹在滚，听不见它在哪儿，
        // 于是「有一枚落在我脚边」这件事只能靠眼睛，而那时候你多半正在看别处。
        this.host.audioWiring?.GrenadeContact(p, dt);
        const q = p.body.rotation();
        if (p.mesh) {
          p.mesh.position.copy(p.position);
          p.mesh.quaternion.set(q.x, q.y, q.z, q.w);
        }
      } else {
        // 没有物理世界时的兜底（编辑器在切片重建的空档里也会跑这条路）
        p.velocity.y -= GRAVITY * dt;
        const step = this.tmp.copy(p.velocity).multiplyScalar(dt);
        const dist = step.length();
        if (dist > 1e-4) {
          const dir = this.tmpB.copy(step).divideScalar(dist);
          const hit = bf.Raycast(p.position, dir, dist, { terrain: true });
          if (hit) {
            p.position.addScaledVector(dir, Math.max(0, hit.t - GRENADE_BODY.fallbackSkinM));
            const n = new THREE.Vector3(hit.normal[0], hit.normal[1], hit.normal[2]);
            p.velocity.reflect(n).multiplyScalar(GRENADE_BODY.fallbackBounce);
          } else {
            p.position.add(step);
          }
        }
        const ground = bf.GroundHeight(p.position.x, p.position.z);
        if (p.position.y < ground + GRENADE_BODY.fallbackSkinM) {
          p.position.y = ground + GRENADE_BODY.fallbackSkinM;
          p.velocity.y = Math.abs(p.velocity.y) * GRENADE_BODY.fallbackGroundBounce;
          p.velocity.x *= GRENADE_BODY.fallbackGroundDrag;
          p.velocity.z *= GRENADE_BODY.fallbackGroundDrag;
        }
        if (p.mesh) {
          p.mesh.position.copy(p.position);
          p.spin += dt * GRENADE_BODY.fallbackSpinRadPerS;
          p.mesh.rotation.set(p.spin, p.spin * 0.7, 0);
        }
        // 无物理兜底那条路也要有声音：它在编辑器切片重建的空档里是唯一在跑的一条。
        this.host.audioWiring?.GrenadeContact(p, dt);
      }
      if (p.fuse <= 0) {
        p.alive = false;
        this.Detonate(p);
        this.HideMesh(p.mesh);
        this.Detach(p);
        this.projectiles.splice(i, 1);
      }
    }
  }

  StepIncoming(dt, ctx) {
    for (let i = this.incoming.length - 1; i >= 0; i -= 1) {
      const shell = this.incoming[i];
      shell.t += dt;
      if (shell.t < shell.flight) continue;
      this.Blast(shell.at, shell.spec.radius, shell.spec.damage,
        shell.kind === "artillery" ? "shell" : "launcher");
      shell.OnImpact?.(shell.at);
      if (this.host.story) this.host.story.Signal("shelling");
      this.incoming.splice(i, 1);
    }
    for (let i = this.mortarInFlight.length - 1; i >= 0; i -= 1) {
      const shell = this.mortarInFlight[i];
      shell.t += dt;
      if (shell.t < shell.flight) continue;
      // 迫击炮是玩家自己呼的，落点炸到人一样要给回执 —— 这一发在两百米外，
      // 那边的血雾和倒地声一个都传不回来，没有回执就等于不知道打没打着。
      this.Blast(shell.at, shell.spec.radius, shell.spec.damage, "shell", null, true, null, "Shell82");
      this.mortarInFlight.splice(i, 1);
    }
  }

  /**
   * 日军的火力优势是史实：掷弹筒、九二式重机、联队炮与师团炮兵。
   * 滕县攻城阶段不配战车或装甲车；不能为了制造压力把它们塞进来。
   * 中方这边只有两发迫击炮。这个不对称不是难度设计，是这场仗本来的样子。
   */
  StepIjaSupport(dt, ctx) {
    const phase = ctx.phase;
    if (!phase || !phase.ijaSupport) return;
    const player = this.host.player;
    if (!player || !player.Alive) return;

    if (phase.ijaSupport.includes("launcher")) {
      this.launcherTimer -= dt * (phase.ijaPressure ?? 1);
      if (this.launcherTimer <= 0) {
        const spec = SUPPORT.ija.find((s) => s.id === "launcher");
        this.launcherTimer = spec.intervalS
          * (INDIRECT.launcherJitterMin + this.rnd() * INDIRECT.launcherJitterSpan);
        // 只在玩家不在开阔奔跑时才打过来：贴着掩体待久了才吃曲射，
        // 这样它是"逼你动起来"的压力，而不是随机惩罚
        const still = Math.hypot(player.velocity.x, player.velocity.z) < INDIRECT.stillSpeedMps;
        if (still) this.CallIncoming("launcher", player.position);
      }
    }
    if (phase.ijaSupport.includes("artillery") || (phase.ijaPressure ?? 1) > INDIRECT.artilleryPressure) {
      this.artilleryTimer -= dt;
      if (this.artilleryTimer <= 0) {
        const spec = SUPPORT.ija.find((s) => s.id === "artillery");
        this.artilleryTimer = spec.intervalS
          * (INDIRECT.artilleryJitterMin + this.rnd() * INDIRECT.artilleryJitterSpan);
        this.CallIncoming("artillery", player.position);
      }
    }
  }

  /**
   * Shared sensory event, also usable by scripted demolition without changing damage.
   * explosiveId（可选）：弹种，按它查装药量算人头上的峰值超压（Script_BlastExposure）；不给就按半径反推。
   */
  BlastFeedback(position, radius, explosiveId = null, audioCue = null) {
    const bf = this.host.battlefield;
    const from = position.clone();
    from.y += BLAST.originRiseM;
    // 震屏：与伤害判定分开算 —— 震感传得比弹片远（Script_CameraShake 按 reachScale 外推），
    // 隔着墙也感觉得到，只是打折。伤害那一支仍然是「有墙挡着 = 完全免伤」。
    const shaken = this.host.player;
    // 遮挡只算一次，震屏与音频共用。
    //
    // 【2026-09-08】音频这一支原来算在**破坏结算之前**，而且根本没有遮挡这一项：
    // 隔着一堵墙的爆炸与炸在脸上的是同一条声音，只是距离衰减小一点。
    // 现在挪到这儿有两个作用：拿到同一个 occluded（判据与震屏完全一致，
    // 不会出现「震得到听不到」这种自相矛盾），以及**先改场景拓扑再算遮挡** ——
    // 爆压把墙打穿的同一瞬间，洞口后面的人应该听到没被削过的那一声。
    let blastOccluded = false;
    let earExposure = null;
    if (shaken && shaken.Alive) {
      const eye = this.tmp.set(shaken.position.x, shaken.position.y + BLAST.playerHitRiseM, shaken.position.z);
      const toEye = this.tmpB.subVectors(eye, from);
      const eyeDist = toEye.length();
      toEye.divideScalar(eyeDist || 1);
      const wall = eyeDist > BLAST.wallMarginM ? bf.Raycast(from, toEye, eyeDist, {terrain:true}) : null;
      blastOccluded = !!(wall && wall.t < eyeDist - BLAST.wallMarginM);
      const side = -(toEye.x * Math.cos(shaken.yaw || 0) - toEye.z * Math.sin(shaken.yaw || 0));
      if (shaken.shake) shaken.shake.Explosion(eyeDist, radius * BLAST.radiusScale, blastOccluded, side);
      // 人头上有多响（2026-10-21）：按装药量 / 到眼睛的距离 / 遮挡 / 头影算两只耳朵与各种反应的强度，
      // 交给第一人称反应（开着时）与耳朵模型（trauma 时）。遮挡沿用上面这一条，判据与震屏一致。
      const head = { x: shaken.position.x, y: shaken.position.y + (shaken.eyeHeight ?? BLAST.playerHitRiseM), z: shaken.position.z };
      const bearing = BlastBearing(head, position, shaken.yaw || 0);
      const exposure = BlastExposure({ distanceM: bearing.distance, chargeKg: ChargeKgFor(explosiveId, radius),
        occluded: blastOccluded, lateral: bearing.lateral });
      this.lastExposure = { ...exposure, lateral: bearing.lateral, forward: bearing.forward, up: bearing.up,
        explosiveId: explosiveId || null, radius, position: [position.x, position.y, position.z] };
      // 最近十几发留底（测试场按落点把读数对回每一发）。
      (this.exposureLog ||= []).push(this.lastExposure);
      if (this.exposureLog.length > 16) this.exposureLog.shift();
      // at：爆点（火光残影要把火球投到屏幕上，Player._FlashOnScreen）。
      shaken.BlastReaction?.(exposure, { ...bearing, at: position });
      earExposure = { left: exposure.tinnitusLeft, right: exposure.tinnitusRight };
      // 镜头光学动态：爆炸冲击波空气折射环 + 近爆扬尘附着（距离与墙体遮挡衰减）。
      if (this.host.post) {
        const shockRange = Math.max(18, radius * 4.5);
        const shockFalloff = Math.max(0, 1 - eyeDist / shockRange);
        const shockStrength = shockFalloff * (blastOccluded ? 0.35 : 1.0) * Math.min(1.5, Math.max(0.65, radius / 7));
        if (shockStrength > 0.04) this.host.post.TriggerShockwave?.(from, radius, shockStrength);
        const dustRange = Math.max(12, radius * 2.6);
        const dustFalloff = Math.max(0, 1 - eyeDist / dustRange);
        const dustStrength = dustFalloff * dustFalloff * (blastOccluded ? 0.25 : 0.95);
        if (dustStrength > 0.04) this.host.post.AddBlastDust?.(dustStrength);
      }
    }
    // 距离分档、落屑与按威力/距离/遮挡分级的耳鸣，
    // 全在 Script_AudioWiring.Blast 里；这里只负责把「炸在哪、多大、挡没挡住」交出去。
    // 接线层缺席时（编辑器裸跑规则层）退回原来那条两档判断，一声不少。
    if (this.host.audioWiring) this.host.audioWiring.Blast(position, radius, blastOccluded, earExposure, audioCue);
    else if (this.host.audio) {
      const audio = this.host.audio;
      const L = audio.listenerPos || { x: 0, y: 0, z: 0 };
      const d = Math.hypot(position.x - L.x, position.y - L.y, position.z - L.z);
      audio.Play(audioCue || (d > BLAST.nearAudioM ? "explosionFar" : "explosionNear"),
        { position: position.clone(), blastRadiusM: radius, blastOccluded, blastExposure: earExposure,
          volume: Clamp(radius / BLAST.audioVolumeRadiusDiv, BLAST.audioVolumeMin, BLAST.audioVolumeMax) });
    }

  }

  Detonate(p) {
    const isBundle = p.kind === "GrenadeBundle";
    // hurtSide 是**挨炸的那一方**：玩家/中方的弹伤日军，日军的弹伤中方。
    // 玩家本人不受 hurtSide 约束（Blast 里单独结算），所以日军手榴弹照样炸得到他。
    // byPlayer 只管「算不算玩家的战绩」，日军的弹一律 false。
    this.Blast(p.position, p.weapon.radiusM, p.weapon.damage, isBundle ? "tank" : "grenade",
      p.owner === "ija" ? "nra" : "ija", p.owner === "player", p.OnHit, p.kind, p.ownerId,
      { audioCue: p.blastCue });
  }

  /**
   * 一次爆炸的结算。
   * 伤害按距离平方衰减，并且**被墙挡住就不吃伤害** —— 隔一堵墙互相扔手榴弹是
   * 台儿庄巷战的标准打法，如果墙不挡弹片，那堵墙就白存在了。
   */
  Blast(position, radius, damage, kind, hurtSide = null, byPlayer = false, onHit = null, explosiveId = kind, ownerId = null, options = null) {
    this.host.onBlast?.({position:position.clone(),radius,damage,kind,hurtSide,byPlayer,explosiveId,ownerId});
    if (this.host.vfx) this.host.vfx.Explosion(position, { radius, kind, explosiveId, incoming: options?.incoming ?? null });
    // 摆点层摆下的可炸物件（弹药箱等，Script_BlastTargets）认领这一次爆炸。
    // 场景几何破坏系统 2026-10-31 已删，这是它原来 Blast 里留给玩法的那一行。
    BLAST_TARGETS.Blast(position, radius, damage, kind);
    // 通用可破坏村庄：先解算建筑破损并一次性同步 Rapier 碰撞与局部导航，再结算墙后人员遮挡与炮坑形变
    this.host.battlefield.destruction?.Blast(position, radius, damage, kind, explosiveId, { incoming: options?.incoming ?? null });
    this.host.battlefield.deformation?.ApplyBlast(position, explosiveId, { incoming: options?.incoming ?? null });
    this.host.battlefield.breakableTrees?.Blast(position, radius, damage);
    const waterDepthFn = this.host.battlefield?.WaterDepth;
    if (waterDepthFn) {
      const probeY = position.y - 2.0;
      const hitWater = waterDepthFn.call(this.host.battlefield, position.x, position.z, probeY) > 0.02;
      const blastReach = Math.max(4, radius * 0.9);
      if (hitWater
        || waterDepthFn.call(this.host.battlefield, position.x + blastReach, position.z, probeY) > 0.02
        || waterDepthFn.call(this.host.battlefield, position.x - blastReach, position.z, probeY) > 0.02
        || waterDepthFn.call(this.host.battlefield, position.x, position.z + blastReach, probeY) > 0.02
        || waterDepthFn.call(this.host.battlefield, position.x, position.z - blastReach, probeY) > 0.02) {
        AddWaterRipple(position.x, position.z, {
          strength: WATER_RIPPLES.blastStrength * (hitWater ? 1.0 : 0.65),
          radius: Math.max(WATER_RIPPLES.blastRadiusM, radius * 1.8),
          speed: WATER_RIPPLES.blastSpeed,
          freq: WATER_RIPPLES.blastFreq,
          foam: hitWater ? WATER_RIPPLES.blastFoam : WATER_RIPPLES.blastFoam * 0.45,
        });
      }
    }
    const bf = this.host.battlefield;
    const ai = this.host.ai;
    const from = position.clone();
    from.y += BLAST.originRiseM;

    const audioCue = options?.audioCue || ((explosiveId === "Grenade" || kind === "grenade")
      ? GRENADE_BLAST_CUES[hurtSide === "nra" ? "ija" : "nra"] : null);
    this.BlastFeedback(position, radius, explosiveId, audioCue);

    const affect = (targetPos, apply) => {
      const rel = this.tmp.subVectors(targetPos, from);
      const dist = rel.length();
      if (dist > radius * BLAST.radiusScale) return;
      const dir = this.tmpB.copy(rel).divideScalar(dist || 1);
      const hit = bf.Raycast(from, dir, dist, {terrain:true});
      if (hit && hit.t < dist - BLAST.wallMarginM) return;   // 有墙挡着
      const falloff = Clamp01(1 - dist / (radius * BLAST.radiusScale));
      apply(damage * falloff * falloff, dir, falloff);
    };

    // 玩家自己的弹炸中了几个、炸死了几个。**一次爆炸只出一条回执** ——
    // 一枚手榴弹放倒四个人就"哒哒哒哒"响四声的话，那是连杀播报，不是命中确认。
    let blastHits = 0, blastKills = 0;
    for (const s of ai.soldiers) {
      if (!s.alive) continue;
      if (hurtSide && s.side !== hurtSide) {
        // 自己的弹也能伤自己人，但只在很近的时候（避免变成"友军免疫"的假物理）
        const d = s.position.distanceTo(from);
        if (d > radius * BLAST.friendlyRadiusScale) continue;
      }
      const at = s.position.clone(); at.y += BLAST.soldierHitRiseM;
      affect(at, (dmg, dir, falloff) => {
        // 不在这里扣票。这条回调以前是 onKill(s) —— 不带 side，装配层写死扣日方池，
        // 于是**日军炮弹炸死中国兵扣的是日军的票**（实跑 ijaPool 700→696 / nraPool 600→600）。
        // 扣票统一由 Soldier.Kill() 发的阵亡事件负责，这里只管伤害与压制。
        // falloff 交下去是给断肢用的：只在致死的那一下按距离分档卸肢（docs/Data_Dismemberment.md
        // §11.6 / §11.8），shapeId 留空、按爆心到骨段的距离挑。
        // 近炸致死圈内必死；圈外的创伤带按距离掷骰（GrenadeTrauma）。trauma 交给断肢层：
        // 这一下是弹片撕开的，卸迎爆那一侧的一段，不是整个人被炸碎。
        const enemyGrenade = kind === "grenade" && s.side === "ija";
        const close = enemyGrenade && falloff >= BLAST.grenadeCloseMinFalloff;
        const trauma = enemyGrenade && !close && GrenadeTrauma(falloff, position, s.position);
        const injury = close || trauma ? Math.max(dmg, Math.min(damage, BLAST.grenadeCloseDamage)) : dmg;
        const appliedInjury = options?.npcDamageScale !== undefined ? injury * options.npcDamageScale : injury;
        const died = s.TakeHit(appliedInjury, "torso", dir,
          { kind: "blast", falloff, trauma, weaponId: explosiveId, point: at.clone(),
            blastOrigin: position.clone() });
        onHit?.(s, appliedInjury, position);
        s.suppression = Clamp01(s.suppression + BLAST.soldierSuppression);
        // 只数日军。玩家的手榴弹也炸得到自己人，而给误伤发一记"击杀确认"
        // 是这套反馈能犯的最难看的错。
        if (byPlayer && s.side === "ija") { blastHits += 1; if (died) blastKills += 1; }
      });
    }
    if (blastHits > 0 && this.host.onPlayerHit) this.host.onPlayerHit(blastKills > 0);
    const player = this.host.player;
    if (player && player.Alive) {
      const at = player.position.clone(); at.y += BLAST.playerHitRiseM;
      // 墙后近炸只给压制（见 BLAST.occludedSuppression*）：与伤害同一条遮挡判据，挡住了才走这支。
      // 只有调用方显式带了开关的那一发（第一关战车主炮，Script_FirstLevelTankRuntime.Fire）才走 ——
      // 不按弹种认，别的关卡同样打 57 mm 的九七式口径不变。
      if (options?.occludedSuppression) {
        const dist = at.distanceTo(from);
        if (dist <= BLAST.occludedSuppressionM) {
          const dir = this.tmpB.subVectors(at, from).divideScalar(dist || 1);
          const hit = bf.Raycast(from, dir, dist, {terrain:true});
          if (hit && hit.t < dist - BLAST.wallMarginM)
            player.Suppress(BLAST.occludedSuppression * (1 - dist / BLAST.occludedSuppressionM), "blast");
        }
      }
      affect(at, (dmg, dir, falloff) => {
        player.Suppress(BLAST.playerSuppression * falloff, "blast");
        // 爆炸对玩家的口径也回数据层（COMBAT.player.blastScale）——
        // 这里原来写死 0.7，和 Script_Ai 的 0.55、Script_Player 的部位倍率
        // 各改各的，谁也算不出"一发掷弹筒到底打掉多少血"。
        // 传 from：屏幕边缘那个指向楔形要知道弹是从哪炸的。
        if (dmg > BLAST.playerMinDamage) {
          player.TakeHit(dmg * (COMBAT.player?.blastScale ?? 0.55), "torso", dir,
            { from: position.clone(), blast: true });
        }
      });
      // 冲击波推人（Script_BlastKnockback / docs/Data_BlastKnockback.md）：与伤害分开算 —— 冲量按装药量与爆点到质心的距离走物理，
      // 不受玩法的杀伤半径管（250 公斤炸弹 20 m 外照样推人一个趔趄）；墙后按绕射扣成四成，不像弹片那样整个挡掉。
      // 只认真打人的那一发（damage > 0）：剧本里纯放烟火、不伤人的爆炸不推人。伤害在前：被这一下炸死的人照样被掀出去
      // （deadTime 还是 0），死亡镜头跟着身体走 —— 大炸弹的致死圈比推倒的距离大，不这样的话「被震飞」玩家永远看不到。
      if (damage > 0 && (player.Alive || player.deadTime === 0) && player.BlastKnockback) {
        const center = player.KnockCenter(this.tmpKnock ??= new THREE.Vector3());
        const dist = center.distanceTo(from);
        const dir = this.tmpB.subVectors(center, from).divideScalar(dist || 1);
        const hit = bf.Raycast(from, dir, dist, {terrain:true});
        const occluded = !!hit && hit.t < dist - BLAST.wallMarginM;
        this.lastKnockback = player.BlastKnockback({ burst: position, chargeKg: ChargeKgFor(explosiveId, radius), occluded });
      }
    }
  }

  get MortarLeft() { return this.support.mortar; }
  get MortarReady() { return this.support.mortar > 0 && this.mortarCooldown <= 0; }

  /**
   * 玩家附近仍在烧引信的手榴弹。提示半径直接取 Blast() 的实际伤害外沿，
   * 不另造一套“看着危险、其实炸不到”的 HUD 数值。
   *
   * 刚脱手的玩家弹有 0.35 s 宽限，避免正常远投时图标在准星旁闪一下；敌方弹
   * 不吃这条宽限，接口也为之后 AI 投弹保留了 owner="ija" 的完整行为。
   */
  GrenadeThreats(playerPosition) {
    const threats = [];
    // 够得着、看得见、引信还来得及的那一颗（与 F 交互同一判据，不另起一套「附近」）。
    const returnable = this.ReturnCandidate();
    for (const p of this.projectiles) {
      if (!p.alive || p.fuse <= 0) continue;
      if (p.owner === "player" && p.age < THREAT.ownGraceS) continue;
      const dx = p.position.x - playerPosition.x;
      const dz = p.position.z - playerPosition.z;
      const distance = Math.hypot(dx, dz);
      const dangerRadius = p.weapon.radiusM * BLAST.radiusScale;
      if (distance > dangerRadius) continue;
      threats.push({
        kind: p.kind,
        owner: p.owner,
        position: p.position,
        fuse: p.fuse,
        distance,
        dangerRadius,
        returnable: p === returnable,
      });
    }
    for (const shell of this.shells) {
      if (!shell.warn) continue;
      const remaining = Math.max(0.05, shell.flight - shell.age);
      const dx = shell.target.x - playerPosition.x;
      const dz = shell.target.z - playerPosition.z;
      const distance = Math.hypot(dx, dz);
      const dangerRadius = shell.warnRadius ?? (shell.radius * BLAST.radiusScale);
      if (distance > dangerRadius) continue;
      threats.push({
        kind: "ArtilleryShell",
        owner: "ija",
        position: shell.target,
        fuse: remaining,
        distance,
        dangerRadius,
        returnable: false,
      });
    }
    // 先保命：更快爆的排前面；同一引信下更近的排前面。
    threats.sort((a, b) => a.fuse - b.fuse || a.distance - b.distance);
    return threats;
  }

  /** 把在途的投掷物连刚体一起清掉（换关、重开都要走）。 */
  ClearProjectiles() {
    for (const p of this.projectiles) {
      this.Detach(p);
      this.HideMesh(p.mesh);
    }
    this.projectiles.length = 0;
    this.shellVisuals.Clear(this.shells);
    this.shells.length = 0;
    this.incoming.length = 0;
    this.mortarInFlight.length = 0;
  }

  Dispose() {
    this.ClearProjectiles();
    for (const m of this.pool) {
      this.host.scene.remove(m);
      m.traverse((child) => child.geometry?.dispose());
    }
    this.pool.length = 0;
    this.freeShells.length = 0;
    this.incoming.length = 0;
    this.shellVisuals.Dispose();
  }
}
