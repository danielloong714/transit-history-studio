import type { LabelBox } from './stationLabelLayout';

type Point = readonly [number, number];
export type LabelSegment = {
  x1: number; y1: number; x2: number; y2: number; radius: number; opacity: number;
};

export const boxClearance = (a: LabelBox, b: LabelBox): number => Math.hypot(
  Math.max(0, a[0] - b[2], b[0] - a[2]), Math.max(0, a[1] - b[3], b[1] - a[3]),
);

// 线段与闭合矩形不相交时，最近点一定在一个线段端点或一个矩形角点。
const segmentClearance = (s: LabelSegment, b: LabelBox) => {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const tx0 = (b[0] - s.x1) / dx, tx1 = (b[2] - s.x1) / dx;
  const ty0 = (b[1] - s.y1) / dy, ty1 = (b[3] - s.y1) / dy;
  const xCovered = dx !== 0 || (s.x1 >= b[0] && s.x1 <= b[2]);
  const yCovered = dy !== 0 || (s.y1 >= b[1] && s.y1 <= b[3]);
  if (xCovered && yCovered &&
      Math.max(0, dx ? Math.min(tx0, tx1) : 0, dy ? Math.min(ty0, ty1) : 0) <=
      Math.min(1, dx ? Math.max(tx0, tx1) : 1, dy ? Math.max(ty0, ty1) : 1)) return 0;

  const pointToBox = (x: number, y: number) => {
    const rx = Math.max(0, b[0] - x, x - b[2]), ry = Math.max(0, b[1] - y, y - b[3]);
    return rx * rx + ry * ry;
  };
  let closest = Math.min(pointToBox(s.x1, s.y1), pointToBox(s.x2, s.y2));
  const length2 = dx * dx + dy * dy;
  if (length2 > 0) {
    for (const x of [b[0], b[2]]) for (const y of [b[1], b[3]]) {
      const t = Math.max(0, Math.min(1, ((x - s.x1) * dx + (y - s.y1) * dy) / length2));
      const rx = x - s.x1 - dx * t, ry = y - s.y1 - dy * t;
      closest = Math.min(closest, rx * rx + ry * ry);
    }
  }
  return Math.max(0, Math.sqrt(closest) - s.radius);
};

const cell = 48;
export function createLabelObstacles(bounds?: LabelBox) {
  const cells = new Map<string, LabelSegment[]>(), long: LabelSegment[] = [];
  const addPath = (points: readonly Point[], strokeWidth: number, opacity = 1) => {
    if (opacity <= 0 || strokeWidth <= 0) return;
    opacity = Math.min(1, opacity);
    const radius = strokeWidth / 2;
    for (let i = 1; i < points.length; i++) {
      const [x1, y1] = points[i - 1], [x2, y2] = points[i];
      const left = Math.min(x1, x2) - radius, right = Math.max(x1, x2) + radius;
      const top = Math.min(y1, y2) - radius, bottom = Math.max(y1, y2) + radius;
      if (bounds && (right < bounds[0] || left > bounds[2] || bottom < bounds[1] || top > bounds[3])) continue;
      const seg = {x1, y1, x2, y2, radius, opacity};
      const i0 = Math.floor(left / cell), i1 = Math.floor(right / cell);
      const j0 = Math.floor(top / cell), j1 = Math.floor(bottom / cell);
      // 铁路稀疏点间可能跨过整幅图。保留原线段，不把包围盒内数千个空格全写进索引。
      if ((i1 - i0 + 1) * (j1 - j0 + 1) > 64) { long.push(seg); continue; }
      for (let x = i0; x <= i1; x++) for (let y = j0; y <= j1; y++) {
        const key = x + ',' + y;
        const list = cells.get(key);
        if (list) list.push(seg); else cells.set(key, [seg]);
      }
    }
  };
  const candidates = (b: LabelBox, margin: number) => {
    const result = new Set(long);
    for (let x = Math.floor((b[0] - margin) / cell); x <= Math.floor((b[2] + margin) / cell); x++)
      for (let y = Math.floor((b[1] - margin) / cell); y <= Math.floor((b[3] + margin) / cell); y++) {
        const items = cells.get(x + ',' + y);
        if (items) for (const seg of items) result.add(seg);
      }
    return result;
  };
  const nearSegments = (box: LabelBox, margin = 0) =>
    [...candidates(box, margin)].filter(seg => segmentClearance(seg, box) <= margin);
  const lineClearance = (box: LabelBox, margin = 8) => {
    let distance = margin;
    for (const seg of candidates(box, margin)) {
      distance = Math.min(distance, segmentClearance(seg, box));
      if (!distance) break;
    }
    return distance;
  };
  const lineOpacity = (box: LabelBox, margin: number) => {
    margin = Math.max(0.001, margin);
    let opacity = 1;
    for (const seg of candidates(box, margin)) {
      const t = Math.min(1, segmentClearance(seg, box) / margin);
      const fade = t * t * (3 - 2 * t);
      opacity = Math.min(opacity, 1 - seg.opacity * (1 - fade));
      if (!opacity) break;
    }
    return opacity;
  };
  return {addPath, nearSegments, lineClearance, lineOpacity};
}

export function labelClearOpacity(box: LabelBox, occupied: readonly LabelBox[], obstacles: ReturnType<typeof createLabelObstacles>, margin = 7) {
  margin = Math.max(0.001, margin);
  let distance = margin;
  for (const other of occupied) {
    distance = Math.min(distance, boxClearance(box, other));
    if (!distance) return 0;
  }
  const t = distance / margin;
  return Math.min(t * t * (3 - 2 * t), obstacles.lineOpacity(box, margin));
}
