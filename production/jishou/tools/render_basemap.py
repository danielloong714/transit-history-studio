"""成片用的底图瓦片（方向 B 暖纸山城配色）：只画不会动的底图，线路和站点在 Remotion 里矢量绘制。

世界坐标：以 (LON0, LAT0) 为原点的局部平面，单位米，x 向东、y 向北。
三层，坐标系相同（视频只用 core 和 region：BusDraft.tsx 的 Tiles 先铺 region，镜头 mpp<9 时再叠 core）：
  core    城区核心    每像素 2 米   瓦片 1024 像素
  region  四县市整块  每像素 3 米   瓦片 1024 像素（远景和城外跟线都靠它）
  wide    市域远景    每像素 10 米  瓦片 1024 像素（已被 region 取代，视频不用）
输出 <输出目录>/<层>/<行>_<列>.png 和 <输出目录>/<层>.json（范围、分辨率、行列数），输出目录默认 video/public/basemap。
core、region 出完会接着建缩小级金字塔（basemap_pyramid.py：<层>_<k>/ 和 <层>_levels.json），视频按镜头远近选级。
用法：.venv/bin/python tools/render_basemap.py [core|region|wide ...] [--out 目录]
  重出时建议先出到别的目录（如 debug/basemap_new），自查后再整体换进 video/public/basemap，
  别直接覆盖正在用的瓦片（渲染途中会新旧混杂）。
"""
import json
import math
import sys
import time
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import rasterio
from rasterio.windows import Window, from_bounds

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "video/public/basemap"
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
TILE = 1024

LAYERS = {
    "core": {"bbox": (109.635, 28.175, 109.805, 28.360), "mpp": 2.0},
    "wide": {"bbox": (109.45, 28.10, 109.95, 28.55), "mpp": 10.0},
    # 吉首、凤凰、花垣、古丈四县市整块，取代 wide 做远景；数据在 data/region
    # 2026-11-26 从 6 米/像素提到 3 米（审查 MAP-F1）：城区核心外的跟线镜头是 2.4 米/像素，6 米的瓦片要放大 2.5 倍，
    # 城外画面发虚；3 米只放大 1.25 倍。外包框不变（片尾鸟瞰用到整个范围），瓦片数 20×25 → 40×49。
    "region": {"bbox": (109.10, 27.70, 110.35, 29.05), "mpp": 3.0, "src": "region"},
}
REGION = ROOT / "data/region"
# 手工补的道路（OSM 缺、高德有的），和 OSM 道路一起画进 core 和 region；其中的新桥不画（见 patch_roads）
PATCH = ROOT / "data/osm_patch/roads.json"
# 公交线路（export_video_data.py 的输出），只用来挑出公交实际走的 track（见 bus_tracks）
LINES = ROOT / "video/public/lines.json"
# 方向 B 暖纸山城（制作时 2026-11-25 定稿；先选 A 后改 B）
C = {"bg": "#f7f3ea", "forest": "#e6ecdc", "park": "#8fd79a", "water": "#8fcbd1",
     "road": "#fffdf8", "case": "#e4dccd", "building": "#ece5d8", "rail": "#a39a8c"}
ROAD_W = {"motorway": 26, "trunk": 24, "primary": 22, "secondary": 18, "tertiary": 14, "residential": 9, "unclassified": 9}
# 不画的道路等级（track 例外：公交实际走的照画，见 bus_tracks）
SKIP_HW = ("service", "track", "footway", "path", "steps", "cycleway", "pedestrian", "bridleway", "construction", "proposed")
# 焦柳线、张吉怀高铁不画进底图：视频里按开通日期用动画画出来（video/public/rail.json）；凤凰磁浮是 monorail，本来就不画
TRUNK_RAIL = ("焦柳线", "张吉怀高速线")


def to_m(lon, lat):
    return ((lon - LON0) * KX, (lat - LAT0) * KY)


def load(name, src=None):
    base = REGION / "osm" if src == "region" else ROOT / "data/osm"
    return json.loads((base / f"{name}.json").read_text())["elements"]


