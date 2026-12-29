/** Errors carry a code the card can explain: offline, busy, limit, declined. */
export class ApiError extends Error { constructor(code) { super(code); this.code = code; } }

export class Api {
  constructor({ base, store, fetch: f = fetch }) { this.base = base; this.store = store; this.fetch = f; }

  async #send(path, options, signal) {
    const timeout = AbortSignal.timeout(100_000);
    let r;
    try { r = await this.fetch(this.base + path, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout }); }
    catch (e) { if (signal?.aborted) throw e; throw new ApiError("offline"); }
    const body = await r.json().catch(() => ({}));
    if (r.ok) return body;
    throw new ApiError(["limit", "declined", "device"].includes(body.error) ? body.error : "busy");
  }

  async #withDevice(path, options, signal) {
    for (let again = true; ; again = false) {
      let token = this.store.get("token");
      if (!token) this.store.set("token", (token = (await this.#send("/v1/device", { method: "POST" }, signal)).token));
      try { return await this.#send(path, { ...options, headers: { authorization: `Bearer ${token}` } }, signal); }
      catch (e) {
        if (e.code !== "device") throw e;
        this.store.set("token", null);          // the server no longer knows us: ask for a new one, once
        if (!again) throw new ApiError("busy");
      }
    }
  }

  step(request, signal) { return this.#withDevice("/v1/step", { method: "POST", body: JSON.stringify(request) }, signal); }
  /** The words in a recording (WAV, base64), or "" when there were none. */
  async hear(lang, wav) { return String((await this.#withDevice("/v1/hear", { method: "POST", body: JSON.stringify({ lang, wav }) })).text ?? "").trim(); }
  strings(lang) { return this.#withDevice(`/v1/strings?lang=${encodeURIComponent(lang)}`, {}); }
}
