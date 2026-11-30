// 卢沟桥来源的十名第三人称士兵：GLB 资产、动画播放器、骨骼挂点与分部位命中体。
//
// 旧的程序化 Actor 仍负责移动/死亡状态机与编辑器的驱动量，但军人可见部分只从
// 这里实例化。每名士兵只抽取获准外观；第一人称过场主角固定 Nra02。

import * as THREE from "three";
import { CHARACTER_APPEARANCE_BY_RIG, CHARACTER_MODEL_VARIANTS_BY_KIND, CHARACTER_PROTAGONIST_VARIANT, CHARACTER_INFANTRY_SOURCE_BY_MODEL, CHARACTER_RANDOM_VARIANTS_BY_KIND } from "./Data_CharacterSelection.mjs";
import { CharacterClipModelId, IsApprovedCharacterVariant } from "./Script_CharacterSelection.mjs";
import { ApplyNraUniform, NraUniformPalette } from "./Script_UniformColors.mjs";
import { TagCharacterSurface } from "./Script_CharacterSurface.mjs";
import { DEATH_POSE } from "./Data_DeathPose.mjs";
import { DEATH_CONTACT } from "./Data_Tuning_ActorDeath.mjs";
import { InfantryAnimationController, INFANTRY_ANIMATION_IDS, INFANTRY_ANIMATION_LABELS, INFANTRY_ONCE_IDS } from "./Script_InfantryAnimation.mjs";
import { MeleeAnimationPlayer } from "./Script_MeleeAnimation.mjs";
import { LoadProneCrawl, ProneGroundContact, PRONE_CRAWL } from './Script_ProneCrawl.mjs';
import { ActorLocomotion } from "./Script_ActorLocomotion.mjs";
import { TerrainTrailSystem } from "./Script_TerrainTrails.mjs";
import { LayeredGaitId } from "./Script_LayeredGait.mjs";
import { ACTOR_LOCOMOTION } from "./Data_Tuning_ActorLocomotion.mjs";
import { CharacterFacialAnimation } from "./Script_CharacterFacialAnimation.mjs";
import { ManagedGLTFLoader as GLTFLoader } from "./Script_ModelImports.mjs";
import { clone as CloneSkeleton } from "./vendor/three/examples/jsm/utils/SkeletonUtils.js";
import { CloneSkinnedRig } from "./Script_SkinnedClone.mjs";
import { HairGroom, LoadHairAtlas, LoadHairGroom } from "./Script_HairGroom.mjs";
import { HAIR_QUALITY } from "./Data_Tuning_Hair.mjs";
import { AttachShadowDepth } from "./Script_ShadowDepth.mjs";

// 中弹踉跄（_ApplyHurtTilt）的临时量。只在 hurt > 0 的那几帧用到。
const HURT_ROOT_Q = new THREE.Quaternion();
const HURT_PARENT_Q = new THREE.Quaternion();
const HURT_R = new THREE.Quaternion();
const HURT_RIGHT = new THREE.Vector3();
const HURT_FWD = new THREE.Vector3();
const HURT_LOCAL_AXIS = new THREE.Vector3();
const MELEE_FACE_FORWARD = new THREE.Vector3();
const MELEE_FACE_TARGET = new THREE.Vector3();
const MELEE_FACE_UP = new THREE.Vector3(0, 1, 0);
const MELEE_FACE_Q = new THREE.Quaternion();
// Each vertex the index draws, once, in the order the index first uses it (PoseDeath's settling ground fit). Cached per
// index attribute; gore rewriting the index (new array, a version bump or a new count) rebuilds the list.
const DRAWN_VERTICES = new WeakMap();
export function DrawnVertices(geometry) {
  const index = geometry.index;
  if (!index) return null;
  const cached = DRAWN_VERTICES.get(index);
  if (cached && cached.array === index.array && cached.version === index.version && cached.count === index.count) return cached.list;
  const seen = new Uint8Array(geometry.attributes.position.count), list = new Uint32Array(index.count);
  let n = 0;
  for (let i = 0; i < index.count; i += 1) {
    const v = index.getX(i);
    if (!seen[v]) { seen[v] = 1; list[n++] = v; }
  }
  const entry = { array: index.array, version: index.version, count: index.count, list: list.slice(0, n) };
  DRAWN_VERTICES.set(index, entry);
  return entry.list;
}
// SkinnedMesh.getVertexPosition with the per-bone product (bone.matrixWorld × boneInverse) hoisted out of the vertex loop:
// three's applyBoneTransform recomputes it for every weight of every vertex (up to four 4×4 products a vertex). Same Matrix4
// product, same per-vertex operations in the same order, so the points are bit-identical (Script_CharacterModelTest). Valid
// while the pose does not change -- make a reader per scan. 2026-10-12 R4-Perf: the settling ground fit of the 02 charge.
const SKIN_INDEX = new THREE.Vector4(), SKIN_WEIGHT = new THREE.Vector4(), SKIN_BASE = new THREE.Vector4(), SKIN_TERM = new THREE.Vector4();
export function SkinnedVertexReader(mesh) {
  if (!mesh.isSkinnedMesh || !mesh.skeleton || mesh.getVertexPosition !== THREE.SkinnedMesh.prototype.getVertexPosition
    || mesh.applyBoneTransform !== THREE.SkinnedMesh.prototype.applyBoneTransform) return (index, target) => mesh.getVertexPosition(index, target);
  const { bones, boneInverses } = mesh.skeleton, products = new Array(bones.length);
  const geometry = mesh.geometry, skinIndex = geometry.attributes.skinIndex, skinWeight = geometry.attributes.skinWeight;
  const unskinned = THREE.Mesh.prototype.getVertexPosition;
  return (index, target) => {
    unskinned.call(mesh, index, target);
    SKIN_INDEX.fromBufferAttribute(skinIndex, index); SKIN_WEIGHT.fromBufferAttribute(skinWeight, index);
    SKIN_BASE.set(target.x, target.y, target.z, 1); target.set(0, 0, 0);
    SKIN_BASE.applyMatrix4(mesh.bindMatrix);
    for (let i = 0; i < 4; i += 1) {
      const weight = SKIN_WEIGHT.getComponent(i);
      if (weight === 0) continue;
      const bone = SKIN_INDEX.getComponent(i);
      const product = products[bone] ??= new THREE.Matrix4().multiplyMatrices(bones[bone].matrixWorld, boneInverses[bone]);
      target.addScaledVector(SKIN_TERM.copy(SKIN_BASE).applyMatrix4(product), weight);
    }
    return target.applyMatrix4(mesh.bindMatrixInverse);
  };
}
const IsBayonetThrust = pose =>/^Bayonet(Light|LightAlt|Heavy|Compact|CompactAlt)$/.test(pose?.clip || "");
import { RaycastShapes } from "./Script_CharacterHitboxMath.mjs";
import { CHARACTER_HITBOX_PROFILE } from "./Data_CharacterHitbox.mjs";

export const LUGOU_ANIMATION_IDS = Object.freeze([
  "LeanWallSitPeek", "RifleIdle", "RifleIdleAlt", "RifleRun",
  "CrouchFire", "CrouchFireAlt", "CrouchIdle", "MachineGunFire",
  "EmplacementIdle", "AttackCommand", "ProneFire", "StandFireCrouch",
  "StandFireCrouchAlt", "AdvanceKneelFire", "AdvanceFire", "PistolFire",
  // 视频转骨骼（AI 生成实拍 → RTMW3D → _import/Script_MocapRetargetClips.mjs）：
  // 这三条不来自卢沟桥源 FBX，名实一致，不需要语义纠偏。
  "CarryStretcherFront", "CarryStretcherRear", "WoundedLimp",
]);

// 标签按**实测**写，不按源文件名写：见下面 POSE_CLIPS 的头注，源 FBX 的名字
// 与里面的动作对不上号。名字是资产契约（清单 / 烘焙脚本 / 编辑器三处同名），
// 不改；改的是这里对人说的那句话。带「★」的三条是名实不符、量出来纠正过的。
export const LUGOU_ANIMATION_LABELS = Object.freeze({
  LeanWallSitPeek: "坐地探视",
  RifleIdle: "★单膝跪地据枪（源名写作「持枪待机」，实为跪姿）",
  RifleIdleAlt: "★单膝跪地据枪（二）",
  RifleRun: "持枪跑步",
  CrouchFire: "单膝跪姿射击（已校正异常前倾）",
  CrouchFireAlt: "单膝跪姿射击（二，已校正异常前倾）",
  CrouchIdle: "单膝跪姿待机（已校正异常前倾）",
  MachineGunFire: "机枪射击",
  EmplacementIdle: "机炮静姿",
  AttackCommand: "进攻指令（站姿挥臂）",
  ProneFire: "★站姿甩臂过肩（源名写作「匍匐射击」，实为站姿）",
  StandFireCrouch: "★匍匐据枪（源名写作「起身射击下蹲」，实为卧姿）",
  StandFireCrouchAlt: "起身射击下蹲",
  AdvanceKneelFire: "上前蹲射",
  AdvanceFire: "站姿据枪 / 上前射击",
  PistolFire: "手枪射击",
  CarryStretcherFront: "抬担架行走·前位（视频转骨骼）",
  CarryStretcherRear: "抬担架行走·后位（视频转骨骼）",
  WoundedLimp: "伤员跛行（视频转骨骼）",
  ...INFANTRY_ANIMATION_LABELS,
});

// 源 `CrouchIdle` 是一条 5.37 s 的静态坏定格：骨盆到头的轴前倾约 59.4°，
// 双臂垂到地面，枪也随手腕拖在脚边。它不是可用的待机循环。保留原 clip 在 GLB
// 与清单里供源资产审计，但正式播放改走同阵营、同骨架的 `RifleIdle`：同样是单膝
// 跪姿，躯干前倾约 17.6°，双手与枪的关系也完整。别直接删二进制里的原轨道；
// CharacterModelTest 仍要逐条核对 10 套模型 × 16 条源动作。
export const LUGOU_PLAYBACK_CLIP_ALIASES = Object.freeze({
  CrouchIdle: "RifleIdle",
  // 两条蹲射与待机有相同的异常前倾；只修待机会在每次开火时又弯腰垂枪。
  // 共用同骨架的低姿据枪，逐发后坐仍由 Actor 的 fireSequence 驱动。
  CrouchFire: "RifleIdle",
  CrouchFireAlt: "RifleIdleAlt",
});

export function ResolveLugouPlaybackClipId(id) {
  return LUGOU_PLAYBACK_CLIP_ALIASES[id] || id;
}

// 导入动作不能只按 clip 名字认。四类军人都借用同一套短名（例如每边都有
// `RifleIdle`），但实际曲线是按各自阵营的 canonical rig 烘进 GLB 的；把 NRA
// 曲线喂进 IJA，或把机枪兵姿态交给军官，都会让编辑器给出看似能播、实则错误的
// 预览。本表是人物动作编辑器的唯一适用性账本：新导入动作先标清对象，再开放给 UI。
//
// 【注意这张表管的是「谁能预览什么」，不是「运行时怎么取用」】十套 GLB 每一套
// 都仍带全部 16 条 clip（CharacterModelTest 逐个核对），所以军官在正片里照样
// 播得了 AdvanceFire。运行时的取用一律走下面的 POSE_CLIPS 语义表。
const SOLDIER_ACTION_IDS = Object.freeze([
  "LeanWallSitPeek", "RifleIdle", "RifleIdleAlt", "RifleRun",
  "CrouchFire", "CrouchFireAlt", "CrouchIdle", "MachineGunFire",
  "EmplacementIdle", "ProneFire", "StandFireCrouch", "StandFireCrouchAlt",
  "AdvanceKneelFire", "AdvanceFire",
  "CarryStretcherFront", "CarryStretcherRear", "WoundedLimp",
  ...INFANTRY_ANIMATION_IDS,
]);
const IMPORTED_ANIMATION_IDS = [...LUGOU_ANIMATION_IDS, ...INFANTRY_ANIMATION_IDS];
const OFFICER_ACTION_IDS = Object.freeze([
  "LeanWallSitPeek", "RifleIdle", "RifleIdleAlt", "CrouchIdle",
  "AttackCommand", "PistolFire",
]);

export const LUGOU_ANIMATION_PROFILE_BY_KIND = Object.freeze({
  nra: Object.freeze({ faction: "nra", role: "soldier", label: "国军士兵", clipIds: SOLDIER_ACTION_IDS }),
  nraDare: Object.freeze({ faction: "nra", role: "soldier", label: "国军敢死队", clipIds: SOLDIER_ACTION_IDS }),
  nraOfficer: Object.freeze({ faction: "nra", role: "officer", label: "国军军官", clipIds: OFFICER_ACTION_IDS }),
  ija: Object.freeze({ faction: "ija", role: "soldier", label: "日军士兵", clipIds: SOLDIER_ACTION_IDS }),
  ijaOfficer: Object.freeze({ faction: "ija", role: "officer", label: "日军军官", clipIds: OFFICER_ACTION_IDS }),
});

