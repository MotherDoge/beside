import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Session } from "../src/lib/session.js";
import { changed, cover, overlaps, settledChange } from "../src/lib/picture.js";
import { Api } from "../src/lib/api.js";
import { Store } from "../src/lib/store.js";
import { fileKey, languages } from "../src/lib/words.js";
import { FILE_INFO, heard, pieces, whisperCode } from "../src/lib/speech.js";
import { openThing } from "../src/lib/act.js";
import { pickVoice } from "../src/ui/voice.js";

const tick = () => new Promise((r) => setTimeout(r, 5));
const step = (kind, say, more = {}) => ({ kind, say, box: null, type_text: null, careful: false, open: null, ...more });
function rig(steps, watch = () => new Promise(() => {})) {
  const views = [], asked = [];
  const s = new Session({ look: async () => ({}), think: async (r) => { asked.push(structuredClone(r)); const x = steps.shift(); if (x instanceof Error) throw x; return x; }, show: (v) => views.push(v), watch });
  return { s, views, asked };
}

test("a task goes step by step and remembers what was said", async () => {
  const { s, views, asked } = rig([step("tap", "one"), step("type", "two"), step("done", "three")]);
  s.ask("Reply"); await tick();
  await s.did().then(() => s.did());
  assert.deepEqual(views.map((v) => v.view), ["thinking", "step", "thinking", "step", "thinking", "done"]);
  assert.deepEqual(asked[2].history.map((h) => h.say), ["one", "two"]);
});

test("when the screen changes it looks again, but not for ever", async () => {
  const { s, asked } = rig(Array.from({ length: 20 }, (_, i) => step("tap", `s${i}`)), async () => {});
  s.ask("x"); await tick(); await tick();
  assert.equal(asked.length, 5);
  s.did(); await tick();                       // the person did something: it may follow along again
  assert.equal(asked.length, 10);
});

test("it never moves on by itself while the person writes, answers or decides", async () => {
  for (const x of [step("type", "a"), step("ask", "a"), step("danger", "a"), step("answer", "a"), step("tap", "a", { open: { what: "app", value: "Mail" } })]) {
    const { s, asked } = rig([x, step("done", "b")], async () => {});
    s.ask("x"); await tick();
    assert.equal(asked.length, 1, x.kind);
  }
});

test("stop wins over an answer that arrives late", async () => {
  let give;
  const views = [];
  const s = new Session({ look: async () => ({}), think: () => new Promise((r) => { give = r; }), show: (v) => views.push(v.view), watch: async () => {} });
  s.ask("x"); await tick(); s.stop(); give(step("tap", "late")); await tick();
  assert.deepEqual(views, ["thinking", "home"]);
});

test("an error can be tried again without losing the task", async () => {
  const { s, views, asked } = rig([step("tap", "one"), Object.assign(new Error(), { code: "offline" }), step("done", "ok")]);
  s.ask("x"); await tick(); await s.notFound();
  assert.deepEqual(views.at(-1), { view: "error", code: "offline" });
  await s.retry();
  assert.equal(views.at(-1).view, "done");
  assert.equal(asked[2].said, "I can't find it.");
  assert.equal(asked[2].history.length, 1);
});

test("notices real changes, not a blinking cursor, and waits for things to settle", async () => {
  const W = 160, H = 80, blank = () => ({ data: Buffer.alloc(W * H * 4, 255), width: W, height: H });
  const cursor = blank(); cover(cursor.data, W, H, { x: 10, y: 10, width: 2, height: 14 });
  const page = blank(); cover(page.data, W, H, { x: 0, y: 0, width: 100, height: 60 });
  const half = blank(); cover(half.data, W, H, { x: 0, y: 0, width: 100, height: 20 });
  assert.ok(changed(blank().data, cursor.data, W, H) < 0.02);
  assert.ok(changed(blank().data, page.data, W, H) > 0.2);
  const shots = [cursor, half, page, page]; let n = 0;
  await settledChange(blank(), async () => shots[n++], new AbortController().signal, { sleep: async () => {} });
  assert.equal(n, 4);
});

