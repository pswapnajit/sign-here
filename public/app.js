import { LETTERS, compose, plainText, openQuestions, questionsFrom, customLetter, tidy } from './lib/letters.js';
import { facts, missing, reply, compare } from './lib/check.js';
import { SignCall } from './lib/signcall.js';
import { openCamera, SampleSigner, Clip } from './lib/camera.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const SAVED = 'sign-here:1';
/** People pause to think. This long without signing means the answer is over. */
const PAUSE_MS = 1700;
const IDLE_MS = 4 * 60_000;

// `?dev=mock` works only on this computer, for working on the layout without a key.
const mock = location.hostname === 'localhost' && new URLSearchParams(location.search).get('dev') === 'mock';
const Call = mock ? (await import('/dev/mockcall.js')).MockCall : SignCall;

/** @type {any} */
const app = {
  letter: null, typed: {}, answers: {}, at: 0, mode: 'camera', phase: 'home', turn: 0,
  call: null, stream: null, sample: null, clip: null, blobs: {}, teach: false, reply: null, rights: false, refused: false,
};
/** @type {{ ask: Record<string, any>, ui: Record<string, any>, sample: Record<string, any> }} */
const clips = await fetch('/clips/manifest.json').then((r) => (r.ok ? r.json() : null)).catch(() => null) ?? { ask: {}, ui: {}, sample: {} };

const ICON = {
  yes: '<path d="M4 13l5 5L20 6"/>', again: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7"/>',
  fix: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>', go: '<path d="M5 12h14M13 6l6 6-6 6"/>', eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>', type: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
};
const icon = (/** @type {keyof typeof ICON} */ n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[n]}</svg>`;

function el(/** @type {string} */ tag, /** @type {Record<string, any>} */ props = {}, /** @type {(Node | string)[]} */ ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'data') Object.assign(node.dataset, v);
    else if (k === 'html') node.innerHTML = v;
    else if (k in node) /** @type {any} */ (node)[k] = v;
    else node.setAttribute(k, v);
  }
  node.append(...kids);
  return node;
}

/* ---------- views ---------- */

function show(/** @type {string} */ view) {
  for (const s of document.querySelectorAll('.view')) /** @type {HTMLElement} */ (s).hidden = s.id !== view;
  document.body.dataset.view = view;
  window.scrollTo(0, 0);
  const h = /** @type {HTMLElement | null} */ (document.querySelector(`#${view} h1`));
  if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}

const cards = LETTERS.map((l) => el('button', { type: 'button', className: 'card', onclick: () => setup(l) },
  el('span', {}, el('b', {}, l.name), el('small', {}, l.card)), el('span', { className: 'flag', ariaHidden: 'true' }, 'Sign here')));
cards.push(el('button', { type: 'button', className: 'card plain', onclick: () => setup(null) },
  el('span', {}, el('b', {}, 'Use my own questions'), el('small', {}, 'Paste the questions from any form.'))));
$('cards').append(...cards);

if (clips.ui.intro) {
  $('intro').src = clips.ui.intro.src;
  $('intro-caption').textContent = clips.ui.intro.text;
} else $('intro-play').hidden = true;
$('intro-play').onclick = () => { $('intro-play').hidden = true; $('intro').controls = true; $('intro').play(); };

/** One press: a sample signer fills in a whole letter, through the live reading. */
const DEMO = LETTERS[0];
const demoReady = mock || DEMO.questions.every((q) => clips.sample[`${DEMO.id}-${q.id}`]);
$('demo').hidden = !demoReady;
$('demo-go').onclick = () => {
  Object.assign(app, { letter: DEMO, answers: {}, blobs: {}, reply: null, rights: false, typed: { name: 'Maya Ortiz', to: 'Lakeside Community College', identity: 'Deaf' } });
  begin('sample');
};

const saved = (() => { try { return JSON.parse(localStorage.getItem(SAVED) ?? 'null'); } catch { return null; } })();
if (saved?.typed?.name && saved.letterId) {
  const l = saved.letterId === 'custom' ? customLetter(saved.questions ?? []) : LETTERS.find((x) => x.id === saved.letterId);
  if (l) {
    const left = openQuestions(l, saved.answers).length;
    $('resume').hidden = false;
    $('resume').textContent = left ? `Continue my letter (${left} left)` : 'Open my finished letter';
    $('resume').onclick = () => {
      Object.assign(app, { letter: l, typed: saved.typed, answers: saved.answers, reply: saved.reply, rights: saved.rights });
      left ? setup(l) : finish();
    };
  }
}

