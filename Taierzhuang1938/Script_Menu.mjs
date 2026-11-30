// 《台儿庄：血战滕县》主菜单与选章 —— DOM/CSS + 一台相机导演。
//
// 分工：这一份**只管菜单自己**（画面上的字、机位的运镜、选章的线性任务列表），
// 一切「真的去做点什么」都通过 host 回调交回装配层（Script_Main）：
//   host.Play(index, opts)   进某一章（正式章节组里真正挂在 PHASES 上的章；现在没有 ——
//                            第一关走 PlaySandbox，后面几章只是占位，见 Data_Menu.CAMPAIGN_ENTRIES）
//   host.PlaySandbox(key)    进沙盒（第一关＝P0/P1/P2 白盒，与「测试场景」组的靶场同一条路，重载页面）
//   host.ExitSandbox()       从沙盒退回主菜单
//   host.Resume()            从暂停回到游戏
//   host.SliceIndex()        现在建好的是哪一章的切片（决定用哪一组机位）
//   host.Unlock()            第一次点击时解锁音频（浏览器要用户手势）
// 这条界线是刻意的：菜单不许自己 import 战场、AI、玩家 —— 那三个模块换一遍，
// 菜单不该跟着改一行。
//
// 对标 Easy Red 2 的三条（见 Data_Menu.mjs 头注）：活场景、运镜、定时切机位。
// 主菜单、暂停、选章与工具统一使用 World at War 的无衬线文字、冷灰与旧金选择条。

import * as THREE from "three";
import { FovFromFocalMm } from "./Script_CameraLens.mjs";
import { ValueNoise2, Clamp, Clamp01 } from "./Script_Noise.mjs";
import { MENU, PRESUMED_STAGING, CAST, PRESUMED } from "./Data_MenuContent.mjs";
import { AboutDossier } from "./Script_About.mjs";
import { MENU_SCENE, MENU_SHOTS } from "./Data_MenuCampaign.mjs";
function ShotsFor(levelId, firstZone = null) {
  const list = MENU_SHOTS[levelId];
  if (list && list.length) return list;
  const x = firstZone?.x ?? 0;
  const z = firstZone?.z ?? 0;
  return [{ id: "Fallback", from: [x + 88, 26, z + 88], to: [x + 70, 22, z + 70], look: [x, 3, z], focalMm: 35 }];
}
// 界面文案走字符串表（Data_Text_Menu / Data_Text_About），内容原稿（MENU / CAST）留在
// Data_TengxianScript 里，显示时按 id 过 Localize —— 口径见 docs/Data_TextAndTuning.md §3。
import { T, Localize } from "./Script_Text.mjs";
import { CastNameId, LevelFieldId } from "./Script_TextIds.mjs";
import { DRIFT, CAMERA, PRESENTATION } from "./Data_Tuning_Menu.mjs";
import { COMMAND_ROOM_MAPS } from "./Data_CommandRoomPapers.mjs";
import { HistoryCodex } from "./Script_HistoryCodex.mjs";
import { TOOL_INFO, TOOL_MENUS } from "./Data_DevTools.mjs";

/** 主菜单四项与两行标题的内容 id（`menu.<字段>`，译文放 `content.menu.<字段>`）。 */
function MenuTextId(field) { return `menu.${field}`; }
/** 标题下那几行史实小字。 */
function MenuLineId(index) { return `menu.lines.${index}`; }
/** 说话人 / 人物显示名：与 Script_Story、Script_Cutscene 同一条口径。 */
function CastName(id) { return Localize(CastNameId(id), CAST[id]?.short || CAST[id]?.name || id); }

/**
 * 切片上某个字段的**显示文本**。
 *
 * 切片的 `label` / `date` / `place` 既是给玩家看的字，又被当 id 用
 *（`label.split("·")[0]` 取关号、aria-label、MissionName），所以迁移的办法是
 * **原字段留着不动，另加一个 `<字段>Key`**：有键就走字符串表，没有就用原字段。
 * 现在只有 Data_Menu.JIEHE_SANDBOX_PHASE 带键；正片七章的 Data_Battle.PHASES
 * 由战斗数据那一包迁，迁完这里一行都不用改。
 */
function PhaseText(entry, field) {
  const key = entry?.[`${field}Key`];
  if (key) return T(key);
  const raw = entry?.[field] ?? "";
  // 正片章节的 label / date / place 是内容原稿：按 Script_TextIds 的 id 找译文，没有就用原稿。
  return raw && entry?.id ? Localize(LevelFieldId(entry.id, field), raw) : raw;
}

/**
 * 沙盒模式（`host.sandboxMode`）→ 暂停菜单里的两句话（「回到哪儿」与「怎么退出去」）。
 * 这几个 id 与 Script_Main 的 `?range=1 / ?melee=1 / ?jiehe=1` 一一对应，
 * 文案在 Data_Text_Menu 的 `menu.sandbox.<id>.where / .exit`。
 */
const SANDBOX_MODES = ["movement", "explosions", "weapons", "range", "melee", "gore", "impacts", "reactions", "cloth", "hair",
  "firstLevelP012Whitebox", "jiehe"];
const DEFAULT_SANDBOX_MODE = "range";

function SandboxText(mode) {
  const id = SANDBOX_MODES.includes(mode) ? mode : DEFAULT_SANDBOX_MODE;
  return { where: T(`menu.sandbox.${id}.where`), exit: T(`menu.sandbox.${id}.exit`) };
}

/**
 * 菜单项上的 `confirm`：点了先弹确认框，确认后才真的执行。
 * 只挂在「离开正在进行的这一局」的项上（暂停里的退出 / 主菜单、阵亡页的返回主菜单）；
 * 通关页的「返回主菜单」不挂 —— 那时已经没有进度可丢。
 */
function LeaveConfirm(title) { return { title, text: T("menu.confirm.text") }; }

/** 缓动：进出都软的推轨。ER2 的菜单运镜没有一处是匀速的。 */
function EaseInOutSine(k) { return 0.5 - 0.5 * Math.cos(Math.PI * Clamp01(k)); }
function Lerp(a, b, k) { return a + (b - a) * k; }

// ---------------------------------------------------------------------------
// 存档：只存「打到哪一关」这一件事
// ---------------------------------------------------------------------------
/**
 * 进度。**只记录通过了哪几关**，不存关内状态 ——
 * 这一作没有存档系统（自动检查点在关内，见 docs/Data_DesignFirstPass.md），
 * 菜单要的只是「继续」该从哪一关开始、选章里哪几关打过了。
 */
// v2：2026-08-28 任务流程重制换了全部章节 id（L0_Jiehe… → CH0_Chuchuan…）。
// 沿用 v1 的话，老存档里那串 cleared 一个都对不上、furthest 却还是旧的关号 ——
// 表现成「选章里一关没通过，第一项却写着继续 · 第五关」。换键即弃旧档。
// v3：2026-09-06 序章退出选章、第一关换成 P0/P1/P2 白盒（id FirstLevelP012Whitebox）。
// v2 里「序章已通过、furthest=1」这条记录在新表上对应不到任何一行，同样弃旧档。
const STORE_KEY = "tengxian1938_progress_v3";

export const Progress = {
  Read() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const data = raw ? JSON.parse(raw) : null;
      const cleared = Array.isArray(data?.cleared) ? data.cleared : [];
      return { cleared, furthest: Number.isFinite(data?.furthest) ? data.furthest : 0 };
    } catch (error) {
      return { cleared: [], furthest: 0 };      // 无痕模式：localStorage 会抛
    }
  },
  /** 通过一关。id 与关号两样都存 —— 关表改了顺序时对得上。 */
  MarkCleared(id, index) {
    const now = Progress.Read();
    if (id && !now.cleared.includes(id)) now.cleared.push(id);
    now.furthest = Math.max(now.furthest, (index ?? 0) + 1);
    try { localStorage.setItem(STORE_KEY, JSON.stringify(now)); } catch (error) { /* 同上 */ }
    return now;
  },
  Reset() {
    try { localStorage.removeItem(STORE_KEY); } catch (error) { /* 同上 */ }
  },
};

// ---------------------------------------------------------------------------
// 选章：World at War（2008）的纵向文字列表 + 右侧任务预览
// ---------------------------------------------------------------------------
function MissionName(label = "") {
  const parts = label.split("·");
  return (parts.length > 1 ? parts.slice(1).join("·") : label).trim();
}
/** 关号：章节 label 里「·」前面那一截（「第二关 · 手榴弹雨」→「第二关」；没有「·」就是整个 label）。 */
function ChapterNumber(label = "") { return label.split("·")[0].trim(); }
/**
 * 章节行 = 正式章节组里的条目：不是沙盒，或者是被标成 `chapter` 的沙盒
 *（现在的第一关就是 P0/P1/P2 白盒，进出走沙盒那条重载的路，但在列表上是一章）。
 */
function IsChapter(entry) { return !!entry && (!entry.sandbox || !!entry.chapter); }

// 章节任务图由菜单独占，不进入战斗数据。按章节 id 取（条目可用 artId 指定借哪一章的图：
// 第一关的白盒借第一章那张）；一章一图，右侧横向预览使用已有原创图片，不嵌入外部游戏截图。
const MISSION_ART = {
  CH0_Chuchuan: "./Texture/Menu/Texture_MissionCh0Chuchuan.webp?v=20260928",
  CH1_NanLu: "./Texture/Menu/Texture_MissionCh1NanLu.webp?v=20260928",
  CH2_Shouliudan: "./Texture/Menu/Texture_MissionCh2Shouliudan.webp?v=20260928",
  CH3_Jiuhusuo: "./Texture/Menu/Texture_MissionCh3Jiuhusuo.webp?v=20260928",
  CH4_DongguanYe: "./Texture/Menu/Texture_MissionCh4DongguanYe.webp?v=20260928",
  CH5_Chengqiang: "./Texture/Menu/Texture_MissionCh5Chengqiang.webp?v=20260928",
  CH6_Zuihou: "./Texture/Menu/Texture_MissionCh6Zuihou.webp?v=20260928",
};
function MissionArt(entry) { return MISSION_ART[entry?.artId || entry?.id] || ""; }

// 菜单只声明布局；开关值及实际效果由装配层交回的 host 管，避免菜单
// 偷偷持有玩家、物理世界或弹药账本。
// id 与 Script_DebugOptions.DEBUG_OPTIONS_DEFAULTS 同一套，名字与那行小字
//（**玩家看得见**，不是注释）在 Data_Text_Menu 的 `menu.debug.<id>.label / .note`。
const DEBUG_ITEMS = ["noCollision", "fastMove", "invincible", "infiniteAmmo", "infiniteGrenades", "infiniteMedkits"];

