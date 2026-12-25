const $ = (/** @type {string} */ id) => /** @type {any} */ (document.getElementById(id));
const id = location.pathname.split('/').pop();
const WORDS = {
  'SH-1': { title: (/** @type {string} */ n) => `${n} asked you for an ASL interpreter.`, options: { booked: 'The interpreter is booked', working: 'We are working on it', question: 'We have a question' } },
  'SH-2': { title: (/** @type {string} */ n) => `${n} asked you for a repair.`, options: { booked: 'The repair is booked', working: 'We are working on it', question: 'We have a question' } },
  'SH-0': { title: (/** @type {string} */ n) => `${n} sent you some answers.`, options: { booked: 'We have your answers', working: 'We are working on it', question: 'We have a question' } },
};

const res = await fetch(`/api/letters/${id}`).catch(() => null);
const letter = await res?.json().catch(() => null);
if (res?.status === 404) {
  $('title').textContent = 'This letter is no longer here.';
  $('lede').textContent = 'Reply links work for 30 days. Please write to the person who sent it.';
} else if (!res?.ok || !letter) {
  $('title').textContent = 'I could not load the letter.';
  $('lede').textContent = 'Please load this page again in a minute.';
} else {
  const words = /** @type {any} */ (WORDS)[letter.form] ?? WORDS['SH-0'];
  $('title').textContent = words.title(letter.from || 'Someone');
  $('lede').textContent = 'They use American Sign Language. Please answer in writing.';
  $('form-no').textContent = `Reply to form ${letter.form}`;
  for (const [value, label] of Object.entries(words.options)) {
    const l = document.createElement('label');
    const input = Object.assign(document.createElement('input'), { type: 'radio', name: 'booked', value });
    l.append(input, Object.assign(document.createElement('span'), { textContent: label }));
    $('choices').append(l);
  }
  $('form').hidden = false;
}

$('form').addEventListener('submit', async (/** @type {SubmitEvent} */ e) => {
  e.preventDefault();
  const agreed = $('agree').checked;
  $('error').textContent = agreed ? '' : "Please agree to Sign-Speak's user agreement and privacy policy first.";
  $('agree').setAttribute('aria-invalid', String(!agreed));
  if (!agreed) return $('agree').focus();
  const data = Object.fromEntries(new FormData($('form')));
  const send = $('form').querySelector('[type=submit]');
  send.disabled = true; // one press, one reply
  const sent = await fetch(`/api/letters/${id}/replies`, { method: 'POST', body: JSON.stringify(data) }).catch(() => null);
  send.disabled = false;
  if (!sent?.ok) {
    $('error').textContent = (await sent?.json().catch(() => null))?.error?.message ?? 'That did not send. Please try again.';
    return;
  }
  $('form').hidden = true;
  $('title').textContent = 'Sent. Thank you.';
  $('lede').textContent = `${letter.from || 'They'} can now read your reply and see it in ASL.`;
});
