// Monta a cadeia de áudio de uma voz a partir dos dados em presets.js.
// Ordem: worklet(s) em paralelo → filtros → distorção → modulação em anel →
// filtro pente → chorus → eco → reverb → ganho.

import { makeDistortionCurve, makeImpulseResponse, makeClipperCurve } from './effects.js';

const WORKLET_URL = new URL('./worklet/voice-processor.js', import.meta.url);
const loaded = new WeakSet();

export async function loadVoiceWorklet(ctx, moduleUrl = WORKLET_URL) {
  if (loaded.has(ctx)) return;
  await ctx.audioWorklet.addModule(moduleUrl);
  loaded.add(ctx);
}

/** Compressor rápido + clipper suave: a saída nunca passa de ±1. */
export function createLimiter(ctx) {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -3;
  comp.knee.value = 0;
  comp.ratio.value = 20;
  comp.attack.value = 0.001;
  comp.release.value = 0.1;
  const clip = ctx.createWaveShaper();
  clip.curve = makeClipperCurve();
  comp.connect(clip);
  return { input: comp, output: clip };
}

export function buildChain(ctx, voice) {
  const nodes = [];
  const sources = [];
  const track = (n) => (nodes.push(n), n);
  const gain = (value) => {
    const g = track(ctx.createGain());
    g.gain.value = value;
    return g;
  };
  const worklet = (opts) =>
    track(
      new AudioWorkletNode(ctx, 'voice-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
        channelCount: 1,
        channelCountMode: 'explicit',
        channelInterpretation: 'speakers',
        processorOptions: { ...opts, gate: true },
      }),
    );
  /** Mistura seco/molhado: devolve o nó de saída. */
  const mix = (from, wetPath, wetLevel, dryLevel = 1) => {
    const out = gain(1);
    from.connect(gain(dryLevel)).connect(out);
    wetPath(from).connect(gain(wetLevel)).connect(out);
    return out;
  };

  const input = gain(1);
  let node = input;

  if (voice.voice) {
    const sum = gain(1);
    input.connect(worklet(voice.voice)).connect(sum);
    for (const layer of voice.layers || []) {
      input.connect(worklet({ pitch: layer.pitch, formant: layer.formant })).connect(gain(layer.gain)).connect(sum);
    }
    node = sum;
  }

  for (const f of voice.filters || []) {
    const b = track(ctx.createBiquadFilter());
    b.type = f.type;
    b.frequency.value = f.frequency;
    if (f.Q !== undefined) b.Q.value = f.Q;
    if (f.gain !== undefined) b.gain.value = f.gain;
    node = node.connect(b);
  }

  if (voice.distortion) {
    const shaper = track(ctx.createWaveShaper());
    shaper.curve = makeDistortionCurve(voice.distortion.amount);
    shaper.oversample = '4x';
    node = node.connect(shaper).connect(gain(1 / Math.sqrt(1 + voice.distortion.amount)));
  }

  if (voice.ringMod) {
    const { frequency, mix: m } = voice.ringMod;
    node = mix(node, (from) => {
      const mod = gain(0);
      const osc = track(ctx.createOscillator());
      osc.frequency.value = frequency;
      osc.connect(mod.gain);
      osc.start();
      sources.push(osc);
      return from.connect(mod);
    }, m, 1 - m);
  }

  if (voice.comb) {
    const { delay, feedback, mix: m } = voice.comb;
    node = mix(node, (from) => {
      const d = track(ctx.createDelay(0.1));
      d.delayTime.value = delay;
      const fb = gain(feedback);
      from.connect(d);
      d.connect(fb).connect(d);
      return d;
    }, m, 1 - m * 0.5);
  }

  if (voice.chorus) {
    const { rate, depth, delay, mix: m } = voice.chorus;
    node = mix(node, (from) => {
      const d = track(ctx.createDelay(0.1));
      d.delayTime.value = delay;
      const lfo = track(ctx.createOscillator());
      lfo.frequency.value = rate;
      lfo.connect(gain(depth)).connect(d.delayTime);
      lfo.start();
      sources.push(lfo);
      return from.connect(d);
    }, m * 0.5, 1 - m * 0.5);
  }

  if (voice.echo) {
    const { delay, feedback, mix: m } = voice.echo;
    node = mix(node, (from) => {
      const d = track(ctx.createDelay(2));
      d.delayTime.value = delay;
      from.connect(d);
      d.connect(gain(feedback)).connect(d);
      return d;
    }, m);
  }

  if (voice.reverb) {
    const { seconds, decay, mix: m, tone } = voice.reverb;
    node = mix(node, (from) => {
      const conv = track(ctx.createConvolver());
      const ir = makeImpulseResponse(ctx.sampleRate, seconds, decay, tone);
      const buffer = ctx.createBuffer(1, ir.length, ctx.sampleRate);
      buffer.copyToChannel(ir, 0);
      conv.buffer = buffer;
      return from.connect(conv);
    }, m, 1 - m * 0.5);
  }

  const output = gain(voice.gain ?? 1);
  node.connect(output);

  return {
    input,
    output,
    dispose() {
      for (const s of sources) {
        try {
          s.stop();
        } catch {}
      }
      for (const n of nodes) n.disconnect();
    },
  };
}
