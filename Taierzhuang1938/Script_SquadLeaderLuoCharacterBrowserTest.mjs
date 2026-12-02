// Exercise Luo's cuffs, wrists and head with the project's real animation preview and clip retargeting.
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { LaunchBrowser } from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import { ServeRoot } from "./Script_DevServer.mjs";

const root = path.dirname(import.meta.dirname);
const args = process.argv.slice(2);
const option = name => args.find(arg => arg.startsWith(name + "="))?.slice(name.length + 1);
const output = option("--shots");
const replacement = option("--model");
const groom = option("--groom");
const baseline = args.includes("--baseline");
const published = args.includes("--published");
const localUrl = option("--url");
const server = localUrl ? null : await ServeRoot(root, 0);
const origin = localUrl || "http://127.0.0.1:" + server.address().port;
const browser = await LaunchBrowser({ extraArgs: ["--mute-audio"] });
const clips = {
  Command: ["Animation_Opening_LuoCommandRetreat.glb", .59, "Left"],
  Beckon: ["Animation_Opening_LuoShoveBeckon.glb", .47, "Left"],
  OpeningDadao: ["Animation_Opening_LuoDadaoSlash.glb", .41, "Right"],
  SlungBriefing: ["Animation_Mixamo_Talking_V2.glb", .44, "Left"],
  Kneel: ["Derived/Animation_XBot_LuoKneelCheck.glb", .50, "Left"],
  OfferRifle: ["Derived/Animation_XBot_LuoHandRifle.glb", .49, "Right"],
  Dadao: ["Derived/Animation_XBot_LuoDadaoChopRear.glb", .50, "Right"],
  Aim: ["Animation_Mixamo_RifleAimingIdle_V1.glb", .50, "Left"],
  Run: ["Animation_Mixamo_RifleRun_V2.glb", .50, "Right"],
  Crouch: ["Animation_Mixamo_IdleCrouchingAiming_V1.glb", .50, "Left"],
  Prone: ["Animation_Mixamo_CrouchToProne_V1.glb", .52, "Right"],
  ProneAim: ["Animation_Mixamo_ProneFiringRifle_V2.glb", .37, "Left"],
};
const errors = [];

