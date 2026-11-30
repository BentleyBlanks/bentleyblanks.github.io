# 川军大刀外观考据

## 实物照片

| 出处 | 可见部分与采用依据 |
| --- | --- |
| [03 杨云峰大刀，梁茵摄](https://xinwen.bjd.com.cn/content/s6874f2c8e4b0bd64e2e0e846.html) | 当前外形和材质参考。照片来自中国共产党历史展览馆，实物由第29军老兵杨云峰捐赠。按用户确认的整把横向加宽 15% 图拟合刀头孔、卷护手、布柄与红线尾环，沿用实物照可见的氧化斑和布纹。 |
| [02 中国国家博物馆藏台儿庄战役大刀](https://www.chnmuseum.cn/zl/gbxz/202508/t20250826_272533.shtml) · [香港历史博物馆展览图录](https://hk.history.museum/documents/Exhibitions/Current-Exhibitions/80awarofresistance/80A-Booklet.pdf#page=13) | 此前版本的外形参考，可见卷曲护手、裸铆接柄与椭圆尾环。 |
| [01 建川博物馆供图《国军用大刀》](https://www.krzzjn.com/show-924-13393.html) · [原图](https://www.krzzjn.com/uploadfile/2015/0703/20150703101523486.jpg) | 旧版以同框最上方的布缠柄大刀为主样本。图注确认是建川博物馆供图，四把的单件年代与部队归属待核。 |

## 川军背景与来源边界

- 川军随身带大刀的记载见记者对建川博物馆藏品的报道。馆方出川影像能看到行军人员和着装，刀的完整轮廓只够用实物照片校准。[中新网](https://www.chinanews.com/cul/2014/09-03/6558063.shtml) · [四川建川博物馆](https://www.jc-museum.cn/news/1149.html)
- 网上另有蓝底红绸单刀，图注写「抗战川军所用的大刀」，该页缺收藏机构、原图来源与单件记录。图中的卷曲护手与主样本不同。[抗日战争纪念网转载](https://m.krzzjn.com/show-1182-47353.html)
- 滕县第122师使用大刀有史料记载，单件归属仍待核。当前游戏资产用杨云峰大刀作为同期外观参照。照片背面、窄面与遮挡处按游戏外观补全。[第122师配备记载](https://dangshi.people.com.cn/n1/2020/0924/c85037-31872956.html)

## 成品与重建

- 游戏加载 `Model/Model_Dadao.tzm.json`。使用 `python Taierzhuang1938/_import/Script_TraceYangYunfengDadao.py <Reference_YangYunfengWhiteWiderTogether15.png>` 提取可见轮廓到 `Data_YangYunfengDadaoFit.json`。`Script_BuildYangYunfengDadao.py` 按现有游戏挂点定位模型。使用 `BuildAll.py -- --only Dadao` 导出，预算上限为 10,000 三角。
- 刀面按自身轮廓范围展 UV，正反面同步。照片保留主要磨痕，细磨纹与浅坑从钢面样片提取并烘入基色、法线与粗糙度。布柄沿周向展开，织纹随压缝收紧。尾环沿曲面延续不同粗细的线股、细捻纹和交叠线束，孔内和缠绕低处保留接触遮蔽。纤维样片以 `gpt-image-2` 生成，参数为 `high`、2048 × 1024。[钢面提示词](Prompt_YangYunfengSteel03Surface.txt) · [纤维提示词](Prompt_YangYunfengTextiles.txt)
- 运行 `python Taierzhuang1938/_import/Script_BakeYangYunfengDadaoPbr.py <Reference_YangYunfengWhiteWiderTogether15.png>` 烘焙 2K 基色、1K OpenGL 法线和 1K ORM。`Texture_YangYunfengDiffuseFit.png` 记录同机位实渲校准值。运行 `python Taierzhuang1938/_import/Script_BakePbrTexture.py --audit --name Dadao` 登记成品。
- `Texture_YangYunfengGeometryAo.png` 保存现有网格的遮蔽和 UV 岛覆盖。重算时在 BlenderMCP 会话中从 `_blender/Script_BakeYangYunfengDadaoAo.py` 调用 `BakeAo` 写入 NPZ，再给烘焙命令加 `--raycast <NPZ 路径>`。ORM 红色通道合并几何遮蔽、搭接压缝、纱束交点和钢面凹坑。法线与 ORM 保留 UV 边缘的采样余量，分通道量化后使用无损 WebP 保存。
- `Scene_YangYunfengDadaoWider15.blend`、同机位对照、纯白背景三视图和原始纤维样片留在素材库的 `Blender/Taierzhuang1938/SichuanDadao/YangYunfengModel`。参考图在同级 `YangYunfengPhotoReference`。源工程包含独立部件、对照相机和打包贴图。
- 配色按游戏美术调整。护手与尾环相邻布边采用旧棕色，钢面偏绿的斑纹改成灰褐。刀身轮廓沿连续曲线清理照片边缘的细碎锯齿。
- 护手卷面以连续断面接入钢座。刀根与护手内沿按照片弧线拟合，刀根贴入钢沿，交接附近过渡和暖灰氧化色按同投影参照校准。按照片的可见钢边和浅布起头分别拟合低位深绿窄带和隆起的首圈布，首道斜搭接依可见走向烘焙。成品为 9,910 三角。
- `Scene_YangYunfengDadaoSteelJoint.blend` 保存最新版模型与打包贴图，`SteelJointReview` 保存刀根和护手同投影对照。`JointMatchReview` 保存布柄接口及游戏持刀对照。`JointStudyReview` 保存 OpenAI Image API 生成的 3840 × 2160 接口外观与法线研究图和提示词。
