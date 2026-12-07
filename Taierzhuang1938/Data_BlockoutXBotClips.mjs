// 白盒编辑器（预演 + 试玩）里人物换成 Mixamo X Bot 时的动作对照表（2026-11-01）。纯数据，无 three。
//
// 预演键里写的片段（clip）按 XBOT_PREVIZ_CLIPS 找 X Bot 的动作；没写片段时人物是原生状态（站 / 走 / 跑 / 蹲 / 趴 / 倒地…），
// 按 XBOT_NATIVE 选。三种写法：
//   { file }               直接播 Animation/Mixamo 里那条 Mixamo / 自制动作（file 是库里的文件名）
//   { file, mirror: true } 那条动作左右镜像（右手比划 → 左手），由 _import/Script_XBotDeriveClips.mjs 烘到 Derived/
//   { retarget: true }     Mixamo 里没有对应的：把预演片段库里士兵骨架的原动作换算到 X Bot（同一个脚本烘到 Derived/）
//
// 什么时候算「Mixamo 有对应」（用户 11-01：能在 Mixamo 找到的全用 Mixamo，没有的转过去）：
//   动作本身对得上、手里拿的对得上（端枪 / 空手）、姿势高低对得上。下面几类就算 Mixamo 有长得像的也走换算，
//   因为换了会穿帮：两个人一直接触的（架伤员、拖人、背人、按住人），手里一直攥着东西的（被角、担架杆、捆），
//   坐地 / 躺地的（Mixamo 的坐大多是坐椅子，高度不对），片段自己带位移的（rootMotion：扑倒、翻沟、跳进沟、被掀飞），
//   以及草稿里只算勉强对得上的。来源与逐条理由见 docs/Data_EditorBlockout.md §18。
//
// 换算出来的动作人还是那个人：隐藏的原身体照旧播原片段，X Bot 的骨头照它换算，所以躺担架 / 拖被子 / 两人配合的
// 测量都还对；X Bot 胳膊比士兵长约 14%，手里的东西（被角、担架杆）会差几厘米。

const M = (name, extra = {}) => Object.freeze({ file: `Animation_Mixamo_${name}.glb`, ...extra });
const C = (name, extra = {}) => Object.freeze({ file: `Animation_Claude_${name}.glb`, ...extra });
const O = (name, duration, extra = {}) => Object.freeze({ file: `Animation_Opening_${name}.glb`, duration, standalone: true, ...extra });
const MIRROR = (name) => M(name, { mirror: true });
const RETARGET = Object.freeze({ retarget: true });

