// 顶替 X Bot 的人物（Data_XBotCharacters.mjs，日兵甲、何有田、罗班长）：转出来的 GLB 骨架与 X Bot 一致、清单数值对得上、动作换人的处理（纯 Node，秒级）。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import * as THREE from "./vendor/three/build/three.module.js";
import { GLTFLoader } from "./vendor/three/examples/jsm/loaders/GLTFLoader.js";
import { LoadGlb, SerializeGlb } from "./_import/Script_LugouGlbPose.mjs";
import { XBOT_CHARACTERS, XBOT_FACTION_CHARACTERS, XBOT_CAST_CHARACTERS } from "./Data_XBotCharacters.mjs";
import { XBOT_CHARACTER_LOOKS } from "./Data_BlockoutXBotClips.mjs";
import { ClipForCharacter, FactionCharacterKeys } from "./Script_XBotCharacters.mjs";
import { MeasureWeaponVisualOrigin } from "./Script_MixamoProps.mjs";
import { XBotLook, XBotSkin } from "./Script_EditorBlockoutXBot.mjs";

const here = import.meta.dirname;
// Reference IK deliberately uses three's refreshing world getters. The runtime
// path reads the frame's fresh matrices; every affected descendant must still
// match without a test-side update masking a missing propagation.
function ReferenceArm(upper,fore,hand,middle,targetPalm,weight) {
  const Palm=()=>hand.getWorldPosition(new THREE.Vector3()).lerp(middle.getWorldPosition(new THREE.Vector3()),.55);
  const Rotate=(bone,q)=>{const parent=bone.parent.getWorldQuaternion(new THREE.Quaternion()),world=bone.getWorldQuaternion(new THREE.Quaternion());bone.quaternion.copy(parent.invert().multiply(q.multiply(world)));bone.updateWorldMatrix(false,true);};
  upper.updateWorldMatrix(true,true);
  const handQ=hand.getWorldQuaternion(new THREE.Quaternion());
  const a=upper.getWorldPosition(new THREE.Vector3()),b=fore.getWorldPosition(new THREE.Vector3()),c=hand.getWorldPosition(new THREE.Vector3());
  const target=c.clone().lerp(targetPalm.clone().sub(Palm().sub(c)),weight),ab=a.distanceTo(b),bc=c.distanceTo(b);
  const reach=THREE.MathUtils.clamp(a.distanceTo(target),Math.abs(ab-bc)+1e-4,ab+bc-1e-4),ba=a.clone().sub(b),cb=c.clone().sub(b);
  let axis=ba.clone().cross(cb);if(axis.lengthSq()<1e-10)axis=new THREE.Vector3(0,1,0).applyQuaternion(upper.getWorldQuaternion(new THREE.Quaternion())).cross(ba);
  const desired=Math.acos(THREE.MathUtils.clamp((ab*ab+bc*bc-reach*reach)/(2*ab*bc),-1,1));
  Rotate(fore,new THREE.Quaternion().setFromAxisAngle(axis.normalize(),desired-ba.angleTo(cb)));
  Rotate(upper,new THREE.Quaternion().setFromUnitVectors(hand.getWorldPosition(new THREE.Vector3()).sub(a).normalize(),target.clone().sub(a).normalize()));
  hand.quaternion.copy(hand.parent.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(handQ));hand.updateWorldMatrix(false,true);
}
for(let sample=0;sample<100;sample++) {
  const root=new THREE.Group(),upper=new THREE.Bone(),fore=new THREE.Bone(),hand=new THREE.Bone(),middle=new THREE.Bone();
  root.position.set(sample*.03,-.7,2);root.rotation.set(.12,sample*.17,-.08);root.scale.setScalar(.8+sample*.003);
  root.add(upper);upper.add(fore);fore.add(hand);hand.add(middle);
  upper.position.set(.15,1.2,0);upper.rotation.set(.2,sample*.01,.3);fore.position.set(.29,.02,0);fore.rotation.z=-.4-sample*.005;hand.position.x=.27;middle.position.x=.06;
  root.updateMatrixWorld(true);const copy=root.clone(true);copy.updateMatrixWorld(true);
  const u=copy.children[0],f=u.children[0],h=f.children[0],m=h.children[0],target=new THREE.Vector3(.4+sample*.015,1.2,1.8),weight=(sample%10)/9;
  ReferenceArm(upper,fore,hand,middle,target,weight);
  XBotSkin.prototype._SolveArm.call({H:name=>({RightArm:u,RightForeArm:f,RightHand:h,RightHandMiddle1:m})[name]},'R',target,weight);
  for(const [expected,actual] of [[upper,u],[fore,f],[hand,h],[middle,m]])assert.ok(expected.matrixWorld.elements.every((v,i)=>Math.abs(v-actual.matrixWorld.elements[i])<1e-10),'IK preserves the full descendant world transform');
}
const fitSettings=XBOT_CHARACTERS.ijaYi.weaponVisualOriginFit;
const testMuzzle=new THREE.Vector3(0,.035,-1.006);
const testOffset=MeasureWeaponVisualOrigin([new THREE.Vector3(-.01,.175,-1),new THREE.Vector3(.01,.195,-1),new THREE.Vector3(0,-.4,-.4)],testMuzzle,fitSettings);
assert.ok(testOffset.distanceTo(new THREE.Vector3(0,.15,0))<1e-6,"实体枪口与旧标记的横截面偏移正确，远处枪身不污染取样");
const logical=new THREE.Matrix4().compose(new THREE.Vector3(2,3,4),new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),.7),new THREE.Vector3(1,1,1));
const visible=logical.clone().multiply(new THREE.Matrix4().makeTranslation(-testOffset.x,-testOffset.y,0));
assert.ok(new THREE.Vector3(0,.185,-1).applyMatrix4(visible).distanceTo(new THREE.Vector3(0,.035,-1).applyMatrix4(logical))<1e-6,"校准实体位置，逻辑握点和动作框架保留");
assert.equal(MeasureWeaponVisualOrigin([new THREE.Vector3(0,10,-1)],testMuzzle,fitSettings).length(),0,"异常模型不应用超限偏移");
const fitGeometry=new THREE.BufferGeometry().setAttribute("position",new THREE.Float32BufferAttribute([-.01,.175,-1,.01,.195,-1,0,-.4,-.4],3));
const fitGroup=new THREE.Group(),fitMesh=new THREE.Mesh(fitGeometry),sharedOtherMesh=new THREE.Mesh(fitGeometry);
fitGroup.add(fitMesh);
const originalGeometry=[...fitGeometry.attributes.position.array],originalMuzzle=testMuzzle.clone();
const fitContext={actor:{weaponGroup:fitGroup,weaponData:{kind:"lmg"},weaponMuzzle:testMuzzle.clone()},kit:{def:{weaponVisualOriginFit:fitSettings}},weaponVisualFit:null,weaponVisualOffset:new THREE.Vector3(),_RestoreWeaponVisualOrigin:XBotSkin.prototype._RestoreWeaponVisualOrigin};
XBotSkin.prototype._WeaponVisualOrigin.call(fitContext);
const fittedPosition=fitMesh.position.clone();
XBotSkin.prototype._WeaponVisualOrigin.call(fitContext);
assert.ok(fitMesh.position.equals(fittedPosition),"重复同步不累加实体偏移");
assert.ok(fitContext.actor.weaponMuzzle.equals(originalMuzzle)&&fitGroup.position.length()===0,"逻辑枪口、根挂点保持不动");
assert.deepEqual([...fitGeometry.attributes.position.array],originalGeometry,"不改共用武器顶点");
assert.equal(sharedOtherMesh.position.length(),0,"其他角色的共用模型实例不受影响");
fitContext._RestoreWeaponVisualOrigin();
assert.equal(fitMesh.position.length(),0,"回收角色时还原该实例的实体位置");
function ReadGlb(file) {
  const b = fs.readFileSync(file), n = b.readUInt32LE(12);
  return { doc: JSON.parse(b.subarray(20, 20 + n)), bin: b.subarray(28 + n) };
}
function Worlds(doc) {
  const local = doc.nodes.map((nd) => nd.matrix ? new THREE.Matrix4().fromArray(nd.matrix)
    : new THREE.Matrix4().compose(new THREE.Vector3(...(nd.translation || [0, 0, 0])), new THREE.Quaternion(...(nd.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(nd.scale || [1, 1, 1]))));
  const parent = doc.nodes.map(() => -1);
  doc.nodes.forEach((nd, i) => (nd.children || []).forEach((c) => (parent[c] = i)));
  const world = [];
  const W = (i) => world[i] || (world[i] = parent[i] < 0 ? local[i].clone() : W(parent[i]).clone().multiply(local[i]));
  doc.nodes.forEach((_, i) => W(i));
  return { parent, world };
}
const Float = (glb, i) => {
  const a = glb.doc.accessors[i], v = glb.doc.bufferViews[a.bufferView], w = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[a.type];
  const offset = (v.byteOffset || 0) + (a.byteOffset || 0);
  const out = new Float32Array(a.count * w); new Uint8Array(out.buffer).set(glb.bin.subarray(offset, offset + out.byteLength)); return out;
};

const xbot = ReadGlb(path.join(here, XBOT_CHARACTERS.xbot.file));
const xw = Worlds(xbot.doc);
const xNames = xbot.doc.skins[0].joints.map((i) => xbot.doc.nodes[i].name);
const xbotCrownY = new THREE.Vector3().setFromMatrixPosition(
  xw.world[xbot.doc.skins[0].joints[xNames.indexOf("HeadTop_End")]]).y;
assert.ok(["ijaJia", "ijaA", "ijaYi", "ijaC"].every(key => FactionCharacterKeys("ija").includes(key)), "普通日军的四款外观均已登记");
assert.equal(XBOT_CAST_CHARACTERS.heyoutian, "heYoutian", "何有田映射保留");
assert.equal(XBOT_CAST_CHARACTERS.luo, "luo", "班长映射保留");
assert.equal(XBOT_CAST_CHARACTERS.comrade, "donggua", "冬瓜使用已登记的专属外观");
assert.equal(XBOT_CAST_CHARACTERS.yaowa, "yaowa", "幺娃使用V6专属外观");
assert.equal(XBotLook({ faction: "nra", castId: "yaowa" }).key, "yaowa");
assert.equal(XBotLook({ faction: "nra", unitId: "Yaowa" }).key, "yaowa");
assert.equal(XBOT_CAST_CHARACTERS.geng, "oldGeng", "老耿使用已登记的专属外观");
assert.equal(XBotLook({ faction: "civ", castId: "geng", unitId: "Villager" }).key, "geng");
assert.equal(XBotLook({ faction: "civ", unitId: "Geng" }).key, "geng");
assert.equal(XBOT_CAST_CHARACTERS.taniHisao, "taniHisao", "谷寿夫使用已登记的专属外观");
assert.equal(XBOT_CAST_CHARACTERS.liuwencai, "liuWencai", "刘文财使用已登记的专属外观");
assert.equal(XBotLook({ faction: "nra", castId: "liuwencai", unitId: "Companion" }).key, "liuwencai");
assert.equal(XBotLook({ faction: "nra", unitId: "LiuWencai" }).key, "liuwencai");
assert.equal(XBOT_CAST_CHARACTERS.erya, "erya", "二丫使用 Dirty 专属外观");
assert.equal(XBotLook({ faction: "civ", castId: "erya" }).key, "erya");
assert.equal(XBotLook({ faction: "civ", unitId: "ErYa" }).key, "erya");
assert.equal(XBotLook({ faction: "civ", unitId: "Girl" }).key, "erya");
assert.equal(XBOT_CAST_CHARACTERS.interpreter, "interpreter", "翻译使用V6专属外观");
assert.equal(XBotLook({ faction: "nra", castId: "interpreter" }).key, "interpreter");
assert.equal(XBotLook({ faction: "nra", unitId: "Interpreter" }).key, "interpreter");
assert.ok(!Object.keys(XBOT_FACTION_CHARACTERS).flatMap(FactionCharacterKeys).includes("interpreter"), "翻译由命名角色映射选择");
assert.equal(XBOT_CHARACTERS.interpreter.groom, "./Hair/Grooms/Groom_Game_Interpreter.bin", "翻译使用参考短发，脸部保持净面");
assert.equal(XBOT_CAST_CHARACTERS.tiansao, "tianSao", "田嫂使用专属绑骨外观");
assert.equal(XBotLook({ faction: "civilian", castId: "tiansao" }).key, "tiansao");
assert.equal(XBotLook({ faction: "civilian", unitId: "TianSao" }).key, "tiansao");
assert.equal(XBOT_CHARACTERS.tianSao.heightM, 1.65);
assert.equal(XBOT_CHARACTERS.tianSao.groom, "./Hair/Grooms/Groom_Game_TianSao.bin", "田嫂使用原定妆的低发髻");
assert.equal(XBOT_CHARACTERS.erya.groom, "./Hair/Grooms/Groom_Game_ErYa.bin", "二丫使用原定妆的齐耳短发");
const tianSaoReport = JSON.parse(fs.readFileSync(path.join(here, XBOT_CHARACTERS.tianSao.report), "utf8"));
assert.equal(tianSaoReport.preparation.restoredGeometry, "V7 shoes");
assert.equal(tianSaoReport.preparation.skinWeightsUnchanged, true);
assert.equal(tianSaoReport.preparation.fittedJoints.length, 6);
assert.ok(tianSaoReport.preparation.sideReports.every(side => side.maximumInputError < .0003 && side.soleReflection.maximumError < 1e-5));
assert.ok(!FactionCharacterKeys("ija").includes("taniHisao"), "谷寿夫按命名角色选择");
assert.equal(XBotLook({ faction: "ija", castId: "taniHisao", unitId: "Officer" }).key, "taniHisao");
assert.equal(XBotLook({ faction: "ija", unitId: "TaniHisao" }).key, "taniHisao");
assert.equal(XBOT_CAST_CHARACTERS.azumaShiro, "azumaShiro", "东史郎使用V12专属外观");
assert.equal(XBotLook({ faction: "ija", castId: "azumaShiro", unitId: "ReviewSoldier" }).key, "azumaShiro");
assert.equal(XBotLook({ faction: "ija", unitId: "AzumaShiro" }).key, "azumaShiro");
assert.ok(!FactionCharacterKeys("ija").includes("azumaShiro"), "东史郎按命名角色选择");
assert.equal(XBOT_CHARACTERS.azumaShiro.groom, "./Hair/Grooms/Groom_Game_AzumaShiro.bin", "东史郎挂接参考短发和胡须");
for (const key of new Set(Object.keys(XBOT_FACTION_CHARACTERS).flatMap(FactionCharacterKeys))) assert.ok(XBOT_CHARACTERS[key], `阵营表指向的人物 ${key} 要登记`);
for (const [cast, key] of Object.entries(XBOT_CAST_CHARACTERS)) {
  assert.ok(XBOT_CHARACTER_LOOKS[cast], `角色表的 ${cast} 要是白盒里有名字的人`);
  assert.ok(XBOT_CHARACTERS[key], `角色表指向的人物 ${key} 要登记`);
}

for (const [key, def] of Object.entries(XBOT_CHARACTERS)) {
  if (key === "xbot") continue;
  const glb = ReadGlb(path.join(here, def.file));
  const doc = glb.doc;
  assert.equal(doc.meshes.length, 1, `${key}: 一个网格`);
  const parts = doc.meshes[0].primitives;
  assert.equal(doc.materials.length, key === "nier" ? 2 : 1, `${key}: 材质数`);
  for (const [index, accessor] of doc.accessors.entries()) {
    const view = doc.bufferViews[accessor.bufferView];
    const bytes = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType];
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[accessor.type];
    assert.ok((accessor.byteOffset || 0) + accessor.count * width * bytes <= view.byteLength,
      `${key}: accessor ${index} 的分量类型、数量与实际二进制长度一致`);
  }
  const names = doc.skins[0].joints.map((i) => doc.nodes[i].name);
  assert.deepEqual(names, xNames, `${key}: 骨名与顺序同 X Bot`);
  const w = Worlds(doc);
  // 骨头层级与 X Bot 一样；初始姿势下每根骨的世界朝向一样（动作的本地转角才能直接用）
  const q = new THREE.Quaternion(), qx = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
  let worstDeg = 0;
  doc.skins[0].joints.forEach((ji, k) => {
    const xi = xbot.doc.skins[0].joints[k];
    const parentName = w.parent[ji] >= 0 ? doc.nodes[w.parent[ji]].name : null, xParent = xw.parent[xi] >= 0 ? xbot.doc.nodes[xw.parent[xi]].name : null;
    assert.equal(parentName, xParent, `${key}: ${names[k]} 的父骨`);
    w.world[ji].decompose(p, q, s); xw.world[xi].decompose(p, qx, s);
    worstDeg = Math.max(worstDeg, THREE.MathUtils.radToDeg(q.angleTo(qx)));
  });
  assert.ok(worstDeg < 0.1, `${key}: 初始骨朝向同 X Bot（float32 存储误差内）（最大差 ${worstDeg.toFixed(4)}°）`);
  // 初始姿势就是绑定姿势：骨头世界 × 逆绑定 = 网格节点的世界矩阵（同 X Bot 的约定）
  const ibm = Float(glb, doc.skins[0].inverseBindMatrices);
  const meshNode = doc.nodes.findIndex((nd) => nd.mesh === 0), M = w.world[meshNode];
  doc.skins[0].joints.forEach((ji, k) => {
    const e = w.world[ji].clone().multiply(new THREE.Matrix4().fromArray(ibm, k * 16)).elements;
    const d = e.reduce((m, v, i) => Math.max(m, Math.abs(v - M.elements[i])), 0);
    assert.ok(d < 1e-4, `${key}: ${names[k]} 初始姿势 = 绑定姿势（差 ${d}）`);
  });
  // 清单与真实骨架一致。比较头关节在全身的比例，兼容幺娃等较矮角色。
  const report = JSON.parse(fs.readFileSync(path.join(here, def.report), "utf8"));
  assert.equal(def.hipsScale, report.hipsScale, `${key}: hipsScale 同 ${def.report}`);
  if (def.heightM) assert.ok(Math.abs(report.crownM - def.heightM) < .00001, `${key}: authored crown height`);
  const measuredHeadY = new THREE.Vector3().setFromMatrixPosition(w.world[doc.skins[0].joints[names.indexOf("Head")]]).y;
  assert.ok(Math.abs(measuredHeadY - report.headY) < .0001, `${key}: 头关节报告与实际骨架一致`);
  assert.ok(Math.abs(measuredHeadY * xbotCrownY / report.crownM - report.xbotHeadY) < .05,
    `${key}: 等比归一后头关节与X Bot相差不到5厘米`);
  // 权重：每点和为 1；头顶（头骨关节 9 cm 以上）只跟 Head
  if (key === "nier") {
    assert.equal(parts.length, 2, "妮儿的原身体与新头部独立使用各自贴图");
    const [body, head] = parts;
    const attachment = report.headAttachment;
    assert.equal(head.extras.part, "head");
    for (const [part, expected] of [[body, attachment.body], [head, attachment.head]]) {
      assert.equal(doc.accessors[part.attributes.POSITION].count, expected.vertices);
      assert.equal(doc.accessors[part.indices].count / 3, expected.triangles);
    }
    const HashView = viewIndex => {
      const view = doc.bufferViews[viewIndex], start = view.byteOffset ?? 0;
      return createHash("sha256").update(glb.bin.subarray(start, start + view.byteLength)).digest("hex");
    };
    for (const [channel, index] of Object.entries({ ...body.attributes, indices: body.indices })) {
      assert.equal(HashView(doc.accessors[index].bufferView), attachment.body.attributesSha256[channel],
        `妮儿原身体保留 ${channel}`);
    }
    assert.deepEqual(doc.images.slice(0, 3).map(image => HashView(image.bufferView)), attachment.body.imagesSha256);
    for (const image of report.images.slice(3)) assert.equal(HashView(doc.images[image.index].bufferView), image.sha256);
  }
  // The rigid-head and crown checks inspect the head primitive when supplied separately.
  const prim = parts.find(part => part.extras?.part === "head") ?? parts[0];
  // Declared component types must match the actual view byte spans (Blender can
  // emit Uint16 indices, while the runtime converter writes a Uint32 accessor).
  for (const [label, index] of [...Object.entries(prim.attributes), ["indices", prim.indices]]) {
    const accessor = doc.accessors[index], view = doc.bufferViews[accessor.bufferView];
    const components = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[accessor.type];
    const bytes = { 5121: 1, 5123: 2, 5125: 4, 5126: 4 }[accessor.componentType] * components;
    const end = (accessor.byteOffset || 0) + (accessor.count - 1) * (view.byteStride || bytes) + bytes;
    assert.ok(end <= view.byteLength, `${key}: ${label} accessor exceeds its buffer view`);
  }
  const W4 = Float(glb, prim.attributes.WEIGHTS_0);
  for (let i = 0; i < W4.length; i += 4) assert.ok(Math.abs(W4[i] + W4[i + 1] + W4[i + 2] + W4[i + 3] - 1) < 0.01, `${key}: 第 ${i / 4} 点权重和`);
  // A locally bound character may already have rigid head weights before conversion.
  // Verify the shipped weights directly, including characters requiring no repair.
  const positions = Float(glb, prim.attributes.POSITION);
  if (def.heightM) {
    let crown = -Infinity;
    const vertex = new THREE.Vector3();
    for (let i = 0; i < positions.length; i += 3) crown = Math.max(crown, vertex.fromArray(positions, i).applyMatrix4(M).y);
    assert.ok(Math.abs(crown - def.heightM) < .0001, `${key}: actual mesh crown matches authored stature`);
  }

  const jointAccessor = doc.accessors[prim.attributes.JOINTS_0];
  const jointView = doc.bufferViews[jointAccessor.bufferView];
  assert.ok([5121, 5123].includes(jointAccessor.componentType), `${key}: supported joint index component type`);
  const jointBytes = jointAccessor.componentType === 5121 ? 1 : 2;
  const jointOffset = (jointView.byteOffset || 0) + (jointAccessor.byteOffset || 0);
  const headIndex = names.indexOf("Head"), point = new THREE.Vector3();
  let rigidHeadVertices = 0;
  for (let i = 0; i < positions.length / 3; i++) {
    point.fromArray(positions, i * 3).applyMatrix4(M);
    if (point.y <= report.headY + report.rigidHead.aboveHeadJointM[1] + 1e-5) continue;
    let headWeight = 0;
    for (let slot = 0; slot < 4; slot++) {
      const offset = jointOffset + (i * 4 + slot) * jointBytes;
      const jointIndex = jointBytes === 1 ? glb.bin[offset] : glb.bin.readUInt16LE(offset);
      if (jointIndex === headIndex) headWeight += W4[i * 4 + slot];
    }
    assert.ok(headWeight > 0.999, `${key}: upper head vertex ${i} follows Head (${headWeight})`);
    rigidHeadVertices++;
  }
  assert.ok(rigidHeadVertices > 0, `${key}: upper head and cap weights were checked`);
  if (key === "liuWencai") {
    let checkedFaceVertices = 0;
    for (let index = 0; index < positions.length / 3; index++) {
      point.fromArray(positions, index * 3).applyMatrix4(M);
      if (point.y < report.headSkinRepair.rigidFaceStartM || point.y > 1.70 || Math.abs(point.x) > .09 || point.z < .025) continue;
      let headWeight = 0;
      for (let slot = 0; slot < 4; slot++) {
        const offset = jointOffset + (index * 4 + slot) * jointBytes;
        const joint = jointBytes === 1 ? glb.bin[offset] : glb.bin.readUInt16LE(offset);
        if (joint === headIndex) headWeight += W4[index * 4 + slot];
      }
      assert.ok(headWeight > .99999, `刘文财下颌和脸部顶点 ${index} 随 Head 刚性转动`);
      checkedFaceVertices++;
    }
    assert.ok(checkedFaceVertices > 1000);
    const ocular = report.referenceFit?.faceDetail;
    assert.ok(ocular?.refinedSkinVertices > 500, "刘文财五官区域具备局部加密的面部拓扑");
    assert.equal(ocular.ocularVertices.length, 2, "两眼各有独立眼球曲面");
    assert.ok(ocular.ocularVertices.every(count => count >= 100));
    const end = ocular.ocularStartVertex + ocular.ocularVertices.reduce((sum, count) => sum + count, 0);
    assert.equal(end, positions.length / 3);
    // A painted patch can have many rigid vertices and still be an open sheet.
    // Assert a closed sphere topology and an actual three-dimensional extent.
    const indexAccessor = doc.accessors[prim.indices];
    const indexView = doc.bufferViews[indexAccessor.bufferView];
    assert.equal(indexAccessor.componentType, 5125);
    const indexData = new DataView(glb.bin.buffer, glb.bin.byteOffset +
      (indexView.byteOffset || 0) + (indexAccessor.byteOffset || 0), indexAccessor.count * 4);
    let eyeStart = ocular.ocularStartVertex;
    for (const count of ocular.ocularVertices) {
      const eyeEnd = eyeStart + count;
      const edges = new Map();
      const bounds = new THREE.Box3();
      let faces = 0;
      for (let i = eyeStart; i < eyeEnd; i++) {
        bounds.expandByPoint(point.fromArray(positions, 3 * i).applyMatrix4(M));
      }
      for (let i = 0; i < indexAccessor.count; i += 3) {
        const a = indexData.getUint32(4 * i, true);
        if (a < eyeStart || a >= eyeEnd) continue;
        const b = indexData.getUint32(4 * (i + 1), true);
        const c = indexData.getUint32(4 * (i + 2), true);
        assert.ok(b >= eyeStart && b < eyeEnd && c >= eyeStart && c < eyeEnd);
        for (const [first, second] of [[a, b], [b, c], [c, a]]) {
          const edge = Math.min(first, second) * count + Math.max(first, second);
          edges.set(edge, (edges.get(edge) || 0) + 1);
        }
        faces++;
      }
      assert.ok([...edges.values()].every(uses => uses === 2), "眼球没有开放边");
      assert.equal(count - edges.size + faces, 2, "每只眼球是完整闭合的球面");
      const size = bounds.getSize(new THREE.Vector3());
      assert.ok([size.x, size.y, size.z].every(length => length > .020 && length < .034));
      eyeStart = eyeEnd;
    }


    for (let vertex = ocular.ocularStartVertex; vertex < end; vertex++) {
      let headWeight = 0;
      for (let slot = 0; slot < 4; slot++) {
        const offset = jointOffset + (vertex * 4 + slot) * jointBytes;
        const joint = jointBytes === 1 ? glb.bin[offset] : glb.bin.readUInt16LE(offset);
        if (joint === headIndex) headWeight += W4[vertex * 4 + slot];
      }
      assert.ok(headWeight > .99999, "眼球完全随 Head");
    }

  }
  if (key === "tianSao") {
    const uv = Float(glb, prim.attributes.TEXCOORD_0);
    let faceVertices = 0;
    for (let index = 0; index < positions.length / 3; index++) {
      point.fromArray(positions, index * 3).applyMatrix4(M);
      if (uv[index * 2] <= .5 || uv[index * 2 + 1] <= .5 || point.y < report.faceSkin.rigidStartM + 1e-5) continue;
      let headWeight = 0;
      for (let slot = 0; slot < 4; slot++) {
        if (glb.bin[jointOffset + index * 4 + slot] === headIndex) headWeight += W4[index * 4 + slot];
      }
      assert.ok(headWeight > .99999, `田嫂下颌与脸部顶点 ${index} 跟随 Head`);
      faceVertices++;
    }
    assert.ok(faceVertices > 2000);
  }
  for (const [original, replacement] of Object.entries(def.clipOverrides || {})) {
    assert.ok(fs.existsSync(path.join(here,"Animation/Mixamo",original)), `${key}: 专用动作保留原件`);
    const source = ReadGlb(path.join(here, "Animation/Mixamo", original));
    const own=ReadGlb(path.join(here, replacement.split(/[?#]/, 1)[0]));
    assert.equal(own.doc.animations.length,1,`${key}: 专用动作能解析`);
    const rotations = new Set(own.doc.animations[0].channels.filter(channel => channel.target.path === "rotation")
      .map(channel => own.doc.nodes[channel.target.node].name));
    for (const channel of source.doc.animations[0].channels) {
      const name = source.doc.nodes[channel.target.node].name;
      if (channel.target.path === "rotation" && names.includes(name)) {
        assert.ok(rotations.has(name), `${key}: 专用动作保留 ${name} 的身体曲线`);
      }
    }
  }
}

// Probe the solid outside of the original collar under head/neck rotation.
async function CheckNierCollar() {
  const glb = LoadGlb(path.join(here, XBOT_CHARACTERS.nier.file));
  const doc = structuredClone(glb.json);
  for (const key of ["materials", "textures", "images", "samplers", "extensionsRequired", "extensionsUsed"]) delete doc[key];
  for (const primitive of doc.meshes[0].primitives) delete primitive.material;
  const bytes = SerializeGlb(doc, glb.bin);
  const { scene } = await new GLTFLoader().parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), "");
  const parts = scene.getObjectsByProperty("isSkinnedMesh", true);
  const head = parts[0].skeleton.getBoneByName("Head"), neck = parts[0].skeleton.getBoneByName("Neck");
  const headRest = head.quaternion.clone(), neckRest = neck.quaternion.clone();
  const skin = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const [coat, stem] = parts.map(part => {
    const geometry = new THREE.BufferGeometry();
    geometry.setIndex(part.geometry.index);
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(part.geometry.attributes.position.count * 3), 3));
    return new THREE.Mesh(geometry, skin);
  });
  const ray = new THREE.Raycaster(), origin = new THREE.Vector3(), direction = new THREE.Vector3();
  const point = new THREE.Vector3(), center = new THREE.Vector3(0, 0, -.014);
  const radius = .24, rad = Math.PI / 180;
  const poses = [[0, 0, 0], [-45, 0, 0], [45, 0, 0], [-64, -13, -12], [64, 13, -12], [-64, -13, 12], [64, 13, 12], [-55, -20, 0], [55, 20, 0]];
  for (const [yaw, neckYaw, pitch] of poses) {
    head.quaternion.copy(headRest).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * rad, yaw * rad, 0)));
    neck.quaternion.copy(neckRest).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch * .25 * rad, neckYaw * rad, 0)));
    scene.updateMatrixWorld(true);
    for (const [part, proxy] of [[parts[0], coat], [parts[1], stem]]) {
      part.skeleton.update();
      const position = proxy.geometry.attributes.position;
      for (let i = 0; i < position.count; i++) {
        part.getVertexPosition(i, point).applyMatrix4(part.matrixWorld);
        position.setXYZ(i, point.x, point.y, point.z);
      }
      proxy.geometry.computeBoundingSphere();
    }
    let sampled = 0, protrusion = 0;
    for (let height = 1.05; height <= 1.101; height += .003) for (let degrees = 68; degrees <= 292; degrees += 8) {
      const azimuth = degrees * rad;
      direction.set(Math.sin(azimuth), 0, Math.cos(azimuth));
      origin.copy(center).addScaledVector(direction, radius).setY(height);
      ray.set(origin, direction.negate());
      const coatHit = ray.intersectObject(coat)[0];
      // Exclude rays through the collar opening or to its opposite wall.
      if (!coatHit || coatHit.distance > radius - .023) continue;
      const stemHit = ray.intersectObject(stem)[0];
      if (!stemHit) continue;
      sampled++;
      protrusion = Math.max(protrusion, coatHit.distance - stemHit.distance);
    }
    assert.ok(sampled > 300, `Nier collar was sampled under pose ${[yaw, neckYaw, pitch]}`);
    assert.ok(protrusion < .001, `Nier neck protrudes through the coat by ${(protrusion * 1000).toFixed(2)} mm in pose ${[yaw, neckYaw, pitch]}`);
  }
}
await CheckNierCollar();

