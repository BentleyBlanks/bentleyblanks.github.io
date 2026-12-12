import { Distance } from "./Scenes/FirstLevelEncounter/Script_LevelFlowModel.mjs";
import { CompileEncounters, ValidateEncounterDocument, GroupPath } from "./Scenes/FirstLevelEncounter/Script_LevelFlowEncounter.mjs";
import { InsideArea } from "./Scenes/FirstLevelEncounter/Script_LevelFlowGeometry.mjs";
import { ENCOUNTER_PLAY as CONFIG } from "./Scenes/FirstLevelEncounter/Data_Play.mjs";
import { ENCOUNTER_MISSION_AREA } from "./Data_Tuning_MissionArea.mjs";
import { DistanceToArea } from "./Script_MissionAreaGuard.mjs";
import { CompileEncounterVariant } from "./Script_EncounterVariants.mjs";

const DEFAULT_VARIANT = CompileEncounterVariant();
function ResolveVariant(variant = DEFAULT_VARIANT) {
  return variant?.timeline && variant?.evaluate ? variant : CompileEncounterVariant(variant);
}

const ToXZ = (pt) => (Array.isArray(pt) ? { x: pt[0], z: pt[1] } : { x: pt.x, z: pt.z });

const MISSION_AREA_CACHE = new WeakMap();
const NULL_COMPILED_KEY = Object.freeze({});

function GroupActiveDuringBeat(group, beatObj) {
  if (Number.isFinite(group.start) && Number.isFinite(group.end)
    && Number.isFinite(beatObj.start) && Number.isFinite(beatObj.end)) {
    return group.start <= beatObj.end && group.end >= beatObj.start;
  }
  return group.beat === beatObj.id || group.endBeat === beatObj.id;
}

function AddMergedDisc(discs, x, z, r, mergeDistM) {
  for (let i = 0; i < discs.length; i++) {
    const existing = discs[i];
    if (Math.hypot(existing.x - x, existing.z - z) <= mergeDistM) {
      if (r > existing.r) discs[i] = Object.freeze({ x: existing.x, z: existing.z, r });
      return;
    }
  }
  discs.push(Object.freeze({ x, z, r }));
}

/**
 * 解析当前遭遇节拍的软边界（供 Script_MissionAreaGuard.DistanceToArea 与 2D 战术地图共用）。
 * 优先采用变体 playConfig.missionAreas 中声明的显式区域；未声明时按本拍玩家主线与周边活跃友军/敌军编组生成宽松安全包络。
 */
