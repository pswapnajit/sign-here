// Sign Here: the server. It holds the Sign-Speak key, places the live calls,
// passes clips on to be read, asks whether two readings say the same, and keeps
// the reply links. It never stores video.
import { LETTERS } from '../public/lib/letters.js';
import { Desk, type DeskEnv, type Letter } from './desk.ts';
import { sameMeaning, type Judge } from './judge.ts';
import { callAddress, speak } from './speak.ts';
export { Desk };

export interface Env extends DeskEnv {
  ASSETS: Fetcher;
  DESK: DurableObjectNamespace;
  AI?: Judge;
  CALLS_PER_VISITOR: string;
  CALLS_PER_DAY: string;
  READS_PER_VISITOR: string;
  READS_PER_DAY: string;
  CHECKS_PER_VISITOR: string;
  CHECKS_PER_DAY: string;
}

/** What every live call is allowed to do. The browser cannot change it. */
export const SESSION = {
  modalities: ['slr', 'slg'],
  slr: {
    model: 'iris.5.gaze', // of the four, it lost the fewest dates and room numbers in our own test
    interim: { model: 'iris.5.glimpse', rate_hz: 3 },
    fps: 30,
    sign_activity_detection: { enabled: true, autotrigger: false },
  },
  slg: {
    avatar: 'v2-subject-2',
    background: 'solid',
    background_color: '#12324A',
    fps: 25, // smoother hands than the default 20
    quality: 'fast',
    // The avatar must sign the whole sentence. By default it may shorten long
    // text to keep up with speech, which would hide words from the signer.
    discourse_management: false,
  },
} as const;

const CLIP_BYTES = 15_000_000;
const CLIP_SECONDS = 60;
const ANSWER_LETTERS = 1500;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const problem = (status: number, code: string, message: string) => json({ error: { code, message } }, status);
const SLOW = () => problem(429, 'slow_down', 'Too many requests. Please wait a minute.');
const LIMIT = () => problem(429, 'daily_limit', 'The free demo has reached its limit for today. You can still type your answers.');

/** Passes Sign-Speak's own error code through, without anything private. */
async function refused(res: Response) {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  const code = body?.error?.code ?? 'upstream';
  const busy = res.status === 429 || res.status === 503 || res.status === 402;
  return problem(busy ? 503 : 502, code, busy
    ? 'Sign-Speak is busy or out of credit right now. You can type your answer, or try again soon.'
    : 'Sign-Speak could not take this request. You can type your answer, or try again.');
}

async function desk<T = null>(env: Env, job: string, body: object): Promise<T> {
  const res = await env.DESK.get(env.DESK.idFromName('desk')).fetch(`https://desk/${job}`, { method: 'POST', body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`desk ${job} ${res.status}`);
  return res.json() as Promise<T>;
}

/* ---------- who is asking ---------- */

/** One home can hold billions of IPv6 addresses, so those count by network. */
function network(ip: string) {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.split('::').map((half) => half.split(':').filter(Boolean));
  const full = tail ? [...head, ...Array(Math.max(0, 8 - head.length - tail.length)).fill('0'), ...tail] : head;
  return full.slice(0, 4).map((x) => x.padStart(4, '0')).join(':');
}

/** A code for one visitor on one day. It cannot be turned back into an address. */
async function visitor(req: Request, env: Env) {
  const text = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', text.encode(env.SIGN_SPEAK_API_KEY || 'no key'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const day = new Date().toISOString().slice(0, 10);
  const mac = await crypto.subtle.sign('HMAC', key, text.encode(`${day}|${network(req.headers.get('cf-connecting-ip') ?? 'local')}`));
  return [...new Uint8Array(mac)].slice(0, 9).map((b) => b.toString(16).padStart(2, '0')).join('');
}

const spend = async (env: Env, req: Request, what: string, mine: number, all: number) =>
  desk<boolean>(env, 'spend', { what, who: await visitor(req, env), mine, all });

/** Sign-Speak is down, full or out of credit. The visitor does not pay for that. A bad offer or clip still counts. */
async function refund(env: Env, req: Request, what: string, res: Response) {
  if (res.status === 429 || res.status === 402 || res.status >= 500) await desk(env, 'refund', { what, who: await visitor(req, env) });
}

/** Asking "is it done yet" is free, so a loop is only slowed down, here in memory. */
const asked = new Map<string, { n: number; minute: number }>();
function tooFast(req: Request) {
  const who = req.headers.get('cf-connecting-ip') ?? 'local';
  const minute = Math.floor(Date.now() / 60_000);
  if (asked.size > 5000) asked.clear();
  const seen = asked.get(who);
  const n = seen?.minute === minute ? seen.n + 1 : 1;
  asked.set(who, { n, minute });
  return n > 200;
}

/* ---------- small helpers ---------- */

const id = (bytes = 9) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max) : '');