for (const character of ["JapaneseSoldierYi", "JapaneseSoldierC"]) {
  const contacts = JSON.parse(fs.readFileSync(path.join(here, "Animation", character, `Data_${character}Contacts.json`), "utf8"));
  for (const item of [contacts.model, contacts.source, contacts.output]) assert.equal(
    createHash("sha256").update(fs.readFileSync(path.join(here, item.file))).digest("hex"), item.sha256,
    `${character}: 接触烘焙对应实际模型与源动作`);
}

for (const character of ["Yaowa", "OldGeng", "Nier", "ErYa", "AzumaShiro", "Interpreter", "TianSao"]) {
  const contacts = JSON.parse(fs.readFileSync(path.join(here, `Animation/${character}/Data_${character}Contacts.json`), "utf8"));
  for (const item of [contacts.model, ...contacts.clips.flatMap(clip => [clip.source, clip.output])]) {
    assert.equal(createHash("sha256").update(fs.readFileSync(path.join(here, item.file))).digest("hex"), item.sha256,
      `${character}: contact bake matches actual model and animation ${item.file}`);
  }
  assert.ok(contacts.clips.every(clip => clip.minAfter >= .0019 && clip.maxLiftM < .15));
  for (const clip of contacts.clips) {
    const source = ReadGlb(path.join(here, clip.source.file)), output = ReadGlb(path.join(here, clip.output.file));
    for (const channel of source.doc.animations[0].channels) {
      const original = source.doc.animations[0].samplers[channel.sampler];
      const corrected = output.doc.animations[0].samplers[channel.sampler];
      if (channel.target.path === "translation" && source.doc.nodes[channel.target.node].name === "Hips") {
        const times = Float(output, corrected.input);
        assert.ok(times.slice(1).every((time, index) => time > times[index]), `${character}: strictly increasing hip key times`);
        continue;
      }
      assert.deepEqual(Float(output, corrected.input), Float(source, original.input), `${character}: other curve key times preserved`);
      assert.deepEqual(Float(output, corrected.output), Float(source, original.output), `${character}: other body curves preserved`);
    }
  }
}

