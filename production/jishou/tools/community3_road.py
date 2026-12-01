"""恢复社区巴士3号线在世纪大道有站点记录的折返段。"""
from math import cos, radians

import numpy as np
from shapely.geometry import LineString, Point
from shapely.ops import substring

import geom

SCALE = cos(radians(28.27)) * 111320
COMMUNITY3 = "现行-吉首社区巴士3号线"


def xy(lon, lat):
    return (lon - 109.7) * SCALE, (lat - 28.27) * 110540


def community3_path(matched, route):
    """从原始高德站序取盛世豪庭到教师花园的一程，其余仍用原来的匹配道路。"""
    # 德雅小学、新城花园在掉头两侧，中国银行在回程。道路匹配的去毛刺会把这次真实折返删掉。
    # 在两段走向唯一的接点按米投影，避免同一条路上去程、回程互换。
    old = LineString([xy(*p) for p in matched])
    raw = LineString([xy(*p) for p in route["path"]])
    stops = {s["name"]: Point(*xy(s["lon"], s["lat"])) for s in route["stops"]}
    start, end = stops["盛世豪庭"], stops["教师花园"]
    start_raw, end_raw = raw.project(start), raw.project(end)
    start_old, end_old = old.project(start), old.project(end)
    if not (start_raw < raw.project(stops["中国银行"]) < end_raw and start_old < end_old):
        raise ValueError("社区3号线世纪大道折返段站序与原始数据不符")
    original_head = list(substring(old, 0, start_old).coords)
    repaired = list(substring(raw, start_raw, end_raw).coords)
    original_tail = list(substring(old, end_old, old.length).coords)
    points = original_head + repaired[1:-1] + original_tail
    return [[x / SCALE + 109.7, y / 110540 + 28.27] for x, y in points]


def round_community3(points, rmin):
    """保留高德实测折返区间已轻度平滑的形状，两端其余线路按原规则磨圆。"""
    # 盛世豪庭与教师花园均位于单向经过的直路，沿原线站序截断，可分别保护掉头前后的站位。
    start = np.linalg.norm(points - xy(109.697971, 28.266935), axis=1).argmin()
    end = np.linalg.norm(points - xy(109.695966, 28.271185), axis=1).argmin()
    if not 0 < start < end < len(points) - 1:
        raise ValueError("社区3号线保护区间与中心线顺序不符")
    return np.concatenate([
        geom.round_sharp(points[:start + 1], rmin=rmin)[:-1],
        points[start:end + 1],
        geom.round_sharp(points[end:], rmin=rmin)[1:],
    ])


def community3_stop_windows(points):
    """相对高德实测掉头点分去程和回程，保留三个站在环线中的实际站序。"""
    def nearest(lon, lat):
        return int(np.linalg.norm(points - xy(lon, lat), axis=1).argmin())

    start = nearest(109.697971, 28.266935)  # 盛世豪庭
    turn = nearest(109.702267, 28.271532)   # 德雅小学以北掉头
    end = nearest(109.695966, 28.271185)    # 教师花园
    if not start < turn < end:
        raise ValueError("社区3号线世纪大道缺少高德折返点")
    return {"德雅小学": (start, turn), "新城花园": (turn, end), "中国银行": (turn, end)}
