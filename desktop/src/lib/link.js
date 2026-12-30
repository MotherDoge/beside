// The way from the person's phone to this computer, over their own Wi-Fi.
// Nothing goes through a server, and no port is open until a phone is being
// connected or has been.
//
// One line of JSON each way over TCP. Connecting: both sides make a key pair,
// the phone promises its half before it sees the computer's (so nobody in
// between can pick a half that gives the same number), and the person copies
// the six digits the phone shows onto the computer. From then on every line is
// sealed (AES-256-GCM) and numbered, so it can't be read, changed or replayed.
// The other half is android/…/Link.kt.
import { createServer } from "node:net";
import { createCipheriv, createDecipheriv, createECDH, createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";

export const PORT = 47830;
const CURVE = "prime256v1", LONGEST = 16_384, DOOR_OPEN = 5 * 60_000;

const sha = (...b) => createHash("sha256").update(Buffer.concat(b)).digest();
export const promise = (key, nonce) => sha(key, nonce).toString("hex");

/** What both sides work out from the same four public values and the shared secret. */
export function agree(secret, { phoneKey, computerKey, phoneNonce, computerNonce }) {
  const all = sha(Buffer.from("beside link 1"), phoneKey, computerKey, phoneNonce, computerNonce);
  const k = Buffer.from(hkdfSync("sha256", secret, all, "beside keys", 72));
  return {
    up: k.subarray(0, 32), down: k.subarray(32, 64), id: k.subarray(64, 72).toString("hex"),
    code: String(sha(Buffer.from("beside code"), all).readUInt32BE(0) % 1_000_000).padStart(6, "0"),
  };
}

export function seal(key, about, value) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(about));
  return Buffer.concat([iv, c.update(JSON.stringify(value), "utf8"), c.final(), c.getAuthTag()]).toString("base64");
}
/** Throws when it was not sealed with this key for this purpose. */
export function unseal(key, about, box) {
  const b = Buffer.from(String(box), "base64");
  if (b.length < 29) throw new Error("not sealed");
  const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(about)).setAuthTag(b.subarray(-16));
  return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8"));
}

/** The digits of the keyboards people type them on. */
const digits = (s) => String(s).replace(/[٠-٩۰-۹]/g, (c) => String(c.codePointAt(0) & 15)).replace(/[०-९]/g, (c) => String(c.codePointAt(0) - 0x966)).replace(/[^0-9]/g, "");

export class Link {
  /**
   * @param d.store  keeps the connected phone
   * @param d.name   what the phone calls this computer
   * @param d.order  async (order) => what is going on here now
   */
  constructor(d) { this.d = d; this.last = this.phone?.last ?? 0; }
  get phone() { return this.d.store.get("phone"); }

  /** Listens if there is a reason to, and stops when there is none. */
  async refresh(port = PORT) {
    if (!this.phone && !this.door) { this.server?.close(); this.server = null; return; }
    if (this.server) return;
    const server = createServer((s) => this.#visitor(s));
    server.maxConnections = 20;
    await new Promise((yes, no) => { server.once("error", no); server.listen(port, "0.0.0.0", yes); });
    server.on("error", () => {});
    this.server = server;
  }

  /** Waits for a phone. `tell` hears "waiting", "code" (type it now), "wrong", "ready" or "closed". */
  async open(tell, port) {
    this.close();
    this.door = { tell, guest: null, timer: setTimeout(() => { this.close(); tell("closed"); }, DOOR_OPEN) };
    try { await this.refresh(port); } catch (e) { this.close(); throw e; }
    tell("waiting");
  }
  close() {
    if (!this.door) return;
    clearTimeout(this.door.timer); this.door.guest?.socket.destroy(); this.door = null;
    this.refresh().catch(() => {});
  }

  /** The person has typed the number from the phone. */
  typed(code) {
    const { door } = this, guest = door?.guest;
    if (!guest?.keys) return;
    door.guest = null;
    const a = Buffer.from(digits(code).padEnd(6, "x")), b = Buffer.from(guest.keys.code);
    if (a.length !== b.length || !timingSafeEqual(a, b)) { guest.socket.destroy(); door.tell("wrong"); return; }
    const { up, down, id } = guest.keys;
    this.last = 0;
    this.d.store.set("phone", { id, name: guest.name, up: up.toString("base64"), down: down.toString("base64"), last: 0 });
    say(guest.socket, { box: seal(down, "welcome", { name: this.d.name() }) });
    guest.socket.end();
    clearTimeout(door.timer); this.door = null;
    door.tell("ready");
  }

  forget() { this.d.store.set("phone", null); this.last = 0; return this.refresh(); }

  async #visitor(socket) {
    socket.setTimeout(10_000, () => socket.destroy());
    socket.on("error", () => {});
    const next = lines(socket);
    try {
      const hello = await next();
      if (hello.beside) say(socket, { beside: 1, open: !!this.door });
      else if (hello.pair) return await this.#guest(socket, hello, next);
      else if (hello.box) say(socket, await this.#order(hello));
      socket.end();
    } catch { socket.destroy(); }
  }

  async #guest(socket, { promised }, next) {
    const { door } = this;
    if (!door || door.guest) { say(socket, { busy: 1 }); socket.end(); return; }
    const guest = (door.guest = { socket });
    socket.on("close", () => { if (this.door === door && door.guest === guest) { door.guest = null; door.tell("waiting"); } });
    const mine = createECDH(CURVE), computerKey = mine.generateKeys(), computerNonce = randomBytes(16);
    say(socket, { key: computerKey.toString("base64"), nonce: computerNonce.toString("base64") });
    const m = await next(), phoneKey = Buffer.from(m.key, "base64"), phoneNonce = Buffer.from(m.nonce, "base64");
    if (phoneKey.length !== 65 || phoneNonce.length !== 16 || promise(phoneKey, phoneNonce) !== promised) throw new Error("broke its promise");
    const keys = agree(mine.computeSecret(phoneKey), { phoneKey, computerKey, phoneNonce, computerNonce });
    guest.name = String(unseal(keys.up, "name", m.box).name || "").slice(0, 40) || "…";
    guest.keys = keys;
    socket.setTimeout(DOOR_OPEN);
    door.tell("code");
  }

  async #order({ id, n, box }) {
    const { phone } = this;
    if (!phone || id !== phone.id) return { unknown: 1 };
    const order = unseal(Buffer.from(phone.up, "base64"), `${id}:${n}`, box);
    // Each number works once. Only what does something needs to be remembered after a restart.
    if (!Number.isSafeInteger(n) || n <= this.last) throw new Error("heard before");
    this.last = n;
    if (order.do !== "look") this.d.store.set("phone", { ...phone, last: n });
    return { box: seal(Buffer.from(phone.down, "base64"), `${id}:${n}`, await this.d.order(order)) };
  }
}

const say = (socket, m) => { if (socket.writable) socket.write(JSON.stringify(m) + "\n"); };

/** Reads one JSON object per line, and hangs up on anything that goes on for too long. */
function lines(socket) {
  let text = "", wake = null, over = false;
  socket.setEncoding("utf8");
  socket.on("data", (d) => { text += d; if (text.length > LONGEST) socket.destroy(); wake?.(); });
  for (const e of ["end", "close"]) socket.on(e, () => { over = true; wake?.(); });
  return async () => {
    for (;;) {
      const i = text.indexOf("\n");
      if (i >= 0) { const l = text.slice(0, i); text = text.slice(i + 1); return JSON.parse(l); }
      if (over) throw new Error("gone");
      await new Promise((r) => { wake = r; });
    }
  };
}