export class MainMenu {
  /**
   * @param {object} host
   *   root         DOM 容器（#menu）
   *   camera       THREE.PerspectiveCamera —— 只在 title 态被接管，暂停态不碰
   *   campaign     Data_Menu.CAMPAIGN_ENTRIES（正式章节组：第一关 + 占位章节）
   *   sandboxes    可选：「测试场景」组的沙盒条目数组（靶场 / 白刃 QTE …）
   *   sandboxMode  false | "range" | "melee" | "firstLevelP012Whitebox"
   *   Play(i, o)   进某一关（装配层负责建切片、播过场、进游戏）
   *   PlaySandbox() / ExitSandbox()  进／出靶场（都要重载页面，见 Play()）
   *   Resume()     暂停态的「继续」
   *   Settings()   暂停态的「设置」
   *   P012Progress() / P012NextProgress() 白盒逐段调试推进
   *   DebugOptions() / SetDebugOption(id, on) 调试选项的读取与写入
   *   CheckpointStatus() / ContinueCheckpoint() 阵亡页及暂停调试的检查点状态与恢复动作
   *   CurrentObjective() 当前正在执行的任务目标
   *   SliceIndex() 当前建好的是哪一关的切片
   *   Unlock()     第一次用户手势时解锁音频（可选）
   *   GroundHeight(x, z) 可选：把机位抬到地面之上，免得穿地
   */
  constructor(host) {
    this.host = host;
    this.root = host.root;
    this.camera = host.camera;
    /**
     * 选章「正式章节」组（Data_Menu.CAMPAIGN_ENTRIES）：第一条是能进的第一关
     *（现在是 P0/P1/P2 白盒，走 sandbox 那条重载页面的路），后面是只占位的章节
     *（placeholder：标「未完成」，点了只提示「敬请期待」）。旧七章的 PHASES 不再
     * 交给菜单 —— `?phase=N` 那条开发入口与 BootTest 仍按它取切片，玩家点不到。
     */
    this.campaign = Array.isArray(host.campaign) ? host.campaign.filter(Boolean) : [];
    /**
     * 「测试场景」组的**沙盒条目**（核心玩法靶场、白刃 QTE …）。进度、「继续」、
     * 「下一关」标记与 `DefaultLevel()` 一概不算它们，与 Script_Main 那边
     * 「靶场不进 PHASES」的口径是同一条（见 docs/Data_TestRange.md）。
     */
    this.sandboxes = Array.isArray(host.sandboxes)
      ? host.sandboxes.filter(Boolean) : (host.sandbox ? [host.sandbox] : []);
    /**
     * 选章条目 = 正式章节 + 测试沙盒。两组分别显示，方向键只在当前分组内移动。
     * **顺序就是分组顺序**：正式章节在前，测试场景在后。
     */
    this.entries = [...this.campaign, ...this.sandboxes];
    /**
     * 能进的正式章节数（正式章节组里第一条占位之前的那几条，现在只有第一关）。
     * 进度、「继续」、「下一关」标记与 DefaultLevel() 只按这几条算。
     */
    const firstPlaceholder = this.campaign.findIndex((entry) => entry.placeholder);
    this.officialCount = Math.max(1, firstPlaceholder < 0 ? this.campaign.length : firstPlaceholder);
    /** 现在这一局本身就跑在沙盒里（?range=1）：暂停菜单换成「退出靶场」那一套。 */
    this.sandboxMode = host.sandboxMode || false;

    this.open = false;
    /** live = 开机菜单（接管相机、跑运镜）；暂停态是 false（世界冻在原地）。 */
    this.live = false;
    this.mode = "title";           // title | levels | codex | credits | debug | pause | failure
    this.busy = false;
    this.time = 0;
    this.shotTime = 0;
    this.shotIndex = 0;
    this.shots = [];
    this.shotSliceId = null;
    this.selected = 0;             // 选章里选中的关号
    this.itemIndex = 0;            // 主列表里高亮第几项
    this.panelReturnMode = "title";
    this.settingsSection = "graphics";
    this.target = new THREE.Vector3();

    this.el = {};
    this.briefCache = new Map();
    this.motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    this.Build();
    // 建完先藏起来。以前构造完必定紧跟一次 Open()，所以这一行不写也看不出来；
    // 靶场里菜单只当暂停层用（开机不 Open），不藏就是一屏标题盖在场地上。
    this.root.classList.add("off");
    this.BindInput();
  }

  // -------------------------------------------------------------------------
  // DOM
  // -------------------------------------------------------------------------
  Build() {
    const mk = (cls, parent = this.root, tag = "div") => {
      const e = document.createElement(tag);
      e.className = cls;
      parent.appendChild(e);
      return e;
    };
    this.root.classList.add("mnRoot", "off");

    this.el.vignette = mk("mnVignette");
    this.el.fade = mk("mnFade");

    const title = mk("mnTitle");
    this.el.titleMain = mk("mnTitleMain", title);
    this.el.titleMain.textContent = Localize(MenuTextId("title"), MENU.title);
    this.el.titleSub = mk("mnTitleSub", title);
    this.el.titleSub.textContent = Localize(MenuTextId("subtitle"), MENU.subtitle);
    this.el.titleLines = mk("mnTitleLines", title);
    MENU.lines.forEach((line, index) => {
      mk("mnTitleLine", this.el.titleLines).textContent = Localize(MenuLineId(index), line);
    });

    this.el.pauseObjective = mk("mnPauseObjective", this.root, "section");
    this.el.pauseObjective.hidden = true;
    this.el.pauseObjective.setAttribute("aria-labelledby", "PauseObjectiveTitle");
    const objectiveTitle = mk("mnPauseObjectiveTitle", this.el.pauseObjective, "h2");
    objectiveTitle.id = "PauseObjectiveTitle";
    objectiveTitle.textContent = T("menu.pause.objective");
    this.el.pauseObjectiveText = mk("mnPauseObjectiveText", this.el.pauseObjective, "p");
    this.el.pauseProgress = mk("mnPauseProgress", this.el.pauseObjective, "div");

    // --- 主列表 -----------------------------------------------------------
    this.el.list = mk("mnList", this.root, "nav");
    this.el.itemHint = document.createElement("div");
    this.el.itemHint.className = "mnItemHint";
    this.items = [];
    this.itemEls = [];
    this.SetItems(this.TitleItems());

    this.el.shotNote = mk("mnShotNote");
    this.el.foot = mk("mnFoot");
    this.el.foot.textContent = T("menu.foot.main");

    this.el.commandRoomPreview = mk("mnCommandRoomPreview", this.root, "section");
    this.el.commandRoomPreview.hidden = true;

    // --- 面板（选章 / 史实注记 / 关于）-------------------------------------
    this.el.panel = mk("mnPanel");
    const head = this.el.panelHead = mk("mnPanelHead", this.el.panel);
    this.el.panelTitle = mk("mnPanelTitle", head);
    const foot = mk("mnPanelFoot mnCampaignFoot", this.el.panel);
    this.el.panelBack = mk("mnBack", foot, "button");
    this.el.panelBack.textContent = T("menu.back");
    mk("mnCampaignKeys", foot).textContent = T("menu.foot.escBack");
    this.el.panelBack.addEventListener("click", () => {
      if (this.mode === "credits" && this.about?.Back()) return;
      this.Show(this.panelReturnMode);
    });
    this.el.panelBody = mk("mnPanelBody", this.el.panel);
    this.el.panel.appendChild(foot);

    this.BuildLevels();
    this.el.text = document.createElement("div");
    this.el.text.className = "mnText";
    this.about = new AboutDossier({ onHistory: () => {
      this.aboutReturnMode = this.panelReturnMode;
      this.Show("codex");
      this.panelReturnMode = "credits";
    } });
    this.historyCodex = new HistoryCodex({ onExit: () => this.Show(this.panelReturnMode), restorationHtml: () => this.CodexHtml() });
    // 最后建：确认框必须压在列表、目标栏与面板之上。
    this.BuildConfirm();
  }

  /**
   * 退出确认框：盖在暂停 / 阵亡页上面的模态层。版式沿用阵亡页的居中列表
   *（冷灰字、旧金选择条），外面是一条贯穿全宽的黑栏，与标题栏、选章页脚同一种黑。
   * 默认高亮「取消」—— 连按两下 Enter 不会把人直接踢回主菜单。
   */
  BuildConfirm() {
    const mk = (cls, parent, tag = "div") => {
      const e = document.createElement(tag);
      e.className = cls;
      parent.appendChild(e);
      return e;
    };
    const layer = mk("mnConfirm", this.root);
    layer.hidden = true;
    const box = mk("mnConfirmBox", layer, "section");
    box.setAttribute("role", "alertdialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-labelledby", "MenuConfirmTitle");
    box.setAttribute("aria-describedby", "MenuConfirmText");
    this.el.confirmTitle = mk("mnConfirmTitle", box, "h2");
    this.el.confirmTitle.id = "MenuConfirmTitle";
    this.el.confirmText = mk("mnConfirmText", box, "p");
    this.el.confirmText.id = "MenuConfirmText";
    const list = mk("mnConfirmList", box);
    const choices = [
      { id: "accept", label: T("menu.confirm.accept") },
      { id: "cancel", label: T("menu.confirm.cancel") },
    ];
    // 类名刻意不复用 .mnItem：各处（与测试）按 `#menu .mnItem` 数的是菜单列表本身。
    this.confirmEls = choices.map((choice, i) => {
      const b = mk("mnConfirmItem", list, "button");
      b.type = "button";
      b.dataset.confirm = choice.id;
      mk("mnConfirmLabel", b, "span").textContent = choice.label;
      b.addEventListener("mouseenter", () => this.HighlightConfirm(i));
      b.addEventListener("focus", () => this.HighlightConfirm(i));
      b.addEventListener("click", () => this.CloseConfirm(choice.id === "accept"));
      return b;
    });
    mk("mnConfirmKeys", box).textContent = T("menu.confirm.keys");
    // 点黑栏外面的暗处＝取消，与 Esc 同义。
    layer.addEventListener("click", (event) => { if (event.target === layer) this.CloseConfirm(false); });
    this.el.confirm = layer;
    this.confirmItem = null;
    this.confirmIndex = 1;
  }

  HighlightConfirm(i) {
    const count = this.confirmEls.length;
    this.confirmIndex = ((i % count) + count) % count;
    this.confirmEls.forEach((el, k) => el.classList.toggle("on", k === this.confirmIndex));
  }

  OpenConfirm(item) {
    this.confirmItem = item;
    this.el.confirmTitle.textContent = item.confirm.title;
    this.el.confirmText.textContent = item.confirm.text;
    this.el.confirm.hidden = false;
    this.root.classList.add("confirmOn");
    this.HighlightConfirm(1);
    this.confirmEls[1].focus({ preventScroll: true });
  }