// Appearance eligibility is shared by gameplay and the actor editor.
export const LUGOU_MODEL_VARIANTS_BY_KIND = CHARACTER_MODEL_VARIANTS_BY_KIND;

/** 当前身份可用的源模型序号（0-based；对应 Lugou{Faction}01—05）。 */
export function GetLugouCharacterVariantEntries(kind) {
  const profile = LUGOU_ANIMATION_PROFILE_BY_KIND[kind];
  const variants = LUGOU_MODEL_VARIANTS_BY_KIND[kind] || [];
  return variants.map((modelVariant) => Object.freeze({
    modelVariant,
    role: profile?.role || "soldier",
    modelNumber: modelVariant + 1,
    modelId: CHARACTER_APPEARANCE_BY_RIG[LugouCharacterModelId(kind, modelVariant)] || LugouCharacterModelId(kind, modelVariant),
  }));
}

/** 当前角色可预览的导入动作；条目始终保留阵营与身份，供 UI 标注和校验。 */
export function GetLugouAnimationEntries(kind) {
  const profile = LUGOU_ANIMATION_PROFILE_BY_KIND[kind];
  if (!profile) return [];
  return profile.clipIds.map((clipId) => Object.freeze({
    id: clipId,
    clipId,
    playbackClipId: ResolveLugouPlaybackClipId(clipId),
    corrected: ResolveLugouPlaybackClipId(clipId) !== clipId,
    faction: profile.faction,
    role: profile.role,
    targetLabel: profile.label,
    name: LUGOU_ANIMATION_LABELS[clipId] || clipId,
  }));
}

/** 入口防线：即使旧 UI 或脚本直接传 clipId，也不允许越过角色适用范围。 */
export function IsLugouAnimationAllowed(kind, clipId) {
  const profile = LUGOU_ANIMATION_PROFILE_BY_KIND[kind];
  return !!profile && profile.clipIds.includes(clipId);
}

/**
 * 编辑器一打开该摆什么姿势。**按语义挑，不按名单顺序挑。**
 *
 * 名单第一条是 `LeanWallSitPeek`（坐在地上）—— 拿它当默认，人物编辑器一打开
 * 就是个坐在地上的人，验不了身高也验不了配枪。这里改成「先要站姿」：
 * 士兵取 POSE_CLIPS.standIdle（AdvanceFire，真站姿据枪），军官名单里没有它，
 * 顺位取 standReach（AttackCommand，站姿挥臂）；两条都不在名单里才落回第一条。
 * 语义来源仍是下面那张 POSE_CLIPS，绝不在这里按 clip 名字硬写。
 */
export function DefaultLugouAnimationId(kind) {
  const entries = GetLugouAnimationEntries(kind);
  if (!entries.length) return null;
  for (const pose of ["standIdle", "standReach", "run"]) {
    const clipId = POSE_CLIPS[pose];
    if (clipId && entries.some((entry) => entry.id === clipId)) return clipId;
  }
  return entries[0].id;
}

/**
 * 姿态 → 导入 clip。**取用一律走这张表，不许在别处按名字硬写 clip id。**
 *
 * 【为什么要这张表】源 FBX 的文件名是按印象起的，与里面的动作对不上号；
 * 运行时按名字挑 clip，于是「卧倒」挑到一段站姿、「站着待机」挑到一段跪姿。
 * 下面这些数是实机量的骨骼世界坐标（演员脚下平面记作 0；探针是 nra / seed 41938，
 * 抽到 Nra01、整体缩放 0.898。2026-08-29 补回骨盆位移轨道之后重量了一遍）：
 *
 *   StandFireCrouch   头 0.37–0.51  胯 0.16–0.28  手 0.27–0.48  → 旧低姿（比例异常，见下）
 *   ProneFire         头 1.36       胯 0.82–0.83  手 1.48–1.50  → 站着把手臂甩过肩
 *   RifleIdle / Alt   头 0.86       胯 0.31                     → 单膝跪地据枪
 *   AdvanceFire       头 1.18–1.38  胯 0.69–0.80                → **站姿据枪**（真站着）
 *   AttackCommand     头 1.27–1.34  胯 0.70–0.76                → 站着挥臂指挥
 *   CrouchIdle        头 0.79       胯 0.54                     → 跪蹲俯身
 *   CrouchFire        头 0.76       胯 0.51                     → 蹲姿据枪
 *   LeanWallSitPeek   头 0.66–0.67  胯 0.13–0.14                → 坐在地上
 *   RifleRun          头 1.20–1.26  胯 0.63–0.69                → 持枪跑步
 *
 * 2026-09-10：StandFireCrouch 的低高度来自缩短的骨骼平移，不能证明卧姿正确。
 * FullSizeProneClip 在运行时用正常比例参考姿态替换它；ActorPoseTest 另验骨长与前后展开。
 * 回归口原在 Script_CutscenePoseTest.mjs（2026-10-31 随过场删除）：它按这张表逐条量高度，
 * 换一批动作资产（或重烘）把姿态换了位置，那条测试会先红。
 *
 * ---------------------------------------------------------------------------
 * 【2026-08-29：v3 那批重烘曾经把胯的位移轨道烘丢了 —— 已修，记住是怎么漏的】
 *
 * 清单 v3 的重烘（master 的 dddd54d9 / 80fac555）在 Biped 根骨上方插了一根不蒙皮的
 * `GroundRoot`，把就地化与贴地整体搬到那根骨头上；结果**根骨自己的位移轨道没进
 * GLB**：十六条 clip 的胯高全是同一个数 0.846，头最低的一条也有 1.06 m，
 * 救护所里躺担架的伤员和跪着的军医一屋子人全站着。大腿、锁骨这些非根骨的位移
 * 轨道都还在，丢的只有根骨那一条。
 *
 * 它为什么没被拦住：烘焙侧的贴地补偿是 `max(0, -groundZ)`，**只抬不放**。
 * 人悬在空中永远不会陷进地里，于是清单里 `maxGroundPenetrationMeters ≤ 2 mm`
 * 那条审计轻松通过 —— 它量的是「有没有陷进地里」，不是「姿势对不对」。
 *
 * 修法：源 `.max`/`.bip` 与中间 FBX 都不在机器上，重跑 3ds Max 桥这条路不通；
 * 轨道本身还在仓库里（v1 的 3d1f879b），由 `_import/Script_RestoreLugouPelvisTracks.mjs`
 * 搬回并逐 clip 对回接触深度。**这张表一个字没改**，语义映射本来就是对的。
 * 现在守门的换成了「逐 clip 量骨盆高度、十六条不许挤成一个数」，
 * 而且是 Script_CharacterModelTest 直接读 GLB 量，不再看烘焙自报的数。
 * ---------------------------------------------------------------------------
 */
const POSE_CLIPS = Object.freeze({
  sit: "LeanWallSitPeek",
  tend: "EmplacementIdle",
  proneFire: "StandFireCrouch",
  crouchFire: "CrouchFire",
  crouchIdle: "CrouchIdle",
  pistolFire: "PistolFire",
  machineGunFire: "MachineGunFire",
  standFire: "AdvanceFire",
  standIdle: "AdvanceFire",
  standReach: "AttackCommand",
  run: "RifleRun",
  // 视频转骨骼一批（2026-09-02 起），名实一致：担架员按前/后位各一条走循环，
  // 伤员跛行给后送队里「能走的轻伤员」。
  carryFront: "CarryStretcherFront",
  carryRear: "CarryStretcherRear",
  woundedWalk: "WoundedLimp",
});

export const LUGOU_POSE_CLIPS = POSE_CLIPS;
/** Crouch walk on TengxianHumanoidV1, installed per rig by Script_AllyGait (NRA and IJA). */
const CROUCH_WALK_CLIP = "AllyCrouchReady";

/**
 * 把资产的正面接到引擎的正面上 —— 这两条约定差整整 180°。
 *
 * 【两条约定】本项目全线按「**Actor 正面 = 局部 −Z**」写：AI 的
 * `targetYaw = atan2(-dx, -dz)`（Script_Ai）、过场的 ry 口径（Data_Cutscene* 每
 * 张表头上都抄了一遍）、靶场的「ry=0 正对靶道（朝 −Z）」（Data_Range）、程序化
 * 人体的帽檐与帽徽也都摆在 −Z 那一面（Script_Actor.BuildHead）。而这十套 GLB 走
 * 的是 glTF 自己的资产约定 —— **正面朝 +Z**（实测：脚尖、髋骨左右、锁骨全指着
 * +Z，十套模型十九条 clip 一致）。两条都不算错，但一份工程里只能有一条。
 *
 * 【不补这一刀会看见什么】蒙皮模型 2026-08-25 接进来时没人补，于是每个军人都
 * **背对着自己的朝向**：AI 已经转身面向玩家（yaw 是对的），枪口火与曳光按 yaw
 * 从胸口射出，玩家看见的却是后脑勺和背包 —— 「射击朝向和模型朝向错位」说的就是
 * 这个；纵队行军是倒着走的；中弹倒地按 `body.rotation.x` 绕胯翻，前扑变成后仰；
 * 过场里注明「背对镜头看地图」的参谋反而正对镜头。
 *
 * 【为什么修在运行时而不是重烘十个 GLB】清单与离线审计量的全是 Y（骨盆高度、
 * 贴地余量、接触深度），与 yaw 无关，改朝向对它们一个数都不动；而这里是运行时
 * 唯一一处把资产坐标系接到 Actor 契约上的地方，改一行、十套一起对。真到了重烘
 * 把资产正面改成 −Z 的那天，Script_CharacterModelTest 里那条「实测资产朝向 ==
 * 这个补偿角」的断言会先红，提醒把这一行一起删掉。
 */
const MODEL_FORWARD_YAW = Math.PI;

// v4 = 2026-08-29 补回骨盆位移轨道的那批 GLB；v5 = 2026-09-02 视频转骨骼三条
// 新 clip（CarryStretcherFront/Rear、WoundedLimp）。十套模型的二进制都变了，
// 戳不跟着走就会「新壳配旧芯」：清单是新的，浏览器缓存里的 GLB 还是旧的那批。
// 2026-09-23..25 (01-03 storyboard round): facialUrl/facialVersion/facialCast for NRA02/IJA01/IJA02/IJA06/NRA05/NRA06,
// IJA06 (standard rifleman) and NRA06 (interpreter) records with per-record version and loadOnDemand
// (NRA06 is not a boot download).
// 2026-09-26: Tengxian shared bind, eye maps and shoulder silhouettes: version the manifest
// and every dependent GLB together after the offline normalization bake (_import/Script_StandardizeCharacters.py).
// 2026-09-27: CarryStretcherRear / WoundedLimp foot tracks flipped back sole-down and re-grounded
// in all seven model GLBs (_import/Script_FixMocapFootRoll.mjs); manifest audit rewritten with them.
const MANIFEST_URL = "./Model/Character/Data_TengxianCharacterManifest.json?v=20261126FormalCast";
const ASSET_VERSION = "20260927MocapFootRoll";
const DEATH_COLLAPSE_ASSET_VERSION = "20260926HumanoidV1";
const DEATH_COLLAPSE_PLAYBACK_RATE = 1.6;
const DEATH_COLLAPSE_BLEND_SECONDS = 0.1;
// 完整蒙皮轮廓必须进入 NormalDepth；但远处占屏很小的头、手和零碎附件不值得
// 再为预通道提交一遍。每套模型三角最多的主分件始终保留，近景/编辑器则全部保留。
const NORMAL_DEPTH_DETAIL_MAX_DISTANCE = 4;
// 视锥剔除用的包围球：three 的 SkinnedMesh 只在第一次被剔除时按**当时的姿势**算一次，
// 之后换姿势永不更新。眼球、帽徽这类小分件的球半径只有 4 cm，站姿算出来的球
// 在坐姿/跪姿里离真眼睛 0.4 m，相机一贴近脸，球掉出视锥，眼睛和帽徽就整块不画了
// （2026-09-16 车厢里的幺娃/顺子）。改成整个人共用一个与姿势无关的球：
// 出厂站姿的全身包围球再放宽这么多米，躺倒、前扑、骨盆位移轨道都还在球里。
const SKINNED_CULL_MARGIN_METERS = 1.2;
const LOADER = new GLTFLoader();
let loadPromise = null;
const deathLibraryPromises = new Map();

/**
 * 给一个人的全部蒙皮分件装同一个包围球（各自换回自己的局部坐标）。
 * 在出厂站姿上逐分件算蒙皮后的包围球（three 首次剔除本来也做这一步），换到 rig 根的
 * 父空间（米）里合并，再加 SKINNED_CULL_MARGIN_METERS。几何体自带的 boundingSphere
 * 不能用：这批 GLB 的逆绑定矩阵带缩放，未蒙皮顶点只有厘米大小。
 * 预先填好 boundingSphere，three 就不会在某个临时姿势上自己算一个再冻住。
 */
