// 八九式掷弹筒攻防测试场的极简布局驱动面板与顶部克制刻度条（?mortar=1）。
// 沿用 .shellImpactLab 统一视觉体系，用「分模式上下文显隐 + 视觉点阵（弹药点/校射点）」替代文字堆砌：
//   · 顶排三态切换（我打敌 / 敌打我 / 联动）只展开当前模式专属控件；
//   · 零操作说明段落（操作由底部原生 ActionPrompts 随情境提示）；
//   · Alt 交还 Script_Main，Escape 不拦，其余面板事件 stopPropagation。

import { T } from "./Script_Text.mjs";
import {
  TYPE89_MORTAR_MODES, TYPE89_ENEMY_PRESETS, TYPE89_GAUGE_MODES, TYPE89_PLAYER_SPEC,
} from "./Data_Type89MortarRange.mjs";

export class Type89MortarLab {
  constructor(host) {
    this.host = host;
    document.body.classList.add("shellImpactActive", "mortarLabActive");

    // 1. 左侧极简控制面板（.shellImpactLab.mortarLab）
    this.root = document.createElement("section");
    this.root.className = "shellImpactLab mortarLab";
    this.root.setAttribute("aria-label", T("mortar.aria"));

    const modeBtns = TYPE89_MORTAR_MODES.map((m) =>
      `<button type="button" class="siBtn mlMode" data-mode="${m}">${T(`mortar.mode.${m}`)}</button>`
    ).join("");
    const presetBtns = TYPE89_ENEMY_PRESETS.map((p) =>
      `<button type="button" class="siBtn mlPreset" data-preset="${p}">${T(`mortar.preset.${p}`)}</button>`
    ).join("");
    const gaugeBtns = TYPE89_GAUGE_MODES.map((g) =>
      `<button type="button" class="siBtn mlGauge" data-gauge="${g}">${T(`mortar.gauge.${g}`)}</button>`
    ).join("");
    const beatBtns = [1, 2, 3].map((b) =>
      `<button type="button" class="siBtn mlBeat" data-beat="${b}">${T(`mortar.beat.${b}`)}</button>`
    ).join("");
    const shellPips = Array.from({ length: TYPE89_PLAYER_SPEC.defaultShells }, (_, i) =>
      `<i class="mlPip" data-idx="${i}"></i>`
    ).join("");
    const bracketPips = [0, 1, 2].map((i) => `<i class="mlPip mlBracketPip" data-idx="${i}"></i>`).join("");

    this.root.innerHTML = `
      <div class="siHead">
        <b>${T("mortar.title")}</b>
        <span>${T("mortar.subtitle")}</span>
        <button type="button" class="siCollapse" aria-expanded="true">${T("mortar.collapse")}</button>
      </div>
      <div class="siBody">
        <div class="siButtons mlSegBar">${modeBtns}</div>

        <div class="mlSection mlSecPlayer">
          <div class="siButtons mlStepBar">${beatBtns}</div>
          <div class="mlRow">
            <div class="mlPips" aria-label="${T("mortar.stat.shells")}">${shellPips}</div>
            <button type="button" class="siBtn mlMiniBtn mlRefill">${T("mortar.btn.refill")}</button>
          </div>
          <div class="siButtons">${gaugeBtns}</div>
          <div class="mlMetrics">
            <span><i>${T("mortar.stat.kills")}</i><b class="mlKills">0</b></span>
            <span><i>${T("mortar.stat.error")}</i><b class="mlErr">${T("mortar.stat.none")}</b></span>
          </div>
        </div>

        <div class="mlSection mlSecEnemy" hidden>
          <div class="siButtons">${presetBtns}</div>
          <div class="mlMetrics">
            <span><i>${T("mortar.stat.bracket")}</i><span class="mlPips mlBracketPips">${bracketPips}</span></span>
            <span><i>${T("mortar.stat.eyes")}</i><b class="mlEyes">${T("mortar.stat.eyesOn")}</b></span>
          </div>
        </div>

        <div class="mlSection mlSecLinked" hidden>
          <div class="mlFlow">
            <span class="mlFlowStep mlFlow1">${T("mortar.flow.capture")}</span>
            <i class="mlFlowArrow">→</i>
            <span class="mlFlowStep mlFlow2">${T("mortar.flow.counter")}</span>
          </div>
        </div>

        <div class="siButtons mlFoot">
          <button type="button" class="siBtn mlGuide">${T("mortar.btn.guide")}</button>
          <button type="button" class="siBtn mlDebug">${T("mortar.btn.debug")}</button>
          <button type="button" class="siBtn mlReset">${T("mortar.btn.reset")}</button>
        </div>
      </div>`;
    document.body.append(this.root);

    // 2. 顶部克制物理刻度条（仅玩家架设八九式时显示；与 .mlGuideHud 同源视觉）
    this.gaugeHud = document.createElement("div");
    this.gaugeHud.className = "mlGuideHud mortarGaugeHud";
    this.gaugeHud.hidden = true;
    const notchesHtml = TYPE89_PLAYER_SPEC.knobNotchesM.map((_, i) =>
      `<span class="mgNotch" data-idx="${i}"></span>`
    ).join("");
    this.gaugeHud.innerHTML = `
      <div class="mlGuideTop">
        <span class="mlGuideMode mgTitle">${T("mortar.hud.tubeTag")}</span>
        <span class="mlGuideMeta mgRange"></span>
        <span class="mlGuideMeta mgShells"></span>
      </div>
      <div class="mgScaleTrack">
        <div class="mgNotches">${notchesHtml}</div>
        <i class="mgThumbPin" hidden></i>
        <i class="mgCursor"></i>
      </div>
      <div class="mlGuideStep mgState"></div>`;
    document.body.append(this.gaugeHud);

    // 3. 跳眼法（拇指 1:10 测距）沉浸叠加层：闭眼侧软暗影 + 真实光学横跳标尺 + 顶部极简步骤与一句直白引导
    this.thumbHud = document.createElement("div");
    this.thumbHud.className = "mortarThumbHud";
    this.thumbHud.hidden = true;
    this.thumbHud.innerHTML = `
      <div class="mtEyeShade"></div>
      <div class="mtAimTick"></div>
      <div class="mtSpanGroup" hidden>
        <i class="mtAnchorLine"></i>
        <i class="mtJumpLine"></i>
        <div class="mtBridge">
          <div class="mtRulerTicks"></div>
          <div class="mtManWrap">
            <svg class="mtManFig" viewBox="0 0 12 28" aria-hidden="true">
              <circle cx="6" cy="4" r="2.7"/>
              <path d="M2.5 9.5 C2.5 8 4 7.5 6 7.5 C8 7.5 9.5 8 9.5 9.5 L9.8 18 L8.1 18 L7.8 27 L6.2 27 L6 19.5 L5.8 27 L4.2 27 L3.9 18 L2.2 18 Z"/>
            </svg>
            <span class="mtManTag">1.7m</span>
          </div>
          <span class="mtSpanLabel"></span>
        </div>
      </div>
      <div class="mlGuideHud mortarThumbBar">
        <div class="mtStepRow">
          <span class="mtStep mtStepRight">${T("mortar.thumb.stepRight")}</span>
          <i class="mlFlowArrow">→</i>
          <span class="mtStep mtStepLeft">${T("mortar.thumb.stepLeft")}</span>
        </div>
        <div class="mtGuide"></div>
        <div class="mtRefRow">
          <span>${T("mortar.thumb.refBay")}</span>
          <span>${T("mortar.thumb.refBerm")}</span>
          <span>${T("mortar.thumb.refWall")}</span>
        </div>
      </div>`;
    document.body.append(this.thumbHud);

    // 4. 6 步交互式教学引导卡（直接复用 MeleeLab 同款 .mlGuideHud + .mlGuideBar 框架，并内嵌实时联动 1:10 沙漏原理图）
    this.guideHud = document.createElement("aside");
    this.guideHud.className = "mlGuideHud mortarTutHud";
    this.guideHud.hidden = true;
    this.guideHud.innerHTML = `
      <div class="mlGuideTop"><b class="mlGuideMode">${T("mortar.guide.title")}</b><span class="mlGuideMeta"></span></div>
      <div class="mlGuideStep"></div>
      <div class="mtDiagram" hidden>
        <svg viewBox="0 0 280 78" aria-hidden="true">
          <line class="dgWall" x1="56" y1="16" x2="224" y2="16"/>
          <line class="dgJump" x1="104" y1="16" x2="176" y2="16"/>
          <text class="dgLbl dgLblJump" x="140" y="10" text-anchor="middle">${T("mortar.guide.svgJump")}</text>
          <line class="dgRay dgRayR" x1="158" y1="64" x2="104" y2="16"/>
          <line class="dgRay dgRayL" x1="122" y1="64" x2="176" y2="16"/>
          <circle class="dgThumb" cx="140" cy="45" r="4"/>
          <text class="dgLbl" x="155" y="48">${T("mortar.guide.svgThumb")}</text>
          <text class="dgLbl dgLblRatio" x="108" y="48" text-anchor="end">${T("mortar.guide.svgRatio")}</text>
          <line class="dgPupil" x1="122" y1="64" x2="158" y2="64"/>
          <circle class="dgEye dgEyeL" cx="122" cy="64" r="4"/>
          <circle class="dgEye dgEyeR" cx="158" cy="64" r="4"/>
          <text class="dgLbl dgTxtL" x="112" y="68" text-anchor="end">${T("mortar.guide.svgEyeL")}</text>
          <text class="dgLbl dgTxtR" x="168" y="68" text-anchor="start">${T("mortar.guide.svgEyeR")}</text>
        </svg>
      </div>
      <div class="mlGuideBar"><i></i></div>`;
    document.body.append(this.guideHud);

    const Click = (selector, action) => {
      for (const el of this.root.querySelectorAll(selector)) {
        el.onclick = (event) => {
          action(el);
          event.currentTarget.blur();
          this.host.host?.Focus?.();
        };
      }
    };

    Click(".mlMode", (el) => this.host.SetMode(el.dataset.mode));
    Click(".mlPreset", (el) => this.host.SetEnemyPreset(el.dataset.preset));
    Click(".mlGauge", (el) => this.host.SetGaugeMode(el.dataset.gauge));
    Click(".mlBeat", (el) => this.host.StartPlayerBeat(Number(el.dataset.beat)));
    Click(".mlRefill", () => this.host.RefillShells());
    Click(".mlGuide", () => this.host.SetGuide());
    Click(".mlDebug", () => this.host.SetDebugOverlay());
    Click(".mlReset", () => this.host.Reset());

    this.root.querySelector(".siCollapse").onclick = (event) => {
      const collapsed = this.root.classList.toggle("collapsed");
      event.currentTarget.setAttribute("aria-expanded", String(!collapsed));
      event.currentTarget.textContent = collapsed ? T("mortar.expand") : T("mortar.collapse");
      event.currentTarget.blur();
    };

    for (const type of ["mousedown", "mouseup", "wheel"]) {
      this.root.addEventListener(type, (e) => e.stopPropagation());
    }
    for (const type of ["keydown", "keyup"]) {
      this.root.addEventListener(type, (e) => {
        if (e.code === "AltLeft" || e.code === "AltRight") {
          if (type === "keyup") document.activeElement?.blur();
          return;
        }
        if (e.code !== "Escape") e.stopPropagation();
      });
    }
  }

