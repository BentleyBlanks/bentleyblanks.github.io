// 第一人称自阴影：只给镜头前的手臂 / 武器画一张独立小阴影图。
//
// 不能直接把 Viewmodel 的 `castShadow` 打开。它的几何为了窄 FOV 与近裁面经过了
// 非等比压缩，若进入战场太阳阴影图，投到墙面上的会是一块被放大的假枪影；旧版
// `Script_Viewmodel.MakePart` 把 castShadow 写死为 false，守的就是这条边界。
//
// 本系统因此走一条隔离路径：
//   1) 第一人称不透明 PBR 网格独占 FIRST_PERSON_SHADOW_LAYER；主相机同时看 0/29 层；
//   2) 用正交相机 + MeshDepthMaterial 只画 29 层的 RGBA packed depth；
//   3) 视模材质使用接收面/法线偏置、双线性 PCF 与接触硬化 PCSS。
// 世界不采这张图，Viewmodel 也仍保持 castShadow=false，所以两张阴影图绝不串线。
//
// 【2026-11-02 太阳改在眼睛处取】视模也不再逐像素采世界阴影图（用户：背向太阳时枪这么黑）。
// 视模是按压缩过的位置去采的，玩家影子替身的头肩、沟壁的影子会一块块落到枪上，而且不准。
// 照 COD 的做法（COD4 的 lightingOrigin 取在眼睛、IW 给视模单独做屏幕空间阴影）：太阳照不照得到
// 在眼睛与真实握枪位置朝太阳打几条物理射线、平滑成一个数（UpdateEyeSun），级联那一行
// `gCsmSunVisibility = CsmSunVisibility()` 在视模这份材质里换成它；接触阴影（屏幕空间）照旧取 min，
// 手—枪之间的遮挡照旧归本文件这张小图。点光（簇状光、枪口焰）不经过这一行，不受影响。
// 画质面板「第一人称：眼睛处取阳光」关掉就退回逐像素（uFirstPersonEyeSun = 0，不重编译）。
// 参数在 Data_Tuning_FirstPersonLighting.sun。

import * as THREE from "three";
// 视模那一份材质要重挂一次间接光补丁（去掉 SSR，并把假常数深度 GTAO/GTSO 换成轻量前景输入，见 CloneOwnedMaterial）。
import {
  AO_PATCH_KEY, ApplyPatches, CloneMaterialBase, IndirectLightingPatches,
  MakeForegroundContactPatch, PatchesOf, SSR_PATCH_KEY,
} from "./Script_MaterialPatches.mjs";
import { OverrideVariants } from "./Script_OverrideVariants.mjs";
import { FIRST_PERSON_LIGHTING } from "./Data_Tuning_FirstPersonLighting.mjs";

export const FIRST_PERSON_SHADOW_LAYER = 29;

// 级联阴影 chunk（Script_Csm.CsmDirectionalGlsl）里那一行太阳可见度。视模这份材质把整个
// lights_fragment_begin 就地展开、只换这一行；找不到（low 档没装级联、三方改了写法）就不换，退回原样。
// 武器环境光缩放放在 <lights_fragment_end>（<aomap_fragment> 之前），与烘焙 aoMap 按物理顺序叠加。
const WEAPON_ENV_SCALE_GLSL = /* glsl */`
// 枪的环境光倍数：天空、本地反射图、环境探针、GI 给枪的那份间接光整体乘它（AO 之前）。
// 黄昏天边很亮，枪上大片面映着它，背光也亮成一片，压一点才读得出逆光；别的时段 1 = 不动。
float wlEnv = mix( 1.0, uWeaponEnv, uWeaponLightOn );
reflectedLight.indirectDiffuse *= wlEnv;
reflectedLight.indirectSpecular *= wlEnv;`;

// 相机轴向武器补光（漫反射 + 宽柔高光）排在 <aomap_fragment> 之后、加总 totalDiffuse/totalSpecular 之前：
// 它来自镜头前上方（非全向环境光），不应被全向烘焙 aoMap 的 computeSpecularOcclusion 二次压暗。
const WEAPON_LIGHT_ADD_GLSL = /* glsl */`
if ( uWeaponLightOn * ( uWeaponLight.x + uWeaponLight.y ) > 0.0 ) {
  // 当地环境亮度：视模此刻映的那张图（本地反射图，关掉时是天空 IBL）在「朝上」与「朝镜头」两个方向的
  // 平均辐亮度。洞里、夜里它就小，补光跟着变弱；不读回 CPU，不加采样器。
  #if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
    vec3 wlUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
    vec3 wlAmbient = ( getIBLIrradiance( wlUp ) + getIBLIrradiance( vec3( 0.0, 0.0, 1.0 ) ) ) * ( 0.5 * RECIPROCAL_PI );
  #else
    vec3 wlAmbient = ambientLightColor;
  #endif
  float wlLevel = dot( wlAmbient, vec3( 0.2126, 0.7152, 0.0722 ) );
  wlLevel = uWeaponLightLevel.x * max( pow( max( wlLevel, 1e-5 ) / uWeaponLightLevel.x, uWeaponLightLevel.y ), uWeaponLightLevel.z );
  // 背阴加成：眼睛处太阳被挡时补得多（「眼睛处取阳光」关着时不知道挡没挡，按照得到算）
  float wlSun = uFirstPersonEyeSun > 0.5 ? uFirstPersonSunVisibility : 1.0;
  wlLevel *= mix( uWeaponLightLevel.w, 1.0, wlSun ) * wlEnv;
  float wlNdl = dot( normal, uWeaponLightDir );
  // 漫反射：相当于多一份「当地环境 × 倍数」的光，按柔和衰减分到各个面上
  float wlWrap = clamp( ( wlNdl + uWeaponLight.z ) / ( 1.0 + uWeaponLight.z ), 0.0, 1.0 );
  reflectedLight.indirectDiffuse += uWeaponLightColor * ( uWeaponLight.x * wlLevel * wlWrap ) * material.diffuseColor;
  // 高光：同一盏灯的 GGX，粗糙度抬到下限，金属件得到一片宽柔光
  PhysicalMaterial wlMaterial = material;
  wlMaterial.roughness = max( material.roughness, uWeaponLight.w );
  reflectedLight.indirectSpecular += uWeaponLightColor * ( uWeaponLight.y * PI * wlLevel * saturate( wlNdl ) )
    * BRDF_GGX( uWeaponLightDir, geometryViewDir, normal, wlMaterial );
}`;