export function ResolveEncounterMissionArea(beat, variant = DEFAULT_VARIANT, compiled = null) {
  const v = ResolveVariant(variant);
  const beatObj = typeof beat === "string" ? v.BeatById(beat) : beat;
  if (!beatObj || beatObj.cinematic || v.cinematics?.includes(beatObj.id)) {
    return Object.freeze({ id: beatObj?.id ?? "?", exempt: true, authored: false, capsules: [], discs: [], polygons: [] });
  }
  let byCompiled = MISSION_AREA_CACHE.get(v);
  if (!byCompiled) { byCompiled = new WeakMap(); MISSION_AREA_CACHE.set(v, byCompiled); }
  const cKey = compiled || NULL_COMPILED_KEY;
  let byBeat = byCompiled.get(cKey);
  if (!byBeat) { byBeat = new Map(); byCompiled.set(cKey, byBeat); }
  const cached = byBeat.get(beatObj.id);
  if (cached) return cached;

  const spec = v.playConfig?.missionAreas?.[beatObj.id];
  if (spec) {
    if (spec.exempt) {
      const res = Object.freeze({ id: beatObj.id, exempt: true, authored: true, capsules: [], discs: [], polygons: [] });
      byBeat.set(beatObj.id, res);
      return res;
    }
    const capsules = (spec.capsules || []).map((entry) => Object.freeze({
      key: entry.key || beatObj.id,
      points: Object.freeze((entry.points || []).map(ToXZ)),
      halfWidthM: entry.halfWidthM,
    }));
    const discs = (spec.discs || []).map((disc) => Object.freeze({
      x: Array.isArray(disc.center) ? disc.center[0] : disc.x,
      z: Array.isArray(disc.center) ? disc.center[1] : disc.z,
      r: disc.r,
    }));
    const polygons = (spec.polygons || []).map((polygon) => Object.freeze({
      id: polygon.id || beatObj.id,
      points: Object.freeze((polygon.points || []).map(ToXZ)),
    }));
    const res = Object.freeze({
      id: beatObj.id,
      exempt: false,
      authored: true,
      capsules: Object.freeze(capsules),
      discs: Object.freeze(discs),
      polygons: Object.freeze(polygons),
    });
    byBeat.set(beatObj.id, res);
    return res;
  }
  const route = (beatObj.p || []).map(ToXZ);
  const capsules = route.length
    ? [Object.freeze({ key: beatObj.id, points: Object.freeze(route), halfWidthM: ENCOUNTER_MISSION_AREA.defaultHalfWidthM })]
    : [];
  const discs = [];
  if (compiled?.groups && route.length) {
    const maxDist = ENCOUNTER_MISSION_AREA.groupIncludeMaxDistM;
    const mergeDist = ENCOUNTER_MISSION_AREA.discMergeDistM;
    for (const group of compiled.groups) {
      if (!group.enabled) continue;
      const isFriend = group.side === "friend";
      const isEnemy = group.side === "enemy";
      if (!isFriend && !isEnemy) continue;
      if (!GroupActiveDuringBeat(group, beatObj)) continue;
      const radius = isFriend ? ENCOUNTER_MISSION_AREA.friendGroupRadiusM : ENCOUNTER_MISSION_AREA.enemyGroupRadiusM;
      const anchors = [];
      if (group.route?.length) anchors.push(group.route.at(-1));
      if (isFriend && group.area?.center) anchors.push(group.area.center);
      else if (!anchors.length && group.area?.center) anchors.push(group.area.center);
      for (const anchor of anchors) {
        if (!anchor) continue;
        const near = route.some((pt) => Math.hypot(pt.x - anchor[0], pt.z - anchor[1]) <= maxDist);
        if (near) AddMergedDisc(discs, anchor[0], anchor[1], radius, mergeDist);
      }
    }
  }
  const res = Object.freeze({
    id: beatObj.id,
    exempt: !capsules.length && !discs.length,
    authored: false,
    capsules: Object.freeze(capsules),
    discs: Object.freeze(discs),
    polygons: Object.freeze([]),
  });
  byBeat.set(beatObj.id, res);
  return res;
}

/**
 * 运行时动态友军宽容：若存活友军正位于基准任务区附近（距离 <= maxOutsideM），
 * 为其补充局部作战保护圆（半径 bubbleRadiusM），避免玩家身处队友身旁却被判超出任务范围。
 */
export function ExpandMissionAreaWithLiveAllies(baseArea, allyPoints, tuning = ENCOUNTER_MISSION_AREA) {
  if (!baseArea || baseArea.exempt || !allyPoints?.length) return baseArea;
  const bubbleR = tuning?.liveAllyBubbleRadiusM ?? ENCOUNTER_MISSION_AREA.liveAllyBubbleRadiusM;
  const maxOutside = tuning?.liveAllyMaxOutsideM ?? ENCOUNTER_MISSION_AREA.liveAllyMaxOutsideM;
  if (!(bubbleR > 0)) return baseArea;
  const extraDiscs = [];
  for (const raw of allyPoints) {
    if (!raw) continue;
    const pt = Array.isArray(raw) ? { x: raw[0], z: raw[1] } : { x: raw.x, z: raw.z };
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.z)) continue;
    if (DistanceToArea(pt, baseArea) > maxOutside) continue;
    extraDiscs.push({ x: pt.x, z: pt.z, r: bubbleR });
  }
  if (!extraDiscs.length) return baseArea;
  return {
    ...baseArea,
    discs: [...(baseArea.discs || []), ...extraDiscs],
  };
}

export { CONFIG as ENCOUNTER_PLAY_CONFIG };

