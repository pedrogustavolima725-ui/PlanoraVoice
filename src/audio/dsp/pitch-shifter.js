// Vocoder de fase com tom e formante independentes.
//
// Por quadro (FFT N, hop N/oversample, janela Hann):
//  1. análise: magnitude, fase e frequência verdadeira de cada bin;
//  2. envelope espectral — o "corpo" da voz — pela interpolação (em dB)
//     entre os picos dos harmônicos, levemente suavizada;
//  3. a estrutura fina (magnitude / envelope) é deslocada pelo fator de tom
//     com travamento de fase por picos (Laroche & Dolson): cada pico leva
//     junto a sua região de bins, preservando o formato do lóbulo — menos
//     "phasiness" e volume estável;
//  4. o envelope é reaplicado esticado pelo fator de formante;
//  5. a energia do quadro é mantida; síntese por IFFT e overlap-add.
// Com pitchRatio === 1 a fase da análise é reaproveitada (identidade exata).
// formantFollow = true pula o envelope: deslocamento clássico (efeito esquilo).
// N = 2048 (43 ms a 48 kHz): separa os harmônicos de vozes graves (80 Hz);
// com 1024 eles se misturam e a voz deslocada sai áspera, sem tom definido.

import { FFT } from './fft.js';

const TWO_PI = 2 * Math.PI;

function wrap(phase) {
  return phase - TWO_PI * Math.round(phase / TWO_PI);
}

export class PitchShifter {
  constructor({ sampleRate, fftSize = 2048, oversample = 4 }) {
    const N = fftSize;
    this.sampleRate = sampleRate;
    this.N = N;
    this.half = N / 2;
    this.oversample = oversample;
    this.hop = N / oversample;
    this.fft = new FFT(N);

    this.pitchRatio = 1;
    this.formantRatio = 1;
    this.formantFollow = false;
    this.onFrame = null;

    const bins = this.half + 1;
    this.binGain = new Float32Array(bins).fill(1);
    this.spectrum = new Float32Array(bins);

    this.window = new Float64Array(N);
    let wsum = 0;
    for (let i = 0; i < N; i++) {
      this.window[i] = 0.5 - 0.5 * Math.cos((TWO_PI * i) / N);
      wsum += this.window[i] * this.window[i];
    }
    this.olaNorm = this.hop / wsum;

    this.normGain = 1;
    // compensação média da perda do overlap-add quando o tom muda (+1 dB)
    this.shiftMakeup = 1.12;

    this.inFifo = new Float64Array(N);
    this.outFifo = new Float64Array(N);
    this.accum = new Float64Array(2 * N);
    this.rover = N - this.hop;

    this.re = new Float64Array(N);
    this.im = new Float64Array(N);
    this.logMag = new Float64Array(bins);
    this.logEnv = new Float64Array(bins);
    this.mag = new Float64Array(bins);
    this.phase = new Float64Array(bins);
    this.freq = new Float64Array(bins);
    this.lastPhase = new Float64Array(bins);
    this.outPhase = new Float64Array(bins);
    this.env = new Float64Array(bins);
    this.outRe = new Float64Array(bins);
    this.outIm = new Float64Array(bins);
    this.peaks = new Int32Array(bins);
  }

  /** Atraso total entrada→saída, em amostras (= tamanho da FFT). */
  get latency() {
    return this.N;
  }

  get frequencyPerBin() {
    return this.sampleRate / this.N;
  }

  process(input, output) {
    const fifoLatency = this.N - this.hop;
    for (let i = 0; i < input.length; i++) {
      this.inFifo[this.rover] = input[i];
      output[i] = this.outFifo[this.rover - fifoLatency];
      this.rover++;
      if (this.rover >= this.N) {
        this.rover = fifoLatency;
        this.processFrame();
      }
    }
  }

  processFrame() {
    if (this.onFrame) this.onFrame(this);
    const { N, half, hop, re, im, mag, phase, freq, window, outRe, outIm } = this;
    const ratio = this.pitchRatio;
    const formant = this.formantRatio;
    const useEnvelope = !this.formantFollow && (formant !== 1 || ratio !== 1);
    const direct = ratio === 1;

    for (let i = 0; i < N; i++) {
      re[i] = this.inFifo[i] * window[i];
      im[i] = 0;
    }
    this.fft.transform(re, im);

    const expected = (TWO_PI * hop) / N;
    for (let k = 0; k <= half; k++) {
      const p = Math.atan2(im[k], re[k]);
      mag[k] = Math.hypot(re[k], im[k]);
      phase[k] = p;
      const dp = wrap(p - this.lastPhase[k] - k * expected);
      this.lastPhase[k] = p;
      freq[k] = k + (dp * this.oversample) / TWO_PI;
    }

    this.findPeaks();
    if (useEnvelope) this.computeEnvelope();

    if (direct) {
      for (let k = 0; k <= half; k++) {
        const m = useEnvelope ? this.flat(k) * this.envAt(k / formant) : mag[k];
        outRe[k] = m * Math.cos(phase[k]);
        outIm[k] = m * Math.sin(phase[k]);
        this.outPhase[k] = phase[k];
      }
    } else {
      this.shiftPeaks(ratio, useEnvelope);
      if (useEnvelope) {
        for (let k = 0; k <= half; k++) {
          const e = this.envAt(k / formant);
          outRe[k] *= e;
          outIm[k] *= e;
        }
      }
    }

    if (!direct || useEnvelope) this.normalizeEnergy();

    for (let k = 0; k <= half; k++) {
      this.spectrum[k] = outRe[k] * outRe[k] + outIm[k] * outIm[k];
      const g = this.binGain[k];
      re[k] = outRe[k] * g;
      im[k] = outIm[k] * g;
    }
    im[0] = 0;
    im[half] = 0;
    for (let k = 1; k < half; k++) {
      re[N - k] = re[k];
      im[N - k] = -im[k];
    }
    this.fft.transform(re, im, true);

    const accum = this.accum;
    const norm = this.olaNorm;
    for (let i = 0; i < N; i++) accum[i] += window[i] * re[i] * norm;
    for (let i = 0; i < hop; i++) this.outFifo[i] = accum[i];
    accum.copyWithin(0, hop, 2 * N);
    accum.fill(0, 2 * N - hop);
    this.inFifo.copyWithin(0, hop, N);
  }

