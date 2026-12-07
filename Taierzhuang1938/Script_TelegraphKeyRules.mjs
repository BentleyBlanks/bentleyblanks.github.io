// 王铭章绝笔电报发报玩法纯规则状态机（?telegraph=1）。
// **纯规则，零 three 依赖、零 DOM 依赖、确定性无 Math.random**，可直接在纯 Node 中跑全量单测。
//
// 核心机制：
//   1. 三种发报模式实时切换对比：
//        · morse        点划实按（默认）：短按发点「·」、按稳过分界发划「—」，按报码纸逐组敲完绝笔电文；
//        · tapGroup     简拍按组：按一下发一组（自动顺序轮播电键单点，与 Script_Telegraph 终章简版口径直接对照）；
//        · strictDigits 四位全码：将每个报段的核心四位电码展开为标准 5 码国际摩尔斯数字逐拍敲完。
//   2. 两种错码策略：
//        · forgiving    单码重按（默认）：错拍只提示重按当前这一拍，不惩罚卡关；
//        · strictGroup  整组重发：错拍作废当前码组，模拟真实电报错码重拍纪律。
//   3. 炮击震松接头与长按重连：
//        · 发完预设报段后（或调试手动触发）近爆震松接头，电台断电、按电键只出空响；
//        · 长按 F/R 1.2 秒接回（松手缓退不清零），接通后继续敲完「以报国家，以报知遇。职王铭章叩铣」。

import { Clamp, Clamp01 } from "./Script_Noise.mjs";
import {
  TELEGRAPH_KEYING_MODES,
  TELEGRAPH_TEXT_PRESETS,
  TELEGRAPH_ERROR_POLICIES,
  MORSE_DIGITS,
  TELEGRAPH_TIMING,
  WANG_TELEGRAM_FULL,
  WANG_TELEGRAM_CORE,
} from "./Data_TelegraphRange.mjs";

export const STROKE_DIT = ".";
export const STROKE_DAH = "-";

/**
 * 根据按住时长判定一次按键是「点（.）」还是「划（-）」。
 * 只要是一次真实的按下松开（durationS > 0），极快轻点也一律认作点「.」，绝不吞输入。
 */
export function ClassifyKeyStroke(durationS, timing = TELEGRAPH_TIMING) {
  const dur = Number(durationS);
  if (!Number.isFinite(dur) || dur <= 0) return null;
  const split = Number(timing?.ditDahSplitS) || TELEGRAPH_TIMING.ditDahSplitS;
  return dur >= split ? STROKE_DAH : STROKE_DIT;
}

/**
 * 实时按住进度预览：用于在玩家按住电键期间实时拉动「点 · | 划 —」指示条，
 * 让第一次接触摩尔斯电键的玩家第一下就能直观感受点与划的分界手感。
 */
export function PreviewKeyHold(durationS, timing = TELEGRAPH_TIMING) {
  const dur = Math.max(0, Number(durationS) || 0);
  const split = Math.max(0.05, Number(timing?.ditDahSplitS) || TELEGRAPH_TIMING.ditDahSplitS);
  const full = Math.max(split + 0.05, Number(timing?.dashFullCueS) || TELEGRAPH_TIMING.dashFullCueS);
  const ratio = Clamp01(dur / full);
  const splitFrac = Clamp01(split / full);
  const crossedSplit = dur >= split;
  return {
    active: dur > 0,
    durationS: dur,
    ratio,
    splitFrac,
    crossedSplit,
    symbol: crossedSplit ? STROKE_DAH : STROKE_DIT,
  };
}

/** 将标准 4 位数字串展开为严格 5 码摩尔斯分组（供 strictDigits 模式使用）。 */
export function BuildStrictDigitGroups(strictCode, phrase) {
  const digits = String(strictCode || "").replace(/[^0-9]/g, "");
  const out = [];
  for (let i = 0; i < digits.length; i += 1) {
    const ch = digits[i];
    const pattern = MORSE_DIGITS[ch] || "-----";
    out.push({
      code: `${digits}[${i + 1}/${digits.length}:${ch}]`,
      digit: ch,
      chars: phrase,
      pattern,
    });
  }
  return out;
}

