// 配乐曲目（video/audio/music/bgm_user，按编号整首依次放，只在来源页转远景时切到最后一首； 指定的 B 站 BGM 合集）。
// 来源页按这一版实际放到的曲子署名（版本 A、B 转远景的时间不同，放到的曲子不一样）。改曲子要同时改这里和 bgm_user/README.md
export const MUSIC: { artist: string; title: string; dur: number }[] = [
  { artist: 'CMA', title: 'Dream Away', dur: 279.243 },
  { artist: 'Andy Leech', title: 'Nightfall', dur: 287.068 },
  { artist: 'CMA', title: 'In Motion', dur: 286.581 },
  { artist: 'Andy Leech', title: 'Aerolith', dur: 233.755 },
  { artist: 'Andy Leech', title: 'Abalone', dur: 287.417 },
  { artist: 'Andy Leech', title: 'Skylight', dur: 285.605 },
  { artist: 'Aether', title: 'Bloom', dur: 272.974 },
  { artist: 'Andy Leech', title: 'Mural', dur: 391.999 },
  { artist: 'Phelian', title: 'Elysium', dur: 253.353 },
  { artist: 'Seredris', title: 'Envision', dur: 263.918 },
  { artist: 'Nomyn', title: 'Endless', dur: 204.382 },
];
/** 转远景在第 futSec 秒：放到的曲子（前面整首依次放到转远景为止，加上远景那一首），按作者归在一起 */
export const musicCredit = (futSec: number) => {
  const used: typeof MUSIC = [];
  let acc = 0;
  for (const m of MUSIC.slice(0, -1)) {
    if (acc >= futSec) break;
    used.push(m);
    acc += m.dur;
  }
  used.push(MUSIC[MUSIC.length - 1]);
  const by = new Map<string, string[]>();
  for (const m of used) (by.get(m.artist) ?? by.set(m.artist, []).get(m.artist)!).push(`《${m.title}》`);
  return [...by.entries()].map(([a, t]) => `${a}${t.join('')}`).join(' · ');
};
