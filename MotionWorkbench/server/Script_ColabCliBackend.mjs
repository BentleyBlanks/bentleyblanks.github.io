import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RUNNER_SCRIPT = path.resolve(__dirname, "..", "cloud", "colab_gemx_runner.py");
const H3_RUNNER_SCRIPT = path.resolve(__dirname, "..", "cloud", "colab_minimax_h3_runner.py");
const DEFAULT_COLAB_CLI = path.join(os.homedir(), ".local", "bin", "colab.exe");

const idleStopTimers = new Map();
const activeSessionNames = new Set();
const sessionInfo = new Map();
const laneTails = new Map();
const laneDepth = new Map();

export const DEFAULT_GRAB_POLICY = Object.freeze({ intervalSec: 30, maxRounds: 10 });
const SESSION_MAX_AGE_MS = 11 * 3600 * 1000;
const SESSION_LIFETIME_CHECK_MS = 5 * 60 * 1000;

export class ColabGrabExhaustedError extends Error {
  constructor(message, { rounds, gpuChain } = {}) {
    super(message);
    this.code = "COLAB_GRAB_EXHAUSTED";
    this.rounds = rounds;
    this.gpuChain = gpuChain;
  }
}

export function classifyColabError(text) {
  const s = String(text || "");
  if (/Enter the authorization code|accounts\.google\.com\/o\/oauth2|not authorized|credentials/i.test(s)) return "auth";
  if (/\b412\b|Precondition Failed|already (?:has|have|running|exists)/i.test(s)) return "exists";
  if (/Service Unavailable|\b503\b|Allocation refused|no quota|rejected accelerator|unavailable|机房暂满|超时/i.test(s)) return "busy";
  if (/ProxyError|SSLEOFError|SSLError|RemoteDisconnected|UNEXPECTED_EOF|ECONNRESET|ENOTFOUND/i.test(s)) return "network";
  return "other";
}

function normalizeGrabPolicy(policy) {
  const intervalSec = Math.max(5, Number(policy?.intervalSec) || DEFAULT_GRAB_POLICY.intervalSec);
  const maxRounds = Math.max(1, Math.floor(Number(policy?.maxRounds) || DEFAULT_GRAB_POLICY.maxRounds));
  return { intervalSec, maxRounds };
}

export function grabPolicyFromConfig(config) {
  return normalizeGrabPolicy({ intervalSec: config?.colabGrabIntervalSec, maxRounds: config?.colabGrabMaxRounds });
}

function fmtMmSs(ms) {
  const sec = Math.max(0, Math.round(ms / 1000));
  return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;
}

function gpuHeldByOtherLane(gpu, lane) {
  for (const info of sessionInfo.values()) {
    if (info.gpu === gpu && info.lane !== lane) return true;
  }
  return false;
}

function sessionAgeMs(name, now = Date.now()) {
  const info = sessionInfo.get(name);
  return info?.startedAt ? now - info.startedAt : 0;
}

function registerSession(name, { gpu, lane, startedAt = Date.now() }) {
  activeSessionNames.add(name);
  const prev = sessionInfo.get(name);
  sessionInfo.set(name, { gpu, lane, startedAt: prev?.startedAt || startedAt, busy: prev?.busy || false });
}

function forgetSession(name) {
  activeSessionNames.delete(name);
  sessionInfo.delete(name);
}

function setSessionBusy(name, busy) {
  const info = sessionInfo.get(name);
  if (info) info.busy = busy;
}

export function getColabLaneStatus() {
  const lanes = {};
  for (const [name, info] of sessionInfo.entries()) {
    lanes[info.lane] = {
      session: name,
      gpu: info.gpu,
      busy: Boolean(info.busy),
      ageMin: Math.round(sessionAgeMs(name) / 60000),
      idleStopPending: idleStopTimers.has(name),
    };
  }
  return lanes;
}

export function resetColabSessionStateForTest() {
  for (const t of idleStopTimers.values()) clearTimeout(t);
  idleStopTimers.clear();
  activeSessionNames.clear();
  sessionInfo.clear();
  laneTails.clear();
  laneDepth.clear();
}

const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Grab a Colab GPU runtime: COLAB_CLI_ASSIGN_RETRIES=0, poll the GPU chain every intervalSec,
 * stop after maxRounds. 503 → next round; 412 → adopt our own same-name session or skip that GPU type;
 * auth / proxy errors → fail immediately.
 */
