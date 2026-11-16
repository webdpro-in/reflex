import { screen, type BrowserWindow } from "electron";
import {
  StopError,
  newId,
  type ConfirmationAnswer,
  type ConfirmationRequest,
  type HudPresenter,
  type TaskStatus,
} from "@reflex/core";
import { createReflexWindow } from "./window-defaults.js";
import { PLATFORM } from "../env.js";

type Pending =
  | { kind: "confirm"; id: string; req: ConfirmationRequest; resolve: (a: ConfirmationAnswer) => void; reject: (e: unknown) => void }
  | { kind: "ask"; id: string; options: string[]; resolve: (r: { choice?: string; text?: string }) => void; reject: (e: unknown) => void }
  | { kind: "guide"; id: string; canAuto: boolean; resolve: (r: "done" | "skip" | "stop" | "auto") => void; reject: (e: unknown) => void };

/** Gap between the bottom of the work area and the task bar. */
export const BOTTOM_MARGIN = 22;
const EDGE = 12;

/**
 * The minimal HUD (§6): one-line current step, progress, confirmation prompts, and
 * pause/stop. Shown without taking keyboard focus; it only gets focus if the user clicks it.
 */
export class HudController implements HudPresenter {
  private win: BrowserWindow | null = null;
  private pending = new Map<string, Pending>();
  /** Height the renderer's content needs (compact mode fits to it). */
  private contentHeight = 120;
  private ready: Promise<void> | null = null;
  private hideTimer?: NodeJS.Timeout;
  private last: Record<string, unknown> = {};
  onPromptChange: (hasConfirm: boolean) => void = () => {};
  onConfirmation: (request: ConfirmationRequest) => void = () => {};
  onConfirmationAnswer: (request: ConfirmationRequest, answer: ConfirmationAnswer) => void = () => {};
  /** Display the task bar was opened on (the panel follows it on multi-monitor setups). */
  display: () => Electron.Display = () => screen.getPrimaryDisplay();
  /** The user's chosen panel size and mode (persisted in settings). */
  layout: () => { width: number; height: number; expanded: boolean } = () => ({ width: 420, height: 560, expanded: false });
  onUserResize: (size: { width?: number; height?: number; expanded?: boolean }) => void = () => {};

  private ensure(): Promise<void> {
    if (this.win && !this.win.isDestroyed()) return this.ready!;
    this.win = createReflexWindow("hud", {
      width: this.layout().width,
      height: this.contentHeight,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      ...(PLATFORM === "macos" ? { type: "panel" } : PLATFORM === "windows" ? { type: "toolbar" } : {}),
    });
    this.win.setAlwaysOnTop(true, "floating");
    this.win.setContentProtection(true);
    if (PLATFORM === "macos") this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    this.ready = new Promise((resolve) => this.win!.webContents.once("did-finish-load", () => resolve()));
    this.win.on("closed", () => {
      this.win = null;
      this.ready = null;
    });
    return this.ready;
  }

  /**
   * Top-right of the display the user is working on, out of the way of the task bar at the bottom.
   * Compact mode fits the current reply; expanded mode (the whole chat) uses the size the user chose.
   */
  place(): void {
    if (!this.win || this.win.isDestroyed()) return;
    const wa = this.display().workArea;
    const l = this.layout();
    const width = Math.min(l.width, wa.width - EDGE * 2);
    const height = Math.min(l.expanded ? l.height : Math.min(this.contentHeight, l.height), wa.height - EDGE * 2);
    this.win.setBounds({ x: Math.round(wa.x + wa.width - width - EDGE), y: Math.round(wa.y + EDGE), width, height });
  }

  /** The user dragged the panel's resize grip (it grows left and down from the top-right corner). */
  userResize(size: { width?: number; height?: number }): void {
    this.onUserResize(size);
    this.place();
  }

  setExpanded(expanded: boolean): void {
    this.onUserResize({ expanded });
    this.place();
  }

  /** Show the panel without a task (e.g. to browse past chats). */
  async open(view: "chats" | "current"): Promise<void> {
    await this.send("hud:open", { view });
    this.reveal();
    this.win?.focus();
  }

  /** Main pushes the chat list / current chat to the panel. */
  chats(payload: unknown): void {
    if (this.win) this.win.webContents.send("hud:chats", payload);
  }

  private async send(channel: string, payload: unknown): Promise<void> {
    await this.ensure();
    if (!this.win) return;
    this.win.webContents.send(channel, payload);
  }

  private reveal(): void {
    clearTimeout(this.hideTimer);
    if (!this.win) return;
    this.place();
    if (!this.win.isVisible()) this.win.showInactive();
  }

  /** Renderer reports its content height; compact mode grows/shrinks to fit. */
  resize(height: number): void {
    this.contentHeight = Math.max(64, Math.round(height));
    this.place();
  }

  hide(): void {
    this.win?.hide();
  }

