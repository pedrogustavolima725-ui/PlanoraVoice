// Escolha de microfone e saída (funções puras sobre enumerateDevices()).

const PREFIX = /^(padrão|default|comunicação|comunicações|communications)\s*-\s*/i;
const USB_SUFFIX = /\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i;

export function normalizeLabel(label = '') {
  return label.replace(PREFIX, '').replace(USB_SUFFIX, '').replace(/\s+/g, ' ').trim();
}

export function isCable(label = '') {
  return /VB-Audio|\bCABLE (Input|Output)\b/i.test(label);
}

export function realDevices(list) {
  return list.filter((d) => d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications');
}

/**
 * Microfone a capturar: o salvo (se ainda existe e não é o cabo), senão o
 * microfone que era o padrão do Windows, senão o primeiro que não é cabo.
 * Nunca devolve o cabo: capturar dele faria um laço de áudio.
 */
export function pickInput(inputs, { savedId, originalName }) {
  const usable = realDevices(inputs).filter((d) => !isCable(d.label));
  if (savedId && usable.some((d) => d.deviceId === savedId)) return savedId;
  if (originalName) {
    const wanted = normalizeLabel(originalName);
    const match = usable.find((d) => normalizeLabel(d.label) === wanted);
    if (match) return match.deviceId;
  }
  const defaultEntry = inputs.find((d) => d.deviceId === 'default');
  if (defaultEntry) {
    const wanted = normalizeLabel(defaultEntry.label);
    const match = usable.find((d) => normalizeLabel(d.label) === wanted);
    if (match) return match.deviceId;
  }
  return usable.length ? usable[0].deviceId : null;
}

/**
 * Saída: a escolhida pelo usuário ('none' = nenhuma), senão o "CABLE Input",
 * senão nenhuma — nunca os alto-falantes por conta própria (microfonia).
 */
export function pickOutput(outputs, { savedId }) {
  if (savedId === 'none') return { id: null, reason: 'saved' };
  const real = realDevices(outputs);
  if (savedId && real.some((d) => d.deviceId === savedId)) return { id: savedId, reason: 'saved' };
  const cable = real.find((d) => isCable(d.label) && /input/i.test(d.label));
  if (cable) return { id: cable.deviceId, reason: 'cable' };
  return { id: null, reason: 'none' };
}

export function findDefaultOutputLabel(outputs) {
  const d = outputs.find((x) => x.deviceId === 'default');
  return d ? normalizeLabel(d.label) : null;
}
