// 王铭章绝笔电报发报测试场的极简面板与 1938 电报底稿 / 点划节拍带 HUD（?telegraph=1）。
// 沿用 .shellImpactLab 统一视觉体系：
//   · 左侧：可折叠测试控制面板（模式 / 篇幅 / 错码策略 / 炮火开关 / 立刻震松接头 / 重头再发）；
//   · 右侧：1938 民国发报底稿纸（报段逐句显影、已发朱笔勾选、当前高亮）；
//   · 下中：紧凑点划节拍带与实时按压时长标尺（短按「点 ·」/ 过线「划 —」，绝不遮挡画面中央的 3D 黄铜电键与右手）；
//   · 断线态：节拍带原地切为醒目的「接头松脱 · 按住 F/R 重接」进度条；
//   · 发毕态：庄重克制的「发毕」绝笔成文卡 + 史实注记 + 统计与重玩按钮。

import { T } from "./Script_Text.mjs";
import {
  TELEGRAPH_KEYING_MODES,
  TELEGRAPH_TEXT_PRESETS,
  TELEGRAPH_ERROR_POLICIES,
  WANG_TELEGRAM_META,
  TELEGRAPH_EARLIER_DRAFTS,
} from "./Data_TelegraphRange.mjs";
import { STROKE_DAH } from "./Script_TelegraphKeyRules.mjs";