export async function acquireColabSession({
  exe,
  lane,
  gpuChain,
  sessionNameFor = (gpu) => `mw_${gpu.toLowerCase()}`,
  extraArgsFor = () => [],
  existingSessions = [],
  policy,
  newTimeoutMs = 240000,
  onProgress,
  onLog,
  runCmd = runColabCmd,
  sleep = defaultSleep,
  now = () => Date.now(),
}) {
  const { intervalSec, maxRounds } = normalizeGrabPolicy(policy);
  const existingNames = new Set(existingSessions.map((s) => s.name));

  for (const gpu of gpuChain) {
    const name = sessionNameFor(gpu);
    if (!existingNames.has(name)) continue;
    const owner = sessionInfo.get(name);
    if (owner && owner.lane !== lane) continue;
    if (sessionAgeMs(name, now()) >= SESSION_MAX_AGE_MS) {
      onLog?.(`[Colab 抢卡] 热机 ${name} 已开约 ${Math.round(sessionAgeMs(name, now()) / 3600000)} 小时，接近 12 小时上限，停掉后重新申请`);
      await runCmd(exe, ["stop", "-s", name], { timeoutMs: 20000 }).catch(() => {});
      forgetSession(name);
      existingNames.delete(name);
      continue;
    }
    clearIdleStopTimer(name);
    registerSession(name, { gpu, lane });
    onLog?.(`[Colab 抢卡] 复用热机 ${gpu} 会话：${name}`);
    return { gpu, sessionName: name, reused: true, rounds: 0 };
  }

  const startedAt = now();
  const skipped = new Set();
  let lastErr = "";
  for (let round = 1; round <= maxRounds; round++) {
    for (const gpu of gpuChain) {
      if (skipped.has(gpu)) continue;
      if (gpuHeldByOtherLane(gpu, lane)) {
        onLog?.(`[Colab 抢卡] ${gpu} 正被另一条队列占用（同型号不能双开），本次跳过`);
        skipped.add(gpu);
        continue;
      }
      const name = sessionNameFor(gpu);
      clearIdleStopTimer(name);
      onProgress?.(`抢卡 第 ${round}/${maxRounds} 轮 · 已等 ${fmtMmSs(now() - startedAt)} · 正在试 ${gpu}`);
      onLog?.(`[Colab 抢卡] colab new --gpu ${gpu} -s ${name}（第 ${round}/${maxRounds} 轮）`);
      try {
        await runCmd(exe, ["new", "--gpu", gpu, "-s", name, ...extraArgsFor(gpu)], {
          timeoutMs: newTimeoutMs,
          envExtra: { COLAB_CLI_ASSIGN_RETRIES: "0" },
        });
        registerSession(name, { gpu, lane, startedAt: now() });
        onLog?.(`[Colab 抢卡] 已抢到 ${gpu}（第 ${round} 轮，用时 ${fmtMmSs(now() - startedAt)}）`);
        return { gpu, sessionName: name, reused: false, rounds: round };
      } catch (err) {
        const raw = String(err?.message || "").replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
        const tail = raw.split(/\r?\n/).filter((l) => l.trim() && !/^[┌┐└┘│─\s]+$/.test(l)).slice(-2).join(" ");
        lastErr = (tail || raw).slice(0, 200);
        const kind = classifyColabError(raw);
        if (kind === "auth") throw new Error("Colab CLI 尚未完成 Google 授权，请点击「去登录 Colab」完成授权后重试。");
        if (kind === "network") throw new Error(`连接 Google Colab 时本机代理/网络断开，请检查代理后重试：${lastErr}`);
        if (kind === "exists") {
          let sessions = [];
          try {
            sessions = parseSessionsOutput(await runCmd(exe, ["sessions"], { timeoutMs: 12000 }));
          } catch {
            // ignore
          }
          const owner = sessionInfo.get(name);
          if (sessions.some((s) => s.name === name) && (!owner || owner.lane === lane)) {
            registerSession(name, { gpu, lane });
            onLog?.(`[Colab 抢卡] ${gpu} 返回 412，发现自己已开的 ${name}，直接接管复用`);
            return { gpu, sessionName: name, reused: true, rounds: round };
          }
          onLog?.(`[Colab 抢卡] ${gpu} 返回 412（同型号已有运行时），本次跳过该型号`);
          skipped.add(gpu);
          continue;
        }
        if (kind === "other") {
          onLog?.(`[Colab 抢卡] ${gpu} 分配失败（非满载），本次跳过该型号：${lastErr}`);
          skipped.add(gpu);
          continue;
        }
        onLog?.(`[Colab 抢卡] ${gpu} 暂无空卡 (503)`);
      }
    }
    if (gpuChain.every((g) => skipped.has(g))) {
      throw new Error(`Colab ${gpuChain.join("/")} 均无法申请（被占用或分配失败）：${lastErr || "无可用型号"}`);
    }
    if (round < maxRounds) {
      const waitUntil = now() + intervalSec * 1000;
      onProgress?.(`抢卡 第 ${round}/${maxRounds} 轮未抢到 · 已等 ${fmtMmSs(now() - startedAt)} · ${intervalSec} 秒后下一轮`);
      while (now() < waitUntil) await sleep(Math.min(5000, waitUntil - now()));
    }
  }
  throw new ColabGrabExhaustedError(
    `Colab ${gpuChain.join("/")} 抢卡 ${maxRounds} 轮（每 ${intervalSec} 秒一轮）均无空卡，已停止尝试。详情：${lastErr}`,
    { rounds: maxRounds, gpuChain }
  );
}

