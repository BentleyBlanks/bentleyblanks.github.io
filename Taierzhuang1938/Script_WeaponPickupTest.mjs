// 拾枪（单主武器槽）真浏览器回归：靶场（?range=1）里走真键位链。
//
// 口径（2026-09-29 单击 F；2026-12-01 用户改口径：限持一把主武器）：
//   · 数字键 1 主武器 / 2 大刀 / 3 投掷物（取消 2 号第二支长枪槽，SlotKey("secondary") === null）；
//   · 地上的枪**单击 F** 就拾起 / 换上（不再按住，没有进度环），提示「[F] 拾起 / 换上 …」带那把枪的剪影；
//   · 主武器槽空着时拾起进主武器并直接端在手上；
//   · 已有主武器时换掉主武器，旧枪带着剩余弹仓与备弹留在原地，走回去还能换回来；
//     手里是大刀时同样换掉主武器；
//   · 刺刀跟着主武器走；同型的枪只补给主武器槽的弹药（同样单击）；
//   · 按住 F 不放（键盘自动重复）只算按下那一次，不会把刚换下的枪又换回来；
//   · 换弹中按 2 拔大刀可取消换弹并退回弹药。
//
// 输入全走 Debug.Key（键位表 → OnAction → InteractSystem），不直调 PickUpWeapon / SwitchSlot。
// 采样在同一个 page.evaluate 里同步跑完（rAF 不许插队）。
// --shot：把「换上」提示那一帧拍到系统临时目录，给人看提示与剪影。

import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LaunchBrowser } from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import { ServeRoot } from "./Script_DevServer.mjs";
import { WEAPONS } from "./Data_Weapons.mjs";

const projectDir = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(projectDir, "..");
const server = await ServeRoot(rootDir, 0);
const port = server.address().port;
const browser = await LaunchBrowser();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("pageerror", (error) => errors.push(String(error)));
page.on("console", (message) => {
  if (message.type() !== "error") return;
  const url = message.location()?.url || "";
  if (/fonts\.(googleapis|gstatic)\.com/.test(url) || /ERR_BLOCKED_BY_CLIENT/.test(message.text())) return;
  errors.push(message.text());
});
await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort("blockedbyclient"));

