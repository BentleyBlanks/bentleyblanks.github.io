// ===========================================================================
// Script_DestructionRuntime.mjs —— Three.js + Rapier3D 可破坏村庄渲染/物理薄适配器
//
// 迁移 UE5 说明：
//   本模块是专门为当前浏览器版（Three.js + Rapier3D）编写的「薄引擎外壳」。
//   全部破坏规则、武器力场、承重连通图、剧情策略与检查点快照均在零依赖的
//   Data_Destruction.mjs / Script_DestructionCompiler.mjs / Script_DestructionCore.mjs 中。
//   将来迁往 UE5 时，本文件直接由 UE5 原生能力替换：
//     · Intact InstancedMesh → Promoted Cluster InstancedMesh  ↔ UE5 HISM 懒切换 Chaos GeometryCollection
//     · Active Debris Pool + SetDebrisGround + Freeze          ↔ UE5 Chaos RigidBody + Sleep Threshold
//     · NavGrid.RefreshRect + CoverRegistry                    ↔ UE5 Dynamic NavMesh + EQS/Cover Invalidation
//     · SetInteriorRoomSkyBoost                                ↔ UE5 Lumen 实时全局光照
//
// 严守仓库硬规矩：
//   · 零新增采样器（复用 MeshStandardMaterial + 实例色 / 顶点色，严守 16 采样器上限）
//   · 严守 MotionVector 契约（静态批次不动画；飞行碎块走独立普通 Mesh 自动写逐物体速度）
//   · 严守零运行期 Shader 编译（Warm() 在加载期把所有受损/废墟批次材质预热）
//   · 零 Math.random（全走确定性种子）
// ===========================================================================
import * as THREE from "three";
import {
  DESTRUCTION_MATERIALS,
  DESTRUCTION_TUNING,
} from "./Data_Destruction.mjs";
import { CompileDestructionBlueprint, DeterministicUnit } from "./Script_DestructionCompiler.mjs";
import { DestructionCore, FieldFromBlast, FieldFromWeapon } from "./Script_DestructionCore.mjs";
import { DeriveCoversFromColliders } from "./Script_AiCover.mjs";
import { SetInteriorRoomSkyBoost } from "./Script_InteriorSkyOcclusion.mjs";
import { MarkNoPrepass } from "./Script_Post.mjs";
import { Mulberry32 } from "./Script_Noise.mjs";

const ZERO_MATRIX = new THREE.Matrix4().makeScale(0, 0, 0);
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _euler = new THREE.Euler();
const _color = new THREE.Color();
const _up = new THREE.Vector3(0, 1, 0);
const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();

const PBR_RECIPE_BY_MATERIAL = Object.freeze({
  brick: "BrickWall",
  plaster: "Stone",
  rammedEarth: "Adobe",
  roofTile: "RoofTile",
  timber: "WoodBeam",
  woodProp: "WoodCrate",
  sandbag: "Sandbag",
  metal: "Steel",
});

const PBR_TINT_BY_MATERIAL = Object.freeze({
  brick: { intact: 0xeee8de, core: 0xd9cfc2, scorch: 0x625a52 },
  plaster: { intact: 0xe6dfd0, core: 0xd8cbb4, scorch: 0x685f54 },
  rammedEarth: { intact: 0xe6dac4, core: 0xd4be9c, scorch: 0x665848 },
  roofTile: { intact: 0xd8dad8, core: 0xbbbdbb, scorch: 0x4c4e4c },
  timber: { intact: 0xe4ddd2, core: 0xd6bfa0, scorch: 0x4c4034 },
  woodProp: { intact: 0xe8dfd0, core: 0xdcc5a0, scorch: 0x524536 },
  sandbag: { intact: 0xe8e2d0, core: 0xd4c8ae, scorch: 0x605848 },
  metal: { intact: 0xc8c8c6, core: 0xa6a4a0, scorch: 0x484644 },
});

function ParseHex(hex, fallback = 0x8a8a8a) {
  if (typeof hex === "number") return hex;
  if (typeof hex === "string" && /^#[0-9a-f]{6}$/i.test(hex)) return parseInt(hex.slice(1), 16);
  return fallback;
}

/** 构造略带不规则棱角的单位碎石/断砖几何（[-0.5..0.5]^3），用于破损簇与落地废墟。 */
function MakeFracturedBlockGeometry(seed = "TengxianDestructCluster") {
  const geo = new THREE.BoxGeometry(1, 1, 1, 2, 2, 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i += 1) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    // 保留外接轮廓紧凑，仅对边缘顶点做 ±5% 确定性粗糙微扰，形成自然锯齿砌体质感
    const key = `${seed}_${Math.round(x * 10)}_${Math.round(y * 10)}_${Math.round(z * 10)}`;
    const jx = (DeterministicUnit(key, 1) - 0.5) * 0.09;
    const jy = (DeterministicUnit(key, 2) - 0.5) * 0.08;
    const jz = (DeterministicUnit(key, 3) - 0.5) * 0.09;
    pos.setXYZ(i, x + jx, y + jy, z + jz);
  }
  geo.computeVertexNormals();
  return geo;
}

/** 构造碰撞盒记录（与 Script_Physics / Script_FirstLevelWhiteboxField 同形）。 */
function MakeColliderRecord(center, size, ry, meta = {}) {
  const hx = size[0] * 0.5, hy = size[1] * 0.5, hz = size[2] * 0.5;
  const c = Math.abs(Math.cos(ry || 0)), s = Math.abs(Math.sin(ry || 0));
  const ex = hx * c + hz * s;
  const ez = hx * s + hz * c;
  return {
    min: [center[0] - ex, center[1] - hy, center[2] - ez],
    max: [center[0] + ex, center[1] + hy, center[2] + ez],
    c: [center[0], center[1], center[2]],
    h: [hx, hy, hz],
    ry: ry || 0,
    tag: meta.tag || "destructibleWall",
    surface: meta.surface || "brick",
    ...(meta.noClimb ? { noClimb: true } : {}),
    destructionPieceId: meta.pieceId || null,
    destructionClusterId: meta.clusterId || null,
    destructionBuildingId: meta.buildingId || null,
  };
}

