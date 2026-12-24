// Layout work only: the same events as a live call, with made-up text.
// Served by tools/dev.mjs on localhost. It is not part of the deployed site.
const SAID = ['I have a biology class at the college', 'It is every Tuesday at 2 pm', 'Room 214 in the science building', 'I want an interpreter in person, not on video', 'Please book the same interpreter each week'];
let n = 0;
export class MockCall extends EventTarget {
  state = 'idle'; reading = false; #replying = false;
  constructor() { super(); globalThis.mockCall = this; }
  move(signing) { this.#emit('activity', { signing }); }
  #emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }
  #log(type, more) { this.#emit('log', { way: 'got', event: { type, ...more } }); }
  async open() {
    this.state = 'connecting'; this.#emit('status', { state: 'connecting' });
    await new Promise((r) => setTimeout(r, 900));
    const c = Object.assign(document.createElement('canvas'), { width: 968, height: 720 }); const x = c.getContext('2d');
    setInterval(() => { x.fillStyle = '#12324A'; x.fillRect(0, 0, 968, 720); x.fillStyle = '#fff'; x.font = '700 54px sans-serif'; x.textAlign = 'center'; x.fillText('mock avatar', 484, 340 + Math.sin(Date.now() / 300) * 18); }, 50);
    this.#emit('avatar', c.captureStream(20));
    this.state = 'live'; this.#emit('status', { state: 'live' }); this.#log('session.admitted', { session: { id: 'call_mock' } });
  }
  read(tag) {
    this.reading = true; this.tag = tag; this.#replying = tag.startsWith('reply');
    if (!this.#replying) { const words = SAID[n % SAID.length].split(' '); let i = 0; this.timer = setInterval(() => { i += 2; this.#emit('interim', { text: words.slice(0, i).join(' ') }); }, 320); }
    return true;
  }
  stop() {
    if (!this.reading) return false;
    clearInterval(this.timer); this.reading = false;
    const { tag } = this;
    const text = this.#replying ? (globalThis.mockReply ?? 'Yes.') : SAID[n++ % SAID.length];
    setTimeout(() => { this.#log('slr.transcript.done', { text, model: 'mock', confidence: 0.71 }); this.#emit('final', { text, tag, segments: [{ id: 'seg_mock1234' }] }); }, 700);
    return true;
  }
  sign(text) { this.hush(); this.#log('slg.render.started', { text }); return new Promise((r) => { this.over = r; this.t = setTimeout(() => r(true), 1600); }); }
  hush() { clearTimeout(this.t); this.over?.(false); }
  async look() {}
  close() { this.state = 'closed'; this.#emit('status', { state: 'closed', reason: 'hung_up' }); }
}