export function EncounterSceneSignals(frame, facts = [], variant = DEFAULT_VARIANT) {
  const cfg = ResolveVariant(variant).playConfig;
  return new Set([...cfg.signals.filter((s) => (s.beat ? frame.beat.id >= s.beat : frame.time >= s.time)).map((s) => s.id), ...facts]);
}
export function EncounterStartBeat(time = 0, variant = DEFAULT_VARIANT) {
  const timeline = ResolveVariant(variant).timeline;
  return timeline.find((b) => time < b.end) || timeline.at(-1);
}
export function EncounterCanPlay(time, variant = DEFAULT_VARIANT) {
  const v = ResolveVariant(variant), cfg = v.playConfig;
  const beat = EncounterStartBeat(time, v);
  const first = v.BeatById(cfg.firstPlayableBeat);
  return !!first && beat.start >= first.start && !v.cinematics.includes(beat.id) && !!cfg.gates[beat.id];
}
export function EncounterFirstPlayable(variant = DEFAULT_VARIANT) {
  const v = ResolveVariant(variant);
  return v.BeatById(v.playConfig.firstPlayableBeat);
}
const OPENING_CUTSCENE_SEGMENTS = Object.freeze({
  "01a": "01-1",
  "01b": "01-2",
  "01c": "01-2",
  "01d": "01-3",
  "01e": "01-3",
  "02a": "01-4",
  "02b": "02-1",
  "02c": "02-1",
  "02d": "02-1",
  "02e": "02-1",
  "02f": "02-2",
});
/**
 * Map a cinematic beat time (01a–02f) to its previewable 3D Timeline v2 opening segment.
 * Returns null for combat beats or non-opening cinematics (keeps EncounterCanPlay strict).
 */
