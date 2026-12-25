import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { facts, missing, reply, choice, compare, oddDay } from '../public/lib/check.js';

const kinds = (t) => facts(t).map((f) => `${f.kind}:${f.text}`);

test('finds the details that are costly to get wrong', () => {
  assert.deepEqual(kinds('It is on Tuesday, January 12th at 2 p.m.'), ['date:Tuesday, January 12th', 'time:2 p.m.']);
  assert.deepEqual(kinds('Next Friday at 10:30 am in room 214.'), ['date:Next Friday', 'time:10:30 am', 'number:214']);
  assert.deepEqual(kinds('The sink started leaking three days ago.'), ['date:three days ago']);
  assert.deepEqual(kinds('I have an interview with Dana Brooks tomorrow.'), ['name:Dana Brooks', 'date:tomorrow']);
  assert.deepEqual(kinds("It's at three o'clock."), ["time:three o'clock"]);
  assert.deepEqual(kinds('From 2 to 4 on Friday.'), ['time:2', 'time:4', 'date:Friday']);
  assert.deepEqual([kinds('It is at 2.'), kinds('It takes 2 hours.')], [['time:2'], ['number:2 hours']]);
});

test('a day that does not fit its date is noticed', () => {
  const today = new Date(2026, 11, 25);
  assert.equal(oddDay('The class is on Thursday, January 12, at 2 pm.', today), 'January 12 is a Tuesday.');
  assert.equal(oddDay('It started on Sunday, December 21.', today), 'December 21 is a Monday.');
  assert.equal(oddDay('Monday, March 2, 2027', today), 'March 2, 2027, is a Tuesday.');
  for (const t of ['The class is on Tuesday, January 12.', 'It started on Monday, December 21.', 'Friday, Jan. 1', 'Monday, February 30', 'On Tuesday.', 'January 12', '']) assert.equal(oddDay(t, today), null, t);
});

