// Plays Sign-Speak's side of a call, event by event, as the docs describe it.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
globalThis.MediaStream = class { constructor(t) { this.t = t; } };
let peer;
class FakeChannel extends EventTarget {
  readyState = 'open'; sent = [];
  send(s) { this.sent.push(JSON.parse(s)); }
  server(event) { this.dispatchEvent(Object.assign(new Event('message'), { data: JSON.stringify(event) })); }
}
globalThis.RTCPeerConnection = class extends EventTarget {
  constructor(c) { super(); this.config = c; this.order = []; peer = this; this.connectionState = 'new'; }
  createDataChannel(name) { this.channelName = name; return (this.channel = new FakeChannel()); }
  addTransceiver(what) {
    const kind = typeof what === 'string' ? what : 'video';
    this.order.push(kind);
    const t = { mid: String(this.order.length - 1), receiver: { track: { kind } }, sender: { replaceTrack: async (x) => { this.replaced = x; } } };
    (this.all ??= []).push(t);
    return t;
  }
  getTransceivers() { return this.all; }
  async createOffer() { return { type: 'offer', sdp: 'offer-sdp' }; }
  async setLocalDescription(d) { this.localDescription = d; }
  async setRemoteDescription(d) { this.remote = d; }
  close() { this.closed = true; }
};
const { SignCall, sentences } = await import('../public/lib/signcall.js');
const tick = () => new Promise((r) => setImmediate(r));

function dial(answer = () => new Response('answer-sdp', { status: 201 }), ticket = async () => ({ call: 'ticket', ice_servers: [{ urls: 'turn:x' }] })) {
  const http = [];
  globalThis.fetch = async (url, init) => { http.push({ url: String(url), ...init }); return init.method === 'POST' ? answer() : new Response(null, { status: 204 }); };
  const call = new SignCall(ticket);
  const seen = [];
  for (const n of ['status', 'final', 'interim', 'activity', 'problem']) call.addEventListener(n, (e) => seen.push([n, e.detail]));
  return { call, http, seen, opening: call.open({ kind: 'video' }) };
}
async function live() {
  const d = dial();
  await tick(); await tick(); await tick();
  peer.channel.server({ type: 'session.created', session: { id: 'call_1' } });
  peer.channel.server({ type: 'session.admitted', session: { id: 'call_1' } });
  await d.opening;
  return { ...d, ch: peer.channel, types: () => peer.channel.sent.map((e) => e.type) };
}

test('connects the way the docs ask: audio first, then video, then the SDP', async () => {
  const { call, http } = await live();
  assert.deepEqual(peer.order, ['audio', 'video']);
  assert.equal(peer.channelName, 'sign-speak-events');
  assert.deepEqual(peer.config.iceServers, [{ urls: 'turn:x' }]);
  assert.deepEqual([http[0].url, http[0].headers, http[0].body], ['/api/call/ticket', { 'Content-Type': 'application/sdp' }, 'offer-sdp']);
  assert.equal(peer.remote.sdp, 'answer-sdp');
  assert.equal(call.state, 'live');
  assert.equal(call.id, 'call_1');
});

test('candidates are trickled under their media section, and only once there is a call', async () => {
  let pick;
  const d = dial(() => new Promise((r) => { pick = r; }));
  await tick(); await tick();
  const found = (candidate) => peer.dispatchEvent(Object.assign(new Event('icecandidate'), { candidate }));
  found({ candidate: 'candidate:1 1 udp 1 1.2.3.4 5 typ host', sdpMid: '1' });
  assert.equal(d.http.filter((h) => h.method === 'PATCH').length, 0);
  pick(new Response('answer-sdp', { status: 201 }));
  await tick(); await tick(); await tick();
  found(null);
  const patches = d.http.filter((h) => h.method === 'PATCH');
  assert.equal(patches[0].url, '/api/call/ticket');
  assert.equal(patches[0].headers['Content-Type'], 'application/trickle-ice-sdpfrag');
  assert.match(patches[0].body, /^m=video .*\r\na=mid:1\r\na=candidate:1 /);
  assert.equal(patches[1].body, 'a=end-of-candidates\r\n');
  d.opening.catch(() => {});
  d.call.close();
});

