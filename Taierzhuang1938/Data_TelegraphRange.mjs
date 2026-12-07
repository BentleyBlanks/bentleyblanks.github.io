// 王铭章绝笔电报发报玩法测试场纯数据（?telegraph=1）。
// **纯 JSON 可序列化，零 three 依赖、零函数**（门禁 Script_DataJsonTest / Script_DataSourcesTest）。
//
// 史实口径（见 docs/Data_TengxianTimeline.md 与 Data_HistoryCodex.mjs）：
//   · 1938 年 3 月 16–17 日，第 122 师师长王铭章在滕县城内向第 22 集团军总司令孙震发出最后电报。
//   · 电报原件未见公布，各主流文献引录的长版作：
//       「职忆委座成仁之训，及开封面谕嘉慰之词，决以死拼，以报国家，以报知遇。职王铭章叩铣」
//     （「铣」为旧时电报韵目代日，即十六日；另有「决心死拼」异文）。
//   · 本测试场同时提供「史实全电（6 段）」与「核心绝笔（4 段）」两份电文，并配真实标准四位中文电码
//     与可切换的三种电键玩法模式（点划实敲 / 简拍按组 / 全码严格），方便直接对比终章手感。

export const TELEGRAPH_RANGE_ID = "TelegraphRange";

export const TELEGRAPH_RANGE_ORIGIN = Object.freeze({ x: 5000.0, z: 5000.0 });
export const TELEGRAPH_RANGE_SPAWN = Object.freeze({ x: 5000.0, z: 5000.62, ry: 0 });

/** 室内电台桌与关键物件的世界坐标锚点（与 Scene_TestTelegraph.json 对齐）。 */
export const TELEGRAPH_ANCHORS = Object.freeze({
  desk: Object.freeze({ x: 5000.0, y: 0.78, z: 4999.35 }),
  key: Object.freeze({ x: 5000.18, y: 0.78, z: 4999.48 }),
  paper: Object.freeze({ x: 4999.79, y: 0.786, z: 4999.46 }),
  radio: Object.freeze({ x: 5000.02, y: 0.78, z: 4999.08 }),
  connector: Object.freeze({ x: 4999.42, y: 0.78, z: 4999.26 }),
  lamp: Object.freeze({ x: 5000.56, y: 0.78, z: 4999.14 }),
  drafts: Object.freeze({ x: 5001.85, y: 0.74, z: 5000.42 }),
  seatEye: Object.freeze({ x: 5000.0, y: 1.32, z: 5000.14 }),
  seatLookTarget: Object.freeze({ x: 5000.02, y: 0.86, z: 4999.32 }),
  wangMingzhang: Object.freeze({ x: 4999.12, y: 0, z: 4997.92, yawRad: -0.28 }),
  staffOfficer: Object.freeze({ x: 5001.22, y: 0, z: 4998.08, yawRad: 0.18 }),
  shellNearYard: Object.freeze({ x: 4997.4, y: 0.4, z: 4990.5 }),
  shellFarEast: Object.freeze({ x: 5011.5, y: 0.4, z: 4985.0 }),
  shellFarWest: Object.freeze({ x: 4985.2, y: 0.4, z: 4982.0 }),
});

/** 三种可实时切换的发报玩法模式。 */
export const TELEGRAPH_KEYING_MODES = Object.freeze(["morse", "tapGroup", "strictDigits"]);

/** 两份电文预设：史实长版全电（6 报段） vs 核心绝笔短版（4 报段）。 */
export const TELEGRAPH_TEXT_PRESETS = Object.freeze(["full", "core"]);

/** 错码处理策略：forgiving = 仅提示当前码重敲；strictGroup = 本组作废重敲。 */
export const TELEGRAPH_ERROR_POLICIES = Object.freeze(["forgiving", "strictGroup"]);

/** 标准国际摩尔斯数字电码表（0–9，严格 5 码长，用于「全码严格」模式）。 */
export const MORSE_DIGITS = Object.freeze({
  "0": "-----",
  "1": ".----",
  "2": "..---",
  "3": "...--",
  "4": "....-",
  "5": ".....",
  "6": "-....",
  "7": "--...",
  "8": "---..",
  "9": "----.",
});

/** 军用短数/实用报务节拍（每个数字映射 2–3 拍标志性点划，供「点划实敲」模式在保持真点划手感的同时控制整封时长约 50–75 秒）。 */
export const MORSE_SHORT_DIGITS = Object.freeze({
  "0": "--",
  "1": ".-",
  "2": "..-",
  "3": "...-",
  "4": "....-",
  "5": "...",
  "6": "-..",
  "7": "--.",
  "8": "---.",
  "9": "-.",
});

