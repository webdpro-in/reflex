import type { SurfaceHint } from "./host.js";
import type { TaskOptions, TaskStatus } from "../types.js";
import { isRepeatRequest } from "../planning/rules.js";
import { clip } from "../util/text.js";

/** One finished request in the current conversation. */
export interface Turn {
  taskId: string;
  /** What the user said (secrets already redacted). */
  instruction: string;
  /** The goal Reflex actually worked on after resolving references ("do it again" → the earlier goal). */
  goal: string;
  status: TaskStatus;
  answer?: string;
  reason?: string;
  /** App the task ended in, and its page when it was a browser. */
  app?: string;
  url?: string;
  surface?: SurfaceHint;
  /** "chat" = small talk answered without touching the screen (never repeated or used as context). */
  kind: "ui" | "files" | "chat";
  /** Folder for file tasks, so "delete them" can follow "find the unnecessary files in Downloads". */
  folder?: string;
  skillId?: string;
  options: TaskOptions;
  at: number;
}

export interface ResolvedRequest {
  /** The goal to work on. */
  goal: string;
  /** Shown on the HUD when a reference was resolved ("Repeating: …"). */
  note?: string;
  /** The turn a reference pointed to. */
  refersTo?: Turn;
}

/**
 * Conversation memory across tasks (the chat context of the task bar). Lets the user say
 * "search for Apple" after "open Chrome", "go back", "do the same thing again" or "delete them"
 * without repeating themselves. In-memory only, expires with the task-memory retention window,
 * and never stores secrets (instructions arrive already redacted).
 */
export class SessionContext {
  private turns: Turn[] = [];

  constructor(
    private readonly retentionMs: () => number,
    private readonly now: () => number = Date.now,
    private readonly max = 20,
  ) {}

  private sweep(): void {
    const cutoff = this.now() - this.retentionMs();
    this.turns = this.turns.filter((t) => t.at >= cutoff).slice(-this.max);
  }

  add(turn: Turn): void {
    this.turns.push(turn);
    this.sweep();
  }

  list(): Turn[] {
    this.sweep();
    return [...this.turns];
  }

  last(): Turn | undefined {
    this.sweep();
    return this.turns.at(-1);
  }

  /** The most recent task that did something (not a failed or declined attempt). */
  lastSuccessful(): Turn | undefined {
    this.sweep();
    for (let i = this.turns.length - 1; i >= 0; i--) if (this.turns[i].status === "completed") return this.turns[i];
    return undefined;
  }

  clear(): void {
    this.turns = [];
  }

  /** Continue a saved conversation: its turns become the context again (as if just said). */
  load(turns: Turn[]): void {
    const now = this.now();
    this.turns = turns.slice(-this.max).map((t, i, all) => ({ ...t, at: now - (all.length - i) }));
  }

  /** Resolve conversational references deterministically (Level 0). Everything else passes through. */
  resolve(instruction: string): ResolvedRequest {
    const text = instruction.trim();
    if (isRepeatRequest(text)) {
      // The last request — retrying a failed one is the most natural reading. A request the user stopped
      // themselves is skipped in favour of the one before it.
      const turns = this.list().filter((t) => t.kind !== "chat");
      const prev = [...turns].reverse().find((t) => t.status !== "stopped" && t.status !== "paused") ?? turns.at(-1);
      if (prev) return { goal: prev.goal, note: `Repeating: “${clip(prev.goal, 90)}”`, refersTo: prev };
      return { goal: text };
    }
    const last = this.list()
      .filter((t) => t.kind !== "chat")
      .at(-1);
    if (last?.kind === "files" && last.folder && /^(?:ok(?:ay)?,?\s+)?(?:(?:please\s+)?(?:delete|remove|trash|bin|clean up|get rid of|move)\s+(?:them|those|these|those files|these files|the files|it|all of them)(?:\s+to (?:the )?(?:trash|bin))?)[.!]?$/i.test(text)) {
      return { goal: `Clean up the unnecessary files in ${last.folder}`, note: `Cleaning up the files I found in ${last.folder}.`, refersTo: last };
    }
    return { goal: text };
  }

  /** Compact conversation summary for model prompts (oldest first). */
  summary(limit = 5): string {
    return this.list()
      .filter((t) => t.kind !== "chat")
      .slice(-limit)
      .map((t) => {
        const where = t.app ? ` [in ${t.app}${t.url ? ` — ${clip(t.url, 80)}` : ""}]` : "";
        const outcome = t.status === "completed" ? `done${t.answer ? `: ${clip(t.answer, 120)}` : ""}` : `${t.status}${t.reason ? `: ${clip(t.reason, 100)}` : ""}`;
        return `- "${clip(t.goal, 140)}" → ${outcome}${where}`;
      })
      .join("\n");
  }
}
