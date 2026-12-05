// 八九式重掷弹筒双模式验证测试场纯数据（?mortar=1）。
// 纯 JSON 可序列化，零 three 依赖、零函数。
//
// 坐标系沿用全仓：X 向东，Z 向南，Y 向上（单位米）。
// 场地中心设在独立区 (4600, 4600)，南侧为我方折线壕沟与三处可轮换矮墙阵位（z ≈ 4688），
// 中段为 55–160 m 地标带（枯柳、塌房山墙、土埂、残院缺口），北侧为 2.6 m 深横向地隙与背坡（z ≈ 4540–4598）。

export const TYPE89_MORTAR_RANGE_ID = "Type89MortarRange";

export const TYPE89_MORTAR_ORIGIN = Object.freeze({ x: 4600, z: 4688 });
export const TYPE89_MORTAR_SPAWN = Object.freeze({ x: 4600, z: 4691, ry: 0 });

export const TYPE89_MORTAR_MODES = Object.freeze(["playerStrike", "enemyStrike", "linked"]);
export const TYPE89_ENEMY_PRESETS = Object.freeze(["intro", "combined"]);
export const TYPE89_GAUGE_MODES = Object.freeze(["coarseMeters", "markOnly"]);

/** 玩家南侧三处可轮换架设掩体位（连射暴露白烟时换墙垛躲反压）。 */
export const TYPE89_FIRING_BAYS = Object.freeze([
  Object.freeze({ id: "west", labelKey: "mortar.bay.west", x: 4584, z: 4689.2, wallZ: 4687.4, yawRad: 0 }),
  Object.freeze({ id: "center", labelKey: "mortar.bay.center", x: 4600, z: 4689.2, wallZ: 4687.4, yawRad: 0 }),
  Object.freeze({ id: "east", labelKey: "mortar.bay.east", x: 4616, z: 4689.2, wallZ: 4687.4, yawRad: 0 }),
]);

/** 高处川军观察手站位（趴在西侧破屋高台上替玩家报方位与落点修正）。 */
export const TYPE89_SPOTTER_POST = Object.freeze({ x: 4573.5, y: 3.1, z: 4685.5, yawRad: -0.35 });

/** 缴获掷弹筒与帆布弹袋初始摆放位（中位墙后木箱旁，单击 F 拾取/架设）。 */
export const TYPE89_PICKUP_ANCHOR = Object.freeze({ x: 4602.2, z: 4689.4 });

/** 供玩家无小地图肉眼估距与观察手口语报位的地标（距南侧中位阵地 65–155 m）。 */
export const TYPE89_LANDMARKS = Object.freeze([
  Object.freeze({ id: "willow", nameKey: "mortar.landmark.willow", x: 4580, z: 4602, distFromCenterM: 89 }),
  Object.freeze({ id: "gable", nameKey: "mortar.landmark.gable", x: 4606, z: 4576, distFromCenterM: 113 }),
  Object.freeze({ id: "bermGap", nameKey: "mortar.landmark.bermGap", x: 4626, z: 4594, distFromCenterM: 99 }),
  Object.freeze({ id: "gully", nameKey: "mortar.landmark.gully", x: 4600, z: 4558, distFromCenterM: 131 }),
  Object.freeze({ id: "ridge", nameKey: "mortar.landmark.ridge", x: 4594, z: 4534, distFromCenterM: 155 }),
]);

/** 玩家缴获掷弹筒物理操作与弹药参数。 */
export const TYPE89_PLAYER_SPEC = Object.freeze({
  defaultShells: 6,
  elevationDeg: 45,
  rangeMinM: 50,
  rangeMaxM: 190,
  rangeDefaultM: 95,
  knobStepM: 5,
  knobFineStepM: 2,
  knobNotchesM: Object.freeze([55, 75, 95, 115, 135, 160, 185]),
  fireCooldownS: 2.2,
  peekRiseM: 0.56,
  peekSpeed: 8.5,
  yawSpreadDeg: 1.1,
  rangeSpreadM: 2.2,
  smokeExposeShots: 2,
  bayInteractRadiusM: 4.4,
  pickupRadiusM: 4.4,
  shellRadiusM: 5.5,
  shellDamage: 120,
});

/** 跳眼法（拇指 1:10 测距）光学几何与交互参数 + 弹着烟/压制反馈参数。 */
export const TYPE89_THUMB_JUMP_SPEC = Object.freeze({
  pupilSpanM: 0.063,
  armReachM: 0.63,
  ratio: 10,
  jumpAngleRad: 0.09966865249116204,
  focusFovDeg: 54,
  spanMinM: 5,
  spanMaxM: 19,
  spanDefaultM: 10,
  spanStepM: 0.5,
  spanFineStepM: 0.2,
  eyeSwitchSpeed: 18,
  smokePlumeDurationS: 16,
  maxSmokePlumes: 6,
  trailIntervalS: 0.065,
  soundSpeedMps: 340,
  flushRadiusM: 18,
  suppressRadiusM: 20,
});

