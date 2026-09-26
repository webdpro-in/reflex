import { screen, type BrowserWindow, type Display } from "electron";
import { sleep, type CursorGesture, type CursorPresenter, type CursorState, type Rect, type ReflexSettings } from "@reflex/core";
import { createReflexWindow } from "./window-defaults.js";
import { PLATFORM } from "../env.js";

type OverlayMsg =
  | { op: "config"; accent: string; personality: string; trail: boolean; origin: { x: number; y: number }; scale: number }
  | { op: "state"; state: CursorState }
  | { op: "move"; from: { x: number; y: number }; to: { x: number; y: number }; duration: number }
  | { op: "jump"; to: { x: number; y: number } }
  | { op: "highlight"; rect: Rect | null }
  | { op: "press" }
  | { op: "typing"; on: boolean }
  | { op: "gesture"; name: CursorGesture }
  | { op: "visible"; on: boolean }
  | { op: "aura"; on: boolean; phase?: "listening" | "thinking" | "speaking"; level?: number };

/**
 * The Reflex Cursor Engine's renderer side (§18): one transparent, always-on-top,
 * click-through overlay per display, excluded from screen capture. It never receives
 * or intercepts input and never touches the native pointer — the cursor it draws is
 * a representation of intent; actions go through semantic backends.
 */
export class OverlayController implements CursorPresenter {
  private windows = new Map<number, BrowserWindow>();
  private pos: { x: number; y: number } | null = null;
  private state: CursorState = "idle";
  private hideTimer?: NodeJS.Timeout;
  private visible = false;
  private auraOn = false;
  /** Rectangles currently drawn by Reflex (masked out of any screen capture). */
  drawnRects: Rect[] = [];

  constructor(private readonly settings: () => ReflexSettings) {}

  init(): void {
    for (const d of screen.getAllDisplays()) this.createFor(d);
    screen.on("display-added", (_e, d) => this.createFor(d));
    screen.on("display-removed", (_e, d) => {
      this.windows.get(d.id)?.destroy();
      this.windows.delete(d.id);
    });
    screen.on("display-metrics-changed", (_e, d) => {
      const w = this.windows.get(d.id);
      if (!w) return;
      w.setBounds(d.bounds);
      this.configure(w, d);
    });
  }

  private createFor(d: Display): void {
    const win = createReflexWindow("overlay", {
      x: d.bounds.x,
      y: d.bounds.y,
      width: d.bounds.width,
      height: d.bounds.height,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      backgroundColor: "#00000000",
      ...(PLATFORM === "macos" ? { type: "panel" } : PLATFORM === "windows" ? { type: "toolbar" } : {}),
    });
    win.setIgnoreMouseEvents(true);
    win.setContentProtection(true);
    win.setAlwaysOnTop(true, "screen-saver");
    if (PLATFORM === "macos") win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    win.webContents.once("did-finish-load", () => this.configure(win, d));
    this.windows.set(d.id, win);
  }

  private configure(win: BrowserWindow, d: Display): void {
    const c = this.settings().cursor;
    this.post(win, { op: "config", accent: c.accent, personality: c.personality, trail: c.trail, origin: { x: d.bounds.x, y: d.bounds.y }, scale: d.scaleFactor });
  }

  refreshConfig(): void {
    for (const d of screen.getAllDisplays()) {
      const w = this.windows.get(d.id);
      if (w) this.configure(w, d);
    }
  }

  private post(win: BrowserWindow, msg: OverlayMsg): void {
    if (!win.isDestroyed()) win.webContents.send("cursor", msg);
  }

  private broadcast(msg: OverlayMsg): void {
    for (const w of this.windows.values()) this.post(w, msg);
  }

  private show(): void {
    clearTimeout(this.hideTimer);
    if (this.visible) return;
    this.visible = true;
    for (const w of this.windows.values()) if (!w.isDestroyed()) w.showInactive();
    this.broadcast({ op: "visible", on: true });
  }

