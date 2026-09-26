import { bridge, clear, h, icon } from "../shared/bridge.js";

type Mode = "fast" | "teach";

interface OpenPayload {
  listening: boolean;
  voiceAvailable: boolean;
  surface: string | null;
  busy: boolean;
  shortcut: string;
  suggestions: Suggestion[];
  onboarding: boolean;
  mode: Mode;
  think: boolean;
  voiceMode: boolean;
}
interface Suggestion {
  text: string;
  kind: "skill" | "recent" | "hint";
}

const body = document.body;
const input = document.getElementById("input") as HTMLInputElement;
const plus = document.getElementById("plus") as HTMLButtonElement;
const think = document.getElementById("think") as HTMLButtonElement;
const mic = document.getElementById("mic") as HTMLButtonElement;
const go = document.getElementById("go") as HTMLButtonElement;
const list = document.getElementById("suggestions")!;
const menu = document.getElementById("menu")!;
const context = document.getElementById("context")!;
const wave = document.getElementById("wave")!;
const voiceText = document.getElementById("voice-text")!;
const modeFast = document.getElementById("mode-fast") as HTMLButtonElement;
const modeTeach = document.getElementById("mode-teach") as HTMLButtonElement;

plus.append(icon("plus", 24, 1.8));
think.prepend(icon("brain", 20, 1.6));
mic.append(icon("mic", 21, 1.8));
modeFast.append(icon("bolt", 14, 2), h("span", null, "Fast"));
modeTeach.append(icon("book", 14, 2), h("span", null, "Teach"));
for (let i = 0; i < 9; i++) wave.append(h("span"));

let state: OpenPayload | null = null;
let items: Suggestion[] = [];
let active = -1;
let dictating = false;
let voiceMode = false;
let mode: Mode = "fast";
let thinkOn = false;

function fit(): void {
  requestAnimationFrame(() => {
    const width = voiceMode ? 360 : 820;
    void bridge.invoke("taskbar:resize", { height: document.body.scrollHeight, width });
  });
}
new ResizeObserver(fit).observe(document.getElementById("stack")!);

// ── Send / voice button: blue waveform when empty, ↑ arrow once there's text ──
function renderGo(): void {
  clear(go);
  if (voiceMode) {
    go.className = "go";
    go.title = "End voice mode";
    go.setAttribute("aria-label", "End voice mode");
    go.append(icon("x", 20, 2.2));
    return;
  }
  const hasText = input.value.trim().length > 0;
  go.className = hasText ? "go send" : "go";
  go.title = hasText ? "Send (Enter)" : state?.voiceAvailable === false ? "Voice is off in Settings" : "Voice mode";
  go.setAttribute("aria-label", hasText ? "Send" : "Voice mode");
  go.append(icon(hasText ? "up" : "wave", hasText ? 22 : 22, hasText ? 2.4 : 2.1));
}

function setMode(m: Mode, persist = true): void {
  mode = m;
  modeFast.setAttribute("aria-checked", String(m === "fast"));
  modeTeach.setAttribute("aria-checked", String(m === "teach"));
  input.placeholder = state?.busy ? "Type stop, pause, or resume…" : m === "teach" ? "What should I teach you to do?" : "Ask anything";
  if (persist) void bridge.invoke("taskbar:set-ui", { taskMode: m });
}

function setThink(on: boolean, persist = true): void {
  thinkOn = on;
  think.classList.toggle("on", on);
  think.setAttribute("aria-pressed", String(on));
  if (persist) void bridge.invoke("taskbar:set-ui", { think: on });
}

modeFast.onclick = () => setMode("fast");
modeTeach.onclick = () => setMode("teach");
think.onclick = () => {
  setThink(!thinkOn);
  input.focus();
};

function renderSuggestions(): void {
  clear(list);
  items.forEach((s, i) => {
    list.append(
      h(
        "li",
        {
          class: i === active ? "active" : "",
          role: "option",
          onmousedown: (e: Event) => {
            e.preventDefault();
            pick(i);
          },
        },
        h("span", { class: "kind" }, s.kind === "skill" ? "Skill" : s.kind === "recent" ? "Recent" : "Try"),
        h("span", null, s.text),
      ),
    );
  });
  fit();
}