export class DestructionRuntime {
  /**
   * @param {object} options
   * @param {THREE.Scene} options.scene
   * @param {object} options.battlefield
   * @param {Array<object>} options.blocks      要交由可破坏系统接管的建筑体块
   * @param {object} [options.policies]         剧情与保护策略 { defaultPolicy, byBuildingId, byBlockId }
   * @param {string} [options.quality]          "low" | "medium" | "high" | "ultra"
   * @param {boolean} [options.keepStubs]       默认保留半人高残垣
   * @param {object} [options.materialOverrides] 可选材质覆写表 { materialId: THREE.Material }
   */
  constructor({
    scene,
    battlefield,
    blocks = [],
    policies = {},
    quality = "high",
    keepStubs = DESTRUCTION_TUNING.defaultKeepStubs,
    materialOverrides = null,
  } = {}) {
    this.scene = scene;
    this.battlefield = battlefield;
    this.quality = quality || "high";
    this.tuning = DESTRUCTION_TUNING;
    this.rng = Mulberry32(19380323);

    this.host = {
      physics: null,
      navGrid: null,
      ai: null,
      vfx: null,
      audio: null,
      audioWiring: null,
      player: null,
      combat: null,
    };

    const groundAt = (x, z) => (typeof battlefield?.BaseGroundHeight === "function"
      ? battlefield.BaseGroundHeight(x, z)
      : (typeof battlefield?.GroundHeight === "function" ? battlefield.GroundHeight(x, z) : 0));

    this.blueprint = CompileDestructionBlueprint({ blocks, groundAt, policies, tuning: this.tuning });
    this.core = new DestructionCore(this.blueprint, { tuning: this.tuning, keepStubs });

    this.root = new THREE.Group();
    this.root.name = "DestructibleVillageRoot";
    this.scene.add(this.root);

    // 共享轻量几何体（2 个几何体撑起全村完整 + 破损 + 废墟，零额外三角爆炸）
    this.unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    this.fractureGeo = MakeFracturedBlockGeometry("LunanMasonryChunk");

    // 材质池：优先复用引擎 MaterialLibrary 开机已烘焙的 PBR 砖/土/瓦/木/沙袋材质（0 新增采样器、0 额外显存）；
    // InstancedMesh 批用纯白底色 + per-instance 颜色表达砖芯/焦黑，动态普通 Mesh 碎片池用独立着色的材质避免白块。
    this.materials = new Map();
    this.debrisMaterials = new Map();
    this.usingPbr = new Map();
    this.ownedMaterials = [];
    const lib = battlefield?.library || null;
    for (const [matId, spec] of Object.entries(DESTRUCTION_MATERIALS)) {
      if (materialOverrides?.[matId]) {
        this.materials.set(matId, materialOverrides[matId]);
        this.debrisMaterials.set(matId, materialOverrides[matId]);
        this.usingPbr.set(matId, false);
        continue;
      }
      const recipe = PBR_RECIPE_BY_MATERIAL[matId];
      let instMat = null;
      let debrisMat = null;
      if (lib && recipe) {
        try {
          instMat = lib.Get(recipe, { color: 0xffffff });
          const tint = PBR_TINT_BY_MATERIAL[matId]?.core ?? ParseHex(spec.freshCoreColor);
          debrisMat = lib.Get(recipe, { color: tint });
        } catch {
          instMat = null;
          debrisMat = null;
        }
      }
      if (instMat && debrisMat) {
        this.materials.set(matId, instMat);
        this.debrisMaterials.set(matId, debrisMat);
        this.usingPbr.set(matId, true);
      } else {
        const isMetal = matId === "metal";
        const roughness = isMetal ? 0.58 : (matId === "timber" ? 0.88 : 0.94);
        const metalness = isMetal ? 0.45 : 0.0;
        const mat = new THREE.MeshStandardMaterial({
          name: `Destruct_${matId}`,
          color: 0xffffff,
          roughness,
          metalness,
        });
        const dMat = new THREE.MeshStandardMaterial({
          name: `DestructDebris_${matId}`,
          color: ParseHex(spec.freshCoreColor),
          roughness,
          metalness,
        });
        this.materials.set(matId, mat);
        this.debrisMaterials.set(matId, dMat);
        this.usingPbr.set(matId, false);
        this.ownedMaterials.push(mat, dMat);
      }
    }

    /** 完好静态批：matId -> { mesh: InstancedMesh, slotByPieceId: Map<string, number>, pieces: string[] } */
    this.intactBatches = new Map();
    /** 已升格受损簇静态批：matId -> { mesh: InstancedMesh, capacity, count, slotByClusterId, clusterBySlot } */
    this.clusterBatches = new Map();
    /** 冻结静态瓦砾批：matId -> { mesh: InstancedMesh, capacity, cursor, count } */
    this.frozenBatches = new Map();

    /** 活跃动态物理碎块（普通 Mesh，严格满足 MotionVector 契约 + 上限池） */
    this.maxActiveDebris = this.tuning.maxActiveDebrisByQuality[this.quality] ?? 36;
    this.activeDebris = [];
    this.debrisMeshPool = [];
    this.debrisGroundKeys = new Set();

    /** 碰撞记录：pieceId -> { intactCollider, clusterColliders: Map<clusterId, collider> } */
    this.pieceColliders = new Map();
    /** 保留给未由破坏系统接管的原始非破坏掩体（Reset/Rebuild 时合并） */
    this.baseStaticCovers = null;

    /** 调试可视化覆盖层（承重骨架 + 局部导航脏框） */
    this.debugState = { skeleton: false, navDirty: false };
    this.debugGroup = new THREE.Group();
    this.debugGroup.name = "DestructionDebugOverlay";
    this.debugGroup.visible = false;
    this.root.add(this.debugGroup);
    this.debugSkeletonLines = null;
    this.debugDirtyMesh = null;
    this.lastDirtyBounds = null;
    this.lastNavRefresh = null;

    this.warmed = false;
    this.disposed = false;
    this.warningDustAccum = 0;

    this._BuildInitialBatchesAndColliders();
  }

  /** 被本系统接管的原始体块 ID 集合（供场地建场时跳过静态 BuildSink 重复绘制）。 */
  get OwnedBlockIds() {
    if (!this._ownedBlockSet) this._ownedBlockSet = new Set(this.blueprint.sourceBlockIds || []);
    return this._ownedBlockSet;
  }

