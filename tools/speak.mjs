// Small helpers for the tools: the key, requests with retries, job polling, and the language model.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = join(root, '.env');
const key = process.env.SIGN_SPEAK_API_KEY ?? (existsSync(envFile) ? readFileSync(envFile, 'utf8').match(/^SIGN_SPEAK_API_KEY=(.+)$/m)?.[1]?.trim() : '');

/** The avatar that asks, and the sample signer that answers. */
export const HOST = { avatar: 'v2-subject-2', background: 'solid', background_color: '#12324A' };
export const SAMPLE = { avatar: 'v2-subject-1', background: 'original' };

/** The avatar model that this key can use. */
export const signer = async () => process.env.SLG_MODEL ?? (await speak('/models')).data.find((m) => /^slg/.test(m.id) && (m.status ?? 'active') === 'active')?.id;

/** What the live site has at Cloudflare, through your own login there. Without one, the language model is missing and the rules decide. */
export const cloudflare = () => import('wrangler').then((w) => w.getPlatformProxy({ configPath: join(root, 'wrangler.toml'), persist: false }))
  .catch((e) => { console.log(`No language model: ${e.message}`); return { env: {}, dispose: async () => {} }; });

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function speak(path, body, method = body ? 'POST' : 'GET') {
  if (!key) { console.error('No SIGN_SPEAK_API_KEY in .env yet.'); process.exit(1); }
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`https://api.sign-speak.com/v1${path}`, {
      method, headers: { authorization: `Bearer ${key}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body),
    });
    if (res.ok) return res.status === 204 ? null : res.json();
    const problem = await res.json().catch(() => ({}));
    if ((res.status === 429 || res.status >= 500) && attempt < 5) { await sleep(1500 * 2 ** attempt); continue; }
    throw new Error(`${method} ${path}: ${res.status} ${problem.error?.code ?? ''} ${problem.error?.message ?? ''}`);
  }
}

/** Creates a job and waits for it. */
export async function job(path, body, everyMs = 1500) {
  const started = performance.now();
  let j = await speak(path, body);
  while (!['completed', 'failed', 'canceled'].includes(j.status)) { await sleep(everyMs); j = await speak(`${path}/${j.id}`); }
  if (j.status !== 'completed') throw new Error(`${path} ${j.status}: ${j.error?.message ?? ''}`);
  return { ...j, ms: Math.round(performance.now() - started) };
}

/** Runs tasks a few at a time. */
export async function pool(items, size, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: size }, async () => { while (i < items.length) { const n = i++; out[n] = await fn(items[n], n); } }));
  return out;
}