export class TelegraphRangeLab {
  constructor(host) {
    this.host = host;
    document.body.classList.add("shellImpactActive", "telegraphLabActive");

    // 1. 左侧极简控制面板（.shellImpactLab.telegraphLab）
    this.root = document.createElement("section");
    this.root.className = "shellImpactLab telegraphLab";
    this.root.setAttribute("aria-label", T("telegraphLab.aria"));

    const modeBtns = TELEGRAPH_KEYING_MODES.map((m) =>
      `<button type="button" class="siBtn tgModeBtn" data-mode="${m}">${T(`telegraphLab.mode.${m}`)}</button>`
    ).join("");
    const presetBtns = TELEGRAPH_TEXT_PRESETS.map((p) =>
      `<button type="button" class="siBtn tgPresetBtn" data-preset="${p}">${T(`telegraphLab.preset.${p}`)}</button>`
    ).join("");
    const policyBtns = TELEGRAPH_ERROR_POLICIES.map((p) =>
      `<button type="button" class="siBtn tgPolicyBtn" data-policy="${p}">${T(`telegraphLab.policy.${p}`)}</button>`
    ).join("");

    this.root.innerHTML = `
      <div class="siHead">
        <b>${T("telegraphLab.title")}</b>
        <span>${T("telegraphLab.subtitle")}</span>
        <button type="button" class="siCollapse" aria-expanded="true">${T("telegraphLab.collapse")}</button>
      </div>
      <div class="siBody">
        <div class="tgLabLabel">${T("telegraphLab.sec.mode")}</div>
        <div class="siButtons tgSegBar">${modeBtns}</div>

        <div class="tgLabLabel">${T("telegraphLab.sec.preset")}</div>
        <div class="siButtons">${presetBtns}</div>

        <div class="tgLabLabel">${T("telegraphLab.sec.policy")}</div>
        <div class="siButtons">${policyBtns}</div>

        <div class="tgLabLabel">${T("telegraphLab.sec.shelling")}</div>
        <div class="siButtons">
          <button type="button" class="siBtn tgShellToggle">${T("telegraphLab.btn.shellOn")}</button>
          <button type="button" class="siBtn tgBreakBtn">${T("telegraphLab.btn.breakNow")}</button>
        </div>

        <div class="mlMetrics tgMetrics">
          <span><i>${T("telegraphLab.stat.progress")}</i><b class="tgStatProg">0 / 6</b></span>
          <span><i>${T("telegraphLab.stat.accuracy")}</i><b class="tgStatAcc">100%</b></span>
          <span><i>${T("telegraphLab.stat.strokes")}</i><b class="tgStatStrokes">0</b></span>
          <span><i>${T("telegraphLab.stat.wire")}</i><b class="tgStatWire">${T("telegraphLab.stat.wireOk")}</b></span>
        </div>

        <div class="siButtons mlFoot">
          <button type="button" class="siBtn tgPostureBtn">${T("telegraphLab.btn.stand")}</button>
          <button type="button" class="siBtn tgResetBtn">${T("telegraphLab.btn.reset")}</button>
        </div>
      </div>`;
    document.body.appendChild(this.root);

    // 2. 右侧 1938 民国发报底稿纸（紧凑半透明纸卡，不压挡中央 3D 电键与王铭章视线）
    this.paperCard = document.createElement("aside");
    this.paperCard.className = "tgPaperCard";
    this.paperCard.innerHTML = `
      <header class="tgPaperHead">
        <span class="tgPaperTag">${T("telegraphLab.paper.tag")}</span>
        <span class="tgPaperTo">${T("telegraphLab.paper.to")}</span>
      </header>
      <ol class="tgPaperList"></ol>
      <div class="tgPaperFoot"></div>`;
    document.body.appendChild(this.paperCard);

    // 3. 下中紧凑点划节拍带 + 实时按压标尺（或断线重接提示条）
    this.ribbon = document.createElement("div");
    this.ribbon.className = "tgKeyRibbon";
    this.ribbon.innerHTML = `
      <div class="tgRibbonNormal">
        <div class="tgRibbonHead">
          <span class="tgRibbonCode"></span>
          <span class="tgRibbonChars"></span>
          <span class="tgRibbonCue"></span>
        </div>
        <div class="tgSymbolTrack" role="list"></div>
        <div class="tgHoldMeter">
          <span class="tgHoldTag">${T("telegraphLab.paper.gaugeDit")}</span>
          <div class="tgHoldBar">
            <i class="tgHoldFill"></i>
            <i class="tgHoldSplit"></i>
          </div>
          <span class="tgHoldTag">${T("telegraphLab.paper.gaugeDah")}</span>
        </div>
        <div class="tgRibbonMsg">${T("telegraphLab.paper.holdHint")}</div>
      </div>
      <div class="tgRibbonBroken" hidden>
        <div class="tgBrokenHead">
          <b>${T("telegraphLab.paper.brokenTitle")}</b>
          <span class="tgBrokenPct">0%</span>
        </div>
        <div class="tgBrokenDesc"></div>
        <div class="tgReconnectBar"><i class="tgReconnectFill"></i></div>
      </div>
      <div class="tgRibbonStanding" hidden>${T("telegraphLab.paper.standingNote")}</div>`;
    document.body.appendChild(this.ribbon);

    // 4. 前两封底稿阅读弹层（起身走近旁侧弹药箱按 F 打开）
    this.draftModal = document.createElement("aside");
    this.draftModal.className = "tgDraftModal";
    this.draftModal.hidden = true;
    const draftItemsHtml = TELEGRAPH_EARLIER_DRAFTS.map((d) => `
      <article class="tgDraftItem">
        <h4>${d.title}</h4>
        <p>${d.summary}</p>
        <small>${d.note}</small>
      </article>`).join("");
    this.draftModal.innerHTML = `
      <div class="tgDraftBox">
        <header>
          <b>${T("telegraphLab.draft.title")}</b>
          <button type="button" class="siBtn tgDraftCloseBtn">${T("telegraphLab.collapse")}</button>
        </header>
        <div class="tgDraftList">${draftItemsHtml}</div>
        <footer>${T("telegraphLab.draft.close")}</footer>
      </div>`;
    document.body.appendChild(this.draftModal);

    // 5. 「发毕」绝笔电文完成卡（庄重克制，附史实注记与统计）
    this.doneCard = document.createElement("section");
    this.doneCard.className = "tgDoneOverlay";
    this.doneCard.hidden = true;
    this.doneCard.innerHTML = `
      <div class="tgDoneBox">
        <div class="tgDoneKicker">${T("telegraphLab.done.kicker")}</div>
        <h2 class="tgDoneTitle">${T("telegraphLab.done.title")}</h2>
        <div class="tgDoneSub">${T("telegraphLab.done.sub")}</div>
        <div class="tgDoneMeta">
          <div>${WANG_TELEGRAM_META.toLine}</div>
          <div>${WANG_TELEGRAM_META.fromLine}</div>
        </div>
        <blockquote class="tgDoneQuote"></blockquote>
        <div class="tgDoneStats">
          <span class="tgDoneTime"></span>
          <span class="tgDoneAcc"></span>
          <span class="tgDoneStrokes"></span>
          <span class="tgDoneMistakes"></span>
        </div>
        <p class="tgDoneSource">${WANG_TELEGRAM_META.sourceNote}</p>
        <div class="tgDoneActions">
          <button type="button" class="siBtn active tgDoneReplay">${T("telegraphLab.done.replayBtn")}</button>
          <button type="button" class="siBtn tgDoneInspect">${T("telegraphLab.done.inspectBtn")}</button>
        </div>
      </div>`;
    document.body.appendChild(this.doneCard);

    this.paperListKey = "";
    this.symbolListKey = "";
    this._BindUi();
  }

