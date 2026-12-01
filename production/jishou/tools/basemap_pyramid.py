"""底图金字塔：把 core、region 两层的瓦片逐级 2×2 合并、缩小一半，供镜头拉远时用。

BusDraft.tsx 的 Pyramid 按屏幕实际每像素米数（镜头 mpp ÷ devicePixelRatio，4K 渲染时 DPR=2）选不放大的最粗一级。
为什么要有：region 每像素 3 米、1960 块，镜头拉到 mpp 24（片头）要同时铺 160 块、结尾 mpp 60 要 800 多块，
每块解码后 4 MB，16 个标签页一起渲染时内存撑爆、图片解码失败，第 142 帧卡死超时（2026-11-26 B 版第一稿）。
有了金字塔，每帧最多铺二三十块。

输出：<底图目录>/<层>_<k>/<行>_<列>.png（第 k 级每像素 mpp×2^k 米，原点 x0、y1 不变）
      <底图目录>/<层>_levels.json（各级的范围、分辨率、行列数和目录，第 0 级就是原层）
render_basemap.py 出完一层会自动调用；也可以单独跑：
  .venv/bin/python tools/basemap_pyramid.py [core region] [--dir 底图目录]
"""
import json
import math
import multiprocessing as mp
import sys
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DIR = ROOT / "video/public/basemap"
# 每层建到第几级：region 3→6→12→24→48 米（结尾 mpp 60 用 48 米这级）；core 只在镜头 mpp<9 时叠上去，2→4→8 米就够
DEPTH = {"region": 4, "core": 2}


def _merge(job):
    """把上一级的 2×2 块拼成一张再缩小一半。右边、下边凑不满 2×2 的地方留透明（和原层范围外一样）"""
    src, dst, T, r, c, pc, pr = job
    im = Image.new("RGBa", (2 * T, 2 * T), (0, 0, 0, 0))   # 预乘透明度再缩放，边上不会渗出黑边
    for dr in (0, 1):
        for dc in (0, 1):
            rr, cc = 2 * r + dr, 2 * c + dc
            if rr < pr and cc < pc:
                p = src / f"{rr}_{cc}.png"
                if not p.exists():
                    raise FileNotFoundError(f"缺瓦片 {p}（上一级不完整，先重出底图）")
                im.paste(Image.open(p).convert("RGBA").convert("RGBa"), (dc * T, dr * T))
    im.resize((T, T), Image.LANCZOS).convert("RGBA").save(dst / f"{r}_{c}.png")
    return r, c


def build(name, base=DIR, depth=None):
    depth = DEPTH[name] if depth is None else depth
    meta = json.loads((base / f"{name}.json").read_text())
    T = meta["tile"]
    levels = [dict(meta, dir=name)]
    src, pc, pr = base / name, meta["cols"], meta["rows"]
    n0 = sum(1 for _ in src.glob("*.png"))
    if n0 != pc * pr:
        raise SystemExit(f"{name} 层应有 {pc}×{pr}={pc * pr} 块，实际 {n0} 块")
    for k in range(1, depth + 1):
        cols, rows = math.ceil(pc / 2), math.ceil(pr / 2)
        dst = base / f"{name}_{k}"
        dst.mkdir(exist_ok=True)
        for old in dst.glob("*.png"):   # 旧金字塔的行列数可能不同，先清掉
            old.unlink()
        jobs = [(src, dst, T, r, c, pc, pr) for r in range(rows) for c in range(cols)]
        with mp.get_context("fork").Pool(12) as pool:
            for _ in pool.imap_unordered(_merge, jobs, chunksize=4):
                pass
        levels.append(dict(meta, dir=f"{name}_{k}", mpp=meta["mpp"] * 2 ** k, cols=cols, rows=rows))
        print(f"  {name}_{k}: {cols}×{rows} 块，每像素 {meta['mpp'] * 2 ** k:g} 米", flush=True)
        src, pc, pr = dst, cols, rows
    (base / f"{name}_levels.json").write_text(json.dumps(levels, indent=1))
    return levels


def main():
    args = sys.argv[1:]
    base = DIR
    if "--dir" in args:
        k = args.index("--dir")
        base = Path(args[k + 1]).resolve()
        del args[k:k + 2]
    for name in args or list(DEPTH):
        print(f"{name} 金字塔…", flush=True)
        build(name, base)
    print("完成")


if __name__ == "__main__":
    main()
