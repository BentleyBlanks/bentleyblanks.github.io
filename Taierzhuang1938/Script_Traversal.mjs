// Data_Traversal.mjs 的配套函数（2026-11-02 从数据模块搬出来：数据模块只放能导出成 JSON 的数据，见 docs/Data_DataSources.md「数据模块只放数据」）。

import { TRAVERSAL } from "./Data_Traversal.mjs";

const Clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/**
 * 这么高的东西，用哪个动词过去。
 * @param {number} riseM 顶面高出脚底多少米
 * @returns {"step"|"vault"|"mantle"|"blocked"}
 */
export function TraversalKind(riseM) {
  if (riseM < TRAVERSAL.vaultMin) return "step";        // 含负数：那不是障碍
  if (riseM <= TRAVERSAL.vaultMax) return "vault";
  if (riseM <= TRAVERSAL.mantleMax) return "mantle";
  return "blocked";
}

/**
 * 一次通行动作的全部参数。不可通过时返回 null —— 调用方据此拒绝。
 * @param {number} riseM 顶面高出脚底多少米
 */
export function TraversalPlan(riseM) {
  const kind = TraversalKind(riseM);
  if (kind === "step" || kind === "blocked") return null;
  const mantle = kind === "mantle";
  const over = Math.max(0, riseM - (mantle ? TRAVERSAL.vaultMax : TRAVERSAL.vaultMin));
  return {
    kind,
    duration: (mantle ? TRAVERSAL.mantleBaseS : TRAVERSAL.vaultBaseS)
      + over * (mantle ? TRAVERSAL.mantlePerMeterS : TRAVERSAL.vaultPerMeterS),
    reach: mantle ? TRAVERSAL.mantleReachM : TRAVERSAL.vaultReachM,
    apexOver: mantle ? TRAVERSAL.mantleApexOverM : TRAVERSAL.vaultApexOverM,
    stamina: mantle ? TRAVERSAL.mantleStamina : TRAVERSAL.vaultStamina,
    dip: mantle ? TRAVERSAL.mantleDipRad : TRAVERSAL.vaultDipRad,
  };
}

/**
 * 位移曲线。给 0—1 的进度，返回三个 0—1 的系数：
 *   h    水平走了几成（from → to）
 *   up   从起点爬到顶点走了几成
 *   down 从顶点落到落点走了几成
 * 位置由调用方合成：`y = from + (apex-from)*up - (apex-to)*down`，
 * 于是 k=0 在起点、k=1 精确落在落点，中间不会有半米的对不齐。
 *
 * 为什么不是一条正弦：正弦的上下是对称的，而且水平与竖直同时匀速推进 ——
 * 读出来就是"人沿着一条抛物线飘过去"，也就是用户说的**没有重力**。
 * 攀爬要的是另一件事：先原地长身子（前 58% 只上升几乎不前进），
 * 重心过了墙头再迈过去，落下的那一段是加速的。
 */
export function TraversalCurve(kind, k01) {
  const k = Clamp01(k01);
  const mantle = kind === "mantle";
  const kUp = mantle ? 0.58 : 0.5;
  const up = Clamp01(k / kUp);
  const down = k <= kUp ? 0 : Clamp01((k - kUp) / (1 - kUp));
  const h = mantle ? Clamp01((k - 0.32) / 0.68) : k;
  return {
    // 攀爬的水平位移走 smoothstep：起步慢（人还贴在墙上），末段慢（落稳）
    h: mantle ? h * h * (3 - 2 * h) : h,
    // 上行 ease-out：蹬地/引体那一下最快，越接近墙头越慢
    up: mantle ? 1 - (1 - up) * (1 - up) : Math.sin(up * Math.PI * 0.5),
    // 下行 ease-in：重心过去之后是**掉**下去的，不是飘下去
    down: down * down,
  };
}

