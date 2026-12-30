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
import { keys, openThing, press, scroll, write, wake } from "../src/lib/act.js";
import { wav } from "../src/lib/sound.js";
import { Ear } from "../src/ui/ear.js";
import { pickVoice } from "../src/ui/voice.js";

const tick = () => new Promise((r) => setTimeout(r, 5));
const step = (kind, say, more = {}) => ({ kind, say, box: null, type_text: null, careful: false, open: null, ...more });
function rig(steps, more = {}) {
  const views = [], asked = [], did = [];
  const s = new Session({ look: async () => ({}), think: async (r) => { asked.push(structuredClone(r)); const x = steps.shift(); if (x instanceof Error) throw x; return x; },
    act: async (x) => { did.push(x.say); return "done"; }, show: (v) => views.push(v), watch: () => new Promise(() => {}), ...more });
  return { s, views, asked, did };
}

test("it does the whole job by itself and knows what it did", async () => {
  const { s, views, asked, did } = rig([step("open", "Opening Mail", { open: { what: "app", value: "Mail" } }), step("keys", "New mail", { keys: "cmd+n" }), step("done", "Ready")]);
  await s.ask("Write");
  assert.deepEqual(did, ["Opening Mail", "New mail"]);
  assert.deepEqual(views.at(-1), { view: "done", step: step("done", "Ready") });
  assert.deepEqual(asked[2].history, [{ say: "Opening Mail", result: "open app Mail: done" }, { say: "New mail", result: "keys cmd+n: done" }]);
});

test("what it noted on a screen stays with the job", async () => {
  const { s, asked } = rig([step("scroll", "Looking", { note: "Frontier $158", direction: "down" }), step("tap", "Choose it?", { careful: true, note: "United $177" }), step("done", "Ready")]);
  await s.ask("Cheapest flight"); await s.no();
  assert.deepEqual(asked[2].history.map((h) => h.note), ["Frontier $158", "United $177"]);
});

test("sending waits for a yes, and a no is a no", async () => {
  const send = step("tap", "Send it to Ana?", { careful: true, box: { x: 1, y: 2, w: 3, h: 4 } });
  const a = rig([send, step("done", "Sent")]);
  await a.s.ask("x");
  assert.equal(a.views.at(-1).view, "confirm"); assert.deepEqual(a.did, []);
  await a.s.yes(); await a.s.yes();
  assert.deepEqual(a.did, ["Send it to Ana?"]);
  assert.equal(a.asked[1].history[0].result, "they said yes, tap the place 1,2,3,4: done");
  const b = rig([send, step("ask", "What then?")]);
  await b.s.ask("x"); await b.s.no(); await b.s.yes();
  assert.deepEqual(b.did, []);
  assert.equal(b.asked[1].history[0].result, "they said no, so it was not done");
});

test("it does not go on for ever", async () => {
  const { s, views, did } = rig(Array.from({ length: 60 }, () => step("scroll", "x")));
  await s.ask("x");
  assert.equal(did.length, 40);
  assert.deepEqual(views.at(-1), { view: "error", code: "stuck" });
});

test("a password is left to the person, and then it goes on", async () => {
  let moved;
  const { s, views, did } = rig([step("yours", "Write your password"), step("done", "In")], { watch: () => new Promise((r) => { moved = r; }) });
  const all = s.ask("x"); await tick();
  assert.equal(views.at(-1).view, "yours");
  moved(); await all;
  assert.equal(views.at(-1).view, "done"); assert.deepEqual(did, []);
});

test("stop wins over an answer or an action that ends late", async () => {
  let give;
  const late = () => new Promise((r) => { give = r; });
  const a = rig([], { think: late });
  a.s.ask("x"); await tick(); a.s.stop(); give(step("tap", "late")); await tick();
  assert.deepEqual(a.did, []); assert.equal(a.views.at(-1).view, "rest");
  const b = rig([step("tap", "one"), step("tap", "two")], { act: late });
  b.s.ask("x"); await tick(); b.s.stop(); give("done"); await tick();
  assert.equal(b.asked.length, 1); assert.equal(b.views.at(-1).view, "rest");
});

