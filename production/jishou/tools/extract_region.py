"""从 Geofabrik 湖南省 OSM 数据包裁出吉首市、凤凰县、花垣县、古丈县一带，
存成和 Overpass "out geom" 一样格式的 JSON，供底图和别的项目用。

范围：109.10–110.35E、27.70–29.05N（四县市外包框）。
输入：data/region/hunan-latest.osm.pbf（Geofabrik，ODbL，2026-11-23 版）
输出：data/region/osm/<roads|water|green|landuse|rail|aeroway|places|boundary>.json
  道路、铁路、河流是折线；湖泊水库、公园绿地、用地是面（多边形关系也拼好了，取外环）。
用法：python3 tools/extract_region.py（在 production/jishou 目录下运行）
"""
import json
from pathlib import Path

import osmium

BASE = Path(__file__).resolve().parent.parent / "data/region"
SRC = BASE / "hunan-latest.osm.pbf"
OUT = BASE / "osm"
W, S, E, N = 109.10, 27.70, 110.35, 29.05


def inside(coords):
    return any(W <= x <= E and S <= y <= N for x, y in coords)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    buckets = {k: [] for k in ("roads", "water", "green", "landuse", "rail", "aeroway", "places", "boundary")}
    fp = osmium.FileProcessor(str(SRC)).with_locations().with_areas()
    for o in fp:
        t = dict(o.tags)
        if not t:
            continue
        if o.is_node():
            if t.get("place") in ("city", "town", "village", "suburb", "neighbourhood", "hamlet") or t.get("railway") in ("station", "halt"):
                if W <= o.location.lon <= E and S <= o.location.lat <= N:
                    b = "places" if "place" in t else "rail"
                    buckets[b].append({"type": "node", "id": o.id, "lat": o.location.lat, "lon": o.location.lon, "tags": t})
            continue
        if o.is_way():
            try:
                coords = [(n.lon, n.lat) for n in o.nodes]
            except osmium.InvalidLocationError:
                continue
            if len(coords) < 2 or not inside(coords):
                continue
            el = {"type": "way", "id": o.id, "tags": t, "geometry": [{"lon": x, "lat": y} for x, y in coords]}
            if "highway" in t:
                buckets["roads"].append(el)
            elif t.get("railway") in ("rail", "construction", "abandoned", "disused", "proposed", "narrow_gauge", "monorail"):  # monorail 含凤凰磁浮
                buckets["rail"].append(el)
            elif t.get("waterway") in ("river", "stream", "canal"):
                buckets["water"].append(el)
            elif "aeroway" in t:
                buckets["aeroway"].append(el)
            continue
        if o.is_area():
            # 面：湖泊水库、绿地公园、用地；多边形关系由 osmium 拼好，取每个外环
            kind = None
            if t.get("natural") == "water" or t.get("landuse") == "reservoir" or t.get("water"):
                kind = "water"
            elif t.get("leisure") in ("park", "garden", "nature_reserve") or t.get("landuse") in ("grass", "recreation_ground"):
                kind = "green"
            elif t.get("landuse") in ("residential", "commercial", "industrial", "retail", "education") or t.get("amenity") in ("university", "college", "school", "hospital"):
                kind = "landuse"
            elif t.get("boundary") == "administrative" and t.get("admin_level") in ("5", "6", "7"):
                kind = "boundary"
            if not kind:
                continue
            for ring in o.outer_rings():
                coords = [(n.lon, n.lat) for n in ring]
                if len(coords) >= 4 and inside(coords):
                    buckets[kind].append({"type": "way", "id": o.orig_id(), "tags": t,
                                          "geometry": [{"lon": x, "lat": y} for x, y in coords], "_area": True})
    for k, v in buckets.items():
        (OUT / f"{k}.json").write_text(json.dumps({"elements": v}, ensure_ascii=False))
        print(f"{k}: {len(v)}", flush=True)


if __name__ == "__main__":
    main()
