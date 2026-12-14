// Toca, em sequência e sem buracos, os pedaços de áudio que chegam da
// ElevenLabs. Se a fila esvaziar, recomeça com uma pequena folga (lead).

export class StreamPlayer {
  constructor(ctx, destination, { lead = 0.08 } = {}) {
    this.ctx = ctx;
    this.destination = destination;
    this.lead = lead;
    this.next = 0;
    this.sources = new Set();
  }

  play(samples, sampleRate) {
    const ctx = this.ctx;
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(this.destination);
    const start = Math.max(this.next, ctx.currentTime + this.lead);
    src.start(start);
    this.next = start + buffer.duration;
    this.sources.add(src);
    src.onended = () => {
      this.sources.delete(src);
      src.disconnect();
    };
  }

  stop() {
    for (const src of this.sources) {
      try {
        src.stop();
      } catch {}
      src.disconnect();
    }
    this.sources.clear();
    this.next = 0;
  }
}