/** 根据电文篇幅与发报模式生成规范化报段与码组清单。 */
export function BuildTelegramPlan(presetId = "full", mode = "morse") {
  const safePreset = TELEGRAPH_TEXT_PRESETS.includes(presetId) ? presetId : "full";
  const safeMode = TELEGRAPH_KEYING_MODES.includes(mode) ? mode : "morse";
  const rawSegments = safePreset === "core" ? WANG_TELEGRAM_CORE : WANG_TELEGRAM_FULL;

  const segments = [];
  const flatGroups = [];
  let totalStrokes = 0;

  for (let sIdx = 0; sIdx < rawSegments.length; sIdx += 1) {
    const seg = rawSegments[sIdx];
    const groups = [];
    if (safeMode === "strictDigits") {
      const digitGroups = BuildStrictDigitGroups(seg.strictCode, seg.phrase);
      for (let gIdx = 0; gIdx < digitGroups.length; gIdx += 1) {
        const dg = digitGroups[gIdx];
        const symbols = [...dg.pattern];
        const entry = {
          globalIndex: flatGroups.length,
          segmentIndex: sIdx,
          localIndex: gIdx,
          code: dg.code,
          digit: dg.digit,
          chars: dg.chars,
          pattern: dg.pattern,
          symbols,
        };
        groups.push(entry);
        flatGroups.push(entry);
        totalStrokes += symbols.length;
      }
    } else if (safeMode === "tapGroup") {
      const entry = {
        globalIndex: flatGroups.length,
        segmentIndex: sIdx,
        localIndex: 0,
        code: seg.displayCode,
        digit: null,
        chars: seg.phrase,
        pattern: seg.morseGroups[0]?.pattern || ".-.",
        symbols: [STROKE_DIT],
      };
      groups.push(entry);
      flatGroups.push(entry);
      totalStrokes += 1;
    } else {
      for (let gIdx = 0; gIdx < seg.morseGroups.length; gIdx += 1) {
        const mg = seg.morseGroups[gIdx];
        const symbols = [...mg.pattern];
        const entry = {
          globalIndex: flatGroups.length,
          segmentIndex: sIdx,
          localIndex: gIdx,
          code: mg.code,
          digit: null,
          chars: mg.chars,
          pattern: mg.pattern,
          symbols,
        };
        groups.push(entry);
        flatGroups.push(entry);
        totalStrokes += symbols.length;
      }
    }

    segments.push({
      index: sIdx,
      id: seg.id,
      phrase: seg.phrase,
      codes: [...seg.codes],
      displayCode: seg.displayCode,
      shellIntensity: seg.shellIntensity,
      staffCue: seg.staffCue,
      groups,
      firstGroupIndex: groups[0]?.globalIndex ?? 0,
      lastGroupIndex: groups[groups.length - 1]?.globalIndex ?? 0,
    });
  }

  const rawBreak = safePreset === "core"
    ? TELEGRAPH_TIMING.breakAfterSegmentCore
    : TELEGRAPH_TIMING.breakAfterSegmentFull;
  const breakAfterSegment = segments.length >= 2
    ? Clamp(rawBreak, 1, segments.length - 1)
    : null;

  return {
    preset: safePreset,
    mode: safeMode,
    segments,
    groups: flatGroups,
    totalSegments: segments.length,
    totalGroups: flatGroups.length,
    totalStrokes,
    breakAfterSegment,
  };
}

/** 计算给定码组在简拍按组模式下的确定性「嗒」声次数（2 或 3 声，不随机）。 */
export function TapGroupBurstCount(code, groupIndex) {
  let sum = groupIndex * 3;
  const text = String(code || "");
  for (let i = 0; i < text.length; i += 1) sum += text.charCodeAt(i);
  return 2 + (sum % 2);
}

/**
 * 亲手发报测试场状态机。
 * 通过事件回调 `onEvent(type, payload)` 向音频/3D/UI 层广播节拍，不反向耦合任何渲染或 DOM。
 */
export class TelegraphKeySession {
  constructor(opts = {}) {
    this.timing = { ...TELEGRAPH_TIMING, ...(opts.timing || {}) };
    this.onEvent = typeof opts.onEvent === "function" ? opts.onEvent : null;
    this.mode = TELEGRAPH_KEYING_MODES.includes(opts.mode) ? opts.mode : "morse";
    this.preset = TELEGRAPH_TEXT_PRESETS.includes(opts.preset) ? opts.preset : "full";
    this.errorPolicy = TELEGRAPH_ERROR_POLICIES.includes(opts.errorPolicy) ? opts.errorPolicy : "forgiving";
    this.shellingEnabled = opts.shellingEnabled !== false;
    this.Begin();
  }

