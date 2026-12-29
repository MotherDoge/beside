import Anthropic from "@anthropic-ai/sdk";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";

export interface Ask { system: string; text: string; image?: string; schema: object }
/** Returns the parsed JSON answer. */
export type Model = (ask: Ask) => Promise<unknown>;

export class Declined extends Error {}
export class Busy extends Error {}

const MODEL = process.env.BESIDE_MODEL ?? "claude-opus-5-6";
const OPENROUTER_MODEL = process.env.BESIDE_MODEL ?? "anthropic/claude-opus-5.6";
type Effort = "low" | "medium" | "high";
const EFFORT = (process.env.BESIDE_EFFORT ?? "low") as Effort;

/** If a safety check declines, another Claude model tries. */
const DIRECT = { model: MODEL, betas: ["server-side-fallback-2026-07-01" as const], fallbacks: "default" as const };
const ROUTED = {
  model: OPENROUTER_MODEL,
  fallbacks: [{ model: "anthropic/claude-opus-4.8" }],
  // Pictures of people's screens go to Anthropic only, as the privacy page says, not to other companies running Claude.
  provider: { only: ["anthropic"] },
};

/** The same Claude model, paid for through OpenRouter, which speaks Anthropic's Messages API. */
export function openRouter(key: string, baseURL = "https://openrouter.ai/api"): Model {
  return claudeApi(new Anthropic({ baseURL, authToken: key, apiKey: null, timeout: 45_000 }), ROUTED);
}

/** The Claude API. Credentials come from the environment (ANTHROPIC_API_KEY or `ant auth login`). */
export function claudeApi(client = new Anthropic({ timeout: 45_000 }), route: typeof DIRECT | typeof ROUTED = DIRECT): Model {
  const once = async (ask: Ask) => {
    try {
      return await client.beta.messages.create({
        ...route,
        max_tokens: 8000,
        output_config: { effort: EFFORT, format: { type: "json_schema", schema: ask.schema as Record<string, unknown> } },
        system: [{ type: "text", text: ask.system, cache_control: { type: "ephemeral" } }],
        messages: [{
          role: "user",
          content: [
            ...(ask.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: ask.image } }] : []),
            { type: "text" as const, text: ask.text },
          ],
        }],
      });
    } catch (e) {
      if (e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || e instanceof Anthropic.APIConnectionError)
        throw new Busy(e.message);
      throw e;
    }
  };
  return async (ask) => {
    let r = await once(ask);
    if (r.stop_reason === "schema_enforcement_failed") r = await once(ask);
    if (r.stop_reason === "refusal") throw new Declined("declined");
    if (r.stop_reason !== "end_turn") throw new Error(`stopped early: ${r.stop_reason}`);
    const last = r.content.filter((b) => b.type === "text").at(-1);
    if (!last) throw new Error("empty answer");
    return JSON.parse(last.text);
  };
}

/** Turns a recording (WAV, base64) into words. */
export type Ears = (wav: string, lang: string) => Promise<string>;

const EARS_MODEL = process.env.BESIDE_EARS_MODEL ?? "openai/whisper-large-v3";

export function openRouterEars(key: string, baseURL = "https://openrouter.ai/api"): Ears {
  return async (wav, lang) => {
    const base = new Intl.Locale(lang).language;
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
    } catch (e) { throw new Busy((e as Error).message); }
    if (!r.ok) throw new Busy(`speech: ${r.status}`);
    const { text } = await r.json() as { text?: unknown };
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
