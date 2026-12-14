// Configuração da voz ElevenLabs: chave da API e voz escolhida.
// A chave só vai para o disco criptografada pelo sistema (safeStorage do
// Electron: DPAPI no Windows). Sem criptografia disponível, ela fica só na
// memória enquanto o programa estiver aberto. Nunca é gravada em texto puro.

import { readFile, writeFile, rm } from 'node:fs/promises';

export class ElevenLabsSettings {
  constructor({ file, safeStorage, fs = { readFile, writeFile, rm } }) {
    this.file = file;
    this.safeStorage = safeStorage;
    this.fs = fs;
    this.apiKey = null;
    this.voice = null;
    this.keySaved = false;
  }

  canEncrypt() {
    return !!(this.safeStorage && this.safeStorage.isEncryptionAvailable());
  }

  status() {
    return { configured: !!(this.apiKey && this.voice), hasKey: !!this.apiKey, voice: this.voice, keySaved: this.keySaved };
  }

  async load() {
    this.apiKey = null;
    this.voice = null;
    this.keySaved = false;
    let data;
    try {
      data = JSON.parse(await this.fs.readFile(this.file, 'utf8'));
    } catch {
      return this.status();
    }
    if (data && data.voice && typeof data.voice.id === 'string') {
      this.voice = { id: data.voice.id, name: String(data.voice.name || data.voice.id) };
    }
    if (data && typeof data.key === 'string' && this.canEncrypt()) {
      try {
        this.apiKey = this.safeStorage.decryptString(Buffer.from(data.key, 'base64'));
        this.keySaved = true;
      } catch {
        this.apiKey = null;
      }
    }
    return this.status();
  }

  async persist() {
    const data = {};
    this.keySaved = false;
    if (this.apiKey && this.canEncrypt()) {
      data.key = Buffer.from(this.safeStorage.encryptString(this.apiKey)).toString('base64');
      this.keySaved = true;
    }
    if (this.voice) data.voice = this.voice;
    await this.fs.writeFile(this.file, JSON.stringify(data));
  }

  async setKey(apiKey) {
    this.apiKey = String(apiKey || '').trim() || null;
    await this.persist();
    return this.status();
  }

  async setVoice(voice) {
    this.voice = voice && voice.id ? { id: String(voice.id), name: String(voice.name || voice.id) } : null;
    await this.persist();
    return this.status();
  }

  async forget() {
    this.apiKey = null;
    this.voice = null;
    this.keySaved = false;
    await this.fs.rm(this.file, { force: true });
    return this.status();
  }
}
