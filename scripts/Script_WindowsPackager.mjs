// 可复用 Windows 平台游戏打包引擎与 CLI（Electron 独立桌面壳 + 绿色目录 / .zip）。
//
// 两种用法：
//   1. 命令行（CLI / CI）：
//      node scripts/Script_WindowsPackager.mjs --profile=taierzhuang1938 --mode=fast --zip
//      node scripts/Script_WindowsPackager.mjs --profile=taierzhuang1938 --mode=release --strip-dev-tools --zip --verify
//      node scripts/Script_WindowsPackager.mjs --config=path/to/Game.winpack.json
//      node scripts/Script_WindowsPackager.mjs --list-profiles
//      node scripts/Script_WindowsPackager.mjs --dry-run
//   2. 程序化接口（给控制中心本地服务 / 其他脚本 / 其他项目复用）：
//      import { PackageWindowsGame, InspectPackagerEnvironment, VerifyPackagedWindowsBuild } from "./Script_WindowsPackager.mjs";

import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { execFile, execFileSync, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  BUILTIN_PROFILES,
  BUILD_MODES,
  DEFAULT_ELECTRON_VERSION,
  FindBuiltinProfile,
  FormatCliCommand,
  SOURCE_MODES,
  ValidateAndNormalizePackageConfig,
  WINDOW_MODES,
} from "./Data_WindowsPackagerProfiles.mjs";
import { Prune, PUBLISH_EXCLUDE } from "./Script_PublishPrune.mjs";
import { CheckPublication, PUBLISH_SOURCE_PATHS, ScopePublication } from "./Script_PublishScope.mjs";
import { PatchWindowsExecutableResources, PrepareGameIconFiles } from "./Script_WindowsIconBuilder.mjs";
import { DefaultElectronCacheDir, EnsureElectronRuntime, InspectElectronCache, WriteElectronShellFiles } from "./Script_WindowsElectronRuntime.mjs";

const ExecFile = promisify(execFile);
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, "..");
const NODE_HOOK_URL = pathToFileURL(path.join(SCRIPT_DIR, "Script_WindowsPackagerNodeHook.mjs")).href;

export function DefaultOutputRoot() {
  if (process.env.WINDOWS_PACKAGER_OUTPUT_DIR) {
    return path.resolve(process.env.WINDOWS_PACKAGER_OUTPUT_DIR);
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "Builds");
  return path.join(base, "BlanksTools", "WindowsBuilds");
}

export function DefaultGpuCacheDir(profileId = "taierzhuang1938") {
  if (process.env.WINDOWS_PACKAGER_GPU_CACHE) {
    return path.resolve(process.env.WINDOWS_PACKAGER_GPU_CACHE);
  }
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), ".cache");
  return path.join(base, "BlanksTools", "WindowsPackager", "gpu-cache", profileId);
}

/**
 * 自动探测可用的 node_modules（支持主检出、父目录共享 node_modules、跨 worktree 复用）。
 */
export function ResolveSharedNodeModules(repoRoot = DEFAULT_REPO_ROOT) {
  const candidates = [];
  const Add = (dir) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!candidates.includes(resolved)) candidates.push(resolved);
  };
  if (process.env.WINDOWS_PACKAGER_NODE_MODULES) Add(process.env.WINDOWS_PACKAGER_NODE_MODULES);

  let cursor = path.resolve(repoRoot);
  for (let i = 0; i < 4; i += 1) {
    Add(path.join(cursor, "node_modules"));
    const parent = path.dirname(cursor);
    if (parent === cursor) break;
    cursor = parent;
  }

  try {
    const raw = execFileSync("git", ["worktree", "list", "--porcelain"], {
      cwd: repoRoot, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    });
    for (const line of raw.split(/\r?\n/)) {
      if (!line.startsWith("worktree ")) continue;
      const wt = path.resolve(line.slice("worktree ".length).trim());
      Add(path.join(wt, "node_modules"));
      Add(path.join(path.dirname(wt), "node_modules"));
    }
  } catch { /* 非 git 目录时忽略 */ }

  const HasPackage = (dir, pkg) => fs.existsSync(path.join(dir, pkg, "package.json"));
  const full = candidates.find((dir) => HasPackage(dir, "esbuild") && HasPackage(dir, "sharp"));
  if (full) return full;
  return candidates.find((dir) => HasPackage(dir, "esbuild")) || null;
}

function TryLoadOptionalPackage(pkgName, nodeModulesDir) {
  try {
    const anchor = nodeModulesDir
      ? path.join(nodeModulesDir, "__winpack_load__.cjs")
      : path.join(DEFAULT_REPO_ROOT, "package.json");
    const req = createRequire(anchor);
    return req(pkgName);
  } catch {
    return null;
  }
}

function FormatTimestamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function GitRevision(repoRoot) {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], {
      cwd: repoRoot, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return "local";
  }
}

function CheckAbort(signal) {
  if (signal?.aborted) {
    const err = new Error("打包任务已取消");
    err.name = "AbortError";
    throw err;
  }
}

async function DirectoryStats(dir) {
  let bytes = 0;
  let files = 0;
  const Walk = async (current) => {
    const entries = await fsp.readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await Walk(full);
      else if (entry.isFile()) {
        const st = await fsp.stat(full);
        bytes += st.size;
        files += 1;
      }
    }
  };
  await Walk(dir);
  return { bytes, files };
}

