// One way of writing for what two models may write in two ways: "the 12th of
// January" and "January 12", "$950" and "950 dollars". Only for comparing and
// for finding days. Nothing from here is ever shown or put on a letter.

export const MONTHS = 'january february march april may june july august september october november december'.split(' ');
const WEEKDAYS = 'monday tuesday wednesday thursday friday saturday sunday'.split(' ');
export const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
export const DAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)days?';

const ONES = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
/** @type {Record<string, number>} */
export const NUMBER_WORDS = Object.fromEntries([...ONES.map((w, i) => [w, i + 1]), ...TENS.map((w, i) => [w, i * 10 + 20]), ['hundred', 100], ['thousand', 1000]]);
/** One to twelve, as a clock has them. */
export const HOURS = ONES.slice(0, 12).join('|');
export const ORDINALS = 'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth'.split(' ');
export const number = (/** @type {string} */ w) => (Object.hasOwn(NUMBER_WORDS, w) ? String(NUMBER_WORDS[w]) : w);

/** "Nine hundred fifty" is 950, and "two fourteen" is how people say 214. */
function digits(/** @type {string} */ words) {
  let [done, thousands, now] = ['', 0, NaN];
  for (const w of words.toLowerCase().split(/[\s-]+/)) {
    if (w === 'and') continue;
    const n = NUMBER_WORDS[w] ?? 0; // zero
    if (n === 1000) [thousands, now] = [(now || 1) * 1000, 0];
    else if (n === 100) now = (now || 1) * 100;
    else if (Number.isNaN(now)) now = n;
    else if (n > 0 && ((now % 100 === 0 && now + thousands > 0) || (n < 10 && now % 100 >= 20 && now % 10 === 0))) now += n;
    else { done += thousands + now; [thousands, now] = [0, n]; }
  }
  return done + (thousands + now);
}

const WORD = `(?:${Object.keys(NUMBER_WORDS).join('|')}|zero)`;
const UNIT = '(?:hours?|minutes?|days?|weeks?|months?|years?|people|persons?|dollars?|percent|times)\\b';
const COUNT = `(?:\\d+|${ONES.join('|')})`;
const NUMBERED = COUNT.replace('one|', '');
const LONG = '(?:hour|minute|day|week|month|year)s?';
const FULL = `(?:${MONTHS.map((m) => m[0].toUpperCase() + m.slice(1)).join('|')})`;
const NTH = '(?:st|nd|rd|th)';
const long = (/** @type {string} */ month) => { const m = MONTHS.find((x) => x.startsWith(month.slice(0, 3).toLowerCase())) ?? month; return m[0].toUpperCase() + m.slice(1); };
const weekday = (/** @type {string} */ short) => { const d = WEEKDAYS.find((x) => x.startsWith(short.toLowerCase())) ?? short; return d[0].toUpperCase() + d.slice(1); };
const re = (/** @type {string} */ source, flags = 'gi') => new RegExp(source, flags);

