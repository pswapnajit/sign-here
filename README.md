# Sign Here

**English paperwork, done in ASL.** Before your name goes on English, see it in ASL.

A signing avatar asks each question of a letter in ASL. You sign the answer. Sign Here writes it in English, signs that English back to you, and puts it on the letter only after you say yes. Your name goes on last.

Built for the IRIS 5 Hackathon by Sign-Speak, with Sign-Speak's API.

## Why the sign-back matters

Tools that turn ASL into English text already exist, and some are free. They leave one problem open: if written English is hard for you, it is hard to be sure that the English is what you signed. You find out later, when the wrong date is on a letter with your name on it.

Sign Here closes that loop. The English goes back into ASL before it counts.

- **No answer is on the letter until you confirm it.** Unconfirmed words are shown in pencil, and the letter cannot be finished with them. The "yes" button comes after the signing. You may skip the signing, and sometimes the avatar is not connected. Then the stamp says "I said yes" and not "Checked by me".
- **Your name goes on last.** The avatar also signs the sentences that you did not write. Then it asks for one more yes, and only that puts your name on the letter. If you change anything, your name comes off again.
- **You compare ASL with ASL.** Your own recording plays in a corner of the avatar's picture while it signs the English back. One press swaps the two. "Slower" shows the sign-back again at about half the speed.
- **A yes has to be a yes.** You can sign it. "Yes, but change Tuesday" does not count as one.
- **Nothing changes the English after you say yes.** Each letter is a fixed template. The blanks hold exactly what you confirmed. No other AI touches them.
- **Dates, times, numbers and names get a second look,** because those are costly to get wrong. If a day and its date do not fit together, the app says so. ASL does not show "he" or "she", so the app points at the one that the English picked.
- **A second, larger model reads the same clip and knows the question.** If the two disagree, the avatar signs both, one after the other, and you sign ONE, TWO or NEITHER, or press a button. This also works after your yes, until the letter is finished: the line opens again.
- **It works with your own form.** Paste it as it is. The app finds what the form asks, and leaves out headings, instructions and the part for the office. Before you start, it shows every question that the avatar will ask, and everything that it left out.
- **When reading fails, the app says it was the app's mistake,** and you can sign again or type.
- **Their turn to fill in a form.** Add a reply link, and the office answers in writing. You see the answer in ASL.

## What it is not

- It does not replace an interpreter. The first letter helps you ask for one.
- It is not for emergencies, medical decisions, the police, courts or loans. The app looks for those topics in pasted forms, and stops when it finds one. In answers it stops only at emergencies, the police and loans, because an interpreter for a hospital visit or a court date is a fair thing to ask for. It looks for words, so it can miss some.
- The avatar's signing is AI and can be wrong. The app never calls a line "verified" or "accurate". It says that you checked it.

## How it uses Sign-Speak

| Step | API |
| - | - |
| The avatar signs a question | `POST /sign/generations`. The questions of the two letters are rendered once and kept, so they play at once. Your own questions are signed live |
| You sign | Realtime (WebRTC): `iris.5.view` for the final text, `iris.5.glimpse` for the live preview |
| It starts and stops by itself | Sign Activity Detection events. Reading ends after two seconds without signing. `preroll_frames` keeps the first sign |
| You answer before the question is over | The question stops and it is your turn |
| The English is signed back | Realtime `slg.render`, with `discourse_management: false`, so the avatar does not shorten it |
| You sign YES or NO, or ONE, TWO or NEITHER | The same live call |
| A second opinion | `POST /sign/translations` with `iris.5.gaze` and the question as the `hint` |
| All lines are busy, or the line drops | The recorded clip goes to `/sign/translations` instead, if it is shorter than a minute. If that fails too, you sign again or type |
| You fix a word | `POST /feedback` with the correction, only if you agreed to share it |

`discourse_management` is on by default and may shorten long text to keep up with speech. Here it is off, because a shortened sign-back could hide exactly the mistakes it is meant to show.

## Privacy

- Your live video goes from your browser to Sign-Speak, and so do the words that the avatar signs. Their terms let them keep both. You agree to those terms before anything is sent, also when you type and when you only watch the sample signer. An office agrees before it replies, because the avatar signs its words.
- For the second reading, a copy of each clip passes through this site's server on its way to Sign-Speak. The server does not save it, and asks Sign-Speak to delete the file as soon as it is read, or within about 10 minutes.
- Your own clips stay in the browser tab and are gone when you close it. This site's server does not keep the words of your letter.
- If you add a reply link, the server keeps the subject, your name and the replies for 30 days.
- To limit how often one visitor can use the demo, the server counts calls, readings, corrections, links and replies for a day under a scrambled form of the internet address. The plain address is in its memory for a short time, to slow down loops, and is not stored.
- The browser never holds a key. The server places each call, and hangs it up after 10 minutes at most.

## How it is built

A Cloudflare Worker (`src/`) with one small SQLite Durable Object that keeps the counts, the open calls and the reply letters. The pages (`public/`) are plain HTML, CSS and JavaScript, with no framework and nothing loaded from other sites.

- `public/lib/signcall.js`: the live call. It knows which result belongs to which question, and when a sign-back was really finished.
- `public/lib/check.js`: finds dates, times, numbers and names, compares two readings, and decides what counts as a yes.
- `public/lib/level.js`: one way of writing for "2 pm", "two o'clock" and "14:00", used only to compare.
- `public/lib/forms.js`: turns a pasted form into questions.
- `public/lib/letters.js`: the two letters, and the topics that the app does not touch.

## Run it

You need Node 22 and a Sign-Speak API key. `npm run clips` also needs [ffmpeg](https://ffmpeg.org).

```bash
cp .env.example .env      # add your key
npm install
npm run clips             # renders the prepared avatar clips once
npm run dev               # http://localhost:5210
npm test
```

`http://localhost:5210/?dev=mock` shows the whole flow with made-up readings and no key. It works only on localhost and is not part of the deployed site.

## How it was tested

- `npm test`: the letter rules, what counts as a yes, when two readings agree, the server's limits and privacy, and the live call client against a simulated server (late results, waiting room, lost lines, avatars that stop halfway). For "when two readings agree" there are also 505 sentence pairs, and for pasted forms 16 whole forms with 110 questions. AI reviewers wrote most of them before they saw the code. The rules were then improved with them, so they guard against steps back and are not a score.
- `npm run e2e` (needs Playwright): whole letters in Chrome with a pretend camera, the call client over real WebRTC in Chrome and in Safari's engine, and an automatic check of 16 screens in two sizes for contrast, names for screen readers, the size of things to press, and the order of headings.
- `npm run roundtrip`: **not run yet.** English to avatar signing to IRIS 5 and back to English, for every sample sentence and all four models. It tests the software path without filming anyone. It is not a test with Deaf signers.

**Not tested yet:** Deaf signers have not used this. It was made by a hearing designer who does not sign, with an AI coding assistant, from published research and Sign-Speak's documentation. If you use ASL, your corrections are the most useful thing this project can get.

## License

MIT. Fonts: Public Sans and Courier Prime, both under the SIL Open Font License.
