// 八九式重掷弹筒攻防测试场世界（?mortar=1）：
// 静态地形、南侧三墙垛阵位、中段地标与北侧地隙土堤来自 Scenes/TestType89Mortar/Scene_TestType89Mortar.json；
// 这里补充：
//   1. 合批阵位木牌与无叶枯柳/枯榆地标剪影（早春鲁南三月枯枝，零额外散 Mesh）；
//   2. 真实的博物馆级 PBR 八九式重掷弹筒（地面缴获摆放件 + 阵位架设/第一人称操作件，带筒顶白色瞄准线与可旋滚花旋钮环）。

import * as THREE from "three";
import { TestSceneField, CreateSignAtlas, AddAtlasSignToSink } from "./Script_TestSceneField.mjs";
import { LoadDocument, InstantiateModel } from "./Script_MeshLoad.mjs";
import { MESHES } from "./Data_Meshes.mjs";
import { MeshUrl } from "./Script_Meshes.mjs";
import { AttachType89LauncherSleeveHorizon } from "./Script_Type89LauncherSleeveHorizon.mjs";
import { PlaceGeometry } from "./Script_Geo.mjs";
import { FpsArmRig } from "./Script_RiggedModel.mjs";
import { FrameQuaternion } from "./Script_FpsAnatomy.mjs";
import { MarkForegroundPrepass } from "./Script_Post.mjs";
import { TYPE89_PICKUP_ANCHOR } from "./Data_Type89MortarRange.mjs";

export class Type89MortarField extends TestSceneField {
  constructor(scene, library, options = {}) {
    super(scene, library, {
      defaultSector: "Type89MortarRange",
      defaultColliderTag: "testFixture",
      defaultRoughness: 0.95,
      ...options,
    });
    this.cameraFar = 420;
    this.worldLimits = { ...this.bounds, groundLimit: 4000 };
    this.launcherDoc = null;
    this.launcherMat = null;
    this.pickupGroup = null;
    this.emplacedGroup = null;
    this.emplacedPivot = null;
    this.emplacedKnob = null;
    this.emplacedMuzzleMarker = null;
    this.thumbRig = null;
    this.thumbArmRig = null;
    this.thumbTargetLeft = null;
    this.thumbTargetRight = null;
    this.thumbTipBone = null;
    this._thumbTipTmp = new THREE.Vector3();
    this.debugMarkers = null;
    this.ownedGeometries = [];
  }

  async PrepareAssets() {
    if (super.PrepareAssets) await super.PrepareAssets();
    const spec = MESHES.Type89Launcher;
    const finish = spec?.pbrSets?.[0];
    const finishPromise = finish && !this.library.baked?.has(finish.name)
      ? this.library.LoadExternalSet(finish.name, finish).catch(() => {})
      : null;
    const [, doc] = await Promise.all([
      finishPromise,
      LoadDocument(MeshUrl("Type89Launcher")).catch(() => null),
    ]);
    this.launcherDoc = doc;
    const authored = this.library.baked?.has("Type89LauncherSteel");
    const baseMat = this.library.Get(authored ? "Type89LauncherSteel" : "Steel",
      authored ? {} : { color: 0x3b4044, roughness: 0.52, metalness: 0.78 });
    this.launcherMat = authored ? AttachType89LauncherSleeveHorizon(baseMat) : baseMat;
  }

