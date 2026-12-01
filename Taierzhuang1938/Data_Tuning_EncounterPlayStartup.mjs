// Encounter Play keeps game quality; only unrelated startup work is excluded.
export const ENCOUNTER_PLAY_STARTUP = {
  weaponsOnly:false,
  minimalCharacterRig:true,
  craterDebris:true,
  pbrSets:["Steel","WoodStock","GrenadePbr","DadaoPbr","Ground","GroundRubble","CraterScorched","Type89Armor","Type89Track",
    "HandcartWood","WoodCrate","LugouqiaoType11AmmoBox","LugouqiaoType11Body","LugouqiaoType11BodyAlt","LugouqiaoType11Fore"],
  // Procedural recipes only used by legacy town chapters or unrequested fallback weapons.
  skipBakeRecipes:["WoodDoor","ShopDoorPbr","StoneWellOriginal","StoneMillOriginal","LugouqiaoOfficerSword"],
  // Scene BGM is on-demand and remains available; legacy music/voice packs are not used.
  // 2026-12-01: the ambience pack (beds + amb.* event samples, ~1.2 MB, loaded in parallel after unlock)
  // is used again — the opening timeline and stages 01–03 run the first-level far-battle beds
  // (Data_FirstLevelMissionBattleSound.OPENING_AMBIENCE_PRESETS). With it off the whole opening had no background.
  audio:{voice:false,ambience:true,music:false},
  shaderSubmitBatch:32,
  // Linked materials can share a draw. Full post frames per two meshes dominate loading.
  shaderDrawBatch:64,
  meshRevealBatch:2048,
  // Warm draws need the real formats and quality, while pixel count can stay small.
  warmupHeight:144,
  // Fallback texture cap when raw authoring GLBs are loaded without Library/
  // or published strict-rule builds (compiled cast models follow Data_PublishPathRules).
  castTextureMaxSize:2048,
  settleFrames:4,
  settleDt:1/60,
  idleCacheMs:120000,
  editorIdleCacheMs:600000,
  maxLoadMs:120000,
};