  Begin(overrides = {}) {
    if (overrides.mode && TELEGRAPH_KEYING_MODES.includes(overrides.mode)) this.mode = overrides.mode;
    if (overrides.preset && TELEGRAPH_TEXT_PRESETS.includes(overrides.preset)) this.preset = overrides.preset;
    if (overrides.errorPolicy && TELEGRAPH_ERROR_POLICIES.includes(overrides.errorPolicy)) {
      this.errorPolicy = overrides.errorPolicy;
    }
    if (typeof overrides.shellingEnabled === "boolean") this.shellingEnabled = overrides.shellingEnabled;

    this.plan = BuildTelegramPlan(this.preset, this.mode);
    if (overrides.breakAfterSegment !== undefined) {
      this.breakAfterSegment = overrides.breakAfterSegment === null
        ? null
        : Clamp(Math.round(Number(overrides.breakAfterSegment) || 0), 1, Math.max(1, this.plan.totalSegments - 1));
    } else {
      this.breakAfterSegment = this.plan.breakAfterSegment;
    }

    this.phase = "ready";            // "ready" | "keying" | "bursting" | "broken" | "done"
    this.groupIndex = 0;
    this.symbolIndex = 0;
    this.completedSegments = 0;
    this.elapsedS = 0;
    this.activeKeyingS = 0;
    this.startedAtS = null;
    this.completedAtS = null;

    // 实时按压与节拍态
    this.holdingKey = false;
    this.holdDurationS = 0;
    this.cooldownLeft = 0;
    this.burstDitsLeft = 0;
    this.burstTimer = 0;
    this.burstTotalS = 0;
    this.burstLeftS = 0;

    // 炮击断线与重连态
    this.breakTriggered = false;
    this.disconnectCount = 0;
    this.reconnectCount = 0;
    this.reconnectHolding = false;
    this.reconnectProgress = 0;
    this.lastBreakReason = null;

    // 错码与统计态
    this.lastError = null;
    this.errorFlashS = 0;
    this.lastStroke = null;
    this.stats = {
      presses: 0,
      correctStrokes: 0,
      mistakes: 0,
      groupResets: 0,
      deadPresses: 0,
      groupsSent: 0,
      segmentsSent: 0,
    };
    this.eventLog = [];
    this._Emit("begin", { mode: this.mode, preset: this.preset, totalSegments: this.plan.totalSegments });
    return this.View();
  }

  get CurrentGroup() {
    return this.plan.groups[this.groupIndex] || null;
  }

  get CurrentSegment() {
    const grp = this.CurrentGroup;
    if (grp) return this.plan.segments[grp.segmentIndex] || null;
    return this.plan.segments[this.plan.segments.length - 1] || null;
  }

  get ExpectedSymbol() {
    const grp = this.CurrentGroup;
    if (!grp || this.phase === "done") return null;
    return grp.symbols[this.symbolIndex] || null;
  }

  get AccuracyPct() {
    const total = this.stats.correctStrokes + this.stats.mistakes;
    return total > 0 ? Math.round((this.stats.correctStrokes / total) * 100) : 100;
  }