export const XBOT_PREVIZ_CLIPS = Object.freeze({
  // —— 第一关开场与日军审问专用独立骨骼动画（BlenderMCP 烘焙，后续可直接用视频转骨骼同名 GLB 替换）——
  OpeningYaowaCountShells: O("YaowaCountShells", 16.6),
  OpeningHeNapGrumble: O("HeNapGrumble", 16.6),
  OpeningDongguaNudgePack: O("DongguaNudgePack", 5.8),
  OpeningLiuTossClips: O("LiuTossClips", 8.8),
  OpeningRunnerBreachReport: O("RunnerBreachReport", 4.6),
  OpeningLuoCommandRetreat: O("LuoCommandRetreat", 4.0),
  OpeningYaowaVolunteer: O("YaowaVolunteer", 1.4),
  OpeningLuoShoveBeckon: O("LuoShoveBeckon", 2.9),
  OpeningDongguaWhisper: O("DongguaWhisper", 19.0),
  OpeningDongguaDiveBlast: O("DongguaDiveBlast", 3.1),
  OpeningIjaBingSignalClear: O("IjaBingSignalClear", 1.3),
  OpeningWoundedNraBayoneted: O("WoundedNraBayoneted", 3.4),
  OpeningIjaYiKillWounded: O("IjaYiKillWounded", 4.8, { bayonetFixed: true }),
  OpeningOfficerOrderInterrogate: O("OfficerOrderInterrogate", 3.6),
  OpeningInterpreterInterrogateSlap: O("InterpreterInterrogateSlap", 11.2),
  OpeningDongguaSpitDefiant: O("DongguaSpitDefiant", 11.6),
  OpeningOfficerSlapRecruit: O("OfficerSlapRecruit", 5.7),
  OpeningOfficerHandsBehindIdle: O("OfficerHandsBehindIdle", 4.0, { loop: true }),
  OpeningOfficerOrderStab: O("OfficerOrderStab", 3.0),
  OpeningIjaYiJeer: O("IjaYiJeer", 3.4, { bayonetFixed: true }),
  OpeningOfficerBarkBelly: O("OfficerBarkBelly", 2.0),
  OpeningDongguaCaptiveKneelIdle: O("DongguaCaptiveKneelIdle", 4.0, { loop: true }),
  OpeningInterpreterEagerOffer: O("InterpreterEagerOffer", 1.6),
  OpeningRecruitTremble: O("RecruitTremble", 7.8, { bayonetFixed: true }),
  OpeningRecruitDoubleStab: O("RecruitDoubleStab", 7.2, { bayonetFixed: true }),
  OpeningDongguaStabbedCollapse: O("DongguaStabbedCollapse", 6.0),
  OpeningIjaYiFindSlapPlayer: O("IjaYiFindSlapPlayer", 4.0, { bayonetFixed: true }),
  OpeningOfficerWipePoint: O("OfficerWipePoint", 7.07),
  OpeningLuoDadaoSlash: O("LuoDadaoSlash", 3.2),
  OpeningHeLiftBeamTossDadao: O("HeLiftBeamTossDadao", 3.7),
  OpeningOfficerWoundedLunge: O("OfficerWoundedLunge", 2.6),
  OpeningOfficerChoppedDeath: O("OfficerChoppedDeath", 2.6),

  // —— Mixamo / 自制有对应 ——
  PvCrouchRestRifle: M("RifleKneelIdle_V1"),
  PvCrouchTalkRifle: M("RifleKneelIdle_V1"),
  PvStandTalkSlung: M("Talking_V2"),
  PvStandTalkLowRifle: M("Talking_V2"),
  ShotCollapse: M("RifleDeath_V1"),
  PvStandPointL: M("PointingForward_V1"),
  PvCrouchPointL: MIRROR("KneelingPointing_V1"),
  PvStandWaveOnL: MIRROR("Waving_V3"),
  DuckBlast: M("Ducking_V1"),
  VilPanicRun: M("FastRun_V1", { speedMps: 3.4 }),
  VilIjaShoutPoint: M("Charge_V1"),
  VilIjaGateSmash: M("RiflePunch_V1"),
  VilIjaBayonetThrust: M("BayonetStab_V1"),
  BayonetClearWood: M("BayonetStab_V1"),
  PvIjaButtStrikeFace: M("RiflePunch_V1"),
  IjaGrenadeKnockThrow: C("Type91GrenadeThrow"),
  VilIjaHelmetGrenadeLob: C("Type91GrenadeThrow"),
  IjaProneLmgOnCorpse: M("ProneFiringRifle_V1"),
  IjaLmgGunnerShotOnGun: M("ProneDeath_V1"),
  CareMedicBandage: C("BandageKneel"),
  CaptiveKneelMud: M("KneelingIdle_V1"),
  WoundedSupineIdle: M("LayingIdle_V2", { loop: true, duration: 12.47 }),
  DragRunForward: C("DragRunForward", { loop: true, duration: 0.9, speedMps: 2.2 }),

  // —— 换算：Mixamo 没有对应 ——
  VilDuckProne: RETARGET, PvStandBeckonL: RETARGET, VilCowerWhimper: RETARGET, PvKneelDig: RETARGET,
  PvStandHaltL: RETARGET, PvIjaLauncherFire: RETARGET, PvIjaLauncherLoad: RETARGET, YaowaSitLoad: RETARGET,
  PvLegHitKneelClutch: RETARGET, LiuDivideAmmoToss: RETARGET, PvSitGrabHand: RETARGET, PvIjaSignalSplit: RETARGET,
  IjaStompStabTwist: RETARGET, IjaHeaveCorpseLip: RETARGET, IjaCrouchHairHold: RETARGET, PvKneelPullBlanket: RETARGET,
  PvKneelHaulBody: RETARGET, PvLieGrabSleeve: RETARGET, PvCaptiveButtHit: RETARGET, PvIjaBayonetRaiseThreat: RETARGET,
  PvIjaCrouchHairLift: RETARGET, IjaFoundLook: RETARGET, IjaSlapForehand: RETARGET, IjaSlapBackhand: RETARGET,
  IjaSlapRecruit: RETARGET, InterpreterGrabCollar: RETARGET, PvProneBeckonL: RETARGET, VilClingHem: RETARGET,
  VilIjaBayonetLiftFling: RETARGET, VilUnboltDoor: RETARGET, VilBiteWrist: RETARGET, VilHugLegs: RETARGET,
  PvIjaLungeParriedFall: RETARGET,
  // 两个人一直接触 / 手里一直攥着东西
  PvSupportedHop: RETARGET, PvSupportWalkL: RETARGET, PvSupportWalkR: RETARGET, VilNraCarryOnBack: RETARGET,
  VilRideOnBack: RETARGET, PvBlanketDragR: RETARGET, PvBlanketDragL: RETARGET, PvCrouchGripLitter: RETARGET,
  CareMedicPress: RETARGET, CareLieWrithe: RETARGET, CareLieTreated: RETARGET, PullComrade: RETARGET,
  VilIjaDragByArm: RETARGET, VilDraggedByArm: RETARGET, IjaDragCollarFromDirt: RETARGET, CaptiveDraggedFromDirt: RETARGET,
  CaptiveCurledPulledUp: RETARGET, VilReachPinned: RETARGET, VilNraYankBack: RETARGET, PvCrouchRunPullBehind: RETARGET,
  PvCrawlCarryBundle: RETARGET, VilKneelCrawlToPit: RETARGET, VilIjaPinBayonet: RETARGET, LuoHandRifle: RETARGET,
  // 坐地 / 躺地
  WoundedSitRifleIdle: RETARGET, PvSitRestRifle: RETARGET, PvSitStuffPack: RETARGET, PvSitOfferArm: RETARGET,
  VilSitEdge: RETARGET, HeHelmetSleepSitUp: RETARGET,
  // 片段自己带位移
  PvStandToProneDive: RETARGET, PvClimbOutTrench: RETARGET, VilIjaClimbWall: RETARGET, VilHandsUpClimbOut: RETARGET,
  BlastSlamBuried: RETARGET, IjaDropInPoint: RETARGET, IjaDropInKneel: RETARGET, IjaDropInStand: RETARGET,
  IjaWalkStabProne: RETARGET, PvBlastThrownBack: RETARGET, LuoDadaoChopRear: RETARGET, VilIjaShoulderCharge: RETARGET,
  VilCrawlHole: RETARGET, CaptiveStabbedCurl: RETARGET, IjaRecruitChargeThrust: RETARGET, IjaShotStaggerAway: RETARGET,
  IjaGrenadeBitePin: RETARGET, IjaParriedChoppedFall: RETARGET, InterpreterFlee: RETARGET, InterpreterShotStagger: RETARGET,
  PvShoulderShove: RETARGET,
  // 草稿里只算勉强对得上
  VilCrouchHold: RETARGET, MessengerReport: RETARGET, PvCrouchCountFingers: RETARGET, InterpreterCrouchAsk: RETARGET,
  CreepDadao: RETARGET, LiuBoxUpGo: RETARGET, PvStandShakeHead: RETARGET, IjaRecruitSlapped: RETARGET,
  VilStabbedFall: RETARGET, LuoKneelCheck: RETARGET, HeLiftTimber: RETARGET, DadaoAmbush: RETARGET,
  PvBlanketReleaseTurn: RETARGET,
});