  _BuildInitialBatchesAndColliders() {
    const byMat = new Map();
    const clusterCapByMat = new Map();
    for (const p of this.blueprint.pieces) {
      let arr = byMat.get(p.material);
      if (!arr) { arr = []; byMat.set(p.material, arr); }
      arr.push(p);
      clusterCapByMat.set(p.material, (clusterCapByMat.get(p.material) || 0) + p.clusters.length);
    }

    const maxFrozenTotal = this.tuning.maxFrozenRubbleByQuality[this.quality] ?? 520;
    const matCount = Math.max(1, byMat.size);
    const frozenCapPerMat = Math.max(48, Math.ceil(maxFrozenTotal / matCount));

    for (const [matId, pieceList] of byMat.entries()) {
      const mat = this.materials.get(matId) || this.materials.get("plaster");
      const spec = DESTRUCTION_MATERIALS[matId] || DESTRUCTION_MATERIALS.plaster;
      const pbrTints = this.usingPbr.get(matId) ? PBR_TINT_BY_MATERIAL[matId] : null;
      const baseColor = new THREE.Color(pbrTints ? pbrTints.intact : ParseHex(spec.intactColor));
      const coreColor = new THREE.Color(pbrTints ? pbrTints.core : ParseHex(spec.freshCoreColor));
      const scorchColor = new THREE.Color(pbrTints ? pbrTints.scorch : ParseHex(spec.scorchColor));

      // 1) 完好件静态合批（每材质仅 1 次 draw call，未炸时零额外开销）
      const intactMesh = new THREE.InstancedMesh(this.unitBoxGeo, mat, pieceList.length);
      intactMesh.name = `DestructIntact_${matId}`;
      intactMesh.castShadow = true;
      intactMesh.receiveShadow = true;
      intactMesh.frustumCulled = false;

      const slotByPieceId = new Map();
      for (let i = 0; i < pieceList.length; i += 1) {
        const p = pieceList[i];
        slotByPieceId.set(p.id, i);
        this._ComposeMatrix(p.center, p.size, p.ry, _mat);
        intactMesh.setMatrixAt(i, _mat);
        // 轻微确定性色差（±4%），让鲁南青砖/夯土墙段富有手作层次而非平色塑料
        const shade = 0.96 + 0.08 * DeterministicUnit(p.id, 19);
        _color.copy(baseColor).multiplyScalar(shade);
        intactMesh.setColorAt(i, _color);
      }
      intactMesh.instanceMatrix.needsUpdate = true;
      if (intactMesh.instanceColor) intactMesh.instanceColor.needsUpdate = true;
      this.root.add(intactMesh);
      this.intactBatches.set(matId, { mesh: intactMesh, slotByPieceId, pieces: pieceList.map((p) => p.id), baseColor });

      // 2) 懒升格受损簇静态批（初始 count=0、visible=false，未受损零提交）
      const clusterCap = Math.max(16, Math.min(4096, clusterCapByMat.get(matId) || 64));
      const clusterMesh = new THREE.InstancedMesh(this.fractureGeo, mat, clusterCap);
      clusterMesh.name = `DestructClusters_${matId}`;
      clusterMesh.castShadow = true;
      clusterMesh.receiveShadow = true;
      clusterMesh.frustumCulled = false;
      clusterMesh.count = 0;
      clusterMesh.visible = false;
      this.root.add(clusterMesh);
      this.clusterBatches.set(matId, {
        mesh: clusterMesh,
        capacity: clusterCap,
        count: 0,
        slotByClusterId: new Map(),
        clusterBySlot: [],
        coreColor,
        scorchColor,
      });

      // 3) 冻结静态瓦砾批（碎块落地休眠后烤进这里，0 刚体、0 每帧更新）
      const frozenMesh = new THREE.InstancedMesh(this.fractureGeo, mat, frozenCapPerMat);
      frozenMesh.name = `DestructRubble_${matId}`;
      frozenMesh.castShadow = true;
      frozenMesh.receiveShadow = true;
      frozenMesh.frustumCulled = false;
      frozenMesh.count = 0;
      frozenMesh.visible = false;
      this.root.add(frozenMesh);
      this.frozenBatches.set(matId, {
        mesh: frozenMesh,
        capacity: frozenCapPerMat,
        cursor: 0,
        count: 0,
        coreColor: coreColor.clone(),
      });
    }

    // 4) 初始静态碰撞体：每段完好开间 1 只 OBB 碰撞盒，推进 battlefield.colliders
    for (const p of this.blueprint.pieces) {
      const col = MakeColliderRecord(p.center, p.size, p.ry, {
        tag: p.role === "roof" ? "destructibleRoof" : "destructibleWall",
        surface: p.surface,
        noClimb: p.noClimb,
        pieceId: p.id,
        buildingId: p.buildingId,
      });
      this.pieceColliders.set(p.id, { intactCollider: col, clusterColliders: new Map() });
      this.battlefield?.colliders?.push(col);
    }

    // 5) 预建活跃动态碎片普通 Mesh 池（运行时零 new THREE.Mesh，且自动写真实逐物体 MotionVector）
    const defaultMat = this.debrisMaterials.get("brick") || this.debrisMaterials.get("plaster") || this.ownedMaterials[0];
    for (let i = 0; i < this.maxActiveDebris; i += 1) {
      const mesh = new THREE.Mesh(this.fractureGeo, defaultMat);
      mesh.name = `DestructDebris_${i}`;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.visible = false;
      this.root.add(mesh);
      this.debrisMeshPool.push(mesh);
    }
  }

  _ComposeMatrix(center, size, ry, out) {
    _pos.set(center[0], center[1], center[2]);
    _quat.setFromAxisAngle(_up, ry || 0);
    _scale.set(size[0], size[1], size[2]);
    out.compose(_pos, _quat, _scale);
  }

  /** 挂接宿主系统（BuildPhysics / BuildField 完成后由 Script_Main 或测试场调一次）。 */
  AttachHost(host = {}) {
    Object.assign(this.host, host);
    if (!this.baseStaticCovers && Array.isArray(this.battlefield?.covers)) {
      this.baseStaticCovers = this.battlefield.covers.filter((c) => !c.derived);
    }
  }

  /**
   * 预热破损与废墟批次着色器（排在 WarmLevel 之前，避免首颗手榴弹爆炸瞬间同步编 Shader 掉帧）。
   * 参照 Script_BreakableTrees.Warm()：临时放 1 只埋在地下隐藏的实例，让加载期预热出画编完即收回。
   */
  Warm() {
    if (this.warmed || this.disposed) return;
    this.warmed = true;
    const hideMat = new THREE.Matrix4().makeTranslation(0, -500, 0).scale(new THREE.Vector3(0.01, 0.01, 0.01));
    const restore = [];
    for (const batch of [...this.clusterBatches.values(), ...this.frozenBatches.values()]) {
      if (batch.count > 0) continue;
      batch.mesh.setMatrixAt(0, hideMat);
      batch.mesh.setColorAt(0, batch.coreColor);
      batch.mesh.instanceMatrix.needsUpdate = true;
      if (batch.mesh.instanceColor) batch.mesh.instanceColor.needsUpdate = true;
      batch.mesh.count = 1;
      batch.mesh.visible = true;
      restore.push(batch);
    }
    const sampleDebris = this.debrisMeshPool[0];
    if (sampleDebris && !sampleDebris.visible) {
      sampleDebris.position.set(0, -500, 0);
      sampleDebris.scale.set(0.01, 0.01, 0.01);
      sampleDebris.visible = true;
      sampleDebris.onAfterRender = () => {
        sampleDebris.onAfterRender = () => {};
        sampleDebris.visible = false;
        for (const batch of restore) {
          if (batch.count === 1 && (!batch.slotByClusterId || batch.slotByClusterId.size === 0) && (!batch.cursor || batch.cursor === 0)) {
            batch.mesh.count = 0;
            batch.mesh.visible = false;
          }
        }
      };
    }
  }

  // -------------------------------------------------------------------------
  // 伤害入口（供 Script_Combat.Blast / Script_Main.TryFire / 测试场直接调用）
  // -------------------------------------------------------------------------