function GlobToRegex(pattern) {
  const esc = (s) => s.replace(/[.+^${}()|[\]\\?]/g, "\\$&");
  const normalized = pattern.replace(/\\/g, "/");
  if (normalized.endsWith("/")) {
    return new RegExp(`^${esc(normalized)}`);
  }
  const body = normalized
    .split("**/")
    .map((a) => a.split("**").map((b) => b.split("*").map(esc).join("[^/]*")).join(".*"))
    .join("(?:.*/)?");
  return new RegExp(`^${body}$`);
}

function RunNodeStep(scriptPath, args, { cwd, nodeModulesDir, onLog, signal } = {}) {
  return new Promise((resolve, reject) => {
    CheckAbort(signal);
    const nodeArgs = [];
    const env = { ...process.env };
    if (nodeModulesDir) {
      nodeArgs.push("--import", NODE_HOOK_URL);
      env.WINDOWS_PACKAGER_NODE_MODULES = nodeModulesDir;
    }
    nodeArgs.push(scriptPath, ...args);
    const child = spawn(process.execPath, nodeArgs, {
      cwd,
      env,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderrTail = "";
    let stdoutTail = "";
    const OnAbort = () => {
      try { child.kill(); } catch {}
    };
    signal?.addEventListener("abort", OnAbort, { once: true });

    const Forward = (chunk, isErr) => {
      const text = chunk.toString("utf8");
      if (isErr) stderrTail = (stderrTail + text).slice(-8000);
      else stdoutTail = (stdoutTail + text).slice(-8000);
      for (const line of text.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (trimmed) onLog?.(trimmed, isErr ? "warn" : "info");
      }
    };
    child.stdout.on("data", (c) => Forward(c, false));
    child.stderr.on("data", (c) => Forward(c, true));
    child.on("error", (err) => {
      signal?.removeEventListener("abort", OnAbort);
      reject(err);
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", OnAbort);
      if (signal?.aborted) {
        const err = new Error("打包任务已取消");
        err.name = "AbortError";
        reject(err);
        return;
      }
      if (code === 0) resolve({ stdoutTail, stderrTail });
      else reject(new Error(`步骤失败（退出码 ${code}）：${path.basename(scriptPath)}\n${(stderrTail || stdoutTail).slice(-1200)}`));
    });
  });
}

/** 通过 git archive HEAD 无 shell 管道解压到 staging 目录。 */
async function StageTaierzhuangFromGitHead(repoRoot, siteDir, { signal } = {}) {
  CheckAbort(signal);
  await fsp.mkdir(siteDir, { recursive: true });
  return new Promise((resolve, reject) => {
    const git = spawn("git", ["archive", "HEAD", ...PUBLISH_SOURCE_PATHS], {
      cwd: repoRoot, windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    });
    const tarBin = process.platform === "win32" ? "tar.exe" : "tar";
    const tar = spawn(tarBin, ["-x", "-C", siteDir], {
      cwd: repoRoot, windowsHide: true, stdio: ["pipe", "ignore", "pipe"],
    });
    let gitErr = "";
    let tarErr = "";
    const OnAbort = () => {
      try { git.kill(); } catch {}
      try { tar.kill(); } catch {}
    };
    signal?.addEventListener("abort", OnAbort, { once: true });
    git.stderr.on("data", (c) => { gitErr += c.toString("utf8"); });
    tar.stderr.on("data", (c) => { tarErr += c.toString("utf8"); });
    git.stdout.pipe(tar.stdin);

    let gitDone = null;
    let tarDone = null;
    const CheckDone = () => {
      if (gitDone === null || tarDone === null) return;
      signal?.removeEventListener("abort", OnAbort);
      if (signal?.aborted) {
        const err = new Error("打包任务已取消");
        err.name = "AbortError";
        reject(err);
        return;
      }
      if (gitDone !== 0) reject(new Error(`git archive 失败（${gitDone}）：${gitErr.trim()}`));
      else if (tarDone !== 0) reject(new Error(`tar 解压失败（${tarDone}）：${tarErr.trim()}`));
      else resolve();
    };
    git.on("error", reject);
    tar.on("error", reject);
    git.on("close", (code) => { gitDone = code ?? 1; CheckDone(); });
    tar.on("close", (code) => { tarDone = code ?? 1; CheckDone(); });
  });
}

const FAST_WORKTREE_SKIP_DIRS = new Set([
  "_import", "_blender", "_shots", "_review", "AdvancedTools", "AssetPipeline", "node_modules", ".git", "__pycache__",
]);

async function CopyFileEnsuringDir(src, dest) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  await fsp.copyFile(src, dest);
}

/** 从当前工作区把滕县运行时文件拷入 staging 目录。 */
async function StageTaierzhuangFromWorktree(repoRoot, siteDir, { mode, signal, onLog } = {}) {
  CheckAbort(signal);
  await fsp.mkdir(siteDir, { recursive: true });

  if (mode === "release") {
    // release 模式会走 Script_StrictTexturePublish，其覆盖率口径按 git ls-files 对账；
    // 因此按 git ls-files 列表从当前工作区读取最新文件内容（既保留已跟踪修改，又避免未跟踪临时图触发报错）。
    const raw = execFileSync("git", ["ls-files", "-z", "--", ...PUBLISH_SOURCE_PATHS], {
      cwd: repoRoot, encoding: "utf8", windowsHide: true, maxBuffer: 64 * 1024 * 1024,
    });
    const files = raw.split("\0").filter(Boolean);
    let copied = 0;
    for (const rel of files) {
      if ((copied & 255) === 0) CheckAbort(signal);
      const src = path.join(repoRoot, rel);
      if (!fs.existsSync(src)) continue;
      await CopyFileEnsuringDir(src, path.join(siteDir, rel));
      copied += 1;
    }
    onLog?.(`已从当前工作区拷贝 ${copied} 个已跟踪文件至暂存目录`);
    return;
  }

  // fast 模式直接扫描工作区（提前跳过已知排除目录，速度极快且包含新加的本地未提交资产）。
  const excludeMatchers = PUBLISH_EXCLUDE.map((entry) => ({
    regex: GlobToRegex(entry.path),
    keep: new Set(entry.keep || []),
  }));
  const IsExcluded = (rel) => excludeMatchers.some((m) => !m.keep.has(rel) && m.regex.test(rel));

  let copied = 0;
  const WalkCopy = async (srcDir, relPrefix) => {
    CheckAbort(signal);
    const entries = await fsp.readdir(srcDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory() && FAST_WORKTREE_SKIP_DIRS.has(entry.name)) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (IsExcluded(rel + (entry.isDirectory() ? "/" : ""))) continue;
      const srcFull = path.join(srcDir, entry.name);
      const dstFull = path.join(siteDir, rel);
      if (entry.isDirectory()) {
        await WalkCopy(srcFull, rel);
      } else if (entry.isFile()) {
        if (entry.name.startsWith("_check_") || entry.name.endsWith(".blend") || entry.name.endsWith(".blend1")) continue;
        await CopyFileEnsuringDir(srcFull, dstFull);
        copied += 1;
      }
    }
  };

  await WalkCopy(path.join(repoRoot, "Taierzhuang1938"), "Taierzhuang1938");
  for (const extraRel of PUBLISH_SOURCE_PATHS.slice(1)) {
    const src = path.join(repoRoot, extraRel);
    if (fs.existsSync(src)) {
      await CopyFileEnsuringDir(src, path.join(siteDir, extraRel));
      copied += 1;
    }
  }
  onLog?.(`已从当前工作区拷贝 ${copied} 个运行时文件至暂存目录`);
}