/**
 * 原生状态 → X Bot 动作。键是 Script_EditorBlockoutXBot.NativeKey() 拼出来的：姿势（stand / crouch / prone）× 动作
 * （idle / walk / run / crawl）× 手里（rifle = 端着枪，empty = 空手或枪背在背上）× 是否据枪（aim）。
 * speedMps：原地循环动作的标称速度（X Bot 原尺寸），播放速率 = 实际速度 ÷（标称 × 身高缩放），脚不滑。
 */
export const XBOT_NATIVE = Object.freeze({
  standIdleRifle: M("RifleIdle_V2"),
  standIdleRifleAim: M("RifleAimingIdle_V1"),
  standIdleEmpty: M("NeutralIdle_V1"),
  standWalkRifle: M("RifleWalk_V1", { speedMps: 1.06 }),
  standWalkRifleAim: M("Walking_V3", { speedMps: 0.64 }),
  standWalkEmpty: M("Walking_V21", { speedMps: 1.35 }),
  standRunRifle: M("RifleRun_V2", { speedMps: 3.50 }),
  standRunRifleAim: M("RifleRun_V1", { speedMps: 2.29 }),
  standRunEmpty: M("UnarmedRunForward_V1", { speedMps: 3.4 }),
  crouchIdleRifle: M("RifleKneelIdle_V1"),
  crouchIdleRifleAim: M("IdleCrouchingAiming_V1"),
  crouchIdleEmpty: M("KneelingIdle_V1"),
  crouchWalkRifle: M("RifleCrouchWalk_V1", { speedMps: 0.43 }),
  crouchWalkRifleAim: M("CrouchedWalking_V1", { speedMps: 0.36 }),
  crouchWalkEmpty: M("CrouchedWalking_V2", { speedMps: 1.0 }),
  crouchRunRifle: M("CrouchedRun_V1", { speedMps: 2.6 }),
  crouchRunRifleAim: M("CrouchedRun_V1", { speedMps: 2.6 }),
  crouchRunEmpty: M("CrouchedWalking_V2", { speedMps: 1.0 }),
  proneIdleRifle: M("ProneIdle_V1"),
  proneIdleRifleAim: M("ProneIdle_V1"),
  proneIdleEmpty: M("ProneIdle_V1"),
  proneCrawlRifle: M("ProneForward_V1", { speedMps: 0.35 }),
  proneCrawlRifleAim: M("ProneForward_V1", { speedMps: 0.35 }),
  proneCrawlEmpty: M("LowCrawl_V1", { speedMps: 0.5 }),
  carryFront: C("StretcherFrontWalk", { speedMps: 0.97 }),
  carryRear: C("StretcherRearWalk", { speedMps: 1.07 }),
  woundedWalk: M("InjuredWalk_V1", { speedMps: 0.8 }),
  talking: M("Talking_V2"),
  // 投弹：国军木柄弹（按站/蹲/卧区分），日军九一式（拔销磕钢盔）
  grenadeNra: C("StickGrenadeStand"),
  grenadeNraCrouch: C("StickGrenadeCrouch"),
  grenadeNraProne: C("StickGrenadeProne"),
  grenadeIja: C("Type91GrenadeThrow"),
  // 拉栓与桥夹装弹（站/蹲/卧三态，已由 BlenderMCP 烘焙入库，运行时按上半身叠加或静止整身播放）
  boltStand: C("RifleBoltStand"),
  boltCrouch: C("RifleBoltKneel"),
  boltProne: C("RifleBoltProne"),
  reloadStand: C("StripperLoadStand"),
  reloadCrouch: C("StripperLoadKneel"),
  reloadProne: C("StripperLoadProne"),
  // 开枪（试玩里的日军：站/蹲走上半身 Additive 叠加，不打断双腿步态；卧姿静止时复用）
  fireStand: M("FiringRifle_V1"),
  fireCrouch: M("FireRifle_V1"),
  fireProne: M("ProneFiringRifle_V1"),
});

