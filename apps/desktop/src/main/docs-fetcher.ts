import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { DocFetcher } from "@reflex/core";
import type { PracticeDesk } from "./dom/practice.js";

const MAX_BYTES = 2 * 1024 * 1024;

/**
 * Fetches documentation for Learning Mode. The core retriever only asks for approved
 * sources; this layer adds transport safety: no cookies or credentials, size and time
 * limits, text content types only.
 */
export class DesktopDocFetcher implements DocFetcher {
  constructor(private readonly practice: PracticeDesk) {}

  async fetchUrl(url: string, signal?: AbortSignal): Promise<{ contentType: string; body: string; finalUrl: string }> {
    const res = await fetch(url, {
      redirect: "follow",
      credentials: "omit",
      headers: { accept: "text/html,text/plain,text/markdown;q=0.9", "user-agent": "Reflex-DocReader/1.0 (+https://reflex.waspid.com)" },
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
    });
    if (!res.ok) throw new Error(`${res.status} fetching ${url}`);
    const contentType = res.headers.get("content-type") ?? "";
    if (!/text\/|markdown|xhtml/i.test(contentType)) throw new Error(`unsupported content type ${contentType}`);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > MAX_BYTES) throw new Error("document too large");
    return { contentType, body: new TextDecoder().decode(buf), finalUrl: res.url || url };
  }

  async readLocal(path: string): Promise<string> {
    const st = await stat(path);
    if (st.size > MAX_BYTES) throw new Error("document too large");
    return readFile(path, "utf8");
  }

  async listLocal(path: string): Promise<string[]> {
    const out: string[] = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 3 || out.length > 200) return;
      for (const e of await readdir(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p, depth + 1);
        else if (/\.(md|markdown|txt|html?)$/i.test(e.name)) out.push(p);
      }
    };
    const st = await stat(path);
    if (st.isDirectory()) await walk(path, 0);
    else out.push(path);
    return out;
  }

  async inAppHelp(id: string): Promise<{ url: string; html: string }[]> {
    if (id === "practice-desk") return this.practice.helpPages();
    return [];
  }
}
