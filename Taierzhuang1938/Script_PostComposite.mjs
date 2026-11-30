// 《台儿庄：血战滕县》合成 pass：一趟把「画面质感」全部做完。
//
// 顺序不许乱（错一条画面立刻塑料）：
//   色差 → +泛光/拖影 → 雾 → 镜头进光 → 曝光 → tonemap → LUT 调色 → 镜头效果 → sRGB
// 三条铁律：AO 只压间接光（在材质里）、泛光在 tonemap 之前（在 Bloom pass）、
// **sRGB 编码在最后一 pass**（就是这里的 EncodeOutput）。
//
// 运动模糊与景深 2026-09 已经搬成独立 pass（`Script_PostMotionBlur` / `Script_PostDof`，
// 排在 taa 之后、bloom 之前）；这里那两段只剩壳与 uniform，见各自的抬头注释。
//
// ## 2026-09 帧图重构：GLSL 拆成分段函数
// 每一段是一个独立函数 + 一组独立 uniform + 一个 `SEGMENT` 锚点注释。
// 后续代理**只替换自己那一段**，不要在 main() 里插代码：
//
//   SEGMENT motion-blur      MotionBlur()            ← **已搬走**，只剩色差的通道偏移
//   SEGMENT depth-of-field   DepthOfField()          ← **已搬走**，空壳 + 保留 uniform
//   SEGMENT fog              ApplyFog()              ← froxel 体积雾 / 物理大气代理
//   SEGMENT exposure         ApplyExposureTonemap()  ← 自动曝光 / AgX / 别的 tonemap
//   SEGMENT color-grade      ColorGrade()            ← 3D LUT 代理
//   SEGMENT lens             LensEffects()           ← 镜头光晕 / 脏污 / 暗角
//   SEGMENT encode           EncodeOutput()          ← 输出色彩空间 / 抖动
//
// 本次重构**没有改任何一个算式**：分段只是把 main() 里原来的顺序写法搬进函数，
// 逐比特结果与重构前相同（回归口：探针页三档 ldr 靶逐像素比对）。
//
// ## 曝光接口（2026-09 起**生产者已接上**：Script_PostExposure 的直方图自动曝光）
//   · **曝光** `uExposure`（float）× `uExposureTex`（1×1 靶）。自动曝光关着时
//     那张是纯白 1×1，乘出来精确等于 1.0；手调偏移仍走 uExposure。
//     出厂绑一张纯白 1×1，乘出来精确等于 1.0，不改一个比特。
//
// ## 雾这一段现在有三个生产者（2026-09 三个并行子系统汇合，口径见 ApplyFog）
//   · **B3 froxel 体积雾** —— `uFogScatter`（全分辨率，rgb = 沿视线累积的**绝对散射
//     亮度**，a = 透过率）+ `uFogSource`（0 = 用内联的解析式自算，1 = 读那张图）。
//     `uFogSource` **只有一个仲裁点**：`VolumetricsPass.Prepare` 关时归零、
//     `RenderApply` 真的产出图之后置 1。别的模块一个字都不许写它。
//   · **B4 物理大气** —— `AERIAL_PERSPECTIVE_GLSL`。出厂只供**雾色**不接管消光
//     （`uAtmoAerialMode = 0`，用户定论「先别动雾」）。两条雾路都要它：解析路混进
//     `fogCol`，体积路换远段散射色。
//   · **取样接口** —— `VOLUMETRIC_SAMPLE_GLSL` 的 `VolumetricFarTransmittance(uv)`：
//     froxel 只铺到 `uVolumetricFar`，远段归大气，这个函数给的是两段的分界透过率。

import { HIT_DISORIENTATION } from "./Data_Tuning_Player.mjs";
import { OPENING_PERCEPTION } from "./Data_Tuning_FirstLevel.mjs";
import { EYELID_GLSL, LidShapeArray, LidSoftArray, LidLightArray, AfterimageArrays } from "./Script_EyelidMask.mjs";
import * as THREE from "three";
import { MakeFullscreenMaterial, MakeRenderTarget, GLSL_COMMON } from "./Script_PostCommon.mjs";
// 物理大气（子系统 B4）：ApplyFog 段里的大气透视那几行用它。
import { AERIAL_PERSPECTIVE_GLSL, BindAtmosphereUniforms } from "./Script_Atmosphere.mjs";
// froxel 体积雾（子系统 B3）：ApplyFog 要 VolumetricFarTransmittance(uv) 才知道
// 「这条视线上有多少雾是 froxel 铺不到的远段」—— 远段换色靠它分权重。
import { VOLUMETRIC_SAMPLE_GLSL, BindVolumetricUniforms } from "./Script_PostVolumetrics.mjs";
// 2026-09 相机曝光轮（子系统 B6a）：tonemap 曲线、3D LUT、相机数值表。
import { TONEMAP_GLSL } from "./Script_PostExposure.mjs";
import { LUT_GLSL, FILM_LOOK_GLSL, FilmLookIndex, GradeLutCache, GradeFromUniforms } from "./Script_PostGrade.mjs";
import { LENS_FLARE, OUTPUT, LUT as LUT_TUNING, GRADE_DEFAULTS, LOCAL_TONEMAP, FILM_OPTICS } from "./Data_Tuning_Camera.mjs";

// ## 2026-09 相机曝光轮：四段换了实现，接口与默认值一个都没动
//   · SEGMENT exposure —— `uExposureTex` 的**生产者接上了**（Script_PostExposure
//     的直方图自动曝光）；同一段里多了「镜头进光」（光晕 + 脏污，HDR 域、
//     tonemap 之前）与 `uTonemap`（0 = ACES Hill，1 = AgX）。
//   · SEGMENT color-grade —— 改成查 3D LUT（`uLut` / `uLutAmount`）。
//     `uLutAmount = 0` 时走原来那套算式，逐比特不变；LUT 是**同一套数学**
//     在 JS 里烘出来的（Script_PostGrade），两条路差 ≤ 1/255。
//   · SEGMENT lens —— 受伤/暗角/黑场；颗粒在最终送屏（光晕不在这一段：
//     它必须在 tonemap 之前，见 SEGMENT exposure 的抬头）。
//   · SEGMENT encode —— 多一位 `uDither`（三角分布抖动，出厂 0）。
// **关掉 autoExposure / lut / lensFlare 三位之后，这一 pass 逐比特等于重构前。**

