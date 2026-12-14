# PlanoraVoice Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Programa de desktop para Windows que troca a voz do microfone em tempo real (12 vozes) e a entrega a jogos/ligações via VB-Cable, com instalação do cabo e troca do microfone padrão automáticas.

**Architecture:** Electron. A página (HTML/CSS/JS puros, ES modules) roda o motor na Web Audio API: um AudioWorklet faz gate + detecção de tom + vocoder de fase com tom/formante independentes + casamento de timbre; nós nativos fazem o resto dos efeitos; `AudioContext.setSinkId` escolhe a saída. O processo principal cuida de janela/bandeja, permissões, protocolo `app://`, troca do microfone padrão do Windows (PowerShell + `IPolicyConfig`) e instalação do VB-Cable.

**Tech Stack:** Node 22, Electron 45, electron-builder 26 (NSIS), `node:test`, Playwright (global, só para testes locais), PowerShell 5.1 / C# 5 (Add-Type), GitHub Actions `windows-latest`.

**Spec:** `docs/superpowers/specs/2026-12-14-planoravoice-design.md`

## Global Constraints

- Interface toda em português do Brasil.
- Painel só com: grade de vozes, microfone, saída, "Modificador ligado", "Ouvir minha voz" (+ medidor de nível e aviso do VB-Cable).
- 12 vozes, nesta ordem e com estes ids: `normal` Normal, `mulher` Mulher, `masculo` Homem Másculo, `maduro` Homem Maduro, `bebe` Bebê, `alien` Alien, `banana` Banana, `robo` Robô, `monstro` Monstro, `esquilo` Esquilo, `demonio` Demônio, `radio` Rádio.
- Mulher: tom-alvo = mediana da amostra (≈ 235 Hz), formante ×1,17, casamento de timbre ±8 dB, +9 st antes de medir.
- `AudioContext` 48 kHz, `latencyHint: 'interactive'`; vocoder FFT 1024, hop 256.
- getUserMedia com `echoCancellation`, `noiseSuppression`, `autoGainControl` = false; captura sempre por deviceId real, nunca `default`/`communications`, nunca um "CABLE Output".
- Limitador no fim de toda cadeia; saída nunca > 0 dBFS.
- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `backgroundThrottling: false`.
- O mp3 da amostra não entra no repositório nem no instalador; só `src/audio/profiles/mulher.js`.
- VB-Cable baixado de vb-audio.com e instalador da VB-Audio visível (sem modo silencioso).
- PowerShell/C# compatível com Windows PowerShell 5.1 (C# 5: sem `$""`, sem `out var`).

## Review Focus

1. Sem VB-Cable e sem saída salva → saída "Nenhuma" (mudo), nunca os alto-falantes padrão (microfonia). Teste em Task 6 (`pickOutput`).
2. Microfone padrão do Windows já é o cabo ao abrir (fechou de forma inesperada) → restaura o original salvo e nunca captura do cabo. Testes em Task 7 (`DefaultMicManager` recuperação) e Task 6 (`pickInput` nunca devolve cabo).
3. Dispositivo salvo desconectado → volta ao microfone real padrão / ao cabo / a "Nenhuma" e avisa. Teste em Task 6.
4. Entrada em volume máximo nas vozes mais pesadas (Demônio, Rádio) → saída finita e ≤ 1,0. Testes em Task 2 (vocoder com ruído cheio) e Task 5 (render offline de todas as vozes).
5. Sair pela bandeja, fechar a janela ou sair duas vezes → microfone real restaurado exatamente uma vez. Teste em Task 7 (`restore` idempotente).

---

## File Structure

