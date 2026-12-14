// Corta a fala do microfone em frases para enviar à ElevenLabs.
// Detecção por energia em quadros de 10 ms. Os limiares se adaptam ao
// ambiente: o "piso de ruído" é o nível baixo típico (10º percentil) dos
// últimos 3 s; os primeiros 0,5 s só servem para medi-lo. A frase só começa
// 10 dB acima do piso (e acima de openDb),
// com um pouco de "pré-rolagem" para não comer o início da palavra. A pausa
// conta quando o nível cai abaixo do maior entre closeDb, piso + 6 dB e
// 20 dB abaixo da própria voz; silenceMs de pausa encerra a frase.
// Frases longas são cortadas em maxMs para o atraso não crescer.
// Barulhos curtos (< minSpeechMs) não são enviados — economiza créditos.

export const PCM_RATE = 16000;

/** Reamostra para 16 kHz (filtro sinc com janela de Hann) e converte para PCM 16 bits. */
export function toPcm16k(input, fromRate) {
  const step = fromRate / PCM_RATE;
  const n = Math.floor(input.length / step);
  const out = new Int16Array(n);
  const fc = (0.5 / step) * 0.9; // corte em ~7,2 kHz (ciclos por amostra de entrada)
  const half = Math.ceil(8 * step); // meia largura do filtro, em amostras de entrada
  for (let i = 0; i < n; i++) {
    const t = i * step;
    const k0 = Math.max(0, Math.ceil(t - half));
    const k1 = Math.min(input.length - 1, Math.floor(t + half));
    let acc = 0;
    let norm = 0;
    for (let k = k0; k <= k1; k++) {
      const d = t - k;
      const x = 2 * fc * d;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      const w = 0.5 * (1 + Math.cos((Math.PI * d) / half));
      const h = sinc * w;
      acc += input[k] * h;
      norm += h;
    }
    const v = norm ? acc / norm : 0;
    out[i] = Math.max(-32768, Math.min(32767, Math.round(v * 32768)));
  }
  return out;
}

export class UtteranceSegmenter {
  constructor({
    sampleRate,
    onUtterance,
    openDb = -50,
    closeDb = -56,
    minSpeechMs = 200,
    silenceMs = 250,
    maxMs = 4000,
    preRollMs = 200,
    tailMs = 100,
  }) {
    this.sampleRate = sampleRate;
    this.onUtterance = onUtterance;
    this.openDb = openDb;
    this.closeDb = closeDb;
    this.frameMs = 10;
    this.frameLen = Math.round(sampleRate / 100);
    this.minSpeechFrames = Math.ceil(minSpeechMs / this.frameMs);
    this.silenceFrames = Math.ceil(silenceMs / this.frameMs);
    this.maxFrames = Math.floor(maxMs / this.frameMs);
    this.preRollFrames = Math.round(preRollMs / this.frameMs);
    this.tailFrames = Math.round(tailMs / this.frameMs);
    this.frame = new Float32Array(this.frameLen);
    this.fill = 0;
    this.history = new Float32Array(300); // níveis dos últimos 3 s (dB)
    this.seen = 0;
    this.floor = -100;
    this.warmupFrames = 50;
    this.reset();
  }

  reset() {
    this.active = false;
    this.preroll = [];
    this.chunks = [];
    this.speechFrames = 0;
    this.silentRun = 0;
    this.peak = -120;
  }

  push(block) {
    for (let i = 0; i < block.length; i++) {
      this.frame[this.fill++] = block[i];
      if (this.fill === this.frameLen) {
        this.onFrame(this.frame.slice());
        this.fill = 0;
      }
    }
  }

  onFrame(frame) {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
    const db = 10 * Math.log10(sum / frame.length + 1e-12);
    this.history[this.seen % this.history.length] = Math.max(db, -100);
    this.seen++;
    if (this.seen % 5 === 0 || this.seen <= this.warmupFrames) this.updateFloor();

    if (!this.active) {
      if (this.seen > this.warmupFrames && db > Math.max(this.openDb, this.floor + 10)) {
        this.peak = db;
        this.active = true;
        this.chunks = [...this.preroll, frame];
        this.preroll = [];
        this.speechFrames = 1;
        this.silentRun = 0;
      } else {
        this.preroll.push(frame);
        if (this.preroll.length > this.preRollFrames) this.preroll.shift();
      }
      return;
    }

    this.chunks.push(frame);
    this.peak = Math.max(db, this.peak - 0.05);
    const pauseBelow = Math.max(this.closeDb, this.floor + 6, this.peak - 20);
    if (db > pauseBelow) {
      this.speechFrames++;
      this.silentRun = 0;
    } else {
      this.silentRun++;
    }

    if (this.silentRun >= this.silenceFrames) {
      const drop = Math.max(0, this.silentRun - this.tailFrames);
      this.chunks.length -= drop;
      this.finish();
    } else if (this.chunks.length >= this.maxFrames) {
      // Fala sem pausa: envia o que já tem e continua na próxima frase.
      this.emit(this.chunks);
      this.chunks = [];
      this.speechFrames = 0;
      this.silentRun = 0;
    }
  }

  updateFloor() {
    const n = Math.min(this.seen, this.history.length);
    const sorted = this.history.slice(0, n).sort();
    this.floor = sorted[Math.floor(n * 0.1)];
  }

  finish() {
    if (this.speechFrames >= this.minSpeechFrames) this.emit(this.chunks);
    this.reset();
  }

  /** Envia a frase em andamento (ao trocar de voz ou parar). */
  flush() {
    if (this.active) this.finish();
  }

  emit(chunks) {
    if (!chunks.length) return;
    const signal = new Float32Array(chunks.length * this.frameLen);
    chunks.forEach((c, i) => signal.set(c, i * this.frameLen));
    this.onUtterance(toPcm16k(signal, this.sampleRate));
  }
}
