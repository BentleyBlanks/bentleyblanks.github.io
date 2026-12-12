// 贴图资产清单（纯数据，零 three）。口径：docs/Data_TextureAssetStandard.md；门禁：Script_TextureStandardsTest.mjs。
//
// Texture/ 下**每一个文件**（含子目录、说明与工具）都在这里登记一次，门禁逐一核对磁盘 ↔ 清单、尺寸、
// 命名、格式、套件完整、来源、消费方、烘焙记录与体积预算。新增贴图的流程（生成 → 烘焙 → 登记 → 测试）
// 见规范文档 §7；`_import/Script_BakePbrTexture.py` 烘完会打印一条可直接粘贴的条目骨架。
//
// 条目字段（每套一条）：
//   id          套名（DescriptivePascalCase；文件名 Texture_<id><Channel>.webp）
//   kind        见 TEXTURE_KINDS（material / terrainLayer / decal / vfx / detail / print / hud / menu / icon / environment / bakeInput / doc / tool）
//   tier        见 TEXTURE_TIERS：boot（开机 PBR_SETS）/ level:<LevelId>（该关建场时按需）/ lazy（首次用到时）/ fx / ui / editor / offline
//   files       [[相对 Texture/ 的路径, 通道, 宽, 高], ...]；通道见 TEXTURE_CHANNELS
//   toneClass   定色类（_import/Data_TextureBakePresets.json 的 classes）；null 须写 toneReason
//   metersPerTile  一张图在世界里铺多少米；null = 作者 UV 图集（不查平铺指标）
//   normalConvention  "gl"（默认）| "terrain"（地形 / 壕沟数组，绿 = 图像下方）
//   ormFrom     没有自己的 ORM 时借谁的（PBR_SETS 的 fallback 或 LoadExternalBaseNormal）
//   packing     Mask / Detail 各通道的语义
//   bake        产出它的脚本（仓库相对 Taierzhuang1938/）
//   bakeRecord  _import/TextureBakes/Texture_<id>.json（Script_BakePbrTexture 写；非 legacy 的 material / terrainLayer 必填）
//   source      { provider, date, ref, prompt, license, note }；provider 见 TEXTURE_PROVIDERS
//   consumers   [{ file, token }]：file 里必须真的出现 token（门禁逐条核对）
//   sizeReason / budgetReason  超尺寸 / 超体积的登记理由
//   assetBudgetBytes  某套已单列额度的更严格上限；门禁同时检查该套与全局预算
//   legacy      字符串 = 历史遗留、暂不满足规范的理由。**legacy 名单只许变短**（门禁里有冻结名单）
//   note        备注

/** 通道后缀与打包语义。色彩空间是给消费方的约定：sRGB 贴图设 SRGBColorSpace，其余 NoColorSpace。 */
export const TEXTURE_CHANNELS = Object.freeze({
  Base: { colorSpace: "srgb", meaning: "反照率 RGB；带 A 时 A = 镂空 / 不透明度" },
  Normal: { colorSpace: "linear", meaning: "切线空间法线 rgb = n*0.5+0.5；gl 约定绿 = 图像上方（three flipY=true 路径），terrain 约定绿 = 图像下方" },
  Orm: { colorSpace: "linear", meaning: "R = AO，G = 粗糙度，B = 金属（glTF 顺序）" },
  Orh: { colorSpace: "linear", meaning: "R = AO，G = 粗糙度，B = 高度（地形 / 壕沟数组；没有金属）" },
  Mask: { colorSpace: "linear", meaning: "数据遮罩 / 噪声；各通道语义写在条目 packing 里" },
  Detail: { colorSpace: "linear", meaning: "细节层打包；各通道语义写在条目 packing 里" },
  Atlas: { colorSpace: "srgb", meaning: "序列帧 / 多格图集（颜色）" },
  Image: { colorSpace: "srgb", meaning: "整张画面：HUD、菜单、印刷品、图标（CSS / DOM 或平面贴片）" },
  Environment: { colorSpace: "linear", meaning: "HDR 环境图（白名单扩展名 .hdr）" },
  BaseColor: { colorSpace: "srgb", meaning: "legacy：glTF 通道名，只允许在 bakeInput" },
  MetallicRoughness: { colorSpace: "linear", meaning: "legacy：glTF 通道名，只允许在 bakeInput" },
  Doc: { colorSpace: null, meaning: "与贴图同目录的说明（Data_*.md）" },
  Tool: { colorSpace: null, meaning: "legacy：生成脚本（应放 _import/）" },
});

/** 类别：决定命名、格式、尺寸与完整性规则（Script_TextureStandardsTest 按它分支）。 */
export const TEXTURE_KINDS = Object.freeze({
  lightmap: "独立 UV 的静态辐照度图集；反照率保持分离",
  material: "平铺或 UV 贴图的 PBR 材质套（Base + Normal + Orm|Orh）",
  terrainLayer: "地形 / 壕沟纹理数组的一层（Base + Normal + Orh，terrain 法线约定）",
  decal: "贴花、弹痕、镂空卡片（Base 带 A 或 Mask）",
  vfx: "特效序列帧、遮罩、噪声",
  detail: "细节层打包图（叠在别的材质上）",
  print: "印刷品 / 海报 / 纸品（平面贴片，非 2 的幂可以）",
  hud: "HUD 叠层与 HUD 图标（CSS / DOM）",
  menu: "菜单插画（CSS / DOM）",
  icon: "图标（Icon_*）",
  environment: "HDR 环境图",
  bakeInput: "只给离线烘焙用的中间图（不该在 Texture/，legacy）",
  doc: "贴图说明",
  tool: "生成脚本（不该在 Texture/，legacy）",
});

/** 加载层级。boot 的字节由 Script_BootPayloadTest 管（14 MB），level:<id> 的按需集由 Data_LevelTextureSets 管（每关单独预算）。 */
export const TEXTURE_TIERS = Object.freeze({
  boot: "开机必需：Script_Main.PBR_SETS",
  level: "关卡按需：level:<LevelId>，该关建场时下载（新贴图默认走 MaterialLibrary.LoadLevelSets）",
  lazy: "首次用到时懒加载（外部道具、军装细节、GLB 外链）",
  fx: "特效系统初始化时加载",
  ui: "HUD / 菜单 CSS 或 DOM 图片",
  editor: "编辑器 / 工作台专用",
  offline: "运行时不请求（离线输入、说明、搁置资产）",
});

export const TEXTURE_PROVIDERS = Object.freeze({
  lovart: { generative: true, label: "Lovart（本轮用户指定）" },
  imagegen: { generative: true, label: "OpenAI 内置 imagegen" },
  openaiImageApi: { generative: true, label: "OpenAI Image API" },
  jimeng: { generative: true, label: "即梦 Seedream" },
  polyhaven: { generative: false, label: "Poly Haven（CC0）" },
  cc0: { generative: false, label: "其它 CC0 下载" },
  sourcePack: { generative: false, label: "第三方素材包 / 模型源包（许可写在 license）" },
  user: { generative: false, label: "用户提供" },
  procedural: { generative: false, label: "程序生成（写明脚本）" },
});

/**
 * 体积预算（字节）。boot 总额以 Script_BootPayloadTest 为准（这里不重复）；
 * 按需集：每关总额与每套上限在 Data_LevelTextureSets；这里是**整层**（含历史 legacy）上限。
 */
// Three user-requested archive sources add 158.4 KiB after native-size conversion.
// Their small allowance belongs only to the lazy archive, never the boot payload.
const HISTORY_SOURCE_ADDITIONS_BYTES = 192 * 1024;
// Hero receiver: 2K base/normal with independent blued-steel micrograin and
// shallow factory/contact detail. +128 KiB over the original ZB-26 allowance;
// no new runtime maps, material draws, boot payload or per-file/set limits.
const ZB26_AUTHOR_ATLAS_BYTES = 640 * 1024;
// User-required four 1024 maps for the independent thin-sheet asset: 1,049,760
// bytes including its lossless story mask. PBR maps are rebuild sources and
// embedded in the GLB; this allowance adds no boot/level network requests.
const SINGLE_BLANKET_ASSET_BYTES = 1024 * 1024;
// 2026-12-06 user-requested 1938 Sichuan Army blanket upgrade: richer Scheme 7
// woven/exposed-batting base (+101 KiB offline) + lazy Scheme 4 alternate albedo
// (136 KiB, only loaded when toggling Scheme 4 in Cloth Range DragLab; 0 boot/level bytes).
const SINGLE_BLANKET_SCHEME4_BYTES = 256 * 1024;
// 2026-10-22 白盒关卡编辑器的河沟示意两张反照率（泥 ~300 KB、水 ~60 KB，tier=editor）：只有 ?editor=blockout 下载，
// 不进 boot / level 预算；全目录原本就顶着上限（63.79 / 63.81 MB），按它们的体积单列 384 KB。
const EDITOR_CREEK_SKETCH_BYTES = 384 * 1024;
// The refined bridge steel set occupies 322,774 bytes; sleeper, end-grain,
// stone, damp stone and deck-plank sets total 2,026,518 bytes. These are
// embedded in the standalone bridge GLB; they add no boot or level requests.
const BEISHAHE_METAL_ASSET_BYTES = 384 * 1024;
const BEISHAHE_SURFACE_ASSET_BYTES = 1982 * 1024;
// Separate 1024 truss-steel set: 365,882 bytes. A 512 comparison visibly
// softened close rivet/paint detail. This bounded allowance is for the
// standalone bridge's embedded material, not an added boot or level request.
const BEISHAHE_TRUSS_FINISH_BYTES = 384 * 1024;
// The requested pier maintenance layers share one 334,084-byte PBR set.
// This standalone-model allowance does not add boot or level requests.
const BEISHAHE_MAINTENANCE_ASSET_BYTES = 384 * 1024;
// Three PBR layers loaded by the east track preview only.
const EAST_TRACK_TERRAIN_BYTES = 640 * 1024;
// The sunken-road preview loads these two 1024² surface sets on demand.
// Preserve the cut-face and fine root detail within a separate 650 KiB limit.
const AIRCRAFT_DITCH_TERRAIN_BYTES = 650 * 1024;
// Special pull-cord cookable stick grenade (ExplosionRange): 512² spark/smoke VFX atlases + 512²/256² tactical wrap/cord PBR (243 KiB total, lazy/fx only).
const TIMED_GRENADE_ASSETS_BYTES = 256 * 1024;
// The direct-hit PNG and its source note add less than 20 KiB to a full texture directory.
const HUD_DAMAGE_ARC_BYTES = 20 * 1024;
// First-person blade blood stain + gravity rivulet 1024² RGBA packed detail map (287 KiB, lazy only, 0 boot payload).
const BLADE_BLOOD_DETAIL_BYTES = 300 * 1024;
// Type 11 uses a 2K base atlas for the receiver and hopper finish, with 1K normal and ORM.
const TYPE11_EXTERIOR_BYTES = 980 * 1024;
// Type 92 atlas: 1K base and normal, 512 packed ORM; loaded with the game model.
const TYPE92_HMG_EXTERIOR_BYTES = 464 * 1024;
export const TEXTURE_BUDGETS = Object.freeze({
  setBytes: 1024 * 1024,             // 非 legacy 的 material / terrainLayer 一套（Base+Normal+Orm）
  singleBytes: 600 * 1024,           // 非 legacy 单张（Base / Normal / Orm）
  vfxSingleBytes: 1024 * 1024,       // 非 legacy 特效单张
  pngMaxBytes: 64 * 1024,            // 非 legacy 允许 PNG 的图标 / HUD 小图上限
  // 各层整层上限：2026-09-28 清理后的实测值 + 小余量；level:FirstLevel 额外留出 Data_LevelTextureSets 的 6 MB 按需集。
  // 抬这些数是决定不是手续（同 Script_BootPayloadTest 的口径）：先问这张图凭什么这么大。
  tierBytes: Object.freeze({
    "level:FirstLevel": 12 * 1024 * 1024,
    "level:TanketteAdvanceEastTrack": EAST_TRACK_TERRAIN_BYTES,
    "level:AircraftEvacuationDitch": AIRCRAFT_DITCH_TERRAIN_BYTES,
    fx: 6.5 * 1024 * 1024,
    // ui：2026-09-30 加载画面报纸剪报 11 张 ~2 MB 入库，玩家每次开机只下其中 1 张（~0.2 MB），所以整层上限抬到 5.5 MB。
    // 2026-10-06: 11 matched PBR pairs total 2.28 MiB; only one pair per boot.
    ui: 7.5 * 1024 * 1024,
    // Dedicated command-room set adds 2.5 MB: three PBR sets and two legible print props.
    // Loaded with the title menu, never promoted into the shared boot PBR_SETS.
    // 2026-10-05: seven campaign maps + three historical papers add about 4 MB.
    // Only the selected pair is requested (< 1 MB), not the whole campaign set.
    lazy: 14 * 1024 * 1024 + HISTORY_SOURCE_ADDITIONS_BYTES + ZB26_AUTHOR_ATLAS_BYTES + BEISHAHE_METAL_ASSET_BYTES + BEISHAHE_SURFACE_ASSET_BYTES + BEISHAHE_TRUSS_FINISH_BYTES + BEISHAHE_MAINTENANCE_ASSET_BYTES + TIMED_GRENADE_ASSETS_BYTES + BLADE_BLOOD_DETAIL_BYTES + TYPE11_EXTERIOR_BYTES + TYPE92_HMG_EXTERIOR_BYTES + SINGLE_BLANKET_SCHEME4_BYTES, // Also includes lossless command-room irradiance.
    // editor：2026-10-22 白盒编辑器河沟示意加两张 1024 反照率（泥 ~300 KB、水 ~60 KB），只在 ?editor=blockout 下载，玩家不碰；上限抬到 1 MB。
    editor: 1 * 1024 * 1024,
  }),
  totalBytes: 62 * 1024 * 1024 + HISTORY_SOURCE_ADDITIONS_BYTES + ZB26_AUTHOR_ATLAS_BYTES
    + SINGLE_BLANKET_ASSET_BYTES + SINGLE_BLANKET_SCHEME4_BYTES + EDITOR_CREEK_SKETCH_BYTES + BEISHAHE_METAL_ASSET_BYTES
    + BEISHAHE_SURFACE_ASSET_BYTES + BEISHAHE_TRUSS_FINISH_BYTES + BEISHAHE_MAINTENANCE_ASSET_BYTES
    + EAST_TRACK_TERRAIN_BYTES + AIRCRAFT_DITCH_TERRAIN_BYTES + TIMED_GRENADE_ASSETS_BYTES
    + HUD_DAMAGE_ARC_BYTES + BLADE_BLOOD_DETAIL_BYTES + TYPE11_EXTERIOR_BYTES + TYPE92_HMG_EXTERIOR_BYTES,
});