```
package.json                         scripts, deps, config do electron-builder
electron/main.js                     ciclo de vida, janela, bandeja, app://, permissões, IPC
electron/preload.cjs                 window.planora (contextBridge)
electron/default-mic.js              DefaultMicManager (lógica pura + runner injetável)
electron/powershell.js               runPowerShell(script, args) → stdout JSON
electron/windows/audio-policy.ps1    list / set de dispositivos de captura (IPolicyConfig)
electron/windows/install-vbcable.ps1 detecta, baixa, extrai, abre instalador da VB-Audio
build/installer.nsh                  customInstall → install-vbcable.ps1
build/icon.png, src/assets/tray.png  ícones gerados
src/index.html, src/styles.css, src/app.js   painel
src/audio/devices.js                 escolha de dispositivos (pura)
src/audio/presets.js                 VOICES (dados)
src/audio/effects.js                 curvas/IR puras (distorção, reverb)
src/audio/chain.js                   loadVoiceWorklet, buildChain
src/audio/engine.js                  VoiceEngine
src/audio/worklet/voice-processor.js AudioWorkletProcessor 'voice-processor'
src/audio/dsp/fft.js                 FFT radix-2
src/audio/dsp/pitch-shifter.js       PitchShifter (vocoder de fase + formante)
src/audio/dsp/pitch-tracker.js       PitchTracker (YIN + mediana)
src/audio/dsp/noise-gate.js          NoiseGate
src/audio/dsp/timbre.js              BANDS, bandPowers, computeProfile, TimbreMatcher
src/audio/profiles/mulher.js         perfil gerado da amostra
scripts/analyze-voice.mjs            gera o perfil (ffmpeg + dsp)
scripts/make-icons.mjs               gera os PNGs (Playwright)
test/*.test.js                       unitários (node:test)
test/e2e/*.mjs                       Playwright: render offline, painel, Electron
.github/workflows/build-windows.yml  testes + smoke PowerShell + instalador
README.md                            guia em português
```

### Task 1: Base do projeto + FFT

**Files:** Create `package.json`, `.gitignore`, `src/audio/dsp/fft.js`, `test/fft.test.js`

**Interfaces:** Produces `class FFT { constructor(n: power of 2); transform(re: Float64Array, im: Float64Array, inverse = false): void }` — in-place; inverse divide por n.

- [ ] `package.json`: `"type": "module"`, `"main": "electron/main.js"`, scripts `test` = `node --test test/`, `start` = `electron .`, `test:e2e` = `node test/e2e/run-all.mjs`, `dist` = `electron-builder --win nsis --x64 --publish never`; devDeps `electron@^45`, `electron-builder@^26`.
- [ ] Testes: `forward of a cosine at bin 5 puts n/2 in re[5] and re[n-5]`; `inverse(forward(x)) === x within 1e-9` (n=1024, sinal aleatório); throws for n not power of 2.
- [ ] Rodar `npm test` → FAIL; implementar (tabelas de twiddle e bit-reverse pré-calculadas); rodar → PASS; commit.

### Task 2: PitchShifter (vocoder de fase com formante independente)

**Files:** Create `src/audio/dsp/pitch-shifter.js`, `test/pitch-shifter.test.js`

**Interfaces:**
- Consumes `FFT`.
- Produces `class PitchShifter { constructor({ sampleRate, fftSize = 1024, oversample = 4 }); pitchRatio = 1; formantRatio = 1; formantFollow = false; binGain: Float32Array(N/2+1) (1s); spectrum: Float32Array(N/2+1) (potência pós-deslocamento, antes de binGain); onFrame: ((shifter) => void) | null; get latency(): number (= N - hop); get frequencyPerBin(): number; process(input: Float32Array, output: Float32Array): void }`.

Algoritmo por quadro (Bernsee smbPitchShift + envelope cepstral): análise com janela Hann → magnitude e frequência verdadeira por bin; se `!formantFollow && formantRatio !== 1 || pitchRatio !== 1`: envelope = exp(FFT(lifter(IFFT(log(mag+1e-9))))) com lifter mantendo quefrências < `round(0.0015*sr)`; espectro plano = mag/env; deslocar bins (`k → round(k*pitchRatio)`, freq × pitchRatio); multiplicar por `env(k / formantRatio)` (interpolação linear, clamp no último bin) — com `formantFollow` não achatar nem reaplicar; guardar `spectrum`; aplicar `binGain`; síntese por acumulação de fase; overlap-add. `onFrame` é chamado antes da síntese de cada quadro.

