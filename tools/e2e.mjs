// Walks through the site in real browsers with a pretend camera and pretend readings.
// Needs Playwright:  PLAYWRIGHT=/path/to/node_modules/playwright node tools/e2e.mjs [part of a scenario name]
import { createRequire } from 'node:module';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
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
const MANIFEST = { ask: {}, ui: { intro: clip('This is Sign Here.') }, sample: { ...Object.fromEntries(Object.entries(SAMPLE).map(([k, t]) => [`interpreter-${k}`, clip(t)])), yes: clip('Yes.'), no: clip('No.') } };

/**
 * Opens the site. `second` is what the careful reading returns for each question.
 * Without one, it agrees with the live reading.
 */
async function visit(browser, name, { second = {}, late = 0, size = { width: 1280, height: 860 }, camera = true, clips = false, peer = false, before = null } = {}) {
  const context = await browser.newContext({ viewport: size, permissions: browser === chrome && camera ? ['camera', 'clipboard-read', 'clipboard-write'] : [] });
  context.setDefaultTimeout(12_000);
  const page = await context.newPage();
  const errors = [];
  const asked = [];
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
    const text = second[q] ?? live[q] ?? 'I have a biology class at the college.';
    return route.fulfill({ json: { id: `slrtx_${q}`, status: 'completed', model: 'mock', text } }).catch(() => {});
  });
  if (clips) {
    await page.route('**/clips/manifest.json', (r) => r.fulfill({ json: clips === true ? MANIFEST : clips }));
    await page.route('**/clips/*.webm', (r) => r.fulfill({ contentType: 'video/webm', body: readFileSync(dev('clip.webm')) }));
  }
  if (peer) await page.addInitScript({ path: dev('peer.js') });
  if (before) await page.addInitScript(before);
  const p = {
    page, errors, asked,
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
    press: (text) => page.click(`#actions >> text=${text}`),
    /** The question may already be over. */
    async answer() { await page.waitForFunction(() => ['ask', 'listen'].includes(document.getElementById('stage').dataset.phase)); await page.evaluate(() => [...document.querySelectorAll('#actions button')].find((b) => b.textContent === 'I am ready to answer')?.click()); return this.phase('listen'); },
    async sign() { await this.answer(); await this.live(); await this.press('Start reading now'); await this.phase('signing'); await page.waitForTimeout(250); await this.press('I am done'); },
    async yes() { await this.phase('confirm'); await this.press('Yes, that is what I mean'); await this.phase('locked'); },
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
    }
    await page.check('#agree');
    await page.click('button[value=camera]');
    check('asks the first question', await phase('ask'));
    await page.click('text=I am ready to answer');
    check('then waits for signing', await phase('listen'));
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
      await phase('ask'); await page.click('text=I am ready to answer'); await phase('listen');
      await page.waitForTimeout(150); await page.keyboard.press('Space'); await phase('signing'); await page.waitForTimeout(300); await page.keyboard.press('Space');
      await phase('confirm'); await page.keyboard.press('y'); await phase('locked');
    }
    check('five answers with the keyboard only', await p.view('done', 20_000));
    check('the camera is off and the call is over', await page.evaluate(() => document.getElementById('me').srcObject.getTracks().every((t) => t.readyState === 'ended') && mockCall.state === 'closed'));
    check('says what was checked', (await page.textContent('#done-lede')) === 'You checked every answer. Now it can go.');
    const film = await page.evaluate(async () => { const v = document.querySelector('#mine video'); v.click(); await new Promise((r) => setTimeout(r, 500)); return { n: document.querySelectorAll('#mine video').length, w: v.videoWidth, t: v.currentTime }; });
    check('each answer keeps its own clip', film.n === 5 && film.w === 640 && film.t > 0, JSON.stringify(film));
    await page.click('#copy');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check('the copied letter is complete', /Hello Lakeside/.test(copied) && /Maya Ortiz/.test(copied) && /checked them in ASL/.test(copied));

    await page.click('#watch-letter');
    const lit = await page.waitForFunction(() => document.querySelector('#theirs .line.now .label')?.textContent === 'What it is for', null, { timeout: 15_000 }).then(() => true, () => false);
    check('the avatar signs the whole letter and marks the line it is on', lit, await page.textContent('#done-caption'));
    await page.click('#done-stop');
    check('and can be stopped', await page.evaluate(() => document.getElementById('done-stage').hidden && mockCall.state === 'closed' && !document.querySelector('.now')));

    await page.click('#theirs .blank >> nth=1 >> text=Change');
    check('one answer can be changed from here', await phase('ask') && (await p.locked()) === 4);
    check('the terms are not asked again', await page.evaluate(() => document.body.dataset.view === 'work'));
    await page.click('text=Keep what I had');
    check('or kept', await p.view('done', 15_000) && (await page.textContent('#theirs')).includes('every Tuesday at 2 pm'));

    await end(p, 'e2e-letter');
  },
  async 'finished letter'() {
    const answers = Object.fromEntries(Object.entries(SAMPLE).map(([k, text]) => [k, { text, locked: true, seen: true, how: 'signed' }]));
    const p = await visit(chrome, 'finished letter', { before: `localStorage.setItem('sign-here:1', '${JSON.stringify({ letterId: 'interpreter', typed: { name: 'Maya Ortiz', to: 'Lakeside Community College', identity: 'Deaf' }, answers })}')` });
    const { page, check } = p;
    await page.click('text=Open my finished letter');
    check('a saved letter opens again', await p.view('done') && (await page.textContent('#theirs')).includes('Tuesday at 2 pm'));
    await page.check('#want-reply');
    await page.waitForFunction(() => /reply here in one minute/.test(document.getElementById('theirs').textContent));
    const url = await page.evaluate(() => [...document.querySelectorAll('#theirs .line')].map((l) => l.textContent).find((t) => t.includes('/r/')).match(/http\S+/)[0]);
    const office = await page.context().newPage();
    await office.goto(url);
    await office.check('[name=booked][value=booked]');
    await office.fill('[name=text]', 'Dana will be there at 1:45 pm.');
    await office.fill('[name=by]', 'Front desk');
    await office.click('text=Send my reply');
    check('the office agrees before its words go anywhere', (await office.textContent('#error')).includes('Please agree') && await office.isVisible('#form'));
    await office.check('#agree');
    await office.click('text=Send my reply');
    check('the office can answer', await office.waitForSelector('text=Sent. Thank you.').then(() => true, () => false));
    await office.close();
    check('and the answer arrives', await page.waitForSelector('#replies .reply', { timeout: 20_000 }).then(() => true, () => false), await page.textContent('#replies').catch(() => ''));
    await page.click('#replies >> text=See it in ASL');
    check('in ASL', await page.waitForFunction(() => globalThis.mockSigned?.some((t) => t.includes('Dana will be there'))).then(() => true, () => false));
    await page.route('**/api/letters', (r) => r.fulfill({ status: 429, json: { error: { code: 'daily_limit' } } }));
    await page.uncheck('#want-reply'); await page.click('#want-reply');
    check('a reply link that fails says so', await page.waitForFunction(() => document.getElementById('reply-error').textContent.includes('works without it')).then(() => true, () => false) && !(await page.isChecked('#want-reply')));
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
    await page.screenshot({ path: 'work/e2e-second.png' });
    check('there is no yes until one is picked', (await page.locator('#actions >> text=Yes').count()) === 0);
    await page.click('#second .option >> nth=1 >> text=Watch');
    await page.waitForFunction(() => document.getElementById('caption').textContent !== '');
    check('each reading can be watched in ASL before choosing', (await p.caption()) === 'I have a chemistry test at the college.' && (await p.locked()) === 0);
    await page.waitForTimeout(500);
    await page.click('#second .option >> nth=1 >> text=This one');
    check('the chosen words are signed back again before the yes', (await phase('check')) && (await phase('confirm')) && (await p.caption()) === 'I have a chemistry test at the college.' && (await p.locked()) === 0, await p.caption());
    await p.press('Sign again');
    check('signing again starts over', await phase('listen'));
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
    check('then the letter is done', await p.view('done', 25_000));
    await end(p);
  },
  async 'line trouble'() {
    const p = await visit(chrome, 'line trouble');
    const { page, check, phase } = p;
    await fillIn(p);
    await phase('ask');
    await page.click('text=I am ready to answer'); await phase('listen'); await p.live();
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
    const p = await visit(chrome, 'nobody there', { before: () => { const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 150_000 ? 2500 : ms, ...a); } });
    const { page, check, phase } = p;
    await fillIn(p);
    await phase('ask'); await page.click('text=I am ready to answer'); await phase('listen'); await p.live();
    check('after a while it pauses', await phase('paused', 8000), await p.cue());
    check('with the camera and the call off', await page.evaluate(() => document.getElementById('me').srcObject.getTracks().every((t) => t.readyState === 'ended') && mockCall.state === 'closed'));
    await p.press('Continue');
    check('and goes on where it was', await phase('listen') && await page.evaluate(() => document.getElementById('me').srcObject.getTracks().every((t) => t.readyState === 'live')));
    await end(p);
  },
  async 'sample signer by itself'() {
    const said = [SAMPLE.purpose, 'The class is on Thursday at 2 pm.', SAMPLE.when, SAMPLE.where, SAMPLE.kind];
    const p = await visit(chrome, 'sample signer by itself', { clips: true });
    const { page, check, phase } = p;
    await p.set({ mockSaid: [...said] });
    await page.click('#demo-go');
    check('nothing starts without the ticked box', await page.evaluate(() => document.body.dataset.view === 'home' && document.activeElement.id === 'demo-agree' && mockCalls.length === 0 && /Please agree/.test(document.getElementById('demo-error').textContent)));
    await page.check('#demo-agree');
    await page.click('#demo-go');
    const at = Date.now();
    check('one press starts it', await phase('ask'));
    await page.waitForFunction(() => /Thursday/.test(document.getElementById('caption').textContent), null, { timeout: 60_000 });
    check('people who do not sign can see what was meant', (await page.textContent('#script')).includes('on Tuesday at 2 pm'), await page.textContent('#script'));
    await p.set({ mockReply: 'No.' });
    check('a wrong reading gets a NO', await page.waitForFunction(() => document.getElementById('cue').textContent.includes('signs NO'), null, { timeout: 15_000 }).then(() => true, () => false));
    await page.waitForFunction(() => document.getElementById('stage').dataset.phase === 'listen', null, { timeout: 15_000 });
    await p.set({ mockReply: 'Yes.' });
    check('and the letter gets finished without another press', await p.view('done', 90_000), `${Math.round((Date.now() - at) / 1000)} s with one-second clips`);
    const letter = await page.textContent('#theirs');
    check('with the right day on it', letter.includes('Tuesday at 2 pm') && !letter.includes('Thursday'));
    check("it does not replace a letter of the visitor's own", (await page.evaluate(() => localStorage.getItem('sign-here:1'))) === null);
    await end(p, 'e2e-sample');
  },
  async 'sample signer misread twice'() {
    const p = await visit(chrome, 'sample signer misread twice', { clips: true });
    const { page, check, phase } = p;
    await p.set({ mockSaid: ['I like turtles.', 'I like turtles.', 'I like turtles.', 'I like turtles.'], mockReply: 'No.' });
    await page.check('#demo-agree');
    await page.click('#demo-go');
    check('it stops and says so', await page.waitForFunction(() => document.getElementById('cue').textContent.includes('differently twice'), null, { timeout: 60_000 }).then(() => true, () => false), await p.cue());
    await p.press('Fix words');
    await page.fill('#fixer-text', SAMPLE.purpose);
    await p.press('Check it in ASL');
    check('fixed words are signed back too', await phase('check') && await phase('confirm') && (await p.locked()) === 0);
    await p.set({ mockReply: 'Yes.' });
    await p.press('Let the sample signer go on');
    check('and the sample signer can take over again', await phase('locked', 15_000));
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
    await phase('ask'); await page.click('text=I am ready to answer'); await phase('listen'); await p.live();
    await p.press('Start reading now'); await phase('signing'); await page.waitForTimeout(300);
    await p.press('I am done'); await phase('reading');
    await p.press('Type it instead'); await phase('fix');
    await page.fill('#fixer-text', 'My own words');
    await page.waitForTimeout(1500);
    check('a reading that arrives late does not replace what you type', (await p.now()) === 'fix' && (await page.inputValue('#fixer-text')) === 'My own words');
    await p.press('Check it in ASL'); await phase('check');
    await p.press('Skip watching');
    check('you may skip the signing', await phase('confirm') && (await p.cue()).includes('not seen all of it'), await p.cue());
    await p.press('Yes, that is what I mean'); await phase('locked');
    check('but then the letter does not say it was checked', (await page.textContent('#paper .stamp')) === 'I said yes');
    const again = await page.evaluate(() => { document.querySelector('#paper .edit').focus(); return document.activeElement.textContent; });
    await phase('ask'); await page.keyboard.press('Tab');
    check('keyboard focus is never lost', await page.evaluate(() => document.activeElement !== document.body), again);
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
        await phase('ask'); await page.click('text=I am ready to answer'); await phase('listen');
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

// Four at a time, each in its own browser window: quick, and light enough for a laptop.
const only = process.argv[2];
const list = Object.entries(scenarios).filter(([n]) => !only || n.includes(only));
const start = Date.now();
await Promise.all([0, 1, 2, 3].map(async () => {
  for (let next = list.shift(); next; next = list.shift()) {
    const [n, run] = next;
    await run().catch((e) => { bad++; console.log(`FAIL [${n}] stopped: ${e.message.split('\n').slice(0, 2).join(' ')}`); });
  }
}));
await Promise.all([chrome.close(), safari?.close()]);
console.log(`${bad ? `${bad} failed, ${good} passed` : `all ${good} checks passed`} in ${Math.round((Date.now() - start) / 1000)} s`);
process.exit(bad ? 1 : 0);
