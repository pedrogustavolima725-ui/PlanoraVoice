// Voz ElevenLabs de ponta a ponta, sem internet: o programa Electron de
// verdade conversa com um servidor ElevenLabs simulado (mesmas rotas e
// formatos da API). O microfone falso fala frases com pausas; o servidor
// devolve um tom de 440 Hz no lugar da voz. Confere: chave errada recusada,
// chave certa aceita, voz escolhida, frases enviadas no formato certo, a voz
// convertida (e não o microfone) saindo do programa, a chave fora da página e
// fora do disco em texto puro, e "Esquecer minha chave".
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check } from './browser.mjs';

if (process.platform === 'linux' && !process.env.DISPLAY) {
  const r = spawnSync('xvfb-run', ['-a', process.execPath, fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  process.exit(r.status ?? 1);
}

const require = createRequire(import.meta.url);
const { _electron } = require('playwright');
const root = fileURLToPath(new URL('../..', import.meta.url));
const electronPath = require(root + 'node_modules/electron');

const KEY = 'test-key-123';
const MIC_HZ = 130;
const VOICE_HZ = 440;
const work = mkdtempSync(join(tmpdir(), 'planora-el-'));
const userData = join(work, 'user-data');

/* ---------- microfone falso: frases de 1,2 s com pausas de 0,8 s ---------- */

function writeWav(file, samples, rate) {
  const data = Buffer.alloc(samples.length * 2);
  samples.forEach((v, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), i * 2));
  const h = Buffer.alloc(44);
  h.write('RIFF', 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write('WAVEfmt ', 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write('data', 36);
  h.writeUInt32LE(data.length, 40);
  writeFileSync(file, Buffer.concat([h, data]));
}

const MIC_RATE = 48000;
const mic = new Float32Array(MIC_RATE * 4);
for (let i = 0; i < mic.length; i++) {
  const t = i / MIC_RATE;
  const inPhrase = (t >= 0.8 && t < 2.0) || (t >= 2.8 && t < 4.0);
  if (!inPhrase) continue;
  const syllable = 0.65 + 0.35 * Math.sin(2 * Math.PI * 4 * t);
  const saw = 2 * ((t * MIC_HZ) % 1) - 1;
  mic[i] = 0.3 * syllable * saw;
}
const micFile = join(work, 'mic.wav');
writeWav(micFile, mic, MIC_RATE);

/* ---------- servidor ElevenLabs simulado ---------- */

const requests = [];

function field(body, name) {
  const m = body.toString('latin1').match(new RegExp(`name="${name}"\\r\\n\\r\\n([^\\r]*)\\r\\n`));
  return m ? m[1] : null;
}

function audioPart(body) {
  const text = body.toString('latin1');
  const start = text.indexOf('name="audio"');
  if (start < 0) return null;
  const dataStart = text.indexOf('\r\n\r\n', start) + 4;
  const dataEnd = text.indexOf('\r\n--', dataStart);
  return body.subarray(dataStart, dataEnd);
}

const server = createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', async () => {
    const url = new URL(req.url, 'http://localhost');
    const body = Buffer.concat(chunks);
    const keyOk = req.headers['xi-api-key'] === KEY;
    if (!keyOk) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ detail: { status: 'invalid_api_key', message: 'Invalid API key' } }));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/v2/voices') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ voices: [{ voice_id: 'voz-teste', name: 'Voz Teste', category: 'professional' }], has_more: false }));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/v1/voice-changer/voz-teste/stream') {
      const audio = audioPart(body);
      requests.push({
        outputFormat: url.searchParams.get('output_format'),
        model: field(body, 'model_id'),
        fileFormat: field(body, 'file_format'),
        audioBytes: audio ? audio.length : 0,
        contentType: req.headers['content-type'] || '',
      });
      // Devolve um tom de 440 Hz com a mesma duração, em PCM 24 kHz, aos pedaços
      // (com um corte no meio de uma amostra, como acontece na rede).
      const seconds = (audio ? audio.length : 0) / 2 / 16000;
      const n = Math.round(seconds * 24000);
      const pcm = Buffer.alloc(n * 2);
      for (let i = 0; i < n; i++) pcm.writeInt16LE(Math.round(0.4 * 32767 * Math.sin((2 * Math.PI * VOICE_HZ * i) / 24000)), i * 2);
      res.writeHead(200, { 'content-type': 'audio/pcm' });
      const cut = [0, 1001, Math.floor(n / 2) * 2 + 1, pcm.length];
      for (let i = 0; i + 1 < cut.length; i++) {
        res.write(pcm.subarray(cut[i], cut[i + 1]));
        await new Promise((r) => setTimeout(r, 30));
      }
      res.end();
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ detail: { status: 'not_found', message: 'not found' } }));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const baseUrl = `http://127.0.0.1:${server.address().port}`;

/* ---------- análise ---------- */

