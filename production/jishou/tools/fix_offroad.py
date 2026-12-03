"""全局修"离开道路"的线段（3路、5路在火车桥一带走了一段不存在的路，线必须严格贴底图白色道路）。

对 data/lines/matched.json 里每条线：找出连续离最近道路超过 OFF 米、沿线长度超过 MINLEN 米的段，
前后各扩一点接回道路，用四县市路网的最短路替换。新路比原段长出 RATIO 倍以上的不替换（缺路的地方不大绕），
列在报告里人工处理。先备份 matched.json。
用法：.venv/bin/python tools/fix_offroad.py [--dry]
"""
import json
import math
import shutil
import sys
from pathlib import Path

import networkx as nx
import numpy as np
from scipy.spatial import cKDTree
from shapely.geometry import LineString, Point
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent
ROADS = ROOT / "data/region/osm/roads.json"
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
OFF, MINLEN, RATIO = 25.0, 80.0, 1.6
SKIP_HW = ("footway", "path", "steps", "cycleway", "pedestrian", "track", "construction", "proposed", "bridleway")


def main():
    dry = "--dry" in sys.argv
    r = json.loads(ROADS.read_text())
    _pt = ROOT / "data/osm_patch/roads.json"   # 手工补的道路（OSM 缺的桥）
    if _pt.exists():
        r["elements"] += json.loads(_pt.read_text())["elements"]
    G = nx.Graph()
    geoms = []
    for e in r["elements"]:
        if e["tags"].get("highway", "") in SKIP_HW:
            continue
        pts = [(round((p["lon"] - LON0) * KX, 1), round((p["lat"] - LAT0) * KY, 1)) for p in (e.get("geometry") or [])]
        if len(pts) < 2:
            continue
        geoms.append(LineString(pts))
        for a, b in zip(pts, pts[1:]):
            G.add_edge(a, b, weight=math.dist(a, b))
    # OSM 里相交却不共用节点的路（如火车桥南岸路口）：5 米内的节点连起来
    nodes = list(G.nodes)
    T = cKDTree(np.array(nodes))
    for i, j in T.query_pairs(5.0):
        G.add_edge(nodes[i], nodes[j], weight=math.dist(nodes[i], nodes[j]))
    tree = STRtree(geoms)
    mp = ROOT / "data/lines/matched.json"
    m = json.loads(mp.read_text())
    report, fixed = [], 0
    for lid, ll in m.items():
        P = np.array([((x - LON0) * KX, (y - LAT0) * KY) for x, y in ll])
        if len(P) < 3:
            continue
        # 先按 10 米重采样量离路距离
        seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
        cum = np.concatenate([[0], np.cumsum(seg)])
        t = np.arange(0, cum[-1], 10.0)
        Q = np.column_stack([np.interp(t, cum, P[:, 0]), np.interp(t, cum, P[:, 1])])
        dist = np.array([geoms[tree.nearest(Point(q))].distance(Point(q)) for q in Q])
        off = dist > OFF
        runs, k = [], 0
        while k < len(Q):
            if off[k]:
                a = k
                while k < len(Q) and off[k]:
                    k += 1
                if (k - a) * 10 >= MINLEN:
                    runs.append((max(0, a - 3), min(len(Q) - 1, k + 2)))
            k += 1
        if not runs:
            continue
        newQ, last = [], 0
        changed = False
        for a, b in runs:
            na, nb = nodes[T.query(Q[a])[1]], nodes[T.query(Q[b])[1]]
            try:
                path = nx.shortest_path(G, na, nb, weight="weight")
            except nx.NetworkXNoPath:
                report.append(f"{lid}：离路段 {Q[a].round()}→{Q[b].round()} 路网不通，没改")
                continue
            plen = sum(math.dist(x, y) for x, y in zip(path, path[1:]))
            olen = (b - a) * 10.0
            if plen > olen * RATIO + 50:
                report.append(f"{lid}：离路段 {Q[a].round()}→{Q[b].round()} 原 {olen:.0f} 米，贴路要 {plen:.0f} 米，太绕没改")
                continue
            newQ.extend(Q[last:a + 1].tolist())
            newQ.extend([list(x) for x in path])
            last = b
            changed = True
            report.append(f"{lid}：离路段 {Q[a].round()}→{Q[b].round()} 原 {olen:.0f} 米 → 贴路 {plen:.0f} 米")
        if changed:
            newQ.extend(Q[last:].tolist())
            m[lid] = [[round(x / KX + LON0, 7), round(y / KY + LAT0, 7)] for x, y in newQ]
            fixed += 1
    (ROOT / "out/qa").mkdir(parents=True, exist_ok=True)
    (ROOT / "out/qa/offroad.txt").write_text("离开道路的线段：\n" + "\n".join(report), encoding="utf-8")
    print(f"修了 {fixed} 条线；明细 {len(report)} 条 → out/qa/offroad.txt")
    if not dry:
        shutil.copy(mp, mp.with_suffix(".before_offroad.json"))
        mp.write_text(json.dumps(m))


if __name__ == "__main__":
    main()