def ways(elements):
    for e in elements:
        if e["type"] == "way" and "geometry" in e:
            yield e.get("tags", {}), [to_m(g["lon"], g["lat"]) for g in e["geometry"]]
        elif e["type"] == "relation":
            for m in e.get("members", []):
                if m.get("geometry"):
                    yield e.get("tags", {}), [to_m(g["lon"], g["lat"]) for g in m["geometry"]]


def bbox_of(p):
    return (min(x for x, _ in p), min(y for _, y in p), max(x for x, _ in p), max(y for _, y in p))


def rail_kept(elements):
    """底图要画的铁路：railway=rail，去掉焦柳线、张吉怀高铁两条干线，以及和它们连成一片的站场股道、专用线。

    站场里的到发线、股道、专用线（service=yard/siding/spur 等）在 OSM 里没有 name，只按名字排除干线会把它们留下，
    铁路开通前底图上就有一束束灰色铁轨（审查 RAIL-F4：吉首站、吉首东站、吉首南、周家寨、利略、龙鼻咀）。
    所以按连通排除：从两条干线的全部顶点出发，沿「没有 name 的 railway=rail」按共用顶点一路扩展，扩到的整片都不画。
    顶点用 OSM 节点号（城区数据有 nodes 字段）；四县市数据没有节点号，用经纬度保留 7 位小数当顶点。
    扩展不穿过有名字的线，所以沪昆线、渝怀线和它们自己的站线、凤凰的吉玉线照画。
    2026-11-26 试算：core 排除 57 条、30.6 公里（core 层不再有铁路）；region 排除 187 条、81.1 公里。"""
    rails = [e for e in elements if e["type"] == "way" and e.get("geometry") and e.get("tags", {}).get("railway") == "rail"]

    def verts(e):
        if "nodes" in e:
            return set(e["nodes"])
        return {(round(g["lon"], 7), round(g["lat"], 7)) for g in e["geometry"]}

    reach = set()
    for e in rails:
        if e["tags"].get("name") in TRUNK_RAIL:
            reach |= verts(e)
    rest = [e for e in rails if e["tags"].get("name") not in TRUNK_RAIL]
    vs = [verts(e) for e in rest]
    drop = set()
    grew = True
    while grew:
        grew = False
        for i, e in enumerate(rest):
            if i in drop or e["tags"].get("name"):
                continue
            if vs[i] & reach:
                drop.add(i)
                reach |= vs[i]
                grew = True
    km = sum(sum(math.dist(a, b) for a, b in zip(p, p[1:])) for _, p in ways([rest[i] for i in drop])) / 1000
    print(f"  铁路：排除干线和与之相连的无名站线 {len(drop)} 条（{km:.1f} 公里），保留 {len(rest) - len(drop)} 条", flush=True)
    return [e for i, e in enumerate(rest) if i not in drop]


def patch_roads():
    """手工补的道路（data/osm_patch/roads.json，OSM 和 Overture 都缺、高德有的，如红旗门一带），按 highway 等级照常画。
    新桥不画：bridge=yes 或名字（含 _patch 说明）里有「新桥」「峒河桥」的，按开通事件在视频里动画出现（video/src/bus/bridge.json）。"""
    if not PATCH.exists():
        return []
    out = []
    for e in json.loads(PATCH.read_text())["elements"]:
        t = e.get("tags", {})
        label = t.get("name", "") + t.get("_patch", "")
        if t.get("bridge") == "yes" or "新桥" in label or "峒河桥" in label:
            continue
        out.append(e)
    return out