/** 起点→落点这条线（横向留一点容差）到底有没有**穿过**这只盒。2D slab。 */
function SegmentCrossesBox(fromX, fromZ, toX, toZ, box, tol) {
  let t0 = 0, t1 = 1;
  for (const [d, lo, hi] of [
    [toX - fromX, box.min[0] - tol - fromX, box.max[0] + tol - fromX],
    [toZ - fromZ, box.min[2] - tol - fromZ, box.max[2] + tol - fromZ],
  ]) {
    if (Math.abs(d) < 1e-9) { if (lo > 0 || hi < 0) return false; continue; }
    const a = Math.min(lo / d, hi / d), b = Math.max(lo / d, hi / d);
    if (a > t0) t0 = a;
    if (b < t1) t1 = b;
    if (t0 > t1) return false;
  }
  return true;
}

/**
 * **翻过去以后站得住吗。** 玩家（`Script_Player.TryVault`）与 AI（`Script_Ai.TryVault`）
 * 读同一份 —— 两边各写各的落点判据，就会出现"玩家过得去、AI 过不去"那类单方面作弊。
 *
 * 四问，一问也不能少（前三条都是军列车厢那一批"起跳会飞起来"逼出来的）：
 *
 *   1. **脚底踩的是什么。** 只有**盖住落点**、而且**顶面容得下一个人**（两个方向都
 *      不窄于 2×半径）的顶面才算地面。旧判据是"半径蹭到就算"，于是车厢挡板那条
 *      0.2 m 厚的板沿成了脚下的地面 —— 人被放到板顶上，比车厢地板高 1.4 m。
 *   2. **落点这一格里还有没有支棱着的东西。** 半个身位内比落脚面还高出一级台阶的，
 *      落下去只会骑在它身上（车厢头尾按空格时，落点正好落在隔壁车厢的挡板边上）。
 *      刚翻过去的那件除外 —— 人正是从它上面过来的，厚墙的盒子伸进落点那一格是应当的。
 *   3. **人到底越过去了没有。** 要翻的那件东西必须真的被"起点→落点"这条线穿过。
 *      前方探测按半径 r 的光晕收东西，于是**贴着墙走**时旁边那堵墙也会被当成
 *      "前面有个能爬的东西"：按空格，人沿着墙腾空一米四再落回原地 —— 那不是翻越，
 *      是被墙抬了一下。车厢里贴着挡板按空格就是这样飞起来的。
 *
 * @param {Iterable<{min:number[],max:number[]}>} boxes 落点附近的碰撞盒
 * @param {{x:number,z:number}} from 起跳点
 * @param {{x:number,z:number}} to 落点
 * @param {number} groundY 落点的解析地面高度（碰撞盒之外的兜底）
 * @param {number} ceilingY 高到这儿以上就不是落脚面，是"墙那边还是墙"
 * @param {number} radius 人的半径
 * @param {Set|null} climbed 正在翻越的那几只盒
 * @returns {number|null} 落脚高度；站不住时 null
 */
export function TraversalLanding(boxes, from, to, groundY, ceilingY, radius, climbed = null) {
  const x = to.x, z = to.z;
  // 4. 落点的地面本身比墙头还高出一级台阶：那是翻到了一面土坡上（沟壁边上的踏垛、沙袋），
  //    不是翻过去 —— 2026-11-30 沟里贴壁的沙袋一翻，人就被放到了 1.6 m 外的沟沿上。
  if (groundY > ceilingY + TRAVERSAL.stepMax) return null;
  let y = groundY;
  const wide = radius * 2;
  for (const box of boxes) {
    if (x < box.min[0] || x > box.max[0] || z < box.min[2] || z > box.max[2]) continue;
    if (box.max[1] > ceilingY) return null;
    if (box.max[1] <= y) continue;
    if (box.max[0] - box.min[0] < wide || box.max[2] - box.min[2] < wide) continue;
    y = box.max[1];
  }
  for (const box of boxes) {
    if (climbed && climbed.has(box)) continue;
    if (x + radius < box.min[0] || x - radius > box.max[0]) continue;
    if (z + radius < box.min[2] || z - radius > box.max[2]) continue;
    if (box.max[1] > y + TRAVERSAL.stepMax) return null;
  }
  if (climbed) {
    let crossed = false;
    for (const box of climbed) {
      if (SegmentCrossesBox(from.x, from.z, x, z, box, TRAVERSAL.crossToleranceM)) { crossed = true; break; }
    }
    if (!crossed) return null;
  }
  return y;
}

