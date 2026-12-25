import test from 'node:test';
import assert from 'node:assert/strict';
import { LETTERS, compose, plainText, toSign, openQuestions, questionsFrom, customLetter, subjectOf, notHere, tidy, RIGHTS_LINE, madeWith } from '../public/lib/letters.js';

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
  assert.deepEqual(dropped, []);
  assert.deepEqual(questions.map((q) => q.label), ['Reason for absence', 'When will your child return?', 'Teacher name']);
  assert.equal(questions[0].ask, 'Please tell me: reason for absence.');
  assert.equal(questions[1].ask, 'When will your child return?');
  assert.equal(questions[1].needs, 'when');
  assert.equal(customLetter(questions).questions.length, 3);
});

test('a pasted line is asked in full, and its label ends with a whole word', () => {
  const ask = (/** @type {string} */ line) => questionsFrom(line).questions[0].ask;
  const line = 'Please describe any changes at home or at school that may affect how your child learns this year';
  const { questions, long } = questionsFrom(line);
  assert.equal(questions[0].ask, `Please tell me: ${line.replace('P', 'p')}.`);
  assert.equal(questions[0].label, 'Please describe any changes at home or at school that may affect how your child…');
  assert.deepEqual(long, []);
  // Forms often leave out the question mark.
  assert.deepEqual(['Does your child have allergies', 'Who can pick up your child.', 'What is the best way to reach you:'].map(ask), ['Does your child have allergies?', 'Who can pick up your child?', 'What is the best way to reach you?']);
  assert.deepEqual(['IEP meeting date', 'Name of doctor, if any.'].map(ask), ['Please tell me: IEP meeting date.', 'Please tell me: name of doctor, if any.']);
});

test('a whole paragraph is not a question', () => {
  const paragraph = 'We want to know more about your child. '.repeat(7).trim();
  assert.deepEqual(questionsFrom(`${paragraph}\nTeacher name`).long, [paragraph]);
});

test('a printed form loses its numbers, boxes and blanks', () => {
  const asks = (/** @type {string} */ text) => questionsFrom(text).questions.map((q) => q.ask);
  assert.deepEqual(asks("STUDENT'S NAME: ________ Grade: ____"), ["Please tell me: student's name.", 'Please tell me: grade.']);
  assert.deepEqual(asks('(4) Did your child see a doctor? Yes / No'), ['Did your child see a doctor?']);
  assert.deepEqual(asks('Will your child ride the bus?  \u2610 Yes  \u2610 No'), ['Will your child ride the bus?']);
  assert.deepEqual(asks('Reason: \u2610 Sick \u2610 Trip \u2610 Other'), ['Please tell me: reason: Sick, Trip, Other.']);
  assert.deepEqual(asks('a) Reason for absence\nb. Teacher name\n\u2013 Room\nQ4: Who can we call'), ['Please tell me: reason for absence.', 'Please tell me: teacher name.', 'Please tell me: room.', 'Who can we call?']);
});

test('what a form tells people to do is not asked, and not left out in silence', () => {
  const { questions, orders } = questionsFrom('ABSENCE FORM\nTeacher name\nDo not write below this line.\nWhen you are done, return this form.\nParent signature ________ Date ________\nReturn date\nWhen will your child return?\nWhen your child is sick, who can we call');
  assert.deepEqual(questions.map((q) => q.label), ['Teacher name', 'Date', 'Return date', 'When will your child return?', 'When your child is sick, who can we call?']);
  assert.deepEqual(orders, ['Absence form', 'Do not write below this line.', 'When you are done, return this form.', 'Parent signature']);
});

test('answers to a form can say which form it is, and who gets them', () => {
  const { questions } = questionsFrom('When will your child return?\nTeacher name');
  const letter = customLetter(questions);
  const said = { q1: { text: 'On Monday.', locked: true }, q2: { text: 'Dana Brooks.', locked: true } };
  assert.deepEqual([subjectOf(letter, { title: ' Absence form ' }), subjectOf(letter, {}), subjectOf(interpreter, { title: 'x' })], ['Absence form', 'My answers', interpreter.subject]);
  const lines = compose(letter, { name: 'Maya Ortiz', to: 'Lakeside Elementary School' }, said);
  assert.equal(plainText(lines), 'Hello Lakeside Elementary School,\n\nWhen will your child return? On Monday.\n\nTeacher name: Dana Brooks.\n\nThank you,\nMaya Ortiz');
  assert.deepEqual(toSign(lines).slice(1, 3), ['When will your child return? On Monday.', 'Teacher name. Dana Brooks.']);
  assert.ok(!plainText(compose(letter, { name: 'Maya Ortiz' }, said)).includes('Hello'));
});

