// Unity-style PlayableDirector (`TimelineDirector`) and multi-instance `TimelineManager`.
//
// Zero dependency on `Script_EditorBlockoutPreviz.mjs` or `Blockout/*.json`.
// Runs any `tengxian-timeline/2` intermediate JSON file in:
//   - `cinematic` mode   (camera takeover, skip support, optional free-look, HUD/viewmodel hide)
//   - `interactive` mode (layered input lock, Wait/Gate markers for player F / events)
//   - `setpiece` mode    (non-blocking concurrent director running alongside live combat!)
//
// Deterministic `Seek(t)` evaluates continuous tracks purely via `EvaluateTimelineAt` (`func(t)`),
// while discrete markers fire cleanly on time crossing and honor `onSkip: "apply" | "ignore"`.

import * as THREE from "three";
import {
  NormalizeTimelineAsset, ValidateTimelineAsset, CollectTimelineDependencies,
  EvaluateTimelineAt, CollectFiredMarkers, CollectSkipActions, BuildVoiceLineMap,
  TIMELINE_V2_FPS, TIMELINE_V2_LINE_FALLBACK_S, TIMELINE_INPUT_LOCKS,
} from "./Script_TimelineAsset.mjs";
import { TimelinePrefabRegistry, TimelineSceneBinder, BuildPuppetUnitFromPrefab } from "./Script_TimelineBindings.mjs";
import { TimelineActionRegistry, ResolveTimelineSfxSpec, TIMELINE_SFX_URL_VERSION } from "./Script_TimelineActions.mjs";
import { PREVIZ_FREE_LOOK, WrapDeg } from "./Script_EditorBlockoutPrevizPlan.mjs";
import { BlockoutPrevizAircraft } from "./Script_EditorBlockoutPrevizAircraft.mjs";
import { BlockoutPrevizFx } from "./Script_EditorBlockoutPrevizFx.mjs";
import { FlareTrack } from "./Script_FlareTrack.mjs";
import { DialoguePlayer } from "./Script_DialoguePlayer.mjs";
import { LoadFaceTracks, SampleLineFaceTrack } from "./Script_FaceTrack.mjs";
import { SampleSpeechEnvelope } from "./Script_SpeechEnvelope.mjs";
import { BLOCKOUT_PREVIZ_CLIP_LIBRARIES, PREVIZ_WEAPON_SLUNG } from "./Data_BlockoutPrevizClips.mjs";
import { XBOT_PREVIZ_CLIPS } from "./Data_BlockoutXBotClips.mjs";
import { SOUND_NAMES } from "./Script_Audio.mjs";
import { T } from "./Script_Text.mjs";

const DEG = Math.PI / 180;
const VOICE_PREFIX = "timelineV2.";
const URL_SFX_PREFIX = "timelineV2Sfx.";
const SMOKE_KIND = Object.freeze({ SmokeDust: "dust", SmokeWhite: "screen", SmokeBlack: "black" });
const FREE_LOOK_KEYS = Object.freeze({ ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] });
const MOVE_KEYS = new Set(["KeyW", "KeyA", "KeyS", "KeyD"]);
const EYELID_KEYS = new Set(["KeyF", "KeyC"]);
const PINNED_STRUGGLE_HINTS = Object.freeze([
  "塌木死死压住腰胯，挣不动……",
  "右前两步泥里就是汉阳造，手差半截够不着……",
  "断梁纹丝不动，泥水灌进领口……",
]);

let nextDirectorSerial = 1;

// Shared clip-library loader promise so multiple timelines share one download
let sharedClipLibraryPromise = null;
let sharedClipLibrary = null;

async function EnsureSharedClipLibraries(puppets, { metadataOnly = true } = {}) {
  if (sharedClipLibrary) {
    puppets?.SetOpeningLibrary?.(sharedClipLibrary);
    return sharedClipLibrary;
  }
  sharedClipLibraryPromise ||= (async () => {
    const api = await import("./Script_OpeningStoryboardAnimation.mjs");
    const library = await api.LoadOpeningStoryboardAnimation({ metadataOnly });
    if (typeof api.AddOpeningClipLibrary === "function") {
      let previzProps = null;
      try {
        const [props, mod] = await Promise.all([
          import("./Script_OpeningProps.mjs"),
          import("./Script_EditorBlockoutPrevizProps.mjs"),
        ]);
        previzProps = mod;
        previzProps.RegisterPrevizProps(props.RegisterOpeningProp);
      } catch (error) { console.warn("[TimelineDirector] prop registration skipped:", error); }

      const loaded = await Promise.all(BLOCKOUT_PREVIZ_CLIP_LIBRARIES.map(async (lib) => {
        if (metadataOnly && lib.name === "CollectionCare") return null;
        try {
          const v = `?v=${encodeURIComponent(lib.version)}`;
          const resp = await fetch(lib.base + lib.manifest + v);
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const config = await resp.json();
          if (metadataOnly) return { config, record: null };
          const row = (config.models || []).find((m) => m.id === "TengxianNra02") || config.models?.[0];
          if (!row?.file) return null;
          const recResp = await fetch(lib.base + row.file + v);
          if (!recResp.ok) throw new Error(`HTTP ${recResp.status}`);
          return { config, record: await recResp.json() };
        } catch { return null; }
      }));
      for (const item of loaded) {
        if (!item) continue;
        api.AddOpeningClipLibrary(item.config, item.record, { weaponSlung: PREVIZ_WEAPON_SLUNG });
        previzProps?.SetPrevizPropScales?.(item.config.props);
      }
    }
    sharedClipLibrary = { api, library };
    return sharedClipLibrary;
  })().catch((error) => {
    sharedClipLibraryPromise = null;
    console.warn("[TimelineDirector] clip library unavailable, using native fallback:", error);
    return null;
  });
  const lib = await sharedClipLibraryPromise;
  if (lib) puppets?.SetOpeningLibrary?.(lib);
  return lib;
}

// ---------------------------------------------------------------------------
// TimelineDirector (Single PlayableDirector instance)

export class TimelineDirector {
  constructor({
    host,
    resolver,
    prefabs = null,
    actions = null,
    groundAt = null,
    standAt = null,
    env = null,
    encounter = null,
    manager = null,
    onComplete = null,
    onGatePaused = null,
    metadataOnly = true,
  } = {}) {
    this.directorId = `d${nextDirectorSerial++}`;
    this.host = host || {};
    this.resolver = resolver || {};
    this.prefabs = prefabs || new TimelinePrefabRegistry();
    this.actions = actions || new TimelineActionRegistry();
    this.groundAt = groundAt || resolver?.groundAt || (() => 0);
    this.standAt = standAt || this.groundAt;
    this.env = env || host?.ctx?.env || null;
    this.encounter = encounter || null;
    this.manager = manager || null;
    this.onComplete = onComplete;
    this.onGatePaused = onGatePaused;
    this.metadataOnly = !!metadataOnly;

    this.doc = null;
    this.deps = null;
    this.validation = null;
    this.voice = null;
    this.voiceMap = new Map();
    this.loadedVoices = new Set();
    this.urlCues = new Map();
    this.faceTracksLoaded = new Set();
    this.openingLib = null;

    this.binder = new TimelineSceneBinder({ resolver: this.resolver, prefabs: this.prefabs });
    this.baseUnits = new Map();

    this.loaded = false;
    this.active = false;
    this.paused = false;
    this.disposed = false;
    this.waitingGate = null;
    this.t = 0;
    this.prevT = -1e-6;
    this.wallT = 0;
    this.timeScale = 1;
    this.inputLock = "none";
    this.baseHour = null;
    this.lastEval = null;
    this.lastCamera = null;
    this.lastShotId = null;
    this.entryCamera = null;
    this._lastEnvHour = null;
    this.runtimeSignals = new Map();
    this.lastSignalKey = "";
    this.smoke = new Map();
    this.fallingSoil = new Map();
    this.discreteFallingSoil = new Set();
    this.timers = [];
    this.speaking = new Map();
    this.transientShake = { strength: 0, until: 0 };
    this.missingActions = new Set();
    this.missingClips = new Set();
    this.missingLines = new Set();
    this.missingSfx = new Set();

    this._cam = new THREE.Vector3();
    this._v = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this.dialogue = null;
    this.air = null;
    this.fx = null;
    this.flareTrack = null;

    this.freeLook = { segment: -1, active: false, yawDeg: 0, pitchDeg: 0, defaultYaw: 0, defaultPitch: 0, yawCenterDeg: null, yawLimitDeg: null, keys: new Set(), nudges: 0 };
    this.walkGate = { keys: new Set(), pos: null, dist: 0, stepDist: 0, carry: null };
    this.eyelid = { holding: false, close: 0, holdElapsed: 0 };
    this.struggle = { timer: 0, dur: 0.48, dirX: 0, dirZ: 0, cooldown: 0, count: 0, hintUntil: 0, hintText: "" };
    this.domBuilt = false;
    this.root = null;
    this.skipButton = null;
    this.elBlack = null;
    this.elFlash = null;
    this.elEyelids = null;
    this.elEyelidTop = null;
    this.elEyelidBottom = null;
    this.elEyelidVig = null;
    this.elStruggle = null;
    this.elLockHint = null;
    this.elCaption = null;
    this.elSubs = null;
    this.captionText = "";
    this.subsKey = "";

    this.BindFreeLook();
  }

  // -------------------------------------------------------------------------
  // Loading & Pre-Warm Dependency Preparation

  async Load(docOrUrl, { force = false } = {}) {
    if (this.loaded && !force && typeof docOrUrl === "string" && docOrUrl === this.sourceUrl) return true;
    let raw = docOrUrl;
    if (typeof docOrUrl === "string") {
      this.sourceUrl = docOrUrl;
      const resp = await fetch(docOrUrl);
      if (!resp.ok) throw new Error(`TimelineDirector: failed to load ${docOrUrl}: HTTP ${resp.status}`);
      raw = await resp.json();
    }
    if (this.disposed) return false;
    const normalized = NormalizeTimelineAsset(raw);
    this.doc = normalized;
    this.deps = CollectTimelineDependencies(normalized);

    // Load voice manifest if referenced
    if (this.deps.voiceManifest) {
      try {
        const vr = await fetch(this.deps.voiceManifest);
        if (vr.ok) {
          this.voice = await vr.json();
          this.voiceMap = BuildVoiceLineMap(this.voice);
        }
      } catch (error) {
        console.warn("[TimelineDirector] voice manifest unavailable:", this.deps.voiceManifest, error);
      }
    }

    this.validation = ValidateTimelineAsset(normalized, {
      voice: this.voice,
      knownActions: (id) => this.actions.Has(id),
      knownPrefabs: (id) => this.prefabs.Has(id),
    });
    if (!this.validation.ok) {
      console.warn(`[TimelineDirector] ${normalized.id} validation issues:`, this.validation.errors.slice(0, 6));
    }

    await this.PrepareAssets();
    if (this.disposed) return false;
    this.loaded = true;
    return true;
  }

