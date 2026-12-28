import { readFileSync, renameSync, writeFileSync } from "node:fs";

/** Settings in one small file, written whole so that a power cut can't leave half of one. */
export class Store {
  constructor(file) { this.file = file; try { this.data = JSON.parse(readFileSync(file, "utf8")); } catch { this.data = {}; } }
  get(k, fallback = null) { return this.data[k] ?? fallback; }
  set(k, v) {
    this.data[k] = v;
    writeFileSync(this.file + ".new", JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(this.file + ".new", this.file);
  }
}
