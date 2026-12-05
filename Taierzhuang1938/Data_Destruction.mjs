// ===========================================================================
// Data_Destruction.mjs —— 村庄可破坏系统纯数据目录（纯 JSON，零 three / 零函数）
//
// 迁移 UE5 对齐说明：
//   · DESTRUCTION_MATERIALS  ↔ UE5 UChaosPhysicalMaterial / DataTable（材质抗性与碎裂参数）
//   · DESTRUCTION_FIELDS     ↔ UE5 FS_MasterField（ExternalStrain + RadialImpulse + Radius）
//   · DESTRUCTION_POLICIES   ↔ UE5 GameplayTags（Destruction.Policy.* 剧情与防软锁策略）
//   · DESTRUCTION_TUNING     ↔ UE5 Project / Chaos Destruction Subsystem 全局参数表
//
// 视觉色板出处：docs/Data_HistoryMaterial.md §6（鲁南青砖、亮砖芯断口、夯土、小青瓦、素木、焦炭）。
// 爆炸物装药与威力分级对齐：Data_Explosives.mjs / Data_Weapons.mjs。
// ===========================================================================

export const DESTRUCTION_SCHEMA = "tengxian-destruction/1";

/**
 * 建筑材质物理与碎裂规格（UE5 UDataTable 1:1 映射）。
 *   damageThreshold   单簇断裂所需应变（Strain）
 *   bulletCanBreak    轻武器（步枪/机枪）能否直接打碎该材质
 *   bulletStrainScale 轻武器命中时的应变倍率
 *   densityKgM3       动态碎块密度（用于 Rapier / Chaos 刚体质量计算）
 *   bayWidthM         长墙自动切分模块化开间的目标宽度（米）
 *   clusterCols/Rows  每开间预碎簇的行列网格数（产生锯齿砖石破口）
 *   stubRatio         保留残基时的底脚高度比例
 */
