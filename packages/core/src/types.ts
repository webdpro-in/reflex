/**
 * Reflex core contracts (Master Project Document v4, Parts III–IV).
 *
 * Everything that crosses a component boundary is typed here: screen
 * observations, semantic targets, typed action primitives, verification
 * expectations, skills, decisions, the autonomy budget and notifications.
 */

// ───────────────────────────── Geometry & platform ─────────────────────────────

export type Platform = "macos" | "windows" | "linux";

/** Rectangle in global screen coordinates (device-independent pixels). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Point {
  x: number;
  y: number;
}

// ───────────────────────────── Perception ─────────────────────────────

/**
 * Execution backends in ladder order (§28). Level 1 is the most semantic.
 * `guide` is Guide mode: the user performs the step with their own cursor.
 */
export type BackendKind = "api" | "dom" | "accessibility" | "window_events" | "guide";

export const BACKEND_LEVEL: Record<BackendKind, number> = {
  api: 1,
  dom: 2,
  accessibility: 3,
  window_events: 4,
  guide: 5,
};

/** Normalized semantic roles shared by every perception source. */
export type Role =
  | "button"
  | "link"
  | "textbox"
  | "searchbox"
  | "checkbox"
  | "radio"
  | "switch"
  | "combobox"
  | "listbox"
  | "option"
  | "menu"
  | "menuitem"
  | "menubar"
  | "tab"
  | "tablist"
  | "row"
  | "cell"
  | "columnheader"
  | "table"
  | "list"
  | "listitem"
  | "tree"
  | "treeitem"
  | "heading"
  | "text"
  | "image"
  | "slider"
  | "spinbutton"
  | "scrollarea"
  | "toolbar"
  | "dialog"
  | "alert"
  | "group"
  | "window"
  | "form"
  | "navigation"
  | "status"
  | "other";

/** Semantic actions an element supports through its backend. */
export type ElementCapability =
  | "press"
  | "set_text"
  | "select"
  | "scroll"
  | "toggle"
  | "expand"
  | "hover"
  | "focus"
  | "show_menu"
  | "key_command";

export interface ElementStates {
  enabled: boolean;
  visible?: boolean;
  focused?: boolean;
  selected?: boolean;
  checked?: boolean;
  expanded?: boolean;
  editable?: boolean;
  required?: boolean;
  /** Password / secret field. Values are never read, logged, spoken, or stored. */
  secret?: boolean;
}

/** One interactive or informative element on screen, from any perception layer. */
export interface UIElement {
  /** Backend handle, valid only within the observation generation that produced it. */
  ref: string;
  role: Role;
  /** Accessible name. */
  label: string;
  value?: string;
  description?: string;
  placeholder?: string;
  states: ElementStates;
  /** Global DIP screen rectangle, when known. */
  bounds?: Rect;
  capabilities: ElementCapability[];
  /** Semantic path, e.g. `window/form[New incident]/textbox[Short description]`. */
  path: string;
  /** Options for select-like elements, when the backend can enumerate them. */
  options?: string[];
  /** Nearest heading / group label, used for disambiguation. */
  context?: string;
  depth: number;
}

export interface AppContext {
  name: string;
  bundleId?: string;
  pid?: number;
  version?: string;
  /** Web instance / domain, e.g. `acme.service-now.com`. */
  domain?: string;
}

export interface ScreenObservation {
  id: string;
  takenAt: number;
  /** Identifies the perceived surface (e.g. `dom:practice`, `ax:pid:412`, `ext:tab:7`). */
  surfaceId: string;
  backend: BackendKind;
  app: AppContext;
  window: { title: string; bounds?: Rect };
  url?: string;
  elements: UIElement[];
  /** Short visible text summary (headings, status lines) for verification and reporting. */
  text: string;
  /** The user's current text selection, if the surface exposes it. */
  selection?: string;
  /** Stable hash of the semantic content; equal fingerprints mean "unchanged screen". */
  fingerprint: string;
  /** Perception layer that produced the elements. */
  layer: "structured" | "ocr" | "vision";
  /**
   * Set when the surface can't be perceived (e.g. macOS Accessibility permission missing).
   * The orchestrator stops with `reason` instead of planning on an empty screen.
   */
  blocked?: { reason: string; fix?: string };
  /**
   * Window screenshot (Reflex overlay excluded) when structured UI data was insufficient.
   * Only ever sent to the cloud tier for vision (Pro); never logged or stored.
   */
  image?: { mediaType: "image/png" | "image/jpeg"; dataBase64: string };
}

// ───────────────────────────── Targets & actions ─────────────────────────────