test('leaving while the call is still being set up leaves nothing behind', async () => {
  let give;
  const early = dial(undefined, () => new Promise((r) => { give = r; }));
  early.call.close();
  give({ call: 'ticket' });
  await assert.rejects(early.opening, /hung_up/);
  assert.equal(early.http.length, 0);

  let pick;
  const late = dial(() => new Promise((r) => { pick = r; }));
  await tick(); await tick();
  late.call.close();
  pick(new Response('answer-sdp', { status: 201 }));
  await assert.rejects(late.opening, /hung_up/);
  assert.deepEqual(late.http.map((h) => h.method), ['POST', 'DELETE']);
});

test('a queue is shown, not treated as a failure', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  const d = dial();
  await tick(); await tick(); await tick();
  peer.channel.server({ type: 'session.waiting', queue_position: 3 });
  mock.timers.tick(60_000);
  assert.deepEqual(d.seen.at(-1), ['status', { state: 'waiting', place: 3 }]);
  peer.channel.server({ type: 'session.admitted', session: { id: 'c' } });
  await d.opening;
  assert.equal(d.call.state, 'live');
  mock.timers.reset();
});

test('a refused call says why and is closed', async () => {
  const { call, opening } = dial(() => Response.json({ error: { code: 'too_many_waiting', message: 'Too many sessions are waiting.' } }, { status: 429 }));
  await assert.rejects(opening, /Too many sessions/);
  assert.equal(call.state, 'closed');
});

test('a late result keeps the tag of its own question', async () => {
  const { call, ch, seen, types } = await live();
  assert.ok(call.read('answer:1'));
  assert.ok(call.stop());
  assert.ok(call.read('answer:2')); // signed before the first result arrived
  assert.deepEqual(types(), ['slr.start', 'slr.stop']);
  ch.server({ type: 'slr.transcript.done', item_id: 'a', text: 'First answer.', segments: [{ id: 'seg_1' }] });
  assert.deepEqual(types(), ['slr.start', 'slr.stop', 'slr.start']);
  ch.server({ type: 'slr.transcript.done', item_id: 'b', text: 'Second answer.' });
  assert.deepEqual(seen.filter(([n]) => n === 'final').map(([, f]) => [f.tag, f.text]), [['answer:1', 'First answer.'], ['answer:2', 'Second answer.']]);
});

test('no result at all becomes an empty result, not an endless wait', async () => {
  const { call, seen } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  call.read('answer:1');
  call.stop();
  mock.timers.tick(12_001);
  assert.deepEqual(seen.at(-1), ['final', { text: '', model: '', confidence: null, segments: [], item: '', tag: 'answer:1' }]);
  assert.ok(call.read('answer:2'));
  mock.timers.reset();
});

test('a result we gave up on is not taken for the next answer', async () => {
  const { call, ch, seen } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  call.read('answer:1');
  call.stop();
  mock.timers.tick(12_001);
  mock.timers.reset();
  call.read('reply:2');
  ch.server({ type: 'slr.transcript.done', item_id: 'a', text: 'Yes.' }); // belongs to answer:1
  const finals = () => seen.filter(([n]) => n === 'final').map(([, f]) => [f.tag, f.text]);
  assert.deepEqual(finals(), [['answer:1', '']]);
  call.stop();
  ch.server({ type: 'slr.transcript.done', item_id: 'b', text: 'No.' });
  assert.deepEqual(finals(), [['answer:1', ''], ['reply:2', 'No.']]);
});

test('one result that never comes costs one more, not every later one', async () => {
  const { call, ch, seen } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  call.read('reply:0');
  call.stop();
  mock.timers.tick(12_001); // given up, and it never comes
  for (let i = 1; i <= 3; i++) {
    call.read(`reply:${i}`);
    call.stop();
    ch.server({ type: 'slr.transcript.done', item_id: `i${i}`, text: 'Yes.' });
    mock.timers.tick(12_001);
  }
  mock.timers.reset();
  assert.deepEqual(seen.filter(([n]) => n === 'final').map(([, f]) => f.text), ['', '', 'Yes.', 'Yes.']);
});

