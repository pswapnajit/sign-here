// The real Worker and its real desk (with a database in memory). Only Sign-Speak is pretend.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error plain JavaScript helper
import { localDesk } from '../dev/desk.mjs';
import worker, { Desk, SESSION, type Env } from '../src/index.ts';

const KEY = 's8k_sk_test';
const SITE = 'https://sign.test';
type Sent = { url: string; method: string; headers: Record<string, string>; body: any };

function setup(reply: (sent: Sent) => Response = signSpeak(), limits: Partial<Env> = {}) {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const body = init.body instanceof ReadableStream ? new Uint8Array(await new Response(init.body).arrayBuffer()) : init.body;
    const one = { url: String(url), method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body };
    sent.push(one);
    return reply(one);
  }) as typeof fetch;
  const vars = { SIGN_SPEAK_API_KEY: KEY, CALLS_PER_VISITOR: '9', CALLS_PER_DAY: '9', CALL_MINUTES: '10', CALL_MINUTES_PER_DAY: '100', CALL_MINUTES_PER_VISITOR: '100', READS_PER_VISITOR: '9', READS_PER_DAY: '9', CHECKS_PER_VISITOR: '9', CHECKS_PER_DAY: '9', ...limits };
  const local = localDesk(Desk, vars);
  const env = { ...vars, DESK: local.namespace, ASSETS: { fetch: async (u: URL | Request) => new Response(`asset ${new URL(u instanceof Request ? u.url : u).pathname}`) } } as unknown as Env;
  const go = async (path: string, init: RequestInit & { ip?: string } = {}) => {
    const later: Promise<unknown>[] = [];
    const res = await (worker.fetch!(
      new Request(`${SITE}${path}`, { ...init, headers: { 'cf-connecting-ip': init.ip ?? '1.1.1.1', origin: SITE, ...(init.headers as object) } }) as never,
      env, { waitUntil: (p: Promise<unknown>) => later.push(p) } as never) as Promise<Response>);
    await Promise.all(later);
    return res;
  };
  /** A visitor who closes the page: nobody waits for the answer, and only what was handed to the runtime goes on. */
  const leave = async (path: string, init: RequestInit) => {
    const mine: Promise<unknown>[] = [];
    (worker.fetch!(new Request(`${SITE}${path}`, { ...init, headers: { 'cf-connecting-ip': '1.1.1.1', origin: SITE, ...(init.headers as object) } }) as never,
      env, { waitUntil: (p: Promise<unknown>) => mine.push(p) } as never) as Promise<Response>).catch(() => {});
    assert.ok(mine.length, 'the work is handed over before the first wait');
    for (let i = 0; i < mine.length; i++) await mine[i];
  };
  return { go, leave, sent, local, post: (path: string, body: unknown = {}, ip?: string) => go(path, { method: 'POST', body: JSON.stringify(body), ip }) };
}

/** Sign-Speak's side, as the docs describe it. */
const signSpeak = (over: Record<string, (s: Sent) => Response> = {}) => {
  let n = 0;
  return (s: Sent) => {
    const path = new URL(s.url).pathname.replace('/v1', '');
    for (const [k, f] of Object.entries(over)) if (`${s.method} ${path}`.startsWith(k)) return f(s);
    if (path === '/realtime/client_secrets') return Response.json({ id: 'cs_1', client_secret: { value: `s8k_cs_${++n}`, expires_at: 1 }, ice_servers: [{ urls: 'turn:x' }] });
    if (path === '/realtime/calls') return new Response('answer-sdp', { status: 201, headers: { location: `/v1/realtime/calls/call_${n}` } });
    if (path === '/files') return Response.json({ id: 'file_abcd1234', status: 'processing' }, { status: 201 });
    if (s.method === 'GET' && path.startsWith('/files/')) return Response.json({ id: 'file_abcd1234', status: 'ready', duration_sec: 6.2 });
    if (path === '/sign/translations') return Response.json({ id: 'slrtx_12345678', status: 'queued' }, { status: 202 });
    if (path.startsWith('/sign/translations/')) return Response.json({ id: 'slrtx_12345678', status: 'completed', text: 'On Tuesday.', confidence: 0.8, model: 'iris.5.gaze', segments: [{ id: 'seg_1' }], account: 'private' });
    if (path === '/feedback') return Response.json({ id: 'fb_1' }, { status: 201 });
    return new Response(null, { status: 204 });
  };
};
const clip = (bytes = 5000, type = 'video/webm;codecs=vp9') => ({ method: 'POST', headers: { 'content-type': type, 'content-length': String(bytes) }, body: new Uint8Array(bytes).fill(7) });
const text = async (r: Response) => ({ status: r.status, body: await r.text() });