function pick(i: number): void {
  const s = items[i];
  if (!s) return;
  if (s.text.includes("…")) {
    input.value = s.text.replace("…", "").trimEnd() + " ";
    input.focus();
    renderGo();
    return;
  }
  input.value = s.text;
  submit();
}

function renderContext(): void {
  if (!state) return;
  context.textContent = state.busy ? "Reflex is working — type stop, pause or resume" : dictating ? "Listening… speak your request" : state.surface ? `Working in ${state.surface}` : "";
}

// ── + menu ──
function closeMenu(): void {
  menu.classList.add("hidden");
  fit();
}
function openMenu(): void {
  clear(menu);
  const item = (ic: string, label: string, fn: () => void) =>
    h(
      "button",
      {
        role: "menuitem",
        onclick: () => {
          closeMenu();
          fn();
        },
      },
      icon(ic, 18),
      label,
    );
  menu.append(
    item("file", "Add a file or folder…", async () => {
      const path = await bridge.invoke<string | null>("taskbar:attach");
      if (path) {
        input.value = `${input.value.trim()} ${JSON.stringify(path)}`.trim() + " ";
        renderGo();
      }
      input.focus();
    }),
    ...(state?.busy ? [item("stop", "Stop the current task", () => void bridge.invoke("task:control", { cmd: "stop" }))] : []),
    item("chats", "Show chats", () => void bridge.invoke("chats:show")),
    item("plus", "New chat", () => {
      void bridge.invoke("chats:new");
      context.textContent = "New chat started — Reflex forgot the earlier conversation.";
      input.focus();
    }),
    item("sandbox", "Open the Practice Desk (safe sandbox)", () => void bridge.invoke("app:open-practice")),
    item("gear", "Settings", () => void bridge.invoke("app:open-settings", {})),
  );
  menu.classList.remove("hidden");
  (menu.firstElementChild as HTMLElement | null)?.focus();
  fit();
}
plus.onclick = () => (menu.classList.contains("hidden") ? openMenu() : closeMenu());

// ── Submit ──
function submit(): void {
  const text = input.value.trim();
  if (!text) return;
  if (dictating) void toggleDictation(false);
  void bridge.invoke("task:start", { text, mode, think: thinkOn });
  input.value = "";
  items = [];
  renderSuggestions();
  renderGo();
}

async function toggleDictation(on: boolean): Promise<void> {
  if (on && state?.voiceAvailable === false) {
    context.textContent = "Voice input is turned off in Settings → Voice.";
    return;
  }
  const r = await bridge.invoke<{ ok: boolean; reason?: string }>("voice:listen", { on, mode: "dictate" });
  dictating = on && r.ok;
  mic.classList.toggle("listening", dictating);
  if (!r.ok) context.textContent = r.reason ?? "Voice input unavailable.";
  else renderContext();
  input.focus();
}
mic.onclick = () => void toggleDictation(!dictating);

async function setVoiceMode(on: boolean): Promise<void> {
  if (on && state?.voiceAvailable === false) {
    context.textContent = "Voice is turned off in Settings → Voice.";
    return;
  }
  const r = await bridge.invoke<{ ok: boolean; reason?: string }>("voice:conversation", { on, mode, think: thinkOn });
  voiceMode = on && r.ok;
  body.classList.toggle("voice", voiceMode);
  body.classList.remove("thinking", "speaking");
  voiceText.textContent = "Listening…";
  if (!r.ok && r.reason) context.textContent = r.reason;
  closeMenu();
  renderGo();
  fit();
  if (!voiceMode) input.focus();
}

go.onclick = () => {
  if (voiceMode) void setVoiceMode(false);
  else if (input.value.trim()) submit();
  else void setVoiceMode(true);
};

