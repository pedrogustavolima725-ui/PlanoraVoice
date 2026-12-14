// Painel do PlanoraVoice: grade de vozes, microfone, saída e interruptores.

import { VOICES, getVoice } from './audio/presets.js';
import { VoiceEngine } from './audio/engine.js';
import { isCable, normalizeLabel, pickInput, pickOutput, realDevices } from './audio/devices.js';

const STORE_KEY = 'planoravoice:v1';

// No programa (Electron) o preload expõe window.planora; no navegador, um stub.
const bridge = window.planora || {
  isElectron: false,
  micSetup: async () => ({ switched: false, originalName: null, cablePresent: false }),
  installVBCable: async () => ({ status: 'failed', message: 'A instalação automática só funciona no programa para Windows.' }),
};

const $ = (id) => document.getElementById(id);
const els = {
  voices: $('voices'),
  current: $('current-voice'),
  input: $('input'),
  output: $('output'),
  monitor: $('monitor'),
  enabled: $('enabled'),
  status: $('status'),
  meter: $('meter-fill'),
  liveText: $('live-text'),
  vbBanner: $('vbcable-banner'),
  vbText: $('vbcable-text'),
  vbButton: $('install-vbcable'),
  error: $('error-banner'),
  elBar: $('el-bar'),
  elVoiceName: $('el-voice-name'),
  elOpen: $('el-open'),
  elDialog: $('el-dialog'),
  elKey: $('el-key'),
  elConnect: $('el-connect'),
  elVoiceStep: $('el-voice-step'),
  elVoice: $('el-voice'),
  elSave: $('el-save'),
  elStatus: $('el-status'),
  elForget: $('el-forget'),
  elClose: $('el-close'),
};

// ElevenLabs: a página só manda frases e recebe a voz convertida; a chave
// fica no processo principal (window.planora.elevenlabs).
const el = bridge.elevenlabs || null;
let elStatus = { configured: false, hasKey: false, voice: null, keySaved: false };
let converting = 0;
let cloudErrorShown = false;

const engine = new VoiceEngine({ cloud: { convert: cloudConvert, onError: onCloudError } });
let state = loadState();
let micInfo = { switched: false, originalName: null, cablePresent: false };
let devices = { inputs: [], outputs: [] };

function loadState() {
  const defaults = { voiceId: 'normal', inputId: null, outputId: null, enabled: true, monitor: false };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(STORE_KEY) || '{}') };
  } catch {
    return defaults;
  }
}

function saveState() {
  localStorage.setItem(STORE_KEY, JSON.stringify(state));
}

function setEngineState(value, text) {
  document.documentElement.dataset.engine = value;
  els.liveText.textContent = text;
}

function showError(message) {
  els.error.textContent = message;
  els.error.hidden = !message;
}

/* ---------- vozes ---------- */

function renderVoices() {
  const frag = document.createDocumentFragment();
  for (const v of VOICES) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'voice';
    b.dataset.voice = v.id;
    b.style.setProperty('--c', v.color);
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = '<span class="badge" aria-hidden="true"></span><span class="name"></span><span class="desc"></span>';
    b.querySelector('.badge').textContent = v.icon;
    b.querySelector('.name').textContent = v.name;
    b.querySelector('.desc').textContent = v.description;
    b.addEventListener('click', () => selectVoice(v.id));
    frag.append(b);
  }
  els.voices.replaceChildren(frag);
}

function markVoice() {
  for (const b of els.voices.querySelectorAll('button[data-voice]')) {
    b.setAttribute('aria-pressed', String(b.dataset.voice === state.voiceId));
  }
  els.current.textContent = getVoice(state.voiceId).name;
}

function selectVoice(id) {
  const voice = getVoice(id);
  if (voice.engine === 'cloud' && !elStatus.configured) {
    if (!el) {
      showError('A voz da ElevenLabs só funciona no programa para Windows.');
      return;
    }
    openElDialog();
    return;
  }
  state.voiceId = voice.id;
  saveState();
  markVoice();
  updateElBar();
  engine.setVoice(state.voiceId);
  engine.resume();
}

/* ---------- ElevenLabs ---------- */

