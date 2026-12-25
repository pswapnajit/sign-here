// Turns a pasted form into questions that the avatar can ask. A line is a
// question only if something on it says so: room to write, a box, a colon, a
// list number, a question word, or a usual word such as "name" or "date". What
// is left out is shown to the person who pasted it, so nothing disappears in
// silence.
import { notHere } from './letters.js';

/** @typedef {import('./letters.js').Question} Question */
/** @typedef {{ text: string, gap: boolean, below?: boolean, out?: boolean }} Line */
/**
 * `strong`: the form itself marks it as something to fill in. `open`: the
 * answers to choose from may follow on the next lines. `parts`: of an address.
 * @typedef {{ raw: string, text: string, options: string[], mark: string, gap: boolean, below: boolean, room: boolean, yes: boolean, pick: boolean, strong: boolean, open: boolean, lone: boolean,
 *   caps: boolean, title: boolean, table: boolean, out: boolean, digits: string[] | null, legend: string | null, scale: string | null, parts: string[] | null }} Field
 */

/** A longer line is a paragraph. Nobody can answer that as one question. */
const LINE = 200;
/** What fits in one signed conversation. */
const MOST = 8;
/** More lines than this below a question are not its answers. */
const CHOICES = 16;
/** Longer than any form. Somebody has pasted a book, or a whole website. */
export const TOO_LONG = 20_000;

const either = (/** @type {string[]} */ list, flags = 'i') => new RegExp(list.join('|'), flags);
const count = (/** @type {string} */ text) => text.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length;

// What a line can say.

const VERB = 'does|did|is|are|was|were|has|have|had|can|could|will|would|should|do(?! not\\b)|may (?:we|i|the|your|our|he|she|they|someone)';
const ASK = 'who|whose|what|where|why|which|how';
/** Forms often leave out the question mark. "When you are done, return this form" does not ask for a day. */
const ASKS = new RegExp(`^(?:${VERB}|${ASK}|when(?![^,?]*,\\s*(?!\\s|(?:${VERB}|${ASK})\\b)))\\b`, 'i');
/** These already say what to do, so nothing has to come before them. */
const TELLS = /^(?:please\s+)?(?:(?:describe|list|explain|tell|give|choose|select|specify|indicate|provide|say)\b(?!\s+(?:this|the|your|it)\s+(?:form|page|sheet|letter|paper|to)\b)|(?:state|share|name|write|include) (?:the|your|any|a|an|one|two|three|about|down|why|what|how|if)\b|complete (?:this|the) sentence\b)(?=\s*\S)/i;
/** Usual words on something to fill in. "Contact" and "school" are not among them, because headings use them, too. */
const LABEL = /\b(?:names?|phone|mobile|cell|address|e-?mail|dates?|birth(?:day)?|dob|age|grade|teacher|numbers?|reasons?|type|size|zip|relationship|occupation|employer|position|languages?|allerg(?:y|ies)|gender|salary|income)\b/i;
/** The answer needs a day or a time. "Is this your first time?", "in your free time" and "day phone" do not. */
const WHEN = /\b(?:when|dates?|(?:what|which) (?:week|month|year)|(?<!\b(?:end of the|every|each|per|all|a|during the)\s)days?(?!\s+(?:phone|care|camp)\b)|(?<!\b(?:full|part|first|free|spare|next|last|this|story|long|short|some|any|a|no|on|in|every|each|one|second)[\s-])times?(?!\s+(?:a|per|off|limit)\b))\b/i;
/** "Student name" and "Reason for absence" ask for something. "Change of Address Notice" does not. */
const EDGE = new RegExp(`^(?:\\S+\\s+)?(?<!-)${LABEL.source}|${LABEL.source}\\W*$`, 'i');
const YES_OR_HOW = new RegExp(`^(?:how|${VERB})\\b`, 'i');
const HOW_MANY = /\b(?:how (?:many|much|long|often)|number of)\b/i;
/** Short lines below such a question can be its answers. */
const CHOICE = /\b(?:which|how|what|reason|type|kind|method|status|prefer\w*|relationship|size|level|shifts?|days?|times?|options?|category|location|plan)\b/i;
const FREE = /\b(?:name|address|e-?mail|phone|explain|describe)\b|^(?:who|when|where|why)\b/i;

