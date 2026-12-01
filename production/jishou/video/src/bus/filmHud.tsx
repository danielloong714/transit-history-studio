import React from 'react';
import {clamp, ease, INK, NUM, ZH} from './filmStyle';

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

type EventBannerProps = {badge: {b: string; c: string}; typed: string; opacity?: number; vehTag?: string; vehOp?: number};
export const EventBanner = ({badge, typed, opacity=1, vehTag, vehOp=1}: EventBannerProps) => (
<div style={{ position: 'absolute', left: 24, top: 24, height: 72, display: 'flex', alignItems: 'center', gap: 16, padding: '0 28px 0 10px', borderRadius: 16, background: 'rgba(252,248,240,0.92)', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', opacity }}>
  <div style={{ minWidth: 96, height: 54, borderRadius: 10, background: badge.c, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: NUM, fontWeight: 800, fontSize: badge.b.length > 2 ? 24 : 32, padding: '0 10px' }}>{badge.b}</div>
  <div style={{ fontFamily: ZH, fontSize: 27, fontWeight: 700, color: INK, minWidth: 40, display: 'flex', alignItems: 'baseline', gap: 14, whiteSpace: 'nowrap' }}>
    <span>{typed.split('｜')[0]}</span>
    {typed.includes('｜') && <span style={{ fontSize: 21, fontWeight: 500, color: '#7a6f62', letterSpacing: 1 }}>{typed.split('｜')[1].replace(/—/g, ' — ')}</span>}
  </div>
  {vehTag && <div style={{ height: 36, borderRadius: 8, background: badge.c, color: '#fff', display: 'flex', alignItems: 'center', fontFamily: ZH, fontWeight: 800, fontSize: 19, padding: '0 12px', opacity: vehOp, transform: `translateX(${(1 - vehOp) * -8}px)` }}>{vehTag}</div>}
</div>
);

type StatsProps = {km: number; lineCount: number; panelOp?: number; dateStr: string; previous: string; rollP: number};
export const StatsPanel = ({km, lineCount, panelOp=1, dateStr, previous, rollP}: StatsProps) => {
  const approx = dateStr.startsWith('约') || dateStr.startsWith('≤');
  const pre = approx ? dateStr[0] : '';
  const ds = dateStr.replace(/^[约≤]/, '');
  const pds = previous.replace(/^[约≤]/, '');
  const year = ds.slice(0,4), pYear = pds.slice(0,4);
  const monthDay = (date: string) => date.length > 4 && !date.endsWith('年后') ? date.slice(5) : '';
  const md = monthDay(ds), pMd = monthDay(pds);
  return (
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
  );
};

export const OverviewBox = ({opacity=1, children}: {opacity?:number; children:React.ReactNode}) => (
<div style={{ position: 'absolute', right: 24, top: 24, width: 300, height: 230, borderRadius: 18, background: 'rgba(252,248,240,0.92)', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', overflow: 'hidden', opacity }}>
  <svg width={300} height={230}>{children}</svg>
</div>
);

type RouteBarProps = {chips: [string,string][]; labelKm: Map<string,number>; opacity?: number; children?: React.ReactNode};
export const RouteBar = ({chips, labelKm, opacity=1, children}: RouteBarProps) => (
<div style={{ position: 'absolute', left: 24, right: 24, bottom: 18, height: 64, borderRadius: 14, background: 'rgba(252,248,240,0.94)', display: 'flex', alignItems: 'center', gap: 6, padding: '0 14px', boxShadow: '0 2px 12px rgba(60,40,20,0.10)', opacity }}>
  {chips.map(([l, c]) => (
    // 线路号下面写里程（照设计稿 B，徽标下面显示里程）
    <div key={l} style={{ minWidth: 48, height: 50, borderRadius: 8, background: c, color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontFamily: NUM, fontWeight: 800, padding: '0 6px', lineHeight: 1 }}>
      <div style={{ fontSize: l.length > 3 ? 14 : 20 }}>{l}</div>
      <div style={{ fontSize: 11, fontWeight: 600, opacity: 0.9, marginTop: 3 }}>{(labelKm.get(l) ?? 0).toFixed(1)}</div>
    </div>
  ))}
  {children}
</div>
);
