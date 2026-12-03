# 妮儿游戏模型

## 2026-12-04 原身体、Tripo 换头与颈根修正

新头采用用户提供的 `tripo_convert_0f570e0f-6012-4087-93c2-4a48dd13220b.glb`。身体取自换头前线上 `Model_Nier_Publish369a577d77b2ef4ca751c1be.glb` 对应的 Git 源模型，提交 `5a3658740`。身体顶点、法线、UV、三角面、蒙皮和原三张图完整保留。衣身、补丁裤、鞋、手和领口沿用该版，1.288729 米身高及 65 骨绑定沿用原角色。

头部单独使用 Tripo 原有拓扑、UV 和材质文件，通过整体缩放和平移定位。只在 1.102 米以下适配颈根与原领口，在衣领下面收窄颈根，使用原 Head、Neck、Spine2 三骨逐渐过渡。GLB 中两个图元共用原骨架，分开使用两套贴图。发布版头部底色为 4096² ETC1S，法线为 2048² UASTC，金属度和粗糙度为 2048² ETC1S。原身体沿用原发布编码规则。毛发用新头皮重新贴合，贴地专用动作沿用原身体重新核验。源文件和保留数据的哈希见 [Data_Nier.json](../Model/Character/Data_Nier.json)。

Blender 源工程在 `C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/Nier/TripoHeadOriginalBody_20261203/Scene_NierTripoHead.blend`，材质打包在工程内。同机位对照、压缩模型及验收记录位于同目录的 `QA/`。

~~~powershell
$source = 'C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/Nier/TripoHeadOriginalBody_20261203'
$head = "$source/Inputs/tripo_convert_0f570e0f-6012-4087-93c2-4a48dd13220b.glb"
python Taierzhuang1938/_import/Script_BuildNierTripoHead.py "$source/Baseline/Model_Nier.glb" $head
node Taierzhuang1938/_import/Script_BakeNierContacts.mjs
node Taierzhuang1938/_import/Script_HairGroomBuild.mjs Game_Nier
node Taierzhuang1938/Script_TestRunner.mjs --only=XBotCharactersTest,NierCharacterBrowserTest,NierBraidBrowserTest,NierEncounterBrowserTest,HairGroomTest
~~~

## 历史版本 2026-12-02 风尘与战损对标

对照使用妮儿本人的 Weathered V7 正、侧、背三视图和 Weathered V2 头、手、脚、衣身拆件。改前运行时基线为 Pages 提交 `6e0ff44db` 实际加载的 `Model_Nier_Publishc97ac02cdab6bc4f98ce7e8a.glb`，发型同服取得。基线发布版与该提交的 Git 源版网格、骨架及蒙皮一致。

裤口下移约 24 毫米，棉衣下摆随原轮廓略微放低，侧缘和衣褶修顺。分别校准双眼、唇线和鼻孔的近景投影，在网格上塑造眼睑、唇峰和鼻翼，在粗糙度与法线上表现眼球、下眼睑、唇纹和鼻孔边缘。身高仍为 1.288729 米，手脚保持原有尺寸。按实尺度烘焙棉布样片的经纬，制作补丁针脚、撕口纤维、皮肤灰土和布鞋磨损。运行时仍为一张网格、一个物理材质、65 骨。发布时底色和法线保留 4096²，粗糙度为 2048²，三张图均按 BC7 KTX2 编码。

额边碎发和两鬓散发沿 V7 重梳。长辫从约 20 厘米增至约 28 厘米，每束使用编股方向受光，继续沿头、颈、上背和下背蒙皮。领口权重逐渐转向颈与上背，腰部在后衣片中线改善从骨盆到脊柱的过渡。妮儿专用贴地轨重新按模型求解。

眼口采用专门的面部拓扑。两只封闭眼球有曲面角膜区、虹膜环和瞳孔环，分别嵌在上下眼睑后方。上、下唇分别建面，在闭合口裂汇合。V2 正面拆件确定眼角、睑缘、唇峰及嘴角，侧视参考和原头模约束前后深度。源工程保留原始绑定网格、修形笼以及最终蒙皮网格。眼球和嘴唇的反光强度取自粗糙度贴图的 Alpha 通道。

侧脸沿 V7 全身三视图的原始像素坐标配准，采用拼接工程的 0.92 毫米／像素比例和第 1744 行地面基准。根据可见眉骨、鼻梁、鼻底、唇缘和颏点拟合深度，沿下颌底部另取截面校正颏颈转折。冠顶、颈根和身体保留原尺寸。V2 的眼口纹理随重建表面移动，V7 的可见面颊、耳部颜色平滑接入。前额被碎发遮住的部分采用平滑过渡。