function save() {
  const answers = Object.fromEntries(Object.entries(app.answers).filter(([, a]) => /** @type {any} */ (a).locked));
  try {
    localStorage.setItem(SAVED, JSON.stringify({
      letterId: app.letter.id, questions: app.letter.id === 'custom' ? app.letter.questions : undefined,
      typed: app.typed, answers, reply: app.reply, rights: app.rights,
    }));
  } catch { /* private window: the letter still works, it just is not kept */ }
}

/* ---------- setup ---------- */

function setup(/** @type {any} */ letter) {
  if (letter !== app.letter) Object.assign(app, { answers: {}, reply: null, rights: false, blobs: {} });
  app.letter = letter;
  $('setup-title').textContent = letter?.name ?? 'Use my own questions';
  $('own').hidden = Boolean(letter);
  $('setup-error').textContent = '';
  const typed = (letter ?? customLetter([])).typed;
  $('typed').replaceChildren(...typed.map((/** @type {any} */ f) => {
    if (f.kind === 'choice') {
      return el('fieldset', { className: 'pick' }, el('legend', {}, f.label), el('div', {}, ...f.options.map((/** @type {string} */ o, /** @type {number} */ i) =>
        el('label', {}, el('input', { type: 'radio', name: f.id, value: o, checked: app.typed[f.id] ? app.typed[f.id] === o : i === 0 }), el('span', {}, o)))));
    }
    return el('label', { className: 'field' }, el('span', {}, f.label),
      el('input', { type: f.kind, name: f.id, value: app.typed[f.id] ?? '', placeholder: f.placeholder ?? '', maxLength: 80, autocomplete: f.id === 'name' ? 'name' : 'off', required: Boolean(f.required) }));
  }));
  const canSample = letter && letter.questions.every((/** @type {any} */ q) => clips.sample[`${letter.id}-${q.id}`]);
  $('use-sample').hidden = $('sample-note').hidden = !(canSample || mock);
  show('setup');
}

document.addEventListener('click', (e) => {
  const go = /** @type {HTMLElement} */ (e.target).closest('[data-go]');
  if (go) show(/** @type {HTMLElement} */ (go).dataset.go ?? 'home');
});