export const TEXTURE_MANIFEST = Object.freeze([
  {
    id: "BeishaheDeckPlank", kind: "material", tier: "lazy", toneClass: "weatheredWood", metersPerTile: 1,
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_BeishaheDeckPlank.json",
    source: { provider: "imagegen", date: "2026-10-28", ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-7b00098a-f1f4-45a0-9c58-6ca80e9753cf", prompt: "_import/Prompts/Texture_BeishaheDeckPlank.txt", note: "采用V4单块旧木纹生成图；图像V方向与每块板的长轴一致，实物板缝由几何表示。原图、提示及先前试验源图留OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishaheDeckPlank" }],
    files: [["Texture_BeishaheDeckPlankBase.webp", "Base", 1024, 1024], ["Texture_BeishaheDeckPlankNormal.webp", "Normal", 512, 512], ["Texture_BeishaheDeckPlankOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "BeishahePierDamp", kind: "material", tier: "lazy", toneClass: "stone", metersPerTile: 1,
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_BeishahePierDamp.json",
    source: { provider: "imagegen", date: "2026-10-30", ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-948910cc-5972-4a8a-a61f-6681e3ecbea4; exec-089849f8-c5f5-4dfa-9e46-c98595de6f25", prompt: "_import/Prompts/Texture_BeishahePierDamp.txt", note: "湿石源由V2凿面石材80%和生成潮痕石面20%组成，保留较大凿痕；墩底斑驳及受潮为设计推定，非1938年水位证据。源图留OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishahePierDamp" }],
    files: [["Texture_BeishahePierDampBase.webp", "Base", 1024, 1024], ["Texture_BeishahePierDampNormal.webp", "Normal", 512, 512], ["Texture_BeishahePierDampOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "BeishaheSleeper", kind: "material", tier: "lazy", toneClass: "weatheredWood", metersPerTile: 1,
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_BeishaheSleeper.json",
    source: { provider: "imagegen", date: "2026-10-27", ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-dd4ef4dd-49dc-4409-b968-3569db9db864", prompt: "_import/Prompts/Texture_BeishaheSleeper.txt", note: "灰褐旧枕木长纹，纹理竖向对应木枕长轴；源图留OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishaheSleeper" }],
    files: [["Texture_BeishaheSleeperBase.webp", "Base", 1024, 1024], ["Texture_BeishaheSleeperNormal.webp", "Normal", 512, 512], ["Texture_BeishaheSleeperOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "BeishaheSleeperEnd", kind: "material", tier: "lazy", toneClass: null, metersPerTile: null,
    toneReason: "Individual sleeper end grain, not a seamless whole-surface tile",
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_BeishaheSleeperEnd.json",
    source: { provider: "imagegen", date: "2026-10-27", ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-10adc995-95d2-48ae-974c-a71d849f41e7", prompt: "_import/Prompts/Texture_BeishaheSleeperEnd.txt", note: "独立木枕端面年轮与细裂；0.25米端面以256像素贴图对应。源图留OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishaheSleeperEnd" }],
    files: [["Texture_BeishaheSleeperEndBase.webp", "Base", 256, 256], ["Texture_BeishaheSleeperEndNormal.webp", "Normal", 128, 128], ["Texture_BeishaheSleeperEndOrm.webp", "Orm", 128, 128]],
  },
  {
    id: "BeishahePierStone", kind: "material", tier: "lazy", toneClass: "stone", metersPerTile: 1,
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_BeishahePierStone.json",
    source: { provider: "imagegen", date: "2026-10-28", ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-948910cc-5972-4a8a-a61f-6681e3ecbea4", prompt: "_import/Prompts/Texture_BeishahePierStone.txt", note: "采用保留的V2凿面石材源图，以较大低频处理尺度保留凿痕和矿物斑块，逐块旋转UV；砌缝由实体几何表达。材质为设计推定。源图留OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishahePierStone" }],
    files: [["Texture_BeishahePierStoneBase.webp", "Base", 1024, 1024], ["Texture_BeishahePierStoneNormal.webp", "Normal", 512, 512], ["Texture_BeishahePierStoneOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "BeishaheMasonryWash", kind: "material", tier: "lazy", toneClass: "agedMasonryWash", metersPerTile: 1,
    assetBudgetBytes: BEISHAHE_MAINTENANCE_ASSET_BYTES,
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_BeishaheMasonryWash.json",
    source: { provider: "imagegen", date: "2026-10-31", ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-f8ac4c67-2d5b-4330-92e6-abf1086e0292", prompt: "_import/Prompts/Texture_BeishaheMasonryWash.txt", note: "V53用新生成的石面矿物残留研究重烘细颗粒刷层，1.2毫米高度范围、较弱细部起伏；基础干湿石材不替换。刷层、补刷与磨耗仍为制作推定，非原桥维修或涂装证据，源图留OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishaheMasonryWash" }],
    files: [["Texture_BeishaheMasonryWashBase.webp", "Base", 1024, 1024], ["Texture_BeishaheMasonryWashNormal.webp", "Normal", 512, 512], ["Texture_BeishaheMasonryWashOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "BeishaheSteel", kind: "material", tier: "lazy", toneClass: "wornSteel",
    metersPerTile: 1,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_BeishaheSteel.json",
    source: { provider: "imagegen", date: "2026-10-27",
      ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-7588ae36-2a97-466d-9d20-b20296e0b27b; exec-9f89a6c8-3c62-4def-a82d-56558531bba7",
      prompt: "_import/Prompts/Texture_BeishaheSteel.txt",
      note: "内置 imagegen 的 V2 平整漆面与 V3 局部锈蚀源图按 60/40 混合后烘焙；用于独立桥梁的轨身，未加入开机或第一关贴图集。源图与 .blend 留 OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishaheSteel" }],
    files: [
      ["Texture_BeishaheSteelBase.webp", "Base", 1024, 1024],
      ["Texture_BeishaheSteelNormal.webp", "Normal", 512, 512],
      ["Texture_BeishaheSteelOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "BeishaheTrussSteel", kind: "material", tier: "lazy", toneClass: "weatheredBridgeSteel",
    metersPerTile: 1,
    assetBudgetBytes: BEISHAHE_TRUSS_FINISH_BYTES,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_BeishaheTrussSteel.json",
    source: { provider: "imagegen", date: "2026-10-30",
      ref: "Codex 01a1770c-f0ab-7f00-a260-29352e71db1d; exec-efc46d68-68a2-40d4-96e6-5bdbc1f12f38",
      prompt: "_import/Prompts/Texture_BeishaheTrussSteel.txt",
      note: "按用户修正生成的深灰黑旧保护涂层钢面，供独立桥桁架和支座使用；不再采用现代照片的红褐锈色，不作为北沙河原桥漆色证据。轨身沿用独立的中性钢材。源图与 .blend 留 OneDrive。" },
    consumers: [{ file: "_blender/Script_BuildBeishaheBridge.py", token: "BeishaheTrussSteel" }],
    files: [["Texture_BeishaheTrussSteelBase.webp", "Base", 1024, 1024], ["Texture_BeishaheTrussSteelNormal.webp", "Normal", 512, 512], ["Texture_BeishaheTrussSteelOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "SingleBlanket", kind: "material", tier: "offline",
    toneClass: null, metersPerTile: null,
    toneReason: "Non-repeating UV atlas of the user-approved five-patch thin cotton sheet; physical aspect restored by the mesh",
    normalConvention: "gl", bake: "_import/Script_SingleBlanketTextureBake.py",
    bakeRecord: "_import/TextureBakes/Texture_SingleBlanket.json",
    source: { provider: "imagegen", date: "2026-10-18", prompt: "_import/Prompts/Texture_SingleBlanket.txt",
      note: "Approved V3 top-view pixels projected into the UV atlas on 2026-10-20; source RGB and prior imagegen alpha retained for deterministic reconstruction" },
    consumers: [{ file: "_blender/Script_SingleBlanketBake.py", token: "Texture_SingleBlanket" }],
    files: [["Texture_SingleBlanketBase.webp", "Base", 1024, 1024],
      ["Texture_SingleBlanketNormal.webp", "Normal", 1024, 1024], ["Texture_SingleBlanketOrm.webp", "Orm", 1024, 1024]],
    note: "Rebuild sources; embedded in Model_SingleBlanket.glb, no separate boot or level requests. 2026-10-23 cloth pass: Base opaque with hem and softened imagegen relief; the near-flat atlas Normal is no longer used by the GLB, which repeats the 0.25 m DetailNormal (creases + plain weave) via KHR_texture_transform",
  },
  {
    id: "SingleBlanketDetailNormal", kind: "detail", tier: "offline",
    packing: "RGB tangent-space normal (OpenGL +Y), lossless; 0.25 m square repeat: 110 soft crease ridges + ~2 mm plain weave",
    bake: "_import/Script_SingleBlanketTextureBake.py",
    source: { provider: "procedural", date: "2026-10-23", ref: "_import/Script_SingleBlanketTextureBake.py" },
    consumers: [{ file: "_blender/Script_SingleBlanketBake.py", token: "Texture_SingleBlanket" }],
    files: [["Texture_SingleBlanketDetailNormal.webp", "Detail", 512, 512]],
    note: "Embedded in Model_SingleBlanket.glb as normalTexture with KHR_texture_transform 5.6 x 7.6; the cloth solver's 11-13 cm bone grid cannot fold finer than this",
  },
  {
    id: "SingleBlanketStoryMask", kind: "decal", tier: "offline",
    packing: "R=mud, stronger at edges/tail; G=blood from pelvis toward head; B=0; lossless linear data",
    bake: "_import/Script_SingleBlanketTextureBake.py",
    source: { provider: "procedural", date: "2026-10-19", ref: "_import/Script_SingleBlanketTextureBake.py" },
    consumers: [{ file: "_import/Script_SingleBlanketTextureBake.py", token: "Texture_SingleBlanketMask.webp" }],
    files: [["Texture_SingleBlanketMask.webp", "Mask", 1024, 1024]],
    note: "Independent story mask, deliberately absent from the GLB material",
  },
  {
    id: "SingleBlanketScheme4", kind: "print", tier: "lazy",
    source: { provider: "imagegen", date: "2026-12-06", prompt: "_import/Prompts/Texture_SingleBlanket.txt",
      note: "1938 Sichuan Army slate-grey coarse cotton military single blanket (Scheme 4) with vertical basting and faded indigo military stamp; shares SingleBlanket DetailNormal & ORM" },
    consumers: [{ file: "Script_ClothRangeDragLab.mjs", token: "Texture_SingleBlanketScheme4Base.webp" }],
    files: [["Texture_SingleBlanketScheme4Base.webp", "Base", 1024, 1024]],
    note: "Alternate Scheme 4 albedo for live Cloth Range DragLab comparison alongside the default Scheme 7 baked blanket",
  },
  {
    id: "CommandRoomLighting", kind: "lightmap", tier: "lazy",
    packing: "Lossless RGB = sRGB(linear diffuse irradiance / 16); UV1; direct + indirect, no albedo",
    bake: "_blender/Script_BakeCommandRoomLighting.py",
    source: { provider: "procedural", date: "2026-10-04", ref: "_blender/Script_BakeCommandRoomLighting.py" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomLighting" }],
    files: [["Texture_CommandRoomLightingImage.webp", "Image", 2048, 2048]],
    note: "Blender Cycles irradiance only; separate from Imagegen PBR material textures. Lossless WebP with pixel-exact RGB round-trip; lossy YUV chroma is amplified into colored blocks. Encoded by _import/Script_EncodeCommandRoomLighting.py.",
  },
  {
    id: "CommandRoomFarmland", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomFarmland.py", bakeRecord: "_import/TextureBakes/Texture_CommandRoomFarmland.json",
    source: { provider: "imagegen", date: "2026-10-09", ref: "CommandRoom/FarmlandCoat20261009/Source/CommandRoomFarmland20261009.png", prompt: "_import/Prompts/Texture_CommandRoomFarmland.txt" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomFarmland" }],
    files: [["Texture_CommandRoomFarmlandImage.webp", "Image", 1672, 941]],
    note: "Approved distant field vista, on a far carrier behind the physical aperture and near branches; independent of room irradiance. Historical game illustration, not documentary photography.",
  },
  {
    id: "CommandRoomWood", kind: "material", tier: "lazy",
    toneClass: "weatheredWood", metersPerTile: 1.4, normalConvention: "gl",
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_CommandRoomWood.json",
    source: { provider: "imagegen", date: "2026-10-06", ref: "CommandRoom/Source/CommandRoomWoodDistressed.png", prompt: "_import/Prompts/Texture_CommandRoomWear.txt" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomWood" }],
    files: [["Texture_CommandRoomWoodBase.webp","Base",1024,1024],["Texture_CommandRoomWoodNormal.webp","Normal",512,512],["Texture_CommandRoomWoodOrm.webp","Orm",512,512]],
  },
  {
    id: "CommandRoomPlaster", kind: "material", tier: "lazy",
    toneClass: "limePlaster", metersPerTile: 1.8, normalConvention: "gl",
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_CommandRoomPlaster.json",
    source: { provider: "imagegen", date: "2026-10-07", ref: "CommandRoom/Source/CommandRoomIvoryLime20261007.png", prompt: "_import/Prompts/Texture_CommandRoomPlaster.txt" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomPlaster" }],
    files: [["Texture_CommandRoomPlasterBase.webp","Base",1024,1024],["Texture_CommandRoomPlasterNormal.webp","Normal",512,512],["Texture_CommandRoomPlasterOrm.webp","Orm",512,512]],
  },
  {
    id: "CommandRoomWallSurface", kind: "material", tier: "lazy",
    toneClass: null, metersPerTile: null, normalConvention: "gl",
    toneReason: "非平铺的白灰、土层、青砖组合墙面，明暗区域来自材质分区；光照另存 UV1 辐照度图。",
    sizeReason: "启动界面近景整面墙使用单张唯一图集，保留细碎剥落和砖上灰浆，2K 基色 / 1K 数据图。",
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_CommandRoomWallSurface.json",
    source: { provider: "imagegen", date: "2026-10-07", ref: "CommandRoom/Source/CommandRoomWallLime20261007.png", prompt: "_import/Prompts/Texture_CommandRoomWallLime.txt" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomWallSurface" }],
    files: [["Texture_CommandRoomWallSurfaceBase.webp","Base",2048,2048],["Texture_CommandRoomWallSurfaceNormal.webp","Normal",1024,1024],["Texture_CommandRoomWallSurfaceOrm.webp","Orm",1024,1024]],
  },
  {
    id: "CommandRoomCloth", kind: "material", tier: "lazy",
    toneClass: "menuCloth", metersPerTile: 0.25, normalConvention: "gl",
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_CommandRoomCloth.json",
    source: { provider: "imagegen", date: "2026-10-06", ref: "CommandRoom/Source/CommandRoomClothSerge.png", prompt: "_import/Prompts/Texture_CommandRoomWear.txt", note: "外衣使用 25 cm 细哔叽布样；1K 基色 / 512 数据图，独立 menuCloth 密度预算。" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomCloth" }],
    files: [["Texture_CommandRoomClothBase.webp","Base",1024,1024],["Texture_CommandRoomClothNormal.webp","Normal",512,512],["Texture_CommandRoomClothOrm.webp","Orm",512,512]],
  },
  {
    id: "CommandRoomCapCloth", kind: "material", tier: "lazy",
    toneClass: "menuCloth", metersPerTile: .25, normalConvention: "gl",
    bake: "_import/Script_BakePbrTexture.py", bakeRecord: "_import/TextureBakes/Texture_CommandRoomCapCloth.json",
    source: { provider: "imagegen", date: "2026-10-07", ref: "CommandRoom/Source/CommandRoomCapTwill20261007.png", prompt: "_import/Prompts/Texture_CommandRoomCapCloth.txt" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomCapCloth" }],
    files: [["Texture_CommandRoomCapClothBase.webp","Base",1024,1024],["Texture_CommandRoomCapClothNormal.webp","Normal",512,512],["Texture_CommandRoomCapClothOrm.webp","Orm",512,512]],
  },
  {
    id: "CommandRoomInkLabel", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomInkLabel.py",
    source: { provider: "imagegen", date: "2026-10-05", ref: "CommandRoom/Source/CommandRoomInkLabel.png", prompt: "_import/Prompts/Texture_CommandRoomInkLabel.txt" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomInkLabel" }],
    files: [["Texture_CommandRoomInkLabelImage.webp","Image",512,336]],
  },
  {
    id: "CommandRoomLetter", kind: "print", tier: "lazy",
    bake: "_import/Script_BakeCommandRoomPrints.py",
    source: { provider: "user", date: "2026-10-04", ref: "0471bcd3-badc-4edc-80e9-24d575ee34f3/image-1.png", license: "User-supplied approved Imagegen artwork for this game" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomLetter" }],
    files: [["Texture_CommandRoomLetterImage.webp","Image",1122,1402]],
  },
  {
    id: "CommandRoomMap", kind: "print", tier: "lazy",
    bake: "_import/Script_BakeCommandRoomPrints.py",
    source: { provider: "user", date: "2026-10-04", ref: "0471bcd3-badc-4edc-80e9-24d575ee34f3/image-2.png", license: "User-supplied approved Imagegen artwork for this game" },
    consumers: [{ file: "Data_Tuning_CommandRoom.mjs", token: "CommandRoomMap" }],
    files: [["Texture_CommandRoomMapImage.webp","Image",1536,1024]],
  },
  {
    id: "CommandRoomMapInitial", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapInitial.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-f1baa0b5-2f69-45dc-8c8c-22d8effead24.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapInitial" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapInitialImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomMapWithdrawal", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapWithdrawal.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-f6f4fad5-4dfe-4d9c-9b1c-97689dec622e.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapWithdrawal" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapWithdrawalImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomMapEastDefense", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapEastDefense.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-7813cd83-2a34-4186-acd7-c4bf2e30276a.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapEastDefense" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapEastDefenseImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomMapAidReturn", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapAidReturn.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-ba3d86da-ec9c-4dc9-b879-b8887f2f8fed.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapAidReturn" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapAidReturnImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomMapNightBattle", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapNightBattle.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-f2fcbab7-9808-4d8e-a41f-32b0eedd5d9b.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapNightBattle" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapNightBattleImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomMapLastStand", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapLastStand.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-3421737f-dd94-4224-b012-f6acbb9926e5.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapLastStand" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapLastStandImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomMapEpilogue", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomMapEpilogue.json",
    source: { provider: "imagegen", date: "2026-10-05", ref: "exec-17a4b371-c750-4bf1-91a3-8755ad612b8b.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt" },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomMapEpilogue" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomMapEpilogueImage.webp", "Image", 1536, 1024]],
  },
  {
    id: "CommandRoomLetterOpening", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomLetterOpening.json",
    source: { provider: "imagegen", date: "2026-10-13", ref: "exec-a605ac78-b84a-489f-a94d-9a63a06234b5.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt", note: "Smaller informal handwriting; three columns centred inside the rightmost green cells." },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomLetterOpening" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomLetterOpeningImage.webp", "Image", 1122, 1402]],
  },
  {
    id: "CommandRoomLetterMiddle", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomLetterMiddle.json",
    source: { provider: "imagegen", date: "2026-10-13", ref: "exec-b65005d0-4436-4882-bd97-04778fe26325.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt", note: "15% smaller glyphs and more informal fountain-pen handwriting; historical wording preserved." },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomLetterMiddle" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomLetterMiddleImage.webp", "Image", 1122, 1402]],
  },
  {
    id: "CommandRoomLetterFinal", kind: "print", tier: "lazy",
    bake: "_import/Script_EncodeCommandRoomPapers.py",
    bakeRecord: "_import/TextureBakes/Texture_CommandRoomLetterFinal.json",
    source: { provider: "imagegen", date: "2026-10-13", ref: "exec-cd6b09a9-774a-4cae-ae9b-077e770742dd.png", prompt: "_import/Prompts/Texture_CommandRoomPapers.txt", note: "15% smaller glyphs and more informal fountain-pen handwriting; historical wording preserved." },
    consumers: [{ file: "Data_CommandRoomPapers.mjs", token: "CommandRoomLetterFinal" }],
    files: [["Menu/CommandRoom/Texture_CommandRoomLetterFinalImage.webp", "Image", 1122, 1402]],
  },
  {
    id: "Zb26VeteranSteel", kind: "material", tier: "lazy",
    sizeReason: "2K base and tangent-normal atlases resolve localized wear and shallow factory lettering on the first-person receiver. Separate UV area protects the receiver from the cooling rings; ORM stays 1K.",
    toneClass: null, toneReason: "Original-UV atlas baked from the Blender exterior: selective bluing wear, small scratches and dusty crevices, with no lighting baked into albedo.",
    metersPerTile: null, normalConvention: "gl",
    bake: "_import/Script_Zb26TextureBake.py", bakeRecord: "_import/TextureBakes/Texture_Zb26VeteranSteel.json",
    source: { provider: "imagegen", date: "2026-10-15", ref: "exec-ea20679e-29b3-4dab-b7b8-20eca770290e.png", prompt: "_import/Prompts/Texture_Zb26SteelAuthor.txt", note: "Delit blued-steel micrograin in _import/Source/Zb26/Texture_SteelAuthor.webp blended in Blender with authored edge/contact wear. Separate procedural machining, abrasion and stamp normals; independent spatial ORM. Loaded with the weapon rather than menu startup." },
    consumers: [{ file: "Data_Meshes.mjs", token: "Zb26VeteranSteel" }, { file: "Script_Actor.mjs", token: "Zb26VeteranSteel" }, { file: "Script_Viewmodel.mjs", token: "Zb26VeteranSteel" }],
    files: [["Texture_Zb26VeteranSteelBase.webp", "Base", 2048, 2048], ["Texture_Zb26VeteranSteelNormal.webp", "Normal", 2048, 2048], ["Texture_Zb26VeteranSteelOrm.webp", "Orm", 1024, 1024]],
  },
  {
    id: "Zb26VeteranWood", kind: "material", tier: "lazy",
    toneClass: null, toneReason: "Original-UV walnut stock/grip atlas; physical dents and fine grain, without tiled architectural wood or baked lighting.",
    metersPerTile: null, normalConvention: "gl",
    bake: "_import/Script_Zb26TextureBake.py", bakeRecord: "_import/TextureBakes/Texture_Zb26VeteranWood.json",
    source: { provider: "imagegen", date: "2026-10-15", ref: "exec-cbb51696-ee71-41a0-b76c-cb8fb644fdc6.png", prompt: "_import/Prompts/Texture_Zb26WalnutAuthor.txt", note: "Delit walnut author scan in _import/Source/Zb26/Texture_WalnutAuthor.webp, longitudinal component-local mapping baked through BlenderMCP. Procedural micron pores and spatial ORM; loaded with ZB-26 rather than menu startup." },
    consumers: [{ file: "Data_Meshes.mjs", token: "Zb26VeteranWood" }, { file: "Script_Actor.mjs", token: "Zb26VeteranWood" }, { file: "Script_Viewmodel.mjs", token: "Zb26VeteranWood" }],
    files: [["Texture_Zb26VeteranWoodBase.webp", "Base", 1024, 1024], ["Texture_Zb26VeteranWoodNormal.webp", "Normal", 1024, 1024], ["Texture_Zb26VeteranWoodOrm.webp", "Orm", 1024, 1024]],
  },
  {
    id: "Type89LauncherSteel", kind: "material", tier: "lazy",
    sizeReason: "The 2K atlas resolves pitting, contact wear and shallow photographed markings on separate near-view UV regions.",
    toneClass: null, toneReason: "Custom UV regions carry delit steel swatches and specimen-specific oxidation, abrasion and engraving.",
    metersPerTile: null, normalConvention: "gl",
    bake: "_import/Script_BakeType89LauncherSteel.py", bakeRecord: "_import/TextureBakes/Texture_Type89LauncherSteel.json",
    source: { provider: "imagegen", date: "2026-11-26", ref: "gpt-image-2 Images API edit from Mariners Museum steel close-ups",
      prompt: "_import/Prompts/Texture_Type89LauncherSteel.txt",
      note: "Four reference-guided steel swatches. Barrel, stem, shoe, neck, tab, rear eye and wheel rim use measured photos for abrasion and oxidation placement. Knurl frequency comes from the close-up image spectrum. The packed red channel combines fine material occlusion with mesh-baked contact shadows on a second UV layout. The API output is archived losslessly at _import/Source/Type89Launcher/Texture_Type89LauncherSteelSource.webp." },
    consumers: [{ file: "Data_Meshes.mjs", token: "Type89LauncherSteel" }, { file: "Script_Actor.mjs", token: "Type89LauncherSteel" }],
    files: [["Texture_Type89LauncherSteelBase.webp", "Base", 2048, 2048],
      ["Texture_Type89LauncherSteelNormal.webp", "Normal", 2048, 2048], ["Texture_Type89LauncherSteelOrm.webp", "Orm", 1024, 1024]],
  },
  {
    id: "Type11Exterior", kind: "material", tier: "lazy", assetBudgetBytes: TYPE11_EXTERIOR_BYTES,
    sizeReason: "2K base color keeps receiver and hopper wear distinct from the 46 cooling rings in the first-person close view. Data maps stay 1K.",
    toneClass: null, toneReason: "Satin blued steel, machined edges, localized polishing and carbon-filled recesses.",
    metersPerTile: null, normalConvention: "gl",
    bake: "_blender/Script_Type11ExteriorBake.py", bakeRecord: "_import/TextureBakes/Texture_Type11Exterior.json",
    source: { provider: "procedural", date: "2026-11-28", ref: "AWM RELAWM24898 and NAM 1981-01-9-1",
      note: "Museum-guided oxide, finish-specific roughness, baked bevel normals and fine pitting." },
    consumers: [{ file: "Data_Meshes.mjs", token: "Type11Exterior" }, { file: "Script_Actor.mjs", token: "Type11Exterior" },
      { file: "Script_Viewmodel.mjs", token: "Type11Exterior" }],
    files: [["Texture_Type11ExteriorBase.webp", "Base", 2048, 2048], ["Texture_Type11ExteriorNormal.webp", "Normal", 1024, 1024],
      ["Texture_Type11ExteriorOrm.webp", "Orm", 1024, 1024]],
  },
  {
    id: "Type92HmgExterior", kind: "material", tier: "lazy", assetBudgetBytes: TYPE92_HMG_EXTERIOR_BYTES,
    toneClass: null, toneReason: "Museum-guided blued steel, polished receiver edges, weathered tripod steel and wood grips.",
    metersPerTile: null, normalConvention: "gl",
    bake: "_blender/Script_Type92HmgExteriorBake.py", bakeRecord: "_import/TextureBakes/Texture_Type92HmgExterior.json",
    source: { provider: "procedural", date: "2026-11-28", ref: "AWM RELAWM28834.001/.002 and 026540",
      note: "Blender finish and geometry-derived contact occlusion. Museum photographs inform appearance." },
    consumers: [{ file: "Data_Meshes.mjs", token: "Type92HmgExterior" }, { file: "Script_Actor.mjs", token: "Type92HmgExterior" },
      { file: "Script_Viewmodel.mjs", token: "Type92HmgExterior" },
      { file: "Script_ShellImpactRangeField.mjs", token: "Type92HmgExterior" }],
    files: [["Texture_Type92HmgExteriorBase.webp", "Base", 1024, 1024], ["Texture_Type92HmgExteriorNormal.webp", "Normal", 1024, 1024],
      ["Texture_Type92HmgExteriorOrm.webp", "Orm", 512, 512]],
  },
  {
    id: "WeaponSteelV2", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_WeaponSteelV2" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_WeaponSteelV2Base.webp", "Base", 512, 512],
      ["Texture_WeaponSteelV2Normal.webp", "Normal", 512, 512],
      ["Texture_WeaponSteelV2Orm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "WeaponWoodV2", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_WeaponWoodV2" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_WeaponWoodV2Base.webp", "Base", 512, 512],
      ["Texture_WeaponWoodV2Normal.webp", "Normal", 512, 512],
      ["Texture_WeaponWoodV2Orm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "Type89", kind: "material", tier: "boot",
    bake: "_import/Script_Type89TextureBake.py",
    source: { provider: "sourcePack", date: "2026-09-06", ref: "Sketchfab snrnsrk5 Type 89 I-Go (Chi-Ro)", license: "CC-BY-4.0" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Type89" }],
    legacy: "装甲图 2048（UV 图集，未登记 sizeReason）；Armor/Track 两套共用一张 4×4 常数 ORM",
    files: [
      ["Texture_Type89ArmorBase.webp", "Base", 2048, 2048],
      ["Texture_Type89TrackBase.webp", "Base", 1024, 256],
      ["Texture_Type89ArmorNormal.webp", "Normal", 2048, 2048],
      ["Texture_Type89TrackNormal.webp", "Normal", 1024, 256],
      ["Texture_Type89Orm.webp", "Orm", 4, 4],
    ],
  },
  {
    id: "Grenade", kind: "material", tier: "boot",
    toneClass: null,
    toneReason: "参照展板校准木柄沁色与发黑铁面，两种材质单独烘焙后共用 UV 图集",
    metersPerTile: null,
    bake: "_import/Script_BakeGrenadeTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_Grenade.json",
    source: {
      provider: "imagegen", date: "2026-11-26", ref: "OpenAI Images API / gpt-image-2 edit",
      prompt: "_import/Prompts/Texture_Grenade.txt",
    },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Grenade" }],
    files: [
      ["Texture_GrenadeBase.webp", "Base", 1024, 1024],
      ["Texture_GrenadeNormal.webp", "Normal", 512, 512],
      ["Texture_GrenadeOrm.webp", "Orm", 256, 256],
    ],
  },
  {
    id: "Dadao", kind: "material", tier: "boot",
    toneClass: null,
    toneReason: "刀身、卷护手、缠布柄和红线尾环共用的 UV 图集，ORM 红通道记录接触遮蔽、钢面凹纹和布料搭接暗部",
    sizeReason: "2K 基色保留钢面氧化斑、布纹与红线细节，供第一人称近观。法线与 ORM 为 1K。",
    metersPerTile: null,
    bake: "_import/Script_BakeYangYunfengDadaoPbr.py",
    bakeRecord: "_import/TextureBakes/Texture_Dadao.json",
    source: { provider: "openaiImageApi", date: "2026-11-27",
      ref: "杨云峰大刀照片提供磨痕、卷护手和织物参考。护手圆弧按网格断面连续采样锻钢，接缝处修复照片中的布料串色。OpenAI API 样片提供钢面磨纹、点蚀及织物纤维，Blender 烘焙接触遮蔽。",
      prompt: "_import/Reference/SichuanDadao/Prompt_YangYunfengTextiles.txt" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_DadaoBase" },
      { file: "AdvancedTools/Data_ToolStudioPbrSets.mjs", token: "Texture_DadaoBase" }],
    files: [
      ["Texture_DadaoBase.webp", "Base", 2048, 2048],
      ["Texture_DadaoNormal.webp", "Normal", 1024, 1024],
      ["Texture_DadaoOrm.webp", "Orm", 1024, 1024],
    ],
  },
  {
    id: "HandcartWood", kind: "material", tier: "boot",
    ormFrom: "WoodBeam",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_HandcartWood" }],
    legacy: "来源 / 提示词未记录；Base/Normal 1024，ORM 借程序化 WoodBeam",
    files: [
      ["Texture_HandcartWoodBase.webp", "Base", 1024, 1024],
      ["Texture_HandcartWoodNormal.webp", "Normal", 1024, 1024],
    ],
  },
  {
    id: "WoodCrate", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-29" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_WoodCrate" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_WoodCrateBase.webp", "Base", 512, 512],
      ["Texture_WoodCrateNormal.webp", "Normal", 512, 512],
      ["Texture_WoodCrateOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "TreeBark", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_TreeBark" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_TreeBarkBase.webp", "Base", 512, 512],
      ["Texture_TreeBarkNormal.webp", "Normal", 512, 512],
      ["Texture_TreeBarkOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "BrickWall", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_BrickWall" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_BrickWallBase.webp", "Base", 512, 512],
      ["Texture_BrickWallNormal.webp", "Normal", 512, 512],
      ["Texture_BrickWallOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "CityWallBrick", kind: "material", tier: "boot",
    bake: "_blender/Script_BuildCityWallPbrMaps.py",
    source: { provider: "imagegen", date: "2026-08-26", prompt: "docs/Data_CityWallPbr.md" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CityWallBrick" }],
    legacy: "平铺米数未登记；提示词只有摘要",
    files: [
      ["Texture_CityWallBrickBase.webp", "Base", 1024, 1024],
      ["Texture_CityWallBrickNormal.webp", "Normal", 1024, 1024],
      ["Texture_CityWallBrickOrm.webp", "Orm", 1024, 1024],
    ],
  },
  {
    id: "CityWallCore", kind: "material", tier: "boot",
    bake: "_blender/Script_BuildCityWallPbrMaps.py",
    source: { provider: "imagegen", date: "2026-08-26", prompt: "docs/Data_CityWallPbr.md" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CityWallCore" }],
    legacy: "整套 1.09 MB 超 1 MB；平铺米数未登记",
    files: [
      ["Texture_CityWallCoreBase.webp", "Base", 1024, 1024],
      ["Texture_CityWallCoreNormal.webp", "Normal", 1024, 1024],
      ["Texture_CityWallCoreOrm.webp", "Orm", 1024, 1024],
    ],
  },
  {
    id: "CityWallStone", kind: "material", tier: "boot",
    bake: "_blender/Script_BuildCityWallPbrMaps.py",
    source: { provider: "imagegen", date: "2026-08-26", prompt: "docs/Data_CityWallPbr.md" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CityWallStone" }],
    legacy: "平铺米数未登记；提示词只有摘要",
    files: [
      ["Texture_CityWallStoneBase.webp", "Base", 1024, 1024],
      ["Texture_CityWallStoneNormal.webp", "Normal", 1024, 1024],
      ["Texture_CityWallStoneOrm.webp", "Orm", 1024, 1024],
    ],
  },
  {
    id: "CraterScorched", kind: "material", tier: "boot",
    bake: "_import/Script_BakeCraterSoil.py",
    source: { provider: "imagegen", date: "2026-09-06", prompt: "_import/Data_CraterSoil.md" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CraterScorched" }],
    legacy: "焦土不属于任何定色类；平铺米数以运行时为准、未登记",
    files: [
      ["Texture_CraterScorchedBase.webp", "Base", 1024, 1024],
      ["Texture_CraterScorchedNormal.webp", "Normal", 1024, 1024],
      ["Texture_CraterScorchedOrm.webp", "Orm", 1024, 1024],
    ],
  },
  {
    id: "MissionSoil", kind: "material", tier: "boot",
    bake: "（四象限图集手工拆图，无脚本）",
    source: { provider: "imagegen", date: "2026-09-16", prompt: "docs/Data_TrenchTerrainPbr.md" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_MissionSoil" }],
    legacy: "imagegen 四象限图集拆出、Normal/Orm 不是从 Base 推导的；无重烘脚本",
    files: [
      ["Texture_MissionSoilBase.webp", "Base", 512, 512],
      ["Texture_MissionSoilNormal.webp", "Normal", 512, 512],
      ["Texture_MissionSoilOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "PloughedSoil", kind: "material", tier: "boot",
    ormFrom: "Ground",
    bake: "（未记录）",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_PloughedSoil" }],
    legacy: "来源 / 提示词未记录；ORM 借 Texture_GroundOrm",
    files: [
      ["Texture_PloughedSoilBase.webp", "Base", 1024, 1024],
      ["Texture_PloughedSoilNormal.webp", "Normal", 1024, 1024],
    ],
  },
  {
    id: "Ground", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_GroundOrm" }],
    legacy: "只剩被 PloughedSoil 借用的 Orm（Base/Normal 已删）",
    files: [
      ["Texture_GroundOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "RoofTile", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_RoofTile" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_RoofTileBase.webp", "Base", 512, 512],
      ["Texture_RoofTileNormal.webp", "Normal", 512, 512],
      ["Texture_RoofTileOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "GateBrick", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_GateBrick" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_GateBrickBase.webp", "Base", 512, 512],
      ["Texture_GateBrickNormal.webp", "Normal", 512, 512],
      ["Texture_GateBrickOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "GatePaintedWood", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_GatePaintedWood" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_GatePaintedWoodBase.webp", "Base", 512, 512],
      ["Texture_GatePaintedWoodNormal.webp", "Normal", 512, 512],
      ["Texture_GatePaintedWoodOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "GateRoofTile", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_GateRoofTile" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_GateRoofTileBase.webp", "Base", 512, 512],
      ["Texture_GateRoofTileNormal.webp", "Normal", 512, 512],
      ["Texture_GateRoofTileOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "Sandbag", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-24" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Sandbag" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_SandbagBase.webp", "Base", 512, 512],
      ["Texture_SandbagNormal.webp", "Normal", 512, 512],
      ["Texture_SandbagOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "WattleFence", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-24" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_WattleFence" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_WattleFenceBase.webp", "Base", 512, 512],
      ["Texture_WattleFenceNormal.webp", "Normal", 512, 512],
      ["Texture_WattleFenceOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "BrickWallSooty", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_BrickWallSooty" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_BrickWallSootyBase.webp", "Base", 512, 512],
      ["Texture_BrickWallSootyNormal.webp", "Normal", 512, 512],
      ["Texture_BrickWallSootyOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "Adobe", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Adobe" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录；均色饱和 0.51，比夯土类上限 0.38 艳",
    files: [
      ["Texture_AdobeBase.webp", "Base", 512, 512],
      ["Texture_AdobeNormal.webp", "Normal", 512, 512],
      ["Texture_AdobeOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "Stone", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-22" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Stone" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_StoneBase.webp", "Base", 512, 512],
      ["Texture_StoneNormal.webp", "Normal", 512, 512],
      ["Texture_StoneOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "WellStone", kind: "material", tier: "boot",
    ormFrom: "Stone",
    bake: "（未记录）",
    source: { provider: "imagegen", date: "2026-08-30" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_WellStone" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Texture_WellStoneBase.webp", "Base", 512, 512],
      ["Texture_WellStoneNormal.webp", "Normal", 512, 512],
    ],
  },
  {
    id: "Millstone", kind: "material", tier: "boot",
    ormFrom: "Stone",
    bake: "（未记录）",
    source: { provider: "imagegen", date: "2026-08-30" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Millstone" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Texture_MillstoneBase.webp", "Base", 512, 512],
      ["Texture_MillstoneNormal.webp", "Normal", 512, 512],
    ],
  },
  {
    id: "WaterVat", kind: "material", tier: "boot",
    ormFrom: "Stone",
    bake: "（未记录）",
    source: { provider: "imagegen", date: "2026-08-30" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_WaterVat" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Texture_WaterVatBase.webp", "Base", 512, 512],
      ["Texture_WaterVatNormal.webp", "Normal", 512, 512],
    ],
  },
  {
    id: "StationBrick", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-25" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_StationBrick" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_StationBrickBase.webp", "Base", 512, 512],
      ["Texture_StationBrickNormal.webp", "Normal", 512, 512],
      ["Texture_StationBrickOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "PrisonBrick", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-25" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_PrisonBrick" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_PrisonBrickBase.webp", "Base", 512, 512],
      ["Texture_PrisonBrickNormal.webp", "Normal", 512, 512],
      ["Texture_PrisonBrickOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "TemplePlaster", kind: "material", tier: "boot",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-25" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_TemplePlaster" }],
    legacy: "imagegen 源图与提示词未入库（2026-08 BuildWeaponPbr 批次）；重生时走 Script_BakePbrTexture 并补记录",
    files: [
      ["Texture_TemplePlasterBase.webp", "Base", 512, 512],
      ["Texture_TemplePlasterNormal.webp", "Normal", 512, 512],
      ["Texture_TemplePlasterOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "CarriageBenchWood", kind: "material", tier: "boot",
    bake: "_import/Script_BakeCarriagePbr.py",
    source: { provider: "imagegen", date: "2026-08-24" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CarriageBenchWood" }],
    legacy: "1254px 源图不在仓库、提示词未记录（出川车厢，旧序章）",
    files: [
      ["Texture_CarriageBenchWoodBase.webp", "Base", 512, 512],
      ["Texture_CarriageBenchWoodNormal.webp", "Normal", 512, 512],
      ["Texture_CarriageBenchWoodOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "CarriageFloorSteel", kind: "material", tier: "boot",
    bake: "_import/Script_BakeCarriagePbr.py",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CarriageFloorSteel" }],
    legacy: "1254px 源图不在仓库、提示词未记录（出川车厢，旧序章）",
    files: [
      ["Texture_CarriageFloorSteelBase.webp", "Base", 512, 512],
      ["Texture_CarriageFloorSteelNormal.webp", "Normal", 512, 512],
      ["Texture_CarriageFloorSteelOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "CarriageCeilingSteel", kind: "material", tier: "boot",
    bake: "_import/Script_BakeCarriagePbr.py",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_CarriageCeilingSteel" }],
    legacy: "1254px 源图不在仓库、提示词未记录（出川车厢，旧序章）",
    files: [
      ["Texture_CarriageCeilingSteelBase.webp", "Base", 512, 512],
      ["Texture_CarriageCeilingSteelNormal.webp", "Normal", 512, 512],
      ["Texture_CarriageCeilingSteelOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "Lugouqiao", kind: "material", tier: "boot",
    ormFrom: "Lugouqiao* 同名 TexBake 配方",
    bake: "_import/Script_SplitLugouqiaoWeapons.py",
    source: { provider: "user", date: "2026-08-28", ref: "用户提供的卢沟桥武器合集（权利状态未确认，见 _import/Data_SourceLicenses.md）" },
    consumers: [{ file: "Script_Main.mjs", token: "Texture_Lugouqiao" }],
    legacy: "Blender 烘焙写 JPEG/PNG（改格式要改 bpy 脚本并重跑）；来源权利未确认",
    files: [
      ["Texture_LugouqiaoOfficerSwordBase.jpg", "Base", 1024, 1024],
      ["Texture_LugouqiaoType11AmmoBoxBase.jpg", "Base", 512, 512],
      ["Texture_LugouqiaoType11BodyAltBase.jpg", "Base", 1024, 1024],
      ["Texture_LugouqiaoType11BodyBase.jpg", "Base", 1024, 1024],
      ["Texture_LugouqiaoType11ForeBase.jpg", "Base", 1024, 1024],
      ["Texture_LugouqiaoFlatNormal.png", "Normal", 8, 8],
    ],
  },
  {
    id: "TerrainFieldSoil", kind: "terrainLayer", tier: "level:FirstLevel",
    toneClass: "drySoil",
    metersPerTile: 2,
    normalConvention: "terrain",
    bake: "_import/Script_BakeTerrainLayers.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainFieldSoil.json",
    source: { provider: "imagegen", date: "2026-09-17", prompt: "docs/Data_TrenchTerrainPbr.md", note: "底土沿用 Texture_MissionSoilBase（2026-09-16 imagegen）重烘" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "FieldSoil" }],
    files: [
      ["Texture_TerrainFieldSoilBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainFieldSoilNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainFieldSoilOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainCartTrack", kind: "terrainLayer", tier: "level:FirstLevel",
    toneClass: "drySoil",
    metersPerTile: 3.1,
    normalConvention: "terrain",
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainCartTrack.json",
    // 2026-09-28 B2 地面：压实湿泥车道（碎砖瓦、蹄印；车辙与积水由 Script_TerrainMaterial 画）。
    source: { provider: "lovart", date: "2026-09-28", ref: "841fdeb9-9e70-4710-a6ba-c8bd751f0eec", prompt: "_import/Prompts/Texture_TerrainCartTrack.txt" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "CartTrack" }],
    files: [
      ["Texture_TerrainCartTrackBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainCartTrackNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainCartTrackOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainDryStubble", kind: "terrainLayer", tier: "level:FirstLevel",
    toneClass: "drySoil",
    metersPerTile: 2.3,
    normalConvention: "terrain",
    bake: "_import/Script_BakeTerrainLayers.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainDryStubble.json",
    source: { provider: "lovart", date: "2026-09-17", ref: "Lovart 项目 oKHfWa1O2A，每层一个新会话（thread 未单列）", prompt: "docs/Data_TerrainLayers.md" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "DryStubble" }],
    files: [
      ["Texture_TerrainDryStubbleBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainDryStubbleNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainDryStubbleOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainSpoilEarth", kind: "terrainLayer", tier: "level:FirstLevel",
    toneClass: "drySoil",
    metersPerTile: 2.1,
    normalConvention: "terrain",
    bake: "_import/Script_BakeTerrainLayers.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainSpoilEarth.json",
    source: { provider: "imagegen", date: "2026-09-26", prompt: "docs/Data_TrenchReference07.md" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "SpoilEarth" }],
    files: [
      ["Texture_TerrainSpoilEarthBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainSpoilEarthNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainSpoilEarthOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainEastSmokeCutLoam", kind: "terrainLayer", tier: "level:GengjiazhuangEastSmoke",
    toneClass: "drySoil", metersPerTile: 1.65, normalConvention: "terrain",
    bake: "_import/GengjiazhuangEastSmoke/Script_BakeEastSmokeMaterials.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainEastSmokeCutLoam.json",
    source: { provider: "imagegen", date: "2026-11-23", prompt: "Scenes/GengjiazhuangEastSmoke/README.md" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "EastSmokeCutLoam" }],
    files: [
      ["Texture_TerrainEastSmokeCutLoamBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainEastSmokeCutLoamNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainEastSmokeCutLoamOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainEastSmokeStubbleSoil", kind: "terrainLayer", tier: "level:GengjiazhuangEastSmoke",
    toneClass: "drySoil", metersPerTile: 2.4, normalConvention: "terrain",
    bake: "_import/GengjiazhuangEastSmoke/Script_BakeEastSmokeMaterials.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainEastSmokeStubbleSoil.json",
    source: { provider: "imagegen", date: "2026-11-23", prompt: "Scenes/GengjiazhuangEastSmoke/README.md" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "EastSmokeStubbleSoil" }],
    files: [
      ["Texture_TerrainEastSmokeStubbleSoilBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainEastSmokeStubbleSoilNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainEastSmokeStubbleSoilOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainEastTrackRoad", kind: "terrainLayer", tier: "level:TanketteAdvanceEastTrack",
    toneClass: "drySoil", metersPerTile: 1.47, normalConvention: "terrain",
    bake: "_import/TanketteAdvanceEastTrack/Script_BakeEastTrackMaterials.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainEastTrackRoad.json",
    source: { provider: "imagegen", date: "2026-11-23",
      ref: "_import/TanketteAdvanceEastTrack/Source_BattleLoam.webp", prompt: "Scenes/TanketteAdvanceEastTrack/README.md" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "EastTrackRoad" }],
    files: [
      ["Texture_TerrainEastTrackRoadBase.webp", "Base", 512, 512],
      ["Texture_TerrainEastTrackRoadNormal.webp", "Normal", 256, 256],
      ["Texture_TerrainEastTrackRoadOrh.webp", "Orh", 256, 256],
    ],
  },
  {
    id: "TerrainEastTrackStubble", kind: "terrainLayer", tier: "level:TanketteAdvanceEastTrack",
    toneClass: "drySoil", metersPerTile: 1.35, normalConvention: "terrain",
    bake: "_import/TanketteAdvanceEastTrack/Script_BakeEastTrackMaterials.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainEastTrackStubble.json",
    source: { provider: "imagegen", date: "2026-11-23",
      ref: "_import/DugoutAidOpenFields/Source_RootedSod.webp", prompt: "_import/DugoutAidOpenFields/Data_DugoutMaterialSources.json" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "EastTrackStubble" }],
    files: [
      ["Texture_TerrainEastTrackStubbleBase.webp", "Base", 512, 512],
      ["Texture_TerrainEastTrackStubbleNormal.webp", "Normal", 256, 256],
      ["Texture_TerrainEastTrackStubbleOrh.webp", "Orh", 256, 256],
    ],
  },
  {
    id: "TerrainEastTrackCut", kind: "terrainLayer", tier: "level:TanketteAdvanceEastTrack",
    toneClass: "rammedEarth", metersPerTile: 1.16, normalConvention: "terrain",
    bake: "_import/TanketteAdvanceEastTrack/Script_BakeEastTrackMaterials.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainEastTrackCut.json",
    source: { provider: "imagegen", date: "2026-11-23",
      ref: "_import/DugoutAidOpenFields/Source_CutLoess.webp", prompt: "_import/DugoutAidOpenFields/Data_DugoutMaterialSources.json" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "EastTrackCut" }],
    files: [
      ["Texture_TerrainEastTrackCutBase.webp", "Base", 512, 512],
      ["Texture_TerrainEastTrackCutNormal.webp", "Normal", 256, 256],
      ["Texture_TerrainEastTrackCutOrh.webp", "Orh", 256, 256],
    ],
  },
  {
    id: "TerrainDitchCutLoess", kind: "terrainLayer", tier: "level:AircraftEvacuationDitch",
    toneClass: "rammedEarth",
    metersPerTile: 1.04,
    normalConvention: "terrain",
    bake: "_import/AircraftEvacuationDitch/Script_BakeDitchSurfaces.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainDitchCutLoess.json",
    source: { provider: "imagegen", date: "2026-11-23", prompt: "Scenes/AircraftEvacuationDitch/README.md",
      note: "以 05B 原画右岸切面为参考，重新烘进宽土片与斜向冲刷沟槽。" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "DitchCutLoess" }],
    files: [
      ["Texture_TerrainDitchCutLoessBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainDitchCutLoessNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainDitchCutLoessOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TerrainDitchRootedVerge", kind: "terrainLayer", tier: "level:AircraftEvacuationDitch",
    toneClass: "drySoil",
    metersPerTile: 1.55,
    normalConvention: "terrain",
    bake: "_import/AircraftEvacuationDitch/Script_BakeDitchSurfaces.py",
    bakeRecord: "_import/TextureBakes/Texture_TerrainDitchRootedVerge.json",
    source: { provider: "imagegen", date: "2026-11-22", prompt: "_import/DugoutAidOpenFields/Data_DugoutMaterialSources.json",
      note: "复用沟底包扎的 RootedSod 源图，保留伏地枯茬与根须，重烘为地形层。" },
    consumers: [{ file: "Data_Tuning_Terrain.mjs", token: "DitchRootedVerge" }],
    files: [
      ["Texture_TerrainDitchRootedVergeBase.webp", "Base", 1024, 1024],
      ["Texture_TerrainDitchRootedVergeNormal.webp", "Normal", 512, 512],
      ["Texture_TerrainDitchRootedVergeOrh.webp", "Orh", 512, 512],
    ],
  },
  // 3A 迭代 B5（2026-09-28）：01–04 开场布景的风化旧木与旧弹药箱板（分镜 01/02/03A/04A 的灰褐旧木，替换程序化橙黄 WoodBeam / WoodCrate）。
  {
    id: "OpeningTimber", kind: "material", tier: "level:FirstLevel",
    toneClass: "weatheredWood",
    metersPerTile: 1.0,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_OpeningTimber.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "Lovart 项目 oKHfWa1O2A thread 14a400f5-1849-415f-871e-d16ebd50c4a3", prompt: "_import/Prompts/Texture_OpeningTimber.txt",
      note: "源图 _shots/Gap3A_Source/B5/Source_OpeningTimber_Lovart.png（不进仓库）；木纹沿 V，Script_OpeningSet.TimberBox 把 V 转到木料长边" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "OpeningTimber" }, { file: "Data_OpeningSet0103.mjs", token: "OpeningTimber" }],
    files: [
      ["Texture_OpeningTimberBase.webp", "Base", 512, 512],
      ["Texture_OpeningTimberNormal.webp", "Normal", 512, 512],
      ["Texture_OpeningTimberOrm.webp", "Orm", 512, 512],
    ],
  },
  // 2026-09-30 远景烟柱脚下的焦木堆（Script_FirstLevelSmokeOrigins）：烧黑龟裂的梁木，缝里只有零星暗红余烬。
  {
    id: "CharredTimber", kind: "material", tier: "level:FirstLevel",
    toneClass: "charredWood",
    metersPerTile: 1.0,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_CharredTimber.json",
    source: { provider: "lovart", date: "2026-09-30", ref: "Lovart 项目 oKHfWa1O2A thread ccbf0a40-1ea0-4ba6-8ad4-867c0e7d9706", prompt: "_import/Prompts/Texture_CharredTimber.txt",
      note: "源图 _shots/Gap3A_Source/Smoke/lovart_36471cac5bb0.png（不进仓库）；木纹沿 V，焦木堆模型 UV 的 V 沿木料长度" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "CharredTimber" }, { file: "Script_FirstLevelSmokeOrigins.mjs", token: "CharredTimber" }],
    files: [
      ["Texture_CharredTimberBase.webp", "Base", 1024, 1024],
      ["Texture_CharredTimberNormal.webp", "Normal", 512, 512],
      ["Texture_CharredTimberOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "OpeningCrate", kind: "material", tier: "level:FirstLevel",
    toneClass: "weatheredWood",
    metersPerTile: 0.6,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_OpeningCrate.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "Lovart 项目 oKHfWa1O2A thread 4e8e5e9f-ca62-4a84-a599-ad641b434457", prompt: "_import/Prompts/Texture_OpeningCrate.txt",
      note: "源图 _shots/Gap3A_Source/B5/Source_OpeningCrate_Lovart.png 先过 _import/Script_PrepBoardSeamSource.py --seam-row 1027（第四道板缝劈在上下边上，卷 256 行后补一道整缝）再烘" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "OpeningCrate" }, { file: "Data_OpeningSet0103.mjs", token: "OpeningCrate" }],
    files: [
      ["Texture_OpeningCrateBase.webp", "Base", 512, 512],
      ["Texture_OpeningCrateNormal.webp", "Normal", 512, 512],
      ["Texture_OpeningCrateOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "TrenchPom", kind: "terrainLayer", tier: "level:FirstLevel",
    toneClass: "drySoil",
    metersPerTile: 1.0,
    normalConvention: "terrain",
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_TrenchPom.json",
    // Approved reference 10 and the real cut-wall photo: generated albedo and derived height.
    source: { provider: "lovart", date: "2026-10-10", ref: "baf34e85-1791-4996-9ca8-b83a0eb32a48", prompt: "_import/Prompts/Texture_TrenchPom.txt",
      note: "第十二版：直接以用户内壁照片局部为参考；高度与法线由基础色推导" },
    consumers: [{ file: "Data_TrenchSurface.mjs", token: "Texture_TrenchPom" }],
    files: [
      ["Texture_TrenchPomBase.webp", "Base", 1024, 1024],
      ["Texture_TrenchPomNormal.webp", "Normal", 512, 512],
      ["Texture_TrenchPomOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TrenchLooseEarth", kind: "terrainLayer", tier: "level:FirstLevel",
    toneClass: "drySoil", metersPerTile: 1.2, normalConvention: "terrain",
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_TrenchLooseEarth.json",
    source: { provider: "lovart", date: "2026-10-09", ref: "20efeff7-0abc-4f93-a68d-0869d129caf7", prompt: "_import/Prompts/Texture_TrenchLooseEarth.txt" },
    consumers: [{ file: "Data_TrenchSurface.mjs", token: "Texture_TrenchLooseEarth" }],
    files: [
      ["Texture_TrenchLooseEarthBase.webp", "Base", 1024, 1024],
      ["Texture_TrenchLooseEarthNormal.webp", "Normal", 512, 512],
      ["Texture_TrenchLooseEarthOrh.webp", "Orh", 512, 512],
    ],
  },
  {
    id: "TrenchStone", kind: "terrainLayer", tier: "level:FirstLevel",
    bake: "_import/Script_ImportTrenchMaterials.py",
    source: { provider: "polyhaven", date: "2026-09-26", ref: "https://polyhaven.com/a/rock_boulder_dry", license: "CC0" },
    consumers: [{ file: "Data_TrenchSurface.mjs", token: "Texture_TrenchStone" }],
    legacy: "Poly Haven nor_gl（gl 约定）进了 terrain 约定的数组（2026-09-28 起 Script_TrenchSurfaceMaterial 的 Stone 段在着色器里翻绿补偿，文件未重烘）；Orm 的 B 是金属，进数组后落在 alpha（石材那段不读它）",
    files: [
      ["Texture_TrenchStoneBase.webp", "Base", 1024, 1024],
      ["Texture_TrenchStoneNormal.webp", "Normal", 512, 512],
      ["Texture_TrenchStoneOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "TrenchRootMat", kind: "decal", tier: "level:FirstLevel",
    source: { provider: "imagegen", date: "2026-10-10", prompt: "docs/Data_TrenchRootMatPrompt.md" },
    consumers: [{ file: "Data_TrenchSurface.mjs", token: "Texture_TrenchRootMat" }],
    bake: "_import/Script_BakeTrenchRootMat.py",
    files: [
      ["Texture_TrenchRootMat.webp", "Base", 1024, 1024],
    ],
  },
  {
    // 第一关草垛秸秆（docs/Data_FirstLevelVegetationProps.md）：ryHayStack 原来是纯色 VillageStraw（橙黄多面体）。
    id: "HaystackStraw", kind: "material", tier: "level:FirstLevel",
    toneClass: "fabric",
    metersPerTile: 1.5,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_HaystackStraw.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "thread 5bd6317f-3d31-4ea4-838a-a3f86e22ee03（generate_image_nano_banana_pro）",
      prompt: "_import/Prompts/Texture_HaystackStraw.txt", note: "源图 _shots/Gap3A_Source/B6/straw_v1（不进仓库）；烘焙 --mean 0.47,0.43,0.355 --contrast 0.085 --row-flatten on" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "HaystackStraw" }, { file: "Data_FirstLevelPropDressing.mjs", token: "HaystackStraw" }],
    files: [
      ["Texture_HaystackStrawBase.webp", "Base", 1024, 1024],
      ["Texture_HaystackStrawNormal.webp", "Normal", 512, 512],
      ["Texture_HaystackStrawOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    // 第一关植被卡片图集（docs/Data_FirstLevelVegetationProps.md）：8 格干草 / 枯蒿 / 荆棘 / 芦苇 / 绿芽，Base 的 A = 镂空。
    // 品红底生成、脚本键出 alpha（不信生成器的透明通道）；卡片 UV 照抄进 Data_FirstLevelVegetation.VEGETATION_CARDS。
    id: "FirstLevelVegetationAtlas", kind: "decal", tier: "level:FirstLevel",
    bake: "_import/Script_BakeVegetationAtlas.py",
    bakeRecord: "_import/TextureBakes/Texture_FirstLevelVegetationAtlas.json",
    source: { provider: "lovart", date: "2026-09-30",
      ref: "thread a97e84e9-d6af-432d-9fcd-44e7d3347a58（generate_image_nano_banana_pro，品红底 8 格）；LowTuft 单卡 thread 8bcd6653-78c1-4e5b-8cfc-64bf14fc66e7（2026-09-30 重生成）",
      prompt: "_import/Prompts/Texture_FirstLevelVegetationAtlas.txt" },
    consumers: [{ file: "Data_FirstLevelVegetation.mjs", token: "Texture_FirstLevelVegetationAtlas" }],
    files: [
      ["Texture_FirstLevelVegetationAtlas.webp", "Base", 1024, 1024],
    ],
  },
  {
    id: "TrenchMudHeight", kind: "decal", tier: "level:FirstLevel",
    packing: "RGBA 泥面高度遮罩（Blender 生成）",
    bake: "_import/Script_BakeTrenchSurface.py",
    source: { provider: "procedural", date: "2026-09-26" },
    consumers: [{ file: "Data_TrenchSurface.mjs", token: "Texture_TrenchMudHeightMask" }],
    legacy: "Blender 写 PNG，TrenchSurfaceTest 按 PNG 头读尺寸；转 webp 要一起改",
    files: [
      ["Texture_TrenchMudHeightMask.png", "Mask", 512, 512],
    ],
  },
  {
    id: "BunkerPoster", kind: "print", tier: "level:FirstLevel",
    bake: "Texture/Script_MakeBunkerPoster.mjs",
    source: { provider: "lovart", date: "2026-09-25", ref: "thread c83763d7-a278-402c-86ec-fc3004ff88da 第 2 张" },
    consumers: [{ file: "Data_OpeningSet0103.mjs", token: "Texture_BunkerPosterDefendShandong" }],
    legacy: "提示词在仓库外（REL/附件/survey）；URL 无 ?v= 戳",
    files: [
      ["Texture_BunkerPosterDefendShandong.webp", "Image", 512, 768],
    ],
  },
  {
    id: "ShopDoorPbr", kind: "material", tier: "lazy",
    bake: "_import/BuildWeaponPbr.py",
    source: { provider: "imagegen", date: "2026-08-30" },
    consumers: [{ file: "Script_ExternalProps.mjs", token: "Texture_ShopDoorPbr" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Texture_ShopDoorPbrBase.webp", "Base", 512, 512],
      ["Texture_ShopDoorPbrNormal.webp", "Normal", 512, 512],
      ["Texture_ShopDoorPbrOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "StoneWellOriginal", kind: "material", tier: "lazy",
    toneClass: null,
    toneReason: "作者 UV 图集（flipY=false）",
    metersPerTile: null,
    bake: "_import/Script_BakeChineseLifePbr.py",
    bakeRecord: "_import/TextureBakes/Texture_StoneWellOriginal.json",
    source: { provider: "sourcePack", date: "2026-08-30", ref: "Sketchfab KOREA HERITAGE SERVICE 源模型原 PBR（Data_ExternalAssets_ChineseLife.mjs 头注）", license: "CC-BY-4.0" },
    consumers: [{ file: "Script_ExternalProps.mjs", token: "Texture_StoneWellOriginal" }],
    files: [
      ["Texture_StoneWellOriginalBase.webp", "Base", 512, 512],
      ["Texture_StoneWellOriginalNormal.webp", "Normal", 512, 512],
      ["Texture_StoneWellOriginalOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "StoneMillOriginal", kind: "material", tier: "lazy",
    toneClass: null,
    toneReason: "作者 UV 图集（flipY=false）",
    metersPerTile: null,
    bake: "_import/Script_BakeChineseLifePbr.py",
    bakeRecord: "_import/TextureBakes/Texture_StoneMillOriginal.json",
    source: { provider: "sourcePack", date: "2026-08-30", ref: "Sketchfab 源模型原 PBR（Data_ExternalAssets_ChineseLife.mjs 头注）", license: "CC-BY-4.0" },
    consumers: [{ file: "Script_ExternalProps.mjs", token: "Texture_StoneMillOriginal" }],
    files: [
      ["Texture_StoneMillOriginalBase.webp", "Base", 512, 512],
      ["Texture_StoneMillOriginalNormal.webp", "Normal", 512, 512],
      ["Texture_StoneMillOriginalOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "NraUniformClothDetail", kind: "detail", tier: "lazy",
    packing: "RG 布纹法线、B 布纹明暗、A 污渍",
    bake: "_import/Script_BakeNraClothDetail.py",
    source: { provider: "lovart", date: "2026-09-27" },
    consumers: [{ file: "Data_Tuning_Materials.mjs", token: "Texture_NraUniformClothDetail" }],
    legacy: "Lovart 提示词 / thread 未入库（2026-09-28 URL 已补 ?v= 戳）",
    files: [
      ["Texture_NraUniformClothDetail.webp", "Detail", 512, 512],
    ],
  },
  {
    id: "CharacterSkin", kind: "detail", tier: "lazy",
    packing: "RG 毛孔 / 皮纹法线（切线空间，0.5 = 平）、B 凹处明暗（0.5 = 中性）、A 皮脂 / 粗糙度起伏（0.5 = 中性）",
    metersPerTile: 0.06,
    bake: "_import/Script_BakeCharacterDetail.py",
    source: {
      provider: "lovart", date: "2026-09-28", ref: "1e919f94-dd3c-4960-ac27-65fb9b9cea34",
      prompt: "_import/Prompts/Texture_CharacterSkin.txt",
      note: "3A 迭代 B3；源图 _shots/Gap3A_Source/B3/SkinMicroDetail/（不入库，3 cm 视野，按 6 cm 一格铺）",
    },
    consumers: [
      { file: "Data_Tuning_Materials.mjs", token: "Texture_CharacterSkinDetail" },
      { file: "Script_CharacterSurface.mjs", token: "uCharSkinDetailMap" },
    ],
    files: [
      ["Texture_CharacterSkinDetail.webp", "Detail", 256, 256],
    ],
  },
  {
    id: "IjaUniformWool", kind: "detail", tier: "lazy",
    packing: "RG 呢子斜纹法线（切线空间，0.5 = 平）、B 斜纹明暗（0.5 = 中性）、A 污渍 / 洗褪（低平铺采样）",
    metersPerTile: 0.23,
    bake: "_import/Script_BakeCharacterDetail.py",
    source: {
      provider: "lovart", date: "2026-09-28", ref: "6d31d311-6887-426c-b194-ea67ec861b42",
      prompt: "_import/Prompts/Texture_IjaUniformWool.txt",
      note: "3A 迭代 B3；布纹源图 _shots/Gap3A_Source/B3/IjaWoolSerge/（不入库）；A 通道复用 _import/Reference/NraClothDetail/Source_UniformGrime.webp（上下翻转）",
    },
    consumers: [
      { file: "Data_Tuning_Materials.mjs", token: "Texture_IjaUniformWoolDetail" },
      { file: "Script_CharacterSurface.mjs", token: "uIjaWoolDetailMap" },
    ],
    files: [
      ["Texture_IjaUniformWoolDetail.webp", "Detail", 512, 512],
    ],
  },
  {
    id: "BladeBlood", kind: "detail", tier: "lazy",
    packing: "R=横向无缝刀面血迹涂抹与刃口附着遮罩, G=可平铺细密动脉溅血飞沫, B=液膜厚度/弯月面高度图, A=重力下淌血丝与垂滴通道（线性 NoColorSpace）",
    bake: "_import/Script_BakeBladeBloodTexture.mjs",
    source: {
      provider: "imagegen", date: "2026-11-27",
      prompt: "_import/Prompts/Texture_BladeBloodDetail.txt",
      note: "两张 1024×1024 纯白底正交实拍级血迹源图（涂抹飞溅 + 重力垂流）经 Script_BakeBladeBloodTexture.mjs 提取光学密度并打进单张 1024 RGBA WebP，源图留 _shots/BladeBloodSource（不入库）。",
    },
    consumers: [
      { file: "Data_Tuning_BladeBlood.mjs", token: "Texture_BladeBloodDetail" },
      { file: "Script_BladeBlood.mjs", token: "uBladeBloodMap" },
    ],
    files: [
      ["Texture_BladeBloodDetail.webp", "Detail", 1024, 1024],
    ],
  },
  {
    id: "RuralHouse", kind: "material", tier: "lazy",
    ormFrom: "GLB 材质 roughnessFactor 常数（Script_ConfigureRuralHousePbr）",
    bake: "Script_ConfigureRuralHousePbr.mjs",
    source: { provider: "imagegen", date: "2026-08-26" },
    consumers: [{ file: "Script_ConfigureRuralHousePbr.mjs", token: "Texture_RuralHouse" }],
    legacy: "Model_ChineseRuralHouse.glb 外链 .jpg uri；Normal 存 JPEG（有损法线）、无 ORM；换格式要重写 GLB",
    files: [
      ["Texture_RuralHouseEarthPlasterBase.jpg", "Base", 1024, 1024],
      ["Texture_RuralHouseLimePlasterBase.jpg", "Base", 1024, 1024],
      ["Texture_RuralHouseRoofTileBase.jpg", "Base", 1024, 1024],
      ["Texture_RuralHouseTimberBase.jpg", "Base", 1024, 1024],
      ["Texture_RuralHouseEarthPlasterNormal.jpg", "Normal", 1024, 1024],
      ["Texture_RuralHouseLimePlasterNormal.jpg", "Normal", 1024, 1024],
      ["Texture_RuralHouseRoofTileNormal.jpg", "Normal", 1024, 1024],
      ["Texture_RuralHouseTimberNormal.jpg", "Normal", 1024, 1024],
    ],
  },
  {
    id: "ExplosionFireSheet", kind: "vfx", tier: "fx",
    source: { provider: "cc0", date: "2026-08-25", ref: "https://opengameart.org/content/explosion-sheet boom3.png（StumpyStrust）", license: "CC0" },
    consumers: [{ file: "Script_Vfx.mjs", token: "Texture_ExplosionFire_01" }],
    files: [
      ["Texture_ExplosionFire_01.webp", "Atlas", 1024, 1024],
    ],
  },
  {
    id: "ExplosionUnityFlipbooks", kind: "vfx", tier: "fx",
    sizeReason: "Heavy_02 为 2048² 5×5 重炮序列帧（每格 409 px）",
    budgetReason: "Heavy_02 1.7 MB：25 帧无损 alpha 序列，重炮近景特写",
    source: { provider: "cc0", date: "2026-08-25", ref: "Unity Labs Free VFX image sequences & flipbooks", license: "CC0" },
    consumers: [{ file: "Script_Vfx.mjs", token: "Texture_ExplosionUnity" }],
    files: [
      ["Texture_ExplosionUnityCompact_01.webp", "Atlas", 1024, 1024],
      ["Texture_ExplosionUnityFireBall_02.webp", "Atlas", 1024, 1024],
      ["Texture_ExplosionUnityHeavy_02.webp", "Atlas", 2048, 2048],
    ],
  },
  {
    id: "VefectsFire", kind: "vfx", tier: "fx",
    source: { provider: "sourcePack", date: "2026-08-25", ref: "https://vefects.itch.io/free-fire-vfx-unity", license: "Vefects 免费游戏资产（发布页未附 CC 文本，不得写成 CC0）" },
    consumers: [{ file: "Script_Vfx.mjs", token: "Texture_Vefects" }],
    files: [
      ["Texture_VefectsFireMask_01.webp", "Mask", 256, 256],
      ["Texture_VefectsGroundFireMask_01.webp", "Mask", 512, 512],
      ["Texture_VefectsNoise_03.webp", "Mask", 512, 512],
      ["Texture_VefectsNoise_08.webp", "Mask", 256, 256],
      ["Texture_VefectsSmokeMask_01.webp", "Mask", 512, 512],
    ],
  },
  {
    id: "MuzzleFlash", kind: "vfx", tier: "fx",
    packing: "4x4 cells of 256 px; RGB = the flame's own light (sRGB, black = none), A = coverage from luminance for premultiplied blending: 0-3 rifle blast down the bore, 4-7 machine-gun fireball down the bore, 8-11 side plumes with the muzzle at the cell's bottom edge, 12-14 mirrored plumes, 15 procedural glow",
    bake: "_import/Script_BakeMuzzleFlashAtlas.py",
    source: { provider: "imagegen", date: "2026-10-21", prompt: "_import/Prompts/Texture_MuzzleFlash.txt",
      ref: "_import/Source/MuzzleFlash/", note: "Three photographic 2x2 sheets (front, fireball, side) cut, aligned and packed by the bake script; replaces the 2026-10-20 procedural star pass the user found cartoonish. Cell roles follow COD WaW view muzzle-flash effects (random atlas cell, roll and size per shot)" },
    consumers: [{ file: "Data_Tuning_FirearmHandling.mjs", token: "Texture_MuzzleFlash_01" }],
    files: [["Texture_MuzzleFlash_01.webp", "Atlas", 1024, 1024]],
  },
  {
    id: "IncomingMarker", kind: "vfx", tier: "fx",
    packing: "R 线稿、G 颗粒、B 尘团",
    bake: "_import/BuildIncomingMarkerTexture.py",
    source: { provider: "imagegen", date: "2026-09-05" },
    consumers: [{ file: "Script_Vfx.mjs", token: "Texture_IncomingMarker_01" }],
    legacy: "768² 不是 2 的幂",
    files: [
      ["Texture_IncomingMarker_01.webp", "Mask", 768, 768],
    ],
  },
  {
    id: "BulletImpactPbrAtlas", kind: "decal", tier: "fx",
    bake: "_import/Script_BakeBulletImpactPbr.py",
    source: { provider: "imagegen", date: "2026-09-13" },
    consumers: [{ file: "Script_Vfx.mjs", token: "Texture_BulletImpactPbrAtlas" }],
    legacy: "1536×512 三格图集不是 2 的幂",
    files: [
      ["Texture_BulletImpactPbrAtlasBase.webp", "Base", 1536, 512],
      ["Texture_BulletImpactPbrAtlasNormal.webp", "Normal", 1536, 512],
      ["Texture_BulletImpactPbrAtlasOrm.webp", "Orm", 1536, 512],
    ],
  },
  {
    id: "BloodSplatter", kind: "decal", tier: "fx",
    packing: "只采 A（液滴 / 渗透细节）",
    source: { provider: "cc0", date: "2026-09-11", ref: "https://opengameart.org/content/blood-splatter（ExileGL）", license: "CC0" },
    consumers: [{ file: "Data_Tuning_Blood.mjs", token: "Texture_BloodSplatterCc0" }],
    legacy: "1600×1200 不是 2 的幂（2026-09-28 已转 webp）",
    files: [
      ["Texture_BloodSplatterCc0.webp", "Mask", 1600, 1200],
    ],
  },
  {
    id: "HudDamageArc", kind: "hud", tier: "ui", assetBudgetBytes: 18 * 1024,
    source: {
      provider: "imagegen", date: "2026-11-27", ref: "OpenAI Image API, gpt-image-2, high",
      prompt: "Texture/Hud/Data_HudDamageArtwork.md",
    },
    consumers: [{ file: "Data_Tuning_Hud.mjs", token: "Texture_HudDamageArc_DryBrush" }],
    files: [["Hud/Texture_HudDamageArc_DryBrush.png", "Image", 640, 248]],
  },
  {
    id: "HudPeripheralBlood", kind: "hud", tier: "ui",
    source: { provider: "imagegen", date: "2026-10-13", prompt: "_import/Prompts/Texture_HudPeripheralBlood.txt" },
    bake: "_import/Script_ImportHudBlood.py",
    consumers: [{ file: "Style_Game.css", token: "Texture_HudPeripheralBlood" }],
    files: [["Hud/Texture_HudPeripheralBlood.webp", "Image", 1672, 941]],
  },
  {
    id: "HudCriticalBlood", kind: "hud", tier: "ui",
    source: { provider: "imagegen", date: "2026-09-11", prompt: "Texture/Hud/Data_HudDamageArtwork.md" },
    consumers: [{ file: "Style_Game.css", token: "Texture_HudCriticalBlood" }],
    files: [
      ["Hud/Texture_HudCriticalBlood.webp", "Image", 1672, 941],
    ],
  },
  {
    id: "LensMudSpatter", kind: "hud", tier: "ui",
    source: { provider: "lovart", date: "2026-09-25", ref: "thread e066bc41-8584-4452-ba96-00fd35fde6be", prompt: "Texture/Hud/Data_HudDamageArtwork.md" },
    consumers: [{ file: "Data_OpeningLens.mjs", token: "Texture_LensMudSpatter" }],
    files: [
      ["Hud/Texture_LensMudSpatter.webp", "Image", 1280, 720],
    ],
  },
  {
    id: "HudMeleeKillBlood", kind: "hud", tier: "ui",
    source: { provider: "imagegen", date: "2026-09-14" },
    consumers: [{ file: "Data_Tuning_Hud.mjs", token: "Texture_HudMeleeKillBlood" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Hud/Texture_HudMeleeKillBlood.webp", "Image", 1920, 1080],
      ["Hud/Texture_HudMeleeKillBloodRightBurst.webp", "Image", 1920, 1080],
      ["Hud/Texture_HudMeleeKillBloodThinSplash.webp", "Image", 1920, 1080],
    ],
  },
  {
    id: "HudWeaponIcons", kind: "hud", tier: "ui",
    bake: "Script_HudWeaponSilhouette.mjs",
    source: { provider: "procedural", date: "2026-09-13", ref: "Script_HudWeaponSilhouette.mjs 从武器模型渲剪影" },
    consumers: [{ file: "Data_HudWeaponIcons.mjs", token: "Texture_HudWeapon_" }],
    files: [
      ["Hud/Texture_HudWeapon_Dadao.png", "Image", 361, 60],
      ["Hud/Texture_HudWeapon_HanYang.png", "Image", 501, 78],
      ["Hud/Texture_HudWeapon_ServicePistol.png", "Image", 89, 52],
      ["Hud/Texture_HudWeapon_Type11.png", "Image", 440, 103],
      ["Hud/Texture_HudWeapon_Type38.png", "Image", 511, 79],
      ["Hud/Texture_HudWeapon_Zb26.png", "Image", 467, 131],
      ["Hud/Texture_HudWeapon_ZhongZheng.png", "Image", 445, 66],
    ],
  },
  {
    id: "GrenadeReticleIcon", kind: "icon", tier: "ui",
    source: { provider: "imagegen", date: "2026-09-14" },
    consumers: [{ file: "Style_Game.css", token: "Icon_GrenadeReticle" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Icon_GrenadeReticle.png", "Image", 256, 256],
    ],
  },
  {
    id: "GrenadeWarningIcon", kind: "icon", tier: "ui",
    source: { provider: "imagegen", date: "2026-09-14" },
    consumers: [{ file: "Style_Game.css", token: "Icon_GrenadeWarning" }],
    legacy: "来源 / 提示词未记录；1254² 远超图标需要",
    files: [
      ["Icon_GrenadeWarning.webp", "Image", 1254, 1254],
    ],
  },
  {
    id: "SettingsToolsIcon", kind: "icon", tier: "ui",
    source: { provider: "imagegen", date: "2026-09-14" },
    consumers: [{ file: "Style_Editor.css", token: "Icon_SettingsTools" }],
    legacy: "来源 / 提示词未记录",
    files: [
      ["Hud/Icon_SettingsTools.png", "Image", 128, 128],
    ],
  },
  {
    id: "ReturnToRanks", kind: "menu", tier: "ui",
    source: { provider: "imagegen", date: "2026-12-12", prompt: "_import/Prompts/Texture_ReturnToRanks.txt",
      note:"《归队》使用既有四格分镜图版的右上角，提取单格并压缩为 WebP。" },
    consumers: [{file:"Style_Game.css",token:"Texture_ReturnToRanks"}, {file:"ReturnToRanks.html",token:"Texture_ReturnToRanks"}],
    files: [["Menu/Texture_ReturnToRanks.webp","Image",768,432]],
  },
  {
    id: "MissionMenuArt", kind: "menu", tier: "ui",
    source: { provider: "imagegen", date: "2026-08-31" },
    consumers: [{ file: "Script_Menu.mjs", token: "Texture_MissionCh" }, { file: "Style_Menu.css", token: "Texture_MissionCh1NanLu" }],
    legacy: "来源 / 提示词未记录（2026-09-28 已转 webp）",
    files: [
      ["Menu/Texture_MissionCh0Chuchuan.webp", "Image", 1672, 941],
      ["Menu/Texture_MissionCh1NanLu.webp", "Image", 1672, 941],
      ["Menu/Texture_MissionCh2Shouliudan.webp", "Image", 1672, 941],
      ["Menu/Texture_MissionCh3Jiuhusuo.webp", "Image", 1672, 941],
      ["Menu/Texture_MissionCh4DongguanYe.webp", "Image", 1672, 941],
      ["Menu/Texture_MissionCh5Chengqiang.webp", "Image", 1672, 941],
      ["Menu/Texture_MissionCh6Zuihou.webp", "Image", 1672, 941],
    ],
  },
  {
    id: "AboutDossier", kind: "menu", tier: "ui",
    bake: "_import/Script_EncodeAboutDossier.py", bakeRecord: "_import/TextureBakes/Texture_AboutDossier.json",
    source: { provider: "imagegen", date: "2026-10-13", ref: "Approved About dossier, blank alpha cutout", prompt: "_import/Prompts/Texture_AboutDossier.txt" },
    consumers: [{ file: "Style_About.css", token: "Texture_AboutDossierImage" }],
    files: [["Menu/Texture_AboutDossierImage.webp", "Image", 1402, 1122]],
    note: "Blank paper, folder and bronze clip only. Text and links remain live DOM; requested only when About opens.",
  },
  {
    "id": "BootPaperPbr",
    "kind": "menu",
    "tier": "ui",
    "normalConvention": "gl",
    "metersPerTile": null,
    "packing": "Normal RGB tangent OpenGL +Y; RoughnessMask RGB scalar roughness, A paper coverage; linear data.",
    "source": {
      "provider": "imagegen",
      "date": "2026-10-06",
      "ref": "Per-paper UV-aligned relief. Three replacements dated 2026-11-26 use the relief from their matching reference sheets.",
      "prompt": "_import/Prompts/Texture_BootPaperPbr.txt"
    },
    "bake": "_import/Script_BakeBootPaperPbr.mjs",
    "bakeRecord": "_import/TextureBakes/Data_BootPaperPbr.json",
    "consumers": [
      {
        "file": "Script_BootPapers.mjs",
        "token": "RoughnessMask"
      }
    ],
    "note": "UV-aligned UI data maps; dedicated bake avoids tiling and color grading. Worker only fetches the selected pair (187-318 KiB).",
    "files": [
      [
        "Menu/BootPaper/Texture_BootPaperLiBao19370709Normal.webp",
        "Normal",
        489,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperLiBao19370709RoughnessMask.webp",
        "Mask",
        489,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperShenBao19370731Normal.webp",
        "Normal",
        344,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperShenBao19370731RoughnessMask.webp",
        "Mask",
        344,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperWenHui19380125Normal.webp",
        "Normal",
        512,
        351
      ],
      [
        "Menu/BootPaper/Texture_BootPaperWenHui19380125RoughnessMask.webp",
        "Mask",
        512,
        351
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370820Normal.webp",
        "Normal",
        335,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370820RoughnessMask.webp",
        "Mask",
        335,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370906Normal.webp",
        "Normal",
        335,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370906RoughnessMask.webp",
        "Mask",
        335,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370911Normal.webp",
        "Normal",
        344,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370911RoughnessMask.webp",
        "Mask",
        344,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371001Normal.webp",
        "Normal",
        335,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371001RoughnessMask.webp",
        "Mask",
        335,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371106Normal.webp",
        "Normal",
        344,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371106RoughnessMask.webp",
        "Mask",
        344,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371111Normal.webp",
        "Normal",
        512,
        360
      ],
      [
        "Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371111RoughnessMask.webp",
        "Mask",
        512,
        360
      ],
      [
        "Menu/BootPaper/Texture_BootPaperJiuGuoShiBao19371220Normal.webp",
        "Normal",
        489,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperJiuGuoShiBao19371220RoughnessMask.webp",
        "Mask",
        489,
        512
      ],
      [
        "Menu/BootPaper/Texture_BootPaperChinaWeeklyReview19371106Normal.webp",
        "Normal",
        512,
        351
      ],
      [
        "Menu/BootPaper/Texture_BootPaperChinaWeeklyReview19371106RoughnessMask.webp",
        "Mask",
        512,
        351
      ]
    ]
  },
  {
    id: "BootPaper", kind: "menu", tier: "ui",
    source: { provider: "lovart", date: "2026-09-30", ref: "初版纸底来自 Lovart 项目 oKHfWa1O2A。2026-11-26 三张以用户参考和 OpenAI 图片 API 还原纸底，真实图文由 Script_ComposeBootPaper 正片叠底。", prompt: "_import/Prompts/Texture_BootPaper.txt" },
    consumers: [{ file: "Data_BootPapers.mjs", token: "Texture_BootPaper" }],
    budgetReason: "11 张战前报纸剪报（原图印在做旧纸上），每次开机只按需下载其中 1 张（约 0.2 MB），其余 10 张不进玩家的下载量",
    files: [
      ["Menu/BootPaper/Texture_BootPaperChinaWeeklyReview19371106.webp", "Image", 1569, 1075],
      ["Menu/BootPaper/Texture_BootPaperJiuGuoShiBao19371220.webp", "Image", 1098, 1149],
      ["Menu/BootPaper/Texture_BootPaperLiBao19370709.webp", "Image", 1098, 1149],
      ["Menu/BootPaper/Texture_BootPaperShenBao19370731.webp", "Image", 775, 1152],
      ["Menu/BootPaper/Texture_BootPaperWenHui19380125.webp", "Image", 1569, 1075],
      ["Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370820.webp", "Image", 754, 1152],
      ["Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370906.webp", "Image", 754, 1152],
      ["Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19370911.webp", "Image", 775, 1152],
      ["Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371001.webp", "Image", 754, 1152],
      ["Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371106.webp", "Image", 775, 1152],
      ["Menu/BootPaper/Texture_BootPaperZhanShiHuaKan19371111.webp", "Image", 1573, 1105],
    ],
  },
  // ——— 2026-10-22 白盒关卡编辑器的河沟示意（Script_EditorBlockoutCreek）：只有反照率的示意贴图，叠在白盒地面 / 水面上，正片不用 ———
  {
    id: "EditorCreekMud", kind: "decal", tier: "editor",
    source: { provider: "lovart", date: "2026-10-22", ref: "thread 4b44ecda-1975-48ed-ae3d-6387df233e36（快速模式，GPT Image 2）",
      prompt: "_import/Prompts/Texture_EditorCreekMud.txt",
      note: "湿的黄褐色河泥 / 陡坎泥土（干裂、草根、水渍），俯视正交无光影；源图 2048 方在 tmp/EditorCreekTex/mud（不进仓库），本地按边缘交叉淡化 48 px 去接缝后缩到 1024 存 webp" },
    consumers: [{ file: "Data_Tuning_WhiteboxMaterial.mjs", token: "Texture_EditorCreekMudBase" },
      { file: "Script_EditorBlockoutCreek.mjs", token: "BLOCKOUT_CREEK_LOOK.mud" }],
    files: [
      ["Editor/Texture_EditorCreekMudBase.webp", "Base", 1024, 1024],
    ],
  },
  {
    id: "EditorCreekWater", kind: "decal", tier: "editor",
    source: { provider: "lovart", date: "2026-10-22", ref: "thread 0e3b0c51-61e2-4820-a02f-e2ded4dda9b9（快速模式，GPT Image 2）",
      prompt: "_import/Prompts/Texture_EditorCreekWater.txt",
      note: "浑浊的浅河水面（黄褐偏绿、细波纹、漂着草屑），俯视正交无反光；源图在 tmp/EditorCreekTex/water（不进仓库），边缘交叉淡化 96 px 去接缝后缩到 1024 存 webp" },
    consumers: [{ file: "Data_Tuning_WhiteboxMaterial.mjs", token: "Texture_EditorCreekWaterBase" },
      { file: "Script_EditorBlockoutCreek.mjs", token: "BLOCKOUT_CREEK_LOOK.water" }],
    files: [
      ["Editor/Texture_EditorCreekWaterBase.webp", "Base", 1024, 1024],
    ],
  },
  {
    id: "GlobalShProbe", kind: "environment", tier: "offline",
    note: "离线投影成 SH 系数写进 Data_GlobalShProbe.mjs，运行时不下载",
    source: { provider: "sourcePack", date: "2026-08-22", ref: "three.js examples/textures/equirectangular/venice_sunset_1k.hdr", license: "MIT" },
    consumers: [{ file: "Data_GlobalShProbe.mjs", token: "venice_sunset_1k.hdr" }],
    files: [
      ["Texture_GlobalShProbeVeniceSunset_1k.hdr", "Environment", 1024, 512],
    ],
  },
  {
    id: "OxCartPbr", kind: "bakeInput", tier: "offline",
    bake: "_blender/Script_OxCartPbrBake.py",
    source: { provider: "imagegen", date: "2026-09-24" },
    consumers: [{ file: "_blender/Script_OxCartBake.py", token: "texture_dir" }],
    legacy: "glTF 通道名（BaseColor / MetallicRoughness）+ PNG；只作 Script_OxCartBake 嵌进 GLB 的输入，不是运行时贴图",
    files: [
      ["OxCart/Texture_ElmBaseColor.png", "BaseColor", 256, 256],
      ["OxCart/Texture_ForgedIronBaseColor.png", "BaseColor", 256, 256],
      ["OxCart/Texture_HarnessLeatherBaseColor.png", "BaseColor", 256, 256],
      ["OxCart/Texture_HorseCoatBaseColor.png", "BaseColor", 256, 256],
      ["OxCart/Texture_OxCoatBaseColor.png", "BaseColor", 256, 256],
      ["OxCart/Texture_ElmNormal.png", "Normal", 256, 256],
      ["OxCart/Texture_ForgedIronNormal.png", "Normal", 256, 256],
      ["OxCart/Texture_HarnessLeatherNormal.png", "Normal", 256, 256],
      ["OxCart/Texture_HorseCoatNormal.png", "Normal", 256, 256],
      ["OxCart/Texture_OxCoatNormal.png", "Normal", 256, 256],
      ["OxCart/Texture_ElmMetallicRoughness.png", "MetallicRoughness", 256, 256],
      ["OxCart/Texture_ForgedIronMetallicRoughness.png", "MetallicRoughness", 256, 256],
      ["OxCart/Texture_HarnessLeatherMetallicRoughness.png", "MetallicRoughness", 256, 256],
      ["OxCart/Texture_HorseCoatMetallicRoughness.png", "MetallicRoughness", 256, 256],
      ["OxCart/Texture_OxCoatMetallicRoughness.png", "MetallicRoughness", 256, 256],
    ],
  },
  {
    id: "PaperProps", kind: "print", tier: "offline",
    bake: "Texture/Script_MakePaperProps.mjs",
    source: { provider: "imagegen", date: "2026-08-28", prompt: "Texture/Data_PaperProps.md" },
    consumers: [{ file: "Texture/Script_MakePaperProps.mjs", token: "Texture_Paper" }],
    legacy: "搁置章节的纸品（非 2 的幂 PNG，当前无运行时请求；按用户口径资产保留）",
    files: [
      ["Texture_PaperEndingMap.png", "Image", 1536, 1024],
      ["Texture_PaperLeaflet.png", "Image", 1024, 1536],
      ["Texture_PaperLetter.png", "Image", 1024, 1536],
      ["Texture_PaperNewspaper.png", "Image", 1024, 1448],
    ],
  },
  {
    id: "PaperPropsDoc", kind: "doc", tier: "offline",
    consumers: [],
    files: [
      ["Data_PaperProps.md", "Doc", 0, 0],
    ],
  },
  {
    id: "HudDamageArtworkDoc", kind: "doc", tier: "offline",
    consumers: [],
    files: [
      ["Hud/Data_HudDamageArtwork.md", "Doc", 0, 0],
    ],
  },
  {
    id: "SettingsIconDoc", kind: "doc", tier: "offline",
    consumers: [],
    files: [["Hud/Data_SettingsIcon.md", "Doc", 0, 0]],
  },
  {
    id: "PaperPropsTool", kind: "tool", tier: "offline",
    source: { provider: "procedural", date: "2026-08-28", ref: "Texture/Script_MakePaperProps.mjs" },
    consumers: [],
    legacy: "生成脚本应放 _import/，不该在运行时贴图目录",
    files: [
      ["Script_MakePaperProps.mjs", "Tool", 0, 0],
    ],
  },
  {
    id: "BunkerPosterTool", kind: "tool", tier: "offline",
    source: { provider: "procedural", date: "2026-09-25", ref: "Texture/Script_MakeBunkerPoster.mjs" },
    consumers: [],
    legacy: "生成脚本应放 _import/，不该在运行时贴图目录",
    files: [
      ["Script_MakeBunkerPoster.mjs", "Tool", 0, 0],
    ],
  },
  // ——— 2026-09-28 阶段 B1：第一关白盒体块材质（Data_FirstLevelWhiteboxMaterials 的外观表）———
  {
    id: "VillageMudPlaster", kind: "material", tier: "level:FirstLevel", toneClass: "rammedEarth",
    metersPerTile: 2.8,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_VillageMudPlaster.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "thread c49f64d2-e41b-43cc-ad16-6924283c950c",
      prompt: "_import/Prompts/Texture_VillageMudPlaster.txt", note: "土坯墙外抹黄泥（剥落露土坯与青砖）；源图 _shots/Gap3A_Source/B1/Gen_VillageMudPlaster.png" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "VillageMudPlaster" },
      { file: "Data_FirstLevelWhiteboxMaterials.mjs", token: "VillageMudPlaster" }],
    files: [
      ["Texture_VillageMudPlasterBase.webp", "Base", 1024, 1024],
      ["Texture_VillageMudPlasterNormal.webp", "Normal", 512, 512],
      ["Texture_VillageMudPlasterOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "VillageLimePlaster", kind: "material", tier: "level:FirstLevel", toneClass: "limePlaster",
    metersPerTile: 3.6,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_VillageLimePlaster.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "thread 2065f322-4522-4401-9c75-813021deb25f（第 2 抽；第 1 抽 fc054f4b 麻点太密）",
      prompt: "_import/Prompts/Texture_VillageLimePlaster.txt", note: "白灰抹面（少量剥落露泥与砖）；源图循环平移半图后烘（Gen_VillageLimePlaster2Roll.png），过 border 门" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "VillageLimePlaster" },
      { file: "Data_FirstLevelWhiteboxMaterials.mjs", token: "VillageLimePlaster" }],
    files: [
      ["Texture_VillageLimePlasterBase.webp", "Base", 1024, 1024],
      ["Texture_VillageLimePlasterNormal.webp", "Normal", 512, 512],
      ["Texture_VillageLimePlasterOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "VillageRoofTile", kind: "material", tier: "level:FirstLevel", toneClass: "roofTile",
    metersPerTile: 2,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_VillageRoofTile.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "thread 70d8c343-0fb0-418e-b377-fb4358d0a393",
      prompt: "_import/Prompts/Texture_VillageRoofTile.txt", note: "小青瓦屋面，瓦垄沿图像竖向（运行时按坡向转 UV）" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "VillageRoofTile" },
      { file: "Data_FirstLevelWhiteboxMaterials.mjs", token: "VillageRoofTile" }],
    files: [
      ["Texture_VillageRoofTileBase.webp", "Base", 1024, 1024],
      ["Texture_VillageRoofTileNormal.webp", "Normal", 512, 512],
      ["Texture_VillageRoofTileOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "VillageTimber", kind: "material", tier: "level:FirstLevel", toneClass: "weatheredWood",
    metersPerTile: 1,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_VillageTimber.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "thread 9fba4e96-0608-49d4-bfef-95662616159e",
      prompt: "_import/Prompts/Texture_VillageTimber.txt", note: "风化灰褐木料，木纹沿图像竖向（运行时顺盒子长边）" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "VillageTimber" },
      { file: "Data_FirstLevelWhiteboxMaterials.mjs", token: "VillageTimber" }],
    files: [
      ["Texture_VillageTimberBase.webp", "Base", 1024, 1024],
      ["Texture_VillageTimberNormal.webp", "Normal", 512, 512],
      ["Texture_VillageTimberOrm.webp", "Orm", 512, 512],
    ],
  },
  {
    id: "RailBallast", kind: "material", tier: "level:FirstLevel", toneClass: "stone",
    metersPerTile: 1.5,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_RailBallast.json",
    source: { provider: "lovart", date: "2026-09-28", ref: "thread 2be6e117-4b61-449d-ae5f-ced56d0e8e42",
      prompt: "_import/Prompts/Texture_RailBallast.txt", note: "铁路道砟（碎石 + 尘土）；512 足够（1.5 m 一张 = 341 px/m）" },
    consumers: [{ file: "Data_LevelTextureSets.mjs", token: "RailBallast" },
      { file: "Data_FirstLevelWhiteboxMaterials.mjs", token: "RailBallast" }],
    files: [
      ["Texture_RailBallastBase.webp", "Base", 512, 512],
      ["Texture_RailBallastNormal.webp", "Normal", 256, 256],
      ["Texture_RailBallastOrm.webp", "Orm", 256, 256],
    ],
  },
  {
    id: "HistoryCodexPortrait", kind: "menu", tier: "lazy",
    source: {provider: "user", date: "2026-10-13", ref: "https://app.notion.com/p/3ed60335331c81bc84b5cafa945a4751", license: "Historical documentary reproduction; original publication and provenance retained in docs/Data_HistoryCodex.md; not asserted CC0."},
    bake: "_import/Script_HistoryCodexBake.py", consumers: [{file: "Data_HistoryCodex.mjs", token: "WangMingzhang"}],
    files: [["Menu/History/Texture_HistoryWangMingzhangImage.webp", "Image", 817, 1063]],
  },
  {
    id: "HistoryCodexMemoir", kind: "menu", tier: "lazy",
    source: {provider: "user", date: "2026-10-13", ref: "https://ks3-cn-beijing.ksyun.com/attachment/b1a9f551fb36af74de7926b2ba283874", license: "Attributed source scans supplied through the user's research archive; copyright remains with the original rights holders, not asserted CC0."},
    bake: "_import/Script_HistoryCodexBake.py", consumers: [{file: "Data_HistoryCodex.mjs", token: "ZhangMemoir"}],
    files: Array.from({length: 17}, (_, index) => [`Menu/History/Texture_HistoryZhangMemoir${String(index + 1).padStart(2, "0")}Image.webp`, "Image", 800, 1200]),
  },
  {
    id: "HistoryCodexPress", kind: "menu", tier: "lazy",
    source: {provider: "user", date: "2026-11-26", ref: "https://commons.wikimedia.org/wiki/File:NLC1080-00N000846-4978_新華日報_1938年04月08日.pdf", prompt: "_import/Prompts/Texture_BootPaper.txt", license: "1938 newspaper documentary reproduction credited to the National Library of China. The display paper was restored with the OpenAI Image API."},
    bake: "_import/Script_HistoryCodexBake.py", consumers: [{file: "Data_HistoryCodex.mjs", token: "XinhuaDaily19380408"}],
    files: [["Menu/History/Texture_HistoryXinhuaDaily19380408Image.webp", "Image", 775, 1152]],
  },
  {
    id: "HistoryCodexPhoto", kind: "menu", tier: "lazy",
    source: {provider: "user", date: "2026-10-13", ref: "https://www.krzzjn.com/show-1209-76894.html", license: "Historical documentary reproduction; reproduction marks and source retained; photographer unconfirmed, not asserted CC0."},
    bake: "_import/Script_HistoryCodexBake.py", consumers: [{file: "Data_HistoryCodex.mjs", token: "WuhanMemorial"}],
    files: [["Menu/History/Texture_HistoryWuhanMemorialImage.webp", "Image", 319, 450]],
  },
  {
    id: "HistoryCodexConscription", kind: "menu", tier: "lazy",
    source: {provider: "user", date: "2026-10-14", ref: "https://app.notion.com/p/3f960335331c81e58824e011707ddc85", license: "Attributed historical documents and a provincial gazetteer diagram. Source URLs and transformations recorded in _import/Data_HistoryConscriptionImages.json; no CC0 claim."},
    bake: "_import/Script_HistoryConscriptionBake.py", consumers: [{file: "Data_HistoryCodex.mjs", token: "SichuanConscription"}],
    files: [
      ["Menu/History/Texture_HistoryConscriptionProcedureImage.webp", "Image", 1070, 1505],
      ["Menu/History/Texture_HistoryLeshanConscription1943Image.webp", "Image", 400, 599],
      ["Menu/History/Texture_HistoryZhongjiangConscription1945Image.webp", "Image", 299, 369],
    ],
  },
  {
    id: "GrenadeFuseSpark", kind: "vfx", tier: "fx",
    source: {
      provider: "jimeng", date: "2026-11-24",
      ref: "canvas df0c1006-016f-4e1d-a8dc-3acd4d381952; node node_7gkdrkpgdx; resource fd242700-87e8-4cde-9a24-c47df277c8cf",
      prompt: "_import/Prompts/Texture_GrenadeFuseSpark.txt",
      note: "Seedream 5.0 Pro 生成的 2×2 木柄手榴弹拉火引信火花图集，纯黑底去边，用于第一人称拉线起燃火花与温雷喷焰。",
    },
    consumers: [{ file: "Data_TimedGrenade.mjs", token: "Texture_GrenadeFuseSpark_01.webp" }],
    files: [["Texture_GrenadeFuseSpark_01.webp", "Atlas", 512, 512]],
  },
  {
    id: "GrenadeFuseSmoke", kind: "vfx", tier: "fx",
    source: {
      provider: "jimeng", date: "2026-11-24",
      ref: "canvas df0c1006-016f-4e1d-a8dc-3acd4d381952; node node_7rvpnfz9v4; resource a303e9a7-f25d-44d0-a87a-33365e02f99d",
      prompt: "_import/Prompts/Texture_GrenadeFuseSmoke.txt",
      note: "Seedream 5.0 Pro 生成的 2×2 引信硫磺细烟图集，带平滑 alpha，用于手持温雷与飞行尾烟。",
    },
    consumers: [{ file: "Data_TimedGrenade.mjs", token: "Texture_GrenadeFuseSmoke_01.webp" }],
    files: [["Texture_GrenadeFuseSmoke_01.webp", "Atlas", 512, 512]],
  },
  {
    id: "TimedGrenadeBand", kind: "material", tier: "lazy",
    toneClass: null,
    toneReason: "UV atlas for special pull-cord stick grenade crimson tactical band and braided hemp pull cord",
    metersPerTile: null,
    bake: "_import/Script_BakePbrTexture.py",
    bakeRecord: "_import/TextureBakes/Texture_TimedGrenadeBand.json",
    source: {
      provider: "jimeng", date: "2026-11-24",
      ref: "canvas df0c1006-016f-4e1d-a8dc-3acd4d381952; node node_85mxgh571t; resource 8c65e7cc-d58e-4f7c-b90b-657b7dd22c8b",
      prompt: "_import/Prompts/Texture_TimedGrenadeBand.txt",
      note: "Seedream 5.0 Pro 生成的红褐军布警示带 + 麻绳编织双区 UV 贴图，仅爆炸测试场特制拉线木柄弹按需加载。",
    },
    consumers: [{ file: "Data_TimedGrenade.mjs", token: "Texture_TimedGrenadeBandBase.webp" }],
    files: [
      ["Texture_TimedGrenadeBandBase.webp", "Base", 512, 512],
      ["Texture_TimedGrenadeBandNormal.webp", "Normal", 256, 256],
      ["Texture_TimedGrenadeBandOrm.webp", "Orm", 256, 256],
    ],
  },

]);