test('the browser gets a ticket, never a key or a secret', async () => {
  const { go, sent } = setup();
  const { status, body } = await text(await go('/api/call', { method: 'POST' }));
  assert.equal(status, 200);
  assert.ok(!/s8k_/.test(body), body);
  assert.match(JSON.parse(body).call, /^[\w-]{20}$/);
  assert.deepEqual(JSON.parse(body).ice_servers, [{ urls: 'turn:x' }]);
  assert.deepEqual(JSON.parse(sent[0].body).session, SESSION);
  assert.equal(sent[0].headers['sign-speak-beta'], 'sign-activity-detection');
});

test('the avatar is told to sign every word', () => {
  assert.equal(SESSION.slg.discourse_management, false);
});

test('a call from start to end goes through the server', async () => {
  const { go, sent } = setup();
  const { call } = await (await go('/api/call', { method: 'POST' })).json() as { call: string };
  const answer = await go(`/api/call/${call}`, { method: 'POST', headers: { 'content-type': 'application/sdp' }, body: 'offer-sdp' });
  assert.deepEqual(await text(answer), { status: 201, body: 'answer-sdp' });
  assert.equal(answer.headers.get('location'), null);
  assert.deepEqual([sent[1].headers.authorization, sent[1].body], ['Bearer s8k_cs_1', 'offer-sdp']);

  await go(`/api/call/${call}`, { method: 'PATCH', body: 'a=candidate:1' });
  assert.deepEqual([sent[2].method, sent[2].url, sent[2].headers.authorization, sent[2].body], ['PATCH', 'https://api.sign-speak.com/v1/realtime/calls/call_1', `Bearer ${KEY}`, 'a=candidate:1']);

  assert.equal((await go(`/api/call/${call}`, { method: 'POST', body: 'offer-sdp' })).status, 410, 'a ticket works once');
  assert.equal((await go(`/api/call/${call}`, { method: 'DELETE' })).status, 204);
  assert.equal(sent.at(-1)!.method, 'DELETE');
  const before = sent.length;
  await go(`/api/call/${call}`, { method: 'DELETE' });
  await go(`/api/call/${call}`, { method: 'PATCH', body: 'late' });
  assert.equal(sent.length, before, 'nothing is sent for a call that is over');
});

test('the server hangs up a call that nobody ended', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, sent, local } = setup();
  const { call } = await (await go('/api/call', { method: 'POST' })).json() as { call: string };
  await go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
  assert.equal(local.alarm, Date.now() + 10 * 60_000);
  mock.timers.tick(5 * 60_000);
  await local.ring();
  assert.ok(!sent.some((s) => s.method === 'DELETE'));
  mock.timers.tick(5 * 60_000 + 1);
  await local.ring();
  assert.deepEqual([sent.at(-1)!.method, sent.at(-1)!.url], ['DELETE', 'https://api.sign-speak.com/v1/realtime/calls/call_1']);
  const before = sent.length;
  await local.ring();
  assert.equal(sent.length, before);
  mock.timers.reset();
});

