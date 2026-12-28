// Renders every prepared clip with Sign-Speak's avatar, once, and keeps it.
// The site then plays the questions instantly, even when a live call is slow.
//   npm run clips            renders what is new or changed
//   npm run clips -- --plan  only lists what it would render
//   npm run clips -- ask/    renders only the clips whose name starts so
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { LETTERS } from '../public/lib/letters.js';
import { HOST, SAMPLE, job, pool, root, signer } from './speak.mjs';

/** What the sample signer says. Recognition has to earn every word of it. */
export const SAMPLE_ANSWERS = {
  'interpreter-purpose': 'I have a biology class at the college.',
  'interpreter-when': 'The class is on Tuesday, January 19, at 2 pm.',
  'interpreter-where': 'It is in the science building, room 214.',
  'interpreter-kind': 'I want an interpreter in person, not on video.',
  'interpreter-more': 'Please book the same interpreter every week.',
  // One short sign alone is over in 0.2 seconds, and no model can read that.
  yes: 'Yes, that is right.',
  no: 'No, that is wrong.',
  one: 'Number one.',
  two: 'Number two.',
};
/** The page itself, in ASL. Short sentences, because the avatar signs one at a time. */
const UI = {
  intro: 'This is Sign Here. I help you write a letter in English. I ask you a question in ASL. You sign your answer. I write it in English, and then I sign the English back to you. No answer goes on the letter until you say yes. Your name goes on last. You can ask for an interpreter, ask your landlord for a repair, or use your own questions.',
  limits: 'This does not replace an interpreter. The first letter helps you ask for one. You decide. Nothing changes the English after you say yes, and I do not send anything for you. The signing is AI and it can be wrong, so check every answer. Do not use this for an emergency, medical decisions, the police, court or loans.',
  setup: 'First, please type some names. Names are safer to type. You will sign the rest.',
  consent: 'Your video and your words go to a company named Sign-Speak. Their AI reads ASL and signs ASL. They can keep both and use them to improve their AI. A copy of your video passes through our server. We do not save it. When I read your answer twice, a second AI compares the two. It does not change your words and it does not keep them. Make sure nobody else is in the video. If you agree, check the box.',
  unread: 'I could not read that. That is my mistake, not yours. Please sign it again, or type it.',
  two: 'I read your answer in two ways. Watch one, then two. Then sign which one you meant. If both are wrong, sign neither.',
  when: 'I do not see a day or a time. Is that right?',
  person: 'In English I had to choose between he and she. ASL does not show that. Please check that word. Then sign yes or no.',
  day: 'The day and the date do not fit together. Please look at them again. Then sign yes or no.',
  confirm: 'Is this what you mean? Sign yes or no, or press a button.',
  done: 'Your letter is ready. You can copy it, email it or print it. You can also watch the whole letter in ASL.',
  extras: 'Your answers are on the letter. Do you want to add anything else? You can add a link, so they can answer you. You can mention your rights. You can say that you wrote this in ASL. Check the boxes you want, and then press Go on.',
  rest: 'Now I will sign the sentences that were on the form. You did not write them, so please watch.',
  name: 'Do you want to put your name on this letter? Sign yes or no, or press a button.',
  change: 'What do you want to change? Press that line.',
  refused: 'I cannot help with that here. Please ask a person or an interpreter. If you need help now, contact emergency services. You can also change your answer.',
  paused: 'I paused. The camera is off. Press Continue when you are ready.',
  busy: 'The live line is not ready. You can still sign. Press Start, sign your answer, and then press I am done. I will read the recording.',
  offline: 'The live line is not connected, so I cannot sign your answer now. You can wait and press Watch again, or you can read the English.',
  answered: 'They answered your letter. Press the button to see the answer in ASL.',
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
const only = process.argv.slice(2).find((x) => !x.startsWith('-'));
const todo = wanted.filter((w) => !same(w) && (!only || `${w.group}/${w.name}`.startsWith(only)));
console.log(`${wanted.length} clips, ${todo.length} to render`);
if (process.argv.includes('--plan') || !todo.length) { todo.forEach((t) => console.log(`  ${t.group}/${t.name}: ${t.text}`)); process.exit(0); }

const model = await signer();
console.log('avatar model:', model);

await pool(todo, 6, async (w) => {
  const j = await job('/sign/generations', { model, input: { text: w.text }, size: '720p', ...w.look });
  const got = join(raw, `${w.group}-${w.name}.mp4`);
  writeFileSync(got, Buffer.from(await (await fetch(j.output.url)).arrayBuffer()));
  const src = `/clips/${w.group}-${w.name}.mp4`;
  const out = join(root, 'public', src);
  rmSync(out, { force: true });
  // Even sizes, because H.264 needs them. Smaller files for slow connections. The sample signer keeps more detail, because it is read by the model.
  execFileSync('ffmpeg', ['-v', 'error', '-i', got, '-an', '-vf', 'crop=trunc(iw/2)*2:trunc(ih/2)*2', '-c:v', 'libx264', '-preset', 'slow', '-crf', w.group === 'sample' ? '20' : '26', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out]);
  manifest[w.group][w.name] = { src, text: w.text, avatar: w.look.avatar, id: j.id, seconds: j.output.duration_sec ?? null };
  writeFileSync(file, `${JSON.stringify(manifest, null, 1)}\n`);
  console.log(`  ${w.group}/${w.name}  ${j.ms} ms`);
});