function runInLane(lane, fn, onWait) {
  const prev = laneTails.get(lane) || Promise.resolve();
  let release;
  const tail = new Promise((r) => {
    release = r;
  });
  laneTails.set(lane, tail);
  const depth = (laneDepth.get(lane) || 0) + 1;
  laneDepth.set(lane, depth);
  return (async () => {
    if (depth > 1) onWait?.();
    await prev.catch(() => {});
    try {
      return await fn();
    } finally {
      laneDepth.set(lane, Math.max(0, (laneDepth.get(lane) || 1) - 1));
      release();
    }
  })();
}

function resolveColabExe(config) {
  const candidates = [config?.colabCliPath, DEFAULT_COLAB_CLI].filter(Boolean);
  for (const c of candidates) {
    if (path.isAbsolute(c) && fs.existsSync(c)) return c;
  }
  return null;
}

function runColabCmd(exe, args, { timeoutMs = 15000, envExtra = null } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      exe,
      args,
      {
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: "1",
          RICH_DISABLE: "1",
          PYTHONUNBUFFERED: "1",
          PYTHONUTF8: "1",
          ...(envExtra || {}),
        },
      },
      (err, stdout, stderr) => {
        const out = `${stdout || ""}\n${stderr || ""}`.trim();
        if (err) {
          const msg = err.killed
            ? `Colab 命令执行超时（已等待 ${Math.round(timeoutMs / 1000)} 秒，通常是当前 GPU 排队拥挤或代理波动；可重试或切换 L4/A100）。最后输出：${out || "无"}`
            : out || err.message;
          const e = new Error(msg);
          e.killed = err.killed;
          e.code = err.code;
          return reject(e);
        }
        resolve(out);
      }
    );
  });
}

function parseSessionsOutput(text) {
  const sessions = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const clean = line.replace(/[│┃┌┐└┘├┤─━]/g, " ").trim();
    if (!clean || /^name\b/i.test(clean) || /^active\b/i.test(clean) || /^no active/i.test(clean)) continue;
    const m = /^([a-zA-Z0-9_.-]+)\s+(.+)$/.exec(clean);
    if (m) sessions.push({ name: m[1], detail: m[2].trim() });
  }
  return sessions;
}

function parseUsageOutput(text) {
  const str = String(text || "");
  const balMatch = /balance[:\s]+([0-9]+(?:\.[0-9]+)?)/i.exec(str) || /([0-9]+(?:\.[0-9]+)?)\s*compute\s*units/i.exec(str);
  const rateMatch = /rate[:\s]+([0-9]+(?:\.[0-9]+)?)/i.exec(str) || /([0-9]+(?:\.[0-9]+)?)\s*\/\s*h/i.exec(str);
  return {
    balance: balMatch ? Number(balMatch[1]) : null,
    hourlyRate: rateMatch ? Number(rateMatch[1]) : null,
    raw: str.slice(0, 400),
  };
}

function hasSavedColabToken() {
  // Check whether keyring / settings indicates prior OAuth or ADC login without popping up a browser
  const cfgDir = path.join(os.homedir(), ".config", "colab-cli");
  try {
    const files = fs.readdirSync(cfgDir);
    if (files.some((f) => /token|cred|oauth/i.test(f))) return true;
  } catch {
    // ignore
  }
  return false;
}

