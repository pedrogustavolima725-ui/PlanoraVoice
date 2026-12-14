// Troca o microfone padrão do Windows para o "CABLE Output" enquanto o
// PlanoraVoice está aberto e devolve o microfone original ao sair.
// O estado fica salvo em disco antes da troca: se o programa fechar de forma
// inesperada, a próxima abertura restaura o original primeiro.
// takeOver/restore rodam um de cada vez (fila): chamadas simultâneas nunca
// se cruzam no meio da troca.

import { readFile, writeFile, rm } from 'node:fs/promises';
import { readFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { runPowerShell, parseResult, powerShellArgs } from './powershell.js';

const CABLE = /CABLE Output|VB-Audio/i;
const isCable = (d) => !!d && CABLE.test(d.name || '');

export class DefaultMicManager {
  /**
   * runner: { list(): Promise<{ id, name, isDefault, isDefaultComm }[]>,
   *           set(id, role: 'all'|'console'|'comm'): Promise<void>,
   *           setSync([id, role][]): void  (lança erro se falhar) } | null
   */
  constructor({ runner, stateFile, fs = { readFile, writeFile, rm, readFileSync, rmSync } }) {
    this.runner = runner;
    this.stateFile = stateFile;
    this.fs = fs;
    this.result = null;
    this.queue = Promise.resolve();
  }

  /** Enfileira a operação: só começa quando a anterior terminou. */
  serialize(operation) {
    const run = this.queue.then(operation);
    this.queue = run.catch(() => {});
    return run;
  }

  async readState() {
    try {
      return JSON.parse(await this.fs.readFile(this.stateFile, 'utf8'));
    } catch {
      return null;
    }
  }

  takeOver() {
    return this.serialize(() => this.takeOverNow());
  }

  /** Devolve o microfone original (só nos papéis que ainda estão no cabo). */
  restore() {
    return this.serialize(() => this.restoreNow());
  }

  async takeOverNow() {
    if (!this.runner) return { switched: false, originalName: null, cablePresent: false };
    if (this.result) return this.result;
    if (await this.readState()) await this.restoreNow();

    const devices = await this.runner.list();
    const cable = devices.find(isCable);
    const real = devices.filter((d) => !isCable(d));
    const consoleNow = devices.find((d) => d.isDefault);
    const commNow = devices.find((d) => d.isDefaultComm);
    const original = consoleNow && !isCable(consoleNow) ? consoleNow : real[0] || null;
    if (!cable) return { switched: false, originalName: original ? original.name : null, cablePresent: false };

    const comm = commNow && !isCable(commNow) ? commNow : original;
    const state = {
      consoleId: original ? original.id : null,
      commId: comm ? comm.id : null,
      name: original ? original.name : null,
    };
    await this.fs.writeFile(this.stateFile, JSON.stringify(state));
    await this.runner.set(cable.id, 'all');
    this.result = { switched: true, originalName: state.name, cablePresent: true };
    return this.result;
  }

  async restoreNow() {
    if (!this.runner) return false;
    const state = await this.readState();
    if (!state) return false;
    this.result = null;
    try {
      const devices = await this.runner.list();
      const real = devices.filter((d) => !isCable(d));
      const exists = (id) => real.some((d) => d.id === id);
      const fallback = real[0] ? real[0].id : null;
      const consoleNow = devices.find((d) => d.isDefault);
      const commNow = devices.find((d) => d.isDefaultComm);
      const consoleTarget = exists(state.consoleId) ? state.consoleId : fallback;
      const commTarget = exists(state.commId) ? state.commId : consoleTarget;
      if (consoleTarget && isCable(consoleNow)) await this.runner.set(consoleTarget, 'console');
      if (commTarget && isCable(commNow)) await this.runner.set(commTarget, 'comm');
    } finally {
      await this.fs.rm(this.stateFile, { force: true });
    }
    return true;
  }

  /**
   * Desligamento/reinício/logoff do Windows: não há tempo para listar os
   * dispositivos. Devolve os papéis salvos numa única chamada síncrona; se
   * falhar, o estado fica salvo e a próxima abertura restaura.
   */
  restoreSync() {
    if (!this.runner || !this.runner.setSync) return false;
    let state;
    try {
      state = JSON.parse(this.fs.readFileSync(this.stateFile, 'utf8'));
    } catch {
      return false;
    }
    const pairs =
      state.consoleId && state.consoleId === state.commId
        ? [[state.consoleId, 'all']]
        : [
            ...(state.consoleId ? [[state.consoleId, 'console']] : []),
            ...(state.commId ? [[state.commId, 'comm']] : []),
          ];
    if (!pairs.length) return false;
    try {
      this.runner.setSync(pairs);
    } catch {
      return false;
    }
    this.result = null;
    this.fs.rmSync(this.stateFile, { force: true });
    return true;
  }
}

/** Runner real (Windows): electron/windows/audio-policy.ps1. */
export function createWindowsRunner(scriptPath) {
  return {
    list: () => runPowerShell(scriptPath, ['list']),
    set: async (id, role) => {
      await runPowerShell(scriptPath, ['set', id, role]);
    },
    setSync: (pairs) => {
      const run = spawnSync('powershell.exe', powerShellArgs(scriptPath, ['set', ...pairs.flat()]), {
        windowsHide: true,
        timeout: 4000,
        encoding: 'utf8',
      });
      parseResult(scriptPath, run.error, run.stdout, run.stderr);
    },
  };
}
