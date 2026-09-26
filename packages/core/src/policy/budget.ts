import type { AutonomyBudget, WorkingHours } from "../types.js";

export interface SpendStore {
  /** Cloud spend already recorded for a local date key (YYYY-MM-DD). */
  get(dateKey: string): number;
  add(dateKey: string, usd: number): void;
}

export class MemorySpendStore implements SpendStore {
  private m = new Map<string, number>();
  get(k: string): number {
    return this.m.get(k) ?? 0;
  }
  add(k: string, usd: number): void {
    this.m.set(k, this.get(k) + usd);
  }
}

export interface TaskBudgetState {
  taskId: string;
  startedAt: number;
  actions: number;
  cloudUsd: number;
  /** One-time user-approved extensions (each adds 50% of the base limit). */
  durationExtensions: number;
  actionExtensions: number;
  cloudExtensions: number;
  /** Time spent waiting on the user (confirmations, guide steps) does not count toward duration. */
  waitingMs: number;
  /** The user explicitly approved running this task outside working hours. */
  hoursOverride: boolean;
}

export type BudgetCheck =
  | { ok: true }
  | { ok: false; rule: "budget.duration" | "budget.actions" | "budget.hours"; reason: string };

export function localDateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function minutesOf(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** Working-hours check. Supports windows that cross midnight (e.g. 22:00–06:00). */
export function withinWorkingHours(wh: WorkingHours, d: Date): boolean {
  if (!wh.enabled) return true;
  const start = minutesOf(wh.start);
  const end = minutesOf(wh.end);
  const now = d.getHours() * 60 + d.getMinutes();
  const day = d.getDay();
  if (start === end) return wh.days.includes(day);
  if (start < end) return wh.days.includes(day) && now >= start && now < end;
  // Overnight window: the part after midnight belongs to the previous day's window.
  if (now >= start) return wh.days.includes(day);
  if (now < end) return wh.days.includes((day + 6) % 7);
  return false;
}

/**
 * Autonomy Budget enforcement (§29.1). Deterministic, Level 0.
 * Limits are the user's settings capped by the plan (see effectiveBudget()).
 */
export class BudgetTracker {
  constructor(
    private readonly budget: () => AutonomyBudget,
    private readonly spend: SpendStore,
    private readonly now: () => number = Date.now,
  ) {}

  start(taskId: string): TaskBudgetState {
    return {
      taskId,
      startedAt: this.now(),
      actions: 0,
      cloudUsd: 0,
      durationExtensions: 0,
      actionExtensions: 0,
      cloudExtensions: 0,
      waitingMs: 0,
      hoursOverride: false,
    };
  }

  limits(state: TaskBudgetState): { maxMs: number; maxActions: number; maxTaskUsd: number } {
    const b = this.budget();
    return {
      maxMs: b.maxTaskMinutes * 60_000 * (1 + 0.5 * state.durationExtensions),
      maxActions: Math.floor(b.maxActionsPerTask * (1 + 0.5 * state.actionExtensions)),
      maxTaskUsd: b.maxCloudSpendPerTaskUsd * (1 + 0.5 * state.cloudExtensions),
    };
  }

  elapsedMs(state: TaskBudgetState): number {
    return Math.max(0, this.now() - state.startedAt - state.waitingMs);
  }

  /** Called before every action. */
  check(state: TaskBudgetState): BudgetCheck {
    const b = this.budget();
    const lim = this.limits(state);
    if (!state.hoursOverride && !withinWorkingHours(b.workingHours, new Date(this.now()))) {
      return { ok: false, rule: "budget.hours", reason: "Outside your Reflex working hours." };
    }
    if (this.elapsedMs(state) >= lim.maxMs) {
      return { ok: false, rule: "budget.duration", reason: `Reached the ${Math.round(lim.maxMs / 60000)}-minute task limit.` };
    }
    if (state.actions >= lim.maxActions) {
      return { ok: false, rule: "budget.actions", reason: `Reached the ${lim.maxActions}-action task limit.` };
    }
    return { ok: true };
  }

  recordAction(state: TaskBudgetState): void {
    state.actions++;
  }

  /** Remaining cloud allowance for this task (min of task and daily budgets). */
  cloudRemaining(state: TaskBudgetState): number {
    const b = this.budget();
    const lim = this.limits(state);
    const today = this.spend.get(localDateKey(new Date(this.now())));
    return Math.max(0, Math.min(lim.maxTaskUsd - state.cloudUsd, b.maxCloudSpendPerDayUsd - today));
  }

  canSpendCloud(state: TaskBudgetState, estimateUsd: number): boolean {
    return estimateUsd <= this.cloudRemaining(state) && this.cloudRemaining(state) > 0;
  }

  recordCloud(state: TaskBudgetState, usd: number): void {
    state.cloudUsd += usd;
    this.spend.add(localDateKey(new Date(this.now())), usd);
  }

  /** User-approved, one-time extension after a budget stop. */
  extend(state: TaskBudgetState, rule: "budget.duration" | "budget.actions" | "budget.cloud"): void {
    if (rule === "budget.duration") state.durationExtensions++;
    else if (rule === "budget.actions") state.actionExtensions++;
    else state.cloudExtensions++;
  }

  addWaiting(state: TaskBudgetState, ms: number): void {
    state.waitingMs += Math.max(0, ms);
  }
}