/** 通用静态 Web 游戏项目的暂存逻辑（可复用于仓库其他项目或任意外部目录）。 */
async function StageStaticProject(sourceDir, siteDir, { exclude = [], signal, onLog } = {}) {
  const absSource = path.resolve(sourceDir);
  if (!fs.existsSync(absSource) || !fs.statSync(absSource).isDirectory()) {
    throw new Error(`静态游戏源码目录不存在：${absSource}`);
  }
  await fsp.mkdir(siteDir, { recursive: true });
  const matchers = exclude.map(GlobToRegex);
  const skipNames = new Set([".git", "node_modules"]);
  let copied = 0;
  const Walk = async (dir, relPrefix = "") => {
    CheckAbort(signal);
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink() || skipNames.has(entry.name)) continue;
      const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const testPath = entry.isDirectory() ? `${rel}/` : rel;
      if (matchers.some((rx) => rx.test(testPath) || rx.test(rel))) continue;
      const srcFull = path.join(dir, entry.name);
      const dstFull = path.join(siteDir, rel);
      if (entry.isDirectory()) await Walk(srcFull, rel);
      else if (entry.isFile()) {
        await CopyFileEnsuringDir(srcFull, dstFull);
        copied += 1;
      }
    }
  };
  await Walk(absSource);
  onLog?.(`已拷贝静态游戏文件 ${copied} 个（来源：${absSource}）`);
}

async function CreateZipArchive(folderPath, zipPath, { signal } = {}) {
  CheckAbort(signal);
  await fsp.rm(zipPath, { force: true });
  const parent = path.dirname(folderPath);
  const folderName = path.basename(folderPath);
  if (process.platform === "win32") {
    await ExecFile("tar.exe", ["-a", "-c", "-f", path.resolve(zipPath), "-C", parent, folderName], {
      windowsHide: true,
      timeout: 600000,
    });
    return;
  }
  await ExecFile("zip", ["-rq", path.resolve(zipPath), folderName], { cwd: parent, timeout: 600000 });
}

function AssertSafeOutputRoot(outputRoot, repoRoot) {
  const absOut = path.resolve(outputRoot);
  const absRepo = path.resolve(repoRoot);
  const rel = path.relative(absRepo, absOut);
  if (!rel || (!rel.startsWith("..") && !path.isAbsolute(rel))) {
    // 允许输出到已 gitignore 的 tmp/ 子目录，禁止直接写仓库根或业务目录
    const normalized = rel.replace(/\\/g, "/");
    if (!normalized.startsWith("tmp/")) {
      throw new Error(`输出目录不能直接落在 Git 仓库业务路径内（请选仓库外路径或 tmp/ 子目录）：${absOut}`);
    }
  }
}

export function ReadBuildHistory(outputRoot = DefaultOutputRoot()) {
  const indexFile = path.join(path.resolve(outputRoot), "builds-index.json");
  try {
    const raw = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    const items = Array.isArray(raw?.builds) ? raw.builds : [];
    return items.map((item) => ({
      ...item,
      exists: Boolean(item.packageDir && fs.existsSync(item.packageDir)),
      exeExists: Boolean(item.exePath && fs.existsSync(item.exePath)),
      zipExists: Boolean(item.zipPath && fs.existsSync(item.zipPath)),
    }));
  } catch {
    return [];
  }
}

