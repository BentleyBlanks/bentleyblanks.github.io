# 九二式重机枪外观复原

游戏内资产为 `Type92Hmg`。枪体依据澳大利亚战争纪念馆侧照重建，配套三脚架照片用于脚架部件形态，后斜档案照用于机匣体积、木柄和使用姿态。CadNav.com 的原游戏资产保留为对照和挂点基准。成品总长 1.156 m，29,544 个三角面，单材质批次。沿用原七个节点的数据、横向占地和脚架落地高度。

| 资料 | 可对照的外观 |
| --- | --- |
| [RELAWM28834.001 枪体](https://www.awm.gov.au/collection/C310665) | 枪身侧面、两段散热片的疏密与粗细、前端侧影。目录称缺少锥形件，侧照末端仍有外凸轮廓。外凸部分的身份待查，游戏据照片保留外观。 |
| [RELAWM28834.002 配套三脚架](https://www.awm.gov.au/collection/C310666) | 馆方说明这件脚架配上条枪体。以照片核对钢制支腿、脚掌与上部支座，游戏保留原脚架支点位置。 |
| [REL/02167 枪体](https://www.awm.gov.au/collection/C235837) 与 [026540 档案照](https://www.awm.gov.au/collection/C10174) | 属于另一件藏品。馆方将其与 1942 年 9 月 7 日在米尔恩湾拍摄的后侧照对应，可对照后部木柄和脚架。黑白照片支持形态，钢色和木质另参照馆藏目录。 |

被遮挡的细节、光泽、木色、磨损和色彩层次为游戏美术复原。以上照片无法确认 1938 年滕县战场出现的具体批次和单件外观。

## 形态拟合与着色

侧面用同一轴向比例叠合馆藏枪体、原成品和新网格。枪体从尾板到端部的可见区域中，原模型重叠率为 73.6%，重建版为 92.5%。这张侧照中的木柄姿态与后斜档案照不同，枪体叠图排除了木柄和三脚架。另用后斜照核对机匣盖、顶部边沿、开口的暗部以及握柄的展开角度。

散热环、前接圈、机匣的连续棱线、分段脚架和脚掌重新建模。机匣和脚架的结合处用可见叉肩与鞍面衔接。三只脚掌以游戏地面为基准落在同一平面。沿用分件发蓝钢、磨亮边和脚架钢的 PBR 配方。第一人称的展示瞄具贴合新外壳，沿用原游戏视线标记。

用单独的脚架馆藏照校准透视和支腿拍摄姿态。只调整投影时，上一版轮廓叠合由 71.1% 升至 71.9%。固定机位和拍摄姿态，再修后支腿、中枢下端铸件、近侧腿管接入脚套的位置、两侧端套和叉肩的透光间隙，整架叠合提升至 80.2%。用原机位复测同一组网格，叠合由 71.1% 升至 76.7%。叠合按轮廓交集面积占并集面积计算。同件展开姿态和背面仍缺少可校对的照片。

继续锁定上述机位和支腿姿态，按照片重做叉耳、斜撑和小凸耳，复校两侧端套与三个脚掌。整架叠合由 80.2% 升至 84.7%，近侧脚掌由 77.2% 升至 90.3%，叉肩由 75.1% 升至 82.7%。原机位复测由 76.7% 升至 81.1%。

随后按同一机位重做远侧支管与脚掌颈部、后脚掌上方的斜顶铸壳和手轮位置。整架叠合由 84.7% 升至 87.5%，远侧脚掌和后脚掌均为 83.1%。原机位复测由 81.1% 升至 83.9%。

枪体再次按锁定侧照校正机匣尾板、顶部和下缘、两段散热环及前肩。把准星底座纳入两版的同一口径后，原始暗部阈值下枪体叠合由 92.7% 升至 94.2%，机匣由 93.3% 升至 95.5%。填补照片内部的闭合亮区后，整体叠合由 93.6% 升至 95.1%。

机匣侧照再按同一机位重做可见外壳的四条后段浅棱、边桥和凹缘。用照片明暗交界定位，上沿 7 个取样点的平均偏差由 7.6 降至 0.0 像素，下沿由 3.0 降至 0.7 像素。选定局部暗区的投影叠合由 24.2% 升至 77.0%。深度为游戏美术估计。

## 本机重建

可编辑工程默认在 `OneDrive/AI/Models/Blender/Taierzhuang1938/Type92Hmg/PhotoShape_20261128/ReceiverRelief/Model_Type92HmgExterior.blend`，原始 PNG 在相邻的 `Bakes` 下。`TZ1938_TYPE92_HMG_SOURCE` 可指定该工程所在目录。从仓库根目录执行：

```powershell
node scripts/Script_BlenderMcp.mjs start --task Type92HmgExterior
node scripts/Script_BlenderMcp.mjs exec --code "import runpy; runpy.run_path('Taierzhuang1938/_blender/Script_Type92HmgExteriorBake.py')['Bake']()"
node scripts/Script_BlenderMcp.mjs exec --code "import runpy, sys; sys.argv=['BuildAll.py','--','--only','Type92Hmg']; runpy.run_path('Taierzhuang1938/_blender/BuildAll.py',run_name='__main__')"
python Taierzhuang1938/_import/Script_PackageType92HmgExterior.py
node scripts/Script_BlenderMcp.mjs stop
```

第一条 `exec` 从已登记哈希的原 TZM 重建编辑工程。使用手工编辑过的工程时直接运行第二条 `exec` 导出。手工编辑材质后，先从同一 UV 重烘 PNG，再打包RGB 贴图。1K 基色为 sRGB，1K 切线法线与 512 ORM 走线性采样。ORM 依次保存 AO、粗糙度、金属度。

本机枪械检查台入口为 `/Taierzhuang1938/AdvancedTools/Tool_WeaponInspection.html`。版权说明见 [资产来源与许可](../_import/Data_SourceLicenses.md)。