def bus_tracks(elements):
    """公交实际走的 track（机耕道、林道）：线路点离别的可画道路都超过 12 米、离这条 track 12 米内，累计 25 米以上的。
    按 video/public/lines.json 现有线路算（线路改了，重出底图时会跟着变）；读不到就不画 track。"""
    from shapely import STRtree, points
    from shapely.geometry import LineString
    try:
        lines = json.loads(LINES.read_text())
    except (OSError, ValueError) as err:
        print(f"  读不到 {LINES.name}（{err}），track 一条都不画", flush=True)
        return set()
    road_g, track_g, track_id = [], [], []
    for e in elements:
        g = e.get("geometry") or []
        hw = e.get("tags", {}).get("highway", "")
        if e["type"] != "way" or len(g) < 2:
            continue
        ls = LineString([to_m(q["lon"], q["lat"]) for q in g])
        if hw == "track":
            track_g.append(ls); track_id.append(e.get("id"))
        elif hw not in SKIP_HW:
            road_g.append(ls)
    if not track_g:
        return set()
    rt, tt = STRtree(road_g), STRtree(track_g)
    used = {}
    for v in lines.values():
        P = np.asarray(v.get("pts") or [], float)
        if len(P) < 2:
            continue
        step = np.r_[0, np.hypot(*np.diff(P, axis=0).T)]
        pts = points(P)
        (ir, _), d_r = rt.query_nearest(pts, return_distance=True, all_matches=False)
        d_road = np.full(len(P), np.inf)
        d_road[ir] = d_r
        (ii, jj), d_tr = tt.query_nearest(pts, return_distance=True, all_matches=False)
        for i, j, dt in zip(ii, jj, d_tr):
            if d_road[i] > 12 and dt <= 12:
                used[j] = used.get(j, 0) + step[i]
    keep = {track_id[j] for j, L in used.items() if L >= 25}
    print(f"  公交实际走的 track：{len(keep)} 条", flush=True)
    return keep


def load_set(src):
    """一个数据源的全部要素（城区：data/osm + Overture 建筑；region：四县市整块，不带建筑）+ 手工补的道路"""
    green = [p for t, p in ways(load("green", src)) if t.get("leisure") in ("park", "garden") or t.get("landuse") in ("recreation_ground", "grass")]
    water = []
    for t, p in ways(load("water", src)):
        # region 数据里的面（湖泊、水库、多边形关系拼出来的大河面）都按面填色
        water.append(({**t, "natural": "water"} if t.get("landuse") == "reservoir" or t.get("water") else t, p))
    road_el = load("roads", src)
    tracks = bus_tracks(road_el) if src == "region" else set()   # 城区数据本来就没有 track
    patch = patch_roads()
    roads = [(t.get("highway", ""), p) for t, p in ways(road_el)
             if t.get("highway", "") not in SKIP_HW]
    roads += [("track", p) for e in road_el if e.get("id") in tracks for _, p in ways([e])]
    roads += [(t.get("highway", ""), p) for t, p in ways(patch)]
    print(f"  手工补的道路 {len(patch)} 条（新桥不算）", flush=True)
    rail = [p for _, p in ways(rail_kept(load("rail", src)))]
    buildings = []
    if src != "region":
        for f in json.loads((ROOT / "data/overture/buildings.geojson").read_text())["features"]:
            g = f["geometry"]
            polys = [g["coordinates"]] if g["type"] == "Polygon" else g["coordinates"] if g["type"] == "MultiPolygon" else []
            for poly in polys:
                buildings.append([to_m(x, y) for x, y in poly[0]])
    return green, water, roads, rail, buildings, [bbox_of(p) for _, p in roads], [bbox_of(p) for p in buildings]


CTX = {}


