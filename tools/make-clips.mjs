// Renders every prepared clip with Sign-Speak's avatar, once, and keeps it.
// The site then plays the questions instantly, even when a live call is slow.
//   npm run clips            renders what is new or changed
//   npm run clips -- --plan  only lists what it would render
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LETTERS } from '../public/lib/letters.js';
import { job, pool, root, speak } from './speak.mjs';

const HOST = { avatar: 'v2-subject-2', background: 'solid', background_color: '#12324A' }; // the one who asks
const SAMPLE = { avatar: 'v2-subject-1', background: 'original' }; // the sample signer who answers

/** What the sample signer says. Recognition has to earn every word of it. */
export const SAMPLE_ANSWERS = {
  'interpreter-purpose': 'I have a biology class at the college.',
  'interpreter-when': 'The class is on Tuesday, January 12, at 2 pm.',
  'interpreter-where': 'It is in the science building, room 214.',
  'interpreter-kind': 'I want an interpreter in person, not on video.',
  'interpreter-more': 'Please book the same interpreter every week.',
  yes: 'Yes.',
  no: 'No.',
};
const UI = {
  intro: 'This is Sign Here. I ask you a question in ASL. You sign your answer. I write it in English, and I sign it back to you. Nothing goes on the letter until you say yes.',
};

const wanted = [
  ...LETTERS.flatMap((l) => l.questions.map((q) => ({ group: 'ask', name: `${l.id}-${q.id}`, text: q.ask, look: HOST }))),
  ...Object.entries(UI).map(([name, text]) => ({ group: 'ui', name, text, look: HOST })),
  ...Object.entries(SAMPLE_ANSWERS).map(([name, text]) => ({ group: 'sample', name, text, look: SAMPLE })),
];

const dir = join(root, 'public/clips');
const raw = join(root, 'work/raw');
mkdirSync(raw, { recursive: true });
const file = join(dir, 'manifest.json');
const manifest = { ask: {}, ui: {}, sample: {}, ...(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}) };
const same = (w) => { const m = manifest[w.group][w.name]; return m?.text === w.text && m.avatar === w.look.avatar && existsSync(join(root, 'public', m.src)); };
const todo = wanted.filter((w) => !same(w));
console.log(`${wanted.length} clips, ${todo.length} to render`);
if (process.argv.includes('--plan') || !todo.length) { todo.forEach((t) => console.log(`  ${t.group}/${t.name}: ${t.text}`)); process.exit(0); }

const models = (await speak('/models')).data;
const signer = process.env.SLG_MODEL ?? models.find((m) => /^slg/.test(m.id) && (m.status ?? 'active') === 'active')?.id;
console.log('avatar model:', signer);

await pool(todo, 3, async (w) => {
  const j = await job('/sign/generations', { model: signer, input: { text: w.text }, size: '720p', ...w.look });
  const got = join(raw, `${w.group}-${w.name}.mp4`);
  writeFileSync(got, Buffer.from(await (await fetch(j.output.url)).arrayBuffer()));
  const src = `/clips/${w.group}-${w.name}.mp4`;
  const out = join(root, 'public', src);
  rmSync(out, { force: true });
  // Smaller files for slow connections. The sample signer keeps more detail, because it is read by the model.
  execFileSync('ffmpeg', ['-v', 'error', '-i', got, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', w.group === 'sample' ? '20' : '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
  manifest[w.group][w.name] = { src, text: w.text, avatar: w.look.avatar, id: j.id, seconds: j.output.duration_sec ?? null };
  writeFileSync(file, `${JSON.stringify(manifest, null, 1)}\n`);
  console.log(`  ${w.group}/${w.name}  ${j.ms} ms`);
});
