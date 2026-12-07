// 王铭章绝笔电报发报测试场插件（按需懒加载，场景来自 Scenes/TestTelegraph/Scene_TestTelegraph.json）。
import { TELEGRAPH_RANGE_PHASE } from "./Data_TelegraphRange.mjs";
import { TelegraphRangeField } from "./Script_TelegraphRangeField.mjs";
import { TelegraphRange } from "./Script_TelegraphRange.mjs";
import { AttachSceneAsset } from "./Script_SceneAssetLoader.mjs";
import { SandboxInstance } from "./Script_SandboxPluginKit.mjs";

export function CreatePlugin() {
  return {
    phase: AttachSceneAsset(TELEGRAPH_RANGE_PHASE, "TestTelegraph"),
    World: TelegraphRangeField,
    Create: (h) => {
      const runtime = new TelegraphRange({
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
        ctx: h.ctx,
        CanUse: h.CanUse,
        Focus: h.Focus,
        SetViewmodelHidden: h.SetViewmodelHidden,
      });
      return SandboxInstance(runtime, {
        debugName: "TelegraphRange",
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
