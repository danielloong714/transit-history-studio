"""相近站名全局审查（宏大广场 / 宏达广场这种类似名字全局审查一遍，二选一合并）。

读 video/public/lines.json 里所有站（用原始站名 raw，不受已有合并影响），两两比较：
  · 同音（拼音完全相同、字不同），如 宏大广场 / 宏达广场
  · 只差一个字（长度相同、一字之差），如 州栲胶厂 / 州拷胶厂
  · 一个名字包含另一个、只多"市""州""站""吉首"这类前后缀，如 光明小学 / 市光明小学
且两站相距 300 米内 → 同一个站。留用的线路多的那个名字（一样多取较新的线用的），另一个记为写法别名。
站名表（station_names.json）里已经确认过的关系不动；人工否决的写在 data/lines/similar_names_reject.json。
结果：data/lines/similar_names.json（导出时并入别名），清单 out/qa/similar_names.md。
用法：先跑一次 export_video_data.py，再跑本脚本，再跑一次 export_video_data.py
"""
import json
import math
import re
from pathlib import Path

import numpy as np
from pypinyin import lazy_pinyin
from scipy.spatial import cKDTree

ROOT = Path(__file__).resolve().parent.parent
AFFIX = ("吉首市", "吉首", "湘西州", "湘西", "市", "州", "站", "路口", "（", "）", "(", ")", "·")


def year_of(era):
    if era.startswith("现行"):
        return 2026
    m = re.search(r"(19|20)\d\d", era)
    return int(m.group(0)) if m else 2026


def strip(n):
    s = n
    changed = True
    while changed:
        changed = False
        for a in AFFIX:
            if s.startswith(a) and len(s) > len(a) + 1:
                s, changed = s[len(a):], True
            if s.endswith(a) and len(s) > len(a) + 1:
                s, changed = s[:-len(a)], True
    return s


def similar(a, b):
    if a == b:
        return None
    if lazy_pinyin(a) == lazy_pinyin(b):
        return "同音"
    if len(a) == len(b) and len(a) >= 3 and sum(x != y for x, y in zip(a, b)) == 1:
        return "一字之差"
    sa, sb = strip(a), strip(b)
    if sa == sb and len(sa) >= 2:
        return "前后缀不同"
    if len(sa) >= 3 and len(sb) >= 3 and (sa in sb or sb in sa) and abs(len(sa) - len(sb)) <= 2:
        return "包含"
    return None


def main():
    d = json.loads((ROOT / "video/public/lines.json").read_text())
    names = json.loads((ROOT / "data/lines/station_names.json").read_text())
    known = {}
    for cur, v in names.items():
        if cur.startswith("_") or not isinstance(v, dict):
            continue
        for a in v.get("aliases", []) + [h["name"] if isinstance(h, dict) else h for h in v.get("history", [])]:
            known[a] = cur
    rej_p = ROOT / "data/lines/similar_names_reject.json"
    reject = {tuple(sorted(x)) for x in json.loads(rej_p.read_text())} if rej_p.exists() else set()
    # 每个原始站名：位置列表、用它的线路和年份
    pos, use = {}, {}
    for lid, v in d.items():
        if "parent" in v:
            continue
        y = year_of(v["era"])
        for st in v["stops"]:
            n = st.get("raw") or st["name"]
            pos.setdefault(n, []).append(v["pts"][st["i"]])
            u = use.setdefault(n, {"lines": set(), "year": 0})
            u["lines"].add(lid); u["year"] = max(u["year"], y)
    nm = list(pos)
    P = np.array([np.mean(pos[n], axis=0) for n in nm])
    pairs = []
    for i, j in cKDTree(P).query_pairs(300.0):
        a, b = nm[i], nm[j]
        kind = similar(a, b)
        if not kind or tuple(sorted((a, b))) in reject:
            continue
        # 已经确认过是同一个站（规范名相同）就跳过；确认过各有去向的也不动
        ca, cb = known.get(a, a), known.get(b, b)
        if ca == cb:
            continue
        if a in known and b in known:
            continue
        # 同一条线同时停这两个名字：是两个站，不并
        if use[a]["lines"] & use[b]["lines"]:
            continue
        ka = (len(use[a]["lines"]), use[a]["year"])
        kb = (len(use[b]["lines"]), use[b]["year"])
        keep, drop = (a, b) if ka >= kb else (b, a)
        if drop in known:          # 被并的那个已在站名表里有归属：改为并到它的规范名
            keep, drop = drop, keep
        pairs.append((keep, drop, kind, float(np.linalg.norm(P[i] - P[j])), len(use[keep]["lines"]), len(use[drop]["lines"])))
    alias = {}
    for keep, drop, *_ in sorted(pairs, key=lambda t: t[3]):
        if drop not in alias and keep not in alias:
            alias[drop] = known.get(keep, keep)
    (ROOT / "data/lines/similar_names.json").write_text(json.dumps(alias, ensure_ascii=False, indent=1))
    lines = ["# 相近站名合并清单", "", "留用名 ← 合并掉的名字（类型，相距，各自用的线路数）。不对的写进 data/lines/similar_names_reject.json 再重跑。", ""]
    for keep, drop, kind, dist, nk, nd in sorted(pairs, key=lambda t: t[0]):
        lines.append(f"- {keep} ← {drop}（{kind}，{dist:.0f} 米，{nk} 条线 / {nd} 条线）")
    (ROOT / "out/qa/similar_names.md").write_text("\n".join(lines), encoding="utf-8")
    print(f"相近站名 {len(pairs)} 对，并入别名 {len(alias)} 个 → data/lines/similar_names.json，清单 out/qa/similar_names.md")


if __name__ == "__main__":
    main()