function ShareSkinnedCullSphere(root, meshes) {
  if (!meshes.length) return;
  root.updateMatrixWorld(true);
  const parentInverse = root.parent
    ? new THREE.Matrix4().copy(root.parent.matrixWorld).invert() : new THREE.Matrix4();
  const toRig = (mesh) => new THREE.Matrix4().multiplyMatrices(parentInverse, mesh.matrixWorld);
  const union = new THREE.Sphere(new THREE.Vector3(), -1);
  for (const mesh of meshes) {
    mesh.boundingSphere = null;
    mesh.computeBoundingSphere();
    union.union(mesh.boundingSphere.clone().applyMatrix4(toRig(mesh)));
  }
  union.radius += SKINNED_CULL_MARGIN_METERS;
  for (const mesh of meshes) {
    mesh.boundingSphere = union.clone().applyMatrix4(toRig(mesh).invert());
  }
}

function NormalizeName(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

function HashString(value) {
  let hash = 2166136261 >>> 0;
  const text = String(value);
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export const DEATH_COLLAPSE_CLIP_IDS = Object.freeze([
  "DeathCollapseA", "DeathCollapseB", "DeathCollapseC", "DeathCollapseD",
]);

export function SelectDeathCollapseClipId(seed) {
  return DEATH_COLLAPSE_CLIP_IDS[
    HashString(`${seed}|death-collapse`) % DEATH_COLLAPSE_CLIP_IDS.length
  ];
}

function FindNode(root, name) {
  const wanted = NormalizeName(name);
  let found = null;
  root.traverse((object) => {
    if (!found && NormalizeName(object.name) === wanted) found = object;
  });
  return found;
}

function FactionForKind(kind) {
  if (String(kind).startsWith("ija")) return "ija";
  if (String(kind).startsWith("nra")) return "nra";
  return null;
}

// A record may carry its own `version` (models rebuilt after ASSET_VERSION was cut).
function VersionedUrl(url, version = ASSET_VERSION) {
  return `${url}${url.includes("?") ? "&" : "?"}v=${version || ASSET_VERSION}`;
}

/** Model id of an appearance slot (`TengxianIja06` = ija, modelVariant 5). */
export function LugouCharacterModelId(kind, modelVariant) {
  const faction = FactionForKind(kind);
  if (!faction || !Number.isInteger(modelVariant)) return null;
  return `Tengxian${faction === "nra" ? "Nra" : "Ija"}${String(modelVariant + 1).padStart(2, "0")}`;
}

/**
 * Height the rig is normalised by. A model derived from another (same skeleton, other
 * headgear: IJA06's field cap is lower than IJA02's helmet) keeps its source's height
 * (manifest scaleHeight), so both bodies come out the same size and the shared
 * storyboard/captive clips meet their contact points.
 */
export function CharacterScaleHeight(record) {
  return Number(record?.scaleHeight) || Number(record?.bounds?.size?.[2]) || 0;
}

function LoadDeathLibrary(faction) {
  if (!deathLibraryPromises.has(faction)) {
    const name = faction === "ija" ? "Ija" : "Nra";
    const url = `./Model/Character/Animation_Tengxian${name}DeathCollapse.glb?v=${DEATH_COLLAPSE_ASSET_VERSION}`;
    deathLibraryPromises.set(faction, LOADER.loadAsync(url).catch(error => {
      console.warn("[DeathCollapse] optional library unavailable", faction, String(error));
      return null;
    }));
  }
  return deathLibraryPromises.get(faction);
}

// 死亡动画库是在另一个场景里烘的：骨架容器的偏移和人物模型不一样（NRA 库的
// 旧来源 Rig 偏 X=-4.731，原 NRA02 是 Rig -2.384 再套一层 Character +2.384）。
// 只按骨头自己的静止位置做差，最顶上那节动画骨头会把容器差值一起带进来——
// 2026-09-16 实测倒地时骨盆 0.1 s 横移 2–4 m，而命中体和尸体刚体留在原地（「爆头后瞬移」）。
// 所以动画层级的顶层（父节点不在这条 clip 里）按「源场景坐标 → 目标父节点坐标」整体换算，
// 下面各节骨头仍各自相对父骨头，沿用静止差值。
function RetargetAnimationLibrary(library, targetRoot) {
  if (!library) return null;
  const q = new THREE.Quaternion(), deltaQ = new THREE.Quaternion();
  const point = new THREE.Vector3(), sourceParentQ = new THREE.Quaternion(), targetParentQ = new THREE.Quaternion();
  library.scene.updateMatrixWorld(true);
  targetRoot.updateMatrixWorld(true);
  return { ...library, animations: library.animations.map(sourceClip => {
    const clip = sourceClip.clone();
    const animated = new Set(clip.tracks.map(track => track.name.slice(0, track.name.lastIndexOf("."))));
    clip.tracks = clip.tracks.filter(track => {
      const split = track.name.lastIndexOf("."), name = track.name.slice(0, split);
      const source = library.scene.getObjectByName(name), target = targetRoot.getObjectByName(name);
      if (!source || !target) return false;
      const property = track.name.slice(split + 1);
      const topLevel = source.parent && target.parent && !animated.has(source.parent.name);
      if (topLevel && (property === "position" || property === "quaternion")) {
        const toTarget = target.parent.matrixWorld.clone().invert().multiply(source.parent.matrixWorld);
        if (property === "position") {
          for (let i = 0; i < track.values.length; i += 3) {
            point.fromArray(track.values, i).applyMatrix4(toTarget).toArray(track.values, i);
          }
        } else {
          source.parent.getWorldQuaternion(sourceParentQ);
          deltaQ.copy(target.parent.getWorldQuaternion(targetParentQ).invert()).multiply(sourceParentQ);
          for (let i = 0; i < track.values.length; i += 4) {
            q.fromArray(track.values, i).premultiply(deltaQ).normalize().toArray(track.values, i);
          }
        }
      } else if (property === "position") {
        const delta = target.position.clone().sub(source.position);
        for (let i = 0; i < track.values.length; i += 3) {
          track.values[i] += delta.x; track.values[i + 1] += delta.y; track.values[i + 2] += delta.z;
        }
      } else if (property === "quaternion") {
        deltaQ.copy(target.quaternion).multiply(source.quaternion.clone().invert());
        for (let i = 0; i < track.values.length; i += 4) {
          q.fromArray(track.values, i).premultiply(deltaQ).normalize().toArray(track.values, i);
        }
      }
      return true;
    });
    return clip;
  }) };
}

/**
 * Facial skins ship without textures or clips (Script_BakeCharacterFacial strips
 * them): bind each surface to the base GLB's material of the same name, so both
 * skins share one material, one program and one set of GPU textures, and reuse
 * the base clips (same node names). Oral parts keep their own material.
 */
export function AdoptBaseFacialResources(facial, base) {
  const rig = facial?.userData?.facialRig;
  if (!rig || !base) return facial;
  if (rig.materialsFrom === "base") {
    const byName = new Map();
    base.scene.traverse((node) => {
      if (node.isMesh && node.material && !Array.isArray(node.material)) byName.set(node.material.name, node.material);
    });
    facial.scene.traverse((node) => {
      if (!node.isMesh || Array.isArray(node.material)) return;
      const shared = byName.get(node.material?.name);
      if (!shared || shared === node.material) return;
      node.material.dispose();
      node.material = shared;
    });
  }
  return rig.animationsFrom === "base" ? { ...facial, animations: base.animations } : facial;
}

/** A named speaker whose skin has a face rig must not be served from the actor pool. */
export function IsFacialCastId(library, castId) {
  if (!castId) return false;
  for (const variants of Object.values(library?.byFaction || {})) {
    for (const asset of variants) if (asset?.facial && asset.record?.facialCast?.includes(castId)) return true;
  }
  return false;
}

let campaignHairAtlas;
const campaignGrooms = new Map();
function LoadAppearanceGroom(gltf) {
  const info = gltf.userData?.appearanceGroom;
  if (!info) return null;
  if (!campaignGrooms.has(info.file)) {
    campaignHairAtlas ??= LoadHairAtlas("./Hair/Textures/Texture_HairCardAtlas.png")
      .catch(error => { campaignHairAtlas = null; throw error; });
    const resource = Promise.all([LoadHairGroom("./Hair/Grooms/" + info.file), campaignHairAtlas])
      .then(([groom, atlas]) => ({groom, atlas, anchors: info.anchors}))
      .catch(error => {
        campaignGrooms.delete(info.file);
        console.warn("[CharacterModel] " + info.file + " " + error);
        return null;
      });
    campaignGrooms.set(info.file, resource);
  }
  return campaignGrooms.get(info.file);
}

async function LoadAsset(record) {
  try {
    const gltf = await LOADER.loadAsync(VersionedUrl(record.url, record.version));
    const death = RetargetAnimationLibrary(await LoadDeathLibrary(record.faction), gltf.scene);
    let infantry = null;
    const infantrySource = CHARACTER_INFANTRY_SOURCE_BY_MODEL[record.id] || record.id;
    if (!infantrySource.endsWith("05")) {
      try {
        const infantryUrl = record.infantryUrl || `./Model/Character/Animation_${infantrySource}Infantry.glb`;
        infantry = await LOADER.loadAsync(VersionedUrl(infantryUrl, record.infantryVersion || "20260926HumanoidV1"));
        if (infantrySource !== record.id) {
          // NRA05 shares NRA02's limb axes. Transfer local rest offsets and omit
          // source-only unweighted helpers; the visible model remains NRA05.
          infantry = { ...infantry, animations: infantry.animations.map(sourceClip => {
            const clip = sourceClip.clone();
            clip.tracks = clip.tracks.filter(track => {
              const split = track.name.lastIndexOf("."), name = track.name.slice(0, split);
              if (name.startsWith("Infantry")) return true;
              const source = infantry.scene.getObjectByName(name), target = gltf.scene.getObjectByName(name);
              if (!source || !target) return false;
              const property = track.name.slice(split + 1);
              if (property === "position") {
                const delta = target.position.clone().sub(source.position);
                for (let i = 0; i < track.values.length; i += 3) {
                  track.values[i] += delta.x; track.values[i + 1] += delta.y; track.values[i + 2] += delta.z;
                }
              } else if (property === "quaternion") {
                const delta = target.quaternion.clone().multiply(source.quaternion.clone().invert()), q = new THREE.Quaternion();
                for (let i = 0; i < track.values.length; i += 4) q.fromArray(track.values, i).premultiply(delta).toArray(track.values, i);
              }
              return true;
            });
            return clip;
          }) };
        }
      } catch (error) { console.warn("[InfantryAnimation] optional library unavailable", record.id, String(error)); }
    }
    let facial = null;
    if (record.facialUrl) {
      try { facial = AdoptBaseFacialResources(await LOADER.loadAsync(`${record.facialUrl}?v=${record.facialVersion}`), gltf); }
      catch (error) { console.warn("[CharacterModel] facial model unavailable", record.id, String(error)); }
    }
    let proneCrawl = null;
    try { proneCrawl = await LoadProneCrawl(); }
    catch (error) { console.warn('[ProneCrawl] optional library unavailable', String(error)); }
    const groom = await LoadAppearanceGroom(gltf);
    return { record, gltf, infantry, death, facial, proneCrawl, groom, error: null };
  } catch (error) {
    console.warn(`[CharacterModel] ${record.id} 读取失败：${String(error).slice(0, 180)}`);
    return { record, gltf: null, error: String(error) };
  }
}

export async function LoadLugouCharacterAssets({ minimalRig = false } = {}) {
  if (loadPromise) return loadPromise;
  loadPromise = (async () => {
    try {
      const response = await fetch(MANIFEST_URL, { cache: "no-store" });
      if (!response.ok) throw new Error(`manifest HTTP ${response.status}`);
      const manifest = await response.json();
      if (minimalRig) {
        const refRecord = (manifest.models || []).find((record) => record.id === "TengxianNra02")
          || (manifest.models || []).find((record) => !record.loadOnDemand);
        const gltf = refRecord ? await LOADER.loadAsync(VersionedUrl(refRecord.url, refRecord.version)) : null;
        const asset = refRecord && gltf
          ? { record: refRecord, gltf, infantry: null, death: null, facial: null, proneCrawl: null, error: null }
          : null;
        return {
          manifest,
          minimalRig: true,
          byFaction: { nra: asset ? [asset] : [], ija: asset ? [asset] : [] },
          report: {
            requested: refRecord ? 1 : 0,
            loaded: asset ? 1 : 0,
            missing: asset ? [] : [refRecord?.id || "TengxianNra02"],
            onDemand: [],
            onDemandLoaded: [],
            animations: 0,
            ready: true,
          },
        };
      }
      // loadOnDemand records (cast-only looks: the interpreter's NRA06) are not part of
      // the boot download; LoadLugouCastModels fetches them for the level that uses them.
      const loaded = await Promise.all((manifest.models || []).filter((record) => !record.loadOnDemand).map(LoadAsset));
      const byFaction = { nra: [], ija: [] };
      for (const asset of loaded) {
        if (asset.gltf && byFaction[asset.record.faction]) byFaction[asset.record.faction].push(asset);
      }
      for (const list of Object.values(byFaction)) list.sort((a, b) => a.record.id.localeCompare(b.record.id));
      return {
        manifest,
        byFaction,
        report: {
          requested: loaded.length,
          loaded: loaded.filter((asset) => asset.gltf).length,
          missing: loaded.filter((asset) => !asset.gltf).map((asset) => asset.record.id),
          onDemand: (manifest.models || []).filter((record) => record.loadOnDemand).map((record) => record.id),
          onDemandLoaded: [],
          animations: LUGOU_ANIMATION_IDS.length,
          ready: true,
        },
      };
    } catch (error) {
      console.warn(`[CharacterModel] 角色清单读取失败，军人暂退回程序化模型：${String(error).slice(0, 180)}`);
      return {
        manifest: null,
        byFaction: { nra: [], ija: [] },
        report: { requested: 10, loaded: 0, missing: ["manifest"], animations: 0, ready: true },
      };
    }
  })();
  return loadPromise;
}

/** Load only the named existing bodies for a shot that samples its poses separately. */
export async function LoadLugouPoseAssets(kind, variants) {
  const ids = new Set(variants.map(variant => LugouCharacterModelId(kind, variant)));
  const response = await fetch(MANIFEST_URL, { cache: "no-store" });
  if (!response.ok) throw new Error(`character manifest HTTP ${response.status}`);
  const manifest = await response.json();
  const records = (manifest.models || []).filter(record => ids.has(record.id));
  if (records.length !== ids.size) throw new Error("A posed scenery figure is missing its body record");
  const bodies = await Promise.all(records.map(async record => {
    const gltf = await LOADER.loadAsync(VersionedUrl(record.url, record.version));
    return {record, gltf, groom: await LoadAppearanceGroom(gltf)};
  }));
  return { byFaction: { [FactionForKind(kind)]: bodies } };
}

const onDemandLoads = new Map();

/**
 * Fetch the loadOnDemand models a level's pinned cast wears (specs: [{actorKind,
 * modelVariant}], e.g. Object.values(FIRST_LEVEL_SPEAKING_CAST)) into the loaded
 * library. Boot models are skipped; each on-demand model is fetched once. A failed
 * download leaves the slot empty, which spawns resolve like any missing model.
 * @returns {Promise<string[]>} ids of the on-demand models now present
 */
export async function LoadLugouCastModels(library, specs) {
  const records = library?.manifest?.models || [];
  const wanted = new Set((specs || []).map((spec) => LugouCharacterModelId(spec?.actorKind, spec?.modelVariant)).filter(Boolean));
  const present = [];
  await Promise.all(records.filter((record) => record.loadOnDemand && wanted.has(record.id)).map(async (record) => {
    if (!onDemandLoads.has(record.id)) {
      onDemandLoads.set(record.id, LoadAsset(record).then((asset) => {
        const list = library.byFaction?.[record.faction];
        if (asset.gltf && list && !list.some((entry) => entry.record?.id === record.id)) {
          list.push(asset);
          list.sort((a, b) => a.record.id.localeCompare(b.record.id));
          library.report?.onDemandLoaded?.push(record.id);
        }
        return asset;
      }));
    }
    if ((await onDemandLoads.get(record.id)).gltf) present.push(record.id);
  }));
  return present.sort();
}

// 按 3A 人物碰撞的配置方式写成“部位代理表”：所有尺寸是资产的局部米制，端点
// 只认语义骨骼，运行时再跟随每个模型、每条动画的骨架变换。
//
// 头部必须用跟随 Head 旋转的独立球，不能拿导出的 Socket_HeadGear 当球心或胶囊
// 端点。Blender 的 BONE-parent 零位空物体落在**骨尾**；这批 Max Biped 的 Head
// 骨尾沿脸部前下方伸出，不在头盔中心。旧版 neck→Socket_HeadGear 胶囊因此压在
// 颈部与下颌，颅顶约十几厘米完全没有命中体。BuildHeadHitCenter 用同一根骨的
// 长度当尺，在 Head 的局部“向上 / 向前”轴上重建真正的颅腔中心。
//
// 【2026-09-10】表本身搬去 `Data_CharacterHitbox.mjs`（纯数据、零 three）：断肢
// 规则层与它的纯 Node 测试要按 shape id 与 `Data_Tuning_Gore.LIMBS` 互核，不能
// 为此把 three 拖进规则层（契约 2）。这里原样 re-export，运行时是同一个冻结数组。
export { CHARACTER_HITBOX_PROFILE };

const WORLD_SCALE = new THREE.Vector3();
const WORLD_QUATERNION = new THREE.Quaternion();
// `_GroundInfantryBlend` 每帧每个混合中的人物各调一次；原来这三只是函数里 new 出来的，
// 车厢内 22 人同时混合就是每帧 66 次分配（每帧分配速率实测 1.8 MB，GC 每 90 帧一次）。
const GROUND_BLEND_INVERSE = new THREE.Matrix4();
const GROUND_BLEND_TRANSFORM = new THREE.Matrix4();
const GROUND_BLEND_POINT = new THREE.Vector3();

/**
 * Runtime cranial centre carried by the animated Head bone.
 *
 * `Socket_HeadGear` is still useful as a scale reference: its local distance from Head is
 * the authored head-bone length on every one of the ten models.  Its *direction* is not a
 * cranial direction, though—the Biped bone tail points through the face.  In the exported
 * Head frame +X is anatomical up and +Y is forward.  Ratios were measured against vertices
 * whose dominant skin weight is Head across all ten shipped GLBs, so the same proxy covers
 * caps, helmets and bare heads without baking a second per-model collision manifest.
 */
function BuildHeadHitCenter(head, headGear) {
  if (!head) return null;
  const authoredLength = headGear && headGear !== head && headGear.parent === head
    ? headGear.position.length() : 0;
  if (!(authoredLength > 1e-6)) return head;
  const center = new THREE.Object3D();
  center.name = "RuntimeHitbox_HeadCenter";
  center.position.set(authoredLength * 0.52, authoredLength * 0.14, 0);
  head.add(center);
  return center;
}

/**
 * Build the grip point carried by the authored fingers, not by Blender's BONE-parent tail.
 *
 * A zero-location object parented to a Blender bone exports at that bone's tail.  Max Biped
 * hand tails do not point into the palm: on the Lugou rigs they sit 8-10 cm away from the
 * four finger roots.  The old Socket_WeaponL/R empties therefore preserved animation, but
 * described empty air beside it.  Finger1..4 are the four knuckles and are direct children
 * of the hand on every source rig; their centroid is the stable, animated palm grip.
 */
function BuildHandGrip(hand, side, fallback) {
  if (!hand) return fallback || null;
  const suffixes = new Set([1, 2, 3, 4].map((index) => `${side}finger${index}`));
  const knuckles = hand.children.filter((child) => child.isBone
    && [...suffixes].some((suffix) => NormalizeName(child.name).endsWith(suffix)));
  if (knuckles.length !== 4) return fallback || hand;
  const grip = new THREE.Object3D();
  grip.name = `RuntimeGrip_Weapon${side === "r" ? "R" : "L"}`;
  for (const knuckle of knuckles) grip.position.add(knuckle.position);
  grip.position.multiplyScalar(1 / knuckles.length);
  grip.userData.gripSource = "fingerRootCentroid";
  hand.add(grip);
  return grip;
}

// The legacy StandFireCrouch track carries a different Biped's translations:
// its thigh is 16.4 cm versus AdvanceFire's 39.5 cm. Low head height was the
// result of shrinking the skeleton, not lying down. Build one corrected clip
// per loaded model from its full-size reference, preserving every limb length.
const PRONE_CLIP_CACHE = new WeakMap();
function FullSizeProneClip(asset, reference) {
  if (PRONE_CLIP_CACHE.has(asset)) return PRONE_CLIP_CACHE.get(asset);
  const root = CloneSkeleton(asset.gltf.scene);
  const pelvis = FindNode(root, asset.record.boneRoles.pelvis);
  const mixer = new THREE.AnimationMixer(root);
  const action = mixer.clipAction(reference).play();
  const times = [], positions = [], rotations = [];
  const legs = ["L", "R"].flatMap((side, index) => {
    const thigh = FindNode(root, asset.record.boneRoles[`thigh${side}`]);
    const calf = FindNode(root, asset.record.boneRoles[`calf${side}`]);
    const foot = FindNode(root, asset.record.boneRoles[`foot${side}`]);
    const toe = foot.children.find(node => /Toe0$/.test(node.name));
    const sign = index === 0 ? 1 : -1;
    return [
      { bone: thigh, child: calf, direction: new THREE.Vector3(sign * .15, -.18, -1).normalize(), values: [] },
      { bone: calf, child: foot, direction: new THREE.Vector3(sign * .10, -.08, -1).normalize(), values: [] },
      { bone: foot, child: toe, direction: new THREE.Vector3(sign * .03, -.7, -.65).normalize(), values: [] },
    ].filter(leg => leg.child);
  });
  for (const leg of legs) leg.base = new THREE.Quaternion();
  const pelvisBasePosition = new THREE.Vector3(), pelvisBaseQuaternion = new THREE.Quaternion();
  const direction = new THREE.Vector3(), start = new THREE.Vector3(), delta = new THREE.Quaternion();
  const worldPosition = new THREE.Vector3(), point = new THREE.Vector3();
  const parentQ = new THREE.Quaternion(), localQ = new THREE.Quaternion();
  // Source faces +Z; lean forward while retaining a small shoulder/head lift.
  const lean = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 1.15);
  const meshes = [];
  root.traverse(node => { if (node.isSkinnedMesh) meshes.push(node); });
  const frames = Math.ceil(reference.duration * 30);
  let bestLift = Infinity, bestTime = 0;
  for (let frame = 0; frame <= frames; frame++) {
    const time = reference.duration * frame / frames;
    mixer.setTime(Math.min(time, reference.duration - 1e-6));
    pelvisBasePosition.copy(pelvis.position); pelvisBaseQuaternion.copy(pelvis.quaternion);
    for (const leg of legs) leg.base.copy(leg.bone.quaternion);
    pelvis.parent.getWorldQuaternion(parentQ);
    localQ.copy(parentQ).invert().multiply(lean).multiply(parentQ);
    pelvis.quaternion.premultiply(localQ);
    pelvis.getWorldPosition(worldPosition); worldPosition.y = .22;
    pelvis.position.copy(pelvis.parent.worldToLocal(worldPosition));
    for (const leg of legs) {
      leg.bone.getWorldPosition(start); leg.child.getWorldPosition(direction);
      direction.sub(start).normalize();
      delta.setFromUnitVectors(direction, leg.direction);
      leg.bone.parent.getWorldQuaternion(parentQ);
      localQ.copy(parentQ).invert().multiply(delta).multiply(parentQ);
      leg.bone.quaternion.premultiply(localQ);
      leg.values.push(...leg.bone.quaternion.toArray());
    }
    root.updateMatrixWorld(true);
    let floor = Infinity;
    for (const mesh of meshes) {
      mesh.skeleton.update();
      for (let vertex = 0; vertex < mesh.geometry.attributes.position.count; vertex++) {
        mesh.getVertexPosition(vertex, point).applyMatrix4(mesh.matrixWorld);
        floor = Math.min(floor, point.y);
      }
    }
    const lift = Math.max(0, .003 - floor);
    if (lift < bestLift) { bestLift = lift; bestTime = time; }
    if (floor < .003) {
      pelvis.getWorldPosition(worldPosition); worldPosition.y += .003 - floor;
      pelvis.position.copy(pelvis.parent.worldToLocal(worldPosition));
    }
    times.push(time); positions.push(...pelvis.position.toArray()); rotations.push(...pelvis.quaternion.toArray());
    // Mixer skips writes when adjacent keys are identical. Restore the sampled
    // pose so our correction cannot accumulate on those constant tracks.
    pelvis.position.copy(pelvisBasePosition); pelvis.quaternion.copy(pelvisBaseQuaternion);
    for (const leg of legs) leg.bone.quaternion.copy(leg.base);
  }
  const prefix = pelvis.name;
  const replaced = new Set([`${prefix}.position`, `${prefix}.quaternion`,
    ...legs.map(leg => `${leg.bone.name}.quaternion`)]);
  const tracks = reference.tracks.filter(track => !replaced.has(track.name)).map(track => track.clone());
  tracks.push(new THREE.VectorKeyframeTrack(`${prefix}.position`, times, positions),
    new THREE.QuaternionKeyframeTrack(`${prefix}.quaternion`, times, rotations));
  for (const leg of legs) tracks.push(new THREE.QuaternionKeyframeTrack(`${leg.bone.name}.quaternion`, times, leg.values));
  // This is a prone holding pose, not the reference's standing footwork loop.
  // Keep the full-size frame with the smallest contact correction so a raised
  // foot or a sweeping arm cannot lift the entire prone soldier on later frames.
  for (const track of tracks) {
    const value = Array.from(track.createInterpolant().evaluate(bestTime));
    track.times = new Float32Array([0, reference.duration]);
    track.values = new Float32Array([...value, ...value]);
  }
  const clip = new THREE.AnimationClip("StandFireCrouch", reference.duration, tracks);
  action.stop(); mixer.uncacheRoot(root);
  PRONE_CLIP_CACHE.set(asset, clip);
  return clip;
}

/** One independently animated, skeleton-cloned soldier. */
export class LugouCharacterRig {
  constructor(asset, { kind, targetHeight, seed, variantIndex, materialLibrary = null, groom = true }) {
    this.useGroom = groom;
    this.asset = asset;
    this.kind = kind;
    this.variantIndex = variantIndex;
    this.modelId = asset.record.id; // Stable animation and saved-scene slot.
    this.appearanceId = asset.record.appearance || this.modelId;
    // Per-model clip libraries are keyed by this id (IJA06 plays IJA02's: same skeleton).
    this.clipModelId = CharacterClipModelId(this.modelId);
    // 一具人七个分件共用一份 Skeleton（见 Script_SkinnedClone 的抬头）。
    this.root = CloneSkinnedRig(asset.gltf.scene);
    this.root.userData.sharedHumanoid = asset.gltf.userData?.sharedHumanoid;
    this.facial = asset.gltf.userData?.facialRig
      ? new CharacterFacialAnimation(this.root, asset.gltf.userData.facialRig, { seed }) : null;
    // Shared speaker head layer (Script_SpeakerHeadLayer); the speaker binder
    // attaches it to rigs that talk or listen, never to anonymous soldiers.
    this.speakerHead = null;
    // Optional authored clip layer ({Restore, Apply}), set by the scene that owns this body.
    this.authoredPose = null;
    this.root.name = `Rigged_${this.appearanceId}`;
    this.root.userData.appearanceId = this.appearanceId;
    this.actor = null;
    this.forcedClip = null;
    this.currentId = null;
    this.currentPlaybackId = null;
    this.currentAction = null;
    this.headVisible = true;
    this.disposed = false;

    const sourceHeight = CharacterScaleHeight(asset.record) || Number(targetHeight) || 1.68;
    this.modelScale = (Number(targetHeight) || sourceHeight) / sourceHeight;
    this.root.scale.setScalar(this.modelScale);
    // 资产正面 +Z → Actor 契约的正面 −Z。写在 root 上（不是 Attach 里）：挂点、
    // 命中体、远景合批烘焙都读世界矩阵，转了 root 它们自己就跟着对；Attach 只补
    // 一个 Y 位移，绕 Y 转不影响它。见上面 MODEL_FORWARD_YAW 的头注。
    this.root.rotation.y = MODEL_FORWARD_YAW;

    this.infantryProps = {};
    for (const role of ["Rifle", "Grenade"]) {
      const source = asset.infantry?.scene.getObjectByName(`Infantry${role}`);
      if (source) {
        const helper = source.clone(false);
        this.root.add(helper); this.infantryProps[role.toLowerCase()] = helper;
      }
    }
    this.infantry = new InfantryAnimationController(this);
    this.deathClipById = new Map(DEATH_COLLAPSE_CLIP_IDS.map(id => [id,
      (asset.death?.animations || []).find(clip => NormalizeName(clip.name).includes(NormalizeName(id))),
    ]).filter(([, clip]) => clip));
    this.deathVariantId = SelectDeathCollapseClipId(seed);
    this.clipById = new Map();
    for (const clip of [...(asset.gltf.animations || []), ...(asset.infantry?.animations || [])]) {
      const normalized = NormalizeName(clip.name);
      // Exact names first: `CrouchFireAlt` contains `CrouchFire`, so a first-substring
      // match silently collapsed every Alt clip onto its shorter sibling.
      const id = IMPORTED_ANIMATION_IDS.find((candidate) => normalized === NormalizeName(candidate))
        || [...IMPORTED_ANIMATION_IDS]
          .sort((a, b) => b.length - a.length)
          .find((candidate) => normalized.includes(NormalizeName(candidate)));
      if (id && !this.clipById.has(id)) this.clipById.set(id, clip);
    }
    if (!this.root.userData.sharedHumanoid && this.clipById.has("StandFireCrouch") && this.clipById.has("AdvanceFire")) {
      this.clipById.set("StandFireCrouch", FullSizeProneClip(asset, this.clipById.get("AdvanceFire")));
    }
    if (asset.proneCrawl && this.root.userData.sharedHumanoid) this.clipById.set("ProneCrawl", asset.proneCrawl);
    this.mixer = new THREE.AnimationMixer(this.root);
    this.infantryPropTracks = new Map((asset.infantry?.animations || []).map(clip => [clip.name,
      clip.tracks.filter(track => /^Infantry(Rifle|Grenade)\./.test(track.name)).map(track => ({
        role: track.name.startsWith("InfantryRifle") ? "rifle" : "grenade",
        property: track.name.split(".").at(-1), sample: track.createInterpolant(),
      }))]));
    this.infantryPropWeight = 0;
    this.bones = {};
    this.hurtTilt = [];            // 上一帧叠的踉跄旋转 {bone, q}，Update 开头先还原
    for (const [role, boneName] of Object.entries(asset.record.boneRoles || {})) {
      const bone = FindNode(this.root, boneName);
      if (bone) this.bones[role] = bone;
    }
    this.locomotion = new ActorLocomotion(this, (HashString(`${seed}|gait`) % 1000) / 1000);
    this.proneContact = new ProneGroundContact(this);
    // 地面脚印（docs/Data_TerrainTrails.md）：登记一下，按渲染后的真实脚骨判着地。Dispose 时注销。
    TerrainTrailSystem.Register(this);
    this.locomotion.profiles = { ...this.locomotion.profiles, ProneCrawl: { duration: PRONE_CRAWL.duration, referenceMps: PRONE_CRAWL.referenceMps } };
    // Rigid carried equipment is parented to its authored bone in the GLB.
    this.sockets = {
      weaponR: FindNode(this.root, "Socket_WeaponR") || this.bones.handR || null,
      weaponL: FindNode(this.root, "Socket_WeaponL") || this.bones.handL || null,
      backBlade: FindNode(this.root, "Socket_BackBlade") || this.bones.chest || null,
      headGear: FindNode(this.root, "Socket_HeadGear") || this.bones.head || null,
    };
    this.grips = {
      weaponR: BuildHandGrip(this.bones.handR, "r", this.sockets.weaponR),
      weaponL: BuildHandGrip(this.bones.handL, "l", this.sockets.weaponL),
    };
    // Socket_HeadGear 是骨尾，不是头盔中心；只拿它的长度作尺，方向由 Head 自己给。
    const headCenter = BuildHeadHitCenter(this.bones.head, this.sockets.headGear);
    this.hitboxNodes = { ...this.bones, headCenter };
    this.meleeAnimation = new MeleeAnimationPlayer(this.root, kind);
    this.hitboxes = CHARACTER_HITBOX_PROFILE.map((definition) => {
      const isNraHead = definition.id === "head" && String(kind).startsWith("nra");
      return {
        ...definition,
        type: isNraHead ? "ellipsoid" : definition.type,
        localRadii: isNraHead ? new THREE.Vector3(
          definition.radius,
          definition.radius,
          definition.radius * definition.nraWidthScale,
        ) : null,
        worldRadii: new THREE.Vector3(),
        worldAxes: {
          x: new THREE.Vector3(),
          y: new THREE.Vector3(),
          z: new THREE.Vector3(),
        },
        center: new THREE.Vector3(),
        start: new THREE.Vector3(),
        end: new THREE.Vector3(),
      };
    });
    const skinnedParts = [];
    this.infantryGroundProbes = [];
    // 人物表面部件按「模型 id × 材质名」查表（Data_Tuning_Materials.CHARACTER_SURFACE_PARTS）：
    // 日军材质名是流水号，按名字分类认不出皮肤与呢子。必须在 ConfigureExternalPbr 之前打标
    // （_UpgradeExternal 读标签决定换不换类）；带脸的皮与基础皮共用同一批材质，打一次即可。
    TagCharacterSurface(this.root, this.modelId);
    this.root.traverse((object) => {
      if (!object.isMesh) return;
      // 枪械稍后才会挂进骨骼插槽；保留这个边界标记，让诊断与测试只审计
      // GLB 人体表面，不能把本来就该有金属度的武器误判为人物材质回归。
      object.userData.characterPbrSurface = true;
      // GLB 材质不能绕过主材质库：glTF 缺省 metalness=1 会把军装/皮肤渲成黑金属，
      // 且没注入的材质在 Debug Rendering 的 BaseColor/粗糙度/金属度/阴影/光照
      // 视图里仍画最终颜色。十套角色材质由加载器缓存共享，ConfigureExternalPbr
      // 内部幂等，只会给同一材质挂一次统一 shader 钩子。
      materialLibrary?.ConfigureExternalPbr?.(object.material, {
        metalness: 0,
        minRoughness: 0.58,
        // 交出网格：军装要换成 MeshPhysicalMaterial 才有绒光（three 的 sheen
        // uniform 只在 isMeshPhysicalMaterial 时上传），换类等于换对象，
        // 拿不到网格就挂不回去。同一份源材质只换一次并被所有网格共用。
        mesh: object,
      });
      // 「半透明 + 双面」在 three 里每次 draw 都拆成背面、正面两趟，每趟还把
      // needsUpdate 置真 —— 等于每帧整套重算着色器参数两次。日军模型脸上那片
      // 44 个三角的 `Material #47`（BLEND + doubleSided）就是这样，活人、尸体层、
      // 远景人群全跟着翻（2026-09-28 战车段：每帧 getProgram 36 → 22、draw −10）。
      // 这么小的面片单趟混合看不出前后序差别；尸体层 / 人群的克隆照抄这一位。
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material?.transparent && material.side === THREE.DoubleSide) material.forceSinglePass = true;
      }
      object.castShadow = true;
      object.receiveShadow = true;
      object.userData.actorOriginalCastShadow = true;
      // 阴影趟：蒙皮分件吃自己那份共用深度材质，别让 three 的 _depthMaterial
      // 在蒙皮件与静态件之间来回翻（见 Script_ShadowDepth 的抬头）。
      AttachShadowDepth(object);
      if (object.isSkinnedMesh) {
        const indices = object.geometry.attributes.skinIndex, weights = object.geometry.attributes.skinWeight;
        const vertices = [];
        for (let i = 0; i < indices.count; i++) {
          let influence = 0;
          for (let k = 0; k < 4; k++) {
            const bone = object.skeleton.bones[indices.getComponent(i, k)];
            if (/Thigh|Calf|Foot|Toe/.test(bone?.name || "")) influence += weights.getComponent(i, k);
          }
          if (influence > .5) vertices.push(i);
        }
        this.infantryGroundProbes.push({ mesh: object, vertices });
        const triangles = (object.geometry.index?.count
          || object.geometry.attributes.position?.count || 0) / 3;
        skinnedParts.push({ object, triangles });
      }
    });
    ApplyNraUniform(this.root, NraUniformPalette(kind, variantIndex));
    const silhouettePart = skinnedParts.reduce((best, part) =>
      (!best || part.triangles > best.triangles ? part : best), null);
    for (const part of skinnedParts) {
      if (part !== silhouettePart) {
        part.object.userData.normalDepthMaxDistance = NORMAL_DEPTH_DETAIL_MAX_DISTANCE;
      }
    }
    // 出厂姿势按语义取，不按 clip 名取：`RifleIdle` 的名字写着「持枪待机」，
    // 里面却是单膝跪地（见 POSE_CLIPS 头注）。
    this.Play(POSE_CLIPS.standIdle, 0);
    // Stable idle phase: the five source models do not breathe in lockstep.
    // （这个相位以前还要在 Attach 里存下来再放回去，因为那时的贴地标定会临时
    // 拨动 mixer；离线贴地之后 Attach 不再碰时间轴，存不存都一样，就不存了。）
    this.mixer.setTime((HashString(`${seed}|phase`) % 1000) / 1000);
    ShareSkinnedCullSphere(this.root, skinnedParts.map((part) => part.object));
  }

  Attach(actor) {
    this.actor = actor;
    actor.body.add(this.root);
    const resource = this.asset.groom;
    if (!this.hair && this.useGroom && resource && actor.factory?.view?.camera) {
      const anchors = {};
      for (const [name, binding] of Object.entries(resource.anchors)) {
        const bone = new THREE.Bone();
        bone.name = name;
        bone.matrixAutoUpdate = false;
        bone.matrix.fromArray(binding.matrix);
        this.root.getObjectByName(binding.parent).add(bone);
        anchors[name] = bone;
      }
      this.hair = new HairGroom(resource.groom, { atlas: resource.atlas, boneRoot: this.root, lightRig: actor.factory.view.lightRig });
      anchors.Head.add(this.hair.root);
    }
    this.attachBodyY = actor.body.position.y;
    // The offline bake recentres the complete skinned model and grounds every
    // animation frame against the actual deformed mesh.  A Biped Foot node is an
    // ankle pivot, not a sole marker; aligning that bone to Y=0 buried both boots.
    // The rig is parented below Actor.body, whose pivot is deliberately at hip
    // height for ragdoll rotation.  Cancel that parent translation so the GLB's
    // audited ground origin still coincides with Actor.root; do not infer another
    // offset from an ankle-height foot bone.
    //
    // 【2026-08-29 合并记录】这里曾经有一版「在站姿参考帧上量最低那只脚」的
    // 运行时标定（本分支加的，配一个 FLOOR_CALIBRATION_TIME 常数）。Biped 的 Foot
    // 是**脚踝枢轴**不是鞋底，把它对到 Y=0 等于把每个人往下压约 0.115 m，靴子直接
    // 埋进地里；而离线烘焙已经逐帧对着变形后的网格摆好了每条 clip 的接触面
    // （清单逐动作记 pelvisHeightMeters / maxGroundPenetrationMeters），运行时再按
    // 脚踝补一次就是双重矫正。整段删掉，只保留抵消父节点胯高这一项。
    // CharacterModelTest 有一条反向断言看着它。
    this.root.position.set(0, -actor.body.position.y, 0);
    actor.root.updateWorldMatrix(true, true);
    return this;
  }

  /** Reset death pose state cleanly so a non-dismembered character rig can be reused in-place. */
  ClearDeathPose() {
    this.deathClipState = null; this.deathPose = null; this.deathDuration = 0;
    this.deathFloorLift = undefined; this.deathContactRotation = null;
    this.deathSettlePoints = null; this.deathSettleCalls = 0; this.deathSettleT = NaN;
    this.root.position.set(0, -(this.attachBodyY ?? this.actor?.body?.position?.y ?? 0), 0);
    this.root.rotation.set(0, MODEL_FORWARD_YAW, 0);
    this.infantryFloorOffset = 0;
    this.mixer.stopAllAction();
    this.currentAction = null; this.currentId = null; this.currentPlaybackId = null;
    this.meleeAnimation?.Restore();
    this.hitReaction?.Restore();
    this.hitReaction?.Reset?.();
    this.locomotion.Restore(); this.locomotion.ResetContacts();
    this.Play(POSE_CLIPS.standIdle);
  }

  /**
   * @param {{id:string, clip?:THREE.AnimationClip|null, playbackRate?:number}|null} choice
   *   方向死亡选择（Script_HitReactionLayer.ChooseHitDeath）：致死命中按冲量方向与部位挑的倒地动作。
   *   clip 给了就播它（BlenderMCP 物理仿真库，按 playbackRate 实时播）；只给 id 就取这个人自己的 Kimodo A–D。
   *   startS：从 clip 的这一秒开始播（跳过仿真里「中弹后还站着」的前段，Crumple2），倒地时长相应变短。
   *   不给（剧本直杀、开场分镜、调试 Sever）= 老路：按 seed 抽 A–D，速率 DEATH_COLLAPSE_PLAYBACK_RATE。
   */
  BeginDeathPose(choice = null) {
    if (this.deathClipState || this.deathPose) return this.deathDuration || .8;
    this.locomotion.Restore(); this.locomotion.ResetContacts();
    this.infantry.Cancel(); this.meleeAnimation?.Restore();
    this.root.position.y -= this.infantryFloorOffset || 0;
    this.infantryFloorOffset = 0;
    this.deathFloorLift = undefined; this.deathContactRotation = null; this.deathSettlePoints = null; this.deathSettleCalls = 0; this.deathSettleT = NaN;
    this.deathGroundProbes = [];
    this.root.traverse(mesh => {
      if (mesh.isMesh && mesh.userData.characterPbrSurface) this.deathGroundProbes.push(mesh);
    });
    let deathClip = this.deathClipById.get(this.deathVariantId), deathRate = DEATH_COLLAPSE_PLAYBACK_RATE, deathStart = 0;
    if (choice?.id) {
      const chosen = choice.clip || this.deathClipById.get(choice.id);
      if (chosen) {
        deathClip = chosen; this.deathVariantId = choice.id;
        deathRate = choice.playbackRate || (choice.clip ? 1 : DEATH_COLLAPSE_PLAYBACK_RATE);
        deathStart = THREE.MathUtils.clamp(Number(choice.startS) || 0, 0, chosen.duration * .5);
      }
    }
    if (deathClip) {
      const previous = this.currentAction;
      const action = this.mixer.clipAction(deathClip);
      action.enabled = true;
      action.reset().setEffectiveWeight(1).setEffectiveTimeScale(deathRate);
      action.clampWhenFinished = true;
      action.setLoop(THREE.LoopOnce, 1).play();
      action.time = deathStart;
      if (previous && previous !== action && previous.isScheduled()) {
        previous.crossFadeTo(action, DEATH_COLLAPSE_BLEND_SECONDS, false);
      } else if (previous && previous !== action) previous.stop();
      this.currentAction = action;
      this.currentId = this.deathVariantId;
      this.currentPlaybackId = this.deathVariantId;
      this.deathDuration = (deathClip.duration - deathStart) / deathRate;
      this.deathClipState = { action, clip: deathClip, lastSample: 0, startS: deathStart };
      return this.deathDuration;
    }
    const nodes = [];
    this.root.traverse(node => {
      if (node.isBone) nodes.push({ node, startPosition: node.position.clone(),
        startQuaternion: node.quaternion.clone(), startScale: node.scale.clone() });
    });
    this.mixer.stopAllAction();
    const reference = this.mixer.clipAction(this.clipById.get(DEATH_POSE.referenceClip));
    reference.reset().play(); reference.time = DEATH_POSE.referenceTime;
    this.mixer.update(0);
    this.root.updateWorldMatrix(true, true);
    const rootQ = this.root.getWorldQuaternion(new THREE.Quaternion());
    const rootInverse = rootQ.clone().invert();
    // NRA imports use Bip002, IJA uses Bip001; the anatomical bone names are shared.
    const DeathBoneKey = name => NormalizeName(name).replace(/^bip\d+/, "bip");
    const authored = new Map(Object.entries(DEATH_POSE.worldRotationDeltas).map(([name, q]) => [DeathBoneKey(name), q]));
    const targets = new Map(nodes.map(({ node }) => {
      const delta = new THREE.Quaternion().fromArray(authored.get(DeathBoneKey(node.name)) || [0, 0, 0, 1]);
      delta.premultiply(rootQ).multiply(rootInverse);
      return [node, node.getWorldQuaternion(new THREE.Quaternion()).premultiply(delta)];
    }));
    for (const item of nodes) {
      const { node } = item;
      item.position = node.position.clone(); item.scale = node.scale.clone();
      const parentQ = targets.get(node.parent) || node.parent.getWorldQuaternion(new THREE.Quaternion());
      item.quaternion = parentQ.clone().invert().multiply(targets.get(node));
    }
    this.mixer.stopAllAction();
    for (const item of nodes) {
      item.node.position.copy(item.startPosition); item.node.quaternion.copy(item.startQuaternion);
      item.node.scale.copy(item.startScale);
    }
    this.deathPose = nodes;
    this.deathDuration = .8;
    return this.deathDuration;
  }

  PoseDeath(t) {
    // The face goes slack with the body (DeadSlack), then holds still.
    this.facial?.Update(0, { dead: true, deathBlend: t });
    if (!this.deathClipState && !this.deathPose) return;
    if (this.deathClipState) {
      // Drive the mixer forward by the normalized delta. AnimationMixer.setTime
      // is not idempotent for an action whose scheduled start has already fired:
      // repeating setTime at t=1 can evaluate that action back at time zero.
      // Staying just inside LoopOnce's end and applying only forward deltas makes
      // every later corpse tick a true zero-delta held terminal pose.
      const sample = Math.min(t, 1 - 1e-6);
      const previousSample = this.deathClipState.lastSample;
      if (sample >= previousSample) this.mixer.update((sample - previousSample) * this.deathDuration);
      else {
        const start = this.deathClipState.startS || 0;
        this.deathClipState.action.time = start + sample * (this.deathClipState.clip.duration - start);
        this.mixer.update(0);
      }
      this.deathClipState.lastSample = sample;
    } else {
      const blend = THREE.MathUtils.smoothstep(t, 0, .85);
      for (const item of this.deathPose) {
        item.node.position.lerpVectors(item.startPosition, item.position, blend);
        item.node.quaternion.slerpQuaternions(item.startQuaternion, item.quaternion, blend);
        item.node.scale.lerpVectors(item.startScale, item.scale, blend);
      }
    }
    const rootQ = this.actor.root.getWorldQuaternion(new THREE.Quaternion());
    const point = new THREE.Vector3(), start = new THREE.Vector3();
    const parentQ = new THREE.Quaternion(), swing = new THREE.Quaternion();
    if (!this.deathClipState) {
      // The legacy fallback has one endpoint, so add a small relaxed ankle roll.
      const ankleBlend = THREE.MathUtils.smoothstep(t, DEATH_CONTACT.ankleStart, DEATH_CONTACT.poseEnd);
      for (const [side, sign] of [["L", -1], ["R", 1]]) {
        const foot = this.bones[`foot${side}`];
        const toe = foot?.children.find(node => /Toe0$/.test(node.name));
        if (!toe) continue;
        foot.getWorldPosition(start); toe.getWorldPosition(point).sub(start).normalize();
        const target = new THREE.Vector3(sign * DEATH_CONTACT.footOutward, 0,
          this.actor.ragdollState.forward * DEATH_CONTACT.footAlongBody).normalize().applyQuaternion(rootQ);
        swing.setFromUnitVectors(point, target);
        foot.parent.getWorldQuaternion(parentQ);
        swing.premultiply(parentQ.clone().invert()).multiply(parentQ);
        swing.slerpQuaternions(new THREE.Quaternion(), swing.clone(), ankleBlend);
        foot.quaternion.premultiply(swing);
      }
    }
    const settle = THREE.MathUtils.smoothstep(t, DEATH_CONTACT.poseEnd, 1);
    if (t === 1 && this.deathFloorLift !== undefined) {
      this.actor.body.quaternion.premultiply(this.deathContactRotation);
      this.actor.body.position.y += this.deathFloorLift; return;
    }
    // Ground against visible skin, in Actor.root's fitted terrain plane, not ankle pivots.
    this.root.updateWorldMatrix(true, false); this.root.updateMatrixWorld(true);
    const inverse = this.actor.root.matrixWorld.clone().invert();
    const transform = new THREE.Matrix4();
    let points = [], floor = Infinity;
    // Between the support search and the final pose a settling corpse re-skins only every settleRescanCalls-th call
    // (DEATH_CONTACT.settleRescanCalls); the calls between reuse its last skinned points under this call's tilt.
    // A call at the very t of the last skinning (a zero-delta frame: StepFrames(n, 0), a frozen terminal screen) reuses them
    // too -- same clip sample, same points, the same floor bit for bit -- and does not count toward the rescan cadence
    // (2026-10-12 R4-Perf: three corpses mid-settle in a frozen 02 Charge frame re-skinned ~6k vertices every third frame).
    const reuse = t >= DEATH_CONTACT.poseEnd && t < 1 && this.deathContactRotation && this.deathSettlePoints
      && (t === this.deathSettleT || (this.deathSettleCalls = (this.deathSettleCalls || 0) + 1) % DEATH_CONTACT.settleRescanCalls !== 0);
    if (reuse) points = this.deathSettlePoints;
    else for (const mesh of this.deathGroundProbes) {
      if (!mesh.visible) continue;
      mesh.skeleton?.update(); transform.multiplyMatrices(inverse, mesh.matrixWorld);
      const read = SkinnedVertexReader(mesh);
      // Gore removes triangles from the index while retaining the shared vertex buffer.
      // Only drawn vertices can support the body; a removed boot must not lift the torso.
      const indices = mesh.geometry.index;
      const count = indices?.count ?? mesh.geometry.attributes.position.count;
      const settling = t >= DEATH_CONTACT.poseEnd;
      // Settling reads every drawn vertex. Walking the index visits each one about six times (once per triangle that
      // uses it) and CPU-skins it every time; DrawnVertices lists each drawn vertex once, in first-use order, so the
      // minimum, the support cells and the floor come out exactly as before (2026-10-12: five men dying in the same
      // second of the 02 charge spent 40-80 ms a frame here).
      const drawn = settling && indices ? DrawnVertices(mesh.geometry) : null;
      if (drawn) {
        for (let k = 0; k < drawn.length; k += 1) {
          read(drawn[k], point).applyMatrix4(transform);
          floor = Math.min(floor, point.y);
          points.push(point.clone().sub(this.actor.body.position));
        }
        continue;
      }
      const stride = settling ? 1 : Math.max(1, Math.floor(count / 256));
      for (let offset = 0; offset < count; offset += stride) {
        const index = indices ? indices.getX(offset) : offset;
        read(index, point).applyMatrix4(transform);
        floor = Math.min(floor, point.y);
        if (settling) points.push(point.clone().sub(this.actor.body.position));
      }
    }
    if (!reuse && t >= DEATH_CONTACT.poseEnd) { this.deathSettlePoints = t < 1 ? points : null; this.deathSettleT = t; }
    if (points.length) {
      if (!this.deathContactRotation) {
        // One bounded support search per corpse. Minimise the mass centre height,
        // not just the lowest vertex: toes or a backpack alone cannot balance a body.
        const cells = new Map();
        for (const p of points) {
          const key = `${Math.floor(p.x / DEATH_CONTACT.sampleCellM)},${Math.floor(p.z / DEATH_CONTACT.sampleCellM)}`;
          if (!cells.has(key) || cells.get(key).y > p.y) cells.set(key, p);
        }
        const center = this.bones.pelvis.getWorldPosition(new THREE.Vector3())
          .lerp(this.bones.chest.getWorldPosition(new THREE.Vector3()), .4)
          .applyMatrix4(inverse).sub(this.actor.body.position);
        const rotation = new THREE.Quaternion(), euler = new THREE.Euler();
        const Potential = (pitch, roll) => {
          rotation.setFromEuler(euler.set(pitch, 0, roll, "YXZ"));
          let low = Infinity;
          for (const p of cells.values()) low = Math.min(low, point.copy(p).applyQuaternion(rotation).y);
          return point.copy(center).applyQuaternion(rotation).y - low;
        };
        let pitch = 0, roll = 0, energy = Potential(0, 0);
        for (const step of DEATH_CONTACT.angleStepsRad) {
          const startPitch = pitch, startRoll = roll;
          for (const dx of [-step, 0, step]) for (const dz of [-step, 0, step]) {
            const px = startPitch + dx, rz = startRoll + dz;
            if (Math.abs(px) > DEATH_CONTACT.maxTiltRad || Math.abs(rz) > DEATH_CONTACT.maxTiltRad) continue;
            const next = Potential(px, rz);
            if (next < energy - 1e-6) { pitch = px; roll = rz; energy = next; }
          }
        }
        this.deathContactRotation = new THREE.Quaternion().setFromEuler(euler.set(pitch, 0, roll, "YXZ"));
      }
      swing.slerpQuaternions(new THREE.Quaternion(), this.deathContactRotation, settle);
      this.actor.body.quaternion.premultiply(swing);
      floor = Infinity;
      for (const p of points) floor = Math.min(floor,
        point.copy(p).applyQuaternion(swing).y + this.actor.body.position.y);
    }
    if (Number.isFinite(floor)) {
      const lift = (DEATH_CONTACT.clearanceM - floor) * THREE.MathUtils.smoothstep(t, 0, .2);
      this.actor.body.position.y += lift;
      if (t === 1) this.deathFloorLift = lift;
    }
  }

  Play(id, fadeSeconds = 0.12) {
    const playbackId = ResolveLugouPlaybackClipId(id);
    const clip = this.clipById.get(playbackId)
      || this.clipById.get(POSE_CLIPS.standIdle)
      || this.clipById.values().next().value;
    if (!clip) return this;
    // 蹲姿待机/开火共用一个有效 clip，不能把同一个 AnimationAction 与自己交叉淡入。
    if (this.currentAction?.isScheduled() && this.currentPlaybackId === playbackId) {
      this.currentId = id; return this;
    }
    const next = this.mixer.clipAction(clip);
    next.enabled = true;
    const once = INFANTRY_ONCE_IDS.includes(playbackId);
    next.reset().setEffectiveWeight(1).setEffectiveTimeScale(1);
    next.clampWhenFinished = once;
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity).play();
    this.locomotion?.StartAction(next, id, this.currentAction, this.currentId);
    if ((playbackId === "KneelToStand" && this.currentId === "StandToKneel")
        || (playbackId === "StandToKneel" && this.currentId === "KneelToStand")) {
      next.time = (1 - this.currentAction.time / this.currentAction.getClip().duration) * clip.duration;
    }
    if (this.currentAction && fadeSeconds > 0) this.currentAction.crossFadeTo(next, fadeSeconds, false);
    else if (this.currentAction) this.currentAction.stop();
    this.currentAction = next;
    this.currentId = id;
    this.currentPlaybackId = playbackId;
    return this;
  }

  ForceClip(id) {
    const forced = IMPORTED_ANIMATION_IDS.includes(id) ? id : null;
    if (forced === this.forcedClip) return this;
    this.forcedClip = forced;
    this.infantry.Cancel();
    if (this.forcedClip) {
      if (this.currentId === id && INFANTRY_ONCE_IDS.includes(id)) {
        this.currentAction?.stop(); this.currentAction = null;
      }
      this.Play(this.forcedClip, 0.08);
    }
    return this;
  }

  /**
   * 状态 → clip。**优先级是身体先，手势后**：
   *   躺 ＞ 跪/蹲 ＞ 手上的活（伸手/投弹/白刃/望远镜）＞ 走跑 ＞ 站着待着。
   *
   * 【为什么这个次序是硬的】手势那一档只有站姿素材。原来它排在 prone/crouch
   * 前面，于是「跪着给伤员包扎」「躺在门板上」的人只要带一点 reach 就被换成
   * 站姿挥臂 —— 救护所里三个 prone:1 的伤员全站起来举着手。姿态决定骨架，
   * 手势只能在**姿态允许的范围内**表达；没有对应姿态的手势素材时，宁可不做
   * 手势，也不许把人拉站起来。
   */
  _ActionForState(state) {
    if (this.forcedClip) return this.forcedClip;
    const moving = (Number.isFinite(state.moveSpeedMps) ? state.moveSpeedMps
      : (state.moveSpeed || 0) * ACTOR_LOCOMOTION.normalizedMps) > ACTOR_LOCOMOTION.movingMps;
    const weaponId = this.actor?.weaponId || "";
    const lifePose = state.lifePose && typeof state.lifePose === "object" ? state.lifePose : state;
    if ((lifePose.sit || 0) > 0.35 || (lifePose.watch || 0) > 0.35) return POSE_CLIPS.sit;
    if ((lifePose.cleanRifle || 0) > 0.35 || (lifePose.checkAmmo || 0) > 0.35) return POSE_CLIPS.tend;
    // 抬担架决定整具骨架（双手都钉在杆上），排在开火/姿态之前：担架员不开火、
    // 不卧倒 —— 中弹走的是 Actor 的死亡链，不经过这里。停着不放手，原地踏步
    // 比松手立正好看（担架还在两人手里）。
    // Travelling bearers walk on the measured cycle below the pelvis (Script_LayeredGait).
    if (state.carryRole === "front") return LayeredGaitId(this, POSE_CLIPS.carryFront, moving);
    if (state.carryRole === "rear") return LayeredGaitId(this, POSE_CLIPS.carryRear, moving);
    const prone = (state.prone || 0) > 0.45;
    const low = !prone && ((state.crouch || 0) > 0.35 || (state.kneel || 0) > 0.35);
    const infantryAllowed = this.CanPlayInfantry() && !state.meleeCombat
      && !(state.melee > .08 || state.binoculars > .08 || state.reach > .08)
      && !(state.woundedWalk > .5) && !state.dead && !this.actor?.ragdollState && state.grounded !== false;
    if (!prone && infantryAllowed) {
      const selected = this.infantry.Select(low, moving || (low && (state.moveSpeed || 0) > .10));
      if (selected) return selected;
    } else this.infantry.Cancel();
    if (prone && moving && this.clipById.has("ProneCrawl")) return "ProneCrawl";
    if (state.firing) {
      if (this.actor?.weaponData?.kind === "pistol") return POSE_CLIPS.pistolFire;
      // 机枪手无论卧倒还是蹲着都走机枪那一段（它自带的就是低姿），
      // 这一条比姿态优先 —— 换成匍匐据枪，手里那挺枪就飞了。
      if (this.actor?.weaponData?.rpm) return POSE_CLIPS.machineGunFire;
      // The live arm/weapon aim layer handles rifle fire above the moving legs.
      if (moving && !prone && !low) return POSE_CLIPS.run;
      if (prone) return POSE_CLIPS.proneFire;
      if (low) return POSE_CLIPS.crouchFire;
      return POSE_CLIPS.standFire;
    }
    if (prone) return POSE_CLIPS.proneFire;
    // Crouched and travelling without the rifle infantry library (a Type 11 / ZB26 gunner, a hand
    // gesture): the idle kneel would glide across the ground. Walk crouched on the shared-skeleton
    // clip when it is installed (Script_AllyGait); its clock follows the actual travel like any gait.
    if (low) return moving && this.clipById.has(CROUCH_WALK_CLIP) ? CROUCH_WALK_CLIP : POSE_CLIPS.crouchIdle;
    if (state.throwing > 0.08 || state.melee > 0.08 || state.binoculars > 0.08 || state.reach > 0.08) {
      return POSE_CLIPS.standReach;
    }
    // 轻伤员：走动时跛行；站定回普通站姿（跛行是步态素材，原地播像踏步）。
    if ((state.woundedWalk || 0) > 0.5 && moving) return LayeredGaitId(this, POSE_CLIPS.woundedWalk, true);
    if (moving) return POSE_CLIPS.run;
    return POSE_CLIPS.standIdle;
  }

  CanPlayInfantry() {
    return !!this.asset.infantry && ["ZhongZheng", "Type38", "HanYang"].includes(this.actor?.weaponId);
  }

  _SampleInfantryProps() {
    let total = 0;
    for (const id of INFANTRY_ANIMATION_IDS) {
      const clip = this.clipById.get(id);
      const action = clip && this.mixer.existingAction(clip);
      const weight = action?.isScheduled() ? action.getEffectiveWeight() : 0;
      if (!(weight > 0)) continue;
      const alpha = weight / (total + weight);
      for (const track of this.infantryPropTracks.get(id) || []) {
        const helper = this.infantryProps[track.role], value = track.sample.evaluate(action.time);
        if (track.property === "quaternion") {
          WORLD_QUATERNION.fromArray(value);
          if (!total) helper.quaternion.copy(WORLD_QUATERNION);
          else helper.quaternion.slerp(WORLD_QUATERNION, alpha);
        } else {
          WORLD_SCALE.fromArray(value);
          if (!total) helper[track.property].copy(WORLD_SCALE);
          else helper[track.property].lerp(WORLD_SCALE, alpha);
        }
      }
      total += weight;
    }
    this.infantryPropWeight = Math.min(1, total);
  }

  _GroundInfantryBlend(state) {
    if (state.dead || this.actor?.ragdollState || state.meleeCombat) return;
    const weight = this.currentAction.getEffectiveWeight();
    const standing = this.CanPlayInfantry() && this.currentId === POSE_CLIPS.standIdle && weight >= .99999;
    if (standing) {
      const curve = this.asset.infantry.scene.userData.infantryStandFloor;
      if (!curve) return;
      const at = this.currentAction.time * curve.fps, lo = Math.min(Math.floor(at), curve.values.length - 1);
      const hi = Math.min(lo + 1, curve.values.length - 1);
      const floor = curve.values[lo] + (curve.values[hi] - curve.values[lo]) * (at - lo);
      this.infantryFloorOffset = Math.max(0, .003 - floor) * this.modelScale;
      this.root.position.y += this.infantryFloorOffset;
      return;
    }
    if (!(this.infantryPropWeight > 0) || weight >= .99999) return;
    // 【2026-09-08 帧成本】`updateWorldMatrix(true, true)` 的第二个 true 会把整棵
    // 人物子树（约 137 个节点，其中 60 多根骨头）递归重算一遍，而紧跟着的
    // `updateMatrixWorld(true)` 又强制重算了同一棵树 —— **同一帧里两趟全量矩阵**。
    // 第一关车厢内 22 个近景人物同时走这条混合分支，CDP 采样里
    // `updateWorldMatrix` 自身 6.6 ms/帧 + `multiplyMatrices` 3.6 ms/帧，是整帧
    // 最大的单项。这里只保留「往上更新父链」（第二个参数给 false）：子树由
    // 下面那句 force 的 updateMatrixWorld 负责，最终矩阵逐比特相同，少走一趟。
    this.root.updateWorldMatrix(true, false);
    // SkinnedMesh refreshes bindMatrixInverse in updateMatrixWorld, not updateWorldMatrix.
    // CPU contact sampling must use this frame's bind inverse, just as the renderer does.
    this.root.updateMatrixWorld(true);
    const inverse = GROUND_BLEND_INVERSE.copy(this.root.matrixWorld).invert();
    const point = GROUND_BLEND_POINT, transform = GROUND_BLEND_TRANSFORM;
    let floor = Infinity;
    for (const { mesh, vertices } of this.infantryGroundProbes) {
      mesh.skeleton.update(); transform.multiplyMatrices(inverse, mesh.matrixWorld);
      // A crossfade samples thousands of leg vertices against one fixed pose.
      // Reuse the exact Float64 bone products, as the death-grounding path does,
      // instead of multiplying the same bone/inverse for every vertex influence.
      const read = SkinnedVertexReader(mesh);
      for (const index of vertices) {
        read(index, point).applyMatrix4(transform);
        floor = Math.min(floor, point.y);
      }
    }
    // Local-rotation crossfades can intersect the floor although both baked clips are grounded.
    // Correct only those few blended frames, against visible leg surfaces, never ankle pivots.
    this.infantryFloorOffset = Math.max(0, .003 - floor) * this.modelScale;
    this.root.position.y += this.infantryFloorOffset;
  }

  Update(dt, state = {}) {
    if (this.disposed) return;
    // Authored clip layer (06 casualty collection, Script_CollectionCareAnimation): put back the bones it
    // wrote last frame before the mixer samples, write this frame's pose after the body and before the
    // speaker head layer / face (the head still turns to the listener, the mouth still moves).
    this.authoredPose?.Restore();
    this.locomotion.Restore();
    state = this.locomotion.Sample(dt, state);
    // 受击弹簧层的偏移一般由 Actor.Update 开头还原过了；这里是 rig 被别处直接驱动时的保险（幂等）。
    this.hitReaction?.Restore();
    this._RestoreHurtTilt();
    this.root.position.y -= this.infantryFloorOffset || 0;
    this.infantryFloorOffset = 0;
    this.meleeAnimation?.Restore();
    this.infantry.BeginFrame(state);
    const previousId = this.currentId, previousTime = this.currentAction?.time || 0;
    const nextId = this._ActionForState(state);
    this.Play(nextId);
    this.locomotion.Drive(dt, state);
    this.mixer.update(Math.max(0, dt));
    // Missing prop tracks in the legacy clips must not fade a rifle towards the scene origin.
    // Sample the authored prop poses at normalized weights; Actor blends with its live hand grip.
    this._SampleInfantryProps();
    this.infantry.AfterUpdate(previousId, previousTime);
    this.meleeAnimation?.Apply(state.meleeCombat);
    this._AlignBayonetFacing(state.meleeCombat);
    this._GroundInfantryBlend(state);
    this.locomotion.Apply(dt, state);
    // 中弹踉跄：程序化 body 那套「胸后仰 / 头后甩」在有蒙皮骨架时不可见（body 被复位），
    // 所以在 mixer 之后给胸/颈叠一记世界轴旋转；下一帧开头 _RestoreHurtTilt 先还原，
    // 没有旋转轨道的骨头也不会越叠越歪。
    const hurt = Math.min(1, Math.max(0, state.hurt || 0));
    // 有受击弹簧层时固定方向的旧后仰不再画（hurtPose 仍给 AI 逻辑用：压制、队形判据都读它）。
    if (hurt > 0.001 && !this.hitReaction?.enabled) this._ApplyHurtTilt(hurt, state.elapsed ?? 0);
    // First-person cutscenes place the camera at the eye socket.  The source is
    // one combined SkinnedMesh, so there is no detachable head object; collapse
    // the head bone after mixer evaluation instead.  Doing it before mixer.update
    // would be overwritten by the clip's sampled scale track on the same frame.
    this.authoredPose?.Apply(dt, state);
    if (!this.headVisible && this.bones.head) this.bones.head.scale.setScalar(0.001);
    this.speakerHead?.Apply(dt, state);
    this.facial?.Update(dt, state);
    if (this.hair && this.headVisible && this.root.visible && this.hair.root.visible) {
      const view = this.actor.factory.view;
      this.hair.maxLod = HAIR_QUALITY[this.actor.quality];
      this.hair.Update(dt, view.camera, view.renderer);
    }
  }

  /** The captured side-on thrust looks across the rifle; face the committed attack instead. */
  _AlignBayonetFacing(pose) {
    const current = IsBayonetThrust(pose), previous = IsBayonetThrust(pose?.transition?.from);
    const mix = pose?.transition?.mix ?? 1;
    const weight = current ? (previous ? 1 : mix) : (previous ? 1 - mix : 0);
    const head = this.bones.head;
    if (!weight || !this.meleeAnimation?.applied || !head) return;
    const bind = this.meleeAnimation?.bones.find(record => record.part === "Head");
    if (!bind) return;
    // Measure face direction from the original +Z bind, independently of the
    // source clip's hip heading. Rotate only Head (the Biped clavicles are
    // children of Neck): hands, rifle and feet
    // retain their recovered transforms and the shared melee hit sweep stays intact.
    MELEE_FACE_Q.copy(bind.rotation).invert();
    MELEE_FACE_FORWARD.set(0, 0, 1).applyQuaternion(MELEE_FACE_Q);
    head.getWorldQuaternion(MELEE_FACE_Q);
    MELEE_FACE_FORWARD.applyQuaternion(MELEE_FACE_Q);
    this.root.getWorldQuaternion(MELEE_FACE_Q);
    const yaw = pose.weaponYawOffset || 0;
    MELEE_FACE_TARGET.set(Math.sin(yaw), 0, Math.cos(yaw)).applyQuaternion(MELEE_FACE_Q);
    const angle = Math.atan2(
      MELEE_FACE_FORWARD.z * MELEE_FACE_TARGET.x - MELEE_FACE_FORWARD.x * MELEE_FACE_TARGET.z,
      MELEE_FACE_FORWARD.x * MELEE_FACE_TARGET.x + MELEE_FACE_FORWARD.z * MELEE_FACE_TARGET.z);
    this._TiltBone(head, MELEE_FACE_UP, angle * weight);
    head.updateWorldMatrix(false, true);
  }

  _ApplyHurtTilt(hurt, elapsed) {
    const chest = this.bones.chest || this.bones.spine || null;
    const neck = this.bones.neck || this.bones.head || null;
    if (!chest && !neck) return;
    // 轴取**演员**的朝向（Actor.root 局部 -Z 是正面、+X 是右手），不取 GLB 根 —— 资产正面 +Z，
    // 桥接层在下面转了 180°，拿它的 +X 当右手会把「后仰」做成「前扑」。
    const facing = this.actor?.root || this.root;
    facing.getWorldQuaternion(HURT_ROOT_Q);
    HURT_RIGHT.set(1, 0, 0).applyQuaternion(HURT_ROOT_Q);
    HURT_FWD.set(0, 0, -1).applyQuaternion(HURT_ROOT_Q);
    const shake = Math.sin(elapsed * 26) * hurt;
    if (chest) {
      this._TiltBone(chest, HURT_RIGHT, 0.34 * hurt);      // 上身被顶得后仰
      this._TiltBone(chest, HURT_FWD, 0.16 * shake);       // 左右抖
    }
    if (neck) this._TiltBone(neck, HURT_RIGHT, 0.20 * hurt);   // 头往后甩
  }

  /** 绕世界轴旋转一根骨头：q' = (P^-1 R P) q，P 是父节点的世界旋转。记下原值供还原。 */
  _TiltBone(bone, axisWorld, angle) {
    if (!bone.parent || !(Math.abs(angle) > 1e-6)) return;
    bone.parent.getWorldQuaternion(HURT_PARENT_Q);
    HURT_LOCAL_AXIS.copy(axisWorld).applyQuaternion(HURT_PARENT_Q.invert()).normalize();
    HURT_R.setFromAxisAngle(HURT_LOCAL_AXIS, angle);
    this.hurtTilt.push({ bone, q: bone.quaternion.clone() });
    bone.quaternion.premultiply(HURT_R);
  }

  /** 倒序还原（同一根骨头可能叠了两次）。 */
  _RestoreHurtTilt() {
    for (let i = this.hurtTilt.length - 1; i >= 0; i -= 1) {
      const e = this.hurtTilt[i];
      e.bone.quaternion.copy(e.q);
    }
    this.hurtTilt.length = 0;
  }

  SetHeadVisible(visible) {
    const head = this.bones.head;
    this.headVisible = !!visible;
    if (head) head.scale.setScalar(this.headVisible ? 1 : 0.001);
    return this;
  }

  Socket(role) {
    return this.sockets[role] || null;
  }

  Grip(role) {
    return this.grips[role] || this.Socket(role);
  }

  GetHitboxes() {
    this.root.updateWorldMatrix(true, true);
    // 判定半径要随 **实际渲染根节点** 缩放。旧实现拿 Actor 的名义身高除以
    // 1.68；但十个 GLB 的源身高不同，且 root 已按各自 sourceHeight 缩过一次，
    // 这会让同一套代理和看见的模型差到数厘米。世界缩放同时覆盖 cutscene 父节点。
    const scale = this.root.getWorldScale(WORLD_SCALE).y || 1;
    const active = [];
    for (const shape of this.hitboxes) {
      if (this.severedHitboxes?.has(shape.id)) continue;
      shape.worldRadius = shape.radius * scale;
      if (shape.type === "sphere" || shape.type === "ellipsoid") {
        const node = this.hitboxNodes[shape.role];
        if (!node) continue;
        node.getWorldPosition(shape.center);
        if (shape.type === "ellipsoid") {
          shape.worldRadii.copy(shape.localRadii).multiplyScalar(scale);
          node.getWorldQuaternion(WORLD_QUATERNION);
          shape.worldAxes.x.set(1, 0, 0).applyQuaternion(WORLD_QUATERNION);
          shape.worldAxes.y.set(0, 1, 0).applyQuaternion(WORLD_QUATERNION);
          shape.worldAxes.z.set(0, 0, 1).applyQuaternion(WORLD_QUATERNION);
        }
      } else {
        const boneA = this.hitboxNodes[shape.a];
        const boneB = this.hitboxNodes[shape.b];
        if (!boneA || !boneB) continue;
        boneA.getWorldPosition(shape.start);
        boneB.getWorldPosition(shape.end);
      }
      active.push(shape);
    }
    return active;
  }

  Raycast(origin, direction, maxDistance) {
    return RaycastShapes(this.GetHitboxes(), origin, direction, maxDistance);
  }

  Dispose() {
    if (this.disposed) return;
    this.hitReaction?.Reset();
    this.facial?.Reset();
    this.hair?.Dispose();
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.root);
    if (this.root.parent) this.root.parent.remove(this.root);
    TerrainTrailSystem.Unregister(this);
    this.disposed = true;
  }
}

