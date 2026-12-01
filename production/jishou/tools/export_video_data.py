"""把线路、站点导出给 Remotion：video/public/lines.json。

坐标：和底图瓦片同一套世界坐标（米，x 向东、y 向北，原点 109.70E 28.27N），见 render_basemap.py。
每条线路版本：
  pts   走廊中心线（米，按 15 米采样）
  segs  同走清单游程 [起, 止, [线路 id…], 参照方向]，车道在 Remotion 里按当时已开通的线实时排
  stops 站点：规范站名、各年代旧名、在 pts 上的下标
  color / label / kind（city 城区线、zx 专线）
用法：.venv/bin/python tools/export_video_data.py
"""
import json
import math
import os
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

import geom
from community3_road import round_community3

ROOT = Path(__file__).resolve().parent.parent
STATION_MODE = os.environ.get("STATION_MODE", "thin")  # thin=版本 A（站史 + 按年代抽稀），history=版本 B（站史、站点变动事件），legacy=旧版 A（猜站规则，备用）
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540

# 方向 B 暖纸山城的线路色（城区线每条一色；专线统一亮绿）
CITY = {"1": "#c8323c", "2": "#2f6db0", "3": "#e0962a", "5": "#7d4b9c", "6": "#cf4a86", "7": "#d4702a", "8": "#3e4a5c",
        "9": "#a8822a", "10": "#2a8f8a", "21": "#a8433a", "22": "#3c84b8", "23": "#6d4c41", "K1": "#6c3fc4", "K6": "#8d5aa8",
        "101": "#6b8e23", "碧桂园": "#a0522d", "S": "#5d6d7e",
        # 审查 UI2-2：11、15、17、18、19、25路原来是兜底灰、23路暖灰，正在讲的线看着像被灰掉的背景线，底栏徽标也分不开
        "11": "#00acc1", "15": "#c2185b", "17": "#3f51b5", "18": "#f4511e", "19": "#00695c", "25": "#827717",
        "S2": "#4e7fa0", "S3": "#8e7d4d"}
ZX = "#1fa64e"

names = json.loads((ROOT / "data/lines/station_names.json").read_text())
CANON, HIST, OLD = {}, {}, set()  # OLD：真正的旧站名（改过名的），视频里按年代显示；别名只是写法不同，统一成规范名
for cur, v in names.items():
    if cur.startswith("_"):
        continue
    for a in v.get("aliases", []) + [h["name"] for h in v.get("history", [])]:
        CANON[a] = cur
    if v.get("history"):
        HIST[cur] = v["history"]
        OLD.update(h["name"] for h in v["history"])


# 相近站名审查出的写法别名（tools/similar_names.py，类似名字二选一合并）
_simp = ROOT / "data/lines/similar_names.json"
if _simp.exists():
    for _a, _k in json.loads(_simp.read_text()).items():
        CANON.setdefault(_a, CANON.get(_k, _k))


# 人工指定的站点位置（data/lines/station_pos.json， 逐个确认）
POS = {k: v["pos"] for k, v in json.loads((ROOT / "data/lines/station_pos.json").read_text(encoding="utf-8")).items() if not k.startswith("_")}