test("an error can be tried again without losing the task", async () => {
  const { s, views, asked } = rig([step("answer", "one"), Object.assign(new Error(), { code: "offline" }), step("done", "ok")]);
  await s.ask("x"); await s.reply("and then?");
  assert.deepEqual(views.at(-1), { view: "error", code: "offline" });
  await s.retry();
  assert.equal(views.at(-1).view, "done");
  assert.equal(asked[2].said, "and then?"); assert.equal(asked[2].task, "x");
  assert.equal(asked[2].history.length, 1);
});

test("the mouse and the keyboard get the right orders, and the clipboard is put back", async () => {
  const log = [], n = Object.fromEntries(["moveMouse", "mouseClick", "keyTap", "scrollMouse"].map((k) => [k, (...a) => log.push([k, ...a.flat()].join(" "))]));
  let clip = "mine";
  const clipboard = { readText: () => clip, writeText: (x) => { clip = x; log.push(`clip ${x}`); } };
  await press({ x: 1.4, y: 2.6 }, { button: "right" }, n);
  await write({ x: 5, y: 5 }, "नमस्ते", { clipboard, submit: true }, n);
  keys("ctrl+shift+t", n);
  await scroll({ x: 9, y: 9 }, "down", n);
  const main = process.platform === "darwin" ? "command" : "control";
  assert.deepEqual(log.slice(0, -1), ["moveMouse 1 3", "mouseClick right false", "moveMouse 5 5", "mouseClick left false", `keyTap a ${main}`, "clip नमस्ते", `keyTap v ${main}`, "clip mine", "keyTap enter", "keyTap t control shift", "moveMouse 9 9"]);
  assert.match(log.at(-1), /^scrollMouse 0 -\d+$/);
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

test("languages map to the right words and voice", () => {
  assert.equal(fileKey("zh-TW"), "zh-Hant"); assert.equal(fileKey("zh-CN"), "zh"); assert.equal(fileKey("pt-BR"), "pt"); assert.equal(fileKey("sr-Latn"), "sr-Latn");
  const all = languages(["en", "hi", "zh-Hant"], "en");
  assert.ok(all.length > 100); assert.equal(all.find((l) => l.code === "hi").own, "हिन्दी"); assert.ok(all.slice(0, 3).every((l) => l.bundled));
  const v = [{ lang: "en-US", localService: true }, { lang: "pt-PT", localService: true }, { lang: "pt-BR", localService: false }];
  assert.equal(pickVoice(v, "pt-BR").lang, "pt-PT"); assert.equal(pickVoice(v, "hi-IN"), null);
});

test("silence is never sent, and a pause in a sentence is not the end", () => {
  const ear = (...parts) => { const e = new Ear(); for (const [n, l] of parts) for (let i = 0; i < n && !e.finished; i++) e.hear(l); return e; };
  assert.equal(ear([5, 0.002], [20, 0.06], [12, 0.002]).finished, false);
  const said = ear([5, 0.002], [20, 0.06], [18, 0.002]); assert.ok(said.finished && said.spoken);
  const quiet = ear([80, 0.002]); assert.ok(quiet.finished && !quiet.spoken);
  assert.ok(ear([900, 0.2]).finished);
  const w = wav(Float32Array.from([0, 1, -1]));
  assert.equal(w.length, 50); assert.equal(w.readInt16LE(46), 32767); assert.match(w.toString("base64"), /^UklGR/);
});

test("opening things only ever opens the safe kind", async () => {
  const opened = []; const openExternal = async (u) => opened.push(u);
  await openThing({ what: "dial", value: "+44 (0)20 1" }, { openExternal });
  await openThing({ what: "settings", value: "wifi; calc" }, { platform: "win32", openExternal });
  await openThing({ what: "web", value: "https://a.org/" }, { openExternal });
  await assert.rejects(openThing({ what: "web", value: "file:///etc/passwd" }, { openExternal }));
  assert.deepEqual(opened, ["tel:+440201", "ms-settings:", "https://a.org/"]);
});

test("a request from the phone lights up a dark screen, and says so when the computer wants a password", async () => {
  const moves = [], n = { getMousePos: () => ({ x: 40, y: 50 }), moveMouse: (x, y) => moves.push([x, y]) };
  let dark = true;
  setTimeout(() => (dark = false), 300);
  assert.equal(await wake(() => dark, n, "linux"), true);
  assert.deepEqual(moves, [[39, 50], [40, 50]]);
  assert.equal(await wake(() => true, n, "linux"), false);
});
