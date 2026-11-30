# Windows 平台一键打包工具与复用接口

面向《台儿庄：血战滕县》以及后续任意 WebGL / HTML5 项目的独立 Windows 桌面包体构建方案：基于 Electron 独立运行时（自带固定版 Chromium，零外部环境依赖），产出可直接双击运行的绿色目录（`<ExeName>.exe`）与可选 `.zip` 分发压缩包。

## 1. 入口一览

| 入口 | 用途 | 路径 / 命令 |
| --- | --- | --- |
| 控制中心图形工具 | 一键点击打包、实时日志、打开目录 / 启动试玩 / 冒烟验收 | 控制中心 → **资产** → **Windows 打包工具**（`Taierzhuang1938/AdvancedTools/Tool_WindowsPackager.html`） |
| 命令行 CLI | 脚本 / CI / 批处理直接出包 | `node scripts/Script_WindowsPackager.mjs` |
| 程序化 JS API | 供其他 Node 脚本或构建管线直接调用 | `import { PackageWindowsGame } from "./scripts/Script_WindowsPackager.mjs"` |
| 本机 HTTP API | 控制中心或外部本地工具调用（仅回环同源） | `GET /__winpack/status`、`POST /__winpack/build`、`GET /__winpack/jobs/<id>` 等 |

## 2. 两种打包模式（滕县默认预设）

| 模式 | 适用场景 | 流程 |
| --- | --- | --- |
| `fast`（快速试玩包） | 日常内测、边改边打（数十秒） | 拷贝源码 → `Script_PublishPrune` 裁剪 → `Script_StampImportMaps` 盖戳 → `Script_BuildBrowserBundle --deploy [--strip-dev-tools]` → 组装 Electron `.exe`（含专属图标与版本信息）→ 可选 `.zip` |
| `release`（完整发布包） | 正式对外分发（对齐线上 PC 口径） | 在 `fast` 基础上额外执行 `Script_BuildPublishAssets --desktop-only`（增量本地 GPU 缓存）与 `Script_ValidatePublishAssets` 独立核验；默认 `sourceMode=git-head` 与 `--strip-dev-tools` |

## 3. 常用 CLI 命令

```bash
# 1. 快速试玩包（默认：当前工作区 + 剔除开发工具 + 生成 .zip）
node scripts/Script_WindowsPackager.mjs

# 2. 完整发布包（Git HEAD 干净快照 + PC GPU 纹理压缩缓存 + 冒烟验收 + .zip）
node scripts/Script_WindowsPackager.mjs --mode=release --source=git-head --strip-dev-tools --zip --verify

# 3. 内部 QA 快速包（保留内置开发工具、不打压缩包）
node scripts/Script_WindowsPackager.mjs --mode=fast --keep-dev-tools --no-zip

# 4. 查看本机环境状态与内置预设
node scripts/Script_WindowsPackager.mjs --list-profiles

# 5. 只预览计划，不落盘
node scripts/Script_WindowsPackager.mjs --dry-run
```

## 4. 跨项目复用指南

打包引擎与《血战滕县》解耦；任何其他静态 Web 游戏项目只需提供一份 JSON 配置（`schema: "blanks.windowsPackager/1"`, `pipeline: "static"`）即可复用整套 Electron 桌面壳、图标/PE 属性修补、ZIP 归档与静音冒烟验收：

```json
{
  "schema": "blanks.windowsPackager/1",
  "id": "my-next-game",
  "pipeline": "static",
  "appId": "com.bentleyblanks.mynextgame",
  "appName": "我的下一款游戏",
  "productName": "MyNextGame",
  "exeName": "MyNextGame",
  "version": "1.0.0",
  "entryRoute": "/index.html",
  "sourceDir": "./dist",
  "exclude": ["**/*.map", "_shots/"],
  "iconSources": ["./icon_256.png", "./icon_32.png", "./icon_16.png"],
  "windowMode": "windowed",
  "width": 1280,
  "height": 720,
  "createZip": true,
  "verifyExe": true
}
```

执行：

```bash
node scripts/Script_WindowsPackager.mjs --config=path/to/MyNextGame.winpack.json
```

或在 Node 脚本中直接调用：

```js
import { PackageWindowsGame } from "./scripts/Script_WindowsPackager.mjs";

const receipt = await PackageWindowsGame({
  profileId: "my-next-game",
  pipeline: "static",
  appName: "我的下一款游戏",
  exeName: "MyNextGame",
  version: "1.0.0",
  entryRoute: "/index.html",
  sourceDir: "D:/Projects/MyNextGame/dist",
  createZip: true,
});
console.log(receipt.exePath, receipt.zipPath);
```

## 5. 运行时特性与缓存位置

- **Electron 缓存**：默认存放在 `%LOCALAPPDATA%\BlanksTools\WindowsPackager\electron-cache\`（按 `SHASUMS256.txt` 校验，首次自动从 npmmirror 下载并支持 GitHub 回退，后续打包直接离线复用；亦可通过 `--electron-zip=<path>` 或 `WINDOWS_PACKAGER_ELECTRON_ZIP` 离线指定）。
- **GPU 纹理增量缓存**：`%LOCALAPPDATA%\BlanksTools\WindowsPackager\gpu-cache\<profileId>\`。
- **默认输出目录**：`%LOCALAPPDATA%\BlanksTools\WindowsBuilds\`（位于仓库之外，避免大包体进入 Git）。
- **固定安全源**：运行壳通过特权协议 `app://game.local/` 直接本地流式提供静态资源（支持 `Range`、`WASM`、`GLB`、`KTX2`），零端口监听、无防火墙弹窗，且 `localStorage` 存档跨次启动稳定保留（默认在 `%APPDATA%\<productName>`，开启 `--portable-data` 时位于包体 `./UserData/`）。
- **窗口快捷键与宿主桥**：支持 `F11` / `Alt+Enter` 切换全屏；页面可通过 `window.DesktopGameHost` 调用 `quit()`、`toggleFullscreen()`、`getBuildInfo()`。
- **自动冒烟验收**：可执行 `<ExeName>.exe --smoke-test --smoke-report=<json>`（自动静音并核验 `app://game.local` 加载、WebGL 画布、`localStorage` 与零报错）。
