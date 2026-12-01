# Encounter Play

2026-11-15 用户确认：在 Encounter Designer 工具栏增加 Unity 式 Play；新增独立场景，保留旧场景；从当前关键帧或从头开始，暂不要求任意秒恢复。使用正式人物与通用动作、文字对白和已有正式 BGM；Play 默认单视口，只允许单／双视口。

## 场景与保存

- 新场景为 `Scenes/FirstLevelEncounter/Scene_FirstLevelEncounter.json`，自有高度图、壕沟基准、环境区域和环境预设。旧 `FirstLevelWhitebox`、`FirstLevel` 文件与原试玩入口保持独立。
- 初始布局来自现有白盒，遭遇设计额外掩体已成为场景物件，并有真实碰撞；坡道和凹口存于新场景的 `surface`。编辑预览与游戏共用 `SceneSurfaceSampler`，生成后的内容直接编辑，不在每次 Play 时转场景。
- 时间线、人物调度、对白与默认遭遇源在新场景目录的 `Data_LevelFlow*`；纯规则 `Script_LevelFlow*` 同目录共用。AdvancedTools 中的同名模块保留转发，旧入口与检查脚本继续有效。Play 参数、选曲、交互拍和清敌条件在 `Data_Play.mjs`。
- 浏览器草稿键为 `tengxian1938_encounter_FirstLevelEncounter_v1`。首次从旧 `tengxian1938_encounter_v2` 复制草稿，之后独立保存，不写旧键。
- `AdvancedTools/Script_EncounterSceneFork.mjs` 只记录初始化方式，目标存在就拒绝覆盖。

## 操作

2026-11-17 加入11–18的关键帧与门禁，实际场景加载范围延至Z1440。11C黄昏远景与18G夜行是镜头段，编辑器时间轴可预演，Play沿用镜头段跳过规则。新叙事段的搬运、治疗、推架、观察画画与撤桥由到达指定位置后的F确认推进，战斗段使用真实清敌条件。角色与道具为通用白盒表现，新增对白为文字。

Play按关键帧初始化环境观察点与时钟，后段开局立即显示当地夕照。2026-11-23：北沙河单村合并版的黄昏钟点也从 11C 开始（原为 08A）。08–10 的玩家仍在日间兜底区域，日间预设 17:30 的外观未调成可玩画面，会曝光过高、浓雾吞掉地面；黄昏外观由 z720 起的黄昏区域提供，与编辑器预演一致。`Script_EncounterVariantsTest` 检查每个变体按黄昏钟点开局的关键帧都位于黄昏区域内。11C起为17:30，17A之后随赶桥至炸桥的编排逐步转向22:00夜景，时钟档位与预演共用32级进度。持续行走使用区域的20秒过渡。田嫂和二丫使用已有的正式人物，叙事动作使用通用动作。

工具栏分为播放、暂停／继续、停止三个按钮，2026-11-23 起按 Unity 样式做成一组等宽 SVG 图标（三角、双竖条、方块）；运行中播放键、暂停中暂停键以蓝底高亮。当前时间落在一拍中间时，取这一拍的起点。镜头动画标记段及开场演绎段禁止 Play；「从首个战斗段开始」直接进入 02G。连续试玩同样跳过镜头动画段，不播放其镜头、动作或配音。

暂停冻结玩法、弹道、人物和音频，继续沿用本局状态。停止清理本局，恢复开玩前的时间、选择、侧栏页签和编辑视口；位置、损伤、阵亡不写回草稿。2026-11-26：Play 模式下右侧栏重构为纯编辑器侧辅助面板（`AdvancedTools/Script_LevelFlowPlayGuide.mjs` 与 `Script_LevelFlowPlayGuideModel.mjs`，不改动、不附加任何游戏数据与存档），沿用编辑器冷灰／旧金界面语言，提供三个页签：默认「地图导览」（顶部精简任务状态、方位距离与过关条件清单，下方全高实时 2D 战术地图）、「对话」（完整人物对话历史回溯，支持全部／人物对白／任务指引筛选与检查点重来分隔）与「原文」（保留原稿对照）。2D 战术地图复用编辑器底图，实时标出顺子位置与视野锥、队友/敌军/平民/载具位置与朝向箭头、潜行敌军视野锥、任务目标点位/区域/引导路线与屏外目标方向指示，支持跟随、全览目标、拖拽平移、滚轮缩放与悬停查看；运行画面保留普通游戏 HUD 和文字对白，可执行交互的 F 提示也随当前对白显示。