- [ ] Testes (sr 48000): `ratio 2 moves a 220 Hz sine to ~440 Hz` (pico do espectro da saída após 0,2 s entre 430–450 Hz); `ratio 0.5 moves 400 Hz to ~200 Hz`; `formant 1.25 moves the envelope peak of a synthetic vowel up ~25% while keeping f0` (dente de serra 150 Hz filtrado com ressonância em 800 Hz → pico de envelope 950–1050 Hz, f0 150±5); `ratio 1 / formant 1 is near-identity after latency` (correlação > 0,99); `silence in → zeros out, no NaN`; `full-scale white noise in → finite output, peak < 4` (o limitador vem depois).
- [ ] FAIL → implementar → PASS → commit.

### Task 3: PitchTracker + NoiseGate

**Files:** Create `src/audio/dsp/pitch-tracker.js`, `src/audio/dsp/noise-gate.js`, `test/pitch-tracker.test.js`, `test/noise-gate.test.js`

**Interfaces:**
- `class PitchTracker { constructor({ sampleRate, decimation = 4, window = 512, minHz = 70, maxHz = 500, history = 256 }); push(block: Float32Array): void; get lastHz(): number (0 se sem voz); get medianHz(): number (0 até ≥ 20 medidas); get voicedCount(): number }` — YIN (limiar 0,15, interpolação parabólica) a cada 64 amostras decimadas; ignora janelas com RMS < 0,01.
- `class NoiseGate { constructor({ sampleRate, openDb = -50, closeDb = -56, holdMs = 100, attackMs = 2, releaseMs = 80 }); process(buf: Float32Array): void (in-place); get isOpen(): boolean }`.

- [ ] Testes: `tracks a 150 Hz sawtooth within 2 Hz`; `tracks 240 Hz sine within 3 Hz`; `median of 120 Hz then 200 Hz segments reflects the longer one`; `noise at -70 dBFS returns lastHz 0`; gate: `stays closed on -70 dB noise (output RMS < 1e-4)`, `opens on -20 dB tone (output ≈ input after attack)`, `holds then releases without clicks (max sample-to-sample step < 0.05 on a 200 Hz tone)`.
- [ ] FAIL → implementar → PASS → commit.

### Task 4: Timbre (perfil da amostra + casamento)

**Files:** Create `src/audio/dsp/timbre.js`, `scripts/analyze-voice.mjs`, `src/audio/profiles/mulher.js`, `test/timbre.test.js`

**Interfaces:**
- `BANDS: number[]` = centros de 1/3 de oitava 100…8000 Hz (20 valores: 100,125,160,200,250,315,400,500,630,800,1000,1250,1600,2000,2500,3150,4000,5000,6300,8000).
- `bandPowers(power: Float32Array, frequencyPerBin: number): Float64Array(20)` — soma de potência por banda (limites geométricos entre centros).
- `computeProfile(signal: Float32Array, sampleRate: number): { pitchHz: number, bands: number[] }` — STFT 1024/256 com Hann, média de potência só em quadros com voz (RMS > 0,02), em dB normalizado para média 0; `pitchHz` = mediana do `PitchTracker`.
- `class TimbreMatcher { constructor({ target: number[], frequencyPerBin, bins, maxDb = 8, strength = 0.8, timeConstantFrames = 750 }); update(power: Float32Array, voiced: boolean): void; fillBinGains(out: Float32Array): void; get correctionDb(): Float64Array }` — média exponencial só com `voiced`, correção = clamp(strength·(alvo − atual)), suavizada entre bandas vizinhas [0.25,0.5,0.25], entra em rampa nos primeiros 100 quadros; ganho por bin por interpolação em log-frequência, 1 fora de 100–8000 Hz.
- `src/audio/profiles/mulher.js`: `export const MULHER_PROFILE = { pitchHz, bands }`, gerado por `node scripts/analyze-voice.mjs <arquivo> > src/audio/profiles/mulher.js` (decodifica com `ffmpeg -ac 1 -ar 48000 -f f32le`).

