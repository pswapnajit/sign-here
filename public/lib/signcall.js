// One live call to Sign-Speak: the camera goes up, IRIS 5 text and the signing
// avatar come back. The browser only ever holds a one-use client secret.
// Docs: https://docs.sign-speak.com/guides/realtime

const API = 'https://api.sign-speak.com';
const CONNECT_MS = 15_000;
/** The slowest model needs about 3 seconds after the last sign. */
const FINAL_MS = 12_000;
const letters = (/** @type {string} */ s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** @typedef {{ want: string, got: number, items: Map<string, string>, timer: number, over: (ok: boolean) => void }} Render */

/**
 * Events: status, avatar, activity, interim, final, problem, usage, log
 * status detail: { state: 'connecting' | 'waiting' | 'live' | 'closed', place?: number | null, reason?: string }
 */
export class SignCall extends EventTarget {
  /** @type {RTCPeerConnection | null} */ #pc = null;
  /** @type {RTCDataChannel | null} */ #channel = null;
  /** @type {RTCRtpSender | null} */ #sender = null;
  /** @type {URL | null} */ #url = null;
  #secret = '';
  #closed = false;
  /** @type {{ tag: string, stopped: boolean, timer?: number } | null} */ #read = null;
  /** @type {{ tag: string, since: number, stop?: boolean } | null} */ #next = null;
  /** @type {Render | null} */ #render = null;
  state = 'idle';
  id = '';

  /** @param {() => Promise<{ client_secret: { value: string }, ice_servers?: RTCIceServer[] }>} mint */
  constructor(mint) {
    super();
    this.mint = mint;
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
    const grant = await this.mint();
    this.#secret = grant.client_secret.value;
    const pc = (this.#pc = new RTCPeerConnection({ iceServers: grant.ice_servers ?? [] }));
    const channel = (this.#channel = pc.createDataChannel('sign-speak-events'));

    // The server reads the first media section as audio and the second as video.
    pc.addTransceiver('audio', { direction: 'recvonly' });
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
    pc.addEventListener('connectionstatechange', () => {
      if (pc.connectionState === 'failed') this.close('network');
    });

    /** @type {(RTCIceCandidate | null)[]} */
    const pending = [];
    pc.addEventListener('icecandidate', ({ candidate }) => {
      pending.push(candidate);
      if (this.#url) this.#trickle(pending);
    });

    await pc.setLocalDescription(await pc.createOffer());
    const res = await fetch(`${API}/v1/realtime/calls`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.#secret}`, 'Content-Type': 'application/sdp' },
      body: pc.localDescription?.sdp,
    });
    if (res.status !== 201) {
      const problem = await res.json().catch(() => null);
      this.close(problem?.error?.code ?? `http_${res.status}`);
      throw new Error(problem?.error?.message ?? `The call was refused (${res.status}).`);
    }
    this.#url = new URL(res.headers.get('Location') ?? '', API);
    await pc.setRemoteDescription({ type: 'answer', sdp: await res.text() });
    this.#trickle(pending);
    try {
      await admitted;
    } catch (e) {
      this.close('timeout');
      throw e;
    }
  }

  /** Sends the candidates found so far as an SDP fragment (RFC 8840). */
  #trickle(/** @type {(RTCIceCandidate | null)[]} */ pending) {
    const pc = this.#pc;
    if (!pending.length || !pc || !this.#url || this.#closed) return;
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
    fetch(this.#url, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${this.#secret}`, 'Content-Type': 'application/trickle-ice-sdpfrag' },
      body: `${lines.join('\r\n')}\r\n`,
    }).catch(() => {});
  }

  #send(/** @type {Record<string, unknown>} */ event) {
    if (this.#channel?.readyState !== 'open') return false;
    const full = { event_id: crypto.randomUUID(), ...event };
    this.#channel.send(JSON.stringify(full));
    this.#emit('log', { way: 'sent', event: full });
    return true;
  }

  #receive(/** @type {any} */ event) {
    this.#emit('log', { way: 'got', event });
    switch (event.type) {
      case 'session.created': this.id = event.session?.id ?? ''; break;
      case 'session.waiting': this.#status('waiting', { place: event.queue_position ?? null }); break;
      case 'session.admitted':
        this.id = event.session?.id ?? this.id;
        this.#status('live');
        break;
      case 'sign_activity_detection.activity':
      case 'hotsign.activity':
        this.#emit('activity', { signing: event.state === 'signing' });
        break;
      case 'slr.transcript.delta': this.#emit('interim', { text: event.text ?? '' }); break;
      case 'slr.transcript.done':
        this.#finish({
          text: event.text ?? '', model: event.model, confidence: event.confidence ?? null,
          segments: event.segments ?? [], item: event.item_id,
        });
        break;
      case 'slg.render.started': {
        const r = this.#render;
        // A sentence from a canceled text can still start late. It is not ours.
        if (!r || !r.want.includes(letters(event.text ?? ''))) break;
        clearTimeout(r.timer);
        r.items.set(event.item_id, event.text ?? '');
        r.timer = window.setTimeout(() => r.over(false), 8_000 + (event.text ?? '').length * 250);
        break;
      }
      case 'slg.render.done': {
        const r = this.#render;
        if (!r?.items.has(event.item_id)) break;
        r.got += letters(r.items.get(event.item_id) ?? '').length;
        r.items.delete(event.item_id);
        if (event.status === 'canceled') r.over(false);
        else if (!r.items.size) {
          // Long text is signed one sentence at a time, so "done" can mean "more to come".
          if (r.got >= r.want.length * 0.95) r.over(true);
          else { clearTimeout(r.timer); r.timer = window.setTimeout(() => r.over(true), 4_000); }
        }
        break;
      }
      case 'usage.update': this.#emit('usage', event.usage); break;
      case 'error':
        if (event.fatal) this.close(event.error?.code ?? 'error');
        else this.#emit('problem', event.error ?? {});
        break;
      case 'session.ended': this.close(event.reason ?? 'ended'); break;
    }
  }

  /** Swaps what the call sees, without a new call (camera to sample signer and back). */
  async look(/** @type {MediaStreamTrack} */ track) {
    await this.#sender?.replaceTrack(track);
  }

  /**
   * Starts reading. The tag comes back with the result, so a late result can
   * never be taken for the answer to another question.
   * The preroll keeps the first sign when we react to movement.
   */
  read(/** @type {string} */ tag, preroll = 0) {
    if (this.state !== 'live') return false;
    if (this.#read) {
      // The last result is still on its way. Start as soon as it lands.
      if (this.#read.stopped) this.#next = { tag, since: performance.now() };
      return this.#read.stopped;
    }
    this.#read = { tag, stopped: false };
    return this.#send({ type: 'slr.start', ...(preroll ? { preroll_frames: preroll } : {}) });
  }

  /** Stops reading. The final text arrives as a `final` event. */
  stop() {
    if (this.#next) { this.#next.stop = true; return true; }
    if (!this.#read || this.#read.stopped) return false;
    this.#read.stopped = true;
    this.#read.timer = window.setTimeout(() => this.#finish({ text: '', model: '', confidence: null, segments: [], item: '' }), FINAL_MS);
    return this.#send({ type: 'slr.stop' });
  }

  #finish(/** @type {Record<string, unknown>} */ result) {
    const { tag = '', timer = 0 } = this.#read ?? {};
    clearTimeout(timer);
    this.#read = null;
    this.#emit('final', { ...result, tag });
    const next = this.#next;
    this.#next = null;
    if (!next) return;
    const missed = Math.round(((performance.now() - next.since) / 1000) * 30);
    this.read(next.tag, Math.min(60, missed));
    if (next.stop) this.stop();
  }

  get reading() { return Boolean(this.#next ?? (this.#read && !this.#read.stopped)); }

  /** Asks the avatar to sign. Resolves true once the whole text was signed. */
  sign(/** @type {string} */ text) {
    this.#render?.over(false);
    return /** @type {Promise<boolean>} */ (new Promise((resolve) => {
      if (this.state !== 'live') return resolve(false);
      /** @type {Render} */
      const r = {
        want: letters(text), got: 0, items: new Map(), timer: window.setTimeout(() => r.over(false), 12_000),
        over: (ok) => { clearTimeout(r.timer); if (this.#render === r) this.#render = null; resolve(ok); },
      };
      this.#render = r;
      if (!this.#send({ type: 'slg.render', text: text.slice(0, 10_000) })) r.over(false);
    }));
  }

  hush() {
    if (!this.#render) return;
    this.#render.over(false);
    this.#send({ type: 'slg.cancel' });
  }

  close(reason = 'hung_up') {
    if (this.#closed) return;
    this.#closed = true;
    this.#render?.over(false);
    clearTimeout(this.#read?.timer);
    if (this.#url) {
      fetch(this.#url, { method: 'DELETE', keepalive: true, headers: { Authorization: `Bearer ${this.#secret}` } }).catch(() => {});
    }
    this.#pc?.close();
    this.#status('closed', { reason });
  }
}
