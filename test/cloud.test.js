import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UtteranceSegmenter, toPcm16k } from '../src/audio/cloud/segmenter.js';
import { Pcm16Decoder } from '../src/audio/cloud/pcm.js';
import { CloudSession } from '../src/audio/cloud/session.js';
import { SR, sine, whiteNoise, dominantFrequency } from './helpers.js';

const silence = (seconds) => new Float32Array(Math.round(seconds * SR));
const concat = (...parts) => {
  const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};
const rms = (x) => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);

/** Empurra o sinal em blocos de 128 (como o AudioWorklet) e junta as frases. */
function segment(signal, opts = {}) {
  const got = [];
  const seg = new UtteranceSegmenter({ sampleRate: SR, onUtterance: (pcm) => got.push(pcm), ...opts });
  for (let i = 0; i < signal.length; i += 128) seg.push(signal.subarray(i, i + 128));
  return { got, seg };
}

test('toPcm16k keeps a 1 kHz tone and its level, at a third of the samples', () => {
  const pcm = toPcm16k(sine(1000, 0.5, 0.5), SR);
  assert.equal(pcm.length, 8000);
  const f = Float32Array.from(pcm, (v) => v / 32768);
  const freq = dominantFrequency(f, 1000, 16000);
  assert.ok(Math.abs(freq - 1000) < 20, `got ${freq} Hz`);
  const level = rms(f.subarray(500, 7500)) * Math.SQRT2;
  assert.ok(Math.abs(level - 0.5) < 0.03, `amplitude ${level.toFixed(3)}`);
});

test('toPcm16k removes content above 8 kHz instead of folding it back', () => {
  const pcm = toPcm16k(sine(11000, 0.5, 0.5), SR);
  const f = Float32Array.from(pcm, (v) => v / 32768);
  assert.ok(rms(f.subarray(500, 7500)) < 0.5 * 0.1, `aliased level ${rms(f).toFixed(4)}`);
});

test('one phrase between silences becomes one utterance with a little lead-in', () => {
  const { got } = segment(concat(silence(0.5), sine(200, 1.0, 0.3), silence(0.8)));
  assert.equal(got.length, 1);
  const seconds = got[0].length / 16000;
  assert.ok(seconds > 1.0 && seconds < 1.5, `utterance ${seconds.toFixed(2)} s`);
  assert.ok(got[0] instanceof Int16Array);
});

test('two phrases with a clear pause become two utterances', () => {
  const { got } = segment(concat(silence(0.6), sine(200, 0.6, 0.3), silence(0.6), sine(250, 0.6, 0.3), silence(0.6)));
  assert.equal(got.length, 2);
});

test('a short click and background hiss are not sent', () => {
  const { got } = segment(concat(silence(0.3), sine(300, 0.05, 0.5), silence(0.6), sine(300, 1.0, 0.001), silence(0.3)));
  assert.equal(got.length, 0);
});

/** Ruído branco com o nível RMS pedido (dBFS). */
const noiseAt = (seconds, db, seed) => whiteNoise(seconds, 10 ** (db / 20) * Math.sqrt(3), seed);
const mixIn = (a, b) => a.map((v, i) => v + (b[i] || 0));

test('pauses over steady background noise still split the phrases', () => {
  const speech = concat(silence(0.5), sine(200, 1.0, 0.3), silence(0.5), sine(250, 1.0, 0.3), silence(0.6));
  const { got } = segment(mixIn(speech, noiseAt(speech.length / SR, -40, 3)));
  assert.equal(got.length, 2);
});

test('the first half second only measures the room, even if the mic opens with digital silence', () => {
  const { got } = segment(concat(silence(0.05), noiseAt(3, -35, 9), silence(0)), {});
  assert.equal(got.length, 0);
  const late = segment(concat(silence(0.3), sine(200, 1.0, 0.3), silence(0.6)));
  assert.equal(late.got.length, 1);
});

