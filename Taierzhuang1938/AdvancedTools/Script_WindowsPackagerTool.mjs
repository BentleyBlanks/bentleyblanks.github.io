// Windows 打包工具前端控制器（Tool_WindowsPackager.html）。
// 仅依赖纯配置模块 ../../scripts/Data_WindowsPackagerProfiles.mjs 与本机预览接口 /__winpack/*。

import {
  DEFAULT_ELECTRON_VERSION,
  FindBuiltinProfile,
  FormatCliCommand,
  ValidateAndNormalizePackageConfig,
} from "../../scripts/Data_WindowsPackagerProfiles.mjs";

const API_BASE = "/__winpack";
const POLL_MS = 900;
const PHASE_ORDER = ["stage", "assets", "bundle", "electron", "assemble", "zip"];

const MODES = [
  { id: "fast", label: "快速试玩", spec: "工作区 · 免重编" },
  { id: "release", label: "正式发布", spec: "HEAD · GPU 压缩" },
];

const state = {
  ready: false,
  online: false,
  mode: "fast",
  env: null,
  activeJobId: null,
  currentJob: null,
  pollTimer: null,
  logOpen: false,
  drawerOpen: false,
};
window.WindowsPackagerTool = state;

const $ = (id) => document.getElementById(id);

function FormatSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GB`;
  return `${(bytes / 1048576).toFixed(0)} MB`;
}

function FormatTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return "";
  }
}

let toastTimer = null;
function ShowToast(text, tone = "", autoHideMs = 0) {
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  const el = $("toast");
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    el.className = "wpToast";
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = `wpToast${tone ? ` ${tone}` : ""}`;
  if (autoHideMs > 0) {
    toastTimer = setTimeout(() => ShowToast(""), autoHideMs);
  }
}

function SetDrawerOpen(open) {
  state.drawerOpen = Boolean(open);
  $("advancedDrawer").hidden = !state.drawerOpen;
  $("drawerBackdrop").hidden = !state.drawerOpen;
  $("advancedToggleBtn").classList.toggle("on", state.drawerOpen);
  $("advancedToggleBtn").setAttribute("aria-expanded", String(state.drawerOpen));
}

function SetLogOpen(open) {
  state.logOpen = Boolean(open);
  $("logBox").hidden = !state.logOpen;
  $("toggleLogBtn").textContent = state.logOpen ? "收起日志" : "日志";
}

function ReadFormPayload() {
  const [width, height] = ($("windowSizeSelect").value || "1280x720").split("x").map(Number);
  const outputDir = $("outputDirInput").value.trim();
  const electronZipPath = $("electronZipInput").value.trim();
  return {
    profileId: "taierzhuang1938",
    mode: state.mode,
    sourceMode: $("sourceModeSelect").value,
    appName: $("appNameInput").value.trim(),
    exeName: $("exeNameInput").value.trim(),
    version: $("versionInput").value.trim(),
    windowMode: $("windowModeSelect").value,
    width: width || 1280,
    height: height || 720,
    stripDevTools: $("stripDevToolsCheck").checked,
    createZip: $("createZipCheck").checked,
    verifyExe: $("verifyExeCheck").checked,
    portableUserData: $("portableDataCheck").checked,
    outputDir: outputDir || undefined,
    electronVersion: $("electronVersionInput").value.trim() || DEFAULT_ELECTRON_VERSION,
    electronZipPath: electronZipPath || undefined,
  };
}

function UpdateCliPreview() {
  const checked = ValidateAndNormalizePackageConfig(ReadFormPayload());
  $("cliPreview").textContent = checked.ok
    ? FormatCliCommand(checked.config)
    : checked.errors.join("\n");
}

function RenderModes() {
  const box = $("modeCards");
  box.replaceChildren();
  for (const mode of MODES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `wpModeBtn${state.mode === mode.id ? " on" : ""}`;
    btn.dataset.mode = mode.id;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(state.mode === mode.id));

    const name = document.createElement("span");
    name.className = "wpModeName";
    name.textContent = mode.label;
    const spec = document.createElement("span");
    spec.className = "wpModeSpec";
    spec.textContent = mode.spec;

    btn.append(name, spec);
    btn.addEventListener("click", () => {
      state.mode = mode.id;
      if (mode.id === "release") {
        $("sourceModeSelect").value = "git-head";
        $("stripDevToolsCheck").checked = true;
      } else {
        $("sourceModeSelect").value = "worktree";
      }
      RenderModes();
      UpdateCliPreview();
    });
    box.append(btn);
  }
}

function RenderEnv(env) {
  const box = $("envStatus");
  box.replaceChildren();
  const Add = (text, tone = "") => {
    const item = document.createElement("span");
    item.className = "wpStatusItem";
    const dot = document.createElement("span");
    dot.className = `wpDot${tone ? ` ${tone}` : ""}`;
    const label = document.createElement("span");
    label.textContent = text;
    item.append(dot, label);
    box.append(item);
  };
  if (!env) {
    Add("未连接本地服务", "warn");
    $("gitRevText").textContent = "";
    return;
  }
  const eReady = env.electronCache?.unpackedReady || env.electronCache?.zipCached;
  Add(`Electron ${env.electronVersion}`, eReady ? "ok" : "warn");
  const depsOk = env.dependencies?.esbuild && env.dependencies?.sharp;
  if (!depsOk) Add("依赖缺失", "bad");
  $("gitRevText").textContent = env.gitRevision ? `#${env.gitRevision}` : "";
  if (env.defaultOutputDir) {
    $("outputDirInput").placeholder = env.defaultOutputDir;
  }
}

