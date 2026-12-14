import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANDS, bandPowers, computeProfile, TimbreMatcher } from '../src/audio/dsp/timbre.js';
import { SR, sine, whiteNoise } from './helpers.js';

const N = 1024;
const FPB = SR / N;
const BINS = N / 2 + 1;

test('has 20 third-octave bands from 100 Hz to 8 kHz', () => {
  assert.equal(BANDS.length, 20);
  assert.equal(BANDS[0], 100);
  assert.equal(BANDS[19], 8000);
});

test('bandPowers puts a 1 kHz sine in band 1000', () => {
  const power = new Float32Array(BINS);
  power[Math.round(1000 / FPB)] = 1;
  const bp = bandPowers(power, FPB);
  const best = bp.indexOf(Math.max(...bp));
  assert.equal(BANDS[best], 1000);
});

test('bandPowers fills bands that contain no bin from the nearest bin', () => {
  const power = new Float32Array(BINS).fill(1);
  const bp = bandPowers(power, FPB);
  for (const v of bp) assert.ok(Math.abs(v - 1) < 1e-9);
});

test('computeProfile of white noise is roughly flat', () => {
  const { bands } = computeProfile(whiteNoise(3, 0.3), SR);
  assert.equal(bands.length, 20);
  BANDS.forEach((f, i) => {
    if (f >= 200 && f <= 6300) assert.ok(Math.abs(bands[i]) < 4, `band ${f}: ${bands[i]}`);
  });
  const mean = bands.reduce((a, b) => a + b, 0) / bands.length;
  assert.ok(Math.abs(mean) < 0.1);
});

test('computeProfile reports the median pitch of voiced input', () => {
  const { pitchHz } = computeProfile(sine(235, 2, 0.4), SR);
  assert.ok(Math.abs(pitchHz - 235) < 3, `pitch ${pitchHz}`);
});

function tilted(exponent) {
  const p = new Float32Array(BINS);
  for (let k = 0; k < BINS; k++) p[k] = (k + 1) ** exponent;
  return p;
}

function normalizedDb(power) {
  const db = Array.from(bandPowers(power, FPB), (v) => 10 * Math.log10(v));
  const mean = db.reduce((a, b) => a + b, 0) / db.length;
  return db.map((v) => v - mean);
}

test('matcher drives a tilted spectrum toward a flat target', () => {
  const target = new Array(20).fill(0);
  const m = new TimbreMatcher({ target, frequencyPerBin: FPB, bins: BINS });
  const power = tilted(-0.4);
  for (let i = 0; i < 1500; i++) m.update(power, true);
  const before = normalizedDb(power);
  const corr = m.correctionDb;
  const errBefore = before.reduce((a, v) => a + Math.abs(v), 0) / 20;
  const errAfter = before.reduce((a, v, i) => a + Math.abs(v + corr[i]), 0) / 20;
  assert.ok(errAfter < 0.5 * errBefore, `error ${errBefore.toFixed(2)} -> ${errAfter.toFixed(2)}`);

  const gains = new Float32Array(BINS);
  m.fillBinGains(gains);
  const k1k = Math.round(1000 / FPB);
  const band1k = BANDS.indexOf(1000);
  assert.ok(Math.abs(20 * Math.log10(gains[k1k]) - corr[band1k]) < 1.5);
});

test('correction is clamped to ±8 dB', () => {
  const m = new TimbreMatcher({ target: new Array(20).fill(0), frequencyPerBin: FPB, bins: BINS });
  const power = tilted(-2.5);
  for (let i = 0; i < 1500; i++) m.update(power, true);
  for (const c of m.correctionDb) assert.ok(Math.abs(c) <= 8 + 1e-9, `corr ${c}`);
  const gains = new Float32Array(BINS);
  m.fillBinGains(gains);
  for (const g of gains) assert.ok(g <= 10 ** (8 / 20) + 1e-6 && g >= 10 ** (-8 / 20) - 1e-6);
});

test('no correction before any voiced frame', () => {
  const m = new TimbreMatcher({ target: new Array(20).fill(3), frequencyPerBin: FPB, bins: BINS });
  m.update(tilted(-1), false);
  const gains = new Float32Array(BINS);
  m.fillBinGains(gains);
  for (const g of gains) assert.equal(g, 1);
});
