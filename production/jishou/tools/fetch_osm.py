"""从 Overpass 下载吉首市域的 OSM 要素，存到 data/osm/<名字>.json。

公共服务器经常满载，所以轮换几个镜像，失败就指数退避重试。
已经下载成功的文件会跳过；加 --force 重新下载全部。
用法：.venv/bin/python tools/fetch_osm.py [--force] [名字 ...]
"""
import json
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "osm"
BBOX = "28.10,109.50,28.50,109.95"  # 南,西,北,东：吉首市域加矮寨、马颈坳
MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
UA = {"User-Agent": "map-history-video/0.1"}

QUERIES = {
    "water": f'(way[natural=water]({BBOX});relation[natural=water]({BBOX});way[waterway~"river|stream|canal"]({BBOX}););out geom;',
    "green": f'(way[leisure~"park|garden|nature_reserve"]({BBOX});way[landuse~"forest|grass|meadow|recreation_ground|orchard|farmland"]({BBOX});way[natural~"wood|scrub"]({BBOX});relation[landuse~"forest|farmland"]({BBOX});relation[natural=wood]({BBOX});relation[leisure~"park|nature_reserve"]({BBOX}););out geom;',
    "landuse": f'(way[landuse~"residential|commercial|industrial|retail|education"]({BBOX});way[amenity~"university|college|school|hospital"]({BBOX}););out geom;',
    "buildings": f'way[building]({BBOX});out geom;',
    "roads": f'way[highway~"motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street"]({BBOX});out geom;',
    "rail": f'(way[railway~"rail|construction|abandoned|disused|proposed"]({BBOX});node[railway~"station|halt"]({BBOX}););out geom;',
    "bus": f'relation[route=bus]({BBOX});out geom;',
    "stops": f'(node[highway=bus_stop]({BBOX});node[public_transport~"platform|stop_position"]({BBOX}););out;',
    "places": f'(node[place~"town|village|suburb|neighbourhood|quarter|hamlet"]({BBOX});node[amenity~"university|college|bus_station"]({BBOX});way[amenity~"university|college"]({BBOX}););out center;',
    "tourism": f'(nwr[tourism~"attraction|museum|viewpoint|theme_park|zoo|gallery"]({BBOX});nwr[historic]({BBOX});nwr[leisure=park][name]({BBOX});nwr[natural~"peak|cave_entrance|waterfall"][name]({BBOX});nwr[man_made=bridge][name]({BBOX}););out center;',
}


def fetch(name: str, body: str) -> None:
    query = f"[out:json][timeout:240];{body}"
    wait = 10
    for attempt in range(8):
        url = MIRRORS[attempt % len(MIRRORS)]
        try:
            r = requests.post(url, data={"data": query}, headers=UA, timeout=300)
            if r.status_code == 200 and r.text.lstrip().startswith("{"):
                data = r.json()
                (OUT / f"{name}.json").write_text(r.text)
                print(f"{name}: {len(data.get('elements', []))} 个要素（{url.split('/')[2]}）", flush=True)
                return
            print(f"{name}: {url.split('/')[2]} 返回 {r.status_code}，{wait}s 后重试", flush=True)
        except requests.RequestException as e:
            print(f"{name}: {url.split('/')[2]} 出错 {type(e).__name__}，{wait}s 后重试", flush=True)
        time.sleep(wait)
        wait = min(wait * 2, 120)
    print(f"{name}: 放弃", flush=True)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    force = "--force" in sys.argv
    for name in args or QUERIES:
        f = OUT / f"{name}.json"
        if not force and f.exists() and f.read_text()[:1] == "{":
            print(f"{name}: 已有，跳过", flush=True)
            continue
        fetch(name, QUERIES[name])
        time.sleep(3)


if __name__ == "__main__":
    main()
