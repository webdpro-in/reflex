import type { Action, AppContext, ConfirmationRequest, ScreenObservation, TargetDescriptor } from "../types.js";

export interface StepRecord {
  index: number;
  description: string;
  action: Action;
  target?: TargetDescriptor;
  backend?: string;
  level: number;
  ok: boolean;
  detail: string;
  at: number;
  durationMs: number;
}

/**
 * Short-Term Task Memory (§21): per task, cleared after completion or a retention window.
 * Holds progress, recent targets, pending approvals, temporary values and recent failures.
 */
export class TaskMemory {
  app?: AppContext;
  lastObservation?: ScreenObservation;
  steps: StepRecord[] = [];
  recentTargets: TargetDescriptor[] = [];
  pendingApproval?: ConfirmationRequest;
  /** Per-run values (skill parameters). Never persisted into skills. */
  values: Record<string, string> = {};
  failures: { at: number; detail: string }[] = [];
  notes: string[] = [];
  readonly createdAt = Date.now();

  constructor(public readonly taskId: string, public readonly instruction: string) {}

  addStep(r: StepRecord): void {
    this.steps.push(r);
    if (r.target) this.recentTargets = [r.target, ...this.recentTargets].slice(0, 8);
    if (!r.ok) this.failures = [...this.failures, { at: r.at, detail: r.detail }].slice(-10);
  }

  /** Compact history for Level 2/4 prompts. */
  history(limit = 12): string {
    return this.steps
      .slice(-limit)
      .map((s) => `${s.index + 1}. ${s.description} → ${s.ok ? "ok" : "FAILED: " + s.detail}`)
      .join("\n");
  }

  snapshot(): Record<string, unknown> {
    return {
      taskId: this.taskId,
      instruction: this.instruction,
      app: this.app,
      steps: this.steps.map(({ action: _a, ...rest }) => rest),
      values: Object.keys(this.values),
      failures: this.failures,
    };
  }
}

export class TaskMemoryStore {
  private tasks = new Map<string, { mem: TaskMemory; endedAt?: number }>();

  constructor(private readonly retentionMs: () => number) {}

  create(taskId: string, instruction: string): TaskMemory {
    this.sweep();
    const mem = new TaskMemory(taskId, instruction);
    this.tasks.set(taskId, { mem });
    return mem;
  }

  get(taskId: string): TaskMemory | undefined {
    return this.tasks.get(taskId)?.mem;
  }

  end(taskId: string): void {
    const t = this.tasks.get(taskId);
    if (t) t.endedAt = Date.now();
    this.sweep();
  }

  sweep(): void {
    const now = Date.now();
    for (const [id, t] of this.tasks) if (t.endedAt && now - t.endedAt > this.retentionMs()) this.tasks.delete(id);
  }
}
