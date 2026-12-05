// 村庄破坏测试场插件（按需懒加载，场景来自 Scenes/TestDestruction/Scene_TestDestruction.json）。
import { DESTRUCTION_RANGE_PHASE } from "./Data_DestructionRange.mjs";
import { DestructionRangeField } from "./Script_DestructionRangeField.mjs";
import { DestructionRange } from "./Script_DestructionRange.mjs";
import { AttachSceneAsset } from "./Script_SceneAssetLoader.mjs";
import { SandboxInstance } from "./Script_SandboxPluginKit.mjs";

export function CreatePlugin() {
  return {
    phase: AttachSceneAsset(DESTRUCTION_RANGE_PHASE, "TestDestruction"),
    World: DestructionRangeField,
    Create: (h) => {
      const runtime = new DestructionRange({
        battlefield: h.battlefield,
        combat: h.combat,
        player: h.player,
        ai: h.ai,
        hud: h.hud,
        vfx: h.vfx,
        audio: h.audio,
        camera: h.camera,
        state: h.state,
        GiveGrenade: h.GiveGrenade,
        Pickup: h.Pickup,
        Refill: h.Refill,
        Focus: h.Focus,
        ctx: h.ctx,
      });
      return SandboxInstance(runtime, {
        updateSlot: "afterCombat",
        debugName: "DestructionRange",
        OnKey: (detail) => runtime.OnKey(detail),
        ActionPrompts: () => runtime.ActionPrompts(),
        UpdatePanel: () => runtime.UpdatePanel(),
        api: runtime.api,
      });
    },
  };
}
