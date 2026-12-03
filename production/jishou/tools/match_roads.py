"""地图匹配：把每条线路吸附到 OSM 道路中心线上，让走同一条路的线路几何完全一致。

为什么：高德折线（GCJ 转 WGS 后仍有十几米偏差）、OSM 路径、插值点混在一起，
同一条街上的几条线会差出几十米，画出来歪歪扭扭、并排也对不齐。
吸附后，同一段路上的线路用的是同一串道路节点，后面按车道并排就能整整齐齐。

做法：
1. 路网：OSM 道路（不含高速主线），每条边按 20 米加密，方便就近吸附。
2. 线路路径每 25 米取一个采样点，吸附到 50 米内最近的路网节点（找不到就跳过这个点）。
3. 相邻两个吸附点之间走路网最短路径；如果最短路径比直线长 3 倍以上（吸附到了对岸或平行路），丢掉后一个点。
4. 连成整条节点序列，去掉来回折返的毛刺。

输出 data/lines/matched.json：{线路id: [[lon,lat], …]}（只含路网上的点）
用法：.venv/bin/python tools/match_roads.py [线路id …]（不给就处理 routes.json 里全部线路）
"""
import json
import math
import sys
from pathlib import Path

import networkx as nx
import numpy as np

ROOT = Path(__file__).resolve().parent.parent
LAT0 = 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
SNAP = 50.0
STEP = 25.0
DENSE = 20.0


def xy(lon, lat):
    return ((lon - 109.7) * KX, (lat - LAT0) * KY)


def ll(x, y):
    return (x / KX + 109.7, y / KY + LAT0)


# 道路等级系数：公交优先走主干道。边权 = 长度 × 系数；吸附时小路要多付"距离罚分"。
CLASS = {"trunk": 1.0, "primary": 1.0, "secondary": 1.0, "trunk_link": 1.1, "primary_link": 1.1, "secondary_link": 1.1,
         "tertiary": 1.3, "tertiary_link": 1.3, "unclassified": 2.5, "residential": 2.5, "living_street": 3.0}
SNAP_PENALTY = {1.0: 0.0, 1.1: 0.0, 1.3: 6.0}  # 其余（小路）罚 15 米


