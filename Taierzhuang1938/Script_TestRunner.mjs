// ===========================================================================
// Script_TestRunner.mjs —— 台儿庄白盒的测试分级入口
//
// 现有测试按爆炸半径分三档，并按执行时机提供 profile：
//   quick：默认，纯 Node 快测 + 改动领域的纯 Node 探针。
//   prepush：领域完整探针 + 由文件风险触发的 Boot/Play/Geo 门禁。
//   full：旧版完整 Tier 0 + 领域探针；--tier=0/1/2 保持兼容。
//   Tier 1：按领域触发的自动深度探针；--changed 可从 Git 改动自动推断。
//   Tier 2：对机器敏感或需要人工看图的低频审查，不被 --changed 自动触发。
//
// 常用命令：
//   node Taierzhuang1938/Script_TestRunner.mjs
//   node Taierzhuang1938/Script_TestRunner.mjs --changed=origin/master
//   node Taierzhuang1938/Script_TestRunner.mjs --profile=prepush --changed=origin/master
//   node Taierzhuang1938/Script_TestRunner.mjs --profile=full --changed=origin/master
//   node Taierzhuang1938/Script_TestRunner.mjs --domain=terrain
//   node Taierzhuang1938/Script_TestRunner.mjs --tier=1
//   node Taierzhuang1938/Script_TestRunner.mjs --tier=2
//   node Taierzhuang1938/Script_TestRunner.mjs --only=MenuTest
//   node Taierzhuang1938/Script_TestRunner.mjs --list
//
// 默认只透出子测试的阶段行和每分钟心跳；失败时打印尾部，--verbose 透传全程。
// 浏览器测试的历史红可按断言名显式基线化（testDefs[*].expectedFailures）：历史红仍显示，但只有新增红使默认命令失败；
// --strict-baseline 可让历史红也返回失败。
// ===========================================================================

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const fileHere = fileURLToPath(import.meta.url);
const dirHere = path.dirname(fileHere);
const repoRoot = path.resolve(dirHere, "..");
const requireHere = createRequire(import.meta.url);
const defaultTimeoutMs = 10 * 60 * 1000;
const heartbeatMs = 60 * 1000;
const maxCaptureChars = 4 * 1024 * 1024;
const browserLockPath = path.join(os.tmpdir(), "Taierzhuang1938_BrowserTests.lock");
const browserLockPollMs = 5 * 1000;
const browserLockWaitTimeoutMs = 60 * 60 * 1000;
const browserLockWriteGraceMs = 10 * 1000;

// 2026-09-06：整局通关测试 Script_PlayTest.mjs 随第一关到终章的废弃一起删除（正片只剩序章，
// 七章通关链不再存在）。expectedFailures 基线机制保留在 AssessResult 里，现在没有测试登记基线。

