// Data_Text_TelegraphRange.mjs — 王铭章绝笔电报发报测试场（?telegraph=1）的界面文案表。
// 纯数据，不 import three。键前缀 `telegraphLab.`，由 Data_Locale_zhCN.mjs 拼表。
// 所有词句均严格对齐 Font_Ui.json 已打包子集，不引入未烘焙生僻字。

export const GATED_MODULES = Object.freeze([
  "Script_TelegraphKeyRules.mjs",
  "Script_TelegraphRange.mjs",
  "Script_TelegraphRangeField.mjs",
  "Script_TelegraphRangeLab.mjs",
]);

export const DYNAMIC_PREFIXES = Object.freeze([
  "telegraphLab.mode.",
  "telegraphLab.preset.",
  "telegraphLab.policy.",
]);

export const TEXT = Object.freeze({
  "telegraphLab.aria": "王铭章绝笔发报测试面板",
  "telegraphLab.title": "绝笔发报测试场",
  "telegraphLab.subtitle": "滕县临时师部 · 亲手发报",
  "telegraphLab.collapse": "收起",
  "telegraphLab.expand": "展开",

  "telegraphLab.sec.mode": "电键模式",
  "telegraphLab.mode.morse": "点划实按",
  "telegraphLab.mode.tapGroup": "简拍按组",
  "telegraphLab.mode.strictDigits": "四位全码",

  "telegraphLab.sec.preset": "电文长短",
  "telegraphLab.preset.full": "史实全电",
  "telegraphLab.preset.core": "核心绝笔",

  "telegraphLab.sec.policy": "错码判定",
  "telegraphLab.policy.forgiving": "单码重按",
  "telegraphLab.policy.strictGroup": "整组重发",

  "telegraphLab.sec.shelling": "战场压迫",
  "telegraphLab.btn.shellOn": "炮击压迫：开",
  "telegraphLab.btn.shellOff": "炮击压迫：关",
  "telegraphLab.btn.breakNow": "立刻震松接头",
  "telegraphLab.btn.stand": "起身查看师部",
  "telegraphLab.btn.sit": "坐回电台桌",
  "telegraphLab.btn.reset": "重新发报",

  "telegraphLab.stat.progress": "报段进度",
  "telegraphLab.stat.accuracy": "准确率",
  "telegraphLab.stat.strokes": "已发点划",
  "telegraphLab.stat.wire": "线路状态",
  "telegraphLab.stat.wireOk": "接通",
  "telegraphLab.stat.wireBroken": "接头松脱",
  "telegraphLab.stat.wireDone": "已发毕",

  "telegraphLab.paper.tag": "电报底稿 · 报码纸",
  "telegraphLab.paper.to": "致：孙总司令",
  "telegraphLab.paper.group": "当前码组 {code}",
  "telegraphLab.paper.symbolDit": "短点（轻按一下）",
  "telegraphLab.paper.symbolDah": "长划（按稳再松）",
  "telegraphLab.paper.tapGroupCue": "按 Space / 左键发出这一组",
  "telegraphLab.paper.gaugeDit": "点 ·",
  "telegraphLab.paper.gaugeDah": "划 —",
  "telegraphLab.paper.holdHint": "短按为点 · 长按过线为划 —",
  "telegraphLab.paper.errorRetry": "节拍没对上，重按这一拍（{want}）",
  "telegraphLab.paper.errorGroup": "码错，本组作废，从头重发",
  "telegraphLab.paper.brokenTitle": "炮击震松了电台接头！",
  "telegraphLab.paper.brokenDesc": "现在按电键没反应 —— 按住 F 或 R 接回接头（{pct}%）",
  "telegraphLab.paper.reconnecting": "正在用力按紧接头…… {pct}%",
  "telegraphLab.paper.reconnected": "接头接回去了！接着发！",
  "telegraphLab.paper.sendingGroup": "正在发码……",
  "telegraphLab.paper.standingNote": "已离开电台桌（进度已保留），走近按 F 坐回发报",

  "telegraphLab.prompt.keyDit": "短点 ·（发短码）",
  "telegraphLab.prompt.keyDah": "长按 —（发长码）",
  "telegraphLab.prompt.keyGroup": "按电键发下一组",
  "telegraphLab.prompt.reconnect": "按住重接松脱接头",
  "telegraphLab.prompt.stand": "起身查看师部",
  "telegraphLab.prompt.sit": "坐上电台桌发报",
  "telegraphLab.prompt.drafts": "查看前两封底稿",
  "telegraphLab.prompt.panel": "放开鼠标调面板",
  "telegraphLab.prompt.replay": "重头再发一遍",

  "telegraphLab.cue.open": "王铭章：「电台还能发不？」 参谋：「还能发。」 王铭章：「那就发。」",
  "telegraphLab.cue.break": "参谋：「炮！接头松了！」 小秦：「我接！莫断！」",
  "telegraphLab.cue.done1": "小秦：「发毕。」",
  "telegraphLab.cue.done2": "王铭章：「收起。」",

  "telegraphLab.draft.title": "案上压着的前两封电报底稿",
  "telegraphLab.draft.close": "按 F 或 Esc 收起底稿",

  "telegraphLab.done.kicker": "一九三八年三月 · 山东滕县",
  "telegraphLab.done.title": "发毕",
  "telegraphLab.done.sub": "最后一封电报，是你亲手发出去的。",
  "telegraphLab.done.time": "耗时 {sec} 秒",
  "telegraphLab.done.acc": "点划准确率 {pct}%",
  "telegraphLab.done.strokes": "亲手按键 {count} 次",
  "telegraphLab.done.mistakes": "错码修正 {count} 次",
  "telegraphLab.done.replayBtn": "再发一遍",
  "telegraphLab.done.inspectBtn": "起身查看师部",
});