  /**
   * 响应一次爆炸（由 Script_Combat.Blast 在人员遮挡计算**之前**调用）。
   * 单次爆炸全部碰撞盒变动批完后，只调用一次 physics.RefreshStaticQueries 与局部 NavGrid.RefreshRect。
   */
  Blast(position, radius, damage, kind = "grenade", explosiveId = null, options = null) {
    if (this.disposed) return null;
    const field = FieldFromBlast(position, radius, damage, kind, explosiveId);
    if (options?.keepStubs !== undefined) field.keepStubOverride = options.keepStubs;
    return this.ApplyField(field);
  }

  /** 响应一发步枪/机枪弹着（打碎木窗、门板、木箱、沙袋，厚砖墙仅留弹孔不倒）。 */
  BulletHit(point, normal, weapon, hitBox = null) {
    if (this.disposed) return null;
    const pieceId = hitBox?.destructionPieceId || null;
    const result = this.core.ApplyBulletHit({ point, normal, weapon, pieceId });
    if (result.breachedAny || result.warnings.length) {
      this._ApplyCoreResult(result, { maxDynamicChunks: 4 });
    }
    return result;
  }

  /** 直接施加 UE5 Chaos 风格力场（供测试场、剧情爆破与调试口使用）。 */
  ApplyField(field) {
    if (this.disposed) return null;
    const result = this.core.ApplyField(field);
    if (result.breachedAny || result.warnings.length || result.collapsedBuildings?.length) {
      this._ApplyCoreResult(result, { maxDynamicChunks: this.tuning.maxDynamicChunksPerBlast });
    }
    return result;
  }

  /** 通知剧情信号（解锁 lockUntilSignal 建筑）。 */
  NotifySignal(signalId) {
    return this.core.NotifySignal(signalId);
  }

  /** 主动引爆指定建筑的整栋坍塌（供测试场与剧本用）。 */
  ForceCollapseBuilding(buildingId) {
    if (this.disposed) return null;
    const result = this.core.ForceCollapseBuilding(buildingId);
    if (result.breachedAny || result.collapsedBuildings?.length) {
      this._ApplyCoreResult(result, { maxDynamicChunks: this.tuning.maxDynamicChunksPerCollapse });
    }
    return result;
  }

  // -------------------------------------------------------------------------
  // 将核心纯数据事件同步到 Three.js 渲染、Rapier 物理、NavGrid 导航、AI 掩体、室内光照
  // -------------------------------------------------------------------------

  _ApplyCoreResult(result, { maxDynamicChunks = 14 } = {}) {
    // 1) 惰性升格（Lazy Promotion）：隐藏完整静态批中的旧件，启用预碎簇实例与精细碰撞盒
    for (const pid of result.promotedPieces || []) {
      this._PromotePiece(pid);
    }

    // 2) 移除已断裂簇的静态实例与静态碰撞盒，并生成预算化物理碎块 + VFX 尘烟
    let dynamicSpawned = 0;
    const broken = result.brokenClusters || [];
    const stride = broken.length > maxDynamicChunks ? Math.ceil(broken.length / maxDynamicChunks) : 1;
    for (let i = 0; i < broken.length; i += 1) {
      const info = broken[i];
      this._RemoveClusterVisualAndCollider(info.pieceId, info.clusterId);
      const spawnDynamic = (i % stride === 0) && dynamicSpawned < maxDynamicChunks;
      if (spawnDynamic) {
        this._SpawnDynamicDebris(info);
        dynamicSpawned += 1;
      } else {
        // 超出单帧刚体预算的碎块直接化为墙脚低矮瓦砾 + 砖粉尘粒子（稳 60 FPS）
        this._SpawnGroundRubbleCluster(info);
      }
      if (i % Math.max(1, Math.floor(broken.length / 8)) === 0) {
        const matSpec = DESTRUCTION_MATERIALS[info.material] || DESTRUCTION_MATERIALS.plaster;
        _v1.set(info.worldCenter[0], info.worldCenter[1], info.worldCenter[2]);
        this.host.vfx?.Impact?.(_v1, _up, matSpec.surface, { weaponKind: "grenade" });
      }
    }

    // 3) 若某建筑刚进入塌顶预警，立即播木梁咯吱/闷响提示音与落灰
    for (const warn of result.warnings || []) {
      const b = warn.bounds;
      _v1.set((b[0] + b[3]) * 0.5, b[4], (b[2] + b[5]) * 0.5);
      this.host.audio?.Play?.("impactWood", { position: _v1.clone(), volume: 0.9 });
      this.host.audio?.Play?.("impactBrick", { position: _v1.clone(), volume: 0.85 });
      this.host.vfx?.Impact?.(_v1, _up, "brick", { weaponKind: "grenade" });
    }

    // 4) 处理已完成的整栋坍塌（尘浪、塌房音效、压伤屋内单位、解除室内天光遮蔽）
    for (const col of result.collapsedBuildings || []) {
      this._OnBuildingCollapsed(col);
    }

    // 5) 受损房间动态透光（开洞面积越大，室内天光越亮）
    for (const bid of result.affectedBuildingIds || []) {
      this._SyncBuildingInteriorSky(bid);
    }

    // 6) 批量刷新物理静态查询、空间网格、局部导航脏框与 AI 掩体（整次爆炸只做一次！）
    if (result.breachedAny || (result.promotedPieces && result.promotedPieces.length)) {
      this._CommitTopologyChanges(result.dirtyBounds);
    }

    if (this.debugState.skeleton || this.debugState.navDirty) {
      this._RebuildDebugVisuals();
    }
  }

  _PromotePiece(pieceId) {
    const piece = this.core.pieces.get(pieceId);
    if (!piece) return;

    // 隐藏完整批中的该段（O(1) 零重烘）
    const intactBatch = this.intactBatches.get(piece.material);
    if (intactBatch) {
      const slot = intactBatch.slotByPieceId.get(pieceId);
      if (slot !== undefined) {
        intactBatch.mesh.setMatrixAt(slot, ZERO_MATRIX);
        intactBatch.mesh.instanceMatrix.needsUpdate = true;
      }
    }

    // 拆掉整段碰撞盒
    const colRec = this.pieceColliders.get(pieceId);
    if (colRec && colRec.intactCollider) {
      this._RemoveStaticCollider(colRec.intactCollider);
      colRec.intactCollider = null;
    }

    // 为当前仍存活的每一块子簇创建静态碎块实例 + 独立 OBB 碰撞盒（确保枪弹与视线精准穿过破口！）
    const cBatch = this.clusterBatches.get(piece.material);
    for (const cluster of piece.clusters) {
      if (!cluster.alive) continue;
      if (cBatch && cBatch.count < cBatch.capacity) {
        const slot = cBatch.count;
        cBatch.count += 1;
        cBatch.slotByClusterId.set(cluster.id, slot);
        cBatch.clusterBySlot[slot] = cluster.id;
        this._ComposeMatrix(cluster.spec.worldCenter, cluster.spec.size, cluster.spec.ry, _mat);
        cBatch.mesh.setMatrixAt(slot, _mat);
        // 断口簇采用略亮的砖芯/生土色 + 轻微焦黑差异，一眼读出真实立体破口
        const mixT = 0.25 + 0.55 * cluster.spec.jaggedSeed;
        _color.copy(cBatch.coreColor).lerp(cBatch.scorchColor, cluster.spec.isStub ? 0.28 : mixT * 0.22);
        cBatch.mesh.setColorAt(slot, _color);
        cBatch.mesh.count = cBatch.count;
        cBatch.mesh.visible = true;
        cBatch.mesh.instanceMatrix.needsUpdate = true;
        if (cBatch.mesh.instanceColor) cBatch.mesh.instanceColor.needsUpdate = true;
      }
      if (colRec) {
        const cCol = MakeColliderRecord(cluster.spec.worldCenter, cluster.spec.size, cluster.spec.ry, {
          tag: piece.role === "roof" ? "destructibleRoof" : "destructibleWall",
          surface: piece.spec.surface,
          noClimb: piece.spec.noClimb && !cluster.spec.isStub,
          pieceId: piece.id,
          clusterId: cluster.id,
          buildingId: piece.buildingId,
        });
        this._AddStaticCollider(cCol);
        colRec.clusterColliders.set(cluster.id, cCol);
      }
    }
  }

