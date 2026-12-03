"""全市线路走向审计：把吸附到路网后的每条线（含回程）逐项检查，列出可疑路段并出核对图。

检查项（都在 data/lines/matched.json 的吸附结果上做，单位米）：
  折返  线路在不到 400 米的路程内回到 25 米以内的老地方（打小钩、掉头、绕小圈、毛刺）
  急弯  60 米路程内方向变化超过 120°（画出来就是一个尖钩）
  偏离  和原始数据（高德折线 / 站点连线）相距超过 60 米、连续 100 米以上（吸附到了别的路）
  小路  走在居民区小路、不分级道路上的连续路段超过 250 米（公交优先走主干道）
  漏站  站点离吸附后的路径超过 60 米
输出 out/audit/report.md、out/audit/<序号>.png（每个可疑点一张，蓝=吸附结果，灰=原始数据，红=问题段）
用法：.venv/bin/python tools/route_audit.py [线路id …]
"""
import json
import math
import sys
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
OUT = ROOT / "out/audit"
plt.rcParams["font.family"] = ["Hiragino Sans GB"]
import logging
logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)

VIDEO_SKIP = ("1路/A1路", "1路延长线", "火车站-矮寨镇", "机场巴士", "18（旅游专线）", "碧桂园公交专线外环")
MINOR = {"residential", "unclassified", "living_street", "service", "track", ""}


def W(p):
    return np.array([((x - LON0) * KX, (y - LAT0) * KY) for x, y in p])


