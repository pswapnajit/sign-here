# Sign Here

**English paperwork, done in ASL.** Before your name goes on English, see it in ASL.

A signing avatar asks each question of a letter in ASL. You sign the answer. Sign Here writes it in English, signs that English back to you, and puts it on the letter only after you say yes.

Built for the IRIS 5 Hackathon by Sign-Speak, with Sign-Speak's API.

## Why the sign-back matters

Tools that turn ASL into English text already exist, and some are free. They leave one problem open: if written English is hard for you, you cannot tell whether the English that came out is what you signed. You find out later, when the wrong date is on a letter with your name on it.

Sign Here closes that loop. The English goes back into ASL before it counts.

- **Nothing is on the letter until you confirm it.** Unconfirmed words are shown in pencil, and the letter cannot be finished with them. The "yes" button appears after the signing, not before.
- **A yes has to be a yes.** You can sign it. "Yes, but change Tuesday" does not count as one.
- **Your words are not rewritten.** Each letter is a fixed template. The blanks hold exactly what you confirmed. No other AI touches them.
- **Dates, times, numbers and names get a second look,** because those are costly to get wrong.
- **A second, larger model reads the same clip and knows the question.** If the two disagree, you watch both in ASL and pick the one you meant. That works even if the second reading comes after your yes: the line opens again.
- **When reading fails, the app says it was the app's mistake.** You can sign again or type, at every step.
- **At the end, the avatar can sign the whole letter,** with the parts you did not write, because your name is under all of it.
- **Their turn to fill in a form.** Add a reply link, and the office answers in writing. You see the answer in ASL.

## What it is not

- It does not replace an interpreter. The first letter helps you ask for one.
- It is not for emergencies, medical decisions, the police, courts or loans. The app looks for those topics in pasted forms and in answers, and stops when it finds one. It looks for words, so it can miss some.
- The avatar's signing is AI and can be wrong. The app never calls a line "verified" or "accurate". It says that you checked it.

## How it uses Sign-Speak

| Step | API |
| - | - |
| The avatar signs a question | `POST /sign/generations`, rendered once and kept, so questions play at once |
| You sign | Realtime (WebRTC): `iris.5.view` for the final text, `iris.5.glimpse` for the live preview |
| It starts and stops by itself | Sign Activity Detection events, with a pause long enough to think. `preroll_frames` keeps the first sign |
| You answer before the question is over | The avatar stops and watches, as a person would |
| The English is signed back | Realtime `slg.render`, with `discourse_management: false`, so no words are dropped |
| You sign YES or NO | The same live call |
| A second opinion | `POST /sign/translations` with `iris.5.gaze` and the question as the `hint` |
| All lines are busy, or the line drops | The recorded clip goes to `/sign/translations` instead. Nothing you signed is lost |
| You fix a word | `POST /feedback` with the correction, only if you agreed to share it |

`discourse_management` is on by default and may shorten long text to keep up with speech. Here it is off, because a sign-back that skips words would hide exactly the mistakes it is meant to show.

## Privacy

- Your live video goes from your browser to Sign-Speak, and so do the words that the avatar signs. Their terms let them keep both. You agree to those terms before anything is sent, also when you type and when you only watch the sample signer. An office agrees before it replies, because the avatar signs its words.
- For the second reading, a copy of each clip passes through this site's server on its way to Sign-Speak. The server does not save it, and asks Sign-Speak to delete the file as soon as it was read.
- Your own clips stay in the browser tab and are gone when you close it. The words of your letter stay in your browser.
- If you add a reply link, the server keeps the subject, your name and the replies for 30 days.
- To limit how often one visitor can use the demo, the server counts visits for a day under a scrambled form of the internet address.
- The browser never holds a key. The server places each call, and hangs it up after 10 minutes at most.

## How it is built

A Cloudflare Worker (`src/`) with one small SQLite Durable Object that keeps the counts, the open calls and the reply letters. The pages (`public/`) are plain HTML, CSS and JavaScript, with no framework and nothing loaded from other sites.

- `public/lib/signcall.js`: the live call. It knows which result belongs to which question, and when a sign-back was really finished.
- `public/lib/check.js`: finds dates, times, numbers and names, compares two readings, and decides what counts as a yes.
- `public/lib/letters.js`: the letters.

## Run it

You need Node 22 and a Sign-Speak API key.

```bash
cp .env.example .env      # add your key
npm install
npm run clips             # renders the prepared avatar clips once
npm run dev               # http://localhost:5210
npm test
```

`http://localhost:5210/?dev=mock` shows the whole flow with made-up readings and no key. It works only on localhost and is not part of the deployed site.

## How it was tested

- `npm test`: the letter rules, what counts as a yes, when two readings agree, the server's limits and privacy, and the live call client against a simulated server (late results, waiting room, lost lines, avatars that stop halfway).
- `npm run e2e` (needs Playwright): whole letters in Chrome with a pretend camera, and the call client over real WebRTC in Chrome and in Safari's engine.
- `npm run roundtrip`: English to avatar signing to IRIS 5 and back to English, for every sample sentence and all four models. This tests the software path without filming anyone. It is not a test with Deaf signers.

**Not tested yet:** Deaf signers have not used this. It was made by a hearing designer who does not sign, with an AI coding assistant, from published research and Sign-Speak's documentation. If you use ASL, your corrections are the most useful thing this project can get.

## License

MIT. Fonts: Public Sans and Courier Prime, both under the SIL Open Font License.