def build_graph():
    G = nx.Graph()
    nid = {}

    def node(p, f):
        k = (round(p[0], 1), round(p[1], 1))
        if k in ring:
            p = ring[k]
            k = (round(p[0], 1), round(p[1], 1))
        if k not in nid:
            nid[k] = len(nid)
            G.add_node(nid[k], xy=k, f=f)
        else:
            G.nodes[nid[k]]["f"] = min(G.nodes[nid[k]]["f"], f)
        return nid[k]

    elements = json.loads((ROOT / "data/osm/roads.json").read_text())["elements"]
    # 环岛（junction=roundabout，或直径不到 120 米的闭合环路）收成一个中心点：线路直接穿过中心正常转弯
    ring = {}  # 环岛上的点（取整到 0.1 米）→ 中心点坐标
    # 同一个环岛在 OSM 里常被拆成好几段弧：按共用端点并成一组，整组收成同一个中心点
    # （以前每段弧各收一个中心，线路穿过时在两个中心之间折一下，伟业广场就是这样）
    cand = []
    for e in elements:
        g = e["geometry"]
        closed = len(g) > 4 and g[0] == g[-1]
        if e.get("tags", {}).get("junction") in ("roundabout", "circular") or closed:
            cand.append((e, [xy(q["lon"], q["lat"]) for q in g]))
    key = lambda q: (round(q[0], 1), round(q[1], 1))
    parent_ = list(range(len(cand)))
    def find(i):
        while parent_[i] != i:
            parent_[i] = parent_[parent_[i]]; i = parent_[i]
        return i
    owner = {}
    for ci, (e, pts_) in enumerate(cand):
        for q in (pts_[0], pts_[-1]):
            k = key(q)
            if k in owner:
                parent_[find(ci)] = find(owner[k])
            else:
                owner[k] = ci
    groups = {}
    for ci in range(len(cand)):
        groups.setdefault(find(ci), []).append(ci)
    for g_ in groups.values():
        pts_ = [q for ci in g_ for q in cand[ci][1]]
        cx_, cy_ = sum(x for x, _ in pts_) / len(pts_), sum(y for _, y in pts_) / len(pts_)
        if max(math.dist((cx_, cy_), q) for q in pts_) < 60:
            for ci in g_:
                for q in cand[ci][1]:
                    ring[key(q)] = (cx_, cy_)
                cand[ci][0]["_ring"] = True
    for e in elements:
        hw = e.get("tags", {}).get("highway", "")
        if hw == "motorway" or hw.endswith("_link"):  # 匝道、转弯专用道不要：线路在路口直接转
            continue
        if e.get("_ring"):
            continue
        f = CLASS.get(hw, 2.5)
        pts = [xy(g["lon"], g["lat"]) for g in e["geometry"]]
        for a, b in zip(pts, pts[1:]):
            d = math.dist(a, b)
            n = max(1, int(d // DENSE))
            prev = node(a, f)
            for i in range(1, n + 1):
                q = (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
                cur = node(q, f)
                if cur != prev:
                    L = math.dist(G.nodes[prev]["xy"], G.nodes[cur]["xy"])
                    if not G.has_edge(prev, cur) or G[prev][cur]["w"] > L * f:
                        G.add_edge(prev, cur, w=L * f, d=L)
                prev = cur
    return G


class Index:
    def __init__(self, G, cell=50.0):
        self.G, self.cell, self.grid = G, cell, {}
        for n, d in G.nodes(data=True):
            x, y = d["xy"]
            self.grid.setdefault((int(x // cell), int(y // cell)), []).append(n)

    def nearest(self, p):
        cx, cy = int(p[0] // self.cell), int(p[1] // self.cell)
        best, bd = None, SNAP + 20
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for n in self.grid.get((cx + dx, cy + dy), []):
                    d = math.dist(p, self.G.nodes[n]["xy"])
                    if d > SNAP:
                        continue
                    d += SNAP_PENALTY.get(self.G.nodes[n]["f"], 15.0)
                    if d < bd:
                        best, bd = n, d
        return best


def resample(pts):
    out = [pts[0]]
    acc = 0.0
    for a, b in zip(pts, pts[1:]):
        d = math.dist(a, b)
        while acc + d >= STEP:
            t = (STEP - acc) / d
            a = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            d = math.dist(a, b)
            out.append(a)
            acc = 0.0
        acc += d
    out.append(pts[-1])
    return out


def match(G, idx, path):
    pts = resample([xy(*p) for p in path])
    snaps = []
    for p in pts:
        n = idx.nearest(p)
        if n is not None and (not snaps or snaps[-1][0] != n):
            snaps.append((n, p))
    if len(snaps) < 2:
        return None
    seq = [snaps[0][0]]
    last_p = snaps[0][1]
    for n, p in snaps[1:]:
        try:
            sp = nx.shortest_path(G, seq[-1], n, weight="w")
        except nx.NetworkXNoPath:
            continue
        plen = sum(G[a][b]["d"] for a, b in zip(sp, sp[1:]))
        if plen > 3 * math.dist(last_p, p) + 60:
            continue
        seq += sp[1:]
        last_p = p
    # 去小环：路径第二次经过同一个节点、中间绕的这段不到 500 米（站点坐标偏离道路造成的绕圈），
    # 把这段环剪掉直接走主路。A→B→A 的折返也是这种情况。
    clean, where, cum = [], {}, [0.0]
    for n in seq:
        if clean and clean[-1] == n:
            continue
        if n in where and cum[-1] - cum[where[n]] < 500:
            k = where[n]
            for m in clean[k + 1:]:
                where.pop(m, None)
            clean, cum = clean[:k + 1], cum[:k + 1]
            continue
        if clean:
            cum.append(cum[-1] + math.dist(G.nodes[clean[-1]]["xy"], G.nodes[n]["xy"]))
        where[n] = len(clean)
        clean.append(n)
    clean = corridor_fix(G, clean, pts)
    clean = despur(G, clean)
    return [list(ll(*p)) for p in dejog([G.nodes[n]["xy"] for n in clean])]


def dejog(pts, LJ=50.0, LA=35.0, DEV=30.0):
    """去 Z 字小跳：直路上一段不到 LJ 米的路径横向错开（双幅路两幅之间跳、路口错位），
    前后两段方向一致（差 < 20°），就把这一小段拉成直线。横向错开不超过 DEV 米，地图比例下仍在路上。"""
    P = np.array(pts, float)
    changed = True
    while changed and len(P) > 4:
        changed = False
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        for k in range(1, len(P) - 2):
            m = int(np.searchsorted(cum, cum[k] + LJ, side="right")) - 1
            if m <= k + 1:
                continue
            kb = int(np.searchsorted(cum, cum[k] - LA))
            ma = min(int(np.searchsorted(cum, cum[m] + LA)), len(P) - 1)
            if kb >= k or ma <= m:
                continue
            u_in, u_out, chord = P[k] - P[kb], P[ma] - P[m], P[m] - P[k]
            ang = lambda a, b: math.degrees(abs(math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1])))
            if np.linalg.norm(chord) < 5 or ang(u_in, u_out) > 20 or ang(u_in, chord) > 35:
                continue
            c = chord / np.linalg.norm(chord)
            mid = P[k + 1:m] - P[k]
            lat = np.abs(mid[:, 0] * c[1] - mid[:, 1] * c[0])
            # 中间点横向偏出弦线 4 米以上才算"跳"，最多 DEV 米
            if 4 < lat.max() <= DEV:
                P = np.vstack([P[:k + 1], P[m:]])
                changed = True
                break
    return P.tolist()


NODE_TREE = None


def corridor_fix(G, seq, src, CW=50.0):
    """走廊内重新寻路：吸附结果离原始走向超过 CW 米的路段（采样点被吸到了旁边的平行路上，
    红旗门 9 路绕团结东路就是这样），在"离原始走向 CW 米以内的道路"组成的子路网里重新找最短路替换。
    子路网里找不到路（原始数据本身只是站点连线、附近没有路）就保持原样。"""
    global NODE_TREE
    from scipy.spatial import cKDTree
    if NODE_TREE is None:
        ids = list(G.nodes)
        NODE_TREE = (cKDTree(np.array([G.nodes[n]["xy"] for n in ids])), ids)
    tree, ids = NODE_TREE
    S = np.array(src)
    corr = set()
    for hits in tree.query_ball_point(S, CW):
        corr.update(ids[h] for h in hits)
    for _ in range(20):
        P = np.array([G.nodes[n]["xy"] for n in seq])
        d, _ = cKDTree(S).query(P)
        far = np.where(d > CW + 15)[0]
        if not len(far):
            break
        a = far[0]
        b = a
        while b + 1 < len(P) and d[b + 1] > CW + 15:
            b += 1
        a, b = max(a - 1, 0), min(b + 1, len(P) - 1)
        # 两头往外退到走廊里的点（最多退 15 个点），保证子路网里两头都接得上
        for _k in range(15):
            if seq[a] in corr or a == 0:
                break
            a -= 1
        for _k in range(15):
            if seq[b] in corr or b == len(P) - 1:
                break
            b += 1
        H = G.subgraph(corr | {seq[a], seq[b]})
        try:
            sp = nx.shortest_path(H, seq[a], seq[b], weight="w")
        except (nx.NetworkXNoPath, nx.NodeNotFound):
            # 这一段修不了，把它从下一轮里排除（临时把距离改小）
            S = np.vstack([S, P[a:b + 1]])
            continue
        seq = seq[:a] + sp + seq[b + 1:]
    return seq


def despur(G, seq, R=30.0, LMAX=400.0):
    """去小钩、小绕圈、终点掉头（画面上绝不能出现打钩式的拐弯）。
    路径在 LMAX 米路程内回到离原处 R 米以内（不一定是同一个节点：双幅路掉头、路口毛刺都是这样），
    中间这段换成路网上两点间的最短路；没有更短的正路时（双幅路、回头弯）两头直接连上；
    回到原处的这段碰到线路两头，就是终点掉头或绕圈调头，直接剪掉，线路一条画到终点。"""
    from scipy.spatial import cKDTree
    changed = True
    while changed:
        changed = False
        P = np.array([G.nodes[n]["xy"] for n in seq])
        if len(P) < 4:
            break
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        T = cKDTree(P)
        for i in range(len(P)):
            js = [j for j in T.query_ball_point(P[i], R) if j > i and 30 < cum[j] - cum[i] <= LMAX
                  and np.linalg.norm(P[j] - P[i]) < 0.35 * (cum[j] - cum[i])]   # 排除普通直角转弯
            if not js:
                continue
            j = max(js)
            if cum[i] < 40 or cum[-1] - cum[j] < 40:
                # 终点掉头：保留离端点远的那一侧
                seq = seq[j:] if cum[i] < 40 else seq[:i + 1]
                changed = True
                break
            try:
                sp = nx.shortest_path(G, seq[i], seq[j], weight="w")
            except nx.NetworkXNoPath:
                continue
            L = sum(G[a][b]["d"] for a, b in zip(sp, sp[1:]))
            if L < 0.7 * (cum[j] - cum[i]):
                seq = seq[:i] + sp + seq[j + 1:]
                changed = True
                break
            # 路网里没有更短的正路（双幅路两幅之间来回跳、盘山路的回头弯）：两头相距不到 R 米就直接连上，
            # 地图比例下看不出离路，但不会再画出一个钩
            seq = seq[:i + 1] + seq[j:]
            changed = True
            break
    return seq


def main():
    routes = json.loads((ROOT / "data/lines/routes.json").read_text())
    want = set(sys.argv[1:])
    G = build_graph()
    G = G.subgraph(max(nx.connected_components(G), key=len)).copy()
    idx = Index(G)
    print("路网（加密后）", G.number_of_nodes(), "节点")
    out = {}
    for r in routes:
        if want and r["id"] not in want:
            continue
        if len(r["path"]) < 2:
            continue
        m = match(G, idx, r["path"])
        if m and len(m) >= 2:
            out[r["id"]] = m
        if len(r.get("back_path", [])) >= 2:
            mb = match(G, idx, r["back_path"])
            if mb and len(mb) >= 2:
                out[r["id"] + "#back"] = mb
    (ROOT / "data/lines/matched.json").write_text(json.dumps(out))
    print("匹配", len(out), "条 → data/lines/matched.json")


if __name__ == "__main__":
    main()
