import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { LaunchBrowser } from "../PrairieFire1937/Script_BrowserTestKit.mjs";
import { ServeRoot } from "./Script_DevServer.mjs";
import { DEFAULT_ENCOUNTER_DOCUMENT } from "./Scenes/FirstLevelEncounter/Script_LevelFlowModel.mjs";

const root = path.resolve(import.meta.dirname, "..");
const custom = process.argv.find(arg => arg.startsWith("--url="))?.slice(6);
const stagedModel = process.argv.find(arg => arg.startsWith("--staged-model="))?.slice(15);
if (stagedModel && custom) throw Error("A staged model is only available on the local test server");
const server = custom ? null : await ServeRoot(root, 0);
const origin = custom || `http://127.0.0.1:${server.address().port}`;
const expected = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "Model/Character/Data_LiuWencai.json"), "utf8"));
const reviewName = custom ? "LiuWencaiOnline" : stagedModel ? "LiuWencaiStaged" : "LiuWencaiEncounter";
const output = path.join(root, "tmp", reviewName);
fs.mkdirSync(output, { recursive: true });
const browser = await LaunchBrowser({ extraArgs: ["--mute-audio"] });
const errors = [], modelRequests = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  page.on("pageerror", error => errors.push(String(error)));
  page.on("response", response => {
    if (/\/Model_LiuWencai(?:_Publish[\da-f]+)?\.glb(?:\?|$)/i.test(response.url())) {
      modelRequests.push({ url: response.url(), status: response.status() });
    }
  });
  if (stagedModel) {
    await page.route("**/Model_LiuWencai.glb*", route =>
      route.fulfill({ path: path.resolve(stagedModel), contentType: "model/gltf-binary" }));
  }
  page.on("console", message => {
    if (message.type() === "error" && /THREE\.WebGL|Shader Error|INVALID_OPERATION/.test(message.text())) errors.push(message.text());
  });
  const payload = { variantId: "L1_Original", document: DEFAULT_ENCOUNTER_DOCUMENT, time: 222, token: "LiuWencaiBattlewornReview" };
  await page.addInitScript(payload => {
    localStorage.setItem("tengxian1938_audio_v1", JSON.stringify({ master: 0 }));
    localStorage.setItem("tengxian1938_tools_volume_v1", JSON.stringify({ volume: 0, muted: true }));
    sessionStorage.setItem("tengxian1938_encounter_play_session_v1", JSON.stringify(payload));
  }, payload);
  await page.goto(`${origin}/Taierzhuang1938/?encounterPlay=1&manual=1&quality=high&audio=0`, { waitUntil: "load", timeout: 180000 });
  await page.waitForFunction(() => window.Tengxian?.Debug?.EncounterPlay?.State?.().ready, null, { timeout: custom ? 600000 : 300000 });
  await page.locator("#bootStart").click();
  await page.locator("#boot").waitFor({ state: "hidden", timeout: 30000 });
  await page.evaluate(payload => window.Tengxian.Debug.EncounterPlay.Begin(payload), payload);
  const result = await page.evaluate(() => {
    const T = window.Tengxian, state = T.Debug.EncounterPlay.State();
    T.player.SetDebugOptions({ invincible: true });
    T.StepFrames(2, 1 / 60, false);
    const actor = state.actors.find(actor => actor.id === "liu");
    const soldier = T.ai.soldiers.find(soldier => soldier.id === actor?.soldierId);
    const skin = T.ai.view.skins.get(soldier);
    const meshes = [];
    let characterMesh;
    (skin?.model || T.scene).traverse(object => {
      const material = object.material;
      if (object.isSkinnedMesh && !Array.isArray(material) && material?.name.includes("LiuWencai")) {
        meshes.push({ material: material.name, bones: object.skeleton.bones.length,
          vertices: object.geometry.attributes.position.count, triangles: object.geometry.index.count / 3 });
        characterMesh = object;
      }
    });
    if (!actor || !characterMesh) throw new Error(`The normal Play scene has no Liu Wencai mesh ${JSON.stringify({actor,meshes,skinKeys:skin&&Object.keys(skin)})}`);
    const V = T.camera.position.constructor;
    const headBone = characterMesh.skeleton.getBoneByName("Head");
    const FrameCharacter = (distance, yaw, blend, isolate = false) => {
      const head = headBone.getWorldPosition(new V());
      const hip = characterMesh.skeleton.getBoneByName("Hips").getWorldPosition(new V());
      const forward = new V(-Math.sin(soldier.yaw + yaw), 0, -Math.cos(soldier.yaw + yaw));
      const eye = head.clone().addScaledVector(forward, distance); eye.y += .1;
      const focus = hip.clone().lerp(head, blend), direction = focus.clone().sub(eye).normalize();
      T.player.position.set(eye.x, eye.y - T.player.eyeHeight, eye.z);
      T.player.velocity.set(0, 0, 0);
      T.player.body.Teleport(...T.player.position.toArray());
      T.player.yaw = Math.atan2(-direction.x, -direction.z);
      T.player.pitch = Math.asin(direction.y);
      T.player.aimYaw = 0;
      T.player.aimPitch = 0;
      if (T.viewmodel.root) T.viewmodel.root.visible = false;
      const warming = T.state.warming;
      const syncCamera = T.player.SyncCamera;
      T.player.SyncCamera = () => {
        T.camera.position.copy(eye);
        T.camera.lookAt(focus);
        T.camera.updateMatrixWorld(true);
      };
      const beforeDraw = T.scene.onBeforeRender;
      const occluders = new Map();
      if (isolate) {
        for (const other of T.ai.soldiers) {
          if (other === soldier) continue;
          for (const root of [other.actor?.root, T.ai.view.skins.get(other)?.container]) {
            if (root) occluders.set(root, root.visible);
          }
        }
        T.scene.onBeforeRender = function (...args) {
          beforeDraw.apply(this, args);
          for (const root of occluders.keys()) root.visible = false;
        };
      }
      T.state.warming = true;
      try {
        T.player.SyncCamera();
        T.post.NotifyCameraCut();
        T.StepFrames(8, 0, true);
      } finally {
        T.state.warming = warming;
        T.player.SyncCamera = syncCamera;
        T.scene.onBeforeRender = beforeDraw;
        for (const [root, visible] of occluders) root.visible = visible;
      }
      return focus.project(T.camera).toArray();
    };
    window.frameLiuWencai = FrameCharacter;
    FrameCharacter(2.7, 0, .70);
    // The detail culler attaches the visible actor after the player camera moves.
    let attached = false;
    for (let parent = skin.container; parent; parent = parent.parent) if (parent === T.scene) attached = true;
    if (!attached) throw new Error("The nearby visible Liu Wencai model was culled");
    const maps = ["map", "normalMap", "roughnessMap"].map(key => {
      const texture = characterMesh.material[key];
      return { key, width: texture?.image?.width, height: texture?.image?.height,
        compressed: texture?.isCompressedTexture === true };
    });
    const groom = { parent: skin.hair?.root.parent?.name, modelSha256: skin.hair?.asset.header.modelSha256 };
    return { actor, meshes, maps, groom, beat: state.beat, ready: state.ready, quality: T.graphics.profile,
      camera: T.camera.position.toArray(), modelKey: actor.model };
  });
  assert.equal(result.actor.model, "liuWencai");
  assert.equal(result.modelKey, "liuWencai");
  assert.ok(result.meshes.some(mesh => mesh.bones === 65 && mesh.vertices === expected.vertices && mesh.triangles === expected.triangles));
  assert.equal(result.quality, "high");
  assert.equal(result.ready, true);
  assert.equal(result.groom.parent, "Head");
  assert.equal(result.groom.modelSha256, expected.output.sha256);
  if (stagedModel || custom) assert.ok(modelRequests.some(request => request.status === 200));
  const compressed = Boolean(stagedModel || custom?.includes("github.io"));
  if (!custom || compressed) {
    for (const map of result.maps) {
      const edge = compressed && map.key !== "roughnessMap" ? 4096 : 2048;
      assert.equal(map.width, edge, map.key);
      assert.equal(map.height, edge, map.key);
      if (compressed) assert.equal(map.compressed, true, map.key);
    }
  }
  await page.screenshot({ path: path.join(output, "Preview_LiuWencaiPlay.png") });
  await page.addStyleTag({ content: "#hud, .encounterDialogue, .encounterBubbles { visibility: hidden !important; }" });
  const focus = await page.evaluate(() => window.frameLiuWencai(.90, -.21, 1.12, true));
  assert.ok(Math.abs(focus[0]) < .28 && Math.abs(focus[1]) < .28, "visible face inside the close-up " + focus);
  await page.screenshot({ path: path.join(output, "Preview_LiuWencaiFace.png") });
  fs.writeFileSync(path.join(output, "Data_LiuWencaiPlay.json"),
    JSON.stringify({ result, modelRequests, closeupFocus: focus, errors }, null, 2) + "\n");
  assert.deepEqual(errors, []);
  console.log("LiuWencaiEncounterBrowserTest ok", JSON.stringify(result));
} finally {
  await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
}
