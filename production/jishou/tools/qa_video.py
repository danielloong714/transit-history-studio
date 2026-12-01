"""视频数据自查（问题自己查完再出片）→ out/qa/report.md

每次 export_video_data.py 之后跑。检查 video/public/lines.json：
  胶囊过宽   同一个站各线在线上的对齐点相距超过 60 米（会画出横跨几条路的长胶囊）
  站太近     同一条线相邻两站沿线不到 60 米
  急弯       线路转弯半径小于 25 米（车道偏移后会折出尖角）
  线头打钩   两头最后 150 米里转向超过 100°
  孤站       站点离线路超过 30 米
渲染时的站名、色块、图标重叠由 BusDraft 打日志（QA overlap），整片渲染后用 grep 看。
用法：.venv/bin/python tools/qa_video.py
"""
import json
import math
import sys
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import geom  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
ll = lambda p: f"{p[0] / KX + LON0:.4f},{p[1] / KY + LAT0:.4f}"


def year_of(v):
    import re
    if v["era"].startswith("现行"):
        return 2026
    m_ = re.search(r"(19|20)\d\d", v["era"])
    return int(m_.group(0)) if m_ else 2026


def lane_issues(lines, trees):
    """按物理车道检查相对次序，采样匹配仍要求两条实际路线在当地互列为同走。"""
    green = {k for k, line in lines.items() if line["kind"] == "zx"}
    track = {k: "共用绿轨" if k in green else k for k in lines}
    seg_at, ranks, green_span = {}, {}, {}
    for k, line in lines.items():
        at = np.zeros(len(line["pts"]), dtype=int)
        spans = np.full(len(at), -1, dtype=int)
        ranks[k] = []
        for _, _, members, sign in line["segs"]:
            lanes = dict.fromkeys(track.get(m, m) for m in members)
            ranks[k].append({lane: rank * sign for rank, lane in enumerate(lanes)})
        previous = set()
        for lo, hi, seg in line["runs"]:
            at[lo:hi + 1] = seg
            members = green.intersection(line["segs"][seg][2])
            if members:
                if previous.isdisjoint(members):
                    span = lo
                spans[lo:hi + 1] = span
            previous = members
        seg_at[k] = at
        green_span[k] = spans

    overlaps, swaps = [], []
    seen = set()
    normals = {k: np.asarray(line["nrm"]) for k, line in lines.items()}
    for k, line in lines.items():
        own = track[k]
        for j in range(0, len(line["pts"]), 5):
            p = line["pts"][j]
            seg = seg_at[k][j]
            members = line["segs"][seg][2]
            if k not in members:
                continue
            for m in members:
                if m not in lines or "#" in m or track[m] == own:
                    continue
                key = frozenset((k, m))
                if m in green:
                    key = (k, green_span[k][j])
                if key in seen:
                    continue
                distance, _ = trees[m].query(p)
                if distance > 32:
                    continue
                # 原路折返时可以匹配两趟，只要有一趟在实际同走位置的左右关系一致就通过。
                other = track[m]
                side = np.sign(ranks[k][seg][other] - ranks[k][seg][own])
                conflict = None
                for i in trees[m].query_ball_point(p, distance + 4):
                    peer_seg = seg_at[m][i]
                    peer_members = lines[m]["segs"][peer_seg][2]
                    if k not in peer_members or m not in peer_members:
                        continue
                    peer = ranks[m][peer_seg]
                    peer_side = np.sign(peer[own] - peer[other])
                    orientation = np.sign(np.dot(normals[k][j], normals[m][i]))
                    if side == -peer_side * orientation:
                        conflict = None
                        break
                    conflict = i
                if conflict is None:
                    continue
                if k in green:
                    key = (m, green_span[m][conflict])
                if key not in seen:
                    seen.add(key)
                    overlaps.append(f"{k} 和 {m} @ {ll(p)}")

    def flips_side(own, other, old, new):
        return (old[other] - old[own]) * (new[other] - new[own]) < 0

    green_crossings = {}
    for k, line in lines.items():
        if k.startswith("早年"):
            continue
        own = track[k]
        reports, city_rows = [], {}
        segs = line["segs"]
        if k not in green:
            # 城区之间沿用原QA的相邻 segs、报告点和成员顺序，便于逐条对照 T1/T2。
            for i, (a, b) in enumerate(zip(segs, segs[1:])):
                old, new = ranks[k][i:i + 2]
                if own not in old or own not in new:
                    continue
                flips = [m for m in a[2] if m not in green and m in new
                         and flips_side(own, m, old, new)]
                if flips:
                    reports.append((line["pts"][b[0]], flips))
                    city_rows[i, i + 1] = flips

        # 绿轨对城区只比较实际相接的 runs，前后须有同一条专线持续同走。
        for a, b in zip(line["runs"], line["runs"][1:]):
            old, new = ranks[k][a[2]], ranks[k][b[2]]
            shared = set(segs[a[2]][2]).intersection(segs[b[2]][2])
            if k not in shared or green.isdisjoint(shared):
                continue
            p = line["pts"][b[0]]
            if k not in green:
                if flips_side(own, "共用绿轨", old, new):
                    existing = city_rows.get((a[2], b[2]))
                    if existing is None:
                        reports.append((p, ["共用绿轨"]))
                    elif "共用绿轨" not in existing:
                        existing.append("共用绿轨")
                continue

            flips = []
            for other in segs[a[2]][2]:
                if other in green or other not in shared or not flips_side(own, other, old, new):
                    continue
                # 多条专线在同一位置观察到同一城区车道换边，只归一次。
                # 仅合并确实互列同走的不同专线，保留本线下一处换边。
                nearby = next((row for row in green_crossings.get(other, [])
                               if k not in row[2] and k in row[1] and shared & row[2]
                               and math.dist(p, row[0]) <= 32), None)
                if nearby is not None:
                    nearby[2].add(k)
                    continue
                green_crossings.setdefault(other, []).append((p, shared & green, {k}))
                flips.append(other)
            if flips:
                reports.append((p, flips))
        for p, flips in reports:
            unit = "个车道成员" if k in green or "共用绿轨" in flips else "条线"
            swaps.append(f"{k} @ {ll(p)}：和 {len(flips)} {unit}换边（{'、'.join(flips[:3])}）")
    return overlaps, swaps