const TOTAL_DIFFUSE_LINE = "vec3 totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;";

const CSM_SUN_LINE = "gCsmSunVisibility = CsmSunVisibility();";
// 枪受的阳光（武器补光组件 sun）乘在可见度上：只动太阳这一盏，枪口焰、簇状点光照旧
const EYE_SUN_LINE = "gCsmSunVisibility = ( uFirstPersonEyeSun > 0.5 ? uFirstPersonSunVisibility : CsmSunVisibility() ) * mix( 1.0, uWeaponSun, uWeaponLightOn );";

const SHADOW_BIAS_MATRIX = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0,
);

const SHADOW_FRAGMENT_GLSL = /* glsl */`
// Some material variants include <packing> after <common>.
float unpackRGBAToDepth(const in vec4 v);
uniform sampler2D uFirstPersonShadowMap;
uniform vec2 uFirstPersonShadowTexel;
uniform float uFirstPersonShadowEnabled;
uniform float uFirstPersonShadowBias;
uniform float uFirstPersonShadowStrength;
uniform float uFirstPersonShadowSoft;        // 1 = 软化路径：双线性 Poisson PCF + receiver-plane 偏置
uniform float uFirstPersonShadowRadius;      // 软化滤波半径（texel）
uniform float uFirstPersonShadowSoftBias;    // 软化路径的常数偏置；斜率交给平面偏置，所以比硬路径小
uniform float uFirstPersonShadowPlaneClamp;  // 平面偏置的梯度钳制：掠射角下导数会爆，不钳就是几十厘米的漏光
uniform vec4 uFirstPersonShadowPcss;         // depth span, angular radius / texel metres, search texels, minimum filter texels
uniform float uFirstPersonEyeSun;            // 1 = 太阳可见度取眼睛处那一个数（下一行），0 = 照旧逐像素采世界阴影图
uniform float uFirstPersonSunVisibility;     // 眼睛与真实握枪位置朝太阳的射线平均（CPU 每帧算、平滑过）
uniform vec4 uWeaponLight;                   // 武器补光：x 漫反射倍数, y 高光倍数, z 柔和衰减 wrap, w 高光粗糙度下限
uniform vec3 uWeaponLightColor;
uniform vec3 uWeaponLightDir;                // 镜头坐标（= 视空间）里指向灯的方向
uniform float uWeaponLightOn;                // 这只材质照不照（只照枪：非蒙皮网格）
uniform float uWeaponEnv;                    // 枪的环境光倍数（武器补光组件 ambient，1 = 不动）
uniform float uWeaponSun;                    // 枪受的阳光倍数（武器补光组件 sun，1 = 不动）
uniform vec4 uWeaponLightLevel;              // 当地亮度压缩：x ref, y gamma, z 保底, w 背阴加成（Data_Tuning_FirstPersonLighting.weaponLight）
varying vec4 vFirstPersonShadowCoord;

// 12 点 Poisson 盘，固定图案不转：转起来的噪点在近距离的手背上比锯齿更显眼。
const vec2 FIRST_PERSON_POISSON[12] = vec2[12](
  vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696,  0.457), vec2(-0.203,  0.621),
  vec2( 0.962, -0.195), vec2( 0.473, -0.480), vec2( 0.519,  0.767), vec2( 0.185, -0.893),
  vec2( 0.507,  0.064), vec2( 0.896,  0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598)
);

float FirstPersonPackedDepth(vec2 uv) {
  // MeshDepthMaterial uses the current three packing chunk. Reuse its inverse:
  // r185 stores the most significant byte in R, while the retired decoder read A.
  return unpackRGBAToDepth(texture2D(uFirstPersonShadowMap, uv));
}

float FirstPersonCompare(vec2 uv, vec3 receiver, vec2 planeGrad, float bias) {
  float depth = receiver.z + dot(planeGrad, uv - receiver.xy) - bias;
  return step(depth, FirstPersonPackedDepth(uv));
}

// 双线性 PCF：**先比较再插值**。插值深度再比较会在遮挡边缘算出一个不存在的中间深度，
// 边缘反而更脏；比较结果按小数权重混合才是硬件 PCF 的那种平滑。
float FirstPersonBilinearCompare(vec2 uv, vec3 receiver, vec2 planeGrad, float bias) {
  vec2 texel = uFirstPersonShadowTexel;
  vec2 grid = uv / texel - 0.5;
  vec2 f = fract(grid);
  vec2 base = (floor(grid) + 0.5) * texel;
  // Each of the four *actual texel centres* needs its own receiver-plane depth.
  // Correcting only the Poisson offset still leaves acne inside a bilinear tap.
  float a = FirstPersonCompare(base, receiver, planeGrad, bias);
  float b = FirstPersonCompare(base + vec2(texel.x, 0.0), receiver, planeGrad, bias);
  float c = FirstPersonCompare(base + vec2(0.0, texel.y), receiver, planeGrad, bias);
  float d = FirstPersonCompare(base + texel, receiver, planeGrad, bias);
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

float FirstPersonSelfShadow() {
  vec3 projected = vFirstPersonShadowCoord.xyz / max(vFirstPersonShadowCoord.w, 1e-5);
  // 导数在任何分支之前取：ES 3.00 只保证一致控制流里的 dFdx/dFdy 有定义。
  vec3 dpdx = dFdx(projected);
  vec3 dpdy = dFdy(projected);
  if (uFirstPersonShadowEnabled < 0.5) return 1.0;
  if (projected.x <= 0.0 || projected.x >= 1.0
      || projected.y <= 0.0 || projected.y >= 1.0
      || projected.z <= 0.0 || projected.z >= 1.0) return 1.0;
  // receiver-plane depth bias（Isidoro 2006）：用接收面在阴影图空间的深度梯度，
  // 给每个 tap 各自的参考深度，这样倾斜的手背不靠一个大常数偏置也不长 acne。
  float det = dpdx.x * dpdy.y - dpdx.y * dpdy.x;
  vec2 planeGrad = vec2(0.0);
  if (abs(det) > 1e-12) {
    planeGrad = vec2(dpdy.y * dpdx.z - dpdx.y * dpdy.z, dpdx.x * dpdy.z - dpdy.x * dpdx.z) / det;
    planeGrad = clamp(planeGrad, vec2(-uFirstPersonShadowPlaneClamp), vec2(uFirstPersonShadowPlaneClamp));
  }
  if (uFirstPersonShadowSoft < 0.5) {
    float lit = 0.0;
    for (int y = -1; y <= 1; y += 1) {
      for (int x = -1; x <= 1; x += 1) {
        vec2 uv = projected.xy + vec2(float(x), float(y)) * uFirstPersonShadowTexel;
        lit += FirstPersonBilinearCompare(uv, projected, planeGrad, uFirstPersonShadowBias);
      }
    }
    return mix(1.0, lit / 9.0, uFirstPersonShadowStrength);
  }
  // Directional-light PCSS: separation × source angular radius. Stable samples
  // preserve contact detail without introducing frame-varying noise on the hands.
  float blockerGap = 0.0;
  float blockers = 0.0;
  for (int i = 0; i < 8; i += 1) {
    vec2 offset = FIRST_PERSON_POISSON[i] * uFirstPersonShadowTexel * uFirstPersonShadowPcss.z;
    float gap = projected.z + dot(planeGrad, offset) - FirstPersonPackedDepth(projected.xy + offset);
    if (gap > uFirstPersonShadowSoftBias) {
      blockerGap += gap;
      blockers += 1.0;
    }
  }
  float separation = blockerGap / max(blockers, 1.0) * uFirstPersonShadowPcss.x;
  float radius = clamp(separation * uFirstPersonShadowPcss.y, uFirstPersonShadowPcss.w, uFirstPersonShadowRadius);
  vec2 scale = uFirstPersonShadowTexel * radius;
  float lit = 0.0;
  for (int i = 0; i < 12; i += 1) {
    vec2 offset = FIRST_PERSON_POISSON[i] * scale;
    lit += FirstPersonBilinearCompare(projected.xy + offset, projected, planeGrad, uFirstPersonShadowSoftBias);
  }
  return mix(1.0, lit / 12.0, uFirstPersonShadowStrength);
}
`;

