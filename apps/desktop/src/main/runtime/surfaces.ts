import { BrowserWindow } from "electron";
import { createHash } from "node:crypto";
import type { DomAction } from "@reflex/dom-agent";
import {
  TaskFailure,
  sleep,
  type Action,
  type ExecResult,
  type Executor,
  type Perception,
  type Rect,
  type ScreenObservation,
  type SurfaceHint,
  type UIElement,
  type UserActivity,
} from "@reflex/core";
import type { AccessibilityAdapter, FrontApp, RawSnapshot } from "../platform/accessibility.js";
import type { PracticeDesk } from "../dom/practice.js";
import { PRACTICE_APP } from "../dom/practice.js";
import type { ExtensionBridge } from "../dom/extension-bridge.js";
import { launchApp, openUrl } from "../platform/launcher.js";
import { captureRegion, ocrElements } from "../perception/capture.js";
import { PLATFORM } from "../env.js";

const BROWSER_RE = /chrome|chromium|edge|msedge|brave|arc|opera|vivaldi|firefox/i;

export const PRACTICE_SURFACE: SurfaceHint = { surfaceId: "dom:practice", backend: "dom", app: { ...PRACTICE_APP } };

const SYSTEM_UI = /^(com\.apple\.(loginwindow|UserNotificationCenter|dock|systemuiserver|controlcenter|notificationcenterui|Spotlight|WindowManager|ScreenSaver\.Engine|coreservices\.uiagent|universalAccessAuthWarn|accessibility\.universalAccessAuthWarn|SecurityAgent)|loginwindow|UserNotificationCenter|Dock|SystemUIServer|Control Center|Notification Center|Spotlight|WindowManager|ScreenSaverEngine|CoreServicesUIAgent|universalAccessAuthWarn|SecurityAgent)$/i;

/** Nothing identifiable is in front (e.g. only Reflex is open): Reflex can still open apps and sites. */
export const DESKTOP_SURFACE: SurfaceHint = { surfaceId: "desktop", backend: "api", app: { name: "Desktop" } };

type SurfaceRef =
  | { kind: "practice" }
  | { kind: "desktop" }
  | { kind: "ext"; clientId: string; tabId: number }
  | { kind: "ax"; pid: number; hwnd?: number };

export function parseSurface(id: string): SurfaceRef {
  if (id === "dom:practice") return { kind: "practice" };
  if (id === "desktop") return { kind: "desktop" };
  let m = id.match(/^ext:([^:]+):(\d+)$/);
  if (m) return { kind: "ext", clientId: m[1], tabId: Number(m[2]) };
  m = id.match(/^ax:(\d+)(?::(\d+))?$/);
  if (m) return { kind: "ax", pid: Number(m[1]), ...(m[2] ? { hwnd: Number(m[2]) } : {}) };
  throw new Error(`unknown surface ${id}`);
}

/**
 * Tracks which surface the user was working in when they activated Reflex,
 * and the text they had selected there ("this issue").
 */
export class SurfaceTracker {
  private captured?: SurfaceHint;
  private selection = new Map<string, string>();
  lastFront?: FrontApp;

  constructor(
    private readonly ax: AccessibilityAdapter,
    private readonly practice: PracticeDesk,
    private readonly bridge: ExtensionBridge,
  ) {}

