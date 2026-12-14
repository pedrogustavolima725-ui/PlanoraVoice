// Gate de ruído com histerese, tempo de espera e rampas de ganho suaves.

const dbToLin = (db) => 10 ** (db / 20);

export class NoiseGate {
  constructor({ sampleRate, openDb = -50, closeDb = -56, holdMs = 100, attackMs = 2, releaseMs = 80 }) {
    this.openLevel = dbToLin(openDb);
    this.closeLevel = dbToLin(closeDb);
    this.holdSamples = Math.round((holdMs / 1000) * sampleRate);
    this.attack = 1 - Math.exp(-1 / ((attackMs / 1000) * sampleRate));
    this.release = 1 - Math.exp(-1 / ((releaseMs / 1000) * sampleRate));
    // detector de nível: pico com queda de ~20 ms
    this.detectorDecay = Math.exp(-1 / (0.02 * sampleRate));
    this.level = 0;
    this.gain = 0;
    this.holdLeft = 0;
    this.open = false;
  }

  get isOpen() {
    return this.open;
  }

  process(buf) {
    for (let i = 0; i < buf.length; i++) {
      const x = buf[i];
      const a = Math.abs(x);
      this.level = a > this.level ? a : this.level * this.detectorDecay;
      if (this.level >= this.openLevel) {
        this.open = true;
        this.holdLeft = this.holdSamples;
      } else if (this.open && this.level < this.closeLevel) {
        if (this.holdLeft > 0) this.holdLeft--;
        else this.open = false;
      }
      const target = this.open ? 1 : 0;
      this.gain += (target - this.gain) * (target > this.gain ? this.attack : this.release);
      if (this.gain < 1e-5 && !this.open) this.gain = 0;
      buf[i] = x * this.gain;
    }
  }
}