  async PrepareAssets() {
    if (!this.doc || !this.deps) return;
    const jobs = [];
    const puppets = this.resolver.puppets;
    const audio = this.host.audio;

    // 1. Prepare character cast kits for any fallback/spawn prefabs
    if (puppets?.PrepareCasts) {
      const unitsToPrep = [];
      for (const b of this.doc.bindings || []) {
        if (b.fallbackPrefab) unitsToPrep.push(BuildPuppetUnitFromPrefab(b.slot, b.fallbackPrefab, b.init || {}));
      }
      for (const s of this.doc.spawns || []) {
        unitsToPrep.push(BuildPuppetUnitFromPrefab(s.slot, s.prefab, s.init || {}));
      }
      if (unitsToPrep.length) jobs.push(puppets.PrepareCasts(unitsToPrep).catch(() => {}));
    }

    // 2. Decode referenced dialogue voices
    if (this.deps.voices.length && audio?.LoadVoices) {
      const entries = [];
      for (const lid of this.deps.voices) {
        const line = this.voiceMap.get(lid);
        if (!line) { this.missingLines.add(lid); continue; }
        if (!line.file || this.loadedVoices.has(lid)) continue;
        entries.push({
          key: VOICE_PREFIX + lid,
          file: line.file,
          kind: "story",
          version: (line.sha256 || "").slice(0, 12) || "1",
          analyzeSpeech: true,
        });
      }
      if (entries.length) {
        jobs.push(audio.LoadVoices("", entries).then(() => {
          for (const e of entries) if (audio.voiceBank?.get(e.key)) this.loadedVoices.add(e.key.slice(VOICE_PREFIX.length));
        }).catch(() => {}));
      }
    }

    // 3. Load URL-based SFX cues
    const urlSfx = this.deps.sfx.filter((name) => ResolveTimelineSfxSpec(name)?.url);
    if (urlSfx.length) jobs.push(this.LoadUrlSfx(urlSfx));

    // 3b. Prefetch on-demand music cues the timeline switches to (otherwise the first cue starts
    //     only after a ~1 MB fetch + decode, seconds late). Not awaited: music never blocks loading.
    if (this.deps.music?.length && audio?.LoadMusicCue) {
      for (const cue of this.deps.music) audio.LoadMusicCue(cue)?.catch?.(() => null);
    }

    // 4. Load face lip-sync tracks
    if (this.deps.faceTracks && !this.faceTracksLoaded.has(this.deps.faceTracks)) {
      this.faceTracksLoaded.add(this.deps.faceTracks);
      const url = typeof location !== "undefined" ? new URL(this.deps.faceTracks, location.href).href : this.deps.faceTracks;
      jobs.push(LoadFaceTracks(url).catch(() => 0));
    }

    // 5. Load animation clip libraries & preload standalone XBot GLB clips referenced by this timeline
    if (this.deps.clips.length) {
      jobs.push(EnsureSharedClipLibraries(puppets, { metadataOnly: this.metadataOnly }).then((lib) => {
        this.openingLib = lib;
      }));
      if (puppets?.xbot?.Clip) {
        const xbotFiles = [...new Set(this.deps.clips
          .map((clip) => XBOT_PREVIZ_CLIPS[clip])
          .filter((entry) => entry?.file && !entry.retarget && !entry.mirror)
          .map((entry) => entry.file))];
        if (xbotFiles.length) {
          jobs.push(Promise.allSettled(xbotFiles.map((file) => puppets.xbot.Clip(file))));
        }
      }
    }

    await Promise.all(jobs);
  }

  async LoadUrlSfx(names) {
    const audio = this.host.audio;
    const jobs = [];
    for (const name of new Set(names || [])) {
      const spec = ResolveTimelineSfxSpec(name);
      if (!spec?.url || this.urlCues.has(name)) continue;
      const key = URL_SFX_PREFIX + name;
      if (!audio?.ctx || typeof audio.LoadVoices !== "function") {
        this.urlCues.set(name, { state: "noAudio", key, promise: Promise.resolve() });
        continue;
      }
      const entry = { state: "loading", key, promise: null };
      entry.promise = audio.LoadVoices("", [{ key, file: spec.url, kind: "story", version: TIMELINE_SFX_URL_VERSION }])
        .then(() => { entry.state = audio.voiceBank?.get(key) ? "ok" : "failed"; })
        .catch(() => { entry.state = "failed"; });
      this.urlCues.set(name, entry);
      jobs.push(entry.promise);
    }
    await Promise.all(jobs);
  }

  // -------------------------------------------------------------------------
  // Lifecycle: Stage / Play / Pause / Resume / Seek / Skip / Stop

  BuildBaseUnits() {
    this.baseUnits.clear();
    if (!this.doc) return;
    for (const b of this.doc.bindings || []) {
      const live = this.binder.Get(b.slot);
      const livePos = live?.GetWorldPosition?.(new THREE.Vector3());
      this.baseUnits.set(b.slot, {
        id: b.slot,
        x: livePos ? livePos.x : (b.init?.x ?? 0),
        z: livePos ? livePos.z : (b.init?.z ?? 0),
        yawDeg: b.init?.yawDeg ?? 0,
        stance: b.init?.stance || "stand",
        state: b.init?.state || "alive",
        ...(b.init || {}),
      });
    }
    for (const s of this.doc.spawns || []) {
      this.baseUnits.set(s.slot, { id: s.slot, ...(s.init || {}) });
    }
  }

  EnsureSubsystems() {
    if (!this.doc) return;
    const needsOverlay = this.doc.mode !== "setpiece"
      || this.doc.tracks.some((tr) => tr.type === "overlay" || tr.type === "dialogue");
    if (needsOverlay && !this.domBuilt && typeof document !== "undefined") this.BuildDom();

    const hasThrows = this.doc.tracks.some((tr) => tr.type === "animation" && (tr.keys || []).some((k) => k.throw));
    const hasFlares = this.doc.tracks.some((tr) => tr.type === "vfx" && (tr.clips || []).some((c) => (c.type || c.kind) === "flare"));
    if ((hasThrows || hasFlares) && !this.fx && this.host.scene && this.host.post) {
      try {
        this.fx = new BlockoutPrevizFx({ post: this.host.post, scene: this.host.scene });
        if (hasFlares) this.flareTrack = new FlareTrack(this.fx.root, this.host, (x, z) => this.standAt(x, z));
      } catch (error) { console.warn("[TimelineDirector] fx layer unavailable:", error); }
    }

    const hasAircraft = this.doc.tracks.some((tr) => tr.type === "aircraft");
    if (hasAircraft && !this.air && this.host.scene) {
      try {
        this.air = new BlockoutPrevizAircraft({
          scene: this.host.scene,
          aircraft: () => this.host.ctx?.aircraft || this.host.aircraft,
          sfx: {
            Play: (name, at) => this.PlaySfx(name, at, 1),
            StartLoop: (name, at) => this.StartLoopSfx(name, at),
            MoveLoop: (voice, at, velocity) => this.host.audio?.MoveVoice?.(voice, at, { velocity }),
            StopLoop: (voice) => this.host.audio?.StopVoice?.(voice, 1.0),
          },
          dirt: (x, z) => this.host.vfx?.Impact?.(new THREE.Vector3(x, this.standAt(x, z), z), new THREE.Vector3(0, 1, 0), "dirt"),
        });
      } catch (error) { console.warn("[TimelineDirector] aircraft layer unavailable:", error); }
    }
  }

  /**
   * Stage actors & environment at `atTime` without running the clock yet (used for pre-warm frames).
   */
  Stage(atTime = 0, { forceFallback = false } = {}) {
    if (!this.doc || this.disposed) return false;
    this.EnsureSubsystems();
    this.host.camera?.getWorldPosition?.(this._cam);
    this.binder.ResolveAll(this.doc, {
      directorId: this.directorId,
      camPos: this._cam,
      openingLib: this.openingLib,
      forceFallback,
    });
    this.BuildBaseUnits();
    this.Evaluate(atTime, { fire: false, seek: true });
    return true;
  }

  Play(startTime = 0, { paused = false, forceFallback = false, blendFromCamera = null } = {}) {
    if (!this.doc || this.disposed) return false;
    if (this.active) this.Stop({ restore: false, finished: false });

    this.EnsureSubsystems();
    this.host.camera?.getWorldPosition?.(this._cam);
    this.binder.ResolveAll(this.doc, {
      directorId: this.directorId,
      camPos: this._cam,
      openingLib: this.openingLib,
      forceFallback,
    });
    this.BuildBaseUnits();

    this.active = true;
    this.paused = !!paused;
    this.waitingGate = null;
    this.t = Math.max(0, Math.min(this.doc.durationS, Number(startTime) || 0));
    this.prevT = this.t - 1e-6;
    this.wallT = 0;
    this.timeScale = 1;
    this.inputLock = this.doc.inputLock;
    this.baseHour = this.env?.clock?.hour ?? 12;
    this.lastShotId = null;
    this.lastCamera = null;
    const entryPos = blendFromCamera?.position;
    const entryX = Array.isArray(entryPos) ? entryPos[0] : entryPos?.x;
    const entryY = Array.isArray(entryPos) ? entryPos[1] : entryPos?.y;
    const entryZ = Array.isArray(entryPos) ? entryPos[2] : entryPos?.z;
    this.entryCamera = !this.paused && this.t <= 0.05 && this.doc.blendInS > 0 && blendFromCamera
      && Number.isFinite(entryX) && Number.isFinite(entryY) && Number.isFinite(entryZ)
      ? {
          position: { x: entryX, y: entryY, z: entryZ },
          yawDeg: Number.isFinite(blendFromCamera.yawDeg) ? blendFromCamera.yawDeg : 0,
          pitchDeg: Number.isFinite(blendFromCamera.pitchDeg) ? blendFromCamera.pitchDeg : 0,
          rollDeg: Number.isFinite(blendFromCamera.rollDeg) ? blendFromCamera.rollDeg : 0,
          fov: Number.isFinite(blendFromCamera.fov) ? blendFromCamera.fov : 60,
        }
      : null;
    this.runtimeSignals.clear();
    this.lastSignalKey = "";
    this.ResetFreeLook();
    this.ResetInteractive();

    const aircraftList = this.doc.tracks.filter((tr) => tr.type === "aircraft" && !tr.muted);
    if (this.air && aircraftList.length) this.air.Begin({ aircraft: aircraftList });

    if (this.host.audio) {
      this.dialogue = new DialoguePlayer({
        audio: this.host.audio,
        Clock: () => this.host.audio?.ctx?.currentTime ?? null,
      });
    }

    if (this.root) {
      this.root.hidden = false;
      if (this.skipButton) {
        this.skipButton.textContent = this.doc.skipLabel
          || (this.doc.id === "FirstLevelOpeningCampaign" ? T("hud.opening.skip") : "Space · 跳过");
        this.skipButton.hidden = !this.doc.allowSkip;
      }
    }
    if (this.doc.mode === "cinematic") {
      if (!this.doc.keepPointerLock) this.host.ctx?.ReleasePointerLock?.();
      if (this.host.viewmodel && this.doc.hideViewmodel) this.host.viewmodel.root.visible = false;
    } else if (this.doc.mode === "interactive") {
      if (this.host.viewmodel && this.doc.hideViewmodel) this.host.viewmodel.root.visible = false;
      if (this.host.state?.running && !this.host.state?.menu && !this.paused) {
        this.host.ctx?.RequestPointerLock?.();
      }
    }

    this.Evaluate(this.t, { fire: !this.paused, from: this.t === 0 ? -1e-6 : this.t - 1e-6, seek: this.paused });
    return true;
  }

  Pause() {
    if (!this.active) return false;
    this.paused = true;
    this.dialogue?.StopAll();
    const soilApi = this.host.vfx?.particles?.FallingSoil;
    if (soilApi) {
      for (const entry of this.fallingSoil.values()) {
        if (soilApi.entries?.has(entry.handleId)) {
          try { soilApi.Pause(entry.handleId); } catch {}
        }
      }
    }
    return true;
  }