export const DESTRUCTION_MATERIALS = Object.freeze({
  brick: Object.freeze({
    id: "brick",
    label: "青砖砌体",
    uePhysicalMaterial: "PM_Chaos_LunanBrick",
    surface: "brick",
    damageThreshold: 72,
    bulletCanBreak: false,
    bulletStrainScale: 0.08,
    densityKgM3: 1850,
    bayWidthM: 2.4,
    clusterCols: 3,
    clusterRows: 3,
    stubRatio: 0.34,
    intactColor: "#7e8388",
    freshCoreColor: "#9aa0a3",
    scorchColor: "#353330",
    breakSfx: "impactBrick",
    collapseSfx: "shellImpact",
  }),
  rammedEarth: Object.freeze({
    id: "rammedEarth",
    label: "夯土泥墙",
    uePhysicalMaterial: "PM_Chaos_RammedEarth",
    surface: "dirt",
    damageThreshold: 50,
    bulletCanBreak: false,
    bulletStrainScale: 0.14,
    densityKgM3: 1650,
    bayWidthM: 2.4,
    clusterCols: 3,
    clusterRows: 3,
    stubRatio: 0.36,
    intactColor: "#a8926e",
    freshCoreColor: "#c4b08e",
    scorchColor: "#3f382f",
    breakSfx: "impactDirt",
    collapseSfx: "shellImpact",
  }),
  plaster: Object.freeze({
    id: "plaster",
    label: "灰皮土砖墙",
    uePhysicalMaterial: "PM_Chaos_PlasterMasonry",
    surface: "brick",
    damageThreshold: 58,
    bulletCanBreak: false,
    bulletStrainScale: 0.11,
    densityKgM3: 1750,
    bayWidthM: 2.4,
    clusterCols: 3,
    clusterRows: 3,
    stubRatio: 0.35,
    intactColor: "#969084",
    freshCoreColor: "#b5aca0",
    scorchColor: "#393632",
    breakSfx: "impactBrick",
    collapseSfx: "shellImpact",
  }),
  roofTile: Object.freeze({
    id: "roofTile",
    label: "硬山小青瓦顶",
    uePhysicalMaterial: "PM_Chaos_RoofTileTimber",
    surface: "brick",
    damageThreshold: 42,
    bulletCanBreak: false,
    bulletStrainScale: 0.10,
    densityKgM3: 1250,
    bayWidthM: 3.0,
    clusterCols: 2,
    clusterRows: 2,
    stubRatio: 0,
    intactColor: "#656a70",
    freshCoreColor: "#7f7260",
    scorchColor: "#2c2926",
    breakSfx: "impactBrick",
    collapseSfx: "shellImpact",
  }),
  timber: Object.freeze({
    id: "timber",
    label: "门窗木构",
    uePhysicalMaterial: "PM_Chaos_LunanTimber",
    surface: "wood",
    damageThreshold: 20,
    bulletCanBreak: true,
    bulletStrainScale: 1.0,
    densityKgM3: 620,
    bayWidthM: 2.0,
    clusterCols: 2,
    clusterRows: 2,
    stubRatio: 0,
    intactColor: "#5a4630",
    freshCoreColor: "#8b6d49",
    scorchColor: "#26211c",
    breakSfx: "impactWood",
    collapseSfx: "impactWood",
  }),
  woodProp: Object.freeze({
    id: "woodProp",
    label: "木箱草垛杂物",
    uePhysicalMaterial: "PM_Chaos_WoodProp",
    surface: "wood",
    damageThreshold: 14,
    bulletCanBreak: true,
    bulletStrainScale: 1.15,
    densityKgM3: 480,
    bayWidthM: 1.8,
    clusterCols: 2,
    clusterRows: 1,
    stubRatio: 0,
    intactColor: "#7b6446",
    freshCoreColor: "#a2845d",
    scorchColor: "#2a2520",
    breakSfx: "impactWood",
    collapseSfx: "impactWood",
  }),
  sandbag: Object.freeze({
    id: "sandbag",
    label: "沙袋工事",
    uePhysicalMaterial: "PM_Chaos_Sandbag",
    surface: "sandbag",
    damageThreshold: 36,
    bulletCanBreak: true,
    bulletStrainScale: 0.35,
    densityKgM3: 1500,
    bayWidthM: 2.0,
    clusterCols: 2,
    clusterRows: 2,
    stubRatio: 0.42,
    intactColor: "#9c8d70",
    freshCoreColor: "#b4a382",
    scorchColor: "#3c372f",
    breakSfx: "impactDirt",
    collapseSfx: "impactDirt",
  }),
  metal: Object.freeze({
    id: "metal",
    label: "铁件路障",
    uePhysicalMaterial: "PM_Chaos_Metal",
    surface: "metal",
    damageThreshold: 145,
    bulletCanBreak: false,
    bulletStrainScale: 0.02,
    densityKgM3: 3200,
    bayWidthM: 2.5,
    clusterCols: 2,
    clusterRows: 1,
    stubRatio: 0,
    intactColor: "#5c6064",
    freshCoreColor: "#8a9096",
    scorchColor: "#2b2d30",
    breakSfx: "impactMetal",
    collapseSfx: "impactMetal",
  }),
});

/** 场景语义材质（Data_SceneAssets.SCENE_MATERIALS.semantic）→ 标准破坏材质键。 */
export const SEMANTIC_TO_DESTRUCTION_MATERIAL = Object.freeze({
  structure: "brick",
  coping: "brick",
  plaster: "plaster",
  earthDark: "rammedEarth",
  roof: "roofTile",
  timber: "timber",
  canvas: "sandbag",
  cover: "sandbag",
  metal: "metal",
  step: "brick",
  foliage: "woodProp",
});

/**
 * 武器与爆炸物力场目录（1:1 映射 UE5 Chaos FS_MasterField 参数）。
 *   tier             "bullet" | "lightBlast" | "heavyBlast" | "demolition"
 *   radiusM          力场作用半径（米）
 *   strain           中心峰值破坏应变
 *   impulseMps       赋予断裂碎块的径向初速度（米/秒）
 *   falloffPow       距离衰减幂次
 *   canCollapseRoof  能否直接大面积掀顶
 *   canBreakStub     能否炸毁锚定底脚残基（仅重炮/航弹允许）
 */
