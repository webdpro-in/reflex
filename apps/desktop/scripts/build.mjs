// Builds the Reflex desktop app: main (ESM), preload (CJS), renderers, static assets.
import { build } from "esbuild";
import { copyFileSync, cpSync, existsSync, mkdirSync, rmSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const repo = join(root, "..", "..");
const dist = join(root, "dist");
const watch = process.argv.includes("--watch");

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// The same responsive control center ships as the mobile PWA and as a sandboxed
// Electron renderer. Vite's relative asset base keeps the packaged file:// build valid.
// Run npm through Node itself: Windows refuses to spawn npm.cmd without a shell.
const npmArgs = ["run", "build", "--prefix", join(repo, "apps", "reflex-ui")];
if (process.env.npm_execpath?.endsWith(".js")) execFileSync(process.execPath, [process.env.npm_execpath, ...npmArgs], { stdio: "inherit", env: process.env });
else execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", npmArgs, { stdio: "inherit", env: process.env, shell: process.platform === "win32" });

// Shared DOM agent bundle (injected into pages in an isolated world).
execFileSync(process.execPath, [join(repo, "packages", "dom-agent", "build.mjs")], { stdio: "inherit" });
if (!existsSync(join(root, "build", "icons", "tray-idleTemplate.png"))) execFileSync(process.execPath, [join(here, "icons.mjs")], { stdio: "inherit" });

const common = { bundle: true, sourcemap: "linked", logLevel: "warning", legalComments: "none" };

await build({
  ...common,
  entryPoints: [join(root, "src/main/index.ts")],
  outfile: join(dist, "main/index.js"),
  platform: "node",
  format: "esm",
  target: "node22",
  // Native / heavy modules stay external and load from node_modules at runtime.
  external: ["electron", "node-llama-cpp", "electron-updater", "bufferutil", "utf-8-validate"],
  banner: { js: "import { createRequire as __reflexCreateRequire } from 'node:module'; const require = __reflexCreateRequire(import.meta.url);" },
});

await build({
  ...common,
  entryPoints: [join(root, "src/preload/preload.ts")],
  outfile: join(dist, "preload/preload.cjs"),
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron"],
});

const renderers = ["overlay", "hud", "taskbar", "settings", "onboarding", "voice", "presence"];
for (const name of renderers) {
  const outdir = join(dist, "renderer", name);
  mkdirSync(outdir, { recursive: true });
  await build({
    ...common,
    entryPoints: [join(root, `src/renderer/${name}/${name}.ts`)],
    outfile: join(outdir, `${name}.js`),
    platform: "browser",
    format: name === "voice" ? "esm" : "iife",
    target: "chrome130",
    ...(name === "voice" ? { mainFields: ["browser", "module", "main"], conditions: ["browser", "import"], define: { "process.env.NODE_ENV": '"production"' } } : {}),
  });
  for (const f of readdirSync(join(root, "src/renderer", name))) {
    if (/\.(html|css)$/.test(f) || f === "worklet.js") cpSync(join(root, "src/renderer", name, f), join(outdir, f));
  }
}
// Only the control center ships in the app: leave out the landing page and its large media.
const landingOnly = /(\.mp4|\.map|land\.png|meadow\.png|sky\.jpg|[\\/]landing-[^\\/]+|[\\/]index\.html)$/;
cpSync(join(repo, "apps", "reflex-ui", "dist"), join(dist, "renderer", "control-center"), { recursive: true, filter: (f) => !landingOnly.test(f) });
copyFileSync(join(dist, "renderer", "control-center", "live.html"), join(dist, "renderer", "control-center", "index.html"));
for (const f of ["base.css", "command.css"]) cpSync(join(root, "src/renderer/shared", f), join(dist, "renderer/shared", f));

// On-device speech recognition runtime (no CDN at runtime).
const ortDir = join(repo, "node_modules", "onnxruntime-web", "dist");
const ortOut = join(dist, "renderer", "voice", "ort");
mkdirSync(ortOut, { recursive: true });
for (const f of ["ort-wasm-simd-threaded.asyncify.mjs", "ort-wasm-simd-threaded.asyncify.wasm", "ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.wasm"]) {
  if (existsSync(join(ortDir, f))) cpSync(join(ortDir, f), join(ortOut, f));
}

// Static assets.
cpSync(join(root, "practice-desk"), join(dist, "practice-desk"), { recursive: true });
mkdirSync(join(dist, "resources", "icons"), { recursive: true });
cpSync(join(repo, "packages", "dom-agent", "dist", "dom-agent.js"), join(dist, "resources", "dom-agent.js"));
cpSync(join(root, "build", "icons"), join(dist, "resources", "icons"), { recursive: true });

console.log(`desktop → ${dist}${watch ? " (watch not supported; rerun)" : ""}`);
