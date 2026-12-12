# 归队 · 滕县保卫战

浏览器第一人称战役试作。五关、一个尾声，独立进度。旧战役《往南的路》和原来的两个遭遇变体保留各自入口。

## 运行

在仓库根目录运行 `node scripts/Script_LocalPreview.mjs 18839 --no-open`，从终端显示的地址进入 [战役目录](http://127.0.0.1:18839/Taierzhuang1938/ReturnToRanks.html)。若端口被占用，以预览服务实际输出的端口为准。运行时依赖本地 HTTP 服务加载场景和模型。直接双击文件会受到浏览器的模块访问限制。

点击「开始战役」从序幕开始。目录下方可单选章节。「继续」读取上次进入的行动节点，重新建立当时的负重。同场景的章节在关尾回车后复用已载入场地。切换场地时重新载入，进度保存在当前浏览器和端口的 `tengxian1938_return_to_ranks_v1`。编辑器 Play 不写这份进度。

WASD 行走，鼠标环顾，C 蹲下，按提示轻按或按住 F。抬架时到坎上松开移动键，等另一头站稳。B 使用绷带，Esc 暂停。关尾按回车或点击下一关。

## 关卡与遭遇编辑器

目录中将鼠标移到章节名，再点「遭遇编辑器」或「场景编辑器」。也可直接使用下表链接。关内沿用原编辑器的到达区、场景存盘、编组、时间轴、双视口和中途 Play。每章草稿的存储键独立。战役直玩读取仓库数据，编辑器 Play 读取当前文档。改动请导出保留。

| 章节 | 事件 | 场地 | 遭遇设计 | 主要体验 |
|---|---:|---|---|---|
| 北沙河 | 10 | [北沙河](../AdvancedTools/SceneEditor.html?scene=ReturnToRanksBeishahe) | [进入](../AdvancedTools/Tool_LevelFlow.html?variant=ReturnToRanks_Beishahe) | 空袭中伏低、抬架、过坎、交接、折返 |
| 回城 | 7 | [城区](../AdvancedTools/SceneEditor.html?scene=ReturnToRanksTown) | [进入](../AdvancedTools/Tool_LevelFlow.html?variant=RanksReturn) | 随第三营进北门、运粮、在山货铺听回话 |
| 东关 | 12 | 同一城区 | [进入](../AdvancedTools/Tool_LevelFlow.html?variant=RanksEast) | 逆向疏散的人流、搬盐粮、两段守备与接替、试背 |
| 城破 | 8 | 同一城区 | [进入](../AdvancedTools/Tool_LevelFlow.html?variant=RanksBreach) | 街巷战、返回山货铺、背冬瓜、换肩 |
| 乡亲 | 9 | [村镇和城外](../AdvancedTools/SceneEditor.html?scene=ReturnToRanksVillage) | [进入](../AdvancedTools/Tool_LevelFlow.html?variant=RanksVillagers) | 松手交接、改从乡亲的视角送水、抬门板、前去收殓 |
| 归队 | 5 | 同一村镇 | [进入](../AdvancedTools/Tool_LevelFlow.html?variant=RanksRoll) | 照料、两个月后护送，在回忆原文中交代去向 |

## 史料边界

- [张宣武《台儿庄会战的前奏》，印刷页 61—77](https://ks3-cn-beijing.ksyun.com/attachment/b1a9f551fb36af74de7926b2ba283874)。第 64 页记十四日北沙河第二道防线和日机六架。第 65—67 页记七二七团回城经过、担架排二十副竹担架、山货铺与彻夜运粮。二十副是七二七团的数字。
- 第三六四旅第七二七团团长张宣武自述，他带回城的是第三营。第一营仍在洪町、高庙，第二营留北沙河，暂归第一二七师。此处沿用他自述的十五日回城顺序。[刘晓焕《王铭章》](https://m.krzzjn.com/show-1013-69888.html)另记十四日。
- 第 67—73 页记十六日市民向西疏散、十二连增援、搬盐粮填补缺口、夜间十一连驰援东关、电话线屡断。第 74—76 页记十七日守城、王铭章殉国、夜间北门突围与失联部队继续作战。另参[山东地方志军事库《滕县保卫战》存档](https://shandong-chorography.org/database/a/section/17/article/418/)。
- [第 77 页《感谢人民的支援》](https://ks3-cn-beijing.ksyun.com/attachment/b1a9f551fb36af74de7926b2ba283874#page=17)先写百姓收容、照料、转移重伤员，再写鲁福庆入暮被发现尚有一丝气息、村中救治、两个月后能行动、青年护送及辗转汉口归队。门板和小床是沿途各村镇的群体记述。原文没有指认鲁福庆本人躺过哪一种担架。
- 以上亲历回忆是事后记述。[何仲伟回忆的网络转引](https://m.krzzjn.com/show-607-46378.html)支持围城时居民参与筑防和运伤。这一转载另引张宣武，不重复计算证言。
- 顺子和冬瓜是虚构人物。他们的连队归属、对白、接力、具体行走路线是演出安排。史料没有个人行动记录的地方，不指定谁救了哪一名真实军人，也不替具名人物编台词。战役末尾的汉口仅用原文交代，不另造点名仪式。

## 制作与验收

- 三个场景各有 JSON、高度图和环境文件。城区与村镇按游戏节奏缩短路程，院落、碎砖、远景、天空和人物从原工程复用。飞机外形、城楼、通信物件、门板和沙滩均为代用。封面取自内置 imagegen 绘制的分镜，未使用付费图像接口。
- 共用 Encounter Play、CarrySystem、场景高度、第一人称手臂、已烘焙的抬架与背人动作。背人使用 VilNraCarryOnBack / VilRideOnBack，在遭遇编辑器的第二视口查看。按住 F 中途松开会取消，不靠时间自动完成搬运。关内预演时间仅作取样。
- 录音只引用原项目已有的八个切片，链接由 `Script_RanksCampaign.mjs` 解析，校对音频内容哈希、时间轴和字幕。其他对白为字幕。军民角色为现有演员代演，未将演员外形标为历史人物肖像。
- 快速契约检查使用 `node Taierzhuang1938/Script_ReturnToRanksTest.mjs`。全程浏览器检查使用 `node Taierzhuang1938/Script_ReturnToRanksBrowserTest.mjs`，由独立本地服务器加载，固定帧步进，使用行走与交互输入，检查过关、音频触发和负重释放，截图只写本地 `_shots/Ranks/`。可附加 `--from=3` 等参数复测后半程。
