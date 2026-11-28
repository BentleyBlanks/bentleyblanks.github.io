// Local agent CLIs available to the Encounter Designer chat. Every provider
// returns the same child contract as CreateSteerableCodexChild: progress and
// thread.started JSON lines on stdout, the final reply in --output-last-message.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { promisify } from "node:util";
import { CreateSteerableCodexChild, SpawnAppServer, ENCOUNTER_CODEX_MODEL, ENCOUNTER_CODEX_EFFORT } from "./Script_EncounterCodexRunner.mjs";

const RunFile = promisify(execFile);
const EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"];
const EFFORT_SUFFIX = /-(low|medium|high|xhigh|max)$/;
const CATALOG_TTL = 10 * 60 * 1000;
const ACP_IDLE_TIMEOUT = 5 * 60 * 1000;
const ACP_REQUEST_TIMEOUT = 60 * 1000;
const defaultAcpPool = new Map();

export const PROVIDER_IDS = ["codex", "devin", "antigravity"];
export const PROVIDER_LABELS = { codex: "Codex", devin: "Devin", antigravity: "Antigravity" };
export const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,95}$/;
export const EFFORT_PATTERN = /^[a-z]{1,12}$/;

function FirstExisting(candidates) {
  return candidates.find(file => file && fs.existsSync(file)) || null;
}

function OnPath(names) {
  const directories = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const extensions = process.platform === "win32" ? ["", ".exe", ".cmd"] : [""];
  for (const directory of directories) for (const name of names) for (const extension of extensions) {
    const file = path.join(directory, name + extension);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return file;
  }
  return null;
}

export function DevinCommand() {
  return FirstExisting([process.env.DEVIN_CLI_PATH]) || OnPath(["devin"]) || FirstExisting([
    path.join(process.env.LOCALAPPDATA || "", "Programs/Devin/resources/app/extensions/windsurf/devin/bin/devin.exe"),
    path.join(os.homedir(), ".local/bin/devin"),
  ]);
}

export function AntigravityCommand() {
  return FirstExisting([process.env.ANTIGRAVITY_CLI_PATH]) || OnPath(["agy"]) || FirstExisting([
    path.join(process.env.LOCALAPPDATA || "", "agy/bin/agy.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs/Antigravity/bin/agy.exe"),
    path.join(process.env.LOCALAPPDATA || "", "Programs/Antigravity CLI/agy.exe"),
    path.join(os.homedir(), ".local/bin/agy"),
  ]);
}

// npm .cmd shims need a shell on Windows; native binaries run directly.
function SpawnCli(command, args, rootDir) {
  const shell = process.platform === "win32" && /\.cmd$/i.test(command);
  return spawn(shell ? `"${command}"` : command, shell ? args.map(arg => `"${arg.replace(/"/g, '\\"')}"`) : args,
    { cwd: rootDir, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], shell });
}

// Provider model ids such as claude-opus-5-5-high encode effort as a suffix.
function GroupByEffort(ids, labels = {}) {
  const models = new Map();
  for (const id of ids) {
    const match = !id.includes("-sidekick-") && EFFORT_SUFFIX.exec(id);
    const base = match ? id.slice(0, match.index) : id;
    const entry = models.get(base) || { id: base, label: labels[base] || base, efforts: [] };
    if (match) entry.efforts.push(match[1]);
    models.set(base, entry);
  }
  for (const entry of models.values()) {
    entry.efforts.sort((a, b) => EFFORTS.indexOf(a) - EFFORTS.indexOf(b));
    entry.defaultEffort = entry.efforts.includes("high") ? "high" : entry.efforts.at(-1) || "";
  }
  return [...models.values()];
}

export function ProviderModelId(provider, model, effort) {
  return provider !== "codex" && effort ? `${model}-${effort}` : model;
}

