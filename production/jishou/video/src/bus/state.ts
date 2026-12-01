// 每条线路版本在某一帧的状态：车道权重 w（参与并排的程度）、画出的比例 reveal、不透明度、停运收缩。
import { Easing } from 'remotion';
import { CURRENT_SKIP, KEEP_FINAL } from './timeline';
import type { Lines } from './data';
import type { Sched } from './schedule';

const clamp = (x: number) => Math.max(0, Math.min(1, x));
const ease = Easing.inOut(Easing.cubic);

export type LS = {
  w: number; // 车道权重 0..1
  reveal: number; // 从起点画到的比例 0..1
  opacity: number;
  gray: number; // 0..1 变灰（停运）
  retract: number; // 0..1 停运收缩进度（两头往停开点收）
  focus: boolean;
  s0: number; // 画线开始帧（站点按经过的顺序弹出用）
  g: number; // 画线时长
};

export const currentIds = (lines: Lines) =>
  Object.keys(lines).filter((id) => id.startsWith('现行-') && !id.includes('#') && !CURRENT_SKIP.includes(id));

/** 线头匀速前进，只在起止各缓 8 帧（参考片的线是匀速画出来的） */
export const revealAt = (f: number, s0: number, g: number) => {
  const t = (f - s0) / g;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const e = 8 / g;
  if (t < e) return (t * t) / (2 * e) / (1 - e);
  if (t > 1 - e) return 1 - ((1 - t) * (1 - t)) / (2 * e) / (1 - e);
  return (t - e / 2) / (1 - e);
};

export const stateOf = (
  id: string, f: number, S: Sched, isCurrent: boolean, introEnd: number, finalAt: number, evIdx: number,
): LS | null => {
  // 开题：现行线网整张显示，然后淡出
  if (f < introEnd) {
    if (!isCurrent && !KEEP_FINAL.includes(id)) return null; // 开题和现行全网一致（审查 UI1-5）
    const op = clamp((f - 95) / 30) * (1 - clamp((f - introEnd + 45) / 30));
    return op > 0 ? { w: 1, reveal: 1, opacity: op, gray: 0, retract: 0, focus: false, s0: 0, g: 1 } : null;
  }
  // 结尾：现行线网（审查 EVT-F5：以前所有现行线在这一刻清零、70 帧内整张重画，三条没有现行版本的线无声消失）。
  // 现在：事件里已经画好的线保持原样；只有事件版本和现行版本不同的（K1、K6）在 40 帧内交叉淡化换成现行版本；
  // 没有现行版本、资料里也没写停运的线（KEEP_FINAL）留在 2026 年的线网里
  if (f >= finalAt) {
    const sl = S.slots[id];
    if (isCurrent) {
      if (sl) return { w: 1, reveal: 1, opacity: 1, gray: 0, retract: 0, focus: false, s0: sl.s0, g: sl.g };
      const o = clamp((f - finalAt - 30) / 40);
      return o <= 0 ? null : { w: o, reveal: 1, opacity: o, gray: 0, retract: 0, focus: false, s0: finalAt + 30, g: 1 };
    }
    if (!sl || S.replacedAt[id] !== undefined || S.closedAt[id] !== undefined) return null;
    if (KEEP_FINAL.includes(id)) return { w: 1, reveal: 1, opacity: 1, gray: 0, retract: 0, focus: false, s0: sl.s0, g: sl.g };
    const out = clamp((f - finalAt - 30) / 40);
    return out >= 1 ? null : { w: 1 - out, reveal: 1, opacity: 1 - out, gray: 0, retract: 0, focus: false, s0: sl.s0, g: sl.g };
  }
  const sl = S.slots[id];
  // 新线开画前 24 帧就占好车道（站上已有线时，新线要从旁边的车道开出来，而不是先居中再挪）：
  // 这段时间 reveal 为 0，不画线，只让已有的线平滑让位、起点站胶囊先撑开
  if (!sl || f < sl.s0 - 24) return null;
  // 在原线上改的新版本：共有段一开始就在（reveal=1），独有段的生长由渲染按 morph 进度画
  const rv = sl.morph ? 1 : revealAt(f, sl.s0, sl.g);
  let w = sl.morph ? clamp((f - sl.s0) / 18) : clamp((f - sl.s0 + 24) / 18);
  let opacity = sl.morph && f < sl.s0 ? 0 : 1, gray = 0, retract = 0; // 改线新版开画前只占车道不画（审查 PAR-F5）
  const rep = S.replacedAt[id];
  if (rep !== undefined && f >= rep && S.morphOld[id]) {
    // 在原线上改：旧版本不再画（独有段的收回由新版本那边画），车道权重 18 帧内让给新版本
    const o = clamp((f - rep) / 18);
    if (o >= 1) return null;
    return { w: 1 - o, reveal: 1, opacity: 0, gray: 0, retract: 0, focus: false, s0: sl.s0, g: sl.g };
  }
  if (rep !== undefined && f >= rep) {
    const o = clamp((f - rep - 6) / 36);
    w *= 1 - o;
    opacity = 1 - o;
    if (o >= 1) return null;
  }
  const cl = S.closedAt[id];
  if (cl !== undefined && f >= cl) {
    gray = clamp((f - cl) / 15);
    retract = ease(clamp((f - cl - 15) / 50));
    const o = clamp((f - cl - 80) / 20);
    w *= 1 - retract;
    opacity = 1 - o;
    if (o >= 1) return null;
  }
  const focus = evIdx === sl.ev || (cl !== undefined && f >= cl);
  return { w, reveal: rv, opacity, gray, retract, focus, s0: sl.s0, g: sl.g };
};