export const DESTRUCTION_FIELDS = Object.freeze({
  BulletRifle: Object.freeze({
    id: "BulletRifle", ueFieldProfile: "FS_Bullet_Rifle", tier: "bullet",
    radiusM: 0.42, strain: 16, impulseMps: 3.4, falloffPow: 1.0, canCollapseRoof: false, canBreakStub: false,
  }),
  BulletMg: Object.freeze({
    id: "BulletMg", ueFieldProfile: "FS_Bullet_LMG", tier: "bullet",
    radiusM: 0.48, strain: 20, impulseMps: 4.2, falloffPow: 1.0, canCollapseRoof: false, canBreakStub: false,
  }),
  BulletHmg: Object.freeze({
    id: "BulletHmg", ueFieldProfile: "FS_Bullet_HMG", tier: "bullet",
    radiusM: 0.62, strain: 30, impulseMps: 5.8, falloffPow: 1.0, canCollapseRoof: false, canBreakStub: false,
  }),
  Grenade: Object.freeze({
    id: "Grenade", ueFieldProfile: "FS_Blast_StickGrenade", tier: "lightBlast",
    radiusM: 3.9, strain: 92, impulseMps: 7.5, falloffPow: 1.65, canCollapseRoof: false, canBreakStub: false,
  }),
  GrenadeBundle: Object.freeze({
    id: "GrenadeBundle", ueFieldProfile: "FS_Blast_BundledGrenade", tier: "heavyBlast",
    radiusM: 5.8, strain: 175, impulseMps: 11.2, falloffPow: 1.5, canCollapseRoof: true, canBreakStub: false,
  }),
  Shell37: Object.freeze({
    id: "Shell37", ueFieldProfile: "FS_Blast_Shell37", tier: "lightBlast",
    radiusM: 3.6, strain: 105, impulseMps: 8.5, falloffPow: 1.5, canCollapseRoof: false, canBreakStub: false,
  }),
  Shell50: Object.freeze({
    id: "Shell50", ueFieldProfile: "FS_Blast_KneeMortar50", tier: "lightBlast",
    radiusM: 4.5, strain: 118, impulseMps: 9.0, falloffPow: 1.55, canCollapseRoof: true, canBreakStub: false,
  }),
  Shell57: Object.freeze({
    id: "Shell57", ueFieldProfile: "FS_Blast_Tank57", tier: "heavyBlast",
    radiusM: 5.5, strain: 185, impulseMps: 12.0, falloffPow: 1.45, canCollapseRoof: true, canBreakStub: false,
  }),
  Shell82: Object.freeze({
    id: "Shell82", ueFieldProfile: "FS_Blast_Mortar82", tier: "heavyBlast",
    radiusM: 6.6, strain: 215, impulseMps: 13.0, falloffPow: 1.4, canCollapseRoof: true, canBreakStub: false,
  }),
  Shell75: Object.freeze({
    id: "Shell75", ueFieldProfile: "FS_Blast_FieldGun75", tier: "heavyBlast",
    radiusM: 7.4, strain: 260, impulseMps: 14.2, falloffPow: 1.35, canCollapseRoof: true, canBreakStub: false,
  }),
  Shell105: Object.freeze({
    id: "Shell105", ueFieldProfile: "FS_Blast_Howitzer105", tier: "demolition",
    radiusM: 9.2, strain: 360, impulseMps: 16.5, falloffPow: 1.3, canCollapseRoof: true, canBreakStub: true,
  }),
  Shell150: Object.freeze({
    id: "Shell150", ueFieldProfile: "FS_Blast_Howitzer150", tier: "demolition",
    radiusM: 11.5, strain: 520, impulseMps: 19.0, falloffPow: 1.25, canCollapseRoof: true, canBreakStub: true,
  }),
  Bomb50kg: Object.freeze({
    id: "Bomb50kg", ueFieldProfile: "FS_Blast_AerialBomb50", tier: "demolition",
    radiusM: 12.2, strain: 560, impulseMps: 20.0, falloffPow: 1.25, canCollapseRoof: true, canBreakStub: true,
  }),
  Bomb250kg: Object.freeze({
    id: "Bomb250kg", ueFieldProfile: "FS_Blast_AerialBomb250", tier: "demolition",
    radiusM: 16.5, strain: 850, impulseMps: 24.0, falloffPow: 1.2, canCollapseRoof: true, canBreakStub: true,
  }),
});