  /** 按下电键（Space / 左键 / J / Debug.KeyDown）。 */
  KeyDown(source = "player") {
    if (this.phase === "done") {
      return { accepted: false, reason: "done", sidetone: false, deadClick: false };
    }
    if (this.phase === "broken") {
      this.stats.deadPresses += 1;
      this._Emit("deadKey", { source, deadPresses: this.stats.deadPresses });
      return { accepted: false, reason: "broken", sidetone: false, deadClick: true };
    }
    if (this.holdingKey) {
      return { accepted: false, reason: "alreadyHolding", sidetone: false, deadClick: false };
    }

    if (this.startedAtS === null) this.startedAtS = this.elapsedS;

    // 简拍按组模式：按一下即触发一段确定性「嗒」连拍，走组间冷却（与 Script_Telegraph 对标）
    if (this.mode === "tapGroup") {
      if (this.phase === "bursting" || this.cooldownLeft > 0) {
        return { accepted: false, reason: "cooldown", sidetone: false, deadClick: false };
      }
      const grp = this.CurrentGroup;
      if (!grp) return { accepted: false, reason: "done", sidetone: false, deadClick: false };
      const dits = TapGroupBurstCount(grp.code, this.groupIndex);
      this.stats.presses += 1;
      this.phase = "bursting";
      this.burstDitsLeft = Math.max(0, dits - 1);
      this.burstTimer = 0;
      this.burstTotalS = Math.max(0.08, (dits - 1) * this.timing.tapGroupDitGapS + 0.08);
      this.burstLeftS = this.burstTotalS;
      this._Emit("keyDown", { source, mode: this.mode, groupIndex: this.groupIndex });
      this._Emit("burstDit", { index: 0, total: dits });
      return { accepted: true, reason: "burst", sidetone: true, deadClick: false };
    }

    // 点划实按 / 四位全码模式：开始模拟实时按压，侧音长鸣直至松手
    this.holdingKey = true;
    this.holdDurationS = 0;
    this.phase = "keying";
    this.stats.presses += 1;
    this._Emit("keyDown", { source, mode: this.mode, expected: this.ExpectedSymbol });
    return { accepted: true, reason: "holdStart", sidetone: true, deadClick: false };
  }

  /** 松开电键：结算本次按压为点（.）或划（-），校验并推进报码纸。 */
  KeyUp(source = "player", forcedDurationS = null) {
    if (this.mode === "tapGroup") {
      return { accepted: false, reason: "tapGroupAuto" };
    }
    if (!this.holdingKey) {
      return { accepted: false, reason: "notHolding" };
    }
    const rawDur = forcedDurationS !== null ? Number(forcedDurationS) : this.holdDurationS;
    const durationS = Math.max(this.timing.minPressS, Number.isFinite(rawDur) ? rawDur : this.timing.minPressS);
    this.holdingKey = false;
    this.holdDurationS = 0;

    if (this.phase === "broken" || this.phase === "done") {
      return { accepted: false, reason: this.phase };
    }
    this.phase = "ready";

    const stroke = ClassifyKeyStroke(durationS, this.timing);
    const expected = this.ExpectedSymbol;
    const grp = this.CurrentGroup;
    if (!stroke || !expected || !grp) {
      return { accepted: false, reason: "noTarget" };
    }

    const matched = stroke === expected;
    this.lastStroke = {
      symbol: stroke,
      expected,
      matched,
      durationS,
      atS: this.elapsedS,
      source,
    };

    if (matched) {
      this.stats.correctStrokes += 1;
      this.lastError = null;
      this.errorFlashS = 0;
      this.symbolIndex += 1;
      this._Emit("strokeMatch", {
        stroke,
        durationS,
        groupIndex: this.groupIndex,
        symbolIndex: this.symbolIndex,
        symbolCount: grp.symbols.length,
      });
      if (this.symbolIndex >= grp.symbols.length) {
        this._CompleteCurrentGroup();
      }
      return { accepted: true, matched: true, stroke, expected, durationS, phase: this.phase };
    }

    // 错码：不罚失败，按错码策略处理
    this.stats.mistakes += 1;
    this.errorFlashS = 1.4;
    let groupReset = false;
    if (this.errorPolicy === "strictGroup" && this.symbolIndex > 0) {
      this.symbolIndex = 0;
      this.stats.groupResets += 1;
      groupReset = true;
    }
    this.lastError = {
      expected,
      got: stroke,
      policy: this.errorPolicy,
      groupReset,
      atS: this.elapsedS,
    };
    this._Emit("strokeMismatch", { ...this.lastError, durationS });
    return { accepted: true, matched: false, stroke, expected, durationS, groupReset, phase: this.phase };
  }

  /** 便捷口：一次性按指定符号送入一拍（用于自动化验证与 Debug.SendStroke）。 */
  SendStroke(symbol, source = "debug") {
    const down = this.KeyDown(source);
    if (!down.accepted) return down;
    if (this.mode === "tapGroup") {
      this.Update(this.burstTotalS + 0.05);
      return { accepted: true, matched: true, mode: "tapGroup", phase: this.phase };
    }
    const dur = symbol === STROKE_DAH
      ? this.timing.ditDahSplitS + 0.11
      : this.timing.ditDahSplitS * 0.48;
    this.holdDurationS = dur;
    return this.KeyUp(source, dur);
  }

