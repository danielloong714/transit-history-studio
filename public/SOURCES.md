# 吉首北延节选的地图与数据

本目录对应《吉首公交发展史》正片第 1170–1469 帧（含首尾），共 300 帧。坐标沿用成片的局部平面米制投影，原点为 109.70°E、28.27°N。打开节选时，Remotion 根据当前帧计算镜头、线头、文字和图标，地图由下列静态 PNG 瓦片铺设。

| 文件 | 内容与范围 |
| --- | --- |
| `lines.json` | 1975 年武陵山至乾州和吉首站启用后北延两个历史版本，包含复原的绘制折线、法向、站序与共线路段。早期走向参考 2007 年 1 路站序及道路，北延确年未详。 |
| `stations.json` | 两条线出现的 19 个站号及其对应的站史，供同一站在不同年代显示相应名称、位置。 |
| `rail.json` | 本段已经启用的枝柳铁路，以及原引擎初始化其他交通方式所需的端点和四个枢纽坐标。铁路几何源自 OSM。 |
| `future.json` | 原引擎初始化预测章节所需的端点。节选中这些预测线尚未出现。 |
| `basemap/` | 本工程渲制的暖纸色地图。按原片 300 帧的实际机位提取各分辨率层级共 81 张 PNG。包含 Studio 和 1080p 导出会用到的近景、远景和层级间淡化图块。 |

**地图署名**　© OpenStreetMap 贡献者（ODbL），Geofabrik 提供区域提取；建筑轮廓来自 Overture Maps Foundation；土地覆盖来自 ESA WorldCover 2021 v200（CC BY 4.0），在图中重新配色。自制底图、GIS 输入、线路地理数据与第三方资料各有来源；项目的 MIT 授权涵盖原创代码。发布由本资料渲染的影片时，请在影片或随附来源页保留地图署名，并在引用相关要素时遵循其来源许可。[OpenStreetMap 版权与许可](https://www.openstreetmap.org/copyright) · [Geofabrik](https://download.geofabrik.de/) · [Overture 数据署名](https://docs.overturemaps.org/attribution/) · [ESA WorldCover](https://esa-worldcover.org/en) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

已有兼容的吉首整片定版导出和逐帧 `QA cam` 日志时，可使用下列命令提取同一窗口到独立目录。脚本校验每一个帧号，所有层级都覆盖完整镜头视野。可据此调整其他片段的路线版本与机位范围。节选数据仅适用于这段排期。

```sh
python3 scripts/extract-jishou-excerpt.py /path/to/full-public /path/to/cameras.log out/excerpt-assets
```

[正片](https://www.bilibili.com/video/BV1jT1xzYEV5/) · [成片总览](../docs/00-overview.md) · [项目素材与授权](../docs/licensing.md)