/**
 * 2D 混合空间四向主干步态对照表（2026-11-21）：
 *   · speedMps 全部由 Three.js 骨骼求值器从各 Mixamo GLB 的真实支撑期脚底相对地速（STANCE_MPS）实测标定，杜绝手填误差导致滑冰；
 *   · phaseOffset 为实测左脚摆动最高点（Sync Marker），换向过渡不打架；
 *   · 搭配 UE5 Lyra 四向主干 + 精准朝向扭曲，避免 50/50 正交混合步幅缩水与双倍偏转。
 */
export const XBOT_LOCOMOTION_4WAY = Object.freeze({
  standWalkRifleAim: Object.freeze({
    forward: M("Walking_V3", { speedMps: 0.64, phaseOffset: 0.97 }),
    backward: M("WalkingBackwards_V1", { speedMps: 0.75, phaseOffset: 0.12 }),
    left: M("CrouchWalkStrafeLeft_V1", { speedMps: 0.67, phaseOffset: 0.12 }),
    right: M("CrouchWalkStrafeRight_V1", { speedMps: 0.33, phaseOffset: 0.88 }),
  }),
  standRunRifleAim: Object.freeze({
    forward: M("RifleRun_V1", { speedMps: 2.29, phaseOffset: 0.92 }),
    backward: M("BackwardsRifleRun_V1", { speedMps: 1.84, phaseOffset: 0.22 }),
    left: M("RunLeft_V1", { speedMps: 3.71, phaseOffset: 0.18 }),
    right: M("RunRight_V1", { speedMps: 3.82, phaseOffset: 0.87 }),
  }),
  standWalkRifle: Object.freeze({
    forward: M("RifleWalk_V1", { speedMps: 1.06, phaseOffset: 0.92 }),
    backward: M("BackwardsRifleWalk_V1", { speedMps: 0.86, phaseOffset: 0.12 }),
  }),
  standRunRifle: Object.freeze({
    forward: M("RifleRun_V2", { speedMps: 3.50, phaseOffset: 0.87 }),
    backward: M("BackwardsRifleRun_V1", { speedMps: 1.84, phaseOffset: 0.22 }),
  }),
  crouchWalkRifleAim: Object.freeze({
    forward: M("CrouchedWalking_V1", { speedMps: 0.36, phaseOffset: 0.90 }),
    backward: M("RifleCrouchBackwardWalk_V1", { speedMps: 0.22, phaseOffset: 0.03 }),
    left: M("CrouchWalkStrafeLeft_V1", { speedMps: 0.67, phaseOffset: 0.12 }),
    right: M("CrouchWalkStrafeRight_V1", { speedMps: 0.33, phaseOffset: 0.88 }),
  }),
  crouchWalkRifle: Object.freeze({
    forward: M("RifleCrouchWalk_V1", { speedMps: 0.43, phaseOffset: 0.93 }),
    backward: M("RifleCrouchBackwardWalk_V1", { speedMps: 0.22, phaseOffset: 0.03 }),
    left: M("CrouchWalkStrafeLeft_V1", { speedMps: 0.67, phaseOffset: 0.12 }),
    right: M("CrouchWalkStrafeRight_V1", { speedMps: 0.33, phaseOffset: 0.88 }),
  }),
  crouchRunRifleAim: Object.freeze({
    forward: M("CrouchedRun_V1", { speedMps: 2.25, phaseOffset: 0.00 }),
    backward: M("RifleCrouchBackwardWalk_V1", { speedMps: 0.22, phaseOffset: 0.03 }),
    left: M("CrouchWalkStrafeLeft_V1", { speedMps: 0.67, phaseOffset: 0.12 }),
    right: M("CrouchWalkStrafeRight_V1", { speedMps: 0.33, phaseOffset: 0.88 }),
  }),
  crouchRunRifle: Object.freeze({
    forward: M("CrouchedRun_V1", { speedMps: 2.25, phaseOffset: 0.00 }),
    backward: M("RifleCrouchBackwardWalk_V1", { speedMps: 0.22, phaseOffset: 0.03 }),
    left: M("CrouchWalkStrafeLeft_V1", { speedMps: 0.67, phaseOffset: 0.12 }),
    right: M("CrouchWalkStrafeRight_V1", { speedMps: 0.33, phaseOffset: 0.88 }),
  }),
});