  /** Idle budget: no overlay rendering while Reflex is idle. */
  private scheduleHide(ms: number): void {
    clearTimeout(this.hideTimer);
    if (this.auraOn) return;
    this.hideTimer = setTimeout(() => {
      this.visible = false;
      this.broadcast({ op: "visible", on: false });
      this.drawnRects = [];
      setTimeout(() => {
        if (!this.visible && !this.auraOn) for (const w of this.windows.values()) if (!w.isDestroyed()) w.hide();
      }, 400);
    }, ms);
  }

  /** Rest position near the presence button (menu bar on macOS, tray elsewhere). */
  restPoint(): { x: number; y: number } {
    const d = screen.getPrimaryDisplay();
    const wa = d.workArea;
    return PLATFORM === "windows" ? { x: wa.x + wa.width - 60, y: wa.y + wa.height - 60 } : { x: wa.x + wa.width - 60, y: wa.y + 40 };
  }

  setState(state: CursorState): void {
    this.state = state;
    if (state === "idle") {
      this.broadcast({ op: "state", state });
      this.highlight(null);
      this.scheduleHide(250);
      return;
    }
    if (state === "paused" && this.settings().cursor.onPause === "hide") {
      this.broadcast({ op: "state", state });
      this.scheduleHide(300);
      return;
    }
    this.show();
    if (!this.pos) {
      this.pos = this.restPoint();
      this.broadcast({ op: "jump", to: this.pos });
    }
    this.broadcast({ op: "state", state });
    if (state === "completed") this.scheduleHide(2200);
    else if (state === "failed") this.scheduleHide(3500);
  }

  /** Voice conversation aura around the whole screen (reacts to the voice level). Visual only. */
  aura(on: boolean, phase?: "listening" | "thinking" | "speaking", level?: number): void {
    if (on && !this.auraOn) {
      clearTimeout(this.hideTimer);
      for (const w of this.windows.values()) if (!w.isDestroyed()) w.showInactive();
    }
    this.auraOn = on;
    this.broadcast({ op: "aura", on, ...(phase ? { phase } : {}), ...(typeof level === "number" ? { level } : {}) });
    if (!on && (this.state === "idle" || !this.visible)) {
      this.visible = true;
      this.scheduleHide(500);
    }
  }

  gesture(g: CursorGesture): void {
    if (this.settings().cursor.personality === "off") return;
    this.broadcast({ op: "gesture", name: g });
  }

  async moveTo(rect: Rect | null, signal?: AbortSignal): Promise<void> {
    this.show();
    const to = rect ? { x: rect.x + Math.min(rect.w / 2, 60), y: rect.y + rect.h / 2 } : this.restPoint();
    const from = this.pos ?? this.restPoint();
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const speed = { relaxed: 1.4, normal: 1, fast: 0.6 }[this.settings().cursor.motion];
    const duration = dist < 4 ? 0 : Math.round(Math.min(420, Math.max(110, 80 + dist * 0.18)) * speed);
    this.pos = to;
    this.broadcast({ op: "move", from, to, duration });
    // The cursor shows intent; it never holds the task up for long — the action lands as it arrives.
    if (duration > 0) await sleep(Math.min(duration, 150), signal);
  }

  /** Work area of the display the Reflex cursor is on (global coordinates): where "move the cursor to the corner" goes. */
  screen(): Rect {
    const p = this.pos ?? this.restPoint();
    const wa = screen.getDisplayNearestPoint({ x: Math.round(p.x), y: Math.round(p.y) }).workArea;
    return { x: wa.x, y: wa.y, w: wa.width, h: wa.height };
  }

  highlight(rect: Rect | null): void {
    this.drawnRects = rect ? [rect] : [];
    this.broadcast({ op: "highlight", rect });
  }

  press(): void {
    this.broadcast({ op: "press" });
  }

  typing(on: boolean): void {
    this.broadcast({ op: "typing", on });
  }

  get currentState(): CursorState {
    return this.state;
  }

  get position(): { x: number; y: number } | null {
    return this.pos;
  }

  destroy(): void {
    for (const w of this.windows.values()) w.destroy();
    this.windows.clear();
  }
}
