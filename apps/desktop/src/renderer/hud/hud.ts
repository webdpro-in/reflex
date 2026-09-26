import { bridge, clear, h, icon, reflexMark } from "../shared/bridge.js";

interface ConfirmReq {
  id: string;
  summary: string;
  risk: string;
  categories: string[];
  kind: "sensitive_action" | "app_permission" | "outside_hours" | "budget_extension" | "first_run_step";
  app?: string;
}
interface ChatTurn {
  instruction: string;
  status: string;
  answer?: string;
  reason?: string;
}
interface ChatsPayload {
  list: { id: string; title: string; updatedAt: number; turns: number; current: boolean }[];
  current: { id: string; title: string; turns: ChatTurn[] } | null;
  expanded: boolean;
}

const body = document.body;
const card = document.getElementById("card")!;
const live = document.getElementById("live")!;
const status = document.getElementById("status")!;
const instruction = document.getElementById("instruction")!;
const progress = document.getElementById("progress")!;
const bar = document.getElementById("bar")!;
const prompt = document.getElementById("prompt")!;
const report = document.getElementById("report")!;
const notices = document.getElementById("notices")!;
const messages = document.getElementById("messages")!;
const chatList = document.getElementById("chat-list")!;
const chatTitle = document.getElementById("chat-title")!;
const empty = document.getElementById("empty")!;
const thread = document.getElementById("thread")!;
const pauseBtn = document.getElementById("pause") as HTMLButtonElement;
const stopBtn = document.getElementById("stop") as HTMLButtonElement;
const resumeBtn = document.getElementById("resume") as HTMLButtonElement;
const newBtn = document.getElementById("new-chat") as HTMLButtonElement;
const toggleBtn = document.getElementById("toggle") as HTMLButtonElement;
const closeBtn = document.getElementById("close") as HTMLButtonElement;
const grip = document.getElementById("grip")!;
document.getElementById("mark")!.append(reflexMark(20));
pauseBtn.append(icon("pause", 16, 2.2));
stopBtn.append(icon("stop", 16, 2));
resumeBtn.append(icon("play", 16, 2));
newBtn.append(icon("plus", 18, 2));
closeBtn.append(icon("x", 16, 2));

let currentPromptId: string | null = null;
let hovering = false;
let finished = true;
let expanded = false;
let hideTimer = 0;

/** Natural height of the content (the card itself is clamped to the window, so measure its parts). */
function fit(): void {
  requestAnimationFrame(() => {
    const top = document.getElementById("top")!.offsetHeight;
    void bridge.invoke("hud:resize", { height: top + thread.scrollHeight + 16 + 12 });
  });
}
new ResizeObserver(fit).observe(card);
new ResizeObserver(fit).observe(live);

function renderToggle(): void {
  clear(toggleBtn);
  toggleBtn.append(icon(expanded ? "collapse" : "chats", 17, 2));
  toggleBtn.title = expanded ? "Show only the current reply" : "Show chats";
  body.classList.toggle("expanded", expanded);
  body.classList.toggle("narrow", window.innerWidth < 560);
  empty.classList.toggle("hidden", !(expanded && !messages.childElementCount && live.classList.contains("hidden")));
}
addEventListener("resize", renderToggle);

function reveal(): void {
  clearTimeout(hideTimer);
  card.classList.remove("hidden");
}

function hidePanel(): void {
  card.classList.add("hidden");
  setTimeout(() => void bridge.invoke("hud:hide"), 200);
}

function setRunning(running: boolean, paused = false): void {
  pauseBtn.classList.toggle("hidden", !running);
  stopBtn.classList.toggle("hidden", !running && !paused);
  resumeBtn.classList.toggle("hidden", !paused);
}

pauseBtn.onclick = () => void bridge.invoke("task:control", { cmd: "pause" });
stopBtn.onclick = () => void bridge.invoke("task:control", { cmd: "stop" });
resumeBtn.onclick = () => void bridge.invoke("task:control", { cmd: "resume" });
closeBtn.onclick = hidePanel;
toggleBtn.onclick = () => {
  expanded = !expanded;
  renderToggle();
  void bridge.invoke("panel:expand", { expanded });
  fit();
};
newBtn.onclick = async () => {
  await bridge.invoke("chats:new");
  if (finished) live.classList.add("hidden");
  renderToggle();
};
card.addEventListener("mouseenter", () => (hovering = true));
card.addEventListener("mouseleave", () => (hovering = false));

