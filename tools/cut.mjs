// Cuts the demo video out of the films that tools/film.mjs made. tools/edit.mjs says what is shown, and when.
//   PLAYWRIGHT=/path/to/node_modules/playwright node tools/cut.mjs [--mock] [--draft] [--plan]
// It writes work/film/demo.mp4, demo.srt with the captions, and demo.png with one picture of each shot.
// Signing is never sped up. --mock uses a test picture for the signed cards, --plan only lists the shots.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { shots, STEPS } from './edit.mjs';
import { HOST, job, signer } from './speak.mjs';

const flag = (/** @type {string} */ f) => process.argv.includes(f);
const mock = flag('--mock');
const dir = 'work/film';
const FPS = 30;
const SIDE = 480; // the captions, next to the avatar
const HOLE = { x: 990, y: 225, width: 840, height: 630 }; // where the avatar signs on a card
mkdirSync(`${dir}/cut`, { recursive: true });
mkdirSync(`${dir}/say`, { recursive: true });

const ffmpeg = (/** @type {string[]} */ ...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args], { maxBuffer: 1 << 28 });
const seconds = (/** @type {string} */ file) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file]).toString());
const CODE = ['-c:v', 'libx264', '-preset', flag('--draft') ? 'ultrafast' : 'medium', '-crf', '17', '-pix_fmt', 'yuv420p', '-r', String(FPS), '-video_track_timescale', '15360', '-an'];

/* ---------- the films ---------- */