test('a slow YES never becomes the answer when the next reply was NO', async () => {
  const { call, ch, seen } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  call.read('reply:1');
  call.stop();
  mock.timers.tick(12_001);
  call.read('reply:2');
  call.stop();
  ch.server({ type: 'slr.transcript.done', item_id: 'slow', text: 'Yes.' });
  assert.deepEqual(seen.filter(([n]) => n === 'final').map(([, f]) => [f.tag, f.text]), [['reply:1', '']]);
  ch.server({ type: 'slr.transcript.done', item_id: 'b', text: 'No.' });
  assert.deepEqual(seen.at(-1)[1].text, 'No.');
  mock.timers.reset();
});

test('a result that names our request is ours, whatever is overdue', async () => {
  const { call, ch, seen } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  call.read('reply:1');
  call.stop();
  mock.timers.tick(12_001);
  mock.timers.reset();
  call.read('reply:2');
  call.stop();
  const end = ch.sent.at(-1).event_id;
  ch.server({ type: 'slr.transcript.done', client_event_id: 'an older one', item_id: 'a', text: 'Yes.' });
  ch.server({ type: 'slr.transcript.done', client_event_id: end, item_id: 'b', text: 'No.' });
  assert.deepEqual(seen.filter(([n]) => n === 'final').map(([, f]) => [f.tag, f.text]), [['reply:1', ''], ['reply:2', 'No.']]);
});

test('an error about a reading ends that reading at once', async () => {
  const { call, ch, seen } = await live();
  call.read('answer:1');
  call.stop();
  ch.server({ type: 'error', fatal: false, client_event_id: ch.sent.at(-1).event_id, error: { code: 'internal' } });
  assert.deepEqual([seen.at(-1)[0], seen.at(-1)[1].tag, seen.at(-1)[1].text], ['final', 'answer:1', ''], 'the recording can be read instead');

  call.read('answer:2');
  ch.server({ type: 'error', fatal: false, client_event_id: ch.sent.at(-1).event_id, error: { code: 'overloaded' } });
  assert.deepEqual(seen.at(-1), ['problem', { code: 'overloaded' }]);
  assert.equal(call.reading, false);

  call.read('answer:3');
  ch.server({ type: 'error', fatal: false, client_event_id: 'something else', error: { code: 'invalid_event' } });
  assert.equal(call.reading, true, 'an error about something else changes nothing');
});

test('if Sign-Speak refuses to look back that far, it reads from now on', async () => {
  const { call, ch, seen, types } = await live();
  call.read('answer:1', 60);
  assert.equal(ch.sent[0].preroll_frames, 60);
  ch.server({ type: 'error', fatal: false, error: { code: 'invalid_parameter', param: 'preroll_frames' } });
  assert.deepEqual(types(), ['slr.start', 'slr.start']);
  assert.equal(ch.sent[1].preroll_frames, undefined);
  assert.ok(!seen.some(([n]) => n === 'problem'));
  assert.ok(call.stop());
});

test('sign-back is done only after the last sentence', async () => {
  const { call, ch } = await live();
  let done;
  call.sign('My class is on Tuesday. It starts at 2 pm.').then((ok) => { done = ok; });
  ch.server({ type: 'slg.render.started', item_id: 'i1', text: 'My class is on Tuesday.' });
  ch.server({ type: 'slg.render.done', item_id: 'i1', status: 'completed' });
  await tick();
  assert.equal(done, undefined);
  ch.server({ type: 'slg.render.started', item_id: 'i2', text: 'It starts at 2 pm.' });
  ch.server({ type: 'slg.render.done', item_id: 'i2', status: 'completed' });
  await tick();
  assert.equal(done, true);
});

test('a canceled sign-back never counts as seen, and old sentences are ignored', async () => {
  const { call, ch, types } = await live();
  const first = call.sign('The old sentence.');
  ch.server({ type: 'slg.render.started', item_id: 'old', text: 'The old sentence.' });
  call.hush();
  assert.equal(await first, false);
  assert.equal(types().at(-1), 'slg.cancel');
  let done;
  call.sign('A new one.').then((ok) => { done = ok; });
  ch.server({ type: 'slg.render.done', item_id: 'old', status: 'canceled' });
  await tick();
  assert.equal(done, undefined);
  ch.server({ type: 'slg.render.started', item_id: 'new', text: 'A new one.' });
  ch.server({ type: 'slg.render.done', item_id: 'new', status: 'completed' });
  await tick();
  assert.equal(done, true);
});

