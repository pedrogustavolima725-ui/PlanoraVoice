// AudioWorkletProcessor 'tap-processor': copia o microfone em blocos de 2048
// amostras para a página (onde as frases são montadas). Não altera o som.

const BLOCK = 2048;

class TapProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(BLOCK);
    this.fill = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (channel) {
      for (let i = 0; i < channel.length; i++) {
        this.buf[this.fill++] = channel[i];
        if (this.fill === BLOCK) {
          this.port.postMessage(this.buf, [this.buf.buffer]);
          this.buf = new Float32Array(BLOCK);
          this.fill = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('tap-processor', TapProcessor);