function RenderJob(job) {
  state.currentJob = job || null;
  const running = job?.state === "running";
  $("buildBtn").hidden = running;
  $("buildBtn").disabled = !state.online;
  $("cancelBtn").hidden = !running;
  $("prewarmBtn").disabled = running || !state.online;

  const area = $("progressArea");
  if (!job) {
    area.hidden = true;
    return;
  }
  area.hidden = false;

  const pct = Math.max(0, Math.min(100, Number(job.percent) || 0));
  const fill = $("progressFill");
  fill.style.width = `${pct}%`;
  fill.className = `wpFill${job.state === "succeeded" ? " ok" : job.state === "failed" ? " bad" : ""}`;
  $("progressPct").textContent = `${pct}%`;
  $("progressMessage").textContent = job.message || "";

  const phaseKey = job.phase === "verify" ? "zip" : job.phase;
  const activeIdx = PHASE_ORDER.indexOf(phaseKey);
  for (const el of $("stageSteps").querySelectorAll(".wpPhase")) {
    const idx = PHASE_ORDER.indexOf(el.dataset.phase);
    el.className = "wpPhase";
    if (job.kind !== "build") continue;
    if (job.state === "succeeded") el.classList.add("done");
    else if (job.state === "failed" && idx === activeIdx) el.classList.add("fail");
    else if (idx >= 0 && activeIdx >= 0) {
      if (idx < activeIdx) el.classList.add("done");
      else if (idx === activeIdx) el.classList.add("active");
    }
  }

  if (job.state === "failed" && !state.logOpen) SetLogOpen(true);

  const logBox = $("logBox");
  logBox.replaceChildren();
  for (const entry of job.logs || []) {
    const line = document.createElement("div");
    if (entry.level === "warn" || entry.level === "error") line.className = entry.level;
    const t = entry.at ? entry.at.slice(11, 19) : "";
    line.textContent = `[${t}] ${entry.text}`;
    logBox.append(line);
  }
  logBox.scrollTop = logBox.scrollHeight;
}

