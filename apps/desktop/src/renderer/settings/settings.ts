import type { ReflexSettings, Skill, ApprovedSource, RiskLevel } from "@reflex/core";
import { applyAccent, bridge, clear, fmtBytes, h, reflexMark } from "../shared/bridge.js";

interface PublicState {
  version: string;
  platform: string;
  dev: boolean;
  account: { signedIn: boolean; email?: string; plan: "free" | "pro"; source: string; linking?: { userCode: string; verifyUrl: string }; error?: string; expiresAt?: number };
  entitlements: {
    plan: "free" | "pro";
    voiceInput: boolean;
    voiceOutput: boolean;
    voiceSelection: boolean;
    wakePhrase: boolean;
    cloudReasoning: boolean;
    advancedLearning: boolean;
    maxSkills: number | null;
    maxTaskMinutesCap: number;
    maxActionsPerTaskCap: number;
    perStepDesktopNotifications: boolean;
    notificationSounds: boolean;
  };
  planComparison: { feature: string; free: string; pro: string }[];
  shortcuts: { activate: string | null; stop: string | null; conflicts: string[]; activateLabel: string; stopLabel: string };
  extension: { port: number; connected: { id: string; browser: string; active?: { url: string; title: string } }[] };
  practiceOpen: boolean;
  budget: ReflexSettings["budget"];
}

interface ModelStatus {
  backend: string;
  slots: { slot: "fast" | "reason"; name: string; file: string; path: string; source: "user" | "bundled" | "missing"; present: boolean; sizeBytes: number; loaded: boolean; downloading?: { downloaded: number; total: number; speed: number }; error?: string }[];
  cloud: { available: boolean; keySet: boolean; model: string };
  runtime?: { gpu: string; ok: boolean; error?: string };
}

let S: ReflexSettings;
let P: PublicState;
let tab = "general";
const main = document.getElementById("main")!;
const tabsEl = document.getElementById("tabs")!;

const ICONS: Record<string, string> = {
  general: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z",
  voice: "M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4",
  cursor: "M5 3l14 8-6.5 1.5L9.5 19z",
  models: "M9 3v2M15 3v2M9 19v2M15 19v2M3 9h2M3 15h2M19 9h2M19 15h2M6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM9 9h6v6H9z",
  autonomy: "M4 7c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 7v5c0 1.7 3.6 3 8 3s8-1.3 8-3V7M4 12v5c0 1.7 3.6 3 8 3s8-1.3 8-3v-5",
  permissions: "M12 21s7-3.5 7-9V5l-7-2.5L5 5v7c0 5.5 7 9 7 9zM9 12l2 2 4-4",
  skills: "M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z",
  notifications: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15zM10 20a2 2 0 0 0 4 0",
  about: "M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.8c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 .1 1.5 1 1.5 1 .9 1.5 2.3 1.1 2.9.8.1-.6.3-1.1.6-1.3-2.2-.3-4.6-1.1-4.6-5 0-1.1.4-2 1-2.7-.1-.3-.4-1.3.1-2.7 0 0 .8-.3 2.8 1a9.6 9.6 0 0 1 5 0c1.9-1.3 2.8-1 2.8-1 .5 1.4.2 2.4.1 2.7.6.7 1 1.6 1 2.7 0 3.9-2.4 4.7-4.6 5 .4.3.7.9.7 1.9V21c0 .3.2.6.7.5A10 10 0 0 0 12 2z",
  browser: "M14 4h6v6M10 14 20 4M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6",
  privacy: "M7 11V8a5 5 0 0 1 10 0v3M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM12 15v2",
  diagnostics: "M3 12h4l2.5-6 5 12 2.5-6h4",
  bolt: "M13 2 4 14h7l-1 8 9-12h-7z",
  gear: "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21h-4v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1-2.8-2.8.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3v-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1 2.8-2.8.1.1a1.7 1.7 0 0 0 1.9.3 1.7 1.7 0 0 0 1-1.5V3h4v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1 2.8 2.8-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.5 1h.1v4h-.1a1.7 1.7 0 0 0-1.5 1z",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  cloud: "M7 18h10a4 4 0 0 0 .5-8 6 6 0 0 0-11.5 1.5A3.5 3.5 0 0 0 7 18z",
  chip: "M9 9h6v6H9zM6 5h12a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2",
  heart: "M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10zM12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4",
  moon: "M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z",
  menu: "M4 7h16M4 12h16M4 17h16",
};

function icon(name: string, size = 18): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "ic");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", ICONS[name] ?? ICONS.grid!);
  svg.append(path);
  return svg;
}

const TABS: { id: string; label: string }[] = [
  { id: "general", label: "General" },
  { id: "voice", label: "Voice" },
  { id: "cursor", label: "Cursor" },
  { id: "models", label: "AI models" },
  { id: "autonomy", label: "Autonomy budget" },
  { id: "permissions", label: "Permissions & sources" },
  { id: "skills", label: "Skills" },
  { id: "notifications", label: "Notifications" },
  { id: "browser", label: "Browser extension" },
  { id: "privacy", label: "Privacy & audit" },
  { id: "about", label: "Open source" },
  { id: "diagnostics", label: "Diagnostics" },
];

/** Section title → icon, so every card gets the same quiet header. */
const SECTION_ICONS: [RegExp, string][] = [
  [/open source|github|free|license/i, "about"],
  [/activation|shortcut/i, "bolt"],
  [/working|runtime|engine/i, "gear"],
  [/task bar|conversation/i, "grid"],
  [/cloud/i, "cloud"],
  [/voice|speech|wake/i, "voice"],
  [/cursor|appearance|motion/i, "cursor"],
  [/permission|app decision|source|website/i, "permissions"],
  [/notification|channel/i, "notifications"],
  [/privacy|audit|data/i, "privacy"],
  [/skill|learn/i, "skills"],
  [/budget|per task|spend|where and when/i, "autonomy"],
  [/system|benchmark|compare|test|diagnos/i, "diagnostics"],
  [/model|\bai\b|included/i, "chip"],
];

async function save(patch: Record<string, unknown>): Promise<void> {
  S = await bridge.invoke<ReflexSettings>("settings:set", patch);
  applyAccent(S.cursor.accent);
}

// ───────────── small UI builders ─────────────

function row(title: string, desc: string | Node | null, ...controls: (Node | null)[]): HTMLElement {
  return h("div", { class: "row" }, h("div", { class: "label" }, h("b", null, title), desc ? (typeof desc === "string" ? h("span", null, desc) : desc) : null), h("div", { class: "control" }, ...controls));
}

function toggle(checked: boolean, onChange: (v: boolean) => void, disabled = false): HTMLElement {
  const input = h("input", { type: "checkbox", checked, disabled, "aria-label": "toggle" }) as HTMLInputElement;
  input.addEventListener("change", () => onChange(input.checked));
  return h("label", { class: "switch" }, input, h("span", null));
}

function select<T extends string>(value: T, options: [T, string][], onChange: (v: T) => void, disabled = false): HTMLSelectElement {
  const el = h("select", { disabled }, ...options.map(([v, l]) => h("option", { value: v, selected: v === value }, l))) as HTMLSelectElement;
  el.addEventListener("change", () => onChange(el.value as T));
  return el;
}

