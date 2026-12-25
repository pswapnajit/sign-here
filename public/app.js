import { LETTERS, compose, plainText, toSign, openQuestions, questionsFrom, customLetter, notHere, tidy } from './lib/letters.js';
import { facts, missing, reply, compare } from './lib/check.js';
import { SignCall } from './lib/signcall.js';
import { openCamera, blankStream, SampleSigner, Tape } from './lib/camera.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const SAVED = 'sign-here:1';
/** People pause to think. This long without signing means the answer is over. */
const PAUSE_MS = 1700;
/** After this long with nothing happening: hang up, stop the camera, and say so. */
const IDLE_MS = 2.5 * 60_000;
/** The server ends a call after 10 minutes. Between two questions is a better moment for a new one. */
const CALL_AGE_MS = 7 * 60_000;

// `?dev=mock` works only on this computer, for working on the layout without a key.
const mock = location.hostname === 'localhost' && new URLSearchParams(location.search).get('dev') === 'mock';
const Call = mock ? (await import('/dev/mockcall.js')).MockCall : SignCall;

/** @type {any} */
const app = {
  letter: null, typed: {}, answers: {}, at: 0, mode: '', phase: 'home', turn: 0,
  call: null, connecting: null, refused: false, trouble: '', drops: 0, signing: false,
  stream: null, sample: null, tape: null, clip: null, blobs: {},
  /** Second readings still under way, and moments already explained in ASL. */
  pending: new Set(), told: new Set(),
  kept: null, note: '', auto: false, tries: 0, takes: 0, teach: false, reply: null, rights: false,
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

// "Watch in ASL" next to every part of the page that has a clip.
for (const box of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-asl]'))) {
  const clip = clips.ui[box.dataset.asl ?? ''];
  if (!clip) { box.hidden = true; continue; }
  const video = /** @type {HTMLVideoElement} */ (el('video', { src: clip.src, muted: true, playsInline: true, controls: true, preload: 'none', hidden: true, ariaLabel: `In ASL: ${clip.text}` }));
  const button = el('button', { type: 'button', className: 'quiet asl', html: `${icon('eye')}<span>Watch in ASL</span>`, onclick: () => { button.hidden = true; video.hidden = false; video.play(); video.focus(); } });
  box.append(button, video);
}

/** Nothing goes to Sign-Speak before this box is ticked: not the camera, not typed words, not the sample signer. */
const AGREE = "Please agree to Sign-Speak's user agreement and privacy policy first.";

/** One press: a sample signer fills in a whole letter by itself, through the live reading. */
const DEMO = { ...LETTERS[0], questions: LETTERS[0].questions.filter((q) => !q.optional) };
const demoReady = mock || DEMO.questions.every((q) => clips.sample[`${DEMO.id}-${q.id}`]);
$('demo').hidden = !demoReady;
$('demo-go').onclick = () => {
  const agreed = $('demo-agree').checked;
  $('demo-error').textContent = agreed ? '' : AGREE;
  $('demo-agree').setAttribute('aria-invalid', String(!agreed));
  if (!agreed) return $('demo-agree').focus();
  Object.assign(app, { letter: DEMO, answers: {}, blobs: {}, reply: null, rights: false, auto: true, typed: { name: 'Maya Ortiz', to: 'Lakeside Community College', identity: 'Deaf' } });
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
      left ? setup(l) : done();
    };
  }
}

function save() {
  if (app.mode === 'sample') return; // a demo must not replace somebody's own letter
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
  // Typed words go to Sign-Speak too, so that the avatar can sign them.
  if (!$('agree').checked) return stop(AGREE, $('agree'));
  app.letter = letter;
  app.teach = $('teach').checked;
  begin(mode);
});

/* ---------- the call ---------- */

/** Errors that will not clear in the next minutes. After any other one, the next step tries again. */
const LASTING = ['daily_limit', 'insufficient_credits', 'account_suspended', 'quota_exceeded'];

async function ticket() {
  const res = await fetch('/api/call', { method: 'POST' });
  const body = await res.json().catch(() => ({}));
  if (res.ok) return body;
  app.refused = LASTING.includes(body.error?.code);
  throw new Error(body.error?.message ?? 'I could not connect.');
}

function line(/** @type {string} */ state, /** @type {string} */ text) {
  $('line').dataset.state = state;
  $('line-text').textContent = text;
}

const isLive = () => app.call?.state === 'live';
const inView = (/** @type {string} */ view) => document.body.dataset.view === view;

