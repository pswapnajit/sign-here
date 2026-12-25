import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { customLetter } from '../public/lib/letters.js';
import { questionsFrom } from '../public/lib/forms.js';

const asks = (/** @type {string} */ text) => questionsFrom(text).questions.map((q) => q.ask);

test('pasted lines become questions', () => {
  const { questions, refused, dropped } = questionsFrom('1. Reason for absence: ______\n2) When will your child return?\n\n- Teacher name');
  assert.deepEqual([refused, dropped], [null, []]);
  assert.deepEqual(questions.map((q) => q.label), ['Reason for absence', 'When will your child return?', 'Teacher name']);
  assert.deepEqual(questions.map((q) => q.ask), ['Please tell me: reason for absence.', 'When will your child return?', 'Please tell me: teacher name.']);
  assert.deepEqual(questions.map((q) => q.needs), [undefined, 'when', undefined]);
  assert.equal(customLetter(questions).questions.length, 3);
});

test('a pasted line is asked in full, and its label ends with a whole word', () => {
  const line = 'Please describe any changes at home or at school that may affect how your child learns this year';
  const { questions, long } = questionsFrom(line);
  assert.equal(questions[0].ask, `${line}.`);
  assert.equal(questions[0].label, 'Please describe any changes at home or at school that may affect how your child…');
  assert.deepEqual(long, []);
  // Forms often leave out the question mark.
  assert.deepEqual(asks('Does your child have allergies\nWho can pick up your child.\nWhat is the best way to reach you:'), ['Does your child have allergies?', 'Who can pick up your child?', 'What is the best way to reach you?']);
  assert.deepEqual(asks('IEP meeting date\nIEP MEETING DATE\nName of doctor, if any.'), ['Please tell me: IEP meeting date.', 'Please tell me: IEP meeting date.', 'Please tell me: name of doctor, if any.']);
});

test('a whole paragraph is not a question', () => {
  const ask = `Does your child need more help at school, ${'or with the work that has to be done at home, '.repeat(4)}or not?`;
  assert.deepEqual(questionsFrom(`${ask}\nTeacher name`).long, [ask]);
  const says = 'We want to know more about your child. '.repeat(7).trim();
  assert.deepEqual([questionsFrom(`${says}\nTeacher name`).long, questionsFrom(`${says}\nTeacher name`).orders], [[], [says]]);
});

test('a printed form loses its numbers, boxes and blanks', () => {
  assert.deepEqual(asks("STUDENT'S NAME: ________ Grade: ____"), ["Please tell me: student's name.", 'Please tell me: grade.']);
  assert.deepEqual(asks('a) Reason for absence\nb. Teacher name\n– Room\nQ4: Who can we call'), ['Please tell me: reason for absence.', 'Please tell me: teacher name.', 'Please tell me: room.', 'Who can we call?']);
  for (const line of ['Date of absence: ___/___/___', 'Date of absence: ___/___/___ to ___/___/___', 'Date of absence (MM/DD/YYYY)', 'Date of absence ..........']) assert.deepEqual(asks(line), ['Please tell me: date of absence.'], line);
  for (const line of ['Phone: ___-___-____', 'Phone (   ) ___-____', 'PHONE (___) ___-____']) assert.deepEqual(asks(line).map((a) => a.toLowerCase()), ['please tell me: phone.'], line);
  assert.deepEqual(asks('Desired salary: $________ per ________'), ['Please tell me: desired salary.']);
  assert.deepEqual(asks('Tenant:   Unit #:'), ['Please tell me: tenant.', 'Please tell me: unit number.']);
});

test('yes or no is not something to choose from', () => {
  for (const line of ['Do you have a car?  ☐ Yes  ☐ No', 'Do you have a car? ___ Yes ___ No', 'Do you have a car? Yes ___ No ___', 'Do you have a car? YES   NO', '(4) Do you have a car? Y/N', 'Do you have a car?\n[ ] Yes [ ] No']) assert.deepEqual(asks(line), ['Do you have a car?'], line);
  assert.deepEqual(asks('Have you worked here before? Y / N   If yes, when? ____'), ['Have you worked here before? If yes, when?']);
  assert.deepEqual(asks('Have you worked here before? Y / N\nIf yes, please explain: ____'), ['Have you worked here before? If yes, please explain.']);
  assert.deepEqual(asks('Do not contact my current employer: [ ]'), ['Is this right for you? Do not contact my current employer.']);
});

