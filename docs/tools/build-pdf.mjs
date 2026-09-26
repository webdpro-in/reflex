// Renders a docs Markdown file to a styled PDF (via Electron's printToPDF).
// Usage: node --experimental-strip-types docs/tools/build-pdf.mjs docs/WASPID_Reflex_Master_Project_Document_v4.md
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { renderMarkdown } from "../../apps/web-portal/src/markdown.ts";

const here = dirname(fileURLToPath(import.meta.url));
const input = resolve(process.argv[2] ?? join(here, "..", "WASPID_Reflex_Master_Project_Document_v4.md"));
const output = input.replace(/\.md$/, ".pdf");
const md = readFileSync(input, "utf8");
const { html, toc, title } = renderMarkdown(md);

const tocHtml = toc
  .filter((t) => t.level === 1 || t.level === 2)
  .slice(1)
  .map((t) => `<a class="l${t.level}" href="#${t.id}">${t.text.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</a>`)
  .join("");

const page = `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>
@page { size: A4; margin: 18mm 17mm 18mm 17mm; }
body { font-family: "Georgia", "Times New Roman", serif; font-size: 10.2pt; line-height: 1.5; color: #222; }
h1, h2, h3, h4 { font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; color: #14213d; }
h1 { font-size: 20pt; border-bottom: 2px solid #14213d; padding-bottom: 6px; margin: 26px 0 14px; page-break-before: always; }
h1:first-of-type { page-break-before: avoid; text-align: center; border: 0; font-size: 26pt; margin-top: 30px; }
h2 { font-size: 13.5pt; border-bottom: 1px solid #ccc; padding-bottom: 3px; margin: 22px 0 8px; }
h3 { font-size: 11.5pt; margin: 16px 0 6px; }
p, li { orphans: 3; widows: 3; }
table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 9pt; page-break-inside: avoid; }
th { background: #14213d; color: #fff; text-align: left; padding: 5px 7px; font-family: -apple-system, Arial, sans-serif; font-size: 8.5pt; }
td { border: 1px solid #ccc; padding: 5px 7px; vertical-align: top; }
tr:nth-child(even) td { background: #f6f6f8; }
pre { background: #f5f5f5; border-left: 4px solid #14213d; padding: 9px 12px; font-size: 8pt; line-height: 1.35; white-space: pre-wrap; page-break-inside: avoid; }
code { font-family: Menlo, Consolas, monospace; font-size: 0.88em; }
blockquote { border-left: 4px solid #888; margin: 10px 0; padding: 4px 14px; color: #444; background: #fafafa; }
hr { border: 0; border-top: 1px solid #ddd; margin: 18px 0; }
.toc { border: 1px solid #ddd; background: #f6f6f6; padding: 14px 18px; margin: 16px 0 10px; columns: 2; column-gap: 26px; font-size: 9pt; }
.toc a { display: block; color: #2a5db0; text-decoration: none; line-height: 1.55; break-inside: avoid; }
.toc a.l2 { padding-left: 12px; }
.toc a.l1 { font-weight: 600; margin-top: 3px; }
</style></head><body>
${html.replace(/(<h1[^>]*>.*?<\/h1>\s*<p>.*?<\/p>\s*<p>.*?<\/p>)/s, `$1<nav class="toc">${tocHtml}</nav>`)}
</body></html>`;

const dir = mkdtempSync(join(tmpdir(), "reflex-pdf-"));
const htmlPath = join(dir, basename(input).replace(/\.md$/, ".html"));
writeFileSync(htmlPath, page);

const require = createRequire(import.meta.url);
const electron = require("electron");
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const r = spawnSync(electron, [join(here, "print.cjs"), htmlPath, output], { stdio: "inherit", env });
if (r.status !== 0) process.exit(r.status ?? 1);
console.log(`PDF → ${output}`);