export async function checkColabCliHealth(config) {
  const exe = resolveColabExe(config);
  if (!exe) {
    return {
      backend: "colab_cli",
      configured: false,
      installed: false,
      loggedIn: false,
      online: false,
      activeJobs: 0,
      activeSessions: [],
      message: "未检出 colab CLI（uv tool install google-colab-cli）",
    };
  }

  let version = null;
  try {
    const vOut = await runColabCmd(exe, ["version"], { timeoutMs: 5000 });
    version = vOut.replace(/^Version:\s*/i, "").trim();
  } catch {
    version = "installed";
  }

  // Only call `colab sessions` / `colab usage` if the user has authorized or enabled probe,
  // using a short timeout so an unauthenticated OAuth prompt cannot hang the server.
  if (!config?.colabAuthorized && !hasSavedColabToken()) {
    return {
      backend: "colab_cli",
      configured: true,
      installed: true,
      loggedIn: false,
      online: false,
      version,
      cliPath: exe,
      activeJobs: 0,
      activeSessions: [],
      balance: null,
      hourlyRate: null,
      message: "Colab CLI 已装好，点击「一键登录 Colab」完成首次 Google 授权即可直连 Pro+ 算力",
    };
  }

  const t0 = Date.now();
  try {
    const [sessOut, usageOut] = await Promise.all([
      runColabCmd(exe, ["sessions"], { timeoutMs: 8000 }),
      runColabCmd(exe, ["usage"], { timeoutMs: 8000 }).catch(() => ""),
    ]);
    const sessions = parseSessionsOutput(sessOut);
    const usage = parseUsageOutput(usageOut);
    return {
      backend: "colab_cli",
      configured: true,
      installed: true,
      loggedIn: true,
      online: true,
      version,
      cliPath: exe,
      latencyMs: Date.now() - t0,
      activeJobs: sessions.length,
      activeSessions: sessions,
      balance: usage.balance,
      hourlyRate: usage.hourlyRate,
      message:
        usage.balance != null
          ? `Colab Pro+ 已连 · 余 ${usage.balance} 算力单元`
          : `Colab CLI 已连接（${sessions.length} 个活跃会话）`,
    };
  } catch (err) {
    return {
      backend: "colab_cli",
      configured: true,
      installed: true,
      loggedIn: false,
      online: false,
      version,
      cliPath: exe,
      activeJobs: 0,
      activeSessions: [],
      message: err.killed
        ? "等待首次 Google 授权，请点击「一键登录 Colab」"
        : `Colab CLI 待授权：${String(err.message || "").slice(0, 120)}`,
    };
  }
}

let pendingAuthProc = null;
let pendingAuthUrl = null;

export function startColabOAuthFlow(config) {
  const exe = resolveColabExe(config);
  if (!exe) throw new Error("未找到 colab.exe，请先执行 uv tool install google-colab-cli");

  if (pendingAuthProc) {
    try { pendingAuthProc.kill(); } catch {}
    pendingAuthProc = null;
    pendingAuthUrl = null;
  }

  return new Promise((resolve, reject) => {
    const proc = spawn(exe, ["usage"], {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, NO_COLOR: "1", RICH_DISABLE: "1", BROWSER: "echo" },
    });
    pendingAuthProc = proc;

    let settled = false;
    let buf = "";
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error("等待 Colab 授权链接超时，请重试"));
      }
    }, 15000);

    const onData = (chunk) => {
      buf += chunk.toString("utf8");
      const m = /(https:\/\/accounts\.google\.com\/o\/oauth2\/auth\S+)/.exec(buf);
      if (m && !settled) {
        settled = true;
        clearTimeout(timer);
        pendingAuthUrl = m[1].trim();
        resolve({ alreadyLoggedIn: false, authUrl: pendingAuthUrl });
      }
    };

    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    proc.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        pendingAuthProc = null;
        reject(err);
      }
    });
    proc.on("close", (code) => {
      if (pendingAuthProc === proc) pendingAuthProc = null;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        if (code === 0) {
          resolve({ alreadyLoggedIn: true, output: buf.trim() });
        } else {
          reject(new Error(buf.trim().slice(0, 200) || `colab usage 退出 (${code})`));
        }
      }
    });
  });
}

