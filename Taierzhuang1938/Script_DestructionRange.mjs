// 村庄破坏测试场运行时编排（?destruction=1）：
// 连接真实枪械、手榴弹、炮弹、地形形变、通用可破坏村庄、AI 掩体与局部导航刷新；
// 左侧实验面板可一键呼叫各口径炮火、切换保底残墙/骨架透视/导航脏框、解锁剧情庙、刷 AI 穿洞演示并秒级复原。
import * as THREE from "three";
import { T } from "./Script_Text.mjs";
import { Mulberry32 } from "./Script_Noise.mjs";
import { DestructionLab } from "./Script_DestructionLab.mjs";
import {
  DESTRUCTION_SPAWN,
  DESTRUCTION_ORDNANCE,
  DESTRUCTION_BARRAGE_TARGETS,
  DESTRUCTION_AI_SQUAD,
} from "./Data_DestructionRange.mjs";

const _aimOrigin = new THREE.Vector3();
const _aimDir = new THREE.Vector3();
const _target = new THREE.Vector3();

export class DestructionRange {
  constructor(host) {
    this.host = host;
    Object.assign(this, {
      battlefield: host.battlefield,
      combat: host.combat,
      player: host.player,
      ai: host.ai,
      hud: host.hud,
      vfx: host.vfx,
      audio: host.audio,
      camera: host.camera,
      state: host.state,
      GiveGrenade: host.GiveGrenade,
      Pickup: host.Pickup,
      Refill: host.Refill,
    });
    this.destruction = host.battlefield?.destruction || null;
    this.rng = Mulberry32(19380324);

    // 将实时宿主系统接入破坏适配器（物理 / 导航 / AI / 特效 / 音效 / 玩家 / 战斗）
    this.destruction?.AttachHost({
      physics: host.ctx?.physics || host.battlefield?.physics,
      navGrid: host.ctx?.navGrid,
      ai: host.ai,
      vfx: host.vfx,
      audio: host.audio,
      audioWiring: host.ctx?.audioWiring,
      player: host.player,
      combat: host.combat,
    });

    this.activeLoadout = "rifle";
    this.pendingShots = [];
    this.spawnedSoldiers = [];
    this.paintAccum = 0;
    this.templeUnlocked = false;

    this.lab = new DestructionLab(this);
    this.PaintPanel();

    this.api = {
      State: () => this.State(),
      Reset: () => this.Reset(),
      GoTo: (markerId) => this.GoTo(markerId),
      SelectLoadout: (mode) => this.SelectLoadout(mode),
      FireOrdnance: (explosiveId, at = null) => this.FireOrdnance(explosiveId, at),
      StartBarrage: () => this.StartBarrage(),
      ToggleKeepStubs: (on) => this.ToggleKeepStubs(on),
      ToggleSkeleton: (on) => this.ToggleSkeleton(on),
      ToggleNavDirty: (on) => this.ToggleNavDirty(on),
      UnlockStoryTemple: () => this.UnlockStoryTemple(),
      CollapseBuilding: (id) => this.CollapseBuilding(id),
      SpawnSquad: () => this.SpawnSquad(),
      ClearSquad: () => this.ClearSquad(),
      RefillAmmo: () => this.RefillAmmo(),
    };
  }

  /** 解析玩家当前准心指向的世界坐标（若指天则落在前方 24 m 地面）。 */
  _CrosshairTarget() {
    if (this.camera && this.battlefield?.Raycast) {
      this.camera.getWorldPosition(_aimOrigin);
      this.camera.getWorldDirection(_aimDir);
      const hit = this.battlefield.Raycast(_aimOrigin, _aimDir, 120, { terrain: true });
      if (hit) {
        return _target.copy(_aimOrigin).addScaledVector(_aimDir, hit.t).clone();
      }
      const fallback = _aimOrigin.clone().addScaledVector(_aimDir, 24);
      fallback.y = this.battlefield.GroundHeight(fallback.x, fallback.z) + 1.0;
      return fallback;
    }
    return new THREE.Vector3(4212.5, 1.2, 4215.0);
  }