/**
 * 复制一份材质，保留材质库已经装好的 AO/GI 编译钩子，但不把新阴影注入共享底材。
 *
 * **视模这一份不挂 SSR**，两个理由（2026-09 三个子系统合流时定的）：
 *  1. **它读的本来就是错的数**。手与枪走 `MarkForegroundPrepass`，在预通道里写的是
 *     一个常数 1 m 近景标签，不参与 SSR 追踪；`uSsrMap` 在这些像素上存的是**枪后面
 *     那块几何**算出来的反射。把它当成枪自己的 radiance 是纯粹的串味。
 *  2. **采样器预算**。这一份材质是全场最挤的一只：三方自带的六七个 + AO 1 + 探针 GI 3
 *     + SSR 1 + 簇状光 3 + 自阴影 1。ANGLE-D3D11 的 `MAX_TEXTURE_IMAGE_UNITS` 是 16，
 *     超了之后**程序链接失败**（日志只有一行 "texture image units count exceeds"），
 *     three 每帧照样 useProgram → 每帧一次 1282，而那一趟什么都不画 ——
 *     表现就是**开着探针 GI 时第一人称的手和枪整只不见**。
 *     ⚠️ 这是逼出来的取舍，不是 SSR 的设计意图：谁要把 SSR 还给视模，得先给这只材质
 *     腾出一个采样器槽（合并 ORM、簇表打包成一张、或探针 GI 的三张合并）。
 *     回归口：`Script_EditorTest` 的「自阴影软化可热切」那一条断言 `glError === 0`。
 *
 * 源也可能是视模这一份派生出来的：伤口变体（`Script_CharacterWounds` 对 `X_FirstPerson` 做的
 * `CloneShadedMaterial`）走注册表重挂补丁，自阴影钩子不在表里、被丢掉了，所以要再克隆一次。
 * 这种源已经没有 SSR，以前按「有 SSR 才重挂」判，掉进了只抄钩子那一支：钩子闭包认的是源材质，
 * `material.clone()` 又不抄自定义 defines（MeshStandardMaterial.copy 把它重置成 STANDARD），
 * 第一次取键缺 `CSM_CONTACT` / `USE_MATERIAL_SKIN` 那一串，与渲染管线 §18.2 ③ 同一类孪生。
 */
