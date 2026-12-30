// What the apps send and what they get back. One request is one step of help.
// Nothing here is trusted: every field from an app or from the model is checked.

import { AHEAD_SCHEMA } from "./quick.ts";

export type Platform = "android" | "ios" | "mac" | "windows";

/** do: Beside presses and types. show: it points, and the person does it. An iPhone only allows show. */
export type Mode = "do" | "show";

export interface Element { id: number; role: string; label: string; box: [number, number, number, number] }

export interface StepRequest {
  lang: string;                 // BCP 47, e.g. "hi-IN"
  platform: Platform;
  mode: Mode;
  task: string;                 // what the person asked for, in their words
  said?: string;                // something they said during the task
  history: { say: string; result: string; note?: string }[];
  computer?: boolean;           // the phone is connected to the person's computer and can pass a job on to it
  screen: {
    width: number; height: number;  // of the picture; every box uses these pixels
    app?: string;
    image?: string;                 // base64 JPEG
    elements: Element[];
  } | null;
}

const SHOW_KINDS = ["tap", "type", "scroll", "wait", "answer", "ask", "done", "danger"] as const;
const PHONE_KINDS = ["open", "tap", "hold", "type", "scroll", "back", "home", "wait", "yours", "answer", "ask", "done", "danger"] as const;
/** On a phone that is connected to a computer: the job goes there. */
const LINKED_KINDS = [...PHONE_KINDS, "computer"] as const;
const COMPUTER_KINDS = ["open", "tap", "double", "hold", "type", "keys", "scroll", "wait", "yours", "answer", "ask", "done", "danger"] as const;
export type Kind = (typeof SHOW_KINDS | typeof LINKED_KINDS | typeof COMPUTER_KINDS)[number];
const kinds = (r: Pick<StepRequest, "mode" | "platform" | "computer">): readonly Kind[] =>
  r.mode === "show" ? SHOW_KINDS : r.platform !== "android" ? COMPUTER_KINDS : r.computer ? LINKED_KINDS : PHONE_KINDS;
const POINTS = new Set<Kind>(["tap", "double", "hold", "type", "scroll", "yours"]);
const NOTE = 400;
const DIRECTIONS = ["up", "down", "left", "right"] as const;

export interface Step {
  kind: Kind;
  say: string;
  box: { x: number; y: number; w: number; h: number } | null;
  type_text: string | null;
  careful: boolean;
  open: { what: "app" | "dial" | "web" | "settings"; value: string } | null;
  /** Only in mode do. */
  target_id?: number | null;
  direction?: (typeof DIRECTIONS)[number];
  submit?: boolean;
  keys?: string | null;
  /** What was read on this screen and is needed later. The app sends it back with the history: nothing else remembers earlier screens. */
  note?: string | null;
}

