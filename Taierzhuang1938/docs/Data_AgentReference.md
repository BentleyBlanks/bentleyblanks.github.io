# Taierzhuang1938 系统参考

从 [项目入口](../AGENTS.md) 按任务查阅。本文件保留原入口的完整系统路由与分册导读；代码路径相对 Taierzhuang1938/，导读中的文档位于 docs/。数值和文件数量以当前源码为准；历史事故说明不构成新的执行步骤。

## 操作参考

头发胡子测试场：`?hair=1` → `Data_HairRange` / `Script_HairRangeField` / `Script_HairRange`；导向插值发丝、发片、头发壳、胡子发片与头骨挂接见 [头发系统](Data_HairSystem.md)。不是完整 UE Groom 移植；验证 `HairGroomTest` / `HairRangeBrowserTest`。

布料测试场：`?cloth=1` → `Data_ClothRange` / `Script_ClothRangeField` / `Script_ClothRange`，独立预设 `Data_Tuning_ClothRange`、风压 `Script_ClothLabSimulation`。厚棉被、门帘、锦旗及隔离契约见 [布料测试场](Data_ClothRange.md)；旧被子默认值保持不变。

可炸断枯树：`Data_BreakableTreePlacements` / `Script_BreakableTrees`；
布设、断裂资产、物理与回归入口见 [枯树说明](Data_BreakableTrees.md)。

贴图管理：`TextureManager.html` / `Script_EditorTextures`；导入设置、发布编码与程序化预览见 [贴图导入器](Data_TextureImporter.md)，验证 `Script_TextureImportTest` / `Script_TextureManagerBrowserTest`。
第一关硝烟与燃烧残骸：`Data_FirstLevelSmokeOrigins` / `Script_FirstLevelSmokeOrigins` → [烟柱实体源头](Data_FirstLevelSmokeOrigins20260927.md)；`Script_FirstLevelSmokeOriginsTest` 验证出口、道路与独立火焰池。

### 出图（优先复用的入口；输出落 `_shots/`）

```powershell
node Taierzhuang1938/Script_ShotTest.mjs                        # 正片固定镜头（--probe / --only=名字）
node Taierzhuang1938/Script_DressingShot.mjs --phase=5 --x=...  # 布设自验：任意机位拍当前城
node Taierzhuang1938/Script_WeaponShot.mjs                      # 从独立枪械检查台生成四宫格
node Taierzhuang1938/Script_TzmShot.mjs --id Type89Tank         # TZM 三视图；姿态图 Script_ActorPoseShot.mjs
```

### 性能与调试

```powershell
node Taierzhuang1938/Script_ProfileCli.mjs --view=bunker --frames=300 --label=bunker_after
node Taierzhuang1938/Script_ProfileCli.mjs --view=front --live --seconds=8   # 真 rAF：帧率与「浏览器侧」只有这条可信
node Taierzhuang1938/Script_ProfileCli.mjs --stage=14 --view=front --cpuprofile
node Taierzhuang1938/Script_ProfileCli.mjs --print=Taierzhuang1938/_shots/Profile/Profile_x.json
node Taierzhuang1938/Script_ProfileCli.mjs --view=front --live --seconds=8 --record --label=front   # 另存逐帧录制 Profile_front.rec.json
node Taierzhuang1938/Script_ProfileCli.mjs --print=Taierzhuang1938/_shots/Profile/Profile_front.rec.json --frame=worst   # 单帧表 + 时间轴；--range=a-b 汇总一段
node Taierzhuang1938/Script_ProfileCli.mjs --print=<面板保存的录制.json>   # 用户发来的录制：先看「结论（stat unit）」段与机器忙闲；--all-frames 连暂停帧一起算
node Taierzhuang1938/Script_FrameProfileTest.mjs   # 整帧 CPU/GPU 剖析：逐项消融 GI/SSAO/阴影/MSAA
node Taierzhuang1938/Script_FirstLevelFrameProbe.mjs --label=x   # 第一关三机位帧取证（CPU/GPU 分桶、GC、日军位移）
node Taierzhuang1938/Script_FirstLevelFrameProbe.mjs --strict    # 同 §17.1 口径：3394×1348/high、dt=0、逐 pass GPU/submit/draw 归账（可加 --ablate= / --root=）
node Taierzhuang1938/Script_FirstLevelFrameProbe.mjs --counts    # 只数不计时：draw / traverse / updateWorldMatrix 节点访问（有负载的机器上唯一可信的对照）
node Taierzhuang1938/Script_FirstLevelFrameProbe.mjs --cpuprofile ; --live ; --shot ; --diff=a,b
node Taierzhuang1938/Script_FrameDebugCli.mjs --view=front --find=名字 --event=#编号 --textures   # 单帧逐 DC：事件详情/纹理/状态
node Taierzhuang1938/Script_FrameDebugCli.mjs --view=front --pixel=x,y --pass-images             # 谁画了这个像素、各 Pass 结束画面
```

**命令行剖析 `Script_ProfileCli.mjs`**：起一次浏览器、摆好机位、开剖析器跑一段，
把**和编辑器面板一模一样的那几张表**打到终端上（整帧/主线程/GPU 抬头、CPU 分层表
含矩阵访问与堆分配、GPU 逐 pass 含提交 CPU/draw/三角、最差帧取证、事件、场景普查）。
参数：`--view=bunker|front|frontEast|x,y,z,yaw,pitch`（三个预设与
`Script_FirstLevelFrameProbe` 共用 `Script_FrameProbeViews.mjs`）、`--stage=<编号或 id>`
（第一关阶段跳转）、`--url=a=1&b=2`（追加查询串）、`--frames=300` 或 `--live --seconds=5`、
`--quality/--width/--height`、`--label/--json`、`--print=<文件>`（只排表，不起浏览器；
面板的「导出快照 JSON」也能读）、`--cpuprofile`（CDP 采样，另打自身耗时前 40）、
`--record`（另存整条逐帧录制 `.rec.json`，面板「加载录制」能读回来逐帧翻）；
`--print=<录制文件>` 再加 `--frame=<帧号|worst>`（这一帧的表 + 最长的 B/E 实例与 GPU 分段）
或 `--range=a-b`（只汇总这一段），口径与面板选帧 / 拖选同一个 `SummarizeFrames`；
默认只算「游戏中 + 过场」帧（`--all-frames` 全算），`--target-fps=60` 改预算线。
**读用户的录制先看「结论」段**：卡在哪一边、预算与卡顿、**机器忙闲**（慢 1.6 倍以上 = 别的程序在抢 CPU，
毫秒数整体被放大，先排除这一条再谈优化；2026-10-14 那份 20 fps 录制一半的损失就是这个）。
结果落 `_shots/Profile/`（忽略目录）。
**`--frames` 那条路每帧要让出一次 event-loop**（否则 GPU 计时查询收不回来），
所以整帧间隔不是真帧率；要看帧率用 `--live`。
冒烟 `Script_ProfileCliTest`（tier 2 的 perf 档，不进自动门禁）。

**实机常驻剖析器**：编辑器面板「调试 → Profiler」弹独立窗口，玩法照跑
（第四版对标 UE stat unit / Insights：读数条写「卡在哪」、预算线、机器忙闲、渲染统计〔材质切换/变体重算/µs per draw〕、
计数器、事件标记、抓一帧 draw 清单、游戏内 JS 函数采样〔`Script_ProfilerSampler`，要 `Document-Policy: js-profiling`，本地预览有、线上没有〕；
CPU 逐系统含子桶 / GPU 逐 pass / 掉帧取证 / GC / 场景节点普查），
照 Unity Profiler 做了**录制与回放**：暂停冻住环形缓冲、点帧图选一帧看这一帧的表与时间轴
（每一对 B/E 一条、GPU 分段一行）、拖选一段看 avg/p95/max、逐帧/跳尖峰、存读录制 JSON。
**没有页面内面板**（用户点名去掉的）。内核 `Script_Profiler.mjs` +
显示层 `Script_ProfilerReport.mjs` + 面板 `Script_EditorProfiler.mjs`，
回归口 `Script_ProfilerTest`（浏览器）+ `Script_ProfilerRecordingTest`（纯 Node，录制口径）；口径与读法见 [编辑器套件](Data_EditorSuite.md) 的 Profiler 节
与 [渲染管线](Data_TechRenderPipeline.md) §17.11；
调试页 `Probe.html` 把材质 / 光照 / 后处理单独摆出来看。

**单帧绘制调试器**：同组的 **Frame Debugger** 独立窗口捕获并冻结完整渲染帧，逐 DC/Pass 回放，查看 CPU/GPU 耗时、MRT/深度输出、网格、Shader/状态/纹理；关闭恢复模拟。入口、计时口径、WebGL 平台边界和回归命令见 [Frame Debugger](Data_FrameDebugger.md)。核心为 `Script_FrameDebugger` / `Script_FrameDebugGl`，窗口为 `Script_EditorFrameDebugger`；**agent 查渲染 bug 用 `Script_FrameDebugCli` 或页面内 `Tengxian.FrameDebug`**（纯 JSON：筛事件、事件详情、原始像素值、像素历史、Pass 结束画面，见该分册「Agent 接口」）；`Script_FrameDebuggerTest` 验证真实 GPU 像素回放与恢复。


## 路由表：改哪个系统，动哪些文件，先读哪份分册

### 通用近爆反馈
- `Script_Combat.BlastFeedback`：实弹与剧情爆破共用的感知事件。
- `Script_CameraShake` / `Data_Tuning_Player.CAMERA_SHAKE.explosion`：定向冲击与独立余震。
- `Script_AudioWiring.Blast` / `Script_Audio.BlastHearing` / `Data_Tuning_Audio.BLAST_HEARING`：距离、威力、遮挡与有限耳鸣包络。
- 人头上有多响 / 第一人称身体反应 / 耳朵受损（2026-10-21，`phase.blastReaction` 开关）：`Script_BlastExposure`（装药量 + 距离 → 峰值超压 / dB / 各反应强度，纯规则）、
  `Script_BlastFlinch`（扭头 / 低头 / 歪头 / 缩身 / 眨眼闭眼 / 收枪 / 手抖 / 恍惚 / 喘与心跳，`Player.flinch`）、`Script_AudioEarTrauma`（左右耳分开的听力损失 + 稳定耳鸣，`Audio.SetEarModel("trauma")`），
  数在 `Data_Tuning_BlastReaction`；回归 `Script_BlastReactionTest` / `Script_BattleReactionRangeBrowserTest`。
- 冲击波推人（2026-10-28）：`Script_BlastKnockback`（Δv、分档、撞击钝伤，纯规则）+ `Script_PlayerKnockback`（推一把 / 倒地 / 掀飞 / 滑 / 躺 / 爬起来，`Player.knock`），
  入口 `Combat.Blast` → `Player.BlastKnockback`，数在 `Data_Tuning_BlastKnockback`；回归 `Script_BlastKnockbackTest`；见 [冲击波推人](Data_BlastKnockback.md)。
- 说明与验收：[通用近爆反馈](Data_BlastFeedback.md)、[人物战场反应测试场](Data_BattleReactionRange.md)。

### 引导 / 主循环
- **每帧调度表（2026-11-01）**：`Frame` = 冻结判断 → 帧头 → 按模式分派；正常游戏 33 步、18 条先后规则在 `Data_FrameSchedule`，步骤函数 `PlayStep<Id>(ctx, f)` 在 `Script_FrameSteps{Player,World,Rules,Present}`，模式在 `Script_FrameModes`，都从 `Script_Main` 的工具箱 `ctx` 取主文件里的状态与函数。见 [每帧调度表](Data_FrameSchedule.md)，门禁 `FrameScheduleTest`。
- **调试口 window.Tengxian（2026-11-01）**：`Script_DebugApi.InstallDebugApi(ctx)` 装配；`Debug` 三组在 `Script_DebugApi{Player,World,Mission}`；名字登记在 `Data_DebugApiKeys.json`，门禁 `DebugApiTest`。见 [调试口](Data_DebugApi.md)。
- **测试场与玩法时钟（2026-11-01）**：九个测试场的网址开关与通用待遇在 `Data_SandboxRanges`，场地 / 建什么 / 每帧排在哪 / 慢放与相机钩子在 `Script_SandboxRanges` 的插件里；Frame 开头只向 `Script_GameClock` 要这一帧的玩法时间。见 [测试场与玩法时钟](Data_SandboxRanges.md)，门禁 `SandboxRangesTest`。
- `Script_Main.mjs` —— 装配层：启动顺序、关卡流程、每帧调度、输入接线。
  **任何规则不许写在这里**——规则在 Script_Ai / Script_Player / Script_Story / Data_*。
- 2026-10-06 加载报纸新增 11 套独立 Normal / RoughnessMask，后台 PBR、按期加载、失败保留原图；入口与烘焙/验证见 [加载报纸材质](Data_BootPaperPbr.md)。
- `Script_BootPaper` / `Data_BootPapers` —— 加载画面的战前报纸剪报（每次开机随机一张，左下角史料摘录）。拖拽期间加载链在 `NextFrame` 边界让出主线程，松手 / 取消 / 失焦 / 隐藏后继续；下载和已提交的 GPU 编译仍可进行。`MaterialLibrary.PrepareStepsAsync` 通过 `Script_TextureBaker` 单 Worker 烘焙，传回原始字节后沿用同步接口的贴图设置，完成后销毁 Worker；不可用时保留同步退路。东关按院落分段构建。验收 `Script_BootInteractionTest`：真实加载中鼠标拖动帧间隔与输入延迟、Worker 字节一致性、失焦恢复和加载完成，截图 / 指标只写忽略目录 `tmp/BootPaper/`。
- 先读：`docs/Data_TengxianIntegration.md`（模块契约与推定值索引）。

### 第一关《往南的路》

需求来源是 Notion `2026.09.19` 采用稿（[转录](Data_FirstLevelRebuildSource20260919.md)），跨包接口冻结在
[分包契约](Data_FirstLevelRebuild20260919Contract.md)。范围决定、逐阶段通过条件与未做项见
[重构验收](Data_FirstLevelRebuildAcceptance.md)；空间坐标见[空间拓扑](Data_FirstLevelTopology20260919.md)；
配音见[配音同步](Data_FirstLevelVoiceSync20260919.md)。**旧的军列开场、屋内伏击、2026.09.14 拓扑都已下线**，
相关旧文档只作历史查证。

**编排层（表，不是脚本）**

- `Data_FirstLevelMissionStages`：18 个公开阶段目录。`Data_FirstLevelMission` / `Data_FirstLevelMissionGates`：
  27 个内部执行步骤、每步的 requirements、`MISSION_FACT_GATES`（距离门一律 `GateNear`）、遭遇组与激活条件、
  `MISSION_SCENARIO_SIGNALS`。运行时只读表，只许一处按表 `SpawnEncounter`。门禁：`Script_MissionGatesTest`。
- `Data_Tuning_FirstLevel` 是数值总入口，按段分表：`Data_Tuning_FirstLevelFront` / `…Mid` / `…End`
  （Mid 那一份**不从入口 re-export** —— 会成求值期的环，需要它的模块直接 import）。
- 阶段跳转：`await window.Tengxian.Debug.FirstLevelJump(1)`（1–18 或目录 id），`Debug.FirstLevelStages()` 查目录。
  状态里的 `phaseNumber/phaseId/phaseCount` 是公开阶段，`stage` 是当前内部步骤。详见 [阶段跳转](Data_FirstLevelStageJump.md)。

**空间（纯数据）**

- `Data_FirstLevelMissionTopology`：四区锚点与路线（`MISSION_STAGE_ANCHORS` / `MISSION_STAGE_ROUTES` /
  `MISSION_REAR_*`）、北沙河 `MISSION_NORTH_RIVER`（含浅滩与断面函数）、路桥 `MISSION_SOUTH_BRIDGE`、
  浮桥 `MISSION_PONTOON_BRIDGE`（2026-09-30 取代铁路桥；钢桥常量退役为 `MISSION_RAIL_BRIDGE_LEGACY`）、接收院 `MISSION_RECEPTION_SPACE`、15A/B/C 走廊。
