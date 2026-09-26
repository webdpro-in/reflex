// Builds the static site into public/: pages, docs (Markdown → HTML), and the preview bundle.
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderMarkdown } from "./markdown.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const out = join(root, "public");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "docs"), { recursive: true });

for (const f of ["index.html", "styles.css", "app.js", "logo.svg", "robots.txt"]) cpSync(join(src, f), join(out, f));
cpSync(join(src, "assets"), join(out, "assets"), { recursive: true });

// The "Try Reflex" preview bundles Reflex's real parser from packages/core. When esbuild is available
// (local dev, CI) it's rebuilt and the committed copy refreshed; hosts that skip `npm install`
// (Vercel with installCommand disabled) use the committed src/preview.js.
try {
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
  if (err?.code !== "ERR_MODULE_NOT_FOUND") throw err;
  console.log("esbuild not installed: using the committed preview.js");
}
cpSync(join(src, "preview.js"), join(out, "preview.js"));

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
  writeFileSync(join(out, "docs", `${slug}.html`), html);
}
const sitemap = ["", ...DOCS.map(([s]) => `docs/${s}`)].map((p) => `<url><loc>https://reflex.waspid.com/${p}</loc></url>`).join("");
writeFileSync(join(out, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${sitemap}</urlset>`);
console.log(`website → ${out} (${readdirSync(out).length} files, ${DOCS.length} docs)`);