export function submitColabAuthCode(code) {
  const clean = String(code || "").trim();
  if (!clean) throw new Error("请粘贴 Google 页面显示的授权码");
  if (!pendingAuthProc || pendingAuthProc.killed) {
    throw new Error("授权会话已过期，请重新点击「登录 Colab」获取新链接");
  }
  const proc = pendingAuthProc;
  return new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => {
      reject(new Error("提交授权码超时，请重试"));
    }, 25000);
    const onData = (chunk) => {
      out += chunk.toString("utf8");
    };
    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    proc.once("close", (exitCode) => {
      clearTimeout(timer);
      if (pendingAuthProc === proc) pendingAuthProc = null;
      pendingAuthUrl = null;
      if (exitCode === 0) {
        resolve({ ok: true, output: out.trim() });
      } else {
        reject(new Error(out.trim().slice(0, 220) || `授权失败 (code=${exitCode})`));
      }
    });
    proc.stdin.write(`${clean}\n`);
    proc.stdin.end();
  });
}

function clearIdleStopTimer(sessionName) {
  const t = idleStopTimers.get(sessionName);
  if (t) {
    clearTimeout(t);
    idleStopTimers.delete(sessionName);
  }
}

function stopSessionNow(exe, sessionName, onLog, reason) {
  clearIdleStopTimer(sessionName);
  return runColabCmd(exe, ["stop", "-s", sessionName], { timeoutMs: 20000 })
    .then(() => {
      forgetSession(sessionName);
      onLog?.(`[Colab CLI] ${reason}，已释放会话 ${sessionName}`);
      return true;
    })
    .catch(() => {
      forgetSession(sessionName);
      return false;
    });
}

function scheduleIdleStop(exe, sessionName, autoStopSec, onLog) {
  clearIdleStopTimer(sessionName);
  setSessionBusy(sessionName, false);
  const sec = Number(autoStopSec ?? 180);
  if (sessionAgeMs(sessionName) >= SESSION_MAX_AGE_MS) {
    stopSessionNow(exe, sessionName, onLog, "会话接近 12 小时上限");
    return;
  }
  if (sec <= 0) {
    stopSessionNow(exe, sessionName, onLog, "跑完即停（零闲置扣费）");
    return;
  }
  onLog?.(`[Colab CLI] 本轮执行结束，会话 ${sessionName} 将热保留 ${sec} 秒以供复用，超时自动停机释放算力`);
  const timer = setTimeout(() => {
    idleStopTimers.delete(sessionName);
    stopSessionNow(exe, sessionName, onLog, "空闲超时");
  }, sec * 1000);
  idleStopTimers.set(sessionName, timer);
}

function finishSessionUse(exe, sessionName, { keepWarm, autoStopSec, onLog }) {
  if (keepWarm) {
    clearIdleStopTimer(sessionName);
    setSessionBusy(sessionName, false);
    onLog?.(`[Colab CLI] 同批还有任务，会话 ${sessionName} 保持热机，整批结束后统一停机`);
    return;
  }
  scheduleIdleStop(exe, sessionName, autoStopSec, onLog);
}

let lifetimeGuardTimer = null;
function ensureLifetimeGuard(exe, onLog) {
  if (lifetimeGuardTimer) return;
  lifetimeGuardTimer = setInterval(() => {
    for (const [name, info] of sessionInfo.entries()) {
      if (!info.busy && sessionAgeMs(name) >= SESSION_MAX_AGE_MS) stopSessionNow(exe, name, onLog, "会话接近 12 小时上限");
    }
    if (!sessionInfo.size) {
      clearInterval(lifetimeGuardTimer);
      lifetimeGuardTimer = null;
    }
  }, SESSION_LIFETIME_CHECK_MS);
  lifetimeGuardTimer.unref?.();
}

const LANE_SESSION_NAMES = { h3: ["mw_h3_g4"], mocap: ["mw_l4", "mw_a100", "mw_g4"] };

export function releaseColabLane(config, lane, { autoStopSec = 0, onLog = null } = {}) {
  const exe = resolveColabExe(config);
  if (!exe || (laneDepth.get(lane) || 0) > 0) return;
  for (const [name, info] of sessionInfo.entries()) {
    if (info.lane === lane && !info.busy) scheduleIdleStop(exe, name, autoStopSec, onLog);
  }
}

