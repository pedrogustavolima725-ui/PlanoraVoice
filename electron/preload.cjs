// Ponte mínima e segura entre a página e o processo principal.
// A chave da ElevenLabs só passa por aqui uma vez (connect): depois fica no
// processo principal e nunca volta para a página.
const { contextBridge, ipcRenderer } = require('electron');

let nextId = 1;

contextBridge.exposeInMainWorld('planora', {
  isElectron: true,
  platform: process.platform,
  micSetup: () => ipcRenderer.invoke('planora:mic-setup'),
  installVBCable: () => ipcRenderer.invoke('planora:install-vbcable'),
  elevenlabs: {
    status: () => ipcRenderer.invoke('planora:el-status'),
    connect: (key) => ipcRenderer.invoke('planora:el-connect', String(key || '')),
    voices: () => ipcRenderer.invoke('planora:el-voices'),
    setVoice: (voice) => ipcRenderer.invoke('planora:el-set-voice', { id: String(voice.id), name: String(voice.name) }),
    forget: () => ipcRenderer.invoke('planora:el-forget'),
    /** Converte uma frase (PCM 16 kHz); onChunk recebe o áudio convertido aos pedaços. */
    convert: async (bytes, onChunk) => {
      const id = nextId++;
      const listener = (_event, msg) => {
        if (msg && msg.id === id) onChunk(msg.chunk);
      };
      ipcRenderer.on('planora:el-chunk', listener);
      try {
        return await ipcRenderer.invoke('planora:el-convert', id, bytes);
      } finally {
        ipcRenderer.removeListener('planora:el-chunk', listener);
      }
    },
  },
});
