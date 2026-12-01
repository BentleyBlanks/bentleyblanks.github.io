# 罗班长战损外观

《血战滕县》第一关使用 [罗班长的 X Bot 外观](../Data_XBotCharacters.mjs)。旧战役的 NRA05 身体、步兵动画和说话派生件也使用此套网格及材质。X Bot 的 65 根骨骼、绑定矩阵、骨盆比例及游戏角色编号沿用 V13。

## 造型与重建

V6 的正、侧、背图用于校准军装、帽形、绑腿和草鞋的轮廓。风尘与战损的正面试稿以及衣料、头、手等拆件用于校准颜色、积尘、可见伤痕和补丁。侧背沿用 V6 的轮廓与接缝，参考可见的衣料作连续处理。

归档源工程在 OneDrive 的 `AI/Models/Blender/Taierzhuang1938/LuoBattlewornReference_20261201/Scene_SquadLeaderLuoBattleworn.blend`。同目录的 `Inputs` 保存历史战损 V4 绑定件和改前的游戏 V13 绑定件。源工程内嵌三张 4K 图集，卷边、内侧小臂和共用骨架可直接检查。

- Blender 以历史 V4 的战损衣料和脸型为底，按上线骨架对位。袖口直接从各自不规则布边翻折，原版手指几何和掌部蒙皮与延长的袖内小臂相接。上脸和军帽跟随头骨。
- 图集保留原有缝线、补丁与擦伤，在绑定空间烘焙织纹、毛孔、积尘、袖边针脚及眼睑和虹膜。头发与短须在新头部和帽沿上重新拟合。战役的眼位和唇缝用新网格的实测坐标烘焙。
- 在任务的独占 worktree 安装仓库的 Node 依赖，准备 Python（NumPy、SciPy、Pillow）和 Blender，再运行下方命令。目标 OneDrive 目录可用第一个位置参数指定。`--save-source` 同时重建该目录里的 Blender 工程。

```powershell
node Taierzhuang1938/_import/Script_BuildSquadLeaderLuo.mjs
```

## 验收

[动作验收入口](../Script_SquadLeaderLuoCharacterBrowserTest.mjs) 逐帧检查开场下令、招手和近身动作，以及跪姿、递枪、瞄准、跑动和卧姿。它检查双侧小臂在动作中始终伸入袖口、重合 UV 接缝随同一权重移动、袖边拉伸及头帽刚性，并确认游戏发型挂在头骨上。可传 `--shots=<目录>` 保存本地截图。

`Script_XBotCharactersTest` 检查原绑定和角色表，`Script_CharacterModelTest`、`Script_CharacterSpeechTest` 检查旧战役的身体和说话派生件。发布由 [贴图路径规则](../Data_PublishPathRules.json) 生成 4K 底色、2K 法线和 2K 粗糙度的 BC7 KTX2，游戏与动作预览通过 `ManagedGLTFLoader` 加载。