/** A film with a steady frame rate, and how far it is behind the clock that wrote the marks. */
const films = new Map();
function film(/** @type {string} */ name) {
  if (films.has(name)) return films.get(name);
  const [from, to] = [`${dir}/${name}.webm`, `${dir}/${name}.mp4`];
  const marks = JSON.parse(readFileSync(`${dir}/${name}.json`, 'utf8'));
  const stamp = `${dir}/${name}.stamp`;
  const print = createHash('sha1').update(readFileSync(from)).digest('hex');
  if (!existsSync(to) || !existsSync(stamp) || readFileSync(stamp, 'utf8') !== print) {
    ffmpeg('-i', from, '-vf', `fps=${FPS},scale=1440:1080,setsar=1`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', '-g', '15', '-pix_fmt', 'yuv420p', '-an', to);
    writeFileSync(stamp, print);
  }
  // The first magenta picture is where the mark "flash" is.
  const rgb = ffmpeg('-t', '6', '-i', to, '-vf', 'scale=1:1:flags=area,format=rgb24', '-f', 'rawvideo', '-');
  let at = -1;
  for (let i = 0; i < rgb.length / 3 && at < 0; i++) if (rgb[i * 3] > 200 && rgb[i * 3 + 1] < 60 && rgb[i * 3 + 2] > 200) at = i;
  if (at < 0) throw new Error(`${name}: there is no flash in the first seconds`);
  const f = { file: to, marks, behind: at / FPS - marks.find((/** @type {any[]} */ m) => m[1] === 'flash')[0], length: seconds(to) };
  films.set(name, f);
  return f;
}

/**
 * "phase:check#2+0.5" is half a second after the second time that the phase became "check".
 * @returns {number | null} seconds in the film, or null if it never happened
 */
function when(/** @type {any} */ f, /** @type {string | number} */ text) {
  if (typeof text === 'number') return text + f.behind;
  const [, what, value = '', nth = '1', more = '0'] = text.match(/^(\w+)(?::(.*?))?(?:#(\d+))?([+-][\d.]+)?$/) ?? [];
  const hits = f.marks.filter((/** @type {any[]} */ m) => m[1] === what && String(m[2]).startsWith(value));
  const hit = hits[Number(nth) - 1];
  return hit ? Math.min(f.length, Math.max(0, hit[0] + f.behind + Number(more))) : null;
}

/* ---------- the list ---------- */

/** @type {any[]} */
const list = [];
for (const s of shots) {
  if (s.film) {
    if (!existsSync(`${dir}/${s.film}.json`)) { console.log(`left out, there is no film "${s.film}": ${s.say}`); continue; }
    const f = film(s.film);
    const [a, b] = [when(f, s.from), when(f, s.to)];
    if (a === null || b === null) {
      if (!s.optional) throw new Error(`${s.film}: this never happened: ${a === null ? s.from : s.to}`);
      console.log(`left out, it did not happen: ${s.say}`);
      continue;
    }
    const last = list.at(-1);
    const from = Math.round(a * FPS) / FPS;
    const secs = Math.round(((b - a) / (s.speed ?? 1)) * FPS) / FPS;
    if (secs <= 0) throw new Error(`${s.film}: ${s.from} is not before ${s.to}`);
    list.push({ ...s, source: f.file, from, end: b, secs, jump: !last || last.source !== f.file || Math.abs(last.end - a) > 0.05 });
  } else {
    if (s.optional && !s.ready) { console.log(`left out, not ready: ${s.title}`); continue; }
    const clip = s.sign ? await say(s.sign) : null;
    list.push({ ...s, clip, secs: Math.round((clip ? Math.max(seconds(clip) + 0.8, s.secs ?? 0) : s.secs) * FPS) / FPS });
  }
}

/** The avatar signs what a card says. Every sentence is rendered once and kept. */
async function say(/** @type {string} */ text) {
  if (mock || flag('--plan')) return process.env.MOCK_CLIP ?? `${dir}/mock-clip.webm`;
  const file = `${dir}/say/${createHash('sha1').update(text).digest('hex').slice(0, 12)}.mp4`;
  if (!existsSync(file)) {
    const j = await job('/sign/generations', { model: await signer(), input: { text }, size: '720p', ...HOST });
    writeFileSync(file, Buffer.from(await (await fetch(j.output.url)).arrayBuffer()));
  }
  return file;
}

let clock = 0;
for (const s of list) {
  s.at = clock;
  clock += s.secs;
  const words = [s.say, s.title, s.text].filter(Boolean).join(' ').split(/\s+/).length;
  // Whoever watches the signing has less time to read.
  const need = Math.max(2.5, words / (s.film ? 2.3 : 2.8));
  console.log(`${time(s.at).slice(3, 8)}  ${s.secs.toFixed(1).padStart(5)} s  ${(s.film ?? 'card').padEnd(7)} ${s.secs + 0.05 < need ? `TOO SHORT, needs ${need.toFixed(1)} s: ` : ''}${s.say ?? s.title}`);
}
console.log(`${time(clock).slice(3, 8)}  in all${clock > 175 ? ', and three minutes are the limit' : ''}`);
if (flag('--plan')) process.exit(0);

/* ---------- the pictures ---------- */

const font = (/** @type {string} */ f) => `data:font/woff2;base64,${readFileSync(`public/fonts/${f}`).toString('base64')}`;
const text = (/** @type {string} */ t) => t.replace(/[&<>]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/\*(.+?)\*/g, '<b>$1</b>').replace(/\n/g, '<br>').replace(/IRIS 5/g, 'IRIS\u00a05');
const page = (/** @type {string} */ body, /** @type {string} */ css) => `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: "Public Sans"; src: url("${font('PublicSans-400_800.woff2')}"); font-weight: 400 800; }
@font-face { font-family: "Courier Prime"; src: url("${font('CourierPrime-700.woff2')}"); font-weight: 700; }
* { box-sizing: border-box; margin: 0; padding: 0; }
body { font-family: "Public Sans"; color: #fff; -webkit-font-smoothing: antialiased; overflow: hidden; }
b { color: #ffd23f; font-weight: inherit; }
.flag { display: inline-flex; align-items: center; height: 50px; padding: 0 40px 0 28px; background: linear-gradient(90deg, #c8371b 0 11px, #ffd23f 11px); clip-path: polygon(0 0, calc(100% - 24px) 0, 100% 50%, calc(100% - 24px) 100%, 0 100%); color: #17212b; font-weight: 800; font-size: 23px; text-transform: uppercase; }
${css}</style>${body}`;

const column = (/** @type {any} */ s) => page(`<p class="say">${text(s.say)}</p>
<ol>${STEPS.map((t, i) => `<li class="${s.step === i + 1 ? 'on' : ''}"><i>${i + 1}</i>${t}</li>`).join('')}</ol><p class="note">${text(s.note ?? '')}</p>`, `
body { width: ${SIDE}px; height: 1080px; background: #12324a; padding: 84px 34px 34px; display: flex; flex-direction: column; }
.say { font-size: 47px; line-height: 1.2; font-weight: 700; letter-spacing: -0.01em; text-wrap: balance; }
ol { margin-top: auto; list-style: none; display: grid; gap: 10px; visibility: ${s.step === undefined ? 'hidden' : 'visible'}; }
li { display: flex; align-items: center; gap: 16px; font-size: 27px; font-weight: 600; color: #a9c0cf; padding: 8px 14px; border-radius: 10px; }
li i { font-style: normal; font-weight: 800; width: 38px; height: 38px; display: grid; place-items: center; border-radius: 50%; border: 2px solid currentcolor; font-size: 21px; }
li.on { background: #ffd23f; color: #17212b; font-weight: 800; }
.note { margin-top: 22px; min-height: 62px; font-size: 23px; line-height: 1.35; color: #c9d8e1; }`);

const card = (/** @type {any} */ s) => page(`<div class="hole"></div><div class="flag">Sign here</div>
<main><h1>${text(s.title)}</h1>${s.lines ? `<div class="paper">${s.lines.map((/** @type {string[]} */ [label, line]) => `<span>${text(label)}</span><strong>${text(line)}</strong>`).join('')}</div>` : ''}${s.text ? `<p>${text(s.text)}</p>` : ''}</main>
<footer>${text(s.note ?? '')}</footer>`, `
body { width: 1920px; height: 1080px; position: relative; background: ${s.clip ? 'transparent' : '#12324a'}; }
.hole { position: absolute; left: ${HOLE.x}px; top: ${HOLE.y}px; width: ${HOLE.width}px; height: ${HOLE.height}px; border-radius: 14px; box-shadow: 0 0 0 3000px #12324a; ${s.clip ? '' : 'display: none;'} }
.flag { position: absolute; left: 90px; top: 74px; }
main { position: absolute; left: 90px; top: 190px; bottom: 150px; width: ${s.clip ? 850 : 1560}px; display: flex; flex-direction: column; justify-content: center; gap: 40px; }
h1 { font-size: ${s.clip ? 78 : 92}px; line-height: 1.06; font-weight: 800; letter-spacing: -0.02em; text-wrap: balance; }
p { font-size: 40px; line-height: 1.35; font-weight: 500; color: #e4edf2; text-wrap: pretty; }
.paper { background: #fff; color: #17212b; padding: 34px 40px; border-radius: 4px; box-shadow: 10px 10px 0 #fff3b0; display: grid; gap: 6px; }
.paper span { font-size: 26px; font-weight: 700; color: #46535f; }
.paper strong { font-family: "Courier Prime"; font-size: 40px; line-height: 1.25; }
.paper strong + span { margin-top: 20px; }
.paper b { color: #b02a10; border-bottom: 5px solid #ffd23f; }
footer { position: absolute; left: 90px; bottom: 66px; font-size: 27px; color: #c9d8e1; }`);

const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const chrome = await pw.chromium.launch();
const tab = await (await chrome.newContext()).newPage();
async function draw(/** @type {string} */ html, /** @type {string} */ to, /** @type {number} */ width) {
  await tab.setViewportSize({ width, height: 1080 });
  await tab.setContent(html);
  await tab.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.fonts].map((f) => f.load()))));
  const over = await tab.evaluate(() => [...document.querySelectorAll('.say, main, .note, footer')].some((e) => e.scrollWidth > e.clientWidth + 1) || (document.querySelector('ol') ? document.querySelector('ol').getBoundingClientRect().top - document.querySelector('.say').getBoundingClientRect().bottom < 20 : false) || document.documentElement.scrollHeight > innerHeight);
  if (over) console.log('DOES NOT FIT:', to);
  await tab.screenshot({ path: to, omitBackground: true });
}