2026-11-17：Play 的文字对白也绘制人物头顶气泡，单／双视口分别按实际相机和人物位置投影；镜头外、背后或被真实场景遮挡的说话人在玩家视口底部显示对白。当前行动指令在 `Data_Play.guidance` 按可玩节拍登记，进入一拍即显示，保留到实际过关；放雷后撤回、庙内搜查兵走远等状态按真实事件换词，不等配音、不靠播放秒数消失。原有剧情对白优先占用同一说话人的头顶，行动指令暂放底部，避免两块气泡叠在同一个人身上。缺席／死亡人物不发言，底部改用已有任务文字；阵亡、停止和重开清理旧气泡。这些文字只复述既有任务与动作，不新增剧情事件，也不复用旧配音。

Play 默认单视口。双视口左侧操作顺子，右侧观察同一局游戏，可跟随顺子／班长／冬瓜／头车，或自由观察。O 切换玩家与观察输入；观察视口右键转向、WASD 移动、Q/E 升降、中键平移、滚轮前后移动。编辑模式仍保留原有三、四视口。

2026-11-16：普通战斗阵亡后按 R 或点击工具栏 ▶ 从当前关键帧重来，恢复该帧开始时的武器槽、弹药、生命与伤势。潜行失败继续使用原有检查点。重试复用当前宿主，清理死亡手部姿态、在途投掷物与战斗残留，键盘焦点交回试玩画面。外层工具栏获得焦点时同样支持 R。

2026-11-23：阵亡、潜行失败与本段打完在 Play 画面中央也显示状态与下一步（阵亡／失败为「R · 重来，也可点击 ▶」，打完为「■ 停止 Play」），不再只写在右侧「原文」。阵亡先照常播完第一人称倒地（`Data_Tuning_PlayerDeath` 的 `durationS + menuFadeS`），再冻结画面并显示提示；倒地期间世界照常运行。潜行失败和打完仍立即冻结。此前阵亡在第一帧就冻结，画面像卡死，只有 Esc 暂停有反应。回归在 `Script_EncounterPlayBrowserTest.mjs` 的阵亡重来一节。

2026-11-16：工具栏继续播放、运行中切换布局后把键盘焦点交回试玩 iframe。焦点仍在外层工具栏或侧栏时，Esc 也能暂停／继续 Play，避免外层页面吃掉按键后无法退出。游戏内的 Esc 仍走游戏暂停菜单。

原时间线预演照常保留。Play 使用真实玩家、枪械、弹药、伤害和 AI。当前战斗关键帧的必需目标重新建立，避免把预演 lifetime 当成已经完成的击杀。开玩后的存亡以真实士兵为准。

2026-11-24：编排里没写 `heading` 的木偶（老耿、妮儿、田嫂等平民）按实际位移转向（`EncounterPuppetYaw`，参数 `Data_Play.puppetFacing`：慢于 0.3 m/s 保持原朝向、单帧跳变超过 4 m 视为瞬移不转、转身上限 9 rad/s），不再固定朝北倒着跑（例：08c 老耿护车沿主街南下）。AI 士兵与写了 `heading`／挂车的单位不受影响。门禁 `Script_EncounterPlayTest`。

2026-11-24：Play 与白盒编辑器里的九四式（`kind: "tank"` + `shape: "tankette"`）只用正式模型 `Model/Type94Tankette/Model_Type94Tankette.glb`（ExternalProps `type94Tankette`，`BlockoutPuppets.LoadTankette` 在 Play 加载阶段预读），白盒体块画法已删；编排的 `turret` 经 `EncounterActorSpec` 的 `arc.yawDeg` 转到模型的 `TurretYaw`。合并版 08 的 `tank3` 改为过土地庙后离开官道，从架桥组与沟北火力组之间南下，碾过板桥以东的铁丝网，停在反坦克沟北沿 (115, 465.8)，不再停在板桥北头 (99, 465) 与老乡、架桥组重叠；门禁 `Script_EncounterPlayTest`。

