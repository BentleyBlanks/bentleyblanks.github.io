// Windows 平台游戏打包配置与预设（纯数据与纯校验，Node 与浏览器工具页共用，零 Node/DOM 依赖）。
//
// 复用口径：
//   - 内置预设（BUILTIN_PROFILES）默认面向《台儿庄：血战滕县》（pipeline: "taierzhuang"），
//     复用仓库现有的 PC 发布裁剪、可选 GPU 纹理编译、import map 盖戳与 esbuild 打包管线；
//   - 外部或后续项目可通过自定义配置文件（schema: "blanks.windowsPackager/1", pipeline: "static"）
//     或直接调用 Script_WindowsPackager.PackageWindowsGame(config) 复用整套 Electron 壳、图标/PE 元数据修补、
//     ZIP 归档与冒烟验证流程。

export const PACKAGER_SCHEMA = "blanks.windowsPackager/1";

export const DEFAULT_ELECTRON_VERSION = "45.5.0";

export const DEFAULT_ELECTRON_MIRRORS = Object.freeze([
  "https://npmmirror.com/mirrors/electron/",
  "https://github.com/electron/electron/releases/download/",
]);

export const BUILD_MODES = Object.freeze([
  Object.freeze({
    id: "fast",
    label: "快速试玩包",
    hint: "跳过 GPU 纹理重编，保留完整裁剪、模块盖戳与 esbuild 合并；适合本地快速出包试玩（数十秒内）",
  }),
  Object.freeze({
    id: "release",
    label: "完整发布包",
    hint: "执行完整 PC GPU 纹理编译（本地增量缓存）+ 独立校验 + 裁剪 + esbuild 打包，对齐线上 PC 发布口径",
  }),
]);

export const SOURCE_MODES = Object.freeze([
  Object.freeze({
    id: "worktree",
    label: "当前工作区",
    hint: "打包当前检出目录里的最新代码与改动（含未提交编辑）",
  }),
  Object.freeze({
    id: "git-head",
    label: "Git HEAD 快照",
    hint: "通过 git archive HEAD 打包干净提交，可复现、不受本地临时文件干扰",
  }),
]);

export const WINDOW_MODES = Object.freeze([
  Object.freeze({ id: "windowed", label: "窗口模式", hint: "按指定分辨率启动窗口，支持 F11 / Alt+Enter 切换全屏" }),
  Object.freeze({ id: "maximized", label: "最大化窗口", hint: "启动即最大化窗口，支持 F11 / Alt+Enter 切换全屏" }),
  Object.freeze({ id: "fullscreen", label: "全屏模式", hint: "启动即进入全屏，可按 F11 / Alt+Enter 切回窗口" }),
]);

export const PIPELINE_IDS = Object.freeze(["taierzhuang", "static"]);

export const BUILTIN_PROFILES = Object.freeze([
  Object.freeze({
    id: "taierzhuang1938",
    label: "《台儿庄：血战滕县》",
    description: "复用滕县 PC 发布管线（发布白名单裁剪 / 可选 PC GPU 纹理编译 / import map 盖戳 / esbuild 合并 / 剔除开发工具），生成独立 Electron Windows 包体。",
    pipeline: "taierzhuang",
    appId: "com.bentleyblanks.taierzhuang1938",
    appName: "台儿庄：血战滕县",
    productName: "Taierzhuang1938",
    exeName: "Taierzhuang1938",
    version: "0.1.0",
    companyName: "BentleyBlanks",
    fileDescription: "台儿庄：血战滕县 (Windows 独立桌面版)",
    legalCopyright: "Copyright © BentleyBlanks",
    entryRoute: "/Taierzhuang1938/index.html",
    sourcePaths: Object.freeze([
      "Taierzhuang1938",
      "Model/StrawSleepingMat/Model_StrawSleepingMatFlat.glb",
      "Model/StrawSleepingMat/Model_StrawSleepingMatRolled.glb",
    ]),
    iconSources: Object.freeze([
      "Taierzhuang1938/Icon_TabSeal180.png",
      "Taierzhuang1938/Icon_TabSeal32.png",
      "Taierzhuang1938/Icon_TabSeal16.png",
    ]),
    smokeCheck: Object.freeze({
      expectBootMainAlive: true,
      query: "audio=0",
      timeoutMs: 45000,
    }),
    defaults: Object.freeze({
      mode: "fast",
      sourceMode: "worktree",
      stripDevTools: true,
      createZip: true,
      verifyExe: false,
      windowMode: "windowed",
      width: 1280,
      height: 720,
      backgroundColor: "#08080a",
      portableUserData: false,
      allowDevToolsShortcut: false,
    }),
  }),
]);

