import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { counted, type Used } from "./runs.ts";

export interface Ask { system: string; text: string; image?: string; schema: object }
/** Returns the parsed JSON answer. backup: ask the big model, because the usual one could not do it. */
export type Model = (ask: Ask, used?: Used, backup?: boolean) => Promise<unknown>;

export class Declined extends Error {}
export class Busy extends Error {}

// The small model does the steps: in our tests it was as safe as the big one, for a few percent of the price.
// The big one is the backup, for when the small one declines, is down or gives an answer that can't be used.
const MODEL = process.env.BESIDE_MODEL ?? "claude-haiku-5-5", BIG = "claude-opus-5-6";
const OPENROUTER_MODEL = process.env.BESIDE_MODEL ?? "anthropic/claude-haiku-5.5";
type Effort = "low" | "medium" | "high";
const EFFORT = (process.env.BESIDE_EFFORT ?? "medium") as Effort;

const DIRECT = { model: MODEL, big: BIG };
const ROUTED = {
  model: OPENROUTER_MODEL, big: "anthropic/claude-opus-5.6",
  // Pictures of people's screens go to Anthropic only, as the privacy page says, not to other companies running Claude.
  provider: { only: ["anthropic"] },
};

/** The same Claude model, paid for through OpenRouter, which speaks Anthropic's Messages API. */
export function openRouter(key: string, baseURL = "https://openrouter.ai/api"): Model {
  return claudeApi(new Anthropic({ baseURL, authToken: key, apiKey: null, timeout: 45_000 }), ROUTED);
}

/** The Claude API. Credentials come from the environment (ANTHROPIC_API_KEY or `ant auth login`). */
export function claudeApi(client = new Anthropic({ timeout: 45_000 }), { big, model: usual, ...route }: typeof DIRECT | typeof ROUTED = DIRECT): Model {
  const once = async (ask: Ask, model: string, used?: Used) => {
    const started = Date.now();
    try {
      const r = await client.beta.messages.create({
        ...route, model,
        max_tokens: 8000,
        output_config: { effort: model === big ? "low" : EFFORT, format: { type: "json_schema", schema: ask.schema as Record<string, unknown> } },
        system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }],
        messages: [{
          role: "user",
          content: [
            ...(ask.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: ask.image } }] : []),
            { type: "text" as const, text: ask.text },
          ],
        }],
      });
      const ok = r.stop_reason === "end_turn";
      used?.({ model, ms: Date.now() - started, ok, ...(!ok && { why: String(r.stop_reason) }), ...counted(r.usage) });
      return r;
    } catch (e) {
      used?.({ model, ms: Date.now() - started, ok: false, why: e instanceof Anthropic.APIError ? `http ${e.status}` : (e as Error).name });
      if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError)
        throw new Busy(e.message);
      throw e;
    }
  };
  return async (ask, used, backup) => {
    const model = backup ? big : usual;
    let r = await once(ask, model, used);
    if (r.stop_reason === "schema_enforcement_failed") r = await once(ask, model, used);
    if (r.stop_reason === "refusal") throw new Declined("declined");
    if (r.stop_reason !== "end_turn") throw new Error(`stopped early: ${r.stop_reason}`);
    const last = r.content.filter((b) => b.type === "text").at(-1);
    if (!last) throw new Error("empty answer");
    return JSON.parse(last.text);
  };
}

/** Turns a recording (WAV, base64) into words. */
export type Ears = (wav: string, lang: string, used?: Used) => Promise<string>;

const EARS_MODEL = process.env.BESIDE_EARS_MODEL ?? "openai/whisper-large-v3";

export function openRouterEars(key: string, baseURL = "https://openrouter.ai/api"): Ears {
  return async (wav, lang, used) => {
    const base = new Intl.Locale(lang).language, started = Date.now();
    const note = (ok: boolean, more: object = {}) => used?.({ model: EARS_MODEL, ms: Date.now() - started, ok, ...more });
    let r: Response;
    try {
      r = await fetch(`${baseURL}/v1/audio/transcriptions`, {
        method: "POST", signal: AbortSignal.timeout(30_000),
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({
          model: EARS_MODEL, input_audio: { data: wav, format: "wav" }, temperature: 0,
          // Many people speak another language to a phone that is set to English, so for English Whisper listens for itself.
          ...(base.length === 2 && base !== "en" && { language: base }),
          // Only companies that keep no recordings, the quickest first.
          provider: { zdr: true, order: ["groq"] },
        }),
      });
    } catch (e) { note(false, { why: (e as Error).name }); throw new Busy((e as Error).message); }
    if (!r.ok) { note(false, { why: `http ${r.status}` }); throw new Busy(`speech: ${r.status}`); }
    const { text, usage } = await r.json() as { text?: unknown; usage?: unknown };
    note(typeof text === "string", counted(usage));
    if (typeof text !== "string") throw new Busy("speech: no text");
    return text.trim().slice(0, 1000);
  };
}

/**
 * Development only: the signed-in Claude Code CLI, with every tool off. Lets
 * you try the whole product without an API key. Not for serving other people.
 */
export function claudeCli(): Model {
  return (ask) => new Promise((resolve, reject) => {
    const p = spawn("claude", ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose",
      "--model", MODEL, "--effort", EFFORT, "--tools", "", "--strict-mcp-config", "--no-session-persistence",
      "--setting-sources", "", "--system-prompt",
      `${ask.system}\n\nReply with one JSON object and nothing else, matching this schema:\n${JSON.stringify(ask.schema)}`],
      { cwd: tmpdir(), stdio: ["pipe", "pipe", "ignore"] });
    let buf = "", done = false;
    const finish = (f: () => void) => { if (!done) { done = true; clearTimeout(timer); p.kill(); f(); } };
    const timer = setTimeout(() => finish(() => reject(new Busy("timed out"))), 90_000);
    p.on("error", (e) => finish(() => reject(e)));
    p.on("close", () => finish(() => reject(new Error("the claude CLI ended without an answer"))));
    p.stdout.on("data", (d) => {
      buf += d;
      for (let i; (i = buf.indexOf("\n")) >= 0; buf = buf.slice(i + 1)) {
        let m: any;
        try { m = JSON.parse(buf.slice(0, i)); } catch { continue; }
        if (m.type !== "assistant") continue;
        const t = m.message.content.filter((b: any) => b.type === "text").map((b: any) => b.text).join("");
        if (!t) continue;
        finish(() => {
          try { resolve(JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1))); } catch (e) { reject(e); }
        });
      }
    });
    p.stdin.end(JSON.stringify({ type: "user", message: { role: "user", content: [
      ...(ask.image ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: ask.image } }] : []),
      { type: "text", text: ask.text }] } }) + "\n");
  });
}
