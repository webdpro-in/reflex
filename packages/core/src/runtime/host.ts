import type {
  Action,
  AppContext,
  BackendKind,
  CandidateWorkflow,
  ConfirmationAnswer,
  ConfirmationRequest,
  CursorGesture,
  CursorState,
  Entitlements,
  Rect,
  ScreenObservation,
  TaskMetrics,
  TaskStatus,
  UIElement,
} from "../types.js";
import type { ReflexSettings } from "../settings.js";
import type { SkillMemory } from "../memory/skills.js";
import type { AuditLog } from "../policy/audit.js";
import type { BudgetTracker } from "../policy/budget.js";
import type { Planner } from "../planning/planner.js";
import type { DocRetriever } from "../learning/sources.js";
import type { NotificationRouter } from "../notify/notifications.js";
import type { FileTools } from "../files/cleanup.js";
import type { VoiceCommand } from "../planning/rules.js";

/** The surface a task runs on, pinned when the user activates Reflex. */
export interface SurfaceHint {
  surfaceId: string;
  backend: BackendKind;
  app: AppContext;
}

export interface Perception {
  /** The surface the user was working in when Reflex was activated. */
  currentSurface(signal?: AbortSignal): Promise<SurfaceHint>;
  /** Observe the surface (structured UI first, overlay excluded, change-diffed). */
  observe(surface: SurfaceHint, signal?: AbortSignal): Promise<ScreenObservation>;
}

export type ExecFailure = "unsupported" | "needs_user_idle" | "failed" | "target_changed";

export interface ExecResult {
  ok: boolean;
  backend: BackendKind;
  detail: string;
  failure?: ExecFailure;
}

export interface Executor {
  /**
   * Execute exactly one typed action through the most semantic backend available
   * (§28 ladder). Never moves the native pointer, never injects global keystrokes,
   * never takes focus from the user's window.
   */
  execute(
    action: Action,
    element: UIElement | undefined,
    obs: ScreenObservation,
    opts: { signal?: AbortSignal; avoid?: BackendKind[] },
  ): Promise<ExecResult>;
  /** Typed launcher for apps and allowlisted URLs. Returns the new surface when known. */
  open(args: { app?: string; url?: string }, signal?: AbortSignal): Promise<ExecResult & { surface?: SurfaceHint }>;
}

export interface CursorPresenter {
  setState(state: CursorState): void;
  gesture(g: CursorGesture): void;
  /** Animate the Reflex cursor to the rectangle's center (null = rest position). Visual only. */
  moveTo(rect: Rect | null, signal?: AbortSignal): Promise<void>;
  highlight(rect: Rect | null): void;
  /** Press visualization synchronized with the actual action. */
  press(): void;
  typing(active: boolean): void;
  /** The screen area the Reflex cursor moves in (global coordinates), when the host knows it. */
  screen?(): Rect;
}

export interface HudPresenter {
  show(taskId: string, instruction: string): void;
  status(text: string, progress?: { index: number; total: number }): void;
  confirm(req: ConfirmationRequest, signal: AbortSignal): Promise<ConfirmationAnswer>;
  ask(question: string, options: string[], allowText: boolean, signal: AbortSignal): Promise<{ choice?: string; text?: string }>;
  /**
   * Guide / Teach mode: the user performs the step. Resolves when they press Done / Skip / Stop,
   * or "auto" when they ask Reflex to do this step for them (only offered when `canAuto`).
   */
  guide(description: string, signal: AbortSignal, opts?: { canAuto?: boolean; explain?: string }): Promise<"done" | "skip" | "stop" | "auto">;
  /** Show a list of findings (e.g. files Reflex proposes to remove), each with a reason. */
  report(title: string, items: { label: string; detail: string; meta?: string }[], footer?: string): void;
  notice(text: string, tone?: "info" | "warn"): void;
  finish(status: TaskStatus, text: string): void;
}

export interface VoicePresenter {
  say(text: string): void;
  cancel(): void;
}

export interface UserActivity {
  /** Keyboard input in the last `windowMs` (focus rule, §28). */
  isTyping(windowMs: number): Promise<boolean>;
  /** Did the user click inside `rect` since `since` (epoch ms)? Used to yield a step to the user (§9). */
  clickedIn(rect: Rect, since: number): Promise<boolean>;
}

export interface TaskCheckpoint {
  taskId: string;
  instruction: string;
  status: TaskStatus;
  planKind: "commands" | "skill" | "learned" | "open" | "files";
  skillId?: string;
  candidate?: CandidateWorkflow;
  commands?: Action[];
  stepIndex: number;
  params: Record<string, string>;
  surface?: SurfaceHint;
  teach: boolean;
  firstRun: boolean;
  history: string;
  at: number;
}

export interface CheckpointStore {
  save(cp: TaskCheckpoint): void;
  load(taskId: string): TaskCheckpoint | undefined;
  latest(): TaskCheckpoint | undefined;
  clear(taskId: string): void;
}

export class MemoryCheckpointStore implements CheckpointStore {
  private m = new Map<string, TaskCheckpoint>();
  save(cp: TaskCheckpoint): void {
    this.m.set(cp.taskId, structuredClone(cp));
  }
  load(id: string): TaskCheckpoint | undefined {
    const cp = this.m.get(id);
    return cp ? structuredClone(cp) : undefined;
  }
  latest(): TaskCheckpoint | undefined {
    let best: TaskCheckpoint | undefined;
    for (const cp of this.m.values()) if (!best || cp.at > best.at) best = cp;
    return best ? structuredClone(best) : undefined;
  }
  clear(id: string): void {
    this.m.delete(id);
  }
}

export interface RuntimeHost {
  perception: Perception;
  executor: Executor;
  cursor: CursorPresenter;
  hud: HudPresenter;
  voice: VoicePresenter;
  notifications: NotificationRouter;
  userActivity: UserActivity;
  checkpoints: CheckpointStore;
  skills: SkillMemory;
  audit: AuditLog;
  planner: Planner;
  docs: DocRetriever;
  /** Local file tools (file tasks). Optional: hosts without file access simply don't offer file tasks. */
  files?: FileTools;
  budget: BudgetTracker;
  settings(): ReflexSettings;
  entitlements(): Entitlements;
  /** User-mediated permission grant (from an explicit HUD answer). Never called by planning code. */
  grantAppPermission(appKey: string): void;
  onMetrics?(taskId: string, metrics: TaskMetrics & { status: TaskStatus; instruction: string }): void;
  /**
   * The user asked to change Reflex's voice ("speak faster", "mute your voice") or to open its settings.
   * Only reached from the user's own words (Level 0); returns what to reply and whether to say it.
   */
  voiceControl?(cmd: VoiceCommand): { reply: string; speak: boolean };
  /** How long to wait for an answer to a question or confirmation before pausing (default 3 minutes). */
  answerTimeoutMs?: number;
  now?(): number;
}
