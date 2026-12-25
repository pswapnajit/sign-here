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
  { kind: 'number', re: new RegExp(`\\b${NUM}(?:st|nd|rd|th)?\\b`, 'gi') },
];

const NOT_NAMES = new Set(('i i\'m i\'ve i\'ll i\'d asl english deaf american sign language god christmas thanksgiving easter usa us '
  + 'monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december').split(' '));

/**
 * Days, times, numbers and names: the details that are costly to get wrong.
 * @param {string} text
 * @returns {{ kind: 'date' | 'time' | 'number' | 'name', text: string, at: number }[]}
 */
export function facts(text) {
  /** @type {{ kind: any, text: string, at: number }[]} */
  const found = [];
  const taken = (/** @type {number} */ a, /** @type {number} */ b) => found.some((f) => a < f.at + f.text.length && b > f.at);
  for (const { kind, re } of RULES) {
    for (const m of text.matchAll(re)) {
      const raw = m[0].replace(/^at\s+/i, '');
      const at = m.index + (m[0].length - raw.length);
      if (raw.toLowerCase() === 'one' && !/\bone\s+(?:hundred|thousand|person|time|day|week|month|hour)/i.test(text.slice(at))) continue;
      if (!taken(at, at + raw.length)) found.push({ kind, text: raw.trim(), at });
    }
  }
  for (const m of text.matchAll(/(?<![.!?]\s)(?<!^)\b[A-Z][a-zA-Z'’]+(?:\s+[A-Z][a-zA-Z'’]+)*/g)) {
    const words = m[0].split(/\s+/).filter((w) => !NOT_NAMES.has(w.toLowerCase()));
    if (!words.length) continue;
    const name = words.join(' ');
    const at = text.indexOf(name, m.index);
    if (at >= 0 && !taken(at, at + name.length)) found.push({ kind: 'name', text: name, at });
  }
  return found.sort((a, b) => a.at - b.at);
}

/** @param {string} text @param {'when' | undefined} needs @returns {string | null} what looks missing */
export function missing(text, needs) {
  if (needs !== 'when') return null;
  return facts(text).some((f) => f.kind === 'date' || f.kind === 'time') ? null : 'a day or a time';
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

const SMALL = new Set("a an the and or but to of in on at for with is am are was were be been being it its it's this that there i me my we our you your he she they them their do does did have has had will would can could so as by from about just please".split(' '));

const number = (/** @type {string} */ w) => (w in NUMBER_WORDS ? String(NUMBER_WORDS[/** @type {keyof typeof NUMBER_WORDS} */ (w)]) : w);
const stem = (/** @type {string} */ w) => w.replace(/(?:ing|ed|es|s)$/, '');
/** "room 2 1 4" is how a finger-spelled number can come back. */
const joined = (/** @type {string} */ text) => text.replace(/\b\d(?: \d)+\b/g, (m) => m.replace(/ /g, ''));

/** The words that carry the meaning, without the details, which are compared on their own. */
function content(/** @type {string} */ text, /** @type {{ text: string, at: number }[]} */ details) {
  let rest = text;
  for (const f of [...details].reverse()) rest = `${rest.slice(0, f.at)} ${rest.slice(f.at + f.text.length)}`;
  return new Set(rest.toLowerCase().replace(/[^a-z0-9: ]+/g, ' ').split(/\s+/).map(number).filter((w) => w && !SMALL.has(w)).map(stem));
}

/** The word each "not" is about. "In person, not on video" and "on video, not in person" share every word. */
function negated(/** @type {string} */ text) {
  const words = text.toLowerCase().replace(/’/g, "'").replace(/\bcan't\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not').replace(/\b(?:instead of|rather than)\b/g, 'not')
    .replace(/[^a-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
  const found = new Set();
  words.forEach((w, i) => {
    if (!['not', 'no', 'never', 'without', 'cannot'].includes(w)) return;
    const about = words.slice(i + 1).find((x) => !SMALL.has(x));
    if (about) found.add(stem(number(about)));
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
  .replace(/(\d+)(?:st|nd|rd|th)\b/g, '$1').replace(/:00\b/g, '').replace(/o['’]clock/, '').replace(/^(?:next|this|in the)\s/, '').replace(/[.,\s/]/g, '');

/** "At 2" and "2 pm" can both be true. "2 am" and "2 pm" cannot. */
const sameFact = (/** @type {string} */ a, /** @type {string} */ b) => a === b
  || (a.replace(/[ap]m$/, '') === b.replace(/[ap]m$/, '') && /[ap]m$/.test(a) !== /[ap]m$/.test(b));

const sameAll = (/** @type {string[]} */ a, /** @type {string[]} */ b) => a.every((x) => b.some((y) => sameFact(x, y))) && b.every((y) => a.some((x) => sameFact(x, y)));

/**
 * Two models read the same signing. Do they agree? This only decides whether
 * to ask the signer, so when in doubt it says no.
 * @param {string} first @param {string} second
 * @returns {{ agree: boolean, why: 'details' | 'not' | 'meaning' | null }}
 */
export function compare(first, second) {
  if (!second.trim()) return { agree: true, why: null };
  const [one, two] = [joined(first), joined(second)];
  const [a, b] = [facts(one), facts(two)];
  const keys = (/** @type {typeof a} */ list, /** @type {boolean} */ names) => list.filter((f) => (f.kind === 'name') === names).map(factKey);
  if (!sameAll(keys(a, false), keys(b, false))) return { agree: false, why: 'details' };
  // A name can be written small in one reading, so names only count when both have some.
  const [n, m] = [keys(a, true), keys(b, true)];
  if (n.length && m.length && !sameAll(n, m)) return { agree: false, why: 'details' };
  const [no, nor] = [negated(first), negated(second)];
  if (no.size !== nor.size || [...no].some((w) => !nor.has(w))) return { agree: false, why: 'not' };
  const plain = (/** @type {typeof a} */ list) => list.filter((f) => f.kind !== 'name');
  const [x, y] = [content(one, plain(a)), content(two, plain(b))];
  const least = Math.min(x.size, y.size);
  const shared = [...x].filter((w) => y.has(w)).length;
  const same = least ? shared / least >= 0.5 : x.size === y.size || plain(a).length > 0;
  return same ? { agree: true, why: null } : { agree: false, why: 'meaning' };
}
