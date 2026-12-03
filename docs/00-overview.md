# 00 总览：这部片由什么构成

先把成片拆开看：它分几段，时间线上有哪几种事件，画面上每样东西代表什么、由哪段代码画出来。后面各章讲的都是这里某一样东西的做法。

[在 B 站看正片](https://www.bilibili.com/video/BV1jT1xzYEV5/)。下文的帧号都从正片第 0 帧算起，30 帧是 1 秒。

## 成片分六段

| 从这里看 | 帧 | 段落 | 画面 |
| --- | ---: | --- | --- |
| [00:00](https://www.bilibili.com/video/BV1jT1xzYEV5/?t=0) | 0 | 开场 | 现行线网的全部站名组成站名云，镜头从站点最密处拉远到全网，出片名 |
| [00:10](https://www.bilibili.com/video/BV1jT1xzYEV5/?t=10) | 300 | 1975—2026 时间线 | 81 个事件依次讲完，是全片的主体 |
| [41:35](https://www.bilibili.com/video/BV1jT1xzYEV5/?t=2495) | 74,857 | 2026 年现行线网 | 拉到全网鸟瞰，所有线恢复本色 |
| [41:41](https://www.bilibili.com/video/BV1jT1xzYEV5/?t=2501) | 75,037 | 数据与文献来源 | 地图虚化，列出资料来源、地图署名和配乐 |
| [41:51](https://www.bilibili.com/video/BV1jT1xzYEV5/?t=2511) | 75,337 | 远景预测 | 依次画三条预测线：焦柳铁路吉首段东移、旧焦柳线改建轨道交通 1 号线、凤凰磁浮北延为旅游 1 号线。事件条标明「预测线路走向」 |
| [44:38](https://www.bilibili.com/video/BV1jT1xzYEV5/?t=2678) | 80,357 | 片尾 | 拉到公交全网加远景线的全貌，界面淡出，出片尾卡 |

逐事件的起止帧在 [framemap.json](../production/jishou/reference/framemap.json)，每个事件画了哪几条线也在里面。

## 时间线上的七种事件

| 事件 | 画面上发生什么 | 片中例子 |
| --- | --- | --- |
| 新线开通 | 线头从一端沿路生长，站点按顺序弹出，镜头跟着线头走。画完后这条线保留本色，其他线变灰 | 1975 年 1 路开行 |
| 在原线上改 | 改线、延长、缩短都只画变化的那几段：旧路段灰着收回，新路段长出来，没变的路段不重画 | 1978 年后 1 路北延到火车站 |
| 停运 | 线收回，线中间出现红色叉和「停运」 | 2018 年柴油车淘汰后 9 路停运 |
| 站点变动 | 镜头到站点：改名时旧名被红线划掉、换成新名；撤站打叉；挪位画一条虚线，站点沿线滑过去 | 约 2011 年火车桥三叉路口更名为市自来水公司 |
| 交通枢纽开通 | 先放开通效果（车站弹出、铁路往两头延伸，机场出图标），再画配套公交线 | 枝柳铁路吉首站、张吉怀高铁吉首东站、湘西边城机场、凤凰磁浮 |
| 新桥通车 | 桥从一岸长到另一岸。之后有线路改走新桥，另作一个事件 | 2015 年北一环新桥 |
| 换新车 | 镜头框住换车的几条线，事件条写车辆标签：品牌、车长、颜色、动力、辆数 | 2018 年 12 月 97 辆蓝色纯电动公交 |

站点变动和换新车是站史版才有的事件。全片 81 个事件里，站点变动 34 个，换新车 5 个。

## 画面上每样东西的含义

| 元素 | 规则 | 主要代码 |
| --- | --- | --- |
| 底图 | 暖纸色，只画道路、水系、林地和建筑，公交线不画进底图。城区每像素 2 米，四县市范围每像素 3 米，另有几级缩小图给远景用 | [render_basemap.py](../production/jishou/tools/render_basemap.py)、[basemap_pyramid.py](../production/jishou/tools/basemap_pyramid.py)、[filmMap.tsx](../production/jishou/video/src/bus/filmMap.tsx) |
| 线路 | 每条线有自己的颜色；城乡专线和旅游专线统一用绿色 `#1fa64e`。正在讲的线加粗、带深色描边，其他线变灰 | [BusDraft.tsx](../production/jishou/video/src/bus/BusDraft.tsx) |
| 同路多线 | 沿共用路段的中心线等距并排，车道顺序全片稳定；几条绿色专线走同一段路时只画一条绿轨 | [bundle_offsets.py](../production/jishou/tools/bundle_offsets.py)、[green_tracks.py](../production/jishou/tools/green_tracks.py) |
| 站点 | 只有一条线停的站是圆点；几条线都停的换乘站是垂直于线路的白色胶囊，长度随停靠的车道数变化；经过不停的线从胶囊上面压过去 | [BusDraft.tsx](../production/jishou/video/src/bus/BusDraft.tsx) |
| 站名 | 显示当年的名字；放在线束外侧，不压线，不被界面挡住，位置不跳 | [stationLabelLayout.ts](../production/jishou/video/src/bus/stationLabelLayout.ts)、[labelObstacles.ts](../production/jishou/video/src/bus/labelObstacles.ts) |
| 终点标识 | 线路两端外侧贴线路号色块。乾州汽车总站这类线路很多的总站，用一个客车图标加两行号码牌 | [terminalBadges.ts](../production/jishou/video/src/bus/terminalBadges.ts)、[terminalApproach.ts](../production/jishou/video/src/bus/terminalApproach.ts) |
| 左侧数据面板 | 里程、线路数、年份、日期。推估的年份前面写红棕色的「约」；只知道最迟哪年已经有的，写「≤」。换年份时数字滚动 | [filmHud.tsx](../production/jishou/video/src/bus/filmHud.tsx) |
| 事件条 | 左边是线路号色块，然后是事件标题，灰色小字写起终点，最后是车辆标签 | [BusDraft.tsx](../production/jishou/video/src/bus/BusDraft.tsx)、[timeline.ts](../production/jishou/video/src/bus/timeline.ts) |
| 底部徽标栏 | 专线一行，城区线一行，都按编号排；右侧是铁路、机场、磁浮的图例 | [BusDraft.tsx](../production/jishou/video/src/bus/BusDraft.tsx) |
| 右上缩略图 | 全网小地图，城区放大、城外压缩；方框是主画面此刻看到的范围 | [BusDraft.tsx](../production/jishou/video/src/bus/BusDraft.tsx) |
| 说明字幕 | 补充资料出处或推估依据，纸色小卡，左边一条当前事件颜色的竖条 | [BusDraft.tsx](../production/jishou/video/src/bus/BusDraft.tsx)、[timeline.ts](../production/jishou/video/src/bus/timeline.ts) |

全片不配旁白，也没有整屏的标题卡，信息都放在这几样元素里。

## 用到的工具

- **画面**：Remotion 4 和 React。每一帧都由帧号算出来，同一帧怎么渲染结果都一样；渲染时多个浏览器页面并行出帧。
- **数据管线**：Python 3，用到 numpy、scipy、shapely、Pillow；重画底图还要 matplotlib 和 rasterio。
- **合成与检查**：FFmpeg 和 ffprobe。

## 术语表

| 词 | 意思 |
| --- | --- |
| 帧 | 30 帧是 1 秒。教程里的帧号都从正片第 0 帧算起 |
| mpp | 每像素多少米，表示镜头远近。数字越大镜头越远；吉首片要看清站名时，一般不远于 4.5 |
| 线路版本 | 同一条线每改一次走向就是一个新版本，例如 `2007-1路`、`现行-吉首6路` |
| 站号 | 每个实际站点一个编号，例如 `S0017`。改名、挪位都沿用原编号；同名但不在一处的站分开编号 |
| 站史 | 每个站在各年份的名字、位置，以及撤站年份 |
| 事件 | 时间线上的一条，例如「1路正式开行」。一个事件里可以画几条线 |
| 排期 | 每个事件、每条线从第几帧开始，画多少帧 |
| 走廊中心线 | 几条线共用的一段路的中心线，各条线从它向两侧平移 |
| 车道、线束 | 一条线在共用路段里占的位置叫车道；同一段路上并排的几条线叫线束 |
| 胶囊 | 换乘站的白色圆角长条，垂直于线路 |
| 绿轨 | 几条绿色专线共用的那一条线 |
| 改线（morph） | 在原线上改，只画变化的部分 |
| 焦点 | 正在讲的那条线，加粗带描边；其余线做灰度 |
| 节选 | 仓库首页那 10 秒可以直接运行的片段 |

## 接下来读什么

- **只想给自己的城市做一段短片**：读 [01 资料与考证](01-research.md) 和 [10 换一座城市](10-new-city.md)，遇到问题看[常见问题](faq.md)。
- **想做一部带站史的长片**：从 01 按顺序读到 09，每做完一步对照 [11 吉首踩过的坑](11-lessons.md)。
- **只想借某个效果**：在上面「画面上每样东西的含义」表里找到代码位置，再读对应的章节。
