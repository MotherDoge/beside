import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { makeServer } from "./app.ts";
import { claudeApi, claudeCli } from "./model.ts";

const dev = process.env.TAPALONG_PROVIDER === "claude-cli";
const secret = process.env.TAPALONG_SECRET;
if (!secret && !dev) {
  console.error("Set TAPALONG_SECRET to a long random value (openssl rand -hex 32). Changing it later signs every phone out.");
  process.exit(1);
}
const num = (k: string) => (process.env[k] ? { value: Number(process.env[k]) } : undefined)?.value;
const port = num("PORT") ?? 8787;
const steps = num("TAPALONG_STEPS_PER_DEVICE"), total = num("TAPALONG_STEPS_PER_DAY");
makeServer({
  model: dev ? claudeCli() : claudeApi(),
  secret: secret ?? randomBytes(32).toString("hex"),
  cacheDir: process.env.TAPALONG_CACHE ?? join(tmpdir(), "tapalong-strings"),
  trustProxy: process.env.TAPALONG_TRUST_PROXY === "1",
  ...(steps && { stepsPerDevice: steps }), ...(total && { stepsPerDay: total }),
}).listen(port, dev ? "127.0.0.1" : undefined, () => console.log(`Tapalong server on port ${port}${dev ? " (development, claude CLI)" : ""}`));