test('the key is only ever sent to Sign-Speak', async () => {
  const { go, sent } = setup(signSpeak({ 'POST /realtime/calls': () => new Response('x', { status: 201, headers: { location: 'https://evil.test/call' } }) }));
  const { call } = await (await go('/api/call', { method: 'POST' })).json() as { call: string };
  assert.equal((await go(`/api/call/${call}`, { method: 'POST', body: 'offer' })).status, 502);
  await go(`/api/call/${call}`, { method: 'DELETE' });
  assert.ok(sent.every((s) => new URL(s.url).hostname === 'api.sign-speak.com'));
});

test('limits hold for one visitor, for everybody, and in a burst', async () => {
  const { post } = setup(signSpeak(), { CALLS_PER_VISITOR: '2', CALLS_PER_DAY: '3' });
  const burst = await Promise.all(Array.from({ length: 8 }, () => post('/api/call')));
  assert.equal(burst.filter((r) => r.status === 200).length, 2);
  assert.deepEqual([(await post('/api/call', {}, '2.2.2.2')).status, (await post('/api/call', {}, '3.3.3.3')).status], [200, 429]);
});

test('one home network counts as one visitor', async () => {
  const { post } = setup(signSpeak(), { CALLS_PER_VISITOR: '1' });
  const ask = async (ip: string) => (await post('/api/call', {}, ip)).status;
  assert.deepEqual([await ask('2001:db8:1:2:aaaa::1'), await ask('2001:db8:1:2:bbbb:0:0:9'), await ask('2001:0db8:0001:0003::1')], [200, 429, 200]);
});

test('no new calls once the minutes for the day are used', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, post } = setup(signSpeak(), { CALL_MINUTES_PER_DAY: '15' });
  const start = async () => {
    const res = await post('/api/call');
    if (res.status !== 200) return res.status;
    const { call } = await res.json() as { call: string };
    await go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
    return call;
  };
  const first = await start();
  mock.timers.tick(60_000);
  await go(`/api/call/${first}`, { method: 'DELETE' }); // 1 minute used
  await start(); // open: counts as 10
  await start(); // open: counts as 10
  assert.equal(await start(), 429);
  mock.timers.tick(24 * 60 * 60_000);
  assert.equal(typeof await start(), 'string');
  mock.timers.reset();
});

test('one visitor cannot use up the minutes of everybody else', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, post } = setup(signSpeak(), { CALL_MINUTES_PER_VISITOR: '20' });
  const place = async (call: string, ip?: string) => (await go(`/api/call/${call}`, { method: 'POST', body: 'offer', ip })).status;
  // Five tickets first, because a ticket alone takes no minutes yet.
  const tickets: string[] = [];
  for (let i = 0; i < 5; i++) tickets.push(((await (await post('/api/call')).json()) as { call: string }).call);
  const placed: number[] = [];
  for (const t of tickets) placed.push(await place(t));
  assert.deepEqual(placed, [201, 201, 410, 410, 410], 'two open calls of ten minutes are twenty minutes');
  assert.equal((await post('/api/call')).status, 429);
  const other = await post('/api/call', {}, '2.2.2.2');
  assert.equal(other.status, 200);
  assert.equal(await place(((await other.json()) as { call: string }).call, '2.2.2.2'), 201, 'the next visitor still gets a call');
  mock.timers.reset();
});

test('a refusal by Sign-Speak does not use up a turn, but a bad offer does', async () => {
  let status = 503;
  const { go, post } = setup(signSpeak({ 'POST /realtime/calls': () => (status === 201 ? new Response('answer', { status, headers: { location: '/v1/realtime/calls/call_9' } }) : Response.json({ error: { code: 'overloaded' } }, { status })) }), { CALLS_PER_VISITOR: '1', CALLS_PER_DAY: '1' });
  const dial = async () => {
    const res = await post('/api/call');
    if (res.status !== 200) return `no ticket (${res.status})`;
    const { call } = (await res.json()) as { call: string };
    return (await go(`/api/call/${call}`, { method: 'POST', body: 'offer' })).status;
  };
  for (const s of [503, 429, 402, 500]) { status = s; assert.equal(typeof await dial(), 'number', `after ${s} there is still a turn`); }
  status = 400;
  assert.equal(await dial(), 502);
  assert.equal(await dial(), 'no ticket (429)');
});

