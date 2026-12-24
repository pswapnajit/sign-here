import test from 'node:test';
import assert from 'node:assert/strict';
import { facts, missing, reply, compare } from '../public/lib/check.js';

const kinds = (t) => facts(t).map((f) => `${f.kind}:${f.text}`);

test('finds the details that are costly to get wrong', () => {
  assert.deepEqual(kinds('It is on Tuesday, January 12th at 2 p.m.'), ['date:Tuesday, January 12th', 'time:2 p.m.']);
  assert.deepEqual(kinds('Next Friday at 10:30 am in room 214.'), ['date:Next Friday', 'time:10:30 am', 'number:214']);
  assert.deepEqual(kinds('The sink started leaking three days ago.'), ['date:three days ago']);
  assert.deepEqual(kinds('I have an interview with Dana Brooks tomorrow.'), ['name:Dana Brooks', 'date:tomorrow']);
  assert.deepEqual(kinds("It's at three o'clock."), ["time:three o'clock"]);
});

test('ordinary words are not details', () => {
  assert.deepEqual(kinds('I would like an interpreter in person, please.'), []);
  assert.deepEqual(kinds('The one in the kitchen is broken.'), []);
  assert.deepEqual(kinds('I use ASL. The Deaf interpreter was great.'), []);
});

test('a "when" answer without a day or a time gets a second look', () => {
  assert.equal(missing('I have a meeting with my teacher.', 'when'), 'a day or a time');
  assert.equal(missing('Next Tuesday.', 'when'), null);
  assert.equal(missing('At noon.', 'when'), null);
  assert.equal(missing('Anything at all.', undefined), null);
});

test('yes, no and again, but only from short replies', () => {
  for (const t of ['Yes.', 'Yes, correct.', "That's right.", 'Right.', 'Exactly.', 'Yes, that is what I meant.']) assert.equal(reply(t), 'yes', t);
  for (const t of ['No.', 'No, wrong.', "That's not right.", 'Wrong.', 'Not what I meant.']) assert.equal(reply(t), 'no', t);
  for (const t of ['Again.', 'Sign it again.', 'Please repeat.']) assert.equal(reply(t), 'again', t);
  for (const t of ['', 'I have a class on Monday.', 'Yes I have a meeting with my manager about the yearly review.']) assert.equal(reply(t), null, t);
});

test('two readings agree when the meaning and the details match', () => {
  assert.equal(compare('The sink has been leaking since Monday.', 'My sink is leaking since Monday').agree, true);
  assert.equal(compare('My class is at two pm.', 'My class is at 2 pm.').agree, true);
  assert.equal(compare('It is January 12th.', 'It is January 12.').agree, true);
  assert.equal(compare('Anything.', '').agree, true);
});

test('two readings disagree on a detail or on the meaning', () => {
  assert.deepEqual(compare('It is on Tuesday at 2 pm.', 'It is on Thursday at 2 pm.'), { agree: false, why: 'details' });
  assert.deepEqual(compare('I have a job interview.', 'I need to go shopping with friends.'), { agree: false, why: 'meaning' });
});
