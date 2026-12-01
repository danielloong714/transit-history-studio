"""Extract the editing assets of the 1-route excerpt from a compatible production export."""
import argparse
import json
import math
import shutil
from pathlib import Path

FIRST, LAST = 1170, 1469
ROUTES = ("1975-1路", "北延-1路")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write(path, data):
    path.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def layers(source, output, cameras):
    for name in ("core", "region"):
        index = name + "_levels.json"
        levels = read(source / index)
        write(output / index, levels)
        for lv in levels:
            span = lv["mpp"] * lv["tile"]
            tiles = set()
            for x, y, mpp in cameras.values():
                # 镜头日志四舍五入到 0.1 米 / 0.0001 米每像素；多取 1 米覆盖边缘。
                left = math.floor((x - 960 * mpp - lv["x0"] - 1) / span)
                right = math.floor((x + 960 * mpp - lv["x0"] + 1) / span)
                top = math.floor((lv["y1"] - y - 540 * mpp - 1) / span)
                bottom = math.floor((lv["y1"] - y + 540 * mpp + 1) / span)
                for row in range(max(0, top), min(lv["rows"] - 1, bottom) + 1):
                    for col in range(max(0, left), min(lv["cols"] - 1, right) + 1):
                        tiles.add(f"{row}_{col}.png")
            folder = output / lv["dir"]
            folder.mkdir(exist_ok=True)
            for tile in sorted(tiles):
                shutil.copyfile(source / lv["dir"] / tile, folder / tile)


def extract(source, log, output):
    cameras = {}
    for line in log.read_text(encoding="utf-8").splitlines():
        if not line.startswith("QA cam "):
            continue
        _, _, f, x, y, mpp = line.split()
        if FIRST <= int(f) <= LAST:
            cameras[int(f)] = (float(x), float(y), float(mpp))
    if set(cameras) != set(range(FIRST, LAST + 1)):
        raise ValueError("镜头日志未覆盖 1170 至 1469 帧")
    if output.exists() and any(output.iterdir()):
        raise ValueError("请指定一个新目录或空目录，以免覆盖素材或混入旧瓦片")
    output.mkdir(exist_ok=True, parents=True)
    basemap = output / "basemap"
    basemap.mkdir(exist_ok=True)
    layers(source / "basemap", basemap, cameras)
    network = read(source / "lines.json")
    routes = {key: network[key] for key in ROUTES}
    for route in routes.values():
        for seg in route["segs"]:
            seg[2] = [key for key in seg[2] if key in routes]
    write(output / "lines.json", routes)

    ids = {s["sid"] for route in routes.values() for s in route["stops"]}
    history = read(source / "stations.json")
    write(output / "stations.json", {
        "stations": {s: h for s, h in history["stations"].items() if s in ids},
        "changes": [event for event in history["changes"] if event["k"] in ids],
    })
    # 枝柳铁路在此时已启用。其他年代只需用于初始化的端点和四个枢纽锚点。
    rail = read(source / "rail.json")
    def ends(points):
        return [points[0], points[-1]]
    write(output / "rail.json", {
        "jiaoliu": rail["jiaoliu"], "hsr": ends(rail["hsr"]), "maglev": ends(rail["maglev"]),
        "stations": rail["stations"], "maglev_stops": [],
    })
    future = read(source / "future.json")
    write(output / "future.json", {
        key: {**({"name": future[key]["name"]} if "name" in future[key] else {}),
              "pts": ends(future[key]["pts"]), "stops": [], **({"under": []} if key == "tour1" else {})}
        for key in ("relocate", "metro1", "tour1")
    })


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="整片正式包的 public 目录")
    parser.add_argument("camera_log", type=Path, help="逐帧 QA cam 日志，每行从 QA cam 开始")
    parser.add_argument("output", type=Path, help="输出节选目录")
    args = parser.parse_args()
    extract(args.source, args.camera_log, args.output)
