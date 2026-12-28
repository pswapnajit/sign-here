// Small, readable checks that decide when to ask the signer again.
// They never change the words. They only point at what is worth a second look.

import { level, number, MONTH, MONTHS, DAY, HOURS, ORDINALS, NUMBER_WORDS } from './level.js';

const NUM = `(?:\\d+(?:[.,]\\d+)?|${Object.keys(NUMBER_WORDS).join('|')})`;
/** "The 2 may come" is no date, so here the month needs its capital letter. */
const NAMED = MONTH.replace(/(?<=^\(\?:|\|)[a-z]/g, (c) => c.toUpperCase());

const RULES = [
  { kind: 'date', re: new RegExp(`\\b(?:${DAY},?\\s+)?${MONTH}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?(?:,?\\s+\\d{4})?\\b`, 'gi') },
  { kind: 'date', re: new RegExp(`\\b(?:\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?|(?:${ORDINALS.join('|')})\\s+of\\s+)${NAMED}(?:,?\\s+\\d{4})?\\b`, 'g') },
  { kind: 'date', re: /\b\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/g },
  { kind: 'time', re: new RegExp(`\\b(?:at\\s+)?(?:\\d{1,2}(?::\\d{2})?|${HOURS})(?::\\d{2})?\\s*(?:a\\.?m\\.?|p\\.?m\\.?|o['’]?clock)(?![a-z])`, 'gi') },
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
const HOUR = new RegExp(`^(?:\\d{1,2}|${HOURS})$`, 'i');
const isHour = (/** @type {string} */ text, /** @type {number} */ at, /** @type {string} */ raw) => HOUR.test(raw) && (Number(raw) || 1) <= 12
  && /\b(?:(?:at|around|before|after|until|till|from)|\d(?:\s*[ap]\.?m\.?)?\s+to)\s+$/i.test(text.slice(0, at)) && !/^\s+\p{Lu}/u.test(text.slice(at + raw.length));

/** Small words that carry no detail of their own. */
const SMALL = new Set(("a an the and or but to of in on at for with is am are was were be been being it its this that these those there here i me my mine we us our you your he him his she her they them their do does did have has had "
  + 'will would can could should may might so as by from about just please very really also too then all any some much many more lot lots who whom which because if when while able get gets got go goes going come comes coming came '
  + 'up out onto into over off anywhere anything anyone anybody someone somebody something thank thanks okay ok').split(' '));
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
  for (const run of text.matchAll(/(?<![\p{L}\p{N}])(?:(?:Dr|Mrs?|Ms|Prof)\.\s*)?(?!(?:Dr|Mrs?|Ms|Prof)\.)\p{Lu}[\p{L}'’-]+(?:\s+(?!(?:Dr|Mrs?|Ms|Prof)\.)(?:\p{Lu}\.\s+)?\p{Lu}[\p{L}'’-]+)*/gu)) {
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
      if (NOT_NAMES.has(word) || /^\p{Lu}{2,3}$/u.test(w[0]) || (first && (SMALL.has(word) || OPENERS.has(word)))) close();
      else name.push({ text: w[0], at });
    }
    close();
  }
  return found;
}

/** Loose words for a day or a time. They are an answer to "when", but there is nothing in them to check. */
const SOMETIME = /\b(?:(?:hour|day|week|month|year|night|morning|evening|afternoon|weekday|weekend)s?|now|soon|immediately|anytime|summer|fall|winter|spring|\d+(?:st|nd|rd|th))\b/i;
/** @param {string} text @param {'when' | undefined} needs @returns {string | null} what looks missing */
export function missing(text, needs) {
  if (needs !== 'when') return null;
  const t = level(text);
  return SOMETIME.test(t) || new RegExp(`\\b${NAMED}\\b`).test(t) || facts(t).some((f) => f.kind === 'date' || f.kind === 'time') ? null : 'a day or a time';
}

const DATED = new RegExp(`^((?:mon|tues|wednes|thurs|fri|satur|sun)day),?\\s+(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?$`, 'i');
const PAST = /\b(?:was|were|started|began|since|happened|missed|had|stopped)\b/i;
/** Farther away than this, somebody may mean the date of last year or of next year. */
const NEAR = 120 * 86_400_000;
/**
 * A wrong day on a letter is costly, and this one needs no second model: when
 * January 12 is a Tuesday, "Thursday, January 12" cannot be right.
 * @returns {string | null} for example "January 12 is a Tuesday."
 */
export function oddDay(/** @type {string} */ text, today = new Date()) {
  for (const f of facts(level(text))) {
    const [, said, name, day, year] = f.text.match(DATED) ?? [];
    if (!said) continue;
    const month = MONTHS.findIndex((m) => m.startsWith(name.slice(0, 3).toLowerCase()));
    const away = (/** @type {Date} */ d) => Math.abs(+d - +today);
    const dates = (year ? [Number(year)] : [-1, 0, 1].map((n) => today.getFullYear() + n)).map((y) => new Date(y, month, Number(day)))
      .filter((d) => d.getMonth() === month).sort((a, b) => away(a) - away(b));
    if (!dates.length) continue;
    const could = dates.filter((d, i) => i === 0 || (i === 1 && away(dates[0]) > NEAR) || (PAST.test(text) && d === dates.find((x) => x <= today)));
    const names = could.map((d) => d.toLocaleDateString('en-US', { weekday: 'long' }));
    if (!names.some((n) => n.toLowerCase() === said.toLowerCase())) return `${MONTHS[month][0].toUpperCase()}${MONTHS[month].slice(1)} ${Number(day)}${year ? `, ${year},` : ''} is a ${names[0]}.`;
  }
  return null;
}

const YES = "yes|yeah|yep|yup|right|correct|exactly|that's right|that is right|that's correct|that is correct|it's right|it is right|it's correct|it is correct|that's it|that is it|that's what i mean|that is what i mean|that's what i meant|that is what i meant";

/**
 * Reads a short signed reply at the check step. A yes puts words on a letter,
 * so it has to be nothing but a yes: "yes, but change Tuesday" is not one.
 * @returns {'yes' | 'no' | 'again' | null}
 */
