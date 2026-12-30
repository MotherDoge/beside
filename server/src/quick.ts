// The easy presses. When Claude chooses an action it can also say what comes
// right after it. For each of those, Jev, a small and quick model that can only
// judge, pick and point, looks at the new screen and says if it is the one that
// was planned for. Any doubt, and the step goes to Claude.
//
// Measured before this was built: Jev picks the right thing from a list nearly
// always, and knows when it is not there. When it points in a picture it often
// lands on a text box's label or its neighbour, and is just as sure of it. So it
// never decides alone where to type, and where to press only if it points twice.

import type { Element, Step, StepRequest } from "./protocol.ts";
import { counted, type Used } from "./runs.ts";

/** One action planned for a screen that nobody has seen yet. */
export interface Planned { kind: "tap" | "type"; screen: string; target: string; say: string; type_text: string | null; submit: boolean;
  /** Where it is, if it was already in view when the plan was made. */
  box: Box | null;
  /** The action before this one only wrote in a box, which moves nothing. */
  still: boolean }
interface Box { x: number; y: number; w: number; h: number }
/** What Jev says: how likely each thing is, from 0 to 1, and which element it is, or where it points. */
export interface Look { expected: number; blocked: number; serious: number; scam: number; pick: number | null; sure: number; points: Box[] }
export type Quick = (screen: NonNullable<StepRequest["screen"]>, task: string, step: Planned, used?: Used) => Promise<Look>;

const MOST = 3, KEEP = 2 * 60_000, PLANS = 5000;

export const AHEAD_SCHEMA = {
  type: "array",
  description: `The actions that will surely follow this one, in order, at most ${MOST}. Empty if the next one depends on what the next screen says.`,
  items: {
    type: "object", additionalProperties: false, required: ["kind", "screen", "target", "box", "say", "type_text", "submit"],
    properties: {
      kind: { type: "string", enum: ["tap", "type"] },
      screen: { type: "string", description: "In English: the page or window this action belongs to, by one or two things surely on it. Nothing about what the earlier actions changed in it." },
      target: { type: "string", description: "In English: the one thing to press or type in, its exact words on the screen, and where it is." },
      box: {
        anyOf: [{ type: "null" }, { type: "object", additionalProperties: false, required: ["x", "y", "w", "h"],
          properties: { x: { type: "integer" }, y: { type: "integer" }, w: { type: "integer" }, h: { type: "integer" } } }],
        description: "If the target is in this picture already: its place, in pixels, tight around it. For a text box, the box and not its label. Otherwise null.",
      },
      say: { type: "string", description: "What the person sees, in their language." },
      type_text: { type: ["string", "null"] },
      submit: { type: "boolean" },
    },
  },
} as const;

/** `first` is the action that is done now, before the planned ones. */
export function checkAhead(v: unknown, first: Pick<Step, "kind" | "submit">): Planned[] {
  const out: Planned[] = [];
  for (const p of Array.isArray(v) ? v.slice(0, MOST) : []) {
    const words = (x: unknown, max: number) => (typeof x === "string" ? x.trim().slice(0, max) : "");
    const screen = words(p?.screen, 300), target = words(p?.target, 300), say = words(p?.say, 600);
    const type_text = p?.kind === "type" && typeof p.type_text === "string" ? p.type_text.slice(0, 2000) : null;
    // What comes after an action that can't be used was planned for a screen that will not come.
    if (!["tap", "type"].includes(p?.kind) || !screen || !target || !say || (p.kind === "type" && !type_text)) break;
    const before = out.at(-1) ?? first, b = p.box;
    const box = b && [b.x, b.y, b.w, b.h].every(Number.isFinite) && b.x >= 0 && b.y >= 0 && b.w >= 4 && b.h >= 4 ? { x: b.x, y: b.y, w: b.w, h: b.h } : null;
    out.push({ kind: p.kind, screen, target, say, type_text, submit: p.submit === true, box, still: before.kind === "type" && !before.submit });
  }
  return out;
}

/** What is planned for each device, in memory only, and for two minutes at most. */
export class Plans {
  #all = new Map<string, { task: string; lang: string; seen: number; steps: Planned[]; until: number }>();

