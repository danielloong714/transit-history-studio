# 02 地图、坐标与底图

这一章讲底图：地图数据从哪来，怎么把所有东西放进同一个坐标系，暖纸色的底图怎么画，以及远景为什么要做瓦片金字塔。

公交线不画进底图。底图只有道路、水系、林地和建筑；线路、站点、站名都在 Remotion 里按帧实时画。这样同一张底图可以用在全片任何一年。

## 数据从哪来

全部用可以公开使用的开放数据：

| 数据 | 用途 | 吉首怎么取 | 许可 |
| --- | --- | --- | --- |
| OpenStreetMap | 道路、河流湖泊、绿地、用地、铁路、地名 | 城区用 [fetch_osm.py](../production/jishou/tools/fetch_osm.py) 从 Overpass 下载；四县市大范围从 Geofabrik 的湖南省数据包里用 [extract_region.py](../production/jishou/tools/extract_region.py) 裁出来 | ODbL，要署名 |
| Overture Maps | 建筑轮廓 | [fetch_overture.py](../production/jishou/tools/fetch_overture.py) | 建筑为 ODbL |
| ESA WorldCover 2021 | 林地底色 | [fetch_worldcover.py](../production/jishou/tools/fetch_worldcover.py) 只裁需要的一块 | CC BY 4.0 |

大范围的数据不要用公共 Overpass 服务器下，它会拒绝请求或超时。从 Geofabrik 下载省级数据包再本地裁剪，又快又稳。

OSM 在吉首有几处缺路，例如红旗门一带。缺的路按实际走向手工补在 `data/osm_patch/roads.json` 里，和 OSM 道路一起画进底图。片中后来才通车的新桥不补进底图：它在「新桥通车」事件里用动画长出来。

## 把所有东西放进同一个坐标系

经纬度不方便算距离和画图。吉首片把所有东西换算成以东经 109.70°、北纬 28.27° 为原点的平面坐标，单位是米，x 向东、y 向北：

```text
x = (经度 − 109.70) × cos(28.27°) × 111320
y = (纬度 − 28.27) × 110540
```

线路、站点、底图瓦片、镜头位置全部用这套坐标。换城市时把原点改成自己城区的中心附近，公式不变。

### 国内地图服务的坐标要先纠偏

高德、腾讯等国内地图服务给的坐标是 GCJ-02，OSM、卫星影像和 GPS 用的是 WGS-84。两者之间有一个非线性的偏移，直接混用，站点会整体偏离道路几百米。

所以凡是从国内地图服务来的坐标（站点位置、线路折线），都要先转回 WGS-84，再换算成上面的平面坐标。GCJ-02 转 WGS-84 的公式是公开的，网上有很多实现，一般用迭代反算，精度在米级。

转完以后仍会有十几米的误差，所以线路还要再贴到 OSM 道路上，见 [03 线路走向](03-routes.md)。

商业地图的数据只拿来核对站位和走向。它的原始数据（接口返回、页面内容）不要放进公开仓库，也不要随视频分发。

## 底图怎么画

底图由 [render_basemap.py](../production/jishou/tools/render_basemap.py) 用 matplotlib 一块一块画成 1024×1024 的 PNG 瓦片。吉首用两层：

| 层 | 范围 | 每像素 | 瓦片数 |
| --- | --- | --- | --- |
| `core` 城区 | 东经 109.635–109.805°，北纬 28.175–28.360° | 2 米 | 9 列 × 10 行 |
| `region` 四县市 | 东经 109.10–110.35°，北纬 27.70–29.05° | 3 米 | 40 列 × 49 行 |

画面上镜头近时叠城区层，远一些只用四县市层，两层在每像素 7 到 9 米之间淡入淡出。

配色是暖纸色（片中叫「暖纸山城」），定之前先做了三个方向的配色稿对比。主要颜色：

| 要素 | 颜色 |
| --- | --- |
| 底色 | `#f7f3ea` |
| 林地 | `#e6ecdc` |
| 公园绿地 | `#8fd79a` |
| 水系 | `#8fcbd1` |
| 道路 / 道路描边 | `#fffdf8` / `#e4dccd` |
| 建筑 | `#ece5d8` |

几条规则：

- 道路宽度按等级画（主干道最宽），小区内部路、步道、施工中的路不画。
- 焦柳铁路、张吉怀高铁不画进底图，它们在开通事件里用动画画出来。
- 公交实际走的乡间小路（OSM 里标成 `track`）照画，不然线会悬空。

每一层输出 `basemap/<层>/<行>_<列>.png`，外加一个 `<层>.json` 记录左上角坐标、每像素米数、行列数，Remotion 按它铺瓦片。

重画底图需要 matplotlib、rasterio、numpy、shapely 和 Pillow。在 `production/jishou` 目录下运行：

```sh
python3 tools/render_basemap.py core region
```

## 瓦片金字塔：远景必须有

四县市层每像素 3 米，共 1,960 块。镜头拉到每像素 24 米时，一帧要同时铺 160 块；拉到 60 米时要铺 800 多块。每块解码后约 4 MB，十几个渲染页面一起跑，内存会撑爆，渲染卡死（经过见 [11 吉首踩过的坑](11-lessons.md) 第 14 条）。

[basemap_pyramid.py](../production/jishou/tools/basemap_pyramid.py) 把每层逐级 2×2 合并、缩小一半：四县市层另出每像素 6、12、24、48 米四级，城区层另出 4、8 米两级，各级的描述写在 `<层>_levels.json`。`render_basemap.py` 出完一层会自动接着建金字塔，也可以单独运行：

```sh
python3 tools/basemap_pyramid.py core region
```

渲染时，[filmMap.tsx](../production/jishou/video/src/bus/filmMap.tsx) 的 `Pyramid` 按「镜头每像素米数 ÷ 设备像素比」挑一级：在不需要放大的前提下，选最粗的那一级。出 4K 时设备像素比是 2，会自动用更细一级。每一级的最后 30% 让粗一级垫在下面、细一级淡出，换级时画面不跳。这样无论镜头多远，每帧最多铺二三十块瓦片。

## 署名

用了上面这些数据，发布视频时要署名：© OpenStreetMap 贡献者（ODbL）、Geofabrik、Overture Maps Foundation、ESA WorldCover 2021（CC BY 4.0）。吉首片把署名放在片尾的「数据与文献来源」页里。完整写法见[素材与授权](licensing.md)。
