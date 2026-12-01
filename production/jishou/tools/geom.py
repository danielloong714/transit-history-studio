"""线路几何工具：在贴路的前提下只把转角做圆。

fillet(pts, tol, rmax)：
1. 先用 Douglas-Peucker 把密集采样的路径简化成折线，误差不超过 tol（贴路：直线段仍在道路中心线上）；
2. 在每个折点处用一段圆弧替换尖角：圆弧和前后两条直线相切，
   半径 = min(rmax, 前后两段中较短那段的 45% 能容纳的半径)，保证圆弧不吃掉整段直路；
3. 切线长度 t = min(rmax, 较短边的 45%)，半径由 t 和转角算出：小折角得到很缓的长圆弧，不会留下折痕。
单位随输入（像素或米都行）。
"""
import math

import numpy as np
from shapely.geometry import LineString


def fillet(pts, tol=1.5, rmax=30.0, step=2.0, rmin=0.0):
    pts = np.asarray(pts, float)
    if len(pts) < 3:
        return pts
    simp = np.array(LineString(pts).simplify(tol, preserve_topology=False).coords)
    if len(simp) < 3:
        return simp
    out = [simp[0]]
    for i in range(1, len(simp) - 1):
        a, b, c = simp[i - 1], simp[i], simp[i + 1]
        v1, v2 = b - a, c - b
        l1, l2 = np.linalg.norm(v1), np.linalg.norm(v2)
        if l1 < 1e-6 or l2 < 1e-6:
            continue
        u1, u2 = v1 / l1, v2 / l2
        cosang = float(np.clip(np.dot(u1, u2), -1, 1))
        theta = math.acos(cosang)          # 转向角
        if theta < math.radians(0.3):
            out.append(b)
            continue
        # 按切线长度定圆角（道路上的小折角也要带一点弧度转过去）：
        # 切点离折点 t = min(rmax, 两侧较短边的 45%)，半径 R = t / tan(θ/2)。
        # 折角小 → 半径大、圆弧又长又缓；直角 → R ≈ rmax；锐角 → 半径小但切线仍然够长。
        t = min(rmax, 0.45 * min(l1, l2))
        R = t / max(math.tan(theta / 2), 1e-6)
        # 急转（锐角路口）半径也不能太小：车道往内侧偏移会大于半径，内侧的线就折出尖角（）。
        # 半径至少 rmin，前后直路放不下时取放得下的最大值
        if R < rmin:
            R = min(rmin, 0.45 * min(l1, l2) / max(math.tan(theta / 2), 1e-6))
            t = R * math.tan(theta / 2)
        p1, p2 = b - u1 * t, b + u2 * t    # 两个切点
        # 圆心：p1 沿 u1 的法向偏 R，偏向转弯内侧
        cross = u1[0] * u2[1] - u1[1] * u2[0]
        nrm = np.array([-u1[1], u1[0]]) * (1 if cross > 0 else -1)
        ctr = p1 + nrm * R
        a1 = math.atan2(p1[1] - ctr[1], p1[0] - ctr[0])
        a2 = math.atan2(p2[1] - ctr[1], p2[0] - ctr[0])
        da = (a2 - a1 + math.pi) % (2 * math.pi) - math.pi
        n = max(2, int(abs(da) * R / step))
        out.append(p1)
        for k in range(1, n):
            ang = a1 + da * k / n
            out.append(ctr + R * np.array([math.cos(ang), math.sin(ang)]))
        out.append(p2)
    out.append(simp[-1])
    return np.array(out)


def nearest_index(poly, q):
    d = ((poly - q) ** 2).sum(1)
    return int(np.argmin(d))


def normals(poly):
    d = np.gradient(poly, axis=0)
    n = np.column_stack([-d[:, 1], d[:, 0]])
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)


def merge_short(poly, lmin):
    """把短于 lmin 的中间小段合并掉：用前后两段直线延长线的交点代替这一小段的两个端点。
    路口附近的小折段合并后，转弯就只剩"进口直路 + 出口直路 + 一个转角点"。"""
    P = [np.asarray(p, float) for p in poly]
    changed = True
    while changed and len(P) > 3:
        changed = False
        for i in range(1, len(P) - 2):
            a, b, c, d = P[i - 1], P[i], P[i + 1], P[i + 2]
            if np.linalg.norm(c - b) >= lmin:
                continue
            # 直线 ab 与直线 cd 的交点
            r, s = b - a, d - c
            den = r[0] * s[1] - r[1] * s[0]
            if abs(den) > 1e-9:
                t = ((c - a)[0] * s[1] - (c - a)[1] * s[0]) / den
                x = a + r * t
                if np.linalg.norm(x - (b + c) / 2) > 3 * lmin:   # 两线几乎平行时交点太远，改用中点
                    x = (b + c) / 2
            else:
                x = (b + c) / 2
            P[i:i + 2] = [x]
            changed = True
            break
    return np.array(P)