  Resume() {
    if (!this.active) return false;
    this.paused = false;
    const soilApi = this.host.vfx?.particles?.FallingSoil;
    if (soilApi) {
      for (const entry of this.fallingSoil.values()) {
        const live = soilApi.entries?.get(entry.handleId);
        if (live?.simulation?.paused && live.simulation.Active) {
          try { soilApi.Play(entry.handleId); } catch {}
        }
      }
    }
    return true;
  }

  SetPaused(on) {
    return on ? this.Pause() : this.Resume();
  }

  /**
   * Deterministic `func(t)` seek: jumps directly to `t` seconds, evaluates every continuous track,
   * pauses playback, and settles animations.
   */
  Seek(t) {
    if (!this.doc || this.disposed) return this.State();
    if (!this.active) this.Play(t, { paused: true });
    this.paused = true;
    this.waitingGate = null;
    this.ClearTimers();
    this.ResetFreeLook();
    this.ResetInteractive();
    this.dialogue?.StopAll();
    this.t = Math.max(0, Math.min(this.doc.durationS, Number(t) || 0));
    this.prevT = this.t;
    this.Evaluate(this.t, { fire: false, from: this.t, seek: true });
    return this.State();
  }

  Step(frames = 1) {
    return this.Seek(this.t + frames / TIMELINE_V2_FPS);
  }

  SignalGate(gateId) {
    if (!this.active || !this.waitingGate) return false;
    if (gateId && this.waitingGate.gateId !== gateId) return false;
    if (this.waitingGate.mode === "walk" && this.walkGate.pos) {
      const eyeH = Number.isFinite(this.waitingGate.eyeH) ? this.waitingGate.eyeH : 1.05;
      const y = this.standAt(this.walkGate.pos.x, this.walkGate.pos.z) + eyeH;
      const targetPos = this.lastEval?.camera?.position || null;
      const dist = targetPos ? Math.hypot(targetPos.x - this.walkGate.pos.x, targetPos.z - this.walkGate.pos.z) : 0;
      const dur = Math.min(2.0, Math.max(0.55, dist / Math.max(1.2, this.waitingGate.speedMps || 2.5)));
      this.walkGate.carry = {
        x: this.walkGate.pos.x, y, z: this.walkGate.pos.z,
        timer: dur, dur,
      };
      this.walkGate.pos = null;
      this.walkGate.keys.clear();
    }
    this.waitingGate = null;
    return true;
  }

  Skip({ force = false } = {}) {
    if (!this.active || this.disposed) return false;
    if (!force && !this.doc?.allowSkip) return false;
    // Apply all remaining `onSkip: "apply"` state-changing markers before stopping!
    const remaining = CollectSkipActions(this.doc, this.t);
    const actCtx = this.BuildActionContext();
    for (const item of remaining) {
      this.actions.Execute(item.action, item.params, actCtx);
    }
    this.SyncSignals();
    this.Finish({ skipped: true });
    return true;
  }

  Stop({ finished = false, skipped = false } = {}) {
    this.ClearTimers();
    if (!this.active && !this.binder.handles.size) return false;
    const finalCamera = this.lastCamera
      ? {
          ...this.lastCamera,
          position: { ...this.lastCamera.position },
          basePosition: this.lastCamera.basePosition ? { ...this.lastCamera.basePosition } : { ...this.lastCamera.position },
          yawDeg: this.freeLook.active ? this.freeLook.yawDeg : this.lastCamera.yawDeg,
          pitchDeg: this.freeLook.active ? this.freeLook.pitchDeg : this.lastCamera.pitchDeg,
          baseYawDeg: this.freeLook.active ? this.freeLook.yawDeg : (Number.isFinite(this.lastCamera.baseYawDeg) ? this.lastCamera.baseYawDeg : this.lastCamera.yawDeg),
          basePitchDeg: this.freeLook.active ? this.freeLook.pitchDeg : (Number.isFinite(this.lastCamera.basePitchDeg) ? this.lastCamera.basePitchDeg : this.lastCamera.pitchDeg),
        }
      : null;
    this.entryCamera = null;
    this.active = false;
    this.paused = false;
    this.waitingGate = null;
    this.ResetFreeLook();
    this.ResetInteractive();
    this.dialogue?.StopAll();
    this.dialogue = null;

    for (const handle of this.smoke.values()) {
      try { this.host.vfx?.RemoveSmokeSource?.(handle); } catch {}
    }
    this.smoke.clear();
    this.ClearFallingSoil();
    this.fx?.Clear?.();
    this.flareTrack?.Clear?.();
    this.air?.Clear?.();
    this.binder.ReleaseAll();
    this.speaking.clear();
    this.lastCamera = null;
    this.lastShotId = null;
    this._lastEnvHour = null;

    if (this.root) {
      this.RenderOverlays({ flash: 0, black: 0, captions: [] }, []);
      this.root.hidden = true;
    }
    if (this.doc?.hideViewmodel && this.host.viewmodel) {
      this.host.viewmodel.root.visible = true;
    }
    if (finished || skipped) {
      this.onComplete?.({ id: this.doc?.id || null, skipped, finished, finalCamera });
    }
    return true;
  }

  Finish({ skipped = false } = {}) {
    if (!this.active) return;
    this.Stop({ finished: !skipped, skipped });
  }

  // -------------------------------------------------------------------------
  // Per-Frame Update & Evaluation

  Update(dt) {
    if (!this.active || this.paused || this.disposed || !this.doc) return;

    // Tick scheduled sub-frame action timers (e.g. burst muzzle flashes)
    this.StepTimers(dt);

    if (this.waitingGate) {
      // Frozen on GateMarker: keep current frame posed while waiting for player/event signal (with optional timeout)
      this.wallT += dt;
      if (Number.isFinite(this.waitingGate.remainingS)) {
        this.waitingGate.remainingS -= dt;
        if (this.waitingGate.remainingS <= 0) {
          this.SignalGate(this.waitingGate.gateId);
        }
      }
      this.UpdateFreeLook(dt);
      this.UpdateInteractive(dt);
      this.Evaluate(this.t, { fire: false, from: this.t, dt, frozen: true });
      if (this.doc.mode !== "setpiece" && this.resolver.puppets?.Update) {
        this.host.camera?.getWorldPosition?.(this._cam);
        this.resolver.puppets.Update(dt, this._cam);
      }
      return;
    }

    const prev = this.t;
    const scale = this.lastEval?.timeScale ?? 1;
    this.timeScale = scale;
    this.t = Math.min(this.doc.durationS, this.t + dt * scale);
    this.wallT += dt;
    this.prevT = prev;
    this.dialogue?.Update(dt);
    this.UpdateFreeLook(dt);
    this.UpdateInteractive(dt);
    this.Evaluate(this.t, { fire: true, from: prev, dt });

    // Advance puppet visuals for blocking cinematic timelines (non-blocking setpiece timelines share EncounterPlay's tick)
    if (this.doc.mode !== "setpiece" && this.resolver.puppets?.Update) {
      this.host.camera?.getWorldPosition?.(this._cam);
      this.resolver.puppets.Update(dt * scale, this._cam);
    }

    if (this.t >= this.doc.durationS && !this.waitingGate) {
      this.Finish({ skipped: false });
    }
  }

  Evaluate(t, { fire = false, from = -1e-6, seek = false, dt = 1 / 60, frozen = false } = {}) {
    if (!this.doc) return null;
    const ev = EvaluateTimelineAt(this.doc, t, {
      resolveAnchor: (a) => this.ResolveAnchor(a),
      resolveActor: (id) => this.ResolveActorXZ(id),
      clipDuration: (clip) => this.ClipDuration(clip),
      lineDuration: (id) => this.LineDuration(id),
      baseUnits: this.baseUnits,
      baseHour: this.baseHour ?? 12,
      resolveTime: (spec) => this.env?.ResolveTime?.(spec) ?? null,
      groundAt: (x, z) => this.standAt(x, z),
    });
    this.lastEval = ev;
    this.timeScale = ev.timeScale;
    this.inputLock = ev.inputLock;

    // 1. Apply continuous signals (deterministic for Seek)
    if (seek || !fire) {
      this.runtimeSignals = new Map(ev.signals);
      this.SyncSignals();
    }

    // 2. Drive transforms & animations on bound/spawned handles
    for (const [slot, pose] of ev.transforms) {
      this.binder.Get(slot)?.SetTransform?.(pose, dt);
    }
    for (const [slot, anim] of ev.animations) {
      const knownClip = !anim.clip || !!XBOT_PREVIZ_CLIPS[anim.clip] || !this.openingLib || !!this.openingLib.api.OpeningClipMeta(anim.clip);
      if (!knownClip) {
        this.missingClips.add(anim.clip);
      }
      if (frozen) {
        anim.moving = false;
        anim.speed = 0;
      }
      if (this.speaking.has(slot)) anim.talking = true;
      this.binder.Get(slot)?.SetAnimation?.(anim, dt);
    }

    // 3. Environment clock
    if (ev.environment.hour !== null && this.env?.active) {
      const prevHour = this._lastEnvHour;
      this.env.SetHour?.(ev.environment.hour);
      this._lastEnvHour = ev.environment.hour;
      if (prevHour === null || Math.abs(ev.environment.hour - prevHour) >= 0.5) {
        const at = this.host.camera?.position || this._cam;
        if (this.host.ctx?.envBridge?.Apply && this.env.SnapAt) {
          this.host.ctx.envBridge.Apply(this.env.SnapAt(at), { force: true });
        }
      }
    }

    // 4. Continuous smoke sources
    const liveSmokeIds = new Set(ev.activeSmoke.map((s) => s.id));
    for (const [id, handle] of this.smoke) {
      if (!liveSmokeIds.has(id)) {
        try { this.host.vfx?.RemoveSmokeSource?.(handle); } catch {}
        this.smoke.delete(id);
      }
    }
    for (const s of ev.activeSmoke) {
      if (!this.smoke.has(s.id) && this.host.vfx?.SmokeSource) {
        const y = Number.isFinite(s.y) ? s.y : this.standAt(s.x, s.z);
        const opts = { kind: SMOKE_KIND[s.kind] || "dust" };
        if (Number.isFinite(s.scale)) opts.plumeScale = s.scale;
        if (s.prewarm || (seek && t - s.startedAt > 0.3)) opts.prewarm = true;
        this.smoke.set(s.id, this.host.vfx.SmokeSource({ x: s.x, y, z: s.z }, opts));
      }
    }

    // 4b. Continuous falling soil emitters (deterministic on Seek)
    this.SyncFallingSoil(ev.activeFallingSoil || [], { seek });

    // 5. Fire crossed discrete markers (signals, audio, vfx, dialogue starts)
    if (fire) {
      const fired = CollectFiredMarkers(this.doc, from, t);
      const actCtx = this.BuildActionContext();
      for (const item of fired) {
        if (item.kind === "signal") {
          this.actions.Execute(item.action, item.params, actCtx);
        } else if (item.kind === "dialogue") {
          this.StartDialogueClip(item.clip);
        } else if (item.kind === "audio") {
          this.FireAudioClip(item.clip);
        } else if (item.kind === "vfx") {
          this.FireVfxClip(item.clip, actCtx);
        }
      }
      this.SyncSignals();
    }

    // 6. Mouth lip-sync binding for active lines
    this.BindMouths(ev.activeLines, t);

    // 7. Settle animation poses on deterministic Seek
    if (seek && this.resolver.puppets?.Settle) {
      this.host.camera?.getWorldPosition?.(this._cam);
      this.resolver.puppets.Settle(10, 0.05, this._cam);
    }

    // 8. Aircraft & flare & grenade-throw helpers
    if (this.air) {
      try {
        this.host.camera?.getWorldPosition?.(this._cam);
        this.air.Update(t, { fire, from, groundAt: (x, z) => this.standAt(x, z), listener: this._cam });
      } catch (error) { console.warn("[TimelineDirector] aircraft update error:", error); }
    }
    if (this.flareTrack) {
      const flares = this.doc.tracks
        .filter((tr) => tr.type === "vfx" && !tr.muted)
        .flatMap((tr) => (tr.clips || []).filter((c) => (c.type || c.kind) === "flare"));
      if (flares.length) {
        this.flareTrack.Update(flares, t, { fire, from });
        if (this.flareTrack.visuals?.items?.size && this.fx?.root) this.fx.root.visible = true;
      }
    }

    // 9. Overlays & subtitles
    if (this.domBuilt) this.RenderOverlays(ev.overlays, ev.activeLines);

    return ev;
  }