const EL_MESSAGES = {
  invalid_key: 'A ElevenLabs recusou essa chave. Confira se copiou a chave inteira (ela começa com “sk_”).',
  no_credits: 'Acabaram os créditos da sua conta ElevenLabs. Recarregue no site da ElevenLabs ou escolha outra voz.',
  missing_permission: 'Essa chave não tem permissão para o Voice Changer ou para as vozes. Crie outra chave com essas permissões liberadas.',
  voice_not_found: 'Essa voz não está mais na sua conta ElevenLabs. Escolha outra em “Trocar voz ou chave”.',
  not_configured: 'Conecte sua conta ElevenLabs para usar essa voz.',
  offline: 'Sem conexão com a ElevenLabs. Confira a internet; a próxima frase tenta de novo.',
  busy: 'A ElevenLabs está recebendo muitos pedidos ao mesmo tempo. A próxima frase tenta de novo.',
  bad_request: 'A ElevenLabs não aceitou o áudio dessa frase. A próxima frase tenta de novo.',
  server: 'A ElevenLabs teve um problema agora. A próxima frase tenta de novo.',
};
const elMessage = (code) => EL_MESSAGES[code] || EL_MESSAGES.server;

async function cloudConvert(bytes, onChunk) {
  converting++;
  setEngineState('running', 'Convertendo…');
  try {
    const r = await el.convert(bytes, onChunk);
    if (r && r.error) throw Object.assign(new Error(r.error.message), { code: r.error.code });
    if (cloudErrorShown) {
      cloudErrorShown = false;
      showError('');
    }
  } finally {
    converting--;
    if (!converting) setEngineState('running', 'Ligado');
  }
}

function onCloudError(err) {
  console.warn('elevenlabs', err);
  cloudErrorShown = true;
  showError(`Voz da ElevenLabs: ${elMessage(err && err.code)}`);
}

function updateElBar() {
  els.elBar.hidden = state.voiceId !== 'elevenlabs';
  els.elVoiceName.textContent = elStatus.voice ? elStatus.voice.name : 'nenhuma';
}

function setElStatus(text, kind = '') {
  els.elStatus.textContent = text;
  els.elStatus.className = `dialog-status${kind ? ` ${kind}` : ''}`;
}

function setElBusy(busy) {
  for (const b of [els.elConnect, els.elSave, els.elForget]) b.disabled = busy;
}

function fillElVoices(voices) {
  if (!voices.length) {
    els.elVoiceStep.hidden = true;
    setElStatus('Sua conta ainda não tem vozes. Adicione uma na ElevenLabs (My Voices) e clique em Conectar de novo.', 'warn');
    return false;
  }
  els.elVoice.replaceChildren(...voices.map((v) => option(v.id, v.name)));
  const current = elStatus.voice && voices.find((v) => v.id === elStatus.voice.id);
  els.elVoice.value = current ? current.id : voices[0].id;
  els.elVoiceStep.hidden = false;
  return true;
}

async function openElDialog() {
  els.elKey.value = '';
  els.elKey.placeholder = elStatus.hasKey ? 'Chave já conectada (cole outra para trocar)' : 'Cole a chave aqui (começa com “sk_”)';
  els.elForget.hidden = !elStatus.hasKey && !elStatus.voice;
  els.elVoiceStep.hidden = true;
  setElStatus('');
  setElBusy(false);
  if (!els.elDialog.open) els.elDialog.showModal();
  if (elStatus.hasKey) await loadElVoices();
  else els.elKey.focus();
}

async function loadElVoices() {
  setElBusy(true);
  setElStatus('Carregando as vozes da sua conta…');
  const r = await el.voices().catch((e) => ({ error: { code: 'offline', message: String(e) } }));
  setElBusy(false);
  if (r.error) {
    setElStatus(elMessage(r.error.code), 'warn');
    return;
  }
  if (fillElVoices(r.voices)) setElStatus('Escolha a voz e clique em “Usar esta voz”.');
}

async function connectEl() {
  const key = els.elKey.value.trim();
  if (!key) {
    if (elStatus.hasKey) await loadElVoices();
    else setElStatus('Cole a chave da API primeiro.', 'warn');
    return;
  }
  setElBusy(true);
  setElStatus('Conferindo a chave…');
  const r = await el.connect(key).catch((e) => ({ error: { code: 'offline', message: String(e) } }));
  setElBusy(false);
  if (r.error) {
    setElStatus(elMessage(r.error.code), 'warn');
    return;
  }
  elStatus = r.status;
  engine.resetCloud();
  els.elKey.value = '';
  els.elForget.hidden = false;
  if (fillElVoices(r.voices)) {
    setElStatus(
      elStatus.keySaved
        ? 'Chave conectada e guardada com segurança neste computador. Agora escolha a voz.'
        : 'Chave conectada (ela fica guardada só até você fechar o programa). Agora escolha a voz.',
      'ok',
    );
  }
}

