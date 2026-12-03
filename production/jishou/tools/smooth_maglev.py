"""凤凰磁浮线顺滑（早期版本里磁浮线头一顿一顿地跳，跟拍镜头也跟着抖）。
rail.json 的磁浮线是 OSM 原始折线，点距 10–477 米不等、有折角：画线按点推进会停住再跳，镜头跟着顿。
这里只处理磁浮：原始折线存进 maglev_raw（每次都从它重做，重复运行结果一样），6 米等距重采样，
高斯平滑（sigma 约 24 米，两端 240 米内渐变到不动），再把半径小于 120 米的弯磨圆（离原线最远约 8 米）；最后按公交线同一套规则
（离站 400 米内原速、1200 米外 4 倍速）重算磁浮的有效长度，只更新 futlens.json 的 maglev 一项。
用法：.venv/bin/python tools/smooth_maglev.py"""
import json
import sys
from pathlib import Path

import numpy as np
from scipy.ndimage import gaussian_filter1d

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import geom  # noqa: E402


def resample(P, step=6.0):
    P = np.asarray(P, float)
    cum = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    s = np.arange(0, cum[-1], step)
    s = np.append(s, cum[-1])
    return np.column_stack([np.interp(s, cum, P[:, 0]), np.interp(s, cum, P[:, 1])])


def eff_len(Q, idx):
    ds = np.concatenate([[0], np.linalg.norm(np.diff(Q, axis=0), axis=1)])
    cum = np.cumsum(ds)
    sc = cum[idx]
    dstop = np.min(np.abs(cum[:, None] - sc[None, :]), axis=1)
    return float((ds / (1 + 3 * np.clip((dstop - 400) / 800, 0, 1))).sum())


def main():
    rp = ROOT / "video/public/rail.json"
    rail = json.loads(rp.read_text())
    raw = np.asarray(rail.get("maglev_raw") or rail["maglev"], float)
    rail["maglev_raw"] = raw.round(1).tolist()
    P = resample(raw, 6.0)
    S = P.copy()
    for c in (0, 1):
        S[:, c] = gaussian_filter1d(P[:, c], sigma=4, mode="nearest")
    # 两端点不动：端点附近按距离把平滑量渐变到 0
    n = len(S)
    w = np.clip(np.minimum(np.arange(n), np.arange(n)[::-1]) / 40.0, 0, 1)[:, None]
    S = P + (S - P) * w
    S = geom.round_sharp(S, rmin=120.0)
    S = resample(S, 6.0)
    R = geom.turn_radius(S)
    stops_i = [int(np.argmin(np.linalg.norm(S - np.array(ms["xy"]), axis=1))) for ms in rail["maglev_stops"]]
    rail["maglev"] = S.round(1).tolist()
    rp.write_text(json.dumps(rail, ensure_ascii=False))
    fp = ROOT / "video/src/bus/futlens.json"
    fl = json.loads(fp.read_text())
    old = fl.get("maglev")
    fl["maglev"] = round(eff_len(S, stops_i))
    fp.write_text(json.dumps(fl))
    from scipy.spatial import cKDTree
    dev, _ = cKDTree(resample(raw, 2.0)).query(S)   # 到原始折线（不是顶点）的距离
    print(f"磁浮：原始 {len(raw)} 点 → {len(S)} 点（6 米一点），最小转弯半径 {np.nanmin(R):.0f} 米，离原线最远 {dev.max():.0f} 米；"
          f"有效长度 {old} → {fl['maglev']} 米（画线 {round(fl['maglev'] / 16)} 帧）；站点离线 {[round(float(np.min(np.linalg.norm(S - np.array(ms['xy']), axis=1)))) for ms in rail['maglev_stops']]} 米")


if __name__ == "__main__":
    main()