### 重建 2026-12-02 原身体基线

从提交 `6e0ff44db` 取出 `Taierzhuang1938/Model/Character/Model_Nier.glb` 作为基线。项目的尺寸、绑定、参考图和棉布样片 SHA-256 记录于 [Data_Nier.json](../Model/Character/Data_Nier.json)。Blender 源工程为 `C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/Nier/ReferenceMatch20261201/Scene_NierWeathered.blend`，棉布样片及提示词在同目录的 `Inputs/`。需要 Blender、Node.js，以及 Python 的 NumPy、SciPy、Pillow、OpenCV。

```powershell
$source = 'C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/Nier/ReferenceMatch20261201'
$refs = 'C:/Users/Bentl/OneDrive/Sync/饮河/FPS/角色/Tripo/08_妮儿'
node scripts/Script_BlenderMcp.mjs start "$source/Scene_NierWeathered.blend" --task NierReference
$sculpt = (Resolve-Path Taierzhuang1938/_blender/Nier/Script_SculptNierWeathered.py).Path.Replace('\','/')
node scripts/Script_BlenderMcp.mjs exec --code "import runpy; from pathlib import Path; runpy.run_path(r'$sculpt')['Prepare'](Path(r'$source/Baseline/Model_Nier.glb'), Path(r'$source/Bake'))"
$features = (Resolve-Path Taierzhuang1938/_blender/Nier/Script_ModelNierFeatures.py).Path.Replace('\','/')
node scripts/Script_BlenderMcp.mjs exec --code "import runpy; runpy.run_path(r'$features')['Rebuild'](r'$source/Bake')"
$calibrate = (Resolve-Path Taierzhuang1938/_blender/Nier/Script_CalibrateNierPortrait.py).Path.Replace('\','/')
node scripts/Script_BlenderMcp.mjs exec --code "import runpy; runpy.run_path(r'$calibrate')['Capture'](r'$source/Bake')"
python Taierzhuang1938/_import/Script_BuildNierWeathered.py "$source/Baseline/Model_Nier.glb" "$source/Bake" $refs
node scripts/Script_BlenderMcp.mjs exec --code "import bpy,runpy; from pathlib import Path; runpy.run_path(r'$sculpt')['AttachAtlases'](bpy.data.objects['Nier'],Path(r'$source/Bake')); bpy.ops.wm.save_mainfile(compress=True)"
node Taierzhuang1938/_import/Script_BakeNierContacts.mjs
node Taierzhuang1938/_import/Script_HairGroomBuild.mjs Game_Nier
node Taierzhuang1938/Script_TestRunner.mjs --only=XBotCharactersTest,NierCharacterBrowserTest,NierBraidBrowserTest,NierEncounterBrowserTest,HairGroomTest --fail-fast
node scripts/Script_BlenderMcp.mjs stop
```

### 动作验收

现行动作包括空手待机、环顾、行走、跑步、跪姿、蹲行、跪地检查、坐姿。角色浏览器检查逐组采样 33 帧，并单独核对左右转头；长辫检查同八组的 24 个姿势，另以 30、60、120 FPS 比较发辫起停、转向和回落。第一关正式遭遇入口检查实际模型与材质。制作资料和同机位对照留在上述源工程目录的 `QA/`。

## 历史版本 Dirty V4 游戏接入

采用用户在 `08_妮儿/Dirty` 下载的 `Model_NierDirty_Merged_V4_Bones.glb`，源文件 SHA-256 为 `0a1f7cdd844c8c78d38f807b183a244727ff3b2ebbbbc000e906e7c0b9c121fb`。输入包含55根 Mixamo 关节，Tripo 将模型高度归一化到1米。输入的三张4K PNG与已验收静态V4逐字节一致，`KHR_materials_specular` 的0.5高光系数也完整保留。

`_import/Script_BuildNier.mjs` 复用共用转换器，恢复拼接件的1.288729米高度，生成65骨运行时骨架。骨名、层级和初始朝向对齐 X Bot，关节位置使用妮儿自身比例。动作转换去掉 Hips 以外的位移轨，Hips 位移按0.6542缩放。

头顶和手指的无权重末端骨按自身轮廓重新定位。头顶末端定位到1.2837米，落在头部表面内侧。脸部所在连通网格在1.08米以上收为 Head 权重，1.04至1.08米之间平滑过渡，修正自动权重中的颈部和肩部泄漏。

运行时资产为 `Model/Character/Model_Nier.glb`，约8.89 MB、39,790三角面、单网格、单材质，三张贴图均为4K WebP。输入输出哈希、末端骨位置和权重修复数值写在 `Model/Character/Data_Nier.json`。