  Put(el, text) {
    if (el && el.textContent !== text) el.textContent = text;
  }

  Flag(el, name, on) {
    if (el && el.classList.contains(name) !== !!on) el.classList.toggle(name, !!on);
  }

  Update(s) {
    if (!s || !this.root) return;
    this.root.hidden = !!s.menu;

    for (const btn of this.root.querySelectorAll(".mlMode")) {
      this.Flag(btn, "active", btn.dataset.mode === s.mode);
    }

    // 布局随模式切换：只呈现当下有用的控件，不堆无关按钮
    const secPlayer = this.root.querySelector(".mlSecPlayer");
    const secEnemy = this.root.querySelector(".mlSecEnemy");
    const secLinked = this.root.querySelector(".mlSecLinked");
    const showPlayer = s.mode === "playerStrike" || (s.mode === "linked" && s.carrying);
    const showEnemy = s.mode === "enemyStrike" || (s.mode === "linked" && !s.carrying);
    if (secPlayer) secPlayer.hidden = !showPlayer;
    if (secEnemy) secEnemy.hidden = !showEnemy;
    if (secLinked) secLinked.hidden = s.mode !== "linked";

    if (showPlayer) {
      for (const btn of this.root.querySelectorAll(".mlBeat")) {
        this.Flag(btn, "active", Number(btn.dataset.beat) === s.playerBeat);
      }
      for (const btn of this.root.querySelectorAll(".mlGauge")) {
        this.Flag(btn, "active", btn.dataset.gauge === s.gaugeMode);
      }
      for (const pip of this.root.querySelectorAll(".mlSecPlayer .mlPip")) {
        this.Flag(pip, "on", Number(pip.dataset.idx) < s.shellsLeft);
      }
      this.Put(this.root.querySelector(".mlKills"), String(s.playerKills));
      this.Put(
        this.root.querySelector(".mlErr"),
        s.lastShotReport ? `${Math.round(s.lastShotReport.distToTargetM)} m` : T("mortar.stat.none"),
      );
    }

    if (showEnemy) {
      for (const btn of this.root.querySelectorAll(".mlPreset")) {
        this.Flag(btn, "active", btn.dataset.preset === s.enemyPreset);
      }
      for (const pip of this.root.querySelectorAll(".mlBracketPip")) {
        this.Flag(pip, "hot", Number(pip.dataset.idx) <= s.enemyBracket && s.enemyStatus === "active");
      }
      const eyesEl = this.root.querySelector(".mlEyes");
      this.Put(eyesEl, s.enemyHasSpotters ? T("mortar.stat.eyesOn") : T("mortar.stat.eyesOff"));
      this.Flag(eyesEl, "dim", !s.enemyHasSpotters);
    }

    if (s.mode === "linked") {
      this.Flag(this.root.querySelector(".mlFlow1"), "active", !s.carrying);
      this.Flag(this.root.querySelector(".mlFlow2"), "active", s.carrying);
    }

    this.Flag(this.root.querySelector(".mlGuide"), "active", !!s.guide?.active);
    this.Flag(this.root.querySelector(".mlDebug"), "active", s.debugOverlay);
    this._UpdateGuideCard(s);

    // 顶部克制物理刻度条（仅架设中且未开跳眼法时显示，避免顶部重叠）
    const thumbActive = !s.menu && !!s.thumb?.active;
    const showGauge = !s.menu && s.emplaced && !thumbActive;
    this.gaugeHud.hidden = !showGauge;
    if (showGauge) {
      const rangeText = s.gaugeMode === "coarseMeters"
        ? T("mortar.hud.rangeApprox", { m: s.knob.rangeM })
        : T("mortar.hud.rangeMark", { notch: s.knob.nearestNotchIdx + 1 });
      this.Flag(this.gaugeHud, "active", s.peeking);
      this.Flag(this.gaugeHud, "hot", s.exposedDanger || s.shellsLeft === 0);
      this.Put(this.gaugeHud.querySelector(".mgRange"), rangeText);
      this.Put(this.gaugeHud.querySelector(".mgShells"), T("mortar.hud.shells", {
        left: s.shellsLeft, max: TYPE89_PLAYER_SPEC.defaultShells,
      }));
      const cursor = this.gaugeHud.querySelector(".mgCursor");
      if (cursor) cursor.style.left = `${(s.knob.frac * 100).toFixed(1)}%`;
      const pin = this.gaugeHud.querySelector(".mgThumbPin");
      const lock = s.thumb?.lock;
      if (pin) {
        pin.hidden = !lock;
        if (lock) pin.style.left = `${(lock.frac * 100).toFixed(1)}%`;
      }
      for (const el of this.gaugeHud.querySelectorAll(".mgNotch")) {
        this.Flag(el, "active", Number(el.dataset.idx) === s.knob.nearestNotchIdx);
      }
      let stateMsg = "";
      if (s.shellsLeft <= 0) stateMsg = T("mortar.hud.empty");
      else if (s.inFlight > 0) stateMsg = T("mortar.hud.inFlight");
      else if (s.fireCooldown > 0) stateMsg = T("mortar.hud.reloading");
      else if (lock && !s.peeking) {
        const deg = lock.bearingDiffDeg ?? 0;
        if (Math.abs(deg) <= 4.5) stateMsg = T("mortar.thumb.lockReady", { m: lock.rangeM });
        else if (deg < 0) stateMsg = T("mortar.thumb.lockLeft", { m: lock.rangeM });
        else stateMsg = T("mortar.thumb.lockRight", { m: lock.rangeM });
      } else stateMsg = s.peeking ? T("mortar.hud.peekOn") : T("mortar.hud.peekOff");
      this.Put(this.gaugeHud.querySelector(".mgState"), stateMsg);
    }

    this.UpdateThumbOverlay(s);
  }