test("covering its own card stays inside the picture", () => {
  const d = Buffer.alloc(10 * 10 * 4, 255);
  cover(d, 10, 10, { x: 7, y: -5, width: 50, height: 8 });
  assert.equal(d[(2 * 10 + 9) * 4], 128); assert.equal(d[(3 * 10 + 9) * 4], 255); assert.equal(d[(2 * 10 + 6) * 4], 255);
  assert.ok(overlaps({ x: 0, y: 0, width: 10, height: 10 }, { x: 15, y: 0, width: 5, height: 5 }, 6));
});

test("a token the server forgot is replaced once, and errors keep their meaning", async () => {
  const store = new Store(join(mkdtempSync(join(tmpdir(), "b-")), "s.json"));
  store.set("token", "old");
  const seen = [];
  const reply = (status, body) => new Response(JSON.stringify(body), { status });
  const api = new Api({ base: "http://x", store, fetch: async (u, o) => {
    seen.push(`${u.slice(8)} ${o.headers?.authorization ?? ""}`.trim());
    if (u.endsWith("/v1/device")) return reply(200, { token: "new" });
    return o.headers.authorization === "Bearer new" ? reply(200, { kind: "done" }) : reply(401, { error: "device" });
  } });
  assert.equal((await api.step({})).kind, "done");
  assert.deepEqual(seen, ["/v1/step Bearer old", "/v1/device", "/v1/step Bearer new"]);
  for (const [f, code] of [[async () => { throw new TypeError(); }, "offline"], [async () => reply(429, { error: "limit" }), "limit"], [async () => new Response("<html>", { status: 502 }), "busy"]])
    await assert.rejects(new Api({ base: "http://x", store, fetch: f }).step({}), { code });
});

test("a broken settings file is a fresh start, not a crash", () => {
  const f = join(mkdtempSync(join(tmpdir(), "b-")), "s.json"); writeFileSync(f, "{ha");
  assert.equal(new Store(f).get("lang", "en"), "en");
});

test("languages map to the right words, voice and speech model", () => {
  assert.equal(fileKey("zh-TW"), "zh-Hant"); assert.equal(fileKey("zh-CN"), "zh"); assert.equal(fileKey("pt-BR"), "pt"); assert.equal(fileKey("sr-Latn"), "sr-Latn");
  const all = languages(["en", "hi", "zh-Hant"], "en");
  assert.ok(all.length > 100); assert.equal(all.find((l) => l.code === "hi").own, "हिन्दी"); assert.ok(all.slice(0, 3).every((l) => l.bundled));
  assert.equal(whisperCode("fil-PH"), "tl");
  const v = [{ lang: "en-US", localService: true }, { lang: "pt-PT", localService: true }, { lang: "pt-BR", localService: false }];
  assert.equal(pickVoice(v, "pt-BR").lang, "pt-PT"); assert.equal(pickVoice(v, "hi-IN"), null);
  for (const f of ["encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt"]) assert.match(FILE_INFO[f].sha256, /^[0-9a-f]{64}$/);
});

test("silence is not speech, and long speech is cut where it is quiet", () => {
  const R = 16000, tone = (s) => Float32Array.from({ length: s * R }, (_, i) => Math.sin(i / 5) * 0.2);
  assert.equal(heard(new Float32Array(R * 3)), false); assert.equal(heard(tone(1)), true);
  const long = tone(50); long.fill(0, 24 * R, 25 * R);
  const p = pieces(long);
  assert.equal(p.reduce((n, x) => n + x.length, 0), long.length);
  assert.ok(p.every((x) => x.length <= 28 * R)); assert.ok(p[0].length > 24 * R && p[0].length < 25 * R);
});

test("opening things only ever opens the safe kind", async () => {
  const opened = []; const openExternal = async (u) => opened.push(u);
  await openThing({ what: "dial", value: "+44 (0)20 1" }, { openExternal });
  await openThing({ what: "settings", value: "wifi; calc" }, { platform: "win32", openExternal });
  await openThing({ what: "web", value: "https://a.org/" }, { openExternal });
  await assert.rejects(openThing({ what: "web", value: "file:///etc/passwd" }, { openExternal }));
  assert.deepEqual(opened, ["tel:+440201", "ms-settings:", "https://a.org/"]);
});