const TERRAIN_TAN = Math.tan(TRAVERSAL.terrainClimbMaxDeg * Math.PI / 180);

/**
 * **前面那段地形陡坡有多高**（2026-11-30，玩家、AI、导航与编排校验共用）。
 *
 * 从 (x,z) 沿单位方向 (nx,nz) 每 terrainProbeStepM 采一次地面。在 reachM 以内，
 * 第一段**比 terrainClimbMaxDeg 陡、而且高出脚底**的上坡算作墙脚；顺着它一直量到
 * 出现一段站得下人的缓坡（≥ terrainLedgeM）为止（最多再往前 terrainCliffRunM），墙顶比墙脚
 *（脚底更高时取脚底）高多少就是 rise。高度图三角插值会在沟壁半腰拉出几厘米宽的缓台，
 * 那不算墙顶 —— 按「连续陡」量的话一面 1.8 m 的壁会被切成两截 0.9 m，翻两次就上了沟沿（实测）。
 * 量的是"连续陡的那一段"：缓坡再长也不算；脚底 feetY 可以高于地面（跳在半空、站在射击台上），
 * 墙在脚底以下的那截不算。
 *
 * @param {(x:number,z:number)=>number} groundAt 解析地面（或「站得住的地面」）。可以挂一个
 *   `groundAt.tread(x,z)`：那一点踩的是实体（台阶、踏垛、梯子横档）—— 实体的踏面再窄也算缓台，
 *   一级一级的台阶不会被当成一面墙（缓台宽度只管地形）。
 * @returns {{start:number, rise:number, top:number}|null} 墙脚离起点多远、陡坡净高、墙顶高度；前面没有陡坡是 null
 */
export function TerrainRiseAhead(groundAt, x, z, feetY, nx, nz, reachM, stopAboveM = Infinity) {
  const step = TRAVERSAL.terrainProbeStepM;
  const climb = TERRAIN_TAN * step;
  let prev = groundAt(x, z), start = -1, base = feetY, top = -Infinity, flat = 0;
  const limit = reachM + TRAVERSAL.terrainCliffRunM, ledge = TRAVERSAL.terrainLedgeM - 1e-6, Tread = groundAt.tread;
  for (let d = step; d <= limit + 1e-6; d += step) {
    const sx = x + nx * d, sz = z + nz * d;
    const h = groundAt(sx, sz);
    const steep = h - prev > climb;
    if (start < 0) {
      if (d > reachM + step * 0.5) return null;
      if (steep && h > feetY + 0.02) { start = d - step; base = Math.max(feetY, prev); top = h; }
    } else if (steep) { top = Math.max(top, h); flat = 0; }
    else if ((flat += step) >= ledge || (Tread && Tread(sx, sz))) return { start, rise: top - base, top };
    if (start >= 0 && top - base > stopAboveM) return { start, rise: top - base, top };
    prev = h;
  }
  return start >= 0 ? { start, rise: top - base, top } : null;
}

/**
 * **前面这段地形是不是一堵走不上去的土墙**：TerrainRiseAhead 的陡坡净高过了 maxRiseM（默认 stepMax）。
 * @returns {number} 挡住时返回墙脚离起点多远（米），没挡住返回 -1
 */
export function TerrainCliffAhead(groundAt, x, z, feetY, nx, nz, reachM, maxRiseM = TRAVERSAL.stepMax) {
  const run = TerrainRiseAhead(groundAt, x, z, feetY, nx, nz, reachM, maxRiseM);
  return run && run.rise > maxRiseM ? run.start : -1;
}

/**
 * 从 a 走到 b（直线）会不会撞上土墙：TerrainCliffAhead 沿 a→b、墙脚要落在这一段里。
 * 导航网格的格间连边与编排路线校验用它；脚底取 a 处地面（人是走着过去的）。
 */