  // -------------------------------------------------------------------------
  // Action Context & Discrete Dispatchers

  BuildActionContext() {
    return {
      director: this,
      host: this.host,
      env: this.env,
      encounter: this.encounter,
      standAt: (x, z) => this.standAt(x, z),
      resolveHandle: (slot) => this.binder.Get(slot),
      setSignal: (id, on) => { this.runtimeSignals.set(id, !!on); },
      playSfx: (name, pos, volume) => this.PlaySfx(name, pos, volume),
      fireFlare: (p) => { /* handled via FlareTrack */ void p; },
      spawnFallingSoil: (p) => this.SpawnDiscreteFallingSoil(p),
      setInputLock: (lock) => { if (TIMELINE_INPUT_LOCKS.includes(lock)) this.inputLock = lock; },
      triggerShake: (strength, dur) => {
        this.transientShake = { strength, until: this.wallT + dur };
      },
      pauseForGate: (gateId, promptKey, extra = {}) => {
        const autoReleaseS = Number.isFinite(extra?.autoReleaseS) ? extra.autoReleaseS : null;
        const mode = typeof extra?.mode === "string" ? extra.mode : "press";
        this.waitingGate = {
          gateId,
          mode,
          promptKey,
          promptText: typeof extra?.promptText === "string" ? extra.promptText : (typeof promptKey === "string" ? promptKey : ""),
          holdSeconds: Number.isFinite(extra?.holdSeconds) ? Math.max(0.2, extra.holdSeconds) : 0.9,
          startX: Number.isFinite(extra?.startX) ? extra.startX : null,
          startZ: Number.isFinite(extra?.startZ) ? extra.startZ : null,
          eyeH: Number.isFinite(extra?.eyeH) ? extra.eyeH : 1.15,
          minX: Number.isFinite(extra?.minX) ? extra.minX : -Infinity,
          maxX: Number.isFinite(extra?.maxX) ? extra.maxX : Infinity,
          minZ: Number.isFinite(extra?.minZ) ? extra.minZ : -Infinity,
          maxZ: Number.isFinite(extra?.maxZ) ? extra.maxZ : Infinity,
          triggerX: Number.isFinite(extra?.triggerX) ? extra.triggerX : null,
          speedMps: Number.isFinite(extra?.speedMps) ? extra.speedMps : 2.5,
          autoReleaseS,
          remainingS: autoReleaseS,
          at: this.t,
        };
        if (mode === "walk") {
          const sx = Number.isFinite(extra?.startX) ? extra.startX : (this.lastCamera?.position?.x ?? 66.15);
          const sz = Number.isFinite(extra?.startZ) ? extra.startZ : (this.lastCamera?.position?.z ?? 64.75);
          this.walkGate.pos = { x: sx, z: sz };
          this.walkGate.dist = 0;
          this.walkGate.stepDist = 0;
          this.walkGate.carry = null;
          this.walkGate.keys.clear();
          // Preserve player's current first-person view instead of snapping to a forced heading.
          if (!this.freeLook.active && Number.isFinite(extra?.yawDeg)) {
            this.freeLook.active = true;
            this.freeLook.yawDeg = extra.yawDeg;
            this.freeLook.defaultYaw = extra.yawDeg;
            this.freeLook.pitchDeg = Number.isFinite(extra?.pitchDeg) ? extra.pitchDeg : -2;
            this.freeLook.defaultPitch = this.freeLook.pitchDeg;
          }
          this.freeLook.yawLimitDeg = null;
          this.freeLook.yawCenterDeg = null;
        } else if (mode === "holdEyelid") {
          this.eyelid.holdElapsed = 0;
        }
        this.onGatePaused?.(this.waitingGate);
      },
      startTimeline: (idOrUrl, opts) => this.manager?.Play?.(idOrUrl, opts),
      scheduleTimer: (delayS, fn) => { this.timers.push({ left: delayS, fn }); },
      isStopped: () => !this.active || this.disposed,
      onMissingAction: (id) => { this.missingActions.add(id); },
    };
  }

  SyncSignals() {
    const activeSet = new Set();
    for (const [id, on] of this.runtimeSignals) if (on) activeSet.add(id);
    const key = [...activeSet].sort().join(",");
    if (key === this.lastSignalKey) return;
    this.lastSignalKey = key;
    if (this.encounter?.setTimelineSignals) {
      this.encounter.setTimelineSignals(this.runtimeSignals);
    } else if (this.host.battlefield?.RestoreScenario) {
      const changed = this.host.battlefield.RestoreScenario({ signalled: (id) => activeSet.has(id) });
      if (changed) this.host.ctx?.navGrid?.Refresh?.(this.host.battlefield, { spread: true });
    }
  }

  FireAudioClip(c) {
    if (c.music !== undefined) {
      this.actions.Execute("audio.music", { cue: c.music, fadeOut: c.fadeOut, levelScale: c.levelScale }, this.BuildActionContext());
      return;
    }
    const name = c.name || c.cue;
    const pos = Number.isFinite(c.x) && Number.isFinite(c.z)
      ? { x: c.x, y: Number.isFinite(c.y) ? c.y : this.standAt(c.x, c.z) + 1, z: c.z }
      : null;
    this.PlaySfx(name, pos, Number.isFinite(c.volume) ? c.volume : 1);
  }

  FireVfxClip(c, actCtx) {
    const kind = c.type || c.kind;
    if (kind === "explosion") this.actions.Execute("vfx.explosion", c, actCtx);
    else if (kind === "muzzle") this.actions.Execute("vfx.muzzle", c, actCtx);
    else if (kind === "impact") this.actions.Execute("vfx.impact", c, actCtx);
    else if (kind === "fallingSoil") this.actions.Execute("vfx.fallingSoil", c, actCtx);
  }

  ResolveFallingSoilConfig(spec) {
    const cfg = spec?.config && typeof spec.config === "object"
      ? JSON.parse(JSON.stringify(spec.config))
      : {};
    if (Number.isFinite(spec?.x) && Number.isFinite(spec?.z)) {
      const y = Number.isFinite(spec.y)
        ? spec.y
        : (this.standAt(spec.x, spec.z) + (Number.isFinite(spec.h) ? spec.h : 1.8));
      cfg.emitter = { ...(cfg.emitter || {}), position: [spec.x, y, spec.z] };
    }
    return cfg;
  }

  SyncFallingSoil(activeList, { seek = false } = {}) {
    const vfx = this.host.vfx;
    const soilApi = vfx?.particles?.FallingSoil;
    if (!vfx?.FallingSoil || !soilApi) return;

    const liveIds = new Set(activeList.map((s) => s.id));
    for (const [id, entry] of this.fallingSoil) {
      const exists = soilApi.entries?.has(entry.handleId);
      if (!liveIds.has(id) || !exists) {
        if (exists) {
          try { soilApi.Remove(entry.handleId); } catch {}
        }
        this.fallingSoil.delete(id);
      }
    }

    for (const s of activeList) {
      let entry = this.fallingSoil.get(s.id);
      const localT = Math.max(0, Math.min(120, Number(s.localT) || 0));
      if (!entry) {
        try {
          const config = this.ResolveFallingSoilConfig(s);
          const created = vfx.FallingSoil({
            preset: s.preset || "SoilCeilingShake",
            config,
            play: !seek && !this.paused,
          });
          entry = { handleId: created.id, startedAt: s.startedAt };
          this.fallingSoil.set(s.id, entry);
          if (seek || localT > 0.08) {
            soilApi.Seek(entry.handleId, localT);
            if (!seek && !this.paused && soilApi.entries?.get(entry.handleId)?.simulation?.Active) {
              soilApi.Play(entry.handleId);
            }
          }
        } catch (error) {
          console.warn("[TimelineDirector] fallingSoil create failed:", s.id, error);
        }
      } else if (seek) {
        try {
          soilApi.Seek(entry.handleId, localT);
        } catch (error) {
          console.warn("[TimelineDirector] fallingSoil seek failed:", s.id, error);
        }
      }
    }
  }

  SpawnDiscreteFallingSoil(spec) {
    const vfx = this.host.vfx;
    if (!vfx?.FallingSoil) return null;
    try {
      const config = this.ResolveFallingSoilConfig(spec);
      const created = vfx.FallingSoil({
        preset: typeof spec?.preset === "string" ? spec.preset : "SoilCeilingShake",
        config,
        play: !this.paused,
      });
      if (created?.id) this.discreteFallingSoil.add(created.id);
      return created;
    } catch (error) {
      console.warn("[TimelineDirector] discrete fallingSoil failed:", error);
      return null;
    }
  }

  ClearFallingSoil() {
    const soilApi = this.host.vfx?.particles?.FallingSoil;
    if (soilApi?.entries) {
      for (const entry of this.fallingSoil.values()) {
        if (soilApi.entries.has(entry.handleId)) {
          try { soilApi.Remove(entry.handleId); } catch {}
        }
      }
      for (const handleId of this.discreteFallingSoil) {
        if (soilApi.entries.has(handleId)) {
          try { soilApi.Remove(handleId); } catch {}
        }
      }
    }
    this.fallingSoil.clear();
    this.discreteFallingSoil.clear();
  }

  PlaySfx(name, position, volume = 1) {
    const audio = this.host.audio;
    const spec = ResolveTimelineSfxSpec(name);
    if (!spec) { this.missingSfx.add(String(name)); return null; }
    if (spec.deafen) { if (audio?.ctx) audio.Deafen?.(spec.deafen); return null; }
    if (spec.url) {
      if (!audio?.ctx) return null;
      let entry = this.urlCues.get(name);
      if (!entry) { this.LoadUrlSfx([name]); entry = this.urlCues.get(name); }
      if (!entry || entry.state === "failed" || entry.state === "noAudio") return null;
      if (entry.state === "ok") return audio.Play("voice." + entry.key, { position, volume }) || null;
      entry.promise?.then(() => { if (this.active && entry.state === "ok") audio.Play("voice." + entry.key, { position, volume }); });
      return null;
    }
    if (!SOUND_NAMES.includes(spec.cue)) { this.missingSfx.add(`${name}→${spec.cue}`); return null; }
    if (!audio?.ctx) return null;
    const n = spec.burst || 1;
    let first = null;
    for (let i = 0; i < n; i++) {
      const delay = i * (spec.interval || 0) + (spec.jitter && i ? ((i * 0.618) % 1) * 0.05 : 0);
      const voice = audio.Play(spec.cue, { position, volume, delay });
      first ||= voice || null;
    }
    return first;
  }

  StartLoopSfx(name, position) {
    const audio = this.host.audio;
    const spec = ResolveTimelineSfxSpec(name);
    if (!spec?.cue || !SOUND_NAMES.includes(spec.cue) || !audio?.ctx || !position) return null;
    try { return audio.Play(spec.cue, { position, volume: 0.9 }) || null; } catch { return null; }
  }

