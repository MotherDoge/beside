import { Recorder } from "./recorder.js";
import { speak, hush } from "./speak.js";

const { send, on } = window.beside;
const root = document.documentElement, card = document.getElementById("card");
let t = {}, v = {}, spoken = "", recorder = null, leaving = 0;

// ---- small helpers ------------------------------------------------------------
const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, x] of Object.entries(props)) {
    if (x === undefined || x === false || x === null) continue;
    if (k.startsWith("on")) e.addEventListener(k.slice(2), x); else if (k in e && k !== "list") e[k] = x; else e.setAttribute(k, x);
  }
  e.append(...kids.flat().filter((k) => k !== null && k !== undefined && k !== false));
  return e;
};
const act = (label, onclick, more = {}) => h("button", { type: "button", className: "act", onclick, ...more }, ...[label].flat());
const touch = (label, onclick, more = {}) => act(label, onclick, { ...more, className: `touch ${more.className ?? ""}` });
const fill = (s, name) => s.replace("{name}", name);
const svg = (d, size = 44) => { const w = h("span", { ariaHidden: "true" }); w.innerHTML = `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`; return w; };
const MIC = '<rect x="9" y="2.5" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21.5"/>';
const RTL = /^(ar|he|fa|ur|ps|sd|ug|yi|dv|ckb)\b/;

/** A page of first start or settings. */
function page(title, ...body) {
  return [
    h("div", { className: "top" }, h("strong", {}, title ?? "Beside"),
      ["settings", "ready", "phone"].includes(v.view) && h("button", { onclick: () => send("stop") }, t.close)),
    h("div", { className: "in" }, ...body),
  ];
}

// ---- the small button, and the words next to it -----------------------------------
const STOP = '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>';
const PRESS = { listening: () => finish(), working: () => send("stop") };
function button() {
  const label = v.view === "working" ? t.stop : v.view === "listening" ? t.finished_talking : t.bubble_label;
  const b = h("button", { id: "bubble", type: "button", className: v.view, ariaLabel: label, title: label }, v.view === "working" && h("strong", {}, t.stop), svg(v.view === "working" ? STOP : MIC, v.view === "working" ? 24 : 27));
  // It can be dragged to another place. A shaky press still counts as a press.
  let from = null;
  b.onpointerdown = (e) => { from = [e.screenX, e.screenY]; b.setPointerCapture(e.pointerId); };
  b.onpointerup = (e) => {
    if (!from) return;
    const far = Math.hypot(e.screenX - from[0], e.screenY - from[1]);
    from = null;
    if (far > 24) send("moved"); else (PRESS[v.view] ?? talk)();
  };
  b.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); (PRESS[v.view] ?? talk)(); } };
  return b;
}
const key = (label, onclick, main) => h("button", { type: "button", className: main ? "key main" : "key", onclick }, label);
/** The words, the buttons under them, and the small button at the edge. */
const beside = (kind, words, ...keys) => [h("div", { className: "beside" },
  h("div", { className: `panel ${kind}` }, ...[words].flat(), keys.some(Boolean) && h("div", { className: "keys" }, ...keys)), button())];

// ---- asking -------------------------------------------------------------------
const talk = () => { hush(); return send("talk"); };
async function listen() {
  if (!(await send("microphone").catch(() => false))) return send("write", t.err_mic);
  if (v.view !== "listening") return;
  const mine = (recorder = new Recorder((l) => document.getElementById("bubble")?.style.setProperty("--level", l), () => { if (recorder === mine) finish(); }));
  try { await mine.start(); } catch { if (recorder === mine) { recorder = null; send("write", t.err_mic); } }
}
function finish() {
  const r = recorder;
  if (!r) return;
  recorder = null;
  const samples = r.stop();
  return send(...(r.ear.spoken ? ["heard", samples] : ["nothingHeard"]));
}