  /** 关确认框：accept 才执行那一项；取消就把焦点还给原来那一项。 */
  CloseConfirm(accept) {
    const item = this.confirmItem;
    if (!item) return;
    this.DismissConfirm();
    if (accept) { this.Activate(item.id, { confirmed: true }); return; }
    const index = this.items.indexOf(item);
    if (index >= 0) {
      this.Highlight(index);
      this.itemEls[index]?.focus({ preventScroll: true });
    }
  }

  /** 只收起、不执行：菜单换层或关掉时顺手清掉，免得框挂到下一层上。 */
  DismissConfirm() {
    this.confirmItem = null;
    this.el.confirm.hidden = true;
    this.root.classList.remove("confirmOn");
  }

  ConfirmKey(event) {
    switch (event.key) {
      case "Escape": this.CloseConfirm(false); break;
      case "ArrowUp": case "ArrowDown": case "ArrowLeft": case "ArrowRight":
        this.HighlightConfirm(this.confirmIndex + (event.key === "ArrowDown" || event.key === "ArrowRight" ? 1 : -1));
        this.confirmEls[this.confirmIndex].focus({ preventScroll: true });
        break;
      case "Enter": case " ":
        // 按住 Enter 的连发不许一路穿过确认框。
        if (!event.repeat) this.CloseConfirm(this.confirmIndex === 0);
        break;
      default: return;
    }
    event.preventDefault();
  }

  /** Player-facing title actions. Debug controls live inside Settings. */
  TitleItems() {
    const progress = Progress.Read();
    const resume = progress.furthest > 0 && progress.furthest < this.officialCount;
    const label = resume
      ? T("menu.item.resume", { label: PhaseText(this.campaign[progress.furthest], "label") })
      : Localize(MenuTextId("start"), MENU.start);
    return [
      { id: "start", label,
        hint: resume ? T("menu.hint.resume") : T("menu.hint.start") },
      { id: "levels", label: Localize(MenuTextId("chapters"), MENU.chapters), hint: T("menu.hint.levels") },
      { id: "codex", label: Localize(MenuTextId("codex"), MENU.codex), hint: T("menu.hint.codex") },
      { id: "credits", label: Localize(MenuTextId("credits"), MENU.credits), hint: T("menu.hint.credits") },
      { id: "settings", label: T("menu.item.settings"), hint: T("menu.hint.settings") },
    ];
  }

  /**
   * 暂停态：继续、设置与退出路径都留在同一层。
   *
   * 靶场里**不给「选章」与「主菜单」**：靶场是整表替换（PHASE_TABLE 只有它一关），
   * 换关与回主菜单都必须重载页面，摆一颗当场换不了关的按钮只会骗人。
   * 那两条合成一条「退出靶场」——重载回正片，落在主菜单上。
   */
  PauseItems() {
    if (this.sandboxMode) {
      // 各片沙盒报自己的名字：通过直达 query 进入界河白盒时按 Esc 不能显示「退出靶场」，
      // 会让人以为自己进错了地方。
      const here = SandboxText(this.sandboxMode);
      return [
        { id: "resume", label: T("menu.item.resumeGame"), hint: T("menu.hint.resumeSandbox", { where: here.where }) },
        { id: "settings", label: T("menu.item.settings"), hint: T("menu.hint.settings") },
        { id: "exitSandbox", label: here.exit, hint: T("menu.hint.exitSandbox"),
          confirm: LeaveConfirm(T("menu.confirm.leaveTitle", { action: here.exit })) },
      ];
    }
    return [
      { id: "resume", label: T("menu.item.resumeGame"), hint: T("menu.hint.resumeLevel") },
      { id: "settings", label: T("menu.item.settings"), hint: T("menu.hint.settings") },
      { id: "levels", label: Localize(MenuTextId("chapters"), MENU.chapters), hint: T("menu.hint.levelsFromPause") },
      { id: "title", label: T("menu.item.title"), hint: T("menu.hint.title"),
        confirm: LeaveConfirm(T("menu.confirm.toTitleTitle")) },
    ];
  }

  SetItems(items) {
    this.el.list.textContent = "";
    this.items = items;
    this.itemEls = items.map((item, i) => {
      const b = document.createElement("button");
      b.className = "mnItem";
      b.type = "button";
      b.disabled = !!item.disabled;
      b.dataset.act = item.id;
      const bar = document.createElement("span");
      bar.className = "mnItemBar";
      const label = document.createElement("span");
      label.className = "mnItemLabel";
      label.textContent = item.label;
      b.appendChild(bar);
      b.appendChild(label);
      b.addEventListener("mouseenter", () => this.Highlight(i));
      b.addEventListener("focus", () => this.Highlight(i));
      b.addEventListener("click", () => { this.Highlight(i); this.Activate(item.id); });
      this.el.list.appendChild(b);
      return b;
    });
    this.el.list.appendChild(this.el.itemHint);
    this.Highlight(0);
  }

  Highlight(i) {
    const next = Clamp(i, 0, this.items.length - 1);
    if (next === this.itemIndex && this.itemEls[next]?.classList.contains("on")) return;
    this.itemEls[this.itemIndex]?.classList.remove("on");
    this.itemIndex = next;
    this.itemEls[next]?.classList.add("on");
    const hint = this.items[next]?.hint || "";
    if (this.el.itemHint.textContent !== hint) this.el.itemHint.textContent = hint;
  }

  /**
   * 选章面板：纵向任务列表 + 大图下缘简报（用户选定的新版 03）。
   *
   * **两组是规格要求**（docs/Data_MissionRemake.md §9）：
   *   正式章节 —— Data_Menu.CAMPAIGN_ENTRIES：第一关（P0/P1/P2 白盒）带「已通过 / 下一关」
   *              标记；第二关到终章只占位、标「未完成」，点了只提示「敬请期待」；
   *   测试场景 —— 列玩法测试靶场、白刃 QTE 等沙盒。
   * 混在一张平铺列表里的后果不是难看：玩家分不清「哪些是正片」。
   * 旧序章与旧第一关到终章（PHASES）一条都不列（2026-09-06）—— 它们只剩 ?phase=N 开发入口。
   */
  BuildLevels() {
    const Make = (cls, parent, tag = "div", text = "") => {
      const el = document.createElement(tag);
      el.className = cls;
      el.textContent = text;
      parent?.appendChild(el);
      return el;
    };
    const wrap = Make("mnLevels");
    this.el.campaignMain = Make("mnCampaignMain", wrap);
    this.el.levelList = Make("mnLevelList", this.el.campaignMain, "nav");
    this.el.levelList.setAttribute("aria-label", T("menu.aria.levelList"));
    this.el.brief = Make("mnBrief", this.el.campaignMain, "section");
    this.el.brief.setAttribute("aria-label", T("menu.aria.brief"));
    const footer = Make("mnCampaignFoot", wrap);
    const back = Make("mnCampaignBack", footer, "button", T("menu.back"));
    back.type = "button";
    back.addEventListener("click", () => this.BackFromLevels());
    Make("mnCampaignKeys", footer, "span", T("menu.foot.campaign"));
    this.el.trainingToggle = Make("mnTrainingToggle", this.el.panelHead, "button", T("menu.group.sandbox.title"));
    this.el.trainingToggle.type = "button";
    this.el.trainingToggle.hidden = !this.sandboxes.length;
    this.el.trainingToggle.addEventListener("click", () => {
      this.SelectLevel(this.selected < this.campaign.length ? this.campaign.length : this.lastCampaignSelection ?? this.DefaultLevel());
      this.levelEls[this.selected]?.focus({ preventScroll: true });
      this.levelEls[this.selected]?.scrollIntoView({ block: "nearest" });
    });
    this.el.levelsWrap = wrap;
    const Group = (title, note, cls, key) => {
      const section = Make("mnLevelSection", this.el.levelList, "section");
      this.el[key] = section;
      const head = Make("mnLevelGroup", section);
      Make("", head, "b", title);
      Make("", head, "small", note);
      return Make(cls, section);
    };
    this.levelEls = [];
    const Row = (entry, i, track) => {
      const b = Make("mnLevel", track, "button");
      b.type = "button";
      b.dataset.i = String(i);
      const label = PhaseText(entry, "label");
      const chapter = IsChapter(entry);
      b.setAttribute("aria-label", label);
      if (chapter) {
        // 章节行 = 左栏关号（「第一关」「终章」）+ 关名（「往南的路」「手榴弹雨」…）：
        // 关名照章节原名，占位章节也一样（用户口径：关卡名字保持原来的，不只写第几关）。
        // 占位行**不标 aria-disabled**：它点了有反应（简报上亮「敬请期待」），不是禁用控件；
        // playwright 也把 aria-disabled 当「不可点」，MenuTest 会在这儿卡死。
        b.classList.add("mnChapterLevel");
        if (entry.placeholder) b.classList.add("mnPlaceholderLevel");
        Make("mnLvNo", b, "span", ChapterNumber(label));
        Make("mnLvName", b, "span", MissionName(label));
      } else {
        b.classList.add("mnSandboxLevel");
        Make("mnLvNo", b, "span",
          PhaseText(entry, "glyph") || PhaseText(entry, "sandboxGlyph") || T("menu.level.sandboxGlyph"));
        Make("mnLvName", b, "span", label);
      }
      Make("mnLvMark", b, "span");
      b.addEventListener("pointerenter", (event) => {
        if (event.pointerType === "mouse") this.SelectLevel(i);
      });
      b.addEventListener("focus", () => this.SelectLevel(i));
      b.addEventListener("click", () => { this.SelectLevel(i); this.Play(i); });
      this.levelEls[i] = b;
    };
    const official = Group(T("menu.group.official.title"), T("menu.group.official.note"), "mnMissionTrack", "campaignSection");
    this.campaign.forEach((entry, i) => Row(entry, i, official));
    if (this.sandboxes.length) {
      const sandbox = Group(T("menu.group.sandbox.title"), T("menu.group.sandbox.note"), "mnSandboxTrack", "trainingSection");
      this.sandboxes.forEach((entry, i) => Row(entry, this.campaign.length + i, sandbox));
      this.el.trainingSection.hidden = true;
    }
  }

  BackFromLevels() {
    if (this.selected >= this.campaign.length) {
      this.SelectLevel(this.lastCampaignSelection ?? this.DefaultLevel());
      this.levelEls[this.selected]?.scrollIntoView({ block: "nearest" });
      this.el.trainingToggle.focus({ preventScroll: true });
    } else this.Navigate(this.panelReturnMode);
  }

  // -------------------------------------------------------------------------
  // 状态切换
  // -------------------------------------------------------------------------
  /** 开机进菜单：接管相机，跑运镜。 */
  Open() {
    this.host.PrepareBackdrop?.();
    this.ClearSandboxComplete();
    this.DismissConfirm();
    this.open = true;
    this.live = true;
    this.time = 0;
    this.SetItems(this.TitleItems());
    this.PickShots(true);
    this.Show("title");
    this.root.classList.remove("off", "pause");
  }