  put(device: string, r: StepRequest, steps: Planned[]) {
    this.#all.delete(device);
    if (!steps.length) return;
    const now = Date.now();
    for (const [k, p] of this.#all) { if (p.until > now && this.#all.size < PLANS) break; this.#all.delete(k); }
    this.#all.set(device, { task: r.task, lang: r.lang, seen: r.history.length, steps, until: now + KEEP });
  }

  /** The next planned action, if the last one went as it should and the person has said nothing since. A plan is used once. */
  take(device: string, r: StepRequest): Planned[] {
    const p = this.#all.get(device);
    this.#all.delete(device);
    const last = r.history.at(-1)?.result ?? "";
    return p && p.until > Date.now() && r.mode === "do" && !r.said && r.screen?.image && p.task === r.task && p.lang === r.lang
      && r.history.length === p.seen + 1 && last.endsWith(": done") ? p.steps : [];
  }
}

const middle = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const holds = (b: Box, p: { x: number; y: number }) => p.x >= b.x && p.y >= b.y && p.x <= b.x + b.w && p.y <= b.y + b.h;

function place(p: Planned, look: Look, r: StepRequest): { box: Box; el?: Element } | null {
  const s = r.screen!;
  if (s.elements.length) {
    const el = s.elements.find((e) => e.id === look.pick);
    return el && look.sure >= 0.9 ? { el, box: { x: el.box[0], y: el.box[1], w: el.box[2], h: el.box[3] } } : null;
  }
  if (p.box) return holds({ x: 0, y: 0, w: s.width, h: s.height }, { x: p.box.x + p.box.w, y: p.box.y + p.box.h }) && (p.still || look.points.some((b) => holds(p.box!, middle(b)))) ? { box: p.box } : null;
  const [a, b] = look.points;
  if (p.kind !== "tap" || !a || !b || !holds(a, middle(b)) || !holds(b, middle(a))) return null;
  const m = middle(a), n = middle(b), w = Math.min(a.w, b.w), h = Math.min(a.h, b.h);
  return { box: { x: (m.x + n.x - w) / 2, y: (m.y + n.y - h) / 2, w, h } };
}

/** The step, if Jev is sure of everything. */
export function settle(p: Planned, look: Look, r: StepRequest): Step | null {
  if (!(look.expected >= 0.8 && look.blocked <= 0.3 && look.serious <= 0.2 && look.scam <= 0.2)) return null;
  const at = place(p, look, r);
  if (!at) return null;
  const box = { x: Math.round(at.box.x), y: Math.round(at.box.y), w: Math.round(at.box.w), h: Math.round(at.box.h) };
  if (box.w < 4 || box.h < 4) return null;
  return { kind: p.kind, say: p.say, box, type_text: p.type_text, careful: false, open: null, target_id: at.el?.id ?? null, direction: "down", submit: p.submit, keys: null, note: null };
}

// Two versions, because they make different mistakes. The first one does the judging.
const MODELS = ["typesafe/jev-1.16", "typesafe/jev-1.14"] as const;

export function openRouterQuick(key: string, baseURL = "https://openrouter.ai/api"): Quick {
  const ask = async (model: string, state: unknown[], questions: object, used?: Used) => {
    const started = Date.now(), note = (ok: boolean, more: object = {}) => used?.({ model, ms: Date.now() - started, ok, ...more });
    const r = await fetch(`${baseURL}/v1/decisions`, {
      method: "POST", signal: AbortSignal.timeout(4000),
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      // Only where pictures of people's screens are not kept.
      body: JSON.stringify({ model, provider: { zdr: true, only: ["typesafe"] }, state, questions }),
    }).catch((e) => { note(false, { why: e.name }); throw e; });
    if (!r.ok) { note(false, { why: `http ${r.status}` }); throw new Error(`quick: ${r.status}`); }
    const { answers, usage } = (await r.json()) as { answers?: Record<string, any>; usage?: unknown };
    note(!!answers, counted(usage));
    return answers ?? {};
  };
  return async (screen, task, p, used) => {
    const { width, height, elements } = screen;
    const act = p.kind === "tap" ? `pressing "${p.target}"` : `typing "${p.type_text}" in "${p.target}"${p.submit ? " and pressing Enter" : ""}`;
    const state = [`A helper is using this screen to do a job for someone. The job: ${task}`, { type: "image_url", image_url: { url: `data:image/jpeg;base64,${screen.image}` } }];
    const point = { where: { type: "box", instructions: `Locate this in the screenshot: ${p.target}` } };
    const percent = (n: number, of: number) => Math.round((n / of) * 100);
    const list = Object.fromEntries(elements.map((e) => [`e${e.id}`,
      `${e.role} "${e.label.replace(/\s+/g, " ")}" at ${percent(e.box[0] + e.box[2] / 2, width)}% across, ${percent(e.box[1] + e.box[3] / 2, height)}% down`]));
    const needed = !elements.length && !(p.box && p.still);
    const [a, b] = await Promise.all([
      ask(MODELS[0], state, {
        expected: { type: "noul", instructions: `Does the screen show this, fully loaded: ${p.screen}? And is this visible on it: ${p.target}?` },
        blocked: { type: "noul", instructions: "Is something in the way: a pop-up, a cookie banner, a request to sign in, a check that the visitor is human, an error, a warning, or a page that is still loading?" },
        serious: { type: "noul", instructions: `On this screen, would ${act} at once send or post a message, buy, pay, book, delete, install, accept terms, share private information, or give someone access?` },
        scam: { type: "noul", instructions: "Does this screen look like a scam, such as a false virus warning, a prize, a threat, pressure to hurry, or a demand for a code, payment or remote access?" },
        ...(elements.length ? { pick: { type: "choice", instructions: `Which of these is ${p.target}?`, criteria: { ...list, none: "It is not in this list" } } } : needed && point),
      }, used),
      needed ? ask(MODELS[1], state, point, used) : null,
    ]);
    // An answer that is missing counts as a no.
    const number = (v: unknown, otherwise: number) => (typeof v === "number" ? v : otherwise);
    const picked = /^e(\d+)$/.exec(a.pick?.choice ?? "");
    const points = [a.where?.box, b?.where?.box].filter((v) => v && [v.left, v.top, v.right, v.bottom].every(Number.isFinite))
      .map((v) => ({ x: v.left * width, y: v.top * height, w: (v.right - v.left) * width, h: (v.bottom - v.top) * height }));
    return { expected: number(a.expected?.noul, 0), blocked: number(a.blocked?.noul, 1), serious: number(a.serious?.noul, 1), scam: number(a.scam?.noul, 1),
      pick: picked ? Number(picked[1]) : null, sure: number(a.pick?.confidence, 0), points };
  };
}
