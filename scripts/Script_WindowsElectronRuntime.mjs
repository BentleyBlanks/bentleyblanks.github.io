// Electron Windows 桌面运行时缓存、校验、解压与游戏宿主壳生成。
//
// 职责边界：
//   1. 从镜像（npmmirror -> GitHub）下载对应版本的 electron-v<ver>-win32-x64.zip，
//      按官方 SHASUMS256.txt 逐字节校验 SHA-256，缓存在 %LOCALAPPDATA%\BlanksTools\WindowsPackager\electron-cache；
//   2. 支持离线传入 --electron-zip / WINDOWS_PACKAGER_ELECTRON_ZIP，便于内网 CI 与单元测试复用；
//   3. 生成独立可运行的 Electron 游戏壳（resources/app/main.cjs、preload.cjs、package.json、build-manifest.json），
//      采用特权自定义协议 app://game.local/ 直接本地流式提供静态资源（支持 Range / WASM / GLB / KTX2 / 持久 localStorage / 零端口占用）。

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DEFAULT_ELECTRON_MIRRORS, DEFAULT_ELECTRON_VERSION } from "./Data_WindowsPackagerProfiles.mjs";

const ExecFile = promisify(execFile);

export function DefaultElectronCacheDir() {
  if (process.env.WINDOWS_PACKAGER_ELECTRON_CACHE) {
    return path.resolve(process.env.WINDOWS_PACKAGER_ELECTRON_CACHE);
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), ".cache");
  return path.join(base, "BlanksTools", "WindowsPackager", "electron-cache");
}

function MirrorList(customMirrors = null) {
  const fromEnv = process.env.ELECTRON_MIRROR ? [process.env.ELECTRON_MIRROR] : [];
  const raw = [...fromEnv, ...(Array.isArray(customMirrors) ? customMirrors : []), ...DEFAULT_ELECTRON_MIRRORS];
  return [...new Set(raw.map((url) => String(url || "").trim().replace(/\/+$/, "") + "/").filter((u) => u.startsWith("http")))];
}

export function ParseShasums(text, filename) {
  const target = String(filename || "").trim();
  for (const line of String(text || "").split(/\r?\n/)) {
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line.trim());
    if (match && match[2].trim() === target) return match[1].toLowerCase();
  }
  return null;
}

export function InspectElectronCache({ version = DEFAULT_ELECTRON_VERSION, arch = "x64", cacheDir = DefaultElectronCacheDir() } = {}) {
  const zipName = `electron-v${version}-win32-${arch}.zip`;
  const versionDir = path.join(path.resolve(cacheDir), `v${version}`);
  const zipPath = path.join(versionDir, zipName);
  const stampPath = path.join(versionDir, `${zipName}.sha256.json`);
  const unpackedDir = path.join(versionDir, `unpacked-win32-${arch}`);
  const exePath = path.join(unpackedDir, "electron.exe");
  const zipCached = fs.existsSync(zipPath) && fs.existsSync(stampPath);
  const unpackedReady = fs.existsSync(exePath);
  let zipBytes = 0;
  try { zipBytes = fs.existsSync(zipPath) ? fs.statSync(zipPath).size : 0; } catch { zipBytes = 0; }
  return {
    version,
    arch,
    cacheDir: path.resolve(cacheDir),
    versionDir,
    zipName,
    zipPath,
    stampPath,
    unpackedDir,
    exePath,
    zipCached,
    unpackedReady,
    zipBytes,
  };
}

async function FetchText(url, signal) {
  const response = await fetch(url, { redirect: "follow", signal });
  if (!response.ok) throw new Error(`HTTP ${response.status} (${url})`);
  return await response.text();
}

