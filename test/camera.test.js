// The recorder that is already running before the first sign.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';

globalThis.window = globalThis;
const made = [];
globalThis.MediaRecorder = class extends EventTarget {
  static isTypeSupported = () => true;
  state = 'recording';
  mimeType = 'video/mp4';
  constructor() { super(); made.push(this); }
  start() {}
  stop() { this.state = 'inactive'; this.dispatchEvent(new Event('stop')); }
};
const { Tape } = await import('../public/lib/camera.js');
const running = () => made.filter((r) => r.state === 'recording').length;

test('the recording that is kept covers the first sign, however long somebody thinks', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  let now = 1000;
  const clock = mock.method(performance, 'now', () => now);
  for (const think of [3_000, 9_000, 11_500, 26_000]) {
    made.length = 0;
    const tape = new Tape(/** @type {any} */ ({}));
    for (let t = 0; t < think; t += 100) { now += 100; mock.timers.tick(100); }
    assert.ok(running() <= 2);
    tape.hold(now - 2_300);
    assert.ok(tape.whole, `after ${think} ms`);
    assert.ok(tape.from >= 0 && tape.from < 11, `${tape.from}`);
    assert.equal(running(), 1);
    tape.done();
  }
  clock.mock.restore();
  mock.timers.reset();
});

test('whoever starts at once is covered too, if nobody was signing when the recording began', () => {
  for (const [quiet, whole] of [[true, true], [false, false]]) {
    const tape = new Tape(/** @type {any} */ ({}), quiet);
    tape.hold(performance.now() - 1_000); // looks back further than the recording goes
    assert.deepEqual([tape.whole, tape.held, tape.from], [whole, true, 0]);
    tape.done();
  }
});