export async function stopWorkbenchColabSessions(config, { lane = null, onLog = null } = {}) {
  const exe = resolveColabExe(config);
  if (!exe) return { stopped: [] };
  if (lane && (laneDepth.get(lane) || 0) > 0) {
    onLog?.(`[Colab CLI] ${lane} 队列还有手动提交的任务在排队，暂不停机，由最后一条任务跑完后按空闲时长停机`);
    return { stopped: [], deferred: true };
  }
  const stopped = [];
  const targets = new Set();
  for (const [name, info] of sessionInfo.entries()) if (!lane || info.lane === lane) targets.add(name);
  for (const [l, names] of Object.entries(LANE_SESSION_NAMES)) if (!lane || l === lane) names.forEach((n) => targets.add(n));
  if (!lane) activeSessionNames.forEach((n) => targets.add(n));
  for (const name of targets) {
    clearIdleStopTimer(name);
    try {
      await runColabCmd(exe, ["stop", "-s", name], { timeoutMs: 15000 });
      stopped.push(name);
    } catch {
      // session might not exist
    }
    forgetSession(name);
  }
  if (stopped.length) onLog?.(`[Colab CLI] 已停机：${stopped.join(", ")}`);
  return { stopped };
}

async function listSessionsOrThrow(exe, onLog, tag) {
  try {
    return parseSessionsOutput(await runColabCmd(exe, ["sessions"], { timeoutMs: 12000 }));
  } catch (err) {
    const raw = String(err?.message || "");
    if (classifyColabError(raw) === "auth") {
      onLog?.(`[${tag}] 原始鉴权提示: ${raw.slice(0, 260)}`);
      throw new Error("Colab CLI 尚未完成 Google 授权，请点击「去登录 Colab」完成首次授权后再重试。");
    }
    throw new Error(`Colab CLI 连接失败（请检查网络或代理）：${raw.slice(0, 200)}`);
  }
}

export function runColabMocapJob(opts) {
  return runInLane("mocap", () => runColabMocapJobInner(opts), () =>
    opts.onProgress?.(4, "排队等待前一条提骨任务完成（完成后直接复用同一台热机）…")
  );
}

