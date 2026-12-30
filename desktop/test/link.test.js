import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { createECDH, randomBytes } from "node:crypto";
import { Link, agree, promise, seal, unseal } from "../src/lib/link.js";

const memory = () => { const d = {}; return { d, get: (k) => d[k] ?? null, set: (k, v) => { d[k] = structuredClone(v); } }; };
const until = async (ok) => { for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 5)); } throw new Error("waited too long"); };

function rig(store = memory()) {
  const told = [], orders = [];
  const link = new Link({ store, name: () => "Kitchen Mac", order: async (o) => { orders.push(o); return { seq: 1, view: "rest" }; } });
  return { link, told, orders, store, tell: (s) => told.push(s), port: () => link.server.address().port };
}
function call(port) {
  const s = connect(port, "127.0.0.1"); let text = "", over = false;
  s.on("data", (d) => { text += d; }); s.on("close", () => { over = true; }); s.on("error", () => {});
  return { say: (m) => s.write((typeof m === "string" ? m : JSON.stringify(m)) + "\n"), end: () => s.destroy(),
    hear: async () => { await until(() => text.includes("\n") || over); const i = text.indexOf("\n"); if (i < 0) return null; const l = text.slice(0, i); text = text.slice(i + 1); return JSON.parse(l); } };
}
/** What the phone does. */
async function pair(port, { lie = false } = {}) {
  const c = call(port), e = createECDH("prime256v1"), phoneKey = e.generateKeys(), phoneNonce = randomBytes(16);
  c.say({ pair: 1, promised: promise(phoneKey, phoneNonce) });
  const m = await c.hear();
  if (!m?.key) return { c, m };
  const computerKey = Buffer.from(m.key, "base64"), computerNonce = Buffer.from(m.nonce, "base64");
  const k = agree(e.computeSecret(computerKey), { phoneKey, computerKey, phoneNonce, computerNonce });
  c.say({ key: phoneKey.toString("base64"), nonce: (lie ? randomBytes(16) : phoneNonce).toString("base64"), box: seal(k.up, "name", { name: "My phone" }) });
  return { c, k, m };
}
const order = async (port, k, n, o) => { const c = call(port); c.say({ id: k.id, n, box: seal(k.up, `${k.id}:${n}`, o) }); return c.hear(); };

test("no port is open until a phone is being connected", async () => {
  const r = rig(); await r.link.refresh(0); assert.equal(r.link.server ?? null, null);
  await r.link.open(r.tell, 0); assert.ok(r.port()); r.link.close(); await until(() => !r.link.server);
});

test("a phone connects with the number it shows, and can then ask", async () => {
  const r = rig(); await r.link.open(r.tell, 0); const port = r.port();
  const { c, k } = await pair(port);
  await until(() => r.told.at(-1) === "code");
  assert.equal(r.store.get("phone"), null);                       // nothing counts before the number is typed
  r.link.typed(` ${k.code.slice(0, 3)} ${k.code.slice(3)}`);
  assert.deepEqual(unseal(k.down, "welcome", (await c.hear()).box), { name: "Kitchen Mac" });
  assert.deepEqual(r.told, ["waiting", "code", "ready"]);
  assert.equal(r.store.get("phone").name, "My phone");
  const a = await order(port, k, 5, { do: "ask", text: "Show my photos" });
  assert.deepEqual(unseal(k.down, `${k.id}:5`, a.box), { seq: 1, view: "rest" });
  // The same line again, an older one, a changed one, and one from a stranger do nothing.
  assert.equal(await order(port, k, 5, { do: "ask", text: "again" }), null);
  assert.equal(await order(port, k, 4, { do: "ask", text: "older" }), null);
  assert.equal(await order(port, { ...k, up: randomBytes(32) }, 6, { do: "ask", text: "stranger" }), null);
  assert.deepEqual(await order(port, { ...k, id: "0000" }, 7, { do: "ask", text: "x" }), { unknown: 1 });
  assert.deepEqual(r.orders, [{ do: "ask", text: "Show my photos" }]);
  // Nor after a restart.
  await r.link.server.close(); const again = rig(r.store); await again.link.refresh(0);
  assert.equal(await order(again.port(), k, 5, { do: "ask", text: "replayed" }), null);
  assert.deepEqual(again.orders, []);
  await again.link.forget(); assert.equal(again.link.server, null);
});

test("a wrong number connects nobody, and neither does a broken promise", async () => {
  const r = rig(); await r.link.open(r.tell, 0); const port = r.port();
  const { c, k } = await pair(port);
  await until(() => r.told.at(-1) === "code");
  assert.deepEqual((await pair(port)).m, { busy: 1 });            // one at a time
  r.link.typed(k.code === "111111" ? "222222" : "111111");
  assert.equal(await c.hear(), null); assert.equal(r.told.at(-1), "wrong");
  r.link.typed(k.code);                                            // and there is no second guess
  assert.equal(r.store.get("phone"), null);
  const liar = await pair(port, { lie: true });
  assert.equal(await liar.c.hear(), null); assert.equal(r.store.get("phone"), null);
  r.link.close();
});

test("noise and web pages get nothing", async () => {
  const r = rig(); await r.link.open(r.tell, 0);
  const web = call(r.port()); web.say("POST / HTTP/1.1"); assert.equal(await web.hear(), null);
  const long = call(r.port()); long.say("x".repeat(40_000)); assert.equal(await long.hear(), null);
  r.link.close();
});

test("the phone and the computer work out the same keys", () => {
  // The same numbers are in the Android test.
  const b = (n, v) => Buffer.alloc(n, v);
  const k = agree(b(32, 1), { phoneKey: b(65, 2), computerKey: b(65, 3), phoneNonce: b(16, 4), computerNonce: b(16, 5) });
  assert.deepEqual([k.up.toString("hex"), k.id, k.code], VECTOR);
});
const VECTOR = ["481f3d7761f1344b808f4943e0ebb2b548ddf3833c99ef617fe89136c6ef4d1e","0031b1902097e52a","366103"];
