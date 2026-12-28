import { createRequire } from "node:module";
import { parentPort, workerData } from "node:worker_threads";
import { pieces } from "./speech.js";
const sherpa = createRequire(import.meta.url)("sherpa-onnx-node");

const { path, language, samples } = workerData;
const recognizer = new sherpa.OfflineRecognizer({
  modelConfig: { whisper: { encoder: path.encoder, decoder: path.decoder, language, task: "transcribe" }, tokens: path.tokens, numThreads: 4 },
});
const text = pieces(samples).map((p) => {
  const s = recognizer.createStream();
  // The default cap of 6 tokens a second cuts sentences short, most of all in
  // scripts that need several tokens for one letter.
  s.setOption("max_tokens_per_second", "40");
  s.setOption("max_context_tokens", "448");
  s.acceptWaveform({ samples: p, sampleRate: 16000 });
  recognizer.decode(s);
  return recognizer.getResult(s).text.trim();
}).join(" ").trim();
parentPort.postMessage(text);