// ── Resize grip: the panel hangs from the top-right corner, so it grows left and down ──
grip.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  grip.setPointerCapture(e.pointerId);
  const start = { x: e.screenX, y: e.screenY, w: window.outerWidth, h: window.outerHeight };
  let raf = 0;
  const move = (ev: PointerEvent) => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const width = Math.round(start.w + (start.x - ev.screenX));
      const height = Math.round(start.h + (ev.screenY - start.y));
      void bridge.invoke("panel:resize", { width, height });
    });
  };
  const up = () => {
    grip.removeEventListener("pointermove", move);
    grip.removeEventListener("pointerup", up);
  };
  grip.addEventListener("pointermove", move);
  grip.addEventListener("pointerup", up);
});

function reply(id: string, value: unknown): void {
  void bridge.invoke("hud:reply", { id, value });
  if (currentPromptId === id) {
    clear(prompt);
    currentPromptId = null;
    fit();
  }
}

// ── Chats ──
function renderChats(p: ChatsPayload): void {
  expanded = p.expanded;
  clear(chatList);
  for (const c of p.list) {
    const del = h("button", { class: "del", title: "Delete chat", "aria-label": "Delete chat" }, "×");
    del.onclick = async (e) => {
      e.stopPropagation();
      await bridge.invoke("chats:delete", { id: c.id });
    };
    chatList.append(
      h(
        "li",
        {
          class: c.current ? "current" : "",
          title: `${c.title} — ${new Date(c.updatedAt).toLocaleString()}`,
          onclick: () => void bridge.invoke("chats:open", { id: c.id }),
        },
        h("span", { class: "t" }, c.title),
        del,
      ),
    );
  }
  if (!p.list.length) chatList.append(h("li", { class: "" }, h("span", { class: "t" }, "No past chats yet")));
  chatTitle.textContent = p.current?.title ?? "New chat";
  clear(messages);
  for (const t of p.current?.turns ?? []) {
    const ok = t.status === "completed";
    const text = ok ? t.answer || "Done." : t.reason || (t.status === "stopped" ? "Stopped." : t.status === "paused" ? "Paused." : "I couldn't finish that.");
    messages.append(h("div", { class: "turn" }, h("div", { class: "you" }, t.instruction), h("div", { class: `reflex ${ok ? "" : "bad"}` }, text)));
  }
  renderToggle();
  fit();
  requestAnimationFrame(() => (thread.scrollTop = thread.scrollHeight));
}

bridge.on<ChatsPayload>("hud:chats", renderChats);
bridge.on<{ view: "chats" | "current" }>("hud:open", (m) => {
  reveal();
  if (m.view === "chats" && !expanded) {
    expanded = true;
    void bridge.invoke("panel:expand", { expanded: true });
  }
  renderToggle();
  fit();
});

// ── The live task ──
bridge.on<{ taskId: string; instruction: string }>("hud:show", (m) => {
  reveal();
  finished = false;
  live.className = "";
  live.classList.remove("done-in-chat");
  instruction.textContent = m.instruction;
  status.textContent = "Working on it…";
  progress.classList.add("off");
  bar.style.width = "0";
  clear(notices);
  clear(prompt);
  clear(report);
  setRunning(true);
  renderToggle();
  fit();
});

bridge.on<{ text: string; progress?: { index: number; total: number } }>("hud:status", (m) => {
  if (finished) return;
  status.textContent = m.text;
  if (m.progress && m.progress.total > 1) {
    progress.classList.remove("off");
    bar.style.width = `${Math.round(((m.progress.index + 0.5) / m.progress.total) * 100)}%`;
  }
  fit();
});

bridge.on<{ text: string; tone: "info" | "warn" }>("hud:notice", (m) => {
  notices.append(h("li", { class: m.tone }, m.text));
  while (notices.children.length > 3) notices.firstElementChild?.remove();
  fit();
});

bridge.on<{ title: string; items: { label: string; detail: string; meta?: string }[]; footer: string }>("hud:report", (m) => {
  reveal();
  clear(report);
  report.append(
    h("h3", null, m.title),
    h("ul", null, ...m.items.map((i) => h("li", null, h("span", { class: "name", title: i.label }, i.label), h("span", { class: "meta" }, i.meta ?? ""), h("span", { class: "why" }, i.detail)))),
    m.footer ? h("div", { class: "foot" }, m.footer) : "",
  );
  fit();
});

bridge.on<{ status: string; text: string }>("hud:finish", (m) => {
  finished = true;
  live.className = m.status === "completed" ? "done" : m.status === "failed" || m.status === "blocked" ? "failed" : "";
  status.textContent = m.text;
  const resumable = m.status === "paused" || m.status === "stopped";
  setRunning(false, resumable);
  if (m.status === "completed") bar.style.width = "100%";
  clear(prompt);
  // In the chat view the finished request already appears as a message.
  live.classList.toggle("done-in-chat", expanded && !resumable && !report.childElementCount);
  fit();
  // In compact mode a short answer fades after a few seconds; details, failures and the full chat stay.
  const keep = expanded || report.childElementCount > 0 || m.status === "failed" || m.status === "blocked" || resumable;
  const hideLater = () => {
    if (hovering || currentPromptId || !finished || expanded) {
      if (finished && !expanded) hideTimer = window.setTimeout(hideLater, 2000);
      return;
    }
    hidePanel();
  };
  if (!keep) hideTimer = window.setTimeout(hideLater, 7000);
});

