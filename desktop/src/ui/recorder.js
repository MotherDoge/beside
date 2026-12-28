const RATE = 16000, LONGEST = 60;
/** Records from the microphone as 16 kHz samples, only between start() and stop(). */
export class Recorder {
  constructor(onLevel) { this.onLevel = onLevel; this.parts = []; this.n = 0; this.full = () => {}; }
  async start() {
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    this.ctx = new AudioContext({ sampleRate: RATE });
    await this.ctx.audioWorklet.addModule("tap-worklet.js");
    const tap = new AudioWorkletNode(this.ctx, "tap");
    tap.port.onmessage = ({ data }) => {
      if (this.stopped) return;
      this.parts.push(data); this.n += data.length;
      let e = 0; for (const s of data) e += s * s;
      this.onLevel(Math.min(1, Math.sqrt(e / data.length) * 8));
      if (this.n > RATE * LONGEST) this.full();
    };
    this.ctx.createMediaStreamSource(this.stream).connect(tap);
  }
  stop() {
    this.stopped = true;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.ctx?.close();
    const all = new Float32Array(this.n);
    let at = 0;
    for (const p of this.parts) { all.set(p, at); at += p.length; }
    return all;
  }
}
