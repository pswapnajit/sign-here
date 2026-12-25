// The paperwork. Every letter is a fixed template with blanks.
// The template never changes, and nothing changes the English after the yes:
// each blank holds exactly what the signer confirmed.

/** @typedef {{ id: string, label: string, ask: string, hint: string, needs?: 'when', optional?: boolean }} Question */
/** @typedef {{ id: string, label: string, kind: 'text' | 'email' | 'choice', options?: string[], placeholder?: string, required?: boolean }} Typed */
/** @typedef {{ id: string, form: string, name: string, card: string, subject: string, typed: Typed[], questions: Question[], open: string[], close: string[], rights?: boolean }} Letter */

const IDENTITY = {
  id: 'identity', label: 'I am', kind: 'choice',
  options: ['Deaf', 'DeafBlind', 'hard of hearing'], required: true,
};

/** @type {Letter[]} */
export const LETTERS = [
  {
    id: 'interpreter',
    form: 'SH-1',
    name: 'Ask for an interpreter',
    card: 'For a class, a job, an appointment, a meeting or an event.',
    subject: 'Request for an ASL interpreter',
    typed: [
      { id: 'name', label: 'Your name', kind: 'text', placeholder: 'Maya Ortiz', required: true },
      { id: 'to', label: 'Who gets this letter?', kind: 'text', placeholder: 'Lakeside Community College', required: true },
      IDENTITY,
    ],
    questions: [
      { id: 'purpose', label: 'What it is for', ask: 'What do you need the interpreter for?', hint: 'A person explains what an interpreter is needed for, such as a class, a job interview, a meeting or an event.' },
      { id: 'when', label: 'When', ask: 'What day and time is it?', hint: 'A person gives a day, a date and a time.', needs: 'when' },
      { id: 'where', label: 'Where', ask: 'Where is it?', hint: 'A person says where something takes place: a building, a room, an address or online.' },
      { id: 'kind', label: 'What works best for me', ask: 'What kind of interpreter works best for you?', hint: 'A person says which interpreter they prefer: in person, by video, tactile (ProTactile), close vision, or a Deaf interpreter.' },
      { id: 'more', label: 'Please also know', ask: 'Do you want to tell them anything else?', hint: 'A person adds one more detail for the people who will book the interpreter.', optional: true },
    ],
    open: [
      'I am {identity} and I use American Sign Language (ASL). Please provide a qualified ASL interpreter for me.',
    ],
    close: ['Please tell me in writing when the interpreter is booked.'],
    rights: true,
  },
  {
    id: 'repair',
    form: 'SH-2',
    name: 'Ask my landlord for a repair',
    card: 'For something broken at home that is not an emergency.',
    subject: 'Repair request',
    typed: [
      { id: 'name', label: 'Your name', kind: 'text', placeholder: 'Maya Ortiz', required: true },
      { id: 'to', label: 'Who gets this letter?', kind: 'text', placeholder: 'Birch Street Apartments', required: true },
      { id: 'home', label: 'Your home', kind: 'text', placeholder: 'Unit 4B', required: true },
      IDENTITY,
    ],
    questions: [
      { id: 'broken', label: 'What needs repair', ask: 'What is broken?', hint: 'A tenant says what is broken in their home, such as a sink, a heater, a door or a light.' },
      { id: 'since', label: 'When it started', ask: 'When did it start?', hint: 'A tenant says when a problem at home started.', needs: 'when' },
      { id: 'effect', label: 'What it does to my home', ask: 'What problem does it cause for you?', hint: 'A tenant describes how a broken thing affects daily life.' },
      { id: 'visit', label: 'When someone can come', ask: 'When can someone come to fix it?', hint: 'A tenant gives days and times when a repair person can visit.', needs: 'when' },
    ],
    open: ['Please repair a problem in my home, {home}.'],
    close: [
      'I am {identity} and I use American Sign Language (ASL). Please write to me instead of calling. When someone comes, please have them write or bring an interpreter.',
    ],
  },
];

/** The rights line is fixed text based on ada.gov. It is off until the signer turns it on. */
export const RIGHTS_LINE =
  'In the United States, the Americans with Disabilities Act (ADA) requires state and local governments, and businesses and nonprofits that serve the public, to communicate effectively with people who have communication disabilities. They cannot require me to bring my own interpreter. Details: https://www.ada.gov/resources/effective-communication/';

/**
 * Says how the letter was made, and only what is true: an answer counts as
 * signed if its words came from signing, and as checked if the avatar signed
 * the final words all the way through before the yes.
 * @param {{ how?: string, seen?: boolean }[]} answers
 */
export function madeWith(answers) {
  if (!answers.length || !answers.every((a) => a.seen)) return null;
  return answers.every((a) => a.how === 'signed')
    ? 'I signed my answers in ASL and checked them in ASL before sending this letter.'
    : 'I checked my answers in ASL before sending this letter.';
}

