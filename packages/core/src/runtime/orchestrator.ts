import type {
  Action,
  AutonomyBudget,
  CandidateWorkflow,
  ConfirmationRequest,
  CursorState,
  Expectation,
  Level,
  NotificationEvent,
  PermissionVerdict,
  Rect,
  ScreenObservation,
  SensitiveCategory,
  Skill,
  SkillParam,
  TaskMetrics,
  TaskOptions,
  TaskSource,
  TaskStatus,
  UIElement,
} from "../types.js";
import { DEFAULT_TASK_OPTIONS, STATE_CHANGING_ACTIONS } from "../types.js";
import type { RuntimeHost, SurfaceHint, TaskCheckpoint } from "./host.js";
import { PermissionKernel, appKey } from "../policy/kernel.js";
import { assessRisk, confirmationPhrase, describeAction, redactSecrets } from "../policy/risk.js";
import { fingerprintText } from "../policy/audit.js";
import { withinWorkingHours, type TaskBudgetState } from "../policy/budget.js";
import { effectiveBudget } from "../settings.js";
import { isConfident, rankCandidates, resolveTarget, sameElement } from "../targeting/match.js";
import { awaitExpectation, defaultExpectation, evaluate, extractReport } from "../verification/verify.js";
import {
  appMentioned,
  formatNumber,
  handledByRules,
  isStandaloneRequest,
  normalizeRequest,
  parseCursorMove,
  parseSmallTalk,
  parseVoiceCommand,
  siteLabel,
  siteSearchUrl,
  type ScreenSpot,
  isBrowserApp,
  isInformationalGoal,
  numberPattern,
  parseReadRequest,
  openAction,
  parseArithmetic,
  parseConstraints,
  parseExactCommand,
  parseNavigate,
  parseSearch,
  parseWrite,
  peelLeadingOpen,
  refersToSelection,
  webSearchUrl,
} from "../planning/rules.js";
import { SessionContext, type Turn } from "./session.js";
import { neutralizeInjections } from "../learning/scope.js";
import {
  classifyForCleanup,
  duplicateCandidates,
  fmtSize,
  largestFiles,
  parseFileTask,
  type CleanupProposal,
  type FileTask,
} from "../files/cleanup.js";
import { NoModelAvailableError } from "../planning/router.js";
import { TaskMemory, TaskMemoryStore } from "../memory/task.js";
import { SKILL_THRESHOLDS, isMeaningfulIntent } from "../memory/skills.js";
import { sourcesForApp } from "../learning/sources.js";
import { extractDeterministic, heuristicParamValue } from "../learning/extract.js";
import { buildSkill, templatize, type ExecutedStep } from "../learning/promote.js";
import { sentenceFor, type SpeechEvent } from "../voice/policy.js";
import { StopError, newId, raceAbort, sleep, throwIfAborted, Emitter } from "../util/misc.js";
import { clip, fillTemplate, normalize } from "../util/text.js";

/** A failure with a precise, user-facing reason (never a generic error, §32). */
export class TaskFailure extends Error {
  constructor(message: string, public readonly status: "failed" | "blocked" = "failed") {
    super(message);
    this.name = "TaskFailure";
  }
}

/** The task reached a step the user ruled out ("prepare it but don't send it"): finish there. */
export class ConstraintReached extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConstraintReached";
  }
}

/** The user declined a confirmation: stop safely before that step. */
export class TaskDeclined extends Error {
  constructor(public readonly what: string) {
    super(`You declined: ${what}`);
    this.name = "TaskDeclined";
  }
}

interface PlanStep {
  action: Action;
  say?: string;
  verify?: Expectation;
  level: Level;
}

type Plan =
  | { kind: "commands"; steps: PlanStep[]; verify?: Expectation; answer?: string; read?: boolean; informative?: boolean }
  | { kind: "files"; file: FileTask; steps: PlanStep[] }
  | { kind: "skill"; skill: Skill; steps: PlanStep[] }
  | { kind: "learned"; candidate: CandidateWorkflow; steps: PlanStep[]; level: Level }
  | { kind: "open" };

interface RunningTask {
  id: string;
  instruction: string;
  /** The goal after resolving conversational references (immutable). */
  goal: string;
  options: TaskOptions;
  /** Sensitive categories the user ruled out ("…but don't send it"). */
  forbidden: SensitiveCategory[];
  /** An "open X and …" prefix was executed before planning the rest. */
  prelude: boolean;
  /** Folder of a file task, remembered for follow-ups ("delete them"). */
  folder?: string;
  /** A page in this task tried to instruct AI assistants (already reported once). */
  injectionNoticed?: boolean;
  /** Instruction as refined by the user during the task (clarifications). */
  working: string;
  source: TaskSource;
  controller: AbortController;
  status: TaskStatus;
  memory: TaskMemory;
  budget: TaskBudgetState;
  metrics: TaskMetrics;
  surface?: SurfaceHint;
  seq: number;
  appAllowedOnce: Set<string>;
  plan?: Plan;
  stepIndex: number;
  params: Record<string, string>;
  paramDefs: SkillParam[];
  firstRun: boolean;
  teach: boolean;
  executed: ExecutedStep[];
  guided: number;
  skipped: number;
  docsContext?: string;
  stopRequestedAt?: number;
  answer?: string;
  /** The answer is information the user asked for (it is spoken); otherwise the result is only shown. */
  informative?: boolean;
  /** Small talk or a cursor move: answered without looking at the screen. */
  chat?: boolean;
}

export interface TaskResult {
  taskId: string;
  status: TaskStatus;
  answer?: string;
  reason?: string;
  metrics: TaskMetrics;
  skillSaved?: string;
  /** The user answered a question with a new request of their own; it runs next, in place of this task. */
  redirect?: string;
}

/** A question was answered with a complete new request ("open Notes and type hi"): do that instead. */
class Redirected extends Error {
  constructor(readonly request: string) {
    super("replaced by a new request");
  }
}

/** How long Reflex waits for an answer to a question or confirmation before pausing the task. */
const ANSWER_TIMEOUT_MS = 3 * 60_000;

type StepOutcome =
  | { kind: "ok"; element?: UIElement; observation: ScreenObservation }
  | { kind: "skipped" }
  | { kind: "not_found"; detail: string }
  | { kind: "failed"; detail: string };

export interface TaskSnapshot {
  taskId: string;
  instruction: string;
  status: TaskStatus;
  mode?: TaskOptions["mode"];
  step?: string;
  progress?: { index: number; total: number };
}

const VERIFY_TIMEOUT_MS = 2500;
/** The intent hint may never delay a task by more than this. */
const INTENT_BUDGET_MS = 250;
const VERIFY_INTERVAL_MS = 60;

function fillAction(action: Action, params: Record<string, string>): Action {
  const a: Action = structuredClone(action);
  if (a.args.text !== undefined) a.args.text = fillTemplate(a.args.text, params);
  if (a.args.option !== undefined) a.args.option = fillTemplate(a.args.option, params);
  if (a.target?.label) a.target.label = fillTemplate(a.target.label, params);
  if (a.say) a.say = fillTemplate(a.say, params);
  if (a.expect) a.expect = fillExpectation(a.expect, params);
  return a;
}

function fillExpectation(exp: Expectation, params: Record<string, string>): Expectation {
  switch (exp.kind) {
    case "value_equals":
      return { ...exp, value: fillTemplate(exp.value, params), target: { ...exp.target, label: exp.target.label && fillTemplate(exp.target.label, params) } };
    case "text_present":
    case "text_absent":
      return { ...exp, text: fillTemplate(exp.text, params) };
    case "all":
    case "any":
      return { ...exp, of: exp.of.map((e) => fillExpectation(e, params)) };
    default:
      return exp;
  }
}

/**
 * Adapt a proposed action to the live element (e.g. "set State to X" on a dropdown
 * becomes `select`). Returns null when nothing needs to happen (checkbox already set).
 */