export function EncounterCutsceneAt(time, variant = DEFAULT_VARIANT) {
  const v = ResolveVariant(variant);
  const beat = EncounterStartBeat(time, v);
  if (!beat || !Object.hasOwn(OPENING_CUTSCENE_SEGMENTS, beat.id)) return null;
  const first = EncounterFirstPlayable(v);
  if (!first) return null;
  return Object.freeze({
    kind: "opening",
    timelineId: "FirstLevelOpeningCampaign",
    segmentId: OPENING_CUTSCENE_SEGMENTS[beat.id],
    beatId: beat.id,
    handoffTime: first.start,
  });
}
/** Resolve a campaign stage number/id or beat id into { time, opening, stage, beat }. */
export function ResolveEncounterStageStart(variant = DEFAULT_VARIANT, stageOrBeat = null, { skipOpening = false } = {}) {
  const v = ResolveVariant(variant);
  skipOpening ||= !!v.spec?.skipOpening;
  const firstPlayable = EncounterFirstPlayable(v);
  if (stageOrBeat == null || stageOrBeat === "") {
    return { time: firstPlayable.start, opening: !skipOpening, stage: v.stages[0], beat: firstPlayable };
  }
  const raw = String(stageOrBeat).trim();
  const beatExact = v.timeline.find((b) => b.id.toLowerCase() === raw.toLowerCase());
  if (beatExact && EncounterCanPlay(beatExact.start, v)) {
    const stage = v.stages.find((s) => s.id === beatExact.stage) || v.stages[0];
    return { time: beatExact.start, opening: false, stage, beat: beatExact };
  }
  const num = Number(raw);
  const stage = v.stages.find((s, idx) => s.id === raw || s.id === raw.padStart(2, "0") || (Number.isInteger(num) && idx + 1 === num)) || null;
  if (stage) {
    const stageIndex = v.stages.indexOf(stage);
    if (stageIndex === 0) {
      return { time: firstPlayable.start, opening: !skipOpening, stage, beat: firstPlayable };
    }
    const playable = stage.beats.find((b) => EncounterCanPlay(b.start, v))
      || v.timeline.find((b) => b.start >= stage.start && EncounterCanPlay(b.start, v))
      || firstPlayable;
    return { time: playable.start, opening: false, stage, beat: playable };
  }
  return { time: firstPlayable.start, opening: !skipOpening, stage: v.stages[0], beat: firstPlayable };
}
export function EncounterPlayerYaw(beat) {
  const from = beat.p[0], to = beat.lookAt || beat.p.find((p) => Distance(p, from) > 0.1);
  return to ? Math.atan2(from[0] - to[0], from[1] - to[1]) : Math.PI / 2;
}
export function EncounterActorSpec(actor, carrier = null, variant = DEFAULT_VARIANT) {
  const cfg = ResolveVariant(variant).playConfig;
  const civilian = actor.side === "civilian", castId = cfg.casts[actor.id] || null;
  const next = {
    id: actor.id, name: actor.name, castId, side: actor.side === "enemy" ? "ija" : civilian ? "civ" : "nra",
    x: actor.p[0], z: actor.p[1], yawDeg: -(actor.heading || 0) * 180 / Math.PI,
    stance: ["prone", "wounded", "dead", "down"].includes(actor.pose) ? "prone" : ["kneel", "crouch"].includes(actor.pose) ? "crouch" : "stand",
    state: ["dead", "wounded", "down"].includes(actor.pose) ? "down" : "alive", aim: !!actor.firing || actor.pose === "shoot",
    kind: actor.kind === "tank" ? "tank" : actor.kind === "cart" ? "cart" : actor.kind === "donkey" ? "animal" : actor.kind === "child" ? "child" : actor.kind === "quilt" ? "soldier" : civilian ? "civilian" : "soldier",
    weapon: civilian || actor.id === "winter" ? null : actor.side === "enemy" ? (actor.heavy ? "Type11" : "Type38") : (actor.heavy ? "Zb26" : "HanYang"),
    shape: "tankette", ...(actor.kind === "cart" ? { animal: false } : {}),
    ...(actor.kind === "tank" && Number.isFinite(actor.turret) ? { arc: { yawDeg: -actor.turret * 180 / Math.PI } } : {}),
  };
  if (actor.kind === "quilt" && (actor.carried || next.state === "down")) next.lie = "along";
  if (actor.kind === "quilt" && actor.pose === "wounded") next.supine = true;
  if (actor.unarmed) next.weapon = null;
  if (actor.parentId && carrier) {
    const yaw = -(carrier.heading || 0), c = Math.cos(yaw), s = Math.sin(yaw), dx = actor.p[0] - carrier.p[0], dz = actor.p[1] - carrier.p[1];
    next.ride = { on: carrier.id, x: c * dx - s * dz, z: s * dx + c * dz, y: actor.elevation || 0, yawDeg: next.yawDeg - yaw * 180 / Math.PI };
    if (next.state === "down") next.lie = "along";
  }
  return next;
}

// Puppets without an authored heading face where they actually move (yawDeg: forward = (-sin, -cos)).
export function EncounterPuppetYaw(previous, spec, dt, facing = CONFIG.puppetFacing) {
  if (!previous || !Number.isFinite(previous.x) || !Number.isFinite(previous.yawDeg) || !(dt > 0)) return spec.yawDeg;
  const dx = spec.x - previous.x, dz = spec.z - previous.z, moved = Math.hypot(dx, dz);
  if (moved > facing.teleportM || moved < facing.minSpeedMps * dt) return previous.yawDeg;
  const current = previous.yawDeg * Math.PI / 180, wanted = Math.atan2(-dx, -dz);
  const delta = Math.atan2(Math.sin(wanted - current), Math.cos(wanted - current)), limit = facing.turnRateRadS * dt;
  return (current + Math.max(-limit, Math.min(limit, delta))) * 180 / Math.PI;
}

