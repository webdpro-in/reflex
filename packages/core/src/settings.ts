import type {
  ApprovedSource,
  AutonomyBudget,
  Entitlements,
  NotificationEvent,
  Platform,
  RiskLevel,
} from "./types.js";
import { RISK_LEVELS } from "./types.js";
import { clamp } from "./util/misc.js";

export type Verbosity = "minimal" | "normal";
export type CursorPersonality = "off" | "subtle" | "playful";

export interface VoiceSettings {
  /** Master switch for spoken output (Pro). */
  enabled: boolean;
  /** Platform voice id (e.g. "Samantha" on macOS). null = platform default. */
  voiceId: string | null;
  /** Speaking speed multiplier, 0.5–2.0. */
  rate: number;
  /** 0–1. */
  volume: number;
  verbosity: Verbosity;
  /** Voice input (Pro). */
  inputEnabled: boolean;
  /** Start listening immediately when the task bar opens. */
  listenOnActivate: boolean;
  /** Submit automatically when the user stops speaking. */
  autoSubmit: boolean;
  /** While a task runs, listen for "stop", "pause", "yes" and "no" (microphone stays on during tasks). */
  watchDuringTasks: boolean;
  wakePhrase: { enabled: boolean; phrase: string };
  /** Whisper model used for local speech-to-text. */
  sttModel: string;
}

export interface CursorSettings {
  personality: CursorPersonality;
  /** Accent color (one accent, §3). */
  accent: string;
  onPause: "freeze" | "hide";
  motion: "relaxed" | "normal" | "fast";
  trail: boolean;
}

export interface ModelSlot {
  /** Display name, e.g. "Qwen3-0.6B". */
  name: string;
  /** node-llama-cpp model URI or file name. */
  uri: string;
  file: string;
  /** Ollama model tag used when backend = ollama. */
  ollamaTag: string;
}

export interface ModelSettings {
  backend: "embedded" | "ollama";
  ollamaUrl: string;
  fast: ModelSlot;
  reason: ModelSlot;
  gpu: "auto" | "off";
  /** Unload local models after this many idle minutes (idle budget). 0 = never keep warm. */
  keepWarmMinutes: number;
  routing: {
    /** Minimum confidence to accept a Level 1 (fast) decision without escalating. */
    fastMinConfidence: number;
    /** Minimum confidence to accept a Level 2 (reason) decision without escalating. */
    reasonMinConfidence: number;
    /** Allow Level 4 at all (also requires a key and budget). */
    allowCloud: boolean;
  };
  cloud: {
    /** API format: "compatible" = any chat-completions endpoint; "anthropic" = the Messages API. */
    provider: "compatible" | "anthropic";
    /** Endpoint base URL for "compatible" (e.g. https://host/v1). Ignored for "anthropic". */
    baseUrl: string;
    model: string;
    effort: "low" | "medium" | "high";
  };
}

export interface PermissionSettings {
  /** Read-only until the user grants action permissions (§29). */
  mode: "read_only" | "act";
  /** Per-app decisions keyed by lower-cased app name or domain. */
  apps: Record<string, "allow" | "deny">;
  approvedSources: ApprovedSource[];
  /** First run of a newly learned workflow confirms each state-changing step (§20.6). */
  confirmFirstRunSteps: boolean;
  /** Let the user skip first-run confirmation for low-risk steps. */
  firstRunSkipLowRisk: boolean;
  /** URL domains `open` may navigate to without asking. */
  openDomains: string[];
  /**
   * Confirmation policy: "sensitive" confirms sending, submitting, buying, deleting, publishing…;
   * "every_change" also confirms every other state-changing step.
   */
  confirmPolicy: "sensitive" | "every_change";
}

export interface BrowserSettings {
  searchEngine: "google" | "bing" | "duckduckgo";
  /** Websites open in this browser when Reflex isn't already working in one. "default" = system default. */
  preferred: string;
}

export interface UiSettings {
  /** Last task-bar mode (⚡ Fast / 📖 Teach), remembered between activations. */
  taskMode: "fast" | "teach";
  /** Think toggle in the task bar. */
  think: boolean;
  /** Keep a local history of chats (requests and Reflex's answers; secrets are never stored). */
  showHistory: boolean;
  /** The reply panel (top right): user-chosen size and whether it shows the whole chat. */
  panel: { width: number; height: number; expanded: boolean };
}

