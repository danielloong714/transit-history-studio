# 公交发展史动画制作

用 Remotion 重绘《吉首公交发展史》中的 1 路北延。打开项目就能看到原片的道路底图、跟拍镜头、车站标注、右上角线网图，以及随开通事件更新的时间和里程。默认导出为 1920×1080、30 fps 的无声片段。

[观看 B 站正片](https://www.bilibili.com/video/BV1jT1xzYEV5/) · [看第 00:39 起的成片节选](docs/media/jishou-railway-extension.mp4) · [用模板建立自己的仓库](https://github.com/danielloong714/transit-history-studio/generate)

![从默认工程渲染的画面，1 路北延至火车站](docs/media/jishou-render.jpg)

## 先复现上图

准备 Node.js 22 或更高版本、npm 和简体中文字体。首次安装依赖与渲染浏览器需要联网。

```sh
git clone https://github.com/danielloong714/transit-history-studio.git
cd transit-history-studio
npm ci
npm run studio
```

默认合成 `JishouNorthExtension` 对应正片 00:39.00 至 00:49.00，共 300 帧。把时间轴拖到第 102 帧看 1 路开始北延，到第 202 帧看线头抵达火车站。下面两条命令可导出到 `out/example.png` 和 `out/example.mp4`。

```sh
npm run still -- --frame=202
npm run render
```

渲染直接调用[正片的 BusDraft 组件](production/jishou/video/src/bus/BusDraft.tsx)。仓库自带这段镜头所需的地图和线路输入，无需地图 Key。配乐可在原片听到。不同系统的中文字体可能影响字形；内存较小的机器可加 `-- --concurrency=1`。

用本仓库的文件干净安装后，已将导出的全部 300 帧与正片同帧对齐。同机无损截图中，节选第 202 帧与完整工程第 1,372 帧逐像素相同。[查看三处同帧并排对照（左为正片，右为仓库渲染）](docs/media/film-vs-render.jpg)

## 再做另一座城市

运行 `npm run studio:city` 打开可编辑的城市工程。复制它的 JSON，换掉站名、线路、事件和底图，再用 `npm run render:city -- --props=my-city.json` 导出自己的视频。[换城制作步骤](docs/换一座城市.md)

| 想了解什么 | 从这里开始 |
| --- | --- |
| 如何根据旧站表和开通公告划分年代 | [制作方法与设计](docs/制作方法与设计.md) |
| 吉首的 1 路北延、迁站、矮寨山路和总站线路牌怎样制作 | [吉首案例与正片时间点](docs/吉首案例.md) |
| 复用正片源码，或用自备的完整数据渲染全片 | [吉首制作源码与运行说明](production/jishou/README.md) |
| 引用地图、配乐和示例画面时怎样署名 | [素材与授权](docs/素材与授权.md) |

原创代码及配套说明采用 [MIT 许可证](LICENSE)。仓库另保留了旧版的 [1280×720 站序示意练习](docs/站序示意练习.md)，可用 `npm run studio:schematic` 单独打开。