async function RecordBuildHistory(outputRoot, record) {
  const dir = path.resolve(outputRoot);
  await fsp.mkdir(dir, { recursive: true });
  const indexFile = path.join(dir, "builds-index.json");
  const existing = ReadBuildHistory(dir).map(({ exists, exeExists, zipExists, ...rest }) => rest);
  const next = [record, ...existing.filter((item) => item.buildId !== record.buildId)].slice(0, 30);
  const tmpFile = `${indexFile}.${Date.now()}.tmp`;
  await fsp.writeFile(tmpFile, JSON.stringify({ schema: "blanks.windowsBuildsIndex/1", updatedAt: new Date().toISOString(), builds: next }, null, 2) + "\n", "utf8");
  await fsp.rename(tmpFile, indexFile);
}

/** 启动已打出的 Windows .exe --smoke-test 做真实开机与零报错验证。 */
export async function VerifyPackagedWindowsBuild(exePath, { query = "audio=0", timeoutMs = 45000 } = {}) {
  const resolved = path.resolve(exePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`待验收的可执行文件不存在：${resolved}`);
  }
  const reportFile = path.join(os.tmpdir(), `WinPackSmokeReport-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.json`);
  try {
    const args = ["--smoke-test", `--smoke-report=${reportFile}`, `--smoke-timeout=${timeoutMs}`];
    if (query) args.push(`--smoke-query=${query}`);
    const exitCode = await new Promise((resolve, reject) => {
      const child = spawn(resolved, args, {
        cwd: path.dirname(resolved),
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        reject(new Error(`冒烟验收超时（${timeoutMs} ms）`));
      }, timeoutMs + 15000);
      child.on("error", (err) => { clearTimeout(timer); reject(err); });
      child.on("close", (code) => { clearTimeout(timer); resolve(code ?? 1); });
    });
    let report = null;
    if (fs.existsSync(reportFile)) {
      report = JSON.parse(fs.readFileSync(reportFile, "utf8"));
    }
    return {
      ok: exitCode === 0 && Boolean(report?.ok),
      exitCode,
      report,
    };
  } finally {
    await fsp.rm(reportFile, { force: true }).catch(() => {});
  }
}

/** 探测打包环境状态（供控制中心工具与 CLI 诊断使用）。 */
export function InspectPackagerEnvironment(repoRoot = DEFAULT_REPO_ROOT, {
  outputDir = DefaultOutputRoot(),
  electronVersion = DEFAULT_ELECTRON_VERSION,
  electronCacheDir = DefaultElectronCacheDir(),
  gpuCacheDir = DefaultGpuCacheDir("taierzhuang1938"),
} = {}) {
  const nodeModulesDir = ResolveSharedNodeModules(repoRoot);
  const HasDep = (name) => Boolean(nodeModulesDir && fs.existsSync(path.join(nodeModulesDir, name, "package.json")));
  const electronCache = InspectElectronCache({ version: electronVersion, arch: "x64", cacheDir: electronCacheDir });
  let gpuCacheFiles = 0;
  try {
    if (fs.existsSync(gpuCacheDir)) gpuCacheFiles = fs.readdirSync(gpuCacheDir).length;
  } catch { gpuCacheFiles = 0; }
  return {
    platform: process.platform,
    arch: process.arch,
    nodeVersion: process.version,
    repoRoot: path.resolve(repoRoot),
    gitRevision: GitRevision(repoRoot),
    defaultOutputDir: path.resolve(outputDir),
    electronVersion,
    electronCache,
    gpuCache: { dir: path.resolve(gpuCacheDir), entries: gpuCacheFiles },
    dependencies: {
      nodeModulesDir,
      esbuild: HasDep("esbuild"),
      sharp: HasDep("sharp"),
      basis: HasDep("@gpu-tex-enc/basis"),
    },
    profiles: BUILTIN_PROFILES,
    buildModes: BUILD_MODES,
    sourceModes: SOURCE_MODES,
    windowModes: WINDOW_MODES,
    recentBuilds: ReadBuildHistory(outputDir),
  };
}

function BuildPlayerReadme(manifest, config) {
  return [
    `${manifest.appName} (Windows 独立桌面版 v${manifest.version})`,
    "============================================================",
    "",
    `启动方式：双击当前目录下的 ${manifest.exeName}.exe 即可直接开始游戏。`,
    "常用快捷键：",
    "  - F11 或 Alt + Enter ：切换全屏 / 窗口模式",
    "  - Alt + F4           ：退出游戏",
    "",
    `存档与设置位置：${config.portableUserData ? "当前游戏目录下的 UserData 文件夹（绿色便携存档）" : `%APPDATA%\\${manifest.productName}（重装或覆盖游戏目录不会丢失进度）`}`,
    `构建信息：${manifest.buildId} | 模式 ${manifest.mode} | 提交 ${manifest.gitRevision} | Electron ${manifest.electronVersion}`,
    "",
  ].join("\r\n");
}

/**
 * 执行一次完整的 Windows 独立游戏打包。
 * 返回完整产物清单，供控制中心界面、CLI 与外部自动化脚本直接消费。
 */
