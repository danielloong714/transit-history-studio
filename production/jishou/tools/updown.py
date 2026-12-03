"""上下行分走段：只有去程和回程走不同道路的那一段才单独画。

规则：
1. 回程离去程超过 SEP 米、且连续长度够 MINLEN 的路段，才算"分走"；双幅路两侧不算。
2. 分走段两头都必须回到去程上（中途分开、后面又合并）。碰到线路端点的分走段是终点掉头或绕圈，
   不画，线路一条画到终点为止。
3. 分走段从"分开的路口"开始、到"合并的路口"结束：取回程离开去程前的最后一个贴合点和重新贴合后的第一个点。
4. 箭头只标在分走段上，两个方向都标：回程分支一条，去程上同一对路口之间的一段一条。

输出 data/lines/updown.json：
{线路id: [{"id": "线路id#dn1", "pts": [[lon,lat]…] 回程分支（按回程行驶方向）,
           "fork": [lon,lat] 去程上的分开路口, "merge": [lon,lat] 去程上的合并路口}]}
bundle_offsets.py 把每条回程分支当一条独立的线参与车道分配，所以它在共用道路上有自己的车道，
不会压在别的线上。
用法：.venv/bin/python tools/updown.py
"""
import json
import math
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
LON0, LAT0 = 109.70, 28.27
KX = math.cos(math.radians(LAT0)) * 111320
KY = 110540
SEP = 40.0       # 回程离去程超过 40 米才算走了别的路
MINLEN = 150.0   # 分走段至少 150 米
ENDGAP = 2       # 分走段离回程端点不到 2 个采样点，就算碰到端点（掉头 / 绕圈）


def W(p):
    return np.array([((x - LON0) * KX, (y - LAT0) * KY) for x, y in p])


def LL(a):
    return [[round(x / KX + LON0, 7), round(y / KY + LAT0, 7)] for x, y in a]


def plen(a):
    return float(np.linalg.norm(np.diff(a, axis=0), axis=1).sum()) if len(a) > 1 else 0.0


def dense(a, step=5.0):
    seg = np.linalg.norm(np.diff(a, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    t = np.linspace(0, cum[-1], max(2, int(cum[-1] // step) + 1))
    return np.column_stack([np.interp(t, cum, a[:, 0]), np.interp(t, cum, a[:, 1])])


def main():
    matched = json.loads((ROOT / "data/lines/matched.json").read_text())
    out, dropped = {}, []
    for k, bk in matched.items():
        if not k.endswith("#back"):
            continue
        lid = k[:-5]
        if lid not in matched or len(bk) < 2:
            continue
        M, B = dense(W(matched[lid])), dense(W(bk))
        d, _ = cKDTree(M).query(B)
        far = d > SEP
        runs, cur = [], []
        for i, f in enumerate(far):
            if f:
                cur.append(i)
            elif cur:
                runs.append(cur); cur = []
        if cur:
            runs.append(cur)
        res = []
        for ru in runs:
            a, b = ru[0] - 1, ru[-1] + 1           # 分开前最后一个贴合点、合并后第一个贴合点
            seg = B[max(a, 0): min(b, len(B) - 1) + 1]
            ln = plen(seg)
            if ln < MINLEN:
                continue
            if a < ENDGAP or b > len(B) - 1 - ENDGAP:
                dropped.append(f"{lid} 端点处 {ln:.0f} 米（掉头 / 绕圈，不画）")
                continue
            tree = cKDTree(M)
            fork = M[tree.query(B[b])[1]]          # 回程方向相反：回程的"合并点"是去程的"分开点"
            merge = M[tree.query(B[a])[1]]
            res.append({"id": f"{lid}#dn{len(res) + 1}", "pts": LL(seg), "fork": LL([fork])[0], "merge": LL([merge])[0],
                        "len": round(ln)})
        if res:
            out[lid] = res
    (ROOT / "data/lines/updown.json").write_text(json.dumps(out, ensure_ascii=False, indent=1))
    for lid, v in out.items():
        print(lid, [f"{x['len']} 米" for x in v])
    print("不画：")
    for s in dropped:
        print("  ", s)


if __name__ == "__main__":
    main()