/** "Check one": what follows are answers to choose from. */
const PICK = /^(?:please\s+)?(?:check|circle|choose|select|mark|tick)\s+(?:one|all|any|each|every|only|the (?:box|boxes|one|answer)|a box|which)\b/i;
/** Never a question, even if there is room to write. */
const NEVER = either([
  '\\b(?:signature|initials)\\b', '^signed\\b', '^page \\d', '\\bfields?\\b.*\\brequired$', '^(?:are )?required(?: fields?)?$', '^(?:indicates|denotes|marks?|=)\\b.*\\brequired\\b',
  '^(?:please\\s+)?(?:return|mail|send|submit|fax|e-?mail)\\b[^:]*\\bto\\s*:\\s*\\S',
]);
/** The part that somebody else fills in, down to the next empty line. */
const OFFICE = /^[^\p{L}]*(?:for\s+)?(?:[\w'’]+\s+)?(?:office|official|staff|internal|school|company|department|admin\w*)\s+(?:use\b(?!\s+of\b)|only\b)(?!.*\?)/iu;
/** Of a web page: what its buttons say, and the grey words inside a field. */
const PAGE = either([
  '^(?:submit|send|next|back|previous|continue|cancel|reset|clear(?: form)?|register|sign up|save|apply(?: now)?|upload|browse|add file|finish|done)[\\s.!»>→]*$',
  '^(?:please\\s+)?(?:select|choose)(?: (?:an? )?(?:option|one|date|answer))?[-–—\\s]*(?:\\.{2,}|…)?$', '^(?:choose|select|browse) files?\\b', '\\bno file (?:chosen|selected)\\b',
  '^(?:tell us|write|describe|explain|for example|e\\.g\\.|example)\\b[^?]*(?:\\.{3}|…)$', '^(?:enter|type) (?:your|an?|the|here|some)\\b', '^(?:your|short|long) answer(?: text)?$', '^\\S+@\\S+\\.\\w+$',
]);
/** The words around the form, when it comes in a letter. */
const GREETING = /^(?:(?:hi|hello|dear|good (?:morning|afternoon|evening))\b[^?:]{0,40}[,!:.]?|(?:best|kind|warm)?\s*(?:regards|wishes)[,.!]?|best,|sincerely[,.]?|cheers[,!.]?|yours\b.{0,12},|thanks\b[^?]*)$/i;
/** "Please answer these questions:" stands before the questions. */
const INTRO = /^(?!.*\?)(?=.*\b(?:answer|reply|respond|following|below|these|let (?:me|us) know|send (?:me|us)|fill|complete)\b).*:$/i;
/** What a form tells people to do. */
const ORDERS = either([
  'do not|don[\'’]t|never|fill (?:in|out)|bring|(?:just\\s+)?reply|upload|drag|attach|enclose|staple|keep|turn|continue|see|read|note|remember|make sure|allow|thank you',
  '(?:return|submit|send|mail|hand in)\\s+(?:this|the|your|it|them|all|completed)|return to (?:the|our|us|your)', 'sign (?:this|the|your|it|here|below|and)',
  'print(?=\\.|$)|print\\s+(?:clearly|legibly|neatly|in|or|and|your name)', 'complete\\s+(?:this|the|all|every|both|each|one|your)\\s+(?:\\w+\\s+)?(?:forms?|pages?|sections?|parts?|application|sides?|fields?|blanks?)',
  'use (?:black|blue|capital|block|additional|extra|separate|a|an|the|one|ink|pen|only)', 'write\\s+(?:n\\/?a|none|clearly|legibly|neatly|in|on|only)',
  '(?:call|contact|ask|visit|tell) (?:us|our|the office|\\d)', '(?:in an emergency|in case of (?:an )?emergency|for emergencies),?\\s+(?:please\\s+)?(?:call|dial|contact)',
].map((o) => `^(?:please\\s+)?(?:${o})(?![a-z])`));
/** What a form says about itself. */
const STATEMENTS = either([
  '^(?:i|we|the undersigned)\\s+(?:(?:hereby|also|have|fully)\\s+)?(?:certify|agree|understand|authorize|declare|acknowledge|consent|swear|confirm|give|grant|allow|permit|release|read|are|will|cannot|need|ask|welcome|look)\\b',
  '^by (?:signing|submitting|checking|completing)\\b', '^(?:when|if|after|before|once|to)\\b[^?]*,[^?]*\\.$',
  '^(?!any\\b|other\\b|names?\\b|number\\b|reasons?\\b|dates?\\b|type\\b)[^?]*\\b(?:is|are|was|were|will|must|may|can|cannot|should|do|does|have|has|apply|applies)\\b[^?]*\\.$',
  '^(?!(?:any|other|names?|number|reasons?|dates?|type|your|list)\\b)(?:[^\\s?]+\\s+){5,}[^\\s?]+\\.$',
]);
/** Two sentences, or "Fees: $20 for one, $40 for two": it says something, and leaves no room to answer. */
const TWO = /(?<!\b(?:[DM]rs?|Ms|St|No|Apt|Prof|[ap]\.m|\p{Lu}))[.!]\s+\p{Lu}/u;
const SAYS = new RegExp(`^[^:?]{1,60}:\\s+(?!(?:${VERB}|${ASK}|when)\\b)[^?]*[^?:\\s]$`, 'i');
/** Headings, and the name of the form. */
const HEADINGS = either([
  '^(?:section|part|step)\\s+(?:[a-z]|\\d{1,2}|[ivx]{1,4})\\b', '^(?:[\\w\'’/-]+\\s+){1,3}(?:information|history|details|background)$', '^\\(?(?:over|continued?)\\b', '^(?:form|rev(?:ision|ised)?\\.?|omb)\\s*(?:no\\.?|number)?\\s*[\\w-]*\\d', '\\bequal opportunity\\b',
  '^(?!(?:who|what|which|how|where|why|do|does|did|is|are|can|will|preferred|name|date|title|type|purpose|reason|number)\\b)[^:?]*\\bforms?$',
]);
/** Only at the top of a form. Farther down, "Special request" is something to fill in. */
const TOP = either([
  '^(?!.*\\b(?:reason|purpose|dates?|times?|type|names?|number|kind|preferred|favou?rite)\\b).*\\b(?:meeting|conference|trip|night|event|visit|party|picnic|fair|sign-?up|rsvp|notice|update)s?(?: \\d{4})?$',
  '\\b(?:application|request|survey|questionnaire|registration|agreement|checklist|worksheet|permission slip|enrollment)(?: \\d{4})?$', '^(?:application|request|registration|permission|notice) (?:for|to|of)\\b',
  '^(?!.*\\bname\\b).*\\S\\s+(?:school|college|university|academy|library|clinic|hospital|center|office|department|district|club|company|association|management|properties|apartments|services|church|inc|llc)\\.?$',
]);
/** The parts of one address are one question. */
const PLACE = /^(?:street(?: address)?|apt|apartment|unit|suite|city|town|state|province|county|country|zip(?: code)?|postal code|postcode)\.?(?: number| no\.?)?$/i;

// What a line looks like.

/** Where somebody ticks: ☐, ○, [ ] or ( ). */
const BOX = /[☐□▢◻❏❑○◯]|\[\s*\]|\(\s{1,3}\)/g;
/** Where somebody writes: ____, ___/___/___ or (   ) ___-____. */
const BLANK = /(?:\$\s*)?(?:\(\s*_*\s*\)\s*)?(?:_{2,}|\.{4,})(?:\s*[-/.]?\s*(?:_{2,}|\.{4,}))*/g;
const NUMBERED = /^\s*(?:(?:\d{1,2}(?:\.\d{1,2})+[.)]?(?=\s)|\(?\d{1,2}[.)](?!\d)|\(?(?:[a-z]|[ivx]{2,4})[.)](?=\s)|q(?:uestion)?\s*\d{1,2}\s*[:.)]|[-–—*•●▪◦])\s*)+/i;
const YES_NO = /[\s(:,/|☐▁]*\by(?:es)?\b[\s,/|☐▁]*(?:or\s+)?\bno?\b(?:[\s☐▁),/|]|n\/a|not sure)*(?=[.\s]*$|if\b)/i;
/** "(MM/DD/YYYY)", "(please print)" and "(check one)" are about the paper. */
const HINT = /\((?:please\s+)?(?:(?:mm|dd|yy)[^)]*|print[^)]*|required|(check|circle|choose|select|mark|tick)[^)]*)\)/gi;
/** Between two blanks these are no questions: "$____ per ____". */
const LINK = /^(?:[^\p{L}]*|to|and|or|per|of|at|until|till|from|a|an|the|in|by|for|on|with|am|pm|a\.m\.|p\.m\.)$/iu;
/** "1 2 3 4 5", "0 1 2 3 4+": numbers to circle. */
const DIGITS = /(?:^|\s)(\d{1,2}|(?:pre-?|p)?k)(?:[\s,|/]+\d{1,2}){1,9}[\s,|/]+(\d{1,2}\+?)\s*$/i;
/** "S M L XL". */
const SIZES = /(?<=\s)(?:(?:X{0,3}S|M|X{0,3}L|[2-6]XL?)[\s,|/]+){2,}(?:M|X{0,3}L|[2-6]XL?)\s*$/;
const LEGEND = /\b\d{1,2}\s*=\s*[\p{L}][^\d=]*/gu;
const SHORT_FORMS = /\b(?:iep|asl|id|zip|ssn|dob|pin|pta|usa|(?<=\bthe )us|ged|tv)\b/g;
/** How people write on a phone. */
const CHAT = /(?<=^|\s)(?:u|ur|pls|plz|thx|whats|smth|w\/?(?=\s+\p{Ll})|\+(?=\s+\p{Ll}))(?=[\s,.?!]|$)/gmu;
/** @type {Record<string, string>} */
const WHOLE = { u: 'you', ur: 'your', pls: 'please', plz: 'please', thx: 'thanks', whats: "what's", smth: 'something', w: 'with', 'w/': 'with', '+': 'and' };
/** A line cannot end here. The next one goes on, even if it starts with a capital letter. */
const HANGS = /\b(?:from|to|of|the|an?|and|or|for|with|by|in|on|at|your|our|their|is|are|will|be|that|which|than|between)\s*$/i;

