"""版本 B：按站点历史重建每条线的站点（把删站点方案之前的方案也做一个，理清站点历史变动——
挪位置、改名、撤站——做一个接近正确历史的视频；一般一条路上的站所有线路都停，只有 22 路和 K 线跳站，机场线走高速只停终点）。

站史表：data/lines/station_history.json（由多代理对照原始站序、《吉首市公共交通发展史》、事件表整理复核）
  stations: [{key, names:[{name, from, to, evidence}], aliases, positions:[{lon, lat, from}], removed_after, served, confidence}]
  mapping:  [{line, seq, key, relation}]   relation=error 的原始站点是数据错误，丢弃
用法：export_video_data.py 在 STATION_MODE=history 时调用 rebuild(out, routes, ...)，覆盖每条线的 stops。
"""
import json
import math
import re
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540


_EV_CACHE = {}


def events_base():
    """时间轴里的基础事件（video/src/bus/timeline.ts 的 EVENTS_BASE，按 version.json 选 A、B 两版）：用 tsx 直接读 TS 求值，不靠正则"""
    import subprocess
    v = json.loads((ROOT / "video/src/bus/version.json").read_text()).get("v", "A") if (ROOT / "video/src/bus/version.json").exists() else "A"
    if v not in _EV_CACHE:
        out = subprocess.run(["npx", "--yes", "tsx@4.20.6", str(ROOT / "tools/dump_events.ts")], cwd=ROOT / "video", capture_output=True, text=True, check=True).stdout
        _EV_CACHE[v] = json.loads(out[out.index("["):])
    return _EV_CACHE[v]


def line_years():
    """每个线路版本的年份：它在时间轴里第一次作为新线（add）或改线后的新版本（replace 的后一个）出现的事件日期；
    改线前的旧版本不算（旧版本是更早出现的）。没出现的按 era 字段，现行 = 2026"""
    years = {}
    for e in events_base():
        y = re.search(r"(19|20)\d\d", e.get("date", ""))
        if not y:
            continue
        for lid in list(e.get("add") or []) + [n for _, n in (e.get("replace") or [])]:
            years.setdefault(lid, int(y.group(0)))
    return years


def year_of(lid, v, years):
    if lid in years:
        return years[lid]
    if v["era"].startswith("现行"):
        return 2026
    m = re.search(r"(19|20)\d\d", lid + " " + (v.get("era") or ""))
    return int(m.group(0)) if m else 2026


def express(v):
    return v["label"].startswith("K") or v["label"] in ("22", "机场", "花垣")


def at_year(seq_, y, key="from"):
    """时间线里 y 年有效的那一条（from ≤ y 的最后一条；都比 y 晚就取第一条）"""
    s_ = sorted(seq_, key=lambda e: (e.get(key) or 0))
    best = s_[0]
    for e in s_:
        if (e.get(key) or 0) <= y:
            best = e
    return best


def name_at(st, y):
    names = st.get("names") or []
    if not names:
        return None
    for e in names:
        f0 = e.get("from") or 0
        t1 = e.get("to")
        if f0 <= y and (t1 is None or y <= t1):
            return e["name"]
    return at_year(names, y)["name"]


def pos_at(st, y):
    ps = st.get("positions") or []
    if not ps:
        return None
    e = at_year(ps, y)
    return np.array([(e["lon"] - LON0) * KX, (e["lat"] - LAT0) * KY])


def exists_at(st, y, served_years):
    first = min(served_years) if served_years else min([(e.get("from") or 0) for e in st.get("names") or [{"from": 0}]])
    ra = st.get("removed_after")
    return first <= y and (ra is None or y <= ra)


SNAP = [None]   # rebuild 算出的每个站在各线中线上的点（write_stations 用来把站史位置落到路上）

