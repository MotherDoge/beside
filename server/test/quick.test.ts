import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { makeServer } from "../src/app.ts";
import { checkAhead, openRouterQuick, settle, type Look, type Planned } from "../src/quick.ts";
import type { StepRequest } from "../src/protocol.ts";

const sure: Look = { expected: 0.98, blocked: 0.01, serious: 0.01, scam: 0.01, pick: 2, sure: 0.99, points: [] };
const plan = { kind: "type", screen: "New message", target: "the box labelled Subject", box: null, say: "Adding the subject", type_text: "Lunch", submit: false };
const elements = [{ id: 1, role: "text box", label: "To", box: [10, 100, 380, 50] }, { id: 2, role: "text box", label: "Subject", box: [10, 170, 380, 50] }] as any;
const phone: StepRequest = { lang: "en-US", platform: "android", mode: "do", task: "Write to Maria", history: [], screen: { width: 400, height: 800, image: "/9j/AAAA", elements } };
const computer: StepRequest = { ...phone, platform: "mac", screen: { ...phone.screen!, elements: [] } };
const first = { kind: "tap", submit: false } as const;
const planned = (extra = {}, before: any = first): Planned => checkAhead([{ ...plan, ...extra }], before)[0]!;
const answer = { kind: "tap", say: "Starting", target_id: 1, box: null, type_text: null, careful: false, open: null, direction: null, submit: false, note: null, ahead: [plan] };

async function run(look: Look | Error, model: any = answer) {
  let asked = 0, looked = 0;
  const s = makeServer({ secret: "s", cacheDir: mkdtempSync(join(tmpdir(), "b-")), model: async () => { asked++; return model; },
    quick: async () => { looked++; if (look instanceof Error) throw look; return look; } });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const device = async () => (await (await fetch(base + "/v1/device", { method: "POST" })).json() as any).token;
  const step = async (token: string, r: object) => await (await fetch(base + "/v1/step", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(r) })).json() as any;
  return { device, step, counts: () => [asked, looked], close: () => s.close() };
}
const after = (result: string, r: object = phone) => ({ ...r, history: [{ say: "Starting", result }] });

test("a planned step is done without asking Claude, and only once", async () => {
  const s = await run(sure), t = await s.device();
  assert.equal("ahead" in (await s.step(t, phone)), false, "the plan stays on the server");
  const r = await s.step(t, after('tap "Write": done'));
  assert.deepEqual([r.kind, r.target_id, r.type_text, r.careful], ["type", 2, "Lunch", false]);
  assert.deepEqual(s.counts(), [1, 1]);
  await s.step(t, after('tap "Write": done'));
  assert.deepEqual(s.counts(), [2, 1]);
  s.close();
});

test("Claude decides when anything is different from the plan", async () => {
  for (const [what, r] of Object.entries({
    "the last action failed": after('tap "Write": the screen had changed, so nothing was pressed'),
    "the person said something": { ...after("tap: done"), said: "No, to Peter" },
    "it is another job": { ...after("tap: done"), task: "Call Maria" },
    "there is no picture": after("tap: done", { ...phone, screen: { ...phone.screen!, image: undefined } }),
    "steps are missing": { ...phone, history: [{ say: "a", result: "tap: done" }, { say: "b", result: "tap: done" }] },
  })) {
    const s = await run(sure), t = await s.device();
    await s.step(t, phone); await s.step(t, r);
    assert.deepEqual(s.counts(), [2, 0], what);
    s.close();
  }
  const s = await run(sure), one = await s.device(), two = await s.device();
  await s.step(one, phone); await s.step(two, after("tap: done"));
  assert.deepEqual(s.counts(), [2, 0], "it is another person's phone");
  s.close();
});

test("Claude decides when Jev is unsure or does not answer", async () => {
  for (const look of [new Error("no answer"), { ...sure, expected: 0.6 }, { ...sure, expected: NaN }]) {
    const s = await run(look), t = await s.device();
    await s.step(t, phone); assert.equal((await s.step(t, after("tap: done"))).say, "Starting");
    assert.deepEqual(s.counts(), [2, 1]);
    s.close();
  }
});

test("nothing is planned after an action that the person must agree to or do", async () => {
  for (const kind of ["yours", "ask", "done", "danger"]) {
    const s = await run(sure, { ...answer, kind }), t = await s.device();
    await s.step(t, phone); await s.step(t, after("tap: done"));
    assert.deepEqual(s.counts(), [2, 0], kind);
    s.close();
  }
});

test("a pop-up, a scam, something serious or a doubtful pick stops it", () => {
  assert.ok(settle(planned(), sure, phone));
  for (const x of [{ blocked: 0.9 }, { scam: 0.9 }, { serious: 0.9 }, { sure: 0.7 }, { pick: null }, { pick: 77 }]) assert.equal(settle(planned(), { ...sure, ...x }, phone), null, JSON.stringify(x));
});

test("on a computer it types only in a place that Claude marked, and presses only where two pointings agree", () => {
  const box = { x: 100, y: 200, w: 200, h: 40 }, near = { x: 105, y: 202, w: 190, h: 38 }, label = { x: 100, y: 160, w: 200, h: 38 };
  const point = (...points: Look["points"]): Look => ({ ...sure, pick: null, points });
  assert.equal(settle(planned(), point(box, near), computer), null, "typing in a place nobody marked");
  assert.deepEqual(settle(planned({ box }, { kind: "type", submit: false }), point(), computer)!.box, box);
  assert.deepEqual(settle(planned({ box }), point(label, near), computer)!.box, box);
  assert.equal(settle(planned({ box }), point(label, label), computer), null, "the page has moved");
  assert.equal(settle(planned({ box: { ...box, x: 390 } }, { kind: "type", submit: false }), point(), computer), null, "outside the screen");
  const tap = planned({ kind: "tap", type_text: null });
  assert.ok(settle(tap, point(box, near), computer));
  assert.equal(settle(tap, point(box, label), computer), null);
  assert.equal(settle(tap, point(box), computer), null);
});

test("a plan that can't be used ends there", () => {
  const ok = { ...plan };
  assert.equal(checkAhead([ok, { ...plan, type_text: null }, ok], first).length, 1);
  assert.equal(checkAhead([ok, ok, ok, ok, ok], first).length, 3);
  for (const bad of [undefined, null, "x", [null], [{ ...plan, kind: "open" }], [{ ...plan, target: "" }]]) assert.equal(checkAhead(bad, first).length, 0);
});

test("pictures go only where nothing is kept, and a missing answer counts as a no", async () => {
  const seen: any[] = [];
  const s = createServer(async (q, r) => { let b = ""; for await (const c of q) b += c; seen.push([q.url, JSON.parse(b)]); r.end(JSON.stringify({ answers: { expected: { type: "refusal" }, pick: { choice: "e2", confidence: 0.99 } } })); });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const quick = openRouterQuick("k", `http://127.0.0.1:${(s.address() as AddressInfo).port}`);
  const look = await quick(phone.screen!, "Write to Maria", planned());
  assert.deepEqual([look.expected, look.blocked, look.serious, look.scam, look.pick], [0, 1, 1, 1, 2]);
  assert.equal(seen.length, 1);
  await quick(computer.screen!, "Write to Maria", planned({ kind: "tap", type_text: null }));
  assert.equal(seen.length, 3, "two versions point");
  for (const [url, b] of seen) { assert.equal(url, "/v1/decisions"); assert.deepEqual(b.provider, { zdr: true, only: ["typesafe"] }); }
  assert.match(JSON.stringify(seen[0][1].questions.pick.criteria), /Subject/);
  s.close();
});