2026-11-27：EncounterPlay 接入 `Script_MissionAreaGuard` 软边界（`ResolveEncounterMissionArea`，数据位于变体 `playConfig.missionAreas` 如 `MERGED_MISSION_AREAS`，未声明节拍按路线与交战敌军生成安全包络，受控演出与 `noCollision` 调试开关豁免），出界经宽限与 10 秒倒计时触发顶部 HUD「离开战场区域 · 返回 · N 秒」并在超时后判脱战重开检查点；合并版 08 沟北麦田贴身空气墙（原 `x=82 / 120`）外推至外围兜底（`x=42 / 178`）并沿村口铁丝网收束，完整包住东翼 `MergedRifles` 与西侧绕行空间，东西软边界沿线辅以局部可见物理路障（`Merged_Block_NorthField*`，`noClimb: true`）示意边界形状，2D 战术图与编辑视口同步以琥珀色虚线绘出软边界。

自 2026-11-17 起，Play 沿用菜单「设置 → 调试选项」保存的五项开关，包括穿墙、快速移动、无敌、无限子弹与无限手雷。首次播放、复用宿主重开及阵亡重试都在恢复装备与检查点后重新读取并应用设置。存储不可用时保留当前宿主中的开关。

`Data_Play.gates` 是阶段完成条件的唯一表。进区、指定目标死亡、清敌、交互结果、队伍实际离开或担架实际通过才推进；手雷交互等待真实爆炸，放置炸药还需撤回。没有满足条件时，经过多少时间都不进入下一阶段。时间只驱动段内动作、对白和定时生成。底部时间线显示当前关键帧位置，条件满足才跳到下一关键帧。

## 加载与复用

首次按 `Data_Tuning_EncounterPlayStartup` 加载本场需要的素材，并合并预热实际场景；保留原画质、伤口及爆炸碎屑。停止后冻结宿主，清理人物、弹道、音频、地形破坏和战斗状态，短时保留世界、模型与已编译程序。再次 Play 重置本局并复用资源；内容指纹变化则重新建立宿主。闲置超过配置时限或关闭编辑器后释放缓存。加载失败明确显示原因，超时停止，不一直停在预热提示。

本机 1280×720、相同画质的一轮验收：优化前首次约 196 秒、重复约 167 秒；优化后首次约 44 秒、同段重复约 2.4 秒。该记录是本机实测，首次仍有模型与 GPU 初始化成本。

2026-11-16 继续优化。健康人物保留零伤口的材质补丁，与受伤后的私有材质共用程序，省去健康与受伤两轮整场预热。伤口的区域分类与有效顶点表提前准备，几何索引或版本变化后重建顶点表。烘焙伤口替换同名补丁，保持逐人隔离。

预热采用小尺寸离屏靶，保留 high 的材质、渲染格式与 TAAU 比例，按批绘制与上传。开始前恢复实际显示尺寸，走四帧正式玩法并等待 GPU 完成。景深四趟、头发 LOD、血雾与血迹在加载阶段准备，四条倒地动作与方向死亡库提前加载。原生身体被正式外观遮住时跳过其蒙皮程序。完整就绪后才允许缓存宿主，加载中停止会释放宿主。

血液预热在首个玩法帧更新相机与距离剔除观察点后执行，沿玩家实际朝向发射，并把临时血迹放到共享采样器给出的地面。`actorShaderWarm.bloodDrops` 记录实际生成数，浏览器门禁要求首次预热大于零，避免远离世界原点的开局被距离剔除。

05B 的两轮交替对照使用本任务 LocalPreview、1280×720、high。原版首次分别为 52.37 / 24.35 秒，本版为 31.97 / 24.37 秒，同段重开约 3.1 秒。场景程序数 177 降至 160。后轮两版已接近，缓存与机器负载会影响加载时间。

2026-11-17 最终 03B 验收首次为 45.66 秒，重开 5.58 秒。逐显示帧测量中，首次开镜首帧为 49.2 毫秒、24 帧窗口峰值 59.7 毫秒，首次致死受击调用为 10.0 毫秒、随后首帧 45.8 毫秒，两者均没有新增着色器。距世界原点约 214 米的 05B 也实际预热了 9 个血滴。致死后的 90 帧窗口仍记录到 234.3 毫秒单帧峰值。回归保留真实伤口与死亡链、high 画质、完整显示尺寸、停止恢复及死亡重开。过程数据与截图只留本地。