def render_tile(rc):
    r, c = rc
    X = CTX
    mpp, span = X["mpp"], X["span"]
    pt = lambda m: m / mpp * 0.72  # 米 → 线宽 point（dpi 100）
    tx0 = X["x0"] + c * span; ty1 = X["y0"] + X["rows"] * span - r * span; tx1, ty0 = tx0 + span, ty1 - span
    pad = 40

    def vis(bb):
        """这一块（含 pad）范围内的要素下标"""
        if not len(bb):
            return []
        return np.nonzero((bb[:, 2] > tx0 - pad) & (bb[:, 0] < tx1 + pad) & (bb[:, 3] > ty0 - pad) & (bb[:, 1] < ty1 + pad))[0]

    fig = plt.figure(figsize=(TILE / 100, TILE / 100), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1]); ax.axis("off"); fig.patch.set_facecolor(C["bg"])
    # 土地覆盖只裁这一块（含 pad）的范围，不再每块铺整张大图
    rgb = X["rgb"]; ex0, ex1, ey0, ey1 = X["lc_ext"]
    h, w = rgb.shape[:2]
    c0 = int(max(0, (tx0 - pad - ex0) / (ex1 - ex0) * w)); c1 = int(min(w, (tx1 + pad - ex0) / (ex1 - ex0) * w) + 1)
    r0 = int(max(0, (ey1 - ty1 - pad) / (ey1 - ey0) * h)); r1 = int(min(h, (ey1 - ty0 + pad) / (ey1 - ey0) * h) + 1)
    if c1 > c0 and r1 > r0:
        sub = rgb[r0:r1, c0:c1]
        ax.imshow(sub, extent=(ex0 + c0 / w * (ex1 - ex0), ex0 + c1 / w * (ex1 - ex0), ey1 - r1 / h * (ey1 - ey0), ey1 - r0 / h * (ey1 - ey0)),
                  zorder=0, interpolation="bilinear")
    for i in vis(X["gb"]):
        xs, ys = zip(*X["green"][i]); ax.fill(xs, ys, color=C["park"], lw=0, zorder=1)
    if mpp <= 4:
        for i in vis(X["bb"]):
            xs, ys = zip(*X["buildings"][i]); ax.fill(xs, ys, color=C["building"], lw=0, zorder=2)
    for i in vis(X["wb"]):
        t, p = X["water"][i]
        xs, ys = zip(*p)
        if t.get("natural") == "water":
            ax.fill(xs, ys, color=C["water"], lw=0, zorder=3)
        else:
            wm = 55 if t.get("waterway") == "river" else 8
            ax.plot(xs, ys, color=C["water"], lw=max(pt(wm), 1.2 if t.get("waterway") == "river" else 0.4), zorder=3,
                    solid_capstyle="round", solid_joinstyle="round")
    road_i = [i for i in vis(X["rb"]) if not (mpp > 4 and X["roads"][i][0] in ("residential", "unclassified"))]
    for case in (True, False):
        for i in road_i:
            hw, p = X["roads"][i]
            wm = ROAD_W.get(hw.replace("_link", ""), 8)
            xs, ys = zip(*p)
            ax.plot(xs, ys, color=C["case"] if case else C["road"], lw=max(pt(wm), 0.8) + (pt(2.2 * mpp) if case else 0),
                    zorder=4 if case else 5, solid_capstyle="round", solid_joinstyle="round")
    for i in vis(X["railb"]):
        xs, ys = zip(*X["rail"][i])
        ax.plot(xs, ys, color=C["rail"], lw=max(pt(6), 1.2), zorder=6)
        ax.plot(xs, ys, color=C["bg"], lw=max(pt(3), 0.6), zorder=6, dashes=(4, 4))
    ax.set_xlim(tx0, tx1); ax.set_ylim(ty0, ty1); ax.set_aspect("auto")
    fig.savefig(X["out"] / X["name"] / f"{r}_{c}.png", facecolor=C["bg"]); plt.close(fig)
    return rc


