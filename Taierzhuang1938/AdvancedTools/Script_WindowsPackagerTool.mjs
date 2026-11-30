// Windows 打包工具前端控制器（Tool_WindowsPackager.html）。
// 仅依赖零副作用配置模块 ../../scripts/Data_WindowsPackagerProfiles.mjs 与本机预览接口 /__winpack/*。

import {
  BUILD_MODES,
  DEFAULT_ELECTRON_VERSION,
  FindBuiltinProfile,
  FormatCliCommand,
  ValidateAndNormalizePackageConfig,
} from "../../scripts/Data_WindowsPackagerProfiles.mjs";

const API_BASE = "/__winpack";
const POLL_MS = 900;
const PHASE_ORDER = ["stage", "assets", "bundle", "electron", "assemble", "zip"];

const state = {
  ready: false,
  online: false,
  mode: "fast",
  env: null,
  activeJobId: null,
  currentJob: null,
  pollTimer: null,
};
window.WindowsPackagerTool = state;

const $ = (id) => document.getElementById(id);

function FormatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(2)} GiB`;
  return `${(bytes / 1048576).toFixed(1)} MiB`;
}

function FormatTime(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return iso;
  }
}

function ShowBanner(text, tone = "") {
  const el = $("banner");
  if (!text) {
    el.hidden = true;
    el.textContent = "";
    el.className = "wp-banner";
    return;
  }
  el.hidden = false;
  el.textContent = text;
  el.className = `wp-banner${tone ? ` ${tone}` : ""}`;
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
  const payload = ReadFormPayload();
  const checked = ValidateAndNormalizePackageConfig(payload);
  $("cliPreview").textContent = checked.ok
    ? FormatCliCommand(checked.config)
    : `# 配置待修正：${checked.errors.join("；")}`;
}

function RenderModeCards() {
  const container = $("modeCards");
  container.replaceChildren();
  for (const mode of BUILD_MODES) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `wp-modeBtn${state.mode === mode.id ? " on" : ""}`;
    btn.dataset.mode = mode.id;
    btn.setAttribute("role", "radio");
    btn.setAttribute("aria-checked", String(state.mode === mode.id));

    const title = document.createElement("div");
    title.className = "wp-modeTitle";
    const name = document.createElement("span");
    name.textContent = mode.label;
    const tag = document.createElement("span");
    tag.className = "wp-modeTag";
    tag.textContent = mode.id === "fast" ? "FAST" : "RELEASE";
    title.append(name, tag);

    const hint = document.createElement("div");
    hint.className = "wp-modeHint";
    hint.textContent = mode.hint;

    btn.append(title, hint);
    btn.addEventListener("click", () => {
      state.mode = mode.id;
      if (mode.id === "release") {
        $("sourceModeSelect").value = "git-head";
        $("stripDevToolsCheck").checked = true;
      } else {
        $("sourceModeSelect").value = "worktree";
      }
      RenderModeCards();
      UpdateCliPreview();
    });
    container.append(btn);
  }
}

function RenderEnvBadges(env) {
  const box = $("envBadges");
  box.replaceChildren();
  if (!env) {
    const b = document.createElement("span");
    b.className = "wp-badge warn";
    b.textContent = "仅配置预览（需通过本地预览服启动）";
    box.append(b);
    return;
  }
  const Add = (text, tone = "") => {
    const s = document.createElement("span");
    s.className = `wp-badge${tone ? ` ${tone}` : ""}`;
    s.textContent = text;
    box.append(s);
  };
  Add(`Git ${env.gitRevision || "local"}`);
  const eReady = env.electronCache?.unpackedReady || env.electronCache?.zipCached;
  Add(`Electron v${env.electronVersion} ${eReady ? "已缓存" : "首次自动下载"}`, eReady ? "good" : "warn");
  const depsOk = env.dependencies?.esbuild && env.dependencies?.sharp;
  Add(depsOk ? "esbuild / sharp 就绪" : "依赖缺失", depsOk ? "good" : "bad");
  if (env.gpuCache?.entries > 0) Add(`GPU 纹理缓存 ${env.gpuCache.entries} 项`, "good");
  if (!$("outputDirInput").placeholder.includes(env.defaultOutputDir)) {
    $("outputDirInput").placeholder = `默认：${env.defaultOutputDir}`;
  }
}