try {
  if (output) await fs.mkdir(output, { recursive: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", m => {
    if (m.type() === "error" && /WebGL|Shader Error|Uncaught|TypeError|ReferenceError|KTX2/.test(m.text())) errors.push(m.text());
  });
  await page.addInitScript(() => {
    localStorage.setItem("tengxian1938_audio_v1", JSON.stringify({ master: 0 }));
    localStorage.setItem("tengxian1938_tools_volume_v1", JSON.stringify({ volume: 0, muted: true }));
  });
  if (replacement) await page.route("**/Model_SquadLeaderLuo.glb*", r => r.fulfill({ path: replacement, contentType: "model/gltf-binary" }));
  if (groom) await page.route("**/Groom_Game_SquadLeaderLuo.bin*", r => r.fulfill({ path: groom, contentType: "application/octet-stream" }));
  await page.goto(origin + "/Taierzhuang1938/AdvancedTools/Tool_MixamoAnimationPreview.html?who=luo", { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => window.__preview?.action && window.__preview?.hair?.asset?.id === "Game_SquadLeaderLuo", null, { timeout: 120000 });

  const restInfo = await page.evaluate(() => {
    const preview = window.__preview;
    preview.action.stop();
    preview.Place();
    const mesh = preview.character.getObjectByProperty("isSkinnedMesh", true);
    const { position, skinWeight, skinIndex } = mesh.geometry.attributes;
    const index = mesh.geometry.index;
    const V = preview.camera.position.constructor;
    const Point = vertex => new V().fromBufferAttribute(position, vertex).applyMatrix4(mesh.matrixWorld);
    const rest = Array.from({ length: position.count }, (_, i) => Point(i));
    const textureCoordinates = mesh.geometry.attributes.uv;
    const opticalRings = [[3208, -.0302], [3652, .0318]].map(([atlasX, centerX]) => {
      const limbus = [], pupil = [];
      let front = null;
      for (let i = 0; i < rest.length; i++) {
        const u = textureCoordinates.getX(i) * 4096, v = textureCoordinates.getY(i) * 4096;
        if (u < atlasX || u > atlasX + 424 || v < 2932 || v > 3174) continue;
        const p = rest[i], radius = Math.hypot(p.x - centerX, p.y - 1.65675);
        if (radius < .00004) front = p.z;
        if (Math.abs(radius - .00517) < .00004) limbus.push(p.z);
        if (Math.abs(radius - .00205) < .00004) pupil.push(p.z);
      }
      const edge = limbus.reduce((sum, value) => sum + value, 0) / Math.max(1, limbus.length);
      return { limbus: limbus.length, pupil: pupil.length, crownM: front === null ? 0 : front - edge };
    });
    const head = mesh.skeleton.getBoneByName("Head");
    const headIndex = mesh.skeleton.bones.indexOf(head);
    const headBindInverse = head.matrixWorld.clone().invert();
    const headVertices = [];
    for (let i = 0; i < rest.length; i++) {
      let weight = 0;
      for (let j = 0; j < 4; j++) if (skinIndex.getComponent(i, j) === headIndex) weight += skinWeight.getComponent(i, j);
      if (weight > .99999 && rest[i].y > 1.65 && i % 9 === 0) headVertices.push([i, rest[i].clone().applyMatrix4(headBindInverse)]);
    }

    const welded = new Map(), representative = [], parents = [];
    for (let i = 0; i < rest.length; i++) {
      const key = rest[i].toArray().map(value => Math.round(value * 1e5)).join(",");
      if (!welded.has(key)) welded.set(key, i);
      representative.push(welded.get(key));
      parents.push(i);
    }
    function Root(i) {
      while (parents[i] !== i) {
        parents[i] = parents[parents[i]];
        i = parents[i];
      }
      return i;
    }
    for (let i = 0; i < index.count; i += 3) {
      const a = Root(representative[index.getX(i)]);
      parents[Root(representative[index.getX(i + 1)])] = a;
      parents[Root(representative[index.getX(i + 2)])] = a;
    }
    const components = new Map();
    for (let i = 0; i < rest.length; i++) {
      const component = Root(representative[i]);
      if (!components.has(component)) components.set(component, []);
      components.get(component).push(i);
    }
    const ordered = [...components.values()].sort((a, b) => b.length - a.length);
    const cloth = new Set(ordered[0]);
    const wrists = {};
    for (const [side, sign] of [["Left", 1], ["Right", -1]]) {
      const forearm = mesh.skeleton.getBoneByName(side + "ForeArm");
      const hand = mesh.skeleton.getBoneByName(side + "Hand");
      const wrist = hand.getWorldPosition(new V());
      const bindAxis = wrist.clone().sub(forearm.getWorldPosition(new V())).normalize();
      const arm = rest.map((p, i) => ({ i, x: p.x * sign, y: p.y, distance: p.clone().sub(wrist).dot(bindAxis) }));
      const outer = arm.filter(a => cloth.has(a.i) && a.x > .55 && a.y > 1.25);
      const cut = outer.map(a => a.distance).sort((a, b) => a - b).at(-15);
      const cuffs = outer.filter(a => a.distance > cut - .013).map(a => a.i);
      const skin = ordered.find(component => component.length > 1000
        && component.every(i => arm[i].x > .65 && arm[i].y > 1.26)
        && component.some(i => arm[i].x > .80));
      if (!skin) throw Error(side + " hand component missing");
      const proximal = skin.filter(i => arm[i].distance < .007);
      const clothVertices = new Set(outer.map(a => a.i));
      const skinVertices = new Set(skin.filter(i => arm[i].distance < .068));
      const near = new Set([...clothVertices, ...skinVertices]);
      const seams = [...near].filter(i => representative[i] !== i).map(i => [i, representative[i]]);
      const edges = { cuff: new Map(), hand: new Map() };
      for (let i = 0; i < index.count; i += 3) for (let corner = 0; corner < 3; corner++) {
        const a = index.getX(i + corner), b = index.getX(i + (corner + 1) % 3);
        if (!near.has(a) || !near.has(b)) continue;
        const length = rest[a].distanceTo(rest[b]);
        if (length < .0025) continue;
        edges[clothVertices.has(a) ? "cuff" : "hand"].set(Math.min(a, b) * rest.length + Math.max(a, b), [a, b, length]);
      }
      wrists[side] = { forearm, hand, cuffs, proximal, seams, edges: Object.fromEntries(Object.entries(edges).map(([part, set]) => [part, [...set.values()]])),
        wanted: new Set([...near, ...seams.flat()]) };
    }
    document.querySelector("#edRoot").style.display = "none";
    document.querySelector("#follow").checked = false;
    window.luoReview = { mesh, head, headVertices, wrists };
    return {
      bones: mesh.skeleton.bones.length, triangles: index.count / 3,
      headSamples: headVertices.length, opticalRings,
      groom: preview.hair.asset.id, groomOnHead: preview.hair.root.parent === head,
      maps: ["map", "normalMap", "roughnessMap"].map(name => {
        const tex = mesh.material[name];
        return [tex.image.width, tex.isCompressedTexture === true];
      }),
      wrists: Object.fromEntries(Object.entries(wrists).map(([side, w]) => [side, {
        cuffs: w.cuffs.length, proximal: w.proximal.length, edges: w.edges.cuff.length + w.edges.hand.length, seams: w.seams.length,
      }])),
    };
  });
  assert.equal(restInfo.bones, 65);
  if (!baseline) for (const eye of restInfo.opticalRings) {
    assert.ok(eye.limbus >= 60 && eye.pupil >= 60 && eye.crownM > .00055,
      "Pupil and limbal rings follow the curved ocular surface: " + JSON.stringify(eye));
  }
  assert.equal(restInfo.groom, "Game_SquadLeaderLuo");
  if (published) assert.deepEqual(restInfo.maps, [[4096, true], [4096, true], [2048, true]]);
  else if (!baseline) assert.deepEqual(restInfo.maps, [[4096, false], [4096, false], [4096, false]]);
  assert.ok(restInfo.groomOnHead && restInfo.headSamples > 200);
  for (const data of Object.values(restInfo.wrists)) {
    assert.ok(data.edges > 500 && data.seams > 20 && data.cuffs > 35 && data.proximal > 50);
  }

  const results = [];
  for (const [label, [file, fraction, side]] of Object.entries(clips)) {
    const result = await page.evaluate(async ({ file, fraction, shotSide }) => {
      const preview = window.__preview;
      const { mesh, head, headVertices, wrists } = window.luoReview;
      const V = preview.camera.position.constructor;
      await preview.SelectFile(file);
      if (preview.current?.file !== file) throw Error("Missing Luo animation " + file);
      const action = preview.action, mixer = action.getMixer(), duration = action.getClip().duration;
      const Pose = time => {
        action.paused = false;
        mixer.setTime(Math.min(duration - .00001, time));
        action.paused = true;
        preview.Place();
        mesh.skeleton.update();
      };
      const Point = (i, target) => mesh.getVertexPosition(i, target).applyMatrix4(mesh.matrixWorld);
      const metrics = Object.fromEntries(Object.keys(wrists).map(side => [side, {
        minOverlapM: Infinity, maxSeamM: 0, cuff: { max: 0, p99: 0 }, hand: { max: 0, p99: 0 },
      }]));
      const posed = new Map([...new Set(Object.values(wrists).flatMap(wrist => [...wrist.wanted]))].map(i => [i, new V()]));
      let maxHeadError = 0;
      for (let frame = 0; frame <= 40; frame++) {
        Pose(duration * frame / 40);
        for (const [i, point] of posed) {
          Point(i, point);
          if (![point.x, point.y, point.z].every(Number.isFinite)) throw Error(file + ": nonfinite skinned wrist");
        }
        for (const [side, wrist] of Object.entries(wrists)) {
          const { forearm, hand, cuffs, proximal, seams, edges } = wrist;
          const values = metrics[side];
          const center = hand.getWorldPosition(new V());
          const axis = center.clone().sub(forearm.getWorldPosition(new V())).normalize();
          const project = indices => indices.map(i => posed.get(i).clone().sub(center).dot(axis)).sort((a, b) => a - b);
          const edge = project(cuffs), skin = project(proximal);
          values.minOverlapM = Math.min(values.minOverlapM, edge[Math.floor(edge.length * .20)] - skin[Math.floor(skin.length * .15)]);
          for (const [part, partEdges] of Object.entries(edges)) {
            const lengths = partEdges.map(([a, b, length]) => posed.get(a).distanceTo(posed.get(b)) / length).sort((a, b) => a - b);
            values[part].max = Math.max(values[part].max, lengths.at(-1));
            values[part].p99 = Math.max(values[part].p99, lengths[Math.ceil(lengths.length * .99) - 1]);
          }
          for (const [a, b] of seams) values.maxSeamM = Math.max(values.maxSeamM, posed.get(a).distanceTo(posed.get(b)));
        }
        for (const [i, local] of headVertices) {
          maxHeadError = Math.max(maxHeadError, Point(i, new V()).distanceTo(local.clone().applyMatrix4(head.matrixWorld)));
        }
      }
      const wrist = wrists[shotSide];
      Pose(fraction * duration);
      const hand = wrist.hand.getWorldPosition(new V());
      const elbow = wrist.forearm.getWorldPosition(new V());
      const side = preview.character.getObjectByName("LeftArm").getWorldPosition(new V())
        .sub(preview.character.getObjectByName("RightArm").getWorldPosition(new V())).normalize();
      const forward = side.clone().cross(new V(0, 1, 0)).normalize();
      const cameraDir = forward.multiplyScalar(.72).addScaledVector(side, shotSide === "Left" ? .66 : -.66).normalize();
      preview.orbit.target.copy(hand).lerp(elbow, .19);
      preview.orbit.pan.set(0, 0, 0);
      Object.assign(preview.orbit, { yaw: Math.atan2(cameraDir.x, cameraDir.z), pitch: .34, dist: .77 });
      return { file, frames: 41, maxHeadError, wrists: metrics };
    }, { file, fraction, shotSide: side });
    assert.ok(result.maxHeadError < .00001, label + ": cap remains on Head");
    if (!baseline) for (const [side, wrist] of Object.entries(result.wrists)) {
      assert.ok(wrist.minOverlapM > .016, label + " " + side + ": skin still reaches inside cuff " + JSON.stringify(wrist));
      assert.ok(wrist.maxSeamM < .0001, label + " " + side + ": coincident seams stay closed");
      assert.ok(wrist.cuff.p99 < 1.45 && wrist.cuff.max < 1.58, label + " " + side + ": cuff strain " + JSON.stringify(wrist));
      assert.ok(wrist.hand.p99 < 2.20 && wrist.hand.max < 3.30, label + " " + side + ": wrist skin strain " + JSON.stringify(wrist));
    }
    if (output) {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(output, "Luo_" + label + ".png") });
    }
    results.push({ label, ...result });
  }
  assert.deepEqual(errors, []);
  const report = { restInfo, results, errors };
  if (output) await fs.writeFile(path.join(output, "Data_LuoMotion.json"), JSON.stringify(report, null, 2) + "\n");
  console.log("SquadLeaderLuoCharacterBrowserTest", JSON.stringify({
    restInfo, clips: results.length, frames: results.reduce((sum, row) => sum + row.frames, 0),
    minOverlapM: Math.min(...results.flatMap(row => Object.values(row.wrists).map(wrist => wrist.minOverlapM))),
    maxCuffStretch: Math.max(...results.flatMap(row => Object.values(row.wrists).map(wrist => wrist.cuff.max))),
  }));
} finally {
  await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
