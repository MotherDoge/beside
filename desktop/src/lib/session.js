// One request, from the question to "all done": look, choose, act, and look
// again. No Electron in here: everything that touches the computer or the
// network is passed in, so the whole flow can be tested.

const ACTIONS = new Set(["open", "tap", "double", "hold", "type", "keys", "scroll", "wait"]);
/** Something has gone wrong if it takes this many. Don't go on for ever at someone's expense. */
const MOST = 40;

export class Session {
  /**
   * @param d.look    () => screen          a picture of the screen
   * @param d.think   (request, signal) => step
   * @param d.act     (step, screen, signal) => how it went, in a few words, once the screen has settled
   * @param d.watch   (screen, signal) => Promise<void>   resolves when the person has done something
   * @param d.show    (view) => void
   */
  constructor(d) { this.d = d; this.reset(); }

  reset() {
    this.pause();
    this.task = null; this.history = []; this.step = null; this.screen = null; this.alone = 0; this.asking = false; this.doing = null;
  }
  /** The person has started to speak or write: don't move on under their hands. */
  pause() { this.abort?.abort(); this.abort = null; }

  ask(task) { this.reset(); this.task = task; return this.#next(); }

  /** The person says something while a task is under way, or right after it. */
  reply(said) {
    if (!this.task) return this.ask(said);
    this.#record(`they said: ${said}`);
    return this.#next(said);
  }

  yes() {
    if (!this.asking) return;
    this.asking = false; this.alone = 0;
    return this.#run(async (signal) => { await this.#do(this.step, "they said yes, ", signal); await this.#follow(null, signal); });
  }
  no() { if (this.asking) { this.#record("they said no, so it was not done"); return this.#next("No, don't do that."); } }
  did() { this.#record("they say they did it"); return this.#next(); }
  retry() { return this.#next(this.lastSaid); }
  stop() { this.reset(); this.d.show({ view: "rest" }); }

  #record(result) {
    if (this.step) this.history.push(past(this.step, result));
    this.step = null; this.asking = false; this.alone = 0;
  }

  #next(said = null) {
    if (!this.task) return;
    this.lastSaid = said; this.doing = null;
    return this.#run((signal) => this.#follow(said, signal));
  }

  async #run(what) {
    this.abort?.abort();
    const { signal } = (this.abort = new AbortController());
    // Whatever was stopped shows nothing more: whoever stopped it decides what is on show.
    try { await what(signal); }
    catch (e) { if (!signal.aborted) this.d.show({ view: "error", code: e.code ?? "busy" }); }
  }

  async #follow(said, signal) {
    for (;;) {
      this.d.show({ view: "working", doing: this.doing });
      const screen = await this.d.look();
      signal.throwIfAborted();
      this.screen = screen;
      const step = await this.d.think({ task: this.task, history: this.history, screen, ...(said && { said }) }, signal);
      signal.throwIfAborted();
      this.step = step;
      said = this.lastSaid = null;
      if (ACTIONS.has(step.kind)) {
        if (step.careful) { this.asking = true; this.d.show({ view: "confirm", step }); return; }
        if (++this.alone > MOST) throw Object.assign(new Error("stuck"), { code: "stuck" });
        await this.#do(step, "", signal);
      } else if (step.kind === "yours") {
        this.d.show({ view: "yours", step, screen });
        if (++this.alone > MOST) return;
        await this.d.watch(screen, signal);
        signal.throwIfAborted();
        this.history.push(past(step, "the screen changed after this"));
        this.step = null;
      } else { this.d.show({ view: step.kind, step }); return; }
    }
  }

  async #do(step, before, signal) {
    this.doing = step.say;
    this.d.show({ view: "working", doing: step.say });
    let how;
    try { how = await this.d.act(step, this.screen, signal); }
    catch (e) { signal.throwIfAborted(); if (e.code) throw e; how = "it did not work"; }
    signal.throwIfAborted();
    this.history.push(past(step, `${before}${describe(step)}: ${how}`));
    this.step = null;
  }
}

/** The note is all that is left of a screen once it is gone. */
const past = ({ say, note }, result) => ({ say, result, ...(note && { note }) });

/** What was pressed, for the next choice: the words on show say only what it is for. */
function describe(s) {
  const at = s.box ? ` the place ${s.box.x},${s.box.y},${s.box.w},${s.box.h}` : "";
  switch (s.kind) {
    case "open": return `open ${s.open?.what} ${s.open?.value?.slice(0, 80)}`;
    case "type": return `type "${(s.type_text ?? "").slice(0, 60)}" in${at}${s.submit ? " and press Enter" : ""}`;
    case "keys": return `keys ${s.keys}`;
    case "scroll": return `scroll ${s.direction}`;
    default: return `${s.kind}${at}`;
  }
}