def main():
    d = json.loads((ROOT / "video/public/lines.json").read_text())
    issues = {"胶囊过宽": [], "站太近": [], "急弯": [], "线头打钩": [], "孤站": [], "主干道孤站": []}
    trees = {k: cKDTree(np.array(v["pts"])) for k, v in d.items()}
    by_sid = {}
    for k, v in d.items():
        P = np.array(v["pts"])
        cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
        for a, b in zip(v["stops"], v["stops"][1:]):
            if a["sid"] != b["sid"] and abs(cum[b["i"]] - cum[a["i"]]) < 60:
                issues["站太近"].append(f"{k}：{a['name']} — {b['name']} 相距 {abs(cum[b['i']] - cum[a['i']]):.0f} 米")
        for st in v["stops"]:
            by_sid.setdefault(st["sid"], []).append((k, st))
        if len(P) > 12:
            R = geom.turn_radius(P)
            i = int(np.argmin(R))
            if R[i] < 25:
                issues["急弯"].append(f"{k}：半径 {R[i]:.0f} 米 @ {ll(P[i])}")
        for end in (P, P[::-1]):
            if len(end) > 30:
                dd = np.diff(end[-26:], axis=0)
                h = np.unwrap(np.arctan2(dd[:, 1], dd[:, 0]))
                if abs(h[-1] - h[0]) > math.radians(100):
                    issues["线头打钩"].append(f"{k} @ {ll(end[-1])}")
    for sid, ms in by_sid.items():
        ax, ay = ms[0][1].get("ax"), ms[0][1].get("ay")
        if ax is None:
            continue
        pts = []
        for k, st in ms:
            # 改名挪位之前的旧站（离公认位置 60 米外）画在自己的位置，不算进胶囊宽度
            if np.linalg.norm(np.array(d[k]["pts"][st["i"]]) - [ax, ay]) > 60:
                continue
            dist, j = trees[k].query([ax, ay])
            if dist > 30:
                issues["孤站"].append(f"{k}：{st['name']} 离线 {dist:.0f} 米")
            pts.append(np.array(d[k]["pts"][j]))
        if len(pts) > 1:
            span = max(np.linalg.norm(p - q) for p in pts for q in pts)
            if span > 60:
                issues["胶囊过宽"].append(f"{ms[0][1]['name']}：{span:.0f} 米，{len({k for k, _ in ms})} 条线")
    # 主干道孤站：同一时期（同一个年代前缀）的非 K、非 22 线从 25 米内经过却不停
    for sid, ms in by_sid.items():
        if len({k for k, _ in ms}) != 1:
            continue
        k0, st0 = ms[0]
        p0 = np.array(d[k0]["pts"][st0["i"]])
        era0 = k0.split("-")[0]
        for k, v in d.items():
            if k == k0 or "parent" in v or v["label"].startswith("K") or v["label"] in ("22", "机场", "花垣") or abs(year_of(v) - year_of(d[k0])) > 2:
                continue
            if trees[k].query(p0)[0] < 25:
                issues["主干道孤站"].append(f"{k0}：{st0['name']}（{k} 经过不停）")
                break
    # 改名挪位漏网（后开的线经过老站不停 → 老站改名挪位，已开通线路要联动）：
    # 后开的普通线从某站 25 米内经过、不属于这个站、自己沿线 60 米内也没有站 → 列出来
    issues["改名挪位漏网"] = []
    _sn = json.loads((ROOT / "data/lines/station_names.json").read_text())
    KNOWN = set()
    for k_, e_ in _sn.items():
        if isinstance(e_, dict):
            KNOWN.add(k_)
            for f_ in ("aliases", "history"):
                for x_ in e_.get(f_, []):
                    KNOWN.add(x_ if isinstance(x_, str) else x_.get("name", ""))
    cums = {}
    for k, v in d.items():
        P = np.array(v["pts"]); cums[k] = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    EXP = lambda v: v["label"].startswith("K") or v["label"] in ("22", "机场", "花垣")
    for sid, ms in by_sid.items():
        lids = {k for k, _ in ms}
        k0, st0 = ms[0]
        p0 = np.array(d[k0]["pts"][st0["i"]])
        ymax = max(year_of(d[k]) for k in lids)
        for k, v in d.items():
            if k in lids or "parent" in v or EXP(v) or year_of(v) <= ymax:
                continue
            dd, j = trees[k].query(p0)
            if dd > 25:
                continue
            at = cums[k][j]
            own = sorted(((abs(cums[k][s["i"]] - at), s) for s in v["stops"]), key=lambda t: t[0])
            if own and own[0][0] < 60:
                continue
            # 只有满足改名挪位条件的才算漏网：新线 250 米内有站 Y，老线都不停 Y、都从 Y 60 米内经过
            if not own or own[0][0] >= 250:
                continue
            ys = own[0][1]
            ylines = {l for l, _ in by_sid[ys["sid"]]}
            pY = np.array(v["pts"][ys["i"]])
            if ylines & lids or any(trees[l].query(pY)[0] > 35 for l in lids):
                continue   # 老站后来撤掉了（老线本来就停 Y）或老线不走这条路：不是改名
            xc = {s_["cname"] for _, s_ in ms}
            if ys["cname"] not in xc:
                if any(s_["name"] in KNOWN or s_["raw"] in KNOWN for _, s_ in ms):
                    continue   # 站名表已确认去向
                if any(np.linalg.norm(np.array(d[l]["pts"][s_["i"]]) - pY) < 120 for l in lids for s_ in d[l]["stops"] if s_["sid"] != sid):
                    continue   # 老线在 Y 旁边本来就有站：X 是撤掉了
            issues["改名挪位漏网"].append(f"{st0['name']} → {ys['name']}？（{'、'.join(sorted(lids))[:40]}）：{k} 经过不停")
    # 相邻异站：不同站号、同一条路上、相距 60 米内、没有线同时停这两个站（应该是一个站）
    issues["相邻异站"] = []
    allp = [(k, s_, np.array(v["pts"][s_["i"]])) for k, v in d.items() if "parent" not in v for s_ in v["stops"]]
    sl = {}
    for k, s_, _ in allp:
        sl.setdefault(s_["sid"], set()).add(k)
    seenp = set()
    for i, j in cKDTree(np.array([q for _, _, q in allp])).query_pairs(60.0):
        (la, sa, pa), (lb, sb, pb) = allp[i], allp[j]
        if sa["sid"] == sb["sid"] or la == lb or sl[sa["sid"]] & sl[sb["sid"]]:
            continue
        if trees[lb].query(pa)[0] > 25 or trees[la].query(pb)[0] > 25:
            continue
        key = tuple(sorted((sa["sid"], sb["sid"])))
        if key in seenp:
            continue
        seenp.add(key)
        issues["相邻异站"].append(f"{sa['name']}（{la}）— {sb['name']}（{lb}）相距 {np.linalg.norm(pa - pb):.0f} 米")
    # 站组离散：同一个站号里有站点离公认位置 150 米以上（改名挪位的旧站允许，但旧站数量很少），列出来逐个核对
    issues["站组离散"] = []
    for sid, ms in by_sid.items():
        ax, ay = ms[0][1].get("ax"), ms[0][1].get("ay")
        far_ = [(k, st) for k, st in ms if np.linalg.norm(np.array(d[k]["pts"][st["i"]]) - [ax, ay]) > 150]
        if far_ and len(far_) * 2 >= len(ms):
            issues["站组离散"].append(f"{ms[0][1]['name']}：{len(far_)}/{len(ms)} 个站离公认位置 150 米以上（{far_[0][1]['name']}）")
    # 离路（线必须严格贴底图白色道路）：最终中心线连续离最近道路 25 米以上、超过 80 米长
    issues["离路"] = []
    from shapely.geometry import LineString, Point
    from shapely.strtree import STRtree
    rd = json.loads((ROOT / "data/region/osm/roads.json").read_text())
    rd["elements"] += json.loads((ROOT / "data/osm_patch/roads.json").read_text())["elements"]  # 手工补的桥
    LON0_, LAT0_ = 109.70, 28.27
    rg = [LineString([((p_["lon"] - LON0_) * KX, (p_["lat"] - LAT0_) * KY) for p_ in e["geometry"]])
          for e in rd["elements"] if len(e.get("geometry") or []) > 1
          and e["tags"].get("highway", "") not in ("footway", "path", "steps", "cycleway", "pedestrian", "track", "construction", "proposed")]
    rt = STRtree(rg)
    for k, v in d.items():
        P = np.array(v["pts"])[::2]
        far = np.array([rg[rt.nearest(Point(q))].distance(Point(q)) > 25 for q in P])
        run = 0
        for j, f_ in enumerate(far):
            run = run + 1 if f_ else 0
            if run == 7:   # 约 84 米
                issues["离路"].append(f"{k} @ {ll(P[j])}")
    issues["叠线"], issues["车道对调"] = lane_issues(d, trees)
    out = ROOT / "out/qa"
    out.mkdir(parents=True, exist_ok=True)
    lines = ["# 视频数据自查", ""]
    for k, v in issues.items():
        lines.append(f"## {k}：{len(v)}")
        lines += [f"- {x}" for x in v[:200]]
        lines.append("")
    (out / "report.md").write_text("\n".join(lines), encoding="utf-8")
    print("  ".join(f"{k} {len(v)}" for k, v in issues.items()), "→ out/qa/report.md")


if __name__ == "__main__":
    main()