- `Data_FirstLevelMissionLayout`：体块、gates、`MISSION_SCENARIO` 三态（掩蔽部完好/坍塌/北门夜景）、
  `MISSION_ANCHORS`、`MISSION_ROUTES`、`MISSION_PLACEMENT`、`bounds`。**scenario 体块不在 `blocks` 里，
  净空检查要分态单独扫。** `Data_FirstLevelMissionTerrain` 是共享高度场；室外地面不用盒体，桥面属于结构。
- `Data_FirstLevelMissionTrenches` + `Script_TrenchPlan` / `Script_TrenchSpline`：样条壕沟（见 [壕沟样条 PCG](Data_TrenchSpline.md)）。
- `Data_TrenchSurface` + `Script_TrenchSurfaceMaterial` / `Script_TerrainContact`：湿泥高度层、石土接触融合、碎石与枯草（见 [壕沟表面](Data_TrenchSurface.md)）。
  `Data_FirstLevelMissionFortifications` / `Script_FirstLevelMissionFortifications`：地面工事，经 `BuildSink` 分区合批
  （见 [工事布设](Data_FirstLevelFortifications.md)）。
- 门禁：`Script_FirstLevelSpaceTest`（锚点/路线净空、人缝、夹道、桥、河、夜景、军列下线、bounds）、
  `Script_FirstLevelMissionTopologyTest`（分区单调、锚点归区、走廊）、`…TopologyBrowserTest`（真实物理通行）。

**运行时与三个玩法包**

- `Script_FirstLevelMissionRuntime` / `Flow` / `Checkpoint` / `StageJump` / `Column` / `View` / `People` /
  `Transition` / `LeaderGuide`：装配、事实记录、担架队与车、实例化人群。运行时对各玩法包**只留薄钩子**
  （自己步骤的 `Enter` 分支与 `Update` 段那几行）。
- 阶段 1–7（[说明](Data_FirstLevelFront20260919.md)）：`Script_OpeningStoryboards`（01/02 掩蔽部整拍，
  `FirstLevelBunkerShow`）、`Script_FirstLevelCollection`（背坡集结处、借火戏、上担架）、`Script_FirstLevelFrontShow`（总线）、
  `Script_FirstLevelFrontPressure` + `Data_FirstLevelFrontPressure`（02–05 前沿压力表，[敌军 AI §20](Data_EnemyAi.md)）、
  `Data_Tuning_FirstLevelFront`、`Script_FirstLevelFrontTest`、`Script_FirstLevelCampaignFront`。
- 01–06 重构（2026-09-23 起，契约 [01–05 重构契约](Data_FirstLevel0105Refactor20260923Contract.md)；每个系统的口径文档与回归口见紧接着的
  索引）：03–05 导演 `Script_FirstLevelFrontBattle`、前沿对白场景 `Script_FirstLevelFrontScenes`；01 背景兵
  `Script_FirstLevelBackdropSquads`；战车 `Script_FirstLevelTankBrain` / `Script_FirstLevelTankRuntime` / `Script_TankAudio` / `Data_Tuning_Tank`
  （[战车](Data_FirstLevelTank20260923.md)）与可破坏掩体 `Script_FirstLevelFrontBreakables`；声景 `Script_FirstLevelMissionBattleSound` +
  `Script_BattleArtillery`（[音频接线](Data_AudioWiring.md)「二之三」）；开场动作库 `Script_OpeningStoryboardAnimation` / `Script_OpeningProps`
  （[开场动作库](Data_OpeningClipLibrary20260923.md)）。
- **01–06 重构（2026-09-23 起）新增的系统**（2026-11-01 从项目入口迁来，原文未改），写法是「入口 → 口径文档 → 回归口」。敌军、口型、声景的新行为挂在任务侧开关上，只在 01–06 的步骤里打开、07 以后不变；IJA06 进了全游戏的匿名日军池；其余例外写在各文档里：
  - 敌军威胁评估与躲雷（2026-09-27）：选目标按「距离 ÷ 威胁权重」，名额只管扣扳机不管眼睛；被玩家拿枪指着会转向、禁火的人会自卫、`wakeOnThreat` 待命兵被惊动就醒；日军躲手榴弹。数在 `Data_Tuning_AiPerception.THREAT` / `Data_Tuning_Ai.GRENADE_EVADE` → [敌军 AI §21](Data_EnemyAi.md) → `Script_AiAimedAtBrowserTest`（`--root=` 量改前）、`Script_AiGrenadeEvadeBrowserTest`、`Script_AiPerceptionTest`。
  - 敌军前沿压力相位表与授权射击点：`Data_/Script_FirstLevelFrontPressure`（`FRONT_PRESSURE_PHASES` 按任务事实切相位；环境射击只打 `FRONT_FIRE_POINTS`，`baseAccuracy 0`、不进 TTK 账）→ [敌军 AI §20](Data_EnemyAi.md) → `Script_FirstLevelFrontPressureTest`（纯 node）、`Script_FirstLevelEnemyIdleProbe.mjs --stage-from=3 --stage-to=6 --gate`（闸只管 03–05，口径见契约 §8 v1.6）。
  - 01 背景兵：`Data_/Script_FirstLevelBackdropSquads`（遭遇组 `bunkerBackdrop`，人与路线取 Space 名册，走完路线出视野再收走）→ 敌军 AI §20.5 → 同上 FrontPressureTest。
  - 战车大脑与两段毁伤：`Script_FirstLevelTankBrain`（纯规则）+ `Script_FirstLevelTankRuntime` + `Data_Tuning_Tank` + `Script_TankAudio`，`Intact → MobilityKill → Disabled` → [战车](Data_FirstLevelTank20260923.md) → `Script_FirstLevelTankBrainTest`（纯 node）、`Script_Type89DamageTest`、`Script_FirstLevelTankProbe.mjs`（浏览器专项）。战车露面 / 为什么要集束弹 / 往哪扔的对白（09-27 用户追加 `TankHeard` `TankArmor` `BundleWhy` `BundleBrief`）见同文末节。
  - 骨骼口型与离线口型轨：`Model_Lugou*Facial.glb`（13 根 `Face_*` 骨，不用 morph）、`Audio/FirstLevel/Data_FirstLevelFaceTracks.json`（按录音 sha256，`Script_FirstLevelFaceTrackBake.py` 烘）、`Script_FirstLevelSpeakerBinder` / `Script_SpeakerHeadLayer`；步骤 `FIRST_LEVEL_FACE_STEPS` 之外只留班组四人的嘴 → [说话人面部](Data_CharacterSpeech.md) → `Script_CharacterSpeechTest`、`Script_CharacterSpeechBrowserTest`。
  - 开场动作库与道具轨：`Animation/OpeningStoryboards/`、`Script_OpeningStoryboardAnimation`、`Script_OpeningProps` → [开场动作库](Data_OpeningClipLibrary20260923.md) → `Script_OpeningStoryboardsTest`（纯 node）、`Script_OpeningClipsBrowserTest`。
  - IJA06（标准日军）/ NRA06（翻译）：派生模型用源模型的动作库（`Data_CharacterSelection.CHARACTER_CLIP_SOURCE_BY_MODEL`，按模型取动作一律 `rig.clipModelId || rig.modelId`）→ [选模清单](Data_CharacterSelection.md) → `Script_CharacterModelTest`、`Script_ActorPoseTest`。
  - 中远处轮番轰炸：`Data_/Script_FirstLevelAirRaid`（01 走到 `FrontPass` 起、06 为止；纯氛围不伤人，编队是 `Script_Aircraft.SetFormation` 的克隆机，声部与前线床、场外炮击共用 8 条的账并在落弹前留位）。2026-09-28 物理化：二次阻力外弹道与投弹解算（`Data_AerialBombs` / `Script_BombBallistics`）、2–9 机编队与 250 kg 级弹、离场协调转弯、按装药立方根缩放的 `Vfx.BombBlast`（专用池 `bombSmoke`）→ [01–06 中远处轮番轰炸](Data_FirstLevelAirRaid20260926.md) → `Script_FirstLevelAirRaidTest` / `Script_BombBallisticsTest`（纯 node）。
  - 声景分层与剧情档耳鸣：`Script_/Data_FirstLevelMissionBattleSound`（远处扇区交火、01 渐强）、`Script_BattleArtillery`（场外近落弹）、壕沟 / 防炮洞空间档、压制下的喘息心跳、`Script_Audio.DeafenFirstLevel` 两档耳鸣，开关 `audio.firstLevelSoundscape` → [音频接线「二之三」](Data_AudioWiring.md)、[通用近爆反馈](Data_BlastFeedback.md) → `Script_FirstLevelBattleSoundTest`（纯 node）、`Script_AudioWiringTest`、`Script_AudioTest`。
  - 整场配音切句定位播放与班组本人喊话：见下面第一关配音那一条与 [配音同步 §0](Data_FirstLevelVoiceSync20260919.md) → `Script_FirstLevelVoiceTest`（配音资产变化加 `--audio`）、`Script_FirstLevelVoicePerspectiveTest`。
  - 03–06 说话人手势：`Data_FirstLevelSpeakerGestures`（逐句表，45 句里 21 句做手势）+ `Script_SpeakerGestureLayer`（挂在 `SpeakerHeadLayer` 下，按 `rig.facial.lastSpeech` 认句子，只动手势那条胳膊；开枪、白刃、担架、导演接管时不做，07 以后没有这一层）+ `Script_SpeakerGestureClips`（`Animation/SpeakerGestures/`，NRA02 / NRA05 各 10 条单臂 clip，01–06 首次用到才加载），数值在 `Data_Tuning_CharacterSpeech.SPEAKER_GESTURE` → [说话人面部「Speaker gestures (03-06)」](Data_CharacterSpeech.md) → `Script_SpeakerGestureTest`（纯 node）、`Script_SpeakerGestureClipsBrowserTest`、`Script_SpeakerGestureLayerBrowserTest`（改 03–06 站位或朝向后要跑；固定被拒的句子必须列进它的 `KNOWN_REFUSALS`）。
  - 04 / 05 检查点冷启动驱动：`Script_FirstLevelMissionBrowserTest.mjs --campaign --stage-from=4|5 --stage-to=6 [--bomb-first]`；起步现场按连续流程重建（`Script_FirstLevelMissionStageJump` + `Data_FirstLevelMissionStages` 的 `FIRST_LEVEL_STAGE_CLEARED_ENEMIES` / `FIRST_LEVEL_CHECKPOINT_FRONT_LOST` / `FIRST_LEVEL_CHECKPOINT_ENEMY_POSTS`）；03–06 驾驶器默认开「玩家反射」（`--no-reflexes` 关），敌军空转探针仍默认旧驾驶器 → [01–05 重构契约](Data_FirstLevel0105Refactor20260923Contract.md) §8 v1.10 → TestRunner 的 `FirstLevelFrontCheckpoint04Test`、`FirstLevelFrontCheckpoint05Test`、`FirstLevelFrontCheckpoint05BombFirstTest`。
  - 01–06 音频节点门：进门预算 `NODE_BUDGET` 仍 120，01–06 实时峰值护栏 150（护栏不是预算，回归看账面差 0 与过期未收）；引擎每帧按音频时钟清账（`SweepExpiredVoices`，这处记账修复对全引擎生效、不挂开关）→ [音频引擎 §7.5](Data_AudioEngine.md)、契约 §6 → `Script_FirstLevelAudioNodeBudgetTest`（浏览器，约 6–8 分钟）。
- 阶段 8–14（[说明](Data_FirstLevelMid20260919.md)）：`Script_FirstLevelVillageBlock`（08/09/10）、
  `Script_FirstLevelTransferCart`（11–14 的分流、装载额度、上车与卸担架）、`Data_Tuning_FirstLevelMid`、
  `Script_FirstLevelMidTest`、`Script_FirstLevelCampaignMid`。
- 阶段 15–18（[说明](Data_FirstLevelEnd20260919.md)）：`Script_FirstLevelEndCast`（公共真人/布景层，零 three）、
  `Script_FirstLevelQuietMarch`（15A/15B）、`Script_FirstLevelReception`（15C/16/17）、`Script_FirstLevelBridge`（18 桥头）、
  `Script_FirstLevelNightGate`（18 夜入北门）、`Script_FirstLevelNightLights`（夜景点光，唯一带 three 的一只）、
  `Data_Tuning_FirstLevelEnd`、`Script_FirstLevelEndTest`、`Script_FirstLevelCampaignEnd`。
- 18 浮桥（[说明](Data_PontoonBridge.md)，2026-09-30 取代铁路桥；2026-10-01 第二轮：船读得出来 / 射位挪到水边 / 被炸段北移到河心 z 122，见 §11）：`_blender/Script_BuildPontoonBridge.py` + `_blender/Script_ExportPontoonBridgeTerrain.mjs`
  （Blender 烘 `Model/Model_PontoonBridge.glb` + `Model/Data_PontoonBridge.json`）、`Script_PontoonBridgeSet`（模型 / 三态 / 起爆时间线，带 three）、
  `Data_PontoonBridgeDemolition`（地址、材质、特效分量）、`Script_PontoonBridgeTest`、`Script_PontoonBridgeShots`。钢桁架铁路桥（[说明](Data_RailBridge.md)）退出 18、文件保留：
  `Script_BuildRailBridge.py` / `Script_RailBridgeSet` / `Data_RailBridgeDemolition` / `Script_RailBridgeShots`，`Script_RailBridgeTest` 只剩模型自检。
- 驾驶脚本公共层 `Script_FirstLevelCampaignKit`：`ParseCampaignArgs` / `OpenCampaign` / `CloseCampaign` /
  `CaptureFailure` / `CheckVoiceAssets` / `InstallInputDriver` / `CampaignActions(ctx)`（`JumpStage` `Capture`
  `CaptureFocus` `WaitOutCutscene` `Route` `Interact` `RetryCampaign` `WaitStage`）。允许的起止以 `ParseCampaignArgs` 为准
  （2026-09-25：连续驾驶从 1 / 3 / 6 起，8 / 11 / 15 / 18 只配 `--stage-jumps`；`--stage-to` 收 `CAMPAIGN_SEGMENT_ENDS` = 2 / 3 / 6 / 7 / 14 / 18）。
  `OpenCampaign` 开的页面 `page.evaluate` 带返回值体积闸（2026-10-01，`GuardEvaluateResults` / `EVALUATE_RESULT_LIMIT`）：页面函数把活的引擎对象
  （player、actor、Object3D）带回 node 时，在页面里就报出路径与类型，不再拖到 Playwright 管道里 `ERR_STRING_TOO_LONG`。只改状态、不要返回值的
  页面函数写花括号体（`view=>{Object.assign(player,view);}`），表达式体会把 `Object.assign` 的返回值整个回传。

**人群、遗体与外观**

- `Script_FirstLevelMissionPeople`：担架员/伤员角色、抬运握持校正、停步接地、警戒观察、按距离降动画频率。
  `MissionTrainLifePose`（在 `Script_FirstLevelMissionTrainLife`，名字是军列时代的遗留）现在是全项目共用的
  程序化姿态层，`ActorStandIdle` / `MissionAftermath` / `NpcGuideGesture` / `P012CastAppearance` 都在用。
- `Data_FirstLevelMissionFront`：前沿增援、沿途火力、友军据点与战场遗体布局；`FRONT_ASSAULT` / `FrontAssaultLane`
  是跃进冲击的跳线与落点几何。`Script_FirstLevelMissionAftermath`：八种烘焙姿势按实例化三级距离层绘制
  （全模 / 5 cm / 14 cm 聚类），材质克隆自人物材质（`Script_Materials.CloneShadedMaterial` —— 别与蒙皮网格共用
  同一材质对象，three 会每次切换 skinning/instancing 重算着色器参数；克隆体按 `Script_MaterialPatches.PatchesOf`
  重新 `ApplyPatches`，抄钩子会出孪生程序）。距离与聚类粒度在 `Data_Tuning_FirstLevel.MISSION_PEOPLE_TUNING`。
