// Windows 打包工具的本机 HTTP 接口（挂载在 scripts/Script_LocalPreview.mjs 的 /__winpack/*）。
//
// 仅接受本机回环 + 本地 Host + 同源请求：
//   GET  /__winpack/status                 环境信息、预设列表、缓存状态、活动任务与最近出包记录
//   GET  /__winpack/jobs                   全部任务概要
//   GET  /__winpack/jobs/<id>              单个任务的实时阶段、进度、日志与产物结果
//   POST /__winpack/build                  启动一次 Windows 打包任务（互斥，执行中返回 409）
//   POST /__winpack/jobs/<id>/cancel       取消进行中的任务
//   POST /__winpack/download-electron      预下载并缓存 Electron 运行时
//   POST /__winpack/open-dir               在系统资源管理器打开指定历史包体目录（仅白名单历史 buildId）
//   POST /__winpack/launch                 直接启动指定历史包体 .exe 试玩（仅白名单历史 buildId）
//   POST /__winpack/verify                 对指定历史包体执行静音 --smoke-test 冒烟验收

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  DEFAULT_ELECTRON_VERSION,
  ValidateAndNormalizePackageConfig,
} from "./Data_WindowsPackagerProfiles.mjs";
import {
  DefaultOutputRoot,
  InspectPackagerEnvironment,
  PackageWindowsGame,
  ReadBuildHistory,
  VerifyPackagedWindowsBuild,
} from "./Script_WindowsPackager.mjs";
import { DefaultElectronCacheDir, EnsureElectronRuntime } from "./Script_WindowsElectronRuntime.mjs";

const PREFIX = "/__winpack";
const BODY_LIMIT = 512 * 1024;
const MAX_LOGS = 400;
const MAX_JOBS = 20;

function IsLocalRequest(request) {
  const remote = request.socket?.remoteAddress || "";
  if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) return false;
  try {
    const host = new URL(`http://${request.headers.host}`);
    if (!["127.0.0.1", "localhost", "[::1]"].includes(host.hostname)) return false;
    if (request.headers.origin && request.headers.origin !== host.origin) return false;
    if (request.headers["sec-fetch-site"] === "cross-site") return false;
    return true;
  } catch {
    return false;
  }
}

function SendJson(response, status, payload) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

async function ReadJsonBody(request) {
  const ct = String(request.headers["content-type"] || "").toLowerCase();
  if (ct && !ct.startsWith("application/json")) {
    const err = new Error("Content-Type 必须是 application/json");
    err.status = 415;
    throw err;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > BODY_LIMIT) {
      request.resume();
      const err = new Error("请求体超过 512 KB 上限");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      const err = new Error("请求体必须是 JSON 对象");
      err.status = 400;
      throw err;
    }
    return parsed;
  } catch (error) {
    if (error.status) throw error;
    const err = new Error("请求体不是合法 JSON");
    err.status = 400;
    throw err;
  }
}

function SerializeJob(job, { includeLogs = true } = {}) {
  if (!job) return null;
  return {
    id: job.id,
    kind: job.kind,
    state: job.state,
    phase: job.phase,
    percent: job.percent,
    message: job.message,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    config: job.config,
    result: job.result,
    error: job.error,
    logCount: job.logs.length,
    ...(includeLogs ? { logs: job.logs } : {}),
  };
}

function LookupHistoryBuild(buildId, outputDir = null) {
  if (typeof buildId !== "string" || !buildId.trim()) return null;
  const root = path.resolve(outputDir || DefaultOutputRoot());
  const history = ReadBuildHistory(root);
  return history.find((item) => item.buildId === buildId.trim()) || null;
}

