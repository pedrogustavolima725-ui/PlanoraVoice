import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FFT } from '../src/audio/dsp/fft.js';

test('forward of a cosine at bin 5 puts n/2 in re[5] and re[n-5]', () => {
  const n = 64;
  const fft = new FFT(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
  fft.transform(re, im);
  assert.ok(Math.abs(re[5] - n / 2) < 1e-9);
  assert.ok(Math.abs(re[n - 5] - n / 2) < 1e-9);
  for (let k = 0; k < n; k++) {
    if (k === 5 || k === n - 5) continue;
    assert.ok(Math.hypot(re[k], im[k]) < 1e-9, `bin ${k} should be empty`);
  }
});

test('inverse(forward(x)) === x within 1e-9', () => {
  const n = 1024;
  const fft = new FFT(n);
  const x = Float64Array.from({ length: n }, () => Math.random() * 2 - 1);
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  fft.transform(re, im);
  fft.transform(re, im, true);
  for (let i = 0; i < n; i++) {
    assert.ok(Math.abs(re[i] - x[i]) < 1e-9);
    assert.ok(Math.abs(im[i]) < 1e-9);
  }
});

test('throws for n not power of 2', () => {
  assert.throws(() => new FFT(1000));
});