export function CreateLugouCharacterRig(
  library, kind, options = {}, targetHeight = 1.68, materialLibrary = null,
) {
  const faction = FactionForKind(kind);
  if (!faction) return null;
  const variants = library?.byFaction?.[faction] || [];
  if (!variants.length) return null;
  const allowed = LUGOU_MODEL_VARIANTS_BY_KIND[kind] || LUGOU_MODEL_VARIANTS_BY_KIND[faction];
  const randomVariants = CHARACTER_RANDOM_VARIANTS_BY_KIND[kind] || allowed;
  // A named speaking role may also wear its cast-only look (the interpreter's NRA06).
  const explicit = Number.isInteger(options.modelVariant) && (allowed.includes(options.modelVariant)
    || IsApprovedCharacterVariant(kind, options.modelVariant, options.castId))
    ? options.modelVariant : null;
  const index = options.protagonist && faction === "nra"
    ? CHARACTER_PROTAGONIST_VARIANT
    : explicit !== null
      ? explicit
      : randomVariants[HashString(`${faction}:${options.seed ?? 0}:model`) % randomVariants.length];
  // Loaded arrays omit failed downloads; numeric slots must never change model identity.
  const modelId = LugouCharacterModelId(kind, index);
  const asset = variants.find(candidate => candidate.record?.id === modelId)
    || (library?.minimalRig ? variants[0] : null);
  if (!asset?.gltf) return null;
  // Face rig: the cast list in the manifest (named speakers), or an explicit
  // options.facial for a speaking extra; options.facial === false forces the plain skin.
  const wantsFace = options.facial === true
    || (options.facial !== false && asset.record.facialCast?.includes(options.castId));
  const selected = wantsFace && asset.facial ? { ...asset, gltf: asset.facial } : asset;
  return new LugouCharacterRig(selected, {
    kind, targetHeight, seed: options.seed ?? 0, variantIndex: index, materialLibrary, groom: options.groom !== false,
  });
}