def round_path(pts, tol=1.5, lmin=22.0, rmax=45.0, step=2.0, rmin=0.0):
    """贴路 + 转弯圆弧：简化（误差 ≤ tol）→ 合并路口小段（< lmin）→ 转角倒圆角（半径至多 rmax）→ 按 step 加密。"""
    pts = np.asarray(pts, float)
    if len(pts) < 3:
        return pts
    simp = np.array(LineString(pts).simplify(tol, preserve_topology=False).coords)
    if len(simp) >= 4:
        simp = merge_short(simp, lmin)
    F = fillet(simp, tol=0.01, rmax=rmax, step=step, rmin=rmin)
    # 加密成均匀间距，方便后面按法线偏移
    seg = np.linalg.norm(np.diff(F, axis=0), axis=1)
    cum = np.concatenate([[0], np.cumsum(seg)])
    n = max(2, int(cum[-1] // step) + 1)
    t = np.linspace(0, cum[-1], n)
    return np.column_stack([np.interp(t, cum, F[:, 0]), np.interp(t, cum, F[:, 1])])


def turn_radius(P, span=4):
    """每个点的局部转弯半径（用前后各 span 个点的三点外接圆）；两端点给无穷大"""
    P = np.asarray(P, float)
    n = len(P)
    R = np.full(n, np.inf)
    if n < 2 * span + 1:
        return R
    a, b, c = P[:-2 * span], P[span:-span], P[2 * span:]
    ab = np.linalg.norm(b - a, axis=1); bc = np.linalg.norm(c - b, axis=1); ca = np.linalg.norm(a - c, axis=1)
    cr = np.abs((b - a)[:, 0] * (c - a)[:, 1] - (b - a)[:, 1] * (c - a)[:, 0])
    R[span:-span] = ab * bc * ca / np.maximum(2 * cr, 1e-9)
    return R


def limit_curvature(P, rmin=60.0, maxdev=40.0, iters=400, span=4):
    """曲率限制（急弯处绝不能出现尖钩）：转弯半径小于 rmin 的点反复往两侧邻点中点收，
    直到半径够大；每个点离原位置最多挪 maxdev（米），以免离开道路太远。两端点不动。
    效果是锐角路口的内角被削成一段足够大的圆弧，车道往内偏移后仍然是圆的。"""
    P = np.asarray(P, float).copy()
    P0 = P.copy()
    n = len(P)
    for _ in range(iters):
        R = turn_radius(P, span)
        bad = np.where(R < rmin)[0]
        if not len(bad):
            break
        # 坏点及其前后 span 个点一起收，收得均匀
        idx = np.unique(np.clip((bad[:, None] + np.arange(-span, span + 1)[None, :]).ravel(), 1, n - 2))
        mid = (P[idx - 1] + P[idx + 1]) / 2
        P[idx] = P[idx] * 0.5 + mid * 0.5
        dev = P[idx] - P0[idx]
        dl = np.linalg.norm(dev, axis=1)
        over = dl > maxdev
        P[idx[over]] = P0[idx[over]] + dev[over] / dl[over, None] * maxdev
    return P


def round_sharp(P, rmin=60.0, span=4):
    """急弯局部磨圆：对每个半径小于 rmin 的弯，只在弯附近混入高斯平滑后的线，平滑一档档加大（sigma 3→40 个点），
    直到这个弯的半径够 rmin。混合权重从弯心往外按高斯衰减，和原线之间没有接缝；离弯远的地方完全不动（仍贴路）。"""
    from scipy.ndimage import gaussian_filter1d
    P = np.asarray(P, float).copy()
    n = len(P)
    for _ in range(30):
        R = turn_radius(P, span)
        bad = np.where(R < rmin)[0]
        if not len(bad):
            break
        c = int(bad[np.argmin(R[bad])])
        for sg in (3, 5, 8, 12, 18, 26, 40):
            Q = np.column_stack([gaussian_filter1d(P[:, 0], sg, mode="nearest"), gaussian_filter1d(P[:, 1], sg, mode="nearest")])
            k = np.arange(n)
            w = np.exp(-(((k - c) / (2.5 * sg + 6)) ** 2))[:, None]
            w[0] = w[-1] = 0  # 两端点不动
            T = P * (1 - w) + Q * w
            lo, hi = max(0, c - 3 * sg - 10), min(n, c + 3 * sg + 10)
            if np.min(turn_radius(T, span)[lo:hi]) >= rmin * 0.95 or sg == 40:
                P = T
                break
    return P
