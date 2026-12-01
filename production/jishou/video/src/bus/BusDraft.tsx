// 吉首公交发展史 · 草稿：开题（站名云 → 全网 + 片名 → 清空）+ 按事件逐条画线。
// 一镜到底，镜头只做平移和缩放；线宽、车道间距按屏幕像素固定（和地铁图一样，不随缩放变粗变细）。
import React, { useMemo } from 'react';
import { AbsoluteFill, Easing, Img, staticFile, useCurrentFrame } from 'remotion';
import { alignGreenTrack, t2d, useBusData, type Basemap, type Lines } from './data';
import { ALIAS, CLIP_EVENTS, EVENTS, EVENTS_BASE, INTRO, VEH, type Ev, type StItem } from './timeline';
import { currentIds, stateOf, type LS } from './state';
import { bbFit, buildSchedule, CAMHINT_FUTURE, cityFocus, DWELL, MAG_G, moveFrames, RAIL_GROW, SPEED } from './schedule';
import FUTLENS from './futlens.json';
import BRIDGE from './bridge.json';
import { musicCredit } from './music';
import { planStopShots } from './morphCamera';
import { createLabelObstacles, labelClearOpacity } from './labelObstacles';
import { labelBox, LABEL_MPP, planStationLabels, shotLabelOffset } from './stationLabelLayout';

import { QIANZHOU_TERMINAL, terminalApproach } from './terminalApproach';
import { planTerminalBadges, terminalBadgeWidth, type TerminalBadgeSlot } from './terminalBadges';
import { RAIL_STATION, railMarkerLayout } from './railMarkers';
const TERMINAL_COLOR = '#3e6063';
const RAIL_STYLE = {
  jiaoliu: { color: '#6f675c', name: '枝柳铁路', glyph: 'M6 3h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3zM3 10h18M8 21l2-4M16 21l-2-4' },
  hsr: { color: '#4a4038', name: '张吉怀高铁', glyph: 'M4 16c0-6 4-11 10-11h2c2 0 4 2 4 4v7H4zM4 16h16M8 20l1.5-4M16 20l-1.5-4' },
  airport: { color: '#2f6db0', name: '湘西边城机场', glyph: '' },
  maglev: { color: '#8b5a2b', name: '凤凰磁浮', glyph: 'M5 15h14l-2-8H7zM5 15l-1 3M19 15l1 3M3 20h18' },
} as const;
// 事件条上的线路全名：数据里的简写 → 资料里的叫法
const LNAME: Record<string, string> = { '城乡8': '城乡专线8路', '城乡30': '城乡专线30路' };
const PLANE = 'M21 15l-8-4V5a1.5 1.5 0 0 0-3 0v6l-8 4v2l8-2.5V19l-2 1.5V22l3.5-1 3.5 1v-1.5L13 19v-4.5l8 2.5z';

const W = 1920;
const H = 1080;
const SP = 8.5; // 车道间距（像素）
const LW = 5.6; // 线宽（像素）
const PAPER = '#f7f3ea';
const ROAD = '#fffdf8';
const INK = '#2b2620';
const ZH = "'PingFang SC','Hiragino Sans GB',sans-serif";
const NUM = "'DIN Alternate','Avenir Next Condensed','Helvetica Neue',sans-serif";

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = Easing.inOut(Easing.cubic);
// 镜头移动用正弦缓动：同样距离，峰值加速度只有立方缓动的四成左右，起步和停下更柔（镜头抖动一定要修好）
const ceas = Easing.inOut(Easing.sin);
const mix = (a: string, b: string, t: number) => {
  const p = (s: string) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16));
  const A = p(a), B = p(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join('');
};

type Cam = { x: number; y: number; mpp: number };
// 镜头插值（镜头抖动一定要修好）：van Wijk–Nuij 平滑缩放平移。远距离移动时途中略微拉远，
// 屏幕上看到的速度保持平稳，不会一帧扫过上千米（以前 40 帧硬平移几公里，峰值每帧 600 像素，看起来像甩镜头）
const lerpCam = (a: Cam, b: Cam, t: number): Cam => {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const rho = 1.4, rho2 = rho * rho, rho4 = rho2 * rho2;
  const w0 = 1920 * a.mpp, w1 = 1920 * b.mpp;
  const dx = b.x - a.x, dy = b.y - a.y, u1 = Math.hypot(dx, dy);
  if (u1 < 1e-3 * Math.min(w0, w1)) {
    return { x: a.x + dx * t, y: a.y + dy * t, mpp: Math.exp(Math.log(a.mpp) + (Math.log(b.mpp) - Math.log(a.mpp)) * t) };
  }
  const b0 = (w1 * w1 - w0 * w0 + rho4 * u1 * u1) / (2 * w0 * rho2 * u1);
  const b1 = (w1 * w1 - w0 * w0 - rho4 * u1 * u1) / (2 * w1 * rho2 * u1);
  const r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0), r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
  const S = (r1 - r0) / rho, s = t * S;
  const u = (w0 / rho2) * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0));
  const w = (w0 * Math.cosh(r0)) / Math.cosh(rho * s + r0);
  return { x: a.x + (dx / u1) * u, y: a.y + (dy / u1) * u, mpp: w / 1920 };
};

/** 把一组线路的范围框进画面（左侧留给数据面板，所以画面中心往右偏） */
const fit = (lines: Lines, ids: string[], minMpp = 1.6, maxMpp = 24): Cam => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const id of ids) {
    const L = lines[id];
    if (!L) continue;
    for (const [x, y] of L.pts) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (!isFinite(x0)) return { x: 0, y: 0, mpp: 6 };
  const mpp = Math.min(maxMpp, Math.max(minMpp, (x1 - x0) / 1250, (y1 - y0) / 760));
  // 可用区域中心在屏幕 (1110, 520)：世界中心要放在那里
  return { x: (x0 + x1) / 2 - 150 * mpp, y: (y0 + y1) / 2 - 20 * mpp, mpp };
};

/** 全网鸟瞰取景（审查 UI1-3）：避开左侧面板、上方事件条、右上缩略图和下方两行徽标栏，可用区约 x 440–1580、y 120–910 */
const fitSafe = (pts: [number, number][], minMpp: number, maxMpp: number): Cam => {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (!isFinite(x0)) return { x: 0, y: 0, mpp: 6 };
  const mpp = Math.min(maxMpp, Math.max(minMpp, (x1 - x0) / 1140, (y1 - y0) / 790));
  return { x: (x0 + x1) / 2 - 50 * mpp, y: (y0 + y1) / 2 - 25 * mpp, mpp };
};

const Tiles: React.FC<{ bm: Basemap; cam: Cam; opacity?: number }> = ({ bm, cam, opacity = 1 }) => {
  const span = bm.tile * bm.mpp;
  const out: React.ReactNode[] = [];
  for (let r = 0; r < bm.rows; r++) {
    for (let c = 0; c < bm.cols; c++) {
      const left = (bm.x0 + c * span - cam.x) / cam.mpp + W / 2;
      const top = (cam.y - (bm.y1 - r * span)) / cam.mpp + H / 2;
      const s = span / cam.mpp;
      if (left > W || top > H || left + s < 0 || top + s < 0) continue;
      out.push(
        <Img key={`${bm.dir}/${r}_${c}`} src={staticFile(`basemap/${bm.dir}/${r}_${c}.png`)}
          style={{ position: 'absolute', left, top, width: s + 0.6, height: s + 0.6, opacity }} />,
      );
    }
  }
  return <>{out}</>;
};

/** 底图金字塔（tools/basemap_pyramid.py）：按屏幕实际每像素米数（4K 渲染时 devicePixelRatio=2）选不放大的最粗一级，每帧最多铺二三十块。
 *  原来远景直接铺每像素 3 米的原层，片头 mpp 24 要 160 块、结尾 mpp 60 要 800 多块，16 个标签页一起渲染时图片解码失败、超时（2026-11-26）。
 *  每级最后 30% 把粗一级垫在下面、细一级淡出，换级时不跳。 */
const DPR = typeof window !== 'undefined' && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
const Pyramid: React.FC<{ levels: Basemap[]; cam: Cam; opacity?: number }> = ({ levels, cam, opacity = 1 }) => {
  const t = Math.max(0, Math.log2(cam.mpp / DPR / levels[0].mpp));
  const k = Math.min(levels.length - 1, Math.floor(t));
  const u = k + 1 < levels.length ? clamp((t - k - 0.7) / 0.3) : 0;
  const fade = u * u * (3 - 2 * u);
  return (
    <div style={{ position: 'absolute', inset: 0, opacity }}>
      {fade > 0 && <Tiles bm={levels[k + 1]} cam={cam} />}
      {fade < 1 && <Tiles bm={levels[k]} cam={cam} opacity={1 - fade} />}
    </div>
  );
};

/** 偏移后的折线在急弯内侧可能自己打结（偏移量大于转弯半径）：找到 40 个点以内相交的两段，把中间那个小圈剪掉。
 *  这样内侧车道最多是一个干净的拐点，不会出现小圈和尖钩。 */
const untangle = (P: [number, number][]) => {
  const n = P.length;
  const cross = (a: [number, number], b: [number, number], c: [number, number], d: [number, number]) => {
    const r0 = b[0] - a[0], r1 = b[1] - a[1], s0 = d[0] - c[0], s1 = d[1] - c[1];
    const den = r0 * s1 - r1 * s0;
    if (Math.abs(den) < 1e-9) return null;
    const t = ((c[0] - a[0]) * s1 - (c[1] - a[1]) * s0) / den, u = ((c[0] - a[0]) * r1 - (c[1] - a[1]) * r0) / den;
    return t > 0 && t < 1 && u > 0 && u < 1 ? ([a[0] + r0 * t, a[1] + r1 * t] as [number, number]) : null;
  };
  // 打结的那几个点都收到交点上：点数、下标不变（站点、车道都按下标找）
  const res = P.slice();
  for (let k = 0; k < n - 3; k++) {
    for (let j = Math.min(n - 2, k + 40); j >= k + 2; j--) {
      const x = cross(res[k], res[k + 1], res[j], res[j + 1]);
      if (x) {
        for (let i = k + 1; i <= j; i++) res[i] = x;
        k = j;
        break;
      }
    }
  }
  return res;
};

/** 一条线在当前帧的屏幕折线（含车道偏移） */
const screenLine = (lines: Lines, id: string, W_: Record<string, number>, cam: Cam, sp: number): [number, number][] => {
  const L = lines[id];
  const n = L.pts.length;
  const laneSeg = new Float64Array(L.segs.length);
  L.segs.forEach(([, , ms, sg], s) => {
    // 导出顺序里专线排在一起。第一条占用全组的最大权重，组内每条线都取这个车道的中心。
    let greenWeight = 0;
    for (const m of ms) if (lines[m]?.kind === 'zx') greenWeight = Math.max(greenWeight, W_[m] ?? 0);
    let total = 0, center = 0, seen = false, greenSeen = false;
    for (const m of ms) {
      const green = lines[m]?.kind === 'zx';
      if (green && greenSeen) continue;
      if (green) greenSeen = true;
      const w = green ? greenWeight : (W_[m] ?? 0);
      if (m === id || (green && L.kind === 'zx' && ms.includes(id))) {
        center = total + w / 2;
        seen = true;
      }
      total += w;
    }
    laneSeg[s] = seen ? (center - total / 2) * sg : 0;
  });
  // 车道号沿线平滑（约 ±90 米），并排数量变化时平滑让位
  const raw0 = new Float64Array(n);
  for (let k = 0; k < n; k++) raw0[k] = laneSeg[L.segOf[k]];
  // 车道号去抖（7 路在乾州汽车总站起点歪歪扭扭）：
  // 1. ±20 点（约 ±120 米）中位数过滤，短于这个长度的车道变化直接抹掉，不让线来回拐；
  // 2. 线路两头 25 点（约 150 米）内沿用往里第一个稳定段的车道，起点就在自己的车道上平行出发
  const raw = new Float64Array(n);
  const M = 8, buf: number[] = []; // 中位数只抹掉 ±50 米内的毛刺
  for (let k = 0; k < n; k++) {
    buf.length = 0;
    for (let j = Math.max(0, k - M); j <= Math.min(n - 1, k + M); j++) buf.push(raw0[j]);
    buf.sort((x, y) => x - y);
    raw[k] = buf[buf.length >> 1];
  }
  const E = Math.min(25, Math.floor(n / 4));
  for (let k = 0; k < E; k++) { raw[k] = raw[E]; raw[n - 1 - k] = raw[n - 1 - E]; }
  // 车道平滑（线束里车道让位一顿一顿像锯齿）：±25 点滑动平均做两遍 = 三角核，约 ±300 米的平缓过渡
  // 两遍 ±14 点（约 ±85 米，合起来约 ±170 米）：比单遍顺，又不会拖过路口，让汇入、离开的线互相压上
  const R = 14;
  const box = (src: Float64Array) => {
    const pre = new Float64Array(n + 1), dst = new Float64Array(n);
    for (let k = 0; k < n; k++) pre[k + 1] = pre[k] + src[k];
    for (let k = 0; k < n; k++) {
      const a = Math.max(0, k - R), b = Math.min(n - 1, k + R);
      dst[k] = (pre[b + 1] - pre[a]) / (b - a + 1);
    }
    return dst;
  };
  const lanes = box(box(raw));
  const out: [number, number][] = new Array(n);
  for (let k = 0; k < n; k++) {
    const lane = lanes[k];
    const [x, y] = L.pts[k];
    const [nx, ny] = L.nrm[k];
    out[k] = [(x - cam.x) / cam.mpp + W / 2 + nx * lane * sp, (cam.y - y) / cam.mpp + H / 2 - ny * lane * sp];
  }
  return untangle(out);
};

const pathD = (P: [number, number][]) => {
  if (P.length < 2) return '';
  let s = `M${P[0][0].toFixed(1)},${P[0][1].toFixed(1)}`;
  for (let k = 1; k < P.length; k++) s += `L${P[k][0].toFixed(1)},${P[k][1].toFixed(1)}`;
  return s;
};

/** 回程分支两头接回主线：Y 字分叉（端点挪到主线上，往里 70 像素内平滑过渡回自己的车道） */
const yFork = (F: [number, number][], Fp: [number, number][]) => {
  const n = F.length;
  const s = new Float64Array(n);
  for (let k = 1; k < n; k++) s[k] = s[k - 1] + Math.hypot(F[k][0] - F[k - 1][0], F[k][1] - F[k - 1][1]);
  const L = Math.min(70, 0.4 * s[n - 1]);
  const out = F.map((p) => [p[0], p[1]] as [number, number]);
  for (const end of [0, 1]) {
    const tip = end === 0 ? F[0] : F[n - 1];
    let best = 0, bd = Infinity;
    for (let k = 0; k < Fp.length; k++) {
      const d = (Fp[k][0] - tip[0]) ** 2 + (Fp[k][1] - tip[1]) ** 2;
      if (d < bd) { bd = d; best = k; }
    }
    const dx = Fp[best][0] - tip[0], dy = Fp[best][1] - tip[1];
    for (let k = 0; k < n; k++) {
      const d = end === 0 ? s[k] : s[n - 1] - s[k];
      const u = clamp(1 - d / L);
      const w = u * u * (3 - 2 * u);
      out[k][0] += dx * w;
      out[k][1] += dy * w;
    }
  }
  return out;
};

/** 沿折线每隔 70 像素一个白色行车方向箭头（只用在上下行分走段） */
const chevrons = (P: [number, number][], key: string) => {
  const out: React.ReactNode[] = [];
  let acc = 35;
  for (let k = 1; k < P.length; k++) {
    const dx = P[k][0] - P[k - 1][0], dy = P[k][1] - P[k - 1][1];
    const l = Math.hypot(dx, dy);
    if (l < 1e-6) continue;
    acc -= l;
    if (acc <= 0) {
      acc = 70;
      const ux = dx / l, uy = dy / l, x = P[k][0], y = P[k][1];
      out.push(<polyline key={`${key}${k}`} points={`${x - ux * 3 - uy * 2.6},${y - uy * 3 + ux * 2.6} ${x + ux * 1.5},${y + uy * 1.5} ${x - ux * 3 + uy * 2.6},${y - uy * 3 - ux * 2.6}`}
        fill="none" stroke="#fff" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />);
    }
  }
  return out;
};

/** 同一条线两版的差异：A 上每个点离 B 超过 25 米记为独有，值是它到连接点（独有段两头接回共有段的地方）的沿线距离；共有点为 -1。
 *  旧版独有段按这个距离从远到近收回，新版独有段从近到远长出。 */
const uniqMask = (A: [number, number][], B: [number, number][], cumA: Float64Array) => {
  const C = 25, grid = new Map<string, [number, number][]>();
  for (const p of B) {
    const key = `${Math.floor(p[0] / C)},${Math.floor(p[1] / C)}`;
    (grid.get(key) ?? grid.set(key, []).get(key)!).push(p);
  }
  const n = A.length, x = new Float64Array(n).fill(-1);
  const u: boolean[] = A.map((p) => {
    const gx = Math.floor(p[0] / C), gy = Math.floor(p[1] / C);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++)
      for (const q of grid.get(`${gx + dx},${gy + dy}`) ?? []) if ((q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 < C * C) return false;
    return true;
  });
  // 抹平：短于 8 个点（约 50 米）的零碎新增段当共有段，夹在新增段之间的短共有段当新增段
  // （两版挨得近时点会在 25 米上下来回跳，切成几十个碎段分开画，圆头叠在一起像锯齿）
  const smooth = (val: boolean, minLen: number) => {
    for (let k = 0; k < n; ) {
      if (u[k] !== val) { k++; continue; }
      let j = k;
      while (j + 1 < n && u[j + 1] === val) j++;
      const inner = k > 0 && j < n - 1;
      if (j - k + 1 < minLen && (val || inner)) for (let i = k; i <= j; i++) u[i] = !val;
      k = j + 1;
    }
  };
  smooth(false, 8);
  smooth(true, 8);
  let max = 0;
  const runs: { a: number; b: number; max: number }[] = [];
  for (let k = 0; k < n; ) {
    if (!u[k]) { k++; continue; }
    let j = k;
    while (j + 1 < n && u[j + 1]) j++;
    const ends: number[] = [];
    if (k > 0) ends.push(cumA[k]);
    if (j < n - 1) ends.push(cumA[j]);
    if (!ends.length) ends.push(cumA[k], cumA[j]);
    let rm = 0;
    for (let i = k; i <= j; i++) { x[i] = Math.min(...ends.map((e) => Math.abs(cumA[i] - e))); rm = Math.max(rm, x[i]); }
    max = Math.max(max, rm);
    if (j - k >= 2) runs.push({ a: k, b: j, max: rm });
    k = j + 1;
  }
  return { x, max, runs };
};

