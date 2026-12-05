// 《台儿庄：血战滕县》导航网格：一张"哪儿站得住"的位图 + 按目标算的下坡场。
//
// 为什么非有不可（这一条是实跑逼出来的，不是工程洁癖）：
// 这座城是一进一进的四合院，鲁南民居对外不开窗、四面围墙，4674 个 wall 碰撞盒。
// AI 原来的走法是"直奔目标 + 撞墙沿轴滑 + 卡住随机拐个弯"。取证：
//   · 停摆时刻 163 对 40 m 内的敌我通视 **0 对**，挡住的六十条射线里
//     32 条撞 rampart、28 条撞 wall；
//   · 日军兵力重心在 t=200…320 s 之间**一个像素都不动**，37 人里 12—15 人
//     常年 stuck、15—21 人常年"绕行中"；
//   · 把随机拐弯改成认死方向的沿墙走反而更糟：直奔方向与拐 99° 的方向同时被挡时
//     就是死锁，位置一帧都不动。
// 也就是说"打一分半就停摆"的物理原因是**没有寻路**，而不是通视或守点纪律。
// 一个院子的门洞只有 3.2 m 宽，靠局部避障是撞不进去的。
//
// 做法是最便宜的那一种，不上 A*：
//   1. 把静态碰撞盒栅格化成一张 1 m 一格的"走不走得过去"位图（一次性，建关时做）；
//   2. 泛洪出连通分量，把打不进去的院子从目标里剔掉（见 _BuildComponents）；
//   3. 对每个目标做一次八邻域 BFS，得到一张距离场；
//   4. 每个兵每帧只做一次"看八个邻格谁的距离小"的下坡，代价是常数级。
// 距离场按目标缓存（目标先量化到 8 m，好让一个班的横向偏移落进同一张场里）。
// 实测（500×460 m / 1 m 格 / 23 万格）：建图 47 ms、每张场 BFS 5.3 ms、
// 一张场 460 KB（Int16），缓存 12 张。格子取 1 m 不是保守：2 m 一格时
// 新关帝庙的门洞会被栅格化封死（连通率 0.1%），1 m 才通。
// BFS 是**跨帧摊的**（2026-08-27）：一张 5.3 ms 的场同帧算完就是一根 5—10 ms 的
// CPU 突刺（FrameProfiler 抓到的「偶尔掉到 52 fps」一半是它），现在每帧最多花
// pumpBudgetMs 毫秒（默认 0.8，机器无关的硬顶），没算完的键返回 null、
// 调用方直奔目标几帧。
//
// 没有 Math.random、没有外部资源、没有 three 依赖 —— 这个文件是纯算术。

import { TRAVERSAL } from "./Data_Traversal.mjs";
import { TerrainCliffBetween, TerrainSteepAt } from "./Script_Traversal.mjs";

const NEIGHBOURS = [
  [1, 0], [-1, 0], [0, 1], [0, -1],
  [1, 1], [1, -1], [-1, 1], [-1, -1],
];
const NEIGHBOUR_X = Int8Array.from(NEIGHBOURS, (n) => n[0]);
const NEIGHBOUR_Z = Int8Array.from(NEIGHBOURS, (n) => n[1]);
/** NEIGHBOURS[k] 的反方向下标（i→j 是 k，j→i 就是 OPPOSITE[k]）。 */
const OPPOSITE = Int8Array.from(NEIGHBOURS, ([x, z]) => NEIGHBOURS.findIndex(([a, b]) => a === -x && b === -z));
/** 斜向邻格 k 拆成的两条正交方向下标（非斜向为 -1）：防止斜步抄近道贴着陡壁角切上沟壁斜坡。 */
const DIAG_KX = Int8Array.from(NEIGHBOURS, ([x, z]) => (x && z ? NEIGHBOURS.findIndex(([a, b]) => a === x && b === 0) : -1));
const DIAG_KZ = Int8Array.from(NEIGHBOURS, ([x, z]) => (x && z ? NEIGHBOURS.findIndex(([a, b]) => a === 0 && b === z) : -1));
/** 近处绕陡壁的小窗半径（格）。窗以目标格为中心，人在窗外就退回全局场。 */
const LOCAL_RADIUS_CELLS = 32;
const LOCAL_CACHE = 24;
/** 按格心刷墙时在 margin 之外再让出的距离（米）：margin 0.15 + 0.2 ≈ 人的半径。 */
const CENTRE_RASTER_EXTRA_M = 0.2;

function NeighbourIndex(ox, oz) {
  for (let k = 0; k < 8; k += 1) if (NEIGHBOUR_X[k] === ox && NEIGHBOUR_Z[k] === oz) return k;
  return -1;
}

