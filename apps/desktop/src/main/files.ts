import { app, shell } from "electron";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { access, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, normalize, relative, resolve } from "node:path";
import type { FileEntry, FileTools } from "@reflex/core";

const KNOWN: Record<string, Parameters<typeof app.getPath>[0]> = {
  downloads: "downloads",
  desktop: "desktop",
  documents: "documents",
  pictures: "pictures",
  photos: "pictures",
  music: "music",
  movies: "videos",
  videos: "videos",
  home: "home",
};

/** True when `p` is inside the user's home folder (Reflex never touches system folders). */
export function insideHome(p: string): boolean {
  const rel = relative(homedir(), resolve(p));
  return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
}

/**
 * Local file tools for file tasks. Read-only listing and hashing; the only change Reflex can make
 * is moving files to the system Trash / Recycle Bin (recoverable), and only after the permission
 * kernel confirmed it with the user. Everything is limited to the user's home folder.
 */
export class DesktopFiles implements FileTools {
  async resolveFolder(name: string): Promise<string | null> {
    const key = name.trim().toLowerCase().replace(/\s+folder$/, "");
    if (KNOWN[key]) {
      try {
        return app.getPath(KNOWN[key]);
      } catch {
        return null;
      }
    }
    const raw = name.trim();
    const p = raw.startsWith("~") ? join(homedir(), raw.slice(1)) : raw;
    if (!isAbsolute(p)) return null;
    const full = normalize(p);
    if (full !== homedir() && !insideHome(full)) return null;
    try {
      return (await stat(full)).isDirectory() ? full : null;
    } catch {
      return null;
    }
  }

  async list(dir: string, signal?: AbortSignal): Promise<FileEntry[]> {
    const out: FileEntry[] = [];
    for (const d of await readdir(dir, { withFileTypes: true })) {
      if (signal?.aborted) break;
      if (d.name.startsWith(".")) continue;
      const path = join(dir, d.name);
      try {
        const st = await stat(path);
        out.push({ path, name: d.name, size: st.isDirectory() ? 0 : st.size, modifiedAt: st.mtimeMs, isDir: st.isDirectory() });
      } catch {
        // unreadable entry: skip
      }
    }
    return out;
  }

  hash(path: string, signal?: AbortSignal): Promise<string> {
    return new Promise((resolveHash, reject) => {
      const h = createHash("sha256");
      const stream = createReadStream(path);
      const onAbort = () => stream.destroy(new Error("aborted"));
      signal?.addEventListener("abort", onAbort, { once: true });
      stream.on("data", (c) => h.update(c));
      stream.on("error", (e) => {
        signal?.removeEventListener("abort", onAbort);
        reject(e);
      });
      stream.on("end", () => {
        signal?.removeEventListener("abort", onAbort);
        resolveHash(h.digest("hex"));
      });
    });
  }

  async trash(paths: string[]): Promise<{ ok: string[]; failed: { path: string; error: string }[] }> {
    const ok: string[] = [];
    const failed: { path: string; error: string }[] = [];
    for (const p of paths) {
      if (!insideHome(p)) {
        failed.push({ path: p, error: "outside your home folder" });
        continue;
      }
      try {
        await shell.trashItem(p);
        ok.push(p);
      } catch (err) {
        failed.push({ path: p, error: (err as Error).message });
      }
    }
    return { ok, failed };
  }

  async exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  }
}