export async function PackageWindowsGame(rawOptions = {}, {
  repoRoot = DEFAULT_REPO_ROOT,
  onProgress = null,
  onLog = null,
  signal = null,
  dryRun = false,
} = {}) {
  const startedAt = Date.now();
  const checked = ValidateAndNormalizePackageConfig(rawOptions);
  if (!checked.ok) {
    throw new Error(`打包配置校验失败：\n  - ${checked.errors.join("\n  - ")}`);
  }
  const config = checked.config;
  const resolvedRepo = path.resolve(repoRoot);
  const outputRoot = path.resolve(config.outputDir || DefaultOutputRoot());
  AssertSafeOutputRoot(outputRoot, resolvedRepo);

  const electronCacheDir = path.resolve(config.electronCacheDir || DefaultElectronCacheDir());
  const gpuCacheDir = path.resolve(config.gpuCacheDir || DefaultGpuCacheDir(config.profileId));
  const nodeModulesDir = ResolveSharedNodeModules(resolvedRepo);
  const revision = GitRevision(resolvedRepo);
  const stamp = FormatTimestamp(new Date(startedAt));
  const buildId = `${config.exeName}-${config.mode}-${stamp}`;
  const folderName = config.buildName || `${config.exeName}-win32-x64-v${config.version}-${config.mode}-${stamp}`;
  const packageDir = path.join(outputRoot, folderName);
  const exePath = path.join(packageDir, `${config.exeName}.exe`);
  const zipPath = config.createZip ? path.join(outputRoot, `${folderName}.zip`) : null;

  const plan = {
    buildId,
    folderName,
    profileId: config.profileId,
    pipeline: config.pipeline,
    mode: config.mode,
    sourceMode: config.sourceMode,
    stripDevTools: config.stripDevTools,
    createZip: config.createZip,
    verifyExe: config.verifyExe,
    electronVersion: config.electronVersion,
    outputRoot,
    packageDir,
    exePath,
    zipPath,
    gpuCacheDir,
    electronCacheDir,
    nodeModulesDir,
    gitRevision: revision,
    cliCommand: FormatCliCommand(config),
  };

  if (dryRun) {
    return { ok: true, dryRun: true, config, plan };
  }

  const Progress = (phase, percent, message, detail = null) => {
    onProgress?.({ phase, percent, message, detail });
    onLog?.(`[${phase}] ${message}`, "info");
  };

  if (config.pipeline === "taierzhuang" && (!nodeModulesDir || !fs.existsSync(path.join(nodeModulesDir, "esbuild", "package.json")))) {
    throw new Error("未找到 esbuild 依赖（请先在仓库根执行 npm install，或通过 WINDOWS_PACKAGER_NODE_MODULES 指定 node_modules）");
  }
  if (config.pipeline === "taierzhuang" && config.mode === "release" && (!nodeModulesDir || !fs.existsSync(path.join(nodeModulesDir, "sharp", "package.json")))) {
    throw new Error("完整发布模式（release）需要 sharp 与 @gpu-tex-enc/basis 依赖，请先执行 npm install");
  }

  await fsp.mkdir(outputRoot, { recursive: true });
  const stagingRoot = path.join(outputRoot, ".staging", buildId);
  const siteDir = path.join(stagingRoot, "site");
  const pkgStagingDir = path.join(stagingRoot, "package");
  await fsp.rm(stagingRoot, { recursive: true, force: true });
  await fsp.mkdir(stagingRoot, { recursive: true });

  const stepStats = {};
  try {
    // --- 阶段 1：准备游戏源码与发布裁剪 ---------------------------------------------
    CheckAbort(signal);
    Progress("stage", 5, `准备游戏内容（管线 ${config.pipeline}，模式 ${config.mode}，来源 ${config.sourceMode}）…`);
    if (config.pipeline === "taierzhuang") {
      if (config.sourceMode === "git-head") {
        await StageTaierzhuangFromGitHead(resolvedRepo, siteDir, { signal });
      } else {
        await StageTaierzhuangFromWorktree(resolvedRepo, siteDir, { mode: config.mode, signal, onLog });
      }
      const pruned = Prune(siteDir);
      const savedBytes = pruned.reduce((sum, item) => sum + item.bytes, 0);
      stepStats.prunedBytes = savedBytes;
      Progress("stage", 18, `首次发布裁剪完成（剔除非运行文件 ${(savedBytes / 1048576).toFixed(1)} MiB）`);

      // --- 阶段 2：GPU 纹理编译（仅 release 模式） ------------------------------------
      const txSiteDir = path.join(siteDir, "Taierzhuang1938");
      if (config.mode === "release") {
        CheckAbort(signal);
        await fsp.mkdir(gpuCacheDir, { recursive: true });
        Progress("assets", 24, `编译 PC GPU 发布贴图与模型（缓存目录：${gpuCacheDir}）…`);
        await RunNodeStep(
          path.join(resolvedRepo, "Taierzhuang1938", "Script_BuildPublishAssets.mjs"),
          ["--desktop-only", "--output-dir", txSiteDir, "--cache-dir", gpuCacheDir],
          { cwd: resolvedRepo, nodeModulesDir, onLog, signal }
        );
        Progress("assets", 46, "独立校验发布贴图与嵌入模型…");
        await RunNodeStep(
          path.join(resolvedRepo, "Taierzhuang1938", "Script_ValidatePublishAssets.mjs"),
          ["--output-dir", txSiteDir],
          { cwd: resolvedRepo, nodeModulesDir, onLog, signal }
        );
        const reportPath = path.join(txSiteDir, "Data_AssetPublishReport.json");
        if (fs.existsSync(reportPath)) {
          const rep = JSON.parse(fs.readFileSync(reportPath, "utf8"));
          stepStats.publishAssets = { summary: rep.summary, cache: rep.cache };
        }
      } else {
        Progress("assets", 30, "快速试玩模式：跳过 GPU 纹理重编，保留源 WebP / GLB 资源");
      }

      // --- 阶段 3：import map 内容盖戳 + esbuild 合并打包 -----------------------------
      CheckAbort(signal);
      Progress("bundle", 52, "按内容为 import map 与模块入口盖戳…");
      await RunNodeStep(
        path.join(resolvedRepo, "Taierzhuang1938", "Script_StampImportMaps.mjs"),
        ["--output-dir", txSiteDir],
        { cwd: resolvedRepo, nodeModulesDir, onLog, signal }
      );

      Progress("bundle", 60, `构建生产浏览器模块包（${config.stripDevTools ? "已剔除开发与调试工具" : "保留内置开发工具"}）…`);
      const bundleArgs = ["--deploy", "--output-dir", txSiteDir];
      bundleArgs.push(config.stripDevTools ? "--strip-dev-tools" : "--keep-dev-tools");
      const bundleOut = await RunNodeStep(
        path.join(resolvedRepo, "Taierzhuang1938", "Script_BuildBrowserBundle.mjs"),
        bundleArgs,
        { cwd: resolvedRepo, nodeModulesDir, onLog, signal }
      );
      stepStats.bundleLog = bundleOut.stdoutTail.trim().split(/\r?\n/).at(-1) || "";

      // 最终裁剪与发布范围校验
      Prune(siteDir);
      ScopePublication(siteDir, { revision });
      const scopeProblems = CheckPublication(siteDir);
      if (scopeProblems.length) {
        throw new Error(`发布范围校验未通过：\n  ${scopeProblems.slice(0, 10).join("\n  ")}`);
      }
      Progress("bundle", 68, "游戏包内容裁剪与范围校验通过");
    } else {
      const sourceDir = path.isAbsolute(config.sourceDir) ? config.sourceDir : path.resolve(resolvedRepo, config.sourceDir);
      await StageStaticProject(sourceDir, siteDir, { exclude: config.exclude, signal, onLog });
      const entryFile = path.join(siteDir, config.entryRoute.replace(/^\/+/, ""));
      if (!fs.existsSync(entryFile)) {
        throw new Error(`入口文件在暂存站点中不存在：${config.entryRoute}`);
      }
      Progress("bundle", 68, "静态游戏站点暂存完成");
    }

    // --- 阶段 4：Electron 运行时与游戏图标 -------------------------------------------
    CheckAbort(signal);
    Progress("electron", 70, `准备 Electron v${config.electronVersion} Windows 运行时…`);
    const electronRuntime = await EnsureElectronRuntime({
      version: config.electronVersion,
      arch: "x64",
      cacheDir: electronCacheDir,
      electronZipPath: config.electronZipPath,
      signal,
      onProgress: (ev) => {
        const mapped = typeof ev.percent === "number" ? 70 + Math.round(ev.percent * 0.12) : 74;
        onProgress?.({ phase: "electron", percent: mapped, message: ev.message, detail: ev });
        onLog?.(`[electron] ${ev.message}`, "info");
      },
    });
    stepStats.electronFromCache = electronRuntime.fromCache;

    const iconPaths = config.iconSources.map((src) => (path.isAbsolute(src) ? src : path.resolve(resolvedRepo, src)));
    const sharpModule = TryLoadOptionalPackage("sharp", nodeModulesDir);
    const iconFiles = await PrepareGameIconFiles(iconPaths, { sharpModule });
    if (iconFiles) {
      onLog?.(`[icon] 已生成多分辨率图标（${iconFiles.entries.map((e) => `${e.width}x${e.height}`).join(", ") || "PNG"}）`);
    }

    // --- 阶段 5：组装 Windows 独立绿色包体 -------------------------------------------
    CheckAbort(signal);
    Progress("assemble", 84, `组装 Windows 包体目录（${folderName}）…`);
    await fsp.cp(electronRuntime.unpackedDir, pkgStagingDir, { recursive: true, force: true });
    await fsp.rm(path.join(pkgStagingDir, "resources", "default_app.asar"), { force: true });

    const stagedExePath = path.join(pkgStagingDir, `${config.exeName}.exe`);
    const rawElectronExe = path.join(pkgStagingDir, "electron.exe");
    if (path.resolve(rawElectronExe).toLowerCase() !== path.resolve(stagedExePath).toLowerCase()) {
      await fsp.rename(rawElectronExe, stagedExePath);
    }

    const patchResult = await PatchWindowsExecutableResources(stagedExePath, {
      icoBuffer: iconFiles?.icoBuffer || null,
      versionInfo: {
        version: config.version,
        fileVersion: config.version,
        productVersion: config.version,
        companyName: config.companyName,
        fileDescription: config.fileDescription,
        internalName: config.exeName,
        legalCopyright: config.legalCopyright,
        originalFilename: `${config.exeName}.exe`,
        productName: config.appName,
      },
    });
    stepStats.pePatch = patchResult;
    if (patchResult.patched) {
      onLog?.(`[assemble] 已写入 ${config.exeName}.exe 应用图标（${patchResult.iconCount} 帧）与 Windows 文件版本信息`);
    } else {
      onLog?.(`[assemble] PE 资源修补跳过：${patchResult.reason}`, "warn");
    }

    const manifest = {
      schema: "blanks.windowsAppManifest/1",
      buildId,
      profileId: config.profileId,
      pipeline: config.pipeline,
      mode: config.mode,
      sourceMode: config.sourceMode,
      appId: config.appId,
      appName: config.appName,
      productName: config.productName,
      exeName: config.exeName,
      version: config.version,
      electronVersion: config.electronVersion,
      gitRevision: revision,
      builtAt: new Date().toISOString(),
      scheme: "app",
      entryRoute: config.entryRoute,
      stripDevTools: config.stripDevTools,
      allowDevTools: config.allowDevToolsShortcut,
      portableUserData: config.portableUserData,
      window: config.window,
      smokeCheck: config.smokeCheck,
    };

    const gameDest = path.join(pkgStagingDir, "resources", "game");
    await fsp.rename(siteDir, gameDest);
    await WriteElectronShellFiles(path.join(pkgStagingDir, "resources", "app"), manifest, {
      icoBuffer: iconFiles?.icoBuffer || null,
      pngBuffer: iconFiles?.pngBuffer || null,
    });
    await fsp.writeFile(path.join(pkgStagingDir, "README_Windows.txt"), BuildPlayerReadme(manifest, config), "utf8");

    // 原子落盘到最终输出目录
    await fsp.rm(packageDir, { recursive: true, force: true });
    await fsp.rename(pkgStagingDir, packageDir);
    const stats = await DirectoryStats(packageDir);

    // --- 阶段 6：可选冒烟验收 --------------------------------------------------------
    let smokeResult = null;
    if (config.verifyExe) {
      CheckAbort(signal);
      Progress("verify", 91, `启动 ${config.exeName}.exe 执行自动静音冒烟验收…`);
      smokeResult = await VerifyPackagedWindowsBuild(exePath, {
        query: config.smokeCheck.query,
        timeoutMs: config.smokeCheck.timeoutMs,
      });
      if (!smokeResult.ok) {
        throw new Error(`打包产物冒烟验收未通过：${JSON.stringify(smokeResult.report || { exitCode: smokeResult.exitCode }).slice(0, 600)}`);
      }
      onLog?.(`[verify] 冒烟验收通过（耗时 ${smokeResult.report?.durationMs ?? "?"} ms，零控制台报错）`);
    }

    // --- 阶段 7：可选生成 .zip 压缩包 ------------------------------------------------
    let zipSizeBytes = null;
    if (config.createZip && zipPath) {
      CheckAbort(signal);
      Progress("zip", 95, `正在压缩生成分发包 ${path.basename(zipPath)}…`);
      await CreateZipArchive(packageDir, zipPath, { signal });
      zipSizeBytes = fs.statSync(zipPath).size;
      onLog?.(`[zip] 分发压缩包已生成：${(zipSizeBytes / 1048576).toFixed(1)} MiB`);
    }

    const durationMs = Date.now() - startedAt;
    const receipt = {
      ok: true,
      buildId,
      folderName,
      profileId: config.profileId,
      pipeline: config.pipeline,
      mode: config.mode,
      sourceMode: config.sourceMode,
      appName: config.appName,
      exeName: config.exeName,
      version: config.version,
      electronVersion: config.electronVersion,
      stripDevTools: config.stripDevTools,
      portableUserData: config.portableUserData,
      windowMode: config.window.mode,
      gitRevision: revision,
      builtAt: manifest.builtAt,
      durationMs,
      outputRoot,
      packageDir,
      exePath,
      zipPath,
      fileCount: stats.files,
      sizeBytes: stats.bytes,
      zipSizeBytes,
      smokeVerified: smokeResult ? smokeResult.ok : null,
      smokeReport: smokeResult?.report || null,
      stepStats,
      cliCommand: FormatCliCommand(config),
    };

    await fsp.writeFile(path.join(packageDir, "Data_WindowsBuild.json"), JSON.stringify(receipt, null, 2) + "\n", "utf8");
    await RecordBuildHistory(outputRoot, receipt);
    Progress("done", 100, `Windows 打包完成：${exePath}（${(stats.bytes / 1048576).toFixed(1)} MiB，耗时 ${(durationMs / 1000).toFixed(1)}s）`);
    return receipt;
  } finally {
    await fsp.rm(stagingRoot, { recursive: true, force: true }).catch(() => {});
  }
}

