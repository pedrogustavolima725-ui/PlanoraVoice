// Painel no Chromium com microfone falso: cartões, seleção, dispositivos,
// aviso do VB-Cable, persistência e console limpo.
import { openPage, check } from './browser.mjs';

const { page, errors, close } = await openPage('/src/index.html', { fakeMic: true });
try {
  await page.waitForSelector('#voices button[data-voice]');
  await page.waitForFunction(() => document.querySelector('#input').options.length > 0, null, { timeout: 10000 });

  const cards = await page.$$eval('#voices button[data-voice]', (b) => b.map((x) => x.dataset.voice));
  check(cards.length === 12, `esperava 12 cartões, vieram ${cards.length}`);

  await page.click('button[data-voice="robo"]');
  const pressed = await page.$$eval('#voices button[aria-pressed="true"]', (b) => b.map((x) => x.dataset.voice));
  check(pressed.length === 1 && pressed[0] === 'robo', `aria-pressed: ${pressed}`);

  const inputs = await page.$$eval('#input option', (o) => o.map((x) => x.textContent));
  check(inputs.length >= 1, 'sem microfones na lista');
  const outputs = await page.$$eval('#output option', (o) => o.map((x) => x.textContent));
  check(outputs.some((t) => t.includes('Nenhuma')), `saída sem "Nenhuma": ${outputs}`);
  const outputValue = await page.$eval('#output', (s) => s.value);
  check(outputValue === 'none', `sem cabo a saída deveria ser "Nenhuma", veio ${outputValue}`);

  check(await page.isVisible('#vbcable-banner'), 'aviso do VB-Cable deveria aparecer sem cabo');

  await page.waitForSelector('html[data-engine="running"]', { state: 'attached', timeout: 10000 });

  await page.reload();
  await page.waitForSelector('button[data-voice="robo"][aria-pressed="true"]', { timeout: 10000 });

  await page.click('label:has(#enabled)');
  check(!(await page.isChecked('#enabled')), 'interruptor do modificador não desligou');

  await page.waitForTimeout(300);
  check(errors.length === 0, `erros no console: ${errors.join(' | ')}`);
  console.log('panel: ok');
} finally {
  await close();
}
