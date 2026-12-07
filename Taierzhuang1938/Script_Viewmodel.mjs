import { ManagedTextureLoader } from "./Script_TextureImports.mjs";
// 《台儿庄：血战滕县》第一人称视图模型：双手 + 枪，以及它们的全部"手感"。
//
// 玩家 80% 的时间在看这只手和这支枪，所以这个文件里几乎每个数字都是手感数字，
// 不是造型数字。造型照 Data_Weapons + docs/Data_HistoryMaterial.md 的考据尺寸做。
//
// --- 调用方必须知道的三件事（错一条就是黑屏或穿墙）-------------------------
// 1) `viewmodel.root` 要挂到**相机**下：`camera.add(vm.root)`。
//    three 的铁律：相机本身不在 scene 图里的话，挂在相机下的子物体不会被渲染。
//    所以调用方还得 `scene.add(camera)` —— 这是最常见的"我明明加了枪却看不见"。
// 2) 相机近裁面建议 ≤ 0.05。本模型压缩后最近的部件（袖口/手腕）在 0.08—0.12 m。
//    枪托本来就在眼睛后面（z > 0），被近裁切掉是**正常且必要**的，别去"修"它。
// 3) 整棵树（含蒙皮双臂）都要经 `Script_Post.MarkForegroundPrepass` 接进深度法线
//    预通道：写**真法线** + 一个常数近景深度标签。别再用 MarkNoPrepass —— 那不是
//    "不进预通道"，只是"不换材质"，物体照样被画进去、写的是自己的光照颜色。
//    覆盖材质带 skinning chunk，蒙皮不会塌到原点（Script_ActorDepthTest 守着同一条）。
//
// --- 视图模型 FOV：为什么是非等比缩放 ---------------------------------------
// 广角下枪会畸变成香蕉，所以视图模型要用更窄的 FOV。但这里没有第二个 pass 可用
// （PostPipeline 的帧结构是固定的，插一层 clearDepth 重画会把 SSAO/泛光的输入搞脏），
// 只能在同一台相机下"伪造"窄 FOV。
//   关键推导：**绕相机原点的等比缩放不改变画面一个像素**（透视投影对 t·p 与 p 同解）。
//   所以想改变观感 FOV，只能改**深度方向相对于横向的比例**。
//   Camera-space z must scale by k = tan(fovVm/2) / tan(fovWorld/2).
//   The three authored rifle profiles use this exact projection. Older equipment
//   retains its existing compensation until its own framing is recalibrated.
// 又因为等比缩放免费（画面不变），我们再整体乘一个 s < 1 把整支枪"缩到眼前"，
// 让最深的枪口落在 depthBudget 之内 —— **画面一模一样，但枪不再插进墙里**。
//
// --- 确定性 -----------------------------------------------------------------
// 后坐偏航、抛壳轨迹、枪焰旋转全部由"第几发"派生（Mulberry32(HashString(...))），
// 不用 Math.random。视觉审查靠逐轮截图比对，画面自己在抖就没法判断版本好坏。

import * as THREE from "three";
import { FPS_RIFLE_VIEW } from "./Data_FpsRifleView.mjs";
import { RifleViewDepthScale, RifleActionFraming } from "./Script_FpsRifleView.mjs";
import { CharacterWounds } from "./Script_CharacterWounds.mjs";
import { BladeBloodController } from "./Script_BladeBlood.mjs";
import { SampleMeleeFirstPerson, SampleMeleeVideo } from "./Script_MeleeAnimation.mjs";
import { FPS_GRENADE_THROW } from "./Data_FpsGrenadeThrow.mjs";
import { FPS_GRENADE_BUNDLE_THROW } from "./Data_FpsGrenadeBundleThrow.mjs";
import { CloneGrenadeAsset } from "./Script_GrenadeAsset.mjs";
import { WEAPONS, GUN_MELEE } from "./Data_Weapons.mjs";
import { FirearmReloadTimeline } from "./Script_FirearmActions.mjs";
import { STRIP_FEED_RELOAD } from "./Data_Tuning_FirearmActions.mjs";
import { MELEE_WEAPONS } from "./Data_MeleeCombat.mjs";
import { Mulberry32, HashString, Clamp, Clamp01, Mix } from "./Script_Noise.mjs";
import { MakeBox, MergeGeometries } from "./Script_Geo.mjs";
import { MarkForegroundPrepass } from "./Script_Post.mjs";
import { InstantiateModel } from "./Script_MeshLoad.mjs";
import { InstantiateHanYang173R } from "./Script_HanYang173R.mjs";
import { HANYANG_173R } from "./Data_HanYang173R.mjs";
import { InstantiateType38_511 } from "./Script_Type38_511.mjs";
import { TYPE38_511 } from "./Data_Type38_511.mjs";
import { WEAPON_MESH_BY_ID, BAYONET_MESH_BY_WEAPON, TYPE11_EXTERIOR_SURFACE, TYPE92_HMG_VIEW_SURFACE } from "./Data_Meshes.mjs";
import { WeaponMeshId } from "./Script_Meshes.mjs";
import { FpsArmRig } from "./Script_RiggedModel.mjs";
import { FpsArmPose, FPS_HAND_SHAPES } from "./Data_FpsArmPoses.mjs";
import { FPS_DADAO_SWING } from "./Data_FpsDadaoSwing.mjs";
import { FirstPersonBody } from "./Script_FirstPersonBody.mjs";
import { FIRST_PERSON_BODY } from "./Data_Tuning_FirstPersonBody.mjs";
import { Interp } from "./Script_FirstPersonGait.mjs";
import { FrameQuaternion } from "./Script_FpsAnatomy.mjs";
import { FpsSkeletalAnimation } from "./Script_FpsSkeletalAnimation.mjs";
import { BeginDeathHands, UpdateDeathHands, ResetDeathHands } from "./Script_PlayerDeath.mjs";

import { AUTOMATIC_RECOIL, WALL_CARRY, MUZZLE_FLASH, ADS_LOOK_SWAY, ADS_MOVE_BOB, AIM_IDLE_SWAY, MOVE_INERTIA } from "./Data_Tuning_FirearmHandling.mjs";
import { LookSway, AimIdleSway, AdsMoveBob, MoveInertia, CyclePlayedS, CycleReferenceS } from "./Script_FirearmHandling.mjs";
import { FPS_RIFLE_RELOAD, FPS_PACKET_RELOAD, FPS_RELOAD_PROPS, FPS_BOLT_HAND, FPS_BOLT_CYCLE, FPS_BOLT_CYCLE_LEGACY, FPS_TOP_MAG_RELOAD, FPS_HOPPER_RELOAD, TYPE11_EXTERIOR_RELOAD } from "./Data_Tuning_FpsReload.mjs";
import { CASE_EJECTION, VIEWMODEL_FIREARM_SURFACES } from "./Data_Tuning_FirearmEffects.mjs";
import { FirearmEffects } from "./Script_Tuning_FirearmEffects.mjs";

const DEG = Math.PI / 180;
// 手里拿着投掷物时走的 Blender 作者投掷轨迹（握点 / 掌向 / 左手去处 / 肩位 / 肘极点）。
// 没登记的（步枪在手时左手掏弹的 offhand）仍走 _AnimThrow 的程序化动作。
const THROW_TRACKS = Object.freeze({ Grenade: FPS_GRENADE_THROW, GrenadeBundle: FPS_GRENADE_BUNDLE_THROW });

// 贴图密度。Script_Geo 的 TILE_METERS 是给建筑调的（砖墙一格 1.2 m），
// 一支枪只有房子的十分之一大，直接套过来一整支枪只吃到贴图的三十分之一，
// 木纹会糊成一片色块。这里另立一套"枪械尺度"的格距。
//
// 事故（第 1 轮视觉审查抓到的）：这三个数原本是 0.30 / 0.34 / 0.16，
// 机匣长 0.245 m ÷ 0.30 = UV 跨度 0.817，而 BakeSteel 的凹坑场是 12 格/UV，
// 沿枪长正好摊成 10 个凹坑；在 1600×900 上每个凹坑 50 px 宽 —— 机匣读成
// "带半球凸点的防滑铁板"，不是金属。要的是"一格贴图 = 几毫米的机加工痕"，
// 所以格距得按**毫米级**给，不是按厘米级。0.055 m 让机匣吃到 4.5 个 UV 跨度、
// 约 54 个凹坑，缩到 5 px 一个，才读成细密的加工纹。
// 注意别去动 BuildMaterials 里的 repeat：UV 已经由 MakeBox/ScaleUvInPlace
// 按世界尺寸算过一遍了，repeat 是在那之上再乘一次，不是这里的旋钮。
// steel 再从 0.055 收到 0.030：0.055 已经让机匣读成"喷砂混凝土"级的均匀细麻点，
// 密度对了但颗粒还是太大。0.030 让机匣吃到约 8 个 UV 跨度、每个凹坑缩到 3 px 以内，
// 才读成机加工的细纹而不是砂面。
const VM_TILE = { steel: 0.030, wood: 0.085, cloth: 0.045 };

// 眼睛到照门的距离。真实据枪约 8—12 cm，但那样照门会顶到近裁面，
// 而且遮掉大半个屏幕；15.5 cm 是"看得清缺口又不挡视野"的折中。
// 眼睛到照门的距离。
//
// **原来是 0.155 —— 那是真人据枪的实际距离，但游戏不是用肉眼在看。**
// 开镜时世界 FOV 收到 40.7°，而人眼水平视野约 120°：同一个物体在屏幕上被放大
// 了将近三倍。于是"物理正确"的 15.5 cm 渲出来是：φ27 mm 的枪管套筒张 14°，
// 占掉 40.7° 画面的三分之一 —— 用户截图里正中那块盖住整个下半屏的黑板就是它。
// 照门座（30 mm 宽）张 11°，比目标还大。
//
// 0.30 m 是把这个放大倍数抵消掉的距离：套筒退到 5.9°、照门座 5.5°，
// 剩下的画面才是"沿着枪管看出去"。**枪并没有变小**，只是不再怼在眼球上 ——
// 前后照门仍然共轴、仍然落在画面正中（那是解出来的，不受这个距离影响）。
// 这是所有 FPS 都在用的那一手；ER2 的铁瞄画面同样不是按 15 cm 摆的。
const SIGHT_EYE_DISTANCE = 0.300;

// 编辑器用的 900p 基准像素 → 照门局部米数。正常玩法的覆盖值恒为 null，
// 因而仍严格落在屏幕中心；只有枪械校准器会临时写入，退出/换枪立即清掉。
const SIGHT_CALIBRATION_PER_PX = 2.30e-4;

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

/**
 * 二阶弹簧。后坐回位、开镜过冲、落地下沉全用它。
 * 为什么不用 lerp：lerp 是指数衰减，永远不会过冲，也就永远没有"重量"。
 * damping < 2√k 时欠阻尼 —— 那一下回弹过头才是手感的来源。
 */
class Spring {
  constructor(stiffness, dampingRatio, value = 0) {
    this.stiffness = stiffness;
    this.damping = 2 * dampingRatio * Math.sqrt(stiffness);
    this.value = value;
    this.velocity = 0;
  }

  /** 峰值 A 需要多大冲量：欠阻尼弹簧近似 A ≈ v/ω。 */
  Impulse(amplitude) {
    this.velocity += amplitude * Math.sqrt(this.stiffness);
    return this;
  }

  Step(dt, target) {
    // 定步长子步进：帧率掉到 20fps 时单步显式欧拉会直接发散（枪飞出屏幕）
    const steps = Math.min(6, Math.max(1, Math.ceil(dt / 0.008)));
    const h = dt / steps;
    for (let i = 0; i < steps; i += 1) {
      const a = -this.stiffness * (this.value - target) - this.damping * this.velocity;
      this.velocity += a * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }

  Set(value) { this.value = value; this.velocity = 0; return this; }
}

/** 从"回位时间"反推弹簧参数：recoverS 越短越硬。 */
function SpringFromRecover(recoverS, dampingRatio = 0.62) {
  const omega = 5.4 / Math.max(0.05, recoverS);
  return new Spring(omega * omega, dampingRatio);
}

const Ease = {
  InOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
  Out: (t) => 1 - Math.pow(1 - t, 3),
  In: (t) => t * t * t,
  /** 一段区间内的 0→1，区间外夹住。做关键帧用。 */
  Seg: (t, a, b) => Clamp01((t - a) / (b - a || 1e-6)),
  /** 冲—回：0→1→0，用于突刺、拍弹匣这种"去了又回"的动作。 */
  Pulse: (t) => Math.sin(Clamp01(t) * Math.PI),
};

// Monotone cubic with shared tangents: carry velocity through intermediate
// poses, stop at genuine holds, and never overshoot the authored contact range.
// Frame-matched bolt cycles (FPS_BOLT_CYCLE) keep their beats in reference
// seconds; `pace` maps them to played seconds (Script_FirearmHandling.CyclePlayedS,
// a smooth monotone time warp).
function ReloadTrack(keys, t, column = 1) {
  if (t <= keys[0][0]) return keys[0][column];
  if (t >= keys.at(-1)[0]) return keys.at(-1)[column];
  let end = 1;
  while (t >= keys[end][0]) end += 1;
  const Slope = i => (keys[i + 1][column] - keys[i][column]) / (keys[i + 1][0] - keys[i][0]);
  const Tangent = i => {
    if (i === 0 || i === keys.length - 1) return 0;
    const a = Slope(i - 1), b = Slope(i);
    if (a * b <= 0) return 0;
    const previous = keys[i][0] - keys[i - 1][0], next = keys[i + 1][0] - keys[i][0];
    const w1 = 2 * next + previous, w2 = next + 2 * previous;
    return (w1 + w2) / (w1 / a + w2 / b);
  };
  const start = end - 1, span = keys[end][0] - keys[start][0];
  const u = (t - keys[start][0]) / span, u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * keys[start][column]
    + (u3 - 2 * u2 + u) * Tangent(start) * span
    + (-2 * u3 + 3 * u2) * keys[end][column]
    + (u3 - u2) * Tangent(end) * span;
}

/** 就地缩放 UV（合并前用；合并后属性是拼起来的，改不动单块）。 */
function ScaleUvInPlace(geometry, su, sv) {
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i += 1) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geometry;
}

/** 就地摆放一块几何（不 clone —— 这些几何都是现建的，clone 一遍等于白扔一份）。 */
function Place(geometry, pose = {}) {
  const { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = pose;
  const matrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, "YXZ")),
    new THREE.Vector3(sx, sy, sz));
  geometry.applyMatrix4(matrix);
  return geometry;
}

/** 方料。seed 让同规格的复制件错开 UV，避免一眼看穿是同一块。 */
function Box(w, h, d, tile, seed, pose) {
  return Place(MakeBox(w, h, d, tile, seed), pose);
}

/** 低面数椭球。手掌/关节不能再用方料；但细分数也只给到一眼读不出棱的程度。 */
function Ellipsoid(rx, ry, rz, tile, pose = {}) {
  const geometry = new THREE.SphereGeometry(1, 10, 7);
  ScaleUvInPlace(geometry, (2 * Math.PI * Math.max(rx, rz)) / tile, (Math.PI * ry) / tile);
  return Place(geometry, { ...pose, sx: rx, sy: ry, sz: rz });
}

/** 圆管/圆柱，轴沿 Z（枪管、弹体、握把都是这个朝向）。 */
function Tube(rTop, rBottom, len, segments, tile, pose) {
  const geometry = new THREE.CylinderGeometry(rTop, rBottom, len, segments, 1, false);
  const r = Math.max(rTop, rBottom);
  ScaleUvInPlace(geometry, (2 * Math.PI * r) / tile, len / tile);
  geometry.rotateX(Math.PI / 2);
  return Place(geometry, pose);
}

/** group.add 的安全版：MakePart 对空桶返回 null，直接 add(null) 会抛。 */
function AddPart(group, mesh) {
  if (mesh) group.add(mesh);
  return mesh;
}

/** 把一组几何合成一个可独立运动的部件，pivot 是它自己的旋转轴心。空桶返回 null。 */
function MakePart(geometries, material, pivot = { x: 0, y: 0, z: 0 }) {
  if (!geometries || geometries.length === 0) return null;   // 见下方 AddPart
  const merged = MergeGeometries(geometries);
  merged.translate(-pivot.x, -pivot.y, -pivot.z);
  const mesh = new THREE.Mesh(merged, material);
  mesh.position.set(pivot.x, pivot.y, pivot.z);
  // 视图模型不投影：一支贴在镜头上的枪投出来的影子会是一面墙那么大的黑块
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  // 包围球算在相机空间里、又被非等比缩放过，交给 three 剔除容易误剔（枪突然消失一帧）
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------------------
// 材质
// ---------------------------------------------------------------------------

/**
 * 取材质，取不到就退化成纯色。
 * 为什么要兜底：MaterialLibrary.Get 在配方没烘完时直接 throw，
 * 而视图模型经常在加载条还没跑完时就被 Equip 一次（换弹演示、菜单预览）。
 * 手上没枪比抛异常黑屏好。
 */
/**
 * 烘焙好的贴图上再套一层染色，**必须先除以配方的基色**。
 *
 * 事故（这一轮抓到的，比"荧光橙的手"更糟）：手的材质从 Plain 换成
 * `library.Get("ClothNra", { color: 0x9c6f4a })`，以为这样能借布料的高度场当皮肤。
 * 可 material.color 是**乘在贴图上的**，而 ClothNra 烘出来是灰蓝的 (104,110,116)。
 * 灰蓝 × 土黄 = 一块又暗又脏的灰褐色 —— 出图上手成了两块砖，比橙色更假。
 * 要得到目标色就得除回去：multiplier = target / base（在线性空间里除，
 * THREE.Color 的分量本来就是浮点、不钳到 1，所以大于 1 的分量是合法的）。
 *
 * @param {number[]} base   配方烘焙时的基色（0—255 的 sRGB，抄自 Script_TexBake 的 hue）
 * @param {number}   target 想要的最终颜色
 */
function TintTo(base, target) {
  const b = new THREE.Color().setRGB(base[0] / 255, base[1] / 255, base[2] / 255, THREE.SRGBColorSpace);
  const t = new THREE.Color(target);
  return new THREE.Color(
    Clamp(t.r / Math.max(b.r, 0.004), 0.04, 4),
    Clamp(t.g / Math.max(b.g, 0.004), 0.04, 4),
    Clamp(t.b / Math.max(b.b, 0.004), 0.04, 4));
}

/** ClothNra 烘焙时的基色（Script_TexBake.BakeCloth 的 hue 默认值）。 */
const CLOTH_NRA_BASE = [104, 110, 116];

/** Steel 烘焙时的基色（Script_TexBake.BakeSteel 的 base 默认值）。 */
const STEEL_BASE = [58, 60, 64];

function SafeMaterial(library, name, options, fallback) {
  try {
    return library.Get(name, options);
  } catch (error) {
    return library.Plain(`vmFallback${name}`, fallback);
  }
}

// Texture_MuzzleFlash_01 is colour (manifest channel Atlas): decode as sRGB.
// Cells are padded to black, so clamped mips never bleed a neighbour in.
function LoadFlashAtlas() {
  const texture = new ManagedTextureLoader().load(MUZZLE_FLASH.atlas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  return texture;
}

function BuildMaterials(library) {
  const { reflectanceScale: zb26Reflectance, ...zb26Finish } = VIEWMODEL_FIREARM_SURFACES.zb26Steel;
  return {
    // normalScale 跟着 VM_TILE 一起收：格距缩到 1/5.5 之后，同一张法线图在屏幕上
    // 的坡度会陡 5.5 倍，0.8 会把机加工纹重新打成浮雕。metalness 也从 1.0 退到 0.84 ——
    // 纯金属没有漫反射项，暗部会塌成纯黑底 + 一排高光点（P1 的 lo 像素 3.4% 就是它）；
    // 留一点非金属分量，暗部才看得出材质。roughness 提到 0.46 是 1938 年发蓝钢的手感，
    // 0.62 太哑，反不出拉丝。
    // 【两个会话独立修同一个 bug，这里是合稿】
    //
    // 病根是 **F0 写错**：金属没有漫反射项，albedo 直接就是 F0。BakeSteel 的 base
    // 是 [58,60,64]，线性化后 albedo 均值只有 0.044；乘上 ORM 的 metal 均值 0.956、
    // 生效 metalness 0.80 之后，F0 ≈ 0.043、漫反射 ≈ 0.009 —— 总反射率 4—5%。
    // 实测机匣/枪管区线性亮度 0.190（第五关），周围街景 0.409。
    // base 的来历是「照片里发蓝钢看起来的样子」，但发蓝钢在照片里暗，是因为它是
    // 一面粗糙的镜子照着一间暗屋子 —— 不是因为它只反 4% 的光。
    //
    // **不去改 BakeSteel 的共用 base**：那张贴图是共用的，SteelHelmet 走
    // Script_Actor.mjs 的 metalness 0.04 —— 在那里同一份 albedo 是当**漫反射**用的，
    // 抬高共用 base 会把钢盔和全世界的钢件一起提亮，是七关范围的观感改动，
    // 不该混进一个 bug 修复。所以只给视图模型加一层 tint，把生效 albedo 抬到
    // 线性 ≈0.17（sRGB 0x72767c），F0 落到 0.14 左右。
    // （我一度绕过这条论证直接改了 BakeSteel 的 base，实拍是机匣**过曝成白板**，
    //   比原来的黑板还糟。已撤回。）
    //
    // roughness 取 **0.88**（另一个会话量出来的，比我原来那版的 0.58 更对）：
    // BakeSteel 的粗糙度图本身偏光滑（按 polish 0.35 烘的，均值约 0.45），
    // 标量是**乘**在图上的 —— 0.58 乘完只剩 0.26，仍然是镜面；据枪时机匣顶面正对天空，
    // 整块反成一张没有细节的浅灰板，读作桌面不是钢件。0.88 乘完落到约 0.40，
    // 才是 1938 年发蓝钢该有的半哑光。
    steel: SafeMaterial(library, "Steel",
      {
        repeat: 1, roughness: 0.78, metalness: 0.62, normalScale: 0.28,
        color: TintTo(STEEL_BASE, 0x858a92), tintId: "vmSteelPbr",
        envMapIntensity: 1.45,
      },
      { color: 0x858a92, roughness: 0.78, metalness: 0.62 }),
    // 宽刀面不能沿用带锈斑与凹坑的枪钢贴图。纯净 basecolor 保留真实 PBR 反光，
    // 由几何棱线与环境光写出钢感，不再靠脏纹理冒充细节。
    blade: library.Plain("VmDadaoBlade", { color: 0x929aa2, roughness: 0.30, metalness: 0.96 }),
    grip: library.Plain("VmDadaoGrip", { color: 0x8f7c61, roughness: 0.76, metalness: 0 }),
    dadao: SafeMaterial(library, "DadaoPbr",
      { repeat: 1, roughness: 1, metalness: 1, normalScale: 1, envMapIntensity: 1, aoIntensity: 1 },
      { color: 0x77736f, roughness: 0.58, metalness: 0.72 }),
    zb26Steel: SafeMaterial(library, "Zb26VeteranSteel", {
      ...zb26Finish,
      color: new THREE.Color(zb26Reflectance, zb26Reflectance, zb26Reflectance),
      tintId: "vmZb26VeteranReflectance",
    },
      { color: 0x45474a, roughness: 0.7, metalness: 0.7 }),
    zb26Wood: SafeMaterial(library, "Zb26VeteranWood", { roughness: 1, metalness: 0, normalScale: 1 },
      { color: 0x5f3c20, roughness: 0.8, metalness: 0 }),
    // 枪托是打磨过的胡桃木/榆木，比门板亮一档；normalScale 压到 0.24，
    // 同理：木纹格距从 0.34 收到 0.085 之后，0.6 的法线强度会把木纹凿成沟
    wood: SafeMaterial(library, "WoodStock", { repeat: 1, roughness: 0.72, metalness: 0, normalScale: 0.32 },
      { color: 0x6d4a2c, roughness: 0.7, metalness: 0 }),
    cloth: SafeMaterial(library, "ClothNra", { repeat: 1, roughness: 0.95, metalness: 0 },
      { color: 0x6e7684, roughness: 0.95, metalness: 0 }),
    // 土黄肤色。北方农家子弟常年日晒，不是白手，也不该是橙色的塑料手。
    //
    // 从 Plain（纯色无贴图）换成借布料的高度场：手是全屏**最近**的物体，纯色面
    // 意味着离镜头三十厘米的东西反而是整幅画里最糊的一个，一眼就把观感拉到塑料。
    // 布的法线在这个尺度上读出来正好是指缝与掌骨的层次（不是布纹 —— VM_TILE.cloth
    // 的格距只有 4.5 cm，一只手吃不到两格，看到的是低频起伏而不是织纹）。
    // 颜色同时退饱和：实测原来渲出来约 (240,175,125)、色相 24° 饱和 48%，
    // 在夜战的深蓝底上直接爆成贴纸；0x9c6f4a 落到约 (200,150,110) / 饱和 32%。
    // tintId 只是为了让 Get 的缓存键分得开：Get 用 JSON.stringify(options) 做键，
    // 而 THREE.Color.toJSON() 返回 getHex()，会把大于 1 的染色分量钳到 0xff，
    // 两个不同的亮色染色会撞成同一份材质。
    skin: SafeMaterial(library, "ClothNra",
      {
        repeat: 1, roughness: 0.72, metalness: 0, normalScale: 0.35,
        color: TintTo(CLOTH_NRA_BASE, 0x9c6f4a), tintId: "vmSkin",
      },
      { color: 0x9c6f4a, roughness: 0.74, metalness: 0 }),
    skinDark: SafeMaterial(library, "ClothNra",
      {
        repeat: 1, roughness: 0.76, metalness: 0, normalScale: 0.35,
        color: TintTo(CLOTH_NRA_BASE, 0x7d5a3c), tintId: "vmSkinDark",
      },
      { color: 0x7d5a3c, roughness: 0.78, metalness: 0 }),
    brass: library.Plain("VmBrass", { color: 0xb08a3c, roughness: 0.34, metalness: 0.95 }),
    copper: library.Plain("VmBulletCopper", { color: 0xf3c8b3, roughness: 0.42, metalness: 0.94 }),
    // 【2026-08-20 修「枪是一块黑板」】上面那段注释里写明的教训（纯金属没有漫反射项）
    // 当时只改了 steel，隔四行的 blued 漏掉了 —— 于是全屏最黑的东西是枪机、弹匣、桥夹。
    //
    // 病根不是后处理，是 PBR 参数写错了：Plain() 一张贴图都不挂（Script_Materials.mjs:135），
    // 所以 metalness 就是字面的 1.0，漫反射项恒等于 0，color **整个被当成金属 F0**。
    // 0x2b2e31 线性化后是 (0.0242, 0.0273, 0.0307)，即「反射率 2.7% 的金属」——
    // 自然界没有这种东西（铁的 F0 ≈ 0.56，连塑料这类电介质都有 0.04）。
    // 实测：枪机区线性亮度 0.0141，比周围街景（0.409）暗 29 倍，8-bit 上是 2–3/255。
    // 七关都黑，第五关只是把它推到极致 —— L5 出生点背对太阳（elev 45°/azim 226°），
    // 连那几个「碰巧把太阳镜射进眼睛」的面都没了，于是整支枪塌成纯黑。
    //
    // 对照组说明为什么墙没事：BrickWall 也写 metalness: 1，但它走 library.Get()、
    // 带 ORM，而 ORM 的 metal 通道均值 0.000，把 metalness 乘成了 0。
    // Get() 靠 ORM 抵消，Plain() 没有 ORM 可抵消 —— 同一个 1.0 在墙上无害、在枪上致命。
    //
    // 改法照 steel 的先例：metalness 退到 0.80 留一点漫反射（暗部才看得出材质），
    // color 抬到线性 ≈ 0.20（sRGB 0x7a7d82）。发蓝钢真值 F0 更高，但它是**烤蓝氧化层**
    // 且这支枪在战场上滚了半个月，抬到物理真值会变成镀铬件；0.20 是「暗但有形」的落点。
    blued: library.Plain("VmBlued", { color: 0x7a7d82, roughness: 0.44, metalness: 0.80 }),
    leather: library.Plain("VmLeather", { color: 0x3a2c22, roughness: 0.86, metalness: 0 }),
    lqOfficerSword: SafeMaterial(library, "LugouqiaoOfficerSword", {}, 0x68635c),
    lqType11AmmoBox: SafeMaterial(library, "LugouqiaoType11AmmoBox", VIEWMODEL_FIREARM_SURFACES.type11AmmoBox, 0x5e5b4e),
    lqType11Follower: SafeMaterial(library, "LugouqiaoType11AmmoBox",
      {...VIEWMODEL_FIREARM_SURFACES.type11AmmoBox,side:THREE.DoubleSide},0x5e5b4e),
    lqType11Body: SafeMaterial(library, "LugouqiaoType11Body", VIEWMODEL_FIREARM_SURFACES.type11Body, 0x575a55),
    lqType11BodyAlt: SafeMaterial(library, "LugouqiaoType11BodyAlt", VIEWMODEL_FIREARM_SURFACES.type11BodyAlt, 0x575a55),
    lqType11Fore: SafeMaterial(library, "LugouqiaoType11Fore", VIEWMODEL_FIREARM_SURFACES.type11Fore, 0x67513a),
    type11Exterior: SafeMaterial(library, "Type11Exterior", TYPE11_EXTERIOR_SURFACE, 0x555960),
    type92Exterior: SafeMaterial(library, "Type92HmgExterior", TYPE92_HMG_VIEW_SURFACE, 0x555960),
    lqMediumMortar: SafeMaterial(library, "Steel", {}, 0x555960),
    lqWeaponPlain: SafeMaterial(library, "Steel", {}, 0x555960),
    // 刀柄缠的红布：全场唯二的高饱和点之一（另一个是青天白日帽徽）
    redCloth: library.Plain("VmRedCloth", { color: 0x8e2b22, roughness: 0.92, metalness: 0 }),
    // Pre-coloured atlas; per-sprite HDR radiance, tint and fade ride on vertex colours.
    // 预乘混合：rgb 是火自己的光，alpha（图集覆盖度 × 每片遮挡）把背后压暗一点 ——
    // 纯加色在白天亮天空上会洗成一团白，带一点遮挡火才保持橙色、星芒读得出来。
    // 目标 alpha 原样保留（ZeroFactor / OneFactor），不改场景色缓冲的 alpha 语义。
    flash: new THREE.MeshBasicMaterial({
      name: "VmMuzzleFlash",
      map: LoadFlashAtlas(),
      color: 0xffffff, vertexColors: true,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      side: THREE.DoubleSide, transparent: true, opacity: 1, depthWrite: false, toneMapped: false,
      // 单趟画，免得 three 把「透明+双面」拆两趟、每趟标脏重算参数。
      forceSinglePass: true,
    }),
  };
}

// ---------------------------------------------------------------------------
// 手
// ---------------------------------------------------------------------------

/**
 * 一只低模手，**原点就是握持点**（被握住的那根"棍"的轴心，棍沿局部 X）。
 * 把原点放在握持点上，装配时只要"把手放到握把上、转个角度"就完事，
 * 不用再算掌心到手腕的偏移 —— 这是能一天试完二十个手位的关键。
 *
 * 手指按要求合并成两段（近节 + 远节）+ 一根拇指。手腕外面必有军装袖口，
 * 没袖口的话就是一只从虚空里伸出来的手，观感立刻掉档。
 *
 * @param {number} side +1 右手 / -1 左手（沿 X 镜像）
 */
function BuildHandGeometry(side, key) {
  const skin = [];
  const cloth = [];
  const S = side;

  // 握持轴 = 手局部的 **X 轴**（前护木、枪颈都是沿 X 穿过手心的一根圆柱），
  // 所以手指在 YZ 平面里绕着它卷，掌心朝 -Y，指根在 +Z 一侧。
  //
  // 上一版是"四根方料排一排 + 每根再摆一块远节"：两节各自按固定 z 摆、各自转各自的
  // 角，**两节根本不相接**，中间飘着一道缝；四根一样粗、一样长、平行伸出去，
  // 侧面看是一把耙子。掌、掌沿、腕、袖口也都是轴对齐的方盒，没有一处收锥。
  //
  // 这一版两条原则：
  //   1) **手指是链，不是零件堆。** 每根三节，后一节从前一节的**末端**接着长，
  //      角度累加。接缝在数学上就闭合，不靠调坐标去凑。
  //   2) **圆的东西用圆的画。** 指节、腕、袖口全换成收锥的圆管（Tube 支持两端
  //      不同半径）。一根 φ14 mm 的六边形管在屏幕上就是手指；一块 15×25 mm 的
  //      方料，转到任何角度都是一块方料。
  const TIP = VM_TILE.cloth;

  /** 一根手指：从指根出发，逐节累加角度，每节都接在上一节末端。 */
  const Finger = (x, base, lens, radii, bend, ry = 0) => {
    let py = base.y, pz = base.z, ang = base.a;
    let px = x;
    for (let i = 0; i < lens.length; i += 1) {
      ang += bend[i];
      const dy = -Math.sin(ang), dz = Math.cos(ang);
      const len = lens[i];
      // ry 只是让整根指往外斜一点（拇指走虎口），链的闭合仍然只由 ang 决定
      const dx = Math.sin(ry) * dz;
      skin.push(Tube(radii[i + 1], radii[i], len, 9, TIP,
        { x: px + dx * len * 0.5, y: py + dy * len * 0.5, z: pz + dz * len * 0.5, rx: ang, ry }));
      px += dx * len; py += dy * len; pz += dz * len;
    }
    // 指尖收个圆头，免得看到一个平切面
    skin.push(Tube(radii[radii.length - 1] * 0.55, radii[radii.length - 1], 0.006, 9, TIP,
      { x: px, y: py, z: pz, rx: ang, ry }));
  };

  // 掌：两块交叠椭球做出「指根宽、掌根窄」的连续轮廓。上一版虽然拆成
  // 两块收锥，本质仍是两只长方体；近镜头下掌沿那道 90° 硬折与反腕叠在一起，
  // 看起来就是一把折断的木夹子。椭球仍是低面数，但掌背到大/小鱼际已经是圆转的。
  skin.push(Ellipsoid(0.037, 0.018, 0.030, VM_TILE.cloth,
    { x: 0, y: -0.024, z: 0.006, rx: 0.10 }));
  skin.push(Ellipsoid(0.031, 0.017, 0.027, VM_TILE.cloth,
    { x: 0, y: -0.029, z: -0.031, rx: 0.06 }));
  // 掌指关节那一排：握拳时最先顶出来的一条横棱，做成圆的
  skin.push(Tube(0.012, 0.012, 0.070, 9, TIP, { x: 0, y: -0.016, z: 0.028, rx: 0, ry: Math.PI / 2 }));
  // 小鱼际（小指侧掌沿）：手不是左右对称的板，这一坨让它有握持的厚度
  skin.push(Tube(0.013, 0.010, 0.060, 9, TIP,
    { x: -S * 0.031, y: -0.028, z: -0.008, rx: 0.08, ry: 0.10 * S }));

  // 四指。i=0 是食指侧：最长、卷得最少；到小指逐根变短变细、卷得更深 ——
  // 握住圆柱时四指本来就不齐，这一点差异就是"手"和"梳子"的分界。
  const pitch = 0.0175;
  for (let i = 0; i < 4; i += 1) {
    const x = (i - 1.5) * pitch * S;
    const k = 1 - i * 0.075;                       // 逐根变短
    const r0 = 0.0072 * (1 - i * 0.05);            // 逐根变细
    Finger(
      x,
      { y: -0.014 - i * 0.0015, z: 0.030, a: 0.10 + i * 0.05 },
      [0.030 * k, 0.022 * k, 0.015 * k],
      [r0, r0 * 0.94, r0 * 0.86, r0 * 0.78],
      [0.62 + i * 0.05, 0.78 + i * 0.04, 0.70 + i * 0.03],
    );
  }

  // 拇指：同样走链，但**往 +Y 卷**（起始角取负），从虎口爬上握持轴上方再压平。
  // 上一版是按绝对坐标摆两节：坐标一路往 +Y 走、旋转角却指着 -Y，两者打架，
  // 渲出来是一根从手背竖着支出去的角。
  Finger(
    S * 0.030,
    { y: -0.030, z: -0.020, a: -1.05 },
    [0.034, 0.026],
    [0.0112, 0.0098, 0.0082],
    [0.36, 0.34],
    -S * 0.30,
  );

  // **腕、袖口、小臂不在这里。** 它们归 MakeSleeve，见下面那段抬头：
  // 手的朝向是按"握住这根棍"解出来的，小臂跟着它走必然指错方向。
  return { skin, cloth };
}

// ---------------------------------------------------------------------------
// 小臂与袖口
// ---------------------------------------------------------------------------
//
// **事故：袖子曾经长在手上。**
//
// 旧版把腕 + 袖口 + 小臂那三根管子直接摆进 BuildHandGeometry 的 z < 0 一侧，
// 于是小臂方向 = 手的局部 -Z，完全由 hands.right/left 那几个欧拉角决定。
// 而那几个角是按**握持**调出来的（"手要以这个姿态卡在枪颈上"），小臂指向哪儿
// 只是副产品 —— 三支步枪的 ry 都是 0，小臂于是顺着武器的 -Z **朝枪口伸**。
// 玩家看到的就是：机匣上方糊着一坨蓝灰色的多面体，看不出是什么东西。
// （用户 2026-08-29 的截图；射线取证打到的是 HandRight 的 cloth 网格。）
// 大刀那一条早就发现了这个毛病，办法是给 handRot 加 ry = π —— 但那是把整只手
// 连着手指一起翻过去，只是碰巧刀柄两头对称才看不出来，步枪上一翻手就背过去了。
//
// 正确的拆法：**手只管握，小臂只管从肘伸到腕。** 小臂自己是一节挂在 armAnchor
// （相机稳定层）下的锥管，每帧从肘锚点朝当前手位对准、按距离拉长。手怎么转、
// 枪怎么摆、投弹时左手飞到哪儿，小臂都还是从画面下沿伸上来的那一条。
//
// 肘锚点落在视锥下沿之外（视场 52°，前方 d 米处画面下沿 y ≈ -0.49 d）：
// 于是画面里永远只有袖口和拳头，看不到肘、更看不到大臂。
//
// 两个数都是量出来的，不是猜的：肘要摆在**手的下方**，不是摆在身体两侧。
// 第一人称的枪端在身前偏右（腰射时右手落在眼前 (0.10, -0.14, -0.32)、
// 左手托在护木上 (0.13, -0.14, -0.74)，都在中线**右侧**），左肘照人体常识写在
// 身体左边（x = -0.165）的话，左小臂就要从画面左下角斜穿到右前方的护木 ——
// 一根横贯整个下半屏的蓝管子，比它替换掉的那坨还难看。
// 端枪的人本来就是把左肘**收到枪下面**顶住肋骨的，所以左肘写在 x ≈ 0。
const ELBOW_ANCHOR = {
  right: new THREE.Vector3(0.260, -0.360, -0.060),
  left: new THREE.Vector3(0.020, -0.360, -0.500),
};
// 手的原点是「被握住的棍的轴心」，**不是腕关节**。掌根在手局部的
// z < 0 一侧；袖管若直接追原点，袖口就会卡在枪上，拳头却在另一边，
// 画面上读成「前臂接在手背/拇指上，腕子反折」。这个点取自 BuildHandGeometry
// 里 palmB 的掌根与旧腕管的交叠中心，必须跟着 handGroup 旋转；不能把它当成
// 枪局部或 armAnchor 里的固定偏移。
const HAND_WRIST_LOCAL = new THREE.Vector3(0, -0.040, -0.058);
// 小臂末端停在离解剖腕点这么远的地方；剩下一截由 cap 里的皮肤腕管接上。
const WRIST_INSET = 0.052;
// setFromUnitVectors 的起始轴：小臂几何是按 +Z 建的
const SLEEVE_FORWARD = new THREE.Vector3(0, 0, 1);

/**
 * 一条小臂：局部 +Z 朝手（长度 1，靠 shaft.scale.z 拉到实际长度）。
 * 袖口翻边与露出来的一小截腕跟着 cap 一起挪到远端，不吃拉伸。
 */
function MakeSleeve(materials, side) {
  const group = new THREE.Group();
  group.name = side > 0 ? "SleeveRight" : "SleeveLeft";
  // 单位长的锥管：z=0 是肘（粗）、z=1 是腕（细）
  // 半径沿用旧袖子那一套（腕 32 / 肘 38 mm）。**别按真人尺寸放大**：这套视图模型
  // 是按小手做的，一条真实粗细（φ95 mm）的小臂在 52° 视场里有 130 px 宽，
  // 等于用袖子把下半屏糊掉一条。
  const shaft = MakePart(
    [Tube(0.032, 0.038, 1, 10, VM_TILE.cloth, { z: 0.5 })], materials.cloth);
  shaft.name = `${group.name}Shaft`;
  group.add(shaft);

  const cap = new THREE.Group();
  cap.name = `${group.name}Cap`;
  // 袖口翻边：比袖管粗一圈的一道薄环，军装袖子的收口就是这么一条
  const cuff = MakePart(
    [Tube(0.037, 0.037, 0.016, 10, VM_TILE.cloth, { z: -0.006 })], materials.cloth);
  cuff.name = `${group.name}Cuff`;
  // 袖口到掌根之间露出来的那一截腕（皮肤）。两头都往里插一点，接缝靠**交叠**
  // 闭合，不靠坐标凑 —— 手会随动作在腕轴上小幅前后动，留缝就会被看见。
  const wrist = MakePart(
    [Tube(0.026, 0.030, 0.056, 10, VM_TILE.cloth, { z: 0.024 })], materials.skin);
  wrist.name = `${group.name}Wrist`;
  cap.add(cuff);
  cap.add(wrist);
  group.add(cap);

  return { group, shaft, cap, meshes: [shaft, cuff, wrist] };
}

/** 组装一只手为 Group（原点 = 握持点），返回 { group, meshes }。 */
function MakeHand(materials, side, key) {
  const parts = BuildHandGeometry(side, key);
  const group = new THREE.Group();
  group.name = side > 0 ? "HandRight" : "HandLeft";
  // cloth 桶现在恒为空（袖子搬去 MakeSleeve 了），MakePart 对空桶返回 null
  const meshes = [
    MakePart(parts.skin, materials.skin),
    MakePart(parts.cloth, materials.cloth),
  ].filter(Boolean);
  for (const mesh of meshes) group.add(mesh);
  return { group, meshes };
}

// ---------------------------------------------------------------------------
// 武器造型
// ---------------------------------------------------------------------------
//
// 统一局部坐标：**原点 = 右手握持点**，-Z 朝枪口，+Y 朝机匣上方，+X 朝右。
// 原点放在握把上而不是枪托底，是因为所有姿势（腰射/开镜/冲刺）都是绕着握持手转的。

/**
 * 其余栓动步枪的程序化备用形体；汉阳造只使用独立 173R GLB。
 * 长度对应 Data_Weapons：中正式 1.110 / 三八式 1.276。
 */
const RIFLE_SPECS = {
  ZhongZheng: {
    boreY: 0.052, buttZ: 0.2925, muzzleZ: -0.8175,
    barrelR: 0.0086, jacketR: 0,
    rearSightZ: -0.2715, frontSightZ: -0.7750,   // 瞄准基线 503.5 mm（考据值）
    forend: [-0.200, -0.615], handguard: [-0.225, -0.560],
    bands: [-0.440, -0.600], dustCover: false,
    bayonetZ: -0.800, bayonetLen: 0.395,
  },
  Type38: {
    boreY: 0.050, buttZ: 0.2925, muzzleZ: -0.9835,
    barrelR: 0.0079, jacketR: 0,
    rearSightZ: -0.3000, frontSightZ: -0.9450,
    forend: [-0.200, -0.720], handguard: [-0.230, -0.680],
    bands: [-0.480, -0.700], dustCover: true,     // 三八"大盖"：拉栓时随之前后滑
    bayonetZ: -0.965, bayonetLen: 0.510,
  },
};

function BuildBoltRifle(materials, weapon, key) {
  const spec = RIFLE_SPECS[key] || RIFLE_SPECS.ZhongZheng;
  const bore = spec.boreY;
  const steel = [];
  const wood = [];
  const strap = [];
  // near* 三桶 = **开镜时整块藏掉**的零件：它们全都落在眼睛后面或 6.6 cm 近裁面
  // 死区里，画出来只会被切成一片穿帮的截面。分桶而不是按包围盒判 —— 木件/钢件
  // 各自是一个合并网格，按包围盒会把整支枪连照门一起藏掉（这条教训写在
  // _CollectAdsHideParts 的注释里，这里只是把它执行到底）。
  const nearSteel = [];
  const nearWood = [];
  const nearStrap = [];

  // --- 机匣 -----------------------------------------------------------------
  // 高度 50 → 38 mm（真毛瑟机匣外径约 35 mm），中心再下压 2 mm：顶面落到
  // bore+0.017，比瞄准基线（bore+0.032）低 15 mm。**这一条是开镜穿模的正根**：
  // 原来顶面 bore+0.025、基线 bore+0.026 —— 眼睛贴着机匣顶面飞，只高出 1.0 mm，
  // 稍微一晃相机就钻进机匣里，近裁面从机匣正中切一刀，出图上就是准星下方
  // 十几像素处那一大块黑色方料（用户截图里的那团）。
  //
  // 机匣同时进 nearSteel 桶：开镜时眼睛在 rig z=-0.14 上下，机匣前端才到 -0.2175，
  // 也就是整条机匣**几乎全部落在 6.6 cm 的近裁面死区里**，露出来的只有十几毫米
  // 一道被切开的截面。真枪据枪时也看不见机匣（它在视线下方、脸颊后面）。
  steel.push(Box(0.030, 0.038, 0.245, VM_TILE.steel, `${key}rec`, { x: 0, y: bore - 0.002, z: -0.095 }));
  // 机匣环（枪管接进机匣的那一段粗箍），毛瑟系的特征。
  // 也进 near 桶：它后端在 rig z=-0.170，开镜时离眼只有 2.3 cm，被近裁面
  // 从中间切一刀，露出来的是个圆环截面 —— 挂在准星下方十二度处的一个黑圈。
  steel.push(Tube(0.0175, 0.0175, 0.052, 12, VM_TILE.steel, { x: 0, y: bore, z: -0.196 }));

  // --- 枪管 -----------------------------------------------------------------
  const barrelLen = Math.abs(spec.muzzleZ + 0.2175);
  const barrelMidZ = -0.2175 - barrelLen / 2;
  // 20 段而不是 12：枪管是全画面离相机最近的圆柱，12 边形在近端每面宽 50 px，
  // 明暗台阶一眼能数出来 —— 读成方钢不是圆管。多出来的三角形不到 100 个
  steel.push(Tube(spec.barrelR, spec.barrelR * 1.32, barrelLen, 20, VM_TILE.steel,
    { x: 0, y: bore, z: barrelMidZ }));
  if (spec.jacketR > 0) {
    // 汉阳造的薄套筒：包住枪管前 3/4，尾端留出机匣环
    const jacketLen = barrelLen - 0.09;
    steel.push(Tube(spec.jacketR, spec.jacketR, jacketLen, 20, VM_TILE.steel,
      { x: 0, y: bore, z: -0.2575 - jacketLen / 2 }));
  }
  // 枪口帽/护圈
  steel.push(Tube(spec.barrelR * 1.5, spec.barrelR * 1.5, 0.024, 20, VM_TILE.steel,
    { x: 0, y: bore, z: spec.muzzleZ + 0.012 }));

  // --- 木件：护木 + 上护盖 + 枪颈 + 枪托 ------------------------------------
  const forendLen = spec.forend[0] - spec.forend[1];
  wood.push(Box(0.044, 0.050, forendLen, VM_TILE.wood, `${key}fore`,
    { x: 0, y: bore - 0.036, z: (spec.forend[0] + spec.forend[1]) / 2 }));
  // 上护盖的**后端必须在照门前面**。原来三支枪都是 -0.225/-0.230，比照门还靠后
  // 47—70 mm，也就是开镜时它的后端离眼睛只有 6.5—8.8 cm —— 顶面比基线低 4 mm，
  // 在 6.5 cm 处张成 3.5°，往下整个下半屏全是这块木头（用户截图里准星下方那块）。
  // 挪到照门前 45 mm 之后，后端离眼 17 cm 以上，同样 4 mm 的落差只张成 1.3°，
  // 退成基线下方一道朝枪口收拢的窄楔形 —— 那才是据枪时该看到的样子。
  const guardBackZ = Math.min(spec.handguard[0], spec.rearSightZ - 0.045);
  const guardLen = guardBackZ - spec.handguard[1];
  // 上护盖顶面必须**低于瞄准基线**（基线 = bore + 0.026，照门缺口与准星尖都在那儿）。
  // 原来是 y = bore + 0.020、厚 0.020，顶面 bore + 0.030 —— 比基线还高 4 mm。
  // 4 mm 在腰射时看不出来，开镜时护盖近端离眼睛只有 7.7 cm，那 4 mm 张成
  // 整整半个屏幕高：出图上就是横在准星上方、把目标全糊掉的一块木板（实测顶边
  // 落在 y=393 px，而画面中心是 450）。压到 bore + 0.013、厚 0.018，顶面
  // bore + 0.022 —— 比基线低 4 mm，护盖就退成基线下方那道朝枪口收拢的楔形。
  wood.push(Box(0.032, 0.018, guardLen, VM_TILE.wood, `${key}guard`,
    { x: 0, y: bore + 0.013, z: (guardBackZ + spec.handguard[1]) / 2 }));
  // 枪颈（握持处）：从机匣后下方斜向枪托。**在眼睛后面**，开镜时藏。
  nearWood.push(Box(0.038, 0.058, 0.185, VM_TILE.wood, `${key}wrist`, { x: 0, y: bore - 0.040, z: 0.105, rx: 0.055 }));
  // 托底：略下垂 + 加厚，这是"抵肩"的形
  nearWood.push(Box(0.046, 0.106, 0.135, VM_TILE.wood, `${key}butt`,
    { x: 0, y: bore - 0.062, z: spec.buttZ - 0.062, rx: 0.055 }));
  // 托底钢板
  nearSteel.push(Box(0.048, 0.118, 0.010, VM_TILE.steel, `${key}plate`,
    { x: 0, y: bore - 0.065, z: spec.buttZ, rx: 0.055 }));

  // --- 箍、扳机、弹仓 -------------------------------------------------------
  for (let i = 0; i < spec.bands.length; i += 1) {
    steel.push(Box(0.048, 0.058, 0.016, VM_TILE.steel, `${key}band${i}`, { x: 0, y: bore - 0.012, z: spec.bands[i] }));
  }
  nearSteel.push(Box(0.030, 0.010, 0.090, VM_TILE.steel, `${key}tg`, { x: 0, y: bore - 0.072, z: -0.020 }));
  nearSteel.push(Box(0.010, 0.022, 0.010, VM_TILE.steel, `${key}trig`, { x: 0, y: bore - 0.062, z: -0.004 }));
  nearSteel.push(Box(0.038, 0.030, 0.098, VM_TILE.steel, `${key}mag`, { x: 0, y: bore - 0.048, z: -0.100 }));

  // --- 照门与准星（开镜要真的对准画面中心，所以这两个必须共轴）--------------
  // 基线从 bore+0.026 抬到 bore+0.032：机匣压薄之后要把这 6 mm 还给"眼睛离
  // 机匣顶面的余量"，否则压薄的好处又被基线吃回去。真枪的照门缺口本来也在
  // 机匣顶面上方一节（立框表尺的底座有厚度）。
  const sightY = bore + 0.040;
  steel.push(Box(0.030, 0.024, 0.062, VM_TILE.steel, `${key}rsBase`, { x: 0, y: bore + 0.022, z: spec.rearSightZ }));
  // 缺口做成两块小块中间留缝：真的能"看见"缺口，不是一块实心方料
  for (const s of [-1, 1]) {
    steel.push(Box(0.010, 0.014, 0.010, VM_TILE.steel, `${key}rsL${s}`,
      { x: s * 0.0075, y: sightY - 0.002, z: spec.rearSightZ - 0.020 }));
  }
  steel.push(Box(0.005, 0.016, 0.007, VM_TILE.steel, `${key}fs`, { x: 0, y: sightY - 0.003, z: spec.frontSightZ }));
  steel.push(Box(0.026, 0.020, 0.020, VM_TILE.steel, `${key}fsBase`, { x: 0, y: bore + 0.018, z: spec.frontSightZ }));
  // 准星护耳：两片，防止逆光时准星糊在天空里看不见
  for (const s of [-1, 1]) {
    steel.push(Box(0.004, 0.020, 0.018, VM_TILE.steel, `${key}fsEar${s}`,
      { x: s * 0.011, y: sightY - 0.004, z: spec.frontSightZ }));
  }

  // --- 背带（挂在下箍与枪颈之间，垂一小段）---------------------------------
  strap.push(Box(0.026, 0.006, 0.090, VM_TILE.cloth, `${key}sling`, { x: 0, y: bore - 0.060, z: spec.bands[1] + 0.05, rx: -0.5 }));
  nearStrap.push(Box(0.026, 0.006, 0.120, VM_TILE.cloth, `${key}sling2`, { x: 0, y: bore - 0.090, z: -0.30, rx: 0.15 }));

  // --- 可动件：枪机 ---------------------------------------------------------
  // 枪机抬到 bore+0.010：机匣顶面在 bore+0.017，枪机顶就露出 3.5 mm。
  // 原来枪机圆心与膛线轴同高，整根埋在机匣里 —— 开镜时机匣顶是一块光板，
  // 读不出这是栓动枪（真枪的枪机就是压在机匣顶的机槽里、露出上半个圆）。
  const boltPivot = { x: 0, y: bore + 0.010, z: -0.055 };
  const boltGeo = [];
  boltGeo.push(Tube(0.0105, 0.0105, 0.170, 10, VM_TILE.steel, { x: 0, y: bore + 0.010, z: -0.055 }));
  boltGeo.push(Tube(0.0135, 0.0135, 0.022, 10, VM_TILE.steel, { x: 0, y: bore + 0.010, z: 0.038 }));  // 保险/击针尾
  // 拉机柄：斜向右下，这样右手抬手就能抓到（毛瑟直柄、三八式也是直柄）
  boltGeo.push(Box(0.040, 0.012, 0.014, VM_TILE.steel, `${key}bhStem`, { x: 0.020, y: bore + 0.012, z: 0.008, rz: -0.30 }));
  boltGeo.push(Tube(0.011, 0.011, 0.016, 10, VM_TILE.steel, { x: 0.042, y: bore, z: 0.008, rx: Math.PI / 2 }));
  const bolt = MakePart(boltGeo, materials.blued, boltPivot);

  // --- 可动件：三八式防尘盖 -------------------------------------------------
  let dustCover = null;
  if (spec.dustCover) {
    const coverGeo = [Box(0.030, 0.010, 0.150, VM_TILE.steel, `${key}dust`, { x: 0, y: bore + 0.027, z: -0.100 })];
    dustCover = MakePart(coverGeo, materials.steel, { x: 0, y: bore + 0.027, z: -0.100 });
  }

  // --- 刺刀（默认收起）-----------------------------------------------------
  // 为什么默认不挂：上了刺刀全长 1.66 m，枪尖会戳出深度预算之外，走廊里天天插墙。
  // 只在拼刺那一下亮出来，反而更有戏。
  const bayoGeo = [];
  bayoGeo.push(Box(0.014, 0.026, spec.bayonetLen * 0.86, VM_TILE.steel, `${key}blade`,
    { x: 0, y: bore - 0.020, z: spec.bayonetZ - spec.bayonetLen * 0.43 }));
  bayoGeo.push(Box(0.016, 0.030, 0.048, VM_TILE.steel, `${key}bhilt`, { x: 0, y: bore - 0.018, z: spec.bayonetZ + 0.010 }));
  bayoGeo.push(Tube(0.012, 0.012, 0.030, 10, VM_TILE.steel, { x: 0, y: bore, z: spec.bayonetZ + 0.012 }));
  const bayonet = MakePart(bayoGeo, materials.steel, { x: 0, y: bore, z: spec.bayonetZ });
  bayonet.visible = false;

  const group = new THREE.Group();
  AddPart(group, MakePart(steel, materials.steel));
  AddPart(group, MakePart(wood, materials.wood));
  AddPart(group, MakePart(strap, materials.cloth));
  // 眼后那三块单独成网格：腰射时照常画（多 3 个 draw call），
  // 开镜时整块 visible=false（那时反而**省**掉它们）
  const nearParts = [
    MakePart(nearSteel, materials.steel),
    MakePart(nearWood, materials.wood),
    MakePart(nearStrap, materials.cloth),
  ];
  for (const mesh of nearParts) AddPart(group, mesh);
  group.add(bolt);
  if (dustCover) group.add(dustCover);
  group.add(bayonet);

  return {
    group,
    parts: { bolt, dustCover, bayonet },
    // 枪机与防尘盖**不藏**：眼睛退到 30 cm 之后它们落在机匣顶面上、视线正下方，
    // 是据枪画面里唯一能读出"栓动"的细节。藏了机匣顶就成了一块没东西的铁板。
    adsHide: nearParts.filter(Boolean),
    boltTravel: 0.078,
    ejectAt: new THREE.Vector3(0.024, bore + 0.012, -0.030),
    clipSeat: new THREE.Vector3(0, bore + 0.030, -0.150),
    muzzle: new THREE.Vector3(0, bore, spec.muzzleZ - 0.006),
    sight: new THREE.Vector3(0, sightY, spec.rearSightZ - 0.020),
    hands: {
      // 右手在枪颈上（原点附近），左手托前护木
      right: { x: 0.004, y: bore - 0.052, z: 0.010, rx: 0.10, ry: 0.0, rz: -1.52 },
      left: { x: -0.004, y: bore - 0.040, z: (spec.forend[1] + spec.forend[0]) / 2 - 0.02, rx: 0.05, ry: 0.0, rz: 1.60 },
    },
    boltHandle: new THREE.Vector3(0.048, bore - 0.004, 0.008),
  };
}

function BuildZb26(materials, weapon, key) {
  const bore = 0.048;
  const steel = [];
  const wood = [];

  // 机匣（比步枪高，因为要容纳上插弹匣的供弹口）
  steel.push(Box(0.042, 0.062, 0.310, VM_TILE.steel, `${key}rec`, { x: 0, y: bore, z: -0.115 }));
  // 枪管：602 mm，尾段有散热片
  steel.push(Tube(0.0105, 0.0125, 0.602, 12, VM_TILE.steel, { x: 0, y: bore, z: -0.270 - 0.301 }));
  for (let i = 0; i < 6; i += 1) {
    steel.push(Tube(0.0175, 0.0175, 0.008, 12, VM_TILE.steel, { x: 0, y: bore, z: -0.300 - i * 0.026 }));
  }
  // 锥形消焰器
  steel.push(Tube(0.020, 0.013, 0.040, 12, VM_TILE.steel, { x: 0, y: bore, z: -0.850 }));
  // 枪管上方提把（快换枪管用）—— ZB-26 的第二剪影特征
  steel.push(Box(0.020, 0.022, 0.115, VM_TILE.steel, `${key}handleA`, { x: 0, y: bore + 0.034, z: -0.330 }));
  steel.push(Box(0.018, 0.050, 0.026, VM_TILE.steel, `${key}handleB`, { x: 0, y: bore + 0.052, z: -0.286, rx: -0.25 }));

  // 上插弹匣：20 发弧形弹匣**从上方**插入（做成下插就全错了）
  const magGeo = [];
  for (let i = 0; i < 4; i += 1) {
    // 弧度靠 4 段递增倾角堆出来，比真弯管便宜得多，剪影一样是弧的
    magGeo.push(Box(0.026, 0.046, 0.036, VM_TILE.steel, `${key}mag${i}`,
      { x: 0, y: bore + 0.070 + i * 0.045, z: -0.160 - i * 0.009 - i * i * 0.004, rx: -0.055 - i * 0.03 }));
  }
  const magazine = MakePart(magGeo, materials.blued, { x: 0, y: bore + 0.062, z: -0.158 });

  // 照门/准星在**左侧**偏置 —— 因为弹匣占了机匣正上方。
  // 结果是开镜时整支枪偏在画面右边，这不是 bug，是捷克式的真实据枪姿态。
  const sightX = -0.030;
  const sightY = bore + 0.058;
  steel.push(Box(0.024, 0.030, 0.040, VM_TILE.steel, `${key}rs`, { x: sightX, y: bore + 0.036, z: -0.290 }));
  steel.push(Box(0.006, 0.018, 0.008, VM_TILE.steel, `${key}fs`, { x: sightX, y: sightY - 0.004, z: -0.690 }));
  steel.push(Box(0.020, 0.026, 0.016, VM_TILE.steel, `${key}fsBase`, { x: sightX, y: bore + 0.036, z: -0.690 }));

  // 握把 + 扳机 + 枪托：全在眼睛后面（开镜时眼在 rig z≈+0.02），进 near 桶。
  // 不分桶的话这一串会从 z=+0.30 一直伸到相机后面 30 cm，被近裁面从中间切开 ——
  // 出图上就是画面下半部那一大块穿帮的木头（跟栓动步枪那三支是同一个病）。
  const nearSteel = [];
  const nearWood = [];
  nearWood.push(Box(0.034, 0.100, 0.046, VM_TILE.wood, `${key}grip`, { x: 0, y: bore - 0.088, z: 0.010, rx: 0.20 }));
  nearSteel.push(Box(0.030, 0.010, 0.080, VM_TILE.steel, `${key}tg`, { x: 0, y: bore - 0.044, z: -0.030 }));
  // 枪托：ZB-26 的托是直的，托底还有个可折的托肩板
  nearWood.push(Box(0.040, 0.062, 0.230, VM_TILE.wood, `${key}stock`, { x: 0, y: bore - 0.020, z: 0.185 }));
  nearSteel.push(Box(0.046, 0.090, 0.012, VM_TILE.steel, `${key}plate`, { x: 0, y: bore - 0.026, z: 0.300 }));

  // 两脚架：折叠状态贴在枪管下方（巷战里没人架着两脚架跑）
  for (const s of [-1, 1]) {
    steel.push(Box(0.010, 0.010, 0.210, VM_TILE.steel, `${key}bip${s}`,
      { x: s * 0.016, y: bore - 0.026, z: -0.640, ry: s * 0.05 }));
    steel.push(Box(0.026, 0.008, 0.014, VM_TILE.steel, `${key}foot${s}`, { x: s * 0.018, y: bore - 0.030, z: -0.745 }));
  }
  steel.push(Box(0.040, 0.026, 0.030, VM_TILE.steel, `${key}bipMount`, { x: 0, y: bore - 0.020, z: -0.545 }));

  // 拉机柄在右侧
  const boltGeo = [Box(0.030, 0.016, 0.030, VM_TILE.steel, `${key}charge`, { x: 0.030, y: bore - 0.008, z: -0.020 })];
  const bolt = MakePart(boltGeo, materials.blued, { x: 0.030, y: bore - 0.008, z: -0.020 });

  const group = new THREE.Group();
  AddPart(group, MakePart(steel, materials.steel));
  AddPart(group, MakePart(wood, materials.wood));
  const nearParts = [MakePart(nearSteel, materials.steel), MakePart(nearWood, materials.wood)];
  for (const mesh of nearParts) AddPart(group, mesh);
  group.add(magazine);
  group.add(bolt);

  return {
    group,
    parts: { bolt, magazine, dustCover: null, bayonet: null },
    adsHide: nearParts.filter(Boolean),
    boltTravel: 0.062,
    // 抛壳口在下方（这是捷克式的又一个考据点）
    ejectAt: new THREE.Vector3(0.010, bore - 0.048, -0.120),
    clipSeat: new THREE.Vector3(0, bore + 0.075, -0.160),
    muzzle: new THREE.Vector3(0, bore, -0.868),
    sight: new THREE.Vector3(sightX, sightY, -0.290),
    hands: {
      right: { x: 0.004, y: bore - 0.076, z: 0.012, rx: 0.20, ry: 0, rz: -1.52 },
      left: { x: -0.004, y: bore - 0.062, z: -0.330, rx: 0.05, ry: 0, rz: 1.60 },
    },
    boltHandle: new THREE.Vector3(0.046, bore - 0.008, -0.020),
    magPivot: new THREE.Vector3(0, bore + 0.062, -0.158),
  };
}

function BuildServicePistol(materials, weapon, key) {
  const bore = 0.045;
  const steel = [];
  const wood = [];

  // 军用手枪的简化机匣；正式显示使用导入模型。
  steel.push(Box(0.030, 0.038, 0.180, VM_TILE.steel, `${key}rec`, { x: 0, y: bore, z: -0.058 }));
  steel.push(Box(0.030, 0.026, 0.180, VM_TILE.steel, `${key}recTop`, { x: 0, y: bore + 0.030, z: -0.020 }));
  // 枪管
  steel.push(Tube(0.0068, 0.0090, 0.025, 10, VM_TILE.steel, { x: 0, y: bore, z: -0.154 }));
  steel.push(Box(0.030, 0.010, 0.058, VM_TILE.steel, `${key}tg`, { x: 0, y: bore - 0.036, z: -0.008 }));
  steel.push(Box(0.008, 0.020, 0.008, VM_TILE.steel, `${key}trig`, { x: 0, y: bore - 0.028, z: -0.004 }));
  // 击锤（外露）
  steel.push(Box(0.010, 0.024, 0.014, VM_TILE.steel, `${key}hammer`, { x: 0, y: bore + 0.032, z: 0.024, rx: -0.25 }));

  // 握把，弹匣位于握把内
  wood.push(Box(0.032, 0.098, 0.048, VM_TILE.wood, `${key}grip`, { x: 0, y: bore - 0.072, z: 0.026, rx: 0.22 }));
  wood.push(Box(0.032, 0.014, 0.048, VM_TILE.wood, `${key}gripCap`, { x: 0, y: bore - 0.120, z: 0.038, rx: 0.22 }));

  // 表尺照门 + 准星
  const sightY = bore + 0.030;
  steel.push(Box(0.018, 0.014, 0.048, VM_TILE.steel, `${key}rs`, { x: 0, y: bore + 0.020, z: -0.100 }));
  steel.push(Box(0.005, 0.012, 0.006, VM_TILE.steel, `${key}fs`, { x: 0, y: sightY - 0.004, z: -0.164 }));

  const group = new THREE.Group();
  AddPart(group, MakePart(steel, materials.steel));
  AddPart(group, MakePart(wood, materials.wood));

  // 套筒（射击时后座）
  const slideGeo = [Box(0.026, 0.024, 0.090, VM_TILE.steel, `${key}slide`, { x: 0, y: bore + 0.014, z: -0.120 })];
  const bolt = MakePart(slideGeo, materials.blued, { x: 0, y: bore + 0.014, z: -0.120 });
  group.add(bolt);

  return {
    group,
    parts: { bolt, dustCover: null, bayonet: null },
    boltTravel: 0.020,
    ejectAt: new THREE.Vector3(0.014, bore + 0.026, -0.070),
    clipSeat: new THREE.Vector3(0, bore + 0.040, -0.060),
    muzzle: new THREE.Vector3(0, bore, -0.176),
    sight: new THREE.Vector3(0, sightY, -0.100),
    hands: {
      right: { x: 0.004, y: bore - 0.060, z: 0.024, rx: 0.22, ry: 0, rz: -1.52 },
      // 双手托握手枪
      left: { x: -0.030, y: bore - 0.066, z: -0.010, rx: 0.20, ry: 0.35, rz: 1.35 },
    },
    boltHandle: new THREE.Vector3(0.020, bore + 0.026, -0.078),
  };
}

/** 向一个几何桶加入一颗去柄前的铸铁弹体。 */
function AddGrenadeBody(steel, key, x = 0, y = 0, z = -0.055) {
  steel.push(Tube(0.029, 0.029, 0.090, 12, VM_TILE.steel, { x, y, z, rx: 0 }));
  // 巩式质量参差，弹体常见竖向铸造纹（不是德式那种规整滚花）
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    steel.push(Box(0.005, 0.005, 0.086, VM_TILE.steel, `${key}rib${i}`,
      { x: x + Math.cos(a) * 0.029, y: y + Math.sin(a) * 0.029, z }));
  }
}

/** 木柄手榴弹：铸铁弹体 φ58×90 + 木柄 φ29×128，全长 220 mm（考据值）。 */
function BuildGrenadeProp(materials, key, grenadeAsset = null) {
  const imported = CloneGrenadeAsset(grenadeAsset, { firstPerson: true });
  if (imported) {
    // Blender exports the long axis as Z, with the head at -Z.
    // A second quarter turn here put the wooden handle inside the wrist.
    const group = new THREE.Group();
    group.add(imported);
    return group;
  }
  const steel = [];
  const wood = [];
  AddGrenadeBody(steel, key);
  wood.push(Tube(0.0145, 0.0145, 0.128, 10, VM_TILE.wood, { x: 0, y: 0, z: 0.054 }));
  steel.push(Tube(0.016, 0.016, 0.012, 10, VM_TILE.steel, { x: 0, y: 0, z: 0.112 }));

  const group = new THREE.Group();
  AddPart(group, MakePart(steel, materials.steel));
  AddPart(group, MakePart(wood, materials.wood));
  return group;
}

function BuildGrenade(materials, weapon, key, grenadeAsset = null) {
  const group = new THREE.Group();
  const prop = BuildGrenadeProp(materials, key, grenadeAsset);
  // 握在木柄中段，弹体朝前上方
  prop.position.set(0, 0.02, -0.02);
  prop.rotation.set(Math.PI / 2 - 0.35, 0, 0);
  group.add(prop);

  return {
    group,
    parts: { bolt: null, dustCover: null, bayonet: null, grenade: prop },
    boltTravel: 0,
    ejectAt: new THREE.Vector3(0, 0, 0),
    clipSeat: new THREE.Vector3(0, 0, 0),
    muzzle: new THREE.Vector3(0, 0.06, -0.10),
    sight: null,
    hands: {
      right: { x: 0.0, y: -0.008, z: 0.030, rx: 0.30, ry: 0, rz: -1.52 },
      // 左手拉火绳
      left: { x: -0.055, y: -0.030, z: 0.090, rx: 0.10, ry: 0.5, rz: 1.30 },
    },
    boltHandle: new THREE.Vector3(0, 0, 0),
  };
}

/**
 * 集束手榴弹：一枚完整木柄弹作引信，六枚去柄弹围成一圈，再用两道麻绳扎紧。
 *
 * 台儿庄的记录是「五至七枚去柄捆在一枚带柄弹周围」，因此不能只是把普通
 * 手榴弹放大；第一人称和飞行中的剪影都必须看得出是能打战车的集束。
 */
function BuildGrenadeBundle(materials, weapon, key) {
  const steel = [];
  const wood = [];
  AddGrenadeBody(steel, `${key}core`);
  wood.push(Tube(0.0145, 0.0145, 0.128, 10, VM_TILE.wood, { x: 0, y: 0, z: 0.054 }));
  steel.push(Tube(0.016, 0.016, 0.012, 10, VM_TILE.steel, { x: 0, y: 0, z: 0.112 }));
  for (let i = 0; i < 6; i += 1) {
    const a = (i / 6) * Math.PI * 2;
    AddGrenadeBody(steel, `${key}satellite${i}`, Math.cos(a) * 0.057, Math.sin(a) * 0.057, -0.055);
  }

  const group = new THREE.Group();
  AddPart(group, MakePart(steel, materials.steel));
  AddPart(group, MakePart(wood, materials.wood));
  // 两道结实的麻绳压住六颗去柄弹；用木材质比另开一套视图模型材质更稳。
  for (const z of [-0.080, -0.030]) {
    const rope = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.005, 6, 18), materials.wood);
    rope.position.z = z;
    group.add(rope);
  }
  // Preserve the measured 29 mm wooden handle and the full seven-head volume.
  // The view pose positions the bundle; shrinking it also shrank the grip.
  group.position.set(0.050, -0.030, -0.140);
  group.rotation.set(-0.35, 0, 0);

  return {
    group,
    parts: { bolt: null, dustCover: null, bayonet: null, grenade: group },
    boltTravel: 0,
    ejectAt: new THREE.Vector3(0, 0, 0),
    clipSeat: new THREE.Vector3(0, 0, 0),
    muzzle: new THREE.Vector3(0, 0.06, -0.12),
    sight: null,
    hands: {
      right: { x: 0.0, y: -0.008, z: 0.030, rx: 0.30, ry: 0, rz: -1.52 },
      left: { x: -0.075, y: -0.035, z: 0.090, rx: 0.10, ry: 0.5, rz: 1.30 },
    },
    boltHandle: new THREE.Vector3(0, 0, 0),
  };
}

/** 大刀后备几何：右侧参考型，宽刃、短吞口、带孔全茎柄。主路径读取 TZM 模型。 */
function BuildDadao(materials, weapon, key) {
  const blade = [];
  const grip = [];
  const cloth = [];

  // 刀身：从护手处 40 mm 渐宽到前段 68 mm，刀尖斜切并保留钝口。
  const segments = 5;
  const bladeLen = 0.595;
  for (let i = 0; i < segments; i += 1) {
    const t0 = i / segments;
    const width = Mix(0.040, 0.068, Math.pow(t0, 0.72));
    const segLen = bladeLen / segments;
    blade.push(Box(0.0058, width, segLen * 1.02, VM_TILE.steel, `${key}blade${i}`,
      { x: 0, y: -0.003 - i * 0.005, z: -0.115 - segLen * (i + 0.5) }));
  }
  // 斜切刀尖
  blade.push(Box(0.0052, 0.052, 0.070, VM_TILE.steel, `${key}tip`, { x: 0, y: -0.030, z: -0.740, rx: 0.30 }));
  // 刀背加厚（5—6 mm，宽厚是西北军大刀的特征，不做薄片）
  blade.push(Box(0.0075, 0.010, bladeLen, VM_TILE.steel, `${key}spine`, { x: 0, y: 0.025, z: -0.115 - bladeLen / 2 }));

  // 短吞口 + 宽全茎；Torus 与宽柄尾重叠，视觉上是一只穿孔。
  blade.push(Box(0.014, 0.055, 0.018, VM_TILE.steel, `${key}guard`, { x: 0, y: 0, z: -0.106 }));
  blade.push(Box(0.010, 0.050, 0.255, VM_TILE.steel, `${key}tang`, { x: 0, y: 0, z: 0.030 }));

  grip.push(Box(0.014, 0.040, 0.185, VM_TILE.wood, `${key}grip`, { x: 0, y: 0, z: 0.020 }));
  blade.push(new THREE.TorusGeometry(0.017, 0.005, 6, 14).rotateY(Math.PI / 2).translate(0, 0, 0.145));
  cloth.push(Box(0.016, 0.048, 0.014, VM_TILE.cloth, `${key}wrap`, { x: 0, y: 0, z: -0.092 }));

  const group = new THREE.Group();
  AddPart(group, MakePart(blade, materials.blade));
  AddPart(group, MakePart(grip, materials.grip));
  AddPart(group, MakePart(cloth, materials.redCloth));

  return {
    group,
    parts: { bolt: null, dustCover: null, bayonet: null },
    boltTravel: 0,
    ejectAt: new THREE.Vector3(0, 0, 0),
    clipSeat: new THREE.Vector3(0, 0, 0),
    muzzle: new THREE.Vector3(0, 0.01, -0.70),
    sight: null,
    hands: {
      // 双手握柄：右手在上（靠护手），左手在下（靠铁环）。
      // ry = π 与 Data_FpsArmPoses 的大刀接触轴一致：小臂要顺着刀柄往身体方向
      // 伸，不能顺着刀身伸。这条是模型读不到时的退路，两边得给同一个手位。
      right: { x: 0, y: 0, z: -0.055, rx: 0, ry: Math.PI, rz: -1.52 },
      left: { x: 0, y: 0, z: 0.055, rx: 0, ry: Math.PI, rz: 1.60 },
    },
    boltHandle: new THREE.Vector3(0, 0, 0),
  };
}

const BUILDERS = {
  ZhongZheng: BuildBoltRifle,
  Type38: BuildBoltRifle,
  Zb26: BuildZb26,
  ServicePistol: BuildServicePistol,
  Grenade: BuildGrenade,
  GrenadeBundle: BuildGrenadeBundle,
  Dadao: BuildDadao,
};

// ---------------------------------------------------------------------------
// 用 Blender 出的 TZM 模型当第一人称的枪身
//
// **哪些枪能换、哪些不能，是由模型的结构决定的，不是懒。**
// _blender 出的武器模型 joints 全是 0（见 Data_Meshes 的 MESHES 表），也就是说
// 整把枪烘成一块静态几何，拉机柄是**焊死在钢件里**的。第一人称的栓动步枪
// （中正式 / 汉阳造 / 三八式）、捷克式、手枪都有一个会动的枪机：每打一发，
// bolt 这个 Group 要后拉 boltTravel、从 ejectAt 抛一枚壳出去，三八式还要滑开防尘盖。
// 换成模型 = 这些全没了，而且模型自带的那个拉机柄还会跟我们的枪机重叠成两个手柄。
// 大刀没有可动件，换过去零损失。普通手榴弹改走 Script_GrenadeAsset 的 CC-BY
// GLB（加载失败才退回 BuildGrenade 的程序化形），不能再被旧 Grenade.tzm 覆盖。
// 中正式 / 汉阳造 / 手枪走导入的
// 历史枪模：剪影对了，拉栓动画暂时没有（模型 joints 仍是 0）。
const MODEL_FP = new Set([
  "Dadao",
  "ZhongZheng", "HanYang", "Type38", "Zb26", "ServicePistol",
  "Type11", "Type92Hmg", "OfficerSwordSet",
]);

/** 模型里的材质名 -> 视图模型这套材质。加载器不造材质，名字得在这里落地。 */
const VM_MATERIAL_BY_MESH = {
  zb26Steel: "zb26Steel", zb26Wood: "zb26Wood",
  steel: "steel", blade: "blade", grip: "grip", dadao: "dadao", wood: "wood", accessory: "cloth", red: "redCloth",
  leather: "leather", uniform: "cloth", skin: "skin", helmet: "steel",
  accentA: "redCloth", accentB: "brass", shoe: "leather",
  lqOfficerSword: "lqOfficerSword",
  lqType11AmmoBox: "lqType11AmmoBox", lqType11Body: "lqType11Body",
  lqType11BodyAlt: "lqType11BodyAlt", lqType11Fore: "lqType11Fore",
  type11Exterior: "type11Exterior",
  type92Exterior: "type92Exterior",
  lqMediumMortar: "lqMediumMortar", lqWeaponPlain: "lqWeaponPlain",
};

// Physical iron sight repairs for source meshes whose authored mount sits above
// the actual front blade. Each post extends from its existing metal base; the
// rear has a real open notch. Both share one horizontal sight plane, so aiming
// does not depend on a HUD dot or a made-up invisible mount.
const IRON_SIGHT_REPAIRS = {
  ZhongZheng: { x: 0, y: 0.072, frontZ: -0.8355, frontBase: 0.048, rearZ: -0.2804, rearBase: 0.048 },
  HanYang: { x: 0, y: 0.072, frontZ: -0.9603, frontBase: 0.049, rearZ: -0.3506, rearBase: 0.057 },
  Type38: { x: 0, y: 0.070, frontZ: -0.9882, frontBase: 0.052, rearZ: -0.310, rearBase: 0.050 },
  Zb26: { x: -0.0234, y: 0.095, frontZ: -0.836, frontBase: 0.060, rearZ: -0.205, rearBase: 0.061 },
  ServicePistol: { x: 0, y: 0.052, frontZ: -0.164, frontBase: 0.044, rearZ: 0.014, rearBase: 0.046 },
  Type11: { x: 0.00145, y: 0.157, frontZ: -0.7426, frontBase: 0.102, rearZ: -0.2022, rearBase: 0.129 },
  Type92Hmg: { replaceBlade: true, x: 0, y: 0.104, frontZ: -0.5901, frontBase: 0.076, rearZ: -0.1718, rearBase: 0.080 },
};

const TYPE11_EXTERIOR_IRON_SIGHTS = {
  x: 0.019, y: 0.094, frontZ: -0.7426, frontBase: 0.056, rearZ: -0.2022, rearBase: 0.062,
};

const TYPE92_EXTERIOR_IRON_SIGHTS = {
  ...IRON_SIGHT_REPAIRS.Type92Hmg, frontZ: -.5038, frontBase: .086, rearZ: .186, rearBase: .074,
};

function RepairIronSights(group, materials, key, sight, spec = IRON_SIGHT_REPAIRS[key]) {
  if (!spec || !sight) return null;
  const width = key === "Type11" ? 0.004 : 0.003;
  const AddPart = (name, x, y, z, sx, sy, sz) => {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), materials.steel);
    mesh.name = `VmIronSight_${name}`;
    mesh.position.set(x, y, z);
    group.add(mesh);
    return mesh;
  };
  const sourceFront = [];
  let sourceTop = -Infinity;
  group.traverse((mesh) => {
    if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
    const pos = mesh.geometry.attributes.position;
    for (let i = 0; i < pos.count; i += 1) {
      if (Math.abs(pos.getX(i) - spec.x) <= 0.004
        && Math.abs(pos.getZ(i) - spec.frontZ) <= 0.016
        && pos.getY(i) > spec.frontBase && pos.getY(i) < (spec.sourceCeiling || Infinity)) {
        sourceTop = Math.max(sourceTop, pos.getY(i));
        sourceFront.push({ mesh, index: i });
      }
    }
  });
  const frontMeshes = new Set();
  const topXs = sourceFront.filter(({ mesh, index }) => mesh.geometry.attributes.position.getY(index) >= sourceTop - 0.00005)
    .map(({ mesh, index }) => mesh.geometry.attributes.position.getX(index));
  const bladeCenter = topXs.length ? (Math.min(...topXs) + Math.max(...topXs)) / 2 : spec.x;
  if (!spec.replaceBlade && sourceFront.length && sourceTop > spec.frontBase + 0.001) {
    // Stretch only the authored blade above its metal foot. Private geometry
    // keeps third-person instances and their shared loader cache untouched.
    for (const { mesh, index } of sourceFront) {
      if (!frontMeshes.has(mesh)) { mesh.geometry = mesh.geometry.clone(); frontMeshes.add(mesh); }
      const pos = mesh.geometry.attributes.position;
      const heightFraction = pos.getY(index) >= sourceTop - 0.00005 ? 1
        : (pos.getY(index) - spec.frontBase) / (sourceTop - spec.frontBase);
      pos.setX(index, pos.getX(index) + (spec.x - bladeCenter) * heightFraction);
      pos.setY(index, spec.frontBase + heightFraction * (spec.y - spec.frontBase));
      pos.needsUpdate = true;
    }
    for (const mesh of frontMeshes) { mesh.geometry.computeVertexNormals(); mesh.geometry.computeBoundingBox(); mesh.geometry.computeBoundingSphere(); }
  } else {
    // Type92 has no solid central blade in the imported sight crown. Complete
    // a missing surface with a post on its metal foot.
    frontMeshes.add(AddPart("FrontBlade", spec.x, (spec.y + spec.frontBase) / 2, spec.frontZ,
      width, spec.y - spec.frontBase, 0.004));
  }
  const front = [...frontMeshes];
  // A narrow notch lets the front blade and daylight on both sides remain visible.
  const gap = 0.0045;
  const rearWidth = 0.005;
  const rear = [-1, 1].map((side) => AddPart(side < 0 ? "RearLeft" : "RearRight",
    spec.x + side * (gap + rearWidth) / 2, (spec.y + spec.rearBase) / 2,
    spec.rearZ, rearWidth, spec.y - spec.rearBase, 0.005));
  const notchDepth = 0.003;
  AddPart("RearBase", spec.x, (spec.rearBase + spec.y - notchDepth) / 2, spec.rearZ,
    gap + rearWidth * 2, spec.y - spec.rearBase - notchDepth, 0.009);
  sight.set(spec.x, spec.y, sight.z);
  return { front, rear, frontRegion: { x: spec.x, z: spec.frontZ, base: spec.frontBase } };
}

/**
 * 拿一个 TZM 文档搭第一人称的 rig。契约与 BuildBoltRifle 那几个完全一致，
 * 所以 Equip / 开镜 / 枪口焰 / 深度预算一行都不用改。读不到就返回 null，
 * 调用方退回手搭的 rig —— 少一个模型不能让人空着手。
 */
// Split only the private first-person geometry. The exported world model and
// its triangle count stay unchanged; the animated part keeps the original UVs.
function SplitFpsMechanism(group, key, name, pivot, select) {
  group.updateMatrixWorld(true);
  const parent = new THREE.Group(); parent.name = `${name}Pivot`;
  parent.position.copy(pivot);
  const moving = new THREE.Group(); moving.name = name; parent.add(moving);
  const sources = [];
  group.traverse((mesh) => { if (mesh.isMesh && mesh.name.startsWith(`${key}_`)) sources.push(mesh); });
  const inverse = group.matrixWorld.clone().invert();
  for (const mesh of sources) {
    const geometry = mesh.geometry, position = geometry.attributes.position, index = geometry.index;
    const transform = inverse.clone().multiply(mesh.matrixWorld);
    const vertices = Array.from({length: position.count}, (_, i) => new THREE.Vector3().fromBufferAttribute(position,i).applyMatrix4(transform));
    const stay = [], move = [], center = new THREE.Vector3();
    for (let i=0;i<(index?.count || position.count);i+=3) {
      const tri = [0,1,2].map((j)=>index ? index.getX(i+j) : i+j);
      center.copy(vertices[tri[0]]).add(vertices[tri[1]]).add(vertices[tri[2]]).multiplyScalar(1/3);
      (select(center,mesh.name,tri.map((n)=>vertices[n])) ? move : stay).push(...tri);
    }
    if (!move.length) continue;
    const subset = indices => {
      const compact = new THREE.BufferGeometry(), remap = new Map(), order = [];
      compact.setIndex(indices.map(index => {
        if (!remap.has(index)) { remap.set(index,order.length); order.push(index); }
        return remap.get(index);
      }));
      for (const [attributeName,attribute] of Object.entries(geometry.attributes)) {
        const values = new attribute.array.constructor(order.length*attribute.itemSize);
        order.forEach((oldIndex,index) => {
          for (let item=0;item<attribute.itemSize;item++) values[index*attribute.itemSize+item]=attribute.getComponent(oldIndex,item);
        });
        compact.setAttribute(attributeName,new THREE.BufferAttribute(values,attribute.itemSize,attribute.normalized));
      }
      return compact;
    };
    const fixed = subset(stay);
    fixed.computeBoundingBox(); fixed.computeBoundingSphere(); mesh.geometry = fixed;
    const part = subset(move).applyMatrix4(transform).translate(-pivot.x,-pivot.y,-pivot.z);
    part.computeBoundingBox(); part.computeBoundingSphere();
    const child = new THREE.Mesh(part,mesh.material); child.name = `${name}_${mesh.name}`; child.frustumCulled=false; moving.add(child);
    geometry.dispose();
  }
  if (!moving.children.length) return null;
  group.add(parent);
  return moving;
}

function BuildFromModel(materials, weapon, key, doc, authoredAsset=null) {
  const armPose = FpsArmPose(key);
  if (!armPose) throw new Error(`缺少逐枪第一人称姿势数据：${key}`);
  const table = {};
  for (const [meshName, vmName] of Object.entries(VM_MATERIAL_BY_MESH)) {
    if (materials[vmName]) table[meshName] = materials[vmName];
  }
  let built = null;
  try {
    // Preserve mechanical node boundaries while building private FPS geometry.
    built = key==='HanYang' ? InstantiateHanYang173R(authoredAsset) : key==='Type38'
      ? InstantiateType38_511(authoredAsset) : InstantiateModel(doc, { materials: table, batch: false });
  } catch (error) {
    if(key==='HanYang'||key==='Type38')throw error;
    console.warn(`[Viewmodel] ${key} 模型实例化失败：${String(error).slice(0, 160)}`);
    return null;
  }
  if (!built || !built.nodes.has("muzzle")) return null;
  // 视模的枪永远不投世界影子（非等比压缩过的假枪，见 Script_FirstPersonSelfShadow 头注）。173R 的实例化给世界枪用，
  // 默认 castShadow=true，2026-10-25 接进视模后地上就多了一支放大的假枪影。玩家的枪影由 Script_FirstPersonShadow 按真实尺寸投。
  built.root.traverse((mesh) => { if (mesh.isMesh) mesh.castShadow = false; });

  const group = new THREE.Group();
  group.name = `VmModel_${key}`;
  built.root.position.set(0, 0, 0);
  built.root.rotation.set(0, 0, 0);
  group.add(built.root);
  // group 还没进场景，它的 matrixWorld 就是单位阵 —— 于是挂点的 matrixWorld
  // 读出来正好是 rig 局部坐标，正是 muzzle / hands 要的那个空间。
  group.updateMatrixWorld(true);
  const Mount = (name, fallback) => {
    const node = built.nodes.get(name);
    if (!node) return fallback || null;
    return new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
  };
  const gripR = Mount("gripR", new THREE.Vector3());
  const gripL = Mount("gripL", gripR.clone());
  const sight = Mount("sight", null);
  const type11Exterior = key === "Type11" && doc?.meshes.some((mesh) => mesh.material === "type11Exterior");
  if (key === "Type11" && !type11Exterior) {
    // Imported source was offset from its grip/bore mounts: measure the muzzle
    // ring centre, then move only the private mesh geometry back onto that frame.
    built.root.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.geometry) return;
      mesh.geometry = mesh.geometry.clone();
      mesh.geometry.translate(-0.06315, -0.146, 0);
    });
  }
  const type92Exterior = key === "Type92Hmg" && doc.meshes.some((mesh) => mesh.material === "type92Exterior");
  if (key === "Type92Hmg" && !type92Exterior) {
    // Lower the upright range ladder to its folded battle-sight position.
    built.root.traverse((mesh) => {
      if (!mesh.isMesh || !mesh.geometry?.attributes.position) return;
      mesh.geometry = mesh.geometry.clone();
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 1) {
        if (pos.getY(i) > 0.100 && pos.getZ(i) > -0.190 && pos.getZ(i) < -0.070
          && Math.abs(pos.getX(i)) < 0.040) {
          const height = pos.getY(i) - 0.100;
          pos.setY(i, 0.084 + (pos.getZ(i) + 0.130) * 0.12);
          pos.setZ(i, -0.130 - height);
        }
      }
      pos.needsUpdate = true;
      mesh.geometry.computeVertexNormals();
      mesh.geometry.computeBoundingBox();
      mesh.geometry.computeBoundingSphere();
    });
  }
  const authoredFront = built.nodes.get("frontSight"), authoredRear = built.nodes.get("rearSight");
  let ironSights;
  if ((key === "Zb26" || authoredAsset) && authoredFront && authoredRear) {
    const CollectMeshes = (root) => { const list = []; root.traverse((mesh) => { if (mesh.isMesh) list.push(mesh); }); return list; };
    ironSights = { front: CollectMeshes(authoredFront), rear: CollectMeshes(authoredRear),
      frontRegion: key==='Type38' ? TYPE38_511.frontSightRegion : authoredAsset ? {x:0,z:-0.965,base:0.0458} : { x: sight.x, z: -0.836, base: 0.060 } };
  } else ironSights = RepairIronSights(group, materials, key, sight,
    type11Exterior ? TYPE11_EXTERIOR_IRON_SIGHTS : type92Exterior ? TYPE92_EXTERIOR_IRON_SIGHTS : undefined);
  const magazine = Mount("magazine", new THREE.Vector3(0, 0, -0.08));
  // ADS eye relief keeps the complete stock in front of the camera. Hiding the
  // rear submesh exposes its uncapped inner faces and makes the rifle look cut.
  const adsHide = [];
  const isBoltRifle = weapon?.kind === "boltRifle";
  const mechanism = {
    ZhongZheng: { pivot:[0,0.040,-0.115], handle:[0.030,0.010,-0.115], cutX:0.016, width:0.012, seat:[0,0.040,-0.083] },
    HanYang: HANYANG_173R.mechanism,
    Type38: TYPE38_511.mechanism,
    Zb26: { pivot:[0,-0.005,-0.176], handle:[0.034,-0.005,-0.176], cutX:0.016, width:0.010, seat:[0,0.115,-0.228] },
  }[key];
  let boltProxy = null;
  let magazinePart = null;
  let boltHandleNode = null;
  let cockingPiece = null;
  let hopperFollower = null;
  let operatingHandle = null,operatingHandleContact = null;
  if (mechanism) {
    const pivot = new THREE.Vector3().fromArray(mechanism.pivot);
    const authoredHandle = built.nodes.get("boltHandle");
    const authoredBolt = built.nodes.get("boltBody");
    if (authoredHandle || authoredBolt) {
      const parent = new THREE.Group(); parent.name = `VmBolt_${key}Pivot`;
      parent.position.copy(pivot); group.add(parent);
      boltProxy = new THREE.Group(); boltProxy.name = `VmBolt_${key}`;
      parent.add(boltProxy);
      // The authored closed islands must move intact, including their socket.
      group.updateMatrixWorld(true);
      if (authoredHandle) boltProxy.attach(authoredHandle);
      if (authoredBolt) boltProxy.attach(authoredBolt);
      const authoredCocking = built.nodes.get("cockingPiece");
      if (authoredCocking) {
        cockingPiece = new THREE.Group(); cockingPiece.name = `VmCocking_${key}`;
        parent.add(cockingPiece);
        cockingPiece.attach(authoredCocking);
      }
    } else boltProxy = SplitFpsMechanism(group,key,`VmBolt_${key}`,pivot,
      (p,name)=>name.endsWith("steel") && p.x>mechanism.cutX && Math.abs(p.z-pivot.z)<mechanism.width
        && p.y>Math.min(mechanism.handle[1],pivot.y)-0.015 && p.y<Math.max(mechanism.handle[1],pivot.y)+0.015);
    if (boltProxy) {
      boltHandleNode = new THREE.Object3D(); boltHandleNode.name=`VmBoltContact_${key}`;
      boltHandleNode.position.fromArray(mechanism.handle).sub(pivot); boltProxy.add(boltHandleNode);
    }
  }
  if (key === "Zb26") {
    const authoredMagazine = built.nodes.get("magazineBody");
    if (authoredMagazine) {
      group.updateMatrixWorld(true);
      group.attach(authoredMagazine);
      authoredMagazine.name = "VmMagazine_Zb26";
      magazinePart = authoredMagazine;
    } else magazinePart = SplitFpsMechanism(group,key,"VmMagazine_Zb26",new THREE.Vector3(),
      (p)=>p.y>0.071 && p.z< -0.166 && p.z> -0.30 && Math.abs(p.x)<0.021);
  }
  if (key === "ServicePistol") boltProxy = SplitFpsMechanism(group,key,"VmSlide_ServicePistol",new THREE.Vector3(),
    (p,name,vertices)=>name.endsWith("steel") && vertices.every(v=>v.y>=0.0179) && p.z> -0.11 && p.z<0.035);
  if(key === "Type11") {
    hopperFollower = built.nodes.get("hopperFollower") || SplitFpsMechanism(group,key,"VmHopperFollower",
      new THREE.Vector3().fromArray(FPS_HOPPER_RELOAD.followerPivot),
      (p,name,vertices)=>name.endsWith("lqType11AmmoBox") && (vertices.every(v=>v.y>.020)
        || vertices.every(v=>v.x>-.079 && v.x<-.061 && v.y>-.011)));
    if (!type11Exterior) hopperFollower?.traverse(mesh=>{if(mesh.isMesh)mesh.material=materials.lqType11Follower;});
    operatingHandle=built.nodes.get("operatingHandle") || null;
    operatingHandleContact=built.nodes.get("fpsOperatingHandleContact") || null;
  }
  const boltHandle = mechanism ? new THREE.Vector3().fromArray(mechanism.handle) : sight
    ? sight.clone().add(new THREE.Vector3(0.046, -0.010, 0.135))
    : new THREE.Vector3(0.046, 0.035, -0.04);
  const ejectAt = Mount("ejection", null) || (sight
    ? sight.clone().add(new THREE.Vector3(0.026, 0.004, 0.055))
    : new THREE.Vector3(0.026, 0.035, -0.06));
  const clipSeat = magazine.clone();
  // Box magazines enter at the grip heel; stripper clips enter above the action.
  if (!armPose.actions.reload?.handPath) clipSeat.y += 0.045;
  if (mechanism) clipSeat.fromArray(mechanism.seat);
  const feedMouth = Mount("feedMouth", null);
  if (feedMouth) clipSeat.copy(feedMouth);
  const boltOpenMount = Mount("boltOpen", null);
  const authoredHopperSeat = Mount("hopperSeat", null);
  if (key === "Type11") {
    clipSeat.fromArray(FPS_HOPPER_RELOAD.seat);
    if (authoredHopperSeat) {
      clipSeat.copy(authoredHopperSeat);
      clipSeat.x -= 2 * FPS_RELOAD_PROPS.profiles.Type38.spacing;
    }
  }
  if (key === "Type92Hmg") clipSeat.fromArray(STRIP_FEED_RELOAD.seat);
  const hr = armPose.contacts.right;
  const hl = armPose.contacts.left;

  return {
    group,
    parts: { bolt: boltProxy, cockingPiece, magazine: magazinePart, hopperFollower, operatingHandle, dustCover: key==='Type38'?built.nodes.get('dustCover'):null, bayonet: null },
    operatingHandleContact,operatingHandleTravel:Mount("operatingHandleStroke",null)?.z || 0,
    boltTravel: isBoltRifle ? boltOpenMount?.z || 0.078 : key === "ServicePistol" ? 0.030 : key === "Zb26" ? 0.060 : 0,
    boltHandleNode,
    ejectAt,
    clipSeat,
    muzzle: Mount("muzzle", new THREE.Vector3(0, 0, -0.2)),
    // 大刀与手榴弹的模型没有 sight，仍会退化成“举到眼前”；导入枪模则必须读取
    // 已经写进 TZM 的 sight 挂点。过去这里硬编码 null，三把新枪都丢了铁瞄。
    sight,
    aimRotation: authoredAsset ? (key==='Type38'?TYPE38_511:HANYANG_173R).aimRotation : null,
    assetVersion: authoredAsset ? (key==='Type38'?TYPE38_511:HANYANG_173R).version : null,
    hands: {
      right: { x: hr.position[0], y: hr.position[1], z: hr.position[2], rx: hr.rotation[0], ry: hr.rotation[1], rz: hr.rotation[2] },
      left: { x: hl.position[0], y: hl.position[1], z: hl.position[2], rx: hl.rotation[0], ry: hl.rotation[1], rz: hl.rotation[2] },
    },
    boltHandle,
    adsHide,
    ironSights,
    source: "model",
  };
}

// 上刺刀那套动作用到的几个数（口径见 docs/Data_Bayonet.md「动画」一节）。
//
// SHEATH_HAND：左手离开护木、下探取刀那一下的手位（枪局部坐标，原点是右手握把）。
//   **不能真摆到腰上**：整副手臂是挂在枪身下面的（没有躯干可参照），把手位摆到
//   腰的高度就等于摆到相机前 20 cm —— 出图上是一只手糊满半个屏幕、腕子还被近裁面
//   切开。所以这一下只是"从护木上松开、往下沉一截"，落点仍在枪的前下方。
// BAYONET_SLIDE_Z：**左手到不了枪口，所以最后一段由刀自己走。**
//   实测这副手臂 bicep→forearm→wrist 一共 0.624 m，而枪口离左肩 1.0 m 上下。
//   试过把左肩再往枪口送（送 0.08 m 就够手摸到枪口了），代价是蒙皮把肩到大臂
//   那一段拉出一片鱼鳍横在画面左边缘 —— 这副手臂没有躯干，肩一挪就露馅。
//   于是口径定成：手推到伸得到的最前面（枪管中段），刀从那儿沿枪管滑进枪口环，
//   读起来是"手把刀往枪口一推、咔哒一声扣住"。别再去挪肩，出图会告诉你为什么。
// BAYONET_CARRY：上了刺刀之后改端"刺杀预备"（只加在腰射姿态上）。
//
//   **这一条是"上了刺刀枪却一点变化都没有"的解，而且它必须给这么大。**
//   刀是顺着枪管指出去的，而腰射时枪管几乎就顺着视线方向 —— 半米长的刀在屏幕上
//   被自己的枪管挡得一干二净。逐档量过（涂红刀件数可见像素，见 docs/Data_Bayonet.md
//   「为什么姿态要动这么大」）：腰射 1 px、开镜 0、冲刺 0、劈刺出招 0 —— 也就是说
//   在**任何**姿态下玩家都看不见自己上了刺刀。而这条曲线不是线性的，是一道坎：
//     ry 0.15→7 px，0.30→4，0.45→23，0.52→26，**0.55→91，0.60→224**
//   —— 刀身要么整条藏在枪管剪影后面，要么整条露出来，中间没有"露一半"这一档。
//   所以给不到 0.55 就等于没给。抬高枪口（rx）同理：0.20→12、0.30 配 0.55→239。
//
//   这也正是端着刺刀的兵真实的持枪法：刺杀预备是把枪斜端在身前、枪口朝左上，
//   不是端平了顺着自己的视线。**代价**是枪口离准心远了：腰射时枪口在准心左上约
//   250 px。这是自觉的取舍 —— 上不上刺刀是玩家自己按 X 决定的，
//   而开镜姿态一个数都没动（照门落屏幕正中那条恒等式还是恒等式）。
//   出招那一下（melee）会把这份姿态压掉大半，枪重新对着准心捅出去。
const SHEATH_HAND = new THREE.Vector3(0.010, -0.150, -0.470);
// 刀扣上去的最后一段行程（米，沿枪管往前滑）。
const BAYONET_SLIDE_Z = 0.145;
const BAYONET_CARRY = { px: 0.010, py: -0.028, pz: 0.035, rx: 0.275, ry: 0.575, rz: 0.100 };
// 出招时把"刺杀预备"压掉多少（0 = 完全压平）。留一点点斜度，收招回位才不生硬。
const BAYONET_CARRY_STRIKE = 0.22;

function PoseKindOf(weapon) {
  if (!weapon) return "rifle";
  if (weapon.kind === "lmg" || weapon.kind === "hmg") return "lmg";
  if (weapon.kind === "pistol") return "pistol";
  if (weapon.kind === "throwable") return "throwable";
  if (weapon.kind === "melee") return "melee";
  return "rifle";
}

// ---------------------------------------------------------------------------
// 主体
// ---------------------------------------------------------------------------

export class Viewmodel {
  /**
   * @param {MaterialLibrary} library Script_Materials 的材质库（已 Prepare）
   * @param {object} options fov 视图模型的观感 FOV；depthBudget 允许伸出眼前多少米
   */
  constructor(library, {
    fov = 55, depthBudget = 0.90, autoBolt = true, seed = "viewmodel", meshDocs = null,
    riggedAssets = null, grenadeAsset = null, hanYangAsset = riggedAssets?.hanYang173R ?? null,
  } = {}) {
    this.library = library;
    // 解码好的 TZM 文档（ActorFactory.PreloadMeshes 已经拉过一遍，这里复用同一份，
    // 不再自己 fetch —— 同一个模型解码两次是白花的内存与开机时间）。
    this.meshDocs = meshDocs;
    this.hanYang173R=hanYangAsset;
    this.type38=riggedAssets?.type38??null;
    this.grenadeAsset = grenadeAsset;
    this.rigSource = "box";
    this.materials = BuildMaterials(library);
    this.fov = fov;
    this.depthBudget = depthBudget;
    this.autoBolt = autoBolt;
    this.seed = seed;

    // --- 层级：每一层只负责一件事，调试时能单独关掉任意一层 ------------------
    this.root = new THREE.Group();
    // 视图模型用自己的 FOV 缩放摆在近裁面内，它的深度不是世界深度：真按它的视深
    // 写进预通道，开镜近景 DOF 会把正在瞄的枪糊掉、运动模糊按 0.2 m 的视差把枪拖花。
    //
    // 但**不能因此把它从预通道里划掉**。以前这里调 MarkNoPrepass，那只是"不换材质"，
    // 枪照样被画进 rtNormalDepth，写的是自己的光照颜色（当法线用是垃圾）——
    // Debug Rendering 的法线/视深/AO 于是要么一团噪声要么一片空洞。
    // 现在交给 Script_Post.MarkForegroundPrepass：真法线 + 常数近景深度标签。
    //
    // 只遍历 this.root 就够，但**必须在 Equip 之后调**：构造完成时树里只有抛壳池
    // 和弹夹道具，手、枪身、枪口焰要到 Equip() 里才建出来。Equip() 末尾自己会再调
    // 一次，调用方怎么调都不会漏。
    //（顺带修掉一个隐患：老写法遍历 this.materials，而那张表里的
    // `library.Get(name, {})` 是**与世界共用的同一个实例** —— 给它标上
    // allowOverride=false，世界里用同一份材质的物件会一起掉出预通道。）
    this.markForegroundPrepass = () => {
      // 同一趟顺手把第一人称树里的**外来 GLB**（手榴弹）接进材质库：它的
      // MeshStandardMaterial 是 GLTFLoader 造的，metallicFactor 缺省是 1，
      // 而且没注入 SSAO/GI 就意味着 Debug Rendering 的材质/光照组画不到它。
      // 双臂在 FpsArmRig 构造时已经接过一次，ConfigureExternalPbr 是幂等的。
      this.root.traverse((object) => {
        if (!object.isMesh || !object.userData.firstPersonExternalGlb) return;
        object.userData.firstPersonPbrSurface = true;
        library?.ConfigureExternalPbr?.(object.material, {
          metalness: 0, minRoughness: 0.55, mesh: object,
        });
      });
      return MarkForegroundPrepass(this.root);
    };
    this.root.name = "Viewmodel";
    // 自由瞄准那一段偏移就画在 root 自己身上（原点＝相机原点，绕它转 θ
    // 等于整把枪在画面里挪过 θ 个视场角）。它必须在 fovRig **之上**：
    // fovRig 带一个非等比的深度压缩，转在它下面会把枪拧变形；
    // 而 MuzzleWorld / 抛壳都是走 root 的 world<->local 往返，挂在 root 上
    // 它们自动跟着偏 —— 枪口焰、弹壳、弹着点这才是同一个方向。
    this.fovRig = new THREE.Group();           // FOV 伪造 + 深度压缩（非等比缩放）
    this.rifleViewPivot = new THREE.Group();   // Complete rifle/arms camera framing
    this.rifleViewPivot.name = "RifleViewFraming";
    this.rifleViewPosition = new THREE.Vector3();
    this.rifleViewRotation = new THREE.Quaternion();
    this.swayPivot = new THREE.Group();        // 鼠标摇摆（滞后 + 过冲）
    this.bobPivot = new THREE.Group();         // 步伐晃动
    this.statePivot = new THREE.Group();       // 落地 / 腾空 / 掏枪 / 蹲
    this.actionPivot = new THREE.Group();      // 拉栓 / 突刺 / 投弹的整枪位移
    this.recoilPivot = new THREE.Group();      // 后坐
    this.weaponMount = new THREE.Group();      // 腰射↔开镜↔冲刺的姿态插值
    // Weapon-only inertia pivot below `weaponMount` (not shared with `armAnchor`),
    // rotating around the rear stock/grip pocket so the shoulders stay anchored to
    // the torso while 2-bone IK flexes elbows & forearms to absorb weapon mass.
    this.inertiaPivot = new THREE.Group();
    this.inertiaPivot.name = "WeaponInertiaPivot";
    this.inertiaAnchor = new THREE.Vector3();
    this.inertiaActive = false;
    this.inertiaDecoupleWeight = 0;
    this._inertiaQ = new THREE.Quaternion();
    this._inertiaQInv = new THREE.Quaternion();
    this._inertiaE = new THREE.Euler(0, 0, 0, "YXZ");
    this._inertiaV = new THREE.Vector3();
    this._inertiaPivotPt = new THREE.Vector3();
    // Reload is articulated around the hand still supporting the gun, below
    // its holding pose. The camera-origin action layer would orbit the entire
    // gun and both shoulders left when yawing to expose the loading port.
    this.wallPivot = new THREE.Group();
    this.wallPivot.name = "WallCarryGripPivot";
    this.wallAnchor = new THREE.Vector3();
    this.reloadPivot = new THREE.Group();
    this.reloadPivot.name = "ReloadSupportPivot";
    this.reloadAnchor = new THREE.Vector3();
    // 绕**握把**转的那一层。上面每一层的原点都在相机原点，绕它们转只会把武器
    // 整个平移过屏幕、朝向几乎不变 —— 那是"端着枪走位"，不是"抡刀"。
    // 挥刀要的是刀身自己绕手转过一百多度，只有原点落在握把上的这一层能做到
    // （weaponMount 的原点就是 rig 的原点，也就是模型规范里的右手握持点）。
    this.swingPivot = new THREE.Group();
    // 导入手臂的挂点。**它挂在 recoilPivot 上，不挂在枪上**：肩膀属于人，
    // 不属于武器。挂在武器下面的那一版里，肩要跟着腰射/开镜/冲刺/挥砍的每一次
    // 姿态旋转一起转 —— 大刀的腰射姿态绕刀身自转 88°，整副手臂就跟着侧翻到
    // 画面正中糊成一坨（玩家报的"持刀的手完全坏了"）。挂在这一层，手臂照样跟着
    // 摇摆/步伐/落地/后坐一起动，但武器自己怎么摆都不再牵动肩。
    // 手仍然严格扣在枪上：那是 FpsArmRig 用 IK 追 handRight/handLeft 做到的。
    this.armAnchor = new THREE.Group();
    this.armAnchor.name = "ArmAnchor";
    this.root.add(this.fovRig);
    this.fovRig.add(this.rifleViewPivot);
    this.rifleViewPivot.add(this.swayPivot);
    this.swayPivot.add(this.bobPivot);
    this.bobPivot.add(this.statePivot);
    this.statePivot.add(this.actionPivot);
    this.actionPivot.add(this.recoilPivot);
    this.recoilPivot.add(this.weaponMount);
    this.recoilPivot.add(this.armAnchor);
    this.weaponMount.add(this.inertiaPivot);
    this.inertiaPivot.add(this.wallPivot);
    this.wallPivot.add(this.reloadPivot);
    this.reloadPivot.add(this.swingPivot);

    // --- 弹簧 ---------------------------------------------------------------
    // 转视角的摇摆不用弹簧（2026-10-20）：原先 0.42 阻尼比的欠阻尼弹簧在鼠标停下时
    // 甩过头 23%、来回晃一秒，且最大能偏 12.6°。改成 COD 的一阶跟随，见 LookSway。
    this.lookSway = new LookSway();
    // 开镜的照门摇摆（2026-11-05，照 COD）：转向惯性 + 走动晃动只转 root（gun-relative，静止归零），
    // 整条视线的呼吸漂移走 holdDrift（相机与瞄准一起动）。
    this.adsLookSway = new LookSway(ADS_LOOK_SWAY);
    this.aimIdleSway = new AimIdleSway();
    this.moveInertia = new MoveInertia();
    this.comparisonProfile = "after";   // "after" | "before"（仅供第一人称持枪检查只读前后对比）
    this.sightSway = { pitch: 0, yaw: 0, roll: 0 };
    this.holdDrift = { pitch: 0, yaw: 0 };
    this.aimSwayEnabled = true;
    // 开镜带一点点过冲（0.72 阻尼比），到位那一下有"顿"感；再低就晃得看不清准星
    this.adsSpring = new Spring(240, 0.72);
    this.adsGripSpring = new Spring(240, 0.72);
    this.adsGrip = 0;
    this.sprintSpring = new Spring(90, 0.95);
    // 白刃期间把冲刺姿态"静音"的权重（0 = 冲刺姿态照常，1 = 完全按腰射姿态挥）。
    // 它不是弹簧：这条曲线不许过冲，过冲会让刀在收招时越过腰射姿态弹一下。见 Update。
    this.meleeSprintMute = 0;
    // 白刃架势（含刺刀格斗）下让出腰射近景构图（rifleViewPivot），避免其 +7.6 cm 抬高叠在 BayonetGuard 上。
    this.meleeViewFade = 0;
    // 落地下沉（2026-10-21）：原先 0.38 阻尼比，落地砸下去还要弹回来一下，连跳时枪一直在甩。
    // 0.62 只留一点点回弹，读起来是"膝盖接住了"，不是枪在弹簧上。
    this.landSpring = new Spring(170, 0.62);
    this.crouchSpring = new Spring(110, 0.9);
    this.equipSpring = new Spring(90, 0.85, 1);
    this.recoilKick = SpringFromRecover(0.4);
    this.recoilRise = SpringFromRecover(0.4);
    this.recoilPitchSpring = SpringFromRecover(0.4);
    this.recoilYawSpring = SpringFromRecover(0.4);

    // --- 状态 ---------------------------------------------------------------
    // 接管机枪：null，或装配层每帧写的 { position, quaternion }（枪局部原点在相机空间的
    // 位姿，已去掉 FOV 补偿）。非空时枪钉在世界里那挺枪的位置上，见 SetMount。
    this.mount = null;
    this.weaponId = null;
    this.weapon = null;
    this.rig = null;
    this.action = null;
    // 刺刀是否装在枪上。逻辑归 Main 的 state 管，这里只是渲染侧镜像：
    // Equip 重建 rig 后靠它恢复可见性，深度预算也按它给刀身留量。
    this.bayonetFixed = false;
    // 刀件的静止变换（装上之后它就该老实待在枪口环上）。装/卸动画会把它拿到
    // 左手上走一段，每帧归位靠这一份，见 _ResetAnimatedParts。
    this.bayonetHome = null;
    // 上刺刀持枪姿态的权重（0 没刀 / 1 上着刀）。用指数逼近而不是弹簧：
    // 这条曲线不许过冲，过冲会让枪在装完那一下往回甩一眼可见的一下。
    this.bayonetCarry = 0;
    this.carryOverride = null;   // 装/卸动画期间由 _AnimFixBayonet 每帧写
    // 剧本近景把手上那把枪整体挪开的偏移（米，视模型局部空间；-Z 向前）。
    // 只在共用白刃姿势（_AnimMeleeBaked）之上叠加，共用姿势数据一个字不改。见 SetScriptedHandOffset。
    this.scriptedHandOffset = null;
    this.adsSuppress = 1;      // 拉栓/装填时枪离开瞄准线的程度，相机 FOV 也读它
    this.bobPhase = 0;
    this.elapsed = 0;
    this.shotIndex = 0;
    this.boltOpen = false;
    this.pendingHoldOpen = false;
    this.pendingBoltAt = -1;
    this.muzzleAnchor = null;
    this.prevGrounded = true;
    this.airTime = 0;
    this.compensation = new THREE.Vector3(1, 1, 1);
    this.worldFovBase = 0;
    // 开镜时要藏掉的部件（见 _CollectAdsHideParts）。带迟滞，别在阈值上抖。
    this.adsHideParts = [];
    this.adsHidden = false;
    this.adsOffset = new THREE.Vector3();      // 满开镜照门中心误差（必须恒为零），取证用
    this.ironSightOffsetOverride = null;       // 编辑器临时覆盖（900p 基准像素）
    this.cameraKick = new THREE.Vector2();
    this.cameraKickTaken = new THREE.Vector2();

    /** 回调钩子：调用方拿去生成世界里的枪焰光、烟、弹道、抛出的手榴弹实体。 */
    this.onFire = null;
    this.onEject = null;
    this.onThrowRelease = null;
    this.onActionEnd = null;
    this.onReloadEvent = null;
    this.onBoltStart = null;
    this.onBoltCue = null;      // (weapon, {offset, maxDuration})：逐帧拉栓的实录分段
    this.boltCycleState = null;
    this._boltResidual = null;

    // --- 手 -----------------------------------------------------------------
    this.handRight = MakeHand(this.materials, 1, "hr");
    this.handLeft = MakeHand(this.materials, -1, "hl");
    this.riggedArms = null;
    this.armRigs = {};
    this.body = riggedAssets?.fpsBody ? new FirstPersonBody(riggedAssets.fpsBody, library) : null;
    if (riggedAssets && riggedAssets.fpsArms) {
      try {
        // 第二参是**材质库**，不是本地材质表：GLB 自带的 MeshStandardMaterial 要走
        // ConfigureExternalPbr 才能接进 SSAO/GI 注入链与 Debug Rendering 的假彩色
        //（以前这里传 this.materials，签名根本不收，等于什么都没接）。
        this.riggedArms = new FpsArmRig(riggedAssets.fpsArms, library);
        this.armRigs.default=this.riggedArms;
        if(riggedAssets.fpsHanYang){
          this.armRigs.ZhongZheng=new FpsArmRig(riggedAssets.fpsHanYang,library);
          this.armRigs.HanYang=new FpsArmRig(riggedAssets.fpsHanYangRepaired||riggedAssets.fpsHanYang,library);
          this.armRigs.Type38=new FpsArmRig(riggedAssets.fpsHanYang,library);
          this.armRigs.Grenade=new FpsArmRig(riggedAssets.fpsHanYang,library);
          this.armRigs.GrenadeBundle=new FpsArmRig(riggedAssets.fpsHanYang,library);
          this.armRigs.Dadao=new FpsArmRig(riggedAssets.fpsHanYang,library);
          this.armRigs.Zb26=new FpsArmRig(riggedAssets.fpsHanYang,library);
          this.armRigs.Type11=new FpsArmRig(riggedAssets.fpsHanYang,library);
        }
      } catch (error) {
        console.warn(`[Viewmodel] FPS 手臂实例化失败，退回旧手模：${String(error).slice(0, 180)}`);
      }
    }
    this.skeletalAnimation = this.riggedArms && riggedAssets?.fpsAnimations
      ? new FpsSkeletalAnimation(this,riggedAssets.fpsAnimations) : null;
    this.handBase = { right: new THREE.Vector3(), left: new THREE.Vector3() };
    this.handBaseRot = { right: new THREE.Euler(), left: new THREE.Euler() };
    this.gripContactRight = new THREE.Object3D();
    this.gripContactRight.name = "FpsGripContactRight";
    this.gripContactLeft = new THREE.Object3D();
    this.gripContactLeft.name = "FpsGripContactLeft";
    this.armPose = null;
    this.actionSpec = null;
    // 小臂挂 armAnchor（相机稳定层），不挂枪 —— 理由同 armAnchor 那段抬头：
    // 肩肘属于人，武器怎么摆都不该牵着它转。导入整臂启用时这两条让位给它。
    this.sleeveRight = MakeSleeve(this.materials, 1);
    this.sleeveLeft = MakeSleeve(this.materials, -1);
    // 骨骼双臂在跑时这两条只作隐藏动画靶；Attach 在网格层永久藏住它们，冲刺也
    // 不再闪切第二套手。GLB/骨链读取失败时 riggedArms 不构造，才显示这条兜底。
    this.armAnchor.add(this.sleeveRight.group);
    this.armAnchor.add(this.sleeveLeft.group);
    this._sleeveTmp = { a: new THREE.Vector3(), b: new THREE.Vector3(), q: new THREE.Quaternion() };
    // root 子树的世界矩阵这一帧刷过没有（见 _SyncRootMatrices）。
    this._rootMatrixFresh = false;

    // --- 枪口焰 -------------------------------------------------------------
    this.flash = this._BuildFlash();
    this.root.add(this.flash);
    this.flashTime = 999;

    // --- 抛壳 / 抛桥夹的小道具池 ---------------------------------------------
    this.debris = this._BuildDebrisPool(6);
    this.reloadMagazineGeometry = new Map();

    // --- 手榴弹（副手投弹用，平时藏着）---------------------------------------
    this.offhandGrenade = BuildGrenadeProp(this.materials, "offhand", this.grenadeAsset);
    this.offhandGrenade.visible = false;
    this.handLeft.group.add(this.offhandGrenade);
    this.offhandGrenade.position.set(0, 0.01, 0.0);
    this.offhandGrenade.rotation.set(Math.PI / 2 - 0.4, 0, 0);

    // --- 桥夹道具（装填用）---------------------------------------------------
    this.reloadRoundGeometries = new Map();
    this.clipProp = this._BuildClipProp();
    this.clipProp.visible = false;
    this.reloadPivot.add(this.clipProp);
    this.packetProp = this._BuildClipProp(true);
    this.packetProp.name = "VmMannlicherPacket";
    this.usedPacketProp = this._BuildClipProp(true);
    this.usedPacketProp.name = "VmRemovedMannlicherPacket";
    this.reloadPivot.add(this.packetProp, this.usedPacketProp);
    this.magazineProp = new THREE.Group();
    this.magazineProp.name = "VmPistolReloadMagazine";
    const magazineBody = new THREE.Mesh(Box(0.019,0.073,0.026,VM_TILE.steel,"PistolMagazine",{x:0,y:0.035,z:-0.006}),this.materials.blued);
    const magazineHeel = new THREE.Mesh(Box(0.023,0.004,0.030,VM_TILE.steel,"PistolMagazineHeel",{x:0,y:0,z:0}),this.materials.blued);
    this.magazineProp.add(magazineBody,magazineHeel);
    this.magazineProp.visible=false;
    this.reloadPivot.add(this.magazineProp);
    this.feedStripProp = this._BuildFeedStripProp();
    this.feedStripProp.visible = false;
    this.reloadPivot.add(this.feedStripProp);
    this.feedRounds = 30;
    this.hopperClips = Array.from({length:6},(_,index)=>{
      const prop=this._BuildClipProp();prop.name=`VmHopperCharger${index+1}`;
      this._ConfigureReloadProp(prop,"Type38");
      this.reloadPivot.add(prop);return prop;
    });
    this.hopperLastAmmo = 30;

    this._geometries = new Set();
    this._tmpVec = new THREE.Vector3();
    this._tmpVec2 = new THREE.Vector3();
    this._tmpVec3 = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();
    this.bladeBlood = new BladeBloodController(this, library, { seed: "Taierzhuang.Viewmodel.BladeBlood" });
  }

  /** Connect world VFX system so blade blood drips & swing flings fall through world space. */
  SetVfx(vfx) {
    this.bladeBlood?.SetVfx(vfx);
  }

  /** Record a flesh slash/stab/lodge/yank/cleave/rip on the active melee blade or fixed bayonet. */
  RecordBladeHit(options) {
    return this.bladeBlood?.RecordHit(options) ?? null;
  }

  /** Reset blade blood on one weapon or all player blades (respawn / restart / level change). */
  ResetBladeBlood(weaponId = null, options = undefined) {
    this.bladeBlood?.Reset(weaponId, options);
  }

  /** Read blade blood coverage/wetness/drip diagnostics for Debug API and automated tests. */
  BladeBloodState(weaponId = null, options = undefined) {
    return this.bladeBlood?.State(weaponId, options) ?? null;
  }

  // -------------------------------------------------------------------------
  // 构建辅助
  // -------------------------------------------------------------------------

  /**
   * 枪口焰（2026-10-21 照 COD 的 view flash 重做）：一张照片级 4×4 图集（imagegen 源图切格），
   * 每一发随机挑格、随机滚转与大小、随机一到两片 —— 正面气团（对着镜头）、
   * 沿枪管的火舌（绕枪管转到最对镜头）、底下一片柔光。自发光，不放实光源 ——
   * 实光源走 Vfx.MuzzleFlash → LightRig.FlashMuzzle，视图模型自己点灯会拖垮阴影链。
   *
   * 网格挂在 root（相机空间、在 fovRig 的非等比缩放**之外**），每帧按枪口的可见位置
   * 重写五片四边形：挂在枪口锚点下的话，正面贴片会被 FOV 深度压缩拧斜。
   * 片序：0/1 正面气团，2/3 火舌，4 柔光；没用到的片收成零面积。
   */
  _BuildFlash() {
    const group = new THREE.Group();
    group.name = "VmMuzzleFlash";
    this.flashProfile = FirearmEffects("boltRifle");
    this.flashShot = null;
    const quads = 5, geometry = new THREE.BufferGeometry();
    const position = new THREE.BufferAttribute(new Float32Array(quads * 12), 3);
    const uv = new THREE.BufferAttribute(new Float32Array(quads * 8), 2);
    const color = new THREE.BufferAttribute(new Float32Array(quads * 16), 4);
    for (const attribute of [position, uv, color]) attribute.setUsage(THREE.DynamicDrawUsage);
    const index = [];
    for (let q = 0; q < quads; q += 1) index.push(q * 4, q * 4 + 1, q * 4 + 2, q * 4, q * 4 + 2, q * 4 + 3);
    geometry.setIndex(index);
    geometry.setAttribute("position", position);
    geometry.setAttribute("uv", uv);
    geometry.setAttribute("color", color);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 10);
    this.flashGeometry = geometry;
    const mesh = new THREE.Mesh(geometry, this.materials.flash);
    mesh.name = "VmMuzzleFlashSprites";
    mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = false;
    mesh.renderOrder = 10;
    group.add(mesh); group.visible = false;
    this._flashTmp = { o: new THREE.Vector3(), f: new THREE.Vector3(), axis: new THREE.Vector3(),
      side: new THREE.Vector3(), up: new THREE.Vector3(), c: new THREE.Vector3(), a: new THREE.Vector3(),
      b: new THREE.Vector3(), color: new THREE.Color() };
    return group;
  }

  /** 这一发的枪焰：COD 式随机 —— 格子、滚转、大小、长宽比、片数、亮度、色温。 */
  _RollFlash(roll, sizeRoll) {
    const P = this.flashProfile;
    const rnd = Mulberry32(HashString(`${this.seed}:flash:${this.shotIndex}`));
    const Range = (pair) => Mix(pair[0], pair[1], rnd());
    const Pick = (cells) => cells[Math.floor(rnd() * cells.length) % cells.length];
    // 步枪口喷出的气团 / 机枪的大火团两组格子；机枪偏火团（COD 的机枪焰是一大团碎火）。
    const PickFront = () => Pick(rnd() < P.fireballChance ? P.fireballCells : P.rifleCells);
    const ads = Mix(1, P.adsScale, Clamp01(this.adsSpring.value));
    const tint = this._flashTmp.color.set(P.tints[0]).lerp(new THREE.Color(P.tints[1]), rnd());
    const radiance = P.radiance * Range(P.radianceJitter);
    const front = [{
      cell: PickFront(), roll, size: P.frontM * Mix(P.frontScale[0], P.frontScale[1], sizeRoll) * ads,
      aspect: Range(P.frontAspect), ahead: P.frontAheadM, gain: 1,
    }];
    if (rnd() < P.secondFrontChance) front.push({
      cell: PickFront(), roll: rnd() * Math.PI * 2, size: front[0].size * Range(P.secondFrontScale),
      aspect: Range(P.frontAspect), ahead: P.frontAheadM * Mix(1.2, 2.2, rnd()), gain: Mix(0.55, 0.85, rnd()),
    });
    const tongue = [{ cell: Pick(P.tongueCells), length: P.tongueM * Range(P.tongueScale) * ads, turn: 0, gain: 0.9 }];
    if (rnd() < P.secondTongueChance) tongue.push({
      cell: Pick(P.tongueCells), length: tongue[0].length * Range(P.secondTongueScale),
      turn: (rnd() < 0.5 ? -1 : 1) * Range(P.secondTongueTurn), gain: Mix(0.5, 0.8, rnd()),
    });
    return { front, tongue, glow: { size: P.glowM * ads * Mix(0.85, 1.15, rnd()), gain: P.glowGain },
      r: tint.r * radiance, g: tint.g * radiance, b: tint.b * radiance };
  }

  /** 抛壳/抛桥夹的小道具：共用一个池子，最多同时 6 个飞在画面里。 */
  _BuildDebrisPool(count) {
    const pool = [];
    const shellGeometry = new THREE.CylinderGeometry(0.0040, 0.0046, 0.057, 6, 1);
    shellGeometry.rotateX(Math.PI / 2);
    for (let i = 0; i < count; i += 1) {
      const mesh = new THREE.Mesh(shellGeometry, this.materials.brass);
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      // 打个标：调用方（和景深自检）要能把飞出去的壳从"视图模型本体"里摘出去
      mesh.userData.debris = true;
      this.root.add(mesh);
      pool.push({
        mesh, alive: 0, life: 0,
        shellGeometry, releaseSource: null, releaseOffset: null,
        worldPosition: new THREE.Vector3(), worldBasis: new THREE.Matrix4(),
        worldRotation: new THREE.Quaternion(), sourceQuaternion: new THREE.Quaternion(),
        velocity: new THREE.Vector3(), spin: new THREE.Vector3(),
      });
    }
    return pool;
  }

  _BuildFeedStripProp() {
    const group = new THREE.Group();
    group.name = "VmType92FeedStrip";
    const plate = new THREE.Mesh(Box(STRIP_FEED_RELOAD.widthM, 0.002, 0.025, VM_TILE.steel,
      "FeedStrip", { x: -STRIP_FEED_RELOAD.widthM / 2, y: 0, z: 0.014 }), this.materials.blued);
    const geometry = [];
    for (let i = 0; i < STRIP_FEED_RELOAD.roundCount; i++) {
      const x = -(i + 0.5) * STRIP_FEED_RELOAD.roundPitchM;
      geometry.push(Tube(0.0041, 0.0046, 0.052, 6, VM_TILE.steel, { x, y: 0.004, z: 0 }));
      geometry.push(Tube(0.0041, 0.0006, 0.021, 6, VM_TILE.steel, { x, y: 0.004, z: -0.0365 }));
    }
    const rounds = new THREE.Mesh(MergeGeometries(geometry), this.materials.brass);
    for (const mesh of [plate, rounds]) { mesh.frustumCulled = false; mesh.castShadow = false; group.add(mesh); }
    group.userData.rounds = rounds;
    return group;
  }

  /**
   * 5 发桥夹：一条钢夹 + 并排 5 发弹。压弹时弹头整体下沉、空夹被抽走。
   * 弹头轴向必须沿 -Z（枪膛方向）—— 装填时是"顺着枪管压进去"，
   * 早先我把它们做成竖着的，一插进导槽就成了五根立着的柱子，一眼假。
   * 五发合并成一个网格：它们是一起动的，没必要各占一个 draw call。
   */
  _BuildClipProp(packet = false) {
    const group = new THREE.Group();
    group.visible = false;
    const wall = FPS_RELOAD_PROPS.packetWallThickness;
    const frame = [];
    if (packet) {
      for (const side of [-1, 1]) {
        for (const y of [0.001, 0.055]) frame.push(Box(wall, 0.006, 0.027, VM_TILE.steel, "PacketRim", { x: side * 0.0068, y, z: 0.017 }));
        for (const z of [0.0055, 0.0295]) frame.push(Box(wall, 0.048, 0.0035, VM_TILE.steel, "PacketRail", { x: side * 0.0068, y: 0.028, z }));
        frame.push(Box(0.0035, wall, 0.023, VM_TILE.steel, "PacketFeedLip", { x: side * 0.0051, y: 0.0575, z: 0.017 }));
      }
      frame.push(Box(0.0136, 0.006, wall, VM_TILE.steel, "PacketBackRim", { x: 0, y: 0.001, z: 0.031 }));
      frame.push(Box(0.0136, 0.006, wall, VM_TILE.steel, "PacketBackRim", { x: 0, y: 0.055, z: 0.031 }));
    } else {
      frame.push(Box(0.0136, 0.060, wall, VM_TILE.steel, "ChargerBack", { x: 0, y: 0.028, z: 0.030 }));
      for (const side of [-1, 1]) frame.push(Box(wall, 0.060, 0.004, VM_TILE.steel, "ChargerLip", { x: side * 0.0065, y: 0.028, z: 0.0285 }));
    }
    const clipBody = new THREE.Mesh(
      MergeGeometries(frame),
      this.materials.blued);
    clipBody.frustumCulled = false;
    const rounds = new THREE.Group();
    const geometry = this._ReloadRoundGeometry("Legacy", 5);
    for (const [key, material] of [["cases", this.materials.brass], ["bullets", this.materials.brass]]) {
      const mesh = new THREE.Mesh(geometry[key], material);
      mesh.frustumCulled = false;
      rounds.add(mesh);
    }
    group.add(clipBody, rounds);
    group.userData.rounds = rounds;
    group.userData.body = clipBody;
    group.userData.packet = packet;
    group.userData.profile = "Legacy";
    return group;
  }

  _ReloadRoundGeometry(profileId, count) {
    const key = `${profileId}:${count}`;
    if (this.reloadRoundGeometries.has(key)) return this.reloadRoundGeometries.get(key);
    const spec = FPS_RELOAD_PROPS.profiles[profileId], cases = [], bullets = [];
    for (let i = 5 - count; i < 5; i += 1) {
      const front = -spec.caseLength / 2;
      const profile = [[0, front], [spec.neckRadius, front], [spec.neckRadius, front + 0.008],
        [spec.baseRadius * 0.94, front + 0.013], [spec.baseRadius, -front - 0.002],
        [spec.baseRadius, -front], [0, -front]].map(([r, y]) => new THREE.Vector2(r, y));
      const casing = new THREE.LatheGeometry(profile, 10);
      casing.rotateX(Math.PI / 2); casing.translate(0, i * spec.spacing, 0); cases.push(this._CleanReloadLathe(casing));
      const length = spec.bulletLength, radius = spec.bulletRadius;
      const nose = spec.roundNose
        ? [[0, -length / 2], [radius * 0.48, -length / 2 + 0.0006], [radius * 0.90, -length / 2 + 0.0035], [radius, -length / 2 + 0.007]]
        : [[0, -length / 2], [radius * 0.35, -length / 2 + 0.003], [radius, length * 0.12]];
      nose.push([radius, length / 2], [0, length / 2]);
      const bullet = new THREE.LatheGeometry(nose.map(([r, y]) => new THREE.Vector2(r, y)), 10);
      bullet.rotateX(Math.PI / 2); bullet.translate(0, i * spec.spacing, front - length / 2 + 0.0003); bullets.push(this._CleanReloadLathe(bullet));
    }
    const geometry = { cases: MergeGeometries(cases), bullets: MergeGeometries(bullets) };
    this.reloadRoundGeometries.set(key, geometry);
    return geometry;
  }

  _CleanReloadLathe(geometry) {
    const indices = geometry.index, positions = geometry.attributes.position, keep = [];
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < indices.count; i += 3) {
      const ia = indices.getX(i), ib = indices.getX(i + 1), ic = indices.getX(i + 2);
      a.fromBufferAttribute(positions, ia); b.fromBufferAttribute(positions, ib); c.fromBufferAttribute(positions, ic);
      if (b.sub(a).cross(c.sub(a)).lengthSq() > 1e-22) keep.push(ia, ib, ic);
    }
    geometry.setIndex(keep);
    return geometry;
  }

  _ConfigureReloadProp(prop, profileId, count = 5) {
    const profile = FPS_RELOAD_PROPS.profiles[profileId];
    const rounds = prop.userData.rounds;
    const geometry = this._ReloadRoundGeometry(profileId, Math.max(1, count));
    rounds.children[0].geometry = geometry.cases;
    rounds.children[1].geometry = geometry.bullets;
    rounds.children[1].material = this.materials[profile.jacket];
    rounds.position.set(0, 0, 0); rounds.visible = count > 0;
    prop.userData.body.scale.set(profile.baseRadius / 0.00595, profile.spacing / 0.0121, profile.caseLength / 0.057);
    prop.userData.profile = profileId;
    prop.userData.roundTopM = 4 * profile.spacing + profile.baseRadius;
  }

  _ReloadClipGrip(prop) {
    const profile = FPS_RELOAD_PROPS.profiles[prop.userData.profile];
    const back = 0.030 * profile.caseLength / 0.057;
    const anchor = prop.position.clone().add(new THREE.Vector3(0, 0, back - FPS_RELOAD_PROPS.gripReferenceBackM).applyQuaternion(prop.quaternion));
    return this._HandPlacement(this.weaponId==="HanYang"?"packetClip":"clip", anchor, prop.quaternion);
  }

  _LooseRoundGeometry(profileId) {
    const spec = FPS_RELOAD_PROPS.profiles[profileId];
    const rounds = this._ReloadRoundGeometry(profileId, 1);
    if (!rounds.loose) {
      const cases = rounds.cases.clone().translate(0, -4 * spec.spacing, 0);
      const bullets = rounds.bullets.clone().translate(0, -4 * spec.spacing, 0);
      const count = cases.index?.count ?? cases.attributes.position.count;
      rounds.loose = MergeGeometries([cases, bullets]);
      rounds.loose.clearGroups();
      rounds.loose.addGroup(0, count, 0);
      rounds.loose.addGroup(count, (rounds.loose.index?.count ?? rounds.loose.attributes.position.count) - count, 1);
    }
    return rounds.loose;
  }

  _SpentCaseGeometry(profileId) {
    const spec=FPS_RELOAD_PROPS.profiles[profileId],rounds=this._ReloadRoundGeometry(profileId,1);
    if(!rounds.spent) {
      const front=-spec.caseLength/2,inner=spec.neckRadius-.0003;
      const points=[[0,front+.004],[inner,front+.004],[inner,front],[spec.neckRadius,front],
        [spec.neckRadius,front+.008],[spec.baseRadius*.94,front+.013],
        [spec.baseRadius,spec.caseLength/2],[0,spec.caseLength/2]];
      const geometry=new THREE.LatheGeometry(points.map(([r,y])=>new THREE.Vector2(r,y)),10);
      geometry.rotateX(Math.PI/2);rounds.spent=this._CleanReloadLathe(geometry);
    }
    return rounds.spent;
  }

  /** World-space ejected rounds use a plain PBR program absent from the held gun. */
  CreateActionDebrisWarmProxy() {
    const profileId = this.clipProp.userData.profile;
    const group = new THREE.Group();
    group.name = "VmActionDebrisWarm";
    group.add(new THREE.Mesh(this._LooseRoundGeometry(profileId),
      [this.materials.brass, this.materials[FPS_RELOAD_PROPS.profiles[profileId].jacket]]));
    group.add(new THREE.Mesh(this._SpentCaseGeometry(profileId), this.materials.brass));
    return group;
  }

  /** Exercise the held meshes on their real color, depth and self-shadow paths.
   * No gameplay steps: do not advance animation, emit sound or touch inventory. */
  DrawActionWarmup(draw) {
    const kind = this.weapon?.reloadKind;
    const props = kind === "enBloc" ? [this.packetProp, this.usedPacketProp]
      : kind === "stripper" ? [this.clipProp] : [];
    const shown = [this.flash, ...props, ...props.map(prop => prop.userData.rounds)];
    const visibility = shown.map(object => object.visible);
    const rounds = props.at(-1)?.userData.rounds;
    const originals = rounds?.children.map(mesh => mesh.geometry);
    const savedShot = this.flashShot, savedTime = this.flashTime, savedBorn = this.flashBorn, savedFresh = this.flashFresh;
    try {
      for (const object of shown) object.visible = true;
      this.flashShot = this._RollFlash(0, 0.5);
      this.flashTime = 0; this.flashBorn = 0; this.flashFresh = false;
      this._PlaceFlash();
      draw();
      if (rounds) {
        const profile = props.at(-1).userData.profile;
        for (let count = 1; count < 5; count++) {
          const partial = this._ReloadRoundGeometry(profile, count);
          rounds.children[0].geometry = partial.cases;
          rounds.children[1].geometry = partial.bullets;
          draw();
        }
      }
    } finally {
      this.flashShot = savedShot; this.flashTime = savedTime; this.flashBorn = savedBorn; this.flashFresh = savedFresh;
      if (rounds) rounds.children.forEach((mesh, index) => { mesh.geometry = originals[index]; });
      shown.forEach((object, index) => { object.visible = visibility[index]; });
    }
  }

  /** 第一人称持枪检查：只读切换「改前 / 改后」对比曲线，不写回任何资产或配置。 */
  SetComparisonProfile(profile = "after") {
    this.comparisonProfile = profile === "before" ? "before" : "after";
    this.moveInertia?.Reset();
    return this.comparisonProfile;
  }

  _ActiveBoltCycle(weaponId = this.weaponId) {
    if (!weaponId) return null;
    if (this.comparisonProfile === "before" && FPS_BOLT_CYCLE_LEGACY[weaponId]) return FPS_BOLT_CYCLE_LEGACY[weaponId];
    return FPS_BOLT_CYCLE[weaponId] || null;
  }

  // -------------------------------------------------------------------------
  // 装备
  // -------------------------------------------------------------------------

  /** @param {string|null} weaponId Data_Weapons.WEAPONS 的 id；null = 空手 */
  /**
   * @param {object} [opts]
   *   armPose  双臂姿势键（默认＝weaponId）。接管机枪时传 `<weaponId>@mounted`：
   *            枪模、材质、枪口与照门仍是这支枪的，只有持枪姿态与肩位换成架设那一套。
   *   instant  不播掏枪（equipSpring 直接到位）—— 枪本来就架在工事上，不是从腰里拿出来的。
   */
  Equip(weaponId, variant = 0, { armPose = null, instant = false } = {}) {
    ResetDeathHands(this);
    this.rifleViewPivot.position.set(0, 0, 0);
    this.rifleViewPivot.quaternion.identity();
    // 换枪重建整棵 rig：上一帧刷好的世界矩阵指的是另一棵树。
    this._rootMatrixFresh = false;
    if(this.skeletalAnimation){this.skeletalAnimation.preview=null;this.skeletalAnimation.current=null;}
    this.armAnchor.position.set(0,0,0);this.armAnchor.quaternion.identity();this.armAnchor.scale.set(1,1,1);
    this._ClearRig();
    // 架设姿势可以借另一把枪的手臂资产（armRig）：人还是那个人，上枪位不该换一双袖子。
    const rigKey = (armPose && FpsArmPose(armPose)?.armRig) || weaponId;
    this.riggedArms=this.armRigs[rigKey]||this.armRigs.default||null;
    if(this.skeletalAnimation){
      this.skeletalAnimation.boneMap.clear();
      this.riggedArms?.root.traverse(object=>{if(object.isBone)this.skeletalAnimation.boneMap.set(object.name.toLowerCase().replace(/[^a-z0-9]/g,''),object);});
    }
    this.ironSightOffsetOverride = null;
    this.weaponId = weaponId || null;
    this.weaponVariant = Number.isInteger(variant) && variant > 0 ? variant : 0;
    this.weapon = weaponId ? WEAPONS[weaponId] || null : null;
    this.spentCasePending = false;
    this.armPoseKey = weaponId ? armPose || weaponId : null;
    this.action = null;
    this.timedGrenadePose = null;
    this.carryOverride = null;
    this.bayonetCarry = this.bayonetFixed && this.weapon?.bayonet ? 1 : 0;
    this.meleeViewFade = 0;
    this.boltOpen = false;
    this.pendingHoldOpen = false;
    this._boltResidual = null;
    this.flashTime = 999;
    this.flash.visible = false;
    this.moveInertia?.Reset();
    this.clipProp.visible = false;
    this.packetProp.visible = false;
    this.usedPacketProp.visible = false;
    this.magazineProp.visible = false;
    this.feedStripProp.visible = false;
    for (const prop of this.hopperClips) prop.visible=false;
    this.offhandGrenade.visible = false;
    if (!this.weapon) {
      this.rig = null;
      this.equipSpring.Set(1);
      this.compensation.set(1, 1, 1);
      this.fovRig.scale.set(1, 1, 1);
      for (const pivot of [this.weaponMount, this.inertiaPivot, this.reloadPivot, this.swingPivot, this.actionPivot]) {
        pivot.position.set(0, 0, 0); pivot.quaternion.identity();
      }
      this.inertiaActive = false;
      this.armAnchor.add(this.handRight.group, this.handLeft.group, this.gripContactRight, this.gripContactLeft);
      this._UpdateUnarmedHands(0, 0, 0);
      this.riggedArms?.Attach(this.armAnchor, this.handRight.group, this.handLeft.group,
        this.gripContactRight, this.gripContactLeft,
        [this.handRight, this.handLeft, this.sleeveRight, this.sleeveLeft], null);
      this.bladeBlood?.Attach(null, null);
      this.markForegroundPrepass();
      return this;
    }

    const reloadProfile = FPS_RELOAD_PROPS.profiles[weaponId] ? weaponId
      : this.weapon.ammo === "Arisaka65" ? "Type38" : "ZhongZheng";
    this._ConfigureReloadProp(this.clipProp, reloadProfile);
    this._ConfigureReloadProp(this.packetProp, "HanYang");
    this._ConfigureReloadProp(this.usedPacketProp, "HanYang");
    this.visualAmmo = this.weapon.magazine ?? null;
    this.hopperLastAmmo = this.visualAmmo;
    this.flashProfile=FirearmEffects(this.weapon);
    this.flashShot=null;
    if (["enBloc","stripper"].includes(this.weapon.reloadKind))
      for (let count = 1; count < 5; count += 1) this._ReloadRoundGeometry(reloadProfile, count);

    // HanYang is the required authored GLB, independent of the arm renderer
    // and TZM registry. Other weapons retain their existing model policies.
    const meshId = MODEL_FP.has(weaponId) ? WeaponMeshId(weaponId, this.weaponVariant) : null;
    const doc = meshId && this.meshDocs ? this.meshDocs.get(meshId) : null;
    this.rig = weaponId==='HanYang'||weaponId==='Type38'
      ? BuildFromModel(this.materials,this.weapon,weaponId,null,weaponId==='Type38'?this.type38:this.hanYang173R)
      : doc ? BuildFromModel(this.materials,this.weapon,weaponId,doc) : null;
    if(weaponId==='HanYang'&&!this.rig)throw new Error('汉阳造 173R 装配失败，请重新载入模型。');
    if(weaponId==='Type38'&&!this.rig)throw new Error('三八式 511 装配失败，请重新载入模型。');
    if (this.rig && weaponId === "Dadao") {
      // Measured TZM thin edge is +Y; the authored grip expects it along -Y.
      // Correct only the private model mount, before attaching either hand.
      const mount = new THREE.Group();
      mount.name = "Model_DadaoEdgeMount";
      mount.rotation.fromArray(FPS_DADAO_SWING.modelRotation);
      for (const child of [...this.rig.group.children]) mount.add(child);
      this.rig.group.add(mount);
    }
    if (!this.rig) {
      const builder = BUILDERS[weaponId] || BuildBoltRifle;
      this.rig = builder(this.materials, this.weapon, weaponId, this.grenadeAsset);
    }
    this.armPose = FpsArmPose(this.armPoseKey);
    if (!this.armPose) throw new Error(`缺少逐枪第一人称姿势数据：${this.armPoseKey}`);
    this.actionSpec = this.armPose.actions;
    for (const [side, contact] of Object.entries(this.armPose.contacts)) {
      this.rig.hands[side] = {
        x: contact.position[0], y: contact.position[1], z: contact.position[2],
        rx: contact.rotation[0], ry: contact.rotation[1], rz: contact.rotation[2],
      };
    }
    this.rigSource = this.rig.source === "model" ? "model" : "box";
    this.swingPivot.add(this.rig.group);
    this.rig.group.add(this.handRight.group);
    this.rig.group.add(this.handLeft.group);

    // 手位：hands 里给的就是"握持点在武器局部的位置"，直接赋值即可
    const hr = this.rig.hands.right;
    const hl = this.rig.hands.left;
    this.handRight.group.position.set(hr.x, hr.y, hr.z);
    this.handRight.group.rotation.set(hr.rx, hr.ry, hr.rz, "YXZ");
    this.handLeft.group.position.set(hl.x, hl.y, hl.z);
    this.handLeft.group.rotation.set(hl.rx, hl.ry, hl.rz, "YXZ");
    this.handBase.right.copy(this.handRight.group.position);
    this.handBase.left.copy(this.handLeft.group.position);
    this.handBaseRot.right.copy(this.handRight.group.rotation);
    this.handBaseRot.left.copy(this.handLeft.group.rotation);
    this.gripContactRight.position.copy(this.handBase.right);
    this.gripContactRight.rotation.copy(this.handBaseRot.right);
    this.gripContactLeft.position.copy(this.handBase.left);
    this.gripContactLeft.rotation.copy(this.handBaseRot.left);
    this.rig.group.add(this.gripContactRight, this.gripContactLeft);

    // 骨骼双臂用两骨 IK 追随上面两只旧手的握持坐标系。旧手只当隐藏动画靶，既有
    // 每把枪的拉栓/压桥夹/换匣/投弹轨迹因此可以原样复用；真实 Hand 骨和十指负责
    // 最终位置、朝向与轮廓，不再拿一个静态手掌网格中心去“差不多贴上”。
    // 挂点给的是 armAnchor（相机稳定）而不是 rig.group，理由见 armAnchor 那段抬头。
    if (this.riggedArms) {
      this.riggedArms.Attach(this.armAnchor, this.handRight.group, this.handLeft.group,
        this.gripContactRight, this.gripContactLeft,
        [this.handRight, this.handLeft, this.sleeveRight, this.sleeveLeft], this.armPoseKey);
      this.rigSource = `${this.rigSource}+riggedArms`;
    }

    // 枪口焰锚点
    this.muzzleAnchor = new THREE.Object3D();
    this.muzzleAnchor.position.copy(this.rig.muzzle);
    this.rig.group.add(this.muzzleAnchor);

    // 后坐弹簧按这支枪的 recoverS 重建（栓动枪回位慢而重，捷克式快而碎）
    const recover = (this.weapon.recoil && this.weapon.recoil.recoverS) || 0.4;
    this.recoilKick = SpringFromRecover(recover, 0.58);
    this.recoilRise = SpringFromRecover(recover, 0.55);
    this.recoilPitchSpring = SpringFromRecover(recover, 0.52);
    this.recoilYawSpring = SpringFromRecover(recover * 1.2, 0.6);

    // 上刺刀：独立的 Bayonet*.tzm 按 socket 挂点扣到枪口。手搭兜底 rig 自带
    // 盒状刺刀件（parts.bayonet 非空）就不重复挂；导入枪模默认没有（BuildFromModel
    // 里 bayonet: null），从这里补上真模型。
    if (!this.rig.parts.bayonet && this.weapon.bayonet) {
      const prop = this._BuildBayonetProp(weaponId);
      if (prop) {
        this.rig.group.add(prop);
        this.rig.parts.bayonet = prop;
      }
    }
    // 刺刀可见性跟着装配状态走（换枪重建 rig，可见性得重新种一遍）
    if (this.rig.parts.bayonet) {
      this.rig.parts.bayonet.visible = this.bayonetFixed && !!this.weapon.bayonet;
      this.bayonetHome = {
        position: this.rig.parts.bayonet.position.clone(),
        rotation: this.rig.parts.bayonet.rotation.clone(),
      };
    } else {
      this.bayonetHome = null;
    }

    // 姿态表
    const kind = PoseKindOf(this.weapon);
    this.hipPose = this._PoseFromSpec(this.armPose.hip.weapon);
    this._ConfigureRifleView();
    this.adsPose = this._MakeAdsPose(kind, this.armPose.ads.weapon);
    this.sprintPose = this._PoseFromSpec(this.armPose.sprint.weapon);

    this._CollectAdsHideParts();
    this.feedRounds = this.weapon.magazine || 0;

    // 深度预算：整体等比缩 s（画面不变，但枪不再插墙）
    this._RecomputeCompensation(60);

    // 掏枪动画
    this.equipSpring.Set(instant ? 1 : 0);
    this.bladeBlood?.Attach(weaponId, this.rig, { bayonetFixed: this.bayonetFixed });
    // 每次换枪都会重建整棵 rig：新建出来的网格必须重新接进前景预通道口径。
    // 漏了的后果不是“预通道多画一遍”那么轻：枪把自己 0.1—0.9 m 的真实深度
    // 写进法线深度图，SSAO 就在枪所在的那块屏幕区域算出几乎全遮蔽，
    // 而枪自己的材质又正好采样那张图（MaterialLibrary 给每份材质都注了 SSAO）——
    // 于是整支枪的间接光被乘成 0，画面下方就是一坨黑。
    // 常数近景深度标签正是冲这件事去的（见 Script_Post.FOREGROUND_VIEW_DEPTH）。
    if (this.markForegroundPrepass) this.markForegroundPrepass();
    return this;
  }

  /**
   * 收集"开镜时必须藏掉"的部件。
   *
   * 为什么需要这个：开镜姿态的数学本身是**对的** —— 实测 ads=1 时照门落在相机空间
   * (−0.5 mm, −0.3 mm, −141 mm)，正中且共轴。挡住画面的是几何跨过近裁面：
   * 相机就架在握持点后面 14 cm，而右小臂的袖口（cuffA/cuffB/fore 三块）在
   * rig 局部 z ∈ [−0.218, −0.042]，也就是横跨眼位、在相机前 6.6 cm 处被 near=0.06
   * 切开 —— 出图上就是画面正中下方那一大团橙色。右手掌本身更是整个落在相机**后面**，
   * 一个像素都用不上，白占两个 draw call。
   *
   * 为什么不用"包围盒 max.z 大于阈值就藏"那种通用规则：rig 的木件/钢件各自是一个
   * **合并网格**（护木 + 上护盖 + 枪颈 + 枪托合成一块），包围盒 max.z 是枪托底板，
   * 按那个规则会把整支枪连照门准星一起藏掉。所以这里按"角色"点名，不按包围盒。
   *
   * 只在有照门的武器上生效：大刀/手榴弹的"开镜"是个举到眼前的预备姿势，
   * 右手是主体，藏了就是一把悬空的刀。
   */
  _CollectAdsHideParts() {
    this._RestoreAdsHideParts();
    this.adsHideParts = [];
    if (!this.rig || !this.rig.sight) return;
    // 导入整臂启用时，旧手模只是 IK 动画靶，不能再交给 ADS 显隐逻辑。
    // 旧代码把它塞进 adsHideParts 后，_RestoreAdsHideParts 会把 Attach() 刚藏掉的
    // 旧手重新打开，结果腰射时新旧两套手同时在画。兜底只在骨骼 rig 构造失败时启用。
    if (!this.riggedArms) {
      for (const mesh of this.handRight.meshes) this.adsHideParts.push(mesh);
      // 右手藏了袖子也得藏，否则开镜时机匣旁边还挂着半截空袖管
      for (const mesh of this.sleeveRight.meshes) this.adsHideParts.push(mesh);
    }
    // rig 自己报的那一份（枪身上落在眼后 / 近裁面死区里的零件）。
    // 由建 rig 的那个函数点名，因为只有它知道哪块料是机匣、哪块是枪托 ——
    // 这里拿包围盒猜必然连照门一起藏掉。
    if (Array.isArray(this.rig.adsHide)) {
      for (const mesh of this.rig.adsHide) if (mesh) this.adsHideParts.push(mesh);
    }
  }

  /** 把藏起来的部件放回来（换枪、腰射时都要走一趟，不然枪换了手还是隐形的）。 */
  _RestoreAdsHideParts() {
    for (const mesh of this.adsHideParts) mesh.visible = true;
    this.adsHidden = false;
  }

  /**
   * 开镜姿态。核心要求：**照门必须落在画面正中**。
   * 所以位置是解出来的（rigPos = 目标点 - 照门局部坐标），不是手调的。
   * 没有照门的武器（大刀、手榴弹）退化成一个"举到眼前"的准备姿态。
   */
  _PoseFromSpec(spec) {
    if (!spec || spec.mode !== "fixed") return null;
    return {
      px: spec.position[0], py: spec.position[1], pz: spec.position[2],
      rx: spec.rotation[0], ry: spec.rotation[1], rz: spec.rotation[2],
    };
  }

  _MakeAdsPose(kind, spec = this.armPose?.ads?.weapon) {
    if (spec?.mode === "fixed") {
      this.adsOffset.set(0, 0, 0);
      return this._PoseFromSpec(spec);
    }
    if (!this.rig || !this.rig.sight) {
      throw new Error(`${this.weaponId || kind} 的 ADS 姿势要求 sight，但模型没有 sight`);
    }
    const s = this.rig.sight;
    const rotation=this.rig.aimRotation||spec?.rotation||[0,0,0];
    const alignedSight=this.rig.aimRotation ? s.clone().applyEuler(new THREE.Euler(...rotation,'YXZ')) : s;
    // 正常玩法没有 override，照门仍严格解到相机中心。编辑器可临时把枪挪开，
    // 用红色弹道中心反查模型在实际 ADS FOV 下应当修多少。
    const offset = this.ironSightOffsetOverride || { x: 0, y: 0 };
    this.adsOffset.set(
      offset.x * SIGHT_CALIBRATION_PER_PX,
      offset.y * SIGHT_CALIBRATION_PER_PX,
      0);
    return {
      px: -alignedSight.x + this.adsOffset.x + (spec?.offset?.[0] || 0),
      py: -alignedSight.y + this.adsOffset.y + (spec?.offset?.[1] || 0),
      pz: -(spec?.eyeDistance ?? SIGHT_EYE_DISTANCE) - alignedSight.z + (spec?.offset?.[2] || 0),
      rx: rotation[0], ry: rotation[1], rz: rotation[2],
    };
  }

  /** 当前编辑器临时偏移；正常玩法与未选中的枪一律是零。 */
  GetIronSightOffsetPixels(weaponId = this.weaponId) {
    if (weaponId !== this.weaponId || !this.ironSightOffsetOverride) return { x: 0, y: 0 };
    return { x: this.ironSightOffsetOverride.x, y: this.ironSightOffsetOverride.y };
  }

  /** 实时移动开镜铁瞄；不写存档、不改变标准 FPS 的默认零偏心。 */
  SetIronSightOffsetPixels(x, y) {
    if (!this.weapon || !this.rig || !this.rig.sight) return false;
    const ClampPixel = (value) => Math.max(-32, Math.min(32, Number(value) || 0));
    this.ironSightOffsetOverride = { x: ClampPixel(x), y: ClampPixel(y) };
    this.adsPose = this._MakeAdsPose(PoseKindOf(this.weapon), this.armPose?.ads?.weapon);
    return true;
  }

  /** 清除编辑器临时值，恢复照门与屏幕中心严格共轴。 */
  ResetIronSightOffsetPixels() {
    this.ironSightOffsetOverride = null;
    if (this.weapon && this.rig) this.adsPose = this._MakeAdsPose(PoseKindOf(this.weapon), this.armPose?.ads?.weapon);
    return { x: 0, y: 0 };
  }

  /**
   * 求整体缩放：让最深的部件落在 depthBudget 内。
   * 绕相机原点的等比缩放不改变画面，所以这一步是"白拿"的防穿墙。
   */
  _RecomputeCompensation(worldFov) {
    const stretch = this._DepthStretch(worldFov);
    let deepest = 0.35;
    if (this.rig) {
      // 最深点 = 腰射姿态下的枪口（开镜时枪会往回收，只会更浅）
      deepest = Math.abs(this.hipPose.pz + this.rig.muzzle.z) + 0.04;
      if (this.rig.parts.bayonet) {
        // 上了刺刀整支枪长出一截刀身，深度预算得把它算进去（否则刀尖天天插墙）；
        // 没上时只留 2 cm 余量给动作里的亮刀瞬间
        deepest += this.bayonetFixed && this.weapon?.bayonet
          ? (this.weapon.bayonetLengthM || 0.4) * 0.85
          : 0.02;
      }
    }
    const scale = Clamp(this.depthBudget / Math.max(0.2, deepest * stretch), 0.55, 1.0);
    this.compensation.set(scale, scale, scale * stretch);
    this.fovRig.scale.copy(this.compensation);
  }

  /**
   * Rifle projection uses k; legacy equipment keeps its authored 1/k framing.
   * 开镜时调用方会把世界 FOV 收窄，如果这里还按固定 fovVm 算，
   * 拉伸倍率会反向变化、正好抵消掉那次缩放 —— 结果是"开了镜准星却没变大"。
   * 所以视图模型 FOV 要按世界 FOV 的**比例**跟着收。
   */
  _DepthStretch(worldFov) {
    if (!worldFov || worldFov <= 1) return 1;
    if (!this.worldFovBase) this.worldFovBase = worldFov;
    const profile = FPS_RIFLE_VIEW[this.weaponId];
    const vmFov = Clamp((profile?.fovDeg ?? this.fov) * (worldFov / this.worldFovBase), 8, 120);
    if (profile) return RifleViewDepthScale(worldFov, vmFov);
    const k = Math.tan(vmFov * 0.5 * DEG) / Math.tan(worldFov * 0.5 * DEG);
    return Clamp(1 / Math.max(0.2, k), 0.7, 1.45);
  }

  _ConfigureRifleView() {
    const profile = FPS_RIFLE_VIEW[this.weaponId];
    const [adsStiffness, adsDamping] = profile?.adsSpring || [240, 0.72];
    this.adsSpring.stiffness = adsStiffness;
    this.adsSpring.damping = 2 * adsDamping * Math.sqrt(adsStiffness);
    this.adsGripSpring.stiffness = adsStiffness;
    this.adsGripSpring.damping = this.adsSpring.damping;
    this.adsGripSpring.Set(Clamp01(this.adsSpring.value));
    this.adsGrip = Clamp01(this.adsGripSpring.value);
    this.rifleViewPosition.set(0, 0, 0);
    this.rifleViewRotation.identity();
    if (profile) {
      const source = this.armPose.hip.weapon;
      const from = new THREE.Quaternion().setFromEuler(new THREE.Euler(...source.rotation, "YXZ"));
      const to = new THREE.Quaternion().setFromEuler(new THREE.Euler(...profile.hip.rotation, "YXZ"));
      this.rifleViewRotation.copy(to).multiply(from.invert());
      this.rifleViewPosition.fromArray(source.position).applyQuaternion(this.rifleViewRotation)
        .negate().add(new THREE.Vector3().fromArray(profile.hip.position));
    }
    this._UpdateRifleView(0, 0);
  }

  _UpdateRifleView(ads, sprint, meleeFade = this.meleeViewFade || 0) {
    // 逐帧拉栓的低位是在开镜（无近景构图）空间里解出来的：落得越低，腰射构图让得越多。
    // 白刃架势（meleeCombat）与上刺刀预备（bayonetCarry）按原腰射框架编写，同样让出近景构图以免叠高遮挡视野。
    const carryFade = Math.max(Clamp01(meleeFade), Clamp01(this.bayonetCarry || 0));
    const weight = FPS_RIFLE_VIEW[this.weaponId] && !this.mount
      ? (1 - Clamp01(ads)) * (1 - Clamp01(sprint)) * (1 - carryFade)
        * (this.boltCycleState ? 1 - this.boltCycleState.lower : this.action?.skeletal ? 1 : RifleActionFraming(this.action?.kind, this.action?.t)) : 0;
    this.rifleViewPivot.position.copy(this.rifleViewPosition).multiplyScalar(weight);
    this.rifleViewPivot.quaternion.identity().slerp(this.rifleViewRotation, weight);
    this._rootMatrixFresh = false;
  }

  /**
   * 实例化这支枪的刺刀模型（Bayonet*.tzm），按 socket 挂点摆到枪口上。
   * socket 是枪口环中心：环套住枪口（再往后坐 12 mm，环箍贴枪口帽），
   * 刃沿枪管前伸、柄贴护木下的刺刀座 —— 三个关系一次到位，不用逐枪调表。
   */
  _BuildBayonetProp(weaponId) {
    const meshId = BAYONET_MESH_BY_WEAPON[weaponId];
    const doc = meshId && this.meshDocs ? this.meshDocs.get(meshId) : null;
    if (!doc || !this.rig || !this.rig.muzzle) return null;
    const table = {};
    for (const [meshName, vmName] of Object.entries(VM_MATERIAL_BY_MESH)) {
      if (this.materials[vmName]) table[meshName] = this.materials[vmName];
    }
    let built = null;
    try {
      built = InstantiateModel(doc, { materials: table, batch: false });
    } catch (error) {
      console.warn(`[Viewmodel] ${meshId} 实例化失败：${String(error).slice(0, 160)}`);
      return null;
    }
    // 同上：视模件不投世界影子（TZM 实例化默认会投）
    built.root.traverse((mesh) => { if (mesh.isMesh) mesh.castShadow = false; });
    const group = new THREE.Group();
    group.name = `VmBayonet_${weaponId}`;
    group.add(built.root);
    group.updateMatrixWorld(true);
    const socketNode = built.nodes.get("socket");
    const socket = socketNode
      ? new THREE.Vector3().setFromMatrixPosition(socketNode.matrixWorld)
      : new THREE.Vector3();
    const muzzle = this.rig.muzzle;
    group.position.set(muzzle.x - socket.x, muzzle.y - socket.y,
      muzzle.z - socket.z + 0.012);
    return group;
  }

  _ClearRig() {
    if (this.riggedArms) this.riggedArms.Detach();
    this.muzzleAnchor = null;
    if (this.rig) {
      this.rig.group.remove(this.handRight.group);
      this.rig.group.remove(this.handLeft.group);
      this.swingPivot.remove(this.rig.group);
      this.rig.group.traverse((node) => {
        if (node.isMesh && node.geometry) node.geometry.dispose();
      });
      this.rig = null;
    }
    this.handRight.group.removeFromParent(); this.handLeft.group.removeFromParent();
    this.gripContactRight.removeFromParent(); this.gripContactLeft.removeFromParent();
  }

  // -------------------------------------------------------------------------
  // 触发
  // -------------------------------------------------------------------------

  /** 开火：后坐冲量 + 枪焰 + 抛壳（自动武器）。返回枪口世界位置，方便直接生成弹道。 */
  /**
   * @param {object} [opts] 接管机枪用：cameraKick=false 不往 cameraKick 里记账（架枪的准星上跳
   *   由 player.ApplyRecoil 管，记了没人消费会攒到换回步枪那一发一次性踢出来）；
   *   recoilScale 乘在枪身后坐弹簧的冲量上。
   */
  TriggerFire({ cameraKick = true, recoilScale = 1 } = {}) {
    if (!this.weapon || !this.rig) return null;
    // 大刀和手榴弹没有"开火"。不挡住的话大刀会喷枪焰，这种 bug 一上截图就要返工
    if (this.weapon.kind === "melee" || this.weapon.kind === "throwable") return null;
    // 闭锁完成后的回镜收尾段可直接打断开火（对标 COD / BF1 步兵栓动，不等完全贴腮）
    // 保留残余的拉栓低位/低头量并在接下来 ~60 ms 指数回零，避免连射打断时枪身与相机单帧跳回原点。
    if (this.CanInterruptBoltToFire()) {
      if (this.boltCycleState && this.action?.cycle) {
        this._boltResidual = {
          lower: this.boltCycleState.lower || 0,
          head: this.boltCycleState.head || 0,
          work: this.action.cycle.work,
          headPitchRad: this.action.cycle.headPitchRad || 0,
        };
      }
      this.action = null;
      this.boltCycleState = null;
      this.pendingBoltAt = -1;
    }
    this.shotIndex += 1;
    if (this.weapon.reloadKind === "stripFeed") this.feedRounds = Math.max(0, this.feedRounds - 1);
    const automatic = AUTOMATIC_RECOIL[this.weapon.kind];
    const recoil = this.weapon.recoil || { pitch: automatic?.pitchDeg ?? 2.0, yaw: automatic?.yawDeg ?? 0.4, kick: 0.03 };
    // 每一发的偏航从"第几发"派生：确定性，但连发时不会两发一样
    const rnd = Mulberry32(HashString(`${this.seed}:shot:${this.shotIndex}`));
    const yawSign = rnd() < 0.5 ? -1 : 1;
    const yawAmount = recoil.yaw * DEG * (0.45 + rnd() * 0.9) * yawSign;
    // 开镜时抵肩更实，后坐观感减到六成（真实原因是身体姿态，这里用一个系数糊过去）
    //
    // 【2026-08-20 拆成两个系数】原来这一个 adsScale 同时乘在**枪**和**相机**上。
    // 战地压的只有瞄准：DICE 的原话是把后坐支点挪到照门，"so we don't mess with
    // the players aim" —— 压的是准星被顶走多少，枪该怎么跳还怎么跳。
    // 一起压的后果是开镜之后连枪的视觉后坐都缩水，那正是「开镜之后这枪没劲了」的来源。
    //
    // 顺带修一处比例反了的地方：实测相机峰值 1.595°、枪 1.489°，相机比枪还大 7%。
    // 战地是相机小、枪大。相机侧从 0.55 收到 0.46，枪侧不动 ——
    // 改完相机/枪 ≈ 0.89，枪重新变成画面上跳得最凶的那个东西。
    const adsAim = Mix(1.0, 0.6, Clamp01(this.adsSpring.value));   // 只压准星
    const adsGun = recoilScale;                                    // 枪自己该跳多少就跳多少

    // 开镜贴腮时头跟着枪托一起被顶回去：眼距贴得近的枪（adsKickScale）后推只留一小截，否则枪尾撞进近裁面。
    const adsKick = Mix(1, recoil.adsKickScale ?? 1, Clamp01(this.adsSpring.value));
    this.recoilKick.Impulse(recoil.kick * adsGun * adsKick);
    this.recoilRise.Impulse(recoil.kick * 0.35 * adsGun * adsKick);
    this.recoilPitchSpring.Impulse(recoil.pitch * DEG * adsGun);
    this.recoilYawSpring.Impulse(yawAmount * adsGun);

    // 相机踢动交给调用方（视图模型自己转是不够的，准星必须真的被顶上去）
    if (cameraKick) {
      this.cameraKick.x += recoil.pitch * DEG * 0.46 * adsAim;
      this.cameraKick.y += yawAmount * 0.5 * adsAim;
    }

    // 枪焰：格子、滚转、大小、片数按发数派生，连发时每一发的形状不同。
    // 这一发在帧内打出，画出来的第一帧算 0 岁（见 _StepFlash），帧率再低也看得见。
    this.flashTime = 0;
    this.flashFresh = true;
    this.flashShot = this._RollFlash(rnd() * Math.PI * 2, rnd());
    this.materials.flash.opacity = 1;
    this.flash.visible = true;

    // 半自动/全自动当场抛壳；栓动枪的壳是拉栓时才出来的
    if (this.weapon.kind !== "boltRifle") this._SpawnShell(rnd);

    if (this.weapon.kind === "boltRifle" && this.autoBolt) {
      // 打完这一发自动上膛。最后一发（lowAmmo）时栓停在后面不推回 —— 玩家一眼看见"没子弹了"
      // 延迟可由武器数据覆盖，没写的一律 0.20 s。实录枪机声不靠这个延迟对位，
      // 它跟着 onBoltStart 在动作真正开始时起播。
      // 有逐帧对标拉栓（FPS_BOLT_CYCLE）的枪按那份表的起手时刻排。
      const cycle = this._ActiveBoltCycle(this.weaponId);
      const legacy = this.comparisonProfile === "before";
      const fastDelay = !legacy ? FPS_BOLT_HAND.boltDelayByWeapon?.[this.weaponId] : null;
      this.pendingBoltAt = cycle ? CyclePlayedS(cycle, cycle.startS) : (fastDelay ?? this.weapon.boltDelayS ?? 0.20);
    }
    if (this.weapon.kind === "boltRifle") this.spentCasePending = true;

    const out = new THREE.Vector3();
    this.MuzzleWorld(out);
    if (this.onFire) this.onFire(out, this.shotIndex);
    return out;
  }

  /** 拉栓。栓动枪专用；其他枪调用等于空操作。 */
  TriggerBolt() {
    if (!this.weapon || !this.rig || !this.rig.parts.bolt) return false;
    if (this.weapon.kind !== "boltRifle") return false;
    if (this.IsBusy()) return false;
    this.pendingBoltAt = -1;
    this._StartBolt();
    return true;
  }

  /**
   * 拉栓动作开始（开火后自动排的与手动触发的走同一处）。onBoltStart 在这一刻回调，
   * 调用方拿去播实录枪机声：排在开火那一刻的声音会被装填打断、被白刃推迟，与手对不上。
   */
  _StartBolt(afterShot = false) {
    // 汉阳造走逐帧对标的整套拉栓（FPS_BOLT_CYCLE，时刻按开枪后的秒数写）；
    // 其余栓动枪仍是 boltTimeS 那段程序化拉栓。
    const cycle = this._ActiveBoltCycle(this.weaponId);
    const legacy = this.comparisonProfile === "before";
    const procDuration = (!legacy && FPS_BOLT_HAND.boltDurationByWeapon?.[this.weaponId]) || this.weapon.boltTimeS || 1.05;
    this._StartAction("bolt", cycle ? CyclePlayedS(cycle, cycle.durationS) - CyclePlayedS(cycle, cycle.startS) : procDuration);
    this.action.roundsRemaining = this.visualAmmo;
    this.action.startedOpen = this.boltOpen;
    this.action.ejectSpent = this.spentCasePending;
    if (cycle) {
      this.action.cycle = cycle;
      this.action.afterShot = afterShot;
      this.action.soundIndex = 0;
      // 实录枪机按表里的节拍一段段放（onBoltCue），不在起手时整条放完。
      return;
    }
    if (this.onBoltStart) this.onBoltStart(this.weapon);
  }

  /**
   * 栓动步枪在枪机闭锁完成、进入最后回镜/稳枪收尾段时即可打断开火（COD / BF1 步兵步枪口径），
   * 不必傻等最后 ~150-200 ms 贴腮完全走完；改前旧档（before）保留锁满整段用于对照。
   */
  CanInterruptBoltToFire() {
    if (this.comparisonProfile === "before") return false;
    const a = this.action;
    if (!a || a.kind !== "bolt" || this.boltOpen) return false;
    if (a.cycle?.fireReadyRefS) {
      const start = CyclePlayedS(a.cycle, a.cycle.startS);
      const played = start + a.t * a.duration;
      return played >= CyclePlayedS(a.cycle, a.cycle.fireReadyRefS) - 1e-4;
    }
    return a.t >= (FPS_BOLT_HAND.boltFireReadyT ?? 0.78);
  }

  /** 当前拉栓距离真正可开火（闭锁就绪）还剩多少秒；非拉栓时按常规动作余量返回。 */
  BoltFireRemainingS() {
    const a = this.action;
    if (!a) return 0;
    if (a.kind !== "bolt" || this.comparisonProfile === "before" || this.boltOpen) {
      return Math.max(0, a.duration * (1 - a.t));
    }
    if (a.cycle?.fireReadyRefS) {
      const start = CyclePlayedS(a.cycle, a.cycle.startS);
      const played = start + a.t * a.duration;
      return Math.max(0, CyclePlayedS(a.cycle, a.cycle.fireReadyRefS) - played);
    }
    const readyT = FPS_BOLT_HAND.boltFireReadyT ?? 0.78;
    return Math.max(0, a.duration * (readyT - a.t));
  }

  /** 玩家射击间隔：手拉一整套栓的枪，闭锁就绪即可连射（AI 仍读 fireIntervalS）。 */
  FireIntervalS(weapon = this.weapon) {
    const base = weapon?.fireIntervalS ?? 1.2;
    const legacy = this.comparisonProfile === "before";
    const cycle = weapon && this._ActiveBoltCycle(weapon.id);
    if (cycle) {
      const pad = cycle.extraFirePadS || 0;
      if (!legacy && cycle.fireReadyRefS) return CyclePlayedS(cycle, cycle.fireReadyRefS);
      return Math.max(base, CyclePlayedS(cycle, cycle.durationS) + pad);
    }
    if (!legacy && weapon?.id && FPS_BOLT_HAND.boltDurationByWeapon?.[weapon.id]) {
      const delay = FPS_BOLT_HAND.boltDelayByWeapon?.[weapon.id] ?? weapon.boltDelayS ?? 0.04;
      const readyT = FPS_BOLT_HAND.boltFireReadyT ?? 0.78;
      return delay + FPS_BOLT_HAND.boltDurationByWeapon[weapon.id] * readyT;
    }
    return base;
  }

  /** 逐帧拉栓里某个参考秒（表里写的时刻）对应的动作进度 0..1；没有逐帧拉栓时为 null。 */
  BoltCycleActionT(referenceS, cycle = this.action?.cycle) {
    if (!cycle) return null;
    const start = CyclePlayedS(cycle, cycle.startS);
    return Clamp01((CyclePlayedS(cycle, referenceS) - start) / (CyclePlayedS(cycle, cycle.durationS) - start));
  }

  /**
   * 拉机柄（接管机枪排卡壳时的 R）：右手离开握把，抓住机柄往后一拉再送回去，回到握把。
   * 没有可动机柄的枪、或正在换匣/拉栓时什么也不做。
   */
  TriggerCharge(duration = 0.6) {
    if (!this.weapon || !this.rig?.parts.bolt || this.IsBusy()) return false;
    this._StartAction("charge", duration);
    return true;
  }

  /** 装填。按 reloadKind 分支：桥夹 / 上插弹匣 / 漏斗。 */
  TriggerReload({ remainingRounds = this.visualAmmo ?? 0 } = {}) {
    if (!this.weapon || !this.rig) return false;
    if (this.IsBusy()) return false;
    const kind = this.weapon.reloadKind;
    if (!kind) return false;
    this.pendingBoltAt = -1;
    this._StartAction("reload", this.weapon.reloadTimeS || 3.0);
    this.action.reloadKind = kind;
    const rounds = Number.isFinite(remainingRounds) ? Clamp(Math.floor(remainingRounds), 0, this.weapon.magazine || 5) : 0;
    this.action.roundsRemaining = rounds;
    this.action.startedOpen = this.boltOpen;
    this.action.ejectSpent = !!this.spentCasePending && !this.boltOpen;
    this.action.ejectLive = !this.spentCasePending && !this.boltOpen && rounds > 0;
    this.action.packetRounds = Math.max(0, rounds - (this.action.ejectLive ? 1 : 0));
    this.action.loadRounds = (this.weapon.magazine || 5) - this.action.packetRounds;
    if (kind === "stripper") this._ConfigureReloadProp(this.clipProp, this.clipProp.userData.profile, this.action.loadRounds);
    if (kind === "enBloc") this._ConfigureReloadProp(this.usedPacketProp, "HanYang", this.action.packetRounds);
    // A Blender reload clip (FPS_SKELETAL_RELOADS) replaces the procedural tracks; a bolt
    // already held open skips the opening beats, so that reload is shorter.
    const skeletal = this.skeletalAnimation?.ReloadSpec();
    if (skeletal) {
      const startS = this.boltOpen ? skeletal.openSkipS : 0;
      const startAds = Clamp01(this.adsSpring.value);
      const leadInS = startAds > 0.05 ? 0.26 * startAds : 0;
      this.action.skeletal = {
        ...skeletal,
        startS,
        startAds,
        leadInS,
        blendInS: leadInS > 0 ? skeletal.blendInS : Mix(skeletal.blendInS, skeletal.adsBlendInS, startAds),
      };
      this.action.duration = this.skeletalAnimation.Clip(skeletal.clip).duration - startS + leadInS;
    }
    this.action.reloadTimeline = new FirearmReloadTimeline(this.weapon,this.action);
    return true;
  }

  /**
   * 白刃出招。mode：
   *   "slash"  大刀劈砍（melee 类武器）
   *   "cut"    上了刺刀的枪：挥砍（点按，快而浅）
   *   "thrust" 上了刺刀的枪：蓄力劈刺（按住松手），power 0..1 决定突刺深度
   *   "bash"   没上刺刀：枪托砸（蓄力只加 power）
   * 不传 mode 按持械状态推：大刀→slash，已上刺刀→thrust，否则→bash
   * （兼容既有调用）。从 meleeWind（蓄力）切入是合法转换，不算 Busy。
   */
  TriggerMelee(mode = null, power = 1) {
    if (!this.weapon || !this.rig) return false;
    const winding = !!(this.action && this.action.kind === "meleeWind");
    if (!winding && this.IsBusy()) return false;
    const isBlade = this.weapon.kind === "melee";
    const fixed = this.bayonetFixed && !!this.weapon.bayonet;
    if (!mode) mode = isBlade ? "slash" : (fixed ? "thrust" : "bash");
    const spec = GUN_MELEE[mode === "cut" ? "slash" : mode];
    const stroke = this.weaponId === "Dadao" && mode === "slash" ? MELEE_WEAPONS.Dadao.light : null;
    const duration = stroke ? stroke.windup + stroke.active + stroke.recovery
      : isBlade ? (this.weapon.swingTimeS || 0.62) : (spec?.timeS || 0.55);
    const a = this._StartAction("melee", duration);
    a.melee = mode;
    a.power = Clamp01(power);
    // 蓄力段已经把「后拉」演完了，出招直接从爆发段接上，不再抬一次手
    if (winding) a.t = mode === "thrust" ? 0.22 : 0.14;
    return true;
  }

  /**
   * 白刃蓄力：按住（V 或空枪左键）那一段的持续姿态。
   * 松手时调用方按住了多久决定挥砍还是劈刺，再走 TriggerMelee(mode, power)。
   * 大刀不蓄力（swingTimeS 里自带 90 ms 短蓄），投掷物走 cook，不进这里。
   */
  BeginMeleeCharge() {
    if (!this.weapon || !this.rig) return false;
    if (this.weapon.kind === "melee" || this.weapon.kind === "throwable") return false;
    if (this.IsBusy()) return false;
    const a = this._StartAction("meleeWind", GUN_MELEE.chargeMaxS);
    a.fixed = this.bayonetFixed && !!this.weapon.bayonet;
    return true;
  }

  /** 取消蓄力（换枪、死亡、菜单）。不出招，姿态自然回位。 */
  CancelMeleeCharge() {
    if (this.action && this.action.kind === "meleeWind") this.action = null;
  }

  /**
   * 装/卸刺刀。fix = 目标状态。逻辑状态立刻翻（深度预算、后续出招按新状态走），
   * 可见性等动画中段左手真的够到枪口那一下再翻，"咔哒"才落在点上。
   */
  TriggerFixBayonet(fix) {
    if (!this.weapon || !this.rig || !this.weapon.bayonet) return false;
    if (!this.rig.parts.bayonet) return false;
    if (this.IsBusy()) return false;
    const a = this._StartAction("fixBayonet", 0.95);
    a.fix = !!fix;
    this.bayonetFixed = !!fix;
    this.bladeBlood?.SetBayonetFixed(this.bayonetFixed);
    this._RecomputeCompensation(this._lastWorldFov || 60);
    return true;
  }

  /** 直接同步刺刀状态（换枪/重生时用；带动画的路径走 TriggerFixBayonet）。 */
  SetBayonetFixed(fixed) {
    this.bayonetFixed = !!fixed;
    if (this.rig && this.rig.parts.bayonet) {
      this.rig.parts.bayonet.visible = this.bayonetFixed && !!(this.weapon && this.weapon.bayonet);
    }
    this.bladeBlood?.SetBayonetFixed(this.bayonetFixed);
    this._RecomputeCompensation(this._lastWorldFov || 60);
  }

  /** 投弹。power 0..1 是蓄力（只影响出手速度与摆幅，不影响时长）。startT 可从已抬臂架势直接起甩。 */
  TriggerThrow(power = 1, { kind = null, onRelease = null, startT = 0 } = {}) {
    // 其余 Trigger* 都有这道闸，只有这个漏了：空手时 _StepAction 会直接 return，
    // action 的 t 永远推不到 1，onThrowRelease / onActionEnd 一次都不触发，
    // 这一发就被静默吞掉了。
    if (this.IsBusy()) return false;
    let restoreWeapon = null;
    // 端着别的（G / H 快扔）：右手临时换成这颗投掷物播它自己的轨迹，收招换回。
    // 集束弹原来不换，左手掏一颗普通木柄弹做样子。
    if (THROW_TRACKS[kind] && this.weaponId !== kind) {
      restoreWeapon = { id:this.weaponId, variant:this.weaponVariant, armPose:this.armPoseKey,
        boltOpen:this.boltOpen, pendingBoltAt:this.pendingBoltAt, pendingHoldOpen:this.pendingHoldOpen };
      this.Equip(kind, 0, { instant:true });
    }
    if (!this.rig) return false;
    this._StartAction("throw", (THROW_TRACKS[this.weaponId] || FPS_GRENADE_THROW).durationS);
    if (startT > 0) this.action.t = Math.min(0.44, startT);
    this.action.restoreWeapon = restoreWeapon;
    this.action.onRelease = onRelease;
    this.action.power = Clamp01(power);
    // 手里已经是手榴弹就用它自己；否则左手掏一颗出来（步枪单手垂下）
    this.action.offhand = !this.weapon || this.weapon.kind !== "throwable";
    if (this.action.offhand) this.offhandGrenade.visible = true;
    return true;
  }

  /** 特制拉线木柄弹的第一人称姿态覆写（null = 交还默认持握）。 */
  SetTimedGrenadePose(pose) {
    this.timedGrenadePose = pose || null;
  }

  /**
   * 剧本打断（第一关 09 进门被撞翻）：手上正在做的动作当场收尾，走正常的收尾回调
   *（换弹就算换完、拉栓就算拉完），不留半截状态。没有动作返回 false。
   */
  CompleteAction() {
    const a = this.action;
    if (!a || !this.rig) return false;
    this._EndAction(a);
    return true;
  }

  IsBusy() {
    if (!this.action) return false;
    return this.action.kind === "bolt" || this.action.kind === "reload"
      || this.action.kind === "melee" || this.action.kind === "meleeWind"
      || this.action.kind === "fixBayonet" || this.action.kind === "throw";
  }

  /** 枪口世界坐标。注意要反解掉 FOV/深度压缩，否则弹道会从"缩小后的假位置"射出。 */
  MuzzleWorld(target = new THREE.Vector3()) {
    if (!this.muzzleAnchor) return target.set(0, 0, 0);
    this.root.updateWorldMatrix(true, false);
    this.muzzleAnchor.updateWorldMatrix(true, false);
    this.muzzleAnchor.getWorldPosition(target);
    this.root.worldToLocal(target);
    target.divide(this.compensation);
    this.root.localToWorld(target);
    return target;
  }

  /** 枪口指向（世界方向，已归一化）。 */
  MuzzleForward(target = new THREE.Vector3()) {
    if (!this.muzzleAnchor) return target.set(0, 0, -1);
    this.muzzleAnchor.getWorldQuaternion(this._tmpQuat);
    return target.set(0, 0, -1).applyQuaternion(this._tmpQuat).normalize();
  }

  /** 取走自上次调用以来累积的相机踢动（弧度）。调用方把它加到自己的 pitch/yaw 上。 */
  ConsumeCameraKick(target = new THREE.Vector2()) {
    target.set(this.cameraKick.x - this.cameraKickTaken.x, this.cameraKick.y - this.cameraKickTaken.y);
    this.cameraKickTaken.copy(this.cameraKick);
    return target;
  }

  _StartAction(kind, duration) {
    this.action = { kind, t: 0, duration: Math.max(0.05, duration), stage: 0 };
    return this.action;
  }

  // -------------------------------------------------------------------------
  // 每帧
  // -------------------------------------------------------------------------

  /**
   * @param {number} dt 秒
   * @param {object} input { moveSpeed, strafe, grounded, verticalVelocity, sprint, ads,
   *                         lookDeltaYaw, lookDeltaPitch, freeAimYaw, freeAimPitch,
   *                         crouch, elapsed, lowAmmo, wallDistance, swayCondition, exertion }
   */
  AddBulletWound(part, direction, info = {}) {
    this.woundBlood ||= new Map();
    const roots = /arm|limb/i.test(part) ? [...new Set(Object.values(this.armRigs).map(r => r.root))]
      : this.body ? [this.body.root] : [];
    for (const root of roots) {
      let wounds = this.woundBlood.get(root);
      if (!wounds) { wounds = new CharacterWounds(root); this.woundBlood.set(root,wounds); }
      // Foreground arms use weapon FOV and owner-body has a camera clearance offset.
      // Map the struck segment to each display rig rather than reusing world coordinates.
      wounds.Add({part, shapeId: info.shapeId, direction, preferCloth: part !== "head"});
    }
  }

  ClearWounds() {
    for (const wounds of this.woundBlood?.values() || []) wounds.Clear();
    this.woundBlood?.clear();
  }

  Update(dt, input = {}) {
    ResetDeathHands(this);
    // 这一帧要把整棵第一人称树的局部变换重写一遍，上一帧刷好的世界矩阵全部作废。
    this._rootMatrixFresh = false;
    for (const wounds of this.woundBlood?.values() || []) wounds.Update(dt);
    // 掉帧保护：dt 大到 0.2 s 时弹簧不炸也会把枪甩到画面外
    const step = Clamp(dt || 0, 0, 0.05);
    this.elapsed = input.elapsed != null ? input.elapsed : this.elapsed + step;

    const moveSpeed = Clamp01(input.moveSpeed ?? 0);
    const strafe = Clamp(input.strafe ?? 0, -1, 1);
    const grounded = input.grounded !== false;
    const verticalVelocity = Clamp(input.verticalVelocity ?? 0, -14, 6);
    const jumpRise = grounded ? 0 : Clamp01(verticalVelocity / 4.65);
    const jumpFall = grounded ? 0 : Clamp01(-verticalVelocity / 8);
    const sprint = Clamp01(input.sprint ?? 0);
    const crouch = Clamp01(input.crouch ?? 0);
    if (Number.isFinite(input.ammo)) this.visualAmmo = Math.max(0, input.ammo);
    if (Number.isFinite(input.ammo)) this.feedRounds = input.ammo;
    const lowAmmo = Number.isFinite(input.ammo) ? input.ammo <= 0 : !!input.lowAmmo;
    const wallTarget = this.weapon?.ammo ? Clamp01(input.wallLower ?? 0) : 0;
    const wallTime = wallTarget > (this.wallLower || 0) ? WALL_CARRY.lowerS : WALL_CARRY.raiseS;
    this.wallLower = (this.wallLower || 0) + (wallTarget - (this.wallLower || 0)) * (1 - Math.exp(-step / wallTime));

    // 世界 FOV 从父相机上读（调用方开镜时会改它），读不到就沿用上次
    const parent = this.root.parent;
    const worldFov = parent && parent.isPerspectiveCamera ? parent.fov : (this.worldFovBase || 65);

    // --- 动作推进 -----------------------------------------------------------
    this._StepAction(step, lowAmmo);
    // QTE 是临时高优先级动作层，覆盖既有拉栓/挥刀残留，但不另起自己的计时器；
    // 规则控制器给的 pose 同时驱动 HUD、敌人骨架与这一双第一人称手臂。
    if (input.meleeCombat) this._AnimMeleeBaked(input.meleeCombat);

    // 装填/拉栓/劈砍时强制脱离瞄准：手都离开握把了还能瞄才是穿帮
    // 逐帧拉栓自己给出「枪离开瞄准线」的曲线（落低 / 低头），不用通用的 Pulse。
    const legacyMotion = this.comparisonProfile === "before";
    const cycle = this.boltCycleState;
    const cycleAway = cycle ? Math.max(cycle.lower, cycle.head) : 0;
    const procBolt = !legacyMotion && this.action?.kind === "bolt" && !cycle;
    const boltAway = procBolt ? Math.sin(Math.PI * Clamp01(this.action.t)) ** 1.35 : 0;
    const actionBlend = this.action && !cycle && !procBolt ? Ease.Pulse(Clamp01(this.action.t)) : 0;
    // 这一份要给相机看：相机的 FOV 也得跟着枪一起离开瞄准线，
    // 否则枪都甩出画面了视野还是窄的 —— 玩家读到的是「视野卡住」而不是「在拉栓」。
    // 让相机读这条曲线（而不是自己另起一个定时器 snap 出去再 snap 回来），
    // 因果才是对的：**视野丢失是因为枪动了**，两者本来就该是同一条曲线。
    // A Blender reload clip holds the rifle in its own hip-based poses throughout: aiming is
    // dropped for the whole reload (its first frames ease down from the sights) and comes back after.
    const boltAdsDrop = 1 - (FPS_BOLT_HAND.boltAdsKeep ?? 0.72);
    const skel = this.action?.skeletal || null;
    const skelElapsed = skel ? this.action.t * this.action.duration : 0;
    const skelLeadS = skel?.leadInS || 0;
    const skelInWindow = skelLeadS > 0 ? skelLeadS * 0.80 : (skel?.blendInS || 0);
    const skeletalIn = skel && skel.startAds > 0.01 && skelInWindow > 0
      ? skel.startAds * (1 - Ease.InOut(Clamp01(skelElapsed / skelInWindow)))
      : 0;
    const skeletalOut = skel?.blendOutS > 0
      ? Ease.InOut(Clamp01(1 - Math.max(0, (1 - this.action.t) * this.action.duration) / skel.blendOutS))
      : 0;
    const skeletalAds = Math.max(skeletalIn, skeletalOut);
    // 空仓挂机（boltOpen === true 且不在骨骼装填尾段）时枪栓竖在机匣后方，
    // 禁止贴眼开镜与缩放，避免竖起的拉机柄直接怼在照门和屏幕正中（由情境 HUD 提示「R 装弹」）。
    // 打完最后一发开始拉空栓（pendingHoldOpen）时，先放完击发上扬，再在拉栓前半段（0.14 -> 0.55）顺滑退镜，
    // 避免一扣扳机立刻弹回腰射，也避免整段拉栓顶在镜里收尾瞬间跳回腰射。
    const openBoltExit = (this.action?.kind === "bolt" && this.pendingHoldOpen)
      ? Ease.InOut(Ease.Seg(this.action.t, 0.14, 0.55))
      : 0;
    const boltClosed = (this.boltOpen && !skel) ? 0 : (1 - openBoltExit);
    this.adsSuppress = (skel ? skeletalAds * (1 - this.wallLower)
      : (cycle ? 1 - cycleAway : procBolt ? 1 - boltAway * boltAdsDrop : 1 - Clamp01(actionBlend * 1.4)) * (1 - this.wallLower)) * boltClosed;
    // 逐帧拉栓与程序化抵肩拉栓都保留开镜底座，避免中正式/三八式每打一发都暴力退回腰射再缩回。
    const adsActionKeep = (skel ? skeletalAds * (1 - this.wallLower)
      : cycle ? 1 - this.wallLower : procBolt ? (1 - boltAway * 0.38) * (1 - this.wallLower) : this.adsSuppress) * boltClosed;
    // 开镜意图优先于冲刺（Script_Player / 靶场开镜时均立即终止冲刺），
    // 不再用衰减中的 sprint 反压 adsInput，避免冲刺转开镜被拖慢一倍。
    const wantAdsNow = Clamp01(input.ads ?? 0);
    const sprintBlockAds = wantAdsNow > 0.25 ? 0 : sprint * 0.9;
    const adsInput = wantAdsNow * adsActionKeep * (1 - sprintBlockAds);

    // --- 弹簧 ---------------------------------------------------------------
    const ads = Clamp(this.adsSpring.Step(step, adsInput), -0.2, 1.2);
    // 托枪手的开镜握法与枪身共用同一套 adsSpring 刚度/阻尼，拉栓时不跟枪临时离开瞄准线走；
    // 但进入/退出骨骼换弹时随 skeletalAds 同步切回腰射握法，保证过渡期左手贴合护木不穿模。
    const adsGripTarget = wantAdsNow * (skel ? skeletalAds : 1) * (1 - this.wallLower) * (1 - sprintBlockAds) * boltClosed;
    this.adsGrip = Clamp01(this.adsGripSpring.Step(step, adsGripTarget));
    // 两个阈值分开 = 迟滞。用同一个值的话，弹簧那点过冲会让右手在阈值上每帧闪一下。
    if (this.adsHideParts.length) {
      const adsShown = ads * (1 - cycleAway);   // 枪落下来看机匣时，贴眼藏掉的枪托要放回来
      if (!this.adsHidden && adsShown > 0.55) {
        for (const mesh of this.adsHideParts) mesh.visible = false;
        this.adsHidden = true;
      } else if (this.adsHidden && adsShown < 0.45) {
        this._RestoreAdsHideParts();
      }
    }
    // 冲刺→开镜走更干脆的收枪刚度（~145 ms 收完，紧贴原地开镜节奏，对标 COD14 sprint-to-ADS），
    // 普通进出冲刺仍保持 [90, 0.95] 的沉稳节奏，不再拖着冲刺斜姿态横跨半秒。
    const sprintTarget = sprint * (1 - adsInput) * (grounded ? 1 : 0);
    const sprintOutToAds = adsInput > 0.25 && sprintTarget < 0.1;
    const sprintK = sprintOutToAds ? 900 : 90;
    const sprintZeta = sprintOutToAds ? 0.92 : 0.95;
    this.sprintSpring.stiffness = sprintK;
    this.sprintSpring.damping = 2 * sprintZeta * Math.sqrt(sprintK);
    const sprintSpringValue = this.sprintSpring.Step(step, sprintTarget);

    // --- 冲刺姿态的白刃静音 --------------------------------------------------
    // 冲刺姿态是"把刀压到画面右下角、让出视野"，这条本身没错；错的是挥刀也从那儿起手。
    // 实测（大刀 Shift+W 冲刺中挥一刀）刀尖的 NDC 轨迹：静止就在 (0.87, −0.54)，
    // 蓄力顶点冲到 (1.60, −1.09) —— 整条刀弧在画面外走完，玩家只看到手抖了一下。
    // 所以挥刀期间把冲刺姿态按下去，刀回到腰射姿态劈完，收招后再让它自己压回去。
    //
    // 静音的是**姿态**，不是冲刺本身：脚下照跑、体力照扣、步伐晃动（bob/cadence 读的是
    // 原始 sprint）也照旧。"边跑边挥刀"要的就是这个 —— 停下来才能挥的刀不是大刀。
    // 蓄力（meleeWind）与装刺刀也算白刃期：这两段同样不能从冲刺姿态起手
    const meleeing = (!!input.meleeCombat && input.meleeCombat.state !== "idle") || !!(this.action && (this.action.kind === "melee"
      || this.action.kind === "meleeWind" || this.action.kind === "fixBayonet"));
    // 起 30 / 落 8：劈砍的蓄力段只有 90 ms，姿态必须在蓄力里就让出来，否则出刀那一下
    // 还有半个冲刺姿态压着。收招慢一倍，免得刀"啪"地弹回冲刺位置。
    this.meleeSprintMute += ((meleeing ? 1 : 0) - this.meleeSprintMute)
      * (1 - Math.exp(-step * (meleeing ? 30 : 8)));
    const sprintValue = sprintSpringValue * (1 - this.meleeSprintMute);

    // 骨骼双臂覆盖整条冲刺姿态；这里绝不再切回第二套手，避免显隐闪帧和腕位跳变。
    const crouchValue = this.crouchSpring.Step(step, crouch);
    const equip = Clamp01(this.equipSpring.Step(step, 1));

    // 落地检测：滞空越久，落地那一下越沉
    if (!grounded) this.airTime += step;
    if (grounded && !this.prevGrounded) {
      this.landSpring.Impulse(-Clamp(this.airTime, 0.05, 0.7) * 0.9);
      this.airTime = 0;
    }
    this.prevGrounded = grounded;
    const land = this.landSpring.Step(step, grounded ? 0 : 0.15);

    // 自定义自由瞄准值仍可驱动枪体，但默认三档均为 0：标准 FPS 下鼠标直接转相机，
    // HUD、弹道与机械瞄具共用屏幕中心，不再让枪口先在画面里游动。
    const freeAimYaw = Clamp(input.freeAimYaw ?? 0, -0.25, 0.25);
    const freeAimPitch = Clamp(input.freeAimPitch ?? 0, -0.25, 0.25);

    // --- 摇摆：枪滞后于视线，停下后平顺回位（COD，不过冲）---------------------
    // 传进来的是"这一帧转了多少弧度"；LookSway 先折成「度 / (1/60 s)」再限幅，
    // 帧率怎么变手感都不变。枪口朝向与位置都落在转向的后面。
    const adsVisual = Clamp01(ads);
    const idleKind = AIM_IDLE_SWAY.kinds.includes(this.weapon?.kind);
    const swayOn = idleKind && !this.mount && this.aimSwayEnabled;
    const swayGain = (this.weapon ? this.weapon.swayScale ?? 1 : 1) * (1 - adsVisual);
    const gaitRaw = Math.max(moveSpeed, sprint);
    const walkRef = MOVE_INERTIA.walkSpeedMps;
    const synthSpeedMps = moveSpeed * walkRef * (sprint > 0.35 ? 1.55 : 1);
    const rightMps = Number.isFinite(input.localMoveRight) ? input.localMoveRight : (strafe || 0) * synthSpeedMps;
    const forwardMps = Number.isFinite(input.localMoveForward)
      ? input.localMoveForward
      : (input.forward ?? (Math.abs(strafe || 0) > 0.01 ? 0 : (moveSpeed > 0.01 ? 1 : 0))) * synthSpeedMps;
    const stanceEye = Number.isFinite(input.stanceEyeHeight)
      ? input.stanceEyeHeight
      : (1.65 - crouch * 0.58 - Clamp01(input.prone ?? 0) * 1.15);
    const massScale = this.weapon ? Clamp((this.weapon.swayScale ?? 1) * 0.92 + 0.08, 0.65, 1.35) : 1;
    const inertiaOn = !legacyMotion && !this.mount && this.aimSwayEnabled;
    if (!inertiaOn) this.moveInertia.Reset();
    const inertia = inertiaOn
      ? this.moveInertia.Step(step, {
        rightMps, forwardMps, gaitTarget: gaitRaw, eyeHeight: stanceEye,
        grounded, ads: adsVisual, massScale,
      })
      : this.moveInertia;
    const sway = this.lookSway.Step(step, input.lookDeltaYaw || 0, input.lookDeltaPitch || 0,
      swayGain, inertiaOn ? 0 : strafe);
    const decoupleAllowed = inertiaOn && !!this.weapon && !this.action?.skeletal && !this.meleeVideoFrame && !this._ThrowTrack();
    // Crossfade decoupling in lockstep with skeletal Idle weight so Idle -> live IK never snaps
    // in 1 frame and baked Idle hands never detach from the rifle during the 0.12 s fade.
    const skelIdleRaw = (this.skeletalAnimation?.Clip?.("Idle")
      && !(ads > 0.001 || wantAdsNow > 0.001 || sprintValue > 0.001 || sprint > 0.001))
      ? Clamp01(this.skeletalAnimation.idleWeight ?? 0) : 0;
    const skelIdleSmooth = skelIdleRaw * skelIdleRaw * (3 - 2 * skelIdleRaw);
    const decoupleTarget = decoupleAllowed ? (1 - skelIdleSmooth) : 0;
    this.inertiaDecoupleWeight += (decoupleTarget - this.inertiaDecoupleWeight) * (1 - Math.exp(-18 * step));
    const dw = Clamp01(this.inertiaDecoupleWeight);
    const sh = MOVE_INERTIA.shoulderShare;
    const shX = Mix(1, sh.x, dw), shY = Mix(1, sh.y, dw), shZ = Mix(1, sh.z, dw);
    const shP = Mix(1, sh.pitch, dw), shYaw = Mix(1, sh.yaw, dw), shR = Mix(1, sh.roll, dw);
    const lookSh = Mix(1, MOVE_INERTIA.lookSwayShoulderShare, dw);
    const swX = sway.x * lookSh + (inertiaOn ? inertia.x * shX : 0);
    const swY = sway.y * lookSh + (inertiaOn ? inertia.y * shY : 0);
    const swZ = inertiaOn ? inertia.z * shZ : 0;
    const swPitch = sway.pitch * lookSh + (inertiaOn ? inertia.pitch * shP : 0);
    const swYaw = sway.yaw * lookSh + (inertiaOn ? inertia.yaw * shYaw : 0);
    const swRoll = (sway.roll + sway.strafeRoll) * lookSh + (inertiaOn ? inertia.roll * shR : 0);
    this.swayPivot.rotation.set(swPitch, swYaw, swRoll, "YXZ");
    this.swayPivot.position.set(swX, swY, swZ);
    let wpX = sway.x * (1 - lookSh) + (inertiaOn ? inertia.x * (1 - shX) : 0);
    let wpY = sway.y * (1 - lookSh) + (inertiaOn ? inertia.y * (1 - shY) : 0);
    let wpZ = inertiaOn ? inertia.z * (1 - shZ) : 0;
    let wpPitch = sway.pitch * (1 - lookSh) + (inertiaOn ? inertia.pitch * (1 - shP) : 0);
    let wpYaw = sway.yaw * (1 - lookSh) + (inertiaOn ? inertia.yaw * (1 - shYaw) : 0);
    let wpRoll = (sway.roll + sway.strafeRoll) * (1 - lookSh) + (inertiaOn ? inertia.roll * (1 - shR) : 0);

    // --- 步伐晃动：与 FirstPersonGait 步频与触地相位对齐 ----------------------
    const gait = inertiaOn ? inertia.gaitEnvelope : gaitRaw;
    const moveMag = Math.hypot(rightMps, forwardMps);
    const bodyGait = this.body?.gait;
    if (bodyGait?.moving && (input.prone || 0) < 0.6) {
      this.bobPhase = bodyGait.phase * Math.PI * 2;
    } else {
      // 无第一人称身体或卧姿时按同一张步频表推进（一个完整周期 = 左右各一步）
      const speedRef = moveMag > 0.05 ? moveMag : Mix(3.05, 5.25, sprint) * Mix(1, 0.53, crouchValue);
      const cadence = (Interp(FIRST_PERSON_BODY.cadence, Math.min(speedRef, 7)) / 2) * Math.PI * 2;
      this.bobPhase += step * cadence * (legacyMotion ? (0.25 + gait * 0.75) : (0.08 + gait * 0.92));
      if (this.bobPhase > Math.PI * 200) this.bobPhase -= Math.PI * 200;   // 别让 float 精度慢慢烂掉
    }
    const bobScale = gait * (1 - adsVisual) * Mix(1, 0.55, crouchValue);
    // Pure sideways strafing should stay horizontal instead of bouncing the muzzle up/down.
    const lateralShare = moveMag > 0.15 ? Math.abs(rightMps) / moveMag : 0;
    const vertBobScale = bobScale * (legacyMotion ? 1 : Mix(1, 0.42, lateralShare));
    const ampX = Mix(0.013, 0.030, sprint) * bobScale;
    const ampY = Mix(0.009, 0.020, sprint) * vertBobScale;
    const phase = this.bobPhase;
    // 8 字：横向一倍频、纵向二倍频；-cos(2·phase) 让枪身在 phase = 0 / π（左右脚触地瞬间）下沉触底。
    const bobX = Math.sin(phase) * ampX;
    const bobY = legacyMotion
      ? (-Math.cos(phase * 2) * ampY * 0.5 - Math.abs(Math.sin(phase)) * ampY)
      : (-Math.cos(phase * 2) * ampY * 0.55);
    // 站着不动时的呼吸：幅度只有走路的十分之一，但没有它枪就是"钉死"的
    const idle = (1 - gait) * (1 - adsVisual);
    const breathY = Math.sin(this.elapsed * 1.15) * 0.0026 * idle;
    const breathX = Math.sin(this.elapsed * 0.73 + 1.3) * 0.0020 * idle;

    // 照门摇摆（B 层，只转 root，在 FOV 压扁层之上，屏幕角 = 施加角）：开镜转向惯性 + 走动晃动，
    // 静止时归零，所以停稳的照门仍在屏幕中心；Player.AimDirection 加同一角度，子弹跟照门走。
    const effectiveAdsStrafe = inertiaOn
      ? (Math.abs(strafe || 0) > 0.01 ? Clamp(rightMps / walkRef, -1, 1) : 0)
      : strafe;
    const adsSway = this.adsLookSway.Step(step, input.lookDeltaYaw || 0, input.lookDeltaPitch || 0,
      swayOn ? adsVisual * (this.weapon.swayScale ?? 1) : 0, effectiveAdsStrafe);
    const bob = swayOn
      ? AdsMoveBob(this.bobPhase, adsVisual * gait * Mix(1, ADS_MOVE_BOB.crouchScale, crouchValue))
      : { pitch: 0, yaw: 0, roll: 0 };
    const sightSway = this.sightSway;
    sightSway.pitch = swayOn ? adsSway.pitch + bob.pitch : 0;
    sightSway.yaw = swayOn ? adsSway.yaw + bob.yaw : 0;
    sightSway.roll = swayOn ? adsSway.roll + adsSway.strafeRoll + bob.roll : 0;
    this.root.rotation.set(freeAimPitch + sightSway.pitch, freeAimYaw + sightSway.yaw, sightSway.roll, "YXZ");

    // 整条视线的呼吸漂移（A 层，所有枪，腰射减半）：呼吸 8 字 + 慢游走 + 细颤，
    // 由 Player.SwayCondition（姿态、体力、伤、屏息、喘气）缩放。
    // 飘的是整条视线（Script_FrameStepsPlayer 转相机、Player.AimDirection 加同一角度）：
    // 手、照门、准心在画面里一起不动，世界在动，子弹打向飘到的地方。走动、拉栓落低时淡掉。
    // 这些枪不再给腰射呼吸那点枪身平移（那会让手和准心各飘各的）。
    if (!this.aimSwayEnabled) this.aimIdleSway.Reset();
    const idleDrift = this.aimSwayEnabled
      ? this.aimIdleSway.Step(step, { elapsed: this.elapsed, ads: adsVisual, gait, cycleAway,
        active: idleKind && !this.mount, condition: input.swayCondition ?? 1, exertion: input.exertion ?? 0 })
      : { pitch: 0, yaw: 0 };
    const drift = this.holdDrift;
    drift.pitch = idleDrift.pitch; drift.yaw = idleDrift.yaw;
    const breath = idleKind ? 0 : 1;
    const bobRx = -Math.cos(phase * 2) * 0.010 * vertBobScale;
    const bobRy = Math.sin(phase) * 0.014 * bobScale;
    const bobRz = -Math.sin(phase) * 0.018 * bobScale;
    const shBobX = Mix(1, 0.28, dw);
    const shBobY = Mix(1, 0.45, dw);
    const shBobR = Mix(1, 0.28, dw);
    this.bobPivot.position.set(bobX * shBobX + breathX * breath, bobY * shBobY + breathY * breath, 0);
    this.bobPivot.rotation.set(bobRx * shBobR, bobRy * shBobR, bobRz * shBobR);
    if (dw > 1e-4) {
      wpX += bobX * (1 - shBobX);
      wpY += bobY * (1 - shBobY);
      wpPitch += bobRx * (1 - shBobR);
      wpYaw += bobRy * (1 - shBobR);
      wpRoll += bobRz * (1 - shBobR);
    }

    // --- 状态层：起跳收枪 / 滞空换重心 / 落地下沉 / 蹲低 / 掏枪 / 贴墙收枪 ---
    // 上升段枪口略压、枪身贴胸；越过最高点以后手臂开始向前接落地。
    // 这里读竖直速度而不是只读 grounded，同一次滞空才会有清楚的两段动作。
    // 蹲低只是腰射的持枪姿态，开镜时必须淡掉：它叠在解出来的开镜姿势外面，
    // 原来蹲着开镜照门会比屏幕中心低 1.2 cm（720p 下约 20 px），弹孔全落在准星上方。
    const crouchCarry = crouchValue * (1 - adsVisual);
    // 跳跃这几项（2026-10-21 收小）：原先一次原地跳枪身上下走 7 cm、枪口俯仰甩 15°，
    // 连跳时整把枪在画面里上下翻，玩家原话"过于夸张不写实"。现在一跳约 2 cm、俯仰约 5°，
    // 跟 COD 的落地一沉同一个量级。Script_JumpTest 卡着上下限。
    let stateY = land * 0.030 - jumpRise * 0.012 + jumpFall * 0.006
      + crouchCarry * -0.012 + (1 - equip) * -0.26;
    let stateZ = jumpRise * 0.012 - jumpFall * 0.005 + crouchCarry * 0.010;
    let stateRx = land * 0.07 - jumpRise * 0.05 + jumpFall * 0.035 + (1 - equip) * -0.55;
    // 近爆的身体反应（Script_BlastFlinch.arms，2026-10-21）：枪往下压、往胸口收、枪口下垂；头转开时手臂跟得少
    //（ry / rz 反向转回一部分），所以枪在画面里往爆点那一侧甩；之后几秒手在抖。开镜时一样要抖、一样要缩。
    const flinch = input.blastFlinch || null;
    if (flinch) { stateY += flinch.dy; stateZ += flinch.dz; stateRx += flinch.rx; }

    this.statePivot.position.set(flinch ? flinch.dx : 0, stateY, stateZ);
    this.statePivot.rotation.set(stateRx, (1 - equip) * 0.35 + (flinch ? flinch.ry : 0),
      (1 - equip) * -0.25 + (flinch ? flinch.rz : 0), "YXZ");

    // --- 后坐 ---------------------------------------------------------------
    const kick = this.recoilKick.Step(step, 0);
    const rise = this.recoilRise.Step(step, 0);
    const rPitch = this.recoilPitchSpring.Step(step, 0);
    const rYaw = this.recoilYawSpring.Step(step, 0);
    this.recoilPivot.position.set(rYaw * 0.20, rise, kick);
    this.recoilPivot.rotation.set(rPitch, rYaw, rYaw * 0.85, "YXZ");

    // --- 姿态插值：腰射 → 开镜 → 冲刺 ---------------------------------------
    // 上了刺刀先给腰射姿态加一份"端刺刀"的增量（见 BAYONET_CARRY 的抬头）。
    // 只加在腰射上：开镜姿态是解出来让照门落在屏幕正中的，动一个数就歪。
    // 出招那一下压平（见 BAYONET_CARRY_STRIKE）：斜端着的枪要先摆正才谈得上
    // "照着准心捅出去"。蓄力段不压 —— 那一段本来就是把枪往后拉的预备姿态。
    // The shared melee director owns complete weapon poses, including the ready stance.
    // Keep its calibrated base level; legacy full carry would cant every authored thrust.
    const striking = !!input.meleeCombat || !!(this.action && this.action.kind === "melee");
    // 装/卸刺刀那 0.95 s 里不走这条：那段动画自己就在转枪（ry 0.34），
    // 再叠一份 0.575 等于把枪甩出画面左上角。那段由动画自己给权重（carryOverride），
    // 末段与抬枪交接，读起来正好是"扣上刀之后把枪端稳"。
    const fixing = !!(this.action && this.action.kind === "fixBayonet");
    const carryTarget = this.bayonetFixed && this.weapon && this.weapon.bayonet && !fixing
      ? (striking ? BAYONET_CARRY_STRIKE : 1) : 0;
    // 装/卸刺刀期间由动画自己说了算（this.carryOverride）：那 0.95 s 里枪本来就在
    // 转，交给指数逼近会先回一趟腰射姿态再斜端起来，画面上是明显的一下回弹。
    if (fixing && this.carryOverride != null) this.bayonetCarry = this.carryOverride;
    this.bayonetCarry += (carryTarget - this.bayonetCarry) * (1 - Math.exp(-step * 7));
    this.headDipRad = 0;
    if (this.rig) {
      const hip = this.bayonetCarry > 1e-3
        ? this._AddPose(this.hipPose, BAYONET_CARRY, this.bayonetCarry)
        : this.hipPose;
      const pose = this._MixPose(hip, this.adsPose, ads);
      let finalPose = this._MixPose(pose, this.sprintPose, Clamp01(sprintValue));
      if (cycle) {
        this._boltResidual = null;
        // 开枪后的上扬左滚叠在当前持枪姿态上（腰射打折扣），再整体落到拉栓低位。
        const spec = this.action.cycle;
        finalPose = this._RisePose(finalPose, cycle.rise, spec.risePivot ?? this._AdsEyeInRig(), Mix(spec.hipRiseScale, spec.adsRiseScale ?? 1, Clamp01(ads)));
        finalPose = this._MixPose(finalPose, this._PoseFromSpec({ mode: "fixed", ...spec.work }), cycle.lower);
        if (cycle.sway) {
          finalPose = this._RisePose(finalPose, cycle.sway, null, 1);
          finalPose.px += cycle.sway[0]; finalPose.py += cycle.sway[1]; finalPose.pz += cycle.sway[2];
        }
        // 腰射没有「先回到脸颊、头再贴上去」那一拍：低头跟着枪一起回。
        const head = Mix(Math.min(cycle.head, cycle.lower), cycle.head, Clamp01(ads));
        finalPose = this._RisePose(finalPose, [0, 0, 0, spec.headPitchRad, 0, 0], null, head);
        // 相机真的低这么多头（Script_FrameStepsPlayer 压相机），上面这一转把枪留在世界里原处。
        this.headDipRad = spec.headPitchRad * head;
      } else if (this._boltResidual) {
        const res = this._boltResidual;
        const decay = step > 0 ? Math.exp(-step * 28) : 1;
        res.lower *= decay;
        res.head *= decay;
        if (res.lower < 1e-4 && res.head < 1e-4) {
          this._boltResidual = null;
        } else {
          finalPose = this._MixPose(finalPose, this._PoseFromSpec({ mode: "fixed", ...res.work }), res.lower);
          const head = Mix(Math.min(res.head, res.lower), res.head, Clamp01(ads));
          finalPose = this._RisePose(finalPose, [0, 0, 0, res.headPitchRad, 0, 0], null, head);
          this.headDipRad = res.headPitchRad * head;
        }
      }
      this.weaponMount.position.set(finalPose.px, finalPose.py, finalPose.pz);
      this.weaponMount.rotation.set(finalPose.rx, finalPose.ry, finalPose.rz, "YXZ");
    }

    // 接管机枪：枪钉在工事上，相机跟着枪摆（Script_Main.MountedCameraEye），所以
    // 这里把走路晃、鼠标甩、落地/蹲低这几层清零，只留后坐（recoilPivot）让枪和肩一起跳。
    // FOV 补偿压回 1：补偿是「整体等比缩到相机跟前」的假深度，枪要真的搁在沙袋上就不能缩。
    // 换匣那一层（actionPivot / reloadPivot）同样清零：随身时绕左手把整挺枪歪过来，
    // 架在工事上的枪不动，只剩右手离开握把去拔插弹匣（手的轨迹本来就写在枪局部）。
    if (this.mount && this.rig) {
      for (const pivot of [this.swayPivot, this.bobPivot, this.statePivot, this.actionPivot, this.inertiaPivot, this.reloadPivot]) {
        pivot.position.set(0, 0, 0); pivot.quaternion.identity();
      }
      this.weaponMount.position.copy(this.mount.position);
      this.weaponMount.quaternion.copy(this.mount.quaternion);
      if (this.compensation.x !== 1 || this.compensation.z !== 1) {
        this.compensation.set(1, 1, 1);
        this.fovRig.scale.set(1, 1, 1);
      }
    }

    // Weapon-only movement/look inertia around the rear stock/grip pocket (camera-aligned
    // axes mapped into weaponMount local space). Shoulders stay anchored to `armAnchor`,
    // so 2-bone arm IK visibly flexes elbows & forearms instead of translating rigidly.
    const rawInertiaMag = inertiaOn
      ? (Math.abs(inertia.x) + Math.abs(inertia.y) + Math.abs(inertia.z)
        + Math.abs(inertia.pitch) + Math.abs(inertia.yaw) + Math.abs(inertia.roll)
        + Math.abs(sway.x) + Math.abs(sway.y) + Math.abs(sway.pitch) + Math.abs(sway.yaw))
      : 0;
    this.inertiaActive = decoupleAllowed && !this.mount && !!this.rig && rawInertiaMag > 0.0012;
    const inertiaMag = Math.abs(wpX) + Math.abs(wpY) + Math.abs(wpZ)
      + Math.abs(wpPitch) + Math.abs(wpYaw) + Math.abs(wpRoll);
    if (dw > 1e-4 && !this.mount && this.rig && inertiaMag > 1e-6) {
      // Smooth ergonomic soft-clamp (linear for normal motion, asymptotic at human wrist/arm limits)
      // so simultaneous movement + fast mouse flick + stride bob compose cleanly without clipping.
      const lim = MOVE_INERTIA.softLimits;
      const SoftLimit = (v, cap) => (cap > 0 ? cap * Math.tanh(v / cap) : v);
      const cX = SoftLimit(wpX, lim.xM);
      const cY = SoftLimit(wpY, lim.yM);
      const cZ = SoftLimit(wpZ, lim.zM);
      const cPitch = SoftLimit(wpPitch, lim.pitchDeg * DEG);
      const cYaw = SoftLimit(wpYaw, lim.yawDeg * DEG);
      const cRoll = SoftLimit(wpRoll, lim.rollDeg * DEG);
      this._inertiaE.set(cPitch, cYaw, cRoll, "YXZ");
      const qCam = this._inertiaQ.setFromEuler(this._inertiaE);
      const qMount = this.weaponMount.quaternion;
      const qInv = this._inertiaQInv.copy(qMount).invert();
      // Local rotation equivalent to camera-space qCam: qLocal = qMount^-1 * qCam * qMount
      this.inertiaPivot.quaternion.copy(qInv).multiply(qCam).multiply(qMount);
      // Pivot around rear stock pocket for two-handed firearms, or right wrist/grip otherwise.
      const twoHanded = this.weapon?.kind === "boltRifle" || this.weapon?.kind === "lmg" || this.weapon?.kind === "hmg";
      const pivotPt = this._inertiaPivotPt.copy(this.handBase.right);
      if (twoHanded) {
        pivotPt.y += MOVE_INERTIA.twoHandStockDownM;
        pivotPt.z += MOVE_INERTIA.twoHandStockBackM;
      }
      this.inertiaAnchor.copy(pivotPt).applyQuaternion(this.inertiaPivot.quaternion);
      this._inertiaV.set(cX, cY, cZ).applyQuaternion(qInv);
      this.inertiaPivot.position.copy(pivotPt).sub(this.inertiaAnchor).add(this._inertiaV);
    } else {
      this.inertiaPivot.position.set(0, 0, 0);
      this.inertiaPivot.quaternion.identity();
    }

    // Lower around the gripping hand, leaving the shoulders in place. The
    // existing hand targets/IK follow this weapon layer automatically.
    this.wallPivot.rotation.set(this.wallLower * WALL_CARRY.pitchRad, 0, 0);
    const wallGrip = this.handBase.right;
    this.wallAnchor.copy(wallGrip).applyQuaternion(this.wallPivot.quaternion);
    this.wallPivot.position.copy(wallGrip).sub(this.wallAnchor);
    this.wallPivot.position.y += this.wallLower * WALL_CARRY.downM;
    this.wallPivot.position.z += this.wallLower * WALL_CARRY.backM;

    // --- FOV 补偿（世界 FOV 变了要重算）-------------------------------------
    const meleeViewTarget = input.meleeCombat ? 1 : 0;
    this.meleeViewFade = step > 0
      ? this.meleeViewFade + (meleeViewTarget - this.meleeViewFade) * (1 - Math.exp(-step * 14))
      : meleeViewTarget;
    this._UpdateRifleView(ads, sprintValue, this.meleeViewFade);
    if (!this.mount && Math.abs(worldFov - (this._lastWorldFov || 0)) > 0.05) {
      this._lastWorldFov = worldFov;
      if (adsInput < 0.02) this.worldFovBase = worldFov;   // 只在没开镜时校准基准
      this._RecomputeCompensation(worldFov);
    }
    // 逐帧拉栓落到低位时第一人称这一层的视角再收窄（workDepthScale 压深度）：枪和手一起变大、凑近，
    // 像 COD 三八式那样拉栓也是近景；整层一起压，手臂 IK 的相对位置不变，不会把手拉变形。
    // A Blender reload clip with a `view` narrows it the same way while it plays.
    if (!this.mount) {
      const depth = cycle && this.action?.cycle?.workDepthScale ? Mix(1, this.action.cycle.workDepthScale, cycle.lower) : 1;
      const view = this.action?.skeletal?.view, viewW = view ? this.skeletalAnimation.ReloadViewWeight() : 0;
      // 贴眼开镜过渡（ads≈0.72..0.95）时右手拇指会扫过 z≈-0.045 m，擦破 camera.near=0.06 m 形成右下角切面；
      // 仅在过渡窗口绕相机原点做等比近景保护缩放（1 → 1.45 → 1），不改变任何屏幕投影 (x/z, y/z) 与稳定开镜轮廓。
      const camAttached = this.root?.parent?.isPerspectiveCamera && this.root.position.lengthSq() < 1e-12;
      const nearWindow = Ease.InOut(Ease.Seg(ads, 0.35, 0.72)) * (1 - Ease.InOut(Ease.Seg(ads, 0.95, 0.995)));
      const nearGuard = camAttached && nearWindow > 0.001 ? Mix(1, 1.45, nearWindow) : 1;
      this.fovRig.scale.set(
        this.compensation.x * nearGuard,
        this.compensation.y * nearGuard,
        this.compensation.z * nearGuard * depth * Mix(1, view?.depthScale ?? 1, viewW),
      );
    }

    // --- 枪焰 / 碎屑 ---------------------------------------------------------
    this._StepFlash(step);
    this._StepDebris(step);
    if (this.riggedArms) {
      this.armAnchor.position.set(0, 0, 0);
      this.armAnchor.quaternion.identity();
      if (!this.weapon) this._UpdateUnarmedHands(gait, sprint, grounded ? 1 : 0);
      else this.riggedArms.SetPoseState({ ads: Clamp01(ads), adsGrip: Clamp01(this.adsGrip), sprint: Clamp01(sprintValue),
        reload: this.action?.kind === "reload", reloadBlend: this.reloadBlend, melee: !!input.meleeCombat,
        fire: 1-Ease.InOut(Ease.Seg(this.flashTime,0.055,0.18)) });
      // SetPoseState rebuilds contact targets from the authored holding pose.
      // Apply the open-mechanism offset after that reset, before the IK solve.
      if(this.weaponId==='HanYang'&&this.rig?.assetVersion){
        const open=Clamp01((this.rig.parts.bolt?.position.z||0)/this.rig.boltTravel);
        this.gripContactRight.position.addScaledVector(new THREE.Vector3(...HANYANG_173R.openGripOffset),open);
        if(this.boltOpen&&!this.action)this.handRight.group.position.copy(this.gripContactRight.position);
      }
      if (this.meleeVideoFrame) this._ApplyMeleeVideo();
      if (this.pendingLodge) this._LockLodgeToWorld(this.pendingLodge);
      this._StabilizeMeleeArms();
      const throwTrack = this._ThrowTrack();
      if(throwTrack) this._ApplyGrenadeThrow(throwTrack);
      else if (this.timedGrenadePose) this._ApplyTimedGrenadePose(this.timedGrenadePose);
      if (!this.skeletalAnimation?.Update(step,input)) this.riggedArms.Update(step);
      if(throwTrack) this._ReleaseThrow(this.action.t,this.action.power,false);
    } else if (this.pendingLodge) {
      this._LockLodgeToWorld(this.pendingLodge);
    }
    if (!this.weapon && !this.riggedArms) this._UpdateUnarmedHands(gait, sprint, grounded ? 1 : 0);
    this.body?.Update(step, input.carryBodyVisible ? { ...input, playerYaw: input.carryBodyYaw ?? input.playerYaw,
      crouch: Math.max(input.crouch || 0, input.carryBodyCrouch || 0) } : input,
      parent, (this.root.visible || !!input.carryBodyVisible) && !(input.meleeCameraDrop > 0.05));
    this._UpdateSleeves();
    this._PlaceFlash();
    this.bladeBlood?.Update(step);
  }

  /**
   * 接管机枪。mount 为 null 时回到普通视图模型；否则是装配层持有、每帧改写的
   * `{ position: Vector3, quaternion: Quaternion }`：枪局部原点在相机空间的位姿。
   * 离开时把 FOV 补偿的缓存作废，下一帧按当前 FOV 重算。
   */
  SetMount(mount) {
    if (this.mount && !mount) this._lastWorldFov = 0;
    this.mount = mount || null;
  }

  /**
   * 架设姿势下「枪局部原点在相机空间里的位置」：腰射与开镜各一个（开镜照门落在屏幕
   * 正中，由 _MakeAdsPose 解出来）。装配层拿它反推眼位，所以两个都不带旋转。
   */
  MountedEyeOffsets(hip = new THREE.Vector3(), ads = new THREE.Vector3()) {
    const h = this.hipPose || { px: 0, py: 0, pz: 0 }, a = this.adsPose || h;
    hip.set(h.px, h.py, h.pz);
    ads.set(a.px, a.py, a.pz);
    return { hip, ads };
  }

  BeginDeath() { BeginDeathHands(this); }
  UpdateDeath(player) { UpdateDeathHands(this,player); }
  ResetDeath() { ResetDeathHands(this); }

  ReachWorld(target,weight=1) {
    if(this.weapon||!target)return;
    this._SyncRootMatrices();
    const hand=this.handRight.group;
    hand.position.lerp(hand.parent.worldToLocal(target.clone()),Clamp01(weight));
    this.gripContactRight.position.copy(hand.position);
    this.gripContactRight.quaternion.copy(hand.quaternion);
    this._rootMatrixFresh=false;
    this.riggedArms?.Update(0);
    this._UpdateSleeves();
  }

  MealHands({right,left,closure,worldRotation}) {
    if(this.weapon)return;
    this._SyncRootMatrices();
    // During the contact window the shoulders remain aligned with the giver;
    // looking away must not drag the receiving hand out of their palm.
    this.armAnchor.quaternion.copy(this.armAnchor.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(worldRotation));
    this._rootMatrixFresh=false;
    this.armAnchor.updateWorldMatrix(true,true);
    for(const [side,target,hand,contact] of [['r',right,this.handRight.group,this.gripContactRight],['l',left,this.handLeft.group,this.gripContactLeft]]){
      hand.position.copy(hand.parent.worldToLocal(target.clone()));
      const sign=side==='r'?1:-1;
      const orientation=FrameQuaternion(new THREE.Vector3(-sign*.10,.60,-.80),new THREE.Vector3(sign,0,0)).premultiply(worldRotation);
      hand.quaternion.copy(hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(orientation));
      contact.position.copy(hand.position);contact.quaternion.copy(hand.quaternion);
      if(this.riggedArms){
        this.riggedArms.SetContactWeight(side,0);
        this.riggedArms.operationPose[side]={shape:'open',nextShape:side==='r'?'clip':'open',shapeMix:closure};
      }
    }
    this.riggedArms?.Update(0);
    this._UpdateSleeves();
  }

  _UpdateUnarmedHands(gait, sprint, grounded) {
    const amplitude = gait * grounded;
    if (this.riggedArms) {
      this.riggedArms.poseState.sprint = sprint;
      this.riggedArms.poseState.ads = 0;
      this.riggedArms.poseState.adsGrip = 0;
    }
    for (const [side, sign, hand, contact] of [["r", 1, this.handRight.group, this.gripContactRight], ["l", -1, this.handLeft.group, this.gripContactLeft]]) {
      const swing = Math.sin(this.bobPhase + (side === "l" ? Math.PI : 0)) * amplitude;
      hand.position.set(sign * (0.19 - 0.025 * swing), -0.27 + amplitude * 0.19 + swing * (0.025 + sprint * 0.04), -0.45 - swing * (0.030 + sprint * 0.045));
      hand.quaternion.copy(FrameQuaternion(new THREE.Vector3(-sign*0.10, 0.60, -0.80), new THREE.Vector3(sign, 0, 0)));
      contact.position.copy(hand.position); contact.quaternion.copy(hand.quaternion);
    }
  }

  /**
   * 把两条小臂从肘锚点对准当前手位。**每帧都要做**：手位被拉栓/装填/投弹/
   * 上刺刀那几条动画每帧改写（见 _ResetAnimatedParts 之后那一串 _Anim*），
   * Equip 时摆一次是不够的。
   *
   * 读手位前必须先 updateMatrixWorld：这一帧的 weaponMount / recoilPivot 姿态
   * 刚在上面几行写完，矩阵还是上一帧的。armAnchor 与手同在 root 这条链上，
   * 所以即便相机本身的世界矩阵还没更新，两者之间的**相对**变换也是对的。
   */
  _UpdateSleeves() {
    const on = !!this.rig || !this.weapon;
    this.sleeveRight.group.visible = on;
    this.sleeveLeft.group.visible = on;
    if (!on) return;
    this._SyncRootMatrices();
    this._AimSleeve(this.sleeveRight, this.handRight.group, ELBOW_ANCHOR.right);
    this._AimSleeve(this.sleeveLeft, this.handLeft.group, ELBOW_ANCHOR.left);
  }

  /**
   * 整棵第一人称树的世界矩阵一帧只强制刷一次。这棵树有一百来个节点，而车厢
   * 那一段里 Update 收尾、MealHands 开头、MealHands 收尾会连着刷三遍，中间
   * 没人动过局部变换。改写了树里局部变换的地方（Update 开头、ReachWorld /
   * MealHands 摆完手位）负责把 `_rootMatrixFresh` 置回 false。
   */
  _SyncRootMatrices() {
    if (this._rootMatrixFresh) return;
    this.root.updateMatrixWorld(true);
    this._rootMatrixFresh = true;
  }

  _AimSleeve(sleeve, handGroup, elbow) {
    const { a, b, q } = this._sleeveTmp;
    // 把手掌后方的真正腕点换算到 armAnchor 空间。这里不能再用
    // handGroup.getWorldPosition：那是枪的握持轴心，正是上一版「反关节」的病根。
    handGroup.localToWorld(a.copy(HAND_WRIST_LOCAL));
    this.armAnchor.worldToLocal(a);
    const dir = b.copy(a).sub(elbow);
    const reach = dir.length();
    if (reach < 1e-4) return;
    dir.divideScalar(reach);
    sleeve.group.position.copy(elbow);
    // 手搓四元数而不是 lookAt：lookAt 读父级的世界矩阵，这一帧它未必是新的
    sleeve.group.quaternion.copy(q.setFromUnitVectors(SLEEVE_FORWARD, dir));
    // 腕停在握持点之前 WRIST_INSET 处；手位再近也不许把袖子压成负长度
    sleeve.shaft.scale.z = Math.max(0.04, reach - WRIST_INSET);
    sleeve.cap.position.z = sleeve.shaft.scale.z;
  }

  /** 姿态 + 增量×权重。上刺刀的"端刺刀"姿态就是这么叠上去的。 */
  _AddPose(a, delta, w) {
    return {
      px: a.px + delta.px * w, py: a.py + delta.py * w, pz: a.pz + delta.pz * w,
      rx: a.rx + delta.rx * w, ry: a.ry + delta.ry * w, rz: a.rz + delta.rz * w,
    };
  }

  _MixPose(a, b, t) {
    return {
      px: Mix(a.px, b.px, t), py: Mix(a.py, b.py, t), pz: Mix(a.pz, b.pz, t),
      rx: Mix(a.rx, b.rx, t), ry: Mix(a.ry, b.ry, t), rz: Mix(a.rz, b.rz, t),
    };
  }

  // -------------------------------------------------------------------------
  // 动作
  // -------------------------------------------------------------------------

  _StepAction(dt, lowAmmo) {
    // 开火后自动上膛的排队（栓动枪）
    if (this.pendingBoltAt > 0) {
      if (!this.weapon || !this.rig) this.pendingBoltAt = -1;   // 排队期间换了枪
      this.pendingBoltAt -= dt;
      if (this.pendingBoltAt <= 0 && !this.IsBusy() && this.weapon) {
        this.pendingBoltAt = -1;
        this.pendingHoldOpen = lowAmmo;
        this._StartBolt(true);
      }
    }

    // 每帧先归位，再让当前动作去改 —— 不归位的话上一个动作的残留会越积越歪
    this._ResetAnimatedParts();

    if (!this.action || !this.rig) return;
    const a = this.action;
    // 第一人称检查器的时间轴把动作钉在 hold（0..1）上：不推进、不收招，
    // 每帧照样从 _ResetAnimatedParts 起把整套姿势按这个进度重算一遍。
    if (a.hold != null) a.t = Clamp01(a.hold);
    else a.t += dt / a.duration;
    a.reloadTimeline?.Advance(a.t, event => this.onReloadEvent?.(event, a));
    if (a.kind === "meleeWind") {
      a.t = Math.min(a.t, 1);      // 蓄力顶满就停住，出招由松手驱动，不自动结束
    } else if (a.t >= 1 && a.hold == null) {
      this._EndAction(a);
      return;
    }
    switch (a.kind) {
      case "bolt": if (a.cycle) this._AnimBoltCycle(a, this.pendingHoldOpen); else this._AnimBolt(a.t, this.pendingHoldOpen); break;
      case "reload": this._AnimReload(a.t, a.reloadKind); break;
      case "melee": this._AnimMelee(a.t, a.melee, a.power); break;
      case "meleeWind": this._AnimMeleeWind(a.t, a.fixed); break;
      case "fixBayonet": this._AnimFixBayonet(a.t, a); break;
      case "throw": this._AnimThrow(a.t, a.power, a.offhand); break;
      case "charge": this._AnimCharge(a.t); break;
      default: break;
    }
  }

  _EndAction(a) {
    a.reloadTimeline?.Advance(1, event => this.onReloadEvent?.(event, a));
    if (a.kind === "bolt") {
      // 打空时枪机留在后方：这一下必须让玩家看见（配合 HUD 的"空仓"提示）
      this.boltOpen = !!this.pendingHoldOpen;
      if (this.boltOpen && this.rig.parts.bolt) {
        this.rig.parts.bolt.position.z = this.rig.boltTravel;
        this.rig.parts.bolt.rotation.z = this._BoltLiftAngle();
        if (this.rig.parts.dustCover) this.rig.parts.dustCover.position.z = this.rig.boltTravel;
        if (this.rig.parts.cockingPiece) this.rig.parts.cockingPiece.position.z = this.rig.boltTravel;
      }
    }
    if (a.kind === "reload") {
      this.boltOpen = false;
      this.pendingHoldOpen = false;
      this.clipProp.visible = false;
      this.packetProp.visible = false;
      this.usedPacketProp.visible = false;
      this.spentCasePending = false;
      this.magazineProp.visible = false;
      this.feedRounds = this.weapon?.magazine || 0;
    }
    // 收招只把**没装配**的刺刀收回去；上了刺刀的枪收招后刀还在枪上
    if (a.kind === "melee" && this.rig.parts.bayonet && !this.bayonetFixed) {
      this.rig.parts.bayonet.visible = false;
    }
    // 动画被打断（换枪等）也得落在目标状态上，不能停在半装半卸
    if (a.kind === "fixBayonet" && this.rig.parts.bayonet) {
      this.rig.parts.bayonet.visible = !!a.fix && !!(this.weapon && this.weapon.bayonet);
    }
    if (a.kind === "throw") this.offhandGrenade.visible = false;
    this.action = null;
    if (a.kind === "throw" && a.restoreWeapon) {
      const saved = a.restoreWeapon;
      this.Equip(saved.id, saved.variant, { armPose:saved.armPose });
      this.boltOpen = saved.boltOpen;
      this.pendingBoltAt = saved.pendingBoltAt;
      this.pendingHoldOpen = saved.pendingHoldOpen;
    }
    if (this.onActionEnd) this.onActionEnd(a.kind, a);
  }

  /** 把所有会被动画改动的东西恢复到静止姿态。 */
  _ResetAnimatedParts() {
    this.meleeVideoFrame = null;
    this.pendingLodge = null;
    this.boltCycleState = null;
    if (this.riggedArms) this.riggedArms.videoBody = null;
    if (this.riggedArms) this.riggedArms.reloadBodyOffset = null;
    this.actionPivot.position.set(0, 0, 0);
    this.actionPivot.rotation.set(0, 0, 0);
    this.actionPivot.scale.x = 1;
    this.reloadPivot.position.set(0, 0, 0);
    this.reloadPivot.rotation.set(0, 0, 0);
    this.reloadBlend = 0;
    this.swingPivot.rotation.set(0, 0, 0);
    this.carryOverride = null;   // 装/卸刺刀动画每帧自己写，见 _AnimFixBayonet
    if (!this.rig) return;
    this.handRight.group.position.copy(this.handBase.right);
    this.handRight.group.rotation.copy(this.handBaseRot.right);
    this.handLeft.group.position.copy(this.handBase.left);
    this.handLeft.group.rotation.copy(this.handBaseRot.left);
    if (this.riggedArms) {
      this.riggedArms.SetContactWeight("r", 1);
      this.riggedArms.SetContactWeight("l", 1);
      this.riggedArms.operationPose.r = null;
      this.riggedArms.operationPose.l = null;
    }
    const bolt = this.rig.parts.bolt;
    if (bolt && !this.boltOpen) { bolt.position.z = 0; bolt.rotation.z = 0; }
    const cover = this.rig.parts.dustCover;
    if (cover && !this.boltOpen) cover.position.z = 0;
    if (this.rig.parts.cockingPiece && !this.boltOpen) this.rig.parts.cockingPiece.position.z = 0;
    const mag = this.rig.parts.magazine;
    if (mag) { mag.position.set(0, 0, 0); mag.visible = true; }
    if (this.rig.parts.hopperFollower) this.rig.parts.hopperFollower.rotation.x=0;
    if (this.rig.parts.operatingHandle) this.rig.parts.operatingHandle.position.z=0;
    if (this.weapon?.reloadKind === "hopper") {
      if (this.visualAmmo < this.hopperLastAmmo && Math.ceil(this.visualAmmo/5)<Math.ceil(this.hopperLastAmmo/5)) this._SpawnHopperChargerDrop();
      this.hopperLastAmmo=this.visualAmmo;
      this._SetHopperStack(this.visualAmmo);
    }
    // 刀件：装/卸刺刀那一段会把它挪走，其余任何一帧都必须是静止值
    const bayonet = this.rig.parts.bayonet;
    if (bayonet && this.bayonetHome) {
      bayonet.position.copy(this.bayonetHome.position);
      bayonet.rotation.copy(this.bayonetHome.rotation);
    }
    if (!this.action || this.action.kind !== "reload") this.clipProp.visible = false;
    this.packetProp.visible = false;
    this.usedPacketProp.visible = false;
    if (!this.action || this.action.kind !== "reload") this.magazineProp.visible = false;
    this.feedStripProp.visible = this.weapon?.reloadKind === "stripFeed" && this.feedRounds > 0;
    if (this.feedStripProp.visible) {
      this.feedStripProp.position.copy(this.rig.clipSeat);
      this.feedStripProp.position.x += (30 - this.feedRounds) * STRIP_FEED_RELOAD.roundPitchM;
      this.feedStripProp.rotation.set(0, 0, 0);
    }
  }

  /**
   * 拉栓：抬柄 → 后拉（抛壳）→ 推回 → 压柄。
   * 右手真的离开握把去抓机柄 —— 手不动只有枪机在动是最出戏的偷懒做法。
   */
  _AnimBolt(t, holdOpen) {
    const rig = this.rig;
    const bolt = rig.parts.bolt;
    if (!bolt) return;
    const travel = rig.boltTravel;

    const timing = this.actionSpec?.bolt?.timing || [0.22, 0.52, 0.82];
    const [liftEnd, backEnd, forwardEnd] = timing;
    const lockEnd=this.actionSpec?.bolt?.lockEnd ?? .93;
    const liftLead=FPS_BOLT_HAND.liftLeadByWeapon[this.weaponId]??FPS_BOLT_HAND.liftLead;
    const graspAt=Math.min(FPS_BOLT_HAND.graspAt,liftEnd-liftLead);
    const lift = Ease.InOut(Ease.Seg(t, graspAt, liftEnd));
    const back = Ease.InOut(Ease.Seg(t, liftEnd, backEnd));
    const fwd = holdOpen ? 0 : Ease.InOut(Ease.Seg(t, Math.min(0.95, backEnd + 0.03), forwardEnd));
    const drop = holdOpen ? 0 : Ease.InOut(Ease.Seg(t, forwardEnd, lockEnd));

    const slide = (back - fwd) * travel;
    bolt.rotation.z = this._BoltLiftAngle() * (lift - drop);
    bolt.position.z = slide;
    if (rig.parts.dustCover) rig.parts.dustCover.position.z = slide;   // 三八大盖随栓前后滑
    if (rig.parts.cockingPiece) rig.parts.cockingPiece.position.z = slide;

    // Extract through most of the rear stroke before the ejector clears the case.
    if (back >= 0.82 && this.action && !this.action.ejected) {
      this.action.ejected = true;
      const random = Mulberry32(HashString(`${this.seed}:eject:${this.shotIndex}`));
      if (this.action.ejectSpent) this._SpawnShell(random);
      else if (this.action.roundsRemaining > 0 && !this.action.startedOpen) this._SpawnCartridge(random);
      this.spentCasePending = false;
    }
    if (!holdOpen && fwd >= 0.95 && this.weapon.reloadKind === "enBloc"
      && this.action?.roundsRemaining === 1 && !this.action.packetDropped) {
      this.action.packetDropped = true;
      this._SpawnPacketDrop();
    }

    // 右手：握把 → 机柄 → 跟着栓走 → 回握把
    const placement = this._BoltHandPlacement(), grip = placement.position, rotation = placement.rotation;
    const releaseAt=holdOpen?Math.min(.78,backEnd+.08):lockEnd+FPS_BOLT_HAND.releaseGap;
    if(this.weaponId==="HanYang"){
      const clearance=FPS_PACKET_RELOAD.handClearance;
      const holdingClear={position:this.handBase.right.clone().add(new THREE.Vector3(...clearance.grip)),
        rotation:this.handBaseRot.right.toArray().slice(0,3),shape:"packetClear"};
      const holdingUnwrap={...holdingClear,position:this.handBase.right.clone().add(new THREE.Vector3(...clearance.unwrap))};
      const boltClear={...placement,position:grip.clone().add(new THREE.Vector3(...clearance.bolt)),shape:"packetBoltClear"};
      // Keep the original holding digits while moving away from the stock;
      // change the thumb's opposition only after the whole palm is outside.
      // The inverse ordering prevents the releasing thumb sweeping the knob.
      this._WorkingHandPath("right",t,[
        {at:graspAt*.12,...holdingUnwrap},
        {at:graspAt*clearance.boltEntryExitAt,...holdingClear},
        {at:graspAt*clearance.boltEntryTurnAt,...boltClear},
        {at:graspAt,...placement},
        {at:releaseAt,...placement},
        {at:Mix(releaseAt,1,.15),...placement,position:grip.clone().add(new THREE.Vector3(...clearance.boltExit)),shape:"packetBolt"},
        {at:Mix(releaseAt,1,clearance.boltReleaseExitAt),...boltClear},
        {at:Mix(releaseAt,1,clearance.boltReturnReadyAt),...holdingClear},
      ]);
    }else{
      const clearRotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation,"YXZ"))
        .slerp(new THREE.Quaternion().setFromEuler(this.handBaseRot.right),.55);
      const approachRotation=new THREE.Quaternion().setFromEuler(this.handBaseRot.right)
        .slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(...rotation,"YXZ")),FPS_BOLT_HAND.approachFraction);
      this._WorkingHandPath("right", t, [
        { at:graspAt*FPS_BOLT_HAND.approachFraction, position:this.handBase.right.clone().lerp(grip,FPS_BOLT_HAND.approachFraction)
          .add(new THREE.Vector3().fromArray(FPS_BOLT_HAND.clearOffset)), shape:"relax",
          rotation:new THREE.Euler().setFromQuaternion(approachRotation,"YXZ").toArray().slice(0,3), through:true },
        { at:graspAt, ...placement },
        { at:releaseAt, ...placement },
        { at:Mix(releaseAt,1,FPS_BOLT_HAND.clearFraction), position:grip.clone().add(new THREE.Vector3().fromArray(FPS_BOLT_HAND.clearOffset)),
          shape:"relax", rotation:new THREE.Euler().setFromQuaternion(clearRotation,"YXZ").toArray().slice(0,3), through:true },
      ]);
    }

    // 整枪：拉栓时枪身会被带得往右后仰一点（右手在使劲）
    const load = Ease.Pulse(t);
    this.actionPivot.position.set(load * 0.012, load * 0.010, load * 0.016);
    this.actionPivot.rotation.set(load * 0.055, load * -0.10, load * 0.075, "YXZ");
    const supportOffset=FPS_BOLT_HAND.supportOffsetByWeapon[this.weaponId];
    if(supportOffset)this._PoseReload("left",Math.sin(Math.PI*t)**2,...supportOffset,0,0,0,0);
  }

  /**
   * 逐帧对标的整套拉栓（FPS_BOLT_CYCLE）：开枪后枪口上扬左滚 → 右手离开枪颈、枪还高着 →
   * 枪离开脸颊落到低位、眼睛低头看机匣 → 张手去够机柄、抓住 → 抬柄 → 后拉抛壳 → 前推 → 压柄 →
   * 手落回枪颈 → 枪回到脸颊、头最后贴上去。时刻全按开枪后的秒数取，播放与录屏逐帧对齐。
   * 枪的位姿在 Update 里按 boltCycleState 合成（要叠在腰射/开镜姿态之上），这里只算各条曲线。
   */
  _AnimBoltCycle(a, holdOpen) {
    const cycle = a.cycle, rig = this.rig, bolt = rig.parts.bolt;
    // 曲线按参考视频的秒数取；pace 把它们映射到实际播放的秒数（分段压缩，节拍顺序不变）。
    const playedStart = CyclePlayedS(cycle, cycle.startS), played = playedStart + a.t * a.duration;
    const since = CycleReferenceS(cycle, played);
    const Phase = seconds => this.BoltCycleActionT(seconds, cycle);
    // 空仓挂机：抬到顶、拉到底以后两条曲线都停住，不推回。
    const Held = keys => holdOpen ? Math.min(since, keys.find(key => key[1] >= 1)[0]) : since;
    const turn = ReloadTrack(cycle.turn, Held(cycle.turn));
    const slide = ReloadTrack(cycle.slide, Held(cycle.slide));
    if (bolt) {
      bolt.rotation.z = this._BoltLiftAngle() * turn;
      bolt.position.z = slide * rig.boltTravel;
      if (rig.parts.dustCover) rig.parts.dustCover.position.z = bolt.position.z;
      if (rig.parts.cockingPiece) rig.parts.cockingPiece.position.z = bolt.position.z;
    }
    const closing = since > cycle.slide.find(key => key[1] >= 1)[0];
    if (slide >= 0.82 && !a.ejected) {
      a.ejected = true;
      const random = Mulberry32(HashString(`${this.seed}:eject:${this.shotIndex}`));
      if (a.ejectSpent) this._SpawnShell(random);
      else if (a.roundsRemaining > 0 && !a.startedOpen) this._SpawnCartridge(random);
      this.spentCasePending = false;
    }
    if (!holdOpen && closing && slide <= 0.05 && this.weapon.reloadKind === "enBloc"
      && a.roundsRemaining === 1 && !a.packetDropped) {
      a.packetDropped = true;
      this._SpawnPacketDrop();
    }

    // 实录枪机分段：每段在自己的节拍上起播，空仓挂机不放闭锁那两段。
    while (a.soundIndex < cycle.sounds.length && since >= cycle.sounds[a.soundIndex].at) {
      const cue = cycle.sounds[a.soundIndex++];
      if (!(holdOpen && cue.closing)) this.onBoltCue?.(this.weapon, cue);
    }

    // 右手：握着 → 松开枪颈 → 绕到机匣右侧张开 → 抓柄 → 跟着机柄走 → 松手上扬 → 落回枪颈。
    // 握机柄的手型可由表指定（cycle.boltShape，对标 COD 的攥拳）；伸手路线跟着它算，抓上去那一下不跳。
    const placement = cycle.boltShape ? this._BoltHandPlacement(cycle.boltShape) : this._BoltHandPlacement();
    const clearance = FPS_PACKET_RELOAD.handClearance;
    const gripRotation = this.handBaseRot.right.toArray().slice(0, 3);
    const Offset = (point, offset) => ({ ...point, position: point.position.clone().add(new THREE.Vector3(...offset)) });
    const grip = { position: this.handBase.right.clone(), rotation: gripRotation, shape: "packetClear" };
    const knob = this._BoltHandPoint().sub(new THREE.Vector3().fromArray(FPS_HAND_SHAPES.bolt.palmOffset));
    // 伸手的点（抓柄之前）按握机柄的手心算，抓上去那一下不跳；松手后的点仍按机柄球算。
    const reach = cycle.boltShape ? placement.position.clone() : knob;
    const grasp = cycle.hand.find(frame => frame.anchor === "bolt")?.at ?? 0;
    const gripQ = new THREE.Quaternion().setFromEuler(this.handBaseRot.right);
    const boltQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(...placement.rotation, "YXZ"));
    const anchors = {
      grip, gripUnwrap: Offset(grip, clearance.unwrap), gripClear: Offset(grip, clearance.grip),
      bolt: placement, boltClear: { ...Offset(placement, cycle.boltClear ?? clearance.bolt), shape: cycle.boltClearShape ?? "packetBoltClear" },
      // 推栓、压柄换成从上面握（cycle.boltTopShape，对标 COD：掌心压在球顶、手指往前下包住球）；没有就沿用拉栓的握法。
      boltTop: cycle.boltTopShape ? { ...this._BoltHandPlacement(cycle.boltTopShape), shape: cycle.boltTopShape } : placement,
      boltExit: { ...Offset(placement, clearance.boltExit), shape: "packetBolt" },
    };
    this._WorkingHandPath("right", a.t, (holdOpen ? cycle.holdOpenHand : cycle.hand).map(frame => {
      let point;
      if (frame.anchor === "knob") {
        const rotation = new THREE.Euler().setFromQuaternion(gripQ.clone().slerp(boltQ, frame.turnMix ?? 0.3), "YXZ");
        point = { position: (frame.at < grasp ? reach : knob).clone(), rotation: rotation.toArray().slice(0, 3), shape: frame.shape };
      } else point = { ...anchors[frame.anchor] };
      if (frame.rotationTo) {
        const target = new THREE.Quaternion().setFromEuler(new THREE.Euler(...anchors[frame.rotationTo].rotation, "YXZ"));
        const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...point.rotation, "YXZ")).slerp(target, frame.rotationMix ?? 1);
        point = { ...point, rotation: new THREE.Euler().setFromQuaternion(rotation, "YXZ").toArray().slice(0, 3) };
      }
      if (frame.offset) point = Offset(point, frame.offset);
      return { ...point, ...frame, position: point.position, rotation: point.rotation, at: Phase(frame.at) };
    }));

    // 枪托在左掌里受力：抬柄、后拉、撞到底、前推、推到底、压柄各给一下衰减的余势。
    const effort = cycle.effort, pose = [0, 0, 0, 0, 0, 0];
    for (const event of effort.events) {
      if (holdOpen && event.at > cycle.slide.find(key => key[1] >= 1)[0] + 0.05) continue;
      const age = played - CyclePlayedS(cycle, event.at);   // 余势按实际时间衰减
      if (age <= 0 || age >= effort.tailS) continue;
      const response = Math.exp(-effort.decayPerS * age) * Math.sin(2 * Math.PI * effort.frequencyHz * age) * effort.gain
        * (1 - Ease.InOut(Ease.Seg(age, effort.tailS * 0.6, effort.tailS)));
      for (let i = 0; i < 6; i++) pose[i] += event.pose[i] * response;
    }
    this._PoseReload("left", 1, ...pose, 0);

    // 低头看机匣：只把枪绕眼睛往上转（等于相机低头，但世界不动、准星不动），在 Update 里合成。
    // 肩锚不跟着转——第一人称双臂的肩是贴镜头摆的，一起转会把左小臂横进画面中间。
    // 整把枪的几条大动作（落低、低头、跟手大摆）按实际秒数做一次居中平滑（cycle.smoothS，Hann 窗）：
    // 关键帧之间「定住 → 三帧猛挪 → 再定住」会一顿一顿，平滑后起停有过渡、不滞后，值也不出关键帧的范围。
    // 开枪上扬（rise）不平滑，那一下要脆。
    const refs = this._BoltSmoothRefs(cycle, played, since);
    const Smooth = (keys, column = 1) => refs.reduce((sum, [ref, weight]) => sum + weight * ReloadTrack(keys, ref, column), 0);
    const head = Smooth(cycle.head);
    const rise = Array.from({ length: 6 }, (_, i) => a.afterShot ? ReloadTrack(cycle.rise, since, i + 1) : 0);
    // 枪跟着手的大摆（COD 三八式逐帧量的准星走位）：绕眼睛转，整把枪在画面里一起挪。
    const sway = cycle.sway ? Array.from({ length: 6 }, (_, i) => Smooth(cycle.sway, i + 1)) : null;
    this.boltCycleState = { lower: Smooth(cycle.lower), head, rise, sway, since };
  }

  /** 平滑窗的采样点：[参考秒, 权重]，在实际秒数上居中取 2n+1 个点（Hann 权重）。 */
  _BoltSmoothRefs(cycle, played, since) {
    const halfS = cycle.smoothS || 0, taps = 6;
    if (!(halfS > 0)) return [[since, 1]];
    const out = this._boltSmoothRefs || (this._boltSmoothRefs = Array.from({ length: 2 * taps + 1 }, () => [0, 0]));
    let total = 0;
    for (let j = -taps; j <= taps; j += 1) {
      const weight = Math.cos(Math.PI * j / (2 * (taps + 1))) ** 2, row = out[j + taps];
      row[0] = CycleReferenceS(cycle, played + halfS * j / taps); row[1] = weight; total += weight;
    }
    for (const row of out) row[1] /= total;
    return out;
  }

  /** 满开镜时眼睛（相机原点）在枪局部的位置：开镜眼距一改，开枪上扬的支点跟着走。 */
  _AdsEyeInRig() {
    const pose = this.adsPose;
    if (this._adsEyeFor !== pose) {
      this._adsEyeFor = pose;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pose.rx, pose.ry, pose.rz, "YXZ")).invert();
      this._adsEye = new THREE.Vector3(-pose.px, -pose.py, -pose.pz).applyQuaternion(q).toArray();
    }
    return this._adsEye;
  }

  /** 绕枪局部 pivot（瞄准眼位）转一个小角度再平移：开枪后枪口上扬、左滚那一下；pivot 为空时绕眼睛转。 */
  _RisePose(pose, rise, pivot, scale) {
    if (!(scale > 0)) return pose;
    if (!pivot) {
      // 绕眼睛（父空间原点）转：位置与朝向都左乘这一转。
      const h = this._riseH || (this._riseH = new THREE.Quaternion());
      const e = this._riseE || (this._riseE = new THREE.Euler());
      const q = this._riseQ || (this._riseQ = new THREE.Quaternion());
      h.setFromEuler(e.set(rise[3] * scale, rise[4] * scale, rise[5] * scale, "YXZ"));
      const p = (this._riseV || (this._riseV = new THREE.Vector3())).set(pose.px, pose.py, pose.pz).applyQuaternion(h);
      q.setFromEuler(e.set(pose.rx, pose.ry, pose.rz, "YXZ")).premultiply(h);
      e.setFromQuaternion(q, "YXZ");
      return { px: p.x, py: p.y, pz: p.z, rx: e.x, ry: e.y, rz: e.z };
    }
    const q = this._riseQ || (this._riseQ = new THREE.Quaternion());
    const d = this._riseD || (this._riseD = new THREE.Quaternion());
    const e = this._riseE || (this._riseE = new THREE.Euler());
    const v = this._riseV || (this._riseV = new THREE.Vector3());
    q.setFromEuler(e.set(pose.rx, pose.ry, pose.rz, "YXZ"));
    d.setFromEuler(e.set(rise[3] * scale, rise[4] * scale, rise[5] * scale, "YXZ"));
    // p' = p + q·(pivot − d·pivot) + t
    v.fromArray(pivot).applyQuaternion(d).negate().add(this._riseP || (this._riseP = new THREE.Vector3()).fromArray(pivot)).applyQuaternion(q);
    q.multiply(d); e.setFromQuaternion(q, "YXZ");
    return { px: pose.px + v.x + rise[0] * scale, py: pose.py + v.y + rise[1] * scale, pz: pose.pz + v.z + rise[2] * scale,
      rx: e.x, ry: e.y, rz: e.z };
  }

  /** 手先到机柄上，机柄往后拉满再送回（手跟着机柄节点走），最后回握把。 */
  _AnimCharge(t) {
    this.rig.parts.bolt.position.z = Ease.Pulse(Ease.Seg(t, 0.30, 0.78)) * this.rig.boltTravel;
    const handle = this._BoltHandPoint();
    this._WorkingHandPath("right", t, [
      { at: 0.26, position: handle, shape: "bolt" },
      { at: 0.80, position: handle, shape: "bolt" },
    ]);
  }

  _BoltLiftAngle() {
    return FPS_BOLT_HAND.liftAngleRadByWeapon[this.weaponId] ?? FPS_BOLT_HAND.liftAngleRad;
  }

  _BoltHandPoint() {
    const point = this.rig.boltHandle.clone();
    if (this.rig.boltHandleNode) {
      this.rig.group.updateWorldMatrix(true,true);
      this.rig.boltHandleNode.getWorldPosition(point);
      this.rig.group.worldToLocal(point);
    } else point.z += this.rig.parts.bolt?.position.z || 0;
    return point.add(new THREE.Vector3().fromArray(FPS_HAND_SHAPES.bolt.palmOffset));
  }

  _BoltHandPlacement(shape = this.weaponId==="HanYang"?"packetBolt":"bolt") {
    const offset = new THREE.Vector3().fromArray(FPS_HAND_SHAPES.bolt.palmOffset);
    const knob = this._BoltHandPoint().sub(offset);
    // turnFollow < 1：攥住机柄球的拳头只跟机柄转一部分（球朝哪都一样），机柄放平时拳头不钻到机柄下面。
    const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1),
      ((this.rig.parts.bolt?.rotation.z || 0) - FPS_RIFLE_RELOAD.boltContactReferenceRad) * (FPS_HAND_SHAPES[shape]?.turnFollow ?? 1));
    const spec = FPS_HAND_SHAPES[shape];
    const downWeight = 1 - Clamp01((this.rig.parts.bolt?.rotation.z || 0) / this._BoltLiftAngle());
    const rotation = spec.liftedRotation?.map((value, axis) => Mix(value, spec.rotation[axis], downWeight));
    const placement = this._HandPlacement(shape, knob, turn, rotation);
    // downOffset：机柄放平时手整体再挪开这么多（随抬柄线性收回），勾杆的手在机柄平放时不压进机匣。
    const down = FPS_HAND_SHAPES[shape]?.downOffset;
    if (down) placement.position.addScaledVector(new THREE.Vector3().fromArray(down), downWeight);
    return placement;
  }

  _HandPlacement(shape, anchor, quaternion = null, rotationOverride = null) {
    const spec = FPS_HAND_SHAPES[shape];
    const position = new THREE.Vector3().fromArray(spec.palmOffset);
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rotationOverride ?? spec.rotation),"YXZ"));
    if (quaternion) { position.applyQuaternion(quaternion); rotation.premultiply(quaternion); }
    position.add(anchor);
    return {position,shape,rotation:new THREE.Euler().setFromQuaternion(rotation,"YXZ").toArray().slice(0,3)};
  }

  // Positions, palm frames and digit shapes share the same action clock. The
  // path is already blended here, so the skeletal bridge must not blend it a
  // second time or replace the palm orientation with the forearm direction.
  _WorkingHandPath(side, t, points) {
    const key = side === "right" ? "r" : "l";
    const base = { at:0, position:this.handBase[side], rotation:this.handBaseRot[side].toArray().slice(0,3), weight:0 };
    const finish={...base,at:1};
    if(side==='right'&&this.weaponId==='HanYang'&&this.rig?.assetVersion){
      if(this.action?.startedOpen)base.position=base.position.clone().add(new THREE.Vector3(...HANYANG_173R.openGripOffset));
      if(this.action?.kind==='bolt'&&this.pendingHoldOpen)finish.position=finish.position.clone().add(new THREE.Vector3(...HANYANG_173R.openGripOffset));
    }
    const frames = [base,...points,finish];
    const index = Math.max(1,frames.findIndex(p=>p.at>=t));
    const start = frames[index-1], end = frames[index];
    const u = Ease.Seg(t,start.at,end.at);
    const mix = end.flow ? u*u*(3-2*u) : Ease.InOut(u);
    const position = value => Array.isArray(value) ? new THREE.Vector3().fromArray(value) : value;
    const hand = side === "right" ? this.handRight.group : this.handLeft.group;
    hand.position.lerpVectors(position(start.position),position(end.position),mix);
    if (end.arc) hand.position.addScaledVector(position(end.arc), 4 * mix * (1 - mix));
    const rotation = frame => new THREE.Quaternion().setFromEuler(new THREE.Euler(...(frame.rotation || FPS_HAND_SHAPES[frame.shape]?.rotation || base.rotation),"YXZ"));
    hand.quaternion.copy(rotation(start)).slerp(rotation(end),mix);
    if (start.through || end.through) {
      const span = end.at - start.at;
      const Tangent = i => frames[i].through && i > 0 && i < frames.length - 1
        ? position(frames[i+1].position).clone().sub(position(frames[i-1].position))
          .multiplyScalar(span / (frames[i+1].at - frames[i-1].at)) : new THREE.Vector3();
      const u2 = u*u, u3 = u2*u;
      hand.position.copy(position(start.position)).multiplyScalar(2*u3-3*u2+1)
        .addScaledVector(Tangent(index-1),u3-2*u2+u)
        .addScaledVector(position(end.position),-2*u3+3*u2)
        .addScaledVector(Tangent(index),u3-u2);
      if (end.arc) hand.position.addScaledVector(position(end.arc),4*mix*(1-mix));
      const Log = q => {
        if(q.w<0)q.set(-q.x,-q.y,-q.z,-q.w);
        const vector=new THREE.Vector3(q.x,q.y,q.z), length=vector.length();
        return length>1e-8?vector.multiplyScalar(2*Math.atan2(length,q.w)/length):vector;
      };
      const Control = (i, sign) => {
        const q=rotation(frames[i]);
        if(!frames[i].through||i===0||i===frames.length-1)return q;
        const before=frames[i].at-frames[i-1].at,after=frames[i+1].at-frames[i].at;
        const inverse=q.clone().invert();
        const a=Log(inverse.clone().multiply(rotation(frames[i-1]))).multiplyScalar(-after/before);
        const b=Log(inverse.multiply(rotation(frames[i+1]))).multiplyScalar(before/after);
        const omega=a.add(b).multiplyScalar(sign*span/(3*(before+after))), angle=omega.length();
        return angle>1e-8?q.multiply(new THREE.Quaternion().setFromAxisAngle(omega.divideScalar(angle),angle)):q;
      };
      const a=rotation(start),b=Control(index-1,1),c=Control(index,-1),d=rotation(end);
      const ab=a.clone().slerp(b,u),bc=b.clone().slerp(c,u),cd=c.clone().slerp(d,u);
      hand.quaternion.copy(ab.slerp(bc,u)).slerp(bc.clone().slerp(cd,u),u);
    }
    if (this.riggedArms) {
      this.riggedArms.SetContactWeight(key,1-Mix(start.weight ?? 1,end.weight ?? 1,mix));
      const digitMix=end.fingerLagS?.map(delay=>{
        const at=start.at+Math.min(delay/(this.action?.duration||1),(end.at-start.at)*.7);
        const phase=Ease.Seg(t,at,end.at);return phase*phase*(3-2*phase);
      });
      const cycle=this.action?.kind==='bolt'?this.action.cycle:null;
      const CyclePhase=seconds=>this.BoltCycleActionT(seconds,cycle);
      const handoff=side==='right'&&this.weaponId==='HanYang'
        ?this.action?.kind==='reload'?FPS_PACKET_RELOAD.thumbHandoff
          :cycle?{releaseStart:CyclePhase(cycle.thumb.releaseStart),releaseEnd:CyclePhase(cycle.thumb.releaseEnd),
            recoverStart:CyclePhase(cycle.thumb.recoverStart),recoverEnd:CyclePhase(cycle.thumb.recoverEnd)}
          :this.action?.kind==='bolt'?FPS_BOLT_HAND.thumbHandoffByWeapon.HanYang:null
        :null;
      const ThumbPhase=(start,end)=>{const u=Ease.Seg(t,start,end);return u*u*(3-2*u);};
      const thumbHoldingWeight=handoff
        ?1-ThumbPhase(handoff.releaseStart??0,handoff.releaseEnd)+ThumbPhase(handoff.recoverStart,handoff.recoverEnd??1)
        :undefined;
      const fingerHandoff=side==='right'&&this.weaponId==='HanYang'&&this.rig?.assetVersion&&this.action?.kind==='reload'?FPS_PACKET_RELOAD.fingerHandoff:null;
      const fingerHoldingWeight=fingerHandoff?1-ThumbPhase(fingerHandoff.releaseStart,fingerHandoff.releaseEnd):undefined;
      this.riggedArms.operationPose[key] = {shape:start.shape || end.shape,nextShape:end.shape || start.shape,shapeMix:mix,digitMix,thumbHoldingWeight,fingerHoldingWeight};
    }
  }

  _AnimReload(t, kind) {
    // The Blender clip poses everything later this frame (FpsSkeletalAnimation.UpdateReload).
    if (this.action?.skeletal) { this.clipProp.visible = false; return; }
    const family = this.actionSpec?.reload?.family || kind;
    if (family === "stripFeed") return this._AnimReloadStripFeed(t);
    if (family === "topMag") return this._AnimReloadTopMag(t);
    if (family === "hopper") return this._AnimReloadHopper(t);
    if (family === "boxMag") return this._AnimReloadBoxMag(t);
    if (family === "enBloc") return this._AnimReloadPacket(t);
    return this._AnimReloadStripper(t);
  }

  /** Rotate the weapon around its supporting palm, keeping shoulders stable. */
  _PoseReload(support, weight, x, y, z, rx, ry, rz, blend = weight) {
    this.reloadBlend = blend;
    const pivot = this.reloadPivot;
    const anchor = this.handBase[support];
    pivot.rotation.set(rx * weight, ry * weight, rz * weight, "YXZ");
    // R(v - anchor) + anchor + authored lift. This is a real pivot change,
    // not a screen-space clamp; long and short guns retain their own geometry.
    this.reloadAnchor.copy(anchor).applyQuaternion(pivot.quaternion);
    pivot.position.copy(anchor).sub(this.reloadAnchor);
    pivot.position.x += x * weight;
    pivot.position.y += y * weight;
    pivot.position.z += z * weight;
  }

  /**
   * 桥夹装填（中正式 / 三八式）：
   * 开栓 → 右手从腰间取桥夹 → 插进桥夹导槽 → **拇指一推 5 发** → 抽出空夹丢掉 → 闭栓。
   * 一发一发往里塞是错的（史料明确写了是桥夹压入）。
   */
  _PoseReloadMotion(t, motion, supportAdjustment = null, effortEvents = motion.effort?.events) {
    // Rotate about the supporting grip. Type 11 rests its stock against the
    // body while the left forearm cradles the receiver and holds the follower.
    const raise = ReloadTrack(motion.blend, t);
    const effort=motion.effort,duration=this.action?.duration || this.weapon.reloadTimeS;
    const Response=(event,delay=0)=>{
      const age=(t-event.at)*duration-delay;
      if(age<=0||age>=effort.tailS)return 0;
      const tail=1-Ease.InOut(Ease.Seg(age,effort.tailS*effort.tailFadeAt,effort.tailS));
      return Math.exp(-effort.decayPerS*age)*Math.sin(2*Math.PI*effort.frequencyHz*age)*effort.impulseGain*tail
        *(1-Ease.InOut(Ease.Seg(t,effort.finishAt,1)));
    };
    const pose = Array.from({ length: 6 }, (_, i) => ReloadTrack(motion.support, t, i + 1)
      + (supportAdjustment ? ReloadTrack(supportAdjustment,t,i+1) : 0));
    if(effort)for(const event of effortEvents || []){
      const response=Response(event);for(let i=0;i<6;i++)pose[i]+=(event.pose?.[i]||0)*response;
    }
    this._PoseReload(motion.supportHand || "left", 1, ...pose, raise);
    if (this.riggedArms) {
      const body=motion.bodyOffset;
      this.riggedArms.reloadBodyOffset = {
        shoulders:{},elbowPoles:{},
        authoredElbows:body.authoredElbows,
      };
      for(const side of ["right","left"])for(const group of ["shoulders","elbowPoles"]){
        this.riggedArms.reloadBodyOffset[group][side]=body[group][side].map((value,axis)=>{
          const lead=group==="elbowPoles"&&motion.elbows?ReloadTrack(motion.elbows,t,axis+(side==="right"?1:4)):0;
          let response=0;
          if(effort)for(const event of effortEvents || [])response+=(event[side]?.[axis]||0)
            *Response(event,group==="elbowPoles"?effort.elbowDelayS:effort.shoulderDelayS)
            *(group==="shoulders"?effort.shoulderScale:1);
          return value+lead+response;
        });
      }
    }
  }

  _PoseRifleReload(t, motion) {
    const rig = this.rig;
    const bolt = rig.parts.bolt;
    this._PoseReloadMotion(t,motion);

    if (bolt) {
      // 抬柄后再后拉，推回后再闭锁；空仓留开的枪机不重复开栓。
      const turnT = this.boltOpen ? Math.max(t, motion.boltTurn[2][0]) : t;
      const slideT = this.boltOpen ? Math.max(t, motion.boltSlide[2][0]) : t;
      bolt.rotation.z = this._BoltLiftAngle() * ReloadTrack(motion.boltTurn, turnT);
      bolt.position.z = rig.boltTravel * ReloadTrack(motion.boltSlide, slideT);
      if (rig.parts.dustCover) rig.parts.dustCover.position.z = bolt.position.z;
      if (rig.parts.cockingPiece) rig.parts.cockingPiece.position.z = bolt.position.z;
    }
  }

  _ReloadHandFrames(t, motion, anchors) {
    const packetShapes=this.weaponId==="HanYang"
      ?{relax:"packetRelax",recover:"packetRecover",bolt:"packetBolt",latch:"packetLatch"}:null;
    this._WorkingHandPath("right", t, motion.hand.map(frame => {
      const point = { ...anchors[frame.anchor], ...frame };
      if(packetShapes?.[point.shape])point.shape=packetShapes[point.shape];
      if (frame.toward) {
        const target=anchors[frame.toward],mix=frame.anchorMix;
        point.position=point.position.clone().lerp(target.position,mix);
        const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(...point.rotation,"YXZ"))
          .slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(...target.rotation,"YXZ")),mix);
        point.rotation=new THREE.Euler().setFromQuaternion(rotation,"YXZ").toArray().slice(0,3);
      }
      if (frame.gripPositionMix) point.position=point.position.clone().lerp(this.handBase.right,frame.gripPositionMix);
      if (frame.offset) point.position = point.position.clone().add(new THREE.Vector3().fromArray(frame.offset));
      if (frame.gripRotationMix) {
        const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(...point.rotation, "YXZ"));
        rotation.slerp(new THREE.Quaternion().setFromEuler(this.handBaseRot.right), frame.gripRotationMix);
        point.rotation = new THREE.Euler().setFromQuaternion(rotation, "YXZ").toArray().slice(0, 3);
      }
      return point;
    }));
  }

  _ReloadInsertionDepth(prop, motion) {
    const guideHeight = ReloadTrack(motion.clip, motion.seatedAt ?? 0.50, 2);
    return guideHeight + prop.userData.roundTopM + motion.loadedRoundClearanceM;
  }

  _ReloadPressGrip(prop) {
    const top = new THREE.Vector3(0, prop.userData.roundTopM + prop.userData.rounds.position.y, 0.009)
      .applyQuaternion(prop.quaternion).add(prop.position);
    return this._HandPlacement(this.weaponId==="HanYang"?"packetPress":"press", top, prop.quaternion);
  }

  _SetReloadClipPose(prop, t, motion) {
    const seat = this.rig.clipSeat;
    prop.position.set(seat.x + ReloadTrack(motion.clip, t, 1),
      seat.y + ReloadTrack(motion.clip, t, 2), seat.z + ReloadTrack(motion.clip, t, 3));
    prop.rotation.set(ReloadTrack(motion.clip, t, 4), ReloadTrack(motion.clip, t, 5),
      ReloadTrack(motion.clip, t, 6), "YXZ");
  }

  _AnimReloadStripper(t) {
    const motion = FPS_RIFLE_RELOAD;
    this._PoseRifleReload(t, motion);
    this._EjectReloadChamber(t);

    // 桥夹从腰间绕开机匣、对准导槽，再压入；工作手跟随同一个实物变换。
    const press = ReloadTrack(motion.press, t);
    this._SetReloadClipPose(this.clipProp, t, motion);
    const depth = this._ReloadInsertionDepth(this.clipProp, motion);
    if (t < motion.clipVisible[1]) {
      this.clipProp.visible = t >= motion.clipVisible[0];
      // A partially filled charger starts at its bottom stop. Its shorter push
      // fills only the free magazine slots, including an ejected live chamber.
      const rounds = this.clipProp.userData.rounds;
      const profile=FPS_RELOAD_PROPS.profiles[this.clipProp.userData.profile];
      const unusedSlots=(5-(this.action?.loadRounds??5))*profile.spacing;
      rounds.position.y = -unusedSlots - press * (depth-unusedSlots);
      rounds.visible = press < 0.98;
    } else {
      this.clipProp.visible = false;
      if (this.action && !this.action.tossed) {
        this.action.tossed = true;
        this._SpawnClipToss();
      }
    }

    // 右手：握把 → 腰间 → 托着桥夹 → 拇指压 → 回握把
    this._ReloadHandFrames(t, motion, { clip: this._ReloadClipGrip(this.clipProp),
      press: this._ReloadPressGrip(this.clipProp), bolt: this._BoltHandPlacement() });
  }

  _AnimReloadPacket(t) {
    const base = FPS_PACKET_RELOAD;
    const tactical = this.action?.packetRounds > 0;
    const motion = tactical ? { ...base, ...base.tactical } : base;
    this._PoseRifleReload(t, motion);
    this._EjectReloadChamber(t);
    this.clipProp.visible = false;
    const packet = this.packetProp, used = this.usedPacketProp;
    const press = ReloadTrack(motion.press, t);
    const depth = this._ReloadInsertionDepth(packet, motion);
    this._SetReloadClipPose(packet, Math.min(t, motion.seatedAt), motion);
    packet.position.y -= press * depth;
    packet.visible = t >= motion.clip[0][0] && t < motion.retainedAt;
    packet.userData.rounds.position.y = 0;
    packet.userData.rounds.visible = true;
    used.visible = false;
    if (tactical) {
      const phase = ReloadTrack(motion.oldClip, t), seat = this.rig.clipSeat;
      const loaded = new THREE.Vector3(seat.x, seat.y + 0.010 - depth, seat.z);
      const caught = new THREE.Vector3(seat.x, seat.y + 0.016, seat.z);
      const pouch = new THREE.Vector3(seat.x + 0.140, seat.y - 0.220, seat.z + 0.140);
      // One stow curve: applying easing again to an already eased phase caused
      // a sudden rush through the middle and a long, rigid pause at the pouch.
      const stow=Ease.Seg(t,motion.oldClip[1][0],motion.oldClip[2][0]);
      const catchBlend = phase <= 1 ? Ease.InOut(phase) : stow*stow*(3-2*stow);
      used.position.lerpVectors(phase <= 1 ? loaded : caught, phase <= 1 ? caught : pouch, catchBlend);
      used.rotation.set(phase <= 1 ? 0 : 0.5 * catchBlend, 0, phase <= 1 ? 0 : 0.7 * catchBlend, "YXZ");
      used.visible = t >= motion.oldClipVisible[0] && t < motion.oldClipVisible[1];
    }
    const push = this._ReloadPressGrip(packet);
    const clear = { ...push, position: push.position.clone().add(new THREE.Vector3().fromArray(base.clearOffset)) };
    const latch = { position: this.handBase.right.clone().add(new THREE.Vector3().fromArray(base.latchOffset)),
      rotation: this.handBaseRot.right.toArray().slice(0, 3), shape: "latch" };
    const clip=this._ReloadClipGrip(packet),oldClip=this._ReloadClipGrip(used),bolt=this._BoltHandPlacement();
    const clearance=base.handClearance;
    const Outside=(placement,offset)=>({...placement,position:placement.position.clone().add(new THREE.Vector3(...offset))});
    const gripClear={position:this.handBase.right.clone().add(new THREE.Vector3(...clearance.grip)),
      rotation:this.handBaseRot.right.toArray().slice(0,3),shape:"packetClear"};
    const gripUnwrap={...gripClear,position:this.handBase.right.clone().add(new THREE.Vector3(...clearance.unwrap))};
    this._ReloadHandFrames(t, motion, {clip,oldClip,press:push,clear,latch,bolt,gripClear,gripUnwrap,
      boltExit:{...Outside(bolt,clearance.boltExit),shape:"packetBolt"},
      boltClear:{...Outside(bolt,clearance.bolt),shape:"packetBoltClear"},clipClear:Outside(clip,clearance.prop),
      oldClipClear:Outside(oldClip,clearance.prop),pressClear:Outside(push,clearance.press),
      latchClear:Outside(latch,clearance.latch)});
  }

  _EjectReloadChamber() {
    const a = this.action;
    if (!a || a.ejected || a.startedOpen || !this.rig.boltTravel
      || this.rig.parts.bolt.position.z < this.rig.boltTravel * 0.82) return;
    a.ejected = true;
    const random = Mulberry32(HashString(`${this.seed}:reloadEject:${this.shotIndex}`));
    if (a.ejectSpent) this._SpawnShell(random);
    else if (a.ejectLive) this._SpawnCartridge(random);
    this.spentCasePending = false;
  }

  /**
   * 捷克式：20 发弧形弹匣**从上方**拔出、再从上方插入。
   * 做成下插就把这支枪最强的剪影特征毁了。
   */
  _AnimReloadTopMag(t) {
    const rig = this.rig;
    const mag = rig.parts.magazine;
    const motion=FPS_TOP_MAG_RELOAD;
    this._PoseReloadMotion(t,motion);
    const retain=this.action.roundsRemaining>0,charges=this.weapon.reloadNeedsCharge!==false;
    const releaseAt=retain?motion.stowAt:motion.discardAt;

    if (mag) {
      const track=t<motion.drawAt?(retain?motion.retainedMagazine:motion.oldMagazine):motion.newMagazine;
      mag.position.set(...[1,2,3].map(column=>ReloadTrack(track,t,column)));
      if(!retain&&t>=motion.discardAt&&t<motion.drawAt&&this.action&&!this.action.tossed) {
        this.action.tossed=true;this._SpawnClipToss(true);
      }
      mag.visible=t<releaseAt||t>=motion.drawAt;
    }

    const charge = charges?ReloadTrack(motion.charge,t):0;
    if (rig.parts.bolt) rig.parts.bolt.position.z = charge * rig.boltTravel;
    const magazineShape=this.weaponId==="Zb26"?"zbMagazine":"magazine";
    const held = this._HandPlacement(magazineShape,mag?.position || new THREE.Vector3());
    const home = this._HandPlacement(magazineShape,new THREE.Vector3());
    const belt = this._HandPlacement(magazineShape,new THREE.Vector3().fromArray(motion.newMagazine[0].slice(1)));
    const gripRotation=this.handBaseRot.right.toArray().slice(0,3);
    const FreeFrame=frame=>{
      const anchor=frame.anchor==="grip"?this.handBase.right:home.position;
      const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(...home.rotation,"YXZ"))
        .slerp(new THREE.Quaternion().setFromEuler(this.handBaseRot.right),frame.gripRotationMix);
      return {...frame,position:anchor.clone().add(new THREE.Vector3().fromArray(frame.offset)),
        rotation:new THREE.Euler().setFromQuaternion(rotation,"YXZ").toArray().slice(0,3)};
    };
    const frames=[
      ...motion.handApproach.map(FreeFrame),
      {at:motion.handGraspAt,...held},
      {at:releaseAt,...held},
    ];
    if(!retain){
      const clear=motion.emptyHandClear;
      const released=this._HandPlacement(magazineShape,new THREE.Vector3(...[1,2,3]
        .map(column=>ReloadTrack(motion.oldMagazine,motion.discardAt,column))));
      frames.push({...clear,...released,position:released.position.clone()
        .add(new THREE.Vector3().fromArray(clear.offset)),shape:clear.shape});
    }
    frames.push({at:motion.drawAt,...belt},
      {at:motion.handNewGraspAt,...held},{at:motion.holdUntil,...held});
    if(charges)frames.push({at:.815,position:this._BoltHandPoint(),shape:"bolt"},
      {at:.945,position:this._BoltHandPoint(),shape:"bolt"});
    else {
      frames.push(...motion.handReturn.map(FreeFrame),
        {at:motion.handBackAt,position:this.handBase.right,rotation:gripRotation,weight:0,shape:this.weaponId==="Zb26"?"zbClear":"recover"});
    }
    this._WorkingHandPath("right",t,this.weaponId==="Zb26"?frames.map(frame=>({...frame,
      shape:frame.shape==="relax"?"packetRelax":frame.shape==="recover"?"packetRecover":frame.shape})):frames);
  }

  /** 盒式弹匣手枪：底部退匣 → 腰间取新匣 → 插匣 → 拉套筒。 */
  _AnimReloadBoxMag(t) {
    const tilt = Ease.InOut(Ease.Seg(t, 0.00, 0.16)) - Ease.InOut(Ease.Seg(t, 0.84, 1.00));
    this._PoseReload("right", tilt, -0.025, 0.025, 0.035, 0.08, 0.22, -0.28);
    const rack = Ease.Pulse(Ease.Seg(t, 0.78, 0.96));
    if (this.rig.parts.bolt) this.rig.parts.bolt.position.z = rack * this.rig.boltTravel;
    const out = Ease.InOut(Ease.Seg(t,0.12,0.27));
    const inDown = 1-Ease.InOut(Ease.Seg(t,0.49,0.71));
    const magazine = this.magazineProp;
    magazine.visible=t>0.11&&t<0.72&&!(t>0.32&&t<0.46);
    magazine.position.set(0,-0.077-(t<0.40?out:inDown)*0.10,0.008+(t<0.40?out:inDown)*0.02);
    const held=this._HandPlacement("pistolMagazine",magazine.position);
    const belt=new THREE.Vector3(-0.10,-0.19,0.045);
    const slide=this._HandPlacement("slide",this.rig.parts.bolt?.position || new THREE.Vector3());
    this._WorkingHandPath("left",t,[
      {at:0.10,...held,shape:"open"},
      {at:0.15,...held},
      {at:0.28,...held},
      {at:0.38,position:belt,shape:"open",rotation:held.rotation},
      {at:0.49,...held},
      {at:0.71,...held},
      {at:0.79,...slide},
      {at:0.90,...slide},
      {at:0.95,...slide,position:slide.position.clone().add(new THREE.Vector3(-0.035,0.025,0.015)),shape:"open"},
    ]);
  }

  _SetHopperStack(roundCount, offset = null) {
    const spec=FPS_HOPPER_RELOAD, spacing=FPS_RELOAD_PROPS.profiles.Type38.spacing;
    const count=Math.ceil(roundCount/5);
    for(let i=0;i<6;i++) {
      const prop=this.hopperClips[i],rounds=i<count?(i===0?(roundCount%5||5):5):0;
      prop.visible=rounds>0;
      if(prop.userData.loadedRounds!==rounds) {
        this._ConfigureReloadProp(prop,"Type38",rounds);prop.userData.loadedRounds=rounds;
      }
      const seat = this.rig.clipSeat;
      prop.position.set(seat.x+2*spacing,seat.y+i*spec.layerPitchM,seat.z);
      if(offset)prop.position.add(offset);
      prop.rotation.set(0,0,Math.PI/2);
    }
  }

  /** Lift the follower, lay complete chargers in the hopper, lower it under load. */
  _AnimReloadHopper(t) {
    const spec=FPS_HOPPER_RELOAD, prop=this.clipProp;
    const remaining=this.action.roundsRemaining,partial=remaining>0;
    const events=spec.effort.events.filter(event=>!(event.emptyOnly&&partial)&&!(event.partialOnly&&!partial));
    for(let i=0;i<6;i++)events.push({at:spec.cycles[i]+(spec.cycles[i+1]-spec.cycles[i])*spec.seatPhase,
      pose:spec.effort.seatPose.map(v=>v*spec.effort.cycleStrength[i]),
      right:spec.effort.seatRight,left:spec.effort.seatLeft});
    const follower=this.rig.parts.hopperFollower;
    const authoredFollower = follower?.name === "hopperFollower";
    const support = partial ? null : spec.charge.support;
    this._PoseReloadMotion(t,spec,support,events);
    if (authoredFollower) {
      // Bring the more forward hopper within both hands' reach while loading.
      const loading = Ease.InOut(Ease.Seg(t, .015, .125))
        * (1 - Ease.InOut(Ease.Seg(t, partial ? .85 : .79, partial ? .985 : .89)));
      this.reloadPivot.position.addScaledVector(new THREE.Vector3().fromArray(TYPE11_EXTERIOR_RELOAD.presentationOffset), loading);
    }
    const followerTrack=partial?spec.follower:spec.emptyFollower;
    const followerT = partial && t < .16 ? .07 + .09 * Ease.Seg(t,.07,.115) : t;
    const followerOpen = authoredFollower && t < .16
      ? ReloadTrack(TYPE11_EXTERIOR_RELOAD.opening, t)
      : ReloadTrack(followerTrack, followerT);
    const followerAngle = spec.followerAngleRad * followerOpen;
    if (follower) follower.rotation.x = followerAngle;
    if (authoredFollower && !partial) {
      const lift = Ease.InOut(Ease.Seg(t, .80, .855)) * (1 - Ease.InOut(Ease.Seg(t, .96, 1)));
      this.reloadPivot.position.addScaledVector(new THREE.Vector3().fromArray(TYPE11_EXTERIOR_RELOAD.chargeOffset), lift);
    }
    let charge=null;
    if(!partial&&this.rig.parts.operatingHandle&&this.rig.operatingHandleContact) {
      this.rig.parts.operatingHandle.position.z=this.rig.operatingHandleTravel*ReloadTrack(spec.charge.slide,t);
      this.rig.group.updateWorldMatrix(true,true);
      const point=this.rig.group.worldToLocal(this.rig.operatingHandleContact.getWorldPosition(new THREE.Vector3()));
      if (authoredFollower) point.add(new THREE.Vector3().fromArray(TYPE11_EXTERIOR_RELOAD.gripOffset));
      charge=this._HandPlacement("type11Charge",point);
      if(this.riggedArms) {
        const body=this.riggedArms.reloadBodyOffset,weight=ReloadTrack(spec.charge.body,t);
        this.riggedArms.reloadBodyOffset={...body,shoulders:{...body.shoulders,
          left:body.shoulders.left.map((value,axis)=>value+spec.charge.leftShoulderOffset[axis]*weight)}};
      }
    }
    const spacing=FPS_RELOAD_PROPS.profiles.Type38.spacing;
    const seat=this.rig.clipSeat.clone();
    seat.x+=2*spacing;
    const pouch=seat.clone().add(new THREE.Vector3().fromArray(spec.pouchOffset));
    const clear=seat.clone().add(new THREE.Vector3().fromArray(spec.clearOffset));
    const turn=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),Math.PI/2);
    const active=Clamp(spec.cycles.findLastIndex(at=>t>=at),0,5);
    const start=spec.cycles[active],cycle=spec.cycles[active+1]-start,phase=Clamp01((t-start)/cycle);
    const placed=t<spec.drawAt?0:Math.min(6,active+(phase>=spec.seatPhase?1:0));
    const oldTop=Math.max(0,Math.ceil(remaining/5)-1)*spec.layerPitchM;
    let oldGrip=null;
    if(t<spec.drawAt) {
      const lift=ReloadTrack(spec.oldStackLift,t);
      const offset=new THREE.Vector3(0,.095*Math.min(1,lift),0);
      if(lift>1)offset.lerp(new THREE.Vector3().fromArray(spec.pouchOffset).add(new THREE.Vector3(0,-oldTop,0)),lift-1);
      oldGrip=seat.clone().add(new THREE.Vector3(0,oldTop,0)).add(offset);
      this._SetHopperStack(t<spec.oldStackVisibleUntil?remaining:0,offset);
    }else this._SetHopperStack(placed*5);
    // The carried clip disappears only when its identical seated instance takes
    // over. Its five rounds never move relative to the steel charger.
    prop.visible=t>=spec.drawAt&&t<.80&&phase<spec.seatPhase;
    prop.rotation.set(0,0,Math.PI/2);prop.userData.rounds.visible=true;prop.userData.rounds.position.set(0,0,0);
    const target=seat.clone();target.y+=active*spec.layerPitchM;
    const above=target.clone().add(new THREE.Vector3(0,spec.approachHeightM,0));
    if(phase<spec.alignPhase)prop.position.lerpVectors(pouch,above,Ease.InOut(phase/spec.alignPhase));
    else prop.position.lerpVectors(above,target,Ease.InOut(Ease.Seg(phase,spec.alignPhase,spec.seatPhase)));
    const Grip=(anchor)=>this._HandPlacement("hopperClip",anchor,turn);
    const followerTurn=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0),followerAngle);
    const followerPivot=authoredFollower ? follower.position.clone() : new THREE.Vector3().fromArray(spec.followerPivot);
    const followerPoint=followerPivot.add(new THREE.Vector3().fromArray(
      authoredFollower ? TYPE11_EXTERIOR_RELOAD.followerRimOffset : spec.followerRimOffset).applyQuaternion(followerTurn));
    const held=this._HandPlacement("hopperFollower",followerPoint,followerTurn);
    const leftBaseRotation=this.handBaseRot.left.toArray().slice(0,3);
    const LeftRotation=weight=>new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion().setFromEuler(this.handBaseRot.left).slerp(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...held.rotation,"YXZ")),weight),"YXZ").toArray().slice(0,3);
    const approach=spec.followerApproach;
    const recovery = authoredFollower ? TYPE11_EXTERIOR_RELOAD.followerRecovery : spec.followerRecovery;
    const leftFrames=[
      {at:approach.at,position:this.handBase.left.clone().lerp(held.position,approach.positionMix).add(new THREE.Vector3().fromArray(approach.offset)),
        rotation:LeftRotation(approach.rotationMix),shape:"relax",through:true},
      {at:.07,...held},{at:followerTrack.at(-2)[0],...held},
    ];
    if(charge) {
      const rotation=(a,b,weight)=>new THREE.Euler().setFromQuaternion(
        new THREE.Quaternion().setFromEuler(new THREE.Euler(...a,"YXZ"))
          .slerp(new THREE.Quaternion().setFromEuler(new THREE.Euler(...b,"YXZ")),weight),"YXZ").toArray().slice(0,3);
      const c=spec.charge;
      leftFrames.push({at:c.approachAt,position:held.position.clone().lerp(charge.position,c.approachMix)
        .add(new THREE.Vector3().fromArray(c.approachOffset)),rotation:rotation(held.rotation,charge.rotation,c.approachMix),shape:charge.shape,through:true},
        {at:c.graspAt,...charge},{at:c.releaseAt,...charge},
        {at:c.clearAt,position:charge.position.clone().lerp(this.handBase.left,c.recoveryPositionMix)
          .add(new THREE.Vector3().fromArray(c.recoveryOffset)),rotation:rotation(charge.rotation,leftBaseRotation,c.recoveryRotationMix),shape:"recover",through:true},
        {at:c.returnAt,position:this.handBase.left,rotation:leftBaseRotation,weight:0,shape:"recover"});
    }else leftFrames.push({at:recovery.at,position:held.position.clone().lerp(this.handBase.left,recovery.positionMix).add(new THREE.Vector3().fromArray(recovery.offset)),
        rotation:LeftRotation(recovery.rotationMix),shape:"recover",through:true},
      {at:.985,position:this.handBase.left,rotation:leftBaseRotation,weight:0,shape:"recover"});
    this._WorkingHandPath("left",t,leftFrames);
    if (authoredFollower) {
      // Rotate the free wrist during approach and recovery, outside the contact phases.
      const stages = TYPE11_EXTERIOR_RELOAD;
      const pitch = ReloadTrack(stages.approachWrist, t)
        + ReloadTrack(partial ? stages.partialReturnWrist : stages.emptyReturnWrist, t);
      this.handLeft.group.rotateOnWorldAxis(new THREE.Vector3(1, 0, 0), pitch);
    }
    const frames=partial
      ? [{at:.115,...Grip(oldGrip||pouch),shape:"relax",through:true},
        {at:.13,...Grip(oldGrip||pouch)},{at:.19,...Grip(oldGrip||pouch)},{at:.195,...Grip(pouch)}]
      : [{at:.19,...Grip(pouch),shape:"relax",through:true}];
    for(let i=0;i<6;i++) {
      const at=spec.cycles[i],cycle=spec.cycles[i+1]-at,position=seat.clone();position.y+=i*spec.layerPitchM;
      const carried=position.clone().add(new THREE.Vector3(0,spec.approachHeightM,0));
      frames.push({at,...Grip(pouch)},{at:at+spec.alignPhase*cycle,...Grip(carried)},
        {at:at+spec.seatPhase*cycle,...Grip(position)},
        {at:at+spec.releasePhase*cycle,...Grip(position)},
        {at:at+spec.clearPhase*cycle,...Grip(position.clone().add(new THREE.Vector3().fromArray(spec.clearOffset))),shape:"relax",through:true,fingerLagS:spec.releaseFingerLagS});
    }
    const rightBaseRotation=this.handBaseRot.right.toArray().slice(0,3);
    const topClear=clear.clone().add(new THREE.Vector3(0,5*spec.layerPitchM,0));
    const rightRecovery=charge?spec.emptyRightRecovery:[.82,.875];
    const rightRecoveryRotation=new THREE.Euler().setFromQuaternion(
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...Grip(topClear).rotation,"YXZ"))
        .slerp(new THREE.Quaternion().setFromEuler(this.handBaseRot.right),spec.rightRecoveryRotationMix),"YXZ").toArray().slice(0,3);
    frames.push({at:rightRecovery[0],position:topClear.lerp(this.handBase.right,.5),rotation:rightRecoveryRotation,shape:"recover",through:true},
      {at:rightRecovery[1],position:this.handBase.right,rotation:rightBaseRotation,weight:0,shape:"recover"});
    this._WorkingHandPath("right",t,frames);
  }

  /** Type 92: take a rigid strip, align it with the left mouth, feed sideways. */
  _AnimReloadStripFeed(t) {
    const spec = STRIP_FEED_RELOAD, seat = this.rig.clipSeat, strip = this.feedStripProp;
    const settle = Ease.InOut(Ease.Seg(t, 0, 0.16)) - Ease.InOut(Ease.Seg(t, 0.90, 1));
    this._PoseReload("left", settle, -0.015, -0.015, 0.025, 0.025, 0.08, -0.08);
    this.clipProp.visible = false;
    const bring = Ease.InOut(Ease.Seg(t, spec.showAt, 0.54));
    const insert = Ease.InOut(Ease.Seg(t, 0.54, spec.seatedAt));
    strip.visible = t >= spec.showAt;
    strip.position.copy(seat);
    strip.position.x -= (1 - insert) * 0.16;
    strip.position.y += (1 - bring) * -0.10;
    strip.position.z += (1 - bring) * 0.10;
    strip.rotation.set((1 - bring) * 0.18, 0, (1 - bring) * -0.18);
    const palm = strip.position.clone().add(new THREE.Vector3(-0.045, 0.015, 0.018));
    const held = this._HandPlacement("clip", palm, strip.quaternion);
    this._WorkingHandPath("right", t, [
      { at: 0.15, position: seat.clone().add(new THREE.Vector3(-0.02, 0.02, 0.015)), shape: "open", rotation: held.rotation },
      { at: 0.28, position: seat.clone().add(new THREE.Vector3(-0.12, -0.12, 0.14)), shape: "open", rotation: held.rotation },
      { at: spec.showAt, ...held }, { at: 0.54, ...held }, { at: spec.seatedAt, ...held },
      { at: 0.82, position: palm.clone().add(new THREE.Vector3(0.02, 0.025, 0.03)), shape: "open", rotation: held.rotation },
      { at: spec.handBackAt, position: this.handBase.right, rotation: this.armPose.contacts.right.rotation, shape: "open", gripRotationMix: 1 },
    ]);
  }

  /**
   * 白刃蓄力（按住那段）的持续姿态：枪往右后收、刀尖微抬，蓄满带一点绷着的抖。
   * fixed=true 的终点 ≈ thrust 的 pull 顶点、否则 ≈ bash 的后抡预备 ——
   * 松手接 _AnimMelee 时衔接在同一姿态附近，不跳帧。
   */
  _AnimMeleeWind(t, fixed) {
    const pull = Ease.Out(Ease.Seg(t, 0.00, 0.35));
    const deep = Ease.InOut(Ease.Seg(t, 0.35, 1.00));
    const w = pull * (0.85 + 0.35 * deep);
    // 蓄满后的抖：幅度很小、频率高 —— 是"绷着"，不是"晃"
    const shake = deep * 0.004 * Math.sin(this.elapsed * 34);
    if (fixed) {
      this.actionPivot.position.set(-0.06 * w + shake, 0.03 * w, 0.11 * w);
      this.actionPivot.rotation.set(0.10 * w + shake * 2, 0.16 * w, -0.10 * w, "YXZ");
    } else {
      this.actionPivot.position.set(-0.10 * w + shake, 0.04 * w, 0.06 * w);
      this.actionPivot.rotation.set(0.12 * w, -0.30 * w, 0.30 * w + shake * 2, "YXZ");
    }
  }

  /**
   * 装/卸刺刀。**一整套双手动作**，不是"枪自己抬一下"：
   *
   *   0.00—0.22  枪往回带、枪口抬起转向左前 —— 把要装的那一头转到看得见的位置
   *   0.10—0.46  左手离开护木往下一沉（取刀）
   *   0.34—0.58  左手沿枪身往前推；刀沿枪管滑进枪口环，0.58 到位（"咔哒"在这一帧）
   *   0.56—0.76  左手在枪身上按实一下（整枪跟着轻轻一沉；卸刀没有这一下）
   *   0.58—1.00  抬枪退场、"刺杀预备"进场，两条曲线叠着走，中间不回腰射
   *
   * 卸刀是同一条时间轴反过来读：手推上去、0.52 起把刀往后拔、0.80 收起不见。
   *
   * 手为什么不摸到枪口：见 BAYONET_SLIDE_Z 的抬头 —— 胳膊就是不够长，
   * 而把肩挪过去会在画面左边缘拉出一片鱼鳍。最后那一段交给刀自己走。
   */
  _AnimFixBayonet(t, a) {
    const fix = !!a.fix;
    const bayonet = this.rig.parts.bayonet;

    // --- 枪：端回胸前、枪口转向左前 -----------------------------------------
    const raise = Ease.InOut(Ease.Seg(t, 0.00, 0.22)) - Ease.InOut(Ease.Seg(t, 0.70, 1.00));
    // 末段把"刺杀预备"接上：抬枪在 0.70—1.00 退场，端刺刀姿态在 0.58—1.00 进场，
    // 两条曲线叠着走，枪从"举在面前上刀"直接转进"斜端着"，中间不回腰射。
    this.carryOverride = fix
      ? Ease.InOut(Ease.Seg(t, 0.58, 1.00))
      : 1 - Ease.InOut(Ease.Seg(t, 0.00, 0.34));
    // 扣上那一下整枪一沉（卸刀是往外拔，没有这一沉）
    const settle = fix ? Ease.Pulse(Ease.Seg(t, 0.56, 0.76)) : 0;
    this.actionPivot.position.set(-0.030 * raise, 0.042 * raise - 0.014 * settle, 0.090 * raise);
    // ry > 0 把枪口扫向画面左侧：枪身横过来，玩家才看得见自己在枪口上装东西。
    // 0.34 是上限附近 —— 再大枪口就撞出画面左上角（0.42 那一版实拍是飞出去的）。
    this.actionPivot.rotation.set(0.22 * raise + 0.05 * settle, 0.34 * raise,
      -0.24 * raise, "YXZ");

    // --- 左手：护木 → 下沉取刀 → 枪管前段 ----------------------------------
    const dip = Ease.InOut(Ease.Seg(t, 0.10, 0.32)) - Ease.InOut(Ease.Seg(t, 0.32, 0.48));
    const mount = Ease.InOut(Ease.Seg(t, 0.34, 0.56)) - Ease.InOut(Ease.Seg(t, 0.68, 0.92));
    this.riggedArms?.SetContactWeight("l", 1 - Math.max(dip, mount));
    const muzzle = this.rig.muzzle;
    // 手只推到臂长允许的枪管前段；余下距离由刀沿枪管滑入枪口环。
    const hold = this._tmpVec2.set(this.handBase.left.x - 0.035,
      this.handBase.left.y + 0.014, this.handBase.left.z + 0.005);
    const hand = this._tmpVec.copy(this.handBase.left);
    hand.lerp(SHEATH_HAND, dip);          // 先松开、往下沉一截（取刀）
    hand.lerp(hold, mount);               // 再沿枪身往前推
    this.handLeft.group.position.copy(hand);
    // 手腕跟着翻：探刀时手心向下，扣刀时虎口朝枪口
    this.handLeft.group.rotation.set(
      this.handBaseRot.left.x + 0.55 * dip - 0.30 * mount,
      this.handBaseRot.left.y - 0.35 * dip + 0.45 * mount,
      this.handBaseRot.left.z + 0.40 * dip + 0.20 * mount, "YXZ");

    // --- 刀：沿枪管滑上枪口环 / 拔下来 --------------------------------------
    if (bayonet && this.bayonetHome) {
      // slide = 1 刀还在后面（手推的位置），0 已经扣进枪口环
      const slide = fix
        ? 1 - Ease.Out(Ease.Seg(t, 0.44, 0.58))       // 装：0.58 到位，"咔哒"
        : Ease.In(Ease.Seg(t, 0.52, 0.72));           // 卸：往后拔出来
      const show = fix ? t >= 0.42 : t < 0.80;
      bayonet.visible = show && !!(this.weapon && this.weapon.bayonet);
      bayonet.position.set(this.bayonetHome.position.x,
        this.bayonetHome.position.y - 0.004 * slide,
        this.bayonetHome.position.z + BAYONET_SLIDE_Z * slide);
      // 滑上去的时候刀身略歪一点，到位那一下正过来（"咔哒"卡进环里的感觉）
      bayonet.rotation.set(this.bayonetHome.rotation.x - 0.05 * slide,
        this.bayonetHome.rotation.y + 0.06 * slide,
        this.bayonetHome.rotation.z + 0.04 * slide, "YXZ");
    }
  }

  /** 近战：刺刀劈刺（thrust）/ 刺刀挥砍（cut）/ 大刀劈砍（slash）/ 枪托砸（bash）。 */
  _AnimMelee(t, mode, power = 1) {
    if (this.weaponId === "Dadao" && mode === "slash" && this.riggedArms) {
      // The inspector's action button and legacy direct callers use the same
      // authored stroke as combat, including the supporting hand and elbows.
      this.riggedArms.SetContactWeight("r", 1);
      this.riggedArms.SetContactWeight("l", 1);
      this.meleeVideoFrame = SampleMeleeVideo({ weapon:"Dadao", clip:"DadaoLight", action:"Light", normalized:t });
      return;
    }
    this.riggedArms?.SetContactWeight("r", 1);
    this.riggedArms?.SetContactWeight("l", 0);
    const actionPulse = Ease.Pulse(t);
    const dadaoRegrip = this.weaponId === "Dadao";
    const regrip = actionPulse * (dadaoRegrip ? 1.00 : 0.72);
    this.handLeft.group.position.lerp(this.handBase.right, regrip);
    // 大刀爆发帧不能把双掌压在刀柄同一点：那会迫使左肩横跨身体追右手，
    // 即使掌心 residual 很小，左肘/腕仍已越过人体可达域。左手脱握时沿柄侧
    // 留出 30 mm 的独立再握位置；它只在 contactWeight=0 的动作层生效，收招
    // 随 Pulse 回到逐枪静态接触点，不篡改基础 grip frame。
    if (dadaoRegrip) this.handLeft.group.position.x += 0.030 * actionPulse;
    if (mode === "slash") {
      // 大刀：只蓄 90 ms，随后约 110 ms 内完成爆发斜劈。旧版 0.62 s 的
      // 前 24% 都在慢慢举、后 50% 又在慢慢回，真正的走刀只有约 160 ms，读起来
      // 像端着刀做广播体操。现在整刀 0.50 s，爆发段更短，弧度从 135°放到约 175°。
      const windUp = Ease.Out(Ease.Seg(t, 0.00, 0.18));
      const release = Ease.In(Ease.Seg(t, 0.18, 0.40));
      const recover = Ease.Out(Ease.Seg(t, 0.43, 0.82));
      const wind = windUp - release;
      const chop = release - recover;

      // 整把刀绕握把走完整劈砍平面。蓄力顶点与落点相差约 172°；
      // 这是对着上屏轨迹定的角，不是只看欧拉角猜。刀在右手边的斜举姿态已经带了
      // 三轴旋转，局部 X 的正负与屏幕上的顺/逆时针不能直接画等号。
      this.swingPivot.rotation.set(-1.00 * wind + 2.00 * chop, -0.24 * wind - 0.34 * chop,
        0.14 * wind + 0.24 * chop, "YXZ");

      // 肩、胸和双手一起送出去：不是只有刀片绕轴自转。劈到最深处时明显下压并前送，
      // 回收在 82% 就结束，余下几帧稳住，避免动作末尾突然弹回预备姿势。
      this.actionPivot.position.set(
        0.055 * wind - 0.180 * chop,
        0.060 * wind - 0.320 * chop,
        0.055 * wind - 0.220 * chop);
      this.actionPivot.rotation.set(
        -0.12 * wind + 0.34 * chop,
        0.12 * wind + 0.30 * chop,
        -0.35 * wind - 1.25 * chop, "YXZ");
      return;
    }
    if (mode === "cut") {
      // 上了刺刀的枪：挥砍。刀刃从右上抡向左下的一道短弧 —— 幅度比大刀小
      // （枪沉、双手握持点分得开，抡不出 175°），但爆发段同样短促。
      const windUp = Ease.Out(Ease.Seg(t, 0.00, 0.16));
      const release = Ease.In(Ease.Seg(t, 0.16, 0.42));
      const recover = Ease.Out(Ease.Seg(t, 0.46, 0.88));
      const wind = windUp - release;
      const chop = release - recover;
      this.swingPivot.rotation.set(-0.50 * wind + 0.90 * chop, -0.16 * wind - 0.55 * chop,
        0.10 * wind + 0.30 * chop, "YXZ");
      this.actionPivot.position.set(
        0.045 * wind - 0.120 * chop,
        0.040 * wind - 0.150 * chop,
        0.050 * wind - 0.160 * chop);
      this.actionPivot.rotation.set(
        -0.10 * wind + 0.22 * chop,
        0.10 * wind + 0.28 * chop,
        -0.20 * wind - 0.55 * chop, "YXZ");
      return;
    }
    if (mode === "thrust") {
      // 拼刺：先后撤蓄力再直捅出去。蓄力越足（power）捅得越深。
      const pull = Ease.Out(Ease.Seg(t, 0.00, 0.22));
      const push = Ease.In(Ease.Seg(t, 0.22, 0.45));
      const back = Ease.Out(Ease.Seg(t, 0.50, 1.00));
      const reach = (push - back) * Mix(0.80, 1.25, Clamp01(power));
      this.actionPivot.position.set(-0.06 * pull + 0.05 * reach, 0.03 * pull + 0.02 * reach, 0.11 * pull - 0.34 * reach);
      this.actionPivot.rotation.set(0.10 * pull - 0.06 * reach, 0.16 * pull - 0.14 * reach, -0.10 * pull, "YXZ");
      return;
    }
    // 枪托砸：短促的横向弧线。蓄力只放大力道，不拖时间
    const hit = Ease.Pulse(t) * Mix(0.85, 1.25, Clamp01(power));
    this.actionPivot.position.set(-0.16 * hit, 0.06 * hit, -0.12 * hit);
    this.actionPivot.rotation.set(0.20 * hit, -0.70 * hit, 0.55 * hit, "YXZ");
  }

  /**
   * 拖拽挥砍滚转（actionPivot.rotation.z ±45°）与抬臂偏移会把挂在 recoilPivot 下的 armAnchor
   * （双肩与大臂）连带甩到镜头眼前，在近裁面切出一大块灰蓝袖筒；反向抵消滚转与上抬，让肩膀始终稳在胸口高度。
   */
  _StabilizeMeleeArms() {
    if (!this.riggedArms) return;
    const roll = this.actionPivot.rotation.z;
    const sx = this.actionPivot.scale.x;
    const ax = this.actionPivot.position.x, ay = this.actionPivot.position.y;
    const hardLock = !!this.lodgeLock?.hardLock;
    const bladeLift = this.weapon?.kind === "melee" && ay > 1e-4;
    if (Math.abs(roll) < 1e-4 && !bladeLift && !hardLock) return;
    const mirrorSign = sx < 0 ? -1 : 1;
    // R_z(roll) * S(sx,1,1) * R_z(phi): sx<0 时反射会反转旋转方向，故取 -mirrorSign * roll 抵消。
    this.armAnchor.rotation.set(0, 0, -mirrorSign * roll);
    const cx = ax * 0.55;
    const cy = Math.max(0, ay) + (hardLock ? 0.035 : 0);
    if (Math.abs(cx) > 1e-4 || Math.abs(cy) > 1e-4) {
      const c = Math.cos(roll), s = Math.sin(roll);
      const safeSx = Math.abs(sx) < 0.2 ? mirrorSign * 0.2 : sx;
      this.armAnchor.position.set((-cx * c - cy * s) / safeSx, cx * s - cy * c, 0);
    }
    if (hardLock && this.riggedArms.videoBody) {
      // 卡刀期间把双肩拉回正常胸廓深度（Blender 劈砍帧会把肩往前顶到 z=-0.22 贴近镜头），
      // 并将双肘极点朝下朝外展开，杜绝灰蓝袖筒横在视野中央遮挡敌人与刀口。
      this.riggedArms.videoBody.authoredElbows = false;
      const shR = this.riggedArms.videoBody.shoulders?.right;
      const shL = this.riggedArms.videoBody.shoulders?.left;
      if (shR) { shR[0] = Math.max(shR[0], 0.22); shR[1] = Math.min(shR[1], -0.29); shR[2] = Math.max(shR[2], 0.04); }
      if (shL) { shL[0] = Math.min(shL[0], -0.22); shL[1] = Math.min(shL[1], -0.29); shL[2] = Math.max(shL[2], 0.04); }
      if (this.riggedArms.videoBody.elbowPoles) {
        this.riggedArms.videoBody.elbowPoles.right = [0.68, -0.70, 0.22];
        this.riggedArms.videoBody.elbowPoles.left = [-0.68, -0.70, 0.22];
      }
    }
    this.armAnchor.updateWorldMatrix(true, false);
  }

  /**
   * 卡刀世界空间硬锁（hardLock）与吃肉／顺杆软锁：
   * - hardLock（卡刀·拔刀）：在 _ApplyMeleeVideo 之后运行；先将 fovRig 切为等比缩放 (cx,cx,cx)
   *   消除视角旋转时的非等比切变，首帧把刀尖（0.95*muzzle）贴进 anchor 并记录 weaponMount 的世界位姿，
   *   卡刀期间把刀刚性钉死在世界坐标里（视角怎么转刀都不动）；长按 F 时沿反方向微微吃力拉出并伴随微颤，
   *   拔出瞬间沿反砍方向 pullDir 爆发抽出并带 ~0.30 m 惯性过冲与手腕反冲，随后平滑回收到持刀架势。
   * - 软锁（吃肉顿刀／磕枪顺刃）：保持相机原点方向对齐，确保刀口贴着目标锚点。
   */
  _LockLodgeToWorld(lodge) {
    const camera = this.root.parent;
    if (!camera || !lodge.anchor || !this.rig?.muzzle) return;
    if (!lodge.hardLock) {
      const pivot = this.actionPivot, parent = pivot.parent;
      if (!parent) return;
      parent.updateWorldMatrix(true, false); pivot.updateMatrixWorld(true);
      const v = this._lockV ||= { c: new THREE.Vector3(), tip: new THREE.Vector3(), to: new THREE.Vector3(), q: new THREE.Quaternion(), i: new THREE.Quaternion() };
      const c = parent.worldToLocal(camera.getWorldPosition(v.c));
      const tip = parent.worldToLocal(this.rig.group.localToWorld(v.tip.copy(this.rig.muzzle).multiplyScalar(0.95))).sub(c).normalize();
      const to = parent.worldToLocal(v.to.set(lodge.anchor.x, lodge.anchor.y, lodge.anchor.z)).sub(c).normalize();
      const R = v.q.setFromUnitVectors(tip, to);
      if (lodge.yank > 0) R.slerp(v.i, Math.min(1, lodge.yank));
      pivot.position.sub(c).applyQuaternion(R).add(c);
      pivot.quaternion.premultiply(R);
      this.lodgeLock = { serial: lodge.serial, hardLock: false };
      return;
    }

    const mount = this.weaponMount, parent = mount.parent;
    if (!parent) return;
    const yankRaw = lodge.yankRaw ?? lodge.yank ?? 0;
    // 拔刀后半段把 fovRig 从等比 (cx,cx,cx) 平滑还回非等比 compensation，避免画面突跳。
    const cx = this.compensation.x;
    const fovReturn = yankRaw <= 0.46 ? 0 : Ease.InOut(Clamp01((yankRaw - 0.46) / 0.54));
    this.fovRig.scale.set(cx, Mix(cx, this.compensation.y, fovReturn), Mix(cx, this.compensation.z, fovReturn));
    this.root.updateWorldMatrix(true, true);

    const w = this._lockW ||= {
      anchor: new THREE.Vector3(), tip: new THREE.Vector3(), grip: new THREE.Vector3(),
      delta: new THREE.Vector3(), targetPos: new THREE.Vector3(), targetQuat: new THREE.Quaternion(),
      readyPos: new THREE.Vector3(), readyQuat: new THREE.Quaternion(),
      localPos: new THREE.Vector3(), localQuat: new THREE.Quaternion(), localScale: new THREE.Vector3(),
      matWorld: new THREE.Matrix4(), matInv: new THREE.Matrix4(), matLocal: new THREE.Matrix4(),
      pull: new THREE.Vector3(), axis: new THREE.Vector3(), sideA: new THREE.Vector3(), sideB: new THREE.Vector3(),
      camFwd: new THREE.Vector3(), kickQ: new THREE.Quaternion(),
    };
    w.anchor.set(lodge.anchor.x, lodge.anchor.y, lodge.anchor.z);

    if (!this.lodgeLock || this.lodgeLock.serial !== lodge.serial || !this.lodgeLock.hardLock) {
      // 首帧：先绕相机原点把刀尖射线对准 anchor，再沿射线把刀尖（0.95*muzzle）真实嵌进敌人躯干的 anchor，
      // 这样八个来向都自然贴住伤口且 aimRad≈0，同时把 weaponMount 的完整世界位姿（含镜像符号）锁存下来。
      const camPos = camera.getWorldPosition(w.camFwd);
      this.rig.group.localToWorld(w.tip.copy(this.rig.muzzle).multiplyScalar(0.95));
      w.axis.subVectors(w.tip, camPos).normalize();
      w.pull.subVectors(w.anchor, camPos).normalize();
      w.kickQ.setFromUnitVectors(w.axis, w.pull);
      const worldPos = new THREE.Vector3(), worldQuat = new THREE.Quaternion(), worldScale = new THREE.Vector3();
      mount.matrixWorld.decompose(worldPos, worldQuat, worldScale);
      worldPos.sub(camPos).applyQuaternion(w.kickQ).add(camPos);
      worldQuat.premultiply(w.kickQ);
      // 计算旋转后刀尖的新世界坐标，并将整把刀沿世界空间贴进 anchor（限制最大臂展不拉脱肩膀）。
      const tipAfterRot = w.tip.clone().sub(camPos).applyQuaternion(w.kickQ).add(camPos);
      w.delta.subVectors(w.anchor, tipAfterRot);
      const maxPullOut = Math.max(0.15, 0.76 - worldPos.distanceTo(camPos));
      if (w.delta.dot(w.pull) > maxPullOut) w.delta.copy(w.pull).multiplyScalar(maxPullOut);
      worldPos.add(w.delta);
      // 拔刀反方向：65% 砍入轨迹反方向 + 35% 刀身中轴（刀尖→刀柄），顺着刀口往外抽不横刮。
      const finalTip = tipAfterRot.add(w.delta);
      const bladeBack = worldPos.clone().sub(finalTip).normalize();
      const pullDir = new THREE.Vector3();
      if (lodge.pullDir) pullDir.set(lodge.pullDir.x, lodge.pullDir.y, lodge.pullDir.z).normalize();
      else pullDir.copy(bladeBack);
      pullDir.multiplyScalar(0.65).addScaledVector(bladeBack, 0.35).normalize();
      camera.getWorldDirection(w.camFwd);
      const kickAxis = new THREE.Vector3().crossVectors(pullDir, w.camFwd);
      if (kickAxis.lengthSq() < 1e-4) kickAxis.set(0, 1, 0);
      else kickAxis.normalize();
      this.lodgeLock = {
        serial: lodge.serial, hardLock: true,
        worldPos, worldQuat, worldScale,
        anchor0: w.anchor.clone(), pullDir, kickAxis,
      };
    }

    const lock = this.lodgeLock;
    // 0.72 以后镜像开始翻回正面，此时世界锁权重已降为 0，交还给烘焙收招动画避开 scale.x=0 奇点。
    if (yankRaw >= 0.72) return;

    w.readyPos.copy(mount.position);
    w.readyQuat.copy(mount.quaternion);
    w.delta.subVectors(w.anchor, lock.anchor0);
    w.targetPos.copy(lock.worldPos).add(w.delta);
    w.targetQuat.copy(lock.worldQuat);

    let blend = 1;
    if (yankRaw <= 0) {
      // 卡刀中：刀身纹丝不动锁死在世界坐标里；按住 F 时沿反方向蓄力拉出 4.5 cm + 细微咬肉震颤。
      const strain = lodge.strain || 0;
      const holdPull = (lodge.progress || 0) * 0.045;
      w.targetPos.addScaledVector(lock.pullDir, holdPull);
      // 垂直于拔刀方向的正交微颤（幅度 ≤ 3.5 mm），既显吃力又不破坏世界锁点。
      w.sideA.copy(lock.kickAxis);
      w.sideB.crossVectors(lock.pullDir, w.sideA).normalize();
      const amp = 0.001 + strain * 0.0028;
      w.targetPos.addScaledVector(w.sideA, Math.sin(this.elapsed * 53) * amp);
      w.targetPos.addScaledVector(w.sideB, Math.cos(this.elapsed * 67 + 1.1) * amp);
    } else if (yankRaw <= 0.46) {
      // 拔刀第一段（0 → 0.46）：沿反砍方向骤然抽出并带 0.30 m 惯性过冲 + 脱肉刹那手腕反冲甩动。
      const u = Clamp01(yankRaw / 0.46);
      const burst = 1 - Math.pow(1 - u, 3);
      const pullDist = 0.045 + 0.30 * burst;
      w.targetPos.addScaledVector(lock.pullDir, pullDist);
      const kickRad = 0.24 * Math.sin(u * Math.PI * 0.68);
      w.kickQ.setFromAxisAngle(lock.kickAxis, kickRad);
      w.targetQuat.premultiply(w.kickQ);
    } else {
      // 拔刀第二段（0.46 → 0.72）：惯性余势稍回落，同时平滑过渡回架势动画（零跳变）。
      const u2 = Clamp01((yankRaw - 0.46) / 0.26);
      const smooth = u2 * u2 * (3 - 2 * u2);
      const pullDist = Mix(0.345, 0.26, smooth);
      w.targetPos.addScaledVector(lock.pullDir, pullDist);
      const kickRad = 0.24 * Math.sin(Math.PI * 0.68) * (1 - smooth);
      w.kickQ.setFromAxisAngle(lock.kickAxis, kickRad);
      w.targetQuat.premultiply(w.kickQ);
      blend = 1 - smooth;
    }

    w.matWorld.compose(w.targetPos, w.targetQuat, lock.worldScale);
    w.matInv.copy(parent.matrixWorld).invert();
    w.matLocal.multiplyMatrices(w.matInv, w.matWorld);
    w.matLocal.decompose(w.localPos, w.localQuat, w.localScale);
    mount.position.lerpVectors(w.readyPos, w.localPos, blend);
    mount.quaternion.slerpQuaternions(w.readyQuat, w.localQuat, blend);
    mount.updateWorldMatrix(true, true);
  }

  /** Source channels are baked in Blender; existing grip/arm IK follows the animated weapon. */
  _AnimMeleeBaked(pose) {
    this.meleeVideoFrame = SampleMeleeVideo(pose);
    const frame = SampleMeleeFirstPerson(pose);
    if (!frame || !this.rig) return;
    // 刺刀白刃原烘焙带 +0.055 m 竖直抬举（适配旧 1/k 深度拉伸）；现步枪改用窄 FOV 投影后该抬举会把枪和左臂顶到准心线上。
    const bayonetDropY = pose.weapon === "Bayonet" ? 0.055 : 0;
    this.actionPivot.position.set(frame[0], frame[1] - bayonetDropY, frame[2]);
    this.actionPivot.rotation.set(frame[3], frame[4], frame[5], "YXZ");
    this.swingPivot.rotation.set(frame[6] || 0, frame[7] || 0, frame[8] || 0, "YXZ");
    if (this.meleeVideoFrame) {
      this.actionPivot.position.set(0, 0, pose.weapon === "Bayonet" ? -.12 : 0);
      this.actionPivot.quaternion.identity();
      this.swingPivot.quaternion.identity();
    }
    this.actionPivot.rotation.y += THREE.MathUtils.clamp(pose.weaponYawOffset || 0,-1.1,1.1);
    // 方向挥砍：整副手臂连刀绕视线滚转（原点在相机）、从左边来的几刀左右镜像，一条实拍刀轨出八个来向。
    // 镜像按权重从 1 翻到 −1（起手头一段刀从右边甩过中线到左边），不是一帧跳过去。
    if (pose.swingRoll) this.actionPivot.rotateZ(pose.swingRoll);
    this.actionPivot.scale.x = pose.swingMirror ? Math.cos(Math.PI * pose.swingMirror) : 1;
    // 拖拽挥砍的架势：整副手臂连刀跟着鼠标偏出去（相机空间，米）。
    if (pose.aimOffset) { this.actionPivot.position.x += pose.aimOffset.x; this.actionPivot.position.y += pose.aimOffset.y; }
    // 吃肉顿刀／拖刃拉豁：咬合段刀身往伤口里吃紧并随拖拽进度绷紧拉扯，拉豁瞬间顺着切向大弧度撕出。
    if (pose.cleave) {
      const { progress = 0, bite = 0, rip = 0, sweep = -1 } = pose.cleave;
      const sg = Math.sign(sweep || -1) || -1;
      if (rip > 0) {
        const burst = Math.sin(Math.PI * rip);
        this.actionPivot.position.x += sg * burst * 0.082;
        this.actionPivot.position.y -= burst * 0.042;
        this.actionPivot.position.z -= burst * 0.022 - Math.sin(rip * Math.PI * 0.5) * 0.045;
        this.actionPivot.rotateZ(-sg * burst * 0.24);
      } else {
        const tug = progress * 0.032;
        const buzz = 0.0018 + progress * 0.0032;
        this.actionPivot.position.x += sg * tug + Math.sin(this.elapsed * 58) * buzz;
        this.actionPivot.position.y -= progress * 0.014 + Math.cos(this.elapsed * 71) * buzz;
        this.actionPivot.position.z -= 0.032 * (1 - bite * 0.25);
      }
    }
    // 磕枪顺刃：沿对方三八式枪管前压时，双手压刀往前顶住铁管并带高频摩擦震颤。
    if (pose.slide) {
      const { progress = 0, pushing = false, slash = 0 } = pose.slide;
      if (slash > 0) {
        this.actionPivot.position.x -= Math.sin(Math.PI * slash) * 0.05;
        this.actionPivot.position.z -= Math.sin(Math.PI * slash) * 0.06;
      } else {
        const buzz = pushing ? 0.0038 : 0.0014;
        this.actionPivot.position.x += Math.sin(this.elapsed * 73) * buzz;
        this.actionPivot.position.y += Math.cos(this.elapsed * 89) * buzz;
        this.actionPivot.position.z -= progress * 0.048;
      }
    }
    // 横枪硬接三拍反弹：0–0.28 咬铁相持高频震颤 → 0.28–0.72 清晰后上弹开拉弧 → 0.72–1.0 沉腕回稳。
    if (pose.guardBounce) {
      const { u = 0, heavy = false, crush = false, sweep = -1 } = pose.guardBounce;
      const sg = Math.sign(sweep || -1) || -1;
      const k = heavy ? 1.25 : 1;
      if (u < 0.28) {
        const vib = (1 - u / 0.28) * 0.0045 * k;
        this.actionPivot.position.x += Math.sin(this.elapsed * 97) * vib;
        this.actionPivot.position.y += Math.cos(this.elapsed * 113) * vib;
        this.actionPivot.position.z -= 0.024 * k;
      } else {
        const arc = Math.sin(Math.PI * Math.min(1, (u - 0.28) / 0.72));
        if (crush) {
          this.actionPivot.position.x += sg * arc * 0.062;
          this.actionPivot.position.y -= arc * 0.028;
          this.actionPivot.position.z -= arc * 0.022;
        } else {
          this.actionPivot.position.x -= sg * arc * 0.055 * k;
          this.actionPivot.position.y += arc * 0.044 * k;
          this.actionPivot.position.z += arc * 0.078 * k;
        }
      }
    }
    // 卡刀（及吃肉锁点、顺杆锁点共用世界锚点）：把锁定请求延迟到 _ApplyMeleeVideo 之后执行。
    if (pose.lodge) {
      this.pendingLodge = pose.lodge;
      if (!pose.lodge.hardLock) {
        const { strain = 0, pulse = 0, yank = 0 } = pose.lodge;
        const shake = (0.002 + strain * 0.006 + pulse * 0.006) * (1 - yank);
        this.actionPivot.position.x += Math.sin(this.elapsed * 47) * shake;
        this.actionPivot.position.y += Math.sin(this.elapsed * 61 + 1.3) * shake - strain * 0.012;
        this.actionPivot.position.z += strain * 0.045 + pulse * 0.02 + Math.sin(Math.PI * yank) * 0.09;
      }
    } else {
      this.pendingLodge = null;
      this.lodgeLock = null;
    }
    if (pose.state === "qte") {
      const struggle = 1 - pose.progress;
      this.actionPivot.position.z += struggle * 0.12;
      this.actionPivot.position.y += Math.sin(this.elapsed * 43) * (0.003 + struggle * 0.008);
    }
    // 剧本近景的手位偏移（屋内伏击那一段地面较劲）。加在共用姿势之上，最后一个动作 ——
    // 双手是 IK 追着这把枪的握点走的，所以挪枪就是挪手，不必另写一套手位。
    const scripted = this.scriptedHandOffset;
    if (scripted) {
      this.actionPivot.position.x += scripted.x;
      this.actionPivot.position.y += scripted.y;
      this.actionPivot.position.z += scripted.z;
    }
    this.lastMeleeClip = pose.clip;
  }

  /**
   * 剧本近景把手上那把枪（连带扣在它上面的两只手）整体挪开。
   *
   * 为什么需要：倒地较劲这一段镜头就架在胸口上方，共用姿势把枪与右小臂正好摆在
   * 视线中央 —— 压上来那个人的脸、他那把上了刺刀的三八式全被挡死，屏幕上只剩
   * 一段放大的小臂和一块枪托（2026-09-16 分层出图逐帧确认）。挪的是**枪**不是手：
   * FpsArmRig 的双手是 IK 追 gripContact 的，枪一走手跟着走，姿势数据一个字不用改。
   *
   * @param {{x:number,y:number,z:number}|null} offset 传 null 收回（演完必须收）
   */
  SetScriptedHandOffset(offset) {
    this.scriptedHandOffset = offset
      ? { x: offset.x || 0, y: offset.y || 0, z: offset.z || 0 }
      : null;
    return this;
  }

  _ApplyMeleeVideo() {
    const frame = this.meleeVideoFrame, rig = this.riggedArms, values = frame.values;
    const weight = frame.weight;
    const length = rig.armLength.r.upper + rig.armLength.r.lower;
    const scale = length / frame.sourceArmLength;
    const rotation = new THREE.Quaternion().slerp(new THREE.Quaternion().fromArray(values,3),weight);
    const displacement = new THREE.Vector3().fromArray(values).multiplyScalar(scale*weight);
    // Rotate the prop about the calibrated dominant grip. The camera carrier
    // stays fixed, so it cannot drag shoulders along with the weapon.
    this.root.updateWorldMatrix(true,true);
    const grip = this.recoilPivot.worldToLocal(this.gripContactRight.getWorldPosition(new THREE.Vector3()));
    this.weaponMount.position.sub(grip).applyQuaternion(rotation).add(grip).add(displacement);
    this.weaponMount.quaternion.premultiply(rotation);
    const body = rig._CurrentBody();
    const authoredElbows = frame.source === 'BlenderDadaoPowerSwing';
    rig.videoBody = {shoulders:{},elbowPoles:{},authoredElbows};
    for (const [key,offset,pole] of [["right",7,13],["left",10,16]]) {
      rig.videoBody.shoulders[key] = new THREE.Vector3().fromArray(body.shoulders[key])
        .add(new THREE.Vector3().fromArray(values,offset).multiplyScalar(scale*weight)).toArray();
      // 大刀的肘轨是逐帧拟合好的肘位，首尾帧就是静止架势那一个肘位。起刀/收招 0.07 s
      // 交接（weight<1）若拿架势默认肘向去混，混出来的方向被腕弯上限一夹会先掉到手下面、
      // 交接一结束又弹回去 —— 收招那一下的「抖」。所以 authored 肘向不跟 weight 混。
      const authored = new THREE.Vector3().fromArray(values,pole).normalize();
      rig.videoBody.elbowPoles[key] = authoredElbows ? authored.toArray()
        : new THREE.Vector3().fromArray(body.elbowPoles[key]).normalize()
          .lerp(authored,weight*.65).normalize().toArray();
    }
  }

  /**
   * 投弹：抡臂 → 出手 → 跟随。
   * offhand=true 时是"左手掏一颗、右手把枪垂下"，这才是端着步枪扔手榴弹的样子。
   */
  _AnimThrow(t, power, offhand) {
    const cock = Ease.Out(Ease.Seg(t, 0.00, 0.32));
    const whip = Ease.In(Ease.Seg(t, 0.32, 0.48));
    const follow = Ease.Out(Ease.Seg(t, 0.48, 1.00));
    const amp = Mix(0.65, 1.0, Clamp01(power));

    if (offhand) {
      this.riggedArms?.SetContactWeight("l", 0);
      // 步枪单手垂到右下，视野让出来
      const lower = Clamp01(cock - follow * 0.9);
      this.actionPivot.position.set(0.04 * lower, -0.12 * lower, 0.05 * lower);
      this.actionPivot.rotation.set(-0.45 * lower, 0.25 * lower, 0.30 * lower, "YXZ");
      const hand = this.handLeft.group;
      const swing = (cock * -1 + whip * 2.2 - follow * 1.1) * amp;
      hand.position.set(
        this.handBase.left.x - 0.10 * cock * amp + 0.05 * whip,
        this.handBase.left.y + 0.06 * cock * amp + 0.16 * whip * amp - 0.10 * follow,
        this.handBase.left.z + 0.22 * cock * amp - 0.40 * whip * amp + 0.10 * follow);
      hand.rotation.set(
        this.handBaseRot.left.x + swing * 0.8,
        this.handBaseRot.left.y - swing * 0.4,
        this.handBaseRot.left.z, "YXZ");
    } else if(!this._ThrowTrack()) {
      const swing = (cock * -1 + whip * 2.4 - follow * 1.2) * amp;
      this.actionPivot.position.set(
        -0.04 * cock + 0.06 * whip,
        0.10 * cock * amp + 0.18 * whip * amp - 0.12 * follow,
        0.26 * cock * amp - 0.46 * whip * amp + 0.14 * follow);
      this.actionPivot.rotation.set(swing * 0.9, -0.35 * cock + 0.30 * whip, 0.25 * cock, "YXZ");
    }
    if(!this._ThrowTrack()) this._ReleaseThrow(t,power,offhand);
  }

  /** 当前投掷用的作者轨迹（THROW_TRACKS），offhand / 没有骨骼手臂时为 null。 */
  _ThrowTrack() {
    if(this.action?.kind !== "throw" || this.action.offhand || !this.riggedArms) return null;
    return THROW_TRACKS[this.weaponId] || null;
  }

  /**
   * 播一条作者投掷轨迹。每帧 22 列：握点 xyz、掌向四元数 xyzw、左手离开后的去处 xyz、
   * 左右肩、左右肘极点（相机 / armAnchor 空间）。withdraw 管左手离开再回来，
   * opening 管右手松指再握回。普通弹与集束弹各一条，见 THROW_TRACKS。
   */
  _ApplyGrenadeThrow(track) {
    const t=Clamp01(this.action.t),frames=track.frames,cursor=t*(frames.length-1);
    const a=frames[Math.floor(cursor)],b=frames[Math.min(frames.length-1,Math.floor(cursor)+1)],mix=cursor%1;
    const values=a.map((n,i)=>Mix(n,b[i],mix));
    const amplitude=Mix(track.powerMinAmplitude,1,this.action.power);
    this.weaponMount.position.fromArray(frames[0]).lerp(new THREE.Vector3().fromArray(values),amplitude);
    const rotation=new THREE.Quaternion().fromArray(a,3).slerp(new THREE.Quaternion().fromArray(b,3),mix);
    this.weaponMount.quaternion.fromArray(frames[0],3).slerp(rotation,amplitude);
    if(this.action.restoreWeapon && track.quickDrawDropM) this.weaponMount.position.y-=track.quickDrawDropM
      *(1-Ease.InOut(Ease.Seg(t,0,track.quickDrawEnd)));
    const rig=this.riggedArms;
    // The authored palm orientation owns the throw, including during sprint/ADS.
    rig.SetPoseState({ads:0,sprint:0});
    rig.videoBody={shoulders:{right:values.slice(10,13),left:values.slice(13,16)},
      elbowPoles:{right:values.slice(16,19),left:values.slice(19,22)},authoredElbows:true};
    const [leaveStart,leaveEnd,returnStart,returnEnd]=track.withdraw;
    const withdraw=Ease.InOut(Ease.Seg(t,leaveStart,leaveEnd))*(1-Ease.InOut(Ease.Seg(t,returnStart,returnEnd)));
    rig.SetContactWeight("l",1-withdraw);
    const hand=this.handLeft.group;
    const target=this.armAnchor.localToWorld(new THREE.Vector3().fromArray(values,7));
    hand.position.lerp(hand.parent.worldToLocal(target),withdraw);
    const [openStart,openEnd,closeStart,closeEnd]=track.opening;
    const opening=Ease.InOut(Ease.Seg(t,openStart,openEnd))*(1-Ease.InOut(Ease.Seg(t,closeStart,closeEnd)));
    rig.SetContactWeight("r",1-opening);
    rig.operationPose.r={shape:"open",nextShape:"open",shapeMix:0};
  }

  /** 特制拉线木柄弹的实时手持 / 拉线 / 温雷姿势（与 _ApplyGrenadeThrow 共用同一套骨骼与锚点空间）。 */
  _ApplyTimedGrenadePose(pose) {
    this.weaponMount.position.fromArray(pose.mountPos);
    this.weaponMount.rotation.set(pose.mountEuler[0], pose.mountEuler[1], pose.mountEuler[2], "YXZ");
    const rig = this.riggedArms;
    if (!rig) return;
    rig.SetPoseState({ ads: 0, sprint: 0 });
    rig.videoBody = {
      shoulders: { right: pose.shoulders.right, left: pose.shoulders.left },
      elbowPoles: { right: pose.elbowPoles.right, left: pose.elbowPoles.left },
      authoredElbows: true,
    };
    rig.SetContactWeight("r", 1);
    rig.SetContactWeight("l", pose.leftContact ?? 0);
    if (pose.leftHand) {
      this._rootMatrixFresh = false;
      this.armAnchor.updateWorldMatrix(true, false);
      const hand = this.handLeft.group;
      const target = this.armAnchor.localToWorld(this._tmpVec.fromArray(pose.leftHand));
      hand.position.copy(hand.parent.worldToLocal(target));
    }
    const shape = pose.leftShape || "open";
    rig.operationPose.l = { shape, nextShape: shape, shapeMix: 0 };
  }

  _ReleaseThrow(t,power,offhand) {
    // Release after the current frame's hand targets and bones are evaluated.
    if (t >= (this.actionSpec.throw?.release ?? FPS_GRENADE_THROW.release) && this.action && !this.action.released) {
      this.action.released = true;
      if (offhand) this.offhandGrenade.visible = false;
      else if (this.rig.parts.grenade) this.rig.parts.grenade.visible = false;
      if (this.onThrowRelease || this.action.onRelease) {
        const out = new THREE.Vector3();
        this.root.updateWorldMatrix(true,true);
        (offhand ? this.handLeft.group : this.riggedArms?.gripNodes.r || this.gripContactRight).getWorldPosition(out);
        this.root.worldToLocal(out);
        out.divide(this.compensation);
        this.root.localToWorld(out);
        this.action.onRelease?.(out, power);
        this.onThrowRelease?.(out, power);
      }
    }
    if (t > (THROW_TRACKS[this.weaponId] || FPS_GRENADE_THROW).reappear && this.rig.parts.grenade && !this.action?.restoreWeapon)
      this.rig.parts.grenade.visible = true;
  }

  // -------------------------------------------------------------------------
  // 特效
  // -------------------------------------------------------------------------

  _StepFlash(dt) {
    if (!this.flash.visible) return;
    // flashTime 仍是「离开枪多久」（手臂开火姿态读它）；枪焰自己的年龄从画出来的
    // 第一帧起算。原来开火那一帧先扣掉整帧时长：60 fps 只剩 39% 亮、30 fps 2%、
    // 低于 28 fps 一帧都画不出来 —— 「开火没有枪口焰」就是这么来的。
    this.flashTime += dt;
    if (this.flashFresh) { this.flashBorn = this.flashTime; this.flashFresh = false; }
    const P = this.flashProfile;
    if (!this.flashShot || this.flashTime - this.flashBorn >= Math.max(P.lifeS, P.tongueLifeS, P.glowLifeS)) {
      this.flash.visible = false;
    }
  }

  /** 每帧把枪焰几片贴到枪口的**可见**位置（root 空间 = 相机空间，镜头在原点）。 */
  _PlaceFlash() {
    if (!this.flash.visible || !this.flashShot || !this.muzzleAnchor) return;
    const P = this.flashProfile, shot = this.flashShot, T = this._flashTmp;
    const age = Math.max(0, this.flashTime - (this.flashBorn ?? this.flashTime));
    this.muzzleAnchor.updateWorldMatrix(true, false);
    const o = this.root.worldToLocal(T.o.set(0, 0, 0).applyMatrix4(this.muzzleAnchor.matrixWorld));
    const f = this.root.worldToLocal(T.f.set(0, 0, -0.1).applyMatrix4(this.muzzleAnchor.matrixWorld));
    // 枪管在画面里的方向：两点都过 FOV 压缩，取的是看上去的枪管，不是物理枪管。
    const axis = T.axis.subVectors(f, o).normalize();
    const geometry = this.flashGeometry;
    const pos = geometry.attributes.position.array, uv = geometry.attributes.uv.array;
    const col = geometry.attributes.color.array;
    const grid = P.atlasGrid;
    const Fade = (life, power) => { const t = age / life; return t >= 1 ? 0 : Math.pow(1 - t, power); };
    const Write = (q, center, a, b, cell, k, cover) => {
      // a：贴图 U 方向半宽；b：V 方向半高（火舌的 V 从枪口指向焰尖）。
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      const u0 = (cell % grid) / grid, v0 = 1 - (Math.floor(cell / grid) + 1) / grid;
      for (let i = 0; i < 4; i += 1) {
        const [su, sv] = corners[i], p = (q * 4 + i) * 3, t = (q * 4 + i) * 2;
        pos[p] = center.x + a.x * su + b.x * sv;
        pos[p + 1] = center.y + a.y * su + b.y * sv;
        pos[p + 2] = center.z + a.z * su + b.z * sv;
        uv[t] = u0 + (su + 1) / 2 / grid; uv[t + 1] = v0 + (sv + 1) / 2 / grid;
        const c = (q * 4 + i) * 4;
        col[c] = shot.r * k; col[c + 1] = shot.g * k; col[c + 2] = shot.b * k; col[c + 3] = cover * k;
      }
    };
    const Clear = (q) => {
      for (let i = 0; i < 4; i += 1) {
        const p = (q * 4 + i) * 3, c = (q * 4 + i) * 4;
        pos[p] = o.x; pos[p + 1] = o.y; pos[p + 2] = o.z; col[c] = col[c + 1] = col[c + 2] = col[c + 3] = 0;
      }
    };

    // 0/1 正面气团：平行于画面，随机滚转；边褪边胀开。
    for (let q = 0; q < 2; q += 1) {
      const sprite = shot.front[q];
      const k = sprite ? Fade(P.lifeS * (q ? 0.8 : 1), 1.4) * sprite.gain : 0;
      if (!k) { Clear(q); continue; }
      const grow = 1 + P.grow * Math.min(1, age / P.lifeS);
      const half = sprite.size * 0.5 * grow;
      const cr = Math.cos(sprite.roll), sr = Math.sin(sprite.roll);
      T.c.copy(o).addScaledVector(axis, sprite.ahead * grow);
      Write(q, T.c, T.a.set(cr * half * sprite.aspect, sr * half * sprite.aspect, 0), T.b.set(-sr * half, cr * half, 0), sprite.cell, k, P.frontCover);
    }
    // 2/3 火舌：从枪口沿枪管伸出去；第一片绕枪管转到最对镜头，第二片再偏一个角。
    const toCamera = T.f.copy(o).negate().normalize();
    T.side.crossVectors(axis, toCamera);
    if (T.side.lengthSq() < 1e-6) T.side.crossVectors(axis, T.up.set(0, 1, 0));
    T.side.normalize();
    T.up.crossVectors(axis, T.side);   // 与 side、axis 都垂直，用来绕枪管转
    for (let q = 0; q < 2; q += 1) {
      const sprite = shot.tongue[q];
      const k = sprite ? Fade(P.tongueLifeS, 1.2) * sprite.gain : 0;
      if (!k) { Clear(2 + q); continue; }
      const length = sprite.length * (1 + 0.3 * Math.min(1, age / P.tongueLifeS));
      const width = length * P.tongueWidth * 0.5;
      T.a.copy(T.side).multiplyScalar(Math.cos(sprite.turn)).addScaledVector(T.up, Math.sin(sprite.turn)).multiplyScalar(width);
      T.b.copy(axis).multiplyScalar(length * 0.5);
      T.c.copy(o).addScaledVector(axis, length * 0.5 - 0.01);
      Write(2 + q, T.c, T.a, T.b, sprite.cell, k, P.tongueCover);
    }
    // 4 柔光：贴着枪口，平行于画面。
    {
      const k = Fade(P.glowLifeS, 2) * shot.glow.gain;
      const half = shot.glow.size * 0.5;
      if (k) Write(4, T.c.copy(o).addScaledVector(axis, 0.01), T.a.set(half, 0, 0), T.b.set(0, half, 0), P.glowCell, k, 0);
      else Clear(4);
    }
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.uv.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
  }

  _SpawnShell(rnd) {
    if (!this.rig) return;
    const slot = this.debris.find((d) => d.alive <= 0);
    if (!slot) return;                          // 池子满了就不抛 —— 宁可少一个壳，不要爆内存
    const recipe=CASE_EJECTION[this.weaponId]||CASE_EJECTION.default;
    const offset=recipe.point?new THREE.Vector3().fromArray(recipe.point):this.rig.ejectAt;
    slot.velocity.set(...recipe.minimum.map((value,axis)=>Mix(value,recipe.maximum[axis],rnd())));
    slot.spin.set(12 + rnd() * 10, 6 + rnd() * 8, 9 + rnd() * 6);
    this._ReleaseDebris(slot, this.rig.group, this._SpentCaseGeometry(this.clipProp.userData.profile), this.materials.brass, offset, "shell");
    if (this.onEject) {
      this.rig.group.updateWorldMatrix(true, false);
      const local = this.rig.group.localToWorld(offset.clone());
      this.onEject(this.root.worldToLocal(local));
    }
  }

  _SpawnClipToss(isMagazine = false) {
    const slot = this.debris.find((d) => d.alive <= 0);
    if (!slot) return;
    const rnd = Mulberry32(HashString(`${this.seed}:clip:${this.shotIndex}`));
    const source = isMagazine ? this.rig.parts.magazine : this.clipProp.userData.body;
    if (!source) return;
    const shape = isMagazine ? this._MagazineDebrisGeometry(source) : {geometry: source.geometry, material: source.material};
    const velocity=isMagazine&&this.weaponId==="Zb26"?FPS_TOP_MAG_RELOAD.discardVelocity:FPS_RELOAD_PROPS.clipReleaseVelocity;
    slot.velocity.fromArray(velocity).multiplyScalar(0.85 + rnd() * 0.3);
    slot.spin.set(5 + rnd() * 4, 3 + rnd() * 3, 7 + rnd() * 4);
    this._ReleaseDebris(slot, source, shape.geometry, shape.material, shape.offset || null, isMagazine ? "magazine" : "charger");
  }

  _SpawnCartridge(rnd) {
    const slot = this.debris.find(d => d.alive <= 0);
    if (!slot) return;
    const profileId = this.clipProp.userData.profile;
    const profile = FPS_RELOAD_PROPS.profiles[profileId];
    slot.velocity.set(1.0 + rnd() * 0.3, 0.7 + rnd() * 0.2, 0.1);
    slot.spin.set(8, 4, 10);
    this._ReleaseDebris(slot, this.rig.group, this._LooseRoundGeometry(profileId),
      [this.materials.brass, this.materials[profile.jacket]], this.rig.ejectAt, "cartridge");
  }

  _SpawnPacketDrop() {
    const slot = this.debris.find(d => d.alive <= 0);
    if (!slot) return;
    const prop = this.packetProp;
    const depth = this._ReloadInsertionDepth(prop, FPS_PACKET_RELOAD);
    const offset = this.rig.clipSeat.clone().add(new THREE.Vector3(0, 0.010 - depth, 0));
    slot.velocity.fromArray(FPS_RELOAD_PROPS.packetDropVelocity);
    slot.spin.set(1.3, 0.7, -0.8);
    this._ReleaseDebris(slot, this.rig.group, prop.userData.body.geometry, this.materials.blued, offset, "packet");
  }

  _SpawnHopperChargerDrop() {
    const slot=this.debris.find(d=>d.alive<=0),source=this.hopperClips[0]?.userData.body;
    if(!slot||!source)return;
    slot.velocity.fromArray(FPS_HOPPER_RELOAD.clipDropVelocity);slot.spin.set(.7,1.1,-.5);
    this._ReleaseDebris(slot,source,source.geometry,source.material,null,"hopperCharger");
  }

  _MagazineDebrisGeometry(source) {
    const key = `${this.weaponId}:${this.weaponVariant}`;
    if (this.reloadMagazineGeometry.has(key)) return this.reloadMagazineGeometry.get(key);
    source.updateWorldMatrix(true, true);
    const inverse = source.matrixWorld.clone().invert(), geometries = [], materials = [], groups = [];
    let offset = 0;
    source.traverse(node => {
      if (!node.isMesh) return;
      const geometry = node.geometry.clone().applyMatrix4(inverse.clone().multiply(node.matrixWorld));
      const slots = Array.isArray(node.material) ? node.material : [node.material];
      const base = materials.length, count = geometry.index?.count ?? geometry.attributes.position.count;
      for (const group of geometry.groups.length ? geometry.groups : [{start:0, count, materialIndex:0}])
        groups.push({start:offset + group.start, count:group.count, materialIndex:base + group.materialIndex});
      materials.push(...slots); geometries.push(geometry); offset += count;
    });
    const geometry = MergeGeometries(geometries);
    geometry.clearGroups();
    for (const group of groups) geometry.addGroup(group.start, group.count, group.materialIndex);
    // The imported vertices use the rifle origin, not the magazine's geometry
    // centre. Preserve the release pose while spinning about the actual item.
    geometry.computeBoundingBox();
    const center=geometry.boundingBox.getCenter(new THREE.Vector3());
    geometry.translate(-center.x,-center.y,-center.z);
    const shape = { geometry, material: materials, offset:center };
    this.reloadMagazineGeometry.set(key, shape);
    return shape;
  }

  _ReleaseDebris(slot, source, geometry, material, offset, kind) {
    slot.mesh.geometry = geometry; slot.mesh.material = material;
    slot.mesh.visible = true; slot.mesh.matrixAutoUpdate = false;
    slot.mesh.userData.debrisKind = kind;
    slot.releaseSource = source;
    slot.releaseOffset = offset?.clone() || null;
    slot.alive = 1; slot.life = 0;
    slot.worldRotation.identity();
  }

  // Capture the final release pose, then transfer the mesh to the world scene.
  // This also gives it real scene depth and camera-relative motion vectors;
  // camera-bound foreground depth/zero velocity applies only while held.
  _StepDebris(dt) {
    this.root.updateWorldMatrix(true, false);
    for (const slot of this.debris) {
      if (slot.alive <= 0) continue;
      if (slot.releaseSource) {
        const source = slot.releaseSource;
        source.updateWorldMatrix(true, false);
        slot.worldBasis.copy(source.matrixWorld);
        if (slot.releaseOffset) slot.worldBasis.multiply(new THREE.Matrix4().makeTranslation(...slot.releaseOffset.toArray()));
        slot.worldPosition.setFromMatrixPosition(slot.worldBasis);
        slot.worldBasis.setPosition(0, 0, 0);
        source.getWorldQuaternion(slot.sourceQuaternion);
        slot.velocity.applyQuaternion(slot.sourceQuaternion).multiplyScalar(this.compensation.x);
        slot.gravity = 9.8 * this.compensation.x;
        let scene=this.root;
        while(scene.parent&&!scene.isScene)scene=scene.parent;
        if(scene.isScene&&slot.mesh.parent!==scene) {
          scene.add(slot.mesh);
          slot.mesh.layers.set(0);
          slot.mesh.userData.foregroundPrepass=false;
        }
        slot.releaseSource = null; slot.releaseOffset = null;
      } else {
        slot.velocity.y -= slot.gravity * dt;
        slot.worldPosition.addScaledVector(slot.velocity, dt);
        slot.worldRotation.premultiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(
          slot.spin.x * dt, slot.spin.y * dt, slot.spin.z * dt)));
      }
      slot.life += dt;
      if (slot.life > 0.62) { slot.alive = 0; slot.mesh.visible = false; continue; }
      slot.mesh.matrix.makeRotationFromQuaternion(slot.worldRotation).multiply(slot.worldBasis).setPosition(slot.worldPosition);
      slot.mesh.parent.updateWorldMatrix(true,false);
      slot.mesh.matrix.premultiply(slot.mesh.parent.matrixWorld.clone().invert());
      slot.mesh.matrixWorldNeedsUpdate = true;
    }
  }

  // -------------------------------------------------------------------------

  Dispose() {
    this.ClearWounds();
    this.bladeBlood?.Dispose();
    this._ClearRig();
    for(const rig of Object.values(this.armRigs))rig.Dispose();
    this.body?.Dispose();
    const seen = new Set();
    this.root.traverse((node) => {
      if (node.isMesh && node.geometry && !seen.has(node.geometry)) {
        seen.add(node.geometry);
        node.geometry.dispose();
      }
    });
    for(const slot of this.debris) {
      slot.mesh.removeFromParent();
      for(const geometry of [slot.mesh.geometry,slot.shellGeometry])if(!seen.has(geometry)) {
        seen.add(geometry);geometry.dispose();
      }
    }
    for (const geometries of this.reloadRoundGeometries.values()) for (const geometry of Object.values(geometries)) {
      if (geometry?.isBufferGeometry && !seen.has(geometry)) { seen.add(geometry); geometry.dispose(); }
    }
    for (const {geometry} of this.reloadMagazineGeometry.values()) if (!seen.has(geometry)) {
      seen.add(geometry); geometry.dispose();
    }
    if (this.flashGeometry && !seen.has(this.flashGeometry)) { seen.add(this.flashGeometry); this.flashGeometry.dispose(); }
    for (const hand of [this.handRight, this.handLeft, this.sleeveRight, this.sleeveLeft]) {
      for (const mesh of hand.meshes) if (mesh.geometry) mesh.geometry.dispose();
    }
    if (this.root.parent) this.root.parent.remove(this.root);
    // 材质是从 MaterialLibrary 里借的（共享），由 library.Dispose() 统一释放，这里不动
    this.debris.length = 0;
  }
}

export default Viewmodel;