/** Semantic identity of a UI target (§18). Never a raw coordinate alone. */
export interface TargetDescriptor {
  /** Resolved backend handle (only meaningful for the observation it came from). */
  ref?: string;
  role?: Role;
  label?: string;
  /** Match against an element's context (section heading / group). */
  context?: string;
  /** Pick the n-th of equally matching candidates (0-based, reading order). */
  index?: number;
  path?: string;
  /** The element that currently has keyboard focus inside the target surface. */
  focused?: boolean;
  /** Visual fallback hint only; never used on its own. */
  boundsHint?: Rect;
}

export interface ResolvedTarget {
  element: UIElement;
  confidence: number;
  /** Score gap to the runner-up; small margins mean ambiguity. */
  margin: number;
  candidates: number;
  descriptor: TargetDescriptor;
}

/** Allowed named keyboard commands (§27). Always delivered to a validated target, never global. */
export const KEY_COMMANDS = [
  "submit",
  "enter",
  "escape",
  "select_all",
  "tab_next",
  "tab_prev",
  "arrow_up",
  "arrow_down",
  "arrow_left",
  "arrow_right",
  "page_up",
  "page_down",
  "home",
  "end",
  "delete_backward",
  "undo",
  /** A new blank document/note in the current app (through its own File menu, never global keys). */
  "new_document",
] as const;
export type KeyCommand = (typeof KEY_COMMANDS)[number];

/** Typed action primitives (§27). Each is the smallest unit the kernel and verifier reason about. */
export const ACTION_NAMES = [
  "move_reflex_cursor",
  "hover",
  "press",
  "set_text",
  "key_command",
  "scroll",
  "select",
  "open",
  "type_text",
  "navigate",
  "trash_files",
  "speak",
  "ask_user",
] as const;
export type ActionName = (typeof ACTION_NAMES)[number];

/** Browser history navigation for `navigate`. */
export type NavCommand = "back" | "forward" | "reload";

export interface ActionArgs {
  /** set_text: the text. May contain `{{param}}` templates inside skills. */
  text?: string;
  /** press variants. */
  variant?: "primary" | "secondary" | "double";
  /** key_command. */
  command?: KeyCommand;
  /** scroll. */
  direction?: "up" | "down" | "left" | "right";
  amount?: number;
  /** select. */
  option?: string;
  /** open: URL (allowlisted) or application name. With both, the URL opens in that app (a browser). */
  url?: string;
  app?: string;
  /** navigate: browser history command. */
  nav?: NavCommand;
  /** trash_files: absolute paths to move to the Trash (recoverable). */
  paths?: string[];
  /** speak. */
  say?: string;
  /** ask_user. */
  question?: string;
  askKind?: "confirm" | "value" | "user_step";
  /** toggle/check semantics for checkboxes: desired state. */
  checked?: boolean;
}

export interface Action {
  name: ActionName;
  target?: TargetDescriptor;
  args: ActionArgs;
  /** Expected post-action state. */
  expect?: Expectation;
  /** One short sentence Reflex may speak for this step (voice policy decides). */
  say?: string;
  /** Planner's human-readable description of the step, shown on the HUD. */
  description?: string;
  /** Planner confidence in this proposal (0..1). */
  confidence?: number;
  /**
   * Where the action came from. "user" = parsed directly from the user's own words (e.g. the site in
   * "go to GitHub"); "planner" = proposed by a model from what's on screen; "skill" = replayed.
   * Only user-originated navigation skips the unlisted-website confirmation.
   */
  origin?: "user" | "planner" | "skill";
}

/** Actions that change application state and therefore always pass verification. */
export const STATE_CHANGING_ACTIONS: ReadonlySet<ActionName> = new Set([
  "press",
  "set_text",
  "type_text",
  "key_command",
  "select",
  "open",
  "trash_files",
]);

// ───────────────────────────── Verification ─────────────────────────────

export type Expectation =
  | { kind: "none" }
  | { kind: "screen_changed" }
  | { kind: "element_present"; target: TargetDescriptor }
  | { kind: "element_absent"; target: TargetDescriptor }
  | { kind: "value_equals"; target: TargetDescriptor; value: string }
  | {
      kind: "state";
      target: TargetDescriptor;
      state: "checked" | "selected" | "expanded" | "focused" | "enabled";
      value: boolean;
    }
  | { kind: "text_present"; text: string }
  | { kind: "text_absent"; text: string }
  /** Case-insensitive regular expression over visible text. */
  | { kind: "text_matches"; pattern: string }
  | { kind: "url_contains"; value: string }
  | { kind: "title_contains"; value: string }
  | { kind: "all"; of: Expectation[] }
  | { kind: "any"; of: Expectation[] };

/** How to extract the answer to report when a task completes. */
export type ResultReport =
  | { kind: "text_pattern"; pattern: string; template: string }
  | { kind: "count"; target: TargetDescriptor; template: string }
  | { kind: "static"; template: string };

