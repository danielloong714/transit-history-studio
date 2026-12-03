"""铁路、高铁、机场给 Remotion：video/public/rail.json（开通动画用）。

焦柳线（史称枝柳铁路）、张吉怀高速线：OSM railway=rail 按 name 取出，复线、站线都算进来，
在路段端点组成的图里取相距最远的两端之间的最短路，得到一条连贯的线（米，和底图同一套世界坐标）。
车站、机场位置取 data/lines/anchors.json（已和 OSM、Wikidata 核对过）。
用法：.venv/bin/python tools/export_rail.py
"""
import json
import math
from pathlib import Path

import networkx as nx
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
BBOX = (109.10, 27.70, 110.35, 29.05)  # 四县市整块底图范围（吉首、凤凰、花垣、古丈）
REGION_RAIL = ROOT / "data/region/osm/rail.json"


def m(lon, lat):
    return (round((lon - LON0) * KX, 1), round((lat - LAT0) * KY, 1))


def chain(name, railway="rail"):
    G = nx.Graph()
    for e in json.loads(REGION_RAIL.read_text())["elements"]:
        t = e.get("tags", {})
        if t.get("railway") != railway or t.get("name") != name or not e.get("geometry"):
            continue
        pts = [m(g["lon"], g["lat"]) for g in e["geometry"] if BBOX[0] < g["lon"] < BBOX[2] and BBOX[1] < g["lat"] < BBOX[3]]
        for a, b in zip(pts, pts[1:]):
            G.add_edge(a, b, w=math.dist(a, b))
    G = G.subgraph(max(nx.connected_components(G), key=len)).copy()
    ends = [n for n in G.nodes if G.degree(n) == 1] or list(G.nodes)
    # 相距最远的两个端点之间的最短路：复线和站线会被自然略过
    a, b = max(((p, q) for i, p in enumerate(ends) for q in ends[i + 1:]), key=lambda pq: math.dist(*pq))
    path = nx.shortest_path(G, a, b, weight="w")
    if path[0][1] < path[-1][1]:  # 统一从北往南画
        path = path[::-1]
    return [list(p) for p in path]


def main():
    anc = json.loads((ROOT / "data/lines/anchors.json").read_text())
    out = {
        "jiaoliu": chain("焦柳线"),
        "hsr": chain("张吉怀高速线"),
        # 凤凰磁浮观光快线（2022-07-30 正式开通，9.121 公里 4 站）：OSM railway=monorail + monorail=maglev
        "maglev": chain("凤凰磁浮观光快线", "monorail"),
        "stations": {k: list(m(anc[k]["lon"], anc[k]["lat"])) for k in ("吉首东站", "湘西边城机场")},
    }
    out["stations"]["吉首站"] = list(m(109.7303, 28.3274))
    # 磁浮 4 站：OSM railway=station（"凤凰古城"有国铁和磁浮两个点，取离磁浮线近的那个）
    mag = np.array(out["maglev"])
    nodes = [e for e in json.loads(REGION_RAIL.read_text())["elements"] if e["type"] == "node" and e["tags"].get("railway") == "station"]
    out["maglev_stops"] = []
    for nm in ("凤凰古城", "凤凰迎宾", "凤凰之眼", "凤凰等待"):
        cand = [list(m(e["lon"], e["lat"])) for e in nodes if e["tags"].get("name") == nm]
        if cand:
            best = min(cand, key=lambda q: float(np.min(np.linalg.norm(mag - np.array(q), axis=1))))
            out["maglev_stops"].append({"name": nm, "xy": best})
    out["stations"]["凤凰古城站"] = out["maglev_stops"][0]["xy"] if out["maglev_stops"] else list(mag[0])
    (ROOT / "video/public/rail.json").write_text(json.dumps(out, ensure_ascii=False))
    for k in ("jiaoliu", "hsr", "maglev"):
        P = np.array(out[k])
        print(k, len(P), "点", f"{np.linalg.norm(np.diff(P, axis=0), axis=1).sum() / 1000:.1f} km")


if __name__ == "__main__":
    main()