async function fields(req: Request) {
  if (Number(req.headers.get('content-length') ?? 0) > 20_000) return {};
  return ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
}

function hintFor(asked: Record<string, unknown>) {
  const letter = LETTERS.find((l) => l.id === asked.letter);
  const q = letter?.questions.find((x) => x.id === asked.q);
  return q ? `${q.hint} The question was: ${q.ask}` : clean(asked.ask, 240) || undefined;
}

/** Streams the clip straight through to Sign-Speak. It is never held or stored here. */
async function upload(env: Env, clip: ReadableStream, size: number, type: string) {
  const edge = `sign-here-${crypto.randomUUID()}`;
  const part = (s: string) => new TextEncoder().encode(s);
  // Sign-Speak wants `purpose` before the file.
  const head = part(`--${edge}\r\nContent-Disposition: form-data; name="purpose"\r\n\r\ninput\r\n--${edge}\r\nContent-Disposition: form-data; name="file"; filename="answer.${type.split('/')[1]}"\r\nContent-Type: ${type}\r\n\r\n`);
  const tail = part(`\r\n--${edge}--\r\n`);
  const { readable, writable } = new FixedLengthStream(head.length + size + tail.length);
  const pass = async () => {
    let out = writable.getWriter();
    await out.write(head);
    out.releaseLock();
    await clip.pipeTo(writable, { preventClose: true });
    out = writable.getWriter();
    await out.write(tail);
    await out.close();
  };
  const passing = pass().catch(() => {}); // if Sign-Speak answers early, its answer is what counts
  const res = await speak(env.SIGN_SPEAK_API_KEY, '/files', {
    method: 'POST', headers: { 'content-type': `multipart/form-data; boundary=${edge}` }, body: readable, duplex: 'half',
  } as RequestInit);
  await passing;
  return res;
}

/** Hangs up a call. If Sign-Speak does not take it now, the desk tries again. */
async function hangUp(env: Env, call: string, address: string) {
  const res = await speak(env.SIGN_SPEAK_API_KEY, address, { method: 'DELETE' }).catch(() => null);
  if (!res?.ok && res?.status !== 404) await desk(env, 'retry', { id: call });
}

/* ---------- the routes ---------- */