function RenderJob(job) {
  state.currentJob = job || null;
  const running = job?.state === "running";
  $("buildBtn").disabled = running || !state.online;
  $("prewarmBtn").disabled = running || !state.online;
  $("cancelBtn").hidden = !running;

  const stateMap = { running: "打包进行中", succeeded: "已完成", failed: "失败", cancelled: "已取消" };
  $("jobStateLabel").textContent = job ? `${stateMap[job.state] || job.state}${job.kind === "verify" ? " · 冒烟验收" : job.kind === "electron-cache" ? " · Electron 缓存" : ""}` : "空闲";

  const pct = job ? Math.max(0, Math.min(100, Number(job.percent) || 0)) : 0;
  const fill = $("progressFill");
  fill.style.width = `${pct}%`;
  fill.className = `wp-progressFill${job?.state === "succeeded" ? " done" : job?.state === "failed" ? " fail" : ""}`;
  $("progressPct").textContent = `${pct}%`;
  $("progressMessage").textContent = job?.message || "就绪，点击左侧「一键打包 Windows 包体」开始构建。";

  const phaseKey = job?.phase === "verify" ? "zip" : job?.phase;
  const activeIdx = PHASE_ORDER.indexOf(phaseKey);
  for (const stepEl of $("stageSteps").querySelectorAll(".wp-step")) {
    const idx = PHASE_ORDER.indexOf(stepEl.dataset.phase);
    stepEl.className = "wp-step";
    if (!job || job.kind !== "build") continue;
    if (job.state === "succeeded") stepEl.classList.add("done");
    else if (job.state === "failed" && idx === activeIdx) stepEl.classList.add("fail");
    else if (idx >= 0 && activeIdx >= 0) {
      if (idx < activeIdx) stepEl.classList.add("done");
      else if (idx === activeIdx) stepEl.classList.add("active");
    }
  }

  const logBox = $("logBox");
  logBox.replaceChildren();
  const logs = job?.logs || [];
  if (!logs.length) {
    const line = document.createElement("div");
    line.textContent = "等待构建输出…";
    line.style.color = "var(--text-3)";
    logBox.append(line);
  } else {
    for (const entry of logs) {
      const line = document.createElement("div");
      if (entry.level === "warn" || entry.level === "error") line.className = entry.level;
      const t = entry.at ? entry.at.slice(11, 19) : "";
      line.textContent = `[${t}] ${entry.text}`;
      logBox.append(line);
    }
    logBox.scrollTop = logBox.scrollHeight;
  }
}