/**
 * 电键手感、判定与炮击断线数值（纯数据、带出处与手感理由）。
 *   ditDahSplitS      点 / 划的分界时长（0.18 s）：短促轻点必为「点 ·」，略微按稳即进入「划 —」。
 *   minPressS         去抖最短按下时长（0.018 s），防止键盘抖动误判。
 *   dashFullCueS      实按进度条拉满为明确长划的参考时长（0.34 s）。
 *   groupCooldownS    简拍按组模式下组间冷却（沿用 Data_Telegraph 0.42 s 口径）。
 *   tapGroupDitGapS   简拍按组模式下自动连出「嗒」的间隔（沿用 Data_Telegraph 0.16 s）。
 *   reconnectHoldS    长按 F/R 重接松脱接头所需时长（沿用 Data_MissionCh6 ENGINE_REQUEST 1 的 1.2 s）。
 *   reconnectDecay    松手后重接进度缓退速率（每秒退 0.42，不清零，手抖不罚从头再来）。
 *   sidetoneHz        1930 年代军用发报机耳机/侧音音频频率（720 Hz，穿透炮声又不刺耳）。
 *   errorToneHz       错码低沉回响频率（215 Hz）。
 */
export const TELEGRAPH_TIMING = Object.freeze({
  ditDahSplitS: 0.18,
  minPressS: 0.018,
  dashFullCueS: 0.34,
  groupCooldownS: 0.42,
  tapGroupDitGapS: 0.16,
  reconnectHoldS: 1.2,
  reconnectDecayPerS: 0.42,
  sidetoneHz: 720,
  errorToneHz: 215,
  deskInteractRadiusM: 2.35,
  draftInteractRadiusM: 2.15,
  breakAfterSegmentFull: 3,
  breakAfterSegmentCore: 2,
  seatBlendSpeed: 7.5,
  keyTravelRad: 0.115,
  meterKickTarget: 0.86,
  ambientShellIntervalMinS: 6.5,
  ambientShellIntervalMaxS: 12.0,
});

/**
 * 王铭章 1938 年 3 月滕县绝笔电报 —— 6 个报段（史实长版全文）。
 * 每个报段均包含：
 *   id             报段编号
 *   phrase         对应中文电文
 *   codes          标准中文四位电码组（按《标准电码本》逐字核对）
 *   morseGroups    「点划实敲」模式的电码拍组（每组 4–5 拍点划，零死记硬背、节奏分明）
 *   strictDigits   「全码严格」模式下逐位展开的 4 位数字串（直接映射 MORSE_DIGITS）
 *   speakerCue     发完或进入该段时的现场克制语音字幕（无朗诵腔、不虚构煽情）
 *   shellIntensity 该段时的炮击压迫强度（0..1）
 */
export const WANG_TELEGRAM_FULL = Object.freeze([
  Object.freeze({
    id: "seg1_xun",
    phrase: "职忆委座成仁之训，",
    codes: Object.freeze(["5127", "2020", "1201", "1655", "2052", "0117", "0037", "2553"]),
    displayCode: "5127 2052",
    morseGroups: Object.freeze([
      Object.freeze({ code: "5127", chars: "职忆委座", pattern: ".-.-" }),
      Object.freeze({ code: "2052", chars: "成仁之训", pattern: "..-.-" }),
    ]),
    strictCode: "2052",
    shellIntensity: 0.25,
    staffCue: "第一组，起报。跟到报码纸敲。",
  }),
  Object.freeze({
    id: "seg2_kaifeng",
    phrase: "及开封面谕嘉慰之词，",
    codes: Object.freeze(["4764", "7030", "1410", "9421", "6171", "0858", "1984", "0037", "6102"]),
    displayCode: "7030 1410",
    morseGroups: Object.freeze([
      Object.freeze({ code: "7030", chars: "及开封面", pattern: "--.-" }),
      Object.freeze({ code: "1984", chars: "谕嘉慰之词", pattern: ".--.." }),
    ]),
    strictCode: "7030",
    shellIntensity: 0.42,
    staffCue: "第二组对上了，莫急，稳住手。",
  }),
  Object.freeze({
    id: "seg3_sipin",
    phrase: "决以死拼，",
    codes: Object.freeze(["0414", "0110", "2984", "2179"]),
    displayCode: "0414 2984",
    morseGroups: Object.freeze([
      Object.freeze({ code: "0414", chars: "决以", pattern: "-..-" }),
      Object.freeze({ code: "2984", chars: "死拼", pattern: "..--." }),
    ]),
    strictCode: "0414",
    shellIntensity: 0.68,
    staffCue: "炮声靠过来了，接起敲！",
  }),
  Object.freeze({
    id: "seg4_guojia",
    phrase: "以报国家，",
    codes: Object.freeze(["0110", "1032", "0948", "1367"]),
    displayCode: "1032 0948",
    morseGroups: Object.freeze([
      Object.freeze({ code: "1032", chars: "以报", pattern: ".--." }),
      Object.freeze({ code: "0948", chars: "国家", pattern: "---.." }),
    ]),
    strictCode: "0948",
    shellIntensity: 0.85,
    staffCue: "线接回来了！后头两句，发出去！",
  }),
  Object.freeze({
    id: "seg5_zhiyu",
    phrase: "以报知遇。",
    codes: Object.freeze(["0110", "1032", "4249", "6657"]),
    displayCode: "4249 6657",
    morseGroups: Object.freeze([
      Object.freeze({ code: "4249", chars: "以报知", pattern: "..-." }),
      Object.freeze({ code: "6657", chars: "遇", pattern: "-.-." }),
    ]),
    strictCode: "4249",
    shellIntensity: 0.94,
    staffCue: "还剩落款！顶住，莫断！",
  }),
  Object.freeze({
    id: "seg6_sign",
    phrase: "职王铭章叩铣",
    codes: Object.freeze(["5127", "3769", "6900", "4545", "0662", "6898"]),
    displayCode: "3769 6900 4545",
    morseGroups: Object.freeze([
      Object.freeze({ code: "3769", chars: "职王铭章", pattern: "...--" }),
      Object.freeze({ code: "6898", chars: "叩铣（发毕）", pattern: ".-.-." }),
    ]),
    strictCode: "3769",
    shellIntensity: 1.0,
    staffCue: "最后一组——收尾信号！",
  }),
]);

