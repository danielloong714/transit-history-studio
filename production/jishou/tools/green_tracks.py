"""让实际共路的绿色专线复用一条屏幕折线；站序和揭示进度仍以各自的点为准。"""
from itertools import groupby

import numpy as np
from scipy.optimize import isotonic_regression
from scipy.spatial import cKDTree


def _true_runs(mask):
    """布尔掩码里所有连续区间，右端不含。"""
    bounds = np.flatnonzero(np.diff(np.r_[False, mask, False]))
    return zip(bounds[::2], bounds[1::2])


def _matches(points, tangent, own_members, ref_members, ref, vectors, lengths, tree):
    """返回连续同路的本线点及其在参照线上的有向小数下标。"""
    # 导出的路径约每 6 米一个点。先找附近的参照边，再投影到边上，反向同走也能命中。
    near_mid, _ = tree.query(points, distance_upper_bound=16)
    rows = np.flatnonzero(np.isfinite(near_mid))
    if not len(rows):
        return
    _, edges = tree.query(points[rows], k=list(range(1, min(8, len(vectors)) + 1)))
    delta = points[rows, None] - ref[edges]
    t = np.clip(np.sum(delta * vectors[edges], axis=2) / lengths[edges] ** 2, 0, 1)
    distance = np.linalg.norm(delta - t[:, :, None] * vectors[edges], axis=2)
    cosine = np.sum(tangent[rows, None] * vectors[edges], axis=2) / lengths[edges]
    agreed = own_members[rows, None] & (ref_members[edges] | ref_members[edges + 1])
    # 同走清单有 32 米容差，足以把刚分开的两条道路也列进去。
    # 正式画面用平滑后的线形判定共轨：双方有同路记录处放宽到 4 米；
    # 清单边界有时早几站，只有轨迹几乎相同、方向相符且前后持续时才允许补齐。
    alike = (distance <= 1.5) & (np.abs(cosine) >= np.cos(np.radians(15)))
    possible = alike | (agreed & (distance <= 4) & (np.abs(cosine) >= np.cos(np.radians(35))))
    # 一条环线可能沿原路折返，两趟在同处的投影距离完全相等。优先同向的那一趟；
    # 若连方向也一致，以较早的参照位置打破平局，不依赖近邻树的返回顺序。
    minimum = np.min(np.where(possible, distance, np.inf), axis=1)
    tied = possible & (distance <= minimum[:, None] + 1e-8)
    forward = tied & (cosine > 0)
    tied &= ~np.any(forward, axis=1)[:, None] | forward
    best = np.argmin(np.where(tied, edges + t, np.inf), axis=1)
    good = np.flatnonzero(np.isfinite(minimum))
    if not len(good):
        return
    e = edges[good, best[good]]
    q = e + t[good, best[good]]
    i = rows[good]
    direction = np.sign(cosine[good, best[good]])
    error = distance[good, best[good]]
    alignment = np.abs(cosine[good, best[good]])
    evidence = agreed[good, best[good]]
    # 距参照路段末端只有几米但已经走过终点的点，不能继续固定在终点。
    residual = points[i] - ref[e] - (q - e)[:, None] * vectors[e]
    longitudinal = np.sum(residual * vectors[e], axis=1) / lengths[e]
    lateral = direction * (vectors[e, 0] * residual[:, 1] - vectors[e, 1] * residual[:, 0]) / lengths[e]
    past_end = ((q == 0) & (longitudinal < -1)) | ((q == len(vectors)) & (longitudinal > 1))
    # 对向同走采用递减下标；自交或折返处不能一跳进入同一条参照线的另一趟。
    cuts = np.flatnonzero((np.diff(i) != 1) | (np.diff(direction) != 0) | (np.abs(np.diff(q)) > 3)
                          | (past_end[:-1] != past_end[1:])) + 1
    for group in np.split(np.arange(len(i)), cuts):
        if len(group) < 2 or past_end[group[0]]:
            continue
        arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points[i[group]], axis=0), axis=1))]
        if arc[-1] <= 0:
            continue
        # 很小角度的横穿也能看起来长距离平行。若横向间距从一侧匀速变到另一侧，
        # 两条轨迹始终只有一个交点；真正并线的中间有一段贴合，之后才分岔。
        offsets = lateral[group]
        left, right = offsets[0], offsets[-1]
        if left * right < 0 and min(abs(left), abs(right)) > 0.6:
            straight = left + (right - left) * arc / arc[-1]
            if np.max(np.abs(offsets - straight)) <= max(0.15, 0.12 * abs(right - left)):
                continue
        # 普通斜交和相隔几米的辅路也会进线束清单。须有一段持续相切的线形；
        # 只在确证段之外的 18 米范围内接上有同路记录的圆角。
        close = (error[group] <= 1.5) & (alignment[group] >= np.cos(np.radians(5)))
        exact = (error[group] <= 0.4) & (alignment[group] >= np.cos(np.radians(2)))
        supported = np.zeros(len(group), dtype=bool)
        for seed, min_length in ((close, 55), (exact & evidence[group], 8)):
            for start, stop in _true_runs(seed):
                if arc[stop - 1] - arc[start] >= min_length:
                    supported[start:stop] = True
        if not supported.any():
            continue
        # 空隙内部也按离最近确证点的实际路程限幅，避免一直粘住后来平行的另一条路。
        anchors = arc[supported]
        right = np.searchsorted(anchors, arc).clip(0, len(anchors) - 1)
        gap = np.minimum(np.abs(arc - anchors[right]), np.abs(arc - anchors[np.maximum(0, right - 1)]))
        # 最近点在圆角顶点附近可能暂时倒走。限制成单调轨迹，并防止单步前跃超过
        # 正常点距的两倍；这些修整只用于屏幕坐标，不会改原线点和里程。
        d = direction[group[0]]
        u = d * q[group]
        if np.any(np.diff(u) < 0):
            u = isotonic_regression(u).x
        step = 2 * np.arange(len(u))
        u = step + np.minimum.accumulate(u - step)
        keep = gap <= 18
        yield i[group[keep]], d * u[keep]


