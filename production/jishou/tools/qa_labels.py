"""按线路版本、画线帧段和站号核对站名（普通字和车站图标上的字都算）。

用法：.venv/bin/python tools/qa_labels.py 渲染.log drawn_B.json [lines.json]
默认读取 drawn_B.json 同目录的 framemap_B.json。--framemap 可指定对应排期。
"""
import argparse
import json
import re
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENTRY = re.compile(r"QA (shown|overlap|target) 站名 (?:f=(\d+) )?(\S+) (\S+)")
FIELD = re.compile(r"\b(sid|f)=(\S+)")
ANSI_STYLE = re.compile(r"\x1b\[[0-9;]*m")


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def station_id(stop):
    return str(stop.get("sid") or stop["name"])


def drawing_slots(framemap):
    slots = {}
    for event in framemap["events"]:
        draws = event["lines"]
        for i, draw in enumerate(draws):
            # 首站提前 18 帧弹出；画完后还有短暂停留。下条线出现后不能再补记本线的显示。
            start = max(event["start"], draw["s0"] - 18)
            end = draws[i + 1]["s0"] - 18 if i + 1 < len(draws) else event["end"]
            slots[draw["id"]] = (start, end, (draw.get("morph") or {}).get("from"))
    return slots


def check(log, drawn, lines, slots=None, history=None):
    names, aliases = {}, defaultdict(set)
    for lid in drawn:
        if lid not in lines or (slots is not None and lid not in slots):
            raise ValueError(f"线路版本与导出或排期不匹配：{lid}")
        names[lid] = {}
        for stop in lines[lid]["stops"]:
            sid = station_id(stop)
            names[lid][sid] = stop["name"]
            # 老日志的 overlap 行没有 sid，可用同线唯一的站名或历史别名补回。
            choices = {stop.get("name"), stop.get("cname"), stop.get("raw")}
            choices.update(row[0] for row in (history or {}).get(sid, {}).get("n", []))
            for name in choices - {None}:
                aliases[lid, name].add(sid)

    shown, skipped, targets = defaultdict(set), defaultdict(set), defaultdict(set)
    buckets = {"shown": shown, "overlap": skipped, "target": targets}
    target_log = False
    for row in log:
        if "QA " not in row:
            continue
        row = ANSI_STYLE.sub("", row)
        match = ENTRY.search(row)
        if not match:
            continue
        action, first_frame, lid, name = match.groups()
        if lid not in names:
            continue
        fields = dict(FIELD.findall(row[match.end():]))
        frame = first_frame or fields.get("f")
        if slots is not None and (frame is None or not slots[lid][0] <= int(frame) < slots[lid][1]):
            continue
        sid = fields.get("sid")
        if sid is None:
            matches = aliases.get((lid, name), set())
            if len(matches) != 1:
                continue
            sid = next(iter(matches))
        if sid not in names[lid]:
            continue
        buckets[action][lid].add(sid)
        target_log |= action == "target"

    missing = []
    for lid, kind in drawn.items():
        if kind == "new":
            wanted = names[lid].keys()
        elif kind == "morph":
            # 新增停靠即使整场都没进入镜头也须查。原有站只查新版生长段及镜头内实际要写的站；
            # target 在站点出现时独立发出，摆位成功或失败都不影响目标清单。
            wanted = set(targets[lid] if target_log else skipped[lid])
            if slots is not None:
                old_id = slots[lid][2]
                if old_id not in lines:
                    raise ValueError(f"找不到改线前的版本：{lid} ← {old_id}")
                old = {station_id(s) for s in lines[old_id]["stops"]}
                wanted.update(names[lid].keys() - old)
        else:
            raise ValueError(f"未知的画线类型：{lid} {kind}")
        for sid in sorted(wanted - shown[lid], key=lambda key: (names[lid][key], key)):
            reason = "放不下被跳过" if sid in skipped[lid] else "没轮到写"
            missing.append(f"{lid}：{names[lid][sid]} [{sid}]（{reason}）")
    return missing


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("log", type=Path)
    parser.add_argument("drawn", type=Path)
    parser.add_argument("lines", type=Path, nargs="?", default=ROOT / "video/public/lines.json")
    parser.add_argument("--framemap", type=Path)
    parser.add_argument("--output", type=Path, default=ROOT / "out/qa/labels_missing.txt")
    args = parser.parse_args()
    fm = args.framemap
    if fm is None and args.drawn.name.startswith("drawn_"):
        sibling = args.drawn.with_name("framemap_" + args.drawn.name[len("drawn_"):])
        if sibling.exists():
            fm = sibling
    if fm is None:
        print("未提供帧号表，按日志里的线路版本和站号核对。")
    slots = drawing_slots(load(fm)) if fm else None
    stations = args.lines.with_name("stations.json")
    history = load(stations).get("stations", {}) if stations.exists() else {}
    with args.log.open(encoding="utf-8", errors="replace") as log:
        missing = check(log, load(args.drawn), load(args.lines), slots, history)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text("整个画线过程中一次都没显示的站名：\n" + "\n".join(missing), encoding="utf-8")
    print(f"站名漏显示 {len(missing)} 个 → {args.output}")
    for row in missing[:40]:
        print(" ", row)


if __name__ == "__main__":
    main()