/**
 * 剧情与防软锁保护策略标签（1:1 映射 UE5 GameplayTags）。
 */
export const DESTRUCTION_POLICIES = Object.freeze({
  full: Object.freeze({
    id: "full",
    ueTag: "Destruction.Policy.Full",
    allowDamage: true,
    keepStub: false,
    allowCollapse: true,
    label: "完全可破坏",
  }),
  stubOnly: Object.freeze({
    id: "stubOnly",
    ueTag: "Destruction.Policy.StubOnly",
    allowDamage: true,
    keepStub: true,
    allowCollapse: true,
    label: "保留半人高残垣",
  }),
  lockUntilSignal: Object.freeze({
    id: "lockUntilSignal",
    ueTag: "Destruction.Policy.LockUntil",
    allowDamage: false,
    keepStub: true,
    allowCollapse: false,
    label: "剧情阶段锁（到达信号后解锁）",
  }),
  indestructible: Object.freeze({
    id: "indestructible",
    ueTag: "Destruction.Policy.Indestructible",
    allowDamage: false,
    keepStub: true,
    allowCollapse: false,
    label: "任务核心不可毁",
  }),
});

/** 全局调参（全纯数值，不含任何函数或引擎引用）。 */
export const DESTRUCTION_TUNING = Object.freeze({
  /** 建筑承重完整度跌破此阈值时触发连锁塌顶（52%）。 */
  collapseSupportThreshold: 0.52,
  /** 承重失稳后的抖动+落灰预警时长（秒），给屋内玩家反应/扑出机会。 */
  collapseWarningS: 0.58,
  /** 屋顶坍塌时对屋内未撤离单位造成的压砸伤害。 */
  collapseCrushDamage: 165,
  /** 保留残垣时的高度钳制（米，贴合蹲姿掩体与翻越阶梯 Data_Traversal）。 */
  stubMinHeightM: 0.65,
  stubMaxHeightM: 1.02,
  /** 塌房/墙脚生成的静态瓦砾坡高度（严格低于 TRAVERSAL.stepMax = 0.55 m，人可自然跨过不卡脚）。 */
  rubbleMoundHeightM: 0.34,
  /** 长墙与大屋顶自动切分模块开间的尺寸上限（米）。 */
  wallBayMaxLengthM: 2.75,
  roofPanelMaxSpanM: 3.4,
  /** 局部导航脏框与掩体刷新外扩余量（米）。 */
  navDirtyPadM: 2.6,
  /** 分画质同屏活跃 Rapier 动态碎片刚体硬上限（超出按最旧回收并冻结）。 */
  maxActiveDebrisByQuality: Object.freeze({ low: 14, medium: 22, high: 36, ultra: 48 }),
  /** 分画质静态冻结瓦砾实例硬上限（环形覆写，零额外 draw call）。 */
  maxFrozenRubbleByQuality: Object.freeze({ low: 180, medium: 320, high: 520, ultra: 760 }),
  /** 碎块线速度/角速度低于此阈值持续 settleHoldS 秒即销毁刚体并烘入静态废墟批。 */
  debrisSettleSpeedMps: 0.25,
  debrisSettleAngRadS: 0.65,
  debrisSettleHoldS: 1.35,
  debrisMaxLifeS: 5.5,
  /** 单次爆炸最多生成的动态物理刚体块数（其余小碎块交 VFX 粒子池，保 60 FPS）。 */
  maxDynamicChunksPerBlast: 14,
  /** 单栋塌房最多生成的动态物理刚体块数。 */
  maxDynamicChunksPerCollapse: 18,
  /** 空间网格分桶边长（米）。 */
  spatialCellM: 8.0,
  /** 忽略非建筑静态底座的碰撞 tag。 */
  skipColliderTags: Object.freeze(["airWall", "water", "danger", "testPad", "testFixture"]),
  /** 默认全局是否保护底层锚定残基（战地体验：不把村庄炸成光板平地）。 */
  defaultKeepStubs: true,
});
