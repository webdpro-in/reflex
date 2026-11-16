// Builds the static site into public/: pages, docs (Markdown → HTML), and the preview bundle.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { renderMarkdown } from "./markdown.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "public");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "docs"), { recursive: true });

for (const f of ["index.html", "styles.css", "app.js", "logo.svg", "robots.txt"]) cpSync(join(src, f), join(out, f));
cpSync(join(src, "assets"), join(out, "assets"), { recursive: true });

// apps/reflex-ui is the site's main UI: its landing page is served at / and the authenticated
// control center at /live (cleanUrls serves live.html there). The same UI is bundled into Electron,
// so phone and desktop use the same tested UI and Supabase contract. Docs pages keep the classic styles.
const reflexUi = join(root, "..", "reflex-ui");
if (existsSync(join(reflexUi, "package.json"))) {
  const npmBin = process.platform === "win32" ? "npm.cmd" : "npm";
  execFileSync(npmBin, ["run", "build", "--prefix", reflexUi], { stdio: "inherit", env: process.env });
  cpSync(join(reflexUi, "dist"), out, { recursive: true, filter: (f) => !f.endsWith(".map") });
} else {
  console.log("apps/reflex-ui not here: serving the classic landing page");
}

// The "Try Reflex" preview bundles Reflex's real parser from packages/core. When esbuild is available
// (local dev, CI) it's rebuilt and the committed copy refreshed; hosts that skip `npm install`
// (Vercel with installCommand disabled) use the committed src/preview.js.
// On hosts that only receive apps/website (e.g. `vercel deploy` from this folder) packages/core isn't there:
// use the committed preview.js.
const coreSource = join(root, "..", "..", "packages", "core", "src", "planning", "rules.ts");
try {
  if (!existsSync(coreSource)) throw Object.assign(new Error("packages/core not present"), { code: "NO_CORE" });
  const { build } = await import("esbuild");
  await build({
    entryPoints: [join(src, "preview-entry.ts")],
    outfile: join(src, "preview.js"),
    bundle: true,
    format: "iife",
    platform: "browser",
    target: "es2020",
    minify: true,
    legalComments: "none",
    logLevel: "warning",
  });
} catch (err) {
  if (err?.code !== "ERR_MODULE_NOT_FOUND" && err?.code !== "NO_CORE") throw err;
  console.log(err?.code === "NO_CORE" ? "packages/core not here: using the committed preview.js" : "esbuild not installed: using the committed preview.js");
}
cpSync(join(src, "preview.js"), join(out, "preview.js"));

// Cache busting: CSS/JS are cached by browsers and the CDN, so every page links them with a content
// fingerprint (styles.css?v=1a2b3c…). A new deploy can never pair new HTML with an old stylesheet.
const fingerprint = (f) => createHash("sha256").update(readFileSync(join(out, f))).digest("hex").slice(0, 10);
const VERSIONED = Object.fromEntries(["styles.css", "app.js", "preview.js"].map((f) => [f, `/${f}?v=${fingerprint(f)}`]));
const stamp = (html) => html.replace(/(href|src)="\/(styles\.css|app\.js|preview\.js)"/g, (_m, attr, f) => `${attr}="${VERSIONED[f]}"`);
writeFileSync(join(out, "index.html"), stamp(readFileSync(join(out, "index.html"), "utf8")));

const DOCS = [
  ["getting-started", "Getting Started"],
  ["installation", "Installation"],
  ["permissions", "Permissions"],
  ["privacy", "Privacy"],
  ["platforms", "Supported platforms"],
  ["troubleshooting", "Troubleshooting"],
];
const template = readFileSync(join(src, "doc.html"), "utf8");
for (const [slug, title] of DOCS) {
  const md = readFileSync(join(src, "docs", `${slug}.md`), "utf8");
  const nav = DOCS.map(([s, t]) => `<a href="/docs/${s}"${s === slug ? ' class="active" aria-current="page"' : ""}>${t}</a>`).join("");
  const html = template.replaceAll("{{title}}", title).replace("{{nav}}", nav).replace("{{body}}", renderMarkdown(md));
  writeFileSync(join(out, "docs", `${slug}.html`), stamp(html));
}
const sitemap = ["", "live", ...DOCS.map(([s]) => `docs/${s}`)].map((p) => `<url><loc>https://reflex.waspid.com/${p}</loc></url>`).join("");
writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemap}</urlset>`);
console.log(`website → ${out} (${readdirSync(out).length} files, ${DOCS.length} docs)`);
