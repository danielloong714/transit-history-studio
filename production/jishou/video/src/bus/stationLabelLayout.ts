import type { Lines, StHist } from './data';
import authored from './stationLabelShots.json';

type Point = [number, number];
export type LabelBox = [number, number, number, number];
export type LabelOffset = { x: number; y: number; anchor: 'start' | 'end' | 'middle'; size: number };
export const LABEL_MPP = 4;
const reference = ([x, y]: number[]): Point => [x / LABEL_MPP, -y / LABEL_MPP];

type OffsetTuple = [number, number, LabelOffset['anchor'], number];
type WindowOffset = { from: number; offset: OffsetTuple };
const shots = authored as unknown as Record<string, Record<string, OffsetTuple | WindowOffset[]>>;

/** 预排数据来自正式镜头中已经绘出的线路和站标。分窗用于同一站两次独立出镜。 */
export function shotLabelOffset(scene: string, sid: string, frame: number): LabelOffset | undefined {
  const entry = shots[scene]?.[sid] ?? shots['*']?.[sid];
  if (!entry?.length) return;
  let value: OffsetTuple | undefined;
  if (typeof entry[0] === 'number') value = entry as OffsetTuple;
  else for (const window of entry as WindowOffset[]) {
    if (frame < window.from) break;
    value = window.offset;
  }
  if (value) return {x: value[0], y: value[1], anchor: value[2], size: value[3]};
}

export function labelBox(x: number, y: number, anchor: LabelOffset['anchor'], chars: number, size: number): LabelBox {
  const text = chars * size, left = anchor === 'start' ? x : anchor === 'end' ? x - text : x - text / 2;
  return [left - 3, y - size / 2 - 3, left + text + 3, y + size / 2 + 3];
}

const intersection = (a: LabelBox, b: LabelBox) =>
  Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));

// 在固定比例的完整地图上为每个站号只选一次字锚。移镜、弹站、分片渲染和跳帧都不参与选位。
export function planStationLabels(lines: Lines, history: StHist['stations'], symbols: LabelBox[]) {
  type Site = { sid: string; points: Point[]; chars: number; horizontal: boolean; side: number };
  const sites = new Map<string, Site>();
  const roads = new Set<string>();
  const cell = 5;
  const roadAt = (x: number, y: number) => roads.add(Math.floor(x / cell) + ',' + Math.floor(y / cell));
  for (const line of Object.values(lines)) {
    // 地图折线采样间距约 6 米；兼容稀疏的历史线路和折返分支。
    for (let j = 0; j < line.pts.length; j++) {
      const a = reference(line.pts[j]), b = reference(line.pts[Math.max(0, j - 1)]);
      const steps = Math.max(1, Math.ceil(Math.hypot(a[0] - b[0], a[1] - b[1]) / cell));
      for (let s = 1; s <= steps; s++) roadAt(b[0] + (a[0] - b[0]) * s / steps, b[1] + (a[1] - b[1]) * s / steps);
    }
    line.stops.forEach((stop, order) => {
      const sid = String(stop.sid ?? stop.name), own = line.pts[stop.i];
      const a = line.pts[Math.max(0, stop.i - 3)], b = line.pts[Math.min(line.pts.length - 1, stop.i + 3)];
      const site = sites.get(sid) ?? {
        sid, points: [], chars: 0, horizontal: Math.abs(b[0] - a[0]) >= Math.abs(b[1] - a[1]), side: order % 2 ? -1 : 1,
      };
      const hist = history[sid];
      site.chars = Math.max(site.chars, stop.name.length, ...(hist?.n.map(n => n[0].length) ?? []));
      // 同一旧站号在早年资料中偶尔对应不同路段。沿用同一字锚，并为各段及迁站前后的位置留空。
      const points: number[][] = hist?.p.length ? [...hist.p] : [];
      if (!hist || (hist.p.length <= 1 && (!hist.p.length || Math.hypot(own[0] - hist.p[0][0], own[1] - hist.p[0][1]) > 60))) points.push(own);
      for (const loc of points) {
        const p = reference(loc);
        if (!site.points.some(q => Math.hypot(p[0] - q[0], p[1] - q[1]) < 9)) site.points.push(p);
      }
      sites.set(sid, site);
    });
  }
  const occupied = symbols.slice();
  for (const { points } of sites.values()) for (const [x, y] of points) occupied.push([x - 7, y - 7, x + 7, y + 7]);
  const offsets = new Map<string, LabelOffset>();
  // 优先为长名字找到贴站的空位；比较站号让相同输入在每次渲染得到相同结果。
  const sorted = [...sites.values()].sort((a, b) => b.chars - a.chars || a.sid.localeCompare(b.sid, 'en'));
  for (const { sid, points, chars, horizontal, side } of sorted) {
    const near = points.map(([x, y]) => occupied.filter(b => b[0] < x + 430 && b[2] > x - 430 && b[1] < y + 230 && b[3] > y - 230));
    let best: LabelOffset | undefined, bestScore = Infinity;
    for (const size of [19, 16]) {
      for (const gap of [14, 23, 35, 51, 73, 98, 126]) for (const shift of [0, -18, 18, -36, 36, -64, 64]) {
        for (const h of [horizontal, !horizontal]) for (const s of [side, -side]) {
          const anchor = h ? 'middle' : s > 0 ? 'start' : 'end';
          const x = h ? shift : s * gap, y = h ? -s * (gap + size / 2) : shift;
          let score = gap + Math.abs(shift) * 0.8 + (s === side ? 0 : 2) + (h === horizontal ? 0 : 5) + (19 - size) * 7;
          if (score >= bestScore) continue;
          for (let i = 0; i < points.length && score < bestScore; i++) {
            const [px, py] = points[i], box = labelBox(px + x, py + y, anchor, chars, size);
            for (const b of near[i]) score += intersection(box, b) * 3;
            // 留出线条与白描边的余量；同一轨道的不同年代和公交版本共用格子。
            for (let gx = Math.floor((box[0] - 6) / cell); gx <= Math.floor((box[2] + 6) / cell) && score < bestScore; gx++) {
              for (let gy = Math.floor((box[1] - 6) / cell); gy <= Math.floor((box[3] + 6) / cell); gy++) {
                if (roads.has(gx + ',' + gy)) score += 14;
              }
            }
          }
          if (score < bestScore) { best = {x, y, anchor, size}; bestScore = score; }
        }
      }
    }
    if (!best) continue;
    offsets.set(sid, best);
    for (const [x, y] of points) occupied.push(labelBox(x + best.x, y + best.y, best.anchor, chars, best.size));
  }
  return offsets;
}