// Initial yaw for AI soldiers without an authored heading: prefer route direction, then
// near-future authored motion, then the beat's own travel direction, so allies never spawn
// facing north (-Z) while marching south (+Z).
export function EncounterInitialActorYaw(actor, { route = null, routeIndex = 0, futureActor = null, beat = null } = {}) {
  if (Number.isFinite(actor?.heading)) return -actor.heading;
  if (Array.isArray(route) && route.length >= 2) {
    const idx = Math.max(0, Math.min(route.length - 1, routeIndex | 0));
    const from = idx < route.length - 1 ? route[idx] : route[idx - 1];
    const to = idx < route.length - 1 ? route[idx + 1] : route[idx];
    const dx = to[0] - from[0], dz = to[1] - from[1];
    if (Math.hypot(dx, dz) > 0.05) return Math.atan2(-dx, -dz);
  }
  if (actor?.p && futureActor?.p) {
    const dx = futureActor.p[0] - actor.p[0], dz = futureActor.p[1] - actor.p[1];
    if (Math.hypot(dx, dz) > 0.05) return Math.atan2(-dx, -dz);
  }
  if (beat) return EncounterPlayerYaw(beat);
  return 0;
}

// Order yaw for AI soldiers. Leave yaw undefined when the authored frame specifies no
// heading so DirectActor preserves the soldier's natural movement facing instead of
// snapping them back to north (0 rad) every time they pause within reachM.
export function EncounterOrderYaw({
  currentHeading = undefined,
  afterRouteLookAt = null,
  position = null,
  moving = false,
  combat = false,
  routeFinished = false,
  guide = false,
  target = null,
  suspicionPlayer = null,
} = {}) {
  if (suspicionPlayer && position) {
    return {
      yaw: Math.atan2(-(suspicionPlayer.x - position.x), -(suspicionPlayer.z - position.z)),
      forceYaw: true,
    };
  }
  let yaw = Number.isFinite(currentHeading) ? -currentHeading : undefined;
  if (afterRouteLookAt && routeFinished && !moving && !combat && position) {
    yaw = Math.atan2(position.x - afterRouteLookAt[0], position.z - afterRouteLookAt[1]);
  }
  if (guide && moving && target && position) {
    yaw = Math.atan2(position.x - target[0], position.z - target[1]);
  }
  return { yaw, forceYaw: false };
}

