import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchTracker } from '../src/audio/dsp/pitch-tracker.js';
import { SR, sine, sawtooth, whiteNoise } from './helpers.js';

function feed(tracker, signal, block = 128) {
  for (let i = 0; i + block <= signal.length; i += block) tracker.push(signal.subarray(i, i + block));
}

test('tracks a 150 Hz sawtooth within 2 Hz', () => {
  const t = new PitchTracker({ sampleRate: SR });
  feed(t, sawtooth(150, 0.5));
  assert.ok(Math.abs(t.lastHz - 150) < 2, `lastHz ${t.lastHz}`);
  assert.ok(Math.abs(t.medianHz - 150) < 2, `medianHz ${t.medianHz}`);
});

test('tracks 240 Hz sine within 3 Hz', () => {
  const t = new PitchTracker({ sampleRate: SR });
  feed(t, sine(240, 0.5));
  assert.ok(Math.abs(t.lastHz - 240) < 3, `lastHz ${t.lastHz}`);
});

test('median of 120 Hz then 200 Hz segments reflects the longer one', () => {
  const t = new PitchTracker({ sampleRate: SR });
  feed(t, sawtooth(120, 0.6));
  feed(t, sawtooth(200, 0.3));
  assert.ok(Math.abs(t.lastHz - 200) < 3, `lastHz ${t.lastHz}`);
  assert.ok(Math.abs(t.medianHz - 120) < 3, `medianHz ${t.medianHz}`);
});

test('noise at -70 dBFS returns lastHz 0', () => {
  const t = new PitchTracker({ sampleRate: SR });
  feed(t, whiteNoise(0.5, 10 ** (-70 / 20)));
  assert.equal(t.lastHz, 0);
  assert.equal(t.voicedCount, 0);
});

test('medianHz stays 0 until 20 voiced measurements', () => {
  const t = new PitchTracker({ sampleRate: SR });
  feed(t, sawtooth(150, 0.05));
  assert.ok(t.voicedCount < 20);
  assert.equal(t.medianHz, 0);
});