test('the same holds for the ticket and for a clip', async () => {
  let up = false;
  const down = (ok: () => Response) => () => (up ? ok() : Response.json({ error: { code: 'overloaded' } }, { status: 503 }));
  const { go, post } = setup(signSpeak({
    'POST /realtime/client_secrets': down(() => Response.json({ client_secret: { value: 's8k_cs_1' } })),
    'POST /files': down(() => Response.json({ id: 'file_abcd1234' }, { status: 201 })),
  }), { CALLS_PER_VISITOR: '1', READS_PER_VISITOR: '1' });
  for (let i = 0; i < 3; i++) assert.deepEqual([(await post('/api/call')).status, (await go('/api/read', clip())).status], [503, 503]);
  up = true;
  assert.deepEqual([(await post('/api/call')).status, (await go('/api/read', clip())).status], [200, 202]);
  assert.deepEqual([(await post('/api/call')).status, (await go('/api/read', clip())).status], [429, 429]);
});

test('visitors cannot push back the moment when a forgotten call is hung up', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, post, local } = setup();
  const { call } = (await (await post('/api/call')).json()) as { call: string };
  await go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
  const due = local.alarm;
  mock.timers.tick(10 * 60_000 - 1000);
  for (let i = 0; i < 5; i++) { await post('/api/letters', { form: 'SH-1' }, `9.9.9.${i}`); mock.timers.tick(5_000); }
  assert.equal(local.alarm, due);
  mock.timers.reset();
});

test('a hang-up that did not reach Sign-Speak is tried again', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  let down = true;
  const { go, post, sent, local } = setup(signSpeak({ 'DELETE /realtime/calls': () => new Response(null, { status: down ? 503 : 204 }) }));
  const { call } = (await (await post('/api/call')).json()) as { call: string };
  await go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
  mock.timers.tick(60_000);
  assert.equal((await go(`/api/call/${call}`, { method: 'DELETE' })).status, 204);
  const hangups = () => sent.filter((s) => s.method === 'DELETE').length;
  assert.deepEqual([hangups(), local.alarm - Date.now()], [1, 15_000]);
  mock.timers.tick(15_000);
  await local.ring();
  assert.deepEqual([hangups(), local.alarm - Date.now()], [2, 15_000], 'still down');
  down = false;
  mock.timers.tick(15_000);
  await local.ring();
  mock.timers.tick(15_000);
  await local.ring();
  assert.equal(hangups(), 3, 'and then it is over');
  mock.timers.reset();
});

test('closing the page still hangs up, and still deletes the clip', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { leave, post, go, sent, local } = setup();
  const { call } = (await (await post('/api/call')).json()) as { call: string };
  await go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
  await leave(`/api/call/${call}`, { method: 'DELETE' });
  assert.deepEqual([sent.at(-1)!.method, sent.at(-1)!.url], ['DELETE', 'https://api.sign-speak.com/v1/realtime/calls/call_1']);
  await leave('/api/read', clip());
  mock.timers.tick(10 * 60_000 + 1);
  await local.ring();
  assert.deepEqual([sent.at(-1)!.method, sent.at(-1)!.url], ['DELETE', 'https://api.sign-speak.com/v1/files/file_abcd1234']);
  mock.timers.reset();
});

