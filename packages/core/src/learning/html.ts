/**
 * Minimal HTML → structured text for documentation pages.
 * Preserves what procedure extraction needs: headings (#), ordered-list numbering,
 * bold UI labels (**Label**) and code/keys (`x`). Scripts, styles and navigation
 * chrome are dropped. No DOM required (runs in the main process).
 */

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", rarr: "→", larr: "←", gt_: ">",
};

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

export interface HtmlDoc {
  title: string;
  text: string;
  links: string[];
}

export function htmlToText(html: string, baseUrl?: string): HtmlDoc {
  let h = html.replace(/<!--[\s\S]*?-->/g, "");
  const titleMatch = h.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeEntities(titleMatch[1].replace(/\s+/g, " ").trim()) : "";

  const links: string[] = [];
  for (const m of h.matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)(?:#[^"']*)?["']/gi)) {
    try {
      links.push(baseUrl ? new URL(m[1], baseUrl).toString() : m[1]);
    } catch {
      // ignore bad links
    }
  }

  h = h.replace(/<(script|style|noscript|svg|template|iframe|head)\b[\s\S]*?<\/\1>/gi, " ");
  h = h.replace(/<(nav|footer|header|aside)\b[\s\S]*?<\/\1>/gi, " ");

  // Number ordered-list items so procedures keep their step order.
  h = h.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol>/gi, (_m, inner: string) => {
    let n = 0;
    return "\n" + inner.replace(/<li\b[^>]*>/gi, () => `\n${++n}. `) + "\n";
  });
  h = h.replace(/<li\b[^>]*>/gi, "\n- ");
  h = h.replace(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi, (_m, lvl: string, inner: string) => `\n\n${"#".repeat(Number(lvl))} ${inner}\n`);
  h = h.replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => `**${inner.replace(/<[^>]+>/g, "")}**`);
  h = h.replace(/<(code|kbd|samp)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_m, _t, inner: string) => `\`${inner.replace(/<[^>]+>/g, "")}\``);
  h = h.replace(/<br\s*\/?>/gi, "\n");
  h = h.replace(/<\/(p|div|section|article|tr|table|ul|ol|blockquote|pre|dd|dt)>/gi, "\n");
  h = h.replace(/<(p|div|section|article|tr|blockquote|pre)\b[^>]*>/gi, "\n");
  h = h.replace(/<\/(td|th)>/gi, " | ");
  h = h.replace(/<[^>]+>/g, "");
  h = decodeEntities(h);
  const text = h
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l, i, arr) => l !== "" || (i > 0 && arr[i - 1] !== ""))
    .join("\n")
    .trim();
  return { title, text, links: [...new Set(links)] };
}

/** Split text into retrieval chunks at headings, keeping procedures (numbered runs) intact. */
export function chunkText(text: string, maxChars = 1800): { heading: string; text: string }[] {
  const lines = text.split("\n");
  const chunks: { heading: string; text: string }[] = [];
  let heading = "";
  let buf: string[] = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    if (body) chunks.push({ heading, text: body });
    buf = [];
  };
  for (const line of lines) {
    const hm = line.match(/^#{1,6}\s+(.*)$/);
    if (hm) {
      flush();
      heading = hm[1].trim();
      buf.push(line);
      continue;
    }
    buf.push(line);
    const size = buf.reduce((s, l) => s + l.length + 1, 0);
    const inList = /^\d+\.\s/.test(line);
    if (size > maxChars && !inList) flush();
  }
  flush();
  return chunks;
}
