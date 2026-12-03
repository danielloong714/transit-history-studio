"""从 Overture Maps（places: CDLA-Permissive-2.0，buildings / transportation: ODbL）裁出吉首范围，存成 GeoJSON。
roads：交通主题的道路段（OSM 加 TomTom 等来源合并），用来补 OSM 缺的路（tools/merge_roads.py）。
用法：.venv/bin/python tools/fetch_overture.py [places|buildings|roads ...]
"""
import sys
from pathlib import Path
import duckdb

ROOT = Path(__file__).resolve().parent.parent
REL = "2026-11-18.0"
W, S, E, N = 109.35, 28.10, 109.95, 28.62  # 往西北多包一块，含花垣的湘西边城机场
con = duckdb.connect()
for ext in ("httpfs", "spatial"):
    con.install_extension(ext); con.load_extension(ext)
con.execute("SET s3_region='us-west-2'"); con.execute('SET geometry_always_xy = true')
bbox = f"bbox.xmin < {E} AND bbox.xmax > {W} AND bbox.ymin < {N} AND bbox.ymax > {S}"

def dump(theme, typ, cols, name):
    out = ROOT / f"data/overture/{name}.geojson"
    src = f"s3://overturemaps-us-west-2/release/{REL}/theme={theme}/type={typ}/*"
    con.execute(f"""COPY (SELECT {cols}, geometry FROM read_parquet('{src}', hive_partitioning=1) WHERE {bbox})
                   TO '{out}' WITH (FORMAT GDAL, DRIVER 'GeoJSON')""")
    n = con.execute(f"SELECT count(*) FROM ST_Read('{out}')").fetchone()[0]
    print(name, n, flush=True)

todo = sys.argv[1:] or ["places", "buildings"]
if "places" in todo:
    dump("places", "place", "id, names['primary'] AS name, basic_category AS cat, array_to_string(taxonomy.hierarchy, '>') AS tax, confidence", "places")
if "buildings" in todo:
    dump("buildings", "building", "id, height, num_floors", "buildings")
if "roads" in todo:
    dump("transportation", "segment",
         "id, subtype, class, names['primary'] AS name, array_to_string(list_transform(sources, lambda x: x.dataset), ',') AS src",
         "roads")