test('answers to choose from belong to their question, on whichever side the boxes are', () => {
  const [all] = ['Please tell me: reason. Sick, Trip or Other?'];
  for (const text of ['Reason: ☐ Sick ☐ Trip ☐ Other', 'Reason (check one):\n☐ Sick ☐ Trip ☐ Other: ______', 'Reason: Sick [ ] Trip [ ] Other [ ]', 'Reason (circle one): Sick / Trip / Other', 'Reason\n( ) Sick\n( ) Trip\n( ) Other']) assert.deepEqual(asks(text), [all], text);
  assert.deepEqual(asks('Which days can you work? Mon ☐ Tue ☐ Wed ☐'), ['Which days can you work? Mon, Tue or Wed?']);
  assert.deepEqual(asks('Hours: Mon ____ Tue ____ Wed ____'), ['Please tell me: hours. Mon, Tue or Wed?']);
  assert.deepEqual(asks('[ ] Full time [ ] Part time'), ['Which is right for you? Full time or Part time?']);
  assert.deepEqual(questionsFrom('[ ] Full time [ ] Part time').questions[0].needs, undefined);
  assert.equal(questionsFrom('Reason: ☐ Sick ☐ Trip').questions[0].label, 'Reason');
});

test('what a form tells people to do is not asked, and not left out in silence', () => {
  const { questions, orders } = questionsFrom('ABSENCE FORM\nTeacher name\nDo not write below this line.\nWhen you are done, return this form.\nParent signature ________ Date ________\nReturn date\nWhen will your child return?\nWhen your child is sick, who can we call');
  assert.deepEqual(questions.map((q) => q.label), ['Teacher name', 'Return date', 'When will your child return?', 'When your child is sick, who can we call?']);
  assert.deepEqual(orders, ['Absence form', 'Do not write below this line.', 'When you are done, return this form.', 'Parent signature Date']);
});

test('a line with room to write is a question, whatever its first word is', () => {
  const lines = ['Return to work date: ____', 'Return to school on: ____', 'Required accommodations: ____', 'Required start date', 'Complete this sentence: I want this job because', 'Name of the form', 'When I am away, call this person: ____', 'Print name: ____', 'Special request'];
  assert.deepEqual(questionsFrom(`Name\nTeacher\nGrade\n${lines.slice(0, 5).join('\n')}`).orders, []);
  assert.deepEqual(questionsFrom(`Name\nTeacher\nGrade\n${lines.slice(5).join('\n')}`).orders, []);
});

test('only what a form asks can stop it', () => {
  assert.equal(questionsFrom('Reason:\n☐ Sick ☐ Family emergency\nIn case of emergency, who should we call?').refused, null);
  assert.equal(questionsFrom('What is broken?\nIn an emergency, call 911.').refused, null);
  assert.equal(questionsFrom('STATEMENT TO THE POLICE\nWhat did you see?').refused, 'the police');
  assert.equal(questionsFrom('Name\nDescribe your symptoms').refused, 'medical care');
});

test('long lists are cut at eight, and name what is left out', () => {
  const { questions, dropped } = questionsFrom(Array.from({ length: 11 }, (_, i) => `Question ${i + 1}?`).join('\n'));
  assert.equal(questions.length, 8);
  assert.deepEqual(dropped, ['Question 9?', 'Question 10?', 'Question 11?']);
  assert.deepEqual(customLetter(questions, dropped).dropped, dropped);
});

test('whole forms: a school, a job, a repair', () => {
  const school = questionsFrom(`LAKESIDE ELEMENTARY SCHOOL
Student Absence Form
Please complete this form and return it to the front office within 3 days.
Student name: ______________  Grade: ____
Homeroom teacher: ______________
Date(s) of absence: ___/___/___ to ___/___/___
Reason for absence (check one):
☐ Illness ☐ Family emergency ☐ Appointment ☐ Other: ________
Will your child need make-up work? ☐ Yes ☐ No
Parent/Guardian signature: ______________ Date: ________
For office use only`);
  assert.deepEqual(school.questions.map((q) => q.ask), ['Please tell me: student name.', 'Please tell me: grade.', 'Please tell me: homeroom teacher.', 'Please tell me: date(s) of absence.',
    'Please tell me: reason for absence. Illness, Family emergency, Appointment or Other?', 'Will your child need make-up work?']);
  assert.deepEqual([school.orders.length, school.refused], [5, null]);

  const job = questionsFrom(`APPLICATION FOR EMPLOYMENT
We are an equal opportunity employer.
Print clearly in ink. Attach a resume if you have one.
PERSONAL INFORMATION
1. Position applied for: ____________
2. Date available to start ____________
3. Are you legally authorized to work in the United States?  [ ] Yes  [ ] No
EMPLOYMENT HISTORY
4. Describe your duties at your last job.
5. List any special skills
I certify that the information above is true.
Applicant's signature ________ Date ________`);
  assert.deepEqual(job.questions.map((q) => q.ask), ['Please tell me: position applied for.', 'Please tell me: date available to start.', 'Are you legally authorized to work in the United States?', 'Describe your duties at your last job.', 'List any special skills.']);
  assert.equal(job.orders.length, 7);

  const repair = questionsFrom(`Maintenance Request
Location of problem (circle one): Kitchen / Bathroom / Bedroom / Other
Describe the problem
When did you first notice it?
May we enter if you are not home?   YES   NO
Do you have pets? If so, what kind?
Best time to come:  □ Morning  □ Afternoon  □ Evening
Do not use this form for emergencies. Call 555-0142.`);
  assert.deepEqual(repair.questions.map((q) => q.ask), ['Please tell me: location of problem. Kitchen, Bathroom, Bedroom or Other?', 'Describe the problem.', 'When did you first notice it?', 'May we enter if you are not home?', 'Do you have pets? If so, what kind?', 'Please tell me: best time to come. Morning, Afternoon or Evening?']);
  assert.deepEqual(repair.orders, ['Maintenance Request', 'Do not use this form for emergencies. Call 555-0142.']);
});