  /**
   * 标题下那一行临时提示（?phase=0 开发入口把旧序章过场播完回到主菜单时写
   * 「后续章节尚未完成」）。只改 titleSub，下一次 Show("title") 会换回 MENU.subtitle ——
   * 它不是状态，是一句话。
   */
  SetNotice(text) {
    if (!text) return;
    this.el.titleSub.textContent = text;
  }

  /** 游戏中按 Esc：只挂一层暂停，**不碰相机**（世界冻在原地就是暂停该有的样子）。 */
  OpenPause() {
    this.ClearSandboxComplete();
    this.DismissConfirm();
    this.open = true;
    this.live = false;
    this.mode = "pause";
    this.SetItems(this.PauseItems());
    this.Show("pause");
    this.root.classList.remove("off");
    this.root.classList.add("pause");
  }

  OpenSandboxComplete() {
    this.OpenPause();
    this.el.titleSub.textContent = T("menu.p012.completeTitle");
    this.SetItems([
      { id: "restartSandbox", label: T("menu.item.restartSandbox"), hint: T("menu.hint.restartSandbox") },
      { id: "exitSandbox", label: T("menu.item.exitToTitle"), hint: T("menu.hint.exitSandboxComplete") },
    ]);
    const style = document.createElement("style");
    style.textContent = `
      @keyframes p012EndingBlack { from { background-color:transparent; } to { background-color:#000; } }
      @keyframes p012EndingControls { from { visibility:hidden; opacity:0; } to { visibility:visible; opacity:1; } }
      #menu.p012Complete { animation:p012EndingBlack 2s ease-in-out both; }
      #menu.p012Complete > :not(style) { animation:p012EndingControls 0.3s 2s both; }
      #menu.p012Complete .mnFade, #menu.p012Complete .mnVignette { display:none; }
    `;
    this.root.appendChild(style);
    this.sandboxCompleteStyle = style;
    this.root.classList.add("p012Complete");
  }
  OpenSandboxFailure(atLoad = false, {castId="shunzi",restartOnly=false} = {}) {
    this.ClearSandboxComplete();
    this.DismissConfirm();
    this.open = true;
    this.live = false;
    this.Show("failure");
    this.root.classList.remove("off", "pause");
    this.root.classList.add("failure");
    const who = CastName(castId);
    const checkpoint = this.host.CheckpointStatus?.();
    this.el.titleMain.textContent = restartOnly || castId !== "shunzi"
      ? T("menu.death.missionFailed") : T("menu.death.title");
    this.el.titleSub.textContent = T("menu.p012.failTitle", { name: who });
    this.el.foot.textContent = T("menu.death.keys");
    this.SetItems([
      ...(!restartOnly?[{ id: "continueCheckpoint", label: T("menu.death.checkpoint"),
        disabled: !checkpoint?.available, hint: checkpoint?.available ? T("menu.death.checkpointHint") : T("menu.checkpoint.none") }]:[]),
      ...(atLoad && !restartOnly ? [{ id: "retrySandbox", label: T("menu.item.retryAtLoad"),
        hint: T("menu.hint.retrySandbox", { name: who }) }] : []),
      { id: "restartSandbox", label: T("menu.death.restart"), hint: T("menu.hint.restartSandbox") },
      { id: "exitSandbox", label: T("menu.item.exitToTitle"), hint: T("menu.hint.exitSandboxFail"),
        confirm: LeaveConfirm(T("menu.confirm.toTitleTitle")) },
    ]);
    this.itemEls.find(el => !el.disabled)?.focus({ preventScroll: true });
  }

  SetDeathReveal(value) {
    this.deathReveal = value;
    this.root.style.setProperty("--death-reveal", String(value));
    this.root.classList.toggle("deathFalling",value < .5);
  }

  ClearSandboxComplete() {
    this.SetDeathReveal(1);
    this.sandboxCompleteStyle?.remove();
    this.sandboxCompleteStyle = null;
    this.root.classList.remove("p012Complete");
    this.root.classList.remove("failure");
    this.el.foot.textContent = T("menu.foot.main");
  }

  Close() {
    this.CancelNavigation();
    this.historyCodex.Hide();
    this.SetCommandRoomPreviewUi(false);
    this.ClearSandboxComplete();
    this.DismissConfirm();
    this.host.CloseSettings?.();
    this.open = false;
    this.live = false;
    this.root.classList.add("off");
    this.root.classList.remove("pause", "panelOn", "levelsOn", "aboutOn", "codexOn");
    this.el.panel.classList.remove("on");
    this.el.fade.style.opacity = "0";
  }

  /** 从暂停回到主菜单：这时候才接管相机并起运镜。 */
  ToTitle() {
    this.host.PrepareBackdrop?.();
    this.ClearSandboxComplete();
    this.DismissConfirm();
    this.live = true;
    this.SetItems(this.TitleItems());
    this.PickShots(true);
    this.Show("title");
    this.root.classList.remove("pause");
  }

  /** Shared pause contract: {complete, conditions:[{id,text,complete,detail?}]}. */
  RenderObjectiveProgress(progress) {
    const mk = (className, parent, tag) => {
      const element = document.createElement(tag);
      element.className = className;
      parent.appendChild(element);
      return element;
    };
    const root = this.el.pauseProgress;
    root.replaceChildren();
    const conditions = progress?.conditions || [];
    const heading = mk("mnPauseProgressTitle", root, "h3");
    heading.textContent = T("menu.progress.title");
    const summary = mk("mnPauseProgressSummary", root, "p");
    summary.textContent = !progress ? T("menu.progress.unavailable") : progress.complete
      ? T("menu.progress.complete") : T("menu.progress.summary", {
        current: conditions.filter(condition => condition.complete).length, target: conditions.length,
      });
    const list = mk("mnPauseConditions", root, "ul");
    for (const condition of conditions) {
      const row = mk("mnPauseCondition", list, "li");
      row.dataset.condition = condition.id;
      row.classList.toggle("complete", condition.complete);
      const status = mk("mnPauseConditionStatus", row, "span");
      status.textContent = T(condition.complete ? "menu.progress.done" : "menu.progress.pending");
      const body = mk("mnPauseConditionBody", row, "div");
      mk("mnPauseConditionText", body, "span").textContent = condition.text;
      if (condition.detail) mk("mnPauseConditionDetail", body, "p").textContent = condition.detail;
    }
  }

  CancelNavigation() {
    this.pageAnimation?.cancel();
    this.pageAnimation = null;
    this.pendingMode = null;
  }

  // Only page navigation waits for a short fade; hover selection always commits immediately.
  Navigate(mode) {
    this.CancelNavigation();
    if (!this.open || mode === this.mode || this.motionQuery.matches) { this.Show(mode); return; }
    this.pendingMode = mode;
    const fade = this.root.animate([{opacity: 1}, {opacity: 0}],
      {duration: PRESENTATION.pageFadeOutMs, easing: "ease-out", fill: "forwards"});
    this.pageAnimation = fade;
    fade.onfinish = () => {
      if (this.pageAnimation !== fade) return;
      this.Show(mode);
      const reveal = this.root.animate([{opacity: 0}, {opacity: 1}],
        {duration: PRESENTATION.pageFadeInMs, easing: "ease-out"});
      this.pageAnimation = reveal;
      reveal.onfinish = () => { if (this.pageAnimation === reveal) this.pageAnimation = null; };
    };
  }

  Show(mode) {
    if (mode === "debug" || mode === "debugTools") { this.settingsSection = mode; mode = "settings"; }
    this.CancelNavigation();
    this.SetCommandRoomPreviewUi(false);
    this.root.classList.toggle("commandRoom", !!this.host.staticBackdrop && this.live);
    const wasMode = this.mode;
    this.mode = mode;
    if (mode !== "settings") this.host.CloseSettings?.();
    this.RefreshCommandRoomPreview();
    if (mode === "title" || mode === "pause") {
      const title = Localize(MenuTextId("title"), MENU.title);
      this.el.titleMain.textContent = mode === "pause" ? T("menu.title.paused") : title;
      this.el.titleSub.textContent = mode === "pause"
        ? title : this.host.staticBackdrop ? T("menu.commandRoom.subtitle") : Localize(MenuTextId("subtitle"), MENU.subtitle);
    }
    const objective = mode === "pause" ? String(this.host.CurrentObjective?.() || "").trim() : "";
    this.el.pauseObjectiveText.textContent = objective;
    this.el.pauseObjective.hidden = !objective;
    this.el.pauseObjective.scrollTop = 0;
    this.RenderObjectiveProgress(mode === "pause" ? this.host.CurrentObjectiveProgress?.() : null);
    const panel = ["levels","codex","credits","settings"].includes(mode);
    if (panel && (wasMode === "pause" || wasMode === "title")) this.settingsReturnMode = this.panelReturnMode = wasMode;
    if (mode === "settings") this.panelReturnMode = this.settingsReturnMode || "title";
    this.root.classList.toggle("panelOn", panel);
    this.el.panel.classList.toggle("on", panel);
    this.root.classList.toggle("levelsOn", mode === "levels");
    this.root.classList.toggle("aboutOn", mode === "credits");
    this.el.panelBack.textContent = T(mode === "credits" ? "menu.foot.escBack" : "menu.back");
    if (mode === "credits" && wasMode === "codex" && this.aboutReturnMode) {
      this.panelReturnMode = this.aboutReturnMode;
      this.aboutReturnMode = null;
    }
    this.root.classList.toggle("codexOn", mode === "codex");
    if (wasMode === "codex" && mode !== "codex") this.historyCodex.Hide();
    if (mode === "levels") {
      this.el.panelTitle.textContent = T("menu.panel.levels");
      this.el.panelBody.textContent = "";
      this.el.panelBody.appendChild(this.el.levelsWrap);
      this.SelectLevel(this.DefaultLevel(), {refresh: true});
      this.levelEls[this.selected]?.scrollIntoView({ block: "nearest" });
    } else if (mode === "codex") {
      this.el.panelTitle.textContent = Localize(MenuTextId("codex"), MENU.codex);
      this.el.panelBody.textContent = "";
      this.el.panelBody.appendChild(this.historyCodex.root);
      this.historyCodex.Open();
    } else if (mode === "credits") {
      this.el.panelTitle.textContent = Localize(MenuTextId("credits"), MENU.credits);
      this.el.panelBody.textContent = "";
      this.el.panelBody.appendChild(this.about.root);
      this.about.Open();
    } else if (mode === "settings") {
      this.el.panelTitle.textContent = T("menu.item.settings");
      this.BuildSettings();
    }
    if (!panel && (wasMode === "levels" || wasMode === "credits")) {
      this.itemEls[this.itemIndex]?.focus({ preventScroll: true });
    }
  }