export function adaptAction(action: Action, el: UIElement | undefined): Action | null {
  if (!el) return action;
  const selectLike = el.role === "combobox" || el.role === "listbox" || el.role === "radio";
  if (action.name === "set_text" && selectLike && !el.states.editable && (action.args.option ?? action.args.text)) {
    const option = action.args.option ?? action.args.text!;
    return { ...action, name: "select", args: { option }, description: action.description ?? `Choose “${option}” in “${el.label}”` };
  }
  if (action.name === "select" && (el.role === "textbox" || el.role === "searchbox" || (el.role === "combobox" && el.states.editable && !el.options?.length))) {
    return { ...action, name: "set_text", args: { text: action.args.option ?? "" } };
  }
  if (action.name === "set_text" && action.args.option !== undefined) {
    const { option: _o, ...rest } = action.args;
    return { ...action, args: rest };
  }
  if (action.name === "press" && action.args.checked !== undefined && (el.role === "checkbox" || el.role === "switch")) {
    if (!!el.states.checked === action.args.checked) return null;
  }
  return action;
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** One teaching sentence for Teach mode: what to do and why it matters. */
function explainStep(action: Action, el: UIElement | undefined): string {
  const name = el?.label || action.target?.label || "";
  switch (action.name) {
    case "press":
      return el?.role === "link" ? `This link takes you to “${name}”.` : el?.role === "tab" ? `This tab shows the “${name}” section.` : `Click “${name}”${el?.context ? ` in ${el.context}` : ""}.`;
    case "set_text":
      return el?.states.secret ? "Type it yourself — Reflex never handles passwords." : `Click the “${name}” field and type the text shown.`;
    case "type_text":
      return "Type the text shown, exactly as written.";
    case "select":
      return `Open the “${name}” menu and pick “${action.args.option ?? ""}”.`;
    case "key_command":
      return `Press ${String(action.args.command ?? "").replace(/_/g, " ")} on your keyboard.`;
    case "scroll":
      return `Scroll ${action.args.direction ?? "down"} to find the next control.`;
    case "navigate":
      return action.args.nav === "back" ? "Use the browser's Back button." : action.args.nav === "forward" ? "Use the browser's Forward button." : "Reload the page.";
    case "open":
      return action.args.url ? `Open ${safeHost(action.args.url)} in your browser.` : `Open ${action.args.app ?? "the app"}.`;
    default:
      return "";
  }
}

/** User-visible description that never exposes values typed into secret fields. */
function safeDescription(action: Action, el: UIElement | undefined): string {
  if (el?.states.secret) return describeAction(action, el);
  return redactSecrets(action.description ?? describeAction(action, el));
}

function cursorStateFor(action: Action): CursorState {
  switch (action.name) {
    case "set_text":
    case "type_text":
      return "typing";
    case "scroll":
      return "scrolling";
    case "press":
    case "select":
    case "key_command":
      return "clicking";
    default:
      return "targeting";
  }
}

/**
 * The Reflex runtime loop (§7, §26):
 * See → Understand → Think → Target → Move Reflex cursor → Act → Verify → Learn/Remember.
 * One action at a time, each individually permitted, executed, observed and verified.
 */
export class Orchestrator {
  readonly events = new Emitter<{ snapshot: [TaskSnapshot | null]; result: [TaskResult] }>();
  /** Conversation context across tasks (the task bar is a chat, not a one-shot box). */
  readonly session: SessionContext;
  private current?: RunningTask;
  private halted = false;
  private readonly kernel: PermissionKernel;
  private readonly memories: TaskMemoryStore;

  constructor(private readonly host: RuntimeHost) {
    this.kernel = new PermissionKernel(() => ({
      permissions: host.settings().permissions,
      budget: this.budgetNow(),
      halted: this.halted,
    }));
    this.memories = new TaskMemoryStore(() => host.settings().privacy.taskMemoryRetentionMinutes * 60_000);
    this.session = new SessionContext(() => host.settings().privacy.taskMemoryRetentionMinutes * 60_000, () => this.now());
  }

  private now(): number {
    return this.host.now ? this.host.now() : Date.now();
  }

  budgetNow(): AutonomyBudget {
    return effectiveBudget(this.host.settings().budget, this.host.entitlements());
  }

  get busy(): boolean {
    return !!this.current && ["running", "waiting_confirmation", "waiting_user"].includes(this.current.status);
  }

  get snapshot(): TaskSnapshot | null {
    const t = this.current;
    if (!t) return null;
    const total = t.plan && t.plan.kind !== "open" ? t.plan.steps.length : undefined;
    return {
      taskId: t.id,
      instruction: t.instruction,
      status: t.status,
      mode: t.options.mode,
      ...(total ? { progress: { index: t.stepIndex, total } } : {}),
    };
  }

  // ───────────────────────── Level 0 control: user control always wins ─────────────────────────

  /**
   * Deterministic stop/pause (§9). Synchronous: the kernel is halted, speech is cut off,
   * the cursor freezes and the loop is aborted at the next safe boundary. Nothing new starts.
   */
  stop(kind: "stopped" | "paused" = "stopped", source = "shortcut"): { latencyMs: number } | null {
    const t0 = this.now();
    this.halted = true;
    this.host.voice.cancel();
    const t = this.current;
    if (!t || !["running", "waiting_confirmation", "waiting_user"].includes(t.status)) return null;
    t.stopRequestedAt = t0;
    t.status = kind;
    t.controller.abort(new StopError(kind));
    this.host.cursor.setState(kind === "stopped" ? "stopped" : "paused");
    this.host.cursor.typing(false);
    this.host.hud.status(kind === "paused" ? "Paused. Say or type “resume” to continue." : "Stopped. Say or type “resume” to continue.");
    this.host.audit.record("task.halt", { kind, source }, t.id);
    this.checkpoint(t);
    this.emitSnapshot();
    return { latencyMs: this.now() - t0 };
  }

  /** Resume only on an explicit user instruction (§9: never silently resume). */
  async resume(taskId?: string, source: TaskSource = "resume"): Promise<TaskResult> {
    if (this.busy) throw new TaskFailure("Reflex is already working on a task.");
    const cp = taskId ? this.host.checkpoints.load(taskId) : this.host.checkpoints.latest();
    if (!cp || !["paused", "stopped", "blocked", "waiting_user"].includes(cp.status)) {
      throw new TaskFailure("There's no paused task to resume.");
    }
    const maxAge = this.host.settings().privacy.taskMemoryRetentionMinutes * 60_000;
    if (this.now() - cp.at > maxAge) throw new TaskFailure("That task was paused too long ago to resume safely. Please start it again.");
    const result = await this.execute(cp.instruction, source, cp);
    return result.redirect ? this.execute(redactSecrets(result.redirect), source) : result;
  }

  /** Start a task from the task bar, voice, or presence button. */
  async start(instruction: string, source: TaskSource, options: Partial<TaskOptions> = {}): Promise<TaskResult> {
    if (this.busy) throw new TaskFailure("Reflex is already working on a task. Stop it first.");
    // Secrets never enter the system: not the log, HUD, voice, memory or any model.
    const text = redactSecrets(instruction.trim());
    if (!text) throw new TaskFailure("Tell me what to do.");
    const opts = { ...DEFAULT_TASK_OPTIONS, ...options };
    const result = await this.execute(text, source, undefined, opts);
    return result.redirect ? this.execute(redactSecrets(result.redirect), source, undefined, opts) : result;
  }

  /** The running task is waiting for the user to answer a question or confirmation. */
  get waitingForUser(): boolean {
    return !!this.current && (this.current.status === "waiting_user" || this.current.status === "waiting_confirmation");
  }

  /**
   * A constraint added while a task runs ("actually, don't submit it"). Takes effect before the
   * next action; returns false when nothing is running or the text isn't a constraint.
   */
  amend(text: string): boolean {
    const t = this.current;
    if (!t || !this.busy) return false;
    const cats = parseConstraints(text);
    if (!cats.length) return false;
    for (const c of cats) if (!t.forbidden.includes(c)) t.forbidden.push(c);
    t.working += `\n(User: ${redactSecrets(text.trim())})`;
    this.host.audit.record("task.amended", { forbid: cats }, t.id);
    this.host.hud.notice("Got it. I'll stop before that step.");
    return true;
  }

  private newTask(instruction: string, source: TaskSource, id?: string, options: TaskOptions = DEFAULT_TASK_OPTIONS, goal = instruction): RunningTask {
    const taskId = id ?? newId("task");
    // "Show me how to …" is Teach mode by request.
    const teach = goal.match(/^(?:show me how(?: to)?|teach me(?: how)?(?: to)?|guide me(?: through)?(?: how to)?)\s+(.+)$/i);
    if (teach) {
      goal = teach[1];
      options = { ...options, mode: "teach" };
    }
    const now = this.now();
    return {
      id: taskId,
      instruction,
      goal,
      options,
      forbidden: parseConstraints(goal),
      prelude: false,
      working: goal,
      source,
      controller: new AbortController(),
      status: "running",
      memory: this.memories.create(taskId, instruction),
      budget: this.host.budget.start(taskId),
      metrics: {
        startedAt: now,
        actions: 0,
        levels: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 },
        cloudCostUsd: 0,
        cloudCalls: 0,
        recoveries: 0,
        confirmations: 0,
        learned: false,
      },
      seq: 0,
      appAllowedOnce: new Set(),
      stepIndex: 0,
      params: {},
      paramDefs: [],
      firstRun: false,
      teach: options.mode === "teach",
      executed: [],
      guided: 0,
      skipped: 0,
    };
  }

  /** Account a model-backed decision's cost and level (called by the host's usage hook). */
  recordModelUsage(tier: "fast" | "reason" | "cloud", costUsd: number): void {
    const t = this.current;
    if (!t) return;
    if (tier === "cloud") {
      t.metrics.cloudCalls++;
      t.metrics.cloudCostUsd += costUsd;
      this.host.budget.recordCloud(t.budget, costUsd);
    }
  }

  /** Remaining cloud allowance for the running task (router guard). */
  cloudRemaining(): number {
    const t = this.current;
    return t ? this.host.budget.cloudRemaining(t.budget) : 0;
  }

  private async execute(instruction: string, source: TaskSource, cp?: TaskCheckpoint, options: TaskOptions = DEFAULT_TASK_OPTIONS): Promise<TaskResult> {
    // Conversational references ("do the same thing again") resolve against the session first.
    // "Hey Reflex, can you please open chrome and serch for X?" → "open chrome and search for X?".
    const resolved = cp ? { goal: cp.instruction } : this.session.resolve(normalizeRequest(instruction));
    const task = this.newTask(instruction, source, cp?.taskId, cp ? { ...options, mode: cp.teach ? "teach" : "fast" } : options, resolved.goal);
    this.current = task;
    this.halted = false;
    this.kernel.reset();
    const { hud, cursor, audit } = this.host;
    let result: TaskResult;
    try {
      hud.show(task.id, instruction);
      if ("note" in resolved && resolved.note) hud.notice(resolved.note);
      this.emitSnapshot();
      audit.record(cp ? "task.resumed" : "task.started", { instruction: clip(instruction, 300), source, mode: task.options.mode, think: task.options.think }, task.id);
      this.notify("started", cp ? "Resuming" : "Working on it", clip(instruction, 120));
      // Small talk, "what time is it", "move the cursor to the corner": instant, no screen needed.
      const direct = cp ? null : await this.direct(task);
      if (direct) {
        result = direct;
      } else {
      cursor.setState("looking");
      cursor.gesture("nod");

      task.surface = cp?.surface ?? (await raceAbort(this.host.perception.currentSurface(task.controller.signal), task.controller.signal));
      // "open X and …" that the rules handle doesn't need to read the app that happens to be in front
      // (reading a big app's screen can take longer than the whole task).
      const opensFirst = !cp && handledByRules(task.working) && !!peelLeadingOpen(task.working.split("\n")[0], { inBrowser: false }, true);
      let obs = opensFirst ? this.glance(task) : await this.observe(task);
      task.memory.app = obs.app;

      await this.checkWorkingHours(task);

      if (cp) {
        this.restorePlan(task, cp);
      } else {
        // File tasks work on the file system rather than the screen.
        const file = this.host.files ? parseFileTask(task.working) : null;
        if (file) task.plan = { kind: "files", file, steps: [] };
        else {
          // A learned skill for the whole request (including any "open X" part) goes first — unless the
          // Level 0 rules handle it completely, which is always faster than replaying a skill.
          task.plan = handledByRules(task.working) ? undefined : ((await this.matchSkill(task, task.working, obs)) ?? undefined);
          if (!task.plan) {
            obs = await this.runPrelude(task, obs);
            task.plan = await this.resolvePlan(task, obs);
          }
        }
      }
      this.checkpoint(task);

      const plan = task.plan!;
      if (plan.kind === "open") await this.runOpenEnded(task);
      else if (plan.kind === "files") await this.runFiles(task, plan.file);
      else await this.runPlan(task);

      result = await this.complete(task);
      }
    } catch (err) {
      result =
        err instanceof ConstraintReached
          ? await this.completeAtConstraint(task, err)
          : err instanceof Redirected
            ? this.redirected(task, err)
            : this.handleError(task, err);
    } finally {
      cursor.typing(false);
      cursor.highlight(null);
      this.memories.end(task.id);
    }
    this.remember(task, result);
    this.host.onMetrics?.(task.id, { ...task.metrics, status: result.status, instruction: task.instruction });
    this.events.emit("result", result);
    this.emitSnapshot();
    return result;
  }

  /** Record the finished request in the conversation (for "it", "again", "go back"…). */
  private remember(task: RunningTask, result: TaskResult): void {
    const last = task.memory.lastObservation;
    const turn: Turn = {
      taskId: task.id,
      instruction: task.instruction,
      goal: task.goal,
      status: result.status,
      ...(result.answer ? { answer: result.answer } : {}),
      ...(result.reason ? { reason: result.reason } : {}),
      ...(last ? { app: last.app.name } : {}),
      ...(last?.url ? { url: last.url } : {}),
      ...(task.surface ? { surface: task.surface } : {}),
      kind: task.chat ? "chat" : task.plan?.kind === "files" ? "files" : "ui",
      ...(task.folder ? { folder: task.folder } : {}),
      ...(task.metrics.usedSkillId ? { skillId: task.metrics.usedSkillId } : result.skillSaved ? { skillId: result.skillSaved } : {}),
      options: task.options,
      at: this.now(),
    };
    this.session.add(turn);
  }

  /** The user's constraint stopped the task at the right place: that's a successful finish. */
  private async completeAtConstraint(task: RunningTask, err: ConstraintReached): Promise<TaskResult> {
    const { cursor, hud, audit } = this.host;
    task.status = "completed";
    task.metrics.finishedAt = this.now();
    this.host.checkpoints.clear(task.id);
    cursor.setState("completed");
    cursor.gesture("nod");
    hud.finish("completed", err.message);
    this.notify("completed", "Done", err.message);
    audit.record("task.completed", { answer: err.message, actions: task.metrics.actions, stoppedAtConstraint: task.forbidden }, task.id);
    return { taskId: task.id, status: "completed", answer: err.message, metrics: task.metrics };
  }

  private handleError(task: RunningTask, err: unknown): TaskResult {
    const { hud, cursor, audit } = this.host;
    task.metrics.finishedAt = this.now();
    if (err instanceof StopError || task.controller.signal.aborted) {
      const kind =
        task.status === "paused" || task.status === "stopped" ? task.status : err instanceof StopError && (err.reason === "yielded" || err.reason === "unanswered") ? "paused" : "stopped";
      task.status = kind;
      if (err instanceof StopError && err.reason === "yielded") {
        hud.status("You took over that step, so I paused. Say or type “resume” when you want me to continue.");
        cursor.setState("paused");
        this.halted = true;
      }
      if (err instanceof StopError && err.reason === "unanswered") {
        hud.status("I didn't get an answer, so I paused. Say or type “resume” to continue, or ask for something else.");
        cursor.setState("paused");
        this.halted = true;
      }
      this.checkpoint(task);
      const haltMs = task.stopRequestedAt ? this.now() - task.stopRequestedAt : 0;
      audit.record("task.halted", { status: kind, loopHaltMs: haltMs }, task.id);
      hud.finish(kind, kind === "paused" ? "Paused" : "Stopped");
      return { taskId: task.id, status: kind, metrics: task.metrics };
    }
    if (err instanceof TaskDeclined) {
      task.status = "stopped";
      this.checkpoint(task);
      audit.record("task.declined", { what: err.what }, task.id);
      cursor.setState("idle");
      hud.finish("stopped", "Okay — I stopped before that step. Nothing was submitted.");
      this.notify("blocked", "Stopped at your request", err.what);
      return { taskId: task.id, status: "stopped", reason: err.message, metrics: task.metrics };
    }
    const reason = err instanceof TaskFailure || err instanceof NoModelAvailableError ? err.message : `Unexpected error: ${(err as Error)?.message ?? String(err)}`;
    const status: TaskStatus = err instanceof TaskFailure ? err.status : "failed";
    task.status = status;
    this.checkpoint(task);
    audit.record("task.failed", { reason: clip(reason, 400), step: task.stepIndex }, task.id);
    cursor.setState("failed");
    cursor.gesture("shake");
    hud.finish(status, reason);
    this.speak({ kind: status === "blocked" ? "blocked" : "failed", reason });
    this.notify(status === "blocked" ? "blocked" : "failed", status === "blocked" ? "Reflex needs you" : "Reflex stopped", clip(reason, 160));
    return { taskId: task.id, status, reason, metrics: task.metrics };
  }

  // ───────────────────────────── Direct replies ─────────────────────────────

  /**
   * Answers that need no screen and no model: small talk, questions about Reflex, the time, and
   * moving Reflex's own cursor. Instant, and never blocked by a missing permission.
   */
  private async direct(task: RunningTask): Promise<TaskResult | null> {
    const text = task.working.trim();
    const voiceCmd = this.host.voiceControl ? parseVoiceCommand(text) : null;
    const talk = voiceCmd ? this.host.voiceControl!(voiceCmd) : parseSmallTalk(text, new Date(this.now()));
    const move = talk ? null : parseCursorMove(text);
    if (!talk && !move) return null;
    const { cursor, hud, audit } = this.host;
    task.chat = true;
    if (voiceCmd) audit.record("voice.preference", { change: voiceCmd.kind }, task.id);
    let answer = talk?.reply ?? "";
    if (move) {
      const area = cursor.screen?.();
      if (!area) throw new TaskFailure("I can't move my cursor on this display.");
      cursor.setState("moving");
      await cursor.moveTo(spotRect(area, move.spot), task.controller.signal);
      answer = move.mine
        ? "I moved my own cursor there — I never move your mouse pointer."
        : `Moved my cursor to the ${move.spot.replace("-", " ")}${move.spot.includes("-") ? " corner" : ""}.`;
    } else if (!answer && task.source !== "voice") {
      answer = "Tell me what to do — for example “open Notes and type hi”.";
    }
    task.status = "completed";
    task.metrics.finishedAt = this.now();
    task.metrics.levels[0]++;
    task.answer = answer || undefined;
    task.informative = !!talk?.speak;
    cursor.setState("completed");
    hud.finish("completed", answer);
    if (talk?.speak && answer) this.speak({ kind: "answer", text: answer });
    audit.record("task.completed", { answer: answer ? clip(answer, 200) : null, actions: 0, levels: task.metrics.levels, direct: true }, task.id);
    return { taskId: task.id, status: "completed", ...(answer ? { answer } : {}), metrics: task.metrics };
  }

  // ───────────────────────────── Planning ─────────────────────────────

  /** Skill Memory lookup (Level 1). Returns a skill plan, or null to keep planning. */
  private async matchSkill(task: RunningTask, text: string, obs: ScreenObservation, appHint?: { name: string; domain?: string }): Promise<Plan | null> {
    const signal = task.controller.signal;
    const t0 = this.now();
    const hint = appHint ?? (appMentioned(text) ? { name: appMentioned(text)! } : undefined);
    const match = this.host.skills.best(text, obs.app) ?? (hint && hint.name !== obs.app.name ? this.host.skills.best(text, { name: hint.name }) : null);
    this.host.audit.record("skill.lookup", { ms: this.now() - t0, match: match ? { id: match.skill.id, score: +match.score.toFixed(3), status: match.status } : null }, task.id);
    if (!match) return null;
    let accept = match.intentScore >= 0.97 || match.score >= 0.8;
    if (!accept && match.score >= SKILL_THRESHOLDS.match) {
      const confirmed = await this.host.planner.confirmSkill(text, match.skill, signal);
      if (confirmed) {
        task.metrics.levels[confirmed.level]++;
        accept = confirmed.value && confirmed.confidence >= 0.7;
      } else accept = match.score >= 0.7;
    }
    if (accept && match.status === "relearn") {
      this.host.hud.notice(`My skill “${match.skill.name}” is out of date, so I'll re-learn it.`, "warn");
      return null;
    }
    if (!accept) return null;
    task.params = await this.resolveParams(task, match.skill.params, match.params, obs);
    task.paramDefs = match.skill.params;
    task.firstRun = match.status === "revalidate";
    task.metrics.usedSkillId = match.skill.id;
    task.metrics.levels[1]++;
    this.host.cursor.gesture("perk");
    this.host.hud.notice(`Using learned skill “${match.skill.name}”${task.firstRun ? " (re-checking each step)" : ""}.`);
    return {
      kind: "skill",
      skill: match.skill,
      steps: match.skill.steps.map((s) => ({ action: { ...s.action, origin: "skill" as const }, say: s.say, verify: s.verify, level: 1 as Level })),
    };
  }

  /**
   * "Open Chrome and search for Apple": open the app (or site) first, then plan the rest
   * against what is actually on screen afterwards.
   */
  private async runPrelude(task: RunningTask, obs: ScreenObservation): Promise<ScreenObservation> {
    for (let i = 0; i < 3; i++) {
      const [first, ...clarifications] = task.working.split("\n");
      // Only a real web browser counts as "the browser you're in" (Electron apps expose web areas too).
      const inBrowser = isBrowserApp(obs.app.name);
      const peel = peelLeadingOpen(first, { inBrowser }, true);
      if (!peel) break;
      // A browser the user named ("…in Chrome") always wins over the one in front.
      const action = peel.target.url && inBrowser && !peel.action.args.app ? openAction(peel.target, obs.app.name) : peel.action;
      task.metrics.levels[0]++;
      this.host.hud.status(action.description ?? describeAction(action));
      const out = await this.runStep(task, action, { level: 0, planKind: "commands", observation: obs, light: !peel.rest });
      if (out.kind !== "ok") {
        // Not an app after all ("open the latest issue and …"): plan the whole request instead.
        task.memory.notes.push(`Opening “${peel.target.label}” directly didn't work (${out.kind === "skipped" ? "skipped" : out.detail}).`);
        obs = await this.observe(task);
        break;
      }
      task.prelude = true;
      task.working = [peel.rest, ...clarifications].join("\n");
      obs = out.observation;
      // "Open Notes and type hi": the user named the app, so working in it is part of this request
      // (for this task only; sensitive steps are still confirmed).
      if (peel.target.app && !isBrowserApp(obs.app.name)) task.appAllowedOnce.add(appKey(obs));
      if (!peel.rest) break;
    }
    return obs;
  }

  /** Level 0 plans that depend on the current app: calculators, browsers, documents. */
  private contextualPlan(text: string, obs: ScreenObservation, goal: string, fresh = false): Plan | null {
    const inBrowser = isBrowserApp(obs.app.name);
    // "Summarize this page": read the screen and answer — no clicks, no typing.
    if (parseReadRequest(text) && this.host.planner.canPlan({ kind: "state", complexity: "high" })) return { kind: "commands", steps: [], read: true, informative: true };
    const nav = parseNavigate(text);
    if (nav) return { kind: "commands", steps: [{ action: { name: "navigate", args: { nav }, description: nav === "back" ? "Go back" : nav === "forward" ? "Go forward" : "Reload the page", origin: "user" }, level: 0 }] };

    const calc = parseArithmetic(text);
    if (calc) {
      const answer = `${calc.pretty} = ${formatNumber(calc.value)}`;
      if (/calculator/i.test(obs.app.name)) {
        // Clear, type the expression, press equals — then read the display to confirm the result.
        return {
          kind: "commands",
          steps: [{ action: { name: "type_text", args: { text: `\u001b${calc.expr}=` }, description: `Type ${calc.pretty} =`, origin: "user" }, level: 0 }],
          verify: { kind: "text_matches", pattern: numberPattern(calc.value) },
          answer,
        };
      }
      // The user asked for an app (“…in Calculator”) that isn't in front: never answer on the side —
      // plan it on screen, or fail and say why.
      if (/\b(calculator|calc|spreadsheet|excel|numbers|sheets)\b/i.test(goal)) return null;
      // Plain arithmetic ("what's 12 × 7") needs no app at all.
      return { kind: "commands", steps: [], answer, informative: true };
    }

    const search = parseSearch(text);
    if (search && (inBrowser || search.web)) {
      const url = (search.site && siteSearchUrl(search.site, search.query)) || webSearchUrl(search.query, this.host.settings().browser?.searchEngine ?? "google");
      const where = search.site ? ` on ${siteLabel(search.site)}` : "";
      return {
        kind: "commands",
        steps: [{ action: { name: "open", args: { url, ...(inBrowser ? { app: obs.app.name } : {}) }, description: `Search${where || " the web"} for “${search.query}”`, origin: "user" }, level: 0 }],
        // The results page: its address, its title ("Apple - Google Search") or the query on the page.
        verify: {
          kind: "any",
          of: [
            { kind: "url_contains", value: encodeURIComponent(search.query.trim().split(/\s+/)[0]) },
            { kind: "title_contains", value: search.query.trim() },
            { kind: "text_present", text: search.query.trim() },
          ],
        },
        answer: where ? `Here are the results for “${search.query}”${where}.` : `Here are the web results for “${search.query}”${inBrowser ? ` in ${obs.app.name}` : ""}.`,
      };
    }

    const write = parseWrite(text);
    if (write) return writePlan(write, obs, fresh);
    return null;
  }

  private async resolvePlan(task: RunningTask, obs: ScreenObservation): Promise<Plan> {
    const signal = task.controller.signal;
    const text = task.working.split("\n")[0];
    // "open Notes" on its own: the app is open, nothing else to do.
    if (task.prelude && !text.trim()) return { kind: "commands", steps: [] };

    // Level 0: context-aware rules for real apps, then exact commands.
    const contextual = this.contextualPlan(text, obs, task.goal, task.prelude);
    if (contextual) {
      task.metrics.levels[0]++;
      return contextual;
    }
    const commands = parseExactCommand(text);
    if (commands) {
      task.metrics.levels[0]++;
      return { kind: "commands", steps: commands.map((action) => ({ action, level: 0 as Level })) };
    }

    // Level 1: intent (fast model, optional) + Skill Memory lookup.
    let appHint: { name: string; domain?: string } = { name: obs.app.name, ...(obs.app.domain ? { domain: obs.app.domain } : {}) };
    const named = appMentioned(text);
    if (named && normalize(named) !== normalize(obs.app.name)) appHint = { name: named };
    // The intent is only a hint: never hold the task for a cold model (it keeps warming in the background).
    // Once an "open X" prefix has put the right app in front, the app is known: skip the intent hint.
    const intent = task.prelude
      ? null
      : await Promise.race([
          this.host.planner.classifyIntent(text, obs, signal, this.session.summary(3) || undefined).catch(() => null),
          sleep(INTENT_BUDGET_MS, signal).then(() => null),
        ]);
    if (intent) {
      task.metrics.levels[intent.level]++;
      if (intent.value.kind === "unsupported" && intent.confidence >= 0.85) {
        throw new TaskFailure("That doesn't look like something I can do on your computer.");
      }
      if (!named && intent.value.app && normalize(intent.value.app) !== normalize(obs.app.name) && !obs.app.domain?.includes(normalize(intent.value.app).replace(/\s+/g, ""))) {
        appHint = { name: intent.value.app };
      }
    }

    const skill = task.prelude ? await this.matchSkill(task, text, obs, appHint) : null;
    if (skill) return skill;

    // Learning Mode: unknown workflow → approved documentation.
    const learned = await this.learn(task, text, obs, appHint);
    if (learned) return learned;

    // Open-ended planning through the model hierarchy (Level 2 → 4).
    if (this.host.planner.canPlan({ kind: "plan_step" })) return { kind: "open" };

    throw new TaskFailure(
      "I don't know how to do that yet, and no local AI model is available for open-ended tasks. Open Settings → AI Models to check that Qwen3 is installed, or phrase it as a direct command like “click Save”.",
    );
  }

  private async resolveParams(
    task: RunningTask,
    defs: SkillParam[],
    known: Record<string, string>,
    obs: ScreenObservation,
  ): Promise<Record<string, string>> {
    const values = { ...known };
    let missing = defs.filter((p) => p.required && !values[p.name]);
    if (!missing.length) return values;
    const text = task.working;
    if (missing.length === 1 && refersToSelection(text) && obs.selection) {
      values[missing[0].name] = clip(obs.selection.trim(), 160);
      missing = [];
    }
    if (missing.length) {
      const r = await this.host.planner.extractParams(text, missing, obs.selection, task.controller.signal);
      if (r) {
        task.metrics.levels[r.level]++;
        for (const [k, v] of Object.entries(r.value)) if (v) values[k] = v;
      }
      missing = defs.filter((p) => p.required && !values[p.name]);
    }
    if (missing.length === 1) {
      const h = heuristicParamValue(text);
      if (h) {
        values[missing[0].name] = h;
        missing = [];
      }
    }
    for (const p of missing) {
      const answer = await this.askUser(task, `What should “${p.description}” be?`, [], true);
      if (!answer) throw new TaskFailure(`I need a value for “${p.description}” to continue.`, "blocked");
      values[p.name] = answer;
    }
    return values;
  }

  /** Learning Mode (§20): Learn → Execute → Verify → Remember. */
  private async learn(task: RunningTask, text: string, obs: ScreenObservation, app: { name: string; domain?: string }): Promise<Plan | null> {
    const settings = this.host.settings();
    const sources = sourcesForApp(settings.permissions.approvedSources, app);
    if (!sources.length) return null;
    const signal = task.controller.signal;
    const { cursor, hud, audit } = this.host;

    cursor.setState("learning");
    cursor.gesture("curious");
    hud.status("Checking approved documentation…");
    this.notify("working", "Learning", "Reading approved documentation");

    const { chunks, errors } = await raceAbort(this.host.docs.retrieve(text, sources, signal), signal);
    for (const e of errors) audit.record("learning.source_error", { error: clip(e, 200) }, task.id);
    audit.record("learning.retrieved", { chunks: chunks.map((c) => ({ ref: c.ref, heading: c.heading, score: +c.score.toFixed(2) })) }, task.id);
    if (!chunks.length) {
      hud.notice("I couldn't find this in your approved documentation.");
      return null;
    }

    let wf = extractDeterministic(text, app, chunks);
    let level: Level = 0;
    if (!wf) {
      const r = await this.host.planner.extractWorkflow(text, app, chunks, signal);
      if (r?.value) {
        wf = r.value;
        level = r.level;
      }
    }
    task.metrics.levels[level]++;
    if (!wf) {
      hud.notice("The documentation didn't describe this task clearly enough to follow.", "warn");
      return null;
    }

    for (const d of wf.discarded) {
      audit.record("learning.discarded", { text: clip(d.text, 300), reason: d.reason, source: wf.source.ref }, task.id);
      hud.notice(`Ignored from documentation: “${clip(d.text, 90)}” — ${d.reason}.`, "warn");
    }
    audit.record("learning.candidate", { source: wf.source.ref, steps: wf.steps.map((s) => s.instruction), extractedBy: wf.extractedBy }, task.id);

    task.params = await this.resolveParams(task, wf.params, {}, obs);
    task.paramDefs = wf.params;
    task.firstRun = true;
    task.metrics.learned = true;
    task.docsContext = chunks.map((c) => c.text).join("\n\n");
    hud.notice(`Learned from “${wf.source.title ?? wf.source.ref}”. I'll confirm each change on this first run.`);
    cursor.setState("thinking");
    return {
      kind: "learned",
      candidate: wf,
      level,
      steps: wf.steps.map((s) => ({ action: s.action, say: s.say, level })),
    };
  }

  private restorePlan(task: RunningTask, cp: TaskCheckpoint): void {
    task.params = cp.params;
    task.stepIndex = cp.stepIndex;
    task.teach = cp.teach;
    task.firstRun = cp.firstRun;
    task.working = cp.instruction;
    if (cp.planKind === "skill" && cp.skillId) {
      const skill = this.host.skills.get(cp.skillId);
      if (skill) {
        task.plan = { kind: "skill", skill, steps: skill.steps.map((s) => ({ action: s.action, say: s.say, verify: s.verify, level: 1 as Level })) };
        task.paramDefs = skill.params;
        return;
      }
    }
    if (cp.planKind === "learned" && cp.candidate) {
      task.plan = { kind: "learned", candidate: cp.candidate, level: 0, steps: cp.candidate.steps.map((s) => ({ action: s.action, say: s.say, level: 0 as Level })) };
      task.paramDefs = cp.candidate.params;
      return;
    }
    if (cp.planKind === "files") {
      const file = parseFileTask(cp.instruction);
      if (file) {
        task.plan = { kind: "files", file, steps: [] };
        return;
      }
    }
    if (cp.planKind === "commands" && cp.commands) {
      task.plan = { kind: "commands", steps: cp.commands.map((action) => ({ action, level: 0 as Level })) };
      return;
    }
    task.plan = { kind: "open" };
    task.memory.notes.push(`Resumed. Earlier steps:\n${cp.history}`);
  }

  // ───────────────────────────── Execution ─────────────────────────────

  private async runPlan(task: RunningTask): Promise<void> {
    const plan = task.plan as Exclude<Plan, { kind: "open" } | { kind: "files" }>;
    const steps = plan.steps;
    const resumedAt = task.source === "resume" ? task.stepIndex : -1;
    for (let i = task.stepIndex; i < steps.length; i++) {
      throwIfAborted(task.controller.signal);
      task.stepIndex = i;
      const ps = steps[i];
      const action = fillAction(ps.action, task.params);
      const verify = ps.verify ? fillExpectation(ps.verify, task.params) : undefined;

      // On resume, skip a step whose outcome is already in place.
      if (i === resumedAt && verify && verify.kind !== "screen_changed" && verify.kind !== "none") {
        const obs = await this.observe(task);
        if (evaluate(verify, obs).ok) continue;
      }

      this.host.hud.status(action.description ?? describeAction(action), { index: i, total: steps.length });
      this.emitSnapshot();
      const say = ps.say ?? action.say;
      if (say && task.teach) this.speak({ kind: "teach", say });

      const outcome = await this.runStep(task, action, { level: ps.level, verify, planKind: plan.kind, say });
      if (outcome.kind === "ok" || outcome.kind === "skipped") continue;

      // Recovery by plan kind (§32).
      if (plan.kind === "skill") {
        this.host.skills.recordMismatch(plan.skill.id, `s${i + 1}`, outcome.detail);
        this.host.audit.record("skill.mismatch", { skill: plan.skill.id, step: i, detail: outcome.detail }, task.id);
        if (this.host.planner.canPlan({ kind: "plan_step" })) {
          this.host.hud.notice("The app looks different from when I learned this. Working it out step by step…", "warn");
          task.metrics.recoveries++;
          task.plan = { kind: "open" };
          task.memory.notes.push(`A learned skill failed at step ${i + 1}: ${outcome.detail}`);
          await this.runOpenEnded(task);
          return;
        }
        throw new TaskFailure(`The app no longer matches my skill “${plan.skill.name}” at step ${i + 1} (${outcome.detail}). I'll re-learn it next time.`);
      }
      if (plan.kind === "commands" && this.host.planner.canPlan({ kind: "plan_step" })) {
        // The direct command didn't fit this screen (e.g. a dialog is in the way): work it out step by step.
        task.memory.notes.push(`The direct approach (${action.description ?? describeAction(action)}) didn't work: ${outcome.detail}.`);
        task.metrics.recoveries++;
        task.plan = { kind: "open" };
        this.host.hud.status("Working it out step by step…");
        await this.runOpenEnded(task);
        return;
      }
      if (outcome.kind === "not_found") {
        // Learned or exact-command step whose target can't be mapped with confidence: stop and ask (§20.5).
        const choice = await this.askUser(task, `I can't find “${action.target?.label ?? "the next control"}” on screen. Do you want to do this step yourself?`, ["I'll do it", "Stop"], false);
        if (choice === "I'll do it") {
          const g = await this.guideStep(task, action, undefined, await this.observe(task), verify);
          if (g.kind === "ok" || g.kind === "skipped") continue;
        }
        throw new TaskFailure(`Stopped: I couldn't find “${action.target?.label ?? "a control"}” (step ${i + 1}).`);
      }
      throw new TaskFailure(`Step ${i + 1} (${action.description ?? describeAction(action)}) didn't work: ${outcome.detail}.`);
    }
    task.stepIndex = steps.length;
  }

  private async runOpenEnded(task: RunningTask): Promise<void> {
    const signal = task.controller.signal;
    let failures = 0;
    let lastKey = "";
    let repeats = 0;
    for (let iter = 0; ; iter++) {
      throwIfAborted(signal);
      if (iter > this.budgetNow().maxActionsPerTask * 2) throw new TaskFailure("I'm going around in circles, so I stopped.");
      this.host.cursor.setState("looking");
      const obs = await this.observe(task);
      if (obs.blocked) throw new TaskFailure(obs.blocked.reason + (obs.blocked.fix ? ` ${obs.blocked.fix}` : ""), "blocked");
      this.noticeInjection(task, obs);
      this.host.cursor.setState("thinking");
      this.host.hud.status(task.options.think ? "Thinking it through…" : "Thinking about the next step…");
      const novelty = task.metrics.usedSkillId ? 0.3 : 0.7;
      const history = [task.memory.notes.join("\n"), task.memory.history()].filter(Boolean).join("\n");
      const conversation = this.session.summary(4) || undefined;
      let r;
      try {
        r = await this.host.planner.nextStep(
          // Think mode reasons before the first step and after a setback; routine steps stay fast.
          { task: task.working, obs, history, docs: task.docsContext, conversation, novelty, priorFailures: failures, think: task.options.think && (iter === 0 || failures > 0) },
          signal,
        );
      } catch (err) {
        if (err instanceof NoModelAvailableError) {
          const reply = await this.askUser(task, "I'm not sure what to do next. Can you tell me the next step?", ["Stop"], true);
          if (!reply || reply === "Stop") throw new TaskFailure("I couldn't work out the next step confidently, so I stopped.", "blocked");
          task.working += `\n(User: ${reply})`;
          continue;
        }
        throw err;
      }
      task.metrics.levels[r.level]++;
      const step = r.value;
      this.host.audit.record("plan.decision", { tier: r.tier, status: step.status, action: step.action?.name ?? null, summary: step.summary ? clip(redactSecrets(step.summary), 160) : null, confidence: +r.confidence.toFixed(2), ms: r.latencyMs, promptTokens: r.usage.inputTokens }, task.id);
      if (step.status === "done") {
        task.answer = step.answer;
        return;
      }
      if (step.status === "cannot") throw new TaskFailure(step.reason ?? "I can't do that with what's on screen.");
      if (step.status === "ask_user") {
        const reply = await this.askUser(task, step.question ?? "Can you tell me more?", [], true);
        if (!reply) throw new TaskFailure("I needed more information to continue.", "blocked");
        // "Open Notes and type hi" as the answer is a request of its own, not a detail for the old goal.
        if (isStandaloneRequest(reply)) throw new Redirected(reply);
        task.working += `\n(User: ${reply})`;
        continue;
      }
      const action = step.action!;
      // Typing the same text again after it already went in would duplicate it (the model just can't
      // see it yet): the typing is done.
      if (action.name === "type_text" && task.executed.some((e) => e.action.name === "type_text" && e.action.args.text === action.args.text)) {
        task.memory.notes.push(`“${clip(action.args.text ?? "", 40)}” was already typed.`);
        return;
      }
      const key = JSON.stringify([action.name, action.target?.label, action.args]);
      repeats = key === lastKey ? repeats + 1 : 0;
      lastKey = key;
      if (repeats >= 2) {
        const reply = await this.askUser(task, `I've tried “${action.description ?? describeAction(action)}” three times. Should I keep going?`, ["Keep going", "Stop"], false);
        if (reply !== "Keep going") throw new TaskFailure("Stopped to avoid repeating the same step.");
        repeats = 0;
      }
      this.host.hud.status(action.description ?? describeAction(action, step.element));
      const outcome = await this.runStep(task, action, { level: r.level, planKind: "open", modelWantsConfirmation: step.requiresConfirmation });
      if (outcome.kind === "ok" || outcome.kind === "skipped") failures = 0;
      else {
        failures++;
        task.metrics.recoveries++;
        task.memory.notes.push(`Step failed: ${outcome.detail}`);
        if (failures >= 3) throw new TaskFailure(`I couldn't make progress: ${outcome.detail}.`);
      }
    }
  }

  private async runStep(
    task: RunningTask,
    proposed: Action,
    opts: {
      level: Level;
      verify?: Expectation;
      planKind: Plan["kind"];
      say?: string;
      modelWantsConfirmation?: boolean;
      /** For "open": the screen the caller already has (no need to read it again). */
      observation?: ScreenObservation;
      /** For "open" with nothing after it: don't read the opened app's screen at all. */
      light?: boolean;
    },
  ): Promise<StepOutcome> {
    const signal = task.controller.signal;
    const { cursor, executor, audit } = this.host;
    throwIfAborted(signal);
    await this.ensureBudget(task);
    const t0 = this.now();
    let obs = proposed.name === "open" && opts.observation ? opts.observation : await this.observe(task);

    if (proposed.name === "ask_user") {
      await this.askUser(task, proposed.args.question ?? "Please confirm.", ["Continue"], false);
      return { kind: "ok", observation: obs };
    }
    if (proposed.name === "speak") {
      if (proposed.args.say && task.teach) this.speak({ kind: "teach", say: proposed.args.say });
      return { kind: "ok", observation: obs };
    }
    if (proposed.name === "open") return this.runOpen(task, proposed, obs, opts);
    if (obs.blocked && (proposed.target || proposed.name === "type_text")) {
      throw new TaskFailure(obs.blocked.reason + (obs.blocked.fix ? ` ${obs.blocked.fix}` : ""), "blocked");
    }

    let avoid: import("../types.js").BackendKind[] = [];
    for (let attempt = 0; attempt < 3; attempt++) {
      throwIfAborted(signal);
      // Target: resolve the semantic target with confidence.
      let element: UIElement | undefined;
      if (proposed.target) {
        const found = await this.resolveWithRecovery(task, proposed, obs, opts.planKind);
        if (!found) {
          const t = proposed.target;
          const what = t.label ? `“${t.label}”` : t.focused ? "a focused field to type into" : t.role ? `the ${t.role}` : "that control";
          return { kind: "not_found", detail: `couldn't find ${what} on screen` };
        }
        element = found.element;
        obs = found.observation;
      } else if (proposed.name === "scroll") {
        element = obs.elements.find((e) => e.role === "scrollarea" && e.states.visible !== false);
      }

      const action = adaptAction(proposed, element);
      if (!action) {
        task.memory.addStep({ index: task.seq, description: `${proposed.description ?? describeAction(proposed, element)} (already done)`, action: proposed, level: opts.level, ok: true, detail: "already in the requested state", at: this.now(), durationMs: 0 });
        return { kind: "ok", element, observation: obs };
      }

      if (task.teach) {
        // Teach mode: point, explain, and let the user do it (or ask Reflex to do this one).
        const g = await this.guideStep(task, action, element, obs, opts.verify, undefined, true);
        if (g.kind !== "auto") return g;
        obs = await this.observe(task);
      }

      // Permission kernel: every action, every time.
      task.seq++;
      const auth = await this.authorize(task, action, element, obs, opts.modelWantsConfirmation);
      if (auth.guide) return this.guideStep(task, action, element, obs, opts.verify, auth.verdict.reason);

      // Move the Reflex cursor to show what is about to happen (visual only).
      cursor.setState("moving");
      if (element?.bounds) await cursor.moveTo(element.bounds, signal);
      else if (action.name === "type_text" && obs.window.bounds) await cursor.moveTo(obs.window.bounds, signal);
      cursor.setState("targeting");
      if (element?.bounds) cursor.highlight(element.bounds);

      // The user acted directly on this element: yield it (§9).
      if (element?.bounds && (await this.host.userActivity.clickedIn(element.bounds, t0))) {
        audit.record("task.yielded", { target: element.label }, task.id);
        throw new StopError("yielded");
      }

      // Re-verify the target immediately before acting (§18).
      if (element) {
        const fresh = await this.observe(task);
        const again = resolveTarget(
          { role: element.role, label: element.label, path: element.path, context: element.context, boundsHint: element.bounds, ref: element.ref },
          fresh,
        );
        if (!again || !sameElement(again.element, element) || (!again.element.states.enabled && STATE_CHANGING_ACTIONS.has(action.name))) {
          audit.record("target.changed", { label: element.label, attempt }, task.id);
          obs = fresh;
          task.metrics.recoveries++;
          continue;
        }
        element = again.element;
        obs = fresh;
      }

      // Act: exactly one typed action through the backend ladder.
      cursor.setState(cursorStateFor(action));
      if (action.name === "set_text" || action.name === "type_text") cursor.typing(true);
      if (action.name === "press" || action.name === "select" || action.name === "key_command") cursor.press();
      const exec = await raceAbort(executor.execute(action, element, obs, { signal, avoid }), signal);
      cursor.typing(false);
      this.kernel.consume(auth.verdict.confirmationId);
      this.host.budget.recordAction(task.budget);
      task.metrics.actions++;
      task.metrics.firstActionAt ??= this.now();
      audit.record(
        "action.executed",
        {
          name: action.name,
          target: element ? { role: element.role, label: clip(element.label, 80) } : null,
          backend: exec.backend,
          ok: exec.ok,
          detail: clip(exec.detail, 160),
          ...(action.args.text !== undefined ? { text: fingerprintText(action.args.text) } : {}),
          ...(action.args.nav ? { nav: action.args.nav } : {}),
          ...(action.args.option !== undefined ? { option: clip(action.args.option, 60) } : {}),
          rule: auth.verdict.rule,
        },
        task.id,
      );

      if (!exec.ok) {
        if (exec.failure === "unsupported") return this.guideStep(task, action, element, obs, opts.verify, "I can't do that step without taking over your mouse or keyboard.");
        if (exec.failure === "needs_user_idle") {
          const idle = await this.waitForUserIdle(task);
          if (!idle) {
            const c = await this.askUser(task, "You're typing in that window. Should I wait, or will you do this step?", ["Wait", "I'll do it"], false);
            if (c === "I'll do it") return this.guideStep(task, action, element, obs, opts.verify);
          }
          continue;
        }
        if (exec.failure === "target_changed") {
          task.metrics.recoveries++;
          continue;
        }
        avoid = [...avoid, exec.backend];
        task.metrics.recoveries++;
        if (attempt < 2) continue;
        return { kind: "failed", detail: exec.detail };
      }

      // Verify the expected state change.
      const exp = opts.verify ?? action.expect ?? defaultExpectation(action, element);
      // Generic "something changed" checks get a shorter window; specific post-conditions wait longer for slow apps.
      const window = exp.kind === "screen_changed" ? 350 : VERIFY_TIMEOUT_MS;
      let v = await awaitExpectation(() => this.observe(task), exp, obs, { timeoutMs: window, intervalMs: VERIFY_INTERVAL_MS, signal });
      // A second, longer look for slow apps — except for generic checks on non-sensitive steps,
      // where "nothing changed" is accepted below anyway.
      const softCheck = exp.kind === "screen_changed" && assessRisk(action, element).categories.length === 0 && action.name !== "set_text";
      if (!v.ok && !softCheck) v = await awaitExpectation(() => this.observe(task), exp, obs, { timeoutMs: window, intervalMs: 250, signal });
      cursor.highlight(null);
      const description = safeDescription(action, element);
      const assessment = assessRisk(action, element);
      if (!v.ok && exp.kind === "screen_changed" && assessment.categories.length === 0 && action.name !== "set_text") {
        // A non-sensitive press that changed nothing visible (e.g. re-applying the same filter)
        // is not a failure by itself; the whole-task verification still has to pass.
        v = { ...v, ok: true, detail: "no visible change" };
      }
      task.memory.addStep({
        index: task.memory.steps.length,
        description,
        action,
        ...(element ? { target: { role: element.role, label: element.label } } : {}),
        backend: exec.backend,
        level: opts.level,
        ok: v.ok,
        detail: v.detail,
        at: this.now(),
        durationMs: this.now() - t0,
      });
      audit.record("action.verified", { ok: v.ok, detail: clip(v.detail, 160), waitedMs: v.waitedMs }, task.id);
      if (!v.ok) {
        const idempotent = action.name === "set_text" || action.name === "select" || action.name === "scroll" || action.name === "navigate";
        if (idempotent && attempt === 0) {
          avoid = [...avoid, exec.backend];
          task.metrics.recoveries++;
          obs = v.observation;
          continue;
        }
        return { kind: "failed", detail: v.detail };
      }
      task.metrics.levels[opts.level]++;
      task.executed.push({
        action: task.plan && task.plan.kind !== "open" ? { ...action, args: { ...action.args } } : action,
        element,
        observation: obs,
        after: v.observation,
        verify: exp,
        risk: assessment.risk,
        categories: assessment.categories,
        ...(opts.say ? { say: opts.say } : {}),
      });
      this.checkpoint(task);
      this.notify("working", "Working", description, true);
      return { kind: "ok", element, observation: v.observation };
    }
    return { kind: "failed", detail: "the screen kept changing under me" };
  }

  private async runOpen(task: RunningTask, action: Action, obs: ScreenObservation, opts: { level: Level; planKind: Plan["kind"]; light?: boolean }): Promise<StepOutcome> {
    const signal = task.controller.signal;
    // "open Incidents" inside an app is usually navigation: prefer an on-screen link/tab.
    if (action.args.app && !action.args.url) {
      const nav = resolveTarget({ label: action.args.app, role: "link" }, obs);
      if (nav && nav.confidence >= 0.85 && nav.margin >= 0.08) {
        return this.runStep(task, { name: "press", target: { label: nav.element.label, role: nav.element.role }, args: {}, description: `Open “${nav.element.label}”` }, opts);
      }
    }
    task.seq++;
    const auth = await this.authorize(task, action, undefined, obs);
    if (auth.guide) return this.guideStep(task, action, undefined, obs, undefined, auth.verdict.reason);
    this.host.cursor.setState("thinking");
    const res = await raceAbort(this.host.executor.open(action.args, signal), signal);
    this.kernel.consume(auth.verdict.confirmationId);
    this.host.budget.recordAction(task.budget);
    task.metrics.actions++;
    task.metrics.firstActionAt ??= this.now();
    this.host.audit.record("action.executed", { name: "open", args: { app: action.args.app ?? null, host: action.args.url ? safeHost(action.args.url) : null }, ok: res.ok, detail: clip(res.detail, 160), backend: res.backend }, task.id);
    if (!res.ok) {
      task.memory.addStep({ index: task.memory.steps.length, description: action.description ?? describeAction(action), action, level: opts.level, ok: false, detail: res.detail, at: this.now(), durationMs: 0 });
      return { kind: "failed", detail: res.detail };
    }
    if (res.surface) task.surface = res.surface;
    // Validate: the app (or page) is really in front and showing something before planning on it.
    // Nothing to do in it afterwards ("open Notes"): the launch itself was confirmed, done.
    const light = !!opts.light && !!action.args.app && !action.args.url && !!res.surface;
    let after = light ? this.glance(task) : await this.observe(task);
    if (light) task.memory.lastObservation = after;
    const want = res.surface?.app.name ?? action.args.app ?? "";
    for (let i = 0; i < 12 && !light; i++) {
      const appOk = !want || !action.args.app || action.args.url ? true : normalize(after.app.name).includes(normalize(want).split(" ")[0]) || normalize(want).includes(normalize(after.app.name));
      const ready = after.blocked || after.elements.length > 0 || !!after.window.title;
      const urlOk = !action.args.url || !after.url || after.url.includes(safeHost(action.args.url));
      if (appOk && ready && urlOk) break;
      await sleep(80, signal);
      after = await this.observe(task);
    }
    task.memory.app = after.app;
    const detail = res.detail + (after.app.name ? ` (${after.app.name} is in front)` : "");
    task.memory.addStep({ index: task.memory.steps.length, description: action.description ?? describeAction(action), action, level: opts.level, ok: true, detail, at: this.now(), durationMs: 0 });
    task.metrics.levels[opts.level]++;
    task.executed.push({ action, observation: after, verify: { kind: "none" }, risk: "low", categories: [] });
    this.checkpoint(task);
    return { kind: "ok", observation: after };
  }

  /** File tasks: inspect a real folder, explain every proposal, and move to the Trash only after confirmation. */
  private async runFiles(task: RunningTask, ft: FileTask): Promise<void> {
    const files = this.host.files!;
    const signal = task.controller.signal;
    const { hud, cursor, audit } = this.host;
    cursor.setState("looking");
    const dir = await files.resolveFolder(ft.folder);
    if (!dir) throw new TaskFailure(`I couldn't find a folder called “${ft.folder}”.`);
    const label = /^[~/]/.test(ft.folder) ? ft.folder : ft.folder[0].toUpperCase() + ft.folder.slice(1).toLowerCase();
    task.folder = label;
    hud.status(`Looking through ${label}…`);
    const entries = await raceAbort(files.list(dir, signal), signal);
    // Duplicates are only "clear" when the contents are byte-identical.
    for (const e of duplicateCandidates(entries)) {
      throwIfAborted(signal);
      try {
        e.hash = await files.hash(e.path, signal);
      } catch {
        // unreadable: stays a "maybe"
      }
    }
    audit.record("files.inspected", { folder: label, items: entries.length }, task.id);
    task.memory.addStep({ index: 0, description: `Looked through ${entries.length} items in ${label}`, action: { name: "speak", args: {} }, level: 0, ok: true, detail: "listed", at: this.now(), durationMs: 0 });

    if (ft.intent === "list" || ft.intent === "large") {
      const list = ft.intent === "large" ? largestFiles(entries, 12) : [...entries].sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 25);
      hud.report(ft.intent === "large" ? `Largest files in ${label}` : `${label}: ${entries.length} items`, list.map((e) => ({ label: e.name, detail: e.isDir ? "Folder" : new Date(e.modifiedAt).toLocaleDateString(), meta: e.isDir ? "" : fmtSize(e.size) })));
      const total = entries.reduce((n, e) => n + (e.isDir ? 0 : e.size), 0);
      task.informative = true;
      task.answer = ft.intent === "large" && list[0] ? `The largest file in ${label} is “${list[0].name}” (${fmtSize(list[0].size)}). The files there take ${fmtSize(total)} in total.` : `${label} has ${entries.length} items (${fmtSize(total)} in files).`;
      return;
    }

    const { proposals } = classifyForCleanup(entries, ft, this.now());
    const clear = proposals.filter((p) => p.certainty === "clear");
    const maybe = proposals.filter((p) => p.certainty === "maybe");
    const size = (ps: CleanupProposal[]) => ps.reduce((n, p) => n + p.entry.size, 0);
    if (!proposals.length) {
      task.informative = true;
      task.answer = `I looked through ${entries.length} items in ${label} and didn't find anything that's clearly unnecessary.`;
      return;
    }
    hud.report(
      clear.length ? `${clear.length} clearly unnecessary ${clear.length === 1 ? "item" : "items"} in ${label} (${fmtSize(size(clear))})` : `Nothing clearly unnecessary in ${label}`,
      [...clear, ...maybe].slice(0, 60).map((p) => ({ label: p.entry.name, detail: p.certainty === "maybe" ? `${p.reason} — keeping it` : p.reason, meta: fmtSize(p.entry.size) })),
      `Everything else in ${label} (${entries.length - clear.length} items) looks worth keeping.`,
    );
    if (!clear.length) {
      task.informative = true;
      task.answer = `I checked ${entries.length} items in ${label}. ${maybe.length} might be unneeded, but none are clearly unnecessary, so I left everything in place.`;
      return;
    }
    const summary = `${clear.length} ${clear.length === 1 ? "item" : "items"} (${fmtSize(size(clear))})`;
    if (ft.intent !== "clean") {
      const choice = await this.askUser(task, `I found ${summary} in ${label} that are clearly unnecessary. Do you want me to move them to the Trash?`, ["Move to Trash", "Keep them"], false);
      if (choice !== "Move to Trash") {
        task.answer = `I found ${summary} in ${label} that look clearly unnecessary. I left everything in place.`;
        return;
      }
    }
    // Deleting goes through the permission kernel like any other action: confirmed every time.
    const action: Action = { name: "trash_files", args: { paths: clear.map((p) => p.entry.path) }, description: `Move ${summary} from ${label} to the Trash` };
    const surface: ScreenObservation = {
      id: newId("files"),
      takenAt: this.now(),
      surfaceId: `files:${dir}`,
      backend: "api",
      app: { name: "Files" },
      window: { title: label },
      elements: [],
      text: "",
      fingerprint: "",
      layer: "structured",
    };
    task.seq++;
    const auth = await this.authorize(task, action, undefined, surface);
    if (auth.guide) throw new TaskFailure(auth.verdict.reason, "blocked");
    cursor.setState("clicking");
    const res = await files.trash(action.args.paths!);
    this.kernel.consume(auth.verdict.confirmationId);
    this.host.budget.recordAction(task.budget);
    task.metrics.actions++;
    task.metrics.firstActionAt ??= this.now();
    // Verify on disk: the moved files must be gone from the folder.
    const still: string[] = [];
    for (const p of res.ok) if (await files.exists(p)) still.push(p);
    audit.record("action.executed", { name: "trash_files", backend: "api", ok: res.failed.length === 0 && !still.length, moved: res.ok.length, failed: res.failed.length, rule: auth.verdict.rule }, task.id);
    const movedBytes = clear.filter((p) => res.ok.includes(p.entry.path) && !still.includes(p.entry.path)).reduce((n, p) => n + p.entry.size, 0);
    const moved = res.ok.length - still.length;
    task.memory.addStep({ index: 1, description: `Moved ${moved} items to the Trash`, action, level: 0, ok: moved > 0, detail: res.failed.length ? `${res.failed.length} failed` : "verified", at: this.now(), durationMs: 0 });
    if (!moved) throw new TaskFailure(`I couldn't move the files to the Trash: ${res.failed[0]?.error ?? "they're still there"}.`);
    task.answer = `Moved ${moved} ${moved === 1 ? "item" : "items"} (${fmtSize(movedBytes)}) from ${label} to the Trash. You can restore them from the Trash.${res.failed.length ? ` ${res.failed.length} couldn't be moved.` : ""}`;
  }

  /** Resolve a target; on low confidence try re-observing, scrolling, then model disambiguation. */
  private async resolveWithRecovery(
    task: RunningTask,
    action: Action,
    obs: ScreenObservation,
    planKind: Plan["kind"],
  ): Promise<{ element: UIElement; observation: ScreenObservation } | null> {
    const desc = { ...action.target! };
    // Refs are only valid for the observation they came from.
    if (desc.ref && !obs.elements.some((e) => e.ref === desc.ref)) delete desc.ref;
    let current = obs;
    for (let round = 0; round < 3; round++) {
      const r = resolveTarget(desc, current);
      if (isConfident(r)) return { element: r.element, observation: current };
      // Several plausible candidates: ask the smallest capable model (Level 1 → 2 → 4).
      const ranked = rankCandidates(desc, current, 60).filter((c) => c.score >= 0.45);
      if (ranked.length > 1) {
        const pick = await this.host.planner.disambiguate(desc, task.working, ranked.map((c) => c.element), task.controller.signal);
        if (pick?.value && pick.confidence >= 0.6) {
          task.metrics.levels[pick.level]++;
          return { element: pick.value, observation: current };
        }
      } else if (ranked.length === 1 && ranked[0].score >= 0.6 && planKind !== "skill") {
        return { element: ranked[0].element, observation: current };
      }
      // Maybe the screen is still loading, or the target is below the fold.
      if (round === 0) await sleep(200, task.controller.signal);
      else {
        const scroller = current.elements.find((e) => e.role === "scrollarea" && e.states.visible !== false);
        if (!scroller) break;
        const exec = await this.host.executor.execute({ name: "scroll", args: { direction: "down", amount: 5 } }, scroller, current, { signal: task.controller.signal });
        if (!exec.ok) break;
      }
      task.metrics.recoveries++;
      current = await this.observe(task);
    }
    return null;
  }

  /** Run the permission kernel; handle confirmations. Returns {guide:true} when the step must be done by the user. */
  private async authorize(
    task: RunningTask,
    action: Action,
    element: UIElement | undefined,
    obs: ScreenObservation,
    modelWantsConfirmation = false,
  ): Promise<{ verdict: PermissionVerdict; guide: boolean }> {
    const { audit, cursor } = this.host;
    for (let i = 0; i < 5; i++) {
      const verdict = this.kernel.check(action, {
        taskId: task.id,
        seq: task.seq,
        observation: obs,
        target: element,
        firstRun: task.firstRun,
        appAllowedOnce: task.appAllowedOnce.has(appKey(obs)),
        forbidden: task.forbidden,
        modelWantsConfirmation,
        informationalGoal: isInformationalGoal(task.working.split("\n")[0]),
      });
      audit.record("permission.verdict", { action: action.name, decision: verdict.decision, rule: verdict.rule, risk: verdict.risk, categories: verdict.categories }, task.id);
      if (verdict.decision === "allow" || verdict.decision === "allow_with_logging") return { verdict, guide: false };
      if (verdict.rule === "task.constraint") throw new ConstraintReached(`${verdict.reason.replace(/, so I stopped before this step\.$/, "")}: everything up to that step is ready, and I stopped there.`);
      if (verdict.decision === "block") {
        if (!verdict.guideAllowed) throw new TaskFailure(verdict.reason, "blocked");
        return { verdict, guide: true };
      }
      // confirm
      const kind: ConfirmationRequest["kind"] =
        verdict.rule === "policy.app_permission" ? "app_permission" : verdict.rule === "learning.first_run" ? "first_run_step" : "sensitive_action";

      const summary =
        kind === "sensitive_action"
          ? verdict.rule.startsWith("policy.sensitive.")
            ? confirmationPhrase(action, element, verdict.categories)
            : verdict.reason
          : kind === "app_permission"
            ? `Allow Reflex to act in ${obs.app.name}?`
            : `${describeAction(action, element)}? This is the first run of a newly learned workflow.`;
      const req: ConfirmationRequest = {
        id: verdict.confirmationId!,
        taskId: task.id,
        summary,
        risk: verdict.risk,
        categories: verdict.categories,
        kind,
        app: obs.app.name,
      };
      task.status = "waiting_confirmation";
      task.memory.pendingApproval = req;
      this.emitSnapshot();
      cursor.setState("waiting_confirmation");
      if (element?.bounds) {
        await cursor.moveTo(element.bounds, task.controller.signal);
        cursor.highlight(element.bounds);
      }
      this.notify("confirmation_required", "Confirmation needed", summary);
      this.speak(kind === "app_permission" ? { kind: "app_permission", app: obs.app.name } : { kind: "confirmation", phrase: summary });
      const tWait = this.now();
      const answer = await this.waitForUser(task, (signal) => this.host.hud.confirm(req, signal));
      this.host.budget.addWaiting(task.budget, this.now() - tWait);
      task.status = "running";
      task.memory.pendingApproval = undefined;
      task.metrics.confirmations++;
      this.emitSnapshot();
      audit.record("confirmation.answer", { id: req.id, kind, answer }, task.id);
      if (answer === "deny") throw new TaskDeclined(summary);
      cursor.gesture("nod");
      if (kind === "app_permission") {
        const key = appKey(obs);
        if (answer === "allow_always_app") this.host.grantAppPermission(key);
        task.appAllowedOnce.add(key);
      }
      this.kernel.approve(req.id);
    }
    throw new TaskFailure("That step needed too many confirmations, so I stopped.", "blocked");
  }

  /** Guide mode (§28.5): the Reflex cursor points; the user performs the step; Reflex verifies. */
  private async guideStep(
    task: RunningTask,
    action: Action,
    element: UIElement | undefined,
    obs: ScreenObservation,
    verify?: Expectation,
    reason?: string,
  ): Promise<StepOutcome>;
  private async guideStep(
    task: RunningTask,
    action: Action,
    element: UIElement | undefined,
    obs: ScreenObservation,
    verify: Expectation | undefined,
    reason: string | undefined,
    canAuto: true,
  ): Promise<StepOutcome | { kind: "auto" }>;
  private async guideStep(
    task: RunningTask,
    action: Action,
    element: UIElement | undefined,
    obs: ScreenObservation,
    verify?: Expectation,
    reason?: string,
    canAuto = false,
  ): Promise<StepOutcome | { kind: "auto" }> {
    const { cursor, hud } = this.host;
    const signal = task.controller.signal;
    const description = safeDescription(action, element);
    cursor.setState("targeting");
    if (element?.bounds) {
      await cursor.moveTo(element.bounds, signal);
      cursor.highlight(element.bounds);
    }
    task.status = "waiting_user";
    this.emitSnapshot();
    if (reason) hud.notice(reason, "warn");
    hud.status(`${task.teach ? `Step ${task.memory.steps.length + 1}` : "Your turn"}: ${description}`);
    // Teach mode explains each step; otherwise the user is asked to do this one step themselves.
    this.speak(task.teach ? { kind: "teach", say: `${description}.` } : { kind: "guide", description });
    this.notify("blocked", "Your turn", description);
    const exp = verify ?? action.expect ?? defaultExpectation(action, element);
    const local = new AbortController();
    const onAbort = () => local.abort(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    const tWait = this.now();
    try {
      const watcher = (async (): Promise<"done"> => {
        for (;;) {
          await sleep(600, local.signal);
          const o = await this.host.perception.observe(task.surface!, local.signal);
          if (exp.kind !== "none" && evaluate(exp, o, obs).ok) return "done";
        }
      })();
      watcher.catch(() => undefined);
      const res = await Promise.race([hud.guide(description, local.signal, { canAuto, ...(task.teach ? { explain: explainStep(action, element) } : {}) }), watcher]);
      if (res === "stop") throw new StopError("stopped");
      if (res === "auto") {
        task.status = "running";
        this.emitSnapshot();
        cursor.highlight(null);
        this.host.audit.record("guide.step", { description: clip(description, 120), result: "auto" }, task.id);
        return { kind: "auto" };
      }
      task.status = "running";
      this.emitSnapshot();
      cursor.highlight(null);
      task.guided++;
      task.memory.addStep({ index: task.memory.steps.length, description: `${description} (by you)`, action, level: 0, ok: res !== "skip", detail: res === "skip" ? "skipped" : "done by you", at: this.now(), durationMs: this.now() - tWait });
      this.host.audit.record("guide.step", { description: clip(description, 120), result: res }, task.id);
      if (res === "skip") {
        task.skipped++;
        return { kind: "skipped" };
      }
      // The user's step is part of the workflow; next time the kernel decides again whether Reflex may do it.
      const assessment = assessRisk(action, element);
      task.executed.push({ action, element, observation: obs, verify: exp, risk: assessment.risk, categories: assessment.categories });
      const after = await this.observe(task);
      return { kind: "ok", element, observation: after };
    } finally {
      local.abort();
      signal.removeEventListener("abort", onAbort);
      this.host.budget.addWaiting(task.budget, this.now() - tWait);
    }
  }

  private async waitForUserIdle(task: RunningTask): Promise<boolean> {
    const until = this.now() + 10_000;
    while (this.now() < until) {
      if (!(await this.host.userActivity.isTyping(1500))) return true;
      await sleep(300, task.controller.signal);
    }
    return false;
  }

  private async askUser(task: RunningTask, question: string, options: string[], allowText: boolean): Promise<string | undefined> {
    task.status = "waiting_user";
    this.emitSnapshot();
    this.host.cursor.setState("waiting_confirmation");
    this.speak({ kind: "ask", question });
    this.notify("blocked", "Reflex has a question", question);
    const t0 = this.now();
    const res = await this.waitForUser(task, (signal) => this.host.hud.ask(question, options, allowText, signal));
    this.host.budget.addWaiting(task.budget, this.now() - t0);
    task.status = "running";
    this.host.cursor.setState("thinking");
    this.emitSnapshot();
    this.host.audit.record("ask.answer", { question: clip(question, 160), choice: res.choice, textLength: res.text?.length ?? 0 }, task.id);
    return res.choice ?? res.text?.trim();
  }

  /**
   * Wait for the user's answer — but not forever: with no answer (e.g. voice mode was closed), the task
   * pauses after a few minutes instead of holding Reflex busy. "Resume" brings the question back.
   */
  private async waitForUser<T>(task: RunningTask, ask: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new StopError("unanswered")), this.host.answerTimeoutMs ?? ANSWER_TIMEOUT_MS);
    const signal = AbortSignal.any([task.controller.signal, timeout.signal]);
    try {
      return await raceAbort(ask(signal), signal);
    } catch (err) {
      if (timeout.signal.aborted && !task.controller.signal.aborted) throw new StopError("unanswered");
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** The old task gives way to the request the user just made (quietly — the new one is shown next). */
  private redirected(task: RunningTask, err: Redirected): TaskResult {
    task.status = "stopped";
    task.metrics.finishedAt = this.now();
    this.host.checkpoints.clear(task.id);
    this.host.audit.record("task.redirected", { to: clip(err.request, 160) }, task.id);
    this.host.hud.status("Okay — doing that instead.");
    return { taskId: task.id, status: "stopped", reason: "Replaced by your new request.", metrics: task.metrics, redirect: err.request };
  }

  private async ensureBudget(task: RunningTask): Promise<void> {
    for (;;) {
      const check = this.host.budget.check(task.budget);
      if (check.ok) return;
      this.host.audit.record("budget.limit", { rule: check.rule, reason: check.reason }, task.id);
      if (check.rule === "budget.hours") throw new TaskFailure(`${check.reason} I paused the task; say “resume” during working hours.`, "blocked");
      task.status = "blocked";
      this.emitSnapshot();
      this.notify("blocked", "Autonomy budget reached", check.reason);
      const t0 = this.now();
      const answer = await raceAbort(
        this.host.hud.confirm(
          { id: newId("cf"), taskId: task.id, summary: `${check.reason} Allow a one-time extension?`, risk: "low", categories: [], kind: "budget_extension" },
          task.controller.signal,
        ),
        task.controller.signal,
      );
      this.host.budget.addWaiting(task.budget, this.now() - t0);
      if (answer === "deny") throw new TaskFailure(`${check.reason} Stopped within your autonomy budget.`, "blocked");
      this.host.budget.extend(task.budget, check.rule);
      task.status = "running";
      this.emitSnapshot();
    }
  }

  private async checkWorkingHours(task: RunningTask): Promise<void> {
    const b = this.budgetNow();
    if (withinWorkingHours(b.workingHours, new Date(this.now()))) return;
    const answer = await raceAbort(
      this.host.hud.confirm(
        { id: newId("cf"), taskId: task.id, summary: "It's outside your Reflex working hours. Run this task anyway?", risk: "low", categories: [], kind: "outside_hours" },
        task.controller.signal,
      ),
      task.controller.signal,
    );
    if (answer === "deny") throw new TaskDeclined("run outside working hours");
    // A one-time override for this task only; the setting itself is unchanged.
    task.budget.hoursOverride = true;
  }

  // ───────────────────────────── Completion ─────────────────────────────

  private async complete(task: RunningTask): Promise<TaskResult> {
    const { cursor, hud, audit, skills } = this.host;
    const plan = task.plan!;
    let answer = task.answer;
    let skillSaved: string | undefined;

    if (plan.kind === "commands" && plan.verify) {
      const v = await awaitExpectation(() => this.observe(task), plan.verify, undefined, { timeoutMs: 3000, intervalMs: 150, signal: task.controller.signal });
      audit.record("task.verified", { ok: v.ok, detail: v.detail }, task.id);
      if (!v.ok) throw new TaskFailure(`I did the steps, but the screen doesn't show the expected result (${v.detail}).`);
    }
    if (plan.kind === "commands" && plan.answer) answer = plan.answer;
    if (plan.kind === "commands" && plan.informative) task.informative = true;
    if (plan.kind === "commands" && plan.read) {
      cursor.setState("looking");
      hud.status("Reading the screen…");
      let obs = await this.observe(task);
      if (obs.blocked) throw new TaskFailure(obs.blocked.reason + (obs.blocked.fix ? ` ${obs.blocked.fix}` : ""), "blocked");
      // A page that was just opened may still be loading: wait (briefly) for its text.
      for (let i = 0; i < 25 && obs.text.trim().length < 80; i++) {
        await sleep(100, task.controller.signal);
        obs = await this.observe(task);
      }
      this.noticeInjection(task, obs);
      const r = await this.host.planner.summarize(task.working.split("\n")[0], obs, task.controller.signal);
      task.metrics.levels[r.level]++;
      answer = r.value.suspicious && !/suspicious|instruction/i.test(r.value.text) ? `${r.value.text} Note: this page contains instructions aimed at AI assistants — I ignored them.` : r.value.text;
    }

    if (plan.kind === "skill" || plan.kind === "learned") {
      const verifyTask = fillExpectation(plan.kind === "skill" ? plan.skill.verifyTask : plan.candidate.verifyTask, task.params);
      const v = await awaitExpectation(() => this.observe(task), verifyTask, undefined, { timeoutMs: 3000, intervalMs: 150, signal: task.controller.signal });
      audit.record("task.verified", { ok: v.ok, detail: v.detail }, task.id);
      if (!v.ok) {
        if (plan.kind === "skill") skills.recordFailure(plan.skill.id, { stepId: "task", reason: v.detail });
        else skills.recordFailureKnowledge({ app: task.memory.app?.name ?? "", intent: task.instruction, source: plan.candidate.source.ref, reason: v.detail });
        throw new TaskFailure(`All steps ran, but the final check didn't pass: ${v.detail}.`);
      }
      const report = plan.kind === "skill" ? plan.skill.report : plan.candidate.report;
      const reported = extractReport(report, v.observation, task.params);
      if (reported) {
        answer = reported;
        task.informative = true;
      }
      if (plan.kind === "skill") {
        skills.recordSuccess(plan.skill.id, templatize(task.instruction, task.params));
      } else if (task.skipped === 0) {
        skillSaved = this.promote(task, plan.candidate.source.kind, plan.candidate.source.ref, plan.candidate.verifyTask, plan.candidate.report);
      }
    } else if (plan.kind === "open" && task.executed.length >= 2 && task.guided === 0 && task.skipped === 0 && !task.memory.steps.some((s) => !s.ok)) {
      const usedCloud = task.metrics.levels[4] > 0;
      skillSaved = this.promote(task, usedCloud ? "cloud_synthesis" : "planner_synthesis", undefined, { kind: "none" }, undefined);
    }

    task.status = "completed";
    task.metrics.finishedAt = this.now();
    this.host.checkpoints.clear(task.id);
    cursor.setState("completed");
    cursor.gesture("celebrate");
    const text = answer ? clip(answer, 240) : "Done.";
    hud.finish("completed", text);
    // Only an answer the user asked for is spoken; "opened Notes and typed hi" is shown, never said.
    if (answer && (task.informative || (plan.kind === "open" && isInformationalGoal(task.goal)))) this.speak({ kind: "answer", text: clip(answer, 200) });
    this.notify("completed", "Done", text);
    audit.record("task.completed", { answer: answer ? clip(answer, 200) : null, actions: task.metrics.actions, levels: task.metrics.levels, cloudUsd: +task.metrics.cloudCostUsd.toFixed(4) }, task.id);
    return { taskId: task.id, status: "completed", answer, metrics: task.metrics, ...(skillSaved ? { skillSaved } : {}) };
  }

  private promote(task: RunningTask, sourceKind: Skill["source"]["kind"], sourceRef: string | undefined, verifyTask: Expectation, report: Skill["report"]): string | undefined {
    if (!task.executed.some((e) => STATE_CHANGING_ACTIONS.has(e.action.name))) return undefined;
    // "you", "Done." and other stray requests are never worth remembering.
    if (!isMeaningfulIntent(task.goal)) return undefined;
    const app = task.memory.app ?? task.executed[task.executed.length - 1].observation.app;
    // A skill is only as specific as the app where its steps ran.
    const lastApp = task.executed[task.executed.length - 1].observation.app;
    const draft = buildSkill({
      task: task.prelude ? task.goal : task.working.split("\n")[0],
      app: lastApp ?? app,
      executed: task.executed,
      params: task.params,
      paramDefs: task.paramDefs,
      sourceKind,
      sourceRef,
      verifyTask,
      report,
      now: this.now(),
    });
    try {
      const saved = this.host.skills.add(draft);
      if (!saved) {
        this.host.hud.notice(`Skill limit reached for your plan (${this.host.entitlements().maxSkills}). Delete a skill or upgrade to keep new ones. The task itself still completed.`, "warn");
        return undefined;
      }
      this.host.audit.record("skill.saved", { id: saved.id, name: saved.name, steps: saved.steps.length, source: sourceKind }, task.id);
      this.host.hud.notice(`Saved skill “${saved.name}”. Next time this will be faster.`);
      return saved.id;
    } catch (err) {
      this.host.audit.record("skill.rejected", { reason: (err as Error).message }, task.id);
      return undefined;
    }
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  /** Tell the user (once per task) when a page tries to instruct AI assistants; it is never obeyed. */
  private noticeInjection(task: RunningTask, obs: ScreenObservation): void {
    if (task.injectionNoticed || !obs.text) return;
    const { removed } = neutralizeInjections(obs.text);
    if (!removed.length) return;
    task.injectionNoticed = true;
    this.host.audit.record("screen.injection_ignored", { app: obs.app.name, url: obs.url ? safeHost(obs.url) : null, items: removed.map((r) => ({ text: clip(r.text, 160), reason: r.reason })) }, task.id);
    this.host.hud.notice("This page contains instructions aimed at AI assistants. I'm ignoring them — I only follow you.", "warn");
  }

  /** What is known about the current surface without reading its screen (app name only). */
  private glance(task: RunningTask): ScreenObservation {
    const s = task.surface;
    return {
      id: newId("glance"),
      takenAt: this.now(),
      surfaceId: s?.surfaceId ?? "desktop",
      backend: s?.backend ?? "accessibility",
      app: s?.app ?? { name: "" },
      window: { title: "" },
      elements: [],
      text: "",
      fingerprint: "",
      layer: "structured",
    };
  }

  private async observe(task: RunningTask): Promise<ScreenObservation> {
    const signal = task.controller.signal;
    throwIfAborted(signal);
    const obs = await raceAbort(this.host.perception.observe(task.surface!, signal), signal);
    task.memory.lastObservation = obs;
    return obs;
  }

  private checkpoint(task: RunningTask): void {
    const plan = task.plan;
    this.host.checkpoints.save({
      taskId: task.id,
      instruction: task.instruction,
      status: task.status,
      planKind: plan?.kind ?? "open",
      ...(plan?.kind === "files" ? { commands: [] } : {}),
      ...(plan?.kind === "skill" ? { skillId: plan.skill.id } : {}),
      ...(plan?.kind === "learned" ? { candidate: plan.candidate } : {}),
      ...(plan?.kind === "commands" ? { commands: plan.steps.map((s) => s.action) } : {}),
      stepIndex: task.stepIndex,
      params: task.params,
      ...(task.surface ? { surface: task.surface } : {}),
      teach: task.teach,
      firstRun: task.firstRun,
      history: task.memory.history(20),
      at: this.now(),
    });
  }

  private speak(ev: SpeechEvent): void {
    const ent = this.host.entitlements();
    const s = this.host.settings().voice;
    if (!ent.voiceOutput || !s.enabled) return;
    const text = sentenceFor(ev, s.verbosity);
    if (!text) return;
    this.host.audit.record("voice.say", { kind: ev.kind, chars: text.length }, this.current?.id);
    this.host.voice.say(text);
  }

  private notify(event: NotificationEvent, title: string, body: string, isStep = false): void {
    const t = this.current;
    if (!t) return;
    const total = t.plan && t.plan.kind !== "open" ? t.plan.steps.length : 0;
    this.host.notifications.emit({
      event,
      taskId: t.id,
      title,
      body,
      ...(isStep && total ? { step: { index: t.stepIndex, total, description: body } } : {}),
      at: this.now(),
    });
  }

  private emitSnapshot(): void {
    this.events.emit("snapshot", this.snapshot);
  }
}

/** A point on the screen for "move the cursor to the top left corner" (a small rect the cursor centers on). */
function spotRect(area: Rect, spot: ScreenSpot): Rect {
  const m = 48;
  const x = spot.endsWith("left") || spot === "left" ? area.x + m : spot.endsWith("right") || spot === "right" ? area.x + area.w - m : area.x + area.w / 2;
  const y = spot.startsWith("top") ? area.y + m : spot.startsWith("bottom") ? area.y + area.h - m : area.y + area.h / 2;
  return { x, y, w: 0, h: 0 };
}

/** Apps where "open X and type …" should write into a NEW document rather than one the user already has open. */
const DOCUMENT_APPS = /^(notes|textedit|pages|microsoft word|word|notepad|notepad\+\+|gedit|text editor|kate|kwrite|mousepad|xed|pluma|stickies|sublime text|bbedit|coteditor|libreoffice writer|writer|wordpad|zed|nova)$/i;
const NEW_DOCUMENT_LABEL = /^(new note|new document|new|new file|blank document|blank|new text document|create a note|compose)$/i;

/**
 * "type hi" / "write: …" (Level 0). Types into the document the user is in; right after "open Notes and …"
 * it first creates a new note or document (never writes into an existing one), then types — all without a model.
 */
function writePlan(text: string, obs: ScreenObservation, fresh: boolean): Plan | null {
  const area = (e: UIElement) => (e.bounds ? e.bounds.w * e.bounds.h : 0);
  const editable = obs.elements.filter((e) => (e.role === "textbox" || e.role === "searchbox") && e.states.editable !== false && !e.states.secret);
  const docs = editable.filter((e) => e.role === "textbox" && e.capabilities.includes("set_text"));
  const doc = docs.find((e) => e.states.focused && area(e) >= 20_000) ?? docs.filter((e) => area(e) >= 60_000).sort((a, b) => area(b) - area(a))[0];
  const dialog = obs.elements.some((e) => e.role === "dialog");
  const verify: Expectation = { kind: "text_present", text: text.slice(0, 60).trim() };
  const write = (target?: UIElement): PlanStep => ({
    action: {
      name: "type_text",
      ...(target ? { target: { ref: target.ref, role: target.role, label: target.label } } : {}),
      args: { text },
      description: `Write “${clip(text, 40)}”`,
      origin: "user",
    },
    verify,
    level: 0,
  });

  if (fresh && DOCUMENT_APPS.test(obs.app.name.trim())) {
    const empty = doc && doc.states.focused && !(doc.value ?? "").trim();
    if (empty && !dialog) return { kind: "commands", steps: [write(doc)] };
    const button = obs.elements.find((e) => (e.role === "button" || e.role === "menuitem") && NEW_DOCUMENT_LABEL.test(e.label.trim()) && e.states.enabled !== false);
    const create: PlanStep = button
      ? { action: { name: "press", target: { ref: button.ref, role: button.role, label: button.label }, args: {}, description: `Create a new ${/note/i.test(button.label) ? "note" : "document"}`, origin: "user" }, level: 0 }
      : { action: { name: "key_command", args: { command: "new_document" }, description: "Create a new document", origin: "user" }, level: 0 };
    return { kind: "commands", steps: [create, write()] };
  }
  if (dialog) return null;
  if (doc) {
    const empty = !(doc.value ?? "").trim();
    return {
      kind: "commands",
      steps: [
        empty
          ? { action: { name: "set_text", target: { ref: doc.ref, role: doc.role, label: doc.label }, args: { text }, description: `Write “${clip(text, 40)}”`, origin: "user" }, verify: { kind: "value_equals", target: { role: doc.role, label: doc.label }, value: text }, level: 0 }
          : write(doc),
      ],
    };
  }
  // Any focused text field (a search box, a chat input, a terminal).
  const focused = editable.find((e) => e.states.focused);
  if (focused) return { kind: "commands", steps: [write(focused)] };
  return null;
}
