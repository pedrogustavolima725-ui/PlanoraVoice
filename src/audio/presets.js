// As vozes do PlanoraVoice. Cada voz é só dados: a cadeia de áudio é montada
// a partir destes campos (ver chain.js). engine 'dsp' = efeito local;
// engine 'cloud' = ElevenLabs (ver engine.js e audio/cloud/);
// (só os dados de efeito abaixo valem para vozes 'dsp').
//
// voice:   { pitch (semitons), formant (fator ou 'follow'), targetHz?, timbre?, vibrato? }
// layers:  vozes extras em paralelo { pitch, formant, gain }
// filters: [{ type, frequency, Q?, gain? }] (BiquadFilterNode)
// distortion { amount } · ringMod { frequency, mix } · comb { delay, feedback, mix }
// chorus { rate, depth, delay, mix } · echo { delay, feedback, mix }
// reverb { seconds, decay, mix, tone } · gain (ganho final)

import { MULHER_PROFILE } from './profiles/mulher.js';

export const VOICES = [
  {
    id: 'normal', name: 'Normal', icon: '🎙️', color: '#8b93a7', engine: 'dsp',
    description: 'Sua voz, sem efeito',
  },
  {
    id: 'mulher', name: 'Mulher', icon: '👩', color: '#ff5fa2', engine: 'dsp',
    description: 'Feminina, ajustada à voz de referência',
    voice: { pitch: 9, formant: 1.25, targetHz: MULHER_PROFILE.pitchHz, timbre: MULHER_PROFILE.bands },
    filters: [{ type: 'highpass', frequency: 120, Q: 0.7 }],
  },
  {
    // Voz real escolhida na conta ElevenLabs do usuário (Voice Changer da API).
    // Sem efeito local: o motor manda a fala por frases e toca a voz convertida.
    id: 'elevenlabs', name: 'Voz ElevenLabs', icon: '✨', color: '#9b7bff', engine: 'cloud',
    description: 'A voz exata da sua conta ElevenLabs',
  },
  {
    id: 'masculo', name: 'Homem Másculo', icon: '🧔', color: '#4f7cff', engine: 'dsp',
    description: 'Grave, encorpado e firme',
    voice: { pitch: -3, formant: 0.88 },
    filters: [
      { type: 'lowshelf', frequency: 160, gain: 4 },
      { type: 'peaking', frequency: 2500, Q: 1, gain: -1 },
    ],
    distortion: { amount: 1.5 },
  },
  {
    id: 'maduro', name: 'Homem Maduro', icon: '👨‍🦳', color: '#c98a4b', engine: 'dsp',
    description: 'Quente, calmo e um pouco rouco',
    voice: { pitch: -2, formant: 0.93 },
    filters: [
      { type: 'peaking', frequency: 250, Q: 0.8, gain: 3 },
      { type: 'highshelf', frequency: 6000, gain: -4 },
    ],
    distortion: { amount: 1.2 },
    reverb: { seconds: 0.5, decay: 6, mix: 0.08, tone: 'dark' },
  },
  {
    id: 'bebe', name: 'Bebê', icon: '👶', color: '#ffd166', engine: 'dsp',
    description: 'Fininha e fofa',
    voice: { pitch: 8, formant: 1.35, vibrato: { rate: 5, depth: 0.3 } },
    filters: [{ type: 'highpass', frequency: 250, Q: 0.7 }],
  },
  {
    id: 'alien', name: 'Alien', icon: '👽', color: '#3ddc97', engine: 'dsp',
    description: 'De outro planeta',
    voice: { pitch: 4, formant: 1.25 },
    ringMod: { frequency: 35, mix: 0.5 },
    chorus: { rate: 0.8, depth: 0.004, delay: 0.012, mix: 0.5 },
    reverb: { seconds: 1.8, decay: 3, mix: 0.25, tone: 'bright' },
  },
  {
    id: 'banana', name: 'Banana', icon: '🍌', color: '#ffe14d', engine: 'dsp',
    description: 'Aguda, borrachuda e boba',
    voice: { pitch: 10, formant: 1.5, vibrato: { rate: 7, depth: 1.2 } },
    filters: [
      { type: 'highpass', frequency: 200, Q: 0.7 },
      { type: 'peaking', frequency: 2000, Q: 1, gain: 3 },
    ],
  },
  {
    id: 'robo', name: 'Robô', icon: '🤖', color: '#5ad1ff', engine: 'dsp',
    description: 'Metálica e eletrônica',
    voice: { pitch: 0, formant: 1 },
    ringMod: { frequency: 55, mix: 1 },
    comb: { delay: 0.009, feedback: 0.55, mix: 0.6 },
    distortion: { amount: 3 },
  },
  {
    id: 'monstro', name: 'Monstro', icon: '👹', color: '#ff6b3d', engine: 'dsp',
    description: 'Grave e assustador',
    voice: { pitch: -7, formant: 0.75 },
    filters: [
      { type: 'lowshelf', frequency: 120, gain: 5 },
      { type: 'lowpass', frequency: 5000, Q: 0.7 },
    ],
    distortion: { amount: 6 },
    reverb: { seconds: 1.2, decay: 4, mix: 0.15, tone: 'dark' },
  },
  {
    id: 'esquilo', name: 'Esquilo', icon: '🐿️', color: '#ff9f43', engine: 'dsp',
    description: 'Acelerada e aguda',
    voice: { pitch: 12, formant: 'follow' },
  },
  {
    id: 'demonio', name: 'Demônio', icon: '😈', color: '#e63946', engine: 'dsp',
    description: 'Duas vozes graves e sombrias',
    voice: { pitch: -5, formant: 0.8 },
    layers: [{ pitch: -12, formant: 0.7, gain: 0.6 }],
    filters: [
      { type: 'lowshelf', frequency: 150, gain: 4 },
      { type: 'lowpass', frequency: 4500, Q: 0.7 },
    ],
    distortion: { amount: 8 },
    reverb: { seconds: 2.5, decay: 3, mix: 0.3, tone: 'dark' },
  },
  {
    id: 'radio', name: 'Rádio', icon: '📻', color: '#a78bfa', engine: 'dsp',
    description: 'Como num rádio antigo',
    voice: { pitch: 0, formant: 1 },
    filters: [
      { type: 'highpass', frequency: 300, Q: 0.9 },
      { type: 'lowpass', frequency: 3400, Q: 0.9 },
      { type: 'peaking', frequency: 1500, Q: 1, gain: 4 },
    ],
    distortion: { amount: 10 },
    gain: 0.8,
  },
];

const BY_ID = new Map(VOICES.map((v) => [v.id, v]));

export function getVoice(id) {
  return BY_ID.get(id) || BY_ID.get('normal');
}