- `Data_FirstLevelMissionCrowd`：院落/转运区分散停靠点、错峰汇流与轻伤员等候区。
  `Data_FirstLevelMissionCivilianAftermath`：房屋周边平民遗体，不进 AI、碰撞与伤亡计数，
  验收 `Script_FirstLevelMissionAftermathTest`。
- `Script_ActorStandIdle` / `Data_Tuning_ActorIdle`：站住的人身上的程序化待机叠加层（呼吸、重心倒换、扫视，
  两骨 IK 钉脚）。中性站姿 clip 尚未交付，`Script_FirstLevelP012CastAppearance.InstallP012ActorMotion` 先把站定的人
  的 clip 定格。需求见 [P012 动作需求](Data_FirstLevelP012AnimationNeeds.md)，验收
  `Script_FirstLevelP012AnimationTest`。

**对白与配音**

- `Data_FirstLevelMissionDialogue` 是 cue id 的唯一来源；`Data_FirstLevelJapaneseSpeech` 存日语假名（不进字体字表）；
  `Data_FirstLevelMissionVoiceTiming` 存具名事件；`Data_FirstLevelMissionVoiceAlignment` / `…GuideVoiceAlignment`
  由强制对齐脚本写回。播放器 `Script_FirstLevelMissionVoice` 每句发一条 `Line` 事件，玩法包靠它把动作对到台词上。
- 烘焙 `Script_SeedAudioFirstLevelBake`（密钥只从 `VOLCENGINE_API_KEY` 读，每段一个请求一条 mp3，
  `--dry` 审清单、`--prune` 删下线 cue）；对齐 `Script_FirstLevelVoiceAlign.py`。
  门禁 `Script_FirstLevelVoiceTest`（加 `--audio` 验实际资产）。
- 01–06（2026-09-23 起）整段录音按句切开、各句从说话人位置播：定妆参考音 `Data_FirstLevelVoiceCast` + `Script_SeedAudioCastBake`，
  导演表 `Data_FirstLevelDialogueDirection`，多声部播放器 `Script_DialoguePlayer`（`voice.PlayScene / PlayLine / Speech`）；班组本人喊话
  `Script_SeedAudioSquadBarkBake`（声库键 `<key>@<who>`）。口径 [配音同步 §0](Data_FirstLevelVoiceSync20260919.md)。
- 说话人的脸：01–06 每个说话人都有骨骼面部（`Model_Lugou*Facial.glb`），口型读离线口型轨，`Script_FirstLevelSpeakerBinder` 管「谁在说 → 哪具身体」，
  驱动在 `Script_CharacterFacialAnimation` / `Script_SpeakerHeadLayer`，没有口型轨时退回 `Script_SpeechEnvelope`。见 [说话人面部](Data_CharacterSpeech.md)。

**帧取证与入口**

- `node Taierzhuang1938/Script_FirstLevelFrameProbe.mjs --label=<名字>`：三机位（`bunker` 掩蔽部 / `front` 前沿朝北 /
  `frontEast` 同位朝东）的 CPU 分桶、GPU 分段、GC、draw call 与日军位移，结果落 `_shots/FirstLevelFrame/`。
  五个模式：`--strict`、`--counts`、`--cpuprofile`、`--live`、`--shot` / `--diff=a,b`。机位与 `Script_ProfileCli`
  共用 `Script_FrameProbeViews`。账与结论在 [渲染管线](Data_TechRenderPipeline.md) §13.9。
  `Debug.FirstLevelMissionRuntime()` 直接给运行时对象。
- 当前入口直接覆盖 `?whitebox=p012`；`p012-archive` 只供旧模型、调试与共享组件回归，不作为新版验收。
- 本地通关：`node Taierzhuang1938/Script_FirstLevelMissionBrowserTest.mjs --campaign`（分段加
  `--stage-from=8|11|15|18 --stage-jumps` 或 `--stage-to=7`）。截图与过程 JSON 留在忽略目录 `_shots/`。
- `Script_FirstLevelMissionPresentationTest`：独立夹具验抬运与停步握持、双脚接地、警戒走动、右键射击、
  机枪后坐与土坡爆炸遮挡；不能替代真实通关。

### 渲染管线 / GI / 灯光天空

**先读 [`docs/Data_TechRenderPipeline.md`](Data_TechRenderPipeline.md) 的 §1「帧图与模块契约」**
—— 那是渲染侧唯一的接入说明（加 pass / 加材质补丁 / 加调试视图的三条登记路都在 §1.11，
采样器预算表在 §1.8）。正文 §2–§18 **按帧图顺序**一子系统一章，全部是现状；
设计期草案压在文末「附录 A」，不要拿它当现状。

`Script_Post.mjs` 是**帧图编排器**：持有有序 pass 列表与具名靶，公共 API 全在这里。
顺序错一条画面就「塑料」（AO 只压间接光 / 泛光在 tonemap 之前 / sRGB 在最后一趟）。
加一个 pass = 新模块 + 编排器里插一行 + `Data_Tuning_Graphics` 加一位开关。

#### 路由表：模块 → 归属章 → 回归口

| 子系统 | 模块 | 章 | 回归口 |
|---|---|---|---|
| 帧图编排 / 靶池 / FrameContext | `Script_Post.mjs`、`Script_PostCommon.mjs` | §1 | `Script_PostFrameGraphTest.mjs` |
| 采样器预算（16 个纹素单元的硬线） | `Script_MaterialPatches.mjs` | §1.8 | `Script_SamplerBudgetTest.mjs` |
| 物理大气 / 大气透视 | `Script_Atmosphere.mjs`、`Script_Sky.mjs` | §2 | `Script_AtmosphereTest.mjs`（`--shot` 出 A/B 图）；标定 `Script_AtmosphereCalibrate.mjs` |
| 深度法线预通道 + 速度 + HZB | `Script_PostPrepass.mjs` | §3 | `Script_PostFrameGraphTest.mjs`、`Script_ActorDepthTest.mjs` |
| 屏幕空间反射 | `Script_PostSsr.mjs` | §4 | `Script_SsrTest.mjs` |
| GTAO + 弯曲法线 + SSIL | `Script_PostGtao.mjs`、`Data_Tuning_Gtao.mjs` | §5 | `Script_GtaoTest.mjs` |
| 室内天光遮蔽（第一关屋里暗于屋外，乘进 AO 图） | `Script_InteriorSkyOcclusion.mjs`、`Data_FirstLevelInteriors.mjs`、`Data_Tuning_Lights.INTERIOR_SKY` | §5.11 | `Script_FirstLevelSkyGradeTest.mjs`、`Script_FirstLevelSkyGradeBrowserTest.mjs` |
| 第一关天空云层 / 专属调色 / 曝光锚点 / 关尾夜 | `Script_Sky.mjs`（`CloudDeck`、`firstLevelBattleDay` / `firstLevelNight`）、`Data_Tuning_Camera.mjs`；量差距 `_import/Script_FrameGradeStats.py` | §2.10 | 同上 |
| 级联阴影 + PCSS + 接触阴影 | `Script_Csm.mjs`、`Script_ContactShadows.mjs`、`Data_Tuning_Shadows.mjs` | §6 | `Script_CsmTest.mjs` ＋ `Script_BootTest.mjs`（三角红线）；出图 `Script_CsmShot.mjs` |
| 主场景 / 材质烘焙 / 材质着色升级 | `Script_Materials.mjs`、`Script_TexBake.mjs`、`Script_MaterialShading.mjs`、`Data_Tuning_Materials.mjs` | §7 | `Script_MaterialUpgradeTest.mjs`（`--shot`） |
| 分层地形材质（splat / 纹理数组 / 远近平铺 / 去重复 / 陡坡侧投影） | `Script_TerrainMaterial.mjs`、`Data_Tuning_Terrain.mjs`、`_import/Script_BakeTerrainLayers.py` | [Data_TerrainLayers.md](Data_TerrainLayers.md) | `Script_TerrainLayersTest.mjs`、`Script_SamplerBudgetTest.mjs`、`Script_FirstLevelMissionFortificationsTest.mjs` |
| 第一关道具换模型 / 碎砖瓦 / 植被（干草簇、灌木、芦苇卡片图集） | `Data_/Script_FirstLevelPropDressing.mjs`、`Data_/Script_FirstLevelVegetation.mjs`、`_import/Script_BakeVegetationAtlas.py` | [Data_FirstLevelVegetationProps.md](Data_FirstLevelVegetationProps.md) | `Script_FirstLevelPropDressingTest.mjs`、`Script_FirstLevelVegetationTest.mjs`（纯 Node）、`Script_FirstLevelWhiteboxBrowserTest.mjs`、`Script_SamplerBudgetTest.mjs` |
| 贴图资产规范（命名 / 清单 / 通用烘焙 / 关卡按需集 / 体积预算） | `Data_TextureManifest.mjs`、`_import/Script_BakePbrTexture.py`、`_import/Data_TextureBakePresets.json`、`Data_LevelTextureSets.mjs`、`Script_LevelTextureSets.mjs`（`MaterialLibrary.LoadLevelSets`） | [Data_TextureAssetStandard.md](Data_TextureAssetStandard.md) | `Script_TextureStandardsTest.mjs`、`Script_BootPayloadTest.mjs`、`Script_SamplerBudgetTest.mjs` |
| froxel 体积雾 / 体积光 | `Script_PostVolumetrics.mjs`、`Data_Tuning_Volumetrics.mjs` | §8 | `Script_VolumetricsTest.mjs` |
| TAA / TAAU / FXAA / CAS | `Script_PostTaa.mjs`、`Script_PostFxaa.mjs`、`Data_Tuning_TemporalDof.mjs` | §9 | `Script_TaauTest.mjs` |
| 直方图自动曝光 | `Script_PostExposure.mjs`、`Data_Tuning_Camera.mjs` | §10 | `Script_ExposureTest.mjs` |
| 逐物体运动模糊 | `Script_PostMotionBlur.mjs` | §11 | `Script_TaauTest.mjs` |
| 散景景深 | `Script_PostDof.mjs` | §12 | `Script_TaauTest.mjs` |
| 泛光 / 太阳拖影 / 镜头光晕 | `Script_PostBloom.mjs`、`Script_PostLensFlare.mjs` | §13 | `Script_ExposureTest.mjs` |
| Composite（雾段 / tonemap / LUT / 镜头） | `Script_PostComposite.mjs`、`Script_PostGrade.mjs` | §14 | `Script_PostTest.mjs`、`Script_ExposureTest.mjs` |
| 簇状前向光照 | `Script_ClusteredLights.mjs`、`Data_Tuning_Lights.mjs` | §15 | `Script_ClusteredLightsTest.mjs`（`--node` / `--perf`） |
| 探针体 GI | `Script_Gi.mjs`、`Data_GlobalShProbe.mjs` | §16 | `Script_GiTest.mjs` |
| 画质分档 / 自动降档 | `Data_Tuning_Graphics.mjs`（含 `GRAPHICS_PROFILES` = low / medium / high / ultra，没有「白盒」档）、`Script_GraphicsProfile.mjs`、`Script_AutoQuality.mjs` | §17 | `Script_GraphicsProfileTest.mjs`、`Script_AutoQualityTest.mjs`、`Script_FrameProfileTest.mjs` |
| 白盒材质（灰表面 + 米格线 / 白盒水；白盒编辑器与场景编辑器共用） | `Data_Tuning_WhiteboxMaterial.mjs`、`Script_WhiteboxMaterial.mjs`、`Script_WhiteboxGrid.mjs` | 白盒编辑器 §6.3 | `Script_WhiteboxMaterialTest.mjs`、`Script_SamplerBudgetTest.mjs` |
| 着色器预热（进过场 / 开机 / 换人） | `Script_Main.WarmupShaders` / `WarmActorShaders` | §18 | `Script_RespawnShaderWarmTest.mjs`、`Script_BootTest.mjs`（`warm=` 只打印） |
| 全部调试视图 | `Script_PostDebug.mjs`、`Script_EditorDebugRendering.mjs` | §1.11 三条登记路 | `Script_EditorTest.mjs` |
| 第一人称自阴影 | `Script_FirstPersonSelfShadow.mjs` | §6.12 | `Script_EditorTest.mjs`（自阴影软化热切） |
| 阴影静态投影体合批 | `Script_ShadowCasterBatch.mjs`、`Data_Tuning_Shadows.STATIC_CASTER_BATCH` | §6.13 | `Script_ShadowCasterBatchTest.mjs`（纯 Node）；实机看阴影段 draw 与合批开/关逐纹素 |
| 预通道静态合批 | `Script_PrepassStaticBatch.mjs`、`Data_Tuning_Graphics.PREPASS_STATIC_BATCH`（接在 `Script_PostPrepass.Render`） | §17.17 | `Script_PrepassStaticBatchTest.mjs`（纯 Node）＋ `Script_MotionVectorContractTest.mjs`；实机看预通道 draw 与 `Tengxian.prepassStaticBatch.stats`；前沿机位开/关逐像素比不出来（烟云走墙钟，见 §17.17 坑） |
| 骨头子树遍历剪枝 | `Script_BonePrune.mjs` | §17.15 | `Script_BonePruneTest.mjs`（纯 Node）＋ `Script_MotionVectorContractTest.mjs`（骨头挂件） |

#### 改之前必须知道的几条

- **材质补丁只走 `Script_MaterialPatches` 注册表**（three 一个材质只有一个 `onBeforeCompile`，
  谁后写谁静默覆盖前面的）。现役顺序固定
  **ORM → AO → GI → CSM → SSR → 簇光 → 材质着色 → 破口**；克隆材质走
  `Script_Materials.CloneShadedMaterial`（它按 `PatchesOf(source)` 重挂，不能抄
  `onBeforeCompile`）。**采样器硬预算 16 个**，预算表与打包手段在 §1.8。
- **画质旋钮只在 `Data_Tuning_Graphics.mjs` 与各 `Data_Tuning_*`**；
  `Script_Post` / `Script_Main` / `Script_PlayerSettings` 只读，不写。画质档只有 low / medium / high / ultra（2026-10-31 删了「白盒」档：白盒是场景里的材质，不是渲染模式）。
  `Data_Tuning_TemporalDof` 管「算法怎么算」，`Data_Tuning_Graphics` 管「这台机器画多重」。
- **两组分辨率**：`post.width/height` 是内部分辨率、`post.outputWidth/outputHeight` 是输出
  分辨率，分界在 `Script_Post.mjs` 的模块内常量 `OUTPUT_DOMAIN_PASSES`（不导出）。
  只读 `ctx.width/height` 的 pass 不用改；逐 pass 的域表见 §9.1。
  **要源图的纹素就问源图（`ctx.sceneColor.width/height`），别问 `ctx`。**
- **太阳阴影统一走 `Script_Light.SUN_SHADOW_GLSL` / `BindSunShadowUniforms`**，
  别自己采 `sun.shadow.map`；级联本体是整段替换 `ShaderChunk.lights_fragment_begin`
  而不是材质补丁（补丁漏一份材质 = 那份材质吃 N 份太阳）。**一帧只烘一张**
  （城里每趟阴影烘焙有 ~1.45 M 三角的地板，`SCENE_RENDER_LIMITS` 的 8.10 M 单帧红线
  只剩 2.59 M 余量 —— 多烘一张 BootTest 就红）。
- **自动曝光全 GPU、一次 readback 都不允许**；增益锤在每关出生机位的实测亮度上
  （`Data_Tuning_Camera.EXPOSURE_ANCHORS`），改关卡布设或天光后要重跑 `--calibrate`。
- **体积雾的能见度只许变好不许变差**（用户定论「先别动雾」）：出厂
  `legacyTransmittance` 让透过率与解析雾逐像素相同，物理大气出厂只供雾色不接管消光。
- 出厂**关**着的三样：探针体 GI（§16.10）、太阳拖影 god rays、簇光的英雄光阴影。
  它们不是坏的，是选择不开 —— 改默认前先读对应章的账。

