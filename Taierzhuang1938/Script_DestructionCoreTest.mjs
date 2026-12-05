// 纯 Node 门禁：通用可破坏蓝图编译器与 UE5-Chaos 对齐核心状态机验证（毫秒级，零 three / 零 DOM）。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DESTRUCTION_SCHEMA,
  DESTRUCTION_MATERIALS,
  DESTRUCTION_FIELDS,
  DESTRUCTION_POLICIES,
  DESTRUCTION_TUNING,
} from "./Data_Destruction.mjs";
import { CompileDestructionBlueprint } from "./Script_DestructionCompiler.mjs";
import { DestructionCore, FieldFromBlast } from "./Script_DestructionCore.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
let passed = 0;
function Test(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✓ ${name}`);
}

// 构造一栋典型鲁南合院（正房四墙 + 木窗 + 硬山屋顶 + 院墙 + 一栋受阶段锁保护的庙宇）
function MakeSampleVillageBlocks() {
  return [
    // 东院正房（承重砖墙 + 木窗 + 屋顶）
    { id: "EastYard_House1_WallN", x: 0, y: 1.5, z: -2.4, w: 7.2, h: 3.0, d: 0.36, semantic: "structure", group: "村庄/建筑/EastYard" },
    { id: "EastYard_House1_WallS_L", x: -2.2, y: 1.5, z: 2.4, w: 2.8, h: 3.0, d: 0.36, semantic: "plaster", group: "村庄/建筑/EastYard" },
    { id: "EastYard_House1_WallS_R", x: 2.2, y: 1.5, z: 2.4, w: 2.8, h: 3.0, d: 0.36, semantic: "plaster", group: "村庄/建筑/EastYard" },
    { id: "EastYard_House1_WinFrame", x: 0, y: 1.4, z: 2.4, w: 1.2, h: 1.1, d: 0.14, semantic: "timber", group: "村庄/建筑/EastYard" },
    { id: "EastYard_House1_WallW", x: -3.6, y: 1.5, z: 0, w: 0.36, h: 3.0, d: 4.8, semantic: "structure", group: "村庄/建筑/EastYard" },
    { id: "EastYard_House1_WallE", x: 3.6, y: 1.5, z: 0, w: 0.36, h: 3.0, d: 4.8, semantic: "structure", group: "村庄/建筑/EastYard" },
    { id: "EastYard_House1_Roof", x: 0, y: 3.25, z: 0, w: 7.6, h: 0.45, d: 5.2, semantic: "roof", group: "村庄/建筑/EastYard" },
    { id: "EastYard_WallF", x: 0, y: 1.15, z: 8.5, w: 8.4, h: 2.3, d: 0.42, semantic: "plaster", group: "村庄/建筑/EastYard" },
    // 关帝庙（剧情阶段锁，SideGateOpen 后解锁）
    { id: "Temple_WallN", x: 22, y: 1.6, z: 0, w: 6.0, h: 3.2, d: 0.45, semantic: "structure", group: "村庄/建筑/Temple" },
    { id: "Temple_Roof", x: 22, y: 3.4, z: 2.0, w: 6.4, h: 0.45, d: 4.4, semantic: "roof", group: "村庄/建筑/Temple" },
    // 避难洞（绝对不可毁）
    { id: "Shelter_Wall", x: -22, y: 1.2, z: 0, w: 4.0, h: 2.4, d: 0.6, semantic: "structure", group: "村庄/建筑/Shelter" },
    // 空气墙（应被跳过，不进可破坏蓝图）
    { id: "AirWall_Test", x: 0, y: 2.0, z: 12, w: 10, h: 4.0, d: 0.4, tag: "airWall", visual: false },
  ];
}

Test("数据表可完整 JSON 序列化（零函数、对齐 UE5 DataTable/Field/Tag 契约）", () => {
  const packed = JSON.stringify({
    schema: DESTRUCTION_SCHEMA,
    materials: DESTRUCTION_MATERIALS,
    fields: DESTRUCTION_FIELDS,
    policies: DESTRUCTION_POLICIES,
    tuning: DESTRUCTION_TUNING,
  });
  const parsed = JSON.parse(packed);
  assert.equal(parsed.schema, DESTRUCTION_SCHEMA);
  assert.ok(parsed.materials.brick.uePhysicalMaterial);
  assert.ok(parsed.fields.Shell82.ueFieldProfile);
  assert.ok(parsed.policies.lockUntilSignal.ueTag.startsWith("Destruction.Policy."));
});

Test("编译器确定性切分长墙、跳过空气墙并构建承重支撑图", () => {
  const blocks = MakeSampleVillageBlocks();
  const policies = {
    byBuildingId: {
      Temple: { policy: "lockUntilSignal", unlockSignal: "SideGateOpen" },
      Shelter: "indestructible",
    },
  };
  const bpA = CompileDestructionBlueprint({ blocks, policies });
  const bpB = CompileDestructionBlueprint({ blocks, policies });
  assert.deepEqual(bpA, bpB, "同一输入编译结果必须逐字段一致");
  assert.equal(bpA.summary.buildings, 3);
  assert.ok(!bpA.sourceBlockIds.includes("AirWall_Test"), "空气墙不得进入破坏蓝图");

  const east = bpA.buildings.find((b) => b.id === "EastYard");
  assert.ok(east.hasRoof && east.loadBearingWeightTotal > 0, "东院应识别出屋顶与承重墙");
  const yardWallPieces = bpA.pieces.filter((p) => p.sourceBlockId === "EastYard_WallF");
  assert.ok(yardWallPieces.length >= 3, "8.4m 院墙应自动切成至少 3 个标准开间");
  assert.ok(yardWallPieces[0].clusters.some((c) => c.isStub && c.anchored), "墙段应具备底脚锚定残基");
});

Test("武器分级：步枪打碎木窗但不打垮厚砖墙，手雷炸出缺口且默认保底残垣", () => {
  const bp = CompileDestructionBlueprint({ blocks: MakeSampleVillageBlocks() });
  const core = new DestructionCore(bp, { keepStubs: true });

  // 步枪连续打厚砖墙：0 断裂
  for (let i = 0; i < 6; i += 1) {
    const res = core.ApplyBulletHit({ point: [0, 1.5, -2.4], weapon: { kind: "rifle" } });
    assert.equal(res.brokenClusters.length, 0, "步枪不得直接打穿厚砖墙");
  }
  // 步枪打木窗框：2 发内打碎
  const r1 = core.ApplyBulletHit({ point: [0, 1.4, 2.4], weapon: { kind: "rifle" } });
  const r2 = core.ApplyBulletHit({ point: [0, 1.4, 2.4], weapon: { kind: "rifle" } });
  assert.ok(r1.brokenClusters.length + r2.brokenClusters.length > 0, "步枪应能击碎木窗框");

  // 手榴弹炸院墙中部：炸开上部簇，同时保底残基（isStub）完好
  const gRes = core.ApplyField(FieldFromBlast({ x: 0, y: 1.4, z: 8.2 }, 3.8, 95, "grenade", "Grenade"));
  assert.ok(gRes.brokenClusters.length >= 2, "手榴弹应在院墙炸开局部破口");
  assert.ok(gRes.dirtyBounds !== null, "破墙必须产出局部导航脏框");
  const brokenStub = gRes.brokenClusters.find((bc) => core.clusters.get(bc.clusterId)?.spec.isStub);
  assert.equal(brokenStub, undefined, "开启保底残垣时手榴弹不应炸平墙脚残基");
});

Test("承重连通图：承重墙跌破阈值触发 0.58s 预警，随后整栋屋顶连锁坍塌", () => {
  const bp = CompileDestructionBlueprint({ blocks: MakeSampleVillageBlocks() });
  const core = new DestructionCore(bp, { keepStubs: true });

  // 用多发 82mm 迫击炮轰击东院北墙与西/东墙，直到触发塌顶预警
  const shots = [
    [-2.5, 1.8, -2.2],
    [2.5, 1.8, -2.2],
    [-3.4, 1.8, 0.2],
    [3.4, 1.8, 0.2],
    [0, 1.8, 2.2],
  ];
  let warned = false;
  for (const pt of shots) {
    const res = core.ApplyField(FieldFromBlast(pt, 6.2, 220, "shell", "Shell82"));
    if (res.warnings.some((w) => w.buildingId === "EastYard")) { warned = true; break; }
  }
  assert.ok(warned, "承重墙大量损毁后应触发 StructureWarning");
  assert.equal(core.buildings.get("EastYard").state, "warning");

  // 推进 0.3s 仍在预警，未瞬间坍塌
  const mid = core.Step(0.3);
  assert.equal(mid.collapsedBuildings.length, 0);
  assert.equal(core.buildings.get("EastYard").state, "warning");

  // 再推进 0.4s 到达预警终点 → 触发整栋坍塌事件并带压砸范围
  const done = core.Step(0.4);
  assert.equal(done.collapsedBuildings.length, 1);
  assert.equal(done.collapsedBuildings[0].buildingId, "EastYard");
  assert.ok(done.collapsedBuildings[0].crushDamage > 100);
  assert.equal(core.buildings.get("EastYard").state, "collapsed");
});

Test("剧情保护策略（LockUntilSignal / Indestructible）与检查点快照毫秒还原", () => {
  const bp = CompileDestructionBlueprint({
    blocks: MakeSampleVillageBlocks(),
    policies: {
      byBuildingId: {
        Temple: { policy: "lockUntilSignal", unlockSignal: "SideGateOpen" },
        Shelter: "indestructible",
      },
    },
  });
  const core = new DestructionCore(bp);

  // 避难洞被 250kg 航弹直击也毫发无伤
  const sRes = core.ApplyField(FieldFromBlast([-22, 1.2, 0], 15, 850, "shell", "Bomb250kg"));
  assert.equal(sRes.brokenClusters.length, 0, "不可毁避难洞不得受损");

  // 潜行未结束前关帝庙受保护
  const tLock = core.ApplyField(FieldFromBlast([22, 1.6, 0], 6, 220, "shell", "Shell82"));
  assert.equal(tLock.brokenClusters.length, 0, "阶段锁未解锁前关帝庙不得受损");

  // 剧情信号 SideGateOpen 抵达 → 自动解锁可炸
  const unlocked = core.NotifySignal("SideGateOpen");
  assert.deepEqual(unlocked, ["Temple"]);
  const snapBefore = core.Snapshot();

  const tOpen = core.ApplyField(FieldFromBlast([22, 1.6, 0], 6, 220, "shell", "Shell82"));
  assert.ok(tOpen.brokenClusters.length > 0, "信号解锁后关帝庙应正常可破坏");

  // 回滚到解锁前快照 → 破损立刻复原
  const restored = core.Restore(snapBefore);
  assert.ok(restored.restoredPieceIds.length > 0);
  assert.equal(core.Stats().clusters.broken, 0);

  // Reset 清空全部解锁与破损
  core.Reset();
  assert.deepEqual(core.Stats().unlockedSignals, []);
  assert.equal(core.Stats().buildings.intact, 3);
});

Test("真实场景兼容压测：直接编译北沙河单村合并版 Scene_FirstLevelMerged.json", () => {
  const scenePath = path.join(here, "Scenes", "FirstLevelMerged", "Scene_FirstLevelMerged.json");
  if (!fs.existsSync(scenePath)) return;
  const doc = JSON.parse(fs.readFileSync(scenePath, "utf8"));
  const blocks = (doc.objects || [])
    .filter((o) => o.layer !== "backdrop" && o.asset === "Whitebox/Box" && o.size)
    .map((o) => ({
      id: o.id,
      x: o.pos[0],
      y: (o.pos[1] ?? 0) + o.size[1] * 0.5,
      z: o.pos[2],
      w: o.size[0],
      h: o.size[1],
      d: o.size[2],
      ry: ((o.yawDeg || 0) * Math.PI) / 180,
      semantic: (o.material || "").replace(/^Whitebox\//, "").replace(/^./, (c) => c.toLowerCase()),
      tag: o.tag,
      group: o.group,
      solid: o.solid,
      visual: o.visual,
      meta: o.meta,
    }));
  const t0 = performance.now();
  const bp = CompileDestructionBlueprint({ blocks });
  const core = new DestructionCore(bp);
  const compileMs = performance.now() - t0;
  assert.ok(bp.summary.buildings >= 60, `应识别出北沙河数十栋建筑，实得 ${bp.summary.buildings}`);
  assert.ok(bp.summary.roofBuildings >= 40, `应识别出带屋顶承重图的民居，实得 ${bp.summary.roofBuildings}`);
  assert.ok(compileMs < 500, `整村编译应在 500ms 内完成，实测 ${compileMs.toFixed(1)}ms`);

  // 在村中引爆一发 82mm 迫击炮，验证局部空间查询耗时极低
  const b0 = performance.now();
  const sampleRoof = bp.buildings.find((b) => b.hasRoof);
  const cx = (sampleRoof.bounds[0] + sampleRoof.bounds[3]) * 0.5;
  const cz = (sampleRoof.bounds[2] + sampleRoof.bounds[5]) * 0.5;
  const res = core.ApplyField(FieldFromBlast([cx, 1.5, cz], 6.6, 220, "shell", "Shell82"));
  const blastMs = performance.now() - b0;
  assert.ok(res.brokenClusters.length > 0, "实景北沙河民居应被真实炸出破口");
  assert.ok(blastMs < 20, `单次爆炸核心结算应 <20ms，实测 ${blastMs.toFixed(2)}ms`);
  console.log(`    [FirstLevelMerged benchmark] buildings=${bp.summary.buildings} (roof=${bp.summary.roofBuildings}), pieces=${bp.summary.pieces}, clusters=${bp.summary.clusters}, compile=${compileMs.toFixed(1)}ms, blast=${blastMs.toFixed(2)}ms`);
});

console.log(`[destructionCore] 全通过（${passed} 条）`);