# 站史表里 relation=error 的原始站点：核验员说明只有这几条是真错录（同一站新旧名连列、途经不停、错位重复录入），
# 加上核验时标了 orig_relation 的同表重复列名，要丢；其余 error 是站真实存在、只是原始坐标错，用站史表的位置照画
ERROR_DROP = {("早年-1路", 7), ("2023-08-18-机场巴士", 1), ("现行-吉首19路", 11)}
# 站名来回改、只是合称写法不同的，当别名不当改名（不然片中反复放改名动画）：(站, 这个名字) → 并到前一个名字
NAME_AS_ALIAS = {("S0006", "州交警支队·州公路局"), ("S0173", "州人大")}
# 同一个站在站史表里记成了两个站号的，并成一个（乾州汽车站线路多但要用一个胶囊）
KEY_ALIAS = {"S0018": "S0017"}   # 汽车总站 = 乾州汽车总站


def rebuild(out, routes, log=print):
    hist = json.loads((ROOT / "data/lines/station_history.json").read_text())
    st_by_key = {s["key"]: s for s in hist["stations"]}
    mp = {(m["line"], int(m["seq"])): ({**m, "key": KEY_ALIAS[m["key"]]} if m.get("key") in KEY_ALIAS else m) for m in hist["mapping"]}
    # 手工补的线路版本（routes_patch.json）：站序是从别的线截的，按 copy_of 对到原线的映射
    for lid, r in routes.items():
        cp = r.get("copy_of")
        if cp:
            for i in range(len(r["stops"])):
                if (cp["line"], cp["seq0"] + i) in mp:
                    mp[(lid, i)] = {**mp[(cp["line"], cp["seq0"] + i)], "line": lid, "seq": i}
    years = line_years()
    yr = {lid: year_of(lid, v, years) for lid, v in out.items()}
    # 每个站被哪些年份的线停（存在区间用）
    served_years = {}
    for (lid, seq), m in mp.items():
        if (m.get("relation") == "error" and (m.get("orig_relation") or (lid, seq) in ERROR_DROP)) or m.get("key") not in st_by_key:
            continue
        if lid in out:
            served_years.setdefault(m["key"], []).append(yr[lid])
    canon_now = {k: name_at(s, 2026) for k, s in st_by_key.items()}
    miss = drop = rawpos = 0
    for lid, v in out.items():
        if "parent" in v:
            v["stops"] = []
            continue
        r = routes.get(lid)
        if not r:
            continue
        y = yr[lid]
        C = np.array(v["pts"])
        ring = np.linalg.norm(C[0] - C[-1]) < 150
        stops, prev = [], 0
        from community3_road import COMMUNITY3, community3_stop_windows
        stop_windows = community3_stop_windows(C) if lid == COMMUNITY3 else {}
        for seq, s in enumerate(r["stops"]):
            m = mp.get((lid, seq))
            if not m or m.get("key") not in st_by_key:
                miss += 1
                continue
            if m.get("relation") == "error" and (m.get("orig_relation") or (lid, seq) in ERROR_DROP):
                drop += 1
                continue
            st = st_by_key[m["key"]]
            q = pos_at(st, y)
            if q is None:
                if s.get("lon") is None:
                    miss += 1
                    continue
                q = np.array([(s["lon"] - LON0) * KX, (s["lat"] - LAT0) * KY])
            lo = max(0, prev - 30) if ring else 0
            dq = np.sqrt(((C[lo:] - q) ** 2).sum(1))
            nearw = np.where(dq <= 120)[0]
            if ring and len(nearw):
                j0 = nearw[0]; j1 = j0
                while j1 + 1 < len(dq) and dq[j1 + 1] <= 120:
                    j1 += 1
                k = lo + j0 + int(np.argmin(dq[j0:j1 + 1]))
            else:
                k = lo + int(np.argmin(dq))
            if s["name"] in stop_windows:
                start, end = stop_windows[s["name"]]
                k = start + int(np.argmin(((C[start:end + 1] - q) ** 2).sum(1)))
            if ((C[k] - q) ** 2).sum() > 150 ** 2:
                k = int(np.argmin(((C - q) ** 2).sum(1)))
                if ((C[k] - q) ** 2).sum() > 150 ** 2 and s.get("lon") is not None:
                    # 站史给的统一位置离这条线太远（这条线当年走的是旁边另一条路）：改用这条线自己站序里的坐标
                    q = np.array([(s["lon"] - LON0) * KX, (s["lat"] - LAT0) * KY])
                    k = int(np.argmin(((C - q) ** 2).sum(1)))
                    rawpos += 1
                if ((C[k] - q) ** 2).sum() > 150 ** 2:
                    miss += 1
                    continue
            else:
                prev = k
            nm = name_at(st, y) or s["name"]
            stops.append({"name": nm, "cname": canon_now[m["key"]] or nm, "raw": s["name"], "i": int(k), "hist": [],
                          "sid": m["key"], "ax": round(float(q[0]), 1), "ay": round(float(q[1]), 1)})
        if not ring:
            stops.sort(key=lambda x: x["i"])
        # 同一条线相邻两个是同一个站（站序里新旧名都列了）：只留一个；不同站号但沿线相距 15 米以内（同一个点记了两个站号，
        # 例如乾州汽车总站 / 汽车总站）：也只留前一个，画面上不叠两个点
        cumv = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
        dd = []
        for st_ in stops:
            if dd and (dd[-1]["sid"] == st_["sid"] or abs(cumv[st_["i"]] - cumv[dd[-1]["i"]]) < 15):
                continue
            dd.append(st_)
        v["stops"] = dd
    # 一条路上的站所有线都停（22 路、K 线、机场线除外，它们只在两头补终点站）
    trees = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items()}

    def direction(lid, k):
        P = out[lid]["pts"]
        a, b = max(0, k - 3), min(len(P) - 1, k + 3)
        d = np.array(P[b]) - np.array(P[a])
        return d / (np.linalg.norm(d) or 1.0)

    # 每个站的"路向"：取停它的某条线在这一点的走向
    road_dir = {}
    for lid, v in out.items():
        for st_ in v["stops"]:
            road_dir.setdefault(st_["sid"], direction(lid, st_["i"]))
    added = 0
    for lid, v in out.items():
        if "parent" in v:
            continue
        y = yr[lid]
        have = {st_["sid"] for st_ in v["stops"]}
        P = np.array(v["pts"])
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        for key, st in st_by_key.items():
            if key in have or key not in road_dir or not exists_at(st, y, served_years.get(key, [])):
                continue
            q = pos_at(st, y)
            if q is None:
                continue
            dist, k = trees[lid].query(q)
            if dist > 25:
                continue
            k = int(k)
            if express(v) and min(cum[k], cum[-1] - cum[k]) > 150:
                continue
            if abs(float(np.dot(direction(lid, k), road_dir[key]))) < math.cos(math.radians(35)):
                continue
            if any(abs(cum[o["i"]] - cum[k]) < 60 for o in v["stops"]):
                continue
            v["stops"].append({"name": name_at(st, y), "cname": canon_now[key], "raw": name_at(st, y), "i": k, "hist": [],
                               "sid": key, "ax": round(float(q[0]), 1), "ay": round(float(q[1]), 1), "implied": True})
            added += 1
        ring = np.linalg.norm(P[0] - P[-1]) < 150
        if not ring:
            v["stops"].sort(key=lambda x: x["i"])
    # 站点位置落到路上（审查：站史表的位置常在站前广场、路边建筑上，火车站离路中线 53 米；渲染时各线都离它 40 米以上，
    # 被判成走旁边另一条路，大换乘站拆成一个个单点）：每个站的位置改成停靠各线中线上最近点的中位数（相距 80 米以内的一起算，挪过位的站各年代分开）
    near_pts = {}
    for lid, v in out.items():
        if "parent" in v:
            continue
        P_ = np.array(v["pts"])
        for st_ in v["stops"]:
            near_pts.setdefault(st_["sid"], []).append(P_[st_["i"]])
    snapped = 0
    for lid, v in out.items():
        if "parent" in v:
            continue
        P_ = np.array(v["pts"])
        for st_ in v["stops"]:
            own = P_[st_["i"]]
            ps = [q for q in near_pts.get(st_["sid"], []) if np.linalg.norm(q - own) < 80]
            if ps:
                m_ = np.median(np.array(ps), axis=0)
                if abs(st_["ax"] - m_[0]) + abs(st_["ay"] - m_[1]) > 1:
                    snapped += 1
                st_["ax"], st_["ay"] = round(float(m_[0]), 1), round(float(m_[1]), 1)
    # 相邻两站太近（同一条线上相邻、不同站号、沿线不到 50 米）：把停靠线少的那个站沿这条线挪开到 60 米
    # （「往前面挪开一点」；B 版不抽稀，靠挪开避免点叠点。挪的是站本身，所有停它的线一起动）
    nlines = {}
    for lid, v in out.items():
        if "parent" not in v:
            for st_ in v["stops"]:
                nlines.setdefault(st_["sid"], set()).add(lid)
    shift = {}
    for lid, v in out.items():
        if "parent" in v or len(v["stops"]) < 2:
            continue
        P_ = np.array(v["pts"])
        cum_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P_, axis=0), axis=1))])
        st = v["stops"]
        for j in range(1, len(st)):
            a_, b_ = st[j - 1], st[j]
            if a_["sid"] == b_["sid"] or a_["sid"] in shift or b_["sid"] in shift:
                continue
            gap = cum_[b_["i"]] - cum_[a_["i"]]
            if not (0 <= gap < 50):
                continue
            mv_, fix_, sign = (b_, a_, 1) if len(nlines.get(b_["sid"], ())) <= len(nlines.get(a_["sid"], ())) else (a_, b_, -1)
            lim = (cum_[st[j + 1]["i"]] - 30 if j + 1 < len(st) else cum_[-1]) if sign > 0 else (cum_[st[j - 2]["i"]] + 30 if j >= 2 else 0.0)
            target = cum_[fix_["i"]] + sign * 60
            target = min(target, lim) if sign > 0 else max(target, lim)
            k_new = int(np.clip(np.searchsorted(cum_, target), 0, len(P_) - 1))
            if abs(cum_[k_new] - cum_[fix_["i"]]) <= abs(gap) + 5:
                continue   # 前后都没地方挪
            shift[mv_["sid"]] = P_[k_new] - np.array([mv_["ax"], mv_["ay"]])
    nudged = 0
    if shift:
        for lid, v in out.items():
            if "parent" in v:
                continue
            P_ = np.array(v["pts"]); tr_ = cKDTree(P_)
            for st_ in v["stops"]:
                d_ = shift.get(st_["sid"])
                if d_ is None:
                    continue
                q_ = np.array([st_["ax"], st_["ay"]]) + d_
                dist_, k_ = tr_.query(q_)
                if dist_ < 40:
                    st_["i"] = int(k_)
                st_["ax"], st_["ay"] = round(float(q_[0]), 1), round(float(q_[1]), 1)
                near_pts_k = near_pts.get(st_["sid"])
                nudged += 1
            if np.linalg.norm(P_[0] - P_[-1]) >= 150:
                v["stops"].sort(key=lambda x: x["i"])
        for k_, d_ in shift.items():
            if k_ in near_pts:
                near_pts[k_] = [np.asarray(q) + d_ for q in near_pts[k_]]
    log(f"版本 B 站点挪开：{len(shift)} 个站沿线挪开（相邻站不到 50 米），涉及 {nudged} 个停靠")
    SNAP[0] = {k_: np.array(v_) for k_, v_ in near_pts.items()}
    log(f"版本 B 站史：{len(st_by_key)} 个物理站点；原始站点改用线路自己坐标 {rawpos} 个、仍对不上 {miss} 个、数据错误丢弃 {drop} 个；一条路上都停补站 {added} 个；站点位置落到路中线上 {snapped} 处")


