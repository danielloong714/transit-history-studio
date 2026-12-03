# 10 换一座城市

想给自己的城市做一部公交史，有两条路：

| 路线 | 适合 | 工作量 |
| --- | --- | --- |
| **用模板**（`FilmCity`） | 几条线的首开和延伸，几十秒到几分钟的短片 | 半天到一天：写一份说明文件，脚本自动生成地图和线路 |
| **迁移吉首正片工程** | 带站史（改名、迁站、撤站）、几十条线、同路多线排车道的长片 | 按 01 到 09 章完整走一遍数据管线 |

建议先用模板做一段短片，跑通「资料 → 事件 → 画面」，再决定要不要做长片。

## 路线一：用模板做

`FilmCity` 和正片共用同一套界面：事件条、里程和年份面板、右上缩略图、底部线路栏、镜头推拉和地图瓦片绘制。地图、线路、站名和事件全部由一份 JSON 驱动。仓库自带的示例城市「清溪」是为教程虚构的，可以放心改。

![换城入口实际导出的清溪示例](media/film-city.jpg)

### 用自动建城脚本（推荐）

只写「哪些站、在哪、每个事件按什么顺序停哪些站」，道路、底图、帧数、站名位置都由 [build-city.mjs](../scripts/build-city.mjs) 生成：

1. 照着示例新建说明文件：

   ```sh
   mkdir -p my-city/qingxi
   cp examples/jishou-osm/jishou.spec.json my-city/qingxi/qingxi.spec.json
   ```

2. 按 [建城说明文件格式](spec-format.md) 改站点和事件：站点写经纬度（国内地图上取的写 `"coords": "gcj02"`），事件按时间排，`stops` 按行车顺序写站号。
3. 生成，读检查报告：

   ```sh
   npm run build:city -- my-city/qingxi/qingxi.spec.json
   ```

   脚本会从 OpenStreetMap 取道路、水系和地块，从 ESA WorldCover 卫星数据取林地和城区底色，沿真实路网把相邻两站连起来，站点吸附到路上，按每帧 16 米算帧数。报告 `qingxi.report.md` 列出每个站被挪了多远、哪里可能绕路、哪些站名放不下。
4. 每个事件渲两张静帧，逐张检查：

   ```sh
   npm run preview:city -- my-city/qingxi/qingxi.json
   ```

5. 出整片：

   ```sh
   npx remotion render src/city/index.tsx FilmCity out/qingxi.mp4 --props=my-city/qingxi/qingxi.json
   ```

线比较长、一个画面框不下时，镜头会自动跟着线头走，画完再拉远看全线，和吉首正片一样。

示例 [examples/jishou-osm](../examples/jishou-osm/) 是吉首 1 路 1975 年开行和 1978 年后北延，用这个流程生成，可以直接渲染对照。

### 也可以直接改 JSON

不想用脚本，或者要做虚构的城市，可以直接写 `FilmCity` 的 JSON。

#### 先跑通示例

在仓库根目录运行（Windows PowerShell 把第一行换成 `Copy-Item examples/film-city/city.json my-city.json`）：

```sh
cp examples/film-city/city.json my-city.json
npm run studio:city -- --props=my-city.json
```

#### 一步一步换成自己的城市

1. **城市名和第一个事件**：把 `city` 改成你的城市名，它会出现在左下角的说明栏。找到第一个事件，把 `text` 改成你的开线说明，`color` 换成线路的代表色。先确认事件条和生长中的线一起变了。
2. **站点**：改 `stations` 里每个站的 `name`，每个站保留一个唯一的 `id`。事件的 `stops` 里写的是站号；显示名可以单独改。`dx`、`dy` 按屏幕像素调整站名相对站标的偏移，镜头移动时这个偏移保持不变。
3. **路线**：地图单位是米，x 向东、y 向北（坐标怎么换算见 [02 地图、坐标与底图](02-map-and-coords.md)）。在每个事件的 `points` 里按行车顺序写道路折线。每个经停站的 `[x, y]` 都必须作为折线上的一个顶点，按顺序出现：线头经过这个顶点时才弹出站点。延伸事件从旧终点开始写，只写新长出来的那段。
4. **日期和时长**：每个事件填 `date`、`frames` 和 `route`。30 帧是 1 秒，多给 30 帧，片子就长一秒。同一条线的延伸沿用原来的编号和颜色；开另一条线时用新的编号。默认样例有 3 个事件，一共 348 帧。
5. **出片**：先出一张图看看，再出视频，结果在 `out/my-city.png` 和 `out/my-city.mp4`。

