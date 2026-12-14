import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeLabel, isCable, realDevices, pickInput, pickOutput, findDefaultOutputLabel,
} from '../src/audio/devices.js';

const dev = (deviceId, label, kind) => ({ deviceId, label, kind });
const mic = (id, label) => dev(id, label, 'audioinput');
const spk = (id, label) => dev(id, label, 'audiooutput');

const INPUTS = [
  mic('default', 'Padrão - CABLE Output (VB-Audio Virtual Cable)'),
  mic('communications', 'Comunicação - CABLE Output (VB-Audio Virtual Cable)'),
  mic('cable', 'CABLE Output (VB-Audio Virtual Cable)'),
  mic('realtek', 'Microfone (Realtek(R) Audio)'),
  mic('usb', 'Microfone (HyperX Cloud) (0951:16a4)'),
];
const OUTPUTS_WITH_CABLE = [
  spk('default', 'Padrão - Alto-falantes (Realtek(R) Audio)'),
  spk('spk', 'Alto-falantes (Realtek(R) Audio)'),
  spk('cablein', 'CABLE Input (VB-Audio Virtual Cable)'),
];
const OUTPUTS_NO_CABLE = OUTPUTS_WITH_CABLE.filter((d) => d.deviceId !== 'cablein');

test("normalizeLabel strips 'Padrão - ' and '(0bda:5689)'", () => {
  assert.equal(normalizeLabel('Padrão - Microfone (Webcam C920) (0bda:5689)'), 'Microfone (Webcam C920)');
  assert.equal(normalizeLabel('Default - Microphone (USB)'), 'Microphone (USB)');
  assert.equal(normalizeLabel('Communications -  Headset  Mic'), 'Headset Mic');
  assert.equal(normalizeLabel(''), '');
});

test('isCable recognises VB-Audio endpoints only', () => {
  assert.ok(isCable('CABLE Output (VB-Audio Virtual Cable)'));
  assert.ok(isCable('CABLE Input (VB-Audio Virtual Cable)'));
  assert.ok(!isCable('Microfone (Realtek(R) Audio)'));
  assert.ok(!isCable('Cable modem speaker'));
});

test('realDevices drops the default and communications entries', () => {
  assert.deepEqual(realDevices(INPUTS).map((d) => d.deviceId), ['cable', 'realtek', 'usb']);
});

test('pickOutput without cable or saved returns null', () => {
  assert.deepEqual(pickOutput(OUTPUTS_NO_CABLE, { savedId: null }), { id: null, reason: 'none' });
});

test('pickOutput prefers saved, then CABLE Input', () => {
  assert.deepEqual(pickOutput(OUTPUTS_WITH_CABLE, { savedId: 'spk' }), { id: 'spk', reason: 'saved' });
  assert.deepEqual(pickOutput(OUTPUTS_WITH_CABLE, { savedId: null }), { id: 'cablein', reason: 'cable' });
});

test("pickOutput honours an explicit 'none' choice", () => {
  assert.deepEqual(pickOutput(OUTPUTS_WITH_CABLE, { savedId: 'none' }), { id: null, reason: 'saved' });
});

test('pickOutput with stale savedId falls back to cable', () => {
  assert.deepEqual(pickOutput(OUTPUTS_WITH_CABLE, { savedId: 'gone' }), { id: 'cablein', reason: 'cable' });
  assert.deepEqual(pickOutput(OUTPUTS_NO_CABLE, { savedId: 'gone' }), { id: null, reason: 'none' });
});

test('pickInput never returns a cable even if saved', () => {
  assert.notEqual(pickInput(INPUTS, { savedId: 'cable', originalName: null }), 'cable');
  assert.equal(pickInput([INPUTS[0], INPUTS[2]], { savedId: null, originalName: null }), null);
});

test('pickInput uses originalName matched by normalized label (USB suffix)', () => {
  assert.equal(pickInput(INPUTS, { savedId: null, originalName: 'Microfone (HyperX Cloud)' }), 'usb');
});

test('pickInput with stale savedId falls back to original mic', () => {
  assert.equal(pickInput(INPUTS, { savedId: 'gone', originalName: 'Microfone (Realtek(R) Audio)' }), 'realtek');
  assert.equal(pickInput(INPUTS, { savedId: 'gone', originalName: null }), 'realtek');
});

test('pickInput keeps a valid saved mic', () => {
  assert.equal(pickInput(INPUTS, { savedId: 'usb', originalName: 'Microfone (Realtek(R) Audio)' }), 'usb');
});

test('findDefaultOutputLabel reads the default entry', () => {
  assert.equal(findDefaultOutputLabel(OUTPUTS_WITH_CABLE), 'Alto-falantes (Realtek(R) Audio)');
  assert.equal(findDefaultOutputLabel([]), null);
});