/* ---------- the cut ---------- */

const parts = [];
for (const [i, s] of list.entries()) {
  const name = `${dir}/cut/${String(i + 1).padStart(2, '0')}`;
  const [png, out] = [`${name}.png`, `${name}.mp4`];
  await draw(s.film ? column(s) : card(s), png, s.film ? SIDE : 1920);
  const still = ['-loop', '1', '-framerate', String(FPS), '-i', png];
  const length = ['-frames:v', String(Math.round(s.secs * FPS))];
  if (s.film) {
    // Where the film jumps, it comes up from the colour of the page. So nobody thinks that the app jumped.
    const look = `setpts=(PTS-STARTPTS)/${s.speed ?? 1},fps=${FPS}${s.jump ? ',fade=t=in:st=0:d=0.3:color=0xd5dcda' : ''},tpad=stop_mode=clone:stop_duration=1`;
    ffmpeg('-ss', String(s.from), '-i', s.source, ...still, '-filter_complex', `[0:v]${look}[f];[1:v]format=yuv420p,setsar=1[c];[c][f]hstack[v]`, '-map', '[v]', ...length, ...CODE, out);
  } else if (s.clip) {
    const { x, y, width, height } = HOLE;
    ffmpeg('-i', s.clip, ...still, '-filter_complex', `[0:v]setpts=PTS-STARTPTS,fps=${FPS},scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,pad=1920:1080:${x}:${y}:color=0x12324a,tpad=stop_mode=clone:stop_duration=600[f];[f][1:v]overlay=0:0:shortest=0,format=yuv420p[v]`, '-map', '[v]', ...length, ...CODE, out);
  } else {
    ffmpeg(...still, '-vf', 'format=yuv420p,setsar=1', ...length, ...CODE, out);
  }
  parts.push(out);
}
await chrome.close();
writeFileSync(`${dir}/cut/list.txt`, parts.map((p) => `file '${p.split('/').at(-1)}'`).join('\n'));
// Some players do not start a video that has no sound track at all.
ffmpeg('-f', 'concat', '-safe', '0', '-i', `${dir}/cut/list.txt`, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '64k', '-shortest', '-movflags', '+faststart', `${dir}/demo.mp4`);

