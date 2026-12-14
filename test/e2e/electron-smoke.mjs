// Abre o programa Electron de verdade (Linux: sob xvfb-run), confere a janela,
// a ponte window.planora e o console, e sai pelo caminho normal de saída.
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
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

const app = await _electron.launch({
  executablePath: electronPath,
  args: [root, '--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  cwd: root,
});
const errors = [];
try {
  const win = await app.firstWindow();
  win.on('pageerror', (e) => errors.push(String(e)));
  win.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await win.waitForSelector('#voices button[data-voice]', { timeout: 15000 });
  await win.waitForSelector('html[data-engine="running"]', { state: 'attached', timeout: 15000 });

  const cards = await win.$$eval('#voices button[data-voice]', (b) => b.length);
  check(cards === 12, `esperava 12 cartões, vieram ${cards}`);
  const bridge = await win.evaluate(() => ({ isElectron: window.planora?.isElectron, hasRequire: typeof require }));
  check(bridge.isElectron === true, 'window.planora não foi exposto');
  check(bridge.hasRequire === 'undefined', 'Node vazou para a página');
  const url = win.url();
  check(url.startsWith('app://'), `página fora do protocolo app:// (${url})`);

  const mic = await win.evaluate(() => window.planora.micSetup());
  check(mic.switched === false, 'fora do Windows não deveria trocar o microfone');

  await win.click('button[data-voice="monstro"]');
  await win.waitForTimeout(500);
  check(errors.length === 0, `erros no console: ${errors.join(' | ')}`);
  console.log('electron-smoke: ok');
} finally {
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  await app.close().catch(() => {});
}
