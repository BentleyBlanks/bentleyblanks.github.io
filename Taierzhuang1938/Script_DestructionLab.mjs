// 村庄破坏测试场左侧控制面板（?destruction=1）。
// 视觉口径与游戏主菜单 / 设置页 / ShellImpactLab 统一（World at War 2008 指挥室风格：
// 深炭橄榄底、象牙字、橄榄细线、克制旧金左强调条、横向选择条 .siRow、衬线标题、直角控件）。
// 零硬编码玩家可见中文（全走 T("range.destruction.*")）；阻止鼠标/按键透传进射击，
// Alt 交还主循环释放指针锁，Esc 交还暂停菜单（打开暂停菜单时自动隐藏）。
import { T } from "./Script_Text.mjs";
import { DESTRUCTION_ORDNANCE } from "./Data_DestructionRange.mjs";

const ORDNANCE_LABEL_KEYS = Object.freeze({
  Shell50: "range.destruction.ord50",
  Shell57: "range.destruction.ord57",
  Shell82: "range.destruction.ord82",
  Shell105: "range.destruction.ord105",
  Bomb50kg: "range.destruction.ordBomb",
});

export class DestructionLab {
  constructor(host) {
    this.host = host;
    this.selectedOrdnance = "Shell82";
    document.body.classList.add("shellImpactActive", "destructionLabActive");
    this.root = document.createElement("section");
    this.root.className = "shellImpactLab destructionLab";
    this.root.setAttribute("aria-label", T("range.destruction.aria"));

    const ordnanceRows = DESTRUCTION_ORDNANCE.map((spec) => {
      const labelKey = ORDNANCE_LABEL_KEYS[spec.id] || "range.destruction.ord82";
      return `<button type="button" class="siRow drOrd" data-ord="${spec.id}">
        <span class="siName">${T(labelKey)}</span>
        <span class="siMeta">${spec.radiusM.toFixed(1)} m</span>
      </button>`;
    }).join("");

    this.root.innerHTML = `
      <div class="siHead">
        <b>${T("range.destruction.title")}</b>
        <span>${T("range.destruction.subtitle")}</span>
        <button type="button" class="siCollapse" aria-expanded="true">${T("range.destruction.collapse")}</button>
      </div>
      <div class="siBody">
        <h3>${T("range.destruction.group.loadout")}</h3>
        <div class="siList siGrid drLoadouts">
          <button type="button" class="siRow drLoadout" data-loadout="rifle"><span class="siName">${T("range.destruction.loadoutRifle")}</span></button>
          <button type="button" class="siRow drLoadout" data-loadout="mg"><span class="siName">${T("range.destruction.loadoutMg")}</span></button>
          <button type="button" class="siRow drLoadout" data-loadout="grenade"><span class="siName">${T("range.destruction.loadoutGrenade")}</span></button>
          <button type="button" class="siRow drLoadout" data-loadout="bundle"><span class="siName">${T("range.destruction.loadoutBundle")}</span></button>
        </div>

        <h3>${T("range.destruction.group.ordnance")}</h3>
        <div class="siList drOrdnanceList">${ordnanceRows}</div>
        <div class="siButtons drActionRow">
          <button type="button" class="siBtn drBarrage">${T("range.destruction.btnBarrage")}</button>
          <button type="button" class="siBtn drCollapseEast">${T("range.destruction.btnCollapseEast")}</button>
        </div>

        <h3>${T("range.destruction.group.rules")}</h3>
        <button type="button" class="siSwitch drStubs" role="switch" aria-checked="true">${T("range.destruction.switchStubs")}</button>
        <button type="button" class="siSwitch drSkeleton" role="switch" aria-checked="false">${T("range.destruction.switchSkeleton")}</button>
        <button type="button" class="siSwitch drNavDirty" role="switch" aria-checked="false">${T("range.destruction.switchNavDirty")}</button>
        <div class="siButtons drActionRow">
          <button type="button" class="siBtn drUnlockTemple">${T("range.destruction.btnUnlockTemple")}</button>
          <button type="button" class="siBtn drReset">${T("range.destruction.btnReset")}</button>
        </div>

        <h3>${T("range.destruction.group.ai")}</h3>
        <div class="siButtons drActionRow">
          <button type="button" class="siBtn drSpawnSquad">${T("range.destruction.btnSpawnSquad")}</button>
          <button type="button" class="siBtn drClearSquad">${T("range.destruction.btnClearSquad")}</button>
        </div>

        <h3>${T("range.destruction.group.readout")}</h3>
        <div class="siRead drRead"></div>
      </div>`;
    document.body.append(this.root);

    const Bind = (sel, fn) => {
      for (const el of this.root.querySelectorAll(sel)) {
        el.onclick = (event) => {
          fn(el);
          event.currentTarget.blur();
          this.host.host?.Focus?.();
        };
      }
    };
    Bind(".drLoadout", (el) => this.host.SelectLoadout(el.dataset.loadout));
    Bind(".drOrd", (el) => {
      this.selectedOrdnance = el.dataset.ord;
      this.host.FireOrdnance(el.dataset.ord);
    });
    Bind(".drBarrage", () => this.host.StartBarrage());
    Bind(".drCollapseEast", () => this.host.CollapseBuilding("EastCourtyard"));
    Bind(".drStubs", () => this.host.ToggleKeepStubs());
    Bind(".drSkeleton", () => this.host.ToggleSkeleton());
    Bind(".drNavDirty", () => this.host.ToggleNavDirty());
    Bind(".drUnlockTemple", () => this.host.UnlockStoryTemple());
    Bind(".drReset", () => this.host.Reset());
    Bind(".drSpawnSquad", () => this.host.SpawnSquad());
    Bind(".drClearSquad", () => this.host.ClearSquad());

    const collapse = this.root.querySelector(".siCollapse");
    collapse.onclick = (event) => {
      const hidden = this.root.classList.toggle("collapsed");
      collapse.textContent = hidden ? T("range.destruction.expand") : T("range.destruction.collapse");
      collapse.setAttribute("aria-expanded", String(!hidden));
      event.currentTarget.blur();
    };

    for (const type of ["mousedown", "mouseup", "click", "wheel"]) {
      this.root.addEventListener(type, (e) => e.stopPropagation());
    }
    this._onKey = (e) => {
      if (e.code === "AltLeft" || e.code === "AltRight") {
        if (e.type === "keyup") document.activeElement?.blur();
        return;
      }
      if (e.code !== "Escape") e.stopPropagation();
    };
    this.root.addEventListener("keydown", this._onKey);
    this.root.addEventListener("keyup", this._onKey);

    this.Sync();
  }

