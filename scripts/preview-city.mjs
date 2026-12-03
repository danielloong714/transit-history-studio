#!/usr/bin/env node
// 预览：给 city.json 里的每个事件各渲两张静帧（线画到一半、画完拉远看全线），用来在出整片之前逐张检查。
//
//   node scripts/preview-city.mjs <city.json> [--out out/preview]
//
// 图片名是「<名字>-<事件序号>-<帧号>.png」。检查要点见 AGENTS.md 的「出片前逐张检查」。
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const argv = process.argv.slice(2);
const oi = argv.indexOf('--out');
const outDir = oi >= 0 ? argv.splice(oi, 2)[1] : 'out/preview';
const cityPath = argv[0];
if (!cityPath) { console.error('用法：node scripts/preview-city.mjs <city.json> [--out out/preview]'); process.exit(1); }
const city = JSON.parse(fs.readFileSync(cityPath, 'utf8'));
const name = path.basename(cityPath, '.json');
fs.mkdirSync(outDir, { recursive: true });

// 和 src/city/model.ts 一致：事件依次排开，线在每个事件的前 72% 帧里画完；长线画完后用 40 帧拉远，所以第二张取画完后 45 帧
let start = 0;
const shots = [];
city.events.forEach((e, i) => {
  const draw = Math.floor(0.72 * e.frames);
  shots.push([i + 1, start + Math.floor(draw / 2), '画到一半'], [i + 1, Math.min(start + draw + 45, start + e.frames - 1), '画完拉远']);
  start += e.frames;
});
console.log(`${city.events.length} 个事件，共 ${start} 帧，渲 ${shots.length} 张静帧到 ${outDir}/`);
for (const [i, frame, what] of shots) {
  const file = path.join(outDir, `${name}-${i}-${frame}.png`);
  execFileSync('npx', ['remotion', 'still', 'src/city/index.tsx', 'FilmCity', file, `--props=${cityPath}`, `--frame=${frame}`, '--log=error'], { stdio: 'inherit' });
  console.log(`  事件 ${i}「${city.events[i - 1].text}」${what}：${file}`);
}
