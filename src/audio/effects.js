// Curvas e respostas de impulso usadas pela cadeia de efeitos (funções puras).

/** Soft-clip (1+k)x / (1+k|x|): ímpar, monotônico, |y| ≤ 1. */
export function makeDistortionCurve(amount, samples = 2048) {
  const k = Math.max(0, amount);
  const curve = new Float32Array(samples);
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  return curve;
}

/** Limitador final: identidade até |x| = 0,9, depois satura suavemente até 1. */
export function makeClipperCurve(samples = 4097) {
  const curve = new Float32Array(samples);
  const knee = 0.9;
  const room = 1 - knee;
  for (let i = 0; i < samples; i++) {
    const x = (i / (samples - 1)) * 2 - 1;
    const a = Math.abs(x);
    const y = a <= knee ? a : knee + room * Math.tanh((a - knee) / room);
    curve[i] = Math.sign(x) * Math.min(1, y);
  }
  return curve;
}

/**
 * Resposta de impulso sintética para reverb: ruído determinístico com queda
 * exponencial. tone 'dark' passa por um passa-baixa de um polo.
 */
export function makeImpulseResponse(sampleRate, seconds, decay, tone = 'bright', seed = 1) {
  const n = Math.max(1, Math.round(seconds * sampleRate));
  const ir = new Float32Array(n);
  let s = seed >>> 0 || 1;
  let lp = 0;
  const fadeIn = Math.round(0.002 * sampleRate);
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    let v = (s / 4294967296) * 2 - 1;
    if (tone === 'dark') {
      lp += 0.2 * (v - lp);
      v = lp * 2;
    }
    const t = i / sampleRate;
    const env = Math.exp(-decay * t) * Math.min(1, i / fadeIn);
    ir[i] = v * env;
  }
  return ir;
}