/** Without marks and double spaces. Capitals only would be spelled out, letter by letter. */
function clean(/** @type {string} */ text, star = false) {
  const t = text.replace(star ? /[☐▁]/g : /[☐▁*]/g, ' ').replace(/\s*#/g, ' number').replace(/\s+/g, ' ').replace(/\s+(?=[:?.,)])/g, '').replace(/\(\s+/g, '(').replace(/^[\s,;/|.]+|[\s,;/|]+$/g, '');
  return / /.test(t) && !/\p{Ll}/u.test(t) ? t.toLowerCase().replace(SHORT_FORMS, (w) => w.toUpperCase()).replace(/^./u, (c) => c.toUpperCase()) : t;
}
const columns = (/** @type {string} */ text) => text.split(/\s*[|\t]\s*|\s{3,}/).map((c) => c.trim()).filter(Boolean);
const isTitle = (/** @type {string} */ text) => {
  const all = text.split(/\s+/).filter((w) => /\p{L}/u.test(w) && !/^(?:an?|the|and|or|of|for|to|in|on|at|by|with|from)$/i.test(w));
  return all.length > 1 && all.every((w) => /^[^\p{L}]*\p{Lu}/u.test(w));
};

/** The lines as the form means them: broken ones are whole again, and the office's part is out. @returns {Line[]} */
function linesOf(/** @type {string} */ pasted) {
  const rows = pasted.replace(/\r/g, '').replace(CHAT, (w) => WHOLE[w]).split('\n');
  const written = rows.filter((r) => r.trim());
  // "Reason / teacher name / grade", all in small letters, is a list and not one broken line.
  const small = written.filter((r) => /^\s*\p{Ll}/u.test(r)).length > written.length / 3;
  /** @type {Line[]} */
  const lines = [];
  let [gap, office] = [true, ''];
  for (const row of rows) {
    if (!row.trim() || /^\s*[-–—=*~]{4,}\s*$/.test(row)) {
      if (office === 'part') office = '';
      gap = true;
      continue;
    }
    const up = lines[lines.length - 1];
    if (office || OFFICE.test(row)) {
      // The heading may have an empty line below it.
      office = office || OFFICE.test(row.replace(BLANK, '')) && count(row.replace(BLANK, ' ')) < 5 ? (office ? 'part' : 'heading') : 'part';
      lines.push({ text: row, gap, out: true });
    } else if (up && !up.out && /^[\s_./|()-]*$/.test(row) && /_{2,}|\.{4,}/.test(row)) {
      // Room to write on the next line. Below the head of a table there is room in each column.
      const [head, room] = [columns(up.text), columns(row)];
      if (/[|\t]/.test(up.text) && head.length === room.length && room.length > 1 && !up.below) up.text = head.map((c) => `${c} ____`).join('  ');
      up.below = true;
    } else if (up && !up.out && !gap && !NUMBERED.test(row) && HANGS.test(up.text) && count(up.text) > 3 && !(ASKS.test(up.text.replace(NUMBERED, '')) && !up.text.includes('?'))) up.text = `${up.text.trimEnd()} ${row.trim()}`;
    else if (up && !up.out && !gap && /^\s*\p{Ll}/u.test(row) && !NUMBERED.test(row) && /^[^\p{L}]*\p{Lu}/u.test(up.text) && count(up.text) > 2 && !/[.?!:;_\])☐]\s*$/.test(up.text)
      && (!small || ASKS.test(up.text.replace(NUMBERED, '')))) up.text = `${up.text.trimEnd()} ${row.trim()}`;
    else lines.push({ text: row, gap });
    gap = false;
  }
  return lines;
}