export interface NotificationSettings {
  desktop: Record<NotificationEvent, boolean>;
  sound: boolean;
}

export interface ReflexSettings {
  schemaVersion: 1;
  shortcuts: { activate: string; stop: string };
  voice: VoiceSettings;
  cursor: CursorSettings;
  models: ModelSettings;
  budget: AutonomyBudget;
  permissions: PermissionSettings;
  browser: BrowserSettings;
  ui: UiSettings;
  notifications: NotificationSettings;
  privacy: {
    /** Opt-in settings/skill sync to reflex.waspid.com. Off by default. */
    sync: boolean;
    auditRetentionDays: number;
    taskMemoryRetentionMinutes: number;
  };
  account: { portalUrl: string };
  onboarding: { completed: boolean; version: number };
  launchAtLogin: boolean;
  /** Optional floating presence button (in addition to the menu bar / tray icon). */
  presence: { floatingButton: boolean; x: number | null; y: number | null };
}

export function defaultShortcuts(platform: Platform): { activate: string; stop: string } {
  return platform === "macos"
    ? { activate: "Alt+Space", stop: "Control+Alt+Escape" }
    : { activate: "Control+Alt+Space", stop: "Control+Alt+Escape" };
}

/** Fallback activation chords tried when the default is taken by another app. */
export function fallbackActivateShortcuts(platform: Platform): string[] {
  return platform === "macos"
    ? ["Alt+Space", "Control+Alt+Space", "Control+Shift+Space", "Alt+Shift+R"]
    : ["Control+Alt+Space", "Alt+Shift+Space", "Control+Shift+Space", "Alt+Shift+R"];
}

/**
 * Approved documentation sources shipped by default. Only the optional Practice Desk sandbox's own
 * help (scoped to that app, so it never affects real apps). Users add their own in Settings.
 */
export const DEFAULT_APPROVED_SOURCES: ApprovedSource[] = [
  {
    id: "src_practice_help",
    kind: "in_app_help",
    value: "practice-desk",
    label: "Practice Desk in-app help (sandbox)",
    enabled: true,
    app: "practice desk",
  },
];

