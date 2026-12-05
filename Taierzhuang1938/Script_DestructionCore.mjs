// ===========================================================================
// Script_DestructionCore.mjs —— 通用可破坏系统核心状态机（零 three / 零 Rapier / 100% 可迁移 UE5）
//
// 设计原则：
//   · 输入：UE5 Chaos 风格的标准化力场 ApplyField(field) / 子弹命中 ApplyBulletHit(hit) / 剧情信号 NotifySignal(sig)
//   · 内部：空间分桶查询 → 策略保护校验 → 预碎簇应变扣血 → 同段上下支撑脱落 → 整栋承重连通图校验 → 预警倒计时 → 整栋坍塌
//   · 输出：纯数据事件队列 events[]（PiecePromoted / ClusterBroken / StructureWarning / StructureCollapsed / NavDirty）
//     引擎外壳（当前 Three.js + Rapier，或未来 UE5 Chaos + NavMesh + Lumen）只需订阅这些事件即可。
//   · 检查点：Snapshot() / Restore(snap) / Reset() 均为纯数据差量操作，毫秒级还原。
// ===========================================================================
import {
  DESTRUCTION_MATERIALS,
  DESTRUCTION_FIELDS,
  DESTRUCTION_POLICIES,
  DESTRUCTION_TUNING,
} from "./Data_Destruction.mjs";

const Clamp01 = (v) => (v < 0 ? 0 : (v > 1 ? 1 : v));

function MergeBounds(target, aabb) {
  if (!aabb) return target;
  if (!target) return [aabb[0], aabb[1], aabb[2], aabb[3], aabb[4], aabb[5]];
  target[0] = Math.min(target[0], aabb[0]);
  target[1] = Math.min(target[1], aabb[1]);
  target[2] = Math.min(target[2], aabb[2]);
  target[3] = Math.max(target[3], aabb[3]);
  target[4] = Math.max(target[4], aabb[4]);
  target[5] = Math.max(target[5], aabb[5]);
  return target;
}

/** 爆炸/武器的标准力场查表。允许调用方直接传完整 field 或 explosiveId 字符串。 */
export function ResolveDestructionField(fieldOrId, overrides = null) {
  let base = null;
  if (typeof fieldOrId === "string") {
    base = DESTRUCTION_FIELDS[fieldOrId] || null;
  } else if (fieldOrId && typeof fieldOrId === "object") {
    base = fieldOrId.id && DESTRUCTION_FIELDS[fieldOrId.id]
      ? { ...DESTRUCTION_FIELDS[fieldOrId.id], ...fieldOrId }
      : fieldOrId;
  }
  if (!base) base = DESTRUCTION_FIELDS.Grenade;
  return overrides ? { ...base, ...overrides } : { ...base };
}

/** 根据 Combat.Blast 的 (explosiveId, kind, radius, damage) 自动归一化为标准 Chaos 力场。 */
export function FieldFromBlast(position, radius, damage, kind = "grenade", explosiveId = null) {
  const key = (explosiveId && DESTRUCTION_FIELDS[explosiveId]) ? explosiveId
    : kind === "tank" ? "GrenadeBundle"
    : kind === "launcher" ? "Shell50"
    : kind === "shell" ? (radius >= 8 ? "Shell105" : radius >= 5.5 ? "Shell82" : "Shell57")
    : "Grenade";
  const spec = DESTRUCTION_FIELDS[key] || DESTRUCTION_FIELDS.Grenade;
  const origin = Array.isArray(position)
    ? [position[0], position[1], position[2]]
    : [position.x, position.y ?? 0, position.z];
  // 若外部传入了自定义大半径或大伤害（如测试场手动调节），按上限放大
  const scaleR = Number.isFinite(radius) && radius > 0 ? Math.max(spec.radiusM, radius * 1.15) : spec.radiusM;
  const scaleStrain = Number.isFinite(damage) && damage > 0 ? Math.max(spec.strain, damage * 0.95) : spec.strain;
  return {
    ...spec,
    origin,
    radiusM: scaleR,
    strain: scaleStrain,
  };
}