async function DownloadFileWithHash(url, destination, { onProgress = null, signal = null } = {}) {
  const response = await fetch(url, { redirect: "follow", signal });
  if (!response.ok || !response.body) {
    throw new Error(`HTTP ${response.status} (${url})`);
  }
  const totalBytes = Number(response.headers.get("content-length")) || 0;
  const partPath = `${destination}.${Date.now()}.part`;
  await fsp.mkdir(path.dirname(destination), { recursive: true });
  const hash = createHash("sha256");
  const out = fs.createWriteStream(partPath);
  let downloadedBytes = 0;
  let lastEmit = 0;
  let lastPct = -1;
  try {
    const reader = response.body.getReader();
    while (true) {
      if (signal?.aborted) throw new Error("已取消 Electron 运行时下载");
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      hash.update(buf);
      downloadedBytes += buf.length;
      if (!out.write(buf)) {
        await new Promise((resolve, reject) => {
          const OnDrain = () => { out.off("error", OnError); resolve(); };
          const OnError = (err) => { out.off("drain", OnDrain); reject(err); };
          out.once("drain", OnDrain);
          out.once("error", OnError);
        });
      }
      const now = Date.now();
      const pct = totalBytes ? Math.floor((downloadedBytes / totalBytes) * 100) : -1;
      if (onProgress && (now - lastEmit >= 1200 || (pct >= 0 && pct >= lastPct + 5) || (totalBytes && downloadedBytes >= totalBytes))) {
        lastEmit = now;
        if (pct >= 0) lastPct = pct;
        onProgress({ downloadedBytes, totalBytes });
      }
    }
    await new Promise((resolve, reject) => {
      const OnFinish = () => { out.off("error", OnError); resolve(); };
      const OnError = (err) => { out.off("finish", OnFinish); reject(err); };
      out.once("finish", OnFinish);
      out.once("error", OnError);
      out.end();
    });
    return { partPath, sha256: hash.digest("hex"), bytes: downloadedBytes };
  } catch (error) {
    out.destroy();
    await fsp.rm(partPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function ExtractZipArchive(zipPath, targetDir) {
  await fsp.mkdir(targetDir, { recursive: true });
  if (process.platform === "win32") {
    try {
      await ExecFile("tar.exe", ["-xf", path.resolve(zipPath), "-C", path.resolve(targetDir)], {
        windowsHide: true,
        timeout: 180000,
      });
      return;
    } catch {
      // 回退到 PowerShell Expand-Archive
      await ExecFile(
        "powershell",
        [
          "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
          "Expand-Archive -LiteralPath $env:WINPACK_ZIP -DestinationPath $env:WINPACK_DEST -Force",
        ],
        {
          env: { ...process.env, WINPACK_ZIP: path.resolve(zipPath), WINPACK_DEST: path.resolve(targetDir) },
          windowsHide: true,
          timeout: 300000,
        }
      );
      return;
    }
  }
  await ExecFile("unzip", ["-oq", path.resolve(zipPath), "-d", path.resolve(targetDir)], { timeout: 180000 });
}

/**
 * 确保目标版本 Electron win32-x64 解压目录就绪（支持自动缓存、校验、镜像回退与离线 zip）。
 */
export async function EnsureElectronRuntime({
  version = DEFAULT_ELECTRON_VERSION,
  arch = "x64",
  cacheDir = DefaultElectronCacheDir(),
  electronZipPath = null,
  mirrors = null,
  onProgress = null,
  signal = null,
} = {}) {
  const emit = (message, extra = {}) => onProgress?.({ phase: "electron", message, ...extra });

  const localOverride = electronZipPath || process.env.WINDOWS_PACKAGER_ELECTRON_ZIP || null;
  if (localOverride) {
    const resolvedZip = path.resolve(localOverride);
    if (!fs.existsSync(resolvedZip)) {
      throw new Error(`指定的离线 Electron 压缩包不存在：${resolvedZip}`);
    }
    const stat = fs.statSync(resolvedZip);
    if (stat.isDirectory()) {
      const exe = path.join(resolvedZip, "electron.exe");
      if (!fs.existsSync(exe)) throw new Error(`指定的 Electron 目录缺少 electron.exe：${resolvedZip}`);
      emit(`使用本地 Electron 运行时目录：${resolvedZip}`);
      return { version, arch, zipPath: null, unpackedDir: resolvedZip, fromCache: true, source: "local-dir" };
    }
    const key = createHash("sha256").update(`${resolvedZip}:${stat.size}:${stat.mtimeMs}`).digest("hex").slice(0, 16);
    const unpackedDir = path.join(path.resolve(cacheDir), "custom", key);
    if (!fs.existsSync(path.join(unpackedDir, "electron.exe"))) {
      emit(`正在解压本地 Electron 压缩包：${path.basename(resolvedZip)}`);
      const staging = `${unpackedDir}.staging-${Date.now()}`;
      await fsp.rm(staging, { recursive: true, force: true });
      try {
        await ExtractZipArchive(resolvedZip, staging);
        if (!fs.existsSync(path.join(staging, "electron.exe"))) {
          throw new Error(`压缩包内未找到 electron.exe：${resolvedZip}`);
        }
        await fsp.mkdir(path.dirname(unpackedDir), { recursive: true });
        await fsp.rm(unpackedDir, { recursive: true, force: true });
        await fsp.rename(staging, unpackedDir);
      } finally {
        await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
      }
    }
    return { version, arch, zipPath: resolvedZip, unpackedDir, fromCache: true, source: "local-zip" };
  }

  const info = InspectElectronCache({ version, arch, cacheDir });
  if (info.unpackedReady) {
    emit(`复用本地 Electron v${version} 缓存（无需下载）`, { percent: 100 });
    return { version, arch, zipPath: info.zipPath, unpackedDir: info.unpackedDir, fromCache: true, source: "cache" };
  }

  if (!info.zipCached) {
    const candidates = MirrorList(mirrors);
    const errors = [];
    let downloaded = false;
    for (const mirrorBase of candidates) {
      if (signal?.aborted) throw new Error("已取消 Electron 运行时下载");
      const base = `${mirrorBase}v${version}/`;
      const shasumUrl = `${base}SHASUMS256.txt`;
      const zipUrl = `${base}${info.zipName}`;
      try {
        emit(`正在校验 Electron v${version} 校验和（${new URL(base).host}）…`);
        const shaText = await FetchText(shasumUrl, signal);
        const expectedSha = ParseShasums(shaText, info.zipName);
        if (!expectedSha) throw new Error(`SHASUMS256.txt 未包含 ${info.zipName}`);

        emit(`正在下载 Electron v${version}（win32-${arch}，来源 ${new URL(base).host}）…`, { percent: 0 });
        const result = await DownloadFileWithHash(zipUrl, info.zipPath, {
          signal,
          onProgress: ({ downloadedBytes, totalBytes }) => {
            const mb = (downloadedBytes / 1048576).toFixed(1);
            const totalMb = totalBytes ? (totalBytes / 1048576).toFixed(1) : "?";
            const pct = totalBytes ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : null;
            emit(`下载 Electron v${version}：${mb} / ${totalMb} MiB`, { percent: pct, downloadedBytes, totalBytes });
          },
        });
        if (result.sha256 !== expectedSha) {
          await fsp.rm(result.partPath, { force: true });
          throw new Error(`SHA-256 校验失败（期望 ${expectedSha.slice(0, 12)}，实际 ${result.sha256.slice(0, 12)}）`);
        }
        await fsp.rename(result.partPath, info.zipPath);
        await fsp.writeFile(
          info.stampPath,
          JSON.stringify({ version, arch, file: info.zipName, sha256: result.sha256, bytes: result.bytes, source: zipUrl, verifiedAt: new Date().toISOString() }, null, 2) + "\n",
          "utf8"
        );
        downloaded = true;
        break;
      } catch (error) {
        if (signal?.aborted) throw error;
        errors.push(`${new URL(base).host}: ${error.message}`);
      }
    }
    if (!downloaded) {
      throw new Error(`无法下载 Electron v${version}（可改用 --electron-zip 指定本地包）：\n  ${errors.join("\n  ")}`);
    }
  }

  emit(`正在解压并缓存 Electron v${version} 运行时…`);
  const staging = `${info.unpackedDir}.staging-${Date.now()}`;
  await fsp.rm(staging, { recursive: true, force: true });
  try {
    await ExtractZipArchive(info.zipPath, staging);
    if (!fs.existsSync(path.join(staging, "electron.exe"))) {
      throw new Error(`解压后的 Electron 目录缺少 electron.exe：${info.zipPath}`);
    }
    await fsp.rm(info.unpackedDir, { recursive: true, force: true });
    await fsp.rename(staging, info.unpackedDir);
  } finally {
    await fsp.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
  emit(`Electron v${version} 运行时已就绪并写入缓存`, { percent: 100 });
  return { version, arch, zipPath: info.zipPath, unpackedDir: info.unpackedDir, fromCache: false, source: "downloaded" };
}

const ELECTRON_PRELOAD_SOURCE = `// 桌面宿主最小安全桥接（window.DesktopGameHost）：可供游戏菜单接入退出、全屏与版本信息。
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

const buildInfo = ipcRenderer.sendSync("desktop-host:get-info") || {};

contextBridge.exposeInMainWorld("DesktopGameHost", Object.freeze({
  platform: process.platform,
  appId: buildInfo.appId || "",
  appName: buildInfo.appName || "",
  version: buildInfo.version || "",
  buildId: buildInfo.buildId || "",
  mode: buildInfo.mode || "",
  quit() { return ipcRenderer.invoke("desktop-host:quit"); },
  toggleFullscreen() { return ipcRenderer.invoke("desktop-host:toggle-fullscreen"); },
  setFullscreen(value) { return ipcRenderer.invoke("desktop-host:set-fullscreen", Boolean(value)); },
  isFullscreen() { return ipcRenderer.invoke("desktop-host:is-fullscreen"); },
  getBuildInfo() { return { ...buildInfo }; },
}));
`;

const ELECTRON_MAIN_SOURCE = `// 独立 Windows 游戏 Electron 主进程（由 Script_WindowsElectronRuntime 自动生成，通用于任意 WebGL / HTML5 游戏）。
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { app, BrowserWindow, Menu, ipcMain, protocol, session, shell } = require("electron");

const manifestPath = path.join(__dirname, "build-manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const gameRoot = path.resolve(__dirname, "..", "game");
const SCHEME = manifest.scheme || "app";
const HOST = "game.local";

function GetArg(prefix) {
  const hit = process.argv.find((arg) => arg.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

const SMOKE_MODE = process.argv.includes("--smoke-test");
const SMOKE_REPORT = GetArg("--smoke-report=");
const SMOKE_QUERY = GetArg("--smoke-query=") ?? (manifest.smokeCheck?.query || "audio=0");
const SMOKE_TIMEOUT_MS = Number(GetArg("--smoke-timeout=")) || manifest.smokeCheck?.timeoutMs || 45000;

if (manifest.productName) {
  try { app.setName(manifest.productName); } catch {}
}

if (SMOKE_MODE) {
  const smokeData = path.join(app.getPath("temp"), "WinPackSmoke-" + (manifest.exeName || "Game") + "-" + process.pid);
  app.setPath("userData", smokeData);
} else if (manifest.portableUserData) {
  const portableDir = path.join(path.dirname(process.execPath), "UserData");
  fs.mkdirSync(portableDir, { recursive: true });
  app.setPath("userData", portableDir);
}

app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("ignore-gpu-blocklist");
if (SMOKE_MODE) {
  app.commandLine.appendSwitch("mute-audio");
}

// 注册特权标准安全协议：固定源确保 localStorage 存档跨次启动持久保存，零端口监听与防火墙弹窗。
protocol.registerSchemesAsPrivileged([
  {
    scheme: SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: false,
    },
  },
]);

if (!SMOKE_MODE) {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  }
}

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".cjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".ktx2": "image/ktx2",
  ".hdr": "image/vnd.radiance",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json",
  ".bin": "application/octet-stream",
  ".pck": "application/octet-stream",
  ".data": "application/octet-stream",
};

function ResolveGameFile(urlPathname) {
  let decoded;
  try { decoded = decodeURIComponent(urlPathname || "/"); } catch { return null; }
  const clean = decoded.replace(/\\\\/g, "/").replace(/^\\/+/, "");
  const candidate = path.resolve(gameRoot, clean);
  const rel = path.relative(gameRoot, candidate);
  if (rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return null;
  if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
    const indexFile = path.join(candidate, "index.html");
    return fs.existsSync(indexFile) ? indexFile : null;
  }
  return fs.existsSync(candidate) ? candidate : null;
}

function HandleGameProtocol(request) {
  const parsed = new URL(request.url);
  if (parsed.hostname !== HOST) {
    return new Response("Forbidden host", { status: 403 });
  }
  const filePath = ResolveGameFile(parsed.pathname);
  if (!filePath) {
    return new Response("Not Found: " + parsed.pathname, { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
  const stat = fs.statSync(filePath);
  const size = stat.size;
  const contentType = MIME[path.extname(filePath).toLowerCase()] || "application/octet-stream";
  const baseHeaders = {
    "Content-Type": contentType,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-cache",
  };
  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const match = /^bytes=(\\d*)-(\\d*)$/.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, { status: 416, headers: { ...baseHeaders, "Content-Range": "bytes */" + size } });
    }
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] ? (match[2] ? Math.min(Number(match[2]), size - 1) : size - 1) : size - 1;
    if (start > end || start >= size) {
      return new Response(null, { status: 416, headers: { ...baseHeaders, "Content-Range": "bytes */" + size } });
    }
    const len = end - start + 1;
    const headers = { ...baseHeaders, "Content-Range": "bytes " + start + "-" + end + "/" + size, "Content-Length": String(len) };
    if (request.method === "HEAD") return new Response(null, { status: 206, headers });
    const stream = fs.createReadStream(filePath, { start, end });
    stream.on("error", () => {});
    return new Response(Readable.toWeb(stream), { status: 206, headers });
  }
  const headers = { ...baseHeaders, "Content-Length": String(size) };
  if (request.method === "HEAD") return new Response(null, { status: 200, headers });
  const stream = fs.createReadStream(filePath);
  stream.on("error", () => {});
  return new Response(Readable.toWeb(stream), { status: 200, headers });
}

let mainWindow = null;

function EntryUrl() {
  const route = manifest.entryRoute || "/index.html";
  const url = new URL(SCHEME + "://" + HOST + route);
  if (SMOKE_MODE && SMOKE_QUERY) {
    const extra = new URLSearchParams(SMOKE_QUERY.replace(/^\\?/, ""));
    for (const [k, v] of extra.entries()) url.searchParams.set(k, v);
  }
  return url.href;
}

function ResolveWindowIcon() {
  for (const name of ["icon.ico", "icon.png"]) {
    const file = path.join(__dirname, name);
    if (fs.existsSync(file)) return file;
  }
  return undefined;
}

function CreateMainWindow() {
  const winCfg = manifest.window || {};
  const win = new BrowserWindow({
    title: manifest.appName || manifest.productName || "Windows Game",
    width: Number(winCfg.width) || 1280,
    height: Number(winCfg.height) || 720,
    minWidth: 800,
    minHeight: 600,
    resizable: winCfg.resizable !== false,
    fullscreen: !SMOKE_MODE && winCfg.mode === "fullscreen",
    autoHideMenuBar: true,
    show: false,
    backgroundColor: winCfg.backgroundColor || "#08080a",
    icon: ResolveWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      devTools: Boolean(manifest.allowDevTools || SMOKE_MODE),
    },
  });

  if (SMOKE_MODE) {
    win.webContents.setAudioMuted(true);
  }

  win.once("ready-to-show", () => {
    if (SMOKE_MODE) return;
    if (winCfg.mode === "maximized") win.maximize();
    win.show();
    win.focus();
  });

  win.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;
    if (input.key === "F11" || (input.alt && input.key === "Enter")) {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (!manifest.allowDevTools) {
      const key = String(input.key || "").toUpperCase();
      if (key === "F12" || (input.control && input.shift && key === "I") || key === "F5" || (input.control && key === "R")) {
        event.preventDefault();
      }
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\\/\\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    if (url.startsWith(SCHEME + "://" + HOST + "/")) return;
    event.preventDefault();
    if (/^https?:\\/\\//i.test(url)) shell.openExternal(url).catch(() => {});
  });

  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  return win;
}

async function RunSmokeTest(win) {
  const startedAt = Date.now();
  const consoleErrors = [];
  const failedLoads = [];
  let crashed = null;

  win.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    // level 3 = error
    if (level >= 3) {
      if (/fonts\\.(googleapis|gstatic)\\.com/.test(sourceId || "")) return;
      consoleErrors.push({ message: String(message).slice(0, 300), line, sourceId });
    }
  });
  win.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedURL) => {
    failedLoads.push({ errorCode, errorDescription, validatedURL });
  });
  win.webContents.on("render-process-gone", (_event, details) => {
    crashed = details;
  });

  const Finish = (report) => {
    report.durationMs = Date.now() - startedAt;
    if (SMOKE_REPORT) {
      try {
        fs.mkdirSync(path.dirname(SMOKE_REPORT), { recursive: true });
        fs.writeFileSync(SMOKE_REPORT, JSON.stringify(report, null, 2) + "\\n", "utf8");
      } catch {}
    }
    console.log("[winpack-smoke]", JSON.stringify(report));
    app.exit(report.ok ? 0 : 1);
  };

  const deadline = startedAt + SMOKE_TIMEOUT_MS;
  try {
    await win.loadURL(EntryUrl());
    let probe = null;
    while (Date.now() < deadline) {
      if (crashed || failedLoads.length > 0) break;
      try {
        probe = await win.webContents.executeJavaScript(\`(() => {
          const canvas = document.querySelector("canvas");
          let localStorageOk = false;
          try {
            localStorage.setItem("__winpack_smoke__", "1");
            localStorageOk = localStorage.getItem("__winpack_smoke__") === "1";
            localStorage.removeItem("__winpack_smoke__");
          } catch {}
          const boot = document.getElementById("boot");
          const bootHidden = !boot || boot.classList.contains("off") || getComputedStyle(boot).display === "none" || Number(getComputedStyle(boot).opacity) === 0;
          return {
            readyState: document.readyState,
            title: document.title,
            href: location.href,
            origin: location.origin,
            bootMainAlive: Boolean(window.__bootMainAlive),
            bootHidden,
            hasCanvas: Boolean(canvas),
            canvasWidth: canvas ? canvas.width : 0,
            canvasHeight: canvas ? canvas.height : 0,
            desktopHost: Boolean(window.DesktopGameHost && window.DesktopGameHost.platform === "win32"),
            localStorageOk,
          };
        })()\`);
      } catch (error) {
        probe = { evalError: String(error.message || error) };
      }
      const needBootAlive = Boolean(manifest.smokeCheck?.expectBootMainAlive);
      const ready = probe
        && probe.readyState === "complete"
        && probe.localStorageOk
        && probe.desktopHost
        && (!needBootAlive || (probe.bootMainAlive && probe.hasCanvas && probe.canvasWidth > 0 && probe.canvasHeight > 0));
      if (ready) {
        await new Promise((r) => setTimeout(r, 1200));
        break;
      }
      await new Promise((r) => setTimeout(r, 300));
    }

    const needBootAlive = Boolean(manifest.smokeCheck?.expectBootMainAlive);
    const ok = !crashed
      && failedLoads.length === 0
      && consoleErrors.length === 0
      && Boolean(probe?.readyState === "complete")
      && Boolean(probe?.localStorageOk)
      && Boolean(probe?.desktopHost)
      && (!needBootAlive || Boolean(probe?.bootMainAlive && probe?.hasCanvas && probe?.canvasWidth > 0));

    Finish({ ok, probe, consoleErrors, failedLoads, crashed });
  } catch (error) {
    Finish({ ok: false, error: String(error?.stack || error), consoleErrors, failedLoads, crashed });
  }
}

app.on("second-instance", () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
});

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);

  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(permission === "pointerLock" || permission === "fullscreen");
  });

  protocol.handle(SCHEME, HandleGameProtocol);

  ipcMain.on("desktop-host:get-info", (event) => {
    event.returnValue = {
      appId: manifest.appId,
      appName: manifest.appName,
      productName: manifest.productName,
      version: manifest.version,
      buildId: manifest.buildId,
      mode: manifest.mode,
    };
  });
  ipcMain.handle("desktop-host:quit", () => { app.quit(); });
  ipcMain.handle("desktop-host:toggle-fullscreen", () => {
    if (!mainWindow) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });
  ipcMain.handle("desktop-host:set-fullscreen", (_event, value) => {
    if (!mainWindow) return false;
    mainWindow.setFullScreen(Boolean(value));
    return mainWindow.isFullScreen();
  });
  ipcMain.handle("desktop-host:is-fullscreen", () => Boolean(mainWindow?.isFullScreen()));

  const win = CreateMainWindow();
  if (SMOKE_MODE) {
    await RunSmokeTest(win);
  } else {
    await win.loadURL(EntryUrl());
  }
});

app.on("window-all-closed", () => {
  app.quit();
});
`;

/** 写入独立 Electron 应用壳文件到 <packageDir>/resources/app/。 */
export async function WriteElectronShellFiles(appDir, manifest, { icoBuffer = null, pngBuffer = null } = {}) {
  await fsp.mkdir(appDir, { recursive: true });
  const pkg = {
    name: String(manifest.exeName || "windows-game").toLowerCase().replace(/[^a-z0-9._-]/g, "-"),
    productName: manifest.productName || manifest.appName || "WindowsGame",
    version: String(manifest.version || "0.1.0").split("-")[0],
    private: true,
    main: "main.cjs",
  };
  await fsp.writeFile(path.join(appDir, "package.json"), JSON.stringify(pkg, null, 2) + "\n", "utf8");
  await fsp.writeFile(path.join(appDir, "build-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  await fsp.writeFile(path.join(appDir, "preload.cjs"), ELECTRON_PRELOAD_SOURCE, "utf8");
  await fsp.writeFile(path.join(appDir, "main.cjs"), ELECTRON_MAIN_SOURCE, "utf8");
  if (icoBuffer) await fsp.writeFile(path.join(appDir, "icon.ico"), icoBuffer);
  if (pngBuffer) await fsp.writeFile(path.join(appDir, "icon.png"), pngBuffer);
}
