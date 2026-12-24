// Sign Here: the server. It holds the Sign-Speak key, hands browsers one-use
// secrets, and keeps the reply links. It never stores signing video.
import { LETTERS } from '../public/lib/letters.js';

export interface Env {
  ASSETS: Fetcher;
  DATA: KVNamespace;
  SIGN_SPEAK_API_KEY: string;
  CALLS_PER_VISITOR: string;
  CALLS_PER_DAY: string;
  READS_PER_VISITOR: string;
  READS_PER_DAY: string;
}

const API = 'https://api.sign-speak.com/v1';
const DAY = 86_400;
const MONTH = 30 * DAY;

/** What every live call is allowed to do. The browser cannot change it. */
export const SESSION = {
  modalities: ['slr', 'slg'],
  slr: {
    model: 'iris.5.view', // best score on short everyday utterances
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

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });
const problem = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

async function speak(env: Env, path: string, init: RequestInit = {}) {
  return fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${env.SIGN_SPEAK_API_KEY}`, ...(init.headers as Record<string, string>) },
  });
}

/** Passes Sign-Speak's own error code through, without anything private. */
async function refused(res: Response) {
  const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
  const code = body?.error?.code ?? 'upstream';
  const busy = res.status === 429 || res.status === 503 || res.status === 402;
  return problem(busy ? 503 : 502, code, busy
    ? 'Sign-Speak is busy or out of credit right now. You can type your answer, or try again soon.'
    : 'Sign-Speak could not take this request. You can type your answer, or try again.');
}

async function visitor(req: Request) {
  const ip = req.headers.get('cf-connecting-ip') ?? 'local';
  const day = new Date().toISOString().slice(0, 10);
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${day}|${ip}`));
  return [...new Uint8Array(hash)].slice(0, 9).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Counts one use against a visitor cap and a daily cap. */
async function spend(env: Env, req: Request, what: string, perVisitor: number, perDay: number) {
  const day = new Date().toISOString().slice(0, 10);
  const keys = [`n:${what}:${day}:${await visitor(req)}`, `n:${what}:${day}`];
  const [mine, all] = (await Promise.all(keys.map((k) => env.DATA.get(k)))).map((v) => Number(v ?? 0));
  if (mine >= perVisitor || all >= perDay) return false;
  await Promise.all([mine, all].map((n, i) => env.DATA.put(keys[i], String(n + 1), { expirationTtl: 2 * DAY })));
  return true;
}

const LIMIT = () => problem(429, 'daily_limit', 'The free demo has reached its limit for today. You can still type your answers.');

function hintFor(url: URL) {
  const letter = LETTERS.find((l) => l.id === url.searchParams.get('letter'));
  const q = letter?.questions.find((x) => x.id === url.searchParams.get('q'));
  return q ? `${q.hint} The question was: ${q.ask}` : (url.searchParams.get('ask') ?? '').slice(0, 200) || undefined;
}

const id = (bytes = 9) => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

interface Stored { key: string; form: string; subject: string; from: string; at: number; replies: { at: number; by: string; booked: string; text: string }[] }

const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max) : '');