- [ ] Testes: `bandPowers puts a 1 kHz sine in band 1000`; `computeProfile of white noise is roughly flat` (|banda| < 4 dB entre 200–6300); `matcher drives a tilted spectrum toward a flat target` (após 1500 quadros, erro médio cai > 50%); `correction is clamped to ±8 dB`; `no correction before any voiced frame` (ganhos = 1).
- [ ] FAIL → implementar → PASS; gerar o perfil a partir da amostra enviada (`pitchHz` deve dar 225–245); commit.

### Task 5: Vozes, efeitos, worklet e cadeia

**Files:** Create `src/audio/presets.js`, `src/audio/effects.js`, `src/audio/worklet/voice-processor.js`, `src/audio/chain.js`, `test/presets.test.js`, `test/effects.test.js`, `test/e2e/server.mjs`, `test/e2e/offline-render.mjs`

**Interfaces:**
- `VOICES: Voice[]`, `getVoice(id): Voice` (desconhecido → `normal`). `Voice = { id, name, icon (emoji), color (css), description, engine: 'dsp', voice?: { pitch (st), formant (número ou 'follow'), targetHz?, timbre?: number[], vibrato?: { rate, depth (st) } }, layers?: [{ pitch, formant, gain }], filters?: [{ type, frequency, Q?, gain? }], distortion?: { amount }, ringMod?: { frequency, mix }, comb?: { delay, feedback, mix }, chorus?: { rate, depth, delay, mix }, echo?: { delay, feedback, mix }, reverb?: { seconds, decay, mix, tone: 'dark'|'bright' }, gain?: number }`. Valores de partida = tabela do spec (Robô e Rádio com `voice: { pitch: 0, formant: 1 }` só pelo gate).
- `makeDistortionCurve(amount: number, samples = 2048): Float32Array` (soft-clip `(1+k)x/(1+k|x|)`, ímpar, |y| ≤ 1); `makeImpulseResponse(sampleRate, seconds, decay, tone, seed = 1): Float32Array` (ruído com PRNG determinístico × exp(−decay·t), 'dark' = passa-baixa de um polo).
- Worklet `'voice-processor'` (`processorOptions` = `Voice.voice` + `gate: boolean`): gate → tracker (se `targetHz`) → shifter (bypass sem latência quando pitch 0, formante 1, sem vibrato/alvo); por quadro: `pitchRatio = base × 2^(vibrato)`; com `targetHz`, `base` = suavização (τ 0,3 s) de clamp(targetHz / medianHz, 1, 2^(14/12)), começando em 2^(pitch/12); com `timbre`, `TimbreMatcher.update(shifter.spectrum, gate.isOpen)` e `fillBinGains(shifter.binGain)`.
- `loadVoiceWorklet(ctx: BaseAudioContext, baseUrl?: string): Promise<void>`; `buildChain(ctx, voice): { input: AudioNode, output: AudioNode, dispose(): void }` — ordem: worklet(s) em paralelo → filtros → distorção → anel → pente → chorus → eco → reverb → ganho.

- [ ] Testes unitários: `has the 12 voices in spec order with unique ids`; `every voice has name, icon, color, description, engine 'dsp'`; `mulher uses MULHER_PROFILE pitch and timbre, formant 1.17, pitch 9`; `esquilo formant is 'follow'`; `getVoice('x') returns normal`; `distortion curve is odd and bounded`; `impulse response is deterministic for the same seed and decays (last 10% RMS < first 10% RMS / 10)`.
- [ ] Teste e2e `offline-render.mjs` (Chromium do Playwright, página servida por `server.mjs`): para cada voz, `OfflineAudioContext` 48 kHz, entrada = dente de serra 130 Hz com envelope de vogal a −6 dBFS e outra a 0 dBFS, passa por `buildChain` + `DynamicsCompressor` limitador igual ao do motor; esperado: todas finitas, pico ≤ 1,0, RMS > 0,01; f0 de saída (PitchTracker) ≈ 130·2^(st/12) ±6% para `masculo`, `maduro`, `monstro`, `esquilo`, `bebe`; `mulher` entre 205–265 Hz.
- [ ] FAIL → implementar → PASS → commit.