/** 根据武器规格生成单发子弹力场。 */
export function FieldFromWeapon(point, normal, weapon) {
  const id = weapon?.kind === "hmg" || weapon?.id === "Type92Hmg" ? "BulletHmg"
    : (weapon?.kind === "mg" || weapon?.rpm >= 400) ? "BulletMg"
    : "BulletRifle";
  const spec = DESTRUCTION_FIELDS[id];
  const origin = Array.isArray(point) ? point : [point.x, point.y, point.z];
  const dir = normal
    ? (Array.isArray(normal) ? normal : [normal.x, normal.y, normal.z])
    : [0, 1, 0];
  return { ...spec, origin, normal: dir };
}

export class DestructionCore {
  /**
   * @param {object} blueprint Script_DestructionCompiler.CompileDestructionBlueprint 的产物
   * @param {object} [options]
   * @param {object} [options.tuning]    覆写 DESTRUCTION_TUNING
   * @param {boolean} [options.keepStubs] 全局默认保留残墙开关（默认 true）
   */
  constructor(blueprint, { tuning = DESTRUCTION_TUNING, keepStubs = DESTRUCTION_TUNING.defaultKeepStubs } = {}) {
    this.tuning = { ...DESTRUCTION_TUNING, ...tuning };
    this.keepStubs = !!keepStubs;
    this.blueprint = blueprint;
    this.unlockedSignals = new Set();

    /** buildingId -> runtime building state */
    this.buildings = new Map();
    /** pieceId -> runtime piece state */
    this.pieces = new Map();
    /** clusterId -> runtime cluster state */
    this.clusters = new Map();
    /** sourceBlockId -> pieceIds[] */
    this.piecesBySourceBlock = new Map();
    /** spatial hash key -> piece[] */
    this.grid = new Map();
    this.cellM = this.tuning.spatialCellM || 8.0;

    this.warningBuildings = new Set();
    this.eventLog = [];
    this.stats = {
      fieldsApplied: 0,
      bulletHits: 0,
      piecesPromoted: 0,
      clustersBroken: 0,
      buildingsWarned: 0,
      buildingsCollapsed: 0,
      resets: 0,
    };

    this._BuildRuntimeIndex(blueprint);
  }

  _BuildRuntimeIndex(bp) {
    if (!bp) return;
    for (const b of bp.buildings || []) {
      this.buildings.set(b.id, {
        spec: b,
        id: b.id,
        policy: b.policy || "full",
        unlockSignal: b.unlockSignal || null,
        state: "intact", // "intact" | "damaged" | "warning" | "collapsed"
        warningTimer: 0,
        loadIntegrity: 1,
        brokenClusters: 0,
        totalClusters: 0,
      });
    }
    for (const p of bp.pieces || []) {
      const piece = {
        spec: p,
        id: p.id,
        sourceBlockId: p.sourceBlockId,
        buildingId: p.buildingId,
        role: p.role,
        material: p.material,
        policy: p.policy || "full",
        unlockSignal: p.unlockSignal || null,
        promoted: false,
        aliveClusters: p.clusters.length,
        clusters: [],
      };
      for (const c of p.clusters) {
        const cluster = {
          spec: c,
          id: c.id,
          pieceId: p.id,
          buildingId: p.buildingId,
          hp: c.maxHp,
          maxHp: c.maxHp,
          alive: true,
        };
        piece.clusters.push(cluster);
        this.clusters.set(c.id, cluster);
      }
      const b = this.buildings.get(p.buildingId);
      if (b) b.totalClusters += piece.clusters.length;
      this.pieces.set(p.id, piece);

      let list = this.piecesBySourceBlock.get(p.sourceBlockId);
      if (!list) { list = []; this.piecesBySourceBlock.set(p.sourceBlockId, list); }
      list.push(piece);

      this._InsertPieceGrid(piece);
    }
  }

  _CellKey(cx, cz) { return cx * 100003 + cz; }

