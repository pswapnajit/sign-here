// What the call can look at: the signer's own camera, or a sample signer.

/** A dark picture for people who type, so that the avatar can still sign to them. */
export function blankStream() {
  const canvas = Object.assign(document.createElement('canvas'), { width: 320, height: 240 });
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d'));
  const stream = canvas.captureStream(2);
  const [track] = stream.getVideoTracks();
  let n = 0;
  // A canvas only sends a frame when something on it changes.
  const timer = setInterval(() => {
    if (track.readyState === 'ended') return clearInterval(timer);
    ctx.fillStyle = (n = 1 - n) ? '#101010' : '#111111';
    ctx.fillRect(0, 0, 320, 240);
  }, 500);
  return stream;
}

/** 640x480 is what Sign-Speak recommends: faster reading, the same accuracy. */
export async function openCamera() {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 }, facingMode: 'user' },
  });
}

/**
 * Plays labelled sample clips as if they were a camera. The clips are signed by
 * Sign-Speak's own avatar, so nobody's video is used without their consent.
 * Everything after this point is the same live path a person uses.
 */
export class SampleSigner {
  constructor(/** @type {string} */ idle) {
    this.video = Object.assign(document.createElement('video'), { muted: true, playsInline: true, preload: 'auto', crossOrigin: 'anonymous' });
    this.canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 480 });
    this.ctx = /** @type {CanvasRenderingContext2D} */ (this.canvas.getContext('2d'));
    this.stream = this.canvas.captureStream(30);
    this.idle = idle;
    this.timer = 0;
    this.#paint();
  }

  /** Shows the first frame of a clip while nothing is being signed. */
  async rest() {
    if (!this.video.src) {
      this.video.src = this.idle;
      await new Promise((r) => this.video.addEventListener('loadeddata', r, { once: true }));
    }
  }

  async play(/** @type {string} */ url, speed = 1) {
    this.video.src = url;
    this.video.playbackRate = speed;
    await this.video.play();
    await new Promise((resolve, reject) => {
      this.video.addEventListener('ended', resolve, { once: true });
      this.video.addEventListener('error', reject, { once: true });
    });
  }

  #paint = () => {
    const { videoWidth: w, videoHeight: h } = this.video;
    if (w && h) {
      const scale = Math.max(640 / w, 480 / h);
      this.ctx.drawImage(this.video, (640 - w * scale) / 2, (480 - h * scale) / 2, w * scale, h * scale);
    }
    this.timer = requestAnimationFrame(this.#paint);
  };

  stop() {
    cancelAnimationFrame(this.timer);
    this.video.pause();
    this.stream.getTracks().forEach((t) => t.stop());
  }
}

const TYPES = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

/** Records one stretch of video in memory. */
export class Clip {
  constructor(/** @type {MediaStream} */ stream, types = TYPES, bits = 1_200_000) {
    const type = types.find((t) => MediaRecorder.isTypeSupported(t));
    this.stream = stream;
    this.recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bits });
    this.at = performance.now();
    /** @type {Blob[]} */
    this.parts = [];
    this.recorder.addEventListener('dataavailable', (e) => e.data.size && this.parts.push(e.data));
    this.recorder.start(500);
  }

  /** @returns {Promise<Blob>} */
  async done() {
    if (this.recorder.state !== 'inactive') {
      const stopped = new Promise((r) => this.recorder.addEventListener('stop', r, { once: true }));
      this.recorder.stop();
      await stopped;
    }
    return new Blob(this.parts, { type: this.recorder.mimeType.split(';')[0] || 'video/webm' });
  }
}

/** The avatar's own video. WebM first, because the size of a live picture can change on the way. */
export const filmAvatar = (/** @type {MediaStream} */ stream) => new Clip(stream, ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'], 2_500_000);

const ROLL_MS = 8_000;
const OVERLAP_MS = 2_500;

/**
 * Keeps the signer's own clip of one answer. People think before they sign, so
 * the recording starts over every few seconds until the signing begins. Two
 * recordings overlap for a moment, so the first sign is never cut off.
 */
export class Tape {
  /** @type {Clip[]} */ #clips = [];
  #timer = 0;
  #rolled = false;

  /** `quiet` says that nobody was signing when this began, so it cannot miss the first sign. */
  constructor(/** @type {MediaStream} */ stream, quiet = false) {
    this.stream = stream;
    this.quiet = quiet;
    this.#roll();
  }

  #roll() {
    this.#clips.push(new Clip(this.stream));
    this.#timer = window.setTimeout(() => {
      while (this.#clips.length > 1) { this.#drop(this.#clips.shift()); this.#rolled = true; }
      this.#timer = window.setTimeout(() => this.#roll(), ROLL_MS);
    }, OVERLAP_MS);
  }

  #drop(/** @type {Clip | undefined} */ clip) { clip?.done().catch(() => {}); }

  /** Signing began at this moment. Keeps the recording that already covers it. */
  hold(/** @type {number} */ began) {
    clearTimeout(this.#timer);
    this.held = true;
    const covers = this.#clips.filter((c) => c.at <= began).pop() ?? this.#clips[0];
    for (const c of this.#clips) if (c !== covers) this.#drop(c);
    this.#clips = covers ? [covers] : [];
    this.from = covers ? Math.max(0, (began - covers.at) / 1000) : 0;
    this.whole = Boolean(covers && (covers.at <= began || (this.quiet && !this.#rolled)));
  }

  /** True once this belongs to one try at an answer. */
  held = false;
  /** Seconds into the clip where the signing begins. */
  from = 0;
  /** False if the signing began before the recording did. */
  whole = false;

  /** @returns {Promise<Blob | null>} */
  async done() {
    clearTimeout(this.#timer);
    const clip = this.#clips.pop();
    this.#clips.forEach((c) => this.#drop(c));
    this.#clips = [];
    return clip ? clip.done() : null;
  }
}
