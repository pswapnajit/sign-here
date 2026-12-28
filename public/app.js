import { LETTERS, compose, plainText, toSign, openQuestions, customLetter, subjectOf, notHere, tidy, madeWith } from './lib/letters.js';
import { questionsFrom, TOO_LONG } from './lib/forms.js';
import { facts, missing, oddDay, reply, choice, compare, otherNumbers } from './lib/check.js';
import { SignCall } from './lib/signcall.js';
import { openCamera, blankStream, SampleSigner, Tape, filmAvatar } from './lib/camera.js';

const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const SAVED = 'sign-here:1';
/** People pause to think. This long without signing means the answer is over. */
const PAUSE_MS = 2000;
/** After this long with nothing happening: hang up, stop the camera, and say so. */
const IDLE_MS = 2.5 * 60_000;
/** The server ends a call after 10 minutes. Between two questions is a better moment for a new one. */
const CALL_AGE_MS = 7 * 60_000;
/** A press this soon after the buttons changed was meant for the button that was there before. */
const NEW_MS = 500;

// `?dev=mock` works only on this computer, for working on the layout without a key.
const mock = location.hostname === 'localhost' && new URLSearchParams(location.search).get('dev') === 'mock';
const Call = mock ? (await import('/dev/mockcall.js')).MockCall : SignCall;

/** @type {any} */
const app = {
  letter: null, typed: {}, at: 0, mode: '', phase: 'home', turn: 0,
  call: null, connecting: null, dialed: 0, place: 0, refused: false, trouble: '', drops: 0, signing: false,
  stream: null, filming: null, sample: null, tape: null, clip: null,
  /** Second readings still under way, and moments already explained in ASL. */
  pending: new Set(), told: new Set(),
  note: '', auto: false, replay: null, tries: 0, takes: 0, teach: false,
  ...blank(),
};
/**
 * What belongs to one letter. `kept`: answers they took back with "Change", until there is a new one.
 * `extras`: they chose what else goes on it. `signed`: their name is on it. `mine`: this is the letter saved in this browser.
 * `lost`: why it cannot be kept, although no other letter is in the way.
 */
function blank() {
  return { id: crypto.randomUUID(), answers: {}, blobs: {}, drafts: {}, kept: {}, mine: false, lost: '', reply: null, rights: false, how: false, extras: false, signed: false, watched: false, skipped: false, shown: new Set() };
}
/** @type {{ ask: Record<string, any>, ui: Record<string, any>, sample: Record<string, any> }} */
const clips = await fetch('/clips/manifest.json').then((r) => (r.ok ? r.json() : null)).catch(() => null) ?? { ask: {}, ui: {}, sample: {} };

const ICON = {
  yes: '<path d="M4 13l5 5L20 6"/>', again: '<path d="M20 11a8 8 0 1 0-2.3 6.3M20 4v7h-7"/>',
  fix: '<path d="M4 20l1-5L16 4l4 4L9 19z"/>', go: '<path d="M5 12h14M13 6l6 6-6 6"/>', eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>', slow: '<path d="M11 6l-7 6 7 6M20 6l-7 6 7 6"/>', type: '<path d="M4 7V5h16v2M12 5v14M9 19h6"/>',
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
  if (view !== 'home') tellKept();
  window.scrollTo(0, 0);
  const h = /** @type {HTMLElement | null} */ (document.querySelector(`#${view} h1`));
  if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); }
}

const cards = LETTERS.map((l) => el('button', { type: 'button', className: 'card', onclick: () => setup(l) },
  el('span', {}, el('b', {}, l.name), el('small', {}, l.card)), el('span', { className: 'flag', ariaHidden: 'true' }, 'Sign here')));
cards.push(el('button', { type: 'button', className: 'card plain', onclick: () => setup(null) },
  el('span', {}, el('b', {}, 'Use my own questions'), el('small', {}, 'Paste up to 8 questions from a form.'))));
$('cards').append(...cards);

if (clips.ui.intro) {
  $('intro').src = clips.ui.intro.src;
  $('intro-caption').textContent = clips.ui.intro.text;
} else $('intro-play').hidden = true;
$('intro-play').onclick = () => { $('intro-play').hidden = true; $('intro').controls = true; $('intro').play(); };

/** "Watch in ASL" for a part of the page that has a clip. */
function inAsl(/** @type {string} */ name) {
  const clip = clips.ui[name];
  if (!clip) return [];
  const video = /** @type {HTMLVideoElement} */ (el('video', { src: clip.src, muted: true, playsInline: true, controls: true, preload: 'none', hidden: true, ariaLabel: `In ASL: ${clip.text}` }));
  const button = el('button', { type: 'button', className: 'quiet asl', html: `${icon('eye')}<span>Watch in ASL</span>`, onclick: () => { button.hidden = true; video.hidden = false; video.play(); video.focus(); } });
  return [button, video];
}
for (const box of /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-asl]'))) {
  box.append(...inAsl(box.dataset.asl ?? ''));
  box.hidden = !box.children.length;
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
  Object.assign(app, blank(), { letter: DEMO, auto: true, typed: { name: 'Maya Ortiz', to: 'Lakeside Community College', identity: 'Deaf' } });
  begin('sample');
};

const parsed = (/** @type {() => string | null} */ text) => { try { return JSON.parse(text() ?? 'null'); } catch { return null; } };
const stored = () => parsed(() => localStorage.getItem(SAVED));
const letterOf = (/** @type {any} */ s) => (s?.typed?.name ? s.letterId === 'custom' ? customLetter(s.questions ?? [], s.dropped) : LETTERS.find((x) => x.id === s.letterId) : null);
/** The letter that this browser keeps. Another tab may change it, erase it or start another one, so nothing here is remembered. */
function offerResume() {
  const saved = stored();
  const letter = letterOf(saved);
  const button = $('resume');
  button.hidden = !letter;
  if (!letter) return;
  const left = openQuestions(letter, saved.answers).length;
  button.className = 'linkish';
  button.textContent = left ? `Continue my letter (${left} left)` : saved.signed ? 'Open my finished letter' : 'Continue my letter (only your name is left)';
  if (saved.reply) {
    repliesTo(saved.reply).then((replies) => {
      if (!replies.length || stored()?.reply?.id !== saved.reply.id) return;
      button.textContent = 'They answered. See it in ASL';
      button.className = 'big flagged';
    }, () => {});
  }
}
$('resume').onclick = () => {
  const now = stored();
  const letter = letterOf(now);
  if (!letter) return offerResume();
  const { id, typed, answers, reply, rights, how, extras, signed, watched } = now;
  Object.assign(app, blank(), { id, letter, typed, answers, reply, rights, how, extras, signed, watched, mine: true });
  signed && !openQuestions(letter, answers).length ? done() : setup(letter);
};
offerResume();
addEventListener('storage', (e) => {
  if (e.key && e.key !== SAVED) return;
  Object.assign(app, { mine: false, lost: '' }); // another tab wrote it, so what is kept is not the letter on this page
  if (hasAnswers() && !stored()) {
    // Whoever erases this letter in another tab wants it gone from this browser. If it was another letter, there is room for this one now.
    if (!e.oldValue || parsed(() => e.oldValue)?.id === app.id) app.lost = 'This letter was erased in another tab, so it is not kept.';
    else save();
  }
  tellKept();
  offerResume();
});

/** What the office wrote back. Only this browser has the key. */
async function repliesTo(/** @type {{ id: string, key: string }} */ { id, key }) {
  const res = await fetch(`/api/letters/${id}?key=${key}`);
  return /** @type {any[]} */ ((await res.json()).replies ?? []);
}