  _RemoveClusterVisualAndCollider(pieceId, clusterId) {
    const piece = this.core.pieces.get(pieceId);
    if (!piece) return;

    const cBatch = this.clusterBatches.get(piece.material);
    if (cBatch) {
      const slot = cBatch.slotByClusterId.get(clusterId);
      if (slot !== undefined) {
        const last = cBatch.count - 1;
        if (slot !== last) {
          const movedId = cBatch.clusterBySlot[last];
          cBatch.mesh.getMatrixAt(last, _mat);
          cBatch.mesh.setMatrixAt(slot, _mat);
          if (cBatch.mesh.instanceColor) {
            cBatch.mesh.getColorAt(last, _color);
            cBatch.mesh.setColorAt(slot, _color);
          }
          cBatch.slotByClusterId.set(movedId, slot);
          cBatch.clusterBySlot[slot] = movedId;
        }
        cBatch.slotByClusterId.delete(clusterId);
        cBatch.clusterBySlot.length = last;
        cBatch.count = last;
        cBatch.mesh.count = last;
        cBatch.mesh.visible = last > 0;
        cBatch.mesh.instanceMatrix.needsUpdate = true;
        if (cBatch.mesh.instanceColor) cBatch.mesh.instanceColor.needsUpdate = true;
      }
    }

    const colRec = this.pieceColliders.get(pieceId);
    if (colRec) {
      const cCol = colRec.clusterColliders.get(clusterId);
      if (cCol) {
        this._RemoveStaticCollider(cCol);
        colRec.clusterColliders.delete(clusterId);
      }
    }
  }

  _AddStaticCollider(col) {
    this.battlefield?.colliders?.push(col);
    this.host.physics?.AddSolid?.(col);
    this.battlefield?._GridInsert?.(col);
  }

  _RemoveStaticCollider(col) {
    if (!col) return;
    if (col._physicsHandle !== null && col._physicsHandle !== undefined) {
      this.host.physics?.RemoveSolid?.(col._physicsHandle);
    }
    this.battlefield?._GridRemove?.(col);
    const list = this.battlefield?.colliders;
    if (list) {
      const idx = list.indexOf(col);
      if (idx >= 0) list.splice(idx, 1);
    }
  }

  _SpawnDynamicDebris(info) {
    const physics = this.host.physics;
    // 若活跃物理池已满，强制冻结最旧的那一块，严守硬上限
    if (this.activeDebris.length >= this.maxActiveDebris) {
      this._FreezeDebrisAt(0);
    }
    const mesh = this.debrisMeshPool.find((m) => !m.visible);
    if (!mesh) { this._SpawnGroundRubbleCluster(info); return; }

    const mat = this.debrisMaterials.get(info.material) || this.debrisMaterials.get("plaster") || this.materials.get("plaster");
    const spec = DESTRUCTION_MATERIALS[info.material] || DESTRUCTION_MATERIALS.plaster;
    // 飞出的碎块略缩至原簇的 55–72%，避免视觉上显得像巨大方块砸屏
    const shrink = 0.58 + 0.16 * this.rng();
    const sx = Math.max(0.14, Math.min(1.15, info.size[0] * shrink));
    const sy = Math.max(0.12, Math.min(0.85, info.size[1] * shrink));
    const sz = Math.max(0.14, Math.min(1.15, info.size[2] * shrink));

    mesh.material = mat;
    mesh.position.set(info.worldCenter[0], info.worldCenter[1], info.worldCenter[2]);
    _euler.set(0, info.ry || 0, 0);
    mesh.quaternion.setFromEuler(_euler);
    mesh.scale.set(sx, sy, sz);
    mesh.visible = true;

    let body = null;
    if (physics?.MakeBoxBody) {
      const volume = sx * sy * sz;
      const mass = Math.max(2, Math.min(160, volume * (spec.densityKgM3 || 1600) * 0.25));
      const angSpeed = 3.5 + this.rng() * 5.5;
      body = physics.MakeBoxBody({
        position: mesh.position,
        quaternion: mesh.quaternion,
        velocity: {
          x: info.velocity[0] + (this.rng() - 0.5) * 2.5,
          y: info.velocity[1] + 1.2 + this.rng() * 2.4,
          z: info.velocity[2] + (this.rng() - 0.5) * 2.5,
        },
        angularVelocity: {
          x: (this.rng() - 0.5) * angSpeed,
          y: (this.rng() - 0.5) * angSpeed,
          z: (this.rng() - 0.5) * angSpeed,
        },
        halfExtents: [sx * 0.5, sy * 0.5, sz * 0.5],
        mass,
      });
      this._EnsureDebrisGroundAround(info.worldCenter[0], info.worldCenter[2]);
    }

    this.activeDebris.push({
      mesh,
      body,
      material: info.material,
      size: [sx, sy, sz],
      age: 0,
      settleS: 0,
      // 若测试环境无 Rapier（纯逻辑回归），走简易抛物线回退
      vel: [info.velocity[0], info.velocity[1] + 1.5, info.velocity[2]],
    });
  }

