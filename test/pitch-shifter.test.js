import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PitchShifter } from '../src/audio/dsp/pitch-shifter.js';
import {
  SR, sine, harmonicTone, whiteNoise, runBlocks, dominantFrequency,
  harmonicEnvelopePeak, correlation, peak,
} from './helpers.js';

const START = Math.round(0.25 * SR);

test('ratio 2 moves a 220 Hz sine to ~440 Hz', () => {
  const ps = new PitchShifter({ sampleRate: SR });
  ps.pitchRatio = 2;
  const out = runBlocks(ps, sine(220, 0.6));
  const f = dominantFrequency(out, START);
  assert.ok(f > 430 && f < 450, `got ${f.toFixed(1)} Hz`);
});

test('ratio 0.5 moves 400 Hz to ~200 Hz', () => {
  const ps = new PitchShifter({ sampleRate: SR });
  ps.pitchRatio = 0.5;
  const out = runBlocks(ps, sine(400, 0.6));
  const f = dominantFrequency(out, START);
  assert.ok(f > 195 && f < 205, `got ${f.toFixed(1)} Hz`);
});

const vowel = (f) => 0.05 + Math.exp(-(((f - 800) / 400) ** 2));

test('formant 1.25 moves the envelope peak of a synthetic vowel up ~25% while keeping f0', () => {
  const input = harmonicTone(150, 0.6, vowel);
  const inPeak = harmonicEnvelopePeak(input, 150, START);
  assert.ok(Math.abs(inPeak - 800) < 30, `input peak ${inPeak}`);

  const ps = new PitchShifter({ sampleRate: SR });
  ps.formantRatio = 1.25;
  const out = runBlocks(ps, input);
  const outPeak = harmonicEnvelopePeak(out, 150, START);
  assert.ok(outPeak > 950 && outPeak < 1050, `output envelope peak ${outPeak.toFixed(0)} Hz`);
  const f0 = dominantFrequency(out, START);
  // o harmônico dominante muda com o envelope; f0 = espaçamento entre harmônicos
  assert.ok(Math.abs(f0 / 150 - Math.round(f0 / 150)) < 0.04, `harmonics stay on 150 Hz grid (${f0})`);
});

test('pitch shift with formant 1 keeps the envelope peak (formant preservation)', () => {
  const input = harmonicTone(150, 0.6, vowel);
  const ps = new PitchShifter({ sampleRate: SR });
  ps.pitchRatio = 1.5;
  const out = runBlocks(ps, input);
  const outPeak = harmonicEnvelopePeak(out, 225, START);
  assert.ok(outPeak > 700 && outPeak < 900, `envelope peak ${outPeak.toFixed(0)} Hz`);
});

test('ratio 1 / formant 1 is near-identity after latency', () => {
  const input = harmonicTone(180, 0.6, vowel);
  const ps = new PitchShifter({ sampleRate: SR });
  const out = runBlocks(ps, input);
  const delayed = new Float32Array(out.length);
  for (let i = ps.latency; i < out.length; i++) delayed[i - ps.latency] = out[i];
  const c = correlation(input, delayed, START, 8192);
  assert.ok(c > 0.99, `correlation ${c.toFixed(4)}`);
});

test('silence in -> zeros out, no NaN', () => {
  const ps = new PitchShifter({ sampleRate: SR });
  ps.pitchRatio = 1.7;
  ps.formantRatio = 0.8;
  const out = runBlocks(ps, new Float32Array(SR / 2));
  for (const v of out) assert.ok(Number.isFinite(v) && Math.abs(v) < 1e-6);
});

test('full-scale white noise in -> finite output, peak < 4', () => {
  for (const [ratio, formant] of [[0.5, 0.75], [2.2, 1.5], [1, 1.17]]) {
    const ps = new PitchShifter({ sampleRate: SR });
    ps.pitchRatio = ratio;
    ps.formantRatio = formant;
    const out = runBlocks(ps, whiteNoise(0.5, 1));
    for (const v of out) assert.ok(Number.isFinite(v));
    assert.ok(peak(out) < 4, `peak ${peak(out)} for ratio ${ratio}`);
  }
});

test('formantFollow skips the envelope (plain shift moves formants with pitch)', () => {
  const input = harmonicTone(150, 0.6, vowel);
  const ps = new PitchShifter({ sampleRate: SR });
  ps.pitchRatio = 1.5;
  ps.formantFollow = true;
  const out = runBlocks(ps, input);
  const outPeak = harmonicEnvelopePeak(out, 225, START);
  assert.ok(outPeak > 1100 && outPeak < 1300, `envelope peak ${outPeak.toFixed(0)} Hz`);
});

test('keeps loudness within ±2 dB for voice-like input across ratios 0.5..2.2', async () => {
  const { sawtooth, rms } = await import('./helpers.js');
  const input = harmonicTone(130, 0.6, vowel);
  const saw = sawtooth(130, 0.6);
  for (const x of [input, saw]) {
    for (const ratio of [0.5, 0.67, 0.84, 1.19, 1.5, 2, 2.2]) {
      const ps = new PitchShifter({ sampleRate: SR });
      ps.pitchRatio = ratio;
      const y = runBlocks(ps, x);
      const db = 20 * Math.log10(rms(y, 12000, 28000) / rms(x, 12000, 28000));
      assert.ok(Math.abs(db) <= 2, `ratio ${ratio}: ${db.toFixed(1)} dB`);
    }
  }
});

/** Correlação normalizada do sinal com ele mesmo atrasado de `lag` amostras. */
function autocorrelation(x, lag, start) {
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = start; i + lag < x.length; i++) {
    xy += x[i] * x[i + lag];
    xx += x[i] * x[i];
    yy += x[i + lag] * x[i + lag];
  }
  return xy / Math.sqrt(xx * yy);
}

test('a deep 80 Hz male voice shifted up x2.8 comes out clean and periodic at the new pitch', () => {
  const maleVowel = (f) => 0.05 + Math.exp(-(((f - 500) / 250) ** 2)) + 0.6 * Math.exp(-(((f - 1500) / 300) ** 2));
  const ps = new PitchShifter({ sampleRate: SR });
  ps.pitchRatio = 2.8;
  ps.formantRatio = 1.25;
  const out = runBlocks(ps, harmonicTone(80, 1.0, maleVowel));
  const start = Math.round(0.3 * SR);
  const atNewPeriod = autocorrelation(out, Math.round(SR / 224), start);
  assert.ok(atNewPeriod > 0.8, `periodicity at 224 Hz: ${atNewPeriod.toFixed(2)}`);
});
