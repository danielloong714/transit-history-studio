"""重叠线路并排：几条线走同一段路时，像地铁线路图那样平行错开，不叠在一起。

做法（屏幕无关，结果以"车道号"存，渲染时乘以线宽间距）：
1. 每条线的路径按 15 米重采样。
2. 对每个采样点，找出其它线路在 25 米内、走向相近（夹角 < 35°）的点，得到"这里同走的线路集合"。
3. 集合按全局固定顺序排（LINE_ORDER），本线在集合里的位置减去中心，就是这个点的车道号
   （3 条线同走：-1、0、+1；2 条：-0.5、+0.5）。
4. 车道号沿路径做滑动平均（约 150 米），线路汇合、分开的地方平滑过渡，不会跳。
5. 渲染时，点沿路径法线方向偏移 车道号 × 间距（像素）。

输出 data/lines/bundled.json：{线路id: {"pts": [[lon,lat],…], "lane": [float,…]}}
用法：.venv/bin/python tools/bundle_offsets.py [线路id …]（不给就用 CITY_LINES）
"""
import json
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
STEP = 15.0       # 重采样间距，米
NEAR = 32.0       # 认为"同走一条路"的距离，米（上下行分开画的路相距十几到三十米，要算作同一条）
ANGLE = math.radians(35)
LOOK = 20         # 判断去向时往前后各看多少个采样（20 × 15 米 = 300 米）
SMOOTH = 14       # 滑动平均窗口（采样点数，约 300 米）

CITY_LINES = ["现行-吉首1路", "现行-2路", "现行-3路", "现行-吉首5路", "现行-吉首6路", "现行-7路", "现行-吉首8路",
              "现行-9路", "现行-吉首10路", "现行-吉首21路", "现行-吉首22路", "现行-吉首23路", "现行-K1路", "现行-吉首K6路"]


def to_xy(pts, lat0):
    k = math.cos(math.radians(lat0)) * 111320
    return np.array([[(x - 109.7) * k, (y - 28.27) * 110540] for x, y in pts])


def to_ll(xy, lat0):
    k = math.cos(math.radians(lat0)) * 111320
    return [[float(x / k + 109.7), float(y / 110540 + 28.27)] for x, y in xy]