test('a call that was left before it was placed is hung up, even if that takes two tries', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  let down = true;
  let place = () => {};
  const waiting = new Promise<void>((r) => { place = r; });
  const { go, post, sent, local } = setup(signSpeak({ 'DELETE /realtime/calls': () => new Response(null, { status: down ? 503 : 204 }) }));
  const quick = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => { if (String(url).endsWith('/realtime/calls')) await waiting; return quick(url, init); }) as typeof fetch;
  const { call } = (await (await post('/api/call')).json()) as { call: string };
  const placing = go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
  await new Promise((r) => setImmediate(r));
  await go(`/api/call/${call}`, { method: 'DELETE' }); // they left while Sign-Speak was still answering
  place();
  assert.equal((await placing).status, 410);
  const hangups = () => sent.filter((s) => s.method === 'DELETE').length;
  assert.equal(hangups(), 1);
  down = false;
  mock.timers.tick(15_001);
  await local.ring();
  assert.equal(hangups(), 2);
  mock.timers.tick(15_001);
  await local.ring();
  assert.equal(hangups(), 2, 'and then it is over');
  mock.timers.reset();
});

test('who called is forgotten the next day', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, post, local } = setup();
  const { call } = (await (await post('/api/call')).json()) as { call: string };
  await go(`/api/call/${call}`, { method: 'POST', body: 'offer' });
  await go(`/api/call/${call}`, { method: 'DELETE' });
  await post('/api/call'); // a ticket that nobody used
  assert.equal(local.count('calls'), 2);
  mock.timers.tick(12 * 60 * 60_000 + 1);
  await local.ring();
  assert.deepEqual([local.count('calls'), local.count('uses')], [0, 0]);
  mock.timers.reset();
});