2026-11-18 运行性能修订：重复步枪挂件跨人物合批，深度/阴影再按整把刚性武器合并，保留原材质、全部三角形、真实逐实例运动和投影开关。专用预热补上静态批次填充，约 270 MB 的首次地形缓冲上传在加载画面内完成。独占浏览器采样、high 档原始比例、2099×733 输出下，三轮各 30 秒的移动＋转头＋开镜＋开火＋装填组合操作平均 62.6 / 66.5 / 62.3 FPS（含两次独立浏览器启动）。同时去掉重复骨架/IK/贴地计算，单视角停更观察替身，毛巾扩散由 Worker 执行原求解器（Float64 与纹理字节等价）。首次操作门禁检查已建批次、无大缓冲上传、真实伤口和无新增着色器；详见[渲染性能 §17.20](Data_TechRenderPipeline.md#1720-encounter-play-步枪挂件提交量2026-11-18)。

2026-11-19：试玩的 189 块地形在颜色、深度和阴影绘制中共用原几何。05B 实测，两份静态合批的缓冲从合计 482 MB 降到 13 MB。本地试玩在人物首次上传前，将超过 2048 像素的角色制作贴图按比例缩到项目发布尺寸；第一人称手、枪和源文件沿用原图。首次进入时，在加载画面内绘制枪焰、抛壳、整弹和各余弹数的弹夹。重开时复用同一武器的程序与动作缓冲，为重新创建的人物准备材质和批次，再绘制实际游戏帧。专项回归 `Script_EncounterWeaponStallBrowserTest.mjs` 覆盖首次进入和同段重开，检查真实射击后的拉栓、部分装填、空仓挂机后的装填、动作期间的 GPU 缓冲上传与超过一秒的帧间隔。

2026-11-23 加载修订（预热材质过慢）。本机 Edge、1280×720、high、从 03B 开始，逐段计时：
- 等链接的几秒主线程原本空等。`WarmupShaders` 新增 `overlapLink`（仅 Encounter Play 开启）：提交之前先画一帧空场景，让天空、背景与后处理现建的程序先链好；等待期间逐帧挑材质程序已全部就绪的代表件先画，贴图上传与首用随之提前完成。程序全部就绪后，余下代表件每批 64 件（`shaderDrawBatch`）。
- 被正式外观遮住的原生身体在预热开始时隐藏，与玩法逐帧 Sync 的状态一致。此前「载入网格」会把它们画出来，现编 3 份用不上的蒙皮程序。没有着色器缓存时，每份同步阻塞 1.4–3.2 秒。
- 开机程序化贴图由单 Worker 逐张烘焙改为最多 4 条 Worker 并行，按原顺序交付，字节不变（`Script_BootInteractionTest` 的 worker parity 覆盖）。正式游戏开机同样受益。
- 冬瓜毛巾预吸血 45 秒的结果只取决于固定参数。第一条算完后保存状态，之后的毛巾直接复制，与重算逐位一致。每次重开省去主线程约 1.3 秒。

带着色器缓存时（同一浏览器档案第二次打开），首次 Play 从 22.5–25.9 秒降到 18.3–19.3 秒，「提交→等待→预热材质→载入网格」由约 7 秒降到约 3 秒，同段重开从 2.2–2.8 秒降到 1.0–1.3 秒。没有缓存时（新档案）首次从 56–77 秒降到 41–47 秒，着色器段由约 34–39 秒降到 17–23 秒，「预热材质」本身由 11–14 秒降到 0.3 秒。剩余耗时主要是驱动编译吞吐和人物/物理装载，场景程序数从 166 降到 163。

### 本地导入缓存（Library）

用仓库的 `node scripts/Script_LocalPreview.mjs --no-open` 启动预览。编辑器会在当前检出的 `Taierzhuang1938/AdvancedTools/Library/` 中生成两类派生文件。首次导入需要仓库的开发依赖（`sharp` 与 `@gpu-tex-enc/basis`）；后续只重建输入、规则或编译工具链发生变化的产物。Library 已加入 Git 忽略范围，高分辨率 GLB、场景 JSON、高度图和壕沟数据仍在原位置。

| 内容 | 缓存和使用方式 |
| --- | --- |
| 遭遇人物 | `Cast/<内容键>.glb`、`ImageCache/` 与 `Data_Cast.json`（v2，`importer: "strict-publish-rules"`）。自 2026-11-29 起，本地 Importer 与 GitHub Pages 严格发布共用同一套编译器（`Script_StrictTexturePublish.mjs` 的 `CompileStrictEmbeddedModel` / `CreateStrictImageEncoder`）与同一份规则表 `Data_PublishPathRules.json`（默认编译为 `ktx2-bc7` ≤ 2048，并支持 `#image/N` 逐图覆盖），保留材质槽、骨架、几何、动画与逐字节结构校验，实现 Unity Importer 式的「本地试玩所见即线上发布所得」。按单模型实际命中的规则计算内容键，修改其他模型规则不使人物缓存失效。遭遇试玩与第一关正式战役同时通过 `ManagedGLTFLoader` 的 `SetLocalCastLoader` 让共享角色材质（`appearanceMaterial`，如第一人称手臂引用 `Model_HeYoutian.glb`）复用同一份已编译副本，避免重复下载高分辨率制作源文件；独立制作工具与第一人称枪械照常读取自己的资产。 |
| 默认遭遇地形 | `Terrain/<内容键>.bin.gz`。把编辑器原有求解器的数值数组按原类型和精度保存，覆盖高度、地表、节点和预热网格。命中时直接解压使用。浏览器仍可读取已有 IndexedDB 缓存，缺少有效快照时可用 Worker 建场。 |

在工作树根目录运行以下命令可提前导入，或者为普通静态服务器准备快照。可把 `all` 换成 `cast` 或 `terrain`。清空当前工作树的 Library 后，同一命令可完整重建。

```powershell
node Taierzhuang1938/AdvancedTools/Script_EncounterLibrary.mjs all
```

LocalPreview 打开遭遇编辑器时开始监听当前工作树的源文件与 `Data_PublishPathRules.json`，保存后自动重新导入，并在读取人物清单时复核（检测到旧版 v1 清单时自动升级到 v2）。监听随预览服务关闭。地形键由场景、二进制数据、预热焦点和构建模块内容计算。每个产物先写入独立临时文件，再原子替换；旧内容键保留供已打开的页面使用。静态服务器和旧版预览服务使用上一次导入好的快照，可运行同一脚本的 `watch` 命令，在编辑期间自动跟踪源文件与规则表变化并重新导入，Ctrl+C 结束监听。

停止 Play 后，前台编辑器默认保留试玩实例 10 分钟；键盘、鼠标、滚轮和表单操作会延长保留时间。标签页转入后台后按 2 分钟回收，可直接点「释放试玩缓存」立即释放。关闭编辑器时也会释放实例，磁盘 Library 会保留。WebGL 程序依赖当前浏览器和显卡上下文；启动时按实际渲染目标提前提交后处理、深度和人物挂件实例程序，再用真实玩法帧完成预热。

专项验收：`Script_EncounterLibraryTest.mjs` 检查源文件保护、统一严格规则编译（KTX2-BC7 与 `#image/N` 覆盖）、内容键与无关规则隔离、损坏修复、地形精度及 `Data_PublishPathRules.json` 监听；`Script_EncounterLibraryBrowserTest.mjs` 检查新浏览器的磁盘命中、实机 GPU KTX2 压缩贴图加载、按实际程序预热、编辑续期和主动释放。

## 关帝庙潜行

08F 至09J就位前禁止开火和投弹。09A 的同伴位置由玩家在折线路线上的实际进度驱动，到达殿内即进入09B。搜查兵在实际入庙后起行，真实返回院口并转向主街门口警戒后，同伴才出庙。09B 的出口同时等玩家和同伴真正到齐。09B 文财拉低身体的1.8秒内捕获操作，随后保留蹲姿并交还移动、转头和瞄准。侦测使用实际敌人位置、朝向与场景遮挡。作者摆定的位置仍经过物理净空检查，保留可通行支院中的人，不把他们吸附到室外导航主区。短暂露头可退回掩体消除怀疑，持续暴露1.25秒进入报警。开枪或投弹直接进入报警，2.5秒后显示后送通道被封锁。

失败按 R 原地恢复检查点，复用已加载的模型与渲染资源。进庙后回09A，西巷前段回08G（08F 镜头段跳过），重新建立角色，清空在途投掷物、弹坑和报警，并恢复检查点记录的武器、弹药、生命与伤势。编辑器中的原时间、视口与草稿在停止时恢复。守卫的集结延迟和门前停步采用各自的路线等待数据。

`Script_VillageStealthPlay` 连接真实输入、物理位移与视线，纯规则仍在场景目录的 `Script_LevelFlowVillage`。专项门禁为 `Script_VillageStealthPlayTest` 与 `Script_VillageStealthPlayBrowserTest`。后者使用真实枪械、投弹与键盘重试，并从编辑器入口验证自动重开与停止恢复。

## 运行边界

- `Script_EncounterPlayPlan`：关键帧开局、触发、数量预算、阶段通过、战役阶段起点解析（`ResolveEncounterStageStart`）与运行状态；复制输入文档。
- `Script_EncounterPlay`：在游戏宿主已有时钟中下达命令、同步表现与文字、选择 BGM。通过 `Script_SandboxRanges.CreateEncounterPlayPluginInstance` 同时服务编辑器试玩（`mode: "editor"`）与第一关正式战役（`mode: "campaign"`），主循环不认识具体场景。
- `Script_FirstLevelOpeningTimeline`：正式战役开场 01–02f 播放器，复用 `BlockoutPreviz` 与 `Timeline/FirstLevelOpening.timeline.json`（`01-1`…`02-2`），播完或跳过后直接交接 `EncounterPlay` 的 `02g` 战斗。
- `Data_FirstLevelCampaign`：正式战役默认变体（`L1_BeishaheMerged`）、开场序列与 13 阶段菜单表（纯 JSON 数据，供独立标题菜单与调试跳转共用）。
- `Script_EncounterPlayView`：同一 WebGLRenderer、两份 PostPipeline 历史与两个显示画布。每帧世界只模拟一次，声音只以玩家相机为听者。观察镜头不另建游戏。两视口人物剔除取并集。正式战役使用单视口空壳，不建双视口 DOM。
- `Script_EncounterPlayDialogue`：独立于音频的文字行动指令、真实人物头顶气泡与玩家视口底部回退。
- `AdvancedTools/Script_LevelFlowPlay`：编辑快照、播放／暂停／停止、右侧状态、内容指纹与宿主缓存。停止后不运行后台玩法或 GPU 渲染。
- `Script_EncounterPlaySplit`：本地人物铸模缓存边界（`LoadEncounterCast`），发布构建（`--deploy` / `--strip-dev-tools`）替换为 `Script_EncounterPlaySplitStub`，让 `EncounterPlay` 正式战役直接上线 GitHub Pages 而不引入 `AdvancedTools/`。
- `Script_EncounterArtilleryRuntime`：第一关回撤路线北方远距零星炮击实时运行时。按节拍时钟与玩家推进距离触发真实高抛物线 `Combat.FireShell`（含啸声、弹坑、墙体遮挡破片与震屏耳鸣）、`Vfx.IncomingMarker` 地面收缩落点提示圈、`Combat.GrenadeThreats` → HUD `来袭炮弹` 边缘预警、友军 AI 伏低避弹与试玩 2D 小地图实时预警圈；支持自动抬升仰角防山脊早撞、跳过已大幅甩开的陈旧落点，并在 `Suspend`/`Retry`/`Begin` 时彻底清零。

## 第一关正式战役同步（2026-11-23）

- 主菜单「开始」/「第一关」与 `?whitebox=p012` 复用 `EncounterPlay`（默认变体 `L1_BeishaheMerged`，13 阶段，01–07 共享 `FirstLevelEncounter`、08–13 为合并北沙河单村与炸桥，支持 `?variant=L1_Original` 与 `?missionStage=<stage|beat>`、`?skipOpening=1`）。
- 正式战役始终读取仓库提交的 `variant.defaultDocument`，不读取浏览器 `localStorage` / `sessionStorage` 中的编辑器草稿；编辑器试玩（`?encounterPlay=1`）仍读取 `sessionStorage` 草稿。
- 正式战役保留单视口、正式 HUD（顶部目标/提示、准星、弹药、交互）、Esc 暂停菜单、阵亡/潜行失败菜单（支持 R 键与按钮从检查点重试）与通关进度写入（`Progress.MarkCleared`）；人物模型加载失败容错已于 2026-11-29 统一（编辑器 Play 与正式战役一致：单次瞬态重试后若仍缺失则记录警告、暴露 `missingCharacters` 并退回备用骨架，编辑器同步弹出非阻塞提示；如需强拦截可显式附加 `?strictAssets=1`）。

## 开场声景与预热（2026-12-01）

- 用户反馈「开局到冬瓜被审问整个背景太安静」「直到捡枪才有音乐」：`ENCOUNTER_PLAY_STARTUP.audio.ambience` 原为 `false`，Encounter Play 根本不载环境包，而开场时间线只有零星离散音效、配乐要等实玩阶段才由 `Data_Play.music` 起。现在载环境包，开场时间线 `Signals` 轨用 `audio.ambience` / `audio.music` 标记驱动：洞里 `firstLevelOpeningDugout`（隔土闷炮、远处交火、落土吱呀）→ 69.8 s 塌洞切 `firstLevelOpeningFront`（洞外风声、远处枪炮、乌鸦）；配乐 `firstLevelShellShock`（炮后余震，0.55）垫在 1917 标题下，炮弹落下随耳鸣切掉，75.5 s 醒来后 0.45 回来，117.75 s「甩——」换 02 的 `firstLevelTrenchPulse`（0.7），实玩接手时同一首不重起。`AudioMain` 另补 19 条 100 m 外的远炮 / 机枪 / 步枪填对白长段。`TimelineDirector.PrepareAssets` 预取时间线用到的按需配乐。
- 实玩阶段环境床按 `Data_Play.ambience` 逐拍点同步（`EncounterPlay.SyncAmbience`）：01–03 沿用洞外那档，04 起回静默；开场已起好同一档时不重开，失败 / 通关淡出。
- 开场卡顿：01-3 炮弹落地那一帧现编 `ParticleVolume_DustImpact`（+体积贴图上传）与塌土三层粒子，实测卡 369 ms；01-2 传令兵背枪出场时现建布料背带 `Material_RifleSlingNylonV4`，卡 2.1 s。`EncounterPlay.Warmup` 现在在预热帧里照时间线真放一发 shell 爆炸、SmokeDust 烟源与 `SoilHeavyCrumble`（`WarmOpeningBlastFx`），建一份背带代理（`CreateSlingWarmProxy`），并提前上传所有已装角色套装贴图。改后整段 01–02 最长一帧约 250 ms（30.5 s 原背带 `Material_BackRifleSling` 仍现编一份，待查）。探针脚本做法：实时跑开场、逐帧记 `renderer.info.programs` 新增与长任务。

## 验收

- `node Taierzhuang1938/Script_EncounterArchitectureTest.mjs`：遭遇/场景数据 100% 纯 JSON（零旧账）、Timeline v2 契约校验、通用运行时零节拍硬编码只减不增棘轮（基线 `Data_EncounterArchitectureBaseline.json`，清理后 `--shrink` 收紧）与场景脚本零引擎耦合。
- `node Taierzhuang1938/Script_EncounterPlayTest.mjs`：镜头段禁用、全部可玩关键帧无纯计时过关、真实到达／死亡／交互结果、增援、草稿隔离和地形优化逐点等价。
- `node Taierzhuang1938/Script_EncounterPlayBrowserTest.mjs`：到可操作画面的加载计时、资源复用、三态按钮、暂停冻结、真实死亡／进区／爆炸推进底部时间线、右侧提示、单／双视口与停止恢复；截图 1280×720，音频静音。
- `node Taierzhuang1938/Script_EncounterInputBrowserTest.mjs`：真实键盘事件、暂停后继续的玩家位移、布局切换、外层 Esc 脱离与继续、持续运行一分钟的焦点保持；可通过 `ENCOUNTER_TEST_BASE` 指定本任务的 LocalPreview 服务。
- 复用 LevelFlow、场景、帧调度、士兵字段、模块图、开发工具隔离与 MotionVector 门禁。截图留 `tmp/EncounterPlay`，不提交。
