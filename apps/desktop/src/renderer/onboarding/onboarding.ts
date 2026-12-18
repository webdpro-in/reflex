import type { ReflexSettings } from "@reflex/core";
import { applyAccent, bridge, clear, fmtBytes, h, reflexMark } from "../shared/bridge.js";

interface State {
  platform: string;
  dev: boolean;
  entitlements: { plan: string; voiceOutput: boolean; voiceInput: boolean };
  shortcuts: { activateLabel: string; stopLabel: string };
}

const page = document.getElementById("page")!;
const steps = document.getElementById("steps")!;
const back = document.getElementById("back") as HTMLButtonElement;
const next = document.getElementById("next") as HTMLButtonElement;
const count = document.getElementById("count")!;

let S: ReflexSettings;
let P: State;
let i = 0;
let poll = 0;

const pages: (() => Promise<Node[]> | Node[])[] = [welcome, permissions, act, models, voice, shortcut, tryIt];

async function refresh(): Promise<void> {
  [S, P] = await Promise.all([bridge.invoke<ReflexSettings>("settings:get"), bridge.invoke<State>("app:state")]);
  applyAccent(S.cursor.accent);
}

async function go(n: number): Promise<void> {
  clearInterval(poll);
  i = Math.max(0, Math.min(pages.length - 1, n));
  clear(steps);
  pages.forEach((_, k) => steps.append(h("span", { class: k <= i ? "done" : "" })));
  clear(page);
  page.append(...(await pages[i]()));
  back.style.visibility = i === 0 ? "hidden" : "visible";
  next.textContent = i === pages.length - 1 ? "Finish" : "Continue";
  count.textContent = `${i + 1} of ${pages.length}`;
}

back.onclick = () => void go(i - 1);
next.onclick = async () => {
  if (i === pages.length - 1) {
    await bridge.invoke("onboarding:complete");
    return;
  }
  void go(i + 1);
};

function welcome(): Node[] {
  const native = h("div", { class: "native", title: "your cursor" });
  native.innerHTML = '<svg width="18" height="24" viewBox="0 0 18 24" aria-hidden="true"><path d="M1 1 L1 19 L5.5 14.8 L8.6 22 L11.4 20.8 L8.4 13.8 L14.5 13.6 Z" fill="currentColor" stroke="var(--bg)" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  const demo = h(
    "div",
    { class: "pointer-demo" },
    h("div", { class: "btn" }, "Apply filter"),
    native,
    h("span", { class: "tag", style: "left:30px;top:124px" }, "your cursor — stays put"),
    h("span", { class: "tag", style: "left:14px;top:6px" }, "Reflex cursor"),
  );
  const r = reflexMark(30);
  r.classList.add("reflex");
  demo.append(r);
  return [
    h("h1", null, "Meet Reflex"),
    h("p", { class: "lead" }, "Reflex is an AI worker that lives beside your screen. It has its own cursor and its own voice, learns how your software works from approved documentation, and remembers it — so it gets faster every time."),
    h(
      "div",
      { class: "hero" },
      demo,
      h(
        "ul",
        { class: "bullets" },
        h("li", null, "Your cursor and keyboard stay yours — always."),
        h("li", null, "It asks before anything sensitive, every time."),
        h("li", null, "Stop it instantly with a shortcut or by saying “Stop Reflex”."),
        h("li", null, "Runs locally first; the cloud only when needed."),
      ),
    ),
  ];
}