async function runColabMocapJobInner({
  config,
  videoPath,
  stem,
  precisionPreset = "standard_l4",
  outDir,
  onProgress,
  onTelemetry,
  onLog,
  grabPolicy = null,
  keepWarm = false,
}) {
  const exe = resolveColabExe(config);
  if (!exe) throw new Error("未找到 colab.exe，请先安装 google-colab-cli");

  const isA100 = precisionPreset === "high_a100";
  const gpuChain = isA100 ? ["A100", "G4", "L4"] : ["L4", "A100", "G4"];

  await fsp.mkdir(outDir, { recursive: true });

  onProgress?.(5, "检查云端 GPU 会话");
  const existingSessions = await listSessionsOrThrow(exe, onLog, "Colab CLI");
  const grabbed = await acquireColabSession({
    exe,
    lane: "mocap",
    gpuChain,
    extraArgsFor: (gpu) => (gpu === "A100" ? ["--high-mem"] : []),
    existingSessions,
    policy: grabPolicy || grabPolicyFromConfig(config),
    newTimeoutMs: 150000,
    onProgress: (msg) => onProgress?.(8, msg),
    onLog,
  });
  const activeGpu = grabbed.gpu;
  const sessionName = grabbed.sessionName;
  setSessionBusy(sessionName, true);
  ensureLifetimeGuard(exe, onLog);
  onProgress?.(14, grabbed.reused ? `复用热机 ${activeGpu} GPU` : `已抢到 ${activeGpu} GPU`);

  const jobKey = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const remoteIn = `/content/mw_${jobKey}_input.mp4`;
  const remoteOut = `/content/mw_${jobKey}_output.zip`;

  try {
    onProgress?.(16, `上传视频到 ${activeGpu} 运行时`);
    onLog?.(`[Colab CLI] colab upload ${path.basename(videoPath)} -> ${remoteIn}`);
    await runColabCmd(exe, ["upload", videoPath, remoteIn, "-s", sessionName], { timeoutMs: 180000 });

    onProgress?.(20, "启动远端 GEM-X 77 骨推理");
    await new Promise((resolve, reject) => {
      const proc = spawn(
        exe,
        [
          "exec",
          "-s",
          sessionName,
          "-f",
          RUNNER_SCRIPT,
          "--timeout",
          "0",
          "--env",
          `GEMX_INPUT_MP4=${remoteIn}`,
          "--env",
          `GEMX_OUTPUT_ZIP=${remoteOut}`,
          "--env",
          `GEMX_STEM=${stem}`,
          "--env",
          `GEMX_PRECISION=${precisionPreset}`,
        ],
        {
          windowsHide: true,
          env: {
            ...process.env,
            NO_COLOR: "1",
            RICH_DISABLE: "1",
            PYTHONUTF8: "1",
            PYTHONIOENCODING: "utf-8",
            PYTHONUNBUFFERED: "1",
          },
        }
      );

      const stripAnsi = (s) => String(s || "").replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
      let buf = "";
      let sawDone = false;
      let lastPyErr = "";
      const handleLine = (line) => {
        const trimmed = stripAnsi(line).trim();
        if (!trimmed) return;
        if (trimmed.startsWith("[PROGRESS] ")) {
          const rest = trimmed.slice(11);
          const sep = rest.indexOf("|");
          if (sep > 0) {
            const pct = Number(rest.slice(0, sep));
            const lbl = rest.slice(sep + 1).trim();
            if (Number.isFinite(pct)) onProgress?.(pct, lbl);
          }
          return;
        }
        if (trimmed.startsWith("[TELEMETRY] ")) {
          try {
            onTelemetry?.(JSON.parse(trimmed.slice(12)));
          } catch {
            // ignore malformed json
          }
          return;
        }
        if (trimmed.startsWith("[DONE] ")) {
          sawDone = true;
          return;
        }
        if (/^(RuntimeError|FileNotFoundError|ModuleNotFoundError|ImportError|ValueError|OSError|CalledProcessError|CUDA out of memory|torch\.OutOfMemoryError)\b/i.test(trimmed)) {
          lastPyErr = trimmed;
        }
        onLog?.(trimmed);
      };

      const feed = (chunk) => {
        buf += chunk.toString("utf8");
        const parts = buf.split(/\r?\n/);
        buf = parts.pop() || "";
        for (const p of parts) handleLine(p);
      };
      proc.stdout.on("data", feed);
      proc.stderr.on("data", feed);
      proc.on("error", reject);
      proc.on("close", (code) => {
        if (buf.trim()) handleLine(buf);
        if (code === 0 && sawDone) resolve();
        else if (lastPyErr) reject(new Error(`云端 GEM-X 执行出错：${lastPyErr}`));
        else reject(new Error(`Colab 远端 GEM-X 提骨异常结束 (code=${code})，请展开日志查看详情`));
      });
    });

    onProgress?.(94, "回传骨骼产物到本地工作区");
    const zipPath = path.join(outDir, "mw_output.zip");
    await runColabCmd(exe, ["download", remoteOut, zipPath, "-s", sessionName], { timeoutMs: 180000 });

    onProgress?.(97, "解压并索引 GLB / FBX / BVH / USD…");
    await new Promise((resolve, reject) => {
      execFile(
        "powershell.exe",
        [
          "-NoProfile",
          "-Command",
          `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${outDir.replace(/'/g, "''")}' -Force`,
        ],
        { windowsHide: true, timeout: 60000 },
        (err) => (err ? reject(err) : resolve())
      );
    });
    await fsp.rm(zipPath, { force: true }).catch(() => {});

    // Collect extracted files
    const files = {};
    const walk = async (dir) => {
      const entries = await fsp.readdir(dir, { withFileTypes: true });
      for (const e of entries) {
        const full = path.join(dir, e.name);
        if (e.isDirectory()) await walk(full);
        else {
          const rel = path.relative(outDir, full).replaceAll("\\", "/");
          const st = await fsp.stat(full);
          files[rel] = { relPath: rel, localPath: full, sizeBytes: st.size };
        }
      }
    };
    await walk(outDir);

    let summary = null;
    if (files["run_summary.json"]) {
      try {
        summary = JSON.parse(await fsp.readFile(files["run_summary.json"].localPath, "utf-8"));
      } catch {
        // ignore
      }
    }
    return { files, summary, sessionName, gpuVariant: activeGpu };
  } finally {
    finishSessionUse(exe, sessionName, { keepWarm, autoStopSec: config.colabAutoStopSec ?? 180, onLog });
  }
}

export function runColabMiniMaxH3Job(opts) {
  return runInLane("h3", () => _runColabMiniMaxH3JobInner(opts), () =>
    opts.onProgress?.("排队等待前一条 Colab G4 任务完成（完成后自动复用热机 61GB 权重）…")
  );
}