$('setup-form').addEventListener('submit', (/** @type {SubmitEvent} */ e) => {
  e.preventDefault();
  const mode = /** @type {HTMLButtonElement} */ (e.submitter)?.value ?? 'camera';
  const stop = (/** @type {string} */ text, /** @type {HTMLElement | null} */ field = null) => {
    $('setup-error').textContent = text;
    field?.setAttribute('aria-invalid', 'true');
    field?.focus();
  };
  for (const x of $('setup-form').querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid');

  let letter = app.letter;
  if (!letter || letter.id === 'custom') {
    const { questions, refused, dropped } = questionsFrom($('own-text').value);
    if (refused) return stop(`This looks like it is about ${refused}. Please ask a person or an interpreter for help with that.`, $('own-text'));
    if (!questions.length && !letter) return stop('Paste at least one question.', $('own-text'));
    if (questions.length) letter = customLetter(questions);
    if (dropped) $('own-note').textContent = `Only the first 8 questions are used. ${dropped} left out.`;
  }
  const form = new FormData($('setup-form'));
  for (const f of letter.typed) {
    app.typed[f.id] = String(form.get(f.id) ?? '').trim();
    if (f.required && !app.typed[f.id]) return stop(`Please fill in: ${f.label}`, $('setup-form').elements[f.id]);
  }
  if (mode !== 'type' && !$('agree').checked) return stop("Please agree to Sign-Speak's terms first, or choose to type.", $('agree'));
  app.letter = letter;
  app.teach = $('teach').checked;
  begin(mode);
});

/* ---------- the call ---------- */

async function mint() {
  const res = await fetch('/api/call', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    app.refused = true; // out of credit or over the daily limit: do not keep asking
    throw new Error(body.error?.message ?? 'Could not connect.');
  }
  return body;
}

function line(/** @type {string} */ state, /** @type {string} */ text) {
  $('line').dataset.state = state;
  $('line-text').textContent = text;
}

const isLive = () => app.call?.state === 'live';

/** Opens the call. Resolves true when signing can be read live. */
function connect() {
  if (app.connecting || isLive() || app.refused) return app.connecting;
  const call = (app.call = new Call(mint));
  call.addEventListener('status', (/** @type {any} */ e) => {
    if (call !== app.call) return;
    const { state, place, reason } = e.detail;
    if (state === 'connecting') line(state, 'Connecting');
    if (state === 'waiting') line(state, place ? `In line: number ${place}` : 'In line');
    if (state === 'live') line(state, 'Live');
    if (state === 'closed') {
      line('closed', 'Not connected');
      if (document.body.dataset.view === 'work' && reason !== 'hung_up' && ['listen', 'signing', 'reading', 'check'].includes(app.phase)) dropped();
    }
  });
  call.addEventListener('avatar', (/** @type {any} */ e) => {
    $('live-avatar').srcObject = e.detail;
    $('done-avatar').srcObject = e.detail;
    $('live-avatar').play?.().catch(() => {});
  });
  call.addEventListener('activity', (/** @type {any} */ e) => onActivity(e.detail.signing));
  call.addEventListener('interim', (/** @type {any} */ e) => { if (app.phase === 'signing') pencil(e.detail.text); });
  call.addEventListener('problem', (/** @type {any} */ e) => { if (['signing', 'reading'].includes(app.phase)) unread(e.detail.code === 'overloaded' ? 'The reading service is busy. Please try again, or type it.' : ''); });
  call.addEventListener('final', (/** @type {any} */ e) => onFinal(e.detail));
  call.addEventListener('log', (/** @type {any} */ e) => log(e.detail.way, e.detail.event));
  app.connecting = call.open(app.stream.getVideoTracks()[0])
    .then(() => true)
    .catch((/** @type {any} */ err) => { line('closed', 'Not connected'); log('problem', { type: 'connection', text: err.message }); app.trouble = err.message; return false; })
    .finally(() => { app.connecting = null; });
  restless();
  return app.connecting;
}

/** Hangs up when nobody is using the call, so nothing is spent or watched. */
let idle = 0;
function restless() {
  clearTimeout(idle);
  idle = window.setTimeout(() => app.call?.close(), IDLE_MS);
}
addEventListener('pagehide', () => app.call?.close());

async function dropped() {
  cue('The connection dropped. Your answers are safe.');
  const turn = ++app.turn;
  await wait(900);
  if (turn !== app.turn) return;
  await connect();
  if (turn === app.turn) listen();
}

/* ---------- the conversation ---------- */

async function begin(/** @type {string} */ mode) {
  app.mode = mode;
  $('stage').dataset.mode = mode;
  $('me-who').textContent = mode === 'sample' ? 'Sample signer (AI avatar)' : 'You';
  if (mode === 'camera') {
    try {
      app.stream = await openCamera();
    } catch {
      $('setup-error').textContent = 'I cannot open your camera. Allow the camera for this page, or choose the sample signer, or type.';
      return;
    }
  } else if (mode === 'sample') {
    app.sample = new SampleSigner(clips.sample.yes?.src ?? '');
    app.sample.rest().catch(() => {});
    app.stream = app.sample.stream;
  } else {
    // Typing still gets the signing avatar. The call sees a blank picture.
    const blank = Object.assign(document.createElement('canvas'), { width: 64, height: 48 });
    blank.getContext('2d')?.fillRect(0, 0, 64, 48);
    app.stream = blank.captureStream(1);
  }
  $('me').srcObject = app.stream;
  app.at = Math.max(0, app.letter.questions.findIndex((/** @type {any} */ q) => !app.answers[q.id]?.locked));
  show('work');
  connect();
  ask();
}

const current = () => app.letter.questions[app.at];

function cue(/** @type {string} */ text) { $('cue').textContent = text; }

/** @param {string} phase @param {{ cue: string, caption?: string, english?: boolean, look?: 'avatar' | 'me', actions?: any[], keys?: string }} s */
function setPhase(phase, s) {
  app.phase = phase;
  restless();
  const stage = $('stage');
  stage.dataset.phase = phase;
  stage.dataset.look = s.look ?? stage.dataset.look;
  cue(s.cue);
  $('caption').textContent = s.caption ?? '';
  $('caption').classList.toggle('english', Boolean(s.english));
  $('fixer').hidden = phase !== 'fix';
  if (!['check', 'confirm'].includes(phase)) $('chips').replaceChildren();
  $('second').hidden = phase !== 'choose';
  $('keys').innerHTML = s.keys ?? '';
  $('actions').replaceChildren(...(s.actions ?? []).map((a) => el('button', {
    type: 'button', className: `big ${a.look ?? ''}`, html: `${a.icon ? icon(a.icon) : ''}<span>${a.label}</span>`, onclick: a.on, data: { key: a.key ?? '' },
  })));
}

/** Plays a prepared clip, or asks the live avatar, or waits long enough to read. */
async function present(/** @type {string} */ text, /** @type {any} */ clip) {
  const [file, live] = [$('ask-clip'), $('live-avatar')];
  if (clip) {
    file.hidden = false; live.hidden = true;
    file.src = clip.src;
    try {
      await file.play();
      await new Promise((r) => { file.onended = file.onerror = file.onpause = r; });
    } catch { await wait(1500); }
    return;
  }
  if (await signLive(text)) return;
  await wait(Math.max(1400, text.length * 55));
}

/** The live avatar signs the text. Resolves true when it finished. */
async function signLive(/** @type {string} */ text) {
  if (!isLive()) return false;
  $('ask-clip').hidden = true;
  $('live-avatar').hidden = false;
  return app.call.sign(text);
}

async function ask() {
  const q = current();
  if (!q) return finish();
  const turn = ++app.turn;
  if (app.call?.reading) app.call.stop();
  drawPaper();
  setPhase('ask', {
    cue: `Question ${app.at + 1} of ${app.letter.questions.length}`, caption: q.ask, look: 'avatar',
    actions: [{ label: 'I am ready to answer', icon: 'go', look: 'flagged', on: () => { $('ask-clip').pause(); app.call?.hush?.(); listen(); } }],
  });
  connect();
  const clip = clips.ask[`${app.letter.id}-${q.id}`];
  if (!clip && app.connecting) await app.connecting;
  if (turn !== app.turn) return;
  await present(q.ask, clip);
  if (turn === app.turn && app.phase === 'ask') listen();
}

const typeIt = () => fix(true);
const others = () => {
  const q = current();
  return [
    { label: 'See the question again', icon: 'eye', on: ask },
    { label: 'Type it instead', icon: 'type', on: typeIt },
    ...(q.optional ? [{ label: 'Skip this one', on: skip }] : []),
  ];
};

async function listen(/** @type {string} */ note = '') {
  const turn = ++app.turn;
  const q = current();
  if (app.mode === 'type') return typeIt();
  pencil('');
  connect();
  if (!isLive() && app.connecting) {
    setPhase('wait', { cue: note || 'Connecting. This takes a few seconds.', caption: q.ask, look: 'me', actions: others() });
    await app.connecting;
    if (turn !== app.turn) return;
  }
  app.clip = null;
  try { app.clip = new Clip(app.stream); app.clipAt = performance.now(); } catch { /* old browser: no saved clip */ }

  if (app.mode === 'sample') {
    setPhase('listen', { cue: note || 'The sample signer answers.', caption: q.ask, look: 'me', actions: [{ label: 'Type it instead', icon: 'type', on: typeIt }] });
    await wait(700);
    if (turn === app.turn) sampleSigns(`${app.letter.id}-${q.id}`);
    return;
  }
  setPhase('listen', {
    cue: note || 'Your turn. Sign your answer.', caption: q.ask, look: 'me',
    actions: [{ label: isLive() ? 'Start reading now' : 'Start', icon: 'go', look: 'flagged', on: () => startReading(), key: ' ' }, ...others()],
    keys: isLive() ? 'Just start signing. Reading starts and stops by itself. Or press <kbd>Space</kbd>.' : 'Live reading is not connected. Press <kbd>Space</kbd> to start and to stop.',
  });
}

async function sampleSigns(/** @type {string} */ name) {
  const clip = clips.sample[name];
  const turn = app.turn;
  startReading(0);
  if (clip) await app.sample.play(clip.src).catch(() => {}); else await wait(2200);
  await wait(350);
  if (turn === app.turn) stopReading();
}

function startReading(preroll = 0) {
  if (app.phase !== 'listen') return;
  app.signedAt = performance.now();
  if (isLive()) app.call.read(`answer:${app.turn}`, preroll);
  setPhase('signing', { cue: 'Reading your signing', look: 'me', actions: [{ label: 'I am done', icon: 'stop', look: 'flagged', on: stopReading, key: ' ' }], keys: 'Take your time. A short pause is fine.' });
}

let quiet = 0;
function onActivity(/** @type {boolean} */ signing) {
  if (app.mode !== 'camera') return;
  clearTimeout(quiet);
  if (signing) {
    if (app.phase === 'listen') startReading(20);
    else if (app.phase === 'confirm' && !app.call.reading) app.call.read(`reply:${app.turn}`, 12);
  } else if (app.phase === 'signing') quiet = window.setTimeout(stopReading, PAUSE_MS);
  else if (app.phase === 'confirm' && app.call.reading) quiet = window.setTimeout(() => app.call.stop(), 700);
}

async function stopReading() {
  if (app.phase !== 'signing') return;
  const turn = app.turn;
  setPhase('reading', { cue: 'Writing it in English', look: 'me' });
  const clip = app.clip;
  app.blob = clip ? await clip.done().catch(() => null) : null;
  if (isLive() && app.call.stop()) {
    await wait(14_000);
    if (turn === app.turn && app.phase === 'reading') unread();
    return;
  }
  // No live call: send the clip instead and wait for the careful reading.
  const read = app.blob ? await readClip(app.blob, () => turn === app.turn) : null;
  if (turn !== app.turn) return;
  read?.text ? gotAnswer(read.text, read.segments) : unread(read?.message);
}

function onFinal(/** @type {any} */ f) {
  // A result for a question that is already closed is only worth logging.
  if (f.tag === `reply:${app.turn}` && app.phase === 'confirm') return heardReply(f.text);
  if (f.tag === `answer:${app.turn}` && (app.phase === 'signing' || app.phase === 'reading')) {
    // The clip closes a moment before the text arrives, but never rely on it.
    const go = () => (f.text.trim() ? gotAnswer(f.text, f.segments) : unread());
    app.phase === 'signing' ? (app.clip?.done().then((/** @type {Blob} */ b) => { app.blob = b; }).finally(go)) : go();
  }
}

function unread(/** @type {string} */ why = '') {
  listen(why || 'I could not read that. That is my mistake, not yours. Please sign it again, or type it.');
}

function gotAnswer(/** @type {string} */ text, /** @type {any[]} */ segments = []) {
  const q = current();
  app.answers[q.id] = { text: tidy(text), locked: false, how: 'signed', segment: segments[0]?.id };
  if (app.blob) app.blobs[q.id] = { url: URL.createObjectURL(app.blob), from: Math.max(0, (app.signedAt - app.clipAt) / 1000 - 0.6) };
  const turn = check();
  if (isLive() && app.blob) secondReading(app.blob, q, turn);
}

const choices = () => [
  { label: 'Yes, that is what I mean', icon: 'yes', look: 'go wide', on: lock, key: 'y' },
  { label: app.answers[current().id]?.how === 'typed' && app.mode === 'type' ? 'Type again' : 'Sign again', icon: 'again', on: again, key: 'n' },
  { label: 'Fix words', icon: 'fix', on: () => fix(false), key: 'e' },
];

/** The heart of it: the avatar signs the English that would go on the page. */
function check() {
  const turn = ++app.turn;
  const q = current();
  const { text } = app.answers[q.id];
  drawPaper();
  setPhase('check', { cue: 'Watch the English in ASL', caption: text, english: true, look: 'avatar', actions: choices() });
  details(text, q);
  (async () => {
    const seen = await signLive(text);
    if (turn !== app.turn) return;
    app.answers[q.id].seen = seen;
    confirm(seen);
  })();
  return turn;
}

function details(/** @type {string} */ text, /** @type {any} */ q) {
  const found = facts(text);
  const lack = missing(text, q.needs);
  $('chips').replaceChildren();
  if (found.length) $('chips').append('Look closely at:', ...found.map((f) => el('span', { className: 'chip' }, f.text.replace(/\.$/, ''))));
  if (lack) $('chips').append(el('span', {}, `I do not see ${lack}. You can fix the words or sign it again.`));
}

function confirm(/** @type {boolean} */ seen) {
  const { text } = app.answers[current().id];
  const chips = [...$('chips').childNodes];
  const more = [];
  if (isLive()) more.push({ label: 'Watch again', icon: 'eye', on: check });
  if (app.mode === 'sample' && isLive() && (clips.sample.yes || mock)) more.push({ label: 'Let the sample signer answer', icon: 'go', look: 'flagged wide', on: sampleYes });
  setPhase('confirm', {
    cue: seen ? 'Is this what you mean?' : 'The signing avatar is not connected. Please read it. Is this what you mean?',
    caption: text, english: true, look: 'avatar', actions: [...choices(), ...more],
    keys: app.mode === 'camera' && isLive() ? 'You can also sign <b>YES</b> or <b>NO</b>.' : '',
  });
  $('chips').replaceChildren(...chips);
}

async function sampleYes() {
  $('stage').dataset.look = 'me';
  app.call.read(`reply:${app.turn}`);
  if (clips.sample.yes) await app.sample.play(clips.sample.yes.src).catch(() => {}); else await wait(900);
  await wait(300);
  app.call.stop();
}

function heardReply(/** @type {string} */ text) {
  const said = reply(text);
  if (said === 'yes') return lock();
  if (said) return again();
  if (text.trim()) cue(`I read “${text.trim()}”. Please choose, or sign YES or NO.`);
}

function lock() {
  const q = current();
  const a = app.answers[q.id];
  if (!a) return;
  app.turn++;
  app.call?.hush?.();
  if (app.call?.reading) app.call.stop();
  a.locked = true;
  app.fresh = q.id;
  save();
  drawPaper();
  setPhase('locked', { cue: 'On the letter', caption: a.text, english: true });
  const next = app.letter.questions.findIndex((/** @type {any} */ x, /** @type {number} */ i) => i > app.at && !app.answers[x.id]?.locked && !app.answers[x.id]?.skipped);
  setTimeout(() => { app.at = next === -1 ? app.letter.questions.length : next; ask(); }, 950);
}

function again() {
  app.call?.hush?.();
  if (app.call?.reading) app.call.stop();
  delete app.answers[current().id];
  drawPaper();
  listen();
}

function skip() {
  app.answers[current().id] = { text: '', locked: false, skipped: true };
  app.at += 1;
  ask();
}

function fix(/** @type {boolean} */ empty) {
  const turn = ++app.turn;
  app.call?.hush?.();
  const q = current();
  const before = empty ? '' : app.answers[q.id]?.text ?? '';
  setPhase('fix', {
    cue: empty ? 'Type your answer' : 'Fix the words', caption: q.ask, look: 'avatar',
    actions: [
      { label: 'Check it in ASL', icon: 'go', look: 'go', on: done },
      ...(app.mode === 'type' ? (q.optional ? [{ label: 'Skip this one', on: skip }] : []) : [{ label: 'Sign it instead', icon: 'again', on: again }]),
    ],
  });
  const box = $('fixer-text');
  box.value = before;
  box.focus();
  function done() {
    if (turn !== app.turn) return;
    const text = tidy(box.value);
    if (!text) return box.focus();
    const old = app.answers[q.id];
    if (app.teach && old?.segment && text !== old.text) {
      fetch('/api/feedback', { method: 'POST', body: JSON.stringify({ segment_id: old.segment, correction: text }) }).catch(() => {});
    }
    app.answers[q.id] = { ...old, text, locked: false, skipped: false, seen: false, how: text === old?.text ? old.how : 'typed' };
    check();
  }
}

/* ---------- a second pair of eyes ---------- */

async function readClip(/** @type {Blob} */ blob, /** @type {() => boolean} */ still) {
  const q = current();
  try {
    const res = await fetch(`/api/read?letter=${app.letter.id}&q=${q.id}&ask=${encodeURIComponent(q.ask)}`, { method: 'POST', headers: { 'content-type': blob.type }, body: blob });
    const job = await res.json();
    if (!res.ok) return { text: '', message: job.error?.message };
    for (let i = 0; i < 40 && still(); i++) {
      await wait(1200);
      const t = await (await fetch(`/api/read/${job.id}`)).json();
      if (t.status === 'completed') { log('second', { type: 'sign.translation.completed', ...t }); return t; }
      if (['failed', 'canceled'].includes(t.status)) return null;
    }
  } catch { /* the first reading is still on screen */ }
  return null;
}

/** A larger model reads the same clip and knows the question. If it differs, ask. */
async function secondReading(/** @type {Blob} */ blob, /** @type {any} */ q, /** @type {number} */ turn) {
  const first = app.answers[q.id].text;
  const still = () => current()?.id === q.id && app.answers[q.id]?.text === first && !app.answers[q.id].locked;
  const second = await readClip(blob, still);
  if (!second?.text || !still() || app.turn < turn) return;
  const { agree } = compare(first, second.text);
  if (agree) return;
  // Until one is picked there is no "yes" on screen, so the wrong one cannot slip through.
  app.turn++;
  app.call?.hush?.();
  setPhase('choose', { cue: 'I read this in two ways. Which one did you mean?', look: 'avatar', actions: choices().slice(1) });
  const opened = performance.now();
  const pick = (/** @type {string} */ text) => {
    if (performance.now() - opened < 500) return; // a press meant for the button that was here before
    Object.assign(app.answers[q.id], { text: tidy(text), seen: false });
    app.call?.hush?.();
    check();
  };
  const watch = (/** @type {string} */ text) => { $('caption').textContent = text; signLive(text); };
  // Two English sentences are hard to compare if English is the problem, so
  // each one can be watched in ASL before choosing.
  const option = (/** @type {string} */ text) => el('div', { className: 'option' },
    el('p', {}, text),
    ...(isLive() ? [el('button', { type: 'button', className: 'big', html: `${icon('eye')}<span>Watch</span>`, ariaLabel: `Watch in ASL: ${text}`, onclick: () => watch(text) })] : []),
    el('button', { type: 'button', className: 'big flagged', ariaLabel: `I meant: ${text}`, onclick: () => pick(text) }, 'This one'));
  $('second').replaceChildren(option(first), option(tidy(second.text)));
}

/* ---------- the letter ---------- */

function pencil(/** @type {string} */ text) {
  const slot = document.querySelector('#paper .blank[data-state="current"] .answer');
  if (slot) slot.textContent = text;
}

function drawPaper() {
  const { letter, typed, answers } = app;
  const skeleton = compose(letter, typed, Object.fromEntries(letter.questions.map((/** @type {any} */ q) => [q.id, { text: 'x', locked: true }])), { rights: false });
  $('paper').replaceChildren(
    el('div', { className: 'form-head' }, el('span', {}, `Form ${letter.form}`), el('span', {}, 'Copy 1: yours')),
    el('h2', {}, letter.subject),
    ...skeleton.map((l) => {
      if (l.kind === 'fixed') return el('p', { className: 'fixed' }, l.text);
      const i = letter.questions.findIndex((/** @type {any} */ q) => q.id === l.q);
      const q = letter.questions[i];
      const a = answers[q.id];
      const state = a?.locked ? 'locked' : i === app.at ? (a?.text ? 'pencil' : 'current') : 'empty';
      const box = el('div', { className: 'blank', data: { state } }, el('span', { className: 'label' }, q.label), el('span', { className: 'answer' }, a?.skipped ? '' : a?.text ?? ''));
      if (a?.locked) {
        box.append(el('span', { className: `stamp${app.fresh === q.id ? ' fresh' : ''}${a.how === 'typed' ? ' typed' : ''}` }, 'Checked by me'),
          el('button', { type: 'button', className: 'edit', ariaLabel: `Change: ${q.label}`, onclick: () => { delete app.answers[q.id]; app.at = i; ask(); } }, 'Change'));
      }
      if (i === app.at && !a?.locked) box.append(el('span', { className: 'flag', ariaHidden: 'true' }, 'Sign here'));
      return box;
    }),
  );
  app.fresh = null;
}

/* ---------- finished ---------- */

const REPLIES = {
  'SH-1': { booked: 'The interpreter is booked.', working: 'We are working on it.', question: 'We have a question.' },
  'SH-2': { booked: 'The repair is booked.', working: 'We are working on it.', question: 'We have a question.' },
  'SH-0': { booked: 'We have your answers.', working: 'We are working on it.', question: 'We have a question.' },
};

function finish() {
  const open = openQuestions(app.letter, app.answers).filter((q) => !app.answers[q.id]?.skipped);
  if (open.length) { app.at = app.letter.questions.indexOf(open[0]); return ask(); }
  app.turn++;
  app.phase = 'done';
  app.stream?.getTracks().forEach((/** @type {MediaStreamTrack} */ t) => app.mode === 'camera' && t.stop());
  save();
  drawTheirs();
  $('want-reply').checked = Boolean(app.reply);
  $('want-rights').checked = Boolean(app.rights);
  $('rights-row').hidden = !app.letter.rights;
  const mine = app.letter.questions.filter((/** @type {any} */ q) => app.answers[q.id]?.locked && app.blobs[q.id]);
  $('mine').replaceChildren(...(mine.length ? [
    el('h2', {}, 'Your copy: what you signed'),
    el('ul', {}, ...mine.map((/** @type {any} */ q) => {
      const { url, from } = app.blobs[q.id];
      const v = el('video', { src: `${url}#t=${from.toFixed(1)}`, muted: true, playsInline: true, preload: 'metadata', title: 'Play', tabIndex: 0 });
      v.onclick = () => { /** @type {any} */ (v).currentTime = from; /** @type {any} */ (v).play(); };
      v.onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') /** @type {any} */ (v).onclick(); };
      return el('li', {}, v, el('p', {}, app.answers[q.id].text));
    })),
    el('p', { className: 'note' }, 'These clips are only in this browser tab. They disappear when you close it.'),
  ] : []));
  show('done');
  pollReplies();
}

const theirLines = () => compose(app.letter, app.typed, app.answers, { rights: app.rights, replyUrl: app.reply?.url });

function drawTheirs() {
  const lines = theirLines();
  $('theirs').replaceChildren(
    el('div', { className: 'form-head' }, el('span', {}, `Form ${app.letter.form}`), el('span', {}, 'Copy 2: theirs')),
    el('h2', {}, app.letter.subject),
    ...lines.map((l) => (l.kind === 'answer'
      ? el('div', { className: 'blank', data: { state: 'locked' } }, el('span', { className: 'label' }, l.label ?? ''), el('span', { className: 'answer' }, l.text))
      : el('p', { className: 'fixed' }, l.text))),
  );
  $('mail').href = `mailto:?subject=${encodeURIComponent(app.letter.subject)}&body=${encodeURIComponent(plainText(lines))}`;
}

$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(`${app.letter.subject}\n\n${plainText(theirLines())}`);
    $('copy').textContent = 'Copied';
  } catch { $('copy').textContent = 'Select the letter and copy it'; }
  setTimeout(() => { $('copy').textContent = 'Copy the letter'; }, 2200);
};
$('print').onclick = () => print();
$('want-rights').onchange = () => { app.rights = $('want-rights').checked; save(); drawTheirs(); };
$('want-reply').onchange = async () => {
  if (!$('want-reply').checked) { app.reply = null; save(); drawTheirs(); return; }
  try {
    const res = await fetch('/api/letters', { method: 'POST', body: JSON.stringify({ form: app.letter.form, subject: app.letter.subject, from: app.typed.name }) });
    const made = await res.json();
    if (!res.ok) throw new Error();
    app.reply = made;
  } catch { $('want-reply').checked = false; app.reply = null; }
  save();
  drawTheirs();
  pollReplies();
};
$('again').onclick = () => { try { localStorage.removeItem(SAVED); } catch {} app.call?.close(); location.href = '/'; };