  /** 炮击近爆导致电源/天线接头松脱。正在敲的一组半截作废，须长按重接。 */
  ForceDisconnect(reason = "shell") {
    if (this.phase === "done" || this.phase === "broken") return false;
    this.holdingKey = false;
    this.holdDurationS = 0;
    this.burstDitsLeft = 0;
    this.burstLeftS = 0;
    this.cooldownLeft = 0;
    this.symbolIndex = 0; // 半组电码对端收不到，断线后从当前码组首拍重发
    this.phase = "broken";
    this.breakTriggered = true;
    this.disconnectCount += 1;
    this.reconnectHolding = false;
    this.reconnectProgress = 0;
    this.lastBreakReason = reason;
    this._Emit("wireBreak", {
      reason,
      completedSegments: this.completedSegments,
      groupIndex: this.groupIndex,
    });
    return true;
  }

  /** 玩家按住 / 松开重接接头键（F 或 R）。 */
  SetReconnectHolding(holding) {
    const next = !!holding && this.phase === "broken";
    if (next !== this.reconnectHolding) {
      this.reconnectHolding = next;
      this._Emit(next ? "reconnectStart" : "reconnectPause", { progress: this.reconnectProgress });
    }
    return this.reconnectHolding;
  }

  /** 立刻完成重连（供调试口或自动化取证使用）。 */
  CompleteReconnect(reason = "player") {
    if (this.phase !== "broken") return false;
    this.phase = "ready";
    this.reconnectHolding = false;
    this.reconnectProgress = 0;
    this.reconnectCount += 1;
    this.cooldownLeft = this.mode === "tapGroup" ? this.timing.groupCooldownS * 0.5 : 0;
    this._Emit("wireReconnect", { reason, reconnectCount: this.reconnectCount });
    return true;
  }

  /** 每帧推进按压时长、简拍连拍、重接进度与错误提示衰减。 */
  Update(dt) {
    const step = Clamp(Number(dt) || 0, 0, 0.1);
    if (step <= 0) return this.View();

    this.elapsedS += step;
    if (this.startedAtS !== null && this.phase !== "done") this.activeKeyingS += step;
    if (this.cooldownLeft > 0) this.cooldownLeft = Math.max(0, this.cooldownLeft - step);
    if (this.errorFlashS > 0) this.errorFlashS = Math.max(0, this.errorFlashS - step);

    if (this.holdingKey && this.phase === "keying") {
      this.holdDurationS += step;
    }

    if (this.phase === "bursting") {
      this.burstLeftS = Math.max(0, this.burstLeftS - step);
      this.burstTimer += step;
      while (this.burstDitsLeft > 0 && this.burstTimer >= this.timing.tapGroupDitGapS) {
        this.burstTimer -= this.timing.tapGroupDitGapS;
        this.burstDitsLeft -= 1;
        this._Emit("burstDit", { remaining: this.burstDitsLeft });
      }
      if (this.burstLeftS <= 0 && this.burstDitsLeft <= 0) {
        this.stats.correctStrokes += 1;
        this.phase = "ready";
        this.cooldownLeft = this.timing.groupCooldownS;
        this._CompleteCurrentGroup();
      }
    }

    if (this.phase === "broken") {
      if (this.reconnectHolding) {
        this.reconnectProgress = Clamp01(this.reconnectProgress + step / this.timing.reconnectHoldS);
        if (this.reconnectProgress >= 1) {
          this.CompleteReconnect("player");
        }
      } else if (this.reconnectProgress > 0) {
        // 松手后缓慢回落，不瞬间清零（保护手感）
        this.reconnectProgress = Math.max(0, this.reconnectProgress - step * this.timing.reconnectDecayPerS);
      }
    }

    return this.View();
  }