def add_green_tracks(lines, events):
    appeared = {}
    for event in events:
        for lid in [new for _, new in event.get("replace", [])] + event.get("add", []):
            appeared.setdefault(lid, len(appeared))
    green = {k: v for k, v in lines.items() if v["kind"] == "zx" and len(v["pts"]) >= 2}
    # 早开线优先，主线排在回程分支之前，所有引用始终朝同一方向，避免成环。
    order = sorted(green, key=lambda k: ("parent" in green[k], appeared.get(green[k].get("parent", k), len(appeared)), k))
    paths = {k: np.asarray(v["pts"], dtype=float) for k, v in green.items()}
    members = {}
    references = {}
    for k, v in green.items():
        p = paths[k]
        vec = np.diff(p, axis=0)
        references[k] = (p, vec, np.maximum(np.linalg.norm(vec, axis=1), 1e-9), cKDTree((p[1:] + p[:-1]) / 2))
        members[k] = {}
        for a, b, si in v["runs"]:
            for other in v["segs"][si][2]:
                if other != k and other in green:
                    if other not in members[k]:
                        members[k][other] = np.zeros(len(p), dtype=bool)
                    members[k][other][a:b+1] = True

    for rank, lid in enumerate(order):
        pts = paths[lid]
        owners = np.full(len(pts), -1, dtype=int)
        positions = np.zeros(len(pts))
        reference_ids = []
        tangent = np.gradient(pts, axis=0)
        tangent /= np.maximum(np.linalg.norm(tangent, axis=1, keepdims=True), 1e-9)
        for ref in order[:rank]:
            ours = members[lid].get(ref)
            theirs = members[ref].get(lid)
            if ours is None:
                ours = np.zeros(len(pts), dtype=bool)
            if theirs is None:
                theirs = np.zeros(len(paths[ref]), dtype=bool)
            for i, q in _matches(pts, tangent, ours, theirs, *references[ref]):
                available = owners[i] < 0
                if np.any(available):
                    # 同一参照线的两趟也要分别编码，不能把折返处合成一次远距离下标跳跃。
                    owners[i[available]] = len(reference_ids)
                    positions[i[available]] = q[available]
                    reference_ids.append(ref)
        runs = []
        for owner, group in groupby(range(len(pts)), key=owners.__getitem__):
            if owner >= 0:
                ids = list(group)
                runs.append([ids[0], reference_ids[owner], np.round(positions[ids], 4).tolist()])
        if runs:
            green[lid]["greenTrack"] = runs
        else:
            green[lid].pop("greenTrack", None)
