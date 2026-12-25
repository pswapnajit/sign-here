// Small, readable checks that decide when to ask the signer again.
// They never change the words. They only point at what is worth a second look.

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)days?';
const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000,
};
const NUM = `(?:\\d+(?:[.,]\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})`;

const RULES = [
  { kind: 'date', re: new RegExp(`\\b(?:${DAY},?\\s+)?${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, 'gi') },
  { kind: 'date', re: /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g },
  { kind: 'time', re: new RegExp(`\\b(?:at\\s+)?(?:\\d{1,2}(?::\\d{2})?|${Object.keys(NUMBER_WORDS).slice(0, 12).join('|')})(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|o['’]?clock)(?![a-z])`, 'gi') },
  { kind: 'time', re: /\b\d{1,2}:\d{2}\b/g },
  { kind: 'time', re: /\b(?:noon|midnight)\b/gi },
  { kind: 'date', re: new RegExp(`\\b(?:(?:next|this|last|every)\\s+)?${DAY}\\b`, 'gi') },
  { kind: 'date', re: /\b(?:(?:next|this|last)\s+(?:week|weekend|month|year)|today|tomorrow|tonight|yesterday)\b/gi },
  { kind: 'date', re: new RegExp(`\\b(?:a|an|${NUM}|few|couple(?: of)?)\\s+(?:days?|weeks?|months?|years?|hours?)\\s+ago\\b`, 'gi') },
  { kind: 'time', re: /\b(?:in the\s+)?(?:morning|afternoon|evening)s?\b/gi },
  { kind: 'number', re: new RegExp(`\\b${NUM}(?:\\s+|-)(?:hours?|minutes?|days?|weeks?|months?|years?|dollars?|percent|people|times)\\b`, 'gi') },
  { kind: 'number', re: new RegExp(`\\b${NUM}(?:st|nd|rd|th)?\\b`, 'gi') },
];
/** "At 2" is a time. "At 2 Baker Street" is not. */
const HOUR = new RegExp(`^(?:\\d{1,2}|${Object.keys(NUMBER_WORDS).slice(0, 12).join('|')})$`, 'i');
const isHour = (/** @type {string} */ text, /** @type {number} */ at, /** @type {string} */ raw) => HOUR.test(raw) && (Number(raw) || 1) <= 12
  && /\b(?:(?:at|around|before|after|until|till|from)|\d(?:\s*[ap]\.?m\.?)?\s+to)\s+$/i.test(text.slice(0, at)) && !/^\s+\p{Lu}/u.test(text.slice(at + raw.length));

/** Small words that carry no detail of their own. */
const SMALL = new Set(("a an the and or but to of in on at for with is am are was were be been being it its this that these those there here i me my mine we us our you your he him his she her they them their do does did have has had "
  + 'will would can could should may might so as by from about just please very really also too then all any some much many more lot lots who whom which because if when while able get gets got go goes going come comes coming came '
  + 'up out onto into over off someone somebody something thank thanks okay ok').split(' '));
/** Other words that open a sentence, so their capital letter does not make them a name. */
const OPENERS = new Set(('all some any many more lots since after before until every each both either neither only maybe sometimes usually yes no not now next last today tomorrow what where why how whose hello hi dear '
  + 'ask call tell contact meet send see same nobody everyone everybody anybody anyone most many other another one two three').split(' '));
const NOT_NAMES = new Set(('i i\'m i\'ve i\'ll i\'d asl english deaf american sign language god christmas thanksgiving easter usa us '
  + 'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december').split(' '));

/**
 * Days, times, numbers and names: the details that are costly to get wrong.
 * @param {string} text
 * @param {boolean} [named] the question asked for a name. Then a single first word can be one, too.
 * @returns {{ kind: 'date' | 'time' | 'number' | 'name', text: string, at: number }[]}
 */
export function facts(text, named = false) {
  /** @type {{ kind: any, text: string, at: number }[]} */
  const found = [];
  const taken = (/** @type {number} */ a, /** @type {number} */ b) => found.some((f) => a < f.at + f.text.length && b > f.at);
  for (const { kind, re } of RULES) {
    for (const m of text.matchAll(re)) {
      const raw = m[0].replace(/^at\s+/i, '');
      const at = m.index + (m[0].length - raw.length);
      if (raw.toLowerCase() === 'one' && !/\bone\s+(?:hundred|thousand|person|time|day|week|month|hour)/i.test(text.slice(at))) continue;
      if (!taken(at, at + raw.length)) found.push({ kind: kind === 'number' && isHour(text, at, raw) ? 'time' : kind, text: raw.trim(), at });
    }
  }
  for (const n of names(text, named)) if (!taken(n.at, n.at + n.text.length)) found.push({ kind: 'name', ...n });
  return found.sort((a, b) => a.at - b.at);
}

/** Words with a capital letter that belong together, such as "Dana Brooks". Every first word has one, so alone it says little. */
function names(/** @type {string} */ text, /** @type {boolean} */ named) {
  const found = [];
  for (const run of text.matchAll(/(?<![\p{L}\p{N}])(?:(?:Dr|Mrs?|Ms|Prof)\.\s*)?\p{Lu}[\p{L}'’-]+(?:\s+(?:\p{Lu}\.\s+)?\p{Lu}[\p{L}'’-]+)*/gu)) {
    const opens = /(?:^|[.!?])\s*$/.test(text.slice(0, run.index)) && !/^(?:Dr|Mrs?|Ms|Prof)\./.test(run[0]);
    /** @type {{ text: string, at: number }[]} */
    let name = [];
    const close = () => {
      const [first, last] = [name[0], name[name.length - 1]];
      if (first && (name.length > 1 || named || !(opens && first.at === run.index))) found.push({ text: text.slice(first.at, last.at + last.text.length), at: first.at });
      name = [];
    };
    for (const w of run[0].matchAll(/\S+/g)) {
      const [at, word] = [run.index + w.index, w[0].toLowerCase()];
      const first = opens && at === run.index;
      if (NOT_NAMES.has(word) || (first && (SMALL.has(word) || OPENERS.has(word)))) close();
      else name.push({ text: w[0], at });
    }
    close();
  }
  return found;
}

/** @param {string} text @param {'when' | undefined} needs @returns {string | null} what looks missing */
export function missing(text, needs) {
  if (needs !== 'when') return null;
  return facts(text).some((f) => f.kind === 'date' || f.kind === 'time') ? null : 'a day or a time';
}

const DATED = new RegExp(`^((?:mon|tues|wednes|thurs|fri|satur|sun)day),?\\s+(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`, 'i');
/**
 * A wrong day on a letter is costly, and this one needs no second model: when
 * January 12 is a Tuesday, "Thursday, January 12" cannot be right.
 * @returns {string | null} for example "January 12 is a Tuesday."
 */
export function oddDay(/** @type {string} */ text, today = new Date()) {
  for (const f of facts(text)) {
    const [, said, name, day, year] = f.text.match(DATED) ?? [];
    if (!said) continue;
    const month = MONTHS.findIndex((m) => m.startsWith(name.slice(0, 3).toLowerCase()));
    // Without a year it is the last one or the next one.
    const near = (year ? [Number(year)] : [-1, 0, 1].map((n) => today.getFullYear() + n)).map((y) => new Date(y, month, Number(day)))
      .filter((d) => d.getMonth() === month).sort((a, b) => Math.abs(+a - +today) - Math.abs(+b - +today)).slice(0, 2);
    const names = near.map((d) => d.toLocaleDateString('en-US', { weekday: 'long' }));
    if (names.length && !names.some((n) => n.toLowerCase() === said.toLowerCase())) return `${MONTHS[month][0].toUpperCase()}${MONTHS[month].slice(1)} ${Number(day)}${year ? `, ${year},` : ''} is a ${names[0]}.`;
  }
  return null;
}

const YES = "yes|yeah|yep|yup|right|correct|exactly|that's right|that is right|that's correct|that is correct|that's it|that is it|that's what i mean|that is what i mean|that's what i meant|that is what i meant";

/**
 * Reads a short signed reply at the check step. A yes puts words on a letter,
 * so it has to be nothing but a yes: "yes, but change Tuesday" is not one.
 * @returns {'yes' | 'no' | 'again' | null}
 */
export function reply(/** @type {string} */ text) {
  if (text.includes('?')) return null;
  const t = text.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 9) return null;
  if (new RegExp(`^(?:(?:${YES})(?: |$))+$`).test(t)) return 'yes';
  if (/^(?:no|nope|not|wrong|incorrect|that's wrong|that is wrong|that's not)\b/.test(t) || /\b(?:wrong|not right|incorrect|not what i mean(?:t)?)\b/.test(t)) return 'no';
  if (/^(?:please )?(?:again|repeat|sign it again|show me again|one more time)(?: please)?$/.test(t) || /\b(?:repeat (?:that|it)|sign (?:that|it) again)\b/.test(t)) return 'again';
  return null;
}

/**
 * Reads a short signed reply when there are two readings to choose from. The
 * chosen one is signed back once more and still needs a yes.
 * @returns {'one' | 'two' | 'neither' | null}
 */
export function choice(/** @type {string} */ text) {
  const t = text.toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:i (?:mean|meant|want|choose|pick)|it is|it's|that is|that's) /, '').replace(/^(?:the )?(?:number )?/, '').replace(/ (?:one|is right|please)$/, '');
  if (/^(?:one|1|1st|first)$/.test(t)) return 'one';
  if (/^(?:two|2|2nd|second)$/.test(t)) return 'two';
  if (/^(?:no|none|neither|both wrong|both are wrong|none of them|no no)$/.test(t)) return 'neither';
  return null;
}

