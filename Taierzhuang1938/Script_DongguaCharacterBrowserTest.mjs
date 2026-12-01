// Review Donggua through the shared animation preview and the actual scene cast.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LaunchBrowser } from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import { ServeRoot } from "./Script_DevServer.mjs";

const root = path.resolve(import.meta.dirname, "..");
const { eyeAtlas } = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "_import/Data_DongguaFace.json"), "utf8"));
const custom = process.argv.find(arg => arg.startsWith("--url="))?.slice(6);
const server = custom ? null : await ServeRoot(root, 0);
const origin = custom || `http://127.0.0.1:${server.address().port}`;
const output = path.join(root, "tmp", custom?.includes("github.io") ? "DongguaOnline" : "Donggua");
fs.mkdirSync(output, { recursive: true });
const browser = await LaunchBrowser({ extraArgs: ["--mute-audio"] });
const errors = [], results = [];
const clips = [
  "Animation_Mixamo_Idle_V1.glb", "Animation_Mixamo_RifleAimingIdle_V1.glb",
  "Animation_Mixamo_WalkWithRifle_V3.glb", "Animation_Mixamo_RifleRun_V2.glb",
  "Animation_Mixamo_IdleCrouchingAiming_V1.glb", "Animation_Mixamo_ProneFiringRifle_V2.glb",
  "Animation_Mixamo_Dying_V3.glb", "Animation_Mixamo_SittingIdle_V2.glb",
  "Animation_Mixamo_CrouchToStandingWithRifle_V1.glb", "Animation_Mixamo_RifleCrouchTurn_V1.glb",
  "Animation_Mixamo_CrouchToProne_V1.glb", "Animation_Claude_DragRunForward.glb",
  "Animation_Opening_DongguaStabbedCollapse.glb", "Animation_Opening_DongguaNudgePack.glb",
];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on("pageerror", error => errors.push(String(error)));
  page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
  await page.addInitScript(() => {
    localStorage.setItem("tengxian1938_audio_v1", JSON.stringify({ master: 0 }));
    localStorage.setItem("tengxian1938_tools_volume_v1", JSON.stringify({ volume: 0, muted: true }));
  });
  await page.goto(`${origin}/Taierzhuang1938/AdvancedTools/Tool_MixamoAnimationPreview.html?who=donggua`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => window.__preview?.action && document.querySelector("#who")?.value === "donggua", null, { timeout: 180000 });
  const info = await page.evaluate(eyeAtlas => {
    const P = window.__preview, mesh = P.character.getObjectByProperty("isSkinnedMesh", true);
    const head = mesh.skeleton.getBoneByName("Head"), headIndex = mesh.skeleton.bones.indexOf(head);
    const weights = mesh.geometry.attributes.skinWeight, joints = mesh.geometry.attributes.skinIndex;
    const rigid = [];
    for (let i = 0; i < weights.count; i++) {
      let value = 0;
      for (let k = 0; k < 4; k++) if (joints.getComponent(i, k) === headIndex) value += weights.getComponent(i, k);
      if (value > .99999) rigid.push(i);
    }
    // Measure the same rest-space region through every motion, including
    // the trouser rise under the jacket. Ignore sub-4mm sliver edges.
    const V = P.camera.position.constructor;
    P.character.updateMatrixWorld(true);
    const matrix = P.character.matrixWorld.clone().invert().multiply(mesh.matrixWorld);
    const position = mesh.geometry.attributes.position, index = mesh.geometry.index;
    const rest = Array.from({ length: position.count }, (_, i) => new V().fromBufferAttribute(position, i).applyMatrix4(matrix));
    // The optical tile belongs to two closed, rigid surfaces in the head.
    const uv = mesh.geometry.attributes.uv;
    const globe = [new Set(), new Set()];
    const edgesByGlobe = [new Map(), new Map()];
    const eyeIndices = new Set();
    const rigidIndices = new Set(rigid);
    const coordinateKey = p => [p.x, p.y, p.z].map(v => Math.round(v * 1000000)).join(",");
    for (let v = 0; v < uv.count; v++) {
      const x = uv.getX(v) * 4096, y = uv.getY(v) * 4096;
      if (x > eyeAtlas.x && x < eyeAtlas.x + eyeAtlas.size && y > eyeAtlas.y + eyeAtlas.globeRows[0] && y < eyeAtlas.y + eyeAtlas.globeRows[1]) {
        eyeIndices.add(v);
        globe[rest[v].x < 0 ? 0 : 1].add(coordinateKey(rest[v]));
      }
    }
    let connectedToFace = 0;
    for (let i = 0; i < index.count; i += 3) {
      const tri = [index.getX(i), index.getX(i+1), index.getX(i+2)];
      const eyeCount = tri.filter(v => eyeIndices.has(v)).length;
      if (!eyeCount) continue;
      if (eyeCount !== 3 || tri.some(v => (rest[v].x < 0) !== (rest[tri[0]].x < 0))) {
        connectedToFace++;
        continue;
      }
      const table = edgesByGlobe[rest[tri[0]].x < 0 ? 0 : 1];
      for (let k = 0; k < 3; k++) {
        const edge = [coordinateKey(rest[tri[k]]), coordinateKey(rest[tri[(k+1)%3]])].sort().join("|");
        table.set(edge, (table.get(edge) ?? 0) + 1);
      }
    }
    const eyeGeometry = { vertices: globe.map(part => part.size), connectedToFace,
      openEdges: edgesByGlobe.map(table => [...table.values()].filter(use => use !== 2).length),
      unbound: [...eyeIndices].filter(v => !rigidIndices.has(v)).length };
    const InWaist = p => Math.abs(p.x) < .29 && p.y > .77 && p.y < 1.21;
    const seen = new Set(), edges = [], vertexIds = new Set();
    for (let i = 0; i < index.count; i += 3) for (let j = 0; j < 3; j++) {
      const a = index.getX(i + j), b = index.getX(i + (j + 1) % 3);
      const key = Math.min(a, b) * position.count + Math.max(a, b);
      if (seen.has(key) || !InWaist(rest[a]) || !InWaist(rest[b])) continue;
      seen.add(key);
      const length = rest[a].distanceTo(rest[b]);
      if (length < .004 || length > .13) continue;
      edges.push([a, b, length]);
      vertexIds.add(a); vertexIds.add(b);
    }
    const atPosition = new Map(), seams = [];
    for (const i of vertexIds) {
      const seam = rest[i].toArray().map(n => Math.round(n * 100000)).join(",");
      const first = atPosition.get(seam);
      if (first === undefined) atPosition.set(seam, i);
      else seams.push([first, i]);
    }
    window.__donggua = { mesh, head, rigid, edges, vertexIds, seams };
    document.querySelector("#edRoot").style.display = "none";
    document.querySelector("#follow").checked = false;
    const textures = ["map", "normalMap", "roughnessMap"].map(key => {
      const image = mesh.material[key]?.image;
      return image && [image.width, image.height];
    });
    return { material: mesh.material.name, bones: mesh.skeleton.bones.length, vertices: weights.count,
      rigidHeadVertices: rigid.length, waistEdges: edges.length, waistSeams: seams.length, textures, eyeGeometry };
  }, eyeAtlas);
  assert.match(info.material, /Donggua/);
  assert.equal(info.bones, 65);
  assert.equal(info.eyeGeometry.connectedToFace, 0, "globe topology is separate from eyelids and the opposite eye");
  assert.equal(info.eyeGeometry.unbound, 0, "both globes are rigidly bound to Head");
  assert.deepEqual(info.eyeGeometry.openEdges, [0, 0], "both eyeballs are closed surfaces");
  assert.ok(info.eyeGeometry.vertices.every(count => count > 300), "both eyeballs have curved geometry");
  // The native skin blends the lower face into Neck. The shared static test
  // verifies that every upper-head vertex has full Head influence.
  assert.ok(info.rigidHeadVertices > 1000);
  assert.ok(info.waistEdges > 1500 && info.waistSeams > 30, "waist and UV seam coverage");
  assert.ok(info.textures.every(size => size && size[0] === 4096 && size[1] === 4096), "three 4K game maps");
  for (const file of clips) {
    const result = await page.evaluate(async file => {
      const P = window.__preview, { mesh, head, rigid, edges, vertexIds, seams } = window.__donggua;
      const V = P.camera.position.constructor;
      await P.SelectFile(file);
      if (P.current?.file !== file) throw Error("Could not select " + file);
      const action = P.action, mixer = action.getMixer(), duration = action.getClip().duration;
      const Pose = time => { action.paused = false; mixer.setTime(time); action.paused = true; P.Place(); mesh.skeleton.update(); };
      const Point = i => mesh.getVertexPosition(i, new V()).applyMatrix4(mesh.matrixWorld);
      Pose(0);
      const inverse = head.matrixWorld.clone().invert();
      const sample = rigid.filter((_, i) => i % 8 === 0).map(i => [i, Point(i).applyMatrix4(inverse)]);
      const posed = new Map([...vertexIds].map(i => [i, new V()]));
      const ratios = new Float64Array(edges.length);
      let maxHeadError = 0, maxRadius = 0, minY = Infinity;
      const waist = { p99: 0, maximum: 0, maxDeltaM: 0, seamGapM: 0, peakTime: 0 };
      for (let frame = 0; frame <= 40; frame++) {
        Pose(Math.min(duration - .00001, duration * frame / 40));
        for (const [i, point] of posed) mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
        for (let i = 0; i < edges.length; i++) {
          const [a, b, restLength] = edges[i], animatedLength = posed.get(a).distanceTo(posed.get(b));
          ratios[i] = animatedLength / restLength;
          waist.maxDeltaM = Math.max(waist.maxDeltaM, animatedLength - restLength);
          if (ratios[i] > waist.maximum) {
            waist.maximum = ratios[i];
            waist.peakTime = duration * frame / 40;
          }
        }
        ratios.sort();
        waist.p99 = Math.max(waist.p99, ratios[Math.ceil(ratios.length * .99) - 1]);
        for (const [a, b] of seams) waist.seamGapM = Math.max(waist.seamGapM, posed.get(a).distanceTo(posed.get(b)));
        for (const [i, rest] of sample) {
          const expected = rest.clone().applyMatrix4(head.matrixWorld);
          maxHeadError = Math.max(maxHeadError, Point(i).distanceTo(expected));
        }
        const hips = P.character.getObjectByName("Hips").getWorldPosition(new V());
        for (let i = 0; i < mesh.geometry.attributes.position.count; i += frame % 20 === 0 ? 1 : 32) {
          const p = Point(i);
          if (![p.x, p.y, p.z].every(Number.isFinite)) throw Error(`${file}: nonfinite skin`);
          maxRadius = Math.max(maxRadius, p.distanceTo(hips)); minY = Math.min(minY, p.y);
        }
      }
      Pose(duration * .5);
      const hips = P.character.getObjectByName("Hips").getWorldPosition(new V());
      P.orbit.target.copy(hips); P.orbit.target.y = Math.max(.55, hips.y); P.orbit.pan.set(0, 0, 0);
      Object.assign(P.orbit, { yaw: .55, pitch: .12, dist: 3.4 });
      window.__donggua.Pose = Pose;
      return { file, frames: 41, maxHeadError, maxRadius, minY, waist };
    }, file);
    assert.ok(result.maxHeadError < .00001, `${file}: rigid head/cap`);
    assert.ok(result.waist.p99 < 1.70 && result.waist.maximum < 2.35 && result.waist.maxDeltaM < .036,
      file + ": waist stretch " + JSON.stringify(result.waist));
    assert.ok(result.waist.seamGapM < .00010, file + ": UV seam must share its skin weights");
    assert.ok(result.maxRadius < 1.8, `${file}: skin stays near skeleton`);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.screenshot({ path: path.join(output, file.replace(/\.glb$/, ".png")) });
    if (file === "Animation_Mixamo_Idle_V1.glb") {
      await page.evaluate(() => {
        const P = window.__preview;
        P.character.getObjectByName("Head").getWorldPosition(P.orbit.target);
        P.orbit.target.y += .025;
        Object.assign(P.orbit, { yaw: .43, pitch: .075, dist: 1.02 });
      });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(output, "Runtime_Portrait.png") });
    }
    if (file === "Animation_Mixamo_CrouchToProne_V1.glb") {
      await page.evaluate(time => {
        const P = window.__preview;
        window.__donggua.Pose(time);
        P.character.getObjectByName("Hips").getWorldPosition(P.orbit.target);
        P.orbit.pan.set(0, 0, 0);
        Object.assign(P.orbit, { yaw: 1.05, pitch: .24, dist: 1.75 });
      }, result.waist.peakTime);
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({ path: path.join(output, "Waist_CrouchToProne.png") });
    }
    results.push(result);
    console.log(`[Donggua] ${file}: ${result.frames} frames`);
  }
  await page.goto(`${origin}/Taierzhuang1938/?editor=blockout&level=FirstLevel0105&kf=01-1&scale=small&audio=0&manual=1&quality=high`, { waitUntil: "load", timeout: 300000 });
  await page.waitForFunction(() => window.Tengxian?.Debug?.Blockout?.State?.().ready, null, { timeout: 300000 });
  await page.waitForFunction(() => {
    const T = window.Tengxian;
    T.StepFrames(2, 1 / 60, false);
    let ready = false;
    T.scene.traverse(object => { if (object.userData?.xbotSkin?.shownValid && object.userData.xbotSkin.kit.key === "donggua") ready = true; });
    return ready;
  }, null, { timeout: 180000 });
  const game = await page.evaluate(() => {
    const T = window.Tengxian, skins = [];
    T.scene.traverse(object => { const skin = object.userData?.xbotSkin; if (skin?.shownValid && skin.kit.key === "donggua") skins.push(skin); });
    const skin = skins[0], V = T.camera.position.constructor;
    const hip = skin.H("Hips").getWorldPosition(new V()), head = skin.H("Head").getWorldPosition(new V());
    const focus = hip.clone().lerp(head, .45), eye = focus.clone().add(new V(1.6, .8, 1.6));
    const direction = focus.clone().sub(eye).normalize();
    T.Debug.Blockout.Fly(true, { x: eye.x, y: eye.y, z: eye.z, yawDeg: Math.atan2(-direction.x, -direction.z) * 180 / Math.PI, pitchDeg: Math.asin(direction.y) * 180 / Math.PI });
    T.StepFrames(8, 1 / 60, true);
    return { count: skins.length, kit: skin.kit.key, clip: skin.current?.file, probe: skin.Probe() };
  });
  assert.ok(game.count > 0);
  assert.equal(game.kit, "donggua");
  await page.screenshot({ path: path.join(output, "Scene_Donggua.png") });
  const closeView = await page.evaluate(() => {
    const T = window.Tengxian;
    const V = T.camera.position.constructor;
    const skins = [];
    T.scene.traverse(object => {
      const skin = object.userData?.xbotSkin;
      if (skin?.shownValid && skin.kit.key === "donggua") skins.push(skin);
    });
    const skin = skins[0];
    const Point = name => skin.H(name).getWorldPosition(new V());
    const up = Point("Head").sub(Point("Hips")).normalize();
    const side = Point("LeftShoulder").sub(Point("RightShoulder")).normalize();
    const forward = side.clone().cross(up).normalize();
    const focus = Point("Head").lerp(Point("Spine2"), .21);
    const eye = focus.clone().addScaledVector(forward, .82).addScaledVector(side, -.70).add(new V(0, .30, 0));
    const direction = focus.clone().sub(eye).normalize();
    T.Debug.Blockout.Fly(true, { x: eye.x, y: eye.y, z: eye.z,
      yawDeg: Math.atan2(-direction.x, -direction.z) * 180 / Math.PI, pitchDeg: Math.asin(direction.y) * 180 / Math.PI });
    T.StepFrames(3, 1 / 60, true);
    return { clip: skin.current?.file };
  });
  await page.screenshot({ path: path.join(output, "Scene_DongguaClose.png") });
  assert.deepEqual(errors, []);
  fs.writeFileSync(path.join(output, "Data_BrowserReview.json"), `${JSON.stringify({ info, results, game, closeView, errors }, null, 2)}\n`);
  console.log("DongguaCharacterBrowserTest ok", JSON.stringify({ info, clips: results.length, game }));
} finally {
  await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