export function FindBuiltinProfile(id = "taierzhuang1938") {
  return BUILTIN_PROFILES.find((item) => item.id === id) || null;
}

const EXE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const VERSION_RE = /^\d+\.\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.-]+)?$/;
const ELECTRON_VER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const APP_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{1,95}$/;
const RESERVED_WIN_NAME_RE = /^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;

function CleanString(value, fallback = "", maxLen = 160) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function CleanBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

function CleanInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

/**
 * 规范化并校验一份 Windows 打包配置（内置预设与自定义项目共用）。
 * 返回 { ok, errors, config }；不依赖 Node API，前端表单与后端/CLI 共享同一套校验规则。
 */
export function ValidateAndNormalizePackageConfig(input = {}) {
  const errors = [];
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, errors: ["打包配置必须是 JSON 对象"], config: null };
  }
  const profileId = CleanString(input.profileId ?? input.id, "taierzhuang1938", 64);
  const builtin = FindBuiltinProfile(profileId);
  const pipeline = CleanString(input.pipeline, builtin?.pipeline || "static", 32);
  if (!PIPELINE_IDS.includes(pipeline)) {
    errors.push(`不支持的打包管线 pipeline：${pipeline}（仅支持 ${PIPELINE_IDS.join(" / ")}）`);
  }

  const base = builtin || {
    id: profileId || "custom-game",
    label: CleanString(input.label ?? input.appName, "Custom Windows Game", 80),
    description: CleanString(input.description, "自定义静态 Web 游戏 Windows 打包配置", 240),
    pipeline: "static",
    appId: "com.bentleyblanks.customgame",
    appName: "Windows Game",
    productName: "WindowsGame",
    exeName: "Game",
    version: "0.1.0",
    companyName: "BentleyBlanks",
    fileDescription: "Windows Standalone Game",
    legalCopyright: "Copyright © BentleyBlanks",
    entryRoute: "/index.html",
    sourcePaths: [],
    iconSources: [],
    smokeCheck: { expectBootMainAlive: false, query: "audio=0", timeoutMs: 30000 },
    defaults: {
      mode: "fast",
      sourceMode: "worktree",
      stripDevTools: true,
      createZip: true,
      verifyExe: false,
      windowMode: "windowed",
      width: 1280,
      height: 720,
      backgroundColor: "#08080a",
      portableUserData: false,
      allowDevToolsShortcut: false,
    },
  };

  const defaults = base.defaults;
  const mode = CleanString(input.mode, defaults.mode, 24);
  if (!BUILD_MODES.some((item) => item.id === mode)) {
    errors.push(`打包模式 mode 无效：${mode}（仅支持 fast / release）`);
  }
  const sourceMode = CleanString(input.sourceMode, mode === "release" && input.sourceMode === undefined ? "git-head" : defaults.sourceMode, 24);
  if (!SOURCE_MODES.some((item) => item.id === sourceMode)) {
    errors.push(`源码来源 sourceMode 无效：${sourceMode}（仅支持 worktree / git-head）`);
  }
  const windowMode = CleanString(input.windowMode, defaults.windowMode, 24);
  if (!WINDOW_MODES.some((item) => item.id === windowMode)) {
    errors.push(`窗口模式 windowMode 无效：${windowMode}（仅支持 windowed / maximized / fullscreen）`);
  }

  const appName = CleanString(input.appName, base.appName, 120);
  const productName = CleanString(input.productName, base.productName || appName, 120);
  const exeName = CleanString(input.exeName, base.exeName, 64).replace(/\.exe$/i, "");
  if (!EXE_NAME_RE.test(exeName) || RESERVED_WIN_NAME_RE.test(exeName)) {
    errors.push("可执行文件名 exeName 须以字母或数字开头，仅含英文字母、数字、点、横线或下划线，且不能为 Windows 保留名");
  }
  const appId = CleanString(input.appId, base.appId, 96);
  if (!APP_ID_RE.test(appId)) {
    errors.push("appId 仅允许英文字母、数字、点、横线或下划线（如 com.studio.mygame）");
  }
  const version = CleanString(input.version, base.version, 40);
  if (!VERSION_RE.test(version)) {
    errors.push(`版本号 version 格式无效（示例 0.1.0 或 1.2.3）：${version}`);
  }
  const electronVersion = CleanString(input.electronVersion, DEFAULT_ELECTRON_VERSION, 40);
  if (!ELECTRON_VER_RE.test(electronVersion)) {
    errors.push(`Electron 版本格式无效（示例 ${DEFAULT_ELECTRON_VERSION}）：${electronVersion}`);
  }
  const entryRoute = CleanString(input.entryRoute, base.entryRoute, 240);
  if (!entryRoute.startsWith("/") || entryRoute.includes("..") || entryRoute.includes("\\")) {
    errors.push(`入口路径 entryRoute 必须是以 / 开头的站内路径且不含 ..：${entryRoute}`);
  }
  const backgroundColor = CleanString(input.backgroundColor, defaults.backgroundColor, 16);
  if (!COLOR_RE.test(backgroundColor)) {
    errors.push(`背景色 backgroundColor 必须是 6 位十六进制颜色（如 #08080a）：${backgroundColor}`);
  }
  const width = CleanInt(input.width, defaults.width, 640, 7680);
  const height = CleanInt(input.height, defaults.height, 480, 4320);

  const sourceDir = pipeline === "static" ? CleanString(input.sourceDir, "", 512) : CleanString(input.sourceDir, "", 512);
  if (pipeline === "static" && !sourceDir) {
    errors.push("自定义 static 管线必须指定 sourceDir（待打包的静态站点/构建目录）");
  }

  const exclude = Array.isArray(input.exclude)
    ? input.exclude.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
    : [];
  const iconSources = Array.isArray(input.iconSources)
    ? input.iconSources.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim())
    : [...base.iconSources];

  const stripDevTools = CleanBoolean(input.stripDevTools, defaults.stripDevTools);
  const createZip = CleanBoolean(input.createZip, defaults.createZip);
  const verifyExe = CleanBoolean(input.verifyExe, defaults.verifyExe);
  const portableUserData = CleanBoolean(input.portableUserData, defaults.portableUserData);
  const allowDevToolsShortcut = CleanBoolean(input.allowDevToolsShortcut, !stripDevTools && defaults.allowDevToolsShortcut);

  const config = {
    schema: PACKAGER_SCHEMA,
    profileId: base.id,
    label: CleanString(input.label, base.label, 80),
    pipeline,
    mode,
    sourceMode,
    appId,
    appName,
    productName,
    exeName,
    version,
    companyName: CleanString(input.companyName, base.companyName, 120),
    fileDescription: CleanString(input.fileDescription, base.fileDescription, 180),
    legalCopyright: CleanString(input.legalCopyright, base.legalCopyright, 180),
    entryRoute,
    sourceDir: sourceDir || null,
    sourcePaths: [...base.sourcePaths],
    exclude,
    iconSources,
    stripDevTools,
    createZip,
    verifyExe,
    portableUserData,
    allowDevToolsShortcut,
    electronVersion,
    electronZipPath: CleanString(input.electronZipPath, "", 512) || null,
    outputDir: CleanString(input.outputDir, "", 512) || null,
    gpuCacheDir: CleanString(input.gpuCacheDir, "", 512) || null,
    electronCacheDir: CleanString(input.electronCacheDir, "", 512) || null,
    buildName: CleanString(input.buildName, "", 96) || null,
    window: {
      mode: windowMode,
      width,
      height,
      resizable: CleanBoolean(input.resizable, true),
      backgroundColor,
    },
    smokeCheck: {
      expectBootMainAlive: CleanBoolean(input.smokeCheck?.expectBootMainAlive, base.smokeCheck.expectBootMainAlive),
      query: CleanString(input.smokeCheck?.query, base.smokeCheck.query, 160),
      timeoutMs: CleanInt(input.smokeCheck?.timeoutMs, base.smokeCheck.timeoutMs, 5000, 180000),
    },
  };

  return { ok: errors.length === 0, errors, config };
}

