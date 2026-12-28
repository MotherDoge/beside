import { pickVoice } from "./voice.js";
// The computer's own voices. A language without one is shown and not read:
// words read by the wrong voice are worse than silence.
let wanted = 0;
export const hush = () => { wanted++; speechSynthesis.cancel(); };
const voices = () => new Promise((r) => {
  const now = speechSynthesis.getVoices();
  if (now.length) return r(now);
  const done = () => r(speechSynthesis.getVoices());
  speechSynthesis.addEventListener("voiceschanged", done, { once: true });
  setTimeout(done, 1500);
});
export async function speak(text, lang) {
  hush();
  const mine = wanted, voice = pickVoice(await voices(), lang);
  if (!voice || mine !== wanted) return;
  // Chromium stops long speech part-way, so go sentence by sentence.
  for (const s of new Intl.Segmenter(lang, { granularity: "sentence" }).segment(text)) {
    const u = new SpeechSynthesisUtterance(s.segment);
    u.voice = voice; u.lang = voice.lang; u.rate = 0.88;
    speechSynthesis.speak(u);
  }
}