/** 核心绝笔短版（聚焦最广为传诵的 18 字：决以死拼，以报国家，以报知遇。职王铭章叩铣）。 */
export const WANG_TELEGRAM_CORE = Object.freeze(WANG_TELEGRAM_FULL.slice(2));

/** 电报头与史实注记（遵守 Data_HistoryCodex.mjs 严谨史源口径）。 */
export const WANG_TELEGRAM_META = Object.freeze({
  headerTitle: "国民革命军陆军第一百二十二师司令部　发报底稿",
  toLine: "致：第二十二集团军总司令孙（震）",
  fromLine: "发：滕县城内临时师部　第 122 师师长王铭章",
  dateLine: "中华民国二十七年三月（韵目代日：铣＝十六日；十七日殉国）",
  fullText: "职忆委座成仁之训，及开封面谕嘉慰之词，决以死拼，以报国家，以报知遇。职王铭章叩铣",
  coreText: "决以死拼，以报国家，以报知遇。职王铭章叩铣",
  sourceNote: "史实注记：该电原件未见公布，电文据主流抗战史述转引（另有「决心死拼」异文）；「铣」为旧时电报韵目代日，即十六日。王铭章于次日（1938 年 3 月 17 日）在滕县殉国。由玩家操作电键亲手发报为本作互动设计。",
});

/** 旁侧弹药箱上压着的前两封电报底稿（可起身走近按 F 查看，呼应终章阶段①）。 */
export const TELEGRAPH_EARLIER_DRAFTS = Object.freeze([
  Object.freeze({
    id: "draft1",
    title: "已发底稿（一）· 三月十五日",
    summary: "急报界河、北沙河当面敌情：日军第十师团濑谷支队附重炮、战车压向滕县，请速调援军。",
    note: "通信参谋注：前两封都发出去了，援军还是没得消息。",
  }),
  Object.freeze({
    id: "draft2",
    title: "已发底稿（二）· 三月十六日",
    summary: "东关外壕激战竟日，城垣被重炮轰开缺口，守军伤亡惨重，再次电请速援。",
    note: "落款是同一个人。桌旁还留着烧毁密码本用的火盆。",
  }),
]);

/** 关卡阶段表（纯 JSON，供 Script_SandboxPlugin_Telegraph 挂接独立场景 TestTelegraph）。 */
export const TELEGRAPH_RANGE_PHASE = Object.freeze({
  id: TELEGRAPH_RANGE_ID,
  sandbox: true,
  sandboxKey: "telegraph",
  glyph: "电",
  date: "终章发报",
  label: "王铭章绝笔电报测试场",
  place: "滕县临时师部 · 亲手点划发报 · 炮击断线重连",
  story: TELEGRAPH_RANGE_ID,
  sky: "burningStreet",
  ambience: "burning",
  music: null,
  minutes: 600,
  cameraFar: 240,
  groundImpactDust: true,
  ambientAircraft: false,
  nraPool: 9999,
  poolGain: 0,
  ijaPool: 0,
  ijaPressure: 0,
  ijaSpawn: Object.freeze([]),
  ijaSupport: Object.freeze([]),
  ijaForce: Object.freeze({ lmgEvery: 13, hmgTeams: 0, engineers: false, armor: 0, motorTransport: "rearOnly" }),
  bounds: Object.freeze({ minX: 4960, maxX: 5040, minZ: 4960, maxZ: 5040 }),
  spawn: TELEGRAPH_RANGE_SPAWN,
  zones: Object.freeze([
    Object.freeze({ id: "HqTelegraphDesk", name: "师部发报台", x: 5000.0, z: 4999.35, radius: 5 }),
    Object.freeze({ id: "HqDraftCrate", name: "前两封电报底稿", x: 5001.85, z: 5000.42, radius: 3 }),
  ]),
  objectives: Object.freeze([
    "坐在师部电台桌前，亲手按电键发出王铭章最后一封绝笔电报",
  ]),
  brief: Object.freeze([]),
  mechanic: "Space / 左键短点发点(·) · 长按发划(—) · 断线后长按 F/R 重接接头 · E/WASD 起身巡视师部",
  loadoutOverride: Object.freeze({
    primary: "HanYang",
    secondary: null,
    melee: "Dadao",
    throwables: Object.freeze({ Grenade: 2 }),
    spareClips: 1,
  }),
});