const CLI_HELP = `Windows 游戏一键打包工具（Electron 独立桌面壳，支持绿色目录与 .zip 分发包）

用法：
  node scripts/Script_WindowsPackager.mjs [选项]

常用示例：
  node scripts/Script_WindowsPackager.mjs                                         # 默认快速试玩包 + .zip（《台儿庄：血战滕县》）
  node scripts/Script_WindowsPackager.mjs --mode=release --source=git-head --zip  # 完整发布包（含 PC GPU 纹理压缩 + 校验 + 剔除开发工具）
  node scripts/Script_WindowsPackager.mjs --mode=fast --keep-dev-tools --no-zip   # 内部 QA 快速包（保留内置开发工具，仅输出目录）
  node scripts/Script_WindowsPackager.mjs --config=MyGame.winpack.json --zip      # 复用打包引擎打包任意自定义静态 Web 游戏

选项：
  --profile=<id>          内置预设（默认 taierzhuang1938）
  --config=<file.json>    加载自定义项目 JSON 配置文件（可复用至任意项目）
  --mode=fast|release     打包模式：fast（快速试玩包）或 release（完整 PC 发布包）
  --source=worktree|git-head  源码来源：当前工作区 或 Git HEAD 快照
  --strip-dev-tools       剔除开发与调试工具（默认）
  --keep-dev-tools        保留内置开发工具（适合内部 QA 测试包）
  --zip / --no-zip        是否同时生成 .zip 压缩包（默认开启）
  --verify                打包后自动以静音模式启动 .exe 冒烟验收
  --portable-data         存档与配置放在包体目录 ./UserData/ 下（绿色便携）
  --window-mode=<m>       窗口模式：windowed | maximized | fullscreen
  --window-size=<W>x<H>   窗口初始分辨率（如 1600x900）
  --app-name=<name>       窗口标题与产品显示名
  --exe-name=<name>       输出可执行文件名（不含 .exe）
  --version=<semver>      包体版本号（如 0.1.0）
  --output-dir=<dir>      输出根目录（默认 %LOCALAPPDATA%\\BlanksTools\\WindowsBuilds）
  --electron-version=<v>  Electron 版本号（默认 ${DEFAULT_ELECTRON_VERSION}）
  --electron-zip=<path>   离线指定本地 Electron zip 或已解压目录
  --list-profiles         列出内置预设与本机环境状态
  --dry-run               只校验参数并打印构建计划，不实际落盘
  --help, -h              显示本说明`;

