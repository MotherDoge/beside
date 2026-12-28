registerProcessor("tap", class extends AudioWorkletProcessor {
  buf = new Float32Array(1600); n = 0;
  process([input]) {
    for (const s of input[0] ?? []) { this.buf[this.n++] = s; if (this.n === this.buf.length) { this.port.postMessage(this.buf.slice()); this.n = 0; } }
    return true;
  }
});