async function UpdateHistorySmoke(outputRoot, buildId, verifyResult) {
  const dir = path.resolve(outputRoot || DefaultOutputRoot());
  const indexFile = path.join(dir, "builds-index.json");
  if (!fs.existsSync(indexFile)) return;
  try {
    const doc = JSON.parse(fs.readFileSync(indexFile, "utf8"));
    const builds = Array.isArray(doc?.builds) ? doc.builds : [];
    const hit = builds.find((b) => b.buildId === buildId);
    if (!hit) return;
    hit.smokeVerified = verifyResult.ok;
    hit.smokeReport = verifyResult.report || null;
    hit.smokeVerifiedAt = new Date().toISOString();
    const tmp = `${indexFile}.${Date.now()}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify({ ...doc, updatedAt: new Date().toISOString(), builds }, null, 2) + "\n", "utf8");
    await fsp.rename(tmp, indexFile);
    if (hit.packageDir && fs.existsSync(hit.packageDir)) {
      const receiptFile = path.join(hit.packageDir, "Data_WindowsBuild.json");
      if (fs.existsSync(receiptFile)) {
        const receipt = JSON.parse(fs.readFileSync(receiptFile, "utf8"));
        receipt.smokeVerified = verifyResult.ok;
        receipt.smokeReport = verifyResult.report || null;
        await fsp.writeFile(receiptFile, JSON.stringify(receipt, null, 2) + "\n", "utf8");
      }
    }
  } catch { /* 更新历史状态失败不阻断返回 */ }
}

/**
 * 创建 /__winpack/* 请求处理器（注入 repoRoot，支持自定义 packageRunner / verifyRunner 供单测替身）。
 */
export function CreateWindowsPackagerHandler(repoRoot, {
  packageRunner = PackageWindowsGame,
  electronRunner = EnsureElectronRuntime,
  verifyRunner = VerifyPackagedWindowsBuild,
  defaultOutputDir = null,
} = {}) {
  const jobs = new Map();
  let activeJobId = null;

  const PushLog = (job, text, level = "info") => {
    const line = String(text || "").trim();
    if (!line) return;
    job.logs.push({ seq: job.nextSeq++, at: new Date().toISOString(), level, text: line });
    if (job.logs.length > MAX_LOGS) job.logs.splice(0, job.logs.length - MAX_LOGS);
  };

  const PruneOldJobs = () => {
    if (jobs.size <= MAX_JOBS) return;
    const ordered = [...jobs.values()].sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
    for (const item of ordered) {
      if (jobs.size <= MAX_JOBS) break;
      if (item.id !== activeJobId) jobs.delete(item.id);
    }
  };

  const StartJob = (kind, config, runner) => {
    if (activeJobId && jobs.get(activeJobId)?.state === "running") {
      return { conflict: true, activeJobId };
    }
    const id = randomUUID();
    const controller = new AbortController();
    const job = {
      id,
      kind,
      state: "running",
      phase: "init",
      percent: 0,
      message: "正在初始化任务…",
      startedAt: new Date().toISOString(),
      finishedAt: null,
      config,
      result: null,
      error: null,
      logs: [],
      nextSeq: 1,
      controller,
    };
    jobs.set(id, job);
    activeJobId = id;
    PruneOldJobs();

    Promise.resolve()
      .then(() => runner(job, controller.signal))
      .then((result) => {
        if (job.state === "running") {
          job.state = "succeeded";
          job.phase = "done";
          job.percent = 100;
          job.result = result;
          job.finishedAt = new Date().toISOString();
        }
      })
      .catch((error) => {
        const aborted = controller.signal.aborted || error?.name === "AbortError";
        job.state = aborted ? "cancelled" : "failed";
        job.error = String(error?.message || error);
        job.message = aborted ? "任务已取消" : `失败：${job.error}`;
        job.finishedAt = new Date().toISOString();
        PushLog(job, job.message, aborted ? "warn" : "error");
      })
      .finally(() => {
        if (activeJobId === id) activeJobId = null;
      });

    return { conflict: false, job };
  };

  return async function HandleWindowsPackagerRequest(request, response) {
    if (!IsLocalRequest(request)) {
      SendJson(response, 403, { ok: false, error: "Windows 打包接口仅接受本机 localhost / 127.0.0.1 同源访问" });
      return;
    }

    const url = new URL(request.url, `http://${request.headers.host || "127.0.0.1"}`);
    const sub = url.pathname.slice(PREFIX.length) || "/";

    try {
      if (sub === "/status") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          SendJson(response, 405, { ok: false, error: "只收 GET" });
          return;
        }
        const outDir = url.searchParams.get("outputDir") || defaultOutputDir || DefaultOutputRoot();
        const electronVersion = url.searchParams.get("electronVersion") || DEFAULT_ELECTRON_VERSION;
        const env = InspectPackagerEnvironment(repoRoot, { outputDir: outDir, electronVersion });
        const active = activeJobId ? SerializeJob(jobs.get(activeJobId), { includeLogs: true }) : null;
        const jobList = [...jobs.values()]
          .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
          .slice(0, 10)
          .map((j) => SerializeJob(j, { includeLogs: false }));
        SendJson(response, 200, { ok: true, writable: true, env, activeJob: active, jobs: jobList });
        return;
      }

      if (sub === "/jobs") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          SendJson(response, 405, { ok: false, error: "只收 GET" });
          return;
        }
        const list = [...jobs.values()]
          .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
          .map((j) => SerializeJob(j, { includeLogs: false }));
        SendJson(response, 200, { ok: true, activeJobId, jobs: list });
        return;
      }

      const jobMatch = /^\/jobs\/([a-f0-9-]{8,64})(\/cancel)?$/i.exec(sub);
      if (jobMatch) {
        const jobId = jobMatch[1];
        const isCancel = Boolean(jobMatch[2]);
        const job = jobs.get(jobId);
        if (!job) {
          SendJson(response, 404, { ok: false, error: `未找到任务：${jobId}` });
          return;
        }
        if (isCancel) {
          if (request.method !== "POST") {
            SendJson(response, 405, { ok: false, error: "只收 POST" });
            return;
          }
          if (job.state !== "running") {
            SendJson(response, 200, { ok: true, cancelling: false, state: job.state });
            return;
          }
          PushLog(job, "收到取消指令，正在终止当前步骤…", "warn");
          job.controller.abort();
          SendJson(response, 200, { ok: true, cancelling: true, id: job.id });
          return;
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
          SendJson(response, 405, { ok: false, error: "只收 GET" });
          return;
        }
        SendJson(response, 200, { ok: true, job: SerializeJob(job, { includeLogs: true }) });
        return;
      }

      if (sub === "/build") {
        if (request.method !== "POST") {
          SendJson(response, 405, { ok: false, error: "只收 POST" });
          return;
        }
        const body = await ReadJsonBody(request);
        if (!body.outputDir && defaultOutputDir) body.outputDir = defaultOutputDir;
        const checked = ValidateAndNormalizePackageConfig(body);
        if (!checked.ok) {
          SendJson(response, 400, { ok: false, error: checked.errors[0], details: checked.errors });
          return;
        }
        const started = StartJob("build", checked.config, (job, signal) =>
          packageRunner(checked.config, {
            repoRoot,
            signal,
            onProgress: (ev) => {
              job.phase = ev.phase || job.phase;
              if (typeof ev.percent === "number") job.percent = ev.percent;
              if (ev.message) job.message = ev.message;
            },
            onLog: (line, level) => PushLog(job, line, level),
          })
        );
        if (started.conflict) {
          SendJson(response, 409, { ok: false, error: "已有打包任务正在运行，请等待完成或先取消", activeJobId: started.activeJobId });
          return;
        }
        SendJson(response, 202, { ok: true, job: SerializeJob(started.job, { includeLogs: true }) });
        return;
      }

      if (sub === "/download-electron") {
        if (request.method !== "POST") {
          SendJson(response, 405, { ok: false, error: "只收 POST" });
          return;
        }
        const body = await ReadJsonBody(request);
        const version = typeof body.electronVersion === "string" && body.electronVersion.trim()
          ? body.electronVersion.trim()
          : DEFAULT_ELECTRON_VERSION;
        const cacheDir = typeof body.electronCacheDir === "string" && body.electronCacheDir.trim()
          ? body.electronCacheDir.trim()
          : DefaultElectronCacheDir();
        const started = StartJob("electron-cache", { electronVersion: version, cacheDir }, (job, signal) =>
          electronRunner({
            version,
            arch: "x64",
            cacheDir,
            signal,
            onProgress: (ev) => {
              job.phase = "electron";
              if (typeof ev.percent === "number") job.percent = ev.percent;
              if (ev.message) {
                job.message = ev.message;
                PushLog(job, ev.message, "info");
              }
            },
          })
        );
        if (started.conflict) {
          SendJson(response, 409, { ok: false, error: "已有任务正在运行，请稍后重试", activeJobId: started.activeJobId });
          return;
        }
        SendJson(response, 202, { ok: true, job: SerializeJob(started.job, { includeLogs: true }) });
        return;
      }

      if (sub === "/open-dir") {
        if (request.method !== "POST") {
          SendJson(response, 405, { ok: false, error: "只收 POST" });
          return;
        }
        const body = await ReadJsonBody(request);
        const build = LookupHistoryBuild(body.buildId, body.outputDir || defaultOutputDir);
        if (!build) {
          SendJson(response, 404, { ok: false, error: "未在打包历史中找到该构建记录" });
          return;
        }
        const target = body.selectZip && build.zipPath && fs.existsSync(build.zipPath)
          ? build.zipPath
          : build.packageDir;
        if (!target || !fs.existsSync(target)) {
          SendJson(response, 404, { ok: false, error: `目录或文件已不存在：${target || ""}` });
          return;
        }
        if (process.platform === "win32") {
          const args = body.selectZip && build.zipPath && fs.existsSync(build.zipPath)
            ? [`/select,${path.resolve(target)}`]
            : [path.resolve(target)];
          spawn("explorer.exe", args, { detached: true, stdio: "ignore", windowsHide: true }).unref();
        }
        SendJson(response, 200, { ok: true, opened: target });
        return;
      }

      if (sub === "/launch") {
        if (request.method !== "POST") {
          SendJson(response, 405, { ok: false, error: "只收 POST" });
          return;
        }
        const body = await ReadJsonBody(request);
        const build = LookupHistoryBuild(body.buildId, body.outputDir || defaultOutputDir);
        if (!build || !build.exePath || !fs.existsSync(build.exePath)) {
          SendJson(response, 404, { ok: false, error: "未找到对应的已打包可执行文件" });
          return;
        }
        spawn(build.exePath, [], {
          cwd: build.packageDir,
          detached: true,
          stdio: "ignore",
        }).unref();
        SendJson(response, 200, { ok: true, launched: build.exePath });
        return;
      }

      if (sub === "/verify") {
        if (request.method !== "POST") {
          SendJson(response, 405, { ok: false, error: "只收 POST" });
          return;
        }
        const body = await ReadJsonBody(request);
        const outDir = body.outputDir || defaultOutputDir || DefaultOutputRoot();
        const build = LookupHistoryBuild(body.buildId, outDir);
        if (!build || !build.exePath || !fs.existsSync(build.exePath)) {
          SendJson(response, 404, { ok: false, error: "未找到对应的已打包可执行文件" });
          return;
        }
        const started = StartJob("verify", { buildId: build.buildId, exePath: build.exePath }, async (job) => {
          job.phase = "verify";
          job.percent = 30;
          job.message = `正在静音启动 ${path.basename(build.exePath)} 进行冒烟验收…`;
          PushLog(job, job.message, "info");
          const result = await verifyRunner(build.exePath, { query: "audio=0", timeoutMs: 45000 });
          await UpdateHistorySmoke(outDir, build.buildId, result);
          if (!result.ok) {
            throw new Error(`冒烟验收失败（exit=${result.exitCode}）：${JSON.stringify(result.report || {}).slice(0, 400)}`);
          }
          PushLog(job, `冒烟验收通过（耗时 ${result.report?.durationMs ?? "?"} ms，零报错）`, "info");
          job.message = "冒烟验收通过";
          return { buildId: build.buildId, ...result };
        });
        if (started.conflict) {
          SendJson(response, 409, { ok: false, error: "已有任务正在运行，请稍后重试", activeJobId: started.activeJobId });
          return;
        }
        SendJson(response, 202, { ok: true, job: SerializeJob(started.job, { includeLogs: true }) });
        return;
      }

      SendJson(response, 404, { ok: false, error: `未知的 Windows 打包接口：${sub}` });
    } catch (error) {
      const status = error?.status || 500;
      SendJson(response, status, { ok: false, error: String(error?.message || error) });
    }
  };
}
