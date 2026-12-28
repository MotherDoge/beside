import { app, BrowserWindow, clipboard, desktopCapturer, ipcMain, Menu, nativeImage, screen, session as electronSession, shell, systemPreferences, Tray } from "electron";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Session } from "./lib/session.js";
import { Api } from "./lib/api.js";
import { Store } from "./lib/store.js";
import { Words, languages } from "./lib/words.js";
import { Speech, heard } from "./lib/speech.js";
import { cover, overlaps, settledChange } from "./lib/picture.js";
import { openThing, press, write } from "./lib/act.js";

const here = import.meta.dirname;
const MAC = process.platform === "darwin", WIN = process.platform === "win32";
// A finished app knows its server from package.json (npm run win -- -c.extraMetadata.tapalongServer=https://…).
const built = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).tapalongServer;
const FALLBACK = process.env.TAPALONG_SERVER ?? "http://127.0.0.1:8787";
// A test installer has no server built in, so it asks the person building Tapalong for one.
const mustAsk = () => app.isPackaged && !built && !process.env.TAPALONG_SERVER && !store.get("testServer");
if (process.env.TAPALONG_DATA) app.setPath("userData", process.env.TAPALONG_DATA);
if (!app.requestSingleInstanceLock()) app.quit();

let card, ring, tray, store, api, words, speech, session, text, side = "right", hiddenAway = false, last = { view: "home" };

const SIZES = { normal: 1, large: 1.2, largest: 1.45 };
const zoom = () => SIZES[store.get("size", "normal")] ?? 1;

// ---- windows ----------------------------------------------------------------

const display = () => screen.getDisplayMatching(card.getBounds());

function placeCard(height = card.getBounds().height) {
  const a = display().workArea;
  const w = hiddenAway ? 96 : Math.min(Math.round(420 * zoom()), a.width), h = hiddenAway ? 96 : Math.min(height, a.height - 24);
  card.setBounds({ x: side === "right" ? a.x + a.width - w - 12 : a.x + 12, y: a.y + a.height - h - 12, width: w, height: h });
}

function send(view) { last = view; if (!card.isDestroyed()) card.webContents.send("view", { ...view, ...common() }); }
const common = () => ({ hiddenAway, words: text, lang: store.get("lang"), size: store.get("size", "normal"), readAloud: store.get("readAloud", true), trusted: store.get("trusted"), canAct: canAct() });

function show(view) {
  // A warning must not stay behind the little round button.
  if (view.view === "danger") hiddenAway = false;
  drawRing(view.view === "step" ? view : null);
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
  if (overlaps(card.getBounds(), target, 16)) { side = side === "right" ? "left" : "right"; placeCard(); }
  const d = view.screen.bounds;
  ring.setBounds(d);
  ring.webContents.send("view", { x: target.x - d.x, y: target.y - d.y, w: target.width, h: target.height });
  ring.showInactive();
  ring.moveTop(); card.moveTop();
}

function makeWindows() {
  const web = { preload: join(here, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, backgroundThrottling: false };
  card = new BrowserWindow({ width: 420, height: 620, show: false, frame: false, transparent: true, resizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, title: "Tapalong", webPreferences: web });
  ring = new BrowserWindow({ show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, alwaysOnTop: true, enableLargerThanScreen: true, webPreferences: web });
  ring.setIgnoreMouseEvents(true);
  for (const w of [card, ring]) {
    w.setAlwaysOnTop(true, "screen-saver");
    if (MAC) w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
    w.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    w.webContents.on("will-navigate", (e) => e.preventDefault());
  }
  card.on("close", (e) => { if (!app.quitting) { e.preventDefault(); tuck(true); } });
  card.once("ready-to-show", () => { placeCard(); card.show(); });
  card.loadFile(join(here, "ui/card.html"));
  ring.loadFile(join(here, "ui/ring.html"));
}

function tuck(away) { hiddenAway = away; placeCard(); send(last); }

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
  ring.hide();
  await new Promise((r) => setTimeout(r, 80));         // let the ring leave the picture
  const shot = await grab(1568);
  if (!shot) throw Object.assign(new Error("screen"), { code: "screen" });
  const { width, height } = shot.img.getSize(), data = shot.img.toBitmap(), b = shot.d.bounds, c = card.getBounds();
  const kx = width / b.width, ky = height / b.height;
  cover(data, width, height, { x: (c.x - b.x) * kx, y: (c.y - b.y) * ky, width: c.width * kx, height: c.height * ky });
  const image = nativeImage.createFromBitmap(data, { width, height }).toJPEG(80).toString("base64");
  return { width, height, bounds: b, image, small: await glance() };
}

/** A small picture without Tapalong's own windows, only for noticing that something changed. */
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
  ...rest, lang: store.get("lang"), platform: MAC ? "mac" : "windows",
  screen: s && { width: s.width, height: s.height, image: s.image, elements: [] },
}, signal);