async function api(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const path = url.pathname.slice('/api'.length);
  const { method } = req;
  const post = method === 'POST';
  const key = env.SIGN_SPEAK_API_KEY;

  // Only this site may spend the key.
  if (method !== 'GET' && req.headers.get('origin') !== url.origin) return problem(403, 'wrong_site', 'Requests must come from this site.');

  if (path === '/health') return json({ ok: Boolean(key) });

  // A live call, step 1: a ticket. The one-use secret behind it stays on the server.
  if (post && path === '/call') {
    if (tooFast(req)) return SLOW();
    if (!(await spend(env, req, 'call', Number(env.CALLS_PER_VISITOR), Number(env.CALLS_PER_DAY)))) return LIMIT();
    const res = await speak(key, '/realtime/client_secrets', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sign-speak-beta': 'sign-activity-detection' },
      body: JSON.stringify({ session: SESSION, expires_after_seconds: 60 }),
    });
    if (!res.ok) { await refund(env, req, 'call', res); return refused(res); }
    const grant = (await res.json()) as { client_secret: { value: string }; ice_servers?: unknown };
    const ticket = id(15);
    await desk(env, 'hold', { id: ticket, secret: grant.client_secret.value, who: await visitor(req, env) });
    return json({ call: ticket, ice_servers: grant.ice_servers ?? [] });
  }

  // Step 2: the browser's offer goes to Sign-Speak, and the answer comes back.
  // Then its network candidates (PATCH), and hanging up (DELETE).
  const call = path.match(/^\/call\/([\w-]{20})$/)?.[1];
  if (call && post) {
    if (Number(req.headers.get('content-length') ?? 0) > 60_000) return problem(413, 'offer_size', 'This is not a call offer.');
    const secret = await desk<string | null>(env, 'take', { id: call });
    if (!secret) return problem(410, 'used', 'This call ticket is no longer valid.');
    const res = await speak(secret, '/realtime/calls', { method: 'POST', headers: { 'content-type': 'application/sdp' }, body: await req.text() });
    const address = res.status === 201 ? callAddress(res.headers.get('location')) : null;
    if (!address) {
      await desk(env, 'ended', { id: call });
      await refund(env, req, 'call', res);
      return refused(res);
    }
    if (!(await desk<boolean>(env, 'placed', { id: call, url: address }))) {
      await hangUp(env, call, address);
      return problem(410, 'hung_up', 'This call was already hung up.');
    }
    return new Response(await res.text(), { status: 201, headers: { 'content-type': 'application/sdp', 'cache-control': 'no-store' } });
  }
  if (call && (method === 'PATCH' || method === 'DELETE')) {
    const address = await desk<string | null>(env, method === 'PATCH' ? 'where' : 'ended', { id: call });
    if (address && method === 'DELETE') await hangUp(env, call, address);
    else if (address) await speak(key, address, { method, headers: { 'content-type': 'application/trickle-ice-sdpfrag' }, body: (await req.text()).slice(0, 20_000) }).catch(() => null);
    return new Response(null, { status: 204 });
  }

  // A second, slower and more careful reading. Step 1: the clip.
  if (post && path === '/read') {
    const type = (req.headers.get('content-type') ?? '').split(';')[0];
    if (!/^video\/(mp4|webm|quicktime)$/.test(type)) return problem(415, 'not_video', 'Send a video clip.');
    const size = Number(req.headers.get('content-length') ?? 0);
    if (!req.body || size < 1_000 || size > CLIP_BYTES) return problem(413, 'clip_size', 'The clip is empty or too long.');
    if (!(await spend(env, req, 'read', Number(env.READS_PER_VISITOR), Number(env.READS_PER_DAY)))) return LIMIT();
    const res = await upload(env, req.body, size, type);
    if (!res.ok) { await refund(env, req, 'read', res); return refused(res); }
    const file = (await res.json()) as { id: string };
    await desk(env, 'keep', { id: file.id });
    return json({ file: file.id }, 202);
  }

  // Step 2: once Sign-Speak has measured the clip, read it, told what was asked.
  const file = path.match(/^\/read\/(file_[\w-]{4,80})$/)?.[1];
  if (post && file) {
    if (tooFast(req)) return SLOW();
    const got = await speak(key, `/files/${file}`);
    if (!got.ok) return refused(got);
    const clip = (await got.json()) as { status: string; duration_sec?: number | null };
    if (clip.status === 'processing') return json({ status: 'processing' }, 202);
    if (clip.status !== 'ready' || typeof clip.duration_sec !== 'number' || clip.duration_sec > CLIP_SECONDS) {
      ctx.waitUntil?.(desk(env, 'toss', { id: file }));
      return problem(422, 'clip', 'I could not use that recording. Please sign it again, or type it.');
    }
    // The same clip can only ever start one reading, however often it is asked for.
    const res = await speak(key, '/sign/translations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': file },
      body: JSON.stringify({ model: 'iris.5.gaze', input: { file_id: file }, hint: hintFor(await fields(req)) }),
    });
    if (!res.ok) return refused(res);
    return json({ job: ((await res.json()) as { id: string }).id }, 202);
  }

  // Step 3: the result. The clip is deleted as soon as there is one.
  const job = path.match(/^\/read\/([\w-]{6,80})$/)?.[1];
  if (method === 'GET' && job) {
    if (tooFast(req)) return SLOW();
    const res = await speak(key, `/sign/translations/${job}`);
    if (!res.ok) return refused(res);
    const t = (await res.json()) as Record<string, unknown>;
    const from = url.searchParams.get('file') ?? '';
    if (['completed', 'failed', 'canceled'].includes(String(t.status)) && /^file_[\w-]{4,80}$/.test(from)) ctx.waitUntil?.(desk(env, 'toss', { id: from }));
    return json({ id: t.id, status: t.status, text: t.text ?? '', confidence: t.confidence ?? null, model: t.model, segments: t.segments ?? [] });
  }

  // Two readings of one answer, in other words. Do they say the same? "null" means that the browser has to decide.
  if (post && path === '/same') {
    const { ask, a, b } = await fields(req);
    const both = [a, b].map((text) => clean(text, ANSWER_LETTERS + 1));
    if (!env.AI || both.some((text) => !text || text.length > ANSWER_LETTERS)) return json({ same: null });
    if (!(await spend(env, req, 'check', Number(env.CHECKS_PER_VISITOR), Number(env.CHECKS_PER_DAY)))) return json({ same: null });
    return json({ same: await sameMeaning(env.AI, clean(ask, 240), both[0], both[1]) });
  }

  // A correction helps IRIS read the next signer. Sent only when the signer says yes.
  if (post && path === '/feedback') {
    const body = await fields(req);
    const segment = clean(body.segment_id, 80);
    if (!/^[\w-]{6,80}$/.test(segment)) return problem(400, 'segment', 'Unknown segment.');
    if (!(await spend(env, req, 'fix', 40, 400))) return LIMIT();
    const correction = clean(body.correction, 500);
    const res = await speak(key, '/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ segment_id: segment, rating: correction ? 'bad' : 'good', ...(correction ? { correction } : {}) }),
    });
    return res.ok ? json({ ok: true }) : refused(res);
  }

  // Reply links: the office answers in writing, the signer sees it in ASL.
  if (post && path === '/letters') {
    if (!(await spend(env, req, 'letter', 20, 500))) return LIMIT();
    const body = await fields(req);
    const made = { id: id(), key: id(18) };
    await desk(env, 'letter', { ...made, form: clean(body.form, 12), subject: clean(body.subject, 120), from: clean(body.from, 80) });
    return json({ ...made, url: `${url.origin}/r/${made.id}` }, 201);
  }

  const reply = path.match(/^\/letters\/([\w-]{8,24})(\/replies)?$/);
  if (reply && post && reply[2]) {
    const body = await fields(req);
    const booked = ['booked', 'working', 'question'].includes(String(body.booked)) ? String(body.booked) : '';
    const text = clean(body.text, 600);
    if (!text && !booked) return problem(400, 'empty', 'Write a reply first.');
    if (!(await spend(env, req, 'reply', 30, 1000))) return LIMIT();
    const said = await desk<string>(env, 'reply', { id: reply[1], by: clean(body.by, 80), booked, text });
    if (said === 'full') return problem(409, 'full', 'This letter already has ten replies. Please write to the sender.');
    if (said === 'ok') return json({ ok: true }, 201);
  }
  // They corrected their name. The office should see the new one.
  if (reply && post && !reply[2]) {
    const body = await fields(req);
    if (!(await spend(env, req, 'rename', 30, 1000))) return LIMIT();
    await desk(env, 'rename', { id: reply[1], key: clean(body.key, 40), from: clean(body.from, 80) });
    return json({ ok: true });
  }
  if (reply && method === 'GET' && !reply[2]) {
    const letter = await desk<Letter | null>(env, 'read', { id: reply[1], key: url.searchParams.get('key') });
    if (letter) return json(letter);
  }
  if (reply) return problem(404, 'gone', 'This letter is no longer here. Reply links work for 30 days.');

  return problem(404, 'not_found', 'Nothing here.');
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        const work = api(req, env, ctx, url);
        // Whoever closes the page stops waiting, but the work must go on: hanging up, or remembering which clip to delete.
        ctx.waitUntil(work.catch(() => {}));
        return await work;
      } catch (e) {
        console.error('api', url.pathname.split('/').slice(0, 3).join('/'), e instanceof Error ? e.message : 'unknown');
        return problem(500, 'internal', 'Something went wrong on our side. Your answers are still on your screen.');
      }
    }
    if (url.pathname.startsWith('/r/')) return env.ASSETS.fetch(new URL('/reply', url));
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