let polling = 0;
async function pollReplies() {
  clearTimeout(polling);
  if (!app.reply || document.body.dataset.view !== 'done') return;
  try {
    const letter = await (await fetch(`/api/letters/${app.reply.id}?key=${app.reply.key}`)).json();
    if (letter.replies?.length && letter.replies.length !== app.shown) {
      app.shown = letter.replies.length;
      $('replies').hidden = false;
      $('replies').replaceChildren(el('h2', {}, 'They answered'), ...letter.replies.map((/** @type {any} */ r) => {
        const text = [/** @type {any} */ (REPLIES)[app.letter.form]?.[r.booked], r.text].filter(Boolean).join(' ');
        return el('div', { className: 'reply' }, el('p', { className: 'answer' }, text), el('p', { className: 'note' }, r.by ? `From ${r.by}` : 'No name given'),
          el('button', { type: 'button', className: 'big flagged', html: `${icon('eye')}<span>See it in ASL</span>`, onclick: () => seeInAsl(text) }));
      }));
    }
  } catch { /* try again soon */ }
  polling = window.setTimeout(pollReplies, 12_000);
}

async function seeInAsl(/** @type {string} */ text) {
  $('done-stage').hidden = false;
  $('done-caption').textContent = 'Connecting to the signing avatar';
  if (!isLive()) {
    const blank = Object.assign(document.createElement('canvas'), { width: 64, height: 48 });
    blank.getContext('2d')?.fillRect(0, 0, 64, 48);
    app.stream = blank.captureStream(1);
    await connect();
  }
  $('done-caption').textContent = text;
  if (!(await signLive(text))) $('done-caption').textContent = `${text} (The signing avatar is not connected right now.)`;
}