  /** 合批构建：阵位提示牌 + 枯柳/枯榆地标剪影 + 沙袋垫垛。 */
  BuildExtraStructures(sink, materialMap) {
    // 1. 阵位木牌（三处可轮换墙垛，单张 Atlas 合批）
    const signMarkers = this.Markers((m) => !!m.meta?.signId);
    if (signMarkers.length) {
      const signs = signMarkers.map((m) => ({ id: m.meta.signId, text: m.meta.text || m.name, sub: "" }));
      const atlas = CreateSignAtlas(signs, {
        cols: 3, tileW: 512, tileH: 128,
        background: "#1b211c", textColor: "#ece4cf", borderColor: "#c99f54",
        titleFont: "bold 46px sans-serif", titleY: 66, insetPx: 2, anisotropy: 4,
      });
      this.ownedTextures.push(atlas.texture);
      const signMat = new THREE.MeshBasicMaterial({
        name: "Type89MortarSigns",
        map: atlas.texture,
        toneMapped: false,
      });
      this.ownedMaterials.set("Type89MortarSigns", signMat);
      materialMap.set("Type89MortarSigns", signMat);
      sink.SetSector("MortarSigns");
      for (const m of signMarkers) {
        const w = m.meta.w || 1.7;
        AddAtlasSignToSink(sink, "Type89MortarSigns", atlas, m.meta.signId,
          m.x, m.y ?? 1.08, m.z, w, w * 128 / 512, 0, m.ry || 0);
      }
    }

    // 2. 早春无叶枯树地标（秃柳孤墙旁 + 塌房旁 + 地隙西端），肉眼 100-150 m 一眼可辨
    const barkMat = this.ColorMaterial("#564a3d", 0.96, 0, "MortarBark");
    const twigMat = this.ColorMaterial("#665647", 0.95, 0, "MortarTwig");
    materialMap.set("MortarBark", barkMat);
    materialMap.set("MortarTwig", twigMat);
    sink.SetSector("MortarLandmarks");
    const AddBareTree = (x, z, height, leanX, leanZ) => {
      const trunk = new THREE.CylinderGeometry(0.16, 0.30, height * 0.58, 7);
      sink.Add("MortarBark", PlaceGeometry(trunk, { x, y: height * 0.29, z, rz: leanX, rx: leanZ }));
      const branches = [
        { ox: -0.9, oy: height * 0.68, oz: 0.3, len: height * 0.44, rz: 0.52, rx: 0.14 },
        { ox: 0.85, oy: height * 0.72, oz: -0.25, len: height * 0.42, rz: -0.48, rx: -0.18 },
        { ox: 0.15, oy: height * 0.78, oz: 0.65, len: height * 0.38, rz: -0.15, rx: 0.44 },
        { ox: -0.3, oy: height * 0.82, oz: -0.55, len: height * 0.34, rz: 0.22, rx: -0.42 },
      ];
      for (const b of branches) {
        const g = new THREE.CylinderGeometry(0.04, 0.11, b.len, 6);
        sink.Add("MortarTwig", PlaceGeometry(g, {
          x: x + b.ox, y: b.oy, z: z + b.oz, rz: b.rz, rx: b.rx,
        }));
      }
    };
    AddBareTree(4577.8, 4602.4, 9.6, 0.06, -0.03);   // 秃柳孤墙主地标
    AddBareTree(4614.5, 4574.5, 8.2, -0.05, 0.04);   // 塌房山墙侧枯树
    AddBareTree(4572.0, 4555.0, 8.8, 0.04, 0.03);    // 地隙西头枯树
    AddBareTree(4638.0, 4560.0, 7.6, -0.06, -0.02);  // 地隙东头枯树

    // 3. 墙垛顶沙袋垫垛（三处阵位）
    const bagMat = this.ColorMaterial("#8f8368", 0.96, 0, "MortarSandbag");
    materialMap.set("MortarSandbag", bagMat);
    sink.SetSector("PlayerLine");
    for (const bx of [4584, 4600, 4616]) {
      for (let i = -2; i <= 2; i += 1) {
        if (i === 0) continue; // 中间留架筒/观察口
        const bag = new THREE.BoxGeometry(0.95, 0.26, 0.52);
        sink.Add("MortarSandbag", PlaceGeometry(bag, { x: bx + i * 1.15, y: 1.41, z: 4687.4 }));
      }
    }

    this._BuildLauncherProps();
  }

  _InstantiateLauncherMesh(scale = 1.48) {
    const holder = new THREE.Group();
    if (this.launcherDoc) {
      const inst = InstantiateModel(this.launcherDoc, {
        materials: { type89LauncherSteel: this.launcherMat, steel: this.launcherMat },
      });
      // 实测节点：muzzle = (0, 0, -0.23)、驻钣在 +Z ≈ +0.183；放至真尺寸（0.61 m）并把驻钣对齐原点
      inst.root.scale.setScalar(scale);
      inst.root.position.set(0, 0, -0.183 * scale);
      holder.add(inst.root);
    } else {
      const barrelGeo = new THREE.CylinderGeometry(0.032, 0.034, 0.56, 12);
      barrelGeo.rotateX(Math.PI * 0.5);
      this.ownedGeometries.push(barrelGeo);
      const mesh = new THREE.Mesh(barrelGeo, this.launcherMat || this.ColorMaterial("#3d4246", 0.55, 0.7));
      mesh.position.z = -0.28;
      mesh.castShadow = true;
      holder.add(mesh);
    }
    // 八九式实物钢筒顶部细白中心瞄准标线（沿 -Z 筒身铺设，用于无小地图对准地标）
    const stripeGeo = new THREE.BoxGeometry(0.005, 0.003, 0.23);
    this.ownedGeometries.push(stripeGeo);
    const stripeMat = this.ColorMaterial("#ece5d1", 0.76, 0, "MortarAimStripe");
    const stripe = new THREE.Mesh(stripeGeo, stripeMat);
    stripe.position.set(0, 0.038, -0.45);
    holder.add(stripe);
    return holder;
  }