  /**
   * 设置页：左列表 + 右栏。右栏随左栏选中项切换，不换页、不弹浮窗。
   * 画面 / 声音 / 操作由宿主（SettingsHost 嵌入模式）画进右栏，其余三项自己画。
   */
  BuildSettings() {
    const body = this.el.panelBody;
    body.textContent = "";
    // 开发工具两项（Debug工具 / 高级工具）打包剔除后不列：宿主不给 DevToolsAvailable 就没有。
    const ids = ["graphics","sound","controls","debug"];
    if (this.host.DevToolsAvailable) ids.push("debugTools","tools");
    const list = document.createElement("div"); list.className = "mnSettingsList";
    for (const id of ids) {
      const button = document.createElement("button"); button.type = "button";
      button.className = "mnSettingsItem"; button.dataset.setting = id;
      button.textContent = this.SettingsLabel(id);
      button.addEventListener("click", () => this.SelectSettingsSection(id));
      button.addEventListener("keydown", (event) => {
        if (!["Enter", " ", "ArrowRight"].includes(event.key) || event.repeat) return;
        event.preventDefault();
        this.SelectSettingsSection(id, { focusDetail: true });
      });
      list.appendChild(button);
    }
    const detail = document.createElement("section"); detail.className = "mnSettingsDetail";
    const head = document.createElement("h2"); head.className = "mnSettingsDetailHead";
    const content = document.createElement("div"); content.className = "mnSettingsDetailBody";
    detail.append(head, content);
    // 右栏里的按键不往外传（R 之类不落到玩法键位），Esc 例外：交给菜单把焦点收回左栏。
    detail.addEventListener("keydown", (event) => { if (event.key !== "Escape") event.stopPropagation(); });
    body.append(list, detail);
    Object.assign(this.el, { settingsList: list, settingsDetail: detail, settingsHead: head, settingsContent: content });
    if (!ids.includes(this.settingsSection)) this.settingsSection = "graphics";
    this.SelectSettingsSection(this.settingsSection, { focusList: true });
  }

  SettingsLabel(id) { return T(id === "debug" ? "menu.item.debug" : `menu.settings.${id}`); }

  SelectSettingsSection(id, { focusList = false, focusDetail = false } = {}) {
    const { settingsList: list, settingsHead: head, settingsContent: content } = this.el;
    if (!list || this.mode !== "settings") return;
    if (id === this.settingsSection && content.childElementCount) {
      if (focusList) this.FocusSettingsList();
      if (focusDetail) this.FocusSettingsDetail();
      return;
    }
    this.settingsSection = id;
    for (const button of list.children) {
      const on = button.dataset.setting === id;
      button.classList.toggle("on", on);
      if (on) button.setAttribute("aria-current", "true"); else button.removeAttribute("aria-current");
    }
    head.textContent = this.SettingsLabel(id);
    const hosted = ["graphics", "sound", "controls"].includes(id);
    if (!hosted) this.host.CloseSettings?.();
    content.textContent = "";
    content.scrollTop = 0;
    if (hosted) this.host.Settings?.(id, { mount: content, onBack: () => this.FocusSettingsList() });
    else if (id === "debug") this.BuildDebugOptions();
    else if (id === "debugTools") this.BuildDebugTools();
    else if (id === "tools") this.BuildToolsPane();
    if (focusList) this.FocusSettingsList();
    if (focusDetail) this.FocusSettingsDetail();
  }

  FocusSettingsList() {
    this.el.settingsList?.querySelector(`[data-setting="${this.settingsSection}"]`)?.focus({ preventScroll: true });
  }

  FocusSettingsDetail() {
    const candidates = this.el.settingsContent?.querySelectorAll(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex="0"]') || [];
    [...candidates].find((el) => el.getClientRects().length)?.focus({ preventScroll: true });
  }

  /** 设置 → 高级工具：把全部工具按分组列出来，点一下直接开。清单在 Data_DevTools（标题菜单不 import 编辑器）。 */
  BuildToolsPane() {
    const wrap = document.createElement("div");
    wrap.className = "mnDebug mnTools";
    const intro = document.createElement("p"); intro.className = "mnDebugIntro";
    intro.textContent = T("menu.tools.intro");
    const open = document.createElement("button"); open.type = "button";
    open.className = "mnDebugAdvance mnToolsOpen"; open.dataset.action = "openTools";
    open.textContent = T("menu.tools.open");
    open.addEventListener("click", () => this.host.Settings?.("tools"));
    wrap.append(intro, open);
    for (const group of TOOL_MENUS) {
      const section = document.createElement("div"); section.className = "mnToolGroup"; section.dataset.group = group.id;
      const title = document.createElement("h3"); title.className = "mnToolGroupTitle"; title.textContent = group.label;
      section.appendChild(title);
      for (const id of group.items) {
        const info = TOOL_INFO[id];
        const row = document.createElement("button"); row.type = "button";
        row.className = "mnDebugRow mnToolItem"; row.dataset.toolId = id;
        const copy = document.createElement("span"); copy.className = "mnDebugCopy";
        const name = document.createElement("b"); name.textContent = info.label;
        const note = document.createElement("small"); note.textContent = info.hint;
        copy.append(name, note);
        row.appendChild(copy);
        const tagKey = info.window ? "window" : info.level ? "level" : null;
        if (tagKey) {
          const tag = document.createElement("span"); tag.className = "mnToolTag"; tag.textContent = T(`menu.tools.tag.${tagKey}`);
          row.appendChild(tag);
        }
        row.addEventListener("click", () => this.host.OpenTool?.(id));
        section.appendChild(row);
      }
      wrap.appendChild(section);
    }
    this.el.settingsContent.appendChild(wrap);
  }

  /** 选章默认落在「继续」那一关上（只在正式章节里挑）。 */
  DefaultLevel() {
    const progress = Progress.Read();
    return Clamp(progress.furthest, 0, this.officialCount - 1);
  }

  /**
   * 史实注记：把两张推定值登记表原样摆出来。
   * 这一页存在的理由不是「补充说明」，是史实纪律的对外那一半 ——
   * 凡登记在表上的数，游戏里任何地方都不许说成史实（见 Data_Tengxian.PRESUMED）。
   */
  CodexHtml() {
    const rows = (list) => list.map((p) => {
      const value = Array.isArray(p.value) ? p.value.join(" / ") : String(p.value);
      const unit = p.unit ? ` ${p.unit}` : "";
      return `<div class="mnCodexRow"><div class="mnCodexId">${p.id}</div>`
        + `<div class="mnCodexVal">${value}${unit}</div>`
        + `<div class="mnCodexNote">${p.note}</div></div>`;
    }).join("");
    return `<p>${T("menu.codex.intro")}</p>`
      + `<h4>${T("menu.codex.geometryHeading")}</h4>${rows(PRESUMED)}`
      + `<h4>${T("menu.codex.stagingHeading")}</h4>${rows(PRESUMED_STAGING)}`;
  }

  /** 每次打开时从 host 重建，切换之后的 on/off 绝不留在过期 DOM 快照里。 */
  CommandRoomPreviewSelect(id) {
    const select = document.createElement("select"); select.id = id;
    select.setAttribute("aria-label", T("menu.debug.commandRoom.label"));
    const preview = this.host.CommandRoomPreview?.();
    const selected = preview?.stage ?? preview?.savedStage ?? 0;
    for (const value of ["saved", ...COMMAND_ROOM_MAPS.map((_,stage)=>String(stage))]) {
      const option = document.createElement("option"); option.value = value;
      option.textContent = T(`menu.debug.commandRoom.${value === "saved" ? "saved" : "stage" + value}`);
      option.selected = value === (selected == null ? "saved" : String(selected));
      select.appendChild(option);
    }
    return select;
  }
  async RunCommandRoomPreview(value, note, controls) {
    const buttons = [...controls.querySelectorAll("button,select")];
    buttons.forEach(button=>{button.disabled=true;});
    note.textContent = T("menu.debug.commandRoom.loading");
    try { await this.host.PreviewCommandRoom(value); }
    catch(error) { note.textContent=T("menu.debug.commandRoom.failed",{message:error.message}); }
    finally { buttons.forEach(button=>{button.disabled=false;}); }
  }
  SetCommandRoomPreviewUi(hidden) {
    this.commandRoomPreviewHidden = !!hidden;
    this.root.classList.toggle("commandRoomPreviewHidden", !!hidden);
    if (hidden && this.root.contains(document.activeElement)) document.activeElement.blur();
  }
  RefreshCommandRoomPreview() {
    const bar = this.el.commandRoomPreview;
    if (!bar) return;
    const preview = this.host.CommandRoomPreview?.();
    bar.hidden = !preview?.active || !this.live || this.mode !== "title";
    bar.replaceChildren();
    if (bar.hidden) return;
    const heading = document.createElement("b"); heading.textContent=T("menu.debug.commandRoom.label");
    const controls=document.createElement("div"); controls.className="mnDebugStageControls";
    const select=this.CommandRoomPreviewSelect("commandRoomPreviewQuickStage");
    const note=document.createElement("small"); note.setAttribute("role","status"); note.textContent=T("menu.debug.commandRoom.hint");
    const Button=(id,callback)=>{
      const button=document.createElement("button"); button.type="button"; button.className="mnDebugAdvance";
      button.dataset.action="commandRoomPreview"+id[0].toUpperCase()+id.slice(1);
      button.textContent=T(`menu.debug.commandRoom.${id}`); button.addEventListener("click",callback); return button;
    };
    const Move=delta=>this.RunCommandRoomPreview((preview.stage+delta+COMMAND_ROOM_MAPS.length)%COMMAND_ROOM_MAPS.length,note,controls);
    select.addEventListener("change",()=>this.RunCommandRoomPreview(select.value,note,controls));
    controls.append(Button("previous",()=>Move(-1)),select,Button("next",()=>Move(1)),
      Button("clean",()=>this.SetCommandRoomPreviewUi(true)),Button("exit",()=>this.RunCommandRoomPreview("saved",note,controls)));
    bar.append(heading,controls,note);
  }
  /**
   * 设置 → Debug工具：观察战局的叠加层与 FPS 显示。每次从 host 重建 ——
   * 浮窗被叉掉、被浏览器拦下时，这里显示的就是实际的开 / 关。
   * 标题菜单没有战局，host 回报 available=false，整页只读。
   */
  BuildDebugTools() {
    const tools = this.host.DebugTools?.() || [];
    const wrap = document.createElement("div");
    wrap.className = "mnDebug mnDebugTools";
    const intro = document.createElement("p");
    intro.className = "mnDebugIntro";
    intro.textContent = T(tools.some((tool) => tool.available) ? "menu.debugTools.intro" : "menu.debugTools.unavailable");
    wrap.appendChild(intro);
    for (const tool of tools) {
      const label = T(`menu.debugTools.${tool.id}.label`);
      const row = document.createElement("label");
      row.className = "mnDebugRow";
      row.dataset.tool = tool.id;
      row.classList.toggle("on", !!tool.on);
      row.classList.toggle("disabled", !tool.available);
      const copy = document.createElement("span");
      copy.className = "mnDebugCopy";
      const name = document.createElement("b");
      name.textContent = label;
      const note = document.createElement("small");
      note.textContent = T(`menu.debugTools.${tool.id}.note`);
      copy.append(name, note);
      const control = document.createElement("span");
      control.className = "mnDebugControl";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!tool.on;
      input.disabled = !tool.available;
      input.setAttribute("aria-label", label);
      const state = document.createElement("i");
      state.textContent = input.checked ? T("menu.toggle.on") : T("menu.toggle.off");
      input.addEventListener("change", () => {
        this.host.ToggleDebugTool?.(tool.id);
        this.BuildDebugTools();
        this.el.settingsContent.querySelector(`[data-tool="${tool.id}"] input`)?.focus({ preventScroll: true });
      });
      control.append(input, state);
      row.append(copy, control);
      wrap.appendChild(row);
    }
    this.el.settingsContent.textContent = "";
    this.el.settingsContent.appendChild(wrap);
  }

