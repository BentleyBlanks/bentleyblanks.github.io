// Windows 平台游戏打包引擎、图标/PE 资源构造器与本机 HTTP 接口的纯 Node 自动化测试。
//
// 覆盖：
//   1. 配置预设与校验（Data_WindowsPackagerProfiles）：内置预设、非法参数拦截、CLI 命令生成；
//   2. 图标与版本信息资源（Script_WindowsIconBuilder）：真实 PNG -> 多分辨率 ICO -> PE RT_GROUP_ICON、VS_VERSIONINFO 二进制头；
//   3. Electron 桌面壳（Script_WindowsElectronRuntime）：SHASUMS256 解析、生成 main.cjs / preload.cjs 语法校验；
//   4. 通用静态项目复用打包（Script_WindowsPackager）：pipeline="static" + 本地替身 Electron 目录 -> 绿色目录、manifest、README、.zip、历史记录、安全路径拦截；
//   5. 本机打包 HTTP 接口（Script_WindowsPackagerServer）：跨源/非 POST/错 Content-Type 拒绝、status、异步 build、409 互斥、cancel、verify。
//
// 用法：node scripts/Script_WindowsPackagerTest.mjs

import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  FindBuiltinProfile,
  FormatCliCommand,
  ValidateAndNormalizePackageConfig,
} from "./Data_WindowsPackagerProfiles.mjs";
import {
  BuildIcoFromPngs,
  BuildPeGroupIconResources,
  BuildVersionInfoResource,
  PrepareGameIconFiles,
  ReadPngDimensions,
} from "./Script_WindowsIconBuilder.mjs";
import {
  InspectElectronCache,
  ParseShasums,
  WriteElectronShellFiles,
} from "./Script_WindowsElectronRuntime.mjs";
import {
  InspectPackagerEnvironment,
  PackageWindowsGame,
  ParseCliArgs,
  ReadBuildHistory,
} from "./Script_WindowsPackager.mjs";
import { CreateWindowsPackagerHandler } from "./Script_WindowsPackagerServer.mjs";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..");

