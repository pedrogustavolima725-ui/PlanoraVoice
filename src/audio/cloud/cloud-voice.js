// Modo "voz da ElevenLabs" dentro do AudioContext do motor:
// microfone → tap (AudioWorklet) → frases (segmenter) → fila (CloudSession)
// → convert() (processo principal / API) → StreamPlayer → saída do motor.

import { UtteranceSegmenter } from './segmenter.js';
import { CloudSession } from './session.js';
import { StreamPlayer } from './player.js';

const TAP_URL = new URL('../worklet/tap-processor.js', import.meta.url);
const loaded = new WeakSet();

export async function loadTapWorklet(ctx, moduleUrl = TAP_URL) {
  if (loaded.has(ctx)) return;
  await ctx.audioWorklet.addModule(moduleUrl);
  loaded.add(ctx);
}

export class CloudVoice {
  /** input: nó com o microfone; output: nó onde a voz convertida entra. */
  constructor(ctx, { input, output, convert, onError, onPhrase }) {
    this.ctx = ctx;
    this.input = input;
    this.player = new StreamPlayer(ctx, output);
    this.session = new CloudSession({
      convert,
      onAudio: (samples, rate) => this.player.play(samples, rate),
      onError: (err) => onError && onError(err),
    });
    this.segmenter = new UtteranceSegmenter({
      sampleRate: ctx.sampleRate,
      onUtterance: (pcm) => {
        this.session.enqueue(pcm);
        if (onPhrase) onPhrase(pcm.length / 16000);
      },
    });
    this.tap = new AudioWorkletNode(ctx, 'tap-processor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1],
      channelCount: 1,
      channelCountMode: 'explicit',
    });
    this.tap.port.onmessage = (e) => this.segmenter.push(e.data);
    // Saída muda até o destino: garante que o navegador processe o tap.
    this.sink = ctx.createGain();
    this.sink.gain.value = 0;
    input.connect(this.tap);
    this.tap.connect(this.sink).connect(ctx.destination);
  }

  /** Depois de trocar a chave ou a voz: volta a enviar. */
  reset() {
    this.session.reset();
  }

  dispose() {
    this.session.stop();
    this.player.stop();
    this.tap.port.onmessage = null;
    try {
      this.input.disconnect(this.tap);
    } catch {}
    this.tap.disconnect();
    this.sink.disconnect();
  }
}
