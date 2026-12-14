// Executa um script PowerShell e devolve o JSON da última linha do stdout.

import { execFile } from 'node:child_process';

export function runPowerShell(scriptPath, args = [], { timeoutMs = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, ...args],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (error, stdout, stderr) => {
        const lines = String(stdout || '').trim().split(/\r?\n/).filter(Boolean);
        const last = lines[lines.length - 1];
        let parsed;
        try {
          parsed = last ? JSON.parse(last) : undefined;
        } catch {
          parsed = undefined;
        }
        if (parsed !== undefined && !(parsed && parsed.error)) {
          resolve(parsed);
          return;
        }
        const reason = (parsed && parsed.error) || String(stderr || '').trim() || (error && error.message) || 'sem resposta';
        reject(new Error(`${scriptPath}: ${reason}`));
      },
    );
  });
}
