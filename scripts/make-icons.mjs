#!/usr/bin/env node
// Gera os ícones PNG a partir do logo (SVG) com o Chromium do Playwright.
// Uso: node scripts/make-icons.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = fileURLToPath(new URL('..', import.meta.url));

const svg = (size) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 48 48">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#8b5cf6"/><stop offset="1" stop-color="#22d3ee"/>
    </linearGradient>
  </defs>
  <rect width="48" height="48" rx="${size <= 32 ? 10 : 12}" fill="url(#g)"/>
  <g stroke="#fff" stroke-width="${size <= 32 ? 4 : 3.4}" stroke-linecap="round">
    <line x1="13" y1="19" x2="13" y2="29"/><line x1="19" y1="13" x2="19" y2="35"/>
    <line x1="25" y1="17" x2="25" y2="31"/><line x1="31" y1="10" x2="31" y2="38"/>
    <line x1="37" y1="18" x2="37" y2="30"/>
  </g>
</svg>`;

const targets = [
  ['build/icon.png', 512],
  ['src/assets/icon.png', 256],
  ['src/assets/tray.png', 32],
];

const browser = await chromium.launch();
for (const [file, size] of targets) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(size)}</body></html>`);
  await page.screenshot({ path: root + file, omitBackground: true });
  await page.close();
  console.log(`${file} (${size}×${size})`);
}
await browser.close();