/* ---------- captions and a look at it ---------- */

function time(/** @type {number} */ t) {
  const ms = Math.round(t * 1000);
  const two = (/** @type {number} */ n) => String(Math.floor(n)).padStart(2, '0');
  return `${two(ms / 3.6e6)}:${two((ms / 6e4) % 60)}:${two((ms / 1000) % 60)},${String(ms % 1000).padStart(3, '0')}`;
}
const plain = (/** @type {string} */ t) => t.replace(/\*/g, '');
writeFileSync(`${dir}/demo.srt`, list.map((s, i) => `${i + 1}\n${time(s.at)} --> ${time(s.at + s.secs - 0.05)}\n${plain(s.say ?? [s.title, ...(s.lines ?? []).map((/** @type {string[]} */ l) => l.join(': ')), s.text].filter(Boolean).join('\n'))}\n`).join('\n'));
const inputs = list.flatMap((s) => ['-ss', String(Math.max(0, s.at + s.secs * 0.6)), '-i', `${dir}/demo.mp4`]);
const cols = 4;
rmSync(`${dir}/demo.png`, { force: true });
ffmpeg(...inputs, '-filter_complex', `${list.map((_, i) => `[${i}:v]trim=end_frame=1,scale=640:360[p${i}];`).join('')}${list.map((_, i) => `[p${i}]`).join('')}xstack=inputs=${list.length}:layout=${list.map((_, i) => `${(i % cols) * 640}_${Math.floor(i / cols) * 360}`).join('|')}:fill=black[v]`, '-map', '[v]', '-frames:v', '1', `${dir}/demo.png`);
console.log(`${dir}/demo.mp4, ${Math.round(seconds(`${dir}/demo.mp4`))} s`);
