// ===========================================================================
// Script_DestructionCompiler.mjs —— 场景建筑 → 通用可破坏蓝图（纯规则，零 three / 零 Rapier）
//
// 职责：
//   把任意 tengxian-scene/1 场景或布局里的建筑体块，确定性地编译为与 UE5 Chaos 概念一致的
//   「建筑（Building）→ 模块开间（Piece）→ 预碎砖石簇（Cluster）+ 承重支撑图（Support Graph）」：
//     1. 长墙自动按 bayWidthM 切分为 ~2.4 m 标准模块段（对应 UE 模块化墙板 / Geometry Collection）；
//     2. 每段墙再确定性拆为底脚锚定残基（anchored/isStub，对应 UE FS_AnchorField）+ 上部锯齿砖石簇；
//     3. 屋顶按 ~3 m 分片，并与同栋建筑下方的承重墙段建立承重关联；
//     4. 窗棂/门板/木箱/草垛等轻质构件标记为 wood/woodProp，允许枪弹直接打碎；
//     5. 支持按建筑 ID / 分组路径挂载剧情保护策略（Full / StubOnly / LockUntilSignal / Indestructible）。
//
// 纯 Node 毫秒级可测，零 Math.random（全走确定性哈希）。
// ===========================================================================
import {
  DESTRUCTION_SCHEMA,
  DESTRUCTION_MATERIALS,
  SEMANTIC_TO_DESTRUCTION_MATERIAL,
  DESTRUCTION_TUNING,
} from "./Data_Destruction.mjs";

