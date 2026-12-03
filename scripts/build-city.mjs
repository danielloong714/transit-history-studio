#!/usr/bin/env node
// 自动建城：把一份说明文件（spec）变成换城模板 FilmCity 能直接渲染的 city.json。
//
//   node scripts/build-city.mjs <spec.json> [--out <city.json>] [--refresh]
//
// 它做的事：
//   1. 站点坐标统一成 WGS-84（spec 里写 "coords": "gcj02" 时先纠偏），缺坐标的站按站名去 OSM 公交站里找；
//   2. 从 OpenStreetMap（Overpass）下载范围内的道路、水系、绿地、林地和建筑，缓存在 .cache/osm/；
//   3. 换算成以范围中心为原点的米制坐标（x 向东、y 向北，和正片同一套公式）；
//   4. 每个事件沿真实路网把相邻两站连起来（主干道优先），站点吸附到路上，成为折线的顶点；
//   5. 按每帧 16 米算出每个事件的帧数，给站名排上下或左右交替的位置；
//   6. 下载 ESA WorldCover 卫星土地覆盖（林地、城区、水体），画成底色瓦片垫在道路下面（public/basemap/lc_<名字>_*）；
//   7. 写出 city.json 和一份检查报告（<输出名>.report.md），报告里列出可疑的地方和建议截图的帧号。
//
// 不需要安装任何依赖，只要 Node.js 22 或更高版本（用到内置的 fetch）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const flag = (name) => { const i = argv.indexOf(name); if (i < 0) return undefined; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const has = (name) => { const i = argv.indexOf(name); if (i < 0) return false; argv.splice(i, 1); return true; };
const outArg = flag('--out');
const refresh = has('--refresh');
const noLandcover = has('--no-landcover');
const specPath = argv[0];
if (!specPath) {
  console.error('用法：node scripts/build-city.mjs <spec.json> [--out <city.json>] [--refresh]\n格式说明见 docs/spec-format.md');
  process.exit(1);
}
const fail = (msg) => { console.error('错误：' + msg); process.exit(1); };
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));
const outPath = outArg ?? (specPath.endsWith('.spec.json') ? specPath.replace(/\.spec\.json$/, '.json') : specPath.replace(/\.json$/, '') + '.city.json');
const warnings = [];
const warn = (msg) => { warnings.push(msg); console.warn('注意：' + msg); };

// ---------- 坐标：GCJ-02 → WGS-84，经纬度 → 米 ----------
const PI = Math.PI, AXIS = 6378245.0, EE = 0.00669342162296594323;
const outOfChina = (lon, lat) => lon < 72.004 || lon > 137.8347 || lat < 0.8293 || lat > 55.8271;
const tLat = (x, y) => {
  let r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
  r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
  return r;
};
const tLon = (x, y) => {
  let r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
  r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
  r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
  return r;
};
const wgsToGcj = (lon, lat) => {
  if (outOfChina(lon, lat)) return [lon, lat];
  let dLat = tLat(lon - 105, lat - 35), dLon = tLon(lon - 105, lat - 35);
  const rad = lat / 180 * PI;
  let magic = Math.sin(rad); magic = 1 - EE * magic * magic;
  const sq = Math.sqrt(magic);
  dLat = (dLat * 180) / ((AXIS * (1 - EE)) / (magic * sq) * PI);
  dLon = (dLon * 180) / (AXIS / sq * Math.cos(rad) * PI);
  return [lon + dLon, lat + dLat];
};
const gcjToWgs = (lon, lat) => {
  let x = lon, y = lat;
  for (let i = 0; i < 8; i++) { const [gx, gy] = wgsToGcj(x, y); x -= gx - lon; y -= gy - lat; }
  return [x, y];
};