/** Opens a call, unless there is one. Resolves true when signing can be read live. */
function connect() {
  if (isLive()) return Promise.resolve(true);
  if (app.connecting) return app.connecting;
  if (app.refused || !app.stream) return Promise.resolve(false);
  let lived = false;
  const call = (app.call = new Call(ticket));
  const on = (/** @type {string} */ name, /** @type {(detail: any) => void} */ act) => call.addEventListener(name, (/** @type {any} */ e) => { if (call === app.call) act(e.detail); });
  app.signing = false;
  on('status', ({ state, place, reason }) => {
    if (state === 'connecting') line(state, 'Connecting');
    if (state === 'waiting') line(state, place ? `In line: number ${place}` : 'In line');
    if (state === 'live') {
      lived = true;
      app.trouble = '';
      line(state, 'Live');
      // The call may come late. What is on screen can now offer more.
      if (app.phase === 'listen' && app.mode === 'camera') invite();
      if (app.phase === 'confirm') confirm();
    }
    if (state === 'closed') {
      app.signing = false;
      line('closed', 'Not connected');
      if (lived && reason !== 'bye') dropped();
    }
  });
  on('avatar', (stream) => { for (const v of [$('live-avatar'), $('done-avatar')]) { v.srcObject = stream; v.play().catch(() => {}); } });
  on('activity', ({ signing }) => onActivity(signing));
  on('interim', ({ text }) => { if (app.phase === 'signing') pencil(text); });
  on('final', onFinal);
  on('problem', ({ code }) => { if (app.phase === 'signing' || app.phase === 'reading') unread(code === 'overloaded' ? 'The reading service is busy. Please sign it again, or type it.' : ''); });
  on('log', ({ way, event }) => log(way, event));
  app.connecting = call.open(app.stream.getVideoTracks()[0])
    .then(() => true, (/** @type {any} */ err) => {
      app.trouble = /^[A-Z].*\.$/.test(err.message) ? err.message : '';
      line('closed', 'Not connected');
      log('problem', { type: 'connection', text: err.message });
      return false;
    })
    .finally(() => { app.connecting = null; });
  restless();
  return app.connecting;
}

/** Waits a moment for the call, but never holds anybody up for it. */
function ready(ms = 6000) {
  const opening = connect();
  if (app.call?.state === 'waiting') return Promise.resolve(false);
  const inLine = new Promise((r) => app.call?.addEventListener('status', (/** @type {any} */ e) => e.detail.state === 'waiting' && r(false)));
  return Promise.race([opening, inLine, wait(ms).then(() => false)]);
}

/** The call was lost. Nothing else is: the clip and the answers are here, and a new call is on its way. */
function dropped() {
  if (!inView('work')) return;
  if (++app.drops > 3) { app.refused = true; app.trouble = 'The live line keeps dropping.'; }
  connect();
  if (app.phase === 'listen' && app.mode === 'camera') invite();
  if (app.phase === 'signing') $('keys').textContent = 'The live line dropped, but I am still recording. Press “I am done” when you are done.';
  if (app.phase === 'reading') fromClip();
  if (app.phase === 'confirm') confirm();
}

let idle = 0;
function restless(ms = IDLE_MS) {
  clearTimeout(idle);
  idle = window.setTimeout(() => (inView('work') && app.phase !== 'fix' ? pause() : app.call?.close()), ms);
}
addEventListener('pagehide', () => app.call?.close());

/** Nothing is watched, recorded or spent until they come back. */
function pause(text = 'Paused. Press Continue when you are ready.') {
  settle();
  app.auto = false;
  app.call?.close();
  dropTape();
  if (app.mode === 'camera') app.stream?.getTracks().forEach((/** @type {MediaStreamTrack} */ t) => t.stop());
  setPhase('paused', {
    cue: text, caption: current()?.ask, look: 'avatar',
    actions: [{ label: 'Continue', icon: 'go', look: 'flagged', on: goOn, key: ' ' }, ...(current() ? [{ label: 'Type it instead', icon: 'type', on: typeIt }] : [])],
  });
}

async function goOn() {
  if (!(await film())) return cue('I cannot open your camera. Allow the camera for this page, or type.');
  const q = current();
  if (!q) return finish();
  const a = app.answers[q.id];
  a?.text && !a.locked ? check() : listen();
}

/* ---------- the conversation ---------- */

/** Opens the camera, or opens it again after a pause. */
async function film() {
  if (app.mode !== 'camera' || app.stream?.getVideoTracks()[0]?.readyState === 'live') return true;
  try { app.stream = await openCamera(); } catch { return false; }
  const [track] = app.stream.getVideoTracks();
  track.addEventListener('ended', () => {
    // While someone types, nothing on screen may change. listen() opens the camera again.
    if (inView('work') && app.phase !== 'fix' && app.stream?.getVideoTracks()[0] === track) pause('Your camera stopped. Press Continue to turn it on again.');
  });
  $('me').srcObject = app.stream;
  if (isLive()) await app.call.look(track);
  return true;
}

function letGo() {
  app.call?.close();
  dropTape();
  app.stream?.getTracks().forEach((/** @type {MediaStreamTrack} */ t) => t.stop());
  app.sample?.stop();
  Object.assign(app, { stream: null, sample: null });
  line('idle', '');
}

async function begin(/** @type {string} */ mode) {
  letGo();
  Object.assign(app, { mode, drops: 0, refused: false, auto: mode === 'sample' });
  $('stage').dataset.mode = mode;
  $('me-who').textContent = mode === 'sample' ? 'Sample signer (AI avatar)' : 'You';
  if (mode === 'sample') {
    app.sample = new SampleSigner(clips.sample.yes?.src ?? '');
    app.sample.rest().catch(() => {});
    app.stream = app.sample.stream;
  } else if (mode === 'type') app.stream = blankStream();
  else if (!(await film())) {
    if (!inView('setup')) setup(app.letter);
    $('setup-error').textContent = 'I cannot open your camera. Allow the camera for this page, or choose the sample signer, or type.';
    return;
  }
  $('me').srcObject = app.stream;
  app.at = Math.max(0, app.letter.questions.findIndex(isOpen));
  show('work');
  ask();
}