/** 确定性字符串哈希 → [0, 1) 浮点，替代 Math.random。 */
export function DeterministicUnit(seedStr, salt = 0) {
  let h = (2166136261 ^ (salt * 16777619)) >>> 0;
  for (let i = 0; i < seedStr.length; i += 1) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  h ^= h >>> 13;
  h = Math.imul(h, 1274126177) >>> 0;
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** 从物件 group/id 解析所属建筑 ID（例如 "08–13合并/建筑/NB3" → "NB3"）。 */
export function InferBuildingId(block) {
  if (block.buildingId) return String(block.buildingId);
  if (block.meta?.buildingId) return String(block.meta.buildingId);
  const rid = block.roomId || block.meta?.roomId;
  if (rid) return String(rid).split("_")[0];
  const group = block.group || "";
  const parts = group.split("/").filter(Boolean);
  // 常见场景层级：<阶段>/建筑/<栋号> 或 破坏场/<院落名>/<子类别>
  const bIdx = parts.findIndex((p) => p === "建筑" || p === "院落" || p === "房屋");
  if (bIdx >= 0 && parts[bIdx + 1]) return parts[bIdx + 1];
  if (parts.length >= 2 && /院|房|庙|堂|屋|堡|楼|House|Yard|Courtyard|Temple|Church|Aid|Bunker/i.test(parts[1])) {
    return parts[1];
  }
  const id = String(block.id || "");
  const m = id.match(/^([A-Za-z0-9]+?)(?:_House|_Wall|_Roof|_Pier|_Sill|_Lintel|_Frame|_Door|_Win|_Prop)/i);
  if (m) return m[1];
  return parts[parts.length - 1] || id || "Standalone";
}

/** 推导构件的破坏材质键（查表 Data_Destruction.DESTRUCTION_MATERIALS）。 */
export function ResolveDestructionMaterial(block) {
  const explicit = block.destructionMaterial || block.meta?.destructionMaterial;
  if (explicit && DESTRUCTION_MATERIALS[explicit]) return explicit;
  const id = String(block.id || "");
  if (/Roof|Tile|Eave|Ridge/i.test(id) || block.semantic === "roof") return "roofTile";
  if (/Frame|Door|Window|Shutter|Beam|Truss|Stake|Fence|Crate|Plank|Bench|Table/i.test(id)) return "timber";
  if (/Hay|Straw|Prop|Box|Barrel|Jar|Vat|Cart/i.test(id)) return "woodProp";
  if (/Sandbag|Bag/i.test(id)) return "sandbag";
  if (/Wire|Metal|Iron|Rail/i.test(id)) return "metal";
  if (/Earth|Mud|Adobe|Rammed/i.test(id)) return "rammedEarth";
  if (/Brick|Pier|Pillar|Corner/i.test(id)) return "brick";
  const bySem = SEMANTIC_TO_DESTRUCTION_MATERIAL[block.semantic];
  if (bySem && DESTRUCTION_MATERIALS[bySem]) return bySem;
  return "plaster";
}

/** 分类结构角色：roof / wall / pillar / yardWall / sill / lintel / wood / prop。 */
export function ClassifyStructuralRole(block, materialId, groundY) {
  const explicit = block.destructionRole || block.meta?.destructionRole;
  if (explicit) return explicit;
  const id = String(block.id || "");
  const bottomY = block.y - block.h * 0.5;
  const topY = block.y + block.h * 0.5;
  if (materialId === "roofTile" || /Roof/i.test(id)) return "roof";
  if (materialId === "timber") {
    if (/Frame|Shutter|Door|Window/i.test(id)) return "wood";
    if (/Beam|Truss/i.test(id)) return "roof";
    return "wood";
  }
  if (materialId === "woodProp" || materialId === "sandbag" || materialId === "metal") return "prop";
  if (/Lintel/i.test(id) || bottomY - groundY > 1.45) return "lintel";
  if (/Sill/i.test(id) || topY - groundY < 1.15) return "sill";
  if (/Pier|Pillar|Corner/i.test(id)) return "pillar";
  if (/Wall[FBRL]|YardWall|CourtyardWall/i.test(id)) return "yardWall";
  return "wall";
}

/** 将局部点 (lx, ly, lz) 变换到世界坐标（绕 Y 轴 ry）。 */
export function LocalToWorld(cx, cy, cz, ry, lx, ly, lz) {
  const c = Math.cos(ry || 0);
  const s = Math.sin(ry || 0);
  return [cx + lx * c + lz * s, cy + ly, cz - lx * s + lz * c];
}

/** 计算旋转盒的轴对齐包围盒 [minX, minY, minZ, maxX, maxY, maxZ]。 */
export function OrientedBoxAabb(center, size, ry) {
  const hx = size[0] * 0.5, hy = size[1] * 0.5, hz = size[2] * 0.5;
  const c = Math.abs(Math.cos(ry || 0)), s = Math.abs(Math.sin(ry || 0));
  const ex = hx * c + hz * s;
  const ez = hx * s + hz * c;
  return [
    center[0] - ex, center[1] - hy, center[2] - ez,
    center[0] + ex, center[1] + hy, center[2] + ez,
  ];
}

/** 匹配建筑/构件的策略配置（支持按 buildingId、blockId 或 group 前缀匹配）。 */
function ResolvePolicyEntry(block, buildingId, policies = {}) {
  const raw = block.destructionPolicy || block.meta?.destructionPolicy
    || policies.byBlockId?.[block.id]
    || policies.byBuildingId?.[buildingId]
    || null;
  if (typeof raw === "string") return { policy: raw, unlockSignal: null };
  if (raw && typeof raw === "object") {
    return { policy: raw.policy || "full", unlockSignal: raw.unlockSignal || null };
  }
  const def = policies.defaultPolicy || "full";
  return { policy: def, unlockSignal: null };
}

/**
 * 将单个模块开间（Piece）拆分为确定性砖石/木构预碎簇（Clusters）。
 * 墙体与院墙会生成底脚锚定残基（isStub/anchored）与上部错缝锯齿簇；
 * 同一列上下簇建立 supports 关系（下方打空时，上方悬空块自动脱离砸落）。
 */
function SubdividePieceIntoClusters(piece, matSpec, tuning) {
  const [w, h, d] = piece.size;
  const isHorizontalSlab = piece.role === "roof";
  const canHaveStub = (piece.role === "wall" || piece.role === "pillar" || piece.role === "yardWall")
    && h >= tuning.stubMinHeightM + 0.35
    && matSpec.stubRatio > 0;

  if (piece.role === "wood" || piece.role === "prop" || piece.role === "sill" || piece.role === "lintel") {
    // 门窗/木件/过梁/道具按 1–2 个轻量簇拆分，不保留残基
    const cols = Math.max(1, Math.min(2, Math.round(Math.max(w, d) / 1.1)));
    const alongX = w >= d;
    const span = alongX ? w : d;
    const clusters = [];
    for (let c = 0; c < cols; c += 1) {
      const f0 = -0.5 + c / cols;
      const f1 = -0.5 + (c + 1) / cols;
      const mid = (f0 + f1) * 0.5 * span;
      const seg = (f1 - f0) * span;
      const lc = alongX ? [mid, 0, 0] : [0, 0, mid];
      const lsz = alongX ? [seg, h, d] : [w, h, seg];
      const wc = LocalToWorld(piece.center[0], piece.center[1], piece.center[2], piece.ry, lc[0], lc[1], lc[2]);
      const cid = `${piece.id}_c${c}`;
      const hp = Math.max(8, matSpec.damageThreshold * (0.85 + 0.3 * DeterministicUnit(cid, 1)));
      clusters.push({
        id: cid,
        pieceId: piece.id,
        buildingId: piece.buildingId,
        col: c,
        row: 0,
        localCenter: lc,
        localSize: lsz,
        worldCenter: wc,
        size: lsz,
        ry: piece.ry,
        aabb: OrientedBoxAabb(wc, lsz, piece.ry),
        hp,
        maxHp: hp,
        anchored: piece.role === "sill",
        isStub: false,
        supportedBy: [],
        jaggedSeed: DeterministicUnit(cid, 7),
      });
    }
    return clusters;
  }

  if (isHorizontalSlab) {
    // 屋顶板块拆成 2×2 瓦片/木桁架片，挂在建筑承重图上，不锚定地面
    const cols = Math.max(1, Math.min(2, Math.round(w / 1.6)));
    const rows = Math.max(1, Math.min(2, Math.round(d / 1.6)));
    const clusters = [];
    for (let r = 0; r < rows; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const lx = (-0.5 + (c + 0.5) / cols) * w;
        const lz = (-0.5 + (r + 0.5) / rows) * d;
        const lsz = [w / cols, h, d / rows];
        const wc = LocalToWorld(piece.center[0], piece.center[1], piece.center[2], piece.ry, lx, 0, lz);
        const cid = `${piece.id}_r${r}c${c}`;
        const hp = Math.max(18, matSpec.damageThreshold * (0.85 + 0.3 * DeterministicUnit(cid, 2)));
        clusters.push({
          id: cid,
          pieceId: piece.id,
          buildingId: piece.buildingId,
          col: c,
          row: r,
          localCenter: [lx, 0, lz],
          localSize: lsz,
          worldCenter: wc,
          size: lsz,
          ry: piece.ry,
          aabb: OrientedBoxAabb(wc, lsz, piece.ry),
          hp,
          maxHp: hp,
          anchored: false,
          isStub: false,
          supportedBy: [],
          jaggedSeed: DeterministicUnit(cid, 11),
        });
      }
    }
    return clusters;
  }

  // 竖向墙段 / 砖墩 / 院墙：底行锚定残基 + 上部错缝锯齿簇
  const alongX = w >= d;
  const span = alongX ? w : d;
  const cols = Math.max(1, Math.min(matSpec.clusterCols || 3, Math.max(1, Math.round(span / 0.85))));
  const rows = Math.max(2, Math.min(matSpec.clusterRows || 3, Math.max(2, Math.round(h / 0.9))));

  // 行高度分配：第 0 行（底脚）高度对齐 stubMinHeightM..stubMaxHeightM
  const stubH = canHaveStub
    ? Math.max(tuning.stubMinHeightM, Math.min(tuning.stubMaxHeightM, h * matSpec.stubRatio))
    : h / rows;
  const upperH = Math.max(0.25, (h - stubH) / Math.max(1, rows - 1));
  const rowHeights = [stubH];
  for (let r = 1; r < rows; r += 1) rowHeights.push(upperH);

  const clusters = [];
  const gridIds = [];
  let yCursor = -h * 0.5;
  for (let r = 0; r < rows; r += 1) {
    const rh = rowHeights[r];
    const rowRow = [];
    // 错缝偏移让上下两行砖缝交错，炸开后天然形成锯齿断口（无需运行期布尔运算）
    const stagger = (r % 2 === 1 && cols >= 2) ? 0.08 : -0.05;
    const cuts = [-0.5];
    for (let c = 1; c < cols; c += 1) {
      const jitter = (DeterministicUnit(`${piece.id}_cut_${r}_${c}`, 3) - 0.5) * 0.14 + stagger * (0.5 / cols);
      const frac = Math.max(cuts[c - 1] + 0.14, Math.min(0.5 - 0.14 * (cols - c), -0.5 + c / cols + jitter));
      cuts.push(frac);
    }
    cuts.push(0.5);

    for (let c = 0; c < cols; c += 1) {
      const f0 = cuts[c], f1 = cuts[c + 1];
      const seg = Math.max(0.18, (f1 - f0) * span);
      const mid = (f0 + f1) * 0.5 * span;
      const ly = yCursor + rh * 0.5;
      const lc = alongX ? [mid, ly, 0] : [0, ly, mid];
      const lsz = alongX ? [seg, rh, d] : [w, rh, seg];
      const wc = LocalToWorld(piece.center[0], piece.center[1], piece.center[2], piece.ry, lc[0], lc[1], lc[2]);
      const cid = `${piece.id}_r${r}c${c}`;
      const isBottom = r === 0;
      // 砖墩抗性高于普通墙体，墙顶略脆于墙脚
      const roleMult = piece.role === "pillar" ? 1.25 : 1.0;
      const rowMult = isBottom ? 1.22 : (r === rows - 1 ? 0.88 : 1.0);
      const hp = Math.max(16, matSpec.damageThreshold * roleMult * rowMult * (0.9 + 0.2 * DeterministicUnit(cid, 5)));

      // 计算正下方支撑该块的下层簇（任一底脚被彻底炸飞时，上部悬空块可脱离坍塌）
      const supportedBy = [];
      if (r > 0 && gridIds[r - 1]) {
        for (const below of gridIds[r - 1]) {
          const overlap = Math.min(f1, below.f1) - Math.max(f0, below.f0);
          if (overlap > 0.04) supportedBy.push(below.id);
        }
      }
      const cluster = {
        id: cid,
        pieceId: piece.id,
        buildingId: piece.buildingId,
        col: c,
        row: r,
        localCenter: lc,
        localSize: lsz,
        worldCenter: wc,
        size: lsz,
        ry: piece.ry,
        aabb: OrientedBoxAabb(wc, lsz, piece.ry),
        hp,
        maxHp: hp,
        anchored: isBottom,
        isStub: isBottom && canHaveStub,
        supportedBy,
        jaggedSeed: DeterministicUnit(cid, 13),
      };
      clusters.push(cluster);
      rowRow.push({ id: cid, f0, f1 });
    }
    gridIds.push(rowRow);
    yCursor += rh;
  }
  return clusters;
}