  /** 在墙脚直接生成低矮可跨越静态废墟砖石（严格矮于 TRAVERSAL.stepMax，绝不卡脚）。 */
  _SpawnGroundRubbleCluster(info) {
    const fBatch = this.frozenBatches.get(info.material);
    if (!fBatch) return;
    const gx = info.worldCenter[0] + (this.rng() - 0.5) * Math.max(0.8, info.size[0]);
    const gz = info.worldCenter[2] + (this.rng() - 0.5) * Math.max(0.8, info.size[2]);
    const gy = typeof this.battlefield?.GroundHeight === "function" ? this.battlefield.GroundHeight(gx, gz) : 0;
    const sx = 0.22 + this.rng() * 0.34;
    const sy = 0.10 + this.rng() * Math.min(0.20, this.tuning.rubbleMoundHeightM - 0.12);
    const sz = 0.22 + this.rng() * 0.32;
    _pos.set(gx, gy + sy * 0.42, gz);
    _euler.set((this.rng() - 0.5) * 0.45, this.rng() * Math.PI * 2, (this.rng() - 0.5) * 0.45);
    _quat.setFromEuler(_euler);
    _scale.set(sx, sy, sz);
    _mat.compose(_pos, _quat, _scale);
    this._WriteFrozenRubble(fBatch, _mat);
  }

  _WriteFrozenRubble(fBatch, matrix) {
    const slot = fBatch.cursor % fBatch.capacity;
    fBatch.cursor += 1;
    fBatch.count = Math.min(fBatch.capacity, Math.max(fBatch.count, slot + 1));
    fBatch.mesh.setMatrixAt(slot, matrix);
    const shade = 0.72 + 0.32 * this.rng();
    _color.copy(fBatch.coreColor).multiplyScalar(shade);
    fBatch.mesh.setColorAt(slot, _color);
    fBatch.mesh.count = fBatch.count;
    fBatch.mesh.visible = true;
    fBatch.mesh.instanceMatrix.needsUpdate = true;
    if (fBatch.mesh.instanceColor) fBatch.mesh.instanceColor.needsUpdate = true;
  }

  _EnsureDebrisGroundAround(x, z) {
    const physics = this.host.physics;
    if (!physics?.SetDebrisGround) return;
    const tileM = 16;
    const tx = Math.floor(x / tileM), tz = Math.floor(z / tileM);
    const key = `destruct_g_${tx}_${tz}`;
    if (this.debrisGroundKeys.has(key)) return;
    const cells = 8;
    const heights = new Float32Array((cells + 1) * (cells + 1));
    const x0 = tx * tileM, z0 = tz * tileM;
    const step = tileM / cells;
    const Ground = typeof this.battlefield?.GroundHeight === "function"
      ? (px, pz) => this.battlefield.GroundHeight(px, pz) : () => 0;
    for (let ix = 0; ix <= cells; ix += 1) {
      for (let iz = 0; iz <= cells; iz += 1) {
        heights[iz + ix * (cells + 1)] = Ground(x0 + ix * step, z0 + iz * step);
      }
    }
    physics.SetDebrisGround(key, { x0, z0, sizeM: tileM, cells, heights });
    this.debrisGroundKeys.add(key);
  }

  _ClearDebrisGrounds() {
    const physics = this.host.physics;
    for (const key of this.debrisGroundKeys) {
      physics?.RemoveDebrisGround?.(key);
    }
    this.debrisGroundKeys.clear();
  }

  _FreezeDebrisAt(index) {
    const item = this.activeDebris[index];
    if (!item) return;
    this.activeDebris.splice(index, 1);
    if (item.body) {
      this.host.physics?.RemoveBody?.(item.body);
      item.body = null;
    }
    // 落地后扁化一点点、压进地面半截，避免突兀浮空，再烘进静态废墟 InstancedMesh
    const fBatch = this.frozenBatches.get(item.material);
    if (fBatch) {
      const gy = typeof this.battlefield?.GroundHeight === "function"
        ? this.battlefield.GroundHeight(item.mesh.position.x, item.mesh.position.z) : 0;
      const clampedY = Math.min(item.mesh.position.y, gy + this.tuning.rubbleMoundHeightM);
      _pos.set(item.mesh.position.x, Math.max(gy + item.size[1] * 0.25, clampedY), item.mesh.position.z);
      _mat.compose(_pos, item.mesh.quaternion, item.mesh.scale);
      this._WriteFrozenRubble(fBatch, _mat);
    }
    item.mesh.visible = false;
    if (this.activeDebris.length === 0 && this.debrisGroundKeys.size > 0) {
      this._ClearDebrisGrounds();
    }
  }

  _OnBuildingCollapsed(col) {
    const b = col.bounds;
    const cx = (b[0] + b[3]) * 0.5;
    const cy = Math.max(b[1] + 1.2, (b[1] + b[4]) * 0.5);
    const cz = (b[2] + b[5]) * 0.5;
    _v1.set(cx, cy, cz);

    // 塌房漫天砖粉尘浪 + 重沉垮塌音效 + 近距离震屏
    this.host.vfx?.Explosion?.(_v1, { radius: Math.max(5, Math.hypot(b[3] - b[0], b[5] - b[2]) * 0.55), kind: "shell", explosiveId: "Shell82" });
    this.host.audio?.Play?.("shellImpact", { position: _v1.clone(), volume: 0.95 });
    this.host.combat?.BlastFeedback?.(_v1, 8.0, "Shell82", null);

    // 屋顶坍塌压伤屋内未逃离的士兵与玩家（遵守测试场无敌开关）
    const cb = col.crushBounds;
    const crushDir = new THREE.Vector3(0, -1, 0);
    for (const s of this.host.ai?.soldiers || []) {
      if (!s.alive) continue;
      const p = s.position;
      if (p.x >= cb[0] && p.x <= cb[3] && p.z >= cb[2] && p.z <= cb[5] && p.y <= cb[4] + 0.5) {
        s.TakeHit(col.crushDamage, "head", crushDir, { kind: "blast", weaponId: "Collapse", point: p.clone(), blastOrigin: _v1.clone() });
      }
    }
    const player = this.host.player;
    if (player && player.Alive) {
      const p = player.position;
      if (p.x >= cb[0] && p.x <= cb[3] && p.z >= cb[2] && p.z <= cb[5] && p.y <= cb[4] + 0.5) {
        player.Suppress?.(0.95, "blast");
        player.TakeHit?.(col.crushDamage * 0.75, "head", crushDir, { from: _v1.clone(), blast: true });
      }
    }

    // 整栋屋顶坍塌后室内天光 100% 开放
    for (const room of col.rooms || []) {
      if (room?.id) SetInteriorRoomSkyBoost(room.id, 1.0);
    }
  }

  _SyncBuildingInteriorSky(buildingId) {
    const b = this.core.buildings.get(buildingId);
    if (!b || !b.spec.rooms?.length) return;
    const openFraction = b.state === "collapsed"
      ? 1.0
      : Math.min(0.85, (b.brokenClusters / Math.max(1, b.totalClusters * 0.45)));
    for (const room of b.spec.rooms) {
      if (room?.id) SetInteriorRoomSkyBoost(room.id, openFraction);
    }
  }