  // -------------------------------------------------------------------------
  // Dialogue & Facial Lip-Sync

  LineDuration(id) {
    const line = this.voiceMap.get(id);
    return Number.isFinite(line?.durationS) ? line.durationS : null;
  }

  SpeakerSlotFor(clip) {
    if (clip.actor && clip.actor !== "player") return this.binder.Get(clip.actor) ? clip.actor : null;
    if (clip.actor === "player") return null;
    const who = clip.line ? this.voiceMap.get(clip.line)?.who : null;
    if (!who) return null;
    for (const [slot, base] of this.baseUnits) if (base.castId === who) return slot;
    return null;
  }

  StartDialogueClip(clip) {
    if (!clip.line) return; // text-only subtitle clip handled purely by RenderOverlays
    const line = this.voiceMap.get(clip.line);
    if (!line) { this.missingLines.add(clip.line); return; }
    const slot = this.SpeakerSlotFor(clip);
    const actor = slot ? this.binder.Get(slot)?.GetActor?.() : null;
    const key = this.loadedVoices.has(line.id) ? VOICE_PREFIX + line.id : null;
    this.dialogue?.Play({
      id: `tl:${line.id}:${clip.t}`,
      lines: [{
        id: line.id, index: 0, who: line.who || "timeline", key,
        duration: line.durationS || TIMELINE_V2_LINE_FALLBACK_S,
        speaker: line.speaker || "", text: line.subtitle ?? line.text ?? "",
        sha256: line.sha256, subtitle: false,
        direction: actor ? {} : { spatial: "self" },
      }],
    }, { speakers: actor ? { [line.who || "timeline"]: { actor } } : {} });
  }

  BindMouths(activeLines, t) {
    this.speaking.clear();
    for (const item of activeLines) {
      if (!item.line) continue;
      const slot = this.SpeakerSlotFor(item);
      if (!slot) continue;
      const line = this.voiceMap.get(item.line);
      if (!line || t >= item.end) continue;
      this.speaking.set(slot, { line, start: item.start });
      const handle = this.binder.Get(slot);
      handle?.SetFacialSource?.(() => this.SpeechFor(slot));
    }
  }

  SpeechFor(slot) {
    const hit = this.speaking.get(slot);
    if (!hit) return null;
    const seconds = Math.max(0, this.t - hit.start);
    const base = { active: true, who: hit.line.who, lineId: hit.line.id, cue: `tl:${hit.line.id}`, line: hit.line.id, sourceTime: seconds };
    const track = SampleLineFaceTrack({ id: hit.line.id, sha256: hit.line.sha256 }, seconds);
    if (track) return { ...base, level: track.jaw ?? 0, brightness: track.wide ?? 0, ...track };
    const env = this.host.audio?.voiceBank?.get(VOICE_PREFIX + hit.line.id)?.speechEnvelope;
    const e = env ? SampleSpeechEnvelope(env, seconds) : { level: 0, brightness: 0 };
    return { ...base, level: e.level || 0, brightness: e.brightness || 0 };
  }

  // -------------------------------------------------------------------------
  // Camera & Anchors & Free-Look

  ClipDuration(clip) {
    const xbot = XBOT_PREVIZ_CLIPS[clip];
    if (xbot?.file && !xbot.retarget && !xbot.mirror) {
      if (xbot.loop === true) return null;
      if (Number.isFinite(xbot.duration)) return xbot.duration;
    }
    const meta = this.openingLib?.api?.OpeningClipMeta?.(clip);
    if (!meta || meta.loop === true) return null;
    return meta.duration ?? null;
  }

  ResolveActorXZ(id) {
    if (id === "player") {
      const p = this.host.player?.position;
      return p ? { x: p.x, z: p.z } : null;
    }
    const pos = this.binder.Get(id)?.GetWorldPosition?.(this._v);
    return pos ? { x: pos.x, z: pos.z } : null;
  }

  ResolveAnchor(anchor) {
    if (typeof anchor.aircraft === "string") {
      const pose = this.air?.PoseOf?.(anchor.aircraft);
      const off = anchor.offset || [0, 0, 0];
      return pose ? { x: pose.x + off[0], y: pose.y + off[1], z: pose.z + off[2] } : { x: off[0], y: off[1], z: off[2] };
    }
    if (anchor.actor === "player" || (anchor.actor === undefined && anchor.eye)) {
      const p = this.host.player?.position || { x: 0, y: 0, z: 0 };
      const off = anchor.offset || [0, 0, 0];
      return {
        x: p.x + off[0], y: p.y + off[1], z: p.z + off[2],
        yawDeg: (this.host.player?.yaw || 0) / DEG,
        pitchDeg: (this.host.player?.pitch || 0) / DEG,
      };
    }
    if (typeof anchor.actor === "string") {
      const pos = this.binder.Get(anchor.actor)?.GetWorldPosition?.(this._v);
      const off = anchor.offset || [0, 0, 0];
      if (!pos) return { x: off[0], y: off[1], z: off[2] };
      return { x: pos.x + off[0], y: pos.y + off[1], z: pos.z + off[2] };
    }
    return {
      x: anchor.x,
      y: this.standAt(anchor.x, anchor.z) + (Number.isFinite(anchor.h) ? anchor.h : PREVIZ_DEFAULTS.pointH),
      z: anchor.z,
    };
  }

