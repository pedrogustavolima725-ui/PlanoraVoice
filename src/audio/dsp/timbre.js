// Casamento de timbre: compara o espectro médio da voz com um perfil alvo em
// bandas de 1/3 de oitava e aplica uma correção suave por bin.

import { FFT } from './fft.js';
import { PitchTracker } from './pitch-tracker.js';

export const BANDS = [
  100, 125, 160, 200, 250, 315, 400, 500, 630, 800,
  1000, 1250, 1600, 2000, 2500, 3150, 4000, 5000, 6300, 8000,
];

const EDGES = BANDS.map((c, i) => [
  i === 0 ? c / 2 ** (1 / 6) : Math.sqrt(BANDS[i - 1] * c),
  i === BANDS.length - 1 ? c * 2 ** (1 / 6) : Math.sqrt(c * BANDS[i + 1]),
]);

/** Potência média por bin em cada banda (banda sem bin usa o bin mais próximo do centro). */
export function bandPowers(power, frequencyPerBin, out = new Float64Array(BANDS.length)) {
  for (let b = 0; b < BANDS.length; b++) {
    const [lo, hi] = EDGES[b];
    const k0 = Math.ceil(lo / frequencyPerBin);
    const k1 = Math.min(power.length - 1, Math.ceil(hi / frequencyPerBin) - 1);
    let sum = 0;
    let n = 0;
    for (let k = k0; k <= k1; k++) {
      sum += power[k];
      n++;
    }
    out[b] = n > 0 ? sum / n : power[Math.min(power.length - 1, Math.round(BANDS[b] / frequencyPerBin))];
  }
  return out;
}

function normalizeDb(values) {
  const db = Array.from(values, (v) => 10 * Math.log10(v + 1e-20));
  const mean = db.reduce((a, b) => a + b, 0) / db.length;
  return db.map((v) => v - mean);
}

/** Perfil de uma gravação: tom mediano e níveis por banda (dB, média 0). */
export function computeProfile(signal, sampleRate) {
  const N = 1024;
  const hop = 256;
  const fft = new FFT(N);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  const power = new Float64Array(N / 2 + 1);
  const total = new Float64Array(BANDS.length);
  const frameBands = new Float64Array(BANDS.length);
  const window = Float64Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
  let frames = 0;

  for (let start = 0; start + N <= signal.length; start += hop) {
    let e = 0;
    for (let i = 0; i < N; i++) e += signal[start + i] ** 2;
    if (Math.sqrt(e / N) < 0.02) continue;
    for (let i = 0; i < N; i++) {
      re[i] = signal[start + i] * window[i];
      im[i] = 0;
    }
    fft.transform(re, im);
    for (let k = 0; k <= N / 2; k++) power[k] = re[k] * re[k] + im[k] * im[k];
    bandPowers(power, sampleRate / N, frameBands);
    for (let b = 0; b < BANDS.length; b++) total[b] += frameBands[b];
    frames++;
  }
  if (frames === 0) throw new Error('A gravação não tem trechos com voz.');
  for (let b = 0; b < BANDS.length; b++) total[b] /= frames;

  const tracker = new PitchTracker({ sampleRate, history: 4096 });
  for (let i = 0; i + 128 <= signal.length; i += 128) tracker.push(signal.subarray(i, i + 128));

  return {
    pitchHz: Math.round(tracker.medianHz),
    bands: normalizeDb(total).map((v) => Math.round(v * 10) / 10),
  };
}

export class TimbreMatcher {
  constructor({ target, frequencyPerBin, bins, maxDb = 8, strength = 0.8, timeConstantFrames = 750 }) {
    if (target.length !== BANDS.length) throw new Error('target must have 20 bands');
    this.target = Float64Array.from(target);
    this.frequencyPerBin = frequencyPerBin;
    this.bins = bins;
    this.maxDb = maxDb;
    this.strength = strength;
    this.timeConstant = timeConstantFrames;
    this.current = new Float64Array(BANDS.length);
    this.frame = new Float64Array(BANDS.length);
    this.correction = new Float64Array(BANDS.length);
    this.raw = new Float64Array(BANDS.length);
    this.voiced = 0;

    // posição de cada bin entre os centros das bandas (log-frequência)
    this.binBand = new Int16Array(bins);
    this.binFrac = new Float32Array(bins);
    this.binFade = new Float32Array(bins);
    const logs = BANDS.map(Math.log2);
    for (let k = 0; k < bins; k++) {
      const f = Math.max(1, k * frequencyPerBin);
      const lf = Math.log2(f);
      let b = 0;
      while (b < BANDS.length - 2 && lf > logs[b + 1]) b++;
      const t = (lf - logs[b]) / (logs[b + 1] - logs[b]);
      this.binBand[k] = b;
      this.binFrac[k] = Math.min(1, Math.max(0, t));
      // abaixo de 100 Hz a correção some até 0 Hz; acima de 8 kHz, até 16 kHz
      this.binFade[k] = f < BANDS[0] ? f / BANDS[0] : f > 8000 ? Math.max(0, 1 - (f - 8000) / 8000) : 1;
    }
  }

  get correctionDb() {
    return this.correction;
  }

  update(power, voiced) {
    if (!voiced) return;
    this.voiced++;
    bandPowers(power, this.frequencyPerBin, this.frame);
    const alpha = Math.max(1 / this.voiced, 1 / this.timeConstant);
    for (let b = 0; b < BANDS.length; b++) this.current[b] += alpha * (this.frame[b] - this.current[b]);

    // sem alocações: roda no thread de áudio a cada quadro
    const raw = this.raw;
    let mean = 0;
    for (let b = 0; b < BANDS.length; b++) {
      raw[b] = 10 * Math.log10(this.current[b] + 1e-20);
      mean += raw[b];
    }
    mean /= BANDS.length;
    for (let b = 0; b < BANDS.length; b++) {
      const c = this.strength * (this.target[b] - (raw[b] - mean));
      raw[b] = Math.max(-this.maxDb, Math.min(this.maxDb, c));
    }
    const ramp = Math.min(1, this.voiced / 100);
    const last = BANDS.length - 1;
    for (let b = 0; b <= last; b++) {
      const left = raw[Math.max(0, b - 1)];
      const right = raw[Math.min(last, b + 1)];
      this.correction[b] = ramp * (0.25 * left + 0.5 * raw[b] + 0.25 * right);
    }
  }

  fillBinGains(out) {
    if (this.voiced === 0) {
      out.fill(1);
      return;
    }
    const c = this.correction;
    for (let k = 0; k < this.bins; k++) {
      const b = this.binBand[k];
      const t = this.binFrac[k];
      const db = (c[b] * (1 - t) + c[b + 1] * t) * this.binFade[k];
      out[k] = 10 ** (db / 20);
    }
  }
}
