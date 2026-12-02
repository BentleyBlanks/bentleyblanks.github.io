# 何有田原造型 V6

白盒、动作预览和正片沿用何有田的原造型 V6。在 Blender 中按拆件图重建上下眼睑的自由缘、角膜曲面、闭口唇峰和唇缝。鼻孔边缘局部细分后沿鼻底平面内收。上唇、下唇和唇颏沟的前后关系由口部相对深度图约束，尺寸沿用原骨架。帽冠和帽檐局部整形。用同一头部图集分别烘干皮、眼球湿润层和唇纹。旧棉布图集保留原衣版细节，以独立棉斜纹样片重建织纹，补入口袋、门襟的线迹与衣边磨损。头发以实体帽缘和耳部边界为准。后颈补片的几何、UV、骨架与蒙皮权重来自已通过的 NeckFix。

## 重建

源工程存放在 C:/Users/Bentl/OneDrive/AI/Models/Blender/Taierzhuang1938/HeYoutianReference_20261201。该目录的 `Inputs` 保留内置 imagegen 生成的旧棉斜纹样片和原造型光头拆件图。同目录的 `Depth_HeYoutianMouth_Imagegen.png` 是由光头拆件口部裁图生成的相对深度参考。导出器对齐口角和闭口线，结合绑定模型校准纵深。运行时报告记录三张输入图的 SHA-256。

在独占工作树中启动 BlenderMCP，执行以下命令。Python 使用 NumPy、SciPy 和 Pillow。

```powershell
node scripts/Script_BlenderMcp.mjs start --task HeYoutian
python Taierzhuang1938/_import/Script_BakeHeYoutian.py --install
node Taierzhuang1938/_import/Script_HairGroomBuild.mjs Game_HeYoutian
python Taierzhuang1938/_import/Script_BakeCampaignAppearances.py
node scripts/Script_BlenderMcp.mjs stop
```

`--install` 将贴图打包进 `Scene_HeYoutianReferenceV6.blend`，并写出原生 GLB 和资产报告。发布规则给颜色、法线和粗糙度分别保留 4096、4096、2048 的边长。底色和法线使用 4K 高质量 WebP，粗糙度使用 2K KTX2 ETC1S。单个发布 GLB 约 12.0 MiB。开场实例遵循 EncounterPlay 的角色贴图 2048 上限，动作预览可检查原始 4K 发布图集。

## 验收

角膜可见面采用从下睑到上睑的连续列网格，角膜边缘与眼睑分别使用自身法线。唇部深度根据闭口线注册到口部裁图，并向人中与唇颏沟平滑过渡。同尺度比较 4,992 个唇红表面采样点，相对这张校准参考的均方根偏差约 0.07 毫米。

浏览器以同机位、同灯光加载改前线上 GLB 与改后发布压缩 GLB，拍正、侧、背、面部和布料。正面和低机位面部单独关闭毛发。穿衣动作验收覆盖 10 条现有动作、每条 41 帧，包含开场打盹、掀木、低姿转头、蹲转卧及跑步。65 根骨骼、逆绑定矩阵与原有 48,700 个顶点的关节索引和权重逐字节对照。新增面部顶点从周围皮肤插值绑定。50 对后颈重叠采样点的相对距离与线上基线一致，551 对颈部和服装 UV 分边的取样中无可测分离。

验收入口包括 `Script_XBotCharactersTest.mjs`、`Script_CharacterModelTest.mjs`、`Script_HairGroomTest.mjs`。改前后图片和逐帧日志留在本地。