export function ParseModelList(stdout) {
  const ids = [], labels = {};
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s*[*>]?\s*([a-z0-9][a-z0-9._-]{2,95})(?:\s{2,}|\t)(.*)$/i.exec(line) || /^\s*[*>]?\s*([a-z0-9][a-z0-9._-]*-[a-z0-9._-]+)\s*$/i.exec(line);
    if (!match || /^(model|id|name)$/i.test(match[1])) continue;
    ids.push(match[1]);
    if (match[2]) labels[match[1].includes("-sidekick-") ? match[1] : match[1].replace(EFFORT_SUFFIX, "")] = match[2].trim().replace(/\s*\((low|medium|high|xhigh|max)\)\s*$/i, "");
  }
  return GroupByEffort(ids, labels);
}

function CodexConfigModel() {
  try {
    const config = fs.readFileSync(path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "config.toml"), "utf8");
    return /^model\s*=\s*"([^"]+)"/m.exec(config)?.[1] || null;
  } catch { return null; }
}

async function CodexCatalog(rootDir) {
  const fallback = [ENCOUNTER_CODEX_MODEL, CodexConfigModel()].filter((id, index, list) => id && list.indexOf(id) === index)
    .map(id => ({ id, label: id, efforts: EFFORTS.slice(0, 5), defaultEffort: ENCOUNTER_CODEX_EFFORT }));
  const server = SpawnAppServer(rootDir);
  try {
    const listed = await new Promise((resolve, reject) => {
      let buffer = "";
      const timer = setTimeout(() => reject(new Error("timeout")), 20000);
      server.on("error", reject);
      server.stdout.setEncoding("utf8");
      server.stdout.on("data", chunk => {
        buffer += chunk;
        const lines = buffer.split("\n"); buffer = lines.pop();
        for (const line of lines) {
          let event; try { event = JSON.parse(line); } catch { continue; }
          if (event.id === 1) server.stdin.write(`${JSON.stringify({ method: "initialized", params: {} })}\n${JSON.stringify({ id: 2, method: "model/list", params: {} })}\n`);
          if (event.id === 2) { clearTimeout(timer); event.error ? reject(new Error(event.error.message)) : resolve(event.result.data || []); }
        }
      });
      server.stderr.resume();
      server.stdin.write(`${JSON.stringify({ id: 1, method: "initialize", params: { clientInfo: { name: "encounter_designer", version: "1.0.0" }, capabilities: {} } })}\n`);
    });
    const models = listed.filter(model => !model.hidden).map(model => ({ id: model.id, label: model.displayName || model.id,
      efforts: (model.supportedReasoningEfforts || []).map(item => item.reasoningEffort), defaultEffort: model.defaultReasoningEffort || "" }));
    return { available: true, models: [...fallback.filter(model => !models.some(item => item.id === model.id)), ...models] };
  } catch (error) {
    return { available: error.code !== "ENOENT", error: error.code === "ENOENT" ? "未找到本机 Codex CLI" : "", models: fallback };
  } finally { server.stdin.end(); server.kill(); }
}

async function CliCatalog(command, label, loginHint, fallback) {
  if (!command) return { available: false, error: `未找到本机 ${label} CLI`, models: fallback };
  try {
    const { stdout, stderr } = await RunFile(command, ["models"], { windowsHide: true, timeout: 30000, shell: /\.cmd$/i.test(command) });
    const models = ParseModelList(stdout);
    if (models.length) return { available: true, models };
    // An unknown listing format must not block a logged-in CLI; offer the known models instead.
    return /log|auth/i.test(stdout + stderr) ? { available: false, error: loginHint, models: fallback } : { available: true, models: fallback };
  } catch (error) {
    const text = `${error.stdout || ""}${error.stderr || ""}`;
    return /log|auth/i.test(text) ? { available: false, error: loginHint, models: fallback } : { available: true, models: fallback };
  }
}

const DEVIN_FALLBACK = GroupByEffort(["claude-opus-5-5-low", "claude-opus-5-5-medium", "claude-opus-5-5-high", "claude-opus-5-5-xhigh",
  "claude-sonnet-5-5-low", "claude-sonnet-5-5-medium", "claude-sonnet-5-5-high"]);
const ANTIGRAVITY_FALLBACK = GroupByEffort(["gemini-4-neon-low", "gemini-4-neon-medium", "gemini-4-neon-high", "gemini-4-neon-xhigh",
  "gemini-4-carbon-low", "gemini-4-carbon-medium", "gemini-4-carbon-high", "gemini-3.8-flash-medium", "gemini-3.8-flash-high"]);