  scheduleHide(ms: number): void {
    clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => {
      if (!this.pending.size) this.win?.hide();
    }, ms);
  }

  show(taskId: string, instruction: string): void {
    this.last = { taskId, instruction };
    void this.send("hud:show", { taskId, instruction }).then(() => this.reveal());
  }

  status(text: string, progress?: { index: number; total: number }): void {
    void this.send("hud:status", { text, progress });
  }

  notice(text: string, tone: "info" | "warn" = "info"): void {
    void this.send("hud:notice", { text, tone });
  }

  finish(status: TaskStatus, text: string): void {
    void this.send("hud:finish", { status, text });
    this.scheduleHide(status === "completed" ? 7000 : 12000);
  }

  /** Voice/extra channels can inspect the current confirmation (e.g. “yes, go ahead”). */
  get currentConfirmation(): ConfirmationRequest | null {
    for (const p of this.pending.values()) if (p.kind === "confirm") return p.req;
    return null;
  }

  /** Answer the open question with what the user just said or typed (voice, the task bar). */
  answerCurrentAsk(text: string): boolean {
    for (const p of this.pending.values()) {
      if (p.kind !== "ask") continue;
      const choice = p.options.find((o) => o.toLowerCase() === text.trim().toLowerCase().replace(/[.!]+$/, ""));
      return this.reply(p.id, choice ? { choice } : { text });
    }
    return false;
  }

  get hasPrompt(): boolean {
    return this.pending.size > 0;
  }

  private waitFor<T>(p: Pending, signal: AbortSignal, channel: string, payload: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      if (signal.aborted) return reject(signal.reason ?? new StopError());
      const entry = { ...p, resolve, reject } as unknown as Pending;
      this.pending.set(p.id, entry);
      this.onPromptChange(!!this.currentConfirmation);
      const onAbort = () => {
        this.pending.delete(p.id);
        void this.send("hud:clear-prompt", { id: p.id });
        this.onPromptChange(!!this.currentConfirmation);
        reject(signal.reason ?? new StopError());
      };
      signal.addEventListener("abort", onAbort, { once: true });
      void this.send(channel, payload).then(() => this.reveal());
    });
  }

  confirm(req: ConfirmationRequest, signal: AbortSignal): Promise<ConfirmationAnswer> {
    this.onConfirmation(req);
    return this.waitFor<ConfirmationAnswer>({ kind: "confirm", id: req.id, req } as Pending, signal, "hud:confirm", req);
  }

  ask(question: string, options: string[], allowText: boolean, signal: AbortSignal): Promise<{ choice?: string; text?: string }> {
    const id = newId("ask");
    return this.waitFor({ kind: "ask", id, options } as Pending, signal, "hud:ask", { id, question, options, allowText });
  }

  guide(description: string, signal: AbortSignal, opts: { canAuto?: boolean; explain?: string } = {}): Promise<"done" | "skip" | "stop" | "auto"> {
    const id = newId("guide");
    return this.waitFor({ kind: "guide", id, canAuto: !!opts.canAuto } as Pending, signal, "hud:guide", { id, description, canAuto: !!opts.canAuto, explain: opts.explain ?? "" });
  }

  report(title: string, items: { label: string; detail: string; meta?: string }[], footer?: string): void {
    void this.send("hud:report", { title, items: items.slice(0, 80), footer: footer ?? "" }).then(() => this.reveal());
  }

  /** Resolve a pending prompt from the HUD renderer or from voice. */
  reply(id: string, value: unknown): boolean {
    const p = this.pending.get(id);
    if (!p) return false;
    this.pending.delete(id);
    void this.send("hud:clear-prompt", { id });
    if (p.kind === "confirm") {
      const v = value === "allow" || value === "allow_always_app" ? value : "deny";
      // "Always allow" is only meaningful for app permission prompts.
      const answer = v === "allow_always_app" && p.req.kind !== "app_permission" ? "allow" : v;
      p.resolve(answer);
      this.onConfirmationAnswer(p.req, answer);
    } else if (p.kind === "ask") {
      const r = value as { choice?: unknown; text?: unknown };
      const choice = typeof r?.choice === "string" && p.options.includes(r.choice) ? r.choice : undefined;
      const text = typeof r?.text === "string" ? r.text.slice(0, 2000) : undefined;
      p.resolve({ ...(choice ? { choice } : {}), ...(text ? { text } : {}) });
    } else {
      p.resolve(value === "done" || value === "skip" || value === "stop" || (value === "auto" && p.canAuto) ? value : "done");
    }
    this.onPromptChange(!!this.currentConfirmation);
    return true;
  }

  /** Voice: resolve the current confirmation with yes/no. */
  answerCurrentConfirmation(answer: "allow" | "deny"): boolean {
    const c = this.currentConfirmation;
    return c ? this.reply(c.id, answer) : false;
  }

  voiceState(state: { listening: boolean; level?: number; text?: string }): void {
    if (this.win) this.win.webContents.send("hud:voice", state);
  }
}
