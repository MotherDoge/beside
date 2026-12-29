import { Ear } from "./ear.js";
const RATE = 16000, TENTH = RATE / 10;
/** Records from the microphone as 16 kHz samples, from start() until they stop talking or stop(). */
export class Recorder {
  constructor(onLevel, onFinished) { this.onLevel = onLevel; this.onFinished = onFinished; this.parts = []; this.n = 0; this.sum = 0; this.count = 0; this.ear = new Ear(); }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.ctx = new AudioContext({ sampleRate: RATE });
    await this.ctx.audioWorklet.addModule("tap-worklet.js");
    if (this.stopped) return this.#close();
    const tap = new AudioWorkletNode(this.ctx, "tap");
    tap.port.onmessage = ({ data }) => {
      if (this.stopped) return;
      this.parts.push(data); this.n += data.length;
      for (const s of data) {
        this.sum += s * s;
        if (++this.count < TENTH) continue;
        const level = Math.sqrt(this.sum / TENTH);
        this.sum = this.count = 0;
        this.ear.hear(level);
        this.onLevel(Math.min(1, level * 8));
      }
      if (this.ear.finished) this.onFinished();
    };
    this.ctx.createMediaStreamSource(this.stream).connect(tap);
  }
  #close() { this.stream?.getTracks().forEach((t) => t.stop()); this.ctx?.close(); }
  stop() {
    this.stopped = true;
    this.#close();
    const all = new Float32Array(this.n);
    let at = 0;
    for (const p of this.parts) { all.set(p, at); at += p.length; }
    return all;
  }
}