def resample_even(P, source, step=6.0):
    """按实际里程等距采样；每一新点同时保留它在原始线束上的小数下标。"""
    seg = np.linalg.norm(np.diff(P, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, cum[-1], max(2, int(cum[-1] // step) + 1))
    pts = np.column_stack([np.interp(t, cum, P[:, 0]), np.interp(t, cum, P[:, 1])])
    return pts, np.interp(t, cum, source)


def smooth_path(P, step=6.0, sigma_m=50.0):
    """先按 step 米采样，再轻微平滑；保留端点与所有采样点的原始顺序。"""
    from scipy.ndimage import gaussian_filter1d
    Q, source = resample_even(P, np.arange(len(P)), step)
    if len(Q) < 5:
        return Q, source
    sg = sigma_m / step
    S_ = np.column_stack([gaussian_filter1d(Q[:, 0], sg, mode="nearest"), gaussian_filter1d(Q[:, 1], sg, mode="nearest")])
    k = np.arange(len(Q))
    w = np.clip(np.minimum(k, len(Q) - 1 - k) / (2 * sg), 0, 1)[:, None]
    return Q * (1 - w) + S_ * w, source


def appear_order(ids):
    """线路在视频里第一次出现的先后（按 video/src/bus/timeline.ts 的事件顺序；时间轴里没有的现行线排最后）"""
    import re as _re
    src = (ROOT / "video/src/bus/timeline.ts").read_text(encoding="utf-8")
    body = src[src.index("export const EVENTS"):src.index("// 演示片段")]
    seen = []
    for m_ in _re.finditer(r"'([^']+)'", body):
        if m_.group(1) in ids and m_.group(1) not in seen:
            seen.append(m_.group(1))
    rest = sorted((i for i in ids if i not in seen), key=lambda i: (not i.startswith("现行"), i))
    # 回程分支紧跟在主线后面
    order = []
    for i in seen + [r for r in rest if "#" not in r]:
        order.append(i)
        order += [b for b in ids if b.startswith(i + "#")]
    return order + [i for i in ids if i not in order]


def inherit(SM, order, near=15.0, blend=40.0):
    """沿用已画的线形（公交线在路上跑过了，后来的线就沿用已有路径，只挪车道，不用新线自己的路线数据）：
    按开通先后处理，每条线在已有线形 near 米内、同向的点，投影到已有线形的线段上（落在那条曲线上、顺序不乱，
    先来的线定下这条路的形状，后来的线不改它）；不贴的点按离最近贴合点的沿线距离，在 blend 米内平滑过渡过去。"""
    owners, cpts, chead, cline, cidx = [], [], [], [], []
    out = {}
    tree = None
    for lid in order:
        P = SM[lid]
        d_ = np.gradient(P, axis=0); hd = d_ / np.maximum(np.linalg.norm(d_, axis=1, keepdims=True), 1e-9)
        Q = P.copy()
        if tree is not None:
            CP, CH, CL, CI = np.array(cpts), np.array(chead), np.array(cline), np.array(cidx)
            dd, kk = tree.query(P, distance_upper_bound=near)
            ok = np.isfinite(dd)
            kk2 = np.where(ok, kk, 0)
            ok &= np.abs((hd * CH[kk2]).sum(1)) > np.cos(np.radians(35))
            delta = np.zeros_like(P)
            for k in np.where(ok)[0]:
                L_ = out[owners[CL[kk2[k]]]]
                i = CI[kk2[k]]
                best, bd = L_[i], np.inf
                for a_, b_ in ((i - 1, i), (i, i + 1)):
                    if 0 <= a_ and b_ < len(L_):
                        A_, B_ = L_[a_], L_[b_]
                        v = B_ - A_
                        t = np.clip(np.dot(P[k] - A_, v) / max(np.dot(v, v), 1e-9), 0, 1)
                        q = A_ + v * t
                        dq = np.linalg.norm(q - P[k])
                        if dq < bd:
                            best, bd = q, dq
                delta[k] = best - P[k]
            if ok.any():
                cum_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
                snapped = np.where(ok)[0]
                pos = np.searchsorted(snapped, np.arange(len(P)))
                for k in np.where(~ok)[0]:
                    cand = [snapped[j] for j in (pos[k] - 1, pos[k]) if 0 <= j < len(snapped)]
                    j = min(cand, key=lambda c: abs(cum_[c] - cum_[k]))
                    delta[k] = delta[j] * float(np.exp(-(abs(cum_[j] - cum_[k]) / blend) ** 2))
                Q = P + delta
        out[lid] = Q
        d_ = np.gradient(Q, axis=0); hq = d_ / np.maximum(np.linalg.norm(d_, axis=1, keepdims=True), 1e-9)
        owners.append(lid)
        cpts += list(Q); chead += list(hq); cline += [len(owners) - 1] * len(Q); cidx += list(range(len(Q)))
        tree = cKDTree(np.array(cpts))
    return out


def consensus(SM, near=12.0, iters=2):
    """同路的线中心线对齐：每个点和其他线在 near 米内、方向一致（夹角 < 35°，反向也算）的最近点取平均，做 iters 遍，
    再 sigma 20 米轻平滑一次。共用段的几条线于是完全重合，车道偏移后整整齐齐平行；分岔处只有十来米的过渡。"""
    from scipy.ndimage import gaussian_filter1d
    ids = list(SM)
    for _ in range(iters):
        trees = {i: cKDTree(SM[i]) for i in ids}
        heads = {}
        for i in ids:
            d_ = np.gradient(SM[i], axis=0)
            heads[i] = d_ / np.maximum(np.linalg.norm(d_, axis=1, keepdims=True), 1e-9)
        new = {}
        for i in ids:
            A = SM[i]
            acc, cnt = A.copy(), np.ones(len(A))
            for j in ids:
                if j == i:
                    continue
                dd, kk = trees[j].query(A, distance_upper_bound=near)
                ok = np.isfinite(dd)
                if not ok.any():
                    continue
                kk2 = np.where(ok, kk, 0)
                par = np.abs((heads[i] * heads[j][kk2]).sum(1)) > np.cos(np.radians(35))
                m = ok & par
                acc[m] += SM[j][kk2[m]]
                cnt[m] += 1
            new[i] = acc / cnt[:, None]
        SM = new
    out = {}
    for i in ids:
        A = SM[i]
        if len(A) >= 5:
            S_ = np.column_stack([gaussian_filter1d(A[:, 0], 20 / 6, mode="nearest"), gaussian_filter1d(A[:, 1], 20 / 6, mode="nearest")])
            k = np.arange(len(A))
            w = np.clip(np.minimum(k, len(A) - 1 - k) / 8, 0, 1)[:, None]
            A = A * (1 - w) + S_ * w
        out[i] = A
    return out


# 站名表查不到时，去掉"管理"再查一次（市工商管理局 = 市工商局 这类全称简称）
for _k in list(CANON):
    CANON.setdefault(_k.replace("管理", ""), CANON[_k])
_canon_get = CANON.get
class _Canon(dict):
    def get(self, k, default=None):
        if k in self:
            return self[k]
        k2 = k.replace("管理", "")
        if k2 in self:
            return dict.get(self, k2)
        # 括号后缀（乾州农贸市场(西门口)、关厢门(东)）：去掉括号查得到就归到那个站
        import re as _re
        k3 = _re.sub(r"[(（][^)）]*[)）]$", "", k)
        if k3 != k:
            return dict.get(self, k3, k3)
        return default
CANON = _Canon(CANON)


def label_kind_color(lid, line):
    n = line.replace("吉首", "").replace("（初版）", "")
    if "花垣机场" in n:
        return "花垣", "city", "#1f3a68"  # 海军蓝（ 指定）
    if "机场" in n:
        return "机场", "zx", "#2f6db0"
    if "经开区公交" in n:
        return "经开", "city", CITY["S"]
    if "专线" in n or "城乡" in n or "旅游" in n:
        num = "".join(ch for ch in n if ch.isdigit())
        return (f"专{num}" if num else n.replace("公交", "").replace("专线", "").replace("吉首", "")[:3]), "zx", ZX  # 没编号的写地名：碧桂园、岩科村
    if "碧桂园" in n:
        return "碧", "city", CITY["碧桂园"]
    if "社区" in n or n.startswith("S"):
        sl_ = "S" + "".join(ch for ch in n if ch.isdigit())
        return sl_, "city", CITY.get(sl_, CITY["S"])
    base = n.replace("路", "").replace("左环", "").replace("右环", "").replace("支线", "").replace("旧", "")
    return base, "city", CITY.get(base, "#6b6b6b")


def main():
    # 版本标记（video/src/bus/version.json）：timeline.ts 按它选 A、B 两版的事件表；先写，下面算线路年份要用
    (ROOT / "video/src/bus/version.json").write_text(json.dumps({"v": "B" if STATION_MODE == "history" else "A"}))
    routes = {r["id"]: r for r in json.loads((ROOT / "data/lines/routes.json").read_text())}
    _rpp = ROOT / "data/lines/routes_patch.json"   # 手工补的线路版本（版本 B 按出处补的 1975 年 1路、2013 年 9路）
    for r_ in (json.loads(_rpp.read_text()).get("routes", []) if _rpp.exists() else []):
        routes[r_["id"]] = r_
    bund = json.loads((ROOT / "data/lines/bundled_all.json").read_text())
    updown = json.loads((ROOT / "data/lines/updown.json").read_text())
    _upp = ROOT / "data/lines/updown_patch.json"   # 手工补的回程分支（和 bundle_offsets.py 一样合并）
    for k_, v_ in (json.loads(_upp.read_text()) if _upp.exists() else {}).items():
        if not k_.startswith("_"):
            updown.setdefault(k_, []).extend(v_)
    # 动画路径：各线先平滑，再做共识对齐——同路同向、相距 12 米内的几条线中心线取平均，共用段完全重合（严格平行的前提）
    # 必须严格贴着底图的白色道路走，只有拐弯处稍微圆角 → 平滑从 50 米降到 12 米（只去噪）
    SM, source_index = {}, {}
    for lid, b_ in bund.items():
        raw = np.array([((x - LON0) * KX, (y - LAT0) * KY) for x, y in b_["pts"]])
        SM[lid], source_index[lid] = smooth_path(raw, sigma_m=12.0)
    # 共路贴合前先按 30 米半径磨圆，社区3的真实折返保留已轻度平滑的去回程。
    def round_route(lid, points, radius):
        if STATION_MODE == "history" and lid == "现行-吉首社区巴士3号线":
            return round_community3(points, radius)
        return geom.round_sharp(points, rmin=radius)

    SM = {lid: round_route(lid, v, 30.0) for lid, v in SM.items()}
    SM = inherit(SM, appear_order(list(SM)))
    # 贴合与磨圆只移动点，点序不变。重采样时把原线束下标与坐标一起插值。
    for lid, pts in SM.items():
        SM[lid], source_index[lid] = resample_even(pts, source_index[lid])
    # 贴合后用 25 米半径修圆连接处的小折点。
    SM = {k: round_route(k, v, 25.0) for k, v in SM.items()}
    # 自查 · 线头剪钩：两头最后 150 米里转向超过 100° 就是打钩（站点定位到路口另一侧、掉头），从开始转的地方剪掉
    def trim_hook(P_):
        start = 0
        for end in (0, 1):
            Q_ = P_ if end == 1 else P_[::-1]
            n_ = len(Q_)
            if n_ < 40:
                continue
            d_ = np.diff(Q_[-26:], axis=0)
            h_ = np.unwrap(np.arctan2(d_[:, 1], d_[:, 0]))
            if abs(h_[-1] - h_[0]) > np.radians(90):  # 比 QA 的 100° 严一点，卡在边上的也剪掉
                j = int(np.argmax(np.abs(h_ - h_[0]) > np.radians(30)))
                Q_ = Q_[: n_ - 26 + max(j, 1)]
                if end == 0:
                    start += n_ - len(Q_)
            P_ = Q_ if end == 1 else Q_[::-1]
        return slice(start, start + len(P_))
    hooked = 0
    for k_ in list(SM):
        L0 = len(SM[k_])
        for _ in range(4):  # 剪掉一个钩后，里面可能还露出一个，循环到没有为止
            L1 = len(SM[k_])
            kept = trim_hook(SM[k_])
            SM[k_] = SM[k_][kept]
            source_index[k_] = source_index[k_][kept]
            if len(SM[k_]) == L1:
                break
        hooked += len(SM[k_]) < L0
    print("自查 · 线头剪钩", hooked, "条")
    if STATION_MODE == "history":
        from aizhai_road import restore_aizhai
        restore_aizhai(ROOT, SM, source_index, bund, updown, (LON0, LAT0), (KX, KY))
    out = {}
    for lid, b in bund.items():
        par = lid.split("#")[0]           # 回程分支 "线路id#dn1" 归属的线路（tools/updown.py）
        r = routes[par]
        P = np.array([((x - LON0) * KX, (y - LAT0) * KY) for x, y in b["pts"]])
        # 圆弧中心线（米）：贴路、路口小段合并、转角圆弧（同心转弯的基础），每 6 米一个点
        # 动画路径（不要强制贴路，各线各自吸附、倒角会走得乱；同路的线必须严格平行）：
        # 走廊中心线（同路的线共用）按 6 米重采样，再统一做 sigma 50 米的高斯平滑。
        # 同一段路上各线输入相同、平滑相同，形状就一致，车道在共同形状上整齐平行；转弯自然是大半径的顺滑曲线。
        C = SM[lid]
        Nc = geom.normals(C)
        lab, kind, col = label_kind_color(lid, r["line"])
        if STATION_MODE == "history" and (kind == "zx" or lid == "现行-吉首社区巴士3号线"):
            # 专线及社区3的世纪大道折返按实际经过的源路段取成员。长线磨圆、剪钩后总里程会缩短，
            # 同一地点也可能去回两次，全线里程比例或无约束最近点都会指向另一段。
            near = np.rint(source_index[lid]).astype(int)
        else:
            # 沿线顺序匹配（碧桂园内环中途来回走同一条路，按全线最近点会把去程的点对到回程上，
            # 拿到反方向的车道 → 和别的线叠在一起）：先按里程比例定位，再只在前后 40 个点的窗口里找最近点
            cP = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
            cC = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(C, axis=0), axis=1))])
            guess = np.searchsorted(cP, cC * (cP[-1] / max(cC[-1], 1e-9))).clip(0, len(P) - 1)
            near = np.empty(len(C), int)
            for q_, (c_pt, g_) in enumerate(zip(C, guess)):
                lo_, hi_ = max(0, g_ - 40), min(len(P), g_ + 41)
                near[q_] = lo_ + int(np.argmin(((P[lo_:hi_] - c_pt) ** 2).sum(1)))
        # 每个中心线点属于哪一段同走清单（segs 的下标），游程编码 [起, 止, seg 下标]
        seg_of_p = np.zeros(len(P), int)
        for si, (a, b2, _, _) in enumerate(b["segs"]):
            seg_of_p[a:b2 + 1] = si
        sc = seg_of_p[near]
        runs = []
        for k, s_ in enumerate(sc):
            if runs and runs[-1][2] == int(s_):
                runs[-1][1] = k
            else:
                runs.append([k, k, int(s_)])
        stops = []
        prev = 0
        # 环线（起终点相距 150 米内）按站序往后找；普通线直接按位置找最近点，最后按沿线位置排序
        # （原始站序有时和实际位置对不上，如 2007 年 1 路的吉大体育馆写在吉首大学前面，实际吉首大学更靠北先到）
        ring = np.linalg.norm(C[0] - C[-1]) < 150
        for s in ([] if par != lid else r["stops"]):
            if s["lon"] is None:
                continue
            lon_, lat_ = POS.get(CANON.get(s["name"], s["name"]), (s["lon"], s["lat"]))
            q = np.array([(lon_ - LON0) * KX, (lat_ - LAT0) * KY])
            # 按站序往前找：只在上一站之后（允许回退 30 个点）的线路上找最近点。
            # 环线起终点同名同位，全线找最近点会把起点放到线尾（10 路起头一段就没有站）
            lo = max(0, prev - 30) if ring else 0
            dq = np.sqrt(((C[lo:] - q) ** 2).sum(1))
            near = np.where(dq <= 120)[0]
            # 环线：从上一站往后，取第一次进入 120 米范围的那一段里的最近点（终点和起点同位，不会抢到起点）
            if ring and len(near):
                j0 = near[0]
                j1 = j0
                while j1 + 1 < len(dq) and dq[j1 + 1] <= 120:
                    j1 += 1
                k = lo + j0 + int(np.argmin(dq[j0:j1 + 1]))
            else:
                k = lo + int(np.argmin(dq))
            if ((C[k] - q) ** 2).sum() > 120 ** 2:
                k = int(np.argmin(((C - q) ** 2).sum(1)))
                if ((C[k] - q) ** 2).sum() > 120 ** 2:
                    continue
            else:
                prev = k
            cn = CANON.get(s["name"], s["name"])
            # 显示名：旧站名照原样（按年代显示），写法变体统一成规范名；cname 是规范名，判断同站用
            stops.append({"name": s["name"] if s["name"] in OLD else cn, "cname": cn, "raw": s["name"], "i": k, "hist": HIST.get(cn, [])})
        if not ring:
            stops.sort(key=lambda x: x["i"])
        # 首末站必须在线路两端（终点站标识要用）：端点 150 米内没有站，而原始首 / 末站离端点不到 500 米，就把它补到端点上
        for end, src_st in ((0, next((x for x in r["stops"] if x["lon"] is not None), None)),
                            (len(C) - 1, next((x for x in reversed(r["stops"]) if x["lon"] is not None), None))):
            if src_st is None or any(abs(st_["i"] - end) * 6 <= 150 for st_ in stops):
                continue
            q = np.array([(src_st["lon"] - LON0) * KX, (src_st["lat"] - LAT0) * KY])
            if np.linalg.norm(C[end] - q) <= 500:
                cn = CANON.get(src_st["name"], src_st["name"])
                rec = {"name": src_st["name"] if src_st["name"] in OLD else cn, "cname": cn, "raw": src_st["name"], "i": end, "hist": HIST.get(cn, [])}
                stops = [rec] + stops if end == 0 else stops + [rec]
        out[lid] = {"line": r["line"], "era": r["era"], "label": lab, "kind": kind, "color": col,
                    "pts": [[round(float(x), 1), round(float(y), 1)] for x, y in C],
                    "nrm": [[round(float(x), 3), round(float(y), 3)] for x, y in Nc],
                    "runs": runs, "segs": b["segs"], "stops": stops}
        if par != lid:
            out[lid]["parent"] = par
            br = next(x for x in updown[par] if x["id"] == lid)
            out[lid]["forkLL"], out[lid]["mergeLL"] = br["fork"], br["merge"]
    # 相邻站叠在一起（「往前面挪开一点」）：不同名的站不合并，
    # 同一条线上相邻两站沿线距离不到 MINGAP 米，就把后一站沿线往前挪到 MINGAP；
    # 挪过头会撞上再下一站时，放到前后两站正中间。同名站和沿革表里的改名站在渲染时按站名合并。
    MINGAP = 100.0  # 75 → 100（2 路市公汽公司、三小太挤）
    moved = []
    for lid, v in out.items():
        P = np.array(v["pts"])
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        # 相邻两站规范名相同（同一个站新旧名都列了，如 7 路的九福堂、乾州古城）：只留后一个
        dedup = []
        for st_ in v["stops"]:
            if dedup and dedup[-1]["cname"] == st_["cname"] and abs(cum[st_["i"]] - cum[dedup[-1]["i"]]) < 500:
                dedup[-1] = st_
            else:
                dedup.append(st_)
        v["stops"] = dedup
        st = v["stops"]
        for j in range(1, len(st)):
            a_, b_ = st[j - 1], st[j]
            if a_["cname"] == b_["cname"]:
                continue
            gap = cum[b_["i"]] - cum[a_["i"]]
            if -150 < gap < MINGAP:   # 负数是站序和定位对不上（后一站落在前一站后面），也挪到前面
                target = cum[a_["i"]] + MINGAP
                nxt = cum[st[j + 1]["i"]] if j + 1 < len(st) else cum[-1]
                if target > nxt - MINGAP / 2:
                    target = (cum[a_["i"]] + nxt) / 2
                b_["i"] = int(np.searchsorted(cum, min(target, cum[-1])))
                if cum[b_["i"]] - cum[a_["i"]] < MINGAP * 0.6:
                    # 后一站已经在线路尽头、往前没地方挪：把前一站往后挪
                    prv = cum[st[j - 2]["i"]] if j >= 2 else 0.0
                    back = max(cum[b_["i"]] - MINGAP, (prv + cum[b_["i"]]) / 2)
                    a_["i"] = int(np.searchsorted(cum, back))
                moved.append(f"{lid}：{b_['name']} 往前挪 {cum[b_['i']] - cum[a_['i']] - gap:.0f} 米（原来离 {a_['name']} {gap:.0f} 米）")
    (ROOT / "data/lines/moved_stops.txt").write_text("相邻站太近、沿线往前挪开的站：\n" + "\n".join(moved), encoding="utf-8")
    print("挪开站点", len(moved), "处 → data/lines/moved_stops.txt")

    # 版本 B（删站点方案之前的方案，理清站点历史做接近真实历史的视频）：STATION_MODE=history
    # 时跳过下面 A 版那套站点归组规则，改用多代理整理复核过的站史表（data/lines/station_history.json）重建站点
    # 2026-11-26：A 版也建在站史表上（审查 HIS-F1/F2/F5、STN-F2：猜站规则把同一个站拆成几个站号、站名不按年份、福家塘等错名）；
    # A 版自己的规则只剩按年代的 220 米抽稀和删博雅中学、金蝶大酒店。旧的猜站规则留作 STATION_MODE=legacy
    if STATION_MODE in ("history", "thin"):
        import history_stops
        history_stops.rebuild(out, routes)
    else:
        # 同一个站（主干道上各线的站一般是同一个站，位置和名字对不上是站挪过、改过名）：
        # 两条线走同一条路（各自的站点都在对方线路 35 米内）、站点相距不到 160 米，就归为同一个站（sid）；
        # 同名站相距 450 米内也归一起。完全连接聚类：组内任意两站不超过 160 米（同名 450 米），同一条线在一组里最多一个站。
        # 视频里每个站显示最新开通那条线给的位置和站名，新线开通时站点滑到新位置、站名换成新名。
        trees = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items()}
        allst = [(lid, st) for lid, v in out.items() if "parent" not in v for st in v["stops"]]
        xy = np.array([out[lid]["pts"][st["i"]] for lid, st in allst])
        pairs = []
        for i, j in cKDTree(xy).query_pairs(450.0):
            (la, sa), (lb, sb) = allst[i], allst[j]
            if la == lb:
                continue
            dd = float(np.linalg.norm(xy[i] - xy[j]))
            same = sa["cname"] == sb["cname"]
            if dd > 40 and not same or dd > 450:   # 不同名只有 40 米内（基本同一点）才自动并（站点莫名被吞）
                continue
            # 只有在同一条路上（各自的站都在对方线路 35 米内）才算同一个站（不在一条路上的不要搞换乘）
            if trees[lb].query(xy[i])[0] > 35 or trees[la].query(xy[j])[0] > 35:
                continue
            pairs.append((dd, i, j))
        pairs.sort()
        gid = list(range(len(allst)))
        members = {i: [i] for i in range(len(allst))}
        def ok(A, B):
            if {allst[i][0] for i in A} & {allst[j][0] for j in B}:
                return False
            for i in A:
                for j in B:
                    lim = 450 if allst[i][1]["cname"] == allst[j][1]["cname"] else 40
                    if np.linalg.norm(xy[i] - xy[j]) > lim:
                        return False
            return True
        for dd, i, j in pairs:
            gi, gj = gid[i], gid[j]
            if gi == gj or not ok(members[gi], members[gj]):
                continue
            for m_ in members[gj]:
                gid[m_] = gi
            members[gi] += members.pop(gj)
        # 补充：规范名相同、相距 600 米内的站强制并成一个站（乾州古城 / 九福堂 / 胡家塘这种挪过位置又改过名的，
        # 前后年代的位置可能超过上面的上限；同一条线相邻的同站新旧名已在前面去重）
        gl = {g: g for g in members}
        def gf(g):
            while gl[g] != g:
                gl[g] = gl[gl[g]]; g = gl[g]
            return g
        on_road = lambda i, j: trees[allst[j][0]].query(xy[i])[0] <= 35 and trees[allst[i][0]].query(xy[j])[0] <= 35
        for i, j in cKDTree(xy).query_pairs(600.0):
            if allst[i][1]["cname"] == allst[j][1]["cname"] and on_road(i, j):
                a_, b_ = gf(gid[i]), gf(gid[j])
                if a_ != b_:
                    ma_ = [m_ for g_ in gl if gf(g_) == a_ for m_ in members[g_]]
                    mb_ = [m_ for g_ in gl if gf(g_) == b_ for m_ in members[g_]]
                    both = {allst[m_][0] for m_ in ma_} & {allst[m_][0] for m_ in mb_}
                    cn = allst[i][1]["cname"]
                    # 同一条线的两个不同站不能并进一个站；但如果这条线在两边的站本来就同名（同一个站定位了两次），可以并，后面只留一个
                    if all(allst[m_][1]["cname"] == cn for m_ in ma_ + mb_ if allst[m_][0] in both):
                        gl[b_] = a_
        merged_m = {}
        for g, mem in members.items():
            merged_m.setdefault(gf(g), []).extend(mem)
        members = merged_m
        # 经过不停的线补站（一般只有 K 字头快线和 22 路才跳站）：
        # 非 K、非 22 的线从某个站 25 米内经过、自己没在这里停（沿线 120 米内没有自己的站），
        # 且这个站在它那个年代已经有（有同年或更早的线在这里停），就给它补一个站，归进这个站的 sid。
        import re as _re
        def year_of(v):
            if v["era"].startswith("现行"):
                return 2026
            m_ = _re.search(r"(19|20)\d\d", v["era"])
            return int(m_.group(0)) if m_ else 2026
        def express(v):
            """跳站线：K 字头快线、22 路；机场巴士和花垣机场公交走高速，中途经过的站也不停（绿道口、矮寨奇观旅游区）"""
            return v["label"].startswith("K") or v["label"] in ("22", "机场", "花垣")

        def near_end(v, pts_m):
            """跳站线只在两头终点补站"""
            P_ = np.array(v["pts"])
            return min(np.linalg.norm(P_[[0, -1]][:, None] - pts_m[None], axis=2).min(axis=1)) < 150

        # 改名挪位（）：老线的站 X，后来开的线从这里经过却不停 X，而是在附近停一个老线没有的站 Y
        # → X 后来改名并挪到了 Y。把 X 并进 Y 的站（sid），老线上的站跟着滑到新位置、换新名（渲染按最新线的位置和站名）。
        # 条件：后开的线是普通线（不跳站）、从 X 25 米内经过、自己沿线 60 米内没有站；Y 沿线 250 米内且是最近的一个；
        # Y 这个站里的线都比 X 里的线晚开（X 的线都没有 Y）；老线都从 Y 旁边 35 米内经过、且老线在 Y 附近 120 米内没有别的站。
        renamed_moved = []
        RM_PAIRS = []   # (老站的各线站点, 新站)：所有自查做完后最后再对一次，保证老站跟着新站走
        gidx = {}
        for g, mem in members.items():
            for m_ in mem:
                gidx[m_] = g
        uf = {g: g for g in members}
        def uff(g):
            while uf[g] != g:
                uf[g] = uf[uf[g]]; g = uf[g]
            return g
        cum_of = {}
        for lid, v in out.items():
            P_ = np.array(v["pts"])
            cum_of[lid] = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P_, axis=0), axis=1))])
        # 站名表里已经有确认去向（改名、别名）的站，不走这条推断（九福堂→乾州古城、牯牛坪=溶江小区南门 是  确认过的）
        _sn = json.loads((ROOT / "data/lines/station_names.json").read_text())
        KNOWN = set()
        for k_, e_ in _sn.items():
            if isinstance(e_, dict):
                KNOWN.add(k_)
                for f_ in ("aliases", "history"):
                    for x_ in e_.get(f_, []):
                        KNOWN.add(x_ if isinstance(x_, str) else x_.get("name", ""))
        # 全局循环（ 追问是否全局检查过）：每轮把所有站、所有后开的线都过一遍，直到没有新的合并
        for _round in range(6):
            cur_ = {}
            for g, mem in members.items():
                cur_.setdefault(uff(g), []).extend(mem)
            changed_ = 0
            for g, mem in cur_.items():
                olds = {allst[i][0] for i in mem}
                xc = {allst[i][1]["cname"] for i in mem}
                known_x = any(allst[i][1]["name"] in KNOWN or allst[i][1]["raw"] in KNOWN for i in mem)
                ymax = max(year_of(out[l_]) for l_ in olds)
                pts_m = np.array([xy[i] for i in mem])
                for lid, v in out.items():
                    if "parent" in v or lid in olds or express(v) or year_of(v) <= ymax:
                        continue
                    dd, kk = trees[lid].query(pts_m)
                    j = int(np.argmin(dd))
                    if dd[j] > 25:
                        continue
                    cum_ = cum_of[lid]
                    at = cum_[int(kk[j])]
                    own = [(abs(cum_[st_["i"]] - at), st_) for st_ in v["stops"]]
                    if any(d_ < 60 for d_, _ in own):
                        continue
                    # 新站：沿线最近的自己的站，250 米内；同名（规范名相同）放宽到 600 米
                    near_ = sorted(((d_, st_) for d_, st_ in own if d_ < (600 if st_["cname"] in xc else 250)), key=lambda t: t[0])
                    if not near_:
                        continue
                    ys = near_[0][1]
                    # 站名表里已确认去向的站，只能并到确认的那个站（规范名相同）
                    if known_x and ys["cname"] not in xc:
                        continue
                    yi = next((i for i, (l_, s_) in enumerate(allst) if l_ == lid and s_ is ys), None)
                    if yi is None or uff(gidx[yi]) == g:
                        continue
                    gy = uff(gidx[yi])
                    ylines = {allst[i][0] for k_g, m_g in members.items() if uff(k_g) == gy for i in m_g}
                    if ylines & olds:          # 老线本来就停 Y：X 是另一个站，不是改名
                        continue
                    pY = xy[yi]
                    bad = False
                    for l_ in olds:
                        if trees[l_].query(pY)[0] > 35:      # 老线不经过 Y 的位置（和长胶囊拆分的 40 米一致，不然并了又被拆开）
                            bad = True; break
                        Po = np.array(out[l_]["pts"])
                        own_x = [allst[i][1] for i in mem if allst[i][0] == l_]
                        # 老线在 Y 附近 120 米内已经有别的站：Y 那里老线本来就有站，X 是撤掉了不是改名（同名的除外，只是定位差）
                        if ys["cname"] not in xc and any(np.linalg.norm(Po[s_["i"]] - pY) < 120 and all(s_ is not x_ for x_ in own_x) for s_ in out[l_]["stops"]):
                            bad = True; break
                    if bad:
                        continue
                    uf[g] = gy
                    changed_ += 1
                    RM_PAIRS.append(([allst[i][1] for i in mem], ys))
                    renamed_moved.append(f"{allst[mem[0]][1]['name']} → {ys['name']}（{lid} 经过不停，停 {ys['name']}，相距 {near_[0][0]:.0f} 米）")
                    break
            if not changed_:
                break
        merged_m = {}
        for g, mem in members.items():
            merged_m.setdefault(uff(g), []).extend(mem)
        members = merged_m
        (ROOT / "data/lines/renamed_moved.txt").write_text("改名挪位（老线的站被后开的线经过不停、改停附近新站，推断为改名并挪位）：\n" + "\n".join(renamed_moved), encoding="utf-8")
        print("改名挪位", len(renamed_moved), "处 → data/lines/renamed_moved.txt")
        for r_ in renamed_moved:
            print("   ", r_)

        def dir_at(lid, k):
            P_ = out[lid]["pts"]
            a_, b_ = max(0, k - 3), min(len(P_) - 1, k + 3)
            v_ = np.array(P_[b_]) - np.array(P_[a_])
            return v_ / (np.linalg.norm(v_) or 1.0)

        def parallel(lid_a, ka, lid_b, kb):
            """两条线在这两点走向平行（夹角 35° 内，同向反向都算）：横穿路口的不算同一条路"""
            return abs(float(np.dot(dir_at(lid_a, ka), dir_at(lid_b, kb)))) > math.cos(math.radians(35))

        implied = 0
        # 补站按视频里的年份限制（审查 EVT-F4：2016 年经开区专线补进了 2026 年才设的吉首华鑫高级中学）：
        # 只补这条线那一年已经有的站（有同年或更早出现在视频里的线停这个站）。
        # 主干道上的「孤站」由渲染时补站处理（BusDraft：画面上同一条路上已画出的线都并进胶囊），不靠这里
        import history_stops as _hs
        _vy = _hs.line_years()
        vyear = lambda lid_: _hs.year_of(lid_, out[lid_], _vy)
        skipped_era = 0
        for g, mem in list(members.items()):
            pts_m = np.array([xy[i] for i in mem])
            years = [year_of(out[allst[i][0]]) for i in mem]
            first_y = min(vyear(allst[i][0]) for i in mem)
            lines_in = {allst[i][0] for i in mem}
            for lid, v in out.items():
                if "parent" in v or lid in lines_in or (express(v) and not near_end(v, pts_m)):
                    continue
                dd, kk = trees[lid].query(pts_m)
                j = int(np.argmin(dd))
                if dd[j] > 25:
                    continue
                k_ = int(kk[j])
                # 横穿路口的线不补（城中城附近路口一堆孤站）
                if not parallel(lid, k_, allst[mem[j]][0], allst[mem[j]][1]["i"]):
                    continue
                if first_y > vyear(lid):
                    skipped_era += 1
                    continue
                Pp = np.array(v["pts"])
                cum_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(Pp, axis=0), axis=1))])
                if any(abs(cum_[st_["i"]] - cum_[k_]) < 60 for st_ in v["stops"]):
                    continue
                # 补的站用这条线那个年代的站名：同年或最近更早一个年代的叫法（2019 年的 7 路不能叫 2026 年的新名）
                yv = year_of(v)
                cand = sorted(mem, key=lambda i: (year_of(out[allst[i][0]]) > yv, abs(year_of(out[allst[i][0]]) - yv)))
                src = allst[cand[0]][1]
                rec = {"name": src["name"], "cname": src["cname"], "raw": src["raw"], "i": k_, "hist": src["hist"], "implied": True}
                v["stops"].append(rec)
                v["stops"].sort(key=lambda x: x["i"])
                allst.append((lid, rec))
                mem.append(len(allst) - 1)
                xy = np.vstack([xy, Pp[k_]])
                lines_in.add(lid)
                implied += 1
        print("经过不停的线补站", implied, "个（这一年还没有的站不补：", skipped_era, "处）")
        renamed = 0
        for g, mem in members.items():
            names = {allst[i][1]["name"] for i in mem}
            renamed += len(names) > 1
            # 这个站画在哪：多数线路给的位置（50 米内停靠记录最多的那个点；一样多取年代新的）。
            # 各线自己的定位有误差（10 路的高新区管委会、7 路的吉凤家园），统一落到大家公认的位置
            P_ = np.array([xy[i] for i in mem])
            cnt = (np.linalg.norm(P_[:, None] - P_[None], axis=2) < 50).sum(1)
            yrs = np.array([year_of(out[allst[i][0]]) for i in mem])
            best = max(range(len(mem)), key=lambda t: (cnt[t], yrs[t]))
            ax_, ay_ = float(P_[best][0]), float(P_[best][1])
            for i in mem:
                allst[i][1]["sid"] = int(g)
                allst[i][1]["ax"], allst[i][1]["ay"] = round(ax_, 1), round(ay_, 1)
            # 同一条线在这个站有两个（同一站定位了两次）：只留离公认位置最近的那个
            by_line = {}
            for i in mem:
                by_line.setdefault(allst[i][0], []).append(i)
            for lid, ii in by_line.items():
                if len(ii) > 1:
                    keep = min(ii, key=lambda i: float(np.linalg.norm(xy[i] - P_[best])))
                    drop = {id(allst[i][1]) for i in ii if i != keep}
                    out[lid]["stops"] = [st_ for st_ in out[lid]["stops"] if id(st_) not in drop]
        print("同站归并", sum(len(m_) > 1 for m_ in members.values()), "组，其中改过名的", renamed, "组")

        # 兜底（市四中·华商国际城、湘西高新区管委会还分成两处）：
        # 同一个规范名、相距 800 米内的站一律归成一个站；每条线只留离公认位置最近的一个
        fin = [(lid, st_, np.array(out[lid]["pts"][st_["i"]])) for lid, v in out.items() if "parent" not in v for st_ in v["stops"]]
        by_cn = {}
        for t in fin:
            by_cn.setdefault(t[1]["cname"], []).append(t)
        for cn, ts in by_cn.items():
            if len({t[1]["sid"] for t in ts}) < 2:
                continue
            P2 = np.array([t[2] for t in ts])
            lab = list(range(len(ts)))
            def f2(i):
                while lab[i] != i:
                    lab[i] = lab[lab[i]]; i = lab[i]
                return i
            for i, j in cKDTree(P2).query_pairs(800.0):
                # 同一条路上才并（各自在对方线路 35 米内）
                ti, tj = cKDTree(np.array(out[ts[j][0]]["pts"])), cKDTree(np.array(out[ts[i][0]]["pts"]))
                if ti.query(P2[i])[0] <= 35 and tj.query(P2[j])[0] <= 35:
                    lab[f2(i)] = f2(j)
            comp = {}
            for i in range(len(ts)):
                comp.setdefault(f2(i), []).append(i)
            for ii in comp.values():
                if len({ts[i][1]["sid"] for i in ii}) < 2:
                    continue
                sid0 = min(ts[i][1]["sid"] for i in ii)
                cnt = (np.linalg.norm(P2[ii][:, None] - P2[ii][None], axis=2) < 50).sum(1)
                best = ii[int(np.argmax(cnt))]
                for i in ii:
                    ts[i][1]["sid"] = sid0
                    ts[i][1]["ax"], ts[i][1]["ay"] = round(float(P2[best][0]), 1), round(float(P2[best][1]), 1)
                per = {}
                for i in ii:
                    per.setdefault(ts[i][0], []).append(i)
                for lid, jj in per.items():
                    if len(jj) > 1:
                        keep = min(jj, key=lambda i: float(np.linalg.norm(P2[i] - P2[best])))
                        drop = {id(ts[i][1]) for i in jj if i != keep}
                        out[lid]["stops"] = [st_ for st_ in out[lid]["stops"] if id(st_) not in drop]

        # 自查 · 长胶囊拆分（州武警支队那种跨好几条路的长胶囊不要）：
        # 这个站的公认位置离某条线超过 40 米（不在这条线所在的路上），这条线的站就拆出去单独成站；
        # 同一条路上沿路方向前后差几十米不算（渲染时会在线上就近对齐）
        nsid = 1 + max([st_.get("sid", 0) for v in out.values() for st_ in v["stops"]] + [0])
        cut = 0
        for lid, v in out.items():
            P_ = np.array(v["pts"])
            T_ = cKDTree(P_)
            for st_ in v["stops"]:
                if "ax" in st_ and T_.query([st_["ax"], st_["ay"]])[0] > 40:
                    st_["sid"] = nsid; nsid += 1
                    st_["ax"], st_["ay"] = round(float(P_[st_["i"]][0]), 1), round(float(P_[st_["i"]][1]), 1)
                    cut += 1
        print("自查 · 长胶囊拆出", cut, "个站")

        # 自查循环：同名同路并站 → 孤站收编 → 胶囊过宽拆分，反复到稳定（最多 4 轮）
        def unify_same_name():
            n_ = 0
            allp = [(lid, st_, np.array(v["pts"][st_["i"]])) for lid, v in out.items() if "parent" not in v for st_ in v["stops"]]
            tr = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items()}
            T_ = cKDTree(np.array([p for _, _, p in allp]))
            for i, j in T_.query_pairs(150.0):
                (la, sa, pa), (lb, sb, pb) = allp[i], allp[j]
                if la == lb or sa["cname"] != sb["cname"] or sa.get("sid") == sb.get("sid"):
                    continue
                if tr[lb].query(pa)[0] > 25 or tr[la].query(pb)[0] > 25:
                    continue
                old = sb.get("sid")
                for v in out.values():
                    for st_ in v["stops"]:
                        if st_.get("sid") == old:
                            st_["sid"], st_["ax"], st_["ay"] = sa["sid"], sa.get("ax"), sa.get("ay")
                n_ += 1
            return n_
        for rnd in range(4):
            u_ = unify_same_name()
            # 自查 · 孤站收编（主干道上多条线同走的路段不能有孤站，K 字头和 22 路除外）：
            # 只有一条线停的站，同时期（年份差 2 年内）有别的普通线从 25 米内经过：那条线 100 米内有自己的站 → 孤站并进那个站；
            # 没有 → 给那条线补一个站并进来
            absorbed = added = 0
            for _ in range(3):
                groups_ = {}
                for lid, v in out.items():
                    for st_ in v["stops"]:
                        groups_.setdefault(st_.get("sid"), []).append((lid, st_))
                ptree = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items()}
                changed_ = False
                for sid_, ms_ in list(groups_.items()):
                    if sid_ is None or len({l for l, _ in ms_}) != 1:
                        continue
                    l0, s0 = ms_[0]
                    p0 = np.array(out[l0]["pts"][s0["i"]])
                    y0 = year_of(out[l0])
                    for lid, v in out.items():
                        if lid == l0 or "parent" in v or express(v) or abs(year_of(v) - y0) > 2:
                            continue
                        dd_, k_ = ptree[lid].query(p0)
                        if dd_ > 25 or not parallel(lid, int(k_), l0, s0["i"]):
                            continue
                        P_ = np.array(v["pts"])
                        cum_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P_, axis=0), axis=1))])
                        near_ = [st_ for st_ in v["stops"] if abs(cum_[st_["i"]] - cum_[int(k_)]) < (100 if st_["cname"] == s0["cname"] else 40)]
                        if near_:
                            tgt = min(near_, key=lambda st_: abs(cum_[st_["i"]] - cum_[int(k_)]))
                            for l_, st_ in ms_:
                                st_["sid"], st_["ax"], st_["ay"] = tgt["sid"], tgt.get("ax", st_.get("ax")), tgt.get("ay", st_.get("ay"))
                            absorbed += 1
                        else:
                            rec = {"name": s0["name"], "cname": s0["cname"], "raw": s0["raw"], "i": int(k_), "hist": s0["hist"], "implied": True,
                                   "sid": sid_, "ax": s0.get("ax"), "ay": s0.get("ay")}
                            v["stops"].append(rec); v["stops"].sort(key=lambda x: x["i"])
                            added += 1
                        changed_ = True
                        break
                if not changed_:
                    break
            # 并完以后，同一条线在同一个站有两个点的只留一个
            for lid, v in out.items():
                seen_, keep_ = set(), []
                for st_ in v["stops"]:
                    if st_.get("sid") in seen_ and st_.get("implied"):
                        continue
                    seen_.add(st_.get("sid")); keep_.append(st_)
                v["stops"] = keep_
            print("自查 · 孤站收编", absorbed, "个，补站", added, "个")

            # 自查 · 胶囊过宽：同一个站各线在线上的对齐点（离公认位置最近的点）散开超过 60 米，按位置分组，最大一组留下，其余单独成站
            groups_ = {}
            for lid, v in out.items():
                for st_ in v["stops"]:
                    if "sid" in st_:
                        groups_.setdefault(st_["sid"], []).append((lid, st_))
            wide = 0
            for sid_, ms_ in groups_.items():
                if len(ms_) < 2 or "ax" not in ms_[0][1]:
                    continue
                al = []
                for lid, st_ in ms_:
                    P_ = np.array(out[lid]["pts"]); j = int(np.argmin(((P_ - [st_["ax"], st_["ay"]]) ** 2).sum(1)))
                    al.append(P_[j])
                al = np.array(al)
                if np.max(np.linalg.norm(al[:, None] - al[None], axis=2)) <= 60:
                    continue
                cnt_ = (np.linalg.norm(al[:, None] - al[None], axis=2) <= 60).sum(1)
                core = al[int(np.argmax(cnt_))]
                for (lid, st_), q in zip(ms_, al):
                    if np.linalg.norm(q - core) > 60:
                        st_["sid"] = nsid; nsid += 1
                        P_ = np.array(out[lid]["pts"])
                        st_["ax"], st_["ay"] = round(float(P_[st_["i"]][0]), 1), round(float(P_[st_["i"]][1]), 1)
                        wide += 1
            print("自查 · 胶囊过宽拆出", wide, "个站")
            print(f"  第 {rnd + 1} 轮：同名并站 {u_}")
            if u_ == 0 and absorbed == 0 and added == 0 and wide == 0:
                break

        # 硬规则（金蝶大酒店被市民中吞、胡家塘被二四五队吞）：同一条线上两个不同的站不能共用一个站号；
        # 撞上了，离公认位置远的那个拆出来单独成站（站名、位置都用它自己的）。没有站号的也补一个独立的
        next_sid = 1 + max([st_.get("sid", 0) for v in out.values() for st_ in v["stops"]] + [0])
        split = 0
        for lid, v in out.items():
            P_ = np.array(v["pts"])
            by = {}
            for st_ in v["stops"]:
                if "sid" not in st_:
                    st_["sid"] = next_sid; next_sid += 1
                    st_["ax"], st_["ay"] = round(float(P_[st_["i"]][0]), 1), round(float(P_[st_["i"]][1]), 1)
                by.setdefault(st_["sid"], []).append(st_)
            for sid_, ss in by.items():
                if len({x["cname"] for x in ss}) < 2:
                    continue
                ss.sort(key=lambda x: float(np.hypot(P_[x["i"]][0] - x["ax"], P_[x["i"]][1] - x["ay"])))
                for x in ss[1:]:
                    if x["cname"] == ss[0]["cname"]:
                        continue
                    x["sid"] = next_sid; next_sid += 1
                    x["ax"], x["ay"] = round(float(P_[x["i"]][0]), 1), round(float(P_[x["i"]][1]), 1)
                    split += 1
        print("同线不同站拆开", split, "处")
        # 改名挪位收尾：老站对到新站最终的站号和位置（中间各步调整站号时可能被甩出去）；
        # 老线在新站号里已经有别的站的，不并（硬规则：同一条线两个不同的站不能共用站号）
        rm_fix = 0
        sid_lines = {}
        for lid, v in out.items():
            for st_ in v["stops"]:
                sid_lines.setdefault(st_["sid"], set()).add(lid)
        owner = {id(st_): lid for lid, v in out.items() for st_ in v["stops"]}
        for olds_, ys_ in RM_PAIRS:
            for xs in olds_:
                lid = owner.get(id(xs))
                if lid is None or xs["sid"] == ys_["sid"] or lid in sid_lines.get(ys_["sid"], set()):
                    continue
                sid_lines.get(xs["sid"], set()).discard(lid)
                xs["sid"], xs["ax"], xs["ay"] = ys_["sid"], ys_.get("ax"), ys_.get("ay")
                sid_lines.setdefault(ys_["sid"], set()).add(lid)
                rm_fix += 1
        print("改名挪位收尾对齐", rm_fix, "个站")
        # 自查 · 相邻异站并站（一个圆点紧挨一个胶囊、三个胶囊叠在一起，其实是一个站）：
        # 不同站号、在同一条路上（各自在对方线路 25 米内）、相距 60 米内，且没有哪条线同时停这两个站 → 并成一个站。
        # 有线同时停两个的，是真的两个站（如金蝶大酒店和市民中），不并。显示按最新开通那条线的站名，老线按年代显示旧名。
        # 总把关（1995 年 3路电力宾馆的长胶囊）：几轮并站可能连锁，把相距几百米的站串进一个站号。
        # 每个站号里，除改名挪位的旧站外，只留离中心 200 米内的一簇，公认位置取这一簇的中心站；离群的各自成站
        rm_ids = {id(xs) for olds_, _ in RM_PAIRS for xs in olds_}
        grp = {}
        for lid, v in out.items():
            if "parent" in v:
                continue
            for st_ in v["stops"]:
                grp.setdefault(st_["sid"], []).append((lid, st_, np.array(v["pts"][st_["i"]])))
        nsid2 = 1 + max(grp) if grp else 1
        scattered = 0
        for sid_, ms in grp.items():
            core_ms = [m for m in ms if id(m[1]) not in rm_ids]
            if len(core_ms) < 2:
                continue
            Q = np.array([q for _, _, q in core_ms])
            Dm = np.linalg.norm(Q[:, None] - Q[None], axis=2)
            c = int(np.argmax((Dm < 160).sum(1)))
            keep = Dm[c] < 200   # 同一条路上 160 米内本来就算一个站；200 米外的才是连锁串进来的
            ax_, ay_ = round(float(Q[c][0]), 1), round(float(Q[c][1]), 1)
            for (lid, st_, q), k_ in zip(core_ms, keep):
                if k_:
                    st_["ax"], st_["ay"] = ax_, ay_
                else:
                    st_["sid"], st_["ax"], st_["ay"] = nsid2, round(float(q[0]), 1), round(float(q[1]), 1)
                    nsid2 += 1
                    scattered += 1
            for lid, st_, q in ms:
                if id(st_) in rm_ids:
                    st_["ax"], st_["ay"] = ax_, ay_
        print(f"自查 · 站组离散拆出 {scattered} 个站")
        trs = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items()}
        # 按站的公认位置判断，不按各线站点位置连锁（避免 A–B–C 一串并成几百米长的站）
        anc, sl = {}, {}
        for lid, v in out.items():
            if "parent" in v:
                continue
            for st_ in v["stops"]:
                sl.setdefault(st_["sid"], set()).add(lid)
                anc.setdefault(st_["sid"], np.array([st_["ax"], st_["ay"]], float))
        sids_ = list(anc)
        TA = cKDTree(np.array([anc[x] for x in sids_]))
        target = {}
        merged = 0
        for i, j in sorted(TA.query_pairs(60.0), key=lambda t: float(np.linalg.norm(anc[sids_[t[0]]] - anc[sids_[t[1]]]))):
            a_, b_ = sids_[i], sids_[j]
            while a_ in target: a_ = target[a_]
            while b_ in target: b_ = target[b_]
            if a_ == b_ or sl[a_] & sl[b_]:
                continue
            if np.linalg.norm(anc[a_] - anc[b_]) > 60:
                continue
            if any(trs[l].query(anc[a_])[0] > 25 for l in sl[b_]) or any(trs[l].query(anc[b_])[0] > 25 for l in sl[a_]):
                continue
            # 停靠线多的那个站做主，位置用它的
            if len(sl[b_]) > len(sl[a_]):
                a_, b_ = b_, a_
            target[b_] = a_
            sl[a_] |= sl.pop(b_)
            merged += 1
        def root_(x):
            while x in target: x = target[x]
            return x
        for v in out.values():
            for st_ in v["stops"]:
                r_ = root_(st_["sid"])
                if r_ != st_["sid"]:
                    st_["sid"], st_["ax"], st_["ay"] = r_, round(float(anc[r_][0]), 1), round(float(anc[r_][1]), 1)
        print(f"自查 · 相邻异站并站 {merged} 处")
        # 补充：一边的站已被改名挪位并到新位置，另一条线在同一点的同名站还单独成站 → 并过去（对方组里有同名站才并，不连锁）
        extra = 0
        for _r in range(3):
            allp = [(lid, st_, np.array(out[lid]["pts"][st_["i"]])) for lid, v in out.items() if "parent" not in v for st_ in v["stops"]]
            grp = {}
            for lid, st_, _ in allp:
                g_ = grp.setdefault(st_["sid"], {"lines": set(), "cn": set(), "st": [], "a": (st_["ax"], st_["ay"])})
                g_["lines"].add(lid); g_["cn"].add(st_["cname"]); g_["st"].append(st_)
            Tq = cKDTree(np.array([q for _, _, q in allp]))
            moved_ = set()
            n_ = 0
            for i, j in Tq.query_pairs(60.0):
                (la, sa, pa), (lb, sb, pb) = allp[i], allp[j]
                A_, B_ = sa["sid"], sb["sid"]
                if A_ == B_ or la == lb or A_ in moved_ or B_ in moved_:
                    continue
                ga, gb = grp[A_], grp[B_]
                if ga["lines"] & gb["lines"]:
                    continue
                if trs[lb].query(pa)[0] > 25 or trs[la].query(pb)[0] > 25:
                    continue
                # 小组并进大组；大组里要有和小组同名的站
                if len(ga["lines"]) < len(gb["lines"]):
                    A_, B_, ga, gb = B_, A_, gb, ga
                if not (gb["cn"] & ga["cn"]):
                    continue
                for st_ in gb["st"]:
                    st_["sid"], st_["ax"], st_["ay"] = A_, ga["a"][0], ga["a"][1]
                ga["lines"] |= gb["lines"]; moved_.add(B_)
                n_ += 1
            extra += n_
            if not n_:
                break
        print(f"自查 · 同名拆在两处并回 {extra} 处")

    # 分走段在主线 pts 上的起止下标：动画里主线画到分开路口时，回程分支同时开始画，箭头只标这一段
    for lid, v in out.items():
        if "parent" in v and v["parent"] in out:
            Pp = np.array(out[v["parent"]]["pts"])
            ij = []
            for ll in (v.pop("forkLL"), v.pop("mergeLL")):
                q = np.array([(ll[0] - LON0) * KX, (ll[1] - LAT0) * KY])
                ij.append(int(np.argmin(((Pp - q) ** 2).sum(1))))
            v["fork"], v["merge"] = ij
            out[v["parent"]].setdefault("branches", []).append(lid)
    if STATION_MODE == "legacy":  # 补站太近只针对旧版猜站规则补进来的站
        # 自查 · 补站太近：同一条线上补进来的站（经过不停补的）离别的站不到 70 米就去掉，不挤在一起
        too_close = 0
        for v in out.values():
            P_ = np.array(v["pts"])
            cum_ = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P_, axis=0), axis=1))])
            keep_ = []
            for s_ in v["stops"]:
                if s_.get("implied") and any(abs(cum_[s_["i"]] - cum_[o["i"]]) < 70 for o in v["stops"] if o is not s_ and not o.get("implied")):
                    too_close += 1
                    continue
                keep_.append(s_)
            # 两个补站互相太近：留前一个
            k2 = []
            for s_ in keep_:
                if k2 and s_.get("implied") and abs(cum_[s_["i"]] - cum_[k2[-1]["i"]]) < 70:
                    too_close += 1
                    continue
                k2.append(s_)
            v["stops"] = k2
        print("自查 · 补站太近去掉", too_close, "个")
    # 人工删掉的重复站（）：(站名, 相邻站名) —— 河溪醋厂只留山城纸厂、持久村之间那个
    DROP = [("河溪醋厂", "河溪")]
    # 某条线不停的站（1995 年 3路直接过桥，不绕去火车桥三叉路口换乘）
    DROP_LINE = [("2007-3路", "火车桥三叉路口")]
    # 永久删除的站（城中城不管什么线路都删）
    # 按站名删（九福堂是乾州古城的旧名之一，只删叫九福堂的站，后来的乾州古城不动）
    A_DROP = {"博雅中学", "金蝶大酒店"}   # 抽稀方案之后才删的，只用于 A 版
    DROP_ALL = {"城中城", "九福堂"} | (A_DROP if STATION_MODE == "legacy" else set())  # 城中城、九福堂两版都删
    if STATION_MODE == "thin":
        # A 版建在站史上：博雅中学、金蝶大酒店按站号整站删（后来改的名字也不出现）
        _hist = json.loads((ROOT / "data/lines/station_history.json").read_text())
        _dk = {s_["key"] for s_ in _hist["stations"] if any(e_.get("name") in A_DROP for e_ in s_.get("names") or [])}
        for v in out.values():
            v["stops"] = [st_ for st_ in v["stops"] if st_.get("sid") not in _dk]
    for v in out.values():
        v["stops"] = [st_ for st_ in v["stops"] if st_["name"] not in DROP_ALL and st_.get("raw") not in DROP_ALL]
    for lid, v in out.items():
        v["stops"] = [st_ for st_ in v["stops"] if not any(lid.startswith(a_) and st_["name"] == b_ for a_, b_ in DROP_LINE)]
    for v in out.values():
        st_ = v["stops"]
        keep_ = []
        for j, s_ in enumerate(st_):
            nb = {x["name"] for x in st_[max(0, j - 1):j] + st_[j + 1:j + 2]}
            if any(s_["name"] == a_ and b_ in nb for a_, b_ in DROP):
                continue
            keep_.append(s_)
        v["stops"] = keep_
    if STATION_MODE == "thin":
        history_stops.thin_by_era(out)
    if STATION_MODE == "legacy":  # 旧版 220 米抽稀（不看年代）
        # 站点抽稀（不可能这么多重叠的站点，一段路上靠太近的删掉一个，省略掉没事，有大致信息就好）：
        # 按重要程度排序（终点站 > 停靠线路多的换乘站 > 其他），依次保留；已保留的站 220 米内、在同一条路上的站省略
        THIN = 220.0
        trs2 = {lid: cKDTree(np.array(v["pts"])) for lid, v in out.items()}
        info = {}
        for lid, v in out.items():
            if "parent" in v:
                continue
            for j_, st_ in enumerate(v["stops"]):
                g_ = info.setdefault(st_["sid"], {"lines": set(), "term": False, "a": np.array([st_["ax"], st_["ay"]], float)})
                g_["lines"].add(lid)
                if j_ == 0 or j_ == len(v["stops"]) - 1:
                    g_["term"] = True
        order_ = sorted(info, key=lambda k_: (not info[k_]["term"], -len(info[k_]["lines"])))
        kept, dropped = [], set()
        for sid_ in order_:
            g_ = info[sid_]
            clash = False
            for ks in kept:
                if np.linalg.norm(g_["a"] - info[ks]["a"]) > THIN:
                    continue
                # 同一条路：这个站的某条线从已保留站旁边 25 米内经过，或反过来
                if any(trs2[l].query(info[ks]["a"])[0] < 25 for l in g_["lines"]) or any(trs2[l].query(g_["a"])[0] < 25 for l in info[ks]["lines"]):
                    clash = True
                    break
            if clash and not g_["term"]:
                dropped.add(sid_)
            else:
                kept.append(sid_)
        for v in out.values():
            v["stops"] = [st_ for st_ in v["stops"] if st_["sid"] not in dropped]
        print(f"自查 · 站点抽稀：保留 {len(kept)} 个站，省略 {len(dropped)} 个（{THIN:.0f} 米内同路只留一个）")
    # 终点站之外多出去的线剪掉（21、22路在吉首东站的终点要和 23路在一起，线不往站场里多走一截）
    CUT_TERM = {"吉首东站", "湘西边城机场"}   # 机场这头也剪（审查 RAIL-F2：机场巴士起笔在站外约 130 米）
    # 机场巴士、花垣机场公交是直达线，只停首末两站（审查 RAIL-F6：花垣线把公告里的途经点当成了站）
    for lid in ("2023-08-18-机场巴士", "2023-08-18-花垣机场公交"):
        v = out.get(lid)
        if v and len(v["stops"]) > 2:
            v["stops"] = [v["stops"][0], v["stops"][-1]]
    for lid, v in out.items():
        if not v["stops"] or "parent" in v:
            continue
        n = len(v["pts"])
        lo_, hi_ = 0, n - 1
        if v["stops"][0]["name"] in CUT_TERM and v["stops"][0]["i"] > 3:
            lo_ = v["stops"][0]["i"]
        if v["stops"][-1]["name"] in CUT_TERM and v["stops"][-1]["i"] < n - 4:
            hi_ = v["stops"][-1]["i"]
        if (lo_, hi_) == (0, n - 1):
            continue
        v["pts"] = v["pts"][lo_:hi_ + 1]
        v["nrm"] = v["nrm"][lo_:hi_ + 1]
        v["runs"] = [[max(a_, lo_) - lo_, min(b_, hi_) - lo_, s_] for a_, b_, s_ in v["runs"] if b_ >= lo_ and a_ <= hi_]
        for st_ in v["stops"]:
            st_["i"] = min(max(st_["i"], lo_), hi_) - lo_
    # 机场开通，配套线从机场那头开始画（）：整条线数据倒过来。
    # 法线和参照方向一起取反，车道偏移 = 车道号 × 参照方向 × 法线，物理位置不变
    for lid in ("2023-08-18-机场巴士", "2023-08-18-花垣机场公交"):
        v = out.get(lid)
        if not v:
            continue
        n = len(v["pts"])
        ns = len(v["segs"])
        v["pts"] = v["pts"][::-1]
        v["nrm"] = [[-x, -y] for x, y in v["nrm"][::-1]]
        v["segs"] = [[n - 1 - b_, n - 1 - a_, ms_, -sg_] for a_, b_, ms_, sg_ in v["segs"][::-1]]
        v["runs"] = [[n - 1 - b_, n - 1 - a_, ns - 1 - s_] for a_, b_, s_ in v["runs"][::-1]]
        for st_ in v["stops"]:
            st_["i"] = n - 1 - st_["i"]
        v["stops"] = v["stops"][::-1]
    # 每条线的长度（米）给时间轴排期用：src 里静态引入，合成的总时长要在加载数据前就知道
    # 画线时长按"有效长度"算（没有站点的路段画快一点）：离最近的站 400 米内原速，
    # 越远越快，1200 米外 4 倍速。公式和 video/src/bus/data.ts 的 tcum 一致，改一处要改两处
    def eff_len(v):
        P_ = np.array(v["pts"])
        ds = np.concatenate([[0], np.linalg.norm(np.diff(P_, axis=0), axis=1)])
        cum_ = np.cumsum(ds)
        sc = np.array([cum_[st_["i"]] for st_ in v["stops"]]) if v["stops"] else np.array([-1e9])
        dstop = np.min(np.abs(cum_[:, None] - sc[None, :]), axis=1)
        fac = 1 + 3 * np.clip((dstop - 400) / 800, 0, 1)
        return float((ds / fac).sum())
    lens = {k: round(eff_len(v)) for k, v in out.items()}
    (ROOT / "video/src/bus/lens.json").write_text(json.dumps(lens, ensure_ascii=False))
    # 同一条线前后两版的差异（线路改走向时在原线上改，不重画）：
    # 离另一版超过 SHARE 米的点算"独有"。独有段从连接点往外量距离：旧版独有段从远端往连接点收，
    # 新版独有段从连接点往外长；两者各自最远的那个距离决定收 / 长要多久（排期用）。
    SHARE = 25.0
    def uniq_reach(A, B):
        d_, _ = cKDTree(B).query(A)
        u = d_ > SHARE
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(A, axis=0), axis=1))])
        best, k = 0.0, 0
        while k < len(A):
            if not u[k]:
                k += 1; continue
            j = k
            while j + 1 < len(A) and u[j + 1]:
                j += 1
            ends = [cum[k]] if k > 0 else []
            ends += [cum[j]] if j < len(A) - 1 else []
            if not ends:
                ends = [cum[k], cum[j]]
            seg = cum[k:j + 1]
            best = max(best, float(np.max(np.min(np.abs(seg[:, None] - np.array(ends)[None, :]), axis=1))))
            k = j + 1
        return round(best)
    def with_br(k_):
        """一个版本的主线加上它的回程分支：比较两版走向时，对方任一方向走过的路都不算独有"""
        return np.vstack([np.array(out[k_]["pts"])] + [np.array(out[b_]["pts"]) for b_ in out[k_].get("branches", []) if b_ in out])
    def sid_seq(k_):
        return [st_.get("sid", st_.get("cname")) for st_ in out[k_]["stops"]]
    def uniq_runs(A, B):
        """A 上相对 B 独有的段：[(起, 止, 最远离连接点距离, 中心)]"""
        d_, _ = cKDTree(B).query(A)
        u = d_ > SHARE
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(A, axis=0), axis=1))])
        res, k = [], 0
        while k < len(A):
            if not u[k]:
                k += 1; continue
            j = k
            while j + 1 < len(A) and u[j + 1]:
                j += 1
            ends = ([cum[k]] if k > 0 else []) + ([cum[j]] if j < len(A) - 1 else [])
            if not ends:
                ends = [cum[k], cum[j]]
            seg = cum[k:j + 1]
            reach = float(np.max(np.min(np.abs(seg[:, None] - np.array(ends)[None, :]), axis=1)))
            if reach > 30:
                res.append((k, j, reach, A[k:j + 1].mean(axis=0)))
            k = j + 1
        return res

    def sections(O_, N_, Oall, Nall):
        """改线分段（前后两段同时改、镜头来回晃 → 分开一段一段改）：
        旧版独有段和新版独有段按位置（中心相距 600 米内）配成一组，按在新线上的先后排序。
        每段 [收回最远距离, 长出最远距离, 中心 x, 中心 y]"""
        ro, rn = uniq_runs(O_, Nall), uniq_runs(N_, Oall)
        items = [("o", r) for r in ro] + [("n", r) for r in rn]
        if not items:
            return []
        par_ = list(range(len(items)))
        def f_(x):
            while par_[x] != x:
                par_[x] = par_[par_[x]]; x = par_[x]
            return x
        for a_ in range(len(items)):
            for b_ in range(a_ + 1, len(items)):
                if np.linalg.norm(items[a_][1][3] - items[b_][1][3]) < 600:
                    par_[f_(a_)] = f_(b_)
        grp_ = {}
        for i_, it in enumerate(items):
            grp_.setdefault(f_(i_), []).append(it)
        TN = cKDTree(N_)
        secs = []
        for its in grp_.values():
            rr = max([r[2] for t, r in its if t == "o"] + [0])
            aa = max([r[2] for t, r in its if t == "n"] + [0])
            c_ = np.mean([r[3] for _, r in its], axis=0)
            key_ = min([r[0] for t, r in its if t == "n"] + [int(TN.query(c_)[1])])
            secs.append((key_, [round(rr), round(aa), round(float(c_[0]), 1), round(float(c_[1]), 1)]))
        return [x for _, x in sorted(secs, key=lambda t: t[0])]

    by_label = {}
    for k_, v in out.items():
        if "parent" not in v:
            by_label.setdefault((v["kind"], v["label"]), []).append(k_)
    morph = {}
    for ids_ in by_label.values():
        for o in ids_:
            for n_ in ids_:
                if o != n_:
                    A_, B_ = np.array(out[o]["pts"]), np.array(out[n_]["pts"])
                    morph[f"{o}|{n_}"] = [uniq_reach(A_, with_br(n_)), uniq_reach(B_, with_br(o))]
    # 不同编号但其实是同一条线改编的（2016 经开区专线 → 2019 年 21 路，站序中间一段一致）
    for o, n_ in [("2016-2016年吉首经开区公交", "2019-09-21路")]:
        A_, B_ = np.array(out[o]["pts"]), np.array(out[n_]["pts"])
        morph[f"{o}|{n_}"] = [uniq_reach(A_, with_br(n_)), uniq_reach(B_, with_br(o))]
    same_ = []
    for key_, (r_, a_) in list(morph.items()):
        o_, n_ = key_.split("|")
        A_n = {st_["name"] for st_ in out[o_]["stops"]}; B_n = {st_["name"] for st_ in out[n_]["stops"]}
        jac = len(A_n & B_n) / max(len(A_n | B_n), 1)
        if (r_ or a_) and max(r_, a_) <= 80 and jac >= 0.85:
            morph[key_] = [0, 0]
            same_.append(f"{o_} → {n_}（{r_}/{a_} 米）")
    print("站点基本相同（站名重合 85% 以上）、差异 80 米内，算走向不变：", len(same_), "对", "；".join(same_[:12]))
    (ROOT / "video/src/bus/morph.json").write_text(json.dumps(morph, ensure_ascii=False))
    msec = {}
    for key_ in morph:
        o_, n_ = key_.split("|")
        if morph[key_] == [0, 0]:
            continue
        sc_ = sections(np.array(out[o_]["pts"]), np.array(out[n_]["pts"]), with_br(o_), with_br(n_))
        if len(sc_) > 0:
            msec[key_] = sc_
    (ROOT / "video/src/bus/morphsec.json").write_text(json.dumps(msec, ensure_ascii=False))
    print("改线分段：", sum(len(v) > 1 for v in msec.values()), "对新旧版本分了多段")
    print("新旧版本差异", len(morph), "对 → video/src/bus/morph.json")
    if STATION_MODE == "history":
        from green_tracks import add_green_tracks
        import history_stops
        add_green_tracks(out, history_stops.events_base())
    dst = ROOT / "video/public/lines.json"
    dst.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":"), default=lambda o: o.item() if hasattr(o, "item") else str(o)))
    print(len(out), "条线路版本 →", dst, f"{dst.stat().st_size / 1e6:.1f} MB")
    # 站点年份表（版本 B 按画面年份显示站名、站位、撤站；版本 A 写空表，渲染时不启用）
    st_path = ROOT / "video/public/stations.json"
    if STATION_MODE in ("history", "thin"):
        import history_stops as _hs2
        _hs2.write_stations(out, st_path, events=STATION_MODE == "history")   # A 版：站名、站位按年份静默换，不放站点变动动画
    else:
        st_path.write_text('{"stations":{},"changes":[]}')
        (ROOT / "video/src/bus/stchg.json").write_text('{"events":[]}')
    # 镜头落点提示（排期按距离算镜头移动时长，不再甩镜头）
    import make_camhint
    make_camhint.make(ROOT, ROOT / "video/src/bus/camhint.json")


if __name__ == "__main__":
    main()