/**
 * 将单个场景块（可能长达 10–14 m 的整面院墙/房墙）自动切分为模块化开间 Pieces。
 */
function SegmentBlockIntoPieces(block, buildingId, materialId, role, policyEntry, groundY, tuning) {
  const matSpec = DESTRUCTION_MATERIALS[materialId] || DESTRUCTION_MATERIALS.plaster;
  const ry = block.ry || 0;
  const w = block.w, h = block.h, d = block.d;
  const pieces = [];

  if (role === "roof") {
    const nx = Math.max(1, Math.ceil(w / tuning.roofPanelMaxSpanM));
    const nz = Math.max(1, Math.ceil(d / tuning.roofPanelMaxSpanM));
    const pw = w / nx, pd = d / nz;
    for (let iz = 0; iz < nz; iz += 1) {
      for (let ix = 0; ix < nx; ix += 1) {
        const lx = (-0.5 + (ix + 0.5) / nx) * w;
        const lz = (-0.5 + (iz + 0.5) / nz) * d;
        const center = LocalToWorld(block.x, block.y, block.z, ry, lx, 0, lz);
        const size = [pw, h, pd];
        const pid = (nx === 1 && nz === 1) ? block.id : `${block.id}_p${ix}_${iz}`;
        const piece = {
          id: pid,
          sourceBlockId: block.id,
          buildingId,
          role,
          material: materialId,
          semantic: block.semantic || "roof",
          surface: matSpec.surface,
          policy: policyEntry.policy,
          unlockSignal: policyEntry.unlockSignal,
          center,
          size,
          ry,
          aabb: OrientedBoxAabb(center, size, ry),
          groundY,
          isLoadBearing: false,
          loadWeight: 0,
          noClimb: !!block.noClimb,
          clusters: [],
        };
        piece.clusters = SubdividePieceIntoClusters(piece, matSpec, tuning);
        pieces.push(piece);
      }
    }
    return pieces;
  }

  const alongX = w >= d;
  const span = alongX ? w : d;
  const maxBay = (role === "wood" || role === "prop" || role === "sill" || role === "lintel")
    ? Math.max(2.6, matSpec.bayWidthM)
    : Math.min(tuning.wallBayMaxLengthM, matSpec.bayWidthM || 2.4);
  const segCount = Math.max(1, Math.ceil(span / maxBay));
  const segLen = span / segCount;

  for (let i = 0; i < segCount; i += 1) {
    const offset = (-0.5 + (i + 0.5) / segCount) * span;
    const lx = alongX ? offset : 0;
    const lz = alongX ? 0 : offset;
    const center = LocalToWorld(block.x, block.y, block.z, ry, lx, 0, lz);
    const size = alongX ? [segLen, h, d] : [w, h, segLen];
    const pid = segCount === 1 ? block.id : `${block.id}_b${i}`;
    const isLoadBearing = role === "wall" || role === "pillar";
    const loadWeight = isLoadBearing ? segLen * (role === "pillar" ? 1.45 : 1.0) : 0;
    const piece = {
      id: pid,
      sourceBlockId: block.id,
      buildingId,
      role,
      material: materialId,
      semantic: block.semantic || "plaster",
      surface: matSpec.surface,
      policy: policyEntry.policy,
      unlockSignal: policyEntry.unlockSignal,
      center,
      size,
      ry,
      aabb: OrientedBoxAabb(center, size, ry),
      groundY,
      isLoadBearing,
      loadWeight,
      noClimb: !!block.noClimb,
      clusters: [],
    };
    piece.clusters = SubdividePieceIntoClusters(piece, matSpec, tuning);
    pieces.push(piece);
  }
  return pieces;
}

