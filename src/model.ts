export type Station = {id: string; name: string; x: number; y: number; dy: number};
export type Event = {
  date: string; text: string; route: string; color: string;
  stops: string[]; frames: number; laneY?: number;
};
export type City = {city: string; title: string; caption: string; stations: Station[]; events: Event[]};

export function prepare(city: City) {
  if (!city.city || !city.title || !Array.isArray(city.stations) || !Array.isArray(city.events) || !city.events.length) {
    throw new Error('请填写 city、title、stations 和至少一个 events 事件');
  }
  const stations = new Map<string, Station>();
  for (const s of city.stations) {
    if (!s.id || !s.name || stations.has(s.id) || ![s.x,s.y,s.dy].every(Number.isFinite)) {
      throw new Error('站名、唯一 id 或站位有误：' + s.id);
    }
    stations.set(s.id, s);
  }
  let duration = 0;
  const events = city.events.map((event) => {
    if (!event.date || !event.route || !event.text || !/^#[0-9a-f]{6}$/i.test(event.color)
      || !Number.isInteger(event.frames) || event.frames < 2 || !Array.isArray(event.stops) || event.stops.length < 2
      || !Number.isFinite(event.laneY ?? 0)) throw new Error('事件字段有误：' + event.text);
    let length = 0;
    const points = event.stops.map((id, i) => {
      const s = stations.get(id);
      if (!s) throw new Error('找不到站号：' + id);
      if (i) {
        const prev = stations.get(event.stops[i-1])!;
        const segment = Math.hypot(s.x-prev.x, s.y-prev.y);
        if (!segment) throw new Error('相邻站坐标重合：' + id);
        length += segment;
      }
      return {...s, distance: length};
    });
    const start = duration;
    duration += event.frames;
    return {...event, points, length, start};
  });
  return {events, duration};
}
