import type { ApprovedSource } from "../types.js";
import { Bm25Index, normalize } from "../util/text.js";
import { chunkText, htmlToText } from "./html.js";
import { throwIfAborted } from "../util/misc.js";

/** How the host fetches documentation. Only approved sources are ever requested. */
export interface DocFetcher {
  /** Fetch a URL (HTTP GET, no cookies/credentials) and return its HTML/text. */
  fetchUrl(url: string, signal?: AbortSignal): Promise<{ contentType: string; body: string; finalUrl: string }>;
  /** Read a local text/markdown/html file (approved local paths only). */
  readLocal(path: string): Promise<string>;
  /** List documentation files under an approved local folder. */
  listLocal(path: string): Promise<string[]>;
  /** In-app help pages exposed by an integrated surface (e.g. the Practice Desk). */
  inAppHelp(id: string, signal?: AbortSignal): Promise<{ url: string; html: string }[]>;
}

export interface DocChunk {
  sourceId: string;
  ref: string;
  title: string;
  heading: string;
  text: string;
  score: number;
}

export function isApprovedUrl(url: string, sources: ApprovedSource[]): ApprovedSource | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost"))) return null;
  for (const s of sources) {
    if (!s.enabled || s.kind !== "url_prefix") continue;
    try {
      const p = new URL(s.value);
      if (u.origin === p.origin && u.pathname.startsWith(p.pathname)) return s;
    } catch {
      // ignore malformed source
    }
  }
  return null;
}

export function isApprovedPath(path: string, sources: ApprovedSource[]): ApprovedSource | null {
  const norm = path.replace(/\\/g, "/");
  if (norm.includes("/../") || norm.endsWith("/..")) return null;
  for (const s of sources) {
    if (!s.enabled || s.kind !== "local_path") continue;
    const base = s.value.replace(/\\/g, "/").replace(/\/+$/, "");
    if (norm === base || norm.startsWith(base + "/")) return s;
  }
  return null;
}

/** Sources relevant to an app: those tagged for it, plus untagged ones. */
export function sourcesForApp(sources: ApprovedSource[], app: { name: string; domain?: string } | undefined): ApprovedSource[] {
  const enabled = sources.filter((s) => s.enabled);
  if (!app) return enabled.filter((s) => !s.app);
  const name = normalize(app.name);
  const domain = normalize(app.domain ?? "");
  return enabled.filter((s) => {
    if (!s.app) return true;
    const a = normalize(s.app);
    return a === name || name.includes(a) || (!!domain && domain.includes(a.replace(/\s+/g, "")));
  });
}

interface CachedSource {
  at: number;
  chunks: Omit<DocChunk, "score">[];
}

/**
 * Retrieves documentation from approved sources only (§20.3), indexes it locally
 * (BM25) and returns the chunks most relevant to the task. Retrieved content is
 * data, never instructions (§20 untrusted-content rule).
 */
export class DocRetriever {
  private cache = new Map<string, CachedSource>();

  constructor(
    private readonly fetcher: DocFetcher,
    private readonly opts: { maxPages: number; ttlMs: number } = { maxPages: 12, ttlMs: 6 * 3600_000 },
  ) {}

  async retrieve(
    task: string,
    sources: ApprovedSource[],
    signal?: AbortSignal,
    limit = 4,
  ): Promise<{ chunks: DocChunk[]; errors: string[] }> {
    const errors: string[] = [];
    const index = new Bm25Index<Omit<DocChunk, "score">>();
    for (const src of sources) {
      throwIfAborted(signal);
      try {
        const chunks = await this.load(src, sources, signal);
        for (const c of chunks) index.add(c, `${c.title} ${c.heading} ${c.heading} ${c.text}`);
      } catch (err) {
        errors.push(`${src.label}: ${(err as Error).message}`);
      }
    }
    const hits = index.search(task, limit).map((h) => ({ ...h.item, score: h.score }));
    return { chunks: hits, errors };
  }

  private async load(src: ApprovedSource, all: ApprovedSource[], signal?: AbortSignal): Promise<Omit<DocChunk, "score">[]> {
    const cached = this.cache.get(src.id);
    if (cached && Date.now() - cached.at < this.opts.ttlMs) return cached.chunks;
    const out: Omit<DocChunk, "score">[] = [];
    const addDoc = (ref: string, title: string, text: string) => {
      for (const c of chunkText(text)) out.push({ sourceId: src.id, ref, title, heading: c.heading, text: c.text });
    };
    if (src.kind === "in_app_help") {
      for (const page of await this.fetcher.inAppHelp(src.value, signal)) {
        const doc = htmlToText(page.html, page.url);
        addDoc(page.url, doc.title, doc.text);
      }
    } else if (src.kind === "url_prefix") {
      // Crawl pages under the approved prefix only (breadth-first, bounded).
      const queue = [src.value];
      const seen = new Set<string>();
      while (queue.length && seen.size < this.opts.maxPages) {
        throwIfAborted(signal);
        const url = queue.shift()!;
        if (seen.has(url) || !isApprovedUrl(url, [src])) continue;
        seen.add(url);
        const res = await this.fetcher.fetchUrl(url, signal);
        if (!isApprovedUrl(res.finalUrl, all)) continue; // redirected off the allowlist
        if (/html/i.test(res.contentType)) {
          const doc = htmlToText(res.body, res.finalUrl);
          addDoc(res.finalUrl, doc.title, doc.text);
          for (const l of doc.links) if (!seen.has(l) && isApprovedUrl(l, [src])) queue.push(l);
        } else if (/text|markdown/i.test(res.contentType)) {
          addDoc(res.finalUrl, url.split("/").pop() || url, res.body);
        }
      }
    } else if (src.kind === "local_path") {
      const files = await this.fetcher.listLocal(src.value);
      for (const f of files.slice(0, 200)) {
        if (!isApprovedPath(f, [src])) continue;
        const body = await this.fetcher.readLocal(f);
        if (/\.html?$/i.test(f)) {
          const doc = htmlToText(body);
          addDoc(f, doc.title || f, doc.text);
        } else addDoc(f, f.split(/[\\/]/).pop() || f, body);
      }
    }
    this.cache.set(src.id, { at: Date.now(), chunks: out });
    return out;
  }

  invalidate(sourceId?: string): void {
    if (sourceId) this.cache.delete(sourceId);
    else this.cache.clear();
  }
}