  ApplyCamera(camera) {
    if (!this.active || !camera || !this.lastEval?.camera) return false;
    const pose = {
      ...this.lastEval.camera,
      position: { ...this.lastEval.camera.position },
      shake: { ...this.lastEval.camera.shake },
    };

    // Apply transient action-triggered camera shake
    let shakeYaw = pose.shake.yawDeg;
    let shakePitch = pose.shake.pitchDeg;
    if (this.wallT < this.transientShake.until && this.transientShake.strength > 0) {
      const s = this.transientShake.strength;
      shakeYaw += Math.sin(this.wallT * 37) * s * 1.4;
      shakePitch += Math.cos(this.wallT * 29) * s * 1.1;
    }

    // Continuous first-person free-look (`eye.free` or active `walk` gate):
    // Player keeps ownership of their head orientation across consecutive `free: true`
    // first-person clips with zero forced look snaps or camera resets (including across pause).
    const fl = this.freeLook;
    const walkActive = this.waitingGate?.mode === "walk" && !!this.walkGate.pos;
    if (pose.free || walkActive) {
      if (!fl.active) {
        fl.active = true;
        fl.segment = pose.index;
        fl.yawDeg = pose.yawDeg - pose.shake.yawDeg;
        fl.pitchDeg = pose.pitchDeg - pose.shake.pitchDeg;
        fl.defaultYaw = fl.yawDeg;
        fl.defaultPitch = fl.pitchDeg;
      }
      if (!walkActive) {
        fl.yawLimitDeg = Number.isFinite(pose.yawLimitDeg) && pose.yawLimitDeg > 0 ? pose.yawLimitDeg : null;
        fl.yawCenterDeg = Number.isFinite(pose.yawCenterDeg) ? pose.yawCenterDeg : fl.defaultYaw;
        // Enforce physical neck limit (e.g. pinned under collapsed beam) smoothly or during blackout
        if (fl.yawLimitDeg !== null) {
          const rel = WrapDeg(fl.yawDeg - fl.yawCenterDeg);
          if (Math.abs(rel) > fl.yawLimitDeg) {
            const clamped = WrapDeg(fl.yawCenterDeg + Math.sign(rel) * fl.yawLimitDeg);
            const inBlackout = (this.lastEval?.overlays?.black ?? 0) > 0.7;
            if (inBlackout) fl.yawDeg = clamped;
            else fl.yawDeg = WrapDeg(fl.yawDeg + WrapDeg(clamped - fl.yawDeg) * 0.12);
          }
        }
      } else {
        fl.yawLimitDeg = null;
        fl.yawCenterDeg = null;
      }
      pose.yawDeg = fl.yawDeg + shakeYaw;
      pose.pitchDeg = fl.pitchDeg + shakePitch;
    } else {
      pose.yawDeg += shakeYaw - pose.shake.yawDeg;
      pose.pitchDeg += shakePitch - pose.shake.pitchDeg;
      if (fl.segment !== -1 || fl.active) {
        this.ResetFreeLook();
      }
    }

    // Active 01E dugout walk-out position + headbob, or post-walk smooth carry blend
    if (walkActive) {
      const wp = this.walkGate.pos;
      const eyeH = Number.isFinite(this.waitingGate.eyeH) ? this.waitingGate.eyeH : 1.05;
      const bob = Math.sin(this.walkGate.dist * 5.2) * 0.042;
      pose.position.x = wp.x;
      pose.position.y = this.standAt(wp.x, wp.z) + eyeH + bob;
      pose.position.z = wp.z;
    } else if (this.walkGate.carry && this.walkGate.carry.timer > 0) {
      const c = this.walkGate.carry;
      const w = Math.max(0, Math.min(1, c.timer / c.dur));
      const smooth = w * w * (3 - 2 * w);
      pose.position.x += (c.x - pose.position.x) * smooth;
      pose.position.y += (c.y - pose.position.y) * smooth;
      pose.position.z += (c.z - pose.position.z) * smooth;
    }

    // Handheld roll + live battlefield blast recoil + pinned-under-beam struggle heave
    let rollDeg = Number.isFinite(pose.rollDeg) ? pose.rollDeg : 0;
    if (pose.blastShake && this.host.player?.shake) {
      const sh = this.host.player.shake;
      pose.pitchDeg += (sh.pitch || 0) / DEG;
      pose.yawDeg += (sh.yaw || 0) / DEG;
      rollDeg += (sh.roll || 0) / DEG;
      pose.position.y += sh.rise || 0;
    }
    if (this.struggle.timer > 0) {
      const p = 1 - this.struggle.timer / this.struggle.dur;
      const env = Math.sin(p * Math.PI) * Math.exp(-p * 1.4);
      const vib = Math.sin(p * 34) * (1 - p);
      rollDeg += (this.struggle.dirX * 4.8 + vib * 1.1) * env;
      pose.pitchDeg += (2.6 + this.struggle.dirZ * 1.4 + vib * 0.65) * env;
      pose.position.y += 0.032 * env;
      pose.position.x += this.struggle.dirX * 0.03 * env;
    }

    // Subtle claustrophobic FOV tightening when squinting through the eyelid slit
    let effectiveFov = pose.fov - (this.eyelid.close > 0.01 ? this.eyelid.close * 4.0 : 0);

    // Optional seamless smoothstep blend-in from live gameplay camera (zero cut on entry)
    let blendingIn = false;
    if (this.entryCamera && this.doc?.blendInS > 0 && this.wallT < this.doc.blendInS) {
      blendingIn = true;
      const u = Math.max(0, Math.min(1, this.wallT / this.doc.blendInS));
      const s = u * u * (3 - 2 * u);
      const e = this.entryCamera;
      pose.position.x = e.position.x + (pose.position.x - e.position.x) * s;
      pose.position.y = e.position.y + (pose.position.y - e.position.y) * s;
      pose.position.z = e.position.z + (pose.position.z - e.position.z) * s;
      pose.yawDeg = WrapDeg(e.yawDeg + WrapDeg(pose.yawDeg - e.yawDeg) * s);
      pose.pitchDeg = e.pitchDeg + (pose.pitchDeg - e.pitchDeg) * s;
      rollDeg = e.rollDeg + (rollDeg - e.rollDeg) * s;
      effectiveFov = e.fov + (effectiveFov - e.fov) * s;
    } else if (this.entryCamera) {
      this.entryCamera = null;
    }

    // Notify post pipeline only on actual camera cuts (non-free cinematic switches or discontinuous jumps)
    if (!blendingIn && this.lastCamera && this.lastShotId !== null && this.lastShotId !== pose.shotId) {
      const posJump = Math.hypot(
        pose.position.x - this.lastCamera.position.x,
        pose.position.y - this.lastCamera.position.y,
        pose.position.z - this.lastCamera.position.z,
      );
      const yawJump = Math.abs(WrapDeg(pose.yawDeg - this.lastCamera.yawDeg));
      const pitchJump = Math.abs(pose.pitchDeg - this.lastCamera.pitchDeg);
      if (!pose.free || posJump > 0.35 || yawJump > 25 || pitchJump > 25) {
        this.host.post?.NotifyCameraCut?.();
      }
    }
    this.lastShotId = pose.shotId;

    camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    camera.rotation.order = "YXZ";
    camera.rotation.set(pose.pitchDeg * DEG, pose.yawDeg * DEG, rollDeg * DEG);
    if (Math.abs(camera.fov - effectiveFov) > 1e-3) {
      camera.fov = effectiveFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
    this.lastCamera = pose;
    return true;
  }

  BindFreeLook() {
    if (typeof document === "undefined") return;
    this.onFreeMouse = (e) => {
      if (!this.FreeLookAvailable()) return;
      // Inside main game host, locked & spike-filtered mouse deltas arrive via Script_Main -> OnOpeningLook.
      if (typeof this.host.ctx?.PointerLocked === "function") return;
      const dx = e.movementX || 0, dy = e.movementY || 0;
      if (Math.abs(dx) > 400 || Math.abs(dy) > 400) return;
      this.Look(dx, dy);
    };
    this.onFreeKeyDown = (e) => {
      if (!FREE_LOOK_KEYS[e.code] || e.ctrlKey || e.metaKey || e.altKey || !this.FreeLookAvailable()) return;
      e.preventDefault();
      this.freeLook.keys.add(e.code);
    };
    this.onFreeKeyUp = (e) => { this.freeLook.keys.delete(e.code); };
    this.onFreeBlur = () => {
      this.freeLook.keys.clear();
      this.walkGate.keys.clear();
      this.eyelid.holding = false;
    };
    document.addEventListener("mousemove", this.onFreeMouse);
    document.addEventListener("keydown", this.onFreeKeyDown);
    document.addEventListener("keyup", this.onFreeKeyUp);
    window.addEventListener("blur", this.onFreeBlur);
  }

  UnbindFreeLook() {
    if (typeof document === "undefined") return;
    document.removeEventListener("mousemove", this.onFreeMouse);
    document.removeEventListener("keydown", this.onFreeKeyDown);
    document.removeEventListener("keyup", this.onFreeKeyUp);
    window.removeEventListener("blur", this.onFreeBlur);
  }

  FreeLookAvailable() {
    return this.active && !this.paused && (this.lastCamera?.free === true || this.waitingGate?.mode === "walk");
  }
  ResetFreeLook() { const fl = this.freeLook; fl.segment = -1; fl.active = false; fl.yawLimitDeg = null; fl.yawCenterDeg = null; fl.nudges = 0; }
  ResetInteractive() {
    this.walkGate.keys.clear();
    this.walkGate.pos = null;
    this.walkGate.dist = 0;
    this.walkGate.stepDist = 0;
    this.walkGate.carry = null;
    this.eyelid.holding = false;
    this.eyelid.close = 0;
    this.eyelid.holdElapsed = 0;
    this.struggle.timer = 0;
    this.struggle.cooldown = 0;
    this.struggle.count = 0;
    this.struggle.hintUntil = 0;
    this.struggle.hintText = "";
  }

  TriggerPinnedStruggle(code) {
    if (this.struggle.cooldown > 0) return false;
    this.struggle.timer = this.struggle.dur;
    this.struggle.cooldown = 0.65;
    this.struggle.dirX = code === "KeyA" ? -1 : code === "KeyD" ? 1 : ((this.struggle.count % 2 === 0) ? -0.65 : 0.65);
    this.struggle.dirZ = code === "KeyW" ? 1 : code === "KeyS" ? -1 : 0.35;
    this.struggle.hintText = PINNED_STRUGGLE_HINTS[this.struggle.count % PINNED_STRUGGLE_HINTS.length];
    this.struggle.hintUntil = this.wallT + 1.85;
    this.struggle.count += 1;
    this.PlaySfx("dirtFall", null, 0.42);
    return true;
  }

  UpdateInteractive(dt) {
    // 1. Decay post-walk camera carry blend
    if (this.walkGate.carry) {
      this.walkGate.carry.timer = Math.max(0, this.walkGate.carry.timer - dt);
      if (this.walkGate.carry.timer <= 0) this.walkGate.carry = null;
    }

    // 2. Active dugout walk-out gate (WASD movement along camera yaw)
    if (this.waitingGate?.mode === "walk" && this.walkGate.pos) {
      let fwd = 0, strafe = 0;
      if (this.walkGate.keys.has("KeyW")) fwd += 1;
      if (this.walkGate.keys.has("KeyS")) fwd -= 1;
      if (this.walkGate.keys.has("KeyD")) strafe += 1;
      if (this.walkGate.keys.has("KeyA")) strafe -= 1;
      const mag = Math.hypot(fwd, strafe);
      if (mag > 0.01) {
        fwd /= mag; strafe /= mag;
        const yawDeg = this.freeLook.active ? this.freeLook.yawDeg : (this.lastCamera?.yawDeg ?? 88);
        const yaw = yawDeg * DEG;
        // Three.js camera forward for yaw: (-sin(yaw), -cos(yaw)), right: (cos(yaw), -sin(yaw))
        const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
        const rx = Math.cos(yaw), rz = -Math.sin(yaw);
        const step = (this.waitingGate.speedMps || 2.5) * dt;
        const prevX = this.walkGate.pos.x, prevZ = this.walkGate.pos.z;
        const nx = Math.max(this.waitingGate.minX, Math.min(this.waitingGate.maxX, prevX + (fx * fwd + rx * strafe) * step));
        const nz = Math.max(this.waitingGate.minZ, Math.min(this.waitingGate.maxZ, prevZ + (fz * fwd + rz * strafe) * step));
        const moved = Math.hypot(nx - prevX, nz - prevZ);
        this.walkGate.pos.x = nx;
        this.walkGate.pos.z = nz;
        this.walkGate.dist += moved;
        this.walkGate.stepDist += moved;
        if (this.walkGate.stepDist >= 0.72) {
          this.walkGate.stepDist = 0;
          this.PlaySfx("dirtFall", null, 0.22);
        }
        if (Number.isFinite(this.waitingGate.triggerX) && nx <= this.waitingGate.triggerX) {
          this.SignalGate(this.waitingGate.gateId);
        }
      }
    }

    // 3. Eyelid-slit feign-death hold & voluntary peek
    const peekAllowed = this.waitingGate?.mode === "holdEyelid" || this.lastCamera?.allowEyelidPeek === true;
    const wantClosed = peekAllowed && this.eyelid.holding;
    const targetClose = wantClosed ? 1 : 0;
    const rate = targetClose > this.eyelid.close ? 6.2 : (peekAllowed ? 8.5 : 15.0);
    if (this.eyelid.close < targetClose) this.eyelid.close = Math.min(targetClose, this.eyelid.close + dt * rate);
    else if (this.eyelid.close > targetClose) this.eyelid.close = Math.max(targetClose, this.eyelid.close - dt * rate);
    if (!peekAllowed) this.eyelid.holding = false;
    if (this.waitingGate?.mode === "holdEyelid" && this.eyelid.holding) {
      this.eyelid.holdElapsed += dt;
      if (this.eyelid.holdElapsed >= (this.waitingGate.holdSeconds || 0.9)) {
        this.SignalGate(this.waitingGate.gateId);
      }
    }

    // 4. Pinned struggle impulse decay
    if (this.struggle.timer > 0) this.struggle.timer = Math.max(0, this.struggle.timer - dt);
    if (this.struggle.cooldown > 0) this.struggle.cooldown = Math.max(0, this.struggle.cooldown - dt);
  }

  OnKey(detail) {
    if (!this.active || this.disposed) return undefined;
    const code = detail?.code;
    const down = detail?.down !== false;

    // 1. Active walk-out gate consumes WASD down/up
    if (this.waitingGate?.mode === "walk" && MOVE_KEYS.has(code)) {
      if (down) this.walkGate.keys.add(code);
      else this.walkGate.keys.delete(code);
      return true;
    }

    // 2. Eyelid-slit feign-death gate & voluntary peek window consume F / C hold/release
    const peekAllowed = this.waitingGate?.mode === "holdEyelid" || this.lastCamera?.allowEyelidPeek === true;
    if (peekAllowed && EYELID_KEYS.has(code)) {
      this.eyelid.holding = down;
      return true;
    }

    // 3. Standard press gate (e.g. [F] 塞好短褂)
    if (code === "KeyF" && down && this.waitingGate && this.waitingGate.mode !== "walk" && this.waitingGate.mode !== "holdEyelid") {
      this.SignalGate(this.waitingGate.gateId);
      return true;
    }

    // 4. Pinned under collapsed beam: WASD triggers tactile physical struggle heave
    if (this.lastCamera?.pinned === true && MOVE_KEYS.has(code)) {
      if (down) this.TriggerPinnedStruggle(code);
      return true;
    }

    return undefined;
  }
  Look(dx, dy) {
    if (!this.FreeLookAvailable()) return false;
    const fl = this.freeLook;
    if (!fl.active) { fl.active = true; fl.yawDeg = fl.defaultYaw; fl.pitchDeg = fl.defaultPitch; }
    let nextYaw = WrapDeg(fl.yawDeg - dx * PREVIZ_FREE_LOOK.degPerPx);
    if (Number.isFinite(fl.yawLimitDeg) && fl.yawLimitDeg > 0) {
      const center = Number.isFinite(fl.yawCenterDeg) ? fl.yawCenterDeg : fl.defaultYaw;
      const rel = WrapDeg(nextYaw - center);
      const clampedRel = Math.max(-fl.yawLimitDeg, Math.min(fl.yawLimitDeg, rel));
      nextYaw = WrapDeg(center + clampedRel);
    }
    fl.yawDeg = nextYaw;
    fl.pitchDeg = Math.max(-PREVIZ_FREE_LOOK.pitchMaxDeg, Math.min(PREVIZ_FREE_LOOK.pitchMaxDeg, fl.pitchDeg - dy * PREVIZ_FREE_LOOK.degPerPx));
    fl.nudges += 1;
    return true;
  }
  UpdateFreeLook(dt) {
    const fl = this.freeLook;
    if (!fl.keys.size || !this.FreeLookAvailable()) return;
    let kx = 0, ky = 0;
    for (const code of fl.keys) { const [x, y] = FREE_LOOK_KEYS[code] || [0, 0]; kx += x; ky += y; }
    if (!kx && !ky) return;
    const px = PREVIZ_FREE_LOOK.keyDegPerS * dt / PREVIZ_FREE_LOOK.degPerPx;
    this.Look(-kx * px, -ky * px);
  }

  // -------------------------------------------------------------------------
  // Timers & Overlay DOM

  StepTimers(dt) {
    if (!this.timers.length) return;
    for (let i = this.timers.length - 1; i >= 0; i--) {
      this.timers[i].left -= dt;
      if (this.timers[i].left <= 0) {
        const fn = this.timers[i].fn;
        this.timers.splice(i, 1);
        try { fn(); } catch {}
      }
    }
  }

  ClearTimers() { this.timers.length = 0; }

  BuildDom() {
    this.domBuilt = true;
    this.root = document.createElement("div");
    this.root.className = "encounterOpeningRoot";
    this.root.hidden = true;

    const overlay = document.createElement("div");
    overlay.className = "boPrevizOverlay";
    this.elBlack = document.createElement("i"); this.elBlack.className = "boPrevizBlack";
    this.elFlash = document.createElement("i"); this.elFlash.className = "boPrevizFlash";
    this.elLetterboxTop = document.createElement("div"); this.elLetterboxTop.className = "boPrevizLetterboxTop";
    this.elLetterboxBottom = document.createElement("div"); this.elLetterboxBottom.className = "boPrevizLetterboxBottom";
    overlay.append(this.elBlack, this.elFlash, this.elLetterboxTop, this.elLetterboxBottom);

    this.elEyelids = document.createElement("div");
    this.elEyelids.className = "boPrevizEyelids";
    this.elEyelids.hidden = true;
    this.elEyelidTop = document.createElement("div");
    this.elEyelidTop.className = "boPrevizEyelidTop";
    this.elEyelidBottom = document.createElement("div");
    this.elEyelidBottom.className = "boPrevizEyelidBottom";
    this.elEyelidVig = document.createElement("div");
    this.elEyelidVig.className = "boPrevizEyelidVignette";
    this.elEyelids.append(this.elEyelidTop, this.elEyelidBottom, this.elEyelidVig);

    this.elStruggle = document.createElement("div");
    this.elStruggle.className = "boPrevizStruggleHint";
    this.elStruggle.hidden = true;

    this.elLockHint = document.createElement("div");
    this.elLockHint.className = "boPrevizLockHint";
    this.elLockHint.textContent = T("hud.hint.pointerLock");
    this.elLockHint.hidden = true;

    this.elCaption = document.createElement("div");
    this.elCaption.className = "boPrevizCaption";
    this.elCaption.hidden = true;

    this.elCredits = document.createElement("div");
    this.elCredits.className = "boPrevizCredits";
    this.elCredits.hidden = true;
    this.elCreditsTrack = document.createElement("div");
    this.elCreditsTrack.className = "boPrevizCreditsTrack";
    this.elCredits.append(this.elCreditsTrack);
    this.creditsId = null;

    this.elSubs = document.createElement("div");
    this.elSubs.className = "boPrevizSubs";
    this.elSubs.hidden = true;

    this.elPrompt = document.createElement("div");
    this.elPrompt.className = "encounterOpeningPrompt";
    this.elPrompt.hidden = true;

    this.skipButton = document.createElement("button");
    this.skipButton.type = "button";
    this.skipButton.className = "encounterOpeningSkip";
    this.skipButton.textContent = T("hud.opening.skip");
    this.skipButton.onclick = () => this.Skip();

    this.root.append(overlay, this.elEyelids, this.elCredits, this.elCaption, this.elStruggle, this.elLockHint, this.elPrompt, this.elSubs, this.skipButton);
    document.body.append(this.root);
  }

  RenderOverlays(o, activeLines) {
    if (!this.domBuilt) return;
    this.elFlash.style.opacity = o.flash > 0.001 ? o.flash.toFixed(3) : "0";
    this.elBlack.style.opacity = o.black > 0.001 ? o.black.toFixed(3) : "0";
    this.root?.classList.toggle("duringTitleCard", o.black > 0.7);
    this.root?.classList.remove("cinemaLetterbox");
    if (this.elCredits) {
      const cr = o.credits || null;
      if (!cr || !(cr.items?.length)) {
        this.elCredits.hidden = true;
      } else {
        const isBriefing = cr.layout === "briefing";
        const isFilmCrawl = cr.layout === "filmCrawl";
        const isTitleCard = cr.layout === "titleCard";
        const isMinimal1917 = cr.layout === "minimal1917";
        const smooth01 = (x) => { const c = Math.max(0, Math.min(1, x)); return c * c * (3 - 2 * c); };
        const easedAlpha = (isTitleCard || isMinimal1917) ? smooth01(cr.alpha) : cr.alpha;
        this.elCredits.hidden = false;
        this.elCredits.classList.toggle("briefing", isBriefing);
        this.elCredits.classList.toggle("filmCrawl", isFilmCrawl);
        this.elCredits.classList.toggle("titleCard", isTitleCard);
        this.elCredits.classList.toggle("minimal1917", isMinimal1917);
        this.elCredits.style.opacity = easedAlpha.toFixed(3);
        const renderKey = `${cr.id}:${cr.layout || "crawl"}`;
        if (this.creditsId !== renderKey) {
          this.creditsId = renderKey;
          this.elCreditsTrack.replaceChildren(...cr.items.map((item) => {
            const block = document.createElement("div");
            if (isMinimal1917) {
              block.className = "boPreviz1917Group";
              if (item.top) {
                const top = document.createElement("div");
                top.className = "boPreviz1917Top";
                top.textContent = item.top;
                block.append(top);
              }
              if (item.year) {
                const year = document.createElement("div");
                year.className = "boPreviz1917Year";
                year.textContent = item.year;
                block.append(year);
              }
              if (item.line || item.text) {
                const line = document.createElement("div");
                line.className = "boPreviz1917Line";
                line.textContent = item.line || item.text || "";
                block.append(line);
              }
            } else if (isTitleCard) {
              block.className = "boPrevizCardGroup";
              if (item.top) {
                const top = document.createElement("div");
                top.className = "boPrevizCardTop";
                top.textContent = item.top;
                block.append(top);
              }
              if (item.top && item.rule) {
                const rule = document.createElement("div");
                rule.className = "boPrevizCardRule";
                block.append(rule);
              }
              if (item.main || item.text) {
                const main = document.createElement("div");
                main.className = "boPrevizCardMain";
                main.textContent = item.main || item.text || "";
                block.append(main);
              }
              if (!item.top && item.rule) {
                const rule = document.createElement("div");
                rule.className = "boPrevizCardRule";
                block.append(rule);
              }
              if (item.sub) {
                const sub = document.createElement("div");
                sub.className = "boPrevizCardSub";
                sub.textContent = item.sub;
                block.append(sub);
              }
            } else if (isFilmCrawl) {
              block.className = "boPrevizCrawlLine";
              block.textContent = item.text || item.name || "";
            } else if (isBriefing) {
              block.className = "boPrevizBriefRow";
              const key = document.createElement("span");
              key.className = "boPrevizBriefKey";
              key.textContent = item.role ? `${item.role}：` : "";
              const val = document.createElement("span");
              val.className = "boPrevizBriefVal";
              val.textContent = item.name || "";
              block.append(key, val);
            } else if (item.title) {
              block.className = "boPrevizCreditHead";
              const h = document.createElement("div");
              h.className = "boPrevizCreditTitle";
              h.textContent = item.title;
              block.append(h);
              if (item.subtitle) {
                const sub = document.createElement("div");
                sub.className = "boPrevizCreditSub";
                sub.textContent = item.subtitle;
                block.append(sub);
              }
            } else {
              block.className = "boPrevizCreditRow";
              const role = document.createElement("span");
              role.className = "boPrevizCreditRole";
              role.textContent = item.role || "";
              const name = document.createElement("span");
              name.className = "boPrevizCreditName";
              name.textContent = item.name || "";
              block.append(role, name);
            }
            return block;
          }));
        }
        // Deterministic transform & staggered beat-by-beat reveal purely from cr.progress (Seek-safe!)
        if (isMinimal1917) {
          this.elCreditsTrack.style.transform = "translate3d(-50%, -50%, 0)";
        } else if (isTitleCard) {
          const p = cr.progress;
          const scale = 1 + p * 0.022;
          this.elCreditsTrack.style.transform = `translate3d(-50%, -50%, 0) scale(${scale.toFixed(4)})`;
          const group = this.elCreditsTrack.firstElementChild;
          if (group) {
            const topEl = group.querySelector(".boPrevizCardTop");
            const ruleEl = group.querySelector(".boPrevizCardRule");
            const mainEl = group.querySelector(".boPrevizCardMain");
            const subEl = group.querySelector(".boPrevizCardSub");
            const hasTop = !!topEl;
            if (topEl) {
              const a = smooth01(p / 0.24);
              topEl.style.opacity = a.toFixed(3);
              topEl.style.transform = `translate3d(0, ${((1 - a) * 6).toFixed(1)}px, 0)`;
            }
            if (ruleEl) {
              const a = smooth01((p - 0.10) / 0.24);
              ruleEl.style.opacity = a.toFixed(3);
              ruleEl.style.transform = `scaleX(${a.toFixed(3)})`;
            }
            if (mainEl) {
              const start = hasTop ? 0.16 : 0.0;
              const a = smooth01((p - start) / 0.26);
              mainEl.style.opacity = a.toFixed(3);
              mainEl.style.transform = `translate3d(0, ${((1 - a) * 8).toFixed(1)}px, 0)`;
            }
            if (subEl) {
              const a = smooth01((p - 0.18) / 0.28);
              subEl.style.opacity = a.toFixed(3);
              subEl.style.transform = `translate3d(0, ${((1 - a) * 7).toFixed(1)}px, 0)`;
            }
          }
        } else if (isFilmCrawl) {
          const boxH = this.elCredits.clientHeight || 460;
          const trackH = this.elCreditsTrack.offsetHeight || 180;
          const yPx = -20 - cr.progress * (boxH + trackH - 40);
          this.elCreditsTrack.style.transform = `translate3d(-50%, ${yPx.toFixed(1)}px, 0)`;
        } else {
          const shiftPct = isBriefing ? (6 - cr.progress * 12) : (28 - cr.progress * 74);
          this.elCreditsTrack.style.transform = `translate3d(-50%, ${shiftPct.toFixed(2)}%, 0)`;
        }
      }
    }
    const caption = (o.captions || []).join("　");
    if (caption !== this.captionText) {
      this.captionText = caption;
      this.elCaption.textContent = caption;
      this.elCaption.hidden = !caption;
    }
    if (this.elEyelids) {
      const c = this.eyelid.close;
      if (c <= 0.004) {
        this.elEyelids.hidden = true;
        this.elEyelids.style.opacity = "0";
      } else {
        this.elEyelids.hidden = false;
        this.elEyelids.style.opacity = "1";
        // Subtle tense breathing tremor in the narrow horizontal eye slit (~24% aperture at c=1)
        const breath = Math.sin(this.wallT * 3.1) * 1.4 * c;
        const slide = 100 - c * 84 + breath;
        this.elEyelidTop.style.transform = `translate3d(0, ${(-slide).toFixed(2)}%, 0)`;
        this.elEyelidBottom.style.transform = `translate3d(0, ${slide.toFixed(2)}%, 0)`;
        this.elEyelidVig.style.opacity = (c * 0.92).toFixed(3);
      }
    }
    if (this.elStruggle) {
      const showStruggle = this.struggle.hintText && this.wallT < this.struggle.hintUntil;
      if (!showStruggle) {
        this.elStruggle.hidden = true;
      } else {
        if (this.elStruggle.textContent !== this.struggle.hintText) this.elStruggle.textContent = this.struggle.hintText;
        this.elStruggle.hidden = false;
      }
    }
    if (this.elLockHint) {
      const hasLockCheck = typeof this.host.ctx?.PointerLocked === "function";
      const showLockHint = this.active && !this.paused && this.doc?.mode === "interactive"
        && hasLockCheck && !this.host.ctx.PointerLocked() && !this.host.ctx.altMouseFree
        && o.black < 0.5 && !(this.host.state?.menu);
      this.elLockHint.hidden = !showLockHint;
    }
    if (this.elPrompt) {
      const promptText = this.waitingGate?.promptText || "";
      if (this.elPrompt.textContent !== promptText) this.elPrompt.textContent = promptText;
      this.elPrompt.hidden = !promptText;
    }
    const rows = activeLines.map((item) => {
      if (item.line) {
        const row = this.voiceMap.get(item.line);
        if (row) return { id: row.id, speaker: row.speaker || "", actor: item.actor || row.who || "", text: row.subtitle ?? row.text ?? "", start: item.start, end: item.end };
      }
      if (item.text) return { id: `${item.start}:${item.text}`, speaker: item.speaker || "", actor: item.actor || "", text: item.text, start: item.start, end: item.end };
      return null;
    }).filter(Boolean);
    this.activeDialogueRows = rows;
    const key = rows.map((r) => r.id).join("|");
    if (key === this.subsKey) return;
    this.subsKey = key;
    this.elSubs.replaceChildren(...rows.map((r, i) => {
      const row = document.createElement("div");
      row.className = `boPrevizSub${i < rows.length - 1 ? " aside" : ""}`;
      if (r.speaker) {
        const who = document.createElement("span");
        who.className = "boPrevizWho";
        who.textContent = r.speaker;
        row.append(who);
      }
      const text = document.createElement("span");
      text.className = "boPrevizText";
      text.textContent = r.text;
      row.append(text);
      return row;
    }));
    this.elSubs.hidden = !rows.length;
  }

  // -------------------------------------------------------------------------
  // State & Disposal

  State() {
    const ev = this.lastEval;
    return {
      directorId: this.directorId,
      id: this.doc?.id ?? null,
      title: this.doc?.title ?? null,
      schema: this.doc?.schema ?? null,
      mode: this.doc?.mode ?? null,
      inputLock: this.active ? this.inputLock : "none",
      loaded: this.loaded,
      active: this.active,
      paused: this.paused,
      waitingGate: this.waitingGate ? { ...this.waitingGate } : null,
      eyelidClose: +this.eyelid.close.toFixed(3),
      struggleCount: this.struggle.count,
      walkPos: this.walkGate.pos ? { x: +this.walkGate.pos.x.toFixed(3), z: +this.walkGate.pos.z.toFixed(3) } : null,
      t: +this.t.toFixed(3),
      durationS: this.doc ? +this.doc.durationS.toFixed(3) : 0,
      timeScale: +this.timeScale.toFixed(3),
      envHour: this.env?.clock?.hour ?? null,
      segmentIndex: ev?.segmentIndex ?? -1,
      segmentId: ev?.segmentId ?? null,
      keyframe: ev?.segmentId ?? null,
      segmentTitle: ev?.segmentTitle ?? null,
      bindings: this.binder.report.map((r) => ({ ...r })),
      camera: this.lastCamera && this.active ? { ...this.lastCamera, position: { ...this.lastCamera.position } } : null,
      subtitles: this.domBuilt && !this.elSubs.hidden
        ? [...this.elSubs.querySelectorAll(".boPrevizText")].map((e) => e.textContent)
        : [],
      activeDialogue: (this.activeDialogueRows || []).map((r) => ({ ...r })),
      freeLook: {
        available: this.FreeLookAvailable(),
        active: this.freeLook.active,
        nudges: this.freeLook.nudges,
        yawDeg: +(this.freeLook.active ? this.freeLook.yawDeg : this.freeLook.defaultYaw).toFixed(3),
        pitchDeg: +(this.freeLook.active ? this.freeLook.pitchDeg : this.freeLook.defaultPitch).toFixed(3),
      },
      missingActions: [...this.missingActions],
      missingClips: [...this.missingClips],
      missingLines: [...this.missingLines],
      missingSfx: [...this.missingSfx],
      fallingSoil: this.fallingSoil.size,
      errors: this.validation?.errors?.slice(0, 12) ?? [],
    };
  }

  Dispose() {
    if (this.disposed) return;
    this.Stop({ finished: false, skipped: false });
    this.disposed = true;
    this.UnbindFreeLook();
    this.flareTrack?.Dispose?.();
    this.fx?.Dispose?.();
    this.air?.Dispose?.();
    this.root?.remove?.();
  }
}

// ---------------------------------------------------------------------------
// Multi-instance TimelineManager (runs blocking cinematics + concurrent setpieces)

export class TimelineManager {
  constructor({ host, resolver, groundAt, standAt, env, encounter, prefabs = null, actions = null, onStateChange = null } = {}) {
    this.host = host || {};
    this.resolver = resolver || {};
    this.groundAt = groundAt || resolver?.groundAt || (() => 0);
    this.standAt = standAt || this.groundAt;
    this.env = env || host?.ctx?.env || null;
    this.encounter = encounter || null;
    this.prefabs = prefabs || new TimelinePrefabRegistry();
    this.actions = actions || new TimelineActionRegistry();
    this.onStateChange = onStateChange;
    this.directors = new Map(); // id -> TimelineDirector
    this.preloaded = new Map(); // url -> normalized doc + deps
    this.disposed = false;
  }

