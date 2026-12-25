// One small desk for the whole site (a Durable Object). It counts uses, hangs up
// calls that run too long, throws away clips once they were read, and keeps the
// reply letters. It does one thing at a time, so a burst of requests cannot slip
// past a limit, and two replies cannot erase each other.
import { speak } from './speak.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const MONTH = 30 * DAY;
/** A clip that nobody came back for. */
const CLIP_MS = 10 * MINUTE;

export interface DeskEnv { SIGN_SPEAK_API_KEY: string; CALL_MINUTES: string; CALL_MINUTES_PER_DAY: string; CALL_MINUTES_PER_VISITOR: string }
export interface Reply { at: number; by: string; booked: string; text: string }
export interface Letter { form: string; subject: string; from: string; at: number; replies?: Reply[] }

const midnight = () => Math.floor(Date.now() / DAY) * DAY; // UTC

export class Desk {
  #state: DurableObjectState;
  #env: DeskEnv;

  constructor(state: DurableObjectState, env: DeskEnv) {
    this.#state = state;
    this.#env = env;
    state.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS uses (day INTEGER, what TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, what, who));
      CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, who TEXT, secret TEXT, url TEXT, made INTEGER, started INTEGER, ends INTEGER, ended INTEGER);
      CREATE TABLE IF NOT EXISTS clips (id TEXT PRIMARY KEY, at INTEGER);
      CREATE TABLE IF NOT EXISTS letters (id TEXT PRIMARY KEY, key TEXT, form TEXT, subject TEXT, sender TEXT, at INTEGER);
      CREATE TABLE IF NOT EXISTS replies (letter TEXT, at INTEGER, sender TEXT, booked TEXT, text TEXT);
    `);
  }

  async fetch(req: Request): Promise<Response> {
    const job = new URL(req.url).pathname.slice(1);
    const body = (await req.json()) as any;
    const jobs: Record<string, (b: any) => unknown> = {
      spend: (b) => this.spend(b), refund: (b) => this.refund(b),
      hold: (b) => this.hold(b), take: (b) => this.take(b), placed: (b) => this.placed(b), where: (b) => this.where(b), ended: (b) => this.ended(b), retry: (b) => this.retry(b),
      keep: (b) => this.keep(b), toss: (b) => this.toss(b), letter: (b) => this.letter(b), rename: (b) => this.rename(b), read: (b) => this.read(b), reply: (b) => this.reply(b),
    };
    if (!Object.hasOwn(jobs, job)) return new Response(null, { status: 404 });
    return Response.json((await jobs[job](body)) ?? null);
  }

  #all<T = Record<string, any>>(query: string, ...values: (string | number | null)[]) {
    return this.#state.storage.sql.exec(query, ...values).toArray() as T[];
  }

  /* ---------- limits ---------- */

  /** Counts one use, or says no. */
  async spend({ what, who, mine, all }: { what: string; who: string; mine: number; all: number }) {
    const day = midnight();
    this.#all('DELETE FROM uses WHERE day < ?', day);
    const used = (w: string) => Number(this.#all('SELECT n FROM uses WHERE day = ? AND what = ? AND who = ?', day, what, w)[0]?.n ?? 0);
    if (used(who) >= mine || used('everyone') >= all) return false;
    if (what === 'call' && this.#spent(who)) return false;
    for (const w of [who, 'everyone']) this.#all('INSERT INTO uses VALUES (?, ?, ?, 1) ON CONFLICT DO UPDATE SET n = n + 1', day, what, w);
    await this.#wake();
    return true;
  }

  /** Sign-Speak could not do it, so this use did not happen. */
  refund({ what, who }: { what: string; who: string }) {
    this.#all("UPDATE uses SET n = n - 1 WHERE day = ? AND what = ? AND who IN (?, 'everyone') AND n > 0", midnight(), what, who);
  }

  /** Are today's minutes gone, for everybody or for this visitor? An open call counts in full until it ends. */
  #spent(who: string) {
    const [m] = this.#all(`SELECT SUM(COALESCE(ended, ends) - started) AS everyone,
      SUM(CASE WHEN who = ? THEN COALESCE(ended, ends) - started END) AS mine FROM calls WHERE started >= ?`, who, midnight());
    return Number(m.everyone ?? 0) >= Number(this.#env.CALL_MINUTES_PER_DAY) * MINUTE
      || Number(m.mine ?? 0) >= Number(this.#env.CALL_MINUTES_PER_VISITOR) * MINUTE;
  }

  /* ---------- live calls ---------- */

  /** Keeps the one-use secret of a call here, so the browser never sees it. */
  hold({ id, secret, who }: { id: string; secret: string; who: string }) {
    this.#all('DELETE FROM calls WHERE made < ?', Date.now() - 2 * DAY);
    this.#all('INSERT INTO calls (id, who, secret, made) VALUES (?, ?, ?, ?)', id, who, secret, Date.now());
  }

  /** Hands the secret out once, and starts the clock. Somebody may hold many tickets, so the minutes count here too. */
  async take({ id }: { id: string }) {
    const [call] = this.#all('SELECT secret, who FROM calls WHERE id = ? AND secret IS NOT NULL', id);
    if (!call || this.#spent(call.who)) return null;
    const now = Date.now();
    this.#all('UPDATE calls SET secret = NULL, started = ?, ends = ? WHERE id = ?', now, now + Number(this.#env.CALL_MINUTES) * MINUTE, id);
    await this.#wake();
    return call.secret as string;
  }

  /** Says whether anybody is still there. They may have hung up in the meantime. */
  placed({ id, url }: { id: string; url: string }) {
    this.#all('UPDATE calls SET url = ? WHERE id = ?', url, id);
    return Boolean(this.where({ id }));
  }

  where({ id }: { id: string }) {
    return this.#all('SELECT url FROM calls WHERE id = ? AND ended IS NULL', id)[0]?.url ?? null;
  }

  ended({ id }: { id: string }) {
    const url = this.where({ id });
    this.#all('UPDATE calls SET ended = MIN(ends, ?) WHERE id = ? AND ended IS NULL', Date.now(), id);
    return url;
  }

  /** Sign-Speak did not take the hang-up, so the alarm tries again. */
  async retry({ id }: { id: string }) {
    this.#all('UPDATE calls SET ends = ended, ended = NULL WHERE id = ? AND ended IS NOT NULL', id);
    await this.#wake();
  }

  /* ---------- clips that Sign-Speak is reading ---------- */

  async keep({ id }: { id: string }) {
    this.#all('INSERT OR REPLACE INTO clips VALUES (?, ?)', id, Date.now());
    await this.#wake();
  }

  /** Deletes a clip at Sign-Speak. If that fails, the alarm tries again. */
  async toss({ id }: { id: string }) {
    const res = await speak(this.#env.SIGN_SPEAK_API_KEY, `/files/${id}`, { method: 'DELETE' }).catch(() => null);
    if (res?.ok || res?.status === 404) this.#all('DELETE FROM clips WHERE id = ?', id);
  }

  /* ---------- reply letters ---------- */

  async letter({ id, key, form, subject, from }: { id: string; key: string; form: string; subject: string; from: string }) {
    this.#all('INSERT INTO letters VALUES (?, ?, ?, ?, ?, ?)', id, key, form, subject, from, Date.now());
    await this.#wake();
  }

  rename({ id, key, from }: { id: string; key: string; from: string }) {
    this.#all('UPDATE letters SET sender = ? WHERE id = ? AND key = ?', from, id, key);
  }

  /** The replies are only for the one who holds the key. */
  read({ id, key }: { id: string; key: string | null }): Letter | null {
    const [l] = this.#all('SELECT * FROM letters WHERE id = ? AND at > ?', id, Date.now() - MONTH);
    if (!l) return null;
    const letter: Letter = { form: l.form, subject: l.subject, from: l.sender, at: l.at };
    if (key === l.key) letter.replies = this.#all<Reply>('SELECT at, sender AS "by", booked, text FROM replies WHERE letter = ? ORDER BY at', id);
    return letter;
  }

  reply({ id, by, booked, text }: { id: string; by: string; booked: string; text: string }) {
    if (!this.read({ id, key: null })) return 'gone';
    if (Number(this.#all('SELECT COUNT(*) AS n FROM replies WHERE letter = ?', id)[0].n) >= 10) return 'full';
    this.#all('INSERT INTO replies VALUES (?, ?, ?, ?, ?)', id, Date.now(), by, booked, text);
    return 'ok';
  }

  /* ---------- the clock ---------- */

  /** Sets one alarm for whatever is due next. It can come forward, but nobody's visit may push it back. */
  async #wake() {
    const [{ due }] = this.#all(`SELECT MIN(t) AS due FROM (
      SELECT MIN(ends) AS t FROM calls WHERE started IS NOT NULL AND ended IS NULL
      UNION ALL SELECT MIN(at) + ${CLIP_MS} FROM clips
      UNION ALL SELECT MIN(at) + ${MONTH} FROM letters
      UNION ALL SELECT MIN(day) + ${DAY} FROM uses)`);
    if (!due) return;
    const at = Math.max(Number(due), Date.now() + 15_000);
    const set = await this.#state.storage.getAlarm();
    if (set === null || at < set) await this.#state.storage.setAlarm(at);
  }

  /** Hangs up calls that ran too long, and forgets what is no longer needed. */
  async alarm() {
    const now = Date.now();
    for (const { id, url, ends } of this.#all('SELECT id, url, ends FROM calls WHERE started IS NOT NULL AND ended IS NULL AND ends <= ?', now)) {
      const res = url ? await speak(this.#env.SIGN_SPEAK_API_KEY, url, { method: 'DELETE' }).catch(() => null) : null;
      if (!url || res?.ok || res?.status === 404 || now - ends > 10 * MINUTE) this.#all('UPDATE calls SET ended = ends WHERE id = ?', id);
    }
    for (const { id } of this.#all('SELECT id FROM clips WHERE at <= ?', now - CLIP_MS)) await this.toss({ id });
    this.#all('DELETE FROM clips WHERE at < ?', now - DAY);
    this.#all('DELETE FROM uses WHERE day < ?', midnight());
    this.#all('DELETE FROM calls WHERE made < ? AND (started IS NULL OR ended IS NOT NULL)', midnight());
    this.#all('DELETE FROM replies WHERE letter IN (SELECT id FROM letters WHERE at <= ?)', now - MONTH);
    this.#all('DELETE FROM letters WHERE at <= ?', now - MONTH);
    await this.#wake();
  }
}
