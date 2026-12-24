import test from 'node:test';
import assert from 'node:assert/strict';
import worker, { SESSION, type Env } from '../src/index.ts';

function setup(reply: (url: string, init: RequestInit) => Response) {
  const store = new Map<string, string>();
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    calls.push({ url: String(url), init });
    return reply(String(url), init);
  }) as typeof fetch;
  const env = {
    ASSETS: { fetch: async (u: URL | Request) => new Response(`asset ${new URL(u instanceof Request ? u.url : u).pathname}`) },
    DATA: {
      get: async (k: string, type?: string) => (store.has(k) ? (type === 'json' ? JSON.parse(store.get(k)!) : store.get(k)) : null),
      put: async (k: string, v: string) => void store.set(k, v),
    },
    SIGN_SPEAK_API_KEY: 's8k_sk_test', CALLS_PER_VISITOR: '2', CALLS_PER_DAY: '3', READS_PER_VISITOR: '2', READS_PER_DAY: '9',
  } as unknown as Env;
  const go = (path: string, init: RequestInit & { ip?: string } = {}) => worker.fetch!(
    new Request(`https://sign.test${path}`, { ...init, headers: { 'cf-connecting-ip': init.ip ?? '1.1.1.1', origin: 'https://sign.test', ...(init.headers as object) } }) as never,
    env, {} as never) as Promise<Response>;
  return { go, calls, store };
}
const grant = () => Response.json({ id: 'cs_1', client_secret: { value: 's8k_cs_x', expires_at: 1 }, ice_servers: [], session: {} });

test('a call gets a one-use secret, never the key', async () => {
  const { go, calls } = setup(grant);
  const res = await go('/api/call', { method: 'POST' });
  const body = await res.text();
  assert.equal(res.status, 200);
  assert.ok(body.includes('s8k_cs_x') && !body.includes('s8k_sk_test'));
  const sent = JSON.parse(String(calls[0].init.body));
  assert.deepEqual(sent.session, SESSION);
  assert.equal((calls[0].init.headers as Record<string, string>)['sign-speak-beta'], 'sign-activity-detection');
});

test('the avatar is told to sign every word', () => {
  assert.equal(SESSION.slg.discourse_management, false);
});

test('caps: two calls per visitor, three per day', async () => {
  const { go } = setup(grant);
  const status = async (ip: string) => (await go('/api/call', { method: 'POST', ip })).status;
  assert.deepEqual([await status('a'), await status('a'), await status('a'), await status('b'), await status('c')], [200, 200, 429, 200, 429]);
});

test('another site cannot spend the key', async () => {
  const { go, calls } = setup(grant);
  assert.equal((await go('/api/call', { method: 'POST', headers: { origin: 'https://evil.test' } })).status, 403);
  assert.equal(calls.length, 0);
});

test('the second reading carries the question as a hint', async () => {
  const { go, calls } = setup(() => Response.json({ id: 'slrtx_12345678', status: 'queued' }, { status: 202 }));
  const res = await go('/api/read?letter=interpreter&q=when', { method: 'POST', headers: { 'content-type': 'video/webm;codecs=vp9' }, body: new Uint8Array(5000) });
  assert.equal(res.status, 202);
  const sent = JSON.parse(String(calls[0].init.body));
  assert.equal(sent.model, 'iris.5.gaze');
  assert.equal(sent.input.mime_type, 'video/webm');
  assert.match(sent.hint, /What day and time is it\?/);
  assert.equal((await go('/api/read', { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' })).status, 415);
});

test('upstream trouble becomes a plain message with a way forward', async () => {
  const { go } = setup(() => Response.json({ error: { code: 'insufficient_credits', message: 'secret detail' } }, { status: 402 }));
  const res = await go('/api/call', { method: 'POST' });
  const body = (await res.json()) as { error: { code: string; message: string } };
  assert.equal(res.status, 503);
  assert.equal(body.error.code, 'insufficient_credits');
  assert.match(body.error.message, /type your answer/);
  assert.ok(!body.error.message.includes('secret detail'));
});

test('reply link: only the signer can read the replies', async () => {
  const { go } = setup(grant);
  const made = (await (await go('/api/letters', { method: 'POST', body: JSON.stringify({ form: 'SH-1', subject: 'Request', from: 'Maya' }) })).json()) as { id: string; key: string; url: string };
  assert.match(made.url, /\/r\/[\w-]+$/);
  assert.equal((await go(`/api/letters/${made.id}/replies`, { method: 'POST', body: JSON.stringify({ booked: 'yes', text: 'Booked with Acme.', by: 'Front desk' }) })).status, 201);
  assert.equal((await go(`/api/letters/${made.id}/replies`, { method: 'POST', body: '{}' })).status, 400);
  const open = (await (await go(`/api/letters/${made.id}`)).json()) as Record<string, unknown>;
  assert.equal(open.replies, undefined);
  assert.equal(open.subject, 'Request');
  const mine = (await (await go(`/api/letters/${made.id}?key=${made.key}`)).json()) as { replies: { text: string }[] };
  assert.equal(mine.replies[0].text, 'Booked with Acme.');
  assert.equal((await go('/api/letters/doesnotexist')).status, 404);
});

test('feedback needs a real segment id and marks corrections as bad reads', async () => {
  const { go, calls } = setup(() => Response.json({ id: 'fb_1' }, { status: 201 }));
  assert.equal((await go('/api/feedback', { method: 'POST', body: JSON.stringify({ segment_id: '../x' }) })).status, 400);
  assert.equal((await go('/api/feedback', { method: 'POST', body: JSON.stringify({ segment_id: 'seg_0de2abc', correction: 'Tuesday' }) })).status, 200);
  assert.deepEqual(JSON.parse(String(calls.at(-1)!.init.body)), { segment_id: 'seg_0de2abc', rating: 'bad', correction: 'Tuesday' });
});
