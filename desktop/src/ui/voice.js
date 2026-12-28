/** The best voice for a language, or null. */
export function pickVoice(all, lang) {
  const l = lang.toLowerCase(), base = l.split("-")[0], tag = (x) => x.lang.toLowerCase().replace("_", "-");
  const same = all.filter((x) => tag(x) === l), near = all.filter((x) => tag(x).split("-")[0] === base);
  // Voices on this computer first: they work without internet and say nothing to anyone.
  return same.find((x) => x.localService) ?? near.find((x) => x.localService) ?? same[0] ?? near[0] ?? null;
}