test('long lists are cut at eight, and name what is left out', () => {
  const { questions, dropped } = questionsFrom(Array.from({ length: 11 }, (_, i) => `Question ${i + 1}?`).join('\n'));
  assert.equal(questions.length, 8);
  assert.deepEqual(dropped, ['Question 9?', 'Question 10?', 'Question 11?']);
  assert.deepEqual(customLetter(questions, dropped).dropped, dropped);
});

test('the name is a line of its own, and nothing comes after it', () => {
  const lines = compose(interpreter, typed, answers, { rights: true, replyUrl: 'https://example.test/r/1', how: 'I checked my answers in ASL before sending this letter.' });
  assert.deepEqual(lines.slice(-2).map((l) => [l.kind, l.text]), [['fixed', 'Thank you,'], ['name', 'Maya Ortiz']]);
  assert.ok(plainText(lines).endsWith('I checked my answers in ASL before sending this letter.\n\nThank you,\nMaya Ortiz'));
});

test('a sentence that nobody asked for is not on the letter', () => {
  const seen = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, { ...a, locked: true, seen: true, how: 'signed' }]));
  assert.ok(!plainText(compose(interpreter, typed, seen)).includes('checked'));
});

test('topics that need a person are refused', () => {
  assert.equal(notHere('Describe your symptoms'), 'medical care');
  assert.equal(notHere('Statement to the police officer'), 'the police');
  assert.equal(notHere('Were you detained?'), 'the police');
  assert.equal(notHere('Court date'), 'a court');
  assert.equal(notHere('Amount you want to borrow'), 'a loan or credit');
  assert.equal(notHere('Call 911'), 'an emergency');
  for (const t of ['What is broken?', 'Emergency contact', 'Emergency phone number', 'Do you play on the basketball court?', 'Who will judge the science fair?', 'Can your child borrow library books?']) assert.equal(notHere(t), null, t);
  for (const l of LETTERS) for (const q of l.questions) assert.equal(notHere(q.ask), null);
});

test('question ids are unique inside each letter', () => {
  for (const l of LETTERS) assert.equal(new Set(l.questions.map((q) => q.id)).size, l.questions.length);
});

test('the sentence about ASL only claims what happened', () => {
  const signed = { how: 'signed', seen: true };
  assert.match(madeWith([signed, signed]) ?? '', /I signed my answers in ASL and checked them/);
  assert.match(madeWith([signed, { how: 'typed', seen: true }]) ?? '', /^I checked my answers in ASL/);
  assert.equal(madeWith([signed, { how: 'signed', seen: false }]), null);
  assert.equal(madeWith([]), null);
});

test('an answer may mention a hospital or a court, but not an emergency, the police or a loan', () => {
  assert.equal(notHere('I have surgery at the hospital on Monday.', true), null);
  assert.equal(notHere('It is a court hearing.', true), null);
  assert.equal(notHere('I need an ambulance now.', true), 'an emergency');
  assert.equal(notHere('I have a police interview.', true), 'the police');
  assert.equal(notHere('I want to talk about a loan.', true), 'a loan or credit');
});

test('the avatar can sign the whole letter, and never has to spell a web address', () => {
  const seen = Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, { ...a, locked: true, seen: true, how: 'signed' }]));
  const lines = compose(interpreter, typed, seen, { rights: true, replyUrl: 'https://sign.test/r/1dqjNpW3AGJb' });
  const signed = toSign(lines);
  assert.equal(signed.length, lines.length);
  assert.equal(signed[0], 'Hello Lakeside Community College.');
  assert.ok(signed.includes('When. It is every Tuesday at 2 pm.'));
  assert.ok(signed.includes('You can reply here in one minute.'));
  assert.deepEqual(signed.slice(-2), ['Thank you.', 'Maya Ortiz.']);
  for (const s of signed) { assert.match(s, /[.!?]$/, s); assert.ok(!/https?:|\n/.test(s), s); }
});