async function saveElVoice() {
  const opt = els.elVoice.selectedOptions[0];
  if (!opt) return;
  setElBusy(true);
  const r = await el.setVoice({ id: opt.value, name: opt.textContent });
  setElBusy(false);
  if (r.error) {
    setElStatus(elMessage(r.error.code), 'warn');
    return;
  }
  elStatus = r.status;
  engine.resetCloud();
  cloudErrorShown = false;
  showError('');
  els.elDialog.close();
  selectVoice('elevenlabs');
}

async function forgetEl() {
  setElBusy(true);
  const r = await el.forget();
  setElBusy(false);
  elStatus = r.status || elStatus;
  if (state.voiceId === 'elevenlabs') selectVoice('normal');
  updateElBar();
  els.elKey.value = '';
  els.elKey.placeholder = 'Cole a chave aqui (começa com “sk_”)';
  els.elVoiceStep.hidden = true;
  els.elForget.hidden = true;
  setElStatus('Pronto: a chave foi apagada deste computador.', 'ok');
}

/* ---------- dispositivos ---------- */

async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return {
    inputs: all.filter((d) => d.kind === 'audioinput'),
    outputs: all.filter((d) => d.kind === 'audiooutput'),
  };
}

function option(value, text) {
  const o = document.createElement('option');
  o.value = value;
  o.textContent = text;
  return o;
}

function fillSelects(inputId, outputId) {
  const mics = realDevices(devices.inputs).filter((d) => !isCable(d.label));
  els.input.replaceChildren(
    ...(mics.length
      ? mics.map((d, i) => option(d.deviceId, normalizeLabel(d.label) || `Microfone ${i + 1}`))
      : [option('', 'Nenhum microfone encontrado')]),
  );
  els.input.value = inputId || '';

  const outs = realDevices(devices.outputs);
  els.output.replaceChildren(
    option('none', 'Nenhuma (mudo)'),
    ...outs.map((d, i) => {
      const label = normalizeLabel(d.label) || `Saída ${i + 1}`;
      return option(d.deviceId, isCable(d.label) ? `${label} — recomendado` : label);
    }),
  );
  els.output.value = outputId || 'none';
}

function cablePresent() {
  return realDevices(devices.outputs).some((d) => isCable(d.label));
}

function updateStatus() {
  const out = engine.outputId;
  const outDevice = devices.outputs.find((d) => d.deviceId === out);
  els.vbBanner.hidden = cablePresent();
  els.status.className = 'status';
  if (!out) {
    els.status.textContent = 'Nenhuma saída escolhida: a voz não está indo para lugar nenhum. Escolha o “CABLE Input” para usar em jogos e ligações.';
    els.status.classList.add('warn');
  } else if (outDevice && isCable(outDevice.label)) {
    els.status.textContent = micInfo.switched
      ? 'Pronto! A voz modificada já é o microfone padrão do Windows. Nos jogos e apps, deixe o microfone em “Padrão” (ou escolha “CABLE Output”).'
      : 'Pronto! Nos jogos e apps, escolha o microfone “CABLE Output”.';
    els.status.classList.add('ok');
  } else {
    els.status.textContent = `Enviando a voz para “${normalizeLabel(outDevice?.label || '')}”.`;
  }
}

async function refreshDevices() {
  devices = await listDevices();
  if (cablePresent() && !micInfo.switched) {
    micInfo = await bridge.micSetup().catch(() => micInfo);
  }
  const inputId = pickInput(devices.inputs, { savedId: state.inputId, originalName: micInfo.originalName });
  const out = pickOutput(devices.outputs, { savedId: state.outputId });

  if (engine.ctx) {
    if (inputId !== engine.inputId) {
      if (engine.inputId && state.inputId === engine.inputId) {
        showError('O microfone escolhido foi desconectado. Usando outro microfone.');
      }
      await engine.setInput(inputId).catch(onMicError);
    }
    if (out.id !== engine.outputId) await engine.setOutput(out.id).catch(onOutputError);
  }
  fillSelects(inputId, out.id);
  updateStatus();
  return { inputId, outputId: out.id };
}

function onMicError(err) {
  console.warn(err);
  setEngineState('error', 'Sem microfone');
  showError('Não consegui acessar o microfone. Verifique se ele está conectado e se o Windows permite o acesso (Configurações → Privacidade → Microfone).');
}