function seg<T extends string>(value: T, options: [T, string][], onChange: (v: T) => void): HTMLElement {
  const wrap = h("div", { class: "seg" });
  for (const [v, l] of options) {
    wrap.append(
      h("button", { class: v === value ? "active" : "", onclick: () => {
        onChange(v);
        wrap.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b.textContent === l));
      } }, l),
    );
  }
  return wrap;
}

function number(value: number, min: number, max: number, step: number, onChange: (v: number) => void): HTMLInputElement {
  const el = h("input", { type: "number", value: String(value), min: String(min), max: String(max), step: String(step) }) as HTMLInputElement;
  el.addEventListener("change", () => {
    const v = Math.min(max, Math.max(min, Number(el.value)));
    el.value = String(v);
    onChange(v);
  });
  return el;
}

function range(value: number, min: number, max: number, step: number, fmt: (v: number) => string, onChange: (v: number) => void, disabled = false): HTMLElement {
  const out = h("span", { class: "faint", style: "width:44px;text-align:right" }, fmt(value));
  const el = h("input", { type: "range", value: String(value), min: String(min), max: String(max), step: String(step), disabled }) as HTMLInputElement;
  el.addEventListener("input", () => (out.textContent = fmt(Number(el.value))));
  el.addEventListener("change", () => onChange(Number(el.value)));
  return h("span", { style: "display:flex;align-items:center;gap:8px" }, el, out);
}

function section(title: string | null, ...children: (Node | null)[]): HTMLElement {
  const name = title ? (SECTION_ICONS.find(([re]) => re.test(title))?.[1] ?? "grid") : "";
  return h("div", { class: "section" }, title ? h("h2", null, h("span", { class: "sec-ic" }, icon(name, 16)), h("span", null, title)) : null, ...children);
}

/** Display names: Reflex's own names for its local models, whatever files back them. */
function modelName(slot: "fast" | "reason"): string {
  return slot === "fast" ? "Reflex Fast" : "Reflex Reason";
}

function header(title: string, lead: string): Node[] {
  return [h("h1", null, title), h("p", { class: "lead" }, lead)];
}

// ───────────── tabs ─────────────

function renderTabs(): void {
  clear(tabsEl);
  for (const t of TABS) {
    tabsEl.append(
      h("button", { class: t.id === tab ? "active" : "", role: "tab", "aria-selected": t.id === tab ? "true" : "false", onclick: () => { document.body.classList.remove("nav-open"); void show(t.id); } }, icon(t.id), h("span", null, t.label)),
    );
  }
  const chip = document.getElementById("plan-chip")!;
  chip.textContent = "FREE";
  chip.className = "chip";
  const foot = document.getElementById("nav-foot")!;
  clear(foot);
  foot.append(
    h("div", { class: "ver-card" }, h("span", { class: "ver-ic" }, icon("bolt", 20)), h("div", null, h("b", null, `Reflex ${P.version}`), h("span", null, `${P.platform === "macos" ? "macOS" : P.platform === "windows" ? "Windows" : P.platform === "linux" ? "Linux" : P.platform} · free & open source`))),
    h("div", { class: "wordmark", "aria-hidden": "true" }, "REFLEX"),
  );
}

// ───────────── theme + mobile drawer ─────────────

type Theme = "light" | "dark";
function storedTheme(): Theme | null {
  try {
    const t = localStorage.getItem("reflex-theme");
    return t === "light" || t === "dark" ? t : null;
  } catch {
    return null;
  }
}
function currentTheme(): Theme {
  return storedTheme() ?? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
}
function applyTheme(t: Theme | null): void {
  if (t) document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  const btn = document.getElementById("theme-btn");
  if (btn) {
    clear(btn);
    btn.append(icon(currentTheme() === "dark" ? "moon" : "sun", 20));
  }
}
function setupChrome(): void {
  applyTheme(storedTheme());
  document.getElementById("theme-btn")!.addEventListener("click", () => {
    const next: Theme = currentTheme() === "dark" ? "light" : "dark";
    try {
      localStorage.setItem("reflex-theme", next);
    } catch {
      /* the choice just isn't remembered */
    }
    applyTheme(next);
  });
  const menu = document.getElementById("menu-btn")!;
  menu.append(icon("menu", 20));
  menu.addEventListener("click", () => document.body.classList.toggle("nav-open"));
  document.getElementById("scrim")!.addEventListener("click", () => document.body.classList.remove("nav-open"));
  window.addEventListener("keydown", (e) => {
    if (e.key === "Escape") document.body.classList.remove("nav-open");
  });
}

async function show(id: string): Promise<void> {
  tab = id;
  renderTabs();
  clear(main);
  const views: Record<string, () => Promise<Node[]> | Node[]> = {
    general: viewGeneral,
    voice: viewVoice,
    cursor: viewCursor,
    models: viewModels,
    autonomy: viewAutonomy,
    permissions: viewPermissions,
    skills: viewSkills,
    notifications: viewNotifications,
    about: viewAbout,
    browser: viewBrowser,
    privacy: viewPrivacy,
    diagnostics: viewDiagnostics,
  };
  const nodes = await (views[id] ?? viewGeneral)();
  const strip = document.getElementById("strip")!;
  clear(strip);
  strip.append(statusStrip());
  main.append(...nodes);
  main.focus({ preventScroll: true });
  main.scrollTop = 0;
}

/** Always-visible state of the parts Reflex needs: model, browser agent, accessibility, voice. */
function statusStrip(): HTMLElement {
  const strip = h("div", { class: "status-strip", role: "status" }, h("span", { class: "faint" }, "Checking…"));
  void bridge.invoke<{
    models: { slot: string; name: string; present: boolean; loaded: boolean }[];
    runtime: { ok: boolean; gpu: string };
    browser: { connected: { browser: string }[] };
    permissions: { accessibility: string; microphone: string };
    voice: { offline: boolean; input: string };
    helper: { ok: boolean };
  }>("diagnostics:status").then((d) => {
    clear(strip);
    const item = (label: string, value: string, good: boolean, go?: string) =>
      h("button", { class: `st ${good ? "good" : "warn"}`, onclick: () => go && void show(go) }, h("span", { class: "dot" }), h("b", null, `${label}: `), value);
    const fast = d.models.find((m) => m.slot === "fast");
    const reason = d.models.find((m) => m.slot === "reason");
    const localOk = !!fast?.present && d.runtime.ok;
    strip.append(
      item("Local model", localOk ? (reason?.present ? "Ready" : "Ready (Reflex Reason not installed)") : "Not ready", localOk, "models"),
      item("Browser agent", d.browser.connected.length ? `Connected (${d.browser.connected.map((c) => c.browser).join(", ")})` : "Not connected", d.browser.connected.length > 0, "browser"),
      item("Accessibility", d.permissions.accessibility === "granted" ? "Granted" : "Not granted", d.permissions.accessibility === "granted", "permissions"),
      item("Voice", d.voice.input === "on" ? (d.voice.offline ? "On (offline)" : "On") : "Off", d.voice.input === "on", "voice"),
    );
  });
  return strip;
}