const number = (/** @type {string} */ w) => (w in NUMBER_WORDS ? String(NUMBER_WORDS[/** @type {keyof typeof NUMBER_WORDS} */ (w)]) : w);
/** Only for comparing. "Classes" and "class", or "leaking" and "leaks", end up the same. */
function stem(/** @type {string} */ w) {
  while (w.length > 3 && /(?:ing|ed|es|s|e)$/.test(w)) w = w.replace(/(?:ing|ed|es|s|e)$/, '');
  return w;
}
/** Two models may pick another word for the same sign. These pairs do not change what was said. */
const SAME = new Map(['yes yeah yep yup', 'start begin began begun since', 'every each', 'problem trouble issue', 'break broke broken', 'class course lesson', 'repair fix', 'teacher instructor professor',
  'interpreter interpret interpretation', 'mother mom', 'father dad', 'child children kid', 'doctor physician dr', 'large big', 'small little', 'sick ill', 'person people',
  'many much lot lots', 'some few several', 'all whole entire', 'more another extra', 'leak drip', 'clog block plug', 'fridge refrigerator', 'heater heat', 'bathroom restroom', 'home house',
  'job work', 'allergy allergic', 'help assist assistance', 'schedule book reserve', 'phone telephone cellphone', 'tv television', 'photo picture']
  .flatMap((row) => { const [first, ...rest] = row.split(' ').map(stem); return rest.map((w) => /** @type {[string, string]} */ ([w, first])); }));
