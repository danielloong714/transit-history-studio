import type { Lines, Rail, StYear } from './data';
import { ALIAS, KEEP_FINAL } from './timeline';
import type { Sched } from './schedule';
import { QIANZHOU_BAY, QIANZHOU_TERMINAL } from './terminalApproach';
import { RAIL_STATION, railMarkerLayout, type RailKind } from './railMarkers';

type Point = [number, number];
type Box = [number, number, number, number];
export type TerminalBadgeSlot = { sid: string; anchor: Point; usesHistory: boolean; offset: Point; width: number; worldBox: Box };
export const terminalBadgeWidth = (label: string) => 18 + [...label].reduce((w, ch) => w + (/[一-鿿]/.test(ch) ? 20 : 11), 0);

/** 全片共用的牌位。参考镜头 4 米/像素时，色牌缩为 0.8 倍，即满尺寸一像素占地 3.2 米。 */
export function planTerminalBadges(lines: Lines, stations: Record<string, StYear>, schedule: Sched,
  currentIds: Set<string>, rails: Rail['stations']): Map<string, TerminalBadgeSlot> {
  const unit = 3.2, grid = 24;
  const ink = new Map<string, number>();
  const paint = (x: number, y: number, weight: number) => {
    const key = Math.floor(x / grid) + '/' + Math.floor(y / grid);
    ink.set(key, Math.max(ink.get(key) ?? 0, weight));
  };
  const visitBox = (b: Box, visit: (key: string) => void) => {
    for (let x = Math.floor(b[0] / grid); x <= Math.floor(b[2] / grid); x++)
      for (let y = Math.floor(b[1] / grid); y <= Math.floor(b[3] / grid); y++) visit(x + '/' + y);
  };
  type Route = { width: number; keys: string[]; spans: [number, number][] };
  type Site = { sid: string; anchor: Point; usesHistory: boolean; routes: Map<string, Route> };
  const sites = new Map<string, Site[]>();
  const finalAt = schedule.start[schedule.start.length - 1] + schedule.dur[schedule.dur.length - 1];
  // 先到站的牌子先占靠站的格位，以后的线路开通、停运、改编号都不会重新排已有的牌子。
  const ids = Object.keys(lines).filter(id => !lines[id].parent && (schedule.slots[id] || currentIds.has(id)))
    .sort((a, b) => (schedule.slots[a]?.s0 ?? Infinity) - (schedule.slots[b]?.s0 ?? Infinity));
  for (const id of ids) {
    const line = lines[id], path = line.pts, end = path.length - 1;
    for (let i = 0; i <= end; i += 2) paint(path[i][0], path[i][1], 2);
    for (const s of line.stops) paint(path[s.i][0], path[s.i][1], 15);
    const ring = Math.hypot(path[0][0] - path[end][0], path[0][1] - path[end][1]) < 150;
    for (const e of ring ? [0] : [0, end]) {
      const key = id + '/' + e, st = line.stops[e === 0 ? 0 : line.stops.length - 1];
      const sid = st?.sid && Math.abs(line.cum[e] - line.cum[st.i]) <= 60 ? String(st.sid) : key;
      const hp = stations[sid]?.p[0], at = st && sid !== key ? path[st.i] : path[e];
      const usesHistory = !!hp && (stations[sid].p.length > 1 || Math.hypot(at[0] - hp[0], at[1] - hp[1]) <= 60);
      // 与站标相同：历史估点离本线路太远，牌跟本线路的实际站组，不能漂到数公里外的同名站。
      const anchor: Point = sid === QIANZHOU_TERMINAL
        ? [QIANZHOU_BAY[0] + (16 * 0.8 + 2) * 4 * 0.866, QIANZHOU_BAY[1] - (16 * 0.8 + 2) * 4 * 0.5]
        : usesHistory ? [hp[0], hp[1]] : at;
      const groups = sites.get(sid) ?? [];
      let site = groups.find(g => Math.hypot(g.anchor[0] - anchor[0], g.anchor[1] - anchor[1]) <= 40);
      if (!site) {
        site = { sid, anchor, usesHistory, routes: new Map() };
        groups.push(site);
        sites.set(sid, groups);
      }
      const route = site.routes.get(line.label) ?? { width: 0, keys: [], spans: [] };
      route.width = Math.max(route.width, terminalBadgeWidth(line.label), terminalBadgeWidth(ALIAS[id]?.label ?? ''));
      route.keys.push(key);
      // 片头全网与片尾全网也算在运；换版留足交叉淡出的 42 帧。
      const slot = schedule.slots[id];
      if (slot) {
        const start = slot.s0 + (e === 0 ? 0 : slot.g);
        const end = Math.min((schedule.replacedAt[id] ?? Infinity) + 42, (schedule.closedAt[id] ?? Infinity) + 15, finalAt + 70);
        if (start <= end) route.spans.push([start, end]);
      }
      if (currentIds.has(id) || KEEP_FINAL.includes(id)) route.spans.push([-1, -1], [finalAt, Infinity]);
      site.routes.set(line.label, route);
    }
  }
  for (const kind of Object.keys(RAIL_STATION) as RailKind[]) {
    const station = rails[RAIL_STATION[kind]];
    if (!station) continue;
    const b = railMarkerLayout(kind, 0, 0, 4).box;
    visitBox([station[0] + 4 * b[0], station[1] - 4 * b[3], station[0] + 4 * b[2], station[1] - 4 * b[1]], k => ink.set(k, 90));
  }
  const plan = new Map<string, TerminalBadgeSlot>();
  for (const site of [...sites.values()].flat().sort((a, b) => b.routes.size - a.routes.size)) {
    const routes = [...site.routes.values()];
    // 同一时期绝不重用牌位。已撤离本站的线路可以把空位留给后开的线，避免总站早已撤走的牌占出第三行。
    const cells: Route[][] = [];
    for (const route of routes) {
      const free = cells.find(cell => cell.every(old => old.spans.every(([a, b]) =>
        route.spans.every(([c, d]) => b < c || d < a))));
      if (free) free.push(route);
      else cells.push([route]);
    }
    const cols = Math.min(4, cells.length), rows = Math.ceil(cells.length / cols);
    const widths = Array.from({ length: cols }, (_, c) => Math.max(...cells.filter((_, i) => i % cols === c).flat().map(r => r.width + 10)));
    const w = widths.reduce((a, b) => a + b, 0), h = rows * 36;
    const pad = site.sid === QIANZHOU_TERMINAL ? 22 : 17;
    const boxAt = (dx: number, dy: number, width: number, height: number): Box => [
      site.anchor[0] + (dx - width / 2) * unit, site.anchor[1] - (dy + height / 2) * unit,
      site.anchor[0] + (dx + width / 2) * unit, site.anchor[1] - (dy - height / 2) * unit,
    ];
    const sides = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
    let bestScore = Infinity, bx = 0, by = 0, dirX = 1, dirY = 1;
    for (const extra of [0, 14, 30, 50]) for (const [dx, dy] of sides) {
      const x = dx * (pad + extra + w / 2), y = dy * (pad + extra + h / 2);
      let score = 0.35 * Math.hypot(x, y);
      visitBox(boxAt(x, y, w, h), key => { score += ink.get(key) ?? 0; });
      if (score < bestScore) { bestScore = score; bx = x; by = y; dirX = dx < 0 ? -1 : 1; dirY = dy < 0 ? -1 : 1; }
    }
    for (let i = 0; i < cells.length; i++) {
      const col = i % cols, row = Math.floor(i / cols);
      const x = bx + dirX * (-w / 2 + widths.slice(0, col).reduce((a, b) => a + b, 0) + widths[col] / 2);
      const y = by + dirY * (-h / 2 + 18 + row * 36);
      for (const route of cells[i]) {
        const worldBox = boxAt(x, y, route.width + 4, 32);
        const slot: TerminalBadgeSlot = { sid: site.sid, anchor: site.anchor, usesHistory: site.usesHistory, offset: [x, y], width: route.width, worldBox };
        for (const key of route.keys) plan.set(key, slot);
        visitBox(worldBox, key => ink.set(key, 90));
      }
    }
  }
  return plan;
}
