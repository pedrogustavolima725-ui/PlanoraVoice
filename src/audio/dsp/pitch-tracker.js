// Detector de tom (YIN) sobre o sinal decimado, com mediana dos últimos
// valores com voz. Usado para levar o tom do usuário a um alvo (voz Mulher).

export class PitchTracker {
  constructor({ sampleRate, decimation = 4, window = 512, minHz = 70, maxHz = 500, history = 256 }) {
    this.rate = sampleRate / decimation;
    this.decimation = decimation;
    this.window = window;
    this.tauMin = Math.max(2, Math.floor(this.rate / maxHz));
    this.tauMax = Math.min(Math.floor(window / 2), Math.ceil(this.rate / minHz));
    this.span = window - this.tauMax;
    this.threshold = 0.15;
    this.minRms = 0.01;
    this.step = 64;

    this.buffer = new Float64Array(window);
    this.filled = 0;
    this.sinceLast = 0;
    this.accum = 0;
    this.accumCount = 0;
    this.diff = new Float64Array(this.tauMax + 2);

    this.history = new Float64Array(history);
    this.historyIndex = 0;
    this.historyCount = 0;
    this.sorted = new Float64Array(history);
    this.medianDirty = true;
    this.cachedMedian = 0;
    this._lastHz = 0;
  }

  get lastHz() {
    return this._lastHz;
  }

  get voicedCount() {
    return this.historyCount;
  }

  get medianHz() {
    if (this.historyCount < 20) return 0;
    if (this.medianDirty) {
      const n = this.historyCount;
      const s = this.sorted.subarray(0, n);
      s.set(this.history.subarray(0, n));
      s.sort();
      this.cachedMedian = n % 2 ? s[(n - 1) / 2] : 0.5 * (s[n / 2 - 1] + s[n / 2]);
      this.medianDirty = false;
    }
    return this.cachedMedian;
  }

  push(block) {
    for (let i = 0; i < block.length; i++) {
      this.accum += block[i];
      if (++this.accumCount < this.decimation) continue;
      const v = this.accum / this.decimation;
      this.accum = 0;
      this.accumCount = 0;
      if (this.filled < this.window) {
        this.buffer[this.filled++] = v;
      } else {
        this.buffer.copyWithin(0, 1);
        this.buffer[this.window - 1] = v;
      }
      if (this.filled === this.window && ++this.sinceLast >= this.step) {
        this.sinceLast = 0;
        this.estimate();
      }
    }
  }

  estimate() {
    const { buffer, span, tauMin, tauMax, diff } = this;
    let energy = 0;
    for (let j = 0; j < this.window; j++) energy += buffer[j] * buffer[j];
    if (Math.sqrt(energy / this.window) < this.minRms) {
      this._lastHz = 0;
      return;
    }
    // função diferença e média cumulativa normalizada
    diff[0] = 1;
    let running = 0;
    for (let tau = 1; tau <= tauMax; tau++) {
      let d = 0;
      for (let j = 0; j < span; j++) {
        const x = buffer[j] - buffer[j + tau];
        d += x * x;
      }
      running += d;
      diff[tau] = running > 0 ? (d * tau) / running : 1;
    }
    let tau = -1;
    for (let t = tauMin; t < tauMax; t++) {
      if (diff[t] < this.threshold) {
        while (t + 1 < tauMax && diff[t + 1] < diff[t]) t++;
        tau = t;
        break;
      }
    }
    if (tau < 0) {
      this._lastHz = 0;
      return;
    }
    const a = diff[tau - 1], b = diff[tau], c = diff[tau + 1];
    const denom = a - 2 * b + c;
    const refined = denom !== 0 ? tau + (0.5 * (a - c)) / denom : tau;
    const hz = this.rate / refined;
    this._lastHz = hz;
    this.history[this.historyIndex] = hz;
    this.historyIndex = (this.historyIndex + 1) % this.history.length;
    if (this.historyCount < this.history.length) this.historyCount++;
    this.medianDirty = true;
  }
}