/** Thirty forms, as people paste them from pages, papers, emails and phones. They were written by reviewers who had not seen the reader. */
test('whole forms become the questions that are on them, and nothing else', () => {
  for (const { name, text, asks, more } of JSON.parse(readFileSync(new URL('./forms.json', import.meta.url), 'utf8'))) {
    const { questions, dropped, refused } = questionsFrom(text.join('\n'));
    assert.deepEqual([questions.map((q) => `${q.ask}${q.needs ? ' [when]' : ''}`), dropped, refused], [asks, more, null], name);
  }
});

test('answers to choose from, in one row', () => {
  const ask = (/** @type {string} */ line) => questionsFrom(line).questions.map((q) => q.ask).join('|');
  assert.equal(ask('T-shirt size: S M L XL'), 'Please tell me: T-shirt size. S, M, L or XL?');
  assert.equal(ask('Shirt size: XS, S, M, L, XL, 2XL'), 'Please tell me: shirt size. XS, S, M, L, XL or 2XL?');
  assert.equal(ask('Grade: K 1 2 3 4 5'), 'Grade. Choose one from K to 5.');
  assert.equal(ask('Highest grade completed: 9 10 11 12'), 'Highest grade completed. Choose a number from 9 to 12.');
  assert.equal(ask('Employer | Job title | From | To | Reason for leaving'), 'Please tell me: employer, job title, from, to, reason for leaving.');
  assert.equal(ask('Unit A. Rent amount'), 'Please tell me: Unit A. Rent amount.');
});

test('several questions in one line', () => {
  const ask = (/** @type {string} */ line) => questionsFrom(line).questions.map((q) => q.ask);
  assert.deepEqual(ask('Do you have a car? Can you drive?'), ['Do you have a car?', 'Can you drive?']);
  assert.deepEqual(ask('1. What is your name? 2. How old are you?'), ['What is your name?', 'How old are you?']);
  assert.deepEqual(ask('Have you been here before? If so, when? Who helped you?'), ['Have you been here before? If so, when?', 'Who helped you?']);
  for (const one of ['Do you need help? Please explain.', 'Is it OK to call? When?', 'Will you come? Please tell us by May 3.', 'Who can help? My sister can.']) assert.deepEqual(ask(one), [one]);
  assert.deepEqual([ask('Any questions? Call us.'), ask('Any questions for us?')], [[], ['Any questions for us?']]);
  assert.deepEqual(ask('ARE YOU ALLOWED TO WORK IN THE US?'), ['Are you allowed to work in the US?']);
  assert.deepEqual(ask('HOW DID YOU HEAR ABOUT US?'), ['How did you hear about us?']);
});

test('only some questions need a day or a time', () => {
  const needs = (/** @type {string} */ line) => Boolean(questionsFrom(line).questions[0]?.needs);
  for (const line of ['When can you start?', 'What day works best?', 'Which week do you want?', 'Date of birth', 'First day of absence', 'Class time', 'Best time to call']) assert.equal(needs(line), true, line);
  for (const line of ['What do you like to do in your free time?', 'What could we do better next time?', 'Tell us about a time you helped somebody', 'Who picks up your child at the end of the day?', 'Is this your first time?', 'Day phone', 'What do you want? Books / Story time / Other']) assert.equal(needs(line), false, line);
});

test('odd or very long text is read in a moment', () => {
  const long = [`${'Parents must read the rules of the school. '.repeat(400)}\nReason`, 'Reason for absence\n'.repeat(1050), `${'_'.repeat(6000)}\nReason`, `a${' '.repeat(6000)}b\nReason`, `Size: ${'S M '.repeat(1500)}x\nReason`, `${'1 2 '.repeat(1500)}x\nReason`];
  for (const text of long) {
    const from = performance.now();
    questionsFrom(text);
    assert.ok(performance.now() - from < 3000, `${text.slice(0, 20)} took ${Math.round(performance.now() - from)} ms`);
  }
});