/**
 * 编译场景块列表为标准可破坏蓝图（UE5 GeometryCollection + SupportGraph 抽象）。
 *
 * @param {object} input
 * @param {Array<object>} input.blocks      标准体块列表（{ id, x, y, z, w, h, d, ry?, semantic?, tag?, group?, solid?, visual?, meta? }）
 * @param {(x:number,z:number)=>number} [input.groundAt] 共享地形高度采样器
 * @param {object} [input.policies]         { defaultPolicy?, byBuildingId?, byBlockId? }
 * @param {object} [input.tuning]           覆写 DESTRUCTION_TUNING
 * @returns {object} DestructibleBlueprint（纯 JSON 结构，可直接序列化或交 Script_DestructionCore）
 */
export function CompileDestructionBlueprint({
  blocks = [],
  groundAt = () => 0,
  policies = {},
  tuning = DESTRUCTION_TUNING,
} = {}) {
  const skipTags = new Set(tuning.skipColliderTags || DESTRUCTION_TUNING.skipColliderTags);
  const buildingMap = new Map();
  const pieces = [];
  const sourceBlockIds = new Set();

  for (const block of blocks) {
    if (!block || !block.id) continue;
    if (block.destructible === false || block.meta?.destructible === false) continue;
    if (block.visual === false || block.solid === false) continue;
    if (block.dynamic || block.treeModel || block.waterRibbon) continue;
    if (skipTags.has(block.tag) || skipTags.has(block.semantic)) continue;
    if (!(block.w > 0.04) || !(block.h > 0.04) || !(block.d > 0.04)) continue;

    const buildingId = InferBuildingId(block);
    const materialId = ResolveDestructionMaterial(block);
    const groundY = Number(groundAt(block.x, block.z)) || 0;
    const role = ClassifyStructuralRole(block, materialId, groundY);
    const policyEntry = ResolvePolicyEntry(block, buildingId, policies);

    const segs = SegmentBlockIntoPieces(block, buildingId, materialId, role, policyEntry, groundY, tuning);
    if (!segs.length) continue;

    sourceBlockIds.add(block.id);
    let b = buildingMap.get(buildingId);
    if (!b) {
      b = {
        id: buildingId,
        policy: policyEntry.policy,
        unlockSignal: policyEntry.unlockSignal,
        bounds: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity],
        loadBearingWeightTotal: 0,
        pieceIds: [],
        loadPieceIds: [],
        roofPieceIds: [],
        rooms: [],
      };
      buildingMap.set(buildingId, b);
    }
    const room = block.room || block.meta?.room;
    if (room) {
      b.rooms.push({ id: block.roomId || block.meta?.roomId || block.id, ...room });
    }
    for (const piece of segs) {
      pieces.push(piece);
      b.pieceIds.push(piece.id);
      if (piece.isLoadBearing) {
        b.loadPieceIds.push(piece.id);
        b.loadBearingWeightTotal += piece.loadWeight;
      }
      if (piece.role === "roof") b.roofPieceIds.push(piece.id);
      const a = piece.aabb;
      b.bounds[0] = Math.min(b.bounds[0], a[0]);
      b.bounds[1] = Math.min(b.bounds[1], a[1]);
      b.bounds[2] = Math.min(b.bounds[2], a[2]);
      b.bounds[3] = Math.max(b.bounds[3], a[3]);
      b.bounds[4] = Math.max(b.bounds[4], a[4]);
      b.bounds[5] = Math.max(b.bounds[5], a[5]);
    }
  }

  // 按物理邻接精化承重图（对应 UE5 Chaos Support Graph）：
  // 只有真正贴近屋顶脚印的墙/柱才算屋顶承重件；远离正房的外院围墙不会虚假“撑住”屋顶，
  // 炸外院墙不误塌正房，炸正房承重墙达阈值则真实塌顶。
  const pieceById = new Map(pieces.map((p) => [p.id, p]));
  const buildings = [...buildingMap.values()].map((b) => {
    if (b.roofPieceIds.length > 0 && b.loadPieceIds.length > 0) {
      const roofs = b.roofPieceIds.map((id) => pieceById.get(id)).filter(Boolean);
      const supportingIds = [];
      let supportingWeight = 0;
      for (const pid of b.loadPieceIds) {
        const p = pieceById.get(pid);
        if (!p) continue;
        const pa = p.aabb;
        const supportsRoof = roofs.some((r) => {
          const ra = r.aabb;
          const overlapX = pa[3] + 0.9 >= ra[0] && pa[0] - 0.9 <= ra[3];
          const overlapZ = pa[5] + 0.9 >= ra[2] && pa[2] - 0.9 <= ra[5];
          const reachesEave = pa[4] + 0.8 >= ra[1];
          return overlapX && overlapZ && reachesEave;
        });
        if (supportsRoof) {
          supportingIds.push(pid);
          supportingWeight += p.loadWeight;
        } else {
          p.isLoadBearing = false;
          p.loadWeight = 0;
        }
      }
      if (supportingIds.length > 0) {
        b.loadPieceIds = supportingIds;
        b.loadBearingWeightTotal = supportingWeight;
      }
    }
    return {
      ...b,
      hasRoof: b.roofPieceIds.length > 0 && b.loadBearingWeightTotal > 0,
    };
  });

  let clusterCount = 0;
  for (const p of pieces) clusterCount += p.clusters.length;

  return {
    schema: DESTRUCTION_SCHEMA,
    buildings,
    pieces,
    sourceBlockIds: [...sourceBlockIds],
    summary: {
      buildings: buildings.length,
      roofBuildings: buildings.filter((b) => b.hasRoof).length,
      pieces: pieces.length,
      clusters: clusterCount,
    },
  };
}