test('events that name our request are ours, and any other is not', async () => {
  const { call, ch } = await live();
  const told = [];
  let done;
  call.sign('It is on Tuesday.', (t) => told.push(t)).then((ok) => { done = ok; });
  const mine = ch.sent.at(-1).event_id;
  ch.server({ type: 'slg.render.started', client_event_id: 'other', item_id: 'x', text: 'It is on Tuesday.' });
  ch.server({ type: 'slg.render.done', client_event_id: 'other', item_id: 'x', status: 'completed' });
  await tick();
  assert.deepEqual([told, done], [[], undefined]);
  ch.server({ type: 'slg.render.started', client_event_id: mine, item_id: 'y', text: 'It is on Tuesday.' });
  ch.server({ type: 'slg.render.done', client_event_id: mine, item_id: 'y', status: 'completed' });
  await tick();
  assert.deepEqual([told, done], [['It is on Tuesday.'], true]);
});

test('a last short sentence is waited for, even if nearly all of the text is over', async () => {
  const { call, ch } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  const told = [];
  let done;
  call.sign('The interpreter for my biology class at the college never came last Tuesday. Help.', (t) => told.push(t)).then((ok) => { done = ok; });
  const one = (/** @type {string} */ id, /** @type {string} */ text) => { ch.server({ type: 'slg.render.started', item_id: id, text }); ch.server({ type: 'slg.render.done', item_id: id, status: 'completed' }); };
  one('a', 'The interpreter for my biology class at the college never came last Tuesday.');
  await tick();
  assert.equal(done, undefined, 'not yet');
  mock.timers.tick(1_000);
  one('b', 'Help.');
  await tick();
  assert.deepEqual([done, told.length], [true, 2]);
  mock.timers.reset();
});

test('sentences are counted as people read them', () => {
  const one = ['Dr. Lee will be there.', 'It is at 2 p.m. on Monday.', 'It is at 2 p.m. Monday in room 4.', 'I live in Unit B near the park.', 'On Jan. 12 at 2 pm.', 'Bring food, e.g. bread.', 'Thank you',
    'Please send it to Ms. He at the front desk.', 'Ask for Dr. Will Smith.', 'I live in Apt. B on Main St. near the park.', 'It is on Sat. Jan. 3 at noon.'];
  const two = ['It is at 2 p.m. It is in room 214.', 'I live in Unit B. The sink leaks.', 'Ask J. R. Smith. He knows.', 'It ends at 5 P.M. Then I go.', 'He said "stop." Then he left.', 'Wait... I am here.', 'No. I can not go.',
    'My sink is broken. it leaks every day.', 'The sink leaks. 2 windows are broken.', 'It is on Sat. Please come.'];
  for (const t of one) assert.equal(sentences(t), 1, t);
  for (const t of two) assert.equal(sentences(t), 2, t);
});

test('an avatar that pauses between two sentences is not taken for one that is done', async () => {
  const { call, ch } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  const one = (/** @type {string} */ id, /** @type {string} */ text) => { ch.server({ type: 'slg.render.started', item_id: id, text }); ch.server({ type: 'slg.render.done', item_id: id, status: 'completed' }); };
  let done;
  // A name that nobody can count: this may be one sentence or two.
  call.sign('Send it to Mr. B. Hall 4 is closed on Tuesday, January 12.').then((ok) => { done = ok; });
  one('a', 'Send it to Mr. B.');
  mock.timers.tick(3_000);
  await tick();
  assert.equal(done, undefined, 'still waiting');
  one('b', 'Hall 4 is closed on Tuesday, January 12.');
  await tick();
  assert.equal(done, true);
  mock.timers.reset();
});