  _NotifyStateChange() {
    this.onStateChange?.({
      activeCount: this.ActiveDirectors().length,
      blocking: this.IsBlockingInput(),
      inputLock: this.InputLockMode(),
      hidesViewmodel: this.HidesViewmodel(),
      hidesHud: this.HidesHud(),
    });
  }

  RegisterPrefab(id, factory) { return this.prefabs.Register(id, factory); }
  RegisterAction(id, handler, opts) { return this.actions.Register(id, handler, opts); }

  /**
   * Statically fetch and collect dependencies for multiple Timeline v2 URLs so
   * the level's Warmup step can pre-warm all prefabs/cast/audio before gameplay starts.
   */
  async PreloadDependencies(urls = []) {
    const combined = {
      prefabs: new Set(), castIds: new Set(), clips: new Set(), weapons: new Set(),
      voices: new Set(), sfx: new Set(), music: new Set(), vfx: new Set(), aircraft: new Set(), actions: new Set(),
    };
    const jobs = (urls || []).map(async (url) => {
      if (typeof url !== "string" || !url) return;
      if (this.preloaded.has(url)) return;
      try {
        const resp = await fetch(url);
        if (!resp.ok) return;
        const doc = NormalizeTimelineAsset(await resp.json());
        const deps = CollectTimelineDependencies(doc);
        this.preloaded.set(url, { doc, deps });
      } catch (error) {
        console.warn("[TimelineManager] PreloadDependencies skipped:", url, error?.message || error);
      }
    });
    await Promise.all(jobs);
    for (const { deps } of this.preloaded.values()) {
      for (const k of Object.keys(combined)) for (const v of deps[k] || []) combined[k].add(v);
    }
    return Object.fromEntries(Object.entries(combined).map(([k, s]) => [k, [...s].sort()]));
  }

