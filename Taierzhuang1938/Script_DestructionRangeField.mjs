// 村庄破坏测试场场地（?destruction=1）：
// 从 Scenes/TestDestruction/Scene_TestDestruction.json 加载可变形平地与外围围墙，
// 并将全部村庄建筑体块交给 Script_DestructionRuntime（InstancedMesh 懒升格 + Rapier 碎片池 + 承重塌房 + 室内天光联动）。
import * as THREE from "three";
import { TestSceneField } from "./Script_TestSceneField.mjs";
import { BuildSink } from "./Script_World.mjs";
import { MakeBox, PlaceGeometry } from "./Script_Geo.mjs";
import { DeriveCoversFromColliders } from "./Script_AiCover.mjs";
import { DestructionRuntime } from "./Script_DestructionRuntime.mjs";
import { SetInteriorVolumes } from "./Script_InteriorSkyOcclusion.mjs";
import { DESTRUCTION_RANGE_POLICIES } from "./Data_DestructionRange.mjs";

/** 为测试场两间有屋顶的民居生成室内天光体积（炸开墙洞或塌顶后实时透亮）。 */
function BuildTestInteriorVolumes(blocks) {
  const volumes = [];
  for (const b of blocks || []) {
    const r = b.room || b.meta?.room;
    if (!r || !r.center || !r.size) continue;
    const cx = r.center[0], cz = r.center[1];
    const hw = r.size[0] * 0.5, h = r.size[1], hd = r.size[2] * 0.5;
    const floorY = r.floorY ?? 0;
    volumes.push({
      id: b.roomId || b.meta?.roomId || b.id,
      min: [cx - hw, floorY - 0.5, cz - hd],
      max: [cx + hw, floorY + h, cz + hd],
      dark: 0.28,
      bounce: 1.0,
      portals: [
        { center: [cx, floorY + 1.1, cz + hd], normal: [0, 0, -1], area: 1.6 },
      ],
    });
  }
  return volumes;
}

export class DestructionRangeField extends TestSceneField {
  constructor(scene, library, options = {}) {
    super(scene, library, {
      defaultSector: "DestructionRange",
      defaultColliderTag: "testFixture",
      defaultRoughness: 0.94,
      ...options,
    });
    this.quality = options.quality || "high";
    this.destruction = null;
    this.cameraFar = 380;
    this.worldLimits = { ...this.bounds, groundLimit: 4500 };
  }

  BuildStructures() {
    const layout = this.layout;
    if (!layout) { super.BuildStructures(); return; }

    // 1) 初始化通用可破坏村庄运行时（自动接管非边界建筑块）
    this.destruction = new DestructionRuntime({
      scene: this.scene,
      battlefield: this,
      blocks: layout.blocks || [],
      policies: DESTRUCTION_RANGE_POLICIES,
      quality: this.quality,
      keepStubs: true,
    });
    const owned = this.destruction.OwnedBlockIds;

    // 2) 未被破坏系统接管的边界/辅助静态体块照常进 BuildSink 合批
    const sink = new BuildSink();
    sink.SetSector(this.defaultSector);
    const materialMap = new Map();
    for (const block of layout.blocks || []) {
      if (owned.has(block.id)) continue;
      sink.SetSector(block.sector || this.defaultSector);
      if (block.visual !== false) {
        const key = this._MaterialKeyForBlock(block, materialMap);
        const tile = block.libraryMaterial ? (block.tileM ?? 1.2) : 1;
        sink.Add(key, PlaceGeometry(MakeBox(block.w, block.h, block.d, tile, block.id), {
          x: block.x, y: block.y, z: block.z, ry: block.ry || 0,
        }));
      }
      if (block.solid !== false) {
        sink.Solid(block.x, block.y, block.z, block.w * 0.5, block.h * 0.5, block.d * 0.5,
          block.tag || this.defaultColliderTag, block.ry || 0, block.surface || null);
      }
    }

    for (const mesh of sink.Flush(this.scene, { Get: (key) => materialMap.get(key) })) {
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.meshes.push(mesh);
    }
    this.colliders.push(...sink.colliders);
    this.covers = DeriveCoversFromColliders(this.colliders, {
      groundAt: (x, z) => this.GroundHeight(x, z),
      existing: [],
    });
    this.BuildCollisionGrid?.();

    // 3) 装载两间正房的室内天光体积（破墙/塌顶后由 DestructionRuntime 实时增亮）
    SetInteriorVolumes(BuildTestInteriorVolumes(layout.blocks));
  }

  Dispose() {
    SetInteriorVolumes(null);
    if (this.destruction) {
      this.destruction.Dispose();
      this.destruction = null;
    }
    super.Dispose();
  }
}
