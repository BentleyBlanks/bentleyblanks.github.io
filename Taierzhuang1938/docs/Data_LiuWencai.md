# 刘文财 Battleworn V1 对标

## 造型和运行时契约

全身以角色的「三视图／风尘与战损」Battleworn V1 为准。面部采用同目录角色的 HeadBald Battleworn V2 拆件。造型仍使用旧军服、软帽、绑腿和草鞋。以线上 Dirty V1 的同位姿画面复核下颌、眼睑、眉眼和帽下发际，对齐制服剪影和破损位置。腰腹、领口与颈部的权重按原网格位置重新过渡，面部和帽子随 Head 刚性转动。

Blender 工程保留变形后的网格、标准骨架、局部修补面与压入图集的三张 4K PBR 图。运行时 [Model_LiuWencai.glb](../Model/Character/Model_LiuWencai.glb) 为一套 65 骨 X Bot 蒙皮、一张材质图集，帽顶 1.830 米，胯高比例 0.9495。Pages 发布副本按路径规则发布三张 2K GPU 压缩图。工程保留定稿图中的无字胸签与净面，游戏短发按实测帽沿和双耳位置生成。

活动的五个角色专用覆盖项为爬行、卧姿射击、坐地、倒地和蹲姿瞄准。接触曲线从现有源动作重烘，使用实际蒙皮表面验证手脚支撑、垂直净距与骨长。结果记录在 [接触曲线报告](../Animation/LiuWencai/Data_LiuWencaiContacts.json)。运行时与动作预览共用 [角色配置](../Data_XBotCharacters.mjs)。

## 重建

本地工程目录为 `C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/LiuWencaiReference_20261201`。`LIU_WENCAI_AUTHORING` 可指向另一份同结构的源目录。`Baseline` 保存原绑定 GLB 及其报告，`Inputs` 保存三视图与拆件参考，`Scene_LiuWencaiBattleworn.blend` 是包含贴图的可编辑工程。重建需要 Blender、Python 的 NumPy／SciPy／Pillow 和仓库 Node 依赖。已有本工作区专用 BlenderMCP 实例时可加 `--mcp` 在其中执行。源图与源模型的校验和记录在 [角色资产报告](../Model/Character/Data_LiuWencai.json)。

~~~powershell
node Taierzhuang1938/_import/Script_BuildLiuWencaiReference.mjs
node Taierzhuang1938/Script_TestRunner.mjs --only=XBotCharactersTest,HairGroomTest,LiuWencaiCharacterBrowserTest,LiuWencaiEncounterBrowserTest
~~~

`_import/Script_BuildLiuWencai.mjs` 保留 Dirty V1 的历史重建路径。对标脚本以已保存的标准绑定模型为输入，通过 Blender 重新生成几何和权重，将单独烘焙的颜色、法线和粗糙度打包入模型，随后生成与新模型相符的接触曲线和短发。

## 验收

共享角色门禁核对骨架、绑定姿势、蒙皮归一化和源朝向。浏览器验收覆盖常用动作与五个专用覆盖，逐帧检查脸帽刚性、腰颈重合顶点、低姿态贴地与毛发挂点。遭遇 Play 门禁从正式运行时定位刘文财并核对网格、贴图和截图。带 `--staged-model=<发布编译后的刘文财 GLB>` 时会在本地真实 Play 场景验证 GPU 压缩版本。`--url=https://bentleyblanks.github.io` 用于核对线上版本。这些预览图和日志保留在本机。
