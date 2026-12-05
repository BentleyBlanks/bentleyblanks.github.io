// 八九式重掷弹筒攻防测试场插件（按需懒加载，场景来自 Scenes/TestType89Mortar/Scene_TestType89Mortar.json）。
import { TYPE89_MORTAR_RANGE_PHASE } from "./Data_Type89MortarRange.mjs";
import { Type89MortarField } from "./Script_Type89MortarField.mjs";
import { Type89MortarRange } from "./Script_Type89MortarRange.mjs";
import { AttachSceneAsset } from "./Script_SceneAssetLoader.mjs";
import { SandboxInstance } from "./Script_SandboxPluginKit.mjs";

export function CreatePlugin() {
  return {
    phase: AttachSceneAsset(TYPE89_MORTAR_RANGE_PHASE, "TestType89Mortar"),
    World: Type89MortarField,
    Create: (h) => {
      const runtime = new Type89MortarRange({
        battlefield: h.battlefield,
        combat: h.combat,
        player: h.player,
        ai: h.ai,
        hud: h.hud,
        vfx: h.vfx,
        audio: h.audio,
        camera: h.camera,
        state: h.state,
        actorFactory: h.actorFactory,
        library: h.library,
        CanUse: h.CanUse,
        Focus: h.Focus,
        SetViewmodelHidden: h.SetViewmodelHidden,
      });
      return SandboxInstance(runtime, {
        debugName: "Type89Mortar",
        updateSlot: "afterCombat",
        CapturesInput: () => runtime.CapturesInput(),
        ApplyCamera: (camera) => runtime.ApplyCamera(camera),
        OnKey: (detail) => runtime.OnKey(detail),
        ActionPrompts: () => runtime.ActionPrompts(),
        UpdatePanel: () => runtime.UpdatePanel(),
        api: runtime.api,
      });
    },
  };
}
