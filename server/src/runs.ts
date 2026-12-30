// A line for every time an AI is used: which one, for what, tokens, cost and
// time. Numbers only. Never the picture, the question, the answer or who asked:
// the privacy page promises that.

import { randomUUID } from "node:crypto";
import type { StepRequest } from "./protocol.ts";

/** What one call used, as the provider counted it. */
export interface Use { model: string; ms: number; ok: boolean; why?: string;
  /** New tokens, tokens read back from the cache at a lower price, tokens put in it, and tokens written. */
  input?: number; cached?: number; kept?: number; output?: number;
  /** In dollars, as charged. */
  cost?: number }
export type Used = (u: Use) => void;
export type Send = (event: string, properties: Record<string, unknown>) => void;

/** haiku-jev: planned steps go to Jev. haiku: every step goes to the main model. */
export type Arm = "haiku-jev" | "haiku";
export interface Job { id: string; arm: Arm; seen: number; steps: number; quick: number; calls: number; backup: number; cost: number; tokens: number; started: number; last: number; platform: string }

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
/** Claude's and Jev's usage look alike. */
export const counted = (u: any) => ({ input: n(u?.input_tokens), cached: n(u?.cache_read_input_tokens), kept: n(u?.cache_creation_input_tokens), output: n(u?.output_tokens), cost: n(u?.cost) });

// Shorter than the quiet time after which a free host puts the server to sleep.
const IDLE = 10 * 60_000, JOBS = 5000;

export class Runs {
  #jobs = new Map<string, Job>(); #pair: Arm[] = []; #send: Send; #quick: "always" | "half" | "off";
  constructor(send: Send, quick: "always" | "half" | "off") { this.#send = send; this.#quick = quick; }

  /** Pairs in random order, so that few jobs are split evenly too. */
  #arm(): Arm {
    if (this.#quick !== "half") return this.#quick === "always" ? "haiku-jev" : "haiku";
    if (!this.#pair.length) this.#pair = Math.random() < 0.5 ? ["haiku-jev", "haiku"] : ["haiku", "haiku-jev"];
    return this.#pair.pop()!;
  }

  /** The job this step belongs to. A whole job stays in one half of the test. */
  job(device: string, r: StepRequest): Job {
    const now = Date.now(), old = this.#jobs.get(device);
    if (old && r.history.length >= old.seen && r.history.length > 0 && now - old.last < IDLE) {
      old.seen = r.history.length; old.last = now;
      this.#jobs.delete(device); this.#jobs.set(device, old);
      return old;
    }
    if (old) this.#end(device, old, "left");
    const j: Job = { id: randomUUID(), arm: this.#arm(), seen: r.history.length, steps: 0, quick: 0, calls: 0, backup: 0, cost: 0, tokens: 0, started: now, last: now, platform: r.platform };
    this.#jobs.set(device, j);
    return j;
  }

  /** Jobs that nobody went on with. */
  sweep(now = Date.now()) {
    for (const [k, j] of this.#jobs) if (now - j.last >= IDLE || this.#jobs.size > JOBS) this.#end(k, j, "left");
  }

  /** One use of an AI. */
  used(operation: "decide" | "press" | "hear" | "translate", job?: Job, backup = false): Used {
    return (u) => {
      const tokens = (u.input ?? 0) + (u.cached ?? 0) + (u.kept ?? 0) + (u.output ?? 0);
      if (job) { job.calls++; job.cost += u.cost ?? 0; job.tokens += tokens; if (backup) job.backup++; }
      this.#send("$ai_generation", {
        $ai_trace_id: job?.id ?? randomUUID(), $ai_span_name: operation, $ai_model: u.model, $ai_provider: "openrouter", $ai_latency: u.ms / 1000,
        $ai_is_error: !u.ok, ...(u.why && { $ai_error: u.why.slice(0, 80) }),
        $ai_input_tokens: u.input, $ai_output_tokens: u.output, $ai_cache_read_input_tokens: u.cached, $ai_cache_creation_input_tokens: u.kept,
        $ai_cache_reporting_exclusive: true, $ai_total_cost_usd: u.cost,
        operation, backup, ...(job && { arm: job.arm, step: job.steps + 1, platform: job.platform }),
      });
    };
  }

  /** What the step was. The job is over when the app has nothing more to do by itself. */
  step(device: string, job: Job, kind: string, by: "main" | "quick", over: boolean) {
    job.steps++; if (by === "quick") job.quick++;
    job.last = Date.now();
    if (over) this.#end(device, job, kind);
  }

  failed(device: string, job: Job) { this.#end(device, job, "failed"); }

  #end(device: string, j: Job, outcome: string) {
    this.#jobs.delete(device);
    this.#send("beside_job", { $ai_trace_id: j.id, arm: j.arm, outcome, steps: j.steps, steps_by_jev: j.quick, ai_calls: j.calls, backup_calls: j.backup,
      tokens: j.tokens, cost_usd: Number(j.cost.toFixed(6)), seconds: Math.round((j.last - j.started) / 100) / 10, platform: j.platform });
  }
}

/** Writes each line in the server's own log, and to PostHog if there is a project token. Can't slow or break an answer. */
export function sender(token?: string, host = "https://us.i.posthog.com"): Send {
  return (event, properties) => {
    const clean = Object.fromEntries(Object.entries(properties).filter(([, v]) => v !== undefined));
    console.log(`run ${JSON.stringify({ event, ...clean })}`);
    if (!token) return;
    // The person is never named: every line comes from "beside-server".
    fetch(`${host}/i/v0/e/`, { method: "POST", signal: AbortSignal.timeout(5000), headers: { "content-type": "application/json" },
      body: JSON.stringify({ api_key: token, event, timestamp: new Date().toISOString(), properties: { ...clean, distinct_id: "beside-server", $process_person_profile: false, $geoip_disable: true, site: "beside", surface: "beside" } }),
    }).then((r) => { if (!r.ok) console.error(`run log: ${r.status}`); }, (e) => console.error(`run log: ${(e as Error).name}`));
  };
}
