// iOS reads the sentences it shows by itself from one folder per language.
// Run before building:  node scripts/ios-words.ts
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
const from = new URL("../shared/strings/", import.meta.url), to = new URL("../ios/Tapalong/Languages/", import.meta.url);
rmSync(to, { recursive: true, force: true });
for (const f of readdirSync(from).filter((f) => f.endsWith(".json"))) {
  const w = JSON.parse(readFileSync(new URL(f, from), "utf8")), code = f.replace(".json", "").replace(/^zh$/, "zh-Hans");
  const dir = new URL(`${code}.lproj/`, to);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL("InfoPlist.strings", dir), ["NSMicrophoneUsageDescription", "NSSpeechRecognitionUsageDescription"].map((k) => `${k} = ${JSON.stringify(w.mic_reason)};\n`).join(""));
}
