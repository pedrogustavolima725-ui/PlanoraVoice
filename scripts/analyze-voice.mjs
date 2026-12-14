#!/usr/bin/env node
// Gera o perfil de uma voz de referência (tom mediano + timbre por banda).
// Uso: node scripts/analyze-voice.mjs <arquivo de áudio> > src/audio/profiles/mulher.js
// Precisa do ffmpeg no PATH. Só o perfil numérico vai para o repositório.

import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { computeProfile } from '../src/audio/dsp/timbre.js';

const file = process.argv[2];
if (!file) {
  console.error('Uso: node scripts/analyze-voice.mjs <arquivo de áudio>');
  process.exit(1);
}

const SR = 48000;
const raw = execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], {
  maxBuffer: 512 * 1024 * 1024,
});
const signal = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
const { pitchHz, bands } = computeProfile(signal, SR);

process.stdout.write(`// Gerado por scripts/analyze-voice.mjs a partir de "${basename(file)}".
// Perfil da voz de referência "Mulher": tom mediano (Hz) e nível por banda de
// 1/3 de oitava (dB, média 0), de 100 Hz a 8 kHz. Não edite à mão.
export const MULHER_PROFILE = {
  pitchHz: ${pitchHz},
  bands: [${bands.join(', ')}],
};
`);
