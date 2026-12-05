// 村庄破坏测试场纯数据（?destruction=1）：纯 JSON 可序列化，零 three / 零函数。
import { RANGE_PHASE } from "./Data_Range.mjs";

export const DESTRUCTION_RANGE_ID = "DestructionRange";
export const DESTRUCTION_SPAWN = Object.freeze({ x: 4200, z: 4236, ry: 0 });

/** 测试场演示的四档剧情保护策略（直接映射 UE5 GameplayTags）。 */
export const DESTRUCTION_RANGE_POLICIES = Object.freeze({
  defaultPolicy: "full",
  byBuildingId: Object.freeze({
    EastCourtyard: "full",
    WestFarmhouse: "full",
    StreetBarricade: "full",
    NorthTemple: Object.freeze({ policy: "lockUntilSignal", unlockSignal: "StealthDone" }),
    SouthShelter: "indestructible",
  }),
});

/** 左侧面板可一键向准心呼叫的火力清单。 */
export const DESTRUCTION_ORDNANCE = Object.freeze([
  Object.freeze({ id: "Shell50", kind: "launcher", radiusM: 4.5, damage: 118 }),
  Object.freeze({ id: "Shell57", kind: "shell", radiusM: 5.5, damage: 185 }),
  Object.freeze({ id: "Shell82", kind: "shell", radiusM: 6.6, damage: 220 }),
  Object.freeze({ id: "Shell105", kind: "shell", radiusM: 9.2, damage: 360 }),
  Object.freeze({ id: "Bomb50kg", kind: "shell", radiusM: 12.2, damage: 560 }),
]);

/** 村落齐射覆盖点（东院与西院各落 3 发 82mm 迫击炮，直接演示双院连锁塌房）。 */
export const DESTRUCTION_BARRAGE_TARGETS = Object.freeze([
  Object.freeze({ x: 4212.5, z: 4203.0, explosiveId: "Shell82", delayS: 0.25 }),
  Object.freeze({ x: 4207.4, z: 4200.4, explosiveId: "Shell82", delayS: 0.75 }),
  Object.freeze({ x: 4217.8, z: 4200.4, explosiveId: "Shell82", delayS: 1.25 }),
  Object.freeze({ x: 4187.4, z: 4203.0, explosiveId: "Shell82", delayS: 1.75 }),
  Object.freeze({ x: 4182.6, z: 4200.5, explosiveId: "Shell82", delayS: 2.25 }),
  Object.freeze({ x: 4192.2, z: 4200.5, explosiveId: "Shell82", delayS: 2.75 }),
]);

/** 演示用院内守军与院外包抄友军（验证破墙后掩体降级 + 局部导航刷新穿洞）。 */
export const DESTRUCTION_AI_SQUAD = Object.freeze({
  defenders: Object.freeze([
    Object.freeze({ x: 4210.2, z: 4212.5, goalX: 4210.2, goalZ: 4212.5, note: "东院南墙后守兵" }),
    Object.freeze({ x: 4214.5, z: 4200.4, goalX: 4214.5, goalZ: 4200.4, note: "东院正房内守兵（塌房可压杀）" }),
    Object.freeze({ x: 4186.0, z: 4212.5, goalX: 4186.0, goalZ: 4212.5, note: "西院夯土墙后守兵" }),
    Object.freeze({ x: 4188.0, z: 4200.5, goalX: 4188.0, goalZ: 4200.5, note: "西院正房内守兵" }),
  ]),
  flankers: Object.freeze([
    Object.freeze({ x: 4204.0, z: 4220.0, goalX: 4212.0, goalZ: 4207.0, note: "东院外穿洞包抄友军" }),
    Object.freeze({ x: 4195.8, z: 4220.0, goalX: 4187.0, goalZ: 4207.0, note: "西院外穿洞包抄友军" }),
  ]),
});

export const DESTRUCTION_RANGE_PHASE = Object.freeze({
  ...RANGE_PHASE,
  id: DESTRUCTION_RANGE_ID,
  sandboxKey: "destruction",
  glyph: "破",
  date: "村庄破坏",
  label: "村庄破坏测试场",
  place: "鲁南双院 · 分层破坏 · 塌房 · AI 穿洞",
  story: DESTRUCTION_RANGE_ID,
  sky: "testSceneDay",
  ambience: "overcast",
  cameraFar: 380,
  ambientAircraft: false,
  bounds: Object.freeze({ minX: 4140, maxX: 4260, minZ: 4140, maxZ: 4260 }),
  spawn: DESTRUCTION_SPAWN,
  zones: Object.freeze([
    Object.freeze({ id: "DestructionTest", name: "村庄破坏测试场", x: 4200, z: 4210, radius: 8 }),
  ]),
  objectives: Object.freeze(["实机试炸青砖四合院与夯土农舍，观察局部破口、承重塌房、天光透入与 AI 穿洞"]),
  brief: Object.freeze([]),
  loadoutOverride: Object.freeze({
    primary: "HanYang",
    secondary: null,
    melee: "Dadao",
    throwables: Object.freeze({ Grenade: 24, GrenadeBundle: 12 }),
    spareClips: 20,
  }),
});
