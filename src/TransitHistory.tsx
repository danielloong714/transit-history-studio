import React, {useMemo} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {prepare, type City} from './model';

const ink = '#253a37';
const font = '"PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif';

export const TransitHistory: React.FC<City> = (city) => {
  const frame = useCurrentFrame();
  const {events, duration} = useMemo(() => prepare(city), [city]);
  const active = events.filter((event) => event.start <= frame);
  const current = active[active.length-1];
  const visible = new Set<string>();
  return <AbsoluteFill style={{background:'#f7f2e6',fontFamily:font}}>
    <svg viewBox="0 0 1280 720" width="100%" height="100%" fill={ink}>
      <text x="60" y="85" fontSize="54" fontWeight="800">{city.city}{city.title}</text>
      <text x="62" y="131" fontSize="22" fill="#586963">{city.caption}</text>
      <text x="1220" y="86" textAnchor="end" fontSize="36" fontWeight="700">{current.date}</text>
      <path d="M60 165 H1220 M60 563 H1220" stroke="#c6c6b6" strokeWidth="2"/>
      {active.map((e) => {
        // 最后约四分之一留给读图；按实际折线弧长同步线头与站点。
        const progress = Math.min(1, (frame-e.start)/Math.max(1,Math.floor(e.frames*0.74)));
        const travelled = progress*e.length;
        for (const p of e.points) if (p.distance <= travelled) visible.add(p.id);
        const path = e.points.map((p,i) => (i ? 'L' : 'M') + p.x + ',' + (p.y+(e.laneY ?? 0))).join(' ');
        return <path key={e.start} d={path} fill="none" stroke={e.color} strokeWidth="7"
          strokeLinejoin="round" strokeLinecap="round" strokeDasharray={e.length+1}
          strokeDashoffset={(1-progress)*(e.length+1)} opacity={progress===0 ? 0 : 1}/>;
      })}
      {city.stations.filter(s => visible.has(s.id)).map(s => <g key={s.id}>
        <circle cx={s.x} cy={s.y} r="10" fill="#fffdf6" stroke={ink} strokeWidth="3"/>
        <text x={s.x} y={s.y+s.dy} textAnchor="middle" fontWeight="650" fontSize="22" stroke="#f7f2e6" strokeWidth="5" paintOrder="stroke">{s.name}</text>
      </g>)}
      <rect x="60" y="603" width="100" height="54" rx="9" fill={current.color}/>
      <text x="110" y="639" textAnchor="middle" fill="white" fontSize="27" fontWeight="750">{current.route}</text>
      <text x="184" y="640" fontSize="30" fontWeight="650">{current.text}</text>
      <path d={'M0 716 H'+1280*(frame+1)/duration} stroke={current.color} strokeWidth="8"/>
    </svg>
  </AbsoluteFill>;
};