  BuildDebugOptions() {
    const values = this.host.DebugOptions?.() || {};
    const wrap = document.createElement("div");
    wrap.className = "mnDebug";
    const intro = document.createElement("p");
    intro.className = "mnDebugIntro";
    intro.textContent = T("menu.debug.intro");
    wrap.appendChild(intro);
    if (this.host.PreviewCommandRoom) {
      const row = document.createElement("div"); row.className = "mnDebugRow mnDebugStages";
      const copy = document.createElement("label"); copy.className = "mnDebugCopy"; copy.htmlFor = "commandRoomPreviewStage";
      const name = document.createElement("b"); name.textContent = T("menu.debug.commandRoom.label");
      const note = document.createElement("small"); note.textContent = T(`menu.debug.commandRoom.${this.live ? "note" : "pauseNote"}`);
      copy.append(name,note);
      const controls = document.createElement("div"); controls.className = "mnDebugStageControls";
      const select = this.CommandRoomPreviewSelect("commandRoomPreviewStage");
      const button = document.createElement("button"); button.type = "button"; button.className = "mnDebugAdvance";
      button.dataset.action = "commandRoomPreview"; button.textContent = T("menu.debug.commandRoom.preview");
      select.disabled = button.disabled = !this.live;
      button.addEventListener("click",()=>this.RunCommandRoomPreview(select.value,note,controls));
      controls.append(select,button); row.append(copy,controls); wrap.appendChild(row);
    }
    const stages = this.host.FirstLevelStages?.();
    if (stages?.length) {
      const row = document.createElement("div");
      row.className = "mnDebugRow mnDebugStages";
      const copy = document.createElement("label");
      copy.className = "mnDebugCopy"; copy.htmlFor = "firstLevelStageSelect";
      const name = document.createElement("b");
      name.textContent = T("menu.debug.firstLevelStages.label");
      const note = document.createElement("small");
      note.textContent = T("menu.debug.firstLevelStages.note");
      copy.append(name,note);
      const controls = document.createElement("div"); controls.className = "mnDebugStageControls";
      const select = document.createElement("select"); select.id = "firstLevelStageSelect";
      for (const stage of stages) {
        const option = document.createElement("option"); option.value = stage.id;
        option.textContent = T("menu.debug.firstLevelStages.option",{number:stage.number,title:Localize(`firstLevel.phase.${stage.id}`,stage.title)});
        option.selected = stage.current; select.appendChild(option);
      }
      const button = document.createElement("button"); button.type = "button";
      button.className = "mnDebugAdvance"; button.dataset.action = "firstLevelJump";
      button.textContent = T("menu.debug.firstLevelStages.jump");
      button.addEventListener("click",async () => {
        button.disabled = true; select.disabled = true;
        try { await this.host.FirstLevelJump(select.value); }
        catch (error) {
          note.textContent = T("menu.debug.p012Progress.failed",{message:error.message});
          button.disabled = false; select.disabled = false;
        }
      });
      controls.append(select,button); row.append(copy,controls); wrap.appendChild(row);
    }
    const progress = this.host.P012Progress?.();
    if (progress) {
      const row = document.createElement("div");
      row.className = "mnDebugRow";
      row.dataset.action = "p012NextProgress";
      const copy = document.createElement("span");
      copy.className = "mnDebugCopy";
      const name = document.createElement("b");
      name.textContent = T("menu.debug.p012Progress.label");
      const note = document.createElement("small");
      note.textContent = T("menu.debug.p012Progress.current", { id: progress.current.id, objective: progress.current.objective })
        + (progress.next ? T("menu.debug.p012Progress.next", { id: progress.next.id, objective: progress.next.objective })
          : T("menu.debug.p012Progress.done"));
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mnDebugAdvance";
      button.textContent = progress.next ? T("menu.debug.p012Progress.advance") : T("menu.debug.p012Progress.finished");
      button.disabled = !progress.enabled;
      if (!progress.enabled && progress.next) note.textContent += T("menu.debug.p012Progress.pauseHint");
      button.addEventListener("click", () => {
        button.disabled = true;
        try {
          this.host.P012NextProgress?.();
          if (!this.sandboxCompleteStyle) this.BuildDebugOptions();
        } catch (error) {
          note.textContent = T("menu.debug.p012Progress.failed", { message: error.message });
          button.disabled = false;
        }
      });
      copy.append(name, note);row.append(copy, button);wrap.appendChild(row);
    }
    for (const id of DEBUG_ITEMS) {
      const label = T(`menu.debug.${id}.label`);
      const row = document.createElement("label");
      row.className = "mnDebugRow";
      row.dataset.option = id;
      const copy = document.createElement("span");
      copy.className = "mnDebugCopy";
      const name = document.createElement("b");
      name.textContent = label;
      const note = document.createElement("small");
      note.textContent = T(`menu.debug.${id}.note`);
      copy.append(name, note);
      const control = document.createElement("span");
      control.className = "mnDebugControl";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = values[id] === true;
      input.setAttribute("aria-label", label);
      const state = document.createElement("i");
      state.textContent = input.checked ? T("menu.toggle.on") : T("menu.toggle.off");
      input.addEventListener("change", () => {
        const next = this.host.SetDebugOption?.(id, input.checked) || {};
        input.checked = next[id] === true;
        state.textContent = input.checked ? T("menu.toggle.on") : T("menu.toggle.off");
        row.classList.toggle("on", input.checked);
      });
      control.append(input, state);
      row.append(copy, control);
      row.classList.toggle("on", input.checked);
      wrap.appendChild(row);
    }
    {
      const inPause = (this.settingsReturnMode || this.panelReturnMode) === "pause";
      const status = inPause ? (this.host.KillAllJapaneseStatus?.() || { count: 0 }) : { count: 0 };
      const row = document.createElement("div");
      row.className = "mnDebugRow";
      row.dataset.action = "killAllJapanese";
      const copy = document.createElement("span");
      copy.className = "mnDebugCopy";
      const name = document.createElement("b");
      name.textContent = T("menu.debug.killAllJapanese.label");
      const note = document.createElement("small");
      note.textContent = !inPause
        ? T("menu.debug.killAllJapanese.pauseHint")
        : status.count > 0
          ? T("menu.debug.killAllJapanese.note", { count: status.count })
          : T("menu.debug.killAllJapanese.none");
      copy.append(name, note);
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mnDebugAdvance";
      button.textContent = T("menu.debug.killAllJapanese.action");
      button.disabled = !inPause || status.count <= 0;
      button.addEventListener("click", () => {
        const result = this.host.KillAllJapanese?.() || { killed: 0, remaining: 0 };
        note.textContent = result.killed > 0
          ? T("menu.debug.killAllJapanese.done", { killed: result.killed })
          : T("menu.debug.killAllJapanese.none");
        button.disabled = (result.remaining ?? 0) <= 0;
      });
      row.append(copy, button);
      wrap.appendChild(row);
    }
    if ((this.settingsReturnMode || this.panelReturnMode) === "pause") {
      const status = this.host.CheckpointStatus?.() || { available: false, note: T("menu.checkpoint.none") };
      const action = document.createElement("button");
      action.type = "button";
      action.className = "mnDebugRow mnDebugAction";
      action.dataset.action = "continueCheckpoint";
      action.disabled = !status.available;
      const copy = document.createElement("span");
      copy.className = "mnDebugCopy";
      const name = document.createElement("b");
      name.textContent = T("menu.checkpoint.continue");
      const note = document.createElement("small");
      note.textContent = status.note;
      copy.append(name, note);
      action.appendChild(copy);
      const cue = document.createElement("span");
      cue.className = "mnDebugControl";
      cue.textContent = T("menu.checkpoint.cue");
      action.appendChild(cue);
      action.addEventListener("click", () => this.host.ContinueCheckpoint?.());
      wrap.appendChild(action);
    }
    this.el.settingsContent.textContent = "";
    this.el.settingsContent.appendChild(wrap);
  }

