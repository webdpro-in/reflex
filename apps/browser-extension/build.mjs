import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dist = join(here, "dist");
rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, "icons"), { recursive: true });

const common = { bundle: true, platform: "browser", target: "chrome116", legalComments: "none", minify: true };
await build({ ...common, entryPoints: [join(here, "src/content.ts")], outfile: join(dist, "content.js"), format: "iife" });
await build({ ...common, entryPoints: [join(here, "src/background.ts")], outfile: join(dist, "background.js"), format: "esm" });
await build({ ...common, entryPoints: [join(here, "src/popup.ts")], outfile: join(dist, "popup.js"), format: "iife" });

cpSync(join(here, "public"), dist, { recursive: true });
const icons = join(here, "..", "desktop", "build", "icons");
for (const s of [16, 32, 128]) cpSync(join(icons, `icon-${s}.png`), join(dist, "icons", `icon-${s}.png`));
console.log("extension → dist/ (load unpacked in chrome://extensions)");