/**
 * 原地迈步转身（Turn-in-Place，2026-11-21）：实测 Mixamo 库里现成的原地转身片段，
 * 播放时剔除片段自带的 Hips 旋转增量（Root Yaw Extraction），由下盘控制器同步吃掉角度差。
 */
export const XBOT_TURN_IN_PLACE = Object.freeze({
  standAimLeft90: M("Turn90Left_V1", { turnDeg: 90 }),
  standAimRight90: M("Turn90Right_V1", { turnDeg: -90 }),
  standHipLeft45: M("RifleTurn_V1", { turnDeg: 45 }),
  standHipRight45: M("RifleTurn_V2", { turnDeg: -39 }),
  crouchLeft90: M("RifleCrouchTurn_V2", { turnDeg: 90 }),
  crouchRight90: M("RifleCrouchTurn_V1", { turnDeg: -90, maxNormalized: 0.55 }),
});

/**
 * 9 帧精修端枪 Aim Offset 网格资产（2026-11-21，由 _import/Script_BakeRifleAimOffset9.py 经 BlenderMCP 烘焙）：
 * 帧 0..8 对应 3×3 网格（Up/Mid/Down × Left/Center/Right），帧 4 为精确无改动的 RifleAimingIdle_V1 基准姿态，
 * 下半身与 Hips 9 帧严格 0° 差值，运行时按 Mesh-Space（脊柱/头）+ Local-Space（锁骨/双臂）做双线性 Additive 叠加。
 */
