import type { Lines } from './data';

type Point = [number, number];
type Route = Lines[string];
export const QIANZHOU_TERMINAL = 'S0017';
// 总站不同线路实际使用的首末位置相隔约 300 米。在站史位置旁示意一条向东南的短进站道。
// 两个接点都在同一条东北—西南主路上：旧7路在两点之间由东面实际路口汇入主路。
const CORNER: Point = [-2271, -3075];
const EAST_X = Math.sqrt(3) / 2, EAST_Y = 0.5; // 屏幕坐标下向东南
export const QIANZHOU_BAY: Point = [CORNER[0] + 90 * EAST_X, CORNER[1] - 90 * EAST_Y];
const INNER_CUT: Point = [-2224, -2973];
const NORTH_CUT: Point = [-2158, -2830];
const roadX = -0.414, roadY = Math.sqrt(1 - roadX * roadX); // 主路向西南（屏幕坐标）

type End = { edge: number; cut: number; step: number; section: Point };
const ends = new WeakMap<Route, End | null>();
function terminalEnd(line: Route): End | null {
  if (ends.has(line)) return ends.get(line)!;
  let result: End | null = null;
  const size = line.pts.length;
  for (const stop of line.stops) {
    if (line.parent || stop.implied || String(stop.sid) !== QIANZHOU_TERMINAL) continue;
    const edge = stop.i < size / 2 ? 0 : size - 1;
    if (Math.abs(line.cum[stop.i] - line.cum[edge]) > 60) continue;
    const step = edge === 0 ? 1 : -1;
    // 北边来的终到车在同一处接入；由东侧路口汇入主路的旧7路，保留实际转弯后再接入。
    for (const target of [NORTH_CUT, INNER_CUT]) {
      let best = 18;
      for (let j = 1; j < Math.min(size, 110); j++) {
        const cut = edge + j * step, point = line.pts[cut];
        const distance = Math.hypot(point[0] - target[0], point[1] - target[1]);
        if (distance < best) { best = distance; result = { edge, cut, step, section: target }; }
      }
      if (result) break;
    }
  }
  ends.set(line, result);
  return result;
}

const blend = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

/** 只替换实际终到线末端的显示坐标，保留原有下标、站序和生长进度。 */
export function terminalApproach(lines: Lines, weights: Record<string, number>, getPath: (id: string) => Point[],
  project: (world: Point) => Point, spacing: number) {
  const bay = project(QIANZHOU_BAY), corner = project(CORNER);
  const pixelsPerMeter = Math.hypot(bay[0] - corner[0], bay[1] - corner[1]) / 90;
  // 在同一条垂直主路的截面上量各车道的左右次序，消除不同版本的采样间距误差。
  // 较早由东侧驶来的旧7路在实际转弯后的内侧截面测量。
  const groups = new Map<string, { weight: number; ids: string[]; positions: number[] }>();
  for (const [id, weight] of Object.entries(weights)) {
    const line = lines[id], end = terminalEnd(line);
    if (!end || weight <= 0) continue;
    const key = line.kind === 'zx' ? '共用绿轨' : line.label;
    const raw = getPath(id), ref = project(end.section);
    let position = raw[end.cut];
    for (let i = Math.max(0, end.cut - 8); i < Math.min(raw.length - 1, end.cut + 8); i++) {
      const a = raw[i], b = raw[i+1];
      const u = (a[0]-ref[0])*roadX + (a[1]-ref[1])*roadY, v = (b[0]-ref[0])*roadX + (b[1]-ref[1])*roadY;
      if (u*v <= 0 && Math.abs(u-v) > 1e-8) { position = blend(a, b, u/(u-v)); break; }
    }
    const side = -roadY * (position[0] - ref[0]) + roadX * (position[1] - ref[1]);
    const group = groups.get(key);
    if (group) { group.weight = Math.max(group.weight, weight); group.ids.push(id); group.positions.push(side); }
    else groups.set(key, { weight, ids: [id], positions: [side] });
  }
  const ordered = [...groups.values()].map(group => ({
    ...group, side: group.positions.reduce((sum, p) => sum + p, 0) / group.positions.length,
  })).sort((a, b) => a.side - b.side);
  const paths: Record<string, Point[]> = {};
  const totalWeight = ordered.reduce((sum, g) => sum + g.weight, 0);
  const laneGap = Math.min(spacing, 22 * pixelsPerMeter);
  // 内、外车道从同一条弧按法向偏移。最内一轨也留有转弯半径。
  const radius = Math.min(78 * pixelsPerMeter, Math.max(26 * pixelsPerMeter, totalWeight * laneGap * 0.86));
  const turnA: Point = [corner[0] - radius * roadX, corner[1] - radius * roadY];
  const turnB: Point = [corner[0] + radius * EAST_X, corner[1] + radius * EAST_Y];
  let rank = -totalWeight / 2;
  for (const group of ordered) {
    const lane = (rank + group.weight / 2) * laneGap;
    rank += group.weight;
    for (const id of group.ids) {
      const line = lines[id], { edge, cut, step } = terminalEnd(line)!;
      const raw = getPath(id), path = raw.slice(), start = raw[cut], worldStart = project(line.pts[cut]);
      const ahead = Math.max(radius + 8 * pixelsPerMeter,
        (corner[0] - worldStart[0]) * roadX + (corner[1] - worldStart[1]) * roadY);
      const base: Point = [corner[0] - ahead * roadX, corner[1] - ahead * roadY];
      const dx = start[0] - (base[0] - roadY * lane), dy = start[1] - (base[1] + roadX * lane);
      const straight = ahead - radius, arc = radius * 1.62, tail = 90 * pixelsPerMeter - radius;
      for (let i = cut - step; (edge - i) * step <= 0; i -= step) {
        const t = (line.cum[i] - line.cum[cut]) / (line.cum[edge] - line.cum[cut]);
        const d = t * (straight + arc + tail);
        if (d <= straight) {
          // 原车道向站场车道渐并，在切入主路处和转弯处都保持原有切向。
          const u = d / straight, fade = 1 - u * u * (3 - 2 * u);
          path[i] = [base[0] + d * roadX - roadY * lane + dx * fade,
            base[1] + d * roadY + roadX * lane + dy * fade];
        } else if (d < straight + arc) {
          const u = (d - straight) / arc, a = blend(turnA, corner, u), b = blend(corner, turnB, u);
          const px = b[0] - a[0], py = b[1] - a[1], len = Math.hypot(px, py);
          path[i] = [a[0] + px * u - lane * py / len, a[1] + py * u + lane * px / len];
        } else {
          const run = d - straight - arc;
          path[i] = [turnB[0] + run * EAST_X - lane * EAST_Y, turnB[1] + run * EAST_Y + lane * EAST_X];
        }
      }
      paths[id] = path;
    }
  }
  return { paths, bay };
}