const FRAG_COMPOSITE = /* glsl */`
uniform sampler2D uHdr;
uniform sampler2D uBloom;
uniform sampler2D uGod;
uniform sampler2D uNormalDepth;
uniform vec2 uResolution;
uniform float uFrame;
uniform vec2 uProjScale;
uniform mat4 uInvProjection;
uniform mat4 uInvView;
uniform mat4 uPrevViewProjection;

// --- SEGMENT motion-blur ----------------------------------------------------
uniform float uMotionScale;
// 色差与运动模糊**共用同一趟圆盘采样**（分开就要再来一趟全分辨率取样）。
// 所以 uAberration 的声明在这里，语义上归 LensEffects 那一段。
uniform float uAberration;
uniform float uChromaKeep;

// --- SEGMENT depth-of-field -------------------------------------------------
// 两条景深共用这一趟圆盘采样：阵亡镜头虚化远景；ADS 只虚化贴眼的枪与掩体。
uniform float uDofStrength;
uniform float uDofFocus;
uniform float uDofRange;
uniform float uDofMaxPx;
uniform float uNearDofStrength;
uniform float uNearDofFocus;
uniform float uNearDofRange;
uniform float uNearDofMaxPx;

// --- SEGMENT bloom/godrays 混入 ---------------------------------------------
uniform float uBloomStrength;
uniform float uGodStrength;

// --- SEGMENT fog ------------------------------------------------------------
// 大气：Easy Red 2 的“远景退进去”不是靠一层灰纱盖上去，
// 而是**染在物体自身上**：指数距离雾 x 高度雾，再按雾量去饱和降对比。
// 三件事合起来才有纵深 —— 只做其中一件都是“屏幕上蒙了层灰”。
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFogBase;
uniform float uFogMax;
uniform vec3 uFogColorSky;
uniform vec3 uFogColorGround;
uniform float uFogSunGain;
uniform vec3 uSunDir;
uniform vec3 uSunColorFog;
uniform float uDepthDesat;
uniform float uDepthFlatten;
// B3 体积雾的接线点：rgb = 绝对散射亮度（不是可以 mix 的颜色），a = 透过率。
// uFogSource = 0 时一次都不采样（low 档与体积雾关掉时走内联解析式那一支）。
uniform sampler2D uFogScatter;
uniform float uFogSource;

// --- SEGMENT exposure -------------------------------------------------------
uniform float uExposure;
// 自动曝光的接线点：1×1 靶，出厂是纯白（乘出来精确等于 1.0）。
// 生产者 = Script_PostExposure 的直方图自动曝光；关着时仍绑那张纯白。
uniform sampler2D uExposureTex;
// 局部色调映射（Local Tone Mapping，80×45 宽模糊对数亮度）+ 暗视觉 Purkinje 偏移。
uniform sampler2D uLocalLum;
uniform vec4 uLocalTonemap;     // x = shadowLift, y = highlightCompress, z = maxLiftEv, w = maxCompressEv
uniform float uPurkinje;        // 极暗线性区视杆细胞冷银蓝偏移强度
// 色调映射曲线：0 = ACES Hill（默认），1 = AgX。
uniform float uTonemap;
// 镜头进光（**tonemap 之前**）：光晕靶 + 镜头脏污图 + 近爆瞬态镜头灰尘 + 35mm 胶片光渗。
uniform sampler2D uFlare;
uniform float uFlareStrength;
uniform sampler2D uDirt;
uniform float uDirtStrength;
uniform float uDirtLow;
uniform float uDirtHigh;
uniform float uBlastDust;       // 近爆扬土动态镜头附着（0–1，随时间淡出）
uniform float uHalation;        // 35mm 胶片暖红橙底基光渗强度
uniform float uHalationThreshold;
uniform float uSpectralCa;      // 1 = 5 谱段径向光谱色散；0 = 旧版单次 R/B 偏移
// 爆炸冲击波 & 燃烧热浪空气折射（最多各 4 源，w = 0 跳过）
uniform vec4 uShockwaves[4];    // xy = 屏内 uv，z = 环半径，w = 扭曲强度
uniform vec4 uHeatSources[4];   // xy = 屏内 uv，z = 影响半径，w = 热浪强度
uniform float uRefractionTime;
uniform float uAspect;

// --- SEGMENT color-grade ----------------------------------------------------
uniform float uSaturation;
uniform float uContrast;
// 0 = 围绕 sRGB 0.5 的线性拉伸（出厂，其余预设逐比特不变）；1 = 幂形 S 曲线（两端渐近，不硬裁）
uniform float uContrastCurve;
uniform float uFilmLook;        // 0 = standard, 1 = cod14, 2 = bleach, 3 = kodak2383
uniform vec3 uLift;
uniform vec3 uGain;
// 分离调色（split toning）：**这是「整体偏单色土黄」的最后一道闸门**。
// 前面那套 uLift/uGain 是全局加/乘，(0.006,0.004,0.012)+(1.02,1.0,0.965) 实际是恒等式，
// 中性物体的 RGB 出来仍然相等 —— 评分表 C7 直接判 0。
// 这里改成按明度分权的**乘法**着色：暗部乘一个偏青蓝的系数、亮部乘一个偏暖黄的系数。
// 必须是乘法不是加法：加法会把纯黑抬成有色的灰（暗角与暗部当场发灰，C5 就废了）。
uniform vec3 uShadowTint;
uniform vec3 uHighlightTint;
uniform float uSplitShadow;
uniform float uSplitHighlight;

// --- SEGMENT lens -----------------------------------------------------------
uniform float uVignette;
uniform float uHitDisorientation;
uniform vec2 uHitOffset;
uniform float uHitGhostMix;
uniform float uDamage;      // 受伤：边缘泛红 + 去色
uniform float uFade;        // 黑场
uniform float uEyeClosure;  // Scripted eyelids, zero leaves ordinary rendering unchanged.
uniform vec4 uConcussion;   // intensity, focus loss, blur pixels, secondary image pixels
uniform vec3 uConcussionGrade; // secondary image mix, desaturation, peripheral dimming
// 01–02 storyboard lens (Script_OpeningLens; zero / off everywhere else):
uniform float uRadialBlur;   // SB02: edges dragged outward (uv at the corner per unit), inside the concussion taps
uniform vec2 uSideDaze;      // 01-02 slap (2026-09-27): x = struck side (+1 left of the frame, -1 right), y = amount
uniform vec3 uCheekCut;      // 02 cheek cut (2026-10-11): x = white sting on the left, y = streak seeped in (0..1), z = streak strength
uniform vec4 uBloodEdge;     // rgb multiplicative tint, a strength (SB03 blood-red corners)
uniform vec4 uBloodCorners;  // weights top-left, top-right, bottom-left, bottom-right
// 眼皮（Script_EyelidMask：形状 uLidShape、近爆眨眼的软边与整体变暗 uLidSoft）
${EYELID_GLSL}
uniform vec3 uLidGlow;       // light through closed lids (blast flinch in daylight); zero = black lids as before

// --- SEGMENT encode ---------------------------------------------------------
uniform float uDither;      // 输出抖动（1/255 的倍数）；0 = 关（出厂）

varying vec2 vUv;
${GLSL_COMMON}
${AERIAL_PERSPECTIVE_GLSL}
${VOLUMETRIC_SAMPLE_GLSL}
// AcesFitted / AgxTonemap / Tonemap 的唯一定义处（GLSL 与 JS 镜像同住一个模块，
// 中灰补偿的 EV 是拿那份 JS 镜像数值求解出来的）。
${TONEMAP_GLSL}

vec3 LinearToSrgb(vec3 color) {
  return mix(color * 12.92,
             1.055 * pow(max(color, vec3(1e-5)), vec3(1.0 / 2.4)) - 0.055,
             step(0.0031308, color));
}

vec3 SrgbToLinear(vec3 color) {
  return mix(color / 12.92,
             pow((max(color, vec3(0.0)) + 0.055) / 1.055, vec3(2.4)),
             step(0.04045, color));
}

// 3D LUT 查表 + 电影印片风格（**要排在 LinearToSrgb / SrgbToLinear 之后**：索引域是 sRGB）
${LUT_GLSL}
${FILM_LOOK_GLSL}

vec3 ViewPos(vec2 uv, float depth) {
  vec2 ndc = uv * 2.0 - 1.0;
  return vec3(ndc.x / uProjScale.x, ndc.y / uProjScale.y, -1.0) * depth;
}

// ===========================================================================
// SEGMENT motion-blur —— **已搬走**：运动模糊现在是独立 pass（Script_PostMotionBlur）
//
// 2026-09 TAAU 那一轮把它整段挪了出去：旧版是相机深度反投影 + 六抽样，
// 只有相机在动才有模糊（走动的兵、开过去的大车纹丝不动），也没有 tile max，
// 快速移动的物体糊不出自己的轮廓。新版走 McGuire 2012 + Jimenez 2014，
// 吃预通道的逐物体速度靶，排在 TAA 之后、泛光之前。
//
// 这里只剩**色差**：它的通道偏移原本就融在同一趟圆盘采样里（分开就要再来一趟
// 全分辨率取样），运动模糊走了之后它自己占这一段。语义上归 LensEffects，
// 位置留在这里是因为它必须是**对 uHdr 的第一次取样**。
// 色差只在画面边缘拉开、中心保持锐利 —— 真镜头就是这样。
// ===========================================================================
// The slap's daze on the struck side of the frame only (0 on the other half and whenever uSideDaze.y is 0).
float SideDaze(vec2 uv) {
  if(uSideDaze.y<=0.0) return 0.0;
  float s = uSideDaze.x > 0.0 ? 1.0 - uv.x : uv.x;
  return uSideDaze.y * smoothstep(.38, 1.0, s);
}
// 爆炸冲击波环形折射 + 火源上方热浪空气扰动（零额外全屏靶，无源时整段零开销跳过）
vec2 DistortSceneUv(vec2 uv) {
  vec2 delta = vec2(0.0);
  float asp = max(uAspect, 0.5);
  for (int i = 0; i < 4; i++) {
    vec4 sw = uShockwaves[i];
    if (sw.w > 0.0001) {
      vec2 rel = (uv - sw.xy) * vec2(asp, 1.0);
      float dist = length(rel);
      float band = abs(dist - sw.z);
      float ringWidth = 0.055 + sw.z * 0.14;
      if (band < ringWidth && dist > 1e-4) {
        float env = cos((band / ringWidth) * 1.5707963);
        env = env * env;
        float wave = sin((dist - sw.z) / max(ringWidth, 1e-3) * 3.1415926);
        vec2 dir = rel / dist;
        delta += vec2(dir.x / asp, dir.y) * (wave * env * sw.w);
      }
    }
    vec4 hs = uHeatSources[i];
    if (hs.w > 0.0001) {
      // 热浪主要在火源正上方上升扩散
      vec2 rel = (uv - hs.xy) * vec2(asp, 1.0);
      float rise = smoothstep(-hs.z * 0.25, hs.z * 0.4, rel.y) * (1.0 - smoothstep(hs.z * 0.4, hs.z * 2.2, rel.y));
      float horiz = 1.0 - smoothstep(0.0, hs.z * (0.75 + max(rel.y, 0.0) * 1.1), abs(rel.x));
      float mask = rise * horiz;
      if (mask > 0.001) {
        float phase = uv.y * 55.0 - uRefractionTime * 9.5 + uv.x * 19.0;
        vec2 shimmer = vec2(sin(phase) + 0.5 * cos(phase * 1.7 + 1.3), cos(phase * 1.3) * 0.45);
        delta += shimmer * (mask * hs.w);
      }
    }
  }
  return clamp(uv + delta, vec2(0.001), vec2(0.999));
}

vec3 SampleSpectralCa(vec2 uv, vec2 centered, float r2, float ca) {
  vec3 c0 = texture2D(uHdr, uv).rgb;
  if (ca <= 0.0001) return c0;
  // 常态游玩（非近爆眩晕）：色散严格限定在最外圈四角，中心 65% 与第一人称枪械保持 100% 零色散锐利，
  // 且按输出像素封顶 ≤ 0.9 px（防止超宽屏把 UV 偏移拉宽成多像素糊边）；绿色亮度锚点永远不糊。
  bool blastCa = uChromaKeep > 0.5 || uAberration > 0.0035;
  float effCa = blastCa ? ca : ca * smoothstep(0.20, 0.52, r2);
  if (effCa <= 0.00005) return c0;
  vec2 stepUv = centered * effCa;
  if (!blastCa) {
    vec2 maxStep = vec2(0.9) / max(uResolution, vec2(1.0));
    stepUv = clamp(stepUv, -maxStep, maxStep);
  }
  if (uSpectralCa < 0.5) {
    return vec3(texture2D(uHdr, clamp(uv + stepUv, 0.0, 1.0)).r, c0.g,
      texture2D(uHdr, clamp(uv - stepUv, 0.0, 1.0)).b);
  }
  // 绿色通道钉死在中心像素 c0.g（71.5% 亮度锐度零损失），仅对红/蓝做柔和光谱过渡
  vec3 sR = texture2D(uHdr, clamp(uv + stepUv, 0.0, 1.0)).rgb;
  vec3 sO = texture2D(uHdr, clamp(uv + stepUv * 0.5, 0.0, 1.0)).rgb;
  vec3 sC = texture2D(uHdr, clamp(uv - stepUv * 0.5, 0.0, 1.0)).rgb;
  vec3 sB = texture2D(uHdr, clamp(uv - stepUv, 0.0, 1.0)).rgb;
  float r = sR.r * 0.70 + sO.r * 0.30;
  float b = sC.b * 0.30 + sB.b * 0.70;
  return vec3(r, c0.g, b);
}

vec3 MotionBlur(vec2 uv, vec2 centered, float r2, vec4 nd) {
  float ca = uAberration * r2;
  vec3 clear = SampleSpectralCa(uv, centered, r2, ca);
  // Concussion is an optical response, independent of velocity/TAA history.
  // A compact Gaussian footprint keeps silhouettes continuous; the centre
  // resolves earlier than the periphery. No extra pass, target or sampler.
  // The storyboard's radial blur (SB02) rides the same nine taps: each tap is also pulled towards the
  // centre by a growing share of streak, so the periphery smears outward and the centre stays put
  // (streak is 0 there). No extra pass, target, sampler or tap.
  float side=SideDaze(uv);
  if(uConcussion.y>0.001||uRadialBlur>0.0001||side>0.001){
    float peripheral=max(smoothstep(.015,.32,r2),side);
    float focus=max(uConcussion.y,side);
    vec2 radius=vec2(uConcussion.z*focus*(.35+.65*peripheral)*(1.0+1.5*side))/uResolution;
    // A small per-pixel, per-frame jitter of the streak length joins the nine copies into one smear; kept narrow
    // (±15 %) so it reads as a directional drag, not grain, and TAA averages what is left.
    vec2 streak=centered*uRadialBlur*peripheral*2.0*(.85+.3*Hash12(gl_FragCoord.xy+uFrame*7.13));
    vec3 center=texture2D(uHdr,uv).rgb;
    vec3 soft=center*.25;
    soft+=(texture2D(uHdr,clamp(uv+vec2(radius.x,0.0)-streak*.25,0.0,1.0)).rgb
          +texture2D(uHdr,clamp(uv-vec2(radius.x,0.0)-streak*.5,0.0,1.0)).rgb
          +texture2D(uHdr,clamp(uv+vec2(0.0,radius.y)-streak*.75,0.0,1.0)).rgb
          +texture2D(uHdr,clamp(uv-vec2(0.0,radius.y)-streak,0.0,1.0)).rgb)*.125;
    soft+=(texture2D(uHdr,clamp(uv+radius-streak*.125,0.0,1.0)).rgb
          +texture2D(uHdr,clamp(uv-radius-streak*.375,0.0,1.0)).rgb
          +texture2D(uHdr,clamp(uv+vec2(radius.x,-radius.y)-streak*.625,0.0,1.0)).rgb
          +texture2D(uHdr,clamp(uv+vec2(-radius.x,radius.y)-streak*.875,0.0,1.0)).rgb)*.0625;
    vec2 offset=vec2(uConcussion.w*(1.0+3.0*side)*(side>0.001?uSideDaze.x:1.0),-uConcussion.w*.22)*focus/uResolution;
    vec3 secondary=texture2D(uHdr,clamp(uv+offset,0.0,1.0)).rgb;
    vec3 blurred=mix(soft,secondary,uConcussionGrade.x*focus*(.25+.75*peripheral));
    // Keep the channel split of the plain tap on top of the smear (SB02 wants both at once); both effects fade
    // in smoothly from zero (no step where the radial blur crosses a threshold).
    float radialWeight=smoothstep(0.0,.01,uRadialBlur);
    // 近爆眩晕（options.chromaKeep）时通道分离在糊里也要留着；默认 uChromaKeep = 0，画面逐比特不变。
    blurred+=(clear-center)*max(radialWeight,uChromaKeep);
    return mix(clear,blurred,max(smoothstep(0.0,.08,focus),radialWeight));
  }
  return clear;
}

// ===========================================================================
// SEGMENT depth-of-field —— **已搬走**：散景景深现在是独立 pass（Script_PostDof）
//
// 旧版是这一趟里的 12 抽样圆盘 + smoothstep CoC：抽样太少（大半径下能数出
// 十二个亮点）、近景不会往外渗（gather 半径按本像素 CoC，前景盖不住背景）、
// CoC 在 focus+range 处一刀切平（真镜头是渐进逼近）。
// 新版走 COD:AW 的四段式（降采样 → 48 抽样 near/far 分离 gather → 填洞 → 合成），
// CoC 用薄透镜公式，dofStrength / dofFocus / dofRange / dofMaxPx 与 nearDof*
// 这一组调用点参数**语义不变**，由 DofPass.Prepare 映射过去。
//
// 下面这一组 uniform 保留不删：Script_PostDebug 的「景深 CoC」视图、
// Script_AdsSightTest / Script_DeathViewTest 都直接读它们当本帧意图的取证口。
// ===========================================================================
vec3 DepthOfField(vec3 color, vec2 uv, vec4 nd) {
  return color;
}

// ===========================================================================
// SEGMENT fog —— 距离雾 × 高度雾 + 大气透视（去饱和 / 降对比）
//
// 天空（深度 0）不吃解析雾 —— 它自己的着色器里已经有霾了，再叠一层会糊成一块白饼。
// 下面那三次 mix（去饱和、降对比、上色）是**大气透视的口径**，两条路共用。
//
// 两条路（分界只有 uFogSource 这一位，仲裁点在 VolumetricsPass）：
//
//   uFogSource = 1（medium 及以上，B3 在跑）
//     透过率 T   = uFogScatter.a —— 出厂 legacyTransmittance，与今天那条解析式
//                  逐像素相同，只把局部雾体（烟幕 / 热烟）的额外光学厚度乘上去。
//                  所以「同一像素的雾不透明度 ≤ 今天」是恒等式，70 m 能见度不会变差。
//     散射     = 近段 uFogScatter.rgb（froxel，光柱与被切断的暗带都在这里）
//                + 远段按 uAtmoAerialBlend 换成 AerialPerspectiveUv 的物理散射色
//                （换色不加能量，见下面 farShare 那几行）。
//     组合     = color·T + scatter（**加法**：rgb 是绝对亮度，不是能 mix 的颜色）。
//
//   uFogSource = 0（low 档 / 体积雾关掉 / 开机前几帧图集还没产出）
//     透过率与雾量走内联的解析式高度雾（一个字节都没动），
//     雾色按 uAtmoAerialBlend 混向物理大气的散射色（B4 出厂模式 0：只供色）。
//     组合     = mix(color, fogCol, fog)，与 2026-09 之前逐比特相同。
// ===========================================================================
vec3 ApplyFog(vec3 color, vec2 uv, vec4 nd) {
  vec3 fogCol;
  float fog;
  // B3 froxel 体积雾：图里的 rgb 是**已积分的绝对散射亮度**，不是一个可以 mix 的颜色。
  // 所以体积那条走加法（color·T + scatter），解析那条仍走 mix（scatterAdd 恒 0，逐比特不变）。
  // 反过来做（scatter / (1-T) 反推 fogCol 再 mix）在 T→1 的近处会除零炸成白斑。
  vec3 scatterAdd = vec3(0.0);
  if (uFogSource > 0.5) {
    // ===== 近段（0 — uVolumetricFar）：B3 的 froxel 积分 ====================
    // （注释里不许出现反引号：这一整段是 JS 模板字符串，一个反引号就把它截断，
    //   表现是整个模块 SyntaxError、页面白屏 —— 2026-09 已经踩过一次。）
    vec4 volume = texture2D(uFogScatter, uv);        // B3 体积采样
    fog = clamp(1.0 - volume.a, 0.0, 1.0);           // B3 a = 透过率（出厂 legacyTransmittance）
    scatterAdd = max(volume.rgb, vec3(0.0));         // B3 rgb = 绝对散射亮度
    fogCol = vec3(0.0);                              // 颜色已经含在 scatterAdd 里

    // ===== 远段（uVolumetricFar 之外）：B4 的大气透视换色 ===================
    // froxel 只铺到 uVolumetricFar；那之后 B3 在 apply 里用同一条解析式高度雾
    // 把尾段续上（各向同性 + 美术雾色）。这里把**那一段的颜色**换成物理大气
    // 算出来的散射色 —— 不接上的话就是 B4 说的「近处有雾、远处的空气不见了」。
    //
    // 换色**不加能量**：与解析那一支的 uAtmoAerialBlend 是同一条口径
    //（用户定论「先别动雾」——透过率与雾量一个字节都不动，换的只是
    // 「这团空气散出来的光是什么颜色」）。所以下面先把绝对散射除回
    // 「单位不透明度的平均散射亮度」，混完再乘回去，总量守恒。
    //
    // 天空（nd.w <= 0）不进这一支：天穹自己采天空视图 LUT，深度 0 像素吃多少
    // 体积雾由 B3 的 skyScale 决定（出厂 0 = 与今天逐比特相同）。
    if (nd.w > 0.0 && fog > 1.0e-4 && uFogDensity > 0.0) {
      float dist = length(ViewPos(uv, nd.w));
      // 远段占这条视线的雾多大一份？两段都在**物理**域算，两个数才可比：
      //   · 近段 0—uVolumetricFar：froxel 自己积出来的。VolumetricFarTransmittance
      //     是最远切片的透过率 —— apply 那一趟没有把它硬归零，正是为了留这个接口。
      //   · 远段：同一条解析式的距离衰减，而且它散出来的光还要先穿过近段才到相机。
      // （别拿 fog 去减 nearOpacity：fog 走的是 legacyTransmittance 那条重映射，
      //   与 froxel 的物理透过率不同量纲，相减会算出负数、远段当场消失。）
      float farT = VolumetricFarTransmittance(uv);
      float tailT = exp(-max(dist - uVolumetricRange.y, 0.0) * uFogDensity);
      float nearOpacity = 1.0 - farT;
      float farOpacity = farT * (1.0 - tailT);
      float farShare = farOpacity / max(nearOpacity + farOpacity, 1.0e-4);
      float aeroWeight = clamp(uAtmoAerialBlend, 0.0, 1.0) * farShare;
      // 权重恰好为 0（像素在 froxel 范围内 / 大气关着）时一个乘除都不做：
      // 近段的光柱与被切断的暗带逐比特不变。
      if (aeroWeight > 0.0) {
        vec4 aerial = AerialPerspectiveUv(uv, dist);
        float aeroOpacity = max(1.0 - aerial.a, 1.0e-4);
        // 除以各自的不透明度 = 单位不透明度的平均散射亮度，两边同量纲；
        // 混完再乘回 fog，总散射量守恒（换色不加能量）。
        scatterAdd = mix(scatterAdd / fog, aerial.rgb / aeroOpacity, aeroWeight) * fog;
      }
    }
  } else {
    if (nd.w <= 0.0) return color;
    vec3 fogViewPos = ViewPos(uv, nd.w);
    vec4 worldPos = uInvView * vec4(fogViewPos, 1.0);
    vec3 camPos = uInvView[3].xyz;
    vec3 rayDir = normalize(worldPos.xyz - camPos);

    // ===== 大气透视（子系统 B4：物理大气）=================================
    // froxel LUT：rgb = 沿视线累积的散射，a = 透过率（已乘体积雾代理写进来的
    // uVolumetricFarTransmittance —— 那位负责 0—uVolumetricFar，这里接它后面）。
    // 大气关着时绑的是中性占位（散射 0 / 透过率 1 / blend 0），这两行等于不存在。
    vec4 aerial = AerialPerspective(worldPos.xyz);
    if (uAtmoAerialMode > 0.5) {
      // 模式 1：物理接管消光。color × T + S，这是 3A 的标准写法。
      // 仍吃 uFogMax 的上限 —— 「远处兵的剪影不许更糊」那条硬约束靠它。
      float aeroFog = clamp(1.0 - aerial.a, 0.0, uFogMax);
      float aeroLum = Luma(color);
      color = mix(color, vec3(aeroLum), aeroFog * uDepthDesat);
      color = mix(color, vec3(0.42), aeroFog * uDepthFlatten);
      return color * (1.0 - aeroFog) + aerial.rgb;
    }
    // 模式 0（出厂）：**消光仍归下面那套美术雾**，物理大气只供雾色。
    // 「先别动雾」是用户的定论：能见度一米都不许变，所以透过率一个字节都不动，
    // 换的只是「这团空气散出来的光是什么颜色」—— 而那正是解析式那三行
    // （按仰角在天/地色之间插值 + pow(sunDot,8) 的朝阳增益）最假的一处。
    if (uFogDensity <= 0.0) return color;
    // ======================================================================
    float fd = 1.0 - exp(-nd.w * uFogDensity);
    float hFall = exp(-max(worldPos.y - uFogBase, 0.0) / max(uFogFalloff, 0.5));
    fog = clamp(fd * hFall, 0.0, uFogMax);
    // 雾色随视线仰角在“地面色”与“天空色”之间过渡；
    // 朝太阳那一侧要亮 —— 这一笔是“雾里有阳光”与“屏幕发灰”的分界线。
    fogCol = mix(uFogColorGround, uFogColorSky, clamp(rayDir.y * 2.0 + 0.35, 0.0, 1.0));
    fogCol += uSunColorFog * pow(max(dot(rayDir, normalize(uSunDir)), 0.0), 8.0) * uFogSunGain;
    // 物理散射色：LUT 的累积散射 ÷ 它自己的不透明度 = 单位不透明度的平均
    // 散射辐射亮度，与 fogCol 同量纲，可以直接混。uAtmoAerialBlend 是每预设
    // 标定出来的比例（0 = 完全用今天的美术雾色）。
    float aeroOpacity = max(1.0 - aerial.a, 1.0e-4);
    fogCol = mix(fogCol, aerial.rgb / aeroOpacity, clamp(uAtmoAerialBlend, 0.0, 1.0));
  }
  // 大气透视第二层：远处不只是被雾盖住，它自身的饱和与对比也在掉
  float fogLum = Luma(color);
  color = mix(color, vec3(fogLum), fog * uDepthDesat);
  color = mix(color, vec3(0.42), fog * uDepthFlatten);
  // B3：解析路 scatterAdd = 0，mix(color, fogCol, fog) 原样保留；
  // 体积路 fogCol = 0，mix 退化成 color·(1−fog) = color·T，再加上积分出来的散射。
  return mix(color, fogCol, fog) + scatterAdd;
}

// ===========================================================================
// SEGMENT exposure —— 镜头进光 → 曝光 → tonemap
//
// 三件事按物理顺序排死，换一换就不是相机了：
//   1) **镜头进光**（光晕 + 脏污）加在 HDR 域：它是进到镜头里的光，
//      和场景光一样要吃曝光与 tonemap。放到 tonemap 之后就只是一块假亮斑。
//   2) 曝光 = 手调常数 uExposure × 自动曝光增益（1×1 靶，关着时纯白 = 1.0）。
//   3) tonemap：uTonemap 0 = ACES Hill（默认），1 = AgX（Sobotka）。
//      两条曲线的 GLSL 都在 Script_PostExposure.TONEMAP_GLSL，JS 里还有一份
//      镜像用于求解中灰补偿与验收。
// ===========================================================================
vec3 LensLight(vec3 color, vec2 uv, float r2) {
  // 光晕：亮部图的鬼影/光环/太阳星芒（Script_PostLensFlare），关着时绑 1×1 全黑
  if (uFlareStrength > 0.0) {
    color += texture2D(uFlare, uv).rgb * uFlareStrength;
  }
  // 镜头脏污 + 近爆动态扬尘附着：静态脏污只吃泛光高亮，近爆灰尘额外在屏幕边缘被亮空/火光打亮并随时间淡出。
  float dirtTotal = uDirtStrength + uBlastDust * 0.55;
  if (dirtTotal > 0.0) {
    vec3 bloomTexel = texture2D(uBloom, uv).rgb * uBloomStrength;
    float dirt = texture2D(uDirt, uv).r;
    float lowGate = max(0.10, uDirtLow * (1.0 - uBlastDust * 0.55));
    color += bloomTexel * dirt * dirtTotal
      * smoothstep(lowGate, uDirtHigh, Luma(bloomTexel));
    if (uBlastDust > 0.001) {
      float edgeDust = smoothstep(0.08, 0.45, r2) * dirt * uBlastDust;
      // 仅在画面有光处显出微尘（纯黑不发光）
      float sceneLight = smoothstep(0.04, 0.65, Luma(color));
      color = mix(color, color * 0.88 + vec3(0.14, 0.12, 0.095) * sceneLight, edgeDust * 0.28);
    }
  }
  // 35mm 胶片红橙底基光渗（Halation）：强逆光/火光/亮窗边缘渗入暗侧，去数码硬边。
  if (uHalation > 0.001 && uBloomStrength > 0.001) {
    vec3 bloomHalo = texture2D(uBloom, uv).rgb * uBloomStrength;
    float haloExcess = max(Luma(bloomHalo) - uHalationThreshold, 0.0);
    if (haloExcess > 0.0) {
      float darkBorder = 1.0 - smoothstep(0.45, 1.65, Luma(color));
      color += vec3(1.0, 0.25, 0.06) * (haloExcess * uHalation * (0.28 + 0.72 * darkBorder));
    }
  }
  return color;
}

vec3 ApplyExposureTonemap(vec3 color, vec2 uv, float r2) {
  color = LensLight(color, uv, r2);
  vec4 expState = texture2D(uExposureTex, vec2(0.5));
  float globalGain = uExposure * expState.r;
  color *= globalGain;
  // 局部色调映射（Local Tone Mapping，对标 COD MW2019 / TLOU2）：
  // 均匀平场下 localLog === globalLog → 精确恒等 1.0；室内看室外等高反差下兼顾暗部与亮窗细节。
  if (uLocalTonemap.x > 0.0 || uLocalTonemap.y > 0.0) {
    vec2 localSample = texture2D(uLocalLum, uv).rg;
    float localLog = localSample.x;
    float relLog = clamp(localLog - localSample.y, -3.0, 3.0);
    float pixelLog = log2(max(Luma(color), 1e-4)) - log2(max(globalGain, 1e-4));
    float edgeGuard = exp(-0.18 * (pixelLog - localLog) * (pixelLog - localLog));
    float evShift = relLog < 0.0
      ? min(-relLog * uLocalTonemap.x, uLocalTonemap.z)
      : -min(relLog * uLocalTonemap.y, uLocalTonemap.w);
    float darkGuard = smoothstep(0.0004, 0.006, Luma(color));
    color *= exp2(evShift * (0.45 + 0.55 * edgeGuard) * darkGuard);
  }
  // 暗视觉 Purkinje 偏移：仅极暗线性区（< 0.032）偏向视杆细胞冷银蓝，白天与中灰（0.18）精确为 0。
  if (uPurkinje > 0.001) {
    float yExp = Luma(color);
    float scotopicMask = (1.0 - smoothstep(0.0015, 0.032, yExp)) * smoothstep(0.0002, 0.004, yExp);
    float rodY = dot(color, vec3(0.06, 0.62, 0.32));
    vec3 scotopicCol = vec3(rodY) * vec3(0.84, 0.95, 1.16);
    color = mix(color, scotopicCol, scotopicMask * uPurkinje);
  }
  return ApplyTonemap(color, uTonemap);
}

// 近爆闭眼时眼皮透光跟着画面亮度走（Script_EyelidMask.LidLightScale 取点用）：这一点过曝光与色调映射之后的亮度。
float LidSceneLuma(vec2 uv) {
  return Luma(ApplyTonemap(texture2D(uHdr, uv).rgb * uExposure * texture2D(uExposureTex, vec2(0.5)).r, uTonemap));
}

// ===========================================================================
// SEGMENT color-grade —— lift/gain + 分离调色 + 对比（→ 3D LUT）+ 饱和
//
// GradeMath() 是**唯一的分级数学**；Script_PostGrade.GradeMathJs 是它逐行的
// JS 镜像，LUT 就是用那份镜像烘出来的。改一边必须改另一边 ——
// Script_ExposureTest 的「LUT 路径 vs 数学路径 ≤ 1/255」就压在这上面。
//
// **饱和度不进 LUT**：它每帧都在动（压制去饱和）。好在饱和可乘：
// mix(L, mix(L,c,s1), s2) = mix(L, c, s1·s2)，所以放在查表之后一点不损失。
// gradedLuma 是**饱和之前**的明度，受伤那一段要用同一份（改成饱和之后
// 会让「快不行了」的去色随分级强度漂移）。
// ===========================================================================
vec3 GradeMath(vec3 color) {
  color = clamp(color * uGain + uLift, 0.0, 1.0);
  {
    // 权重曲线故意不重叠：暗部权重在 0.55 明度处已经归零，亮部权重从 0.30 才起步。
    // 重叠的话中间调被两头一起染，就成了整体色偏（正是要避免的"套一层滤镜"）。
    float g = Luma(color);
    float sw = pow(clamp(1.0 - g * 1.82, 0.0, 1.0), 1.35);
    float hw = pow(clamp(g * 1.42 - 0.42, 0.0, 1.0), 1.15);
    color *= mix(vec3(1.0), uShadowTint, sw * uSplitShadow);
    color *= mix(vec3(1.0), uHighlightTint, hw * uSplitHighlight);
    color = clamp(color, 0.0, 1.0);
  }
  // 对比度是感知域操作。旧版直接在线性域围绕 0.5 拉伸：contrast=1.07
  // 会先减掉 0.035 线性亮度，所有低于它的阴影被硬裁到 0。深色枪械、军装、
  // 屋檐下表面因此即使 BaseColor / GI / AO 都有信息，最终仍变成纯黑剪影。
  // 转到 sRGB 后再围绕 0.5 调对比，等价黑位只到约 0.0026 线性亮度；暗部层次
  // 保留下来，亮部和中间调仍维持原来的感知对比意图。
  vec3 perceptual = LinearToSrgb(color);
  if (uContrastCurve > 0.5) {
    // 幂形 S 曲线（2026-09-28 第一关）：线性拉伸在 1.10 时把 sRGB < 0.045 的暗部整块裁成 0
    //（SB01 掩蔽部门柱内侧 8% 的像素死黑）；这一支在 0.5 处斜率同样是 uContrast，两端渐近 0 / 1。
    vec3 lo = 0.5 * pow(max(perceptual * 2.0, vec3(0.0)), vec3(uContrast));
    vec3 hi = 1.0 - 0.5 * pow(max((1.0 - perceptual) * 2.0, vec3(0.0)), vec3(uContrast));
    perceptual = mix(lo, hi, step(vec3(0.5), perceptual));
  } else {
    perceptual = clamp((perceptual - 0.5) * uContrast + 0.5, 0.0, 1.0);
  }
  perceptual = ApplyFilmLook(perceptual, uFilmLook);
  return SrgbToLinear(perceptual);
}

vec3 ColorGrade(vec3 color, out float gradedLuma) {
  // 三条真分支（uniform 条件，整个 wavefront 一致，实际不分叉）：
  // 全 LUT / 全数学 / 过渡。写成 mix 的话两条都会被求值，白付一次 sRGB 幂运算。
  vec3 graded;
  if (uLutAmount >= 0.999) graded = SampleLut(color);
  else if (uLutAmount <= 0.001) graded = GradeMath(color);
  else graded = mix(GradeMath(color), SampleLut(color), uLutAmount);
  gradedLuma = Luma(graded);
  return mix(vec3(gradedLuma), graded, uSaturation);
}

// ===========================================================================
// SEGMENT lens —— 受伤反馈 / 暗角 / 黑场
//
// （色差的通道偏移在 MotionBlur 那一趟里做，见那一段的抬头。）
// 镜头光晕、镜头脏污接在这里：都属于「镜头上发生的事」，在调色之后、编码之前。
// ===========================================================================

vec3 LensEffects(vec3 color, vec2 uv, float r2, float gradedLuma) {
  if(uConcussion.x>0.0){
    color=mix(color,vec3(Luma(color)),uConcussionGrade.y*uConcussion.x);
    color*=1.0-uConcussionGrade.z*uConcussion.x*smoothstep(.04,.5,r2);
  }
  // 受伤反馈：边缘吃血、中心去色。
  //
  // 原来 edge = smoothstep(0.06, 0.28, r2)：r2 的角点最大值只有 0.5，0.28 意味着
  // 画面外圈约 40% 的面积**整片**被 mix 到 (0.42,0.03,0.02)，uDamage 0.55 时
  // 接近一半的颜色被红漆盖掉。而正片截图里玩家基本一直挂着「流血」，
  // 于是每一张图都罩着一层暗红 —— 环境视觉做什么都白做，评分表 C7/C5 一起废。
  // 改两件事：① 起点推到 r2=0.20（只压最外一圈）；② 红改成**乘法**压 G/B，
  // 不再往画面上刷不透明的红色，暗部照样是暗部而不是变成红灰。
  // 去色留作主通道 —— 那才是「快不行了」在不糊掉画面的前提下唯一可读的信号。
  if (uDamage > 0.001) {
    float edge = smoothstep(0.20, 0.46, r2);
    color = mix(color, vec3(gradedLuma * 0.88), uDamage * 0.42);
    color *= mix(vec3(1.0), vec3(1.0, 0.40, 0.32), edge * uDamage * 0.60);
  }

  // 01–02 storyboard blood edge (SB03 「四角血红」): the outer ring, weighted per corner (bilinear over the
  // frame) and broken into blotches, is pulled towards a dark blood red that keeps a little of the scene's
  // light — red reads on dark mud too, which a multiplicative tint cannot do. Zero outside 01–02.
  if (uBloodEdge.a > 0.001) {
    float corner = mix(mix(uBloodCorners.z, uBloodCorners.w, uv.x), mix(uBloodCorners.x, uBloodCorners.y, uv.x), uv.y);
    float ring = smoothstep(0.06, 0.40, r2);
    float blotch = .62 + .38 * sin(uv.x * 11.0 + sin(uv.y * 7.0) * 2.3) * sin(uv.y * 9.0 + sin(uv.x * 5.0) * 1.7 + 1.3);
    float blood = clamp(ring * corner * blotch * uBloodEdge.a * 3.4, 0.0, 0.92);
    color = mix(color, uBloodEdge.rgb * (.28 + .72 * Luma(color)), blood);
  }

  // The slap: the struck side is dazed, not bloodied (2026-09-30) — it washes out towards a flat, slightly lifted
  // grey (the blow's white still ringing in the eye) and the far edge dims a little (SideDaze, 0 elsewhere).
  float daze = SideDaze(uv);
  if (daze > 0.001) {
    float l = Luma(color);
    color = mix(color, vec3(l * 1.12 + .02), .45 * daze);
    color *= 1.0 - .16 * daze * daze;
  }

  // 02 Blade (2026-10-11): the recruit's point cuts the left cheek -- a white sting on the left of the frame and a streak of
  // blood seeping in from the lower-left edge toward the cheek (a curved band, wide at the edge, thinning; a soft rim of it
  // out of focus). No blood mist, no red wash. No sample: it works on this pixel's colour only. 0 = untouched (Script_PostTest).
  if (uCheekCut.x > 0.001 || uCheekCut.y * uCheekCut.z > 0.001) {
    float left = 1.0 - smoothstep(0.0, 0.55, uv.x);
    color = mix(color, vec3(1.0), clamp(uCheekCut.x * left * left * .85, 0.0, 1.0));
    vec2 q = vec2(uv.x * uResolution.x / max(uResolution.y, 1.0), uv.y);
    vec2 a = vec2(-.03, .02), b = vec2(.34, .30), ab = b - a;
    float s = clamp(dot(q - a, ab) / dot(ab, ab), 0.0, 1.0);
    vec2 c = a + ab * s + vec2(-.035, .035) * sin(s * 3.14159);
    float d = length(q - c);
    float width = mix(.05, .008, s) * (.85 + .15 * sin(s * 23.0 + q.x * 41.0));
    float body = 1.0 - smoothstep(width * .55, width, d);
    float rim = (1.0 - smoothstep(width, width * 3.0, d)) * .25;
    float grown = 1.0 - smoothstep(uCheekCut.y - .08, uCheekCut.y + .001, s);
    float blood = clamp((body * .9 + rim) * grown * uCheekCut.z, 0.0, .92);
    color = mix(color, vec3(.20, .012, .01) * (.3 + .7 * Luma(color)) + vec3(.02, 0.0, 0.0), blood);
  }

  // 眼皮、透光、火光残影（Script_EyelidMask.EyeView）；都没有时就是原样。
  return EyeView(color, uv, uEyeClosure, uLidGlow) * (1.0 - uFade);
}

// ===========================================================================
// SEGMENT encode —— 线性 → sRGB（**必须自己转**）+ 可选输出抖动
//
// 这一 pass 没有 include colorspace_fragment，交给 renderer.outputColorSpace
// 会一次都不转（三方只在 currentRenderTarget === null 时才注入），画面直接洗白。
//
// 抖动（uDither，出厂 0）：三角分布噪声，幅度以 1/255 计。8 位输出在大面积
// 平缓渐变（天、雾、暗角边缘）上会出色带，±0.5 LSB 的抖动能把它打散成噪点。
// 出厂关着是因为它会改动每一个像素，而本轮的验收要求「新开关全关时逐比特
// 等于改动前」——想要就在画质面板里翻，或改 Data_Tuning_Camera.OUTPUT.dither。
// ===========================================================================
vec4 EncodeOutput(vec3 color) {
  vec3 encoded = LinearToSrgb(color);
  if (uDither > 0.0) {
    // 2026-11-20：空间蓝噪声/交错梯度三角抖动（COD:AW Jimenez IGN-TPDF，纯空间相位）：
    // 彻底消除 8-bit 天空/雾/暗角色带（关掉胶片颗粒也零色带），且静止帧逐像素恒定零抖动。
    float ignA = Ign(gl_FragCoord.xy);
    float ignB = Ign(gl_FragCoord.xy + vec2(5.588238, 13.719471));
    encoded = clamp(encoded + (ignA - ignB) * (uDither / 255.0), 0.0, 1.0);
  }
  return vec4(encoded, 1.0);
}

void main() {
  vec2 uv = DistortSceneUv(vUv);
  vec2 centered = uv - 0.5;
  float r2 = dot(centered, centered);
  vec4 nd = texture2D(uNormalDepth, uv);

  vec3 color = MotionBlur(uv, centered, r2, nd);
  // A brief double image on the final scene texture, outside temporal history.
  // Zero strength skips both samples; HUD and subtitles stay sharp.
  if (uHitDisorientation > 0.001) {
    vec2 offset = uHitOffset * uHitDisorientation;
    vec3 ghost = (texture2D(uHdr, clamp(uv + offset, 0.0, 1.0)).rgb
      + texture2D(uHdr, clamp(uv - offset * 0.6, 0.0, 1.0)).rgb) * 0.5;
    color = mix(color, ghost, uHitGhostMix * uHitDisorientation);
  }
  color = DepthOfField(color, uv, nd);
  // 2026-11-20 物理光学顺序：先完成场景雾/体积散射，再叠加泛光与太阳拖影，
  // 避免远处强光泛光圈被雾按深度轮廓硬切，并让亮雾/亮空自然向前景边缘溢光（Light Wrap）。
  color = ApplyFog(color, uv, nd);
  color += texture2D(uBloom, uv).rgb * uBloomStrength;
  color += texture2D(uGod, uv).rgb * uGodStrength;
  // 物理前置光学渐晕（线性 HDR 域、曝光与色调映射之前；贴近 f/8–f/11 自然边缘衰减）
  float vig = 1.0 - clamp(uVignette, 0.0, 0.95) * smoothstep(0.08, 0.60, r2);
  color *= vig;
  color = ApplyExposureTonemap(color, uv, r2);
  float gradedLuma;
  color = ColorGrade(color, gradedLuma);
  color = LensEffects(color, vUv, r2, gradedLuma);
  gl_FragColor = EncodeOutput(color);
}
`;

