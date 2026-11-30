// 抢卡与错峰时间窗的离线测试：用替身代替 colab.exe 与云端任务，不花任何算力。
// 运行：node --test MotionWorkbench/server/Script_ColabGrabTest.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, mock, test } from "node:test";

const tmpWorkspace = fs.mkdtempSync(path.join(os.tmpdir(), "mw_grab_test_"));
process.env.MOTION_WORKBENCH_WORKSPACE = tmpWorkspace;

const backend = await import("./Script_ColabCliBackend.mjs");
const { ScheduleTestHooks: hooks } = await import("./Script_WorkbenchServer.mjs");
const { acquireColabSession, ColabGrabExhaustedError, classifyColabError, resetColabSessionStateForTest } = backend;

function fakeColab(script) {
  const calls = [];
  const runCmd = async (exe, args, opts = {}) => {
    calls.push({ args, env: opts.envExtra || null });
    const out = script(args, calls);
    if (out instanceof Error) throw out;
    return out ?? "";
  };
  return { calls, runCmd };
}

function fakeClock() {
  let t = 1_000_000;
  return { now: () => t, sleep: async (ms) => { t += ms; }, elapsed: () => t - 1_000_000 };
}

const busy = () => new Error("HTTP 503 Service Unavailable");
const newCalls = (calls) => calls.filter((c) => c.args[0] === "new");

describe("acquireColabSession", () => {
  beforeEach(() => resetColabSessionStateForTest());

  test("503 两轮后第三轮抢到 L4；RETRIES=0，每轮间隔 30 秒", async () => {
    const clock = fakeClock();
    let l4Tries = 0;
    const { calls, runCmd } = fakeColab((args) => {
      if (args[0] !== "new") return "";
      if (args[2] === "L4" && ++l4Tries === 3) return "ok";
      return busy();
    });
    const res = await acquireColabSession({
      exe: "colab", lane: "mocap", gpuChain: ["L4", "A100", "G4"], policy: { intervalSec: 30, maxRounds: 10 },
      runCmd, sleep: clock.sleep, now: clock.now,
    });
    assert.equal(res.gpu, "L4");
    assert.equal(res.rounds, 3);
    assert.equal(res.sessionName, "mw_l4");
    assert.equal(newCalls(calls).length, 7);
    assert.ok(newCalls(calls).every((c) => c.env?.COLAB_CLI_ASSIGN_RETRIES === "0"));
    assert.equal(clock.elapsed(), 60_000);
  });

  test("一直 503：到轮数上限就停，抛 COLAB_GRAB_EXHAUSTED", async () => {
    const clock = fakeClock();
    const { calls, runCmd } = fakeColab((args) => (args[0] === "new" ? busy() : ""));
    await assert.rejects(
      acquireColabSession({
        exe: "colab", lane: "mocap", gpuChain: ["L4", "A100"], policy: { intervalSec: 30, maxRounds: 4 },
        runCmd, sleep: clock.sleep, now: clock.now,
      }),
      (err) => err instanceof ColabGrabExhaustedError && err.code === "COLAB_GRAB_EXHAUSTED" && err.rounds === 4
    );
    assert.equal(newCalls(calls).length, 8);
    assert.equal(clock.elapsed(), 3 * 30_000);
  });

  test("412 且自己的同名会话还在：直接接管", async () => {
    const { calls, runCmd } = fakeColab((args) => {
      if (args[0] === "new") return new Error("412 Precondition Failed: already has a runtime");
      if (args[0] === "sessions") return "NAME   GPU\nmw_l4  L4 running";
      return "";
    });
    const res = await acquireColabSession({ exe: "colab", lane: "mocap", gpuChain: ["L4", "A100"], runCmd });
    assert.deepEqual([res.gpu, res.sessionName, res.reused], ["L4", "mw_l4", true]);
    assert.equal(newCalls(calls).length, 1);
  });

  test("412 但不是自己的会话：跳过该型号，下一型号抢到", async () => {
    const { calls, runCmd } = fakeColab((args) => {
      if (args[0] === "new" && args[2] === "L4") return new Error("412 Precondition Failed");
      if (args[0] === "new" && args[2] === "A100") return "ok";
      if (args[0] === "sessions") return "No active sessions";
      return "";
    });
    const res = await acquireColabSession({
      exe: "colab", lane: "mocap", gpuChain: ["L4", "A100"], extraArgsFor: (g) => (g === "A100" ? ["--high-mem"] : []), runCmd,
    });
    assert.equal(res.gpu, "A100");
    assert.deepEqual(newCalls(calls).at(-1).args, ["new", "--gpu", "A100", "-s", "mw_a100", "--high-mem"]);
  });

  test("授权失败立刻报错，不再重试", async () => {
    const { calls, runCmd } = fakeColab(() => new Error("Please visit https://accounts.google.com/o/oauth2/auth?x=1"));
    await assert.rejects(acquireColabSession({ exe: "colab", lane: "mocap", gpuChain: ["L4", "A100"], runCmd }), /授权/);
    assert.equal(newCalls(calls).length, 1);
  });

  test("H3 占着 G4 时，提骨备选链跳过 G4（同型号不能双开）", async () => {
    const h3 = fakeColab(() => "ok");
    await acquireColabSession({ exe: "colab", lane: "h3", gpuChain: ["G4"], sessionNameFor: () => "mw_h3_g4", runCmd: h3.runCmd });
    const clock = fakeClock();
    const mocap = fakeColab((args) => (args[0] === "new" ? busy() : ""));
    await assert.rejects(
      acquireColabSession({
        exe: "colab", lane: "mocap", gpuChain: ["A100", "G4", "L4"], policy: { intervalSec: 30, maxRounds: 2 },
        runCmd: mocap.runCmd, sleep: clock.sleep, now: clock.now,
      }),
      ColabGrabExhaustedError
    );
    assert.ok(newCalls(mocap.calls).every((c) => c.args[2] !== "G4"));
    assert.equal(backend.getColabLaneStatus().h3.gpu, "G4");
  });

  test("已有热机直接复用，不发 colab new", async () => {
    const { calls, runCmd } = fakeColab(() => "ok");
    const res = await acquireColabSession({
      exe: "colab", lane: "mocap", gpuChain: ["L4", "A100"], existingSessions: [{ name: "mw_a100", detail: "A100" }], runCmd,
    });
    assert.deepEqual([res.gpu, res.reused], ["A100", true]);
    assert.equal(calls.length, 0);
  });

  test("错误分类", () => {
    assert.equal(classifyColabError("503 Service Unavailable"), "busy");
    assert.equal(classifyColabError("HTTP 412 Precondition Failed"), "exists");
    assert.equal(classifyColabError("ProxyError: SSLEOFError"), "network");
    assert.equal(classifyColabError("Enter the authorization code"), "auth");
    assert.equal(classifyColabError("something odd"), "other");
  });
});

function localKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function at(hh, mm = 0, dayOffset = 0) {
  const d = new Date(2026, 10, 29 + dayOffset, hh, mm, 0, 0);
  return d;
}

describe("错峰时间窗", () => {
  beforeEach(() => {
    mock.timers.enable({ apis: ["Date"], now: at(5, 0) });
    hooks.state.schedule = hooks.migrateSchedule({ items: [] });
    hooks.state.config = { ...hooks.state.config, colabCliPath: path.join(tmpWorkspace, "no_colab.exe") };
  });
  afterEach(() => mock.timers.reset());

  test("时间窗文本解析与重叠剔除", () => {
    assert.deepEqual(hooks.parseWindowsText("6:00-11:00，14:00~20:00"), [
      { start: "06:00", end: "11:00" },
      { start: "14:00", end: "20:00" },
    ]);
    assert.equal(hooks.normalizeScheduleWindows([{ start: "06:00", end: "11:00" }, { start: "10:00", end: "12:00" }]).length, 1);
  });

  test("入队分配：12:00 排今天 14:00 窗；21:00 排明天 06:00 窗", () => {
    mock.timers.setTime(at(12, 0).getTime());
    let occ = hooks.assignItemWindow(hooks.state.schedule, null);
    assert.deepEqual([occ.date, occ.window.start], [localKey(at(12)), "14:00"]);
    mock.timers.setTime(at(21, 0).getTime());
    occ = hooks.assignItemWindow(hooks.state.schedule, null);
    assert.deepEqual([occ.date, occ.window.start], [localKey(at(0, 0, 1)), "06:00"]);
  });

  test("旧 schedule.json（固定档位）迁移到时间窗", () => {
    const sch = hooks.migrateSchedule({
      runTime: "04:00",
      cascadeSlots: ["04:00", "06:00", "08:00", "12:00", "14:00", "16:00"],
      lastTriggeredSlots: {},
      items: [
        { id: "a", status: "pending", scheduledTime: "04:00" },
        { id: "b", status: "pending", scheduledTime: "12:00" },
        { id: "c", status: "pending", scheduledTime: "16:00" },
        { id: "d", status: "succeeded", scheduledTime: "08:00" },
      ],
    });
    assert.equal(sch.runTime, undefined);
    assert.equal(sch.cascadeSlots, undefined);
    assert.deepEqual(sch.items.slice(0, 3).map((x) => x.scheduledTime), ["06:00", "14:00", "14:00"]);
    assert.ok(sch.items.slice(0, 3).every((x) => x.scheduledDate === localKey(at(5))));
    assert.equal(sch.items[3].scheduledTime, "08:00");
  });

  test("时间窗内按阵抢：歇 30 分钟再抢、每窗最多 3 阵，窗口结束顺延到 14:00 窗", async () => {
    const today = localKey(at(5));
    hooks.state.tasks = [{ id: "t1", beatCode: "T1", stage3: { takes: [] }, storyboard: {}, stage4: { runs: [] } }];
    hooks.state.schedule.items = [
      { id: "s1", taskId: "t1", beatCode: "T1", kind: "stage3_h3", status: "pending", scheduledTime: "06:00", scheduledDate: today },
    ];
    let launches = 0;
    hooks.batchLaunchers.h3 = () => {
      launches++;
      return { donePromise: Promise.reject(new ColabGrabExhaustedError("满载", { rounds: 20, gpuChain: ["G4"] })) };
    };
    const waitIdle = async () => {
      await new Promise((r) => setTimeout(r, 5));
      for (let i = 0; i < 200 && hooks.state.schedule.runningBatch; i++) await new Promise((r) => setTimeout(r, 5));
    };

    mock.timers.setTime(at(5, 59).getTime());
    hooks.scheduleTick();
    await waitIdle();
    assert.equal(launches, 0, "窗口外不触发");

    mock.timers.setTime(at(6, 0).getTime());
    hooks.scheduleTick();
    await waitIdle();
    assert.equal(launches, 1);
    const item = hooks.state.schedule.items[0];
    assert.equal(item.status, "pending");
    assert.equal(item.triedInWindow, true);

    mock.timers.setTime(at(6, 20).getTime());
    hooks.scheduleTick();
    await waitIdle();
    assert.equal(launches, 1, "阵间歇内不再抢");

    for (const [h, m] of [[6, 31], [7, 2], [7, 40], [9, 0]]) {
      mock.timers.setTime(at(h, m).getTime());
      hooks.scheduleTick();
      await waitIdle();
    }
    assert.equal(launches, 3, "每个时间窗最多 3 阵");
    assert.match(hooks.state.schedule.items[0].scheduledTime, /^06:00$/);

    mock.timers.setTime(at(11, 1).getTime());
    hooks.scheduleTick();
    assert.equal(item.scheduledTime, "14:00");
    assert.equal(item.scheduledDate, today);
    assert.equal(item.deferHistory.length, 1);
    assert.equal(item.triedInWindow, false);
  });

  test("H3 与提骨两条队列并行：H3 成片一出，对应提骨立即开跑；同型号最后一条才放热机", async () => {
    const today = localKey(at(5));
    const mkTask = (id, withTake) => ({
      id, beatCode: id, storyboard: {}, stage4: { runs: [] },
      stage3: { takes: withTake ? [{ id: `${id}_take`, status: "succeeded", localPath: `${id}.mp4` }] : [] },
    });
    hooks.state.tasks = [mkTask("A", false), mkTask("B", false), mkTask("C", true)];
    const mk = (id, taskId, kind) => ({ id, taskId, beatCode: taskId, kind, status: "pending", scheduledTime: "06:00", scheduledDate: today });
    hooks.state.schedule.items = [mk("h3A", "A", "stage3_h3"), mk("h3B", "B", "stage3_h3"), mk("mA", "A", "stage4_mocap"), mk("mB", "B", "stage4_mocap"), mk("mC", "C", "stage4_mocap")];
    const log = [];
    const h3KeepWarm = {};
    const mocapKeepWarm = {};
    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    hooks.batchLaunchers.h3 = (task, opts) => {
      h3KeepWarm[task.id] = opts.keepWarm;
      log.push(`h3:${task.id}:start`);
      return {
        donePromise: delay(40).then(() => {
          task.stage3.takes.push({ id: `${task.id}_take`, status: "succeeded", localPath: `${task.id}.mp4` });
          log.push(`h3:${task.id}:done`);
        }),
      };
    };
    hooks.batchLaunchers.mocap = (task, opts) => {
      mocapKeepWarm[task.id] = opts.keepWarm;
      log.push(`mocap:${task.id}:start`);
      return { donePromise: delay(10).then(() => log.push(`mocap:${task.id}:done`)) };
    };
    const res = await hooks.runScheduledBatch("测试");
    assert.equal(res.started, true);
    for (let i = 0; i < 100 && hooks.state.schedule.runningBatch; i++) await delay(10);
    assert.equal(hooks.state.schedule.runningBatch, false);
    assert.ok(hooks.state.schedule.items.every((x) => x.status === "succeeded"), JSON.stringify(hooks.state.schedule.items.map((x) => [x.id, x.status, x.message])));
    const idx = (e) => log.indexOf(e);
    assert.ok(idx("mocap:C:start") < idx("h3:A:done"), "提骨不等 H3，直接并行开跑");
    assert.ok(idx("mocap:A:start") > idx("h3:A:done") && idx("mocap:A:start") < idx("h3:B:done"), "A 的成片一出，A 的提骨就开跑");
    assert.ok(idx("mocap:B:start") > idx("h3:B:done"));
    assert.deepEqual(h3KeepWarm, { A: true, B: false });
    assert.equal(mocapKeepWarm.C, true);
    assert.equal(mocapKeepWarm.B, false);
  });
});