async function PostJson(endpoint, body = {}) {
  const res = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({ ok: false, error: `HTTP ${res.status}` }));
  if (!res.ok || !data.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function RenderBuilds(builds = []) {
  const list = $("buildsList");
  list.replaceChildren();
  $("buildsCount").textContent = String(builds.length);
  if (!builds.length) {
    const empty = document.createElement("div");
    empty.className = "wpEmpty";
    empty.textContent = "暂无包体";
    list.append(empty);
    return;
  }

  for (const item of builds) {
    const row = document.createElement("article");
    row.className = "wpBuildRow";

    const info = document.createElement("div");
    info.className = "wpBuildInfo";

    const main = document.createElement("div");
    main.className = "wpBuildMain";

    const ver = document.createElement("span");
    ver.className = "wpBuildVer";
    ver.textContent = `v${item.version || "0.1.0"}`;

    const mode = document.createElement("span");
    mode.className = `wpBuildMode${item.mode === "release" ? " release" : ""}`;
    mode.textContent = item.mode === "release" ? "正式发布" : "快速试玩";

    const stats = document.createElement("span");
    stats.className = "wpBuildStats mono";
    stats.textContent = [
      FormatSize(item.sizeBytes),
      item.zipSizeBytes ? `ZIP ${FormatSize(item.zipSizeBytes)}` : "",
      FormatTime(item.builtAt),
    ].filter(Boolean).join(" · ");

    main.append(ver, mode);
    if (item.smokeVerified === true) {
      const dot = document.createElement("span");
      dot.className = "wpDot ok";
      dot.title = "冒烟通过";
      main.append(dot);
    } else if (item.smokeVerified === false) {
      const dot = document.createElement("span");
      dot.className = "wpDot bad";
      dot.title = "冒烟未过";
      main.append(dot);
    }
    main.append(stats);

    const sub = document.createElement("div");
    sub.className = "wpBuildSub mono";
    sub.textContent = item.folderName || item.buildId;
    sub.title = item.exePath || item.packageDir || "";

    info.append(main, sub);

    const ops = document.createElement("div");
    ops.className = "wpBuildOps";
    const Btn = (label, fn, { disabled = false, primary = false } = {}) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `wpOpBtn${primary ? " primary" : ""}`;
      b.textContent = label;
      b.disabled = disabled || !state.online;
      b.addEventListener("click", fn);
      return b;
    };

    ops.append(
      Btn("启动", async () => {
        try {
          await PostJson("/launch", { buildId: item.buildId, outputDir: item.outputRoot });
          ShowToast(`已启动 ${item.exeName}.exe`, "ok", 3000);
        } catch (err) { ShowToast(err.message, "bad"); }
      }, { disabled: !item.exeExists, primary: true }),
      Btn("目录", async () => {
        try {
          await PostJson("/open-dir", { buildId: item.buildId, outputDir: item.outputRoot });
        } catch (err) { ShowToast(err.message, "bad"); }
      }, { disabled: !item.exists }),
      Btn("ZIP", async () => {
        try {
          await PostJson("/open-dir", { buildId: item.buildId, outputDir: item.outputRoot, selectZip: true });
        } catch (err) { ShowToast(err.message, "bad"); }
      }, { disabled: !item.zipExists }),
      Btn("验收", async () => {
        try {
          const res = await PostJson("/verify", { buildId: item.buildId, outputDir: item.outputRoot });
          StartPolling(res.job);
        } catch (err) { ShowToast(err.message, "bad"); }
      }, { disabled: !item.exeExists || state.currentJob?.state === "running" })
    );

    row.append(info, ops);
    list.append(row);
  }
}

function StopPolling() {
  if (state.pollTimer) {
    clearTimeout(state.pollTimer);
    state.pollTimer = null;
  }
}