  SelectLoadout(mode) {
    this.activeLoadout = mode;
    if (mode === "rifle") {
      this.Pickup?.("HanYang");
      this.RefillAmmo();
    } else if (mode === "mg") {
      this.Pickup?.("Zb26");
      this.RefillAmmo();
    } else if (mode === "grenade") {
      this.GiveGrenade?.("Grenade");
      if (this.state) this.state.grenades = Math.max(24, this.state.grenades || 0);
    } else if (mode === "bundle") {
      this.GiveGrenade?.("GrenadeBundle");
      if (this.state) this.state.bundles = Math.max(12, this.state.bundles || 0);
    }
    this.PaintPanel();
    return true;
  }

  RefillAmmo() {
    this.Refill?.();
    if (this.state) {
      this.state.grenades = Math.max(24, this.state.grenades || 0);
      this.state.bundles = Math.max(12, this.state.bundles || 0);
    }
    this.hud?.Hint?.(T("range.destruction.refillHint"), 2.0);
    this.PaintPanel();
  }

  /** 向准心点或显式坐标呼唤一发真实炮弹/航弹（走正式 Combat.Blast + 弹坑 + 建筑破坏全链路）。 */
  FireOrdnance(explosiveId = "Shell82", at = null) {
    const spec = DESTRUCTION_ORDNANCE.find((o) => o.id === explosiveId) || DESTRUCTION_ORDNANCE[2];
    const pos = at
      ? new THREE.Vector3(at.x, at.y ?? (this.battlefield.GroundHeight(at.x, at.z) + 0.6), at.z)
      : this._CrosshairTarget();
    this.combat?.Blast(pos, spec.radiusM, spec.damage, spec.kind, null, true, null, spec.id);
    this.PaintPanel();
    return { explosiveId: spec.id, at: [pos.x, pos.y, pos.z] };
  }

  /** 6 发 82mm 迫击炮覆盖东青砖院与西夯土院，演示连续破口与双院塌房。 */
  StartBarrage() {
    this.pendingShots.length = 0;
    for (const item of DESTRUCTION_BARRAGE_TARGETS) {
      this.pendingShots.push({ ...item, timer: item.delayS });
    }
    this.hud?.Hint?.(T("range.destruction.barrageHint"), 3.0);
    this.PaintPanel();
    return this.pendingShots.length;
  }

  ToggleKeepStubs(on = undefined) {
    if (!this.destruction) return false;
    const next = on === undefined ? !this.destruction.core.keepStubs : !!on;
    this.destruction.core.SetKeepStubs(next);
    this.PaintPanel();
    return next;
  }

  ToggleSkeleton(on = undefined) {
    if (!this.destruction) return false;
    const cur = this.destruction.debugState.skeleton;
    const res = this.destruction.SetDebugOverlay({ skeleton: on === undefined ? !cur : !!on });
    this.PaintPanel();
    return res.skeleton;
  }

  ToggleNavDirty(on = undefined) {
    if (!this.destruction) return false;
    const cur = this.destruction.debugState.navDirty;
    const res = this.destruction.SetDebugOverlay({ navDirty: on === undefined ? !cur : !!on });
    this.PaintPanel();
    return res.navDirty;
  }

  UnlockStoryTemple() {
    if (!this.destruction) return [];
    const unlocked = this.destruction.NotifySignal("StealthDone");
    this.templeUnlocked = true;
    this.hud?.Hint?.(T("range.destruction.templeUnlockedHint"), 3.0);
    this.PaintPanel();
    return unlocked;
  }

  CollapseBuilding(buildingId = "EastCourtyard") {
    if (!this.destruction) return null;
    const res = this.destruction.ForceCollapseBuilding(buildingId);
    this.PaintPanel();
    return res;
  }

