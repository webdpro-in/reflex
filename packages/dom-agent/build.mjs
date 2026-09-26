import { build } from "esbuild";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
mkdirSync(join(here, "dist"), { recursive: true });

await build({
  entryPoints: [join(here, "src/entry.ts")],
  outfile: join(here, "dist/dom-agent.js"),
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["chrome110"],
  minify: true,
  legalComments: "none",
});
console.log("dom-agent → dist/dom-agent.js");