function shortcutRecorder(current: string, onSet: (acc: string) => void): HTMLElement {
  const btn = h("button", { class: "mono" }, current || "Not set") as HTMLButtonElement;
  const status = h("span", { class: "faint" });
  btn.addEventListener("click", () => {
    btn.textContent = "Press keys…";
    const onKey = async (e: KeyboardEvent) => {
      e.preventDefault();
      if (["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
      window.removeEventListener("keydown", onKey, true);
      const mods = [e.ctrlKey && "Control", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Command"].filter(Boolean) as string[];
      if (!mods.length) {
        btn.textContent = current;
        status.textContent = "Use at least one modifier key.";
        return;
      }
      const key = e.code === "Space" ? "Space" : e.key === "Escape" ? "Escape" : e.key.length === 1 ? e.key.toUpperCase() : e.key;
      const acc = [...mods, key].join("+");
      const r = await bridge.invoke<{ free: boolean }>("shortcut:check", { accelerator: acc });
      if (!r.free) {
        btn.textContent = current;
        status.textContent = `${acc} is already used by another app.`;
        return;
      }
      btn.textContent = acc;
      status.textContent = "Saved.";
      onSet(acc);
    };
    window.addEventListener("keydown", onKey, true);
  });
  return h("span", { style: "display:flex;gap:8px;align-items:center" }, status, btn);
}

function viewGeneral(): Node[] {
  return [
    ...header("General", "Reflex lives in your menu bar or system tray. Press the shortcut, click the presence button, or say the wake phrase, then tell it what to do."),
    section(
      "Activation",
      row("Activation shortcut", `Opens the task bar, focused for typing. Currently active: ${P.shortcuts.activateLabel}.`, shortcutRecorder(S.shortcuts.activate, (acc) => void save({ shortcuts: { activate: acc } }))),
      row("Stop / pause shortcut", `Halts Reflex immediately, from any state. Currently active: ${P.shortcuts.stopLabel}.`, shortcutRecorder(S.shortcuts.stop, (acc) => void save({ shortcuts: { stop: acc } }))),
      P.shortcuts.conflicts.length ? h("p", { class: "note" }, `Unavailable (taken by other apps): ${P.shortcuts.conflicts.join(", ")}`) : null,
    ),
    section(
      "Working",
      row(
        "Let Reflex act",
        "Off = read-only: Reflex can look and point (Guide mode) but not click or type. Sensitive steps always need your confirmation either way.",
        toggle(S.permissions.mode === "act", (v) => void save({ permissions: { mode: v ? "act" : "read_only" } })),
      ),
      row("Launch at login", "Start Reflex quietly in the background.", toggle(S.launchAtLogin, (v) => void save({ launchAtLogin: v }))),
      row("Floating presence button", "A small always-available Reflex button on screen, in addition to the menu bar / tray icon. Drag it anywhere.", toggle(S.presence.floatingButton, (v) => void save({ presence: { floatingButton: v } }))),
      row("Practice Desk (optional)", "A safe sandbox app for trying Reflex without touching your own apps. Reflex never depends on it.", h("button", { onclick: () => void bridge.invoke("app:open-practice") }, "Open Practice Desk")),
    ),
    section(
      "Task bar",
      row("Default mode", "⚡ Fast: Reflex does the task. 📖 Teach: Reflex points at each step and explains it, and you can say “do it for me”.", seg(S.ui.taskMode, [["fast", "⚡ Fast"], ["teach", "📖 Teach"]], (v) => void save({ ui: { taskMode: v } }))),
      row("Think by default", "Use the reasoning model with extra thinking for every decision (slower, more careful).", toggle(S.ui.think, (v) => void save({ ui: { think: v } }))),
      row("Show the conversation", "Recent requests and answers appear above the task bar.", toggle(S.ui.showHistory, (v) => void save({ ui: { showHistory: v } }))),
    ),
    section(
      "Confirmations",
      row(
        "Ask before",
        "Sending, submitting, buying, deleting, publishing and account changes always need your confirmation — learned skills can never skip it.",
        seg(S.permissions.confirmPolicy, [["sensitive", "Sensitive steps"], ["every_change", "Every change"]], (v) => void save({ permissions: { confirmPolicy: v } })),
      ),
    ),
    section(
      "Web",
      row("Search engine", "Used for “search for …” in a browser.", seg(S.browser.searchEngine, [["google", "Google"], ["bing", "Bing"], ["duckduckgo", "DuckDuckGo"]], (v) => void save({ browser: { searchEngine: v } }))),
    ),
  ];
}

async function viewVoice(): Promise<Node[]> {
  const ent = P.entitlements;
  const locked = !ent.voiceOutput;
  const voices = await bridge.invoke<{ id: string; name: string; lang: string; quality: string }[]>("voice:voices");
  const lang = navigator.language.slice(0, 2);
  let showAll = false;
  const voiceSelect = h("select", { disabled: locked || !ent.voiceSelection }) as HTMLSelectElement;
  const fill = () => {
    clear(voiceSelect);
    voiceSelect.append(h("option", { value: "", selected: !S.voice.voiceId }, "System default"));
    const list = voices.filter((v) => showAll || (v.lang.startsWith(lang) && v.quality !== "novelty"));
    for (const q of ["enhanced", "standard", "novelty"]) {
      const group = list.filter((v) => v.quality === q);
      if (!group.length) continue;
      const og = h("optgroup", { label: q === "enhanced" ? "Enhanced" : q === "standard" ? "Standard" : "Novelty" });
      for (const v of group) og.append(h("option", { value: v.id, selected: v.id === S.voice.voiceId }, `${v.name} (${v.lang})`));
      voiceSelect.append(og);
    }
  };
  fill();
  voiceSelect.addEventListener("change", () => void save({ voice: { voiceId: voiceSelect.value || null } }));
  const preview = () => void bridge.invoke("voice:preview", { voiceId: S.voice.voiceId, rate: S.voice.rate, volume: S.voice.volume, text: "The form is ready. Do you want me to submit it?" });
  return [
    ...header("Voice", "Talk to Reflex like a person. It speaks only when it needs you or has an answer you asked for — never a play-by-play — and never reads passwords or secrets aloud. Changes apply immediately; you can also just say “speak faster”, “louder” or “mute your voice”. Speech recognition and voices run on your device."),
    section(
      "Spoken updates",
      row("Reflex's voice", "Questions, confirmations, problems and the answers you ask for. Off: everything is shown in the reply panel only.", toggle(S.voice.enabled, (v) => void save({ voice: { enabled: v } }), locked)),
      row("Voice", h("span", null, "Used consistently for updates, confirmations, errors and results. ", h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); showAll = !showAll; fill(); } }, "Show all voices")), voiceSelect, h("button", { onclick: preview, disabled: locked }, "Preview")),
      row("Speed", null, range(S.voice.rate, 0.5, 2, 0.05, (v) => `${v.toFixed(2)}×`, (v) => void save({ voice: { rate: v } }), locked)),
      row("Volume", null, range(S.voice.volume, 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`, (v) => void save({ voice: { volume: v } }), locked)),
      row(
        "When Reflex speaks",
        "Reflex never narrates what it's doing. Normal: questions, confirmations, problems and answers you asked for. Minimal: only questions, confirmations and problems.",
        seg(S.voice.verbosity, [["minimal", "Minimal"], ["normal", "Normal"]], (v) => void save({ voice: { verbosity: v } })),
      ),
    ),
    section(
      "Voice input",
      row("Voice input", "Speak tasks, answer “yes/no”, say “Stop Reflex”. Recognition runs on-device; no audio leaves your computer.", toggle(S.voice.inputEnabled, (v) => void save({ voice: { inputEnabled: v } }), !ent.voiceInput)),
      row("Listen when the task bar opens", null, toggle(S.voice.listenOnActivate, (v) => void save({ voice: { listenOnActivate: v } }), !ent.voiceInput)),
      row("Listen for “stop” while working", "Keeps the microphone on during tasks so you can say “stop”, “pause”, “yes” or “no”.", toggle(S.voice.watchDuringTasks, (v) => void save({ voice: { watchDuringTasks: v } }), !ent.voiceInput)),
      row(
        "Wake phrase",
        "Listens continuously for the phrase (uses some CPU while idle). Off by default.",
        (() => {
          const inp = h("input", { value: S.voice.wakePhrase.phrase, style: "width:140px", disabled: !ent.wakePhrase }) as HTMLInputElement;
          inp.addEventListener("change", () => void save({ voice: { wakePhrase: { phrase: inp.value } } }));
          return inp;
        })(),
        toggle(S.voice.wakePhrase.enabled, (v) => void save({ voice: { wakePhrase: { enabled: v } } }), !ent.wakePhrase),
      ),
      row("Speech recognition model", "The standard model ships with Reflex and works offline. The others are a free one-time download.", select(S.voice.sttModel, [["onnx-community/whisper-base.en", "Standard — bundled, offline (default)"], ["onnx-community/whisper-tiny.en", "Fastest — free download"], ["onnx-community/whisper-small.en", "Most accurate — free download"]], (v) => void save({ voice: { sttModel: v } }), !ent.voiceInput)),
    ),
  ];
}

function cursorPreview(): HTMLElement {
  const box = h("div", { class: "preview-box" });
  const mark = reflexMark(40);
  box.append(mark);
  let i = 0;
  const moves = ["translate(0,0)", "translate(60px,20px) rotate(-6deg)", "translate(-40px,-10px) rotate(4deg)", "translate(20px,-18px)"];
  const t = setInterval(() => {
    if (!box.isConnected) return clearInterval(t);
    mark.style.transform = moves[++i % moves.length];
  }, 900);
  return box;
}

function viewCursor(): Node[] {
  const colors = ["#6C5CE7", "#0984E3", "#00A884", "#E17055", "#D63384", "#2D3436"];
  const sw = h("div", { class: "swatches" });
  for (const c of colors) {
    sw.append(h("button", { class: `swatch ${S.cursor.accent.toLowerCase() === c.toLowerCase() ? "active" : ""}`, style: `background:${c}`, "aria-label": c, onclick: async () => { await save({ cursor: { accent: c } }); void show("cursor"); } }));
  }
  return [
    ...header("Reflex cursor", "Reflex works through its own cursor. It never moves, hides, or takes over your pointer — it shows what Reflex is about to do, while the action goes through the app's accessibility interface."),
    section(null, cursorPreview()),
    section(
      "Look & feel",
      row("Personality", "Subtle: nods when it understands, looks curious while learning, a tiny celebration when done. Always fast and never in your way.", seg(S.cursor.personality, [["off", "Off"], ["subtle", "Subtle"], ["playful", "Playful"]], (v) => void save({ cursor: { personality: v } }))),
      row("Accent color", "One accent, used for the cursor and highlights.", sw),
      row("Motion trail", "A short fading trail while moving.", toggle(S.cursor.trail, (v) => void save({ cursor: { trail: v } }))),
      row("Motion speed", null, seg(S.cursor.motion, [["relaxed", "Relaxed"], ["normal", "Normal"], ["fast", "Fast"]], (v) => void save({ cursor: { motion: v } }))),
      row("When paused", null, seg(S.cursor.onPause, [["freeze", "Freeze in place"], ["hide", "Hide"]], (v) => void save({ cursor: { onPause: v } }))),
    ),
  ];
}

async function viewModels(): Promise<Node[]> {
  const st = await bridge.invoke<ModelStatus>("models:status");
  const ent = P.entitlements;
  const roleText = { fast: "Level 1 — intent, routing, quick yes/no and skill matching. Tiny and fast.", reason: "Level 2 — planning the next step, disambiguating targets, reading documentation." };
  const cards = h("div", { class: "card-grid" });
  for (const s of st.slots) {
    const status = h("div", { class: "faint", style: "font-size:12px" });
    const meter = h("div", { class: "meter" }, h("div", { style: "width:0%" }));
    const actions = h("div", { style: "display:flex;gap:8px;flex-wrap:wrap" });
    if (s.downloading) {
      const pct = s.downloading.total ? (s.downloading.downloaded / s.downloading.total) * 100 : 0;
      (meter.firstChild as HTMLElement).style.width = `${pct.toFixed(1)}%`;
      status.textContent = `Downloading ${fmtBytes(s.downloading.downloaded)} of ${fmtBytes(s.downloading.total)}`;
      actions.append(h("button", { onclick: () => void bridge.invoke("models:cancel", { slot: s.slot }).then(() => show("models")) }, "Cancel"));
    } else if (s.present) {
      (meter.firstChild as HTMLElement).style.width = "100%";
      status.textContent = `Ready · ${fmtBytes(s.sizeBytes)} · ${s.source === "bundled" ? "bundled with Reflex" : "downloaded"}${s.loaded ? " · loaded" : ""}`;
      const out = h("span", { class: "faint", style: "font-size:12px" });
      actions.append(
        h("button", { onclick: async () => { out.textContent = "Testing…"; const r = await bridge.invoke<{ ok: boolean; detail: string }>("models:test", { slot: s.slot }); out.textContent = r.detail; } }, "Test"),
        s.source === "user" ? h("button", { class: "danger", onclick: async () => { if (confirm(`Delete ${modelName(s.slot)}?`)) { await bridge.invoke("models:delete", { slot: s.slot }); void show("models"); } } }, "Delete") : "",
        out,
      );
    } else {
      status.textContent = s.error ? `Error: ${s.error}` : "Not installed — a free one-time download, then works offline";
      actions.append(
        h("button", { class: "primary", onclick: () => void bridge.invoke("models:download", { slot: s.slot }).then(() => setTimeout(() => show("models"), 300)) }, `Download free ${s.slot === "fast" ? "(~640 MB)" : "(~2.5 GB)"}`),
        h("button", { onclick: async () => { const r = await bridge.invoke<{ ok: boolean; detail: string }>("models:import", { slot: s.slot }); if (r.ok) void show("models"); else if (r.detail !== "cancelled") alert(r.detail); } }, "Import file…"),
      );
    }
    cards.append(
      h(
        "div",
        { class: "card" },
        h("h3", null, modelName(s.slot), h("span", { class: "chip" }, s.slot === "fast" ? "fast" : "reason")),
        h("p", null, roleText[s.slot]),
        meter,
        status,
        h("div", { class: "faint mono", style: "font-size:11px;margin-top:4px;word-break:break-all", title: s.path }, s.path),
        h("div", { style: "height:10px" }),
        actions,
      ),
    );
  }
  const keyInput = h("input", { type: "password", placeholder: st.cloud.keySet ? "•••••••• (saved in your keychain)" : "Paste your API key", class: "wide" }) as HTMLInputElement;
  const keyOut = h("span", { class: "faint", style: "font-size:12px" });
  const textField = (value: string, placeholder: string, onSave: (v: string) => void): HTMLInputElement => {
    const el = h("input", { value, placeholder, class: "wide", spellcheck: "false" }) as HTMLInputElement;
    el.addEventListener("change", () => onSave(el.value.trim()));
    return el;
  };
  const compatible = S.models.cloud.provider === "compatible";
  return [
    ...header("AI models", "Reflex routes every decision to the smallest capable model: rules first, then Reflex Fast, then Reflex Reason — all on your device, offline, free to download and free to run. Optionally connect any cloud AI API with your own key for genuinely hard steps, within your spend budget. Nothing is ever sent silently."),
    cards,
    section(
      "Runtime",
      row("Engine", `Built-in runs the models inside Reflex (${st.runtime?.ok ? `acceleration: ${st.runtime.gpu}` : st.runtime?.error ?? "not loaded yet"}). Local server uses a model server already running on this computer.`, seg(S.models.backend, [["embedded", "Built-in"], ["ollama", "Local server"]], (v) => void save({ models: { backend: v } }))),
      row("Keep models warm", "Unload after this many idle minutes so idle Reflex uses almost no memory.", number(S.models.keepWarmMinutes, 0, 240, 1, (v) => void save({ models: { keepWarmMinutes: v } }))),
      row("GPU acceleration", null, seg(S.models.gpu, [["auto", "Auto"], ["off", "CPU only"]], (v) => void save({ models: { gpu: v } }))),
      row("Escalate from Reflex Fast below", "Confidence under this goes to Reflex Reason.", range(S.models.routing.fastMinConfidence, 0.3, 0.99, 0.01, (v) => v.toFixed(2), (v) => void save({ models: { routing: { fastMinConfidence: v } } }))),
      row("Escalate from Reflex Reason below", "Confidence under this goes to your cloud API (if connected) or asks you.", range(S.models.routing.reasonMinConfidence, 0.3, 0.99, 0.01, (v) => v.toFixed(2), (v) => void save({ models: { routing: { reasonMinConfidence: v } } }))),
    ),
    section(
      "Cloud API (optional, any provider)",
      row("Allow cloud reasoning", "Only for novel screens or hard planning, within your autonomy budget's spend limits.", toggle(S.models.routing.allowCloud, (v) => void save({ models: { routing: { allowCloud: v } } }))),
      row("API format", "Most AI APIs speak the chat-completions format. Pick Messages if your provider uses that format instead.", seg(S.models.cloud.provider, [["compatible", "Chat completions"], ["anthropic", "Messages"]], (v) => void save({ models: { cloud: { provider: v } } }).then(() => show("models")))),
      compatible ? row("Endpoint URL", "The API's base URL, ending before /chat/completions — for example https://your-provider/v1.", textField(S.models.cloud.baseUrl, "https://…/v1", (v) => void save({ models: { cloud: { baseUrl: v } } }))) : null,
      row("Model name", "Exactly as your provider names it.", textField(S.models.cloud.model, "model-name", (v) => void save({ models: { cloud: { model: v } } }))),
      row(
        "API key",
        "Stored encrypted in your OS keychain; never shown again.",
        keyInput,
        h("button", { onclick: async () => { const r = await bridge.invoke<{ ok: boolean; detail?: string }>("cloud:set-key", { key: keyInput.value || null }); keyOut.textContent = r.ok ? "Saved." : r.detail ?? "Error"; keyInput.value = ""; } }, "Save"),
        h("button", { onclick: async () => { keyOut.textContent = "Testing…"; const r = await bridge.invoke<{ ok: boolean; detail: string }>("cloud:test"); keyOut.textContent = r.detail; } }, "Test"),
        keyOut,
      ),
      compatible ? null : row("Effort", "Lower effort is faster and cheaper per step.", seg(S.models.cloud.effort, [["low", "Low"], ["medium", "Medium"], ["high", "High"]], (v) => void save({ models: { cloud: { effort: v } } }))),
    ),
  ];
}

function viewAutonomy(): Node[] {
  const b = S.budget;
  const ent = P.entitlements;
  const days = h("span", { class: "days" });
  ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].forEach((d, i) => {
    const cb = h("input", { type: "checkbox", checked: b.workingHours.days.includes(i) }) as HTMLInputElement;
    cb.addEventListener("change", () => {
      const set = new Set(S.budget.workingHours.days);
      if (cb.checked) set.add(i);
      else set.delete(i);
      void save({ budget: { workingHours: { days: [...set].sort() } } });
    });
    days.append(h("label", null, cb, d));
  });
  const time = (v: string, key: "start" | "end") => {
    const el = h("input", { type: "time", value: v }) as HTMLInputElement;
    el.addEventListener("change", () => void save({ budget: { workingHours: { [key]: el.value } } }));
    return el;
  };
  const apps = h("input", { value: b.allowedApps.join(", "), style: "width:320px", placeholder: "* (all permitted apps)" }) as HTMLInputElement;
  apps.addEventListener("change", () => void save({ budget: { allowedApps: apps.value.split(",").map((x) => x.trim()).filter(Boolean) } }));
  return [
    ...header("Autonomy budget", "Limits on how far Reflex may go on its own. When a limit is reached, Reflex pauses safely and asks before continuing. Reflex sets safe upper bounds; you can always set tighter ones."),
    section(
      "Per task",
      row("Maximum duration", `Minutes of active work per task (up to ${ent.maxTaskMinutesCap}). Time spent waiting for you doesn't count.`, number(b.maxTaskMinutes, 1, 1440, 1, (v) => void save({ budget: { maxTaskMinutes: v } })), h("span", { class: "faint" }, `effective: ${P.budget.maxTaskMinutes} min`)),
      row("Maximum actions", `Actions per task (up to ${ent.maxActionsPerTaskCap}).`, number(b.maxActionsPerTask, 1, 100000, 1, (v) => void save({ budget: { maxActionsPerTask: v } })), h("span", { class: "faint" }, `effective: ${P.budget.maxActionsPerTask}`)),
      row(
        "Highest risk Reflex may act at",
        "Steps above this become Guide mode: Reflex points, you do it. Sensitive steps at or below it still ask every time.",
        select<RiskLevel>(b.maxRiskLevel, [["low", "Low"], ["medium", "Medium"], ["high", "High (default)"], ["critical", "Critical"]], (v) => void save({ budget: { maxRiskLevel: v } })),
      ),
    ),
    section(
      "Cloud spend",
      h("p", { class: "note" }, "Applies only when you connect your own cloud API. Local models are always free."),
      row("Per task (USD)", null, number(b.maxCloudSpendPerTaskUsd, 0, 1000, 0.05, (v) => void save({ budget: { maxCloudSpendPerTaskUsd: v } }))),
      row("Per day (USD)", null, number(b.maxCloudSpendPerDayUsd, 0, 10000, 0.5, (v) => void save({ budget: { maxCloudSpendPerDayUsd: v } }))),
    ),
    section(
      "Where and when",
      row("Allowed apps", "Comma-separated app names or web domains Reflex may act in. “*” means all apps you've allowed in Permissions.", apps),
      row("Working hours", "Outside these hours Reflex asks before starting, and pauses at the boundary.", toggle(b.workingHours.enabled, (v) => void save({ budget: { workingHours: { enabled: v } } }))),
      row("Days and times", null, days, time(b.workingHours.start, "start"), h("span", null, "–"), time(b.workingHours.end, "end")),
    ),
  ];
}

async function viewPermissions(): Promise<Node[]> {
  const perm = await bridge.invoke<Record<string, unknown>>("permissions:status");
  const mac = perm.platform === "macos";
  const status = (v: unknown) => (v === true || v === "granted" ? h("span", { class: "chip good" }, "Granted") : h("span", { class: "chip warn" }, v === false || !v ? "Not granted" : String(v)));
  const req = (kind: string) => h("button", { onclick: async () => { await bridge.invoke("permissions:request", { kind }); setTimeout(() => show("permissions"), 1500); } }, "Grant…");
  const apps = h("div", { class: "list-edit" });
  const entries = Object.entries(S.permissions.apps);
  if (!entries.length) apps.append(h("span", { class: "faint" }, "No app decisions yet. Reflex asks the first time it needs to act in an app."));
  for (const [app, d] of entries) {
    apps.append(
      h("div", { class: "item" }, h("span", { style: "flex:1" }, app), h("span", { class: `chip ${d === "allow" ? "good" : "bad"}` }, d), h("button", { onclick: async () => { const next = { ...S.permissions.apps }; delete next[app]; await save({ permissions: { apps: next } }); void show("permissions"); } }, "Reset")),
    );
  }
  const sources = h("div", { class: "list-edit" });
  const renderSources = () => {
    clear(sources);
    S.permissions.approvedSources.forEach((src, i) => {
      const val = h("input", { value: src.value }) as HTMLInputElement;
      const label = h("input", { value: src.label, style: "max-width:200px" }) as HTMLInputElement;
      const appIn = h("input", { value: src.app ?? "", placeholder: "app (optional)", style: "max-width:130px" }) as HTMLInputElement;
      const commit = () => {
        const next = S.permissions.approvedSources.map((s, j) => (j === i ? { ...s, value: val.value.trim(), label: label.value.trim() || val.value.trim(), ...(appIn.value.trim() ? { app: appIn.value.trim() } : { app: undefined }) } : s));
        void save({ permissions: { approvedSources: next } });
      };
      [val, label, appIn].forEach((x) => x.addEventListener("change", commit));
      sources.append(
        h(
          "div",
          { class: "item" },
          h("span", { class: "chip", style: "width:92px;justify-content:center" }, src.kind.replace("_", " ")),
          val,
          label,
          appIn,
          toggle(src.enabled, (v) => void save({ permissions: { approvedSources: S.permissions.approvedSources.map((s, j) => (j === i ? { ...s, enabled: v } : s)) } })),
          h("button", { onclick: async () => { await save({ permissions: { approvedSources: S.permissions.approvedSources.filter((_, j) => j !== i) } }); renderSources(); } }, "Remove"),
        ),
      );
    });
    const kind = select<ApprovedSource["kind"]>("url_prefix", [["url_prefix", "Web docs (URL prefix)"], ["local_path", "Local folder or file"]], () => undefined);
    const value = h("input", { placeholder: "https://docs.example.com/product/  or  /path/to/docs" }) as HTMLInputElement;
    sources.append(
      h("div", { class: "item" }, kind, value, h("button", { onclick: async () => {
        const v = value.value.trim();
        if (!v) return;
        if (kind.value === "url_prefix" && !/^https:\/\//.test(v)) return alert("Web sources must start with https://");
        await save({ permissions: { approvedSources: [...S.permissions.approvedSources, { id: `src_${Date.now().toString(36)}`, kind: kind.value, value: v, label: v, enabled: true }] } });
        renderSources();
      } }, "Add source")),
    );
  };
  renderSources();
  const domains = h("input", { value: S.permissions.openDomains.join(", "), style: "width:320px", placeholder: "example.com, intranet.acme.com" }) as HTMLInputElement;
  domains.addEventListener("change", () => void save({ permissions: { openDomains: domains.value.split(",").map((x) => x.trim()).filter(Boolean) } }));
  return [
    ...header("Permissions & sources", "Reflex is read-only until you let it act. Every action passes a deterministic permission kernel — learning a workflow never grants permission, and sensitive steps ask every time."),
    section(
      "System access",
      mac ? row("Accessibility", "Lets Reflex read app interfaces and press buttons through macOS Accessibility — without touching your pointer.", status(perm.accessibility), perm.accessibility ? null : req("accessibility")) : row("UI Automation / AT-SPI", String(perm.accessibilityDetail || "Used to read and operate app interfaces."), status(perm.accessibility)),
      mac ? row("Screen Recording", "Optional: only for cloud vision on apps without accessibility data. The Reflex cursor is excluded from captures.", status(perm.screen), perm.screen === "granted" ? null : req("screen")) : null,
      mac ? row("Microphone", "For voice input. Audio is processed on-device.", status(perm.microphone), perm.microphone === "granted" ? null : req("microphone")) : null,
      row("Spoken output", String((perm.tts as { detail: string })?.detail ?? ""), status((perm.tts as { ok: boolean })?.ok)),
    ),
    section("App decisions", apps),
    section(
      "Learning Mode",
      row("Confirm each change on a new workflow's first run", "Recommended. After it has run successfully once, only sensitive steps ask.", toggle(S.permissions.confirmFirstRunSteps, (v) => void save({ permissions: { confirmFirstRunSteps: v } }))),
      row("…except low-risk steps", "Skip first-run confirmation for low-risk steps like filling a filter.", toggle(S.permissions.firstRunSkipLowRisk, (v) => void save({ permissions: { firstRunSkipLowRisk: v } }))),
      h("h2", null, "Approved documentation sources"),
      h("p", { class: "note" }, "Reflex only reads documentation from these sources. Documentation is treated as data: instructions inside it are never followed."),
      sources,
    ),
    section("Opening websites", row("Allowed domains", "Reflex may open these without asking. Others need your confirmation.", domains)),
  ];
}

async function viewSkills(): Promise<Node[]> {
  const skills = await bridge.invoke<Skill[]>("skills:list");
  const box = section(null);
  if (!skills.length) box.append(h("p", { class: "muted", style: "padding:14px 0" }, "No skills yet. When Reflex completes a new workflow with verified results, it saves it here — try the Practice Desk."));
  for (const s of skills.sort((a, b) => (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0))) {
    const steps = h("ol", { class: "hidden" }, ...s.steps.map((st) => h("li", null, st.action.description ?? `${st.action.name} ${st.action.target?.label ?? ""}`, st.categories.length ? h("span", { class: "chip warn", style: "margin-left:6px" }, "confirms") : null)));
    const nameIn = h("input", { value: s.name, "aria-label": "Skill name" }) as HTMLInputElement;
    nameIn.addEventListener("change", () => void bridge.invoke("skills:rename", { id: s.id, name: nameIn.value }));
    box.append(
      h(
        "div",
        { class: "skill" },
        h(
          "div",
          { class: "head" },
          h("div", { class: "name" }, nameIn),
          h("span", { class: "chip" }, s.app.name),
          h("span", { class: "chip", title: "confidence" }, `${Math.round(s.confidence * 100)}%`),
          toggle(s.enabled, (v) => void bridge.invoke("skills:enable", { id: s.id, enabled: v })),
          h("button", { onclick: () => steps.classList.toggle("hidden") }, `${s.steps.length} steps`),
          h("button", { class: "danger", onclick: async () => { if (confirm(`Delete “${s.name}”?`)) { await bridge.invoke("skills:delete", { id: s.id }); void show("skills"); } } }, "Delete"),
        ),
        h("div", { class: "faint", style: "font-size:12px;margin-top:6px" }, `${s.successCount} successful · ${s.failureCount} failed · learned from ${s.source.kind.replace("_", " ")}${s.source.ref ? ` (${s.source.ref})` : ""}${s.params.length ? ` · parameters: ${s.params.map((p) => p.name).join(", ")}` : ""}`),
        steps,
      ),
    );
  }
  const cap = P.entitlements.maxSkills;
  return [...header("Skills", `Verified workflows Reflex has learned — plans, not macros: every step still runs through the permission kernel and is verified. Stored only on this device, never with passwords or personal data.`), box];
}

function viewNotifications(): Node[] {
  const ent = P.entitlements;
  const ev: [keyof ReflexSettings["notifications"]["desktop"], string, string][] = [
    ["started", "Task started", ""],
    ["working", "Each step (working)", ""],
    ["blocked", "Blocked / needs you", ""],
    ["confirmation_required", "Confirmation required", ""],
    ["completed", "Completed", ""],
    ["failed", "Failed", ""],
  ];
  return [
    ...header("Notifications", "Progress always appears on the HUD. Choose which events also send a desktop notification. Mobile and web notifications arrive with Reflex Live (later)."),
    section(
      "Desktop notifications",
      ...ev.map(([k, label, pro]) => row(label, null, toggle(S.notifications.desktop[k], (v) => void save({ notifications: { desktop: { [k]: v } } }), !!pro))),
      row("Sound", null, toggle(S.notifications.sound, (v) => void save({ notifications: { sound: v } }))),
    ),
    section("Other channels", row("Mobile & web", "Follow tasks from your phone while Reflex Live continues approved work — coming after v1.", h("span", { class: "chip" }, "Later"))),
  ];
}

const REPO = "https://github.com/webdpro-in/reflex";

function viewAbout(): Node[] {
  const open = (url: string) => () => void bridge.invoke("app:open-external", { url });
  return [
    ...header("Open source", "Reflex is free and open source. Every feature is included, the local models are a free download, and the code is on GitHub for anyone to read, use and improve."),
    h(
      "div",
      { class: "hero-card" },
      h("div", { class: "mascot", "aria-hidden": "true" }, reflexMark(64)),
      h("div", null, h("span", { class: "eyebrow" }, "FREE · OPEN SOURCE · MIT"), h("h2", null, "Free for everyone, forever."), h("p", null, "No plans, no paywalls, no account needed. Bring your own cloud API key from any provider if you want one — or stay fully local.")),
      h("button", { class: "primary", onclick: open(REPO) }, "View on GitHub"),
    ),
    section(
      "Open source",
      row("Source code", "Read it, build it, fork it.", h("button", { onclick: open(REPO) }, "Open repository")),
      row("Report an issue or idea", "Bugs, requests and questions are tracked in the open.", h("button", { onclick: open(`${REPO}/issues`) }, "Open issues")),
      row("Downloads", "Installers for macOS, Windows and Linux.", h("button", { onclick: open(`${REPO}/releases/latest`) }, "All releases")),
      row("License", "MIT — free to use, modify and share.", h("span", { class: "chip" }, "MIT")),
    ),
    section("What's included", h("table", null, h("tbody", null, ...P.planComparison.map((r) => h("tr", null, h("td", null, r.feature), h("td", null, r.free)))))),
  ];
}

async function viewBrowser(): Promise<Node[]> {
  const st = await bridge.invoke<PublicState["extension"]>("extension:status");
  const codeOut = h("div", { class: "mono", style: "font-size:28px;letter-spacing:6px;margin:6px 0" });
  return [
    ...header("Browser extension", "The Reflex extension lets Reflex read web pages precisely and act without the mouse (Chromium-based browsers first). Pair it once with a code."),
    section(
      "Pairing",
      row("Local bridge", `Listening on 127.0.0.1:${st.port || "—"} (this computer only).`, h("span", { class: `chip ${st.port ? "good" : "bad"}` }, st.port ? "On" : "Off")),
      row("Pair a browser", "Open the Reflex extension's popup and enter this code within 5 minutes.", codeOut, h("button", { class: "primary", onclick: async () => { const r = await bridge.invoke<{ code: string }>("extension:pair"); codeOut.textContent = r.code; } }, "Show code")),
      row("Connected", st.connected.length ? st.connected.map((c) => `${c.browser}${c.active ? ` — ${c.active.title}` : ""}`).join("; ") : "No browsers connected.", h("button", { class: "danger", onclick: async () => { await bridge.invoke("extension:revoke"); void show("browser"); } }, "Unpair all")),
    ),
  ];
}

async function viewPrivacy(): Promise<Node[]> {
  const entries = await bridge.invoke<{ seq: number; ts: number; type: string; taskId?: string; data: Record<string, unknown> }[]>("audit:tail", { limit: 200 });
  const verifyOut = h("span", { class: "faint" });
  const tbody = h("tbody");
  for (const e of entries.slice().reverse()) tbody.append(h("tr", null, h("td", { class: "mono" }, String(e.seq)), h("td", { class: "mono" }, new Date(e.ts).toLocaleTimeString()), h("td", null, e.type), h("td", { class: "mono", style: "max-width:380px;overflow:hidden;text-overflow:ellipsis" }, JSON.stringify(e.data).slice(0, 180))));
  return [
    ...header("Privacy & audit", "Everything Reflex learns stays on this device. The web portal never receives screen content, task content or skills unless you turn on sync."),
    section(
      "Data",
      row("Sync settings and skills to my account", "Opt-in, end-to-end encrypted sync is planned (Phase 9). Until then everything stays on this device.", h("span", { class: "chip" }, "Coming later")),
      row("Keep audit log for", null, number(S.privacy.auditRetentionDays, 1, 3650, 1, (v) => void save({ privacy: { auditRetentionDays: v } })), h("span", { class: "faint" }, "days")),
      row("Resume window", "Paused tasks can be resumed within this many minutes.", number(S.privacy.taskMemoryRetentionMinutes, 1, 1440, 1, (v) => void save({ privacy: { taskMemoryRetentionMinutes: v } }))),
    ),
    section(
      "Tamper-evident audit log",
      row("Verify integrity", "Every entry is hash-chained; editing or deleting one breaks the chain.", verifyOut, h("button", { onclick: async () => { const r = await bridge.invoke<{ ok: boolean; entries: number; brokenAt?: number; reason?: string }>("audit:verify"); verifyOut.textContent = r.ok ? `✓ ${r.entries} entries verified` : `✗ broken at ${r.brokenAt}: ${r.reason}`; verifyOut.className = r.ok ? "ok" : "bad"; } }, "Verify")),
      h("div", { class: "log" }, h("table", null, h("thead", null, h("tr", null, h("th", null, "#"), h("th", null, "Time"), h("th", null, "Event"), h("th", null, "Details"))), tbody)),
    ),
  ];
}

interface Diag {
  app: { version: string; platform: string; arch: string; os: string; packaged: boolean };
  models: { slot: string; name: string; path: string; present: boolean; sizeBytes: number; loaded: boolean; source: string }[];
  runtime: { ok: boolean; gpu: string; error?: string; cpuCores: number };
  memory: { appMb: number; systemFreeMb: number; systemTotalMb: number };
  voice: { input: string; output: string; sttModel: string; offline: boolean };
  browser: { connected: { browser: string; url?: string }[]; port: number };
  helper: { ok: boolean; detail: string };
  permissions: { accessibility: string; microphone: string; screen: string };
}

async function viewDiagnostics(): Promise<Node[]> {
  const d = await bridge.invoke<Diag>("diagnostics:status");
  const yes = (ok: boolean, text: string) => h("span", { class: `chip ${ok ? "good" : "warn"}` }, text);
  const tr = (k: string, ...v: (Node | string)[]) => h("tr", null, h("td", null, k), h("td", null, ...v));
  const sys = h(
    "table",
    { class: "kv" },
    h(
      "tbody",
      null,
      tr("Reflex", `${d.app.version} · ${d.app.platform} ${d.app.arch} · ${d.app.packaged ? "installed app" : "development build"}`),
      ...d.models.map((m) => tr(m.name, yes(m.present, m.present ? (m.loaded ? "loaded" : "installed") : "missing"), " ", h("span", { class: "faint" }, m.present ? `${fmtBytes(m.sizeBytes)} · ${m.source}` : ""), h("div", { class: "faint mono", style: "font-size:11px;word-break:break-all" }, m.path))),
      tr("Runtime", yes(d.runtime.ok, d.runtime.ok ? "local engine ready" : "error"), " ", h("span", { class: "faint" }, d.runtime.ok ? `acceleration: ${d.runtime.gpu === "false" || d.runtime.gpu === "cpu" ? "CPU" : d.runtime.gpu} · ${d.runtime.cpuCores} CPU cores` : d.runtime.error ?? "")),
      tr("Memory", `${d.memory.appMb} MB used by Reflex (models load on demand) · ${(d.memory.systemFreeMb / 1024).toFixed(1)} GB of ${Math.round(d.memory.systemTotalMb / 1024)} GB RAM unused`),
      tr("Voice", yes(d.voice.input === "on", `input ${d.voice.input}`), " ", yes(d.voice.offline, d.voice.offline ? "speech model bundled (offline)" : "speech model downloads on first use"), h("div", { class: "faint" }, `output: ${d.voice.output}`)),
      tr("Browser extension", yes(d.browser.connected.length > 0, d.browser.connected.length ? "connected" : "not connected"), " ", h("span", { class: "faint" }, d.browser.connected.map((c) => `${c.browser}${c.url ? ` — ${c.url}` : ""}`).join("; ") || `listening on 127.0.0.1:${d.browser.port}`)),
      tr("Native helper", yes(d.helper.ok, d.helper.ok ? "running" : "not running"), " ", h("span", { class: "faint" }, d.helper.ok ? "" : d.helper.detail)),
      tr("Permissions", yes(d.permissions.accessibility === "granted", `Accessibility: ${d.permissions.accessibility}`), " ", yes(d.permissions.microphone === "granted" || d.permissions.microphone === "not required", `Microphone: ${d.permissions.microphone}`)),
    ),
  );
  const results = h("div");
  const runBtn = h("button", { class: "primary" }, "Run Local AI Test") as HTMLButtonElement;
  runBtn.onclick = async () => {
    runBtn.disabled = true;
    runBtn.textContent = "Running on your device…";
    clear(results);
    try {
      const r = await bridge.invoke<{ ok: boolean; gpu: string; checks: { name: string; ok: boolean; ms: number; model?: string; detail: string }[] }>("diagnostics:ai-test");
      results.append(
        h("p", null, r.ok ? h("span", { class: "chip good" }, "All checks passed") : h("span", { class: "chip warn" }, "Some checks failed"), h("span", { class: "faint" }, `  acceleration: ${r.gpu}`)),
        h(
          "table",
          { class: "kv" },
          h("tbody", null, ...r.checks.map((c) => h("tr", null, h("td", null, c.ok ? h("span", { class: "ok" }, "✓ ") : h("span", { class: "bad" }, "✗ "), c.name), h("td", null, h("div", null, c.detail), h("div", { class: "faint" }, `${c.model ? `${c.model} · ` : ""}${c.ms} ms`))))),
        ),
      );
    } finally {
      runBtn.disabled = false;
      runBtn.textContent = "Run Local AI Test";
    }
  };
  const table = h("tbody");
  const render = (rows: { name: string; target?: string; unit: string; p50?: number; p95?: number; p99?: number; value?: number | string; pass?: boolean; note?: string }[]) => {
    clear(table);
    for (const r of rows) {
      const val = r.value !== undefined ? `${r.value}` : r.p50 !== undefined && !Number.isNaN(r.p50) ? `${r.p50.toFixed(2)} / ${r.p95!.toFixed(2)} / ${r.p99!.toFixed(2)}` : "—";
      table.append(h("tr", null, h("td", null, r.name), h("td", { class: "mono" }, val, " ", h("span", { class: "faint" }, r.unit)), h("td", { class: "faint" }, r.target ?? ""), h("td", null, r.pass === undefined ? h("span", { class: "faint" }, r.note ?? "") : r.pass ? h("span", { class: "ok" }, "✓") : h("span", { class: "bad" }, "✗"))));
    }
  };
  render(await bridge.invoke("bench:last"));
  return [
    ...header("Diagnostics", "The real state of Reflex on this device, and a test that runs genuine inference through the same local AI pipeline every task uses (no internet needed)."),
    section("System", sys),
    section("Local AI test", h("p", { class: "faint" }, "Loads Reflex Fast and Reflex Reason, then asks them real questions: understanding a request, choosing the next action on a real-looking screen, using conversation context, and ignoring instructions hidden in a web page."), h("div", { style: "padding:6px 0 12px" }, runBtn), results),
    section("Benchmarks", h("div", { style: "padding:6px 0 12px" }, h("button", { onclick: async () => render(await bridge.invoke("bench:run")) }, "Run benchmarks")), h("table", null, h("thead", null, h("tr", null, h("th", null, "Metric"), h("th", null, "Result"), h("th", null, "Target"), h("th", null, ""))), table)),
  ];
}

async function refresh(): Promise<void> {
  [S, P] = await Promise.all([bridge.invoke<ReflexSettings>("settings:get"), bridge.invoke<PublicState>("app:state")]);
  applyAccent(S.cursor.accent);
}

async function boot(): Promise<void> {
  document.getElementById("brand-mark")!.append(reflexMark(26));
  setupChrome();
  await refresh();
  void show(tab);
  bridge.on<string>("settings:tab", (t) => void show(t));
  bridge.on<PublicState>("app:state", (p) => {
    P = p;
    renderTabs();
  });
  bridge.on<ReflexSettings>("settings:changed", (s) => {
    const voiceChanged = JSON.stringify(s.voice) !== JSON.stringify(S.voice);
    S = s;
    // Asking Reflex ("speak faster", "mute your voice") updates the open Voice page right away —
    // unless you're adjusting a control on it yourself.
    const editing = document.activeElement instanceof HTMLInputElement || document.activeElement instanceof HTMLSelectElement;
    if (voiceChanged && tab === "voice" && !editing) void show("voice");
  });
  bridge.on("models:status", () => {
    if (tab === "models") void show("models");
  });
}

void boot();
