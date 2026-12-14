// Fila de frases para a ElevenLabs: uma conversão por vez, na ordem em que
// foram faladas. Se a fila atrasar, a frase mais antiga que ainda espera é
// descartada (o atraso não cresce sem limite). Problemas de chave, créditos,
// permissão ou voz param a sessão até reset(); falhas de rede, não.

import { Pcm16Decoder } from './pcm.js';

const FATAL = new Set(['invalid_key', 'no_credits', 'missing_permission', 'voice_not_found', 'not_configured']);

export class CloudSession {
  constructor({ convert, onAudio, onError, maxWaiting = 2, sampleRate = 24000 }) {
    this.convert = convert;
    this.onAudio = onAudio;
    this.onError = onError;
    this.maxWaiting = maxWaiting;
    this.sampleRate = sampleRate;
    this.waiting = [];
    this.busy = false;
    this.failed = null;
    this.stopped = false;
  }

  enqueue(pcm) {
    if (this.failed || this.stopped) return;
    this.waiting.push(pcm);
    while (this.waiting.length > this.maxWaiting) this.waiting.shift();
    this.pump();
  }

  async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.waiting.length && !this.failed && !this.stopped) {
        const pcm = this.waiting.shift();
        const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
        const decoder = new Pcm16Decoder();
        try {
          await this.convert(bytes, (chunk) => {
            if (this.stopped) return;
            const samples = decoder.push(chunk);
            if (samples.length) this.onAudio(samples, this.sampleRate);
          });
        } catch (err) {
          if (this.stopped) break;
          if (FATAL.has(err && err.code)) this.failed = err.code;
          this.onError(err);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  reset() {
    this.failed = null;
    this.waiting = [];
  }

  stop() {
    this.stopped = true;
    this.waiting = [];
  }
}