### 材质 / 贴图
- `Script_TexBake.mjs`（纯 JS PBR 烘焙，每种材质出 albedo / normal / orm；另出全场共用的
  细节法线与皮肤预积分 LUT）→ `Script_Materials.mjs`（包成 three 纹理，注入间接光与表面着色）。
- `Script_MaterialShading.mjs` —— **材质着色升级**（2026-09）：视差遮蔽 POM / 细节法线 /
  微阴影（Chan 2018）/ 地平线镜面遮蔽（Lagarde）/ 皮肤预积分次表面散射（Penner 2011）。
  它是补丁注册表里 **簇光之后、破口之前**那一路；逐材质数值在
  `Data_Tuning_Materials.mjs`，档位开关在 `Data_Tuning_Graphics.mjs`。
  回归口 `Script_MaterialUpgradeTest.mjs`；Debug Rendering 的「材质细节」组是它的取证图。
- `Script_Noise.mjs` —— 确定性噪声全家桶，**一切散布参数的随机源**（不许 Math.random）。
- 先读：`docs/Data_TechRenderPipeline.md` **§7「主场景与材质」** —— §7.2 是烘焙侧，
  §7.3 起是表面着色；城墙专用 PBR 见 `docs/Data_CityWallPbr.md`。

### 世界生成底座（台儿庄时期沉淀，滕县共用）
- `Script_World.mjs` —— 鲁南民居 / 寨墙 / 清真寺建造器 + `BuildSink` 合批槽；尺寸全按
  `docs/Data_HistoryMaterial.md` 的考据（**鲁南民居对外不开窗**是最重的形制铁律）。
- `Script_Geo.mjs`（UV 密度统一、破损形体、批合并）、`Script_CityBlockKit.mjs`
  （院落六原型 × 三档 LOD，治「大量重复村庄」）。
- `Script_RoadPath.mjs` + `Script_RoadSpline.mjs` —— 样条道路管线（**唯一铺路口径**）；
  `Script_WallPlan.mjs` + `Script_WallSpline.mjs` + `Script_YardWall.mjs` —— 样条围墙管线
  （**全项目布墙的唯一口径**，逐模块贴地 + InstancedMesh）。Plan/Path 层纯 Node 可测；
  布设参数集中在 `Script_WallSpline.WALL_PRESETS` 一张表 ——
  **调用点不许再自己写间隔/重叠/抖动**，那正是收拢前的病根。
- `Script_TrenchPlan.mjs` + `Script_TrenchSpline.mjs` —— 样条壕沟管线（第一关壕沟的唯一口径）：
  中心线在 `Data_FirstLevelMissionTrenches.mjs`，逐点宽/深/抛土由位置噪声算，一次烘进共享高度场；
  护壁/踏板/射击位/杂物沿沟 PCG 布设，参数在 `TRENCH_PRESETS`。Plan 层纯 Node 可测。
  **先读 `docs/Data_TrenchSpline.md`**（含史料来源表、宽度取值的理由与遗留）。
- 先读：`docs/Data_HistoryMaterial.md`（尺寸出处）、`docs/Data_RoadSpline.md`、
  `docs/Data_WallSpline.md`（含没迁进样条的那几类墙的清单）、`docs/Data_TrenchSpline.md`。

### 地形 / 高度
- `Script_FarLand.mjs` —— 远景连续高度函数；网格、数据、道具落地**三边必须问同一个函数**
  （前身是「手抄高度表悄悄过期、道具整片浮空」）。
- 第一关地面着色：`Script_TerrainMaterial.mjs` 分层地形材质（权重来自 `SampleMissionGroundSurface`），
  口径与远处马赛克的实测在 `docs/Data_TerrainLayers.md`。
- `Script_JieheHeight.mjs`（界河地面采样器，纯算术）、`Script_HeightmapCli.mjs`
  （SRTM 高程下载 / 采样 / 布设贴地 CLI，数据在 `Heightmap/`）。
- 先读：`docs/Data_TaierzhuangHeightmap.md`（运行时契约）。

### 滕县城 / 旧章节切片

本节描述保留的城市和旧章节基础设施；新版第一关任务按上文「第一关《往南的路》」路由，不按旧章节表恢复正片。

- `Script_TengxianCity.mjs` —— 整座城的生成器；数字全来自 `Data_Tengxian.mjs`（逐条带出处
  与「推定」标注），**任何尺寸不许在生成器里另起炉灶**。
- `Script_TengxianOutfield.mjs`（城外鲁南平原）＋ `Script_TengxianField.mjs`
  （把「城」翻译成规则层认得的「战场」）；`Script_JieheField.mjs` 是界河**独立场景**，
  不是城的切片（入口 `?jiehe=1`）。
- **章节数据一章一个文件**：`Data_MissionCh0…6.mjs` 各导出 `CHAPTER`（史料字段 + zones +
  beats + `tuning`）与 `VOICE_LINES`（过场数据 `Data_Cutscene*.mjs` 2026-10-31 全部删除）。
  `Data_TengxianScript.mjs` 与 `Data_Battle.mjs` 只是**组装层**，自己不再写关表；
  分层校验（打法字段不许摊在 CHAPTER 顶层、zones 数 == objectives 数、zone id 全局唯一、
  路标必须落在本章切片内）在 Data_TengxianScript 的组装处执行。
- **没有哪一章会生成整座城了**（重制取消了「城墙关」）：要全城就走 `?phase=overview`
  （`Data_Menu.OVERVIEW_PHASE`，bounds = `Data_Battle.OVERVIEW_BOUNDS`，天光钉死 smokyDay）。
  它**不进 PHASES、不进选章**，只服务出图与自检 —— Script_ShotTest
  的 Z 系列、Script_TownDressingDump 都从这条入口进（旧采样点表也走这条，2026-10-31 用户要求删除后已不在）。
- 先读：`docs/Data_MissionRemake.md`（旧章节资料，§10 保留共享组件的工程背景）、
  `docs/Data_TengxianCity.md`（考据）。

### 地标
- `Script_LandmarkRegistry.mjs` —— kind → Build 函数注册表；`Script_Landmark_*.mjs` 实现各地标。
  仅在本次明确并行分工时约定注册表写入人和文件归属；独立任务可同步修改注册表、地标与消费方。
- 先读：注册表头注 + `docs/Data_TengxianCity.md` 对应地标小节（史实纪律逐条带可信度）。

### 布设 / 流送 / 外部资产
- `Script_TownDressing.mjs` —— 城内「每家每户」布设注册表（世界坐标登记一次、按 bounds 过滤，
  同一只米袋三关不搬家）+ 10 份 `Data_Dressing_*.mjs` 分区工作包。
- `Data_PropPcg.mjs` + `Script_PropPcg.mjs` —— 生活用具 / 工事支援的确定性规则布设；纯生成器
  不 import three，按院落 / 防区生成完整语义组合，并用 Catmull-Rom 样条铺沙袋/铁丝障碍线，
  统一做 AABB、坡度、间距、已手摆构件裁决。
  自动小物默认 `solid:false`，只进视觉实例，禁止随机桶凳改写 AI 导航、射界或玩家移动；
  未来逐资产 opt-in 碰撞时必须补交火 / 导航回归。
  编辑入口 `Script_EditorPropPcg.mjs`；回归口 `Script_PropPcgTest.mjs` / `Script_PropPcgEditorTest.mjs`。
- `Script_PropStreaming.mjs` —— 视觉流送；**碰撞不流送**（随玩家位置加卸载会打出两样仗）。
- `Script_PropBatch.mjs` —— 布设 GPU instancing 桶管理器（取舍与实测数字在文件头）；
  回归口 `Script_PropInstancingTest.mjs`。
- `Script_ExternalProps.mjs`（下载来的 .glb 布景，有碰撞）＋ `Script_LivedInProps.mjs`
  （程序化生活道具，全走 BuildSink）＋ `Script_TrimProps.mjs`（≤400 三角的 tzm 饰件层，
  物理契约不同所以独立一层）；目录 `Data_ExternalAssets_*.mjs`，来源见 `docs/Data_ExternalPropSources.md`。

### 模型管线（TZM 与 GLB）
- `_blender/` —— 程序化 Blender 管线出 `Model/*.tzm.json`；`Verify.mjs` 与
  `Data_Meshes.mjs` 逐字段互核。加载器 `Script_MeshLoad.mjs`（为什么不用 glTF 见头注）。
- `Script_RiggedModel.mjs` —— 第一人称 GLB 蒙皮桥接：国军 01 派生的制服双臂保留
  完整十指与源动作，肩—肘—腕解析 IK 跟随各枪左右握持坐标系；失败自动降级回
  程序化几何，不堵开机、不改战斗时序。资产契约与画面握把残差分别由
  `Script_RiggedModelTest.mjs` / `Script_FpsArmTest.mjs` 守。
- `Script_FpsAnatomy.mjs` 建立掌面与指节屈曲轴；`Script_RiggedModel.mjs` 以腕部约束和连续肘部方向解双骨 IK。
- `Script_FirstPersonBody.mjs` 管理世界空间上衣、腿与姿态混合；`Script_Viewmodel.Equip(null)` 保留空手摆臂。
- 第一人称 Blender 工程与验收入口见 `docs/Data_FirstPersonEmbodiment.md`；`Script_FirstPersonEmbodimentTest.mjs` 检查全枪连续动作、空手跑步与低头身体。
- 玩家阵亡的手臂失力、贴地机位与菜单时序见 [玩家阵亡演出](Data_PlayerDeath.md)，入口为 `Script_PlayerDeath.mjs`，数值为 `Data_Tuning_PlayerDeath.mjs`。
- 十名蒙皮士兵（`Model/Character/`）由 `_import/Script_BakeLugouCharacters.{ps1,py}`
  从 3ds Max 桥烘出。**动它之前先读那份 py 的模块头注**：2026-08-29 有一次重烘把根骨
  位移轨道烘丢了，十六条 clip 的人全钉在站立高度，而当时唯一的贴地审计对此完全看不见
  （悬空的人不会陷进地里）。姿态闸现在是「逐 clip 量骨盆高度」，且
  `Script_CharacterModelTest` 直接解析 GLB 现量（`_import/Script_LugouGlbPose.mjs`），
  不看烘焙自报的清单数。那次的离线修复留在 `_import/Script_RestoreLugouPelvisTracks.mjs`。
- IJA06（标准日军）与 NRA06（翻译）是 Blender 里从 IJA02 / NRA02 改出来的派生模型（`_import/Script_BuildLugouIja06.py` /
  `_import/Script_BuildLugouNra06.py`），骨架与动作库沿用源模型：`Data_CharacterSelection.CHARACTER_CLIP_SOURCE_BY_MODEL`，
  按模型取动作一律 `rig.clipModelId || rig.modelId`。见 [选模清单](Data_CharacterSelection.md)。
- 先读：`_blender/Verify.mjs` 头注；改模型只重建那一件，别跑全量 BuildAll。
- 日军 03 的脸部与备用钢盔修复见 [模型修复记录](Data_Ija03HeadRepair.md)；重新烘焙后运行 `_import/Script_RepairLugouIja03.mjs`。钢盔挂在背包对应的 Spine2，不能重新挂到 Head。
- **视频转骨骼**（AI 视频 → RTMW3D → Biped clip）：`_import/Script_MocapVideoExtract.py`
  → `_import/Script_MocapRetargetClips.mjs` → 十套 GLB；联系图 `Script_MocapClipShot.mjs`。
  素材要求、坐标口径、偏航硬夹与遮挡回退的账全在 `docs/Data_MocapPipeline.md`，
  改流水线前先读它。首批三条 clip：CarryStretcherFront/Rear、WoundedLimp。

- 背枪走 / 空手走与放松站姿：`Animation/RelaxedGait/`（生成器 `_import/Script_RelaxedGaitBake.mjs`，运行时 `Script_RelaxedGait.SetRelaxedGait`，目前只有 01–02 开场导演用；门禁 `Script_RelaxedGaitTest`），契约见该目录 `Data_RelaxedGait.md`。
- 背枪的枪带布料模拟（国军日军背枪时那根带子）：`Script_RifleSlingCloth`（原带子注册 `RegisterRifleSling`、每帧 `StepRifleSlings` 在 `Script_Main.RenderScene` 矩阵更新之后；模拟的带子挂场景根 `RifleSlingCloth` 组、原带子 layers 全关当参照），口径 [背枪枪带布料模拟](Data_RifleSlingCloth.md)，门禁 `Script_RifleSlingClothTest` / `Script_RifleSlingClothBrowserTest`。
- 第一关友军稳定俯身蹲走 / 单手提枪行进与待机：`Script_AllyGait`，BlenderMCP 重建和接线见 [AllyGait](../Animation/AllyGait/Data_AllyGait.md)；`Script_AllyGaitTest`、`Script_AllyGaitBrowserTest`。
- 扛枪行军走（右肩扛中正式、原地循环，BlenderMCP 重建；资产已交付、运行时尚未接入）：`Animation/RifleShoulderMarch/`，口径、八项物理闸实测与接入点见 [RifleShoulderMarch](../Animation/RifleShoulderMarch/Data_RifleShoulderMarch.md)；门禁 `Script_RifleShoulderMarchTest`（animation 域）。
- 背枪跑步源包：`Animation/BackRifleRun/`（P012 的 `Script_FirstLevelP012BackRifle` 在领械后行军使用，其他关卡仍用原动作）；契约见该目录 `Data_BackRifleRun.md`，烘焙入口 `_import/Script_BackRifleRunBake.py`，验收 `Script_BackRifleRunTest`（animation 域）。
- 五种视频步兵动作已接入两军 01–04 模型；运行时、重建与验收见 [步兵动作说明](Data_InfantryAnimations.md)。
- NPC 步幅标定、按实际位移驱动的共享动画时钟与支撑脚 IK 见 [位移与步态同步](Data_ActorLocomotion.md)。`CharacterModel` 统一拥有跑步播放速率；任务/小队适配器不得重复以 AI 目标速度或固定 3.6 米/秒覆盖。速度按「播放速率 × 步幅」分摊（UE5 Lyra 式速率钳制 + Stride Warping + 骨盆下沉），日军蹲姿移动按速度选蹲走片，抬担架/跛行移动时下半身换成标定走路片（`Script_LayeredGait`），见该文「速度分摊」。

### 人物 / AI / 合批
- **士兵分组件（2026-11-01）**：`Soldier` 的字段分在十个组件里（`soldier.arms.ammo` 等），表 `Data_SoldierComponents.mjs`，旧字段名由生成的 `Script_SoldierFields.mjs` 存取器照常读写。新字段先进表；门禁 `SoldierComponentsTest`。见 [敌军 AI §22](Data_EnemyAi.md)。
- **士兵字段固定、标签、主人、兵种原型（2026-11-02）**：后挂字段全部进表（新组件 `mission` / `opening` / `cast` / `presentation`）；身份开关是 `soldier.tags` 的位（`HasTag` / `SetTag`，表 `SOLDIER_TAGS`）；主人以外的直接写入只许是 `Data_SoldierForeignWrites.json` 里的旧账（`SoldierComponentsTest` 拦新增）；兵种原型 `Data_SoldierArchetypes`，`ai.Spawn(side, x, z, { archetype })`，每个兵记 `soldier.archetype`。见 [敌军 AI §24](Data_EnemyAi.md)。
- **数据来源表、数据模块只放数据、数据引用（2026-11-02）**：每份数据文件的身份在 `Data_DataSources.mjs`（662 份：源头 317、生成的 345）；`Data_X.mjs` 的配套函数在 `Script_X.mjs`（重名时 `Script_XData.mjs`），还没搬的 52 个模块在 `DATA_JSON_DEBT`；台词编号引用由 `DataRefsTest` 核。见 [数据来源与引用](Data_DataSources.md)。
- **带路跑通用设计**：普通随队士兵采用独立错峰的「跑几步 → 短停喘息与左右观察 → 再跑」，班长按引导职责行动。共享 `Script_SquadMarch` / `Script_SquadMarchAi` 已接第一关 Guide。跨关卡复用、行为优先级、动画衔接与分项验收见 [NPC 带路跑通用设计](Data_NpcGuideCadence.md)。
- 国军眼球材质与肩线资产修复、独立 Blender 工程和重建入口见 [国军眼睛与肩线修复](Data_NraEyesShoulders.md)。
- `Script_Actor.mjs` —— 近景蒙皮 GLB 人物与程序化回退；预通道支持骨骼形变和运动历史。
  新 renderer、模型替换和骨骼挂件统一走 [MotionVector 接入规范](Data_MotionVectorContract.md)，
  不沿用旧版“不支持 SkinnedMesh”的限制。`Script_ActorBatch.mjs` 收成 InstancedMesh，
  `Script_ActorCrowd.mjs` 管远景人群 —— 46 m 外的人按**姿态**分桶（站 / 跪 / 真卧 /
  跑步翻页 / 倒地），桶表、选桶规则、翻页与预算账见 [远景人群的姿势层](Data_ActorCrowdLod.md)；
  验收口 `Script_ActorCrowdTest.mjs`（含像素级剪影）与 `Script_VisibilityTest.mjs`。
