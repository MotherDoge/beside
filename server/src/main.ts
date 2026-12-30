import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { makeServer } from "./app.ts";
import { sender } from "./runs.ts";
import { openRouterQuick } from "./quick.ts";
import { claudeApi, claudeCli, openRouter, openRouterEars } from "./model.ts";

const dev = process.env.BESIDE_PROVIDER === "claude-cli";
const secret = process.env.BESIDE_SECRET;
if (!secret && !dev) {
  console.error("Set BESIDE_SECRET to a long random value (openssl rand -hex 32). Changing it later signs every phone out.");
  process.exit(1);
}
const routed = process.env.OPENROUTER_API_KEY;
if (!routed && !process.env.ANTHROPIC_API_KEY && !dev) {
  console.error("Set OPENROUTER_API_KEY (from openrouter.ai) or ANTHROPIC_API_KEY (from console.anthropic.com). Without one Beside can't answer anyone.");
  process.exit(1);
}
const num = (k: string) => (process.env[k] ? { value: Number(process.env[k]) } : undefined)?.value;
const port = num("PORT") ?? 8787;
const steps = num("BESIDE_STEPS_PER_DEVICE"), total = num("BESIDE_STEPS_PER_DAY");
const server = makeServer({
  model: dev ? claudeCli() : routed ? openRouter(routed) : claudeApi(),
  ...(routed && { ears: openRouterEars(routed) }),
  ...(routed && process.env.BESIDE_QUICK !== "0" && { quick: openRouterQuick(routed), half: process.env.BESIDE_QUICK === "half" }),
  runs: sender(process.env.BESIDE_POSTHOG_TOKEN, process.env.BESIDE_POSTHOG_HOST),
  viaOpenRouter: !dev && !!routed,
  secret: secret ?? randomBytes(32).toString("hex"),
  cacheDir: process.env.BESIDE_CACHE ?? join(tmpdir(), "beside-strings"),
  trustProxy: process.env.BESIDE_TRUST_PROXY === "1",
  ...(process.env.BESIDE_ADDRESS_HEADER && { addressHeader: process.env.BESIDE_ADDRESS_HEADER }),
  ...(process.env.BESIDE_OWNER && { owner: process.env.BESIDE_OWNER }),
  ...(steps && { stepsPerDevice: steps }), ...(total && { stepsPerDay: total }),
});
server.listen(port, dev ? "127.0.0.1" : undefined, () => console.log(`Beside server on port ${port}${dev ? " (development, claude CLI)" : ""}`));
// A new version is taking over: finish the answers under way, then stop.
process.on("SIGTERM", () => server.close(() => process.exit(0)));