function CloneOwnedMaterial(material) {
  const clone = CloneMaterialBase(material);
  clone.name = `${(material.name || material.type).replace(/_FirstPerson$/, "")}_FirstPerson`;
  if (material.defines) clone.defines = Object.assign({}, clone.defines, material.defines);
  clone.onBeforeCompile = material.onBeforeCompile;
  clone.customProgramCacheKey = material.customProgramCacheKey;
  clone.userData = { ...(material.userData || {}) };
  // 装过注册表的材质：照抄它的补丁表，摘掉 SSR 并把前景假深度 GTAO/GTSO 换成轻量接触输入。
  // 旧写法按间接光那一套重建整张表，顺手把材质着色与国军军装换色/布纹补丁也丢了（2026-09-27 查到）。
  const ssaoUniforms = clone.userData.ssaoUniforms || null;
  const sourcePatches = PatchesOf(material);
  if (sourcePatches) {
    clone.userData.ssrUniforms = null;
    const nextPatches = [];
    for (const patch of sourcePatches) {
      if (patch.key === SSR_PATCH_KEY) continue;
      if (patch.key === AO_PATCH_KEY && ssaoUniforms) {
        const fgPatch = MakeForegroundContactPatch(ssaoUniforms);
        if (fgPatch) nextPatches.push(fgPatch);
        continue;
      }
      nextPatches.push(patch);
    }
    ApplyPatches(clone, nextPatches);
  } else if (clone.userData.indirectLightingInjected && clone.userData.ssrUniforms) {
    clone.userData.ssrUniforms = null;
    const basePatches = IndirectLightingPatches({
      // ORM 三合一的描述子是纯 JSON，material.clone() 的 userData 深拷能原样带过来；
      // 这里必须一并传，否则视模那份材质会丢掉金属度与材质自带遮蔽（它的
      // metalnessMap / aoMap 已经在底材上被摘掉了，补丁是唯一的读取路径）。
      orm: clone.userData.ormUniforms || null,
      ssao: ssaoUniforms,
      gi: clone.userData.giUniforms || null,
      ssr: null,
    });
    ApplyPatches(clone, basePatches.map((patch) => (
      patch.key === AO_PATCH_KEY && ssaoUniforms ? MakeForegroundContactPatch(ssaoUniforms) : patch
    )));
  }
  return clone;
}

export class FirstPersonSelfShadow {
  /**
   * @param {object} [options]
   * @param {number} [options.size=1024]        基础过滤路径的阴影图边长
   * @param {number} [options.extent=1.35]      正交相机半幅面（米）
   * @param {boolean} [options.soft=false]      软化路径：2048 图 + 接触硬化 PCSS。
   *                                            画质装配按数据表选默认值，设置面板可热切。
   * @param {number} [options.softSize=2048]    软化路径的阴影图边长
   * @param {number} [options.softRadius=0.006] 软化滤波半径（米）；按当前 texel 换算成 uniform
   * @param {boolean} [options.eyeSun=true]     太阳可见度在眼睛处取（见文件头 2026-11-02 一段）
   * @param {(origin: THREE.Vector3, direction: THREE.Vector3, maxDistance: number) => boolean} [options.sunBlocked]
   *                                            朝太阳的一条射线被挡住没有（Script_Main 接物理世界）；没有就当照得到
   */
  constructor(renderer, scene, camera, root, { size = 1024, extent = FIRST_PERSON_LIGHTING.shadow.extent,
    soft = false, softSize = FIRST_PERSON_LIGHTING.shadow.softSize, softRadius = FIRST_PERSON_LIGHTING.shadow.maxRadiusM,
    eyeSun = true, sunBlocked = null } = {}) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.root = root;
    this.hardSize = Math.max(256, Math.min(2048, Math.round(size) || 1024));
    this.softSize = Math.max(512, Math.min(4096, Math.round(softSize) || FIRST_PERSON_LIGHTING.shadow.softSize));
    this.softRadius = Math.max(0.001, Number(softRadius) || FIRST_PERSON_LIGHTING.shadow.maxRadiusM);
    this.soft = !!soft;
    this.size = this.soft ? this.softSize : this.hardSize;
    this.extent = Math.max(0.8, Number(extent) || FIRST_PERSON_LIGHTING.shadow.extent);
    this.enabled = false;
    this.renderedFrames = 0;

    this.uniforms = {
      map: { value: null },
      texel: { value: new THREE.Vector2(1 / this.size, 1 / this.size) },
      enabled: { value: 0 },
      bias: { value: 0 },
      strength: { value: FIRST_PERSON_LIGHTING.shadow.strength },
      matrix: { value: new THREE.Matrix4() },
      // 软化路径。soft 是 uniform 而不是 define：切换不重编译整棵视模材质。
      soft: { value: this.soft ? 1 : 0 },
      radius: { value: 1 },
      // 常数偏置只兜住 packed depth 的量化误差；斜率由 receiver-plane 偏置接管
      softBias: { value: 0 },
      // 梯度钳在 1.0：5 texel 的 tap 在 2048 图上最多带 ~1.5 cm 的平面偏置
      planeClamp: { value: FIRST_PERSON_LIGHTING.shadow.planeClamp },
      pcss: { value: new THREE.Vector4() },
      normalBias: { value: 0 },
      sunDirection: { value: new THREE.Vector3(0, 1, 0) },
      // 眼睛处的太阳可见度。eyeSun 也是 uniform 不是 define：面板热切不重编译。
      eyeSun: { value: 0 },
      sunVisibility: { value: 1 },
      // 武器补光（环境系统「武器补光」组件 → SetWeaponLight；画质面板关掉 = 0）
      weaponLight: { value: new THREE.Vector4(0, 0, 0.5, 0.55) },
      weaponLightColor: { value: new THREE.Color(1, 1, 1) },
      weaponLightDir: { value: new THREE.Vector3(-0.25, 0.35, 0.9).normalize() },
      weaponLightLevel: { value: new THREE.Vector4(0.3, 0.35, 0.25, 3.5) },
      weaponEnv: { value: 1 },
      weaponSun: { value: 1 },
    };
    this.weaponLightValues = null;
    this.weaponLightWanted = true;
    this.eyeSunWanted = eyeSun !== false;
    this.sunBlocked = typeof sunBlocked === "function" ? sunBlocked : null;
    this.eyeSunRaw = 1;
    this._sunOrigin = new THREE.Vector3();
    this._sunRay = new THREE.Vector3();

    this.target = null;
    this._BuildTarget(this.size);

    // 深度趟的空壳场景：每帧临时把 `this.root` 借进 children（不改它的 parent），
    // 见 Render 里那一大段。矩阵由主循环的 scene.updateMatrixWorld 负责，这里关掉自动更新。
    this._depthScene = new THREE.Scene();
    this._depthScene.name = "FirstPersonSelfShadowDepthScene";
    this._depthScene.matrixWorldAutoUpdate = false;

