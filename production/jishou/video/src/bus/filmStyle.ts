import {Easing} from 'remotion';

export const W = 1920;
export const H = 1080;
export const SP = 8.5; // 车道间距（像素）
export const LW = 5.6; // 线宽（像素）
export const PAPER = '#f7f3ea';
export const ROAD = '#fffdf8';
export const INK = '#2b2620';
export const ZH = "'PingFang SC','Hiragino Sans GB',sans-serif";
export const NUM = "'DIN Alternate','Avenir Next Condensed','Helvetica Neue',sans-serif";

export const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const ease = Easing.inOut(Easing.cubic);
// 镜头移动用正弦缓动：同样距离，峰值加速度只有立方缓动的四成左右，起步和停下更柔（镜头抖动一定要修好）
export const ceas = Easing.inOut(Easing.sin);
