# 给 AI 代理的操作手册

> **English summary for agents.** This repo turns a city's bus history into a Remotion animation in the style of the film *吉首公交发展史*. When a user asks you to make a bus-history video for a city, follow "路线 A" below: research the events, write a spec JSON (docs/spec-format.md), run `npm run build:city` (fetches OpenStreetMap roads and ESA WorldCover land cover, routes each line along real roads), check the stills from `npm run preview:city`, then `npm run render:city`. Never invent dates or stops; mark estimates as 约/≤. All user-facing text is Simplified Chinese.

这份手册写给 Codex、Claude Code、WorkBuddy 等 AI 代理。用户把这个仓库交给你，说「给某某城市做一部公交发展史」，你照着下面做，就能做出和《吉首公交发展史》同一种风格的片子：

- 暖纸色底图；
- 线头沿真实道路生长，镜头跟着线头走；
- 左侧年份和里程，事件条，右上缩略图，底部线路徽标。

成片参考：[B 站正片](https://www.bilibili.com/video/BV1jT1xzYEV5/)，仓库里的 [examples/jishou-osm](examples/jishou-osm/) 是用本手册的流程做出来的一个小例子。

## 交付什么

1. 成片 `out/<城市拼音>.mp4`：1920×1080，30 帧/秒。
2. 资料表 `my-city/<城市拼音>/research.md`：每个事件的日期写法、依据和出处。
3. 说明文件和生成结果：`<城市拼音>.spec.json`、`<城市拼音>.json`、`<城市拼音>.report.md`。
4. 发布时要用的署名：地图（OpenStreetMap、ESA WorldCover）、资料来源、配乐（如果有）。

工作目录统一放在 `my-city/<城市拼音>/` 下，不要改 `production/`、`src/` 里的代码，除非用户要求。

## 先选路线

| 路线 | 什么时候用 | 做法 |
| --- | --- | --- |
| **A：自动建城 + 换城模板**（默认） | 几条到十来条线的开通、延伸，片长几十秒到几分钟 | 本手册下面的九步 |
| **B：吉首正片的完整管线** | 用户明确要站史（站名逐年改名、撤站、挪位）、几十条线在同一条路上并排、几十分钟的长片 | 读 [docs/00-overview.md](docs/00-overview.md) 到 [docs/09-music-and-publish.md](docs/09-music-and-publish.md)，工作量大得多，先和用户确认 |

拿不准就用路线 A。路线 A 的已知限制：同一条路上的几条线会画在同一个位置（当前在讲的线是彩色，其余是灰色，不会互相遮住）；改线时旧走向以灰色保留。

## 路线 A：九步

### 1. 确认范围

需要知道：城市、哪几条线、讲到哪几年。用户没说清时，按下面的默认值先做，并在回复里写明你的假设，最多问一个问题：

- 选 3 到 6 条资料最全的线（通常是最早的几条和最重要的几条）。
- 先做一段 30 秒到 2 分钟的短片，用户满意再加线。

### 2. 查资料，写资料表

这一步决定片子对不对。每个事件都要有依据，记进 `research.md`：

| 事件 | 日期写法 | 依据 | 出处（网址、书名页码） |
| --- | --- | --- | --- |
| 1 路开通 | 1975-10-01 | 地方志写明开行日期 | 《某市志》第 376 页 |

规则：

- **不编造**：日期、站名、站序都要有出处。查不到确切日期就用推估写法（`约1995`、`≤2007-03`、`1978年后`，见 [spec 格式](docs/spec-format.md) 的日期表），并在依据里写为什么这样推。
- **不拿今天的线路图画过去**：今天的终点不等于当年的终点。早年的站序要找当年的资料（地方志、旧报纸、旧站表的网页存档）。
- **数字冲突时宁可不写**：两份资料说法不一、又核实不了，就不放上画面。
- 可以用的资料：地方志、公交公司和政府的公告、本地新闻、百科里有出处的条目、网页存档里的旧站表。详见 [docs/01-research.md](docs/01-research.md)。
- 没有联网能力时，请用户提供资料，或者明确告诉用户这一版是「示意」，日期都加「约」。

### 3. 定站点坐标

按这个顺序找：

1. **OSM 里的公交站**：站点不写 `lon`、`lat`，在说明文件里写上 `bbox`，脚本会按站名去 OpenStreetMap 里找。国内很多城市的 OSM 公交站名不全，找不到的站脚本会列出来。
2. **用户给的坐标**。
3. **从地图上查**：从国内地图（高德、腾讯等）上取的坐标是 GCJ-02，要在说明文件里写 `"coords": "gcj02"`，脚本会自动纠偏。从 OSM、谷歌地球、GPS 取的是 WGS-84，不用写。

不要调用商业地图的接口批量抓数据，也不要把它们的原始数据提交进仓库。见 [docs/licensing.md](docs/licensing.md)。

### 4. 写说明文件

照 [docs/spec-format.md](docs/spec-format.md) 写 `my-city/<城市拼音>/<城市拼音>.spec.json`。要点：

- 同一个站在不同事件里用同一个 `id`，画面上才会是一个换乘胶囊。
- 同一条线前后用同一个颜色；不同线用区分度高的颜色。
- 延伸事件的第一个站写原来的终点。
- `text` 写成「标题｜起点—终点」，例如「1路正式开行｜武陵山—乾州」。

### 5. 建城，读报告

```sh
npm run build:city -- my-city/<城市拼音>/<城市拼音>.spec.json
```

然后打开同目录的 `.report.md`，逐条处理「需要人工看的地方」：

| 报告说 | 怎么处理 |
| --- | --- |
| 站离最近的道路超过 120 米 | 多半是坐标错了，或者坐标系没写对（GCJ-02 当成 WGS-84） |
| 路网距离是直线的好几倍，可能绕路 | 在两站之间加途经点 `{"via": [经度, 纬度]}` |
| 两站走不通 | OSM 在那里缺路：加途经点绕开，或者把站挪到有路的地方 |
| 站名怎么放都会重叠 | 给这个站指定 `label`，或者把事件拆小 |
| 同名公交站有好几个 | 给这个站写上坐标 |

改完说明文件重跑，直到报告里没有需要处理的问题。OSM 数据有缓存，重跑很快。

### 6. 出片前逐张检查

```sh
npm run preview:city -- my-city/<城市拼音>/<城市拼音>.json
```

每个事件会出两张静帧（画到一半、画完拉远看全线），在 `out/preview/`。**每一张都要打开看**，你能看图就自己看，不能看就请用户看。检查：

- [ ] 线压在白色道路上，没有拐进小路又折回来的小钩。
- [ ] 站点顺序和资料一致，站名清楚，互相不重叠，不压在左侧面板、事件条、缩略图上。
- [ ] 事件条文字、左侧年份和资料表一致，推估的年份有「约」或「≤」。
- [ ] 同一条线前后颜色一致。
- [ ] 底图有道路和底色，不是一片空白。

有问题回到第 4、5 步改。

### 7. 渲染整片

```sh
npx remotion render src/city/index.tsx FilmCity out/<城市拼音>.mp4 --props=my-city/<城市拼音>/<城市拼音>.json
```

渲完核对帧数和报告里的总帧数一致：

```sh
ffprobe -v error -select_streams v:0 -count_packets -show_entries stream=nb_read_packets -of csv=p=0 out/<城市拼音>.mp4
```

内存小的机器加 `--concurrency=1`。

### 8. 配乐（用户要才做）

仓库不带音乐。用户提供有授权的曲子时，按 [docs/09-music-and-publish.md](docs/09-music-and-publish.md) 混进去：

```sh
ffmpeg -i out/<城市拼音>.mp4 -i music.mp3 -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 192k -t <总秒数> out/<城市拼音>-final.mp4
```

### 9. 交付时告诉用户

- 成片路径、片长。
- 哪些日期是推估的，依据是什么。
- 要署名的内容：© OpenStreetMap 贡献者（ODbL）、ESA WorldCover 2021（CC BY 4.0），以及资料来源和配乐。
- 还能怎么扩展：加线、加事件，或者改用路线 B 做站史版。

## 画面的质量标准

和吉首正片同一套标准，检查静帧时对照：

1. 线贴着真实道路，只在拐弯处圆滑，不能有尖钩、小圈。
2. 站名不压线、不重叠、不被界面挡住，按当年的名字写。
3. 镜头平稳，不抖不跳。长线会自动跟着线头走，画完再拉远。
4. 日期写法诚实：确日、只到月、「约」、「≤」、「某年后」分清楚。
5. 界面上的每样东西都在回答「哪一年、哪条线、发生了什么」，不加无关的装饰。

## 不要做的事

- 不编造历史；不把推估写成确日。
- 不抓取商业地图服务的接口，不把它们的数据提交或分发。
- 不使用拆包游戏素材，也不使用来路不明、没有授权的图片和音乐。
- 不把密钥、个人信息写进仓库。
- 不在短时间内反复请求 Overpass：结果已经缓存，没改范围就不要加 `--refresh`。
- 不擅自改 `production/` 下的正片源码。

## 出问题时

| 现象 | 处理 |
| --- | --- |
| 下载 OSM 数据失败 | 脚本会自动换服务器重试；还不行就等几分钟再跑，或者缩小 `margin` |
| 没有网络 | 建城需要联网。可以先用 `examples/jishou-osm/jishou.json` 演示流程，告诉用户要联网才能做新城市 |
| 中文显示成方框 | 系统缺中文字体，装一个简体中文字体 |
| 渲染卡住或内存不够 | 加 `--concurrency=1` |
| 想改画面样式 | 画面组件在 `src/city/FilmCity.tsx`，界面元素和配色和正片共用 `production/jishou/video/src/bus/` 下的 `filmHud.tsx`、`filmStyle.ts` |

更多见 [docs/faq.md](docs/faq.md) 和 [docs/11-lessons.md](docs/11-lessons.md)。
