// Runs the sample signer against the real API in Chrome and writes down what happened, second by second.
//   PLAYWRIGHT=/path/to/node_modules/playwright node tools/live.mjs [--show] [--film]
import { createRequire } from 'node:module';
import { appendFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const base = process.env.BASE ?? 'http://localhost:5210';
const has = (f) => process.argv.includes(f);
mkdirSync('work/live', { recursive: true });

// The site's clips are H.264, which only the real Chrome can play. No camera is needed.
const film = has('--film');
const chrome = await pw.chromium.launch({ channel: 'chrome', headless: !has('--show'), args: ['--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required'] });
const context = await chrome.newContext(film ? { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 } : { viewport: { width: 1280, height: 800 } });
const page = await context.newPage();
page.on('pageerror', (e) => console.log('ERROR', e.message));
page.on('console', (m) => m.type() === 'error' && console.log('console', m.text()));
if (film) {
  rmSync('work/live/film.webm', { force: true });
  await page.exposeFunction('keepFilm', (b64) => appendFileSync('work/live/film.webm', Buffer.from(b64, 'base64')));
}
await page.goto(base);
await page.evaluate(() => {
  const t0 = performance.now();
  const $ = (id) => document.getElementById(id);
  const seen = (window.seen = []);
  let last = '';
  let logged = 0;
  setInterval(() => {
    const now = [$('stage').dataset.phase, $('cue').textContent, $('caption').textContent, $('line-text').textContent, document.body.dataset.view].join(' | ');
    if (now !== last) { last = now; seen.push([Math.round(performance.now() - t0) / 1000, 'screen', now]); }
    const items = [...$('log-list').children].reverse();
    for (; logged < items.length; logged++) seen.push([Math.round(performance.now() - t0) / 1000, 'event', items[logged].innerText.replace(/\n/g, ' ')]);
  }, 50);
});
/** Chrome films its own tab: 1080p, 30 frames a second, sharp enough for hands. */
if (film) {
  await page.evaluate(async () => {
    const tab = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, width: 1920, height: 1080 }, preferCurrentTab: true });
    const r = new MediaRecorder(tab, { mimeType: 'video/webm;codecs=vp9', videoBitsPerSecond: 12_000_000 });
    let last = Promise.resolve();
    r.ondataavailable = (e) => {
      last = last.then(async () => {
        const b = new Uint8Array(await e.data.arrayBuffer());
        let t = '';
        for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
        await window.keepFilm(btoa(t));
      });
    };
    window.stopFilm = () => new Promise((ok) => { r.onstop = () => setTimeout(() => last.then(ok), 200); r.stop(); });
    r.start(1000);
  });
  await page.waitForTimeout(2500);
}
await page.check('#demo-agree');
await page.click('#demo-go');
const done = await page.waitForFunction(() => document.body.dataset.view === 'done' || ['choose', 'paused'].includes(document.getElementById('stage').dataset.phase), null, { timeout: 240_000 }).then(() => true, () => false);
await page.waitForTimeout(film ? 4000 : 500);
if (film) await page.evaluate(() => window.stopFilm());
const seen = await page.evaluate(() => window.seen);
for (const [t, kind, text] of seen) console.log(String(t).padStart(7), kind.padEnd(6), text.slice(0, 220));
await page.screenshot({ path: 'work/live/end.png', fullPage: true });
writeFileSync('work/live/run.json', JSON.stringify(seen, null, 1));
console.log(done ? 'finished on' : 'ran out of time on', await page.evaluate(() => `${document.body.dataset.view} / ${document.getElementById('stage').dataset.phase}`));
await context.close();
await chrome.close();
