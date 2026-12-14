// Utilidades só para testes: geração de sinais e medidas espectrais.
import { FFT } from '../src/audio/dsp/fft.js';

export const SR = 48000;

export function sine(freq, seconds, amp = 0.5, sr = SR) {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
  return out;
}

/** Soma de harmônicos de f0 com amplitudes dadas por envelope(f). */
export function harmonicTone(f0, seconds, envelope, amp = 0.3, sr = SR) {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const count = Math.floor(8000 / f0);
  for (let h = 1; h <= count; h++) {
    const a = envelope(h * f0);
    const phase = (h * 1.7) % (2 * Math.PI);
    for (let i = 0; i < n; i++) out[i] += a * Math.sin((2 * Math.PI * h * f0 * i) / sr + phase);
  }
  let peak = 0;
  for (let i = 0; i < n; i++) peak = Math.max(peak, Math.abs(out[i]));
  for (let i = 0; i < n; i++) out[i] *= amp / peak;
  return out;
}

export function sawtooth(f0, seconds, amp = 0.3, sr = SR) {
  return harmonicTone(f0, seconds, (f) => f0 / f, amp, sr);
}

export function whiteNoise(seconds, amp = 1, seed = 7, sr = SR) {
  let s = seed >>> 0;
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = amp * ((s / 4294967296) * 2 - 1);
  }
  return out;
}

/** Roda um processador process(in, out) em blocos de 128 amostras. */
export function runBlocks(processor, input, block = 128) {
  const out = new Float32Array(input.length);
  for (let i = 0; i + block <= input.length; i += block) {
    processor.process(input.subarray(i, i + block), out.subarray(i, i + block));
  }
  return out;
}

const N = 8192;
const fft = new FFT(N);

/** Espectro de magnitude (Hann) de N amostras a partir de start. */
export function magnitudeSpectrum(signal, start) {
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N);
    re[i] = (signal[start + i] || 0) * w;
  }
  fft.transform(re, im);
  const mag = new Float64Array(N / 2);
  for (let k = 0; k < N / 2; k++) mag[k] = Math.hypot(re[k], im[k]);
  return mag;
}

export function dominantFrequency(signal, start, sr = SR) {
  const mag = magnitudeSpectrum(signal, start);
  let best = 1;
  for (let k = 2; k < mag.length - 1; k++) if (mag[k] > mag[best]) best = k;
  const a = mag[best - 1], b = mag[best], c = mag[best + 1];
  const offset = (0.5 * (a - c)) / (a - 2 * b + c || 1);
  return ((best + offset) * sr) / N;
}

/** Amplitude (dB) em torno de uma frequência: maior bin a ±2 bins. */
export function levelAt(mag, freq, sr = SR) {
  const k = Math.round((freq * N) / sr);
  let m = 0;
  for (let j = k - 2; j <= k + 2; j++) m = Math.max(m, mag[j] || 0);
  return 20 * Math.log10(m + 1e-12);
}

/** Pico do envelope dos harmônicos de f0 (interpolação parabólica em dB). */
export function harmonicEnvelopePeak(signal, f0, start, sr = SR) {
  const mag = magnitudeSpectrum(signal, start);
  const levels = [];
  for (let h = 1; h * f0 < 7000; h++) levels.push(levelAt(mag, h * f0, sr));
  let best = 1;
  for (let i = 1; i < levels.length - 1; i++) if (levels[i] > levels[best]) best = i;
  const a = levels[best - 1], b = levels[best], c = levels[best + 1];
  const offset = (0.5 * (a - c)) / (a - 2 * b + c || 1);
  return (best + 1 + offset) * f0;
}

export function rms(signal, start = 0, end = signal.length) {
  let s = 0;
  for (let i = start; i < end; i++) s += signal[i] * signal[i];
  return Math.sqrt(s / Math.max(1, end - start));
}

export function peak(signal) {
  let p = 0;
  for (let i = 0; i < signal.length; i++) p = Math.max(p, Math.abs(signal[i]));
  return p;
}

export function correlation(a, b, start, length) {
  let ab = 0, aa = 0, bb = 0;
  for (let i = start; i < start + length; i++) {
    ab += a[i] * b[i];
    aa += a[i] * a[i];
    bb += b[i] * b[i];
  }
  return ab / Math.sqrt(aa * bb);
}