- `Script_Ai.mjs`（士兵 AI 与战斗结算）、`Script_Navigation.mjs`（「哪儿站得住」位图 + 下坡场）。
- **敌军 AI 的四件基建**（感知 / 掩体 / 射击 / 班组战术）：`Script_AiPerception` `Script_AiCover`
  `Script_AiShooting` `Script_AiTactics` + 各自的 `Data_Tuning_Ai*`；接线、状态机与第一关接法
  见 [敌军 AI 基建方案](Data_EnemyAi.md)（§5 大脑重排、§6 第一关、§12 实装记录）。
  验收口：四条纯 Node 探针 + `Script_AiCombatBrowserTest`（会躲 / 有节奏 / 不隔墙打人 / 会绕会扔）。
- **会躲还得有地方躲**：第一关前沿跃进场的掩体列、走廊与跳线规则（`FRONT_COVER` / `blockedX`）
  见 [第一关前沿掩体](Data_FrontCover.md)；验收口 `Script_FirstLevelMissionTest`。
- 先读：`docs/Data_TechPhysics.md`（角色 IK 部分）。

### 测试场共享光照
- 七个测试场共用 `Script_Sky.TEST_SCENE_DAY`；参数、角色比较条件与灰卡/全角色回归见 [测试场光照基准](Data_TestSceneLighting.md)。

### 靠墙自动探身
- `Script_CoverLean` / `Data_Tuning_Player.COVER_LEAN`：通用右键墙角探身，沿用 Q/E 手动控制；镜头、射击和受击共用偏移。
- 回归：`Script_CoverLeanTest` / `Script_CoverLeanBrowserTest` / `Script_PlayerHitboxTest`；现状见 [靠墙自动探身](Data_CoverLean.md)。

### 操作交互测试场（?movement=1）
- `Data_MovementRange.mjs` 定义五区实体与边界档；`Script_MovementRangeField.mjs` 按同一尺寸合批几何、碰撞和米制标尺。
- `Script_MovementRange.mjs` 观察正式玩家动作，分开记录跳跃、助跑跳、翻越和攀爬；Home 复位，PageUp / PageDown 切区。
- 回归口 `Script_MovementRangeTest.mjs`（physics 域）；测量口径与维护见 [操作测试场](Data_MovementRange.md)。

### 枪械射击白盒（?weapons=1，全枪械专项）
- 射击响应、装填事件与站立机枪瞄准契约见 [枪械输入与装填同步](Data_FirearmResponse.md)。
- `Data_WeaponRange.mjs` 动态收集枪表并定义精确距离/圆弧移动靶；`Script_WeaponRangeField.mjs` 管合批白盒、长桌和距离牌。
- `Script_WeaponRangeRuntime.mjs` 管桌面拾取、移靶、无限弹/换弹测试和 `Debug.WeaponRange`；射击、装填、伤害仍走正式链路。
- 回归口 `Script_WeaponRangeTest.mjs`（combat 域）；逐枪实体瞄具对齐由 `Script_AdsSightTest.mjs` 验证。现状与接口见 `docs/Data_WeaponRange.md`。

### 玩法测试靶场（?range=1，人机共同测试）
- `Data_Range.mjs` —— 靶场配置（工位/靶位/携行，纯数据）；`Script_RangeField.mjs` ——
  独立场景（战场接口的第三个实现）。装配层在 `?range=1` 时整表替换关卡表，正片不知道它存在。
- 木桩兵 = `soldier.dummy`（Script_Ai 跳过 Think）；取证口 `Debug.Range`（State/GoTo/AimAt/Reset）。
- 回归口 `Script_RangeTest.mjs`（combat 域）。先读：`docs/Data_TestRange.md`（弹道两条账必读）。

### 爆炸测试场（?explosions=1）与通用炮坑 / 返掷
- `Data_ExplosionRange.mjs` / `Script_ExplosionRangeField.mjs` / `Script_ExplosionRange.mjs`
  管桌面库存、并列战车、远程炮击和飞机召唤；飞机只在召唤时进场，默认不盘旋。
- `Data_Explosives.mjs` 是爆炸物响应、深度与返掷参数的唯一目录；
  `Script_TerrainDeformation.mjs` 是纯高度差规则，`Script_TerrainDeformationView.mjs`
  将脏块同时交给渲染和 Rapier。主画面、碰撞、角色和弹道共用同一三角高度采样。
- `Script_GrenadeReturn.mjs` 给所有关卡注册 F 返掷，沿用同一枚手雷的原引信，不补库存。
  炮坑不能登记成导航障碍；建筑分类看 `BaseGroundHeight`，通行 / IK 看 `GroundHeight`。
- 回归口 `Script_ExplosionRulesTest.mjs` / `Script_ExplosionRangeTest.mjs`（explosives 域）；
  入口、史料与估计边界、地表覆盖层和清理契约见 `docs/Data_ExplosionRange.md`。

### 白刃战实验场（?melee=1，大刀与刺刀）
- `Data_MeleeCombat.mjs` 定义招式、参数、动作名与独立战斗；`Script_MeleeCombat.mjs` 是玩家和敌友军共用的纯规则状态机；多打一时 NPC 按 `MELEE_SQUAD` 分「正面牵制／侧翼」（史料与规则见 `docs/Data_MeleeQte.md`「多打一」）。
- 左键轻击／蓄力重击，右键瞬时拨挡，F 贴身推架（零生命伤害）；`Script_MeleeQte.mjs` 只处理真实僵持与倒地压制的连按 F 抵抗，成功后对手仍活着。
- `Script_MeleeLab.mjs` 与 `Debug.MeleeCombat` 只配置场景、预览动作和取证；专用章与正片共用 Soldier、Actor、伤害与死亡链。
- 新源工程按根约定存于 OneDrive 的 `Blender/Taierzhuang1938/MeleeCombat_20260905/Scene_MeleeCombat.blend`，含敌友军和第一人称动作；`_blender/Script_Melee*` 设置 `MELEE_PROJECT_ROOT` 后烘焙到 `Animation/Melee/Data_Melee{Nra,Ija}Animations.json`（纯 json，2026-09-07 起不再是 ES 模块：两份 15 MB 曾占 Pages 入口 bundle 的 6.5 MB，线上开机因此前 25 秒空白；表头在 `Data_MeleeAnimationSets.mjs`，`Script_MeleeAnimationData.mjs` 在主菜单出现后异步拉），经 `Script_MeleeAnimation.mjs`、CharacterModel 与 Viewmodel 播放，详见 `docs/Data_MeleeQte.md`。
- 回归口：`Script_MeleeCombatTest.mjs`、`Script_MeleeAnimationTest.mjs`、`Script_MeleeQteTest.mjs`，并保留 Bayonet / Range / SprintMelee 的正片输入回归。先读 `docs/Data_MeleeQte.md` 与 `docs/Data_MeleeRebuildAcceptance.md`。

### 断肢测试场（?gore=1，第六片测试沙盒）
- `Data_GoreRange.mjs` 定四工位坐标（枪线 10 m / 25 m 各五个木桩、炸坑一圈六个标 1/2/3 m 环、刀桩三个站 0.30 m 台、观察台加白板背景，x 3300–3380 / z 3300–3370，与另外五个测试场不重叠）；`Script_GoreRangeField.mjs` 按同一套战场接口铺地、合批、Canvas 路牌。
- `Script_GoreRange.mjs` 撒木桩兵（`dummy:true`）、重置、按手榴弹原数引爆炸坑、慢动作与读数，取证口 `Debug.GoreRange`（State / Reset / Detonate / Target / SeverLimb / SeverRandom / SetForce / SetSlowMotion / LimbPoint / Posts）；`Script_GoreLab.mjs` 是左上角面板（必断开关、每肢体一颗按钮、live parts / 断面 / 血源 / draw call 增量 / 上一帧 ms）。断肢本身一行都不在这三个模块里，它们只调 `Debug.Gore`。
- 回归口 `Script_GoreRangeTest.mjs`（combat 域）：`--field` 只验场地（不依赖断肢核心），不带参数连断肢链一起验。先读 `docs/Data_Dismemberment.md`（§9 场地、§10.2 验收）。

### 炮击扬尘测试场（?impacts=1，第七片测试沙盒）
- `Data_ShellImpactRange.mjs`（场地 / 壕沟段 / 落点 / 布景 / 弹种 / 机位 / 相位，纯数据）+ `Data_ShellImpactRangeTerrain.mjs`（terrain spec 与布局）+ `Script_ShellImpactRangeField.mjs`（继承 `FirstLevelWhiteboxField`：第一关同款分层土壤 PBR + 样条壕沟网络，补枯树 / 桶 / 机枪 / 战车阵地）+ `Script_ShellImpactRange.mjs`（弹种投送 / 时间 / 观察相机 / 选点）+ `Script_ShellImpactLab.mjs`（左侧面板）；世界 (3800,3800) 为场心。
- 爆炸一律走生产链 `combat.FireShell` / `combat.Blast`（explosiveId 传弹种自己的）；phase 的 `groundImpactDust` 是通用开关，`Script_Main` 据此调 `vfx.SetGroundImpactDust?.` / `SetGroundSampler?.`；取证口 `Debug.ShellImpact`（Fire / Barrage / Clear / SetTimeScale / Camera / Targets / Munitions …）。
- 回归口 `Script_ShellImpactRangeTest.mjs`（纯 Node）/ `Script_ShellImpactRangeBrowserTest.mjs`（explosives 域）；入口、坐标、弹种与投送、面板、接口见 `docs/Data_ShellImpactRange.md`。
- 人物战场反应测试场（?reactions=1，第八片测试沙盒）借同一片场地与投送（`ShellImpactRange` 以 embedded 方式嵌入）：`Data_BattleReactionRange.mjs` + `Script_BattleReactionRange.mjs` + `Script_BattleReactionLab.mjs`，取证口 `Debug.BattleReaction`；见 `docs/Data_BattleReactionRange.md`。
- 落地扬尘本身（贴地形的尘流 + 土柱 + 震起的细尘）：`Script_DustFlow.mjs`（规则层，零 three）、`Script_DustFieldRenderer.mjs`（体积积分）、`Data_Tuning_GroundImpact.mjs`，`Vfx.GroundImpact` / `SetGroundImpactDust` / `SetGroundSampler`；回归 `Script_DustFlowTest.mjs`；口径 `docs/Data_ShellImpactDust.md`。

### 已移除的旧策划白盒

- 旧 `?whitebox=1` 关卡与选关入口已移除。`FirstLevelWhitebox` 数据、场景和规则模块仍供 P0/P1/P2 版本及纯逻辑回归复用。
- `Script_FirstLevelWhiteboxBrowserTest.mjs` 验证旧链接回到正式菜单、旧卡片不再出现。

### 旧 P0/P1/P2 场景白盒（?whitebox=p012-archive，开发回归夹具）

以下是归档版本的模块与玩法契约，仅用于该夹具或共享组件回归；不作为当前正片施工单。正式第一关使用 `FirstLevelMission` 系列，验证入口见上文。

- `Data_FirstLevelP012Layout.mjs` 管 P2 坐标、体块、颜色语义和通行路线；
  `Data_FirstLevelP012Whitebox.mjs` 管独立 phase、现有角色/对白适配和节奏参数。
- `Data_FirstLevelP012Space.mjs` 只在配置初始化时把原稿点位编译到扩展战场；
  北／东南战术区刚性平移，跨区连接另写世界路线，禁止二次变换或缩放角色／掩体／速度。
  兵站包使用显式 `P012StationPoint`，不加入自动区域分类；连续主轨保持世界坐标拼接。
- `Data_FirstLevelP012Station.mjs` / `Data_FirstLevelP012Horizon.mjs` 是已编译世界坐标的兵站与远景体块；
  台阶顶面由 `Script_FirstLevelWhiteboxField.mjs` 与可见体块对账，共用地表采样，不能再做坐标变换。
- `Data_FirstLevelP012Opening.mjs` 管开场两向人流和纯字幕；班长直接带队接防，不再使用借镜／辨路／还镜流程。
  `Data_FirstLevelP012Arrival` / `Script_FirstLevelP012Arrival` 管到站事实与短黑场，`ArrivalView` 只画字幕底层；
  `Data_FirstLevelP012VillageLife` / `Script_FirstLevelP012VillageLife` 管有限村路作业和物流，`VillageLifeView` 只画无贴图体块；
  `Script_FirstLevelP012StageZero` 接现有角色、Rapier、声音和视线；仅首次远炮由 ShellShot 短暂捕获镜头，其余行进由玩家控制；`Data_FirstLevelP012Cast` 只对本白盒固定年轻队友与成熟班长的身份/模型，不改正式人物源资产。
  不恢复四向计时看路、村口重复领弹或炮击发生前的避炮目标；镜子模块仅保留独立测试，不在本关装配。
- `Data_FirstLevelP012TrainColumn.mjs` / `Script_FirstLevelP012TrainColumn.mjs` 管三车有限下车、发枪发弹与实际集结；额外士兵不进入战斗。
  `Script_FirstLevelP012March.mjs` 管可见目标直达、宽处松散并行与窄口收队；家庭/儿童只沿可走道路连续移动。
  `Script_FirstLevelP012Opening.mjs` 保护开场库存不被持久化无限弹药自动填满；训话跟随真实字幕完成信号，不强制装弹。
  `Data_FirstLevelP012Resting.mjs` / `Script_FirstLevelP012Resting.mjs` 管有限路边坐姿百姓与座凳；脚底留地面，独立演员仍纳入原始人口取证。
  原同班六人沿 `openingMarchRoute` 连续到前沿各侧位后才交防守；炮击反应须晚于真实弹着。
  本关 `hud.objectiveMarkers` 关闭全程悬浮地点和米数；跟随段由真实班长带路、停等与字幕引导，不能把内部测试目标重新画成玩家导航。
  B11/B14/B23 的局部指南经 `P012GuideApproach` 检查实体净空，到位才发字幕；拖拽由玩家完成，撤退烟幕由到位的班长施放，不占伤员身体、不代替玩家战斗。
- 仅保留开发入口，不进入玩家菜单。旧 `?whitebox=1` 已移除。归档版本使用
  灰地面、黄跨步、橙翻越、紫攀爬、蓝掩体、黑边界、红危险、绿任务路、青担架路。
  环境仍是程序化无贴图体块，人物及已烘焙声音复用现有配置。
- `Script_FirstLevelP012ShellShot.mjs` 在首次远炮实际落地后，从玩家原地眼位展示九秒长焦观察；多发炮弹沿真实弹道落地，返还操控后接防目标持续遭受炮击。沿用过场输入封锁与释放，恢复原第一人称相机。
- `Script_FirstLevelP012Guidance.mjs` 显示当前目标的方向与名称，以及随真实负重移动的弹药箱；只读取任务状态，不推进剧情或发放库存。
  村路炮击按玩家进度分段逼近，家庭在实际爆炸后加速；B04 接受整段真实掩体后的低姿，无隐藏小圆圈。
