# 用代码做一部公交发展史

这里是《吉首公交发展史（1975—2026+）》的制作源码和中文教程。

这部 44 分钟的动画没有手工关键帧。线路什么时候长出来、镜头往哪里走、站名什么时候出现、旧站名哪一年换成新站名，全部由事件表和线路数据算出来。仓库里有三样东西：一段可以直接运行、和正片逐像素一致的节选；一个改 JSON 就能换城市的模板；以及从查资料到出片的完整做法。

[![吉首公交发展史](docs/media/jishou-cover.jpg)](https://www.bilibili.com/video/BV1jT1xzYEV5/)

[在 B 站看正片](https://www.bilibili.com/video/BV1jT1xzYEV5/) · [20 秒成片节选](docs/media/jishou-railway-extension.mp4) · [用模板建立自己的仓库](https://github.com/danielloong714/transit-history-studio/generate)

| 成片 | |
| --- | --- |
| 规格 | 1920×1080，30 帧/秒，共 80,807 帧，44 分 53 秒 |
| 时间跨度 | 1975 年 1 路开行到 2026 年大站快线，最后一章是远景预测 |
| 历史事件 | 81 个，其中 34 个是站点改名、撤站或挪位，5 个是换新车 |
| 线路版本 | 69 个：44 次整条新画，25 次在原线上改线、延长或缩短 |
| 站史 | 429 个站，记录 74 次改名、16 处撤站、6 处挪位 |

## 交给 AI 代理

把仓库地址交给 Codex、Claude Code、WorkBuddy 这类 AI 代理，对它说：

```text
克隆 https://github.com/danielloong714/transit-history-studio ，按仓库里的 AGENTS.md，给<城市>做一部公交发展史短片，先做<哪几条线>。
```

代理会照 [AGENTS.md](AGENTS.md) 的九步来做：

1. 查资料，写资料表。
2. 写说明文件。
3. 用自动建城脚本从 OpenStreetMap 取道路、从卫星数据取底色，沿真实道路把站连成线。
4. 逐张检查静帧。
5. 出片。

不用手画地图，也不用手填坐标。

## 你可以用它做什么

| 你想 | 从这里开始 | 大概要多久 |
| --- | --- | --- |
| 先看看效果 | 下面的「快速开始」，渲染 10 秒正片节选 | 5 分钟 |
| 让 AI 代理替你做 | 上面「交给 AI 代理」那句话 | 看资料好不好找 |
| 自己做城市的公交史 | [换一座城市](docs/10-new-city.md)：写一份说明文件，脚本自动取道路和底图 | 半天到一天 |
| 弄懂吉首整片是怎么做的 | [00 总览](docs/00-overview.md)，再按课程目录往下读 | 看你需要多深 |

## 快速开始

准备 Node.js 22 或更高版本、npm，以及含简体中文的字体。第一次安装依赖和渲染用的浏览器需要联网，不需要任何地图 Key。

```sh
git clone https://github.com/danielloong714/transit-history-studio.git
cd transit-history-studio
npm ci
npm run studio
```

浏览器里会打开 Remotion Studio。默认合成 `JishouNorthExtension` 是正片 00:39 到 00:49 这 10 秒，共 300 帧：拖到第 102 帧，1 路开始往北生长；拖到第 202 帧，线头抵达火车站。

导出一张图或整段视频，结果在 `out/example.png` 和 `out/example.mp4`：

```sh
npm run still -- --frame=202
npm run render
```

节选直接调用[正片的画面组件](production/jishou/video/src/bus/BusDraft.tsx)，地图和线路数据也随仓库附带。干净安装后，节选第 202 帧与完整工程第 1,372 帧逐像素相同（[三处同帧对照](docs/media/film-vs-render.jpg)）。不同系统的中文字体可能让字形略有差别；内存小的机器可以加 `-- --concurrency=1`。

## 从资料到成片

吉首整片按下面这条流水线做。每一步的输入、输出和代码在对应的章节里讲。

```mermaid
flowchart LR
  A["资料考证<br>地方志、历年站表<br>公告、网页存档、口述"] --> B["事件表和站史表<br>timeline.ts<br>history_stops.py"]
  C["开放地图数据<br>OSM、Overture<br>WorldCover"] --> D["底图瓦片<br>render_basemap.py<br>basemap_pyramid.py"]
  C --> E["线路走向<br>贴路匹配、上下行<br>环线和支线"]
  B --> E
  E --> F["同路车道<br>bundle_offsets.py<br>green_tracks.py"]
  F --> G["导出画面数据<br>export_video_data.py"]
  B --> G
  G --> H["Remotion 画面<br>schedule.ts → state.ts<br>→ BusDraft.tsx"]
  D --> H
  H --> I["三项自查<br>qa_video · qa_labels<br>qa_camera"]
  I --> J["渲染、配乐<br>发布"]
```

## 仓库里有什么

```text
AGENTS.md              给 AI 代理的操作手册（CLAUDE.md、llms.txt 指向它）
src/                   可运行入口：正片节选、换城模板（FilmCity）、旧版示意练习
public/                节选用的局部底图和线路数据，附来源与署名（SOURCES.md）
examples/              样例：自动建城的吉首 1 路（jishou-osm）、清溪（虚构城市）、吉首节选、入门练习
production/jishou/     吉首正片的源码
  video/src/bus/       Remotion 画面：事件表、排期、线路状态、画面、字位、镜头
  tools/               Python 数据管线：车道、导出、站史、底图、三项自查
  reference/           正片的逐事件帧号表和画线版本表
docs/                  教程 00–11、常见问题、素材与授权、图片
scripts/               自动建城（build-city）、静帧预览（preview-city）、从整片数据截取节选
```

## 课程目录

| 章 | 讲什么 |
| --- | --- |
| [00 总览](docs/00-overview.md) | 成片的结构、画面上每样东西的含义、术语表 |
| [01 资料与考证](docs/01-research.md) | 各类资料能证明什么，日期怎么写，站序版本和站号 |
| [02 地图、坐标与底图](docs/02-map-and-coords.md) | 开放地图数据、坐标纠偏、底图渲染和瓦片金字塔 |
| [03 线路走向](docs/03-routes.md) | 贴路匹配、上下行、环线和支线、山路，以及 8 条画法规则 |
| [04 同路多线](docs/04-lanes.md) | 车道怎么排、专线共用绿轨、总站进站 |
| [05 站点与站名](docs/05-stations.md) | 合站、胶囊、站史、站名摆位、漏显示自查 |
| [06 时间轴与镜头](docs/06-timeline-camera.md) | 事件表、排期、画线速度、镜头怎么走 |
| [07 画面与界面](docs/07-screen-ui.md) | 数据面板、事件条、徽标栏、缩略图、片头片尾 |
| [08 自查与渲染](docs/08-qa-and-render.md) | 三项自查、整片渲染、常见故障 |
| [09 配乐与发布](docs/09-music-and-publish.md) | 配乐授权和拼接、地图署名、投稿 |
| [10 换一座城市](docs/10-new-city.md) | 用模板做自己城市的公交史 |
| [11 吉首踩过的坑](docs/11-lessons.md) | 15 个真实问题：现象、原因、解法、代码位置 |

另有[建城说明文件格式](docs/spec-format.md)、[常见问题](docs/faq.md)、[素材与授权](docs/licensing.md)和[旧版站序示意练习](docs/appendix-schematic.md)（`npm run studio:schematic` 打开）。

## 许可与署名

原创代码和教程文字采用 [MIT 许可证](LICENSE)。成片、节选视频和封面图只供观看和对照，转载或再剪辑请先联系作者。

地图数据：© OpenStreetMap 贡献者（ODbL），Geofabrik 提供区域提取；建筑轮廓来自 Overture Maps Foundation；土地覆盖来自 ESA WorldCover 2021（CC BY 4.0）。用本仓库的数据渲染并发布视频时，请保留这些署名。详见[素材与授权](docs/licensing.md)。
