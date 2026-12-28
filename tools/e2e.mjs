// Walks through the site in real browsers with a pretend camera and pretend readings.
// Needs Playwright:  PLAYWRIGHT=/path/to/node_modules/playwright node tools/e2e.mjs [part of a scenario name]
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { audit } from './audit.mjs';
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT ?? 'playwright');
const base = process.env.BASE ?? 'http://localhost:5210';
const dev = (f) => fileURLToPath(new URL(`../dev/${f}`, import.meta.url));
const cache = `${homedir()}/Library/Caches/ms-playwright`;
const webkitDir = existsSync(cache) ? readdirSync(cache).find((d) => d.startsWith('webkit-')) : null;

const chrome = await pw.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const safari = await pw.webkit.launch(webkitDir ? { executablePath: `${cache}/${webkitDir}/pw_run.sh` } : {}).catch((e) => { console.log(`skip Safari's engine: ${e.message.split('\n')[0]}`); return null; });
let bad = 0;
let good = 0;

const SAMPLE = { purpose: 'I have a biology class at the college.', when: 'The class is on Tuesday at 2 pm.', where: 'It is in room 214.', kind: 'I want an interpreter in person, not on video.' };
const clip = (text) => ({ src: '/clips/x.webm', text });
const MANIFEST = { ask: {}, ui: { intro: clip('This is Sign Here.') }, sample: { ...Object.fromEntries(Object.entries(SAMPLE).map(([k, t]) => [`interpreter-${k}`, clip(t)])), yes: clip('Yes.'), no: clip('No.'), one: clip('One.'), two: clip('Two.') } };
const saved = (more = {}) => `localStorage.setItem('sign-here:1', '${JSON.stringify({ id: 'letter-1', letterId: 'interpreter', typed: { name: 'Maya Ortiz', to: 'Lakeside Community College', identity: 'Deaf' }, answers: { ...Object.fromEntries(Object.entries(SAMPLE).map(([k, text]) => [k, { text, locked: true, seen: true, how: 'signed' }])), more: { text: '', locked: false, skipped: true } }, extras: true, signed: true, watched: true, ...more })}')`;
/** Every run is another visitor. Otherwise the fifth run of a day reaches the site's own limits. */
const WHO = { 'cf-connecting-ip': `10.${Array.from({ length: 3 }, () => Math.floor(Math.random() * 256)).join('.')}` };
/** Runs long waits of the app in a moment, for example { 150000: 2500 }. */
const sooner = (waits) => `{ const real = window.setTimeout; const waits = ${JSON.stringify(waits)}; window.setTimeout = (f, ms, ...a) => real(f, waits[ms] ?? ms, ...a); }`;

/**
 * Opens the site. `second` is what the careful reading returns for each question.
 * Without one, it agrees with the live reading. `hold` keeps a result back until its promise is done.
 * `judge` is the language model: do these two say the same? Without it, the rules of the page decide.
 */
async function visit(browser, name, { second = {}, late = 0, hold = {}, fast = false, size = { width: 1280, height: 860 }, camera = true, clips = false, peer = false, before = null, judge = () => null } = {}) {
  const context = await browser.newContext({ viewport: size, extraHTTPHeaders: WHO, permissions: browser === chrome && camera ? ['camera', 'clipboard-read', 'clipboard-write'] : [] });
  context.setDefaultTimeout(12_000);
  const page = await context.newPage();
  const errors = [];
  const asked = [];
  const compared = [];
  const live = {};
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.route('**/api/read**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === '/api/read') return route.fulfill({ status: 202, json: { file: `file_${asked.push(null) + 1000}` } });
    if (req.method() === 'POST') { const { q } = req.postDataJSON(); live[q] = await page.evaluate(() => globalThis.mockLast).catch(() => ''); return route.fulfill({ status: 202, json: { job: `slrtx_${q}` } }); }
    const q = path.split('slrtx_')[1];
    if (late) await new Promise((r) => setTimeout(r, late));
    if (hold[q] && !(await Promise.race([hold[q].then(() => true), new Promise((r) => setTimeout(r, 50))]))) return route.fulfill({ json: { status: 'processing' } }).catch(() => {});
    const text = second[q] ?? live[q] ?? 'I have a biology class at the college.';
    return route.fulfill({ json: { id: `slrtx_${q}`, status: 'completed', model: 'mock', text } }).catch(() => {});
  });
  await page.route('**/api/same', (route) => {
    const two = route.request().postDataJSON();
    compared.push(two);
    const same = judge(two);
    return (same === 'offline' ? route.abort() : route.fulfill({ json: { same } })).catch(() => {});
  });
  if (clips) {
    await page.route('**/clips/manifest.json', (r) => r.fulfill({ json: clips === true ? MANIFEST : clips }));
    await page.route('**/clips/*.webm', (r) => r.fulfill({ contentType: 'video/webm', body: readFileSync(dev('clip.webm')) }));
  }
  if (peer) await page.addInitScript({ path: dev('peer.js') });
  for (const b of [before].flat()) if (b) await page.addInitScript(b);
  await page.addInitScript(() => addEventListener('DOMContentLoaded', () => {
    const stage = document.getElementById('stage'); // the page for the office has none
    if (stage) new MutationObserver(() => { globalThis.changedAt = performance.now(); }).observe(stage, { attributes: true, attributeFilter: ['data-phase'] });
  }));
  if (fast) await page.addInitScript(() => Object.assign(globalThis, { mockSign: 150, mockSlow: 100 }));
  const p = {
    page, errors, asked, compared,
    check: (what, ok, more = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} [${name}] ${what}${more ? `  ${more}` : ''}`); ok ? good++ : bad++; },
    phase: (x, timeout = 12_000) => page.waitForFunction((y) => document.getElementById('stage').dataset.phase === y, x, { timeout }).then(() => true, () => false),
    now: () => page.evaluate(() => document.getElementById('stage').dataset.phase),
    cue: () => page.textContent('#cue'),
    caption: () => page.textContent('#caption'),
    live: () => page.waitForFunction(() => document.getElementById('line-text').textContent === 'Live', null, { timeout: 12_000 }).then(() => true, () => false),
    view: (v, timeout = 12_000) => page.waitForFunction((x) => document.body.dataset.view === x, v, { timeout }).then(() => true, () => false),
    move: (on) => page.evaluate((x) => mockCall.move(x), on),
    locked: () => page.locator('#paper .blank[data-state=locked]').count(),
    set: (what) => page.evaluate((x) => Object.assign(globalThis, x), what),
    /** Like somebody who first looks at the new buttons. A press in the first half second does not count. */
    press: async (text) => { await page.waitForFunction(() => performance.now() - (globalThis.changedAt ?? 0) > 520); await page.click(`#actions >> text=${text}`); },
    /** At once, as from a key, and only if the button is still there. */
    tap: (text) => page.evaluate((t) => [...document.querySelectorAll('#actions button')].find((b) => b.textContent === t)?.click(), text),
    /** Where a finger would go for this button. */
    async place(text) { const b = await page.locator(`#actions >> text=${text}`).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; },
    /** The question may already be over. */
    async answer() { await page.waitForFunction(() => ['ask', 'listen'].includes(document.getElementById('stage').dataset.phase)); await this.tap('I am ready to answer'); return this.phase('listen'); },
    async sign() { await this.answer(); await this.live(); await this.press('Start reading now'); await this.phase('signing'); await page.waitForTimeout(250); await this.press('I am done'); },
    async yes() { await this.phase('confirm'); await this.press('Yes, that is what I mean'); await this.phase('locked'); },
    /** Signs a short reply: a movement, then stillness. */
    async signs(text) { await this.set({ mockReply: text }); await this.move(true); await page.waitForTimeout(150); await this.move(false); },
    /** Four answers and no fifth one. */
    async answers() { for (let i = 0; i < 4; i++) { await this.sign(); await this.yes(); } await this.phase('ask'); await this.answer(); await this.press('Skip this one'); },
    /** From the last answer to the finished page. */
    async name() { await this.phase('extras', 25_000); await this.press('Go on'); await this.phase('rest'); await this.tap('Skip watching'); await this.phase('name', 20_000); await this.press('Yes, put my name on it'); return this.view('done'); },
    camera: () => page.evaluate(() => document.getElementById('me').srcObject?.getTracks().map((t) => t.readyState).join() ?? 'none'),
  };
  await page.goto(peer ? base : `${base}/?dev=mock`);
  return p;
}
async function fillIn(p, start = 'camera') {
  await p.page.click('.card >> nth=0');
  await p.page.fill('[name=name]', 'Maya Ortiz');
  await p.page.fill('[name=to]', 'Lakeside Community College');
  await p.page.check('#agree');
  await p.page.click(`button[value=${start}]`);
}
/** Errors are counted before the screenshot, because taking one adds a style that the page's own rules refuse. */
async function end(p, picture) {
  p.check('no errors in the console', p.errors.length === 0, p.errors.slice(0, 3).join(' | '));
  if (picture) await p.page.screenshot({ path: `work/${picture}.png`, fullPage: true });
  await p.page.context().close();
}