# 两版都永久删掉的站名（城中城、九福堂不管什么线路都删）：站名时间线里这一段并到相邻的名字上，画面上永远不出现
NEVER_SHOW = {"城中城", "九福堂"}
Y0, Y1 = 1975, 2026   # 视频的年份范围：1975 年以前的改名不算变动（开头直接用 1975 年的名字）


def _timeline(st):
    """一个站的名字时间线 [(名字, 起始年, 是否估计)]：去掉永不显示的名字；1975 年以前就换掉的名字只留 1975 年那一个；同名相邻合并"""
    ns = sorted([e for e in (st.get("names") or []) if e.get("name")], key=lambda e: (e.get("from") or 0))
    keep = [e for i, e in enumerate(ns) if e["name"] not in NEVER_SHOW and not (i > 0 and (st.get("key"), e["name"]) in NAME_AS_ALIAS)]
    if not keep:
        return []
    first_from = int(ns[0].get("from") or 0)
    out = []
    for i, e in enumerate(keep):
        f0 = int(e.get("from") or 0)
        if i == 0:
            f0 = min(f0, first_from)
        if out and out[-1][0] == e["name"]:
            continue
        if out and f0 <= max(Y0, out[0][1]):
            # 这个名字在开头年份之前（含）就已经取代前一个：开头直接用它
            out[-1] = (e["name"], out[-1][1], bool(e.get("estimated", True)))
            continue
        out.append((e["name"], f0, bool(e.get("estimated", True))))
    return [x for x in out if x[1] <= Y1] or out[:1]


