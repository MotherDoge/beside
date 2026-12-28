// Fills shared/strings/ with translations of en.json.
//   node scripts/translate.ts hi ta        these languages, again
//   node scripts/translate.ts              only what is missing, for every bundled language
// After changing an English text, delete that key from the other files and run it.
// Machine translation: have a native speaker read each file before a release.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { claudeApi, claudeCli } from "../server/src/model.ts";
import { STRINGS_DIR, english, translate } from "../server/src/strings.ts";

export const BUNDLED = ("ar bn cs de el es fa fil fr gu he hi hu id it ja kn ko ml mr ms nl pa pl pt ro ru sv sw ta te th tr uk ur vi zh zh-Hant").split(" ");
const file = (l: string) => `${STRINGS_DIR}${l}.json`;
const have = (l: string): Record<string, string> => (existsSync(file(l)) ? JSON.parse(readFileSync(file(l), "utf8")) : {});
const keys = Object.keys(english());
const missing = (l: string) => keys.filter((k) => !have(l)[k]);

const model = process.env.TAPALONG_PROVIDER === "claude-cli" ? claudeCli() : claudeApi();
const asked = process.argv.slice(2);
const queue = asked.length ? asked : BUNDLED.filter((l) => missing(l).length);
let failed = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  for (let l; (l = queue.shift()); ) {
    for (let tries = 0; ; tries++) {
      try { 
        const all = { ...have(l), ...(await translate(model, l, asked.length ? keys : missing(l))) };
        writeFileSync(file(l), JSON.stringify(Object.fromEntries(keys.map((k) => [k, all[k]])), null, 2) + "\n");
        console.log("ok", l);
        break;
       }
      catch (e) { if (tries === 2) { failed++; console.error("FAILED", l, (e as Error).message); break; } }
    }
  }
}));
process.exit(failed ? 1 : 0);
