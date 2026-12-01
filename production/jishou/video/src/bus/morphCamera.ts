// 改线分段与共用路段新增站的取景。坐标均为地图上的米，安全框使用 1080p 画面的像素坐标。
type Point = [number, number];
export type MorphCamera = { x: number; y: number; mpp: number };
export type ChangeSection = { points: Point[]; cam: MorphCamera; start: number; end: number };

const maxMpp = 4.5;
const bounds = (points: Point[]) => {
  let xmin = Infinity, xmax = -Infinity, ymin = Infinity, ymax = -Infinity;
  for (const [x, y] of points) {
    xmin = Math.min(xmin, x); xmax = Math.max(xmax, x);
    ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
  }
  return { xmin, xmax, ymin, ymax };
};

// 所有变化段须进画面。新增站还要为站名、左侧数据和右上缩略图预留位置。
const fitStops = (roads: ReturnType<typeof bounds>, stops: Point[], minMpp: number): MorphCamera | null => {
  const st = bounds(stops);
  const centerAt = (m: number) => {
    const left = Math.max(roads.xmax - (1710 - 960) * m, st.xmax - (1480 - 960) * m);
    const right = Math.min(roads.xmin + (960 - 470) * m, st.xmin + (960 - 570) * m);
    const bottom = Math.max(roads.ymax - (540 - 125) * m, st.ymax - (540 - 185) * m);
    const top = Math.min(roads.ymin + (885 - 540) * m, st.ymin + (810 - 540) * m);
    if (left > right || bottom > top) return null;
    return { x: (left + right) / 2, y: (bottom + top) / 2, mpp: m };
  };
  if (!centerAt(maxMpp)) return null;
  let lo = minMpp, hi = maxMpp;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    if (centerAt(mid)) hi = mid; else lo = mid;
  }
  return centerAt(hi);
};

export function planStopShots(sections: ChangeSection[], stations: Point[], readableFrom: number) {
  const roadBounds = sections.map((s) => bounds(s.points));
  const assigned: Point[][] = sections.map(() => []);
  const cams = sections.map((s) => s.cam);
  const remaining: Point[] = [];
  for (const stop of stations) {
    let best = -1, cost = Infinity, bestCam: MorphCamera | null = null;
    sections.forEach((s, i) => {
      if (s.end - Math.max(s.start, readableFrom) < 30) return;
      const shot = fitStops(roadBounds[i], [...assigned[i], stop], 2.2);
      if (!shot) return;
      const distance = Math.hypot(stop[0] - s.cam.x, stop[1] - s.cam.y);
      if (distance < cost) { best = i; bestCam = shot; cost = distance; }
    });
    if (bestCam) { cams[best] = bestCam; assigned[best].push(stop); }
    else remaining.push(stop);
  }
  // 优先看距离末段最近的一组站。其余站若在一个安全框内，就合用这个镜头。
  const extra: MorphCamera[] = [];
  let last = cams[cams.length - 1];
  const noRoads = bounds([]);
  while (remaining.length) {
    remaining.sort((a, b) => Math.hypot(a[0] - last.x, a[1] - last.y) - Math.hypot(b[0] - last.x, b[1] - last.y));
    const group = [remaining.shift()!];
    for (let i = 0; i < remaining.length;) {
      if (fitStops(noRoads, [...group, remaining[i]], 3.1)) group.push(...remaining.splice(i, 1)); else i++;
    }
    last = fitStops(noRoads, group, 3.1)!;
    extra.push(last);
  }
  return { cams, extra };
}