test('a name is marked in full, also at the start of an answer', () => {
  const names = (/** @type {string} */ t, asked = false) => facts(t, asked).filter((f) => f.kind === 'name').map((f) => f.text);
  assert.deepEqual(names('Dana Brooks will come.'), ['Dana Brooks']);
  assert.deepEqual(names('Lakeside Community College.'), ['Lakeside Community College']);
  assert.deepEqual(names('My sister Rosa Lopez, or José García.'), ['Rosa Lopez', 'José García']);
  assert.deepEqual(names('When Dana comes. Yes. Rosa Diaz can.'), ['Dana', 'Rosa Diaz']);
  // Every first word has a capital. Alone it is a name only if the question asked for one.
  assert.deepEqual([names('Rosa will pick her up.'), names('Rosa will pick her up.', true)], [[], ['Rosa']]);
  assert.deepEqual([names('My doctor is Dr. Lee.'), names('Her teacher is Ms. Brooks.'), names('She is Dana B. Brooks.')], [['Dr. Lee'], ['Ms. Brooks'], ['Dana B. Brooks']]);
  assert.deepEqual([names('Both parents.', true), names('Science building.'), names('ASL. American Sign Language.', true)], [[], [], []]);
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

test('a yes has to be nothing but a yes', () => {
  for (const t of ['Yes, but change Tuesday to Thursday.', 'Yes, not Tuesday.', 'Yes no.', 'Yes?', 'Okay, wait.', 'Okay, I do not understand.', 'Right, it is Thursday.', 'Good morning.', 'Fine, let me think.', 'Sure.', 'True.', 'I like turtles.']) assert.notEqual(reply(t), 'yes', t);
});

test('yes, no and again, but only from short replies', () => {
  for (const t of ['Yes.', 'Yes, correct.', "That's right.", 'That’s right.', 'Right.', 'Exactly.', 'Yes yes.', 'Yes, that is what I meant.']) assert.equal(reply(t), 'yes', t);
  for (const t of ['No.', 'No, wrong.', "That's not right.", 'Wrong.', 'Not what I meant.']) assert.equal(reply(t), 'no', t);
  for (const t of ['Again.', 'Sign it again.', 'Please repeat.']) assert.equal(reply(t), 'again', t);
  for (const t of ['', 'I have a class on Monday.', 'Yes I have a meeting with my manager about the yearly review.']) assert.equal(reply(t), null, t);
});

test('one, two or neither, and nothing else', () => {
  for (const t of ['One.', '1', 'First.', 'The first one.', 'Number one.', 'I meant the first one.']) assert.equal(choice(t), 'one', t);
  for (const t of ['Two.', '2', 'Second.', 'The second one.', 'Number 2.', "It's the second one."]) assert.equal(choice(t), 'two', t);
  for (const t of ['No.', 'Neither.', 'Neither one.', 'None.', 'Both wrong.']) assert.equal(choice(t), 'neither', t);
  for (const t of ['', 'Yes.', 'Both.', 'One or two.', 'I have two classes.', 'One moment.', 'At one.', 'Twelve.']) assert.equal(choice(t), null, t);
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

const pairs = {
  'the same thing in other words': [true, [
    ['It is at 2 pm.', 'It is at 2:00 p.m.'],
    ['It is at 2.', 'It is at 2 pm.'],
    ['The class is on Tuesday, January 12, at 2 pm.', 'The class is on 1/12 at 2 pm.'],
    ['On Jan 12.', 'On January 12th.'],
    ['It is on Tuesdays at noon.', 'It is every Tuesday at noon.'],
    ['It is in room 214.', 'It is in room 2 1 4.'],
    ['It is in the science building, room 214.', 'It is in the Science Building, Room 214.'],
    ['I want an interpreter in person, not on video.', 'I want an in-person interpreter instead of video.'],
    ['I want an interpreter in person, not on video.', 'I prefer an in-person interpreter, not video.'],
    ["The sink isn't working.", 'The sink is not working.'],
    ["It's broken.", 'The sink is broken.'],
    ['I have a biology class at the college.', "I'm taking a biology course at college."],
    ['The problem started three days ago.', 'It began 3 days ago.'],
    ['Please book the same interpreter every week.', 'Book the same interpreter each week, please.'],
    ['The classes are on Monday.', 'The class is on Monday.'],
    ['Water gets on the kitchen floor.', 'The water is all over the kitchen floor.'],
    ['I need interpreting for a class.', 'I need an interpreter for a class.'],
    ['There is no hot water.', "We don't have hot water."],
    ['Someone can come on Monday morning.', 'They can come Monday in the morning.'],
    // Hands show no capitals, no full stops and no single way to write a number.
    ['It is in the Science Building, Room 214.', 'Room 214 in the science building.'],
    ['Her teacher is Ms. Brooks.', 'Her teacher is Ms Brooks.'],
    ['I have an appointment with Dr. Lee.', 'I have an appointment with Doctor Lee.'],
    ['It started on Monday.', 'Since Monday.'],
    ['Every Tuesday and Thursday at 2 pm.', 'Tuesdays and Thursdays at 2 pm.'],
    ['It is between 2 and 4 pm.', 'It is from 2 to 4 pm.'],
    ['No.', 'No, nothing else.'],
    ['Yes.', 'Yeah.'],
  ]],
  'something the signer has to decide': [false, [
    ['I want an interpreter in person, not on video.', 'I want an interpreter on video, not in person.'],
    ['I do not want a Deaf interpreter.', 'I want a Deaf interpreter.'],
    ["The sink isn't broken.", 'The sink is broken.'],
    ['It is at 2 am.', 'It is at 2 pm.'],
    ['It is on Tuesday at 2 pm.', 'It is every Tuesday at 2 pm.'],
    ['It is at Baker Hall.', 'It is at Barker Hall.'],
    ['My class is at the college at 2 pm.', 'My dog is at the vet at 2 pm.'],
    ['I have a biology class at the college.', 'I have a chemistry test at the college.'],
    // One word in place of another: that is what a wrong reading looks like.
    ['I have a biology class at the college.', 'I have a chemistry class at the college.'],
    ['The sink is broken.', 'The heater is broken.'],
    ['The sink is broken.', 'The light is broken.'],
    ['I need a Deaf interpreter.', 'I need a hearing interpreter.'],
    ['My daughter is sick.', 'My son is sick.'],
    ['My daughter was sick with the flu and stayed home for three days.', 'My son was sick with the flu and stayed home for three days.'],
    ['She is allergic to peanuts.', 'She is allergic to penicillin.'],
    ['Rosa will pick up my son.', 'Anna will pick up my son.'],
    ['Dana Brooks will teach it.', 'Dana Banks will teach it.'],
    ['I agree with the plan.', 'I disagree with the plan.'],
    ['I can come before 2 pm.', 'I can come after 2 pm.'],
    ['On Tuesday or Thursday.', 'On Tuesday and Thursday.'],
    ['It is on the second floor.', 'It is on the third floor.'],
    ['I want the same interpreter.', 'I want a different interpreter.'],
    ['I can go.', "I can't go."],
    ['The class is on Tuesday, January 12.', 'The class is on Thursday, January 12.'],
    ['On Tuesday at 2 pm.', 'Next Tuesday at 2 pm.'],
    ['Next Friday.', 'This Friday.'],
    ['Monday to Friday.', 'Monday and Friday.'],
    ['It is before Friday.', 'It is on Friday.'],
    ['On Monday from 9 to 12 and on Tuesday from 1 to 3.', 'On Monday from 1 to 3 and on Tuesday from 9 to 12.'],
    ['It takes 2 hours.', 'It takes 2 days.'],
    ['It is more than 2 weeks.', 'It is less than 2 weeks.'],
    ['He should call me.', 'I should call him.'],
    ['Please call me.', 'I will call you.'],
    ['I will pick her up.', 'He will pick her up.'],
    ['His mother can come.', 'My mother can come.'],
    ['Nobody can come.', 'Somebody can come.'],
    ['Only my mom can pick her up.', 'My mom can pick her up.'],
    ['Everyone except Rosa can come.', 'Everyone and Rosa can come.'],
    ['Turn on the heater.', 'Turn off the heater.'],
    ['The box is under the sink.', 'The box is above the sink.'],
    ['Her teacher is Mr. Brooks.', 'Her teacher is Mrs. Brooks.'],
    ['Yes, he can go.', 'No, he can go.'],
    ['She has a fever.', 'She has a fever and a cough.'],
    // One reading lost more than half of it.
    ['I have a class.', 'I have a class at the college with my friend and then a test.'],
  ]],
};
// Written and judged by a reviewer who had not seen the code. The needless ones ask one question too many, which is the safe side.
const judged = JSON.parse(readFileSync(new URL('./pairs.json', import.meta.url), 'utf8'));
Object.assign(pairs, { "a reviewer's pairs that mean the same": [true, judged.same], "a reviewer's pairs that do not": [false, judged.different], 'pairs that are asked about needlessly': [false, judged.needless] });
for (const [name, [agree, list]] of Object.entries(pairs)) {
  test(`two readings: ${name}`, () => {
    for (const [a, b] of list) { assert.equal(compare(a, b).agree, agree, `${a} | ${b}`); assert.equal(compare(b, a).agree, agree, `${b} | ${a}`); }
  });
}