async function permissions(): Promise<Node[]> {
  const st = await bridge.invoke<Record<string, unknown>>("permissions:status");
  const mac = st.platform === "macos";
  const item = (title: string, text: string, ok: boolean, kind?: string) =>
    h(
      "div",
      { class: "item" },
      h("div", { class: "text" }, h("b", null, title), h("span", null, text)),
      ok ? h("span", { class: "chip good" }, "Granted") : kind ? h("button", { class: "primary", onclick: async () => { await bridge.invoke("permissions:request", { kind }); } }, "Grant") : h("span", { class: "chip warn" }, "Unavailable"),
    );
  poll = window.setInterval(async () => {
    const s2 = await bridge.invoke<Record<string, unknown>>("permissions:status");
    if (JSON.stringify(s2) !== JSON.stringify(st)) void go(i);
  }, 2000);
  const nodes: Node[] = [
    h("h1", null, "Let Reflex see your apps"),
    h("p", { class: "lead" }, mac ? "macOS asks you to approve each permission once. Reflex uses them only while it's working on a task you gave it." : "Reflex reads app interfaces through your system's accessibility layer, only while it's working on a task you gave it."),
  ];
  const items = h("div", { class: "items" });
  if (mac) {
    items.append(
      item("Accessibility", "Read app interfaces and press buttons semantically — never by moving your pointer.", st.accessibility === true, "accessibility"),
      item("Microphone (optional)", "Talk to Reflex. Speech is recognized on your Mac; no audio leaves it.", st.microphone === "granted", "microphone"),
      item("Screen Recording (optional)", "Only for cloud vision on apps without accessibility data. Reflex's cursor is always excluded.", st.screen === "granted", "screen"),
    );
  } else {
    items.append(item(st.platform === "windows" ? "UI Automation" : "AT-SPI accessibility", String(st.accessibilityDetail || "Available."), st.accessibility === true));
  }
  items.append(h("div", { class: "item" }, h("div", { class: "text" }, h("b", null, "Opening apps and websites works right away"), h("span", null, "Accessibility is needed to read and click inside other apps."))));
  nodes.push(items);
  return nodes;
}

function act(): Node[] {
  const choose = async (mode: "act" | "read_only") => {
    await bridge.invoke("settings:set", { permissions: { mode } });
    await refresh();
    void go(i);
  };
  const choice = (mode: "act" | "read_only", title: string, text: string) =>
    h("div", { class: `item choice ${S.permissions.mode === mode ? "selected" : ""}`, onclick: () => void choose(mode) }, h("div", { class: "text" }, h("b", null, title), h("span", null, text)));
  return [
    h("h1", null, "How much should Reflex do?"),
    h("p", { class: "lead" }, "You can change this any time. Either way, Reflex asks the first time it works in a new app, confirms deleting, paying, sending or submitting every time, and never types passwords."),
    h(
      "div",
      { class: "items" },
      choice("act", "Let Reflex act (recommended)", "Reflex performs tasks with its own cursor through each app's accessibility interface. You stay in control with confirmations and the stop shortcut."),
      choice("read_only", "Read-only (Guide mode)", "Reflex points to where to click and explains each step; you do the clicking."),
    ),
  ];
}

async function models(): Promise<Node[]> {
  const st = await bridge.invoke<{ slots: { slot: "fast" | "reason"; name: string; present: boolean; sizeBytes: number; downloading?: { downloaded: number; total: number } }[] }>("models:status");
  const busy = st.slots.some((s) => s.downloading);
  if (busy) poll = window.setInterval(() => void go(i), 1000);
  const card = (s: (typeof st.slots)[number], desc: string, size: string) => {
    const pct = s.downloading?.total ? (s.downloading.downloaded / s.downloading.total) * 100 : s.present ? 100 : 0;
    return h(
      "div",
      { class: "item" },
      h(
        "div",
        { class: "text" },
        h("b", null, s.slot === "fast" ? "Reflex Fast" : "Reflex Reason"),
        h("span", null, desc),
        h("div", { class: "meter" }, h("div", { style: `width:${pct.toFixed(1)}%` })),
        h("span", { class: "faint" }, s.present ? `Installed (${fmtBytes(s.sizeBytes)})` : s.downloading ? `${fmtBytes(s.downloading.downloaded)} of ${fmtBytes(s.downloading.total)}` : size),
      ),
      s.present || s.downloading ? "" : h("span", { style: "display:flex;gap:6px" }, h("button", { class: "primary", onclick: async () => { await bridge.invoke("models:download", { slot: s.slot }); setTimeout(() => void go(i), 400); } }, "Download"), h("button", { onclick: async () => { await bridge.invoke("models:import", { slot: s.slot }); void go(i); } }, "Import file…")),
    );
  };
  return [
    h("h1", null, "Local AI"),
    h("p", { class: "lead" }, "Two Reflex models run on your computer, offline and free. Reflex Fast is already installed. Download Reflex Reason once — free, about 2.5 GB — for smarter multi-step planning. After that, everything works without internet."),
    h(
      "div",
      { class: "items" },
      card(st.slots.find((s) => s.slot === "fast")!, "Fast decisions: understanding requests, routing, yes/no.", "~640 MB"),
      card(st.slots.find((s) => s.slot === "reason")!, "Planning steps and reading documentation.", "~2.5 GB"),
    ),
  ];
}

