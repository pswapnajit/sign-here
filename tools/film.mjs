// Films the app for the demo video: the real pages, in the real Chrome, against the real API.
//   PLAYWRIGHT=/path/to/node_modules/playwright node tools/film.mjs [letter] [own] [--mock] [--show]
// Each scene becomes work/film/<name>.webm, and <name>.json says when everything happened.
// tools/cut.mjs makes the video out of them. --mock is only for trying out the filming.
import { createRequire } from 'node:module';
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const pw = createRequire(import.meta.url)(process.env.PLAYWRIGHT ?? 'playwright');
const base = process.env.BASE ?? 'http://localhost:5210';
const flag = (f) => process.argv.includes(f);
const mock = flag('--mock');
const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dir = 'work/film';
mkdirSync(dir, { recursive: true });

// Four to three, so that the signing is as large as it can be. The captions get the rest of the 16:9 picture.
const SIZE = { viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1.2 };
const chrome = await pw.chromium.launch({ channel: 'chrome', headless: !flag('--show'), args: ['--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'] });

/** Films one tab. Every change on the screen is written down with its time in the film. */
async function camera(page, name) {
  const file = `${dir}/${name}.webm`;
  rmSync(file, { force: true });
  page.on('pageerror', (e) => console.log('ERROR', e.message));
  await page.exposeFunction('keepFilm', (b64) => appendFileSync(file, Buffer.from(b64, 'base64')));
  await page.evaluate(async () => {
    const tab = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30, width: 1440, height: 1080 }, preferCurrentTab: true });
    const type = ['video/webm;codecs=h264', 'video/webm;codecs=vp9'].find((t) => MediaRecorder.isTypeSupported(t));
    const r = new MediaRecorder(tab, { mimeType: type, videoBitsPerSecond: 16_000_000 });
    let last = Promise.resolve();
    r.ondataavailable = (e) => {
      last = last.then(async () => {
        const b = new Uint8Array(await e.data.arrayBuffer());
        let t = '';
        for (let i = 0; i < b.length; i += 8192) t += String.fromCharCode(...b.subarray(i, i + 8192));
        await window.keepFilm(btoa(t));
      });
    };
    const t0 = performance.now();
    const marks = [];
    const mark = (what, more = '') => marks.push([Math.round(performance.now() - t0) / 1000, what, more]);
    window.film = { mark, marks, type, stop: () => new Promise((ok) => { r.onstop = () => setTimeout(() => last.then(() => ok(marks)), 200); r.stop(); }) };
    // A still page sends no pictures. This keeps them coming, and nobody can see it.
    const dot = Object.assign(document.createElement('i'), { ariaHidden: 'true' });
    dot.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;z-index:99;background:rgb(214 219 216)';
    document.body.append(dot);
    let on = false;
    (function tick() { on = !on; dot.style.opacity = on ? '1' : '0.99'; requestAnimationFrame(tick); })();
    // One magenta flash. tools/cut.mjs looks for it, so it knows how far the film is behind the clock.
    const flash = document.createElement('i');
    flash.style.cssText = 'position:fixed;inset:0;z-index:100;background:#f0f';
    r.start(500);
    await new Promise((ok) => setTimeout(ok, 700));
    document.body.append(flash);
    requestAnimationFrame(() => mark('flash'));
    await new Promise((ok) => setTimeout(ok, 300));
    flash.remove();
    // Where somebody presses, there is a ring for a moment.
    addEventListener('pointerdown', (e) => {
      const ring = document.createElement('i');
      ring.style.cssText = `position:fixed;left:${e.clientX - 26}px;top:${e.clientY - 26}px;width:52px;height:52px;border:5px solid #c8321e;border-radius:50%;z-index:98;pointer-events:none`;
      document.body.append(ring);
      ring.animate([{ transform: 'scale(0.5)', opacity: 1 }, { transform: 'scale(1.15)', opacity: 0 }], { duration: 650, easing: 'ease-out' }).onfinish = () => ring.remove();
    }, true);
    const $ = (id) => document.getElementById(id);
    const was = {};
    const look = (what, value) => { if (value && was[what] !== value) mark(what, value); was[what] = value; };
    const see = () => {
      look('view', document.body.dataset.view ?? '');
      if (!$('stage')) return;
      look('phase', $('stage').dataset.phase ?? '');
      look('cue', $('cue').textContent);
      look('caption', $('caption').textContent);
      look('line', $('line-text').textContent);
      look('pencil', document.querySelector('#paper .blank[data-state="current"] .answer')?.textContent ?? '');
    };
    new MutationObserver(see).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['data-phase', 'data-view', 'hidden'] });
    see();
  });
  return {
    mark: (what, more) => page.evaluate(([w, m]) => window.film.mark(w, m), [what, more]),
    async stop() {
      const marks = await page.evaluate(() => window.film.stop());
      writeFileSync(`${dir}/${name}.json`, JSON.stringify(marks, null, 1));
      console.log(name.padEnd(8), `${Math.round(marks.at(-1)?.[0] ?? 0)} s, ${marks.length} marks`);
    },
  };
}

