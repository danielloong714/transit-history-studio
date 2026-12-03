# 08 自查与渲染

吉首片每出一稿之前都要过三项自查，过了才渲染整片；渲完再核对帧数、抽帧看画面。这一章讲三项自查各查什么、怎么渲染整片、遇到常见故障怎么办。

## 三项自查

| 自查 | 查什么 | 工具 | 什么时候跑 |
| --- | --- | --- | --- |
| 数据 | 站点、线形、车道有没有问题 | [qa_video.py](../production/jishou/tools/qa_video.py) | 每次导出数据之后 |
| 站名 | 每条线画线时，它的每个站名有没有被看到 | [qa_labels.py](../production/jishou/tools/qa_labels.py) | 渲染之后，读渲染日志 |
| 镜头 | 有没有抖动、急停、缩放突变 | [qa_camera.py](../production/jishou/tools/qa_camera.py) | 渲染之后，读渲染日志 |

### 数据自查

在 `production/jishou` 目录下运行 `python3 tools/qa_video.py`，结果写在 `out/qa/report.md`，一共十二项：

| 检查项 | 判定 | 详见 |
| --- | --- | --- |
| 胶囊过宽 | 同一个站各线的对齐点相距超过 60 米 | [05](05-stations.md) |
| 站太近 | 同一条线相邻两站沿线不到 60 米 | [05](05-stations.md) |
| 急弯 | 转弯半径小于 25 米，车道偏移后会折出尖角 | [03](03-routes.md) |
| 线头打钩 | 线路两头最后 150 米里转向超过 100° | [03](03-routes.md) |
| 孤站 | 站点离线路超过 30 米 | [05](05-stations.md) |
| 主干道孤站 | 同一时期有线从 25 米内经过却不停 | [05](05-stations.md) |
| 改名挪位漏网 | 后开的线经过老站不停，站史可能漏了改名或挪位 | [05](05-stations.md) |
| 相邻异站 | 不同站号在同一条路上相距 60 米以内，多半是同一个站 | [05](05-stations.md) |
| 站组离散 | 同一个站号里有停靠点离公认位置 150 米以上 | [05](05-stations.md) |
| 离路 | 线路中心线连续 80 米以上离最近道路超过 25 米 | [03](03-routes.md) |
| 叠线 | 实际同走的两条线没有分到不同的车道 | [04](04-lanes.md) |
| 车道对调 | 两条线的左右次序前后不一致 | [04](04-lanes.md) |

每一项都列出具体是哪条线、哪个站、在哪里。不是每一条都非修不可，但每一条都要看过，确认是真问题还是可以接受。

### 站名和镜头自查

这两项读的是渲染日志：渲染时加 `--log=verbose`，画面每画出一个站名、每一帧的镜头位置，都会在日志里记一行。

```sh
python3 tools/qa_labels.py ../../out/render.log reference/drawn.json video/public/lines.json --framemap reference/framemap.json --output out/qa/labels.txt
python3 tools/qa_camera.py ../../out/render.log
```

站名自查的标准见 [05 站点与站名](05-stations.md)，镜头自查的标准见 [06 时间轴与镜头](06-timeline-camera.md)。两项都应该是 0。

排期改过以后，`reference/framemap.json` 和 `reference/drawn.json` 要一起重新生成，否则站名自查会对错时段。

## 渲染整片

在仓库根目录运行。画面和声音分开做，这里先出无声的画面：

```sh
npx remotion render production/jishou/video/src/index.tsx BusDraft out/jishou-picture.mp4 \
  --public-dir=production/jishou/video/public --muted --concurrency=2 --log=verbose > out/render.log 2>&1
```

| 参数 | 作用 |
| --- | --- |
| `--muted` | 不出声音，配乐另外混进去（见 [09](09-music-and-publish.md)） |
| `--log=verbose` | 写详细日志，给站名和镜头自查用 |
| `--concurrency` | 同时开几个浏览器页面出帧。越多越快，也越吃内存 |
| `--scale=2` | 出 4K。底图会自动换更细一级的瓦片 |

吉首正片 1080p 一共 80,807 帧。在一台 64 GB 内存的 Apple Silicon Mac 上，16 个并发大约半小时渲完；后来为了稳妥改成 8 个并发，时间相应变长。4K 的像素是 1080p 的四倍，要预留更多时间。

### 渲染前

- 先渲几张静帧，确认没有明显问题。
- 再试渲三小段：片头 300 帧、线最密的一段、片尾 300 帧。命令里加 `--frames=起-止`。
- 看一眼可用内存。吉首的经验是可用内存到 16 GB 以上再开渲。之前截图、试渲留下的无头浏览器进程要先关掉，它们会一直占着内存。

### 渲染后

用同一份事件表算出应有的总帧数，再数一遍成片的视频帧，两个数必须相等：

```sh
ffprobe -v error -select_streams v:0 -count_packets \
  -show_entries stream=width,height,avg_frame_rate,nb_read_packets,duration \
  -of default=noprint_wrappers=1 out/jishou-picture.mp4
```

然后从成片里每隔几秒抽一帧，拼成印样逐张看。重点看章节衔接、站点最密的路段、片头片尾：

```sh
ffmpeg -v error -ss 1234.5 -i out/jishou-picture.mp4 -frames:v 1 out/check.png   # 秒 = 帧 ÷ 30
```

## 常见故障

| 现象 | 原因 | 怎么办 |
| --- | --- | --- |
| 渲染卡在某一帧，120 秒后超时退出 | 这一帧代码卡死，或者内存不够 | 用 `npx remotion still … --frame=那一帧` 单独渲并计时。卡住或特别慢是代码问题，单帧正常就是内存问题 |
| 日志刷满 `EncodingError: The source image cannot be decoded` | 一帧要解码的瓦片太多，内存撑爆 | 确认底图有瓦片金字塔（见 [02](02-map-and-coords.md)），降低并发 |
| 日志里有 `ERR_NETWORK_CHANGED` 和图片重试 | 渲染中途网络切换，本机服务的图片加载失败 | Remotion 会自动重试。只要没有第二次重试或 `cancelRender`，画面没有缺块 |
| 中文变成方框 | 系统里没有中文字体 | 安装含简体中文的字体，再重新渲染 |
| 字形和正片不一样 | 字体不同 | 正片用苹方和 DIN Alternate，换别的字体时字宽会变，站名位置可能要重排 |
| 成片帧数比应有的少 | 渲染中途出错，或者混流时被截短 | 看渲染日志的最后几行；混流时用 `-t 总秒数`，不要用 `-shortest` |