const liuContacts = JSON.parse(fs.readFileSync(path.join(here, "Animation/LiuWencai/Data_LiuWencaiContacts.json"), "utf8"));
for (const item of [liuContacts.model, ...liuContacts.results.flatMap(result => [result.source, result.output])]) {
  assert.equal(createHash("sha256").update(fs.readFileSync(path.join(here, item.file))).digest("hex"), item.sha256, "刘文财接触修正对应实际模型与源动作");
}
assert.equal(liuContacts.results.length, 5);
for (const result of liuContacts.results) {
  assert.ok(result.minSkinnedY > -.012 && result.maxBodyBoneLengthErrorM < 1e-6, `${result.id}: 贴地与骨长约束`);
}

// 动作换人：X Bot 原样；别的人去掉 Hips 以外的位移轨、Hips 位移乘 hipsScale，同一条动作同一个人只换一次
const clip = new THREE.AnimationClip("t", 1, [
  new THREE.VectorKeyframeTrack("Hips.position", [0, 1], [0, 100, 0, 10, 100, 0]),
  new THREE.VectorKeyframeTrack("Spine.position", [0, 1], [0, 10, 0, 0, 10, 0]),
  new THREE.QuaternionKeyframeTrack("Spine.quaternion", [0, 1], [0, 0, 0, 1, 0, 0, 0, 1]),
]);
assert.equal(ClipForCharacter(clip, XBOT_CHARACTERS.xbot), clip);
const jia = XBOT_CHARACTERS.ijaJia, converted = ClipForCharacter(clip, jia);
assert.deepEqual(converted.tracks.map((t) => t.name), ["Hips.position", "Spine.quaternion"]);
assert.ok(Math.abs(converted.tracks[0].values[1] - 100 * jia.hipsScale) < 1e-4);
assert.equal(clip.tracks[0].values[1], 100, "原动作不动");
assert.equal(ClipForCharacter(clip, jia), converted, "缓存");
assert.equal(ClipForCharacter(null, jia), null);
console.log("XBotCharactersTest ok");
