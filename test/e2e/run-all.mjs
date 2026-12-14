// Roda todos os testes e2e em sequência (precisa do Playwright pré-instalado;
// o teste do Electron também precisa de xvfb-run no Linux).
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('.', import.meta.url));
const skip = new Set(['run-all.mjs', 'server.mjs', 'browser.mjs']);
const files = readdirSync(dir).filter((f) => f.endsWith('.mjs') && !skip.has(f)).sort();
let failed = 0;
for (const f of files) {
  console.log(`▶ ${f}`);
  const r = spawnSync(process.execPath, [dir + f], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
console.log(failed ? `✗ ${failed} de ${files.length} falharam` : `✓ ${files.length} testes e2e passaram`);
process.exit(failed ? 1 : 0);