async function PostJson(endpoint, body = {}) {
  const response = await fetch(`${API_BASE}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({ ok: false, error: `HTTP ${response.status}` }));
  if (!response.ok || !data.ok) {
    throw new Error(data.error || `请求失败（HTTP ${response.status}）`);
  }
  return data;
}

function RenderBuilds(builds = []) {
  const list = $("buildsList");
  list.replaceChildren();
  $("buildsCount").textContent = `${builds.length} 个包体`;
  if (!builds.length) {
    const p = document.createElement("p");
    p.className = "wp-empty";
    p.textContent = "暂无已打包记录，点击左侧「一键打包 Windows 包体」即可生成。";
    list.append(p);
    return;
  }

  for (const item of builds) {
    const card = document.createElement("article");
    card.className = "wp-buildItem";

    const top = document.createElement("div");
    top.className = "wp-buildTop";
    const name = document.createElement("span");
    name.className = "wp-buildName mono";
    name.textContent = item.folderName || item.buildId;

    const badges = document.createElement("div");
    badges.className = "wp-badges";
    const modeBadge = document.createElement("span");
    modeBadge.className = `wp-badge ${item.mode === "release" ? "good" : ""}`;
    modeBadge.textContent = item.mode === "release" ? "完整发布" : "快速试玩";
    badges.append(modeBadge);

    if (item.smokeVerified === true) {
      const sb = document.createElement("span");
      sb.className = "wp-badge good";
      sb.textContent = "冒烟通过";
      badges.append(sb);
    } else if (item.smokeVerified === false) {
      const sb = document.createElement("span");
      sb.className = "wp-badge bad";
      sb.textContent = "冒烟未过";
      badges.append(sb);
    }
    if (!item.exists) {
      const mb = document.createElement("span");
      mb.className = "wp-badge warn";
      mb.textContent = "目录已移走";
      badges.append(mb);
    }
    top.append(name, badges);

    const meta = document.createElement("div");
    meta.className = "wp-buildMeta";
    meta.textContent = [
      `v${item.version || "?"}`,
      `目录 ${FormatBytes(item.sizeBytes)}`,
      item.zipSizeBytes ? `ZIP ${FormatBytes(item.zipSizeBytes)}` : "未打 ZIP",
      `耗时 ${item.durationMs ? `${(item.durationMs / 1000).toFixed(1)}s` : "—"}`,
      `提交 ${item.gitRevision || "local"}`,
      FormatTime(item.builtAt),
    ].join(" · ");

    const pathLine = document.createElement("div");
    pathLine.className = "wp-buildPath mono";
    pathLine.textContent = item.exePath || item.packageDir || "";

    const btns = document.createElement("div");
    btns.className = "wp-buildBtns";
    const MakeBtn = (label, onClick, { disabled = false, primary = false } = {}) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = `wp-btn small${primary ? " primary" : ""}`;
      b.textContent = label;
      b.disabled = disabled || !state.online;
      b.addEventListener("click", onClick);
      return b;
    };

    btns.append(
      MakeBtn("启动试玩", async () => {
        try {
          await PostJson("/launch", { buildId: item.buildId, outputDir: item.outputRoot });
          ShowBanner(`已启动：${item.exePath}`, "good");
        } catch (err) {
          ShowBanner(err.message, "bad");
        }
      }, { disabled: !item.exeExists, primary: true }),
      MakeBtn("打开目录", async () => {
        try {
          await PostJson("/open-dir", { buildId: item.buildId, outputDir: item.outputRoot });
        } catch (err) {
          ShowBanner(err.message, "bad");
        }
      }, { disabled: !item.exists }),
      MakeBtn("定位 ZIP", async () => {
        try {
          await PostJson("/open-dir", { buildId: item.buildId, outputDir: item.outputRoot, selectZip: true });
        } catch (err) {
          ShowBanner(err.message, "bad");
        }
      }, { disabled: !item.zipExists }),
      MakeBtn("冒烟验收", async () => {
        try {
          const res = await PostJson("/verify", { buildId: item.buildId, outputDir: item.outputRoot });
          StartPolling(res.job);
        } catch (err) {
          ShowBanner(err.message, "bad");
        }
      }, { disabled: !item.exeExists || state.currentJob?.state === "running" }),
      MakeBtn("复制 CLI", async () => {
        try {
          await navigator.clipboard.writeText(item.cliCommand || "");
          ShowBanner("已复制该包体的等价 CLI 打包命令", "good");
        } catch {
          ShowBanner(item.cliCommand || "无可复制命令");
        }
      }, { disabled: !item.cliCommand })
    );

    card.append(top, meta, pathLine, btns);
    list.append(card);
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
      if (data.job.state === "succeeded") {
        ShowBanner(data.job.message || "任务已完成", "good");
      } else if (data.job.state === "failed") {
        ShowBanner(data.job.error || "任务失败", "bad");
      } else if (data.job.state === "cancelled") {
        ShowBanner("任务已取消", "warn");
      }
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
    if (!data.ok) throw new Error(data.error || "获取状态失败");
    state.online = true;
    state.env = data.env;
    RenderEnvBadges(data.env);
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
    RenderEnvBadges(null);
    RenderBuilds([]);
    RenderJob(null);
    ShowBanner("未连接到本机打包接口（/__winpack/status）。请通过本地预览服打开控制中心，或直接复制下方 CLI 命令在终端运行。", "warn");
  }
}

function DownloadReusableConfig() {
  const checked = ValidateAndNormalizePackageConfig(ReadFormPayload());
  if (!checked.ok) {
    ShowBanner(`配置校验未通过：${checked.errors.join("；")}`, "bad");
    return;
  }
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
  RenderModeCards();
  UpdateCliPreview();

  for (const id of [
    "appNameInput", "exeNameInput", "versionInput", "sourceModeSelect", "windowModeSelect",
    "windowSizeSelect", "stripDevToolsCheck", "createZipCheck", "verifyExeCheck", "portableDataCheck",
    "outputDirInput", "electronVersionInput", "electronZipInput",
  ]) {
    $(id).addEventListener("input", UpdateCliPreview);
    $(id).addEventListener("change", UpdateCliPreview);
  }

  $("buildBtn").addEventListener("click", async () => {
    const payload = ReadFormPayload();
    const checked = ValidateAndNormalizePackageConfig(payload);
    if (!checked.ok) {
      ShowBanner(`请先修正配置：\n${checked.errors.join("\n")}`, "bad");
      return;
    }
    ShowBanner("");
    try {
      const res = await PostJson("/build", payload);
      StartPolling(res.job);
    } catch (err) {
      ShowBanner(err.message, "bad");
    }
  });

  $("cancelBtn").addEventListener("click", async () => {
    if (!state.activeJobId) return;
    try {
      await PostJson(`/jobs/${encodeURIComponent(state.activeJobId)}/cancel`, {});
      ShowBanner("已发送取消请求…", "warn");
    } catch (err) {
      ShowBanner(err.message, "bad");
    }
  });

  $("prewarmBtn").addEventListener("click", async () => {
    ShowBanner("");
    try {
      const res = await PostJson("/download-electron", {
        electronVersion: $("electronVersionInput").value.trim() || DEFAULT_ELECTRON_VERSION,
      });
      StartPolling(res.job);
    } catch (err) {
      ShowBanner(err.message, "bad");
    }
  });

  $("refreshBtn").addEventListener("click", () => RefreshStatus());
  $("copyCliBtn").addEventListener("click", async () => {
    const cmd = $("cliPreview").textContent.trim();
    try {
      await navigator.clipboard.writeText(cmd);
      ShowBanner("已复制 CLI 打包命令到剪贴板", "good");
    } catch {
      ShowBanner("浏览器未开放剪贴板写入，请直接选中下方命令复制");
    }
  });
  $("exportConfigBtn").addEventListener("click", DownloadReusableConfig);

  state.ready = true;
  RefreshStatus();
}

if (typeof document !== "undefined") Init();
