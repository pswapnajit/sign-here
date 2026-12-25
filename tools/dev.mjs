// Local server: the real Worker code, the static files, a desk in memory,
// and /dev for the layout mock. Uses SIGN_SPEAK_API_KEY from .env if present.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const envFile = join(root, '.env');
const key = existsSync(envFile) ? (readFileSync(envFile, 'utf8').match(/^SIGN_SPEAK_API_KEY=(.+)$/m)?.[1] ?? '').trim() : '';
const { localDesk } = await import('../dev/desk.mjs');
const { cloudflare } = await import('./speak.mjs');
const { default: worker, Desk } = await import('../src/index.ts');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json', '.mp4': 'video/mp4', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png' };

// The same headers as the live site, so a blocked script or video shows up here first.
const HEADERS = Object.fromEntries(readFileSync(join(root, 'public/_headers'), 'utf8').split('\n').filter((l) => /^\s+\S/.test(l)).map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));

async function asset(pathname, range) {
  let p = decodeURIComponent(pathname);
  if (p === '/') p = '/index.html';
  if (p === '/reply') p = '/reply.html';
  const base = p.startsWith('/dev/') ? root : join(root, 'public');
  const file = normalize(join(base, p));
  if (!file.startsWith(root)) return new Response('no', { status: 403 });
  try {
    const body = await readFile(file);
    const headers = { ...HEADERS, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store', 'accept-ranges': 'bytes' };
    const m = range?.match(/bytes=(\d+)-(\d*)/);
    if (m) {
      const [a, b] = [Number(m[1]), m[2] ? Number(m[2]) : body.length - 1];
      return new Response(body.subarray(a, b + 1), { status: 206, headers: { ...headers, 'content-range': `bytes ${a}-${b}/${body.length}` } });
    }
    return new Response(body, { headers });
  } catch { return new Response('Not found', { status: 404 }); }
}

const vars = { SIGN_SPEAK_API_KEY: key, CALLS_PER_VISITOR: '500', CALLS_PER_DAY: '500', CALL_MINUTES: '10', CALL_MINUTES_PER_DAY: '600', CALL_MINUTES_PER_VISITOR: '600', READS_PER_VISITOR: '500', READS_PER_DAY: '500', CHECKS_PER_VISITOR: '500', CHECKS_PER_DAY: '500' };
const local = localDesk(Desk, vars);
const env = {
  ...vars, DESK: local.namespace, AI: key ? (await cloudflare()).env.AI : undefined, // made-up readings need no language model
  ASSETS: { fetch: (r) => asset(new URL(r instanceof Request ? r.url : r).pathname, r instanceof Request ? r.headers.get('range') : null) },
};
setInterval(() => { if (local.alarm && Date.now() >= local.alarm) local.ring(); }, 5000);
const port = Number(process.env.PORT ?? 5210);
http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const request = new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers, body: chunks.length ? Buffer.concat(chunks) : undefined });
  const out = req.url.startsWith('/dev/') ? await asset(new URL(request.url).pathname) : await worker.fetch(request, env, { waitUntil: (p) => p.catch(() => {}) });
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(port, () => console.log(`http://localhost:${port}  key: ${key ? 'yes' : 'no'}`));
