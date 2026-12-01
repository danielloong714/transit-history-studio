"""镜头落点提示（给排期算镜头移动时长， 镜头抖动一定要修好）：每条线的起点、终点、范围；铁路/机场/磁浮车站；新桥；远景三条线。
导出脚本最后自动调用；也可单独跑：python tools/make_camhint.py <项目目录> <输出 camhint.json>"""
import json, sys
from pathlib import Path


def make(P, out):
    P = Path(P)
    lines = json.loads((P / 'video/public/lines.json').read_text())
    rail = json.loads((P / 'video/public/rail.json').read_text())
    fut = json.loads((P / 'video/public/future.json').read_text())
    bridge = json.loads((P / 'video/src/bus/bridge.json').read_text())
    def bb(pts):
        xs = [p[0] for p in pts]; ys = [p[1] for p in pts]
        return [round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys))]
    r1 = lambda p: [round(p[0]), round(p[1])]
    h = {'lines': {k: {'a': r1(v['pts'][0]), 'b': r1(v['pts'][-1]), 'bb': bb(v['pts'])} for k, v in lines.items()},
         'stations': {k: r1(rail['stations'][n]) for k, n in [('jiaoliu', '吉首站'), ('hsr', '吉首东站'), ('airport', '湘西边城机场'), ('maglev', '凤凰古城站')]},
         'maglev_bb': bb(rail['maglev']),
         'bridge': r1([(bridge['pts'][0][0] + bridge['pts'][-1][0]) / 2, (bridge['pts'][0][1] + bridge['pts'][-1][1]) / 2]),
         'future': {k: {'a': r1(fut[k]['pts'][0]), 'b': r1(fut[k]['pts'][-1]), 'bb': bb(fut[k]['pts'])} for k in ('relocate', 'metro1', 'tour1')}}
    Path(out).write_text(json.dumps(h, ensure_ascii=False))
    print('camhint', len(h['lines']), '条线')


if __name__ == '__main__':
    make(sys.argv[1], sys.argv[2])
