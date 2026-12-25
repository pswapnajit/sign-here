// Runs the Durable Object from src/desk.ts in Node, with a database in memory.
// Used by tools/dev.mjs and the tests. It is not part of the deployed site.
import { DatabaseSync } from 'node:sqlite';

export function localDesk(Desk, env) {
  const db = new DatabaseSync(':memory:');
  const local = { alarm: null };
  const exec = (query, ...values) => {
    if (!values.length && /;\s*\S/.test(query)) { db.exec(query); return { toArray: () => [] }; }
    const rows = db.prepare(query).all(...values);
    return { toArray: () => rows.map((r) => ({ ...r })) };
  };
  local.desk = new Desk({ storage: { sql: { exec }, setAlarm: async (at) => { local.alarm = at; }, getAlarm: async () => local.alarm } }, env);
  /** What Cloudflare does when the time has come. */
  local.ring = () => { local.alarm = null; return local.desk.alarm(); };
  /** For the tests: how many rows a table has. */
  local.count = (table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  local.namespace = { idFromName: (name) => name, get: () => ({ fetch: (url, init) => local.desk.fetch(new Request(url, init)) }) };
  return local;
}

// Cloudflare has this stream built in. Node does not.
globalThis.FixedLengthStream ??= class extends TransformStream { constructor() { super(); } };
