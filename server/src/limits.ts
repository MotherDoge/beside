import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

/** A phone's identity is a random number signed by us. No name, no account. */
export class Devices {
  private secret: string;
  constructor(secret: string) { this.secret = secret; }
  create(): string { const id = randomUUID(); return `${id}.${this.sign(id)}`; }
  /** The device id, or null when we did not issue this token. */
  check(token: string | undefined): string | null {
    const [id, mac] = (token ?? "").split(".");
    if (!id || !mac) return null;
    const a = Buffer.from(mac), b = Buffer.from(this.sign(id));
    return a.length === b.length && timingSafeEqual(a, b) ? id : null;
  }
  private sign(id: string) { return createHmac("sha256", this.secret).update(id).digest("base64url"); }
}

/**
 * Counts per UTC day, in memory. Right for one server process. A second
 * process needs a shared store, or each would allow the full amount.
 */
export class DailyLimit {
  private day = ""; private counts = new Map<string, number>();
  private max: number; private now: () => Date;
  constructor(max: number, now: () => Date = () => new Date()) { this.max = max; this.now = now; }
  take(key: string): boolean {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) { this.day = today; this.counts.clear(); }
    const n = this.counts.get(key) ?? 0;
    if (n >= this.max) return false;
    this.counts.set(key, n + 1);
    return true;
  }
}