const current = () => app.letter.questions[app.at];
const isOpen = (/** @type {any} */ q) => !app.answers[q.id]?.locked && !app.answers[q.id]?.skipped;
const kbd = (/** @type {string} */ key) => el('kbd', {}, key);

function cue(/** @type {string} */ text) { $('cue').textContent = text; }

/**
 * Everything on the stage changes here, together.
 * @param {string} phase
 * @param {{ cue: string, caption?: string, english?: boolean, look?: 'avatar' | 'me', actions?: any[], keys?: (Node | string)[] }} s
 */
function setPhase(phase, s) {
  // Someone who moves by keyboard or switch must not lose their place when the buttons change.
  const held = /** @type {HTMLElement | null} */ (document.activeElement?.closest('#actions button, #second button, #fixer textarea'));
  const label = held?.textContent;
  app.phase = phase;
  restless();
  const stage = $('stage');
  stage.dataset.phase = phase;
  stage.dataset.look = s.look ?? stage.dataset.look;
  $('ask-clip').pause();
  cue(s.cue);
  $('caption').textContent = s.caption ?? '';
  $('caption').classList.toggle('english', Boolean(s.english));
  $('fixer').hidden = phase !== 'fix';
  $('second').hidden = phase !== 'choose';
  if (phase !== 'check' && phase !== 'confirm') $('chips').replaceChildren();
  const given = app.mode === 'sample' && ['check', 'confirm', 'choose'].includes(phase) ? script() : '';
  $('script').hidden = !given;
  $('script').textContent = `The sample signer was given this to sign: “${given}”`;
  $('keys').replaceChildren(...(s.keys ?? []));
  $('actions').replaceChildren(...(s.actions ?? []).map((a) => el('button', {
    type: 'button', className: `big ${a.look ?? ''}`, html: `${a.icon ? icon(a.icon) : ''}<span>${a.label}</span>`, data: { key: a.key ?? '' },
    onclick: () => { if (a.manual) app.auto = false; a.on(); },
  })));
  if (held && (!held.isConnected || held.closest('[hidden]'))) ([...$('actions').children].find((b) => b.textContent === label) ?? $('cue')).focus({ preventScroll: true });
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

/** Some moments are explained in ASL too, the first time they come up. The buttons already work. */
async function explain(/** @type {string} */ name) {
  if (!clips.ui[name] || app.told.has(name)) return;
  app.told.add(name);
  await present('', clips.ui[name]);
}

/** The live avatar signs the text. Resolves true when all of it was signed. */
async function signLive(/** @type {string} */ text, /** @type {((sentence: string) => void) | undefined} */ tell = undefined) {
  if (!isLive()) return false;
  $('ask-clip').pause();
  $('ask-clip').hidden = true;
  $('live-avatar').hidden = false;
  $('live-avatar').play().catch(() => {});
  return app.call.sign(text, tell);
}

/** Nothing that was started for an earlier step may run into the next one. */
function settle() {
  clearTimeout(quiet);
  clearTimeout(early);
  if (app.call?.reading) app.call.stop();
  app.call?.hush?.();
  return ++app.turn;
}

function dropTape() {
  app.tape?.done().catch(() => {});
  app.tape = null;
}

/** People may start to sign before it is their turn, so the recording is already on. */
function record() {
  if (app.mode === 'type' || app.tape) return;
  try { app.tape = new Tape(app.stream); } catch { /* old browser: no recording, but live reading works */ }
}

async function ask() {
  const q = current();
  if (!q) return finish();
  if (app.answers[q.id]?.second) return check(); // it was read in two ways after the yes
  const turn = settle();
  app.tries = app.takes = 0;
  if (isLive() && performance.now() - app.call.since > CALL_AGE_MS) app.call.close();
  connect();
  record();
  drawPaper();
  const kept = app.kept?.q === q.id ? app.kept.a : null;
  setPhase('ask', {
    cue: `Question ${app.at + 1} of ${app.letter.questions.length}`, caption: q.ask, look: 'avatar',
    actions: [
      { label: 'I am ready to answer', icon: 'go', look: 'flagged', on: () => listen() },
      ...(kept ? [{ label: 'Keep what I had', icon: 'yes', on: () => { app.answers[q.id] = kept; lock(); } }] : []),
    ],
  });
  const clip = clips.ask[`${app.letter.id}-${q.id}`];
  if (!clip) await ready();
  if (turn !== app.turn) return;
  await present(q.ask, clip);
  if (turn === app.turn) listen();
}

const typeIt = () => fix(true);
const others = () => [
  { label: 'See the question again', icon: 'eye', on: ask },
  { label: 'Type it instead', icon: 'type', on: typeIt, manual: true },
  ...(current().optional ? [{ label: 'Skip this one', on: skip }] : []),
];

async function listen(/** @type {string} */ note = '') {
  const turn = settle();
  const q = current();
  if (app.mode === 'type') return typeIt();
  if (!(await film())) return pause('I cannot open your camera. Allow it for this page and press Continue, or type.');
  if (turn !== app.turn) return;
  app.note = note;
  pencil('');
  if (!isLive()) {
    if (app.connecting && app.call.state !== 'waiting') setPhase('wait', { cue: note || 'Connecting. This takes a few seconds.', caption: q.ask, look: 'me', actions: others() });
    await ready();
    if (turn !== app.turn) return;
  }
  record();
  if (app.mode === 'sample') {
    if (++app.takes > 3) return pause('I could not read the sample signer three times. You can type this answer, or try once more.');
    setPhase('listen', { cue: note || 'The sample signer answers.', caption: q.ask, look: 'me', actions: [{ label: 'Type it instead', icon: 'type', on: typeIt, manual: true }] });
    await wait(500);
    if (turn === app.turn) sampleSigns();
    return;
  }
  invite();
  // They are already signing. The live line and the recording both reach back a little.
  if (app.signing && isLive()) startReading(60);
}

/** "Your turn." How to start depends on the line. */
function invite() {
  const live = isLive();
  const why = app.call?.state === 'waiting' ? 'All live lines are busy, so you are in line.' : app.trouble || 'The live line is not connected.';
  setPhase('listen', {
    cue: app.note || 'Your turn. Sign your answer.', caption: current().ask, look: 'me',
    actions: [{ label: live ? 'Start reading now' : 'Start', icon: 'go', look: 'flagged', on: () => startReading(), key: ' ' }, ...others()],
    keys: live
      ? ['Just start signing. Reading starts and stops by itself. Or press ', kbd('Space'), '.']
      : [`${why} You can still sign: press `, kbd('Space'), ' to start and to stop, and I will read the recording.'],
  });
}

function startReading(preroll = 0) {
  if (app.phase !== 'listen') return;
  app.tape?.hold(performance.now() - 300 - (preroll * 1000) / 30);
  if (isLive()) app.call.read(`answer:${app.turn}`, preroll);
  setPhase('signing', {
    cue: 'Reading your signing', caption: current().ask, look: 'me', keys: ['Take your time. A short pause is fine.'],
    actions: [{ label: 'I am done', icon: 'stop', look: 'flagged', on: () => stopReading(), key: ' ' }, ...(app.mode === 'camera' ? [{ label: 'Start over', icon: 'again', on: () => listen() }] : [])],
  });
}

let quiet = 0;
let early = 0;
function onActivity(/** @type {boolean} */ signing) {
  app.signing = signing;
  if (app.mode !== 'camera' || !inView('work')) return;
  restless();
  clearTimeout(quiet);
  clearTimeout(early);
  if (signing) {
    if (app.phase === 'listen') startReading(20);
    // Fluent signers often answer before the question is over. Then the avatar stops and watches, as a person would.
    else if (app.phase === 'ask') early = window.setTimeout(() => app.phase === 'ask' && listen(), 900);
    else if (app.phase === 'confirm') hearReply(12);
  } else if (app.phase === 'signing') quiet = window.setTimeout(() => stopReading(), PAUSE_MS);
  else if (app.phase === 'confirm' && app.call.reading) quiet = window.setTimeout(() => app.call.stop(), 700);
}

/** `ended` means that Sign-Speak stopped first and its result is already here. */
function stopReading(ended = false) {
  if (app.phase !== 'signing') return;
  const live = ended || (isLive() && app.call.stop());
  app.clip = app.tape;
  app.tape = null;
  app.film = app.clip?.done().catch(() => null);
  setPhase('reading', { cue: 'Writing it in English', caption: current().ask, look: 'me', actions: others() });
  if (!live) fromClip();
}

/** No live result: the recording goes to the larger model instead. */
async function fromClip() {
  const { turn } = app;
  if (app.sent === turn) return; // it is already on its way
  app.sent = turn;
  const blob = await app.film;
  const read = blob ? await readClip(blob, current(), () => turn === app.turn) : null;
  if (turn !== app.turn) return;
  read?.text.trim() ? gotAnswer(read.text, read.segments, true) : unread(read?.message);
}

function onFinal(/** @type {any} */ f) {
  // A result for a question that is already closed is only worth logging.
  if (f.tag === `reply:${app.turn}` && app.phase === 'confirm') return heardReply(f.text);
  if (f.tag !== `answer:${app.turn}` || !['signing', 'reading'].includes(app.phase)) return;
  if (app.phase === 'signing') stopReading(true);
  if (f.text.trim()) return gotAnswer(f.text, f.segments);
  cue('Reading it a second time');
  fromClip();
}

async function unread(/** @type {string} */ why = '') {
  const note = why || 'I could not read that. That is my mistake, not yours. Please sign it again, or type it.';
  if (!clips.ui.unread || app.told.has('unread')) return listen(note);
  const turn = settle();
  record();
  setPhase('ask', { cue: note, caption: current().ask, look: 'avatar', actions: [{ label: 'I am ready to answer', icon: 'go', look: 'flagged', on: () => listen(note) }, ...others()] });
  await explain('unread');
  if (turn === app.turn) listen(note);
}

function gotAnswer(/** @type {string} */ text, /** @type {any[]} */ segments = [], careful = false) {
  const q = current();
  const a = (app.answers[q.id] = { text: tidy(text), locked: false, how: 'signed', segment: segments[0]?.id });
  const { from, whole } = app.clip ?? {};
  const job = Promise.resolve(app.film).then((blob) => {
    if (!blob) return;
    if (app.blobs[q.id]) URL.revokeObjectURL(app.blobs[q.id].url);
    app.blobs[q.id] = { url: URL.createObjectURL(blob), from };
    if (!careful && whole) return secondReading(blob, q, a); // half a clip would only disagree
  }).catch(() => {}).finally(() => app.pending.delete(job));
  app.pending.add(job);
  check();
}

const choices = () => [
  { label: 'Yes, that is what I mean', icon: 'yes', look: 'go wide', on: lock, key: 'y' },
  { label: app.mode === 'type' ? 'Type again' : 'Sign again', icon: 'again', on: again, key: 'n', manual: true },
  { label: 'Fix words', icon: 'fix', on: () => fix(false), key: 'e', manual: true },
];

/** The heart of it: the avatar signs the English that would go on the page. */
async function check() {
  const turn = settle();
  const q = current();
  const a = app.answers[q.id];
  dropTape();
  const why = notHere(a.text, true);
  if (why) {
    drawPaper();
    const help = why === 'an emergency' ? 'If you need help now, contact emergency services.' : 'Please ask a person or an interpreter for help with that.';
    return setPhase('refused', { cue: `This looks like it is about ${why}. I cannot help with that.`, caption: `${help} You can also change your answer.`, look: 'avatar', actions: choices().slice(1) });
  }
  if (a.second) return choose(q, a);
  drawPaper();
  // The yes comes after the signing. A yes to something nobody saw would mean nothing.
  setPhase('check', {
    cue: 'Watch the English in ASL', caption: a.text, english: true, look: 'avatar',
    actions: [{ label: 'Skip watching', icon: 'go', on: () => { settle(); confirm(); } }, ...choices().slice(1)],
  });
  details(a.text, q);
  for (let go = 0; go < 2; go++) {
    await ready();
    if (turn !== app.turn) return;
    const { call } = app;
    if (await signLive(a.text)) a.seen = true;
    if (turn !== app.turn) return;
    if (a.seen || call?.state === 'live' || app.refused) break; // only a lost line is worth a second try
  }
  a.second ? choose(q, a) : confirm();
}

function details(/** @type {string} */ text, /** @type {any} */ q) {
  const found = facts(text);
  const lack = missing(text, q.needs);
  $('chips').replaceChildren();
  if (found.length) $('chips').append('Look closely at:', ...found.map((f) => el('span', { className: 'chip' }, f.text.replace(/\.$/, ''))));
  if (lack) $('chips').append(el('span', {}, `I do not see ${lack}. You can fix the words or sign it again.`));
  return lack;
}

const question = (/** @type {any} */ a) => (a.seen ? 'Is this what you mean?'
  : isLive() ? 'You have not seen all of it in ASL. Watch it again, or read it. Is this what you mean?'
    : 'The signing avatar is not connected. Please read it. Is this what you mean?');

let soon = 0;
function confirm() {
  const q = current();
  const a = app.answers[q.id];
  const live = isLive();
  const sample = app.mode === 'sample';
  setPhase('confirm', {
    cue: question(a), caption: a.text, english: true, look: 'avatar',
    actions: [...choices(), { label: 'Watch again', icon: 'eye', on: check }, ...(sample ? [{ label: 'Let the sample signer go on', icon: 'go', look: 'flagged wide', on: () => { app.auto = true; app.tries = 0; sampleReplies(); } }] : [])],
    keys: app.mode === 'camera' && live ? ['You can also sign ', el('b', {}, 'YES'), ' or ', el('b', {}, 'NO'), '.'] : [],
  });
  const lack = details(a.text, q);
  if (sample) {
    clearTimeout(soon);
    const { turn } = app;
    if (app.auto) soon = window.setTimeout(() => app.auto && turn === app.turn && app.phase === 'confirm' && sampleReplies(), a.seen ? 1200 : 2600);
    return;
  }
  if (app.signing && live) return hearReply(45);
  explain(lack ? 'when' : 'confirm');
}

function hearReply(/** @type {number} */ preroll) {
  if (app.call.reading || !app.call.read(`reply:${app.turn}`, preroll)) return;
  cue('Reading your reply');
}

function heardReply(/** @type {string} */ text) {
  const said = reply(text);
  if (said === 'yes') return lock();
  if (said === 'no') return again();
  if (said === 'again') return check();
  cue(text.trim() ? `I read “${text.trim()}”. Please choose, or sign YES or NO.` : question(app.answers[current().id]));
  if (app.mode === 'sample' && app.auto) pressInstead();
}

function lock() {
  const q = current();
  const a = app.answers[q?.id];
  if (!a?.text) return;
  const turn = settle();
  a.locked = true;
  Object.assign(app, { fresh: q.id, kept: null });
  save();
  drawPaper();
  setPhase('locked', { cue: 'On the letter', caption: a.text, english: true });
  setTimeout(() => { if (turn === app.turn) goNext(); }, 950);
}

function goNext() {
  const next = app.letter.questions.findIndex((/** @type {any} */ x, /** @type {number} */ i) => i > app.at && isOpen(x));
  app.at = next === -1 ? app.letter.questions.length : next;
  ask();
}

function again() {
  delete app.answers[current().id];
  drawPaper();
  listen();
}

function skip() {
  app.answers[current().id] = { text: '', locked: false, skipped: true };
  app.kept = null;
  goNext();
}

function fix(/** @type {boolean} */ empty) {
  const turn = settle();
  dropTape();
  connect(); // so the avatar is ready to sign it back
  const q = current();
  const old = app.answers[q.id];
  setPhase('fix', {
    cue: empty ? 'Type your answer' : 'Fix the words', caption: q.ask, look: 'avatar',
    actions: [
      { label: 'Check it in ASL', icon: 'go', look: 'go', on: use },
      ...(app.mode === 'type' ? (q.optional ? [{ label: 'Skip this one', on: skip }] : []) : [{ label: 'Sign it instead', icon: 'again', on: again }]),
    ],
  });
  const box = $('fixer-text');
  box.value = empty ? (app.kept?.q === q.id ? app.kept.a.text : '') : old?.text ?? '';
  box.focus();
  function use() {
    if (turn !== app.turn) return;
    const text = tidy(box.value);
    if (!text) return box.focus();
    if (text === old?.text) return check();
    if (app.teach && old?.segment) {
      fetch('/api/feedback', { method: 'POST', body: JSON.stringify({ segment_id: old.segment, correction: text }) }).catch(() => {});
    }
    app.answers[q.id] = { text, locked: false, how: 'typed' };
    check();
  }
}

/* ---------- the sample signer ---------- */

const script = () => clips.sample[`${app.letter.id}-${current()?.id}`]?.text ?? '';

async function sampleSigns() {
  const { turn } = app;
  const clip = clips.sample[`${app.letter.id}-${current().id}`];
  startReading();
  clip ? await app.sample.play(clip.src).catch(() => {}) : await wait(2200);
  await wait(350);
  if (turn === app.turn) stopReading();
}

const isRight = () => !script() || compare(script(), app.answers[current().id].text).agree;

/** It checks the sign-back like anybody else: YES if it is right, NO if it is not. */
async function sampleReplies() {
  const { turn } = app;
  const right = isRight();
  if (!right && ++app.tries > 1) {
    app.auto = false;
    return cue('IRIS read this differently twice. You can fix the words, or let the sample signer go on.');
  }
  if (!isLive() || !app.call.read(`reply:${turn}`)) return pressInstead();
  $('stage').dataset.look = 'me';
  cue(`The sample signer signs ${right ? 'YES' : 'NO'}`);
  const clip = clips.sample[right ? 'yes' : 'no'];
  clip ? await app.sample.play(clip.src).catch(() => {}) : await wait(900);
  await wait(300);
  if (turn === app.turn) app.call.stop();
}

async function pressInstead() {
  const { turn } = app;
  await wait(1600);
  if (turn !== app.turn || !app.auto) return;
  cue(`The sample signer presses “${isRight() ? 'Yes' : 'Sign again'}”`);
  await wait(900);
  if (turn === app.turn) isRight() ? lock() : again();
}

/* ---------- a second pair of eyes ---------- */

/** Sends a clip to the larger model, with the question as a hint. */
async function readClip(/** @type {Blob} */ blob, /** @type {any} */ q, /** @type {() => boolean} */ still) {
  const send = async (/** @type {string} */ path, /** @type {RequestInit} */ init, /** @type {number} */ ms) => {
    const res = await fetch(path, { ...init, signal: AbortSignal.timeout(ms) });
    return { ok: res.ok, ...(await res.json()) };
  };
  const about = JSON.stringify({ letter: app.letter.id, q: q.id, ask: q.ask });
  const until = performance.now() + 60_000;
  let job = '';
  try {
    const up = await send('/api/read', { method: 'POST', headers: { 'content-type': blob.type }, body: blob }, 30_000);
    if (!up.ok) return { text: '', segments: [], message: up.error?.message };
    while (still() && performance.now() < until) {
      if (!job) {
        const started = await send(`/api/read/${up.file}`, { method: 'POST', body: about }, 10_000);
        if (!started.ok) return { text: '', segments: [], message: started.error?.message };
        job = started.job ?? '';
        if (!job) await wait(600); // Sign-Speak is still looking at the file
        continue;
      }
      await wait(1000);
      const t = await send(`/api/read/${job}?file=${up.file}`, {}, 10_000);
      if (t.status === 'completed') { log('second', { type: 'sign.translation.completed', ...t }); return t; }
      if (!t.ok || ['failed', 'canceled'].includes(t.status)) break;
    }
  } catch { /* offline or too slow. The first reading, or typing, is still there. */ }
  return null;
}

/**
 * A larger model reads the same clip and knows the question. If it disagrees,
 * the signer decides, even when the first reading already got a yes.
 */
async function secondReading(/** @type {Blob} */ blob, /** @type {any} */ q, /** @type {any} */ a) {
  const still = () => app.answers[q.id] === a && app.phase !== 'done';
  const second = await readClip(blob, q, still);
  if (!second?.text || !still() || compare(a.text, second.text).agree) return;
  a.second = tidy(second.text);
  if (a.locked) {
    a.locked = false;
    save();
    drawPaper(); // the line says "Look again", and the letter cannot be finished before that
  }
  if (current()?.id === q.id && ['check', 'confirm'].includes(app.phase)) check();
}

let watching = 0;
/** Until one is picked there is no "yes" on screen, so the wrong one cannot slip through. */
function choose(/** @type {any} */ q, /** @type {any} */ a) {
  const turn = settle();
  drawPaper();
  setPhase('choose', { cue: 'I read this in two ways. Which one did you mean?', look: 'avatar', actions: choices().slice(1) });
  const opened = performance.now();
  const pick = (/** @type {string} */ text) => {
    if (performance.now() - opened < 500) return; // a press meant for the button that was here before
    app.answers[q.id] = { ...a, text, second: '', seen: false };
    check();
  };
  // Two English sentences are hard to compare if English is the problem, so
  // each one can be watched in ASL. The words appear when their signing starts.
  const watch = async (/** @type {string} */ text) => {
    const mine = ++watching;
    const here = () => turn === app.turn && mine === watching;
    $('caption').textContent = '';
    const live = await ready();
    if (!here()) return;
    if (!live) { $('caption').textContent = 'The signing avatar is not connected right now.'; return; }
    signLive(text, () => { if (here()) $('caption').textContent = text; });
  };
  const option = (/** @type {string} */ text) => el('div', { className: 'option' },
    el('p', {}, text),
    el('button', { type: 'button', className: 'big', html: `${icon('eye')}<span>Watch</span>`, ariaLabel: `Watch in ASL: ${text}`, onclick: () => watch(text) }),
    el('button', { type: 'button', className: 'big flagged', ariaLabel: `I meant: ${text}`, onclick: () => pick(text) }, 'This one'));
  $('second').replaceChildren(option(a.text), option(a.second));
  explain('two');
}

/* ---------- the letter ---------- */

function pencil(/** @type {string} */ text) {
  const slot = document.querySelector('#paper .blank[data-state="current"] .answer');
  if (slot) slot.textContent = text;
}

/** Takes one answer back. The old words can still be kept. */
function change(/** @type {any} */ q) {
  app.kept = { q: q.id, a: { ...app.answers[q.id], second: '' } };
  delete app.answers[q.id];
  if (inView('work')) {
    app.at = app.letter.questions.indexOf(q);
    ask();
    $('stage').scrollIntoView({ block: 'start' });
  } else if (app.mode) begin(app.mode); // the terms were already accepted on this visit
  else setup(app.letter);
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
      const here = i === app.at;
      const state = a?.locked ? 'locked' : a?.text && (here || a.second) ? 'pencil' : here ? 'current' : 'empty';
      const box = el('div', { className: 'blank', data: { state } }, el('span', { className: 'label' }, q.label), el('span', { className: 'answer' }, a?.text ?? ''));
      if (a?.locked) {
        box.append(el('span', { className: `stamp${app.fresh === q.id ? ' fresh' : ''}${a.how === 'typed' ? ' typed' : ''}` }, a.seen ? 'Checked by me' : 'I said yes'),
          el('button', { type: 'button', className: 'edit', ariaLabel: `Change: ${q.label}`, onclick: () => change(q) }, 'Change'));
      } else if (here || a?.second) box.append(el('span', { className: 'flag', ariaHidden: 'true' }, a?.second ? 'Look again' : 'Sign here'));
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

/** The letter is done when nothing is open, and every second reading had its chance. */
async function finish() {
  const turn = settle();
  if (app.pending.size) {
    setPhase('wait', { cue: 'Reading your answers a second time', caption: 'This takes a few seconds.', look: 'avatar', actions: [{ label: 'Do not wait', icon: 'go', on: done }] });
    await Promise.race([Promise.allSettled([...app.pending]), wait(15_000)]);
    if (turn !== app.turn) return;
  }
  const left = app.letter.questions.findIndex((/** @type {any} */ q) => isOpen(q) && (!q.optional || app.answers[q.id]?.second));
  if (left < 0) return done();
  app.at = left;
  ask();
}

function done() {
  settle();
  letGo();
  app.phase = 'done';
  save();
  drawTheirs();
  const given = app.letter.questions.map((/** @type {any} */ q) => app.answers[q.id]).filter((/** @type {any} */ a) => a?.locked);
  $('done-lede').textContent = app.mode === 'sample' ? 'This one belongs to the sample signer. Yours works the same way.'
    : given.every((/** @type {any} */ a) => a.seen) ? 'You checked every answer. Now it can go.' : 'You said yes to every answer. Now it can go.';
  $('want-reply').checked = Boolean(app.reply);
  $('want-rights').checked = Boolean(app.rights);
  $('rights-row').hidden = !app.letter.rights;
  $('done-stage').hidden = true;
  const mine = app.letter.questions.filter((/** @type {any} */ q) => app.answers[q.id]?.locked && app.blobs[q.id] && app.answers[q.id].how === 'signed');
  $('mine').replaceChildren(...(mine.length ? [
    el('h2', {}, app.mode === 'sample' ? 'What the sample signer signed' : 'Your copy: what you signed'),
    el('ul', {}, ...mine.map((/** @type {any} */ q) => {
      const { url, from } = app.blobs[q.id];
      const v = el('video', { src: `${url}#t=${from.toFixed(1)}`, muted: true, playsInline: true, preload: 'metadata', title: 'Play', tabIndex: 0 });
      v.onclick = () => { /** @type {any} */ (v).currentTime = from; /** @type {any} */ (v).play(); };
      v.onkeydown = (/** @type {KeyboardEvent} */ e) => { if (e.key === 'Enter') /** @type {any} */ (v).onclick(); };
      return el('li', {}, v, el('p', {}, app.answers[q.id].text));
    })),
    el('p', { className: 'note' }, 'Sign Here does not keep these clips. They are in this browser tab and disappear when you close it.'),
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
    ...lines.map((l) => {
      if (l.kind !== 'answer') return el('p', { className: 'fixed line' }, l.text);
      const q = app.letter.questions.find((/** @type {any} */ x) => x.id === l.q);
      return el('div', { className: 'blank line', data: { state: 'locked' } }, el('span', { className: 'label' }, l.label ?? ''), el('span', { className: 'answer' }, l.text),
        el('button', { type: 'button', className: 'edit', ariaLabel: `Change: ${l.label}`, onclick: () => change(q) }, 'Change'));
    }),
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
  $('reply-error').textContent = '';
  if (!$('want-reply').checked) { app.reply = null; save(); drawTheirs(); return; }
  try {
    const res = await fetch('/api/letters', { method: 'POST', body: JSON.stringify({ form: app.letter.form, subject: app.letter.subject, from: app.typed.name }) });
    const made = await res.json();
    if (!res.ok) throw new Error();
    app.reply = made;
  } catch {
    $('want-reply').checked = false;
    app.reply = null;
    $('reply-error').textContent = 'I could not make a reply link right now. The letter works without it.';
  }
  save();
  drawTheirs();
  pollReplies();
};
$('again').onclick = () => { $('erase').hidden = false; $('again').hidden = true; $('erase-no').focus(); };
$('erase-no').onclick = () => { $('erase').hidden = true; $('again').hidden = false; $('again').focus(); };
$('erase-yes').onclick = () => { if (app.mode !== 'sample') try { localStorage.removeItem(SAVED); } catch {} location.href = '/'; };

let polling = 0;
async function pollReplies() {
  clearTimeout(polling);
  if (!app.reply || !inView('done')) return;
  try {
    if (!document.hidden) {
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
    }
  } catch { /* try again soon */ }
  polling = window.setTimeout(pollReplies, 12_000);
}

/** The whole letter, with the fixed sentences too: their name is under all of it. */
$('watch-letter').onclick = () => {
  const lines = toSign(theirLines());
  const rows = [...$('theirs').querySelectorAll('.line')];
  const plain = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  let at = 0;
  seeInAsl(lines.join(' '), (sentence) => {
    const i = sentence ? lines.findIndex((l, n) => n >= at && plain(l).includes(plain(sentence))) : -1;
    if (sentence && i < 0) return; // written another way: keep the last mark
    at = Math.max(at, i);
    rows.forEach((r, n) => r.classList.toggle('now', n === i));
  });
};

/** `tell` hears each sentence as it is signed, and '' at the end. */
async function seeInAsl(/** @type {string} */ text, /** @type {(sentence: string) => void} */ tell = () => {}) {
  const turn = settle();
  const say = (/** @type {string} */ words) => { $('done-caption').textContent = words; };
  $('done-stage').hidden = false;
  $('done-stage').scrollIntoView({ block: 'nearest' });
  say('Connecting to the signing avatar');
  app.stream ??= blankStream();
  const live = await ready(15_000);
  if (turn !== app.turn) return;
  const seen = live && await signLive(text, (sentence) => { say(sentence); tell(sentence); });
  tell('');
  if (turn !== app.turn) return;
  if (!seen) say('The signing avatar is not connected right now. Please try again in a minute.');
  restless(25_000);
}
$('done-stop').onclick = () => { settle(); $('done-stage').hidden = true; app.call?.close(); };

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
  const at = /** @type {HTMLElement} */ (e.target);
  if (e.key === 'Escape' && !$('log').hidden) return toggleLog(false);
  if (!inView('work') || e.repeat || e.metaKey || e.ctrlKey || e.altKey || /^(TEXTAREA|INPUT)$/.test(at.tagName)) return;
  if (e.key === ' ' && at.closest('button, a, video')) return; // Space belongs to what has the focus
  const button = [...$('actions').children].find((b) => b.dataset.key && b.dataset.key === e.key.toLowerCase());
  if (button) { e.preventDefault(); button.click(); }
});
