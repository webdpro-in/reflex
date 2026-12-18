// Builds the static site into public/: the Reflex UI (landing at /, control center at /live) and the docs.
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

// apps/reflex-ui is the one web UI: its landing page is served at / and the control center at /live
// (cleanUrls serves live.html there). The same UI is bundled into the desktop app.
const reflexUi = join(root, "..", "reflex-ui");
if (!existsSync(join(reflexUi, "package.json"))) throw new Error("apps/reflex-ui is required to build the website");
// Run npm through Node itself: Windows refuses to spawn npm.cmd without a shell.
const npmArgs = ["run", "build", "--prefix", reflexUi];
if (process.env.npm_execpath?.endsWith(".js")) execFileSync(process.execPath, [process.env.npm_execpath, ...npmArgs], { stdio: "inherit", env: process.env });
else execFileSync(process.platform === "win32" ? "npm.cmd" : "npm", npmArgs, { stdio: "inherit", env: process.env, shell: process.platform === "win32" });
cpSync(join(reflexUi, "dist"), out, { recursive: true, filter: (f) => !f.endsWith(".map") });

// Docs pages keep their own stylesheet and assets.
for (const f of ["styles.css", "logo.svg", "robots.txt"]) cpSync(join(src, f), join(out, f));
cpSync(join(src, "assets"), join(out, "assets"), { recursive: true });

// Cache busting: docs link styles.css with a content fingerprint, so a deploy never pairs new HTML with an old stylesheet.
const fingerprint = (f) => createHash("sha256").update(readFileSync(join(out, f))).digest("hex").slice(0, 10);
const stamp = (html) => html.replace(/href="\/styles\.css"/g, `href="/styles.css?v=${fingerprint("styles.css")}"`);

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