    this.depthMaterial = new THREE.MeshDepthMaterial({
      depthPacking: THREE.RGBADepthPacking,
      side: THREE.FrontSide,
      blending: THREE.NoBlending,
    });
    this.depthMaterial.name = "FirstPersonSelfShadowDepthMaterial";
    // 手臂（蒙皮）与枪（普通网格）共用一只覆盖材质时，这一趟每帧要翻两次程序（getProgram）：蒙皮件一份、
    // 普通件一份（Script_OverrideVariants 抬头）。MeshDepthMaterial 没有自定义 uniform，直接 clone。
    this.depthVariants = new OverrideVariants(this.depthMaterial, (base) => base.clone());

    const e = this.extent;
    this.shadowCamera = new THREE.OrthographicCamera(-e, e, e, -e, 0.02, 6.0);
    this.shadowCamera.layers.set(FIRST_PERSON_SHADOW_LAYER);
    this.shadowCamera.matrixWorldAutoUpdate = true;
    const depthSpan = this.shadowCamera.far - this.shadowCamera.near;
    this.uniforms.bias.value = FIRST_PERSON_LIGHTING.shadow.hardBiasM / depthSpan;
    this.uniforms.softBias.value = FIRST_PERSON_LIGHTING.shadow.softBiasM / depthSpan;
    this.uniforms.pcss.value.x = depthSpan;
    this._UpdateRadius();
    this.camera.layers.enable(FIRST_PERSON_SHADOW_LAYER);

