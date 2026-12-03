# 吉首正片源码

这里是《吉首公交发展史》站史版定稿的全部画面代码、数据管线和自查工具。正式合成为 1920×1080、30 帧/秒、80,807 帧。仓库首页的 10 秒节选直接调用这里的 `BusDraft`。

[播放正片](https://www.bilibili.com/video/BV1jT1xzYEV5/) · [成片总览](../../docs/00-overview.md) · [可运行的节选](../../README.md)

下面按「从资料到成片」的顺序列出每个文件做什么、读什么、写什么，以及对应教程的哪一章。

## 数据管线（`tools/`）

所有 Python 脚本都在本目录（`production/jishou`）下运行。下表的路径都相对于本目录。

### 1. 地图数据（[02 章](../../docs/02-map-and-coords.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [fetch_osm.py](tools/fetch_osm.py) | Overpass 接口（城区范围） | `data/osm/<要素>.json` |
| [extract_region.py](tools/extract_region.py) | `data/region/hunan-latest.osm.pbf`（Geofabrik 省级数据包） | `data/region/osm/<要素>.json` |
| [fetch_overture.py](tools/fetch_overture.py) | Overture Maps 云端数据 | `data/overture/<要素>.geojson` |
| [fetch_worldcover.py](tools/fetch_worldcover.py) | ESA WorldCover 云端栅格 | `data/worldcover/jishou.tif`；加 `--region` 写 `data/region/worldcover.tif` |

### 2. 底图（[02 章](../../docs/02-map-and-coords.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [render_basemap.py](tools/render_basemap.py) | 上一步的 OSM、Overture、WorldCover，`data/osm_patch/roads.json`（手工补的路） | `video/public/basemap/<层>/<行>_<列>.png`、`<层>.json` |
| [basemap_pyramid.py](tools/basemap_pyramid.py) | 上一步的瓦片 | `<层>_<k>/` 缩小级、`<层>_levels.json`；`render_basemap.py` 会自动调用 |

### 3. 铁路和磁浮（[03 章](../../docs/03-routes.md)、[11 章](../../docs/11-lessons.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [export_rail.py](tools/export_rail.py) | `data/region/osm/rail.json`、`data/lines/anchors.json` | `video/public/rail.json` |
| [smooth_maglev.py](tools/smooth_maglev.py) | `video/public/rail.json` | 平滑后的磁浮线写回 `rail.json`，长度写进 `video/src/bus/futlens.json` |

### 4. 线路走向（[03 章](../../docs/03-routes.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [match_roads.py](tools/match_roads.py) | `data/lines/routes.json`（各线路版本的站序和折线）、`data/osm/roads.json` | `data/lines/matched.json` |
| [fix_offroad.py](tools/fix_offroad.py) | `matched.json`、四县市路网、`data/osm_patch/roads.json` | 修好的 `matched.json`（先备份）、`out/qa/offroad.txt` |
| [updown.py](tools/updown.py) | `matched.json` | `data/lines/updown.json`（上下行分走段） |
| [route_audit.py](tools/route_audit.py) | `matched.json`、`routes.json`、`data/osm/roads.json` | `out/audit/report.md` 和核对图 |

[aizhai_road.py](tools/aizhai_road.py)（矮寨盘山段）和 [community3_road.py](tools/community3_road.py)（社区巴士 3 号线折返）由导出脚本调用，不用单独跑。

### 5. 车道（[04 章](../../docs/04-lanes.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [bundle_offsets.py](tools/bundle_offsets.py) | `matched.json`、`routes.json`、`updown.json` | `data/lines/bundled_all.json`（每段路上哪些线在什么时候同走、车道号） |

[green_tracks.py](tools/green_tracks.py)（专线共用绿轨）由导出脚本调用。

### 6. 站史与导出（[01 章](../../docs/01-research.md)、[05 章](../../docs/05-stations.md)、[06 章](../../docs/06-timeline-camera.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [export_video_data.py](tools/export_video_data.py) | `bundled_all.json`、`routes.json`、`updown.json`、`data/lines/station_history.json` 等 | `video/public/lines.json`、`stations.json`，以及 `video/src/bus/` 下的 `lens.json`、`morph.json`、`morphsec.json`、`stchg.json`、`camhint.json` |
| [history_stops.py](tools/history_stops.py) | `station_history.json`，事件表（经 [dump_events.ts](tools/dump_events.ts) 读 `timeline.ts`） | 由导出脚本调用：按年份重建每条线的站点 |
| [make_camhint.py](tools/make_camhint.py) | 导出结果 | `video/src/bus/camhint.json`（镜头落点），导出脚本最后自动调用 |
| [similar_names.py](tools/similar_names.py) | `video/public/lines.json`、`data/lines/station_names.json` | `data/lines/similar_names.json`、`out/qa/similar_names.md`。先导出一次，跑它，再导出一次 |

[geom.py](tools/geom.py) 是共用的几何工具：圆角、磨急弯、法线。

### 7. 自查（[08 章](../../docs/08-qa-and-render.md)）

| 脚本 | 读 | 写 |
| --- | --- | --- |
| [qa_video.py](tools/qa_video.py) | 导出结果 | `out/qa/report.md`（十二项数据自查） |
| [qa_labels.py](tools/qa_labels.py) | 渲染日志、`reference/drawn.json`、`reference/framemap.json` | 站名漏显示清单 |
| [qa_camera.py](tools/qa_camera.py) | 渲染日志 | 镜头抖动、急变清单 |

### 一次跑完

输入都准备好以后，按这个顺序（Windows PowerShell 先运行 `$env:STATION_MODE="history"`，再单独运行导出脚本）：

```sh
python3 tools/render_basemap.py core region      # 底图，顺带建金字塔
python3 tools/export_rail.py
python3 tools/match_roads.py
python3 tools/fix_offroad.py
python3 tools/updown.py
python3 tools/route_audit.py                     # 看报告，修数据
python3 tools/bundle_offsets.py --video
STATION_MODE=history python3 tools/export_video_data.py
python3 tools/qa_video.py                        # 看报告
```

## 画面（`video/src/bus/`）

| 文件 | 做什么 |
| --- | --- |
| [timeline.ts](video/src/bus/timeline.ts) | 事件表：每个事件的日期、文字、线路、站点变动、车辆标签、说明字幕 |
| [schedule.ts](video/src/bus/schedule.ts) | 排期：每个事件、每条线从第几帧开始画多少帧，镜头移动多久 |
| [state.ts](video/src/bus/state.ts) | 当前帧每条线画到哪里、是灰色还是本色、是不是焦点 |
| [BusDraft.tsx](video/src/bus/BusDraft.tsx) | 正式画面：线路、车道、胶囊、站名、终点标识、镜头、片头片尾、来源页 |
| [data.ts](video/src/bus/data.ts) | 数据结构和加载，画线进度和实际位置的换算（`t2d`） |
| [filmMap.tsx](video/src/bus/filmMap.tsx) | 镜头推拉（`lerpCam`）和底图金字塔（`Pyramid`） |
| [filmHud.tsx](video/src/bus/filmHud.tsx) | 界面：事件条、左侧数据面板、缩略图容器、底部徽标栏 |
| [filmStyle.ts](video/src/bus/filmStyle.ts) | 全片共用的尺寸、线宽、车道间距、颜色、字体 |
| [morphCamera.ts](video/src/bus/morphCamera.ts) | 改线分段的取景，把共用路段上新增的停靠站带进画面 |
| [stationLabelLayout.ts](video/src/bus/stationLabelLayout.ts) | 站名字位，预排数据在 `stationLabelShots.json` |
| [labelObstacles.ts](video/src/bus/labelObstacles.ts) | 站名要避开的线、字和界面 |
| [terminalApproach.ts](video/src/bus/terminalApproach.ts) | 乾州汽车总站的进站几何 |
| [terminalBadges.ts](video/src/bus/terminalBadges.ts) | 终点号码牌的排布 |
| [railMarkers.ts](video/src/bus/railMarkers.ts) | 铁路、高铁、机场、磁浮的车站图标 |
| [music.ts](video/src/bus/music.ts) | 配乐曲目和来源页的配乐署名 |

`camhint.json`、`lens.json`、`futlens.json`、`morph.json`、`morphsec.json`、`stchg.json` 都是导出脚本生成的，不要手改；`bridge.json` 是新桥的几何。

`reference/` 里是正片的[逐事件帧号表](reference/framemap.json)和[画线版本表](reference/drawn.json)（区分新开线和改线），站名自查要用。改了排期要一起重新生成。

## 核对正式排期

先在仓库根目录 `npm ci`，再运行下面的命令。列出合成时会把排期算一遍，没有整套地图也能核对总帧数是不是 80,807：

```sh
npx remotion compositions production/jishou/video/src/index.tsx
```

## 用自备数据渲染正式画面

在本目录下建 `video/public/`，放入 `lines.json`、`stations.json`、`rail.json`、`future.json` 和 `basemap/`。底图要有 `core_levels.json`、`region_levels.json` 和它们指向的瓦片。字段类型、坐标原点和图层名称见 [data.ts](video/src/bus/data.ts)。

从仓库根目录渲染第 1,372 帧，看 1 路北延到站：

```sh
npx remotion still production/jishou/video/src/index.tsx BusDraft out/north-extension.png --frame=1372 --public-dir=production/jishou/video/public
```

整片渲染、自查和配乐的命令见 [08 自查与渲染](../../docs/08-qa-and-render.md) 和 [09 配乐与发布](../../docs/09-music-and-publish.md)。

## 没有放进仓库的部分

- **数据输入**：`data/lines/`（线路版本、站序、站史表）、`data/osm/`、`data/region/` 等。体积大，一部分还来自商业地图服务。
- **抓取商业地图和第三方网页的脚本**：取站点坐标、线路折线、历史站表页面的那些。按服务条款不公开，做法在 [01](../../docs/01-research.md)、[02](../../docs/02-map-and-coords.md)、[03](../../docs/03-routes.md) 章里讲。
- **配乐**：见 [09 配乐与发布](../../docs/09-music-and-publish.md)。
- **整片底图**：几千张瓦片，按 [02 章](../../docs/02-map-and-coords.md) 用自己的数据重画。
