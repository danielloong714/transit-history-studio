# 吉首正片制作源码

这里保存站史版修订稿的实际画面组件、时间轴、预计算的镜头与字位参数，以及数据导出和验收工具。正式合成为 1920×1080、30 fps、80,807 帧。仓库首页的 10 秒北延节选直接调用本目录的 BusDraft，随仓附有它所需的局部地图和数据。[播放正片](https://www.bilibili.com/video/BV1jT1xzYEV5/) · [可运行的正片节选](../../README.md)

| 想研究的画面 | 实际代码 |
| --- | --- |
| 旧线延伸、新线开通、改名、迁站的先后 | [事件表](video/src/bus/timeline.ts)、[排期](video/src/bus/schedule.ts)、[状态计算](video/src/bus/state.ts) |
| 线头生长、镜头取景、地图分层、历史站名与片尾 | [正式画面](video/src/bus/BusDraft.tsx)、[数据结构和加载](video/src/bus/data.ts)、[改线跟拍](video/src/bus/morphCamera.ts) |
| 固定站名字位、避让线路、总站进站及线路牌 | [字位布局](video/src/bus/stationLabelLayout.ts)、[遮挡检测](video/src/bus/labelObstacles.ts)、[进站几何](video/src/bus/terminalApproach.ts)、[线路牌](video/src/bus/terminalBadges.ts) |
| 多线路并排、专线共用绿轨、矮寨盘山公路 | [车道排布](tools/bundle_offsets.py)、[共用绿轨](tools/green_tracks.py)、[道路拼接](tools/aizhai_road.py) |
| 线路版本、历史站名与底图层级 | [导出流程](tools/export_video_data.py)、[站史](tools/history_stops.py)、[静态底图绘制](tools/render_basemap.py)、[瓦片金字塔](tools/basemap_pyramid.py) |

## 核对正式排期

先按首页运行 npm ci，再在仓库根目录运行下面的命令。列举合成会执行排期计算；这一步可以在没有整套原片地图的情况下核对 80,807 帧。

```sh
npx remotion compositions production/jishou/video/src/index.tsx
```

[逐事件帧号表](reference/framemap.json)包含每个历史事件及其线路生长的起止帧。[核验版本表](reference/drawn.json)区分新线和改线。

## 用自备数据运行正式画面

正片按线路版本编号、站号和历史年份连接多个数据源。自备兼容的吉首导出数据时，创建此目录下的 `video/public/`，放入 `lines.json`、`stations.json`、`rail.json`、`future.json` 以及 `basemap/`。底图需要 `core_levels.json`、`region_levels.json` 和各层描述指向的 PNG 瓦片。字段类型、坐标原点和图层名称见 [data.ts](video/src/bus/data.ts)。原始道路服务响应、栅格缓存和录音由各素材权利人管理。全片逐像素复现需要与定版一致的这些输入；用另一座城市要重新计算线路长度和画线排期，不能只替换地名。

以下从仓库根目录执行，以第 1372 帧检查 1 路北延到站：

```sh
npx remotion still production/jishou/video/src/index.tsx BusDraft out/north-extension.png --frame=1372 --public-dir=production/jishou/video/public
```

若从整理好的历史路网重新导出，在此目录下准备 `data/lines/` 内的线路版本、站名与定位表、方向分支、匹配道路等输入，以及 `data/osm/roads.json`。脚本中列有输入文件名和字段。车道脚本生成 `bundled_all.json`，导出脚本生成渲染器读取的线路、站史以及若干排期文件，会改写本目录中的镜头与站史参数，宜在自己的工作分支运行。Python 工具用到 numpy、scipy、shapely 和 Pillow，站史导出通过 npm 运行 tsx 读取事件表。

要从 GIS 输入重新绘制底图，先准备城区的 OSM 要素、建筑轮廓与 WorldCover 栅格，再将区域级 OSM 与栅格放入 `data/region/`。安装 matplotlib、rasterio、numpy、shapely 和 Pillow 后，从本目录执行 `python3 tools/render_basemap.py core region`，它会同时建立金字塔。

## 用实际渲染日志验收

在本目录执行以下命令，分别核对逐帧镜头和每个线路版本画线期间显示过的站号。render.log 须来自开启详细日志的 BusDraft 渲染。修改排期后要同步更新两个 reference 文件。吉首修订稿实测 1,697 项站名全部在相应时段可读，逐帧镜头自查问题为 0 段。

```sh
python3 tools/qa_camera.py ../../out/render.log
python3 tools/qa_labels.py ../../out/render.log reference/drawn.json video/public/lines.json --framemap reference/framemap.json --output out/qa/labels.txt
```

## 导出与配乐

在上面列出的输入就绪后，从本目录运行以下命令。第一行排列共享走廊的车道，第二行按历年站点生成 B 版导出文件。Windows PowerShell 可先执行 `$env:STATION_MODE="history"`，再单独运行 Python 脚本。

```sh
python3 tools/bundle_offsets.py --video
STATION_MODE=history python3 tools/export_video_data.py
python3 tools/qa_video.py
```

导出结束后可回到仓库根目录，先跑一个静帧，再启动整片。以下命令用两个渲染工作进程，把详细日志留给站名与镜头自查。更换数据后应按自己的排期重新核对总帧数。

```sh
npx remotion render production/jishou/video/src/index.tsx BusDraft out/jishou-picture.mp4 --public-dir=production/jishou/video/public --muted --concurrency=2 --log=verbose > out/render.log 2>&1
```

如需配乐，先备好有权使用的音轨，按排期剪至与画面同长。原片的远景章节在第 75,337 帧切歌。以下示例为吉首原排期，通过 FFmpeg 封装 AAC，再用 ffprobe 实数视频包。其他城市应使用自己的帧数与时长。

```sh
ffmpeg -i out/jishou-picture.mp4 -i soundtrack.wav -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -t 2693.566667 -movflags +faststart out/jishou-final.mp4
ffprobe -v error -count_packets -show_entries stream=codec_type,duration,nb_read_packets -of compact out/jishou-final.mp4
```
