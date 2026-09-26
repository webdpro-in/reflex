import { randomUUID } from "node:crypto";
import type { Turn } from "@reflex/core";
import { readJson, writeJsonAtomic } from "./store.js";

/** A saved chat: what the user asked and what Reflex answered. Instructions are redacted before storage. */
export interface ChatTurn {
  taskId: string;
  instruction: string;
  goal: string;
  status: string;
  answer?: string;
  reason?: string;
  app?: string;
  kind: "ui" | "files" | "chat";
  folder?: string;
  at: number;
}

export interface Chat {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  turns: ChatTurn[];
}

interface ChatFile {
  version: 1;
  current: string | null;
  chats: Chat[];
}

const MAX_CHATS = 100;
const MAX_TURNS = 200;

/**
 * Local chat history (Settings → Privacy can turn it off). Lets the user reopen a past conversation —
 * its turns become Reflex's context again — or start a new one.
 */
export class ChatStore {
  private file: ChatFile;

  constructor(private readonly path: string, private readonly enabled: () => boolean) {
    const raw = readJson(path) as ChatFile | null;
    this.file = raw && Array.isArray(raw.chats) ? { version: 1, current: raw.current ?? null, chats: raw.chats.slice(0, MAX_CHATS) } : { version: 1, current: null, chats: [] };
  }

  private save(): void {
    if (this.enabled()) writeJsonAtomic(this.path, this.file);
  }

  list(): { id: string; title: string; updatedAt: number; turns: number; current: boolean }[] {
    return this.file.chats
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, turns: c.turns.length, current: c.id === this.file.current }));
  }

  get(id: string): Chat | undefined {
    return this.file.chats.find((c) => c.id === id);
  }

  current(): Chat | undefined {
    return this.file.current ? this.get(this.file.current) : undefined;
  }

  /** Start a fresh conversation (it's created lazily with the first request). */
  startNew(): void {
    this.file.current = null;
    this.save();
  }

  open(id: string): Chat | undefined {
    const c = this.get(id);
    if (!c) return undefined;
    this.file.current = id;
    this.save();
    return c;
  }

  delete(id: string): boolean {
    const before = this.file.chats.length;
    this.file.chats = this.file.chats.filter((c) => c.id !== id);
    if (this.file.current === id) this.file.current = null;
    this.save();
    return this.file.chats.length < before;
  }

  clearAll(): void {
    this.file = { version: 1, current: null, chats: [] };
    this.save();
  }

  /** Record a finished request in the current conversation (creating it if needed). */
  append(turn: Turn): Chat | undefined {
    if (!this.enabled()) return undefined;
    let chat = this.current();
    if (!chat) {
      chat = { id: `chat_${randomUUID()}`, title: turn.instruction.slice(0, 80), createdAt: turn.at, updatedAt: turn.at, turns: [] };
      this.file.chats.unshift(chat);
      this.file.chats = this.file.chats.slice(0, MAX_CHATS);
      this.file.current = chat.id;
    }
    chat.turns.push({
      taskId: turn.taskId,
      instruction: turn.instruction,
      goal: turn.goal,
      status: turn.status,
      ...(turn.answer ? { answer: turn.answer } : {}),
      ...(turn.reason ? { reason: turn.reason } : {}),
      ...(turn.app ? { app: turn.app } : {}),
      kind: turn.kind,
      ...(turn.folder ? { folder: turn.folder } : {}),
      at: turn.at,
    });
    chat.turns = chat.turns.slice(-MAX_TURNS);
    chat.updatedAt = turn.at;
    this.save();
    return chat;
  }

  /** Turns of a chat in the shape the orchestrator's session uses. */
  static toTurns(chat: Chat): Turn[] {
    return chat.turns.map((t) => ({
      taskId: t.taskId,
      instruction: t.instruction,
      goal: t.goal,
      status: t.status as Turn["status"],
      ...(t.answer ? { answer: t.answer } : {}),
      ...(t.reason ? { reason: t.reason } : {}),
      ...(t.app ? { app: t.app } : {}),
      kind: t.kind,
      ...(t.folder ? { folder: t.folder } : {}),
      options: { mode: "fast", think: false },
      at: t.at,
    }));
  }
}