bridge.on<ConfirmReq>("hud:confirm", (req) => {
  reveal();
  currentPromptId = req.id;
  clear(prompt);
  const riskTone = req.risk === "critical" || req.risk === "high" ? "bad" : req.risk === "medium" ? "warn" : "";
  const destructive = req.categories.some((c) => c === "delete" || c === "payment" || c === "external_message" || c === "publish");
  const title =
    req.kind === "app_permission" ? `Allow Reflex to act in ${req.app}?` : req.kind === "budget_extension" ? "Autonomy budget reached" : req.summary;
  const buttons =
    req.kind === "app_permission"
      ? [
          h("button", { class: "cs-btn primary", onclick: () => reply(req.id, "allow_always_app") }, `Always allow in ${req.app}`),
          h("button", { class: "cs-btn", onclick: () => reply(req.id, "allow") }, "Allow once"),
          h("button", { class: "cs-btn", onclick: () => reply(req.id, "deny") }, "Don't allow"),
        ]
      : req.kind === "budget_extension"
        ? [h("button", { class: "cs-btn primary", onclick: () => reply(req.id, "allow") }, "Extend once"), h("button", { class: "cs-btn", onclick: () => reply(req.id, "deny") }, "Stop here")]
        : [h("button", { class: "cs-btn", onclick: () => reply(req.id, "deny") }, "Cancel"), h("button", { class: `cs-btn primary ${destructive ? "danger" : ""}`, onclick: () => reply(req.id, "allow") }, "Confirm")];
  prompt.append(
    h("div", { class: "q" }, title),
    req.kind === "budget_extension" ? h("div", { class: "explain" }, req.summary) : "",
    req.categories.length ? h("div", null, h("span", { class: `chip ${riskTone}` }, `${req.risk} risk`), " ", ...req.categories.map((c) => h("span", { class: "chip" }, c.replace(/_/g, " ")))) : "",
    h("div", { class: "row" }, ...buttons),
    h("div", { class: "hint" }, "You can also say “yes” or “no”. This covers this one step only."),
  );
  fit();
});

bridge.on<{ id: string; question: string; options: string[]; allowText: boolean }>("hud:ask", (m) => {
  reveal();
  currentPromptId = m.id;
  clear(prompt);
  const input = m.allowText ? (h("input", { placeholder: "Type your answer…", "aria-label": "Your answer" }) as HTMLInputElement) : null;
  const send = () => {
    if (input && input.value.trim()) reply(m.id, { text: input.value.trim() });
  };
  input?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") send();
  });
  prompt.append(
    h("div", { class: "q" }, m.question),
    h(
      "div",
      { class: "row" },
      input,
      input ? h("button", { class: "cs-btn primary", onclick: send }, "Send") : null,
      ...m.options.map((o, i) => h("button", { class: `cs-btn ${!input && i === 0 ? "primary" : ""}`, onclick: () => reply(m.id, { choice: o }) }, o)),
    ),
  );
  fit();
  input?.focus();
});

bridge.on<{ id: string; description: string; canAuto: boolean; explain: string }>("hud:guide", (m) => {
  reveal();
  currentPromptId = m.id;
  clear(prompt);
  prompt.append(
    h("div", { class: "q" }, m.canAuto ? m.description : `Your turn: ${m.description}`),
    m.explain ? h("div", { class: "explain" }, m.explain) : "",
    h("div", { class: "hint" }, m.canAuto ? "The Reflex cursor is pointing at it. Do it yourself to learn it, or let Reflex do this step." : "The Reflex cursor is pointing at it. Do this step with your own mouse; I'll continue when I see it's done."),
    h(
      "div",
      { class: "row" },
      h("button", { class: "cs-btn primary", onclick: () => reply(m.id, "done") }, "I did it"),
      m.canAuto ? h("button", { class: "cs-btn", onclick: () => reply(m.id, "auto") }, "Do it for me") : null,
      h("button", { class: "cs-btn", onclick: () => reply(m.id, "skip") }, "Skip"),
      h("button", { class: "cs-btn", onclick: () => reply(m.id, "stop") }, "Stop"),
    ),
  );
  fit();
});

bridge.on<{ id: string }>("hud:clear-prompt", (m) => {
  if (currentPromptId === m.id) {
    clear(prompt);
    currentPromptId = null;
    fit();
  }
});

setRunning(false);
renderToggle();