- 暂停菜单「调试选项 → 跳到下一任务进度」由 `Script_FirstLevelP012Debug.mjs` 完成当前 B 段并同步玩家、同班 NPC、有限敌军、领械/搬运、剧情回执和原担架。每次只前进一段，保留暂停；最后一段进入白盒完成页。调试跳转单独记录 `debugNextProgress`，不作为正常通关证据；浏览器验收入口 `Script_FirstLevelP012DebugTest.mjs`。
- **编排是数据**：拍表 / 波次 / 交互点规格 / 目标行与导航牌谓词表在 `Data_FirstLevelP012Beats.mjs`，节奏与补给数在 `Data_Tuning_P012.mjs`，句子在 `Data_Text_P012.mjs`；`Script_FirstLevelP012Flow.mjs` 是解释器（`P012ResolveLine`）。口径见 `docs/Data_TextAndTuning.md` §6。
- `Script_FirstLevelP012Flow.mjs` 是纯任务事实编排；`Script_FirstLevelP012Runtime.mjs`
  适配真实演员、人流、防守、炮击与扑沟输入。不能以目标时刻或虚拟队头替代真实完成。
- `Script_FirstLevelP012CarryView.mjs` 复用已加载的双臂骨骼，读取原担架与真实负重状态。
  握点固定在世界中的担架把手，身体朝向担架，镜头仍可自由回看；不另造担架或改任务事实。
  `Debug.P012CarryView()` 与浏览器 `--air-dive` 记录握点、松手和实际画面。
- `Script_FirstLevelP012CastAppearance.mjs` 只在本白盒给具名同伴的衣服使用私有纯色材质；
  不修改人物源资产、肤色或武器，不把临时识别色带入正式关卡。ActorTest 验共享材质隔离。
  同批军人在 `openingIssue` 中实际下车、领械后出发；未领枪的局部空手姿态通过
  `InstallP012OpeningPose` 适配；领枪后行军播放原骨名绑定的 BackRifleRun，实际枪械挂到胸椎背枪点，低姿与战斗切回原手持链。
  到站以绝对减速行程驱动车头、三车、门板碰撞与车内乘员；地表支撑随车同步，站台和铁轨保持世界坐标。
  驴车给动物与车斗注册同步实体碰撞，遇人停让；只在玩家可交互的两个补给桌显示领枪、领弹牌子，NPC 发放点不挂牌。
- 几何、Flow、Runtime、Actor 均有同名 `Test`；`Script_FirstLevelP012BrowserTest.mjs`
  的 `--prelude --geometry` 验证实际开场和通行，`--campaign` 驱动整关真实移动/射击/交互。
  测试夹具的传送不计入通关时长；验收证据与设计来源见 `docs/Data_FirstLevelP012Acceptance.md`。

### 界河白盒（?jiehe=1，退出正片但资产完整的那片城北原野）
- 切片是 `Data_Menu.JIEHE_SANDBOX_PHASE`。**id 仍是 `L0_Jiehe`** —— `OUTFIELD_SCENES` /
  `PLACEMENTS` / `TRIM_PLACEMENTS` 三张表都按这个 levelId 分组，换 id 等于把布景摘光；
  bounds / spawn / 路标与重制前的 L0 关逐字相同，打法字段抽干（无日军、不结算、不换关）。
- 不进玩家可见的「测试场景」组，只保留 `?jiehe=1` 内部直达入口；进出与靶场同一条路：
  **改 query 再重载**。
  回归口 `Script_JieheTerrainTest.mjs`（terrain 域）。

### 武器 / 战斗 / 刺刀
- `Script_PlayerHitbox.mjs` —— **玩家自己的命中几何**（纯规则，不 import three）：按站/蹲/卧摆的头球 +
  躯干/四肢胶囊，尺寸与 `Data_Tuning_Player.STANCE` 的 eye 同源。AI 打玩家的部位由 `AiDirector.PlayerHitPart`
  在瞄点周围按 `COMBAT.player.aimScatterM` 散点、射线碰这几根胶囊判定，**不再抽 headChance**；
  命中率那一掷不动（散出去没碰到身体的算躯干，几何不许把命中率再打一次折）。AI 打 AI 仍按概率抽部位。
  回归口 `Script_PlayerHitboxTest.mjs`（纯 Node）；口径见 `docs/Data_PlayerDamage.md` §二。
- `Script_CameraShake.mjs` —— **通用震屏**（纯规则）：创伤值噪声 + 定向冲击弹簧两层，数在
  `Data_Tuning_Player.CAMERA_SHAKE`，`Script_Player.SyncCamera` 最后一步叠偏移（不改 yaw/pitch 本体）。
  接线：`Combat.Blast`（爆炸，按距离与遮挡）、`Player.Suppress(…, "bullet")`（近失弹）、`Player.TakeHit`（中弹侧滚）、
  落地 `landImpact`、日机弹着（`MakeAircraftStrafeHost.Impact`）、B19 扑沟（P012 `RecordDodgeIntent` → `host.DiveCamera`）。
  过场专用的 `shakeAt` 与压制那根正弦仍各自独立。回归口 `Script_CameraShakeTest.mjs`；取证口 `Debug.Shake()`。
- 三姿态统一走 `PlayerController.SetStance`：C/Z 切蹲/卧，低姿态 Space 站起；姿态**不上 HUD**（对标 COD《战争世界》，见 `docs/Data_HudLinearLevel.md`）。
  `Script_StanceTest` 验输入到相机/胶囊/移速；`ActorPoseTest` 验十套模型的低姿与开火交替。