export function defaultSettings(platform: Platform): ReflexSettings {
  return {
    schemaVersion: 1,
    shortcuts: defaultShortcuts(platform),
    voice: {
      enabled: true,
      voiceId: null,
      rate: 1.0,
      volume: 0.9,
      verbosity: "normal",
      inputEnabled: true,
      listenOnActivate: false,
      autoSubmit: true,
      watchDuringTasks: true,
      wakePhrase: { enabled: false, phrase: "Hey Reflex" },
      sttModel: "onnx-community/whisper-base.en",
    },
    cursor: { personality: "subtle", accent: "#6C5CE7", onPause: "freeze", motion: "fast", trail: true },
    models: {
      backend: "embedded",
      ollamaUrl: "http://127.0.0.1:11434",
      fast: {
        name: "Qwen3-0.6B",
        uri: "hf:Qwen/Qwen3-0.6B-GGUF:Q8_0",
        file: "Qwen3-0.6B-Q8_0.gguf",
        ollamaTag: "qwen3:0.6b",
      },
      reason: {
        name: "Qwen3-4B",
        uri: "hf:Qwen/Qwen3-4B-GGUF:Q4_K_M",
        file: "Qwen3-4B-Q4_K_M.gguf",
        ollamaTag: "qwen3:4b",
      },
      gpu: "auto",
      keepWarmMinutes: 120,
      routing: { fastMinConfidence: 0.8, reasonMinConfidence: 0.7, allowCloud: true },
      cloud: { provider: "compatible", baseUrl: "", model: "", effort: "low" },
    },
    budget: {
      maxTaskMinutes: 10,
      maxActionsPerTask: 150,
      maxCloudSpendPerTaskUsd: 0.5,
      maxCloudSpendPerDayUsd: 5,
      maxRiskLevel: "high",
      allowedApps: ["*"],
      workingHours: { enabled: false, days: [1, 2, 3, 4, 5], start: "08:00", end: "20:00" },
    },
    permissions: {
      mode: "read_only",
      apps: { "practice desk": "allow" },
      approvedSources: DEFAULT_APPROVED_SOURCES.map((s) => ({ ...s })),
      confirmFirstRunSteps: true,
      firstRunSkipLowRisk: true,
      openDomains: [],
      confirmPolicy: "sensitive",
    },
    browser: { searchEngine: "google", preferred: "default" },
    ui: { taskMode: "fast", think: false, showHistory: true, panel: { width: 420, height: 560, expanded: false } },
    notifications: {
      desktop: {
        started: false,
        working: false,
        blocked: true,
        confirmation_required: true,
        completed: true,
        failed: true,
      },
      sound: false,
    },
    privacy: { sync: false, auditRetentionDays: 90, taskMemoryRetentionMinutes: 30 },
    account: { portalUrl: "https://reflex.waspid.com" },
    onboarding: { completed: false, version: 1 },
    launchAtLogin: true,
    presence: { floatingButton: false, x: null, y: null },
  };
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Deep-merge known keys of `input` onto `base`, keeping base types. Unknown keys are dropped. */
function mergeKnown<T>(base: T, input: unknown): T {
  if (!isObj(base) || !isObj(input)) {
    if (input === undefined || input === null) return base;
    if (Array.isArray(base)) return (Array.isArray(input) ? input : base) as T;
    return (typeof input === typeof base ? input : base) as T;
  }
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const key of Object.keys(base as Record<string, unknown>)) {
    const b = (base as Record<string, unknown>)[key];
    const i = (input as Record<string, unknown>)[key];
    if (i === undefined) continue;
    if (key === "apps" && isObj(i)) {
      out[key] = Object.fromEntries(
        Object.entries(i).filter(([, v]) => v === "allow" || v === "deny").map(([k, v]) => [k.toLowerCase(), v]),
      );
      continue;
    }
    if (b === null) {
      out[key] = typeof i === "string" || (typeof i === "number" && Number.isFinite(i)) ? i : null;
      continue;
    }
    out[key] = mergeKnown(b, i);
  }
  return out as T;
}

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Load settings from untrusted JSON (disk or UI), filling defaults and clamping every value. */
export function sanitizeSettings(input: unknown, platform: Platform): ReflexSettings {
  const d = defaultSettings(platform);
  const s = mergeKnown(d, input);
  // Settings saved by Reflex 1.0 (no "ui" section): drop 1.0 defaults that changed meaning in 1.1 —
  // the task bar no longer opens the microphone by itself, and no third-party docs are pre-approved.
  if (isObj(input) && Object.keys(input).length && !("ui" in input)) {
    s.voice.listenOnActivate = false;
    s.permissions.approvedSources = s.permissions.approvedSources.filter((src) => src.id !== "src_servicenow_docs");
  }
  s.schemaVersion = 1;
  s.voice.rate = clamp(Number(s.voice.rate) || 1, 0.5, 2);
  s.voice.volume = clamp(Number(s.voice.volume), 0, 1);
  if (s.voice.verbosity !== "minimal" && s.voice.verbosity !== "normal") s.voice.verbosity = "normal";
  s.voice.wakePhrase.phrase = String(s.voice.wakePhrase.phrase || "Hey Reflex").slice(0, 40);
  if (!["off", "subtle", "playful"].includes(s.cursor.personality)) s.cursor.personality = "subtle";
  if (!/^#[0-9a-fA-F]{6}$/.test(s.cursor.accent)) s.cursor.accent = d.cursor.accent;
  if (!["relaxed", "normal", "fast"].includes(s.cursor.motion)) s.cursor.motion = "normal";
  if (s.cursor.onPause !== "freeze" && s.cursor.onPause !== "hide") s.cursor.onPause = "freeze";
  if (s.models.backend !== "embedded" && s.models.backend !== "ollama") s.models.backend = "embedded";
  s.models.keepWarmMinutes = clamp(Math.round(Number(s.models.keepWarmMinutes) || 0), 0, 240);
  s.models.routing.fastMinConfidence = clamp(Number(s.models.routing.fastMinConfidence), 0.3, 0.99);
  s.models.routing.reasonMinConfidence = clamp(Number(s.models.routing.reasonMinConfidence), 0.3, 0.99);
  if (!["low", "medium", "high"].includes(s.models.cloud.effort)) s.models.cloud.effort = "low";
  if (s.models.cloud.provider !== "compatible" && s.models.cloud.provider !== "anthropic") s.models.cloud.provider = "compatible";
  s.models.cloud.baseUrl = String(s.models.cloud.baseUrl ?? "").trim().replace(/\/+$/, "").slice(0, 300);
  if (s.models.cloud.baseUrl && !/^https?:\/\//.test(s.models.cloud.baseUrl)) s.models.cloud.baseUrl = "";
  s.models.cloud.model = String(s.models.cloud.model ?? "").trim().slice(0, 120);
  const b = s.budget;
  b.maxTaskMinutes = clamp(Math.round(Number(b.maxTaskMinutes) || 1), 1, 24 * 60);
  b.maxActionsPerTask = clamp(Math.round(Number(b.maxActionsPerTask) || 1), 1, 100000);
  b.maxCloudSpendPerTaskUsd = clamp(Number(b.maxCloudSpendPerTaskUsd) || 0, 0, 1000);
  b.maxCloudSpendPerDayUsd = clamp(Number(b.maxCloudSpendPerDayUsd) || 0, 0, 10000);
  if (!RISK_LEVELS.includes(b.maxRiskLevel as RiskLevel)) b.maxRiskLevel = "high";
  b.allowedApps = (Array.isArray(b.allowedApps) ? b.allowedApps : ["*"])
    .map((a) => String(a).trim().toLowerCase())
    .filter(Boolean);
  if (!b.allowedApps.length) b.allowedApps = ["*"];
  b.workingHours.days = (b.workingHours.days ?? []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6);
  if (!HHMM.test(b.workingHours.start)) b.workingHours.start = d.budget.workingHours.start;
  if (!HHMM.test(b.workingHours.end)) b.workingHours.end = d.budget.workingHours.end;
  if (s.permissions.mode !== "act" && s.permissions.mode !== "read_only") s.permissions.mode = "read_only";
  s.permissions.approvedSources = (s.permissions.approvedSources ?? [])
    .filter((src) => isObj(src) && typeof src.value === "string" && ["url_prefix", "local_path", "in_app_help"].includes(src.kind))
    .map((src) => ({
      id: String(src.id || `src_${Math.random().toString(36).slice(2, 9)}`),
      kind: src.kind,
      value: String(src.value),
      label: String(src.label || src.value),
      enabled: src.enabled !== false,
      ...(src.app ? { app: String(src.app).toLowerCase() } : {}),
    }));
  s.permissions.openDomains = (s.permissions.openDomains ?? []).map((x) => String(x).toLowerCase().trim()).filter(Boolean);
  if (s.permissions.confirmPolicy !== "every_change") s.permissions.confirmPolicy = "sensitive";
  if (!["google", "bing", "duckduckgo"].includes(s.browser.searchEngine)) s.browser.searchEngine = "google";
  s.browser.preferred = String(s.browser.preferred || "default").slice(0, 60);
  if (s.ui.taskMode !== "teach") s.ui.taskMode = "fast";
  s.ui.panel.width = clamp(Math.round(Number(s.ui.panel.width) || 420), 320, 900);
  s.ui.panel.height = clamp(Math.round(Number(s.ui.panel.height) || 560), 200, 1400);
  s.privacy.auditRetentionDays = clamp(Math.round(Number(s.privacy.auditRetentionDays) || 90), 1, 3650);
  s.privacy.taskMemoryRetentionMinutes = clamp(Math.round(Number(s.privacy.taskMemoryRetentionMinutes) || 30), 1, 1440);
  return s;
}

/** The budget actually enforced: the user's limits, capped by the plan (§29.1). */
export function effectiveBudget(budget: AutonomyBudget, ent: Entitlements): AutonomyBudget {
  return {
    ...budget,
    maxTaskMinutes: Math.min(budget.maxTaskMinutes, ent.maxTaskMinutesCap),
    maxActionsPerTask: Math.min(budget.maxActionsPerTask, ent.maxActionsPerTaskCap),
    maxCloudSpendPerTaskUsd: ent.cloudReasoning ? budget.maxCloudSpendPerTaskUsd : 0,
    maxCloudSpendPerDayUsd: ent.cloudReasoning ? budget.maxCloudSpendPerDayUsd : 0,
  };
}