  _InsertPieceGrid(piece) {
    const a = piece.spec.aabb;
    const x0 = Math.floor(a[0] / this.cellM), x1 = Math.floor(a[3] / this.cellM);
    const z0 = Math.floor(a[2] / this.cellM), z1 = Math.floor(a[5] / this.cellM);
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) {
        const key = this._CellKey(x, z);
        let bucket = this.grid.get(key);
        if (!bucket) { bucket = []; this.grid.set(key, bucket); }
        bucket.push(piece);
      }
    }
  }

  _QueryPiecesNear(origin, radiusM) {
    const x0 = Math.floor((origin[0] - radiusM) / this.cellM);
    const x1 = Math.floor((origin[0] + radiusM) / this.cellM);
    const z0 = Math.floor((origin[2] - radiusM) / this.cellM);
    const z1 = Math.floor((origin[2] + radiusM) / this.cellM);
    const found = new Set();
    for (let x = x0; x <= x1; x += 1) {
      for (let z = z0; z <= z1; z += 1) {
        const bucket = this.grid.get(this._CellKey(x, z));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i += 1) found.add(bucket[i]);
      }
    }
    return found;
  }

  /** 判断该构件此刻实际生效的破坏策略（考虑剧情阶段锁是否已被信号解锁）。 */
  EffectivePolicy(piece) {
    const b = this.buildings.get(piece.buildingId);
    const policy = b?.policyOverride || piece.policy || b?.policy || "full";
    const unlock = piece.unlockSignal || b?.unlockSignal || null;
    if (policy === "lockUntilSignal") {
      if (unlock && this.unlockedSignals.has(unlock)) return DESTRUCTION_POLICIES.full;
      return DESTRUCTION_POLICIES.lockUntilSignal;
    }
    return DESTRUCTION_POLICIES[policy] || DESTRUCTION_POLICIES.full;
  }

  SetKeepStubs(enabled) {
    this.keepStubs = !!enabled;
    return this.keepStubs;
  }

  SetBuildingPolicy(buildingId, policy, unlockSignal = null) {
    const b = this.buildings.get(buildingId);
    if (!b) return false;
    b.policyOverride = policy;
    if (unlockSignal !== null) b.unlockSignal = unlockSignal;
    return true;
  }

  /** 剧情信号抵达（如 SideGateOpen / MgSilenced）：自动解锁挂在该信号上的建筑。 */
  NotifySignal(signalId) {
    if (!signalId) return [];
    const id = String(signalId);
    if (this.unlockedSignals.has(id)) return [];
    this.unlockedSignals.add(id);
    const unlocked = [];
    for (const b of this.buildings.values()) {
      if (b.policy === "lockUntilSignal" && b.unlockSignal === id) unlocked.push(b.id);
    }
    return unlocked;
  }

  /** 计算建筑剩余承重比例（[0, 1]）。 */
  ComputeBuildingIntegrity(building) {
    const spec = building.spec;
    if (!spec.hasRoof || !(spec.loadBearingWeightTotal > 0)) return 1;
    let aliveWeight = 0;
    for (const pid of spec.loadPieceIds) {
      const piece = this.pieces.get(pid);
      if (!piece || piece.clusters.length === 0) continue;
      // 一段承重墙的残余承重取决于其中非底脚上部承重簇 + 底脚簇的完好比例；
      // 只要上部承重簇被打空（只剩矮残墙），该墙段对屋顶的支撑立刻归零！
      let upperTotal = 0, upperAlive = 0, bottomAlive = 0, bottomTotal = 0;
      for (const c of piece.clusters) {
        if (c.spec.anchored) { bottomTotal += 1; if (c.alive) bottomAlive += 1; }
        else { upperTotal += 1; if (c.alive) upperAlive += 1; }
      }
      const upperRatio = upperTotal > 0 ? upperAlive / upperTotal : 1;
      const bottomRatio = bottomTotal > 0 ? bottomAlive / bottomTotal : 1;
      const eff = Math.min(upperRatio, bottomRatio);
      aliveWeight += piece.spec.loadWeight * eff;
    }
    return Clamp01(aliveWeight / spec.loadBearingWeightTotal);
  }

  /** 距离点到 AABB 的最短距离（用于精确筛选力场作用范围）。 */
  _DistToAabb(origin, aabb) {
    const dx = Math.max(aabb[0] - origin[0], 0, origin[0] - aabb[3]);
    const dy = Math.max(aabb[1] - origin[1], 0, origin[1] - aabb[4]);
    const dz = Math.max(aabb[2] - origin[2], 0, origin[2] - aabb[5]);
    return Math.hypot(dx, dy, dz);
  }

  /** 标记某簇断裂并推送事件；若其所属 piece 此前完好，先惰性升格（Lazy Promotion）。 */
  _BreakCluster(piece, cluster, origin, impulseMps, reason, out) {
    if (!cluster.alive) return;
    cluster.alive = false;
    cluster.hp = 0;
    piece.aliveClusters = Math.max(0, piece.aliveClusters - 1);
    this.stats.clustersBroken += 1;

    if (!piece.promoted) {
      piece.promoted = true;
      this.stats.piecesPromoted += 1;
      out.promotedPieces.push(piece.id);
      out.events.push({ type: "PiecePromoted", pieceId: piece.id, buildingId: piece.buildingId });
    }
    const b = this.buildings.get(piece.buildingId);
    if (b) {
      b.brokenClusters += 1;
      if (b.state === "intact") b.state = "damaged";
    }

    const wc = cluster.spec.worldCenter;
    let dx = wc[0] - origin[0];
    let dy = wc[1] - origin[1];
    let dz = wc[2] - origin[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    const boostY = reason === "collapse" ? -0.15 : 0.32;
    const speed = reason === "collapse" ? Math.max(1.5, impulseMps * 0.35) : impulseMps;

    const brokenInfo = {
      clusterId: cluster.id,
      pieceId: piece.id,
      buildingId: piece.buildingId,
      material: piece.material,
      role: piece.role,
      worldCenter: wc,
      size: cluster.spec.size,
      ry: cluster.spec.ry,
      velocity: [dx * speed, (dy + boostY) * speed, dz * speed],
      reason,
    };
    out.brokenClusters.push(brokenInfo);
    out.affectedPieces.add(piece.id);
    out.affectedBuildings.add(piece.buildingId);
    out.dirtyBounds = MergeBounds(out.dirtyBounds, cluster.spec.aabb);
    out.events.push({ type: "ClusterBroken", ...brokenInfo });
  }

  /** 检查同一开间内是否存在下方支撑全断的悬空簇，若有则连锁脱离。 */
  _DetachUnsupportedClusters(piece, origin, impulseMps, out) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const c of piece.clusters) {
        if (!c.alive || c.spec.anchored) continue;
        const deps = c.spec.supportedBy;
        if (!deps || !deps.length) continue;
        const hasSupport = deps.some((depId) => this.clusters.get(depId)?.alive);
        if (!hasSupport) {
          this._BreakCluster(piece, c, origin, impulseMps * 0.45, "unsupported", out);
          changed = true;
        }
      }
    }
  }

  /**
   * 施加一个标准 Chaos 风格力场（爆炸、炮弹、集束弹、航弹、重机枪点射均可走此接口）。
   *
   * @param {object} rawField { origin:[x,y,z], radiusM, strain, impulseMps, tier, falloffPow?, canCollapseRoof?, canBreakStub? }
   * @returns {object} { events, promotedPieces, brokenClusters, affectedPieceIds, affectedBuildingIds, dirtyBounds, warnings }
   */
  ApplyField(rawField) {
    const field = ResolveDestructionField(rawField);
    const origin = field.origin || [0, 0, 0];
    const radiusM = Math.max(0.1, Number(field.radiusM) || 1);
    const strain = Math.max(0, Number(field.strain) || 0);
    const falloffPow = Math.max(0.5, Number(field.falloffPow) || 1.5);
    const impulseMps = Math.max(0.5, Number(field.impulseMps) || 6);
    const isBullet = field.tier === "bullet";

    const out = {
      events: [],
      promotedPieces: [],
      brokenClusters: [],
      affectedPieces: new Set(),
      affectedBuildings: new Set(),
      dirtyBounds: null,
      warnings: [],
    };
    if (!(strain > 0)) return this._FinalizeResult(out);

    this.stats.fieldsApplied += 1;
    const candidates = this._QueryPiecesNear(origin, radiusM);

    for (const piece of candidates) {
      if (piece.aliveClusters <= 0) continue;
      if (this._DistToAabb(origin, piece.spec.aabb) > radiusM) continue;
      const policy = this.EffectivePolicy(piece);
      if (!policy.allowDamage) continue;
      const mat = DESTRUCTION_MATERIALS[piece.material] || DESTRUCTION_MATERIALS.plaster;
      if (isBullet && !mat.bulletCanBreak) continue;

      const preserveStub = policy.keepStub || (this.keepStubs && !field.canBreakStub);
      let pieceHit = false;
      for (const c of piece.clusters) {
        if (!c.alive) continue;
        if (preserveStub && c.spec.isStub) continue;
        const dist = this._DistToAabb(origin, c.spec.aabb);
        if (dist > radiusM) continue;
        const falloff = Math.pow(Clamp01(1 - dist / radiusM), falloffPow);
        const effStrain = strain * falloff * (isBullet ? mat.bulletStrainScale : 1.0);
        if (!(effStrain > 0)) continue;
        c.hp -= effStrain;
        pieceHit = true;
        if (c.hp <= 0) {
          this._BreakCluster(piece, c, origin, impulseMps * (0.55 + 0.55 * falloff), isBullet ? "bullet" : "blast", out);
        }
      }
      if (pieceHit && piece.aliveClusters > 0) {
        this._DetachUnsupportedClusters(piece, origin, impulseMps, out);
      }
    }

    // 评估受影响建筑的承重连通图：若承重跌破阈值 → 进入倒计时预警（不瞬间突兀消失）
    for (const bid of out.affectedBuildings) {
      const b = this.buildings.get(bid);
      if (!b || b.state === "warning" || b.state === "collapsed") continue;
      const bPol = DESTRUCTION_POLICIES[b.policyOverride || b.policy] || DESTRUCTION_POLICIES.full;
      if (!bPol.allowCollapse || !b.spec.hasRoof) continue;
      b.loadIntegrity = this.ComputeBuildingIntegrity(b);
      if (b.loadIntegrity < this.tuning.collapseSupportThreshold) {
        b.state = "warning";
        b.warningTimer = this.tuning.collapseWarningS;
        this.warningBuildings.add(bid);
        this.stats.buildingsWarned += 1;
        const warnEvent = {
          type: "StructureWarning",
          buildingId: bid,
          bounds: b.spec.bounds.slice(),
          warningS: b.warningTimer,
          loadIntegrity: b.loadIntegrity,
        };
        out.warnings.push(warnEvent);
        out.events.push(warnEvent);
      }
    }

    return this._FinalizeResult(out);
  }

  /**
   * 单发轻武器弹着（步枪 / 轻重机枪）。只对可被轻武器击碎的材质（木窗、门板、木箱、沙袋）造成破坏。
   */
  ApplyBulletHit({ point, normal = null, weapon = null, pieceId = null }) {
    this.stats.bulletHits += 1;
    const field = FieldFromWeapon(point, normal, weapon);
    if (pieceId) {
      const piece = this.pieces.get(pieceId);
      if (!piece) return this._EmptyResult();
      const mat = DESTRUCTION_MATERIALS[piece.material];
      if (!mat?.bulletCanBreak) return this._EmptyResult();
    }
    return this.ApplyField(field);
  }

  /**
   * 推进正在预警倒计时的建筑；倒计时结束时触发整栋结构连锁坍塌。
   * 应在每帧固定步长调用（无预警建筑时为 O(1) 零开销）。
   */
  Step(dt) {
    if (!this.warningBuildings.size || !(dt > 0)) return this._EmptyResult();
    const out = {
      events: [],
      promotedPieces: [],
      brokenClusters: [],
      affectedPieces: new Set(),
      affectedBuildings: new Set(),
      dirtyBounds: null,
      warnings: [],
      collapsedBuildings: [],
    };
    for (const bid of [...this.warningBuildings]) {
      const b = this.buildings.get(bid);
      if (!b || b.state !== "warning") { this.warningBuildings.delete(bid); continue; }
      b.warningTimer -= dt;
      if (b.warningTimer > 0) continue;
      this.warningBuildings.delete(bid);
      this._ExecuteBuildingCollapse(b, out);
    }
    return this._FinalizeResult(out);
  }

  _ExecuteBuildingCollapse(building, out) {
    building.state = "collapsed";
    building.warningTimer = 0;
    building.loadIntegrity = 0;
    this.stats.buildingsCollapsed += 1;

    const bounds = building.spec.bounds;
    const center = [
      (bounds[0] + bounds[3]) * 0.5,
      bounds[4] + 0.5,
      (bounds[2] + bounds[5]) * 0.5,
    ];
    const bPolicy = DESTRUCTION_POLICIES[building.policyOverride || building.policy] || DESTRUCTION_POLICIES.full;
    const keepStub = bPolicy.keepStub || this.keepStubs;

    for (const pid of building.spec.pieceIds) {
      const piece = this.pieces.get(pid);
      if (!piece || piece.aliveClusters <= 0) continue;
      const pPolicy = this.EffectivePolicy(piece);
      if (!pPolicy.allowDamage) continue;
      for (const c of piece.clusters) {
        if (!c.alive) continue;
        // 塌房保留半人高锚定墙脚残垣（保持巷战掩体节奏），其余屋顶与上墙全部垮塌
        if (keepStub && c.spec.isStub) continue;
        this._BreakCluster(piece, c, center, 4.5, "collapse", out);
      }
    }

    const collapseEvent = {
      type: "StructureCollapsed",
      buildingId: building.id,
      bounds: bounds.slice(),
      crushBounds: [bounds[0] - 0.5, bounds[1], bounds[2] - 0.5, bounds[3] + 0.5, bounds[4], bounds[5] + 0.5],
      crushDamage: this.tuning.collapseCrushDamage,
      rooms: building.spec.rooms || [],
    };
    out.collapsedBuildings.push(collapseEvent);
    out.events.push(collapseEvent);
    out.dirtyBounds = MergeBounds(out.dirtyBounds, bounds);
  }

  /** 主动立即引爆某栋建筑的坍塌（供测试与剧本事件调用）。 */
  ForceCollapseBuilding(buildingId) {
    const b = this.buildings.get(buildingId);
    if (!b || b.state === "collapsed") return this._EmptyResult();
    this.warningBuildings.delete(buildingId);
    const out = {
      events: [],
      promotedPieces: [],
      brokenClusters: [],
      affectedPieces: new Set(),
      affectedBuildings: new Set(),
      dirtyBounds: null,
      warnings: [],
      collapsedBuildings: [],
    };
    this._ExecuteBuildingCollapse(b, out);
    return this._FinalizeResult(out);
  }

  /** 导出当前破损状态快照（纯 JSON，供按 R 检查点回滚与存档）。 */
  Snapshot() {
    const brokenClusters = [];
    const damagedHp = [];
    for (const c of this.clusters.values()) {
      if (!c.alive) brokenClusters.push(c.id);
      else if (c.hp < c.maxHp) damagedHp.push([c.id, +c.hp.toFixed(2)]);
    }
    const buildingStates = [];
    for (const b of this.buildings.values()) {
      if (b.state !== "intact" || b.policyOverride) {
        buildingStates.push({
          id: b.id,
          state: b.state,
          warningTimer: +b.warningTimer.toFixed(3),
          policyOverride: b.policyOverride || null,
        });
      }
    }
    return {
      schema: "tengxian-destruction-snapshot/1",
      keepStubs: this.keepStubs,
      unlockedSignals: [...this.unlockedSignals],
      brokenClusters,
      damagedHp,
      buildingStates,
    };
  }

  /** 毫秒级还原到指定快照（或 null = 还原到完全完好初始态），返回需要同步视图的 dirtyBounds。 */
  Restore(snapshot = null) {
    this.stats.resets += 1;
    this.warningBuildings.clear();
    this.unlockedSignals.clear();
    let dirtyBounds = null;
    const restoredPieceIds = [];

    for (const piece of this.pieces.values()) {
      const wasChanged = piece.promoted || piece.aliveClusters !== piece.clusters.length;
      if (wasChanged) {
        restoredPieceIds.push(piece.id);
        dirtyBounds = MergeBounds(dirtyBounds, piece.spec.aabb);
      }
      piece.promoted = false;
      piece.aliveClusters = piece.clusters.length;
      for (const c of piece.clusters) {
        c.alive = true;
        c.hp = c.maxHp;
      }
    }
    for (const b of this.buildings.values()) {
      b.state = "intact";
      b.warningTimer = 0;
      b.loadIntegrity = 1;
      b.brokenClusters = 0;
      b.policyOverride = null;
    }

    if (snapshot) {
      this.keepStubs = snapshot.keepStubs !== undefined ? !!snapshot.keepStubs : this.keepStubs;
      for (const sig of snapshot.unlockedSignals || []) this.unlockedSignals.add(sig);
      for (const [cid, hp] of snapshot.damagedHp || []) {
        const c = this.clusters.get(cid);
        if (c) c.hp = hp;
      }
      const brokenSet = new Set(snapshot.brokenClusters || []);
      for (const cid of brokenSet) {
        const c = this.clusters.get(cid);
        if (!c) continue;
        c.alive = false;
        c.hp = 0;
        const piece = this.pieces.get(c.pieceId);
        if (piece) {
          piece.promoted = true;
          piece.aliveClusters = Math.max(0, piece.aliveClusters - 1);
          dirtyBounds = MergeBounds(dirtyBounds, piece.spec.aabb);
          if (!restoredPieceIds.includes(piece.id)) restoredPieceIds.push(piece.id);
        }
        const b = this.buildings.get(c.buildingId);
        if (b) b.brokenClusters += 1;
      }
      for (const bs of snapshot.buildingStates || []) {
        const b = this.buildings.get(bs.id);
        if (!b) continue;
        b.state = bs.state;
        b.warningTimer = bs.warningTimer || 0;
        b.policyOverride = bs.policyOverride || null;
        b.loadIntegrity = this.ComputeBuildingIntegrity(b);
        if (b.state === "warning") this.warningBuildings.add(b.id);
      }
    }

    return {
      restoredPieceIds,
      dirtyBounds,
      events: [{ type: "StateRestored", restoredPieceIds, dirtyBounds }],
    };
  }

  Reset() {
    return this.Restore(null);
  }

  _EmptyResult() {
    return {
      events: [],
      promotedPieces: [],
      brokenClusters: [],
      affectedPieceIds: [],
      affectedBuildingIds: [],
      dirtyBounds: null,
      warnings: [],
      collapsedBuildings: [],
      breachedAny: false,
    };
  }

  _FinalizeResult(out) {
    const pad = this.tuning.navDirtyPadM || 2.6;
    const dirtyBounds = out.dirtyBounds ? [
      out.dirtyBounds[0] - pad, out.dirtyBounds[1] - 0.5, out.dirtyBounds[2] - pad,
      out.dirtyBounds[3] + pad, out.dirtyBounds[4] + 0.5, out.dirtyBounds[5] + pad,
    ] : null;
    if (dirtyBounds) {
      out.events.push({ type: "NavDirty", bounds: dirtyBounds });
    }
    if (out.events.length) {
      this.eventLog.push(...out.events.slice(-16));
      if (this.eventLog.length > 64) this.eventLog.splice(0, this.eventLog.length - 64);
    }
    return {
      events: out.events,
      promotedPieces: out.promotedPieces,
      brokenClusters: out.brokenClusters,
      affectedPieceIds: [...out.affectedPieces],
      affectedBuildingIds: [...out.affectedBuildings],
      dirtyBounds,
      warnings: out.warnings || [],
      collapsedBuildings: out.collapsedBuildings || [],
      breachedAny: out.brokenClusters.length > 0,
    };
  }

  /** 取证与 HUD 遥测读数。 */
  Stats() {
    let intactBuildings = 0, damagedBuildings = 0, warningBuildings = 0, collapsedBuildings = 0;
    let aliveClusters = 0, brokenClusters = 0, promotedPieces = 0;
    for (const b of this.buildings.values()) {
      if (b.state === "collapsed") collapsedBuildings += 1;
      else if (b.state === "warning") warningBuildings += 1;
      else if (b.state === "damaged") damagedBuildings += 1;
      else intactBuildings += 1;
    }
    for (const p of this.pieces.values()) {
      if (p.promoted) promotedPieces += 1;
      aliveClusters += p.aliveClusters;
      brokenClusters += p.clusters.length - p.aliveClusters;
    }
    return {
      buildings: {
        total: this.buildings.size,
        intact: intactBuildings,
        damaged: damagedBuildings,
        warning: warningBuildings,
        collapsed: collapsedBuildings,
      },
      pieces: { total: this.pieces.size, promoted: promotedPieces },
      clusters: { total: this.clusters.size, alive: aliveClusters, broken: brokenClusters },
      keepStubs: this.keepStubs,
      unlockedSignals: [...this.unlockedSignals],
      counters: { ...this.stats },
    };
  }

  BuildingSummary() {
    return [...this.buildings.values()].map((b) => ({
      id: b.id,
      state: b.state,
      hasRoof: b.spec.hasRoof,
      policy: b.policyOverride || b.policy,
      unlockSignal: b.unlockSignal,
      loadIntegrity: +b.loadIntegrity.toFixed(3),
      warningTimer: +b.warningTimer.toFixed(2),
      brokenClusters: b.brokenClusters,
      totalClusters: b.totalClusters,
    }));
  }
}
