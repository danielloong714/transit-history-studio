import type {Basemap} from '../../production/jishou/video/src/bus/data';
import type {Cam} from '../../production/jishou/video/src/bus/filmMap';
import {clamp} from '../../production/jishou/video/src/bus/filmStyle';

// x 向东、y 向北，单位米；与正片底图坐标约定一致。
export type Point = number[];
type Polygon = {kind: string; points: Point[]};
export type Station = {id: string; name: string; x: number; y: number; dx: number; dy: number};
export type City = {
  city: string;
  map: {roads: Polygon[]; land: Polygon[]; levels?: Basemap[]; credit?: string};
  stations: Station[];
  events: {date: string; text: string; route: string; color: string; frames: number; stops: string[]; points: Point[]}[];
};

export function prepareCity(city: City) {
  const isPoint = (p: unknown): boolean => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite);
  if (!city.city || !city.events?.length || !Array.isArray(city.stations) ||
      !Array.isArray(city.map?.roads) || !Array.isArray(city.map.land)) {
    throw new Error('请填写 city、map.roads、map.land、stations 和 events。');
  }
  for (const feature of [...city.map.land, ...city.map.roads]) {
    if (!Array.isArray(feature.points) || !feature.points.length || !feature.points.every(isPoint)) {
      throw new Error('底图的 points 应为米制 [x,y] 点列。');
    }
  }
  if (city.map.levels?.length && !city.map.credit?.trim()) throw new Error('外部底图请填写 map.credit。');
  for (const level of city.map.levels ?? []) {
    if (!level.dir || ![level.x0, level.y1].every(Number.isFinite) || !Number.isFinite(level.mpp) ||
      level.mpp <= 0 || ![level.tile, level.rows, level.cols].every(v => Number.isInteger(v) && v > 0)) {
      throw new Error('底图层级缺少有效的范围、尺寸或目录。');
    }
  }

  const stations = new Map<string, Station>();
  for (const s of city.stations) {
    if (!s.id || !s.name || stations.has(s.id) || ![s.x,s.y,s.dx,s.dy].every(Number.isFinite)) {
      throw new Error('重复站号或无效站位：' + s.id);
    }
    stations.set(s.id, s);
  }
  let duration = 0;
  const events = city.events.map(event => {
    const {points, frames} = event;
    if (!event.route || !event.text || !event.date || !/^#[\da-f]{6}$/i.test(event.color) ||
        !Number.isInteger(frames) || frames < 30 || !Array.isArray(points) ||
        points.length < 2 || !points.every(isPoint) || !Array.isArray(event.stops) || !event.stops.length) {
      throw new Error('事件需有道路点列、停靠顺序、颜色及至少 30 帧：' + event.text);
    }
    const distances = [0];
    for (let i=1; i<points.length; i++) {
      const dx = points[i][0]-points[i-1][0], dy = points[i][1]-points[i-1][1];
      if (!dx && !dy) throw new Error('道路有重复的相邻顶点：' + event.text);
      distances.push(distances[i-1] + Math.hypot(dx,dy));
    }
    let cursor = 0;
    const calls = event.stops.map(id => {
      const s = stations.get(id);
      if (!s) throw new Error('找不到站号：' + id);
      while (cursor < points.length && (points[cursor][0] !== s.x || points[cursor][1] !== s.y)) cursor++;
      if (cursor === points.length) throw new Error('请按停靠顺序将站点坐标加入道路 points：' + id);
      return {station:s, distance:distances[cursor++]};
    });
    const start = duration;
    duration += frames;
    const length = distances[distances.length-1];
    const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const mpp = Math.max(1.1,(x1-x0)/1200,(y1-y0)/720);
    const camera: Cam = {x:(x0+x1)/2-115*mpp, y:(y0+y1)/2-25*mpp, mpp};
    return {...event, calls, start, length, distances, camera, drawFrames:Math.floor(0.72*frames)};
  });
  return {events, duration};
}
export type Leg = ReturnType<typeof prepareCity>['events'][number];

export function visiblePath(leg: Leg, frame: number) {
  const travelled = leg.length*clamp((frame-leg.start)/leg.drawFrames);
  const end = leg.distances.findIndex(distance => distance > travelled);
  if (end < 0) return {travelled, points:leg.points};
  const a = leg.points[end-1], b = leg.points[end];
  const t = (travelled-leg.distances[end-1])/(leg.distances[end]-leg.distances[end-1]);
  const head = [a[0]+t*(b[0]-a[0]), a[1]+t*(b[1]-a[1])];
  return {travelled,points:[...leg.points.slice(0,end),head]};
}
