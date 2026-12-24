// What the call can look at: the signer's own camera, or a sample signer.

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

  async play(/** @type {string} */ url) {
    this.video.src = url;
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

/** Keeps the signer's own clip of one answer. It stays in this browser tab. */
export class Clip {
  constructor(/** @type {MediaStream} */ stream) {
    const type = ['video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    this.recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 1_200_000 });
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