V4材质通过标准物理材质加载，颜色、粗糙度与微表面法线均为4K WebP，金属度为0、粗糙度贴图系数为1、高光系数为0.5。现有游戏发型按新头模重新烘焙，头部匹配误差约1.18毫米，发型跟随Head骨。

## 加载与尺寸

`Data_XBotCharacters.mjs` 登记 `nier`，命名角色映射覆盖编辑器的 `Nier` 和旧布局的 `nier`。人物只分配给妮儿身份。

源模型的剃净头供毛发烘焙使用；游戏通过 `Groom_Game_Nier.bin` 显示本人三视图中的额前碎发、耳后束发与背部长辫。头部三档跟随 `Head` 骨，长辫从根到尾逐渐转给 `Neck`、`Spine2`、`Spine1`，待机、转头、走、跑和坐姿均保持在衣背外；脸部保持净面。侧、背参考分别是 Tripo 本人目录的 `Character_Nier_Side_2K_3x4_V6.png` 与 `Character_Nier_Back_2K_3x4_V6.png`；配方与毛发验收见[头发系统](Data_HairSystem.md)。

带 `heightM` 的角色通过现有 ActorFactory 尺寸选项设置实际身高，XBotSkin 按模型高度适配该 Actor，碰撞和显示使用同一尺寸。妮儿在第六段场景中的模型世界缩放为1，Actor 身高为1.288729米。

这类角色的原生行走、跑步播放速率按世界缩放与自身胯高比换算，适配缩短的步幅。

本地动作预览入口为 `AdvancedTools/Tool_MixamoAnimationPreview.html?who=nier`，实际角色检查入口为 `?editor=blockout&level=FirstLevel0610&kf=06-2`。

## 本次验证

`XBotCharactersTest` 检查共同骨架、逆绑定、源模型高度、权重和动作换算。`ModelFacingTest` 从布鞋顶点云复量源朝向为+Z，角色桥接转为-Z。

`NierCharacterBrowserTest` 逐帧检查八组现有动作，共264帧，覆盖空手待机、环顾、行走、跑步、跪姿、蹲行、跪地检查和坐姿。独立转动头骨至正负45度检查下颌刚性，并验证第六段实际妮儿的模型、身高和世界缩放。截图、资源错误和数值只留本地 `tmp/Nier/`。

接触检查发现蹲行最低点约下陷3.4厘米，跪地检查约-0.0厘米，坐姿约6.3厘米。`_import/Script_BakeNierContacts.mjs` 以每秒60帧采样实际蒙皮最低点，通过Hips竖向位移校正跪姿、蹲行、跪地检查和坐姿，生成妮儿专用动作覆盖。其他关节角度和肢体长度沿用原动作。模型与动作输入输出哈希记录在 `Animation/Nier/Data_NierContacts.json`。

浏览器验收直接采样最终覆盖动作，检查最低点下陷小于1厘米。动态图及场景的原生步速另按世界尺寸与自身胯高比校验。

正式场景试玩从06-2切入06-3，实际读取 `Scenes/FirstLevel/Scene_FirstLevel.json`。妮儿保持1.288729米Actor身高和模型世界缩放1，资源与脚本错误均为零。待机和环顾的最低点下陷小于5毫米，四条校正动作的最低点约高于平面2毫米。

运动矢量、全部画质档采样器预算、发布资源及其浏览器核验、打包入口和独立菜单检查通过。合入同期人物与预览工具更新后，共用骨架、朝向、模块图、文字字体、数据来源、资产规范、史实台账和测试登记检查再次通过。静态测试服务为环境编辑器与白盒编辑器提供只读状态响应，保留实际模型、动作与场景资源加载及错误断言。

正常遭遇试玩已检查04a模型加载及08g离车后的真实显示，`NierEncounterBrowserTest` 验证实际妮儿为33,374顶点、39,790三角面、65骨，身高1.288729米、世界缩放1、物理材质高光0.5，并核对粗糙度、法线贴图及高画质着色程序链接。

## 重建历史版本

~~~powershell
node Taierzhuang1938/_import/Script_BuildNier.mjs
node Taierzhuang1938/_import/Script_HairGroomBuild.mjs Game_Nier
node Taierzhuang1938/Script_TestRunner.mjs --only=XBotCharactersTest,NierCharacterBrowserTest,NierEncounterBrowserTest,ModelFacingTest,HairGroomTest --fail-fast
~~~

输入放在其他位置时，把完整 GLB 路径作为重建命令的第一个参数。

## 创作标注

妮儿的脸型、束发长辫、旧棉衣、补丁裤和布鞋按用户参考与生成部件设计，属于本作创作外观。剃净源头、身材、骨架、蒙皮和动作适配属于游戏表现。