// ───────────────────────────── Risk & permissions ─────────────────────────────

export const RISK_LEVELS = ["none", "low", "medium", "high", "critical"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export function riskRank(level: RiskLevel): number {
  return RISK_LEVELS.indexOf(level);
}

/** Sensitive action categories that always require confirmation (§29). */
export type SensitiveCategory =
  | "delete"
  | "payment"
  | "external_message"
  | "account_change"
  | "submit"
  | "credential"
  | "data_export"
  | "install"
  | "permission_change"
  | "publish";

export type PermissionDecision = "allow" | "allow_with_logging" | "confirm" | "block";

export interface PermissionVerdict {
  decision: PermissionDecision;
  risk: RiskLevel;
  categories: SensitiveCategory[];
  /** Machine-readable rule id, e.g. `policy.read_only`, `budget.risk`. */
  rule: string;
  /** Plain-language reason shown on the HUD. */
  reason: string;
  /** When blocked: can the user perform this step themselves in Guide mode? */
  guideAllowed: boolean;
  /** For `confirm`: one-time confirmation id, bound to exactly this action. */
  confirmationId?: string;
}

// ───────────────────────────── Autonomy budget ─────────────────────────────

export interface WorkingHours {
  enabled: boolean;
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** "HH:MM" 24h local time. */
  start: string;
  end: string;
}

/** User-set limits on how far Reflex may go on its own (Part IV §29.1). */
export interface AutonomyBudget {
  maxTaskMinutes: number;
  maxActionsPerTask: number;
  maxCloudSpendPerTaskUsd: number;
  maxCloudSpendPerDayUsd: number;
  /** Highest risk level Reflex may act at. Riskier steps go to Guide mode. */
  maxRiskLevel: RiskLevel;
  /** App names / domains Reflex may act in. `["*"]` means all apps permitted by policy. */
  allowedApps: string[];
  workingHours: WorkingHours;
}

// ───────────────────────────── Plans & entitlements ─────────────────────────────

export type PlanId = "free" | "pro";

export interface Entitlements {
  plan: PlanId;
  voiceInput: boolean;
  voiceOutput: boolean;
  voiceSelection: boolean;
  wakePhrase: boolean;
  cloudReasoning: boolean;
  advancedLearning: boolean;
  maxSkills: number;
  maxTaskMinutesCap: number;
  maxActionsPerTaskCap: number;
  perStepDesktopNotifications: boolean;
  notificationSounds: boolean;
  /** Post-MVP. Always false in v1. */
  reflexLive: boolean;
}

// ───────────────────────────── Skills & learning ─────────────────────────────

export interface SkillParam {
  name: string;
  description: string;
  required: boolean;
  example?: string;
}

export interface SkillStep {
  id: string;
  action: Action;
  risk: RiskLevel;
  categories: SensitiveCategory[];
  /** Verification for this step. */
  verify: Expectation;
  /** Visual fallback hints captured from the last successful run. */
  visualHint?: { boundsHint?: Rect };
  /** Speak when this step starts (e.g. "Applying the filter now."). */
  say?: string;
}

export interface SkillFailure {
  stepId: string;
  reason: string;
  recovery?: string;
  at: number;
}

export type SkillSourceKind =
  | "documentation"
  | "demonstration"
  | "cloud_synthesis"
  | "planner_synthesis"
  | "user_defined"
  | "builtin";

export interface Skill {
  id: string;
  name: string;
  app: { name: string; domain?: string; bundleId?: string; version?: string };
  intent: { label: string; normalized: string; examples: string[] };
  params: SkillParam[];
  steps: SkillStep[];
  verifyTask: Expectation;
  report?: ResultReport;
  failures: SkillFailure[];
  confidence: number;
  successCount: number;
  failureCount: number;
  lastSuccessAt?: number;
  lastUsedAt?: number;
  source: { kind: SkillSourceKind; ref?: string; learnedAt: number };
  enabled: boolean;
  createdAt: number;
  updatedAt: number;
  schemaVersion: 1;
}

export interface CandidateStep {
  /** Original text from the source, kept for audit. */
  instruction: string;
  action: Action;
  say?: string;
}

/** A procedure extracted during Learning Mode, not yet verified (Appendix A). */
export interface CandidateWorkflow {
  app: { name: string; domain?: string };
  intent: string;
  steps: CandidateStep[];
  params: SkillParam[];
  verifyTask: Expectation;
  report?: ResultReport;
  source: { kind: SkillSourceKind; ref: string; title?: string };
  /** Content from the source that was discarded as out-of-scope or as an injected instruction. */
  discarded: { text: string; reason: string }[];
  extractedBy: ModelTier;
}

export interface ApprovedSource {
  id: string;
  kind: "url_prefix" | "local_path" | "in_app_help";
  value: string;
  label: string;
  enabled: boolean;
  /** Optional app this source documents (lower-cased name or domain). */
  app?: string;
}

// ───────────────────────────── Models & routing ─────────────────────────────

/** Hierarchy levels (§15). */
export type Level = 0 | 1 | 2 | 3 | 4;

/** rules = Level 0, fast = Qwen3-0.6B (Level 1), reason = Qwen3-4B (Level 2), cloud = Level 4. */
export type ModelTier = "rules" | "fast" | "reason" | "cloud";

export const TIER_LEVEL: Record<ModelTier, Level> = { rules: 0, fast: 1, reason: 2, cloud: 4 };

export type DecisionKind =
  | "intent"
  | "route"
  | "state"
  | "skill_match"
  | "yes_no"
  | "params"
  | "plan_step"
  | "disambiguate"
  | "extract_workflow"
  | "vision";

export interface JsonSchema {
  type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: (string | number | boolean | null)[];
  description?: string;
  additionalProperties?: boolean;
  anyOf?: JsonSchema[];
  /** Upper bound for strings (enforced by grammar decoding: keeps local model answers short and fast). */
  maxLength?: number;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface JsonRequest {
  system: string;
  prompt: string;
  schema: JsonSchema;
  maxTokens: number;
  temperature?: number;
  /**
   * Think mode: hidden reasoning budget in tokens before the JSON answer (0/undefined = answer directly).
   * The reasoning is never shown to the user or stored.
   */
  thinkBudget?: number;
  signal?: AbortSignal;
  images?: { mediaType: "image/png" | "image/jpeg"; dataBase64: string }[];
}

export interface JsonResponse<T> {
  value: T;
  usage: ModelUsage;
  latencyMs: number;
  model: string;
}

/** Provider-agnostic model interface. Desktop supplies llama.cpp, Ollama and cloud implementations. */
export interface LanguageModel {
  readonly id: string;
  readonly tier: Exclude<ModelTier, "rules">;
  readonly supportsVision: boolean;
  isAvailable(): boolean;
  generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>>;
}

// ───────────────────────────── Tasks, decisions, notifications ─────────────────────────────

export type TaskStatus =
  | "running"
  | "waiting_confirmation"
  | "waiting_user"
  | "paused"
  | "stopped"
  | "completed"
  | "failed"
  | "blocked";

export type TaskSource = "shortcut" | "presence_button" | "voice" | "text" | "resume";

/**
 * How the user wants a task run, chosen in the task bar.
 * - fast: Reflex acts on its own (confirming sensitive steps).
 * - teach: Reflex points at each step and explains it; the user does it (or says "do it for me").
 * `think` routes decisions to the reasoning model with a hidden reasoning budget.
 */
export interface TaskOptions {
  mode: "fast" | "teach";
  think: boolean;
}

export const DEFAULT_TASK_OPTIONS: TaskOptions = { mode: "fast", think: false };

/** Reflex cursor states (§6). */
export type CursorState =
  | "idle"
  | "listening"
  | "looking"
  | "thinking"
  | "moving"
  | "targeting"
  | "clicking"
  | "typing"
  | "scrolling"
  | "learning"
  | "waiting_confirmation"
  | "paused"
  | "stopped"
  | "completed"
  | "failed";

/** Short pet-like gestures layered on top of states (§6.1). Purely visual. */
export type CursorGesture = "nod" | "curious" | "celebrate" | "shake" | "perk";

export type NotificationEvent =
  | "started"
  | "working"
  | "blocked"
  | "confirmation_required"
  | "completed"
  | "failed";

export type NotificationChannel = "hud" | "voice" | "desktop" | "mobile" | "web";

export interface TaskNotification {
  event: NotificationEvent;
  taskId: string;
  title: string;
  body: string;
  step?: { index: number; total: number; description: string };
  at: number;
}

/** Record of which hierarchy level resolved each decision (tracked as a benchmark). */
export interface LevelTally {
  0: number;
  1: number;
  2: number;
  3: number;
  4: number;
}

export interface TaskMetrics {
  startedAt: number;
  firstActionAt?: number;
  finishedAt?: number;
  actions: number;
  levels: LevelTally;
  cloudCostUsd: number;
  cloudCalls: number;
  recoveries: number;
  confirmations: number;
  usedSkillId?: string;
  learned: boolean;
}

export interface ConfirmationRequest {
  id: string;
  taskId: string;
  summary: string;
  risk: RiskLevel;
  categories: SensitiveCategory[];
  /** Offer "always allow in <app>" for app permission requests only. */
  kind: "sensitive_action" | "app_permission" | "outside_hours" | "budget_extension" | "first_run_step";
  app?: string;
}

export type ConfirmationAnswer = "allow" | "allow_always_app" | "deny";
