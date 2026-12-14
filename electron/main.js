// Processo principal do PlanoraVoice: janela, bandeja, protocolo app://,
// permissões, microfone padrão do Windows, instalação do VB-Cable e a
// ponte com a ElevenLabs (a chave da API nunca sai deste processo).

import { app, BrowserWindow, Menu, Tray, ipcMain, nativeImage, net, protocol, safeStorage, session } from 'electron';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DefaultMicManager, createWindowsRunner } from './default-mic.js';
import { runPowerShell } from './powershell.js';
import { DEFAULT_BASE_URL, ElevenLabsClient, ElevenLabsError } from './elevenlabs.js';
import { ElevenLabsSettings } from './elevenlabs-settings.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src');
const SCRIPTS = app.isPackaged ? join(process.resourcesPath, 'windows') : join(HERE, 'windows');
const ICON = join(SRC, 'assets', 'icon.png');
const TRAY_ICON = join(SRC, 'assets', 'tray.png');
const APP_URL = 'app://planora/index.html';
const IS_WINDOWS = process.platform === 'win32';
const CONVERT_TIMEOUT_MS = 30000;

// Só para testes em desenvolvimento: servidor simulado e pasta de dados própria.
const DEV = !app.isPackaged;
const ELEVENLABS_URL = (DEV && process.env.PLANORA_ELEVENLABS_URL) || DEFAULT_BASE_URL;
if (DEV && process.env.PLANORA_USER_DATA) app.setPath('userData', process.env.PLANORA_USER_DATA);

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  start();
}