export const XBOT_AIM_OFFSET = Object.freeze({
  file: "Animation_RifleAimOffset9.glb",
  fps: 30,
  cols: 3,
  rows: 3,
  refFrame: 4,
  yawColsDeg: Object.freeze([75, 0, -75]),
  pitchRowsDeg: Object.freeze([50, 0, -45]),
});

/**
 * 白刃战（刺刀，2026-11-01）：白刃导演（Script_MeleeCombat.Pose）给的动作名 → 动作库「刺刀专项」里的 Mixamo 动作。
 * 攻击 / 格挡 / 推开按这一下的进度（animationNormalized / normalized）对时间，上步 / 退步按循环播。
 * 表里没有的（戒备 Guard、蓄力 Charge、倒地、锁枪僵持 Bind / Pressure、被推开 Pushed、起身）和大刀，照原身体的白刃动作当场换算。
 */
export const XBOT_MELEE = Object.freeze({
  Advance: M("SteppingForward_V1", { loop: true }),
  Retreat: M("SteppingBackward_V1", { loop: true }),
  Light: M("BayonetStab_V1"),
  LightAlt: M("RiflePunch_V1"),
  Heavy: M("SlashAdvance_V1"),
  ParryLeft: M("BlockWithRifle_V1"),
  ParryRight: M("RifleBlock_V1"),
  Push: M("Smash_V1"),
});

/** 倒地：原身体抽到的倒地片段（DeathCollapseA–D）→ Mixamo 倒地动作，播完停在最后一帧。 */
export const XBOT_DEATHS = Object.freeze({
  DeathCollapseA: M("StandingReactDeathRight_V1"),
  DeathCollapseB: M("Dying_V3"),
  DeathCollapseC: M("FallingBackDeath_V1"),
  DeathCollapseD: M("StandingReactDeathForward_V1"),
});

/** 蹲姿与卧姿起手死亡：避免蹲/趴着中枪时先站起来再播站姿倒地。 */
export const XBOT_DEATH_BY_STANCE = Object.freeze({
  crouchRifle: M("DeathCrouchingHeadshotFront_V1"),
  crouchEmpty: M("CrouchDeath_V1"),
  prone: M("ProneDeath_V1"),
});

/**
 * 试玩 AI 的尸体（士兵套了外观，2026-11-24）：按原身体这一次的倒向（命中方向挑的倒地片段，见 Script_HitReactionLayer.DeathFallLocal）
 * 挑倒向最近的一条，剩下的偏角绕竖轴转过去，胯跟着原身体的胯走 —— 看得见的尸体和命中体、血、掉的枪躺在同一个地方。
 * 只挑站着起手、头朝倒向落地的（往前倒的趴着、往后倒的仰着，与原身体一致）；覆盖前 / 前右 / 右 / 后 / 后左 / 左 / 前左。
 * fallLocal：演员局部系 XZ（-Z 是正前），终帧头 − 起点胯的地面投影，与倒地片段库 profile 的 fallLocal 同一口径；
 * 2026-11-24 在遭遇试玩里对罗班长 / 何有田 / 刘文财三套外观各量一遍，三套相差不到 0.1。
 */
