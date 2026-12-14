// Decodifica PCM 16 bits little-endian que chega em pedaços de tamanho
// qualquer (um pedaço pode terminar no meio de uma amostra).

export class Pcm16Decoder {
  constructor() {
    this.carry = -1;
  }

  push(bytes) {
    const hasCarry = this.carry >= 0;
    const total = bytes.length + (hasCarry ? 1 : 0);
    const out = new Float32Array(total >> 1);
    let byteIndex = 0;
    const byteAt = (i) => (hasCarry ? (i === 0 ? this.carry : bytes[i - 1]) : bytes[i]);
    for (let i = 0; i < out.length; i++) {
      const lo = byteAt(byteIndex++);
      const hi = byteAt(byteIndex++);
      let v = lo | (hi << 8);
      if (v >= 0x8000) v -= 0x10000;
      out[i] = v / 32768;
    }
    this.carry = total % 2 ? byteAt(total - 1) : -1;
    return out;
  }
}