  _CommitTopologyChanges(dirtyBounds) {
    this.host.physics?.RefreshStaticQueries?.();
    this.battlefield?.BuildCollisionGrid?.();

    // 局部增量刷新导航网格（<0.3 ms），不重刷整张大地图
    if (dirtyBounds) {
      this.lastDirtyBounds = dirtyBounds.slice();
      if (this.host.navGrid?.RefreshRect) {
        this.lastNavRefresh = this.host.navGrid.RefreshRect(
          this.battlefield,
          dirtyBounds[0], dirtyBounds[3],
          dirtyBounds[2], dirtyBounds[5],
          { spread: true },
        );
      } else {
        this.host.navGrid?.Refresh?.(this.battlefield, { spread: true });
      }
    }

    // 重派生掩体并即时通知 AI 失掩重选（高墙变矮墙 → 降级蹲姿掩体；彻底轰穿 → 撤退找新掩体）
    if (this.battlefield) {
      const groundAt = (x, z) => (typeof this.battlefield.TerrainHeight === "function"
        ? this.battlefield.TerrainHeight(x, z)
        : (typeof this.battlefield.GroundHeight === "function" ? this.battlefield.GroundHeight(x, z) : 0));
      const base = this.baseStaticCovers ? this.baseStaticCovers.slice() : [];
      const derived = DeriveCoversFromColliders(this.battlefield.colliders || [], { groundAt, existing: base });
      this.battlefield.covers = [...base, ...derived];
      this.host.ai?.NotifyDestructionInBounds?.(dirtyBounds);
    }
  }

  // -------------------------------------------------------------------------
  // 每帧更新：预警落灰 + 活跃碎片刚体同步与自动休眠冻结
  // -------------------------------------------------------------------------

