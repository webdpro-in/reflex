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
  cloudModels: string[];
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

const TABS: { id: string; label: string; pro?: boolean }[] = [
  { id: "general", label: "General" },
  { id: "voice", label: "Voice" },
  { id: "cursor", label: "Cursor" },
  { id: "models", label: "AI models" },
  { id: "autonomy", label: "Autonomy budget" },
  { id: "permissions", label: "Permissions & sources" },
  { id: "skills", label: "Skills" },
  { id: "notifications", label: "Notifications" },
  { id: "account", label: "Plan & account" },
  { id: "browser", label: "Browser extension" },
  { id: "privacy", label: "Privacy & audit" },
  { id: "diagnostics", label: "Diagnostics" },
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
  return h("div", { class: "section" }, title ? h("h2", null, title) : null, ...children);
}

function proLock(text: string): HTMLElement | null {
  if (P.entitlements.plan === "pro") return null;
  return h("div", { class: "pro-lock" }, h("span", { class: "chip pro" }, "PRO"), h("span", null, text), h("button", { style: "margin-left:auto", onclick: () => show("account") }, "See plans"));
}

function header(title: string, lead: string): Node[] {
  return [h("h1", null, title), h("p", { class: "lead" }, lead)];
}

// ───────────── tabs ─────────────