  /** Call on activation, before any Reflex window is shown. */
  async capture(): Promise<SurfaceHint | undefined> {
    const focused = BrowserWindow.getFocusedWindow();
    if (this.practice.isOpen && focused === this.practice.win) {
      this.captured = PRACTICE_SURFACE;
      return this.captured;
    }
    const front = await this.ax.frontmost();
    // System UI (lock screen, permission alerts, Dock, Spotlight…) is never the app to work in.
    if (front && SYSTEM_UI.test(front.bundleId ?? front.name)) {
      this.captured ??= DESKTOP_SURFACE;
      return this.captured;
    }
    if (front && front.pid !== process.pid) {
      this.lastFront = front;
      const tab = BROWSER_RE.test(front.name) ? this.bridge.focusedTab() : null;
      if (tab) {
        this.captured = { surfaceId: `ext:${tab.clientId}:${tab.tab.tabId}`, backend: "dom", app: { name: front.name } };
      } else {
        this.captured = {
          surfaceId: `ax:${front.pid}${front.hwnd ? `:${front.hwnd}` : ""}`,
          backend: "accessibility",
          app: { name: front.name, pid: front.pid, ...(front.bundleId ? { bundleId: front.bundleId } : {}) },
        };
        const sel = await this.ax.selectedText();
        if (sel) this.selection.set(this.captured.surfaceId, sel);
      }
      return this.captured;
    }
    // Reflex itself is frontmost (settings, HUD): keep the last real surface.
    this.captured ??= DESKTOP_SURFACE;
    return this.captured;
  }

  set(surface: SurfaceHint): void {
    this.captured = surface;
  }

  current(): SurfaceHint | undefined {
    return this.captured;
  }

  selectionFor(surfaceId: string): string | undefined {
    return this.selection.get(surfaceId);
  }
}

function fingerprint(els: UIElement[], text: string, title: string): string {
  const h = createHash("sha256");
  h.update(title);
  h.update(text);
  for (const e of els) h.update(`${e.role}|${e.label}|${e.value ?? ""}|${e.states.checked ?? ""}|${e.states.selected ?? ""}|${e.states.expanded ?? ""}|${e.states.enabled}\n`);
  return h.digest("hex").slice(0, 32);
}

let axObsCounter = 0;

export class DesktopPerception implements Perception {
  private visualCache = new Map<string, { at: number; png: Buffer; ocr: UIElement[] }>();

  constructor(
    private readonly tracker: SurfaceTracker,
    private readonly ax: AccessibilityAdapter,
    private readonly practice: PracticeDesk,
    private readonly bridge: ExtensionBridge,
  ) {}

  async currentSurface(): Promise<SurfaceHint> {
    // Never refuse up front: opening apps and websites works without Accessibility permission.
    // Observations say precisely what's missing when Reflex needs to read or act in an app.
    return this.tracker.current() ?? (await this.tracker.capture()) ?? DESKTOP_SURFACE;
  }

  private emptyObservation(surface: SurfaceHint, blocked?: ScreenObservation["blocked"]): ScreenObservation {
    return {
      id: `ax${++axObsCounter}`,
      takenAt: Date.now(),
      surfaceId: surface.surfaceId,
      backend: surface.backend,
      app: { ...surface.app },
      window: { title: "" },
      elements: [],
      text: "",
      fingerprint: fingerprint([], blocked?.reason ?? "", surface.surfaceId),
      layer: "structured",
      ...(blocked ? { blocked } : {}),
    };
  }