  SpawnSquad() {
    this.ClearSquad();
    if (!this.ai?.Spawn) return 0;
    for (const d of DESTRUCTION_AI_SQUAD.defenders) {
      const s = this.ai.Spawn("ija", d.x, d.z, { order: "hold", navPlacement: "authored" });
      if (s) {
        s.goal.set(d.goalX, this.battlefield.GroundHeight(d.goalX, d.goalZ), d.goalZ);
        this.spawnedSoldiers.push(s);
      }
    }
    for (const f of DESTRUCTION_AI_SQUAD.flankers) {
      const s = this.ai.Spawn("nra", f.x, f.z, { navPlacement: "authored" });
      if (s) {
        s.goal.set(f.goalX, this.battlefield.GroundHeight(f.goalX, f.goalZ), f.goalZ);
        this.spawnedSoldiers.push(s);
      }
    }
    this.hud?.Hint?.(T("range.destruction.squadHint"), 3.0);
    this.PaintPanel();
    return this.spawnedSoldiers.length;
  }

  ClearSquad() {
    for (const s of this.spawnedSoldiers) {
      this.ai?.Remove?.(s);
    }
    this.spawnedSoldiers.length = 0;
    this.PaintPanel();
  }

  GoTo(markerId) {
    const marker = this.battlefield?.Marker?.(markerId);
    if (!marker || !this.player) return false;
    const y = marker.y ?? this.battlefield.GroundHeight(marker.x, marker.z);
    this.player.position.set(marker.x, y, marker.z);
    this.player.body?.Teleport?.(marker.x, y, marker.z);
    if (marker.meta?.yawDeg !== undefined) this.player.yaw = (marker.meta.yawDeg * Math.PI) / 180;
    return true;
  }

  /** 秒级复原村庄建筑、地形弹坑、在途炮弹与剧情锁状态（支持按 R）。 */
  Reset() {
    this.pendingShots.length = 0;
    this.templeUnlocked = false;
    this.combat?.ClearProjectiles?.();
    this.battlefield?.deformation?.Reset?.();
    this.destruction?.Reset?.();
    this.vfx?.ClearParticles?.();
    this.hud?.Hint?.(T("range.destruction.resetHint"), 2.4);
    this.PaintPanel();
    return true;
  }

  OnKey(detail) {
    if (detail?.code === "KeyR" && detail?.shiftKey) {
      this.Reset();
      return true;
    }
    return false;
  }

  Update(dt) {
    if (this.pendingShots.length) {
      for (let i = this.pendingShots.length - 1; i >= 0; i -= 1) {
        const s = this.pendingShots[i];
        s.timer -= dt;
        if (s.timer <= 0) {
          this.pendingShots.splice(i, 1);
          this.FireOrdnance(s.explosiveId, { x: s.x, z: s.z });
        }
      }
    }
    this.paintAccum += dt;
    if (this.paintAccum >= 0.25) {
      this.paintAccum = 0;
      this.PaintPanel();
    }
  }

  ActionPrompts() { return null; }
  UpdatePanel() { this.PaintPanel(); }
  PaintPanel() { this.lab?.Sync?.(); }

  State() {
    const dState = this.destruction?.State() || null;
    const aliveDefenders = this.spawnedSoldiers.filter((s) => s.alive && s.side === "ija").length;
    const aliveFlankers = this.spawnedSoldiers.filter((s) => s.alive && s.side === "nra").length;
    return {
      spawn: DESTRUCTION_SPAWN,
      activeLoadout: this.activeLoadout,
      templeUnlocked: this.templeUnlocked,
      pendingBarrage: this.pendingShots.length,
      squad: { defendersAlive: aliveDefenders, flankersAlive: aliveFlankers },
      destruction: dState,
      navRevisions: this.host.ctx?.navGrid?.revisions ?? null,
      coversCount: this.battlefield?.covers?.length ?? 0,
    };
  }

  Dispose() {
    this.pendingShots.length = 0;
    this.ClearSquad();
    this.lab?.Dispose?.();
    this.lab = null;
  }
}