/** 将配置格式化为可复用的 CLI 命令（方便在工具页一键复制给 CI 或其他脚本）。 */
export function FormatCliCommand(config) {
  const parts = ["node", "scripts/Script_WindowsPackager.mjs"];
  if (config.profileId && FindBuiltinProfile(config.profileId)) {
    parts.push(`--profile=${config.profileId}`);
  }
  parts.push(`--mode=${config.mode}`);
  parts.push(`--source=${config.sourceMode}`);
  if (config.version) parts.push(`--version=${config.version}`);
  if (config.exeName) parts.push(`--exe-name=${config.exeName}`);
  parts.push(config.stripDevTools ? "--strip-dev-tools" : "--keep-dev-tools");
  parts.push(config.createZip ? "--zip" : "--no-zip");
  if (config.verifyExe) parts.push("--verify");
  if (config.portableUserData) parts.push("--portable-data");
  if (config.window?.mode && config.window.mode !== "windowed") parts.push(`--window-mode=${config.window.mode}`);
  if (config.window?.width && config.window?.height && (config.window.width !== 1280 || config.window.height !== 720)) {
    parts.push(`--window-size=${config.window.width}x${config.window.height}`);
  }
  if (config.outputDir) parts.push(`--output-dir="${config.outputDir}"`);
  return parts.join(" ");
}
