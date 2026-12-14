// Cliente mínimo da API da ElevenLabs (processo principal): lista as vozes da
// conta e converte uma frase falada na voz escolhida ("Voice Changer").
// Endereços, campos e formatos conferidos no SDK oficial @elevenlabs/elevenlabs-js
// (v2.82): POST /v1/voice-changer/{voice_id}/stream, GET /v2/voices, xi-api-key.

export const DEFAULT_BASE_URL = 'https://api.elevenlabs.io';
export const MODEL_ID = 'eleven_multilingual_sts_v2';
export const INPUT_FORMAT = 'pcm_s16le_16'; // PCM 16 bits, 16 kHz, mono: menor atraso
export const OUTPUT_FORMAT = 'pcm_24000'; // PCM 16 bits, 24 kHz, mono (todos os planos)
export const OUTPUT_SAMPLE_RATE = 24000;

export class ElevenLabsError extends Error {
  constructor(code, message, status = 0) {
    super(message || code);
    this.name = 'ElevenLabsError';
    this.code = code;
    this.status = status;
  }
}

/** Código curto (para o painel traduzir) a partir da resposta de erro. */
export function errorCode(status, body) {
  const detail = body && typeof body.detail === 'object' ? body.detail : null;
  const s = String((detail && detail.status) || '').toLowerCase();
  if (s.includes('quota') || s.includes('credit') || status === 402) return 'no_credits';
  if (s.includes('permission')) return 'missing_permission';
  if (s.includes('voice_not_found') || status === 404) return 'voice_not_found';
  if (status === 401 || status === 403 || s.includes('api_key')) return 'invalid_key';
  if (status === 429 || s.includes('busy') || s.includes('concurrent')) return 'busy';
  if (status === 400 || status === 422) return 'bad_request';
  return 'server';
}

/** Corpo multipart/form-data montado à mão (funciona com qualquer fetch). */
export function multipart(fields, file) {
  const boundary = `----planora${Math.random().toString(16).slice(2)}${Date.now().toString(16)}`;
  const enc = new TextEncoder();
  const pieces = [];
  for (const [name, value] of Object.entries(fields)) {
    pieces.push(enc.encode(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  pieces.push(
    enc.encode(
      `--${boundary}\r\nContent-Disposition: form-data; name="${file.name}"; filename="${file.filename}"\r\n` +
        `Content-Type: ${file.type}\r\n\r\n`,
    ),
  );
  pieces.push(file.data);
  pieces.push(enc.encode(`\r\n--${boundary}--\r\n`));
  const body = new Uint8Array(pieces.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of pieces) {
    body.set(p, offset);
    offset += p.length;
  }
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

export class ElevenLabsClient {
  constructor({ fetch = globalThis.fetch, baseUrl = DEFAULT_BASE_URL } = {}) {
    this.fetch = fetch;
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  async request(path, init) {
    let res;
    try {
      res = await this.fetch(`${this.baseUrl}${path}`, init);
    } catch (err) {
      throw new ElevenLabsError('offline', String((err && err.message) || err));
    }
    if (!res.ok) {
      let body = null;
      try {
        body = await res.json();
      } catch {}
      const message = body && body.detail && body.detail.message ? body.detail.message : `HTTP ${res.status}`;
      throw new ElevenLabsError(errorCode(res.status, body), message, res.status);
    }
    return res;
  }

  /** Vozes da conta (as próprias e as adicionadas da biblioteca). */
  async listVoices(apiKey) {
    const voices = [];
    let token = null;
    for (let page = 0; page < 10; page++) {
      const q = new URLSearchParams({ page_size: '100' });
      if (token) q.set('next_page_token', token);
      const res = await this.request(`/v2/voices?${q}`, { method: 'GET', headers: { 'xi-api-key': apiKey } });
      const data = await res.json();
      for (const v of data.voices || []) voices.push({ id: v.voice_id, name: v.name || v.voice_id, category: v.category || null });
      if (!data.has_more || !data.next_page_token) break;
      token = data.next_page_token;
    }
    return voices;
  }

  /**
   * Converte uma frase (PCM 16 bits, 16 kHz, mono) na voz `voiceId`.
   * Cada pedaço do áudio convertido (PCM 16 bits, 24 kHz) vai para onChunk
   * assim que chega. Devolve { bytes, sampleRate }.
   */
  async convert(apiKey, voiceId, pcm16k, onChunk, { signal } = {}) {
    const { body, contentType } = multipart(
      { model_id: MODEL_ID, file_format: INPUT_FORMAT },
      { name: 'audio', filename: 'speech.pcm', type: 'application/octet-stream', data: pcm16k },
    );
    const q = new URLSearchParams({ output_format: OUTPUT_FORMAT });
    const res = await this.request(`/v1/voice-changer/${encodeURIComponent(voiceId)}/stream?${q}`, {
      method: 'POST',
      headers: { 'xi-api-key': apiKey, 'content-type': contentType, accept: 'audio/*' },
      body,
      signal,
    });
    let bytes = 0;
    const reader = res.body.getReader();
    for (;;) {
      let step;
      try {
        step = await reader.read();
      } catch (err) {
        throw new ElevenLabsError('offline', String((err && err.message) || err));
      }
      if (step.done) break;
      bytes += step.value.length;
      onChunk(step.value);
    }
    return { bytes, sampleRate: OUTPUT_SAMPLE_RATE };
  }
}