/** 自动曝光还没接上时绑的 1×1 纯白：乘出来精确等于 1.0，不改一个比特。 */
function MakeWhitePixel() {
  const texture = new THREE.DataTexture(
    new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.colorSpace = THREE.NoColorSpace;
  texture.minFilter = THREE.NearestFilter;
  texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}

export class CompositePass {
  constructor(pipeline) {
    this.name = "composite";
    this.hitTime = 0;
    this.reducedMotion = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
    this.pipeline = pipeline;
    this.whitePixel = MakeWhitePixel();
    this.uniforms = {
      uHdr: { value: null }, uBloom: { value: null }, uGod: { value: null },
      uNormalDepth: { value: null }, uResolution: { value: new THREE.Vector2() },
      uExposure: { value: 1.0 }, uExposureTex: { value: this.whitePixel },
      uLocalLum: { value: this.whitePixel },
      uLocalTonemap: { value: new THREE.Vector4(0, 0, 0, 0) },
      uPurkinje: { value: 0 },
      uBloomStrength: { value: 0.55 }, uGodStrength: { value: 0.0 },
      uVignette: { value: 0.18 }, uAberration: { value: 0.0022 }, uChromaKeep: { value: 0 },
      uFrame: { value: 0 }, uSaturation: { value: 0.94 }, uContrast: { value: 1.06 },
      uContrastCurve: { value: 0 }, uFilmLook: { value: 0 },
      uLift: { value: new THREE.Vector3().fromArray(GRADE_DEFAULTS.lift) },
      uGain: { value: new THREE.Vector3().fromArray(GRADE_DEFAULTS.gain) },
      uMotionScale: { value: 0.6 }, uInvProjection: { value: new THREE.Matrix4() },
      uPrevViewProjection: { value: new THREE.Matrix4() }, uInvView: { value: new THREE.Matrix4() },
      uProjScale: { value: new THREE.Vector2(1, 1) },
      uHitDisorientation: { value: 0 },
      uHitOffset: { value: new THREE.Vector2() },
      uHitGhostMix: { value: HIT_DISORIENTATION.ghostMix },
      uDamage: { value: 0 }, uFade: { value: 0 }, uEyeClosure:{value:0}, uLidGlow:{value:new THREE.Vector3()},
      uConcussion:{value:new THREE.Vector4()},
      uRadialBlur:{value:0}, uSideDaze:{value:new THREE.Vector2()},uCheekCut:{value:new THREE.Vector3()}, uBloodEdge:{value:new THREE.Vector4()}, uBloodCorners:{value:new THREE.Vector4(1,1,1,1)},
      uConcussionGrade:{value:new THREE.Vector3(OPENING_PERCEPTION.ghostMix,OPENING_PERCEPTION.desaturation,OPENING_PERCEPTION.vignette)},
      uLidShape:{value:new THREE.Vector4(...LidShapeArray(OPENING_PERCEPTION))}, uLidSoft:{value:new THREE.Vector2()},
      uLidLight:{value:new THREE.Vector3(0,0,1)}, uAfterimage:{value:new THREE.Vector4(0.5,0.5,0,1)}, uAfterimageAmp:{value:new THREE.Vector4()},
      uDofStrength: { value: 0 }, uDofFocus: { value: 1.5 },
      uDofRange: { value: 2.8 }, uDofMaxPx: { value: 11.0 },
      uNearDofStrength: { value: 0 }, uNearDofFocus: { value: 1.6 },
      uNearDofRange: { value: 0.85 }, uNearDofMaxPx: { value: 4.5 },
      uFogDensity: { value: 0.013 }, uFogFalloff: { value: 18 }, uFogBase: { value: 0 },
      uFogMax: { value: 0.94 },
      uFogColorSky: { value: new THREE.Vector3(0.62, 0.64, 0.68) },
      uFogColorGround: { value: new THREE.Vector3(0.42, 0.38, 0.33) },
      uFogSunGain: { value: 0.28 },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uSunColorFog: { value: new THREE.Vector3(1, 0.92, 0.78) },
      uDepthDesat: { value: 0.48 }, uDepthFlatten: { value: 0.14 },
      uFogScatter: { value: this.whitePixel }, uFogSource: { value: 0 },
      // 暗部往青蓝推、亮部往暖黄推。幅度看着小，但它作用在**每一个像素**上：
      // 实测把街景阴影的 B−R 从 +3 拉到 +12，中性水泥/石头的 RGB 不再相等。
      // 别再加大：超过 1.20/0.86 这一档，青砖会开始读成蓝砖，史实色 #7E8388 就走样了。
      // 出厂值在 Data_Tuning_Camera.GRADE_DEFAULTS（时段预设可在 fog.grade 里逐项覆盖）。
      uShadowTint: { value: new THREE.Vector3().fromArray(GRADE_DEFAULTS.shadowTint) },
      uHighlightTint: { value: new THREE.Vector3().fromArray(GRADE_DEFAULTS.highlightTint) },
      uSplitShadow: { value: GRADE_DEFAULTS.shadow }, uSplitHighlight: { value: GRADE_DEFAULTS.highlight },
      // --- 2026-09 相机曝光轮 ---
      // 三位全部「关 = 与改动前逐比特相同」：tonemap 默认 ACES、LUT 混合量 0、
      // 光晕/脏污强度 0、抖动 0。任何一位被打开才会改动像素。
      uTonemap: { value: 0 },
      uLut: { value: null }, uLutAmount: { value: 0 },
      uFlare: { value: null }, uFlareStrength: { value: 0 },
      uDirt: { value: null }, uDirtStrength: { value: 0 },
      uDirtLow: { value: LENS_FLARE.dirt.thresholdLow },
      uDirtHigh: { value: LENS_FLARE.dirt.thresholdHigh },
      uBlastDust: { value: 0 },
      uHalation: { value: 0 },
      uHalationThreshold: { value: FILM_OPTICS.halationThreshold },
      uSpectralCa: { value: 0 },
      uShockwaves: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
      uHeatSources: { value: Array.from({ length: 4 }, () => new THREE.Vector4()) },
      uRefractionTime: { value: 0 },
      uAspect: { value: 16 / 9 },
      uDither: { value: OUTPUT.dither },
    };
    // 大气透视的接线点。出厂绑中性占位（散射 0 / 透过率 1 / blend 0 = 恒等），
    // AtmospherePass 在第一帧把 SkyDome 那台大气的**同一批 uniform 对象**换上来。
    // 名字不变所以不触发重编译；大气整个关掉时这份占位仍然让着色器编得过。
    BindAtmosphereUniforms(this.uniforms, null);
    // 体积雾的取样接口（`VolumetricFarTransmittance`）。这里只建条目、置
    // uVolumetricEnabled = 0；真正的登记与逐帧同步由 VolumetricsPass 的构造器接手
    // （它比本 pass 后建，`BindVolumetricUniforms` 是幂等的，条目对象不会被换掉）。
    BindVolumetricUniforms(this.uniforms, null);
    this.uniforms.uLut.value = this.whitePixel;   // 采样器不许悬空（部分驱动会整趟报错）
    this.uniforms.uFlare.value = this.whitePixel;
    this.uniforms.uDirt.value = this.whitePixel;
    this.material = MakeFullscreenMaterial(FRAG_COMPOSITE, this.uniforms);
    this.target = null;
    /**
     * 分级 LUT 缓存。参数（lift/gain/分离调色/对比）只在**换时段预设**时变，
     * 所以按参数键缓存几张，来回切不重烘。烘一张 32³ 是个位数毫秒。
     */
    this.lutCache = new GradeLutCache(LUT_TUNING.size, LUT_TUNING.maxCache);
    this.lutAmount = LUT_TUNING.amount;
    this._lutTexture = null;
    this._gradeSig = new Float64Array(17).fill(NaN);   // NaN 保证第一帧一定判「变了」
    this._gradeNext = new Float64Array(17);
    this.shockwaves = [];
    this.blastDust = 0;
    this.refractionTime = 0;
    this._tmpProj = new THREE.Vector3();
    this._tmpView = new THREE.Vector3();
  }

  /** 触发一圈从世界坐标向外扩散的爆炸冲击波空气折射环（最多 4 圈并发）。 */
  TriggerShockwave(worldPos, radius = 8, intensity = 1) {
    if (!worldPos) return;
    const clamped = Math.max(0, Math.min(2, Number(intensity) || 0));
    if (!(clamped > 0.01)) return;
    const pos = worldPos.isVector3 ? worldPos.clone() : new THREE.Vector3(worldPos.x ?? 0, worldPos.y ?? 0, worldPos.z ?? 0);
    if (this.shockwaves.length >= 4) this.shockwaves.shift();
    this.shockwaves.push({
      position: pos,
      age: 0,
      duration: 0.42 + Math.min(0.28, (Number(radius) || 8) * 0.015),
      intensity: clamped,
    });
  }

  /** 近爆瞬态镜头扬尘附着脉冲（随时间指数淡出）。 */
  AddBlastDust(amount = 0.7) {
    const add = Math.max(0, Math.min(1, Number(amount) || 0));
    if (add > 0) this.blastDust = Math.min(1, Math.max(this.blastDust, add) + add * 0.25);
  }

  /** 复位动态冲击波与镜头灰尘（换关 / 重开时调）。 */
  ResetDynamicOptics() {
    this.shockwaves.length = 0;
    this.blastDust = 0;
  }

  /** 外部 LUT（.cube 重采样后的条带纹理）；传 null 恢复内部烘焙。 */
  SetExternalLut(texture) {
    this.lutCache.SetExternal(texture);
    this._lutTexture = null;
  }

  /**
   * 分级参数这一帧变了没有。
   *
   * 走预分配的 Float64Array 而不是「每帧攒一个键字符串」：分级参数一小时也不会
   * 变几次（换时段才变），但这段代码每帧都跑，凭空生成二十个临时对象喂给 GC
   * 是纯浪费 —— 这一关的瓶颈本来就在 CPU 提交上。
   */
  _GradeChanged(U) {
    const next = this._gradeNext;
    const L = U.uLift.value; const G = U.uGain.value;
    const S = U.uShadowTint.value; const H = U.uHighlightTint.value;
    next[0] = L.x; next[1] = L.y; next[2] = L.z;
    next[3] = G.x; next[4] = G.y; next[5] = G.z;
    next[6] = S.x; next[7] = S.y; next[8] = S.z;
    next[9] = H.x; next[10] = H.y; next[11] = H.z;
    next[12] = U.uSplitShadow.value;
    next[13] = U.uSplitHighlight.value;
    next[14] = U.uContrast.value;
    next[15] = U.uContrastCurve.value;
    next[16] = U.uFilmLook.value;
    const sig = this._gradeSig;
    for (let i = 0; i < next.length; i += 1) {
      if (sig[i] !== next[i]) { sig.set(next); return true; }
    }
    return false;
  }

  Enabled() { return true; }

  Resize(width, height) {
    if (this.target) this.target.dispose();
    this.target = MakeRenderTarget(width, height, { type: THREE.UnsignedByteType });
    this.pipeline.targets.ldr = this.target;
  }

  Render(ctx) {
    const U = this.uniforms;
    const options = ctx.options;
    U.uHdr.value = ctx.sceneColor.texture;
    U.uBloom.value = this.pipeline.BloomTarget.texture;
    U.uGod.value = this.pipeline.targets.god.texture;
    U.uNormalDepth.value = ctx.normalDepthTexture;
    // Internal resolution also serves the Motion Vector debug view. Concussion
    // radii scale with this same height so changing render scale preserves FOV.
    U.uResolution.value.set(ctx.width, ctx.height);
    // eyeAdapt：近爆闭过眼、睁开那一下偏亮（Script_BlastFlinch.adapt，Script_Main.BlastEyeAdapt）；平时是 1。
    U.uExposure.value = (options.exposure ?? 1.0) * (options.eyeAdapt ?? 1);
    U.uBloomStrength.value = options.bloom ?? 0.5;
    U.uGodStrength.value = ctx.godStrength;
    U.uVignette.value = options.vignette ?? 0.18;
    U.uAberration.value = options.aberration ?? 0.0022;
    U.uChromaKeep.value = Math.max(0, Math.min(1, options.chromaKeep || 0));
    U.uSaturation.value = options.saturation ?? 0.94;
    U.uContrast.value = options.contrast ?? 1.06;
    // 分离调色 + lift/gain。Script_Main / Script_Probe 的调用点只透传 `preset.fog`，
    // 所以时段档要改这一组就把 grade 挂在 preset.fog 里带过来（大气与调色本来同源）。
    // **每一项每帧现取「预设值 ?? 出厂值」**：没写 grade 的预设逐比特吃出厂值，
    // 写了 grade 的那一档离开之后也不会把色偏留在 uniform 里（2026-09-28 之前是
    // 「有才写、没有就保持」，换预设会串色）。options.lift / gain 仍优先（向后兼容）。
    const grade = options.grade ?? options.fog?.grade ?? null;
    const G = GRADE_DEFAULTS;
    if (options.lift) U.uLift.value.copy(options.lift);
    else U.uLift.value.fromArray(grade?.lift ?? G.lift);
    if (options.gain) U.uGain.value.copy(options.gain);
    else U.uGain.value.fromArray(grade?.gain ?? G.gain);
    U.uShadowTint.value.fromArray(grade?.shadowTint ?? G.shadowTint);
    U.uHighlightTint.value.fromArray(grade?.highlightTint ?? G.highlightTint);
    U.uSplitShadow.value = grade?.shadow ?? G.shadow;
    U.uSplitHighlight.value = grade?.highlight ?? G.highlight;
    U.uContrastCurve.value = grade?.contrastCurve === "soft" ? 1 : 0;
    if (options.fog) {
      U.uFogDensity.value = options.fog.density ?? 0.013;
      U.uFogFalloff.value = options.fog.falloff ?? 18;
      U.uFogBase.value = options.fog.base ?? 0;
      U.uFogMax.value = options.fog.max ?? 0.94;
      if (options.fog.sky) U.uFogColorSky.value.fromArray(options.fog.sky);
      if (options.fog.ground) U.uFogColorGround.value.fromArray(options.fog.ground);
      U.uFogSunGain.value = options.fog.sunGain ?? 0.28;
      U.uDepthDesat.value = options.fog.desat ?? 0.48;
      U.uDepthFlatten.value = options.fog.flatten ?? 0.14;
    }
    if (options.sunDirection) U.uSunDir.value.copy(options.sunDirection);
    if (options.sunColor) U.uSunColorFog.value.fromArray(options.sunColor);
    U.uDamage.value = options.damage ?? 0;
    U.uHitDisorientation.value = this.reducedMotion?.matches ? 0 : Math.max(0, Math.min(1, options.hitDisorientation || 0));
    this.hitTime += Math.max(0, options.dt || 0);
    const hitPhase = this.hitTime * Math.PI * 2 * HIT_DISORIENTATION.swayHz;
    U.uHitOffset.value.set(HIT_DISORIENTATION.ghostOffsetUv
      + Math.sin(hitPhase) * HIT_DISORIENTATION.swayUv,
      Math.cos(hitPhase) * HIT_DISORIENTATION.swayUv);
    U.uFade.value = options.fade ?? 0;
    U.uEyeClosure.value = options.eyeClosure ?? 0;
    // 眼皮透光（近爆的闭眼，Script_Main.BlastLidGlow）：不给就是 0，闭眼仍是全黑（开场那套不变）。
    if (options.lidGlow) U.uLidGlow.value.fromArray(options.lidGlow); else U.uLidGlow.value.set(0, 0, 0);
    // 近爆眨眼的软边与整体变暗（Script_Main.BlastLidEdge）：不给就是开场那套画出来的眼皮。
    U.uLidSoft.value.fromArray(LidSoftArray(options.lidEdge));
    // 透光跟着画面亮度走（Script_Main.BlastLidLight）与火光残影（Script_Main.BlastAfterimage）：不给就是固定颜色 / 不画。
    U.uLidLight.value.fromArray(LidLightArray(options.lidLight));
    const afterimage = AfterimageArrays(options.afterimage);
    U.uAfterimage.value.fromArray(afterimage.shape);
    U.uAfterimageAmp.value.fromArray(afterimage.amp);
    const concussion=options.concussion,perception=OPENING_PERCEPTION;
    const pixelScale=ctx.height/perception.referenceHeight;
    U.uConcussion.value.set(Math.max(0,Math.min(1,concussion?.amount||0)),
      Math.max(0,Math.min(1,concussion?.focus||0)),perception.blurPx*pixelScale,
      this.reducedMotion?.matches?0:perception.ghostPx*pixelScale);
    // 01–02 storyboard lens (Script_OpeningLens.ApplyLensToPost); absent = off.
    U.uRadialBlur.value = this.reducedMotion?.matches ? 0 : Math.max(0, options.radialBlur || 0);
    const daze = options.sideDaze;
    U.uSideDaze.value.set(daze?.side < 0 ? -1 : 1, Math.max(0, Math.min(1, daze?.amount || 0)) * (this.reducedMotion?.matches ? .5 : 1));
    // 02 cheek cut: the lens's (Blade .. Check), after the hand-back the concussion residue's (Script_OpeningStoryboards).
    const cheek = options.cheekCut || options.concussion?.cheek || null;
    U.uCheekCut.value.set(this.reducedMotion?.matches ? Math.min(.35, cheek?.flash || 0) : Math.max(0, Math.min(1, cheek?.flash || 0)),
      Math.max(0, Math.min(1, cheek?.blood || 0)), Math.max(0, Math.min(1, cheek?.opacity || 0)));
    const blood = options.bloodEdge;
    if (blood?.strength > 0) {
      U.uBloodEdge.value.set(blood.tint[0], blood.tint[1], blood.tint[2], Math.min(1, blood.strength));
      U.uBloodCorners.value.fromArray(blood.corners);
    } else U.uBloodEdge.value.w = 0;
    U.uDofStrength.value = options.dofStrength ?? 0;
    U.uDofFocus.value = options.dofFocus ?? 1.5;
    U.uDofRange.value = options.dofRange ?? 2.8;
    U.uDofMaxPx.value = options.dofMaxPx ?? 11.0;
    U.uNearDofStrength.value = options.nearDofStrength ?? 0;
    U.uNearDofFocus.value = options.nearDofFocus ?? 1.6;
    U.uNearDofRange.value = options.nearDofRange ?? 0.85;
    U.uNearDofMaxPx.value = options.nearDofMaxPx ?? 4.5;
    U.uFrame.value = ctx.frame;
    U.uProjScale.value.copy(ctx.projScale);
    U.uInvView.value.copy(ctx.invView);
    U.uMotionScale.value = ctx.preset.motionBlur && ctx.hasPrev
      ? (options.motionBlur ?? 0.15) : 0;
    U.uPrevViewProjection.value.copy(ctx.prevViewProjection);

    // --- SEGMENT exposure / color-grade / encode 的本帧接线 -----------------
    // 曝光增益：自动曝光在跑就是它那张 1×1，没跑就是纯白（乘出来精确 1.0）。
    const dt = Math.max(0, Math.min(0.1, options.dt ?? 0));
    this.refractionTime += dt;
    // 空间后处理区域（Post Volume）混合覆盖
    const vol = options.postVolume ?? this.pipeline.postVolume ?? null;
    if (vol) {
      if (Number.isFinite(vol.exposureMul)) U.uExposure.value *= vol.exposureMul;
      if (Number.isFinite(vol.bloomMul)) U.uBloomStrength.value *= vol.bloomMul;
      if (Number.isFinite(vol.vignetteAdd)) U.uVignette.value = Math.max(0, U.uVignette.value + vol.vignetteAdd);
      if (Number.isFinite(vol.satMul)) U.uSaturation.value *= vol.satMul;
    }
    U.uExposureTex.value = this.pipeline.ExposureTexture;
    // 局部色调映射与暗视觉 Purkinje 偏移
    const expPass = this.pipeline.exposurePass;
    const localOn = !!(this.pipeline.localTonemapEnabled && expPass?.localLumActive);
    U.uLocalLum.value = localOn ? expPass.LocalLumTexture : this.whitePixel;
    if (localOn) {
      U.uLocalTonemap.value.set(
        LOCAL_TONEMAP.shadowLift, LOCAL_TONEMAP.highlightCompress,
        LOCAL_TONEMAP.maxLiftEv, LOCAL_TONEMAP.maxCompressEv,
      );
    } else {
      U.uLocalTonemap.value.set(0, 0, 0, 0);
    }
    const isNight = options.skyPreset === "night" || options.skyPreset === "firstLevelNight";
    const basePurkinje = Number.isFinite(options.purkinje) ? options.purkinje : LOCAL_TONEMAP.purkinje;
    const purkinjeValue = basePurkinje > 0 ? basePurkinje : (isNight ? LOCAL_TONEMAP.nightPurkinje : 0);
    U.uPurkinje.value = (this.pipeline.localTonemapEnabled && ctx.preset.localTonemap !== false)
      ? purkinjeValue : 0;

    U.uTonemap.value = this.pipeline.tonemapMode === "agx" ? 1 : 0;
    U.uFilmLook.value = FilmLookIndex(this.pipeline.filmLookMode);

    // 镜头进光 + 35mm 光渗 + 5 谱段色散 + 近爆动态灰尘 + 冲击波/热浪折射
    const opticsOn = this.pipeline.filmOpticsEnabled !== false && ctx.preset.filmOptics !== false;
    U.uSpectralCa.value = opticsOn && FILM_OPTICS.spectralCa ? 1 : 0;
    U.uHalation.value = opticsOn ? FILM_OPTICS.halation * (vol?.halationMul ?? 1) : 0;
    U.uHalationThreshold.value = FILM_OPTICS.halationThreshold;
    // 折射相位由 ctx.frame 决定论驱动（与颗粒/TAA 同源），保证 StepFrames 复现时逐比特一致。
    U.uRefractionTime.value = ctx.frame / 60;
    U.uAspect.value = ctx.outputWidth / Math.max(1, ctx.outputHeight);

    const reduced = !!this.reducedMotion?.matches;
    if (dt > 0 && this.blastDust > 0) {
      this.blastDust *= Math.exp(-dt / Math.max(0.5, FILM_OPTICS.blastDustDecayS));
      if (this.blastDust < 0.005) this.blastDust = 0;
    }
    U.uBlastDust.value = opticsOn ? this.blastDust * FILM_OPTICS.blastDustBoost : 0;

    // 爆炸冲击波环更新与投影
    for (let i = 0; i < 4; i += 1) U.uShockwaves.value[i].set(0, 0, 0, 0);
    if (opticsOn && !reduced && this.shockwaves.length > 0 && ctx.camera) {
      let slot = 0;
      for (let i = this.shockwaves.length - 1; i >= 0; i -= 1) {
        const sw = this.shockwaves[i];
        sw.age += dt;
        if (sw.age >= sw.duration) { this.shockwaves.splice(i, 1); continue; }
        if (slot >= 4) continue;
        this._tmpView.copy(sw.position).applyMatrix4(ctx.view);
        if (-this._tmpView.z <= 0.1) continue;
        this._tmpProj.copy(sw.position).project(ctx.camera);
        const sx = this._tmpProj.x * 0.5 + 0.5;
        const sy = this._tmpProj.y * 0.5 + 0.5;
        if (sx < -0.5 || sx > 1.5 || sy < -0.5 || sy > 1.5) continue;
        const p = sw.age / sw.duration;
        const distScale = Math.min(1.4, 14 / Math.max(3, -this._tmpView.z));
        const ringR = (0.04 + p * 0.72) * Math.max(0.5, distScale);
        const amp = (1 - p) * (1 - p) * 0.024 * sw.intensity * distScale * FILM_OPTICS.shockwaveGain;
        U.uShockwaves.value[slot++].set(sx, sy, ringR, Math.min(0.042, amp));
      }
    }

    // 火源上方热浪空气折射（复用 LensFlare 追踪的燃烧火源，零额外扫描）
    const flare = this.pipeline.lensFlarePass;
    for (let i = 0; i < 4; i += 1) U.uHeatSources.value[i].set(0, 0, 0, 0);
    if (opticsOn && !reduced && FILM_OPTICS.heatHaze > 0 && flare?.source?.fireSources && ctx.camera) {
      let slot = 0;
      for (const source of flare.source.fireSources.values()) {
        if (slot >= 4) break;
        if (!source || source.emitterVisible === false || !(source.currentIntensity > 0.6)) continue;
        this._tmpView.copy(source.position).applyMatrix4(ctx.view);
        const z = -this._tmpView.z;
        if (z <= 0.4 || z > 42) continue;
        this._tmpProj.copy(source.position).project(ctx.camera);
        if (Math.max(Math.abs(this._tmpProj.x), Math.abs(this._tmpProj.y)) > 1.15) continue;
        const screenR = Math.min(0.28, Math.max(0.03, (1.4 / z) * ctx.projScale.y * 0.5));
        const amp = Math.min(0.0038, 0.0022 * FILM_OPTICS.heatHaze * Math.min(1.5, source.currentIntensity / 6) * Math.min(1, 16 / z));
        U.uHeatSources.value[slot++].set(this._tmpProj.x * 0.5 + 0.5, this._tmpProj.y * 0.5 + 0.5, screenR, amp);
      }
    }

    U.uFlare.value = flare.Texture;
    U.uFlareStrength.value = flare.active ? flare.strength : 0;
    U.uDirtStrength.value = flare.active ? flare.dirtStrength : 0;
    if (U.uDirtStrength.value > 0 || U.uBlastDust.value > 0) U.uDirt.value = flare.DirtTexture;
    // 3D LUT：参数变了才重烘（换时段或切换胶片风格），其余帧只是取同一张纹理。
    if (this.pipeline.lutEnabled) {
      if (this._GradeChanged(U) || !this._lutTexture) {
        this._lutTexture = this.lutCache.Get(GradeFromUniforms(U));
      }
      U.uLut.value = this._lutTexture;
      U.uLutAmount.value = this.lutAmount;
    } else {
      U.uLutAmount.value = 0;
    }
    ctx.blitter.Blit(this.material, this.target);
  }

  Dispose() {
    if (this.target) this.target.dispose();
    this.material.dispose();
    this.whitePixel.dispose();
    this.lutCache.Dispose();
  }
}
