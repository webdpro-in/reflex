// Bundles and runs the benchmark suite (keeps native modules external).
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const out = mkdtempSync(join(here, ".run-"));
try {
  await build({
    entryPoints: [join(here, "suite.ts")],
    outfile: join(out, "suite.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    external: ["node-llama-cpp"],
    logLevel: "warning",
  });
  await import(pathToFileURL(join(out, "suite.mjs")).href);
} finally {
  // give the suite time to finish async work before cleaning up the bundle
  process.on("exit", () => rmSync(out, { recursive: true, force: true }));
}
