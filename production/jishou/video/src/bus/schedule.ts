// 按线长排期：一个事件里开几条线就一条一条画（），镜头跟着线头走，站点按顺序弹出。
// 每条线的画线时长 = 线长 / SPEED（限制在 MIN..MAX 帧），两条线之间留 GAP 帧让镜头移到下一条线的起点。
import LENS from './lens.json';
import MORPH from './morph.json';
import MORPHSEC from './morphsec.json';
import FUTLENS from './futlens.json';
import CAMHINT from './camhint.json';

// ---------- 镜头移动时长（镜头抖动一定要修好）----------
// 以前每次移动固定 40–45 帧，远距离时一帧扫过上千米（峰值每帧 600 像素），看起来像甩镜头。
// 现在按 van Wijk–Nuij 平滑缩放平移的路径长度（以屏幕宽度计）算帧数：近处约 1 秒，远处最长 5 秒
export type P2 = [number, number];
type BB = [number, number, number, number];
const CH = CAMHINT as unknown as { lines: Record<string, { a: P2; b: P2; bb: BB }>; stations: Record<string, P2>; maglev_bb: BB; bridge: P2; future: Record<string, { a: P2; b: P2; bb: BB }> };
export const CAM_FOLLOW_MPP = 2.4;
export const flyLen = (p0: P2, m0: number, p1: P2, m1: number) => {
  const rho = 1.4, rho2 = rho * rho, rho4 = rho2 * rho2;
  const w0 = 1920 * m0, w1 = 1920 * m1, u1 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  if (u1 < 1e-3 * Math.min(w0, w1)) return Math.abs(Math.log(w1 / w0)) / rho;
  const b0 = (w1 * w1 - w0 * w0 + rho4 * u1 * u1) / (2 * w0 * rho2 * u1), b1 = (w1 * w1 - w0 * w0 - rho4 * u1 * u1) / (2 * w1 * rho2 * u1);
  return (Math.log(Math.sqrt(b1 * b1 + 1) - b1) - Math.log(Math.sqrt(b0 * b0 + 1) - b0)) / rho;
};
export const moveFrames = (p0: P2, m0: number, p1: P2, m1: number) => Math.round(Math.max(36, Math.min(180, 30 + 45 * flyLen(p0, m0, p1, m1))));
export const bbFit = (bb: BB) => ({ p: [(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2] as P2, m: Math.max(2.2, Math.min(7, Math.max((bb[2] - bb[0]) / 1250, (bb[3] - bb[1]) / 760))) });
export const unionBB = (ids: string[]): BB | null => {
  const bs = ids.map((id) => CH.lines[id]?.bb).filter(Boolean) as BB[];
  if (!bs.length) return null;
  return [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
};
export const CAMHINT_FUTURE = CH.future;
export const cityFocus = () => bbFit(unionBB(Object.keys(CH.lines).filter((k) => k.startsWith('现行-')))!);
import type { Ev } from './timeline';

export const SPEED = 16; // 米/帧：线头每秒走约 0.5 公里（ 先后嫌 1.3、0.7 公里太快）
export const GMIN = 60;
export const GMAX = Infinity; // 不设上限（）：每条线都按同一速度画完
export const RAIL_DUR = 310; // 铁路 / 高铁开通事件约 10 秒（磁浮要跟线头走到终点再收全线）
export const RAIL_GROW = 150; // 车站开通后，线路 5 秒内从车站往两头延伸
export const RAIL_LEAD = 20 + RAIL_GROW + 60; // 开通效果放完，镜头直接推到第一条配套公交线的起点（2 秒）
export const DWELL = 30; // 画到终点站后镜头停留的帧数
export const MOVE = 45; // 事件开头镜头移到第一条线起点（ 嫌推拉太快，26 → 45）
export const GAP = 70; // 两条线之间：终点站停 30 帧，再用 40 帧移到下一条线起点（到终点闪得太快）
export const HOLD = 110; // 最后一条画完：终点站停 30 帧，再拉远看全貌
export const CLOSE_DUR = 135;
// 版本 B 站点变动事件（镜头去到站点位置放改名 / 撤站动画）：镜头到位后每个站一段动画，
// 前 16 帧圈出这个站、写旧名，16–38 帧旧名划掉换新名（撤站：打叉、站点缩没），之后停一会儿再到下一个站
export const CHG_LEAD = 14; // 镜头到位后等多久开始第一个站
export const CHG_ANIM = 56; // 一个站的动画
export const CHG_GAP = 14; // 两个站之间
export const CHG_HOLD = 40; // 最后一个站放完停多久
// 凤凰磁浮开通和公交线同一套画法（）：按有效长度 ÷ 16 米/帧画，画完在终点停一下再收全线
export const MAG_G = Math.round((FUTLENS as Record<string, number>).maglev / SPEED);
export const MAG_DUR = MOVE + 20 + MAG_G + DWELL + 90;

const lens = LENS as Record<string, number>;
const morphs = MORPH as unknown as Record<string, [number, number]>; // "旧|新" → [旧版独有段最远距离, 新版独有段最远距离]（米）

// morph：同一条线换走向时在原线上改（旧版独有段先收回 gr 帧，新版独有段再长出 ga 帧）
// 改线分段：每段先收回旧版独有段（gr 帧）再长出新版独有段（ga 帧），t0 是这段开始的帧（相对 s0），cx/cy 是这段的中心
export type MSec = { gr: number; ga: number; t0: number; cx: number; cy: number; mv: number }; // mv：移到这一段的镜头帧数
export type Slot = { s0: number; g: number; ev: number; order: number; morph?: { from: string; gr: number; ga: number; secs?: MSec[] }; chg?: { gr: number; ga: number } };
export const SEC_MOVE = 40; // 两段改线之间镜头移动的帧数
export type Sched = {
  start: number[];
  dur: number[];
  slots: Record<string, Slot>; // 线路 → 画线开始帧、时长
  replacedAt: Record<string, number>; // 旧走向在哪一帧开始淡出（新走向开始画时）
  morphOld: Record<string, boolean>; // 这条旧版本是被"在原线上改"替换的（不淡出重画）
  closedAt: Record<string, number>;
  railAt: Record<string, number>; // 铁路 / 高铁开通动画开始帧
  evMove: number[]; // 每个事件开头镜头移动的帧数（按距离算）
  renameAt: Record<string, number>; // 改编号（换颜色和编号）开始帧
  chgAt: Record<string, number>; // 版本 B：每处站点变动（id）的动画开始帧
  chgCam: Record<number, { p: P2; m: number }>; // 版本 B：站点变动事件的镜头（框住这几个站）
  total: number;
  lineOrder: string[][]; // 每个事件按顺序画的线
};

export const buildSchedule = (events: Ev[], t0: number, tail: number): Sched => {
  const start: number[] = [], dur: number[] = [], lineOrder: string[][] = [], evMove: number[] = [];
  const slots: Record<string, Slot> = {}, replacedAt: Record<string, number> = {}, closedAt: Record<string, number> = {};
  const morphOld: Record<string, boolean> = {};
  const railAt: Record<string, number> = {};
  const renameAt: Record<string, number> = {};
  const chgAt: Record<string, number> = {}, chgCam: Record<number, { p: P2; m: number }> = {};
  const MSEC = MORPHSEC as unknown as Record<string, [number, number, number, number][]>;
  let t = t0;
  let prev = cityFocus(); // 上一个画面落点（开题结束是全城）
  events.forEach((e, k) => {
    start.push(t);
    if (e.stchg && e.stchg.length) {
      // 站点变动：框住这几个站（挪位的连新位置一起），最近 2.2、最远 3 米/像素（站名看得清）
      const xs = e.stchg.flatMap((c) => (c.nx !== undefined ? [c.px, c.nx] : [c.px])), ys = e.stchg.flatMap((c) => (c.ny !== undefined ? [c.py, c.ny] : [c.py]));
      const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
      // 站点要落在画面中间那块空地（避开左侧面板、右上缩略图、上方事件条、下方徽标栏）：约 1000 × 600 像素，中心在 (1060, 560)
      const cam = { p: [(x0 + x1) / 2, (y0 + y1) / 2] as P2, m: Math.max(2.2, Math.min(3.2, Math.max((x1 - x0 + 600) / 1000, (y1 - y0 + 400) / 600))) };
      const mv = moveFrames(prev.p, prev.m, cam.p, cam.m);
      evMove.push(mv);
      chgCam[k] = cam;
      let c = t + mv + CHG_LEAD;
      e.stchg.forEach((it, i) => { chgAt[it.id] = c; c += CHG_ANIM + (i < e.stchg!.length - 1 ? CHG_GAP : 0); });
      const d = c - t + CHG_HOLD;
      dur.push(d);
      lineOrder.push([]);
      t += d;
      prev = cam;
      return;
    }
    const seq: string[] = [];
    const repOf: Record<string, string[]> = {};
    for (const [o, n] of e.replace ?? []) {
      if (!seq.includes(n) && !slots[n]) seq.push(n);
      (repOf[n] ??= []).push(o);
    }
    for (const id of e.add ?? []) if (!seq.includes(id)) seq.push(id);
    // 走向不变的换版本（新旧两版都没有独有段）：不进画线顺序、不写事件条，事件开始时直接无缝换上
    for (const id of [...seq]) {
      const from = (repOf[id] ?? []).find((o) => morphs[`${o}|${id}`]);
      if (from && morphs[`${from}|${id}`][0] <= 30 && morphs[`${from}|${id}`][1] <= 30) {
        slots[id] = { s0: t + 1, g: 1, ev: -1, order: -1, morph: { from, gr: 0, ga: 0 } };
        for (const o of repOf[id] ?? []) replacedAt[o] = t + 1;
        morphOld[from] = true;
        seq.splice(seq.indexOf(id), 1);
      }
    }
    // 每条线的画线时长、改线分段，和镜头的起止落点
    const info = seq.map((id) => {
      let g = Math.round(Math.max(GMIN, Math.min(GMAX, (lens[id] ?? 8000) / (SPEED * (e.speed ?? 1)))));
      const from = (repOf[id] ?? []).find((o) => morphs[`${o}|${id}`]);
      let morph: Slot['morph'];
      let pa: P2 = CH.lines[id]?.a ?? prev.p, pb: P2 = CH.lines[id]?.b ?? prev.p, m = CAM_FOLLOW_MPP;
      if (from) {
        // 改线：只画变化的部分——旧版独有段先收回、新版独有段再长出；分段的一段一段来，镜头每段固定
        const [rr, aa] = morphs[`${from}|${id}`];
        const gr = rr > 30 ? Math.round(Math.max(45, rr / SPEED)) : 0;
        const ga = aa > 30 ? Math.round(Math.max(60, Math.min(GMAX, aa / SPEED))) : 0;
        g = Math.max(75, gr + ga);
        morph = { from, gr, ga };
        const raw = MSEC[`${from}|${id}`];
        m = 3;
        if (raw && raw.length) { pa = [raw[0][2], raw[0][3]]; pb = [raw[raw.length - 1][2], raw[raw.length - 1][3]]; }
        if (raw && raw.length > 1) {
          let tt = 0;
          const secs: MSec[] = raw.map(([r_, a_, cx, cy], si) => {
            const sgr = r_ > 30 ? Math.round(Math.max(30, r_ / SPEED)) : 0;
            const sga = a_ > 30 ? Math.round(Math.max(45, a_ / SPEED)) : 0;
            const mv = si ? moveFrames([raw[si - 1][2], raw[si - 1][3]], 2.2, [cx, cy], 2.2) : 0; // 分段镜头实际可能拉得很近，按最近焦距估算，宁可多给时间
            const sec = { gr: sgr, ga: sga, t0: tt + mv, cx, cy, mv };
            tt = sec.t0 + sgr + sga;
            return sec;
          });
          morph.secs = secs;
          g = Math.max(75, tt);
        }
        morphOld[from] = true;
      }
      return { id, g, morph, pa, pb, m };
    });
    // 事件开头镜头移到哪里、要多久
    const target = e.rail ? { p: e.rail === 'maglev' ? CH.stations.maglev : CH.stations[e.rail], m: 3.2 }
      : e.bridge ? { p: CH.bridge, m: CAM_FOLLOW_MPP }
      : info.length ? { p: info[0].pa, m: info[0].m }
      : bbFit(unionBB([...(e.close ?? []), ...(e.rename ?? []), ...(e.fleet ?? [])]) ?? [prev.p[0], prev.p[1], prev.p[0], prev.p[1]]);
    const mv = moveFrames(prev.p, prev.m, target.p, target.m);
    evMove.push(mv);
    let c: number;
    if (e.rail) {
      const far = e.rail === 'airport' ? 4.5 : 6;
      const lead = info.length ? moveFrames(target.p, far, info[0].pa, info[0].m) : 60;
      c = t + mv + 20 + RAIL_GROW + lead;
    } else if (e.bridge) {
      c = t + mv + 90 + (info.length ? moveFrames(CH.bridge, CAM_FOLLOW_MPP, info[0].pa, info[0].m) : 45);
    } else c = t + mv;
    info.forEach((x, i) => {
      slots[x.id] = { s0: c, g: x.g, ev: k, order: i, morph: x.morph };
      for (const o of repOf[x.id] ?? []) replacedAt[o] = c;
      c += x.g;
      if (i < info.length - 1) c += DWELL + moveFrames(x.pb, x.m, info[i + 1].pa, info[i + 1].m);
    });
    for (const id of e.close ?? []) closedAt[id] = t + mv;
    if (e.rail) railAt[e.rail] = t + mv;
    for (const id of e.rename ?? []) renameAt[id] = t + mv;
    const d = seq.length ? c - t + HOLD : e.rail === 'maglev' ? mv + 20 + MAG_G + DWELL + 90 : e.rail ? mv + 20 + RAIL_GROW + 80 : e.fleet ? mv + 130 : e.bridge ? mv + 130 : mv + 90;
    dur.push(d);
    lineOrder.push(seq);
    t += d;
    // 这个事件结束时的画面（下一个事件从这里出发）
    if (e.rail && !seq.length) prev = e.rail === 'maglev' ? bbFit(CH.maglev_bb) : { p: CH.stations[e.rail], m: e.rail === 'airport' ? 4.5 : 6 };
    else { const bb = unionBB([...seq, ...(e.close ?? []), ...(e.rename ?? []), ...(e.fleet ?? [])]); if (bb) prev = bbFit(bb); }
  });
  return { start, dur, slots, replacedAt, morphOld, closedAt, railAt, renameAt, chgAt, chgCam, evMove, total: t + tail, lineOrder };
};
