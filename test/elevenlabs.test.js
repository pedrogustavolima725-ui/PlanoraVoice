import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ElevenLabsClient, ElevenLabsError, MODEL_ID } from '../electron/elevenlabs.js';

const BASE = 'https://api.example.test';

/** fetch falso: registra as chamadas e responde com a próxima resposta da fila. */
function fakeFetch(...responses) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next;
  };
  fn.calls = calls;
  return fn;
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function streamOf(...chunks) {
  return new Response(
    new ReadableStream({
      start(c) {
        for (const ch of chunks) c.enqueue(new Uint8Array(ch));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'audio/pcm' } },
  );
}

/** Lê o corpo multipart montado pelo cliente: { campos de texto, bytes do áudio }. */
function parseMultipart(init) {
  const type = init.headers['content-type'];
  const boundary = type.match(/boundary=(.+)$/)[1];
  const raw = Buffer.from(init.body);
  const parts = {};
  let pos = raw.indexOf(`--${boundary}`);
  while (pos !== -1) {
    const headerEnd = raw.indexOf('\r\n\r\n', pos);
    if (headerEnd === -1) break;
    const headers = raw.subarray(pos, headerEnd).toString();
    const next = raw.indexOf(`\r\n--${boundary}`, headerEnd);
    const name = headers.match(/name="([^"]+)"/)[1];
    const body = raw.subarray(headerEnd + 4, next);
    parts[name] = /filename=/.test(headers) ? new Uint8Array(body) : body.toString();
    pos = raw.indexOf(`--${boundary}`, next + 2);
    if (raw.subarray(pos, pos + boundary.length + 4).toString().endsWith('--')) break;
  }
  return parts;
}

test('listVoices reads /v2/voices with the key header and maps id, name, category', async () => {
  const fetch = fakeFetch(json(200, {
    voices: [
      { voice_id: 'abc', name: 'Ana', category: 'premade' },
      { voice_id: 'def', name: 'Bia', category: 'cloned' },
    ],
    has_more: false,
  }));
  const client = new ElevenLabsClient({ fetch, baseUrl: BASE });
  const voices = await client.listVoices('k-123');
  assert.deepEqual(voices, [
    { id: 'abc', name: 'Ana', category: 'premade' },
    { id: 'def', name: 'Bia', category: 'cloned' },
  ]);
  const { url, init } = fetch.calls[0];
  assert.equal(new URL(url).origin + new URL(url).pathname, `${BASE}/v2/voices`);
  assert.equal(new URL(url).searchParams.get('page_size'), '100');
  assert.equal(init.headers['xi-api-key'], 'k-123');
});

test('listVoices follows next_page_token', async () => {
  const fetch = fakeFetch(
    json(200, { voices: [{ voice_id: 'a', name: 'A' }], has_more: true, next_page_token: 'p2' }),
    json(200, { voices: [{ voice_id: 'b', name: 'B' }], has_more: false }),
  );
  const voices = await new ElevenLabsClient({ fetch, baseUrl: BASE }).listVoices('k');
  assert.deepEqual(voices.map((v) => v.id), ['a', 'b']);
  assert.equal(new URL(fetch.calls[1].url).searchParams.get('next_page_token'), 'p2');
});

test('convert posts 16 kHz PCM to the voice changer stream and passes every chunk on', async () => {
  const fetch = fakeFetch(streamOf([1, 2, 3], [4, 5]));
  const client = new ElevenLabsClient({ fetch, baseUrl: BASE });
  const pcm = new Uint8Array([10, 0, 20, 0, 30, 0]);
  const chunks = [];
  const result = await client.convert('k-9', 'voz 1', pcm, (c) => chunks.push([...c]));

  const { url, init } = fetch.calls[0];
  const u = new URL(url);
  assert.equal(u.pathname, '/v1/voice-changer/voz%201/stream');
  assert.equal(u.searchParams.get('output_format'), 'pcm_24000');
  assert.equal(init.method, 'POST');
  assert.equal(init.headers['xi-api-key'], 'k-9');
  const parts = parseMultipart(init);
  assert.equal(parts.model_id, MODEL_ID);
  assert.equal(parts.file_format, 'pcm_s16le_16');
  assert.deepEqual([...parts.audio], [...pcm]);
  assert.deepEqual(chunks, [[1, 2, 3], [4, 5]]);
  assert.deepEqual(result, { bytes: 5, sampleRate: 24000 });
});

for (const [status, detail, code] of [
  [401, { status: 'invalid_api_key', message: 'Invalid API key' }, 'invalid_key'],
  [401, { status: 'quota_exceeded', message: 'This request exceeds your quota' }, 'no_credits'],
  [401, { status: 'missing_permissions', message: 'missing the permission speech_to_speech' }, 'missing_permission'],
  [404, { status: 'voice_not_found', message: 'A voice with that id was not found' }, 'voice_not_found'],
  [429, { status: 'too_many_concurrent_requests', message: 'busy' }, 'busy'],
  [500, { status: 'internal', message: 'oops' }, 'server'],
]) {
  test(`HTTP ${status} ${detail.status} becomes error code ${code}`, async () => {
    const fetch = fakeFetch(json(status, { detail }));
    const client = new ElevenLabsClient({ fetch, baseUrl: BASE });
    await assert.rejects(client.convert('k', 'v', new Uint8Array(2), () => {}), (err) => {
      assert.ok(err instanceof ElevenLabsError);
      assert.equal(err.code, code);
      assert.equal(err.status, status);
      return true;
    });
  });
}

test('a network failure becomes error code offline', async () => {
  const fetch = fakeFetch(new TypeError('fetch failed'));
  const client = new ElevenLabsClient({ fetch, baseUrl: BASE });
  await assert.rejects(client.listVoices('k'), (err) => err instanceof ElevenLabsError && err.code === 'offline');
});