const settled = (/** @type {any} */ a) => (a && (a.locked || a.skipped) && !a.second ? a : null);
/** Their own letter is on this page, with something on it. */
const hasAnswers = () => app.mode !== 'sample' && Boolean(app.letter) && Object.values(app.answers).some(settled);
/** The letter that another tab has written since, if there is one. It may be a newer copy of this one. */
function rival() {
  const kept = app.mine ? null : stored();
  return Object.keys(kept?.answers ?? {}).length ? kept : null;
}
/** Why the letter on this page is not the one that this browser keeps, if that is so. */
function unkept() {
  if (app.mode === 'sample' || !app.letter) return '';
  const other = rival();
  if (!other) return app.lost;
  return other.id === app.id ? 'This letter is also open in another tab. The answers there are newer, so the ones here are not kept.' : 'There is another letter in another tab, and this browser keeps only one. This one is not kept.';
}
function tellKept() {
  const why = unkept();
  $('not-kept').textContent = why && `${why} ${app.signed ? 'Print or copy it' : 'Finish it'} before you leave this page.${app.reply ? ' An answer to your link can only be seen while this tab is open.' : ''}`;
}
/** What is not kept would be gone at once. The browser asks first, in its own words. */
addEventListener('beforeunload', (e) => { if (hasAnswers() && unkept()) e.preventDefault(); });

function save() {
  if (app.mode === 'sample') return; // a demo must not replace somebody's own letter
  if (rival()) return tellKept(); // and an old tab must not replace a newer letter
  const { id, letter, typed, reply, rights, how, extras, signed, watched } = app;
  // An answer that is only being changed stays as it was until there is a new one.
  const answers = Object.fromEntries(letter.questions.map((/** @type {any} */ q) => [q.id, settled(app.answers[q.id]) ?? settled(app.kept[q.id]?.a)]).filter((/** @type {any[]} */ [, a]) => a));
  const own = letter.id === 'custom' ? { questions: letter.questions, dropped: letter.dropped } : {};
  try {
    localStorage.setItem(SAVED, JSON.stringify({ id, letterId: letter.id, ...own, typed, answers, reply, rights, how, extras, signed, watched }));
    Object.assign(app, { mine: true, lost: '' });
  } catch { app.lost = 'This browser does not let me keep your letter.'; } // a private window, or a full disk. The letter still works.
  tellKept();
}

/* ---------- setup ---------- */

/** When they were last asked to press Start again, and whether they were told that another letter will be erased. */
let warned = -NEW_MS;
let erases = false;

function setup(/** @type {any} */ letter) {
  if (letter !== app.letter) Object.assign(app, blank());
  app.letter = letter;
  erases = false;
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
  if (!go) return;
  app.mode = '';
  settle(); // whoever goes back does not want a camera that is only now getting ready
  offerResume();
  show(/** @type {HTMLElement} */ (go).dataset.go ?? 'home');
});

/** What a pasted form becomes, before anything starts. */
$('own-text').oninput = () => {
  const { questions, orders, dropped } = questionsFrom($('own-text').value.slice(0, TOO_LONG));
  const n = questions.length;
  const list = (/** @type {string[]} */ lines) => lines.map((l) => `“${l.length > 60 ? `${l.slice(0, 57).trim()}…` : l}”`).join(', ');
  $('own-list').replaceChildren(...questions.map((q) => el('li', {}, q.ask)));
  $('own-note').textContent = $('own-text').value.length > TOO_LONG ? 'This is too long for me. Please paste only the form.' : n || orders.length ? [`${n || 'No'} question${n === 1 ? '' : 's'}.`, dropped.length && `These do not fit: ${list(dropped)}`, orders.length && `I leave this out: ${list(orders)}`].filter(Boolean).join(' ') : '';
};