async function api(req: Request, env: Env, url: URL): Promise<Response> {
  const path = url.pathname.slice('/api'.length);
  const post = req.method === 'POST';

  // Only this site may spend the key.
  const origin = req.headers.get('origin');
  if (post && origin && new URL(origin).host !== url.host) return problem(403, 'wrong_site', 'Requests must come from this site.');

  if (path === '/health') return json({ ok: Boolean(env.SIGN_SPEAK_API_KEY) });

  // A one-use secret for one live call.
  if (post && path === '/call') {
    if (!(await spend(env, req, 'call', Number(env.CALLS_PER_VISITOR), Number(env.CALLS_PER_DAY)))) return LIMIT();
    const res = await speak(env, '/realtime/client_secrets', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sign-speak-beta': 'sign-activity-detection' },
      body: JSON.stringify({ session: SESSION, expires_after_seconds: 60 }),
    });
    if (!res.ok) return refused(res);
    const grant = (await res.json()) as { client_secret: unknown; ice_servers?: unknown };
    return json({ client_secret: grant.client_secret, ice_servers: grant.ice_servers ?? [] });
  }

  // A second, slower and more careful reading of the same clip, told what was asked.
  if (post && path === '/read') {
    const type = (req.headers.get('content-type') ?? '').split(';')[0];
    if (!/^video\/(mp4|webm|quicktime)$/.test(type)) return problem(415, 'not_video', 'Send a video clip.');
    const clip = new Uint8Array(await req.arrayBuffer());
    if (clip.byteLength < 1_000 || clip.byteLength > 12_000_000) return problem(413, 'clip_size', 'The clip is empty or too long.');
    if (!(await spend(env, req, 'read', Number(env.READS_PER_VISITOR), Number(env.READS_PER_DAY)))) return LIMIT();
    let binary = '';
    for (let i = 0; i < clip.length; i += 0x8000) binary += String.fromCharCode(...clip.subarray(i, i + 0x8000));
    const res = await speak(env, '/sign/translations', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ model: 'iris.5.gaze', input: { data: btoa(binary), mime_type: type }, hint: hintFor(url) }),
    });
    if (!res.ok) return refused(res);
    const job = (await res.json()) as { id: string; status: string };
    return json({ id: job.id, status: job.status }, 202);
  }

  const job = path.match(/^\/read\/([\w-]{6,80})$/);
  if (!post && job) {
    const res = await speak(env, `/sign/translations/${job[1]}`);
    if (!res.ok) return refused(res);
    const t = (await res.json()) as Record<string, unknown>;
    return json({ id: t.id, status: t.status, text: t.text ?? '', confidence: t.confidence ?? null, model: t.model, segments: t.segments ?? [] });
  }

  // A correction helps IRIS read the next signer. Sent only when the signer says yes.
  if (post && path === '/feedback') {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const segment = clean(body.segment_id, 80);
    if (!/^[\w-]{6,80}$/.test(segment)) return problem(400, 'segment', 'Unknown segment.');
    const correction = clean(body.correction, 500);
    const res = await speak(env, '/feedback', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ segment_id: segment, rating: correction ? 'bad' : 'good', ...(correction ? { correction } : {}) }),
    });
    return res.ok ? json({ ok: true }) : refused(res);
  }

  // Reply links: the office answers in writing, the signer sees it in ASL.
  if (post && path === '/letters') {
    if (!(await spend(env, req, 'letter', 20, 500))) return LIMIT();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const letter: Stored = {
      key: id(18), form: clean(body.form, 12), subject: clean(body.subject, 120), from: clean(body.from, 80), at: Date.now(), replies: [],
    };
    const slug = id();
    await env.DATA.put(`l:${slug}`, JSON.stringify(letter), { expirationTtl: MONTH });
    return json({ id: slug, key: letter.key, url: `${url.origin}/r/${slug}` }, 201);
  }

  const reply = path.match(/^\/letters\/([\w-]{8,24})(\/replies)?$/);
  if (reply) {
    const stored = await env.DATA.get<Stored>(`l:${reply[1]}`, 'json');
    if (!stored) return problem(404, 'gone', 'This letter is no longer here. Reply links work for 30 days.');
    if (post && reply[2]) {
      if (stored.replies.length >= 10) return problem(409, 'full', 'This letter already has ten replies. Please write to the sender.');
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const next = { at: Date.now(), by: clean(body.by, 80), booked: clean(body.booked, 20), text: clean(body.text, 600) };
      if (!next.text && !next.booked) return problem(400, 'empty', 'Write a reply first.');
      stored.replies.push(next);
      await env.DATA.put(`l:${reply[1]}`, JSON.stringify(stored), { expirationTtl: MONTH });
      return json({ ok: true }, 201);
    }
    if (!post && !reply[2]) {
      const mine = url.searchParams.get('key') === stored.key;
      return json({ form: stored.form, subject: stored.subject, from: stored.from, at: stored.at, ...(mine ? { replies: stored.replies } : {}) });
    }
  }

  return problem(404, 'not_found', 'Nothing here.');
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (e) {
        console.error('api', url.pathname, e instanceof Error ? e.message : 'unknown');
        return problem(500, 'internal', 'Something went wrong on our side. Your answers are still on your screen.');
      }
    }
    if (url.pathname.startsWith('/r/')) return env.ASSETS.fetch(new URL('/reply', url));
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