export async function LoadProviderCatalog(rootDir) {
  const [codex, devin, antigravity] = await Promise.all([
    CodexCatalog(rootDir),
    CliCatalog(DevinCommand(), "Devin", "Devin CLI 未登录，请在终端运行 devin auth login", DEVIN_FALLBACK),
    CliCatalog(AntigravityCommand(), "Antigravity", "Antigravity CLI 未登录，请先在终端运行一次 agy 完成登录", ANTIGRAVITY_FALLBACK),
  ]);
  const defaults = { codex: [ENCOUNTER_CODEX_MODEL, ENCOUNTER_CODEX_EFFORT] };
  return Object.entries({ codex, devin, antigravity }).map(([id, entry]) => {
    const [model, effort] = defaults[id] || [entry.models[0]?.id || "", entry.models[0]?.defaultEffort || ""];
    return { id, label: PROVIDER_LABELS[id], available: entry.available, error: entry.error || "", models: entry.models,
      defaultModel: entry.models.some(item => item.id === model) ? model : entry.models[0]?.id || "", defaultEffort: effort };
  });
}

export function CreateProviderCatalogCache(rootDir, load = LoadProviderCatalog) {
  let value = null, loadedAt = 0, loading = null;
  return function Get(refresh = false) {
    if (!refresh && value && Date.now() - loadedAt < CATALOG_TTL) return Promise.resolve(value);
    loading ||= load(rootDir).then(result => { value = result; loadedAt = Date.now(); return result; }).finally(() => { loading = null; });
    return loading;
  };
}

function ReadExport(file) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    const steps = value.steps || value.trajectory?.steps || [];
    const reply = steps.filter(step => step.source === "agent" && typeof step.message === "string" && step.message.trim()).at(-1)?.message;
    return { sessionId: value.session_id || value.sessionId || null, reply: reply?.trim() || "" };
  } catch { return { sessionId: null, reply: "" }; }
}

async function LatestDevinSession(rootDir, since) {
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const database = new DatabaseSync(path.join(process.env.APPDATA || path.join(os.homedir(), ".local/share"), "devin/cli/sessions.db"), { readOnly: true });
    try {
      return database.prepare("select id from sessions where working_directory = ? and created_at >= ? order by created_at desc limit 1")
        .get(path.resolve(rootDir), Math.floor(since / 1000) - 5)?.id || null;
    } finally { database.close(); }
  } catch { return null; }
}

function ImageNote(images) {
  return images.length ? `\n\n标注截图文件（请用读取文件工具查看图片）：\n${images.map(file => `- ${file}`).join("\n")}` : "";
}