/** 一串点里连续可见的段，各自成一条折线 */
const visibleRuns = (P: [number, number][], vis: (k: number) => boolean) => {
  const out: [number, number][][] = [];
  let cur: [number, number][] = [];
  for (let k = 0; k < P.length; k++) {
    if (vis(k)) cur.push(P[k]);
    else if (cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
};

/** 数字滚动（审查 UI1-2：参考片换年份、日期时数字约 1 秒滚过去）：变了的位旧字往上滑出、新字从下面滑入，右边的位先动；
 *  没变的位不动。位数不同（如 2026 → 远景）就整串上滑替换。p 是 0→1 的进度。 */
const Roll: React.FC<{ v: string; prev: string; p: number; style: React.CSSProperties }> = ({ v, prev, p, style }) => {
  const cell = (key: React.Key, ch: string, o: string | null, q: number) => (
    <span key={key} style={{ position: 'relative', display: 'inline-block', overflow: 'hidden', verticalAlign: 'bottom' }}>
      <span style={{ visibility: o !== null && q < 1 ? 'hidden' : 'visible' }}>{ch}</span>
      {o !== null && q < 1 && (
        <>
          <span style={{ position: 'absolute', left: 0, top: 0, transform: `translateY(${-q * 100}%)`, opacity: 1 - q }}>{o}</span>
          <span style={{ position: 'absolute', left: 0, top: 0, transform: `translateY(${(1 - q) * 100}%)`, opacity: q }}>{ch}</span>
        </>
      )}
    </span>
  );
  if (p >= 1 || prev === v) return <span style={style}>{v}</span>;
  if ([...prev].length !== [...v].length) return <span style={style}>{cell(0, v, prev, ease(clamp(p * 1.25)))}</span>;
  const a = [...v], b = [...prev], n = a.length;
  return <span style={{ ...style, display: 'inline-flex' }}>{a.map((ch, i) => cell(i, ch, b[i] === ch ? null : b[i], ease(clamp(p * 1.6 - (n - 1 - i) * 0.15))))}</span>;
};

const Panel: React.FC<{ w: number; h: number; cut: number; children: React.ReactNode }> = ({ w, h, cut, children }) => (
  <div style={{ width: w, height: h, background: 'rgba(252,248,240,0.93)', clipPath: `polygon(0 0,100% 0,calc(100% - ${cut}px) 100%,0 100%)`, display: 'flex', alignItems: 'center', paddingLeft: 26, boxSizing: 'border-box', gap: 8 }}>
    {children}
  </div>
);

export type BusProps = { mode: 'full' | 'clip'; probe?: boolean }; // probe：只算镜头并记日志、不画画面（镜头抖动自查用，几分钟跑完整片）
const FOLLOW_MPP = 2.4; // 跟线头时的镜头远近（米/像素）

export const scheduleFor = (mode: BusProps['mode']) =>
  mode === 'clip' ? buildSchedule(CLIP_EVENTS, 0, 60) : buildSchedule(EVENTS, INTRO, TAIL);

// 片尾（现行线网画完以后）：全网 6 秒 → 底图虚化列出数据和文献来源 10 秒 → 远景（规划设想）两段各 8 秒 → 收尾 4 秒
// 远景三段：焦柳东移 9 秒、轨道交通 1 号线 14 秒、湘西州旅游 1 号线 20 秒（含画完拉远）
// 远景三条线的画线时长和公交线同一套规则（轨 1 太快）：有效长度 ÷ 16 米/帧（tools/future_lines.py 写 futlens.json）
const G1 = Math.round(FUTLENS.relocate / SPEED), G2 = Math.round(FUTLENS.metro1 / SPEED), G3 = Math.round(FUTLENS.tour1 / SPEED);
// 远景前先放一张"远景预测"标题（）；每段：镜头移过去 → 画线跟线头 → 终点停 → 拉远看全线
// 远景三段开头镜头移动的帧数也按距离算
const FUTC = CAMHINT_FUTURE;
const MV_R = moveFrames(cityFocus().p, cityFocus().m, FUTC.relocate.a, 3.6);
const MV_M = moveFrames(bbFit(FUTC.relocate.bb).p, bbFit(FUTC.relocate.bb).m, FUTC.metro1.a, 3.6);
const MV_T = moveFrames(bbFit(FUTC.metro1.bb).p, bbFit(FUTC.metro1.bb).m, FUTC.tour1.a, 3.6);
const T_NET = 180, T_CRED = 300, T_TITLE = 120, T_F1 = MV_R + G1 + 30 + 80, T_F2 = MV_M + G2 + 30 + 80, T_F3 = MV_T + G3 + 30 + 150, T_END = 120 + 120 + 210; // 片尾：拉到全网鸟瞰 4 秒、界面淡出后停 4 秒、片尾卡 7 秒
const TAIL = T_NET + T_CRED + T_TITLE + T_F1 + T_F2 + T_F3 + T_END;
const SOURCES: [string, string][] = [
  ['线路与站点', '《吉首市公共交通发展史》资料汇编 · 吉首市公共汽车公司、湘西乾城汽车运输有限公司历年线路公告（澎湃新闻、搜狐、网易等转载）· 高德地图（站点定位）· 8684、票价网历史页面 · 互联网档案馆 Wayback Machine'],
  ['史料', '《湘西土家族苗族自治州志》《吉首市志》《湖南省行政区划大典》·《团结报》《湖南日报》· 红网 · 新湖南 · 华声在线 · 人民日报 · 新华网 · 湖南省交通运输厅 · 湖南省人民政府网 · 湘西州人民政府网 · 吉首新闻网（吉首市融媒体中心）'],
  ['地图', '© OpenStreetMap 贡献者（ODbL）· Geofabrik · Overture Maps Foundation · ESA WorldCover 2021（CC BY 4.0）'],
  ['音乐', ''], // 按这一版实际放到的曲子署名（music.ts 的 musicCredit）
  ['说明', '标"约"的年份为推估，"≤"表示最迟这一年已存在；远景部分为预测线路走向，不代表官方规划'],
];

export const BusDraft: React.FC<BusProps> = ({ mode, probe }) => {
  const f = useCurrentFrame();
  const d = useBusData();
  const events: Ev[] = mode === 'clip' ? CLIP_EVENTS : EVENTS;
  const introEnd = mode === 'clip' ? 0 : INTRO;
  const S = useMemo(() => scheduleFor(mode), [mode]);
  const loggedForQA = useMemo(() => new Set<string>(), [S]);
  const finalAt = mode === 'clip' ? Infinity : S.start[S.start.length - 1] + S.dur[S.dur.length - 1];
  const credAt = finalAt + T_NET, fut0 = credAt + T_CRED, fut1 = fut0 + T_TITLE, fut2 = fut1 + T_F1, fut3 = fut2 + T_F2, endAt = fut3 + T_F3;
  const cur = useMemo(() => (d ? currentIds(d.lines) : []), [d]);
  const curSet = useMemo(() => new Set(mode === 'clip' ? [] : cur), [cur, mode]);
  const badgePlan = useMemo(() => d ? planTerminalBadges(d.lines, mode === 'clip' ? {} : d.st.stations, S, curSet, d.rail.stations)
    : new Map<string, TerminalBadgeSlot>(), [d, S, curSet, mode]);
  // 每个事件画完后的全貌镜头
  const evFit = useMemo(() => {
    if (!d) return [] as Cam[];
    return events.map((e, k) => {
      // 只有新桥通车、不画线的事件：镜头停在桥上
      if (e.bridge && !S.lineOrder[k].length) { const BP = BRIDGE.pts as [number, number][]; const bx = (BP[0][0] + BP[BP.length - 1][0]) / 2, by = (BP[0][1] + BP[BP.length - 1][1]) / 2; return { x: bx - 150 * FOLLOW_MPP, y: by - 20 * FOLLOW_MPP, mpp: FOLLOW_MPP }; }
      if (e.stchg && e.stchg.length) { const c = S.chgCam[k]; return { x: c.p[0] - 100 * c.m, y: c.p[1] + 20 * c.m, mpp: c.m }; } // 站点落在画面 (1060, 560) 附近
      if (e.rail === 'maglev') {
        // 磁浮收尾（审查 RAIL-F5）：全线 6.8 公里在「最远 7 米/像素」下放不进界面安全区，站名会被字幕、徽标栏压住；
        // 改成框住凤凰古城站以外的三个站（凤凰古城站开头已经出现过），四周留 400 米
        const st3 = d.rail.maglev_stops.slice(1).map((ms) => ms.xy as [number, number]);
        const pad = st3.flatMap(([x, y]) => [[x - 400, y - 400], [x + 400, y + 400]] as [number, number][]);
        return fitSafe(pad.length ? pad : (d.rail.maglev as [number, number][]), 3, 6.5);
      }
      if (e.rail && !S.lineOrder[k].length) {
        const [x, y] = d.rail.stations[RAIL_STATION[e.rail]];
        const mpp = e.rail === 'airport' ? 4.5 : 6;
        return { x: x - 150 * mpp, y: y - 20 * mpp, mpp };
      }
      const ids = [...S.lineOrder[k], ...(e.close ?? []), ...(e.rename ?? []), ...(e.fleet ?? [])];
      // 1 路两次单端延长：抵站停留后，沿已开路段回看，近景里仍能读到原线站名。
      if (ids.length === 1 && ids[0] === '北延-1路') return { x: 700, y: 1750, mpp: 3.9 };
      if (ids.length === 1 && ids[0] === '2007-1路') return { x: 1600, y: 3200, mpp: 3.4 };
      return fit(d.lines, ids, 2.2, 7); // 事件结束的全貌镜头最远 7 米/像素（片尾全网鸟瞰另算）
    });
  }, [d, S, events]);
  // 高铁、机场开通后拉远的全景：车站和配套线一起框进来（最远 12 米/像素）
  const railWide = useMemo(() => {
    if (!d) return [] as Cam[];
    return events.map((e, k) => {
      const seq = S.lineOrder[k];
      if (!e.rail || !seq.length) return evFit[k];
      const c = fit(d.lines, seq, 3, 12);
      return c;
    });
  }, [d, S, events, evFit]);
  const camCity = useMemo(() => (d ? fitSafe(cur.flatMap((id) => d.lines[id].pts.filter((_, i) => i % 4 === 0)), 3, 40) : { x: 0, y: 0, mpp: 8 }), [d, cur]);
  // 右上角缩略图（B 版重做，审查 UI4-1； 放开审美）：
  //  · 鱼眼投影：以城区站点中心为圆心，半径 r 压成 R0·(r/R0)^0.55——城区放大、城外压缩，全网装得下又不挤成一团；
  //  · 取景随线网扩张逐事件拉远（临界阻尼弹簧，每帧连续），早年只有 1路时也铺满卡片；
  //  · 画铁路、磁浮，远景段画远景线；当前在画的线加粗带白边；主画面取景框按同一投影画成曲边框。
  const MMW = 300, MMH = 230, MM_PAD = 16;
  const mm = useMemo(() => {
    if (!d) return null;
    const sx: number[] = [], sy: number[] = [];
    for (const id of cur) { const L = d.lines[id]; for (const st of L.stops) { sx.push(L.pts[st.i][0]); sy.push(L.pts[st.i][1]); } }
    sx.sort((a, b) => a - b); sy.sort((a, b) => a - b);
    const c = { x: sx[sx.length >> 1] ?? 0, y: sy[sy.length >> 1] ?? 0 };
    const R0 = 2500, G = 0.55;
    const warp = (p: readonly number[]): [number, number] => {
      const dx = p[0] - c.x, dy = p[1] - c.y, r = Math.hypot(dx, dy);
      if (r < 1e-6) return [0, 0];
      const k = (R0 * Math.pow(r / R0, G)) / r;
      return [dx * k, dy * k];
    };
    const wl = (P: readonly (readonly number[])[], step = 4) => { const out: [number, number][] = []; for (let i = 0; i < P.length; i += step) out.push(warp(P[i])); if ((P.length - 1) % step) out.push(warp(P[P.length - 1])); return out; };
    // 线：先逐点投影（保留原始序号），后面按终局取景比例简化、圆滑
    const raw: Record<string, { p: [number, number][]; o: number[] }> = {};
    for (const id of Object.keys(d.lines)) {
      const P = d.lines[id].pts, out: [number, number][] = [], o: number[] = [];
      for (let i = 0; i < P.length; i += 2) { out.push(warp(P[i])); o.push(i); }
      if ((P.length - 1) % 2) { out.push(warp(P[P.length - 1])); o.push(P.length - 1); }
      raw[id] = { p: out, o };
    }
    const pts: Record<string, [number, number][]> = {};
    for (const id of Object.keys(raw)) pts[id] = raw[id].p;
    const bb = (P: [number, number][]) => { let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity; for (const [x, y] of P) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, x1, y0, y1]; };
    const uni = (a: number[], b: number[]) => [Math.min(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.max(a[3], b[3])];
    const minHalf = R0 * Math.pow(3500 / R0, G); // 最近也要看得到城区方圆约 3.5 公里
    const fitV = (b: number[]) => {
      const cx = (b[0] + b[1]) / 2, cy = (b[2] + b[3]) / 2;
      const sc = Math.max((b[1] - b[0]) / (MMW - 2 * MM_PAD), (b[3] - b[2]) / (MMH - 2 * MM_PAD), (2 * minHalf) / (MMH - 2 * MM_PAD));
      return [cx, cy, Math.log(sc)];
    };
    // 每个事件结束时已经出现过的线（累计，不收缩）
    let acc = [Infinity, -Infinity, Infinity, -Infinity];
    const evV: number[][] = [];
    for (let kk = 0; kk < S.lineOrder.length; kk++) {
      for (const id of S.lineOrder[kk]) if (pts[id]?.length) acc = uni(acc, bb(pts[id]));
      evV.push(isFinite(acc[0]) ? fitV(acc) : fitV([-minHalf, minHalf, -minHalf, minHalf]));
    }
    let full = [Infinity, -Infinity, Infinity, -Infinity];
    for (const id of cur) if (pts[id]?.length) full = uni(full, bb(pts[id]));
    const futL = [d.future.relocate.pts, d.future.metro1.pts, d.future.tour1.pts, d.rail.maglev].map((P) => wl(P as [number, number][], 3));
    let futB = full; for (const P of futL) futB = uni(futB, bb(P));
    const fullV = fitV(full), futV = fitV(futB);
    // 道格拉斯–普克简化（容差 = 终局取景 1.6 像素）+ 两轮 Chaikin 圆滑：山路的小弯在小图里只会显得毛糙
    const tol = 1.6 * Math.exp(fullV[2]);
    const dp = (P: [number, number][], o: number[], tolerance = tol) => {
      const keep = new Uint8Array(P.length); keep[0] = 1; keep[P.length - 1] = 1;
      const st: [number, number][] = [[0, P.length - 1]];
      while (st.length) {
        const [a, b] = st.pop()!;
        const [ax, ay] = P[a], [bx, by] = P[b], L = Math.hypot(bx - ax, by - ay) || 1e-9;
        let mi = -1, md = tolerance;
        for (let i = a + 1; i < b; i++) { const dd = Math.abs((bx - ax) * (ay - P[i][1]) - (ax - P[i][0]) * (by - ay)) / L; if (dd > md) { md = dd; mi = i; } }
        if (mi >= 0) { keep[mi] = 1; st.push([a, mi], [mi, b]); }
      }
      const q: [number, number][] = [], qo: number[] = [];
      for (let i = 0; i < P.length; i++) if (keep[i]) { q.push(P[i]); qo.push(o[i]); }
      return { q, qo };
    };
    const chaikin = (P: [number, number][], o: number[]) => {
      if (P.length < 3) return { q: P, qo: o };
      const q: [number, number][] = [P[0]], qo = [o[0]];
      for (let i = 0; i < P.length - 1; i++) {
        const [ax, ay] = P[i], [bx, by] = P[i + 1];
        if (i > 0) { q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25]); qo.push(o[i] * 0.75 + o[i + 1] * 0.25); }
        if (i < P.length - 2) { q.push([ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75]); qo.push(o[i] * 0.25 + o[i + 1] * 0.75); }
      }
      q.push(P[P.length - 1]); qo.push(o[o.length - 1]);
      return { q, qo };
    };
    const sm: Record<string, { q: [number, number][]; qo: number[] }> = {};
    for (const id of Object.keys(raw)) {
      let r = dp(raw[id].p, raw[id].o);
      r = chaikin(r.q, r.qo); r = chaikin(r.q, r.qo);
      sm[id] = r;
    }
    // 各线分别简化和圆滑后，同一条路也可能画出不同的弧。按原始点号对齐绿轨，
    // 再以小图最近取景的 0.01 像素精度压回折线，避免把每个 6 米采样点都送进 SVG。
    const miniPaths: Record<string, [number, number][]> = {};
    const greenMini = (id: string): [number, number][] => {
      if (miniPaths[id]) return miniPaths[id];
      const { q, qo } = sm[id];
      let j = 0;
      const own = d.lines[id].pts.map((_, i): [number, number] => {
        while (j + 2 < qo.length && qo[j + 1] < i) j++;
        const t = clamp((i - qo[j]) / (qo[j + 1] - qo[j]));
        return [q[j][0] + (q[j + 1][0] - q[j][0]) * t, q[j][1] + (q[j + 1][1] - q[j][1]) * t];
      });
      return miniPaths[id] = alignGreenTrack(d.lines[id], own, greenMini);
    };
    for (const id of Object.keys(raw)) if (d.lines[id].greenTrack?.length) {
      const p = greenMini(id);
      sm[id] = dp(p, p.map((_, i) => i), 0.01 * (2 * minHalf) / (MMH - 2 * MM_PAD));
    }
    const rails = { jiaoliu: wl(d.rail.jiaoliu, 3), hsr: wl(d.rail.hsr, 3), maglev: wl(d.rail.maglev, 3) };
    // 逐帧取景：临界阻尼弹簧追目标（中心、对数缩放），从开题结束那一帧起算，换事件时不跳
    const N = S.total + 2;
    const V = new Float32Array(N * 3);
    const tgt = (ff: number, kk: number) => (ff >= fut0 ? futV : ff >= finalAt ? fullV : evV[kk] ?? fullV);
    let kk = 0;
    let v = (tgt(introEnd, 0) ?? fullV).slice(), vel = [0, 0, 0];
    const w = 0.07;
    for (let ff = 0; ff < N; ff++) {
      while (kk < S.start.length - 1 && ff >= S.start[kk + 1]) kk++;
      if (ff >= introEnd) {
        const t = tgt(ff, kk);
        for (let q = 0; q < 3; q++) { const a = w * w * (t[q] - v[q]) - 2 * w * vel[q]; vel[q] += a; v[q] += vel[q]; }
      }
      V[ff * 3] = v[0]; V[ff * 3 + 1] = v[1]; V[ff * 3 + 2] = v[2];
    }
    return { c, warp, pts, sm, rails, futL, V };
  }, [d, S, cur, introEnd, finalAt, fut0]);
  // 在原线上改：每对新旧版本的差异掩膜和镜头（框住收回段和长出段）
  const morphs = useMemo(() => {
    const out: Record<string, { from: string; nx: Float64Array; nmax: number; ox: Float64Array; omax: number; cam: Cam; run: number[]; nruns: { a: number; b: number; max: number; t0: number; t1: number; sec?: number }[]; oruns: { a: number; b: number; max: number; sec: number }[]; scams: Cam[]; stopShots: Cam[]; stopTravel: number; stopHold: number }> = {};
    if (!d) return out;
    for (const [id, sl] of Object.entries(S.slots)) {
      if (!sl.morph || !d.lines[id] || !d.lines[sl.morph.from]) continue;
      const N = d.lines[id], O = d.lines[sl.morph.from];
      // 和对方版本比时把对方的回程分支也算上（上下行走不同路的线，另一个方向走的路不算改线；和导出的 morph.json 一致）
      const withBr = (L_: typeof N) => (L_.branches ?? []).reduce((acc, b_) => (d.lines[b_] ? acc.concat(d.lines[b_].pts) : acc), L_.pts);
      const a = uniqMask(N.pts, withBr(O), N.cum), b = uniqMask(O.pts, withBr(N), O.cum);
      // 镜头：把改动的点（新版长出段 + 旧版收回段）框进来；没有改动就框整条线
      const pts: [number, number][] = [];
      N.pts.forEach((p, k) => { if (a.x[k] >= 0) pts.push(p); });
      O.pts.forEach((p, k) => { if (b.x[k] >= 0) pts.push(p); });
      const tmp = { ...N, pts: pts.length > 1 ? pts : N.pts };
      // 最长的那段新增段（含 x 最大的点）：生长阶段镜头跟着它的线头走
      let km = -1;
      a.x.forEach((v, kk) => { if (km < 0 || v > a.x[km]) km = kk; });
      const run: number[] = [];
      if (km >= 0 && a.x[km] >= 0) {
        let lo = km, hi = km;
        while (lo > 0 && a.x[lo - 1] >= 0) lo--;
        while (hi < a.x.length - 1 && a.x[hi + 1] >= 0) hi++;
        for (let kk = lo; kk <= hi; kk++) run.push(kk);
      }
      // 新增段按在新线上的先后一段一段长：每段分到的时间按它的长度比例
      const tot = a.runs.reduce((q, r) => q + r.max, 0) || 1;
      let acc = 0;
      const nruns = a.runs.map((r) => { const t0 = acc / tot; acc += r.max; return { ...r, t0, t1: acc / tot, sec: 0 as number }; });
      // 分段改线：新增段、收回段各归到最近的那一段（按段中心），每段一个固定镜头
      const secs = sl.morph.secs ?? [];
      const secOf = (P_: [number, number][], r: { a: number; b: number }) => {
        if (!secs.length) return 0;
        let cx = 0, cy = 0;
        for (let kk = r.a; kk <= r.b; kk++) { cx += P_[kk][0]; cy += P_[kk][1]; }
        cx /= r.b - r.a + 1; cy /= r.b - r.a + 1;
        let bi = 0, bd = Infinity;
        secs.forEach((q, qi) => { const dd = (q.cx - cx) ** 2 + (q.cy - cy) ** 2; if (dd < bd) { bd = dd; bi = qi; } });
        return bi;
      };
      nruns.forEach((r) => { (r as { sec?: number }).sec = secOf(N.pts, r); });
      const oruns = b.runs.map((r) => ({ ...r, sec: secOf(O.pts, r) }));
      const sectionPoints = secs.map((_, qi) => {
        const sp: [number, number][] = [];
        nruns.forEach((r) => { if (r.sec === qi) for (let kk = r.a; kk <= r.b; kk++) sp.push(N.pts[kk]); });
        oruns.forEach((r) => { if (r.sec === qi) for (let kk = r.a; kk <= r.b; kk++) sp.push(O.pts[kk]); });
        return sp.length > 1 ? sp : tmp.pts;
      });
      const cam = fit({ t: tmp } as unknown as Lines, ['t'], 2.2, 5);
      const oldStops = new Set(O.stops.map((st) => st.sid ?? st.name));
      const addedStops = N.stops.filter((st) => a.x[st.i] < 0 && !oldStops.has(st.sid ?? st.name));
      // 改线收尾保留 1 路的吉首大学、22 路的市四中，让字锚靠近当时的站标。
      const stopPoints = addedStops.map((st) => N.pts[st.i]);
      const closingStop = id === '2019-08-1路' ? 'S0295' : id === '2021-10-22路' ? 'S0001' : undefined;
      if (closingStop) {
        const stop = N.stops.find((st) => String(st.sid) === closingStop);
        if (stop) stopPoints.push(N.pts[stop.i]);
      }
      const sections = sectionPoints.length ? sectionPoints.map((points, i) => ({
        points, cam: fit({ t: { ...N, pts: points } } as unknown as Lines, ['t'], 2.2, 5),
        start: secs[i].t0, end: secs[i].t0 + secs[i].gr + secs[i].ga,
      })) : [{ points: tmp.pts, cam, start: 0, end: sl.g }];
      // 新停靠站在增长阶段淡入。选择分段时留出其淡入和至少一秒可读时间。
      const readableFrom = secs.length ? sl.g / 8 : sl.morph.ga ? sl.morph.gr + sl.morph.ga / 8 : 0;
      const shots = planStopShots(sections, sl.ev < 0 ? [] : stopPoints, readableFrom);
      const nextId = S.lineOrder[sl.ev]?.[sl.order + 1];
      const until = nextId ? S.slots[nextId].s0 : S.start[sl.ev] + S.dur[sl.ev];
      const count = shots.extra.length, gap = until - sl.s0 - sl.g;
      // 跨线还要给下一次平移留时间。先分配每站至少一秒停留，再在可用帧数内放缓移动。
      const exit = nextId ? Math.min(36, Math.max(1, gap - count * 31)) : 0;
      const perShot = count ? Math.floor((gap - exit) / count) : 0;
      const stopHold = Math.max(0, Math.min(30, perShot - 1));
      const stopTravel = count ? Math.max(1, Math.min(nextId ? 45 : 30, perShot - stopHold)) : 0;
      out[id] = { from: sl.morph.from, nx: a.x, nmax: a.max, ox: b.x, omax: b.max, cam: shots.cams[0], run, nruns, oruns, scams: shots.cams, stopShots: shots.extra, stopTravel, stopHold };
    }
    return out;
  }, [d, S]);
  // 站名云（开题）：现行线路的全部站名，按所在线路的颜色。B 版美化（ 放开审美权限）：
  // 字号按停靠线路数（换乘大站大），按重要性依次摆放；和已放的字相交就在原位附近螺旋找空位，放不下先缩小、再放不下就略过——整片不叠字。
  // 字号是世界单位（米），镜头缩放时整体等比，所以只要在世界坐标里排一次。
  const cloud = useMemo(() => {
    type C = { n: string; x: number; y: number; c: string; s: number };
    if (!d) return [] as C[];
    const seen = new Map<string, { n: string; x: number; y: number; c: string; lines: Set<string> }>();
    for (const id of cur) {
      const L = d.lines[id];
      for (const st of L.stops) {
        const [x, y] = L.pts[st.i];
        const e = seen.get(st.name);
        if (e) { e.lines.add(L.label); continue; }
        seen.set(st.name, { n: st.name, x, y, c: L.kind === 'zx' ? '#1fa64e' : L.color, lines: new Set([L.label]) });
      }
    }
    const hash = (t: string) => { let h = 7; for (const ch of t) h = (h * 31 + ch.charCodeAt(0)) % 9973; return h / 9973; };
    const items = [...seen.values()].map((e) => ({ ...e, w: Math.min(3, Math.log2(1 + e.lines.size)) + 0.35 * hash(e.n) }));
    items.sort((a, b) => b.w - a.w || a.n.localeCompare(b.n));
    const placed: { x0: number; x1: number; y0: number; y1: number }[] = [];
    const out: C[] = [];
    for (const e of items) {
      let s = 24 + 14 * e.w;
      let done = false;
      for (let shrink = 0; shrink < 3 && !done; shrink++, s *= 0.82) {
        const fsW = s * 4.2, w = [...e.n].length * fsW * 1.02 + fsW * 0.3, h = fsW * 1.18;
        for (const r of [0, 0.35, 0.7, 1.1, 1.6, 2.2]) {
          for (let a = 0; a < (r === 0 ? 1 : 12) && !done; a++) {
            const th = (a / 12) * Math.PI * 2 + hash(e.n) * 6.283;
            const cx = e.x + Math.cos(th) * r * w * 0.55, cy = e.y + Math.sin(th) * r * h * 1.6;
            const b = { x0: cx - w / 2, x1: cx + w / 2, y0: cy - h / 2, y1: cy + h / 2 };
            if (placed.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0)) continue;
            placed.push(b); out.push({ n: e.n, x: cx, y: cy, c: e.c, s }); done = true;
          }
          if (done) break;
        }
      }
    }
    return out;
  }, [d, cur]);

  // ---------- 渲染时补站用的静态网格：所有线路中心线点（世界坐标，50 米一格） ----------
  const lineGrid = useMemo(() => {
    const g = new Map<string, [string, number][]>();
    if (!d) return g;
    for (const [id, L] of Object.entries(d.lines)) {
      if (L.parent || L.label.startsWith('K') || ['22', '机场', '花垣'].includes(L.label)) continue; // 跳站线：K 线、22 路、走高速的机场线
      L.pts.forEach((p, k) => {
        if (k % 2) return;
        const key = `${Math.floor(p[0] / 50)},${Math.floor(p[1] / 50)}`;
        (g.get(key) ?? g.set(key, []).get(key)!).push([id, k]);
      });
    }
    return g;
  }, [d]);

  const futT = useMemo(() => {
    if (!d) return null;
    const mk = (pts: [number, number][], stops: { i: number }[]) => {
      const n = pts.length, cum = new Float64Array(n), tc = new Float64Array(n);
      for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]);
      const sc = stops.map((st) => cum[st.i]);
      for (let k = 1; k < n; k++) {
        let ds = Infinity;
        for (const c of sc) ds = Math.min(ds, Math.abs(cum[k] - c));
        tc[k] = tc[k - 1] + (cum[k] - cum[k - 1]) / (1 + 3 * Math.max(0, Math.min(1, (ds - 400) / 800)));
      }
      return tc;
    };
    const FU_ = d.future;
    // 凤凰磁浮：从凤凰古城站那头往另一头画（和公交线同一套速度规则）
    const R0 = d.rail.maglev, [sx0, sy0] = d.rail.stations[RAIL_STATION.maglev];
    let si0 = 0, bd0 = Infinity;
    R0.forEach((q, i) => { const dd = (q[0] - sx0) ** 2 + (q[1] - sy0) ** 2; if (dd < bd0) { bd0 = dd; si0 = i; } });
    const MP = (si0 < R0.length / 2 ? R0 : [...R0].reverse()) as [number, number][];
    const near = (q: [number, number]) => { let bi = 0, bd = Infinity; MP.forEach((r, i) => { const dd = (r[0] - q[0]) ** 2 + (r[1] - q[1]) ** 2; if (dd < bd) { bd = dd; bi = i; } }); return bi; };
    const mstops = d.rail.maglev_stops.map((ms) => ({ i: near(ms.xy as [number, number]) }));
    const mcum = new Float64Array(MP.length);
    for (let k = 1; k < MP.length; k++) mcum[k] = mcum[k - 1] + Math.hypot(MP[k][0] - MP[k - 1][0], MP[k][1] - MP[k - 1][1]);
    const plen = (P_: [number, number][]) => { let a = 0; for (let q = 1; q < P_.length; q++) a += Math.hypot(P_[q][0] - P_[q - 1][0], P_[q][1] - P_[q - 1][1]); return a / 1000; };
    return { rel: mk(FU_.relocate.pts, FU_.relocate.stops), met: mk(FU_.metro1.pts, FU_.metro1.stops), tour: mk(FU_.tour1.pts, FU_.tour1.stops),
      mag: mk(MP, mstops), magPts: MP, magStops: mstops, magCum: mcum, metKm: plen(FU_.metro1.pts), tourKm: plen(FU_.tour1.pts) };
  }, [d]);
  // 版本 B：每个站的改名、挪位、撤站在哪一帧生效（站点变动事件里放动画的按动画开始帧；当时画面上看不到的在那一年开头静默生效）
  const stT = useMemo(() => {
    const m = new Map<string, { ren: number[]; mov: number[]; rm: number }>();
    if (!d || mode === 'clip' || !Object.keys(d.st.stations).length) return m;
    const yr = (s_: string) => { const q = /(19|20)\d\d/.exec(s_); return q ? +q[0] : 2026; };
    const yrs = EVENTS_BASE.map((e) => yr(e.date));
    const firstOf = (kb: number) => { const i = events.findIndex((e) => e.base === kb); return i >= 0 ? S.start[i] : finalAt; };
    for (const c of d.st.changes) {
      let fr = S.chgAt[c.id];
      if (fr === undefined) { let kb = yrs.findIndex((y) => y >= c.y); if (kb < 0) kb = EVENTS_BASE.length; fr = firstOf(kb); }
      const e = m.get(c.k) ?? { ren: [], mov: [], rm: Infinity };
      if (c.t === 'rename') {
        e.ren.push(fr);
        if (d.st.stations[c.k]?.siteAtRename?.includes(c.y)) {
          const shot = events.findIndex((ev) => ev.stchg?.some((it) => it.id === c.id));
          e.mov.push(shot >= 0 ? S.start[shot] : fr);
        }
      } else if (c.t === 'move') e.mov.push(fr); else e.rm = fr;
      m.set(c.k, e);
    }
    for (const e of m.values()) { e.ren.sort((a, b) => a - b); e.mov.sort((a, b) => a - b); }
    return m;
  }, [d, S, events, mode, finalAt]);
  const stationLabelPlan = useMemo(() => {
    if (!d) return null;
    const symbols = (Object.keys(RAIL_STATION) as (keyof typeof RAIL_STATION)[]).map(kind => {
      const [x, y] = d.rail.stations[RAIL_STATION[kind]];
      return railMarkerLayout(kind, x / LABEL_MPP, -y / LABEL_MPP, LABEL_MPP).box;
    });
    for (const slot of new Set(badgePlan.values())) {
      const [x0, y0, x1, y1] = slot.worldBox;
      symbols.push([x0 / LABEL_MPP, -y1 / LABEL_MPP, x1 / LABEL_MPP, -y0 / LABEL_MPP]);
    }
    return planStationLabels(d.lines, d.st.stations, symbols);
  }, [d, badgePlan]);
  if (!d) return <AbsoluteFill style={{ background: PAPER }} />;
  const { lines } = d;

  // ---------- 远景（ 给的方案，预测线路走向）：future.json ----------
  const FU = d.future;
  const fitPts = (pts: [number, number][], maxMpp = 30): Cam => {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const mpp = Math.min(maxMpp, Math.max(3, (x1 - x0) / 1250, (y1 - y0) / 760));
    return { x: (x0 + x1) / 2 - 150 * mpp, y: (y0 + y1) / 2 - 20 * mpp, mpp };
  };
  // 沿一条远景线画到 u（0..1）时线头的位置，前后取平均让镜头平稳
  const tipOf = (pts: [number, number][], u: number): [number, number] => {
    const k = Math.max(0, Math.min(pts.length - 1, u * (pts.length - 1)));
    const i = Math.floor(k), t = k - i, j = Math.min(i + 1, pts.length - 1);
    return [pts[i][0] + (pts[j][0] - pts[i][0]) * t, pts[i][1] + (pts[j][1] - pts[i][1]) * t];
  };
  const followFut = (pts: [number, number][], uf: (ff: number) => number, ff: number, mpp: number): Cam => {
    let x = 0, y = 0, n = 0;
    for (let o = -36; o <= 36; o += 6) { const p = tipOf(pts, uf(ff + o)); x += p[0]; y += p[1]; n++; }
    return { x: x / n - 150 * mpp, y: y / n - 20 * mpp, mpp };
  };
  // 三段的画线进度
  // 画到第几帧 → 画到线上的比例：按有效长度换算（没站的路段走得快，和公交线 t2d 一样）
  const progU = (tc: Float64Array, u: number) => {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    const n = tc.length, T = u * tc[n - 1];
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (tc[m] < T) lo = m; else hi = m; }
    return (lo + (T - tc[lo]) / Math.max(tc[hi] - tc[lo], 1e-9)) / (n - 1);
  };
  const uRel = (ff: number) => progU(futT!.rel, clamp((ff - fut1 - MV_R) / G1));
  const uMet = (ff: number) => progU(futT!.met, clamp((ff - fut2 - MV_M) / G2));
  const uTour = (ff: number) => progU(futT!.tour, clamp((ff - fut3 - MV_T) / G3));

  // ---------- 镜头：画线时跟着线头走，画完拉远看全貌 ----------
  const tipAt = (id: string, ff: number): [number, number] => {
    const L = lines[id], sl = S.slots[id];
    const t = Math.max(sl.s0, Math.min(sl.s0 + sl.g, ff));
    const target = t2d(L, (t - sl.s0) / sl.g) * L.len;
    let lo = 0, hi = L.pts.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.cum[m] < target) lo = m; else hi = m; }
    const u = (target - L.cum[lo]) / Math.max(L.cum[hi] - L.cum[lo], 1e-6);
    return [L.pts[lo][0] + (L.pts[hi][0] - L.pts[lo][0]) * u, L.pts[lo][1] + (L.pts[hi][1] - L.pts[lo][1]) * u];
  };
  const follow = (id: string, ff: number): Cam => {
    // 矮寨中学上山 3.39 公里处，两条旅游线在连续回头弯间快速折返。
    // 保持原来的前后 1.2 秒取景窗口，只在这里逐渐补齐四帧之间的线头样本。
    let fill = 0;
    if (id === '现行-旅游专线18路' || id === '现行-专线1路旅游专线') {
      const L = lines[id], sl = S.slots[id], school = L.stops.find(st => String(st.sid) === 'S0267');
      if (school) {
        const along = t2d(L, (ff - sl.s0) / sl.g) * L.len - L.cum[school.i];
        const u = clamp((960 - Math.abs(along - 3392)) / 480);
        fill = u * u * (3 - 2 * u);
      }
    }
    let x = 0, y = 0, totalWeight = 0;
    for (let o = -36; o <= 36; o += fill > 0 ? 1 : 4) {
      const p = tipAt(id, ff + o), weight = o % 4 === 0 ? 1 : fill;
      x += p[0] * weight; y += p[1] * weight; totalWeight += weight;
    }
    return { x: x / totalWeight - 150 * FOLLOW_MPP, y: y / totalWeight - 20 * FOLLOW_MPP, mpp: FOLLOW_MPP };
  };
  // 改线的镜头：收回阶段框住改动处（最远拉到 6 米/像素）；生长阶段跟着最长那段新增段的线头走（和新开线一样放大）
  // 改线镜头（3:15 左右 3路改线镜头抖动，这个毛病一定要改掉）：
  // 不再追着正在变化的那一段跑，整段改线期间固定框住新旧两版变化的范围
  const morphCam = (id: string, ff: number): Cam => {
    const mo = morphs[id];
    if (!mo) return follow(id, ff);
    const sl = S.slots[id], secs = sl.morph?.secs;
    if (!secs || !secs.length) return mo.cam;
    // 分段改线：每段一个固定镜头，段与段之间缓动过去（不追线头，不晃）
    const t = ff - sl.s0;
    if (id === '2021-12-01-8' && secs.length > 1 && t < secs[1].t0) {
      // 新段两头同时向中间长。北端市公共汽车公司比南端金坪家园早一帧弹出；
      // 北端最后一站湘林车队先到，随后看南端沿途各站，最后看两头会合的中段。
      const north = { x: 3250, y: 4600, mpp: 2.8 };
      const south = { x: -990, y: -2600, mpp: 3.2 };
      const middle = { x: 1030, y: 60, mpp: 3.8 };
      const pan = (a: Cam, b: Cam, start: number, end: number) => {
        const u = ceas(clamp((t - start) / (end - start)));
        return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, mpp: a.mpp + (b.mpp - a.mpp) * u };
      };
      if (t <= 196) return north;
      if (t < 290) return pan(north, south, 196, 290);
      if (t <= 342) return south;
      if (t < 416) return pan(south, middle, 342, 416);
      const grown = secs[0].t0 + secs[0].gr + secs[0].ga;
      if (t <= grown) return middle;
      return pan(middle, mo.scams[1], grown, secs[1].t0);
    }
    let k = 0;
    while (k < secs.length - 1 && t >= secs[k + 1].t0 - secs[k + 1].mv) k++;
    if (k > 0 && t < secs[k].t0) return lerpCam(mo.scams[k - 1], mo.scams[k], ceas(clamp((t - (secs[k].t0 - secs[k].mv)) / Math.max(secs[k].mv, 1))));
    return mo.scams[k];
  };
  const camOf = (id: string, ff: number) => (morphs[id] ? morphCam(id, ff) : follow(id, ff));
  const startCam = (k: number): Cam => {
    const seq = S.lineOrder[k];
    return seq.length ? camOf(seq[0], S.slots[seq[0]].s0) : evFit[k];
  };
  const railCam = (rl: 'jiaoliu' | 'hsr' | 'airport' | 'maglev', mpp: number): Cam => {
    const [x, y] = d.rail.stations[RAIL_STATION[rl]];
    return { x: x - 150 * mpp, y: y - 20 * mpp, mpp };
  };
  // 磁浮画到的比例（和公交线一样：有效长度 ÷ 16 米/帧，离站远的地方快）
  const magP = (ff: number) => progU(futT!.mag, clamp((ff - (S.railAt.maglev ?? 0) - 20) / MAG_G));
  // 磁浮线头（审查 RAIL-F1）：rail.json 的磁浮折线点距 10–477 米不等，按点序号取整会停住再跳一大截、镜头每 6 帧顿一下；改成段内插值
  const magTip = (ff: number) => {
    const MP = futT!.magPts, MC = futT!.magCum, n = MP.length, kf = magP(ff) * (n - 1);
    const i = Math.max(0, Math.min(Math.floor(kf), n - 2)), t = Math.max(0, Math.min(1, kf - i));
    return { i, p: [MP[i][0] + (MP[i + 1][0] - MP[i][0]) * t, MP[i][1] + (MP[i + 1][1] - MP[i][1]) * t] as [number, number], s: MC[i] + (MC[i + 1] - MC[i]) * t };
  };
  // 磁浮镜头：和公交线一样跟线头，前后 ±36 帧取平均
  const maglevCam = (ff: number): Cam => {
    let ax = 0, ay = 0, c = 0;
    for (let o = -36; o <= 36; o += 6) { const q = magTip(ff + o).p; ax += q[0]; ay += q[1]; c++; }
    return { x: ax / c - 150 * FOLLOW_MPP, y: ay / c - 20 * FOLLOW_MPP, mpp: FOLLOW_MPP };
  };
  const evCam = (k: number, ff: number): Cam => {
    const seq = S.lineOrder[k];
    const prevLast = k > 0 ? S.lineOrder[k - 1].at(-1) : undefined;
    const prevShots = prevLast ? morphs[prevLast]?.stopShots : undefined;
    const prevEnd = k === 0 ? (mode === 'clip' ? startCam(0) : camCity)
      : (prevShots && prevShots.length > 1 ? prevShots[prevShots.length - 1] : evFit[k - 1]);
    // 新桥开通（）：镜头先到桥，桥长出来、停一下，再去第一段改线
    if (events[k].bridge && seq.length && ff < S.slots[seq[0]].s0) {
      const BP = BRIDGE.pts as [number, number][];
      const bc = { x: (BP[0][0] + BP[BP.length - 1][0]) / 2 - 150 * FOLLOW_MPP, y: (BP[0][1] + BP[BP.length - 1][1]) / 2 - 20 * FOLLOW_MPP, mpp: FOLLOW_MPP };
      const s0 = S.slots[seq[0]].s0;
      const mvb = S.evMove[k];
      if (ff < S.start[k] + mvb + 90) return lerpCam(prevEnd, bc, ceas(clamp((ff - S.start[k]) / mvb)));
      return lerpCam(bc, startCam(k), ceas(clamp((ff - S.start[k] - mvb - 90) / Math.max(s0 - S.start[k] - mvb - 90, 1))));
    }
    const rl = events[k].rail;
    if (rl && (!seq.length || ff < S.slots[seq[0]].s0)) {
      // 先推到车站（机场）跟前，车站开通后随线路往两头延伸拉远；有配套公交线的，放完再移到第一条线的起点
      const near = railCam(rl, 3.2), far = railCam(rl, rl === 'airport' ? 4.5 : rl === 'maglev' ? 4 : 6); //  嫌拉得太远：最远 6 米/像素
      const t0 = S.railAt[rl], tEnd = t0 + 20 + (rl === 'maglev' ? MAG_G : RAIL_GROW);
      if (ff < t0 + 20) return lerpCam(prevEnd, rl === 'maglev' ? maglevCam(t0 + 20) : near, ceas(clamp((ff - S.start[k]) / (t0 + 20 - S.start[k]))));
      if (rl === 'maglev') {
        // 磁浮（另外三个站没进镜头）：镜头跟着线头走到终点，停一下再收到全线
        if (ff < tEnd + DWELL) return maglevCam(Math.min(ff, tEnd));
        return lerpCam(maglevCam(tEnd), evFit[k], ceas(clamp((ff - tEnd - DWELL) / (S.start[k] + S.dur[k] - tEnd - DWELL - 10))));
      }
      if (ff < tEnd || !seq.length) return lerpCam(near, far, ceas(clamp((ff - t0 - 20) / RAIL_GROW)));
      // 开通效果放完直接平滑推到第一条配套线的线头（机场已经在画面里，不要再切全局）
      return lerpCam(far, startCam(k), ceas(clamp((ff - tEnd) / (S.slots[seq[0]].s0 - tEnd))));
    }
    if (!seq.length) return lerpCam(prevEnd, evFit[k], ceas(clamp((ff - S.start[k]) / (S.evMove[k] + 8))));
    const first = S.slots[seq[0]];
    if (ff < first.s0) return lerpCam(prevEnd, startCam(k), ceas(clamp((ff - S.start[k]) / (first.s0 - S.start[k]))));
    for (let i = 0; i < seq.length; i++) {
      const sl = S.slots[seq[i]], end = sl.s0 + sl.g;
      if (ff <= end) return camOf(seq[i], ff);
      const next = seq[i + 1], until = next ? S.slots[next].s0 : S.start[k] + S.dur[k];
      const shots = morphs[seq[i]]?.stopShots;
      if (shots?.length && ff < until) {
        // 在既有停留中去共用段看新增站。末项的镜头直接作为下一事件的起始位置。
        const { stopHold: hold, stopTravel: travel } = morphs[seq[i]];
        let at = end, from = camOf(seq[i], end);
        const schoolThenGovernment = seq[i] === '2021-10-22路' && shots.length === 2;
        for (const [index, shot] of shots.entries()) {
          // 市四中先作短停，腾出时间平移到州政府，再平滑接到 23 路开画。
          const moveFrames = schoolThenGovernment && index === 1 ? 30 : travel;
          const holdFrames = schoolThenGovernment && index === 0 ? 10 : hold;
          if (ff < at + moveFrames) return lerpCam(from, shot, ceas(clamp((ff - at) / moveFrames)));
          at += moveFrames + holdFrames;
          if (ff < at) return shot;
          from = shot;
        }
        if (!next && shots.length > 1) return from;
        const dest = next ? camOf(next, until) : evFit[k];
        return lerpCam(from, dest, ceas(clamp((ff - at) / Math.max(1, until - at))));
      }
      if (i < seq.length - 1 && ff < S.slots[seq[i + 1]].s0)
        return lerpCam(camOf(seq[i], end), camOf(seq[i + 1], S.slots[seq[i + 1]].s0), ceas(clamp((ff - end - DWELL) / Math.max(S.slots[seq[i + 1]].s0 - end - DWELL, 1))));
    }
    const last = S.slots[seq[seq.length - 1]];
    const lastId = seq[seq.length - 1];
    return lerpCam(camOf(lastId, last.s0 + last.g), evFit[k], ceas(clamp((ff - last.s0 - last.g - DWELL) / 70)));
  };
  let k = 0;
  while (k < S.start.length - 1 && f >= S.start[k + 1]) k++;
  // ---------- 版本 B：站点按时间线变（开头用老站名，随着时间线一点点变；变动时镜头去到站点位置放动画）----------
  const STY = d.st.stations, HB = mode !== 'clip' && Object.keys(STY).length > 0;
  const inEv = f >= introEnd && f < finalAt;
  const fS = f < introEnd ? Infinity : f; // 开题放的是现行线网：站点状态按全部变动完成以后
  // 站名：已经发生了几次改名；动画第 16–38 帧旧名换新名
  const stNameF = (sid: string): { name: string; prev?: string; u: number } | null => {
    const sy = HB ? STY[sid] : undefined;
    if (!sy) return null;
    const ren = stT.get(sid)?.ren ?? [];
    let i = 0;
    while (i < ren.length && fS >= ren[i]) i++;
    const idx = Math.min(i, sy.n.length - 1);
    if (i > 0 && idx > 0) { const u = clamp((fS - ren[i - 1] - 16) / 22); if (u < 1) return { name: sy.n[idx][0], prev: sy.n[idx - 1][0], u }; }
    return { name: sy.n[idx][0], u: 1 };
  };
  // 站位：挪位动画第 16–46 帧滑到新位置
  const stPosF = (sid: string): [number, number] | null => {
    const sy = HB ? STY[sid] : undefined;
    if (!sy || !sy.p.length) return null;
    const mov = stT.get(sid)?.mov ?? [];
    let i = 0;
    while (i < mov.length && fS >= mov[i]) i++;
    const idx = Math.min(i, sy.p.length - 1), q = sy.p[idx];
    if (i > 0 && idx > 0 && !sy.siteAtRename?.includes(q[2])) {
      const u = ease(clamp((fS - mov[i - 1] - 16) / 30));
      if (u < 1) {
        const path = sy.movePaths?.[idx - 1];
        const j = path?.findIndex((point, n) => n > 0 && point[2] >= u) ?? -1;
        const a = path && j > 0 ? path[j - 1] : sy.p[idx - 1], b = path && j > 0 ? path[j] : q;
        const t = path && j > 0 ? (u - a[2]) / Math.max(1e-9, b[2] - a[2]) : u;
        return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      }
    }
    return [q[0], q[1]];
  };
  // 撤站：动画第 14–30 帧打叉，30–50 帧站点缩没
  const liveAt = (sid: string) => { if (!HB || !STY[sid]) return 1; const rm = stT.get(sid)?.rm ?? Infinity; return 1 - clamp((fS - rm - 30) / 20); };
  // 当前的站点变动事件里正在放（或放过）动画的站：sid → (变动, 动画进行到第几帧)
  const chgEv = inEv ? events[k].stchg : undefined;
  const chgOn = new Map<string, { it: StItem; t: number }>();
  if (HB && chgEv) for (const it of chgEv) { const t0 = S.chgAt[it.id]; if (t0 !== undefined && f >= t0 - 12) chgOn.set(it.k, { it, t: f - t0 }); }
  let cam: Cam;
  const center = { x: camCity.x + 150 * camCity.mpp, y: camCity.y + 20 * camCity.mpp };
  if (f < introEnd) {
    // 站名云从站点最密的地方（站点坐标中位数）推近开始
    const xs = cloud.map((c) => c.x).sort((a, b) => a - b), ys = cloud.map((c) => c.y).sort((a, b) => a - b);
    const start: Cam = { x: xs[xs.length >> 1] ?? center.x, y: ys[ys.length >> 1] ?? center.y, mpp: 1.1 };
    cam = lerpCam(start, camCity, ceas(clamp(f / 125)));
  } else if (f < finalAt) {
    cam = evCam(k, f);
  } else if (f < fut1) {
    cam = lerpCam(evFit[evFit.length - 1], camCity, ceas(clamp((f - finalAt) / 90)));
  } else if (f < fut2) {
    // 焦柳东移按顺序画（不能直接展示）：周家寨起，镜头跟线头经吉首东站到湘泉，停一下再拉远
    const fol = followFut(FU.relocate.pts, uRel, f, 3.6), all = fitPts(FU.relocate.pts, 14);
    cam = f < fut1 + MV_R + G1 + 30 ? lerpCam(camCity, fol, ceas(clamp((f - fut1) / MV_R))) : lerpCam(fol, all, ceas(clamp((f - fut1 - MV_R - G1 - 30) / 60)));
  } else if (f < fut3) {
    const c0 = fitPts(FU.relocate.pts, 14), fol = followFut(FU.metro1.pts, uMet, f, 3.6), all = fitPts(FU.metro1.pts, 14);
    cam = f < fut2 + MV_M + G2 ? lerpCam(c0, fol, ceas(clamp((f - fut2) / MV_M))) : lerpCam(fol, all, ceas(clamp((f - fut2 - MV_M - G2 - 30) / 60)));
  } else {
    const c0 = fitPts(FU.metro1.pts, 14), fol = followFut(FU.tour1.pts, uTour, f, 3.6), all = fitPts(FU.tour1.pts.concat(d.rail.maglev), 30);
    cam = f < fut3 + MV_T + G3 ? lerpCam(c0, fol, ceas(clamp((f - fut3) / MV_T))) : lerpCam(fol, all, ceas(clamp((f - fut3 - MV_T - G3 - 30) / 90)));
    // 片尾（结束太生硬，参考片是拉到全网鸟瞰、界面淡出、再出片尾卡）：拉远到公交全网 + 远景线全貌
    if (f >= endAt) {
      const pts: [number, number][] = [];
      for (const id of cur) { const P_ = lines[id]?.pts; if (P_) for (let q = 0; q < P_.length; q += 12) pts.push(P_[q]); }
      for (const P_ of [FU.relocate.pts, FU.metro1.pts, FU.tour1.pts, d.rail.maglev]) for (let q = 0; q < P_.length; q += 6) pts.push(P_[q] as [number, number]);
      // 片尾界面已淡出，不用给左侧面板让位：居中取景，并且整个画面不超出 region 底图（审查 MAP-F2：以前左边露出 85 像素空白）
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const [x, y] of pts) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
      const wb = d.wide, span = wb.tile * wb.mpp, rx0 = wb.x0, rx1 = wb.x0 + wb.cols * span, ry1 = wb.y1, ry0 = wb.y1 - wb.rows * span;
      const m = Math.min(Math.max((x1 - x0) / 1760, (y1 - y0) / 960), (rx1 - rx0) / W, (ry1 - ry0) / H);
      const ex = Math.max(rx0 + (W / 2) * m, Math.min(rx1 - (W / 2) * m, (x0 + x1) / 2)), ey = Math.max(ry0 + (H / 2) * m, Math.min(ry1 - (H / 2) * m, (y0 + y1) / 2));
      cam = lerpCam(cam, { x: ex, y: ey, mpp: m }, ceas(clamp((f - endAt) / 120)));
    }
  }

  // 镜头自查（镜头抖动一定要修好）：每帧记镜头位置，渲完用 tools/qa_camera.py 算加速度找抖动
  if (mode !== 'clip') console.warn(`QA cam ${f} ${cam.x.toFixed(1)} ${cam.y.toFixed(1)} ${cam.mpp.toFixed(4)}`);
  if (probe) return <AbsoluteFill style={{ background: PAPER }} />;
  // 改编号前后的显示：ALIAS 里的线在改编事件之前用旧颜色、旧编号，改编时 30 帧内换过来
  const disp = (id: string) => {
    const L = lines[id], own = L.kind === 'zx' ? '#1fa64e' : L.color, a = ALIAS[id], t0 = S.renameAt[id];
    if (!a || mode === 'clip') return { color: own, label: L.label };
    const u = t0 === undefined ? 0 : clamp((f - t0) / 30);
    return { color: mix(a.color, own, u), label: u < 0.5 ? a.label : L.label };
  };

  // ---------- 线路状态 ----------
  const ids = Object.keys(lines);
  const ST: Record<string, LS> = {};
  for (const id of ids) {
    const par = lines[id].parent ?? id;
    const s = stateOf(par, f, S, curSet.has(par), introEnd, finalAt, k);
    // 画线进度按有效长度换成距离比例：没站的路段线头走得快
    if (s && S.slots[par] && !S.slots[par].morph && f >= introEnd && f < finalAt) s.reveal = t2d(lines[par], s.reveal);
    if (s) ST[id] = s;
  }
  // 改编号事件里被改的那条线算当前焦点（不灰）
  for (const id of (f >= introEnd && f < finalAt ? [...(events[k].rename ?? []), ...(events[k].fleet ?? [])] : [])) if (ST[id]) ST[id] = { ...ST[id], focus: true };
  const Wt: Record<string, number> = {};
  for (const [id, s] of Object.entries(ST)) Wt[id] = s.w;

  // 镜头拉远时线宽和车道间距一起收窄（推近 ≤3 米/像素时是满宽）
  const zk = Math.max(0.12, Math.min(1, 3.2 / cam.mpp));
  const lw = Math.max(1.3, LW * zk);
  const labelObstacles = createLabelObstacles([-260, -260, W + 260, H + 260]);
  const markLine = (points: [number, number][], width: number, opacity = 1) => {
    if (cam.mpp < 6.5) labelObstacles.addPath(points, width, opacity);
  };
  const markedPath = (points: [number, number][], width: number, opacity = 1) => {
    markLine(points, width, opacity);
    return pathD(points);
  };
  // 只借同路段的屏幕坐标。参照专线可能还没开通，开停、线头、站点仍由正在画的真实线路决定。
  const pathCache = (weights: Record<string, number>) => {
    const cache: Record<string, [number, number][]> = {};
    const get = (id: string): [number, number][] => {
      if (cache[id]) return cache[id];
      const L = lines[id];
      const own = screenLine(lines, id, weights, cam, SP * zk);
      const connected = L.parent ? yFork(own, get(L.parent)) : own;
      return cache[id] = alignGreenTrack(L, connected, get);
    };
    return get;
  };
  const basePath = pathCache(Wt);
  const stationEntrance = terminalApproach(lines, Wt, basePath,
    ([x, y]) => [(x - cam.x) / cam.mpp + W / 2, (cam.y - y) / cam.mpp + H / 2], SP * zk);
  const getPath = (id: string) => stationEntrance.paths[id] ?? basePath(id);
  const drawn: Record<string, [number, number][]> = {};
  const visRange: Record<string, [number, number]> = {};
  const layers: React.ReactNode[][] = [[], [], []]; // 停运、运营、当前正在画的线
  const arrows: React.ReactNode[][] = [[], [], []];
  const drawLayer: Record<string, number> = {};
  // sid：同一个站（导出时按同路同站归并，见 export_video_data.py）；s0：所在线路开始画的帧（判断谁是最新的）
  type SP = { name: string; x: number; y: number; id: string; color: string; focus: boolean; nx: number; ny: number; pop: number; sid: string; s0: number; P: [number, number][]; i: number; laneI?: number; ax?: number; ay?: number; slide?: number };
  const stopPts: SP[] = [];
  // 迁过的站按当前站址在各线中线上连续投影；同一投影用于线头到站、车道位置及胶囊。
  const movedOnLine = new Map<string, { i: number; t: number; distance: number }>();
  const movedAt = (id: string, st: { sid?: string | number; name: string; i: number }, target?: [number, number]) => {
    const sid = String(st.sid ?? st.name);
    if (!HB || (STY[sid]?.p.length ?? 0) < 2) return;
    const key = id + '/' + sid + '/' + st.i + (target ? '/' + target.join(',') : '');
    const cached = movedOnLine.get(key);
    if (cached) return cached;
    const [x, y] = target ?? stPosF(sid)!;
    const { pts, stops } = lines[id];
    let first = Math.max(0, st.i - 150), last = Math.min(pts.length - 2, st.i + 150);
    // 在线路原始前后站之间投影。折返两次走过同一处时，站标按站序跟正确方向的线头出现。
    for (const other of stops) {
      if (other.implied) continue;
      if (other.i < st.i) first = Math.max(first, other.i);
      if (other.i > st.i) last = Math.min(last, other.i - 1);
    }
    let best = { i: 0, t: 0, distance: Infinity };
    for (let i = first; i <= last; ++i) {
      const a = pts[i], b = pts[i + 1], dx = b[0] - a[0], dy = b[1] - a[1];
      const t = clamp(((x - a[0]) * dx + (y - a[1]) * dy) / Math.max(dx * dx + dy * dy, 1e-9));
      const distance = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
      if (distance < best.distance) best = { i, t, distance };
    }
    movedOnLine.set(key, best);
    return best;
  };
  // 站名只写正在画的这条线的站（同一事件里先画完的线退出焦点，审查 UI2-1）
  // 同一事件内，新增站的补镜仍属于这一条线，直到看完才淡出焦点。
  const focusTail = (id: string) => {
    const mo = morphs[id];
    return mo ? Math.max(DWELL + 30, mo.stopShots.length * (mo.stopTravel + mo.stopHold)) : DWELL + 30;
  };
  const curLine = (id: string) => {
    const parent = lines[id].parent ?? id, sl = S.slots[parent];
    return !(sl && sl.ev === k && sl.order < S.lineOrder[k].length - 1 && f > sl.s0 + sl.g + focusTail(parent));
  };
  const order = ids.filter((id) => ST[id]).sort((a, b) => Number(ST[a].focus) - Number(ST[b].focus));
  let km = 0;
  const labels = new Map<string, string>();
  const labelKm = new Map<string, number>(); // 徽标下面的线路里程（公里，画线时随线头增长）
  for (const id of order) {
    const L = lines[id];
    const s = ST[id];
    const P = getPath(id);
    const n = P.length;
    let lo = 0, hi = (n - 1) * s.reveal;
    if (L.parent) {
      const Lp = lines[L.parent];
      if (L.fork === undefined || L.merge === undefined) continue;
      const fa = Math.min(L.fork, L.merge), fb = Math.max(L.fork, L.merge);
      const q = clamp(((Lp.pts.length - 1) * s.reveal - fa) / Math.max(fb - fa, 1));
      const near0 = Math.hypot(L.pts[0][0] - Lp.pts[fa][0], L.pts[0][1] - Lp.pts[fa][1]);
      const near1 = Math.hypot(L.pts[n - 1][0] - Lp.pts[fa][0], L.pts[n - 1][1] - Lp.pts[fa][1]);
      if (near1 < near0) { lo = (n - 1) * (1 - q); hi = n - 1; } else { lo = 0; hi = (n - 1) * q; }
    }
    if (s.retract > 0) {
      const c = Math.floor((n - 1) / 2);
      lo = Math.max(lo, c * s.retract);
      hi = Math.min(hi, n - 1 - (n - 1 - c) * s.retract);
    }
    // 在原线上改：共有段一直在，新版独有段从连接点长出；旧版独有段（灰色）从远端往连接点收回
    const mo = morphs[id], msl = S.slots[id];
    let mvis: ((k: number) => boolean) | null = null;
    let pa = 1, pr = 1;
    if (mo && msl?.morph && f < msl.s0 + msl.g && f >= introEnd && f < finalAt) {
      const { gr, ga } = msl.morph;
      pr = gr ? clamp((f - msl.s0) / gr) : 1;
      pa = ga ? clamp((f - msl.s0 - gr) / ga) : 1;
      // 新增段一段一段长：当前段内按进度长到 reach，之前的段已长完，之后的段还没开始
      const runOf = (kk: number) => mo.nruns.find((r) => kk >= r.a && kk <= r.b);
      const secs = msl.morph.secs;
      // 分段改线：这一段的长出进度（0..1）；不分段时按整体进度一段一段长
      const growP = (r: { t0: number; t1: number; sec?: number }) => {
        if (secs && secs.length) { const q = secs[r.sec ?? 0]; return q.ga ? clamp((f - msl.s0 - q.t0 - q.gr) / q.ga) : (f - msl.s0 >= q.t0 + q.gr ? 1 : 0); }
        return clamp((pa - r.t0) / Math.max(r.t1 - r.t0, 1e-6));
      };
      mvis = (kk: number) => {
        if (mo.nx[kk] < 0) return true;
        const r = runOf(kk);
        if (!r) return pa >= 1;
        const lp = growP(r);
        return lp > 0 && mo.nx[kk] <= lp * r.max;
      };
      if (secs && secs.length) { pa = clamp((f - msl.s0) / msl.g); pr = pa; }
      // 收回：分段时各段在自己的时间里收回
      const keepAt = (kk: number) => {
        if (!(secs && secs.length)) return (1 - pr) * mo.omax;
        const r = mo.oruns.find((q) => kk >= q.a && kk <= q.b);
        if (!r) return (1 - pr) * mo.omax;
        const q = secs[r.sec];
        return (1 - (q.gr ? clamp((f - msl.s0 - q.t0) / q.gr) : (f - msl.s0 >= q.t0 ? 1 : 0))) * r.max;
      };
      if (pr < 1) {
        const O = mo.from, PO = stationEntrance.paths[O] ?? pathCache({ ...Wt, [O]: Math.max(Wt[O] ?? 0, 0.001) })(O);
        for (const run of visibleRuns(PO, (kk) => mo.ox[kk] >= 0 && mo.ox[kk] <= keepAt(kk))) {
          const dd = markedPath(run, lw);
          layers[0].push(<g key={id + 'old' + run.length + run[0][0]}>
            <path d={dd} fill="none" stroke={ROAD} strokeWidth={lw + 3 * zk} />
            <path d={dd} fill="none" stroke="#9a948a" strokeWidth={lw} strokeLinecap="round" strokeLinejoin="round" />
          </g>);
        }
        // 旧版有、新版没有的站：在收回段上的随线消失，在共有路段上的缩小消失
        const newNames = new Set(L.stops.map((x) => x.name));
        for (const st of lines[O].stops) {
          if (newNames.has(st.name)) continue;
          const onCut = mo.ox[st.i] >= 0;
          const left = (onCut ? (mo.ox[st.i] <= keepAt(st.i) ? 1 : 0) : 1 - pr) * liveAt(String(st.sid ?? st.name));
          if (left <= 0) continue;
          const kk = Math.min(st.i, PO.length - 2);
          const dx = PO[kk + 1][0] - PO[kk][0], dy = PO[kk + 1][1] - PO[kk][1], l = Math.hypot(dx, dy) || 1;
          stopPts.push({ name: st.name, x: PO[st.i][0], y: PO[st.i][1], id: O, color: '#9a948a', focus: false, nx: -dy / l, ny: dx / l, pop: left, sid: String(st.sid ?? st.name), s0: -1, P: PO, i: st.i, ax: st.ax, ay: st.ay });
        }
      }
    }
    if (hi - lo < 0.5) {
      // 新线开画前 18 帧：起点站先弹出、胶囊先撑开，线头再从这里出发（审查 STN-F5）
      const st0 = L.stops[0];
      if (st0 && !L.parent && !S.slots[id]?.morph && f >= introEnd && f < finalAt && f >= s.s0 - 18 && f < s.s0 && s.opacity >= 0.4) {
        const kk = Math.min(st0.i, n - 2);
        const dx = P[kk + 1][0] - P[kk][0], dy = P[kk + 1][1] - P[kk][1], l = Math.hypot(dx, dy) || 1;
        stopPts.push({ name: st0.name, x: P[st0.i][0], y: P[st0.i][1], id, color: disp(id).color, focus: s.focus && curLine(id), nx: -dy / l, ny: dx / l,
          pop: clamp((f - (s.s0 - 18)) / 12) * liveAt(String(st0.sid ?? st0.name)), sid: String(st0.sid ?? st0.name), s0: s.s0, P, i: st0.i, ax: st0.ax, ay: st0.ay, slide: clamp((f - (s.s0 - 18)) / 30) });
      }
      continue;
    }
    const a = Math.floor(lo), b = Math.ceil(hi);
    const seg = P.slice(a, b + 1);
    // 线头插值，生长平滑
    const tb = hi - Math.floor(hi);
    if (b > a && tb > 0 && Math.floor(hi) + 1 < n) {
      const i0 = Math.floor(hi);
      seg[seg.length - 1] = [P[i0][0] + (P[i0 + 1][0] - P[i0][0]) * tb, P[i0][1] + (P[i0 + 1][1] - P[i0][1]) * tb];
    }
    drawn[id] = P;
    visRange[id] = [lo, hi];
    const base = disp(L.parent ?? id).color;
    // 焦点渐变（灰度到实色要有动画，不要硬切）：成为焦点时开画前 24 帧起 20 帧变实色，
    // 下一个事件开始后 20 帧变回灰度
    const slf = S.slots[L.parent ?? id];
    let fa = 0;
    if (f < introEnd) fa = 1;
    else if (f >= finalAt) fa = slf && slf.ev === S.start.length - 1 ? 1 : clamp((f - finalAt) / 30); // 现行全网：30 帧内渐变成实色（审查 PAR-F6）
    // 一个事件里有几条线（审查 UI2-1）：只有正在画的这条是焦点，画完停一会儿就退成普通颜色；最后一条保持到事件结束
    else if (slf && slf.ev === k) fa = clamp((f - (slf.s0 - 24)) / 20) * (slf.order >= S.lineOrder[k].length - 1 ? 1 : 1 - clamp((f - (slf.s0 + slf.g + focusTail(L.parent ?? id) - 20)) / 20));
    else if (slf && slf.ev === k - 1) fa = 1 - clamp((f - S.start[k]) / 20);
    else if (s.focus) fa = 1;
    if (s.gray > 0 && L.kind === 'zx') fa = 0;
    const layer = s.gray > 0 ? 0 : f >= introEnd && f < finalAt && fa > 0.01 ? 2 : 1;
    drawLayer[id] = layer;
    let col = mix(base, PAPER, 0.5 * (1 - fa));
    if (s.gray > 0) col = mix(col, '#9a948a', s.gray);
    // 从实际传给 SVG 的可见分段登记字框障碍，收回的旧线与尚未长出的新线分别处理。
    const busPath = (points: [number, number][]) => {
      if (fa > 0.01 && f < finalAt && f >= introEnd) markLine(points, lw + 5 * zk, s.opacity * 0.85 * fa);
      return markedPath(points, lw + 1.5 * zk * fa, s.opacity);
    };
    const d_ = mvis ? visibleRuns(P, mvis).map(busPath).join('') : busPath(seg);
    layers[layer].push(
      <g key={id} opacity={s.opacity}>
        {fa > 0.01 && f < finalAt && f >= introEnd && <path d={d_} fill="none" stroke={INK} strokeWidth={lw + 5 * zk} strokeLinecap="round" strokeLinejoin="round" opacity={0.85 * fa} />}
        {(fa < 0.99 || f >= finalAt) && <path d={d_} fill="none" stroke={ROAD} strokeWidth={lw + 3 * zk} strokeLinecap="butt" strokeLinejoin="round" opacity={f >= finalAt ? 1 : 1 - fa} />}
        <path d={d_} fill="none" stroke={col} strokeWidth={lw + 1.5 * zk * fa} strokeLinecap="round" strokeLinejoin="round" />
      </g>,
    );
    if (L.parent && s.opacity > 0.3) {
      arrows[layer].push(...chevrons(seg, id));
      const Pp = getPath(L.parent);
      const fa = Math.min(L.fork!, L.merge!), fb = Math.max(L.fork!, L.merge!);
      arrows[layer].push(...chevrons(Pp.slice(fa, Math.min(fb + 1, Math.floor((lines[L.parent].pts.length - 1) * s.reveal) + 1)), id + 'p'));
    }
    // 改线的新版本在开画前 24 帧就占车道，那时旧版还在，不能两版一起算里程（审查 UI1-1：数字突然跳高再落回）
    const preMorph = !!S.slots[id]?.morph && f < S.slots[id].s0;
    if (!L.parent) {
      if (!preMorph) km += (L.len / 1000) * s.reveal * (1 - s.retract) * s.opacity;
      if (s.opacity > 0.5) {
        const key = L.kind === 'zx' ? 'zx' + L.label : disp(id).label;
        labels.set(key, base);
        if (!L.parent && !preMorph) labelKm.set(key, Math.max(labelKm.get(key) ?? 0, (L.len / 1000) * s.reveal * (1 - s.retract)));
      }
      // 站点按顺序弹出：线头经过后 8 帧内从 0 长到 1
      // 线画完以后线头按时间继续往前算，末站（正好在线路尽头）才能弹出
      const tipCum = s.reveal * L.len + Math.max(0, f - (s.s0 + s.g)) * SPEED;
      for (const st of L.stops) {
        const moved = movedAt(id, st);
        const at = moved ? moved.i + moved.t : st.i;
        const stopI = Math.round(at);
        if (at < lo || at > hi || s.opacity < 0.4) continue;
        // 吉首站 1978 年才启用：1975 年 1路的「火车站」站在铁路开通以前不显示（审查 RAIL-F7）
        if (st.name === '火车站' && S.railAt.jiaoliu !== undefined && f >= introEnd && f < S.railAt.jiaoliu + 20) continue;
        const stopCum = moved ? L.cum[moved.i] + moved.t * (L.cum[moved.i + 1] - L.cum[moved.i]) : L.cum[st.i];
        let pop = clamp((tipCum - stopCum) / (SPEED * 8));
        // 起点站：开画前 18 帧就弹出 / 胶囊撑开，线头再从这里出发
        if (st === L.stops[0] && !S.slots[id]?.morph && f < finalAt) pop = Math.max(pop, clamp((f - (s.s0 - 18)) / 12));
        if (mvis && !mvis(stopI)) continue;
        // 最后一段结束以后，线路恢复常态，段尾新到站的 8 帧弹出仍须接着播完。
        const finishingSection = mo && msl?.morph?.secs && mo.nx[stopI] >= 0
          && f >= msl.s0 + msl.g && f < msl.s0 + msl.g + 8;
        if (mo && (mvis || finishingSection)) {
          if (mo.nx[stopI] < 0) {
            pop = lines[mo.from].stops.some((x) => x.name === st.name) ? 1 : clamp(pa * 4);
          } else {
            const r = mo.nruns.find((run) => stopI >= run.a && stopI <= run.b);
            const q = r && msl.morph?.secs?.[r.sec ?? 0];
            const lp = q ? (q.ga ? clamp((f - msl.s0 - q.t0 - q.gr) / q.ga) : 1)
              : r ? clamp((pa - r.t0) / Math.max(r.t1 - r.t0, 1e-6)) : pa;
            const afterEnd = q && q.ga > 0 ? Math.max(0, f - (msl.s0 + q.t0 + q.gr + q.ga)) : 0;
            pop = clamp((lp * (r?.max ?? mo.nmax) - mo.nx[stopI] + afterEnd * SPEED) / (SPEED * 8));
          }
        }
        const kk = moved?.i ?? Math.min(st.i, n - 2);
        const dx = P[kk + 1][0] - P[kk][0], dy = P[kk + 1][1] - P[kk][1], l = Math.hypot(dx, dy) || 1;
        // slide：这条线到站后 30 帧内，站点从旧位置滑到这条线给的新位置（站点出现后突然闪到别处）
        const slide = mvis && mo ? pop : Math.max(Math.min(1, Math.max(0, (tipCum - stopCum) / (SPEED * 30))), st === L.stops[0] ? clamp((f - (s.s0 - 18)) / 30) : 0);
        const lv = liveAt(String(st.sid ?? st.name));
        if (lv <= 0) continue;
        const x = moved ? P[kk][0] + dx * moved.t : P[st.i][0], y = moved ? P[kk][1] + dy * moved.t : P[st.i][1];
        stopPts.push({ name: st.name, x, y, id, color: base, focus: s.focus && s.opacity > 0.5 && curLine(id), nx: -dy / l, ny: dx / l, pop: pop * lv, sid: String(st.sid ?? st.name), s0: s.s0, P, i: st.i, laneI: stopI, ax: st.ax, ay: st.ay, slide: Math.max(slide, f >= finalAt ? 1 : 0) });
      }
    }
  }
  // ---------- 防重叠（图标重叠要严格检查）：所有图标、站名放置前查占位表，放好后登记 ----------
  type Box = [number, number, number, number];
  const occupied: Box[] = [];
  const overlaps = (b: Box) => occupied.some((q) => b[0] < q[2] && b[2] > q[0] && b[1] < q[3] && b[3] > q[1]);
  const toS = (p: [number, number]): [number, number] => [(p[0] - cam.x) / cam.mpp + W / 2, (cam.y - p[1]) / cam.mpp + H / 2];
  // 总站固定在站史位置。铁路图标、站名和终点色块共用这一个图标的实际边界。
  const terminalStop = stopPts.find((p) => p.sid === QIANZHOU_TERMINAL && p.pop > 0);
  const terminalScale = Math.max(0.72, zk);
  const terminalRadius = 16 * terminalScale;
  const terminalCenter: [number, number] = [
    stationEntrance.bay[0] + (terminalRadius + 2) * 0.866,
    stationEntrance.bay[1] + (terminalRadius + 2) * 0.5,
  ];
  let terminalBox: Box | undefined;
  if (terminalStop && terminalCenter) {
    const [x, y] = terminalCenter;
    terminalBox = [x - terminalRadius, y - terminalRadius, x + terminalRadius, y + terminalRadius];
    occupied.push(terminalBox);
  }
  // 其余公交站点先临时登记，之后用实际胶囊的大小替换。
  const ghost0 = occupied.length;
  for (const p of stopPts) if (p.pop > 0 && p.sid !== QIANZHOU_TERMINAL) occupied.push([p.x - 8, p.y - 8, p.x + 8, p.y + 8]);
  const ghost1 = occupied.length;

  // ---------- 铁路 / 高铁：车站开通后线路从车站往两头同时延伸；机场只出图标 ----------
  const railNodes: React.ReactNode[] = [];
  // 新桥（新桥开通）：底图里没有这座桥，事件开始时从北岸往南岸长出来，之后一直在。
  // 样式照底图的次干道：白色路面、浅色描边，18 米路面随镜头缩放
  const kBridge = events.findIndex((e) => e.bridge);
  if (kBridge >= 0 && mode !== 'clip' && f >= S.start[kBridge]) {
    const bp = ease(clamp((f - S.start[kBridge] - S.evMove[kBridge]) / 45));
    const BP = BRIDGE.pts as [number, number][];
    const cumB = [0];
    for (let q = 1; q < BP.length; q++) cumB.push(cumB[q - 1] + Math.hypot(BP[q][0] - BP[q - 1][0], BP[q][1] - BP[q - 1][1]));
    const L_ = cumB[cumB.length - 1] * bp, pts_: [number, number][] = [BP[0]];
    for (let q = 1; q < BP.length; q++) {
      if (cumB[q] <= L_) { pts_.push(BP[q]); continue; }
      const t_ = (L_ - cumB[q - 1]) / Math.max(cumB[q] - cumB[q - 1], 1e-6);
      pts_.push([BP[q - 1][0] + (BP[q][0] - BP[q - 1][0]) * t_, BP[q - 1][1] + (BP[q][1] - BP[q - 1][1]) * t_]);
      break;
    }
    if (bp > 0 && pts_.length > 1) {
      const dd = pathD(pts_.map((q) => [(q[0] - cam.x) / cam.mpp + W / 2, (cam.y - q[1]) / cam.mpp + H / 2] as [number, number]));
      const rw = Math.max(2, 18 / cam.mpp); // 和底图次干道一样宽（18 米）
      railNodes.push(<g key="bridge">
        <path d={dd} fill="none" stroke="#e4dccd" strokeWidth={rw + 4.4 * 2 / cam.mpp} strokeLinecap="round" />
        <path d={dd} fill="none" stroke="#fffdf8" strokeWidth={rw} strokeLinecap="round" />
      </g>);
    }
  }
  const railIcons: React.ReactNode[] = [];
  const railNames = new Map<string, Box>();
  const cz0 = Math.max(0.5, zk);
  for (const rl of ['jiaoliu', 'hsr', 'airport', 'maglev'] as const) {
    const t0 = S.railAt[rl];
    if (t0 === undefined || f < t0 || f < introEnd) continue;
    const st = d.rail.stations[RAIL_STATION[rl]];
    if (rl !== 'airport') {
      const R = d.rail[rl] as [number, number][];
      let si = 0, bd = Infinity;
      R.forEach((p, i) => { const dd = (p[0] - st[0]) ** 2 + (p[1] - st[1]) ** 2; if (dd < bd) { bd = dd; si = i; } });
      const p = ease(clamp((f - t0 - 20) / RAIL_GROW));
      const lo = Math.round(si * (1 - p)), hi = Math.round(si + (R.length - 1 - si) * p);
      // 磁浮和公交线同一套画法：从车站那头按有效长度往前画
      const seg = rl === 'maglev' ? (() => { const mt = magTip(f); return [...futT!.magPts.slice(0, mt.i + 1), mt.p]; })() : R.slice(lo, hi + 1);
      if (seg.length > 1) {
        const dd = markedPath(seg.map(toS), Math.max(5, (rl === 'hsr' ? 7 : 6) * cz0));
        railNodes.push(<g key={rl}>
          {/* 铁路线宽不随镜头缩得太细：拉远看全线时也要看得清（下限 5 像素） */}
          <path d={dd} fill="none" stroke={ROAD} strokeWidth={Math.max(8, 10 * cz0)} strokeLinecap="round" strokeLinejoin="round" />
          <path d={dd} fill="none" stroke={RAIL_STYLE[rl].color} strokeWidth={Math.max(5, (rl === 'hsr' ? 7 : 6) * cz0)} strokeLinecap="round" strokeLinejoin="round" />
          {rl === 'jiaoliu'
            ? <path d={dd} fill="none" stroke="#fff" strokeWidth={Math.max(2, 2.4 * cz0)} strokeDasharray="10 10" />
            : rl === 'maglev'
              ? <path d={dd} fill="none" stroke="#fff" strokeWidth={Math.max(1.4, 1.8 * cz0)} strokeDasharray="3 5" />
              : <path d={dd} fill="none" stroke="#fff" strokeWidth={Math.max(1.4, 1.8 * cz0)} />}
        </g>);
      }
    }
    if (rl === 'maglev') {
      d.rail.maglev_stops.forEach((ms, i) => {
        // 站点和公交站一样：线头经过后 8 帧内弹出
        const MC = futT!.magCum, tip = magTip(f).s;
        const pp = clamp((tip - MC[futT!.magStops[i].i]) / (SPEED * 8) + (f >= t0 + 20 + MAG_G ? 1 : 0));
        if (i === 0 || pp <= 0) return;
        // 凤凰迎宾旁的轨道近南北向；之眼和等待附近近东西向，把文字固定在轨道以南。
        const [qx, qy] = toS(ms.xy);
        const sc = Easing.out(Easing.back(2))(pp) * Math.max(0.6, Math.min(1.3, cz0));
        railIcons.push(<circle key={'ms' + i} cx={qx} cy={qy} r={7 * sc} fill="#fff" stroke="#8b5a2b" strokeWidth={3.2 * Math.max(0.6, Math.min(1.3, cz0))} />);
        occupied.push([qx - 9, qy - 9, qx + 9, qy + 9]);
        if (cam.mpp <= 7) {
          const left = ms.name !== '凤凰等待', west = ms.name === '凤凰迎宾';
          const gapScale = Math.max(0.8, zk);
          const tx = qx + (west ? -16 * gapScale : 0), ty = qy + (west ? 0 : 32 * gapScale);
          const width = 19 * ms.name.length;
          occupied.push([tx - (left ? width : 0) - 2, ty - 12, tx + (left ? 0 : width) + 2, ty + 12]);
          railIcons.push(<text key={'mt' + i} x={tx} y={ty + 7} opacity={clamp(pp)} textAnchor={left ? 'end' : 'start'} fontFamily={ZH} fontWeight={700} fontSize={19}
            fill={INK} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">{ms.name}</text>);
        }
      });
    }
    const [sx0, sy0] = toS(st);
    const pop = Easing.out(Easing.back(2.2))(clamp((f - t0) / 14));
    const marker = railMarkerLayout(rl, sx0, sy0, cam.mpp, pop);
    const { x: sx, y: sy, scale: sc } = marker;
    if (sc > 0.05) occupied.push(marker.box);
    markLine([[sx0, sy0], [sx, sy]], 1.6, 0.7 * clamp(pop));
    railIcons.push(<line key={rl + 'leader'} x1={sx0} y1={sy0} x2={sx} y2={sy} stroke={RAIL_STYLE[rl].color}
      strokeWidth={1.6} opacity={0.7 * clamp(pop)} />);
    if (rl !== 'airport') {
      for (const i of [0, 1]) {
        const tt = (f - t0 - i * 12) / 40;
        if (tt > 0 && tt < 1) railIcons.push(<circle key={rl + 'r' + i} cx={sx0} cy={sy0} r={22 + 80 * tt} fill="none" stroke={RAIL_STYLE[rl].color} strokeWidth={3} opacity={0.55 * (1 - tt)} />);
      }
    }
    if (sc > 0.5) railNames.set(RAIL_STATION[rl], marker.textBox);
    railIcons.push(<g key={rl + 'i'} transform={`translate(${sx},${sy}) scale(${sc})`}>
      <rect x={-20} y={-20} width={40} height={40} rx={9} fill={RAIL_STYLE[rl].color} stroke="#fff" strokeWidth={2.5} />
      {rl === 'airport'
        ? <path d={PLANE} transform="translate(-12,-12)" fill="#fff" />
        : <path d={RAIL_STYLE[rl].glyph} transform="translate(-12,-12)" fill="none" stroke="#fff" strokeWidth={2} strokeLinejoin="round" />}
      <text x={marker.textX} y={9} textAnchor={marker.side > 0 ? 'start' : 'end'} fontFamily={ZH} fontWeight={900} fontSize={26} fill={INK} stroke={PAPER} strokeWidth={5} paintOrder="stroke">{RAIL_STATION[rl]}</text>
    </g>);
  }

  // ---------- 远景图形 ----------
  // 焦柳东移：老线城区段淡出，新线（铁路样式，规划用虚边）从周家寨经吉首东站画到湘泉
  // 轨道交通 1 号线：青色双线（城市轨道交通样式）；湘西州旅游 1 号线：沿用磁浮的土棕色点线，地下段虚线变淡
  const futNodes: React.ReactNode[] = [];
  const futLabel = (key: string, p: [number, number], name: string, col: string, pop: number, transfer: boolean, side = 1) => {
    if (pop <= 0) return;
    // 圆点跟镜头缩放，站名固定 22 号字不缩小（远景这段字太小）
    const sc = Easing.out(Easing.back(2))(pop) * Math.max(0.8, cz0);
    futNodes.push(<g key={key}>
      {!transfer && <circle cx={p[0]} cy={p[1]} r={6.5 * sc} fill="#fff" stroke={col} strokeWidth={3 * Math.max(0.8, cz0)} />}
      {cam.mpp < 12 && name && <text x={p[0] + side * 16 * Math.max(0.8, cz0)} y={p[1] + 8} opacity={clamp(pop)} textAnchor={side > 0 ? 'start' : 'end'} fontFamily={ZH} fontWeight={700} fontSize={22} fill={INK} stroke={PAPER} strokeWidth={4.5} paintOrder="stroke" strokeLinejoin="round">{name}</text>}
    </g>);
  };
  // 换乘站胶囊（只要是换乘站就要胶囊）：在本线这一站处取法线，把对方线最近的点投影上去，
  // 胶囊从本线跨到对方线；两线几乎重合时画短胶囊横跨。样式和公交换乘站一样（墨色描边白芯）
  const futCap = (key: string, P_: [number, number][], idx: number, other: [number, number][], pop: number) => {
    if (pop <= 0 || !other.length) return;
    const A0 = P_[idx], k1 = Math.min(idx + 1, P_.length - 1), k0 = Math.max(idx - 1, 0);
    const tx = P_[k1][0] - P_[k0][0], ty = P_[k1][1] - P_[k0][1], tl = Math.hypot(tx, ty) || 1;
    const nx = -ty / tl, ny = tx / tl;
    let hb = other[0], hd = Infinity;
    for (const q of other) { const dd = (q[0] - A0[0]) ** 2 + (q[1] - A0[1]) ** 2; if (dd < hd) { hd = dd; hb = q; } }
    const t = (hb[0] - A0[0]) * nx + (hb[1] - A0[1]) * ny;
    const ext = Math.max(0, (24 - Math.abs(t)) / 2);
    const lo = Math.min(0, t) - ext, hi = Math.max(0, t) + ext;
    const cz_ = Math.max(0.7, cz0);
    futNodes.push(<g key={key} opacity={clamp(pop)}>
      <line x1={A0[0] + nx * lo} y1={A0[1] + ny * lo} x2={A0[0] + nx * hi} y2={A0[1] + ny * hi} stroke={INK} strokeWidth={15 * cz_} strokeLinecap="round" />
      <line x1={A0[0] + nx * lo} y1={A0[1] + ny * lo} x2={A0[0] + nx * hi} y2={A0[1] + ny * hi} stroke="#fff" strokeWidth={10.5 * cz_} strokeLinecap="round" />
    </g>);
  };
  if (mode !== 'clip' && f >= fut1) {
    const M1 = FU.metro1.pts.map(toS);
    // 老线城区段淡出（铺一道底色压住）
    futNodes.push(<path key="oldfade" d={pathD(M1)} fill="none" stroke={PAPER} strokeWidth={14} strokeLinecap="round" opacity={0.8 * clamp((f - fut1 - 20) / 40)} />);
    const R1 = FU.relocate.pts.map(toS);
    const nr = Math.max(2, Math.round(R1.length * uRel(f)));
    const relocatedPath = markedPath(R1.slice(0, nr), 7);
    futNodes.push(<g key="reloc">
      <path d={relocatedPath} fill="none" stroke={ROAD} strokeWidth={11} strokeLinecap="round" />
      <path d={relocatedPath} fill="none" stroke="#6f675c" strokeWidth={7} strokeLinecap="round" />
      <path d={relocatedPath} fill="none" stroke="#fff" strokeWidth={2.4} strokeDasharray="10 10" />
    </g>);
    // 东移线三站依次弹出：周家寨、吉首东站、湘泉（两端和轨道 1 号线换乘）
    // 吉首东站：东移后的焦柳线和张吉怀高铁换乘，画成和公交换乘站一样的胶囊（）
    {
      const sj = FU.relocate.stops.find((x) => x.name === '吉首东站');
      if (sj) {
        const pop = clamp((nr - sj.i) / 8);
        if (pop > 0) {
          const A0 = R1[sj.i], k1 = Math.min(sj.i + 1, R1.length - 1), k0 = Math.max(sj.i - 1, 0);
          const tx = R1[k1][0] - R1[k0][0], ty = R1[k1][1] - R1[k0][1], tl = Math.hypot(tx, ty) || 1;
          const nx = -ty / tl, ny = tx / tl;
          // 高铁线上离这一点最近的点，投影到法线方向上
          const HS = (d.rail.hsr as [number, number][]).map(toS);
          let hb = HS[0], hd = Infinity;
          for (const q of HS) { const dd = (q[0] - A0[0]) ** 2 + (q[1] - A0[1]) ** 2; if (dd < hd) { hd = dd; hb = q; } }
          const t = (hb[0] - A0[0]) * nx + (hb[1] - A0[1]) * ny;
          const ext = Math.max(0, (24 - Math.abs(t)) / 2); // 两线近处保留短胶囊，推拉镜头时长度连续
          const lo = Math.min(0, t) - ext, hi = Math.max(0, t) + ext;
          const cz_ = Math.max(0.7, cz0);
          futNodes.push(<g key="jsd-cap" opacity={pop}>
            <line x1={A0[0] + nx * lo} y1={A0[1] + ny * lo} x2={A0[0] + nx * hi} y2={A0[1] + ny * hi} stroke={INK} strokeWidth={15 * cz_} strokeLinecap="round" />
            <line x1={A0[0] + nx * lo} y1={A0[1] + ny * lo} x2={A0[0] + nx * hi} y2={A0[1] + ny * hi} stroke="#fff" strokeWidth={10.5 * cz_} strokeLinecap="round" />
          </g>);
        }
      }
    }
    // 线画完以后最后一站也要完全弹出（审查 F1：以前最后一站最多到 1/8，湘泉站名和换乘胶囊几乎透明）
    const relDone = uRel(f) >= 1 ? 1 : 0;
    FU.relocate.stops.forEach((st, i) => { if (st.transfer) futCap('rc' + i, R1, st.i, M1, clamp((nr - st.i) / 8 + (i === 0 ? 1 : relDone))); });
    FU.relocate.stops.forEach((st, i) => st.name === '吉首东站' ? null : futLabel('r' + i, R1[st.i], st.name, '#6f675c', clamp((nr - st.i) / 8 + (i === 0 ? 1 : relDone)), st.transfer, -1));
    if (f >= fut2) {
      const nm = Math.max(2, Math.round(M1.length * uMet(f)));
      const metroPath = markedPath(M1.slice(0, nm), 12);
      futNodes.push(<g key="metro">
        <path d={metroPath} fill="none" stroke="#0097a7" strokeWidth={12} strokeLinecap="round" strokeLinejoin="round" />
        <path d={metroPath} fill="none" stroke="#fff" strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      </g>);
      // 和国铁换乘的（周家寨、湘泉）胶囊已在东移线那里画了；和旅游线换乘的等旅游线画到再变胶囊
      const tourAt = (nmn: string) => { if (f < fut3) return 0; const tt = FU.tour1.stops.find((x) => x.name === nmn); return tt ? clamp((Math.round(FU.tour1.pts.length * uTour(f)) - tt.i) / 8 + (uTour(f) >= 1 ? 1 : 0)) : 0; };
      FU.metro1.stops.forEach((st, i) => {
        const railX = ['周家寨', '湘泉'].includes(st.name);
        const capNow = railX || (st.transfer && tourAt(st.name) > 0);
        futLabel('m' + i, M1[st.i], railX ? '' : st.name, '#0097a7', clamp((nm - st.i) / 8 + (uMet(f) >= 1 ? 1 : 0)), capNow, 1); // 周家寨、湘泉站名由东移线写，不重复
      });
    }
    if (f >= fut3) {
      const T1 = FU.tour1.pts.map(toS);
      const nt = Math.max(2, Math.round(T1.length * uTour(f)));
      const isUnder = (k: number) => FU.tour1.under.some(([a, b]) => k > a && k < b);
      const runs: { a: number; b: number; under: boolean }[] = [];
      for (let k = 0; k < nt; k++) {
        const u = isUnder(k);
        if (runs.length && runs[runs.length - 1].under === u) runs[runs.length - 1].b = k;
        else runs.push({ a: Math.max(0, k - 1), b: k, under: u });
      }
      runs.forEach((r, i) => {
        const seg = T1.slice(r.a, r.b + 1);
        if (seg.length < 2) return;
        const tourPath = markedPath(seg, r.under ? 11 : 7);
        // 地下段：空心双线管道（土棕描边、中间留底色），中间标"地下段"；地上段：实心土棕加白点线
        // 等线头越过完整地下区间的中点再写字。此后字留在该位置，线头继续生长。
        const tunnel = r.under ? FU.tour1.under.find(([a, b]) => r.a + 1 > a && r.a + 1 < b) : undefined;
        const midIndex = tunnel ? Math.floor((tunnel[0] + tunnel[1]) / 2) : -1;
        const mid = T1[midIndex];
        futNodes.push(r.under
          ? <g key={'t' + i}>
              <path d={tourPath} fill="none" stroke="#8b5a2b" strokeWidth={11} strokeLinecap="butt" strokeLinejoin="round" />
              <path d={tourPath} fill="none" stroke={PAPER} strokeWidth={6} strokeLinecap="butt" strokeLinejoin="round" />
              <path d={tourPath} fill="none" stroke="#8b5a2b" strokeWidth={1.6} strokeDasharray="5 6" />
              {mid && r.b > midIndex && <text x={mid[0]} y={mid[1] - 14} opacity={clamp((r.b - midIndex) / 12)} textAnchor="middle" fontFamily={ZH} fontWeight={700} fontSize={16} fill="#8b5a2b" stroke={PAPER} strokeWidth={4} paintOrder="stroke">地下段</text>}
            </g>
          : <g key={'t' + i}>
              <path d={tourPath} fill="none" stroke={ROAD} strokeWidth={11} strokeLinecap="round" />
              <path d={tourPath} fill="none" stroke="#8b5a2b" strokeWidth={7} strokeLinecap="round" />
              <path d={tourPath} fill="none" stroke="#fff" strokeWidth={1.8} strokeDasharray="3 5" />
            </g>);
      });
      const tourDone = uTour(f) >= 1 ? 1 : 0;
      FU.tour1.stops.forEach((st, i) => { if (st.transfer) futCap('uc' + i, T1, st.i, M1, clamp((nt - st.i) / 8 + tourDone)); });
      FU.tour1.stops.forEach((st, i) => futLabel('u' + i, T1[st.i], st.name === '边城机场' || st.transfer ? '' : st.name, /* 机场图标已写站名；换乘站名由 1 号线写 */ '#8b5a2b', clamp((nt - st.i) / 8 + tourDone), st.transfer, -1));
    }
  }

  // ---------- 站点：同名同处的并成一站；两条线以上用胶囊（垂直于线路，连起最外侧两条线） ----------
  // 同一个站：位置和站名跟最新开通的那条线走。新线开通时站点从旧位置滑过去、站名换成新名（站挪过、改过名）；
  // 其余停靠线在自己线上取离这个位置最近的点，胶囊照样垂直于线路
  const bySid = new Map<string, SP[]>();
  for (const p of stopPts) (bySid.get(p.sid) ?? bySid.set(p.sid, []).get(p.sid)!).push(p);
  const groups: SP[][] = [];
  const renameFrom = new Map<SP[], { name: string; t: number }>();
  const anchorW = new Map<SP[], [number, number]>(); // 每组的参照位置（世界坐标），渲染时补站用
  // 同一个站号、离主胶囊 300 米以内的分散停靠点连成一个站。乾州汽车总站用独立图标。
  const hubOf = new Map<SP[], SP[]>();
  const hubFocus = new Map<SP[], SP>(); // 总站：正在画的线停在分散点上时，站名由主胶囊写（不漏）
  for (const g0 of bySid.values()) {
    const live = g0.filter((p) => p.pop > 0).sort((a, b) => a.s0 - b.s0);
    if (!live.length) { groups.push(g0); continue; }
    const nw = live[live.length - 1];
    const prev = [...live].reverse().find((p) => p.s0 < nw.s0 && p.name !== nw.name);
    // 站的位置：导出时按多数线路算好的公认位置（各线自己的定位误差不再带进来）
    // 站点位置：离这组公认位置 60 米内用公认位置（各线一致）；更远的是改名挪位之前的旧站，用它自己线上的位置，
    // 等新线到站再滑到新位置（站点不能一开始就在新位置、名字却是旧的）
    // 版本 B：站的位置、站名取站史表里这一刻的（不看哪条线最新）
    const spB = HB ? stPosF(nw.sid) : null, snB = HB ? stNameF(nw.sid) : null;
    if (nw.sid === QIANZHOU_TERMINAL) {
      groups.push(g0.map((p) => ({ ...p, name: snB?.name ?? nw.name })));
      continue;
    }
    if (spB && STY[nw.sid].p.length > 1) {
      // 同一历史站址只画一组，胶囊各端都在线上。仅在旧址路口转弯的线，先收回它那一端，再迁站。
      const change = chgOn.get(nw.sid);
      const destination: [number, number] | undefined = change?.it.t === 'move' && change.it.nx !== undefined && change.it.ny !== undefined
        ? [change.it.nx, change.it.ny] : undefined;
      const group: SP[] = [];
      for (const p of g0) {
        const { i, t, distance } = movedAt(p.id, p)!;
        if (distance > 40) continue;
        const retiring = destination && movedAt(p.id, p, destination)!.distance > 40;
        const pop = retiring ? p.pop * (1 - clamp(change!.t / 16)) : p.pop;
        if (pop <= 0) continue;
        const dx = p.P[i + 1][0] - p.P[i][0], dy = p.P[i + 1][1] - p.P[i][1], len = Math.hypot(dx, dy) || 1;
        group.push({ ...p, x: p.P[i][0] + dx * t, y: p.P[i][1] + dy * t, nx: -dy / len, ny: dx / len,
          laneI: Math.round(i + t), name: snB?.name ?? nw.name, pop });
      }
      if (!group.length) continue;
      groups.push(group);
      anchorW.set(group, spB);
      const focus = g0.find((p) => p.focus);
      if (focus) hubFocus.set(group, focus);
      if (snB?.prev !== undefined && snB.u < 1) renameFrom.set(group, { name: snB.prev, t: snB.u });
      continue;
    }
    // 参照位置一律用世界坐标（不含车道偏移）：公认位置 / 版本 B 的站史位置；这条线自己的站离它超过 60 米时用这条线自己的站点。
    // （审查 DEL-F2、X-2：以前在带车道偏移的屏幕折线上量距离，跟线时两条车道就超过 40 米，同一个站被拆开、站名写好几遍）
    const posW = (p: SP): [number, number] => {
      const own = lines[p.id]?.pts[p.i] as [number, number] | undefined;
      const a = spB ?? (p.ax === undefined ? null : ([p.ax, p.ay!] as [number, number]));
      if (!a) return own ?? [cam.x + (p.x - W / 2) * cam.mpp, cam.y - (p.y - H / 2) * cam.mpp];
      if (own && Math.hypot(own[0] - a[0], own[1] - a[1]) > 60) return own;
      return a;
    };
    let [wx, wy] = posW(nw);
    // 新线给的位置和之前不同：从之前的位置平滑滑过去，不瞬间跳
    const before = [...live].reverse().find((p) => p.s0 < nw.s0);
    if (before) {
      const [bx, by] = posW(before), u = ease(clamp(nw.slide ?? 1));
      wx = bx + (wx - bx) * u; wy = by + (wy - by) * u;
    }
    const nmNow = snB ? snB.name : nw.name;
    const g = g0.map((p) => {
      const Lw = lines[p.id]?.pts;
      let bi = Math.min(p.i, p.P.length - 1), bd = Infinity;
      if (Lw) for (let kk = Math.max(0, p.i - 150); kk <= Math.min(Lw.length - 1, p.i + 150); kk++) { // ±900 米：改名挪位的站相距可达 250 米
        const dd = (Lw[kk][0] - wx) ** 2 + (Lw[kk][1] - wy) ** 2;
        if (dd < bd) { bd = dd; bi = kk; }
      }
      bi = Math.min(bi, p.P.length - 1);
      return { ...p, x: p.P[bi][0], y: p.P[bi][1], laneI: bi, name: nmNow, far: Math.sqrt(bd) > 40 };
    });
    // 离参照位置 40 米以外的线（走的是旁边另一条路）不并进胶囊，在自己线上单独一个站（胶囊不能横跨几条路）；站名一律用这个站现在的名字
    const near = g.filter((p) => !p.far), far = g0.filter((_, i) => g[i].far).map((p) => ({ ...p, name: nmNow }));
    if (snB) { if (snB.prev !== undefined && snB.u < 1) renameFrom.set(near, { name: snB.prev, t: snB.u }); }
    else if (prev && prev.name !== nw.name && nw.pop < 1) renameFrom.set(near, { name: prev.name, t: nw.pop });
    if (near.length) { groups.push(near); anchorW.set(near, [wx, wy]); }
    for (const p of far) {
      const one = [p];
      groups.push(one); // 正在画的线的站仍写站名，不漏（同一个站号只写一次）
      const own = lines[p.id]?.pts[p.i];
      if (near.length && own && Math.hypot(own[0] - wx, own[1] - wy) <= 300) { hubOf.set(one, near); if (p.focus && !hubFocus.has(near)) hubFocus.set(near, p); }
    }
  }
  // 渲染时补站（主干道上不要孤站，K 字头和 22 路除外）：每个站 25 米内经过、这一帧已画到、
  // 自己 60 米内没有别的站的普通线，也算进这个站（胶囊包住它）
  const ownStops: Record<string, [number, number][]> = {};
  for (const p of stopPts) (ownStops[p.id] ??= []).push([p.x, p.y]);
  for (const g of groups) {
    if (g[0].sid === QIANZHOU_TERMINAL) continue;
    const nw = g.reduce((a, p) => (p.s0 > a.s0 ? p : a), g[0]);
    const aw = anchorW.get(g) ?? (nw.ax === undefined ? null : ([nw.ax, nw.ay!] as [number, number]));
    if (!aw || g.every((p) => p.pop <= 0)) continue;
    const have = new Set(g.map((p) => p.id));
    // 只停旧址的线已退出这组，不能因为仍靠近旧路口又被当成「缺站」补进来。
    if (HB && (STY[nw.sid]?.p.length ?? 0) > 1) {
      for (const p of bySid.get(nw.sid) ?? []) have.add(p.id);
    }
    const cx = Math.floor(aw[0] / 50), cy = Math.floor(aw[1] / 50);
    const best: Record<string, [number, number]> = {};
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const [id, k] of lineGrid.get(`${cx + dx},${cy + dy}`) ?? []) {
        if (have.has(id) || !drawn[id] || !ST[id] || ST[id].opacity < 0.5) continue;
        const q = lines[id].pts[k];
        const dd = Math.hypot(q[0] - aw[0], q[1] - aw[1]);
        // 只算和这个站的线路同向（夹角 35° 内）的线：路口横穿过来的线不算（不在一条路上的不要连成胶囊）
        const Lp = lines[id].pts, k1 = Math.min(k + 1, Lp.length - 1), k0 = Math.max(k - 1, 0);
        const tx = Lp[k1][0] - Lp[k0][0], ty = -(Lp[k1][1] - Lp[k0][1]), tl = Math.hypot(tx, ty) || 1;
        if (Math.abs((tx * nw.nx + ty * nw.ny) / tl) > 0.57) continue;
        if (dd < 25 && (!best[id] || dd < best[id][1])) best[id] = [k, dd];
      }
    }
    for (const [id, [k]] of Object.entries(best)) {
      const [lo, hi] = visRange[id];
      if (k < lo || k > hi) continue;
      const P = drawn[id];
      const sp = P[k];
      if ((ownStops[id] ?? []).some(([x, y]) => Math.hypot(x - sp[0], y - sp[1]) < 60 / cam.mpp)) continue;
      const kk = Math.min(k, P.length - 2);
      const dx = P[kk + 1][0] - P[kk][0], dy = P[kk + 1][1] - P[kk][1], l = Math.hypot(dx, dy) || 1;
      const sL = ST[id], tipC = sL.reveal * lines[id].len + Math.max(0, f - (sL.s0 + sL.g)) * SPEED;
      const pp = f >= finalAt ? 1 : clamp((tipC - lines[id].cum[k]) / (SPEED * 8)); // 补进来的线：线头经过这个站时胶囊才伸过去（审查 STN-F7）
      g.push({ ...nw, id, x: sp[0], y: sp[1], nx: -dy / l, ny: dx / l, color: lines[id].color, focus: false, s0: -1, P, i: k, laneI: k, pop: Math.min(nw.pop, pp) });
    }
  }
  // 屏幕上固定的界面（事件条、左侧数据面板、右上缩略图、底部徽标栏、专线行、冷知识字幕）和画面边界：
  // 站名、终点色块碰到就按碰到的比例淡出，不换位置（换位置会闪）（审查 DEL-F4、UI1-6）
  const zN = [...labels.keys()].filter((l) => l.startsWith('zx')).length;
  const evN = f >= introEnd && f < finalAt ? events[k] : undefined;
  const uiRects: Box[] = [
    [-4000, -4000, W + 4000, 0], [-4000, H, W + 4000, H + 4000], [-4000, -4000, 0, H + 4000], [W, -4000, W + 4000, H + 4000],
    [0, 0, 1060, 106], [0, 370, 425, 760], [1590, 16, 1906, 262], [0, 992, W, H],
  ];
  if (zN) uiRects.push([0, 928, 40 + 50 * zN, 996]);
  if (evN?.note) { const nb = zN ? 160 : 104; uiRects.push([30, H - nb - 46, 60 + 29 * evN.note.length, H - nb + 6]); }
  const uiCover = (b: Box) => {
    let m = 0;
    const ar = Math.max(1, (b[2] - b[0]) * (b[3] - b[1]));
    for (const q of uiRects) { const w = Math.min(b[2], q[2]) - Math.max(b[0], q[0]), h = Math.min(b[3], q[3]) - Math.max(b[1], q[1]); if (w > 0 && h > 0) m = Math.max(m, (w * h) / ar); }
    return m;
  };
  const inFrame = (b: Box) => b[0] >= 0 && b[1] >= 0 && b[2] <= W && b[3] <= H;
  const activeLabel = (p: SP) => inEv && p.focus && p.pop > 0 && S.slots[p.id]?.ev === k && f >= p.s0 - 18;
  // 同一站号每帧只画一个名字。每个渲染页在该线路真正画到站、名字可读的第一帧留下证据。
  const recordShown = (sid: string, name: string, x: number, y: number, icon = false) => {
    for (const p of bySid.get(sid) ?? []) {
      if (!activeLabel(p)) continue;
      const key = p.id + '/' + sid + '/' + name;
      if (loggedForQA.has(key)) continue;
      loggedForQA.add(key);
      console.warn(`QA shown 站名 ${p.id} ${name} sid=${sid} f=${f} x=${x.toFixed(0)} y=${y.toFixed(0)}${icon ? ' 图标' : ''}`);
    }
  };
  // 改线只检查这次新增的站/路段及进入实际取景的共路站，不能用布局成功与否来选验收对象。
  for (const p of stopPts) {
    const from = S.slots[p.id]?.morph?.from;
    if (!from || !activeLabel(p)) continue;
    const key = 'target/' + p.id + '/' + p.sid;
    if (loggedForQA.has(key)) continue;
    const area: Box = [p.x - 5, p.y - 5, p.x + 5, p.y + 5];
    const newSection = (morphs[p.id]?.nx[p.i] ?? -1) >= 0;
    const newStop = !lines[from].stops.some((s) => String(s.sid ?? s.name) === p.sid);
    if (newSection || newStop || (cam.mpp < 6.5 && inFrame(area) && uiCover(area) === 0)) {
      loggedForQA.add(key);
      console.warn(`QA target 站名 ${p.id} ${p.name} sid=${p.sid} f=${f}`);
    }
  }
  const labeledSid = new Set<string>(); // 每个站号每帧只写一次站名
  const stopNodes: React.ReactNode[] = [];
  const labelNodes: React.ReactNode[] = [];
  const labVis = clamp((6.5 - cam.mpp) / 1.5); // 5 米/像素以内全显示，到 6.5 渐隐
  let labelScene = 'event:' + k;
  for (const id of S.lineOrder[k]) {
    if (f < Math.max(S.start[k], S.slots[id].s0 - 18)) break;
    labelScene = id;
  }
  const zoomIn = labVis > 0.01;
  const placedLabels = occupied; // 站名和图标共用一张占位表
  const stopOp = clamp((7 - cam.mpp) / 2);
  const popS = Easing.out(Easing.back(2.2));
  occupied.splice(ghost0, ghost1 - ghost0); // 去掉幽灵占位框（见上）
  // 第一遍：每个站的胶囊（或圆点）放在哪，先全部登记占位，站名才能避开后面才画的站
  type GeoS = { g0: SP[]; g: SP[]; gp: number; lineIds: Set<string>; nx: number; ny: number; A: { x: number; y: number }; B: { x: number; y: number }; best: number; cz: number };
  const geo: GeoS[] = [];
  // 只合并在站前同一段路上共轨的专线。路口从不同方向进站的专线各占一个位置。
  const sameGreenLane = (a: SP, id: string, i: number) => {
    const la = lines[a.id], lb = lines[id];
    return la.kind === 'zx' && lb.kind === 'zx'
      && la.segs[la.segOf[a.laneI ?? a.i]][2].includes(id) && lb.segs[lb.segOf[i]][2].includes(a.id);
  };
  groups.forEach((g0) => {
    // 新线经过换乘站：它的那一头从已有的站点位置长出去，胶囊随之变长
    const anchor = g0.reduce((a, p) => (p.pop > a.pop ? p : a), g0[0]);
    const g = g0.map((p) => ({ ...p, x: anchor.x + (p.x - anchor.x) * clamp(p.pop), y: anchor.y + (p.y - anchor.y) * clamp(p.pop) }));
    const gp = popS(clamp(anchor.pop));
    if (gp <= 0) return;
    const lineIds = new Set(g.map((p) => p.id));
    // 已经停靠的专线优先提供绿轨位置，新来的专线弹出时胶囊不会缩回去。
    const lanes: SP[] = [];
    for (const p of g) {
      const i = lines[p.id].kind === 'zx' ? lanes.findIndex((q) => sameGreenLane(q, p.id, p.laneI ?? p.i)) : -1;
      if (i < 0) lanes.push(p);
      else if (p.pop > lanes[i].pop) lanes[i] = p;
    }
    // 胶囊投影到各物理车道的平均法线上，从最外侧一条车道连到另一侧。
    let nx = 0, ny = 0;
    for (const p of lanes) { const sg = p.nx * lanes[0].nx + p.ny * lanes[0].ny >= 0 ? 1 : -1; nx += p.nx * sg; ny += p.ny * sg; }
    const nl = Math.hypot(nx, ny) || 1; nx /= nl; ny /= nl;
    const cx0 = lanes.reduce((a, p) => a + p.x, 0) / lanes.length, cy0 = lanes.reduce((a, p) => a + p.y, 0) / lanes.length;
    let tmin = Infinity, tmax = -Infinity;
    for (const p of lanes) { const t = (p.x - cx0) * nx + (p.y - cy0) * ny; tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); }
    const A = { x: cx0 + nx * tmin, y: cy0 + ny * tmin }, B = { x: cx0 + nx * tmax, y: cy0 + ny * tmax };
    const cz = Math.max(0.5, zk);
    if (g0[0].sid !== QIANZHOU_TERMINAL) occupied.push([Math.min(A.x, B.x) - 8, Math.min(A.y, B.y) - 8, Math.max(A.x, B.x) + 8, Math.max(A.y, B.y) + 8]);
    geo.push({ g0, g, gp, lineIds, nx, ny, A, B, best: tmax - tmin, cz });
  });
  // 画面上已画出的线的点（屏幕坐标，24 像素一格）：站名尽量不压线（审查 LBL-F3），胶囊找穿过它的不停的线（审查 STN-F6）
  const lineCells = new Map<string, [number, number, string, number][]>();
  for (const [id_, P_] of Object.entries(drawn)) {
    const vr = visRange[id_];
    if (!vr || !ST[id_] || ST[id_].opacity < 0.3) continue;
    for (let q = Math.max(0, Math.floor(vr[0])); q <= Math.min(P_.length - 1, Math.ceil(vr[1])); q += 2) {
      const [x, y] = P_[q];
      if (x < -60 || x > W + 60 || y < -60 || y > H + 60) continue;
      const key = `${Math.floor(x / 24)},${Math.floor(y / 24)}`;
      (lineCells.get(key) ?? lineCells.set(key, []).get(key)!).push([x, y, id_, q]);
    }
  }
  const onLine = (b: Box) => {
    for (let cx = Math.floor(b[0] / 24); cx <= Math.floor(b[2] / 24); cx++) for (let cy = Math.floor(b[1] / 24); cy <= Math.floor(b[3] / 24); cy++)
      for (const [x, y] of lineCells.get(`${cx},${cy}`) ?? []) if (x > b[0] + 2 && x < b[2] - 2 && y > b[1] + 2 && y < b[3] - 2) return true;
    return false;
  };
  // 其余分散站位按原有规则，用长圆胶囊连起各线的停靠点。
  const hubMembers = new Map<SP[], { x: number; y: number }[]>();
  for (const e of geo) { const h = hubOf.get(e.g0); if (h && e.lineIds.size === 1) (hubMembers.get(h) ?? hubMembers.set(h, []).get(h)!).push({ x: e.g[0].x, y: e.g[0].y }); }
  const hubBox = new Map<SP[], Box>();
  // 老线路的估点可能把同一站号画在不同路段。改名卡跟离本次改名地点最近的可见站组。
  const renameGroup = new Map<string, SP[]>();
  for (const [sid, { it }] of chgOn) {
    if (it.t !== 'rename') continue;
    let nearest = Infinity;
    for (const { g0, g, lineIds } of geo) {
      if (g0[0].sid !== sid || (hubOf.has(g0) && lineIds.size === 1)) continue;
      for (const p of g) {
        const point = lines[p.id].pts[p.laneI ?? p.i];
        const distance = Math.hypot(point[0] - it.px, point[1] - it.py);
        if (distance < nearest) { nearest = distance; renameGroup.set(sid, g0); }
      }
    }
  }
  const hubNodes: React.ReactNode[] = [];
  geo.forEach(({ g0, g, gp, lineIds, nx, ny, A, B, best, cz }, gi) => {
    if (hubOf.has(g0) && lineIds.size === 1) return; // 分散的停靠点画进主胶囊的长圆里，自己不单独画
    const hm = hubMembers.get(g0);
    if (g0[0].sid === QIANZHOU_TERMINAL && terminalBox && terminalCenter) {
      const [x, y] = terminalCenter;
      hubBox.set(g0, terminalBox);
      // 车头、挡风玻璃、后视镜和前轮组成车站图例；符号始终正向。
      hubNodes.push(<g key="qianzhou-terminal" aria-label="乾州汽车总站" opacity={gp} transform={`translate(${x},${y}) scale(${terminalScale})`}>
        <rect x={-15} y={-15} width={30} height={30} rx={6} fill={TERMINAL_COLOR} stroke="#fff" strokeWidth={2} />
        <path d="M-9 -4v5M9 -4v5M-5 7v3M5 7v3" stroke="#fff" strokeWidth={2.4} strokeLinecap="round" />
        <rect x={-7.5} y={-10} width={15} height={18} rx={3} fill="#fff" />
        <rect x={-5.5} y={-6.5} width={11} height={7.5} rx={1.2} fill={TERMINAL_COLOR} />
        <circle cx={-4.5} cy={4.7} r={1.4} fill={TERMINAL_COLOR} /><circle cx={4.5} cy={4.7} r={1.4} fill={TERMINAL_COLOR} />
      </g>);
    } else if (hm && hm.length) {
      // 长圆：沿所有停靠点的主方向，长度、宽度刚好包住所有点，两头圆
      const pts = [A, B, ...hm];
      const mx_ = pts.reduce((a, q) => a + q.x, 0) / pts.length, my_ = pts.reduce((a, q) => a + q.y, 0) / pts.length;
      let sxx = 0, syy = 0, sxy = 0;
      for (const q of pts) { sxx += (q.x - mx_) ** 2; syy += (q.y - my_) ** 2; sxy += (q.x - mx_) * (q.y - my_); }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(ang), uy = Math.sin(ang);
      let t0 = Infinity, t1 = -Infinity, s0 = Infinity, s1 = -Infinity;
      for (const q of pts) { const t = (q.x - mx_) * ux + (q.y - my_) * uy, sv = -(q.x - mx_) * uy + (q.y - my_) * ux; t0 = Math.min(t0, t); t1 = Math.max(t1, t); s0 = Math.min(s0, sv); s1 = Math.max(s1, sv); }
      const wd = s1 - s0 + 15 * cz, ln = t1 - t0 + 15 * cz, cxh = mx_ + ux * (t0 + t1) / 2 - uy * (s0 + s1) / 2, cyh = my_ + uy * (t0 + t1) / 2 + ux * (s0 + s1) / 2;
      const r_ = Math.min(wd, ln) / 2;
      hubNodes.push(<g key={'hub' + gi} opacity={gp} transform={`translate(${cxh},${cyh}) rotate(${(ang * 180) / Math.PI})`}>
        <rect x={-ln / 2} y={-wd / 2} width={ln} height={wd} rx={r_} fill={INK} />
        <rect x={-ln / 2 + 2.25 * cz} y={-wd / 2 + 2.25 * cz} width={ln - 4.5 * cz} height={wd - 4.5 * cz} rx={Math.max(0, r_ - 2.25 * cz)} fill="#fff" />
      </g>);
      const hw = Math.abs(ux) * ln / 2 + Math.abs(uy) * wd / 2, hh = Math.abs(uy) * ln / 2 + Math.abs(ux) * wd / 2;
      const bx: Box = [cxh - hw, cyh - hh, cxh + hw, cyh + hh];
      hubBox.set(g0, bx);
      occupied.push(bx);
    } else if (lineIds.size >= 2) {
      // 两点重合时也画成短胶囊（线宽方向留一点长度）
      const ext = best < 2 ? 2 : 0;
      const a0 = { x: A.x - nx * ext, y: A.y - ny * ext }, b0 = { x: B.x + nx * ext, y: B.y + ny * ext };
      const len = Math.hypot(b0.x - a0.x, b0.y - a0.y);
      // 中间有线经过但不停（K 线这类）：胶囊在它那里劈开，断口用虚线连起来（审查 STN-F6）
      const cuts: number[] = [];
      if (len > 10) {
        const seen = new Set<string>();
        for (let cx = Math.floor((Math.min(a0.x, b0.x) - 12) / 24); cx <= Math.floor((Math.max(a0.x, b0.x) + 12) / 24); cx++)
          for (let cy = Math.floor((Math.min(a0.y, b0.y) - 12) / 24); cy <= Math.floor((Math.max(a0.y, b0.y) + 12) / 24); cy++)
            for (const [, , id_, q] of lineCells.get(`${cx},${cy}`) ?? []) {
              if (lineIds.has(id_) || lines[id_].parent || seen.has(id_ + q)) continue;
              if (lines[id_].kind === 'zx' && g.some((p) => sameGreenLane(p, id_, q))) continue;
              seen.add(id_ + q);
              const P_ = drawn[id_];
              for (const qq of [q - 2, q - 1, q, q + 1]) {
                if (qq < 0 || qq + 1 >= P_.length) continue;
                const p1 = P_[qq], p2 = P_[qq + 1];
                const rx = b0.x - a0.x, ry = b0.y - a0.y, sx_ = p2[0] - p1[0], sy_ = p2[1] - p1[1], den = rx * sy_ - ry * sx_;
                if (Math.abs(den) < 1e-6) continue;
                const t = ((p1[0] - a0.x) * sy_ - (p1[1] - a0.y) * sx_) / den, u = ((p1[0] - a0.x) * ry - (p1[1] - a0.y) * rx) / den;
                if (t > 0.04 && t < 0.96 && u >= 0 && u <= 1) cuts.push(t);
              }
            }
      }
      cuts.sort((x, y) => x - y);
      const gapT = Math.min(0.2, 7 / Math.max(len, 1));
      const pieces: [number, number][] = [];
      const dashes: [number, number][] = [];
      let t0 = 0;
      for (const t of cuts) {
        if (t - gapT <= t0) continue;
        pieces.push([t0, t - gapT]); dashes.push([t - gapT, t + gapT]); t0 = t + gapT;
      }
      pieces.push([t0, 1]);
      const at = (t: number) => ({ x: a0.x + (b0.x - a0.x) * t, y: a0.y + (b0.y - a0.y) * t });
      stopNodes.push(<g key={'s' + gi} opacity={gp}>
        {dashes.map(([u0, u1], di) => { const p = at(u0), q = at(u1); return <line key={'d' + di} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={INK} strokeWidth={2.4 * cz} strokeDasharray={`${3 * cz} ${2.5 * cz}`} />; })}
        {pieces.map(([u0, u1], pi) => { const p = at(u0), q = at(u1); return <line key={'k' + pi} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke={INK} strokeWidth={15 * cz} strokeLinecap="round" />; })}
        {pieces.map(([u0, u1], pi) => { const p = at(u0), q = at(u1); return <line key={'w' + pi} x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="#fff" strokeWidth={10.5 * cz} strokeLinecap="round" />; })}
      </g>);
    } else {
      stopNodes.push(<circle key={'s' + gi} cx={g[0].x} cy={g[0].y} r={4.6 * cz * gp} fill="#fff" stroke={g[0].color} strokeWidth={2.2 * cz} />);
    }
    // 版本 B：站点变动事件里正在放动画的站（改名、挪位），不是正在画的线上的站也写站名，用红字；撤站的站名在下面打叉的地方写
    const co = HB ? chgOn.get(String(g0[0]?.sid)) : undefined;
    const ownsChange = co?.it.t !== 'rename' || renameGroup.get(g0[0].sid) === g0;
    const chgHere = !!co && ownsChange && co.it.t !== 'remove' && !g.some((p) => p.focus);
    const fp = g.find(activeLabel) ?? g.find((p) => p.focus) ?? hubFocus.get(g0) ?? (chgHere ? g[0] : undefined);
    const sidK = String(g0[0]?.sid);
    // 车站图标（吉首站、吉首东站、湘西边城机场、凤凰古城站）出现以后自带站名，同名的公交站不再写一遍
    const icon = railNames.get(g[0].name);
    if (icon && inFrame(icon) && uiCover(icon) === 0) recordShown(sidK, g[0].name, icon[0], icon[1], true);
    if (fp && zoomIn && fp.pop > 0 && !labeledSid.has(sidK) && !icon) {
      const active = activeLabel(fp);
      // 字锚随站点或胶囊中心平移，固定地图偏移随镜头同比缩放。
      const renaming = chgHere && co?.it.t === 'rename' ? stNameF(sidK) : null;
      const rf0 = renaming?.prev !== undefined ? { name: renaming.prev, t: renaming.u } : renameFrom.get(g0);
      const name = rf0 && rf0.t < 0.5 ? rf0.name : g[0].name;
      const chars = Math.max(name.length, chgHere && rf0 ? Math.max(rf0.name.length, g[0].name.length) : 0);
      const offset = (mode === 'full' ? shotLabelOffset(labelScene, sidK, f) : undefined) ?? stationLabelPlan?.get(sidK);
      if (!offset) return;
      const hb = hubBox.get(g0);
      const mx = hb ? (hb[0] + hb[2]) / 2 : (A.x + B.x) / 2;
      const my = hb ? (hb[1] + hb[3]) / 2 : (A.y + B.y) / 2;
      const zoom = LABEL_MPP / cam.mpp;
      const size = Math.max(16, Math.min(offset.size, offset.size * zoom));
      const sx = mx + offset.x * zoom, sy = my + offset.y * zoom;
      let box = labelBox(sx, sy, offset.anchor, chars, size);
      if (chgHere && rf0) {
        const card = labelBox(sx, sy, offset.anchor, chars, 19);
        box = [card[0] - 10, sy - 17, card[2] + 10, sy + 26];
      }
      const pick = { sx, sy, anchor: offset.anchor, size, box };
      labeledSid.add(sidK);
      if (pick.box[2] < 0 || pick.box[0] > W || pick.box[3] < 0 || pick.box[1] > H) return;
      const uiOp = (1 - clamp(uiCover(pick.box) * 1.6)) * labVis * labelClearOpacity(pick.box, occupied, labelObstacles);
      if (fp.pop * uiOp > 0.5 && inFrame(pick.box) && uiCover(pick.box) === 0 && !overlaps(pick.box) && !onLine(pick.box)) {
        recordShown(sidK, name, pick.sx, pick.sy);
      } else if (active && f % 30 === 0 && mx >= 0 && mx <= W && my >= 0 && my <= H) {
        console.warn(`QA overlap 站名 f=${f} ${fp.id} ${name} sid=${sidK}`);
      }
      if (uiOp > 0.02) {
        placedLabels.push(pick.box);
        const { sx, sy, anchor } = pick;
        if (chgHere && rf0) {
          // 版本 B 改名动画：旧名（灰）被红线划掉、淡出，新名（红）从下面浮上来
          const u = rf0.t, wOld = 19 * rf0.name.length;
          const xs = anchor === 'middle' ? sx - wOld / 2 : anchor === 'start' ? sx : sx - wOld;
          const strike = clamp(u / 0.45), oOld = 1 - clamp((u - 0.5) / 0.3), oNew = clamp((u - 0.45) / 0.4);
          // B 版美化：改名过程中站名衬一块带描边的纸色小卡（比普通站名醒目），换完淡掉
          const wNew = 19 * g[0].name.length, wP = Math.max(wOld, wNew) + 22;
          const xp = anchor === 'middle' ? sx - wP / 2 : anchor === 'start' ? sx - 11 : sx - wP + 11;
          const env = ease(clamp(u / 0.12)) * (1 - ease(clamp((u - 0.85) / 0.15)));
          labelNodes.push(<g key={'t' + gi} opacity={uiOp}>
            {env > 0 && <rect x={xp} y={sy - 15} width={wP} height={32} rx={9} fill="#fffdf8" stroke="#9a3b2a" strokeWidth={1.6} opacity={env} transform={`translate(${xp + wP / 2},${sy + 1}) scale(${0.92 + 0.08 * env}) translate(${-(xp + wP / 2)},${-(sy + 1)})`} />}
            {oOld > 0 && <text x={sx} y={sy + 7} opacity={oOld} textAnchor={anchor} fontFamily={ZH} fontWeight={700} fontSize={19} fill="#6b6156" stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">{rf0.name}</text>}
            {oOld > 0 && strike > 0 && <line x1={xs} y1={sy} x2={xs + wOld * strike} y2={sy} stroke="#c8323c" strokeWidth={2.6} strokeLinecap="round" opacity={oOld} />}
            {oNew > 0 && <text x={sx} y={sy + 7 + (1 - oNew) * 12} opacity={oNew} textAnchor={anchor} fontFamily={ZH} fontWeight={800} fontSize={19} fill="#9a3b2a" stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">{g[0].name}</text>}
          </g>);
        } else {
          labelNodes.push(<text key={'t' + gi} x={sx} y={sy + 7} opacity={fp.pop * uiOp} textAnchor={anchor} fontFamily={ZH} fontWeight={700} fontSize={pick.size}
            fill={chgHere ? '#9a3b2a' : INK} stroke={PAPER} strokeWidth={4} paintOrder="stroke" strokeLinejoin="round">{name}</text>);
        }
      }
    }
  });

  // ---------- 终点站标识 ----------
  const termNodes: React.ReactNode[] = [];
  if (cam.mpp < 7) {
    const scale = Math.max(0.6, zk);
    const offsetScale = 3.2 / cam.mpp;
    const anchors = new Map<string, [number, number][]>();
    for (const { g0, A, B, lineIds } of geo) {
      if (hubOf.has(g0) && lineIds.size === 1) continue;
      const sid = g0[0].sid, hub = hubBox.get(g0);
      const center: [number, number] = hub ? [(hub[0] + hub[2]) / 2, (hub[1] + hub[3]) / 2] : [(A.x + B.x) / 2, (A.y + B.y) / 2];
      (anchors.get(sid) ?? anchors.set(sid, []).get(sid)!).push(center);
    }
    type Badge = { key: string; lab: string; col: string; width: number; sc: number; opacity: number; anchor: [number, number] };
    const visible = new Map<TerminalBadgeSlot, Badge>();
    for (const id of order) {
      const L = lines[id], s = ST[id], P = drawn[id];
      if (L.parent || !P || s.opacity <= 0 || s.retract > 0) continue;
      for (const e of [0, P.length - 1]) {
        const key = id + '/' + e, slot = badgePlan.get(key);
        if (!slot) continue;
        const t = e === 0 ? clamp((f - s.s0) / 10) : clamp((f - s.s0 - s.g) / 8);
        if (t <= 0) continue;
        const world = slot.usesHistory ? stPosF(slot.sid) ?? slot.anchor : slot.anchor;
        let anchor = slot.sid === key ? P[e] : toS(world);
        const points = anchors.get(slot.sid);
        if (slot.sid === QIANZHOU_TERMINAL) anchor = terminalCenter;
        else if (points?.length) {
          const target = anchor;
          anchor = points.reduce((a, b) => Math.hypot(b[0] - target[0], b[1] - target[1]) < Math.hypot(a[0] - target[0], a[1] - target[1]) ? b : a);
        }
        const sc = Easing.out(Easing.back(2))(t) * scale;
        const { label: lab, color: col } = disp(id);
        const previous = visible.get(slot);
        if (!previous || s.opacity * sc > previous.opacity * previous.sc)
          visible.set(slot, { key, lab, col, width: terminalBadgeWidth(lab), sc, opacity: s.opacity, anchor });
      }
    }
    for (const [slot, b] of visible) {
      const x = b.anchor[0] + slot.offset[0] * offsetScale, y = b.anchor[1] + slot.offset[1] * offsetScale;
      const box: Box = [x - (b.width / 2 + 2) * b.sc, y - 16 * b.sc, x + (b.width / 2 + 2) * b.sc, y + 16 * b.sc];
      if (box[0] >= W || box[1] >= H || box[2] <= 0 || box[3] <= 0) continue;
      // 固定牌位与当帧文字、地图符号或面板临时重合时降低透明度。镜头不能改变牌子和站点的相对方位。
      const area = Math.max(1, (box[2] - box[0]) * (box[3] - box[1]));
      let cover = uiCover(box);
      for (const q of occupied) {
        const w = Math.min(box[2], q[2]) - Math.max(box[0], q[0]), h = Math.min(box[3], q[3]) - Math.max(box[1], q[1]);
        if (w > 0 && h > 0) cover = Math.max(cover, w * h / Math.max(1, Math.min(area, (q[2] - q[0]) * (q[3] - q[1]))));
      }
      const opacity = b.opacity * (1 - clamp(cover * 1.6)) * clamp((7 - cam.mpp) / 0.7);
      if (opacity <= 0.02) continue;
      occupied.push(box);
      termNodes.push(<g key={b.key} data-terminus={slot.sid} data-route={b.lab} data-anchor-x={b.anchor[0]} data-anchor-y={b.anchor[1]}
        transform={`translate(${x},${y}) scale(${b.sc})`} opacity={opacity}>
        <rect x={-b.width / 2} y={-14} width={b.width} height={28} rx={6} fill={b.col} stroke="#fff" strokeWidth={2} />
        <text x={0} y={7} textAnchor="middle" fontFamily={NUM} fontWeight={800} fontSize={19} fill="#fff">{b.lab}</text>
      </g>);
    }
  }

  // ---------- 停开点：停运线路收缩时，停开点画红色 × 和"停运" ----------
  const closeMarks: React.ReactNode[] = [];
  // 版本 B 站点变动动画（去站点位置展示，放撤站或变更的动画）：
  // 每个站先出一圈脉冲把它圈出来；撤站在第 14–30 帧打红叉、写「X 撤站」，站点 30–50 帧缩没；挪位画一条虚线箭头，站点沿着滑过去
  if (HB && chgEv && zoomIn) {
    const scr = (q: [number, number]): [number, number] => [(q[0] - cam.x) / cam.mpp + W / 2, (cam.y - q[1]) / cam.mpp + H / 2];
    for (const [sid_, { it, t }] of chgOn) {
      const here = it.t === 'move' ? (stPosF(sid_) ?? [it.px, it.py]) : ([it.px, it.py] as [number, number]);
      const [qx, qy] = scr(here as [number, number]);
      for (const i of [0, 1]) {
        const tt = (t + 6 - i * 10) / 26;
        if (tt > 0 && tt < 1) closeMarks.push(<circle key={'cr' + sid_ + i} cx={qx} cy={qy} r={9 + 30 * tt} fill="none" stroke={it.t === 'remove' ? '#c8323c' : '#9a3b2a'} strokeWidth={2.6} opacity={0.75 * (1 - tt)} />);
      }
      if (it.t === 'remove') {
        const op = clamp((t + 12) / 12) * (1 - clamp((t - 52) / 14));
        if (op <= 0) continue;
        const sc = Easing.out(Easing.back(2))(clamp((t - 14) / 16));
        const strike = clamp((t - 18) / 14), wN = 19 * it.a.length;
        closeMarks.push(<g key={'rm' + sid_} opacity={op}>
          {sc > 0 && <g transform={`translate(${qx},${qy}) scale(${sc})`}>
            <circle r={13} fill="#fff" stroke="#c8323c" strokeWidth={2.6} />
            <path d="M-5.5,-5.5L5.5,5.5M5.5,-5.5L-5.5,5.5" stroke="#c8323c" strokeWidth={3} strokeLinecap="round" />
          </g>}
          <text x={qx + 22} y={qy - 16} fontFamily={ZH} fontWeight={700} fontSize={19} fill="#6b6156" stroke={PAPER} strokeWidth={4} paintOrder="stroke">{it.a}</text>
          {strike > 0 && <line x1={qx + 22} y1={qy - 23} x2={qx + 22 + wN * strike} y2={qy - 23} stroke="#c8323c" strokeWidth={2.6} strokeLinecap="round" />}
          <text x={qx + 22} y={qy + 12} opacity={clamp((t - 22) / 10)} fontFamily={ZH} fontWeight={900} fontSize={19} fill="#c8323c" stroke={PAPER} strokeWidth={4} paintOrder="stroke">撤站</text>
        </g>);
        occupied.push([qx - 14, qy - 36, qx + 30 + wN, qy + 18]);
      } else if (it.t === 'move' && it.nx !== undefined && it.ny !== undefined) {
        const [ox_, oy_] = scr([it.px, it.py]), [nx_, ny_] = scr([it.nx, it.ny]);
        const op = clamp((t - 6) / 10) * (1 - clamp((t - 56) / 14));
        if (op > 0) closeMarks.push(<g key={'mv' + sid_} opacity={op}>
          <line x1={ox_} y1={oy_} x2={nx_} y2={ny_} stroke="#9a3b2a" strokeWidth={2.4} strokeDasharray="6 6" />
          <circle cx={ox_} cy={oy_} r={5} fill="none" stroke="#9a3b2a" strokeWidth={2} strokeDasharray="3 3" />
        </g>);
      }
    }
  }
  for (const id of order) {
    const s = ST[id];
    if (s.retract <= 0 || !drawn[id] || lines[id].parent) continue;
    const P = drawn[id];
    const c = P[Math.floor((P.length - 1) / 2)];
    const sc = Easing.out(Easing.back(2))(clamp(s.retract * 3));
    closeMarks.push(<g key={'x' + id} transform={`translate(${c[0]},${c[1]}) scale(${sc})`} opacity={s.opacity}>
      <circle r={17} fill="#fff" stroke="#c8323c" strokeWidth={3} />
      <path d="M-7,-7L7,7M7,-7L-7,7" stroke="#c8323c" strokeWidth={3.6} strokeLinecap="round" />
      <text x={26} y={8} fontFamily={ZH} fontWeight={900} fontSize={24} fill="#c8323c" stroke={PAPER} strokeWidth={5} paintOrder="stroke">{lines[id].label}路 停运</text>
    </g>);
  }

  // ---------- 面板数据 ----------
  const ev = events[k];
  const inTimeline = f >= introEnd;
  const dateStr = f < introEnd ? '2026+' : f >= fut0 ? '远景' : f >= finalAt ? '2026' : ev.date;
  // 年份前缀："约"是推估年份，"≤"是最迟这一年已经存在
  const approx = dateStr.startsWith('约') || dateStr.startsWith('≤');
  const pre = approx ? dateStr[0] : '';
  const ds = dateStr.replace(/^[约≤]/, '');
  const year = ds.slice(0, 4);
  const monthDay = (date: string) => date.length > 4 && !date.endsWith('年后') ? date.slice(5) : '';
  const md = monthDay(ds);
  // 数字滚动：最近一次换日期的帧、换之前的日期，滚 24 帧
  const dateAtF = (ff: number) => {
    if (ff < introEnd) return '2026+';
    if (ff >= fut0) return '远景';
    if (ff >= finalAt) return '2026';
    let kk = 0;
    while (kk < S.start.length - 1 && ff >= S.start[kk + 1]) kk++;
    return events[kk].date;
  };
  const dChg = f < introEnd ? -1e9 : f >= fut0 ? fut0 : f >= finalAt ? finalAt : Math.max(introEnd, S.start[k]);
  const rollP = clamp((f - dChg) / 24);
  const pds = dateAtF(dChg - 1).replace(/^[约≤]/, '');
  const pYear = pds.slice(0, 4), pMd = monthDay(pds);
  const tf = f - S.start[k];
  const EVD = S.dur[k];
  // 打字机：旧字 8 帧删完，新字每帧 1.5 个
  // 事件条：一个事件里有几条线、或者是改线时，每画一条线就写清这条线是开通、延长、改线还是缩短
  const lineText = (kk: number, id: string) => {
    const e = events[kk], sl = S.slots[id], n = S.lineOrder[kk].length;
    const m = sl.morph ?? sl.chg;
    const act = !m ? (e.act ?? '开通') : m.gr && m.ga ? '改线' : m.ga ? '延长' : m.gr ? '缩短' : '走向不变';
    if (n <= 1) return e.text; // 单条线的事件，事件文字本身已经写清楚（如"8路改线"）
    // 一个事件里有几条线：事件条只写正在画的这一条（不要把整个事件标题一起写）
    const lab = disp(id).label;
    // 数字或 K 编号写"X路"；社区巴士写"社区巴士 Sx"；花垣机场公交、机场巴士、城乡专线这类用完整线路名
    // （审查 EVT-F7：同一条线前后要写成同一个名字，「城乡8」和「城乡专线8路」观众看不出是一条线）
    const raw = lines[id].line.replace(/^吉首/, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
    const nm = lab.endsWith('支') ? `${lab.slice(0, -1)}路支线` : /^S\d+$/.test(lab) ? `社区巴士 ${lab} ` : /^K?\d+$/.test(lab) ? `${lab}路` : (LNAME[raw] ?? raw);
    return `${nm}${act}`;
  };
  const textAt = (ff: number): { text: string; t0: number; id?: string } => {
    let kk = 0;
    while (kk < S.start.length - 1 && ff >= S.start[kk + 1]) kk++;
    if (ff < introEnd) return { text: '', t0: 0 };
    if (ff >= fut3) return { text: '凤凰磁浮北延，更名湘西州旅游 1 号线 [预测线路走向]', t0: fut3 };
    if (ff >= fut2) return { text: '原焦柳铁路城区段改建轨道交通 1 号线 [预测线路走向]', t0: fut2 };
    if (ff >= fut1) return { text: '焦柳铁路吉首段东移，周家寨—吉首东站—湘泉 [预测线路走向]', t0: fut1 };
    if (ff >= fut0) return { text: '远景预测', t0: fut0 };
    if (ff >= credAt) return { text: '数据与文献来源', t0: credAt };
    if (ff >= finalAt) return { text: '2026 年现行线网', t0: finalAt };
    const seq = S.lineOrder[kk];
    // 版本 B 站点变动事件：正在放哪个站就写哪个站（「某某 更名为 某某」「某某 撤站」「某某 站点挪位」）
    const ec = events[kk];
    if (ec.stchg && ec.stchg.length) {
      let ci = 0;
      ec.stchg.forEach((it_, i_) => { if (ff >= (S.chgAt[it_.id] ?? Infinity) - 12) ci = i_; });
      const it = ec.stchg[ci];
      return { text: it.t === 'rename' ? `${it.a} 更名为 ${it.b}` : it.t === 'remove' ? `${it.a} 撤站` : `${it.a} 站点挪位`, t0: ci === 0 ? S.start[kk] : S.chgAt[it.id] - 12 };
    }
    // 高铁、机场这类先放开通效果的事件（审查 EVT-F1）：效果期间写开通本身（title），第一条配套线开始画才切到线路
    const e0 = events[kk], lead = e0.rail && seq.length ? S.slots[seq[0]].s0 : -Infinity;
    if (ff < lead) return { text: e0.title ?? e0.text, t0: S.start[kk] };
    const sw = (id: string) => { const i = seq.indexOf(id); if (!i) return e0.rail ? lead : S.start[kk]; const p = S.slots[seq[i - 1]]; return p.s0 + p.g; };
    const cur = seq.filter((id) => sw(id) <= ff).pop();
    if (!cur) return { text: events[kk].text, t0: S.start[kk] };
    const i = seq.indexOf(cur);
    return { text: lineText(kk, cur), t0: sw(cur), id: cur };
  };
  // 事件条信息排版（B 版美化）：事件文字开头的「（起点—终点）」和结尾的「[预测线路走向]」拆成副信息，跟在主标题后面用小一号的灰字；
  // 打字机按「主标题｜副信息」的顺序打，渲染时在「｜」处分开
  const evFmt = (t: string) => {
    let m = t.match(/^（([^）]+)）\s*(.+)$/);
    if (m) return `${m[2]}｜${m[1]}`;
    m = t.match(/^(.+?)\s*\[(.+)\]$/);
    if (m) return `${m[1]}｜${m[2]}`;
    return t;
  };
  const nowT0 = textAt(f), prevT0 = textAt(nowT0.t0 - 1);
  const nowT = { ...nowT0, text: evFmt(nowT0.text) }, prevT = { ...prevT0, text: evFmt(prevT0.text) };
  const tt = f - nowT.t0;
  const evText = nowT.text;
  // 打字机：旧字 8 帧删完，新字每帧 1.5 个
  const typed = inTimeline ? (tt < 8 && prevT.text && prevT.text !== nowT.text ? prevT.text.slice(0, Math.floor(prevT.text.length * (1 - tt / 8))) : evText.slice(0, Math.floor((tt - (prevT.text !== nowT.text ? 8 : 0)) * 1.5))) : evText;
  // 徽标跟着正在画的那条线换
  const drawing = nowT.id; // 徽标和事件条文字同一时刻切换
  const dl = drawing ? lines[drawing] : null;
  // 车辆标签：打字打完后淡入（单线事件用事件里唯一那条线）
  const vehTag = f < finalAt && f >= introEnd ? ev.veh ?? (drawing ? VEH[drawing] : undefined) : undefined;
  const vehOp = clamp((tt - 8 - evText.length / 1.5) / 10);
  const badge = f >= fut3 ? { b: '旅1', c: '#8b5a2b' } : f >= fut2 ? { b: '轨1', c: '#0097a7' } : f >= fut1 ? { b: '铁路', c: '#6f675c' } : f >= fut0 ? { b: '预测', c: '#4a4038' } : f >= finalAt ? { b: '全网', c: '#4a4038' } : dl && drawing && !ev.fleet ? { b: disp(drawing).label, c: disp(drawing).color } : { b: ev.badge, c: ev.color };
  // 徽标顺序固定（审查 UI1-4）：数字线按编号，然后 K 线、S 线，最后其余；专线行按编号
  const chipKey = (l: string): [number, number, string] => { const n = parseInt(l); if (!isNaN(n)) return [0, n, l]; if (/^K\d+/.test(l)) return [1, parseInt(l.slice(1)), l]; if (/^S\d+/.test(l)) return [2, parseInt(l.slice(1)), l]; return [3, 0, l]; };
  const chipCmp = (a: string, b: string) => { const A = chipKey(a), B = chipKey(b); return A[0] - B[0] || A[1] - B[1] || A[2].localeCompare(B[2]); };
  const chips = [...labels.entries()].filter(([l]) => !l.startsWith('zx')).sort((a, b) => chipCmp(a[0], b[0]));
  const zchips = [...labels.entries()].filter(([l]) => l.startsWith('zx')).sort((a, b) => chipCmp(a[0].slice(2).replace(/^专/, ''), b[0].slice(2).replace(/^专/, '')));
  const lineCount = chips.length + zchips.length;

  // ---------- 远景段：公交线网淡到三成，突出轨道交通 ----------
  const busDim = mode === 'clip' ? 1 : 1 - 0.7 * clamp((f - fut1) / 30);

  // ---------- 来源页的虚化和淡入淡出 ----------
  // 来源页之后先放"远景预测"标题（先写预测标题再开始预测内容），底图保持虚化，标题淡出时恢复
  const credOp = mode === 'clip' ? 0 : clamp((f - credAt) / 30) * (1 - clamp((f - fut0 + 25) / 25));
  const futTitle = mode === 'clip' ? 0 : clamp((f - fut0 + 10) / 20) * (1 - clamp((f - fut1 + 20) / 20));
  // 虚化和面板隐藏用一个覆盖整段（来源页 → 远景标题）的系数：以前取两段文字透明度的较大值，
  // 两段首尾相接处同时为 0，底图在切歌那一刻清楚约 1 秒、面板闪回（审查 BGM-F3）
  const credIn = mode === 'clip' ? 0 : clamp((f - credAt) / 30) * (1 - clamp((f - fut1 + 20) / 20));
  const blurPx = 9 * credIn;

  // ---------- 开题 ----------
  const cloudOp = f < introEnd ? clamp(1 - (f - 80) / 45) : 0;
  const titleIn = f < introEnd ? ease(clamp((f - 120) / 25)) * (1 - ease(clamp((f - 250) / 25))) : 0;
  const uiIn = f < introEnd ? clamp((f - 110) / 20) : 1;
  // 片尾界面淡出：拉远到全网时事件条、面板、徽标条、缩略图 2 秒内淡掉，只留地图
  const endFade = mode === 'clip' ? 0 : clamp((f - endAt) / 60);
  const endCard = mode === 'clip' ? 0 : clamp((f - endAt - 240) / 40);
  const panelOp = (f < introEnd ? uiIn : 1) * (1 - credIn) * (1 - endFade); // 来源页期间左侧面板淡出，不压来源框

  // 右上缩略图：鱼眼投影 + 弹簧取景（见上面 mm）
  const mmNodes: React.ReactNode[] = [];
  if (mm) {
    const fi = Math.max(0, Math.min(mm.V.length / 3 - 1, f));
    const vx = mm.V[fi * 3], vy = mm.V[fi * 3 + 1], vs = Math.exp(mm.V[fi * 3 + 2]);
    const toM = (q: [number, number]) => [MMW / 2 + (q[0] - vx) / vs, MMH / 2 - (q[1] - vy) / vs] as [number, number];
    // 铁路（开通动画开始 20 帧后淡入）、磁浮
    for (const rl of ['jiaoliu', 'hsr', 'maglev'] as const) {
      const t0 = S.railAt[rl];
      if (t0 === undefined || f < t0 + 20 || f < introEnd) continue;
      const op = clamp((f - t0 - 20) / 30), P = mm.rails[rl].map(toM);
      mmNodes.push(<g key={'mr' + rl} opacity={op}>
        <path d={pathD(P)} fill="none" stroke={RAIL_STYLE[rl].color} strokeWidth={rl === 'hsr' ? 2.6 : 2.2} strokeLinecap="round" strokeLinejoin="round" />
        {rl !== 'maglev' && <path d={pathD(P)} fill="none" stroke="#fffdf8" strokeWidth={0.9} strokeDasharray={rl === 'jiaoliu' ? '3 3' : undefined} />}
      </g>);
    }
    // 公交线：灰色在下、实色在上，当前在画的线最上面加粗带白边
    const mids = order.filter((id) => !lines[id].parent && mm.sm[id]?.q.length);
    for (const pass of [0, 1, 2]) for (const id of mids) {
      const L = lines[id], s_ = ST[id];
      if (!s_ || s_.opacity <= 0.01) continue;
      const layer = drawLayer[id];
      if (layer !== pass) continue;
      const { q: P, qo } = mm.sm[id], [lo, hi] = visRange[id];
      const seg: [number, number][] = [];
      for (let j = 0; j < P.length - 1 && qo[j] < hi; j++) {
        if (qo[j + 1] <= lo) continue;
        const at = (t: number): [number, number] => {
          const u = clamp((t - qo[j]) / Math.max(qo[j + 1] - qo[j], 1e-9));
          return [P[j][0] + (P[j + 1][0] - P[j][0]) * u, P[j][1] + (P[j + 1][1] - P[j][1]) * u];
        };
        if (!seg.length) seg.push(at(lo));
        seg.push(at(hi));
      }
      if (seg.length < 2) continue;
      const dd = pathD(seg.map(toM));
      const col = mix(L.kind === 'zx' ? '#1fa64e' : L.color, '#9a948a', s_.gray);
      mmNodes.push(<g key={'m' + id} opacity={s_.opacity * (s_.gray ? 0.35 : 1)}>
        {layer === 2 && <path d={dd} fill="none" stroke="#fffdf8" strokeWidth={5.4} strokeLinecap="round" strokeLinejoin="round" />}
        <path d={dd} fill="none" stroke={col} strokeWidth={layer === 2 ? 3.2 : 1.9} strokeLinecap="round" strokeLinejoin="round" />
      </g>);
    }
    // 远景线（远景段）：按各自画线进度，虚线
    if (f >= fut1) {
      const prog = [uRel(f), uMet(f), uTour(f)];
      const cols = ['#6f675c', '#0f8f87', '#8b5a2b'];
      mm.futL.slice(0, 3).forEach((P, i) => {
        const n = Math.floor((P.length - 1) * clamp(prog[i]));
        if (n < 1) return;
        mmNodes.push(<path key={'mf' + i} d={pathD(P.slice(0, n + 1).map(toM))} fill="none" stroke={cols[i]} strokeWidth={2.4} strokeDasharray="4 3" strokeLinecap="round" />);
      });
    }
    // 主画面取景框：四条边各取 12 个点，按同一投影弯成曲边框
    const hx = 960 * cam.mpp, hy = 540 * cam.mpp, Q: [number, number][] = [];
    const cx_ = cam.x, cy_ = cam.y;
    for (const [ax, ay, bx, by] of [[-1, 1, 1, 1], [1, 1, 1, -1], [1, -1, -1, -1], [-1, -1, -1, 1]]) {
      for (let q = 0; q < 12; q++) { const t = q / 12; Q.push(toM(mm.warp([cx_ + (ax + (bx - ax) * t) * hx, cy_ + (ay + (by - ay) * t) * hy]))); }
    }
    mmNodes.push(<path key="mview" d={pathD(Q) + 'Z'} fill="rgba(74,64,56,0.07)" stroke={INK} strokeWidth={1.6} strokeLinejoin="round" />);
  }

  return (
    <AbsoluteFill style={{ background: PAPER, overflow: 'hidden' }}>
      <AbsoluteFill style={{ filter: blurPx > 0.1 ? `blur(${blurPx}px)` : undefined }}>
      <Pyramid levels={d.wideLv} cam={cam} />
      {cam.mpp < 9 && <Pyramid levels={d.coreLv} cam={cam} opacity={clamp((9 - cam.mpp) / 2)} />}
      <svg width={W} height={H} style={{ position: 'absolute', inset: 0 }}>
        {railNodes}
        <g opacity={busDim}>{layers.map((paths, i) => <g key={i}>{paths}{arrows[i]}</g>)}</g>
        <g opacity={stopOp * busDim}>{hubNodes}{stopNodes}</g>
        <g opacity={busDim}>{labelNodes}</g>
        <g opacity={busDim}>{termNodes}</g>
        {closeMarks}
        {railIcons}
        {futNodes}
      </svg>
      </AbsoluteFill>

      {/* 远景预测标题 */}
      {futTitle > 0 && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', opacity: futTitle }}>
          <div style={{ fontFamily: ZH, fontWeight: 900, fontSize: 108, color: INK, letterSpacing: 12, transform: `scale(${0.96 + 0.04 * futTitle})`, textShadow: `0 0 18px ${PAPER}, 0 0 8px ${PAPER}` }}>远景预测</div>
          <div style={{ marginTop: 22, fontFamily: ZH, fontWeight: 700, fontSize: 30, color: '#6b6156', textShadow: `0 0 10px ${PAPER}` }}>以下线路走向根据规划设想绘制，仅为预测</div>
        </div>
      )}

      {/* 数据与文献来源（底图虚化） */}
      {credOp > 0 && (
        <div style={{ position: 'absolute', left: 180, right: 180, top: 150, opacity: credOp, background: 'rgba(252,248,240,0.88)', borderRadius: 24, padding: '40px 56px', boxShadow: '0 8px 40px rgba(60,40,20,0.18)' }}>
          <div style={{ fontFamily: ZH, fontWeight: 900, fontSize: 44, color: INK, marginBottom: 26 }}>数据与文献来源</div>
          {SOURCES.map(([k, v]) => [k, k === '音乐' ? musicCredit(fut0 / 30) : v]).map(([k, v]) => (
            <div key={k} style={{ display: 'flex', gap: 22, marginBottom: 18, fontFamily: ZH, fontSize: 24, lineHeight: 1.55, color: INK }}>
              <div style={{ minWidth: 120, fontWeight: 900, color: '#9a3b2a' }}>{k}</div>
              <div>{v}</div>
            </div>
          ))}
        </div>
      )}

      {/* 站名云 */}
      {cloudOp > 0 && (
        <div style={{ position: 'absolute', inset: 0, opacity: cloudOp }}>
          {cloud.map((c, i) => {
            const fs = (c.s * 4.2) / cam.mpp;
            const x = (c.x - cam.x) / cam.mpp + W / 2, y = (cam.y - c.y) / cam.mpp + H / 2;
            if (fs < 3 || x < -800 || x > W + 200 || y < -300 || y > H + 300) return null;
            return <div key={i} style={{ position: 'absolute', left: x, top: y, transform: 'translate(-50%,-50%)', fontFamily: ZH, fontWeight: 900, fontSize: fs, color: c.c, whiteSpace: 'nowrap', textShadow: `0 0 ${fs * 0.08}px #fff` }}>{c.n}</div>;
          })}
        </div>
      )}

      {/* 片名 */}
      {titleIn > 0 && (
        <div style={{ position: 'absolute', left: 0, right: 0, top: 90 - (1 - titleIn) * 40, opacity: titleIn, textAlign: 'center' }}>
          <div style={{ fontFamily: ZH, fontWeight: 900, fontStyle: 'italic', fontSize: 150, lineHeight: 1, color: '#9a3b2a', letterSpacing: 6, WebkitTextStroke: '3px #fff', textShadow: '0 6px 18px rgba(60,30,10,0.25)' }}>吉首公交</div>
          <div style={{ marginTop: 18, display: 'inline-block', background: '#4a4038', color: '#fff', fontFamily: ZH, fontWeight: 700, fontSize: 38, padding: '8px 22px', borderRadius: 6 }}>吉首公交发展史（1975—2026+）</div>
        </div>
      )}

      {/* 片尾卡：地图淡成底色，片名、年份、感谢观看；最后 20 帧整体淡出 */}
      {endCard > 0 && (
        <AbsoluteFill style={{ background: PAPER, opacity: 0.9 * endCard, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <div style={{ fontFamily: ZH, fontWeight: 900, fontSize: 96, color: INK, letterSpacing: 10, opacity: endCard, transform: `translateY(${(1 - endCard) * 12}px)` }}>吉首公交发展史</div>
          <div style={{ marginTop: 18, fontFamily: NUM, fontWeight: 800, fontSize: 44, color: '#6b6156', opacity: clamp((f - endAt - 260) / 30) }}>1975—2026+</div>
          <div style={{ marginTop: 40, fontFamily: ZH, fontWeight: 700, fontSize: 32, color: INK, opacity: clamp((f - endAt - 300) / 30) }}>感谢观看</div>
        </AbsoluteFill>
      )}
      {mode !== 'clip' && f >= endAt + 430 && <AbsoluteFill style={{ background: PAPER, opacity: clamp((f - endAt - 430) / 20) }} />}

      {/* 事件条 */}
      {inTimeline || f >= finalAt ? (
        <div style={{ position: 'absolute', left: 24, top: 24, height: 72, display: 'flex', alignItems: 'center', gap: 16, padding: '0 28px 0 10px', borderRadius: 16, background: 'rgba(252,248,240,0.92)', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', opacity: 1 - endFade }}>
          <div style={{ minWidth: 96, height: 54, borderRadius: 10, background: badge.c, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: NUM, fontWeight: 800, fontSize: badge.b.length > 2 ? 24 : 32, padding: '0 10px' }}>{badge.b}</div>
          <div style={{ fontFamily: ZH, fontSize: 27, fontWeight: 700, color: INK, minWidth: 40, display: 'flex', alignItems: 'baseline', gap: 14, whiteSpace: 'nowrap' }}>
            <span>{typed.split('｜')[0]}</span>
            {typed.includes('｜') && <span style={{ fontSize: 21, fontWeight: 500, color: '#7a6f62', letterSpacing: 1 }}>{typed.split('｜')[1].replace(/—/g, ' — ')}</span>}
          </div>
          {vehTag && <div style={{ height: 36, borderRadius: 8, background: badge.c, color: '#fff', display: 'flex', alignItems: 'center', fontFamily: ZH, fontWeight: 800, fontSize: 19, padding: '0 12px', opacity: vehOp, transform: `translateX(${(1 - vehOp) * -8}px)` }}>{vehTag}</div>}
        </div>
      ) : null}

      {/* 左侧数据面板 */}
      <div style={{ position: 'absolute', left: 0, top: 380, display: 'flex', flexDirection: 'column', gap: 10, opacity: panelOp }}>
        <Panel w={300} h={74} cut={30}>
          <span style={{ fontFamily: NUM, fontWeight: 800, fontSize: 50, color: INK }}>{km.toFixed(1)}</span>
          <span style={{ fontFamily: NUM, fontSize: 22, color: INK }}>km</span>
        </Panel>
        <Panel w={230} h={56} cut={24}>
          <span style={{ fontFamily: NUM, fontWeight: 800, fontSize: 36, color: INK }}>{lineCount}</span>
          <span style={{ fontFamily: ZH, fontSize: 17, color: '#6b6156' }}>条线路</span>
        </Panel>
        <Panel w={410} h={132} cut={44}>
          {approx && <span style={{ fontFamily: ZH, fontWeight: 900, fontSize: 30, color: '#9a3b2a' }}>{pre}</span>}
          <Roll v={year} prev={pYear} p={rollP} style={{ fontFamily: NUM, fontWeight: 800, fontSize: 112, color: INK, letterSpacing: -2 }} />
          <span style={{ fontFamily: ZH, fontWeight: 900, fontSize: 28, color: INK, alignSelf: 'flex-start', marginTop: 22 }}>{dateStr.endsWith('+') ? '+' : dateStr === '远景' ? '' : dateStr.endsWith('年后') ? '年后' : '年'}</span>
        </Panel>
        {(md || (pMd && rollP < 1)) && (
          <div style={{ opacity: md ? (pMd ? 1 : ease(rollP)) : 1 - ease(rollP) }}>
            <Panel w={250} h={66} cut={28}>
              <Roll v={md || pMd} prev={md ? pMd || md : pMd} p={md ? rollP : 1} style={{ fontFamily: NUM, fontWeight: 800, fontSize: 46, color: INK }} />
            </Panel>
          </div>
        )}
      </div>

      {/* 右上缩略图 */}
      <div style={{ position: 'absolute', right: 24, top: 24, width: 300, height: 230, borderRadius: 18, background: 'rgba(252,248,240,0.92)', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', overflow: 'hidden', opacity: f < introEnd ? 0 : clamp((f - introEnd - 10) / 20) * (1 - credIn) * (1 - endFade) }}>
        <svg width={MMW} height={MMH}>{mmNodes}</svg>
      </div>

      {/* 冷知识字幕 */}
      {inTimeline && f < finalAt && ev.note && tf > 40 && (
        // 说明字幕（B 版美化，审查 UI1-7）：纸色小卡 + 左侧当前事件颜色竖条，正体，地图上更好读
        <div style={{ position: 'absolute', left: 32, bottom: zchips.length ? 158 : 102, display: 'flex', alignItems: 'stretch', borderRadius: 10, overflow: 'hidden', background: 'rgba(252,248,240,0.9)', boxShadow: '0 2px 10px rgba(60,40,20,0.10)', opacity: clamp((tf - 40) / 10) * clamp((EVD - tf) / 10), transform: `translateY(${(1 - ease(clamp((tf - 40) / 12))) * 8}px)` }}>
          <div style={{ width: 6, background: ev.color }} />
          <div style={{ padding: '7px 18px 8px 14px', fontFamily: ZH, fontSize: 25, fontWeight: 700, color: INK, letterSpacing: 0.5 }}>{ev.note}</div>
        </div>
      )}

      {/* 底部徽标条 */}
      <div style={{ position: 'absolute', left: 24, right: 24, bottom: 18, height: 64, borderRadius: 14, background: 'rgba(252,248,240,0.94)', display: 'flex', alignItems: 'center', gap: 6, padding: '0 14px', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', opacity: panelOp }}>
        {chips.map(([l, c]) => (
          // 线路号下面写里程（照设计稿 B，徽标下面显示里程）
          <div key={l} style={{ minWidth: 48, height: 50, borderRadius: 8, background: c, color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: NUM, fontWeight: 800, padding: '0 6px', lineHeight: 1 }}>
            <div style={{ fontSize: l.length > 3 ? 14 : 20 }}>{l}</div>
            <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.9, marginTop: 3 }}>{(labelKm.get(l) ?? 0).toFixed(1)}</div>
          </div>
        ))}
        {(['jiaoliu', 'hsr', 'airport', 'maglev'] as const).some((rl) => S.railAt[rl] !== undefined && f >= S.railAt[rl] + 20 && f >= introEnd) && <div style={{ width: 1, height: 40, background: '#e0d7c8', margin: '0 8px' }} />}
        {/* 远景段画出来的轨道线也进线路栏（） */}
        {mode !== 'clip' && ([[fut2 + MV_M, '轨1', '#0097a7'], [fut3 + MV_T, '旅1', '#8b5a2b']] as [number, string, string][]).filter(([t0]) => f >= t0).map(([, l, c]) => (
          <div key={l} style={{ minWidth: 48, height: 50, borderRadius: 8, background: c, color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: ZH, fontWeight: 800, padding: '0 6px', lineHeight: 1 }}>
            <div style={{ fontSize: 18 }}>{l}</div>
            <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.9, marginTop: 3, fontFamily: NUM }}>{l === '轨1' ? (futT!.metKm * clamp(uMet(f))).toFixed(1) : (futT!.tourKm * clamp(uTour(f))).toFixed(1)}</div>
          </div>
        ))}
        {(['jiaoliu', 'hsr', 'airport', 'maglev'] as const).filter((rl) => S.railAt[rl] !== undefined && f >= S.railAt[rl] + 20 && f >= introEnd).map((rl) => rl === 'maglev' ? (
          // 磁浮写字（下面应该显示磁浮两个字）
          <div key={rl} style={{ minWidth: 46, height: 46, borderRadius: 8, background: RAIL_STYLE[rl].color, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: ZH, fontWeight: 800, fontSize: 17, padding: '0 8px' }}>磁浮</div>
        ) : (
          <div key={rl} style={{ width: 46, height: 46, borderRadius: 8, background: RAIL_STYLE[rl].color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <svg width={28} height={28} viewBox="0 0 24 24">{rl === 'airport' ? <path d={PLANE} fill="#fff" /> : <path d={RAIL_STYLE[rl].glyph} fill="none" stroke="#fff" strokeWidth={2} />}</svg>
          </div>
        ))}
      </div>
      {/* 专线单独一行，在徽标条上方、向左靠（现行全网时一行放不下） */}
      {zchips.length > 0 && (
        <div style={{ position: 'absolute', left: 24, bottom: 90, height: 56, borderRadius: 12, background: 'rgba(252,248,240,0.94)', display: 'flex', alignItems: 'center', gap: 6, padding: '0 10px', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', opacity: panelOp }}>
          {zchips.map(([l]) => (
            <div key={l} style={{ minWidth: 42, height: 44, borderRadius: 8, background: '#1fa64e', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: NUM, fontWeight: 800, padding: '0 7px', whiteSpace: 'nowrap', lineHeight: 1 }}>
              <div style={{ fontSize: l.length > 4 ? 13 : 16 }}>{l.slice(2)}</div>
              <div style={{ fontSize: 10, fontWeight: 600, opacity: 0.9, marginTop: 3 }}>{(labelKm.get(l) ?? 0).toFixed(1)}</div>
            </div>
          ))}
        </div>
      )}
    </AbsoluteFill>
  );
};