def _positions(st, first):
    """位置时间线 [[x, y, 起始年]]：60 米内的「挪位」当成定位误差合并；第一段从站点出现就有"""
    ps = sorted([e for e in (st.get("positions") or []) if e.get("lon") is not None], key=lambda e: (e.get("from") or 0))
    out = []
    for e in ps:
        x, y, f0 = (e["lon"] - LON0) * KX, (e["lat"] - LAT0) * KY, int(e.get("from") or 0)
        if f0 > Y1:
            continue
        if not out:
            out.append([round(x, 1), round(y, 1), min(f0, first)])
            continue
        if math.hypot(x - out[-1][0], y - out[-1][1]) <= 60:
            continue
        if f0 <= max(Y0, out[0][2]):
            out[-1] = [round(x, 1), round(y, 1), out[-1][2]]
            continue
        out.append([round(x, 1), round(y, 1), f0])
    return out


def timeline_events():
    """时间轴（EVENTS_BASE）每个事件的 (年份, 新开, 换版本 [(旧,新)], 停运)"""
    res = []
    for e in events_base():
        y = re.search(r"(19|20)\d\d", e.get("date", ""))
        res.append((int(y.group(0)) if y else 2026, list(e.get("add") or []), [tuple(x) for x in (e.get("replace") or [])], list(e.get("close") or [])))
    return res