  _SpanDescriptor(spanM) {
    if (spanM <= 6.8) return T("mortar.thumb.descHalfWall");
    if (spanM <= 9.6) return T("mortar.thumb.descBerm");
    if (spanM <= 12.8) return T("mortar.thumb.descWall");
    if (spanM <= 16.2) return T("mortar.thumb.descWallHalf");
    return T("mortar.thumb.descTwoWalls");
  }

  UpdateThumbOverlay(s) {
    if (!this.thumbHud || !s) return;
    const t = s.thumb;
    const active = !s.menu && !!t?.active;
    this.thumbHud.hidden = !active;
    if (!active) return;

    this.Flag(this.thumbHud, "eyeLeft", t.eye === "left");
    this.Flag(this.thumbHud, "eyeRight", t.eye !== "left");
    this.Flag(this.thumbHud.querySelector(".mtStepRight"), "active", t.phase === "align");
    this.Flag(this.thumbHud.querySelector(".mtStepLeft"), "active", t.phase === "measure");
    this.Put(
      this.thumbHud.querySelector(".mtGuide"),
      t.phase === "align" ? T("mortar.thumb.guideAlign") : T("mortar.thumb.guideMeasure"),
    );
    const aimTick = this.thumbHud.querySelector(".mtAimTick");
    if (aimTick) aimTick.hidden = t.phase !== "align";

    const spanGroup = this.thumbHud.querySelector(".mtSpanGroup");
    const sc = t.screen;
    const showSpan = t.phase === "measure" && !!sc?.visible;
    if (spanGroup) {
      spanGroup.hidden = !showSpan;
      if (showSpan) {
        const leftX = Math.min(sc.anchorX, sc.jumpX);
        const rightX = Math.max(sc.anchorX, sc.jumpX);
        const midY = (sc.anchorY + sc.jumpY) * 0.5;
        const anchorLine = spanGroup.querySelector(".mtAnchorLine");
        const jumpLine = spanGroup.querySelector(".mtJumpLine");
        const bridge = spanGroup.querySelector(".mtBridge");
        const label = spanGroup.querySelector(".mtSpanLabel");
        if (anchorLine) {
          anchorLine.style.left = `${sc.anchorX.toFixed(2)}%`;
          anchorLine.style.top = `${sc.anchorY.toFixed(2)}%`;
        }
        if (jumpLine) {
          jumpLine.style.left = `${sc.jumpX.toFixed(2)}%`;
          jumpLine.style.top = `${sc.jumpY.toFixed(2)}%`;
        }
        if (bridge) {
          bridge.style.left = `${leftX.toFixed(2)}%`;
          bridge.style.width = `${Math.max(1.2, rightX - leftX).toFixed(2)}%`;
          bridge.style.top = `${midY.toFixed(2)}%`;
        }
        // 滚轮实时驱动标尺上的 1 米刻度细分 + 1.7m 标准人高剪影（滚轮不再只改数字，而是直接缩放比对尺！）
        const ticksEl = spanGroup.querySelector(".mtRulerTicks");
        const wholeM = Math.max(5, Math.round(t.spanM));
        if (ticksEl && Number(ticksEl.dataset.count) !== wholeM) {
          ticksEl.dataset.count = String(wholeM);
          let html = "";
          for (let i = 1; i < wholeM; i += 1) {
            const major = i % 5 === 0 ? " major" : "";
            html += `<i class="mtTick${major}" style="left:${((i / t.spanM) * 100).toFixed(2)}%"></i>`;
          }
          ticksEl.innerHTML = html;
        }
        const manEl = spanGroup.querySelector(".mtManFig");
        if (manEl && Number.isFinite(sc.gapPx) && sc.gapPx > 4) {
          // 1:10 视差宽 = spanM 米 → 1.7 米站立士兵的精确像素高度 = gapPx * (1.7 / spanM)
          const manH = Math.max(9, Math.min(84, sc.gapPx * (1.7 / Math.max(3, t.spanM))));
          manEl.style.height = `${manH.toFixed(1)}px`;
        }
        const spanText = Number(t.spanM).toFixed(1).replace(/\.0$/, "");
        this.Put(label, T("mortar.thumb.spanTag", {
          desc: this._SpanDescriptor(t.spanM),
          span: spanText,
          m: t.estRangeM,
        }));
      }
    }
  }