  _BindUi() {
    const Click = (container, selector, action, refocus = true) => {
      for (const el of container.querySelectorAll(selector)) {
        el.onclick = (event) => {
          event.stopPropagation();
          action(el);
          event.currentTarget.blur();
          if (refocus) this.host.host?.Focus?.();
        };
      }
    };

    Click(this.root, ".tgModeBtn", (el) => this.host.SetMode(el.dataset.mode));
    Click(this.root, ".tgPresetBtn", (el) => this.host.SetPreset(el.dataset.preset));
    Click(this.root, ".tgPolicyBtn", (el) => this.host.SetErrorPolicy(el.dataset.policy));
    Click(this.root, ".tgShellToggle", () => this.host.SetShellingEnabled());
    Click(this.root, ".tgBreakBtn", () => this.host.TriggerDisconnect("manual"));
    Click(this.root, ".tgPostureBtn", () => this.host.ToggleSeated());
    Click(this.root, ".tgResetBtn", () => this.host.Reset());

    Click(this.draftModal, ".tgDraftCloseBtn", () => this.host.SetDraftsOpen(false));
    Click(this.doneCard, ".tgDoneReplay", () => this.host.Reset());
    Click(this.doneCard, ".tgDoneInspect", () => {
      this.host.DismissDoneOverlay();
      this.host.SetSeated(false);
    });

    this.root.querySelector(".siCollapse").onclick = (event) => {
      event.stopPropagation();
      const collapsed = this.root.classList.toggle("collapsed");
      event.currentTarget.setAttribute("aria-expanded", String(!collapsed));
      event.currentTarget.textContent = collapsed ? T("telegraphLab.expand") : T("telegraphLab.collapse");
      event.currentTarget.blur();
    };

    // 防止面板点击穿透触发电键左键
    for (const box of [this.root, this.paperCard, this.draftModal, this.doneCard]) {
      for (const type of ["mousedown", "mouseup", "wheel"]) {
        box.addEventListener(type, (e) => e.stopPropagation());
      }
      for (const type of ["keydown", "keyup"]) {
        box.addEventListener(type, (e) => {
          if (e.code === "AltLeft" || e.code === "AltRight") {
            if (type === "keyup") document.activeElement?.blur();
            return;
          }
          if (e.code !== "Escape") e.stopPropagation();
        });
      }
    }
  }

