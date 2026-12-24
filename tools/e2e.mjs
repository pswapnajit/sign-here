// Walks through the site in real browsers with a pretend camera and pretend readings.
// Needs Playwright:  PLAYWRIGHT=/path/to/node_modules/playwright node tools/e2e.mjs
// Scenarios run side by side, each in its own browser context.
import { createRequire } from 'node:module';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT ?? 'playwright');
const base = process.env.BASE ?? 'http://localhost:5210';
const cache = `${homedir()}/Library/Caches/ms-playwright`;
const webkitDir = existsSync(cache) ? readdirSync(cache).find((d) => d.startsWith('webkit-')) : null;

const chrome = await pw.chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const safari = await pw.webkit.launch(webkitDir ? { executablePath: `${cache}/${webkitDir}/pw_run.sh` } : {}).catch((e) => { console.log(`skip Safari's engine: ${e.message.split('\n')[0]}`); return null; });
let bad = 0;

/** Opens the site and answers "second reading" requests with the given text. */
async function visit(browser, name, { second = null, size = { width: 1280, height: 860 }, camera = true } = {}) {
  const context = await browser.newContext({ viewport: size, permissions: browser === chrome && camera ? ['camera', 'clipboard-read', 'clipboard-write'] : [] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.route('**/api/read**', async (route) => (route.request().method() === 'POST'
    ? route.fulfill({ status: 202, json: { id: 'slrtx_mock123', status: 'queued' } })
    : route.fulfill({ json: { id: 'slrtx_mock123', status: 'completed', model: 'mock', text: second ?? (await page.evaluate(() => document.getElementById('caption').textContent)) } })));
  const p = {
    page, errors,
    check: (what, ok, more = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} [${name}] ${what}${more ? `  ${more}` : ''}`); if (!ok) bad++; },
    phase: (x, timeout = 12_000) => page.waitForFunction((y) => document.getElementById('stage').dataset.phase === y, x, { timeout }).then(() => true, () => false),
    caption: () => page.textContent('#caption'),
    move: (on) => page.evaluate((x) => mockCall.move(x), on),
    locked: () => page.locator('#paper .blank[data-state=locked]').count(),
    says: (t) => page.evaluate((x) => { globalThis.mockReply = x; }, t),
  };
  await page.goto(`${base}/?dev=mock`);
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
    await page.click('button[value=camera]');
    check('will not start before the terms are accepted', (await page.textContent('#setup-error')).includes('terms'));
    await page.check('#agree');
    await page.click('button[value=camera]');
    check('asks the first question', await phase('ask'));
    await page.click('text=I am ready to answer');
    check('then waits for signing', await phase('listen'));
    await page.waitForFunction(() => document.getElementById('line-text').textContent === 'Live');
    await page.waitForTimeout(300);
    await move(true);
    check('starts by itself when signing starts', await phase('signing', 2000));
    await page.waitForTimeout(300); await move(false); await page.waitForTimeout(1100); await move(true); await page.waitForTimeout(900);
    check('a short thinking pause does not end the answer', (await page.evaluate(() => document.getElementById('stage').dataset.phase)) === 'signing');
    await move(false);
    check('stops by itself after a longer pause', await phase('check', 6000), await p.caption());
    check('asks for a yes', await phase('confirm'));
    check('nothing is on the letter before the yes', (await p.locked()) === 0);
    await p.says('I like turtles.');
    await move(true); await page.waitForTimeout(150); await move(false); await page.waitForTimeout(1700);
    check('anything else never counts as a yes', (await p.locked()) === 0, await page.textContent('#cue'));
    await p.says('Yes.');
    await move(true); await page.waitForTimeout(150); await move(false);
    check('signing YES puts it on the letter', await phase('locked', 5000));
    check('next question', await phase('ask'));
    const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('sign-here:1')));
    check('the answer is saved on this device, the video is not', Object.keys(kept.answers).length === 1 && !JSON.stringify(kept).includes('blob:'));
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
    const done = await page.waitForFunction(() => document.body.dataset.view === 'done', null, { timeout: 8000 }).then(() => true, () => false);
    check('five answers with the keyboard only', done);
    check('the camera is off', await page.evaluate(() => document.getElementById('me').srcObject.getTracks().every((t) => t.readyState === 'ended')));
    const clip = await page.evaluate(async () => { const v = document.querySelector('#mine video'); v.click(); await new Promise((r) => setTimeout(r, 500)); return { n: document.querySelectorAll('#mine video').length, w: v.videoWidth, t: v.currentTime }; });
    check('each answer keeps its own clip', clip.n === 5 && clip.w === 640 && clip.t > 0, JSON.stringify(clip));
    await page.click('#copy');
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    check('the copied letter is complete', /Hello Lakeside/.test(copied) && /Maya Ortiz/.test(copied) && /checked them in ASL/.test(copied));
    await end(p, 'e2e-letter');
  },
  async 'two readings differ'() {
    const p = await visit(chrome, 'two readings differ', { second: 'I have a chemistry test at the college' });
    const { page, check, phase } = p;
    await fillIn(p);
    await phase('ask'); await page.click('text=I am ready to answer'); await phase('listen');
    await page.waitForFunction(() => document.getElementById('line-text').textContent === 'Live');
    await page.click('text=Start reading now'); await phase('signing'); await page.waitForTimeout(500); await page.click('text=I am done');
    check('shows both and asks', await page.waitForSelector('#second:not([hidden])', { timeout: 9000 }).then(() => true, () => false));
    await page.screenshot({ path: 'work/e2e-second.png' });
    await page.click('#second .option >> nth=1 >> text=Watch');
    check('there is no yes until one is picked', (await page.locator('#actions >> text=Yes').count()) === 0);
    check('each reading can be watched in ASL before choosing', (await p.caption()) === 'I have a chemistry test at the college.' && (await p.locked()) === 0);
    await page.waitForTimeout(400);
    await page.click('#second .option >> nth=1 >> text=This one');
    check('the chosen words are signed back again before the yes', (await phase('confirm')) && (await p.caption()) === 'I have a chemistry test at the college.' && (await p.locked()) === 0, await p.caption());
    await page.click('text=Sign again');
    check('signing again starts over', await phase('listen'));
    await end(p);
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
    await page.click('text=I am ready to answer');
    check('and is read', await phase('confirm', 20_000), await p.caption());
    await end(p, 'e2e-safari');
  },
};
const only = process.argv[2];
await Promise.all(Object.entries(scenarios).filter(([n]) => !only || n === only).map(([n, run]) => run().catch((e) => { bad++; console.log(`FAIL [${n}] stopped: ${e.message.split('\n')[0]}`); })));
await Promise.all([chrome.close(), safari?.close()]);
console.log(bad ? `${bad} failed` : 'all good');
process.exit(bad ? 1 : 0);
