// One live call to Sign-Speak: the camera goes up, IRIS 5 text and the signing
// avatar come back. The browser only ever holds a one-use client secret.
// Docs: https://docs.sign-speak.com/guides/realtime

const API = 'https://api.sign-speak.com';
const CONNECT_MS = 15_000;

/**
 * Events: status, avatar, activity, interim, final, signback, usage, log
 * status detail: { state: 'connecting' | 'waiting' | 'live' | 'closed', place?: number | null, reason?: string }
 */
export class SignCall extends EventTarget {
  /** @type {RTCPeerConnection | null} */ #pc = null;
  /** @type {RTCDataChannel | null} */ #channel = null;
  /** @type {RTCRtpSender | null} */ #sender = null;
  /** @type {URL | null} */ #url = null;
  #secret = '';
  #closed = false;
  #reading = false;
  /** @type {Map<string, string>} avatar item id -> what we asked it to sign */ #signing = new Map();
  /** @type {string[]} */ #queue = [];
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
        this.#reading = false;
        this.#emit('final', {
          text: event.text ?? '', model: event.model, confidence: event.confidence ?? null,
          segments: event.segments ?? [], item: event.item_id,
        });
        break;
      case 'slg.render.started':
        this.#signing.set(event.item_id, event.text ?? '');
        this.#emit('signback', { phase: 'start', text: event.text ?? '' });
        break;
      case 'slg.render.done':
        this.#signing.delete(event.item_id);
        this.#queue.shift();
        if (!this.#signing.size) this.#emit('signback', { phase: 'done', status: event.status ?? 'completed' });
        break;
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

  /** Starts reading. The preroll keeps the first sign when we react to movement. */
  read(preroll = 0) {
    if (this.#reading || this.state !== 'live') return false;
    this.#reading = this.#send({ type: 'slr.start', ...(preroll ? { preroll_frames: preroll } : {}) });
    return this.#reading;
  }

  /** Stops reading. The final text arrives as a `final` event. */
  stop() {
    return this.#reading && this.#send({ type: 'slr.stop' });
  }

  get reading() { return this.#reading; }

  /** Asks the avatar to sign. Returns false when the call is not live. */
  sign(/** @type {string} */ text) {
    this.#queue.push(text);
    return this.#send({ type: 'slg.render', text: text.slice(0, 10_000) });
  }

  hush() {
    this.#signing.clear();
    this.#queue = [];
    return this.#send({ type: 'slg.cancel' });
  }

  close(reason = 'hung_up') {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#url) {
      fetch(this.#url, { method: 'DELETE', keepalive: true, headers: { Authorization: `Bearer ${this.#secret}` } }).catch(() => {});
    }
    this.#pc?.close();
    this.#status('closed', { reason });
  }
}