// Authored time is a director clock. Gameplay facts, not preview lifetimes,
// decide deaths, area triggers and reinforcement slots after the chosen keyframe.
export class EncounterPlayPlan {
  constructor(document = undefined, time = 0, variant = DEFAULT_VARIANT) {
    this.variant = ResolveVariant(variant);
    this.config = this.variant.playConfig;
    const timeline = this.variant.timeline;
    this.document = ValidateEncounterDocument(structuredClone(document ?? this.variant.defaultDocument), timeline);
    this.startBeat = time === 0 ? EncounterFirstPlayable(this.variant) : EncounterStartBeat(time, this.variant);
    if (!EncounterCanPlay(this.startBeat.start, this.variant)) throw new Error("镜头动画段暂不支持 Play");
    this.time = this.startBeat.start; this.elapsed = 0; this.beatIndex = timeline.indexOf(this.startBeat);
    this.startIndex = this.beatIndex; this.enteredAt = new Map([[this.startBeat.id, 0]]);
    this.beatOrder = new Map(timeline.map((beat, index) => [beat.id, index]));
    this.compiled = CompileEncounters(this.document, timeline);
    this.dead = new Set(); this.spawned = new Set(); this.triggers = new Map(); this.groups = new Map();
    this.interacted = new Set(); this.completed = false; this.waiting = null; this.beatElapsed = 0;
    this.facts = new Set(); this.killed = new Set(); this.phaseKills = new Set(); this.completedBeats = [];
    this.entryPosition = [...this.startBeat.p[0]];
    const snapshot = this.variant.evaluate(this.time, this.document);
    for (const actor of snapshot.actors) if (actor.pose === "dead") this.dead.add(actor.id);
    for (const trigger of this.compiled.triggers) if (trigger.firedAt !== null && trigger.firedAt <= this.time) this.triggers.set(trigger.id, trigger.firedAt);
    for (const group of this.compiled.groups) {
      const expired = group.lives.filter((l) => l.fall <= this.time).length;
      const prior = group.lives.filter((l) => l.born <= this.time).length;
      this.groups.set(group.id, { count: prior, lastSpawn: -Infinity });
      for (let i = 0; i < expired; i++) this.dead.add(group.id + "_" + i);
      for (let i = 0; i < prior; i++) this.spawned.add(group.id + "_" + i);
    }
    // A selected combat keyframe starts its required encounter fresh. Preview
    // lifetime estimates are not evidence that its required targets were killed.
    const required = new Set([...(this.gate.clear || []), ...(this.gate.kills?.groups || [])]);
    for (const id of required) {
      const group = this.groups.get(id); if (group) group.count = 0;
      for (const dead of this.dead) if (dead.startsWith(id + "_")) this.dead.delete(dead);
      const spec = this.compiled.groups.find((g) => g.id === id), trigger = this.compiled.triggers.find((t) => t.id === spec?.triggerId);
      if (spec?.enabled && trigger && this.beatOrder.get(trigger.endBeat) < this.startIndex) this.triggers.set(trigger.id, 0);
    }
    for (const id of this.gate.kill || []) this.dead.delete(id);
    if (this.startBeat.id >= "06g") this.facts.add("tank1Destroyed");
    if (this.startBeat.id >= "06i") this.facts.add("tank2Destroyed");
    this.initial = snapshot.actors
      .filter((a) => !required.has(a.groupId) && !this.dead.has(a.id))
      .map((a) => (this.gate.kill || []).includes(a.id) ? { ...a, pose: "shoot", firing: true } : a);
  }
  get beat() { return this.variant.timeline[this.beatIndex]; }
  get gate() { return this.config.gates[this.beat.id]; }
  Frame() {
    const frame = this.variant.evaluate(Math.min(this.time, this.beat.end - 0.001), this.document);
    for (const a of frame.actors) {
      if ((this.gate.kill || []).includes(a.id) && !this.dead.has(a.id)) { a.pose = "shoot"; a.firing = true; }
      if (a.kind === "tank") a.pose = this.facts.has(a.id + "Destroyed") ? "burn" : "stand";
    }
    return frame;
  }
  Kill(id) { if (!this.dead.has(id)) { this.killed.add(id); this.phaseKills.add(id); } this.dead.add(id); }
  Interact() { this.interacted.add(this.beat.id); for (const signal of this.gate.signals || []) this.facts.add(signal); }
  Area() {
    const trigger = this.gate.target !== "end" && this.compiled.triggers.find((t) => t.id === "Arrival_" + this.beat.id);
    const r = (this.config.reachByBeat?.[this.beat.id] ?? this.config.reachM) * 2;
    return trigger?.area || { shape: "circle", center: this.beat.p.at(-1), size: [r, r] };
  }
  CanInteract(player) { return !!this.gate.action && InsideArea(player, this.Area()) && !this.interacted.has(this.beat.id); }
  Step(dt, player, aliveIds, events = {}) {
    if (this.completed) return;
    const timeline = this.variant.timeline;
    this.elapsed += dt;
    this.beatElapsed += dt; this.time = Math.min(this.beat.end - 0.001, this.beat.start + this.beatElapsed);
    for (const trigger of this.compiled.triggers) {
      if (this.triggers.has(trigger.id) || this.beatIndex < this.beatOrder.get(trigger.beat) || this.beatIndex > this.beatOrder.get(trigger.endBeat)) continue;
      const entered = this.enteredAt.get(trigger.beat) ?? (this.beatOrder.get(trigger.beat) < this.startIndex ? this.variant.BeatById(trigger.beat).start - this.startBeat.start : null);
      if (entered === null || this.elapsed - entered < trigger.delay) continue;
      if (trigger.mode === "time" || InsideArea(player, trigger.area)) this.triggers.set(trigger.id, this.elapsed);
    }
    for (const fact of events.facts || []) this.facts.add(fact);
    const gate = this.gate, waiting = [];
    if (gate.area) {
      if (this.beat.winter === "drag" && Array.isArray(events.dragPosition)) {
        if (!InsideArea(events.dragPosition, this.Area())) waiting.push("drag");
      } else if (!InsideArea(player, this.Area()) || Distance(player, this.entryPosition) < 0.1) {
        waiting.push("reach");
      }
    }
    if (gate.retreat && Distance(player, this.beat.p.at(-1)) > this.config.reachM) waiting.push("retreat");
    if ((gate.kill || []).some((id) => !this.killed.has(id))) waiting.push("combat");
    if ((gate.clear || []).some((id) => {
      const group = this.compiled.groups.find((g) => g.id === id);
      return group?.enabled && (this.groups.get(id).count < group.count || Array.from({ length: group.count }, (_, i) => id + "_" + i).some((actor) => !this.dead.has(actor)));
    })) waiting.push("combat");
    if (gate.kills) {
      const available = this.compiled.groups.filter((g) => g.enabled && gate.kills.groups.includes(g.id)).reduce((sum, g) => sum + g.count, 0);
      if ([...this.killed].filter((id) => gate.kills.groups.some((group) => id.startsWith(group + "_"))).length < Math.min(gate.kills.count, available)) waiting.push("combat");
    }
    if (gate.action && !this.interacted.has(this.beat.id)) waiting.push("interact");
    if (gate.fact && !this.facts.has(gate.fact)) waiting.push("event");
    if (gate.event && !events[gate.event]) waiting.push("event");
    if (gate.escort && (events.escorted || 0) < gate.escort) waiting.push("escort");
    if ((gate.departed || []).some((id) => !events.departed?.includes(id))) waiting.push("departure");
    this.conditions = [...new Set(waiting)]; this.waiting = this.conditions[0] || null;
    if (!this.waiting) {
      this.completedBeats.push(this.beat.id);
      let next = this.beatIndex + 1;
      while (next < timeline.length && !EncounterCanPlay(timeline[next].start, this.variant)) next++;
      if (next === timeline.length) { this.completed = true; return; }
      for (let index = this.beatIndex + 1; index <= next; index++) this.enteredAt.set(timeline[index].id, this.elapsed);
      this.beatIndex = next; this.time = this.beat.start; this.beatElapsed = 0; this.phaseKills.clear(); this.entryPosition = [...player];
    }
  }
  Spawns(aliveIds) {
    const result = [];
    for (const group of this.compiled.groups) {
      if (!group.enabled || !this.triggers.has(group.triggerId) || (this.time >= group.end && ![...(this.gate.clear || []), ...(this.gate.kills?.groups || [])].includes(group.id))) continue;
      const state = this.groups.get(group.id), live = [...aliveIds].filter((id) => id.startsWith(group.id + "_")).length;
      if (state.count >= group.count || live >= group.maxAlive || group.reinforceAfterClear && state.count >= group.maxAlive && live > 0) continue;
      if (this.elapsed - state.lastSpawn < group.interval) continue;
      const index = state.count, path = GroupPath(group, index);
      const lateGarrison = this.beatIndex === this.startIndex
        && ["suppress", "guard", "flank"].includes(group.behavior)
        && (this.gate.clear || []).includes(group.id)
        && this.beatOrder.get(group.beat) < this.startIndex
        && path.length > 1;
      const route = lateGarrison ? [path.at(-1)] : path;
      const p = route[0];
      result.push({
        id: group.id + "_" + index, name: group.label, side: group.side, kind: "person", p, pose: "stand", groupId: group.id,
        heavy: group.weapon === "machineGun" && index % group.maxAlive === 0, route, group,
      });
    }
    return result;
  }
  Spawned(actor) {
    this.spawned.add(actor.id);
    const group = this.groups.get(actor.groupId);
    if (group) { group.count++; group.lastSpawn = this.elapsed; }
  }
  State() {
    return {
      variant: this.variant.id, scene: this.config.scene, beat: this.beat.id, startBeat: this.startBeat.id,
      time: this.time, timelineTime: this.beat.start, elapsed: this.elapsed, waiting: this.waiting,
      conditions: this.conditions || [], completed: this.completed, completedBeats: [...this.completedBeats],
      dead: [...this.dead], triggers: [...this.triggers.keys()],
    };
  }
}
