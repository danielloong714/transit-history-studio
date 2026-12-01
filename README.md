# 公交发展史动画制作

把各年代的站序和线路变更画成一部线网生长动画。这个仓库来自《吉首公交发展史》，提供可运行的小样、正片核心源码，以及把同一套方法用于另一座城市的中文教程。

[![吉首公交发展史（1975—2026+），点击观看正片](docs/media/jishou-cover.jpg)](https://www.bilibili.com/video/BV1jT1xzYEV5/)

[观看 B 站正片](https://www.bilibili.com/video/BV1jT1xzYEV5/) · [看正片的 20 秒静音片段](docs/media/jishou-railway-extension.mp4) · [读吉首案例](docs/吉首案例.md)

## 先做出第一段视频

要在自己的 GitHub 账号下制作另一座城市，可以点 [使用此模板](https://github.com/danielloong714/transit-history-studio/generate) 创建副本，再克隆自己的仓库。只想先看效果，可以直接运行下面的命令。

准备 Node.js 22 或更高版本及 npm，并安装可显示简体中文的字体。首次安装依赖和首次启动渲染浏览器需要联网。教学小样使用仓库自带的示意站位，在本地运行，无需地图服务账号。

```sh
git clone https://github.com/danielloong714/transit-history-studio.git
cd transit-history-studio
npm ci
npm run studio
```

在浏览器中选择 `TransitHistory`，拖动时间轴，观察线路延伸时新站何时出现。也可以直接导出静帧和视频。

```sh
npm run typecheck
npm run still -- --frame=60
npm run render
```

导出结果分别在 `out/example.png` 和 `out/example.mp4`。在内存较小的机器上，可以使用 `npm run render -- --concurrency=1`。

默认示例长 11.5 秒，下图是最后一个事件的画面。

![教学小样中 1 路向北延伸，1 支经教师花园至乾州汽车总站](docs/media/demo.jpg)

## 按你要做的事情选择入口

| 我想做什么 | 从这里开始 |
| --- | --- |
| 用自己的站名和事件渲染第一条线 | [换一座城市](docs/换一座城市.md) |
| 学会处理旧站名、线路分段、共线和移镜 | [制作方法与设计](docs/制作方法与设计.md) |
| 对着正片了解 1 路北延、迁站、盘山公路怎样制作 | [吉首案例](docs/吉首案例.md) |
| 阅读真实项目的画线、镜头、字位和验收代码 | [吉首正片制作源码](production/jishou/README.md) |
| 了解如何引用或分发代码、地图、配乐与画面 | [素材与授权](docs/素材与授权.md) |

## 从示意图走到实景地图

教学模板用少量手绘点位演示事件如何驱动画面，适合先把一条线的故事讲通。吉首正片另有真实道路几何、历年线路版本、镜头排期与预计算字位。要复原这种密度的作品，需要准备当地有权使用的地图数据，为改线和迁站逐段校对。两种实现分别放在仓库根目录与 `production/jishou/`。

本项目的原创代码和配套说明以 MIT 授权。发布自己的视频时，底图、字体、配乐等素材按各自许可处理。[MIT 许可证](LICENSE)