  SelectLevel(i, {refresh = false} = {}) {
    const next = Clamp(i, 0, this.entries.length - 1);
    if (!refresh && next === this.selected && this.el.brief.firstChild) return;
    const wasTraining = this.selected >= this.campaign.length;
    this.selected = Clamp(i, 0, this.entries.length - 1);
    const training = this.selected >= this.campaign.length;
    if (!training) this.lastCampaignSelection = this.selected;
    this.el.campaignSection.hidden = training;
    if (this.el.trainingSection) this.el.trainingSection.hidden = !training;
    this.el.trainingToggle.textContent = T(training ? "menu.group.official.title" : "menu.group.sandbox.title");
    this.el.trainingToggle.setAttribute("aria-pressed", String(training));
    this.el.levelList.setAttribute("aria-label", T(training ? "menu.group.training" : "menu.group.official.title"));
    if (this.mode === "levels") this.el.panelTitle.textContent = T(training ? "menu.group.training" : "menu.panel.levels");
    const progress = Progress.Read();
    this.levelEls.forEach((el, k) => {
      el.classList.toggle("on", k === this.selected);
      if (k === this.selected) el.setAttribute("aria-current", "true");
      else el.removeAttribute("aria-current");
      const mark = el.querySelector(".mnLvMark");
      const entry = this.entries[k];
      if (!IsChapter(entry)) { mark.textContent = T("menu.mark.sandbox"); mark.className = "mnLvMark"; return; }
      if (entry.placeholder) { mark.textContent = T("menu.mark.todo"); mark.className = "mnLvMark todo"; return; }
      const done = progress.cleared.includes(entry.id);
      mark.textContent = done ? T("menu.mark.done")
        : (k === progress.furthest && k < this.officialCount ? T("menu.mark.next") : "");
      mark.className = `mnLvMark${done ? " done" : ""}`;
    });

    this.briefLeaving?.remove();
    this.briefAnimations?.forEach(animation => animation.cancel());
    const brief = this.el.brief;
    const animate = !refresh && !this.motionQuery.matches && brief.firstChild;
    const leaving = animate ? brief.cloneNode(true) : null;
    // Retain the action's footprint so the outgoing copy stays aligned, but expose only
    // the live action to queries and input. The entire snapshot is inert/aria-hidden below.
    leaving?.querySelectorAll(".mnMissionStart").forEach(node => node.classList.replace("mnMissionStart", "mnMissionStartGhost"));
    leaving?.querySelectorAll(".mnBriefNotice").forEach(node => node.remove());
    brief.querySelector(".mnBriefNotice")?.remove();
    brief.replaceChildren();
    const cacheKey = `${this.selected}:${progress.cleared.join(",")}`;
    const cached = this.briefCache.get(cacheKey);
    if (cached) brief.append(...cached);
    else this.BuildBrief(progress);
    brief.classList.toggle("sandbox", !IsChapter(this.entries[this.selected]));
    this.briefCache.set(cacheKey, [...brief.children]);
    if (leaving) {
      leaving.classList.add("mnBriefLeaving");
      leaving.inert = true;
      leaving.setAttribute("aria-hidden", "true");
      this.briefAnimations = [...brief.children].map(child => child.animate(
        child.classList.contains("mnMissionCopy")
          ? [{opacity: 0, offset: 0}, {opacity: 0, offset: .45}, {opacity: 1, offset: 1}]
          : [{opacity: 0}, {opacity: 1}],
        {duration: PRESENTATION.briefFadeMs, easing: "linear"}));
      const oldCopy = leaving.querySelector(".mnMissionCopy");
      if (oldCopy) this.briefAnimations.push(oldCopy.animate(
        [{opacity: 1, offset: 0}, {opacity: 0, offset: .45}, {opacity: 0, offset: 1}],
        {duration: PRESENTATION.briefFadeMs, easing: "linear"}));
      brief.appendChild(leaving);
      this.briefLeaving = leaving;
      const fade = leaving.animate([{opacity: 1}, {opacity: 0}],
        {duration: PRESENTATION.briefFadeMs, easing: "ease-out"});
      this.briefAnimations.push(fade);
      fade.onfinish = () => { leaving.remove(); if (this.briefLeaving === leaving) this.briefLeaving = null; };
    }
    if (wasTraining !== training && !this.motionQuery.matches) {
      this.levelGroupAnimation?.cancel();
      this.levelGroupAnimation = this.el.levelList.animate([{opacity: .3}, {opacity: 1}],
        {duration: PRESENTATION.briefFadeMs, easing: "ease-out"});
    }
  }

  BuildBrief(progress) {
    const phase = this.entries[this.selected];
    const chapter = IsChapter(phase);
    const title = MissionName(PhaseText(phase, "label"));
    const brief = this.el.brief;
    const mk = (cls, tag = "div") => {
      const e = document.createElement(tag);
      e.className = cls;
      brief.appendChild(e);
      return e;
    };
    brief.classList.toggle("sandbox", !chapter);
    if (chapter) {
      const art = mk("mnMissionArt", "figure");
      const image = document.createElement("img");
      image.src = MissionArt(phase);
      image.alt = T("menu.aria.missionArt", { name: title });
      image.decoding = "async";
      image.draggable = false;
      art.appendChild(image);
    }
    const copy = mk("mnMissionCopy");
    const AppendCopy = (cls, tag = "div") => {
      const e = document.createElement(tag);
      e.className = cls;
      copy.appendChild(e);
      return e;
    };
    AppendCopy("mnBriefTitle").textContent = title;
    // 日期与地点来自章节表；两项都没有时省略整行。
    const date = PhaseText(phase, "date");
    const place = PhaseText(phase, "place");
    if (!chapter) AppendCopy("mnMissionWhen").textContent = place;
    else if (date && place) AppendCopy("mnMissionWhen").textContent = T("menu.brief.when", { date, place });
    else if (date || place) AppendCopy("mnMissionWhen").textContent = date || place;
    AppendCopy("mnMissionObjective").textContent = phase.placeholder ? T("menu.brief.placeholder")
      : (phase.objectives?.[0] || phase.brief?.[0] || T("menu.brief.defaultObjective"));
    if (!chapter) {
      const training = mk("mnTrainingPreview");
      training.setAttribute("aria-hidden", "true");
      training.textContent = PhaseText(phase, "glyph") || PhaseText(phase, "sandboxGlyph")
        || T("menu.level.sandboxGlyph");
      brief.prepend(training);
    }
    const actions = AppendCopy("mnMissionActions");
    const start = document.createElement("button");
    start.className = "mnMissionStart";
    start.type = "button";
    start.textContent = T(phase.placeholder ? "menu.mark.todo" : chapter ? "menu.action.startMission" : "menu.action.startTraining");
    start.disabled = !!phase.placeholder;
    const selected = this.selected;
    start.addEventListener("click", () => this.Play(selected));
    actions.appendChild(start);
    const record = document.createElement("div");
    record.className = "mnMissionRecord";
    actions.appendChild(record);
    const cleared = progress.cleared.includes(phase.id);
    record.classList.toggle("done", chapter && !phase.placeholder && cleared);
    record.classList.toggle("todo", !!phase.placeholder);
    const label = document.createElement("span");
    label.textContent = chapter ? T("menu.record.chapter") : T("menu.record.sandbox");
    const value = document.createElement("b");
    value.textContent = !chapter ? T("menu.record.sandboxValue")
      : phase.placeholder ? T("menu.brief.placeholder")
        : cleared ? T("menu.mark.done") : T("menu.record.notCleared");
    record.append(label, value);
  }

  /**
   * 点了占位章节（第二关到终章）：没有场景可进，在简报目标行下面亮一句「敬请期待」。
   * 重复点就重新亮一次；换选中项时 SelectLevel 重建简报，这句自然消失。
   */
  ShowPlaceholderNotice() {
    this.el.brief.querySelector(".mnBriefNotice")?.remove();
    const copy = this.el.brief.querySelector(".mnMissionCopy") || this.el.brief;
    const notice = document.createElement("div");
    notice.className = "mnBriefNotice";
    notice.setAttribute("role", "status");
    notice.textContent = T("menu.notice.placeholder");
    copy.appendChild(notice);
  }

  // -------------------------------------------------------------------------
  // 动作
  // -------------------------------------------------------------------------
  Activate(id, { confirmed = false } = {}) {
    if (this.mode === "failure" && this.deathReveal < .5) return;
    // 确认框开着时是模态的：背后的列表一概不响应（键盘、鼠标、Debug.MenuAct 都一样）。
    if (this.confirmItem) return;
    // Terminal screens accept only their own visible, enabled actions.
    if (this.mode === "failure" && !this.items.some(item => item.id === id && !item.disabled)) return;
    const item = this.items.find(entry => entry.id === id);
    if (item?.confirm && !confirmed) { this.OpenConfirm(item); return; }
    switch (id) {
      case "start": {
        const progress = Progress.Read();
        const index = Clamp(progress.furthest, 0, this.officialCount - 1);
        // 战役入口：落在「继续」那一章上（现在只有第一关＝P0/P1/P2 白盒，Play 会走
        // 沙盒那条重载的路）。真挂在 PHASES 上的章从这儿进要播关前过场（Esc 可跳），
        // 选章那条直接进，见 Play()。
        this.Play(index, { cutscenes: true });
        return;
      }
      case "levels": this.Navigate("levels"); return;
      case "codex": this.Show("codex"); return;
      case "credits": this.Show("credits"); return;
      case "debug": case "debugTools": this.settingsSection = id; this.Show("settings"); return;
      case "resume": this.host.Resume?.(); return;
      case "settings": this.Show("settings"); return;
      case "exitSandbox": this.host.ExitSandbox?.(); return;
      case "restartSandbox": this.host.RestartSandbox?.(); return;
      case "retrySandbox": this.host.RetrySandbox?.(); return;
      case "continueCheckpoint":
        if (this.host.ContinueCheckpoint?.() === false) this.el.itemHint.textContent = T("menu.death.retryFailed");
        return;
      case "title": this.ToTitle(); return;
      default: break;
    }
  }

  /**
   * 进一章。
   *
   * 沙盒条目走另一条路：靶场是**整表替换**（PHASE_TABLE 只剩它一关），
   * 当场换不过去，只能重载页面 —— 交给 host.PlaySandbox。
   */
  Play(index, opts = {}) {
    if (this.busy) return;
    const entry = this.entries[index];
    if (!entry) return;
    // 占位章节（第二关到终章）：没有场景可进，只在简报上亮一句「敬请期待」。
    if (entry.placeholder) { this.ShowPlaceholderNotice(); return; }
    if (entry.sandbox) {
      this.host.PlaySandbox?.(entry.sandboxKey || "range");
      return;
    }
    // 已经在靶场里了：正片那七章同样换不过去，先退回正片再说。
    if (this.sandboxMode) { this.host.ExitSandbox?.(); return; }
    this.busy = true;
    this.host.Unlock?.();
    Promise.resolve(this.host.Play(index, opts))
      .catch((error) => { console.error("[Menu] 进章失败", error); })
      .finally(() => { this.busy = false; });
  }