    this.ownedBySource = new WeakMap();
    this.ownedMaterials = new Set();
    this.patchedMaterials = new WeakSet();
    this.meshes = [];
    this.casters = [];
    this._center = new THREE.Vector3();
    this._origin = new THREE.Vector3();
    this._forward = new THREE.Vector3();
    this._sunDirection = new THREE.Vector3();
    this._quaternion = new THREE.Quaternion();
    this._clearColor = new THREE.Color();
    this._hidden = [];
    this._overrideStates = [];
    this._overrideTouched = new Set();   // 见 Render 里的去重注释
    this.Sync();
  }

  _BuildTarget(size) {
    if (this.target) this.target.dispose();
    this.size = size;
    this.target = new THREE.WebGLRenderTarget(size, size, {
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
    });
    this.target.texture.name = "FirstPersonSelfShadowDepth";
    this.target.texture.colorSpace = THREE.NoColorSpace;
    this.uniforms.map.value = this.target.texture;
    this.uniforms.texel.value.set(1 / size, 1 / size);
    this._UpdateRadius();
  }

  /** 软化滤波半径按米给，换算成当前图的 texel 数（图换尺寸时半径不变）。 */
  _UpdateRadius() {
    const texelMeters = (2 * this.extent) / this.size;
    this.uniforms.radius.value = this.softRadius / texelMeters;
    const S = FIRST_PERSON_LIGHTING.shadow;
    this.uniforms.pcss.value.y = S.lightAngularRadius / texelMeters;
    this.uniforms.pcss.value.z = S.blockerSearchM / texelMeters;
    this.uniforms.pcss.value.w = Math.min(S.minRadiusTexels, this.uniforms.radius.value);
    this.uniforms.normalBias.value = S.normalBiasTexels * texelMeters;
  }

  /**
   * 软化路径热切：换 2048 靶 + 着色器走双线性 Poisson / receiver-plane 分支。
   * 只动 uniform 与靶，不动 cache key，所以不触发视模材质重编译。
   */
  SetSoft(on) {
    const next = !!on;
    const size = next ? this.softSize : this.hardSize;
    this.soft = next;
    this.uniforms.soft.value = next ? 1 : 0;
    if (size !== this.size) this._BuildTarget(size);
    return this.soft;
  }

  _Owned(material) {
    if (!material || !material.isMeshStandardMaterial) return material;
    if (this.patchedMaterials.has(material)) return material;
    let owned = this.ownedBySource.get(material);
    if (!owned) {
      owned = CloneOwnedMaterial(material);
      this.ownedBySource.set(material, owned);
      this.ownedMaterials.add(owned);
      this._PatchMaterial(owned);
    }
    return owned;
  }

  _PatchMaterial(material) {
    if (!material || this.patchedMaterials.has(material)) return;
    const previousCompile = material.onBeforeCompile;
    const previousKey = material.customProgramCacheKey;
    const uniforms = this.uniforms;
    // 每只材质自己一份「照不照」：Sync 按网格定（枪 = 非蒙皮网格），手臂袖子不照，否则本来就亮的手会过曝
    // 一定新建：克隆来的 userData 是浅拷，沿用就会和源材质共用一份开关
    const weaponLightOn = material.userData.weaponLightOn = { value: 0 };
    material.onBeforeCompile = function FirstPersonShadowCompile(shader, activeRenderer) {
      previousCompile.call(this, shader, activeRenderer);
      shader.uniforms.uFirstPersonShadowMap = uniforms.map;
      shader.uniforms.uFirstPersonShadowTexel = uniforms.texel;
      shader.uniforms.uFirstPersonShadowEnabled = uniforms.enabled;
      shader.uniforms.uFirstPersonShadowBias = uniforms.bias;
      shader.uniforms.uFirstPersonShadowStrength = uniforms.strength;
      shader.uniforms.uFirstPersonShadowMatrix = uniforms.matrix;
      shader.uniforms.uFirstPersonShadowSoft = uniforms.soft;
      shader.uniforms.uFirstPersonShadowRadius = uniforms.radius;
      shader.uniforms.uFirstPersonShadowSoftBias = uniforms.softBias;
      shader.uniforms.uFirstPersonShadowPlaneClamp = uniforms.planeClamp;
      shader.uniforms.uFirstPersonShadowPcss = uniforms.pcss;
      shader.uniforms.uFirstPersonShadowNormalBias = uniforms.normalBias;
      shader.uniforms.uFirstPersonShadowSunDirection = uniforms.sunDirection;
      shader.uniforms.uFirstPersonEyeSun = uniforms.eyeSun;
      shader.uniforms.uFirstPersonSunVisibility = uniforms.sunVisibility;
      shader.uniforms.uWeaponLight = uniforms.weaponLight;
      shader.uniforms.uWeaponLightColor = uniforms.weaponLightColor;
      shader.uniforms.uWeaponLightDir = uniforms.weaponLightDir;
      shader.uniforms.uWeaponLightOn = weaponLightOn;
      shader.uniforms.uWeaponLightLevel = uniforms.weaponLightLevel;
      shader.uniforms.uWeaponEnv = uniforms.weaponEnv;
      shader.uniforms.uWeaponSun = uniforms.weaponSun;
      // 太阳可见度换成眼睛处那个数：把 lights_fragment_begin 就地展开、只换级联那一行。
      // 注册表补丁（簇状光循环等）挂在这个 include **之后**，previousCompile 已经插好，展开不碰它们。
      const lightsBegin = THREE.ShaderChunk.lights_fragment_begin;
      if (lightsBegin.includes(CSM_SUN_LINE) && shader.fragmentShader.includes("#include <lights_fragment_begin>")) {
        shader.fragmentShader = shader.fragmentShader.replace("#include <lights_fragment_begin>",
          () => lightsBegin.replace(CSM_SUN_LINE, EYE_SUN_LINE));
      }
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>
        uniform mat4 uFirstPersonShadowMatrix;
        uniform float uFirstPersonShadowNormalBias;
        uniform vec3 uFirstPersonShadowSunDirection;
        varying vec4 vFirstPersonShadowCoord;`)
        .replace("#include <project_vertex>", `#include <project_vertex>
        {
          vec4 firstPersonShadowWorld = vec4(transformed, 1.0);
          #ifdef USE_BATCHING
            firstPersonShadowWorld = batchingMatrix * firstPersonShadowWorld;
          #endif
          #ifdef USE_INSTANCING
            firstPersonShadowWorld = instanceMatrix * firstPersonShadowWorld;
          #endif
          firstPersonShadowWorld = modelMatrix * firstPersonShadowWorld;
          // Slope-scaled normal offset follows the map's world texel footprint.
          // This prevents curved high-poly surfaces from shadowing their own ribs.
          vec3 firstPersonNormal = inverseTransformDirection(transformedNormal, viewMatrix);
          float firstPersonNdl = dot(firstPersonNormal, uFirstPersonShadowSunDirection);
          float firstPersonSlope = sqrt(max(0.0, 1.0 - firstPersonNdl * firstPersonNdl));
          firstPersonNormal *= firstPersonNdl < 0.0 ? -1.0 : 1.0;
          firstPersonShadowWorld.xyz += firstPersonNormal * (uFirstPersonShadowNormalBias * firstPersonSlope);
          vFirstPersonShadowCoord = uFirstPersonShadowMatrix * firstPersonShadowWorld;
        }`);
      const packing = shader.fragmentShader.includes("#include <packing>") ? "" : "#include <packing>";
      const hasTotalDiffuse = shader.fragmentShader.includes(TOTAL_DIFFUSE_LINE);
      shader.fragmentShader = shader.fragmentShader
        .replace("#include <common>", `#include <common>
${packing}
${SHADOW_FRAGMENT_GLSL}`)
        .replace("#include <lights_fragment_end>", `#include <lights_fragment_end>
${WEAPON_ENV_SCALE_GLSL}${hasTotalDiffuse ? "" : `\n${WEAPON_LIGHT_ADD_GLSL}`}`)
        .replace("#include <aomap_fragment>", `#include <aomap_fragment>
        {
          float firstPersonShadow = FirstPersonSelfShadow();
          reflectedLight.directDiffuse *= firstPersonShadow;
          reflectedLight.directSpecular *= firstPersonShadow;
        }`);
      if (hasTotalDiffuse) {
        shader.fragmentShader = shader.fragmentShader.replace(TOTAL_DIFFUSE_LINE,
          `${WEAPON_LIGHT_ADD_GLSL}\n${TOTAL_DIFFUSE_LINE}`);
      }
    };
    material.customProgramCacheKey = function FirstPersonShadowCacheKey() {
      return `${previousKey.call(this)}|firstPersonSelfShadow6`;
    };
    material.userData.firstPersonSelfShadow = true;
    // **不要在这里动 allowOverride**。预通道归属由 Script_Post.MarkForegroundPrepass
    // 决定（不透明件要吃覆盖材质才写得出真法线），clone() 已经把源材质那一位抄过来了。
    // 以前这里写死 false，等于把视图模型偷偷踢出覆盖材质，法线视图里就是一团噪声。
    material.needsUpdate = true;
    this.patchedMaterials.add(material);
  }

  /** Equip 会重建枪械树；逐帧轻量同步让新网格自动进入同一条隔离路径。 */
  Sync() {
    this.meshes.length = 0;
    this.casters.length = 0;
    if (!this.root) return;
    this.root.traverse((object) => {
      if (!object.isMesh || !object.material) return;
      const list = Array.isArray(object.material) ? object.material : [object.material];
      if (!list.some((material) => material?.isMeshStandardMaterial)) return;
      const owned = list.map((material) => this._Owned(material));
      object.material = Array.isArray(object.material) ? owned : owned[0];
      for (const material of owned) if (material?.userData?.weaponLightOn) material.userData.weaponLightOn.value = object.isSkinnedMesh ? 0 : 1;
      object.layers.set(FIRST_PERSON_SHADOW_LAYER);
      // 战场太阳阴影仍不得收这棵压缩几何；本系统的深度 pass 不读 castShadow。
      object.castShadow = false;
      this.meshes.push(object);
      const opaque = owned.every((material) => !material?.transparent && (material?.opacity ?? 1) >= 1);
      if (opaque && !object.userData?.debris) this.casters.push(object);
    });
  }

  /**
   * 提交编译之前调（Script_Main.CompileAsRendered / WarmupShaders）：视模材质要到 Render 里 Sync 才换成
   * 自阴影那一份，换枪、挂伤口变体之后到下一次出画之间网格上挂的还是源材质，这时 compile 编到的是
   * 用不上的孪生（键只差 `ssr1` / `firstPersonSelfShadow3`），真用的那份在出画时现编（渲染管线 §18.11）。
   * 关着时出画不换，这里也不换。
   */
  SyncForCompile() {
    if (this.enabled) this.Sync();
  }

  SetEnabled(on) {
    this.enabled = !!on;
    this.uniforms.enabled.value = this.enabled ? 1 : 0;
    // 自阴影关掉（或阴影总闸关）时这一趟不跑、眼睛处的数也不再更新：视模材质退回逐像素采级联
    this.uniforms.eyeSun.value = this.enabled && this.eyeSunWanted ? 1 : 0;
    return this.enabled;
  }

  /**
   * 武器补光的强度（环境系统「武器补光」组件：fill / spec 倍数、color #rrggbb、ambient 枪的环境光 / sun 枪受的阳光倍数）。null = 关。
   * 形状（方向、柔和衰减、高光粗糙度下限）在 Data_Tuning_FirstPersonLighting.weaponLight。
   */
  SetWeaponLight(values) {
    this.weaponLightValues = values || null;
    const v = values || {}, W = FIRST_PERSON_LIGHTING.weaponLight, on = this.weaponLightWanted ? 1 : 0;
    this.uniforms.weaponLight.value.set(on * Math.max(0, Number(v.fill) || 0), on * Math.max(0, Number(v.spec) || 0), W.wrap, W.minRoughness);
    if (typeof v.color === "string") this.uniforms.weaponLightColor.value.set(v.color);
    const Scale = (x) => (on && x != null && Number.isFinite(Number(x)) ? Math.max(0, Number(x)) : 1);
    this.uniforms.weaponEnv.value = Scale(v.ambient);
    this.uniforms.weaponSun.value = Scale(v.sun);
    this.uniforms.weaponLightDir.value.fromArray(W.direction).normalize();
    this.uniforms.weaponLightLevel.value.set(W.levelRef, W.levelGamma, W.levelFloor, W.shadeBoost);
  }

  /** 画质面板「第一人称：武器补光」：关掉 = 强度归零（不重编译）。 */
  SetWeaponLightEnabled(on) {
    this.weaponLightWanted = on !== false;
    this.SetWeaponLight(this.weaponLightValues);
    return this.weaponLightWanted;
  }

  /** 画质面板「第一人称：眼睛处取阳光」：只翻 uniform，不重编译。 */
  SetEyeSun(on) {
    this.eyeSunWanted = on !== false;
    this.uniforms.eyeSun.value = this.enabled && this.eyeSunWanted ? 1 : 0;
    return this.eyeSunWanted;
  }

  /**
   * 眼睛处的太阳可见度：相机局部的几个取样点（真实握枪尺寸）各朝太阳打一条射线，
   * 没被挡的比例按时间常数平滑。每帧 3 条射线，在主颜色 pass 之前由 Render 调。
   */
  UpdateEyeSun(sunDirection, dt) {
    if (!this.eyeSunWanted) return this.uniforms.sunVisibility.value;
    const S = FIRST_PERSON_LIGHTING.sun;
    let lit = 1;
    if (this.sunBlocked && sunDirection) {
      this._sunRay.copy(sunDirection);
      if (this._sunRay.lengthSq() > 1e-8 && this._sunRay.y > -0.05) {
        this._sunRay.normalize();
        this.camera.updateWorldMatrix(true, false);
        let open = 0;
        for (const p of S.samples) {
          this._sunOrigin.set(p[0], p[1], p[2]).applyMatrix4(this.camera.matrixWorld);
          if (!this.sunBlocked(this._sunOrigin, this._sunRay, S.maxDistance)) open += 1;
        }
        lit = open / S.samples.length;
      }
    }
    this.eyeSunRaw = lit;
    const step = Math.max(0, Number(dt) || 0);
    const k = S.smoothS > 0 ? 1 - Math.exp(-step / S.smoothS) : 1;
    // 第一次没有历史可平滑：直接落到当前值
    const current = this.uniforms.sunVisibility.value;
    this.uniforms.sunVisibility.value = this._eyeSunPrimed ? current + (lit - current) * k : lit;
    this._eyeSunPrimed = true;
    return this.uniforms.sunVisibility.value;
  }

  _FitCamera(sunDirection) {
    this.root.getWorldPosition(this._origin);
    this.root.getWorldQuaternion(this._quaternion);
    this._forward.set(0, 0, -1).applyQuaternion(this._quaternion).normalize();
    this._center.copy(this._origin).addScaledVector(this._forward, 0.58);
    this._sunDirection.copy(sunDirection || { x: 0.45, y: 0.75, z: 0.35 });
    if (this._sunDirection.lengthSq() < 1e-6) this._sunDirection.set(0.45, 0.75, 0.35);
    this._sunDirection.normalize();
    this.uniforms.sunDirection.value.copy(this._sunDirection);
    this.shadowCamera.position.copy(this._center).addScaledVector(this._sunDirection, 2.8);
    this.shadowCamera.up.set(0, 1, 0);
    if (Math.abs(this._sunDirection.y) > 0.98) this.shadowCamera.up.set(0, 0, 1);
    this.shadowCamera.lookAt(this._center);
    this.shadowCamera.updateMatrixWorld(true);
    this.uniforms.matrix.value.copy(SHADOW_BIAS_MATRIX)
      .multiply(this.shadowCamera.projectionMatrix)
      .multiply(this.shadowCamera.matrixWorldInverse);
  }

  Render(sunDirection, dt = 0) {
    if (!this.enabled) return false;
    this.UpdateEyeSun(sunDirection, dt);
    if (!this.root?.visible) return false;
    this.Sync();
    if (!this.casters.length) return false;
    this._FitCamera(sunDirection);

    const renderer = this.renderer;
    const previousTarget = renderer.getRenderTarget();
    const previousClearAlpha = renderer.getClearAlpha();
    renderer.getClearColor(this._clearColor);
    this._hidden.length = 0;
    this._overrideStates.length = 0;
    this._overrideTouched.clear();

    const casterSet = new Set(this.casters);
    for (const mesh of this.meshes) {
      if (!casterSet.has(mesh) && mesh.visible) {
        this._hidden.push(mesh);
        mesh.visible = false;
      }
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material) continue;
        // 一份材质挂在好几个网格上是常态（枪身与刺刀共用钢）。不去重的话第二次
        // push 记下的是**已经被自己改成 true 的值**，还原时最后一次写回把它永久
        // 留在 true 上 —— 视图模型的预通道口径于是被这一趟悄悄改掉了。
        if (this._overrideTouched.has(material)) continue;
        this._overrideTouched.add(material);
        this._overrideStates.push([material, material.allowOverride]);
        material.allowOverride = true;
      }
    }

    // 【2026-09-08】**这一趟只提交视模那棵子树，不再提交整个 scene。**
    //
    // 原来是 `renderer.render(this.scene, shadowCamera)`：画出来的确实只有两件
    // （相机只看 FIRST_PERSON_SHADOW_LAYER），但 three 的 projectObject 是**先递归、
    // 后按层判**，所以第一关车厢里那四千多个节点每帧照样被走一遍；再加上原来那句
    // 为了稳住光照哈希而做的 `scene.traverse` 又是一遍。第一关三机位实测这一段
    // 的 CPU 提交是 1.3—3.4 ms/帧（**只有 2—8 个 draw call**），全花在两趟遍历上。
    //
    // 换成一只**空壳 Scene**（`_depthScene`）而不是直接把 `this.root` 当 scene 传：
    // r185 的 `renderObjects` 里那一句是
    // `const overrideMaterial = scene.isScene === true ? scene.overrideMaterial : null;`
    // —— 传裸 Object3D 时覆盖材质会被**静默忽略**，深度图上写的就成了视模自己的
    // PBR 颜色，手和枪上的自阴影随之整片走样（逐像素比对里就是画面下方那两格）。
    // 空壳只借用 children 数组，不改 `root.parent`，`matrixWorldAutoUpdate = false`
    // 让它不再重算矩阵（主循环的 `scene.updateMatrixWorld()` 已经算过）。
    //
    // 好处照旧：`renderStates` / `renderLists` 按传进去的对象取，**主场景那份光照
    // 状态根本不被这一趟碰到** —— 「同一个 scene 的 lights.state.version 每帧被顶
    // 两次、全场材质每 pass 重走 getProgram」那条老账因此从根上消失，不用再给全场
    // 的灯挂层（EnableShadowLayerOnLight 已删）。空壳里没有灯，`shadowMap.render`
    // 自己在 lights.length === 0 时早退，战场阴影图不会被搬到这一趟来烘
    //（原来那句 needsUpdate 的保险仍留着）。
    const shadowMap = renderer.shadowMap;
    const previousShadowNeedsUpdate = shadowMap.needsUpdate;
    const depthScene = this._depthScene;
    depthScene.children.length = 0;
    depthScene.children.push(this.root);   // 借用不接管：this.root.parent 仍是相机
    depthScene.fog = this.scene.fog || null;
    depthScene.overrideMaterial = this.depthMaterial;
    try {
      shadowMap.needsUpdate = false;
      renderer.setRenderTarget(this.target);
      renderer.setClearColor(0xffffff, 1);
      renderer.clear(true, true, true);
      this.depthVariants.Run(renderer, () => renderer.render(depthScene, this.shadowCamera));
      this.renderedFrames += 1;
    } finally {
      shadowMap.needsUpdate = previousShadowNeedsUpdate;
      depthScene.overrideMaterial = null;
      depthScene.children.length = 0;
      for (const [material, allowOverride] of this._overrideStates) material.allowOverride = allowOverride;
      for (const mesh of this._hidden) mesh.visible = true;
      renderer.setRenderTarget(previousTarget);
      renderer.setClearColor(this._clearColor, previousClearAlpha);
    }
    return true;
  }

  /** 浏览器回归只在显式调用时读一次，正式帧绝不制造 GPU 同步点。 */
  AuditDepth() {
    const bytes = new Uint8Array(this.size * this.size * 4);
    this.renderer.readRenderTargetPixels(this.target, 0, 0, this.size, this.size, bytes);
    let nonClear = 0;
    for (let i = 0; i < bytes.length; i += 4) {
      if (bytes[i] < 250 || bytes[i + 1] < 250 || bytes[i + 2] < 250) nonClear += 1;
    }
    return { size: this.size, nonClear };
  }

  Status() {
    const isolated = this.meshes.every((mesh) => mesh.layers.isEnabled(FIRST_PERSON_SHADOW_LAYER)
      && !mesh.layers.isEnabled(0));
    return {
      enabled: this.enabled,
      size: this.size,
      soft: this.soft,
      radiusTexels: this.uniforms.radius.value,
      renderedFrames: this.renderedFrames,
      meshes: this.meshes.length,
      casters: this.casters.length,
      materials: this.ownedMaterials.size,
      isolated,
      worldCasterLeak: this.meshes.some((mesh) => mesh.castShadow),
      eyeSun: this.uniforms.eyeSun.value > 0.5,
      sunVisibility: this.uniforms.sunVisibility.value,
      sunVisibilityRaw: this.eyeSunRaw,
      weaponLight: this.uniforms.weaponLight.value.toArray(),
      weaponEnv: this.uniforms.weaponEnv.value,
      weaponSun: this.uniforms.weaponSun.value,
      weaponLightMaterials: [...this.ownedMaterials].filter((m) => m.userData?.weaponLightOn?.value > 0).length,
    };
  }

  Dispose() {
    this.SetEnabled(false);
    this.target.dispose();
    this.depthVariants.Dispose();
    this.depthMaterial.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    this.ownedMaterials.clear();
  }
}

export default FirstPersonSelfShadow;
