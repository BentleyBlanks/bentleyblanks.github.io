# 冬瓜「风尘与战损」

## 外观制作

模型从冬瓜战损 V8 的服装、头部、手脚和草鞋网格开始。Blender 中收了下颌和鼻唇附近的体积，修整胸袋下的尖面，并在袖口和衣摆补出立体断线。

- 帽与衣服使用蓝灰色棉布，两上两下的斜纹各自沿裁片走向。修补布、针脚、磨白纱线和细尘分别进入底色、法线与粗糙度。细尘集中在折棱、缝线和破边。
- 各眼使用闭合的独立眼球曲面，眼皮开口随几何轮廓调整。虹膜、瞳孔和眼白用独立 UV 区，角膜有实际的凸起和较低的粗糙度。两眼跟随头骨。上下唇雕出闭合缝与体积，鼻翼内侧各有独立凹陷。
- 擦痕沿网格表面定位。基色、干痂粗糙度、凹槽和薄边的起伏分别进入三个 PBR 通道。

「三视图」「拆件图」的风尘与战损版用于比对造型、材料和磨损位置。材质脚本的位图输入包括旧网格自身的切线法线以及两张无人物特征的材质小样。布料样片和皮肤毛孔样片由第一级内置 imagegen 生成，使用时提取微观纹理。输入文件和哈希记录在 [Data_Donggua.json](../Model/Character/Data_Donggua.json)。

## 绑定与接入

沿用冬瓜的 1.835 米帽顶高度、65 根 X Bot 骨骼和 0.8833 胯高比。Blender 将旧骨架权重转移到战损网格，并对腰腹、胯部和大腿交界重新分配权重。UV 接缝的重合顶点共享权重，衣摆断线跟随各自根部蒙皮。

游戏头发按新版头部和软军帽重烘，为冬瓜保留独立的发际和帽下裁剪。

游戏由 [Data_XBotCharacters.mjs](../Data_XBotCharacters.mjs) 将冬瓜身份映射为专属网格。游戏源 GLB 内嵌三张 4096 × 4096 图集。Pages 的底色和切线法线保留 4K，粗糙度使用 2K。三张发布贴图走既有 GPU 压缩管线。

## 源工程与重建

制作源工程位于 OneDrive 的 Blender 目录下，路径是 Taierzhuang1938/DongguaReference_20261201/Scene_DongguaFabricAndFace.blend。该目录的 Inputs 保存棉布与皮肤小样，Rebuild 保存带骨架与材质的导出源。

从独占 worktree 根目录运行以下命令。第一条从已导出的制作源重建游戏 GLB。需要从战损 V8 和原绑定完整复建时运行带 --prepare 的命令。完整复建使用本机 Blender 与带 NumPy、Pillow、SciPy 的 Python。

~~~powershell
node Taierzhuang1938/_import/Script_BuildDonggua.mjs
node Taierzhuang1938/_import/Script_BuildDonggua.mjs --prepare
node Taierzhuang1938/_import/Script_HairGroomBuild.mjs Game_Donggua
node Taierzhuang1938/Script_TestRunner.mjs --only=XBotCharactersTest,DongguaCharacterBrowserTest --fail-fast
~~~

## 验收

场景和动作预览器使用同一游戏 GLB。回归覆盖 14 个动作，每个采样 41 帧，包含蹲起、蹲姿转身、卧倒、坐姿和冬瓜的开场表演。检查包括两个闭合独立的眼球网格、头骨权重、共享骨架和逆绑定、腰部边长比例、UV 接缝间距、头帽刚性、实际角色映射及内嵌贴图大小。蹲转卧倒的腰部最大边长比从 3.91 倍降到 1.80 倍，腰部重合顶点在采样中没有错开。分段的布料、皮肤、伤痕实拍以及游戏截图保存在本地忽略目录。

## 史实与创作

冬瓜的脸型、灰色旧军服、补丁、软军帽、绑腿与草鞋按参考设计，属于本作创作外观。骨架和动作适配属于游戏表现。该创作外观已在角色原版接入时同步到 Notion 对照表和游戏资料馆。
