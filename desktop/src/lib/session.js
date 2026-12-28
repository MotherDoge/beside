// One request for help, from the question to "all done". No Electron in here:
// everything that touches the computer or the network is passed in, so the
// whole flow can be tested.

/** Steps after which the screen changing means the person has done it. */
const MOVES_ON = new Set(["tap", "scroll", "wait"]);

export class Session {
  /**
   * @param d.look    () => screen          a picture of the screen, or null when it can't be seen
   * @param d.think   (request, signal) => step
   * @param d.show    (view) => void        what the card and the ring should show
   * @param d.watch   (screen, signal) => Promise<void>   resolves when the screen has changed and settled
   */
  constructor(d) { this.d = d; this.reset(); }

  reset() {
    this.abort?.abort();
    this.abort = null; this.task = null; this.history = []; this.step = null; this.screen = null; this.autoLooks = 0;
  }

  async ask(task) {
    this.reset();
    this.task = task;
    await this.#next();
  }

  /** The person says something while a task is under way. */
  async reply(said) {
    if (!this.task) return this.ask(said);
    this.#record(`they said: ${said}`);
    await this.#next({ said });
  }

  did() { this.#record("they say they did it"); return this.#next(); }
  opened(ok) { this.#record(ok ? "they pressed the button and it opened" : "it could not be opened"); return this.#next(); }
  helped() { this.#record("Tapalong did it for them, at their request"); return this.#next(); }
  notFound() { this.#record("they could not find it"); return this.#next({ said: "I can't find it." }); }
  retry() { return this.#next(this.lastExtra); }

  stop() { this.reset(); this.d.show({ view: "home" }); }

  #record(result, person = true) {
    if (this.step) this.history.push({ say: this.step.say, result });
    this.step = null;
    if (person) this.autoLooks = 0;
  }

  async #next(extra = {}) {
    this.abort?.abort();
    const abort = (this.abort = new AbortController());
    const live = () => this.abort === abort && !abort.signal.aborted;
    this.lastExtra = extra;
    this.d.show({ view: "thinking" });
    let step;
    try {
      this.screen = await this.d.look();
      if (!live()) return;
      step = await this.d.think({ task: this.task, history: this.history, screen: this.screen, ...extra }, abort.signal);
    } catch (e) {
      if (live()) this.d.show({ view: "error", code: e.code ?? "busy" });
      return;
    }
    if (!live()) return;
    this.step = step;
    if (step.kind === "done" || step.kind === "answer" || step.kind === "danger") {
      // Finished, but a follow-up question still knows what was being done.
      this.d.show({ view: step.kind, step });
      return;
    }
    this.d.show({ view: "step", step, screen: this.screen });
    // Looking again by itself is a kindness, not something to do forever: a
    // video or a clock on the page must not run up requests all day.
    if (!this.screen || !MOVES_ON.has(step.kind) || step.open || this.autoLooks >= 4) return;
    try { await this.d.watch(this.screen, abort.signal); } catch { return; }
    if (!live()) return;
    this.autoLooks++;
    this.#record("the screen changed after this", false);
    await this.#next();
  }
}