  async observe(surface: SurfaceHint): Promise<ScreenObservation> {
    const ref = parseSurface(surface.surfaceId);
    if (ref.kind === "practice") {
      if (!this.practice.isOpen) await this.practice.open();
      return this.practice.observe(surface.surfaceId);
    }
    if (ref.kind === "desktop") return this.emptyObservation(surface);
    if (ref.kind === "ext") return this.bridge.observe(ref.clientId, ref.tabId, surface.surfaceId);
    if (!(await this.ax.trustedCached())) {
      return this.emptyObservation(surface, {
        reason: `I can't see or control ${surface.app.name} because Accessibility permission is off for Reflex.`,
        fix:
          PLATFORM === "macos"
            ? "Open System Settings → Privacy & Security → Accessibility and turn on Reflex, then try again. If it's already on, remove Reflex from the list (−) and add it again (+) — macOS needs this after installing a new unsigned build."
            : "Enable the accessibility service for your desktop (AT-SPI), then try again.",
      });
    }
    let raw: RawSnapshot;
    try {
      raw = await this.ax.snapshot({ pid: ref.pid, hwnd: ref.hwnd });
    } catch {
      return this.emptyObservation(surface, {
        reason: `${surface.app.name} isn't responding right now, so I can't see what's on its screen.`,
        fix: "Wait a moment until it responds, then try again.",
      });
    }
    const sel = this.tracker.selectionFor(surface.surfaceId);
    // Layers 2–3: when the app exposes almost no structured UI (canvas apps, some games or
    // remote desktops), read the window with on-device OCR so Reflex can still see and point.
    const interactive = raw.elements.filter((e) => e.capabilities.length > 0).length;
    let layer: ScreenObservation["layer"] = "structured";
    let image: ScreenObservation["image"];
    if (interactive < 3 && raw.window.bounds) {
      // Pixels are the most expensive layer: capture + OCR at most about once a second per surface.
      const cached = this.visualCache.get(surface.surfaceId);
      const fresh = cached && Date.now() - cached.at < 1000 ? cached : null;
      const png = fresh ? fresh.png : await captureRegion(raw.window.bounds).catch(() => null);
      if (png) {
        const ocr = fresh ? fresh.ocr : await ocrElements(this.ax, png, raw.window.bounds).catch(() => []);
        if (!fresh) this.visualCache.set(surface.surfaceId, { at: Date.now(), png, ocr });
        if (ocr.length) {
          raw.elements.push(...ocr);
          raw.text = [raw.text, ...ocr.map((e) => e.label)].filter(Boolean).join("\n").slice(0, 4000);
          layer = "ocr";
        }
        image = { mediaType: "image/png", dataBase64: png.toString("base64") };
      }
    }
    return {
      id: `ax${++axObsCounter}`,
      takenAt: Date.now(),
      surfaceId: surface.surfaceId,
      backend: "accessibility",
      app: { name: raw.app.name || surface.app.name, pid: raw.app.pid, ...(raw.app.bundleId ? { bundleId: raw.app.bundleId } : {}), ...(raw.app.version ? { version: raw.app.version } : {}) },
      window: { title: raw.window.title, ...(raw.window.bounds ? { bounds: raw.window.bounds } : {}) },
      ...(raw.url ? { url: raw.url } : {}),
      elements: raw.elements,
      text: raw.text,
      ...(sel ? { selection: sel } : {}),
      fingerprint: fingerprint(raw.elements, raw.text, raw.window.title),
      layer,
      ...(image ? { image } : {}),
    };
  }
}

function toDomAction(a: Action): DomAction | null {
  switch (a.name) {
    case "press":
      return { name: "press", variant: a.args.variant ?? "primary" };
    case "set_text":
      return { name: "set_text", text: a.args.text ?? "" };
    case "select":
      return { name: "select", option: a.args.option ?? "" };
    case "key_command":
      return { name: "key_command", command: a.args.command ?? "" };
    case "scroll":
      return { name: "scroll", direction: a.args.direction ?? "down", amount: a.args.amount ?? 3 };
    case "hover":
      return { name: "hover" };
    default:
      return null;
  }
}

const NAV_LABELS: Record<string, RegExp> = {
  back: /^(back|go back|previous page)$/i,
  forward: /^(forward|go forward|next page)$/i,
  reload: /^(reload|refresh|reload this page)$/i,
};
const NAV_HOTKEY: Record<string, string> = { back: "cmd+[", forward: "cmd+]", reload: "cmd+r" };

/** The backend ladder (§28): API/MCP → browser DOM → OS accessibility → window-targeted events → Guide mode. */
export class DesktopExecutor implements Executor {
  constructor(
    private readonly tracker: SurfaceTracker,
    private readonly ax: AccessibilityAdapter,
    private readonly practice: PracticeDesk,
    private readonly bridge: ExtensionBridge,
  ) {}