let failed = 0;
function Check(label, ok, detail = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail ? `\n     ${detail}` : ""}`);
}

try {
  await page.goto(`http://127.0.0.1:${port}/Taierzhuang1938/?shot=1&manual=1&range=1&quality=low&scale=small`,
    { waitUntil: "load", timeout: 120000 });
  await page.waitForFunction(() => window.Taierzhuang?.state?.ready, null, { timeout: 180000 });

  const result = await page.evaluate(() => {
    const T = window.Taierzhuang;
    const D = T.Debug;
    const out = {};
    T.StepFrames(20);
    T.player.debug.invincible = true;
    const spot = { x: T.player.position.x, z: T.player.position.z };
    T.player.yaw = 0;                            // yaw 0 = 面朝 -Z
    T.player.pitch = -0.6;
    T.StepFrames(10);
    const Snap = () => ({ ...D.Slots(), viewmodel: T.viewmodel.weaponId, ground: D.Interact().groundWeapons });
    const Prompts = () => D.Prompts();
    const RingOn = () => document.querySelector(".hudInteractRing")?.classList.contains("on") || false;
    const Idle = (frames = 90) => T.StepFrames(frames);
    const Ahead = (m) => ({ x: spot.x, z: spot.z - m });

    // --- 0) 开局：1 汉阳造 / 2 大刀 / 3 投掷物（无副武器槽） ----------------
    T.state.ammo = 3; T.state.clips = 4;
    out.start = Snap();
    out.secondaryKey = D.SlotKey("secondary");

    // --- 1) 空主武器槽：「拾起」+ 剪影；单击 F 当场拾起，没有进度环 ----------
    D.Key(D.SlotKey("melee")); T.StepFrames(4);
    T.state.slots.primary = null;
    T.state.mags.primary = { ammo: 0, clips: 0 };
    D.DropWeapon("Type38", { ...Ahead(1.1), yaw: Math.PI / 2, ammo: 4 });
    T.StepFrames(8);
    out.takePrompt = Prompts().find((p) => p.kind === "pickup") || null;
    out.takeQuery = D.Interact();
    out.takeRow = (() => {
      const row = document.querySelector(".hudAction.pickup");
      return row && { key: row.querySelector("kbd")?.textContent, text: row.querySelector(".actionText")?.textContent };
    })();
    D.Key("KeyF", true); T.StepFrames(1);
    out.takeOnPress = { ...Snap(), ring: RingOn(), view: T.interact.View() };
    D.Key("KeyF", false); T.StepFrames(2);
    out.afterTake = Snap();
    out.takeRing = { ring: RingOn(), view: T.interact.View() };

    // --- 2) 1 / 2 / 3 真键位切换 --------------------------------------------
    D.Key(D.SlotKey("melee")); T.StepFrames(4);
    out.key2 = Snap();
    D.Key(D.SlotKey("throwable")); T.StepFrames(4);
    out.key3 = Snap();
    D.Key(D.SlotKey("primary")); T.StepFrames(4);
    out.key1 = Snap();

    // --- 3) 刺刀跟着主武器走：装上后切大刀再切回仍在 ------------------------
    D.Key("KeyX"); Idle(90);
    out.bayonetOnPrimary = Snap().bayonetFixed;
    D.Key(D.SlotKey("melee")); T.StepFrames(4);
    D.Key(D.SlotKey("primary")); T.StepFrames(4);
    out.bayonetBackOnPrimary = Snap().bayonetFixed;

    // --- 4) 已有主武器：「换上」换掉主武器，旧枪带着剩余弹药留在原地 --------
    T.state.ammo = 2;
    const lmg = D.DropWeapon("Type11", { ...Ahead(1.0), yaw: Math.PI / 2, ammo: 30 });
    T.StepFrames(8);
    out.swapPrompt = Prompts().find((p) => p.kind === "pickup") || null;
    out.swapPromptRow = (() => {
      const row = document.querySelector(".hudAction.pickup");
      return row && { key: row.querySelector("kbd")?.textContent, text: row.querySelector(".actionText")?.textContent,
        icon: row.querySelector("img.actionWeapon")?.getAttribute("src") || null };
    })();
    out.lmgId = lmg;
    out.beforeSwap = { ...Snap(), ring: RingOn() };
    window.__pickupShotReady = true;
    return out;
  });

  if (process.argv.includes("--shot")) {
    await page.evaluate(() => window.Taierzhuang.StepFrames(1, 1 / 60, true));
    const shot = path.join(os.tmpdir(), "TaierzhuangWeaponPickupSwapPrompt.png");
    await page.screenshot({ path: shot, timeout: 90000 });
    console.log(`shot: ${shot}`);
  }

  const rest = await page.evaluate(() => {
    const T = window.Taierzhuang;
    const D = T.Debug;
    const out = {};
    const Snap = () => ({ ...D.Slots(), viewmodel: T.viewmodel.weaponId, ground: D.Interact().groundWeapons });
    const TapF = () => { D.Key("KeyF", true); T.StepFrames(1); D.Key("KeyF", false); T.StepFrames(2); };
    const RingOn = () => document.querySelector(".hudInteractRing")?.classList.contains("on") || false;

    // 接着第 4 步：按下 F 那一帧就换好；自动重复 keydown 不会把刚换下的枪再换回来。
    D.Key("KeyF", true); T.StepFrames(1);
    out.swapOnPress = { ...Snap(), ring: RingOn(), view: T.interact.View() };
    D.Key("KeyF", true); D.Key("KeyF", true);
    T.StepFrames(40);
    D.Key("KeyF", false); T.StepFrames(2);
    out.afterSwap = Snap();
    out.afterSwapRing = RingOn();

    // --- 5) 手里是大刀时看地上的枪：仍提示换上三八式，换掉背着的主武器 ------
    D.Key(D.SlotKey("melee")); T.StepFrames(4);
    out.meleeBeforeSwapBack = Snap();
    out.swapBackPrompt = D.Prompts().find((p) => p.kind === "pickup") || null;
    TapF();
    out.afterSwapBack = Snap();

    // --- 6) 同型的枪只补弹药（单击），补到主武器槽上 ------------------------
    for (const item of [...T.interact.groundWeapons]) T.interact.RemoveGroundWeapon(item);
    D.Key(D.SlotKey("melee")); T.StepFrames(4);
    out.primaryMagBefore = { ...D.Slots().mags.primary };
    D.DropWeapon("Type38", { x: T.player.position.x, z: T.player.position.z - 1.1, yaw: Math.PI / 2, ammo: 5, clips: 2 });
    T.StepFrames(8);
    out.ammoPrompt = D.Prompts().find((p) => p.kind === "pickup") || null;
    TapF(); T.StepFrames(2);
    out.afterAmmo = Snap();

    // --- 7) 换弹中按 2 拔大刀＝取消换弹：没压完的弹退回去 -------------------
    D.Key(D.SlotKey("primary")); T.StepFrames(4);
    T.StepFrames(90);
    T.state.ammo = 2; T.state.clips = 3;
    D.Key("KeyR"); T.StepFrames(20);
    out.reloadStarted = { action: T.viewmodel.action?.kind || null, ammo: T.state.ammo };
    D.Key(D.SlotKey("melee")); T.StepFrames(2);
    out.reloadCancel = { ...Snap(), action: T.viewmodel.action?.kind || null };
    D.Key(D.SlotKey("primary")); T.StepFrames(4);
    out.reloadCancelBack = Snap();
    return out;
  });

  const r = { ...result, ...rest };
  const typeName = WEAPONS.Type38.name;
  const lmgName = WEAPONS.Type11.name;

  Check("开局：1 汉阳造 / 2 大刀 / 3 投掷物，无副武器槽",
    r.start.slots.primary === "HanYang" && !r.start.slots.secondary && r.start.slots.melee === "Dadao"
      && r.start.order.join() === "primary,melee,throwable" && r.secondaryKey === null,
    JSON.stringify({ start: r.start, secondaryKey: r.secondaryKey }));
  Check("空主武器槽：提示「F · 拾起 三八式」并带剪影 id",
    r.takePrompt?.keys === "F" && r.takePrompt.label === `拾起 ${typeName}` && r.takePrompt.weaponId === "Type38"
      && r.takeRow?.key === "F" && r.takeRow.text === `拾起 ${typeName}`,
    JSON.stringify({ p: r.takePrompt, row: r.takeRow }));
  Check("拾起候选是点按型（gesture: tap），不是按住型",
    r.takeQuery.kind === "pickup" && r.takeQuery.gesture === "tap", JSON.stringify({ kind: r.takeQuery.kind, gesture: r.takeQuery.gesture }));
  Check("单击 F 按下那一帧就拾起，没有进度环", r.takeOnPress.slots.primary === "Type38" && r.takeOnPress.active === "primary"
    && !r.takeOnPress.slots.secondary && r.takeOnPress.ring === false && r.takeOnPress.view === null, JSON.stringify(r.takeOnPress));
  Check("单击 F：三八式进主武器槽并直接端在手上",
    r.afterTake.slots.primary === "Type38" && !r.afterTake.slots.secondary && r.afterTake.active === "primary"
      && r.afterTake.weapon === "Type38" && r.afterTake.viewmodel === "Type38" && r.afterTake.ammo === 4
      && r.afterTake.ground.length === 0 && r.takeRing.ring === false && r.takeRing.view === null,
    JSON.stringify({ a: r.afterTake, ring: r.takeRing }));
  Check("按 2 是大刀", r.key2.active === "melee" && r.key2.weapon === "Dadao", JSON.stringify(r.key2));
  Check("按 3 是投掷物", r.key3.active === "throwable", JSON.stringify(r.key3));
  Check("按 1 切回三八式（4 发）",
    r.key1.active === "primary" && r.key1.weapon === "Type38" && r.key1.ammo === 4, JSON.stringify(r.key1));
  Check("刺刀跟着主武器走：切大刀再切回三八式，刺刀仍在",
    r.bayonetOnPrimary === true && r.bayonetBackOnPrimary === true,
    JSON.stringify({ a: r.bayonetOnPrimary, b: r.bayonetBackOnPrimary }));
  Check("已有主武器：提示变成「F · 换上 十一年式轻机枪」，下面画剪影",
    r.swapPrompt?.keys === "F" && r.swapPrompt.label === `换上 ${lmgName}`
      && r.swapPromptRow?.key === "F" && r.swapPromptRow.text === `换上 ${lmgName}`
      && r.swapPromptRow.icon === "Texture/Hud/Texture_HudWeapon_Type11.png", JSON.stringify({ p: r.swapPrompt, row: r.swapPromptRow }));
  Check("提示条亮着还没按 F：主武器原封不动、没有进度环",
    r.beforeSwap.slots.primary === "Type38" && !r.beforeSwap.slots.secondary && r.beforeSwap.ring === false, JSON.stringify(r.beforeSwap));
  Check("单击 F 按下那一帧就换好，没有进度环",
    r.swapOnPress.slots.primary === "Type11" && !r.swapOnPress.slots.secondary && r.swapOnPress.active === "primary"
      && r.swapOnPress.ring === false && r.swapOnPress.view === null, JSON.stringify(r.swapOnPress));
  Check("换掉主武器三八式，三八式带着剩下 2 发丢在原地；F 按着不放（自动重复）也只换这一次",
    r.afterSwap.slots.primary === "Type11" && !r.afterSwap.slots.secondary && r.afterSwap.active === "primary" && r.afterSwap.weapon === "Type11"
      && r.afterSwap.ground.length === 1 && r.afterSwap.ground[0].weaponId === "Type38" && r.afterSwap.ground[0].ammo === 2
      && r.afterSwapRing === false,
    JSON.stringify(r.afterSwap));
  Check("手里是大刀时仍提示换上三八式",
    r.meleeBeforeSwapBack.active === "melee" && r.meleeBeforeSwapBack.lastGunSlot === "primary"
      && r.swapBackPrompt?.label === `换上 ${typeName}`, JSON.stringify({ s: r.meleeBeforeSwapBack, p: r.swapBackPrompt }));
  Check("拿着大刀换枪：换掉主武器十一年式，三八式回到手上还是 2 发",
    r.afterSwapBack.slots.primary === "Type38" && !r.afterSwapBack.slots.secondary
      && r.afterSwapBack.active === "primary" && r.afterSwapBack.ammo === 2
      && r.afterSwapBack.ground.length === 1 && r.afterSwapBack.ground[0].weaponId === "Type11",
    JSON.stringify(r.afterSwapBack));
  Check("同型的枪也是单击「补充弹药」，不画剪影",
    r.ammoPrompt?.keys === "F" && new RegExp(`补充 ${typeName} 弹药`).test(r.ammoPrompt.label) && !r.ammoPrompt.weaponId,
    JSON.stringify(r.ammoPrompt));
  Check("手里是大刀时也能给背着的主武器补弹：整仓折算桥夹，三八式备弹 +3 个桥夹，手里仍是大刀",
    r.afterAmmo.mags.primary.ammo === r.primaryMagBefore.ammo && r.afterAmmo.mags.primary.clips === r.primaryMagBefore.clips + 3
      && r.afterAmmo.active === "melee" && r.afterAmmo.weapon === "Dadao",
    JSON.stringify({ before: r.primaryMagBefore, after: r.afterAmmo }));
  Check("换弹中按 2：立刻端上大刀，换弹动作取消，三八式还是按 R 之前的 2 发 + 3 个桥夹",
    r.reloadStarted.action === "reload"
      && r.reloadCancel.active === "melee" && r.reloadCancel.viewmodel === "Dadao" && r.reloadCancel.action === null
      && r.reloadCancel.mags.primary.ammo === 2 && r.reloadCancel.mags.primary.clips === 3
      && r.reloadCancelBack.active === "primary" && r.reloadCancelBack.ammo === 2,
    JSON.stringify({ s: r.reloadStarted, c: r.reloadCancel, back: r.reloadCancelBack }));
  Check("无浏览器错误", errors.length === 0, errors.slice(0, 5).join("\n"));
} finally {
  await browser.close();
  server.close();
}
console.log(failed ? `FAIL  拾枪 ${failed} 条未过` : "ok  拾枪：单主武器槽、单击拾取/换枪、旧枪留地、弹仓与刺刀、换弹中拔刀取消换弹");
process.exit(failed ? 1 : 0);
