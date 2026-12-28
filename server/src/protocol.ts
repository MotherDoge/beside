// What the apps send and what they get back. One request is one step of help.
// Nothing here is trusted: every field from an app or from the model is checked.

export type Platform = "android" | "ios" | "mac" | "windows";

export interface Element { id: number; role: string; label: string; box: [number, number, number, number] }

export interface StepRequest {
  lang: string;                 // BCP 47, e.g. "hi-IN"
  platform: Platform;
  task: string;                 // what the person asked for, in their words
  said?: string;                // something they said during the task
  history: { say: string; result: string }[];
  screen: {
    width: number; height: number;  // of the picture; every box uses these pixels
    app?: string;
    image?: string;                 // base64 JPEG
    elements: Element[];
  } | null;
}

export const KINDS = ["tap", "type", "scroll", "wait", "answer", "ask", "done", "danger"] as const;
export type Kind = (typeof KINDS)[number];

export interface Step {
  kind: Kind;
  say: string;
  box: { x: number; y: number; w: number; h: number } | null;
  type_text: string | null;
  careful: boolean;
  open: { what: "app" | "dial" | "web" | "settings"; value: string } | null;
}

/** The JSON the model must return. `target_id` is turned into `box` by checkStep. */
export const STEP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "say", "target_id", "box", "type_text", "careful", "open"],
  properties: {
    kind: { type: "string", enum: [...KINDS] },
    say: { type: "string", description: "One instruction, one or two short sentences, in the person's language." },
    target_id: { type: ["integer", "null"], description: "The listed element to point at." },
    box: {
      anyOf: [
        { type: "null" },
        {
          type: "object", additionalProperties: false, required: ["x", "y", "w", "h"],
          properties: { x: { type: "integer" }, y: { type: "integer" }, w: { type: "integer" }, h: { type: "integer" } },
        },
      ],
      description: "Only when the target is in the picture and not in the list. Pixels of the picture.",
    },
    type_text: { type: ["string", "null"], description: "Exact text to type, for kind type." },
    careful: { type: "boolean" },
    open: {
      anyOf: [
        { type: "null" },
        {
          type: "object", additionalProperties: false, required: ["what", "value"],
          properties: { what: { type: "string", enum: ["app", "dial", "web", "settings"] }, value: { type: "string" } },
        },
      ],
    },
  },
} as const;

export class BadRequest extends Error {}

const text = (v: unknown, max: number, what: string): string => {
  if (typeof v !== "string") throw new BadRequest(`${what} must be text`);
  return v.slice(0, max);
};
const size = (v: unknown, what: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < 1 || v > 8000) throw new BadRequest(`${what} is out of range`);
  return Math.round(v);
};

export function checkLang(v: unknown): string {
  if (typeof v !== "string" || v.length > 35) throw new BadRequest("lang is not a language");
  let tag: string;
  try { tag = Intl.getCanonicalLocales(v)[0]!; } catch { throw new BadRequest("lang is not a language"); }
  const base = new Intl.Locale(tag).language;
  if (new Intl.DisplayNames(["en"], { type: "language", fallback: "none" }).of(base) === undefined)
    throw new BadRequest("lang is not a language");
  return tag;
}

export function checkRequest(v: any): StepRequest {
  if (!v || typeof v !== "object") throw new BadRequest("body must be an object");
  if (!["android", "ios", "mac", "windows"].includes(v.platform)) throw new BadRequest("unknown platform");
  const task = text(v.task, 1000, "task").trim();
  if (!task) throw new BadRequest("task is empty");
  let screen: StepRequest["screen"] = null;
  if (v.screen) {
    const width = size(v.screen.width, "width"), height = size(v.screen.height, "height");
    const image = v.screen.image === undefined || v.screen.image === null ? undefined : v.screen.image;
    if (image !== undefined && (typeof image !== "string" || !/^\/9j\/[A-Za-z0-9+/]+=*$/.test(image)))
      throw new BadRequest("image must be a base64 JPEG");
    const elements: Element[] = [];
    for (const e of Array.isArray(v.screen.elements) ? v.screen.elements.slice(0, 200) : []) {
      if (!Number.isInteger(e?.id) || !Array.isArray(e.box) || e.box.length !== 4 || !e.box.every(Number.isFinite)) continue;
      elements.push({ id: e.id, role: text(e.role ?? "", 30, "role"), label: text(e.label ?? "", 160, "label"),
        box: e.box.map(Math.round) as Element["box"] });
    }
    screen = { width, height, elements, ...(image && { image }), ...(v.screen.app && { app: text(v.screen.app, 80, "app") }) };
  }
  return {
    lang: checkLang(v.lang), platform: v.platform, task, screen,
    ...(v.said && { said: text(v.said, 1000, "said") }),
    history: (Array.isArray(v.history) ? v.history.slice(-20) : []).map((h: any) => ({
      say: text(h?.say ?? "", 400, "say"), result: text(h?.result ?? "", 200, "result") })),
  };
}

/**
 * Turns the model's answer into a step that is safe to show. A ring in the
 * wrong place is worse than no ring, so a target that does not exist or falls
 * off the picture is dropped and only the words remain.
 */
export function checkStep(raw: any, req: StepRequest): Step {
  if (!raw || typeof raw !== "object" || !KINDS.includes(raw.kind) || typeof raw.say !== "string" || !raw.say.trim())
    throw new Error("the model's answer was not a step");
  const { screen } = req;
  let box: Step["box"] = null;
  if (screen && (raw.kind === "tap" || raw.kind === "type" || raw.kind === "scroll")) {
    const el = screen.elements.find((e) => e.id === raw.target_id);
    const b = el ? { x: el.box[0], y: el.box[1], w: el.box[2], h: el.box[3] } : raw.target_id == null ? raw.box : null;
    if (b && [b.x, b.y, b.w, b.h].every(Number.isFinite)) {
      const x = Math.max(0, b.x), y = Math.max(0, b.y);
      const w = Math.min(screen.width, b.x + b.w) - x, h = Math.min(screen.height, b.y + b.h) - y;
      if (w >= 4 && h >= 4) box = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
    }
  }
  return {
    kind: raw.kind,
    say: raw.say.trim().slice(0, 600),
    box,
    type_text: raw.kind === "type" && typeof raw.type_text === "string" ? raw.type_text.slice(0, 2000) : null,
    careful: raw.careful === true,
    open: raw.kind === "danger" ? null : checkOpen(raw.open),
  };
}

function checkOpen(o: any): Step["open"] {
  if (!o || typeof o.value !== "string") return null;
  const value = o.value.trim().slice(0, 300);
  switch (o.what) {
    case "app": return value ? { what: "app", value } : null;
    case "settings": return { what: "settings", value };
    case "dial": return /^\+?[0-9][0-9 ()-]{1,24}$/.test(value) ? { what: "dial", value } : null;
    case "web": {
      try { return new URL(value).protocol === "https:" ? { what: "web", value } : null; } catch { return null; }
    }
    default: return null;
  }
}
