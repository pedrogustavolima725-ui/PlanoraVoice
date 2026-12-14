import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DefaultMicManager } from '../electron/default-mic.js';

const REALTEK = { id: '{0.0.1}.{realtek}', name: 'Microfone (Realtek(R) Audio)' };
const HEADSET = { id: '{0.0.1}.{headset}', name: 'Microfone do headset (USB)' };
const CABLE = { id: '{0.0.1}.{cable}', name: 'CABLE Output (VB-Audio Virtual Cable)' };

/** Windows falso: lista de dispositivos e padrões por papel. */
function fakeWindows(devices, { console: c, comm, setDelayMs = 0 } = {}) {
  const defaults = { console: c, comm: comm ?? c };
  const calls = [];
  return {
    calls,
    defaults,
    runner: {
      async list() {
        return devices.map((d) => ({ ...d, isDefault: d.id === defaults.console, isDefaultComm: d.id === defaults.comm }));
      },
      async set(id, role) {
        if (setDelayMs) await new Promise((r) => setTimeout(r, setDelayMs));
        calls.push([id, role]);
        if (role === 'all' || role === 'console') defaults.console = id;
        if (role === 'all' || role === 'comm') defaults.comm = id;
      },
    },
  };
}

function memoryFs(initial = {}) {
  const files = { ...initial };
  return {
    files,
    async readFile(path) {
      if (!(path in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return files[path];
    },
    async writeFile(path, data) {
      files[path] = String(data);
    },
    async rm(path) {
      delete files[path];
    },
    readFileSync(path) {
      if (!(path in files)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
      return files[path];
    },
    rmSync(path) {
      delete files[path];
    },
  };
}

const tick = (ms) => new Promise((r) => setTimeout(r, ms));

const STATE = '/state/default-mic.json';

test('takeOver switches to CABLE Output and saves state', async () => {
  const win = fakeWindows([REALTEK, CABLE], { console: REALTEK.id, comm: REALTEK.id });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  const r = await m.takeOver();
  assert.deepEqual(r, { switched: true, originalName: REALTEK.name, cablePresent: true });
  assert.equal(win.defaults.console, CABLE.id);
  assert.equal(win.defaults.comm, CABLE.id);
  assert.deepEqual(JSON.parse(fs.files[STATE]), { consoleId: REALTEK.id, commId: REALTEK.id, name: REALTEK.name });
});

test('takeOver is idempotent within a session', async () => {
  const win = fakeWindows([REALTEK, CABLE], { console: REALTEK.id });
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs: memoryFs() });
  await m.takeOver();
  const again = await m.takeOver();
  assert.deepEqual(again, { switched: true, originalName: REALTEK.name, cablePresent: true });
  assert.equal(win.calls.length, 1);
});

test('takeOver without cable does not switch', async () => {
  const win = fakeWindows([REALTEK], { console: REALTEK.id });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  const r = await m.takeOver();
  assert.deepEqual(r, { switched: false, originalName: REALTEK.name, cablePresent: false });
  assert.equal(win.calls.length, 0);
  assert.equal(fs.files[STATE], undefined);
});

test('takeOver after a crash restores the saved original first', async () => {
  const win = fakeWindows([REALTEK, HEADSET, CABLE], { console: CABLE.id, comm: CABLE.id });
  const fs = memoryFs({ [STATE]: JSON.stringify({ consoleId: HEADSET.id, commId: REALTEK.id, name: HEADSET.name }) });
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  const r = await m.takeOver();
  assert.deepEqual(win.calls.slice(0, 2), [[HEADSET.id, 'console'], [REALTEK.id, 'comm']]);
  assert.deepEqual(r, { switched: true, originalName: HEADSET.name, cablePresent: true });
  assert.deepEqual(JSON.parse(fs.files[STATE]), { consoleId: HEADSET.id, commId: REALTEK.id, name: HEADSET.name });
});

test('when the default already is the cable and there is no state, original is the first real mic', async () => {
  const win = fakeWindows([CABLE, HEADSET, REALTEK], { console: CABLE.id, comm: CABLE.id });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  const r = await m.takeOver();
  assert.equal(r.originalName, HEADSET.name);
  assert.deepEqual(JSON.parse(fs.files[STATE]), { consoleId: HEADSET.id, commId: HEADSET.id, name: HEADSET.name });
});

test('restore twice applies once', async () => {
  const win = fakeWindows([REALTEK, CABLE], { console: REALTEK.id, comm: REALTEK.id });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  await m.takeOver();
  assert.equal(await m.restore(), true);
  assert.equal(await m.restore(), false);
  assert.equal(win.defaults.console, REALTEK.id);
  assert.equal(win.defaults.comm, REALTEK.id);
  assert.equal(win.calls.filter(([id]) => id === REALTEK.id).length, 2);
  assert.equal(fs.files[STATE], undefined);
});

test("restore leaves the user's manual choice alone", async () => {
  const win = fakeWindows([REALTEK, HEADSET, CABLE], { console: REALTEK.id });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  await m.takeOver();
  win.defaults.console = HEADSET.id;
  win.defaults.comm = HEADSET.id;
  await m.restore();
  assert.equal(win.defaults.console, HEADSET.id);
  assert.equal(fs.files[STATE], undefined);
});

test('null runner is a no-op', async () => {
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: null, stateFile: STATE, fs });
  assert.deepEqual(await m.takeOver(), { switched: false, originalName: null, cablePresent: false });
  assert.equal(await m.restore(), false);
  assert.deepEqual(fs.files, {});
});

