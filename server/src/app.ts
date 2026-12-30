import { createServer, type IncomingMessage, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { BadRequest, checkLang, checkRequest, checkSound, checkStep, schemaFor } from "./protocol.ts";
import { systemFor, userText } from "./prompt.ts";
import { checkAhead, Plans, settle, type Quick } from "./quick.ts";
import { Busy, Declined, type Ears, type Model } from "./model.ts";
import { DailyLimit, Devices } from "./limits.ts";
import { StringStore } from "./strings.ts";
import { Runs, sender, type Job, type Send } from "./runs.ts";
import type { Step, StepRequest } from "./protocol.ts";

export interface Config {
  model: Model; ears?: Ears;
  /** Does the easy steps that the model has planned. */
  quick?: Quick;
  /** Only half of the jobs use the quick model, to see what it is worth. */
  half?: boolean;
  /** Where the record of AI runs goes. */
  runs?: Send;
  secret: string; cacheDir: string;
  stepsPerDevice?: number; stepsPerDay?: number; heardPerDay?: number; devicesPerAddress?: number; languagesPerDay?: number;
  trustProxy?: boolean;
  /** A header that only the host in front of us can set, such as cf-connecting-ip. */
  addressHeader?: string;
  /** Who runs this: name, address and email for the privacy page. */
  owner?: string;
  /** The AI is reached through OpenRouter, so the privacy page says so. */
  viaOpenRouter?: boolean;
}

/** Actions after which the app goes on by itself. */
const ACTS = new Set(["open", "tap", "double", "hold", "type", "keys", "scroll", "back", "home", "wait"]);
/** On a screen, these need a place. Without one the app can do nothing. */
const lost = (a: Step, r: StepRequest) => r.mode === "do" && !!r.screen && !a.box && ["tap", "double", "hold", "type"].includes(a.kind);
const MAX_BODY = 4 * 1024 * 1024;
const PRIVACY = new URL("../../store/privacy.html", import.meta.url);

/** Errors the apps know how to explain: offline is theirs, the rest are ours. */
class Refuse extends Error { status: number; code: string;
  constructor(status: number, code: string) { super(code); this.status = status; this.code = code; } }

export function makeServer(c: Config): Server {
  const devices = new Devices(c.secret);
  const perDevice = new DailyLimit(c.stepsPerDevice ?? 150);
  const total = new DailyLimit(c.stepsPerDay ?? 5000);     // the ceiling on a day's bill
  const heard = new DailyLimit(c.heardPerDay ?? 2000);
  const newDevices = new DailyLimit(c.devicesPerAddress ?? 20);
  const languages = new DailyLimit(c.languagesPerDay ?? 60);
  const plans = new Plans();
  const runs = new Runs(c.runs ?? sender(), !c.quick ? "off" : c.half ? "half" : "always");
  const strings = new StringStore((ask) => c.model(ask, runs.used("translate")), c.cacheDir);

  /** The usual model decides. If its answer can't be used it is told why, once. After that the big model decides. */
  async function decide(step: StepRequest, job: Job): Promise<{ raw: any; answer: Step }> {
    const ahead = job.arm === "haiku-jev" && step.mode === "do";
    let why = "", usable: { raw: any; answer: Step } | undefined, first: unknown;
    for (let backup = false, tries = 0; ; tries++) {
      try {
        const raw = await c.model({ system: systemFor(step, ahead), text: userText(step) + why, schema: schemaFor(step, ahead),
          ...(step.screen?.image && { image: step.screen.image }) }, runs.used("decide", job, backup), backup);
        usable = { raw, answer: checkStep(raw, step) };
        if (backup || !lost(usable.answer, step)) return usable;
        why = `\nYour last answer was ${usable.answer.kind} without saying where. Give its target_id, or its box in the picture.`;
      } catch (e) {
        first ??= e;
        if (backup) { if (usable) return usable; throw first; }
        // Declined or down: asking the same one again would not help.
        if (e instanceof Declined || e instanceof Busy) tries = 1;
        why = "\nYour last answer could not be read. Answer again.";
      }
      backup = tries >= 1;
    }
  }
  const owner = (c.owner?.trim() || "This is a test server. It is not for the public yet.")
    .replace(/[&<>"]/g, (x) => `&#${x.charCodeAt(0)};`);
  const privacy = readFileSync(PRIVACY, "utf8").replace("[OWNER]", () => owner)
    .replace("[VIA]", c.viaOpenRouter ? `through <a href="https://openrouter.ai/privacy">OpenRouter</a>, a company that passes requests on, ` : "");

  const address = (req: IncomingMessage) =>
    (c.addressHeader && String(req.headers[c.addressHeader.toLowerCase()] ?? "").trim()) ||
    (c.trustProxy && String(req.headers["x-forwarded-for"] ?? "").split(",").at(-1)?.trim()) || req.socket.remoteAddress || "?";

  async function route(req: IncomingMessage, url: URL): Promise<unknown> {
    const at = `${req.method} ${url.pathname}`;
    if (at === "GET /health") return { ok: true };
    if (at === "POST /v1/device") {
      if (!newDevices.take(address(req))) throw new Refuse(429, "limit");
      return { token: devices.create() };
    }
    const device = devices.check(req.headers.authorization?.replace(/^Bearer /, ""));
    if (at === "GET /v1/strings") {
      if (!device) throw new Refuse(401, "device");
      const lang = checkLang(url.searchParams.get("lang"));
      if (!languages.take(device)) throw new Refuse(429, "limit");
      return strings.get(lang);
    }
    if (at === "POST /v1/step") {
      if (!device) throw new Refuse(401, "device");
      const step = checkRequest(await readJson(req));
      if (!perDevice.take(device)) throw new Refuse(429, "limit");
      if (!total.take("all")) throw new Refuse(503, "busy");
      const job = runs.job(device, step);
      const [now, ...later] = plans.take(device, step);
      if (c.quick && now) {
        const done = await c.quick(step.screen!, step.task, now, runs.used("press", job)).then((look) => settle(now, look, step), () => null);
        if (done) { plans.put(device, step, later); runs.step(device, job, done.kind, "quick", false); return done; }
      }
      const { raw, answer } = await decide(step, job).catch((e) => { runs.failed(device, job); throw e; });
      plans.put(device, step, job.arm === "haiku-jev" && step.mode === "do" && ACTS.has(answer.kind) ? checkAhead(raw.ahead, answer) : []);
      runs.step(device, job, answer.kind, "main", ["done", "answer", "danger", "computer"].includes(answer.kind));
      return answer;
    }
    if (at === "POST /v1/hear") {
      if (!device) throw new Refuse(401, "device");
      const { wav, lang } = checkSound(await readJson(req));
      if (!c.ears) throw new Refuse(501, "no_ears");
      if (!heard.take("all")) throw new Refuse(503, "busy");
      return { text: await c.ears(wav, lang, runs.used("hear")) };
    }
    throw new Refuse(404, "not_found");
  }

  const sweep = setInterval(() => runs.sweep(), 60_000); sweep.unref();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method === "GET" && url.pathname === "/privacy") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(privacy);
      return;
    }
    const started = Date.now();
    let status = 200, body: unknown;
    try { body = await route(req, url); }
    catch (e) {
      if (e instanceof Refuse) { status = e.status; body = { error: e.code }; }
      else if (e instanceof BadRequest) { status = 400; body = { error: "bad_request", detail: e.message }; }
      else if (e instanceof Busy) { status = 503; body = { error: "busy" }; }
      else if (e instanceof Declined) { status = 422; body = { error: "declined" }; }
      else { status = 502; body = { error: "busy" }; console.error(url.pathname, (e as Error).message); }
    }
    // Never log the question, the screen or the answer. What an AI run cost is logged in runs.ts.
    if (url.pathname !== "/health") console.log(`${req.method} ${url.pathname} ${status} ${Date.now() - started}ms`);
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }).end(JSON.stringify(body));
  });
  return server.on("close", () => clearInterval(sweep));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = []; let n = 0;
  for await (const c of req) {
    n += c.length;
    if (n > MAX_BODY) throw new Refuse(413, "too_big");
    parts.push(c);
  }
  try { return JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { throw new BadRequest("body is not JSON"); }
}
