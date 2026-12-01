import React from 'react';
import {Img, staticFile} from 'remotion';
import type {Basemap} from './data';
import {W, H, clamp} from './filmStyle';

export type Cam = { x: number; y: number; mpp: number };
// 镜头插值（镜头抖动一定要修好）：van Wijk–Nuij 平滑缩放平移。远距离移动时途中略微拉远，
// 屏幕上看到的速度保持平稳，不会一帧扫过上千米（以前 40 帧硬平移几公里，峰值每帧 600 像素，看起来像甩镜头）
export const lerpCam = (a: Cam, b: Cam, t: number): Cam => {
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
export const Pyramid: React.FC<{ levels: Basemap[]; cam: Cam; opacity?: number }> = ({ levels, cam, opacity = 1 }) => {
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
