// What the demo video shows, in order. tools/cut.mjs reads it.
// film shots: `from` and `to` are moments that tools/film.mjs wrote down, for example 'phase:check#2+0.5'.
// cards: `sign` is what the avatar signs on the card. `lines` is a piece of paper.
// Only real readings. If the two readings agreed about everything, that shot is left out. Nothing is staged.
export const STEPS = ['It asks', 'You sign', 'It signs back', 'You say yes'];

const SAMPLE = 'The sample signer is an AI avatar. IRIS 5 reads it live.';

export const shots = [
  {
    title: 'AI can write English from your signing.\n*Is it what you signed?*',
    text: 'You should be able to check that in your own language, before your name is under it.',
    sign: 'AI can write English from your signing. But is it what you signed? You should be able to check that in ASL, before your name is under it.',
    note: 'This video has no sound. The signing on these cards is AI, by Sign-Speak.',
    secs: 11,
  },
  { film: 'letter', from: 'intro', to: 'intro+9', say: '*Sign Here* does English paperwork in ASL.', note: 'The avatar tells you on the first page, in ASL.' },
  { film: 'letter', from: 'start-1.4', to: 'view:work', say: 'A sample signer asks a college for an interpreter.', note: SAMPLE },
  // Its second question. The first try is read as January 9th, the second one too, and the third one as January 19th.
  { film: 'letter', from: 'cue:Question 2 of 4-0.7', to: 'phase:listen#3', say: 'The avatar *asks*.', step: 1, note: SAMPLE },
  { film: 'letter', from: 'phase:listen#3', to: 'phase:check#3', say: 'You sign. IRIS 5 writes the English while you sign.', step: 2, note: SAMPLE },
  { film: 'letter', from: 'phase:check#3', to: 'cue:The sample signer signs NO#2+0.7', say: 'Then it signs the English *back to you*. It says January 9th. The signer meant the *19th*.', step: 3, note: 'This is a real misreading. Nothing here is staged.' },
  { film: 'letter', from: 'cue:The sample signer signs NO#2+0.7', to: 'phase:listen#4+0.6', say: 'So the signer says no, and signs it again, slower.', step: 4, note: SAMPLE },
  { film: 'letter', from: 'phase:check#5', to: 'phase:locked#2+1', say: 'The third try is right. *Only your yes* puts it on the letter.', step: 4, note: 'The second try is cut out. It was read as January 9th again.' },
  { film: 'letter', from: 'phase:choose#1', to: 'phase:check#9', say: 'Your clip is also read a second time. If the two do not agree, *you choose*, in ASL.', step: 3, note: SAMPLE },
  { film: 'own', from: 'pasted-0.4', to: 'pasted+4.4', say: 'It works with your own form, too. Paste the lines.' },
  { film: 'own', from: 'phase:check#1', to: 'phase:confirm#1+4.2', say: 'You can type. The avatar still signs it back, and the app checks that the day fits the date.', step: 3 },
  { film: 'letter', from: 'phase:rest', to: 'phase:rest+7', say: 'You also see the sentences that you did *not* write.', note: SAMPLE },
  { film: 'letter', from: 'phase:name', to: 'phase:signed+1.4', say: 'Your name goes on *last*.', step: 4, note: SAMPLE },
  { film: 'letter', from: 'view:done', to: 'view:done+4', say: 'The letter is ready to copy, email or print.' },
  { film: 'office', from: 'form', to: 'sent+2', speed: 2, say: 'Now the office fills in a form.', note: 'Typing, twice as fast' },
  { film: 'letter', from: 'answer+7.5', to: 'answer+19', say: 'And you see their answer in ASL.' },
  { film: 'letter', from: 'log', to: 'log+7.2', say: 'Reading and signing back run live, with the Sign-Speak API. You can look at every event.' },
  {
    title: 'Before your name goes on English, *see it in ASL.*',
    text: 'Made by a hearing designer who does not sign.\nNot yet tested with Deaf signers. Please tell me what to fix.',
    sign: 'Before your name goes on English, see it in ASL. A hearing designer made this. Deaf signers have not tested it yet. Please tell me what to fix.',
    note: 'Sign Here. Built with Sign-Speak: IRIS 5, the signing avatar and sign activity detection.',
    secs: 11.5,
  },
];