// ---- one function per screen --------------------------------------------------
const views = {
  // Picking a language is the answer; there is nothing else to press.
  language: () => {
    const list = h("div", { className: "list" }), now = new Intl.Locale(v.lang).language;
    const find = h("input", { type: "text", placeholder: t.find_language, ariaLabel: t.find_language, oninput: () => fillList() });
    let all = [];
    const pick = async (l, b) => {
      for (const x of card.querySelectorAll("button")) x.disabled = true;
      if (!l.bundled) b.append(h("small", {}, t.language_getting));
      try { await send("language", l.code); }
      catch { fillList(); for (const x of card.querySelectorAll("button")) x.disabled = false; list.prepend(h("p", { role: "alert" }, t.err_language)); report(); }
    };
    const fillList = () => {
      const q = find.value.trim().toLocaleLowerCase();
      list.replaceChildren(...all.filter((l) => l.code !== now && (!q || l.own.toLocaleLowerCase().includes(q) || l.name.toLocaleLowerCase().includes(q) || l.code === q))
        .map((l) => act([l.own, l.name !== l.own && h("small", { lang: v.lang }, l.name)].filter(Boolean), (e) => pick(l, e.currentTarget), { lang: l.code })));
    };
    const mine = h("div");
    send("languages").then((l) => {
      all = l;
      const m = l.find((x) => x.code === now);
      if (m) mine.replaceWith(touch(m.own, (e) => pick(m, e.currentTarget)));
      fillList(); report();
    });
    return page(null, h("h1", {}, t.language), mine, find, list);
  },
  // Only in test installers, for the person building Beside. Finished ones know their server.
  testServer: () => {
    const box = h("input", { type: "text", value: v.server, ariaLabel: "Server address", spellcheck: false });
    return page("Test build", h("p", {}, "The address of the Beside server to use. People who install the finished app never see this page."), box,
      touch("Use this server", () => send("testServer", box.value.trim()).catch(() => box.focus())));
  },
  privacy: () => page(null, h("h1", {}, t.privacy_title), h("p", { className: "pre" }, t.privacy_do), touch(t.agree, () => send("consent")), act(t.disagree, () => send("disagree"))),
  setup: () => page(null, h("h1", {}, t.setup_see_title), h("p", {}, t.setup_see_computer), touch(t.take_me_there, () => send("screenSettings")), act(t.skip, () => send("setupDone"))),
  control: () => page(null, h("h1", {}, t.setup_control_title), h("p", {}, t.setup_control_body), touch(t.take_me_there, () => send("controlSettings")), act(t.skip, () => send("controlDone"))),
  ready: () => page(null, h("h1", {}, t.ready_title), h("p", {}, t.ready_body), h("p", { className: "quotes" }, ...[t.example_1, t.example_2, t.example_3].map((x) => h("span", {}, `“${x}”`))), touch(t.close, () => send("stop"))),

  rest: () => [h("div", { className: "beside" }, button())],
  listening: () => beside("", h("strong", {}, t.listening), key(t.type_instead, () => send("write")), key(t.close, () => send("stop"))),
  working: () => beside("dark", h("span", { role: "status" }, v.doing ?? t.thinking)),
  confirm: () => beside("ink", h("strong", {}, v.step.say), key(t.yes, () => send("yes"), true), key(t.no, () => send("no"))),
  ask: () => beside("", h("span", {}, v.step.say), key(t.reply, talk, true), key(t.type_instead, () => send("write")), key(t.stop, () => send("stop"))),
  yours: () => beside("ink", h("span", {}, v.step.say), key(t.next, () => send("did")), key(t.stop, () => send("stop"))),
  answer: () => beside("", h("span", {}, v.step.say), key(t.close, () => send("stop"))),
  done: () => beside("", h("span", {}, v.step.say), key(t.close, () => send("stop"))),
  danger: () => beside("red", [h("strong", {}, t.danger_title), h("span", {}, v.step.say), v.trusted?.name && v.trusted.phone && h("span", {}, v.trusted.phone)],
    v.trusted?.name && v.trusted.phone && key(fill(t.call_name, v.trusted.name), () => send("callTrusted"), true), key(t.close, () => send("stop"))),
  error: () => {
    const code = ["offline", "busy", "limit", "declined", "screen", "no_speech", "stuck"].includes(v.code) ? v.code : "busy";
    if (v.code === "control") return beside("", h("span", {}, t.setup_control_body), key(t.take_me_there, () => send("controlSettings"), true), key(t.try_again, () => send("retry")), key(t.close, () => send("stop")));
    return beside("", h("span", { role: "alert" }, t[`err_${code}`]),
      !["limit", "declined", "stuck"].includes(code) && key(t.try_again, code === "no_speech" ? talk : () => send("retry"), true),
      code === "screen" && key(t.open_settings, () => send("screenSettings")), key(t.close, () => send("stop")));
  },
  typed: () => {
    const box = h("textarea", { placeholder: t.type_hint, ariaLabel: t.type_hint, maxLength: 1000,
      onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } } });
    const go = () => { const q = box.value.trim(); if (q) send("reply", q); else box.focus(); };
    setTimeout(() => box.focus());
    return beside("wide", [v.note && h("span", { role: "alert" }, v.note), box], key(t.send_question, go, true), key(t.close, () => send("stop")));
  },
  // The phone shows six digits, and the person types them here.
  phone: () => {
    if (v.state === "ready") return page(t.phone_connect, h("p", { role: "status" }, fill(t.phone_ready, v.phone)), touch(t.close, () => send("stop")));
    if (v.state !== "code") return page(t.phone_connect, ["wrong", "closed"].includes(v.state) && h("p", { role: "alert" }, t[v.state === "wrong" ? "phone_wrong" : "phone_closed"]),
      v.state !== "closed" && h("p", { className: "pre" }, fill(t.phone_steps, t.computer_title)), v.state === "closed" && touch(t.try_again, () => send("phone")));
    const box = h("input", { type: "text", inputMode: "numeric", className: "code", maxLength: 9, autocomplete: "off", ariaLabel: t.phone_code, onkeydown: (e) => { if (e.key === "Enter") go(); } });
    const go = () => { if (box.value.trim()) send("phoneCode", box.value); else box.focus(); };
    setTimeout(() => box.focus());
    return page(t.phone_connect, h("p", {}, t.phone_code), box, touch(t.phone_check, go));
  },
  settings: () => {
    const size = v.size;
    const sizes = [["normal", t.text_normal], ["large", t.text_large], ["largest", t.text_largest]];
    const name = h("input", { type: "text", value: v.trusted?.name ?? "", autocomplete: "off" }), phone = h("input", { type: "tel", value: v.trusted?.phone ?? "", autocomplete: "off" });
    const save = (more) => send("save", { trusted: who(), ...more });
    const who = () => { const x = { name: name.value.trim(), phone: phone.value.trim() }; return x.name || x.phone ? x : null; };
    // One without the other is kept, but Beside can only call with both.
    const half = h("p", { role: "alert" });
    const done = async () => { await save(); const w = who(); if (!w || (w.name && w.phone)) return send("stop"); half.textContent = t.trusted_both; report(); (w.name ? phone : name).focus(); };
    return page(t.settings,
      act(t.language, async () => { await save(); send("chooseLanguage"); }),
      h("fieldset", { className: "choice" }, h("legend", {}, t.text_size), sizes.map(([k, l]) => act(l, async () => { await save({ size: k }); send("settings"); }, { ariaPressed: String(size === k) }))),
      act(`${v.readAloud ? "☑" : "☐"} ${t.read_aloud}`, async () => { await save({ readAloud: !v.readAloud }); send("settings"); }, { ariaPressed: String(v.readAloud), ariaLabel: t.read_aloud }),
      act(v.phone ? fill(t.computer_forget, v.phone) : t.phone_connect, async () => { await save(); send(v.phone ? "phoneForget" : "phone"); }),
      h("div", {}, h("h1", {}, t.trusted_title), h("p", { className: "quiet" }, t.trusted_body)),
      h("label", {}, t.trusted_name, name), h("label", {}, t.trusted_phone, phone), half,
      touch(t.save, done));
  },
};