### Task 6: Dispositivos, motor e painel

**Files:** Create `src/audio/devices.js`, `src/audio/engine.js`, `src/index.html`, `src/styles.css`, `src/app.js`, `test/devices.test.js`, `test/e2e/panel.mjs`

**Interfaces:**
- `normalizeLabel(label): string` (remove sufixo USB ` (abcd:1234)`, prefixos `Padrão - `/`Default - `/`Comunicação - `/`Communications - `, espaços); `isCable(label): boolean` (/VB-Audio|CABLE (Input|Output)/i); `realDevices(list): MediaDeviceInfo[]` (sem `default`/`communications`); `pickInput(inputs, { savedId, originalName }): string|null` — salvo se existir e não for cabo → nome original → primeiro não-cabo → null; `pickOutput(outputs, { savedId }): { id: string|null, reason: 'saved'|'cable'|'none' }` — salvo se existir → primeiro "CABLE Input" → `null`; `findDefaultOutputLabel(outputs): string|null`.
- `class VoiceEngine { constructor({ baseUrl }); start({ inputId, outputId, voiceId, enabled, monitor }): Promise<void>; setInput(id): Promise<void>; setOutput(id|null): Promise<void>; setVoice(id): void; setEnabled(on): void; setMonitor(on): Promise<void>; getInputLevel(): number (0..1); stop(): Promise<void> }` — saída `null` → `ctx.setSinkId({ type: 'none' })`; troca de voz com rampa de 15 ms; monitor = segundo `AudioContext` na saída padrão via `MediaStreamDestination`.
- `window.planora` (ou stub no navegador): `{ isElectron, micSetup(): Promise<{ switched, originalName, cablePresent }>, installVBCable(): Promise<{ status: 'installed'|'already'|'failed'|'cancelled', message? }> }`.
- Painel: topo (logo, interruptores "Ouvir minha voz" e "Modificador"), grade de 12 cartões `button[aria-pressed]` com `data-voice`, barra inferior com `select#input` + medidor, `select#output` (com opção "Nenhuma"), linha de status, faixa do VB-Cable (`#vbcable-banner`) quando não há cabo, faixa de erro de microfone. Estado salvo em `localStorage['planoravoice:v1']`.

- [ ] Testes unitários: `pickOutput without cable or saved returns null` (Review 1); `pickOutput prefers saved, then CABLE Input`; `pickOutput with stale savedId falls back to cable` (Review 3); `pickInput never returns a cable even if saved` (Review 2); `pickInput uses originalName matched by normalized label (USB suffix)`; `pickInput with stale savedId falls back to original mic` (Review 3); `normalizeLabel strips 'Padrão - ' and '(0bda:5689)'`.
- [ ] e2e `panel.mjs` (Chromium com mic falso): 12 cartões; clicar "Robô" marca `aria-pressed=true` e só ele; `#input` tem ≥ 1 opção; `#output` contém "Nenhuma"; faixa do VB-Cable visível (não há cabo); recarregar mantém a voz escolhida; sem erros no console.
- [ ] FAIL → implementar → PASS → commit.

### Task 7: Casca Electron, microfone padrão e VB-Cable

**Files:** Create `electron/main.js`, `electron/preload.cjs`, `electron/default-mic.js`, `electron/powershell.js`, `electron/windows/audio-policy.ps1`, `electron/windows/install-vbcable.ps1`, `test/default-mic.test.js`, `test/e2e/electron-smoke.mjs`

