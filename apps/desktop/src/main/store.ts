import { appendFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync, openSync, readSync, closeSync } from "node:fs";
import {
  AuditLog,
  sanitizeSettings,
  type AuditEntry,
  type AuditSink,
  type CheckpointStore,
  type ReflexSettings,
  type SkillFile,
  type SkillPersistence,
  type SpendStore,
  type TaskCheckpoint,
} from "@reflex/core";
import { PLATFORM, type Paths } from "./env.js";

/** Atomic JSON write: temp file + rename, so a crash never leaves a half-written file. */
export function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}

export function readJson<T>(path: string): T | null {
  try {
    if (!existsSync(path)) return null;
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch (err) {
    console.error(`[reflex] could not read ${path}; starting fresh`, err);
    try {
      renameSync(path, `${path}.corrupt-${Date.now()}`);
    } catch {
      // ignore
    }
    return null;
  }
}

type Listener = (s: ReflexSettings, prev: ReflexSettings) => void;

/** Settings persisted locally; every write is sanitized (settings are untrusted input). */
export class SettingsStore {
  private value: ReflexSettings;
  private listeners = new Set<Listener>();

  constructor(private readonly path: string) {
    this.value = sanitizeSettings(readJson(path) ?? {}, PLATFORM);
  }

  get(): ReflexSettings {
    return this.value;
  }

  /** Replace with a deep-merged patch. Returns the sanitized result. */
  update(patch: unknown): ReflexSettings {
    const prev = this.value;
    const merged = deepMerge(structuredClone(prev) as unknown as Record<string, unknown>, patch);
    this.value = sanitizeSettings(merged, PLATFORM);
    writeJsonAtomic(this.path, this.value);
    for (const l of this.listeners) l(this.value, prev);
    return this.value;
  }

  onChange(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
}

function deepMerge(base: Record<string, unknown>, patch: unknown): Record<string, unknown> {
  if (typeof patch !== "object" || patch === null || Array.isArray(patch)) return base;
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    const cur = base[k];
    if (v && typeof v === "object" && !Array.isArray(v) && cur && typeof cur === "object" && !Array.isArray(cur) && k !== "apps") {
      base[k] = deepMerge(cur as Record<string, unknown>, v);
    } else base[k] = v;
  }
  return base;
}

export class FileSkillPersistence implements SkillPersistence {
  constructor(private readonly path: string) {}
  load(): SkillFile | null {
    return readJson<SkillFile>(this.path);
  }
  save(file: SkillFile): void {
    writeJsonAtomic(this.path, file);
  }
}

export class FileCheckpointStore implements CheckpointStore {
  private m: Record<string, TaskCheckpoint>;
  constructor(private readonly path: string) {
    this.m = readJson<Record<string, TaskCheckpoint>>(path) ?? {};
  }
  private flush(): void {
    // Keep only the 20 most recent checkpoints.
    const entries = Object.values(this.m).sort((a, b) => b.at - a.at).slice(0, 20);
    this.m = Object.fromEntries(entries.map((c) => [c.taskId, c]));
    writeJsonAtomic(this.path, this.m);
  }
  save(cp: TaskCheckpoint): void {
    this.m[cp.taskId] = cp;
    this.flush();
  }
  load(id: string): TaskCheckpoint | undefined {
    return this.m[id];
  }
  latest(): TaskCheckpoint | undefined {
    return Object.values(this.m).sort((a, b) => b.at - a.at)[0];
  }
  clear(id: string): void {
    delete this.m[id];
    this.flush();
  }
}

export class FileSpendStore implements SpendStore {
  private m: Record<string, number>;
  constructor(private readonly path: string) {
    this.m = readJson<Record<string, number>>(path) ?? {};
  }
  get(k: string): number {
    return this.m[k] ?? 0;
  }
  add(k: string, usd: number): void {
    this.m[k] = (this.m[k] ?? 0) + usd;
    const keys = Object.keys(this.m).sort().slice(-60);
    this.m = Object.fromEntries(keys.map((key) => [key, this.m[key]]));
    writeJsonAtomic(this.path, this.m);
  }
}

/** Append-only audit sink with rotation; returns the chain tail so the log continues across restarts. */
export class FileAuditSink implements AuditSink {
  constructor(private readonly path: string, private readonly maxBytes = 20 * 1024 * 1024) {}

  append(line: string): void {
    appendFileSync(this.path, line + "\n", { mode: 0o600 });
  }

  tail(): { seq: number; hash: string } | undefined {
    if (!existsSync(this.path)) return undefined;
    const size = statSync(this.path).size;
    if (size === 0) return undefined;
    const fd = openSync(this.path, "r");
    try {
      const len = Math.min(size, 64 * 1024);
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString("utf8").trim().split("\n");
      const last = JSON.parse(lines[lines.length - 1]) as AuditEntry;
      return { seq: last.seq, hash: last.hash };
    } catch {
      return undefined;
    } finally {
      closeSync(fd);
    }
  }

  /** Rotate when large: the new file starts with a checkpoint entry chained to the old tail. */
  rotateIfNeeded(log: AuditLog): void {
    if (!existsSync(this.path) || statSync(this.path).size < this.maxBytes) return;
    renameSync(this.path, `${this.path}.${new Date().toISOString().replace(/[:.]/g, "-")}`);
    log.record("audit.rotated", { reason: "size" });
  }

  read(limit = 500): AuditEntry[] {
    if (!existsSync(this.path)) return [];
    const lines = readFileSync(this.path, "utf8").trim().split("\n").filter(Boolean);
    return lines.slice(-limit).map((l) => JSON.parse(l) as AuditEntry);
  }

  verify(): { ok: boolean; entries: number; brokenAt?: number; reason?: string } {
    if (!existsSync(this.path)) return { ok: true, entries: 0 };
    const entries = AuditLog.parse(readFileSync(this.path, "utf8"));
    const r = AuditLog.verify(entries);
    return r.ok ? { ok: true, entries: entries.length } : { ok: false, entries: entries.length, brokenAt: r.brokenAt, reason: r.reason };
  }
}

export function appendJsonl(path: string, value: unknown): void {
  appendFileSync(path, JSON.stringify(value) + "\n", { mode: 0o600 });
}
