import { sha256 } from "../util/misc.js";

export interface AuditEntry {
  seq: number;
  ts: number;
  type: string;
  taskId?: string;
  data: Record<string, unknown>;
  prev: string;
  hash: string;
}

export interface AuditSink {
  append(line: string): void;
}

const GENESIS = "0".repeat(64);

function entryHash(e: Omit<AuditEntry, "hash">): string {
  return sha256(JSON.stringify([e.seq, e.ts, e.type, e.taskId ?? null, e.data, e.prev]));
}

/** Fingerprint secret-ish values so logs prove what happened without storing the content. */
export function fingerprintText(text: string): { length: number; sha256: string } {
  return { length: text.length, sha256: sha256(text).slice(0, 16) };
}

/**
 * Tamper-evident audit log (§29): an append-only JSONL hash chain.
 * Editing, removing or reordering any entry breaks verification.
 */
export class AuditLog {
  private seq: number;
  private last: string;
  private listeners = new Set<(e: AuditEntry) => void>();

  constructor(
    private readonly sink: AuditSink,
    tail?: { seq: number; hash: string },
    private readonly now: () => number = Date.now,
  ) {
    this.seq = tail?.seq ?? 0;
    this.last = tail?.hash ?? GENESIS;
  }

  record(type: string, data: Record<string, unknown>, taskId?: string): AuditEntry {
    const partial = { seq: this.seq + 1, ts: this.now(), type, ...(taskId ? { taskId } : {}), data, prev: this.last };
    const entry: AuditEntry = { ...partial, hash: entryHash(partial) };
    this.sink.append(JSON.stringify(entry));
    this.seq = entry.seq;
    this.last = entry.hash;
    for (const l of this.listeners) l(entry);
    return entry;
  }

  onRecord(fn: (e: AuditEntry) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get tail(): { seq: number; hash: string } {
    return { seq: this.seq, hash: this.last };
  }

  /** Verify a sequence of entries (e.g. the parsed log file). Returns the first broken seq, or null. */
  static verify(entries: AuditEntry[]): { ok: true } | { ok: false; brokenAt: number; reason: string } {
    let prev = GENESIS;
    let expectedSeq = entries.length ? entries[0].seq : 1;
    // A rotated log starts from a checkpoint entry whose prev is the previous file's tail.
    if (entries.length && entries[0].type === "audit.rotated") prev = entries[0].prev;
    for (const e of entries) {
      if (e.seq !== expectedSeq) return { ok: false, brokenAt: e.seq, reason: "sequence gap" };
      if (e.prev !== prev) return { ok: false, brokenAt: e.seq, reason: "chain mismatch" };
      const { hash, ...rest } = e;
      if (entryHash(rest) !== hash) return { ok: false, brokenAt: e.seq, reason: "entry modified" };
      prev = hash;
      expectedSeq++;
    }
    return { ok: true };
  }

  static parse(jsonl: string): AuditEntry[] {
    return jsonl
      .split("\n")
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as AuditEntry);
  }
}