async function PollJobOnce(jobId) {
  try {
    const res = await fetch(`${API_BASE}/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (!data.ok || !data.job) return;
    RenderJob(data.job);
    if (data.job.state === "running") {
      state.pollTimer = setTimeout(() => PollJobOnce(jobId), POLL_MS);
    } else {
      state.activeJobId = null;
      if (data.job.state === "succeeded") ShowToast(data.job.message || "完成", "ok", 5000);
      else if (data.job.state === "failed") ShowToast(data.job.error || "失败", "bad");
      else if (data.job.state === "cancelled") ShowToast("已取消", "warn", 3000);
      await RefreshStatus({ keepJob: true });
    }
  } catch {
    state.pollTimer = setTimeout(() => PollJobOnce(jobId), POLL_MS * 2);
  }
}

function StartPolling(job) {
  StopPolling();
  if (!job) return;
  state.activeJobId = job.id;
  RenderJob(job);
  if (job.state === "running") {
    state.pollTimer = setTimeout(() => PollJobOnce(job.id), POLL_MS);
  }
}

async function RefreshStatus({ keepJob = false } = {}) {
  const outDir = $("outputDirInput").value.trim();
  const ver = $("electronVersionInput").value.trim() || DEFAULT_ELECTRON_VERSION;
  const qs = new URLSearchParams({ electronVersion: ver });
  if (outDir) qs.set("outputDir", outDir);

  try {
    const res = await fetch(`${API_BASE}/status?${qs.toString()}`, { cache: "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data.ok) throw new Error(data.error || "状态读取失败");
    state.online = true;
    state.env = data.env;
    RenderEnv(data.env);
    RenderBuilds(data.env?.recentBuilds || []);
    if (data.activeJob) {
      StartPolling(data.activeJob);
    } else if (!keepJob) {
      RenderJob(state.currentJob);
    } else {
      $("buildBtn").disabled = false;
      $("prewarmBtn").disabled = false;
    }
  } catch {
    state.online = false;
    state.env = null;
    RenderEnv(null);
    RenderBuilds([]);
    RenderJob(null);
    ShowToast("请通过本地控制中心预览服打开本页以执行打包。", "warn");
  }
}

function DownloadConfigJson() {
  const checked = ValidateAndNormalizePackageConfig(ReadFormPayload());
  if (!checked.ok) { ShowToast(checked.errors.join("；"), "bad"); return; }
  const blob = new Blob([JSON.stringify(checked.config, null, 2) + "\n"], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${checked.config.exeName || "Game"}.winpack.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function Init() {
  const profile = FindBuiltinProfile("taierzhuang1938");
  if (profile) {
    $("appNameInput").value = profile.appName;
    $("exeNameInput").value = profile.exeName;
    $("versionInput").value = profile.version;
  }
  RenderModes();
  UpdateCliPreview();

  for (const id of [
    "appNameInput", "exeNameInput", "versionInput", "sourceModeSelect", "windowModeSelect",
    "windowSizeSelect", "stripDevToolsCheck", "createZipCheck", "verifyExeCheck", "portableDataCheck",
    "outputDirInput", "electronVersionInput", "electronZipInput",
  ]) {
    $(id).addEventListener("input", UpdateCliPreview);
    $(id).addEventListener("change", UpdateCliPreview);
  }

  $("advancedToggleBtn").addEventListener("click", () => SetDrawerOpen(!state.drawerOpen));
  $("drawerCloseBtn").addEventListener("click", () => SetDrawerOpen(false));
  $("drawerBackdrop").addEventListener("click", () => SetDrawerOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.drawerOpen) SetDrawerOpen(false);
  });

  $("toggleLogBtn").addEventListener("click", () => SetLogOpen(!state.logOpen));

  $("buildBtn").addEventListener("click", async () => {
    const payload = ReadFormPayload();
    const checked = ValidateAndNormalizePackageConfig(payload);
    if (!checked.ok) {
      ShowToast(checked.errors.join("；"), "bad");
      return;
    }
    ShowToast("");
    try {
      const res = await PostJson("/build", payload);
      StartPolling(res.job);
    } catch (err) {
      ShowToast(err.message, "bad");
    }
  });

  $("cancelBtn").addEventListener("click", async () => {
    if (!state.activeJobId) return;
    try {
      await PostJson(`/jobs/${encodeURIComponent(state.activeJobId)}/cancel`, {});
      ShowToast("正在取消…", "warn", 3000);
    } catch (err) {
      ShowToast(err.message, "bad");
    }
  });

  $("prewarmBtn").addEventListener("click", async () => {
    SetDrawerOpen(false);
    ShowToast("");
    try {
      const res = await PostJson("/download-electron", {
        electronVersion: $("electronVersionInput").value.trim() || DEFAULT_ELECTRON_VERSION,
      });
      StartPolling(res.job);
    } catch (err) {
      ShowToast(err.message, "bad");
    }
  });

  $("refreshBtn").addEventListener("click", () => RefreshStatus());
  $("copyCliBtn").addEventListener("click", async () => {
    const cmd = $("cliPreview").textContent.trim();
    try {
      await navigator.clipboard.writeText(cmd);
      ShowToast("已复制 CLI 命令", "ok", 2500);
    } catch {
      ShowToast("请手动选中命令复制", "warn", 2500);
    }
  });
  $("exportConfigBtn").addEventListener("click", DownloadConfigJson);

  state.ready = true;
  RefreshStatus();
}

if (typeof document !== "undefined") Init();