/**
 * Topics Sign-Speak does not allow, or that need a person instead of an app.
 * `form` topics stop a pasted form. `always` topics also stop an answer. An
 * interpreter for a hospital visit is fine to ask for, so medical words in an
 * answer are not a reason to stop.
 */
const NOT_HERE = [
  { why: 'an emergency', always: true, test: /\b(?:911|ambulance|overdose|suicid\w*|heart attack|house (?:is )?on fire)\b|\bemergency\b(?!\s+(?:contacts?|phone|number|numbers|card|exit|exits|drill))/i },
  { why: 'the police', always: true, test: /\b(?:police|law enforcement|arrest(?:ed)?|detained|detective|sheriff)\b/i },
  { why: 'a loan or credit', always: true, test: /\b(?:loans?|mortgage|lender|lending|credit (?:check|score|application)|(?:want|need|like) to borrow|borrow(?:ing)? money)\b/i },
  { why: 'medical care', always: false, test: /\b(?:diagnos\w*|symptoms?|prescri\w*|surger\w*|medical history|consent to treatment)\b/i },
  { why: 'a court', always: false, test: /\b(?:court (?:date|hearing|case|order)|(?:in|to|at) court|(?:the|a|your) judge|lawsuit|immigration|asylum)\b/i },
];

/**
 * @param {string} text
 * @param {boolean} [answer] true for something a person answered, false for a form's questions
 * @returns {string | null} why this app should not handle it
 */
export function notHere(text, answer = false) {
  return NOT_HERE.find((t) => (t.always || !answer) && t.test.test(text))?.why ?? null;
}

/** A longer line is a paragraph. Nobody can answer that as one question. */
const LINE = 200;
/** A label has one line on the letter. It ends with a whole word, and shows that something is missing. */
const short = (/** @type {string} */ text) => (text.length <= 80 ? text : `${text.slice(0, 80).replace(/\s+\S*$/, '').replace(/[\s,;:(-]+$/, '')}…`);
/** Forms often leave out the question mark. */
const ASKS = /^(?:do|does|did|is|are|was|were|has|have|can|could|will|would|should|who|whose|what|when|where|why|which|how)\b/i;

/** What the form tells people to do. Nobody has to answer it. */
const ORDER = new RegExp(['^(?:please\\s+)?(?:do not|don[\'’]t|(?:return|sign|print|complete|fill (?:in|out)) (?:this|the|your|it|here|below|clearly|and|to|by|name)|use (?:black|blue|capital))\\b[^?]*$',
  '^when\\b[^?]*,[^?]*\\.$', '^(?:(?:for )?office use|required)\\b[^?]*$', '\\bsignature\\s*:?\\s*$', '^(?!(?:who|what|which|how|where|why|do|does|did|is|are|can|will|preferred)\\b)[^:?]*\\bform$'].join('|'), 'i');
const BOX = /[☐□▢◻❏❑]|\[\s?\]|\(\s\)/;

/** One line of a form without its number, its boxes and its blanks. "Name: ____ Grade: ____" is two questions. */
function unprint(/** @type {string} */ line) {
  const [text, ...boxes] = line.replace(/^\s*(?:(?:\d{1,2}(?:\.\d{1,2})+[.)]?(?=\s)|\(?\d{1,2}[.)]|\(?[a-z][.)](?=\s)|q(?:uestion)?\s*\d{1,2}\s*[:.)]|[-–—*•▪◦])\s*)+/i, '').replace(new RegExp(`^(?:${BOX.source})\\s*`), '').split(BOX).map((s) => s.trim());
  const ticks = boxes.filter((b) => b && !/^(?:yes|no)$/i.test(b));
  const all = ticks.length ? `${text.replace(/[\s:]+$/, '')}: ${ticks.join(', ')}` : text;
  return all.split(/(?<=:)\s*[_.]{3,}|[_.]{3,}\s*(?=\p{Lu})/u).map((s) => {
    const clean = s.replace(/[_.]{3,}/g, ' ').replace(/\s+/g, ' ').replace(/[\s(:]*\by(?:es)?\s*\/\s*no?\b[\s).]*$/i, '').trim();
    // Capitals only would be spelled out, letter by letter.
    return / /.test(clean) && !/\p{Ll}/u.test(clean) ? clean.charAt(0) + clean.slice(1).toLowerCase() : clean;
  });
}

/**
 * Turns pasted lines into questions the avatar can ask.
 * @param {string} pasted
 * @returns {{ questions: Question[], refused: string | null, dropped: string[], long: string[], orders: string[] }}
 *   `dropped`: too many. `long`: somebody has to split these first. `orders`: not questions.
 */