  Sync() {
    if (!this.root) return;
    const st = this.host.State();
    const d = st.destruction;
    for (const btn of this.root.querySelectorAll(".drLoadout")) {
      const on = btn.dataset.loadout === st.activeLoadout;
      btn.classList.toggle("selected", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    for (const btn of this.root.querySelectorAll(".drOrd")) {
      const on = btn.dataset.ord === this.selectedOrdnance;
      btn.classList.toggle("selected", on);
      btn.setAttribute("aria-pressed", String(on));
    }
    const setSw = (sel, on) => {
      const el = this.root.querySelector(sel);
      if (!el) return;
      el.setAttribute("aria-checked", String(!!on));
    };
    setSw(".drStubs", d?.keepStubs);
    setSw(".drSkeleton", d?.runtime?.debugOverlay?.skeleton);
    setSw(".drNavDirty", d?.runtime?.debugOverlay?.navDirty);
    const unlockBtn = this.root.querySelector(".drUnlockTemple");
    if (unlockBtn) unlockBtn.classList.toggle("active", !!st.templeUnlocked);

    const read = this.root.querySelector(".drRead");
    if (read && d) {
      const nav = d.runtime.lastNavRefresh;
      const navLine = nav
        ? T("range.destruction.readNav", { ms: nav.ms.toFixed(2), cells: nav.cells })
        : T("range.destruction.readNavIdle");
      const text = [
        T("range.destruction.readBuildings", {
          intact: d.buildings.intact,
          damaged: d.buildings.damaged,
          warn: d.buildings.warning,
          collapsed: d.buildings.collapsed,
        }),
        T("range.destruction.readClusters", {
          broken: d.clusters.broken,
          total: d.clusters.total,
          promoted: d.pieces.promoted,
        }),
        T("range.destruction.readDebris", {
          active: d.runtime.activeDebris,
          max: d.runtime.maxActiveDebris,
          frozen: d.runtime.frozenRubble,
        }),
        navLine,
        T("range.destruction.readSquad", {
          defenders: st.squad.defendersAlive,
          flankers: st.squad.flankersAlive,
          covers: st.coversCount,
        }),
      ].join("\n");
      if (read.textContent !== text) read.textContent = text;
    }
  }

  Dispose() {
    this.root?.remove();
    this.root = null;
    document.body.classList.remove("shellImpactActive", "destructionLabActive");
  }
}
