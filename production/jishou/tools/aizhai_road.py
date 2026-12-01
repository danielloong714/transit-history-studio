"""两条旅游专线的矮寨盘山段。按高德去回程的道路选择，复用底图 OSM 的连续道路。"""
import json
from itertools import groupby

import numpy as np

from geom import fillet, nearest_index


TOUR18 = "现行-旅游专线18路"
TOUR1 = "现行-专线1路旅游专线"
FEEDER = "现行-专线9路"


def restore_aizhai(root, paths, source_index, bundles, updown, origin, scale):
    origin, scale = np.asarray(origin), np.asarray(scale)
    roads = json.loads((root / "data/osm/roads.json").read_text())["elements"]
    ids = {1212262826, 1212262825, 258361584, 499067979, 258361577,
           1027053362, 1027053364, 1027053365, 1027053366, 1027053367}
    ways = {r["id"]: (np.array([[p["lon"], p["lat"]] for p in r["geometry"]]) - origin) * scale
            for r in roads if r["id"] in ids}

    def road(*parts):
        for a, b in zip(parts, parts[1:]):
            if not np.array_equal(a[-1], b[0]):
                raise ValueError("矮寨 OSM 路段的连接节点不一致")
        raw = np.concatenate([parts[0]] + [part[1:] for part in parts[1:]])
        rounded = fillet(raw, tol=0.20, rmax=3, step=1)
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(rounded, axis=0), axis=1))]
        along = np.linspace(0, arc[-1], int(np.ceil(arc[-1] / 6)) + 1)
        return np.column_stack([np.interp(along, arc, col) for col in rounded.T])

    # 分别在两处分岔处分段。两旅的主干使用完全相同的采样，景区环与国道直行各保留一轨。
    foot, bends, top = ways[1212262826], ways[258361584], ways[258361577]
    first = road(foot[26:28])   # 11路在此离开国道
    junction = road(foot[27:], ways[1212262825], bends[:3])  # 专2、专9转县道
    climb = road(bends[2:], ways[499067979], top[:66])
    direct = road(top[65:75])
    scenic = road(ways[1027053362], ways[1027053364][20::-1], ways[1027053366][::-1],
                  ways[1027053365][9:3:-1], ways[1027053367][::-1])
    beyond = road(top[74:80])
    # 中学至山脚沿用已经绘制的专9车道。两个外侧接缝在直路中缓缓接回原轨。
    feeder = paths[FEEDER]
    approach = feeder[nearest_index(feeder, foot[23]):nearest_index(feeder, first[0]) + 1]
    old_exit = paths[TOUR18][nearest_index(paths[TOUR18], beyond[-1])]
    for piece, endpoint, target in ((first, 0, approach[-1]), (beyond, -1, old_exit)):
        dist = np.linalg.norm(piece - piece[endpoint], axis=1)
        piece += np.clip(1 - dist / 45, 0, 1)[:, None] * (target - piece[endpoint])

    def lane_tags(lid):
        segs = bundles[lid]["segs"]
        stops = [end for _, end, _, _ in segs]
        seg_index = np.searchsorted(stops, np.rint(source_index[lid]).astype(int))
        return [(tuple(segs[j][2]), segs[j][3]) for j in seg_index]

    def replace(lid, sections, main=False):
        old = paths[lid]
        pieces, tags = [], []
        if main:
            i = nearest_index(old, approach[0])
            j = nearest_index(old, beyond[-1])
            if i >= j:
                raise ValueError(f"{lid} 矮寨进出山接点顺序有误")
            old_tags = lane_tags(lid)
            pieces.append(old[:i])
            tags.extend(old_tags[:i])
        for pos, (piece, tag) in enumerate(sections):
            part = piece if pos == 0 else piece[1:]
            pieces.append(part)
            tags.extend([tag] * len(part))
        if main:
            pieces.append(old[j + 1:])
            tags.extend(old_tags[j + 1:])
        new = np.concatenate(pieces)
        # 源点、车道区间及映射同时重建。后续法线、站位、分支下标和里程全部按同一条新轨迹算。
        segs, start = [], 0
        for (members, sign), group in groupby(tags):
            end = start + sum(1 for _ in group) - 1
            segs.append([start, end, list(members), sign])
            start = end + 1
        paths[lid], source_index[lid] = new, np.arange(len(new))
        bundles[lid] = {"pts": new / scale + origin, "segs": segs}

    # 保留专9线束中的原排序与符号。专12、岩科村实际在三公里外已分开。
    members, sign = lane_tags(FEEDER)[nearest_index(feeder, foot[23])]
    incoming = (tuple(m for m in members if m in {TOUR18, TOUR1, FEEDER, "现行-专线2路", "现行-吉首11路"}), sign)
    shared = ((TOUR18, TOUR1), 1)
    straight = ((TOUR1 + "#dn2", TOUR1 + "#dn1", TOUR18), 1)
    loop = ((TOUR1, TOUR18 + "#dn1"), 1)
    stem = [(approach, incoming), (first, incoming),
            (junction, ((TOUR18, "现行-专线2路", FEEDER, TOUR1), -1)), (climb, shared)]
    replace(TOUR18, stem + [(direct, straight), (beyond, shared)], main=True)
    replace(TOUR1, stem + [(scenic, loop), (beyond, shared)], main=True)
    replace(TOUR18 + "#dn1", [(scenic, loop)])
    for lid in (TOUR1 + "#dn1", TOUR1 + "#dn2"):
        replace(lid, [(direct[::-1], (straight[0], -1))])
    # 回程点沿行车方向保存；fork/merge 则是回程分支的终点/起点在主线上的位置。
    for parent, branch_ids in ((TOUR18, [TOUR18 + "#dn1"]), (TOUR1, [TOUR1 + "#dn1", TOUR1 + "#dn2"])):
        for branch in updown[parent]:
            if branch["id"] in branch_ids:
                new = paths[branch["id"]]
                branch["fork"], branch["merge"] = (new[[-1, 0]] / scale + origin).tolist()