function renderTabs(): void {
  clear(tabsEl);
  for (const t of TABS) {
    tabsEl.append(
      h("button", { class: t.id === tab ? "active" : "", role: "tab", onclick: () => show(t.id) }, t.label, t.pro && P.entitlements.plan !== "pro" ? h("span", { class: "chip pro" }, "PRO") : null),
    );
  }
  const chip = document.getElementById("plan-chip")!;
  chip.textContent = P.entitlements.plan === "pro" ? "PRO" : "FREE";
  chip.className = `chip ${P.entitlements.plan === "pro" ? "pro" : ""}`;
  document.getElementById("nav-foot")!.textContent = `Reflex ${P.version} · ${P.platform}`;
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
    account: viewAccount,
    browser: viewBrowser,
    privacy: viewPrivacy,
    diagnostics: viewDiagnostics,
  };
  const nodes = await (views[id] ?? viewGeneral)();
  main.append(statusStrip(), ...nodes);
  main.focus();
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
      item("Local model", localOk ? (reason?.present ? "Ready" : "Ready (Qwen3-4B not installed)") : "Not ready", localOk, "models"),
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
    ...header("General", "Reflex lives in your menu bar or system tray. Press the shortcut, click the presence button, or (Pro) say the wake phrase, then tell it what to do."),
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
      row("Speech recognition model", "Whisper base ships with Reflex and works offline. The others download once from Hugging Face (internet needed the first time).", select(S.voice.sttModel, [["onnx-community/whisper-base.en", "Whisper base — bundled, offline (default)"], ["onnx-community/whisper-tiny.en", "Whisper tiny — fastest (downloads once)"], ["onnx-community/whisper-small.en", "Whisper small — most accurate (downloads once)"]], (v) => void save({ voice: { sttModel: v } }), !ent.voiceInput)),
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
        s.source === "user" ? h("button", { class: "danger", onclick: async () => { if (confirm(`Delete ${s.name}?`)) { await bridge.invoke("models:delete", { slot: s.slot }); void show("models"); } } }, "Delete") : "",
        out,
      );
    } else {
      status.textContent = s.error ? `Error: ${s.error}` : "Not installed — needed once, then works offline";
      actions.append(
        h("button", { class: "primary", onclick: () => void bridge.invoke("models:download", { slot: s.slot }).then(() => setTimeout(() => show("models"), 300)) }, `Download ${s.slot === "fast" ? "(~640 MB)" : "(~2.5 GB)"}`),
        h("button", { onclick: async () => { const r = await bridge.invoke<{ ok: boolean; detail: string }>("models:import", { slot: s.slot }); if (r.ok) void show("models"); else if (r.detail !== "cancelled") alert(r.detail); } }, "Import file…"),
      );
    }
    cards.append(
      h(
        "div",
        { class: "card" },
        h("h3", null, s.name, h("span", { class: "chip" }, s.slot === "fast" ? "fast" : "reason")),
        h("p", null, roleText[s.slot]),
        meter,
        status,
        h("div", { class: "faint mono", style: "font-size:11px;margin-top:4px;word-break:break-all", title: s.path }, s.path),
        h("div", { style: "height:10px" }),
        actions,
      ),
    );
  }
  const keyInput = h("input", { type: "password", placeholder: st.cloud.keySet ? "•••••••• (saved in your keychain)" : "sk-ant-…", style: "width:260px", disabled: !ent.cloudReasoning }) as HTMLInputElement;
  const keyOut = h("span", { class: "faint", style: "font-size:12px" });
  return [
    ...header("AI models", "Reflex routes every decision to the smallest capable model: rules first, then Qwen3-0.6B, then Qwen3-4B — all on your device, offline, at zero cost. The optional cloud tier (Pro, your own API key) is used only for genuinely hard steps, within your spend budget, and never receives anything silently."),
    cards,
    section(
      "Runtime",
      row("Engine", `Embedded runs Qwen3 in-process (${st.runtime?.ok ? `GPU: ${st.runtime.gpu}` : st.runtime?.error ?? "not loaded yet"}). Ollama uses a local Ollama server with qwen3:0.6b / qwen3:4b.`, seg(S.models.backend, [["embedded", "Embedded"], ["ollama", "Ollama"]], (v) => void save({ models: { backend: v } }))),
      row("Keep models warm", "Unload after this many idle minutes so idle Reflex uses almost no memory.", number(S.models.keepWarmMinutes, 0, 240, 1, (v) => void save({ models: { keepWarmMinutes: v } }))),
      row("GPU acceleration", null, seg(S.models.gpu, [["auto", "Auto"], ["off", "CPU only"]], (v) => void save({ models: { gpu: v } }))),
      row("Escalate from Qwen3-0.6B below", "Confidence under this goes to Qwen3-4B.", range(S.models.routing.fastMinConfidence, 0.3, 0.99, 0.01, (v) => v.toFixed(2), (v) => void save({ models: { routing: { fastMinConfidence: v } } }))),
      row("Escalate from Qwen3-4B below", "Confidence under this goes to the cloud (Pro) or asks you.", range(S.models.routing.reasonMinConfidence, 0.3, 0.99, 0.01, (v) => v.toFixed(2), (v) => void save({ models: { routing: { reasonMinConfidence: v } } }))),
    ),
    section(
      "Cloud reasoning (Level 4)",
      proLock("Cloud reasoning is part of Reflex Pro. Free runs fully local.") ?? h("span"),
      row("Allow cloud reasoning", "Only for novel screens or hard planning, within your autonomy budget's spend limits.", toggle(S.models.routing.allowCloud, (v) => void save({ models: { routing: { allowCloud: v } } }), !ent.cloudReasoning)),
      row(
        "Anthropic API key",
        "Stored encrypted in your OS keychain; never shown again.",
        keyInput,
        h("button", { disabled: !ent.cloudReasoning, onclick: async () => { const r = await bridge.invoke<{ ok: boolean; detail?: string }>("cloud:set-key", { key: keyInput.value || null }); keyOut.textContent = r.ok ? "Saved." : r.detail ?? "Error"; keyInput.value = ""; } }, "Save"),
        h("button", { disabled: !ent.cloudReasoning, onclick: async () => { keyOut.textContent = "Testing…"; const r = await bridge.invoke<{ ok: boolean; detail: string }>("cloud:test"); keyOut.textContent = r.detail; } }, "Test"),
        keyOut,
      ),
      row("Cloud model", null, select(S.models.cloud.model, P.cloudModels.map((m) => [m, m] as [string, string]), (v) => void save({ models: { cloud: { model: v } } }), !ent.cloudReasoning)),
      row("Effort", "Lower effort is faster and cheaper per step.", seg(S.models.cloud.effort, [["low", "Low"], ["medium", "Medium"], ["high", "High"]], (v) => void save({ models: { cloud: { effort: v } } }))),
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
    ...header("Autonomy budget", "Limits on how far Reflex may go on its own. When a limit is reached, Reflex pauses safely and asks before continuing. Your plan sets the upper bounds; you can always set tighter ones."),
    section(
      "Per task",
      row("Maximum duration", `Minutes of active work per task (your plan allows up to ${ent.maxTaskMinutesCap}). Time spent waiting for you doesn't count.`, number(b.maxTaskMinutes, 1, 1440, 1, (v) => void save({ budget: { maxTaskMinutes: v } })), h("span", { class: "faint" }, `effective: ${P.budget.maxTaskMinutes} min`)),
      row("Maximum actions", `Actions per task (plan limit ${ent.maxActionsPerTaskCap}).`, number(b.maxActionsPerTask, 1, 100000, 1, (v) => void save({ budget: { maxActionsPerTask: v } })), h("span", { class: "faint" }, `effective: ${P.budget.maxActionsPerTask}`)),
      row(
        "Highest risk Reflex may act at",
        "Steps above this become Guide mode: Reflex points, you do it. Sensitive steps at or below it still ask every time.",
        select<RiskLevel>(b.maxRiskLevel, [["low", "Low"], ["medium", "Medium"], ["high", "High (default)"], ["critical", "Critical"]], (v) => void save({ budget: { maxRiskLevel: v } })),
      ),
    ),
    section(
      "Cloud spend",
      proLock("Cloud reasoning (and its spend limits) is part of Reflex Pro.") ?? h("span"),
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
      mac ? row("Microphone", "For voice input (Pro). Audio is processed on-device.", status(perm.microphone), perm.microphone === "granted" ? null : req("microphone")) : null,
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
  return [...header("Skills", `Verified workflows Reflex has learned — plans, not macros: every step still runs through the permission kernel and is verified. Stored only on this device, never with passwords or personal data.${cap ? ` Your plan keeps up to ${cap} skills.` : ""}`), box];
}

function viewNotifications(): Node[] {
  const ent = P.entitlements;
  const ev: [keyof ReflexSettings["notifications"]["desktop"], string, string][] = [
    ["started", "Task started", ""],
    ["working", "Each step (working)", ent.perStepDesktopNotifications ? "" : "Pro"],
    ["blocked", "Blocked / needs you", ""],
    ["confirmation_required", "Confirmation required", ""],
    ["completed", "Completed", ""],
    ["failed", "Failed", ""],
  ];
  return [
    ...header("Notifications", "Progress always appears on the HUD. Choose which events also send a desktop notification. Mobile and web notifications arrive with Reflex Live (later)."),
    section(
      "Desktop notifications",
      ...ev.map(([k, label, pro]) => row(label, pro ? "Per-step updates are part of Reflex Pro." : null, toggle(S.notifications.desktop[k], (v) => void save({ notifications: { desktop: { [k]: v } } }), !!pro))),
      row("Sound", ent.notificationSounds ? null : "Part of Reflex Pro.", toggle(S.notifications.sound, (v) => void save({ notifications: { sound: v } }), !ent.notificationSounds)),
    ),
    section("Other channels", row("Mobile & web", "Follow tasks from your phone while Reflex Live continues approved work — coming after v1.", h("span", { class: "chip" }, "Later"))),
  ];
}

async function viewAccount(): Promise<Node[]> {
  const a = P.account;
  const table = h("table", null, h("thead", null, h("tr", null, h("th", null, ""), h("th", null, "Free"), h("th", null, "Pro"))), h("tbody", null, ...P.planComparison.map((r) => h("tr", null, h("td", null, r.feature), h("td", null, r.free), h("td", null, r.pro)))));
  const out = h("span", { class: "faint" });
  const nodes: Node[] = [
    ...header("Plan & account", "Reflex works fully on the Free plan without an account. Pro expands capability, runtime and convenience — it never locks the core local experience."),
    section(
      "Your plan",
      row(
        a.plan === "pro" ? "Reflex Pro" : "Reflex Free",
        a.signedIn ? `Signed in as ${a.email}${a.expiresAt ? ` · license valid until ${new Date(a.expiresAt).toLocaleDateString()}` : ""}` : a.source === "dev" ? "Developer plan override (this build only)." : "Not signed in.",
        a.signedIn ? h("button", { onclick: async () => { await bridge.invoke("account:sign-out"); await refresh(); void show("account"); } }, "Sign out") : h("button", { class: "primary", onclick: async () => { out.textContent = "Opening your browser…"; const st = await bridge.invoke<PublicState["account"]>("account:link"); out.textContent = st.linking ? `Confirm code ${st.linking.userCode} in your browser.` : st.error ?? ""; } }, "Link account / upgrade"),
        out,
      ),
      a.linking ? h("p", { class: "note" }, `Waiting for you to confirm code ${a.linking.userCode} at ${a.linking.verifyUrl}`) : null,
      a.error ? h("p", { class: "note bad" }, a.error) : null,
    ),
    section("Compare", table),
    section("Reflex Live", row("Cloud continuation", "An optional cloud worker that can continue approved tasks when this computer is unavailable, send progress to your phone, and hand tasks back. Planned after v1.", h("button", { onclick: () => void bridge.invoke("app:open-external", { url: "https://reflex.waspid.com/live" }) }, "Join waitlist"))),
  ];
  if (P.dev) {
    nodes.push(
      section(
        "Developer",
        row("Simulate plan", "Development builds only: test Free and Pro features locally without the portal.", seg((a.source === "dev" ? a.plan : "none") as "free" | "pro" | "none", [["none", "License"], ["free", "Free"], ["pro", "Pro"]], async (v) => { await bridge.invoke("account:dev-plan", { plan: v === "none" ? null : v }); await refresh(); void show("account"); })),
      ),
    );
  }
  return nodes;
}

async function viewBrowser(): Promise<Node[]> {
  const st = await bridge.invoke<PublicState["extension"]>("extension:status");
  const codeOut = h("div", { class: "mono", style: "font-size:28px;letter-spacing:6px;margin:6px 0" });
  return [
    ...header("Browser extension", "The Reflex extension lets Reflex read web pages precisely and act without the mouse (Chrome and Edge first). Pair it once with a code."),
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
      tr("Runtime", yes(d.runtime.ok, d.runtime.ok ? "llama.cpp ready" : "error"), " ", h("span", { class: "faint" }, d.runtime.ok ? `acceleration: ${d.runtime.gpu === "false" || d.runtime.gpu === "cpu" ? "CPU" : d.runtime.gpu} · ${d.runtime.cpuCores} CPU cores` : d.runtime.error ?? "")),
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
    section("Local AI test", h("p", { class: "faint" }, "Loads Qwen3-0.6B and Qwen3-4B, then asks them real questions: understanding a request, choosing the next action on a real-looking screen, using conversation context, and ignoring instructions hidden in a web page."), h("div", { style: "padding:6px 0 12px" }, runBtn), results),
    section("Benchmarks", h("div", { style: "padding:6px 0 12px" }, h("button", { onclick: async () => render(await bridge.invoke("bench:run")) }, "Run benchmarks")), h("table", null, h("thead", null, h("tr", null, h("th", null, "Metric"), h("th", null, "Result"), h("th", null, "Target"), h("th", null, ""))), table)),
  ];
}

async function refresh(): Promise<void> {
  [S, P] = await Promise.all([bridge.invoke<ReflexSettings>("settings:get"), bridge.invoke<PublicState>("app:state")]);
  applyAccent(S.cursor.accent);
}

async function boot(): Promise<void> {
  document.getElementById("brand-mark")!.append(reflexMark(22));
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
