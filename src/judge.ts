// One question for a language model: do these two sentences say the same? The
// answer only decides whether the signer is asked again. No model ever writes or
// changes a word of a letter. If none can be reached, the browser goes by the
// rules in public/lib/check.js.
const TASK = `A Deaf person answered a question on a form in sign language. Two translators each wrote the same answer in English. Compare their sentences, A and B.

Say "same" if the person who gets the form learns the same facts from both and would do the same thing. Other words, another order, short or long forms, "please" or "I need", and small grammar slips do not matter.

Say "different" if any fact changes: who, what, when, where, how many, which one, why, or who does what to whom; "not"; a question or a statement; wanted, planned, done, or already there; must or may; or a detail in only one of them that the reader would act on.

Answer with one word: same or different.`;

/** The second one is only asked if the first one is busy. Cloudflare runs both, and keeps nothing. */
const MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/mistralai/mistral-small-3.1-24b-instruct'] as const;

/** What we use of Cloudflare's answer, in both of its forms. */
interface Said { response?: unknown; choices?: { message?: { content?: unknown } }[] }
export interface Judge { run(model: string, input: object): Promise<unknown> }

/** ASL signs "he" and "she" the same way, so a different one is no other answer. The page points at that word anyway. */
const line = (text: string) => text.replace(/\s+/g, ' ')
  .replace(/\bs?he\b/gi, 'they').replace(/\b(?:him|his|hers?)\b/gi, 'them').replace(/\b(?:him|her)self\b/gi, 'themself');

/** True, false, or null if there was no clear answer. */
export async function sameMeaning(ai: Judge | undefined, ask: string, a: string, b: string): Promise<boolean | null> {
  const messages = [
    { role: 'system', content: TASK },
    { role: 'user', content: `${ask ? `Question: ${line(ask)}\n` : ''}A: ${line(a)}\nB: ${line(b)}` },
  ];
  for (const model of ai ? MODELS : []) {
    const said = (await ai!.run(model, { messages, temperature: 0, max_tokens: 8 }).catch(() => null)) as Said | null;
    const word = String(said?.response ?? said?.choices?.[0]?.message?.content ?? '').match(/^\W*(same|different)\b/i)?.[1];
    if (word) return word.toLowerCase() === 'same';
  }
  return null;
}
