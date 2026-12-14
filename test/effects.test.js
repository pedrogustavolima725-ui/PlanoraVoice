import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeDistortionCurve, makeImpulseResponse, makeClipperCurve } from '../src/audio/effects.js';
import { rms } from './helpers.js';

test('distortion curve is odd and bounded', () => {
  for (const amount of [0.5, 3, 10]) {
    const c = makeDistortionCurve(amount);
    assert.equal(c.length, 2048);
    for (let i = 0; i < c.length; i++) {
      assert.ok(Math.abs(c[i]) <= 1 + 1e-9);
      assert.ok(Math.abs(c[i] + c[c.length - 1 - i]) < 1e-6, `odd at ${i}`);
    }
    for (let i = 1; i < c.length; i++) assert.ok(c[i] >= c[i - 1], 'monotonic');
  }
});

test('impulse response is deterministic for the same seed and decays', () => {
  const a = makeImpulseResponse(48000, 1.5, 3, 'dark', 1);
  const b = makeImpulseResponse(48000, 1.5, 3, 'dark', 1);
  const c = makeImpulseResponse(48000, 1.5, 3, 'dark', 2);
  assert.equal(a.length, 72000);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  const tenth = Math.floor(a.length / 10);
  assert.ok(rms(a, a.length - tenth) < rms(a, 0, tenth) / 10);
});

test('clipper curve is identity below 0.9 and never exceeds 1', () => {
  const c = makeClipperCurve();
  const n = c.length;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    assert.ok(Math.abs(c[i]) <= 1);
    if (Math.abs(x) <= 0.9) assert.ok(Math.abs(c[i] - x) < 1e-3, `x=${x}`);
  }
});
