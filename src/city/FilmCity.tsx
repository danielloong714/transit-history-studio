import React, {useMemo} from 'react';
import {AbsoluteFill, useCurrentFrame} from 'remotion';
import {EventBanner, StatsPanel, OverviewBox, RouteBar} from '../../production/jishou/video/src/bus/filmHud';
import {lerpCam, Pyramid} from '../../production/jishou/video/src/bus/filmMap';
import {W, H, INK, LW, PAPER, ROAD, ZH, clamp, ceas} from '../../production/jishou/video/src/bus/filmStyle';
import {followCamera, prepareCity, visiblePath, type City, type Point} from './model';

const path = (points: Point[]) => points.map(([x,y],i) => (i ? 'L':'M') + x + ' ' + y).join(' ');
const landColor: Record<string,string> = {park:'#8fd79a', water:'#8fcbd1', block:'#ece5d8', wood:'#e6ecdc'};
const streetWidth: Record<string,number> = {arterial:22,street:9};

export const FilmCity: React.FC<City> = city => {
  const frame = useCurrentFrame();
  const {events} = useMemo(() => prepareCity(city),[city]);
  const seen = events.filter(e => e.start <= frame);
  const event = seen[seen.length-1];
  const previous = seen[Math.max(0,seen.length-2)];
  const elapsed = frame-event.start;
  const p = ceas(clamp(elapsed/Math.min(30,event.frames/3)));
  // 长线跟拍：先用 30 帧推到线头，画线期间跟着线头，画完用 40 帧拉远到全线
  const cam = !event.follow ? lerpCam(previous.camera,event.camera,p)
    : elapsed < 30 ? lerpCam(previous.camera, followCamera(event, frame), ceas(clamp(elapsed/30)))
    : elapsed < event.drawFrames ? followCamera(event, frame)
    : lerpCam(followCamera(event, event.start+event.drawFrames), event.camera, ceas(clamp((elapsed-event.drawFrames)/40)));
  const project = ([x,y]:Point) => [(x-cam.x)/cam.mpp+W/2,(cam.y-y)/cam.mpp+H/2];
  const worldTransform = `translate(${W/2-cam.x/cam.mpp} ${H/2+cam.y/cam.mpp}) scale(${1/cam.mpp} ${-1/cam.mpp})`;
  const drawn = seen.map(leg => ({leg, ...visiblePath(leg,frame)}));
  const labelKm = new Map<string,number>();
  const colors = new Map<string,string>();
  const calls = new Map<string,{routes:Set<string>; pop:number; color:string}>();
  for (const {leg,travelled} of drawn) {
    colors.set(leg.route,leg.color);
    labelKm.set(leg.route,(labelKm.get(leg.route)??0)+travelled/1000);
    for (const {station,distance} of leg.calls) {
      if (distance > travelled) continue;
      const mark = calls.get(station.id) ?? {routes:new Set<string>(),pop:0,color:leg.color};
      mark.routes.add(leg.route);
      mark.pop = Math.max(mark.pop,clamp((frame-leg.start-distance/leg.length*leg.drawFrames+1)/8));
      calls.set(station.id,mark);
    }
  }
  const xs = events.flatMap(e => e.points.map(p => p[0])), ys = events.flatMap(e => e.points.map(p => p[1]));
  const midX = (Math.min(...xs)+Math.max(...xs))/2, midY = (Math.min(...ys)+Math.max(...ys))/2;
  const miniMpp = Math.max(cam.mpp*W/270, cam.mpp*H/196, (Math.max(...xs)-Math.min(...xs))/265, (Math.max(...ys)-Math.min(...ys))/196);
  const mini = ([x,y]:Point) => [150+(x-midX)/miniMpp,115-(y-midY)/miniMpp];
  const [mx,my] = mini([cam.x,cam.y]);
  const vw = W*cam.mpp/miniMpp, vh = H*cam.mpp/miniMpp;
  const previousText = previous.text;
  const typed = previous !== event && elapsed < 8 ? previousText.slice(0, Math.ceil(previousText.length*(1-elapsed/8))) :
    event.text.slice(0, Math.floor(Math.max(0, elapsed-(previous===event ? 0 : 8))*1.5)+1);

  return <AbsoluteFill style={{background:PAPER,overflow:'hidden'}}>
    {city.map.levels?.length ? <Pyramid levels={city.map.levels} cam={cam}/> : null}
    <svg width={W} height={H} style={{position:'absolute',inset:0}}>
      <g transform={worldTransform} strokeLinecap="round" strokeLinejoin="round">
        {city.map.land.map((a,i) => <path key={i} d={path(a.points)+'Z'} fill={landColor[a.kind]??landColor.block}/>)}
        {[true,false].map(casing => <g key={String(casing)} fill="none" stroke={casing?'#e4dccd':ROAD}>
          {city.map.roads.map((a,i) => <path key={i} d={path(a.points)} strokeWidth={(streetWidth[a.kind]??9)+(casing?2.2*cam.mpp:0)}/>)}
        </g>)}
      </g>
      {drawn.map(({leg,points}) => <path key={leg.start} d={path(points.map(project))} fill="none"
        stroke={leg.route===event.route?leg.color:'#9a948a'} opacity={leg.route===event.route?1:0.45}
        strokeWidth={LW} strokeLinecap="round" strokeLinejoin="round"/>)}
      {city.stations.map(s => {
        const mark = calls.get(s.id);
        if (!mark) return null;
        const [x,y] = project([s.x,s.y]);
        return <g key={s.id} transform={`translate(${x} ${y})`} opacity={mark.pop}>
          {mark.routes.size>1 ? <rect x={-5.4} y={-10} width={10.8} height={20} rx={5.4} fill="white" stroke={INK} strokeWidth={2.3}/> :
            <circle r={4.6*mark.pop} fill="white" stroke={mark.color} strokeWidth={2.2}/>}
          <text x={s.dx} y={s.dy} textAnchor={s.dx<0?'end':s.dx>0?'start':'middle'}
            fontFamily={ZH} fontWeight={700} fontSize={22} fill={INK} stroke={PAPER} strokeWidth={4.5} paintOrder="stroke" strokeLinejoin="round">{s.name}</text>
        </g>;
      })}
    </svg>
    <EventBanner badge={{b:event.route,c:event.color}} typed={typed}/>
    <StatsPanel km={[...labelKm.values()].reduce((a,b)=>a+b,0)} lineCount={colors.size} dateStr={event.date}
      previous={previous.date} rollP={clamp(elapsed/24)}/>
    <OverviewBox>
      {drawn.map(({leg,points}) => <path key={leg.start} d={path(points.map(mini))} fill="none" stroke={leg.color}
        strokeWidth={leg.route===event.route?3.2:1.9} strokeLinecap="round" strokeLinejoin="round"/>)}
      <rect x={mx-vw/2} y={my-vh/2} width={vw} height={vh} fill="rgba(74,64,56,0.07)" stroke={INK} strokeWidth={1.6}/>
    </OverviewBox>
    <div style={{position:'absolute',left:32,bottom:102,padding:'7px 18px',borderLeft:`6px solid ${event.color}`,borderRadius:9,
      background:'rgba(252,248,240,0.90)',fontFamily:ZH,fontWeight:700,fontSize:24,color:INK}}>
      {city.city}{city.map.credit ? ' · '+city.map.credit : ''}
    </div>
    <RouteBar chips={[...colors]} labelKm={labelKm}/>
  </AbsoluteFill>;
};
