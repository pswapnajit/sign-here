// How well does English survive the trip English -> avatar signing -> IRIS 5 -> English?
// This tests the software path without filming anyone. It is not a test with Deaf
// signers, and the README says so.
//   npm run roundtrip                 every sample clip, every model
//   npm run roundtrip -- --hint       also tells the model which question was asked
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LETTERS } from '../public/lib/letters.js';
import { compare, factKey, facts } from '../public/lib/check.js';
import { job, pool, root } from './speak.mjs';

const manifest = JSON.parse(readFileSync(join(root, 'public/clips/manifest.json'), 'utf8'));
const clips = Object.entries(manifest.sample);
const models = ['iris.5.glimpse', 'iris.5.glance', 'iris.5.view', 'iris.5.gaze'];
const withHint = process.argv.includes('--hint');
const hintFor = (name) => {
  const [l, q] = name.split('-');
  const found = LETTERS.find((x) => x.id === l)?.questions.find((x) => x.id === q);
  return found ? `${found.hint} The question was: ${found.ask}` : undefined;
};

const runs = clips.flatMap(([name, c]) => models.map((model) => ({ name, c, model })));
const rows = await pool(runs, 4, async ({ name, c, model }) => {
  const data = readFileSync(join(root, 'public', c.src)).toString('base64');
  try {
    const t = await job('/sign/translations', { model, input: { data, mime_type: 'video/mp4' }, ...(withHint ? { hint: hintFor(name) } : {}) }, 700);
    const got = (t.text ?? '').trim();
    const details = facts(c.text).map(factKey);
    const kept = facts(got).map(factKey);
    return { name, model, said: c.text, got, agree: compare(c.text, got).agree, details: details.length, kept: details.filter((d) => kept.includes(d)).length, confidence: t.confidence, ms: t.ms };
  } catch (e) { return { name, model, said: c.text, got: '', error: e.message }; }
});

for (const [name, c] of clips) {
  console.log(`\n${name}: ${c.text}`);
  for (const r of rows.filter((x) => x.name === name)) console.log(`  ${r.model.padEnd(15)} ${r.agree ? 'same ' : 'DIFF '} ${String(r.confidence ?? '').slice(0, 4).padEnd(5)} ${String(r.ms ?? '').padStart(6)} ms  ${r.got || r.error}`);
}
console.log('\nmodel            same   details kept');
for (const m of models) {
  const mine = rows.filter((r) => r.model === m && !r.error);
  console.log(`  ${m.padEnd(15)} ${mine.filter((r) => r.agree).length}/${mine.length}   ${mine.reduce((n, r) => n + r.kept, 0)}/${mine.reduce((n, r) => n + r.details, 0)}`);
}
if (!existsSync(join(root, 'work'))) mkdirSync(join(root, 'work'));
writeFileSync(join(root, `work/roundtrip${withHint ? '-hint' : ''}.json`), JSON.stringify(rows, null, 1));