  async execute(action: Action, el: UIElement | undefined, obs: ScreenObservation, opts: { avoid?: string[] }): Promise<ExecResult> {
    const ref = parseSurface(obs.surfaceId);
    if (ref.kind === "desktop") return { ok: false, backend: "api", detail: "no app is open to act in", failure: "unsupported" };
    if (ref.kind === "practice" || ref.kind === "ext") {
      if (opts.avoid?.includes("dom")) return { ok: false, backend: "guide", detail: "no other backend for this web page", failure: "unsupported" };
      if (action.name === "navigate") {
        if (ref.kind === "ext") {
          const r = await this.bridge.navigate(ref.clientId, ref.tabId, action.args.nav ?? "back");
          return { ok: r.ok, backend: "dom", detail: r.detail };
        }
        const wc = this.practice.win?.webContents;
        if (!wc) return { ok: false, backend: "dom", detail: "the page is closed", failure: "failed" };
        if (action.args.nav === "back") wc.navigationHistory.goBack();
        else if (action.args.nav === "forward") wc.navigationHistory.goForward();
        else wc.reload();
        return { ok: true, backend: "dom", detail: `${action.args.nav} done` };
      }
      const dom: DomAction | null = action.name === "type_text" ? { name: "type", text: action.args.text ?? "" } : toDomAction(action);
      if (!dom) return { ok: false, backend: "dom", detail: `${action.name} is not a page action`, failure: "unsupported" };
      const target = el?.ref ?? (action.name === "type_text" ? "@focused" : undefined);
      if (!target) {
        if (action.name !== "scroll") return { ok: false, backend: "dom", detail: "no target", failure: "failed" };
        return { ok: false, backend: "dom", detail: "page scrolling needs a scrollable element", failure: "unsupported" };
      }
      const r = ref.kind === "practice" ? await this.practice.act(target, dom) : await this.bridge.act(ref.clientId, ref.tabId, target, dom);
      return { ok: r.ok, backend: "dom", detail: r.detail, ...(r.failure ? { failure: r.failure } : {}) };
    }
    if (action.name === "type_text") {
      if (el?.ref.startsWith("ocr:")) return { ok: false, backend: "guide", detail: "no accessible control for this target", failure: "unsupported" };
      return this.ax.typeText(ref.pid, action.args.text ?? "", el?.ref);
    }
    if (action.name === "key_command" && action.args.command === "new_document") return this.ax.newDocument(ref.pid);
    if (action.name === "navigate") {
      // Prefer the browser's own toolbar button (semantic); fall back to its shortcut, sent to that app only.
      const nav = action.args.nav ?? "back";
      const button = obs.elements.find((e) => e.role === "button" && NAV_LABELS[nav].test(e.label.trim()) && e.states.enabled);
      if (button) return this.ax.act({ name: "press", args: {} }, button);
      if (PLATFORM === "macos") return this.ax.hotkey(ref.pid, NAV_HOTKEY[nav]);
      return { ok: false, backend: "accessibility", detail: `no ${nav} button on screen`, failure: "unsupported" };
    }
    if (!el) return { ok: false, backend: "accessibility", detail: "no target", failure: "failed" };
    // Targets seen only through OCR have no semantic handle: the user performs the step (Guide mode).
    if (el.ref.startsWith("ocr:")) return { ok: false, backend: "guide", detail: "no accessible control for this target", failure: "unsupported" };
    if (opts.avoid?.includes("accessibility") && opts.avoid.includes("window_events")) {
      return { ok: false, backend: "guide", detail: "no other backend", failure: "unsupported" };
    }
    return this.ax.act(action, el);
  }

  async open(args: { app?: string; url?: string }): Promise<ExecResult & { surface?: SurfaceHint }> {
    if (args.app && /^practice\s*desk$/i.test(args.app.trim())) {
      await this.practice.open();
      this.tracker.set(PRACTICE_SURFACE);
      return { ok: true, backend: "api", detail: "opened the Practice Desk", surface: PRACTICE_SURFACE };
    }
    const before = await this.ax.frontmost();
    if (args.url) {
      // A connected browser extension opens the page in the user's own tab and reads it precisely.
      const client = this.bridge.clientFor(args.app);
      if (client) {
        try {
          const r = await this.bridge.openUrl(client.clientId, client.tab?.tabId ?? null, args.url, !client.tab);
          const surface: SurfaceHint = { surfaceId: `ext:${client.clientId}:${r.tab.tabId}`, backend: "dom", app: { name: args.app ?? this.bridge.connected.find((c) => c.id === client.clientId)?.browser ?? "Browser" } };
          this.tracker.set(surface);
          return { ok: true, backend: "dom", detail: r.detail, surface };
        } catch {
          // fall back to the OS
        }
      }
      const res = await openUrl(args.url, args.app);
      if (!res.ok) return { ok: false, backend: "api", detail: res.detail, failure: "failed" };
      return { ok: true, backend: "api", detail: res.detail, ...(await this.awaitFront(before, args.app ?? "", true)) };
    }
    const res = await launchApp(args.app ?? "");
    if (!res.ok) return { ok: false, backend: "api", detail: res.detail, failure: "failed" };
    return { ok: true, backend: "api", detail: res.detail, ...(await this.awaitFront(before, res.appName ?? args.app ?? "", false)) };
  }