/** 模式二（我打敌）三拍目标布局：第 1 拍固定火力点 → 第 2 拍地隙跃进小队 → 第 3 拍背坡反压组。 */
export const TYPE89_PLAYER_BEATS = Object.freeze({
  beat1LmgNest: Object.freeze({
    id: "beat1",
    landmarkId: "willow",
    x: 4582,
    z: 4598,
    crew: Object.freeze([
      Object.freeze({ dx: 0, dz: 0, weapon: "Type11", role: "lmg" }),
      Object.freeze({ dx: -2.2, dz: -1.1, weapon: "Type38", role: "guard" }),
      Object.freeze({ dx: 2.1, dz: -0.9, weapon: "Type38", role: "guard" }),
    ]),
  }),
  beat2GullySquad: Object.freeze({
    id: "beat2",
    landmarkId: "gully",
    waypoints: Object.freeze([
      Object.freeze({ id: "gullyWest", landmarkId: "gully", x: 4592, z: 4560 }),
      Object.freeze({ id: "gableWall", landmarkId: "gable", x: 4606, z: 4574 }),
      Object.freeze({ id: "bermGap", landmarkId: "bermGap", x: 4624, z: 4592 }),
      Object.freeze({ id: "forwardDitch", landmarkId: "bermGap", x: 4614, z: 4618 }),
    ]),
    offsets: Object.freeze([
      Object.freeze([-3.2, -0.8]),
      Object.freeze([-1.4, 0.9]),
      Object.freeze([0.4, -0.6]),
      Object.freeze([2.0, 0.8]),
      Object.freeze([3.5, -0.5]),
    ]),
  }),
  beat3CounterTeam: Object.freeze({
    id: "beat3",
    landmarkId: "ridge",
    x: 4595,
    z: 4538,
    crew: Object.freeze([
      Object.freeze({ dx: 0, dz: 0, weapon: "Type89Launcher", role: "grenadier" }),
      Object.freeze({ dx: -2.6, dz: 1.4, weapon: "Type38", role: "guard" }),
      Object.freeze({ dx: 2.8, dz: 1.8, weapon: "Type11", role: "lmg" }),
    ]),
  }),
});

/** 模式一（敌打我）两种编组预设（对应 Step 2 / Step 3 的 03g 与 04c/08c）。 */
export const TYPE89_ENEMY_SCENARIOS = Object.freeze({
  intro: Object.freeze({
    id: "intro",
    labelKey: "mortar.preset.intro",
    squadId: "MortarIntro",
    members: Object.freeze([
      Object.freeze({ role: "grenadier", weapon: "Type89Launcher", x: 4598, z: 4610, mortarAmmo: 8 }),
      Object.freeze({ role: "guard", weapon: "Type38", x: 4602, z: 4613 }),
    ]),
  }),
  combined: Object.freeze({
    id: "combined",
    labelKey: "mortar.preset.combined",
    squadId: "MortarCombined",
    members: Object.freeze([
      Object.freeze({ role: "lmg", weapon: "Type11", x: 4611, z: 4628 }),
      Object.freeze({ role: "grenadier", weapon: "Type89Launcher", x: 4594, z: 4602, mortarAmmo: 10 }),
      Object.freeze({ role: "guard", weapon: "Type38", x: 4590, z: 4606 }),
      Object.freeze({ role: "guard", weapon: "Type38", x: 4598, z: 4607 }),
    ]),
  }),
});

/** 关卡阶段表（纯 JSON，无外部函数依赖）。 */
export const TYPE89_MORTAR_RANGE_PHASE = Object.freeze({
  id: TYPE89_MORTAR_RANGE_ID,
  sandbox: true,
  sandboxKey: "mortar",
  glyph: "筒",
  date: "掷弹筒验证",
  label: "八九式掷弹筒攻防测试场",
  place: "敌军协同曲射 · 缴获盲射校距 · 队友校射",
  story: TYPE89_MORTAR_RANGE_ID,
  sky: "testSceneDay",
  ambience: "overcast",
  music: null,
  minutes: 600,
  cameraFar: 420,
  groundImpactDust: true,
  ambientAircraft: false,
  nraPool: 9999,
  poolGain: 0,
  ijaPool: 0,
  ijaPressure: 0,
  ijaSpawn: Object.freeze([]),
  ijaSupport: Object.freeze([]),
  ijaForce: Object.freeze({ lmgEvery: 13, hmgTeams: 0, engineers: false, armor: 0, motorTransport: "rearOnly" }),
  bounds: Object.freeze({ minX: 4520, maxX: 4680, minZ: 4505, maxZ: 4725 }),
  spawn: TYPE89_MORTAR_SPAWN,
  zones: Object.freeze([
    Object.freeze({ id: "MortarFiringLine", name: "我方墙垛阵位", x: 4600, z: 4689, radius: 14 }),
    Object.freeze({ id: "MortarGully", name: "北侧地隙盲区", x: 4600, z: 4560, radius: 18 }),
  ]),
  objectives: Object.freeze([
    "模式一：体验日军轻机枪+掷弹筒三发校射与反制；模式二：缴获 6 发炮弹盲射校距打击地隙小队",
  ]),
  brief: Object.freeze([]),
  mechanic: "F 拾取/架设/收起 · 滚轮/WS 拧旋钮估距 · 右键探头 · 左键发射 · Alt 放开鼠标点面板",
  loadoutOverride: Object.freeze({
    primary: "HanYang",
    secondary: null,
    melee: "Dadao",
    throwables: Object.freeze({ Grenade: 8 }),
    spareClips: 8,
  }),
});