function start() {
  let win = null;
  let tray = null;
  let quitting = false;
  let restoring = false;
  let hintShown = false;

  const micManager = new DefaultMicManager({
    runner: IS_WINDOWS ? createWindowsRunner(join(SCRIPTS, 'audio-policy.ps1')) : null,
    stateFile: join(app.getPath('userData'), 'default-mic.json'),
  });

  const elSettings = new ElevenLabsSettings({
    file: join(app.getPath('userData'), 'elevenlabs.json'),
    safeStorage,
  });
  const elClient = new ElevenLabsClient({ fetch: (url, init) => net.fetch(url, init), baseUrl: ELEVENLABS_URL });
  const elReady = elSettings.load().catch((err) => console.error('elevenlabs settings', err));

  const fromApp = (event) => {
    const url = event.senderFrame ? event.senderFrame.url : '';
    return url.startsWith('app://planora/');
  };

  function serveApp() {
    protocol.handle('app', (request) => {
      const { pathname } = new URL(request.url);
      const file = normalize(join(SRC, decodeURIComponent(pathname)));
      if (!file.startsWith(SRC + sep)) return new Response('forbidden', { status: 403 });
      return net.fetch(pathToFileURL(file).toString());
    });
  }

  function lockDownPermissions() {
    const allowed = new Set(['media', 'speaker-selection']);
    const ses = session.defaultSession;
    ses.setPermissionRequestHandler((wc, permission, callback, details) => {
      const origin = (details && details.requestingUrl) || wc.getURL();
      callback(allowed.has(permission) && origin.startsWith('app://planora'));
    });
    ses.setPermissionCheckHandler((wc, permission, origin) => allowed.has(permission) && String(origin).startsWith('app://planora'));
  }

  function showWindow() {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  function createWindow() {
    win = new BrowserWindow({
      width: 1000,
      height: 680,
      minWidth: 760,
      minHeight: 560,
      show: false,
      title: 'PlanoraVoice',
      backgroundColor: '#0b0d17',
      autoHideMenuBar: true,
      icon: ICON,
      webPreferences: {
        preload: join(HERE, 'preload.cjs'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false,
      },
    });
    win.once('ready-to-show', () => win.show());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', (e, url) => {
      if (!url.startsWith('app://planora/')) e.preventDefault();
    });
    win.on('close', (e) => {
      if (quitting) return;
      e.preventDefault();
      win.hide();
      if (tray && IS_WINDOWS && !hintShown) {
        hintShown = true;
        tray.displayBalloon({
          title: 'O PlanoraVoice continua ligado',
          content: 'Ele fica aqui perto do relógio. Para sair, clique com o botão direito no ícone e escolha "Sair".',
          iconType: 'info',
        });
      }
    });
    // Desligar, reiniciar ou sair da conta no Windows não dispara "before-quit":
    // devolve o microfone original aqui, de forma síncrona (o processo pode
    // ser encerrado assim que este evento terminar).
    win.on('session-end', () => {
      quitting = true;
      restoring = true;
      micManager.restoreSync();
    });
    win.loadURL(APP_URL);
  }

  function createTray() {
    const image = nativeImage.createFromPath(TRAY_ICON);
    tray = new Tray(image);
    tray.setToolTip('PlanoraVoice');
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Abrir PlanoraVoice', click: showWindow },
        { type: 'separator' },
        { label: 'Sair', click: () => app.quit() },
      ]),
    );
    tray.on('click', showWindow);
  }

  ipcMain.handle('planora:mic-setup', async (event) => {
    if (!fromApp(event)) return { switched: false, originalName: null, cablePresent: false };
    try {
      return await micManager.takeOver();
    } catch (err) {
      console.error('mic-setup', err);
      return { switched: false, originalName: null, cablePresent: false };
    }
  });

  ipcMain.handle('planora:install-vbcable', async (event) => {
    if (!fromApp(event)) return { status: 'failed', message: 'forbidden' };
    if (!IS_WINDOWS) return { status: 'failed', message: 'not_windows' };
    try {
      return await runPowerShell(join(SCRIPTS, 'install-vbcable.ps1'), [], { timeoutMs: 15 * 60 * 1000 });
    } catch (err) {
      return { status: 'failed', message: String(err.message || err) };
    }
  });

  /* ---------- ElevenLabs ---------- */

  const elError = (err) => ({
    error: {
      code: err instanceof ElevenLabsError ? err.code : 'server',
      message: String((err && err.message) || err),
    },
  });
  const FORBIDDEN = { error: { code: 'forbidden', message: 'forbidden' } };

  ipcMain.handle('planora:el-status', async (event) => {
    if (!fromApp(event)) return FORBIDDEN;
    await elReady;
    return elSettings.status();
  });

  // Confere a chave listando as vozes; só guarda se a ElevenLabs aceitar.
  ipcMain.handle('planora:el-connect', async (event, key) => {
    if (!fromApp(event)) return FORBIDDEN;
    await elReady;
    const apiKey = String(key || '').trim();
    if (!apiKey) return { error: { code: 'invalid_key', message: 'empty' } };
    try {
      const voices = await elClient.listVoices(apiKey);
      return { status: await elSettings.setKey(apiKey), voices };
    } catch (err) {
      return elError(err);
    }
  });

  ipcMain.handle('planora:el-voices', async (event) => {
    if (!fromApp(event)) return FORBIDDEN;
    await elReady;
    if (!elSettings.apiKey) return { error: { code: 'not_configured', message: 'no key' } };
    try {
      return { voices: await elClient.listVoices(elSettings.apiKey) };
    } catch (err) {
      return elError(err);
    }
  });

  ipcMain.handle('planora:el-set-voice', async (event, voice) => {
    if (!fromApp(event)) return FORBIDDEN;
    await elReady;
    if (!voice || typeof voice.id !== 'string' || !voice.id) return { error: { code: 'bad_request', message: 'voice' } };
    return { status: await elSettings.setVoice({ id: voice.id, name: String(voice.name || voice.id) }) };
  });

  ipcMain.handle('planora:el-forget', async (event) => {
    if (!fromApp(event)) return FORBIDDEN;
    await elReady;
    return { status: await elSettings.forget() };
  });

  // Uma frase: os pedaços convertidos voltam pela mensagem 'planora:el-chunk'.
  ipcMain.handle('planora:el-convert', async (event, id, bytes) => {
    if (!fromApp(event)) return FORBIDDEN;
    await elReady;
    const { apiKey, voice } = elSettings;
    if (!apiKey || !voice) return { error: { code: 'not_configured', message: 'not configured' } };
    if (!(bytes instanceof Uint8Array) || !bytes.length) return { error: { code: 'bad_request', message: 'audio' } };
    const sender = event.sender;
    try {
      await elClient.convert(apiKey, voice.id, bytes, (chunk) => {
        if (!sender.isDestroyed()) sender.send('planora:el-chunk', { id, chunk });
      }, { signal: AbortSignal.timeout(CONVERT_TIMEOUT_MS) });
      return { ok: true };
    } catch (err) {
      return elError(err);
    }
  });

  app.on('second-instance', showWindow);

  // Ao sair, devolve o microfone original do Windows (uma vez, com limite de tempo).
  app.on('before-quit', (event) => {
    quitting = true;
    if (restoring) return;
    event.preventDefault();
    restoring = true;
    if (win) win.hide();
    const timeout = new Promise((resolve) => setTimeout(resolve, 8000));
    Promise.race([micManager.restore(), timeout])
      .catch((err) => console.error('restore', err))
      .finally(() => app.quit());
  });

  app.on('window-all-closed', () => {
    // Continua na bandeja; só sai pelo menu "Sair".
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    serveApp();
    lockDownPermissions();
    createTray();
    createWindow();
  });
}
