import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, Menu, nativeImage, powerMonitor, powerSaveBlocker, screen, session as electronSession, shell, systemPreferences, Tray } from "electron";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { Session } from "./lib/session.js";
import { Api } from "./lib/api.js";
import { Store } from "./lib/store.js";
import { Words, languages } from "./lib/words.js";
import { wav } from "./lib/sound.js";
import { changed, cover, overlaps, settledChange } from "./lib/picture.js";
import { Link } from "./lib/link.js";
import { keys, openThing, press, scroll, wake, write } from "./lib/act.js";

const here = import.meta.dirname;
const MAC = process.platform === "darwin", WIN = process.platform === "win32";
// A finished app knows its server from package.json (npm run win -- -c.extraMetadata.besideServer=https://…).
const built = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).besideServer || undefined;
const FALLBACK = process.env.BESIDE_SERVER ?? "http://127.0.0.1:8787";
// A test installer has no server built in, so it asks the person building Beside for one.
const mustAsk = () => app.isPackaged && !built && !process.env.BESIDE_SERVER && !store.get("testServer");
if (process.env.BESIDE_DATA) app.setPath("userData", process.env.BESIDE_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

let card, ring, tray, store, api, words, session, link, text, last = { view: "rest" }, size = { width: 60, height: 60 };
/** Pages in the middle of things: first start and settings. Everything else is the small button and a few words next to it. */
const PAGES = new Set(["testServer", "language", "privacy", "setup", "control", "ready", "settings", "phone"]);
/** Where the person has to be able to write. */
const WRITES = new Set(["testServer", "language", "settings", "phone", "typed"]);

const SIZES = { normal: 1, large: 1.2, largest: 1.45 };
const zoom = () => SIZES[store.get("size", "normal")] ?? 1;

// ---- windows ----------------------------------------------------------------

const display = () => screen.getDisplayMatching(card.getBounds());

/** The small button stays at its place on the edge, and the words grow away from it. */
function placeCard() {
  const a = display().workArea;
  const w = Math.min(size.width, a.width), h = Math.min(size.height, a.height - 24);
  const middle = a.y + a.height * store.get("at", 0.6);
  let y = PAGES.has(last.view) ? a.y + (a.height - h) / 2 : middle - h / 2;
  const x = store.get("left", false) ? a.x + 6 : a.x + a.width - w - 6;
  // Never over the thing the person has to press.
  if (last.view === "yours" && last.step.box) {
    const t = onScreen(last.step.box, last.screen);
    if (overlaps({ x, y, width: w, height: h }, t, 16)) y = t.y - a.y > a.y + a.height - t.y - t.height ? t.y - h - 20 : t.y + t.height + 20;
  }
  y = Math.max(a.y + 8, Math.min(a.y + a.height - h - 8, y));
  card.setBounds({ x: Math.round(x), y: Math.round(y), width: Math.round(w), height: Math.round(h) });
}

function send(view) {
  if (view !== last) seq++;
  last = view;
  if (view.view === "rest") fromPhone = false;
  if (card.isDestroyed()) return;
  // Pressing Beside's buttons must not take the keyboard away from the app it is working in.
  const writes = WRITES.has(view.view);
  card.setFocusable(writes);
  if (writes) card.focus(); else card.blur();
  card.webContents.send("view", { ...view, ...common() });
}
const common = () => ({ words: text, lang: store.get("lang"), size: store.get("size", "normal"), readAloud: store.get("readAloud", true) && !fromPhone, phone: link.phone?.name, trusted: store.get("trusted"), left: store.get("left", false) });

function show(view) {
  drawRing(view.view === "yours" ? view : null);
  send(view);
}

/** Screen position, in window units, of a box the step points at. */
function onScreen(box, shot) {
  const b = shot.bounds;
  return { x: b.x + box.x * b.width / shot.width, y: b.y + box.y * b.height / shot.height, width: box.w * b.width / shot.width, height: box.h * b.height / shot.height };
}

function drawRing(view) {
  if (!view?.step.box || !view.screen) { ring.hide(); return; }
  const target = onScreen(view.step.box, view.screen);
  const d = view.screen.bounds;
  ring.setBounds(d);
  ring.webContents.send("view", { x: target.x - d.x, y: target.y - d.y, w: target.width, h: target.height });
  ring.showInactive();
  ring.moveTop(); card.moveTop();
}

function makeWindows() {
  const web = { preload: join(here, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false };
  card = new BrowserWindow({ ...size, show: false, frame: false, transparent: true, hasShadow: false, skipTaskbar: true, ...(MAC && { type: "panel" }), resizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, title: "Beside", webPreferences: web });
  ring = new BrowserWindow({ show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, alwaysOnTop: true, enableLargerThanScreen: true, webPreferences: web });
  ring.setIgnoreMouseEvents(true);
  for (const w of [card, ring]) {
    w.setAlwaysOnTop(true, "screen-saver");
    if (MAC) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
  }
  card.on("close", (e) => { if (!app.quitting) { e.preventDefault(); session.stop(); } });
  card.once("ready-to-show", () => { placeCard(); card.showInactive(); });
  card.loadFile(join(here, "ui/card.html"));
  ring.loadFile(join(here, "ui/ring.html"));
}

/** From the menu bar, the shortcut, or opening Beside again: the same as pressing the small button. */
function begin() {
  card.showInactive();
  if (mustAsk() || !store.get("agreedToActing")) return;
  if (!PAGES.has(last.view)) startTalking();
}
function startTalking() { fromPhone = false; session.pause(); drawRing(null); send({ view: "listening" }); }

// ---- asked from the phone ---------------------------------------------------------
/** Counts what has been on show, so that a yes from the phone is a yes to the question that is still being asked. */
let seq = 0;
let fromPhone = false, heard = 0;
const STEPS = new Set(["confirm", "ask", "yours", "answer", "done", "danger"]);

function going() {
  if (last.view === "working") return { seq, view: "working", say: last.doing ?? null };
  if (STEPS.has(last.view)) return { seq, view: last.view, say: last.step.say };
  if (last.view === "error") return { seq, view: "error", code: ["screen", "control"].includes(last.code) ? "computer_setup" : last.code };
  return { seq, view: "rest" };
}
const cannot = (code) => ({ seq, view: "error", code, refused: true });

/** What the phone asks for, and what it is told: only the words on show, never a picture. */
async function order({ do: what, text: said, at }) {
  heard = Date.now();
  if (what === "look") return going();
  if (what === "stop") { if (fromPhone) actions.stop(); return going(); }
  if (mustAsk() || !store.get("agreedToActing")) return cannot("computer_setup");
  const locked = () => powerMonitor.getSystemIdleState(3600) === "locked";
  if ((locked() || powerMonitor.getSystemIdleTime() > 60) && !(await wake(locked))) return cannot("computer_locked");
  if (what === "ask" || what === "reply") {
    // Someone is using Beside here at this moment.
    if (!fromPhone && ["working", "listening", "typed", "confirm"].includes(last.view)) return cannot("busy");
    if (typeof said !== "string" || !said.trim()) return going();
    fromPhone = true; drawRing(null); card.showInactive();
    session[what](said.trim().slice(0, 1000));
  } else if (fromPhone && what === "retry") session.retry();
  else if (fromPhone && at === seq && ["yes", "no", "did"].includes(what)) session[what]();
  return going();
}

/** The stop button is on the phone. If the phone is gone, so is the job. And the screen must not go dark in the middle. */
let awake = null;
setInterval(() => {
  const busy = fromPhone && last.view === "working";
  if (busy && Date.now() - heard > 30_000) actions.stop();
  if (busy && awake === null) awake = powerSaveBlocker.start("prevent-display-sleep");
  if (!busy && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
}, 3000).unref();

// ---- seeing -------------------------------------------------------------------

async function grab(longest) {
  const d = display(), k = Math.min(1, longest / Math.max(d.bounds.width, d.bounds.height));
  const thumbnailSize = { width: Math.round(d.bounds.width * k), height: Math.round(d.bounds.height * k) };
  const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
  const img = (sources.find((s) => s.display_id === String(d.id)) ?? sources[0])?.thumbnail;
  return img && !img.isEmpty() ? { img, d } : null;
}

async function look() {
  if (MAC && systemPreferences.getMediaAccessStatus("screen") !== "granted") throw Object.assign(new Error("screen"), { code: "screen" });
  const shot = await grab(1568);
  if (!shot) throw Object.assign(new Error("screen"), { code: "screen" });
  const { width, height } = shot.img.getSize(), data = shot.img.toBitmap(), b = shot.d.bounds, c = card.getBounds();
  const kx = width / b.width, ky = height / b.height;
  cover(data, width, height, { x: (c.x - b.x) * kx, y: (c.y - b.y) * ky, width: c.width * kx, height: c.height * ky });
  const image = nativeImage.createFromBitmap(data, { width, height }).toJPEG(80).toString("base64");
  return { width, height, bounds: b, image, small: await glance() };
}

/** A small picture without Beside's own windows, only for noticing that something changed. */
async function glance() {
  const shot = await grab(480);
  const { width, height } = shot.img.getSize(), data = shot.img.toBitmap(), b = shot.d.bounds, k = width / b.width;
  for (const r of [card.getBounds(), ...(ringBox ? [ringBox] : [])])
    cover(data, width, height, { x: (r.x - b.x - 30) * k, y: (r.y - b.y - 30) * k, width: (r.width + 60) * k, height: (r.height + 60) * k });
  return { data, width, height };
}
let ringBox = null;

async function watch(shot, signal) {
  // Compare only after the ring is up, and with the ring's own pixels left out.
  ringBox = session.step?.box ? onScreen(session.step.box, shot) : null;
  await new Promise((r) => setTimeout(r, 700));
  signal.throwIfAborted();
  await settledChange(await glance(), glance, signal);
}

// ---- helping ------------------------------------------------------------------

const canAct = () => !MAC || systemPreferences.isTrustedAccessibilityClient(false);

const think = ({ screen: s, ...rest }, signal) => api.step({
  ...rest, mode: "do", lang: store.get("lang"), platform: MAC ? "mac" : "windows",
  screen: s && { width: s.width, height: s.height, image: s.image, elements: [] },
}, signal);

const pause = (ms, signal) => new Promise((r) => { setTimeout(r, ms); signal?.addEventListener("abort", r, { once: true }); });

/** One action, and then the screen comes to rest. */
async function act(step, shot, signal) {
  if (step.kind === "open") {
    if (!step.open || !(await openThing(step.open, { openExternal: (u) => shell.openExternal(u) }).then(() => true, () => false))) return "it could not be opened";
    await pause(1500, signal);
  } else if (step.kind === "wait") await pause(1200, signal);
  else {
    if (!canAct()) throw Object.assign(new Error("control"), { code: "control" });
    const r = step.box && onScreen(step.box, shot);
    if (!r && !["keys", "scroll"].includes(step.kind)) return "there was nothing to press at that place";
    // The person, a call or an advert may have changed the screen since Beside looked.
    if (r) { const now = await glance(); signal.throwIfAborted(); if (changed(shot.small.data, now.data, now.width, now.height) > 0.15) return "the screen had changed, so nothing was pressed"; }
    let at = r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : { x: shot.bounds.x + shot.bounds.width / 2, y: shot.bounds.y + shot.bounds.height / 2 };
    if (WIN) at = screen.dipToScreenPoint({ x: Math.round(at.x), y: Math.round(at.y) });
    // Beside's own window lets the press through.
    card.setIgnoreMouseEvents(true);
    try {
      if (step.kind === "type") { if (!step.type_text) return "there was nothing to write"; await write(at, step.type_text, { clipboard, submit: step.submit }); }
      else if (step.kind === "keys") { if (!step.keys) return "that is not a shortcut"; keys(step.keys); }
      else if (step.kind === "scroll") await scroll(at, step.direction);
      else await press(at, { button: step.kind === "hold" ? "right" : "left", double: step.kind === "double" });
      await pause(80);
    } finally { card.setIgnoreMouseEvents(false); }
  }
  await still(signal);
  return "done";
}

async function still(signal) {
  await pause(300, signal);
  let before = await glance();
  for (let i = 0; i < 8 && !signal.aborted; i++) {
    await pause(250, signal);
    const now = await glance();
    if (changed(before.data, now.data, now.width, now.height) < 0.005) return;
    before = now;
  }
}

const SHORTCUT = "CommandOrControl+Shift+Space";

async function setLanguage(tag) {
  text = await words.get(tag);
  store.set("lang", tag);
  const menu = Menu.buildFromTemplate([
    { label: text.ask_button, accelerator: SHORTCUT, click: begin },
    { label: text.settings, click: () => { if (store.get("agreedToActing")) actions.settings(); } },
    { label: `${text.close} Beside`, click: () => { app.quitting = true; app.quit(); } },
  ]);
  tray?.setContextMenu(menu);
}

const actions = {
  ready: () => send(mustAsk() ? { view: "testServer", server: FALLBACK } : store.get("agreedToActing") ? last : { view: "language" }),
  size: ({ width, height }) => { if (width > 0 && height > 0) { size = { width: Math.ceil(width), height: Math.ceil(height) }; placeCard(); } },
  /** The person drags the small button to another place, on either side. */
  moved: () => {
    const a = display().workArea, p = screen.getCursorScreenPoint();
    store.set("left", p.x < a.x + a.width / 2); store.set("at", Math.max(0, Math.min(1, (p.y - a.y) / a.height)));
    send(last); placeCard();
  },
  languages: () => languages(words.bundled(), store.get("lang")),
  language: async (code) => {
    // Keep the person's own region (hi-IN) when they pick the language it belongs to.
    const own = app.getPreferredSystemLanguages().find((l) => { try { return new Intl.Locale(l).language === new Intl.Locale(code).language && !code.includes("-"); } catch { return false; } });
    await setLanguage(own ?? code);
    send({ view: store.get("agreedToActing") ? "settings" : "privacy" });
  },
  consent: () => { store.set("agreedToActing", new Date().toISOString()); if (MAC && systemPreferences.getMediaAccessStatus("screen") !== "granted") send({ view: "setup" }); else actions.setupDone(); },
  testServer: (url) => {
    if (!mustAsk() || !/^https?:$/.test(new URL(url).protocol)) return;
    api.base = String(url).replace(/\/+$/, ""); store.set("testServer", api.base);
    actions.ready();
  },
  disagree: () => card.hide(),
  chooseLanguage: () => send({ view: "language" }),
  setupDone: () => send({ view: canAct() ? "ready" : "control" }),
  controlSettings: () => systemPreferences.isTrustedAccessibilityClient(true),
  controlDone: () => send({ view: "ready" }),
  screenSettings: async () => { await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).catch(() => {}); return shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"); },
  settings: () => { link.close(); drawRing(null); send({ view: "settings" }); },
  /** Waits for a phone, and shows how far that is. */
  phone: () => {
    send({ view: "phone", state: "waiting" });
    return link.open((state) => { if (last.view === "phone") send({ view: "phone", state }); }).catch(() => send({ view: "error", code: "busy" }));
  },
  phoneCode: (code) => link.typed(String(code)),
  phoneForget: async () => { await link.forget(); send({ view: "settings" }); },
  save: ({ size, readAloud, trusted }) => {
    if (size in SIZES) store.set("size", size);
    if (typeof readAloud === "boolean") store.set("readAloud", readAloud);
    if (trusted !== undefined) store.set("trusted", trusted && { name: String(trusted.name).slice(0, 60), phone: String(trusted.phone).replace(/[^+0-9]/g, "").slice(0, 20) });
  },
    reply: (q) => session.reply(String(q).slice(0, 1000)),
  did: () => session.did(),
  yes: () => session.yes(),
  no: () => session.no(),
  retry: () => session.retry(),
  stop: () => { link.close(); drawRing(null); session.stop(); },
  talk: startTalking,
  write: (note) => { fromPhone = false; session.pause(); drawRing(null); send({ view: "typed", note }); },
  callTrusted: () => { const t = store.get("trusted"); if (t?.phone) return shell.openExternal(`tel:${t.phone}`); },
  microphone: async () => (MAC ? systemPreferences.askForMediaAccess("microphone") : true),
  /** What was said becomes words, and the words become a request. */
  heard: async (samples) => {
    send({ view: "working" });
    const mine = last;
    try {
      const said = await api.hear(store.get("lang"), wav(Float32Array.from(samples)).toString("base64"));
      if (last !== mine) return;                     // they pressed stop
      if (said) await session.reply(said); else send({ view: "error", code: "no_speech" });
    } catch (e) { if (last === mine) send({ view: "error", code: e.code === "offline" ? "offline" : "no_speech" }); }
  },
  nothingHeard: () => send({ view: "error", code: "no_speech" }),
};

app.on("second-instance", begin);
app.on("window-all-closed", () => {});
app.on("activate", begin);
app.whenReady().then(async () => {
  const data = app.getPath("userData"), cacheDir = join(data, "words");
  mkdirSync(cacheDir, { recursive: true });
  store = new Store(join(data, "beside.json"));
  api = new Api({ base: built ?? store.get("testServer") ?? FALLBACK, store });
  const bundledWords = app.isPackaged ? join(process.resourcesPath, "strings") : join(here, "../../shared/strings");
  words = new Words({ dir: bundledWords, cacheDir, api });
  session = new Session({ look, think, act, show, watch });

  link = new Link({ store, order, name: () => hostname().replace(/\.(local|lan|home)$/i, "").replace(/-/g, " ").slice(0, 40) });
  link.refresh().catch(() => {});

  // Start in the computer's own language when we have it here, without waiting on the internet.
  const first = [store.get("lang"), ...app.getPreferredSystemLanguages(), "en"].find((l) => { try { return l && words.local(l); } catch { return false; } });
  const icon = join(here, "ui/icon.png");
  if (existsSync(icon)) { tray = new Tray(nativeImage.createFromPath(icon).resize({ width: MAC ? 18 : 32 })); tray.setToolTip("Beside"); tray.on("click", begin); }
  await setLanguage(first);

  electronSession.defaultSession.setPermissionRequestHandler((_w, permission, ok) => ok(permission === "media"));
  // Only the card may ask for anything, and only from this list.
  ipcMain.handle("card", (e, what, data) => {
    if (e.sender !== card.webContents || !Object.hasOwn(actions, what)) throw new Error("not allowed");
    return actions[what](data);
  });
  makeWindows();
  globalShortcut.register(SHORTCUT, begin);
});
