// Layout work and tools/e2e.mjs only: the same events as a live call, with made-up text.
// Served by tools/dev.mjs on localhost. It is not part of the deployed site.
const SAID = ['I have a biology class at the college', 'It is every Tuesday at 2 pm', 'Room 214 in the science building', 'I want an interpreter in person, not on video', 'Please book the same interpreter each week'];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let n = 0;
globalThis.mockCalls = [];

export class MockCall extends EventTarget {
  state = 'idle'; since = 0; reading = false; #replying = false; #over = null; #timer = 0; #closed = false;
  constructor(ticket) { super(); this.ticket = ticket; globalThis.mockCall = this; mockCalls.push(this); }

  /* what a test can do */
  move(signing) { this.#emit('activity', { signing }); }
  lose() { this.close('network'); }

  #emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }
  #log(type, more) { this.#emit('log', { way: 'got', event: { type, ...more } }); }
  async open() {
    this.state = 'connecting'; this.#emit('status', { state: 'connecting' });
    if (globalThis.mockTicket) await this.ticket().catch((e) => { this.close('refused'); throw e; });
    await wait(globalThis.mockSlow ?? 900);
    if (this.#closed) throw new Error('hung_up');
    if (globalThis.mockBusy) { this.state = 'waiting'; this.#emit('status', { state: 'waiting', place: 3 }); while (globalThis.mockBusy) await wait(100); }
    if (this.#closed) throw new Error('hung_up');
    const c = Object.assign(document.createElement('canvas'), { width: 968, height: 720 }); const x = c.getContext('2d');
    this.paint = setInterval(() => { x.fillStyle = '#12324A'; x.fillRect(0, 0, 968, 720); x.fillStyle = '#fff'; x.font = '700 54px sans-serif'; x.textAlign = 'center'; x.fillText('mock avatar', 484, 340 + Math.sin(Date.now() / 300) * 18); }, 50);
    this.#emit('avatar', c.captureStream(20));
    this.since = performance.now();
    this.state = 'live'; this.#emit('status', { state: 'live' }); this.#log('session.admitted', { session: { id: 'call_mock' } });
  }
  read(tag, preroll = 0) {
    if (this.state !== 'live') return false;
    this.reading = true; this.tag = tag; this.preroll = preroll; this.#replying = tag.startsWith('reply');
    if (!this.#replying) { const words = SAID[n % SAID.length].split(' '); let i = 0; this.words = setInterval(() => { i += 2; this.#emit('interim', { text: words.slice(0, i).join(' ') }); }, 320); }
    return true;
  }
  stop() {
    if (!this.reading) return false;
    clearInterval(this.words); this.reading = false;
    const { tag } = this;
    const text = this.#replying ? (globalThis.mockReply ?? 'Yes.') : (globalThis.mockSaid?.shift() ?? SAID[n++ % SAID.length]);
    if (!this.#replying) globalThis.mockLast = text;
    setTimeout(() => { if (this.#closed) return; this.#log('slr.transcript.done', { text, model: 'mock', confidence: 0.71 }); this.#emit('final', { text, tag, segments: [{ id: 'seg_mock1234' }] }); }, 700);
    return true;
  }
  sign(text, tell = () => {}) {
    this.hush();
    globalThis.mockSigned = [...(globalThis.mockSigned ?? []), text];
    const parts = text.match(/[^.!?]+[.!?]*/g) ?? [text];
    return new Promise((resolve) => {
      this.#over = (ok) => { clearTimeout(this.#timer); this.#over = null; resolve(ok); };
      const next = () => {
        const part = parts.shift();
        if (!part) return this.#over?.(true);
        this.#log('slg.render.started', { text: part.trim() }); tell(part.trim());
        this.#timer = setTimeout(next, globalThis.mockSign ?? 900);
      };
      next();
    });
  }
  hush() { this.#over?.(false); }
  async look(track) { this.track = track; }
  close(reason = 'bye') {
    if (this.#closed) return;
    this.#closed = true;
    clearInterval(this.paint); clearInterval(this.words);
    this.hush();
    this.state = 'closed'; this.#emit('status', { state: 'closed', reason });
  }
}