export function reply(/** @type {string} */ text) {
  const t = text.toLowerCase().replace(/’/g, "'").replace(/n't\b/g, ' not').replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/(?<=.) (?:thanks|thank you)$/, '');
  if (!t || t.split(' ').length > 9) return null;
  if (/^(?:please )?(?:again|repeat|sign it again|show me again|one more time)(?: please)?$/.test(t) || /\b(?:repeat (?:that|it)|sign (?:that|it) again)\b/.test(t)) return 'again';
  if (text.includes('?')) return null;
  if (new RegExp(`^(?:(?:${YES})(?: |$))+$`).test(t)) return 'yes';
  if (/^(?:no|nope|not|wrong|incorrect|that's wrong|that is wrong|that's not)\b/.test(t) || /\b(?:wrong|incorrect|not (?:right|correct|what i mean(?:t)?))\b/.test(t)) return 'no';
  return null;
}

/**
 * Reads a short signed reply when there are two readings to choose from. The
 * chosen one is signed back once more and still needs a yes.
 * @returns {'one' | 'two' | 'neither' | null}
 */
export function choice(/** @type {string} */ text) {
  let t = text.toLowerCase().replace(/’/g, "'").replace(/[^a-z0-9' ]+/g, ' ').replace(/\s+/g, ' ').trim();
  // "Yes, the second one is right." What is left at the end is the answer.
  for (let before = ''; before !== t;) {
    before = t;
    t = t.replace(/^(?:yes|no|the|number|option|answer|i (?:mean|meant|want|choose|pick|think)|it is|it's|that is|that's|they are) (?=.)/, '').replace(/(?<=.) (?:one|is|are|right|correct|better|please|thanks|thank you|of (?:them|these|those|the two))$/, '');
  }
  if (/^(?:one|1|1st|first)$/.test(t)) return 'one';
  if (/^(?:two|2|2nd|second)$/.test(t)) return 'two';
  if (/^(?:no|none|neither|both wrong|both are wrong)$/.test(t)) return 'neither';
  return null;
}

/** Only for comparing. "Classes" and "class", or "dripping" and "drips", end up the same. */
function stem(/** @type {string} */ w) {
  while (w.length > 3 && /(?:ing|ed|es|s|e)$/.test(w)) w = w.replace(/(?:ing|ed|es|s|e)$/, '');
  return w.replace(/([b-df-hj-np-tv-z])\1$/, '$1').replace(/i$/, 'y');
}
/** English has two or three words for one verb. */
const IRREGULAR = ['see saw seen', 'take took taken', 'give gave given', 'write wrote written', 'teach taught', 'buy bought', 'bring brought', 'send sent', 'pay paid', 'say said', 'tell told', 'find found', 'lose lost', 'feel felt',
  'fall fell fallen', 'sleep slept', 'drive drove driven', 'eat ate eaten', 'know knew known', 'meet met', 'sit sat', 'stand stood', 'run ran', 'hear heard', 'hold held', 'keep kept', 'make made', 'speak spoke spoken', 'wake woke woken',
  'wear wore worn', 'throw threw thrown', 'catch caught', 'think thought', 'understand understood', 'choose chose chosen', 'ride rode ridden', 'freeze froze frozen', 'steal stole stolen', 'sell sold', 'spend spent', 'show shown',
  'grow grew grown', 'build built', 'break broke broken', 'do done', 'forget forgot forgotten'];
/** Two models may pick another word for the same sign. These do not change what was said. */
const SAME = new Map([...IRREGULAR, 'yes yeah yep yup', 'start begin began begun since', 'every each', 'problem trouble issue', 'class course lesson', 'repair fix', 'teacher instructor professor',
  'interpreter interpret interpretation', 'mother mom', 'father dad', 'child children kid', 'doctor physician dr', 'large big', 'small little', 'sick ill', 'person people',
  'many much lot lots', 'some few several', 'all whole entire', 'more another extra longer', 'leak drip', 'clog block plug', 'fridge refrigerator', 'heater heat', 'bathroom restroom', 'home house',
  'job work', 'allergy allergic', 'help assist assistance', 'schedule book reserve', 'phone telephone cellphone', 'power electricity electric', 'available free', 'tv television', 'photo picture', 'hurt ache pain sore painful',
  'boss manager supervisor', 'worker employee staff', 'hallway hall corridor', 'absent miss', 'noise noisy loud', 'store shop', 'faucet tap', 'trash garbage', 'couch sofa', 'zoom online',
  'female woman', 'male man', 'end finish complete graduate', 'close shut', 'contact reach', 'answer reply respond', 'quit leave left', 'join member participate', 'meeting conference', 'city town', 'apartment flat', 'elevator lift',
  'cost fee price charge', 'bike bicycle', 'spot place space', 'kind nice friendly', 'plain simple', 'change move switch reschedule', 'new replacement', 'stairs stair staircase stairway stairwell', 'sit sat seat', 'ask request', 'test exam', 'bill invoice',
  'medicine medication drug', 'surgery operation', 'subtitle caption captioning', 'smell odor stink', 'bug insect', 'mouse mice', 'angry mad', 'scared afraid', 'worry concern', 'happy glad', 'expensive costly', 'allow let permit', 'mail post',
  'car vehicle', 'form paper paperwork document', 'enroll register', 'bulb lamp light', 'bathtub tub', 'floor ground', 'text message', 'correct right', 'wrong incorrect', 'quick fast', 'job experience', 'still yet', 'wet damp soaked', 'dirty filthy', 'now current currently', 'roach cockroach', 'vomit puke', 'spoil rot rotten']
  .flatMap((row) => { const [first, ...rest] = row.split(' ').map(stem); return rest.map((w) => /** @type {[string, string]} */ ([w, first])); }));
const root = (/** @type {string} */ w) => SAME.get(stem(w)) ?? stem(w);
const roots = (/** @type {string} */ list) => new Set(list.split(' ').map(root));
/** To want, to need and to like something: on a form, all of them ask for it. */
const ASKING = roots('want need like prefer wish');
const NEGATIONS = ['not', 'no', 'never', 'without', 'cannot', 'nobody', 'nothing', 'none', 'except', 'unless', 'stopped'];
/** Small words for an amount. "All the lights" and "some of the lights" are two different repairs. */
const AMOUNTS = new Set('all some many much more lot lots'.split(' '));
/** Which one, or of what kind. If only one reading has such a word, the other has lost a detail. */
const KINDS = roots('kitchen bathroom bedroom hallway closet basement garage laundry upstairs downstairs lobby library cafeteria gym attic balcony roof ceiling tactile protactile certified female male woman man '
  + 'inperson hot cold late early service part full xfront xback xleft xright xside xtop xbottom');
/** How something is, or what it does without anybody. */
const STATES = roots('leak broken clog cost mold noisy smell cold hot wet dirty open close late start end works');
/** Family and friends. Nobody else on a form can stand in for them. */
const RELATIVES = roots('son daughter child mother father parent sister brother wife husband partner friend neighbor aunt uncle grandmother grandfather grandma grandpa cousin baby roommate');
const BROKEN = root('broken');
/** Somebody else than "I" and "you". */
const PEOPLE = new Set([...RELATIVES, ...roots('teacher student doctor nurse manager landlord owner interpreter plumber electrician speaker presenter family worker tenant counselor principal dentist lawyer agent driver cook')]);
const [ME, YOU, THEM] = ['(me)', '(you)', '(them)'];
/** @type {Record<string, string>} */
const PRONOUNS = { i: ME, we: ME, me: ME, us: ME, you: YOU, he: THEM, she: THEM, they: THEM, him: THEM, them: THEM };
/** Lower case, every "not" written out, and one word for what several words say. */
const spoken = (/** @type {string} */ text) => text.toLowerCase().replace(/’/g, "'").replace(/\b(dr|mrs?|ms|prof)\./g, '$1').replace(/\bcan't\b/g, 'can not').replace(/\bwon't\b/g, 'will not').replace(/n't\b/g, ' not').replace(/'(?:s|re|ve|ll|d|m)\b/g, ' ')
  // A heater that does not work is broken. Somebody who does not work is not.
  .replace(/(?<!\b(?:i|we|he|she|they|you|who|can|could|may|might|should|will|would|to)\s)(?:(?:do|does|did|is|are|was|were|has|have)\s+not|(?:has\s+)?stopped|quit|no longer)\s+(?:been\s+)?work(?:s|ing|ed)?\b/g, 'is broken')
  // "The light is out." Somebody may be out, too, but then it is no light.
  .replace(/\b([a-z]+) (?:is|are|was|were|has been|went|goes|go) out\b(?=\s*(?:$|[.,;!?]|in\b|again\b|and\b|but\b|so\b|since\b|at\b|on\b))/g, (m, w) => (/^(?:i|we|he|she|they|you|who|everyone|everybody|nobody)$/.test(w) || PEOPLE.has(root(w)) ? m : `${w} is broken`))
  .replace(/\b(?:no|not any|without|lost|lose|losing|not have(?: any)?) ((?:hot |cold )?water|power|electricity|heat|heating|internet|wifi|gas|lights?)\b/g, '$1 is broken')
  .replace(/\b(new|old|other|another|same|different|better|this|that|the|first|second|third|last|next) one\b/g, '$1')
  .replace(/\b(?:(?:do|does|did|is|are|was|were|will|can|could)\s+)?not\s+(?:(?:be|go|come|going|coming|attend)\s+)?(?:(?:at|to|in)\s+)?(school|class)\b/g, 'miss $1')
  .replace(/\bair condition(?:er|ing)\b|\ba\/c\b/g, 'ac').replace(/\b(?:throw|threw|throwing|thrown) up\b/g, 'vomit').replace(/\b(?:go|goes|went|gone) bad\b/g, 'spoil').replace(/\b(?:close to|nearby)\b/g, 'near').replace(/\bbefore(?=\s*(?:$|[.,;!?]))/g, ' ')
  .replace(/\b(neighb|col|fav|behavi|lab|hon)our/g, '$1or').replace(/\bmould/g, 'mold').replace(/\bcentre/g, 'center').replace(/\bprogramme/g, 'program').replace(/\bnext door\b/g, 'neighbor')
  // "The oven works, but the fridge doesn't."
  .replace(/\b(work(?:s|ing)?\b[^.!?]{0,60}\bbut\b[^.!?]{0,60}?) (?:does|do|is|are) not(?=\s*(?:$|[.,;!?]))/g, '$1 is broken').replace(/\bout of (?:order|service)\b/g, 'broken')
  .replace(/\bnot (?:(?:be|been|come|arrive|get here) )?on time\b/g, 'late').replace(/\b(?:can|could) not afford\b/g, 'costs too much').replace(/\b(?:is|are) not possible for (?:me|us) to\b/g, 'i can not').replace(/\bmake it(?=\s*(?:$|[.,;!?]|(?:to|on|at|by|in|tonight|today|tomorrow|there|then)\b))/g, 'come').replace(/\b(?:have|has|did) not (?:received?|got|gotten|get)\b/g, 'wait for')
  .replace(/\bwater (?:has been |have been |is |was |keeps )?(?:comes?|coming|came|gets?|runs?|running|drips?|dripping|leaks?|leaking) (?:in|out|through|down|from)\b/g, 'leaks').replace(/\bput (?:it |this |that |them |everything )?in writing\b/g, 'write').replace(/\bwrite (it |this |that |them )?down\b/g, 'write $1')
  .replace(/\b(?:at )?what time\b/g, 'when').replace(/\b(?:do you know|(?:can|could) you tell me|(?:please )?(?:tell me|let me know)|i (?:want|need|would like|like)? ?to know)(?= (?:when|what|where|how|who|which|if|whether|why)\b)/g, ' ')
  .replace(/\blet (me|us) know\b/g, 'tell $1').replace(/\bi (?:need|want|would like|like) to know\b/g, 'tell me').replace(/\b(?:become|be|am|been) (?:a )?members?\b/g, 'join').replace(/\bcheck(?:ed|ing|s)? out\b/g, 'borrow')
  .replace(/\b(?:is|are|was|were|went|has gone) missing\b/g, 'is lost').replace(/\bteaches (me|us)\b/g, 'is my teacher').replace(/\bmy (?:first |main |own )?language is\b/g, 'i use').replace(/\btrained\b|\btraining\b/g, 'learn').replace(/\bhave (?:the )?time\b/g, 'am free')
  .replace(/\b(?:got|received|had|get) an? (call|email|text|message) from ((?:the |my |our |your |his |her )?[a-z]+)/g, '$2 $1').replace(/\b(?:i|we) heard ((?:about|that)\b[^.!?]*?) from ((?:my |the |our |a )?[a-z]+(?: [a-z]+)?)/g, '$2 told me $1')
  .replace(/\bforgot (?=(?:my|the|his|her|our|their)\b[^.!?]*\b(?:at|on|in)\b)/g, 'left ').replace(/\b(lunch|mail|tool) box/g, '$1box').replace(/\b(?:is|are) (?:fine|ok|okay|all right)\b/g, 'works').replace(/\b(?:(?:take|have) a )?look at\b|\binspect\b/g, 'check')
  .replace(/\bfill(ed|ing|s)? (?:out|in|up)\b/g, 'fill$1').replace(/\b(heat|heater|heating|power|electricity|water|lights?|internet|gas|ac) (?:has been|have been|is|are|was|were|went|goes) off\b/g, '$1 is broken')
  .replace(/\bany ?more\b/g, ' ').replace(/\bnumber (?=\d)/g, ' ').replace(/\ba (?:set|pair|bunch) of\b/g, 'some').replace(/\b(bus|train|subway|police|fire|gas) (stop|station)s?\b/g, '$1$2')
  .replace(/\bno one\b/g, 'nobody').replace(/\bno longer\b|\b(?:unable|not able) to\b/g, 'not').replace(/\bother than\b/g, 'except').replace(/\bstopped(?! \w+ing\b)/g, 'stop')
  .replace(/\bin[- ]person\b/g, 'inperson').replace(/\bwashing machine/g, 'washer').replace(/\bnext to\b/g, 'beside').replace(/\bright (?:now|away)\b/g, 'now').replace(/\bthank you\b/g, ' ')
  .replace(/\b(?:be|been|come|go|get|is|are|am) back (?=(?:to|at|in|on|from|by|before|after)\b)/g, 'return ').replace(/\b(stomach|head|tooth|ear|back)aches?\b/g, '$1 ache')
  .replace(/\b(front|back|left|right|side|top|bottom) (?=(?:door|entrance|side|wall|window|hand|ear|eye|leg|arm|foot|knee|drawer|shelf|burner|yard|gate|steps?)\b)/g, 'x$1 ');
/** Without capitals and punctuation, nothing is left that a hand would show. */
const flat = (/** @type {string} */ text) => spoken(text).replace(/[^\p{L}\p{N}:]+/gu, ' ').trim().replace(/^(?:no|nope|nothing|none)(?: (?:no|nothing|else|more|thank|thanks|you|that is all|that all))*$/, 'no');
const words = (/** @type {string} */ text) => spoken(text).replace(/[^a-z0-9: ]+|:(?!\d)/g, ' ').split(/\s+/).filter(Boolean);
/** In small pieces, each about one thing. "So cold that I cannot sleep" is one, "so I cannot sleep" starts one. */
const clauses = (/** @type {string} */ text) => spoken(text).replace(/\b((?:when|whenever|if|because|since|while|although|after|before|every time)\b[^,.!?;]*),/g, '$1;')
  .split(/[!?;]|\.(?!\d)|\b(?:and|but|because|when|whenever|if|while|since|although|then|every time)\b|\bso\b(?! (?!that )[a-z]+ (?:that|i|we|he|she|they|you|it|to)\b)/).filter((c) => c.trim());

/** The text without its details, which are compared on their own. */
function rest(/** @type {string} */ text, /** @type {{ text: string, at: number }[]} */ details) {
  for (const f of [...details].reverse()) text = `${text.slice(0, f.at).replace(/\b(?:before|by|after|until|till|to|through|thru|since|from)\s+(?:the\s+)?$/i, '')} ${text.slice(f.at + f.text.length)}`;
  return text;
}

const WHO = { me: 'I', us: 'we', him: 'he', her: 'she', them: 'they' };
const low = (/** @type {string} */ text) => text.replace(/^\s*(?:The|A|An|My|Our|Your|His|Her|Their|This|That|These|Those|It|He|She|They|We|You|All|Some)\b/, (w) => w.toLowerCase());
/**
 * One order for what can be said in two. "The book was returned by me" is
 * "I returned the book", and "I left after cleaning" is "cleaning before I left".
 */
const inOrder = (/** @type {string} */ text) => text.replace(/[^.!?;]+(?:\.(?=\w)[^.!?;]+)*/g, (sentence) => {
  const s = sentence.replace(/^(\s*)(.*?)\b((?:(?:will|can|should|has|have|had|could|must|may|to|needs to|has to)\s+)?)(?:be|been|is|are|was|were|got|being)\s+([a-z]+(?:ed|en|t|wn|de|ld|ne|rn|ght|id|ad))\b((?:\s+(?:up|out|in|off|down|away|back|over|on))?)([^,]*?)\s+by\s+((?:the|my|our|your|his|her|their|a|an)\s+[a-z]+|me|us|him|her|them|somebody|someone|(?!(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December)\b)\p{Lu}\p{L}+)\b(?!\s+(?:end|door|window|time|way|day)\b)/u,
    (all, gap, what, aux, verb, particle, more, who) => (/\b(?:end|door|window|time|way|day|entrance|sink|stairs|phone|mail|bus|train)$/.test(who) || /\bnot\b|n['’]t\b/.test(what + aux) ? all : `${gap}${WHO[/** @type {keyof typeof WHO} */ (who)] ?? who} ${aux}${verb}${particle} ${low(what).trim()}${more}`));
  const clause = '(?:(?:i|we|he|she|they|you|it|my|our|the|his|her|their)\\s|[a-z]+ing\\b)';
  const [, first, then] = s.match(new RegExp(`^\\s*after\\s+(${clause}[^,]*),\\s*(.+)$`, 'i')) ?? [];
  if (first) return ` ${first} before ${low(then)}`;
  const [, last, earlier] = s.match(new RegExp(`^\\s*(.+?),?\\s+after\\s+(${clause}.*)$`, 'i')) ?? [];
  if (last) return ` ${earlier} before ${low(last)}`;
  const [, next, now] = s.match(new RegExp(`^\\s*before\\s+(${clause}[^,]*),\\s*(.+)$`, 'i')) ?? [];
  return next ? ` ${now} before ${next}` : s;
});

/** The words that carry the meaning, in their order. */
const content = (/** @type {string} */ text) => words(text.replace(/\b(?:instead of|rather than)\b/gi, ' ')).map(number).filter((w) => !NEGATIONS.includes(w))
  .flatMap((w) => (Object.hasOwn(PRONOUNS, w) ? [PRONOUNS[w]] : (SMALL.has(w) && !AMOUNTS.has(w)) || ASKING.has(root(w)) ? [] : [root(w)]));

const NO = /^\s*no\s*[,.!]/i;
/**
 * What each "not" is about: the word after it, or else who and when. "In
 * person, not on video" and "on video, not in person" share every word.
 * @returns {{ about: string | null, who: string[], when: string[] }[]}
 */
const negated = (/** @type {string} */ text) => clauses(text.replace(NO, ' ').replace(/\b(?:instead of|rather than)\b/gi, 'not')).flatMap((c) => c.split(/[,:](?!\d)/)).flatMap((clause) => {
  const all = words(clause);
  const says = (/** @type {string} */ x) => !SMALL.has(x) && !NEGATIONS.includes(x) && !WHENEVER.has(root(x));
  return all.flatMap((w, i) => {
    if (!NEGATIONS.includes(w)) return [];
    const after = all.slice(i + 1);
    const at = after.findIndex(says);
    // "Do not use video" and "I do not want video" are about the video. "I do not want to work" is about the wanting.
    const thing = (after[at] === 'use' || ASKING.has(root(after[at] ?? ''))) && after[at + 1] !== 'to' ? after.slice(at + 1).find(says) ?? after[at] : after[at];
    // "The teacher was there, but the interpreter wasn't" is about who stands before it.
    const who = all.slice(0, i).flatMap((x) => ((PRONOUNS[x] ?? THEM) !== THEM ? [PRONOUNS[x]] : says(x) ? [root(number(x))] : []));
    return [{ about: thing ? root(number(thing)) : null, who, when: all.map(root).filter((x) => WHENEVER.has(x)) }];
  });
});
/** "He can't come" may be "My son can't come". "My son can't come" is not "My wife can't come". */
function sameNots(/** @type {ReturnType<typeof negated>} */ a, /** @type {ReturnType<typeof negated>} */ b) {
  const meet = (/** @type {string[]} */ x, /** @type {string[]} */ y) => !x.length || !y.length || x.some((w) => y.includes(w));
  const same = (/** @type {typeof a[0]} */ x, /** @type {typeof a[0]} */ y) => (x.about || y.about ? x.about === y.about : meet(x.who, y.who) && meet(x.when, y.when));
  const left = [...b].sort((x, y) => y.who.length - x.who.length);
  return a.length === b.length && [...a].sort((x, y) => y.who.length - x.who.length).every((x) => { const i = left.findIndex((y) => same(x, y)); return i >= 0 && left.splice(i, 1); });
}

const [GOING, COMING, BEING] = ['(go)', '(come)', '(be)'];
const FORMS = new Map(Object.entries({ go: GOING, goes: GOING, going: GOING, went: GOING, gone: GOING, come: COMING, comes: COMING, coming: COMING, came: COMING, am: BEING, is: BEING, are: BEING, was: BEING, were: BEING, be: BEING, been: BEING }));
const DONE_FORMS = new Set([...IRREGULAR.flatMap((row) => row.split(' ').slice(1)), 'went', 'gone', 'came', 'was', 'were', 'been']);
const past = (/** @type {string} */ w) => DONE_FORMS.has(w) || (/[a-z]{2}ed$/.test(w) && !/^(?:need|feed|speed|seed|bleed|breed|indeed|hundred)$/.test(w));
const WISHES = new Set([...ASKING, ...roots('hope should must ought')]);
const COMES = new Set('will would can could may might shall please let'.split(' '));
const PLACES = new Set('at in on for from with about of since by until till before after during near through into'.split(' '));
const ITS = new Set('a an the my our your his her their this that these those some any'.split(' '));
/** "I started to work" says nothing about later. */
const GOES_ON = roots('start continue learn help use able manage like love');
/** "I have a question" and "I want to ask a question" are the same. */
const TO_ASK = roots('question problem request complaint idea suggestion favor');
/**
 * What is there, what has happened, what is still to come and what somebody only
 * wants: "I have an interpreter" and "I need an interpreter" share every other word.
 * @returns {Map<string, Set<'done' | 'has' | 'is' | 'will' | 'wish'>>}
 */
function states(/** @type {string} */ text) {
  /** @type {Map<string, Set<'done' | 'has' | 'is' | 'will' | 'wish'>>} */
  const found = new Map();
  const whole = text.toLowerCase().replace(/’/g, "'").replace(/'ll\b/g, ' will').replace(/'ve\b/g, ' have').replace(/'m\b/g, ' am').replace(/'re\b/g, ' are').replace(/\b(he|she|it|that|there|who)'s\b/g, '$1 is').replace(/\bi'd\b/g, 'i would');
  for (const clause of clauses(whole)) {
    const all = words(clause);
    /** @type {'' | 'not' | 'done' | 'has' | 'is' | 'will' | 'wish'} */
    let mark = '';
    let once = false; // "to" says something about the next word only
    all.forEach((w, i) => {
      const [before, next] = [all[i - 1] ?? '', all[i + 1] ?? ''];
      const put = (/** @type {string} */ word, /** @type {typeof mark} */ state) => { if (state && state !== 'not') found.set(word, (found.get(word) ?? new Set()).add(state)); };
      if (NEGATIONS.includes(w)) mark = 'not';
      if (mark === 'not') return;
      if (/^ha(?:ve|s|d)$/.test(w) && next === 'to') mark = w === 'had' ? '' : 'wish';
      else if (WISHES.has(root(w))) mark = 'wish';
      else if (/^(?:appl|look|search|wait|ask)/.test(w) && next === 'for') { put(root(w), mark || (past(w) ? 'done' : /ing$/.test(w) ? '' : 'is')); mark = 'wish'; }
      else if (w === 'for' && mark === 'wish' && /^(?:appl|look|search|wait|ask)/.test(before)) return;
      else if (COMES.has(w)) mark = mark || 'will';
      else if (w === 'did') mark = 'done';
      else if (w === 'to') {
        if (ITS.has(next)) mark = '';
        else if (!mark || mark === 'has' || mark === 'done') { mark = GOES_ON.has(root(before)) || (before !== 'going' && FORMS.has(before)) || before === 'had' ? '' : 'will'; once = true; }
      } else if (PLACES.has(w)) mark = '';
      else if (/^(?:have|has|own|owns)$/.test(w)) { if (!mark && !past(next) && all[i - 2] !== 'do') mark = 'has'; } else if (/^(?:got|received|had)$/.test(w)) mark = mark === 'will' || mark === 'wish' ? mark : 'done';
      else if (FORMS.has(w)) {
        const later = w === 'going' && !/^(?:was|were)$/.test(before);
        put(String(FORMS.get(w)), mark || (later ? 'will' : past(w) ? 'done' : 'is'));
      } else if (!SMALL.has(w)) {
        const now = /^(?:am|is|are)$/.test(before);
        put(root(w), mark || (past(w) ? (now ? '' : 'done') : /^(?:i|we|he|she|they|you)$/.test(before) ? 'is' : ''));
        if (once) [mark, once] = ['', false];
      }
    });
  }
  return found;
}
const DONE = new Set(['done']);
const LATER = new Set(['will', 'wish']);
/** Done in one reading, still to come in the other. Or there in one, and only wanted in the other. */
const early = (/** @type {Map<string, Set<string>>} */ a, /** @type {Map<string, Set<string>>} */ b) => [...a].some(([word, one]) => {
  const two = b.get(word);
  if (!two || [...one].some((s) => two.has(s))) return false;
  const [x, y] = [[...one], [...two]];
  return (x.every((s) => DONE.has(s)) && y.every((s) => LATER.has(s))) || (x.every((s) => s === 'has' || s === 'is') && y.every((s) => s === 'wish') && !TO_ASK.has(word));
});
/** "My sister can interpret" and "My sister needs an interpreter". */
const interprets = (/** @type {string} */ text) => /\b(?:will|can|could|to|may) interpret\b/.test(spoken(text)) && !/\b(?:need|needs|want|wants|like|someone|somebody|please)\b/.test(spoken(text));

/** Which way: "to school" and "from school", "from September" and "until September". */
function ways(/** @type {string} */ text) {
  const found = new Map();
  for (const [, way, w] of spoken(text).matchAll(/\b(?<!\b(?:to|from) and )(to|into|until|till|from|since)\s+(?:(?:the|my|our|your|his|her|their|a|an|this|next|last)\s+)?([a-z]+)/g)) if (!SMALL.has(w)) found.set(root(w), found.has(root(w)) ? '' : /^(?:from|since)$/.test(way) ? 'from' : 'to');
  return new Map([...found].filter(([, way]) => way));
}

/** One spelling for each detail, so "2 pm" and "2:00 p.m." are the same. */
export const factKey = (/** @type {{ kind: string, text: string }} */ f) => level(f.text).toLowerCase()
  .replace(/\b[a-z]+\b/g, number)
  .replace(new RegExp(`^${DAY},?\\s+(?=(?:${MONTHS.join('|')})\\b)`), '') // the weekday only repeats what the date says
  .replace(/^((?:mon|tues|wednes|thurs|fri|satur|sun)day)s$/, 'every $1')
  .replace(/(\d+)(?:st|nd|rd|th)\b/g, '$1').replace(/:00\b/g, '').replace(/o['’]clock/, '').replace(/^(?:this|in the)\s/, '')
  .replace(/^an? (?=[a-z]+ ago$)/, '1 ').replace(/^(morning|afternoon|evening)s$/, '$1')
  .replace(/^(\d+)[\s-]+(hour|minute|day|week|month|year|dollar|time)s?( ago)?$/, (_, n, unit, ago = '') => `${unit === 'week' ? n * 7 : unit === 'hour' ? n * 60 : n}${unit === 'week' ? 'day' : unit === 'hour' ? 'minute' : unit}${ago}`).replace(/^doctor\s/, 'dr').replace(/^professor\s/, 'prof').replace(/[.,\s/]/g, '');

/** What stands right before a day or a time belongs to it: "after 2 pm" is not "at 2 pm". */
function bound(/** @type {string} */ text, /** @type {{ kind: string, at: number }} */ f) {
  const before = text.slice(0, f.at);
  if (f.kind !== 'date' && f.kind !== 'time') return '';
  if (/\b(?:before|by)\s+(?:the\s+)?$/i.test(before)) return 'before ';
  if (/\bafter\s+(?:the\s+)?$/i.test(before)) return 'after ';
  // "From 2 to 4" ends at 4. "Move it to Tuesday" does not end there.
  return /(?:\b(?:until|till|through|thru)\s+|(?:\bfrom\b[^.!?]*|day|\d|[ap]\.?m\.?|noon|midnight|tomorrow|today|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve))\s+to\s+|[\p{L}\d.]\s*[-–—]\s*)(?:the\s+)?$/iu.test(before) ? 'until ' : '';
}

/** "Up by 50 dollars" is not "up to 50 dollars", and "for five days" is not "in five days". */
const NOT_BOTH = ['by to', 'for in', 'since on'];
const CHANGE = /\b(?:broke|broken|started|began|stopped|went|got|quit|died|turned|failed|moved|lost|joined|came|left|changed|hurt|fell|cut|shut|closed|opened)\b/i;
function way(/** @type {string} */ text, /** @type {{ kind: string, at: number }} */ f) {
  const word = text.slice(0, f.at).match(/\b(by|to|for|in|since|on)\s+(?:about\s+|around\s+)?$/i)?.[1].toLowerCase() ?? '';
  // "It broke on Sunday" and "It has been broken since Sunday" are the same.
  return /^(?:since|on)$/.test(word) ? (f.kind === 'date' && (word === 'since' || (/\b(?:was|were)\b/i.test(text) && !CHANGE.test(text))) ? word : '') : f.kind === 'number' ? word : '';
}

/** @typedef {{ kind: string, key: string, day: string, way: string }} Detail */
const detail = (/** @type {string} */ text) => (/** @type {{ kind: any, text: string, at: number }} */ f) => ({ kind: f.kind, key: bound(text, f) + factKey(f), day: f.text.match(DATED)?.[1].toLowerCase() ?? '', way: way(text, f) });
/** What one reading may say and the other leave open: am or pm, the year, and what is counted. */
const OPEN = { time: /[ap]m$/, date: /(?<=[a-z]\d{1,2})20\d\d$/, number: /(?:dollar|people|person|time)$/ };
/** "At 2" and "2 pm" can both be true. "2 am" and "2 pm" cannot. */
function sameFact(/** @type {Detail} */ a, /** @type {Detail} */ b) {
  const open = OPEN[/** @type {keyof typeof OPEN} */ (a.kind)];
  return a.key === b.key || Boolean(open && a.kind === b.kind && open.test(a.key) !== open.test(b.key) && a.key.replace(open, '') === b.key.replace(open, ''));
}
const clash = (/** @type {Detail} */ a, /** @type {Detail} */ b) => Boolean(a.day && b.day && a.day !== b.day) || NOT_BOTH.includes(`${a.way} ${b.way}`) || NOT_BOTH.includes(`${b.way} ${a.way}`);

/** The same details on both sides. "Monday at 2 and Tuesday at 4" is not "Monday at 4 and Tuesday at 2". */
function sameAll(/** @type {Detail[]} */ a, /** @type {Detail[]} */ b) {
  const match = (/** @type {Detail} */ x, /** @type {Detail} */ y) => sameFact(x, y) && !clash(x, y);
  if (!a.every((x) => b.some((y) => match(x, y))) || !b.every((y) => a.some((x) => match(x, y)))) return false;
  return ['date', 'time'].every((kind) => {
    const [x, y] = [a, b].map((list) => list.filter((f, i) => f.kind === kind && list.findIndex((g) => sameFact(f, g)) === i));
    return x.length !== y.length || x.every((f, i) => sameFact(f, y[i]));
  });
}

/** How many of what: "two adults and three children" has the same numbers as "three adults and two children". */
const counts = (/** @type {string} */ text) => new Map(words(text).flatMap((w, i, all) => (/^\d+$/.test(number(w)) && all[i + 1] && !SMALL.has(all[i + 1]) ? [/** @type {[string, string]} */ ([root(all[i + 1]), number(w)])] : [])));
/** Something that both have, and that is not the same in both. */
const differ = (/** @type {Map<string, string>} */ a, /** @type {Map<string, string>} */ b) => [...a].some(([thing, one]) => b.has(thing) && b.get(thing) !== one);

/** Who does it, and to whom. "I should call him" and "He should call me" share every other word. */
function people(/** @type {string} */ text) {
  const you = /(^|[.,!?]|\b(?:and|but|if|when|that|can|could|will|would|do|did|are|have|should|may))\s+you\b/g;
  // "Can you send somebody?", "Please send somebody" and "I want you to send somebody" ask for the same.
  const t = ` ${spoken(text)} `.replace(/\b(?:can|could|will|would) you (?=(?:please )?[a-z]+)/g, ' ').replace(/\b(?:i|we) (?:(?:would|will) )?(?:want|need|like) (?:(?:you|someone|somebody) to|(?!to\b))/g, ' ');
  const others = t.replace(you, '$1 ');
  return [
    new Set([/\b(?:i|we)\b/.test(t) && 'me', /\b(?:he|she|they)\b/.test(t) && 'them', others !== t && t.search(you) >= 0 && 'you'].filter(Boolean)),
    new Set([/\b(?:me|us)\b/.test(others) && 'me', /\b(?:him|them)\b/.test(others) && 'them', /\byou\b/.test(others) && 'you'].filter(Boolean)),
  ];
}
const DOING = roots('call contact email write text help bring buy pay fix clean send drive pick carry sign interpret talk speak meet visit');
/** Who shall do it: "I need to call the doctor" and "I need you to call the doctor". @returns {Map<string, string>} */
const doers = (/** @type {string} */ text) => new Map([...spoken(text).matchAll(/\b(?:(i|we) (?:will |would |can |could |have to |must |should |am going to )*(?:(?:want|need|like|plan|hope) (?:(you|someone|somebody|him|her|them) )?to )?|(please|(?:can|could|will|would) you(?: please)?|you (?:can|could|should|must|have to|need to)) )([a-z]+)\b/g)].flatMap(([, me, asked, , verb]) => (DOING.has(root(verb)) && !past(verb) ? [/** @type {[string, string]} */ ([root(verb), me && !asked ? 'me' : 'other'])] : [])));
const apart = (/** @type {Set<any>} */ a, /** @type {Set<any>} */ b) => a.size > 0 && b.size > 0 && ![...a].some((x) => b.has(x));
const OWNER = { my: 'me', our: 'me', your: 'you', his: 'them', her: 'them', their: 'them' };
/** Whose it is, for each thing: "my mother" and "her mother" are two people. */
function owners(/** @type {string} */ text) {
  const all = words(text);
  // "My neighbor's cat broke the window" and "My cat broke the neighbor's window".
  const others = [...text.toLowerCase().replace(/’/g, "'").matchAll(/\b(?!(?:today|tonight|tomorrow|yesterday|let|it|that|what|he|she|there|here|who|where|how|when|one)')([a-z]+?)(?:'s|s')\s+([a-z]+)\b/g)].filter(([, , thing]) => !SMALL.has(thing)).map(([, who, thing]) => /** @type {[string, string]} */ ([root(thing), root(who)]));
  return new Map([...all.flatMap((w, i) => (w in OWNER && all[i + 1] && !SMALL.has(all[i + 1]) ? [/** @type {[string, string]} */ ([root(all[i + 1]), OWNER[/** @type {keyof typeof OWNER} */ (w)]])] : [])), ...others]);
}

/** "At night" may stand anywhere in a sentence. */
const WHENEVER = roots('night day morning evening afternoon week month year time today tonight tomorrow yesterday now always usually often sometimes again still already soon early late last next every');
/** "Milk and peanuts" are not two sentences. One word alone belongs to what stands before it. */
const joined = (/** @type {string[][]} */ list, /** @type {string[]} */ c) => {
  const before = list[list.length - 1];
  const [size, last] = [c, before ?? []].map((x) => x.filter((w) => w !== THEM).length);
  if (before && size < 2) before.push(...c);
  else if (before && last < 2) list[list.length - 1] = [...c, ...before];
  else if (size) list.push([...c]);
  return list;
};
/**
 * "The school will call my mother" and "My mother will call the school": two
 * words have changed places around a third. "The sink works but the toilet is
 * broken" and the other way round: a word has moved to another thing.
 */
function crossed(/** @type {string} */ one, /** @type {string} */ two, /** @type {Set<string>} */ mutual) {
  const [a, b] = [one, two].map((t) => clauses(t).map((c) => [...content(c).filter((w) => !WHENEVER.has(w) && w !== THEM), ...(/\b(?:he|she|it|they|him|them)\b/.test(c) ? [THEM] : [])]).reduce(joined, []));
  // "My son was sick, so he stayed home" and "My son stayed home because he was sick": what is said about "he" is said about the son.
  const [about, too] = [a, b].map((list) => list.filter((c) => c.includes(THEM)).flat());
  const [every, all] = [a.flat(), b.flat()];
  const only = (/** @type {string[][]} */ list, /** @type {string} */ w) => list.flat().filter((x) => x === w).length === 1;
  // "The kitchen tap" and "the tap in the kitchen": a place, or how something is, may stand on either side.
  const moves = (/** @type {string} */ w) => !KINDS.has(w) && !STATES.has(w);
  return every.some((v) => {
    if (v[0] === '(' || !only(a, v) || !only(b, v)) return false;
    const [here, there] = [a, b].map((list) => /** @type {string[]} */ (list.find((c) => c.includes(v))));
    const [i, j] = [here.indexOf(v), there.indexOf(v)];
    const [left, right, before, after] = [here.slice(0, i), here.slice(i + 1), there.slice(0, j), there.slice(j + 1)];
    const turned = !mutual.has(v) && left.some((w) => moves(w) && !right.includes(w) && after.includes(w) && !before.includes(w)) && right.some((w) => moves(w) && !left.includes(w) && before.includes(w));
    const [mine, theirs] = [here, there].map((c) => c.filter((w) => w !== v && w !== THEM));
    return turned || (!mine.some((w) => theirs.includes(w) || too.includes(w)) && !theirs.some((w) => about.includes(w)) && mine.some((w) => all.includes(w)) && theirs.some((w) => every.includes(w)));
  });
}
/** "My brother lives with me" and "I live with my brother" are the same. */
const mutual = (/** @type {string} */ text) => [...spoken(text).matchAll(/\b([a-z]+) with\b/g)].map((m) => root(m[1]));

/** "The stove, the fridge and the heater" against "the stove and the heater": something was left out. */
const added = (/** @type {string} */ text, /** @type {string[]} */ other) => text.split(/[.!?;]/).some((sentence) => {
  const items = sentence.split(/\b(?:and|or)\b/i);
  const rest = [...items.slice(0, -1).flatMap((s) => s.split(',').slice(1)).map(content).filter((c) => c.length < 4), ...items.slice(1).map(content)];
  return rest.flat().some((w) => w[0] !== '(' && !AMOUNTS.has(w) && !other.includes(w));
});

/** Words that turn a sentence around, and what may stand in the other reading for them. */
const TURNS = [[/\bor\b/i], [/\bonly\b/i], [/\boff\b/i, /\b(?:off|out|broken)\b/i], [/\bout\b/i, /\b(?:out|off|outside|away|from|broken)\b/i], [/\bboth\b/i, /\b(?:both|and|two|2|all)\b/i], [/\bdeaf\b/i], [/\bif\b/i, /\b(?:if|when|whenever)\b/i], [/\b(?:under|below|beneath|underneath)\b/i], [/\babove\b/i, /\b(?:above|over)\b/i], [/\bbehind\b/i], [/\boutside\b/i, /\b(?:outside|outdoors)\b/i],
  [/\b(?:almost|nearly)\b/i, /\b(?:almost|nearly|about|around|close)\b/i], [/\b(?:hardly|barely|scarcely)\b/i, /\b(?:hardly|barely|scarcely|little|few|not)\b/i], [/\b(?:maybe|perhaps|possibly|might)\b/i, /\b(?:maybe|perhaps|possibly|might|may|could|if|think|sure)\b/i],
  [/\b(?:video|online|remote|virtual)\b/i, /\b(?:video|online|remote|virtual|zoom|internet|computer)\b/i]];
const turned = (/** @type {string} */ a, /** @type {string} */ b) => TURNS.some(([word, other = word]) => word.test(spoken(a)) && !other.test(spoken(b)));

const WORDED = new RegExp(`\\b(?:${Object.entries(NUMBER_WORDS).filter(([, n]) => n > 12).map(([w]) => w).join('|')})\\b`, 'gi');
/** Room 214, January 12, $950: every number of two digits or more, and every time with minutes. */
const numbers = (/** @type {string} */ text) => [...new Set(level(text).replace(/\bdozen\b/gi, '12').replace(WORDED, (w) => number(w.toLowerCase())).replace(/(\d):00\b/g, '$1').match(/\d+(?:[:.]\d+)?/g)?.filter((n) => n.replace(/\D/g, '').length > 1))].sort().join();
/**
 * A number that only one reading has. The language model lets "the science
 * building" pass for "the science building, room 214", so it is not asked then.
 */
export const otherNumbers = (/** @type {string} */ a, /** @type {string} */ b) => numbers(a) !== numbers(b);

/**
 * Two models read the same signing. Do they agree? A language model on the
 * server knows that better, so these rules are for when it cannot be asked. They
 * only decide whether to ask the signer, so when in doubt they say no. One word in place of another,
 * such as "sink" and "heater", is what a wrong reading looks like.
 * @param {string} first @param {string} second
 * @returns {{ agree: boolean, why: 'details' | 'not' | 'meaning' | null }}
 */
export function compare(first, second) {
  if (!second.trim()) return { agree: true, why: null };
  const [one, two] = [inOrder(level(first)), inOrder(level(second))];
  if (flat(one) === flat(two)) return { agree: true, why: null };

  const [a, b] = [facts(one), facts(two)];
  const plain = (/** @type {typeof a} */ list) => list.filter((f) => f.kind !== 'name');
  if (!sameAll(plain(a).map(detail(one)), plain(b).map(detail(two))) || differ(counts(one), counts(two))) return { agree: false, why: 'details' };
  // One reading may write "Science Building" and the other "science building". What counts is whether the words are there.
  const [all, every] = [flat(one).split(' '), flat(two).split(' ')];
  const [n, m] = [a, b].map((list) => list.filter((f) => f.kind === 'name').flatMap((f) => flat(f.text).split(' ')));
  if (n.some((w) => !every.includes(w)) || m.some((w) => !all.includes(w))) return { agree: false, why: 'details' };

  const [no, nor] = [negated(one), negated(two)];
  // "No, we have no pets" and "We have no pets" are the same. "No, he can" and "He can" are not.
  if (!sameNots(no, nor) || (NO.test(one) !== NO.test(two) && !no.length)) return { agree: false, why: 'not' };

  const [mine, theirs] = [rest(one, plain(a)), rest(two, plain(b))];
  const [x, y] = [content(mine), content(theirs)];
  const [size, other, shared] = [new Set(x.filter((w) => w[0] !== '(')), new Set(y.filter((w) => w[0] !== '(')), new Set(x.filter((w) => w[0] !== '(' && y.includes(w)))].map((s) => s.size);
  const [least, most] = [Math.min(size, other), Math.max(size, other)];
  const [more, extra] = [x.filter((w) => !y.includes(w)), y.filter((w) => !x.includes(w))];
  // "My son was sick" and "I was sick": a person stands where the other reading has "I".
  const person = (/** @type {string[]} */ list, /** @type {string} */ text) => list.some((w) => PEOPLE.has(w) || (w === root(words(text)[0] ?? '') && !OPENERS.has(words(text)[0])));
  const somebody = (/** @type {string[]} */ list) => list.includes(ME) || list.includes(YOU);
  const swapped = (size > shared && other > shared) || (somebody(more) && person(extra, two)) || (somebody(extra) && person(more, one));
  const known = [x, y].map((list, i) => [...list, ...words([one, two][i]).map(number).map(root)]);
  const lost = (most - least > 2 && least / most < 0.5) // one of them has left out more than half
    || added(mine, known[1]) || added(theirs, known[0]) || [...KINDS].some((w) => known[0].includes(w) !== known[1].includes(w))
    || [...RELATIVES].some((w) => x.includes(w) !== y.includes(w) && ![x, y].find((list) => !list.includes(w))?.includes(THEM));
  // "We have no hot water" is not "We have hot water". "The sink" alone is still a short answer for "The sink is broken".
  const works = [0, 1].some((i) => known[i].includes(BROKEN) && !known[1 - i].includes(BROKEN) && /\b(?:is|are|was|were|have|has|had|works?|working)\b/.test(spoken([one, two][1 - i])));
  const both = new Set(mutual(one).filter((w) => mutual(two).includes(w)));
  const [who, whom] = [people(one), people(two)];
  const others = [0, 1].some((i) => apart(who[i], whom[i])) || differ(owners(one), owners(two)) || crossed(mine, theirs, both) || crossed(theirs, mine, both);

  const [now, then] = [states(one), states(two)];
  const undone = early(now, then) || early(then, now) || (interprets(one) !== interprets(two) && [one, two].every((t) => /\binterpret/i.test(t)));
  const elsewhere = differ(ways(one), ways(two)) || differ(doers(one), doers(two));

  const same = !others && !undone && !elsewhere && !swapped && !lost && !works && (least > 0 || most === 0 || plain(a).length > 0);
  return same && !turned(one, two) && !turned(two, one) ? { agree: true, why: null } : { agree: false, why: 'meaning' };
}