export const XBOT_DEATH_FALLS = Object.freeze([
  M("StandingReactDeathForward_V1", { fallLocal: Object.freeze([0, -1]) }),
  M("DeathFromBackHeadshot_V1", { fallLocal: Object.freeze([-0.22, -0.98]) }),
  M("DeathFromTheFront_V1", { fallLocal: Object.freeze([0.41, -0.91]) }),
  M("FallingForwardDeath_V1", { fallLocal: Object.freeze([0.75, -0.66]) }),
  M("StandingReactDeathRight_V1", { fallLocal: Object.freeze([1, 0.07]) }),
  M("FallingBackDeath_V1", { fallLocal: Object.freeze([0.31, 0.95]) }),
  M("StandingReactDeathBackward_V1", { fallLocal: Object.freeze([-0.43, 0.9]) }),
  M("StandingReactDeathLeft_V1", { fallLocal: Object.freeze([-0.96, -0.27]) }),
  M("RifleDeath_V1", { fallLocal: Object.freeze([-0.76, -0.65]) }),
]);

/**
 * X Bot 配色（表面 / 关节两种材质，Beta_Surface / Beta_Joints）。
 * 普通人按阵营一种素色（用户 11-01：普通兵、普通百姓各一种普通颜色）：国军灰蓝、日军土黄、百姓灰褐。
 */
export const XBOT_LOOKS = Object.freeze({
  nra: Object.freeze({ surface: 0x5e6a74, joints: 0x262b30 }),
  ija: Object.freeze({ surface: 0x8a7b52, joints: 0x3a3424 }),
  civilian: Object.freeze({ surface: 0x6e655a, joints: 0x2a2724 }),
});

/**
 * 有名字、有戏的人各一种好认的颜色（用户 11-01）：色相拉开、比素色饱和，关节一律深色，远处一眼分得出谁是谁。
 * 认人按单位的定妆角色 castId（Data_FirstLevelSpeakingCast），没有 castId 的按单位 id（顺子、老耿、妮儿）。
 * 审问那场的日军甲乙丙丁只有代号，照普通日军。
 */
export const XBOT_CHARACTER_LOOKS = Object.freeze({
  shunzi: Object.freeze({ name: "顺子", surface: 0xe6e0cf, joints: 0x2b2b2b }),
  luo: Object.freeze({ name: "罗班长", surface: 0xb8352c, joints: 0x2b1614 }),
  comrade: Object.freeze({ name: "冬瓜", surface: 0xd9822b, joints: 0x2e1d0c }),
  yaowa: Object.freeze({ name: "幺娃", surface: 0xd6c03a, joints: 0x2c2810 }),
  liuwencai: Object.freeze({ name: "刘文财", surface: 0x4f9a3c, joints: 0x14240f }),
  heyoutian: Object.freeze({ name: "何有田", surface: 0x2f9c9a, joints: 0x0f2423 }),
  runner: Object.freeze({ name: "传令兵", surface: 0x4a8fd6, joints: 0x122236 }),
  frontOfficer: Object.freeze({ name: "七二七团连长", surface: 0x7b4fb8, joints: 0x1f1430 }),
  interpreter: Object.freeze({ name: "翻译", surface: 0xc04f8f, joints: 0x301424 }),
  geng: Object.freeze({ name: "老耿", surface: 0x8b5a2b, joints: 0x24170b }),
  nier: Object.freeze({ name: "妮儿", surface: 0xf0a3bb, joints: 0x3a2229 }),
  tiansao: Object.freeze({ name: "田嫂", surface: 0x515b70, joints: 0x252936 }),
  erya: Object.freeze({ name: "二丫", surface: 0x955951, joints: 0x3a2229 }),
  taniHisao: Object.freeze({ name: "谷寿夫", surface: 0x746548, joints: 0x292116 }),
  azumaShiro: Object.freeze({ name: "东史郎", surface: 0x968451, joints: 0x342c1b }),
});

/** 没有 castId 的有名字角色：单位 id → XBOT_CHARACTER_LOOKS 的键。 */
export const XBOT_CHARACTER_UNITS = Object.freeze({ Shunzi: "shunzi", Geng: "geng", Nier: "nier", ErYa: "erya", Girl: "erya", Yaowa: "yaowa", TaniHisao: "taniHisao", AzumaShiro: "azumaShiro", LiuWencai: "liuwencai", Interpreter: "interpreter", TianSao: "tiansao", nier: "nier", GengNier: "nier" });
