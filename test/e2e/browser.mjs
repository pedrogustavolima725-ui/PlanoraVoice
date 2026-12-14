// Abre o Chromium do Playwright (pré-instalado) já apontando para o servidor.
import { createRequire } from 'node:module';
import { startServer } from './server.mjs';

const require = createRequire(import.meta.url);

export async function openPage(path = '/test/e2e/blank.html', { fakeMic = false } = {}) {
  const { chromium } = require('playwright');
  const { server, url } = await startServer();
  const args = ['--autoplay-policy=no-user-gesture-required'];
  if (fakeMic) args.push('--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream');
  const browser = await chromium.launch({ args });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(url + path);
  return {
    page,
    errors,
    async close() {
      await browser.close();
      server.close();
    },
  };
}

export function check(condition, message) {
  if (!condition) throw new Error(message);
}