test('another site, or a script without a site, cannot spend the key', async () => {
  const { go, sent } = setup();
  assert.equal((await go('/api/call', { method: 'POST', headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal((await go('/api/call', { method: 'POST', headers: { origin: '' } })).status, 403);
  assert.equal(sent.length, 0);
});

test('a clip is passed on, read with the question as a hint, and then deleted', async () => {
  const { go, post, sent } = setup();
  const up = await go('/api/read', clip());
  assert.deepEqual([up.status, await up.json()], [202, { file: 'file_abcd1234' }]);
  const form = Buffer.from(sent[0].body).toString('latin1');
  assert.ok(form.indexOf('name="purpose"\r\n\r\ninput') > 0 && form.indexOf('name="purpose"') < form.indexOf('name="file"'));
  assert.equal(form.split('\x07').length - 1, 5000, 'every byte of the clip arrives');
  assert.ok(form.endsWith('--\r\n'));

  const job = await post('/api/read/file_abcd1234', { letter: 'interpreter', q: 'when' });
  assert.deepEqual([job.status, await job.json()], [202, { job: 'slrtx_12345678' }]);
  const asked = JSON.parse(sent.at(-1)!.body);
  assert.deepEqual([asked.model, asked.input], ['iris.5.gaze', { file_id: 'file_abcd1234' }]);
  assert.match(asked.hint, /What day and time is it\?/);
  assert.equal(sent.at(-1)!.headers['idempotency-key'], 'file_abcd1234');

  const done = await (await go('/api/read/slrtx_12345678?file=file_abcd1234')).json() as Record<string, unknown>;
  assert.deepEqual([done.text, done.status, done.account], ['On Tuesday.', 'completed', undefined]);
  assert.deepEqual([sent.at(-1)!.method, sent.at(-1)!.url], ['DELETE', 'https://api.sign-speak.com/v1/files/file_abcd1234']);
});

test('a clip that is still being checked has to wait, and a long one is never read', async () => {
  let file: object = { status: 'processing' };
  const { go, post, sent } = setup(signSpeak({ 'GET /files/': () => Response.json(file) }));
  await go('/api/read', clip());
  assert.deepEqual(await (await post('/api/read/file_abcd1234')).json(), { status: 'processing' });
  for (const bad of [{ status: 'ready', duration_sec: 14_000 }, { status: 'ready', duration_sec: null }, { status: 'ready' }, { status: 'rejected' }]) {
    file = bad;
    assert.equal((await post('/api/read/file_abcd1234')).status, 422, JSON.stringify(bad));
  }
  assert.ok(!sent.some((s) => s.url.endsWith('/sign/translations')));
  assert.equal(sent.at(-1)!.method, 'DELETE');
});

test('a clip that nobody came back for is deleted after ten minutes', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, sent, local } = setup();
  await go('/api/read', clip());
  mock.timers.tick(9 * 60_000);
  await local.ring();
  assert.ok(!sent.some((s) => s.method === 'DELETE'));
  mock.timers.tick(61_000);
  await local.ring();
  assert.equal(sent.at(-1)!.method, 'DELETE');
  mock.timers.reset();
});

test('only short video clips are accepted', async () => {
  const { go, sent } = setup();
  assert.equal((await go('/api/read', clip(5000, 'text/plain'))).status, 415);
  assert.equal((await go('/api/read', clip(10))).status, 413);
  assert.equal((await go('/api/read', { ...clip(), headers: { 'content-type': 'video/mp4', 'content-length': '90000000' } })).status, 413);
  assert.equal(sent.length, 0);
});

test('upstream trouble becomes a plain message with a way forward', async () => {
  const { go } = setup(() => Response.json({ error: { code: 'insufficient_credits', message: 'secret detail' } }, { status: 402 }));
  const { status, body } = await text(await go('/api/call', { method: 'POST' }));
  assert.equal(status, 503);
  assert.match(body, /insufficient_credits.*type your answer/);
  assert.ok(!body.includes('secret detail'));
});

test('reply link: only the signer can read the replies', async () => {
  const { go, post } = setup();
  const made = (await (await post('/api/letters', { form: 'SH-1', subject: 'Request', from: 'Maya' })).json()) as { id: string; key: string; url: string };
  assert.equal(made.url, `${SITE}/r/${made.id}`);
  assert.equal((await post(`/api/letters/${made.id}/replies`, { booked: 'booked', text: 'Booked with Acme.', by: 'Front desk' })).status, 201);
  assert.equal((await post(`/api/letters/${made.id}/replies`, {})).status, 400);
  assert.equal((await post(`/api/letters/${made.id}/replies`, { booked: '<b>' })).status, 400, 'only the three choices count');
  const open = (await (await go(`/api/letters/${made.id}`)).json()) as Record<string, unknown>;
  assert.equal(open.replies, undefined);
  assert.equal(open.subject, 'Request');
  const mine = (await (await go(`/api/letters/${made.id}?key=${made.key}`)).json()) as { replies: Record<string, unknown>[] };
  assert.deepEqual([mine.replies[0].text, mine.replies[0].booked, mine.replies[0].by], ['Booked with Acme.', 'booked', 'Front desk']);
  assert.equal((await go('/api/letters/doesnotexist')).status, 404);
});

test('a corrected name reaches the office, but only from the one who holds the key', async () => {
  const { go, post } = setup();
  const made = (await (await post('/api/letters', { form: 'SH-1', from: 'Maya Ortz' })).json()) as { id: string; key: string };
  const name = async () => ((await (await go(`/api/letters/${made.id}`)).json()) as { from: string }).from;
  for (const key of ['', 'wrong', undefined]) await post(`/api/letters/${made.id}`, { key, from: 'Somebody else' });
  assert.equal(await name(), 'Maya Ortz');
  assert.equal((await post(`/api/letters/${made.id}`, { key: made.key, from: 'Maya Ortiz' })).status, 200);
  assert.equal(await name(), 'Maya Ortiz');
});

test('two replies at the same moment are both kept, and ten are enough', async () => {
  const { go, post } = setup();
  const made = (await (await post('/api/letters', { form: 'SH-1', from: 'Maya' })).json()) as { id: string; key: string };
  const all = await Promise.all(Array.from({ length: 12 }, (_, i) => post(`/api/letters/${made.id}/replies`, { text: `Reply ${i}` })));
  assert.deepEqual([all.filter((r) => r.status === 201).length, all.filter((r) => r.status === 409).length], [10, 2]);
  assert.equal(((await (await go(`/api/letters/${made.id}?key=${made.key}`)).json()) as { replies: unknown[] }).replies.length, 10);
});

test('letters are forgotten after 30 days', async () => {
  mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 12) });
  const { go, post, local } = setup();
  const made = (await (await post('/api/letters', { form: 'SH-1', from: 'Maya' })).json()) as { id: string };
  await post(`/api/letters/${made.id}/replies`, { text: 'Hello' });
  mock.timers.tick(30 * 24 * 60 * 60_000 + 1000);
  assert.equal((await go(`/api/letters/${made.id}`)).status, 404);
  await local.ring();
  assert.equal((await post(`/api/letters/${made.id}/replies`, { text: 'Late' })).status, 404);
  mock.timers.reset();
});

