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
};

const engine = new VoiceEngine();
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
  state.voiceId = getVoice(id).id;
  saveState();
  markVoice();
  engine.setVoice(state.voiceId);
  engine.resume();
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