**Interfaces:**
- `runPowerShell(scriptPath, args: string[], { timeoutMs = 120000 }): Promise<any>` — `powershell.exe -NoProfile -ExecutionPolicy Bypass -File`, devolve o JSON da última linha do stdout.
- `audio-policy.ps1 list` → `[{ id, name, isDefault, isDefaultComm }]` (captura, ativos); `audio-policy.ps1 set <id> <all|console|comm>` → `{ ok: true }`.
- `install-vbcable.ps1 [-CheckOnly]` → `{ status: 'already'|'missing'|'installed'|'failed'|'cancelled', message? }`.
- `class DefaultMicManager { constructor({ runner: { list(): Promise<Device[]>, set(id, role): Promise<void> } | null, stateFile, fs = node:fs/promises }); takeOver(): Promise<{ switched, originalName, cablePresent }>; restore(): Promise<boolean> }` — `takeOver` idempotente: se há arquivo de estado de execução anterior, `restore()` primeiro; sem cabo → não troca; se o padrão já é o cabo sem estado → original = primeiro não-cabo; salva `{ consoleId, commId, name }` antes de trocar; `set(cable,'all')`. `restore` aplica console e comm, apaga o estado, devolve `false` sem estado (idempotente). `runner: null` (fora do Windows) → no-op.
- `main.js`: `app://` com `protocol.handle` servindo `src/` (bloqueia `..`), janela 1000×680 (mín 760×560, fundo `#0b0d17`, sem menu), bandeja (Abrir / Sair; fechar janela = esconder), instância única, permissões `media` e `speaker-selection` só para `app://`, IPC `planora:mic-setup` e `planora:install-vbcable`, `before-quit` espera `restore()` (timeout 8 s) uma única vez.

- [ ] Testes `default-mic.test.js` (runner falso + fs em memória): `takeOver switches to CABLE Output and saves state`; `takeOver without cable does not switch`; `takeOver after a crash restores the saved original first` (Review 2); `when the default already is the cable and there is no state, original is the first real mic`; `restore twice applies once` (Review 5); `null runner is a no-op`.
- [ ] e2e `electron-smoke.mjs` (`xvfb-run`, `_electron` do Playwright, flags de mic falso): janela abre, 12 cartões, `window.planora.isElectron === true`, sem erros; sair encerra o processo.
- [ ] FAIL → implementar → PASS → commit. Os `.ps1` são verificados no CI (Task 8).

### Task 8: Ícones, instalador, CI e guia

**Files:** Create `scripts/make-icons.mjs`, `build/icon.png`, `src/assets/tray.png`, `build/installer.nsh`, `.github/workflows/build-windows.yml`, `README.md`; Modify `package.json` (bloco `build`)

- [ ] `build` do electron-builder: `appId com.planoravoice.app`, `productName PlanoraVoice`, `files` [`electron/**`, `src/**`, `package.json`], `extraResources` [{ from: `electron/windows`, to: `windows` }], `win.target` nsis x64, `win.icon build/icon.png`, `nsis` { `oneClick: true`, `perMachine: false`, `include: build/installer.nsh`, `artifactName: PlanoraVoice-Setup-${version}.exe`, `runAfterFinish: true` }.
- [ ] `installer.nsh`: `!macro customInstall` → `nsExec::ExecToLog` do `install-vbcable.ps1` em `$INSTDIR\resources\windows`.
- [ ] Workflow (push em `claude/**` e `workflow_dispatch`, `windows-latest`): `npm ci`, `npm test`, `powershell -File electron/windows/audio-policy.ps1 list` (deve imprimir JSON válido), `install-vbcable.ps1 -CheckOnly` (deve imprimir JSON válido), `npm run dist`, upload do `.exe` como artefato `PlanoraVoice-Setup`.
- [ ] README em português: baixar o instalador (aba Actions → artefato), aviso do SmartScreen, instalação do VB-Cable, configuração do Discord/jogos/WhatsApp ("Padrão" ou "CABLE Output"), como usar o painel.
- [ ] Push; acompanhar o workflow pelo `gh api` até passar; commit de correções se falhar.