function goertzel(samples, rate, hz) {
  const w = (2 * Math.PI * hz) / rate;
  const coeff = 2 * Math.cos(w);
  let s1 = 0;
  let s2 = 0;
  for (const x of samples) {
    const s0 = x + coeff * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return (s1 * s1 + s2 * s2 - coeff * s1 * s2) / samples.length;
}

/* ---------- programa ---------- */

const app = await _electron.launch({
  executablePath: electronPath,
  args: [root, '--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${micFile}`],
  cwd: root,
  env: { ...process.env, PLANORA_ELEVENLABS_URL: baseUrl, PLANORA_USER_DATA: userData },
});
const errors = [];
try {
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  // Guarda o nó de saída do limitador (o que vai para a saída escolhida).
  await win.addInitScript(() => {
    const orig = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...rest) {
      if (dest instanceof MediaStreamAudioDestinationNode) window.__limiterOut = this;
      return orig.call(this, dest, ...rest);
    };
  });
  await win.reload();
  await win.waitForSelector('html[data-engine="running"]', { state: 'attached', timeout: 20000 });
  check(await win.isHidden('#el-bar'), 'a barra da ElevenLabs não deveria aparecer em outra voz');

  // Sem conta conectada, o card abre a janelinha e não troca a voz ainda.
  await win.click('button[data-voice="elevenlabs"]');
  await win.waitForSelector('#el-dialog[open]', { timeout: 5000 });
  check((await win.getAttribute('button[data-voice="elevenlabs"]', 'aria-pressed')) === 'false', 'trocou a voz antes de conectar');

  // Chave errada: recusada, com explicação.
  await win.fill('#el-key', 'chave-errada');
  await win.click('#el-connect');
  await win.waitForSelector('#el-status.warn', { timeout: 5000 });
  const refused = await win.textContent('#el-status');
  check(/recusou/.test(refused), `mensagem da chave errada: ${refused}`);
  check(await win.isHidden('#el-voice-step'), 'mostrou vozes com chave errada');

  // Chave certa (Enter): lista as vozes da conta.
  await win.fill('#el-key', KEY);
  await win.press('#el-key', 'Enter');
  await win.waitForSelector('#el-voice-step:not([hidden])', { timeout: 5000 });
  check(await win.isVisible('#el-dialog'), 'o Enter fechou a janelinha');
  const options = await win.$$eval('#el-voice option', (o) => o.map((x) => [x.value, x.textContent]));
  check(JSON.stringify(options) === JSON.stringify([['voz-teste', 'Voz Teste']]), `vozes: ${JSON.stringify(options)}`);
  check((await win.inputValue('#el-key')) === '', 'a chave ficou no campo depois de conectar');

  await win.click('#el-save');
  await win.waitForSelector('#el-dialog:not([open])', { state: 'attached', timeout: 5000 });
  check((await win.getAttribute('button[data-voice="elevenlabs"]', 'aria-pressed')) === 'true', 'a voz ElevenLabs não ficou ativa');
  check(await win.isVisible('#el-bar'), 'a barra da ElevenLabs não apareceu');
  check((await win.textContent('#el-voice-name')) === 'Voz Teste', 'nome da voz na barra');

  // A chave nunca volta para a página.
  const pageStatus = await win.evaluate(() => window.planora.elevenlabs.status());
  check(pageStatus.configured === true, `status: ${JSON.stringify(pageStatus)}`);
  check(!JSON.stringify(pageStatus).includes(KEY), 'a chave voltou para a página');

  // Grava 7 s da saída: frases convertidas (440 Hz), sem o microfone (130 Hz).
  const out = await win.evaluate(async () => {
    const src = window.__limiterOut;
    const ctx = src.context;
    const sp = ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    sp.onaudioprocess = (e) => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(sp);
    sp.connect(ctx.destination);
    await new Promise((r) => setTimeout(r, 7000));
    sp.disconnect();
    const all = [];
    for (const c of chunks) all.push(...c);
    return { rate: ctx.sampleRate, samples: all };
  });
  const samples = Float32Array.from(out.samples);
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  const e440 = goertzel(samples, out.rate, VOICE_HZ);
  const e130 = goertzel(samples, out.rate, MIC_HZ);
  console.log(`  pedidos: ${requests.length}, pico ${peak.toFixed(2)}, energia 440/130 Hz = ${(e440 / (e130 + 1e-12)).toFixed(0)}x`);

  check(requests.length >= 2, `esperava 2+ frases enviadas, foram ${requests.length}`);
  for (const r of requests) {
    check(r.model === 'eleven_multilingual_sts_v2', `model_id ${r.model}`);
    check(r.fileFormat === 'pcm_s16le_16', `file_format ${r.fileFormat}`);
    check(r.outputFormat === 'pcm_24000', `output_format ${r.outputFormat}`);
    check(r.contentType.startsWith('multipart/form-data; boundary='), `content-type ${r.contentType}`);
    const seconds = r.audioBytes / 2 / 16000;
    check(r.audioBytes % 2 === 0 && seconds > 0.8 && seconds < 2.2, `frase de ${seconds.toFixed(2)} s`);
  }
  check(peak > 0.1, `a voz convertida não saiu do programa (pico ${peak})`);
  check(e440 > 20 * e130, `a saída não é a voz convertida (440 Hz ${e440}, microfone ${e130})`);

  // No disco: voz escolhida, chave nunca em texto puro.
  const saved = readFileSync(join(userData, 'elevenlabs.json'), 'utf8');
  check(!saved.includes(KEY), 'a chave foi gravada em texto puro');
  check(JSON.parse(saved).voice.id === 'voz-teste', `arquivo: ${saved}`);

  // Esquecer minha chave: volta para Normal e apaga o arquivo.
  await win.click('#el-open');
  await win.waitForSelector('#el-dialog[open]', { timeout: 5000 });
  await win.waitForSelector('#el-voice-step:not([hidden])', { timeout: 5000 });
  await win.click('#el-forget');
  await win.waitForSelector('#el-status.ok', { timeout: 5000 });
  await win.click('#el-close');
  check((await win.getAttribute('button[data-voice="normal"]', 'aria-pressed')) === 'true', 'não voltou para Normal');
  check(!existsSync(join(userData, 'elevenlabs.json')), 'o arquivo da chave não foi apagado');
  check((await win.evaluate(() => window.planora.elevenlabs.status())).hasKey === false, 'a chave continuou na memória');

  check(errors.length === 0, `erros no console: ${errors.join(' | ')}`);
  console.log('electron-elevenlabs: ok');
} finally {
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  await app.close().catch(() => {});
  server.close();
  rmSync(work, { recursive: true, force: true });
}