  /** Desloca cada pico com sua região de bins (fase travada no pico). */
  shiftPeaks(ratio, useEnvelope) {
    const { half, mag, phase, freq, outRe, outIm, outPhase, peaks } = this;
    outRe.fill(0);
    outIm.fill(0);

    const count = this.peakCount;
    if (count === 0) return;

    const advance = TWO_PI / this.oversample;
    let lo = 0;
    for (let i = 0; i < count; i++) {
      const p = peaks[i];
      let hi = half;
      if (i < count - 1) {
        const next = peaks[i + 1];
        let low = p + 1;
        for (let k = p + 2; k < next; k++) if (mag[k] < mag[low]) low = k;
        hi = low - 1;
      }
      const fOut = freq[p] * ratio;
      const shift = Math.round(fOut - freq[p]);
      const pOut = p + shift;
      if (pOut >= 0 && pOut <= half) {
        const peakPhase = wrap(outPhase[pOut] + advance * fOut);
        for (let k = lo; k <= hi; k++) {
          const kOut = k + shift;
          if (kOut < 0 || kOut > half) continue;
          const m = useEnvelope ? this.flat(k) : mag[k];
          const ph = peakPhase + phase[k] - phase[p];
          outRe[kOut] += m * Math.cos(ph);
          outIm[kOut] += m * Math.sin(ph);
        }
      }
      lo = hi + 1;
    }
    for (let k = 0; k <= half; k++) {
      if (outRe[k] !== 0 || outIm[k] !== 0) outPhase[k] = Math.atan2(outIm[k], outRe[k]);
    }
  }

  /** Estrutura fina (magnitude / envelope), limitada a +30 dB. */
  flat(k) {
    return Math.min(31.6, this.mag[k] / this.env[k]);
  }

  /** Escala a saída para a energia do quadro de entrada (±12 dB, suavizado). */
  normalizeEnergy() {
    const { mag, outRe, outIm, half } = this;
    let eIn = 0;
    let eOut = 0;
    for (let k = 0; k <= half; k++) {
      eIn += mag[k] * mag[k];
      eOut += outRe[k] * outRe[k] + outIm[k] * outIm[k];
    }
    if (eIn > 1e-10 && eOut > 1e-20) {
      const g = Math.min(4, Math.max(0.25, Math.sqrt(eIn / eOut)));
      this.normGain = 0.6 * this.normGain + 0.4 * g;
    }
    const g = this.normGain * (this.pitchRatio === 1 ? 1 : this.shiftMakeup);
    for (let k = 0; k <= half; k++) {
      outRe[k] *= g;
      outIm[k] *= g;
    }
  }

  /** Máximos locais da magnitude (vizinhos imediatos), em ordem. */
  findPeaks() {
    const { mag, half, peaks } = this;
    let count = 0;
    for (let k = 1; k < half; k++) {
      const m = mag[k];
      if (m > mag[k - 1] && m >= mag[k + 1] && m > 1e-7) peaks[count++] = k;
    }
    this.peakCount = count;
  }

  /**
   * Envelope pelos picos: interpolação linear em log-magnitude entre picos
   * vizinhos (passa pelo topo dos harmônicos), depois média móvel de ±2 bins.
   * Sem picos, o envelope é a própria magnitude suavizada.
   */
  computeEnvelope() {
    const { half, mag, logMag, logEnv, env, peaks } = this;
    const count = this.peakCount;
    for (let k = 0; k <= half; k++) logMag[k] = Math.log(mag[k] + 1e-9);
    if (count === 0) {
      logEnv.set(logMag);
    } else {
      let prev = peaks[0];
      for (let k = 0; k <= prev; k++) logEnv[k] = logMag[prev];
      for (let i = 1; i < count; i++) {
        const next = peaks[i];
        const a = logMag[prev];
        const b = logMag[next];
        for (let k = prev + 1; k <= next; k++) logEnv[k] = a + ((b - a) * (k - prev)) / (next - prev);
        prev = next;
      }
      for (let k = prev + 1; k <= half; k++) logEnv[k] = logMag[prev];
    }
    for (let k = 0; k <= half; k++) {
      let sum = 0;
      let n = 0;
      for (let j = Math.max(0, k - 2); j <= Math.min(half, k + 2); j++) {
        sum += logEnv[j];
        n++;
      }
      env[k] = Math.exp(Math.max(sum / n, logMag[k] - 6.9));
    }
  }

  /** Envelope em uma posição fracionária de bin (interpolação linear). */
  envAt(position) {
    const half = this.half;
    if (position >= half) return this.env[half];
    const i = Math.floor(position);
    const t = position - i;
    return this.env[i] * (1 - t) + this.env[i + 1] * t;
  }
}