def relocation_paths(positions, serving):
    """每次迁站用一段同时经过新旧站址的道路；两端分别投影到线段上。"""
    sites = np.array([p[:2] for p in positions])
    candidates = []
    for line, stop_i in serving:
        track = np.asarray(line["pts"][max(0, stop_i - 150):stop_i + 151], dtype=float)
        if len(track) < 2:
            continue
        seg = np.diff(track, axis=0)
        lengths2 = np.sum(seg * seg, axis=1)
        hits = []
        for site in sites:
            frac = np.clip(np.sum((site - track[:-1]) * seg, axis=1) / np.maximum(lengths2, 1e-9), 0, 1)
            xy = track[:-1] + frac[:, None] * seg
            dist = np.linalg.norm(xy - site, axis=1)
            i = int(np.argmin(dist))
            hits.append((dist[i], i + frac[i], xy[i]))
        candidates.append((track, hits))
    # 独立选址，避免平均掉两个相距不到 150 米、但确实先后使用的站台。
    for i, p in enumerate(positions):
        if candidates:
            dist, _, xy = min((hits[i] for _, hits in candidates), key=lambda hit: hit[0])
            if dist <= 40:
                p[:2] = xy.round(1).tolist()
    paths = []
    for i in range(len(positions) - 1):
        start, end = positions[i][:2], positions[i + 1][:2]
        middle = []
        # 优先用两头都经过的线路，避免把只在旧站路口转弯的线路当作迁移方向。
        if candidates:
            track, hits = min(candidates, key=lambda item: max(item[1][i][0], item[1][i + 1][0]))
            (d0, a, _), (d1, b, _) = hits[i:i + 2]
            if max(d0, d1) <= 40:
                lo, hi = sorted((a, b))
                middle = track[math.floor(lo) + 1:math.ceil(hi)]
                if b < a:
                    middle = middle[::-1]
        points = np.array([start, *middle, end])
        cumulative = np.r_[0., np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
        progress = cumulative / max(cumulative[-1], 1e-9)
        paths.append([[round(x, 1), round(y, 1), round(u, 6)] for (x, y), u in zip(points, progress)])
    return paths


def write_stations(out, path, log=print, events=True):
    """版本 B 的站点年份表（video/public/stations.json）和站点变动事件（video/src/bus/stchg.json）。
    站点变动要像时间线一样写进视频——镜头去到站点位置，放改名或撤站的动画（不要右边一栏）；
    开头的站用老站名，随着时间线一点点变。所以：每次改名、挪位、撤站按估计年份插进时间轴（插在第一个不早于这一年的事件前面）；
    当时画面上有线停这个站的，单独做一个变动事件（相近的几个站同一个镜头，一个一个放动画）；画面上看不到的，那一年开头静默生效。"""
    hist = json.loads((ROOT / "data/lines/station_history.json").read_text())
    st_by_key = {s["key"]: s for s in hist["stations"]}
    used = {}
    for lid, v in out.items():
        for s in v.get("stops", []):
            if s.get("sid") in st_by_key:
                used.setdefault(s["sid"], []).append((v, s["i"]))
    stations, changes = {}, []
    for key in sorted(used):
        st = st_by_key[key]
        tl = _timeline(st)
        if not tl:
            continue
        first = tl[0][1]
        P = _positions(st, first)
        # 固定站采用停靠点中位数；迁站用各年代各自的路面位置。
        paths = relocation_paths(P, used[key]) if len(P) > 1 else None
        npk = SNAP[0].get(key) if SNAP[0] else None
        if paths is None and npk is not None and len(npk):
            for q in P:
                dd_ = np.linalg.norm(npk - np.array(q[:2]), axis=1)
                if (dd_ < 150).any():
                    m_ = np.median(npk[dd_ < 150], axis=0)
                    q[0], q[1] = round(float(m_[0]), 1), round(float(m_[1]), 1)
        rm = st.get("removed_after")
        rm = int(rm) if rm is not None else None
        if rm is not None and rm + 1 <= max(Y0, first):
            continue   # 视频开始以前就撤了
        stations[key] = {"n": [[a, b, c] for a, b, c in tl], "p": P, "first": first, "rm": rm if (rm is not None and rm < Y1) else None}
        # 部分坐标随新名资料换用，无法据此推断站台实际迁移。
        name_site_years = [p["from"] for p in st["positions"] if p.get("reference_at_rename")]
        if name_site_years:
            stations[key]["siteAtRename"] = name_site_years
        if paths and any(q[2] not in name_site_years for q in P[1:]):
            stations[key]["movePaths"] = paths
        pos_at = lambda y: next((q for q in reversed(P) if q[2] <= y), P[0]) if P else None
        for (a0, _, _), (a1, y1, e1) in zip(tl, tl[1:]):
            q = pos_at(y1 if y1 in name_site_years else y1 - 1)
            changes.append({"y": y1, "k": key, "t": "rename", "a": a0, "b": a1, "e": e1, "px": q[0] if q else None, "py": q[1] if q else None})
        for p0, p1 in zip(P, P[1:]):
            if p1[2] in name_site_years:
                continue
            nm = next((a for a, y, _ in reversed(tl) if y <= p1[2]), tl[0][0])
            changes.append({"y": p1[2], "k": key, "t": "move", "a": nm, "b": "", "e": True, "px": p0[0], "py": p0[1], "nx": p1[0], "ny": p1[1]})
        if rm is not None and rm < Y1:
            nm = next((a for a, y, _ in reversed(tl) if y <= rm), tl[0][0])
            q = pos_at(rm)
            changes.append({"y": rm + 1, "k": key, "t": "remove", "a": nm, "b": "", "e": bool(st.get("removal_estimated", True)), "px": q[0] if q else None, "py": q[1] if q else None})
    changes.sort(key=lambda c: (c["y"], {"rename": 0, "move": 1, "remove": 2}[c["t"]], c["a"]))
    for c in changes:
        c["id"] = f"{c['k']}|{c['t']}|{c['y']}"
    # ---------- 站点变动事件：插在第一个不早于变动年份的事件前面；当时画面上有线停这个站才做动画 ----------
    evs = timeline_events()
    years = [y for y, _, _, _ in evs]
    active, before = set(), []
    for y, adds, reps, closes in evs:
        before.append(set(active))
        for o, n in reps:
            active.discard(o); active.add(n)
        for a in adds:
            active.add(a)
        for c in closes:
            active.discard(c)
    before.append(set(active))   # 全部事件之后（现行全网之前）
    stops_of = {lid: {s.get("sid") for s in v.get("stops", [])} for lid, v in out.items() if "parent" not in v}
    groups = {}
    seen_txt = set()
    for c in changes:
        kb = next((i for i, y in enumerate(years) if y >= c["y"]), len(evs))
        c["before"] = kb
        vis = c["px"] is not None and any(c["k"] in stops_of.get(l, ()) for l in before[kb])
        txt = (c["y"], c["t"], c["a"], c["b"])
        if not events or not vis or txt in seen_txt:   # 版本 A 不放站点变动动画；画面上看不到，或同一年同样的变动（站史表里同一个站记了两次）：静默生效
            c["show"] = False
            continue
        seen_txt.add(txt)
        c["show"] = True
        groups.setdefault((kb, c["y"]), []).append(c)
    events = []
    for (kb, y), items in sorted(groups.items()):
        # 相近的站同一个镜头：框得下（约 3000 × 1700 米）就并在一起
        rest = sorted(items, key=lambda c: c["px"])
        clusters = []
        while rest:
            cl = [rest.pop(0)]
            changed = True
            while changed:
                changed = False
                for c in list(rest):
                    xs = [q["px"] for q in cl + [c]] + [q["nx"] for q in cl + [c] if q.get("nx") is not None]
                    ys = [q["py"] for q in cl + [c]] + [q["ny"] for q in cl + [c] if q.get("ny") is not None]
                    if max(xs) - min(xs) <= 3000 and max(ys) - min(ys) <= 1700:
                        cl.append(c); rest.remove(c); changed = True
            clusters.append(cl)
        # 镜头路线：从最西边的一组开始，每次去最近的下一组
        order, cur = [], None
        while clusters:
            cen = [(sum(q["px"] for q in cl) / len(cl), sum(q["py"] for q in cl) / len(cl)) for cl in clusters]
            i = min(range(len(clusters)), key=lambda j: cen[j][0] if cur is None else math.hypot(cen[j][0] - cur[0], cen[j][1] - cur[1]))
            cur = cen[i]
            cl = clusters.pop(i)
            cl.sort(key=lambda q: (q["px"], -q["py"]))
            order.append(cl)
        for cl in order:
            est = any(q["e"] for q in cl)
            events.append({"before": kb, "date": ("约" if est else "") + str(y),
                           "items": [{k_: q[k_] for k_ in ("id", "k", "t", "a", "b", "y", "e", "px", "py", "nx", "ny") if q.get(k_) is not None} for q in cl]})
    Path(path).write_text(json.dumps({"stations": stations, "changes": [{k_: c[k_] for k_ in ("id", "y", "k", "t", "a", "b", "e", "show")} for c in changes]}, ensure_ascii=False, separators=(",", ":")))
    (ROOT / "video/src/bus/stchg.json").write_text(json.dumps({"events": events}, ensure_ascii=False, indent=0))
    nshow = sum(c["show"] for c in changes)
    log(f"版本 B 站点年份表：{len(stations)} 个站；改名 {sum(c['t'] == 'rename' for c in changes)}、挪位 {sum(c['t'] == 'move' for c in changes)}、撤站 {sum(c['t'] == 'remove' for c in changes)}；"
        f"画面上放动画的 {nshow} 处，分成 {len(events)} 个站点变动事件；其余 {len(changes) - nshow} 处当时画面上没有线停，静默生效 → {path}")


def line_spans():
    """每个线路版本在片中出现的年份区间：开始 = 第一次出现的事件年份；结束 = 被替换或停运那个事件的年份（一直到现在的线 = 2026）"""
    start, end = {}, {}
    for y, adds, reps, closes in timeline_events():
        for a in adds:
            start.setdefault(a, y)
        for o, n in reps:
            start.setdefault(n, y)
            end.setdefault(o, y)
        for c in closes:
            end.setdefault(c, y)
    return start, end


def thin_by_era(out, log=print, THIN=220.0):
    """版本 A 的 220 米抽稀，按年代、并站不删线（审查 STN-F3：以前抽稀不看年代，2025 年才有的一条线的终点站就能挤掉 1975 年起
    十几条线停的大换乘站；被挤掉的站直接从所有线上删掉，这些线在那一段一个站都没有）。
    - 每个站的存在区间 = 停它的线路版本在片中的区间；两站只在同时出现在画面上的年代才算冲突；
    - 优先级 = 停靠线数 × 存在年数（不是终点站绝对优先）；终点站不删；比它晚出现的站不能顶替它；
    - 被挤掉的站：停它的线从保留站 25 米内经过的，改挂到保留站（站号、位置、名字都用保留站的）；够不着的那条线保留原站。"""
    hist = json.loads((ROOT / "data/lines/station_history.json").read_text())
    st_by_key = {s["key"]: s for s in hist["stations"]}
    start, end = line_spans()
    years = line_years()
    trees = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items() if "parent" not in v}
    yr = {lid: year_of(lid, v, years) for lid, v in out.items()}
    info = {}
    for lid, v in out.items():
        if "parent" in v or not v["stops"]:
            continue
        s0, e0 = start.get(lid, yr[lid]), end.get(lid, 2026)
        for j, st in enumerate(v["stops"]):
            g = info.setdefault(st["sid"], {"lines": set(), "term": False, "pos": [], "first": 9999, "last": 0})
            g["lines"].add(lid)
            g["first"] = min(g["first"], s0)
            g["last"] = max(g["last"], e0)
            g["pos"].append((s0, np.array([st["ax"], st["ay"]], float)))
            if j == 0 or j == len(v["stops"]) - 1:
                g["term"] = True
    for g in info.values():
        g["a"] = max(g["pos"], key=lambda t: t[0])[1]   # 最新年代那条线给的位置
        g["score"] = len(g["lines"]) * (g["last"] - g["first"] + 1)
    order = sorted(info, key=lambda k_: (-info[k_]["score"], str(k_)))
    kept, dropped = [], {}
    for k_ in order:
        g = info[k_]
        conf = None
        if not g["term"]:
            for kk in kept:
                h = info[kk]
                if np.linalg.norm(g["a"] - h["a"]) > THIN:
                    continue
                if max(g["first"], h["first"]) > min(g["last"], h["last"]):
                    continue   # 两站不同时出现在画面上，不算冲突
                if h["first"] > g["first"]:
                    continue   # 保留站比这个站晚出现：早年那几年没法顶替
                if any(trees[l].query(h["a"])[0] < 25 for l in g["lines"]) or any(trees[l].query(g["a"])[0] < 25 for l in h["lines"]):
                    conf = kk
                    break
        if conf is None:
            kept.append(k_)
        else:
            dropped[k_] = conf
    moved = kept_line = 0
    for lid, v in out.items():
        if "parent" in v or not v["stops"]:
            continue
        have = {st["sid"] for st in v["stops"]}
        new = []
        for st in v["stops"]:
            t = dropped.get(st["sid"])
            if t is None:
                new.append(st)
                continue
            d, kk = trees[lid].query(info[t]["a"])
            if d >= 25:
                new.append(st)   # 这条线够不着保留站：保留原站
                kept_line += 1
                continue
            if t in have:
                continue          # 这条线本来就停保留站
            nm = name_at(st_by_key[t], yr[lid]) if t in st_by_key else st["name"]
            cn = name_at(st_by_key[t], 2026) if t in st_by_key else st.get("cname", nm)
            new.append({**st, "sid": t, "i": int(kk), "ax": round(float(info[t]["a"][0]), 1), "ay": round(float(info[t]["a"][1]), 1),
                        "name": nm, "cname": cn, "merged_from": st["sid"]})
            have.add(t)
            moved += 1
        P = np.array(v["pts"])
        if np.linalg.norm(P[0] - P[-1]) >= 150:
            new.sort(key=lambda x: x["i"])
        dd = []
        for st in new:
            if dd and dd[-1]["sid"] == st["sid"]:
                continue
            dd.append(st)
        v["stops"] = dd
    log(f"版本 A 抽稀（按年代、并站不删线）：{len(info)} 个站，保留 {len(kept)}，省略 {len(dropped)}；停靠改挂到保留站 {moved} 处，够不着保留站、原站保留 {kept_line} 处")