  _BuildLauncherProps() {
    // 1. 地面缴获的八九式掷弹筒 + 帆布弹袋（摆在中墙垛木箱旁）
    const pickupAnchor = this.Marker("Pickup_Type89") || TYPE89_PICKUP_ANCHOR;
    const pickup = new THREE.Group();
    pickup.name = "CapturedType89Pickup";
    pickup.position.set(pickupAnchor.x, 0.52, pickupAnchor.z);
    const tube = this._InstantiateLauncherMesh(1.42);
    tube.rotation.set(0.32, 0.52, 0.08);
    pickup.add(tube);

    const pouchGeo = new THREE.BoxGeometry(0.32, 0.18, 0.24);
    this.ownedGeometries.push(pouchGeo);
    const pouch = new THREE.Mesh(pouchGeo, this.ColorMaterial("#6b634b", 0.92, 0, "MortarCanvasPouch"));
    pouch.position.set(0.34, 0.06, 0.06);
    pouch.rotation.y = -0.25;
    pouch.castShadow = true;
    pickup.add(pouch);

    this.scene.add(pickup);
    this.pickupGroup = pickup;

    // 2. 架设/第一人称操作中的八九式掷弹筒（驻钣抵土，筒口 -Z 绕 +X 抬起 +45° 指向前上方）
    const emplaced = new THREE.Group();
    emplaced.name = "EmplacedType89Launcher";
    emplaced.visible = false;

    const pivot = new THREE.Group();
    pivot.rotation.x = Math.PI * 0.25;
    const activeTube = this._InstantiateLauncherMesh(1.48);
    pivot.add(activeTube);

    // 支柱侧细黄铜行程游标环（紧贴支柱滑槽，随滚轮/WS 调距沿 -Z 筒轴前后移动）
    const knobGeo = new THREE.TorusGeometry(0.029, 0.004, 8, 20);
    this.ownedGeometries.push(knobGeo);
    const knobMat = this.ColorMaterial("#c9a255", 0.42, 0.72, "MortarKnobAccent");
    const knob = new THREE.Mesh(knobGeo, knobMat);
    knob.position.set(0, 0.004, -0.22);
    pivot.add(knob);

    const muzzleMarker = new THREE.Object3D();
    muzzleMarker.position.set(0, 0, -0.61);
    pivot.add(muzzleMarker);

    emplaced.add(pivot);
    this.scene.add(emplaced);
    this.emplacedGroup = emplaced;
    this.emplacedPivot = pivot;
    this.emplacedKnob = knob;
    this.emplacedMuzzleMarker = muzzleMarker;

    // 3. 可选调试可视环（仅玩家在左侧面板显式开启「调试透视」时才显示，默认关闭）
    const debugGroup = new THREE.Group();
    debugGroup.name = "MortarDebugOverlay";
    debugGroup.visible = false;
    const ringGeo = new THREE.RingGeometry(0.85, 1.0, 32);
    ringGeo.rotateX(-Math.PI * 0.5);
    this.ownedGeometries.push(ringGeo);
    const aimRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xd9a84e, transparent: true, opacity: 0.72, side: THREE.DoubleSide, depthWrite: false,
    }));
    aimRing.name = "DebugAimRing";
    const bracketRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
      color: 0xd95448, transparent: true, opacity: 0.68, side: THREE.DoubleSide, depthWrite: false,
    }));
    bracketRing.name = "DebugEnemyBracketRing";
    this.ownedMaterials.set("DebugAimRing", aimRing.material);
    this.ownedMaterials.set("DebugEnemyBracketRing", bracketRing.material);
    debugGroup.add(aimRing, bracketRing);
    this.scene.add(debugGroup);
    this.debugMarkers = { group: debugGroup, aimRing, bracketRing };
  }

  /**
   * 复用游戏现成的第一人称蒙皮骨骼手臂（FpsArmRig）做跳眼法手势，不再自造胶囊手。
   * 左手经 2-bone IK 伸至镜头正前方 -0.48 m，四指握拳、大拇指竖直向上；右手自然压出视野外。
   */
  AttachThumbArmRig(actorFactory, library = this.library) {
    if (this.thumbArmRig) return true;
    const assets = actorFactory?.riggedAssets;
    const armAsset = assets?.fpsHanYangRepaired || assets?.fpsHanYang || assets?.fpsArms;
    if (!armAsset) return false;

    const anchor = new THREE.Group();
    anchor.name = "MortarThumbJumpArmAnchor";
    anchor.visible = false;

    const targetRight = new THREE.Object3D();
    targetRight.name = "MortarThumbRightRest";
    targetRight.position.set(0.32, -0.58, -0.14);
    const targetLeft = new THREE.Object3D();
    targetLeft.name = "MortarThumbLeftGoal";
    // 左手掌心朝右、手背朝左、五指沿前向 -Z 握拳，使真实蒙皮大拇指竖直朝上（+Y）
    const handForward = new THREE.Vector3(0.06, 0.08, -1).normalize();
    const handDorsal = new THREE.Vector3(-0.96, 0.24, -0.06).normalize();
    targetLeft.quaternion.copy(FrameQuaternion(handForward, handDorsal));
    targetLeft.position.set(0.02, -0.09, -0.48);

    anchor.add(targetRight, targetLeft);
    this.scene.add(anchor);

    const rig = new FpsArmRig(armAsset, library);
    rig.Attach(anchor, targetRight, targetLeft, targetRight, targetLeft, [], null);
    rig.SetContactWeight("r", 0);
    rig.SetContactWeight("l", 0);
    rig.operationPose.l = { shape: "thumbRange" };
    // 压低肩锚到自然前伸视角，避免小臂穿出镜头底部
    rig.videoBody = {
      shoulders: { right: [0.24, -0.46, -0.06], left: [-0.21, -0.24, -0.04] },
      elbowPoles: { right: [0.35, -0.90, 0.08], left: [-0.36, -0.68, 0.06] },
    };
    MarkForegroundPrepass(rig.root);
    rig.Update(1 / 60);

    // 找真实左手大拇指末节骨骼，用于把拇指左缘精确对准视野中心与 1:10 跳眼位
    let tipBone = null;
    const lFingers = rig.fingerBones?.l || [];
    for (const b of lFingers) {
      if (/finger02$/i.test(b.name)) { tipBone = b; break; }
    }
    if (!tipBone) tipBone = lFingers[2] || lFingers[1] || rig.bones?.l?.hand || null;

    this.thumbRig = anchor;
    this.thumbArmRig = rig;
    this.thumbTargetLeft = targetLeft;
    this.thumbTargetRight = targetRight;
    this.thumbTipBone = tipBone;
    return true;
  }

  /**
   * 同步真实骨骼左手大拇指姿态：
   *   · eyeBlend = 0（右眼对准）→ 拇指左缘精准贴住视野中心 x = 0；
   *   · eyeBlend = 1（切左眼跳测）→ 拇指严格按 1:10 视差向右侧横移 +0.048 m（在 z = -0.48 m 处恒等于 atan(0.1)）。
   */
  UpdateThumbRig(camera, { visible, raiseBlend = 0, eyeBlend = 0, swayT = 0 }) {
    if (!this.thumbRig || !this.thumbArmRig || !this.thumbTargetLeft) return;
    const show = !!visible && raiseBlend > 0.01 && !!camera;
    this.thumbRig.visible = show;
    if (!show) return;
    camera.updateMatrixWorld(false);
    this.thumbRig.position.copy(camera.position);
    this.thumbRig.quaternion.copy(camera.quaternion);
    this.thumbRig.updateMatrixWorld(true);

    const depthM = 0.48;
    const jumpShiftM = depthM * 0.1 * eyeBlend; // 严格 1:10 相似三角形视差
    const dropY = (1 - raiseBlend) * -0.24;
    const breathX = Math.sin(swayT * 1.6) * 0.0005;
    const breathY = Math.cos(swayT * 2.1) * 0.0006;

    // 基准手掌目标位，先解一遍 IK 再按真实拇指指尖骨骼微调，使拇指左缘严格落在 0 / +jumpShiftM
    const basePalmX = 0.024 + jumpShiftM + breathX;
    const basePalmY = -0.072 + dropY + breathY;
    this.thumbTargetLeft.position.set(basePalmX, basePalmY, -depthM);
    this.thumbArmRig.Update(1 / 60);

    if (this.thumbTipBone && raiseBlend > 0.92) {
      this.thumbTipBone.getWorldPosition(this._thumbTipTmp);
      this.thumbRig.worldToLocal(this._thumbTipTmp);
      const desiredTipX = 0.011 + jumpShiftM + breathX; // 拇指中心偏右 1.1 cm → 拇指左缘精准贴在 0 / +jumpShiftM
      const desiredTipY = -0.010 + breathY;
      const dx = THREE.MathUtils.clamp(desiredTipX - this._thumbTipTmp.x, -0.08, 0.08);
      const dy = THREE.MathUtils.clamp(desiredTipY - this._thumbTipTmp.y, -0.08, 0.08);
      this.thumbTargetLeft.position.set(basePalmX + dx, basePalmY + dy, -depthM);
      this.thumbArmRig.Update(1 / 60);
    }
  }

  SetPickupVisible(visible) {
    if (this.pickupGroup) this.pickupGroup.visible = !!visible;
  }

  /** 更新架设中的八九式姿态（位置、朝向、旋钮圈数、发射后坐顿挫）。 */
  UpdateEmplacedPose({ visible, x, y, z, yaw, knobTurns = 0, knobFrac = 0.3, recoil = 0 }) {
    if (!this.emplacedGroup) return;
    this.emplacedGroup.visible = !!visible;
    if (!visible) return;
    this.emplacedGroup.position.set(x, y, z);
    this.emplacedGroup.rotation.y = yaw;
    if (this.emplacedPivot) {
      this.emplacedPivot.rotation.x = Math.PI * 0.25 - recoil * 0.10;
      this.emplacedPivot.position.set(0, -recoil * 0.035, recoil * 0.035);
    }
    if (this.emplacedKnob) {
      this.emplacedKnob.rotation.z = knobTurns * Math.PI * 2;
      this.emplacedKnob.position.z = -0.15 - knobFrac * 0.14;
    }
  }

  /** 取架设筒口世界坐标（用于发射点烟雾与抛物线起点）。 */
  GetEmplacedMuzzleWorld(out = new THREE.Vector3()) {
    if (!this.emplacedMuzzleMarker || !this.emplacedGroup?.visible) return null;
    this.emplacedGroup.updateMatrixWorld(true);
    return this.emplacedMuzzleMarker.getWorldPosition(out);
  }

  /** 更新可选调试圈（默认关闭；只在调试面板打开时显示）。 */
  UpdateDebugOverlay({ show, playerLand = null, enemyBracket = null }) {
    if (!this.debugMarkers) return;
    this.debugMarkers.group.visible = !!show;
    if (!show) return;
    const { aimRing, bracketRing } = this.debugMarkers;
    if (playerLand) {
      aimRing.visible = true;
      aimRing.position.set(playerLand.x, (playerLand.y ?? 0) + 0.12, playerLand.z);
      aimRing.scale.setScalar(5.5);
    } else {
      aimRing.visible = false;
    }
    if (enemyBracket) {
      bracketRing.visible = true;
      bracketRing.position.set(enemyBracket.x, (enemyBracket.y ?? 0) + 0.14, enemyBracket.z);
      bracketRing.scale.setScalar(Math.max(1.8, enemyBracket.radiusM || 5));
    } else {
      bracketRing.visible = false;
    }
  }

  Dispose() {
    if (this.thumbArmRig) {
      this.thumbArmRig.Dispose();
      this.thumbArmRig = null;
    }
    for (const grp of [this.pickupGroup, this.emplacedGroup, this.thumbRig, this.debugMarkers?.group]) {
      if (grp) this.scene.remove(grp);
    }
    for (const geo of this.ownedGeometries) geo.dispose();
    this.ownedGeometries.length = 0;
    this.pickupGroup = null;
    this.emplacedGroup = null;
    this.emplacedPivot = null;
    this.emplacedKnob = null;
    this.emplacedMuzzleMarker = null;
    this.thumbRig = null;
    this.thumbTargetLeft = null;
    this.thumbTargetRight = null;
    this.thumbTipBone = null;
    this.debugMarkers = null;
    super.Dispose();
  }
}

export default Type89MortarField;
