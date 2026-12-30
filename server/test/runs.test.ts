import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { makeServer } from "../src/app.ts";
import { Busy, Declined, type Model } from "../src/model.ts";
import { Runs, type Use } from "../src/runs.ts";
import type { StepRequest } from "../src/protocol.ts";

const use: Use = { model: "small", ms: 1500, ok: true, input: 100, cached: 4000, output: 50, cost: 0.0004 };
const tap = { kind: "tap", say: "SECRET-SAY", target_id: null, box: { x: 10, y: 10, w: 50, h: 40 }, type_text: null, careful: false, open: null, direction: null, submit: false, note: "SECRET-NOTE", ahead: [] };
const nowhere = { ...tap, kind: "type", box: null, type_text: "SECRET-TEXT" };
const first: StepRequest = { lang: "en-US", platform: "mac", mode: "do", task: "SECRET-TASK", history: [], screen: { width: 400, height: 800, image: "/9j/AAAA", elements: [] } };

/** answers: what the model says, in order; an Error is thrown. */
async function run(answers: unknown[], extra = {}) {
  const lines: any[] = [], asked: { backup: boolean; text: string }[] = [];
  const model: Model = async (ask, used, backup = false) => {
    asked.push({ backup, text: ask.text }); const a = answers.shift();
    used?.({ ...use, model: backup ? "big" : "small", ok: !(a instanceof Error) });
    if (a instanceof Error) throw a; return a;
  };
  const s = makeServer({ secret: "s", cacheDir: mkdtempSync(join(tmpdir(), "b-")), model, runs: (event, p) => lines.push({ event, ...p }), ...extra });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const { token } = await (await fetch(base + "/v1/device", { method: "POST" })).json() as any;
  const step = async (r: object) => { const a = await fetch(base + "/v1/step", { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(r) }); return { status: a.status, body: await a.json() as any }; };
  return { step, lines, asked, token, close: () => s.close() };
}

test("every AI run is logged with its model, tokens and cost, and nobody's words", async () => {
  const s = await run([tap, { ...tap, kind: "done" }]);
  await s.step(first);
  await s.step({ ...first, history: [{ say: "SECRET-SAY", result: "tap: done" }] });
  const [a, b, job] = s.lines;
  assert.deepEqual([a.event, a.operation, a.$ai_model, a.$ai_input_tokens, a.$ai_cache_read_input_tokens, a.$ai_output_tokens, a.$ai_total_cost_usd, a.backup, a.step],
    ["$ai_generation", "decide", "small", 100, 4000, 50, 0.0004, false, 1]);
  assert.equal(b.$ai_trace_id, a.$ai_trace_id, "one job, one id");
  assert.deepEqual([job.event, job.outcome, job.steps, job.ai_calls, job.tokens, job.cost_usd], ["beside_job", "done", 2, 2, 8300, 0.0008]);
  assert.doesNotMatch(JSON.stringify(s.lines), /SECRET|9j/);
  assert.ok(!JSON.stringify(s.lines).includes(s.token.split(".")[0]!), "nor which device it was");
  s.close();
});

test("an answer that says type but not where is asked for again, and then the big model decides", async () => {
  const s = await run([nowhere, { ...nowhere, box: tap.box }]);
  assert.ok((await s.step(first)).body.box);
  assert.match(s.asked[1]!.text, /without saying where/);
  s.close();
  const t = await run([nowhere, nowhere, tap]);
  assert.ok((await t.step(first)).body.box);
  assert.deepEqual(t.asked.map((x) => x.backup), [false, false, true]);
  t.close();
});

test("the big model is the backup when the usual one declines or is down", async () => {
  for (const e of [new Declined("no"), new Busy("down")]) {
    const s = await run([e, tap]);
    assert.equal((await s.step(first)).body.kind, "tap");
    assert.deepEqual(s.asked.map((x) => x.backup), [false, true]);
    s.close();
    const both = await run([e, new Busy("down too")]);
    assert.equal((await both.step(first)).status, e instanceof Declined ? 422 : 503);
    assert.equal(both.lines.at(-1).outcome, "failed");
    both.close();
  }
});

test("half of the jobs use the quick model, and a job never changes sides", () => {
  const runs = new Runs(() => {}, "half"), seen: string[] = [];
  for (let i = 0; i < 20; i++) {
    const j = runs.job("a", first);
    assert.equal(runs.job("a", { ...first, history: [{ say: "", result: "tap: done" }] }), j);
    seen.push(j.arm);
  }
  assert.equal(seen.filter((x) => x === "haiku").length, 10);
  assert.equal(new Runs(() => {}, "always").job("a", first).arm, "haiku-jev");
  assert.equal(new Runs(() => {}, "off").job("a", first).arm, "haiku");
});

test("a job that is left is logged too", () => {
  const out: any[] = []; const runs = new Runs((event, p) => out.push({ event, ...p }), "off");
  runs.step("a", runs.job("a", first), "tap", "main", false);
  runs.sweep(); assert.equal(out.length, 0);
  runs.sweep(Date.now() + 11 * 60_000);
  assert.deepEqual([out[0].outcome, out[0].steps], ["left", 1]);
});