- `Script_Player.mjs`（移动/碰撞/姿态/**自由瞄准** —— 枪口在视野里滑动、不钉屏幕中心）、
  `Script_Viewmodel.mjs`（第一人称手与枪，几乎每个数字都是手感数字）、
  `Script_Combat.mjs`（投掷物/白刃/日军间接火力/胜负判定）、
  `Script_Identify.mjs`（准心指着谁，纯几何不 import three）。
- `Data_Weapons.mjs` —— 武器数据；中方装备必须参差（杂牌军一个班至少三种枪）。
- **断肢** —— 判定与顶点/index 规则在 `Script_Dismemberment.mjs`（纯 Node，零 three），
  数值全在 `Data_Tuning_Gore.mjs`，切身体/盖断面/烘肢块/挂刚体/喷血在 `Script_CharacterGore.mjs`；
  肢体 id 与 `Data_CharacterHitbox.CHARACTER_HITBOX_PROFILE` 的 shape id 同名（子弹交出来的就是它）。
  接线：`Soldier.TakeHit(damage, part, dir, info)` → `Kill(dir, sever)`，`Script_Physics.MakeLimbBody`、
  `Script_Vfx.BloodSpurt/BloodBurst`。**断肢 ⇒ 必死**；玩家本人与无 `characterRig` 的角色不进本系统。
  弹伤按具体肢段累计，玩家可继续命中尸体而不重复计击杀；大刀按真实骨段及攻击俯仰选段，
  爆炸按距离与迎爆侧加权。手榴弹对近距离敌军的创伤伤害单列于 `Data_Tuning_Combat.BLAST`，
  不依赖内容开关，友军、炮击与剧情角色保留原伤害保护。详见断肢文档的当前行为节。
  开关：`?gore=0` / `Debug.Gore.SetEnabled(false)` / `Data_Tuning_Gore.ENABLED`。取证口 `Debug.Gore`，
  测试场 `?gore=1`。回归口 `Script_DismembermentTest.mjs`（纯 Node）；口径 `docs/Data_Dismemberment.md`。
- **受击物理反应（2026-09-30）**：枪打 / 刀砍 / 爆炸在敌我士兵身上按**方向和部位**出反应。`Script_HitReaction.mjs`
  （纯规则：冲量分配、弹簧积分、方向死亡选择）+ `Script_HitReactionLayer.mjs`（骨骼弹簧层，`rig.hitReaction`，
  在 `Actor.Update` 末尾 `_ApplyRiggedAim` 之后施加）+ `Data_Tuning_HitReaction.mjs`（全部数值）；
  入口 `Soldier.TakeHit` 组装 HitDescriptor → `Actor.ReceiveHit`（活人）/ `Kill(…, hit)` → `Actor.Ragdoll(dir, hit)`（致死，
  按冲量方向选 `Animation/HitReaction` 动作库里的倒地动作，库缺失退 Kimodo A–D）。没有 `hit` 的 Kill 行为不变。
  开关 `?hitreact=0` / `Debug.HitReaction.SetEnabled(false)`，取证口 `Debug.HitReaction.Hit/Impulse/State`。
  回归口 `Script_HitReactionTest.mjs`（纯 Node）、`Script_HitReactionBrowserTest.mjs`（真实 GLB）；口径 `docs/Data_HitReaction.md`。
- 先读：`docs/Data_GunFeelReview.md`（常设审查表，自由瞄准口径在末节）、`Data_Bayonet.md`、
  `Data_PlayerDamage.md`（挨打链，**别动 aiAccuracyBase**）、`Data_BattlefieldNumbers.md`。

### 物理
- `Script_Physics.mjs` —— Rapier3D 封装（为什么换掉自写碰撞见头注：斜墙的 AABB 把 20 m
  斜墙登记成 14×14 实心方块）。回归口 `Script_PhysicsTest.mjs`；先读 `docs/Data_TechPhysics.md`。

### 通行 / 跳跃 / 翻越 / 攀爬
- `Data_Traversal.mjs` —— **通行高度阶梯**（膝高跨过 / 腰高翻越 / 肩高攀爬 / 再高不可通过）。
  玩家、AI、autostep、导航图四处**共读这一张表**；跳跃的净抬高压在 `vaultMin` 之下，
  所以跳不上任何该翻越的东西。取证口 `Debug.Traversal()` / `Debug.Vault()`。
- 回归口 `Script_JumpTest.mjs`（14 条，判据现取 `Debug.Traversal()`，断言里不抄数）。
- 先读：`docs/Data_Traversal.md`。

### 破坏
- 场景几何破坏系统（`Script_Destruction` / `Data_Destruction` / `Data_FracturePatterns` / `Script_FractureBake`）与破坏预览编辑器已于 2026-10-31 用户要求删除；
  留下的玩法部分是可炸物件登记表 `Script_BlastTargets.mjs`（`Script_Combat.Blast` 直接喂它）。历史口径见 `docs/Data_Destruction.md`。

### 音频

- 第一关剧情与战斗配乐：`Data_FirstLevelMissionMusic` / `Script_FirstLevelMissionMusic`；阶段切曲、对白让位、按需缓存、打包和验证见 [配乐接入](Data_FirstLevelMusic.md)。
- `Script_Audio.mjs` —— 合成配方打底 + 实录采样逐条盖同名配方，盖不上就回落合成。
  引擎侧模型（遮挡 / 四档分区混响按声源选 IR / 传播延迟 / 采样路径 duck+耳鸣 / 玩家开枪压环境 /
  voice stealing / 两级限幅 / 枪尾按区）与宿主探针契约 `audio.SetProbes({occlusion, zone})`
  全在 `docs/Data_AudioEngine.md`，闸门 `Script_AudioTest.mjs`。
- 来源表 `Data_SfxSources` / `Data_AmbSources` / `Data_MusicSources` / `Data_Voice`
  （川军口令是**四川话**）；烘焙 `Script_{Sfx,Amb,Music,Voice,SeedAudio*}Bake`，
  响度对齐 `Script_AudioNormalize`，产物在 `Audio/`。
- `Script_AudioWiring.mjs` + `Data_Tuning_Audio.mjs` —— **接线层**：什么时候值得响一声
  （宿主探针 / 逐弹弹啸 / 跳弹 / AI foley / 脚下材质 / 身体 foley / 手榴弹 / 爆炸三档 /
  火场点声源）。取证 `Debug.AudioZone()`，闸门 `Script_AudioWiringTest.mjs`。
- 先读：`docs/Data_AudioAssets.md`（素材与烘焙）、`docs/Data_AudioEngine.md`（引擎模型与探针契约）、`docs/Data_AudioWiring.md`（触发条件与限频）。
- 2026-09-11 引擎/近距爆炸替换、持续试听停止及四首车厢配乐候选见 [车厢音频修订](Data_CarriageAudioReview.md)。

### 环境 / 天光
- **组件式环境系统**（2026-11-02）：场景的区域文件 `Scenes/<Id>/Environment_<Id>.json` + 环境预设 `Environment/EnvPreset_<Id>.json`；
  组件声明 `Data_EnvComponents.mjs`、执行 `Script_EnvComponents.mjs`、求值 `Script_EnvTrack.mjs`、格式 `Script_EnvPreset.mjs`、
  框架 `Script_EnvSystem.mjs`（零 three）、接渲染 `Script_EnvApply.mjs`；编辑器是白盒编辑器右侧「环境」面板（`Script_EditorEnvironment*.mjs`、
  `Script_EnvVolumeGizmo.mjs`）。浏览器 `window.Tengxian.Debug.Lighting`（游戏侧）、`Debug.Blockout.Environment`（编辑器侧）；
  本机存盘 `/__environment/save`。门禁 `Script_EnvSystemTest.mjs`（纯 Node）、`Script_EnvironmentBrowserTest.mjs`。口径见 [环境系统](Data_Environment.md)。
  没有区域文件的关卡仍按 `phase.sky` 套 `Script_Sky.SKY_PRESETS`。
  同日第二轮：正片关卡的区域文件 `Environment/Level_<Id>.json`（`Data_EnvLevels.mjs` 按 `phase.id` 登记，第一关 = `FirstLevelCampaign`，
  游戏内面板 `Script_EditorEnvironmentGame.mjs`）；角色光照组件的材质补丁 `Script_CharacterLight.mjs`；「这一拍几点」写在白盒关键帧 `time`、
  预演 / Timeline 的 `time` 事件、正片区域文件的 `stages`（口径 §8.6）。

### 过场 / 剧情
- **Timeline 过场**（2026-10-31 起，取代已删的 `Script_Cutscene.mjs` / `Data_Cutscene*.mjs`）：数据 `Timeline/<Id>.timeline.json`
  （子序列 = 白盒预演段，字段口径 `docs/Data_EditorBlockout.md` §14.1），规则 `Script_TimelinePlan.mjs`（纯 Node），
  面板 `Script_EditorTimeline.mjs`（白盒编辑器底部，驱动 `Script_EditorBlockoutPreviz` 那一个播放器）。
  命令行 `node Taierzhuang1938/Script_TimelineCli.mjs list|show|check|sync|new`；浏览器 `window.Tengxian.Debug.Blockout.Timeline`。
  门禁 `Script_TimelineTest.mjs`（纯 Node）、`Script_TimelineBrowserTest.mjs`。口径见 [编辑器套件](Data_EditorSuite.md)「Timeline 过场」。
- `Script_CutscenePerformance.mjs` —— 作者动作层（`perform:"<ClipId>"` 从关键帧起播 Blender 烘的原骨架动作），
  现在只剩开场分镜导演与集结处救护在用；俘虏动作库 `Animation/MachineGunCaptives/` 开场借用其中十一条。
- `Script_Story.mjs` —— 保留章节目标、台词和分镜的派发接口；当前第一关任务由 `FirstLevelMission` 系列推进，旧章节与归档 P012 按各自入口保留共享组件回归。史实注记卡 `Data_History.mjs`，
  编剧红线在 `Data_Script.mjs` 头注与 `docs/Data_HistoryQuotes.md`。

### 玩家文本 / 调参表（数据驱动）
- 玩家可见文本一律 `Script_Text.T("domain.key")`，表在 `Data_Text_<Domain>.mjs`，`Data_Locale_zhCN.mjs` 拼成基准语言；内容原稿（台词 / 分镜 / 史料 / 武器名 / 关卡字段）留在数据文件，显示时经 `Localize(id, text)`，id 口径只在 `Script_TextIds.mjs`；翻译清单 `node Script_TextGather.mjs`。手感 / 平衡 / 节奏数在 `Data_Tuning_<System>.mjs`（Player / Ai / Audio / Combat / Interact / Hud / Main / Menu / Story / Cutscene / P012）。
- 闸门 `Script_TextTest.mjs`（各表 `GATED_MODULES` 零中文字面量）+ `Script_TextGather.mjs --check`。先读：`docs/Data_TextAndTuning.md`。

### HUD / 菜单 / 输入
- `Style_Interface.css` —— 主菜单、加载、选章、暂停、设置与工具窗口的共用主题；
  各窗口布局在 `Style_Menu.css` / `Style_Editor.css`，验收 `Script_MenuTest.mjs --interface-only`。
- `Script_Hud.mjs` —— 纯 DOM/CSS，不进 three 渲染；线性关卡对标 COD《战争世界》单人战役
  （目标通知只在推进时浮出再淡掉、弹药与手榴弹数几秒不交互就隐掉、无姿态图标），
  对照表与时长口径在 [docs/Data_HudLinearLevel.md](Data_HudLinearLevel.md)，数在 `Data_Tuning_Hud.IDLE_FADE`；含阵亡卡片。
- `Script_Menu.mjs` + `Data_Menu.mjs` —— 主菜单与选章；指挥室由 `Script_CommandRoom.mjs` 绘制。`Data_Menu` 还放着
  **两片不进 PHASES 的切片**：全城俯瞰 `OVERVIEW_PHASE` 与界河白盒 `JIEHE_SANDBOX_PHASE`。
- `Script_Input.mjs`（键位表 + 路由器）、`Script_Interact.mjs`（F 键分流）、
  `Script_Wheel.mjs`（指挥轮盘）、`Script_DebugOptions.mjs`（调试开关唯一真相）。
- 先读：`docs/Data_MainMenu.md`。
- 启动界面七状态预览：`?menuPreview=0..6&quality=high`（`menuPreviewUi=0` 纯画面），或主菜单内
  `await Tengxian.Debug.PreviewCommandRoom(stage)`；null 恢复真实进度。入口为设置 → 调试选项，
  API / 存档隔离 / 验收见 [地图与文书预览](Data_CommandRoomPapers.md)，门禁 `CommandRoomPreviewTest`。

### 交互 / 负重（担架·搬运·救护交互点）
- `Script_Interact.mjs` —— 两层：**内建分支**（拾枪/分弹药）＋**可注册交互点框架**
  （`Register(spec)`，三种手势）；文件末尾十个**救护类预制**全是纯函数，摆点是章节的事。
  拾枪口径：按**枪实际躺的位置**（`DropPoint`）判距离；换枪时手里那把放回原处（`groundWeapons`，
  模型在装配层 `BuildGroundWeaponView`），捡走的那把从尸体上拆掉；同型的枪默认补弹不换枪，提示可增加的发数；整仓进入备弹，散弹补入弹仓，装不下的仍留在原枪；
  正看着的枪压过不判朝向的普通区域点（`INTERACT.pickupAimDot`）。回归在 `Script_CarryTest` 的「换枪」段。
- **武器槽（2026-12-01 用户改口径：限持一把主武器）**：数字键 1 主武器 / 2 大刀 / 3 投掷物（`Data_Weapons.PLAYER_SLOT_ORDER`，
  枪槽是 `PLAYER_GUN_SLOTS` = `["primary"]`）。此前 2026-09-15 起曾仿 COD 设 2 号副武器槽放第二支长枪，现已取消；手枪仍停用（`SHELVED_WEAPONS`，地上的也不给拾）。
  规则在装配层 `Script_Main.PickUpWeapon`：主武器槽空着时从地上捡枪直接「拾起」并端在手上；已有主武器时再捡不同型号的枪直接「换上」（不管当前手里是主武器还是大刀 / 手榴弹），
  旧主武器带着剩余弹仓与备弹放回原处，走回去还能换回来；发枪、靶场取枪（不带 `at`）仍进主武器。主武器记自己的弹仓（`state.mags.primary`）与刺刀（`state.bayonets.primary`），
  换槽时 `StashActiveSlot` / `ActivateSlot` 对账；同型补弹与补给箱桥夹记到主武器槽（补给只给中方枪）。
  **拾起 / 换上 / 拿弹药一律单击 F，按下即完成**（**2026-09-29 用户改口径，通用机制：切换 / 捡枪都只需要单击 F**；此前 2026-09-15 起
  是按住 0.35 s 的「Hold F to swap」，`INTERACT.weaponPickupHoldS`、进度环、内建的按住读条 `UpdateBuiltinHold` 都已删）。
  内建拾枪候选没有注册点、不做每帧复核，所以只有 tap；`Press` 对内建候选一律按下即做。换下的枪放回原位、走回去还能换回来，
  误按的代价只是再按一下；与救护 / 推架 / 补给点抢 F 由优先级和 `INTERACT.pickupAimDot`（正看着的枪）分流，不靠按住时长；
  键盘自动重复的 keydown 被输入层吃掉，按着 F 不放不会把刚换下的枪又换回来。
  **注册点里凡是「拿起 / 换上一件武器」的交互也写 tap**（现有：靶场取枪本来就是 tap；P012 白盒 `p012_weaponCheck` 领步枪 2026-09-29 改 tap）；
  按住只留给止血、搬运、补给、拆板、接线这类「过程」（`MissionRifle` 掩蔽部门口那支步枪另有过场改造，不在此列）。
  提示条「[F] 拾起 / 换上 …」+ 剪影，**不常驻「1 / 2 切换」**。真浏览器回归 `Script_WeaponPickupTest.mjs`（靶场）。
- `Script_Carry.mjs` —— 负重状态机（`CARRY_KINDS` 一张表）。三条卸载路径：F 放下、左键扔下、
  脚本 `ForceRelease`；`canDrop:false` 是「拒绝松手」变体（第四章抬罗班长）。与玩家控制器的
  接口只有 `player.carrySpeedScale`；「能不能开枪」在装配层 `TryFire` 读 `carry.Blocking`。
- 回归口 `Script_CarryTest.mjs`（纯 Node）；取证口 `Debug.Carry` / `Debug.Interact`，
  HUD 侧是 `.hudInteractRing` 与 `.hudCarry`，武器 UI 禁用态挂在 `#hud.carrying`。

### 架设武器（可接管的固定机枪位）
- `Script_Emplacement.mjs` —— `EMPLACEMENT_KINDS` 一张表 ＋ 一台状态机（射界限位、热量、
  两种卡壳、弹板与补弹）。**纯规则，不 import three**；弹道借装配层的 `Fire(shot)` 走同一条
  `MarchBullet`，接管/补弹是 `Script_Interact` 的注册点。
  **脚本只能把枪弄坏，上/下枪位永远是玩家自己按的那一下。**
- NPC 射手与 `Script_Ai` 共用同一道闸：战位名就是 `soldier.emplacementId`，不另建占位表。
  键位 F 接管/离位、R 换弹板/拉枪机、左键开火、右键开镜（收窄相机 FOV 到机枪那支枪的 `adsFovScale`、按 `FREE_AIM.adsLookScale` 压转向，
  不进 `player.ads`；有架设姿势的枪眼位同时滑到照门后，照门落在屏幕正中）。
- 第一人称：有 `FPS_MOUNTED_ARM_POSES` 的枪（捷克式、九二式）接管时视图模型换成这挺枪、双手握上去，眼睛由枪反推并滑过去，
  世界模型让位 —— 口径在 [第一人称身体「架设机枪」](Data_FirstPersonEmbodiment.md)，回归口 `Script_EmplacementViewBrowserTest.mjs`，
  节奏数在 `Data_Tuning_Interact.EMPLACEMENT_VIEW`。
- 回归口 `Script_EmplacementTest.mjs`（纯 Node）；取证口 `Debug.Emplacement`，
  HUD 是 `.hudEmplacement`（热条与状态提示），弹药读数借右下 `.hudCombat`，`#hud.emplaced` 只压暗投掷物。

### 日机扫射（第一关的核心演出）
- **引擎声挂在机身上**（2026-09-07；2026-09-11 换 SeedAudio 采样）：`STRAFE_SFX.drone`（`planeDrone`）从进入段第一帧起播，
  `AircraftStrafeDirector.TrackEngine` 每帧把机位与差分速度交给 `host.MoveVoice` → `Script_Audio.MoveVoice`
  搬方位 / 空气低通 / 混响占比并按径向速度做多普勒（夹在 `DOPPLER_RATE_MIN..MAX`）；`engine`（实录 `planeDive`）
  在开火前 `PASS_LEAD_S` 秒起播、只搬位置不变调；离场 `StopVoice(voice, 0.9)` 淡出。
  以前只有一条挂在扫射线段中点的静态一次性音，飞机在四百米外接近时什么都听不到。
- `Script_AircraftStrafe.mjs` —— 一条通场的状态机，四个节拍出 `OnPhase` 与 `story.Signal`。
  **纯规则，不 import three**；三条预设 `STRAFE_PRESETS`。
  牺牲**全靠白名单点名**（`victims` 必死、`immune` 必不死），**一次随机都不掷**
  （§0 保留的三项创作性还原第 1 条）。玩家那一下是一扇可配置的窗。
- `Script_Aircraft.mjs` —— 远方机群（**没动**）＋ 扫射的渲染那一半；
  `MakeAircraftStrafeHost` 是宿主适配器（曳光/弹着/音效定位/玩家挨这一下）。
- 回归口 `Script_AircraftStrafeTest.mjs`（纯 Node）；取证口 `Debug.Strafe`。
  摆点示例（CH1 三条航线坐标）与音效备胎在 `Script_AircraftStrafe.mjs` 头注。

### 照明弹（第四关的招牌机制）
- `Script_Flare.mjs` —— 五相位时间线（升空 / 顶空点燃 / 伞降燃烧 / 熄灭 / **暗适应**）。
  可见弹体、伞衣/悬索、烟迹与火星在 `Script_FlareVisual`；新类型数值 `Data_Tuning_FlareEffects`，白盒绝对时间桥接 `Script_FlareTrack`。正式游戏与特效编辑器同源，见 [信号与照明效果](Data_FlareEffects.md)。
  **纯规则，不 import three**；两条预设 `FLARE_PRESETS`，两枚都是剧情节拍。
- **暴露机制是它的另一半产物**：燃烧期把 `Script_Ai.SIGHT_BY_STANCE` 三档**同乘**一个倍率
  （敌我一起暴露）。乘法保住了「姿态决定被发现的距离」；写入口只有 `AiDirector.SetSightScale`，
  **换关 / Abort 必须还原成 1**。画面借现有池子（火光池 + 烟源），draw call 红线不动。
- 回归口 `Script_FlareTest.mjs`（纯 Node）；取证口 `Debug.Flare`（带 `ai.SightState()` ——
  光强对了不算数，要三档真的一起抬起来）。摆点示例与音效备胎在文件头注。

### 发报（终章亲手发出最后一封电报）
- `Script_Telegraph.mjs` —— 码组状态机（按一下发一组、一组四位），断线是**脚本推的**
  （`ForceDisconnect` / `breakAfterGroup`，夹进 `[1, total−1]`），重连走 hold 手势。**纯规则**。
- **不夺控制权**：玩家可以中途走开去打仗，进度原样保留，没有任何超时会失败。两个交互点预制
  由本文件出，`interact.Register` 摆点 —— 交互框架不反向依赖玩法系统。
  「发毕。」是章节台词，**本层一个字都不说**，只回 `OnComplete`。
- 回归口 `Script_TelegraphTest.mjs`（纯 Node）；取证口 `Debug.Telegraph`，
  HUD 是报码纸 `.hudTelegraph`（**不压暗武器 UI** —— 发报不占手）。

### 任务流程引擎钩子（旧章节与共享组件接口）
- **关中过场**：beats 的 `{ type:"cutscene", id }`、`story.Signal(名字)`
  （`Script_Story.SIGNAL_CUTSCENES`）、`Taierzhuang.PlayMidCutscene(id)` 三条路
  **共用同一个 RunCutscene**，所以 Esc 跳过与补卡语义与关首过场一致。
- **LEVEL_CUES 自动构建**：`Script_Story.BuildLevelCues(CHAPTER_EVENTS)` 照各章
  `export const EVENTS` 建判定表，判据走**受限文法解析、不 eval**。
- `Script_Companion.mjs` —— 具名同伴。**从 nra 名额里出人**（`MAX_COMPANIONS = 6`），
  所以开机红线不受影响；`SetAbsent` 跨关保留（罗班长四关牺牲、五关起缺席）。
- `Script_Checkpoint.mjs` —— 脚本检查点。**不扣兵员池、不弹死亡卡**，
  必须在把伤害提交给死亡链路**之前**调 —— 打完再调，卡已经弹了。
  Esc → 调试选项 →「从当前检查点继续」使用最近一次显式保存的点，换关清除；P012 使用安全点，只恢复玩家，保留任务、NPC 与剩余补给，载物留在原地。
- **钉关** `CHAPTER.mechanics.pinFinalZone`：等 `story.Signal("ChapterRelease")` 放行，
  保险丝是配置时长 + 240 s。
- 回归口 `Script_MissionHooksTest.mjs`（纯 Node）＋ `Script_CutsceneControlTest.mjs`
  的过场引擎三条；取证口 `Debug.Companions` / `Debug.Checkpoint` / `Debug.ChapterPin` /
  `Debug.MidCutscenes`。字段口径与过场引擎三件小补见 `docs/Data_MissionRemake.md` §10.6。

### 进过场要先预热着色器（别把它当加载资源）
- 布景是当场建的，几十个新 program 全在**第一帧**同步编出来 —— 那就是「点序章后冻十几秒」。
  `Script_Main.WarmupShaders` 把它分四段摊到加载画面背后（提交编译 / 重编场景光照 /
  出画落实 / 载入网格），期间 `state.warming` 禁出画、`CutsceneDirector` 的 `hold` 按住时间轴。
- **改这条链前先读 `docs/Data_TechRenderPipeline.md` §16**（含两条会让预热白做的坑：
  藏东西要用 `layers` 不能用 `visible`、放出来的那一批必须 `frustumCulled = false`）。
- 回归口：`Script_MenuTest.mjs`「开始」那三条（预热期间有加载画面与进度条、放行后时间轴真的走、
  开演时 `t < 1.5 s`）。

### 章节摆点（集成批 INT2：章节内容 × 九个玩法系统的唯一接缝；`SETPIECES` 现只剩 CH0 与 CH1）
- `Script_MissionSetpieces.mjs` —— **纯规则，不 import three**。`SETPIECES` 一张按 levelId
  索引的表，**一章一条**，四种钩子 `Setup` / `onZone` / `onVoice` / `Update`；装配层里因此
  **一行 `if (章 id)` 都没有**。`s` 是判空过的门面，章节数据不写 `if (s.carry)`。
- 三条纪律：**不夺移动权**、**不重复实现玩法**（只负责摆）、与叙事层的接缝只有 `story.Signal(name)`。
- **`event:` 的判据一律「事实 ‖ 时刻」两条都写** —— 只写事实的在「玩家不动」的回归里
  一条都不成立，各空等 80 s（只挂 `zone:` 是 95 s）。
- 回归口 `Script_MissionSetpiecesTest.mjs`（纯 Node）；取证口 `Debug.Setpieces` /
  `Debug.SetpieceFacts` / `Debug.SetpieceProps` / `Debug.Firewalls`。
  口径与施工单见 `docs/Data_MissionRemake.md` §10.7。

### 编辑器与调试工具
- 人物面部：`Script_EditorFacial.mjs`，配套录音、口型/表情近景与关键帧草稿；见 [人物面部编辑器](Data_FacialEditor.md)。
- `Script_Editor.mjs` —— 外壳与调度；**一次只开一个**（要接管相机的同开必抖）。
- `Script_Editor{Actor,Weapon,FirstPerson,Audio,Timeline,Vfx,Destruction,PropPcg,ShotCamera,Splines,Settings,Stage,Ui,DebugRendering,Profiler,WorldInfo,PlayerState}.mjs`
  （资产规范 2026-11-25 起是控制中心的独立配置器 `AdvancedTools/Tool_AssetStandards.html`，规范在 `AssetPipeline/Data_AssetStandards.json`；Splines = 场景样条PCG：道路 + 围墙的中心线编辑 + 拼接资产台与 WALL_PRESETS 滑杆）。
  PropPcg = 生活用具 / 工事支援的规则 volume、真实模型预览与正片 GPU 实例桶取证；
  ShotCamera = 出图脚本与测试用的定镜小工具（不进菜单，`Debug.OpenEditor("shotCamera")` + `ApplyPose`）；
  构件目录在 `Script_PlaceableCatalog.mjs`（控制中心的独立页面构件库预览 `Tool_PropLibrary.html` 用它，以后的新场景编辑器也复用）。场景关卡 / 地形 / 完整场景预览 / 采样点四个工具已于 2026-10-31 用户要求删除；
  FirstPerson = 正片 Viewmodel 的装备切换、玩家/外部检查视角、武器挂点/IK 目标/真实掌心与骨骼残差可视化，只读不写姿态表；
  DebugRendering、Profiler、Frame Debugger、WorldInfo、玩家状态、敌军 AI 是菜单 设置 → Debug工具 里的叠加层；
  都可叠加且不接管相机、不暂停玩法。高级工具 = 顶部菜单栏 + 右侧 Inspector；整组开发工具只经 Script_DevTools / Data_DevTools
  两个边界模块进来，打包可剔除（docs/Data_EditorSuite.md「开发工具隔离与打包剔除」）。
  关卡编排工作台已于 2026-10-31 用户要求删除（排关卡用白盒关卡编辑器）；编排表与模型口径见 `docs/Data_MissionOrchestration.md`。
  白盒关卡编辑器（Blockout）是独立模式而不是面板：`?editor=blockout&level=FirstLevel`（高级工具菜单栏「关卡」菜单第一项也能进；关卡表与总控经 `Script_DevTools` 边界取），
  不起任务运行时与过场，按关键帧摆敌我（独立演员，不进 AI）、画射界 / 去向 / POI，纸面小地图 + 可缩放全关总图，导航栏切关键帧；
  每关一份 `Blockout/<Level>.json`（第二关另有 `.scene.json` 场景），外部改动 2 s 内同步，生成器 `Script_EditorBlockoutCli.mjs`；
  第一关新剧本三段（0105 / 0610 / 1218）的试玩跑正式场景 `Scenes/FirstLevel`（2026-11-01，道具模型 / 树 / 分层地表是正式的，体块仍是白盒网格，`Data_Scene.md` §8，回归 `Script_SceneFormalTest`）；
  编辑与预演的场地是场景 `Scenes/FirstLevelWhitebox`（2026-10-31 三段合一、以场景文件为准、每段取一块建场；
  格式 / 资产编号 / 取块规矩 `docs/Data_Scene.md`，node 里 `Script_SceneNode.ReadBlockoutSceneDocSync(level)`，回归 `Script_SceneDocTest.mjs`）；
  `window.Tengxian.Debug.Blockout` 给测试与 agent 用。口径 `docs/Data_EditorBlockout.md`，回归口
  `Script_EditorBlockout{Config,Save,Map,Browser}Test.mjs`。
  用户贴来以「【滕县白盒编辑器 · 当前位置】」开头的一段文字，是编辑器里按 P / 复制按钮复制的现场（§4.2）：
  末行 `数据：{...}` 是 JSON（`ParseBlockoutSnapshot` 可解析），关键帧 id 对应 `Blockout/<Level>.json` 的 `keyframes[].id`，
  「重现这个机位」链接（带 `pose=`）原样打开就是用户那个画面。
  WorldInfo 独立浮窗显示当前角色 Transform 与高度；回归口 `Script_WorldInfoEditorTest.mjs`。
  玩家状态（PlayerState）独立浮窗显示血量失血、压制晕眩、体力、后坐散布、弹药动作等隐藏状态；回归口 `Script_PlayerStateEditorTest.mjs`。
  出图模式（`?shot=1`）下整棵编辑器 DOM 是 display:none，进不了截图。
- 先读：`docs/Data_EditorSuite.md`。

### VFX
- `Data_FirstLevelAirRaid.mjs` / `Script_FirstLevelAirRaid.mjs` —— 第一关 01（先头兵经过洞口起）到 06 中远处日机轮番轰炸（编队克隆在 `Script_Aircraft.SetFormation`、声部与前线床共账）；[口径与验收](Data_FirstLevelAirRaid20260926.md)，回归口 `Script_FirstLevelAirRaidTest.mjs`，实拍取证 `Script_FirstLevelAirRaidBrowserProbe.mjs`。
- `Data_AerialBombs.mjs` / `Script_BombBallistics.mjs` —— 航空炸弹的弹体、二次阻力外弹道（RK4）、投弹前冲距离与地面交点、立方根落地尺度（纯函数）；画面在 `Script_Vfx.BombBlast`（专用池 `bombSmoke`）。回归口 `Script_BombBallisticsTest.mjs`。
- `Data_FirstLevelDistantSmoke.mjs` / `Script_BattleSmoke.mjs` —— 第一关64处近中远硝烟，按道路随机布设、三维密度烟团与独立实例渲染；[形态、道路布设与验收](Data_FirstLevelNaturalSmoke20260926.md)，回归口 `Script_FirstLevelDistantSmokeTest.mjs` / `Script_FirstLevelDistantSmokeBrowserTest.mjs`。旧图集方案见第二轮历史说明。
- `Script_Vfx.mjs` —— 粒子与特效（弹孔/砖粉/烟/碎砖弹跳）；三条架构约束在头注。
- `Script_Particle{Modules,Renderer,Effects,Cli}.mjs` / `Data_Tuning_Particles.mjs` —— 模块化燃烧与 agent JSON 控制、固定种子重放和实机取证，见 [粒子系统](Data_ParticleSystem.md)。
- `Script_EditorVfx` / `Script_EditorParticleInspector` —— 真实粒子层、模块与可拖曲线、时间轴、预设导入导出，见 [粒子编辑器](Data_ParticleEditor.md)。全粒子迁移尚未收尾的范围见 [统一清单](Data_ParticleUnification.md)。
  先读：`docs/Data_TechRenderPipeline.md`。战车机枪的光束（`TracerBeam`，带像素下限/上限的分段条带）
  与硬面火星（`Impact` 的 `hardSparks`）口径在 `Data_Tuning_BulletVisual.mjs`，说明见
  `docs/Data_FirstLevelFront20260919.md` 05 节，回归口 `Script_VehicleTracerTest.mjs`。

### 测试 / 出图
- `Script_TestRunner.mjs` 分级入口；`Script_BootTest.mjs` 七片切片开机 + 性能红线；
  旧七章整局通关测试 `Script_PlayTest.mjs` 已删除。新版第一关通关用
  `Script_FirstLevelMissionBrowserTest.mjs --campaign`，旧 P012 测试只覆盖归档夹具；专项数量与分级以 runner 登记为准。
- 出图脚本各自带机位（旧采样点表 / 采样点编辑器 / Script_SamplePointShot 已于 2026-10-31 用户要求删除；定镜用 `Script_EditorShotCamera`）。
- 先读：`docs/Data_TestTiers.md`、`Data_VisualReview.md`（评分表）。

### 资产目录
- `Model/NakajimaKi4/` —— 九四式侦察机独立同型复原；1937原始说明书与三图对照，8个可动节点、完整PBR，高源留OneDrive。历史定位仍为候选；未替换任务飞机。入口 `Model/NakajimaKi4/README.md`，字节门禁 `Script_NakajimaKi4AssetTest.mjs`，真实重开/扫角 `_blender/Script_NakajimaKi4Audit.py`。
- `Model/TrainReference/` —— 参考三视图制作的独立车头/双轴敞车 GLB、ImageGen PBR 与距离驱动车轮连杆；已登记构件库「模型」分类。Blender 工程放在根约定的 OneDrive 目录；现状与接线见 `docs/Data_TrainReferenceRig.md`，导出验收 `Script_VerifyTrainExport.mjs`，构件库验收 `Script_TrainLibraryTest.mjs`。
- `Model/Model_BambooStretcher.glb` —— 1938 竹竿布兜担架（两根带节竹竿、两端绑扎横撑、布从竿内沿下垂成兜），全游戏唯一的担架（2026-09-27 起删掉了全部程序化/方块担架，新增担架也只许用它）：`Script_StretcherAsset` 开机与手榴弹一起预载，`CreateStretcherGeometry()` 取副本、`CreateStretcherMaterial()` 取材质；读不到就开机失败，没有兜底。过场道具写 `kind: "stretcher"`。坐标系就是 `P012_STRETCHER_GRIPS`（竿心 x=±0.29、y=0.12，竿头 z=±1.075，头朝 -Z），颜色在顶点色里（材质白 + `vertexColors`）。重烘 `_blender/Script_StretcherBake.py`（BlenderMCP 或 `blender --background --python`）；形制依据 2026-09-27 找到的两张照片 —— 抗日战争纪念网《台儿庄战役珍贵照片》里「民众帮助抬担架救伤员」、美国国会图书馆 LC-DIG-ds-11832（1938）—— 与 .blend 一起放在 OneDrive `Taierzhuang1938/Stretcher/`。验收 `Script_CarriagePropVelocityTest`（老周担架）+ AssetStandardsTest 登记行。
- `Model/`（tzm.json 与 glb）、`Texture/`、`Audio/`（烘出的 mp3 + 清单）、`Scene/`、
  `Heightmap/`、`BgmReview/`、`_import/`（外部资产取源/烘焙）、`_blender/`（Blender 管线）、
  `_shots/`（出图产物，gitignore）、`vendor/`（three + rapier，别 grep 进去）。

## docs/ 导读（先分清「现状」与「留档」）

**现状口径（改对应系统前必读）**：
- `Data_TechRenderPipeline.md`（渲染管线唯一现状文档）、`Data_TechPhysics.md`、
  `Data_TestTiers.md`、`Data_EditorSuite.md`、`Data_AudioAssets.md`、
  `Data_AudioEngine.md`、`Data_AudioWiring.md`。
- `Data_FirstLevelRebuildAcceptance.md` —— 新版第一关来源、范围决定和验收；`Data_MissionDesign.md` 保留线性剧情设计背景，涉及旧章节的内容须结合当前入口核对；`Data_Traversal.md` —— 通行高度阶梯。
- `Data_Bayonet.md`、`Data_PlayerDamage.md`、`Data_GunFeelReview.md`（枪感相关改动或专项审查时使用）、
  `Data_MainMenu.md`、`Data_VisualReview.md`。
- `Data_MocapPipeline.md`（视频转骨骼动画流水线：素材要求 / 提取 / 反解 / 接线点名单）。
- `Data_TengxianIntegration.md`（模块契约索引）、`Data_TengxianDesign.md`、`Data_CutsceneRedo.md`、
  `Data_CityWallPbr.md`、`Data_ExternalPropSources.md`、`Data_TaierzhuangHeightmap.md`、
  `Data_TestRange.md`（?range=1）、`Data_ExplosionRange.md`（爆炸测试场、通用炮坑与返掷现状）、
  `Data_ShellImpactRange.md`（?impacts=1，炮击扬尘测试场：壕沟地形、弹种投送、面板与 Debug 接口）、
  `Data_BattleReactionRange.md`（?reactions=1，人物战场反应测试场：第一人称近爆反应、耳朵受损、面板与 Debug 接口）、
  `Data_BlastKnockback.md`（冲击波推人：Δv 模型、分档、倒地状态机、撞击钝伤、闸）、
  `Data_MeleeQte.md`（?melee=1）、`Data_RoadSpline.md`、
  `Data_WallSpline.md`（样条道路/围墙 + 未迁移例外清单）。

**史实考据底本（三档可信度：信史 / 主流记载 / 流传待考；台词只建立在前两档上）**：
- `Data_HistoryMaterial.md`（装备/军服/建筑，建模级参数）、`Data_HistoryQuotes.md`（语录校勘）、
  `Data_HistoryTimeline.md` 与 `Data_TengxianTimeline.md`（逐日与指挥链）、
  `Data_TengxianCity.md`（滕县城考据，地标史实全在这）、
  `Data_BattlefieldNumbers.md`（BF1/BFV datamine，是参考值不是口径）。

**历史提案与留档（别按现状读）**：
- `Data_MissionRemake.md` —— 旧七章任务规划，保留共享机制背景；`Data_FirstLevelP012Acceptance.md` / `Data_FirstLevelP012AnimationNeeds.md` —— 归档 P012 的验收与素材需求，历史分工不自动沿用到新任务。
- 六篇 `Data_EasyRed2*.md`（约 380 KB，对标调研与提案，「现状」判断早已过期）、
  `Data_DesignFirstPass.md`（首轮设计书，**性能预算作废**，以开机红线为准）、
  `Data_GunFeelRound1.md`、`Data_StoryFlow.md`（台儿庄旧版剧情流程）。
- `Data_TechRepoLessons.md` —— 历史代码考古与排障背景；按问题查阅并核对当前实现，不要求新任务通读，不将旧探针禁令、测试提案或路径示例升级为现行规则。

## 维护约定

- **新系统落地时更新本参考的路由表**；新 docs 分册写进导读并标明是现状还是留档。
- 新规矩三行以内：【规矩】一句 / 【为什么】一句 / 【守着它的】测试名或判据。
  超过三行就去 `docs/` 分册，这里只留路由。
- 事故过程、日期、用户原话、实测数字写进对应分册；本文件只留结论与判据。
- 入口 AGENTS.md 保留跨系统契约和验证入口；本参考保留按系统查询的信息，不要求每次通读。

## 界河高度图补充契约

- `L0_Jiehe` 的地面唯一入口是 `Taierzhuang1938/Script_JieheHeight.mjs`：真实 SRTM DEM
  叠加战术土岗、排水沟和界河河槽。渲染、角色、AI、弹道与布设必须共用
  `SampleJieheHeight(x,z)` / 注入的 `groundAt`，禁止另写高度公式或硬编码绝对 `y`。
- 高度图与采样数据用 `node Taierzhuang1938/Script_HeightmapCli.mjs download` 同步生成；
  `Heightmap/_raw/` 不进 Git。来源、坐标、署名和 CLI 用法见
  `Taierzhuang1938/docs/Data_TaierzhuangHeightmap.md`。
- 新增离线布设时用 `Script_HeightmapCli.mjs match --input=... --output=...` 批量贴地；
  改高度图或序章地形后必须跑 `Script_HeightmapCli.mjs verify`、
  `Script_JieheTerrainTest.mjs` 与 `Script_BootTest.mjs`。

### 通用血液与表面贴花

`Script_CharacterWounds`：三方人物衣物弹伤、蒙皮附着与湿干变化，定向门禁 `Script_CharacterWoundsTest.mjs`。

`Script_BloodEffects` / `Script_SurfaceDecals` / `Data_Tuning_Blood`：枪击、断肢与普通尸体共用的血雾、物理液滴、湿干血迹。`MissionAftermath` 使用同一投影材质的持久层。接口、免费资产、限制与验收见 [通用血液特效](Data_BloodEffects.md)，定向门禁 `Script_BloodEffectsTest.mjs`。

玩家枪械散布、连射恢复、机枪后坐与近墙收枪的当前接线及验收见 [枪械持枪与散布](Data_FirearmHandling.md)。
三八式、中正式和汉阳造的 COD 参考构图与武器 FOV 校准见 [三枪视角](Data_FpsRifleView20261016.md)。

- 第一关偏离任务、小队脱节和地图边缘的全屏返回警示：[规则与验收](Data_MissionReturnWarning.md)，入口 `Script_MissionReturn.mjs` / `Data_FirstLevelMissionReturn.mjs`。