/** The JSON the model must return. `target_id` is turned into `box` by checkStep. */
export const STEP_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "say", "target_id", "box", "type_text", "careful", "open"],
  properties: {
    kind: { type: "string", enum: [...SHOW_KINDS] as string[] },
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

const doSchema = (all: readonly Kind[], ahead: boolean) => ({
  ...STEP_SCHEMA,
  required: ["note", ...STEP_SCHEMA.required, "direction", "submit", ...(all === COMPUTER_KINDS ? ["keys"] : []), ...(ahead ? ["ahead"] : [])],
  properties: {
    // First, so that the screen is read before the next action is chosen.
    note: { type: ["string", "null"], description: "Facts on this screen that the job will need later, or null." },
    kind: { type: "string", enum: [...all] },
    // Before say, so that it is already decided when the words are written.
    careful: { type: "boolean", description: "True when this action sends, posts, buys, books, deletes, shares, installs, accepts, allows or phones." },
    say: { type: "string", description: "What the person sees, in their language. When careful is true: a yes-or-no question that names what and to whom, ending in a question mark, such as \"Send this message to Maria?\". Never empty." },
    target_id: { ...STEP_SCHEMA.properties.target_id, description: "The listed element to press or type in." },
    box: { ...STEP_SCHEMA.properties.box, description: "Pixels of the picture. Needed for every tap, double, hold and type whose target is not in the list, also when you have just pressed the same box." },
    type_text: STEP_SCHEMA.properties.type_text,
    open: STEP_SCHEMA.properties.open,
    direction: { type: ["string", "null"], enum: [...DIRECTIONS, null], description: "For scroll: where the hidden part is. Usually down." },
    submit: { type: "boolean", description: "For type: press Enter or Search afterwards." },
    ...(all === COMPUTER_KINDS && { keys: { type: ["string", "null"], description: "For keys: a shortcut such as cmd+l, ctrl+shift+t, escape." } }),
    ...(ahead && { ahead: AHEAD_SCHEMA }),
  },
});
const schemas = (ahead: boolean) => ({ phone: doSchema(PHONE_KINDS, ahead), linked: doSchema(LINKED_KINDS, ahead), computer: doSchema(COMPUTER_KINDS, ahead) });
const ALONE = schemas(false), AHEAD = schemas(true);
/** ahead: there is a quick model that can do what is planned, so ask for a plan. */
export const schemaFor = (r: StepRequest, ahead = false): object =>
  r.mode === "show" ? STEP_SCHEMA : (ahead ? AHEAD : ALONE)[r.platform !== "android" ? "computer" : r.computer ? "linked" : "phone"];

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
    mode: v.mode === "do" && v.platform !== "ios" ? "do" : "show",
    ...(v.computer === true && v.platform === "android" && { computer: true }),
    ...(v.said && { said: text(v.said, 1000, "said") }),
    history: (Array.isArray(v.history) ? v.history.slice(-40) : []).map((h: any) => ({
      say: text(h?.say ?? "", 400, "say"), result: text(h?.result ?? "", 200, "result"),
      ...(h?.note && { note: text(h.note, NOTE, "note") }) })),
  };
}

/**
 * Turns the model's answer into a step that is safe to show. A ring in the
 * wrong place is worse than no ring, so a target that does not exist or falls
 * off the picture is dropped and only the words remain.
 */
export function checkStep(raw: any, req: StepRequest): Step {
  if (!raw || typeof raw !== "object" || !kinds(req).includes(raw.kind) || typeof raw.say !== "string" || !raw.say.trim())
    throw new Error("the model's answer was not a step");
  const { screen } = req;
  let box: Step["box"] = null, el: Element | undefined;
  if (screen && POINTS.has(raw.kind)) {
    el = screen.elements.find((e) => e.id === raw.target_id);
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
    type_text: ["type", "computer"].includes(raw.kind) && typeof raw.type_text === "string" ? raw.type_text.slice(0, 2000) : null,
    careful: raw.careful === true,
    open: raw.kind === "danger" ? null : checkOpen(raw.open),
    ...(req.mode === "do" && {
      target_id: box && el ? el.id : null,
      direction: DIRECTIONS.includes(raw.direction) ? raw.direction : "down",
      submit: raw.submit === true,
      keys: raw.kind === "keys" ? checkKeys(raw.keys) : null,
      note: typeof raw.note === "string" && raw.note.trim() ? raw.note.trim().slice(0, NOTE) : null,
    }),
  };
}

const KEYS = /^(?:(?:cmd|ctrl|alt|shift)\+){0,3}(?:[a-z0-9,./\-=]|enter|tab|escape|space|up|down|left|right|backspace|delete|pageup|pagedown|home|end|f(?:[1-9]|1[0-2]))$/;
const checkKeys = (v: unknown) => (typeof v === "string" && KEYS.test(v.toLowerCase()) ? v.toLowerCase() : null);

/** A recording: a WAV file of at most a minute, as base64. */
export function checkSound(v: any): { lang: string; wav: string } {
  if (typeof v?.wav !== "string" || !/^UklGR[A-Za-z0-9+/]+=*$/.test(v.wav)) throw new BadRequest("wav must be a base64 WAV file");
  return { lang: checkLang(v.lang), wav: v.wav };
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