```sh
npm run still:city -- --props=my-city.json --frame=80
npm run render:city -- --props=my-city.json
```

#### 换底图

- **矢量底图**：`map.roads` 是道路折线，`map.land` 是填色的多边形，坐标和线路一样用米。道路用 `arterial`、`street` 区分主次；地块用 `wood`、`park`、`water`、`block` 表示林地、公园、水体和建筑街区。把自己城市的道路先换算到同一套坐标里，再写进 JSON。
- **真实瓦片**：有权使用的底图，可以按正片的瓦片格式提供（字段见 [data.ts](../production/jishou/video/src/bus/data.ts)）。把各级描述按从细到粗填进 `map.levels`，每级写 `dir, x0, y1, mpp, tile, cols, rows`；PNG 放在 `public/basemap/<dir>/<行>_<列>.png`；`map.credit` 写署名。只用瓦片时，把 `map.land` 和 `map.roads` 设成空数组。瓦片怎么画、怎么做金字塔见 [02 章](02-map-and-coords.md)。

完整字段可以对照[清溪示例](../examples/film-city/city.json)。

## 路线二：迁移吉首正片工程

需要站史、迁站、去回程折返，或者几十条线在同一条路上排车道时，模板就不够了，要用正片的整套数据管线。下面是换城时要改的地方，按做的顺序排。每一步的原理见对应章节。

1. **坐标原点**：吉首的原点是东经 109.70°、北纬 28.27°，定义在好几个脚本里（`render_basemap.py`、`export_video_data.py`、`history_stops.py`、`qa_video.py`、`export_rail.py`、`fix_offroad.py`、`updown.py`、`route_audit.py`），要一起改成你城区中心附近的经纬度。
2. **地图数据**（[02](02-map-and-coords.md)）：
   - 改 `fetch_osm.py`、`extract_region.py`、`fetch_worldcover.py`、`fetch_overture.py` 里的范围，取你城市的数据；
   - 改 `render_basemap.py` 里各层的范围和每像素米数；
   - 画底图，建金字塔。
3. **线路走向**（[03](03-routes.md)）：
   - 按年份整理每个线路版本的站序和站点坐标（统一成 WGS-84）；
   - 跑 `match_roads.py`、`fix_offroad.py`、`updown.py`，再用 `route_audit.py` 逐条检查。
4. **站史**（[01](01-research.md)、[05](05-stations.md)）：按 `data/lines/station_history.json` 的格式整理站号、名字和位置的变化。
5. **车道和导出**（[04](04-lanes.md)）：
   - 线路配色在 `export_video_data.py` 开头的 `CITY` 里，按你的线路改；
   - 然后依次跑 `bundle_offsets.py --video`、`STATION_MODE=history export_video_data.py`、`qa_video.py`。
6. **事件表**（[06](06-timeline-camera.md)）：把 [timeline.ts](../production/jishou/video/src/bus/timeline.ts) 里的事件整个换成你城市的，车辆标签、说明字幕一起换。
7. **画面上写死的吉首内容**：
   - `BusDraft.tsx` 里的片名和来源页 `SOURCES`；
   - `railMarkers.ts` 里铁路、高铁、机场、磁浮的车站名（铁路几何由 `export_rail.py` 生成）；
   - 远景一章的预测线（`future.json`），不需要就去掉；
   - 配乐表 `music.ts`。
8. **核对和出片**（[08](08-qa-and-render.md)）：
   - 先用 `npx remotion compositions production/jishou/video/src/index.tsx` 看总帧数；
   - 再出静帧、试渲三小段；
   - 过完三项自查再渲整片。

注意：换了城市，线路长度、镜头落点、排期全都要重新算，不能只把地名换掉。每改完一个阶段就对照 [11 吉首踩过的坑](11-lessons.md)。
