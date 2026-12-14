import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VOICES, getVoice } from '../src/audio/presets.js';
import { MULHER_PROFILE } from '../src/audio/profiles/mulher.js';

test('has the 12 effect voices in spec order plus the ElevenLabs voice', () => {
  assert.deepEqual(
    VOICES.map((v) => v.id),
    ['normal', 'mulher', 'elevenlabs', 'masculo', 'maduro', 'bebe', 'alien', 'banana', 'robo', 'monstro', 'esquilo', 'demonio', 'radio'],
  );
  assert.deepEqual(
    VOICES.map((v) => v.name),
    ['Normal', 'Mulher', 'Voz ElevenLabs', 'Homem Másculo', 'Homem Maduro', 'Bebê', 'Alien', 'Banana', 'Robô', 'Monstro', 'Esquilo', 'Demônio', 'Rádio'],
  );
});

test("every voice has name, icon, color, description and engine 'dsp', except the one 'cloud' voice", () => {
  for (const v of VOICES) {
    assert.ok(v.name && v.icon && v.description, v.id);
    assert.match(v.color, /^#[0-9a-f]{6}$/i, v.id);
    assert.equal(v.engine, v.id === 'elevenlabs' ? 'cloud' : 'dsp', v.id);
  }
});

test('mulher uses MULHER_PROFILE pitch and timbre, formant 1.25, pitch 9', () => {
  const m = getVoice('mulher');
  assert.equal(m.voice.targetHz, MULHER_PROFILE.pitchHz);
  assert.deepEqual(m.voice.timbre, MULHER_PROFILE.bands);
  assert.equal(m.voice.formant, 1.25);
  assert.equal(m.voice.pitch, 9);
});

test("esquilo formant is 'follow'", () => {
  assert.equal(getVoice('esquilo').voice.formant, 'follow');
});

test('normal has no processing at all', () => {
  const n = getVoice('normal');
  for (const key of ['voice', 'layers', 'filters', 'distortion', 'ringMod', 'comb', 'chorus', 'echo', 'reverb']) {
    assert.equal(n[key], undefined, key);
  }
});

test("getVoice('x') returns normal", () => {
  assert.equal(getVoice('x').id, 'normal');
  assert.equal(getVoice(undefined).id, 'normal');
});