def prepare(name, out, sets):
    """读数据、算瓦片网格和土地覆盖，返回出图用的上下文（render_tile 用），并写 <层>.json"""
    L = LAYERS[name]
    src = L.get("src")
    if src not in sets:
        sets[src] = load_set(src)
    green, water, roads, rail, buildings, rb, bb = sets[src]
    mpp = L["mpp"]
    x0, y0 = to_m(L["bbox"][0], L["bbox"][1])
    x1, y1 = to_m(L["bbox"][2], L["bbox"][3])
    span = TILE * mpp
    cols, rows = math.ceil((x1 - x0) / span), math.ceil((y1 - y0) / span)
    (out / name).mkdir(parents=True, exist_ok=True)
    meta = {"x0": x0, "y1": y0 + rows * span, "mpp": mpp, "tile": TILE, "cols": cols, "rows": rows,
            "lon0": LON0, "lat0": LAT0, "kx": KX, "ky": KY}
    (out / f"{name}.json").write_text(json.dumps(meta, indent=1))
    # 土地覆盖（只取林地），整层一次读出
    with rasterio.open(REGION / "worldcover.tif" if src == "region" else ROOT / "data/worldcover/jishou.tif") as ds:
        # 按瓦片实际铺到的范围读（瓦片整块铺，东边、北边会超出 bbox；只读 bbox 的话超出部分没有山林底色，成了一块空白方块）
        ex0_, ey1_ = x0, y0 + rows * span
        ex1_, ey0_ = x0 + cols * span, ey1_ - rows * span
        lon_a, lat_a = ex0_ / KX + LON0, ey0_ / KY + LAT0
        lon_b, lat_b = ex1_ / KX + LON0, ey1_ / KY + LAT0
        win = from_bounds(lon_a - 0.01, lat_a - 0.01, lon_b + 0.01, lat_b + 0.01, ds.transform)
        # 窗口必须先裁到数据范围内：超界时 read 只返回范围内的数据，若仍按原窗口铺图，整层会被拉伸错位
        # （2026-11-25 远景底图的城区就是这样整体偏到西北）
        win = win.intersection(Window(0, 0, ds.width, ds.height)).round_offsets().round_lengths()
        lc = ds.read(1, window=win)
        b = rasterio.windows.bounds(win, ds.transform)
    lcx0, lcy0 = to_m(b[0], b[1]); lcx1, lcy1 = to_m(b[2], b[3])
    rgb = np.ones(lc.shape + (3,)) * np.array(matplotlib.colors.to_rgb(C["bg"]))
    for code in (10, 20, 30):
        rgb[lc == code] = matplotlib.colors.to_rgb(C["forest"])
    arr = lambda boxes: np.array(boxes, float).reshape(-1, 4)
    return dict(name=name, out=out, mpp=mpp, x0=x0, y0=y0, rows=rows, cols=cols, span=span, rgb=rgb, lc_ext=(lcx0, lcx1, lcy0, lcy1),
                green=green, gb=arr([bbox_of(p) for p in green]), water=water, wb=arr([bbox_of(p) for _, p in water]),
                roads=roads, rb=arr(rb), rail=rail, railb=arr([bbox_of(p) for p in rail]), buildings=buildings, bb=arr(bb))


def main():
    args = sys.argv[1:]
    out = OUT
    if "--out" in args:
        k = args.index("--out")
        out = Path(args[k + 1]).resolve()
        del args[k:k + 2]
    names = args or list(LAYERS)
    print(f"读取数据…（输出到 {out}）", flush=True)
    sets = {}
    global CTX
    for name in names:
        t0 = time.time()
        CTX = prepare(name, out, sets)
        print(f"{name}: {CTX['cols']}×{CTX['rows']} 块，每像素 {CTX['mpp']} 米", flush=True)
        # 出图并行（fork 进程共享已读入的数据）；每块只裁自己范围内的土地覆盖、只画范围内的要素
        import multiprocessing as mp
        tiles = [(r, c) for r in range(CTX["rows"]) for c in range(CTX["cols"])]
        with mp.get_context("fork").Pool(12) as pool:
            for k, _ in enumerate(pool.imap_unordered(render_tile, tiles, chunksize=4)):
                if (k + 1) % 100 == 0:
                    print(f"  {k + 1}/{len(tiles)} 块", flush=True)
        print(f"  {name} 用时 {time.time() - t0:.0f} 秒", flush=True)
        # 远景用的缩小级（镜头拉远时不铺几百块原图，见 basemap_pyramid.py）
        import basemap_pyramid
        if name in basemap_pyramid.DEPTH:
            basemap_pyramid.build(name, out)
    print("完成")


if __name__ == "__main__":
    main()