// ---- drawing ------------------------------------------------------------------
on((x) => { recorder?.stop(); recorder = null; render(x); });
function render(x) {
  v = x; t = x.words ?? t;
  clearTimeout(leaving);
  root.lang = x.lang ?? "en"; root.dir = RTL.test(x.lang ?? "") ? "rtl" : "ltr";
  root.dataset.size = x.size ?? "normal";
  const nodes = views[x.view]();
  root.className = nodes.length > 1 ? "page" : x.left ? "left" : "";
  card.replaceChildren(...nodes);
  card.scrollTop = 0;
  report();
  const say = x.step?.say;
  if (["working", "listening", "rest", "typed"].includes(x.view)) { hush(); spoken = ""; }
  else if (say && x.readAloud && spoken !== say) { spoken = say; speak(x.view === "danger" ? `${t.danger_title} ${say}` : say, x.lang); }
  if (x.view === "listening") listen();
  // "Done" goes away by itself, when there has been time to read it.
  if (x.view === "done") leaving = setTimeout(() => send("stop"), 5000 + say.length * 90);
}
// The window is exactly as big as what is in it.
const report = () => requestAnimationFrame(() => {
  const r = (root.className === "page" ? card : card.firstElementChild)?.getBoundingClientRect();
  if (r) send("size", root.className === "page" ? { width: 26 * 16 * (parseFloat(getComputedStyle(root).fontSize) / 20), height: card.scrollHeight + 6 } : { width: r.width, height: r.height });
});
document.fonts.ready.then(report);
addEventListener("keydown", (e) => { if (e.key === "Escape" && root.className !== "page") send("stop"); });
send("ready");
