// AudioWorkletProcessor 'voice-processor': gate de ruído → detector de tom →
// vocoder de fase (tom/formante) → casamento de timbre. Mono.
// processorOptions = { pitch, formant ('follow' ou fator), targetHz?, timbre?,
//                      vibrato?: { rate, depth }, gate?: boolean }

import { PitchShifter } from '../dsp/pitch-shifter.js';
import { PitchTracker } from '../dsp/pitch-tracker.js';
import { NoiseGate } from '../dsp/noise-gate.js';
import { TimbreMatcher } from '../dsp/timbre.js';

// Até +19 semitons: uma voz bem grave (80 Hz) ainda chega a ~230 Hz.
const MAX_TARGET_RATIO = 2 ** (19 / 12);

class VoiceProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const o = (options && options.processorOptions) || {};
    const follow = o.formant === 'follow';
    const formant = follow ? 1 : o.formant ?? 1;
    this.base = 2 ** ((o.pitch || 0) / 12);
    this.ratio = this.base;
    this.targetHz = o.targetHz || 0;
    this.vibrato = o.vibrato || null;
    this.gate = o.gate === false ? null : new NoiseGate({ sampleRate });
    this.buf = new Float32Array(128);
    this.voiced = false;
    this.bypass = !this.targetHz && !this.vibrato && !o.timbre && this.base === 1 && formant === 1;

    if (!this.bypass) {
      const s = new PitchShifter({ sampleRate });
      s.formantFollow = follow;
      s.formantRatio = formant;
      s.pitchRatio = this.base;
      this.shifter = s;
      this.frameSeconds = s.hop / sampleRate;
      this.smoothing = 1 - Math.exp(-this.frameSeconds / 0.3);
      this.phase = 0;
      if (this.targetHz) this.tracker = new PitchTracker({ sampleRate });
      if (o.timbre) {
        this.matcher = new TimbreMatcher({ target: o.timbre, frequencyPerBin: s.frequencyPerBin, bins: s.half + 1 });
      }
      s.onFrame = () => this.onFrame();
    }
  }

  onFrame() {
    const s = this.shifter;
    if (this.tracker) {
      const median = this.tracker.medianHz;
      if (median > 0) {
        const want = Math.min(MAX_TARGET_RATIO, Math.max(1, this.targetHz / median));
        this.ratio += this.smoothing * (want - this.ratio);
      }
    }
    let r = this.ratio;
    if (this.vibrato) {
      this.phase += 2 * Math.PI * this.vibrato.rate * this.frameSeconds;
      if (this.phase > 2 * Math.PI) this.phase -= 2 * Math.PI;
      r *= 2 ** ((this.vibrato.depth * Math.sin(this.phase)) / 12);
    }
    s.pitchRatio = r;
    if (this.matcher) {
      this.matcher.update(s.spectrum, this.voiced);
      this.matcher.fillBinGains(s.binGain);
    }
  }

  process(inputs, outputs) {
    const channel = inputs[0] && inputs[0][0];
    const out = outputs[0][0];
    const buf = this.buf.length === out.length ? this.buf : (this.buf = new Float32Array(out.length));
    if (channel) buf.set(channel);
    else buf.fill(0);

    if (this.gate) {
      this.gate.process(buf);
      this.voiced = this.gate.isOpen;
    } else {
      this.voiced = true;
    }

    if (this.bypass) {
      out.set(buf);
    } else {
      if (this.tracker) this.tracker.push(buf);
      this.shifter.process(buf, out);
    }
    for (let c = 1; c < outputs[0].length; c++) outputs[0][c].set(out);
    return true;
  }
}

registerProcessor('voice-processor', VoiceProcessor);
