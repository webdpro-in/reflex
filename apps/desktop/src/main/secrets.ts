import { safeStorage } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "./store.js";

/**
 * Secrets (cloud API key, license token) encrypted with the OS keychain via safeStorage
 * (Keychain on macOS, DPAPI on Windows, libsecret/kwallet on Linux). Never logged, never
 * sent to renderers, never stored in settings.json.
 */
export class Secrets {
  private cache: Record<string, string> | null = null;

  constructor(private readonly path: string) {}

  private load(): Record<string, string> {
    if (this.cache) return this.cache;
    this.cache = {};
    if (!existsSync(this.path)) return this.cache;
    try {
      const raw = JSON.parse(readFileSync(this.path, "utf8")) as Record<string, string>;
      for (const [k, v] of Object.entries(raw)) {
        try {
          this.cache[k] = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(v, "base64")) : "";
        } catch {
          // unreadable (e.g. keychain changed): drop it
        }
      }
    } catch {
      // ignore corrupt file
    }
    return this.cache;
  }

  get(key: string): string | undefined {
    const v = this.load()[key];
    return v || undefined;
  }

  has(key: string): boolean {
    return !!this.get(key);
  }

  set(key: string, value: string | null): void {
    const m = this.load();
    if (value) m[key] = value;
    else delete m[key];
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error("Secure storage is not available on this system (no keychain/secret service).");
    }
    const enc: Record<string, string> = {};
    for (const [k, v] of Object.entries(m)) enc[k] = safeStorage.encryptString(v).toString("base64");
    writeJsonAtomic(this.path, enc);
  }
}