test('a language model only says whether two readings mean the same', async () => {
  const put: { model: string; input: any }[] = [];
  /** Answers one after the other. An error is a model that is busy. */
  const model = (...answers: (string | Error)[]) => ({ run: async (name: string, input: object) => {
    put.push({ model: name, input });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return put.length % 2 ? { response: next } : { choices: [{ message: { content: next } }] };
  } });
  const two = { ask: 'What is broken?', a: 'The sink.', b: 'My sink\nis broken.' };
  const ask = async (AI: any, body: object = two, limits = {}) => { const { post } = setup(undefined, { AI, ...limits }); return (await post('/api/same', body)).json(); };

  assert.deepEqual(await ask(model('Same.')), { same: true });
  assert.match(put[0].input.messages[0].content, /Answer with one word: same or different\.$/);
  assert.equal(put[0].input.messages[1].content, 'Question: What is broken?\nA: The sink.\nB: My sink is broken.');
  assert.deepEqual(await ask(model('different')), { same: false });
  // ASL does not show "he" or "she", so the model does not see which one the English picked.
  await ask(model('same'), { a: 'My neighbor. She has her key with her.', b: 'The neighbor, he has his key with him.' });
  assert.equal(put.at(-1)!.input.messages[1].content, 'A: My neighbor. they has them key with them.\nB: The neighbor, they has them key with them.');
  assert.deepEqual(await ask(model(new Error('no capacity'), 'different')), { same: false }, 'another model helps out');
  assert.notEqual(put.at(-2)!.model, put.at(-1)!.model);
  for (const odd of ['Not the same.', '', 'I cannot say.']) assert.deepEqual(await ask(model(odd, odd)), { same: null }, odd);
  assert.deepEqual(await ask(model(new Error('no'), new Error('no'))), { same: null });

  // The browser goes by its own rules, and no model is asked.
  const before = put.length;
  assert.deepEqual(await ask(undefined), { same: null });
  assert.deepEqual(await ask(model('same'), { a: 'The sink.', b: '' }), { same: null });
  assert.deepEqual(await ask(model('same'), { a: 'The sink.', b: 'x'.repeat(1501) }), { same: null }, 'half a sentence would only disagree');
  assert.deepEqual(await ask(model('same'), two, { CHECKS_PER_VISITOR: '0' }), { same: null });
  assert.equal(put.length, before);
});

test('feedback needs a real segment id and marks corrections as bad reads', async () => {
  const { post, sent } = setup();
  assert.equal((await post('/api/feedback', { segment_id: '../x' })).status, 400);
  assert.equal((await post('/api/feedback', { segment_id: 'seg_0de2abc', correction: 'Tuesday' })).status, 200);
  assert.deepEqual(JSON.parse(sent.at(-1)!.body), { segment_id: 'seg_0de2abc', rating: 'bad', correction: 'Tuesday' });
});

test('pages come from the site files, and unknown routes say so', async () => {
  const { go } = setup();
  assert.equal((await text(await go('/r/abcdefgh'))).body, 'asset /reply');
  assert.equal((await text(await go('/'))).body, 'asset /');
  assert.equal((await go('/api/nothing')).status, 404);
  assert.equal((await go('/api/call', { method: 'GET' })).status, 404);
});
