import test from 'node:test';
import assert from 'node:assert/strict';
import { LETTERS, compose, plainText, openQuestions, questionsFrom, customLetter, notHere, tidy, RIGHTS_LINE, madeWith } from '../public/lib/letters.js';

const interpreter = LETTERS.find((l) => l.id === 'interpreter');
const typed = { name: 'Maya Ortiz', to: 'Lakeside Community College', identity: 'Deaf' };
const answers = {
  purpose: { text: 'I have a biology class', locked: true },
  when: { text: 'It is every Tuesday at 2 pm.', locked: true },
  where: { text: 'Room 214 in the science building.', locked: false },
};

test('every answer line is exactly what the signer confirmed', () => {
  const lines = compose(interpreter, typed, answers);
  const signed = lines.filter((l) => l.kind === 'answer');
  assert.deepEqual(signed.map((l) => l.q), ['purpose', 'when']);
  for (const l of signed) assert.ok(tidy(answers[l.q].text) === l.text);
});

test('an unconfirmed answer never reaches the letter', () => {
  assert.ok(!plainText(compose(interpreter, typed, answers)).includes('214'));
  assert.deepEqual(openQuestions(interpreter, answers).map((q) => q.id), ['where', 'kind']);
});

test('the rest of the letter is the fixed template with typed names', () => {
  const text = plainText(compose(interpreter, typed, answers, { rights: true, replyUrl: 'https://example.test/r/1' }));
  assert.match(text, /^Hello Lakeside Community College,/);
  assert.match(text, /I am Deaf and I use American Sign Language/);
  assert.ok(text.includes(RIGHTS_LINE));
  assert.match(text, /reply here in one minute: https:\/\/example\.test\/r\/1/);
  assert.match(text, /Thank you,\nMaya Ortiz/);
  assert.ok(!plainText(compose(interpreter, typed, answers)).includes('Disabilities Act'));
});

test('tidy only touches the edges', () => {
  assert.equal(tidy('  i need   a deaf interpreter '), 'I need a deaf interpreter.');
  assert.equal(tidy('Is that ok?'), 'Is that ok?');
  assert.equal(tidy(''), '');
});

test('pasted lines become questions', () => {
  const { questions, refused, dropped } = questionsFrom('1. Reason for absence: ______\n2) When will your child return?\n\n- Teacher name');
  assert.equal(refused, null);
  assert.equal(dropped, 0);
  assert.deepEqual(questions.map((q) => q.label), ['Reason for absence', 'When will your child return', 'Teacher name']);
  assert.equal(questions[0].ask, 'Please tell me: reason for absence.');
  assert.equal(questions[1].ask, 'When will your child return?');
  assert.equal(questions[1].needs, 'when');
  assert.equal(customLetter(questions).questions.length, 3);
});

test('long lists are cut at eight and say so', () => {
  assert.equal(questionsFrom(Array.from({ length: 11 }, (_, i) => `Question ${i}?`).join('\n')).dropped, 3);
});

test('topics that need a person are refused', () => {
  assert.equal(notHere('Describe your symptoms'), 'medical care');
  assert.equal(notHere('Statement to the police officer'), 'the police or a court');
  assert.equal(notHere('Loan amount requested'), 'a loan or credit');
  assert.equal(notHere('Call 911'), 'an emergency');
  assert.equal(notHere('What is broken?'), null);
  for (const l of LETTERS) for (const q of l.questions) assert.equal(notHere(q.ask), null);
});

test('question ids are unique inside each letter', () => {
  for (const l of LETTERS) assert.equal(new Set(l.questions.map((q) => q.id)).size, l.questions.length);
});

test('the last line only claims what happened', () => {
  const signed = { how: 'signed', seen: true };
  assert.match(madeWith([signed, signed]) ?? '', /I signed my answers in ASL and checked them/);
  assert.match(madeWith([signed, { how: 'typed', seen: true }]) ?? '', /^I checked my answers in ASL/);
  assert.equal(madeWith([signed, { how: 'signed', seen: false }]), null);
  assert.equal(madeWith([]), null);
});