  _UpdateGuideCard(s) {
    if (!this.guideHud) return;
    const g = s.guide;
    const show = !s.menu && !!g?.active && g.step >= 1 && g.step <= 6;
    this.guideHud.hidden = !show;
    document.body.classList.toggle("mortarGuideOn", show);
    const showDiagram = show && (g.step === 2 || g.step === 3 || g.step === 5);
    document.body.classList.toggle("mortarGuideDiagram", showDiagram);
    const diagEl = this.guideHud.querySelector(".mtDiagram");
    if (diagEl) {
      diagEl.hidden = !showDiagram;
      if (showDiagram) {
        const isLeft = !!s.thumb?.active && s.thumb.eye === "left";
        this.Flag(diagEl, "eyeLeft", isLeft);
        this.Flag(diagEl, "eyeRight", !isLeft);
      }
    }
    if (!show) return;

    const step = g.step;
    let text = "";
    let highlight = false;
    if (step === 1) {
      text = T("mortar.guide.s1");
    } else if (step === 2) {
      highlight = !!s.thumb?.active;
      text = s.thumb?.active ? T("mortar.guide.s2Click") : T("mortar.guide.s2Aim");
    } else if (step === 3) {
      const spanM = s.thumb?.spanM ?? 0;
      const inRange = spanM >= 10 && spanM <= 12;
      highlight = inRange;
      text = inRange ? T("mortar.guide.s3Confirm") : T("mortar.guide.s3Scroll");
    } else if (step === 4) {
      if (g.firedInStep) {
        highlight = !!g.seenImpact;
        text = T("mortar.guide.s4Watch");
      } else {
        highlight = !!s.emplaced;
        const m = s.thumb?.lock?.rangeM ?? s.knob?.rangeM ?? 110;
        text = s.emplaced ? T("mortar.guide.s4", { m }) : T("mortar.guide.s4Emplace", { m });
      }
    } else if (step === 5) {
      highlight = !!s.thumb?.active && s.thumb.phase === "measure";
      text = highlight ? T("mortar.guide.s5Measure") : T("mortar.guide.s5Start");
    } else {
      highlight = !!s.thumb?.lock?.aligned;
      text = g.evalText || T("mortar.guide.s6Fire");
    }
    this.Put(this.guideHud.querySelector(".mlGuideMeta"), T("mortar.guide.stepMeta", { step }));
    this.Put(this.guideHud.querySelector(".mlGuideStep"), text);
    this.Flag(this.guideHud, "active", highlight);
    const barFill = this.guideHud.querySelector(".mlGuideBar i");
    if (barFill) barFill.style.width = `${Math.round((step / 6) * 100)}%`;
  }

  Dispose() {
    this.root?.remove();
    this.gaugeHud?.remove();
    this.thumbHud?.remove();
    this.guideHud?.remove();
    document.body.classList.remove("shellImpactActive", "mortarLabActive", "mortarGuideOn", "mortarGuideDiagram");
  }
}

export default Type89MortarLab;