async function voice(): Promise<Node[]> {
  const nodes: Node[] = [
    h("h1", null, "Talk to Reflex"),
    h("p", { class: "lead" }, "Click the blue button in the task bar to talk hands-free, or the microphone to dictate. Reflex speaks only when it needs you or has an answer you asked for — “The form is ready. Do you want me to submit it?” — and never narrates what it's doing. Speech stays on your computer."),
  ];
  const voices = await bridge.invoke<{ id: string; name: string; lang: string; quality: string }[]>("voice:voices");
  const lang = navigator.language.slice(0, 2);
  const sel = h("select", null, h("option", { value: "" }, "System default"), ...voices.filter((v) => v.lang.startsWith(lang) && v.quality !== "novelty").map((v) => h("option", { value: v.id, selected: v.id === S.voice.voiceId }, `${v.name} (${v.lang})`))) as HTMLSelectElement;
  sel.onchange = () => void bridge.invoke("settings:set", { voice: { voiceId: sel.value || null } });
  nodes.push(
    h("div", { class: "items" }, h("div", { class: "item" }, h("div", { class: "text" }, h("b", null, "Choose a voice"), h("span", null, "Speed, volume and verbosity are in Settings → Voice.")), sel, h("button", { onclick: () => void bridge.invoke("voice:preview", { voiceId: sel.value || null, rate: S.voice.rate, volume: S.voice.volume }) }, "Preview"))),
  );
  return nodes;
}

function shortcut(): Node[] {
  return [
    h("h1", null, "Call Reflex from anywhere"),
    h("p", { class: "lead" }, "Press the shortcut in any app, then type (or say) what you want done. Press the stop shortcut at any moment to halt Reflex immediately. You can change both in Settings."),
    h(
      "div",
      { class: "items" },
      h("div", { class: "item" }, h("div", { class: "text" }, h("b", null, "Ask Reflex"), h("span", null, "Opens the task bar, already focused.")), h("kbd", { class: "big-kbd" }, P.shortcuts.activateLabel)),
      h("div", { class: "item" }, h("div", { class: "text" }, h("b", null, "Stop / pause"), h("span", null, "Works in every state. Reflex never resumes on its own.")), h("kbd", { class: "big-kbd" }, P.shortcuts.stopLabel)),
      h("div", { class: "item" }, h("div", { class: "text" }, h("b", null, "Presence button"), h("span", null, P.platform === "macos" ? "The Reflex icon in your menu bar shows whether it's idle, working, paused or waiting for you." : "The Reflex icon in your system tray shows whether it's idle, working, paused or waiting for you."))),
    ),
  ];
}

function tryIt(): Node[] {
  const example = (say: string, what: string) => h("div", { class: "item" }, h("div", { class: "text" }, h("b", null, `“${say}”`), h("span", null, what)));
  return [
    h("h1", null, "Try it on your own computer"),
    h("p", { class: "lead" }, `Press ${P.shortcuts.activateLabel}, then type or say what you want done. For example:`),
    h(
      "div",
      { class: "items" },
      example("Open Calculator and calculate 234 multiplied by 87", "Reflex opens Calculator, types the calculation, and reads the result back to you."),
      example("Open Chrome and search for Apple", "Then try “Open the official website” or “Go back” — Reflex remembers what you were doing."),
      example("Find the files in Downloads that are clearly unnecessary", "Reflex looks through the folder, explains each one, and asks before moving anything to the Trash."),
      example("Show me how to change my wallpaper", "📖 Teach mode: Reflex points at each step and explains it."),
    ),
    h("p", { class: "faint" }, "Want a safe place to experiment first? ", h("a", { href: "#", onclick: (e: Event) => { e.preventDefault(); void bridge.invoke("app:open-practice"); } }, "Open the Practice Desk sandbox"), "."),
  ];
}

void refresh().then(() => go(0));