  /**
   * The app (or page) that was just opened. Reflex works through Accessibility, which reaches an app
   * whether or not it's in front — so it continues as soon as the app is running instead of waiting for
   * macOS to finish bringing it forward (which it may delay while you're using another app).
   */
  private async awaitFront(before: FrontApp | null, want: string, anyChange: boolean): Promise<{ surface?: SurfaceHint; detail?: string }> {
    const w = want.toLowerCase();
    const named = (name: string) => {
      const n = name.toLowerCase();
      return !!w && (n === w || n.includes(w.split(" ")[0]) || w.includes(n));
    };
    for (let i = 0; i < 40; i++) {
      const front = await this.ax.frontmost();
      if (front && front.pid !== process.pid) {
        const changed = !before || front.pid !== before.pid;
        // A page opened in the browser that was already in front: that browser is the surface.
        const browserInFront = !w && anyChange && /\b(chrome|chromium|safari|firefox|edge|brave|arc|opera|vivaldi)\b/i.test(front.name);
        if ((w && named(front.name)) || (anyChange && changed) || (!w && changed) || (browserInFront && i >= 2)) {
          const surface = await this.tracker.capture();
          return surface ? { surface } : {};
        }
      }
      if (w && i >= 1) {
        const apps = await this.ax.runningApps();
        const hit = apps.find((a) => a.name.toLowerCase() === w) ?? apps.find((a) => named(a.name));
        if (hit) {
          const surface: SurfaceHint = { surfaceId: `ax:${hit.pid}`, backend: "accessibility", app: { name: hit.name, pid: hit.pid, ...(hit.bundleId ? { bundleId: hit.bundleId } : {}) } };
          this.tracker.set(surface);
          return { surface };
        }
      }
      await sleep(50);
    }
    const surface = await this.tracker.capture();
    return surface ? { surface } : {};
  }
}

export class DesktopActivity implements UserActivity {
  constructor(
    private readonly tracker: SurfaceTracker,
    private readonly ax: AccessibilityAdapter,
    private readonly practice: PracticeDesk,
    private readonly bridge: ExtensionBridge,
  ) {}

  async isTyping(windowMs: number): Promise<boolean> {
    const s = this.tracker.current();
    if (s?.surfaceId === "dom:practice") return this.practice.userTypingRecently(windowMs);
    return (await this.ax.keyIdleSeconds()) * 1000 < windowMs;
  }

  async clickedIn(rect: Rect, since: number): Promise<boolean> {
    const s = this.tracker.current();
    const clicks: { x: number; y: number; t: number }[] = [];
    if (s) {
      const ref = parseSurface(s.surfaceId);
      if (ref.kind === "practice") clicks.push(...(await this.practice.clicksSince(since).catch(() => [])));
      else if (ref.kind === "ext") clicks.push(...(await this.bridge.clicksSince(ref.clientId, ref.tabId, since)));
    }
    clicks.push(...(await this.ax.clicksSince(since)));
    const m = 2;
    return clicks.some((c) => c.t >= since && c.x >= rect.x - m && c.x <= rect.x + rect.w + m && c.y >= rect.y - m && c.y <= rect.y + rect.h + m);
  }
}