function onOutputError(err) {
  console.warn(err);
  showError('Não consegui usar essa saída de áudio. Escolha outra na lista.');
}

/* ---------- VB-Cable ---------- */

async function installVBCable() {
  els.vbButton.disabled = true;
  els.vbText.textContent = 'Baixando o VB-Cable… Quando a janela dele abrir, clique em “Install Driver” e depois em “Sim”.';
  const result = await bridge.installVBCable().catch((e) => ({ status: 'failed', message: String(e) }));
  els.vbButton.disabled = false;
  const reasons = {
    download_failed: 'não consegui baixar — confira a internet',
    setup_not_found: 'o pacote baixado veio sem o instalador',
    not_windows: 'a instalação automática só funciona no Windows',
    uac_declined: 'o Windows pediu permissão e a resposta foi “Não”',
    not_installed: 'a janela do VB-Cable foi fechada sem instalar',
  };
  const reason = reasons[result.message] || result.message;
  const messages = {
    installed: 'VB-Cable instalado! Se ele ainda não aparecer na lista de saídas, reinicie o computador.',
    already: 'O VB-Cable já está instalado.',
    cancelled: `Instalação cancelada${reason ? ` (${reason})` : ''}. Clique de novo quando quiser instalar.`,
    failed: `Não deu para instalar automaticamente${reason ? ` (${reason})` : ''}. Você pode baixar em vb-audio.com/Cable.`,
  };
  els.vbText.textContent = messages[result.status] || messages.failed;
  await refreshDevices();
}

/* ---------- medidor ---------- */

function meterLoop() {
  els.meter.style.width = `${Math.round(engine.getInputLevel() * 100)}%`;
  requestAnimationFrame(meterLoop);
}

/* ---------- início ---------- */

async function init() {
  if (el) {
    const s = await el.status().catch(() => null);
    if (s && !s.error) elStatus = s;
  }
  if (getVoice(state.voiceId).engine === 'cloud' && !elStatus.configured) state.voiceId = 'normal';
  renderVoices();
  markVoice();
  els.enabled.checked = state.enabled;
  els.monitor.checked = state.monitor;
  document.documentElement.classList.toggle('modifier-off', !state.enabled);

  els.enabled.addEventListener('change', () => {
    state.enabled = els.enabled.checked;
    saveState();
    document.documentElement.classList.toggle('modifier-off', !state.enabled);
    engine.setEnabled(state.enabled);
  });
  els.monitor.addEventListener('change', async () => {
    state.monitor = els.monitor.checked;
    saveState();
    await engine.setMonitor(state.monitor);
  });
  els.input.addEventListener('change', async () => {
    state.inputId = els.input.value || null;
    saveState();
    showError('');
    await engine.setInput(state.inputId).catch(onMicError);
  });
  els.output.addEventListener('change', async () => {
    state.outputId = els.output.value;
    saveState();
    showError('');
    await engine.setOutput(state.outputId === 'none' ? null : state.outputId).catch(onOutputError);
    updateStatus();
  });
  els.vbButton.addEventListener('click', installVBCable);
  updateElBar();
  els.elOpen.addEventListener('click', () => openElDialog());
  els.elConnect.addEventListener('click', connectEl);
  els.elSave.addEventListener('click', saveElVoice);
  els.elForget.addEventListener('click', forgetEl);
  els.elClose.addEventListener('click', () => els.elDialog.close());
  // Enter na chave conecta (sem fechar a janelinha).
  els.elDialog.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (document.activeElement === els.elKey) connectEl();
  });
  document.addEventListener('pointerdown', () => engine.resume(), { once: true });

  try {
    const probe = await navigator.mediaDevices.getUserMedia({ audio: true });
    probe.getTracks().forEach((t) => t.stop());
  } catch (err) {
    onMicError(err);
    return;
  }

  micInfo = await bridge.micSetup().catch(() => micInfo);
  devices = await listDevices();
  const inputId = pickInput(devices.inputs, { savedId: state.inputId, originalName: micInfo.originalName });
  const out = pickOutput(devices.outputs, { savedId: state.outputId });
  fillSelects(inputId, out.id);

  try {
    await engine.start({ inputId, outputId: out.id, voiceId: state.voiceId, enabled: state.enabled, monitor: state.monitor });
  } catch (err) {
    onMicError(err);
    return;
  }
  setEngineState('running', 'Ligado');
  updateStatus();
  navigator.mediaDevices.addEventListener('devicechange', () => refreshDevices().catch(console.warn));
  requestAnimationFrame(meterLoop);
}

init();