async function _runColabMiniMaxH3JobInner({
  config,
  prompt,
  duration = 6,
  resolution = "720p",
  startImagePath = null,
  endImagePath = null,
  outMp4Path,
  onProgress,
  onTelemetry,
  onLog,
  grabPolicy = null,
  keepWarm = false,
}) {
  const exe = resolveColabExe(config);
  if (!exe) throw new Error("未找到 colab.exe，请先安装 google-colab-cli");

  await fsp.mkdir(path.dirname(outMp4Path), { recursive: true });

  onProgress?.("检查 Colab 96G G4 会话（mw_h3_g4）…");
  const existingSessions = await listSessionsOrThrow(exe, onLog, "MiniMax-H3");
  const { sessionName } = await acquireColabSession({
    exe,
    lane: "h3",
    gpuChain: ["G4"],
    sessionNameFor: () => "mw_h3_g4",
    existingSessions,
    policy: grabPolicy || grabPolicyFromConfig(config),
    newTimeoutMs: 240000,
    onProgress,
    onLog,
  });
  setSessionBusy(sessionName, true);
  ensureLifetimeGuard(exe, onLog);

  try {
    const remoteStart = "/content/mw_h3_start.png";
    const remoteEnd = "/content/mw_h3_end.png";
    const envs = [
      `H3_PROMPT=${String(prompt || "").replace(/\r?\n/g, " ")}`,
      `H3_DURATION=${duration}`,
      `H3_RESOLUTION=${resolution}`,
      "H3_OUTPUT_MP4=/content/mw_h3_out.mp4",
      `H3_UPSCALE=${resolution === "1080p" ? "1" : "0"}`,
    ];
    if (startImagePath && fs.existsSync(startImagePath)) {
      onProgress?.("上传首帧分镜图到 G4 运行时…");
      await runColabCmd(exe, ["upload", startImagePath, remoteStart, "-s", sessionName], { timeoutMs: 120000 });
      envs.push(`H3_START_IMG=${remoteStart}`);
    }
    if (endImagePath && fs.existsSync(endImagePath)) {
      onProgress?.("上传尾帧分镜图到 G4 运行时…");
      await runColabCmd(exe, ["upload", endImagePath, remoteEnd, "-s", sessionName], { timeoutMs: 120000 });
      envs.push(`H3_END_IMG=${remoteEnd}`);
    }

    onProgress?.("启动 ComfyUI + MiniMax-H3 (nvfp4+int8+8step Turbo) 推理…");
    await new Promise((resolve, reject) => {
      const args = ["exec", "-s", sessionName, "-f", H3_RUNNER_SCRIPT, "--timeout", "0"];
      for (const kv of envs) args.push("--env", kv);
      const proc = spawn(exe, args, {
        windowsHide: true,
        env: {
          ...process.env,
          NO_COLOR: "1",
          RICH_DISABLE: "1",
          PYTHONUTF8: "1",
          PYTHONIOENCODING: "utf-8",
          PYTHONUNBUFFERED: "1",
        },
      });

      let buf = "";
      const handleLine = (line) => {
        const t = line.trim();
        if (!t) return;
        if (t.startsWith("[PROGRESS] ")) {
          const rest = t.slice(11);
          const sep = rest.indexOf("|");
          if (sep > 0) onProgress?.(rest.slice(sep + 1).trim());
          return;
        }
        if (t.startsWith("[TELEMETRY] ")) {
          try { onTelemetry?.(JSON.parse(t.slice(12))); } catch {}
          return;
        }
        onLog?.(t);
      };
      const feed = (chunk) => {
        buf += chunk.toString("utf8");
        const parts = buf.split(/\r?\n/);
        buf = parts.pop() || "";
        for (const p of parts) handleLine(p);
      };
      proc.stdout.on("data", feed);
      proc.stderr.on("data", feed);
      proc.on("error", reject);
      proc.on("close", (code) => {
        if (buf.trim()) handleLine(buf);
        if (code === 0) resolve();
        else reject(new Error(`MiniMax-H3 (G4) 执行退出异常 (code=${code})`));
      });
    });

    onProgress?.("回传 MiniMax-H3 视频到本地…");
    await runColabCmd(exe, ["download", "/content/mw_h3_out.mp4", outMp4Path, "-s", sessionName], { timeoutMs: 180000 });
    const st = await fsp.stat(outMp4Path);
    return { localPath: outMp4Path, sizeBytes: st.size };
  } finally {
    // Release G4 immediately (or after idle window) so zero compute units are wasted
    finishSessionUse(exe, sessionName, { keepWarm, autoStopSec: config.colabH3AutoStopSec ?? 0, onLog });
  }
}