let failed = 0;
function Check(name, ok, detail = "") {
  if (!ok) failed += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? "  — " + detail : ""}`);
}

// --- 1. 预设与配置校验 ------------------------------------------------------------
{
  const builtin = FindBuiltinProfile("taierzhuang1938");
  Check("内置滕县预设存在且指向 Taierzhuang1938 入口",
    Boolean(builtin) && builtin.pipeline === "taierzhuang" && builtin.entryRoute === "/Taierzhuang1938/index.html");

  const okCfg = ValidateAndNormalizePackageConfig({ profileId: "taierzhuang1938", mode: "release", verifyExe: true });
  Check("默认 release 配置校验通过且源码默认走 git-head",
    okCfg.ok && okCfg.config.sourceMode === "git-head" && okCfg.config.stripDevTools === true && okCfg.config.verifyExe === true);

  const cli = FormatCliCommand(okCfg.config);
  Check("FormatCliCommand 生成可复用命令",
    cli.includes("--profile=taierzhuang1938") && cli.includes("--mode=release") && cli.includes("--verify") && cli.includes("--strip-dev-tools"), cli);

  const badExe = ValidateAndNormalizePackageConfig({ exeName: "CON" });
  const badVer = ValidateAndNormalizePackageConfig({ version: "v1.0" });
  const badRoute = ValidateAndNormalizePackageConfig({ entryRoute: "../secret.html" });
  const badStatic = ValidateAndNormalizePackageConfig({ profileId: "mygame", pipeline: "static" });
  Check("非法 exeName / version / entryRoute / 缺 sourceDir 均被拦截",
    !badExe.ok && !badVer.ok && !badRoute.ok && !badStatic.ok);

  const parsed = ParseCliArgs(["--mode=release", "--source=git-head", "--window-size=1600x900", "--keep-dev-tools", "--no-zip", "--verify"]);
  Check("CLI 参数解析正确",
    parsed.opts.mode === "release" && parsed.opts.width === 1600 && parsed.opts.height === 900
    && parsed.opts.stripDevTools === false && parsed.opts.createZip === false && parsed.opts.verifyExe === true);
}

// --- 2. 图标与 PE 版本信息构造 -----------------------------------------------------
{
  const icons = [
    path.join(REPO_ROOT, "Taierzhuang1938", "Icon_TabSeal180.png"),
    path.join(REPO_ROOT, "Taierzhuang1938", "Icon_TabSeal32.png"),
    path.join(REPO_ROOT, "Taierzhuang1938", "Icon_TabSeal16.png"),
  ];
  const dims180 = ReadPngDimensions(fs.readFileSync(icons[0]));
  Check("PNG 尺寸解析准确读取 Icon_TabSeal180.png", dims180.width === 180 && dims180.height === 180, `${dims180.width}x${dims180.height}`);

  const built = BuildIcoFromPngs(icons.map((p) => fs.readFileSync(p)));
  Check("纯 Node 生成多帧 ICO（含 180/32/16）",
    built.icoBuffer.readUInt16LE(2) === 1 && built.icoBuffer.readUInt16LE(4) === 3 && built.entries.length === 3);

  const pe = BuildPeGroupIconResources(built.icoBuffer, 1);
  Check("ICO 转 PE RT_GROUP_ICON + RT_ICON 帧数与 ID 正确",
    pe.groupData.length === 6 + 3 * 14 && pe.icons.length === 3 && pe.icons[0].id === 1 && pe.icons[2].id === 3);

  const prepared = await PrepareGameIconFiles(icons);
  Check("PrepareGameIconFiles 产出 ICO 与 PNG", Boolean(prepared?.icoBuffer?.length) && Boolean(prepared?.pngBuffer?.length));

  const ver = BuildVersionInfoResource({
    version: "1.2.3",
    productName: "台儿庄：血战滕县",
    fileDescription: "独立桌面测试版",
    originalFilename: "Taierzhuang1938.exe",
  });
  Check("VS_VERSIONINFO 二进制签名与 UTF-16 字段正确",
    ver.readUInt16LE(0) === ver.length
    && ver.includes(Buffer.from("VS_VERSION_INFO\0", "utf16le"))
    && ver.includes(Buffer.from([0xbd, 0x04, 0xef, 0xfe]))
    && ver.includes(Buffer.from("台儿庄：血战滕县\0", "utf16le")));
}

// --- 3. Electron 壳脚本语法与 SHASUMS 解析 -----------------------------------------
{
  const sha = ParseShasums(
    "aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111aaaa1111 *other.zip\n"
    + "20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd *electron-v45.5.0-win32-x64.zip\n",
    "electron-v45.5.0-win32-x64.zip"
  );
  Check("SHASUMS256 解析精确命中目标文件", sha === "20155c8b8aa5b1f575f3757bdf21490e0bac2f19a65a26ce9ba99bcf9f2c69bd");

  const tempShell = fs.mkdtempSync(path.join(os.tmpdir(), "WinPackShellSyntax-"));
  try {
    await WriteElectronShellFiles(tempShell, {
      appId: "com.test.demo",
      appName: "Demo",
      productName: "Demo",
      exeName: "Demo",
      version: "0.1.0",
      entryRoute: "/index.html",
      window: { mode: "windowed", width: 1280, height: 720, resizable: true, backgroundColor: "#08080a" },
    });
    execFileSync(process.execPath, ["--check", path.join(tempShell, "main.cjs")], { stdio: "pipe" });
    execFileSync(process.execPath, ["--check", path.join(tempShell, "preload.cjs")], { stdio: "pipe" });
    Check("生成的 Electron main.cjs 与 preload.cjs 通过 Node 语法检查", true);
  } finally {
    fs.rmSync(tempShell, { recursive: true, force: true });
  }
}

// --- 4. 通用静态项目端到端复用打包（免联网替身 Electron） --------------------------
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "WinPackStaticReuse-"));
  try {
    const gameSrc = path.join(work, "sample-game");
    const mockElectron = path.join(work, "mock-electron");
    const outRoot = path.join(work, "out");
    await fsp.mkdir(path.join(gameSrc, "assets"), { recursive: true });
    await fsp.mkdir(path.join(mockElectron, "resources"), { recursive: true });
    await fsp.writeFile(path.join(gameSrc, "index.html"), "<!doctype html><title>MiniGame</title><canvas></canvas>\n");
    await fsp.writeFile(path.join(gameSrc, "assets", "level.json"), '{"ok":true}\n');
    await fsp.writeFile(path.join(gameSrc, "assets", "ignored.map"), "sourcemap\n");
    // 写入替身 electron.exe（非真实 PE；仅验证文件结构与跳过非 PE 时不损坏流程）
    // 注意：真实 Windows PE 修补会在非 PE 文件上返回失败，因此这里用真实的 node.exe 副本作为有效 PE 替身！
    await fsp.copyFile(process.execPath, path.join(mockElectron, "electron.exe"));
    await fsp.writeFile(path.join(mockElectron, "resources", "default_app.asar"), "dummy");

    const receipt = await PackageWindowsGame({
      profileId: "mini-reuse",
      pipeline: "static",
      appName: "迷你复用测试游戏",
      productName: "MiniReuseGame",
      exeName: "MiniReuseGame",
      version: "0.2.5",
      entryRoute: "/index.html",
      sourceDir: gameSrc,
      exclude: ["**/*.map"],
      iconSources: [
        path.join(REPO_ROOT, "Taierzhuang1938", "Icon_TabSeal32.png"),
        path.join(REPO_ROOT, "Taierzhuang1938", "Icon_TabSeal16.png"),
      ],
      createZip: true,
      verifyExe: false,
      electronZipPath: mockElectron,
      outputDir: outRoot,
    }, { repoRoot: REPO_ROOT });

    Check("通用 static 项目复用打包成功并产出绿色目录与 .zip",
      receipt.ok
      && fs.existsSync(receipt.exePath)
      && fs.existsSync(receipt.zipPath)
      && !fs.existsSync(path.join(receipt.packageDir, "electron.exe"))
      && !fs.existsSync(path.join(receipt.packageDir, "resources", "default_app.asar"))
      && fs.existsSync(path.join(receipt.packageDir, "resources", "game", "index.html"))
      && fs.existsSync(path.join(receipt.packageDir, "resources", "game", "assets", "level.json"))
      && !fs.existsSync(path.join(receipt.packageDir, "resources", "game", "assets", "ignored.map"))
      && fs.existsSync(path.join(receipt.packageDir, "resources", "app", "main.cjs"))
      && fs.existsSync(path.join(receipt.packageDir, "README_Windows.txt"))
      && fs.existsSync(path.join(receipt.packageDir, "Data_WindowsBuild.json")));

    if (process.platform === "win32") {
      Check("Windows 上 PE 图标与版本信息修补成功执行", receipt.stepStats?.pePatch?.patched === true, JSON.stringify(receipt.stepStats?.pePatch));
      const verOut = execFileSync("powershell", [
        "-NoProfile", "-Command",
        "$v=(Get-Item -LiteralPath $env:WINPACK_EXE).VersionInfo; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Write-Output ($v.ProductName + '|' + $v.OriginalFilename + '|' + $v.ProductVersion)",
      ], { encoding: "utf8", env: { ...process.env, WINPACK_EXE: receipt.exePath }, windowsHide: true }).trim();
      Check("Windows 资源管理器可正确读出修补后的 ProductName / OriginalFilename / Version",
        verOut.includes("MiniReuseGame.exe") && verOut.includes("0.2.5"), verOut);
    }

    const history = ReadBuildHistory(outRoot);
    Check("打包历史记录 builds-index.json 已持久化", history.length === 1 && history[0].buildId === receipt.buildId && history[0].exeExists && history[0].zipExists);

    let blockedRepoWrite = false;
    try {
      await PackageWindowsGame({ profileId: "taierzhuang1938", outputDir: path.join(REPO_ROOT, "Taierzhuang1938") }, { repoRoot: REPO_ROOT, dryRun: true });
    } catch {
      blockedRepoWrite = true;
    }
    Check("拒绝将打包输出直接写入 Git 仓库业务目录", blockedRepoWrite);

    const env = InspectPackagerEnvironment(REPO_ROOT, { outputDir: outRoot });
    Check("InspectPackagerEnvironment 正确识别本机依赖与历史", env.dependencies.esbuild && env.recentBuilds.length === 1);
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// --- 5. 本机 HTTP 接口 /__winpack/* 安全闸与任务生命周期 --------------------------
{
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "WinPackServerTest-"));
  let releaseBuildGate;
  const buildGate = new Promise((resolve) => { releaseBuildGate = resolve; });
  const handler = CreateWindowsPackagerHandler(REPO_ROOT, {
    defaultOutputDir: work,
    packageRunner: async (config, { onProgress, onLog, signal }) => {
      onProgress?.({ phase: "stage", percent: 20, message: "stub staging" });
      onLog?.("stub log line", "info");
      await Promise.race([
        buildGate,
        new Promise((_, reject) => signal.addEventListener("abort", () => {
          const e = new Error("aborted"); e.name = "AbortError"; reject(e);
        }, { once: true })),
      ]);
      const pkgDir = path.join(work, "StubBuild");
      const exePath = path.join(pkgDir, `${config.exeName}.exe`);
      await fsp.mkdir(pkgDir, { recursive: true });
      await fsp.writeFile(exePath, "stub");
      const receipt = {
        ok: true, buildId: "Stub-1", folderName: "StubBuild", mode: config.mode,
        exeName: config.exeName, version: config.version, outputRoot: work,
        packageDir: pkgDir, exePath, zipPath: null, sizeBytes: 4, durationMs: 12,
        builtAt: new Date().toISOString(), cliCommand: "node scripts/Script_WindowsPackager.mjs",
      };
      await fsp.writeFile(path.join(work, "builds-index.json"), JSON.stringify({ builds: [receipt] }, null, 2));
      return receipt;
    },
    verifyRunner: async () => ({ ok: true, exitCode: 0, report: { ok: true, durationMs: 50 } }),
  });

  const server = http.createServer((req, res) => handler(req, res));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}/__winpack`;

  try {
    const crossOrigin = await fetch(`${base}/status`, { headers: { Origin: "https://evil.example" } });
    Check("/__winpack 拒绝跨源 Origin（403）", crossOrigin.status === 403);

    const wrongMethod = await fetch(`${base}/build`);
    Check("/__winpack/build 拒绝 GET（405）", wrongMethod.status === 405);

    const wrongType = await fetch(`${base}/build`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" });
    Check("/__winpack/build 拒绝非 JSON Content-Type（415）", wrongType.status === 415);

    const statusRes = await (await fetch(`${base}/status`)).json();
    Check("GET /__winpack/status 返回可写环境与预设", statusRes.ok && statusRes.writable && statusRes.env.profiles.length >= 1);

    const startRes = await fetch(`${base}/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: "taierzhuang1938", mode: "fast" }),
    });
    const startBody = await startRes.json();
    Check("POST /__winpack/build 返回 202 并创建运行中任务", startRes.status === 202 && startBody.ok && startBody.job.state === "running");

    const conflict = await fetch(`${base}/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileId: "taierzhuang1938", mode: "fast" }),
    });
    Check("已有任务运行时并发 POST /__winpack/build 返回 409", conflict.status === 409);

    releaseBuildGate();
    let jobState = null;
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 40));
      const poll = await (await fetch(`${base}/jobs/${startBody.job.id}`)).json();
      jobState = poll.job;
      if (jobState.state !== "running") break;
    }
    Check("轮询 /__winpack/jobs/<id> 拿到完成态与日志", jobState?.state === "succeeded" && jobState.result?.buildId === "Stub-1" && jobState.logs.length >= 1);

    const verifyRes = await fetch(`${base}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buildId: "Stub-1", outputDir: work }),
    });
    const verifyBody = await verifyRes.json();
    let vJob = null;
    for (let i = 0; i < 40; i += 1) {
      await new Promise((r) => setTimeout(r, 40));
      const poll = await (await fetch(`${base}/jobs/${verifyBody.job.id}`)).json();
      vJob = poll.job;
      if (vJob.state !== "running") break;
    }
    Check("POST /__winpack/verify 跑通并写回历史冒烟结果",
      verifyRes.status === 202 && vJob?.state === "succeeded" && ReadBuildHistory(work)[0]?.smokeVerified === true);

    const unknownOpen = await fetch(`${base}/open-dir`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buildId: "NotExist-999" }),
    });
    Check("POST /__winpack/open-dir 拒绝未知 buildId（404，防止任意路径打开）", unknownOpen.status === 404);
  } finally {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(work, { recursive: true, force: true });
  }
}

assert.equal(InspectElectronCache({ version: "45.5.0" }).zipName, "electron-v45.5.0-win32-x64.zip");
console.log(failed ? `${failed} 项未通过` : "Windows 打包引擎与接口测试：全部通过");
process.exitCode = failed ? 1 : 0;