export class NavGrid {
  /**
   * @param {object} battlefield 需要 bounds / colliders / GroundHeight
   * @param {object} options cell 格边长（米）；margin 与 AI 的 Blocked() 保持一致；
   *   stepOver 能跨过去的高度（通行阶梯第一档 TRAVERSAL.stepMax，与 Blocked 同源）
   */
  constructor(battlefield, { cell = 1.0, margin = 0.15, stepOver = TRAVERSAL.stepMax,
    fieldCache = 32, quantiseM = 16, pumpBudgetMs = 0.8, terrainCliffs = battlefield.terrainCliffs === true } = {}) {
    const b = battlefield.bounds;
    this.cell = cell;
    this.minX = b.minX;
    this.minZ = b.minZ;
    this.width = Math.max(1, Math.ceil((b.maxX - b.minX) / cell));
    this.height = Math.max(1, Math.ceil((b.maxZ - b.minZ) / cell));
    this.blocked = new Uint8Array(this.width * this.height);
    this.margin = margin;
    this.stepOver = stepOver;
    this.revisions = 0;
    this.fieldCache = new Map();
    this.fieldLimit = fieldCache;
    this.fieldHits = 0;
    this.fieldMisses = 0;         // 缓存抖动会让每帧都重算 BFS，必须能量得到
    this.fieldStarved = 0;        // 这一帧的 BFS 预算用完、只好退回直奔目标的次数
    this.quantiseM = quantiseM;
    // 预算的单位是**毫秒**，不是张数也不是格数。演进两步，都是 FrameProfiler 量出来的：
    //   · 旧口径「每帧最多 2 张 BFS」：一张 5.3 ms，两张同帧 ~10.6 ms 挂在 ai 桶，
    //     60 Hz 的 16.7 ms 直接被吃穿 ——「帧率偶尔掉到 52」的主凶；
    //   · 中间版按格数（26000 格/帧）：格数换算毫秒跟机器走，慢机上实测 max 4.2 ms，
    //     突刺只是变小没有变没。现在 _Pump 每 1024 次扩展看一次表，超时就停，
    //     花多少时间是**硬顶**。没算完的键照旧返回 null，消费方本来就有
    //     「退回直奔目标」的路（Steer 返回 false），差这几帧没人看得出来。
    this.pumpBudgetMs = pumpBudgetMs;
    this.pumpSpentMs = 0;         // 本帧已经花在 _Pump 上的毫秒
    this.pending = null;          // 正在跨帧摊的那张场：{ key, dist, head, tail }
    this.distPool = [];           // 被 LRU 挤掉的 Int16Array 回收复用（一张 460 KB）
    this.queue = new Int32Array(this.width * this.height);
    // Refresh({ spread: true }) 的连通分量每帧最多花这么多毫秒（见 _PumpComponents）。
    this.componentBudgetMs = 2;
    this.componentJob = null;
    this.componentSpare = null;
    this.componentQueue = null;
    this.rasterJob = null;         // Refresh({ spread: true }) 的跨帧栅格化（见 _PumpRaster）
    this.blockedSpare = null;
    /**
     * 地形陡壁（2026-11-30，与 Script_Physics 的 CharacterBody._ClipTerrainCliff 同一条判据）：
     * climb[i] 的第 k 位 = 从格 i 往 NEIGHBOURS[k] 那一格走会撞上土墙（只挡往上，往下跳不挡）。
     * 关卡没开 terrainCliffs 时是 null，导航逐位不变。
     */
    this.cliffEdges = 0;
    this.climb = terrainCliffs ? this._BuildClimb(battlefield) : null;
    this.localFields = new Map();

    this.Refresh(battlefield);
  }

  /**
   * 陡壁位图：每格中心取一次地面，相邻两格高差够大的才按 TerrainCliffBetween 细查。
   * 细查用「站得住的地面」= 地形与能一步踩上去的实体顶面（台阶、踏垛）里较高的那个 ——
   * 墙脚放了台阶，那一处就不是墙（出沟点）。地形不随场景换态而变，只在建图时算一次。
   * 头顶 / 脚下架着实体的格（桥面、板桥、洞顶：底面高出地面 1 m 以上）不标陡壁 —— 走在桥面上的人
   * 脚底在桥上，底下河槽的岸坡挡不着他（物理那边同理：墙在脚底以下就不算）。
   */
  _BuildClimb(battlefield) {
    const Ground = (battlefield.BaseGroundHeight || battlefield.GroundHeight).bind(battlefield);
    const Near = battlefield.NearbyColliders
      ? (x, z) => battlefield.NearbyColliders(x, z, 0.5) : () => battlefield.colliders || [];
    const reach = TRAVERSAL.stepMax + 0.45;
    let treadX = NaN, treadZ = NaN, onTread = false;
    const Surface = (x, z) => {
      const g = Ground(x, z);
      let y = g;
      for (const box of Near(x, z)) {
        if (!box || box.tag === "airWall" || box.max[1] <= y || box.max[1] - g > reach) continue;
        if (x < box.min[0] || x > box.max[0] || z < box.min[2] || z > box.max[2]) continue;
        y = box.max[1];
      }
      treadX = x; treadZ = z; onTread = y > g;
      return y;
    };
    Surface.tread = (x, z) => (x === treadX && z === treadZ ? onTread : (Surface(x, z), onTread));
    const { width, height, cell } = this;
    const climb = new Uint8Array(width * height);
    const centre = new Float32Array(width * height);
    const decked = new Uint8Array(width * height);
    for (const box of battlefield.colliders || []) {
      if (!box || box.tag === "airWall") continue;
      const x0 = Math.max(0, this._Cx(box.min[0])), x1 = Math.min(width - 1, this._Cx(box.max[0]));
      const z0 = Math.max(0, this._Cz(box.min[2])), z1 = Math.min(height - 1, this._Cz(box.max[2]));
      if (x1 < x0 || z1 < z0 || (x1 - x0 + 1) * (z1 - z0 + 1) > 40000) continue;
      for (let gz = z0; gz <= z1; gz += 1) for (let gx = x0; gx <= x1; gx += 1) {
        const x = this._CellCenterX(gx), z = this._CellCenterZ(gz);
        if (x < box.min[0] || x > box.max[0] || z < box.min[2] || z > box.max[2]) continue;
        if (box.min[1] > Ground(x, z) + 1.0) decked[gz * width + gx] = 1;
      }
    }
    for (let gz = 0; gz < height; gz += 1) {
      const z = this._CellCenterZ(gz);
      for (let gx = 0; gx < width; gx += 1) centre[gz * width + gx] = Ground(this._CellCenterX(gx), z);
    }
    this.cellY = centre;
    for (let gz = 0; gz < height; gz += 1) {
      for (let gx = 0; gx < width; gx += 1) {
        const i = gz * width + gx;
        for (let k = 0; k < 8; k += 1) {
          const nx = gx + NEIGHBOUR_X[k], nz = gz + NEIGHBOUR_Z[k];
          if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
          // 两格中心高差不过一级台阶就连着：格心落在沟壁半腰（窄沟、拐弯处常见）时，沟底那几格不能因此断开。
          // 高差过了一级台阶、中间又有一段陡壁，才算墙（缓坡上的一米格高差也会过台阶，但那不是墙）。
          if (centre[nz * width + nx] - centre[i] <= this.stepOver) continue;
          if (decked[i] || decked[nz * width + nx]) continue;
          const ax = this._CellCenterX(gx), az = this._CellCenterZ(gz);
          // 腰高以下的土坎算连着：AI 顶上去卡住时自己翻（Script_Ai.TryVault → TerrainVaultPlan）；
          // 但格心若已落在陡壁半腰（TerrainSteepAt），不能再白送一次 1.2 m 翻越，否则 1.8–2.0 m 平滑沟壁会被 1 m 格拆成两截假翻越。
          const maxRise = TerrainSteepAt(Surface, ax, az) ? this.stepOver : TRAVERSAL.vaultMax;
          if (TerrainCliffBetween(Surface, ax, az, ax + NEIGHBOUR_X[k] * cell, az + NEIGHBOUR_Z[k] * cell, undefined, maxRise)) {
            climb[i] |= 1 << k;
            this.cliffEdges += 1;
          }
        }
      }
    }
    return climb;
  }