test('a call whose answer got lost on the way is hung up', async () => {
  const d = dial(() => { throw new TypeError('Failed to fetch'); });
  await assert.rejects(d.opening, /Failed to fetch/);
  assert.deepEqual(d.http.map((h) => h.method), ['POST', 'DELETE']);
  assert.deepEqual([d.call.state, peer.closed], ['closed', true]);
});

test('numbers written another way still count as the whole text', async () => {
  const { call, ch } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  let done;
  call.sign('It is at 2:30 pm. The room is 214.').then((ok) => { done = ok; });
  for (const [i, t] of ['It is at two thirty p m.', 'The room is two one four.'].entries()) {
    ch.server({ type: 'slg.render.started', item_id: `n${i}`, text: t });
    ch.server({ type: 'slg.render.done', item_id: `n${i}`, status: 'completed' });
  }
  mock.timers.tick(1_501);
  await tick();
  assert.equal(done, true);
  mock.timers.reset();
});

test('an avatar that stops halfway, or never starts, has not shown the text', async () => {
  const { call, ch, types } = await live();
  mock.timers.enable({ apis: ['setTimeout'] });
  const half = call.sign('My class is on Tuesday. It starts at 2 pm.');
  ch.server({ type: 'slg.render.started', item_id: 'i1', text: 'My class is on Tuesday.' });
  ch.server({ type: 'slg.render.done', item_id: 'i1', status: 'completed' });
  mock.timers.tick(12_001);
  assert.equal(await half, false);
  assert.equal(types().at(-1), 'slg.cancel', 'the rest must not turn up later');
  const never = call.sign('Hello.');
  mock.timers.tick(12_001);
  assert.equal(await never, false);
  mock.timers.reset();
});

test('hanging up deletes the call and releases anything waiting', async () => {
  const { call, http, seen } = await live();
  const signing = call.sign('Hello there.');
  call.close();
  call.close();
  assert.equal(await signing, false);
  assert.equal(http.filter((h) => h.method === 'DELETE').length, 1);
  assert.deepEqual(seen.at(-1), ['status', { state: 'closed', reason: 'bye' }]);
  assert.ok(peer.closed);
});

test('a lost line is told apart from our own goodbye', async () => {
  for (const [lose, reason] of [
    [(ch) => ch.dispatchEvent(new Event('close')), 'network'],
    [(ch) => ch.server({ type: 'session.ended', reason: 'hung_up' }), 'ended: hung_up'],
  ]) {
    const { ch, seen } = await live();
    lose(ch);
    assert.deepEqual(seen.at(-1), ['status', { state: 'closed', reason }]);
  }
});

test('a camera that was opened again is shown on the same call', async () => {
  const { call } = await live();
  await call.look('new track');
  assert.equal(peer.replaced, 'new track');
});

test('a fatal error closes the call, a small one does not', async () => {
  const { call, ch } = await live();
  ch.server({ type: 'error', fatal: false, error: { code: 'invalid_event' } });
  assert.equal(call.state, 'live');
  ch.server({ type: 'error', fatal: true, error: { code: 'insufficient_credits' } });
  assert.equal(call.state, 'closed');
});

test('a sentence is sent in a form that the avatar signs again, and as a whole', async () => {
  const { call, ch } = await live();
  const said = [];
  for (const text of ['The class is on Tuesday.', 'The class is on Tuesday.', 'Dr. Lee is here. It is at 2 p.m. in room 4.', 'It is at 2 p.m.', 'Dr. Lee is here.', 'Tuesday.', 'Tuesday.', 'Tuesday']) {
    const done = call.sign(text);
    const { type, text: sent } = ch.sent.at(-1);
    assert.equal(type, 'slg.render');
    said.push(sent);
    ch.server({ type: 'slg.render.started', item_id: `i${said.length}`, text: sent });
    ch.server({ type: 'slg.render.done', item_id: `i${said.length}`, status: 'completed' });
    void done;
    call.hush?.();
  }
  assert.deepEqual(said, ['The class is on Tuesday.', 'The  class is on Tuesday.', 'Dr Lee is here. It is at 2 pm in room 4.', 'It is at 2 pm.', 'Dr  Lee is here.', 'Tuesday.', 'Tuesday .', 'Tuesday  ']);
});
