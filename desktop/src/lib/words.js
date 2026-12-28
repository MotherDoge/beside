import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Which strings file serves a language tag. Same rule as the server: script first, region ignored. */
export function fileKey(tag) {
  const l = new Intl.Locale(tag), full = l.maximize();
  return full.script === new Intl.Locale(l.language).maximize().script ? l.language : `${l.language}-${full.script}`;
}
const read = (f) => JSON.parse(readFileSync(f, "utf8"));

export class Words {
  constructor({ dir, cacheDir, api }) { this.dir = dir; this.cacheDir = cacheDir; this.api = api; this.en = read(join(dir, "en.json")); }
  bundled() { return readdirSync(this.dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); }
  /** Words on this computer, or null when they have to be fetched. */
  local(tag) {
    const f = [this.dir, this.cacheDir].map((d) => join(d, `${fileKey(tag)}.json`)).find(existsSync);
    return f ? { ...this.en, ...read(f) } : null;
  }
  async get(tag) {
    const here = this.local(tag);
    if (here) return here;
    const words = await this.api.strings(tag);
    writeFileSync(join(this.cacheDir, `${fileKey(tag)}.json`), JSON.stringify(words));
    return { ...this.en, ...words };
  }
}

// Languages offered beyond the bundled ones; the server translates these on first use.
const MORE = "af ak am as ay az be bg bho bm bs ca ceb ckb co cy da doi dv ee eo et eu fi fo fy ga gd gl gn ha haw hmn hr ht hy ig ilo is jv ka kk km kok kri ku ky la lb lg ln lo lt lus lv mai mg mi mk mn mni mt my ne no nso ny om or ps qu rn rw sa sd si sk sl sm sn so sq sr st su tg ti tk tn to ts tt ug uz wo xh yi yo yue zu".split(" ");
export function languages(bundled, inLang) {
  const names = new Intl.DisplayNames([inLang, "en"], { type: "language" });
  return [...new Set([...bundled, ...MORE])].map((code) => {
    let own = code;
    try { own = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code; } catch { /* no data for it */ }
    return { code, own: own === code ? names.of(code) : own, name: names.of(code), bundled: bundled.includes(code) };
  }).filter((l) => l.name && l.name !== l.code)
    .sort((a, b) => b.bundled - a.bundled || a.own.localeCompare(b.own));
}
