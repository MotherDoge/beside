import { Recorder } from "./recorder.js";
import { speak, hush } from "./speak.js";

const { send, on } = window.tapalong;
const root = document.documentElement, card = document.getElementById("card");
let t = {}, v = {}, spoken = "", recorder = null, asked = "";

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

function screen(title, ...body) {
  return [
    h("div", { className: "top" }, h("strong", {}, title ?? "Tapalong"),
      v.view === "home" && h("button", { onclick: () => send("settings") }, t.settings),
      ["home", "step", "ready"].includes(v.view) && h("button", { onclick: () => { hush(); send("hide"); } }, t.close)),
    h("div", { className: "in" }, ...body),
  ];
}

// ---- asking -------------------------------------------------------------------
let submit = (q) => send("ask", q);
function ask(kind) { submit = (q) => { asked = q; send(kind, q); }; }

async function talk() {
  hush();
  const allowed = await send("microphone").catch(() => false);
  if (!allowed) return typed(t.err_mic);
  if (!(await send("voiceReady"))) {
    const bar = h("progress", { max: 1, value: 0, ariaLabel: t.voice_getting });
    draw(screen(null, h("p", { className: "say" }, t.voice_getting), bar, act(t.type_instead, () => typed())));
    progress = (p) => { bar.value = p; };
    try { await send("prepareVoice"); } catch { return bar.isConnected && typed(t.err_offline); }
    if (!bar.isConnected) return;      // they chose to write instead
  }
  recorder = new Recorder((level) => ring.style.setProperty("--level", level));
  const ring = h("div", { className: "pulse hear" });
  try { await recorder.start(); } catch { recorder = null; return typed(t.err_mic); }
  draw(screen(null, h("h1", {}, t.listening), h("p", { className: "quiet" }, t.listening_hint), ring,
    touch(t.finished_talking, finish), act(t.type_instead, () => { recorder?.stop(); recorder = null; typed(); })), true);
  recorder.full = finish;
}
async function finish() {
  const r = recorder;
  if (!r) return;
  recorder = null;
  const samples = r.stop();
  draw(screen(null, h("div", { className: "pulse" })));
  const said = await send("listen", samples).catch(() => "");
  if (said) submit(said);
  else draw(screen(null, h("p", { className: "say", role: "alert" }, t.err_no_speech), touch(t.ask_button, talk, { className: "big" }), act(t.type_instead, () => typed()), act(t.back, () => render(v))), true);
}
function typed(note) {
  const box = h("textarea", { placeholder: t.type_hint, ariaLabel: t.type_hint, maxLength: 1000,
    onkeydown: (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); go(); } } });
  const go = () => { const q = box.value.trim(); if (q) submit(q); else box.focus(); };
  draw(screen(null, note && h("p", { className: "say", role: "alert" }, note), box, touch(t.send_question, go), act(t.back, () => render(v))));
  box.focus();
}
const askButton = (label = t.ask_button) => touch([svg(MIC), h("span", {}, label)], talk, { className: "big" });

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
    return screen(null, h("h1", {}, t.language), mine, find, list);
  },
  // Only in test installers, for the person building Tapalong. Finished ones know their server.
  testServer: () => {
    const box = h("input", { type: "text", value: v.server, ariaLabel: "Server address", spellcheck: false });
    return screen("Test build", h("p", {}, "The address of the Tapalong server to use. People who install the finished app never see this page."), box,
      touch("Use this server", () => send("testServer", box.value.trim()).catch(() => box.focus())));
  },
  privacy: () => screen(null, h("h1", {}, t.privacy_title), h("p", { className: "pre" }, t.privacy_body), touch(t.agree, () => send("consent")), act(t.disagree, () => send("hide"))),
  setup: () => screen(null, h("h1", {}, t.setup_see_title), h("p", {}, t.setup_see_computer), touch(t.take_me_there, () => send("screenSettings")), act(t.skip, () => send("setupDone"))),
  ready: () => screen(null, h("h1", {}, t.ready_title), h("p", {}, t.ready_body), touch(t.close, () => { send("home"); send("hide"); }), act(t.ask_button, () => send("home"))),
  home: () => {
    ask("ask");
    return screen(null, h("h1", {}, t.home_title), askButton(), act(t.type_instead, () => typed()),
      h("div", { className: "row" }, [t.example_1, t.example_2, t.example_3].map((e) => act(`“${e}”`, () => submit(e)))));
  },
  thinking: () => screen(null, asked && h("p", { className: "quote" }, asked), h("div", { className: "pulse" }), h("p", { className: "say", role: "status" }, t.thinking), act(t.stop, () => send("stop"), { className: "act stop" })),
  step: () => {
    const s = v.step;
    ask("reply");
    const say = h("p", { className: "say" }, s.say);
    const body = [s.careful ? h("div", { className: "careful" }, h("h1", {}, t.careful_title), say) : say];
    if (s.type_text) body.push(h("div", {}, h("p", { className: "quiet" }, t.write_this), h("p", { className: "write" }, s.type_text)));
    if (s.open) body.push(touch(s.open.what === "settings" ? t.open_settings : s.open.what === "dial" ? fill(t.call_name, s.open.value) : fill(t.open_name, s.open.what === "web" ? new URL(s.open.value).hostname : s.open.value), () => send("open")));
    if (s.kind === "ask") body.push(askButton(t.reply), act(t.type_instead, () => typed()));
    else if (!s.open) body.push(act(t.next, () => send("did")));
    const mayDo = s.box && !s.careful && (s.kind === "tap" || (s.kind === "type" && s.type_text));
    if (mayDo) body.push(act(t.do_it, () => send("doIt")));
    body.push(h("div", { className: "two" }, act(t.say_again, () => speak(s.say, v.lang)), s.kind !== "ask" && act(t.not_there, () => send("notFound")),
      s.kind !== "ask" && act(t.ask_question, talk), act(t.stop, () => { hush(); send("stop"); }, { className: "act stop" })));
    return screen(null, ...body);
  },
  answer: () => { ask("reply"); return screen(null, h("p", { className: "say" }, v.step.say), askButton(t.something_else), h("div", { className: "two" }, act(t.say_again, () => speak(v.step.say, v.lang)), act(t.close, () => { hush(); send("home"); send("hide"); }))); },
  done: () => { ask("ask"); return screen(null, h("h1", {}, t.done_title), h("p", { className: "say" }, v.step.say), act(t.something_else, () => send("home")), act(t.close, () => { hush(); send("home"); send("hide"); })); },
  danger: () => {
    ask("reply");
    return screen(null, h("h1", {}, t.danger_title), h("p", { className: "say" }, v.step.say),
      v.trusted?.phone && touch(fill(t.call_name, v.trusted.name), () => send("callTrusted")),
      v.trusted?.phone && h("p", { className: "write" }, v.trusted.phone),
      h("div", { className: "two" }, act(t.say_again, () => speak(v.step.say, v.lang)), act(t.ask_question, talk)), act(t.something_else, () => send("home")));
  },
  error: () => {
    const code = ["offline", "busy", "limit", "declined", "screen"].includes(v.code) ? v.code : "busy";
    return screen(null, h("p", { className: "say", role: "alert" }, t[`err_${code}`]), code !== "limit" && touch(t.try_again, () => send("retry")), code === "screen" && act(t.open_settings, () => send("screenSettings")), act(t.stop, () => send("stop")));
  },
  settings: () => {
    const size = v.size;
    const sizes = [["normal", t.text_normal], ["large", t.text_large], ["largest", t.text_largest]];
    const name = h("input", { type: "text", value: v.trusted?.name ?? "", autocomplete: "off" }), phone = h("input", { type: "tel", value: v.trusted?.phone ?? "", autocomplete: "off" });
    const save = (more) => send("save", { trusted: name.value.trim() && phone.value.trim() ? { name: name.value.trim(), phone: phone.value.trim() } : null, ...more });
    return screen(t.settings,
      act(t.language, async () => { await save(); send("chooseLanguage"); }),
      h("fieldset", { className: "choice" }, h("legend", {}, t.text_size), sizes.map(([k, l]) => act(l, async () => { await save({ size: k }); send("settings"); }, { ariaPressed: String(size === k) }))),
      act(`${v.readAloud ? "☑" : "☐"} ${t.read_aloud}`, async () => { await save({ readAloud: !v.readAloud }); send("settings"); }, { ariaPressed: String(v.readAloud), className: "act" }),
      h("div", {}, h("h1", {}, t.trusted_title), h("p", { className: "quiet" }, t.trusted_body)),
      h("label", {}, t.trusted_name, name), h("label", {}, t.trusted_phone, phone),
      touch(t.save, async () => { await save(); send("home"); }));
  },
};