/* ---------- log and keys ---------- */

function log(/** @type {string} */ way, /** @type {any} */ e) {
  const text = e.text ?? e.error?.message ?? e.state ?? '';
  const more = [e.model, e.confidence != null ? `confidence ${Number(e.confidence).toFixed(2)}` : '', e.item_id ?? e.id ?? '', e.session?.id ?? '', e.usage ? JSON.stringify(e.usage) : ''].filter(Boolean).join(' · ');
  const kind = way === 'sent' ? 'sent' : /done|completed/.test(e.type) ? 'final' : /error|connection/.test(e.type) ? 'problem' : '';
  $('log-list').prepend(el('li', { className: kind }, el('b', {}, `${new Date().toLocaleTimeString([], { hour12: false })}  ${way === 'sent' ? 'sent ' : ''}${e.type}`), text, ...(more ? [el('br'), more] : [])));
  while ($('log-list').children.length > 120) $('log-list').lastChild.remove();
}
const toggleLog = (/** @type {boolean} */ on) => { $('log').hidden = !on; $('open-log').setAttribute('aria-expanded', String(on)); (on ? $('close-log') : $('open-log')).focus(); };
$('open-log').onclick = () => toggleLog($('log').hidden);
$('close-log').onclick = () => toggleLog(false);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('log').hidden) return toggleLog(false);
  if (document.body.dataset.view !== 'work' || /^(TEXTAREA|INPUT)$/.test(/** @type {HTMLElement} */ (e.target).tagName) || e.metaKey || e.ctrlKey || e.altKey) return;
  const button = [...$('actions').children].find((b) => b.dataset.key && b.dataset.key === e.key.toLowerCase());
  if (button) { e.preventDefault(); button.click(); }
});