  Update(dt) {
    if (this.disposed || !(dt > 0)) return;

    // 1) 推进预警建筑倒计时并在预警期撒下落灰提示
    if (this.core.warningBuildings.size > 0) {
      this.warningDustAccum += dt;
      if (this.warningDustAccum >= 0.09) {
        this.warningDustAccum = 0;
        for (const bid of this.core.warningBuildings) {
          const b = this.core.buildings.get(bid);
          if (!b) continue;
          const bb = b.spec.bounds;
          _v1.set(
            bb[0] + (bb[3] - bb[0]) * this.rng(),
            bb[4] - 0.15,
            bb[2] + (bb[5] - bb[2]) * this.rng(),
          );
          this.host.vfx?.Impact?.(_v1, _up, "brick", { weaponKind: "rifle" });
        }
      }
      const stepRes = this.core.Step(dt);
      if (stepRes.collapsedBuildings?.length || stepRes.breachedAny) {
        this._ApplyCoreResult(stepRes, { maxDynamicChunks: this.tuning.maxDynamicChunksPerCollapse });
      }
    }

    // 2) 同步活跃物理碎块到普通 Mesh，并检测休眠冻结（静止后动态刚体归零！）
    if (!this.activeDebris.length) return;
    const settleV = this.tuning.debrisSettleSpeedMps;
    const settleW = this.tuning.debrisSettleAngRadS;
    const holdS = this.tuning.debrisSettleHoldS;
    const maxLife = this.tuning.debrisMaxLifeS;
    const Ground = typeof this.battlefield?.GroundHeight === "function"
      ? (x, z) => this.battlefield.GroundHeight(x, z) : () => 0;

    for (let i = this.activeDebris.length - 1; i >= 0; i -= 1) {
      const d = this.activeDebris[i];
      d.age += dt;
      if (d.body) {
        const t = d.body.translation();
        const r = d.body.rotation();
        const lv = d.body.linvel();
        const av = d.body.angvel();
        const gy = Ground(t.x, t.z);
        const minY = gy + d.size[1] * 0.42;
        if (t.y < minY) {
          d.body.setTranslation({ x: t.x, y: minY, z: t.z }, true);
          d.body.setLinvel({ x: lv.x * 0.6, y: Math.max(0, -lv.y * 0.15), z: lv.z * 0.6 }, true);
          d.mesh.position.set(t.x, minY, t.z);
        } else {
          d.mesh.position.set(t.x, t.y, t.z);
        }
        d.mesh.quaternion.set(r.x, r.y, r.z, r.w);
        const speed = Math.hypot(lv.x, lv.y, lv.z);
        const ang = Math.hypot(av.x, av.y, av.z);
        if (speed <= settleV && ang <= settleW) d.settleS += dt;
        else d.settleS = 0;
      } else {
        // 无物理引擎时的轻量回退
        d.vel[1] -= 19.6 * dt;
        d.mesh.position.x += d.vel[0] * dt;
        d.mesh.position.y += d.vel[1] * dt;
        d.mesh.position.z += d.vel[2] * dt;
        const gy = Ground(d.mesh.position.x, d.mesh.position.z) + d.size[1] * 0.4;
        if (d.mesh.position.y <= gy) {
          d.mesh.position.y = gy;
          d.vel[0] *= 0.5; d.vel[1] = 0; d.vel[2] *= 0.5;
          d.settleS += dt;
        }
      }
      if (d.settleS >= holdS || d.age >= maxLife) {
        this._FreezeDebrisAt(i);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 检查点快照与毫秒级复原（按 R 重来 / 编辑器 Stop）
  // -------------------------------------------------------------------------

  Snapshot() {
    return this.core.Snapshot();
  }

  Reset() {
    return this.Restore(null);
  }

  Restore(snapshot = null) {
    if (this.disposed) return false;
    // 1) 立即清理全部活跃动态刚体与临时地面
    for (const d of this.activeDebris) {
      if (d.body) this.host.physics?.RemoveBody?.(d.body);
      d.mesh.visible = false;
    }
    this.activeDebris.length = 0;
    this._ClearDebrisGrounds();

    // 2) 清空静态冻结废墟批与受损簇批
    for (const fBatch of this.frozenBatches.values()) {
      fBatch.cursor = 0;
      fBatch.count = 0;
      fBatch.mesh.count = 0;
      fBatch.mesh.visible = false;
    }
    for (const cBatch of this.clusterBatches.values()) {
      cBatch.slotByClusterId.clear();
      cBatch.clusterBySlot.length = 0;
      cBatch.count = 0;
      cBatch.mesh.count = 0;
      cBatch.mesh.visible = false;
    }

    // 3) 还原核心状态，并逐件恢复完好批次矩阵与静态碰撞盒
    const res = this.core.Restore(snapshot);
    for (const piece of this.core.pieces.values()) {
      const colRec = this.pieceColliders.get(piece.id);
      if (colRec) {
        for (const cCol of colRec.clusterColliders.values()) this._RemoveStaticCollider(cCol);
        colRec.clusterColliders.clear();
        if (colRec.intactCollider) {
          this._RemoveStaticCollider(colRec.intactCollider);
          colRec.intactCollider = null;
        }
      }
      const intactBatch = this.intactBatches.get(piece.material);
      const slot = intactBatch?.slotByPieceId.get(piece.id);
      if (!piece.promoted) {
        if (intactBatch && slot !== undefined) {
          this._ComposeMatrix(piece.spec.center, piece.spec.size, piece.spec.ry, _mat);
          intactBatch.mesh.setMatrixAt(slot, _mat);
          intactBatch.mesh.instanceMatrix.needsUpdate = true;
        }
        if (colRec) {
          const intactCol = MakeColliderRecord(piece.spec.center, piece.spec.size, piece.spec.ry, {
            tag: piece.role === "roof" ? "destructibleRoof" : "destructibleWall",
            surface: piece.spec.surface,
            noClimb: piece.spec.noClimb,
            pieceId: piece.id,
            buildingId: piece.buildingId,
          });
          this._AddStaticCollider(intactCol);
          colRec.intactCollider = intactCol;
        }
      } else {
        this._PromotePiece(piece.id);
      }
    }

    for (const b of this.core.buildings.values()) {
      for (const room of b.spec.rooms || []) {
        if (room?.id) SetInteriorRoomSkyBoost(room.id, 0);
      }
      if (b.state !== "intact") this._SyncBuildingInteriorSky(b.id);
    }

    this.lastDirtyBounds = null;
    this.lastNavRefresh = null;
    this._CommitTopologyChanges(res.dirtyBounds);
    if (this.debugState.skeleton || this.debugState.navDirty) this._RebuildDebugVisuals();
    return true;
  }

  // -------------------------------------------------------------------------
  // 调试可视化覆盖层（承重骨架线框 + 局部导航脏框，标 MarkNoPrepass 绝不污染深度与速度）
  // -------------------------------------------------------------------------

  SetDebugOverlay({ skeleton, navDirty } = {}) {
    if (skeleton !== undefined) this.debugState.skeleton = !!skeleton;
    if (navDirty !== undefined) this.debugState.navDirty = !!navDirty;
    this.debugGroup.visible = this.debugState.skeleton || this.debugState.navDirty;
    if (this.debugGroup.visible) this._RebuildDebugVisuals();
    return { ...this.debugState };
  }

  _RebuildDebugVisuals() {
    while (this.debugGroup.children.length) {
      const child = this.debugGroup.children.pop();
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    if (this.debugState.skeleton) {
      const positions = [];
      const colors = [];
      const PushBox = (aabb, r, g, b) => {
        const [x0, y0, z0, x1, y1, z1] = aabb;
        const segs = [
          [x0, y0, z0, x1, y0, z0], [x1, y0, z0, x1, y0, z1], [x1, y0, z1, x0, y0, z1], [x0, y0, z1, x0, y0, z0],
          [x0, y1, z0, x1, y1, z0], [x1, y1, z0, x1, y1, z1], [x1, y1, z1, x0, y1, z1], [x0, y1, z1, x0, y1, z0],
          [x0, y0, z0, x0, y1, z0], [x1, y0, z0, x1, y1, z0], [x1, y0, z1, x1, y1, z1], [x0, y0, z1, x0, y1, z1],
        ];
        for (const s of segs) {
          positions.push(s[0], s[1], s[2], s[3], s[4], s[5]);
          colors.push(r, g, b, r, g, b);
        }
      };
      for (const b of this.core.buildings.values()) {
        for (const pid of b.spec.loadPieceIds) {
          const p = this.core.pieces.get(pid);
          if (!p || p.aliveClusters === 0) continue;
          const ratio = p.aliveClusters / Math.max(1, p.clusters.length);
          const isWarn = b.state === "warning" || b.loadIntegrity < 0.65;
          const r = isWarn ? 1.0 : (ratio < 0.99 ? 0.95 : 0.15);
          const g = isWarn ? 0.25 : (ratio < 0.99 ? 0.78 : 0.92);
          const bl = isWarn ? 0.2 : 0.3;
          PushBox(p.spec.aabb, r, g, bl);
        }
        if (b.state !== "collapsed") {
          for (const pid of b.spec.roofPieceIds) {
            const p = this.core.pieces.get(pid);
            if (!p || p.aliveClusters === 0) continue;
            PushBox(p.spec.aabb, 1.0, 0.68, 0.12);
          }
        }
      }
      if (positions.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
        const mat = MarkNoPrepass(new THREE.LineBasicMaterial({
          name: "DestructionDebugSkeleton",
          vertexColors: true,
          transparent: true,
          opacity: 0.9,
          depthTest: true,
        }));
        const lines = new THREE.LineSegments(geo, mat);
        lines.renderOrder = 12;
        this.debugGroup.add(lines);
      }
    }

    if (this.debugState.navDirty && this.lastDirtyBounds) {
      const db = this.lastDirtyBounds;
      const w = Math.max(0.5, db[3] - db[0]);
      const d = Math.max(0.5, db[5] - db[2]);
      const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.35, d));
      const mat = MarkNoPrepass(new THREE.LineBasicMaterial({
        name: "DestructionDebugNavDirty",
        color: 0xf97316,
        transparent: true,
        opacity: 0.95,
      }));
      const box = new THREE.LineSegments(geo, mat);
      box.position.set((db[0] + db[3]) * 0.5, Math.max(0.25, db[1] + 0.2), (db[2] + db[5]) * 0.5);
      box.renderOrder = 13;
      this.debugGroup.add(box);
    }
  }

  // -------------------------------------------------------------------------
  // 状态取证与销毁
  // -------------------------------------------------------------------------

  State() {
    let frozenRubbleCount = 0;
    for (const fBatch of this.frozenBatches.values()) frozenRubbleCount += fBatch.count;
    let promotedClusterInstances = 0;
    for (const cBatch of this.clusterBatches.values()) promotedClusterInstances += cBatch.count;
    return {
      ...this.core.Stats(),
      buildingsDetail: this.core.BuildingSummary(),
      runtime: {
        activeDebris: this.activeDebris.length,
        maxActiveDebris: this.maxActiveDebris,
        frozenRubble: frozenRubbleCount,
        promotedClusterInstances,
        debrisGroundTiles: this.debrisGroundKeys.size,
        intactDrawCalls: this.intactBatches.size,
        lastNavRefresh: this.lastNavRefresh,
        debugOverlay: { ...this.debugState },
      },
    };
  }

  Dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const d of this.activeDebris) {
      if (d.body) this.host.physics?.RemoveBody?.(d.body);
    }
    this.activeDebris.length = 0;
    this._ClearDebrisGrounds();
    for (const colRec of this.pieceColliders.values()) {
      if (colRec.intactCollider) this._RemoveStaticCollider(colRec.intactCollider);
      for (const cCol of colRec.clusterColliders.values()) this._RemoveStaticCollider(cCol);
    }
    this.pieceColliders.clear();
    this.root.removeFromParent();
    for (const batch of [...this.intactBatches.values(), ...this.clusterBatches.values(), ...this.frozenBatches.values()]) {
      batch.mesh.dispose();
    }
    while (this.debugGroup.children.length) {
      const child = this.debugGroup.children.pop();
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    this.unitBoxGeo.dispose();
    this.fractureGeo.dispose();
    for (const mat of this.ownedMaterials) mat.dispose();
    this.ownedMaterials.length = 0;
  }
}