const scenarios = {
  async 'hands-free'() {
    const p = await visit(chrome, 'hands-free');
    const { page, check, phase, move } = p;
    await page.click('.card >> nth=0');
    await page.fill('[name=name]', 'Maya Ortiz');
    await page.fill('[name=to]', 'Lakeside Community College');
    for (const mode of ['camera', 'type']) {
      await page.click(`button[value=${mode}]`);
      check(`will not start before the terms are accepted (${mode})`, (await page.textContent('#setup-error')).includes('user agreement'));
      await page.waitForTimeout(520);
    }
    await page.check('#agree');
    await page.click('button[value=camera]');
    check('asks the first question', await phase('ask'));
    check('and says where they are, for a screen reader', await page.evaluate(() => document.querySelector('#work h1')?.textContent === 'Your letter' && document.activeElement !== document.body));
    check('then waits for signing', await p.answer());
    await p.live();
    await page.waitForTimeout(300);
    await move(true);
    check('starts by itself when signing starts', await phase('signing', 2000));
    await page.waitForTimeout(300); await move(false); await page.waitForTimeout(1100); await move(true); await page.waitForTimeout(900);
    check('a short thinking pause does not end the answer', (await p.now()) === 'signing');
    await move(false);
    check('stops by itself after a longer pause', await phase('check', 6000), await p.caption());
    check('no yes button before the sign-back is over', (await page.locator('#actions >> text=Yes').count()) === 0);
    check('asks for a yes', await phase('confirm') && (await page.locator('#actions >> text=Yes').count()) === 1);
    check('nothing is on the letter before the yes', (await p.locked()) === 0);
    await p.set({ mockReply: 'Yes, but change Tuesday to Thursday.' });
    await move(true); await page.waitForTimeout(150); await move(false); await page.waitForTimeout(1700);
    check('"yes, but" never counts as a yes', (await p.locked()) === 0, await p.cue());
    await p.set({ mockReply: 'Yes.', mockSign: 6000 });
    await move(true); await page.waitForTimeout(150); await move(false);
    check('signing YES puts it on the letter', await phase('locked', 5000));
    check('next question', await phase('ask'));
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')));
    check('the answer is saved on this device, the video is not', Object.keys(kept.answers).length === 1 && !JSON.stringify(kept).includes('blob:'));
    // Answering before the question is over
    await move(true); await page.waitForTimeout(400); await move(false); await page.waitForTimeout(700);
    check('scratching your nose does not stop the question', (await p.now()) === 'ask');
    await move(true);
    check('signing early stops the question and is read from its start', await phase('signing', 4000) && (await page.evaluate(() => mockCall.preroll)) === 60);
    await end(p);
  },
  async 'whole letter'() {
    const p = await visit(chrome, 'whole letter');
    const { page, check, phase } = p;
    await fillIn(p);
    for (let i = 0; i < 5; i++) {
      await phase('ask'); await p.answer();
      await page.waitForTimeout(150); await page.keyboard.press('Space'); await phase('signing'); await page.waitForTimeout(600); await page.keyboard.press('Space');
      await phase('confirm'); await page.keyboard.press('y'); await phase('locked');
    }
    await phase('extras');
    await page.focus('#want-how'); await page.keyboard.press('Space');
    await page.focus('#cue'); await page.keyboard.press('Space');
    await phase('name', 25_000); await page.keyboard.press('y');
    check('five answers and a name with the keyboard only', await p.view('done', 20_000));
    check('the camera is off and the call is over', await page.evaluate(() => document.getElementById('me').srcObject.getTracks().every((t) => t.readyState === 'ended') && mockCall.state === 'closed'));
    check('says what was checked', (await page.textContent('#done-lede')) === 'The avatar signed every sentence before your name went on. Now it can go.', await page.textContent('#done-lede'));
    const film = await page.evaluate(async () => { const v = document.querySelector('#mine video'); v.click(); await new Promise((r) => setTimeout(r, 500)); return { n: document.querySelectorAll('#mine video').length, w: v.videoWidth, t: v.currentTime }; });
    check('each answer keeps its own clip', film.n === 5 && film.w === 640 && film.t > 0, JSON.stringify(film));
    await page.click('#copy');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check('the copied letter is complete, and the name is the end of it', /Hello Lakeside/.test(copied) && /checked them in ASL before sending this letter\.\n\nThank you,\nMaya Ortiz$/.test(copied), copied.slice(-90));
    check('no line is pushed to the side', await page.evaluate(() => new Set([...document.querySelectorAll('#theirs .fixed')].map((l) => Math.round(l.getBoundingClientRect().left))).size === 1));

    await page.emulateMedia({ media: 'print' });
    check('on paper it is a letter, without the marks of the form', !(await page.isVisible('#theirs .form-head')) && await page.isVisible('#theirs h2') && !(await page.isVisible('#theirs .edit')));
    await page.emulateMedia({ media: null });
    await page.click('#watch-letter');
    const lit = await page.waitForFunction(() => document.querySelector('#theirs .part.now .label')?.textContent === 'What it is for', null, { timeout: 15_000 }).then(() => true, () => false);
    check('the avatar signs the whole letter and marks the line it is on', lit, await page.textContent('#done-caption'));
    await page.click('#done-stop');
    check('and can be stopped', await page.evaluate(() => document.getElementById('done-stage').hidden && mockCall.state === 'closed' && !document.querySelector('.now')));

    await page.click('#theirs .blank >> nth=1 >> text=Change');
    check('one answer can be changed from here', await phase('ask') && (await p.locked()) === 4);
    check('the terms are not asked again', await page.evaluate(() => document.body.dataset.view === 'work'));
    await p.press('Keep what I had');
    check('or kept, and the name waits for a new yes', await phase('name', 15_000) && (await page.textContent('#paper .name')).includes('Sign here'));
    await p.press('Yes, put my name on it');
    check('then it is ready again', await p.view('done', 15_000) && (await page.textContent('#theirs')).includes('every Tuesday at 2 pm'));

    await end(p, 'e2e-letter');
  },
  async 'finished letter'() {
    const reply = await (await fetch(`${base}/api/letters`, { method: 'POST', headers: { origin: base, ...WHO }, body: JSON.stringify({ form: 'SH-1', subject: 'Request', from: 'Maya Ortiz' }) })).json();
    const p = await visit(chrome, 'finished letter', { before: saved({ reply }), fast: true });
    const { page, check } = p;
    await page.click('text=Open my finished letter');
    check('a saved letter opens again', await p.view('done') && (await page.textContent('#theirs')).includes('Tuesday at 2 pm') && (await page.textContent('#theirs')).includes('reply here in one minute'));
    await page.click('#theirs .blank >> nth=1 >> text=Change');
    await p.view('setup'); await page.click('.back'); await page.click('text=Open my finished letter');
    check('changing your mind about a change loses nothing', await p.view('done') && (await page.locator('#theirs .blank').count()) === 4, `${await page.locator('#theirs .blank').count()} answers`);
    const office = await page.context().newPage();
    await office.goto(await page.getAttribute('#their-page', 'href'));
    await office.check('[name=booked][value=booked]');
    await office.fill('[name=text]', 'Dana will be there at 1:45 pm.');
    await office.fill('[name=by]', 'Front desk');
    await office.click('text=Send my reply');
    check('the office agrees before its words go anywhere', (await office.textContent('#error')).includes('Please agree') && await office.isVisible('#form'));
    await office.check('#agree');
    await office.click('text=Send my reply');
    check('the office can answer', await office.waitForSelector('text=Sent. Thank you.').then(() => true, () => false));
    await office.goto(base); // the same browser, as if they came back another day
    check('the first page says that they answered', await office.waitForSelector('text=They answered. See it in ASL').then(() => true, () => false));
    await office.goto(`${base}/r/nothing-here`);
    check('a link that is over says so', await office.waitForSelector('text=This letter is no longer here.').then(() => true, () => false));
    await office.route('**/api/letters/**', (r) => r.fulfill({ status: 500, json: {} })); await office.goto(reply.url);
    check('trouble on our side does not say that', await office.waitForSelector('text=I could not load the letter.').then(() => true, () => false));
    await office.close();
    check('and the answer arrives', await page.waitForSelector('#replies .reply', { timeout: 20_000 }).then(() => true, () => false), await page.textContent('#replies').catch(() => ''));
    await page.click('#replies >> text=See it in ASL');
    check('in ASL', await page.waitForFunction(() => globalThis.mockSigned?.some((t) => t.includes('Dana will be there'))).then(() => true, () => false));
    await page.click('#again');
    check('erasing takes a second press', await page.isVisible('#erase'));
    await page.click('#erase-yes');
    await page.waitForURL((u) => !u.search);
    check('and then it starts from the first page', await p.view('home'));
    await end(p);
  },
  async 'two readings differ'() {
    const p = await visit(chrome, 'two readings differ', { second: { purpose: 'I have a chemistry test at the college' } });
    const { page, check, phase } = p;
    await fillIn(p);
    await phase('ask');
    await p.sign();
    check('shows both and asks', await phase('choose', 9000));
    check('there is no yes until one is picked', (await page.locator('#actions >> text=Yes').count()) === 0);
    const lit = (n) => page.waitForFunction((i) => [...document.querySelectorAll('#second .option')].findIndex((o) => o.classList.contains('now')) === i, n, { timeout: 15_000 }).then(() => true, () => false);
    check('signs the first reading by itself, and marks it', await lit(0) && (await p.caption()) === 'I have a biology class at the college.', await p.caption());
    await page.screenshot({ path: 'work/e2e-second.png' });
    check('and then the second', await lit(1) && (await p.caption()) === 'I have a chemistry test at the college.' && (await p.locked()) === 0, await p.caption());
    await p.signs('Hello.');
    check('any other sign asks again', await page.waitForFunction(() => /NUMBER ONE or NUMBER TWO/.test(document.getElementById('cue').textContent)).then(() => true, () => false) && (await p.now()) === 'choose', await p.cue());
    await p.signs('Two.');
    check('signing TWO picks the second, which is signed back before the yes', (await phase('check')) && (await phase('confirm')) && (await p.caption()) === 'I have a chemistry test at the college.' && (await p.locked()) === 0, await p.caption());
    await p.press('Sign again');
    check('signing again starts over', await phase('listen'));
    await p.sign(); await phase('choose', 9000);
    await page.click('#second .option >> nth=1 >> text=Watch');
    check('one of them can be watched again', await lit(1));
    await p.signs('Neither.');
    check('NEITHER starts over too', await phase('listen', 5000));
    await p.sign(); await phase('choose', 9000); await page.waitForTimeout(600);
    const first = await page.textContent('#second .option p');
    await page.click('#second .option >> nth=0 >> text=This one');
    check('the buttons still work', await phase('check') && await phase('confirm') && (await p.caption()) === first && !first.includes('chemistry'), first);
    await end(p);
  },
  async 'a language model compares'() {
    const second = { purpose: 'I am studying biology in college', when: 'It was every Tuesday at 2 pm', where: 'Room 241 in the science building', kind: 'I want an interpreter who comes in person, not a video' };
    const p = await visit(chrome, 'a language model compares', { second, fast: true, judge: ({ b }) => (/studying/.test(b) ? true : /was/.test(b) ? false : 'offline') });
    const { page, check, phase } = p;
    const both = () => page.textContent('#second');
    /** The second reading comes a moment later. */
    const quiet = async (n) => { for (let i = 0; i < 80 && p.compared.length < n; i++) await page.waitForTimeout(100); await page.waitForTimeout(400); return p.compared.length === n && (await p.now()) === 'confirm'; };
    await fillIn(p);
    await phase('ask'); await p.sign();
    check('other words for the same are no reason to ask', await phase('confirm') && await quiet(1), `${await p.now()}, compared ${p.compared.length}`);
    check('the model gets the question and the two readings, nothing else', JSON.stringify(p.compared[0]) === JSON.stringify({ ask: 'What do you need the interpreter for?', a: 'I have a biology class at the college.', b: second.purpose }), JSON.stringify(p.compared[0]));
    await p.yes();
    await phase('ask'); await p.sign();
    check('one small word that changes the meaning is', await phase('choose', 9000) && (await both()).includes('was every Tuesday'));
    await page.waitForTimeout(600); await page.click('#second .option >> nth=0 >> text=This one'); await p.yes();
    await phase('ask'); await p.sign();
    check('the rules see another room number, and the model is not asked', await phase('choose', 9000) && (await both()).includes('241'));
    await page.waitForTimeout(600); await page.click('#second .option >> nth=0 >> text=This one'); await p.yes();
    await phase('ask'); await p.sign();
    check('and they let the same thing pass', await phase('confirm') && await quiet(3), `${await p.now()}, compared ${p.compared.length}`);
    await end(p);
  },
  async 'late second reading'() {
    const p = await visit(chrome, 'late second reading', { second: { purpose: 'I have a chemistry test at the college' }, late: 6000 });
    const { page, check, phase } = p;
    await fillIn(p);
    await phase('ask'); await p.sign(); await p.yes();
    check('a yes that came first counts for now', (await p.locked()) === 1);
    await phase('ask');
    check('a later disagreement reopens the line', await page.waitForSelector('#paper .blank >> text=Look again', { timeout: 12_000 }).then(() => true, () => false) && (await p.locked()) === 0);
    check('without interrupting the next question', (await p.now()) === 'ask' || (await p.now()) === 'listen', await p.now());
    for (let i = 0; i < 3; i++) { await p.sign(); await p.yes(); }
    await phase('ask'); await p.answer(); await p.press('Skip this one');
    check('and it is asked at the end, before the letter is done', await phase('choose', 25_000) && (await page.textContent('#second')).includes('chemistry'));
    await page.waitForTimeout(600);
    await page.click('#second .option >> nth=0 >> text=This one');
    await p.yes();
    check('then the letter is done', await p.name());
    await end(p);
  },
  async 'line trouble'() {
    const p = await visit(chrome, 'line trouble');
    const { page, check, phase } = p;
    await fillIn(p);
    await p.answer(); await p.live();
    await p.press('Start reading now'); await phase('signing'); await page.waitForTimeout(600);
    await page.evaluate(() => mockCall.lose());
    check('losing the line does not lose the answer', (await p.now()) === 'signing' && (await page.textContent('#keys')).includes('still recording'));
    await p.press('I am done');
    check('the recording is read instead', await phase('check', 9000), await p.caption());
    await p.live(); await page.waitForTimeout(300);
    const before = await page.evaluate(() => mockCalls.length);
    await page.evaluate(() => mockCall.lose());
    check('losing it during the sign-back connects again and signs it again', await phase('confirm', 15_000) && (await page.evaluate(() => mockCalls.length)) === before + 1);
    check('the answer still counts as seen', (await p.cue()) === 'Is this what you mean?', await p.cue());
    await p.press('Yes, that is what I mean'); await phase('ask');

    await p.set({ mockBusy: true });
    await page.evaluate(() => mockCall.lose());
    await page.waitForTimeout(1500);
    check('a busy line never keeps anybody waiting', await p.answer() && (await page.textContent('#keys')).includes('in line'), await page.textContent('#keys'));
    await p.press('Start'); await phase('signing'); await page.waitForTimeout(500); await p.press('I am done');
    check('and the answer is read from the recording', await phase('confirm', 25_000), await p.cue());
    await p.set({ mockBusy: false });
    check('when the line is free, the sign-back can be watched', await p.live() && await page.waitForFunction(() => document.getElementById('cue').textContent.includes('Watch it again'), null, { timeout: 6000 }).then(() => true, () => false), await p.cue());
    await p.press('Watch again'); await phase('check');
    check('and then it counts', await phase('confirm') && (await p.cue()) === 'Is this what you mean?');

    await p.press('Sign again'); await phase('listen');
    for (let i = 0; i < 6; i++) { await page.evaluate(() => mockCall.lose()); await page.waitForTimeout(1100); }
    const calls = await page.evaluate(() => mockCalls.length);
    await page.waitForTimeout(1500);
    check('a line that keeps dropping is given up, not redialed for ever', (await page.evaluate(() => mockCalls.length)) === calls && calls < 12 && (await page.textContent('#keys')).includes('keeps dropping'), `${calls} calls`);
    await end(p);
  },
  async 'nobody there'() {
    const p = await visit(chrome, 'nobody there', { before: sooner({ 150000: 2500 }) });
    const { page, check, phase } = p;
    await fillIn(p);
    await p.answer(); await p.live();
    check('after a while it pauses', await phase('paused', 8000), await p.cue());
    check('with the camera and the call off', await page.evaluate(() => document.getElementById('me').srcObject.getTracks().every((t) => t.readyState === 'ended') && mockCall.state === 'closed'));
    await p.press('Continue');
    check('and goes on where it was', await phase('listen') && (await p.camera()) === 'live');
    await p.press('Type it instead'); await phase('fix');
    await page.fill('#fixer-text', 'I have to think about this');
    await page.waitForTimeout(3000);
    check('somebody who types is not interrupted, but the camera goes off', (await p.now()) === 'fix' && (await page.inputValue('#fixer-text')) === 'I have to think about this' && (await p.camera()) === 'ended', await p.camera());
    await p.press('Check it in ASL');
    check('and comes back for the sign-back', await phase('confirm', 15_000) && (await p.camera()) === 'live' && (await p.cue()) === 'Is this what you mean?', await p.cue());
    await end(p);
  },
  async 'sample signer by itself'() {
    const said = ['I study biology in college.', 'The class is on Thursday at 2 pm.', SAMPLE.when, SAMPLE.where, SAMPLE.kind];
    const p = await visit(chrome, 'sample signer by itself', { clips: true, fast: true, judge: ({ b }) => (b.startsWith('I study') ? true : null) });
    const { page, check, phase } = p;
    await p.set({ mockSaid: [...said] });
    await page.click('#demo-go');
    check('nothing starts without the ticked box', await page.evaluate(() => document.body.dataset.view === 'home' && document.activeElement.id === 'demo-agree' && mockCalls.length === 0 && /Please agree/.test(document.getElementById('demo-error').textContent)));
    await page.check('#demo-agree');
    await page.click('#demo-go');
    const at = Date.now();
    check('one press starts it', await phase('ask'));
    check('other words for the same get a YES', await page.waitForFunction(() => /signs (YES|NO)/.test(document.getElementById('cue').textContent), null, { timeout: 30_000 }).then(() => p.cue()).then((c) => c.startsWith('The sample signer signs YES')), await p.cue());
    await page.waitForFunction(() => /Thursday/.test(document.getElementById('caption').textContent), null, { timeout: 60_000 });
    check('people who do not sign can see what was meant', (await page.textContent('#script')).includes('on Tuesday at 2 pm'), await page.textContent('#script'));
    await p.set({ mockReply: 'No.' });
    check('a wrong reading gets a NO', await page.waitForFunction(() => document.getElementById('cue').textContent.includes('signs NO'), null, { timeout: 15_000 }).then(() => true, () => false));
    await page.waitForFunction(() => document.getElementById('stage').dataset.phase === 'listen', null, { timeout: 15_000 });
    await p.set({ mockReply: 'Yes.' });
    check('and the letter gets finished without another press', await p.view('done', 90_000), `${Math.round((Date.now() - at) / 1000)} s with one-second clips`);
    const letter = await page.textContent('#theirs');
    check('visitors can be the office', letter.includes('reply here in one minute') && (await page.textContent('#their-page')).includes('Be the office') && /\/r\/[\w-]+$/.test(await page.getAttribute('#their-page', 'href')));
    check('with the right day on it', letter.includes('Tuesday at 2 pm') && !letter.includes('Thursday'));
    check("it does not replace a letter of the visitor's own", (await page.evaluate(() => localStorage.getItem('sign-here:1'))) === null);
    await end(p, 'e2e-sample');
  },
  async 'sample signer misread three times'() {
    const p = await visit(chrome, 'sample signer misread three times', { clips: true });
    const { page, check, phase } = p;
    await p.set({ mockSaid: ['I like turtles.', 'I like turtles.', 'I like turtles.', 'I like turtles.'], mockReply: 'No.' });
    await page.check('#demo-agree');
    await page.click('#demo-go');
    check('it types the words instead, and says so', await page.waitForFunction(() => document.getElementById('cue').textContent.includes('types it instead'), null, { timeout: 60_000 }).then(() => true, () => false), await p.cue());
    await p.set({ mockReply: 'Yes.' });
    check('typed words are signed back too', await phase('check', 15_000) && await phase('confirm') && (await p.locked()) === 0);
    check('and get the YES that puts them on the letter', await phase('locked', 15_000), await p.cue());
    check('with the words that were meant', (await page.textContent('#caption')).includes(SAMPLE.purpose.replace(/\.$/, '')), await page.textContent('#caption'));
    await end(p);
  },
  async 'typing'() {
    const p = await visit(chrome, 'typing', { camera: false });
    const { page, check, phase } = p;
    await fillIn(p, 'type');
    check('no camera is needed', await phase('fix', 15_000));
    await page.fill('#fixer-text', 'I have an ambulance emergency');
    await p.press('Check it in ASL');
    check('an emergency is not for this app', await phase('refused') && (await p.cue()).includes('emergency'), await p.caption());
    await p.press('Type again'); await phase('fix');
    await page.fill('#fixer-text', 'I have surgery at the hospital');
    await p.press('Check it in ASL');
    check('an interpreter for the hospital is fine, and typed words are signed back', await phase('check') && await page.waitForFunction(() => mockSigned?.includes('I have surgery at the hospital.'), null, { timeout: 9000 }).then(() => true, () => false));
    await p.yes();
    check('then they count', (await p.locked()) === 1);
    await end(p);
  },
  async 'changing your mind'() {
    const p = await visit(chrome, 'changing your mind');
    const { page, check, phase } = p;
    await fillIn(p);
    await p.answer(); await p.live();
    await p.press('Start reading now'); await phase('signing'); await page.waitForTimeout(300);
    await p.press('I am done'); await phase('reading');
    await p.tap('Type it instead'); await phase('fix');
    await page.fill('#fixer-text', 'My own words');
    await page.waitForTimeout(1500);
    check('a reading that arrives late does not replace what you type', (await p.now()) === 'fix' && (await page.inputValue('#fixer-text')) === 'My own words');
    await p.press('Check it in ASL'); await phase('check');
    await p.tap('Skip watching');
    check('you may skip the signing', await phase('confirm') && (await p.cue()).includes('not seen all of it'), await p.cue());
    await p.press('Yes, that is what I mean'); await phase('locked');
    check('but then the letter does not say it was checked', (await page.textContent('#paper .stamp')) === 'I said yes');
    const from = await page.evaluate(() => { document.querySelector('#paper .edit').focus(); return document.activeElement.textContent; });
    await phase('ask'); // the letter is drawn again
    await page.keyboard.press('Shift+Tab');
    check('keyboard focus is never lost', from === 'Change' && await page.evaluate(() => document.activeElement !== document.body));
    await p.answer(); await p.press('Type it instead'); await phase('fix');
    await page.fill('#fixer-text', 'Half a sent');
    await page.click('#paper .blank >> nth=0 >> text=Change');
    check('changing another line first does not lose what you typed', await phase('ask') && await (async () => { await p.press('Keep what I had'); await phase('locked'); await phase('ask'); await p.answer(); await p.press('Type it instead'); await phase('fix'); return (await page.inputValue('#fixer-text')) === 'Half a sent'; })());
    await end(p);
  },
  async 'the name goes on last'() {
    const p = await visit(chrome, 'the name goes on last', { fast: true });
    const { page, check, phase } = p;
    const name = () => page.evaluate(() => document.querySelector('#paper .name .answer').textContent);
    await fillIn(p);
    await p.view('work'); await phase('ask');
    check('the name is not on the letter while it is written', (await name()) === '' && !(await page.textContent('#paper')).includes('Maya Ortiz'));
    await p.answers();
    check('what they skipped is saved as well', await page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')).answers.more?.skipped === true));
    check('then come the sentences they may want to add, all off', await phase('extras', 15_000) && (await page.locator('#extras input:checked').count()) === 0);
    await page.route('**/api/letters', (r) => r.fulfill({ status: 429, json: { error: { code: 'daily_limit' } } }));
    await page.click('#want-reply');
    check('a reply link that fails says so', await page.waitForFunction(() => document.getElementById('reply-error').textContent.includes('works without it')).then(() => true, () => false) && !(await page.isChecked('#want-reply')));
    await page.unroute('**/api/letters');
    await page.check('#want-reply'); await page.check('#want-rights'); await page.check('#want-how');
    check('what they add is on their own copy at once', await page.waitForFunction(() => { const t = document.getElementById('paper').textContent; return /reply here in one minute/.test(t) && /Disabilities Act/.test(t) && /I signed my answers in ASL/.test(t); }).then(() => true, () => false));
    await page.screenshot({ path: 'work/e2e-extras.png' });
    await p.set({ mockSigned: [], mockSign: 400 });
    await p.press('Go on');
    check('the avatar signs the sentences they did not write', await phase('rest') && await page.waitForFunction(() => document.querySelector('#paper .part.now')?.textContent.startsWith('I am Deaf')).then(() => true, () => false));
    await page.screenshot({ path: 'work/e2e-rest.png' });
    check('and then asks for the name', await phase('name', 25_000) && (await p.cue()) === 'Put your name on this letter?' && (await name()) === '' && (await page.textContent('#paper .name')).includes('Sign here'), await p.cue());
    const signed = await page.evaluate(() => mockSigned.join(' '));
    check('only those, and no web address', signed.startsWith('Hello Lakeside') && signed.includes('I signed my answers') && !signed.includes('http') && !signed.includes('biology'), signed.slice(0, 80));
    await page.screenshot({ path: 'work/e2e-name.png' });
    await p.signs('No.');
    check('NO asks what to change', await phase('change', 5000) && (await name()) === '');
    await p.press('Nothing. Go back'); await phase('name');
    await p.signs('Yes.');
    check('a signed YES puts it on', await phase('signed', 5000) && (await name()) === 'Maya Ortiz');
    await page.screenshot({ path: 'work/e2e-signed.png' });
    check('and the letter is ready', await p.view('done') && (await page.textContent('#done-lede')).startsWith('The avatar signed every sentence'));
    await page.click('#more');
    check('adding or removing a sentence takes the name off again', await phase('extras', 15_000) && (await name()) === '' && await page.isChecked('#want-how'));
    await page.uncheck('#want-how'); await p.press('Go on');
    check('nothing new to watch, so it asks for the name', await phase('name') && (await p.cue()) === 'Put your name on this letter?');
    await p.press('Yes, put my name on it'); await p.view('done');
    check('without the sentence they took out', !(await page.textContent('#theirs')).includes('I signed my answers'));
    await end(p);
  },
  async 'what you signed'() {
    const p = await visit(chrome, 'what you signed', { before: sooner({ 150000: 60_000 }) });
    const { page, check, phase } = p;
    await p.set({ mockSign: 1500 });
    await fillIn(p); await phase('ask'); await p.sign(); await phase('check');
    const mine = () => page.evaluate(() => { const v = document.getElementById('mine-clip'); return { shown: !v.hidden && document.getElementById('me').hidden, w: v.videoWidth, plays: !v.paused, flip: getComputedStyle(v).transform, name: document.getElementById('me-who').textContent }; });
    await page.waitForFunction(() => document.getElementById('mine-clip').videoWidth > 0);
    const seen = await mine();
    check('their own signing runs beside the avatar', seen.shown && seen.w === 640 && seen.plays && seen.flip === 'none' && seen.name === 'What you signed', JSON.stringify(seen));
    await page.click('#swap');
    check('and can be made the large one', await page.evaluate(() => document.getElementById('stage').dataset.look === 'me'));
    await phase('confirm');
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'work/e2e-mine.png' });
    check('it stays for the question', (await mine()).shown);
    const signed = await page.evaluate(() => mockSigned.length);
    await p.press('Slower');
    const slow = await page.waitForFunction(() => { const v = document.getElementById('ask-clip'); return !v.hidden && v.src.startsWith('blob:') && v.videoWidth > 0 && v.currentTime > 0.2 && [v.playbackRate, v.src.slice(0, 5), v.videoWidth]; }, null, { timeout: 6000 }).then((h) => h.jsonValue(), () => null);
    check('the sign-back can be watched slower, without signing it again', String(slow) === '0.55,blob:,968' && (await page.evaluate(() => mockSigned.length)) === signed && (await p.now()) === 'confirm', String(slow));
    // NO, and then straight on with the new answer, before the app has said a word
    const before = p.asked.length;
    await p.signs('No.');
    check('the camera is back when they sign a reply', await page.evaluate(() => document.getElementById('mine-clip').hidden && !document.getElementById('me').hidden && document.getElementById('me-who').textContent === 'You'));
    await phase('listen', 5000); await p.move(true);
    check('an answer that comes right after the NO is read', await phase('signing', 3000));
    await page.waitForTimeout(500); await p.move(false);
    await phase('check', 9000);
    check('and it gets its second reading too', await page.waitForTimeout(600).then(() => p.asked.length === before + 1), `${p.asked.length - before} uploads`);
    await end(p);
  },
  async 'camera while it opens'() {
    const gate = () => {
      const cams = (window.cams = []);
      window.waiting = [];
      navigator.mediaDevices.getUserMedia = async () => { await new Promise((r) => waiting.push(r)); const s = Object.assign(document.createElement('canvas'), { width: 640, height: 480 }).captureStream(5); cams.push(s); return s; };
      window.letIn = () => { waiting.splice(0).forEach((r) => r()); return new Promise((r) => setTimeout(r, 400)); };
      window.on = () => cams.filter((s) => s.getTracks()[0].readyState === 'live').length;
    };
    const p = await visit(chrome, 'camera while it opens', { before: gate, fast: true });
    const { page, check, phase } = p;
    await fillIn(p);
    await page.click('button[value=camera]');
    await page.evaluate(() => letIn());
    check('pressing Start twice opens one camera', await p.view('work') && (await page.evaluate(() => [cams.length, on()].join())) === '1,1', await page.evaluate(() => [cams.length, on()].join()));
    await page.reload(); await fillIn(p);
    await page.click('button[value=type]'); await phase('fix', 15_000);
    await page.fill('#fixer-text', 'My own words');
    await page.evaluate(() => letIn());
    check('choosing to type while it opens keeps the camera off', (await page.evaluate(() => on())) === 0 && (await p.now()) === 'fix' && (await page.inputValue('#fixer-text')) === 'My own words');
    check('and out of the call', await page.evaluate(() => !mockCalls.some((c) => c.track)));
    await page.reload(); await fillIn(p);
    await page.click('.back');
    await page.evaluate(() => letIn());
    check('going back while it opens stays on the first page, camera off', (await page.evaluate(() => [document.body.dataset.view, on()].join())) === 'home,0');
    await end(p);
  },
  async 'not waiting'() {
    const free = {};
    const hold = Object.fromEntries(['where', 'kind'].map((q) => [q, new Promise((r) => { free[q] = r; })]));
    const p = await visit(chrome, 'not waiting', { second: { where: 'It is in room 240.', kind: 'I want an interpreter on video.' }, hold, fast: true, before: sooner({ 1700: 5000 }) });
    const { page, check, phase } = p;
    await fillIn(p); await phase('ask'); await p.answers();
    await phase('extras', 15_000); await p.press('Go on'); await phase('rest'); await p.tap('Skip watching');
    check('waits for the second readings before the name', await phase('wait'), await p.cue());
    free.where();
    await page.waitForSelector('#paper .blank >> text=Look again');
    await p.press('Do not wait');
    check('not waiting still asks about a line that is open', await phase('choose') && (await page.textContent('#second')).includes('room 240'));
    await page.waitForTimeout(600);
    await page.click('#second .option >> nth=1 >> text=This one'); await p.yes();
    check('then only the name is left', await phase('name', 15_000) && (await p.cue()).includes('not seen all'), await p.cue());
    await p.press('Yes, put my name on it'); await phase('signed');
    free.kind();
    check('a reading that comes in after the name takes the name off, and asks', await phase('choose') && (await page.textContent('#second')).includes('on video.') && (await page.textContent('#paper .name .answer')) === '');
    await page.waitForTimeout(600);
    await page.click('#second .option >> nth=0 >> text=This one'); await p.yes();
    check('the name needs a new yes', await phase('name', 15_000) && (await page.textContent('#paper .name .answer')) === '');
    await p.press('Yes, put my name on it');
    check('and then the letter is ready', await p.view('done') && (await page.textContent('#theirs')).includes('room 240') && (await page.textContent('#theirs')).includes('in person, not on video'));
    await end(p);
  },
  async 'your own questions'() {
    const p = await visit(chrome, 'your own questions', { fast: true });
    const { page, check, phase } = p;
    const start = () => page.click('button[value=type]');
    await page.click('text=Use my own questions');
    await page.fill('#own-text', 'ABSENCE FORM\n1. Reason for absence: ______\n2. Teacher name\nDo not write below this line.');
    check('says at once what a pasted form becomes', (await page.textContent('#own-note')) === '2 questions. I leave this out: “Absence form”, “Do not write below this line.”', await page.textContent('#own-note'));
    check('and shows what the avatar will ask', (await page.locator('#own-list li').allTextContents()).join('|') === 'Please tell me: reason for absence.|Please tell me: teacher name.', (await page.locator('#own-list li').allTextContents()).join('|'));
    await page.fill('#own-text', Array.from({ length: 11 }, (_, i) => `${i + 1}. Question number ${i + 1}?`).join('\n'));
    check('and what does not fit', (await page.textContent('#own-note')) === '8 questions. These do not fit: “Question number 9?”, “Question number 10?”, “Question number 11?”', await page.textContent('#own-note'));
    await page.setViewportSize({ width: 360, height: 740 });
    await page.fill('#own-text', `${await page.inputValue('#own-text')}\nWebsite: https://district.k12.example.org/forms/attendance/2026-2027/absence-and-late-arrival-report-for-parents-and-guardians`);
    check('a long web address does not push the page off a phone', (await page.evaluate(() => document.documentElement.scrollWidth)) === 360, String(await page.evaluate(() => document.documentElement.scrollWidth)));
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.fill('#own-text', `${'Parents must read the rules of the school. '.repeat(140)}\nReason for absence\nWhen will your child return?`);
    check('a long text is read to its end', (await page.locator('#own-list li').allTextContents()).join('|') === 'Please tell me: reason for absence.|When will your child return?', (await page.locator('#own-list li').allTextContents()).join('|'));
    await page.fill('[name=name]', 'Maya Ortiz'); await page.check('#agree');
    // The test tool needs many seconds to type this. A real paste is done at once.
    await page.evaluate(() => { const box = document.getElementById('own-text'); box.value = 'Reason for absence\n'.repeat(1200); box.dispatchEvent(new Event('input')); }); await start();
    check('and a whole book is refused, not cut', [await page.textContent('#own-note'), await page.textContent('#setup-error')].every((t) => t.includes('too long for me')), await page.textContent('#setup-error'));
    await page.fill('#own-text', Array.from({ length: 11 }, (_, i) => `${i + 1}. Question number ${i + 1}?`).join('\n')); await page.waitForTimeout(520);
    const form = await page.inputValue('#own-text');
    await page.fill('#own-text', `Does your child need more help at school, ${'or with the work that has to be done at home, '.repeat(4)}or not?`);
    await start();
    check('a paragraph is not a question', (await page.textContent('#setup-error')).includes('too long for one question'), await page.textContent('#setup-error'));
    await page.fill('#own-text', 'ABSENCE FORM\nUse black ink only.'); await page.waitForTimeout(520);
    await start();
    check('a form without a question says so', (await page.textContent('#setup-error')).includes('do not see a question') && (await page.textContent('#own-note')).startsWith('No questions.'), await page.textContent('#setup-error'));
    await page.fill('#own-text', form); await page.waitForTimeout(520);
    await start();
    check('a form that is too long says what would be left out', (await page.textContent('#setup-error')).includes('Question number 9?; Question number 10?; Question number 11?') && (await page.evaluate(() => document.body.dataset.view)) === 'setup', await page.textContent('#setup-error'));
    await page.waitForTimeout(520);
    await page.fill('[name=title]', 'Absence form'); await page.fill('[name=to]', 'Lakeside Elementary School');
    await start();
    check('and goes on after a second press', await phase('fix', 15_000) && (await page.locator('#paper .blank').count()) === 9);
    check('the letter says which form it is, and who gets it', (await page.textContent('#paper h2')) === 'Absence form' && (await page.textContent('#paper')).includes('Hello Lakeside Elementary School,'));
    await page.fill('#fixer-text', 'My first answer'); await p.press('Check it in ASL'); await p.yes(); await phase('fix', 15_000);
    await page.goto(`${base}/?dev=mock`);
    await page.click('text=Continue my letter (7 left)');
    await page.evaluate(() => { document.getElementById('own-text').value = 'Something from another day?'; }); // browsers put old words back into hidden boxes
    await page.check('#agree'); await start();
    check('a letter that goes on keeps its own questions and answers', await phase('fix', 15_000) && (await page.textContent('#paper')).includes('My first answer') && !(await page.textContent('#paper')).includes('another day'));
    const address = 'https://www.lakeside-elementary.example.org/forms/attendance/2026-2027/absence-request-form-with-a-very-long-address';
    await page.goto(`${base}/?dev=mock`); await page.setViewportSize({ width: 360, height: 700 });
    await page.click('text=Use my own questions'); await page.fill('#own-text', 'Reason <please explain>\nWhere is the form?'); await page.fill('[name=title]', address.slice(0, 80)); await page.fill('[name=name]', 'Maya Ortiz');
    await page.check('#agree'); await start(); await page.waitForTimeout(520); await start(); await phase('fix', 15_000);
    await page.fill('#fixer-text', address); await p.press('Check it in ASL'); await phase('confirm');
    check('a long address in an answer or a title does not push the page off a phone', (await page.evaluate(() => document.documentElement.scrollWidth)) === 360, String(await page.evaluate(() => document.documentElement.scrollWidth)));
    await p.yes(); await phase('fix', 15_000); await page.fill('#fixer-text', 'On their website'); await p.press('Check it in ASL'); await p.yes();
    await phase('extras', 25_000); await p.press('Go on'); await phase('rest'); await p.tap('Skip watching'); await phase('name', 20_000); await p.press('Change something'); await phase('change');
    check('words in < > from a form stay words', (await page.locator('#actions button').allTextContents()).includes('Reason <please explain>'), (await page.locator('#actions button').allTextContents()).join('|'));
    await end(p);
  },
  async 'a press that comes too late'() {
    const p = await visit(chrome, 'a press that comes too late', { size: { width: 390, height: 844 } });
    const { page, check, phase } = p;
    await p.set({ mockSign: 1300 });
    await fillIn(p);
    await p.sign(); await phase('check'); await page.waitForTimeout(520);
    await page.dblclick('#actions >> text=Skip watching');
    await page.waitForTimeout(400);
    check('a double press on "Skip watching" is not a yes', (await p.now()) === 'confirm' && (await p.locked()) === 0, await p.now());
    await p.press('Watch again'); await phase('check');
    const there = await p.place('Skip watching');
    await phase('confirm'); await page.mouse.click(...there);
    await page.waitForTimeout(400);
    check('nor is one press at the moment when the avatar is done', (await p.now()) === 'confirm' && (await p.locked()) === 0, await p.now());
    await p.press('Yes, that is what I mean');
    check('a press after a look at it is', await phase('locked'));
    await phase('ask'); await p.answer(); await p.live(); await page.waitForTimeout(520);
    const start = await p.place('Start reading now');
    await page.evaluate(() => mockCall.lose()); await page.mouse.click(...start);
    check('a press on "Start reading now" counts, even if the line drops at that moment', await phase('signing', 1500), `${await p.now()} ${await page.textContent('#actions')}`);
    await p.press('Start over'); await phase('listen'); await p.live(); await page.waitForTimeout(520);
    await page.mouse.move(...start); await page.mouse.down();
    await page.evaluate(() => mockCall.lose()); await page.waitForFunction(() => /^Start$/.test(document.querySelector('#actions button')?.textContent ?? ''));
    await page.mouse.up();
    check('so does a finger that was already down when the button changed', await phase('signing', 1500), `${await p.now()} ${await page.textContent('#actions')}`);
    await p.press('Start over'); await phase('listen'); await p.live(); await page.waitForTimeout(520);
    await p.move(true); await phase('signing'); await page.mouse.click(...start);
    await page.waitForTimeout(400);
    check('an arm that reaches for "Start" is movement, and that press does not stop the reading', (await p.now()) === 'signing', await p.now());
    await p.move(false); await phase('reading', 5000);
    check('there is nothing to pause while it is read', await page.locator('#hold').isHidden());
    await phase('confirm', 15_000); await p.press('Yes, that is what I mean'); await phase('locked'); await phase('ask');
    await end(p);
  },
  async 'small screen'() {
    const p = await visit(chrome, 'small screen', { size: { width: 390, height: 640 } });
    const { page, check, phase } = p;
    await fillIn(p);
    await p.answer(); await p.live(); await p.press('Start reading now'); await phase('signing');
    check('the words turn up under the video while they are read', await page.waitForFunction(() => { const w = document.getElementById('live-words'); return w.textContent.startsWith('I have') && w.offsetHeight > 0; }).then(() => true, () => false), await page.textContent('#live-words'));
    await p.press('I am done'); await phase('confirm', 15_000);
    await page.evaluate(() => scrollTo(0, 400));
    await p.press('Watch again');
    const top = () => page.evaluate(() => Math.round(document.querySelector('#stage .stage-box').getBoundingClientRect().top));
    await page.waitForTimeout(700);
    check('the avatar is on the screen when it signs', (await top()) >= 0, `${await top()} px`);
    check('nothing is wider than the screen', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await p.set({ mockSign: 100 }); await phase('confirm'); await p.press('Yes, that is what I mean'); await phase('locked');
    for (let i = 0; i < 3; i++) { await phase('ask'); await p.sign(); await p.yes(); }
    await phase('ask'); await p.answer(); await p.press('Skip this one');
    await phase('extras', 25_000); await p.press('Go on'); await phase('rest'); await p.tap('Skip watching'); await phase('name', 20_000);
    await page.waitForTimeout(700);
    await page.evaluate(() => { scrollTo({ top: 500, behavior: 'instant' }); mockCall.lose(); });
    await page.waitForTimeout(2500);
    check('a line that drops does not pull anybody away from reading the letter', (await page.evaluate(() => scrollY)) >= 400, `${await page.evaluate(() => scrollY)} px`);
    await end(p);
  },
  async 'every screen for everybody'() {
    for (const width of [1280, 360]) {
      const p = await visit(chrome, `every screen for everybody, ${width}`, { size: { width, height: 800 }, fast: true });
      const { page, phase } = p;
      const wrong = [];
      let screens = 0;
      const look = async (screen) => { screens++; wrong.push(...(await audit(page)).map((w) => `${screen}: ${w}`)); };
      await look('home');
      await page.click('text=Use my own questions'); await page.fill('#own-text', 'ABSENCE FORM\nReason for absence\nTeacher name'); await page.click('button[value=type]'); await look('own questions, with an error');
      await page.click('#setup >> text=Back'); await page.waitForTimeout(520);
      await fillIn(p); await phase('ask'); await look('a question');
      await p.answer(); await p.live(); await look('their turn');
      await p.press('Start reading now'); await phase('signing'); await look('signing');
      await p.press('I am done'); await phase('check'); await look('the sign-back');
      await phase('confirm'); await look('the yes');
      await p.press('Fix words'); await phase('fix'); await look('typing');
      await page.fill('#fixer-text', 'She has a class on Monday, January 12, at 2 pm.'); await p.press('Check it in ASL'); await phase('confirm'); await look('details');
      await page.click('#hold'); await phase('paused'); await look('paused');
      await p.press('Continue'); await p.yes();
      for (let i = 1; i < 4; i++) { await p.sign(); await p.yes(); }
      await phase('ask'); await p.answer(); await p.press('Skip this one'); await phase('extras', 25_000);
      await page.check('#want-reply'); await page.waitForFunction(() => JSON.parse(localStorage.getItem('sign-here:1')).reply); await look('extras');
      await p.press('Go on'); await phase('rest'); await look('the whole letter'); await p.tap('Skip watching'); await phase('name', 20_000); await look('the name');
      await p.press('Yes, put my name on it'); await p.view('done'); await look('finished');
      await page.click('#open-log'); await look('the list of events');
      await page.goto(await page.getAttribute('#their-page', 'href')); await page.waitForSelector('textarea'); await look('the office');
      p.check(`nothing to complain about on ${screens} screens`, !wrong.length && screens === 16, wrong.join(' | '));
      await end(p);
    }
  },
  async 'one letter in one browser'() {
    const p = await visit(chrome, 'one letter in one browser', { before: saved({ reply: { id: 'abcdefgh', key: 'k', url: `${base}/r/abcdefgh` } }), fast: true });
    const { page, check, phase } = p;
    const letter = () => page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')).letterId);
    const other = async () => { await page.click('.card >> nth=1'); await page.fill('[name=name]', 'Maya Ortiz'); await page.fill('[name=to]', 'Birch Street Apartments'); await page.fill('[name=home]', 'Unit 4B'); await page.check('#agree'); };
    await other();
    await page.dblclick('button[value=type]');
    check('another letter does not erase the last one without a word', (await page.textContent('#setup-error')).includes('erases the other') && (await page.evaluate(() => document.body.dataset.view)) === 'setup', await page.textContent('#setup-error'));
    await page.click('.back'); await page.click('text=Open my finished letter');
    check('which can still be opened', await p.view('done') && (await letter()) === 'interpreter');
    await page.goto(`${base}/?dev=mock`); await other();
    await page.click('button[value=type]'); await page.waitForTimeout(520); await page.click('button[value=type]');
    check('a second press goes on', await phase('fix', 15_000));
    await page.fill('#fixer-text', 'The sink'); await p.press('Check it in ASL'); await p.yes();
    check('and from the first yes it is the one that is kept', (await letter()) === 'repair');
    // Another tab has started another letter since this page was opened.
    await page.goto(`${base}/?dev=mock`); await page.waitForSelector('text=Open my finished letter');
    await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('sign-here:1')); localStorage.setItem('sign-here:1', JSON.stringify({ ...s, letterId: 'repair', answers: { broken: { text: 'The sink.', locked: true } }, typed: { ...s.typed, home: 'Unit 4B' }, signed: false })); });
    await page.click('text=Open my finished letter');
    check('questions and answers always belong together', await p.view('setup') && (await page.textContent('#setup-title')) === 'Ask my landlord for a repair', await page.textContent('#setup-title'));
    // This page was open before there was a letter.
    const tab = await page.context().newPage();
    await tab.goto(`${base}/?dev=mock`);
    await tab.evaluate(() => localStorage.clear());
    await page.click('.back');
    check('a letter that is gone is not offered', await p.view('home') && await page.locator('#resume').isHidden());
    await other(); await tab.evaluate(saved({ id: 'letter-2' }));
    await page.click('button[value=type]');
    check('a letter from another tab is not erased without a word', (await page.textContent('#setup-error')).includes('erases the other'), await page.textContent('#setup-error'));
    await page.click('.back');
    check('and Back offers it', await page.waitForSelector('text=Open my finished letter', { timeout: 3000 }).then(() => true, () => false));
    await tab.evaluate(() => localStorage.clear());
    check('which stays true while the page is open', await page.waitForFunction(() => document.getElementById('resume').hidden, null, { timeout: 3000 }).then(() => true, () => false));
    await end(p);
  },
  async 'two letters in two tabs'() {
    const p = await visit(chrome, 'two letters in two tabs', { fast: true });
    const { page, check, phase } = p;
    const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')));
    await fillIn(p, 'type'); await phase('fix', 15_000);
    await page.fill('#fixer-text', 'A job interview'); await p.press('Check it in ASL'); await p.yes(); await phase('fix', 15_000);
    check('the first letter is kept', (await kept()).letterId === 'interpreter' && !(await page.textContent('#not-kept')));
    const tab = await page.context().newPage();
    await tab.addInitScript(() => Object.assign(globalThis, { mockSign: 150, mockSlow: 100 }));
    await tab.goto(`${base}/?dev=mock`);
    await tab.evaluate(saved({ id: 'another', letterId: 'repair', answers: { broken: { text: 'The sink.', locked: true } }, signed: false }));
    await page.fill('#fixer-text', 'On Monday at noon'); await p.press('Check it in ASL'); await p.yes(); await phase('fix', 15_000);
    check('a letter from another tab is never replaced in silence', (await kept()).letterId === 'repair' && (await page.textContent('#not-kept')).includes('This one is not kept') && await page.locator('#not-kept').isVisible(), `${(await kept()).letterId} ${await page.textContent('#not-kept')}`);
    check('and the one on this page goes on', (await p.locked()) === 2);
    await page.emulateMedia({ media: 'print' });
    check('the note is not printed', await page.locator('#not-kept').isHidden());
    await page.emulateMedia({ media: null });
    await tab.evaluate(() => localStorage.clear());
    await page.fill('#fixer-text', 'Room 214'); await p.press('Check it in ASL'); await p.yes(); await phase('fix', 15_000);
    check('it is kept again once the other one is gone', (await kept()).letterId === 'interpreter' && Object.keys((await kept()).answers).length === 3 && await page.locator('#not-kept').isHidden());
    // Now the same letter is open twice, and the other tab is the newer one.
    await tab.goto(`${base}/?dev=mock`); await tab.click('text=Continue my letter');
    await tab.check('#agree'); await tab.click('button[value=type]'); await tab.waitForFunction(() => document.getElementById('stage').dataset.phase === 'fix'); await tab.waitForTimeout(540);
    await tab.fill('#fixer-text', 'About one hour'); await tab.click('#actions >> text=Check it in ASL'); await tab.waitForFunction(() => document.getElementById('stage').dataset.phase === 'confirm'); await tab.waitForTimeout(540);
    await tab.click('#actions >> text=Yes, that is what I mean'); await tab.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('sign-here:1')).answers).length === 4);
    check('an older copy of the same letter says that it is one', (await page.textContent('#not-kept')).includes('also open in another tab'), await page.textContent('#not-kept'));
    await page.fill('#fixer-text', 'Two hours'); await p.press('Check it in ASL'); await p.yes(); await page.waitForTimeout(400);
    check('and never replaces the newer one', Object.values((await kept()).answers).some((a) => a.text === 'About one hour.') && !Object.values((await kept()).answers).some((a) => a.text === 'Two hours.'), JSON.stringify(Object.values((await kept()).answers).map((a) => a.text)));
    await end(p);
  },
  async 'erased in another tab'() {
    const p = await visit(chrome, 'erased in another tab', { fast: true });
    const { page, check } = p;
    const asks = [];
    page.on('dialog', (d) => { asks.push(d.type()); d.accept(); });
    const note = () => page.textContent('#not-kept');
    const kept = () => page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')));
    const open = async (on) => { await on.goto(`${base}/?dev=mock`); await on.click('text=Open my finished letter'); await on.waitForFunction(() => document.body.dataset.view === 'done'); };
    const tab = await page.context().newPage();
    await page.evaluate(saved({ id: 'mine' }));
    await open(page); await open(tab);
    check('the same finished letter in two tabs needs no note', !(await note()));
    await tab.click('#again'); await tab.click('#erase-yes'); await tab.waitForFunction(() => document.body.dataset.view === 'home'); await page.waitForTimeout(150);
    check('a letter that was erased in another tab says so here', (await note()).includes('erased in another tab') && (await note()).includes('Print or copy it before you leave this page') && await page.locator('#not-kept').isVisible() && !(await kept()), await note());
    await page.goto(`${base}/?dev=mock`);
    check('and leaving the page asks first', asks.join() === 'beforeunload', asks.join());

    await page.evaluate(saved({ id: 'mine' })); await open(page);
    await tab.evaluate(saved({ id: 'another', letterId: 'repair', answers: { broken: { text: 'The sink.', locked: true } }, signed: false })); await page.waitForTimeout(150);
    check('another letter is in the way', (await note()).includes('another letter in another tab'), await note());
    await tab.evaluate(() => localStorage.removeItem('sign-here:1')); await page.waitForTimeout(150);
    check('once it is erased, this one is kept again', !(await note()) && (await kept())?.id === 'mine' && (await kept()).signed, JSON.stringify(await kept())?.slice(0, 80));

    const newer = { ...Object.fromEntries(Object.entries(SAMPLE).map(([k, text]) => [k, { text, locked: true, seen: true, how: 'signed' }])), purpose: { text: 'I have a new job.', locked: true, seen: true, how: 'signed' }, more: { text: '', skipped: true } };
    await tab.evaluate(saved({ id: 'mine', answers: newer })); await page.waitForTimeout(150);
    check('an older copy says that it is one', (await note()).includes('The answers there are newer'), await note());
    await page.click('#theirs .blank >> nth=1 >> text=Change'); await p.view('setup'); await page.check('#agree'); await page.click('button[value=type]');
    check('starting from it says what that would do', (await page.textContent('#setup-error')).includes('newer answers in another tab'), await page.textContent('#setup-error'));
    await page.waitForTimeout(520); await page.click('button[value=type]'); await p.phase('fix', 15_000);
    check('after a second press the note is gone', !(await note()), await note());
    asks.length = 0;
    await page.goto(`${base}/?dev=mock`);
    check('a letter that is kept can be left without a question', !asks.length && (await kept()).answers.purpose.text === 'I have a new job.', `${asks} ${(await kept()).answers.purpose.text}`);

    await open(page); await tab.evaluate(saved({ id: 'mine', answers: { ...newer, where: { text: 'Room 9.', locked: true } } })); await page.waitForTimeout(150);
    await page.click('#again'); await page.click('#erase-yes'); await p.view('home');
    check('erasing an older copy leaves the newer one', (await kept())?.answers.where.text === 'Room 9.' && !asks.length, JSON.stringify(await kept())?.slice(0, 80));
    await end(p);
  },
  async 'a browser that keeps nothing'() {
    const p = await visit(chrome, 'a browser that keeps nothing', { fast: true, before: "Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }" });
    const { page, check, phase } = p;
    await fillIn(p, 'type'); await phase('fix', 15_000);
    await page.fill('#fixer-text', 'A job interview'); await p.press('Check it in ASL'); await p.yes(); await phase('fix', 15_000);
    check('says that the letter is not kept', (await page.textContent('#not-kept')).includes('does not let me keep your letter'), await page.textContent('#not-kept'));
    check('and goes on with it', (await p.locked()) === 1);
    let asks = 0;
    page.once('dialog', (d) => { asks++; d.dismiss(); });
    await page.click('.brand'); await page.waitForTimeout(400);
    check('and one press on the name of the site does not throw it away', asks === 1 && (await p.locked()) === 1, String(asks));
    page.once('dialog', (d) => d.accept());
    await end(p);
  },
  async 'keeping old answers'() {
    const p = await visit(chrome, 'keeping old answers', { before: saved({ signed: false, answers: { ...Object.fromEntries(Object.entries(SAMPLE).map(([k, text]) => [k, { text, locked: true, seen: k !== 'when', how: 'signed' }])), more: { text: '', locked: false, skipped: true } } }), fast: true });
    const { page, check, phase } = p;
    await page.click('text=Continue my letter'); await page.check('#agree'); await page.click('button[value=type]');
    await phase('rest'); await phase('name', 20_000);
    check('one answer was never seen in ASL, and it says so', (await p.cue()).includes('not seen all'), await p.cue());
    await p.press('Watch the whole letter'); await phase('rest');
    check('after the whole letter it does not say that any more', await phase('name', 20_000) && (await p.cue()) === 'Put your name on this letter?', await p.cue());
    const change = (i) => page.click(`#paper .blank >> nth=${i} >> text=Change`);
    await change(0); await phase('fix');
    check('the old words are in the box', (await page.inputValue('#fixer-text')) === SAMPLE.purpose);
    await change(1); await phase('fix');
    await p.press('Keep what I had');
    check('changing a second line does not lose the first', await page.waitForFunction((t) => document.getElementById('stage').dataset.phase === 'fix' && document.getElementById('fixer-text').value === t, SAMPLE.purpose, { timeout: 9000 }).then(() => true, () => false));
    await p.press('Keep what I had');
    check('and both can be kept', await phase('name', 15_000) && (await p.locked()) === 4 && (await page.textContent('#paper')).includes(SAMPLE.when) && (await page.textContent('#paper')).includes(SAMPLE.purpose));
    await end(p);
  },
  async 'keeping an answer that was read twice'() {
    let free;
    const p = await visit(chrome, 'keeping an answer that was read twice', { second: { purpose: 'I have a chemistry test at the college' }, hold: { purpose: new Promise((r) => { free = r; }) }, fast: true });
    const { page, check, phase } = p;
    const kept = () => page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('sign-here:1')).answers).join());
    await fillIn(p); await phase('ask'); await p.sign(); await p.yes(); await phase('ask');
    const change = (i) => page.click(`#paper .blank >> nth=${i} >> text=Change`);
    await change(0); await phase('ask'); free();
    await page.waitForTimeout(2500);
    await p.press('Keep what I had');
    check('the second reading came in while it was taken back, so it asks which one is right', await phase('choose') && (await p.locked()) === 0 && (await kept()) === '', `${await p.now()} ${await kept()}`);
    await page.waitForTimeout(600);
    await page.click('#second .option >> nth=1 >> text=This one'); await phase('check');
    check('and the one they pick is not on the letter before a new yes', (await p.locked()) === 0 && (await kept()) === '', await kept());
    await p.yes();
    check('which puts it there', (await p.locked()) === 1 && (await page.textContent('#paper')).includes('chemistry test'));
    // "Keep what I had" was on the screen before as well, but in another place.
    await phase('ask'); await change(0); await phase('ask'); await p.answer(); await p.live(); await page.waitForTimeout(600);
    const [x, y] = await p.place('See the question again');
    await page.mouse.dblclick(x, y, { delay: 40 });
    const under = await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.closest('button')?.textContent, [x, y]);
    await page.waitForTimeout(300);
    check('a double press does not bring an old answer back', under === 'Keep what I had' && (await p.now()) !== 'locked' && (await p.locked()) === 0, `${under}, ${await p.now()}`);
    await end(p);
  },
  async 'details that need a second look'() {
    const p = await visit(chrome, 'details that need a second look', { fast: true });
    const { page, check, phase } = p;
    const day = new Date(Date.now() + 20 * 864e5);
    const as = (o, d = day) => d.toLocaleDateString('en-US', o);
    const date = as({ month: 'long', day: 'numeric' });
    await fillIn(p, 'type'); await phase('fix', 15_000);
    await page.fill('#fixer-text', 'My daughter needs it for her class, and she is Deaf'); await p.press('Check it in ASL'); await phase('confirm');
    check('every "he" and "she" is marked, not only the first', (await page.locator('#chips .chip').allTextContents()).join() === 'her,she', (await page.locator('#chips .chip').allTextContents()).join());
    check('ASL has no "he" and "she", so the word that English picked is shown', /her.*does not show “he” or “she”/.test(await page.textContent('#chips')), await page.textContent('#chips'));
    await p.press('Yes, that is what I mean'); await phase('fix');
    await page.fill('#fixer-text', `It is on ${as({ weekday: 'long' }, new Date(day.getTime() - 864e5))}, ${date}, at 2 pm`); await p.press('Check it in ASL'); await phase('confirm');
    check('a day that does not fit the date is pointed out, even if it is only one day off', (await page.textContent('#chips')).includes(`${date} is a ${as({ weekday: 'long' })}. Is the day right?`), await page.textContent('#chips'));
    check('and it stays their decision', (await page.locator('#actions >> text=Yes, that is what I mean').count()) === 1);
    await p.press('Fix words'); await phase('fix');
    await page.fill('#fixer-text', `It is on ${as({ weekday: 'long' })}, ${date}, at 2 pm`); await p.press('Check it in ASL'); await phase('confirm');
    check('a day that fits is not', !(await page.textContent('#chips')).includes('Is the day right?'), await page.textContent('#chips'));
    await end(p);
  },
  async 'changing an answer while paused'() {
    const p = await visit(chrome, 'changing an answer while paused', { peer: true, fast: true, clips: true });
    const { page, check, phase } = p;
    await page.evaluate(() => { S.said = ['I have a biology class at the college.']; });
    await fillIn(p); await p.answer(); await p.live(); await p.press('Start reading now'); await phase('signing'); await page.waitForTimeout(400); await p.press('I am done');
    await p.yes(); await phase('ask'); await p.answer(); await p.live();
    const pictures = () => page.evaluate(async () => { let n = 0; (await S.pc.getStats()).forEach((s) => { if (s.type === 'inbound-rtp' && s.kind === 'video') n = s.framesReceived ?? 0; }); return n; });
    await page.waitForTimeout(800);
    check('pictures reach the reading service', (await pictures()) > 0, `${await pictures()}`);
    await page.click('#hold'); await phase('paused');
    await page.click('#paper .blank >> nth=0 >> text=Change'); await phase('ask'); await p.answer(); await p.live();
    await page.waitForTimeout(500); const a = await pictures(); await page.waitForTimeout(1500); const b = await pictures();
    check('and again after a pause that ended with "Change"', b > a, `${a} then ${b}`);
    await end(p);
  },
  async 'a corrected name'() {
    const reply = await (await fetch(`${base}/api/letters`, { method: 'POST', headers: { origin: base, ...WHO }, body: JSON.stringify({ form: 'SH-1', subject: 'Request', from: 'Maya Ortiz' }) })).json();
    const p = await visit(chrome, 'a corrected name', { before: saved({ reply }), fast: true });
    const { page, check, phase } = p;
    await page.click('text=Open my finished letter'); await p.view('done');
    await page.click('#theirs .blank >> nth=0 >> text=Change'); await p.view('setup');
    await page.fill('[name=name]', 'Maya Ortiz-Lee'); await page.uncheck('#agree'); await page.click('button[value=type]');
    check('needs the box first', (await page.textContent('#setup-error')).includes('user agreement'));
    await page.waitForTimeout(520); await page.check('#agree'); await page.click('button[value=type]');
    check('goes on without a warning, because it is the same letter', await phase('fix', 15_000));
    const office = async () => (await (await fetch(`${base}/api/letters/${reply.id}`)).json()).from;
    const kept = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('sign-here:1')); return [s.typed.name, s.signed, Object.values(s.answers).filter((a) => a.locked).length].join(); });
    check('the browser still keeps the finished letter while an answer is only being changed', kept === 'Maya Ortiz,true,4', kept);
    check('and the office still sees the name that is on it', (await office()) === 'Maya Ortiz', await office());
    // The first try to tell the office fails.
    let tries = 0;
    await page.route(`**/api/letters/${reply.id}`, (route) => (route.request().method() === 'POST' && tries++ === 0 ? route.abort() : route.continue()));
    await page.fill('#fixer-text', 'A job interview'); await p.press('Check it in ASL'); await p.yes();
    await phase('rest'); await p.tap('Skip watching'); await phase('name', 20_000); await p.press('Yes, put my name on it');
    check('the changed letter is finished', await p.view('done') && (await page.textContent('#theirs')).includes('Maya Ortiz-Lee'));
    await page.waitForTimeout(300);
    check('a try that fails to reach the office changes nothing there', tries === 1 && (await office()) === 'Maya Ortiz', `${tries} ${await office()}`);
    // A new tab, because this one puts the old letter back each time it loads.
    const tab = await page.context().newPage();
    await tab.goto(`${base}/?dev=mock`); await tab.click('text=Open my finished letter');
    let from = '';
    for (let i = 0; i < 20 && from !== 'Maya Ortiz-Lee'; i++) { await tab.waitForTimeout(150); from = await office(); }
    await tab.waitForTimeout(150);
    check('and the next time the letter is opened, the office gets the corrected name', from === 'Maya Ortiz-Lee' && (await tab.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')).reply.from)) === from, from);
    p.errors.splice(0, p.errors.length, ...p.errors.filter((e) => !/Failed to fetch|ERR_FAILED/.test(e)));
    await end(p);
  },
  async 'a slow reply link'() {
    const p = await visit(chrome, 'a slow reply link', { before: saved({ signed: false, extras: false }), fast: true });
    const { page, check, phase } = p;
    await page.route('**/api/letters', async (r) => { await new Promise((ok) => setTimeout(ok, 1800)); await r.continue().catch(() => {}); });
    await page.click('text=Continue my letter'); await page.check('#agree'); await page.click('button[value=type]');
    await phase('extras', 15_000); await page.check('#want-reply');
    await p.press('Go on');
    check('says what it waits for', (await p.cue()) === 'Making the reply link', await p.cue());
    await page.click('#paper .blank >> nth=0 >> text=Change'); await phase('fix');
    await page.waitForTimeout(2200);
    check('and does not pull them away from something else', (await p.now()) === 'fix', await p.now());
    await p.press('Keep what I had'); await phase('extras');
    check('the link is there when they come back', await page.isChecked('#want-reply') && (await page.textContent('#paper')).includes('reply here in one minute'));
    await end(p);
  },
  async 'pausing the sample signer'() {
    const p = await visit(chrome, 'pausing the sample signer', { clips: true, fast: true });
    const { page, check, phase } = p;
    await p.set({ mockSaid: [SAMPLE.purpose, SAMPLE.when, SAMPLE.where, SAMPLE.kind] });
    await page.check('#demo-agree'); await page.click('#demo-go');
    await phase('check', 30_000);
    await page.click('#hold');
    check('one press stops everything, and that does not look like trouble', await phase('paused') && !(await page.isVisible('#line')) && await page.evaluate(() => mockCall.state === 'closed') && (await page.locator('#hold').isHidden()));
    await page.waitForTimeout(1500);
    check('and it stays like that', (await p.now()) === 'paused' && (await p.locked()) === 0);
    await p.press('Continue');
    check('Continue lets the sample signer finish the letter', await p.view('done', 90_000) && (await page.locator('#theirs .blank').count()) === 4);
    await end(p);
  },
  async 'watching twice'() {
    const p = await visit(chrome, 'watching twice', { before: [saved(), sooner({ 25000: 1200 })], fast: true });
    const { page, check } = p;
    await page.click('text=Open my finished letter'); await p.view('done');
    await page.click('#watch-letter');
    await page.waitForFunction(() => globalThis.mockSigned?.length === 1 && !document.querySelector('.now') && mockCall.state === 'live');
    await p.set({ mockSign: 700 });
    await page.click('#watch-letter');
    await page.waitForTimeout(2500);
    check('watching the letter again is not cut off', await page.evaluate(() => mockCall.state === 'live' && Boolean(document.querySelector('#theirs .part.now'))));
    await page.click('#done-stop');
    await end(p);
  },
  async 'sample signer unreadable'() {
    const second = { purpose: ' ' };
    const p = await visit(chrome, 'sample signer unreadable', { clips: true, second, fast: true });
    const { page, check, phase } = p;
    await p.set({ mockSaid: ['', '', ''] });
    await page.check('#demo-agree'); await page.click('#demo-go');
    check('three misses are enough', await phase('paused', 40_000), await p.cue());
    delete second.purpose;
    await p.set({ mockSaid: [SAMPLE.purpose] });
    await p.press('Continue');
    check('Continue really tries again', await phase('signing', 5000) && await phase('check', 15_000), await p.cue());
    await end(p);
  },
  async 'waiting room'() {
    // Every real call waits a few seconds before it is let in, also when nobody else is there.
    const p = await visit(chrome, 'waiting room', { peer: true, before: ['S.wait = 2500; window.said = new Set(); addEventListener("DOMContentLoaded", () => new MutationObserver(() => { said.add(document.getElementById("keys").textContent); said.add(document.getElementById("cue").textContent); said.add(document.getElementById("line-text").textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true }))', saved()] });
    const { page, check, phase } = p;
    await page.click('text=Open my finished letter'); await p.view('done');
    await page.click('#watch-letter');
    check('the finished letter is signed after the wait', await page.waitForFunction(() => S.signed.length > 1, null, { timeout: 15_000 }).then(() => true, () => false), await page.textContent('#done-caption'));
    await page.click('#done-stop');
    await page.goto(base); await fillIn(p);
    await page.waitForTimeout(520); await page.click('button[value=camera]'); // yes, this one may replace the saved letter
    await page.evaluate(() => { S.said = ['I have a biology class at the college.']; });
    await phase('ask'); await p.answer();
    check('one Start, one call, and it goes live', await p.live() && (await page.evaluate(() => S.http.filter((h) => h[1] === '/api/call').length)) === 1);
    const said = await page.evaluate(() => [...said].join(' | '));
    check('a normal wait is never called busy or not connected', !/busy|not connected|In line/.test(said), said.slice(0, 200));
    await page.evaluate(() => { S.wait = 60_000; S.place = 3; S.channel.close(); });
    check('a real queue is', await page.waitForFunction(() => /In line: number 3/.test(document.getElementById('line-text').textContent) && /you are in line/.test(document.getElementById('keys').textContent), null, { timeout: 9000 }).then(() => true, () => false), await page.textContent('#keys'));
    await end(p);
  },
  async 'real call client'() {
    for (const [browser, name] of [[chrome, 'real call client'], [safari, 'real call client, Safari engine']]) {
      if (!browser) continue;
      const p = await visit(browser, name, { peer: true, camera: browser === chrome, clips: browser === chrome });
      const { page, check, phase } = p;
      await page.evaluate(() => { S.said = ['I have a biology class at the college.']; });
      await fillIn(p, browser === chrome ? 'camera' : 'type');
      check('connects over WebRTC, audio first and then video', await p.live() && (await page.evaluate(() => S.kinds.join())) === 'audio,video', await page.evaluate(() => S.http.map((h) => h[0]).join(' ')));
      if (browser === chrome) {
        await p.answer();
        await page.evaluate(() => S.send({ type: 'sign_activity_detection.activity', state: 'signing' }));
        check('starts from an activity event', await phase('signing', 3000));
        await page.waitForTimeout(400);
        await page.evaluate(() => S.send({ type: 'sign_activity_detection.activity', state: 'idle' }));
      } else {
        await phase('fix', 15_000); await page.fill('#fixer-text', 'I have a biology class at the college.'); await p.press('Check it in ASL');
      }
      check('signs the English back', await phase('check', 9000) && await page.waitForFunction(() => S.signed.includes('I have a biology class at the college.'), null, { timeout: 9000 }).then(() => true, () => false));
      check('shows the avatar', await page.waitForFunction(() => { const v = document.getElementById('live-avatar'); return !v.hidden && v.videoWidth === 320 && v.currentTime > 0; }, null, { timeout: 9000 }).then(() => true, () => false));
      check('and waits for the yes', await phase('confirm') && (await p.cue()) === 'Is this what you mean?', await p.cue());
      await page.evaluate(() => S.channel.close());
      check('dials again after a lost line', await page.waitForFunction(() => S.http.filter((h) => h[1] === '/api/call').length === 2, null, { timeout: 9000 }).then(() => true, () => false) && await p.live());
      check('and hangs up the old call', await page.evaluate(() => S.http.filter((h) => h[0] === 'DELETE').length) === 1);
      await end(p);
    }
  },
  async 'camera blocked'() {
    if (!safari) return;
    const p = await visit(safari, 'camera blocked, Safari engine', { camera: false });
    const { page, check, phase } = p;
    await fillIn(p);
    const told = await page.waitForFunction(() => document.getElementById('setup-error').textContent.includes('camera'), null, { timeout: 8000 }).then(() => true, () => false);
    check('says so, with other ways to go on', told, await page.textContent('#setup-error'));
    await page.click('#use-sample');
    check('the sample signer still works', await phase('ask'));
    check('and is read, signed back and confirmed by itself', await phase('locked', 30_000), await p.caption());
    await end(p, 'e2e-safari');
  },
};

// Five at a time, each in its own browser window: quick, and light enough for a laptop.
const only = process.argv[2];
const list = Object.entries(scenarios).filter(([n]) => !only || n.includes(only));
const start = Date.now();
await Promise.all([0, 1, 2, 3, 4].map(async () => {
  for (let next = list.shift(); next; next = list.shift()) {
    const [n, run] = next;
    const from = Date.now();
    await run().catch((e) => { bad++; console.log(`FAIL [${n}] stopped at line ${e.stack.match(/e2e\.mjs:(\d+)/)?.[1]}: ${e.message.split('\n').slice(0, 2).join(' ')}`); });
    console.log(`--   [${n}] ${Math.round((Date.now() - from) / 1000)} s`);
  }
}));
await Promise.all([chrome.close(), safari?.close()]);
console.log(`${bad ? `${bad} failed, ${good} passed` : `all ${good} checks passed`} in ${Math.round((Date.now() - start) / 1000)} s`);
process.exit(bad ? 1 : 0);
