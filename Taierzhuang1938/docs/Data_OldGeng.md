# 老耿风尘与战损外观

角色参考是 `07_老耿/三视图/风尘与战损` 的 Weathered V3 正、侧、背视图，以及同级拆件图中的光头、衣服、左手、左脚和独立 V1 灰发参考。服装、人物外观与污痕属于本作创作外观，骨架、蒙皮与动作适配属于游戏表现。

## 资产与接入

- `Model/Character/Model_OldGeng.glb` 使用老耿已有的风尘 V5 裸网格。Blender 中按游戏绑姿修整手指、草鞋、衣身厚度、下颌和领口，并保留裁口与旧针脚。粗布的经纬组织、纤维、褶脊磨白和浮尘分别进入底色、法线与粗糙度，素材来自老耿的衣料拆件与随源工程保存的粗布样片。
- 正面按 Weathered V3 光头拆件标定眼头、眼尾、上下睑缘、唇缘和闭合线，并用侧视图核对凸度。在 Blender 中重建眼球外露曲面、包覆它的睑缘、上唇、下唇和嘴角，过渡网格与原脸边界相接。无贴图灰模验收后，以三块独立 UV 区将个人参考配准到这些曲面，鼻腔沿原件连续网格移动孔缘，内部依据实际深度着色。正、侧、斜下方深度图与灰模保存在源工程的 Review。眼睑包覆和上下唇体使用深度引导的截面尺寸，贴图在灰模核对完成后恢复。标定点见 `_import/Data_OldGengFace.json`。
- 绑定源是原有 V10 游戏骨架。头顶高 1.8092 米，胯高比 0.9478，继续通过 65 根 X Bot 骨骼与 `ClipForCharacter` 使用共有动作。领口和上身分别平滑分配权重，裤装、腰带、衣摆和袖口继承相邻身体的过渡。
- `Hair/Data_HairStyles.json` 记录游戏头皮、耳廓和唇须定位。发束从新头的连通表面取根，发卡和须卡用已有 Head 和局部蒙皮跟随。角色列表为模型和随模型重烘的发束登记版本。
- 待机、持枪、行走等共有动作沿用动作库。四条老耿专用动作重新逐帧烘焙贴地曲线，只改胯部位移轨。接触数据及哈希见 `Animation/OldGeng/Data_OldGengContacts.json`。
- `oldGeng` 及剧情身份 `geng` 共用外观。动作预览为 `AdvancedTools/Tool_MixamoAnimationPreview.html?who=oldGeng`。第一关 06–10 中的 `Geng` 单位沿用这个登记。
- 发布保留 4096 像素的底色和法线，采用高质量 WebP。粗糙度采用带 mipmap 的 2048 像素 KTX2 ETC1S。材质、面数、绑定和源文件哈希见 `Model/Character/Data_OldGeng.json`。

## 重建与验证

从独占工作树执行。源工程位于 `C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/OldGeng/WeatheredReference_20261201/Model_OldGengWeathered.blend`。完整重建读取 OneDrive 的 V10 绑骨件、风尘 V5 裸网格与源工程下的 `Inputs/Texture_OldGengHempRelief.png`，使用 Blender、Python、NumPy、SciPy、OpenCV 和 Pillow。直接重建使用同目录 `Rebuild/Source_OldGengWeatheredRigged.glb`，也可显式传入已准备的 GLB 路径。输入移位时可用 `OLD_GENG_AUTHORING`、`OLD_GENG_REFERENCES`、`OLD_GENG_BIND_DONOR`、`OLD_GENG_WEATHERED_BODY`、`OLD_GENG_WEAVE` 或 `OLD_GENG_PORTRAIT`。

```powershell
node Taierzhuang1938/_import/Script_BuildOldGeng.mjs --prepare
node Taierzhuang1938/Script_TestRunner.mjs --only=XBotCharactersTest,OldGengCharacterBrowserTest,ModelFacingTest,HairGroomTest
```

浏览器测试抽查 12 条共有和专用动作，并在 06–10 的已编排人物和正式试玩里检查实际模型。领口、腰部与腕口使用蒙皮边长的变化衡量局部拉伸，发束与枪分别在 Head 和持枪手局部坐标检查跟随。将发布副本中的老耿 GLB 传给 `Script_OldGengCharacterBrowserTest.mjs --published-model=<GLB>` 可复测压缩材质与正式渲染。三视图、无发须五官近景、布料近照和动作截图保存在源工程同级的 `Review`，源工程与截图留在本地。