/** One press or one piece of typing, for the step on show, because the person asked. */
async function doStep() {
  const { step, screen: shot } = session;
  if (!step?.box || step.careful || !["tap", "type"].includes(step.kind)) return;
  if (!canAct()) { systemPreferences.isTrustedAccessibilityClient(true); return; }
  const r = onScreen(step.box, shot);
  let at = { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  if (WIN) at = screen.dipToScreenPoint({ x: Math.round(at.x), y: Math.round(at.y) });
  ring.hide();
  try {
    if (step.kind === "type" && step.type_text) await write(at, step.type_text, clipboard); else await press(at);
  } catch (e) {
    console.error("could not press:", e.message);
    drawRing(last);           // the ring is still right; the person can do it themselves
    return;
  }
  await new Promise((res) => setTimeout(res, 1200));
  await session.helped();
}

async function setLanguage(tag) {
  text = await words.get(tag);
  store.set("lang", tag);
  const menu = Menu.buildFromTemplate([
    { label: text.ask_button, click: () => { card.show(); tuck(false); } },
    { label: `${text.close} Tapalong`, click: () => { app.quitting = true; app.quit(); } },
  ]);
  tray?.setContextMenu(menu);
}

const actions = {
  ready: () => send(mustAsk() ? { view: "testServer", server: FALLBACK } : store.get("consent") ? last : { view: "language" }),
  height: (h) => { if (!hiddenAway && Number.isFinite(h)) placeCard(Math.ceil(h)); },
  languages: () => languages(words.bundled(), store.get("lang")),
  language: async (code) => {
    // Keep the person's own region (hi-IN) when they pick the language it belongs to.
    const own = app.getPreferredSystemLanguages().find((l) => { try { return new Intl.Locale(l).language === new Intl.Locale(code).language && !code.includes("-"); } catch { return false; } });
    await setLanguage(own ?? code);
    send({ view: store.get("consent") ? "settings" : "privacy" });
  },
  consent: () => { store.set("consent", new Date().toISOString()); if (MAC && systemPreferences.getMediaAccessStatus("screen") !== "granted") send({ view: "setup" }); else send({ view: "ready" }); },
  testServer: (url) => {
    if (!mustAsk() || !/^https?:$/.test(new URL(url).protocol)) return;
    api.base = String(url).replace(/\/+$/, ""); store.set("testServer", api.base);
    actions.ready();
  },
  chooseLanguage: () => send({ view: "language" }),
  setupDone: () => send({ view: "ready" }),
  screenSettings: async () => { await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 1, height: 1 } }).catch(() => {}); return shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture"); },
  home: () => session.stop(),
  settings: () => { drawRing(null); send({ view: "settings" }); },
  save: ({ size, readAloud, trusted }) => {
    if (size in SIZES) store.set("size", size);
    if (typeof readAloud === "boolean") store.set("readAloud", readAloud);
    if (trusted !== undefined) store.set("trusted", trusted && { name: String(trusted.name).slice(0, 60), phone: String(trusted.phone).replace(/[^+0-9]/g, "").slice(0, 20) });
    placeCard();
  },
  ask: (q) => session.ask(String(q).slice(0, 1000)),
  reply: (q) => session.reply(String(q).slice(0, 1000)),
  did: () => session.did(),
  notFound: () => { side = side === "right" ? "left" : "right"; placeCard(); return session.notFound(); },
  retry: () => session.retry(),
  stop: () => session.stop(),
  doIt: doStep,
  open: async () => {
    const o = session.step?.open;
    if (!o) return;
    const ok = await openThing(o, { openExternal: (u) => shell.openExternal(u) }).then(() => true, () => false);
    await new Promise((r) => setTimeout(r, ok ? 2500 : 0));
    await session.opened(ok);
  },
  callTrusted: () => { const t = store.get("trusted"); if (t?.phone) return shell.openExternal(`tel:${t.phone}`); },
  hide: () => tuck(true),
  unhide: () => tuck(false),
  microphone: async () => (MAC ? systemPreferences.askForMediaAccess("microphone") : true),
  prepareVoice: () => speech.prepare((p) => card.webContents.send("view", p)),
  voiceReady: () => speech.ready(),
  listen: async (samples) => {
    const s = Float32Array.from(samples);
    return heard(s) ? speech.listen(store.get("lang"), s) : "";
  },
};

app.on("second-instance", () => { card.show(); tuck(false); });
app.on("window-all-closed", () => {});
app.on("activate", () => { card.show(); tuck(false); });
app.whenReady().then(async () => {
  const data = app.getPath("userData"), cacheDir = join(data, "words");
  mkdirSync(cacheDir, { recursive: true });
  store = new Store(join(data, "tapalong.json"));
  api = new Api({ base: built ?? store.get("testServer") ?? FALLBACK, store });
  const bundledWords = app.isPackaged ? join(process.resourcesPath, "strings") : join(here, "../../shared/strings");
  words = new Words({ dir: bundledWords, cacheDir, api });
  speech = new Speech(process.env.TAPALONG_SPEECH_DIR ?? join(data, "speech"));
  session = new Session({ look, think, show, watch });

  // Start in the computer's own language when we have it here, without waiting on the internet.
  const first = [store.get("lang"), ...app.getPreferredSystemLanguages(), "en"].find((l) => { try { return l && words.local(l); } catch { return false; } });
  const icon = join(here, "ui/icon.png");
  if (existsSync(icon)) { tray = new Tray(nativeImage.createFromPath(icon).resize({ width: MAC ? 18 : 32 })); tray.setToolTip("Tapalong"); tray.on("click", () => { card.show(); tuck(false); }); }
  await setLanguage(first);

  electronSession.defaultSession.setPermissionRequestHandler((_w, permission, ok) => ok(permission === "media"));
  // Only the card may ask for anything, and only from this list.
  ipcMain.handle("card", (e, what, data) => {
    if (e.sender !== card.webContents || !Object.hasOwn(actions, what)) throw new Error("not allowed");
    return actions[what](data);
  });
  makeWindows();
});