const root = (/** @type {string} */ w) => SAME.get(stem(w)) ?? stem(w);
/** To want, to need and to like something: on a form all of them ask for it. */
const ASKING = new Set(['want', 'need', 'like', 'prefer', 'wish'].map(stem));
const NEGATIONS = ['not', 'no', 'never', 'without', 'cannot', 'nobody', 'nothing', 'none', 'except', 'unless', 'stopped'];
/** Small words for an amount. "All the lights" and "some of the lights" are two different repairs. */
const AMOUNTS = new Set('all some many much more lot lots'.split(' '));
/** Lower case, and every "not" written out. "It stopped working" is one of them. */
const spoken = (/** @type {string} */ text) => text.toLowerCase().replace(/’/g, "'").replace(/\bcan't\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not').replace(/'(?:s|re|ve|ll|d|m)\b/g, ' ')
  .replace(/\bno one\b/g, 'nobody').replace(/\bno longer\b|\b(?:unable|not able) to\b/g, 'not').replace(/\bother than\b/g, 'except').replace(/\bstopped(?! \w+ing\b)/g, 'stop');
/** Without capitals and punctuation, nothing is left that a hand would show. */
const flat = (/** @type {string} */ text) => spoken(text).replace(/[^\p{L}\p{N}:]+/gu, ' ').trim().replace(/^(?:no|nope|nothing|none)(?: (?:no|nothing|else|more|thank|thanks|you|that is all|that all))*$/, 'no');
const EVERY = new RegExp(`\\bevery\\s+${DAY}(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:and|or)\\s+)${DAY})+`, 'gi');
const ORDINALS = 'first second third fourth fifth sixth seventh eighth ninth tenth'.split(' ');
/** One way of writing for what two models may write in two ways. "Room 2 1 4" is how a finger-spelled number can come back. */
const level = (/** @type {string} */ text) => text.replace(/\b\d(?: \d)+\b|\b(?:\d{3}[ .-])?\d{3}[ .-]\d{4}\b/g, (m) => m.replace(/[ .-]/g, ''))
  .replace(new RegExp(`\\b(${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?),?\\s+(${DAY})\\b`, 'gi'), '$2, $1')
  .replace(/\bmonday\s*(?:to|through|thru|until|[-–])\s*friday\b/gi, 'weekdays').replace(/\b(\d+|\w+) years? old\b/gi, '$1')
  .replace(/(\d)\s+(?:o['’]clock\s+)?in the morning\b/gi, '$1 am').replace(/(\d)\s+(?:o['’]clock\s+)?(?:in the (?:afternoon|evening)|at night)\b/gi, '$1 pm')
  .replace(/\bbetween\s+(\S+(?:\s+[ap]\.?m\.?)?)\s+and\s+/gi, 'from $1 to ')
  .replace(new RegExp(`\\b(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH})\\b(?!\\s+\\d{1,2}\\b)`, 'gi'), '$2 $1')
  .replace(EVERY, (m) => m.replace(new RegExp(`(?<!every\\s+)\\b(?=${DAY}\\b)`, 'gi'), 'every '))
  .replace(new RegExp(`\\b(?:${ORDINALS.join('|')})\\b`, 'gi'), (w) => `${ORDINALS.indexOf(w.toLowerCase()) + 1}th`)
  .replace(/\bhalf past (\w+)/gi, (m, h) => (/^\d+$/.test(number(h.toLowerCase())) ? `${number(h.toLowerCase())}:30` : m))
  .replace(/\b(?:Doctor|Dr)(?=\s+\p{Lu})/gu, 'Dr.').replace(/\b(Mrs?|Ms|Prof)(?=\s+\p{Lu})/gu, '$1.');

/** The words that carry the meaning, without the details, which are compared on their own. */
function content(/** @type {string} */ text, /** @type {{ text: string, at: number }[]} */ details) {
  let rest = text;
  for (const f of [...details].reverse()) rest = `${rest.slice(0, f.at).replace(/\b(?:before|by|after|until|till|to|through|thru|since|from)\s+(?:the\s+)?$/i, '')} ${rest.slice(f.at + f.text.length)}`;
  return new Set(spoken(rest).replace(/\b(?:instead of|rather than)\b/g, ' ').replace(/[^a-z0-9: ]+/g, ' ').split(/\s+/).map(number)
    .filter((w) => w && (!SMALL.has(w) || AMOUNTS.has(w)) && !NEGATIONS.includes(w)).map(root).filter((w) => !ASKING.has(w)));
}

/** The word each "not" is about. "In person, not on video" and "on video, not in person" share every word. */
function negated(/** @type {string} */ text) {
  const words = spoken(text).replace(/\b(?:instead of|rather than)\b/g, 'not').replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  const found = new Set();
  words.forEach((w, i) => {
    if (!NEGATIONS.includes(w)) return;
    found.add(root(number(words.slice(i + 1).find((x) => !SMALL.has(x) && !NEGATIONS.includes(x)) ?? ''))); // "I can't go" is about nothing else, and still a "not"
  });
  return found;
}

const MONTHS = 'january february march april may june july august september october november december'.split(' ');

/** One spelling for each detail, so "2 pm" and "2:00 p.m." are the same. */
export const factKey = (/** @type {{ kind: string, text: string }} */ f) => f.text.toLowerCase()
  .replace(/^(\d{1,2})\/(\d{1,2})/, (m, month, day) => (MONTHS[month - 1] ? `${MONTHS[month - 1]} ${day}` : m))
  .replace(/\b(jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)\b\.?/, (m) => MONTHS.find((x) => x.startsWith(m.slice(0, 3))) ?? m)
  .replace(/\b[a-z]+\b/g, number)
  .replace(new RegExp(`^${DAY},?\\s+(?=(?:${MONTHS.join('|')})\\b)`), '') // the weekday only repeats what the date says
  .replace(/^((?:mon|tues|wednes|thurs|fri|satur|sun)day)s$/, 'every $1')
  .replace(/(\d+)(?:st|nd|rd|th)\b/g, '$1').replace(/:00\b/g, '').replace(/o['’]clock/, '').replace(/^(?:this|in the)\s/, '')
  .replace(/^(\d+)[\s-]+(hour|minute|day|week|month|year|dollar|time)s?$/, '$1$2').replace(/^doctor\s/, 'dr').replace(/^professor\s/, 'prof').replace(/[.,\s/]/g, '');

/** What stands right before a day or a time belongs to it: "after 2 pm" is not "at 2 pm". */
function bound(/** @type {string} */ text, /** @type {{ kind: string, at: number }} */ f) {
  const before = text.slice(0, f.at);
  if (f.kind !== 'date' && f.kind !== 'time') return '';
  if (/\b(?:before|by)\s+(?:the\s+)?$/i.test(before)) return 'before ';
  if (/\bafter\s+(?:the\s+)?$/i.test(before)) return 'after ';
  return /(?:\b(?:until|till|to|through|thru)\s+|[\p{L}\d.]\s*[-–—]\s*)(?:the\s+)?$/iu.test(before) ? 'until ' : '';
}

/** @typedef {{ kind: string, key: string, day: string }} Detail */
const detail = (/** @type {string} */ text) => (/** @type {{ kind: any, text: string, at: number }} */ f) => ({ kind: f.kind, key: bound(text, f) + factKey(f), day: f.text.match(DATED)?.[1].toLowerCase() ?? '' });
/** "At 2" and "2 pm" can both be true. "2 am" and "2 pm" cannot. */
const sameFact = (/** @type {Detail} */ a, /** @type {Detail} */ b) => a.key === b.key
  || (a.kind === 'time' && b.kind === 'time' && a.key.replace(/[ap]m$/, '') === b.key.replace(/[ap]m$/, '') && /[ap]m$/.test(a.key) !== /[ap]m$/.test(b.key));
const clash = (/** @type {Detail} */ a, /** @type {Detail} */ b) => Boolean(a.day && b.day && a.day !== b.day);

/** The same details on both sides. "Monday at 2 and Tuesday at 4" is not "Monday at 4 and Tuesday at 2". */
function sameAll(/** @type {Detail[]} */ a, /** @type {Detail[]} */ b) {
  const match = (/** @type {Detail} */ x, /** @type {Detail} */ y) => sameFact(x, y) && !clash(x, y);
  if (!a.every((x) => b.some((y) => match(x, y))) || !b.every((y) => a.some((x) => match(x, y)))) return false;
  return ['date', 'time'].every((kind) => {
    const [x, y] = [a, b].map((list) => list.filter((f, i) => f.kind === kind && list.findIndex((g) => sameFact(f, g)) === i));
    return x.length !== y.length || x.every((f, i) => sameFact(f, y[i]));
  });
}

/** Who does it, and to whom. "I should call him" and "He should call me" share every other word. */
function people(/** @type {string} */ text) {
  const you = /(^|[.,!?]|\b(?:and|but|if|when|that|can|could|will|would|do|did|are|have|should|may))\s+you\b/g;
  const t = ` ${spoken(text)} `;
  const rest = t.replace(you, '$1 ').replace(/\bthank you\b/g, ' ');
  return [
    new Set([/\b(?:i|we)\b/.test(t) && 'me', /\b(?:he|she|they)\b/.test(t) && 'them', rest !== t && t.search(you) >= 0 && 'you'].filter(Boolean)),
    new Set([/\b(?:me|us)\b/.test(rest) && 'me', /\b(?:him|them)\b/.test(rest) && 'them', /\byou\b/.test(rest) && 'you'].filter(Boolean)),
  ];
}
/** "A fever and a cough" against "a fever": something was left out. */
function added(/** @type {string} */ text, /** @type {Set<string>} */ other) {
  let after = false;
  return spoken(text).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).some((w) => {
    if (w === 'and') after = true;
    else if (!SMALL.has(w)) { const more = after && !ASKING.has(root(w)) && !other.has(root(number(w))); after = false; return more; }
    return false;
  });
}
const apart = (/** @type {Set<any>} */ a, /** @type {Set<any>} */ b) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));
const OWNER = { my: 'me', our: 'me', your: 'you', his: 'them', her: 'them', their: 'them' };
/** Whose it is, for each thing: "my mother" and "her mother" are two people. */
function owners(/** @type {string} */ text) {
  const words = spoken(text).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter(Boolean);
  return new Map(words.flatMap((w, i) => (w in OWNER && words[i + 1] && !SMALL.has(words[i + 1]) ? [/** @type {[string, string]} */ ([root(words[i + 1]), OWNER[/** @type {keyof typeof OWNER} */ (w)]])] : [])));
}
/** Words that turn a sentence around, and what may stand in the other reading for them. */
const TURNS = [[/\bor\b/i], [/\bonly\b/i], [/\boff\b/i, /\b(?:off|out)\b/i], [/\bout\b/i, /\b(?:out|off|outside|away|from)\b/i], [/\bboth\b/i, /\b(?:both|and|two|2|all)\b/i], [/\bdeaf\b/i], [/\bif\b/i, /\b(?:if|when|whenever)\b/i], [/\b(?:under|below|beneath|underneath)\b/i], [/\babove\b/i, /\b(?:above|over)\b/i], [/\bbehind\b/i], [/\boutside\b/i, /\b(?:outside|outdoors)\b/i]];
const turned = (/** @type {string} */ a, /** @type {string} */ b) => TURNS.some(([word, other = word]) => word.test(a) && !other.test(b));

