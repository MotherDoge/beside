import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { Model } from "./model.ts";

export type Strings = Record<string, string>;
export const STRINGS_DIR = new URL("../../shared/strings/", import.meta.url).pathname;
export const english = (): Strings => JSON.parse(readFileSync(join(STRINGS_DIR, "en.json"), "utf8"));

const SYSTEM = `You translate the interface of Tapalong, an app that helps older people use their phone or computer. Translate every value of the JSON object into the requested language and script.
- Everyday spoken words an 80-year-old would use, respectful form of address, short enough for a large button. No technical or borrowed English words where an ordinary word exists.
- Keep the meaning exactly, above all in the privacy and scam texts.
- Keep {name} and the word Tapalong exactly as they are. Keep line breaks.
- A key ending in _title is a heading; a key for a button is an action.`;

const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join();

/** The translation, or an error naming what is wrong with it. Never a half-translated screen. */
export async function translate(model: Model, lang: string, only?: string[]): Promise<Strings> {
  const en = english();
  const keys = only ?? Object.keys(en);
  const schema = { type: "object", additionalProperties: false, required: keys,
    properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])) };
  const name = new Intl.DisplayNames(["en"], { type: "language" }).of(lang);
  const out = await model({ system: SYSTEM, text: `Language: ${name} (${lang})\n${JSON.stringify(Object.fromEntries(keys.map((k) => [k, en[k]])), null, 1)}`, schema }) as Strings;
  for (const k of keys) {
    if (typeof out[k] !== "string" || !out[k].trim()) throw new Error(`${lang}: ${k} is missing`);
    if (names(out[k]) !== names(en[k]!)) throw new Error(`${lang}: ${k} lost its placeholder`);
  }
  return Object.fromEntries(keys.map((k) => [k, out[k]!]));
}

/** Bundled languages first, then ones made on request and kept on disk. */
export class StringStore {
  private pending = new Map<string, Promise<Strings>>();
  private model: Model; private cacheDir: string;
  constructor(model: Model, cacheDir: string) { this.model = model; this.cacheDir = cacheDir; mkdirSync(cacheDir, { recursive: true }); }

  async get(tag: string): Promise<Strings> {
    const loc = new Intl.Locale(tag).minimize();
    // Region matters for words, script matters more: zh-TW must not get zh.
    const max = new Intl.Locale(tag).maximize();
    const plain = new Intl.Locale(loc.language).maximize();
    const key = max.script === plain.script ? loc.language : `${loc.language}-${max.script}`;
    for (const dir of [STRINGS_DIR, this.cacheDir]) {
      const f = join(dir, `${key}.json`);
      if (existsSync(f)) return { ...english(), ...JSON.parse(readFileSync(f, "utf8")) };
    }
    let p = this.pending.get(key);
    if (!p) {
      p = translate(this.model, key).then((s) => { writeFileSync(join(this.cacheDir, `${key}.json`), JSON.stringify(s, null, 2)); return s; })
        .finally(() => this.pending.delete(key));
      this.pending.set(key, p);
    }
    return p;
  }
}