input.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    if (active >= 0 && items[active]) pick(active);
    else submit();
  } else if (e.key === "Escape") {
    e.preventDefault();
    if (!menu.classList.contains("hidden")) return closeMenu();
    if (dictating) void toggleDictation(false);
    void bridge.invoke("taskbar:hide");
  } else if (e.key === "ArrowDown" && items.length) {
    e.preventDefault();
    active = Math.min(items.length - 1, active + 1);
    renderSuggestions();
  } else if (e.key === "ArrowUp" && items.length) {
    e.preventDefault();
    active = Math.max(-1, active - 1);
    renderSuggestions();
  } else if (e.key === "," && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void bridge.invoke("app:open-settings", {});
  } else if (e.key.toLowerCase() === "t" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    setMode(mode === "fast" ? "teach" : "fast");
  } else if (e.key.toLowerCase() === "j" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void bridge.invoke("chats:show");
  } else if (e.key.toLowerCase() === "n" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    void bridge.invoke("chats:new");
    context.textContent = "New chat started.";
  } else if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
    e.preventDefault();
    setThink(!thinkOn);
  }
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && voiceMode) void setVoiceMode(false);
});

let suggestTimer = 0;
input.addEventListener("input", () => {
  renderGo();
  clearTimeout(suggestTimer);
  suggestTimer = window.setTimeout(async () => {
    items = input.value.trim() ? await bridge.invoke<Suggestion[]>("task:suggest", { text: input.value }) : [];
    active = -1;
    renderSuggestions();
  }, 90);
});

bridge.on<OpenPayload>("taskbar:open", (p) => {
  state = p;
  input.value = "";
  items = [];
  active = -1;
  voiceMode = p.voiceMode;
  body.classList.toggle("voice", voiceMode);
  dictating = p.listening;
  mic.classList.toggle("listening", dictating);
  mic.classList.toggle("hidden", !p.voiceAvailable);
  setMode(p.mode, false);
  setThink(p.think, false);
  renderSuggestions();
  renderContext();
  renderGo();
  closeMenu();
  requestAnimationFrame(() => {
    input.focus();
    void bridge.invoke("taskbar:ready");
  });
});

bridge.on<{ text: string; final: boolean }>("voice:transcript", (m) => {
  if (voiceMode) {
    voiceText.textContent = m.text;
    return;
  }
  input.value = `${input.value.trim()} ${m.text}`.trim();
  renderGo();
  if (m.final) {
    dictating = false;
    mic.classList.remove("listening");
    renderContext();
  }
  input.focus();
});

bridge.on<{ level: number }>("voice:level", (m) => {
  if (!voiceMode) {
    mic.style.boxShadow = dictating ? `0 0 0 ${Math.min(10, m.level * 90)}px rgba(255,107,114,0.25)` : "";
    return;
  }
  const bars = wave.children;
  for (let i = 0; i < bars.length; i++) {
    const shape = 0.45 + 0.55 * Math.sin(((i + 1) / (bars.length + 1)) * Math.PI);
    const jitter = 0.75 + Math.random() * 0.5;
    (bars[i] as HTMLElement).style.height = `${Math.max(5, Math.min(28, 5 + m.level * 420 * shape * jitter))}px`;
  }
});

bridge.on<{ phase: "listening" | "thinking" | "speaking" | "idle"; text?: string }>("voice:phase", (m) => {
  body.classList.toggle("thinking", m.phase === "thinking");
  body.classList.toggle("speaking", m.phase === "speaking");
  voiceText.textContent = m.text ?? (m.phase === "thinking" ? "Working on it…" : m.phase === "speaking" ? "Speaking…" : "Listening…");
  if (m.phase !== "listening") for (const b of Array.from(wave.children)) (b as HTMLElement).style.height = "";
});

bridge.on<{ on: boolean }>("voice:conversation-state", (m) => {
  voiceMode = m.on;
  body.classList.toggle("voice", voiceMode);
  renderGo();
  fit();
});

bridge.on<{ type: string; detail?: string; progress?: number }>("voice:state", (m) => {
  if (m.type === "loading") {
    const txt = `Preparing on-device speech recognition… ${m.progress ? Math.round(m.progress) + "%" : ""}`;
    if (voiceMode) voiceText.textContent = txt;
    else context.textContent = txt;
  } else if (m.type === "state") renderContext();
  else if (m.type === "error") {
    if (voiceMode) voiceText.textContent = m.detail ?? "Voice problem.";
    else context.textContent = m.detail ?? "Voice input problem.";
    dictating = false;
    mic.classList.remove("listening");
  }
  fit();
});

renderGo();
setMode("fast", false);