// ---- drawing ------------------------------------------------------------------
let progress = () => {};
on((x) => {
  if (typeof x === "number") return progress(x);
  recorder?.stop(); recorder = null;
  render(x);
});
function render(x) {
  v = x; t = x.words ?? t;
  root.lang = x.lang ?? "en"; root.dir = RTL.test(x.lang ?? "") ? "rtl" : "ltr";
  root.dataset.size = x.size ?? "normal";
  root.className = x.hiddenAway ? "bubble" : x.view === "danger" ? "danger" : "";
  if (x.hiddenAway) return draw([h("button", { ariaLabel: t.bubble_label, title: t.ask_button, onclick: () => send("unhide") }, svg(MIC, 40))]);
  draw(views[x.view]());
  const say = x.step?.say;
  if (x.view === "thinking" || x.view === "home") { hush(); spoken = ""; }
  else if (say && x.readAloud && spoken !== say) { spoken = say; speak(x.view === "danger" ? `${t.danger_title} ${say}` : say, x.lang); }
}
function draw(nodes, focusFirst = false) {
  card.replaceChildren(...nodes.filter(Boolean));
  card.scrollTop = 0;
  if (focusFirst) card.querySelector(".touch")?.focus({ focusVisible: false });
  report();
}
// The window is exactly as tall as what is in it.
const report = () => requestAnimationFrame(() => { if (!v.hiddenAway) send("height", card.scrollHeight + 6); });
document.fonts.ready.then(report);
addEventListener("keydown", (e) => { if (e.key === "Escape") { hush(); if (v.view === "step" || v.view === "thinking") send("stop"); } });
send("ready");