export const testDefs = {
  EncounterPlayTest: {file:"Script_EncounterPlayTest.mjs",desc:"Independent scene, keyframe starts, real arrival and survival, reinforcement slots and immutable drafts"},
  EncounterTankTest: {file:"Script_EncounterTankTest.mjs",desc:"Type 94 tankette combat AI, walk-in warning bursts, cover suppression, armor aggro, Yao decoy and dead-zone rules"},
  EncounterVariantsTest: {file:"Script_EncounterVariantsTest.mjs",desc:"Multi-level encounter variants, 01-07 shared parity, z<355 scene inheritance, overrides, isolated drafts and merged 08-13 Play gates"},
  EncounterLibraryTest: {file:"Script_EncounterLibraryTest.mjs",desc:"Derived asset cache reuse, source and import settings invalidation, terrain precision and packet validation"},
  EncounterLibraryBrowserTest: {file:"Script_EncounterLibraryBrowserTest.mjs",timeoutMs:420000,desc:"Fresh browser uses the disk Library, warm shader variants, retained editor activity and explicit cache release"},
  EncounterPlayBrowserTest: {file:"Script_EncounterPlayBrowserTest.mjs",timeoutMs:900000,desc:"Play and Stop, real game controls, formal cast, single/dual camera world and editor restoration"},
  EncounterWeaponStallBrowserTest: {file:"Script_EncounterWeaponStallBrowserTest.mjs",timeoutMs:480000,desc:"Cold and retained Play: terrain reuse, first bolt and reload GPU uploads, partial and empty magazines"},
  EncounterInputBrowserTest: {file:"Script_EncounterInputBrowserTest.mjs",timeoutMs:600000,desc:"Play keyboard focus after resume, layout changes, outer Escape and sustained gameplay"},
  EncounterWeaponPickupBrowserTest: {file:"Script_EncounterWeaponPickupBrowserTest.mjs",timeoutMs:720000,desc:"Play F pickup and swap of an aimed gun inside a beat action area; F beat action and no pickup prompt otherwise"},
  VillageStealthPlayTest: {file:"Script_VillageStealthPlayTest.mjs",desc:"Actual weapon counters, collision-aware pull, sight occlusion, released control and alarm reset"},
  VillageStealthPlayBrowserTest: {file:"Script_VillageStealthPlayBrowserTest.mjs",timeoutMs:900000,desc:"Real temple Play control, gunshot and grenade failure, keyboard retry and restored supplies at 720p"},
  LevelFlowTest: { file: "Script_LevelFlowTest.mjs", desc: "Encounter gates, continuous passage junctions, deterministic waves and annotation data" },
  LevelFlowVillageTest: { file: "Script_LevelFlowVillageTest.mjs", desc: "Temple passage, concealed patrol and wounded, cart release, stealth failure and retry rules" },
  LevelFlowBeishaheBrowserTest: { file: "Script_LevelFlowBeishaheBrowserTest.mjs", timeoutMs:180000, desc:"Beishahe house openings, shelter entrances/interiors, readable landmarks and wall writing at 720p" },
  LevelFlowAmbushTest: { file: "Script_LevelFlowAmbushTest.mjs", desc: "Infantry-first pursuit, evacuated civilians, named ambush trenches, bomb approaches and draft migration" },
  LevelFlowFrontDefenseTest: { file: "Script_LevelFlowFrontDefenseTest.mjs", desc: "Covered pursuit, surviving friendly suppression, player forward defense and draft migration" },
  LevelFlowCodexTest: { file: "Script_LevelFlowCodexTest.mjs", desc: "Local Codex chat attachments, final replies, history and session resume" },
  LevelFlowChatBrowserTest: { file: "Script_LevelFlowChatBrowserTest.mjs", timeoutMs: 90000, desc: "Encounter chat columns, bubbles, marked screenshots, automatic context and reload" },
  LevelFlowBrowserTest: { file: "Script_LevelFlowBrowserTest.mjs", timeoutMs: 180000, desc: "Encounter editor 720p, connected T-junction pixels, independent viewports and PNG round-trip" },
  LevelFlowDebugBrowserTest: { file: "Script_LevelFlowDebugBrowserTest.mjs", timeoutMs: 240000, desc: "Editor Profiler and frame captures ordered by viewport, WebGL2/Canvas2D and popup lifecycle" },
  LevelFlowTouchBrowserTest: { file: "Script_LevelFlowTouchBrowserTest.mjs", timeoutMs: 90000, desc: "Native touchscreen pinch, XZ pan, twist, contact transitions, mouse recovery and optional HUD" },
  AdvancedToolsTest: { file: "Script_AdvancedToolsTest.mjs", timeoutMs: 180000, desc: "高级工具拆分（纯 Node）：目录表与 TOOL_INFO 对账、搬走的页面、四个入口类的窗口地址、控制中心卡片、启动器 dry-run / .lnk / 真起预览服" },
  AdvancedToolsBrowserTest: { file: "Script_AdvancedToolsBrowserTest.mjs", timeoutMs: 20 * 60 * 1000, desc: "高级工具拆分（真浏览器）：控制中心 23 张卡片与链接、摄影棚工具与独立工具页面（含音效音乐与 Windows 打包工具）打开与交互正常" },
  PropLibraryBrowserTest: { file: "Script_PropLibraryBrowserTest.mjs", timeoutMs: 10 * 60 * 1000, desc: "构件库预览（控制中心独立只读页面）：卡片与旧地址、目录收录与品类、筛选 / 搜索 / 键盘换项、程序化构件与院落专属 PBR、外部 GLB 来源、八九式可动件演示" },
  ToolStudioParityBrowserTest: { file: "Script_ToolStudioParityBrowserTest.mjs", timeoutMs: 60 * 60 * 1000, desc: "独立工具宿主与游戏宿主画面对照：九个摄影棚工具各取确定状态，整页截图平均绝对差 ≤ 2/255（每个工具要开两次整套游戏，约 20+ 分钟）" },  HairReferenceBrowserTest: {file:"Script_HairReferenceBrowserTest.mjs",timeoutMs:600000,desc:"Personal-reference comparison, shared tool theme, compact panel, Unity Scene mouse/keyboard navigation and focus guards"},
  HairReferenceBrowserTest: {file:"Script_HairReferenceBrowserTest.mjs",timeoutMs:600000,desc:"Personal-reference comparison, shared tool theme, compact panel, Unity Scene mouse/keyboard navigation and focus guards"},
  HairGroomTest: { file: "Script_HairGroomTest.mjs", desc: "Hair binary sections, measured-ear root clearance, braid, LOD and character head bindings" },
  HairRangeBrowserTest: { file: "Script_HairRangeBrowserTest.mjs", timeoutMs: 900000, desc: "Hair lab, three LODs, TAA/velocity, game head attachment, cost and disposal" },
  HairCapBrowserTest: { file: "Script_HairCapBrowserTest.mjs", timeoutMs: 180000, desc: "Luo idle: cap seams keep short hair while the ear remains skin-visible" },
  NierBraidBrowserTest: { file: "Script_NierBraidBrowserTest.mjs", timeoutMs: 180000, desc: "妮儿长辫：八组动作的 24 个姿势核对离背间隙" },
  MixamoGroomBrowserTest: { file: "Script_MixamoGroomBrowserTest.mjs", timeoutMs: 360000, desc: "Mixamo preview: fifteen configured characters move baked hair and optional beard with animated head bones" },
  BeardSkinBrowserTest: { file: "Script_BeardSkinBrowserTest.mjs", timeoutMs: 180000, desc: "Luo idle and head turns: beard vertices preserve clearance from the skinned facial surface" },
  HanYang173RAssetTest: {file:'Script_HanYang173RAssetTest.mjs',desc:'HanYang 60k actual GLB, all 44 parts, source PBR payload identity, tangent frames and packed material decoding'},
  Type38_511AssetTest: {file:'Script_Type38_511AssetTest.mjs',desc:'Type38 511 actual geometry, source image identity, playable notch and independent moving parts'},
  Type38_511BrowserTest: {file:'Script_Type38_511BrowserTest.mjs',timeoutMs:600000,desc:'Actual Type38 511 FPS/NPC/world, PBR identity, ADS, independent cover and held-open reload'},
  HanYang173RBrowserTest: {file:'Script_HanYang173RBrowserTest.mjs',timeoutMs:600000,desc:'Actual HanYang 173R FPS/world identity and high wood/metal lighting'},
  HanYang173RDefaultTest: {file:'Script_HanYang173RDefaultTest.mjs',timeoutMs:720000,desc:'Default blockout rifle, both arm paths, retired model absence and explicit GLB failure'},
  Type89MediumTankTest: {file:"Script_Type89MediumTankTest.mjs",timeoutMs:120000,desc:"Type89 actual GLB: declared400k target/420k ceiling, wheel profiles, cast openings, texel density, rigid hinges and finite tangent bases"},
  Type89MediumTankBrowserTest: {file:"Script_Type89MediumTankBrowserTest.mjs",timeoutMs:180000,desc:"Type89 real renderer: independent treads/all wheels, turret/recoil/hatches, physical PBR colour spaces and reloaded model views"},
  HistoryCodexBrowserTest: {file:"Script_HistoryCodexBrowserTest.mjs",timeoutMs:300000,desc:"Archive: sourced records, soft book folds/cancel/back, 17 pages, zoom, disposal and mobile"},
  TracerLifetimeTest: {file:"Script_TracerLifetimeTest.mjs",desc:"Production tracer short-hit boundary, lifetime, endpoint and strict particle validation"},
  AircraftGeometryTest: { file: "Script_AircraftGeometryTest.mjs", desc: "Reviewed Ki21/Ki30 geometry: triangle reduction, source bounds, protected parts and byte-identical images" },
  NakajimaKi4AssetTest: { file: "Script_NakajimaKi4AssetTest.mjs", desc: "Ki4 actual GLB: primary dimensions, live hinge hierarchy, UV/PBR, finite normals and noncollapsed triangles" },
  NakajimaKi4ReleaseAssetTest: {file:"Script_NakajimaKi4ReleaseAssetTest.mjs",timeoutMs:120000,desc:"Ki4 release: actual game bytes, retained service apertures, pivots and mapped PBR"},
  NakajimaKi4AoFieldTest: {file:"Script_NakajimaKi4AoFieldTest.mjs",timeoutMs:300000,desc:"Manual Ki4 AO comparison against the retained local high GLB"},
  NakajimaKi4ReleaseBrowserTest: {file:"Script_NakajimaKi4ReleaseBrowserTest.mjs",timeoutMs:300000,desc:"Manual Ki4 release/library viewer; requires a local preview server"},
  PublishAssetsTest: {file:"Script_PublishAssetsTest.mjs",timeoutMs:120000,desc:"GPU publish pipeline: source/dimension/color contracts, cache validation and overrides"},
  PublishAssetPathsTest: {file:"Script_PublishAssetPathsTest.mjs",timeoutMs:120000,desc:"PC path publication: recursive new GLB/glTF and external images, path overrides, complete inventory and source preservation"},
  StrictTexturesTest: {file:"Script_StrictTexturesTest.mjs",timeoutMs:120000,desc:"All published images: exact path formats and caps, embedded/shared/Hair coverage, no original copies or silent skips"},
  PublishCacheSnapshotTest: {file:"Script_PublishCacheSnapshotTest.mjs",desc:"Completed cache snapshots: valid entries only, immutable archive input and interrupted encoder safety"},
  PublishMobileAssetsTest: {file:"Script_PublishMobileAssetsTest.mjs",timeoutMs:600000,desc:"手机版贴图（2026-10-26）：1024 + ASTC 6×6 / 法线 4×4 的尺寸、格式、mip、解回像素与原图一致（抓逐通道缩放错）、翻转、模型只换图，SwiftShader 里 ?mobileAssets=1/0 加载器拿到 ASTC / 电脑版"},
  PublishAssetsBrowserTest: {file:"Script_PublishAssetsBrowserTest.mjs",timeoutMs:600000,desc:"Published GPU loaders: BC7/DXT formats, RGBA fallback, both UV directions and model pixel comparisons"},
  MenuStartupTest: {file:"Script_MenuStartupTest.mjs",timeoutMs:180000,desc:"Standalone source/bundle menu: no gameplay payload, resource budget, settings and navigation"},
  AboutBrowserTest: {file:"Script_AboutBrowserTest.mjs",timeoutMs:180000,desc:"Dossier navigation, verified authors, lazy assets, license details, history return and responsive reading"},
  EmbeddedTextureTest: {file:"Script_EmbeddedTextureTest.mjs",desc:"Lossless GLB WebP: exact decoded RGBA, resolution and geometry buffers"},
  CommandRoomBrowserTest: {file:"Script_CommandRoomBrowserTest.mjs",timeoutMs:120000,desc:"Command-room mesh parallax, depth-occluded window beam, particles and renderer isolation"},
  CommandRoomPublicationTest: {file:"Script_CommandRoomPublicationTest.mjs",timeoutMs:600000,desc:"Real published room colors and byte-exact HDR irradiance preservation"},
  CommandRoomPreviewTest: {file:"Script_MenuTest.mjs",args:["--papers-only"],timeoutMs:300000,desc:"Real menu saved-progress, seven artwork previews, clean UI, agent API and direct links"},
  MenuPresentationTest: {file:"Script_MenuPresentationTest.mjs",timeoutMs:600000,desc:"Real menu depth of field, subpage focus transitions and persistent player audio settings"},
  TextureImportTest: {file:"Script_TextureImportTest.mjs",desc:"Texture importer: codecs, alpha data, mipmaps and publish staging"},
  TextureManagerBrowserTest: {file:"Script_TextureManagerBrowserTest.mjs",timeoutMs:180000,desc:"Texture manager: actual previews, save/reload, procedural worker and GPU decoding"},
  AllyGaitTest: {file:"Script_AllyGaitTest.mjs",desc:"Ally gait policy, actual skin contact, stable forward lean, loop seams and bone lengths"},
  AllyGaitMissionTest: {file:"Script_AllyGaitMissionTest.mjs",timeoutMs:900000,desc:"Ordinary 06–07 escort: real cast selects carry, dialogue palm contact and fire priority"},
  AllyGaitBrowserTest: {file:"Script_AllyGaitBrowserTest.mjs",timeoutMs:300000,desc:"Real NRA rigs and weapons: crouched ready/carry, free left hand, threat transition and rendered review"},
  BreakableTreesTest: {file:"Script_BreakableTreesTest.mjs",desc:"Seeded tree clearance, blast falloff and shipped split GLB budget"},
  DestructionCoreTest: {file:"Script_DestructionCoreTest.mjs",desc:"通用可破坏村庄纯核心：数据契约、确定性编译、分级损伤、承重塌顶、剧情策略与北沙河真实场景基准"},
  DestructionRangeBrowserTest: {file:"Script_DestructionRangeBrowserTest.mjs",timeoutMs:360000,desc:"村庄破坏测试场（?destruction=1）：真实渲染、枪弹/炮火破口、碰撞体与局部导航刷新、屋顶坍塌、剧情锁、碎片休眠与秒级复原"},
  FirstLevelPropDressingTest: {file:"Script_FirstLevelPropDressingTest.mjs",desc:"第一关平色道具盒换模型：替换表块都在、外观与碰撞盒误差、资产已登记；碎砖瓦撒点禁区与确定性（纯 Node）"},
  WardPropsTest: {file:"Script_WardPropsTest.mjs",desc:"接收院 M15/M16：正式模型、PBR、开放盆腔与桌腿、药架朝向、占位隐藏及尺寸审计"},
  FirstLevelVegetationTest: {file:"Script_FirstLevelVegetationTest.mjs",desc:"第一关植被撒点：不进路线/锚点/实体/沟底/路面、高卡视线门槛、实例上限、确定性、图集卡片表与烘焙记录一致（纯 Node）"},
  BreakableTreesBrowserTest: {file:"Script_BreakableTreesBrowserTest.mjs",timeoutMs:300000,desc:"Actual first-level trees: explosion, collider removal, falling, grounding and disposal"},
  ParticleModulesTest: {file:"Script_ParticleModulesTest.mjs",desc:"Unity-style particle modules, deterministic timeline and validated agent inputs"},
  FallingSoilTest: {file:"Script_FallingSoilTest.mjs",desc:"Shared falling soil: sources, world motion, deterministic contacts, fragments, dust, full schema and budgets"},
  FallingSoilBrowserTest: {file:"Script_FallingSoilBrowserTest.mjs",timeoutMs:600000,desc:"Production falling soil in VFX editor: pixels, controls, presets, replay, collision, isolation and disposal"},
  ParticleVolumeTest: {file:"Script_ParticleVolumeTest.mjs",desc:"CC0 volume source hashes, bounded atlas dimensions, timestamps and public configuration"},
  ParticleVolumeBrowserTest: {file:"Script_ParticleVolumeBrowserTest.mjs",timeoutMs:120000,desc:"True 3D particle volumes: shared simulation, GPU animation, replay, depth, HDR alpha and disposal"},
  ParticleBrowserTest: {file:"Script_ParticleBrowserTest.mjs",timeoutMs:120000,desc:"Production fire GPU: replay, pause, motion, occlusion, alpha and batched rendering"},
  ParticleChannelsTest: {file:"Script_ParticleChannelsTest.mjs",timeoutMs:120000,desc:"All production sprite channels share module ownership, GPU curves, pause, emission and cleanup"},
  ParticleEditorControlsTest: {file:"Script_ParticleEditorControlsTest.mjs",timeoutMs:600000,desc:"Particle editor: native module controls, curves, time scrub, presets, paused lights and restored game state"},
  ToolsHomeTest: {file:"Script_ToolsHomeTest.mjs",timeoutMs:600000,desc:"Tools home: no level built, studio tools open in place, PCG tools open standalone windows, Esc returns to title"},
  ParticleEditorTest: {file:"Script_ParticleCli.mjs",args:["--quality=low","--editor-check","--label=EditorGate"],timeoutMs:600000,desc:"Actual game VFX editor: isolated playback, restore and resume"},
  FirstLevelDistantSmokeTest: {file:"Script_FirstLevelDistantSmokeTest.mjs",desc:"Reference smoke districts: clear routes, layered 04–06 views, bounded density and combat particle isolation"},
  FirstLevelSmokeOriginsTest: {file:"Script_FirstLevelSmokeOriginsTest.mjs",desc:"Burning wrecks: actual engine outlets, clear routes, terrain, fire budget and lifecycle"},
  FirstLevelDistantSmokeBrowserTest: {file:"Script_FirstLevelDistantSmokeBrowserTest.mjs",timeoutMs:120000,desc:"Smoke atlas GPU: real animation, low-quality density, occlusion, reset and one-draw budget"},
  FirstLevelSkyGradeTest: {file:"Script_FirstLevelSkyGradeTest.mjs",desc:"第一关天空/调色/室内/远景烟（纯 Node）：雾与 70 m 透过率不变、分级只挂第一关、曝光锚点、屋子找得到采光口且屋外不暗、烟柱只改形"},
  FirstLevelSkyGradeBrowserTest: {file:"Script_FirstLevelSkyGradeBrowserTest.mjs",timeoutMs:900000,desc:"第一关天空/室内明暗（真浏览器）：云层有团块、灶屋变暗而屋外不动、曝光锚点与室外机位实测相符、夜档可用"},
  BlastFeedbackTest: {file:"Script_BlastFeedbackTest.mjs",timeoutMs:300000,desc:"Shared grenade/shell camera response, bounded tinnitus, actual PCM, mute and reset"},
  FirstLevelWhiteboxVillageTest: {file:"Script_FirstLevelWhiteboxVillageTest.mjs",desc:"06–10 referenced village buildings, kitchen link, real alley entry and sheltered litter detour"},
  FirstLevelWhiteboxTerrainTest: {file:"Script_FirstLevelWhiteboxTerrainTest.mjs",desc:"05–18 regional terrain modifier hook: region boxes, zero-diff outside shapes, river untouched, 05–07 Front masses clear routes"},
  FirstLevelWhiteboxTransferTest: {file:"Script_FirstLevelWhiteboxTransferTest.mjs",desc:"11–14 loading yard, crouched cover, two fire lanes, open cart road and litter escape"},
  FirstLevelRearSpaceTest: {file:"Script_FirstLevelSpaceTest.mjs",args:["--rear-only"],desc:"06–18 geometry scope with full route, litter, cart, roof, river and bridge checks"},
  FirstLevelRearTopologyTest: {file:"Script_FirstLevelMissionTopologyTest.mjs",args:["--rear-only"],desc:"06–18 adopted topology and whitebox version, directions, distances and lifecycle"},
  FirstLevelFrontRouteBrowserTest:{file:"Script_FirstLevelFrontRouteBrowserTest.mjs",timeoutMs:1200000,desc:"Continuous 03–06 capture, optional gun, shared breach, supply sortie and collection return"},
  FirstLevelLeaderGuideTest: {file:"Script_FirstLevelLeaderGuideTest.mjs",desc:"Leader rendezvous, route progress, stage cues and story-first reminder scheduling"},
  FirstLevelLeaderGuideBrowserTest: {file:"Script_FirstLevelLeaderGuideBrowserTest.mjs",timeoutMs:600000,desc:"Real leader waiting/resuming, reachable stops, physical gesture and single COD-style marker"},
  FirstLevelMissionTopologyTest: {file:"Script_FirstLevelMissionTopologyTest.mjs",desc:"Notion September 19 four zones: southward progression, metric adjacency and sight rules"},
  FirstLevelMissionTopologyBrowserTest: {file:"Script_FirstLevelMissionTopologyBrowserTest.mjs",timeoutMs:300000,desc:"Real Rapier walks of every contract route, four bridge states, night slice and 720p views"},
  FirstLevelSpaceTest: {file:"Script_FirstLevelSpaceTest.mjs",desc:"September 19 whitebox space: anchors, capsule routes, bunker sightline, street gap, lane width, river and bridges"},
  FirstLevelFrontTopologyTest:{file:"Script_FirstLevelFrontTopologyTest.mjs",desc:"01–06 space: K1–K11 sightlines, tank lane, route clearance, exposure rhythm, covered enemy starts, hidden entries and withdrawal gates"},
  FirstLevelFrontTest: {file:"Script_FirstLevelFrontTest.mjs",desc:"第一关阶段 1–7：分镜契约、集结处、借火、南行与演出接线（纯 Node）"},
  FirstLevelCollectionCareTest: {file:"Script_FirstLevelCollectionCareTest.mjs",desc:"06 集结处救护动作：动作库清单/循环、医护配对与老周靠墙距离对烘焙、运行时接线（纯 Node）"},
  // 2026-10-12 0311 重构 B 包（docs/Data_FirstLevel0311Refactor20261012Contract.md §3.4–3.5 / §5.6）。
  FirstLevelGengFamilyTest: {file:"Script_FirstLevelGengFamilyTest.mjs",desc:"06–11 耿家四个角色：§5.6 接口与签名、占位分身、沟沿捡弹壳与看枪、07 走沟沿跟队与撒腿进村、老耿 / 驴车动作、薄钩子（纯 Node）"},
  FirstLevelSouthMouthTest: {file:"Script_FirstLevelSouthMouthTest.mjs",desc:"07 沟口遭遇：锚点 / 田埂坟包 / southMouth 组与折线、编排表、压住-抬头-冲过的纯规则、运行时薄适配与钩子（纯 Node）"},
  FirstLevelStreetFightTest: {file:"Script_FirstLevelStreetFightTest.mjs",desc:"08–11 耿家庄巷战：四个新遭遇组 / 折线 / 事实门 / 台词、夹道与屋顶与草垛的空间、投弹力道、推进点-侧路-后院-巷口-推车的纯规则、薄钩子（纯 Node）"},
  OpeningStoryboardsTest: {file:"Script_OpeningStoryboardsTest.mjs",desc:"01–03 source rigs, baked animation hashes, normalized poses and V3 placement"},
  OpeningActorPerformanceBrowserTest: {file:"Script_OpeningActorPerformanceBrowserTest.mjs",timeoutMs:300000,desc:"Production-rig dialogue, idle, guard movement, planted feet and high-quality acting views"},
  OpeningClipsBrowserTest: {file:"Script_OpeningClipsBrowserTest.mjs",timeoutMs:600000,desc:"2026-09-23 opening clips on production rigs: plant slide, paired contacts, body overlap, bone length, NaN"},
  OpeningHandbackBrowserTest: {file:"Script_OpeningHandbackBrowserTest.mjs",timeoutMs:900000,desc:"02 hand-back in non-ideal orders (Liu misses / the junction man hides / he is already dead): never stalls, real pickup still starts the withdrawal"},
  OpeningStoryboardShotsTest: {file:"Script_OpeningStoryboardShots.mjs",timeoutMs:1200000,desc:"01–02 storyboard shots in the real flow: director camera and staging judged against the contract §5 picture criteria (screen x, distance, pitch/roll, eye height, landmarks); --side-by-side=<storyboard dir> for the paired pictures"},
  // Runs on into 03 (to MachineGun) since the Front merge: Luo's front commands are checked with the 02 speakers.
  FirstLevelOpeningCampaignTest: {file:"Script_FirstLevelMissionBrowserTest.mjs",args:["--campaign","--stage-to=3"],timeoutMs:1800000,desc:"01–03 normal input: every 09.23 director phase in order, real kills, continuity, mouths and acting, withdrawal, the collection hand-over and Luo's acted front commands up to MachineGun"},
  OpeningFirstPersonTest: {file:"Script_OpeningFirstPersonTest.mjs",desc:"Production-arm anatomy, wrist twist and fixed bone lengths across 2000 poses"},
  OpeningSetTest: {file:"Script_OpeningSetTest.mjs",desc:"01–03 storyboard set dressing: data, clear of director marks, mouth rubble sightlines, zero residue after 03"},
  OpeningLensTest: {file:"Script_OpeningLensTest.mjs",desc:"01–02 storyboard lens looks: curves, crossfade, null outside 01–02, post/HUD wiring"},
  OpeningLensBrowserTest: {file:"Script_OpeningLensBrowserTest.mjs",timeoutMs:600000,desc:"01–02 lens in the page from the director's own events (butt flash, mud, radial blur, red corners), one loading rifle on screen, nothing left at Released and in RearTrench"},
  FirstLevelVoicePerspectiveTest: {file:"Script_FirstLevelVoicePerspectiveTest.mjs",timeoutMs:120000,desc:"Actual WebAudio per-line dialogue: centred self line, spatial NPC lines, overlapping sources, dialogue sidechain, bark yield, concussion speech floor"},
  CarriagePropVelocityTest: {file:'Script_CarriagePropVelocityTest.mjs',timeoutMs:900000,desc:'Real cart/stretcher GPU velocities with moving camera, stop and reappearance; high-quality transfer scene'},
  DraftCartEditorTest: {file:'Script_DraftCartEditorTest.mjs',timeoutMs:300000,desc:'Blender ox/horse cart action editor, walking legs, rolling wheels and camera restoration'},
  MotionVectorContractTest: {file:'Script_MotionVectorContractTest.mjs',timeoutMs:120000,desc:'GPU admission contract for new rigid/skinned renderers, bone attachments, foreground inheritance and history lifecycle'},
  HitDisorientationTest: {file:"Script_HitDisorientationTest.mjs",timeoutMs:420000,desc:"Shared bullet disorientation: real GPU/audio, decay and lifecycle"},
  IncomingFireBrowserTest: {file:"Script_IncomingFireBrowserTest.mjs",timeoutMs:300000,desc:"Real near-fire/hit HUD, camera bearings, sector merging, expiry and compact screenshots"},
  CharacterWoundsTest: {file:"Script_CharacterWoundsTest.mjs",timeoutMs:240000,desc:"Real NPC/player cloth wounds: binding, aging, isolation and respawn"},
  BloodEffectsTest: {file:"Script_BloodEffectsTest.mjs",timeoutMs:180000,desc:"Shared blood GPU projection, ballistic collision, platform and source lifecycle"},
  SquadMarchCoverTest: {file:"Script_SquadMarchCoverTest.mjs",desc:"Trench shelter routes and physical two-team player gates"},
  SquadMarchCoverBrowserTest: {file:"Script_SquadMarchCoverBrowserTest.mjs",timeoutMs:300000,desc:"Real trench collision, staggered cover waits and resumed bounds"},
  BulletDecalPbrTest: {file:"Script_BulletDecalPbrTest.mjs",timeoutMs:180000,desc:"Three imagegen PBR bullet decals, rifle randomization, machine-gun routing and GPU samplers"},
  VehicleTracerTest: {file:"Script_VehicleTracerTest.mjs",timeoutMs:180000,desc:"Tank MG beam pixel floor/cap vs old tracer, hard-surface sparks and whitebox impact surfaces"},
  LitterGaitTest: {file:"Script_LitterGaitTest.mjs",desc:"Stretcher column walking character: per-team pace, density-limited stops, loose lanes, replay and untouched later stages"},
  SquadMarchTest: {file:"Script_SquadMarchTest.mjs",desc:"Shared squad cadence, roles, safe interruption, replay and population variants"},
  SquadSplinePcgTest: {file:"Script_SquadSplinePcgTest.mjs",desc:"PCG squad spline corridor, 8 profiles, open-field formation morphing, cross-squad avoidance and procedural gaze"},
  SquadMarchAiTest: {file:"Script_SquadMarchAiTest.mjs",desc:"Real adapter memory/contact distinction, movement ownership and mission pose handoff"},
  SquadMarchNavigationTest: {file:"Script_SquadMarchNavigationTest.mjs",timeoutMs:300000,desc:"Displaced squad member rejoins through real navigation and terrain"},
  // 旧的 --march-only 只跑到军列开场结束就 break，那段已经下线。现在跑 Front 那一段
  // （`--stage-to=7`）：共用行进层真正被消费的地方是后交通壕上前沿与 07 南行那两趟。
  FirstLevelSquadMarchTest: {file:"Script_FirstLevelMissionBrowserTest.mjs",args:["--campaign","--stage-to=7"],timeoutMs:900000,desc:"Shared march consumed by real first-level AI on the rear trench approach and the south walk"},
  EditorLauncherTest: {file:"Script_EditorTest.mjs",args:["--launcher-only"],timeoutMs:240000,desc:"Advanced-tools menubar inventory, FPS debug toggle and texture window"},
  DevToolsIsolationTest: {file:"Script_DevToolsIsolationTest.mjs",args:["--browser"],timeoutMs:600000,desc:"Developer tools strip down to two boundary modules; the stripped bundle boots with player settings intact"},
  FirstLevelMissionAftermathTest: {file:"Script_FirstLevelMissionAftermathTest.mjs",timeoutMs:600000,desc:"Civilian body placement, actual model clearance, grounding, LOD and screenshots"},
  FirstLevelMissionPeopleCadenceTest: {file:"Script_FirstLevelMissionPeopleCadenceTest.mjs",timeoutMs:600000,desc:"MissionPeople pose cadence: far off-screen 1 Hz, same-frame catch-up on return, near off-screen 8 Hz"},
  FirstLevelMissionStageJumpTest: {file:"Script_FirstLevelMissionStageJumpTest.mjs",timeoutMs:900000,desc:"18 stage starts, backward jumps and resumed mission gates"},
  // The 150-actor mission rebuilds 18 starts; a measured full continuation reached Complete
  // at the old 1200 s limit. Match the full campaign allowance without changing any assertions.
  FirstLevelMissionStageContinueTest: {file:"Script_FirstLevelMissionBrowserTest.mjs",args:["--campaign","--stage-jumps"],timeoutMs:1800000,desc:"Play forward from each of the 18 debug starts through the next stage"},
  // End 包（阶段 15–18）的两个分段起点：15 是降压三步 + 交接 + 死亡，18 是桥与夜入城。
  FirstLevelMissionStageRegroupTest: {file:"Script_FirstLevelMissionBrowserTest.mjs",args:["--campaign","--stage-jumps","--stage-from=15"],timeoutMs:900000,desc:"Targeted stage 15 continuation: regroup, carry hand-over, reception gate, handover and Zhou's death"},
  FirstLevelMissionStageTailTest: {file:"Script_FirstLevelMissionBrowserTest.mjs",args:["--campaign","--stage-jumps","--stage-from=18"],timeoutMs:600000,desc:"Targeted stage 18 continuation: pontoon bridge, demolition and the night march into Tengxian"},
  FirstLevelMissionPresentationTest: {file:"Script_FirstLevelMissionPresentationTest.mjs",timeoutMs:240000,desc:"Real stretcher grip, idle feet, ADS fire and mounted recoil"},
  FirstLevelMissionFortificationsTest: {file:"Script_FirstLevelMissionFortificationsTest.mjs",timeoutMs:600000,desc:"Loaded field defenses, route clearance and merged scene screenshots"},
  FirstLevelMachineGunTest: {file:"Script_FirstLevelMachineGunTest.mjs",timeoutMs:240000,desc:"Finite gun-stage enemies, live NPC movement/fire, casualty continuation and retry"},
  FirstLevelZhouExitBrowserTest: {file:"Script_FirstLevelZhouExitBrowserTest.mjs",timeoutMs:240000,desc:"Wounded Zhou walks around the front supply collider from west, east and north with the real Rapier capsule"},
  FirstLevelRearDoorWalkTest: {file:"Script_FirstLevelRearDoorWalkTest.mjs",timeoutMs:1200000,desc:"罗班长过阵位后门坡道（04 北上、05→06 南下，远处敌人开火、坡下有弹坑）：每趟走到、兜底跳点 0 次、原地停不到 2 s"},
  FirstLevelFrontPresenceTest: {file:"Script_FirstLevelFrontPresenceTest.mjs",timeoutMs:600000,desc:"Finite approach fire, delayed front commitment and no respawning after a slow approach"},
  FirstLevelCasualtyBrowserTest:{file:"Script_FirstLevelCasualtyBrowserTest.mjs",timeoutMs:360000,desc:"Ordinary squad death uses real damage, retains the mission and reports local casualties"},
  MissionReturnTest: {file:"Script_MissionReturnTest.mjs",desc:"Soft return boundaries, escort separation, hysteresis and stage corridors"},
  FirstLevelMissionReturnBrowserTest: {file:"Script_FirstLevelMissionReturnBrowserTest.mjs",timeoutMs:300000,desc:"Real first-level return overlay, input, recovery and stage lifecycle"},
  // 任务走廊与「离开战场区域 · 返回 · N 秒」（docs/Data_FirstLevelGuidance20260928.md §3.3）。
  MissionAreaGuardTest: {file:"Script_MissionAreaGuardTest.mjs",desc:"Mission corridors cover every step's routes, anchors, placements and campaign waypoints; out-of-area countdown; air-wall debug plates"},
  MissionAreaGuardBrowserTest: {file:"Script_MissionAreaGuardBrowserTest.mjs",timeoutMs:300000,desc:"Real 07 run west: out-of-area warning line, countdown, death and checkpoint retry back inside the corridor"},
  FirstLevelMissionTest: {file:'Script_FirstLevelMissionTest.mjs',desc:'新版第一关完整事实门、共享地形、实际担架队列和往返撤离'},
  FirstLevelFarBankTest: {file:'Script_FirstLevelFarBankTest.mjs',desc:'第一关 18 对岸日军步坦部队：名册与摆位站得住、兵力账不超 ija 池、冲桥终点在被炸孔北半、炮击落点判据与候选、撤离路线净空与土岗断视线、替身宿主跑完放兵 / 冲桥 / 起爆杀伤 / 桥断后不过河 / 补员 / 黑屏条件（纯 Node）'},
  FirstLevelEndTest: {file:'Script_FirstLevelEndTest.mjs',desc:'第一关 15–18：降压段无战斗、换手与静默行走、院门盘问与入院、门槛与最后一句、死亡段与接收处继续工作、尾队过桥与爆破清场、夜景与天空还原（纯 Node，毫秒级）'},
  MissionGatesTest: {file:'Script_MissionGatesTest.mjs',desc:'第一关编排表：事实门覆盖、按表生成与激活规则、运行时源码对账、编排模型'},
  FirstLevelEnemyIdleProbe: {file:'Script_FirstLevelEnemyIdleProbe.mjs',args:['--stage-from=3','--stage-to=6','--gate'],timeoutMs:1800000,desc:'03–06 冷启动真实驾驶：03/04/05 逐阶段与合并的 30 s 零发者 <20%、4 s 不动 ≤25%，机枪开火、放行前不打守军、跃进喊话不刷屏、成组冲锋有记录（docs/Data_EnemyAi.md §20）'},
  FirstLevelFrontBattleBrowserTest: {file:'Script_FirstLevelMissionBrowserTest.mjs',args:['--campaign','--stage-from=3','--stage-to=6','--probe-front-gun'],timeoutMs:1800000,desc:'03–06 冷启动真实输入一趟：夺点、接枪、战车露面/压阵位/封口、05 取弹投弹两段毁伤、并行撤离、安全区汇合、06 借火与起行（零页面错误、零检查点重试）'},
  FrontStoryboardShotsTest: {file:'Script_FrontStoryboardShots.mjs',timeoutMs:1500000,desc:'03 分镜 SB07/SB08 真实驾驶抓帧（missionStage=3 冷启动）：罗在右中 3.5–5.5 m 伸臂指路、背坡机枪组在左、阵位北侧同一帧看得见第一批 ≥3 人、机枪在左前景；涂色图数像素判「看得见」；布景项等 Set 出图人工看（契约 Data_FirstLevelStoryboard0103Contract §5）'},
  FirstLevelFrontBombFirstTest: {file:'Script_FirstLevelMissionBrowserTest.mjs',args:['--campaign','--stage-from=3','--stage-to=6','--bomb-first'],timeoutMs:1800000,desc:'03–06 非理想顺序：05 在攻击支路离攻击位一个弯处先炸车，attackPositionReached 记 skipped、流程照常走完 06（契约 v1.1 卡死②）'},
  // 04 / 05 检查点（阵亡重来、选章落在这里）：missionStage=4|5 冷启动，起步现场与连续打过来的同一组断言（EntryState），再真实输入推进到 06 收尾。
  FirstLevelFrontCheckpoint04Test: {file:'Script_FirstLevelMissionBrowserTest.mjs',args:['--campaign','--stage-from=4','--stage-to=6'],timeoutMs:1800000,desc:'04 检查点冷启动：何有田在枪上、老周已离枪、首批守军已回；压阵位、退到后侧岔口、05 取弹投弹、战车毁伤按序到 Disabled、并行撤离、06 起行（零页面错误、零检查点重试）'},
  FirstLevelFrontCheckpoint05Test: {file:'Script_FirstLevelMissionBrowserTest.mjs',args:['--campaign','--stage-from=5','--stage-to=6'],timeoutMs:1800000,desc:'05 检查点冷启动：玩家在后侧岔口、战车完好；取弹、到攻击位、战车毁伤按序到 Disabled、并行撤离、06 起行（零页面错误、零检查点重试）'},
  FirstLevelFrontCheckpoint05BombFirstTest: {file:'Script_FirstLevelMissionBrowserTest.mjs',args:['--campaign','--stage-from=5','--stage-to=6','--bomb-first'],timeoutMs:1800000,desc:'05 检查点冷启动 + 先炸车再到攻击位：Intact→MobilityKill→Disabled 都记上、attackPositionReached 记 skipped、流程走到 06（验收指引 §3「05 取弹炸车」）'},
  FirstLevelFrontPacingTest: {file:"Script_FirstLevelFrontPacingTest.mjs",desc:"03–06 节奏：何有田接枪/老周离枪 10 m、05 先炸车与并行撤离、安全区汇合、06 起行判据、PlayScene 说话人、指引指向战车、落弹区（纯 Node）"},
  FirstLevelFrontCounterattackTest: {file:'Script_FirstLevelFrontCounterattackTest.mjs',desc:'第一关 03–05 反击模块纯规则：撤退窗口双条件会关会开、落弹选点安全距、跟车解封、阵位前半边人选、攻击支路进度、车组/事实表合约、运行时三行钩子（纯 Node）'},
  FirstLevelFrontPressureTest: {file:'Script_FirstLevelFrontPressureTest.mjs',desc:'第一关敌军不当木桩：压力表数据与运行时、环境射击的账、迟疑/成组冲锋/军官、01 背景兵（纯 Node）'},
  SoldierComponentsTest: {file:'Script_SoldierComponentsTest.mjs',desc:'士兵组件表：Soldier 身上只有自有字段 + 十个组件、旧字段名读写同一值、生成的存取器与表同步（纯 Node，秒级）'},
  SandboxRangesTest: {file:'Script_SandboxRangesTest.mjs',desc:'测试场登记表与插件一一对应、玩法时钟叠加/暂停/单步、Script_Main 不再认识插件化的六个测试场（纯 Node，秒级）'},
  RepoSizeGateTest: {file:'Script_RepoSizeGateTest.mjs',desc:'仓库体积闸门：跟踪文件 ≥95 MiB 红（GitHub 单文件上限 100 MiB），≥50 MiB 列出并打印滕县总量（纯 Node，秒级）'},
  FrameScheduleTest: {file:'Script_FrameScheduleTest.mjs',desc:'每帧调度表：步骤不重、18 条先后规则成立、每步每模式都有函数、Frame 只剩分派、步骤里没有裸 return（纯 Node，秒级）'},
  DebugApiTest: {file:'Script_DebugApiTest.mjs',desc:'调试口 window.Tengxian：名字与登记表一致、三组系统声明不重名、只从工具箱取主文件的东西（纯 Node，秒级）'},
  DataSourcesTest: {file:'Script_DataSourcesTest.mjs',desc:'数据来源表：每份数据文件登记了源头 / 生成的 / 退役，生成器在、退役的不在（纯 Node，秒级）'},
  DataJsonTest: {file:'Script_DataJsonTest.mjs',desc:'数据模块只放数据：导出值都能原样写成 JSON，旧账只减不增，新 JSON 带版本号（纯 Node，秒级）'},
  EncounterArchitectureTest: {file:'Script_EncounterArchitectureTest.mjs',desc:'遭遇架构防回退门禁：遭遇/场景数据 100% 纯 JSON（零旧账）、Timeline v2 校验、运行时零节拍硬编码棘轮与场景脚本零引擎耦合（纯 Node，毫秒级）'},
  DataRefsTest: {file:'Script_DataRefsTest.mjs',desc:'数据引用：手势 / 时间轴 / 口型挂的台词编号都在且说话人对得上，说话人在选角表，文本键都在（纯 Node，秒级）'},
  FirstLevelMidTest: {file:'Script_FirstLevelMidTest.mjs',desc:'第一关 08–14（Mid 包）：担架停进遮挡、连屋近战先手、内院放行计数、两处威胁与装载联动、上车/停车/卸人时序、空袭目标与扑沟'},
  FirstLevelVoiceTest: {file:'Script_FirstLevelVoiceTest.mjs',desc:'第一关台词表：01–02 对 09.23 新稿逐字、契约 cue/句数、日语假名与中文字幕、对白导演表、多声部播放器（重叠/截断/等事件/侧链）、缺录音兜底（纯 Node）'},
  FirstLevelVoiceAudioTest: {file:'Script_FirstLevelVoiceTest.mjs',args:['--audio'],desc:'第一关配音资产严格门：01–06 逐句干声（定妆音/提示词哈希、真峰值、档位电平、信噪比、字错率、音色余弦、逐字时间）+ 07–18 整段录音哈希与对齐'},
  FirstLevelMissionBrowserTest: {file:'Script_FirstLevelMissionBrowserTest.mjs',args:['--campaign','--audio'],timeoutMs:1800000,desc:'新版第一关真实输入、掩蔽部、壕沟路线、作战与通关'},
  TextGatherCheck: { file: "Script_TextGather.mjs", args: ["--check"], desc: "内容文本清单：id 全局唯一、无空文本、与运行时 Localize 同一口径（纯 Node，毫秒级）" },
  HistoryLedgerCheck: { file: "Script_HistoryLedgerAudit.mjs", args: ["--check"], desc: "资料馆史实与创作对照：四种标注齐全、出处全被引用、没挂核对时否决的链接、小说只挂在创作下（纯 Node）" },
  TextTest: { file: "Script_TextTest.mjs", desc: "文本数据驱动闸门：语言表键/占位符、T() 静态引用、闸门模块零中文字面量（纯 Node，毫秒级）" },
  MovementRangeTest: { file: "Script_MovementRangeTest.mjs", timeoutMs: 240000, desc: "操作白盒：实体标尺、真实跳跃跑跳、翻越边界、姿态通行与复位" },
  PontoonBridgeTest: {file:"Script_PontoonBridgeTest.mjs",desc:"18 pontoon bridge (replaced the rail bridge 2026-09-30): baked GLB/sidecar/terrain agreement, boats/sinking/north-swing/debris at rest, real GLB detonation timeline (boats fly, neighbours sink, north section swings, cues, wreck merge, reset/restore), particle budget"},
  // Retired from 18 on 2026-09-30 (the steel truss bridge is not in the level any more); kept only as a self-check of the standalone Model_RailBridge.glb and its sidecar
  // (no game layout / terrain binding), so it is not in the firstLevel / firstLevelTail domains any more.
  RailBridgeTest: {file:"Script_RailBridgeTest.mjs",desc:"(retired from 18) standalone Model_RailBridge.glb self-check: baked GLB/sidecar/snapshot agreement, debris at rest, real GLB detonation timeline, particle budget"},
  BeishaheBridgeTest: {file:"Script_BeishaheBridgeTest.mjs",desc:"Standalone Beishahe 280 m bridge: actual GLB metric bounds, complete PBR, per-span bearing geometry, inner rail gauge and open low half-through trusses"},
  Type89DamageTest: {file:"Script_Type89DamageTest.mjs",desc:"Blender tank fracture geometry, both struck sides, terrain contact and smoke lifecycle"},
  FirstLevelTankProbeTest: {file:"Script_FirstLevelTankProbe.mjs",timeoutMs:1800000,desc:"第一关战车专项探针：03→06 真实输入开声音跑一趟，记露面/每发主炮预兆与落点/机枪点射/05 攻击路线威胁窗口/反应/毁伤序列/常驻循环数与电平，并摆位拍五张关键画面（人工审）"},
  FirstLevelTankBrainTest: {file:"Script_FirstLevelTankBrainTest.mjs",desc:"第一关战车纯规则大脑：驾驶加减速/原地转、预兆链、目标过滤、散布收敛、机枪走进来、死角、反应、护兵槽、两段毁伤（纯 Node，秒级）"},
  FirstLevelP012ShellShotTest: {file:"Script_FirstLevelP012ShellShotTest.mjs",desc:"P012玩家眼位、持续炮击和烟柱资源生命周期"},
  FirstLevelP012AnimationTest: {file:'Script_FirstLevelP012AnimationTest.mjs',desc:'P012实际GLB车厢待机、位移步频、担架停走与路边动作出图'},
  TrainLibraryTest: { file: "Script_TrainLibraryTest.mjs", desc: "火车构件库：点击懒载、原 PBR、完整轮组绑定、缓存隔离与实际显示" },
  BackRifleRunTest: { file: 'Script_BackRifleRunTest.mjs', desc: '独立背枪跑步 GLB：原骨架、循环接缝、真实蒙皮接地、速度与挂点浏览器验收' },
  ExplosionRulesTest: { file: "Script_ExplosionRulesTest.mjs", desc: "爆炸配置、稀疏地形叠加/坡度/上限、返掷窗口与完整资产目录（纯 Node）" },
  Type89MortarRangeTest: { file: "Script_Type89MortarRangeTest.mjs", desc: "八九式掷弹筒攻防测试场与 Step 1 共用曲射规则：三发校射、换坑重置、失明衰减、护卫接手、45° 抛物线与观察手校射（纯 Node，毫秒级）" },
  SceneCratersTest: { file: "Script_SceneCratersTest.mjs", desc: "场景声明式弹坑与升级形态：漏斗平底剖面、斜射偏置、静态挖坑坡度与继承接缝零台阶（纯 Node）" },
  DismembermentTest: { file: "Script_DismembermentTest.mjs", desc: "断肢规则层：肢体表与命中体互核、顶点分类、index 三角守恒、六类来源判定与预算 FIFO（纯 Node，毫秒级）" },
  ModelFacingTest: { file: "Script_ModelFacingTest.mjs", desc: "外部模型朝向闸：飞机 GLB 机首按 noseDir 落到 -Z、战车 tzm 炮口/车头在 -Z，全部用顶点云复量（纯 Node，秒级）" },
  KawasakiType88AssetTest: { file: "Script_KawasakiType88AssetTest.mjs", desc: "八八式二型实际 GLB：米制、预算、完整 PBR、十个轴心、推杆端点与轮动" },
  KawasakiType88BrowserTest: { file: "Script_KawasakiType88AssetTest.mjs", args: ["--browser"], timeoutMs: 120000, desc: "八八式二型真实 GLTFLoader、PBR UV/色彩空间与 GPU 渲染" },
  CraterSurfaceTest: { file: "Script_CraterSurfaceTest.mjs", desc: "真实连续爆炸后无水平焦痕环带，HDR 像素对照及普通弹孔保留" },
  ExplosionRangeTest: { file: "Script_ExplosionRangeTest.mjs", timeoutMs: 8 * 60 * 1000, desc: "爆炸白盒：真实F拾取/返掷/战车/炮击、地形网格/Rapier/人物穿坑与复位" },
  DustFlowTest: { file: "Script_DustFlowTest.mjs", desc: "落地扬尘规则层：合成锯齿壕沟上沟里炸被夹住、尘顺沟成带；平地圆、斜砸下游多、守恒、逐位可复现、随风漂、自己收工（纯 Node）" },
  ShellImpactRangeTest: { file: "Script_ShellImpactRangeTest.mjs", desc: "炮击扬尘测试场（?impacts=1）数据层：11 个弹种的装药 / 落角、壕沟网络与三岔口、落点、布景净空、第一关地形不变（纯 Node）" },
  BlastStunTest: { file: "Script_BlastStunTest.mjs", desc: "近爆眩晕的规则层：stun 窗按装药 / 距离 / 遮挡分级、到达前为零、attack 后达峰、强的持续更久、连发叠加有上限、calm 时相机三轴为零、各通道随强度单调、Reset（纯 Node）" },
  BlastReactionTest: { file: "Script_BlastReactionTest.mjs", desc: "近爆的人物反应规则层：Kinney–Graham 峰值超压 / dB、遮挡与头影、各反应出闸距离、背离爆点扭头 / 低头 / 歪头 / 缩身 / 收枪、眨眼先于转头、距离决定程度、回零、软限幅、确定性（纯 Node）" },
  BlastKnockbackTest: { file: "Script_BlastKnockbackTest.mjs", desc: "冲击波推人：Kinney–Graham 超压 / 正压持续、Rankine–Hugoniot、人身上的 Δv 参考表、外推质心站得住的上限、L·ω² > g 脚离地、分档（手榴弹只晃 / 大炸弹推倒或掀飞 / 趴着只滑）、Glasstone 撞击钝伤、倒地状态机（翻倒 / 飞 / 砸地 / 撞墙 / 滑 / 躺 / 爬起来）、叠加与闸、确定性（纯 Node）" },
  BattleReactionRangeBrowserTest: { file: "Script_BattleReactionRangeBrowserTest.mjs", timeoutMs: 15 * 60 * 1000, desc: "人物战场反应测试场（?reactions=1）：壕沟 + 扬尘场地与面板、真炸后相机背离爆点扭头低头歪头缩身、眼皮进后期合成、手臂收枪、两耳分开变闷、距离决定程度、反应 / 耳朵 A/B、清空、沟里遮挡；OfflineAudioContext 渲染正式 EarTrauma：起音放过、朝爆点那只耳朵更闷更鸣、音高稳定、低频先回、静音不鸣" },
  ShellImpactRangeBrowserTest: { file: "Script_ShellImpactRangeBrowserTest.mjs", timeoutMs: 15 * 60 * 1000, desc: "炮击扬尘测试场（?impacts=1）：土色 PBR 地形 + 壕沟 + 布景、面板、11 个弹种真实 FireShell / Blast 与挖坑、落角、齐射、暂停 / 单步 / 慢放、自由相机、鼠标选点、清空与 A/B 开关" },
  BootTest: {
    file: "Script_BootTest.mjs",
    timeoutMs: 4 * 60 * 1000,
    desc: "七片切片开机冒烟（序章 + 六片暂时废弃场景）+ draw call/triangles 红线",
  },
  BootStallTest: {
    file: "Script_BootStallTest.mjs",
    timeoutMs: 5 * 60 * 1000,
    desc: "一张贴图挂死不许把开机吊在「加载 PBR 材质」上",
  },
  BootPayloadTest: { file: "Script_BootPayloadTest.mjs", desc: "开机贴图字节红线：PBR_SETS 的总量/单张上限与 URL 存在性（纯 Node，毫秒级）" },
  SingleBlanketAssetTest: { file: "_blender/Script_SingleBlanketVerify.mjs", desc: "单被217骨、6000三角、精确蒙皮、五动作、形态键、挂点与独立CPU绑定核验" },
  RifleSlingClothTest: { file: "Script_RifleSlingClothTest.mjs", desc: "背枪枪带布料模拟（2026-11-04，纯 Node）：真 BackRifleRun GLB 的扁带认出中线、两头 = 背带环；模拟的带子挂场景根不挂人物、原带子不画、蒙皮环 = 质点；跑 4 s 两头钉住、过肩胸前那段按真三角面不穿身体、贴身、拉长有上限、有动不炸；瞬移 / 暂停 / 藏起来 / 关掉 / 丢掉、逐位确定、每帧耗时" },
  BlanketClothTest: { file: "Script_BlanketClothTest.mjs", desc: "单被布料模拟（2026-10-21，纯 Node）：真 GLB 的 18×12 骨格 / 角骨 / 静止朝向、挪转后重铺写回骨头蒙皮不变形、卷成圆筒时顶点离轴 = 半径且法线跟着转、平铺不动 / 落下落平、两角钉手拖人不对折不出 NaN、交叠不弹飞、实心块不当地面、台阶渐进抬、逐位确定、每帧耗时" },
  ClothRangeTest: { file: "Script_ClothRangeTest.mjs", desc: "独立布料测试场：旧被子字节保护、预设与参数边界、真实风压/面密度、三件GLB骨格/厚度/蒙皮/材质" },
  ClothBloodTest: { file: "Script_ClothBloodTest.mjs", desc: "Cloth absorption: conservation, two-sided transport, drying, multi-source capacity and deterministic replay" },
  ClothBloodAsyncTest: { file: "Script_ClothBloodAsyncTest.mjs", timeoutMs:180000, desc: "Runtime cloth worker: exact Float64 state, texture bytes, ordered cap, fallback and disposal in source and bundled builds" },
  ClothBloodBrowserTest: { file: "Script_ClothBloodBrowserTest.mjs", timeoutMs: 600000, desc: "Cloth blood in the real lab: normal materials, front/back, fiber attachment, controls, replay and sampler budget" },
  ClothRangeBrowserTest: { file: "Script_ClothRangeBrowserTest.mjs", timeoutMs: 600000, desc: "布料测试场实机：三样品、参数隔离、暂停/步进/动作/阵风、骨骼历史、高画质截图" },
  AssetStandardsTest: { file: "Script_AssetStandardsTest.mjs", desc: "资产导出规范 AssetPipeline/Data_AssetStandards.json：源/实际面数、枪械 30k、战车 80k、特例与 Blender 镜像对账，规范不进游戏运行时（纯 Node）" },
  AssetStandardsSaveTest: { file: "Script_AssetStandardsSaveTest.mjs", desc: "资产规范存盘口 /__assetStandards/*：真起本地预览（根目录指向临时副本），写盘 / 拒绝矩阵 / 版本号 409 / 校验 400，仓库原件逐字节不变（纯 Node）" },
  AssetStandardsBrowserTest: { file: "Script_AssetStandardsBrowserTest.mjs", timeoutMs: 5 * 60 * 1000, desc: "资产规范与限制（控制中心独立配置器）：旧地址转跳、分类导航与计数、搜索 / 状态筛选、详情编辑实时重算合规、只读服务退化为下载" },
  GeoTest: { file: "Script_GeoTest.mjs", desc: "几何快路等价性：MakeBox/PlaceGeometry 与 three 通用路逐浮点相同" },
  RoadPathTest: { file: "Script_RoadPathTest.mjs", desc: "样条道路中心线契约：过点/弧长/切向/缺口/采样（纯 Node，毫秒级）" },
  FirstLevelWhiteboxTest: { file: "Script_FirstLevelWhiteboxTest.mjs",
    desc: "首关纯白盒体、变截面路线、事实门与正式第一章内容复用（纯 Node）" },
  FirstLevelWhiteboxSurfaceTest: { file: "Script_FirstLevelWhiteboxSurfaceTest.mjs",
    desc: "白盒车厢地板与逐级台阶统一高度、屋顶排除与旧平地兼容（纯 Node）" },
  FirstLevelWhiteboxBrowserTest: { file: "Script_FirstLevelWhiteboxBrowserTest.mjs", timeoutMs: 5 * 60 * 1000,
    desc: "首关纯白受光场地、具名同伴、实体剧情门与简洁 HUD 真浏览器接线" },
  FirstLevelP012LayoutTest: { file: "Script_FirstLevelP012LayoutTest.mjs",
    desc: "P012节点、担架扫掠、三态枢纽与敌军遮挡来向（纯 Node）" },
  FirstLevelP012TerrainTest: { file: "Script_FirstLevelP012TerrainTest.mjs", desc: "P012连续地形、道路基底和渲染三角形共享高度（纯 Node）" },
  TerrainLayersTest: { file: "Script_TerrainLayersTest.mjs", desc: "分层地形材质：图层贴图存在/尺寸/体积红线、远近平铺非整数倍、烘焙脚本同步、第一关 splat 权重（纯 Node）" },
  TextureStandardsTest: { file: "Script_TextureStandardsTest.mjs", desc: "贴图资产规范：Texture/ ↔ 清单一一对应、命名/格式/2 的幂/套件完整、来源与消费方、烘焙记录、分层体积、关卡按需集、无戳 URL、legacy 只许变短（纯 Node）" },
  FirstLevelP012TerrainBrowserTest: { file: "Script_FirstLevelP012TerrainBrowserTest.mjs", timeoutMs:240000, desc: "P012实际地形渲染、人物胶囊坡地、弹坑碰撞与预算" },
  FirstLevelP012DebugTest: { file: "Script_FirstLevelP012DebugTest.mjs", timeoutMs: 300000, desc: "P012真实调试菜单逐段跳转与NPC剧情衔接" },
  FirstLevelP012FlowTest: { file: "Script_FirstLevelP012FlowTest.mjs",
    desc: "P012真实动作退出、反向护送、有限波次与检查点（纯 Node）" },
  FirstLevelP012RuntimeTest: { file: "Script_FirstLevelP012RuntimeTest.mjs",
    desc: "P012导游、有限远敌与炮击警告接线（纯 Node）" },
  FirstLevelP012OpeningTest: { file: "Script_FirstLevelP012OpeningTest.mjs", desc: "P012开场持久无限弹药隔离、真实R与检查点库存（纯 Node）" },
  FirstLevelP012ArrivalTest: { file: "Script_FirstLevelP012ArrivalTest.mjs", desc: "P012到站实际门前条件、短黑场与音频连续（纯 Node）" },
  FirstLevelP012VillageLifeTest: { file: "Script_FirstLevelP012VillageLifeTest.mjs", desc: "P012村路有限伤兵、担架作业与双向物流（纯 Node）" },
  FirstLevelP012CastTest: { file: "Script_FirstLevelP012CastTest.mjs", desc: "P012年轻同行者固定年龄与可见模型选择（纯 Node）" },
  FirstLevelP012FamilyTest: { file: "Script_FirstLevelP012FamilyTest.mjs", desc: "P012家庭与儿童的有限人流、实体路线（纯 Node）" },
  FirstLevelP012RestingTest: { file: "Script_FirstLevelP012RestingTest.mjs", desc: "P012路边有限坐姿百姓、座凳净空与真实炮后反应（纯 Node）" },
  FirstLevelP012MarchTest: { file: "Script_FirstLevelP012MarchTest.mjs", desc: "P012松散队伍、可见目标直达与家庭真实移动（纯 Node）" },
  FirstLevelP012TrainColumnTest: { file: "Script_FirstLevelP012TrainColumnTest.mjs", timeoutMs: 120000, desc: "P012三车有限40人实际下车、发枪发弹与集结（纯 Node）" },
  FirstLevelP012ActorTest: { file: "Script_FirstLevelP012ActorTest.mjs",
    desc: "P012平民身份与无枪战斗隔离（纯 Node）" },
  FirstLevelP012BinocularsTest: { file: "Script_FirstLevelP012BinocularsTest.mjs",
    desc: "P012望远镜简模、遮罩、相机不夺控与资源释放（纯 Node）" },
  FirstLevelP012VisibilityTest: { file: "Script_FirstLevelP012VisibilityTest.mjs",
    desc: "P012剧情门恢复与飞机有意入场、旧模式兼容（纯 Node）" },
  FirstLevelP012BrowserTest: { file: "Script_FirstLevelP012BrowserTest.mjs", args: ["--prelude", "--geometry", "--presentation"], timeoutMs: 8 * 60 * 1000,
    desc: "P012独立入口、真实行走交互与画面取证" },
  WallPlanTest: { file: "Script_WallPlanTest.mjs", desc: "样条围墙规划契约：贴地/缺口/闭环角搭/塌段/确定性（纯 Node，毫秒级）" },
  TerrainBlendTest: { file: "Script_TerrainBlendTest.mjs", timeoutMs: 180000, desc: "GPU terrain contact albedo/normal/roughness, depth mask and lifecycle" },
  TerrainTrailRulesTest: { file: "Script_TerrainTrailRulesTest.mjs", desc: "地面脚印与痕迹规则层：印章图集（鞋纹/履带）、环形窗口露出条带暴力核对、历史回填与减淡、落脚判定（纯 Node）" },
  TerrainTrailsTest: { file: "Script_TerrainTrailsTest.mjs", timeoutMs: 240000, desc: "脚印痕迹靶 GPU 夹具：写靶/左右镜像/减淡/滑窗回填/跨靶边/地形与壕沟着色/石材不编/履带车辆/采样器" },
  TerrainTrailsBrowserTest: { file: "Script_TerrainTrailsBrowserTest.mjs", timeoutMs: 900000, desc: "第一关实机：真按 W 落印、班组真实脚骨落脚、开关痕迹 pass 印子处像素变化、程序链接与采样器" },
  VehicleTracksTest: { file: "Script_VehicleTracksTest.mjs", desc: "通用车辆车辙规则与真几何高度场：车型表/五类截面/稀疏 3 m 瓦片/交叉泥棱不填槽/边界锁零/静态样条校验（纯 Node）" },
  VehicleTracksBrowserTest: { file: "Script_VehicleTracksBrowserTest.mjs", timeoutMs: 360000, desc: "车辆车辙测试场实机 GPU：八九式/九四式/驴车真 3D 凹陷与泥棱、擦地 A/B 像素差、静态交叉、A 通道与采样器 ≤16" },
  TrenchSurfaceTest: { file: "Script_TrenchSurfaceTest.mjs", desc: "Wet trench assets and shared terrain contact update/reset" },
  SandbagStandardTest: { file: "Script_SandbagStandardTest.mjs", desc: "唯一沙袋模型：GLB 袋底实测、贴地数学、禁用旧沙袋画法（纯 Node）" },
  TrenchPlanTest: { file: "Script_TrenchPlanTest.mjs", desc: "壕沟样条规划契约：legacy 逐点等价/热路径/三岔口/并集抛土/宽深有界/布设/圆角（纯 Node，秒级）" },
  TrenchEditorTest: { file: "Script_TrenchEditorTest.mjs", timeoutMs: 300000,
    desc: "壕沟编辑器：七条路线、编译断面预览、段/预设覆盖热改、导出导入、还原不留残渣" },
  TestRunnerTest: { file: "Script_TestRunnerTest.mjs", desc: "分级选择、基线和登记完整性（纯 Node）" },
  BrowserBundleTest: { file: "Script_BrowserBundleTest.mjs", desc: "Pages 合并产物：白盒普通入口与正式菜单真实启动、脚本请求数门禁" },
  ModuleGraphTest: { file: "Script_ModuleGraphTest.mjs", desc: "index.html import map 盖满浏览器模块图、禁源码自写 ?v=（纯 Node，秒级）" },
  HudPromptTest: { file: "Script_HudPromptTest.mjs", desc: "HUD 提示规则（纯 Node，秒级）" },
  CarryTest: { file: "Script_CarryTest.mjs", desc: "担架/搬运负重状态机 + 可注册交互框架三手势 + 八个救护预制（纯 Node，毫秒级）" },
  EmplacementTest: { file: "Script_EmplacementTest.mjs", desc: "架设机枪位：接管/离位、射界限位、过热曲线、两种卡壳、NPC 占位互斥、补弹（纯 Node，毫秒级）" },
  AircraftStrafeTest: { file: "Script_AircraftStrafeTest.mjs", desc: "日机扫射航线：相位机四拍、弹着线推进与追人群、必死/必不死白名单、玩家躲避窗口、音效降级（纯 Node，毫秒级）" },
  FlareTest: { file: "Script_FlareTest.mjs", desc: "照明弹：五相位时间线、光强包络、敌我暴露倍率与暗适应、姿态比例不变、定时序列、音效降级（纯 Node，毫秒级）" },
  FlareCameraBrowserTest: {file:"Script_FlareCameraBrowserTest.mjs",timeoutMs:600000,desc:"Flare editor default/direct cameras: visible pixels, full-flight clipping and camera restoration"},
  FlareNightBrowserTest: {file:"Script_FlareNightBrowserTest.mjs",timeoutMs:600000,desc:"Flare night/day UI, wide illumination footprint, reference shadows and smoke isolation"},
  FlarePhotometryBrowserTest: {file:"Script_FlarePhotometryBrowserTest.mjs",timeoutMs:600000,desc:"Actual signal near/apex illumination and equal-candela RGB photometry"},
  FlareTemporalResponseBrowserTest: {file:"Script_FlareTemporalResponseBrowserTest.mjs",timeoutMs:600000,desc:"Default TAA preserves fine fast combustion while keeping ordinary AA outside the footprint"},
  FlareTemporalResponse30BrowserTest: {file:"Script_FlareTemporalResponseBrowserTest.mjs",args:["--fps=30"],timeoutMs:600000,desc:"30fps exposure-integrated flare flutter and responsive TAA"},
  FlareFlickerTest: {file:"Script_FlareFlickerTest.mjs",desc:"Bounded aperiodic flare combustion and replayable suspension attitude"},
  FlareParticlesTest: {file:"Script_FlareParticlesTest.mjs",desc:"Replayable ejecta inertia, cooling and common photometric scene units"},
  FlareGlareTest: {file:"Script_FlareGlareTest.mjs",desc:"Point-source angular glare, photometry, filtering and quality policy"},
  FlareShadowBoundsTest: {file:"Script_FlareShadowBoundsTest.mjs",desc:"Conservative receiver cone fitting, interior coverage, moving origins and cube fallback"},
  StaticInstanceCullingTest: {file:"Script_StaticInstanceCullingTest.mjs",desc:"Static normal instance subsets restore complete source shadows and preserve hooks/buffers"},
  StaticInstanceCullingBrowserTest: {file:"Script_StaticInstanceCullingBrowserTest.mjs",timeoutMs:600000,desc:"Exact main HDR, prepass MRT velocity and full offscreen caster shadow equivalence"},
  ShadowInstanceCullingTest: {file:"Script_ShadowInstanceCullingTest.mjs",desc:"Exact scheduled native solar instance scopes"},
  ShadowInstanceCullingBrowserTest: {file:"Script_ShadowInstanceCullingBrowserTest.mjs",timeoutMs:600000,desc:"Native solar hardware depth equivalence for compact instance scopes"},
  FlareShadowInstancesTest: {file:"Script_FlareShadowInstancesTest.mjs",desc:"Exact shadow-only instance frustum subsets and unchanged source buffers"},
  FlareShadowInstancesBrowserTest: {file:"Script_FlareShadowInstancesBrowserTest.mjs",timeoutMs:600000,desc:"Native GPU depth and receiver equivalence for compact shadow instances"},
  FlareRenderBudgetBrowserTest: {file:"Script_FlareRenderBudgetBrowserTest.mjs",timeoutMs:1200000,desc:"Actual flare lifecycle, dual sources and full-frame hard render budgets"},
  ShadowCasterPartitionBrowserTest: {file:"Script_ShadowCasterPartitionBrowserTest.mjs",timeoutMs:600000,desc:"Exact native depth for spatially partitioned static shadow triangles"},
  ShadowBatchWarmBrowserTest: {file:"Script_ShadowBatchWarmBrowserTest.mjs",timeoutMs:900000,desc:"Normal legacy boot warms real caster depth and preserves batched shadow pixels"},
  FlareGlareBrowserTest: {file:"Script_FlareGlareBrowserTest.mjs",timeoutMs:600000,desc:"Actual HDR glare time response, occlusion and medium quality"},
  FlareLifecycleBrowserTest: {file:"Script_FlareLifecycleBrowserTest.mjs",timeoutMs:600000,desc:"Actual combustion shape, cooling residual, blocked launch and shared smoke lighting"},
  FlareBloomBrowserTest: {file:"Script_FlareBloomBrowserTest.mjs",timeoutMs:600000,desc:"Emitter-only bloom hue preservation, exact background baseline and depth validity"},
  FlareSparkBrowserTest: {file:"Script_FlareSparkBrowserTest.mjs",timeoutMs:600000,desc:"Subpixel physical sparks: filtered energy, jitter coverage and actual high Post replay"},
  FlareOpticalScaleBrowserTest: {file:"Script_FlareOpticalScaleBrowserTest.mjs",timeoutMs:600000,desc:"Actual day/night HDR receiver and emitter scale, saturation and occlusion"},
  FlareFlickerBrowserTest: {file:"Script_FlareFlickerBrowserTest.mjs",timeoutMs:600000,desc:"Actual HDR/display fluctuations and directional light redistribution"},
  FlareEffectsBrowserTest: {file:"Script_FlareEffectsBrowserTest.mjs",timeoutMs:1200000,desc:"Signal and illumination: actual rendering, deterministic seek, ground lighting, cleanup and blockout playback"},
  FlareSurfaceTest: {file:"Script_FlareSurfaceTest.mjs",desc:"Authored roof triangles, holes, visibility, transforms and real flare landing"},
  FlareShadowBrowserTest: {file:"Script_FlareShadowBrowserTest.mjs",timeoutMs:600000,desc:"Packed flare depth shadows: blocked/unblocked pixels, moving casters, two slots and sampler budget"},
  FlareShadowCoverageBrowserTest: {file:"Script_FlareShadowCoverageBrowserTest.mjs",timeoutMs:600000,desc:"Full-sphere flare shadows: simultaneous distant roof receivers, cube seams and projected-depth validity"},
  FlareWorldBrowserTest: {file:"Script_FlareWorldBrowserTest.mjs",timeoutMs:900000,desc:"Real night city roof contact and recorded spatial flare audio lifecycle"},
  TelegraphTest: { file: "Script_TelegraphTest.mjs", desc: "发报：码组推进、接头松脱与重连、报码纸勾选、走开进度保留、两个交互点预制、音效降级（纯 Node，毫秒级）" },
  RiggedModelTest: { file: "Script_RiggedModelTest.mjs", desc: "第一人称手臂 GLB 的二进制契约（纯 Node，秒级）" },
  FpsGripCorrectiveAssetTest: { file: "Script_FpsGripCorrectiveAssetTest.mjs", desc: "握持 ShapeKey：原 GLB 前缀与描述不变、默认关闭、三通道与手部权重隔离（纯 Node）" },
  FpsHandSkinWeightsTest: { file: "Script_FpsHandSkinWeightsTest.mjs", desc: "扫描手局部权重：逐字节反还原、正确手侧、归一化及仅批准顶点变化" },
  FpsForearmTaperTest: { file: "Script_FpsForearmTaperTest.mjs", desc: "前臂到手腕削薄：两份手部 GLB 逐字节反还原、只往里径向收、法线/切线独立重算、背侧轮廓无折棱（纯 Node）" },
  FpsWristNormalSeamTest: { file: "Script_FpsWristNormalSeamTest.mjs", desc: "手腕接缝圈法线贴图渐隐：两份手部 GLB 逐字节反还原、追加的无损贴图逐像素独立重算、接缝圈斜坡带消失（Node + Python/Pillow 解码）" },
  FpsNailRepairTest: { file: "Script_FpsNailRepairTest.mjs", desc: "HanYang nail-only layer: exact byte restoration and actual skin-triangle clearance (Node + Python/numpy)" },
  FpsHandSelfContactTest: { file: "Script_FpsHandSelfContactTest.mjs", desc: "汉阳造真实蒙皮：工作手型及过渡中十对纯指皮肤横穿（纯 Node）" },
  FpsHandLeftSelfContactTest: { file: "Script_FpsHandSelfContactTest.mjs", args:["--side=l"], desc: "汉阳造左手承托：十对真实纯指皮肤零横穿（纯 Node）" },
  FpsHandPoseTest: { file: "Script_FpsHandPoseTest.mjs", desc: "汉阳造真实绑定逐指关节：混合姿态屈伸及铰链外扭转（纯 Node）" },
  HanYangReloadClearanceTest: { file: "Script_HanYangReloadClearanceTest.mjs", timeoutMs: 1200000, desc: "汉阳造四种动作完整双臂逐帧净空、皮肤覆盖和腕肘可行性（默认报告）" },
  ProneCrawlTest: { file: "Script_ProneCrawlTest.mjs", timeoutMs: 300000, desc: "Shared Blender crawl: visible limbs, distance clock, terrain contact, fixed bone lengths and loop seam" },
  ActorLocomotionTest: { file: "Script_ActorLocomotionTest.mjs", timeoutMs: 240000, desc: "实测步幅、世界支撑脚、转弯与位移时钟" },
  IjaAlertGaitTest: { file: "Script_IjaAlertGaitTest.mjs", desc: "01 日军先头兵警戒持枪小跑/走/站（BlenderMCP 烘焙）：循环接缝、双手够到枪且每步不拧袖、枪口朝前下、头扫视、小跑有腾空、七套模型骨名能绑、导演入场用 alert+trot 并到位甩枪上背" },
  RifleHoldRunTest: { file: "Script_RifleHoldRunTest.mjs", desc: "双手持枪跑动（Blender 烘焙，质心抛物线）：无缝循环、支撑脚不滑、鞋底贴地与腾空、膝肘与骨长、质心腾空加速度≈−g、前倾/肩胯反扭/握点/枪口/枪穿插、七套模型骨名都能绑" },
  RifleShoulderMarchTest: { file: "Script_RifleShoulderMarchTest.mjs", timeoutMs: 240000, desc: "扛枪行军走（BlenderMCP 烘焙）：真实蒙皮半帧采样八项物理闸——循环接缝、支撑脚不滑、贴地/双支撑、关节骨长、步频步速质心、肩胯反扭与头稳、枪握点刚性与不穿插" },
  RelaxedGaitTest: { file: "Script_RelaxedGaitTest.mjs", desc: "背枪走 / 空手走与放松站姿：烘焙未过期、循环接缝、鞋底贴地、腿不超伸、七套模型骨名都能绑上、导演步速落在走/跑两侧" },
  InfantryAnimationTest: { file: "Script_InfantryAnimationTest.mjs", timeoutMs: 360000, desc: "八套步兵动作、道具与状态衔接" },
  CharacterSpeechTest: { file: "Script_CharacterSpeechTest.mjs", desc: "说话人口型驱动、说话人隔离与面部资产契约" },
  CharacterSpeechBrowserTest: { file: "Script_CharacterSpeechBrowserTest.mjs", timeoutMs: 480000, desc: "说话人实际语音、面部蒙皮与真实场景画面" },
  SpeakerGestureTest: { file: "Script_SpeakerGestureTest.mjs", desc: "03–06 说话手势：台词表覆盖、手势 clip 窗口/骨骼范围/烘焙验收数字、采样器" },
  SpeakerGestureClipsBrowserTest: { file: "Script_SpeakerGestureClipsBrowserTest.mjs", timeoutMs: 600000, desc: "03–06 说话手势 clip 叠在正式骨架的蹲/坐姿上：NaN、手臂进躯干/头、左手不穿枪" },
  SpeakerGestureLayerBrowserTest: { file: "Script_SpeakerGestureLayerBrowserTest.mjs", timeoutMs: 1800000, desc: "03–06 实机播全部前沿台词：该做手势的句子做了、射击时为 0 且不回来、句后收回、指向准、枪不跟手、07 以后没有手势层" },
  FacialReviewTest: { file: "Script_FacialReviewTest.mjs", desc: "面部编辑器说话人隔离、关键帧与草稿校验" },
  FacialEditorBrowserTest: { file: "Script_FacialEditorBrowserTest.mjs", timeoutMs: 240000, desc: "真实面部与录音时钟、逐帧、草稿及缺失绑定状态" },
  CharacterModelTest: { file: "Script_CharacterModelTest.mjs", desc: "十名蒙皮士兵：19 动作、骨骼挂点、命中体与阵营分配契约（纯 Node）" },
  CharacterSurfaceTest: { file: "Script_CharacterSurfaceTest.mjs", desc: "人物表面层：部件表对得上 GLB 材质、spec 图无 alpha、细节包规格、打标先于 PBR 接入（纯 Node）" },
  DeathCollapseTest: { file: "Script_DeathCollapseTest.mjs", timeoutMs: 300000,
    desc: "Kimodo受击倒下：两军四候选、稳定随机、全身贴地与终帧保持" },
  CharacterHitboxMathTest: { file: "Script_CharacterHitboxMathTest.mjs", desc: "人物子弹代理：精确球/胶囊首交点（纯 Node）" },
  NeckDeathTest: { file: "Script_NeckDeathTest.mjs", desc: "敌军喉咙窒息哽咽：脖子几何 / 刀·枪·阵营·距离·概率闸 / 抽签确定性 / 清单接线（纯 Node，毫秒级）" },
  NeckDeathBrowserTest: { file: "Script_NeckDeathBrowserTest.mjs", timeoutMs: 300000, desc: "敌军喉咙窒息哽咽真引擎链：近处刀杀/脖子中弹放 neckDeath 并顶替日语痛呼，远/没抽中/让位/脚本 Kill/国军都不放" },
  BladeBloodTest: { file: "Script_BladeBloodTest.mjs", desc: "刀刃沾血/凝固/滴血/甩血纯规则层：多刀累积、干燥留痕、最低点选点、分武器持久与刺刀模式（纯 Node，毫秒级）" },
  BladeBloodBrowserTest: { file: "Script_BladeBloodBrowserTest.mjs", timeoutMs: 240000, desc: "刀刃沾血与滴血真引擎链：砍人显血、3D 悬滴与落地血滴贴花、甩血、凝固变暗、换武器保留、刺刀沾血与采样器闸" },
  HitReactionTest: { file: "Script_HitReactionTest.mjs", desc: "受击物理反应规则层：冲量分配的符号与比例 / 弹簧积分稳定·限位·休眠 / 死亡包络 fadeEnd 归零 / 方向死亡选择 16 向 × 部位与库缺失退路 / Soldier 接线（纯 Node，毫秒级）" },
  HitReactionBrowserTest: { file: "Script_HitReactionBrowserTest.mjs", timeoutMs: 600000, desc: "受击物理反应真引擎：NRA+IJA 真实 GLB 双胞胎对拍骨骼世界角度对上契约 §4、方向死亡 16 向倒向与接地、无 hit 老路不变、?hitreact=0、复用清零、30 人每帧耗时（--require-library 强制库内四族）" },
  PlayerDeathTest: {file:"Script_PlayerDeathTest.mjs",desc:"First-person collapse stance/slope/platform/wall continuity and held endpoint"},
  PlayerHitboxTest: { file: "Script_PlayerHitboxTest.mjs", desc: "玩家命中几何：三姿态分段 / 正面部位次序 / 卧倒藏躯干 / 瞄点 / 散点部位分布（纯 Node，毫秒级）" },
  PlayerActorBlockTest: { file: "Script_PlayerActorBlockTest.mjs", desc: "玩家走不进人物身体：正面挡/贴边滑/窄缝/被挤出/豁免（纯 Node）" },
  TrenchExitBrowserTest: { file: "Script_TrenchExitBrowserTest.mjs", timeoutMs: 900000, desc: "第一关正片 Play：沟里冲刺连跳出不了沟沿空气墙、沟壁本身拦人、坡道出沟点出得去、AI 顺沟绕岔口（浏览器）" },
  TrenchExitTest: { file: "Script_TrenchExitTest.mjs", timeoutMs: 240000, desc: "地形陡壁判据、第一关正片沟壁挡人、沟沿空气墙 06a 撤、玩家动线与 AI / 木偶编排出沟走得通（纯 Node）" },
  NavRefreshSpreadTest: { file: "Script_NavRefreshSpreadTest.mjs", desc: "导航网格摊帧重刷：栅格与连通分量摊完后与一次做完逐格相同、摊完前读旧版、可被打断（纯 Node，毫秒级）" },
  CoverLeanTest: { file: "Script_CoverLeanTest.mjs", desc: "墙角自动探身规则、侧向稳定性和头部扫掠（纯 Node）" },
  CoverLeanBrowserTest: { file: "Script_CoverLeanBrowserTest.mjs", timeoutMs: 240000, desc: "真实右键墙角探身、射击遮挡、手动控制和退出还原" },
  CameraShakeTest: { file: "Script_CameraShakeTest.mjs", desc: "相机震动：创伤漏光 / 弹簧回位 / 幅度封顶 / 距离与遮挡衰减 / 扑沟栽向下 / 确定性（纯 Node，毫秒级）" },
  ActorDepthTest: { file: "Script_ActorDepthTest.mjs", desc: "蒙皮人物写入 NormalDepth，防 TAA 把背景叠回军装" },
  ExternalPropAssetTest: { file: "Script_ExternalPropAssetTest.mjs", desc: "外部构件 GLB 节点、尺度与面数预算（纯 Node）" },
  TimelineTest: { file: "Script_TimelineTest.mjs", desc: "Timeline 过场：登记表里每份文件都在且核对无错（关键帧 / 单位 / 台词 id）、主时间轴段首尾相接与落段、镜头轨不越界、拷贝来源在（纯 Node，毫秒级）" },
  TimelineBrowserTest: { file: "Script_TimelineBrowserTest.mjs", timeoutMs: 600000, desc: "Timeline 面板实机：白盒页开机打开、各轨格数对得上、Seek 走预演播放器（同一秒机位一样）、逐帧 / 下一镜、播放 / 暂停 / 跨段接播、按钮与点轨道、文件改了重读、关掉后还回本关预演" },
  TimelineDirectorTest: { file: "Script_TimelineDirectorTest.mjs", desc: "Unity 风格 Timeline v2（纯 Node）：自包含校验/编译、func(t) 确定性求值、动作白名单与跳过策略、动态 bindId/实兵接管/缺失兜底绑定、多导演并发（不锁操作 setpiece + 锁控 cinematic）" },
  TimelineDirectorBrowserTest: { file: "Script_TimelineDirectorBrowserTest.mjs", timeoutMs: 600000, desc: "Timeline v2 真浏览器实机：零 Blockout/FirstLevel0105.json 请求、确定性 Seek、跳过衔接 02g 实玩战斗、13d 炸桥不锁操作并发、13e 夜行军实兵接管" },
  MissionHooksTest: { file: "Script_MissionHooksTest.mjs", desc: "任务流程引擎钩子：剧本派发、LEVEL_CUES 自动构建、具名同伴 Locate 与剧本指令、脚本检查点倒带、钉关原语（纯 Node，毫秒级）" },
  MissionSetpiecesTest: { file: "Script_MissionSetpiecesTest.mjs", desc: "章节摆点：序章与第一关 Setup 不抛、台词节拍与信号名对得上、第一关对接项、后送队队列控制器、装配层接线（纯 Node，毫秒级）" },
  PhysicsTest: { file: "Script_PhysicsTest.mjs", desc: "真浏览器撞墙：碰撞扫掠" },
  ColliderTest: {
    file: "Script_ColliderTest.mjs",
    timeoutMs: 14 * 60 * 1000,
    desc: "碰撞盒对账：摸得着的墙必须看得见（窗洞不许被堵死、砌体不许没盒子）",
  },
  JumpTest: { file: "Script_JumpTest.mjs", desc: "跳跃/落点手感" },
  StanceTest: { file: "Script_StanceTest.mjs", desc: "站/蹲/卧真实输入、相机/碰撞/移速与姿态按钮" },
  AiBehaviorTest: { file: "Script_AiBehaviorTest.mjs", desc: "AI 行为决策深度探针" },
  // 敌军 AI 基建四件（docs/Data_EnemyAi.md §4）：纯 Node 规则层，毫秒级，进 tier0Fast。
  AiPerceptionTest: { file: "Script_AiPerceptionTest.mjs", desc: "感知：视锥/觉察迟滞/听觉 LKP/目标锁" },
  AiCoverTest: { file: "Script_AiCoverTest.mjs", desc: "掩体注册表：归一/散列/验证射线/侧翼/占用/探头" },
  AiCrowdTest: { file: "Script_AiCrowdTest.mjs", desc: "同阵营软分离：叠人推开/钉住豁免/队友占用的隐蔽位" },
  AiShootingTest: { file: "Script_AiShootingTest.mjs", desc: "射击模型：误差收敛/暴露采样/走廊/点射/压制点" },
  AiCloseRangeTest: { file: "Script_AiCloseRangeTest.mjs", desc: "近距离实弹：命中/伤害/遮挡/攻击名额" },
  AllyCloseRangeTest: { file: "Script_AllyCloseRangeTest.mjs", timeoutMs: 300000, desc: "友军近距离实弹：贴脸打得中日军/远距离口径不变/名额接替" },
  AiTacticsTest: { file: "Script_AiTacticsTest.mjs", desc: "班组战术：令牌/侧翼点/跃进配对/投弹/撤退" },
  AiInitiativeBrowserTest: {file:"Script_AiInitiativeBrowserTest.mjs",timeoutMs:300000,desc:"战术执行：受压移动/跃进/失败掩体/刺刀接触/失去目标"},
  // §21（2026-09-27）：被玩家拿枪指着要理人、手榴弹落在脚边要跑。受控空地，各一两分钟。
  AiAimedAtBrowserTest: { file: "Script_AiAimedAtBrowserTest.mjs", timeoutMs: 300000, desc: "被玩家拿枪指着：锁着国军的日军转向玩家并开火、被禁火的人自卫、没被指着时禁火不破" },
  AiGrenadeEvadeBrowserTest: { file: "Script_AiGrenadeEvadeBrowserTest.mjs", timeoutMs: 300000, desc: "日军躲手榴弹：落地才反应、冲出杀伤圈/来不及扑倒、躲时不开枪、守点的人也躲并回位、伤亡开关对照" },
  AiBrainGraphTest: { file: "Script_AiBrainGraphTest.mjs", desc: "敌军 AI 行为图：节点=STATE、边两端存在、表键可解析、任务=TASK（纯 Node，毫秒级）" },
  TuningWriterTest: { file: "Script_TuningWriterTest.mjs", desc: "调参表改写器：按花括号层级只改那一个数字、注释格式不动（纯 Node，毫秒级）" },
  AiEditorTest: { file: "Script_AiEditorTest.mjs", timeoutMs: 300000, desc: "敌军 AI 编辑器：六个分节、世界叠加进出还干净、滑杆热改、重置/复制/保存退化、行为图节点数" },
  EditorBlockoutConfigTest: { file: "Script_EditorBlockoutConfigTest.mjs", desc: "白盒关卡编辑器配置：格式校验、朝向换算、过渡规划、生成器可复现、提交的配置里玩家点与单位不在实心块里、过渡路线不穿墙（纯 Node，秒级）" },
  SceneDocTest: { file: "Script_SceneDocTest.mjs", desc: "场景文件（Scenes/<Id>）：校验、资产 / 材质编号、高度图编解码与裁块、物件转体块、priorSignals / futureSignals、第一关三段各取一块过白盒校验（纯 Node，十几秒）" },
  SceneEditModelTest: { file: "Script_SceneEditModelTest.mjs", desc: "场景编辑器数据层：移动 / 旋转 / 改字段 / 加 / 复制 / 删 / 改名、撤销重做、未保存标记、精度收口、导出过校验（纯 Node，秒级）" },
  SceneSaveTest: { file: "Script_SceneSaveTest.mjs", desc: "场景文件存盘口 /__scene/*：真起本地预览（根目录指向临时副本），写盘 / 拒绝矩阵 / 版本号 409 / 校验不过不落盘（纯 Node，秒级）" },
  SceneFormalTest: { file: "Script_SceneFormalTest.mjs", desc: "第一关正式场景 Scenes/FirstLevel：过校验、道具（Prop/*）与树（Tree/*）是正式资产、体块与白盒逐个一样、道具模型在外部道具目录里、三段试玩跑它（playUrl）、正式那一块不走 PBR 外观 / 带道具清单 / 分层地表权重、植被与碎砖瓦按场景的路与沟撒、转换脚本只换道具与树不动布局（纯 Node）" },
  SceneFormalBrowserTest: { file: "Script_SceneFormalBrowserTest.mjs", timeoutMs: 900000, desc: "第一关正式场景真浏览器：白盒编辑器进关是白盒、换成正式场景（体块仍是米格线、道具材质没被刷白、分层地表、道具模型、体块数同白盒）、试玩开打换正式 / 关小结换回白盒、06–10 / 11–18 正式场景建得起来、场景编辑器下拉两个场景与正式资产页" },
  EnvSystemTest: { file: "Script_EnvSystemTest.mjs", desc: "组件式环境系统（docs/Data_Environment.md）：组件声明与逻辑对得上、固定值 / 昼夜关键帧求值与插值、关键帧编辑、预设与区域文件校验与写法、旧天空预设逐项拼回、按组件选来源 / 完全覆盖 / 过渡 / 临时覆盖、两个场景的兜底区域与白天 / 黄昏 / 晚上、过渡中间亮度单调、角色光照、一拍几点（关键帧 / 预演 time 事件 / 任务步骤）与往前拨钟、正片第一关区域文件 12:00 = 原来的天（纯 Node，秒级）" },
  EnvironmentBrowserTest: { file: "Script_EnvironmentBrowserTest.mjs", timeoutMs: 1200000, desc: "环境编辑器实机：白盒页开机打开面板、12:00 = 原来的天、外部改文件 2 s 重读、拨时间画面变且夜比昼暗、加盒子区域 + 面板里加雾组件、进出区域按 blendS 过渡且时钟照走、Ctrl+Z / Y、拖手柄、时间轴整列复制、保存顺序与版本号、409 横幅、旧换天变临时覆盖、关键帧一拍几点（跳帧拨钟 / 沿用 / 顺走往前拨 / 写进这一拍）、角色光照夜开昼关、切正式场景、正片第一关读关卡区域文件 + 独立窗口写任务步骤时间并存盘；存盘口页面内拦截不写盘" },
  SceneEditorBrowserTest: { file: "Script_SceneEditorBrowserTest.mjs", timeoutMs: 240000, desc: "场景编辑器真浏览器：拖箭头与金圈、段落显隐、机位 Gizmo、未保存布设的正式预览、体积雾与烟体续接、保存 / 409 和外部改动重读" },
  EditorBlockoutSaveTest: { file: "Script_EditorBlockoutSaveTest.mjs", desc: "白盒关卡编辑器存档口：真起本地预览，写盘 / 拒绝矩阵 / 版本号 409 / 嵌套过深不崩 / 零字节落盘（纯 Node，秒级）" },
  EditorBlockoutPlayPlanTest: { file: "Script_EditorBlockoutPlayPlanTest.mjs", desc: "白盒试玩（§17，2026-10-31）：试玩编排校验正反例、每一步怎么打（推断 / 谁变 AI / push / fresh / 上限）、过关判断、提交的 *.play.json 零错零警告且 01–05 每帧都写了（纯 Node，秒级）" },
  EditorBlockoutPlayBrowserTest: { file: "Script_EditorBlockoutPlayBrowserTest.mjs", timeoutMs: 600000, desc: "白盒试玩（§17，2026-10-31）实机：面板预设与开关、开打后不再无敌、02-4 追兵是真 AI 且站在沟底、打光进下一步先走过去再放兵、fresh 重放、中止出小结收兵还原、K 再来一遍、阵亡后摆回那一步机位、看戏步播预演 N 跳过" },
  XBotCharactersTest: { file: "Script_XBotCharactersTest.mjs", desc: "顶替 X Bot 的人物（日兵甲、何有田、罗班长）：骨名层级与初始朝向同 X Bot、初始即绑定姿势、hipsScale 同转换报告、权重与头顶收 Head、动作换人去骨长位移（纯 Node，秒级）" },
  NpcLocomotion3CTest: { file: "Script_NpcLocomotion3CTest.mjs", desc: "NPC 第三人称 3C 动作系统：2D 四向混合权重、朝向扭曲、原地转身死区与收敛、脊柱瞄准分摊、开火 Additive 后坐及 Mixamo 清单文件核对（纯 Node，毫秒级）" },
  ShunziCharacterBrowserTest: { file: "Script_ShunziCharacterBrowserTest.mjs", timeoutMs: 300000, desc: "顺子：真实动作预览、六个动作逐帧蒙皮、帽子刚性与头发挂接、播放交互及 720p 取证" },
  DongguaCharacterBrowserTest: { file: "Script_DongguaCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "冬瓜战损版：65骨蒙皮、腰部拉伸、头帽刚性和场景角色映射" },
  SquadLeaderLuoCharacterBrowserTest: { file: "Script_SquadLeaderLuoCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "罗班长战损外观：开场和代表动作的双侧袖口、腕部蒙皮和头帽挂接" },
  TaniHisaoCharacterBrowserTest: { file: "Script_TaniHisaoCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "谷寿夫 V4：共用骨架、代表动作、头帽刚性和场景角色配置" },
  AzumaShiroCharacterBrowserTest: { file: "Script_AzumaShiroCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "东史郎 V12：共用骨架、代表动作、头盔刚性、场景身份与正式试玩" },
  NierCharacterBrowserTest: { file: "Script_NierCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "妮儿：儿童身高、八组动作、下颌、材质和第一关实际角色" },
  NierEncounterBrowserTest: { file: "Script_NierEncounterBrowserTest.mjs", timeoutMs: 600000, desc: "妮儿在正常遭遇 Play 中的模型、儿童身高和材质" },
    ErYaCharacterBrowserTest: { file: "Script_ErYaCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "二丫脏旧版的八组动作、下颌刚性、儿童身高和游戏角色映射" },
  OldGengCharacterBrowserTest: { file: "Script_OldGengCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "老耿 V10：共用骨架、代表动作、头部刚性和第一关真实角色映射" },
  YaowaCharacterBrowserTest: { file: "Script_YaowaCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "幺娃V6：代表动作、颈手脚骨长、头帽刚性、场景角色与正式场景试玩" },
  LiuWencaiCharacterBrowserTest: { file: "Script_LiuWencaiCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "刘文财 Dirty V1：共用骨架、代表动作逐帧、头帽刚性、净面短发和实际场景角色" },
  LiuWencaiEncounterBrowserTest: { file: "Script_LiuWencaiEncounterBrowserTest.mjs", timeoutMs: 600000, desc: "刘文财战损版在正常遭遇 Play 入口的角色映射、实际蒙皮网格和高画质渲染" },
  InterpreterCharacterBrowserTest: { file: "Script_InterpreterCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "翻译 V6：短发挂件、十条动作逐帧蒙皮、骨长、腕部和第一关实际角色与试玩" },
  TianSaoCharacterBrowserTest: { file: "Script_TianSaoCharacterBrowserTest.mjs", timeoutMs: 600000, desc: "田嫂：低发髻、V7 左右鞋、六条动作贴地、独立转头与场景角色加载" },
  JapaneseSoldierYiBrowserTest: { file: "Script_JapaneseSoldierYiBrowserTest.mjs", timeoutMs: 600000, desc: "日兵乙 V2：65 骨真实蒙皮、17 条代表性动作逐帧、贴地与握枪、正背面及护颈布/手部 720p 取证" },
  JapaneseSoldierCBrowserTest: { file: "Script_JapaneseSoldierCBrowserTest.mjs", timeoutMs: 600000, desc: "日军士兵C V4：65骨蒙皮、代表动作逐帧、头帽与手脚近景、普通日军实际混用" },
  EditorBlockoutPrevizPlanTest: { file: "Script_EditorBlockoutPrevizPlanTest.mjs", desc: "白盒编辑器预演（§14）：校验器正反例、演员键到达时刻与阶跃字段、镜头 eye / from-look 采样、提交的 previz 文件过校验（纯 Node，秒级）" },
  EditorBlockoutFirstLevel0105SceneTest: { file: "Script_EditorBlockoutFirstLevel0105SceneTest.mjs", desc: "01–05 新剧本白盒场地：生成两次逐字相同、锚点处沟 / 坑 / 洞深度、沟底宽 ≥3.4 m、坡顶挡住集结处看前沿的视线（纯 Node）" },
  EditorBlockoutFirstLevel0105KeyframesTest: { file: "Script_EditorBlockoutFirstLevel0105KeyframesTest.mjs", desc: "01–05 新剧本白盒关键帧：生成可复现、校验通过、人不进实心块 / 不重叠、走位沿沟不翻沟壁（纯 Node）" },
  EditorBlockoutFirstLevel0105PrevizTest: { file: "Script_EditorBlockoutFirstLevel0105PrevizTest.mjs", desc: "01–05 预演数据：过校验、片段在该骨架上存在、台词不互压、走位点在地面上与场地内、说话人在画面里（纯 Node）" },
  EditorBlockoutFirstLevel0610SceneTest: { file: "Script_EditorBlockoutFirstLevel0610SceneTest.mjs", desc: "06–10 新剧本白盒场地：生成两次逐字相同、与 0105 北半截逐点接上、凹路 / 河汊子 / 窖的深度、狗洞大人钻不过、侧门 / 门缝 / 墙缝 / 北窗 / 石碾五条视线、东街净空、地标齐且狗洞 / 墙缝 / 窖 / 北窗的框对得上（纯 Node）" },
  EditorBlockoutLayoutEditTest: { file: "Script_EditorBlockoutLayoutEditTest.mjs", desc: "白盒编辑器「编辑布设」改动记录（2026-10-21）：挪动 from / to、整组平移吸附挪动量、撤销 / 重做 / 取消、标记、已采纳条目拿掉、导出文字与「数据：」行往返（纯 Node，秒级）" },
  EditorBlockoutMapEditBrowserTest: { file: "Script_EditorBlockoutMapEditBrowserTest.mjs", timeoutMs: 400000, desc: "全关总图「编辑布设」（2026-10-21）：真鼠标拖地标 / 人 / 框选整座灶屋、加标记敲字不串键、Ctrl+Z / Y、方向键微调、导出进剪贴板能解析、关掉后点关键帧照常跳、不写盘" },
  EditorBlockoutMarkerRulesTest: { file: "Script_EditorBlockoutMarkerRulesTest.mjs", desc: "白盒编辑器三层新标记（2026-10-20）：无名单位的兜底文字与尾号、地标校验 / 归一化 / 几何、站位标签、开关状态与 localStorage 读写、0610 场景文件的地标过校验（纯 Node，秒级）" },
  EditorBlockoutFirstLevel0610KeyframesTest: { file: "Script_EditorBlockoutFirstLevel0610KeyframesTest.mjs", desc: "06–10 新剧本白盒关键帧：生成可复现、校验通过、摆位 / 走位 0 问题、信号按拍起、所有人脚下在地面上、关键视线（纯 Node）" },
  EditorBlockoutFirstLevel0107KeyframesTest: { file: "Script_EditorBlockoutFirstLevel0107KeyframesTest.mjs", desc: "01–07 新剧本白盒（FirstLevel0107，2026-11-09）：28 帧齐全有序、校验通过、人与车站在地面上不进实心块、next 走得到、刺刀（九倒六走三 / 我方倒七挂彩二）、追兵三回、担架 / 驴车 / 九四式、东坎三人 + 西坎一人伏击、06-8 的 L1SunkenRoadBlocked 场景有残车、玩家看得见这一拍的主要目标" },
  EditorBlockoutFirstLevel0107PrevizTest: { file: "Script_EditorBlockoutFirstLevel0107PrevizTest.mjs", desc: "01–07 占位配音与最简预演（2026-11-09）：台词表照任务书句数、日语纯假名 + 中文字幕、超过 3 个说话人写 refs；voice.json 与台词表一致、mp3 在盘上 sha 对；预演过校验零警告、28 帧每帧一段、每句恰好一次不互压且不短于录音间隔、镜头 = 关键帧玩家站位、说话人在帧里（纯 Node）" },
  EditorBlockoutFirstLevel0610PrevizTest: { file: "Script_EditorBlockoutFirstLevel0610PrevizTest.mjs", desc: "06–10 预演数据：过校验、片段在该骨架上存在（百姓 / 军官 10-19 起也能播通用片段）、台词不互压、走位 / 机位不进实心块、说话人在画面里、门缝 / 墙缝的眼睛真能看到演的东西、信号按拍开（纯 Node）" },
  EditorBlockoutFirstLevel1218SceneTest: { file: "Script_EditorBlockoutFirstLevel1218SceneTest.mjs", desc: "11–18 白盒第四版（北沙河村）场地：与 0610 接缝差 0、驴车那条路（土路 → 官道 → 板桥 → 主街 → 南街 → 出村小路 → 救护所门前）连续坡缓、村口沟截断村北沿、战壕看得见沟北坟头、担架路（院门 → 北岸土路 → 铁路桥 → 南岸路）走得通、枕木桥面、沙河陡坎与滑坡道、土坎 / 机枪 / 河堤三条视线、南街口望得见官道桥、救护所与女娃家、没有第三版残留、七个剧情事件（纯 Node）" },
  EditorBlockoutFirstLevel1218KeyframesTest: { file: "Script_EditorBlockoutFirstLevel1218KeyframesTest.mjs", desc: "11–18 白盒第四版（北沙河村）关键帧：生成可复现、校验通过、摆位 / 走位 0 问题、33 帧七个信号按拍起、台词照契约原字、没有旧戏的词、百姓身体与例外帧、车 / 黑子 / 冬瓜每帧在哪、13 步兵 + 机枪 + 掷弹筒（没有坦克）、桥上的人站在枕木顶、所有人脚下在地面（或桥面）上、关键视线（南街口望官道桥、南街看弹坑、河堤与机枪、县城的灯）（纯 Node）" },
  EditorBlockoutFirstLevel1218PrevizTest: { file: "Script_EditorBlockoutFirstLevel1218PrevizTest.mjs", desc: "11–18 白盒第四版预演：33 段、两次生成逐字相同、过校验、片段在该骨架上存在（程序化百姓不给片段）、台词按契约按序不互压、走位 / 机位不进实心块也不进那股水、说话人在画面里、信号先关后开、13-2 官道桥烟柱、六架两拨飞机与扫射段、14-3 黑子挨一梭车翻、14-5 松手 slowmo + dragSolo、18-1 冬瓜 01 原录音回声、18-3 桥面上的人站在枕木顶、18-4 担架走进黑地、断孔上没人、18-8 夜里南岸路（纯 Node）" },
  PrevizVillageClipsTest: { file: "Script_PrevizVillageClipsTest.mjs", desc: "白盒预演村子占位动作库 PrevizVillage（_import/Script_PrevizVillageClips.py，只烘 NRA02）：名单登记与版本、骨名与开场库逐位相同、帧数 / 有限数 / 循环接缝、脚滑 / 接触 / 膝滑验收数字、成对站位与接触时刻、根位移对契约（纯 Node）" },
  EditorBlockoutMapTest: { file: "Script_EditorBlockoutMapTest.mjs", timeoutMs: 300000, desc: "白盒关卡编辑器纸面俯视图与界面：纸色 / 块 / 旋转块 / 等高线 / 各阵营标记数像素，小地图跟玩家，全关总图缩放平移拾取，导航栏刻度与输入隔离" },
  EditorBlockoutBrowserTest: { file: "Script_EditorBlockoutBrowserTest.mjs", timeoutMs: 600000, desc: "白盒关卡编辑器实机：?editor=blockout 不起任务与过场、关键帧传送、过渡连续不瞬移、切第二关再切回、外部改配置自动同步、高级工具入口、存档退化、无未捕获错误" },
  EditorBlockoutFirstLevel0105KeepInBrowserTest: { file: "Script_EditorBlockoutFirstLevel0105KeepInBrowserTest.mjs", timeoutMs: 900000, desc: "01–05 白盒玩家出不了沟（2026-10-21）：剧本通路在沟里且离空气墙够远、19 处低处 × 8 个方向跳 + 翻每帧都在沟里、射击台翻不过胸墙、顺沟走得到、手榴弹飞出沟、NPC 照常翻出沟" },
  RifleSlingClothBrowserTest: { file: "Script_RifleSlingClothBrowserTest.mjs", timeoutMs: 600000, desc: "背枪枪带布料模拟（2026-11-04）白盒实机：FirstLevel0105 02-7 国军（X Bot / 何有田）日军（日兵甲）的原带子都换成模拟的、身体取看得见那层、两头钉住、胸前贴身、拉长有上限、每根每帧耗时；关掉退回原带子；预演 03-1 走动不出 NaN" },
  EditorBlockoutBlanketClothBrowserTest: { file: "Script_EditorBlockoutBlanketClothBrowserTest.mjs", timeoutMs: 600000, desc: "白盒编辑器单被布料模拟（2026-10-21）实机：FirstLevel0105 关键帧平铺、02-3 揪起被角、02-4 拖到半路两角钉在两个拖的人手上 / 尾巴贴地 / 冬瓜身下压着布 / 拉长有上限、从不同时刻 Seek 结果一致、松手落平、连续播每帧耗时与不对折" },
  FirstPersonSelfShadowTest: { file: "Script_FirstPersonSelfShadowTest.mjs", timeoutMs: 120000, desc: "第一人称阴影 GPU 深度往返、斜面无痤疮与真实接触阴影" },
  FirstPersonLightingBrowserTest: { file: "Script_FirstPersonLightingBrowserTest.mjs", timeoutMs: 600000, desc: "第一人称取光（2026-11-02 背光枪发黑）：太阳在眼睛处取（沟里≈1、防炮洞里≈0）、本地反射图拍好并只换到视模材质、背光同镜头新做法比改之前亮、关反射还原 envMap、GL 无错" },
  EditorBlockoutFlyBrowserTest: { file: "Script_EditorBlockoutFlyBrowserTest.mjs", timeoutMs: 600000, desc: "白盒编辑器飞行观察（2026-10-21）实机：O 键 / 按钮进出、WASD 沿视线 + E/Q 升降 + Shift 加速的位移、滚轮调速、鼠标转相机、玩家原地且不吃游戏输入、小地图 / 全关总图的相机标记、复制位置与重现链接带相机位姿、退出后相机回到玩家视角、预演与切关的互斥" },
  EditorBlockoutTouchBrowserTest: { file: "Script_EditorBlockoutTouchBrowserTest.mjs", timeoutMs: 600000, desc: "白盒编辑器手机验收触屏层（2026-10-23）实机：手机自动开、竖 / 横屏控件在屏内不重叠、卡片收起展开、拖动转视角、摇杆走路 / 冲刺 / 双指并用、飞行摇杆与升降加速、预演按钮、总图双指缩放 / 双击全图 / 手指点选、图层面板、桌面不开" },
  EditorBlockoutPrevizRuntimeBrowserTest: { file: "Script_EditorBlockoutPrevizRuntimeBrowserTest.mjs", timeoutMs: 600000, desc: "白盒预演运行时补齐（2026-10-19）实机：百姓 / 小孩 / 军官的骨骼占位身体能播预演动作库片段且姿态真的变了、body:procedural 开关、飞机模型载入 / 在视锥里 / 位置等于纯函数、扫射土点、慢动作倍率与人物动画一起慢、中断后克隆还回机队、倒地的人被 state:alive 扶起当帧站起来且能再倒回去（2026-10-21）" },
  AiCombatBrowserTest: {
    file: "Script_AiCombatBrowserTest.mjs",
    timeoutMs: 25 * 60 * 1000,
    desc: "敌军 AI 实战验收：会躲/有节奏/不隔墙打人/掩体里换弹/会绕/会扔",
  },
  VisibilityTest: { file: "Script_VisibilityTest.mjs", desc: "战场内容预算：名额/空洞/尸体上限" },
  DamageTest: { file: "Script_DamageTest.mjs", desc: "伤害口径重放（TTK 对照）" },
  HeadshotTest: { file: "Script_HeadshotTest.mjs", desc: "Real headshot damage and far-pose hitbox alignment" },
  MuzzleFlashTest: { file: "Script_MuzzleFlashTest.mjs", desc: "Rifle fire/ADS, real PBR light response, NPC contention and decay" },
  FirearmHandlingTest: { file: "Script_FirearmHandlingTest.mjs", desc: "Dense spread / bloom recovery / automatic recoil / barrel clearance (pure Node)" },
  FirearmActionsTest: { file: "Script_FirearmActionsTest.mjs", desc: "Frame-independent cadence, reload events, counter-steer recoil and cover readiness (pure Node)" },
  FirearmResponseBrowserTest: { file: "Script_FirearmResponseBrowserTest.mjs", desc: "Production input, audio sources, reload ledger, sustained recoil and both light-machine-gun sights" },
  FirearmHandlingBrowserTest: { file: "Script_FirearmHandlingBrowserTest.mjs", desc: "Real firing, stance, automatic bursts and near-wall lowering" },
  GunFeelTest: { file: "Script_GunFeelTest.mjs", desc: "枪感短链八条" },
  FixedCenterAimTest: { file: "Script_FixedCenterAimTest.mjs", desc: "HUD/弹道/照门三心归一回归" },
  ReticleCalibrationTest: { file: "Script_ReticleCalibrationTest.mjs", desc: "ADS 放大准心校准与退出还原" },
  SprintCrosshairTest: { file: "Script_SprintCrosshairTest.mjs", desc: "动态准心＝真实散布投影（真 Shift+W 路径）" },
  AdsSightTest: { file: "Script_AdsSightTest.mjs", desc: "全部枪械的实体准星与照门对齐、前景无遮挡" },
  BayonetTest: { file: "Script_BayonetTest.mjs", desc: "刺刀：装卸与架势独立、轻重突刺与空枪" },
  RangeTest: { file: "Script_RangeTest.mjs", desc: "玩法测试靶场（?range=1）：木桩兵 + 枪/镜/刀/刺刀/手榴弹全链路" },
  TestSceneLightingTest: { file: "Script_TestSceneLightingTest.mjs", timeoutMs: 10 * 60 * 1000, desc: "测试场共享光照、四向灰卡、十四角色与正片还原" },
  WeaponRangeStartupBrowserTest: {file: "Script_WeaponRangeStartupBrowserTest.mjs", timeoutMs: 420000, desc: "Weapon lab resource scope, normal default, old save migration and audio after entry"},
  WeaponRangeTest: { file: "Script_WeaponRangeTest.mjs", timeoutMs: 20 * 60 * 1000,
    desc: "全枪械白盒：桌面 F 拾取、无限弹药/换弹、10–200米静动靶与真实命中" },
  MeleeAnimationTest: { file: "Script_MeleeAnimationTest.mjs", timeoutMs: 15 * 60 * 1000, desc: "Blender 全骨骼与第一人称 54 动作、握持可见性及源工程样本" },
  GrenadeThrowTest: { file: "Script_GrenadeThrowTest.mjs", timeoutMs: 600000, desc: "Grenade and bundle repaired hands, authored throw anatomy, framing and release" },
  DadaoSwingTest: { file: "Script_DadaoSwingTest.mjs", timeoutMs: 10 * 60 * 1000, desc: "Dadao cutting-edge travel, speed, recovery, grip and wrist limits" },
  FpsDadaoProjectionTest: { file: "Script_FpsDadaoProjectionTest.mjs", timeoutMs: 10 * 60 * 1000, desc: "大刀实际相机斜劈、刀身可读性与左下随势（五种攻击、两种画幅）" },
  MeleeCombatTest: { file: "Script_MeleeCombatTest.mjs", desc: "通用白刃规则、拨挡窗口、F 推架、两类僵持、伤害和多人隔离（纯 Node）" },
  MeleeQteTest: { file: "Script_MeleeQteTest.mjs", desc: "白刃 QTE（?melee=1）：独立战斗、站立/倒地成功失败、真实输入、接触、骨骼与画面" },
  MeleeKillBloodTest: { file: "Script_MeleeKillBloodTest.mjs", desc: "玩家真实大刀击杀日军：两张真透明局部溅血随机切换、非受伤与短时淡出" },
  MeleeLabVariantsBrowserTest: { file: "Script_MeleeLabVariantsBrowserTest.mjs", timeoutMs: 10 * 60 * 1000,
    desc: "白刃实验场（?melee=1）：一个对手（日兵甲换皮）、侧光阴影、面板四组；擦过不卡 / 砍深才卡→F 圈长按拔刀→踉跄→F 补刀；按住左键拖刀（视角按滑条跟随）甩砍、两者组合；--shots 出 640 px 图" },
  GoreRangeTest: { file: "Script_GoreRangeTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "断肢测试场（?gore=1）：四工位木桩、面板、真枪/爆炸/大刀断肢、预算、释放与像素证据" },
  TownDressingTest: { file: "Script_TownDressingTest.mjs", desc: "城内每户布设的硬规则（纯 Node，秒级）" },
  PropPcgTest: { file: "Script_PropPcgTest.mjs", desc: "生活用具/工事 PCG：确定性、跨切片、碰撞/坡度/间距裁决（纯 Node）" },
  PropPcgEditorTest: { file: "Script_PropPcgEditorTest.mjs", desc: "PCG 编辑器：真实模型预览、GPU 桶取证、JSON 往返与退出还原" },
  WestDistrictCoverageTest: { file: "Script_WestDistrictCoverageTest.mjs", desc: "L4 总览完整生成西关 5 地标与 137 件布设" },
  WestSuburbBlocksTest: { file: "Script_WestSuburbBlocksTest.mjs", desc: "西关 20 个示意图矩形整块覆盖、净空与院落几何" },
  WestStationTest: { file: "Script_WestStationTest.mjs", desc: "津浦路滕县站构件、信号与货运作业物冒烟" },
  DressingProbeTest: { file: "Script_DressingProbeTest.mjs", timeoutMs: 12 * 60 * 1000, desc: "七关布设外部构件的重叠/浮空探针（真浏览器）" },
  SprintViewmodelTest: { file: "Script_SprintViewmodelTest.mjs", desc: "冲刺第一人称持械视觉回归" },
  FirstPersonEmbodimentTest: { file: "Script_FirstPersonEmbodimentTest.mjs", desc: "全枪人体关节、空手摆臂与低头身体回归" },
  FirstPersonGaitTest: { file: "Script_FirstPersonGaitTest.mjs", desc: "第一人称身体下半身：原地转身死区、着地脚零滑动、步频步长随速度（纯 Node）" },
  FpsArmTest: { file: "Script_FpsArmTest.mjs", desc: "第一人称国军 01 双手：手扣在枪上、腕袖不糊屏" },
  FpsRifleViewTest: { file: "Script_FpsRifleViewTest.mjs", timeoutMs: 360000, desc: "COD reference framing, world-FOV invariance and ADS/sprint release for three rifles" },
  FpsSleeveTest: { file: "Script_FpsSleeveTest.mjs", desc: "第一人称袖口净空、实体轮廓与近景棉布材质" },
  FpsHandAnatomyTest: { file: "Script_FpsHandAnatomyTest.mjs", desc: "第一人称双手掌厚、指节横截面与骨长对称性" },
  FpsHandContactTest: { file: "Script_FpsHandContactTest.mjs", desc: "实际指腹与扳机、枪栓、桥夹、弹匣及套筒的接触与动作可达性" },
  FpsElbowArcTest: {file:"Script_FpsElbowArcTest.mjs",desc:"Scalar elbow feasible-arc stepping: angle-wrap continuity, hard wrist arc, rate and infeasible diagnostics"},
  FpsReloadMechanicsTest: { file: "Script_FpsReloadMechanicsTest.mjs", desc: "真实枪机主体、漏夹留置、完整压入和世界空间抛出" },
  FpsReloadClearanceTest: {file:"Script_FpsReloadClearanceTest.mjs",timeoutMs:900000,desc:"ZB-26 full-rate right hand/palm/wrist/sleeve clearance report; closed-shell depth and actual surface crossing"},
  EmplacementViewBrowserTest: { file: "Script_EmplacementViewBrowserTest.mjs", timeoutMs: 8 * 60 * 1000,
    desc: "接管机枪第一人称：双手握枪（IK/指腹/涂色像素）、枪与世界模型同位、开镜居中、连发与换弹板不离座、拉机柄、离位还原" },
  FpsGripEditorTest: { file: "Script_FpsGripEditorTest.mjs", desc: "第一人称持枪检查编辑器：装备/双视角/真实挂点/骨骼残差与退出还原" },
  FpsAnimationTest: {file:"Script_FpsAnimationTest.mjs",desc:"Blender第一人称骨骼片段完整性、旋转和循环接缝"},
  SprintMeleeTest: { file: "Script_SprintMeleeTest.mjs", desc: "冲刺白刃：左键挥得出、刀在画面里" },
  HudPromptBrowserTest: { file: "Script_HudPromptBrowserTest.mjs", desc: "HUD 提示真浏览器交互" },
  WeaponPickupTest: { file: "Script_WeaponPickupTest.mjs", desc: "拾枪（COD 式）：1 主 / 2 副 / 3 大刀 / 4 投掷物、单击 F 拾起换上、换下留地、各槽弹仓与刺刀" },
  TargetInfoTest: { file: "Script_TargetInfoTest.mjs", desc: "准心目标识别：番号/姓名/距离、穿墙与雾外不认" },
  JieheTerrainTest: { file: "Script_JieheTerrainTest.mjs", desc: "界河高度图采样与贴地" },
  TengxianLayoutTest: { file: "Script_TengxianLayoutTest.mjs", desc: "滕县城防、街路与功能区布局（纯 Node）" },
  EastSuburbBlocksTest: { file: "Script_EastSuburbBlocksTest.mjs", desc: "布防图东侧 13 个整框地块、命名院区与框间道路（纯 Node）" },
  EastSuburbNavTest: { file: "Script_EastSuburbNavTest.mjs", desc: "扩展东关切片四个路标的真导航连通率" },
  TengxianZoneTest: { file: "Script_TengxianZoneTest.mjs", desc: "城内 zone/出生点不被街坊围死（纯 Node）" },
  HeightmapVerify: { file: "Script_HeightmapCli.mjs", args: ["verify"], desc: "SRTM 高度数据完整性（需先 download 过）" },
  FirstLevelMissionMusicTest: { file: "Script_FirstLevelMissionMusicTest.mjs", desc: "Seven first-level score assets, story transitions and silence rules" },
  AmbBedVariantBrowserTest: { file: "Script_AmbBedVariantBrowserTest.mjs", timeoutMs: 900000, desc: "战场远景床（A 底 + B/C/E 后台叠加）真浏览器：第一关默认入口阻塞阶段只请求 A、开机后后台请求 B/C/E、从不请求旧 battleFar；压短间隔后叠加段真的出声（输出端 RMS）、巷道 zone 下换 E；?ambBed=B 只请求 B 不叠加、legacy 只请求旧床、none 都不请求；相机在玩家头部" },
  AmbBedVariantTest: { file: "Script_AmbBedVariantTest.mjs", desc: "战场远景床选择与装载（纯 Node）：?ambBed= / BATTLE_BED_VARIANT 优先级（默认 layered）、layered / legacy / none / A–E 装载计划、开机阻塞下载只含 A 不含旧床与 B/C/E、后台装 B/C/E、清单 bedVariants 与成品哈希 / RMS / 人声筛查记录、提示词禁人声、引擎桩 fetch 下各档请求逐条核对" },
  BattleBedLayersTest: { file: "Script_BattleBedLayersTest.mjs", desc: "战场远景床叠加调度（纯 Node）：B/C 严格交替、随机可复现、间隔 / 时长 / 淡入淡出在数据表范围、进巷道换 E 与滞回、离开回 B/C、切档不硬切、素材没到不出声、换宿主接着播；引擎接线（假 AudioContext）：叠加挂宿主组增益、峰值、+2 节点归还、跟战场强度与 ShapeFarBeds" },
  FirstLevelBattleSoundTest: { file: "Script_FirstLevelBattleSoundTest.mjs", desc: "第一关 01–05 声景：远处扇区交火、场外近落弹、防炮洞环境、壕沟/洞室判据、压制喘息心跳、耳鸣两档、配乐让位（纯 Node）" },
  CartCorpseBumpTest: { file: "Script_CartCorpseBumpTest.mjs", desc: "牛马车压过尸体：轮子滚上尸体顶面的抬升曲线、顶面格烘焙、命中体胶囊、软弹簧起伏/俯仰/侧倾、封顶与回零、帧率无关（纯 Node）" },
  FirstLevelAirRaidTest: { file: "Script_FirstLevelAirRaidTest.mjs", desc: "第一关 01–06 中远处日机轮番轰炸：FrontPass 起点、多轮次间隔、中远处落区与按弹型避人、阻力外弹道与投弹解算、中队规模、离场协调转弯与上浮、过顶、落弹留位与共享声部账、比例距离震屏封顶、07 以后不起（纯 Node）" },
  BombBallisticsTest: { file: "Script_BombBallisticsTest.mjs", desc: "航空炸弹：二次阻力外弹道（真空一致、RK4 收敛、落后机身）、地面交点、尾翼摆动、立方根落地尺度、Vfx.BombBlast 专用池与延时出生的抛射土柱、SetBombs 实例化（纯 Node）" },
  FirstLevelMissionMusicBrowserTest: { file: "Script_FirstLevelMissionMusicBrowserTest.mjs", timeoutMs: 600000, desc: "First-level score playback, stage jumps, dialogue mix and lazy-load races" },
  AudioTest: { file: "Script_AudioTest.mjs", desc: "音频资产与烘焙管线" },
  FirstLevelAudioNodeBudgetTest: { file: "Script_FirstLevelAudioNodeBudgetTest.mjs", timeoutMs: 900000,
    desc: "第一关 01–06 音频同时活跃节点：实时推帧峰值 ≤ 150、账面差 0、无过期未收、战车 loop / 剧情语音 / 前线+炮击的契约上限、离开 05 收走战车 loop、同步推 600 帧不虚高" },
  AudioWiringTest: { file: "Script_AudioWiringTest.mjs",
    desc: "音频接线：弹啸/遮挡/空间档/AI foley/脚下材质/掷弹筒/爆炸三档" },
  VoiceTest: { file: "Script_VoiceTest.mjs", desc: "语音资产与降级链" },
  MenuTest: { file: "Script_MenuTest.mjs", desc: "主菜单接线 29 条" },
  DeathMenuTest: { file: "Script_DeathMenuTest.mjs", desc: "阵亡独立状态与检查点恢复" },
  BootPaperTest: { file: "Script_BootPaperTest.mjs", desc: "加载画面报纸剪报：清单 / 图 / 文本 / 贴图清单对齐" },
  BootInteractionTest: { file: "Script_BootInteractionTest.mjs", timeoutMs: 300000, desc: "Loading drag latency, worker texture parity and cancellation recovery" },
  BootPaperPbrTest: { file: "Script_BootPaperPbrTest.mjs", timeoutMs: 180000, desc: "All paper PBR maps, real Worker shading, lazy loading, fallback and disposal" },
  // 现有套件已扩到 160 项，含音频试听、完整县城/车厢切换与三套 PBR 截图；
  // 实机约 12—14 分钟，继续吃 10 分钟默认值会在末段稳定误报 timeout。
  // Full city + carriage + terrain editor reloads now exceed 16 minutes on a
  // shared GPU; keep all assertions and allow the complete smoke sequence.
  EditorTest: { file: "Script_EditorTest.mjs", timeoutMs: 30 * 60 * 1000,
    desc: "编辑器套件（phase=5 十字街）160 项" },
  WorldInfoEditorTest: { file: "Script_WorldInfoEditorTest.mjs", desc: "WorldInfo：角色 Transform 实时浮窗与开关生命周期" },
  PlayerStateEditorTest: { file: "Script_PlayerStateEditorTest.mjs", desc: "玩家状态：隐藏状态实时浮窗、冻结与开关生命周期" },
  ActorBatchTest: { file: "Script_ActorBatchTest.mjs", desc: "人物合批：逐像素无损 + 真省 draw call" },
  ActorCrowdTest: { file: "Script_ActorCrowdTest.mjs", timeoutMs: 10 * 60 * 1000,
    desc: "远景人群姿势层：站/跪/卧/跑步翻页/尸体各归各桶 + 像素级剪影变矮 + 提交量增量" },
  PropInstancingTest: { file: "Script_PropInstancingTest.mjs", desc: "外部布设实例化：逐像素无损 + 真省 draw call + 流送自洽" },
  FrameDebuggerTest: { file: "Script_FrameDebuggerTest.mjs", timeoutMs: 15 * 60 * 1000, desc: "单帧绘制调试：逐 DC/GPU 计时、MRT/深度回放像素、钩子还原与游戏独立窗口" },
  ProfilerTest: { file: "Script_ProfilerTest.mjs", desc: "运行时性能剖析器：开关接线、CPU 子桶、GPU 分段与提交量、矩阵计数与钩子还原" },
  ProfilerRecordingTest: { file: "Script_ProfilerRecordingTest.mjs", desc: "剖析器录制与回放：逐实例时间轴、暂停/接缝帧、按帧号汇总与尖峰、录制存读往返、命令行读录制（纯 Node）" },
  // 命令行剖析要真起一次浏览器把第一关建起来（与面板同一份汇总口径），
  // 墙钟受同机其他浏览器测试影响很大 —— 归 tier 2 的 perf 档，不进自动门禁。
  ProfileCliTest: { file: "Script_ProfileCliTest.mjs", timeoutMs: 25 * 60 * 1000,
    desc: "命令行剖析入口：小视口 30 帧跑通、JSON 字段齐全、--print 能读回排表" },
  ActorPoseTest: { file: "Script_ActorPoseTest.mjs", desc: "车厢生活动作模块冒烟（Chromium 加载本地模块）" },

  GiTest: { file: "Script_GiTest.mjs", timeoutMs: 20 * 60 * 1000, desc: "全局光照开关对照" },
  PostTest: { file: "Script_PostTest.mjs", desc: "后处理感知域对比：暗部信息不被裁成纯黑" },
  FilmGrainTest: { file: "Script_FilmGrainTest.mjs",
    desc: "最终送屏胶片颗粒：细粒与乳剂团、色度、色调响应、锐化与分辨率独立、换片连续、滑杆存档和零强度" },
  AutoQualityTest: { file: "Script_AutoQualityTest.mjs",
    desc: "自动降档（纯 Node）：阶梯映射 / 持续 2 s 才降 / 降后锁 30 s / 升档要 8 s / 死区不抖" },
  ClusteredLightsTest: { file: "Script_ClusteredLightsTest.mjs", timeoutMs: 20 * 60 * 1000,
    desc: "簇状前向光照：簇分配与暴力法逐簇相等（纯 Node）+ 24 盏彩色点光逐盏读回、聚光锥内外、不重编译（真浏览器）" },
  PostFrameGraphTest: { file: "Script_PostFrameGraphTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "渲染帧图地基契约：pass 顺序 / MRT 速度靶 / HZB / 太阳阴影接口 / 材质补丁三态 / 不重编译" },
  GraphicsProfileTest: { file: "Script_GraphicsProfileTest.mjs", desc: "画质档只有 low / medium / high / ultra：?quality= 与存档解析、旧 whitebox 值回落默认、Inspect() 没有白盒字段" },
  CameraProfileTest: { file: "Script_CameraProfileTest.mjs", desc: "统一相机后处理档案（CameraProfile）：纯数据校验、四档后处理统一、玩家设置收口、昼夜冻结与全仓渲染入口静态审计（纯 Node，毫秒级）" },
  EnvironmentProfileTest: { file: "Script_EnvironmentProfileTest.mjs", desc: "统一游戏环境光照装配（EnvironmentProfile）：CSM 1 级模式、第一关白天环境基线与 AdvancedTools 全仓禁用棚拍光/硬编码倍率静态审计（纯 Node，毫秒级）" },
  WhiteboxMaterialTest: { file: "Script_WhiteboxMaterialTest.mjs", desc: "白盒材质：灰表面 + 米格线补丁、语义色保留、水材质，数据文件纯数据" },
  SsrTest: { file: "Script_SsrTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "屏幕空间反射：受控场景倒影 / 置信度边界 / 粗糙度上限 / 时域收敛与拖影 / 三张调试图" },
  WaterTest: { file: "Script_WaterTest.mjs", timeoutMs: 10 * 60 * 1000,
    desc: "3A 物理水面：四档画质与 16 采样器预算 / 单层折射拷贝与焦散 / 交互波纹与 WaterDepth / 编辑器默认最低档与试玩自动开启正式画质门禁" },
  AtmosphereTest: { file: "Script_AtmosphereTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "物理大气：四张 LUT / 十档预设的辐照度与色相标定 / 70 m 能见度不许降 / 大气透视近远端" },
  VolumetricsTest: { file: "Script_VolumetricsTest.mjs", timeoutMs: 25 * 60 * 1000,
    desc: "froxel 体积雾：能见度不变差 / 图集单调 / 阴影切光柱 / 时域收敛 / 局部光与雾体" },
  GtaoTest: { file: "Script_GtaoTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "GTAO / 弯曲法线 / 镜面遮蔽 / SSIL：接触暗带、时域收敛、无重投影残影、色板反弹" },
  SamplerBudgetTest: { file: "Script_SamplerBudgetTest.mjs", timeoutMs: 40 * 60 * 1000,
    desc: "采样器预算：四档×gi 八轮正片，每个程序链接成功且片元、顶点、合计 sampler 均不超设备上限" },
  CsmTest: { file: "Script_CsmTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "级联阴影 / PCSS / 接触阴影：逐级图与分割 / 纹素吸附 / 级间重叠 / 节流排班 / 痤疮比例 / 三张调试图" },
  DeferredMaterialDisposeTest: { file: "Script_DeferredMaterialDisposeTest.mjs",
    desc: "换关延后释放旧材质（纯 Node）：拆场地时的 dispose 只记下不发事件、各材质子类都截得到、抛错/嵌套原型照样还原、Flush 跳过还在用的" },
  ShadowSkipTest: { file: "Script_ShadowSkipTest.mjs",
    desc: "阴影烘焙子树跳过（纯 Node）：登记根只在烘那一刻藏、烘完/抛错都还原、三方早退不翻位、幂等、与外层包装叠加" },
  BonePruneTest: { file: "Script_BonePruneTest.mjs",
    desc: "骨头子树遍历剪枝（纯 Node）：只剪整棵不可画的最上层骨头、矩阵照算、挂件当帧恢复、不碰别人藏的、摘下挂回自洽、只重扫变了的顶层子树" },
  PrepassSkipTest: { file: "Script_PrepassSkipTest.mjs",
    desc: "预通道藏出分类（纯 Node）：顶层子树增量重分类与整场重建逐个相同、只标变了的那棵、前景继承跟着结构走" },
  ShadowCasterBatchTest: { file: "Script_ShadowCasterBatchTest.mjs",
    desc: "阴影静态投影体合批（纯 Node）：只收稳定的叶子、烘焙那一刻换人并原样还原、任何变化当帧踢出、不改成员属性、关掉全还原、进关一次收满" },
  PrepassStaticBatchTest: { file: "Script_PrepassStaticBatchTest.mjs",
    desc: "预通道静态合批（纯 Node）：只收稳定的不透明叶子、按破口 × 地形融合分组、预通道那一刻换人且烘阴影时还原、速度历史照记、变化当帧踢出、Prime 一次收满" },
  MaterialUpgradeTest: { file: "Script_MaterialUpgradeTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "材质着色升级：视差位移随视角反号 / 距离淡出 / 微阴影压直射 / 细节法线淡入 / 布绒光与金属各向异性 / 皮肤散射红移 / 程序数稳态" },
  ExposureTest: { file: "Script_ExposureTest.mjs", timeoutMs: 30 * 60 * 1000,
    desc: "直方图自动曝光 / 镜头光晕 / 3D LUT 分级（中灰标定、适应曲线、LUT ≤ 1/255、开关不改默认机位亮度）" },
  TaauTest: { file: "Script_TaauTest.mjs", timeoutMs: 20 * 60 * 1000,
    desc: "TAAU 两组分辨率 / 斜边锯齿能量 / 速度靶消鬼影 / 运动模糊快门 / 散景 CoC 与枪不糊" },
  PerformanceTest: { file: "Script_PerformanceTest.mjs", timeoutMs: 30 * 60 * 1000, desc: "帧率/负载实测（对机器敏感）" },
  FrameProfileTest: { file: "Script_FrameProfileTest.mjs", timeoutMs: 30 * 60 * 1000, desc: "整帧 CPU/GPU 剖析消融（对机器敏感）" },
  GodRaysPerformanceTest: { file: "Script_GodRaysPerformanceTest.mjs", timeoutMs: 30 * 60 * 1000, desc: "体积光方向性性能回归（对机器敏感）" },
  DeathViewTest: { file: "Script_DeathViewTest.mjs", timeoutMs: 20 * 60 * 1000, desc: "阵亡镜头出图（人工审）" },
  RespawnShaderWarmTest: { file: "Script_RespawnShaderWarmTest.mjs", timeoutMs: 10 * 60 * 1000,
    desc: "换人那一帧不编着色器：进关预热覆盖全部人物模型号" },
  SavedGraphicsWarmTest: { file: "Script_SavedGraphicsWarmTest.mjs", timeoutMs: 10 * 60 * 1000,
    desc: "存档画质在着色器预热前生效：第一颗手榴弹炸三名日军不现编着色器" },
  // 2026-11-02 加了一次阶段跳转（整关重建 + 一轮预热），上限 10 → 15 分钟。
  WhiteboxShaderWarmTest: { file: "Script_WhiteboxShaderWarmTest.mjs", timeoutMs: 15 * 60 * 1000,
    desc: "第一关着色器预热编对那一份：预热不漏交、提交编译真被用上、进城后不现编；跳段不重编旧场地已有的、跳完不现编" },
  // 出图已按 URL 参数组分批（并入西郊机位后 45 张只建 19 次城），实测 ~6.5 分钟；
  // 上限从 30 分钟降到 15 分钟，保持与旧口径相同的 ~2.5 倍裕量。
  ShotTest: { file: "Script_ShotTest.mjs", args: ["_shots"], timeoutMs: 15 * 60 * 1000, desc: "逐关逐机位实拍出图（人工审）" },
};

export const browserTests = new Set([
  "LevelFlowChatBrowserTest",
  "LevelFlowBrowserTest",
  "LevelFlowDebugBrowserTest",
  "LevelFlowBeishaheBrowserTest",
  "LevelFlowTouchBrowserTest",
  "EncounterPlayBrowserTest",
  "TrenchExitBrowserTest",
  "EncounterLibraryBrowserTest",
  "EncounterWeaponStallBrowserTest",
  "EncounterInputBrowserTest",
  "EncounterWeaponPickupBrowserTest",
  "LiuWencaiEncounterBrowserTest", "NierEncounterBrowserTest",
  "VillageStealthPlayBrowserTest",
  "AdvancedToolsBrowserTest",
  "PropLibraryBrowserTest",
  "AssetStandardsBrowserTest",
  "ToolStudioParityBrowserTest",  "HairReferenceBrowserTest",
  "HairRangeBrowserTest",
  "HairCapBrowserTest",
  "NierBraidBrowserTest",
  "MixamoGroomBrowserTest",
  "BeardSkinBrowserTest",
  "NakajimaKi4ReleaseBrowserTest",
  "WeaponRangeStartupBrowserTest",
  "FallingSoilBrowserTest",
  "Type89MediumTankBrowserTest",
  "KawasakiType88BrowserTest",
  "ToolsHomeTest",
  "HistoryCodexBrowserTest",
  "PublishAssetsBrowserTest",
  "PublishMobileAssetsTest",
  "DevToolsIsolationTest",
  "MenuStartupTest",
  "BootPaperPbrTest",
  "TextureManagerBrowserTest",
  "FrameDebuggerTest",
  "AllyGaitBrowserTest",
  "AllyGaitMissionTest",
  "BreakableTreesBrowserTest",
  "DestructionRangeBrowserTest",
  "ParticleBrowserTest",
  "ParticleVolumeBrowserTest",
  "ParticleChannelsTest",
  "ParticleEditorControlsTest",
  "FlareEffectsBrowserTest",
  "ShadowBatchWarmBrowserTest",
  "ShadowCasterPartitionBrowserTest",
  "StaticInstanceCullingBrowserTest",
  "ShadowInstanceCullingBrowserTest",
  "FlareShadowInstancesBrowserTest",
  "FlareRenderBudgetBrowserTest",
  "FlareCameraBrowserTest",
  "FlareNightBrowserTest",
  "FlarePhotometryBrowserTest",
  "FlareOpticalScaleBrowserTest",
  "FlareGlareBrowserTest",
  "FlareLifecycleBrowserTest",
  "FlareBloomBrowserTest",
  "FlareSparkBrowserTest",
  "FlareTemporalResponseBrowserTest",
  "FlareTemporalResponse30BrowserTest",
  "FlareFlickerBrowserTest",
  "FlareWorldBrowserTest",
  "FlareShadowBrowserTest",
  "FlareShadowCoverageBrowserTest",
  "ParticleEditorTest",
  "FirstLevelDistantSmokeBrowserTest",
  "FirstLevelSkyGradeBrowserTest",
  "OpeningActorPerformanceBrowserTest", "OpeningClipsBrowserTest", "FirstLevelVoicePerspectiveTest",
  "OpeningHandbackBrowserTest", "OpeningLensBrowserTest", "FirstLevelOpeningCampaignTest",
  "OpeningHandbackBrowserTest", "FirstLevelOpeningCampaignTest", "OpeningStoryboardShotsTest",
  "FacialEditorBrowserTest",
  "FirstLevelFrontRouteBrowserTest",
  "FirstLevelLeaderGuideBrowserTest",
  "FirstLevelMissionTopologyBrowserTest",
  "FirstLevelMissionReturnBrowserTest",
  "MissionAreaGuardBrowserTest",
  "MuzzleFlashTest", "HeadshotTest",
  "SquadMarchCoverBrowserTest",
  "FirearmHandlingBrowserTest", "FirearmResponseBrowserTest",
  "CharacterSpeechBrowserTest",
  "SpeakerGestureClipsBrowserTest",
  "SpeakerGestureLayerBrowserTest",
  "FirstLevelCasualtyBrowserTest",
  "FirstLevelFrontPresenceTest",
  "FirstLevelRearDoorWalkTest",
  "FirstLevelTankProbeTest",
  "FirstLevelMachineGunTest",
  "EmplacementViewBrowserTest",
  "FirstLevelZhouExitBrowserTest",
  "FirstLevelAudioNodeBudgetTest",
  "AmbBedVariantBrowserTest",
  "FirstLevelMissionAftermathTest",
  "FirstLevelMissionPeopleCadenceTest",
  "FirstLevelSquadMarchTest",
  "SquadMarchNavigationTest",
  "EditorLauncherTest",
  "FirstLevelMissionFortificationsTest",
  "FirstLevelMissionMusicBrowserTest",
  "FirstLevelMidTest",
  "FirstLevelMissionStageJumpTest",
  "FirstLevelMissionStageContinueTest",
  "FirstLevelMissionStageRegroupTest",
  "FirstLevelMissionStageTailTest",
  "FirstLevelMissionPresentationTest",
  "FirstLevelMissionBrowserTest",
  "FirstLevelEnemyIdleProbe",
  "FirstLevelFrontBattleBrowserTest",
  "FirstLevelFrontBombFirstTest",
  "FirstLevelFrontCheckpoint04Test", "FirstLevelFrontCheckpoint05Test", "FirstLevelFrontCheckpoint05BombFirstTest",
  "FrontStoryboardShotsTest",
  "CarriagePropVelocityTest",
  "DraftCartEditorTest",
  "MotionVectorContractTest", "FpsRifleViewTest", "Type38_511BrowserTest", "HanYang173RBrowserTest", "HanYang173RDefaultTest", "ShunziCharacterBrowserTest", "DongguaCharacterBrowserTest", "SquadLeaderLuoCharacterBrowserTest", "TaniHisaoCharacterBrowserTest", "AzumaShiroCharacterBrowserTest", "NierCharacterBrowserTest", "ErYaCharacterBrowserTest", "YaowaCharacterBrowserTest", "OldGengCharacterBrowserTest", "LiuWencaiCharacterBrowserTest", "InterpreterCharacterBrowserTest", "TianSaoCharacterBrowserTest",
  "BrowserBundleTest",
  "FirstPersonSelfShadowTest",

  "CoverLeanBrowserTest", "MovementRangeTest",
  'FirstLevelP012AnimationTest',
  'FirstLevelP012TerrainBrowserTest',
  "TrainLibraryTest",
  'ProneCrawlTest', 'ActorLocomotionTest', 'BackRifleRunTest', 'RifleShoulderMarchTest', 'MeleeAnimationTest', 'DadaoSwingTest', 'FpsDadaoProjectionTest','GrenadeThrowTest', 'InfantryAnimationTest', 'DeathCollapseTest',
  "HitReactionBrowserTest", "NeckDeathBrowserTest", "JapaneseSoldierYiBrowserTest", "JapaneseSoldierCBrowserTest",
  "ActorBatchTest", "ActorCrowdTest", "ActorDepthTest", "ActorPoseTest", "AdsSightTest", "AiBehaviorTest",
  "AiCombatBrowserTest", "AiCloseRangeTest", "AllyCloseRangeTest", "AiEditorTest", "AiInitiativeBrowserTest", "AiAimedAtBrowserTest", "AiGrenadeEvadeBrowserTest", "EditorBlockoutMapTest", "EditorBlockoutBrowserTest", "EditorBlockoutFlyBrowserTest", "EditorBlockoutTouchBrowserTest", "EditorBlockoutPrevizRuntimeBrowserTest", "EditorBlockoutFirstLevel0105KeepInBrowserTest", "EditorBlockoutMapEditBrowserTest", "EditorBlockoutBlanketClothBrowserTest", "RifleSlingClothBrowserTest", "EditorBlockoutPlayBrowserTest", "FirstPersonLightingBrowserTest", "SceneEditorBrowserTest", "SceneFormalBrowserTest", "TimelineBrowserTest", "TimelineDirectorBrowserTest", "EnvironmentBrowserTest",
  "AudioTest", "AudioWiringTest", "BayonetTest", "BootPaperTest", "BootInteractionTest", "BootStallTest", "BootTest", "ColliderTest",
  "DamageTest", "DeathViewTest",
  "DressingProbeTest", "EastSuburbNavTest", "EditorTest", "WorldInfoEditorTest", "PlayerStateEditorTest", "FixedCenterAimTest", "FpsArmTest", "FpsSleeveTest", "FpsHandContactTest", "FpsReloadMechanicsTest", "FpsReloadClearanceTest", "HanYangReloadClearanceTest", "FpsGripEditorTest",
  "FrameProfileTest", "GeoTest", "GiTest", "GodRaysPerformanceTest", "GtaoTest", "GunFeelTest",
  "SamplerBudgetTest", "CharacterWoundsTest", "BloodEffectsTest", "BulletDecalPbrTest", "VehicleTracerTest",
  "BlastFeedbackTest", "HitDisorientationTest", "IncomingFireBrowserTest", "HudPromptBrowserTest", "WeaponPickupTest", "JieheTerrainTest", "JumpTest", "StanceTest", "MeleeQteTest", "MeleeKillBloodTest", "MeleeLabVariantsBrowserTest", "GoreRangeTest", "MenuTest", "DeathMenuTest",
  "ClusteredLightsTest", "MaterialUpgradeTest", "CommandRoomBrowserTest", "CommandRoomPublicationTest", "CommandRoomPreviewTest", "MenuPresentationTest", "AboutBrowserTest",
  "PerformanceTest", "PhysicsTest", "PostTest", "FilmGrainTest", "TerrainBlendTest", "TerrainTrailsTest", "TerrainTrailsBrowserTest", "VehicleTracksBrowserTest", "PostFrameGraphTest", "CsmTest", "SsrTest", "WaterTest", "AtmosphereTest", "VolumetricsTest", "ExposureTest", "TaauTest", "ProfilerTest", "PropInstancingTest",
  "PropPcgEditorTest",
  "TestSceneLightingTest", "RangeTest", "WeaponRangeTest", "ReticleCalibrationTest", "ShotTest", "SprintCrosshairTest", "SprintMeleeTest",
  "FirstPersonEmbodimentTest", "SprintViewmodelTest", "TargetInfoTest", "TrenchEditorTest", "VisibilityTest", "VoiceTest",
  "RespawnShaderWarmTest", "SavedGraphicsWarmTest", "WhiteboxShaderWarmTest",
  "FirstLevelWhiteboxBrowserTest",
  "FirstLevelP012DebugTest",
  "FirstLevelP012BrowserTest",
  "ExplosionRangeTest",
  "CraterSurfaceTest",
  "ShellImpactRangeBrowserTest",
  "BattleReactionRangeBrowserTest",
  "ClothRangeBrowserTest",
  "ClothBloodBrowserTest",
  "ClothBloodAsyncTest",
]);

export const tier0Fast = [
  "EncounterPlayTest",
  "CameraProfileTest",
  "EnvironmentProfileTest",
  "EncounterTankTest",
  "EncounterVariantsTest",
  "HairGroomTest",
  "TimelineTest",
  "TimelineDirectorTest",
  "FlareSurfaceTest",
  "FlareShadowBoundsTest",
  "FlareShadowInstancesTest",
  "DustFlowTest",
  "ShellImpactRangeTest",
  "BlastReactionTest",
  "BlastStunTest",
  "BlastKnockbackTest",
  "FpsElbowArcTest",
  "TextureImportTest",
  "BreakableTreesTest",
  "DestructionCoreTest",
  "FirstLevelPropDressingTest",
  "WardPropsTest",
  "FirstLevelVegetationTest",
  "FacialReviewTest",
  "CharacterSpeechTest",
  "SpeakerGestureTest",
  "FpsAnimationTest",
  "TextTest",
  "AiPerceptionTest",
  "AiCoverTest",
  "AiCrowdTest",
  "AiShootingTest",
  "AiTacticsTest",
  "AiBrainGraphTest",
  "TuningWriterTest",
  "FirstPersonGaitTest",
  "EditorBlockoutConfigTest",
  "SceneDocTest",
  "SceneCratersTest",
  "EnvSystemTest",
  "SceneEditModelTest",
  "SceneSaveTest",
  "SceneFormalTest",
  "EditorBlockoutSaveTest",
  "EditorBlockoutPrevizPlanTest",
  "XBotCharactersTest",
  "NpcLocomotion3CTest",
  "EditorBlockoutPlayPlanTest",
  "EditorBlockoutFirstLevel0105SceneTest",
  "EditorBlockoutFirstLevel0105KeyframesTest",
  "EditorBlockoutFirstLevel0105PrevizTest",
  "EditorBlockoutFirstLevel0610SceneTest",
  "EditorBlockoutFirstLevel0610KeyframesTest",
  "EditorBlockoutFirstLevel0610PrevizTest",
  "EditorBlockoutFirstLevel0107KeyframesTest",
  "EditorBlockoutFirstLevel0107PrevizTest",
  "EditorBlockoutMarkerRulesTest",
  "EditorBlockoutLayoutEditTest",
  "EditorBlockoutFirstLevel1218SceneTest",
  "EditorBlockoutFirstLevel1218KeyframesTest",
  "EditorBlockoutFirstLevel1218PrevizTest",
  "PrevizVillageClipsTest",
  "AutoQualityTest",
  "TextGatherCheck",
  "HistoryLedgerCheck",
  "BootPayloadTest",
  "TerrainLayersTest",
  "TerrainTrailRulesTest",
  "VehicleTracksTest",
  "TextureStandardsTest",
  "AssetStandardsTest",
  "AssetStandardsSaveTest",
  "SingleBlanketAssetTest",
  "BlanketClothTest",
  "RifleSlingClothTest",
  "ClothRangeTest",
  "ClothBloodTest",
  "ModelFacingTest",
  "KawasakiType88AssetTest",
  "AircraftGeometryTest",
  "NakajimaKi4AssetTest",
  "Type89MediumTankTest",
  "TestRunnerTest",
  "ModuleGraphTest",
  "HudPromptTest",
  "RiggedModelTest",
  "CharacterModelTest",
  "CharacterSurfaceTest",
  "CharacterHitboxMathTest",
  "NeckDeathTest",
  "BladeBloodTest",
  "HitReactionTest",
  "PlayerHitboxTest",
  "PlayerActorBlockTest",
  "NavRefreshSpreadTest",
  "TrenchExitTest",
  "CameraShakeTest",
  "FirstLevelBattleSoundTest",
  "AmbBedVariantTest",
  "BattleBedLayersTest",
  "FirstLevelAirRaidTest",
  "BombBallisticsTest",
  "CartCorpseBumpTest",
  "RoadPathTest",
  "WallPlanTest",
  "TrenchPlanTest", "TrenchSurfaceTest", "SandbagStandardTest",
  "FirstLevelVoiceTest",
  "FirstLevelSpaceTest",
  "FirstLevelFrontTopologyTest",
  "FirstLevelFrontTest",
  "FirstLevelCollectionCareTest",
  "FirstLevelGengFamilyTest",
  "FirstLevelSouthMouthTest",
  "FirstLevelStreetFightTest",
  "FirstLevelTankBrainTest",
  "FirstLevelFrontPressureTest",
  "SoldierComponentsTest",
  "SandboxRangesTest",
  "Type89MortarRangeTest",
  "RepoSizeGateTest",
  "FrameScheduleTest",
  "DebugApiTest",
  "DataSourcesTest",
  "DataJsonTest",
  "EncounterArchitectureTest",
  "DataRefsTest",
  "FirstLevelFrontCounterattackTest",
  "FirstLevelFrontPacingTest",
  "OpeningStoryboardsTest",
  "OpeningSetTest",
  "RelaxedGaitTest",
  "IjaAlertGaitTest",
  "RifleHoldRunTest",
  "AllyGaitTest",
];

export const tier0Browser = ["BootTest", "BootStallTest", "GeoTest"];

// 兼容旧入口：--tier=0 仍代表原来的完整 Tier 0。日常默认/--changed 使用 profile=quick。
export const tier0 = [...tier0Browser, ...tier0Fast];

export const tier2 = [
  "NakajimaKi4AoFieldTest",
  "NakajimaKi4ReleaseBrowserTest",
  "FpsReloadClearanceTest",
  "HanYangReloadClearanceTest",
  "OpeningActorPerformanceBrowserTest",
  "FrontStoryboardShotsTest",
  "OpeningClipsBrowserTest",
  "SpeakerGestureClipsBrowserTest",
  "SpeakerGestureLayerBrowserTest",
  "ShotTest",
  "GiTest",
  "PerformanceTest",
  "DeathViewTest",
  "FrameProfileTest",
  "ProfileCliTest",
  "GodRaysPerformanceTest",
];

export const domains = {
  firstPersonSelfShadow: { label: "第一人称自阴影", tests: ["FirstPersonSelfShadowTest", "FirstPersonLightingBrowserTest", "SamplerBudgetTest"] },
  hair: { label: "头发胡子测试场与角色头骨挂接", tests: ["HairGroomTest", "HairReferenceBrowserTest", "HairRangeBrowserTest", "HairCapBrowserTest", "NierBraidBrowserTest", "MixamoGroomBrowserTest", "BeardSkinBrowserTest", "SandboxRangesTest", "XBotCharactersTest", "ModuleGraphTest", "TextTest", "DataSourcesTest", "DataJsonTest", "MotionVectorContractTest"] },
  flareEffects:{label:'Signal and illumination flares',tests:['FlareTest','FlareSurfaceTest','FlareShadowBoundsTest','FlareShadowInstancesTest','FlareShadowInstancesBrowserTest','FlareRenderBudgetBrowserTest','FlareFlickerTest','FlareParticlesTest','FlareGlareTest','FlareGlareBrowserTest','FlareLifecycleBrowserTest','FlareBloomBrowserTest','FlareSparkBrowserTest','FlareFlickerBrowserTest','FlareEffectsBrowserTest','FlareCameraBrowserTest','FlareNightBrowserTest','FlarePhotometryBrowserTest','FlareOpticalScaleBrowserTest','FlareTemporalResponseBrowserTest','FlareTemporalResponse30BrowserTest','FlareWorldBrowserTest','FlareShadowBrowserTest','FlareShadowCoverageBrowserTest','ModuleGraphTest','ParticleEditorControlsTest']},
  type89MediumTank: {label:"Type89 optional articulated reference tank",tests:["Type89MediumTankTest","Type89MediumTankBrowserTest","ModelFacingTest","AssetStandardsTest","ModuleGraphTest"]},
  nakajimaKi4: { label: "Ki4 standalone reference aircraft", tests: ["NakajimaKi4AssetTest", "NakajimaKi4ReleaseAssetTest", "AssetStandardsTest"],tier2Tests:["NakajimaKi4AoFieldTest","NakajimaKi4ReleaseBrowserTest"] },
  kawasakiType88: { label: "八八式侦察机二型独立资产", tests: ["KawasakiType88AssetTest", "KawasakiType88BrowserTest", "ModelFacingTest", "AssetStandardsTest", "ModuleGraphTest"] },
  japaneseSoldierYi: { label: "日兵乙模型与动作", tests: ["XBotCharactersTest", "JapaneseSoldierYiBrowserTest"] },
  japaneseSoldierC: { label: "日军士兵C模型与动作", tests: ["XBotCharactersTest", "JapaneseSoldierCBrowserTest"] },
  rifleSling: { label: "背枪枪带布料模拟", tests: ["RifleSlingClothTest", "RifleSlingClothBrowserTest", "MotionVectorContractTest", "ModuleGraphTest"] },
  singleBlanket: { label: "Rigged thin cotton sheet", tests: ["SingleBlanketAssetTest", "BlanketClothTest", "EditorBlockoutBlanketClothBrowserTest", "TextureStandardsTest", "AssetStandardsTest"] },
  clothRange: { label: "独立布料测试场与双面吸血", tests: ["ClothRangeTest", "ClothBloodTest", "ClothBloodAsyncTest", "ClothRangeBrowserTest", "ClothBloodBrowserTest", "BlanketClothTest", "ModelFacingTest", "AssetStandardsTest", "MotionVectorContractTest", "ModuleGraphTest", "TextTest"] },
  historyCodex: {label:"Historical codex",tests:["HistoryCodexBrowserTest","HistoryLedgerCheck","MenuStartupTest","ModuleGraphTest","TextTest","TextureStandardsTest"]},
  levelFlow: { label: "第一关遭遇编排与试玩", tests: ["EncounterArchitectureTest", "EncounterPlayTest", "EncounterTankTest", "EncounterVariantsTest", "EncounterLibraryTest", "EncounterLibraryBrowserTest", "EncounterPlayBrowserTest", "EncounterWeaponStallBrowserTest", "EncounterInputBrowserTest", "EncounterWeaponPickupBrowserTest", "TimelineDirectorTest", "TimelineDirectorBrowserTest", "TrenchExitTest", "TrenchExitBrowserTest", "VillageStealthPlayTest", "VillageStealthPlayBrowserTest", "LevelFlowTest", "LevelFlowVillageTest", "LevelFlowBeishaheBrowserTest", "LevelFlowAmbushTest", "LevelFlowFrontDefenseTest", "LevelFlowCodexTest", "LevelFlowChatBrowserTest", "LevelFlowBrowserTest", "LevelFlowDebugBrowserTest", "LevelFlowTouchBrowserTest", "ModuleGraphTest"] },
  advancedTools: { label: "高级工具拆分：控制中心 / 独立工具宿主 / 拆分边界 / 线上剔除", tests: ["CameraProfileTest", "EnvironmentProfileTest", "AdvancedToolsTest", "AdvancedToolsBrowserTest", "PropLibraryBrowserTest", "AssetStandardsTest", "AssetStandardsSaveTest", "AssetStandardsBrowserTest", "DevToolsIsolationTest", "ToolsHomeTest", "ModuleGraphTest", "TextTest"], tier2Tests: ["ToolStudioParityBrowserTest"] },  graphicsProfile: { label: "画质档与白盒材质", tests: ["CameraProfileTest", "EnvironmentProfileTest", "GraphicsProfileTest", "WhiteboxMaterialTest", "WhiteboxShaderWarmTest", "SamplerBudgetTest"] },
  allyGait: {label:"First-level crouch and carry locomotion",tests:["AllyGaitTest","AllyGaitBrowserTest","ActorLocomotionTest","FirstLevelP012ActorTest","FirstLevelMissionTest","AllyGaitMissionTest","ModuleGraphTest"]},
  breakableTrees: {label:"Destructible tree scenery",tests:["BreakableTreesTest","BreakableTreesBrowserTest","ModelFacingTest","AssetStandardsTest"]},
  destruction: {label:"通用可破坏村庄（UE5 对齐核心 + Three/Rapier 适配 + 破坏测试场）",tests:["DestructionCoreTest","DestructionRangeBrowserTest","NavRefreshSpreadTest","SamplerBudgetTest","MotionVectorContractTest","ModuleGraphTest"]},
  firstLevelDressing: {label:"第一关道具换模型、碎砖瓦与植被",tests:["FirstLevelPropDressingTest","WardPropsTest","FirstLevelVegetationTest","FirstLevelWhiteboxBrowserTest","SamplerBudgetTest","MotionVectorContractTest","ModuleGraphTest"]},
  particles: {label:"Modular particles and agent API",tests:["TracerLifetimeTest","ParticleModulesTest","FallingSoilTest","FallingSoilBrowserTest","ParticleVolumeTest","ParticleVolumeBrowserTest","ParticleBrowserTest","ParticleChannelsTest","ParticleEditorControlsTest","ParticleEditorTest","FirstLevelSmokeOriginsTest"]},
  distantSmoke: {label:"First-level distant smoke composition",tests:["FirstLevelDistantSmokeTest","FirstLevelSmokeOriginsTest","FirstLevelDistantSmokeBrowserTest"]},
  skyGrade: {label:"第一关天空 / 调色 / 室内天光遮蔽 / 曝光锚点",tests:["FirstLevelSkyGradeTest","FirstLevelSkyGradeBrowserTest","ModuleGraphTest"]},
  openingStoryboards: {label:"01–03 storyboard reconstruction",tests:["OpeningStoryboardsTest","OpeningSetTest","OpeningClipsBrowserTest","OpeningActorPerformanceBrowserTest","OpeningFirstPersonTest","FirstLevelVoicePerspectiveTest","OpeningHandbackBrowserTest","FirstLevelOpeningCampaignTest","OpeningLensTest","OpeningLensBrowserTest","OpeningStoryboardShotsTest"]},
  facialEditor: {label:"人物面部可视化编辑器",tests:["FacialReviewTest","FacialEditorBrowserTest","ModuleGraphTest"]},
  missionGuide: {label:"Physical mission leader and HUD",tests:["FirstLevelLeaderGuideTest","FirstLevelLeaderGuideBrowserTest","FirstLevelMissionTest","FirstLevelMissionBrowserTest"]},
  characterSpeech: {label:"说话人面部对白",tests:["CharacterSpeechTest","CharacterSpeechBrowserTest","SpeakerGestureTest","SpeakerGestureClipsBrowserTest","SpeakerGestureLayerBrowserTest"]},
  motionVector: {label:'统一运动矢量接入契约',tests:['MotionVectorContractTest']},
  shunziCharacter: {label:'顺子 V6 外观与动作预览',tests:['XBotCharactersTest','ShunziCharacterBrowserTest']},
  dongguaCharacter: {label:'冬瓜战损外观与腰部蒙皮',tests:['XBotCharactersTest','DongguaCharacterBrowserTest']},
  luoCharacter: {label:'罗班长战损外观与腕部蒙皮',tests:['XBotCharactersTest','SquadLeaderLuoCharacterBrowserTest','CharacterModelTest','CharacterSpeechTest']},
  taniHisaoCharacter: {label:'谷寿夫 V4 外观与动作',tests:['XBotCharactersTest','TaniHisaoCharacterBrowserTest']},
  azumaShiroCharacter: {label:'东史郎 V12 外观与动作',tests:['XBotCharactersTest','AzumaShiroCharacterBrowserTest','ModelFacingTest']},
  nierCharacter: {label:'妮儿 Dirty V4 外观与骨架',tests:['XBotCharactersTest','NierCharacterBrowserTest','NierEncounterBrowserTest']},
    eryaCharacter: {label:'二丫脏旧版外观与骨架',tests:['XBotCharactersTest','ErYaCharacterBrowserTest','ModelFacingTest','EditorBlockoutFirstLevel1218KeyframesTest','EditorBlockoutFirstLevel1218PrevizTest']},
  oldGengCharacter: {label:'老耿 V10 外观与动作',tests:['XBotCharactersTest','OldGengCharacterBrowserTest','ModelFacingTest']},
  yaowaCharacter: {label:'幺娃V6外观与动作',tests:['XBotCharactersTest','YaowaCharacterBrowserTest']},
  liuWencaiCharacter: {label:'刘文财 Dirty V1 外观与动作',tests:['XBotCharactersTest','LiuWencaiCharacterBrowserTest','LiuWencaiEncounterBrowserTest']},
  interpreterCharacter: {label:'翻译 V6 外观与动作',tests:['XBotCharactersTest','InterpreterCharacterBrowserTest','ModelFacingTest','MotionVectorContractTest']},
  tianSaoCharacter: {label:'田嫂 V7 外观与动作',tests:['XBotCharactersTest','TianSaoCharacterBrowserTest','ModelFacingTest','MotionVectorContractTest']},
  propVelocity: {label:'近景刚体道具速度与移动清晰度',tests:['CarriagePropVelocityTest','DraftCartEditorTest']},
  railBridgeModel: {label:'退役钢桁架铁路桥模型自检（不在第一关里）',tests:['RailBridgeTest']},
  beishaheBridge: {label:'北沙河独立史料复原桥资产（不改变剧情）',tests:['BeishaheBridgeTest']},
  squadMarch: {label:"通用小队行进",tests:["SquadMarchCoverTest","SquadMarchCoverBrowserTest","SquadMarchTest","SquadSplinePcgTest","LitterGaitTest","SquadMarchAiTest","SquadMarchNavigationTest","FirstLevelSquadMarchTest","EditorLauncherTest"]},
  firstLevelTail: {label:"第一关降压段至结尾定向续接",tests:["FirstLevelMissionStageRegroupTest","FirstLevelMissionStageTailTest"]},
  firstLevel: {label:'新版第一关完整任务',tests:['SandbagStandardTest','FirstLevelWhiteboxVillageTest','FirstLevelWhiteboxTerrainTest','FirstLevelWhiteboxTransferTest','FirstLevelRearSpaceTest','FirstLevelRearTopologyTest','FirstLevelFrontTopologyTest','FirstLevelEndTest','FirstLevelFarBankTest','PontoonBridgeTest','Type89DamageTest','FirstLevelTankBrainTest','FirstLevelTankProbeTest','FirstLevelFrontRouteBrowserTest','FirstLevelMissionTopologyTest','FirstLevelMissionTopologyBrowserTest','FirstLevelSpaceTest','MissionReturnTest','FirstLevelMissionReturnBrowserTest','MissionAreaGuardTest','MissionAreaGuardBrowserTest','FirstLevelCasualtyBrowserTest','FirstLevelMissionTest','LitterGaitTest','MissionGatesTest','FirstLevelVoiceTest','FirstLevelVoiceAudioTest','FirstLevelFrontPresenceTest','FirstLevelMachineGunTest','FirstLevelZhouExitBrowserTest','FirstLevelMissionAftermathTest','FirstLevelMissionPeopleCadenceTest','FirstLevelMissionFortificationsTest','FirstLevelMissionBrowserTest','FirstLevelMissionStageJumpTest','FirstLevelMissionStageContinueTest','FirstLevelMissionPresentationTest','FirstLevelMidTest','CartCorpseBumpTest','FirstLevelFrontTest','FirstLevelCollectionCareTest','FirstLevelFrontPressureTest','FirstLevelFrontCounterattackTest','FirstLevelFrontPacingTest','FirstLevelEnemyIdleProbe','FirstLevelFrontBattleBrowserTest','FirstLevelFrontBombFirstTest','FirstLevelFrontCheckpoint04Test','FirstLevelFrontCheckpoint05Test','FirstLevelFrontCheckpoint05BombFirstTest','FirstLevelRearDoorWalkTest']},
  text: { label: "玩家文本 / 数值表（数据驱动闸门）", tests: ["TextTest", "TextGatherCheck"] },
  animation: { label: '独立动画资产验收', tests: ['ProneCrawlTest','ActorLocomotionTest','BackRifleRunTest','RelaxedGaitTest','IjaAlertGaitTest','RifleHoldRunTest','RifleShoulderMarchTest','MeleeAnimationTest','DadaoSwingTest','GrenadeThrowTest','InfantryAnimationTest','DeathCollapseTest','HitReactionTest','HitReactionBrowserTest'] },
  explosives: { label: "爆炸白盒与通用地形形变/返掷/炮击扬尘测试场/人物战场反应测试场", tests: ["ExplosionRulesTest", "SceneCratersTest", "DustFlowTest", "ExplosionRangeTest", "CraterSurfaceTest", "ShellImpactRangeTest", "ShellImpactRangeBrowserTest", "BlastReactionTest", "BlastStunTest", "BlastKnockbackTest", "BattleReactionRangeBrowserTest"] },
  // 测试场插件（Script_SandboxRanges）、玩法时钟、开机路由：改了就把九个测试场的入口各开一遍。
  sandboxRanges: { label: "测试场登记表 / 插件 / 玩法时钟 / 开机路由", tests: ["SandboxRangesTest", "Type89MortarRangeTest", "MovementRangeTest", "WeaponRangeTest", "WeaponRangeStartupBrowserTest", "RangeTest", "ExplosionRangeTest", "DestructionRangeBrowserTest", "MeleeQteTest", "MeleeLabVariantsBrowserTest", "GoreRangeTest", "ShellImpactRangeBrowserTest", "BattleReactionRangeBrowserTest", "ClothRangeBrowserTest", "MenuStartupTest", "BrowserBundleTest"] },
  // 大文件直接进 Git（没开 LFS）：改到模型 / 贴图 / 音视频就量一遍体积。
  repoSize: { label: "仓库体积闸门（GitHub 单文件上限）", tests: ["RepoSizeGateTest"] },
  terrain: {
    label: "高度图/地形（共享底座，下游成串跑）",
    tests: ["HeightmapVerify", "JieheTerrainTest", "TengxianLayoutTest", "TengxianZoneTest", "RoadPathTest", "FirstLevelWhiteboxTest", "FirstLevelWhiteboxSurfaceTest", "FirstLevelWhiteboxBrowserTest", "FirstLevelP012LayoutTest", "FirstLevelP012TerrainTest", "TerrainLayersTest", "FirstLevelP012TerrainBrowserTest", "FirstLevelP012FlowTest", "FirstLevelP012RuntimeTest", "FirstLevelP012ActorTest", "FirstLevelP012VisibilityTest", "FirstLevelP012BrowserTest", "WallPlanTest", "TrenchPlanTest", "TrenchSurfaceTest", "PhysicsTest", "JumpTest", "TerrainTrailRulesTest", "TerrainTrailsTest", "TerrainTrailsBrowserTest", "VehicleTracksTest", "VehicleTracksBrowserTest"],
  },
  physics: {
    label: "物理/移动/破坏（共享底座，下游成串跑）",
    tests: ["MovementRangeTest", "PhysicsTest", "ColliderTest", "JumpTest", "PlayerActorBlockTest", "NavRefreshSpreadTest", "TrenchExitTest", "TrenchExitBrowserTest"],
  },
  combat: {
    label: "武器/伤害/枪感/瞄准（共享底座，碰弹道或输入要跑全串）",
    tier2Tests:["FpsReloadClearanceTest","HanYangReloadClearanceTest"],
    tests: ["BlastFeedbackTest", "MuzzleFlashTest", "HeadshotTest", "FirearmHandlingTest", "FirearmActionsTest", "FirearmHandlingBrowserTest", "FirearmResponseBrowserTest", "HitDisorientationTest", "CoverLeanTest", "CoverLeanBrowserTest", "StanceTest", "DamageTest", "GunFeelTest", "FixedCenterAimTest", "ReticleCalibrationTest", "SprintCrosshairTest",
      "FirstPersonEmbodimentTest", "AdsSightTest", "SprintViewmodelTest", "FpsArmTest", "FpsRifleViewTest", "FpsGripCorrectiveAssetTest", "FpsHandSkinWeightsTest", "FpsForearmTaperTest", "FpsWristNormalSeamTest", "FpsNailRepairTest", "FpsHandSelfContactTest", "FpsHandLeftSelfContactTest", "FpsHandPoseTest", "FpsSleeveTest", "FpsHandAnatomyTest", "FpsHandContactTest", "FpsElbowArcTest", "FpsReloadMechanicsTest", "FpsGripEditorTest", "FpsAnimationTest", "FpsDadaoProjectionTest", "SprintMeleeTest", "BayonetTest", "RangeTest", "WeaponRangeTest", "WeaponRangeStartupBrowserTest", "WeaponPickupTest", "MeleeQteTest", "MeleeKillBloodTest", "BladeBloodTest", "BladeBloodBrowserTest", "GoreRangeTest", "MeleeCombatTest", "MeleeAnimationTest",
      "CharacterModelTest", "CharacterHitboxMathTest", "NeckDeathTest", "NeckDeathBrowserTest", "AssetStandardsTest", "Type38_511AssetTest", "Type38_511BrowserTest", "HanYang173RAssetTest", "HanYang173RBrowserTest", "HanYang173RDefaultTest", "ModelFacingTest",
      // 受击物理反应挂在 TakeHit/Kill/Actor.Update 上：碰伤害口径、人物动画、死亡的改动连着它们一起跑。
      "HitReactionTest", "HitReactionBrowserTest",
      // 玩家自己的命中几何（AI 打玩家的部位由它判）与通用震屏（爆炸/近失/中弹/落地/扫射/扑沟）：
      // 两条都是纯 Node 毫秒级，碰伤害口径或相机的改动连着跑。
      "PlayerHitboxTest", "CameraShakeTest",
      // 射击模型叠在 COMBAT.aiAccuracyBase 那条链上（暴露曲线 × 误差曲线），
      // 碰伤害口径的改动要连着它一起跑（纯 Node 毫秒级）。
      "AiShootingTest", "AiCloseRangeTest", "AllyCloseRangeTest", "IncomingFireBrowserTest",
      // 负重会封掉开火/开镜/冲刺三条（Player 的 carrySpeedScale + TryFire 的闸），
      // 碰这三样的改动要连着枪感串一起跑，所以它同时挂在 combat 与 interact 两个域。
      "CarryTest",
      // 架设机枪把左键整条接管过去（TryFire 的第一道闸）、还借 MarchBullet 打弹道，
      // 所以它同样同时挂在 combat 与 interact 两个域。
      "EmplacementTest", "EmplacementViewBrowserTest", "FirstLevelMissionTest",
      // 日机扫射自己算一条伤害链（打倒 NPC、打倒玩家），不走 MarchBullet 也不走 Blast，
      // 所以碰伤害口径的改动要连着它一起跑（毫秒级，白搭一条不亏）。
      "AircraftStrafeTest", "AircraftGeometryTest",
      // 断肢挂在 TakeHit/Kill 上（还会把未致死的近炸抬成致死），碰伤害口径就要跑它。
      "DismembermentTest"],
  },
  // 机枪位与 Script_Ai 共用「一个战位只填一个人」那道闸（soldier.emplacementId），
  // 所以碰 AI 的改动要连着 EmplacementTest 一起跑（毫秒级，白搭一条不亏）。
  // 照明弹归这里而不是归 combat：它一发子弹都不打，改的是 SIGHT_BY_STANCE 那条
  // **发现距离**——碰 Script_Ai 的改动最容易悄悄把倍率那条读点绕过去
  // （FlareTest 有一条专门扫源码数裸读次数）。
  ai: {
    label: "AI 与战场内容预算",
    // 具名同伴（罗班长、幺娃…）是从 nra 名额里出的人，goal 直接写进 AiDirector，
    // 所以碰 AI 或撒兵的改动要连着 MissionHooksTest 一起跑。
    // 第一关敌军探针（30 min 真实驾驶）只登记在 firstLevel 域：改 Script_Ai 的包跑 ai 域时带纯 Node 的
    // FirstLevelFrontPressureTest 就够了（2026-09-24 审查）。
    tests: ["AiBehaviorTest", "SoldierComponentsTest", "NpcLocomotion3CTest", "AiBrainGraphTest", "AiEditorTest", "AiCombatBrowserTest", "AiCloseRangeTest", "AllyCloseRangeTest", "AiInitiativeBrowserTest", "AiAimedAtBrowserTest", "AiGrenadeEvadeBrowserTest", "AiPerceptionTest", "AiCoverTest", "AiCrowdTest", "AiShootingTest", "AiTacticsTest", "FirstLevelFrontPressureTest", "FirstLevelRearDoorWalkTest",
      "VisibilityTest", "ActorCrowdTest", "EmplacementTest", "FlareTest", "MissionHooksTest", "MissionSetpiecesTest",
      "FirstLevelP012OpeningTest", "FirstLevelP012FamilyTest", "FirstLevelP012RestingTest", "FirstLevelP012AnimationTest", "FirstLevelP012MarchTest", "FirstLevelP012TrainColumnTest", "FirstLevelP012ArrivalTest", "FirstLevelP012VillageLifeTest", "FirstLevelP012CastTest"],
  },
  hud: {
    label: "HUD/交互提示/目标识别",
    // 报码纸是 HUD 面板，改 Script_Hud 要连着它一起跑（TelegraphTest 有一段扫 HUD 源码）。
    tests: ["IncomingFireBrowserTest", "MeleeKillBloodTest", "HudPromptTest", "HudPromptBrowserTest", "FirstLevelWhiteboxTest", "FirstLevelWhiteboxBrowserTest", "FirstLevelP012BinocularsTest", "TargetInfoTest", "TelegraphTest"],
  },
  interact: {
    label: "交互框架/负重/架设机枪/发报（担架·搬运·救护交互点·机枪位·电键）",
    // 发报的两个点（电键 tap / 接头 hold）是拿真的 InteractSystem 跑的，
    // 所以碰交互框架的改动要连着它一起跑。
    // 脚本检查点（倒带）改的是玩家状态的还原，与负重/机枪位共用同一批状态，
    // 所以也挂在这个域下。
    tests: ["CarryTest", "EmplacementTest", "EmplacementViewBrowserTest", "HudPromptTest", "HudPromptBrowserTest", "WeaponPickupTest", "TelegraphTest", "MissionHooksTest", "MissionSetpiecesTest"],
  },
  audio: { label: "音效/音乐/环境声", tests: ["BlastFeedbackTest","FirstLevelVoicePerspectiveTest","FirstLevelMissionMusicTest", "FirstLevelBattleSoundTest", "AmbBedVariantTest", "BattleBedLayersTest", "AmbBedVariantBrowserTest", "FirstLevelAirRaidTest", "BombBallisticsTest", "FirstLevelMissionMusicBrowserTest", "AudioTest", "AudioWiringTest", "FirstLevelAudioNodeBudgetTest"] },
  voice: { label: "语音", tests: ["VoiceTest"] },
  menu: { label: "主菜单/加载画面", tests: ["MenuStartupTest", "ToolsHomeTest", "AboutBrowserTest", "FirstLevelP012DebugTest", "MenuTest", "CommandRoomBrowserTest", "CommandRoomPublicationTest", "CommandRoomPreviewTest", "MenuPresentationTest", "DeathMenuTest", "PlayerDeathTest", "BootPaperTest", "BootPaperPbrTest", "BootInteractionTest"] },
  editor: { label: "第一人称检查/PCG/资产规范/构件库", tests: ["DevToolsIsolationTest", "WorldInfoEditorTest", "PlayerStateEditorTest", "AiEditorTest", "TuningWriterTest", "MissionGatesTest", "EditorBlockoutConfigTest", "SceneDocTest", "SceneEditModelTest", "SceneSaveTest", "SceneFormalTest", "SceneEditorBrowserTest", "SceneFormalBrowserTest", "EnvSystemTest", "EnvironmentBrowserTest", "EditorBlockoutSaveTest", "EditorBlockoutPrevizPlanTest", "XBotCharactersTest", "NpcLocomotion3CTest", "EditorBlockoutFirstLevel0105SceneTest", "EditorBlockoutFirstLevel0105KeyframesTest", "EditorBlockoutFirstLevel0105PrevizTest", "EditorBlockoutFirstLevel0610SceneTest", "EditorBlockoutFirstLevel0610KeyframesTest", "EditorBlockoutFirstLevel0610PrevizTest", "EditorBlockoutFirstLevel0107KeyframesTest", "EditorBlockoutFirstLevel0107PrevizTest", "EditorBlockoutMarkerRulesTest", "EditorBlockoutLayoutEditTest", "EditorBlockoutFirstLevel1218SceneTest", "EditorBlockoutFirstLevel1218KeyframesTest", "EditorBlockoutFirstLevel1218PrevizTest", "PrevizVillageClipsTest", "EditorBlockoutMapTest", "EditorBlockoutBrowserTest", "EditorBlockoutFlyBrowserTest", "EditorBlockoutTouchBrowserTest", "EditorBlockoutPrevizRuntimeBrowserTest", "EditorBlockoutFirstLevel0105KeepInBrowserTest", "EditorBlockoutMapEditBrowserTest", "BlanketClothTest", "EditorBlockoutBlanketClothBrowserTest", "EditorBlockoutPlayPlanTest", "EditorBlockoutPlayBrowserTest", "AssetStandardsTest", "EditorTest", "FpsGripEditorTest", "PropPcgTest", "PropPcgEditorTest", "TrenchEditorTest", "WestDistrictCoverageTest", "WestSuburbBlocksTest", "CharacterModelTest"] },
  cutscene: {
    label: "过场/Timeline/剧本派发/车厢生活动作",
    // LEVEL_CUES 的构建在 Script_Story 与组装层里，碰剧本的改动要连着 MissionHooksTest 一起跑（毫秒级）。
    tests: ["FirstLevelP012ShellShotTest", "TimelineTest", "TimelineBrowserTest", "TimelineDirectorTest", "TimelineDirectorBrowserTest", "ActorPoseTest", "MissionHooksTest", "MissionSetpiecesTest"],
  },
  render: {
    label: "渲染与合批自动契约",
    // 照明弹的灯走 LightRig 的火光池、烟走 VfxSystem 的烟源池，两处都加了新口子
    //（UpdateFire / MoveSmokeSource），所以碰灯光或粒子的改动也要连着 FlareTest 跑。
    // 换人 / 某个人物模型号第一次进画面不许现编着色器：碰人物材质、着色器预热或
    // 远景人群层的改动要连着 RespawnShaderWarmTest 一起跑（真浏览器，约两分钟）。
    // 开机顺序（存档画质何时套上）与关卡预热的改动连着 SavedGraphicsWarmTest 跑（约一分半）；
    // 第一关开机预热编对没有，看 WhiteboxShaderWarmTest（约一分半，high 档）。
    tests: ["CameraProfileTest", "EnvironmentProfileTest", "FirstPersonLightingBrowserTest", "MuzzleFlashTest", "CharacterSurfaceTest", "CharacterWoundsTest", "BloodEffectsTest", "BulletDecalPbrTest", "VehicleTracerTest", "TestSceneLightingTest", "PostTest", "FilmGrainTest", "AutoQualityTest", "TerrainBlendTest", "TerrainTrailsTest", "PostFrameGraphTest", "GtaoTest", "CsmTest", "DeferredMaterialDisposeTest", "ShadowSkipTest","BonePruneTest", "PrepassSkipTest", "ShadowCasterBatchTest", "ShadowBatchWarmBrowserTest", "ShadowCasterPartitionBrowserTest", "StaticInstanceCullingTest", "StaticInstanceCullingBrowserTest", "ShadowInstanceCullingTest", "ShadowInstanceCullingBrowserTest", "PrepassStaticBatchTest", "MaterialUpgradeTest", "SamplerBudgetTest", "SsrTest", "WaterTest", "ClusteredLightsTest", "AtmosphereTest", "VolumetricsTest", "ExposureTest", "TaauTest", "ActorDepthTest", "ActorBatchTest", "ActorCrowdTest", "PropInstancingTest", "PropPcgTest", "ProfilerTest", "ProfilerRecordingTest", "FrameDebuggerTest", "ExternalPropAssetTest", "TownDressingTest", "EastSuburbBlocksTest", "EastSuburbNavTest", "WestDistrictCoverageTest", "WestSuburbBlocksTest", "WestStationTest", "DressingProbeTest", "FlareTest", "RespawnShaderWarmTest", "SavedGraphicsWarmTest", "WhiteboxShaderWarmTest"],
    tier2Tests: ["GiTest", "DeathViewTest", "ShotTest"],
  },
  perf: {
    label: "性能红线实测（仅提示 Tier 2，不自动跑）",
    tests: [],
    tier2Tests: ["PerformanceTest", "FrameProfileTest", "GodRaysPerformanceTest", "ProfileCliTest"],
  },
  dataRules: {
    label: "数据规矩：来源表、数据模块只放数据、数据引用",
    tests: ["DataSourcesTest", "DataJsonTest", "EncounterArchitectureTest", "DataRefsTest"],
  },
  infra: {
    label: "测试入口/本地服务基础设施",
    tests: ["TestRunnerTest", "ModuleGraphTest", "BrowserBundleTest", "FrameScheduleTest", "DebugApiTest"],
  },
  trainAssets: {
    label: "参考火车资产与构件库接入",
    tests: ["TrainLibraryTest", "ExternalPropAssetTest", "AssetStandardsTest"],
  },
  // 贴图资产规范（docs/Data_TextureAssetStandard.md）：清单、烘焙脚本 / 预设 / 记录、关卡按需集。
  // 四项都是纯 Node 毫秒级；贴图本身的改动另由 render 域与 prepush 的 BootTest / BootStallTest 兜。
  textureAssets: {
    label: "贴图资产规范与烘焙",
    tests: ["StrictTexturesTest", "PublishCacheSnapshotTest", "PublishAssetPathsTest", "PublishAssetsTest", "PublishAssetsBrowserTest", "PublishMobileAssetsTest", "EmbeddedTextureTest", "TextureStandardsTest", "TextureImportTest", "TextureManagerBrowserTest", "TerrainLayersTest", "BootPayloadTest", "AssetStandardsTest"],
  },
};

const changedDomainRules = [
  { domain: "levelFlow", pattern: /LevelFlow|EncounterCodex|EncounterPlay|EncounterTank|EncounterArtillery|EncounterVariants|EncounterFarmland|BeishaheDem|BeishaheGeography|SceneInherit|VillageStealthPlay|FirstLevelEncounter|FirstLevelMerged|FirstLevelCampaign|FirstLevelOpeningTimeline|TimelineAsset|TimelineActions|TimelineBindings|TimelineDirector|FirstLevelDongguaDragIntro|FirstLevelBridgeDemolition|FirstLevelEndingNightMarch|FirstLevelOpeningCampaign|FirstLevelSquadSpline|ArchivedP012Split|SceneSurface/ },
  { domain: "advancedTools", pattern: /AssetStandards|AssetPipeline|AdvancedTools|DevToolsSplit|Tool_Studio|ToolStudio|ControlCenter|Script_PublishPrune|Script_PublishScope|Script_StampImportMaps|Script_BuildBrowserBundle/ },  {domain:'oldGengCharacter',pattern:/OldGeng/i},
  {domain:'yaowaCharacter',pattern:/Yaowa/i},
  {domain:'liuWencaiCharacter',pattern:/LiuWencai/i},
    {domain:'interpreterCharacter',pattern:/Model_Interpreter|Data_Interpreter|Script_BuildInterpreter|Script_BakeInterpreterContacts|Animation_Interpreter|Script_InterpreterCharacterBrowserTest/i},
  {domain:'tianSaoCharacter',pattern:/TianSao/i},
  {domain:'taniHisaoCharacter',pattern:/TaniHisao/i},
  {domain:'azumaShiroCharacter',pattern:/AzumaShiro/i},
  {domain:'nierCharacter',pattern:/Nier/i},
    {domain:'eryaCharacter',pattern:/ErYa/},
  {domain:'shunziCharacter',pattern:/Shunzi/i},
  {domain:'dongguaCharacter',pattern:/Donggua/i},
  {domain:'particles',pattern:/FallingSoil/},
  {domain:'flareEffects',pattern:/Flare(?:Visual|Optics|Particles|Glare|Lifecycle|Bloom|Spark|OpticalScale|Flicker|Photometry|TemporalResponse|Camera|Night|Field|RenderBudget|Shadow(?:Coverage|Bounds|Instances)?|Surface|World|Track|Effects|Test|\.mjs)|Tuning_Flare/},
  {domain:'combat',pattern:/HanYang173R/},
  {domain:'combat',pattern:/Type38_511/},
  {domain:"type89MediumTank",pattern:/Type89|Data_VehicleAssets|Script_PropLibrary/},
  {domain:"menu",pattern:/ToolsHome|Icon_TabSeal/},
  {domain:"combat",pattern:/FirstPersonGait/},
  {domain:"ai",pattern:/NpcLocomotion3C/},
  {domain:"editor",pattern:/NpcLocomotion3C/},
  // The full-body player shadow follows the first-person body and participates
  // in shadow rendering; changing it requires both domain suites.
  {domain:"combat",pattern:/Script_FirstPersonShadow\.mjs$/},
  {domain:"render",pattern:/Script_FirstPersonShadow\.mjs$/},
  // 第一人称取光：眼睛处取阳光（自阴影补丁）+ 本地反射图，改了要跑它的浏览器闸门
  {domain:"render",pattern:/FirstPersonReflectionProbe|FirstPersonLighting/},
  {domain:"firstPersonSelfShadow",pattern:/FirstPersonSelfShadow|FirstPersonLighting|Script_Tuning_GameGraphics/},
  { domain: "nakajimaKi4", pattern: /NakajimaKi4/ },
  { domain: "kawasakiType88", pattern: /KawasakiType88/ },
  { domain: "editor", pattern: /(?:Data_ToolsHome|Script_ToolsHomeField)\.mjs/ },
  { domain: "menu", pattern: /Icon_TabSeal(?:16|32|180)\.png/ },
  { domain: "combat", pattern: /Script_FirstPersonGait\.mjs/ },
  { domain: "japaneseSoldierYi", pattern: /JapaneseSoldierYi/ },
  { domain: "japaneseSoldierC", pattern: /JapaneseSoldierC/ },
  { domain: "singleBlanket", pattern: /SingleBlanket|BlanketCloth|EditorBlockoutBlanket/ },
  { domain: "rifleSling", pattern: /RifleSling|HempRifleSling|RelaxedGait|FirstLevelP012BackRifle|BackRifleRun/ },
  { domain: "clothRange", pattern: /ClothRange|ClothLab|ClothSample|ClothBlood|DongguaQuilt|DoorCurtain|SichuanBanner/ },
  { domain: "hair", pattern: /(?:Hair\/|(?:Script|Data)(?:_Tuning|_Text)?_Hair)/ },
  { domain: "combat", pattern: /FpsGripCorrective|FpsHandSkinWeights|FpsForearmTaper|FpsWristNormalSeam|FpsHandSelfContact|FpsHandPose|HanYangReloadClearance|FpsZbContactGeometry|FpsElbowArc|Script_RiggedModel\.mjs/ },
  {domain:"historyCodex",pattern:/HistoryCodex|HistoryBook|HistoryConscription|HistoryLedger|page-flip|Texture\/Menu\/History\//},
  { domain: "combat", pattern: /AircraftGeometry|OptimizeKi21|OptimizeKi30|Model_MitsubishiKi(21Ia|30)/ },
  {domain:"textureAssets",pattern:/(?:AssetPublish|BuildPublishAssets|ValidatePublishAssets|StrictTexture|PublicationUrls|PublishCache|PublishAssets|PublishAssetPaths|PublishPathRules|PublishMobileAssets|AstcEncoder|MobileAssetRuntime|TextureImports|ModelImports)/},
  {domain: "menu", pattern: /(?:StartupRouting|MenuStartup|Script_Entry|GameGraphics|CameraLens|About)/},
  {domain: "textureAssets", pattern: /EmbeddedTexture/},
  {domain:"particles",pattern:/Script_Particle|Data_ParticleSmoke|Data_ParticleVolume|Data_Tuning_Particles|Script_Vfx|Script_EditorVfx|Script_EditorParticleInspector|\/Volume\//},
  { domain: "menu", pattern: /TextureBake|Script_Main\.mjs|Script_Materials\.mjs/ },
  { domain: "menu", pattern: /CommandRoom/ },
  { domain: "editor", pattern: /(?:Script|Data)_DevTools(?:Stub)?\.mjs|Script_SettingsHost\.mjs|Script_PlayerSettings\.mjs|Script_UiWidgets\.mjs/ },
  { domain: "menu", pattern: /Data_DevTools(?:Stub)?\.mjs|Script_SettingsHost\.mjs|Script_PlayerSettings\.mjs|Script_UiWidgets\.mjs/ },
  { domain: "textureAssets", pattern: /CommandRoom/ },
  {domain:"textureAssets",pattern:/TextureImport|TextureManager|EditorTextures/},
  { domain: "graphicsProfile", pattern: /CameraProfile|EnvironmentProfile|EyelidMask|GraphicsProfile|Tuning_Graphics|WhiteboxMaterial|WhiteboxGrid|PlayerSettings|Script_Post\.mjs|Script_Main\.mjs/ },
  // 贴图资产规范：Texture/ 下任何文件、清单、通用烘焙脚本与预设、烘焙记录、关卡按需集。
  {domain:"textureAssets",pattern:/\/Texture\/|Data_TextureManifest|Script_BakePbrTexture|Data_TextureBakePresets|\/TextureBakes\/|Script_TextureStandards|Data_LevelTextureSets|Script_LevelTextureSets/},
  {domain:"allyGait",pattern:/AllyGait|Script_FirstLevelP012CastAppearance/},
  {domain:"firstLevel",pattern:/Cigarette/},
  {domain:"firstLevel",pattern:/SandbagStandard/},
  {domain:"openingStoryboards",pattern:/SandbagStandard/},
  {domain:"propVelocity",pattern:/Cigarette|FirstLevelCollection|CollectionCare/},
  // 06 集结处救护动作（docs/Data_CollectionCare20260927.md）：动作库、烘焙脚本与播放层的文件名里没有 FirstLevel。
  {domain:"firstLevel",pattern:/CollectionCare/},
  {domain:"breakableTrees",pattern:/BreakableTree|Script_Combat|Script_FirstLevelWhiteboxField/},
  // 第一关道具换模型 / 碎砖瓦 / 植被（docs/Data_FirstLevelVegetationProps.md）：图集烘焙脚本与白盒场地接线点也算。
  {domain:"firstLevelDressing",pattern:/StrawSleepingMat|WardProps|FirstLevel(PropDressing|Vegetation)|BakeVegetationAtlas|Script_FirstLevelWhiteboxField/},
  {domain:"distantSmoke",pattern:/FirstLevelDistantSmoke|FirstLevelSmokeOrigins|BattleSmoke|Script_Vfx/},
  // 烟柱下的焦木堆几何（Blender 导出的内联网格，只有 Script_FirstLevelSmokeOrigins 在用；三角预算在 SmokeOriginsTest）。
  {domain:"distantSmoke",pattern:/BurntTimberPile/},
  {domain:"render",pattern:/BurntTimberPile/},
  // 2026-09-28 B4：第一关天空 / 调色 / 室内天光遮蔽 / 曝光锚点（docs/Data_TechRenderPipeline.md §2.10 §5.11）
  {domain:"skyGrade",pattern:/CameraProfile|FirstLevelSkyGrade|FirstLevelInteriors|InteriorSkyOcclusion|Script_Sky\.mjs|Data_Tuning_Camera|Data_Tuning_Volumetrics|Script_PostComposite|Data_Tuning_Lights|FirstLevelDistantSmoke|BattleSmoke/},
  {domain:"render",pattern:/InteriorSkyOcclusion/},
  {domain:"facialEditor",pattern:/FacialReview|EditorFacial|FacialEditor/},
  {domain:"firstLevel",pattern:/FirstLevelWhitebox(Village|Transfer|Rear|Front|Terrain|0518)/},
  // 任务走廊软边界：Data_FirstLevelMissionArea / Data_Tuning_MissionArea / Script_MissionAreaGuard*（后两个文件名里没有 FirstLevel）。
  {domain:"firstLevel",pattern:/MissionArea/},
  {domain:"menu",pattern:/PlayerDeath/},
  {domain:"combat",pattern:/PlayerDeath/},
  {domain:"openingStoryboards",pattern:/OpeningStoryboards|OpeningStoryboardAnimation|OpeningClips|OpeningStoryboardBake|OpeningStoryboardClips|OpeningProps|OpeningActorPerformance|OpeningFirstPerson|OpeningHandback|FirstLevelCampaignOpening|OpeningSet|OpeningBlastFx|BunkerPoster|OpeningLens|OpeningStoryboardShots/},
  // 剖析器的显示层与命令行入口：文件名里没有「Profiler」，下面 render 域那条
  // 通配的 /Profiler/ 盖不到 Script_ProfileCli / Script_FrameProbeViews。
  // 归 render（ProfilerTest 在那一串里）；命令行自己的冒烟在 tier 2 的 perf 档。
  { domain: "render", pattern: /Script_Profile(Cli|r?Report)|Script_FrameProbeViews/i },
  { domain: "perf", pattern: /Script_ProfileCli/i },
  // 03 分镜抓帧（2026-09-25 Front 包）：文件名里没有 FirstLevel，归第一关与 01–03 分镜两个域。
  {domain:"firstLevel",pattern:/FrontStoryboardShots/},
  {domain:"openingStoryboards",pattern:/FrontStoryboardShots/},
  {domain:"firstLevel",pattern:/FirstLevelRearDoorWalk|FirstLevelFrontRoute|FirstLevelFrontBattle|FirstLevelFrontScenes|FirstLevelFrontPacing|FirstLevelFrontTopology|FirstLevelFrontCounterattack|FirstLevelTransition/},
  // 2026-10-12 0311 B 包：耿家四个角色与 07 沟口遭遇（两个纯 Node 门在 tier0Fast）；C 包 08–11 巷战模块 Script_FirstLevelStreetFight
  // （master 761926bc 登记了模块与 FirstLevelStreetFightTest，漏了领域映射，TestRunnerTest「未映射」红）。
  {domain:"firstLevel",pattern:/FirstLevelGengFamily|FirstLevelSouthMouth|FirstLevelStreetFight/},
  // 2026-09-23 01–06 space rebuild: keyframe table and the static probe the space gate reads.
  {domain:"firstLevel",pattern:/FirstLevelSpaceKeyframes|FirstLevelSpaceProbe|FirstLevelSpaceMap|FirstLevelSpaceShots|FirstLevelSpaceSouthFingerprint|Data_FirstLevelFrontBreakables/},
  {domain:"firstLevel",pattern:/FirstLevelZhouExit/},
  // 02–05 前沿压力表与 01 背景兵（docs/Data_EnemyAi.md §20）：改它们既要跑第一关整关，也要跑 AI 那一串。
  {domain:"firstLevel",pattern:/FirstLevelFrontPressure|FirstLevelBackdropSquads|FirstLevelEnemyIdleProbe/},
  {domain:"ai",pattern:/FirstLevelFrontPressure|FirstLevelBackdropSquads/},
  {domain:"missionGuide",pattern:/FirstLevelLeaderGuide|FirstLevelGuideDialogue|FirstLevelGuideVoiceAlignment|FirstLevelMissionRuntime|Script_FirstLevelMissionVoice|NpcMissionGuide|NpcGuideGesture|Tuning_MissionGuide/},
  { domain: "combat", pattern: /FirearmHandling|FirearmActions|FirearmResponse|MuzzleFlash|Headshot|FpsRifleView/i },
  {domain:"firstLevel",pattern:/Type89Damage/},
  {domain:"characterSpeech",pattern:/CharacterSpeech|CharacterFacial|CharacterFaceBlood|SpeechEnvelope|NraFacial|Nra05Facial|Lugou\w*Facial|SpeakerBinder|SpeakerHeadLayer|SpeakerGesture|SpeakingCast|FaceTrack|Script_FirstLevelMissionVoice|Script_Audio\.mjs|Script_CharacterModel/},
  // Script_LayeredGait（分层步态，docs/Data_ActorLocomotion.md）由 ActorLocomotionTest 验收：2026-09-28 补上映射。
  // 担架员抬架走的 Blender 循环（Animation/LitterBearer，只由 Script_LayeredGait 读）同归这条。
  { domain: "animation", pattern: /ActorLocomotion|LocomotionProfileBake|LayeredGait|LitterBearer/ },
  {domain:'animation',pattern:/DadaoSwing|DadaoPowerSwing|GrenadeThrow|GrenadeBundleThrow/},
  {domain:"combat",pattern:/HitDisorientation/},
  {domain:'render',pattern:/TerrainBlend|TrenchSurfaceMaterial/},
  // 地面脚印与痕迹（docs/Data_TerrainTrails.md / docs/Data_VehicleTracks.md）：痕迹靶 pass、车辙真几何瓦片、地形 / 壕沟 / 砸坑着色接入、人物骨架与战车登记。
  {domain:'terrain',pattern:/TerrainTrail|VehicleTrack|TestVehicleTracks|SandboxPlugin_Tracks|Script_TerrainMaterial|Script_TerrainDeformationView|Script_SceneCraters/},
  {domain:'explosives',pattern:/Script_SceneCraters/},
  {domain:'render',pattern:/TerrainTrail|VehicleTrack/},
  {domain:'motionVector',pattern:/MotionVector|PostPrepass|Script_Post\.mjs|Actor|Skinn|Skeleton|Viewmodel|FpsArm|BackRifle|Binoculars|Data_Tuning_Graphics/},
  { domain: "render", pattern: /UniformColors/ },
  // 人物表面层（2026-09-28 B3）：补丁读蒙皮前的 position（运动矢量）、改人物材质（采样器 / 预热 / 远景合批）。
  { domain: "render", pattern: /CharacterSurface|BakeCharacterDetail|Texture_(CharacterSkinDetail|IjaUniformWoolDetail)/ },
  { domain: "motionVector", pattern: /CharacterSurface/ },
  // 蒙皮克隆共用骨骼 / 阴影趟按对象种类共用深度材质：两条都改渲染提交。
  // Script_SkinnedClone 还被 /Skinn/ 那条拉进 motionVector（骨骼历史按 Skeleton 记）。
  // Script_ShadowSkip 是阴影烘焙那一趟的子树跳过包装（ShadowSkipTest 是它的纯 Node 门禁）。
  // 预通道藏出分类按顶层子树增量重建（PrepassSkipTest 是它的纯 Node 门禁）。
  // 换关延后释放旧材质（DeferredMaterialDisposeTest 是它的纯 Node 门禁，跳段不重编靠 WhiteboxShaderWarmTest 一类的预热门）。
  { domain: "render", pattern: /Script_ActorDepthBatch|Script_DeferredMaterialDispose|Script_SkinnedClone|Script_ShadowDepth|Script_OverrideVariants|Script_ShadowSkip|Script_BonePrune|Script_ShadowCasterBatch|Script_ShadowBatchWarm|Script_InstanceFrustumScope|Script_StaticInstanceCulling|Script_ShadowInstanceCulling|Script_FlareShadowInstances|Script_PostPrepass|Script_PrepassSkip|Script_PrepassStaticBatch/ },
  // 2026.09.19 第二波：被测对象从军列车厢里的腊肉/背包换成 12/13 牛马车上老周的担架与车上近景件
  // （军列开场已下线）。改牛马车的那两个模块也要拉进这个域。
  {domain:"firstLevel",pattern:/CartCorpseBump/},
  {domain:'propVelocity',pattern:/CarriagePropVelocity|CartCorpseBump|PostPrepass|FirstLevelMissionView|FirstLevelTransferCart|FirstLevelMissionColumn|DraftCartModel|StretcherAsset|StretcherBake|Model_(WoodenEvacCart|WorkingOx|WorkingHorse|BambooStretcher)|OxCartBake/},
  { domain: "render", pattern: /DeathPose|Data_Tuning_ActorDeath/ },
  { domain: "animation", pattern: /DeathCollapse|DeathPose|ActorDeath|MotionDeath/ },
  // 受击物理反应（docs/Data_HitReaction.md）：规则 / 数值 / 弹簧层 / 方向死亡动作库，归 combat（挂在 TakeHit/Kill）也归 animation（改倒地动作）。
  { domain: "combat", pattern: /HitReaction|DeathImpact/ },
  { domain: "animation", pattern: /HitReaction|DeathImpact/ },
  // 敌军喉咙窒息哽咽（docs/Data_NeckDeath.md）：规则 / 数值挂在 Soldier 的 TakeHit/Kill 上，门禁 NeckDeathTest(+Browser) 在 combat。
  { domain: "combat", pattern: /NeckDeath/ },
  {domain:"hud",pattern:/IncomingFire/},
  {domain:"squadMarch",pattern:/SquadMarch|SquadSpline|ProceduralGaze/},
  // 担架队逐副的走路性格（Script_LitterGait，数在 Data_Tuning_SquadMarch.LITTER_GAIT）：只由第一关担架队列用。
  {domain:"squadMarch",pattern:/LitterGait/},
  {domain:"firstLevel",pattern:/LitterGait/},
  // 整关驾驶脚本拆成了「公共 Kit + 三段」（2026.09.19 重构，第二波三个玩法包各改一段）。
  // 文件名里没有「Mission」，上面那些按 FirstLevelMission* 选域的规则盖不到。
  {domain:"firstLevel",pattern:/FirstLevelCampaign(Kit|Front|Mid|End)|FirstLevelBundleThrowDriver/},
  // 2026-09-23 战车包：大脑 / 数值 / 声音 / 可破坏掩体 / 毁伤表现，文件名里都没有「Mission」。
  {domain:"firstLevel",pattern:/FirstLevelTank|Data_Tuning_Tank|TankAudio|FirstLevelFrontBreakables|Type89Damage/},
  // End 包（阶段 15–18）的新模块：文件名里同样没有「Mission」。
  {domain:"firstLevel",pattern:/FirstLevelEndCast|FirstLevelQuietMarch|FirstLevelReception|FirstLevelBridge|FarBank|FirstLevelNightGate|FirstLevelNightLights|Data_Tuning_FirstLevelEnd/},
  {domain:"firstLevelTail",pattern:/FirstLevelQuietMarch|FirstLevelReception|FirstLevelBridge|FarBank|FirstLevelNightGate|FirstLevelNightLights|Data_Tuning_FirstLevelEnd|FirstLevelCampaignEnd/},
  // 18 浮桥的模型与毁桥演出（Blender 烘焙产物 + 运行时 + 地形快照）：文件名里没有 FirstLevel。
  // （钢桁架铁路桥 2026-09-30 退役：它的自检 RailBridgeTest 不再挂在 firstLevel / firstLevelTail 域里。）
  {domain:"railBridgeModel",pattern:/RailBridge/},
  {domain:"beishaheBridge",pattern:/BeishaheBridge|BeishaheSteel/},
  {domain:"firstLevel",pattern:/PontoonBridge/},
  {domain:"firstLevelTail",pattern:/PontoonBridge/},
  // 第二波玩法包的新模块（阶段 1–7 / 8–14 / 15–18）：文件名不带 FirstLevelMission 前缀，单列一条。
  {domain:"firstLevel",pattern:/FirstLevel(Bunker|Collection|BorrowLight|VillageBlock|TransferCart|QuietMarch|Bridge|NightGate)|Data_Tuning_FirstLevel(Front|Mid|End)|FirstLevel(Front|Mid|End)Test/},
  // 屋内伏击那一拍 2026.09.19 下线（09 改成连屋近战，担架不进屋）：采样器与它的门禁已删，
  // Animation/FirstLevelAmbush/ 的 JSON 保留但已无消费者，改它不再牵动任何测试。
  {domain:"combat",pattern:/FpsSkeleton|FpsSkeletal|FpsAnimation|FpsDadao|Animation\/FirstPerson\/Data_Fps/},
  { domain: "combat", pattern: /CoverLean/i },
  // 断肢：规则/数值/视觉三层与测试场都归 combat（它挂在 TakeHit/Kill 那条链上）。
  { domain: "combat", pattern: /Gore|Dismember|Blood|CharacterWounds|SurfaceDecals/i },
  {domain:"combat",pattern:/BallisticSuppression/},
  // 【2026-09-16】audio / voice 两个域下面各有一条按**文件名关键词**兜底的规则
  // （`/(Audio|Sfx|Music|Amb|Sound)/i` 与 `/(Voice|Dialogue|Speech)/i`），
  // 而这两类文件的名字各自只含对方那半边：实测 `Script_Audio.mjs` 选得中 audio、
  // **选不中 voice**，`Data_Voice.mjs` 选得中 voice、**选不中 audio**。
  // 「改了 AudioEngine 的声库装载分叉却不跑 VoiceTest」就是这么漏过去的
  //（04 关中过场整条语音通道静音那一次）。这两条把交叉的一半补上。
  { domain: "audio", pattern: /Script_Audio\.mjs|Script_AudioWiring|Script_AmbBedVariant|Script_BattleBedLayers|Script_AmbBedVoiceScreen|Script_SeedAudioBattleBedBake|Data_Voice|Data_SfxSources|Data_AmbSources|Data_Tuning_Audio|BattleArtillery|FirstLevelMissionBattleSound|FirstLevelBattleSound|FirstLevelAirRaid/ },
  // 2026-09-23：场外近落弹与离图前线也要拉上第一关域（它们只在 01–06 的任务相位里开）。
  // 2026-09-26：01–06 中远处轮番轰炸（FirstLevelAirRaid）同理。
  { domain: "firstLevel", pattern: /BattleArtillery|FirstLevelBattleSound|FirstLevelAirRaid/ },
  // 2026-09-28：航空炸弹的外弹道与落地尺度（Data_AerialBombs / Script_BombBallistics）只有空袭在用，
  // 改了跑空袭那两条门禁（audio 域里都有）；BombBlast 在 Script_Vfx 里，Vfx 的改动本来就走 render 域。
  { domain: "audio", pattern: /AerialBombs|BombBallistics/ },
  { domain: "voice", pattern: /Script_Audio\.mjs|Data_Voice|Script_VoiceBake|Script_FirstLevelMissionVoice|Script_DialoguePlayer|FirstLevelDialogueDirection|SeedAudioCastBake|SeedAudioSquadBarkBake|SeedAudioVoiceKit/ },
  // 2026.09.19 第三波：`FirstLevelMeal`（腊肉分食）与 `CarriageSoundscape`（车厢试听导出）
  // 两个关键词随模块删除一并摘掉。`BaconHandoff` / `FirstLevelTrain` / `FirstLevelCarriage`
  // 留着 —— 那几个名字下面还有保留的资产包与离线作者脚本。
  {domain:'firstLevel',pattern:/MissionReturn|BaconHandoff|FirstLevelOpening|FirstLevelMachineGun|FirstLevelFrontPresence|FirstLevelBunker|FirstLevelCollection|FirstLevelFrontShow|FirstLevelFrontTest|FirstLevelMission|FirstLevelTrain|FirstLevelCarriage|FirstLevelVoice|FirstLevelGuideDialogue|FirstLevelGuideVoiceAlignment|FirstLevelJapaneseSpeech|SeedAudioFirstLevel|SeedAudioCarriage|DialoguePlayer|FirstLevelDialogueDirection|SeedAudioCastBake|SeedAudioSquadBarkBake|SeedAudioVoiceKit|Audio\/FirstLevel|Audio\/Amb\/AudioAmb_Carriage/},
  // 静态分件的图集合批：第一关尸体层与担架伤员用它（firstLevel 那一串里的
  // 尸体 / 演出门禁），而它动的是材质与提交量，所以 render 域的开机 / 采样器 /
  // 材质门禁也要跟着跑。
  { domain: "firstLevel", pattern: /Script_PartAtlasMerge/ },
  { domain: "render", pattern: /Script_PartAtlasMerge/ },
  { domain: "menu", pattern: /FirstLevelP012Debug/i },
  { domain: "text", pattern: /(Script_Text|Data_Text_|Data_Locale_|Data_Tuning_|Data_Mission|Data_Cutscene|Data_History|Data_Voice|Data_Weapons|TengxianScript)/i },
  { domain: "ai", pattern: /Data_Setpieces_|Data_Companions|Data_Flares|Data_AircraftStrafe|Data_Telegraph|Data_Emplacements|Data_Carry/i },
  { domain: "physics", pattern: /MovementRange/i },
  // 四张 AI 调参表（感知/掩体/射击/战术）：改数就要跑 AI 域。
  { domain: "ai", pattern: /Data_Tuning_Ai/i },
  // 行为图数据与试验场是编辑器和 AI 共用的：改了跑 ai 域（AiBrainGraphTest / AiEditorTest / AiCombatBrowserTest）。
  { domain: "ai", pattern: /Data_AiBrainGraph|Script_AiProbeScene/i },
  { domain: "ai", pattern: /SoldierComponents|Script_SoldierFields|Script_SoldierView|SoldierArchetypes|SoldierForeignWrites/i },
  { domain: "sandboxRanges", pattern: /SandboxRanges|Script_SandboxPlugin|Script_TestSceneField|Script_SceneAssetLoader|Script_GameClock|Data_StartupRouting|Script_RangeTargets|Script_MeleeLab/ },
  { domain: "dataRules", pattern: /Data_DataSources|Data_EncounterArchitectureBaseline|Script_Data(Sources|Json|Refs)Test|Script_EncounterArchitectureTest/ },
  // 数据模块的配套函数（2026-11-02 从 Data_X 搬到 Script_X）：领域跟着原来的数据模块走。
  { domain: "render", pattern: /Script_(CharacterSelection|Tengxian|Tuning_Gtao).mjs$/ },
  { domain: "terrain", pattern: /Script_Tengxian.mjs$/ },
  { domain: "editor", pattern: /Script_Tengxian.mjs$/ },
  { domain: "firstLevel", pattern: /Script_Tuning_FirstLevel(Front|Mid).mjs$/ },
  { domain: "particles", pattern: /Script_Tuning_Particles.mjs$/ },
  { domain: "infra", pattern: /Data_FrameSchedule|Script_FrameModes|Script_FrameSteps|Script_FrameFlatSource|Script_DebugApi|Data_DebugApiKeys/ },
  { domain: "repoSize", pattern: /\.(glb|gltf|bin|fbx|blend|png|jpe?g|webp|ktx2|tga|exr|hdr|mp3|wav|ogg|mp4|webm)$/i },
  // 调参表改写器只被本地预览的保存口与编辑器测试用：改了跑 editor 域（TuningWriterTest）。
  { domain: "editor", pattern: /Script_TuningWriter/i },
  { domain: "editor", pattern: /Script_EditorWorldInfo|Script_WorldInfoEditorTest/i },
  { domain: "editor", pattern: /Script_EditorPlayerState|Script_PlayerStateEditorTest/i },
  // 白盒关卡编辑器（docs/Data_EditorBlockout.md）：按关卡存的配置与场景文件、生成器、存档口测试。
  // 配置里没有游戏数据（改它不影响正式关卡），但编辑器与生成器读它，改了跑 editor 域。
  { domain: "editor", pattern: /Blockout\/|Script_EditorBlockout|Data_EditorBlockout/i },
  // 场景文件与场景编辑器（docs/Data_Scene.md）：白盒编辑器第一关新剧本三段从 Scenes/FirstLevelWhitebox 取一块建场，改了跑 editor 域。
  { domain: "editor", pattern: /Scenes\/|Script_Scene(Doc|AirWalls|Inherit|Trenches|Node|ImportBlockout|Edit)|Data_SceneAssets|SceneEditor|WhiteboxGrid|WhiteboxMaterial/i },
  { domain: "levelFlow", pattern: /Script_SceneAirWalls|Script_SceneInherit/i },
  // 组件式环境系统与环境编辑器（docs/Data_Environment.md）：预设、区域文件、组件、框架、编辑器面板。接在白盒编辑器的场景上，改了跑 editor 域；
  // 它同时改天穹 / 灯 / 后期的输入，render 域另由下面那条按文件名（Sky / Light / Post）命中。
  { domain: "editor", pattern: /Environment\/|Script_EnvironmentWindow|EnvironmentEditor\.html|Script_Env(System|Track|Components|Preset|Apply|Loader|VolumeGizmo|PresetSeed)|Data_Env(Components|Levels)|Data_Tuning_Environment|EditorEnvironment|Style_EditorEnvironment|Script_CharacterLight/i },
  // 白盒预演额外加载的占位动作库（Animation/Previz*/，烘在 NRA02 上、只有编辑器的预演读）与它们的名单：游戏正片不读，改了跑 editor 域。
  { domain: "editor", pattern: /Animation\/Previz[A-Za-z0-9]+\/|Data_BlockoutPrevizClips/i },
  // 村子占位库的源脚本、烘焙入口与门禁（_import/Script_PrevizVillage*.py、Script_PrevizVillageClipsTest）。
  { domain: "editor", pattern: /PrevizVillage/i },
  // Texture/Editor 下是只有编辑器读的贴图（白盒编辑器的河沟底图）：改了跑 editor 域。
  { domain: "editor", pattern: /Texture\/Editor\//i },
  // Mixamo 动作库（Animation/Mixamo：X Bot 与通用动作）和它的预览窗口（Script_EditorMixamoPreview 开的独立页）：
  // 只有预览工具与白盒编辑器读，游戏正片不读，改了跑 editor 域。白盒人物换成 X Bot 的对照表与换算（Data_BlockoutXBotClips、Script_XBotRetarget）同理。
  // 顶替 X Bot 的人物（Data_XBotCharacters、转换脚本 Script_BuildXBotRigCharacter、日兵甲模型）同理。
  { domain: "editor", pattern: /Tool_MixamoAnimationPreview\.html|Animation\/Mixamo\/|XBot|MixamoProps|Model_JapaneseSoldierJia|Model_HeYoutian|Model_SquadLeaderLuo|Model_JapaneseSoldierA/i },
  // 壕沟规划层与预览几何没有 Editor 字样，但「场景样条PCG」面板读的就是它们
  // （滑杆推 SetTrenchPresetOverride、预览调 CompileTrenchNetwork）——
  // 改 TRENCH_PRESETS 不跑 TrenchEditorTest，面板那一路会静默过期。
  { domain: "editor", pattern: /Trench(es|Plan|Spline|Editor)/i },
  { domain: "trainAssets", pattern: /TrainReference|TrainLibrary|Script_ExternalProps|Script_PropLibrary/i },
  // LayeredGait（2026-09-28 NPC 脚步与位移同步的分层步态）由 ActorLocomotionTest 看着，归动画域。
  { domain: 'animation', pattern: /ProneCrawl|BackRifleRun|RelaxedGait|IjaAlertGait|RifleHoldRun|RifleShoulderMarch|LayeredGait|Melee.*Animation|MeleeAnimation|Infantry/i },
  // 背枪走 / 空手走目前只在 01–02 开场导演里用（日兵甲乙、纵深日兵、翻译）：改它要连开场一起验。
  { domain: 'openingStoryboards', pattern: /RelaxedGait|IjaAlertGait|Data_Tuning_ActorLocomotion/i },
  // 站立待机叠加层与它的旋钮表：装在第一关每个兵身上，验收在 FirstLevelP012AnimationTest（ai 域）。
  { domain: 'ai', pattern: /ActorStandIdle|Data_Tuning_ActorIdle/i },
  { domain: "hud", pattern: /FirstLevelP012Guidance/i },
  { domain: "cutscene", pattern: /FirstLevelP012ShellShot/i },
  // 俘虏动作库（开场借用）、它的运行时表演层与烘焙脚本：都归 cutscene 域；Timeline 也在这一域。
  { domain: "cutscene", pattern: /MachineGunCaptives|CutscenePerformance|Animation\/MachineGunCaptives|Timeline/i },
  { domain: "ai", pattern: /FirstLevelP012(ShellShot|BackRifle|TrainColumn|March|Family|Resting|Arrival|VillageLife|StageZero|Cast)/i },
  // 近爆的人物反应与耳朵模型（BlastExposure / BlastFlinch / AudioEarTrauma / BattleReaction*）、冲击波推人（BlastKnockback / PlayerKnockback）、
  // 眨眼的眼皮遮罩（EyelidMask，合成与白盒输出共用）、被推倒时枪脱手（LooseGun）：同挂 explosives。
  { domain: "destruction", pattern: /(Destruction|TestDestruction|SandboxPlugin_Destruction)/i },
  { domain: "explosives", pattern: /(BlastExposure|BlastFlinch|BlastStun|PostStunTrail|BlastReaction|BattleReaction|EarTrauma|BlastKnockback|PlayerKnockback|EyelidMask|LooseGun)/i },
  { domain: "explosives", pattern: /(Explosion|Explosives|ShellImpact|DustFlow|DustField|DustOcclusion|GroundImpact|CraterSurface|CraterDebris|CraterScorched|BakeCraterSoil|GrenadeReturn|TerrainDeformation|ShellVisual|Script_Combat|Script_Physics|Script_Vfx)/i },
  // Trench：壕沟样条管线（Script_TrenchPlan / Script_TrenchSpline /
  // Data_FirstLevelMissionTrenches）改的是烘进共享高度场的那张开挖场，
  // 文件名里没有 Terrain，上面那些词一个都盖不到。
  { domain: "terrain", pattern: /(Heightmap|JieheHeight|JieheField|TengxianField|FarLand|Terrain|Trench|Battlefield|Outfield|Ground|Water|WestSuburbBlocks|Whitebox|P012|Data_Levels)/i },
  { domain: "physics", pattern: /(Physics|Collider|Player|Navigation|Movement|Jump|Traversal|TrenchExit|Battlefield|Outfield|World|CityBlockKit|Landmark)/i },
  // Aircraft 挂 combat：绕圈那一层是纯视觉，但同一个文件里的扫射航线打得倒玩家。
  // Hitbox 也挂 combat：人物子弹代理改了就是改了打中哪儿。
  // HairRange / VehicleTrackRange 是毛发与车辙测试场；其中的 Range 不代表武器测试场。
  { domain: "combat", pattern: /(Combat|Weapon|Damage|Gun|Grenade|Blast|Aim|Reticle|Viewmodel|CameraShake|FpsArm|FpsHand|FpsAnatomy|FpsReload|FirearmEffects|FirstPersonBody|FirstPersonEmbodiment|FirstPersonSelfShadow|Projectile|Ballistic|Hitbox|Script_Input|Data_Meshes|_blender|(?<!Hair|Track)Range|Melee|Carry|Emplacement|Aircraft|Strafe|ModelFacing|Model_\w+\.glb)/i },
  { domain: "interact", pattern: /(Carry|Interact|Emplacement|MountedGrip|Telegraph|Checkpoint|Script_Input|Hud|Prompt)/i },
  // Flare 挂 ai：它不打人，但它改「谁看得见谁」——那是 AI 的判据。
  { domain: "ai", pattern: /(Script_Ai|LitterBlock|Visibility|Spawn|Data_Battle|Traversal|Flare|Companion|MissionSetpieces)/i },
  { domain: "hud", pattern: /(Hud|Prompt|Reticle|Crosshair|Identify|Telegraph|Whitebox|DebugOptions|Script_Input|Style_Game|index\.html)/i },
  { domain: "audio", pattern: /(Audio|Sfx|Music|Amb|Sound)/i },
  { domain: "voice", pattern: /(Voice|Dialogue|Speech)/i },
  { domain: "menu", pattern: /(Menu|Style_Interface|BootPaper|index\.html|Font_Title|\/Font\/)/i },
  { domain: "editor", pattern: /(Editor|Style_Interface|AssetStandards|Pcg|Data_Levels|PlaceableCatalog|Data_Dressing|Data_ExternalAssets|WestSuburbBlocks|_import)/i },
  { domain: "cutscene", pattern: /(Cutscene|Story|Data_Script|TengxianScript|Mission|ActorPose|Train|Data_MissionCh|Companion|Checkpoint)/i },
  { domain: "render", pattern: /(CharacterWounds|Render|Shader|Material|Texture|Model|Mesh|Geo|Landmark|Actor|Rigged|FirstLevelP012CarryView|Vfx|Blood|SurfaceDecals|Post|Light|Gi|GlobalShProbe|FirstPersonSelfShadow|Atmosphere|Smoke|Flare|Outfield|FarLand|JieheField|TengxianField|Water|Wheel|YardWall|Sky|Noise|Probe|Pcg|Dressing|LivedInProps|TrimProps|ExternalAssets|ExternalProps|WestSuburbBlocks|BuildingShot|TzmShot|Mocap|EscortLitter|TexBake|Pbr|PropBatch|PropStreaming|Profiler|FrameDebug|Style_Game|Scene|_import|vendor\/three|\.glsl|index\.html)/i },
  // Data_Tuning_Graphics 是渲染帧图的档位表（不是玩法数值）：它同时命中 text 的
  // Data_Tuning_ 那条，这里再补一条把 render 域也拉进来。
  { domain: "render", pattern: /Data_Tuning_Graphics/i },
  { domain: "render", pattern: /Data_CharacterSelection/i },
  // 战车机枪的光束与硬面火星口径表：命中 text 域的 Data_Tuning_ 那条，验收在 render 域的 VehicleTracerTest。
  { domain: "render", pattern: /Data_Tuning_BulletVisual|VehicleTracer/i },
  // 自动降档是渲染档位的规则层：它读 Data_Tuning_Graphics.AUTO_QUALITY，
  // 由 Script_Main 的 rAF 循环驱动、由 ApplyGraphics 落地。
  { domain: "render", pattern: /AutoQuality/i },
  // 同理：Data_Tuning_Volumetrics 是 froxel 体积雾的时段参数与网格分档；
  // Data_Tuning_Shadows 是级联阴影的分割 / 图尺寸 / PCSS 抽样数；
  // Data_Tuning_Gtao 是 GTAO / SSIL 的数值表。
  { domain: "render", pattern: /Data_Tuning_(Volumetrics|Shadows|Gtao|Terrain)|Volumetric/i },
  // 级联阴影 / 接触阴影：Csm 与 ContactShadows 被上面 render 那条的 Light/Post
  // 覆盖不到（文件名里没有那两个词），单独补一条。
  { domain: "render", pattern: /(Script_Csm|ContactShadows)/i },
  // Data_Tuning_Camera 同理：它是相机曝光 / 色调映射 / LUT 的口径表，
  // Data_Tuning_TemporalDof 是 TAAU / 运动模糊 / 散景景深的算法口径 ——
  // 两张都不是玩法数值，但会命中 text 域的 Data_Tuning_ 那一条。
  { domain: "render", pattern: /Data_Tuning_(Camera|TemporalDof)/i },
  { domain: "perf", pattern: /(Performance|FrameProfile|GodRays|Lod|Visibility|ActorBatch|Smoke)/i },
  { domain: "physics", pattern: /vendor\/rapier/i },
  { domain: "infra", pattern: /(Script_TestRunner|Script_DevServer|Script_BuildBrowserBundle|Script_BrowserBundle|Script_StampImportMaps)/i },
];

const ignoredChangeRules = [
  /\/Script_OxCartIterationGate\.mjs$/i, // Local scheduled-session lock; never loaded by the game.
  /\/Animation\/FirstPerson\/Data_FirstPersonSource\.json$/i, // Blender measurements; never loaded by the game.
  /\/docs\//i,
  /\/(?:AGENTS|README)[^/]*\.md$/i,
  /\.md$/i,
  // 例外：通用贴图烘焙脚本改了要跑 textureAssets（它的输出口径由 TextureStandardsTest 核对）。
  /^(?!.*\/_import\/Script_BakePbrTexture\.py$).*\.(?:py|ps1|ms|blend|mtl|txt)$/i,
  /\/(?:_raw|_shots)\//i,
  /\/\.gitignore$/i,
];

const prepushGateRules = [
  {pattern:/TianSao/i,tests:['XBotCharactersTest','TianSaoCharacterBrowserTest','ModelFacingTest']},
  {pattern:/OldGeng/i,tests:['XBotCharactersTest','OldGengCharacterBrowserTest','ModelFacingTest']},
  {pattern:/Yaowa/i,tests:['XBotCharactersTest','YaowaCharacterBrowserTest','ModelFacingTest']},
  {pattern:/LiuWencai/i,tests:['XBotCharactersTest','LiuWencaiCharacterBrowserTest']},
    {pattern:/Model_Interpreter|Data_Interpreter|Script_BuildInterpreter|Script_BakeInterpreterContacts|Animation_Interpreter|Script_InterpreterCharacterBrowserTest/i,tests:['XBotCharactersTest','InterpreterCharacterBrowserTest','ModelFacingTest']},
  {pattern:/TaniHisao/i,tests:['XBotCharactersTest','TaniHisaoCharacterBrowserTest']},
  {pattern:/AzumaShiro/i,tests:['XBotCharactersTest','AzumaShiroCharacterBrowserTest','ModelFacingTest']},
  {pattern:/Nier/i,tests:['XBotCharactersTest','NierCharacterBrowserTest','NierEncounterBrowserTest']},
    {pattern:/ErYa/,tests:['XBotCharactersTest','ErYaCharacterBrowserTest','ModelFacingTest']},
  {pattern:/JapaneseSoldierC/,tests:['XBotCharactersTest','JapaneseSoldierCBrowserTest']},
  {pattern:/Shunzi/i,tests:['XBotCharactersTest','ShunziCharacterBrowserTest']},
  {pattern:/Donggua/i,tests:['XBotCharactersTest','DongguaCharacterBrowserTest']},
  {pattern:/SquadLeaderLuo/i,tests:['XBotCharactersTest','SquadLeaderLuoCharacterBrowserTest','CharacterModelTest','CharacterSpeechTest']},
  // Every production module can introduce an asynchronously attached renderer.
  // This small fixture must not depend on recognizing an old asset/factory name.
  {pattern:/\/(?:Script_|Data_).*\.mjs$|\.(?:glb|gltf)$/i,tests:['MotionVectorContractTest']},
  {
    tests: ["BootTest"],
    pattern: /(Script_Main|index\.html|Data_Battle|Data_Levels|Render|Shader|Material|Texture|Model|Scene|Outfield|Battlefield|Tengxian|Jiehe|Dressing|ExternalAssets|ExternalProps|FarLand|Sky|Water)/i,
  },
  {
    tests: ["BootStallTest"],
    pattern: /(Pbr|Texture|Material|MeshLoad|ExternalAssets|ExternalProps)/i,
  },
  {
    tests: ["GeoTest"],
    pattern: /(Geo|Mesh|Model|Collider|Geometry|CityBlockKit|Landmark)/i,
  },
  // 台词表 / 录音 / 强制对齐一动，推送前连整段录音的严格门一起跑（纯 Node，秒级）。
  {
    tests: ["FirstLevelVoiceAudioTest"],
    pattern: /FirstLevelMissionDialogue|FirstLevelGuideDialogue|FirstLevelJapaneseSpeech|FirstLevelVoice|SeedAudioFirstLevel|FirstLevelDialogueDirection|SeedAudioCastBake|SeedAudioSquadBarkBake|SeedAudioVoiceKit|Audio\/FirstLevel/,
  },
];

const domainPrepushGates = {
  allyGait: ["BootTest", "MotionVectorContractTest"],
  terrain: ["BootTest", "GeoTest"],
  // 2026-09-06：PlayTest 已删，这些领域推送前不再追加整局门禁；领域专项本身仍完整运行。
  physics: ["GeoTest"],
  combat: [],
  ai: [],
  hud: [],
  interact: [],
  menu: ["BootTest"],
  editor: ["BootTest"],
  cutscene: [],
  render: ["BootTest", "BootStallTest", "GeoTest"],
};

let activeChild = null;
let interruptedSignal = null;

function Unique(values) {
  return [...new Set(values)];
}

export function GetTier1Tests() {
  return Unique(Object.values(domains).flatMap((domain) => domain.tests))
    .filter((name) => !tier0.includes(name) && !tier2.includes(name));
}

function ValidateDomains(names) {
  for (const name of names) {
    if (!domains[name]) throw new Error(`未知 domain=${name}（用 --list 查）`);
  }
}

export function ValidateRegistry() {
  const classified = new Set([...tier0, ...tier2]);
  for (const domain of Object.values(domains)) {
    for (const name of [...domain.tests, ...(domain.tier2Tests ?? [])]) classified.add(name);
  }
  for (const name of classified) {
    if (!testDefs[name]) throw new Error(`分级引用了未登记测试：${name}`);
  }
  for (const [name, def] of Object.entries(testDefs)) {
    if (!classified.has(name)) throw new Error(`测试未归入 tier/domain：${name}`);
    if (!path.isAbsolute(def.file) && !def.file.endsWith(".mjs")) {
      throw new Error(`测试文件扩展名异常：${name} -> ${def.file}`);
    }
  }
  for (const name of browserTests) {
    if (!testDefs[name]) throw new Error(`浏览器测试未登记：${name}`);
  }
  for (const name of tier0Fast) {
    if (browserTests.has(name)) throw new Error(`快速 Tier 0 不得启动浏览器：${name}`);
  }
}

function ValidateOptions(opts) {
  const hasOnly = opts.only.length > 0;
  const hasSelectors = opts.tier !== null || opts.profile !== null || opts.domains.length || opts.domainOnly.length || opts.changedBase;
  if (hasOnly && hasSelectors) throw new Error("--only 不能和 --tier/--profile/--domain/--domain-only/--changed 混用");
  if (opts.domainOnly.length && (opts.domains.length || opts.changedBase || opts.tier !== null)) {
    throw new Error("--domain-only 是排障专用的独占选择器，不能和其他选择器混用");
  }
  if (opts.tier === 2 && (opts.domains.length || opts.changedBase)) {
    throw new Error("--tier=2 是独立人工审查档，不能和 --domain/--changed 混用");
  }
  if (opts.tier !== null && opts.profile !== null) {
    throw new Error("--tier 是兼容旧入口，不能和 --profile 混用");
  }
}

export function ParseArgs(argv) {
  const opts = {
    tier: null,
    profile: null,
    domains: [],
    domainOnly: [],
    only: [],
    changedBase: null,
    list: false,
    dryRun: false,
    verbose: false,
    failFast: false,
    strictBaseline: false,
  };
  for (const raw of argv) {
    if (!raw.startsWith("--")) throw new Error(`参数必须以 -- 开头：${raw}`);
    const arg = raw.slice(2);
    const eq = arg.indexOf("=");
    const key = eq === -1 ? arg : arg.slice(0, eq);
    const val = eq === -1 ? "" : arg.slice(eq + 1);
    if (key === "list") opts.list = true;
    else if (key === "dry-run") opts.dryRun = true;
    else if (key === "verbose") opts.verbose = true;
    else if (key === "fail-fast") opts.failFast = true;
    else if (key === "strict-baseline") opts.strictBaseline = true;
    else if (key === "changed") opts.changedBase = val || "origin/master";
    else if (key === "profile") {
      if (!/^(quick|prepush|full)$/.test(val)) throw new Error(`未知 profile=${val || "(空)"}（可用：quick、prepush、full）`);
      opts.profile = val;
    }
    else if (key === "tier") {
      if (!/^[012]$/.test(val)) throw new Error(`未知 tier=${val || "(空)"}（可用：0、1、2）`);
      opts.tier = Number(val);
    } else if (key === "domain") {
      if (!val) throw new Error("--domain 需要 =领域名");
      opts.domains.push(...val.split(",").filter(Boolean));
    } else if (key === "domain-only") {
      if (!val) throw new Error("--domain-only 需要 =领域名");
      opts.domainOnly.push(...val.split(",").filter(Boolean));
    } else if (key === "only") {
      if (!val) throw new Error("--only 需要 =测试名");
      opts.only.push(...val.split(",").filter(Boolean));
    }
    else throw new Error(`未知参数：${raw}`);
  }
  opts.domains = Unique(opts.domains);
  opts.domainOnly = Unique(opts.domainOnly);
  opts.only = Unique(opts.only);
  ValidateOptions(opts);
  return opts;
}

export function ResolveSelection(opts, inferredDomains = [], changeInfo = {}) {
  ValidateDomains([...opts.domains, ...opts.domainOnly, ...inferredDomains]);
  if (opts.only.length) return opts.only.slice();
  if (opts.tier === 2) return tier2.slice();
  if (opts.domainOnly.length) return Unique(opts.domainOnly.flatMap((name) => domains[name].tests));

  // 旧的 --tier 明确保留原行为，供既有脚本和完整门禁使用。
  if (opts.tier === 0) return tier0.slice();
  if (opts.tier === 1) return Unique([...tier0, ...GetTier1Tests()]);

  const activeDomains = Unique([...opts.domains, ...inferredDomains]);
  const profile = opts.profile ?? "quick";
  const changedModeHasNothingToTest = opts.changedBase
    && changeInfo.changedProjectFiles === 0;
  if (changedModeHasNothingToTest) return [];

  const names = profile === "full" ? tier0.slice() : tier0Fast.slice();
  for (const domainName of activeDomains) {
    const selected = domains[domainName].tests;
    names.push(...(profile === "quick" ? selected.filter((name) => !browserTests.has(name)) : selected));
  }

  if (profile === "prepush") {
    names.push(...(changeInfo.prepushGates ?? []));
    // 显式 --domain 没有文件上下文时，按领域的最大合理爆炸半径补门禁。
    if (!opts.changedBase) {
      for (const domainName of activeDomains) names.push(...(domainPrepushGates[domainName] ?? []));
    }
    // 未知运行时文件不能悄悄放过；只在推送前档保守补完整整机门禁。
    if ((changeInfo.unmatchedProjectFiles?.length ?? 0) > 0) names.push(...tier0Browser);
  }
  return Unique(names);
}

function RunGitLines(args) {
  const result = spawnSync("git", args, {
    cwd: repoRoot,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error) throw new Error(`git ${args.join(" ")} 启动失败：${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "未知错误").trim();
    throw new Error(`git ${args.join(" ")} 失败：${detail}`);
  }
  return result.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
}

export function CollectChangedFiles(base = "origin/master") {
  return Unique([
    ...RunGitLines(["diff", "--name-only", `${base}...HEAD`]),
    ...RunGitLines(["diff", "--name-only", "HEAD"]),
    ...RunGitLines(["ls-files", "--others", "--exclude-standard"]),
  ]).sort();
}

export function InferDomains(files) {
  const found = new Set();
  const unmatchedProjectFiles = [];
  const ignoredProjectFiles = [];
  const changedProjectFiles = [];
  const prepushGates = new Set();
  const allAutomatedDomains = Object.keys(domains).filter((name) => domains[name].tests.length);
  const testByFile = new Map(Object.entries(testDefs).map(([name, def]) => [def.file, name]));

  for (const rawFile of files) {
    const file = rawFile.replaceAll("\\", "/");
    if (!file.startsWith("Taierzhuang1938/")) continue;
    if (ignoredChangeRules.some((pattern) => pattern.test(file))) {
      ignoredProjectFiles.push(file);
      continue;
    }
    changedProjectFiles.push(file);
    const leaf = path.posix.basename(file);
    let matched = false;

    if (leaf === "Script_Main.mjs") {
      for (const name of allAutomatedDomains) found.add(name);
      matched = true;
    }
    if (leaf === "Data_Levels.mjs") {
      for (const name of ["terrain", "physics", "ai", "editor", "cutscene", "render"]) found.add(name);
      matched = true;
    }
    if (leaf === "Data_Battle.mjs") {
      for (const name of ["combat", "ai", "editor", "render"]) found.add(name);
      matched = true;
    }
    if (/^(Data_Tengxian|Script_TengxianCity|Script_TengxianLayoutTest|Script_EastSuburbBlocksTest|Script_Landmark_EastMapBlocks)\.mjs$/.test(leaf)) {
      for (const name of ["terrain", "editor", "render"]) found.add(name);
      matched = true;
    }
    // 场景样条层（道路 + 围墙 + 编辑器）被铁路/大车路/大街/寨墙/坝墙/石墙村共用：
    // 地形、编辑器、渲染都要回归
    if (/^(Script_RoadPath|Script_RoadSpline|Script_WallPlan|Script_WallSpline|Script_EditorSplines)\.mjs$/.test(leaf)) {
      for (const name of ["terrain", "editor", "render"]) found.add(name);
      matched = true;
    }

    const testName = testByFile.get(leaf);
    if (testName) {
      for (const [domainName, domain] of Object.entries(domains)) {
        if ([...domain.tests, ...(domain.tier2Tests ?? [])].includes(testName)) found.add(domainName);
      }
      matched = true;
    }

    // Registered test files already declare their affected domains. Generic filename rules
    // (Range, Scene, Browser, etc.) describe production modules and over-select unrelated suites.
    if (!testName) {
      for (const rule of changedDomainRules) {
        if (rule.pattern.test(file)) {
          found.add(rule.domain);
          matched = true;
        }
      }
      for (const rule of prepushGateRules) {
        if (rule.pattern.test(file)) for (const name of rule.tests) prepushGates.add(name);
      }
    }
    if (!matched) unmatchedProjectFiles.push(file);
  }
  return {
    domains: [...found],
    unmatchedProjectFiles,
    ignoredProjectFiles,
    changedProjectFiles: changedProjectFiles.length,
    prepushGates: [...prepushGates],
  };
}

export function GetTier2Recommendations(domainNames) {
  return Unique(domainNames.flatMap((name) => domains[name]?.tier2Tests ?? []));
}

function AppendCaptured(current, chunk) {
  const combined = current + chunk.toString("utf8");
  if (combined.length <= maxCaptureChars) return combined;
  return `……（输出超过 ${Math.round(maxCaptureChars / 1024 / 1024)} MiB，前部已截断）\n${combined.slice(-maxCaptureChars)}`;
}

function MakeCollector(name, verbose, target, append) {
  let partial = "";
  return (chunk) => {
    append(chunk);
    if (verbose) {
      target.write(chunk);
      return;
    }
    partial += chunk.toString("utf8");
    const lines = partial.split(/\r?\n/);
    partial = lines.pop() ?? "";
    for (const line of lines) {
      if (line.startsWith("--- ")) console.log(`[${name}] ${line}`);
    }
  };
}

function KillProcessTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"], {
      stdio: "ignore",
      windowsHide: true,
    });
  } else {
    child.kill("SIGTERM");
  }
}

function Sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function IsProcessAlive(pid, probe = process.kill) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    probe(pid, 0);
    return true;
  } catch (error) {
    // Permission or transient probe errors do not prove the owner exited.
    return error?.code !== "ESRCH";
  }
}

/** Pure stale-lock decision. A live owner remains authoritative regardless of age. */
export function ShouldReclaimBrowserLock({ owner, ownerAlive = false, lockAgeMs = Infinity,
  writeGraceMs = browserLockWriteGraceMs } = {}) {
  const validOwner = !!owner && Number.isInteger(owner.pid) && owner.pid > 0;
  if (validOwner) return !ownerAlive;
  // open("wx") creates the file before its JSON body is written. Give that
  // small window time to finish instead of deleting another runner's new lock.
  return !(Number.isFinite(lockAgeMs) && lockAgeMs >= 0 && lockAgeMs < writeGraceMs);
}

async function AcquireBrowserLock(testName) {
  const startedAt = Date.now();
  let lastNoticeAt = 0;
  while (Date.now() - startedAt < browserLockWaitTimeoutMs) {
    if (interruptedSignal) return null;
    try {
      const fd = fs.openSync(browserLockPath, "wx");
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, testName, createdAt: Date.now() }));
      fs.closeSync(fd);
      return () => {
        try {
          const owner = JSON.parse(fs.readFileSync(browserLockPath, "utf8"));
          if (owner.pid === process.pid) fs.unlinkSync(browserLockPath);
        } catch {
          // 锁已被清理或内容损坏时不再扩大删除范围。
        }
      };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      let owner = null;
      try { owner = JSON.parse(fs.readFileSync(browserLockPath, "utf8")); } catch {}
      let lockAgeMs = Infinity;
      try { lockAgeMs = Math.max(0, Date.now() - fs.statSync(browserLockPath).mtimeMs); } catch {}
      const stale = ShouldReclaimBrowserLock({
        owner,
        ownerAlive: !!owner && IsProcessAlive(owner.pid),
        lockAgeMs,
      });
      if (stale) {
        try { fs.unlinkSync(browserLockPath); } catch {}
        continue;
      }
      if (Date.now() - lastNoticeAt >= 30 * 1000) {
        console.log(`[runner] … ${testName} 等待浏览器测试槽（占用者 ${owner?.testName ?? "unknown"}, pid ${owner?.pid ?? "pending"}）`);
        lastNoticeAt = Date.now();
      }
      await Sleep(browserLockPollMs);
    }
  }
  throw new Error(`${testName} 等待浏览器测试槽超过 ${Math.round(browserLockWaitTimeoutMs / 60000)} 分钟`);
}

function PreflightSelection(selection) {
  if (!selection.some((name) => browserTests.has(name))) return;
  try {
    requireHere.resolve("playwright-core");
  } catch {
    throw new Error("本次包含浏览器测试，但缺少 playwright-core；请先 npm install，再重新运行（尚未执行任何测试）");
  }
}

const estimatedSeconds = {
  MotionVectorContractTest: 3,
  CsmTest: 70,
  BootTest: 100,
  ClusteredLightsTest: 150,
  BootStallTest: 15,
  GeoTest: 20,
  ShotTest: 390,
  GiTest: 300,
  PerformanceTest: 600,
  DeathViewTest: 240,
  RespawnShaderWarmTest: 150,
  SavedGraphicsWarmTest: 90,
  WhiteboxShaderWarmTest: 90,
  ActorCrowdTest: 130,
  AtmosphereTest: 130,
  FrameProfileTest: 600,
  GodRaysPerformanceTest: 600,
};

function EstimateSelectionSeconds(selection) {
  return selection.reduce((sum, name) => sum + (estimatedSeconds[name] ?? (browserTests.has(name) ? 60 : 1)), 0);
}

function FormatDuration(seconds) {
  if (seconds < 60) return `约 ${seconds} 秒`;
  return `约 ${Math.ceil(seconds / 60)} 分钟`;
}

export function RunOne(name, def, verbose = false) {
  return new Promise((resolve) => {
    const startedAt = Date.now();
    const timeoutMs = def.timeoutMs ?? defaultTimeoutMs;
    const child = spawn(process.execPath, [path.join(dirHere, def.file), ...(def.args ?? [])], {
      cwd: dirHere,
      env: process.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    activeChild = child;
    let text = "";
    let timedOut = false;
    let settled = false;
    const append = (chunk) => { text = AppendCaptured(text, chunk); };
    child.stdout.on("data", MakeCollector(name, verbose, process.stdout, append));
    child.stderr.on("data", MakeCollector(name, verbose, process.stderr, append));

    const heartbeat = setInterval(() => {
      const secs = Math.round((Date.now() - startedAt) / 1000);
      console.log(`[runner] … ${name} 已运行 ${secs}s（上限 ${Math.round(timeoutMs / 1000)}s）`);
    }, heartbeatMs);
    const timeout = setTimeout(() => {
      timedOut = true;
      text = AppendCaptured(text, `\nrunner 超时：${Math.round(timeoutMs / 1000)}s\n`);
      KillProcessTree(child);
    }, timeoutMs);

    const Finish = (code, signal = null) => {
      if (settled) return;
      settled = true;
      clearInterval(heartbeat);
      clearTimeout(timeout);
      if (activeChild === child) activeChild = null;
      resolve({ name, code, signal, timedOut, ms: Date.now() - startedAt, text });
    };
    child.on("close", Finish);
    child.on("error", (error) => {
      text = AppendCaptured(text, `\nspawn 失败：${error.message}\n`);
      Finish(-1);
    });
  });
}

export function ExtractFailureEntries(text) {
  const marker = text.lastIndexOf("没过的：");
  if (marker === -1) return [];
  const summary = text.slice(marker);
  return [...summary.matchAll(/^\s*·\s+(.+?)\s+—\s*(.*)$/gm)].map((match) => ({
    name: match[1].trim(),
    detail: match[2].trim(),
  }));
}

export function ExtractFailureNames(text) {
  return ExtractFailureEntries(text).map((entry) => entry.name);
}

function SubtractMultiset(values, allowed) {
  const counts = new Map();
  for (const value of allowed) counts.set(value, (counts.get(value) ?? 0) + 1);
  const remainder = [];
  for (const value of values) {
    const count = counts.get(value) ?? 0;
    if (count > 0) counts.set(value, count - 1);
    else remainder.push(value);
  }
  return remainder;
}

export function AssessResult(result, def, strictBaseline = false) {
  if (result.code === 0 && !result.timedOut) {
    return { ...result, ok: true, baselineOnly: false, actualFailures: [], failureEntries: [] };
  }
  const expected = def.expectedFailures ?? [];
  const hasCompletedSummary = /通关冒烟：\d+\/\d+ 过/.test(result.text) && result.text.includes("没过的：");
  if (expected.length && !result.timedOut && hasCompletedSummary) {
    const failureEntries = ExtractFailureEntries(result.text);
    const actualFailures = failureEntries.map((entry) => entry.name);
    const unexpectedFailures = SubtractMultiset(actualFailures, expected);
    const resolvedFailures = SubtractMultiset(expected, actualFailures);
    if (!unexpectedFailures.length && actualFailures.length) {
      return {
        ...result,
        ok: !strictBaseline,
        baselineOnly: true,
        actualFailures,
        failureEntries,
        unexpectedFailures,
        resolvedFailures,
      };
    }
  }
  return {
    ...result,
    ok: false,
    baselineOnly: false,
    actualFailures: ExtractFailureNames(result.text),
    failureEntries: ExtractFailureEntries(result.text),
    unexpectedFailures: [],
    resolvedFailures: [],
  };
}

export function Tail(text, lines = 80) {
  const all = text.split(/\r?\n/);
  const cut = all.slice(-lines);
  return (all.length > lines ? `……（前 ${all.length - lines} 行略，--verbose 看全程）\n` : "") + cut.join("\n");
}

function InstallSignalHandlers() {
  const HandleSignal = (signal) => {
    if (interruptedSignal) return;
    interruptedSignal = signal;
    console.error(`[runner] 收到 ${signal}，正在清理当前子进程…`);
    KillProcessTree(activeChild);
  };
  const HandleSigint = () => HandleSignal("SIGINT");
  const HandleSigterm = () => HandleSignal("SIGTERM");
  process.once("SIGINT", HandleSigint);
  process.once("SIGTERM", HandleSigterm);
  return () => {
    process.removeListener("SIGINT", HandleSigint);
    process.removeListener("SIGTERM", HandleSigterm);
  };
}

function PrintList() {
  console.log("Profile（默认 quick；--changed 会按 Git 改动缩小范围）：");
  console.log("  quick      纯 Node 快测 + 命中领域的纯 Node 探针（编辑循环）");
  console.log("  prepush    完整领域探针 + 按文件风险触发 Boot/Play/Geo（推送前）");
  console.log("  full       完整 Tier 0 + 命中领域探针（集成/终验）");
  console.log("快速 Tier 0（quick 基座，不启动浏览器）：");
  for (const name of tier0Fast) console.log(`  ${name.padEnd(20)} ${testDefs[name].desc}`);
  console.log("整机 Tier 0（prepush 按风险触发；full/--tier=0 全跑）：");
  for (const name of tier0Browser) console.log(`  ${name.padEnd(20)} ${testDefs[name].desc}`);
  console.log("Tier 1（全部自动领域探针；通常优先用 --changed/--domain）：");
  for (const name of GetTier1Tests()) console.log(`  ${name.padEnd(20)} ${testDefs[name].desc}`);
  console.log("Tier 2（低频人工审查，不由 --changed 自动触发）：");
  for (const name of tier2) console.log(`  ${name.padEnd(20)} ${testDefs[name].desc}`);
  console.log("领域（--domain=名字 默认叠加 Tier 0；--domain-only=名字仅排障）：");
  for (const [key, domain] of Object.entries(domains)) {
    console.log(`  ${key.padEnd(10)} ${domain.label}`);
    for (const name of domain.tests) console.log(`    ${name.padEnd(18)} ${testDefs[name].desc}`);
    if (domain.tier2Tests?.length) console.log(`    Tier 2 建议：${domain.tier2Tests.join(", ")}`);
  }
}

export async function Main(argv = process.argv.slice(2)) {
  ValidateRegistry();
  const opts = ParseArgs(argv);
  if (opts.list) {
    PrintList();
    return 0;
  }

  let changedFiles = [];
  let inferred = {
    domains: [],
    unmatchedProjectFiles: [],
    ignoredProjectFiles: [],
    changedProjectFiles: 0,
    prepushGates: [],
  };
  if (opts.changedBase) {
    changedFiles = CollectChangedFiles(opts.changedBase);
    inferred = InferDomains(changedFiles);
    console.log(`[runner] Git 改动 ${changedFiles.length} 个；台儿庄运行时改动 ${inferred.changedProjectFiles} 个；推断领域：${inferred.domains.join(", ") || "无"}`);
    if (inferred.ignoredProjectFiles.length) {
      console.log(`[runner] 文档/源工程改动无需运行游戏测试：${inferred.ignoredProjectFiles.join(", ")}`);
    }
    if (inferred.unmatchedProjectFiles.length) {
      console.log(`[runner] 未匹配领域：${inferred.unmatchedProjectFiles.join(", ")}`);
    }
  }

  const selection = ResolveSelection(opts, inferred.domains, inferred);
  for (const name of selection) {
    if (!testDefs[name]) throw new Error(`未知测试名：${name}（用 --list 查）`);
  }
  if (!selection.length) {
    console.log("[runner] 没有需要运行的测试（无台儿庄运行时改动，或改动均为文档/源工程）");
    return 0;
  }

  const activeDomains = Unique([...opts.domains, ...opts.domainOnly, ...inferred.domains]);
  const recommendations = GetTier2Recommendations(activeDomains);
  if (recommendations.length) console.log(`[runner] 本次另建议人工审查 Tier 2：${recommendations.join(", ")}`);
  const profileLabel = opts.tier !== null ? `legacy-tier-${opts.tier}` : (opts.profile ?? "quick");
  console.log(`[runner] profile=${profileLabel}，共 ${selection.length} 个，预计 ${FormatDuration(EstimateSelectionSeconds(selection))}：${selection.join(", ")}`);
  if (opts.dryRun) {
    console.log("[runner] --dry-run：只展示选择，不执行测试");
    return 0;
  }
  PreflightSelection(selection);

  interruptedSignal = null;
  const removeSignalHandlers = InstallSignalHandlers();
  const results = [];
  try {
    for (const name of selection) {
      process.stdout.write(`[runner] ▶ ${name} …\n`);
      let releaseBrowserLock = null;
      let rawResult;
      try {
        if (browserTests.has(name)) releaseBrowserLock = await AcquireBrowserLock(name);
        if (interruptedSignal) break;
        rawResult = await RunOne(name, testDefs[name], opts.verbose);
      } finally {
        releaseBrowserLock?.();
      }
      if (interruptedSignal) {
        console.log(`[runner] ${name} 已中断，子进程已清理`);
        break;
      }
      const result = AssessResult(rawResult, testDefs[name], opts.strictBaseline);
      results.push(result);
      const secs = (result.ms / 1000).toFixed(1);
      if (result.ok && result.baselineOnly) {
        console.log(`[BASELINE] ${name} (${secs}s)：${result.actualFailures.length} 条历史红，未发现新增红`);
        for (const entry of result.failureEntries) {
          console.log(`  · ${entry.name}${entry.detail ? ` — ${entry.detail}` : ""}`);
        }
        if (result.resolvedFailures.length) {
          console.log(`[runner] 已转绿、应更新基线：${result.resolvedFailures.join("；")}`);
        }
      } else if (result.ok) {
        console.log(`[PASS] ${name} (${secs}s)`);
      } else {
        const reason = result.timedOut ? "timeout" : `exit ${result.code}`;
        console.log(`[FAIL] ${name} (${secs}s, ${reason})\n${Tail(result.text)}`);
        if (result.baselineOnly && opts.strictBaseline) console.log("[runner] --strict-baseline 将历史红计为失败");
        if (opts.failFast) break;
      }
    }
  } finally {
    removeSignalHandlers();
  }

  if (interruptedSignal) return interruptedSignal === "SIGINT" ? 130 : 143;
  const passed = results.filter((result) => result.ok && !result.baselineOnly);
  const baselined = results.filter((result) => result.ok && result.baselineOnly);
  const failed = results.filter((result) => !result.ok);
  const totalSecs = (results.reduce((sum, result) => sum + result.ms, 0) / 1000).toFixed(1);
  console.log(`[runner] 通过 ${passed.length}，历史基线 ${baselined.length}，失败 ${failed.length}，共 ${totalSecs}s`);
  if (failed.length) {
    console.log(`[runner] 未通过：${failed.map((result) => result.name).join(", ")}`);
    return 1;
  }
  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileHere;
if (isMain) {
  Main().then((code) => {
    process.exitCode = code;
  }).catch((error) => {
    console.error(`[runner] ${error.message}`);
    process.exitCode = 2;
  });
}