// ---------- 检查说明文件 ----------
if (!spec.city) fail('请填写 city（城市名）。');
if (!Array.isArray(spec.stations) || !spec.stations.length) fail('请填写 stations（站点列表）。');
if (!Array.isArray(spec.events) || !spec.events.length) fail('请填写 events（事件列表）。');
const coordsOf = (s) => (s.coords ?? spec.coords ?? 'wgs84').toLowerCase();
const stations = new Map();
for (const s of spec.stations) {
  if (!s.id || !s.name) fail('每个站要有 id 和 name：' + JSON.stringify(s));
  if (stations.has(s.id)) fail('站号重复：' + s.id);
  let ll = null;
  if (Number.isFinite(s.lon) && Number.isFinite(s.lat)) {
    const c = coordsOf(s);
    if (!['wgs84', 'gcj02'].includes(c)) fail(`站 ${s.id} 的 coords 只能是 wgs84 或 gcj02`);
    ll = c === 'gcj02' ? gcjToWgs(s.lon, s.lat) : [s.lon, s.lat];
  }
  stations.set(s.id, { ...s, ll });
}
for (const e of spec.events) {
  if (!e.date || !e.route || !Array.isArray(e.stops)) fail('每个事件要有 date、route 和 stops：' + JSON.stringify(e).slice(0, 120));
  if (!/^#[0-9a-f]{6}$/i.test(e.color ?? '')) fail(`事件「${e.text ?? e.route}」的 color 要写成 #rrggbb`);
  const real = e.stops.filter((x) => typeof x === 'string');
  if (real.length < 2) fail(`事件「${e.text ?? e.route}」至少要有两个站`);
  for (const x of e.stops) {
    if (typeof x === 'string') { if (!stations.has(x)) fail(`事件「${e.text ?? e.route}」里的站号 ${x} 不在 stations 里`); }
    else if (!(x && Array.isArray(x.via) && x.via.length === 2)) fail('stops 里除了站号，只能写 {"via": [经度, 纬度]} 这样的途经点');
  }
}

// ---------- 范围和原点 ----------
const known = [...stations.values()].filter((s) => s.ll);
let bbox = spec.bbox;
if (!bbox) {
  if (!known.length) fail('没有一个站有坐标时，必须写 bbox: [西经度, 南纬度, 东经度, 北纬度]。');
  const margin = spec.margin ?? 2500;
  const lat0 = known.reduce((a, s) => a + s.ll[1], 0) / known.length;
  const dLon = margin / (Math.cos(lat0 * PI / 180) * 111320), dLat = margin / 110540;
  bbox = [Math.min(...known.map((s) => s.ll[0])) - dLon, Math.min(...known.map((s) => s.ll[1])) - dLat,
    Math.max(...known.map((s) => s.ll[0])) + dLon, Math.max(...known.map((s) => s.ll[1])) + dLat];
}
if (!(Array.isArray(bbox) && bbox.length === 4 && bbox[0] < bbox[2] && bbox[1] < bbox[3])) fail('bbox 应为 [西, 南, 东, 北]');
const [LON0, LAT0] = spec.origin ?? [Math.round((bbox[0] + bbox[2]) * 50) / 100, Math.round((bbox[1] + bbox[3]) * 50) / 100];
const KX = Math.cos(LAT0 * PI / 180) * 111320, KY = 110540;
const toM = (lon, lat) => [(lon - LON0) * KX, (lat - LAT0) * KY];
const r1 = (v) => Math.round(v * 10) / 10;

// ---------- 下载 OSM（带缓存） ----------
const ENDPOINTS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
const [W_, S_, E_, N_] = bbox;
const b = `${S_},${W_},${N_},${E_}`;
const query = `[out:json][timeout:240];
(
  way["highway"~"^(motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](${b});
  way["natural"="water"](${b}); relation["natural"="water"](${b});
  way["waterway"~"^(river|canal|riverbank)$"](${b});
  way["leisure"~"^(park|garden)$"](${b}); way["landuse"~"^(grass|recreation_ground|forest|residential|commercial|retail|industrial)$"](${b});
  relation["landuse"~"^(forest|residential|commercial|retail|industrial)$"](${b});
  way["natural"~"^(wood|scrub)$"](${b}); relation["natural"="wood"](${b});
  way["building"](${b});
  node["highway"="bus_stop"](${b}); node["public_transport"="platform"]["name"](${b});
);
out geom;`;
const cacheDir = path.resolve('.cache/osm');
const cacheFile = path.join(cacheDir, crypto.createHash('sha1').update(query).digest('hex').slice(0, 16) + '.json');
let osm;
if (!refresh && fs.existsSync(cacheFile)) {
  osm = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  console.log('用缓存的 OSM 数据：' + path.relative(process.cwd(), cacheFile));
} else {
  for (let attempt = 0; attempt < ENDPOINTS.length * 2 && !osm; attempt++) {
    const url = ENDPOINTS[attempt % ENDPOINTS.length];
    try {
      console.log(`下载 OSM 数据（${url}）…`);
      const res = await fetch(url, { method: 'POST', body: 'data=' + encodeURIComponent(query),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'transit-history-studio/1.0 (build-city)' } });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      osm = await res.json();
    } catch (err) {
      console.warn(`  失败：${err.message}，${attempt + 1 < ENDPOINTS.length * 2 ? '换一个服务器重试' : '放弃'}`);
      await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
    }
  }
  if (!osm) fail('下载 OSM 数据失败。检查网络后重试；范围太大时缩小 bbox 或 margin。');
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cacheFile, JSON.stringify(osm));
}
const els = osm.elements ?? [];

