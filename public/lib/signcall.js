// One live call to Sign-Speak: the camera goes up, IRIS 5 text and the signing
// avatar come back. This site's server places the call and can hang it up, so
// the browser never holds a key or a secret.
// Docs: https://docs.sign-speak.com/guides/realtime

/** From another continent this took up to 16 seconds. */
const CONNECT_MS = 30_000;
/** The slowest model needs about 3 seconds after the last sign. */
const FINAL_MS = 12_000;
/** How long the avatar may take to start, or to go on with the next sentence. */
const NEXT_MS = 12_000;
/** How long to look for one more sentence when the text seems to be over. */
const LAST_MS = 1_500;
/** The same, but some of the letters never came. We may have counted the sentences wrong, so it takes more patience. */
const LATE_MS = 5_000;
const letters = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** What follows one of these is a name or a number, even if it looks like "He" or "Will". */
const TITLE = /\b(?:Dr|Mrs?|Ms|Prof|Mt|Apt|Bldg|Rm|Ste|ext|approx)\.$/i;
/** These may also be the last word of a sentence. */
const SHORTENED = /\b(?:[ap]\.m|St|Ave|Blvd|Rd|Jr|Sr|etc|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec|Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun|\p{L})\.$/iu;
const STARTS = /^["'“‘(]*(?:The|An?|It|I|We|He|She|They|You|My|Our|His|Her|Their|Your|This|That|These|There|Here|Please|Is|Are|Was|Do|Does|Did|Can|Could|Will|Would|Have|Has|If|When|Then|And|But|So|What|Who|Where|How|Why|No|Yes|Not|Thank|Someone|On|In|At|For|From|To|After|Before)\b/;
/** The sentences there are to sign. "Dr. Lee" and "2 p.m. on Monday" are not two, "at 2 p.m. It is" is. */
function split(/** @type {string} */ text) {
  const parts = text.trim().split(/(?<=[.!?]["'”’)]*)\s+(?=["'“‘(]*[\p{L}\p{N}])/u);
  /** @type {string[]} */
  const out = [];
  parts.forEach((p, i) => {
    if (i === 0 || (!TITLE.test(parts[i - 1]) && (!SHORTENED.test(parts[i - 1]) || STARTS.test(p)))) out.push(p);
    else out[out.length - 1] += ` ${p}`;
  });
  return out;
}
export const sentences = (/** @type {string} */ text) => split(text).length;

/** @typedef {{ event: string, want: string, sentences: number, got: string, done: number, items: Map<string, string>, timer: number, tell: (sentence: string) => void, over: (ok: boolean) => void }} Render */
/** @typedef {{ tag: string, event: string, end?: string, stopped: boolean, skipped?: boolean, item: string, timer: number }} Read */
const NOTHING = { text: '', model: '', confidence: null, segments: [], item: '' };

/**
 * Events: status, avatar, activity, interim, final, problem, usage, log
 * status detail: { state: 'connecting' | 'waiting' | 'live' | 'closed', place?: number | null, reason?: string }
 */
export class SignCall extends EventTarget {
  /** @type {RTCPeerConnection | null} */ #pc = null;
  /** @type {RTCDataChannel | null} */ #channel = null;
  /** @type {RTCRtpSender | null} */ #sender = null;
  /** Our own server's address for this call. */
  #url = '';
  #placed = false;
  #closed = false;
  /** @type {Read | null} */ #read = null;
  /** @type {{ tag: string, since: number, stop?: boolean } | null} */ #next = null;
  /** Results we gave up on, which may still arrive. */
  #overdue = 0;
  /** @type {Render | null} */ #render = null;
  /** How often each sentence was sent on this call. @type {Map<string, number>} */ #sent = new Map();
  /** Cancels that Sign-Speak has not confirmed yet. */
  #canceling = 0;
  state = 'idle';
  id = '';
  since = 0;

  /** @param {() => Promise<{ call: string, ice_servers?: RTCIceServer[] }>} ticket asks our server for a call */
  constructor(ticket) {
    super();
    this.ticket = ticket;
  }

  #emit(/** @type {string} */ name, /** @type {any} */ detail) {
    this.dispatchEvent(new CustomEvent(name, { detail }));
  }

  #status(/** @type {string} */ state, more = {}) {
    this.state = state;
    this.#emit('status', { state, ...more });
  }

  /** Resolves once the session is admitted and signing can be read. */
  async open(/** @type {MediaStreamTrack} */ track) {
    this.#status('connecting');
    const grant = await this.ticket();
    if (this.#closed) throw new Error('hung_up');
    this.#url = `/api/call/${grant.call}`;
    const pc = (this.#pc = new RTCPeerConnection({ iceServers: grant.ice_servers ?? [] }));
    const channel = (this.#channel = pc.createDataChannel('sign-speak-events'));

    // Sign-Speak reads the first media section as audio and the second as video.
    pc.addTransceiver('audio');
    this.#sender = pc.addTransceiver(track, { direction: 'sendrecv', streams: [new MediaStream([track])] }).sender;
    pc.addEventListener('track', (e) => {
      if (e.track.kind === 'video') this.#emit('avatar', e.streams[0] ?? new MediaStream([e.track]));
    });

    const admitted = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), CONNECT_MS);
      this.addEventListener('status', (/** @type {any} */ e) => {
        const { state, reason } = e.detail;
        if (state === 'waiting') clearTimeout(timer); // a queue is not a failure
        if (state === 'live') { clearTimeout(timer); resolve(undefined); }
        if (state === 'closed') { clearTimeout(timer); reject(new Error(reason ?? 'closed')); }
      });
    });
    admitted.catch(() => {});

    channel.addEventListener('message', (e) => this.#receive(JSON.parse(e.data)));
    channel.addEventListener('close', () => this.close('network'));
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed') this.close('network');
    });

    /** @type {(RTCIceCandidate | null)[]} */
    const pending = [];
    pc.addEventListener('icecandidate', ({ candidate }) => {
      pending.push(candidate);
      this.#trickle(pending);
    });

    // Whatever goes wrong from here on, the call may already exist at Sign-Speak, so it has to be hung up.
    try {
      await pc.setLocalDescription(await pc.createOffer());
      const res = await fetch(this.#url, { method: 'POST', headers: { 'Content-Type': 'application/sdp' }, body: pc.localDescription?.sdp });
      if (res.status !== 201) {
        const problem = await res.json().catch(() => null);
        this.close(problem?.error?.code ?? `http_${res.status}`);
        throw new Error(problem?.error?.message ?? `The call was refused (${res.status}).`);
      }
      if (this.#closed) throw new Error('hung_up');
      this.#placed = true;
      await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
      this.#trickle(pending);
      await admitted;
    } catch (e) {
      this.close('not_connected');
      throw e;
    }
  }

  /** Sends the network candidates found so far as an SDP fragment (RFC 8840). */
  #trickle(/** @type {(RTCIceCandidate | null)[]} */ pending) {
    const pc = this.#pc;
    if (!pending.length || !pc || !this.#placed || this.#closed) return;
    /** @type {Map<string, string[]>} */
    const byMid = new Map();
    let done = false;
    for (const c of pending.splice(0)) {
      if (!c?.candidate) { done = true; continue; }
      const mid = c.sdpMid ?? '0';
      if (!byMid.has(mid)) byMid.set(mid, []);
      byMid.get(mid)?.push(`a=${c.candidate}`);
    }
    const lines = [];
    for (const [mid, candidates] of byMid) {
      const kind = pc.getTransceivers().find((t) => t.mid === mid)?.receiver.track.kind ?? 'audio';
      lines.push(`m=${kind} 9 UDP/TLS/RTP/SAVPF 0`, `a=mid:${mid}`, ...candidates);
    }
    if (done) lines.push('a=end-of-candidates');
    fetch(this.#url, { method: 'PATCH', headers: { 'Content-Type': 'application/trickle-ice-sdpfrag' }, body: `${lines.join('\r\n')}\r\n` }).catch(() => {});
  }

  /** Returns the id of the event, or '' if there is no open channel. */
  #send(/** @type {Record<string, unknown>} */ event) {
    if (this.#channel?.readyState !== 'open') return '';
    const event_id = crypto.randomUUID();
    this.#channel.send(JSON.stringify({ event_id, ...event }));
    this.#emit('log', { way: 'sent', event: { event_id, ...event } });
    return event_id;
  }

  #receive(/** @type {any} */ event) {
    this.#emit('log', { way: 'got', event });
    const text = String(event.text ?? '');
    switch (event.type) {
      case 'session.created': this.id = event.session?.id ?? ''; break;
      case 'session.waiting': this.#status('waiting', { place: event.queue_position ?? null }); break;
      case 'session.admitted':
        this.id = event.session?.id ?? this.id;
        this.since = performance.now();
        this.#status('live');
        break;
      case 'sign_activity_detection.activity':
      case 'hotsign.activity':
        this.#emit('activity', { signing: event.state === 'signing' });
        break;
      case 'slr.transcript.delta':
        if (this.#read && !this.#read.stopped) {
          this.#read.item = event.item_id;
          this.#emit('interim', { text });
        }
        break;
      case 'slr.transcript.done':
        if (this.#late(event)) break;
        this.#finish({ text, model: event.model, confidence: event.confidence ?? null, segments: event.segments ?? [], item: event.item_id });
        break;
      case 'slg.render.started': {
        const r = this.#render;
        if (!r || !this.#ours(r, event)) break;
        r.items.set(event.item_id, text);
        r.tell(text);
        this.#patience(r, 8_000 + text.length * 250);
        break;
      }
      case 'slg.render.done': {
        const r = this.#render;
        if (!r?.items.has(event.item_id)) break;
        r.got += letters(r.items.get(event.item_id) ?? '');
        r.done += 1;
        r.items.delete(event.item_id);
        // Long text is signed one sentence at a time, so "done" can mean "more to come".
        if (event.status === 'canceled') r.over(false);
        else if (!r.items.size && r.got === r.want) r.over(true);
        else if (!r.items.size && (r.got.length >= r.want.length * 0.95 || r.done >= r.sentences)) {
          // The avatar may write a number another way, so this is probably the end. A last short sentence would start right away.
          clearTimeout(r.timer);
          r.timer = window.setTimeout(() => r.over(true), r.got.length >= r.want.length * 0.95 ? LAST_MS : LATE_MS);
        } else this.#patience(r, NEXT_MS);
        break;
      }
      case 'slg.canceled': this.#canceling = Math.max(0, this.#canceling - 1); break;
      case 'usage.update': this.#emit('usage', event.usage); break;
      case 'error':
        if (event.fatal) this.close(event.error?.code ?? 'error');
        else if (event.error?.param === 'preroll_frames' && this.#read) this.#read.event = this.#send({ type: 'slr.start' }); // too far back: read from now
        else this.#trouble(event);
        break;
      case 'session.ended': this.close(`ended: ${event.reason ?? 'unknown'}`); break;
    }
  }

  /** Swaps what the call sees, without a new call. Used when a camera had to be opened again. */
  async look(/** @type {MediaStreamTrack} */ track) {
    await this.#sender?.replaceTrack(track);
  }

  /* ---------- reading signing ---------- */

  /**
   * Starts reading. The tag comes back with the result, so a late result can
   * never be taken for the answer to another question.
   * The preroll keeps the first sign when we react to movement.
   */
  read(/** @type {string} */ tag, preroll = 0) {
    if (this.state !== 'live') return false;
    if (this.#read) {
      // The last result is still on its way. Start as soon as it lands.
      if (this.#read.stopped) this.#next = { tag, since: performance.now() - (preroll * 1000) / 30 };
      return this.#read.stopped;
    }
    this.#read = { tag, event: '', stopped: false, item: '', timer: 0 };
    this.#read.event = this.#send({ type: 'slr.start', ...(preroll ? { preroll_frames: preroll } : {}) });
    return Boolean(this.#read.event);
  }

  /** Stops reading. The final text arrives as a `final` event. */
  stop() {
    if (this.#next) { this.#next.stop = true; return true; }
    if (!this.#read || this.#read.stopped) return false;
    this.#read.stopped = true;
    this.#read.timer = window.setTimeout(() => {
      if (!this.#read?.skipped) this.#overdue += 1;
      this.#finish(NOTHING);
    }, FINAL_MS);
    this.#read.end = this.#send({ type: 'slr.stop' });
    return Boolean(this.#read.end);
  }

  /**
   * Results come in order. One that we gave up on must not pass for the next
   * answer: a slow YES would become the reply to another question. If the one
   * we gave up on never comes at all, this costs one result, not every later one.
   */
  #late(/** @type {any} */ { item_id: item, client_event_id: by }) {
    const r = this.#read;
    if (r?.item && r.item === item) return false;
    if (r && by) {
      const mine = by === r.event || by === r.end;
      if (!mine && this.#overdue) this.#overdue -= 1;
      return !mine;
    }
    if (!this.#overdue) return !r;
    this.#overdue -= 1;
    if (r?.stopped) r.skipped = true;
    return true;
  }

  /** An error that leaves the call open. If it is about a reading, that reading is over now, not in twelve seconds. */
  #trouble(/** @type {any} */ { error, client_event_id: by }) {
    const r = this.#read;
    const mine = r && (by ? by === r.event || by === r.end : r.stopped);
    if (mine && r.stopped) return this.#finish(NOTHING);
    if (mine) this.#read = null;
    this.#emit('problem', error ?? {});
  }

  #finish(/** @type {Record<string, unknown>} */ result) {
    const { tag = '', timer = 0 } = this.#read ?? {};
    clearTimeout(timer);
    this.#read = null;
    this.#emit('final', { ...result, tag });
    const next = this.#next;
    this.#next = null;
    if (!next || this.#closed) return;
    const missed = Math.round(((performance.now() - next.since) / 1000) * 30);
    this.read(next.tag, Math.min(60, missed));
    if (next.stop) this.stop();
  }

  get reading() { return Boolean(this.#next ?? (this.#read && !this.#read.stopped)); }

  /* ---------- the avatar ---------- */

  /**
   * What is sent to the avatar: the same words, in a form that it signs as a whole.
   * It ends a sentence at every period, so "Dr. Lee" and "2 p.m." go without theirs.
   * On one call it also silently skips a sentence that it has signed before,
   * and "Watch again" would show nothing. One more space between two words
   * makes it sign the same words again.
   */
  #afresh(/** @type {string} */ text) {
    return split(text).map((whole) => {
      const s = whole.replace(/([ap])\. ?m\b\.?(?=$|(.)?)/gi, (_, half, next = '') => `${half}m${next ? '' : '.'}`).replace(/\.(?=\s)/g, '');
      const n = this.#sent.get(letters(s)) ?? 0;
      this.#sent.set(letters(s), n + 1);
      return !n ? s : s.includes(' ') ? s.replace(' ', ' '.repeat(n + 1)) : s.replace(/([.!?]?)$/, `${' '.repeat(n)}$1`);
    }).join(' ');
  }

  /**
   * Asks the avatar to sign. Resolves true once the whole text was signed.
   * `tell` hears each sentence at the moment the avatar starts it.
   */
  sign(/** @type {string} */ text, /** @type {(sentence: string) => void} */ tell = () => {}) {
    this.hush();
    return /** @type {Promise<boolean>} */ (new Promise((resolve) => {
      if (this.state !== 'live') return resolve(false);
      /** @type {Render} */
      const r = {
        event: '', want: letters(text), sentences: sentences(text), got: '', done: 0, items: new Map(), timer: 0, tell,
        over: (ok) => { clearTimeout(r.timer); if (this.#render === r) this.#render = null; resolve(ok); },
      };
      this.#render = r;
      this.#patience(r, NEXT_MS);
      r.event = this.#send({ type: 'slg.render', text: this.#afresh(text.slice(0, 10_000)) });
      if (!r.event) r.over(false);
    }));
  }

  /** If the avatar stops halfway, the text was not seen, and the rest must not turn up later. */
  #patience(/** @type {Render} */ r, /** @type {number} */ ms) {
    clearTimeout(r.timer);
    r.timer = window.setTimeout(() => this.hush(), ms);
  }

  /** A sentence of a canceled text can still start late. That one is not ours. */
  #ours(/** @type {Render} */ r, /** @type {any} */ event) {
    if (event.client_event_id) return event.client_event_id === r.event;
    return !this.#canceling || r.want.includes(letters(event.text ?? ''));
  }

  hush() {
    if (!this.#render) return;
    this.#render.over(false);
    if (this.#send({ type: 'slg.cancel' })) this.#canceling += 1;
  }

  /** `bye` is our own choice. Any other reason means the call was lost. */
  close(reason = 'bye') {
    if (this.#closed) return;
    this.#closed = true;
    this.#render?.over(false);
    clearTimeout(this.#read?.timer);
    if (this.#url) fetch(this.#url, { method: 'DELETE', keepalive: true }).catch(() => {});
    this.#pc?.close();
    this.#status('closed', { reason });
  }
}