/**
 * Two models read the same signing. Do they agree? This only decides whether
 * to ask the signer, so when in doubt it says no. One word in place of another,
 * such as "sink" and "heater", is what a wrong reading looks like.
 * @param {string} first @param {string} second
 * @returns {{ agree: boolean, why: 'details' | 'not' | 'meaning' | null }}
 */
export function compare(first, second) {
  if (!second.trim()) return { agree: true, why: null };
  const [one, two] = [level(first), level(second)];
  if (flat(one) === flat(two)) return { agree: true, why: null };
  const [a, b] = [facts(one), facts(two)];
  const plain = (/** @type {typeof a} */ list) => list.filter((f) => f.kind !== 'name');
  if (!sameAll(plain(a).map(detail(one)), plain(b).map(detail(two)))) return { agree: false, why: 'details' };
  // One reading may write "Science Building" and the other "science building". What counts is whether the words are there.
  const words = (/** @type {string} */ text) => flat(text).split(' ');
  const [n, m] = [a, b].map((list) => list.filter((f) => f.kind === 'name').flatMap((f) => words(f.text)));
  if (n.some((w) => !words(two).includes(w)) || m.some((w) => !words(one).includes(w))) return { agree: false, why: 'details' };
  const [no, nor] = [negated(first), negated(second)];
  if (no.size !== nor.size || [...no].some((w) => !nor.has(w))) return { agree: false, why: 'not' };
  const [who, whose] = [[people(one), people(two)], [owners(one), owners(two)]];
  const others = [0, 1].some((i) => apart(who[0][i], who[1][i])) || [...whose[0]].some(([thing, one]) => whose[1].has(thing) && whose[1].get(thing) !== one);
  const [x, y] = [content(one, plain(a)), content(two, plain(b))];
  const [least, most] = [Math.min(x.size, y.size), Math.max(x.size, y.size)];
  const shared = [...x].filter((w) => y.has(w)).length;
  const swapped = x.size > shared && y.size > shared;
  const lost = (most - least > 2 && least / most < 0.5) // one of them has left out more than half
    || (x.size > shared && added(one, new Set(words(two).map(number).map(root)))) || (y.size > shared && added(two, new Set(words(one).map(number).map(root))));
  const same = !others && !swapped && !lost && (least > 0 || most === 0 || plain(a).length > 0);
  return same && !turned(one, two) && !turned(two, one) ? { agree: true, why: null } : { agree: false, why: 'meaning' };
}
