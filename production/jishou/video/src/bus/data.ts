// 线路数据：public/lines.json（tools/export_video_data.py 导出）。坐标是米，x 向东、y 向北，原点 109.70E 28.27N。
import { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, staticFile } from 'remotion';

export type Seg = [number, number, string[], number]; // [起, 止, 同走线路(按左右顺序), 参照方向符号]
export type Stop = { name: string; raw: string; i: number; hist: { name: string; until?: string }[]; sid?: number; ax?: number; ay?: number; implied?: boolean };
export type LineV = {
  line: string;
  era: string;
  label: string;
  kind: 'city' | 'zx';
  color: string;
  pts: [number, number][];
  nrm: [number, number][];
  runs: [number, number, number][]; // [起, 止, segs 下标]，下标是 pts 上的
  segs: Seg[];
  // 共用绿轨：[本线首点，参考线 id，本线连续各点在参考折线上的小数下标]。
  greenTrack?: [number, string, number[]][];
  stops: Stop[];
  parent?: string; // 回程分支归属的线路
  fork?: number; // 分支在主线 pts 上的分开 / 合并下标
  merge?: number;
  branches?: string[];
};
export type Lines = Record<string, LineV & { segOf: Int32Array; len: number; cum: Float64Array; tcum: Float64Array }>;

// 同路的专线在显示时直接沿用同一条已偏移的轨道。原路径下标仍用于站点、画线进度和里程。
type TrackPoint = [number, number];
export function alignGreenTrack(line: LineV, own: TrackPoint[], getPath: (id: string) => TrackPoint[]): TrackPoint[] {
  if (!line.greenTrack?.length) return own;
  const path = own.slice();
  let last = -1;
  // 分岔外约 48 米内平滑接回自己的走向。短间隙在前后两个锚点的位移之间插值。
  const bridgeGap = (left: number, right: number) => {
    const blend = 8; // 轨道采样约 6 米
    const scale = Math.min(blend, right - left);
    for (let i = left + 1; i < right; i++) {
      const a = left >= 0 ? Math.max(0, 1 - (i - left) / scale) : 0;
      const b = right < path.length ? Math.max(0, 1 - (right - i) / scale) : 0;
      if (a || b) path[i] = [
        own[i][0] + (a ? a * (path[left][0] - own[left][0]) : 0) + (b ? b * (path[right][0] - own[right][0]) : 0),
        own[i][1] + (a ? a * (path[left][1] - own[left][1]) : 0) + (b ? b * (path[right][1] - own[right][1]) : 0),
      ];
    }
  };
  for (const [start, id, positions] of line.greenTrack) {
    const ref = getPath(id);
    positions.forEach((q, j) => {
      const k = Math.min(Math.floor(q), ref.length - 2), t = q - k;
      path[start + j] = [ref[k][0] + t * (ref[k + 1][0] - ref[k][0]), ref[k][1] + t * (ref[k + 1][1] - ref[k][1])];
    });
    bridgeGap(last, start);
    last = start + positions.length - 1;
  }
  bridgeGap(last, path.length);
  return path;
}

// 底图一级（tools/basemap_pyramid.py 写 basemap/<层>_levels.json）：dir 是瓦片目录，第 0 级是原层，往后每级每像素米数翻倍
export type Basemap = { dir: string; x0: number; y1: number; mpp: number; tile: number; cols: number; rows: number };

