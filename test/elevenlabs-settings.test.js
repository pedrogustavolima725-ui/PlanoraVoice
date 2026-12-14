import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ElevenLabsSettings } from '../electron/elevenlabs-settings.js';

const FILE = '/data/elevenlabs.json';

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
  };
}

/** safeStorage falso: "criptografa" invertendo os bytes. */
function fakeSafeStorage(available = true) {
  return {
    isEncryptionAvailable: () => available,
    encryptString: (s) => Buffer.from(`enc:${s}`).reverse(),
    decryptString: (b) => {
      const s = Buffer.from(b).reverse().toString();
      if (!s.startsWith('enc:')) throw new Error('bad data');
      return s.slice(4);
    },
  };
}

test('key and voice survive a restart, and the key is never written in plain text', async () => {
  const fs = memoryFs();
  const a = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(), fs });
  await a.load();
  await a.setKey('sk_secret_123');
  await a.setVoice({ id: 'v1', name: 'Ana' });
  assert.ok(!fs.files[FILE].includes('sk_secret_123'));

  const b = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(), fs });
  assert.deepEqual(await b.load(), { configured: true, hasKey: true, voice: { id: 'v1', name: 'Ana' }, keySaved: true });
  assert.equal(b.apiKey, 'sk_secret_123');
});

test('without OS encryption the key stays only in memory', async () => {
  const fs = memoryFs();
  const a = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(false), fs });
  await a.load();
  await a.setKey('sk_secret_123');
  await a.setVoice({ id: 'v1', name: 'Ana' });
  assert.equal(a.status().keySaved, false);
  assert.equal(a.apiKey, 'sk_secret_123');
  assert.ok(!fs.files[FILE].includes('sk_secret_123'));

  const b = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(false), fs });
  assert.deepEqual(await b.load(), { configured: false, hasKey: false, voice: { id: 'v1', name: 'Ana' }, keySaved: false });
});

test('forget clears the key, the voice and the file', async () => {
  const fs = memoryFs();
  const s = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(), fs });
  await s.load();
  await s.setKey('k');
  await s.setVoice({ id: 'v', name: 'V' });
  await s.forget();
  assert.deepEqual(s.status(), { configured: false, hasKey: false, voice: null, keySaved: false });
  assert.equal(fs.files[FILE], undefined);
});

test('a corrupt or foreign file loads as not configured', async () => {
  const fs = memoryFs({ [FILE]: '{"key":"bm90LWVuY3J5cHRlZA==","voice":{"id":"v"' });
  const s = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(), fs });
  assert.deepEqual(await s.load(), { configured: false, hasKey: false, voice: null, keySaved: false });

  const fs2 = memoryFs({ [FILE]: JSON.stringify({ key: Buffer.from('plain').toString('base64'), voice: { id: 'v', name: 'V' } }) });
  const s2 = new ElevenLabsSettings({ file: FILE, safeStorage: fakeSafeStorage(), fs: fs2 });
  assert.deepEqual(await s2.load(), { configured: false, hasKey: false, voice: { id: 'v', name: 'V' }, keySaved: false });
});
