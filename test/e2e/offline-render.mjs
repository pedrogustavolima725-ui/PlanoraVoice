// Renderiza cada voz num OfflineAudioContext (Chromium) e confere que a saída
// é finita, audível, nunca passa de 1,0 e muda o tom como esperado.
import { openPage, check } from './browser.mjs';

const { page, errors, close } = await openPage();
try {
  const results = await page.evaluate(async () => {
    const { VOICES } = await import('/src/audio/presets.js');
    const { buildChain, loadVoiceWorklet, createLimiter } = await import('/src/audio/chain.js');
    const { PitchTracker } = await import('/src/audio/dsp/pitch-tracker.js');
    const SR = 48000;
    const seconds = 2.5;

    function vowelSaw(amp, f0 = 130) {
      const n = SR * seconds;
      const x = new Float32Array(n);
      for (let h = 1; h * f0 < 8000; h++) {
        const f = h * f0;
        const a = (1 / h) * (0.15 + Math.exp(-(((f - 700) / 350) ** 2)) + 0.6 * Math.exp(-(((f - 1200) / 400) ** 2)));
        for (let i = 0; i < n; i++) x[i] += a * Math.sin((2 * Math.PI * f * i) / SR + h);
      }
      let p = 0;
      for (const v of x) p = Math.max(p, Math.abs(v));
      for (let i = 0; i < n; i++) x[i] *= amp / p;
      return x;
    }

    const out = [];
    const inputs = [{ amp: 0.5 }, { amp: 1 }, { amp: 0.5, f0: 80, only: 'mulher' }];
    for (const { amp, f0: inputF0 = 130, only } of inputs) {
      const signal = vowelSaw(amp, inputF0);
      for (const voice of VOICES.filter((v) => v.engine !== 'cloud' && (!only || v.id === only))) {
        const ctx = new OfflineAudioContext({ numberOfChannels: 1, length: SR * seconds, sampleRate: SR });
        await loadVoiceWorklet(ctx);
        const buffer = ctx.createBuffer(1, signal.length, SR);
        buffer.copyToChannel(signal, 0);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const chain = buildChain(ctx, voice);
        const limiter = createLimiter(ctx);
        src.connect(chain.input);
        chain.output.connect(limiter.input);
        limiter.output.connect(ctx.destination);
        src.start();
        const rendered = (await ctx.startRendering()).getChannelData(0);
        let peak = 0;
        let sum = 0;
        let finite = true;
        for (const v of rendered) {
          if (!Number.isFinite(v)) finite = false;
          peak = Math.max(peak, Math.abs(v));
          sum += v * v;
        }
        const tracker = new PitchTracker({ sampleRate: SR, history: 1024 });
        const tail = rendered.subarray(SR * 1.2);
        for (let i = 0; i + 128 <= tail.length; i += 128) tracker.push(tail.subarray(i, i + 128));
        out.push({ id: voice.id, amp, inputF0, finite, peak, rms: Math.sqrt(sum / rendered.length), f0: tracker.medianHz });
        chain.dispose();
      }
    }
    return out;
  });

  const expected = { masculo: -3, maduro: -2, monstro: -7, esquilo: 12, bebe: 8 };
  for (const r of results) {
    const label = `${r.id} @${r.amp}`;
    check(r.finite, `${label}: valores não finitos`);
    check(r.peak <= 1.0, `${label}: pico ${r.peak.toFixed(3)} > 1`);
    check(r.rms > 0.01, `${label}: RMS ${r.rms.toFixed(4)} muito baixo`);
    if (r.id in expected && r.amp === 0.5 && r.inputF0 === 130) {
      const want = 130 * 2 ** (expected[r.id] / 12);
      check(Math.abs(r.f0 / want - 1) < 0.06, `${label}: f0 ${r.f0.toFixed(1)} Hz, esperado ~${want.toFixed(1)}`);
    }
    if (r.id === 'mulher' && r.amp === 0.5) {
      // Voz média (130 Hz) e voz bem grave (80 Hz): as duas chegam à faixa feminina.
      check(r.f0 > 205 && r.f0 < 265, `${label} (entrada ${r.inputF0} Hz): f0 ${r.f0.toFixed(1)} Hz fora de 205–265`);
    }
  }
  check(errors.length === 0, `erros no console: ${errors.join(' | ')}`);
  for (const r of results.filter((x) => x.amp === 0.5)) {
    console.log(`  ${(r.inputF0 === 130 ? r.id : `${r.id}@${r.inputF0}`).padEnd(10)} pico ${r.peak.toFixed(2)}  rms ${r.rms.toFixed(3)}  f0 ${r.f0.toFixed(1)} Hz`);
  }
  console.log(`offline-render: ok (${results.length} renders)`);
} finally {
  await close();
}