  _CompleteCurrentGroup() {
    const grp = this.CurrentGroup;
    if (!grp) return;
    const seg = this.plan.segments[grp.segmentIndex];
    this.stats.groupsSent += 1;
    this.groupIndex += 1;
    this.symbolIndex = 0;

    this._Emit("groupDone", {
      groupIndex: grp.globalIndex,
      segmentIndex: grp.segmentIndex,
      code: grp.code,
      chars: grp.chars,
    });

    const segFinished = this.groupIndex > seg.lastGroupIndex;
    if (segFinished) {
      this.completedSegments = seg.index + 1;
      this.stats.segmentsSent = this.completedSegments;
      this._Emit("segmentDone", {
        segmentIndex: seg.index,
        id: seg.id,
        phrase: seg.phrase,
        completedSegments: this.completedSegments,
        totalSegments: this.plan.totalSegments,
      });

      if (this.completedSegments >= this.plan.totalSegments) {
        this.phase = "done";
        this.holdingKey = false;
        this.holdDurationS = 0;
        this.completedAtS = this.elapsedS;
        this._Emit("complete", {
          durationS: this.activeKeyingS,
          accuracyPct: this.AccuracyPct,
          stats: { ...this.stats },
        });
        return;
      }

      if (
        this.shellingEnabled
        && !this.breakTriggered
        && this.breakAfterSegment !== null
        && this.completedSegments >= this.breakAfterSegment
      ) {
        this.ForceDisconnect("shell");
      }
    }
  }

  _Emit(type, payload = {}) {
    this.eventLog.push({ type, atS: this.elapsedS, ...payload });
    if (this.eventLog.length > 80) this.eventLog.shift();
    this.onEvent?.(type, payload);
  }

  /** 供 HUD、3D 报码纸画布与机械臂/电表同步的脱敏快照。 */
  View() {
    const curGroup = this.CurrentGroup;
    const curSeg = this.CurrentSegment;
    const holdPreview = this.holdingKey
      ? PreviewKeyHold(this.holdDurationS, this.timing)
      : PreviewKeyHold(0, this.timing);

    const segments = this.plan.segments.map((seg) => {
      const done = seg.index < this.completedSegments;
      const active = !done && this.phase !== "done" && curSeg?.index === seg.index;
      return {
        index: seg.index,
        id: seg.id,
        phrase: seg.phrase,
        displayCode: seg.displayCode,
        done,
        active,
        shellIntensity: seg.shellIntensity,
        staffCue: seg.staffCue,
      };
    });

    const activeSymbols = curGroup && this.phase !== "done"
      ? curGroup.symbols.map((sym, idx) => ({
        index: idx,
        symbol: sym,
        done: idx < this.symbolIndex,
        active: idx === this.symbolIndex,
      }))
      : [];

    const totalStrokesDone = this.stats.correctStrokes;
    const overallProgress = this.plan.totalStrokes > 0
      ? Clamp01(totalStrokesDone / this.plan.totalStrokes)
      : 0;

    return {
      mode: this.mode,
      preset: this.preset,
      errorPolicy: this.errorPolicy,
      shellingEnabled: this.shellingEnabled,
      phase: this.phase,
      broken: this.phase === "broken",
      done: this.phase === "done",
      holdingKey: this.holdingKey,
      holdPreview,
      reconnectHolding: this.reconnectHolding,
      reconnectProgress: this.reconnectProgress,
      completedSegments: this.completedSegments,
      totalSegments: this.plan.totalSegments,
      groupIndex: this.groupIndex,
      totalGroups: this.plan.totalGroups,
      symbolIndex: this.symbolIndex,
      expectedSymbol: this.ExpectedSymbol,
      currentGroup: curGroup ? {
        globalIndex: curGroup.globalIndex,
        code: curGroup.code,
        chars: curGroup.chars,
        pattern: curGroup.pattern,
      } : null,
      currentSegment: curSeg ? {
        index: curSeg.index,
        id: curSeg.id,
        phrase: curSeg.phrase,
        shellIntensity: curSeg.shellIntensity,
        staffCue: curSeg.staffCue,
      } : null,
      activeSymbols,
      segments,
      overallProgress,
      accuracyPct: this.AccuracyPct,
      activeKeyingS: this.activeKeyingS,
      errorFlashS: this.errorFlashS,
      lastError: this.lastError ? { ...this.lastError } : null,
      stats: { ...this.stats },
    };
  }

  /** 完整调试/取证快照。 */
  State() {
    return {
      view: this.View(),
      breakAfterSegment: this.breakAfterSegment,
      breakTriggered: this.breakTriggered,
      disconnectCount: this.disconnectCount,
      reconnectCount: this.reconnectCount,
      lastStroke: this.lastStroke ? { ...this.lastStroke } : null,
      recentEvents: this.eventLog.slice(-12),
    };
  }
}

export default TelegraphKeySession;
