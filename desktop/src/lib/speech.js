// Speech to text on this computer: the recording never leaves it. Whisper
// knows about 100 languages, some much better than others.
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";

const HOST = process.env.TAPALONG_SPEECH_HOST ?? "https://huggingface.co/csukuangfj/sherpa-onnx-whisper-";
const FILES = ["encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt"];
export const MODEL = "small";   // "base" is half the size and mishears too much
export const FILE_INFO = {
  "encoder.int8.onnx": { size: 112442483, sha256: "4cbe7b22fa9026b843b60a68640c747de05bafb1a11b57edc0e66c232d9f33a9" },
  "decoder.int8.onnx": { size: 262226114, sha256: "acad50b5c782696e91b55914cc5ab4f756f1532f76e22aa6fc615f39fb69a8ee" },
  "tokens.txt": { size: 816730, sha256: "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126" },
};

// Whisper's codes differ from the modern ones here and there.
const WHISPER = { fil: "tl", he: "he", nb: "no", jv: "jw", cmn: "zh", yue: "zh" };
export const whisperCode = (tag) => { const l = new Intl.Locale(tag).language; return WHISPER[l] ?? l; };

export class Speech {
  constructor(dir) { this.dir = dir; }
  #path(file) { return join(this.dir, `${MODEL}-${file}`); }
  ready() { return FILES.every((f) => existsSync(this.#path(f))); }

  /** Downloads what is missing. A file that isn't byte for byte the one we chose is thrown away. */
  async prepare(onProgress = () => {}) {
    if (this.ready()) return;
    mkdirSync(this.dir, { recursive: true });
    const total = FILES.reduce((n, f) => n + FILE_INFO[f].size, 0);
    let got = 0;
    for (const f of FILES) {
      const to = this.#path(f);
      if (existsSync(to)) { got += FILE_INFO[f].size; continue; }
      const res = await fetch(`${HOST}${MODEL}/resolve/8f3c18b358db4d1f2fc1eae49d75cd20989e4309/${MODEL}-${f}`, { signal: AbortSignal.timeout(3_600_000) });
      if (!res.ok || !res.body) throw new Error(`speech model: ${res.status}`);
      const hash = createHash("sha256"), out = createWriteStream(to + ".part");
      try {
        for await (const chunk of res.body) {
          hash.update(chunk);
          got += chunk.length;
          onProgress(Math.min(1, got / total));
          if (!out.write(chunk)) await new Promise((r) => out.once("drain", r));
        }
      } finally { await new Promise((r) => out.end(r)); }
      if (hash.digest("hex") !== FILE_INFO[f].sha256) { rmSync(to + ".part"); throw new Error(`speech model: ${f} is not the expected file`); }
      renameSync(to + ".part", to);
    }
  }

  /** samples: Float32Array at 16 kHz. Runs off the main thread so the card stays alive. */
  async listen(tag, samples) {
    const path = Object.fromEntries(FILES.map((f) => [f.split(".")[0], this.#path(f)]));
    return new Promise((resolve, reject) => {
      const w = new Worker(new URL("./speech-worker.js", import.meta.url), { workerData: { path, language: whisperCode(tag), samples } });
      w.once("message", (m) => { resolve(m); w.terminate(); });
      w.once("error", reject);
      w.once("exit", () => reject(new Error("speech stopped")));
    });
  }
}

/** Whisper hears 30 seconds at a time: cut long speech at its quietest moment before that. */
export function pieces(samples, rate = 16000, max = 28, look = 8) {
  const out = [];
  let from = 0;
  while (samples.length - from > max * rate) {
    const win = rate / 5;
    let best = from + max * rate, quiet = Infinity;
    for (let i = from + (max - look) * rate; i + win <= from + max * rate; i += win) {
      let e = 0;
      for (let j = i; j < i + win; j++) e += samples[j] ** 2;
      if (e < quiet) { quiet = e; best = i + win / 2; }
    }
    out.push(samples.subarray(from, best));
    from = best;
  }
  out.push(samples.subarray(from));
  return out;
}

/** Whether anyone spoke. Whisper makes up sentences when given silence. */
export function heard(samples, rate = 16000) {
  const win = rate / 10;
  let loud = 0;
  for (let i = 0; i + win <= samples.length; i += win) {
    let e = 0;
    for (let j = i; j < i + win; j++) e += samples[j] ** 2;
    if (Math.sqrt(e / win) > 0.008) loud++;
  }
  return loud >= 3;
}
