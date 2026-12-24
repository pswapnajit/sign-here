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

/** Reads a short signed or typed reply at the check step. */
export function reply(/** @type {string} */ text) {
  const t = text.toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.split(' ').length > 7) return null;
  if (/\b(again|redo|repeat|over|start over|sign it again)\b/.test(t)) return 'again';
  if (/^(no|nope|not|wrong|incorrect|that's wrong|that is wrong|that's not)\b/.test(t) || /\b(wrong|not right|incorrect|not what i meant)\b/.test(t)) return 'no';
  if (/^(yes|yeah|yep|yup|right|correct|exactly|good|perfect|ok|okay|true|that's right|that is right|that's correct|that is correct|that's what i meant|sure|fine)\b/.test(t)) return 'yes';
  return null;
}

const SMALL = new Set('a an the and or but to of in on at for with is am are was were be been being it its it\'s this that there i me my we our you your he she they them their do does did have has had will would can could so as by from about just'.split(' '));

/** @param {string} text */
function content(text) {
  return new Set(text.toLowerCase().replace(/[^a-z0-9: ]+/g, ' ').split(/\s+/)
    .map((w) => (w in NUMBER_WORDS ? String(NUMBER_WORDS[/** @type {keyof typeof NUMBER_WORDS} */ (w)]) : w))
    .filter((w) => w && !SMALL.has(w))
    .map((w) => w.replace(/(?:ing|ed|es|s)$/, '')));
}

export const factKey = (/** @type {{ kind: string, text: string }} */ f) => f.text.toLowerCase()
  .replace(/\b([a-z]+)\b/g, (w) => (w in NUMBER_WORDS ? String(NUMBER_WORDS[/** @type {keyof typeof NUMBER_WORDS} */ (w)]) : w))
  .replace(/(\d+)(?:st|nd|rd|th)\b/g, '$1').replace(/[.,\s]/g, '').replace(/^(?:next|this)/, '');

/**
 * Two models read the same signing. Do they agree?
 * @param {string} first @param {string} second
 * @returns {{ agree: boolean, why: 'details' | 'meaning' | null }}
 */
export function compare(first, second) {
  if (!second.trim()) return { agree: true, why: null };
  const details = (/** @type {string} */ t) => new Set(facts(t).filter((f) => f.kind !== 'name').map(factKey));
  const [a, b] = [details(first), details(second)];
  if (a.size !== b.size || [...a].some((x) => !b.has(x))) return { agree: false, why: 'details' };
  const [x, y] = [content(first), content(second)];
  const shared = [...x].filter((w) => y.has(w)).length;
  const overlap = shared / Math.max(1, Math.min(x.size, y.size));
  return overlap >= 0.5 ? { agree: true, why: null } : { agree: false, why: 'meaning' };
}