test('concurrent takeOver calls switch once and keep the real original', async () => {
  const win = fakeWindows([HEADSET, REALTEK, CABLE], { console: REALTEK.id, setDelayMs: 20 });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  const first = m.takeOver();
  await tick(5);
  const second = m.takeOver();
  const results = await Promise.all([first, second]);
  for (const r of results) assert.deepEqual(r, { switched: true, originalName: REALTEK.name, cablePresent: true });
  assert.deepEqual(win.calls, [[CABLE.id, 'all']]);
  assert.deepEqual(JSON.parse(fs.files[STATE]), { consoleId: REALTEK.id, commId: REALTEK.id, name: REALTEK.name });
});

test('restore during an unfinished takeOver still gives the real mic back', async () => {
  const win = fakeWindows([REALTEK, CABLE], { console: REALTEK.id, setDelayMs: 20 });
  const fs = memoryFs();
  const m = new DefaultMicManager({ runner: win.runner, stateFile: STATE, fs });
  const taking = m.takeOver();
  await tick(5);
  await Promise.all([taking, m.restore()]);
  assert.equal(win.defaults.console, REALTEK.id);
  assert.equal(win.defaults.comm, REALTEK.id);
  assert.equal(fs.files[STATE], undefined);
});

/** Runner síncrono falso (desligamento do Windows): registra os pares pedidos. */
function syncRunner({ fail = false } = {}) {
  const calls = [];
  return {
    calls,
    setSync(pairs) {
      calls.push(pairs);
      if (fail) throw new Error('powershell timeout');
    },
  };
}

test('restoreSync sets both saved roles in one call and clears the state', () => {
  const fs = memoryFs({ [STATE]: JSON.stringify({ consoleId: HEADSET.id, commId: REALTEK.id, name: HEADSET.name }) });
  const runner = syncRunner();
  const m = new DefaultMicManager({ runner, stateFile: STATE, fs });
  assert.equal(m.restoreSync(), true);
  assert.deepEqual(runner.calls, [[[HEADSET.id, 'console'], [REALTEK.id, 'comm']]]);
  assert.equal(fs.files[STATE], undefined);
});

test('restoreSync uses role all when console and comm were the same mic', () => {
  const fs = memoryFs({ [STATE]: JSON.stringify({ consoleId: REALTEK.id, commId: REALTEK.id, name: REALTEK.name }) });
  const runner = syncRunner();
  const m = new DefaultMicManager({ runner, stateFile: STATE, fs });
  assert.equal(m.restoreSync(), true);
  assert.deepEqual(runner.calls, [[[REALTEK.id, 'all']]]);
});

test('restoreSync keeps the state for the next launch when it fails', () => {
  const saved = JSON.stringify({ consoleId: REALTEK.id, commId: REALTEK.id, name: REALTEK.name });
  const fs = memoryFs({ [STATE]: saved });
  const m = new DefaultMicManager({ runner: syncRunner({ fail: true }), stateFile: STATE, fs });
  assert.equal(m.restoreSync(), false);
  assert.equal(fs.files[STATE], saved);
});

test('restoreSync without saved state does nothing', () => {
  const runner = syncRunner();
  const m = new DefaultMicManager({ runner, stateFile: STATE, fs: memoryFs() });
  assert.equal(m.restoreSync(), false);
  assert.deepEqual(runner.calls, []);
});