$('setup-form').addEventListener('submit', (/** @type {SubmitEvent} */ e) => {
  e.preventDefault();
  if (performance.now() - warned < NEW_MS) return; // the second half of a double press has not read the warning
  const mode = /** @type {HTMLButtonElement} */ (e.submitter)?.value ?? 'camera';
  const stop = (/** @type {string} */ text, /** @type {HTMLElement | null} */ field = null) => {
    warned = performance.now();
    $('setup-error').textContent = text;
    field?.setAttribute('aria-invalid', 'true');
    field?.focus();
  };
  for (const x of $('setup-form').querySelectorAll('[aria-invalid]')) x.removeAttribute('aria-invalid');

  let letter = app.letter;
  if (!$('own').hidden) {
    const box = $('own-text');
    if (box.value.length > TOO_LONG) return stop('This is too long for me. Please paste only the form.', box);
    const { questions, refused: about, dropped, long } = questionsFrom(box.value);
    const refused = about ?? notHere(String(new FormData($('setup-form')).get('title') ?? ''));
    if (refused) return stop(`This looks like it is about ${refused}. Please ask a person or an interpreter for help with that.`, box);
    if (!questions.length) return stop(box.value.trim() ? 'I do not see a question here. Put each one on a line of its own, for example “Reason for absence”.' : 'Paste at least one question.', box);
    if (long.length) return stop(`This line is too long for one question: “${long[0].slice(0, 60).trim()}…” Please make it shorter, or put each question on a line of its own.`, box);
    // Nobody should send half a form without knowing it.
    if (dropped.length && box.dataset.known !== box.value) {
      box.dataset.known = box.value;
      return stop(`This form has ${questions.length + dropped.length} questions, and I can take ${questions.length} at a time. These would be left out: ${dropped.join('; ')}. Take some lines out, or press Start again to go on without them.`, box);
    }
    letter = customLetter(questions, dropped);
  }
  const form = new FormData($('setup-form'));
  for (const f of letter.typed) {
    app.typed[f.id] = String(form.get(f.id) ?? '').trim();
    if (f.required && !app.typed[f.id]) return stop(`Please fill in: ${f.label}`, $('setup-form').elements[f.id]);
  }
  // Typed words go to Sign-Speak too, so that the avatar can sign them.
  if (!$('agree').checked) return stop(AGREE, $('agree'));
  if (mode !== 'sample' && !app.mine && !erases && Object.keys(stored()?.answers ?? {}).length) {
    erases = true;
    return stop(stored().id === app.id ? 'This letter has newer answers in another tab. Starting here puts the older ones back. To keep the newer ones, press Back and open the letter again. To go on, press Start again.'
      : 'This browser keeps one letter. Starting this one erases the other, and any answer to it. To keep it, press Back and open it. To go on, press Start again.');
  }
  app.letter = letter;
  Object.assign(app, { mine: true, lost: '' }); // whatever was kept before, they have been told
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
  const [track] = app.stream.getVideoTracks();
  const call = (app.call = new Call(ticket));
  const on = (/** @type {string} */ name, /** @type {(detail: any) => void} */ act) => call.addEventListener(name, (/** @type {any} */ e) => { if (call === app.call) act(e.detail); });
  Object.assign(app, { signing: false, dialed: performance.now(), place: 0 });
  const inLine = () => {
    if (call !== app.call || !queued()) return;
    line('waiting', app.place > 1 ? `In line: number ${app.place}` : 'In line');
    if (app.phase === 'listen' && app.mode === 'camera') $('keys').replaceChildren(...howToStart());
  };
  on('status', ({ state, place, reason }) => {
    app.place = place ?? 0;
    if (state === 'connecting') line(state, 'Connecting');
    if (state === 'waiting') { inLine(); setTimeout(inLine, LINE_MS + 50); }
    if (state === 'live') {
      lived = true;
      app.trouble = '';
      line(state, 'Live');
      // The camera may have been off and on again since this call was placed.
      const camera = app.stream?.getVideoTracks()[0];
      if (camera && camera !== track) call.look(camera).catch(() => {});
      // The call may come late. What is on screen can now offer more.
      if (app.phase === 'listen' && app.mode === 'camera') invite();
      if (app.phase === 'confirm') confirm();
      if (app.phase === 'name') askName();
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
  on('problem', ({ code }) => {
    if (app.phase === 'signing' || app.phase === 'reading') unread(code === 'overloaded' ? 'The reading service is busy. Please sign it again, or type it.' : '');
    if (ANSWERS.includes(app.phase) && !call.reading) cue(question());
  });
  on('log', ({ way, event }) => log(way, event));
  app.connecting = call.open(track)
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

const LINE_MS = 6000;
/** Every call stands in line for a few seconds, also when nobody else does. Only a longer wait is worth a word. */
const queued = () => app.call?.state === 'waiting' && (app.place > 1 || performance.now() - app.dialed > LINE_MS);

/** Waits a moment for the call, but never holds anybody up for it. */
function ready(ms = LINE_MS) {
  const opening = connect();
  if (queued()) return Promise.resolve(false);
  const inLine = new Promise((r) => app.call?.addEventListener('status', () => queued() && r(false)));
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
  if (app.phase === 'name') askName();
}

let idle = 0;
function restless(ms = IDLE_MS) {
  clearTimeout(idle);
  idle = window.setTimeout(() => {
    if (inView('work') && !['fix', 'paused'].includes(app.phase)) return pause();
    // Whoever types may think for a long time. Their words stay, but the line and the camera do not.
    hangUp();
    if (inView('work')) darken();
  }, ms);
}
/** On purpose, so "Not connected" in red would be the wrong thing to say. */
function hangUp() {
  app.call?.close();
  line('idle', '');
}
function darken() {
  if (app.mode === 'camera') app.stream?.getTracks().forEach((/** @type {MediaStreamTrack} */ t) => t.stop());
}
addEventListener('pagehide', () => app.call?.close());

/** Nothing is watched, recorded or spent until they come back. */
function pause(text = 'Paused. Press Continue when you are ready.') {
  const { auto } = app;
  settle();
  app.auto = false;
  hangUp();
  dropTape();
  darken();
  setPhase('paused', {
    cue: text, caption: current()?.ask, look: 'avatar',
    actions: [{ label: 'Continue', icon: 'go', look: 'flagged', on: () => { app.auto = auto; goOn(); }, key: ' ' }, ...(current() ? [{ label: 'Type it instead', icon: 'type', on: typeIt }] : [])],
  });
  explain('paused');
}
$('hold').onclick = () => pause();

async function goOn() {
  const turn = settle();
  const seen = await film();
  if (turn !== app.turn) return;
  if (!seen) return cue('I cannot open your camera. Allow the camera for this page, or type.');
  const q = current();
  if (!q) return finish();
  app.takes = 0; // the sample signer gets its three tries again
  const a = app.answers[q.id];
  if (a?.locked) return goNext();
  a?.text ? check() : listen();
}

/* ---------- the conversation ---------- */

/** Opens the camera, or opens it again after a pause. */
async function film() {
  if (app.mode !== 'camera' || app.stream?.getVideoTracks()[0]?.readyState === 'live') return true;
  let stream;
  try { stream = await (app.filming ??= openCamera()); } catch { return false; } finally { app.filming = null; }
  // The browser may ask first, and in the meantime they may have chosen to type.
  if (app.mode !== 'camera') { stream.getTracks().forEach((/** @type {MediaStreamTrack} */ t) => t.stop()); return false; }
  if (app.stream === stream) return true;
  app.stream = stream;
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
  forgetReplay();
  Object.assign(app, { stream: null, sample: null });
  line('idle', '');
}

async function begin(/** @type {string} */ mode) {
  letGo();
  const turn = settle();
  Object.assign(app, { mode, drops: 0, refused: false, auto: mode === 'sample' });
  $('stage').dataset.mode = mode;
  nameMe();
  if (mode === 'sample') {
    app.sample = new SampleSigner(clips.sample.yes?.src ?? '');
    app.sample.rest().catch(() => {});
    app.stream = app.sample.stream;
  } else if (mode === 'type') app.stream = blankStream();
  else if (!(await film())) {
    if (turn !== app.turn) return;
    if (!inView('setup')) setup(app.letter);
    $('setup-error').textContent = 'I cannot open your camera. Allow the camera for this page, or choose the sample signer, or type.';
    return;
  }
  if (turn !== app.turn) return; // they pressed something else while the camera was opening
  $('me').srcObject = app.stream;
  const open = app.letter.questions.findIndex(isOpen);
  app.at = open < 0 ? app.letter.questions.length : open;
  show('work');
  ask();
}

const current = () => app.letter.questions[app.at];
const isOpen = (/** @type {any} */ q) => !app.answers[q.id]?.locked && !app.answers[q.id]?.skipped;
const kbd = (/** @type {string} */ key) => el('kbd', {}, key);

function cue(/** @type {string} */ text) { $('cue').textContent = text; }

/** When the buttons last changed, and where the ones before them were. */
let began = -NEW_MS;
/** @type {{ label: string, key: string, box: DOMRect }[]} */
let gone = [];
/**
 * A finger may already be on its way when the buttons change. It counts if the
 * same button was there before, or one that does the same in this step, such as
 * "Start" and "Start reading now". A key (detail 0) does not aim at a place.
 */
const tooSoon = (/** @type {MouseEvent} */ e, label = '', key = '') => e.detail > 0 && performance.now() - began < NEW_MS
  && !gone.some(({ label: l, key: k, box }) => (l === label || (k && k === key)) && e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom);
const glide = () => /** @type {ScrollBehavior} */ (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/** On a small or zoomed screen the avatar may have been scrolled away, and now it is what they need to see. */
function avatarInView() {
  if (inView('work') && $('pane-avatar').parentElement.getBoundingClientRect().top < 0) $('stage').scrollIntoView({ block: 'start', behavior: glide() });
}

/**
 * Everything on the stage changes here, together.
 * @param {string} phase
 * @param {{ cue: string, caption?: string, english?: boolean, look?: 'avatar' | 'me', actions?: any[], keys?: (Node | string)[] }} s
 */
function setPhase(phase, s) {
  // Someone who moves by keyboard or switch must not lose their place when the buttons change.
  const held = /** @type {HTMLElement | null} */ (document.activeElement?.closest('#actions button, #second button, #fixer textarea, #extras input, #hold, #swap'));
  const label = held?.textContent;
  app.phase = phase;
  restless();
  const stage = $('stage');
  const next = stage.dataset.phase !== phase;
  const before = [...$('actions').children];
  if (next || before.map((b) => b.textContent).join() !== (s.actions ?? []).map((a) => a.label).join()) {
    began = performance.now();
    gone = before.map((b) => ({ label: b.textContent, key: next ? '' : b.dataset.key, box: b.getBoundingClientRect() }));
  }
  stage.dataset.phase = phase;
  stage.dataset.look = s.look ?? stage.dataset.look;
  $('ask-clip').pause();
  cue(s.cue);
  $('caption').textContent = s.caption ?? '';
  $('caption').classList.toggle('english', Boolean(s.english));
  $('live-words').textContent = '';
  $('hold').hidden = ['reading', 'paused', 'fix', 'change', 'refused'].includes(phase); // reading takes a moment, and stopping it would lose the answer
  $('fixer').hidden = phase !== 'fix';
  $('second').hidden = phase !== 'choose';
  $('extras').hidden = phase !== 'extras';
  if (!['check', 'confirm', 'choose'].includes(phase)) hideMine();
  if (phase !== 'check' && phase !== 'confirm') $('chips').replaceChildren();
  const given = app.mode === 'sample' && ['check', 'confirm', 'choose'].includes(phase) ? script() : '';
  $('script').hidden = !given;
  $('script').textContent = `The sample signer was given this to sign: “${given}”`;
  $('keys').replaceChildren(...(s.keys ?? []));
  // A button that goes on doing the same stays where it is, so a finger that is already down on it counts.
  const row = $('actions');
  const old = /** @type {HTMLElement[]} */ ([...row.children]);
  const buttons = (s.actions ?? []).map((a) => {
    const at = old.findIndex((b) => b.textContent === a.label || (!next && a.key && b.dataset.key === a.key));
    const [b] = at < 0 ? [el('button', { type: 'button' })] : old.splice(at, 1);
    if (b.textContent !== a.label) {
      b.innerHTML = a.icon ? icon(a.icon) : '';
      b.append(el('span', {}, a.label)); // it may come from a pasted form
    }
    Object.assign(b, {
      className: `big ${a.look ?? ''}`,
      onclick: (/** @type {MouseEvent} */ e) => {
        if (tooSoon(e, a.label, a.key)) return;
        if (a.manual) app.auto = false;
        a.on();
      },
    });
    b.dataset.key = a.key ?? '';
    return b;
  });
  for (const b of old) b.remove();
  buttons.forEach((b, i) => { if (row.children[i] !== b) row.insertBefore(b, row.children[i] ?? null); });
  if (held && (!held.isConnected || held.closest('[hidden]'))) ([...$('actions').children].find((b) => b.textContent === label) ?? $('cue')).focus({ preventScroll: true });
  if (next && ['ask', 'check', 'choose', 'rest', 'name'].includes(phase)) avatarInView(); // the same step drawn again must not pull anybody away from the letter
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
  if (!clips.ui[name] || app.told.has(name) || app.mode === 'sample') return;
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

/** The avatar signs it back. A line that was lost on the way is worth a second try. */
async function signBack(/** @type {number} */ turn, /** @type {string} */ text, /** @type {((sentence: string) => void) | undefined} */ tell = undefined) {
  for (let go = 0; go < 2; go++) {
    await film(); // it is off after a long time of typing
    if (turn !== app.turn) return false;
    await ready();
    if (turn !== app.turn) return false;
    const { call } = app;
    if (await signLive(text, tell)) return true;
    if (turn !== app.turn || call?.state === 'live' || app.refused) return false;
  }
  return false;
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
  if (app.tape?.held) dropTape(); // that one belongs to a try that is over
  if (app.mode === 'type' || app.tape) return;
  try { app.tape = new Tape(app.stream, isLive() && !app.signing); } catch { /* old browser: no recording, but live reading works */ }
}

async function ask() {
  const q = current();
  if (!q) return finish();
  const read = app.answers[q.id];
  if (read?.text && !read.locked) return check(); // read, but without a yes so far
  const turn = settle();
  app.tries = app.takes = 0;
  if (isLive() && performance.now() - app.call.since > CALL_AGE_MS) app.call.close();
  connect();
  record();
  drawPaper();
  setPhase('ask', {
    cue: `Question ${app.at + 1} of ${app.letter.questions.length}`, caption: q.ask, look: 'avatar',
    actions: [{ label: 'I am ready to answer', icon: 'go', look: 'flagged', on: () => listen() }, ...keepOld()],
  });
  const clip = clips.ask[`${app.letter.id}-${q.id}`];
  if (!clip) await ready();
  if (turn !== app.turn) return;
  await present(q.ask, clip);
  if (turn === app.turn) listen();
}

/** After "Change", the old answer is one press away until there is a new one. */
function keepOld() {
  const { id } = current();
  const had = app.kept[id];
  if (!had) return [];
  const on = () => {
    app.answers[id] = had.a;
    app.blobs[id] = had.clip;
    if (!had.a.second) return lock();
    had.a.locked = false; // a second reading has come in, so the old yes does not count
    save();
    check();
  };
  return [{ label: 'Keep what I had', icon: 'yes', on }];
}

const typeIt = () => fix(true);
const others = () => [
  ...keepOld(),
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
    if (app.connecting && !queued()) setPhase('wait', { cue: note || 'Connecting. This takes a few seconds.', caption: q.ask, look: 'me', actions: others() });
    await ready(app.mode === 'sample' ? 25_000 : LINE_MS); // the sample signer has time
    if (turn !== app.turn) return;
  }
  record();
  if (app.mode === 'sample') {
    if (++app.takes > 3) return pause('I could not read the sample signer three times. You can type this answer, or try once more.');
    setPhase('listen', { cue: note || (app.takes > 1 ? 'The sample signer answers again, slower.' : 'The sample signer answers.'), caption: q.ask, look: 'me', actions: [{ label: 'Type it instead', icon: 'type', on: typeIt, manual: true }] });
    await wait(500);
    if (turn === app.turn) sampleSigns();
    return;
  }
  invite();
  // They are already signing. The live line and the recording both reach back a little.
  if (app.signing && isLive()) startReading(60);
}

/** What starts the reading depends on the line. */
function howToStart() {
  if (isLive()) return ['Just start signing. Reading starts and stops by itself. Or press ', kbd('Space'), '.'];
  const why = queued() ? 'All live lines are busy, so you are in line.' : app.trouble || 'The live line is not connected.';
  return [`${why} You can still sign: press `, kbd('Space'), ' to start and to stop, and I will read the recording.'];
}

/** "Your turn." */
function invite() {
  const live = isLive();
  setPhase('listen', {
    cue: app.note || 'Your turn. Sign your answer.', caption: current().ask, look: 'me',
    actions: [{ label: live ? 'Start reading now' : 'Start', icon: 'go', look: 'flagged', on: () => startReading(), key: ' ' }, ...others()],
    keys: howToStart(),
  });
  if (!live) explain('busy');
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
/** Steps where a short signed reply counts. */
const ANSWERS = ['confirm', 'choose', 'name'];
function onActivity(/** @type {boolean} */ signing) {
  app.signing = signing;
  if (app.mode !== 'camera' || !inView('work')) return;
  restless();
  clearTimeout(quiet);
  clearTimeout(early);
  if (signing) {
    if (app.phase === 'listen') startReading(20);
    // Fluent signers often answer before the question is over. Then the question stops and it is their turn.
    else if (app.phase === 'ask') early = window.setTimeout(() => app.phase === 'ask' && listen(), 900);
    else if (ANSWERS.includes(app.phase)) hearReply(12);
  } else if (app.phase === 'signing') quiet = window.setTimeout(() => stopReading(), PAUSE_MS);
  else if (ANSWERS.includes(app.phase) && app.call.reading) {
    quiet = window.setTimeout(() => {
      app.call.stop();
      // Whoever signs NO may go straight on with the new answer. The recording has to begin after the NO.
      if (current()) { dropTape(); record(); }
    }, 700);
  }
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

/** No live result: the recording is read instead. */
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
  if (f.tag === `reply:${app.turn}` && ANSWERS.includes(app.phase)) return heardReply(f.text);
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
  delete app.drafts[q.id];
  const { from, whole } = app.clip ?? {};
  const job = Promise.resolve(app.film).then((blob) => {
    if (!blob) return;
    const last = app.blobs[q.id];
    if (last && last !== app.kept[q.id]?.clip) URL.revokeObjectURL(last.url);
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
    setPhase('refused', { cue: `This looks like it is about ${why}. I cannot help with that.`, caption: `${help} You can also change your answer.`, look: 'avatar', actions: choices().slice(1) });
    return explain('refused');
  }
  if (a.second) return choose(q, a);
  drawPaper();
  // The yes comes after the signing. A yes to something nobody saw would mean nothing.
  setPhase('check', {
    cue: 'Watch the English in ASL', caption: a.text, english: true, look: 'avatar',
    actions: [{ label: 'Skip watching', icon: 'go', on: () => { settle(); confirm(); } }, ...choices().slice(1)],
  });
  details(a.text, q);
  showMine(q, a);
  forgetReplay();
  /** @type {any} */
  let tape = null;
  const film = () => {
    const { srcObject } = $('live-avatar');
    if (tape?.stream === srcObject) return; // the next sentence of the same signing
    tape?.done().catch(() => {});
    try { tape = filmAvatar(srcObject); } catch { tape = null; }
  };
  const seen = await signBack(turn, a.text, film);
  if (seen) a.seen = true;
  if (turn !== app.turn || !seen) tape?.done().catch(() => {});
  // The last sign is still on its way to the screen, so the recording goes on for a moment.
  else if (tape) app.replay = { text: a.text, url: wait(600).then(() => tape.done()).then((/** @type {Blob} */ b) => URL.createObjectURL(b)).catch(() => '') };
  if (turn !== app.turn) return;
  a.second ? choose(q, a) : confirm();
}

function forgetReplay() {
  app.replay?.url.then(URL.revokeObjectURL);
  app.replay = null;
}

/** The avatar's last sign-back at about half the speed. It is a recording in this tab, so nothing is signed or sent again. */
async function slower() {
  const turn = settle();
  const url = await app.replay?.url;
  if (turn !== app.turn) return;
  if (!url) return check();
  cue(question('confirm'));
  $('stage').dataset.look = 'avatar';
  $('live-avatar').hidden = true;
  const file = $('ask-clip');
  file.hidden = false;
  file.src = url;
  file.playbackRate = 0.55;
  avatarInView();
  file.play().catch(() => {});
}

/** Their own recording runs beside the avatar, so they can compare ASL with ASL. */
async function showMine(/** @type {any} */ q, /** @type {any} */ a) {
  const { turn } = app;
  await Promise.resolve(app.film).catch(() => {}); // it is written a moment after the signing stops
  const mine = app.blobs[q.id];
  const v = $('mine-clip');
  if (turn !== app.turn || !['check', 'confirm', 'choose'].includes(app.phase) || a.how !== 'signed' || !mine) return;
  if (!v.hidden && v.dataset.url === mine.url) return; // it is already running
  Object.assign(v, { src: `${mine.url}#t=${mine.from.toFixed(1)}`, hidden: false, onended: () => { v.currentTime = mine.from; v.play().catch(() => {}); } });
  v.dataset.url = mine.url;
  v.play().catch(() => {});
  $('me').hidden = true;
  $('swap').hidden = false;
  $('me-who').textContent = app.mode === 'sample' ? 'Sample signer (AI), replay' : 'What you signed';
}

/** Back to the camera, for example when they start to sign a reply. */
function hideMine() {
  if ($('mine-clip').hidden) return;
  $('mine-clip').pause();
  $('mine-clip').hidden = $('swap').hidden = true;
  $('me').hidden = false;
  nameMe();
}
const nameMe = () => { $('me-who').textContent = app.mode === 'sample' ? 'Sample signer (AI avatar)' : 'You'; };
$('swap').onclick = () => { $('stage').dataset.look = $('stage').dataset.look === 'me' ? 'avatar' : 'me'; };

function details(/** @type {string} */ text, /** @type {any} */ q) {
  const found = facts(text, /\b(?:who|whose|name)\b/i.test(q.ask));
  const lack = missing(text, q.needs);
  const odd = oddDay(text);
  const people = [...new Map([...text.matchAll(/\b(?:he|she|him|her|his|hers)\b/gi)].map(([w]) => [w.toLowerCase(), w])).values()];
  const chips = [...found.map((f) => f.text.replace(/\.$/, '')), ...people];
  $('chips').replaceChildren();
  if (chips.length) $('chips').append('Look closely at:', ...chips.map((c) => el('span', { className: 'chip' }, c)));
  if (odd) $('chips').append(el('b', {}, `${odd} Is the day right?`));
  if (lack) $('chips').append(el('span', {}, `I do not see ${lack}. You can fix the words or sign it again.`));
  if (people.length) $('chips').append(el('span', {}, `ASL does not show “he” or “she”. English has to pick one.`));
  return odd ? 'day' : lack ? 'when' : people.length ? 'person' : '';
}

/** What each of these steps asks. */
const QUESTION = {
  confirm: () => (app.answers[current().id].seen ? 'Is this what you mean?'
    : isLive() ? 'You have not seen all of it in ASL. Watch it again, or read it. Is this what you mean?'
      : 'The signing avatar is not connected. Please read it. Is this what you mean?'),
  choose: () => 'I read this in two ways. Which is right?',
  name: () => (sawAll() ? 'Put your name on this letter?' : 'You have not seen all of the letter in ASL. Put your name on it?'),
};
/** What a signed reply does at each of them. */
const REPLY = {
  confirm: { yes: () => lock(), no: () => again(), again: () => check() },
  choose: { one: () => pick(0), two: () => pick(1), neither: () => again() },
  name: { yes: () => signIt(), no: () => changeWhat(), again: () => showLines(theirLines()) },
};
const question = (/** @type {string} */ step = app.phase) => /** @type {any} */ (QUESTION)[step]();
/** Words for the line under the buttons, when a signed reply would be read. */
const youCanSign = (/** @type {string[]} */ ...signs) => (app.mode === 'camera' && isLive()
  ? ['You can also sign ', ...signs.flatMap((s, i) => [...(i ? [i === signs.length - 1 ? ' or ' : ', '] : []), el('b', {}, s)]), '.'] : []);

function confirm() {
  const q = current();
  const a = app.answers[q.id];
  setPhase('confirm', {
    cue: question('confirm'), caption: a.text, english: true, look: 'avatar',
    actions: [
      ...choices(), { label: 'Watch again', icon: 'eye', on: check },
      ...(app.replay?.text === a.text ? [{ label: 'Slower', icon: 'slow', on: slower, manual: true }] : []), ...takeOver(),
    ],
    keys: youCanSign('YES', 'NO'),
  });
  const why = details(a.text, q);
  showMine(q, a);
  if (app.mode === 'sample') return letSampleReply(a.seen ? 1200 : 2600);
  if (app.signing && isLive()) return hearReply(45);
  explain(!a.seen && !isLive() ? 'offline' : why || 'confirm');
}

function hearReply(/** @type {number} */ preroll) {
  if (app.call.reading || !app.call.read(`reply:${app.turn}`, preroll)) return;
  hideMine(); // they want to see themselves while they sign
  cue('Reading your reply');
}

function heardReply(/** @type {string} */ text) {
  const { phase } = app;
  const said = phase === 'choose' ? choice(text) : reply(text);
  const act = said && /** @type {any} */ (REPLY)[phase][said];
  if (act) return act();
  cue(text.trim() ? `I read “${text.trim().replace(/\.$/, '')}”. Please choose, or sign ${phase === 'choose' ? 'NUMBER ONE or NUMBER TWO' : 'YES RIGHT or NO WRONG'}.` : question());
  if (app.mode === 'sample' && app.auto) pressInstead();
}

function lock() {
  const q = current();
  const a = app.answers[q?.id];
  if (!a?.text) return;
  const turn = settle();
  a.locked = true;
  app.fresh = q.id;
  delete app.kept[q.id];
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
  const old = app.answers[current().id]?.text ?? '';
  delete app.answers[current().id];
  delete app.drafts[current().id];
  drawPaper();
  listen(app.mode === 'camera' && /\d/.test(old) ? 'Your turn. I read numbers better when they are signed slowly.' : '');
}

function skip() {
  const { id } = current();
  app.answers[id] = { text: '', locked: false, skipped: true };
  delete app.kept[id];
  save();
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
      { label: 'Check it in ASL', icon: 'go', look: 'go', on: use }, ...keepOld(),
      ...(app.mode === 'type' ? (q.optional ? [{ label: 'Skip this one', on: skip }] : []) : [{ label: 'Sign it instead', icon: 'again', on: again }]),
    ],
  });
  const box = $('fixer-text');
  box.value = app.drafts[q.id] ?? (empty ? app.kept[q.id]?.a.text : old?.text) ?? '';
  box.oninput = () => { app.drafts[q.id] = box.value; }; // so it is still here after a look at another line
  box.focus();
  function use() {
    if (turn !== app.turn) return;
    const text = tidy(box.value);
    if (!text) return box.focus();
    delete app.drafts[q.id];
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
  // Like anybody who was not understood, it signs slower the next time.
  clip ? await app.sample.play(clip.src, app.takes > 1 ? 0.7 : 1).catch(() => {}) : await wait(2200);
  await wait(350);
  if (turn === app.turn) stopReading();
}

/** It knows what it signed, so it checks the English like anybody else: what does it sign now, and which button does the same? */
async function wish() {
  if (app.phase === 'name') return { sign: 'yes', press: signIt, button: 'Yes, put my name on it' };
  const [q, meant] = [current(), script()];
  const right = async (/** @type {string} */ text) => !meant || sameAnswer(q, meant, text);
  if (app.phase === 'choose') {
    const i = (await Promise.all(app.two.map(right))).indexOf(true);
    if (i >= 0) return { sign: ['one', 'two'][i], press: () => pick(i), button: 'This one' };
  } else if (await right(app.answers[q.id].text)) return { sign: 'yes', press: lock, button: 'Yes' };
  return { sign: 'no', press: again, button: 'Sign again' };
}

let soon = 0;
function letSampleReply(/** @type {number} */ ms) {
  clearTimeout(soon);
  const { turn, phase } = app;
  if (app.auto) soon = window.setTimeout(() => app.auto && turn === app.turn && phase === app.phase && sampleReplies(), ms);
}
/** For visitors who pressed something themselves and now want to watch again. */
const takeOver = () => (app.mode !== 'sample' ? []
  : [{ label: 'Let the sample signer go on', icon: 'go', look: 'flagged wide', on: () => { app.auto = true; app.tries = 0; sampleReplies(); } }]);

async function sampleReplies() {
  clearTimeout(soon); // the visitor may have asked for the next step just before it came by itself
  const { turn } = app;
  const { sign } = await wish();
  if (turn !== app.turn || !app.auto) return;
  if (sign === 'no' && ++app.tries > 2) return sampleTypes();
  const clip = clips.sample[sign];
  if (!isLive() || !(clip || mock) || !app.call.read(`reply:${turn}`)) return pressInstead();
  hideMine();
  $('stage').dataset.look = 'me';
  cue(`The sample signer signs ${clip?.text.replace(/\.$/, '').toUpperCase() ?? sign.toUpperCase()}`);
  clip ? await app.sample.play(clip.src).catch(() => {}) : await wait(900);
  await wait(300);
  if (turn === app.turn) app.call.stop();
}

/** Two tries were not enough, so it does what a person can do: it types the words, and the avatar signs those back. */
async function sampleTypes() {
  const words = script();
  fix(false);
  const { turn } = app;
  cue('IRIS read this wrong again. The sample signer types it instead.');
  const box = $('fixer-text');
  for (let i = 1; i <= words.length && turn === app.turn; i++) { box.value = words.slice(0, i); await wait(35); }
  await wait(1200);
  if (turn !== app.turn || !app.auto || !words) return;
  box.oninput?.();
  [...$('actions').children].find((b) => b.textContent.includes('Check it in ASL'))?.click();
}

async function pressInstead() {
  const { turn } = app;
  await wait(1600);
  if (turn !== app.turn || !app.auto) return;
  const { press, button } = await wish();
  if (turn !== app.turn || !app.auto) return;
  cue(`The sample signer presses “${button}”`);
  await wait(900);
  if (turn === app.turn && app.auto) press();
}

/* ---------- a second pair of eyes ---------- */

/** Has a recorded clip read, with the question as a hint. */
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

/** @type {Map<string, Promise<boolean>>} */
const compared = new Map();
/**
 * Do two readings of one answer say the same? A language model on our server
 * knows that best. It only says yes or no, and never writes a word. If it cannot
 * be asked, the rules in check.js decide, and they rather ask once too often.
 */
function sameAnswer(/** @type {any} */ q, /** @type {string} */ a, /** @type {string} */ b) {
  if (tidy(a).toLowerCase() === tidy(b).toLowerCase()) return Promise.resolve(true);
  if (otherNumbers(a, b)) {
    log('second', { type: 'comparison.completed', text: `“${a}” and “${b}”: not the same number`, model: 'rules' });
    return Promise.resolve(false);
  }
  const body = JSON.stringify({ ask: q.ask, a, b });
  const told = compared.get(body) ?? fetch('/api/same', { method: 'POST', body, signal: AbortSignal.timeout(6000) })
    .then((r) => r.json()).then(({ same }) => same, () => null)
    .then((same) => {
      const sure = typeof same === 'boolean';
      const agree = sure ? same : compare(a, b).agree;
      log('second', { type: 'comparison.completed', text: `“${a}” and “${b}”: ${agree ? 'the same' : 'not the same'}`, model: sure ? 'language model' : 'rules' });
      return agree;
    });
  compared.set(body, told);
  return told;
}

/**
 * The clip is read a second time, and this reading knows the question. If it disagrees,
 * the signer decides, even when the first reading already got a yes.
 */
async function secondReading(/** @type {Blob} */ blob, /** @type {any} */ q, /** @type {any} */ a) {
  const taken = () => app.kept[q.id]?.a === a; // taken back for now, but they may keep it after all
  const still = () => (app.answers[q.id] === a || taken()) && app.phase !== 'done';
  const second = await readClip(blob, q, still);
  if (!second?.text || !still() || await sameAnswer(q, a.text, second.text) || !still()) return;
  a.second = tidy(second.text);
  if (taken()) return;
  if (a.locked) {
    a.locked = false;
    app.signed = false; // their name said yes to other words
    save();
    drawPaper(); // the line says "Look again", and the letter cannot be finished before that
  }
  if (current()?.id === q.id && ['check', 'confirm'].includes(app.phase)) check();
}

/** Until one is picked there is no "yes" on screen, so the wrong one cannot slip through. */
async function choose(/** @type {any} */ q, /** @type {any} */ a) {
  const turn = settle();
  drawPaper();
  app.two = [a.text, a.second];
  $('second').replaceChildren(...app.two.map((/** @type {string} */ text, /** @type {number} */ i) => el('div', { className: 'option' },
    el('b', { className: 'no' }, String(i + 1)), el('p', {}, text),
    el('button', { type: 'button', className: 'big', html: `${icon('eye')}<span>Watch</span>`, ariaLabel: `Watch ${i + 1} in ASL: ${text}`, onclick: () => watch(i) }),
    el('button', { type: 'button', className: 'big flagged', ariaLabel: `I meant ${i + 1}: ${text}`, onclick: (/** @type {MouseEvent} */ e) => { if (!tooSoon(e)) pick(i); } }, 'This one'))));
  setPhase('choose', { cue: question('choose'), look: 'avatar', actions: [...choices().slice(1), ...takeOver()], keys: youCanSign('NUMBER ONE', 'NUMBER TWO', 'NEITHER') });
  showMine(q, a);
  await explain('two');
  // Two English sentences are hard to compare if English is the problem, so the avatar signs one after the other.
  if (turn === app.turn && await watch(0)) { await wait(500); if (turn === app.turn) await watch(1); }
  if (turn === app.turn && app.mode === 'sample') letSampleReply(700);
}

let watching = 0;
/** Signs one of the two, and marks it. Resolves true if it was signed to the end. */
async function watch(/** @type {number} */ i) {
  const { turn, two } = app;
  const mine = ++watching;
  const here = () => turn === app.turn && mine === watching;
  const mark = (/** @type {number} */ at) => [...$('second').children].forEach((o, n) => o.classList.toggle('now', n === at));
  mark(-1);
  $('caption').textContent = '';
  avatarInView();
  const seen = await signBack(turn, two[i], () => { if (here()) { mark(i); $('caption').textContent = two[i]; } });
  if (!here()) return false;
  mark(-1);
  if (!seen && !isLive()) { $('caption').textContent = 'The signing avatar is not connected right now.'; return false; }
  $('caption').textContent = ''; // the last one signed is not the one that was picked
  return seen;
}

/** The one they meant is signed back once more, and it still needs a yes. So a misread ONE or TWO does no harm. */
function pick(/** @type {number} */ i) {
  const q = current();
  app.answers[q.id] = { ...app.answers[q.id], text: app.two[i], second: '', seen: false, locked: false };
  check();
}

/* ---------- the letter ---------- */

function pencil(/** @type {string} */ text) {
  const slot = document.querySelector('#paper .blank[data-state="current"] .answer');
  if (slot) slot.textContent = text;
  $('live-words').textContent = text; // on a small screen the letter is further down
}

/** Takes one answer back. The old words can still be kept. */
function change(/** @type {any} */ q) {
  const had = app.answers[q.id];
  if (had?.text) app.kept[q.id] = { a: had, clip: app.blobs[q.id] };
  delete app.answers[q.id];
  app.signed = false; // their name comes off until the next yes
  if (inView('work')) {
    app.at = app.letter.questions.indexOf(q);
    ask();
    $('stage').scrollIntoView({ block: 'start' });
  } else if (app.mode) begin(app.mode); // the terms were already accepted on this visit
  else setup(app.letter);
}

/** The working copy. At the step 'name' the only thing missing is the name. */
function drawPaper(step = '') {
  const { letter, typed, answers } = app;
  const skeleton = compose(letter, typed, Object.fromEntries(letter.questions.map((/** @type {any} */ q) => [q.id, { text: 'x', locked: true }])), added());
  $('paper').replaceChildren(
    el('div', { className: 'form-head' }, el('span', {}, `Form ${letter.form}`), el('span', {}, 'Copy 1: yours')),
    el('h2', {}, subjectOf(letter, typed)),
    ...skeleton.map((l) => {
      if (l.kind === 'fixed') return el('p', { className: 'fixed part' }, l.text);
      if (l.kind === 'name') {
        const name = el('div', { className: 'blank part name', data: { state: app.signed ? 'locked' : step === 'name' ? 'current' : 'empty' } }, el('span', { className: 'label' }, 'My name'), el('span', { className: 'answer' }, app.signed ? l.text : ''));
        if (app.signed) name.append(el('span', { className: `stamp${app.fresh === 'name' ? ' fresh' : ''}` }, 'Signed'));
        else if (step === 'name') name.append(el('span', { className: 'flag', ariaHidden: 'true' }, 'Sign here'));
        return name;
      }
      const i = letter.questions.findIndex((/** @type {any} */ q) => q.id === l.q);
      const q = letter.questions[i];
      const a = answers[q.id];
      const here = i === app.at;
      const state = a?.locked ? 'locked' : a?.text && (here || a.second) ? 'pencil' : here ? 'current' : 'empty';
      const box = el('div', { className: 'blank part', data: { state, q: q.id } }, el('span', { className: 'label' }, q.label), el('span', { className: 'answer' }, a?.text ?? ''));
      if (a?.locked) {
        box.append(el('span', { className: `stamp${app.fresh === q.id ? ' fresh' : ''}${a.how === 'typed' ? ' typed' : ''}` }, a.seen ? 'Checked by me' : 'I said yes'),
          el('button', { type: 'button', className: 'edit', ariaLabel: `Change: ${q.label}`, onclick: () => change(q) }, 'Change'));
      } else if (here || a?.second) box.append(el('span', { className: 'flag', ariaHidden: 'true' }, a?.second ? 'Look again' : 'Sign here'));
      return box;
    }),
  );
  keepInView($('paper').querySelector(app.fresh === 'name' ? '.name' : '[data-state="current"], [data-state="pencil"]'));
  app.fresh = null;
}

/** On a wide screen the letter scrolls beside the stage. On a small one it is below, and the stage matters more. */
function keepInView(/** @type {Element | null} */ row) {
  if (!row || !inView('work') || !matchMedia('(min-width: 961px)').matches) return;
  row.scrollIntoView({ block: 'nearest', behavior: glide() });
}

/** Marks the line that the avatar is on, sentence by sentence, and none at ''. */
function follow(/** @type {(Element | undefined)[]} */ rows, /** @type {string[]} */ lines) {
  const plain = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  let at = 0;
  return (/** @type {string} */ sentence) => {
    const i = sentence ? lines.findIndex((l, n) => n >= at && plain(l).includes(plain(sentence))) : -1;
    if (sentence && i < 0) return; // written another way: keep the last mark
    at = Math.max(at, i);
    rows.forEach((r, n) => r?.classList.toggle('now', n === i));
    if (i >= 0) keepInView(rows[i] ?? null);
  };
}

/* ---------- finished ---------- */

const REPLIES = {
  'SH-1': { booked: 'The interpreter is booked.', working: 'We are working on it.', question: 'We have a question.' },
  'SH-2': { booked: 'The repair is booked.', working: 'We are working on it.', question: 'We have a question.' },
  'SH-0': { booked: 'We have your answers.', working: 'We are working on it.', question: 'We have a question.' },
};

const given = () => app.letter.questions.map((/** @type {any} */ q) => app.answers[q.id]).filter((/** @type {any} */ a) => a?.locked && a.text);
/** Sentences that are only on the letter because they chose them. */
const added = () => ({ rights: app.rights, replyUrl: app.reply?.url, how: app.how ? madeWith(given()) : null });
const theirLines = () => compose(app.letter, app.typed, app.answers, added());

/** Sentences they did not write and that the avatar has not signed to them yet. */
const unseen = () => theirLines().filter((l) => l.kind === 'fixed' && l.text !== 'Thank you,' && !app.shown.has(l.text));
const sawAll = () => !unseen().length && given().every((/** @type {any} */ a) => a.seen);

/** The first line that still needs an answer, or -1. A second reading can open one again. */
const hole = () => app.letter.questions.findIndex((/** @type {any} */ q) => isOpen(q) && (!q.optional || app.answers[q.id]?.second));

/**
 * No question is left. What is missing now: the sentences they want to add,
 * the ones that were on the form all along, and at the very end their name.
 */
async function finish() {
  const open = hole();
  app.at = open < 0 ? app.letter.questions.length : open;
  if (open >= 0) return ask();
  if (app.signed) return done();
  dropTape();
  if (!app.extras) return offerExtras();
  if (unseen().length && !app.skipped) return showLines(unseen(), 'Now the sentences that were on the form');
  if (app.pending.size) {
    const turn = settle();
    drawPaper();
    const go = () => { app.pending.clear(); finish(); };
    setPhase('wait', { cue: 'Reading your answers a second time', caption: 'This takes a few seconds.', look: 'avatar', actions: [{ label: 'Do not wait', icon: 'go', on: go }] });
    await Promise.race([Promise.allSettled([...app.pending]), wait(15_000)]);
    return turn === app.turn ? go() : undefined;
  }
  askName();
}

/** Three sentences that only go on the letter if they want them there. This comes before the name, so nothing is added after it. */
function offerExtras() {
  settle();
  drawPaper();
  const go = async () => {
    const turn = settle();
    if (app.linking) cue('Making the reply link');
    while (app.linking) await app.linking;
    if (turn !== app.turn) return; // they went on to something else in the meantime
    Object.assign(app, { extras: true, skipped: false });
    save();
    finish();
  };
  setPhase('extras', { cue: 'Your answers are on the letter. Add anything else?', look: 'avatar', actions: [{ label: 'Go on', icon: 'go', look: 'flagged', on: go, key: ' ' }] });
  const how = madeWith(given());
  $('want-reply').checked = Boolean(app.reply);
  $('want-rights').checked = Boolean(app.rights);
  $('want-how').checked = Boolean(app.how && how);
  $('rights-row').hidden = !app.letter.rights;
  $('how-row').hidden = !how;
  $('how-text').textContent = how ?? '';
  $('reply-error').textContent = '';
  if (app.mode === 'sample' && app.auto) sampleExtras(go);
  else explain('extras');
}

async function sampleExtras(/** @type {() => void} */ go) {
  const { turn } = app;
  await wait(1500);
  if (turn !== app.turn || !app.auto) return;
  if (!$('want-reply').checked) $('want-reply').click(); // so that visitors can be the office at the end
  await Promise.all([app.linking, wait(1500)]);
  if (turn === app.turn) go();
}

/** The avatar signs these lines, and the letter shows where it is. */
async function showLines(/** @type {any[]} */ lines, cue = 'The whole letter in ASL') {
  const turn = settle();
  drawPaper();
  setPhase('rest', { cue, english: true, look: 'avatar', actions: [{ label: 'Skip watching', icon: 'go', on: () => { app.skipped = true; finish(); } }] });
  const rows = [...$('paper').querySelectorAll('.part')];
  const mark = follow(lines.map((l) => rows.find((r) => (l.kind === 'name' ? r.classList.contains('name') : l.q ? r.dataset.q === l.q : r.textContent === l.text))), toSign(lines));
  await explain('rest');
  if (turn !== app.turn) return;
  const seen = await signBack(turn, toSign(lines).join(' '), (sentence) => { restless(); $('caption').textContent = sentence; mark(sentence); });
  if (turn !== app.turn) return;
  mark('');
  if (seen) for (const l of lines) l.q ? app.answers[l.q].seen = true : app.shown.add(l.text);
  else app.skipped = true;
  finish();
}

/** Their name goes on last, and only with a yes. */
function askName() {
  settle();
  drawPaper('name');
  setPhase('name', {
    cue: question('name'), caption: app.typed.name, english: true, look: 'avatar',
    actions: [
      { label: 'Yes, put my name on it', icon: 'yes', look: 'go wide', on: signIt, key: 'y' },
      { label: 'Change something', icon: 'fix', on: changeWhat, key: 'n', manual: true },
      { label: 'Watch the whole letter', icon: 'eye', on: () => showLines(theirLines()), manual: true },
      ...takeOver(),
    ],
    keys: youCanSign('YES', 'NO'),
  });
  if (app.mode === 'sample') return letSampleReply(1500);
  if (app.signing && isLive()) return hearReply(45);
  explain('name');
}

function changeWhat() {
  settle();
  drawPaper();
  setPhase('change', {
    cue: 'What do you want to change?', look: 'avatar',
    actions: [
      ...app.letter.questions.map((/** @type {any} */ q) => ({ label: app.answers[q.id]?.locked ? q.label : `Add: ${q.label}`, icon: 'fix', on: () => change(q) })),
      { label: 'The extra sentences', icon: 'fix', on: () => { app.extras = false; finish(); } },
      { label: 'Nothing. Go back', on: askName },
    ],
  });
  explain('change');
}

function signIt() {
  if (hole() >= 0) return finish(); // a second reading came back in the meantime
  const turn = settle();
  Object.assign(app, { signed: true, watched: sawAll(), fresh: 'name' });
  save();
  drawPaper();
  setPhase('signed', { cue: 'Your name is on the letter', caption: app.typed.name, english: true, look: 'avatar' });
  setTimeout(() => { if (turn === app.turn) done(); }, 1700);
}

/** The office sees the name that the link was made with. Once a letter is finished, its name goes there, too. */
async function renameLink() {
  const { reply, typed: { name: from } } = app;
  if (!reply || reply.from === from || app.mode === 'sample') return;
  const res = await fetch(`/api/letters/${reply.id}`, { method: 'POST', body: JSON.stringify({ key: reply.key, from }) }).catch(() => null);
  if (!res?.ok || app.reply !== reply) return; // the next time this letter is opened, it tries again
  reply.from = from;
  if (app.mine) save();
}

function done() {
  if (!app.signed || hole() >= 0) return app.mode ? finish() : setup(app.letter);
  settle();
  letGo();
  app.phase = 'done';
  save();
  drawTheirs();
  const { questions, dropped } = app.letter;
  $('done-lede').textContent = [
    app.mode === 'sample' ? 'This one belongs to the sample signer. Yours works the same way.'
      : app.watched ? 'The avatar signed every sentence before your name went on. Now it can go.' : 'You said yes to every answer. Now it can go.',
    dropped?.length ? `It has ${questions.length} of the ${questions.length + dropped.length} questions on your form.` : '',
  ].filter(Boolean).join(' ');
  $('their-page').hidden = !app.reply;
  $('their-page').href = app.reply?.url ?? '';
  $('their-page').textContent = app.mode === 'sample' ? 'Be the office: answer this letter' : 'See the page where they answer';
  $('replies').hidden = true;
  app.replied = 0;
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
  renameLink();
  pollReplies();
}

function drawTheirs() {
  const lines = theirLines();
  $('theirs').replaceChildren(
    el('div', { className: 'form-head' }, el('span', {}, `Form ${app.letter.form}`), el('span', {}, 'Copy 2: theirs')),
    el('h2', {}, subjectOf(app.letter, app.typed)),
    ...lines.map((l) => {
      if (l.kind !== 'answer') return el('p', { className: `fixed part ${l.kind}` }, l.text);
      const q = app.letter.questions.find((/** @type {any} */ x) => x.id === l.q);
      return el('div', { className: 'blank part', data: { state: 'locked' } }, el('span', { className: 'label' }, l.label ?? ''), el('span', { className: 'answer' }, l.text),
        el('button', { type: 'button', className: 'edit', ariaLabel: `Change: ${l.label}`, onclick: () => change(q) }, 'Change'));
    }),
  );
  $('mail').href = `mailto:?subject=${encodeURIComponent(subjectOf(app.letter, app.typed))}&body=${encodeURIComponent(plainText(lines))}`;
}

$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(`${subjectOf(app.letter, app.typed)}\n\n${plainText(theirLines())}`);
    $('copy').textContent = 'Copied';
  } catch { $('copy').textContent = 'Select the letter and copy it'; }
  setTimeout(() => { $('copy').textContent = 'Copy the letter'; }, 2200);
};
$('print').onclick = () => print();
/** Anything else to change means that the name comes off, and goes on again at the end. */
$('more').onclick = () => {
  Object.assign(app, { signed: false, extras: false });
  tellKept();
  app.mode ? begin(app.mode) : setup(app.letter);
  app.auto = false; // now it is the visitor who decides
};

$('want-rights').onchange = () => { app.rights = $('want-rights').checked; save(); drawPaper(); };
$('want-how').onchange = () => { app.how = $('want-how').checked; save(); drawPaper(); };
$('want-reply').onchange = () => {
  const job = (app.linking = addLink().finally(() => { if (app.linking === job) app.linking = null; }));
};
async function addLink() {
  const from = app.typed.name;
  $('reply-error').textContent = '';
  app.reply = null;
  if ($('want-reply').checked) {
    try {
      const res = await fetch('/api/letters', { method: 'POST', signal: AbortSignal.timeout(8000), body: JSON.stringify({ form: app.letter.form, subject: subjectOf(app.letter, app.typed), from }) });
      if (!res.ok) throw new Error();
      const made = await res.json();
      if ($('want-reply').checked) app.reply = { ...made, from };
    } catch {
      $('want-reply').checked = false;
      $('reply-error').textContent = 'I could not make a reply link right now. The letter works without it.';
    }
  }
  save();
  drawPaper();
}
$('again').onclick = () => { $('erase').hidden = false; $('again').hidden = true; $('erase-no').focus(); };
$('erase-no').onclick = () => { $('erase').hidden = true; $('again').hidden = false; $('again').focus(); };
$('erase-yes').onclick = () => {
  if (app.mode !== 'sample' && app.mine) localStorage.removeItem(SAVED); // what another tab has written since is not this letter
  app.answers = {};
  location.href = '/';
};

let polling = 0;
async function pollReplies() {
  clearTimeout(polling);
  if (!app.reply || !inView('done')) return;
  const replies = document.hidden ? [] : await repliesTo(app.reply).catch(() => []); // offline: try again soon
  if (replies.length && replies.length !== app.replied) {
    app.replied = replies.length;
    $('replies').hidden = false;
    $('replies').replaceChildren(el('h2', {}, 'They answered'), ...inAsl('answered'), ...replies.map((r) => {
      const text = [/** @type {any} */ (REPLIES)[app.letter.form]?.[r.booked], r.text].filter(Boolean).join(' ');
      return el('div', { className: 'reply' }, el('p', { className: 'answer' }, text), el('p', { className: 'note' }, r.by ? `From ${r.by}` : 'No name given'),
        el('button', { type: 'button', className: 'big flagged', html: `${icon('eye')}<span>See it in ASL</span>`, onclick: () => seeInAsl(text) }));
    }));
  }
  clearTimeout(polling);
  polling = window.setTimeout(pollReplies, 6_000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) pollReplies(); });

/** The whole letter, with the fixed sentences too: their name is under all of it. */
$('watch-letter').onclick = () => {
  const lines = toSign(theirLines());
  seeInAsl(lines.join(' '), follow([...$('theirs').querySelectorAll('.part')], lines));
};

/** `tell` hears each sentence as it is signed, and '' at the end. */
async function seeInAsl(/** @type {string} */ text, /** @type {(sentence: string) => void} */ tell = () => {}) {
  const turn = settle();
  restless();
  const say = (/** @type {string} */ words) => { $('done-caption').textContent = words; };
  $('done-stage').hidden = false;
  $('done-stage').scrollIntoView({ block: 'nearest' });
  say('Connecting to the signing avatar');
  app.stream ??= blankStream();
  const live = await ready(15_000);
  if (turn !== app.turn) return;
  const seen = live && await signLive(text, (sentence) => { restless(); say(sentence); tell(sentence); });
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
  if (!button) return;
  e.preventDefault();
  // Reaching for the space bar can start the reading by itself. That press meant "start", not "done".
  if (app.phase === 'signing' && performance.now() - began < NEW_MS) return;
  button.click();
});