def resample(xy):
    if len(xy) < 2:
        return xy
    seg = np.linalg.norm(np.diff(xy, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, int(cum[-1] // STEP) + 1)
    t = np.linspace(0, cum[-1], n)
    return np.column_stack([np.interp(t, cum, xy[:, 0]), np.interp(t, cum, xy[:, 1])])


def headings(xy):
    d = np.gradient(xy, axis=0)
    return np.arctan2(d[:, 1], d[:, 0])


def trim_retrace(xy, near=12.0):
    """线路两头原路折返（终点掉头，出去和回来走同一段路）：重复的那一段剪掉，只画一趟
    （7路起点附近来回两趟，车道和 6路一趟在左一趟在右，压在一起）"""
    from scipy.spatial import cKDTree as _T
    n = len(xy)
    if n < 60:
        return xy
    for _ in range(2):
        n = len(xy)
        h = headings(xy)
        tr = _T(xy)
        # 开头：前面的点离后段（下标相差 50 以上）很近、方向相反 → 是重复段
        k = 0
        while k < n // 3:
            idx = [j for j in tr.query_ball_point(xy[k], near) if abs(j - k) > 50]
            if not idx or not any(math.cos(h[j] - h[k]) < -0.7 for j in idx):
                break
            k += 1
        if k >= 8:
            xy = xy[k:]
        xy = xy[::-1]          # 再对另一头做一遍
    return xy


def group_green_tracks(seq, green, turn_cost):
    """固定城区线的相对次序，将专线作为一个成员插在路口交叉代价最低的位置。"""
    city = [lid for lid in seq if lid not in green]
    shared = [lid for lid in seq if lid in green]
    if len(shared) < 2:
        return seq
    # 绿轨最初位于所有城区线之前。每向后越过一条城区线，只需计算这一次换位的代价差。
    costs = [0.0]
    for lid in city:
        delta = sum(turn_cost.get((g, lid), 0.0) - turn_cost.get((lid, g), 0.0) for g in shared)
        costs.append(costs[-1] + delta)
    # 路口代价相同时，选最接近原先各条专线中间位置的空位。
    old_rank = {lid: k for k, lid in enumerate(seq)}
    middle = np.median([old_rank[g] for g in shared])
    preferred = sum(old_rank[lid] < middle for lid in city)
    rank = min(range(len(costs)), key=lambda k: (round(costs[k], 9), abs(k - preferred)))
    return city[:rank] + shared + city[rank:]


def load_routes():
    """routes.json 加上手工补的线路版本（data/lines/routes_patch.json：版本 B 按出处补的 1975 年 1路、2013 年 9路等）"""
    rs = json.loads((ROOT / "data/lines/routes.json").read_text())
    pp = ROOT / "data/lines/routes_patch.json"
    return rs + (json.loads(pp.read_text()).get("routes", []) if pp.exists() else [])


def early_five_path(path, ring, two):
    """2011 年 5 路经过州武警支队后沿 3 路西段，到 2 路路口右转，至电力桥接回原线。"""
    from shapely.geometry import LineString, Point
    from shapely.ops import substring

    five, three, two = map(LineString, (path, ring, two))
    # 三处均为工程贴路中心线上的 WGS84 点。3 路左环和 2 路在这段都要逆着其点序取线。
    start = Point(109.7258837, 28.3208341)
    junction = Point(109.7270149, 28.3177664)
    end = Point(109.7225015, 28.3165859)
    pieces = [
        substring(five, 0, five.project(start)),
        substring(three, three.project(start), three.project(junction)),
        substring(two, two.project(junction), two.project(end)),
        substring(five, five.project(end), five.length),
    ]
    result = list(pieces[0].coords)
    for piece in pieces[1:]:
        # 交点只接一次；电力桥处原有两线采样相隔几米，接入下一段原有中心线。
        result.extend(list(piece.coords)[1:])
    return result


def main():
    video = sys.argv[1:] == ["--video"]
    if video:
        # 成片用：所有年代的线路版本一起算（同一条路上不同年代的线也记作"同走"），
        # 车道在 Remotion 里按"当时已开通的线"实时排，所以这里只记每段的同走清单。
        skip = ("1路/A1路", "1路延长线", "火车站-矮寨镇", "18（旅游专线）", "碧桂园公交专线外环")  # 机场巴士 2026-11-25 起进视频
        ids = [r["id"] for r in load_routes()
               if not any(s in r["id"] for s in skip) and len(r["path"]) >= 2]
    elif sys.argv[1:] == ["--all"]:
        # 全部现行线路：城区线在前、专线在后；排除重复或残缺的变体
        skip = ("1路/A1路", "1路延长线", "火车站-矮寨镇", "碧桂园公交专线外环")  # 外环和内环是同一条线反着走
        allr = [r["id"] for r in json.loads((ROOT / "data/lines/routes.json").read_text()) if r["id"].startswith("现行-") and not any(s in r["id"] for s in skip)]
        city = [i for i in allr if "专线" not in i or "碧桂园" in i]
        ids = city + [i for i in allr if i not in city]
    else:
        ids = sys.argv[1:] or CITY_LINES
    routes = {r["id"]: r for r in load_routes()}
    mp = ROOT / "data/lines/matched.json"   # 吸附到道路中心线后的几何（tools/match_roads.py）
    matched = json.loads(mp.read_text()) if mp.exists() else {}
    lat0 = 28.27
    L = {}
    for i in ids:
        r = routes.get(i)
        if not r or len(r["path"]) < 2:
            print("跳过", i)
            continue
        path = matched.get(i, r["path"])
        if i == "早年-5路":
            ring, two = "2007-3路左环", "2007-2路"
            path = early_five_path(path, matched.get(ring, routes[ring]["path"]), matched.get(two, routes[two]["path"]))
        elif i == "现行-吉首社区巴士3号线":
            from community3_road import community3_path
            path = community3_path(path, r)
        xy = resample(to_xy(path, lat0))
        if len(xy) > 5:
            k = np.ones(5) / 5
            xy = np.column_stack([np.convolve(np.pad(xy[:, c], 2, mode="edge"), k, mode="valid") for c in (0, 1)])
        xy = trim_retrace(xy)
        L[i] = {"xy": xy, "h": headings(xy)}
    # 上下行走不同道路的回程分支（tools/updown.py）：当成独立的线参与车道分配，在共用道路上占自己的车道
    udp = ROOT / "data/lines/updown.json"
    ud = json.loads(udp.read_text()) if udp.exists() else {}
    # 手工补的回程分支（updown.py 算不出来的，例如 2019 年 6路下行经州民中）：data/lines/updown_patch.json
    upp = ROOT / "data/lines/updown_patch.json"
    for k_, v_ in (json.loads(upp.read_text()) if upp.exists() else {}).items():
        if not k_.startswith("_"):
            ud.setdefault(k_, []).extend(v_)
    for i in list(ids):
        for br in ud.get(i, []):
            if i in L:
                xy = resample(to_xy(br["pts"], lat0))
                if len(xy) >= 2:
                    L[br["id"]] = {"xy": xy, "h": headings(xy)}
                    ids.insert(ids.index(i) + 1, br["id"])
    order = {i: k for k, i in enumerate(ids)}

    # 所有点放进一个网格，加速近邻查找
    cell = NEAR
    grid = {}
    for i, d in L.items():
        for j, (x, y) in enumerate(d["xy"]):
            grid.setdefault((int(x // cell), int(y // cell)), []).append((i, j))

    # 参照方向的分界线（K1 在主干道上线束拧在一起）：原来以正北为界，
    # 吉首主干道多是南北走向，路稍一偏参照方向就来回翻、整束线镜像换边。改成全网线路最少经过的那个方向做分界。
    hs = np.concatenate([np.mod(d_["h"], math.pi) for d_ in L.values()])
    hist, _ = np.histogram(hs, bins=36, range=(0, math.pi))
    sm = np.convolve(np.concatenate([hist[-2:], hist, hist[:2]]), np.ones(5), mode="valid")
    BND = (int(np.argmin(sm)) + 0.5) * math.pi / 36
    print(f"参照方向分界：{math.degrees(BND):.0f}°（0° 朝东，逆时针）")

    def canon(h):
        """统一参照方向：分界方向往逆时针半圈为正向。逆向行驶的线，车道号要取反，才能和同路的顺向线排在同一套车道里。"""
        return 1.0 if ((h - BND) % (2 * math.pi)) < math.pi else -1.0

    # 第一遍：找每个采样点的同走线路，并累计两两之间的"谁偏左"（在共同路段上的去向差之和）
    MATES = {}
    ALLM = {}
    PAIR = {}
    for i, d in L.items():
        n = len(d["xy"])
        mm = []
        for j, (x, y) in enumerate(d["xy"]):
            gx, gy = int(x // cell), int(y // cell)
            best = {}
            both = {}   # 同一条别的线顺向、逆向各一趟（来回走同一段路的线）：两趟都记，参照方向约束都要满足
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for (o, k) in grid.get((gx + dx, gy + dy), []):
                        if o == i:
                            continue
                        ox, oy = L[o]["xy"][k]
                        dd = (ox - x) ** 2 + (oy - y) ** 2
                        if dd > NEAR ** 2:
                            continue
                        dh = abs((L[o]["h"][k] - d["h"][j] + math.pi) % (2 * math.pi) - math.pi)
                        if not (dh < ANGLE or dh > math.pi - ANGLE):
                            continue
                        if o not in best or dd < best[o][0]:
                            best[o] = (dd, (ox, oy), k)
                        key2 = (o, math.cos(L[o]["h"][k] - d["h"][j]) > 0)
                        if key2 not in both or dd < both[key2][0]:
                            both[key2] = (dd, (ox, oy), k)
            mm.append(best)
            ALLM.setdefault(i, []).append(both)
        MATES[i] = mm

    # 参照方向沿线路传递（既不能叠线也不能拧线）：
    # 每个采样点一个参照符号 SG。硬约束：同一地点的同走线参照方向一致（不然反向同路的线会叠在一起）；
    # 软约束：同一条线前后相邻点参照不变（不然整束线在这里镜像换边、拧在一起）。带奇偶的并查集求解，冲突时才断开
    idx_of, base = {}, 0
    for i_, d_ in L.items():
        idx_of[i_] = base; base += len(d_["xy"])
    par = list(range(base)); pty = [0] * base   # pty：和父节点的符号是否相反
    def find(u):
        path = []
        while par[u] != u:
            path.append(u); u = par[u]
        root, acc = u, 0
        for v in reversed(path):
            acc ^= pty[v]; pty[v] = acc; par[v] = root
        return root
    def parity(u):
        find(u); return pty[u] if par[u] != u else 0
    def unite(u, v, opp):
        ru, rv = find(u), find(v)
        pu, pv = parity(u), parity(v)
        if ru == rv:
            return (pu ^ pv) == opp
        par[rv] = ru; pty[rv] = pu ^ pv ^ opp
        return True
    # 所有同走线都是硬约束，按把握程度排序（越平行、越近越先定），冲突的只剩路口斜交的少数点
    hard = []
    for i_, d_ in L.items():
        for j_, both_ in enumerate(ALLM[i_]):
            for (m_, _dir), v_ in both_.items():
                c_ = math.cos(L[m_]["h"][v_[2]] - d_["h"][j_])
                hard.append((-(abs(c_)) + v_[0] / 32 ** 2 * 0.3, idx_of[i_] + j_, idx_of[m_] + v_[2], 0 if c_ > 0 else 1))
    hard.sort(key=lambda t: t[0])
    hard_bad = 0
    FAILED = []
    for w_, u_, v_, o_ in hard:
        if not unite(u_, v_, o_):
            hard_bad += 1
            FAILED.append((u_, v_, w_))
    import os
    if os.environ.get("DEBUG_SG"):
        rev = []
        for i_, d_ in L.items():
            rev += [(i_, j_) for j_ in range(len(d_["xy"]))]
        import collections
        cnt = collections.Counter()
        for u_, v_, w_ in FAILED:
            cnt[(rev[u_][0], rev[v_][0])] += 1
        for kk, c in cnt.most_common(25):
            print("硬约束失败", kk, c)
    # 沿线约束按"同走线多少"从多到少处理：必须断开的地方落在单线路段（单独一条线镜像，画面上看不出来）
    soft = []
    for i_, d_ in L.items():
        mm_ = MATES[i_]
        for j_ in range(len(d_["xy"]) - 1):
            soft.append((-(len(mm_[j_]) + len(mm_[j_ + 1])), i_, j_))
    soft.sort(key=lambda t: t[0])
    breaks = breaks_vis = 0
    for w_, i_, j_ in soft:
        if not unite(idx_of[i_] + j_, idx_of[i_] + j_ + 1, 0):
            breaks += 1
            breaks_vis += w_ < 0
    SG = {}
    for i_, d_ in L.items():
        SG[i_] = [(-1.0 if parity(idx_of[i_] + j_) else 1.0) for j_ in range(len(d_["xy"]))]
    print(f"参照方向传递：同地点冲突 {hard_bad}，沿线断开 {breaks} 处（其中有同走线的 {breaks_vis} 处）")

    # 每条线自己的"去向值"：在统一参照方向下，往前、往后各 LOOK 个采样偏到哪一侧（米，截断 ±80）。
    # 只取决于线路自身，同一段路上的所有线都用同一组数值排序，顺序才一致。
    TEND = {}
    for m, dm in L.items():
        xm, hm = dm["xy"], dm["h"]
        nm = len(xm)
        v = np.zeros(nm)
        for k in range(nm):
            sg_ = SG[m][k]
            T_ = np.array([math.cos(hm[k]), math.sin(hm[k])]) * sg_
            N_ = np.array([-T_[1], T_[0]])
            s_m = 1 if sg_ > 0 else -1          # 沿统一参照方向往前 = 沿本线前进方向乘以符号
            tot = 0.0
            for step in (LOOK, -LOOK):
                q = xm[int(np.clip(k + s_m * step, 0, nm - 1))]
                tot += float(np.clip(np.dot(q - xm[k], N_), -80, 80))
            v[k] = tot
        TEND[m] = v


    for i, d in L.items():
        for j, best in enumerate(MATES[i]):
            sgj = SG[i][j]
            for m, v in best.items():
                PAIR[(i, m, sgj)] = PAIR.get((i, m, sgj), 0.0) + (TEND[i][j] - TEND[m][v[2]])

    # 两两左右关系按参照方向分开算（参照方向翻转时，同一个物理左右在两套参照下符号相反）
    def rel(m, o):
        """+1 参照下 m 在 o 左侧的程度：两套参照的数据合在一起（-1 参照下的同一物理关系符号相反）"""
        # 去向值在统一参照下量，同一地点所有线（不论行驶方向）可直接比较 → 两套直接累加
        r = (PAIR.get((m, o, 1.0), 0.0) - PAIR.get((o, m, 1.0), 0.0)) + (PAIR.get((m, o, -1.0), 0.0) - PAIR.get((o, m, -1.0), 0.0))
        return np.sign(r)

    # 每条线在每套参照方向下一个全局得分：同一段路上直接按得分排，顺序是固定的全序，
    # 线路一进一出也不会让其余线换边（线束拧在一起）
    MATESET = {i: set() for i in L}
    for i in L:
        for best in MATES[i]:
            MATESET[i].update(best)
    SCORE = {m: sum(rel(m, o) for o in MATESET[m]) for m in L}

    # 路口少交叉（灰色线要捋顺得跟电线走线一样，能少交叉就少交叉）：
    # 一条线汇入 / 离开另一条线的地方记一个"进出事件"：它从哪一侧进出（去向值之差，换算到 +1 参照）。
    # 车道顺序和进出侧不一致，路口就要多一次交叉。W[(a, b)] = 希望 a 排在 b 前面（序号小）的事件权重。
    W = {}
    for i, d in L.items():
        mm = MATES[i]
        for j in range(len(mm) - 1):
            for m in set(mm[j]) ^ set(mm[j + 1]):
                k = (mm[j].get(m) or mm[j + 1].get(m))[2]
                jj = j if m in mm[j] else j + 1
                diff = TEND[m][k] - TEND[i][jj]
                w = min(abs(diff) / 40.0, 1.0)
                if w < 0.05:
                    continue
                a, b = (i, m) if diff > 0 else (m, i)
                W[(a, b)] = W.get((a, b), 0.0) + w
    ids_ = sorted(L, key=lambda m: (SCORE[m], order[m]))
    def cost(seq):
        pos = {m: k for k, m in enumerate(seq)}
        return sum(w for (a, b), w in W.items() if pos[a] > pos[b])
    before = cost(ids_)
    # 插入式局部搜索（线性排序问题）：每条线试着挪到别的位置，总交叉权重变小就挪
    nbr = {}
    for (a, b), w in W.items():
        nbr.setdefault(a, {})[b] = nbr.setdefault(a, {}).get(b, 0.0) + w
        nbr.setdefault(b, {})
    seq = ids_[:]
    for _ in range(20):
        improved = False
        for x in list(seq):
            p = seq.index(x)
            rest = seq[:p] + seq[p + 1:]
            # x 放在位置 q 的代价（只和 x 有关的事件）：前面的 y 想排在 x 后面 + 后面的 y 想排在 x 前面
            def wy(y, z):  # 希望 y 排在 z 前面的权重
                return nbr.get(y, {}).get(z, 0.0)
            c = sum(wy(y, x) for y in rest)  # x 在最前时：所有希望排在 x 前面的都违反
            best_q, best_c = 0, c
            for q, y in enumerate(rest, 1):
                c += wy(x, y) - wy(y, x)  # x 挪到 y 后面：y 想在 x 前面的不再违反，x 想在 y 前面的开始违反
                if c < best_c - 1e-9:
                    best_q, best_c = q, c
            cur_c = sum(wy(x, y) for y in rest[:p]) + sum(wy(y, x) for y in rest[p:])
            if best_c < cur_c - 1e-9:
                seq = rest[:best_q] + [x] + rest[best_q:]
                improved = True
        if not improved:
            break
    after = cost(seq)
    print(f"路口进出交叉（加权）：{before:.0f} → {after:.0f}")
    green = set()
    if video:
        from export_video_data import label_kind_color
        for lid in L:
            parent = lid.split("#", 1)[0]
            if label_kind_color(lid, routes[parent]["line"])[1] == "zx":
                green.add(lid)
        seq = group_green_tracks(seq, green, W)
    SCORE = {m: k for k, m in enumerate(seq)}

    def ordered(ms, sg):
        """一段路上几条线的左右顺序：按全局得分排（固定全序）；-1 参照下严格反序，参照方向翻转时画面不变"""
        # 顺序只由位置决定（8路和 5路反向同路叠在一起）：同一地点所有线看到同一个顺序，
        # 不随线自己的行驶方向反转；物理偏移 = (序号 - 中间) × 统一参照法线
        return sorted(ms, key=lambda m: (SCORE[m], order[m]))

    # 第二遍：中心线、车道、同走清单
    out = {}
    for i, d in L.items():
        n = len(d["xy"])
        lanes = np.zeros(n)
        centers = np.zeros((n, 2))
        segs = []  # 游程编码：[起点下标, 终点下标(含), 同走线路(按左右顺序), 参照方向符号]
        for j, (x, y) in enumerate(d["xy"]):
            best = MATES[i][j]
            pts = [(x, y)] + [v[1] for v in best.values()]
            centers[j] = np.mean(pts, axis=0)
            sg = SG[i][j]
            ms = ordered([i] + list(best), sg)
            # 导出的同走清单仍列真实线路，渲染时才能按各自的开停时间取绿轨权重。
            # 计算物理车道时，同段连续的专线合为一个位置；城区线和独行专线各占一轨。
            if green:
                slots = list(dict.fromkeys(None if m in green else m for m in ms))
                pos = slots.index(None if i in green else i)
            else:
                slots = ms
                pos = ms.index(i)
            lanes[j] = (pos - (len(slots) - 1) / 2) * sg
            if segs and segs[-1][2] == ms and segs[-1][3] == sg:
                segs[-1][1] = j
            else:
                segs.append([j, j, ms, sg])
        # 中心线平滑（约 100 米），车道号平滑（约 120 米），汇合和分开处平滑过渡
        # 中心线只做轻微去噪（约 60 米窗口）：贴路优先，转角的圆滑交给渲染时的倒圆角（tools/geom.py）
        if n > 5:
            k5 = np.ones(5) / 5
            centers = np.column_stack([np.convolve(np.pad(centers[:, c], 2, mode="edge"), k5, mode="valid") for c in (0, 1)])
        if n > SMOOTH:
            ker = np.ones(SMOOTH) / SMOOTH
            pad = np.pad(lanes, (SMOOTH // 2, SMOOTH - 1 - SMOOTH // 2), mode="edge")
            lanes = np.convolve(pad, ker, mode="valid")
        out[i] = {"pts": to_ll(centers, lat0), "lane": [round(float(v), 3) for v in lanes]}
        if video:
            out[i]["segs"] = segs
        print(f"{i:<16} {n:>5} 点  最多同走 {int(max(abs(lanes)) * 2 + 1.01) if n else 0} 条")
    fn = "bundled_all.json" if video else "bundled.json"
    (ROOT / "data/lines" / fn).write_text(json.dumps(out, ensure_ascii=False))
    print("→ data/lines/" + fn)


if __name__ == "__main__":
    main()