// ---------- 缺坐标的站：按站名找 OSM 公交站 ----------
const norm = (n) => String(n).replace(/[（(].*?[)）]/g, '').replace(/(公交站|公交车站|车站|站)$/u, '').replace(/\s+/g, '');
const busStops = els.filter((e) => e.type === 'node' && e.tags?.name).map((e) => ({ name: e.tags.name, key: norm(e.tags.name), ll: [e.lon, e.lat] }));
const missing = [];
const resolved = [...known.map((k) => k.ll)];
for (const s of stations.values()) {
  if (s.ll) continue;
  // 先找完全同名的；没有再找去掉括号、「站」字以后同名的
  const exact = busStops.filter((x) => x.name === s.name);
  const hits = exact.length ? exact : busStops.filter((x) => x.key === norm(s.name));
  if (!hits.length) { missing.push(s.name); continue; }
  // 有好几个时，取离已经定位的站最近的；一个都还没定位时，取离范围中心最近的
  const ref = resolved.length ? [resolved.reduce((a, q) => a + q[0], 0) / resolved.length, resolved.reduce((a, q) => a + q[1], 0) / resolved.length]
    : [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
  hits.sort((p, q) => Math.hypot(p.ll[0] - ref[0], p.ll[1] - ref[1]) - Math.hypot(q.ll[0] - ref[0], q.ll[1] - ref[1]));
  s.ll = hits[0].ll;
  resolved.push(s.ll);
  const far = hits.filter((h) => Math.hypot((h.ll[0] - hits[0].ll[0]) * 98000, (h.ll[1] - hits[0].ll[1]) * 110540) > 300);
  if (far.length) warn(`站「${s.name}」在 OSM 里有 ${hits.length} 个同名公交站，相隔超过 300 米，取了离其他站最近的那个；不对的话在 spec 里给它写上 lon、lat`);
}
if (missing.length) fail(`这些站没有坐标，OSM 里也找不到同名公交站：${missing.join('、')}。请在 spec 里给它们写上 lon、lat（WGS-84；从国内地图取的写 "coords": "gcj02"）。`);

// ---------- 路网 ----------
const ROUTE_COST = { motorway: 1.6, motorway_link: 1.6, trunk: 1, trunk_link: 1.1, primary: 1, primary_link: 1.1, secondary: 1, secondary_link: 1.1,
  tertiary: 1.2, tertiary_link: 1.3, unclassified: 1.8, residential: 2.5, living_street: 3 };
const ARTERIAL = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link']);
const nodeXY = new Map();            // 节点 id → [x, y]（OSM 节点，加上站点吸附时插进路段中间的点）
const adj = new Map();               // 节点 id → [[邻居 id, 代价]]
const roads = [];
const segs = [];                     // 路段：{ a, b, cost, main }
const MAIN = new Set([...ARTERIAL, 'tertiary', 'tertiary_link']);
for (const e of els) {
  const hw = e.type === 'way' ? e.tags?.highway : undefined;
  if (!hw || !ROUTE_COST[hw] || !e.geometry || !e.nodes) continue;
  const pts = e.geometry.map((g) => (g ? toM(g.lon, g.lat) : null));
  if (pts.some((p) => !p)) continue;
  pts.forEach((p, i) => nodeXY.set(e.nodes[i], p));
  for (let i = 1; i < pts.length; i++) segs.push({ a: e.nodes[i - 1], b: e.nodes[i], cost: ROUTE_COST[hw], main: MAIN.has(hw) });
  roads.push({ kind: ARTERIAL.has(hw) ? 'arterial' : 'street', points: pts });
}
if (!segs.length) fail('范围里没有找到道路。检查 bbox 是否正确（[西, 南, 东, 北]，经度在前）。');
const projOnSeg = ([x, y], sg) => {
  const [ax, ay] = nodeXY.get(sg.a), [bx, by] = nodeXY.get(sg.b), dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-9;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
  const px = ax + t * dx, py = ay + t * dy;
  return { t, xy: [px, py], d: Math.hypot(x - px, y - py) };
};
// 站点吸附到最近的路段上，在路段中间插一个点；离主干道和离小路差不多近（相差 30 米以内）时优先主干道，免得线拐进小路再折回来
const splits = new Map();            // 路段下标 → [{ t, id }]
const snapped = new Map();           // 站号 → { node, xy, off }
for (const st of stations.values()) {
  const xy = toM(...st.ll);
  let any = null, main = null;
  segs.forEach((sg, i) => {
    const q = projOnSeg(xy, sg);
    if (!any || q.d < any.q.d) any = { i, q };
    if (sg.main && (!main || q.d < main.q.d)) main = { i, q };
  });
  const pick = main && main.q.d <= any.q.d + 30 ? main : any;
  const id = 'stop:' + st.id;
  nodeXY.set(id, pick.q.xy);
  (splits.get(pick.i) ?? splits.set(pick.i, []).get(pick.i)).push({ t: pick.q.t, id });
  snapped.set(st.id, { node: id, xy: pick.q.xy, off: pick.q.d });
  if (pick.q.d > 120) warn(`站「${st.name}」离最近的道路 ${Math.round(pick.q.d)} 米，可能坐标不对，或者那里 OSM 缺路`);
}
const addEdge = (a, b, w) => { (adj.get(a) ?? adj.set(a, []).get(a)).push([b, w]); };
segs.forEach((sg, i) => {
  const chain = [sg.a, ...(splits.get(i) ?? []).sort((p, q) => p.t - q.t).map((x) => x.id), sg.b];
  for (let k = 1; k < chain.length; k++) {
    const [ax, ay] = nodeXY.get(chain[k - 1]), [bx, by] = nodeXY.get(chain[k]), w = Math.hypot(bx - ax, by - ay) * sg.cost;
    addEdge(chain[k - 1], chain[k], w); addEdge(chain[k], chain[k - 1], w);
  }
});
const nodeIds = [...nodeXY.keys()].filter((id) => typeof id !== 'string');
const nearestNode = ([x, y]) => {
  let best = null, bd = Infinity;
  for (const id of nodeIds) { const [nx, ny] = nodeXY.get(id); const d = (nx - x) ** 2 + (ny - y) ** 2; if (d < bd) { bd = d; best = id; } }
  return [best, Math.sqrt(bd)];
};

// 带二叉堆的 Dijkstra
const shortest = (src, dst) => {
  if (src === dst) return [src];
  const dist = new Map([[src, 0]]), prev = new Map(), heap = [[0, src]];
  const push = (it) => { heap.push(it); let i = heap.length - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  while (heap.length) {
    const [d, u] = pop();
    if (u === dst) break;
    if (d > (dist.get(u) ?? Infinity)) continue;
    for (const [v, w] of adj.get(u) ?? []) {
      const nd = d + w;
      if (nd < (dist.get(v) ?? Infinity)) { dist.set(v, nd); prev.set(v, u); push([nd, v]); }
    }
  }
  if (!dist.has(dst)) return null;
  const out = [dst];
  while (out[out.length - 1] !== src) out.push(prev.get(out[out.length - 1]));
  return out.reverse();
};

// ---------- 每个事件：沿路连站 ----------
const dp = (P, tol) => {
  if (P.length < 3) return P;
  const keep = new Uint8Array(P.length); keep[0] = keep[P.length - 1] = 1;
  const stack = [[0, P.length - 1]];
  while (stack.length) {
    const [a, b2] = stack.pop();
    const [ax, ay] = P[a], [bx, by] = P[b2], L = Math.hypot(bx - ax, by - ay) || 1e-9;
    let mi = -1, md = tol;
    for (let i = a + 1; i < b2; i++) { const d = Math.abs((bx - ax) * (ay - P[i][1]) - (ax - P[i][0]) * (by - ay)) / L; if (d > md) { md = d; mi = i; } }
    if (mi >= 0) { keep[mi] = 1; stack.push([a, mi], [mi, b2]); }
  }
  return P.filter((_, i) => keep[i]);
};
const SPEED = spec.speed ?? 16;                 // 米/帧，和正片一样
const events = [];
const firstDir = new Map();                     // 站号 → 第一次出现时线路的走向（判断站名放上下还是左右）
const stopIndex = new Map();
let frameCursor = 0;
for (const e of spec.events) {
  const way = e.stops.map((x) => (typeof x === 'string' ? { id: x, node: snapped.get(x).node } : { via: nearestNode(toM(...(coordsOf(e) === 'gcj02' ? gcjToWgs(...x.via) : x.via)))[0] }));
  let pts = [], stopIds = [], segStart = 0, parts = [];
  for (let i = 0; i < way.length; i++) {
    const node = way[i].node ?? way[i].via;
    if (i > 0) {
      const prevNode = way[i - 1].node ?? way[i - 1].via;
      const ids = shortest(prevNode, node);
      if (!ids) fail(`事件「${e.text ?? e.route}」里 ${way[i - 1].id ?? '途经点'} 到 ${way[i].id ?? '途经点'} 在路网上走不通。可能 OSM 缺路，可以加途经点 {"via": [经度, 纬度]} 绕开，或者给站换一个靠路的坐标。`);
      const seg = ids.slice(1).map((id) => nodeXY.get(id));
      const straight = Math.hypot(nodeXY.get(node)[0] - nodeXY.get(prevNode)[0], nodeXY.get(node)[1] - nodeXY.get(prevNode)[1]);
      let segLen = 0, last = nodeXY.get(prevNode);
      for (const p of seg) { segLen += Math.hypot(p[0] - last[0], p[1] - last[1]); last = p; }
      if (straight > 150 && segLen / straight > 2.6) warn(`事件「${e.text ?? e.route}」里 ${way[i - 1].id ?? '途经点'} → ${way[i].id ?? '途经点'} 路网距离是直线的 ${(segLen / straight).toFixed(1)} 倍，可能绕路了；需要时加途经点`);
      pts.push(...seg);
    } else pts.push(nodeXY.get(node));
    if (way[i].id) {
      // 站点是折线顶点：这一段（上一个站到这个站）单独简化，保证站点不被简化掉
      parts.push(dp(pts.slice(segStart), 2.5));
      segStart = pts.length - 1;
      stopIds.push(way[i].id);
    }
  }
  if (segStart < pts.length - 1) parts.push(dp(pts.slice(segStart), 2.5));
  let line = [];
  for (const part of parts) for (const p of part) { const q = [r1(p[0]), r1(p[1])]; const l = line[line.length - 1]; if (!l || l[0] !== q[0] || l[1] !== q[1]) line.push(q); }
  // 去掉连在一起的重复站（相邻两站吸附到同一个路口）
  const sameXY = (p, q) => { const a = snapped.get(p).xy.map(r1), c = snapped.get(q).xy.map(r1); return a[0] === c[0] && a[1] === c[1]; };
  stopIds = stopIds.filter((id, i) => i === 0 || !sameXY(id, stopIds[i - 1]) || (warn(`站「${stations.get(id).name}」和「${stations.get(stopIds[i - 1]).name}」吸附到了同一个位置，只保留前一个`), false));
  let len = 0;
  for (let i = 1; i < line.length; i++) len += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
  const frames = Math.max(90, Math.ceil(len / SPEED / 0.72));
  stopIds.forEach((id, k) => {
    if (firstDir.has(id)) return;
    const xy = snapped.get(id).xy.map(r1);
    const i = line.findIndex((p) => p[0] === xy[0] && p[1] === xy[1]);
    const a = line[Math.max(0, i - 1)], c = line[Math.min(line.length - 1, i + 1)];
    firstDir.set(id, Math.abs(c[0] - a[0]) >= Math.abs(c[1] - a[1]) ? 'h' : 'v');
    stopIndex.set(id, k);
  });
  const first = stations.get(stopIds[0]).name, lastName = stations.get(stopIds[stopIds.length - 1]).name;
  const text = e.text ?? `${e.route}路${e.action ?? '开通'}｜${first}—${lastName}`;
  events.push({ date: e.date, text, route: e.route, color: e.color, frames, stops: stopIds, points: line, _len: len, _start: frameCursor });
  frameCursor += frames;
}

// ---------- 站名位置 ----------
// 站名字号固定（22 像素），镜头远近会变，所以按这个站第一次出现那个事件的镜头远近来排：
// 横走的线优先放上下，竖走的线优先放左右，再试四个斜角；和已经排好的字重叠、压到线的位置扣分，取分最低的。
const LABEL = { n: [0, -26], s: [0, 40], e: [16, 8], w: [-16, 8], ne: [14, -18], nw: [-14, -18], se: [14, 34], sw: [-14, 34] };
const ORDER = { h: ['n', 's', 'ne', 'nw', 'se', 'sw', 'e', 'w'], v: ['e', 'w', 'ne', 'se', 'nw', 'sw', 'n', 's'] };
const FONT = 22;
const labelBox = (name, key) => {
  const [dx, dy] = LABEL[key], w = [...name].length * FONT + 6;
  const x0 = dx === 0 ? dx - w / 2 : dx > 0 ? dx : dx - w;
  return [x0, dy - FONT + 2, x0 + w, dy + 6];
};
const usedStations = new Set(events.flatMap((e) => e.stops));
const placed = new Map();            // 站号 → 方位
const fitMpp = (pts) => { const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]); return Math.max(1.1, (Math.max(...xs) - Math.min(...xs)) / 1200, (Math.max(...ys) - Math.min(...ys)) / 720); };
const drawnSoFar = [];
for (const e of events) {
  drawnSoFar.push(...e.points);
  const mpp = fitMpp(e.points);
  const boxesAt = (id, key) => { const [x, y] = snapped.get(id).xy; const bx = labelBox(stations.get(id).name, key); return [x / mpp + bx[0], -y / mpp + bx[1], x / mpp + bx[2], -y / mpp + bx[3]]; };
  const others = () => [...placed.entries()].map(([id, key]) => boxesAt(id, key));
  const linePx = drawnSoFar.map(([x, y]) => [x / mpp, -y / mpp]);
  const dots = [...usedStations].map((id) => snapped.get(id).xy).map(([x, y]) => [x / mpp, -y / mpp]);
  e.stops.forEach((id, k) => {
    if (placed.has(id)) return;
    const s = stations.get(id);
    const cands = s.label ? [s.label] : ORDER[firstDir.get(id) ?? 'h'];
    let best = cands[0], bestScore = Infinity;
    const boxes = others();
    cands.forEach((key, rank) => {
      const [x0, y0, x1, y1] = boxesAt(id, key);
      const hitLabel = boxes.filter((q) => x0 < q[2] && x1 > q[0] && y0 < q[3] && y1 > q[1]).length;
      const hitLine = linePx.filter(([x, y]) => x > x0 && x < x1 && y > y0 && y < y1).length;
      const hitDot = dots.filter(([x, y]) => x > x0 - 6 && x < x1 + 6 && y > y0 - 6 && y < y1 + 6).length;
      const score = hitLabel * 1000 + hitDot * 200 + Math.min(hitLine, 50) * 4 + rank * 3 + (k % 2 && rank === 0 ? 2 : 0);
      if (score < bestScore) { bestScore = score; best = key; }
    });
    placed.set(id, best);
    if (bestScore >= 1000) warn(`站「${s.name}」的站名怎么放都会和别的站名重叠（站太密或镜头太远），可以在 spec 里给它指定 label，或拆成两个事件`);
  });
}
const outStations = [...stations.values()].filter((s) => usedStations.has(s.id)).map((s) => {
  const [x, y] = snapped.get(s.id).xy.map(r1);
  const [dx, dy] = LABEL[placed.get(s.id) ?? 'n'];
  return { id: s.id, name: s.name, x, y, dx, dy };
});