  Put(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  Flag(el, name, on) {
    if (el && el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on);
  }

  Update(snap) {
    if (!snap || !this.root) return;
    const hideAll = !!snap.menu;
    this.root.hidden = hideAll;
    this.paperCard.hidden = hideAll;
    this.ribbon.hidden = hideAll || (snap.view?.done && snap.showDoneOverlay);
    this.draftModal.hidden = hideAll || !snap.draftsOpen;
    this.doneCard.hidden = hideAll || !(snap.view?.done && snap.showDoneOverlay);
    if (hideAll) return;

    const v = snap.view;
    if (!v) return;

    // 1. 左侧面板按钮激活态与统计
    for (const btn of this.root.querySelectorAll(".tgModeBtn")) {
      this.Flag(btn, "active", btn.dataset.mode === v.mode);
    }
    for (const btn of this.root.querySelectorAll(".tgPresetBtn")) {
      this.Flag(btn, "active", btn.dataset.preset === v.preset);
    }
    for (const btn of this.root.querySelectorAll(".tgPolicyBtn")) {
      this.Flag(btn, "active", btn.dataset.policy === v.errorPolicy);
    }

    const shellBtn = this.root.querySelector(".tgShellToggle");
    this.Flag(shellBtn, "active", v.shellingEnabled);
    this.Put(shellBtn, v.shellingEnabled ? T("telegraphLab.btn.shellOn") : T("telegraphLab.btn.shellOff"));

    const breakBtn = this.root.querySelector(".tgBreakBtn");
    if (breakBtn) breakBtn.disabled = v.broken || v.done;

    const postureBtn = this.root.querySelector(".tgPostureBtn");
    this.Put(postureBtn, snap.seated ? T("telegraphLab.btn.stand") : T("telegraphLab.btn.sit"));

    this.Put(this.root.querySelector(".tgStatProg"), `${v.completedSegments} / ${v.totalSegments}`);
    this.Put(this.root.querySelector(".tgStatAcc"), `${v.accuracyPct}%`);
    this.Put(this.root.querySelector(".tgStatStrokes"), String(v.stats.correctStrokes));
    const wireEl = this.root.querySelector(".tgStatWire");
    const wireText = v.done
      ? T("telegraphLab.stat.wireDone")
      : v.broken
        ? T("telegraphLab.stat.wireBroken")
        : T("telegraphLab.stat.wireOk");
    this.Put(wireEl, wireText);
    this.Flag(wireEl, "warn", v.broken);
    this.Flag(wireEl, "ok", v.done);

    // 2. 右侧 1938 民国底稿纸（仅在电文切换时重建 DOM，平时仅切 class）
    const pKey = `${v.preset}|${v.segments.map((s) => s.id).join(",")}`;
    const listEl = this.paperCard.querySelector(".tgPaperList");
    if (pKey !== this.paperListKey) {
      this.paperListKey = pKey;
      listEl.innerHTML = v.segments.map((seg) => `
        <li class="tgPaperRow">
          <span class="tgPaperMark"></span>
          <span class="tgPaperCode">${seg.displayCode}</span>
          <span class="tgPaperText">${seg.phrase}</span>
        </li>`).join("");
    }
    const rows = listEl.children;
    for (let i = 0; i < rows.length; i += 1) {
      const seg = v.segments[i];
      if (!seg) continue;
      this.Flag(rows[i], "done", seg.done);
      this.Flag(rows[i], "active", seg.active);
    }
    this.Put(this.paperCard.querySelector(".tgPaperFoot"), WANG_TELEGRAM_META.dateLine);

    // 3. 下中紧凑点划节拍带
    const normBox = this.ribbon.querySelector(".tgRibbonNormal");
    const brokenBox = this.ribbon.querySelector(".tgRibbonBroken");
    const standingBox = this.ribbon.querySelector(".tgRibbonStanding");

    const showStanding = !snap.seated && !v.done && !v.broken;
    normBox.hidden = v.broken || v.done || showStanding;
    brokenBox.hidden = !v.broken;
    standingBox.hidden = !showStanding;

    if (v.broken) {
      const pct = Math.round(v.reconnectProgress * 100);
      this.Put(this.ribbon.querySelector(".tgBrokenPct"), `${pct}%`);
      this.Put(
        this.ribbon.querySelector(".tgBrokenDesc"),
        v.reconnectHolding
          ? T("telegraphLab.paper.reconnecting", { pct })
          : T("telegraphLab.paper.brokenDesc", { pct }),
      );
      const fill = this.ribbon.querySelector(".tgReconnectFill");
      if (fill) fill.style.width = `${pct}%`;
    } else if (!v.done && !showStanding && v.currentGroup) {
      this.Put(
        this.ribbon.querySelector(".tgRibbonCode"),
        T("telegraphLab.paper.group", { code: v.currentGroup.code }),
      );
      this.Put(this.ribbon.querySelector(".tgRibbonChars"), v.currentGroup.chars);

      const isTap = v.mode === "tapGroup";
      const cueText = isTap
        ? (v.phase === "bursting" ? T("telegraphLab.paper.sendingGroup") : T("telegraphLab.paper.tapGroupCue"))
        : (v.expectedSymbol === STROKE_DAH ? T("telegraphLab.paper.symbolDah") : T("telegraphLab.paper.symbolDit"));
      this.Put(this.ribbon.querySelector(".tgRibbonCue"), cueText);

      // 点划珠子列表（仅在换组时重建）
      const sKey = `${v.mode}|${v.currentGroup.globalIndex}|${v.currentGroup.pattern}`;
      const trackEl = this.ribbon.querySelector(".tgSymbolTrack");
      if (sKey !== this.symbolListKey) {
        this.symbolListKey = sKey;
        if (isTap) {
          trackEl.innerHTML = `<span class="tgBead tgBeadGroup">${v.currentGroup.code}</span>`;
        } else {
          trackEl.innerHTML = v.activeSymbols.map((item) => {
            const cls = item.symbol === STROKE_DAH ? "tgBead dah" : "tgBead dit";
            return `<span class="${cls}" role="listitem" aria-label="${item.symbol}"></span>`;
          }).join("");
        }
      }
      if (!isTap) {
        const beads = trackEl.children;
        for (let i = 0; i < beads.length; i += 1) {
          const item = v.activeSymbols[i];
          if (!item) continue;
          this.Flag(beads[i], "done", item.done);
          this.Flag(beads[i], "active", item.active);
          this.Flag(beads[i], "holding", item.active && v.holdingKey);
          this.Flag(beads[i], "err", item.active && v.errorFlashS > 0);
        }
      } else {
        const bead = trackEl.children[0];
        if (bead) this.Flag(bead, "active", v.phase === "bursting");
      }

      // 实时按压时长标尺（短按为点，跨过分界竖线即为划）
      const holdMeter = this.ribbon.querySelector(".tgHoldMeter");
      holdMeter.hidden = isTap;
      if (!isTap) {
        const hp = v.holdPreview;
        const fill = this.ribbon.querySelector(".tgHoldFill");
        const split = this.ribbon.querySelector(".tgHoldSplit");
        if (split) split.style.left = `${Math.round(hp.splitFrac * 100)}%`;
        if (fill) {
          fill.style.width = `${Math.round(hp.ratio * 100)}%`;
          this.Flag(fill, "dah", hp.crossedSplit);
          this.Flag(fill, "active", hp.active);
        }
      }

      // 底部微提示 / 错码提示
      const msgEl = this.ribbon.querySelector(".tgRibbonMsg");
      let msg = T("telegraphLab.paper.holdHint");
      let isErr = false;
      if (v.errorFlashS > 0 && v.lastError) {
        isErr = true;
        if (v.lastError.groupReset) {
          msg = T("telegraphLab.paper.errorGroup");
        } else {
          const wantLabel = v.lastError.expected === STROKE_DAH
            ? T("telegraphLab.paper.gaugeDah")
            : T("telegraphLab.paper.gaugeDit");
          msg = T("telegraphLab.paper.errorRetry", { want: wantLabel });
        }
      } else if (v.currentSegment?.staffCue) {
        msg = v.currentSegment.staffCue;
      }
      this.Put(msgEl, msg);
      this.Flag(msgEl, "err", isErr);
    }

    // 4. 发毕绝笔成文卡
    if (v.done && snap.showDoneOverlay) {
      const fullQuote = v.preset === "core" ? WANG_TELEGRAM_META.coreText : WANG_TELEGRAM_META.fullText;
      this.Put(this.doneCard.querySelector(".tgDoneQuote"), fullQuote);
      this.Put(this.doneCard.querySelector(".tgDoneTime"), T("telegraphLab.done.time", { sec: Math.max(1, Math.round(v.activeKeyingS)) }));
      this.Put(this.doneCard.querySelector(".tgDoneAcc"), T("telegraphLab.done.acc", { pct: v.accuracyPct }));
      this.Put(this.doneCard.querySelector(".tgDoneStrokes"), T("telegraphLab.done.strokes", { count: v.stats.correctStrokes }));
      this.Put(this.doneCard.querySelector(".tgDoneMistakes"), T("telegraphLab.done.mistakes", { count: v.stats.mistakes }));
    }
  }

  Dispose() {
    document.body.classList.remove("shellImpactActive", "telegraphLabActive");
    this.root?.remove();
    this.paperCard?.remove();
    this.ribbon?.remove();
    this.draftModal?.remove();
    this.doneCard?.remove();
    this.root = null;
    this.paperCard = null;
    this.ribbon = null;
    this.draftModal = null;
    this.doneCard = null;
  }
}

export default TelegraphRangeLab;