export function questionsFrom(pasted) {
  const refused = notHere(pasted);
  const all = pasted.split('\n').flatMap(unprint).filter((l) => l.length > 2);
  const [orders, lines] = [all.filter((l) => ORDER.test(l)), all.filter((l) => !ORDER.test(l))];
  const kept = lines.slice(0, 8);
  const questions = kept.map((line, i) => {
    const whole = line.replace(/[\s:.?]+$/, '');
    const question = /\?/.test(whole) && !/\?\s*$/.test(line) ? whole : /\?\s*$/.test(line) || ASKS.test(whole) ? `${whole}?` : '';
    // "IEP meeting" keeps its capital letters, "Reason" does not need one.
    const ask = question || `Please tell me: ${whole.replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase())}.`;
    const needs = /\b(when|date|time|day)\b/i.test(line) ? /** @type {const} */ ('when') : undefined;
    return { id: `q${i + 1}`, label: short(question || whole), ask, hint: `An answer to the question: ${whole}`, needs };
  });
  return { questions, refused, dropped: lines.slice(kept.length), long: lines.filter((l) => l.length > LINE), orders };
}

/** @param {Question[]} questions @param {string[]} [dropped] questions of the form that did not fit @returns {Letter & { dropped: string[] }} */
export function customLetter(questions, dropped = []) {
  return {
    dropped, id: 'custom', form: 'SH-0', name: 'My own questions', card: '', subject: 'My answers',
    typed: [
      { id: 'name', label: 'Your name', kind: 'text', placeholder: 'Maya Ortiz', required: true },
      { id: 'title', label: 'What is the form called? (optional)', kind: 'text', placeholder: 'Absence form' },
      { id: 'to', label: 'Who gets it? (optional)', kind: 'text', placeholder: 'Lakeside Elementary School' },
    ],
    questions, open: [], close: [],
  };
}
/** The heading of the letter. For somebody's own questions that is the name of the form. */
export const subjectOf = (/** @type {Letter} */ letter, /** @type {Record<string, string>} */ typed) => (letter.id === 'custom' && typed.title?.trim()) || letter.subject;

const fill = (/** @type {string} */ line, /** @type {Record<string, string>} */ typed) =>
  line.replace(/\{(\w+)\}/g, (_, k) => (typed[k] ?? '').trim() || '____');

/** Tidies only the edges: spaces, first capital, final period. The words stay as signed. */
export function tidy(/** @type {string} */ text) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return '';
  const capped = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}

/**
 * @typedef {{ kind: 'fixed' | 'answer' | 'name', text: string, label?: string, q?: string }} Line
 * @param {Letter} letter
 * @param {Record<string, string>} typed
 * @param {Record<string, { text: string, locked: boolean }>} answers
 * @param {{ rights?: boolean, replyUrl?: string, how?: string | null }} [extra] only what the signer chose to add
 * @returns {Line[]} every line, marked as fixed template, as the signer's own answer, or as their name
 */
export function compose(letter, typed, answers, extra = {}) {
  /** @type {Line[]} */
  const lines = [];
  if (typed.to) lines.push({ kind: 'fixed', text: `Hello ${typed.to.trim()},` });
  for (const l of letter.open) lines.push({ kind: 'fixed', text: fill(l, typed) });
  for (const q of letter.questions) {
    const a = answers[q.id];
    if (a?.locked && a.text.trim()) lines.push({ kind: 'answer', label: q.label, text: tidy(a.text), q: q.id });
  }
  for (const l of letter.close) lines.push({ kind: 'fixed', text: fill(l, typed) });
  if (extra.rights && letter.rights) lines.push({ kind: 'fixed', text: RIGHTS_LINE });
  if (extra.replyUrl) lines.push({ kind: 'fixed', text: `You can reply here in one minute: ${extra.replyUrl}` });
  if (extra.how) lines.push({ kind: 'fixed', text: extra.how });
  lines.push({ kind: 'fixed', text: 'Thank you,' }, { kind: 'name', text: (typed.name ?? '').trim() || '____' });
  return lines;
}

/** @param {Line[]} lines */
export function plainText(lines) {
  return lines.map((l, i) => `${!i ? '' : l.kind === 'name' ? '\n' : '\n\n'}${l.kind === 'answer' ? `${l.label}${/[?…]$/.test(l.label ?? '') ? '' : ':'} ${l.text}` : l.text}`).join('');
}

/** The whole letter as sentences the avatar can sign, one for each line, without the web addresses. */
export function toSign(/** @type {Line[]} */ lines) {
  return lines.map((l) => (l.kind === 'answer' ? `${(l.label ?? '').replace(/…$/, '').replace(/([^?])$/, '$1.')} ${l.text}`
    : l.text.replace(/ Details: \S+/, '').replace(/:\s*https?:\/\/\S+/, '.').replace(/,$/, '.').replace(/([^.!?])$/, '$1.')));
}

/** Questions that still block a finished letter. */
export function openQuestions(/** @type {Letter} */ letter, /** @type {Record<string, { text: string, locked: boolean }>} */ answers) {
  return letter.questions.filter((q) => !q.optional && !(answers[q.id]?.locked && answers[q.id].text.trim()));
}