// Shared shell for print-mode CLIs: buffer the prompt from stdin, run one
// process per turn, and translate its output into the bridge contract.
function CreatePrintChild(args, Run) {
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  const output = args[args.indexOf("--output-last-message") + 1];
  const resumeId = args[1] === "resume" ? args[2] : null;
  const imageIndex = args.indexOf("--image");
  const images = imageIndex >= 0 ? [args[imageIndex + 1]] : [];
  let prompt = "", closed = false;
  child.Progress = value => child.stdout.write(`${JSON.stringify({ type: "progress", ...value })}\n`);
  child.Thread = id => child.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: id })}\n`);
  child.Close = (code, error) => {
    if (closed) return;
    closed = true;
    if (error) child.emit("error", error);
    child.emit("close", code);
  };
  child.stdin.on("data", chunk => { prompt += chunk.toString(); });
  child.stdin.on("finish", () => {
    try { Run({ child, prompt: prompt + ImageNote(images), output, resumeId, folder: path.dirname(output) }); }
    catch (error) { child.Close(1, error); }
  });
  return child;
}

function Attach(child, server) {
  child.pid = server.pid;
  server.stderr.resume();
  server.on("error", error => child.Close(1, error));
  return server;
}

export function CreateDevinChild(args, rootDir, { model, effort, command = DevinCommand(), spawnCli = SpawnCli } = {}) {
  if (!command) throw Object.assign(new Error("Devin CLI missing"), { code: "ENOENT" });
  const modelId = ProviderModelId("devin", model, effort);
  const child = CreatePrintChild(args, ({ child, prompt, output, resumeId, folder }) => {
    const promptFile = path.join(folder, "Prompt.txt"), exportFile = path.join(folder, "Export.json");
    fs.writeFileSync(promptFile, prompt);
    const startedAt = Date.now();
    const cliArgs = ["-p", "--prompt-file", promptFile, "--permission-mode", "dangerous", "--respect-workspace-trust", "false",
      "--process-model", "in-process", "--export", exportFile];
    if (modelId) cliArgs.push("--model", modelId);
    if (resumeId) cliArgs.push("-r", resumeId);
    const server = Attach(child, spawnCli(command, cliArgs, rootDir));
    if (resumeId) child.Thread(resumeId);
    child.Progress({ phase: "running", activity: "正在处理需求", model, effort });
    let text = "";
    server.stdout.setEncoding("utf8");
    server.stdout.on("data", chunk => {
      text += chunk;
    });
    server.on("close", async code => {
      const exported = ReadExport(exportFile);
      const sessionId = exported.sessionId || resumeId || await LatestDevinSession(rootDir, startedAt);
      if (sessionId && sessionId !== resumeId) child.Thread(sessionId);
      const reply = exported.reply || text.trim();
      if (reply) fs.writeFileSync(output, reply);
      child.Close(code === 0 && reply ? 0 : code || 1);
    });
  });
  return child;
}

function AcpToolActivity(update) {
  const kind = String(update?.kind || "").toLowerCase();
  const title = String(update?.title || "").toLowerCase();
  if (kind === "execute" || /command|shell|terminal|bash|powershell|run_command/.test(title)) return "正在执行本地命令";
  if (kind === "edit" || /edit|write|replace|patch|create/.test(title)) return "正在修改文件";
  if (kind === "read" || /read|view|open/.test(title)) return "正在读取文件";
  if (kind === "search" || /search|grep|find|glob|list/.test(title)) return "正在搜索代码";
  if (kind === "fetch" || /web|url|fetch|browser/.test(title)) return "正在查阅资料";
  return "正在调用工具";
}

function AcpPromptBlocks(text, imagePaths = []) {
  const missing = [];
  const blocks = [{ type: "text", text }];
  for (const file of imagePaths.filter(Boolean)) {
    try {
      const data = fs.readFileSync(file).toString("base64");
      blocks.push({ type: "image", data, mimeType: "image/png" });
    } catch { missing.push(file); }
  }
  if (missing.length) blocks[0].text += ImageNote(missing);
  return blocks;
}

function AcquireAcpClient(command, rootDir, { spawnCli = SpawnCli, pool, idleTimeoutMs = ACP_IDLE_TIMEOUT } = {}) {
  const store = pool || (spawnCli === SpawnCli ? defaultAcpPool : new Map());
  const key = `${command}\0${path.resolve(rootDir)}`;
  const existing = store.get(key);
  if (existing && !existing.closed) {
    existing.idleTimeoutMs = idleTimeoutMs;
    existing.clearIdle();
    return existing;
  }
  const server = spawnCli(command, ["acp", "--dangerously-skip-permissions"], rootDir);
  const pending = new Map();
  const listeners = new Map();
  let sequence = 0, buffer = "", activeCount = 0, idleTimer = null;

  const client = {
    pid: server.pid,
    closed: false,
    idleTimeoutMs,
    clearIdle() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = null; }
    },
    retain() {
      this.clearIdle();
      activeCount++;
    },
    release() {
      activeCount = Math.max(0, activeCount - 1);
      if (activeCount === 0 && !this.closed && this.idleTimeoutMs > 0) {
        this.clearIdle();
        idleTimer = setTimeout(() => this.close(), this.idleTimeoutMs);
        idleTimer.unref?.();
      }
    },
    send(payload) {
      if (!this.closed) server.stdin.write(`${JSON.stringify(payload)}\n`);
    },
    notify(method, params) {
      this.send({ jsonrpc: "2.0", method, params });
    },
    request(method, params, timeoutMs = ACP_REQUEST_TIMEOUT) {
      if (this.closed) return Promise.reject(new Error("Antigravity ACP connection closed"));
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timer = timeoutMs > 0 ? setTimeout(() => {
          pending.delete(id);
          reject(new Error(`Antigravity ACP ${method} timed out`));
        }, timeoutMs) : null;
        timer?.unref?.();
        pending.set(id, { resolve, reject, timer });
        this.send({ jsonrpc: "2.0", id, method, params });
      });
    },
    subscribe(sessionId, handler) {
      listeners.set(sessionId, handler);
      return () => { if (listeners.get(sessionId) === handler) listeners.delete(sessionId); };
    },
    close(error) {
      if (this.closed) return;
      this.closed = true;
      this.clearIdle();
      if (store.get(key) === this) store.delete(key);
      const failure = error || new Error("Antigravity ACP connection closed");
      for (const item of pending.values()) { if (item.timer) clearTimeout(item.timer); item.reject(failure); }
      pending.clear();
      for (const handler of [...listeners.values()]) handler({ type: "closed", error: failure });
      listeners.clear();
      try { server.stdin.end(); } catch {}
      const shutdown = setTimeout(() => { try { server.kill(); } catch {} }, 3000);
      shutdown.unref?.();
      server.once("close", () => clearTimeout(shutdown));
    },
  };

  server.stderr?.resume();
  server.stdout.setEncoding("utf8");
  server.stdout.on("data", chunk => {
    buffer += chunk;
    const lines = buffer.split("\n"); buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      let event; try { event = JSON.parse(line); } catch { continue; }
      if (event.id != null && !event.method) {
        const item = pending.get(event.id);
        if (!item) continue;
        if (item.timer) clearTimeout(item.timer);
        pending.delete(event.id);
        if (event.error) item.reject(new Error(event.error.message || "Antigravity ACP request failed"));
        else item.resolve(event.result);
        continue;
      }
      if (event.id != null && event.method) {
        if (event.method === "session/request_permission") {
          const options = event.params?.options || [];
          const picked = options.find(opt => opt.kind === "allow_always") || options.find(opt => opt.kind === "allow_once") || options[0];
          client.send({ jsonrpc: "2.0", id: event.id, result: { outcome: picked ? { outcome: "selected", optionId: picked.optionId } : { outcome: "cancelled" } } });
        } else {
          client.send({ jsonrpc: "2.0", id: event.id, error: { code: -32601, message: "Unsupported client method" } });
        }
        continue;
      }
      if (event.method === "session/update" && event.params?.sessionId) {
        listeners.get(event.params.sessionId)?.({ type: "update", update: event.params.update });
      }
    }
  });
  server.stdin.on("error", error => client.close(error));
  server.on("error", error => client.close(error));
  server.on("close", () => client.close());

  client.ready = client.request("initialize", {
    protocolVersion: 1,
    clientCapabilities: {},
    clientInfo: { name: "encounter_designer", version: "1.0.0" },
  });
  client.ready.catch(() => {});
  store.set(key, client);
  return client;
}

export function CreateAntigravityChild(args, rootDir, { model, effort, command = AntigravityCommand(), spawnCli = SpawnCli, pool, idleTimeoutMs = ACP_IDLE_TIMEOUT } = {}) {
  if (!command) throw Object.assign(new Error("Antigravity CLI missing"), { code: "ENOENT" });
  const modelId = ProviderModelId("antigravity", model, effort);
  const child = new EventEmitter();
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  const output = args[args.indexOf("--output-last-message") + 1];
  const resumeId = args[1] === "resume" ? args[2] : null;
  const imageIndex = args.indexOf("--image");
  const initialImages = imageIndex >= 0 ? [args[imageIndex + 1]] : [];
  const client = AcquireAcpClient(command, rootDir, { spawnCli, pool, idleTimeoutMs });
  client.retain();
  child.pid = client.pid;

  let prompt = "", closed = false, sessionId = null, unsubscribe = null;
  let reply = "", interrupted = false, activePrompt = null, queuedSteer = null;
  let resolveReady, rejectReady;
  const ready = new Promise((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  ready.catch(() => {});

  const Progress = value => child.stdout.write(`${JSON.stringify({ type: "progress", ...value })}\n`);
  const Thread = id => child.stdout.write(`${JSON.stringify({ type: "thread.started", thread_id: id })}\n`);

  function Close(code, error) {
    if (closed) return;
    closed = true;
    rejectReady(error || new Error("Antigravity session closed"));
    if (unsubscribe) { unsubscribe(); unsubscribe = null; }
    client.release();
    if (error) child.emit("error", error);
    child.emit("close", code);
  }

  async function RunPrompt(text, images) {
    reply = "";
    Progress({ phase: "running", activity: "正在处理需求", model, effort });
    const req = client.request("session/prompt", { sessionId, prompt: AcpPromptBlocks(text, images) }, 0);
    activePrompt = req;
    let result;
    try { result = await req; }
    finally { if (activePrompt === req) activePrompt = null; }
    if (closed) return;
    if (queuedSteer && !interrupted) {
      const next = queuedSteer;
      queuedSteer = null;
      return RunPrompt(next.text, next.images);
    }
    const finalReply = reply.trim();
    if (finalReply) fs.writeFileSync(output, finalReply);
    if (interrupted || result?.stopReason === "cancelled") { Close(0); return; }
    Close(finalReply ? 0 : 1);
  }

  child.stdin.on("data", chunk => { prompt += chunk.toString(); });
  child.stdin.on("finish", async () => {
    try {
      await client.ready;
      if (closed) return;
      let session;
      if (resumeId) {
        try { session = await client.request("session/resume", { sessionId: resumeId, cwd: rootDir, mcpServers: [] }); }
        catch { session = await client.request("session/load", { sessionId: resumeId, cwd: rootDir, mcpServers: [] }); }
        sessionId = session?.sessionId || resumeId;
      } else {
        session = await client.request("session/new", { cwd: rootDir, mcpServers: [] });
        sessionId = session?.sessionId;
      }
      if (!sessionId) throw new Error("Antigravity ACP missing sessionId");
      unsubscribe = client.subscribe(sessionId, message => {
        if (closed) return;
        if (message.type === "closed") { Close(1, message.error); return; }
        const update = message.update;
        if (update?.sessionUpdate === "agent_message_chunk" && update.content?.type === "text" && typeof update.content.text === "string") {
          reply += update.content.text;
        } else if (update?.sessionUpdate === "tool_call" || update?.sessionUpdate === "tool_call_update") {
          Progress({ activity: AcpToolActivity(update) });
        }
      });
      Thread(sessionId);
      Progress({ phase: "preparing", activity: "已连接，正在提交需求", model, effort });
      if (modelId) {
        try { await client.request("session/set_model", { sessionId, modelId }); } catch {}
      }
      resolveReady();
      if (interrupted) { Close(0); return; }
      await RunPrompt(prompt, initialImages);
    } catch (error) {
      if (interrupted) Close(0);
      else Close(1, error);
    }
  });

  child.steer = async (text, imagePath) => {
    await ready;
    if (closed) throw new Error("Antigravity session closed");
    const images = Array.isArray(imagePath) ? imagePath : imagePath ? [imagePath] : [];
    queuedSteer = { text, images };
    if (activePrompt && sessionId) client.notify("session/cancel", { sessionId });
  };

  child.interrupt = async () => {
    if (closed) return;
    interrupted = true;
    queuedSteer = null;
    try { await ready; } catch { Close(0); return; }
    if (!closed && sessionId) client.notify("session/cancel", { sessionId });
  };

  return child;
}

export function SpawnAgent(args, rootDir, { provider = "codex", model = ENCOUNTER_CODEX_MODEL, effort = ENCOUNTER_CODEX_EFFORT } = {}) {
  if (provider === "devin") return CreateDevinChild(args, rootDir, { model, effort });
  if (provider === "antigravity") return CreateAntigravityChild(args, rootDir, { model, effort });
  return CreateSteerableCodexChild(args, rootDir, { model, effort });
}
