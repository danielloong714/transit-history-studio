export const RAIL_STATION = { jiaoliu: '吉首站', hsr: '吉首东站', airport: '湘西边城机场', maglev: '凤凰古城站' } as const;
export type RailKind = keyof typeof RAIL_STATION;
type Box = [number, number, number, number];

// 以 3.2 米/像素的近景标注站旁空地。吉首站公交场在东南，东站站前公交场在西，机场车道从南侧进站。
const anchor = {
  jiaoliu: { dx: -56, dy: -44, side: -1 },
  hsr: { dx: 56, dy: 56, side: 1 },
  airport: { dx: 0, dy: -44, side: 1 },
  maglev: { dx: 56, dy: 0, side: 1 },
} as const;

/** 站址投影后，图标、字框、公交站名和终点牌的避让均用同一位置。 */
export function railMarkerLayout(kind: RailKind, stationX: number, stationY: number, mpp: number, pop = 1) {
  const { dx, dy, side } = anchor[kind];
  const zoom = Math.max(0.6, Math.min(1, 3.2 / mpp));
  const x = stationX + dx * zoom, y = stationY + dy * zoom;
  const scale = Math.max(0, pop) * zoom;
  const textX = side * 28;
  const textEnd = textX + side * 26 * RAIL_STATION[kind].length;
  const textBox: Box = [
    x + (Math.min(textX, textEnd) - 3) * scale, y - 18 * scale,
    x + (Math.max(textX, textEnd) + 3) * scale, y + 14 * scale,
  ];
  const box: Box = [Math.min(x - 22 * scale, textBox[0]), y - 22 * scale,
    Math.max(x + 22 * scale, textBox[2]), y + 22 * scale];
  return { x, y, scale, side, textX, textBox, box };
}