const visitor = { 'cf-connecting-ip': `10.${Array.from({ length: 3 }, () => Math.floor(Math.random() * 256)).join('.')}` };
const open = async (path) => {
  const context = await chrome.newContext({ ...SIZE, ...(mock && { extraHTTPHeaders: visitor }) });
  const page = await context.newPage();
  if (mock) await pretend(page);
  await page.goto(`${base}${path}${mock ? '?dev=mock' : ''}`);
  return page;
};
/** Made-up clips and readings, one of them read in two ways. */
async function pretend(page) {
  const said = { purpose: 'I have a biology class at the college.', when: 'The class is on Tuesday, January 19, at 2 pm.', where: 'It is in the science building, room 214.', kind: 'I want an interpreter in person, not on video.' };
  const clip = (text) => ({ src: '/clips/x.webm', text, avatar: 'mock' });
  const sample = { ...Object.fromEntries(Object.entries(said).map(([k, t]) => [`interpreter-${k}`, clip(t)])), ...Object.fromEntries(['yes', 'no', 'one', 'two'].map((k) => [k, clip(`${k}.`)])) };
  await page.addInitScript((all) => Object.assign(globalThis, { mockSign: 1800, mockSaid: all }), Object.values(said));
  await page.route('**/clips/manifest.json', (r) => r.fulfill({ json: { ask: {}, ui: { intro: clip('This is Sign Here.') }, sample } }));
  await page.route('**/clips/x.webm', (r) => r.fulfill({ contentType: 'video/webm', body: readFileSync(process.env.MOCK_CLIP ?? 'dev/clip.webm') }));
  await page.route('**/api/read**', async (r) => {
    const { pathname } = new URL(r.request().url());
    if (pathname === '/api/read') return r.fulfill({ status: 202, json: { file: 'file_mock' } });
    if (r.request().method() === 'POST') return r.fulfill({ status: 202, json: { job: `slrtx_${r.request().postDataJSON().q}` } });
    const q = pathname.split('slrtx_')[1];
    return r.fulfill({ json: { id: 'mock', status: 'completed', model: 'mock', text: q === 'when' ? 'The class is on Thursday, January 19, at 2 pm.' : said[q] } });
  });
}
/** On the way to a button the eye needs a moment. */
const press = async (page, selector) => { const b = page.locator(selector).first(); await b.waitFor(); await page.waitForTimeout(900); await b.click(); };
const phase = (page, p, timeout = 60_000) => page.waitForFunction((x) => document.getElementById('stage').dataset.phase === x, p, { timeout });

const scenes = {
  /** The sample signer fills in a whole letter by itself. Then the office answers, and the answer comes back in ASL. */
  async letter() {
    const page = await open('/');
    const film = await camera(page, 'letter');
    await page.waitForTimeout(1500);
    if (await page.isVisible('#intro-play')) { await press(page, '#intro-play'); await film.mark('intro'); await page.waitForTimeout(12_000); }
    await film.mark('start');
    await press(page, '#demo-agree');
    await press(page, '#demo-go');
    const end = await page.waitForFunction(() => document.body.dataset.view === 'done' || document.getElementById('stage').dataset.phase === 'paused' && 'paused', null, { timeout: 480_000 }).then((h) => h.jsonValue(), () => 'out of time');
    if (end !== true) { await film.stop(); return console.log('the letter was not finished:', end); }
    await page.waitForTimeout(6000);
    await press(page, '#open-log');
    await film.mark('log');
    await page.waitForTimeout(7000);
    await press(page, '#close-log');
    const link = await page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1') ?? '{}').reply?.url ?? document.querySelector('#theirs')?.textContent.match(/https?:\S+\/r\/[\w-]{12}/)?.[0]);
    if (!link) { await film.stop(); return console.log('there is no reply link'); }
    const office = await open(new URL(link).pathname);
    const other = await camera(office, 'office');
    await office.waitForTimeout(2500);
    await other.mark('form');
    await press(office, '#choices label');
    await office.locator('[name=text]').pressSequentially('Dana Brooks will meet you at room 214 at 1:45 pm.', { delay: 55 });
    await office.locator('[name=by]').pressSequentially('Front desk', { delay: 55 });
    await press(office, '#agree');
    await press(office, '[type=submit]');
    await other.mark('sent');
    await office.waitForTimeout(3000);
    await other.stop();
    await press(page, '#replies .reply button');
    await film.mark('answer');
    await page.waitForTimeout(mock ? 6000 : 20_000);
    await film.stop();
  },
  /** Questions from somebody's own form, and typing instead of signing. */
  async own() {
    const page = await open('/');
    const film = await camera(page, 'own');
    await press(page, '.card >> nth=2');
    await page.waitForTimeout(1200);
    await page.fill('#own-text', 'ABSENCE FORM\n1. When will your child return to school? ________\n2. Who can pick up your child? ________\nDo not write below this line.');
    await film.mark('pasted');
    await page.waitForTimeout(4500);
    await page.fill('[name=name]', 'Maya Ortiz');
    await page.fill('[name=title]', 'Absence form');
    await page.fill('[name=to]', 'Lakeside Elementary School');
    await press(page, '#agree');
    await press(page, 'button[value=type]');
    await phase(page, 'fix');
    // January 14 is a Thursday. The app has to notice.
    await film.mark('typing');
    await page.locator('#fixer-text').pressSequentially('She will be back on Tuesday, January 14.', { delay: 45 });
    await press(page, '#actions >> text=Check it in ASL');
    await phase(page, 'confirm');
    await page.waitForTimeout(3500);
    await press(page, '#actions >> text=Fix words');
    await phase(page, 'fix');
    await page.waitForTimeout(500);
    const box = page.locator('#fixer-text');
    await box.evaluate((/** @type {HTMLTextAreaElement} */ b) => { const at = b.value.indexOf('Tuesday'); b.setSelectionRange(at, at + 7); });
    await page.keyboard.type('Thursday', { delay: 90 });
    await press(page, '#actions >> text=Check it in ASL');
    await phase(page, 'confirm');
    await press(page, '#actions >> text=Yes, that is what I mean');
    await phase(page, 'locked');
    await page.waitForTimeout(1500);
    await film.stop();
  },
};

for (const n of names.length ? names : Object.keys(scenes)) await scenes[n]();
await chrome.close();