export function TerrainCliffBetween(groundAt, ax, az, bx, bz, feetY = groundAt(ax, az), maxRiseM = TRAVERSAL.stepMax) {
  const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
  if (len < 1e-6) return false;
  return TerrainCliffAhead(groundAt, ax, az, feetY, dx / len, dz / len, len, maxRiseM) >= 0;
}

/**
 * 这一点的地形是不是一面陡坡（站不住人）：中心差分的坡度过了 terrainClimbMaxDeg。
 * 翻越落点用它把关 —— 沟里贴壁的踏垛一翻，落点算出来常常在沟壁半腰，人就被放到了墙面上，
 * 接着顺墙面挪上沟沿（2026-11-30 实测）。
 */
export function TerrainSteepAt(groundAt, x, z, e = 0.25, tanLimit = TERRAIN_TAN) {
  const gx = groundAt(x + e, z) - groundAt(x - e, z), gz = groundAt(x, z + e) - groundAt(x, z - e);
  return Math.hypot(gx, gz) / (2 * e) > tanLimit;
}

/**
 * **地形上的翻越**（2026-11-30）：前面紧挨着一道腰高以下（vaultMin…vaultMax）的土坎（浅路沟的沟沿、
 * 田埂、矮土垄），就按翻越那一档跨上去；再高的土墙（壕沟壁）没有地形攀爬 —— 出沟走出沟点。
 * 落点要落在坎顶上（不能翻过去还是一道墙）。玩家（Script_Player.ProbeVault）与 AI（Script_Ai.TryVault）共用。
 * @returns {{plan:object, top:number, landX:number, landY:number, landZ:number}|null}
 */
export function TerrainVaultPlan(groundAt, x, z, feetY, nx, nz) {
  const run = TerrainRiseAhead(groundAt, x, z, feetY, nx, nz, TRAVERSAL.terrainVaultReachM, TRAVERSAL.vaultMax + 0.01);
  if (!run || run.rise < TRAVERSAL.vaultMin || run.rise > TRAVERSAL.vaultMax) return null;
  const plan = TraversalPlan(run.top - feetY);
  if (!plan || plan.kind !== "vault") return null;
  const reach = Math.max(plan.reach, run.start + 0.6);
  const landX = x + nx * reach, landZ = z + nz * reach, landY = groundAt(landX, landZ);
  if (landY < run.top - 0.35 || landY > run.top + TRAVERSAL.stepMax) return null;
  return { plan, top: run.top, landX, landY, landZ };
}

/**
 * 水平线段 (x0,z0)→(toX,toZ) 是否穿过只挡玩家的空气墙（tag === "airWall"，支持旋转 OBB）。
 * 玩家翻越与 AI 掩体/翻越探测共用，免得任何一方借着掩体箱子翻过沟沿空气墙。
 */
export function CrossesAirWall(world, x0, z0, toX, toZ) {
  if (!world) return false;
  const mx = (x0 + toX) * 0.5, mz = (z0 + toZ) * 0.5;
  const reach = Math.hypot(toX - x0, toZ - z0) * 0.5 + 1;
  const list = world.NearbyColliders ? world.NearbyColliders(mx, mz, reach) : world.colliders;
  if (!list) return false;
  for (const box of list) {
    if (!box || box.tag !== "airWall" || !box.c || !box.h) continue;
    const c = Math.cos(box.ry || 0), s = Math.sin(box.ry || 0);
    const L = (x, z) => { const dx = x - box.c[0], dz = z - box.c[2]; return [dx * c - dz * s, dx * s + dz * c]; };
    const [ax, az] = L(x0, z0), [bx, bz] = L(toX, toZ);
    const hx = box.h[0] + 0.05, hz = box.h[2] + 0.05;
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dz = bz - az;
    let hit = true;
    for (const [p, q] of [[-dx, ax + hx], [dx, hx - ax], [-dz, az + hz], [dz, hz - az]]) {
      if (Math.abs(p) < 1e-9) { if (q < 0) { hit = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { hit = false; break; } if (r > t0) t0 = r; }
      else { if (r < t0) { hit = false; break; } if (r < t1) t1 = r; }
    }
    if (hit && t0 <= t1) return true;
  }
  return false;
}