// ---------- 底图：道路、水系、绿地、林地、建筑 ----------
const area = (P) => { let a = 0; for (let i = 0; i < P.length; i++) { const [x1, y1] = P[i], [x2, y2] = P[(i + 1) % P.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a) / 2; };
const stitch = (parts) => {
  const rings = [], pool = parts.map((p) => p.slice());
  const same = (p, q) => Math.abs(p[0] - q[0]) < 0.05 && Math.abs(p[1] - q[1]) < 0.05;
  while (pool.length) {
    let ring = pool.shift(), grew = true;
    while (!same(ring[0], ring[ring.length - 1]) && grew) {
      grew = false;
      for (let i = 0; i < pool.length; i++) {
        const p = pool[i], end = ring[ring.length - 1];
        if (same(p[0], end)) ring = ring.concat(p.slice(1));
        else if (same(p[p.length - 1], end)) ring = ring.concat(p.slice(0, -1).reverse());
        else continue;
        pool.splice(i, 1); grew = true; break;
      }
    }
    if (same(ring[0], ring[ring.length - 1]) && ring.length > 3) rings.push(ring);
  }
  return rings;
};
const buffer = (P, w) => {
  const L = [], R = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[Math.max(0, i - 1)], c = P[Math.min(P.length - 1, i + 1)];
    let nx = -(c[1] - a[1]), ny = c[0] - a[0]; const n = Math.hypot(nx, ny) || 1; nx /= n; ny /= n;
    L.push([P[i][0] + nx * w / 2, P[i][1] + ny * w / 2]); R.push([P[i][0] - nx * w / 2, P[i][1] - ny * w / 2]);
  }
  return L.concat(R.reverse());
};
const land = { wood: [], park: [], urban: [], water: [], block: [] };
const geomM = (g) => g.filter(Boolean).map((p) => toM(p.lon, p.lat));
for (const e of els) {
  const t = e.tags ?? {};
  let kind = null;
  if (t.natural === 'water' || t.waterway === 'riverbank') kind = 'water';
  else if (t.leisure === 'park' || t.leisure === 'garden' || t.landuse === 'grass' || t.landuse === 'recreation_ground') kind = 'park';
  else if (t.landuse === 'forest' || t.natural === 'wood' || t.natural === 'scrub') kind = 'wood';
  else if (t.building) kind = 'block';
  else if (['residential', 'commercial', 'retail', 'industrial'].includes(t.landuse)) kind = 'urban';
  if (e.type === 'way' && (t.waterway === 'river' || t.waterway === 'canal') && e.geometry) {
    land.water.push(buffer(geomM(e.geometry), t.waterway === 'river' ? 36 : 14));
    continue;
  }
  if (!kind) continue;
  if (e.type === 'way' && e.geometry) {
    const P = geomM(e.geometry);
    if (P.length > 3) land[kind].push(P);
  } else if (e.type === 'relation' && e.members) {
    for (const ring of stitch(e.members.filter((m) => m.role !== 'inner' && m.geometry).map((m) => geomM(m.geometry)))) land[kind].push(ring);
  }
}
const MAX_BLOCKS = spec.maxBuildings ?? 12000;
land.block = land.block.filter((P) => area(P) >= 60).sort((p, q) => area(q) - area(p)).slice(0, MAX_BLOCKS);
const toFeature = (kind, tol) => (P) => ({ kind, points: dp(P, tol).map(([x, y]) => [r1(x), r1(y)]) });
const city = {
  city: spec.city,
  map: {
    roads: roads.map((r) => ({ kind: r.kind, points: dp(r.points, 2).map(([x, y]) => [r1(x), r1(y)]) })).filter((r) => r.points.length > 1),
    // 绘制顺序：林地 → 公园 → 城区用地（画成浅色街区）→ 水系 → 建筑
    land: [...land.wood.map(toFeature('wood', 4)), ...land.park.map(toFeature('park', 3)), ...land.urban.map(toFeature('block', 4)), ...land.water.map(toFeature('water', 3)), ...land.block.map(toFeature('block', 1.5))]
      .filter((f) => f.points.length > 2),
    credit: spec.credit ?? '© OpenStreetMap 贡献者（ODbL）',
  },
  stations: outStations,
  events: events.map(({ _len, _start, ...e }) => e),
};
// ---------- 土地覆盖底色：ESA WorldCover 2021（10 米，CC BY 4.0） ----------
// 数据是公开的 COG 格式 GeoTIFF（每像素 1 字节、DEFLATE 压缩、1024×1024 分块），用 HTTP 分段请求只取范围内的几块，不装额外的包。
const UA = 'transit-history-studio/1.0 (build-city)';
const LC_RGB = { 10: [230, 236, 220], 20: [230, 236, 220], 30: [234, 238, 224], 50: [239, 233, 221], 80: [143, 203, 209], 90: [196, 224, 222] };
const PAPER_RGB = [247, 243, 234];
// 网络偶尔会断：每个分段请求失败后最多再试 3 次，间隔 2、4、8 秒
const rangeGet = async (url, start, len) => {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { headers: { Range: `bytes=${start}-${start + len - 1}`, 'User-Agent': UA } });
      if (res.status !== 206 && res.status !== 200) throw new Error(`HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (attempt >= 3) throw new Error(`${err.message}${err.cause ? '（' + (err.cause.code ?? err.cause.message) + '）' : ''}`);
      await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
    }
  }
};
const openWorldCover = async (lat0, lon0) => {
  const tag = (lat0 >= 0 ? 'N' : 'S') + String(Math.abs(lat0)).padStart(2, '0') + (lon0 >= 0 ? 'E' : 'W') + String(Math.abs(lon0)).padStart(3, '0');
  const url = `https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_${tag}_Map.tif`;
  const head = await rangeGet(url, 0, 65536);
  if (head.readUInt16LE(0) !== 0x4949 || head.readUInt16LE(2) !== 42) throw new Error('不是小端序的 TIFF');
  const ifd = head.readUInt32LE(4), n = head.readUInt16LE(ifd), tags = {};
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + 12 * i, type = head.readUInt16LE(e + 2);
    tags[head.readUInt16LE(e)] = { count: head.readUInt32LE(e + 4), at: e + 8, val: type === 3 ? head.readUInt16LE(e + 8) : head.readUInt32LE(e + 8) };
  }
  if (tags[259]?.val !== 8 || tags[258]?.val !== 8 || (tags[317]?.val ?? 1) !== 1) throw new Error('压缩格式和预期不符');
  const longs = (t) => { const base = t.count > 1 ? t.val : t.at; return Array.from({ length: t.count }, (_, i) => head.readUInt32LE(base + 4 * i)); };
  return { url, w: tags[256].val, h: tags[257].val, tw: tags[322].val, th: tags[323].val, offsets: longs(tags[324]), counts: longs(tags[325]),
    sx: head.readDoubleLE(tags[33550].val), sy: head.readDoubleLE(tags[33550].val + 8), X0: head.readDoubleLE(tags[33922].val + 24), Y0: head.readDoubleLE(tags[33922].val + 32), tiles: new Map() };
};
const crcTable = new Uint32Array(256).map((_, k) => { let c = k; for (let j = 0; j < 8; j++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
const encodePng = (w, h, rgb) => {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3);
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 6 })), chunk('IEND', Buffer.alloc(0))]);
};
const landcover = async () => {
  // 底色范围：OSM 范围，再并上每个事件画完拉远时的整个画面（和 FilmCity 的取景公式一致），拉远时不露出底色边缘
  let [xw] = toM(W_, LAT0), [xe] = toM(E_, LAT0), [, ys] = toM(LON0, S_), [, yn] = toM(LON0, N_);
  for (const e of events) {
    const xs = e.points.map((q) => q[0]), ys2 = e.points.map((q) => q[1]);
    const mpp = Math.max(1.1, (Math.max(...xs) - Math.min(...xs)) / 1200, (Math.max(...ys2) - Math.min(...ys2)) / 720);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2 - 115 * mpp, cy = (Math.min(...ys2) + Math.max(...ys2)) / 2 - 25 * mpp;
    xw = Math.min(xw, cx - 1000 * mpp); xe = Math.max(xe, cx + 1000 * mpp); ys = Math.min(ys, cy - 580 * mpp); yn = Math.max(yn, cy + 580 * mpp);
  }
  const RES = Math.max(5, Math.min(20, Math.ceil(Math.max(xe - xw, yn - ys) / 6000))), TILE = 1024;
  const LW_ = LON0 + xw / KX, LE_ = LON0 + xe / KX, LS_ = LAT0 + ys / KY, LN_ = LAT0 + yn / KY;
  const w = Math.ceil((xe - xw) / RES), h = Math.ceil((yn - ys) / RES);
  // 范围内要用到的卫星数据文件（每个文件 3°×3°）和其中的分块
  const files = new Map();
  for (let la = Math.floor(LS_ / 3) * 3; la <= Math.floor(LN_ / 3) * 3; la += 3) for (let lo = Math.floor(LW_ / 3) * 3; lo <= Math.floor(LE_ / 3) * 3; lo += 3) files.set(`${la},${lo}`, await openWorldCover(la, lo));
  let fetched = 0;
  for (const f of files.values()) {
    const c0 = Math.max(0, Math.floor((LW_ - f.X0) / f.sx) - 2), c1 = Math.min(f.w - 1, Math.ceil((LE_ - f.X0) / f.sx) + 2);
    const r0 = Math.max(0, Math.floor((f.Y0 - LN_) / f.sy) - 2), r1 = Math.min(f.h - 1, Math.ceil((f.Y0 - LS_) / f.sy) + 2);
    if (c0 > c1 || r0 > r1) continue;
    const across = Math.ceil(f.w / f.tw);
    for (let tr = Math.floor(r0 / f.th); tr <= Math.floor(r1 / f.th); tr++) for (let tc = Math.floor(c0 / f.tw); tc <= Math.floor(c1 / f.tw); tc++) {
      const k = tr * across + tc;
      f.tiles.set(k, zlib.inflateSync(await rangeGet(f.url, f.offsets[k], f.counts[k])));
      fetched++;
    }
  }
  const classAt = (lon, lat) => {
    const f = files.get(`${Math.floor(lat / 3) * 3},${Math.floor(lon / 3) * 3}`);
    if (!f) return 0;
    const col = Math.floor((lon - f.X0) / f.sx), row = Math.floor((f.Y0 - lat) / f.sy);
    const t = f.tiles.get(Math.floor(row / f.th) * Math.ceil(f.w / f.tw) + Math.floor(col / f.tw));
    return t ? t[(row % f.th) * f.tw + (col % f.tw)] : 0;
  };
  // 每个输出像素取周围四个卫星像素的颜色做双线性混合，林地边缘不出锯齿
  const rgb = Buffer.alloc(w * h * 3);
  const sx = files.values().next().value.sx, sy = files.values().next().value.sy;
  for (let py = 0; py < h; py++) {
    const lat = LAT0 + (yn - (py + 0.5) * RES) / KY;
    for (let px = 0; px < w; px++) {
      const lon = LON0 + (xw + (px + 0.5) * RES) / KX;
      const fx = lon / sx - 0.5, fy = -lat / sy - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), ax = fx - ix, ay = fy - iy;
      let r = 0, g = 0, bl = 0;
      for (const [dx, dy, wgt] of [[0, 0, (1 - ax) * (1 - ay)], [1, 0, ax * (1 - ay)], [0, 1, (1 - ax) * ay], [1, 1, ax * ay]]) {
        const c = LC_RGB[classAt((ix + dx + 0.5) * sx, -(iy + dy + 0.5) * sy)] ?? PAPER_RGB;
        r += c[0] * wgt; g += c[1] * wgt; bl += c[2] * wgt;
      }
      const o = (py * w + px) * 3; rgb[o] = r; rgb[o + 1] = g; rgb[o + 2] = bl;
    }
  }
  const slug = (path.basename(outPath, '.json').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || crypto.createHash('sha1').update(spec.city).digest('hex').slice(0, 8));
  const levels = [];
  for (const [k, f] of [[0, 1], [1, 4]]) {
    const lw = Math.ceil(w / f), lh = Math.ceil(h / f), level = Buffer.alloc(lw * lh * 3);
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      let r = 0, g = 0, bl = 0, n2 = 0;
      for (let yy = y * f; yy < Math.min(h, y * f + f); yy++) for (let xx = x * f; xx < Math.min(w, x * f + f); xx++) { const o = (yy * w + xx) * 3; r += rgb[o]; g += rgb[o + 1]; bl += rgb[o + 2]; n2++; }
      const o = (y * lw + x) * 3; level[o] = r / n2; level[o + 1] = g / n2; level[o + 2] = bl / n2;
    }
    const dir = `lc_${slug}_${k}`, cols = Math.ceil(lw / TILE), rows = Math.ceil(lh / TILE);
    const outDir = path.resolve('public/basemap', dir);
    fs.rmSync(outDir, { recursive: true, force: true }); fs.mkdirSync(outDir, { recursive: true });
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      const tile = Buffer.alloc(TILE * TILE * 3);
      for (let i = 0; i < TILE * TILE; i++) { tile[i * 3] = PAPER_RGB[0]; tile[i * 3 + 1] = PAPER_RGB[1]; tile[i * 3 + 2] = PAPER_RGB[2]; }
      for (let y = 0; y < TILE && r * TILE + y < lh; y++) {
        const src = ((r * TILE + y) * lw + c * TILE) * 3;
        level.copy(tile, y * TILE * 3, src, src + Math.min(TILE, lw - c * TILE) * 3);
      }
      fs.writeFileSync(path.join(outDir, `${r}_${c}.png`), encodePng(TILE, TILE, tile));
    }
    levels.push({ dir, x0: r1(xw), y1: r1(yn), mpp: RES * f, tile: TILE, cols, rows });
  }
  console.log(`土地覆盖：读了 ${fetched} 个卫星数据分块，出了 ${levels.map((l) => l.cols * l.rows).reduce((a, v) => a + v, 0)} 张底色瓦片（public/basemap/lc_${slug}_*）`);
  return levels;
};
if (spec.landcover !== false && !noLandcover) {
  try {
    city.map.levels = await landcover();
    city.map.credit += ' · ESA WorldCover 2021（CC BY 4.0）';
  } catch (err) {
    warn(`卫星土地覆盖没读成（${err.message}），底图只有 OSM 的路、水和地块；网络恢复后重跑即可`);
  }
}
fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(city));

// ---------- 检查报告 ----------
const fmt = (f) => { const s = f / 30; return `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };
const rel = path.relative(process.cwd(), outPath);
const report = [
  `# ${spec.city} 建城报告`, '',
  `- 输出：\`${rel}\``,
  `- 范围：${bbox.map((v) => v.toFixed(4)).join(', ')}；原点 ${LON0}, ${LAT0}`,
  `- 底图：道路 ${city.map.roads.length} 条，地块 ${city.map.land.length} 块（建筑最多保留 ${MAX_BLOCKS} 块）`,
  `- 片长：${frameCursor} 帧，${fmt(frameCursor)}`, '',
  '## 事件', '', '| 事件 | 日期 | 站数 | 线长 | 帧数 | 建议截图的帧（画完那一刻） |', '| --- | --- | ---: | ---: | ---: | ---: |',
  ...events.map((e) => `| ${e.text} | ${e.date} | ${e.stops.length} | ${(e._len / 1000).toFixed(1)} km | ${e.frames} | ${e._start + Math.ceil(e.frames * 0.72) + 5} |`), '',
  '## 站点吸附', '', '| 站 | 离最近道路 |', '| --- | ---: |',
  ...outStations.map((s) => `| ${s.name} | ${Math.round(snapped.get(s.id).off)} 米 |`), '',
  '## 需要人工看的地方', '', ...(warnings.length ? warnings.map((w) => '- ' + w) : ['- 没有']), '',
  '## 下一步', '', '```sh',
  `npm run still:city -- --props=${rel} --frame=${events.length ? events[events.length - 1]._start + Math.ceil(events[events.length - 1].frames * 0.72) + 5 : 0}`,
  `npm run render:city -- --props=${rel}`, '```',
];
fs.writeFileSync(outPath.replace(/\.json$/, '') + '.report.md', report.join('\n') + '\n');
console.log(`完成：${rel}（${events.length} 个事件，${outStations.length} 个站，${frameCursor} 帧 = ${fmt(frameCursor)}）`);
console.log(`检查报告：${rel.replace(/\.json$/, '')}.report.md${warnings.length ? `，有 ${warnings.length} 处需要人工看` : ''}`);
