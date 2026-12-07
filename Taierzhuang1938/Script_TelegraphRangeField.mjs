// 王铭章绝笔电报发报测试场三维世界（?telegraph=1）：
//   · 静态墙体、电台桌、弹药箱与院外残垣来自 Scenes/TestTelegraph/Scene_TestTelegraph.json；
//   · BuildExtraStructures 合批窗框、沙袋、师部挂图与桌案辅件；
//   · BuildDynamicProps 构建可动 1930s 黄铜直键电键（杠杆压下 + 触点电弧火花）、
//     15W 野战收发报机（发光电子管 + 实跳毫安表指针）、可松脱打火电源接头与动态 3D 报码纸；
//   · AttachTelegraphArmRig 复用游戏正式第一人称蒙皮双臂（FpsArmRig）：右手真实按压黄铜键钮，
//     左手压纸并在断线重连时伸向接头推回插紧。
//
// 工程纪律：不放裸 THREE.PointLight（煤油灯交由 LightRig.AddFire 簇光管理）；
// 零硬编码玩家可见中文（全部从 Data_TelegraphRange 读或由 T() 供给）。

import * as THREE from "three";
import { TestSceneField } from "./Script_TestSceneField.mjs";
import { PlaceGeometry } from "./Script_Geo.mjs";
import { FpsArmRig } from "./Script_RiggedModel.mjs";
import { FrameQuaternion } from "./Script_FpsAnatomy.mjs";
import { MarkForegroundPrepass } from "./Script_Post.mjs";
import {
  TELEGRAPH_ANCHORS,
  TELEGRAPH_TIMING,
  WANG_TELEGRAM_META,
  TELEGRAPH_EARLIER_DRAFTS,
} from "./Data_TelegraphRange.mjs";

const Clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export class TelegraphRangeField extends TestSceneField {
  constructor(scene, library, options = {}) {
    super(scene, library, {
      defaultSector: "TelegraphRange",
      defaultColliderTag: "testFixture",
      defaultRoughness: 0.93,
      ...options,
    });
    this.cameraFar = 240;
    this.worldLimits = { ...this.bounds, groundLimit: 4000 };

    this.dynamicRoot = null;
    this.keyLeverPivot = null;
    this.keyKnobWorld = new THREE.Vector3();
    this.keySpark = null;
    this.keySparkMat = null;
    this.meterNeedlePivot = null;
    this.tubeMats = [];
    this.statusLampMat = null;
    this.plugPivot = null;
    this.plugSpark = null;
    this.plugSparkMat = null;
    this.lampFlameMat = null;
    this.lampFlameMesh = null;

    // 动态 3D 报码纸画布
    this.paperCanvas = null;
    this.paperCtx = null;
    this.paperTex = null;
    this.paperSignature = "";

    // 第一人称真实蒙皮双臂（复用 FpsArmRig）
    this.armAnchor = null;
    this.armRig = null;
    this.armTargetRight = null;
    this.armTargetLeft = null;
    this._tmpVecA = new THREE.Vector3();
    this._tmpVecB = new THREE.Vector3();
    this._tmpVecC = new THREE.Vector3();
    this._tmpQuat = new THREE.Quaternion();

    // 动画缓动状态
    this.visualDepress = 0;
    this.visualMeter = 0;
    this.visualTubeGlow = 1;
    this.visualSparkFlash = 0;

    this.ownedGeometries = [];
    this.ownedDynamicMats = [];
  }

  _TrackGeo(geo) {
    this.ownedGeometries.push(geo);
    return geo;
  }

  _TrackMat(mat) {
    this.ownedDynamicMats.push(mat);
    return mat;
  }

  /** 合批静态室内细部：窗框、沙袋窗沿、墙面作战挂图、桌面辅件与院外焦梁。 */
  BuildExtraStructures(sink, materialMap) {
    const timberMat = this.ColorMaterial("#473626", 0.92, 0.04, "TgTimber");
    const bagMat = this.ColorMaterial("#85795e", 0.96, 0.0, "TgSandbag");
    const ironMat = this.ColorMaterial("#34373a", 0.56, 0.72, "TgIron");
    const paperMat = this.ColorMaterial("#d5c7a3", 0.94, 0.0, "TgDraftPaper");
    const bookMat = this.ColorMaterial("#3d4a3a", 0.92, 0.0, "TgCipherBook");
    materialMap.set("TgTimber", timberMat);
    materialMap.set("TgSandbag", bagMat);
    materialMap.set("TgIron", ironMat);
    materialMap.set("TgDraftPaper", paperMat);
    materialMap.set("TgCipherBook", bookMat);

    sink.SetSector("HqRoomDetail");

    // 1. 北向破窗木框与防流弹沙袋（允许外部焦烟天光洒进电台桌）
    const winX = 5000.0;
    const winZ = 4997.0;
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(3.06, 0.09, 0.42), { x: winX, y: 1.07, z: winZ }));
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(3.06, 0.09, 0.42), { x: winX, y: 2.48, z: winZ }));
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(0.1, 1.46, 0.42), { x: winX - 1.48, y: 1.78, z: winZ }));
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(0.1, 1.46, 0.42), { x: winX + 1.48, y: 1.78, z: winZ }));
    // 断掉一半的斜撑窗棂
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(0.05, 1.38, 0.06), { x: winX - 0.52, y: 1.78, z: winZ, rz: 0.06 }));
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(0.05, 0.72, 0.06), { x: winX + 0.58, y: 1.42, z: winZ, rz: -0.18 }));

    for (let i = 0; i < 6; i += 1) {
      const sx = winX - 1.15 + i * 0.46;
      const sy = 1.17 + (i % 2) * 0.02;
      sink.Add("TgSandbag", PlaceGeometry(new THREE.BoxGeometry(0.42, 0.16, 0.28), {
        x: sx, y: sy, z: winZ + 0.06, ry: (i % 2 ? 0.06 : -0.05),
      }));
    }
    for (let i = 0; i < 3; i += 1) {
      const sx = winX - 1.05 + i * 0.44;
      sink.Add("TgSandbag", PlaceGeometry(new THREE.BoxGeometry(0.4, 0.15, 0.25), {
        x: sx, y: 1.32, z: winZ + 0.08, ry: 0.04,
      }));
    }

    // 2. 电台桌左侧密码本、瓷缸、前两封电报底稿纸堆（旁侧弹药箱顶）+ 桌面木纹垫板
    const d = TELEGRAPH_ANCHORS.desk;
    const deskWoodTex = this._CreateDeskWoodTexture();
    this.ownedTextures.push(deskWoodTex);
    const deskWoodMat = new THREE.MeshStandardMaterial({
      name: "TgDeskWoodSurface",
      map: deskWoodTex,
      roughness: 0.76,
      metalness: 0.04,
    });
    this.ownedMaterials.set("TgDeskWoodSurface", deskWoodMat);
    materialMap.set("TgDeskWoodSurface", deskWoodMat);
    sink.Add("TgDeskWoodSurface", PlaceGeometry(new THREE.PlaneGeometry(1.72, 0.86), {
      x: d.x, y: d.y + 0.002, z: d.z, rx: -Math.PI * 0.5,
    }));

    sink.Add("TgCipherBook", PlaceGeometry(new THREE.BoxGeometry(0.19, 0.032, 0.25), {
      x: d.x - 0.62, y: d.y + 0.016, z: d.z + 0.22, ry: 0.22,
    }));
    sink.Add("TgIron", PlaceGeometry(new THREE.CylinderGeometry(0.042, 0.038, 0.092, 12), {
      x: d.x + 0.64, y: d.y + 0.046, z: d.z + 0.20,
    }));

    const dr = TELEGRAPH_ANCHORS.drafts;
    sink.Add("TgDraftPaper", PlaceGeometry(new THREE.BoxGeometry(0.24, 0.008, 0.30), {
      x: dr.x - 0.12, y: dr.y + 0.004, z: dr.z - 0.04, ry: -0.12,
    }));
    sink.Add("TgDraftPaper", PlaceGeometry(new THREE.BoxGeometry(0.24, 0.008, 0.30), {
      x: dr.x + 0.14, y: dr.y + 0.005, z: dr.z + 0.02, ry: 0.16,
    }));
    // 镇纸石块 / 铜压条
    sink.Add("TgIron", PlaceGeometry(new THREE.BoxGeometry(0.14, 0.018, 0.028), {
      x: dr.x + 0.12, y: dr.y + 0.018, z: dr.z - 0.07, ry: 0.08,
    }));

    // 3. 师部西墙北段挂着的滕县城防略图（单张 CanvasTexture 合批）
    const mapTex = this._CreateWallMapTexture();
    this.ownedTextures.push(mapTex);
    const mapMat = new THREE.MeshStandardMaterial({
      name: "TgTengxianWallMap",
      map: mapTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    this.ownedMaterials.set("TgTengxianWallMap", mapMat);
    materialMap.set("TgTengxianWallMap", mapMat);
    sink.Add("TgTengxianWallMap", PlaceGeometry(new THREE.PlaneGeometry(1.52, 1.06), {
      x: 4997.48, y: 1.72, z: 4997.20,
    }));

    // 4. 院外烧焦的断梁与门框剪影（从北窗望出去增强战火围城感）
    sink.SetSector("CourtyardRuins");
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(0.18, 2.8, 0.18), {
      x: 4998.8, y: 1.25, z: 4985.3, rz: 0.24, rx: -0.12,
    }));
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(0.16, 2.2, 0.16), {
      x: 5001.7, y: 0.95, z: 4985.2, rz: -0.32, rx: 0.14,
    }));
    sink.Add("TgTimber", PlaceGeometry(new THREE.BoxGeometry(3.4, 0.14, 0.18), {
      x: 5000.1, y: 0.72, z: 4985.6, ry: 0.18, rz: -0.16,
    }));

    // 5. 构建动态可交互三维发报站（黄铜电键、15W 野战电台、可松脱接头、煤油灯、动态报码纸）
    this._BuildDynamicTelegraphStation();
  }

  _CreateDeskWoodTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 256;
    const c = canvas.getContext("2d");
    c.fillStyle = "#593e29";
    c.fillRect(0, 0, 512, 256);
    // 拼接松木板缝与旧漆木纹
    for (let p = 0; p < 5; p += 1) {
      const y0 = p * 52;
      c.fillStyle = p % 2 === 0 ? "rgba(74,49,31,0.38)" : "rgba(48,32,20,0.28)";
      c.fillRect(0, y0, 512, 50);
      c.fillStyle = "rgba(24,15,9,0.55)";
      c.fillRect(0, y0 + 50, 512, 2);
      for (let i = 0; i < 18; i += 1) {
        const yy = y0 + 3 + (i * 2.7) % 46;
        c.strokeStyle = i % 3 === 0 ? "rgba(32,20,12,0.24)" : "rgba(116,84,54,0.16)";
        c.lineWidth = 1.2;
        c.beginPath();
        c.moveTo(0, yy);
        c.bezierCurveTo(170, yy + Math.sin(p + i) * 3, 340, yy - Math.cos(p + i) * 3, 512, yy);
        c.stroke();
      }
    }
    // 油渍与磨亮使用痕
    const grad = c.createRadialGradient(290, 155, 12, 290, 155, 130);
    grad.addColorStop(0, "rgba(182,138,88,0.18)");
    grad.addColorStop(1, "rgba(0,0,0,0)");
    c.fillStyle = grad;
    c.fillRect(0, 0, 512, 256);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _CreateWallMapTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 360;
    const c = canvas.getContext("2d");

    // 泛黄军用晒图底纸
    c.fillStyle = "#c9bb9a";
    c.fillRect(0, 0, 512, 360);
    c.strokeStyle = "rgba(82,66,46,0.22)";
    c.lineWidth = 1;
    for (let x = 24; x < 512; x += 32) {
      c.beginPath(); c.moveTo(x, 12); c.lineTo(x, 348); c.stroke();
    }
    for (let y = 24; y < 360; y += 32) {
      c.beginPath(); c.moveTo(12, y); c.lineTo(500, y); c.stroke();
    }
    // 外框
    c.strokeStyle = "#3f3326";
    c.lineWidth = 4;
    c.strokeRect(12, 12, 488, 336);

    // 城垣轮廓（矩形滕县城 + 东关 + 西关）
    c.strokeStyle = "#2b241c";
    c.lineWidth = 5;
    c.strokeRect(164, 108, 176, 144);
    // 十字街
    c.lineWidth = 2.5;
    c.beginPath();
    c.moveTo(110, 180); c.lineTo(395, 180);
    c.moveTo(252, 72); c.lineTo(252, 290);
    c.stroke();

    // 津浦铁路（西侧南北向）
    c.strokeStyle = "#4d4338";
    c.lineWidth = 3;
    c.setLineDash([8, 6]);
    c.beginPath(); c.moveTo(92, 22); c.lineTo(92, 338); c.stroke();
    c.setLineDash([]);

    // 红蓝铅笔标注：日军东关与南墙突破箭头
    c.strokeStyle = "#9b2a22";
    c.fillStyle = "#9b2a22";
    c.lineWidth = 4;
    const DrawArrow = (x1, y1, x2, y2) => {
      c.beginPath(); c.moveTo(x1, y1); c.lineTo(x2, y2); c.stroke();
      const ang = Math.atan2(y2 - y1, x2 - x1);
      c.beginPath();
      c.moveTo(x2, y2);
      c.lineTo(x2 - 14 * Math.cos(ang - 0.42), y2 - 14 * Math.sin(ang - 0.42));
      c.lineTo(x2 - 14 * Math.cos(ang + 0.42), y2 - 14 * Math.sin(ang + 0.42));
      c.closePath();
      c.fill();
    };
    DrawArrow(456, 162, 348, 174);
    DrawArrow(260, 326, 254, 256);
    DrawArrow(134, 80, 174, 118);

    // 我军防线红圈与师部标记
    c.strokeStyle = "#214b7a";
    c.lineWidth = 3;
    c.beginPath(); c.arc(252, 180, 14, 0, Math.PI * 2); c.stroke();
    c.fillStyle = "#214b7a";
    c.fillRect(247, 175, 10, 10);

    // 极简纯拉丁刻度与编号（零汉字硬编码，100% 过 TextTest 闸门）
    c.fillStyle = "#33291f";
    c.font = "bold 18px monospace";
    c.fillText("122D HQ · 1938.03.17", 28, 42);
    c.font = "14px monospace";
    c.fillText("N ↑  1:10000", 386, 42);
    c.fillStyle = "#9b2a22";
    c.fillText("IJA 10D →", 392, 152);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _CreateMeterDialTexture() {
    const canvas = document.createElement("canvas");
    canvas.width = 256;
    canvas.height = 256;
    const c = canvas.getContext("2d");

    c.fillStyle = "#dfd4b8";
    c.fillRect(0, 0, 256, 256);

    // 表盘外环
    c.strokeStyle = "#22201c";
    c.lineWidth = 10;
    c.beginPath();
    c.arc(128, 128, 118, 0, Math.PI * 2);
    c.stroke();

    // 刻度弧线（-135° 到 -45°）
    c.lineWidth = 3;
    c.beginPath();
    c.arc(128, 154, 86, Math.PI * 1.15, Math.PI * 1.85);
    c.stroke();

    for (let i = 0; i <= 10; i += 1) {
      const a = Math.PI * (1.15 + 0.70 * (i / 10));
      const r0 = i % 2 === 0 ? 70 : 76;
      const r1 = 88;
      c.strokeStyle = i >= 8 ? "#9e291d" : "#22201c";
      c.lineWidth = i % 2 === 0 ? 3.2 : 2;
      c.beginPath();
      c.moveTo(128 + Math.cos(a) * r0, 154 + Math.sin(a) * r0);
      c.lineTo(128 + Math.cos(a) * r1, 154 + Math.sin(a) * r1);
      c.stroke();
    }

    c.fillStyle = "#22201c";
    c.font = "bold 20px monospace";
    c.textAlign = "center";
    c.fillText("0", 54, 120);
    c.fillText("50", 128, 62);
    c.fillStyle = "#9e291d";
    c.fillText("100", 202, 120);
    c.fillStyle = "#2b261f";
    c.font = "bold 22px monospace";
    c.fillText("mA", 128, 198);
    c.font = "14px monospace";
    c.fillText("CW TX", 128, 220);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    return tex;
  }

  _BuildDynamicTelegraphStation() {
    const root = new THREE.Group();
    root.name = "TelegraphStationDynamic";
    this.dynamicRoot = root;

    // 共用材质
    const woodBaseMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgKeyWoodBase", color: 0x3f2416, roughness: 0.72, metalness: 0.05,
    }));
    const brassMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgBrass", color: 0xc99c43, roughness: 0.34, metalness: 0.86,
    }));
    const copperMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgCopper", color: 0xb86636, roughness: 0.38, metalness: 0.84,
    }));
    const bakeliteMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgBakelite", color: 0x1a1715, roughness: 0.28, metalness: 0.14,
    }));
    const radioSteelMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgRadioSteel", color: 0x3b4036, roughness: 0.62, metalness: 0.45,
    }));
    const radioPanelMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgRadioPanel", color: 0x252824, roughness: 0.52, metalness: 0.52,
    }));
    const wireMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgBraidedWire", color: 0x2a241d, roughness: 0.88, metalness: 0.08,
    }));

    // =========================================================================
    // 1. 1930s 黄铜直键电键（TELEGRAPH_ANCHORS.key）
    // =========================================================================
    const kPos = TELEGRAPH_ANCHORS.key;
    const keyGroup = new THREE.Group();
    keyGroup.name = "BrassTelegraphKey";
    keyGroup.position.set(kPos.x, kPos.y, kPos.z);
    keyGroup.rotation.y = -0.06;

    // 红木底座 + 四角铜钉
    const baseMesh = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.125, 0.022, 0.195)), woodBaseMat);
    baseMesh.position.set(0, 0.011, 0);
    baseMesh.castShadow = baseMesh.receiveShadow = true;
    keyGroup.add(baseMesh);

    const screwGeo = this._TrackGeo(new THREE.CylinderGeometry(0.005, 0.005, 0.006, 8));
    for (const [sx, sz] of [[-0.048, -0.080], [0.048, -0.080], [-0.048, 0.080], [0.048, 0.080]]) {
      const s = new THREE.Mesh(screwGeo, brassMat);
      s.position.set(sx, 0.024, sz);
      keyGroup.add(s);
    }

    // 中央支座双柱 + 下触点铜砧 + 后弹簧
    const bridgeL = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.014, 0.036, 0.024)), brassMat);
    bridgeL.position.set(-0.026, 0.040, -0.008);
    const bridgeR = bridgeL.clone();
    bridgeR.position.x = 0.026;
    const axle = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.0045, 0.0045, 0.064, 10)), brassMat);
    axle.rotation.z = Math.PI * 0.5;
    axle.position.set(0, 0.050, -0.008);

    const lowerAnvil = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.009, 0.011, 0.016, 12)), copperMat);
    lowerAnvil.position.set(0, 0.030, 0.030);

    const rearPost = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.007, 0.008, 0.028, 10)), brassMat);
    rearPost.position.set(0, 0.036, -0.062);

    const springCoil = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.022, 10)), copperMat);
    springCoil.position.set(0, 0.034, -0.038);

    // 两侧黄铜接线柱
    for (const bx of [-0.042, 0.042]) {
      const post = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.007, 0.007, 0.024, 10)), brassMat);
      post.position.set(bx, 0.034, -0.072);
      keyGroup.add(post);
    }

    keyGroup.add(bridgeL, bridgeR, axle, lowerAnvil, rearPost, springCoil);

    // 可动黄铜压杆与电木圆钮（绕支点轴转动）
    const leverPivot = new THREE.Group();
    leverPivot.name = "TelegraphKeyLeverPivot";
    leverPivot.position.set(0, 0.050, -0.008);
    this.keyLeverPivot = leverPivot;

    const leverBar = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.016, 0.011, 0.146)), brassMat);
    leverBar.position.set(0, 0, 0.010);
    leverBar.castShadow = true;

    const upperContact = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.005, 0.005, 0.014, 10)), copperMat);
    upperContact.position.set(0, -0.008, 0.038);

    const rearAdjScrew = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.006, 0.006, 0.024, 10)), brassMat);
    rearAdjScrew.position.set(0, 0.012, -0.054);

    // 电木圆钮（玩家手指直接按压处）
    const knobSkirt = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.027, 0.028, 0.005, 20)), bakeliteMat);
    knobSkirt.position.set(0, 0.009, 0.078);
    const knobTop = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.019, 0.022, 0.014, 20)), bakeliteMat);
    knobTop.position.set(0, 0.017, 0.078);
    knobTop.castShadow = true;
    const knobCenterScrew = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.004, 0.004, 0.003, 10)), brassMat);
    knobCenterScrew.position.set(0, 0.025, 0.078);

    leverPivot.add(leverBar, upperContact, rearAdjScrew, knobSkirt, knobTop, knobCenterScrew);
    keyGroup.add(leverPivot);

    // 触点电弧微火花（闭合通电时发亮）
    const keySparkMat = this._TrackMat(new THREE.MeshBasicMaterial({
      name: "TgKeySpark",
      color: 0xa6e7ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }));
    this.keySparkMat = keySparkMat;
    const keySpark = new THREE.Mesh(this._TrackGeo(new THREE.OctahedronGeometry(0.012, 0)), keySparkMat);
    keySpark.position.set(0, 0.038, 0.030);
    keySpark.visible = false;
    this.keySpark = keySpark;
    keyGroup.add(keySpark);

    root.add(keyGroup);

    // =========================================================================
    // 2. 1930s 十五瓦野战收发报机（TELEGRAPH_ANCHORS.radio）
    // =========================================================================
    const rPos = TELEGRAPH_ANCHORS.radio;
    const radioGroup = new THREE.Group();
    radioGroup.name = "FieldRadioTransceiver";
    radioGroup.position.set(rPos.x, rPos.y, rPos.z);
    radioGroup.rotation.y = 0.03;

    const chassis = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.48, 0.27, 0.24)), radioSteelMat);
    chassis.position.set(0, 0.135, 0);
    chassis.castShadow = chassis.receiveShadow = true;
    radioGroup.add(chassis);

    const faceplate = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.45, 0.24, 0.012)), radioPanelMat);
    faceplate.position.set(0, 0.135, 0.122);
    radioGroup.add(faceplate);

    // 左右金属提手
    for (const hx of [-0.246, 0.246]) {
      const handle = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.014, 0.11, 0.03)), brassMat);
      handle.position.set(hx, 0.14, 0);
      radioGroup.add(handle);
    }

    // 实跳模拟毫安表（面板右半部）
    const meterDialTex = this._CreateMeterDialTexture();
    this.ownedTextures.push(meterDialTex);
    const meterDialMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgMeterDial", map: meterDialTex, roughness: 0.35, metalness: 0.08,
    }));
    const meterRim = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.056, 0.058, 0.016, 24)), bakeliteMat);
    meterRim.rotation.x = Math.PI * 0.5;
    meterRim.position.set(0.12, 0.165, 0.130);
    radioGroup.add(meterRim);

    const meterFace = new THREE.Mesh(this._TrackGeo(new THREE.CircleGeometry(0.049, 24)), meterDialMat);
    meterFace.position.set(0.12, 0.165, 0.139);
    radioGroup.add(meterFace);

    const needlePivot = new THREE.Group();
    needlePivot.position.set(0.12, 0.153, 0.141);
    const needleMat = this._TrackMat(new THREE.MeshBasicMaterial({ name: "TgMeterNeedle", color: 0xb8241c }));
    const needleMesh = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.0032, 0.042, 0.002)), needleMat);
    needleMesh.position.set(0, 0.019, 0);
    needlePivot.add(needleMesh);
    needlePivot.rotation.z = 0.62;
    this.meterNeedlePivot = needlePivot;
    radioGroup.add(needlePivot);

    // 电木调谐大旋钮 + 频率微调旋钮
    const bigDial = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.036, 0.040, 0.024, 20)), bakeliteMat);
    bigDial.rotation.x = Math.PI * 0.5;
    bigDial.position.set(-0.115, 0.145, 0.136);
    const dialPointer = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.005, 0.028, 0.006)), brassMat);
    dialPointer.position.set(-0.115, 0.158, 0.149);
    const smallDial = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.020, 0.022, 0.020, 16)), bakeliteMat);
    smallDial.rotation.x = Math.PI * 0.5;
    smallDial.position.set(-0.015, 0.088, 0.134);
    const toggleSwitch = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.004, 0.004, 0.026, 8)), brassMat);
    toggleSwitch.rotation.x = Math.PI * 0.35;
    toggleSwitch.position.set(0.115, 0.072, 0.134);
    radioGroup.add(bigDial, dialPointer, smallDial, toggleSwitch);

    // 3 支外置可见发光真空电子管（装在机箱顶前部镂空防护栏内，通电发暖橘光，断线瞬间变暗）
    const bayBase = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.21, 0.016, 0.072)), radioPanelMat);
    bayBase.position.set(-0.085, 0.278, 0.052);
    radioGroup.add(bayBase);
    const guardBar = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.21, 0.006, 0.006)), brassMat);
    guardBar.position.set(-0.085, 0.342, 0.085);
    radioGroup.add(guardBar);

    this.tubeMats = [];
    for (let i = 0; i < 3; i += 1) {
      const tMat = this._TrackMat(new THREE.MeshStandardMaterial({
        name: `TgVacuumTube${i}`,
        color: 0x452616,
        emissive: new THREE.Color(0xff7e24),
        emissiveIntensity: 3.2,
        roughness: 0.18,
        metalness: 0.08,
      }));
      this.tubeMats.push(tMat);
      const tx = -0.145 + i * 0.060;
      const socket = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.017, 0.018, 0.016, 12)), bakeliteMat);
      socket.position.set(tx, 0.292, 0.052);
      const tube = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.013, 0.015, 0.058, 14)), tMat);
      tube.position.set(tx, 0.326, 0.052);
      const dome = new THREE.Mesh(this._TrackGeo(new THREE.SphereGeometry(0.013, 12, 8)), tMat);
      dome.position.set(tx, 0.355, 0.052);
      radioGroup.add(socket, tube, dome);
    }

    // 面板通电指示灯珠与黄铜铭牌框
    const nameplate = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.095, 0.026, 0.006)), brassMat);
    nameplate.position.set(-0.115, 0.215, 0.130);
    radioGroup.add(nameplate);

    const statusLampMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgStatusLamp",
      color: 0x382012,
      emissive: new THREE.Color(0xff9f38),
      emissiveIntensity: 3.2,
      roughness: 0.2,
    }));
    this.statusLampMat = statusLampMat;
    const statusLamp = new THREE.Mesh(this._TrackGeo(new THREE.SphereGeometry(0.009, 10, 8)), statusLampMat);
    statusLamp.position.set(0.01, 0.175, 0.130);
    radioGroup.add(statusLamp);

    // 天线瓷瓶立柱（斜伸向北窗外）
    const antBase = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.012, 0.016, 0.04, 10)), copperMat);
    antBase.position.set(0.18, 0.29, -0.05);
    const antRod = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.003, 0.004, 0.65, 8)), brassMat);
    antRod.position.set(0.18, 0.59, -0.10);
    antRod.rotation.x = -0.16;
    radioGroup.add(antBase, antRod);

    root.add(radioGroup);

    // =========================================================================
    // 3. 桌面左侧可松脱电源/天线接头与编织导线（TELEGRAPH_ANCHORS.connector）
    // =========================================================================
    const cPos = TELEGRAPH_ANCHORS.connector;
    const connGroup = new THREE.Group();
    connGroup.name = "RadioWireConnector";
    connGroup.position.set(cPos.x, cPos.y, cPos.z);
    connGroup.rotation.y = 0.22;

    const juncBox = new THREE.Mesh(this._TrackGeo(new THREE.BoxGeometry(0.088, 0.046, 0.092)), bakeliteMat);
    juncBox.position.set(0, 0.023, 0);
    juncBox.castShadow = true;
    const socketBarrel = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.015, 0.016, 0.028, 14)), brassMat);
    socketBarrel.rotation.z = Math.PI * 0.5;
    socketBarrel.position.set(0.050, 0.025, 0);
    connGroup.add(juncBox, socketBarrel);

    // 可拔出/歪斜的黄铜插头（炮击断线时弹脱打火，长按 F/R 顺滑推回插紧）
    const plugPivot = new THREE.Group();
    plugPivot.name = "LooseConnectorPlug";
    plugPivot.position.set(0.062, 0.025, 0);
    const plugPin = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.0085, 0.0085, 0.032, 12)), copperMat);
    plugPin.rotation.z = Math.PI * 0.5;
    plugPin.position.set(-0.008, 0, 0);
    const plugBody = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.016, 0.014, 0.048, 14)), bakeliteMat);
    plugBody.rotation.z = Math.PI * 0.5;
    plugBody.position.set(0.026, 0, 0);
    const plugCollar = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.017, 0.017, 0.012, 14)), brassMat);
    plugCollar.rotation.z = Math.PI * 0.5;
    plugCollar.position.set(0.006, 0, 0);
    plugPivot.add(plugPin, plugBody, plugCollar);
    this.plugPivot = plugPivot;
    connGroup.add(plugPivot);

    // 断线电火花珠
    const plugSparkMat = this._TrackMat(new THREE.MeshBasicMaterial({
      name: "TgPlugSpark",
      color: 0xffe484,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    }));
    this.plugSparkMat = plugSparkMat;
    const plugSpark = new THREE.Mesh(this._TrackGeo(new THREE.OctahedronGeometry(0.020, 0)), plugSparkMat);
    plugSpark.position.set(0.072, 0.032, 0.004);
    plugSpark.visible = false;
    this.plugSpark = plugSpark;
    connGroup.add(plugSpark);

    root.add(connGroup);

    // 连接电台到接头、电台到电键的编织导线（静态管线）
    const MakeWire = (pts) => {
      const curve = new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
      const mesh = new THREE.Mesh(this._TrackGeo(new THREE.TubeGeometry(curve, 14, 0.0048, 6, false)), wireMat);
      root.add(mesh);
    };
    MakeWire([
      [cPos.x + 0.09, cPos.y + 0.022, cPos.z - 0.01],
      [rPos.x - 0.34, rPos.y + 0.014, rPos.z + 0.09],
      [rPos.x - 0.24, rPos.y + 0.045, rPos.z + 0.04],
    ]);
    MakeWire([
      [kPos.x - 0.04, kPos.y + 0.030, kPos.z - 0.08],
      [kPos.x - 0.08, kPos.y + 0.010, kPos.z - 0.24],
      [rPos.x + 0.05, rPos.y + 0.028, rPos.z + 0.11],
    ]);

    // =========================================================================
    // 4. 桌案动态 3D 报码纸（CanvasTexture 随发报进度逐行勾画显影）
    // =========================================================================
    const pCanvas = document.createElement("canvas");
    pCanvas.width = 512;
    pCanvas.height = 640;
    this.paperCanvas = pCanvas;
    this.paperCtx = pCanvas.getContext("2d");
    const pTex = new THREE.CanvasTexture(pCanvas);
    pTex.colorSpace = THREE.SRGBColorSpace;
    pTex.anisotropy = 4;
    this.paperTex = pTex;
    this.ownedTextures.push(pTex);

    const deskPaperMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgDeskPaperLive",
      map: pTex,
      roughness: 0.90,
      metalness: 0.0,
    }));
    const pPos = TELEGRAPH_ANCHORS.paper;
    const paperMesh = new THREE.Mesh(this._TrackGeo(new THREE.PlaneGeometry(0.28, 0.35)), deskPaperMat);
    paperMesh.rotation.x = -Math.PI * 0.5;
    paperMesh.rotation.z = 0.07;
    paperMesh.position.set(pPos.x, pPos.y, pPos.z);
    paperMesh.receiveShadow = true;
    root.add(paperMesh);

    // =========================================================================
    // 5. 桌右煤油马灯（温暖灯焰，配 LightRig.AddFire 簇光照明桌面）
    // =========================================================================
    const lPos = TELEGRAPH_ANCHORS.lamp;
    const lampGroup = new THREE.Group();
    lampGroup.name = "DeskKeroseneLamp";
    lampGroup.position.set(lPos.x, lPos.y, lPos.z);

    const lampBase = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.068, 0.078, 0.055, 16)), brassMat);
    lampBase.position.set(0, 0.028, 0);
    lampBase.castShadow = true;
    const lampCollar = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.036, 0.056, 0.030, 14)), copperMat);
    lampCollar.position.set(0, 0.068, 0);
    const glassMat = this._TrackMat(new THREE.MeshStandardMaterial({
      name: "TgLampGlass",
      color: 0xffe8c2,
      emissive: new THREE.Color(0xff9c38),
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.42,
      roughness: 0.16,
      depthWrite: false,
    }));
    const chimney = new THREE.Mesh(this._TrackGeo(new THREE.CylinderGeometry(0.038, 0.044, 0.15, 16, 1, true)), glassMat);
    chimney.position.set(0, 0.155, 0);
    const cap = new THREE.Mesh(this._TrackGeo(new THREE.ConeGeometry(0.058, 0.035, 14)), brassMat);
    cap.position.set(0, 0.245, 0);

    const flameMat = this._TrackMat(new THREE.MeshBasicMaterial({
      name: "TgLampFlame", color: 0xffd27a,
    }));
    this.lampFlameMat = flameMat;
    const flame = new THREE.Mesh(this._TrackGeo(new THREE.ConeGeometry(0.013, 0.042, 10)), flameMat);
    flame.position.set(0, 0.125, 0);
    this.lampFlameMesh = flame;

    lampGroup.add(lampBase, lampCollar, chimney, cap, flame);
    root.add(lampGroup);

    this.scene.add(root);
    this.RedrawDeskPaper(null);
  }

  /** 将当前电报报段与勾选状态绘制到 3D 桌案报码纸上（仅在状态签名变化时重绘）。 */
  RedrawDeskPaper(view) {
    if (!this.paperCtx || !this.paperTex) return;
    const sig = view
      ? `${view.preset}|${view.completedSegments}|${view.groupIndex}|${view.symbolIndex}|${view.phase}`
      : "empty";
    if (sig === this.paperSignature) return;
    this.paperSignature = sig;

    const c = this.paperCtx;
    const w = this.paperCanvas.width;
    const h = this.paperCanvas.height;

    // 泛黄宣纸底色
    c.fillStyle = "#dfd2b2";
    c.fillRect(0, 0, w, h);

    // 民国电报纸红格线
    c.strokeStyle = "rgba(155, 58, 42, 0.42)";
    c.lineWidth = 2;
    c.strokeRect(22, 24, w - 44, h - 48);
    c.beginPath();
    c.moveTo(22, 108); c.lineTo(w - 22, 108);
    c.stroke();

    c.lineWidth = 1;
    for (let y = 178; y < h - 40; y += 72) {
      c.beginPath(); c.moveTo(22, y); c.lineTo(w - 22, y); c.stroke();
    }

    // 报头（数据来自 Data_TelegraphRange.WANG_TELEGRAM_META）
    c.fillStyle = "#7a241b";
    c.font = "bold 20px serif";
    c.textAlign = "center";
    c.fillText(WANG_TELEGRAM_META.headerTitle, w * 0.5, 56, w - 60);
    c.fillStyle = "#3a2e23";
    c.font = "16px serif";
    c.fillText(WANG_TELEGRAM_META.toLine, w * 0.5, 88, w - 60);

    // 各报段四位电码与铅笔勾画进度
    const segs = view?.segments || [];
    c.textAlign = "left";
    segs.forEach((seg, idx) => {
      const yBase = 148 + idx * 72;
      if (seg.active) {
        c.fillStyle = "rgba(218, 174, 84, 0.28)";
        c.fillRect(26, yBase - 32, w - 52, 66);
      }
      // 四位码号
      c.fillStyle = seg.done ? "#4f463a" : seg.active ? "#7e1f16" : "#5a4f42";
      c.font = "bold 17px monospace";
      c.fillText(seg.displayCode, 38, yBase - 6);

      // 对应电文汉字（已发浓墨，当前朱墨高亮，未发淡铅笔稿）
      c.fillStyle = seg.done ? "#1c1814" : seg.active ? "#5c1a12" : "rgba(44,36,28,0.44)";
      c.font = seg.active ? "bold 25px serif" : "24px serif";
      c.fillText(seg.phrase, 38, yBase + 24, w - 110);

      // 铅笔勾选勾号
      if (seg.done) {
        c.strokeStyle = "#8f2119";
        c.lineWidth = 4;
        c.beginPath();
        c.moveTo(w - 68, yBase + 4);
        c.lineTo(w - 56, yBase + 16);
        c.lineTo(w - 36, yBase - 12);
        c.stroke();
      }
    });

    // 底部发报日韵与前两封备注索引
    c.fillStyle = "rgba(70,56,42,0.75)";
    c.font = "13px monospace";
    c.fillText(`REF: ${TELEGRAPH_EARLIER_DRAFTS.length} SENT · 1938-03`, 34, h - 34);
    this.paperTex.needsUpdate = true;
  }

  /**
   * 复用游戏正式第一人称蒙皮骨骼双臂（FpsArmRig）：
   *   · 右手悬停并直接按压黄铜电键圆钮；
   *   · 左手轻按桌案报码纸，并在断线重连时伸向左侧电源接头推紧插头。
   */
  AttachTelegraphArmRig(actorFactory, library = this.library) {
    if (this.armRig) return true;
    const assets = actorFactory?.riggedAssets;
    const armAsset = assets?.fpsHanYangRepaired || assets?.fpsHanYang || assets?.fpsArms;
    if (!armAsset) return false;

    const anchor = new THREE.Group();
    anchor.name = "TelegraphFpsArmAnchor";
    anchor.visible = false;

    const targetRight = new THREE.Object3D();
    targetRight.name = "TelegraphRightKeyHand";
    const targetLeft = new THREE.Object3D();
    targetLeft.name = "TelegraphLeftSupportHand";

    // 右手掌心向下、指尖朝电台方向（-Z），自然搭在黄铜电键圆钮上
    const rFwd = new THREE.Vector3(-0.08, -0.34, -0.94).normalize();
    const rDorsal = new THREE.Vector3(0.18, 0.94, -0.28).normalize();
    targetRight.quaternion.copy(FrameQuaternion(rFwd, rDorsal));
    targetRight.position.set(0.16, -0.24, -0.50);

    // 左手掌心向下压在报码纸边缘
    const lFwd = new THREE.Vector3(0.22, -0.28, -0.93).normalize();
    const lDorsal = new THREE.Vector3(-0.18, 0.95, -0.24).normalize();
    targetLeft.quaternion.copy(FrameQuaternion(lFwd, lDorsal));
    targetLeft.position.set(-0.22, -0.26, -0.48);

    anchor.add(targetRight, targetLeft);
    this.scene.add(anchor);

    const rig = new FpsArmRig(armAsset, library);
    rig.Attach(anchor, targetRight, targetLeft, targetRight, targetLeft, [], null);
    rig.SetContactWeight("r", 0);
    rig.SetContactWeight("l", 0);
    rig.operationPose.r = { shape: "telegraphKeyReady" };
    rig.operationPose.l = { shape: "telegraphLeftPaper" };
    rig.videoBody = {
      shoulders: { right: [0.22, -0.34, 0.02], left: [-0.24, -0.36, 0.02] },
      elbowPoles: { right: [0.38, -0.74, 0.14], left: [-0.38, -0.76, 0.14] },
    };
    rig.root.traverse((obj) => { if (obj.isMesh) obj.frustumCulled = false; });
    MarkForegroundPrepass(rig.root);
    rig.Update(1 / 60);

    this.armAnchor = anchor;
    this.armRig = rig;
    this.armTargetRight = targetRight;
    this.armTargetLeft = targetLeft;
    return true;
  }

  /**
   * 每帧更新三维电键压下、毫安表跳动、电子管发光、接头松脱打火、煤油灯焰与第一人称双臂。
   */
  UpdateStationVisuals(dt, {
    time = 0,
    seated = false,
    camera = null,
    keyDown = false,
    powered = true,
    broken = false,
    reconnectHolding = false,
    reconnectProgress = 0,
    shellShake = 0,
    view = null,
  } = {}) {
    const step = Math.min(Math.max(dt || 0, 0), 0.1);

    // 1. 黄铜电键压杆（物理杠杆下压 + 回弹）
    const targetDepress = keyDown ? 1 : 0;
    this.visualDepress += (targetDepress - this.visualDepress) * Math.min(1, step * 34);
    if (this.keyLeverPivot) {
      this.keyLeverPivot.rotation.x = this.visualDepress * TELEGRAPH_TIMING.keyTravelRad;
    }

    // 2. 触点电弧微火花（只在通电且闭合瞬间闪出）
    if (keyDown && powered && !broken) {
      this.visualSparkFlash = 0.65 + 0.35 * Math.sin(time * 58);
    } else {
      this.visualSparkFlash = Math.max(0, this.visualSparkFlash - step * 14);
    }
    if (this.keySpark && this.keySparkMat) {
      const showSpark = this.visualSparkFlash > 0.05;
      this.keySpark.visible = showSpark;
      this.keySparkMat.opacity = this.visualSparkFlash * 0.9;
      if (showSpark) {
        const sc = 0.75 + 0.55 * Math.abs(Math.sin(time * 73));
        this.keySpark.scale.setScalar(sc);
      }
    }

    // 3. 15W 电台电子管与通电指示灯（断线迅速暗下，接通暖起）
    const targetGlow = broken ? 0.04 : (powered ? 1.0 : 0.25);
    this.visualTubeGlow += (targetGlow - this.visualTubeGlow) * Math.min(1, step * (broken ? 9 : 3.2));
    const tubePulse = 1 + 0.05 * Math.sin(time * 9.5) + (keyDown && !broken ? 0.22 : 0);
    for (let i = 0; i < this.tubeMats.length; i += 1) {
      this.tubeMats[i].emissiveIntensity = this.visualTubeGlow * 2.2 * tubePulse;
    }
    if (this.statusLampMat) {
      this.statusLampMat.emissive.setHex(broken ? 0x6b1e14 : 0xffa63f);
      this.statusLampMat.emissiveIntensity = broken ? (0.35 + 0.35 * Math.sin(time * 12)) : (2.6 * this.visualTubeGlow);
    }

    // 4. 毫安表指针实跳（发码时指针打到 ~85 mA，断线归零）
    const targetMeter = broken ? 0 : (keyDown ? TELEGRAPH_TIMING.meterKickTarget : 0.12 * this.visualTubeGlow);
    this.visualMeter += (targetMeter - this.visualMeter) * Math.min(1, step * (keyDown ? 26 : 11));
    if (this.meterNeedlePivot) {
      const jitter = keyDown && !broken ? Math.sin(time * 47) * 0.025 : 0;
      this.meterNeedlePivot.rotation.z = 0.68 - (this.visualMeter + jitter) * 1.32;
    }

    // 5. 左侧电源接头松脱位移与电火花
    if (this.plugPivot) {
      const looseness = broken ? (1 - Clamp01(reconnectProgress)) : 0;
      const shakeOff = broken && reconnectHolding ? Math.sin(time * 38) * 0.0025 : 0;
      this.plugPivot.position.set(
        0.062 + looseness * 0.068 + shakeOff,
        0.025 + looseness * 0.010,
        looseness * 0.022,
      );
      this.plugPivot.rotation.set(looseness * 0.18, -looseness * 0.34, -looseness * 0.24);
    }
    if (this.plugSpark && this.plugSparkMat) {
      const crackle = broken ? (Math.sin(time * 29) * Math.sin(time * 17) > 0.32 ? 1 : 0) : 0;
      this.plugSpark.visible = crackle > 0;
      if (crackle > 0) {
        this.plugSparkMat.opacity = 0.85;
        this.plugSpark.scale.setScalar(0.7 + 0.7 * Math.abs(Math.cos(time * 53)));
      }
    }

    // 6. 煤油马灯火焰随炮击气浪晃动
    if (this.lampFlameMesh) {
      const sway = Math.sin(time * 8.4) * 0.05 + shellShake * Math.sin(time * 31) * 0.35;
      this.lampFlameMesh.rotation.z = sway;
      this.lampFlameMesh.scale.set(1, 0.92 + 0.14 * Math.sin(time * 13.7) + shellShake * 0.25, 1);
    }

    // 7. 重绘 3D 桌案报码纸
    if (view) this.RedrawDeskPaper(view);
  }

  /**
   * 在 ApplyCamera 写入最新相机矩阵后调用：同步第一人称真实蒙皮双臂
   * （右手搭在黄铜电键圆钮上随按压下沉，左手压住桌案报码纸并在断线重连时伸向左侧接头）。
   */
  UpdateArmRig(camera, {
    seated = false,
    keyDown = false,
    broken = false,
    reconnectHolding = false,
    reconnectProgress = 0,
    dt = 1 / 60,
  } = {}) {
    if (!this.armAnchor || !this.armRig) return;
    const showArms = !!seated && !!camera;
    this.armAnchor.visible = showArms;
    if (!showArms) return;

    camera.updateMatrixWorld(false);
    this.armAnchor.position.copy(camera.position);
    this.armAnchor.quaternion.copy(camera.quaternion);
    this.armAnchor.updateMatrixWorld(true);

    // 相机局部直控：右掌紧贴黄铜键钮正上方，按下时整掌与指尖顺势下沉 1.8 cm
    const depress = this.visualDepress;
    this.armTargetRight.position.set(
      0.138 - depress * 0.004,
      -0.192 - depress * 0.018,
      -0.525 + depress * 0.006,
    );

    // 左手平时收在桌左报码纸旁；断线时主动前移，长按重接时伸手握住左侧插头往里推紧
    const reachPlug = broken && reconnectHolding ? 1 : (broken ? 0.45 : 0);
    const pushIn = broken && reconnectHolding ? reconnectProgress * 0.045 : 0;
    this.armTargetLeft.position.set(
      THREE.MathUtils.lerp(-0.22, -0.26 + pushIn, reachPlug),
      THREE.MathUtils.lerp(-0.23, -0.17, reachPlug),
      THREE.MathUtils.lerp(-0.48, -0.54, reachPlug),
    );

    this.armRig.operationPose.r = { shape: keyDown ? "telegraphKeyDown" : "telegraphKeyReady" };
    this.armRig.operationPose.l = { shape: broken && reconnectHolding ? "telegraphLeftPlug" : "telegraphLeftPaper" };
    this.armRig.Update(dt || 1 / 60);
  }

  Dispose() {
    if (this.armRig) {
      this.armRig.Dispose();
      this.armRig = null;
    }
    if (this.armAnchor) {
      this.scene.remove(this.armAnchor);
      this.armAnchor = null;
    }
    if (this.dynamicRoot) {
      this.scene.remove(this.dynamicRoot);
      this.dynamicRoot = null;
    }
    for (const geo of this.ownedGeometries) geo.dispose();
    this.ownedGeometries.length = 0;
    for (const mat of this.ownedDynamicMats) mat.dispose();
    this.ownedDynamicMats.length = 0;
    this.tubeMats.length = 0;
    this.keyLeverPivot = null;
    this.keySpark = null;
    this.meterNeedlePivot = null;
    this.plugPivot = null;
    this.plugSpark = null;
    this.paperCanvas = null;
    this.paperCtx = null;
    this.paperTex = null;
    super.Dispose();
  }
}

export default TelegraphRangeField;