const LEAD = '(?:(?:oh|and|also|so|ok(?:ay)?|btw|plus|then|or|hey|hi)[\\s,]+)*';
const START = `(?:${VERB}|${ASK}|what['’]s|when)\\b`;
/** Between two sentences, if at least one of them asks something. */
const BETWEEN = new RegExp(`(?<=\\?)\\s+(?=\\S)|(?<=[.!])\\s+(?=${LEAD}(?:[^.!?]{0,30}\\s[-–—:]\\s+)?${START}[^.!?]*[.?])|(?<=[.!])\\s+(?=(?:thanks|thank you|cheers)\\b)`, 'i');
const OPENING = new RegExp(`^${LEAD}(?:[^.!?]{0,30}\\s[-–—:]\\s+)?(?=${START})`, 'i');
const MORE = /^(?:\(|if (?:yes|no|so|not)\b|(?:please )?(?:explain|describe|list|say|specify|tell)\b)/i;

/** "What time? And who?" asks two things. "Questions? Call us" asks nothing. @returns {Line[]} */
function apart(/** @type {Line} */ line) {
  if (line.out || !/\?\s*\S|[.!]\s.*\?/.test(line.text)) return [line];
  // "1. What is your name? 2. How old are you?"
  const steps = /^\s*\(?\d{1,2}[.)]\s/.test(line.text) ? line.text.split(/\s+(?=\(?\d{1,2}[.)]\s+\p{Lu})/u) : [];
  if (steps.length > 1) return steps.flatMap((text) => apart({ ...line, text }));
  // "Are you over 18?  Yes  No     Can you drive?  Yes  No"
  const sides = line.text.replace(/(\?[^?]{0,20}?\byes\b[^?]{0,12}?\bno\b[^\p{L}?]{0,6}?)\s{2,}(?=\p{Lu}[^?]*\?)/giu, '$1\n').split('\n');
  if (sides.length > 1) return sides.map((text) => ({ ...line, text }));
  if (line.text.search(BOX) >= 0 || line.text.search(BLANK) >= 0 || YES_NO.test(line.text)) return [line];
  const [mark] = line.text.match(NUMBERED) ?? [''];
  const bits = line.text.slice(mark.length).split(BETWEEN);
  if (/^(?:(?:any|more|have|got)\s+)*(?:questions|problems|concerns)\?$/i.test(bits[0]) && bits.length > 1) return [{ ...line, out: true }];
  /** @type {Line[]} */
  const lines = [];
  bits.forEach((bit, i) => {
    const last = lines[lines.length - 1];
    const text = bit.replace(OPENING, '');
    if (last && !last.out && /\?/.test(last.text) && (MORE.test(bit) || (/\?$/.test(bit) && (count(bit) < 3 || /^(?:how|which|what)(?:\s+\S+){2}$/i.test(bit))) || /[^!?]$/.test(bit) && !ASKS.test(text) && !/^thank|^cheers/i.test(bit))) last.text += ` ${bit}`;
    else lines.push({ ...line, text: `${i ? '' : mark}${text}`, gap: line.gap && !i, below: line.below && i === bits.length - 1, out: !/\?/.test(bit) && !ASKS.test(text) && !TELLS.test(text) });
  });
  return lines;
}

/** What one line of a form asks. "Name: ____ Grade: ____" asks two things. @returns {Field[]} */
function read(/** @type {Line} */ { text: line, gap, below = false, out = false }) {
  const [listed] = line.match(NUMBERED) ?? [''];
  const mark = /\d/.test(listed) ? 'number' : /[a-z]/i.test(listed) ? 'letter' : listed.trim() ? 'dash' : '';
  let text = line.slice(listed.length).replace(BLANK, ' ▁ ').replace(BOX, ' ☐ ').replace(/▁(?=\s*(?:yes|no)\b)/gi, '☐');
  const pick = PICK.test(text) || [...text.matchAll(HINT)].some((m) => m[1]);
  text = text.replace(HINT, ' ');
  const yes = YES_NO.test(text);
  text = text.replace(YES_NO, ' ').trimEnd();
  const star = /\S\s*\*\s*$/.test(text);
  text = text.replace(/\s*\*\s*$/, '').trimStart();
  const letters = text.replace(/[^\p{L}]/gu, '');
  const table = !/[:☐▁?]/.test(text) && /\S\s*[|\t]\s*\S/.test(text);
  const room = /[☐▁]/.test(text) || below;
  const raw = clean(table ? text.replace(/\s*[|\t]\s*/g, ', ') : text, true);
  const field = (/** @type {string} */ label, /** @type {Partial<Field>} */ more = {}) => {
    const options = (more.options ?? []).map((o) => clean(o).replace(/[\s:]+$/, '')).filter(Boolean);
    return /** @type {Field} */ ({ raw, mark, gap, below, room, yes, pick, table, out, lone: false, digits: null, legend: null, scale: null, parts: null,
      caps: letters.length > 3 && letters === letters.toUpperCase(), title: isTitle(text), strong: Boolean(room || yes || star || mark || options.length || /:\s*$/.test(label) || /:\s*$/.test(text)),
      open: pick || !(yes || room) || options.length > 0, ...more, text: clean(label).replace(/^print(?:ed)? (?:your )?(?=(?:full )?name\b)/i, '').replace(/^./u, (c) => c.toUpperCase()), options });
  };

  if (out) return [field(raw)];
  if (/\b(?:signature|initials)\b/i.test(text) && !text.includes('?')) return [field(raw)]; // and the date next to it
  const legend = [...text.matchAll(LEGEND)].map((m) => clean(m[0]).replace(/\s*=\s*(.*)$/, (_, words) => ` is ${lower(words)}`));
  const [, a, low1, b, high1] = text.match(/(\d{1,2})\s*\(([^()\d]+)\)\s*(?:to|[-–—])\s*(\d{1,2})\s*\(([^()\d]+)\)/) ?? [];
  if (a && !room) return [field(raw, { legend: `${a} is ${lower(clean(low1))}. ${b} is ${lower(clean(high1))}.`, out: true })]; // "Rate each one from 1 (poor) to 5 (good)"
  if (legend.length > 1 && !clean(text.replace(LEGEND, ''))) return [field(raw, { legend: legend.map((l) => `${l}.`).join(' '), out: true })];
  const [found, from, to] = text.match(DIGITS) ?? [];
  const steps = found?.match(/\d+/g)?.map(Number) ?? [];
  if (found && !room && (!(Number(from) > 1) || steps.every((n, i) => !i || n === steps[i - 1] + 1))) return [field(text.slice(0, -found.length), { digits: [from, to.replace('+', '')], strong: true, raw })];

  if (text.includes('☐')) {
    const parts = text.split('☐');
    // "Beginner [ ] Advanced [ ]": here each box stands after its word.
    const [, label, first] = parts[parts.length - 1].trim() ? ['', parts[0], ''] : parts[0].match(/^(.*[:?])?\s*(.*)$/) ?? ['', parts[0], ''];
    const options = [first, ...parts.slice(1)].filter((p) => clean(p));
    return [field(label ?? '', { options, lone: !options.length })];
  }
  // "Not likely 0 1 2 3 4 5 Very likely"
  const [, low = '', from0, middle = '', to0, high = ''] = text.match(/^([^\d:?]*?)\s*(\d{1,2})((?:[\s,|/]+\d{1,2})+)[\s,|/]+(\d{1,2})\s+([^\d:?]+)$/) ?? [];
  const row = [from0, ...middle.match(/\d+/g) ?? [], to0].map(Number);
  if (from0 && !room && count(low) < 6 && count(high) < 6 && count(low) && row.every((n, i) => !i || n === row[i - 1] + 1)) return [field('', { digits: [from0, to0], scale: `${from0} is ${lower(clean(low))}. ${to0} is ${lower(clean(high))}.` })];
  const [sizes] = room ? [] : text.match(SIZES) ?? [];
  if (sizes) return [field(text.slice(0, -sizes.length), { options: sizes.trim().split(/[\s,|/]+/) })];
  // "Contact me by: Text / Email / Phone", "Your visit?   Good   Fair   Poor" and "Size: S, M or L".
  const [, head, after] = text.match(/^([^:?]+[:?])\s*(\S[^:?]*)$/) ?? [];
  if (after && !after.includes('▁')) {
    const answers = after.trim().replace(/^\(([^()]*)\)$/, '$1');
    const options = [/\s+\/\s+/, /\s{2,}|\t+/, /\s*,\s*(?:or\s+)?|\s+or\s+/].map((by) => answers.split(by)).find((o) => o.length > 1);
    if (options?.every((o) => count(o) < 4 && !/[$\d]/.test(o)) && (options.length > 2 || /\s\/\s|\s{2,}|\t|\bor\b/.test(answers))) return [field(head, { options })];
  }

  const parts = text.split('▁').map((p) => p.trim());
  const [, title, first] = parts[0].match(/^([^:?]+[:?])\s*([^:?]+)$/) ?? [];
  if (first && parts.slice(1).some((p) => !LINK.test(p)) && !parts.slice(1).some((p) => p.includes(':'))) return [field(title, { options: [first, ...parts.slice(1).filter((p) => !LINK.test(p))] })]; // "Hours: Mon ____ Tue ____"
  /** @type {string[]} */
  const labels = [];
  for (const p of parts.length > 1 ? parts : /:.*:\s*$/.test(text) ? text.split(/(?<=:)\s+/) : parts) {
    if (LINK.test(p)) continue;
    if (labels.length && /^\p{Ll}/u.test(p)) labels[labels.length - 1] += ` … ${p}`; // one sentence with holes in it
    else labels.push(p);
  }
  if (!labels.length && /\d{3}/.test(text)) return [field(raw, { out: true })]; // a phone number below somebody's name
  return labels.map((l) => field(table ? columns(l).map((c, i) => (i ? lower(c) : c)).join(', ') : l));
}

/** Is it something the form says, and not something it asks? */
function left(/** @type {Field} */ f, /** @type {number} */ at) {
  const { text, options, room, below } = f;
  if (f.out || !text) return f.out;
  if (PICK.test(text)) return !options.length;
  if (NEVER.test(text) || PAGE.test(text)) return !text.includes('?');
  if ((room && !below) || options.length || f.yes || f.digits || TELLS.test(text)) return false;
  if (ORDERS.test(text) || GREETING.test(text) || /^please\b/i.test(text) || (INTRO.test(text) && !ASKS.test(text)) || (!text.includes('?') && TWO.test(text))) return !below || TWO.test(text) || GREETING.test(text);
  if (/[:?]$/.test(text)) return false;
  return HEADINGS.test(text) || (!ASKS.test(text) && STATEMENTS.test(text)) || (SAYS.test(text) && !below) || (at < 3 && TOP.test(text) && !below) || (text.length > LINE && !text.includes('?') && /\.$/.test(text));
}
/** Something on the line shows that it wants an answer. */
const sure = (/** @type {Field} */ f) => f.strong || Boolean(asked(f.text)) || TELLS.test(f.text) || (LABEL.test(f.text) && count(f.text) <= 10);

/** Joins what a form spreads over several lines: the answers to choose from, "If yes, please explain", and the parts of an address. */
function gather(/** @type {Field[]} */ fields) {
  /** @type {Field[]} */
  const all = [];
  for (let i = 0; i < fields.length; i++) {
    const f = { ...fields[i], options: [...fields[i].options] };
    const last = all[all.length - 1];
    const q = last && !left(last, all.length - 1) ? last : null;
    if (!f.text && !f.options.length && !f.digits) continue;
    if (!f.text && f.digits) {
      if (q && !HOW_MANY.test(q.text)) Object.assign(q, { digits: f.digits, scale: f.scale });
      continue; // "How many children? 0 1 2 3": the numbers add nothing
    }
    if (!f.text && q?.open) { q.options.push(...f.options); continue; }
    if (q?.options.length && /^others?\W*$/i.test(f.text)) { q.options.push('Other'); continue; }
    if (q && /^if (?:yes|no|so|not)\b/i.test(f.text)) { Object.assign(q, { text: `${asked(q.text) || q.text} ${f.text}`, open: f.open }); continue; }
    if (q && PLACE.test(bare(f.text)) && !f.options.length && (PLACE.test(bare(q.text)) || /\baddress$/i.test(bare(q.text)))) {
      if (!q.parts) Object.assign(q, PLACE.test(bare(q.text)) ? { parts: [q.text], text: 'Address', table: true } : { parts: [] });
      q.parts?.push(f.text);
      continue;
    }
    all.push(f);
    if (left(f, all.length - 1) || f.room || f.options.length) continue;
    while (f.text.endsWith('?') && fields[i + 1] && !fields[i + 1].gap && /^(?:yes|no|n\/a|not sure|maybe)$/i.test(fields[i + 1].text)) i++;
    // Answers on lines of their own, without a box: "Walk", "Bus", "Picked up".
    const run = [];
    let used = 0;
    for (const o of fields.slice(i + 1, i + 1 + CHOICES)) {
      if (!run.length && !o.gap && PAGE.test(o.text)) { used++; continue; } // "-- Please select --"
      const plain = !o.gap && !o.room && !o.digits && !o.options.length && !/[:?]$/.test(o.text) && !LABEL.test(o.text) && !PAGE.test(o.text) && !o.out && count(o.text) < (o.mark ? 5 : 4);
      if (!plain || o.mark === 'number' || (o.mark ? o.mark === f.mark : o.strong)) break;
      run.push(o.text);
      used++;
    }
    if (run.length > 1 && run.length < CHOICES - 2 && (f.pick || /[?:]$/.test(f.text) || f.strong) && (f.pick || run.some((o) => /^others?\b/i.test(o)) || (CHOICE.test(f.text) && !FREE.test(f.text) && !HOW_MANY.test(f.text)))) {
      const own = run.filter((o) => !/^option \d+$/i.test(o)); // what a form builder writes before somebody fills it in
      f.options.push(...(own.length ? own : run));
      i += used;
    }
  }
  return all;
}

const bare = (/** @type {string} */ text) => text.replace(/[\s:.?]+$/, '');
/** The text as a question, if it is one. */
const asked = (/** @type {string} */ text) => (/\?./.test(text) ? text.replace(/[\s:]+$/, '').replace(/([^.?)])$/, '$1.') : /\?$/.test(text) || ASKS.test(text) ? `${bare(text)}?` : '');
const list = (/** @type {string[]} */ all, word = 'or') => (all.length > 1 ? `${all.slice(0, -1).join(', ')} ${word} ${all[all.length - 1]}` : all[0]);
const upper = (/** @type {string} */ text) => text.replace(/^./u, (c) => c.toUpperCase());
/** "IEP meeting" and "Social Security number" keep their capital letters. "Reason" and "Date Of Birth" do not need theirs. */
const lower = (/** @type {string} */ text) => (isTitle(text) ? text.replace(/(?<![\p{L}'’])\p{Lu}(?=\p{Ll}+(?!\p{L}))/gu, (c) => c.toLowerCase()) : text.replace(/^\p{Lu}(?=\p{Ll}+(?!\p{Ll}|\s+\p{Lu}))/u, (c) => c.toLowerCase()));

/** What stands on the letter, and what the avatar asks. */
function question(/** @type {Field} */ { text, options, lone, parts, digits, scale }, /** @type {string | null} */ legend) {
  const label = PICK.test(text) ? '' : text;
  if (!label) return options.length > 1 ? { label: `${list(options)}?`, ask: `Which is right for you? ${upper(list(options))}?` } : { label: bare(options[0]), ask: `Is this right for you? ${bare(options[0])}.` };
  if (lone && !asked(label)) return { label: bare(label), ask: `Is this right for you? ${bare(label)}.` };
  if (parts) {
    const all = parts.map((p) => lower(bare(p)).replace(/^apt$/i, 'apartment').replace(/^zip$/i, 'ZIP code'));
    return { label: bare(label), ask: `Please tell me: ${lower(bare(label))}. ${upper(list(all, 'and'))}.` };
  }
  if (digits) return { label: `${bare(label)} (${digits.join(' to ')})`, ask: `${asked(label) || `${bare(label)}.`} ${/\bagree/.test(legend ?? '') && !asked(label) ? 'Do you agree? ' : ''}Choose ${/^\d/.test(digits[0]) ? 'a number' : 'one'} from ${digits.join(' to ')}.${scale ?? legend ? ` ${scale ?? legend}` : ''}` };
  const ask = asked(label) || (TELLS.test(label) ? `${bare(label)}.` : `Please tell me: ${lower(bare(label))}.`);
  return { label: asked(label) || bare(label), ask: options.length ? `${ask} ${upper(list(options))}?` : ask };
}

/** A label has one line on the letter. It ends with a whole word, and shows that something is missing. */
const short = (/** @type {string} */ text) => (text.length <= 80 ? text : `${text.slice(0, 80).replace(/\s+\S*$/, '').replace(/[\s,;:(-]+$/, '')}…`);
/** "When your child is sick, who can we call?" asks who. */
const needsDay = (/** @type {string} */ ask) => {
  const core = ask.replace(new RegExp(`^when[^,?]*,\\s*(?=(?:${VERB}|${ASK})\\b)`, 'i'), '');
  return WHEN.test(core) && !HOW_MANY.test(core) && !YES_OR_HOW.test(core);
};

/**
 * Turns pasted lines into questions the avatar can ask.
 * @param {string} pasted
 * @returns {{ questions: Question[], refused: string | null, dropped: string[], long: string[], orders: string[] }}
 *   `dropped`: too many. `long`: somebody has to split these first. `orders`: not questions.
 */
export function questionsFrom(pasted) {
  const all = gather(linesOf(pasted).flatMap(apart).flatMap(read));
  const maybe = all.map((f, i) => !left(f, i));
  const strong = all.map((f, i) => maybe[i] && f.strong);
  const marked = strong.filter(Boolean).length;
  const strict = marked > 2;
  // The name of a form stands above the first thing to fill in.
  if (marked > 1) all.slice(0, Math.min(3, strong.indexOf(true))).forEach((f, i) => { if (!asked(f.text) && !TELLS.test(f.text) && !EDGE.test(f.text)) maybe[i] = false; });
  const first = all.findIndex((f, i) => maybe[i] && sure(f));
  const isAsked = all.map((f, i) => maybe[i] && (f.text.length > 2 || f.options.length > 0) && (sure(f) || !(strict || (first >= 0 && f.caps) || (i < first && f.title))));
  const asks = all.filter((_, i) => isAsked[i]);

  // Two lines may both ask for "Name". The heading above says whose name it is.
  const name = (/** @type {Field} */ f) => bare(f.text).toLowerCase();
  /** @type {Map<string, number>} */
  const times = new Map();
  for (const f of asks) times.set(name(f), (times.get(name(f)) ?? 0) + 1);
  const twice = new Set(asks.filter((f) => Number(times.get(name(f))) > 1));
  const start = isAsked.indexOf(true);
  let heading = '';
  all.forEach((f, i) => {
    if (!isAsked[i]) {
      const name = bare(f.text).replace(/^(?:section|part|step)\s+\w{1,4}\s*[-–—:.]+\s*/i, '');
      if (!f.out && !f.strong && count(name) < 7 && !/[.!,]$/.test(f.raw) && !ORDERS.test(name) && !PAGE.test(name) && (start < i || (HEADINGS.test(f.text) && !/\bforms?$/i.test(name)))) heading = f.caps ? upper(name.toLowerCase()) : name;
    } else if (heading && (f.table || twice.has(f))) f.text = f.text === 'Address' && /\baddress\b/i.test(heading) ? heading : `${heading}: ${lower(f.text)}`;
  });

  // A title says what a form is about. A sentence at its end, such as "Lost items go to the police", does not.
  const about = all.map((f, i) => {
    if (!isAsked[i] && (f.out || ORDERS.test(f.text))) return '';
    const text = [f.text, ...f.options].join(' ');
    return !isAsked[i] && i > start && (STATEMENTS.test(f.text) || TWO.test(f.text) || SAYS.test(f.text)) ? text.replace(/\bcredit (?:check|report|score)\b|\bpolice\b|\b911\b/gi, ' ') : text;
  });
  const legend = all.find((f) => f.legend)?.legend ?? null;
  const questions = asks.slice(0, MOST).map((f, i) => {
    const { label, ask } = question(f, legend);
    return { id: `q${i + 1}`, label: short(label), ask, hint: `An answer to the question: ${ask.replace(/^Please tell me: /, '')}`, needs: needsDay(asked(f.text) || f.text) ? /** @type {const} */ ('when') : undefined };
  });
  return { questions, refused: notHere(about.join('\n')), dropped: asks.slice(MOST).map((f) => question(f, legend).label), long: asks.filter((f) => f.text.length > LINE).map((f) => f.text), orders: all.filter((_, i) => !isAsked[i]).map((f) => f.raw).filter(Boolean) };
}