/** In this order: later lines count on what earlier ones have written. @type {[RegExp, any][]} */
const RULES = [
  // Numbers. "Room 2 1 4" is how a finger-spelled number can come back.
  [/\b\d(?: \d)+\b(?![/:])|\b(?:\d{3}[ .-])?\d{3}[ .-]\d{4}\b/g, (/** @type {string} */ m) => m.replace(/[ .-]/g, '')],
  [/(\d),(?=\d{3}\b)/g, '$1'],
  [/\$\s?(\d+(?:\.\d+)?)(?:\s+dollars\b)?/gi, '$1 dollars'],
  [/(\d)\.00\b/g, '$1'],
  [/\bper\b/gi, 'a'],
  [/\btwice\b/gi, '2 times'],
  // Times.
  [re(`\\b(at|around|before|after|until|till|from|to|by)\\s+(${HOURS})\\s+((?:ten|fifteen|twenty|thirty|forty|fifty)(?:[\\s-]five)?)\\b(?!\\s+${UNIT})`), (/** @type {string} */ _, /** @type {string} */ at, /** @type {string} */ h, /** @type {string} */ m) => `${at} ${number(h.toLowerCase())}:${digits(m)}`],
  [re(`\\b(half|quarter) (past|after|to) (${HOURS}|\\d{1,2})\\b`), (/** @type {string} */ _, /** @type {string} */ part, /** @type {string} */ side, /** @type {string} */ hour) => {
    const h = Number(number(hour.toLowerCase()));
    return /half/i.test(part) ? `${h}:30` : /to/i.test(side) ? `${h === 1 ? 12 : h - 1}:45` : `${h}:15`;
  }],
  [re(`\\b(${HOURS})(?=\\s+(?:o['’]?clock\\s+)?(?:in the (?:morning|afternoon|evening)|at night)\\b)`), (/** @type {string} */ h) => number(h.toLowerCase())],
  [/(\d)\s+(?:o['’]?clock\s+)?in the morning\b/gi, '$1 am'],
  [/(\d)\s+(?:o['’]?clock\s+)?(?:in the (?:afternoon|evening)|at night)\b/gi, '$1 pm'],
  [/\b(?:12\s+)?noon\b/gi, '12 pm'],
  [/\b(?:12\s+)?midnight\b/gi, '12 am'],
  [/\bbetween\s+(\S+(?:\s+[ap]\.?m\.?)?)\s+and\s+/gi, 'from $1 to '],
  // "Thursday morning at 10" is "Thursday at 10 am".
  [/\b(?:(?:in|on) the )?(morning|afternoon|evening)\s+at\s+(\d{1,2}(?::\d\d)?)(?:\s*[ap]\.?m\b\.?)?(?!\d|\s*[ap]\.?m)/gi, (/** @type {string} */ _, /** @type {string} */ part, /** @type {string} */ at) => `at ${at} ${/morning/i.test(part) ? 'am' : 'pm'}`],
  // How long.
  [/\bhalf an hour\b|\ba half[- ]hour\b/gi, '30 minutes'],
  [/(?<!\b(?:dollars?|times?|once|\d)\s)\ban hour\b/gi, '1 hour'],
  [re(`\\b(${NUMBERED}) more (?=${LONG}\\b)`), '$1 '],
  [/\bboth (?:of )?(?=(?:my|our|the|his|her|their|your)\b)/gi, '2 of '],
  [re(`(?<!\\b(?:the|my|our|your|${MONTHS.join('|')})\\s)\\bfirst(?=\\s*(?:$|[.,;!?]|(?:and|then|before)\\b))`), ''],
  [re(`\\bfor\\s+((?:about\\s+)?${COUNT}\\s+${LONG})(?:\\s+now)?,\\s+(?=[^.!?]*\\b(?:has|have)\\s+(?:not\\s+)?been\\b)`), '$1 ago '],
  [re(`\\beach (?=${DAY})`), 'every '],
  // Number words, once the times are out of the way.
  [re(`\\b${WORD}(?:(?:[\\s-]+|(?<=hundred|thousand)\\s+and\\s+)${WORD})+\\b`), digits],
  [re(`\\b(?:(${TENS.join('|')})[\\s-]+)?(${ORDINALS.join('|')}|thirtieth)\\b`), (/** @type {string} */ _, /** @type {string | undefined} */ tens, /** @type {string} */ nth) => `${(tens ? NUMBER_WORDS[tens.toLowerCase()] : 0) + (ORDINALS.indexOf(nth.toLowerCase()) + 1 || 30)}th`],
  [/\b(\d+|\w+) years? old\b/gi, '$1'],
  [re(`\\b(?:ages?|aged)\\s+(?=${COUNT}\\b)`), ''],
  // "It has been leaking for 3 days" and "it started 3 days ago".
  [re(`\\b((?:has|have|['’]s|['’]ve)\\s+(?:not\\s+)?(?:been|had)\\b[^.!?]*?)\\bfor\\s+(?:about\\s+|the\\s+(?:last|past)\\s+)?((?:${COUNT}|an?)\\s+(?:days?|weeks?|months?|years?))\\b(?!\\s+ago)`), '$1$2 ago'],
  [/\b(for|about|around|takes?|took|lasts?|lasted|within|in|after)\s+an?\s+(hour|minute|day|week|month|year)\b/gi, '$1 1 $2'],
  [/\b(end|beginning|start|middle) of this (?=week|month|year)/gi, '$1 of the '],
  [re(`\\b(?:takes?|took)\\s+(?=(?:about\\s+|around\\s+|up to\\s+)?${COUNT}\\s+${LONG}\\b)`), 'last '],
  [re(`\\b(${COUNT}\\s+${LONG})\\s+long\\b`), 'last $1'],
  // Dates: the weekday first if there is one, then the month, then the day.
  [re(`(?<![\\d/]|\\d )(0?[1-9]|1[0-2])\\/(0?[1-9]|[12]\\d|3[01])(?:\\/(?:20)?(\\d\\d))?\\b(?!\\/|\\s+${UNIT})`, 'g'), (/** @type {string} */ _, /** @type {string} */ m, /** @type {string} */ d, /** @type {string | undefined} */ y) => `${long(MONTHS[Number(m) - 1])} ${Number(d)}${y ? `, 20${y}` : ''}`],
  [re(`\\b(${MONTH})\\b\\.?(?=\\s+\\d)`), (/** @type {string} */ _, /** @type {string} */ m) => long(m)],
  [re(`\\b(?:the\\s+)?(\\d{1,2})${NTH}?\\s+(of\\s+)?(${MONTH})\\b(?!\\.?\\s+\\d{1,2}\\b)`), (/** @type {string} */ m, /** @type {string} */ d, /** @type {string | undefined} */ of, /** @type {string} */ month) => (of || /^[A-Z]/.test(month) ? `${long(month)} ${d}` : m)],
  [re(`\\b(mon|tues?|wed|thu(?:rs?)?|fri|sat|sun)\\b\\.?(?=,?\\s+${MONTH}\\s+\\d)`), (/** @type {string} */ _, /** @type {string} */ d) => weekday(d)],
  [re(`(?<!${DAY},?\\s+)\\b(${FULL}\\s+\\d{1,2}${NTH}?(?:,?\\s+\\d{4})?),?\\s+\\(?(?:a\\s+)?(${DAY})\\b\\)?(?!,?\\s+${FULL})`), '$2, $1'],
  [re(`\\b(${FULL})\\s+(\\d{1,2})${NTH}?((?:\\s*,\\s*\\d{1,2}${NTH}?)*)(\\s*,?\\s*(?:and|or|to|through|thru|until|till)\\s+|\\s*[-–—]\\s*)(\\d{1,2})${NTH}?\\b(?![:/]|\\s*(?:[ap]\\.?m\\b|o['’]?clock)|\\s+${UNIT})`),
    (/** @type {string} */ _, /** @type {string} */ month, /** @type {string} */ from, /** @type {string} */ more, /** @type {string} */ link, /** @type {string} */ to) => `${month} ${from}${more.replace(/\d+/g, `${month} $&`)}${/[-–—]/.test(link) ? ' to ' : link}${month} ${to}`],
  // "Tuesday and Thursday, January 5 and 7": each day goes with its own date.
  [re(`\\b(${DAY})(?:\\s*,?\\s*(?:and|or)|\\s*,)\\s+(${DAY}),?\\s+(${FULL}\\s+\\d{1,2})(\\s*,?\\s*(?:and|or)\\s+)(${FULL}\\s+\\d{1,2})\\b`), '$1, $3$4$2, $5'],
  // Weeks.
  [/\bmonday\s*(?:to|through|thru|until|[-–])\s*friday\b/gi, 'weekdays'],
  [/\b(?:every\s+)?saturdays?\s*(?:and|&)\s*(?:every\s+)?sundays?\b/gi, 'weekend'],
  [re(`\\bevery\\s+${DAY}(?:(?:\\s*,\\s*(?:and\\s+|or\\s+)?|\\s+(?:and|or)\\s+)${DAY})+`), (/** @type {string} */ m) => m.replace(re(`(?<!every\\s+)\\b(?=${DAY}\\b)`), 'every ')],
  // Addresses and titles.
  [/\b((?!The\b)\p{Lu}\p{L}+|\d+(?:st|nd|rd|th))\s+St\b/gu, '$1 Street'],
  [/\bRd\b/g, 'Road'], [/\bAve\b/g, 'Avenue'], [/\bBlvd\b/g, 'Boulevard'], [/\b[Aa]pt\b\.?/g, 'Apartment'], [/\b[Rr]m\b\.?/g, 'Room'],
  [/\b([Aa]partment|[Uu]nit|[Rr]oom|[Ss]uite|[Bb]uilding|[Gg]ate|[Gg]rade)\s+(\d+)\s+(\p{Lu})\b/gu, '$1 $2$3'],
  [/\b(?:Doctor|Dr)(?=\s+\p{Lu})/gu, 'Dr.'],
  [/\b(Mrs?|Ms|Prof)(?=\s+\p{Lu})/gu, '$1.'],
  // "One cat" and "a cat".
  [re(`(?<!\\bno\\s)\\bone(?=\\s+[a-z]{3})(?!\\s+(?:hundred|thousand|and|was|for|with|${UNIT.slice(3, -3)})\\b)`), 'a'],
];

export const level = (/** @type {string} */ text) => RULES.reduce((t, [from, to]) => t.replace(from, to), text);