  CreateDirector({ onComplete = null, onGatePaused = null, metadataOnly = true } = {}) {
    return new TimelineDirector({
      host: this.host,
      resolver: this.resolver,
      prefabs: this.prefabs,
      actions: this.actions,
      groundAt: this.groundAt,
      standAt: this.standAt,
      env: this.env,
      encounter: this.encounter,
      manager: this,
      onComplete,
      onGatePaused,
      metadataOnly,
    });
  }

  async Play(docOrUrl, { startTime = 0, paused = false, forceFallback = false, blendFromCamera = null, onComplete = null, onGatePaused = null, key = null } = {}) {
    if (this.disposed) return null;
    const cached = typeof docOrUrl === "string" ? this.preloaded.get(docOrUrl)?.doc : null;
    const director = this.CreateDirector({
      onGatePaused,
      onComplete: (info) => {
        if (this.directors.get(slotKey) === director) this.directors.delete(slotKey);
        director.Dispose();
        this._NotifyStateChange();
        onComplete?.(info);
      },
    });
    await director.Load(cached || docOrUrl);
    if (this.disposed) { director.Dispose(); return null; }
    const slotKey = key || director.doc?.id || director.directorId;
    if (this.directors.has(slotKey)) {
      const prev = this.directors.get(slotKey);
      this.directors.delete(slotKey);
      prev.Dispose();
    }
    this.directors.set(slotKey, director);
    director.Play(startTime, { paused, forceFallback, blendFromCamera });
    this._NotifyStateChange();
    return director;
  }

  Get(id) { return this.directors.get(id) || null; }

  ActiveDirectors() {
    return [...this.directors.values()].filter((d) => d.active && !d.disposed);
  }

  HasActive() { return this.ActiveDirectors().length > 0; }

  InputLockMode() {
    const rank = { none: 0, movementOnly: 1, lookOnly: 2, all: 3 };
    let best = "none";
    for (const d of this.ActiveDirectors()) {
      if ((rank[d.inputLock] || 0) > (rank[best] || 0)) best = d.inputLock;
    }
    return best;
  }

  IsBlockingInput() {
    return this.InputLockMode() !== "none";
  }

  HidesViewmodel() {
    return this.ActiveDirectors().some((d) => d.doc?.hideViewmodel);
  }

  HidesHud() {
    return this.ActiveDirectors().some((d) => d.doc?.hideHud);
  }

  WantsPointerLock() {
    return this.ActiveDirectors().some((d) => !!d.doc?.keepPointerLock);
  }

  Update(dt) {
    if (this.disposed) return;
    for (const d of [...this.directors.values()]) {
      if (d.active && !d.disposed) d.Update(dt);
    }
  }

  ApplyCamera(camera) {
    if (this.disposed) return false;
    // Prefer the most recently started active director that has a camera track
    const active = this.ActiveDirectors();
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].ApplyCamera(camera)) return true;
    }
    return false;
  }

  OnKey(detail) {
    const active = this.ActiveDirectors();
    if (!active.length) return undefined;
    // Space skips active skippable cinematic timeline
    if (detail.code === "Space" && detail.down && !detail.repeat) {
      for (let i = active.length - 1; i >= 0; i--) {
        if (active[i].doc?.allowSkip) { active[i].Skip(); return true; }
      }
    }
    // Interactive gates / walk-out / eyelid-peek / pinned struggle
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i].OnKey(detail)) return true;
    }
    if (this.IsBlockingInput()) {
      if (detail.code === "Escape") return undefined;
      return true;
    }
    return undefined;
  }

  SetPaused(paused) {
    for (const d of this.directors.values()) if (d.active) d.SetPaused(paused);
  }

  SignalGate(gateId) {
    let released = false;
    for (const d of this.directors.values()) if (d.SignalGate(gateId)) released = true;
    return released;
  }

  Skip(id = null) {
    if (id) return this.directors.get(id)?.Skip() || false;
    let any = false;
    for (const d of [...this.directors.values()]) if (d.active && d.doc?.allowSkip && d.Skip()) any = true;
    return any;
  }

  Stop(id = null) {
    if (id) {
      const d = this.directors.get(id);
      if (!d) return false;
      this.directors.delete(id);
      d.Dispose();
      this._NotifyStateChange();
      return true;
    }
    for (const d of [...this.directors.values()]) d.Dispose();
    this.directors.clear();
    this._NotifyStateChange();
    return true;
  }

  State() {
    const items = [...this.directors.values()].map((d) => d.State());
    return {
      activeCount: items.filter((s) => s.active).length,
      blocking: this.IsBlockingInput(),
      inputLock: this.InputLockMode(),
      hidesViewmodel: this.HidesViewmodel(),
      hidesHud: this.HidesHud(),
      registeredActions: this.actions.List(),
      preloadedUrls: [...this.preloaded.keys()],
      active: items,
    };
  }

  Dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.Stop();
    this.preloaded.clear();
  }
}