  /** 从 (x0,z0) 直线走到 (x1,z1) 会不会撞上陡壁（按经过的格逐步查 climb 位）。没开陡壁时恒为 false。 */
  CliffOnLine(x0, z0, x1, z1) {
    if (!this.climb) return false;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.ceil(len / (this.cell * 0.5)));
    let gx = this._Cx(x0), gz = this._Cz(z0);
    for (let s = 1; s <= n; s += 1) {
      const nx = this._Cx(x0 + (x1 - x0) * s / n), nz = this._Cz(z0 + (z1 - z0) * s / n);
      if (nx === gx && nz === gz) continue;
      if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false;
      const k = NeighbourIndex(Math.sign(nx - gx), Math.sign(nz - gz));
      if (k >= 0 && (this.climb[gz * this.width + gx] & (1 << k))) return true;
      gx = nx; gz = nz;
    }
    return false;
  }

  /**
   * 从 (x0,z0) 走到 (x1,z1) 最少几格（八邻域、带陡壁方向与墙角规则），走不到返回 -1。
   * 一次性的整图 BFS，给布设校验与测试用（Script_TrenchExitTest），引擎路径不调。
   * @param {(gx:number,gz:number)=>boolean} [extraBlocked] 额外当墙的格（比如只挡玩家的空气墙）
   * @param {number} [goalRadiusM] 走到离终点这么近就算到（AI 的到位半径；编排点常常画在沟壁半腰上）
   */
  PathCells(x0, z0, x1, z1, extraBlocked = null, goalRadiusM = 0) {
    const { width, height, blocked } = this;
    const sx = this._Cx(x0), sz = this._Cz(z0), tx = this._Cx(x1), tz = this._Cz(z1);
    const inside = (gx, gz) => gx >= 0 && gz >= 0 && gx < width && gz < height;
    if (!inside(sx, sz) || !inside(tx, tz)) return -1;
    const Wall = (gx, gz) => blocked[gz * width + gx] || (extraBlocked && extraBlocked(gx, gz));
    const dist = new Int32Array(width * height).fill(-1);
    const queue = new Int32Array(width * height);
    const start = sz * width + sx, goal = tz * width + tx;
    let head = 0, tail = 0;
    dist[start] = 0; queue[tail++] = start;
    const goalR2 = goalRadiusM * goalRadiusM;
    while (head < tail) {
      const cur = queue[head++];
      if (cur === goal) return dist[cur];
      if (goalR2 > 0) {
        const ccx = cur % width, ccz = (cur - ccx) / width;
        const ex = this._CellCenterX(ccx) - x1, ez = this._CellCenterZ(ccz) - z1;
        if (ex * ex + ez * ez <= goalR2) return dist[cur];
      }
      const cx = cur % width, cz = (cur - cx) / width;
      for (let k = 0; k < 8; k += 1) {
        const nx = cx + NEIGHBOUR_X[k], nz = cz + NEIGHBOUR_Z[k];
        if (!inside(nx, nz)) continue;
        const ni = nz * width + nx;
        if (dist[ni] >= 0 || (ni !== goal && Wall(nx, nz)) || !this._Climbable(cur, k, ni)) continue;
        if (NEIGHBOUR_X[k] && NEIGHBOUR_Z[k] && (Wall(nx, cz) || Wall(cx, nz))) continue;
        dist[ni] = dist[cur] + 1;
        queue[tail++] = ni;
      }
    }
    return -1;
  }

  /** 从格 i 往第 k 个邻格 ni 这一步上不上得去（斜步往高处超一级台阶切时，同时要求两条正交分向也不撞陡壁，免得抄角爬上沟壁斜坡）。 */
  _Climbable(i, k, ni = -1) {
    if (!this.climb) return true;
    const mask = this.climb[i];
    if (mask & (1 << k)) return false;
    const kx = DIAG_KX[k];
    if (kx >= 0 && ni >= 0 && this.cellY && this.cellY[ni] > this.cellY[i] + this.stepOver
      && ((mask & (1 << kx)) || (mask & (1 << DIAG_KZ[k])))) return false;
    return true;
  }

  /**
   * **近处绕陡壁**（2026-11-30）。全局场按 16 m 量化目标，近处用它会把人往格心上推；
   * 而人与目标之间隔着一道沟壁时直奔又会顶在墙上。这里以**目标格**为中心开一个
   * ±LOCAL_RADIUS_CELLS 的小窗做一次带陡壁方向的 BFS，按距离下坡一步；
   * 小窗按目标格缓存（一个班顺同一条路走，目标格是同一批）。离目标只差一格且直线不撞墙时直奔目标点。
   * @returns {boolean} 人在窗内且走得到时 true（out 是归一化方向）；否则调用方照旧直奔
   */
  LocalSteer(x, z, tx, tz, out) {
    const gx = this._Cx(x), gz = this._Cz(z);
    const cx = this._Cx(tx), cz = this._Cz(tz);
    const R = LOCAL_RADIUS_CELLS, S = 2 * R + 1;
    if (Math.abs(gx - cx) >= R || Math.abs(gz - cz) >= R) return false;
    if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false;
    if (cx < 0 || cz < 0 || cx >= this.width || cz >= this.height) return false;
    const key = cz * 100003 + cx;
    let field = this.localFields.get(key);
    if (field) { this.localFields.delete(key); this.localFields.set(key, field); }
    else {
      field = this._LocalField(cx, cz);
      this.localFields.set(key, field);
      if (this.localFields.size > LOCAL_CACHE) this.localFields.delete(this.localFields.keys().next().value);
    }
    const ox = cx - R, oz = cz - R;
    const here = gz * this.width + gx;
    const hereValue = field[(gz - oz) * S + (gx - ox)];
    if (hereValue >= 0 && hereValue <= 1 && !this.CliffOnLine(x, z, tx, tz)) {
      const dx = tx - x, dz = tz - z, len = Math.hypot(dx, dz);
      if (len < 1e-4) return false;
      out.x = dx / len; out.z = dz / len;
      return true;
    }
    let best = -1, bestValue = hereValue >= 0 ? hereValue : Infinity;
    for (let k = 0; k < 8; k += 1) {
      const nx = gx + NEIGHBOUR_X[k], nz = gz + NEIGHBOUR_Z[k];
      const lx = nx - ox, lz = nz - oz;
      if (lx < 0 || lz < 0 || lx >= S || lz >= S || nx < 0 || nz < 0 || nx >= this.width || nz >= this.height) continue;
      const value = field[lz * S + lx];
      if (value < 0 || this.blocked[nz * this.width + nx] || !this._Climbable(here, k, nz * this.width + nx)) continue;
      if (value < bestValue) { bestValue = value; best = k; }
    }
    if (best < 0) return false;
    // 不为够一个近处的点绕一大圈（那多半是点画在了沟沿外头）：直线距离之外多走的路超过 max(8 m, 直线) 就不导，照旧直奔
    const straight = Math.hypot(tx - x, tz - z);
    if (Number.isFinite(hereValue) && hereValue >= 0 && hereValue * this.cell > straight * 2 + 8) return false;
    const dx = this._CellCenterX(gx + NEIGHBOUR_X[best]) - x, dz = this._CellCenterZ(gz + NEIGHBOUR_Z[best]) - z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return false;
    out.x = dx / len; out.z = dz / len;
    return true;
  }

  _LocalField(cx, cz) {
    const R = LOCAL_RADIUS_CELLS, S = 2 * R + 1, ox = cx - R, oz = cz - R;
    const dist = new Int16Array(S * S).fill(-1);
    const queue = new Int32Array(S * S);
    const { width, height, blocked } = this;
    let head = 0, tail = 0;
    // 目标格和它一圈邻格一起当终点：编排点常常落在沟壁半腰（站不住的格），人走到壁脚就算到了，
    // 只拿目标格一格当起点的话，沟底那几格得翻到沟沿上绕一大圈才「够得着」它。
    for (let dz = -1; dz <= 1; dz += 1) for (let dx = -1; dx <= 1; dx += 1) {
      const gx = cx + dx, gz = cz + dz;
      if (gx < 0 || gz < 0 || gx >= width || gz >= height || (blocked[gz * width + gx] && (dx || dz))) continue;
      const li = (R + dz) * S + (R + dx);
      dist[li] = dx || dz ? 1 : 0;
      queue[tail++] = li;
    }
    while (head < tail) {
      const cur = queue[head++];
      const lx = cur % S, lz = (cur - lx) / S;
      const gx = lx + ox, gz = lz + oz;
      for (let k = 0; k < 8; k += 1) {
        const nlx = lx + NEIGHBOUR_X[k], nlz = lz + NEIGHBOUR_Z[k];
        const nx = gx + NEIGHBOUR_X[k], nz = gz + NEIGHBOUR_Z[k];
        if (nlx < 0 || nlz < 0 || nlx >= S || nlz >= S || nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
        const li = nlz * S + nlx, ni = nz * width + nx;
        if (dist[li] >= 0 || blocked[ni]) continue;
        if (NEIGHBOUR_X[k] && NEIGHBOUR_Z[k] && (blocked[gz * width + nx] || blocked[nz * width + gx])) continue;
        // 人是从 ni 走到 cur：查 ni 往反方向那一步
        if (!this._Climbable(ni, OPPOSITE[k], cur)) continue;
        dist[li] = dist[cur] + 1;
        queue[tail++] = li;
      }
    }
    return dist;
  }

  /**
   * 场景破坏后的导航瓦片重建。
   *
   * 真 3A 会只重烘受影响的 navmesh tile；本作是 1—2 m 位图，整张最重也只有几十万
   * 字节，重刷一次比维护局部连通分量更便宜、更可靠。破坏层会把同一次爆炸的所有
   * 盒子先批完再只调一次这里，不会一块砖跑一遍 BFS。
   */
  Refresh(battlefield, { spread = false } = {}) {
    if (!battlefield) return false;
    this.rasterJob = null;
    // spread：栅格化与连通分量都摊到后面几帧（BeginFrame 按 componentBudgetMs 推）。栅格写进另一张
    // 位图，写完才换上；换上之前 Walkable / 距离场 / InMain 读的都是上一版 —— 只差塌掉那几格，
    // 几帧之内没人走得到那儿。场景换态（01 洞口塌方）用它：一次做完是栅格 2.7 ms + 分量 16–19 ms，
    // 正好压在近爆那一帧上（2026-09-27 实测）。
    if (spread && this.component?.length === this.blocked.length) {
      let next = this.blockedSpare;
      this.blockedSpare = null;
      if (!next || next.length !== this.blocked.length || next === this.blocked) next = new Uint8Array(this.blocked.length);
      next.fill(0);
      this.rasterJob = { battlefield, colliders: battlefield.colliders.slice(), index: 0, blocked: next };
      return true;
    }
    this.blocked.fill(0);
    this._Rasterize(battlefield, battlefield.colliders, 0, this.blocked, Infinity);
    this._CommitRaster(false);
    return true;
  }

  /**
   * 局部脏矩形增量刷新（对应 UE5 Dynamic NavMesh Dirty Area）。
   * 单栋房或单面墙被炸开时，只重刷 [minX..maxX, minZ..maxZ] 这几百个格点（实测 <0.3 ms），
   * 不再全图重刷几十万格；连通分量按 spread 分帧更新。
   */
  RefreshRect(battlefield, minX, maxX, minZ, maxZ, { spread = true } = {}) {
    if (!battlefield) return null;
    const t0 = performance.now();
    // 若上一次有全图跨帧栅格任务未跑完，先让它让位，避免旧缓冲覆盖本次局部刷新
    this.rasterJob = null;
    const gx0 = Math.max(0, this._Cx(minX));
    const gx1 = Math.min(this.width - 1, this._Cx(maxX));
    const gz0 = Math.max(0, this._Cz(minZ));
    const gz1 = Math.min(this.height - 1, this._Cz(maxZ));
    if (gx1 < gx0 || gz1 < gz0) return null;

    const blocked = this.blocked;
    const width = this.width;
    let prevBlocked = 0;
    for (let gz = gz0; gz <= gz1; gz += 1) {
      const row = gz * width;
      for (let gx = gx0; gx <= gx1; gx += 1) {
        if (blocked[row + gx]) prevBlocked += 1;
        blocked[row + gx] = 0;
      }
    }

    const margin = this.margin;
    const extra = this.climb ? margin + CENTRE_RASTER_EXTRA_M : margin;
    const wx0 = this.minX + gx0 * this.cell - extra;
    const wx1 = this.minX + (gx1 + 1) * this.cell + extra;
    const wz0 = this.minZ + gz0 * this.cell - extra;
    const wz1 = this.minZ + (gz1 + 1) * this.cell + extra;
    const all = battlefield.colliders || [];
    const local = [];
    for (let i = 0; i < all.length; i += 1) {
      const b = all[i];
      if (!b || b.tag === "airWall" || !b.min || !b.max) continue;
      if (b.max[0] < wx0 || b.min[0] > wx1 || b.max[2] < wz0 || b.min[2] > wz1) continue;
      local.push(b);
    }

    this._Rasterize(battlefield, local, 0, blocked, Infinity, { gx0, gx1, gz0, gz1 });

    let nextBlocked = 0;
    for (let gz = gz0; gz <= gz1; gz += 1) {
      const row = gz * width;
      for (let gx = gx0; gx <= gx1; gx += 1) {
        if (blocked[row + gx]) nextBlocked += 1;
      }
    }
    this.openCells = Math.max(0, (this.openCells || 0) + (prevBlocked - nextBlocked));
    this.fieldCache.clear();
    this.localFields?.clear();
    this.pending = null;
    this.pumpSpentMs = 0;
    if (spread && this.component?.length === blocked.length) this._BeginComponents();
    else this._BuildComponents();
    this.revisions += 1;

    const info = {
      cells: (gx1 - gx0 + 1) * (gz1 - gz0 + 1),
      colliders: local.length,
      ms: +(performance.now() - t0).toFixed(3),
      gx0, gx1, gz0, gz1,
      minX, maxX, minZ, maxZ,
    };
    this.lastRectRefresh = info;
    return info;
  }

  /**
   * 栅格化。不逐格去查碰撞盒（那要几万次空间散列），而是反过来把每个盒子刷进格子里。
   * 「挡不挡路」的判据照抄 AiDirector.Blocked：盒顶比地面高出 stepOver 以上才算墙，
   * 矮的东西（沙袋边、门槛、瓦砾）能跨过去，不许把街面刷成死路。
   * 从 start 起刷，超过 budgetMs 就停（每 32 个盒子看一次表）。
   * @returns {number} 下一个要刷的下标（= colliders.length 表示刷完）
   */
  _Rasterize(battlefield, colliders, start, blocked, budgetMs, clip = null) {
    const margin = this.margin;
    const stepOver = this.stepOver;
    const t0 = budgetMs === Infinity ? 0 : performance.now();
    const Ground = battlefield.BaseGroundHeight || battlefield.GroundHeight;
    const minGx = clip ? clip.gx0 : 0;
    const maxGx = clip ? clip.gx1 : this.width - 1;
    const minGz = clip ? clip.gz0 : 0;
    const maxGz = clip ? clip.gz1 : this.height - 1;
    let i = start;
    for (; i < colliders.length; i += 1) {
      if (budgetMs !== Infinity && ((i - start) & 31) === 31 && performance.now() - t0 > budgetMs) return i;
      const box = colliders[i];
      // 空气墙只挡玩家（Script_Physics IG_AIR_WALL），AI 照常走过去，导航不把它当墙
      if (!box || box.tag === "airWall") continue;
      const cx = (box.min[0] + box.max[0]) * 0.5;
      const cz = (box.min[2] + box.max[2]) * 0.5;
      const ground = Ground.call(battlefield, cx, cz);
      if (box.max[1] - ground < stepOver) continue;          // 矮，跨得过去
      if (box.min[1] > ground + 1.6) continue;               // 悬在头顶（屋檐、二层）
      let x0 = this._Cx(box.min[0] - margin);
      let x1 = this._Cx(box.max[0] + margin);
      let z0 = this._Cz(box.min[2] - margin);
      let z1 = this._Cz(box.max[2] + margin);
      if (this.climb) {
        // 有陡壁的关卡按格心刷（格心离盒子不到半个人宽才算墙）：沟底只有两三格宽，
        // 按「盒子蹭到格子就整格封死」刷，沟里一只沙袋就把整条沟截断，人只能翻沟沿绕 —— 而沟沿现在翻不上去。
        const m = margin + CENTRE_RASTER_EXTRA_M;
        x0 = Math.ceil((box.min[0] - m - this.minX) / this.cell - 0.5);
        x1 = Math.floor((box.max[0] + m - this.minX) / this.cell - 0.5);
        z0 = Math.ceil((box.min[2] - m - this.minZ) / this.cell - 0.5);
        z1 = Math.floor((box.max[2] + m - this.minZ) / this.cell - 0.5);
      }
      // 按格心刷时斜放的盒子按真实朝向判（轴对齐包围盒会把斜放的沙袋撑满整条沟底）
      const obb = this.climb && box.c && box.h && box.ry ? box : null;
      const oc = obb ? Math.cos(obb.ry) : 1, os = obb ? Math.sin(obb.ry) : 0;
      const om = margin + CENTRE_RASTER_EXTRA_M;
      const gzStart = Math.max(minGz, z0), gzEnd = Math.min(maxGz, z1);
      const gxStart = Math.max(minGx, x0), gxEnd = Math.min(maxGx, x1);
      for (let gz = gzStart; gz <= gzEnd; gz += 1) {
        const row = gz * this.width;
        for (let gx = gxStart; gx <= gxEnd; gx += 1) {
          if (obb) {
            const dx = this._CellCenterX(gx) - obb.c[0], dz = this._CellCenterZ(gz) - obb.c[2];
            if (Math.abs(dx * oc - dz * os) > obb.h[0] + om || Math.abs(dx * os + dz * oc) > obb.h[2] + om) continue;
          }
          blocked[row + gx] = 1;
        }
      }
    }
    return i;
  }

  /** 新位图生效：作废距离场、重算（或开始摊）连通分量。 */
  _CommitRaster(spread) {
    this.openCells = 0;
    for (let i = 0; i < this.blocked.length; i += 1) if (!this.blocked[i]) this.openCells += 1;
    this.fieldCache.clear();
    this.localFields?.clear();
    // 半路上的那张场基于旧的 blocked 位图，作废；dist 池照留（网格尺寸没变）。
    this.pending = null;
    this.pumpSpentMs = 0;
    if (spread && this.component?.length === this.blocked.length) this._BeginComponents();
    else this._BuildComponents();
    this.revisions += 1;
  }

  /** 推进跨帧栅格化；刷完就换上新位图并开始摊连通分量。 @returns {boolean} 刷完了没有 */
  _PumpRaster(budgetMs) {
    const job = this.rasterJob;
    if (!job) return true;
    job.index = this._Rasterize(job.battlefield, job.colliders, job.index, job.blocked, budgetMs);
    if (job.index < job.colliders.length) return false;
    this.rasterJob = null;
    this.blockedSpare = this.blocked;
    this.blocked = job.blocked;
    this._CommitRaster(true);
    return true;
  }

  /**
   * 连通分量。**这一步比想象中重要得多。**
   *
   * 实跑取证：八个占领点里有三个（清真寺、火车站、新关帝庙）的圆心落在**封闭建筑**
   * 里面 —— 从那儿泛洪出来只能淹到 30—70 个格子，占全城可走面积的 0.1%。
   * 清真寺还是全场最重要的那个点（一八六团指挥所，中日拉锯了七天七夜）。
   * 直接拿圆心做 BFS 起点的后果是：全城的距离场恒为 -1，每个兵都拿不到导航信息，
   * 于是退回"直奔目标"，也就是直奔一堵院墙 —— 停摆原样复现。
   *
   * 所以目标点必须**吸附到主连通分量上**：打不进去的院子就打到它门口为止。
   * 这在玩法上也是对的 —— 围着清真寺打，本来就是这场仗的样子。
   */
  _BuildComponents() {
    this._BeginComponents();
    this._PumpComponents(Infinity);
  }

  /** 开一趟连通分量（写进另一张数组，算完才换上）。见 _PumpComponents。 */
  _BeginComponents() {
    const n = this.blocked.length;
    let component = this.componentSpare;
    this.componentSpare = null;
    if (!component || component.length !== n || component === this.component) component = new Int32Array(n);
    component.fill(-1);
    if (!this.componentQueue || this.componentQueue.length !== n) this.componentQueue = new Int32Array(n);
    this.componentJob = { component, start: 0, next: 0, bestId: -1, bestSize: 0, id: -1, head: 0, tail: 0, size: 0 };
  }

  /**
   * 推进连通分量，超过 budgetMs 就停（每 4096 次扩展看一次表），算完才把结果换上。
   * 扫描顺序与分量编号和一次算完完全相同。队列自用一条（componentQueue）：
   * 距离场的跨帧 BFS 占着 this.queue。热循环里不解构邻居表（冷调用下快约三成）。
   * @returns {boolean} 算完了没有
   */
  _PumpComponents(budgetMs) {
    const job = this.componentJob;
    if (!job) return true;
    const t0 = performance.now();
    const { component } = job, blocked = this.blocked, queue = this.componentQueue, climb = this.climb;
    const width = this.width, height = this.height, n = blocked.length;
    let { start, next, bestId, bestSize, id, head, tail, size } = job;
    let steps = 0;
    for (;;) {
      if (head >= tail) {
        if (id >= 0 && size > bestSize) { bestSize = size; bestId = id; }
        id = -1;
        while (start < n && (blocked[start] || component[start] >= 0)) start += 1;
        if (start >= n) break;
        id = next++; head = 0; tail = 0; size = 0;
        component[start] = id;
        queue[tail++] = start;
      }
      const cur = queue[head++];
      size += 1;
      const cx = cur % width, cz = (cur - cx) / width;
      for (let k = 0; k < 8; k += 1) {
        const ox = NEIGHBOUR_X[k], oz = NEIGHBOUR_Z[k];
        const nx = cx + ox, nz = cz + oz;
        if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
        const ni = nz * width + nx;
        if (blocked[ni] || component[ni] >= 0) continue;
        if (ox && oz && (blocked[cz * width + nx] || blocked[nz * width + cx])) continue;
        // 陡壁：两个方向都上不去才算断开（往下能跳下去就算连着）
        if (climb && (climb[cur] & (1 << k)) && (climb[ni] & (1 << OPPOSITE[k]))) continue;
        component[ni] = id;
        queue[tail++] = ni;
      }
      if ((++steps & 4095) === 0 && performance.now() - t0 > budgetMs) {
        Object.assign(job, { start, next, bestId, bestSize, id, head, tail, size });
        return false;
      }
    }
    this.componentSpare = this.component || null;
    this.component = component;
    this.mainComponent = bestId;
    this.mainSize = bestSize;
    this.componentCount = next;
    this.componentJob = null;
    return true;
  }

  /** 每帧开头调一次：重置毫秒预算，并把跨帧摊的那张场推进一步。AiDirector.Update 负责调。 */
  BeginFrame() {
    this.pumpSpentMs = 0;
    if (this.rasterJob) this._PumpRaster(this.componentBudgetMs);
    else if (this.componentJob) this._PumpComponents(this.componentBudgetMs);
    if (this.pending) this._Pump(false);
  }

  _Cx(x) { return Math.floor((x - this.minX) / this.cell); }
  _Cz(z) { return Math.floor((z - this.minZ) / this.cell); }
  _CellCenterX(gx) { return this.minX + (gx + 0.5) * this.cell; }
  _CellCenterZ(gz) { return this.minZ + (gz + 0.5) * this.cell; }

  /** 这个坐标站得住吗（在图内且不是墙）。 */
  Walkable(x, z) {
    const gx = this._Cx(x), gz = this._Cz(z);
    if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false;
    return !this.blocked[gz * this.width + gx];
  }

  /**
   * 这个坐标在**主连通分量**里吗 —— 也就是"从城里其它地方走得到吗"。
   *
   * 撒兵必须过这一关。实跑取证：八个占领点里清真寺、火车站、新关帝庙三个的圆心
   * 落在封闭建筑里，而 FindOpenSpot 认为院子中央"站得下"（一米内确实没有碰撞盒），
   * 于是守这三个点的兵被撒进一个谁也走不进去的口袋：日军走到院墙外十九米处
   * 就再也近不了一步，双方隔着墙站到天亮。这一条不加，导航网格只解决了一半。
   */
  InMain(x, z) {
    const gx = this._Cx(x), gz = this._Cz(z);
    if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false;
    return this.component[gz * this.width + gx] === this.mainComponent;
  }

  /** 把一个坐标吸到最近的、走得到的地方。 */
  SnapToMain(x, z, out) {
    const i = this._NearestMain(this._Cx(x), this._Cz(z));
    if (i < 0) { out.x = x; out.z = z; return false; }
    const gx = i % this.width, gz = (i - gx) / this.width;
    out.x = this._CellCenterX(gx);
    out.z = this._CellCenterZ(gz);
    return true;
  }

  /**
   * 离 (gx,gz) 最近的、**在主连通分量里**的格子。
   * 占领点圆心常常就落在房子上（甚至落在一座打不进去的院子里），
   * 那时候就把目标吸附到最近的能走到的地方 —— 打到它门口为止。
   */
  _NearestMain(gx, gz, maxRing = 90, preferY = NaN) {
    const here = (gx >= 0 && gz >= 0 && gx < this.width && gz < this.height)
      ? gz * this.width + gx : -1;
    const sameLevel = Number.isFinite(preferY) && this.cellY;
    if (here >= 0 && this.component[here] === this.mainComponent
      && (!sameLevel || Math.abs(this.cellY[here] - preferY) <= this.stepOver)) return here;
    if (sameLevel) {
      const levelRing = Math.min(6, maxRing);
      for (let r = 1; r <= levelRing; r += 1) {
        for (let dz = -r; dz <= r; dz += 1) {
          const az = Math.abs(dz) === r;
          for (let dx = -r; dx <= r; dx += 1) {
            if (!az && Math.abs(dx) !== r) continue;
            const x = gx + dx, z = gz + dz;
            if (x < 0 || z < 0 || x >= this.width || z >= this.height) continue;
            const i = z * this.width + x;
            if (this.component[i] === this.mainComponent && Math.abs(this.cellY[i] - preferY) <= this.stepOver) return i;
          }
        }
      }
    }
    if (here >= 0 && this.component[here] === this.mainComponent) return here;
    for (let r = 1; r <= maxRing; r += 1) {
      for (let dz = -r; dz <= r; dz += 1) {
        const az = Math.abs(dz) === r;
        for (let dx = -r; dx <= r; dx += 1) {
          if (!az && Math.abs(dx) !== r) continue;   // 只走这一圈的边
          const x = gx + dx, z = gz + dz;
          if (x < 0 || z < 0 || x >= this.width || z >= this.height) continue;
          const i = z * this.width + x;
          if (this.component[i] === this.mainComponent) return i;
        }
      }
    }
    return -1;
  }

  /**
   * 到某个目标的距离场（八邻域 BFS，格数即距离）。
   * 目标先量化到 8 m —— 一个班里每个人的 laneOffset 都不一样，不量化的话
   * 七十个人会要七十张场，缓存直接失效。
   *
   * 没算完（跨帧摊着）或这一帧预算用光时返回 null，调用方退回直奔目标。
   * 这道闸的必要性是实测出来的：不设闸时缓存一抖就变成"每帧重算 BFS"，
   * 命中/未命中 54556/20487（27%），单帧 60.6 ms，通关冒烟慢到跑不完。
   *
   * @param {boolean} force 测试取证用：无视预算同步算完再返回（连通率量的是
   *   "走不走得到"，不是"这一帧摊到哪了"）。引擎路径一律不传。
   */
  FieldFor(tx, tz, force = false) {
    const q = Math.max(1, Math.round(this.quantiseM / this.cell));
    const tcx = Math.max(0, Math.min(this.width - 1, this._Cx(tx)));
    const tcz = Math.max(0, Math.min(this.height - 1, this._Cz(tz)));
    let gx = Math.round(this._Cx(tx) / q) * q;
    let gz = Math.round(this._Cz(tz) / q) * q;
    let preferY = NaN;
    if (this.climb && this.cellY) {
      const targetY = this.cellY[tcz * this.width + tcx];
      preferY = targetY;
      const qOk = gx >= 0 && gz >= 0 && gx < this.width && gz < this.height;
      const qIdx = qOk ? gz * this.width + gx : -1;
      const jumped = qIdx < 0 || this.blocked[qIdx]
        || Math.abs(this.cellY[qIdx] - targetY) > this.stepOver
        || this.CliffOnLine(this._CellCenterX(tcx), this._CellCenterZ(tcz), this._CellCenterX(gx), this._CellCenterZ(gz));
      if (jumped) {
        // 壕沟/陡壁场景下 16 m 粗量化容易把沟底目标吸到沟外高地，导致沟内流场反指出口；
        // 跨了高差或陡壁时改用 2 m 细量化，且仍落在目标所在高程层。
        const qFine = Math.max(1, Math.round(2 / this.cell));
        const fgx = Math.max(0, Math.min(this.width - 1, Math.round(tcx / qFine) * qFine));
        const fgz = Math.max(0, Math.min(this.height - 1, Math.round(tcz / qFine) * qFine));
        const fIdx = fgz * this.width + fgx;
        const fineOk = !this.blocked[fIdx]
          && Math.abs(this.cellY[fIdx] - targetY) <= this.stepOver
          && !this.CliffOnLine(this._CellCenterX(tcx), this._CellCenterZ(tcz), this._CellCenterX(fgx), this._CellCenterZ(fgz));
        gx = fineOk ? fgx : tcx;
        gz = fineOk ? fgz : tcz;
      }
    }
    const key = gz * 100003 + gx;
    const hit = this.fieldCache.get(key);
    if (hit) {
      this.fieldHits += 1;
      this.fieldCache.delete(key);                      // LRU：重新插到队尾
      this.fieldCache.set(key, hit);
      return hit;
    }
    this.fieldMisses += 1;
    if (this.pending) {
      // 正是在摊的这张：继续等（force 就当场干完）。别的键：队列被占着，
      // 这一帧退回直奔目标，下帧再来。
      if (this.pending.key === key) return force ? this._Pump(true) : null;
      if (!force) { this.fieldStarved += 1; return null; }
      this._Pump(true);
    }
    if (!force && this.pumpSpentMs >= this.pumpBudgetMs) { this.fieldStarved += 1; return null; }
    const start = this._NearestMain(gx, gz, 90, preferY);
    if (start < 0) return null;
    // Int16 够用：最长的一条路也就七百来格，而 Int32 会让每张场的内存翻一倍。
    // 先摸回收池：一张 460 KB，miss 一次就 new 一张的分配速率是 GC 顿卡的原料。
    const dist = this.distPool.pop() || new Int16Array(this.width * this.height);
    dist.fill(-1);
    dist[start] = 0;
    this.queue[0] = start;
    let tail = 1;
    // 陡壁场景里编排目标可能压在沟壁半腰：同时把同一高程层及以下紧邻的可走格设为 dist=1，
    // 避免只从半腰那一格起泛导致沟底格够不着它（同时绝不往上漫到沟沿高地）。
    if (this.climb && this.cellY && Number.isFinite(preferY)) {
      const sx = start % this.width, sz = (start - sx) / this.width;
      const ceilY = Math.max(preferY, this.cellY[start]) + this.stepOver;
      for (let k = 0; k < 8; k += 1) {
        const nx = sx + NEIGHBOUR_X[k], nz = sz + NEIGHBOUR_Z[k];
        if (nx < 0 || nz < 0 || nx >= this.width || nz >= this.height) continue;
        const ni = nz * this.width + nx;
        if (this.blocked[ni] || dist[ni] >= 0 || this.cellY[ni] > ceilY) continue;
        dist[ni] = 1;
        this.queue[tail++] = ni;
      }
    }
    this.pending = { key, dist, head: 0, tail };
    return this._Pump(force);
  }

  /**
   * 把正在摊的那张场往前推。非 force 路径花的是本帧的毫秒预算（每 1024 次扩展
   * 看一次表，超时就停）；unbounded（force）一口气干完。
   * 算完进 LRU 缓存并返回 field，没算完返回 null。
   */
  _Pump(unbounded) {
    const pending = this.pending;
    if (!pending) return null;
    if (!unbounded && this.pumpSpentMs >= this.pumpBudgetMs) return null;
    const dist = pending.dist;
    const queue = this.queue;
    const width = this.width, height = this.height;
    const blocked = this.blocked, climb = this.climb;
    let head = pending.head, tail = pending.tail;
    const started = performance.now();
    const deadline = unbounded ? Infinity
      : started + (this.pumpBudgetMs - this.pumpSpentMs);
    let sinceCheck = 0;
    while (head < tail) {
      if ((sinceCheck += 1) >= 1024) {
        sinceCheck = 0;
        if (performance.now() >= deadline) break;
      }
      const cur = queue[head++];
      const cx = cur % width, cz = (cur - cx) / width;
      const nd = dist[cur] + 1;
      for (let k = 0; k < 8; k += 1) {
        const ox = NEIGHBOUR_X[k], oz = NEIGHBOUR_Z[k];
        const nx = cx + ox, nz = cz + oz;
        if (nx < 0 || nz < 0 || nx >= width || nz >= height) continue;
        const ni = nz * width + nx;
        if (blocked[ni] || dist[ni] >= 0) continue;
        // 斜着走不许穿墙角
        if (ox && oz && (blocked[cz * width + nx] || blocked[nz * width + cx])) continue;
        // 距离场是从目标往外泛的：人是从 ni 走到 cur，查 ni 往反方向那一步上不上得去（斜角爬坡时防切沟壁）
        if (climb) {
          const ok = OPPOSITE[k], cm = climb[ni];
          if ((cm & (1 << ok)) || (DIAG_KX[ok] >= 0 && this.cellY && this.cellY[cur] > this.cellY[ni] + this.stepOver
            && ((cm & (1 << DIAG_KX[ok])) || (cm & (1 << DIAG_KZ[ok]))))) continue;
        }
        dist[ni] = nd;
        queue[tail++] = ni;
      }
    }
    pending.head = head;
    pending.tail = tail;
    if (!unbounded) this.pumpSpentMs += performance.now() - started;
    if (head < tail) return null;                       // 这一帧的份摊完了，下帧继续
    this.pending = null;
    const field = { dist, key: pending.key };
    this.fieldCache.set(field.key, field);
    if (this.fieldCache.size > this.fieldLimit) {
      const oldestKey = this.fieldCache.keys().next().value;
      const oldest = this.fieldCache.get(oldestKey);
      this.fieldCache.delete(oldestKey);
      if (oldest && oldest.dist.length === dist.length) this.distPool.push(oldest.dist);
    }
    return field;
  }

  /**
   * 下坡一步。把 out 填成一个归一化的水平方向。
   * @returns {boolean} 有没有可用的导航信息；false 时调用方自己直奔目标。
   */
  Steer(x, z, tx, tz, out) {
    const field = this.FieldFor(tx, tz);
    if (!field) return false;
    const gx = this._Cx(x), gz = this._Cz(z);
    if (gx < 0 || gz < 0 || gx >= this.width || gz >= this.height) return false;
    const here = gz * this.width + gx;
    const dist = field.dist;
    // 自己站在墙里（刚被撒进来、或者贴着墙面）：先往任何一个有距离值的邻格挪
    let best = -1, bestValue = dist[here] >= 0 ? dist[here] : Infinity;
    for (let k = 0; k < 8; k += 1) {
      const nx = gx + NEIGHBOUR_X[k], nz = gz + NEIGHBOUR_Z[k];
      if (nx < 0 || nz < 0 || nx >= this.width || nz >= this.height) continue;
      const ni = nz * this.width + nx;
      if (this.blocked[ni] || !this._Climbable(here, k, ni)) continue;
      const value = dist[ni];
      if (value < 0) continue;
      if (value < bestValue) { bestValue = value; best = ni; }
    }
    if (best < 0) return false;
    const bx = best % this.width, bz = (best - bx) / this.width;
    let dx = this._CellCenterX(bx) - x;
    let dz = this._CellCenterZ(bz) - z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return false;
    out.x = dx / len;
    out.z = dz / len;
    return true;
  }

  Stats() {
    return {
      cell: this.cell, width: this.width, height: this.height,
      cells: this.blocked.length, open: this.openCells, cliffEdges: this.cliffEdges,
      fields: this.fieldCache.size,
      components: this.componentCount, mainSize: this.mainSize,
      hits: this.fieldHits, misses: this.fieldMisses, starved: this.fieldStarved,
      pending: this.pending ? 1 : 0,
      revisions: this.revisions,
    };
  }
}
