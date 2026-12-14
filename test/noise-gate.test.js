import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NoiseGate } from '../src/audio/dsp/noise-gate.js';
import { SR, sine, whiteNoise, rms } from './helpers.js';

function run(gate, signal, block = 128) {
  const out = Float32Array.from(signal);
  for (let i = 0; i + block <= out.length; i += block) gate.process(out.subarray(i, i + block));
  return out;
}

test('stays closed on -70 dB noise (output RMS < 1e-4)', () => {
  const gate = new NoiseGate({ sampleRate: SR });
  const out = run(gate, whiteNoise(0.5, 10 ** (-70 / 20)));
  assert.ok(rms(out) < 1e-4, `rms ${rms(out)}`);
  assert.equal(gate.isOpen, false);
});

test('opens on -20 dB tone (output ≈ input after attack)', () => {
  const gate = new NoiseGate({ sampleRate: SR });
  const input = sine(200, 0.3, 0.1);
  const out = run(gate, input);
  assert.equal(gate.isOpen, true);
  for (let i = Math.round(0.02 * SR); i < input.length - 128; i++) {
    assert.ok(Math.abs(out[i] - input[i]) < 1e-3, `sample ${i}`);
  }
});

test('holds then releases without clicks', () => {
  const gate = new NoiseGate({ sampleRate: SR });
  const tone = sine(200, 0.3, 0.5);
  const input = new Float32Array(tone.length + SR);
  input.set(tone);
  const out = run(gate, input);
  let maxStep = 0;
  for (let i = 1; i < out.length; i++) maxStep = Math.max(maxStep, Math.abs(out[i] - out[i - 1]));
  assert.ok(maxStep < 0.05, `max step ${maxStep}`);
  assert.equal(gate.isOpen, false);
  assert.ok(rms(out, tone.length + Math.round(0.6 * SR)) < 1e-6);
});
