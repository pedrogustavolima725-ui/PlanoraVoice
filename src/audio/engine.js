// Motor de áudio: microfone → cadeia da voz → limitador → saída escolhida,
// com retorno opcional ("Ouvir minha voz") na saída padrão.
// Vozes com engine 'cloud' (ElevenLabs): o microfone não vai direto para a
// saída; a fala vai por frases para cloud.convert() e a voz convertida
// entra no mesmo limitador/saída.

import { buildChain, createLimiter, loadVoiceWorklet } from './chain.js';
import { getVoice } from './presets.js';
import { CloudVoice, loadTapWorklet } from './cloud/cloud-voice.js';

const SWITCH_RAMP = 0.015;

export class VoiceEngine {
  /** cloud: { convert(bytes, onChunk), onError(err), onPhrase(seconds) } para vozes 'cloud'. */
  constructor({ workletUrl, cloud } = {}) {
    this.workletUrl = workletUrl;
    this.cloud = cloud || null;
    this.cloudVoice = null;
    this.cloudWanted = false;
    this.ctx = null;
    this.stream = null;
    this.source = null;
    this.chain = null;
    this.monitorCtx = null;
    this.voiceId = 'normal';
    this.enabled = true;
    this.inputId = null;
    this.outputId = null;
  }

  async start({ inputId, outputId, voiceId, enabled, monitor }) {
    const ctx = new AudioContext({ latencyHint: 'interactive', sampleRate: 48000 });
    this.ctx = ctx;
    await loadVoiceWorklet(ctx, this.workletUrl);

    this.inputGain = ctx.createGain();
    this.analyser = ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.levelBuffer = new Float32Array(this.analyser.fftSize);
    this.inputGain.connect(this.analyser);

    this.master = ctx.createGain();
    this.limiter = createLimiter(ctx);
    this.master.connect(this.limiter.input);
    this.limiter.output.connect(ctx.destination);
    this.monitorDest = ctx.createMediaStreamDestination();
    this.limiter.output.connect(this.monitorDest);

    this.voiceId = voiceId || 'normal';
    this.enabled = enabled !== false;
    this.applyChain(true);
    await this.setOutput(outputId ?? null);
    await this.setInput(inputId ?? null);
    await this.setMonitor(!!monitor);
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  }

  async setInput(deviceId) {
    this.inputId = deviceId;
    if (this.source) this.source.disconnect();
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    this.source = null;
    this.stream = null;
    if (!deviceId || !this.ctx) return;
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        deviceId: { exact: deviceId },
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    });
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.source.connect(this.inputGain);
  }

  /** deviceId null = nenhuma saída (o áudio continua processado, mudo). */
  async setOutput(deviceId) {
    this.outputId = deviceId;
    if (!this.ctx || typeof this.ctx.setSinkId !== 'function') return;
    await this.ctx.setSinkId(deviceId ? deviceId : { type: 'none' });
  }

  setVoice(voiceId) {
    this.voiceId = voiceId;
    this.applyChain();
  }

  setEnabled(on) {
    this.enabled = on;
    this.applyChain();
  }

  /** Troca a cadeia com uma rampa curta para não estalar. */
  applyChain(immediate = false) {
    const ctx = this.ctx;
    if (!ctx) return;
    const voice = getVoice(this.enabled ? this.voiceId : 'normal');
    const swap = () => {
      if (this.chain) {
        this.inputGain.disconnect(this.chain.input);
        this.chain.dispose();
      }
      const cloud = voice.engine === 'cloud';
      this.chain = buildChain(ctx, cloud ? { gain: 0 } : voice);
      this.inputGain.connect(this.chain.input);
      if (cloud) this.startCloud().catch((err) => this.cloud && this.cloud.onError && this.cloud.onError(err));
      else this.stopCloud();
      this.chain.output.connect(this.master);
      const t = ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      this.master.gain.setValueAtTime(0, t);
      this.master.gain.linearRampToValueAtTime(1, t + SWITCH_RAMP);
    };
    if (immediate || !this.chain) {
      swap();
      return;
    }
    const t = ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0, t + SWITCH_RAMP);
    clearTimeout(this.swapTimer);
    this.swapTimer = setTimeout(swap, SWITCH_RAMP * 1000 + 5);
  }

  async startCloud() {
    this.cloudWanted = true;
    if (this.cloudVoice || !this.cloud) return;
    const ctx = this.ctx;
    await loadTapWorklet(ctx);
    if (!this.cloudWanted || this.cloudVoice || this.ctx !== ctx) return;
    this.cloudVoice = new CloudVoice(ctx, {
      input: this.inputGain,
      output: this.master,
      convert: this.cloud.convert,
      onError: this.cloud.onError,
      onPhrase: this.cloud.onPhrase,
    });
  }

  stopCloud() {
    this.cloudWanted = false;
    if (this.cloudVoice) this.cloudVoice.dispose();
    this.cloudVoice = null;
  }

  /** Depois de reconfigurar a ElevenLabs: volta a enviar frases. */
  resetCloud() {
    if (this.cloudVoice) this.cloudVoice.reset();
  }

  async setMonitor(on) {
    if (on && !this.monitorCtx && this.ctx) {
      const m = new AudioContext({ latencyHint: 'interactive' });
      m.createMediaStreamSource(this.monitorDest.stream).connect(m.destination);
      this.monitorCtx = m;
      if (m.state === 'suspended') await m.resume().catch(() => {});
    } else if (!on && this.monitorCtx) {
      const m = this.monitorCtx;
      this.monitorCtx = null;
      await m.close();
    }
  }

  /** Nível do microfone, 0..1 (escala de -60 a 0 dBFS). */
  getInputLevel() {
    if (!this.analyser) return 0;
    this.analyser.getFloatTimeDomainData(this.levelBuffer);
    let sum = 0;
    for (const v of this.levelBuffer) sum += v * v;
    const db = 10 * Math.log10(sum / this.levelBuffer.length + 1e-12);
    return Math.min(1, Math.max(0, (db + 60) / 60));
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
    if (this.monitorCtx && this.monitorCtx.state === 'suspended') await this.monitorCtx.resume();
  }

  async stop() {
    clearTimeout(this.swapTimer);
    this.stopCloud();
    await this.setMonitor(false);
    if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
    if (this.chain) this.chain.dispose();
    if (this.ctx) await this.ctx.close();
    this.ctx = null;
    this.chain = null;
  }
}