export function ParseCliArgs(argv) {
  const opts = {};
  const flags = { help: false, listProfiles: false, dryRun: false, configFile: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const ValueOf = (prefix) => (arg.startsWith(`${prefix}=`) ? arg.slice(prefix.length + 1) : (arg === prefix ? argv[++i] : null));
    if (arg === "--help" || arg === "-h") { flags.help = true; continue; }
    if (arg === "--list-profiles") { flags.listProfiles = true; continue; }
    if (arg === "--dry-run") { flags.dryRun = true; continue; }
    if (arg === "--strip-dev-tools") { opts.stripDevTools = true; continue; }
    if (arg === "--keep-dev-tools") { opts.stripDevTools = false; continue; }
    if (arg === "--zip") { opts.createZip = true; continue; }
    if (arg === "--no-zip") { opts.createZip = false; continue; }
    if (arg === "--verify") { opts.verifyExe = true; continue; }
    if (arg === "--no-verify") { opts.verifyExe = false; continue; }
    if (arg === "--portable-data") { opts.portableUserData = true; continue; }
    if (arg === "--allow-devtools-shortcut") { opts.allowDevToolsShortcut = true; continue; }

    let val;
    if ((val = ValueOf("--config")) !== null) { flags.configFile = val; continue; }
    if ((val = ValueOf("--profile")) !== null) { opts.profileId = val; continue; }
    if ((val = ValueOf("--mode")) !== null) { opts.mode = val; continue; }
    if ((val = ValueOf("--source")) !== null) { opts.sourceMode = val; continue; }
    if ((val = ValueOf("--window-mode")) !== null) { opts.windowMode = val; continue; }
    if ((val = ValueOf("--window-size")) !== null) {
      const m = /^(\d+)x(\d+)$/i.exec(val);
      if (!m) throw new Error(`--window-size 格式无效（示例 1600x900）：${val}`);
      opts.width = Number(m[1]);
      opts.height = Number(m[2]);
      continue;
    }
    if ((val = ValueOf("--app-name")) !== null) { opts.appName = val; continue; }
    if ((val = ValueOf("--exe-name")) !== null) { opts.exeName = val; continue; }
    if ((val = ValueOf("--version")) !== null) { opts.version = val; continue; }
    if ((val = ValueOf("--output-dir")) !== null) { opts.outputDir = val; continue; }
    if ((val = ValueOf("--electron-version")) !== null) { opts.electronVersion = val; continue; }
    if ((val = ValueOf("--electron-zip")) !== null) { opts.electronZipPath = val; continue; }
    if ((val = ValueOf("--gpu-cache-dir")) !== null) { opts.gpuCacheDir = val; continue; }
    if ((val = ValueOf("--electron-cache-dir")) !== null) { opts.electronCacheDir = val; continue; }
    if ((val = ValueOf("--build-name")) !== null) { opts.buildName = val; continue; }
    throw new Error(`未知参数：${arg}（使用 --help 查看用法）`);
  }
  return { opts, flags };
}