  // -------------------------------------------------------------------------
  // 键盘
  // -------------------------------------------------------------------------
  BindInput() {
    this.onKey = (event) => {
      // 设置窗口接管键盘时，不让 Enter / 方向键穿透到背后的菜单。
      if (!this.open || document.querySelector("body.edToolsOpen #edRoot:not(.off)")) return;
      if (this.pendingMode) {
        if (event.key === "Escape") this.Navigate(this.mode);
        event.preventDefault(); return;
      }
      if (this.commandRoomPreviewHidden) {
        if (event.key === "Escape" && !event.repeat) {
          this.SetCommandRoomPreviewUi(false);
          this.el.commandRoomPreview.querySelector('[data-action="commandRoomPreviewClean"]')?.focus();
        }
        event.preventDefault(); return;
      }
      // 确认框在阵亡页之上时，Esc 也是「取消」，所以排在阵亡页吞 Esc 之前。
      if (this.confirmItem) { this.ConfirmKey(event); return; }
      if (this.mode === "codex") { this.historyCodex.Key(event); return; }
      if (this.mode === "failure" && (event.repeat || event.key === "Escape")) {
        event.preventDefault(); return;
      }
      const panel = this.root.classList.contains("panelOn");
      switch (event.key) {
        case "Escape":
          // 按住不放的自动重复不再往回退：一路退过暂停层就成了「继续」。
          if (event.repeat) { event.preventDefault(); return; }
          if (this.mode === "credits" && this.about.Back()) { event.preventDefault(); return; }
          if (panel) {
            if (this.mode === "settings" && this.el.settingsDetail?.contains(document.activeElement)) {
              this.FocusSettingsList(); event.preventDefault(); return;
            }
            if (this.mode === "levels") this.BackFromLevels();
            else this.Show(this.panelReturnMode);
            event.preventDefault();
          }
          else if (this.mode === "pause") { this.host.Resume?.(); event.preventDefault(); }
          return;
        case "ArrowDown": case "ArrowUp": {
          const delta = event.key === "ArrowDown" ? 1 : -1;
          if (panel && this.mode === "levels") {
            const training = this.selected >= this.campaign.length;
            this.SelectLevel(Clamp(this.selected + delta, training ? this.campaign.length : 0,
              training ? this.entries.length - 1 : this.campaign.length - 1));
            this.levelEls[this.selected]?.focus({ preventScroll: true });
            this.levelEls[this.selected]?.scrollIntoView({ block: "nearest" });
          }
          else if (panel && this.mode === "settings") {
            const choices=[...this.el.panelBody.querySelectorAll(".mnSettingsItem")];
            let index=choices.indexOf(document.activeElement);
            if (index<0) index=choices.findIndex(item=>item.dataset.setting===this.settingsSection);
            const next=choices[(index+delta+choices.length)%choices.length];
            if (next) { this.SelectSettingsSection(next.dataset.setting); next.focus(); }
          }
          else if (!panel) {
            this.Highlight(this.itemIndex + delta);
            this.itemEls[this.itemIndex]?.focus({ preventScroll: true });
            this.itemEls[this.itemIndex]?.scrollIntoView({ block: "nearest" });
          }
          event.preventDefault();
          return;
        }
        case "Enter": case " ":
          // Native controls (especially Back) keep their own Enter/Space action.
          if (event.target.closest?.("button, input, select, textarea, a, summary")
            && !event.target.closest(".mnItem, .mnLevel")) return;
          if (panel && this.mode === "levels") this.Play(this.selected);
          else if (!panel) this.Activate(this.items[this.itemIndex]?.id);
          event.preventDefault();
          return;
        default: break;
      }
    };
    // 第一次点击解锁音频：没有用户手势时 AudioContext 是 suspended 的
    this.onClick = () => { if (this.open) this.host.Unlock?.(); };
    this.onNativeKey = event => {
      if (event.target.tagName === "SELECT" && event.key.startsWith("Arrow")
        && event.target.id.startsWith("commandRoomPreview")) event.stopPropagation();
      // 确认框的按钮也交给 onKey：它要挡住 Enter 连发，原生 click 挡不住。
      if ((event.key === " " || event.key === "Enter") && event.target.closest?.("button, input, select, textarea")
        && !event.target.closest(".mnItem, .mnLevel, .mnConfirmItem")) event.stopPropagation();
    };
    this.onResize = () => {
      if (this.open && this.root.contains(document.activeElement)) document.activeElement.scrollIntoView({ block: "nearest" });
    };
    this.root.addEventListener("keydown", this.onNativeKey);
    this.onTab = event => {
      if (event.key !== "Tab" || !this.open || document.querySelector("body.edToolsOpen #edRoot:not(.off)")) return;
      if (this.commandRoomPreviewHidden) { event.preventDefault(); return; }
      event.stopPropagation();
      // 确认框开着：Tab 只在它的两颗按钮之间转，不落回背后的列表。
      if (this.confirmItem) {
        event.preventDefault();
        this.HighlightConfirm(this.confirmIndex + (event.shiftKey ? -1 : 1));
        this.confirmEls[this.confirmIndex].focus({ preventScroll: true });
      }
    };
    document.addEventListener("keydown", this.onTab, true);
    window.addEventListener("resize", this.onResize);
    document.addEventListener("keydown", this.onKey);
    this.root.addEventListener("pointerdown", this.onClick);
  }

  // -------------------------------------------------------------------------
  // 运镜
  // -------------------------------------------------------------------------
  /** 按当前建好的切片取机位表。切片换了就重取（回主菜单时会用到）。 */
  PickShots(reset = false) {
    if (this.host.staticBackdrop) {
      this.shots = [{ id: "command-room" }];
      this.shotIndex = 0;
      this.shotTime = 0;
      this.host.Crowd?.(null);
      return;
    }
    // 问装配层「现在建好的是哪一片」：菜单手上没有 PHASES（沙盒与 ?phase=overview
    // 也都不在 PHASES 里），机位只能按建好的那片取（见 Script_Main 的 SlicePhase 注释）。
    const phase = this.host.SlicePhase?.();
    if (!phase) return;
    if (!reset && this.shotSliceId === phase.id) return;
    this.shotSliceId = phase.id;
    this.shots = ShotsFor(phase.id, phase.zones[0]);
    this.shotIndex = 0;
    this.shotTime = 0;
    this.ApplyShot(0);
    this.Crowd();
  }

  /**
   * 通知装配层「这一机位的人该摆在哪儿」——只交出**机位与被摄物**，
   * 具体落点由装配层去找（它手上才有碰撞盒与射线，见 Script_Main.PlaceMenuGarrison）。
   *
   * 第一版是在连线四成处直接撒人，实拍翻车：东门那一机位的四成处正落在
   * 关厢院落的迷宫里，五个人全站在院墙背后 —— 画面上一个人都没有。
   * 「在画面里」这件事光靠算比例是保证不了的，必须真打一条射线问「看得见吗」。
   *
   * **换机位时才调一次**，而且正好被黑场盖住 —— 人是被瞬移过去的，不是走过去的。
   */
  Crowd() {
    if (!this.host.Crowd) return;
    const shot = this.shots[this.shotIndex];
    if (!shot || shot.crowd === false || !MENU_SCENE.garrison) { this.host.Crowd(null); return; }
    const from = shot.from;
    const look = shot.look || from;
    this.host.Crowd({
      from: [from[0], from[1], from[2]],
      look: [look[0], look[1], look[2]],
      near: MENU_SCENE.garrisonAt[0],
      far: MENU_SCENE.garrisonAt[1],
      spread: MENU_SCENE.garrisonSpread,
      count: MENU_SCENE.garrison,
    });
  }

  /**
   * 每帧。**只在 live（开机菜单）时动相机** —— 暂停态动相机等于把玩家的
   * 视角抢走，回到游戏时他会发现自己看着别处。
   */
  Update(dt) {
    if (this.host.staticBackdrop && this.live) {
      this.time += dt;
      this.el.fade.style.opacity = "0";
      return;
    }
    if (!this.open || !this.live || !this.shots.length) return;
    this.time += dt;
    this.shotTime += dt;
    const hold = MENU_SCENE.holdSeconds;
    const fade = MENU_SCENE.fadeSeconds;
    if (this.shotTime >= hold) {
      this.shotTime -= hold;
      this.shotIndex = (this.shotIndex + 1) % this.shots.length;
      this.Crowd();               // 换人位这一下正好被黑场盖住
    }
    // 黑场：切点前半程压下去、切完后半程提起来
    const toCut = hold - this.shotTime;
    let alpha = 0;
    if (toCut < fade / 2) alpha = 1 - toCut / (fade / 2);
    else if (this.shotTime < fade / 2) alpha = 1 - this.shotTime / (fade / 2);
    this.el.fade.style.opacity = alpha.toFixed(3);
    this.ApplyShot(this.shotTime / hold);
  }

  ApplyShot(k) {
    if (this.host.staticBackdrop) return;
    const shot = this.shots[this.shotIndex];
    if (!shot || !this.camera) return;
    const e = EaseInOutSine(k);
    const from = shot.from;
    const to = shot.to || shot.from;
    const look = shot.look || [from[0], from[1], from[2] - 1];
    const lookTo = shot.lookTo || look;

    const x = Lerp(from[0], to[0], e);
    const z = Lerp(from[2], to[2], e);
    let y = Lerp(from[1], to[1], e);
    // 机位不许穿地：地形是程序化的，坐标表里写死的高度有可能被土坎顶掉
    const ground = this.host.GroundHeight?.(x, z);
    if (Number.isFinite(ground)) y = Math.max(y, ground + CAMERA.groundClearanceM);
    this.camera.position.set(x, y, z);
    this.target.set(
      Lerp(look[0], lookTo[0], e),
      Lerp(look[1], lookTo[1], e),
      Lerp(look[2], lookTo[2], e),
    );
    this.camera.fov = FovFromFocalMm(shot.focalMm ?? 35);
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(this.target);

    // 手持漂移。**不许 Math.random**：同一时刻永远同一个值，出图才可复现
    const amount = MENU_SCENE.drift;
    if (amount > 0) {
      const t = this.time * DRIFT.rateHz;
      const n = (u, v) => ValueNoise2(t * u, v, DRIFT.seed) - 0.5;
      this.camera.rotateX(n(DRIFT.pitch.u, DRIFT.pitch.v) * DRIFT.pitch.gain * amount);
      this.camera.rotateY(n(DRIFT.yaw.u, DRIFT.yaw.v) * DRIFT.yaw.gain * amount);
      this.camera.rotateZ(n(DRIFT.roll.u, DRIFT.roll.v) * DRIFT.roll.gain * amount);
    }

    // 角上那行小字只报地名（ER2 报的是地图名）。note 是写给改坐标的人看的，不上屏。
    if (this.el.shotNote) {
      const phase = this.host.SlicePhase?.();
      const where = shot.titleKey ? T(shot.titleKey) : (shot.title || shot.id);
      this.el.shotNote.textContent = phase
        ? T("menu.shotNote", { label: PhaseText(phase, "label"), where })
        : (shot.titleKey ? T(shot.titleKey) : (shot.title || ""));
    }
  }

  Dispose() {
    this.CancelNavigation();
    this.briefAnimations?.forEach(animation => animation.cancel());
    this.levelGroupAnimation?.cancel();
    this.briefCache.clear();
    this.about.Dispose();
    this.historyCodex.Hide();
    document.removeEventListener("keydown", this.onKey);
    this.root.removeEventListener("keydown", this.onNativeKey);
    window.removeEventListener("resize", this.onResize);
    document.removeEventListener("keydown", this.onTab, true);
    this.root.removeEventListener("pointerdown", this.onClick);
    this.root.textContent = "";
  }
}

export default MainMenu;