export type Rail = { jiaoliu: [number, number][]; hsr: [number, number][]; maglev: [number, number][]; maglev_stops: { name: string; xy: [number, number] }[]; stations: Record<string, [number, number]> };
export type FutStop = { name: string; i: number; transfer: boolean };
export type Future = {
  relocate: { pts: [number, number][]; stops: FutStop[] };
  metro1: { name: string; pts: [number, number][]; stops: FutStop[] };
  tour1: { name: string; pts: [number, number][]; stops: FutStop[]; under: [number, number][] };
};
// 版本 B 的站点年份表（tools/history_stops.py 写 public/stations.json；版本 A 是空表）：每个站各年代的名字、位置、撤站年份
export type StYear = {
  n: [string, number, boolean][];
  p: [number, number, number][];
  siteAtRename?: number[]; // 改名时开始采用新资料定位的年份
  movePaths?: [number, number, number][][]; // 每次迁站沿路的 [x, y, 路程比例]
  first: number;
  rm: number | null;
};
export type StChange = { id: string; y: number; k: string; t: 'rename' | 'move' | 'remove'; a: string; b: string; e: boolean; show: boolean };
export type StHist = { stations: Record<string, StYear>; changes: StChange[] };
let cache: { lines: Lines; core: Basemap; wide: Basemap; coreLv: Basemap[]; wideLv: Basemap[]; rail: Rail; future: Future; st: StHist } | null = null;

async function readAsset(file: string) {
  try {
    const response = await fetch(staticFile(file));
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`);
    return await response.json();
  } catch (error) {
    throw new Error(`无法加载 ${file}，请核对 Remotion 的 public 目录及 JSON 文件：${error instanceof Error ? error.message : String(error)}`);
  }
}

export const useBusData = () => {
  const [d, setD] = useState(cache);
  const [handle] = useState(() => (cache ? null : delayRender('加载线路数据')));
  useEffect(() => {
    if (cache) {
      setD(cache);
      if (handle !== null) continueRender(handle);
      return;
    }
    Promise.all([
      readAsset('lines.json'), readAsset('basemap/core_levels.json'), readAsset('basemap/region_levels.json'),
      readAsset('rail.json'), readAsset('future.json'), readAsset('stations.json'),
    ]).then(([raw, coreLv, wideLv, rail, future, st]) => {
      const lines: Lines = {};
      for (const [id, v] of Object.entries(raw as Record<string, LineV>)) {
        const n = v.pts.length;
        const segOf = new Int32Array(n);
        for (const [a, b, s] of v.runs) for (let k = a; k <= b; k++) segOf[k] = s;
        const cum = new Float64Array(n);
        for (let k = 1; k < n; k++) cum[k] = cum[k - 1] + Math.hypot(v.pts[k][0] - v.pts[k - 1][0], v.pts[k][1] - v.pts[k - 1][1]);
        // 有效长度（画线用时）：离最近的站 400 米内原速，越远越快，1200 米外 4 倍速（和 export_video_data.py 的 eff_len 一致）
        const sc = v.stops.map((st) => cum[st.i]);
        const tcum = new Float64Array(n);
        for (let k = 1; k < n; k++) {
          let dstop = sc.length ? Infinity : 1e9;
          for (const c of sc) dstop = Math.min(dstop, Math.abs(cum[k] - c));
          const fac = 1 + 3 * Math.max(0, Math.min(1, (dstop - 400) / 800));
          tcum[k] = tcum[k - 1] + (cum[k] - cum[k - 1]) / fac;
        }
        lines[id] = { ...v, segOf, cum, len: cum[n - 1], tcum };
      }
      const cl = coreLv as Basemap[], wl = wideLv as Basemap[];
      cache = { lines, core: cl[0], wide: wl[0], coreLv: cl, wideLv: wl, rail, future, st: st as StHist };
      setD(cache);
      if (handle !== null) continueRender(handle);
    }).catch((error: Error) => cancelRender(error));
  }, [handle]);
  return d;
};

/** 画线时间比例 → 距离比例（按有效长度换算，没站的路段走得快） */
export const t2d = (L: { tcum: Float64Array; cum: Float64Array; len: number }, u: number) => {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  const n = L.tcum.length, T = u * L.tcum[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (L.tcum[m] < T) lo = m; else hi = m; }
  const a = (T - L.tcum[lo]) / Math.max(L.tcum[hi] - L.tcum[lo], 1e-9);
  return (L.cum[lo] + (L.cum[hi] - L.cum[lo]) * a) / L.len;
};