async function Main(argv) {
  const { opts, flags } = ParseCliArgs(argv);
  if (flags.help) {
    console.log(CLI_HELP);
    return;
  }
  if (flags.listProfiles) {
    console.log(JSON.stringify(InspectPackagerEnvironment(DEFAULT_REPO_ROOT), null, 2));
    return;
  }
  let merged = { ...opts };
  if (flags.configFile) {
    const file = path.resolve(flags.configFile);
    const loaded = JSON.parse(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
    // 配置文件里的相对路径按配置文件所在目录解析，确保跨项目复用顺畅
    const configDir = path.dirname(file);
    if (loaded.sourceDir && !path.isAbsolute(loaded.sourceDir)) {
      loaded.sourceDir = path.resolve(configDir, loaded.sourceDir);
    }
    if (Array.isArray(loaded.iconSources)) {
      loaded.iconSources = loaded.iconSources.map((p) => (path.isAbsolute(p) ? p : path.resolve(configDir, p)));
    }
    merged = { ...loaded, ...opts };
  }
  const result = await PackageWindowsGame(merged, {
    repoRoot: DEFAULT_REPO_ROOT,
    dryRun: flags.dryRun,
    onLog: (line, level) => {
      if (level === "warn") console.warn(line);
      else console.log(line);
    },
  });
  console.log(JSON.stringify(result, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  Main(process.argv.slice(2)).catch((error) => {
    console.error("[winpack] 打包失败：", error.message || error);
    process.exitCode = 1;
  });
}