def dense(a, step=5.0):
    seg = np.linalg.norm(np.diff(a, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, cum[-1], max(2, int(cum[-1] // step) + 1))
    return np.column_stack([np.interp(t, cum, a[:, 0]), np.interp(t, cum, a[:, 1])])


def runs(mask, minlen_pts):
    out, cur = [], []
    for i, f in enumerate(mask):
        if f:
            cur.append(i)
        elif cur:
            out.append(cur); cur = []
    if cur:
        out.append(cur)
    return [(r[0], r[-1]) for r in out if len(r) >= minlen_pts]


def road_index():
    els = json.loads((ROOT / "data/osm/roads.json").read_text())["elements"]
    pts, cls, segs = [], [], []
    for e in els:
        hw = e.get("tags", {}).get("highway", "")
        g = W([(q["lon"], q["lat"]) for q in e["geometry"]])
        if len(g) < 2:
            continue
        d = dense(g, 8.0)
        pts.append(d); cls += [hw] * len(d)
        segs.append((hw, g))
    return cKDTree(np.vstack(pts)), np.array(cls), segs


def audit_line(lid, P, src, stops, tree, cls):
    """返回问题列表 [(类型, 起, 止, 说明)]，起止是 P 上的下标（P 每 5 米一点）"""
    issues = []
    n = len(P)
    s = np.arange(n) * 5.0
    # 折返：i<j，路程差 30–400 米，直线距离 < 25 米
    T = cKDTree(P)
    seen = np.zeros(n, bool)
    for i in range(n):
        if seen[i]:
            continue
        # 直角转弯前后 15 米也只隔 21 米，所以还要求直线距离不到路程的 35%（真正的折回）
        js = [j for j in T.query_ball_point(P[i], 25.0)
              if 8 <= j - i <= 80 and np.linalg.norm(P[j] - P[i]) < 0.35 * (j - i) * 5]
        if js:
            j = max(js)
            # 双幅路掉头时去回两条只差十几米，同样算
            issues.append(("折返", i, j, f"{(j - i) * 5:.0f} 米路程内回到原处"))
            seen[i:j + 1] = True
    # 急弯：12 个点（60 米）内方向变化 > 120°
    d = np.diff(P, axis=0)
    h = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    for i in range(0, len(h) - 12):
        if seen[i]:
            continue
        turn = abs(h[i + 12] - h[i])
        if turn > math.radians(120):
            issues.append(("急弯", i, i + 13, f"60 米内转 {math.degrees(turn):.0f}°"))
            seen[i:i + 13] = True
    # 偏离原始数据
    if src is not None and len(src) >= 2:
        S = dense(src)
        dd, _ = cKDTree(S).query(P)
        for a, b in runs(dd > 60, 20):
            issues.append(("偏离", a, b, f"离原始数据最远 {dd[a:b + 1].max():.0f} 米，长 {(b - a) * 5:.0f} 米"))
    # 小路
    _, k = tree.query(P)
    minor = np.array([c in MINOR for c in cls[k]])
    for a, b in runs(minor, 50):
        issues.append(("小路", a, b, f"连续 {(b - a) * 5:.0f} 米走小路"))
    # 漏站
    for st in stops:
        if st.get("lon") is None:
            continue
        q = W([(st["lon"], st["lat"])])[0]
        dist, j = T.query(q)
        if dist > 60:
            issues.append(("漏站", max(j - 10, 0), min(j + 10, n - 1), f"站点「{st['name']}」离路径 {dist:.0f} 米"))
    return issues


def main():
    want = set(sys.argv[1:])
    routes = {r["id"]: r for r in json.loads((ROOT / "data/lines/routes.json").read_text())}
    matched = json.loads((ROOT / "data/lines/matched.json").read_text())
    tree, cls, segs = road_index()
    OUT.mkdir(parents=True, exist_ok=True)
    for f in OUT.glob("*.png"):
        f.unlink()
    rep = ["# 线路走向审计", "", "蓝=吸附后的走向，灰虚线=原始数据（高德折线或站点连线），红=问题段，黑点=站点。", ""]
    no = 0
    for lid, r in routes.items():
        if any(x in lid for x in VIDEO_SKIP) or (want and lid not in want):
            continue
        for key, src_path, stops in ((lid, r["path"], r["stops"]), (lid + "#back", r.get("back_path"), [])):
            if key not in matched:
                continue
            P = dense(W(matched[key]))
            src = W(src_path) if src_path else None
            iss = audit_line(key, P, src, stops, tree, cls)
            if not iss:
                continue
            rep.append(f"## {key}（{r['line']}，{r['era']}）")
            for typ, a, b, note in iss:
                no += 1
                rep.append(f"- [{no:03d}] {typ}：{note}　→ out/audit/{no:03d}.png")
                c = P[(a + b) // 2]
                R = max(250.0, float(np.ptp(P[a:b + 1], axis=0).max()) * 0.9)
                fig, ax = plt.subplots(figsize=(6, 6))
                for hw, g in segs:
                    if (np.abs(g - c) < R * 1.3).all(1).any():
                        ax.plot(g[:, 0], g[:, 1], color="#cfcfcf" if hw in MINOR else "#9a9a9a",
                                lw=1 if hw in MINOR else 3, zorder=1)
                if src is not None:
                    ax.plot(src[:, 0], src[:, 1], "--", color="#777", lw=1.2, zorder=2)
                ax.plot(P[:, 0], P[:, 1], color="#2f6db0", lw=2.2, zorder=3)
                ax.plot(P[a:b + 1, 0], P[a:b + 1, 1], color="#d62728", lw=3, zorder=4)
                for k in range(0, len(P) - 1, 30):
                    ax.annotate("", P[k + 1], P[k], arrowprops=dict(color="#2f6db0", arrowstyle="->", lw=1.2), zorder=5)
                for st in stops:
                    if st.get("lon") is not None:
                        q = W([(st["lon"], st["lat"])])[0]
                        if (np.abs(q - c) < R).all():
                            ax.plot(*q, "ko", ms=4, zorder=6); ax.text(q[0] + 8, q[1] + 8, st["name"], fontsize=7, zorder=6)
                ax.set_xlim(c[0] - R, c[0] + R); ax.set_ylim(c[1] - R, c[1] + R); ax.set_aspect(1)
                ax.set_xticks([]); ax.set_yticks([])
                ax.set_title(f"[{no:03d}] {key} {typ}\n{note}", fontsize=9)
                fig.savefig(OUT / f"{no:03d}.png", dpi=70); plt.close(fig)
            rep.append("")
    (OUT / "report.md").write_text("\n".join(rep))
    print(no, "个可疑点 → out/audit/report.md")


if __name__ == "__main__":
    main()