test('steady background noise alone (fan, hum) is not sent', () => {
  const { got, seg } = segment(noiseAt(4, -35, 5));
  seg.flush();
  assert.equal(got.length, 0);
});

/** Fala contínua simulada: tom com 4 sílabas por segundo (o volume oscila como na fala). */
const syllables = (seconds) => sine(200, seconds, 0.3).map((v, i) => v * (0.55 + 0.45 * Math.sin((2 * Math.PI * 4 * i) / SR)));

test('long nonstop speech is cut at maxMs so the delay stays bounded', () => {
  const { got, seg } = segment(concat(silence(0.6), syllables(7.0)), { maxMs: 3000 });
  seg.flush();
  assert.ok(got.length >= 3, `${got.length} utterances`);
  for (const u of got) assert.ok(u.length / 16000 <= 3.05, `utterance ${(u.length / 16000).toFixed(2)} s`);
});

test('Pcm16Decoder turns little-endian bytes into floats across odd chunk splits', () => {
  const samples = [0, 16384, -16384, 32767, -32768];
  const bytes = new Uint8Array(new Int16Array(samples).buffer);
  const d = new Pcm16Decoder();
  const out = [...d.push(bytes.subarray(0, 3)), ...d.push(bytes.subarray(3, 4)), ...d.push(bytes.subarray(4))];
  assert.deepEqual(out.map((v) => Math.round(v * 32768)), samples);
});

/** convert falso: devolve um eco do pedido em 2 pedaços, ou falha com o código dado. */
function fakeConvert(script = {}) {
  const calls = [];
  const fn = async (bytes, onChunk) => {
    const n = calls.length;
    calls.push(bytes);
    if (script[n]) throw Object.assign(new Error(script[n]), { code: script[n] });
    await new Promise((r) => setTimeout(r, 5));
    onChunk(new Uint8Array([n, 0]));
    onChunk(new Uint8Array([n, 0]));
    return { sampleRate: 24000 };
  };
  fn.calls = calls;
  return fn;
}

const pcm = (v) => new Int16Array([v, v]);
const idle = (s) => new Promise((r) => {
  const check = () => (s.busy ? setTimeout(check, 2) : r());
  check();
});

test('CloudSession converts phrases one at a time, in order', async () => {
  const convert = fakeConvert();
  const heard = [];
  const s = new CloudSession({ convert, onAudio: (f) => heard.push(Math.round(f[0] * 32768)), onError: () => {} });
  s.enqueue(pcm(1));
  s.enqueue(pcm(2));
  await idle(s);
  assert.equal(convert.calls.length, 2);
  assert.deepEqual(heard, [0, 0, 1, 1]);
});

test('CloudSession drops the oldest waiting phrase when it falls behind', async () => {
  const convert = fakeConvert();
  const s = new CloudSession({ convert, onAudio: () => {}, onError: () => {}, maxWaiting: 2 });
  for (let i = 1; i <= 5; i++) s.enqueue(pcm(i));
  await idle(s);
  const sent = convert.calls.map((b) => new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2)[0]);
  assert.deepEqual(sent, [1, 4, 5]);
});

test('CloudSession stops on a key or credit problem and keeps going after a network hiccup', async () => {
  const errors = [];
  const convert = fakeConvert({ 0: 'offline', 2: 'no_credits' });
  const s = new CloudSession({ convert, onAudio: () => {}, onError: (e) => errors.push(e.code) });
  s.enqueue(pcm(1));
  s.enqueue(pcm(2));
  s.enqueue(pcm(3));
  await idle(s);
  s.enqueue(pcm(4));
  await idle(s);
  assert.deepEqual(errors, ['offline', 'no_credits']);
  assert.equal(convert.calls.length, 3);
  s.reset();
  s.enqueue(pcm(5));
  await idle(s);
  assert.equal(convert.calls.length, 4);
});
