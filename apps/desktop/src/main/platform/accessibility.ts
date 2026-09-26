import { screen } from "electron";
import { existsSync } from "node:fs";
import type { Action, ElementCapability, ExecResult, Rect, Role, UIElement } from "@reflex/core";
import { JsonRpcProcess } from "./rpc.js";
import { PLATFORM, nativePath } from "../env.js";

export interface FrontApp {
  pid: number;
  name: string;
  bundleId?: string;
  windowTitle?: string;
  windowBounds?: Rect;
  hwnd?: number;
}

export interface RawSnapshot {
  app: { pid: number; name: string; bundleId?: string; version?: string };
  window: { title: string; bounds?: Rect; hwnd?: number };
  elements: UIElement[];
  text: string;
  url?: string;
  truncated?: boolean;
}

/**
 * OS accessibility backend (§28 level 3): macOS AX, Windows UI Automation, Linux AT-SPI.
 * All geometry is returned in global DIP coordinates (the Reflex overlay's coordinate space).
 */
export class AccessibilityAdapter {
  private rpc: JsonRpcProcess | null = null;
  private unavailableReason = "";

  constructor() {
    if (PLATFORM === "macos") {
      const bin = nativePath("bin", process.arch === "arm64" ? "reflex-ax-arm64" : "reflex-ax-x64");
      const universal = nativePath("bin", "reflex-ax");
      const path = existsSync(universal) ? universal : bin;
      if (existsSync(path)) this.rpc = new JsonRpcProcess("ReflexAX", path, []);
      else this.unavailableReason = `accessibility helper missing at ${path} (run npm run build:native)`;
    } else if (PLATFORM === "windows") {
      const script = nativePath("windows", "ReflexUIA.ps1");
      this.rpc = new JsonRpcProcess("ReflexUIA", "powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script]);
    } else {
      const script = nativePath("linux", "reflex_atspi.py");
      this.rpc = new JsonRpcProcess("ReflexATSPI", "python3", [script]);
    }
  }

  get reason(): string {
    return this.unavailableReason || this.rpc?.error || "";
  }

  private async call<T = Record<string, unknown>>(cmd: string, params: Record<string, unknown> = {}, timeoutMs = 8000): Promise<T> {
    if (!this.rpc) throw new Error(this.unavailableReason || "accessibility helper unavailable");
    return this.rpc.request<T>(cmd, params, timeoutMs);
  }

  async available(): Promise<{ ok: boolean; detail: string }> {
    try {
      const r = await this.call<{ ok: boolean; available?: boolean; error?: string }>("ping", {}, 15000);
      if (r.available === false) return { ok: false, detail: r.error || "unavailable" };
      return { ok: !!r.ok, detail: "" };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  }

  async trusted(prompt = false): Promise<boolean> {
    try {
      const r = await this.call<{ trusted?: boolean }>("trust", { prompt });
      return !!r.trusted;
    } catch {
      return false;
    }
  }

  async frontmost(): Promise<FrontApp | null> {
    try {
      const r = await this.call<Record<string, unknown>>("frontmost", {}, 3000);
      if (!r.ok || !r.pid) return null;
      return {
        pid: Number(r.pid),
        name: String(r.name ?? ""),
        bundleId: r.bundleId ? String(r.bundleId) : undefined,
        windowTitle: r.windowTitle ? String(r.windowTitle) : undefined,
        windowBounds: r.windowBounds ? this.toDip(r.windowBounds as Rect) : undefined,
        hwnd: r.hwnd ? Number(r.hwnd) : undefined,
      };
    } catch {
      return null;
    }
  }

  /** Running apps (regular, Dock-visible ones). */
  async runningApps(): Promise<{ pid: number; name: string; bundleId: string; active: boolean }[]> {
    try {
      const r = await this.call<{ apps?: { pid: number; name: string; bundleId: string; active: boolean }[] }>("apps", {}, 3000);
      return r.apps ?? [];
    } catch {
      return [];
    }
  }

  /** Convert helper geometry to global DIPs. */
  toDip(r: Rect): Rect {
    if (PLATFORM === "macos") return r; // AX already uses top-left global points
    if (PLATFORM === "windows") {
      const d = screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.w, height: r.h });
      return { x: d.x, y: d.y, w: d.width, h: d.height };
    }
    const display = screen.getDisplayNearestPoint({ x: Math.round(r.x), y: Math.round(r.y) });
    const s = display.scaleFactor || 1;
    return { x: r.x / s, y: r.y / s, w: r.w / s, h: r.h / s };
  }

  async snapshot(target: { pid: number; hwnd?: number }, maxNodes = 1500): Promise<RawSnapshot> {
    // The helper stops walking after 2.5 s on its own; 6 s means it's stuck (and gets restarted).
    const r = await this.call<Record<string, unknown>>("snapshot", { pid: target.pid, hwnd: target.hwnd, maxNodes, maxDepth: 40, budgetMs: 2500 }, 6000);
    if (!r.ok) throw new Error(String(r.detail ?? "snapshot failed"));
    const els = (r.elements as Record<string, unknown>[] | undefined) ?? [];
    const elements: UIElement[] = els.map((e) => {
      const el: UIElement = {
        ref: String(e.ref),
        role: e.role as Role,
        label: String(e.label ?? ""),
        states: { ...(e.states as UIElement["states"]), enabled: (e.states as { enabled?: boolean } | undefined)?.enabled !== false },
        capabilities: ((e.capabilities as string[]) ?? []) as ElementCapability[],
        path: String(e.path ?? ""),
        depth: Number(e.depth ?? 0),
      };
      if (e.bounds) el.bounds = this.toDip(e.bounds as Rect);
      if (e.value !== undefined) el.value = String(e.value);
      if (e.placeholder) el.placeholder = String(e.placeholder);
      if (e.description) el.description = String(e.description);
      if (e.context) el.context = String(e.context);
      return el;
    });
    const app = r.app as RawSnapshot["app"];
    const win = r.window as { title: string; bounds?: Rect; hwnd?: number };
    return {
      app: { pid: Number(app.pid), name: app.name, bundleId: app.bundleId || undefined, version: app.version || undefined },
      window: { title: win?.title ?? "", ...(win?.bounds ? { bounds: this.toDip(win.bounds) } : {}), ...(win?.hwnd ? { hwnd: win.hwnd } : {}) },
      elements: addContextByContainment(elements),
      text: String(r.text ?? ""),
      url: r.url ? String(r.url) : undefined,
      truncated: !!r.truncated,
    };
  }

  /** Execute one typed action on an element through the OS accessibility API. */
  async act(action: Action, el: UIElement): Promise<ExecResult> {
    const backend = "accessibility" as const;
    let res: Record<string, unknown>;
    try {
      switch (action.name) {
        case "press":
          if (action.args.checked !== undefined && el.role !== "checkbox" && el.role !== "switch") return { ok: false, backend, detail: "not a checkbox", failure: "failed" };
          res = await this.call("press", { ref: el.ref, variant: action.args.variant ?? "primary" });
          break;
        case "set_text":
          res = await this.call("setValue", { ref: el.ref, value: action.args.text ?? "" });
          break;
        case "select":
          res = await this.call("select", { ref: el.ref, option: action.args.option ?? "" });
          break;
        case "scroll":
          res = await this.call("scroll", { ref: el.ref, direction: action.args.direction ?? "down", amount: action.args.amount ?? 3 });
          break;
        case "key_command":
          res = await this.call("key", { ref: el.ref, command: action.args.command });
          break;
        case "hover":
          return { ok: true, backend, detail: "hover is shown by the Reflex cursor only" };
        default:
          return { ok: false, backend, detail: `${action.name} is not an accessibility action`, failure: "unsupported" };
      }
    } catch (err) {
      return { ok: false, backend, detail: (err as Error).message, failure: "failed" };
    }
    return {
      ok: !!res.ok,
      backend: res.backend === "window_events" ? "window_events" : backend,
      detail: String(res.detail ?? ""),
      ...(res.ok ? {} : { failure: (res.failure as ExecResult["failure"]) ?? "failed" }),
    };
  }

  /** Keystrokes into one app (its focused element, or `ref` after focusing it). Never global input. */
  async typeText(pid: number, text: string, ref?: string): Promise<ExecResult> {
    try {
      const res = await this.call<Record<string, unknown>>("typeText", { pid, text, ...(ref ? { ref } : {}) }, 20000);
      return {
        ok: !!res.ok,
        backend: res.backend === "window_events" ? "window_events" : "accessibility",
        detail: String(res.detail ?? ""),
        ...(res.ok ? {} : { failure: (res.failure as ExecResult["failure"]) ?? "failed" }),
      };
    } catch (err) {
      return { ok: false, backend: "accessibility", detail: (err as Error).message, failure: "failed" };
    }
  }

  /** A new blank document in one app: its File › New menu item, or ⌘N sent to that app only (macOS). */
  async newDocument(pid: number): Promise<ExecResult> {
    if (PLATFORM !== "macos") return { ok: false, backend: "accessibility", detail: "creating a document this way isn't supported here yet", failure: "unsupported" };
    try {
      const res = await this.call<Record<string, unknown>>("newDocument", { pid }, 4000);
      return {
        ok: !!res.ok,
        backend: res.backend === "window_events" ? "window_events" : "accessibility",
        detail: String(res.detail ?? ""),
        ...(res.ok ? {} : { failure: (res.failure as ExecResult["failure"]) ?? "failed" }),
      };
    } catch (err) {
      return { ok: false, backend: "accessibility", detail: (err as Error).message, failure: "failed" };
    }
  }

  /** A keyboard shortcut delivered to one app (macOS only; e.g. cmd+[ for Back). */
  async hotkey(pid: number, keys: string): Promise<ExecResult> {
    try {
      const res = await this.call<Record<string, unknown>>("hotkey", { pid, keys }, 4000);
      return { ok: !!res.ok, backend: "window_events", detail: String(res.detail ?? ""), ...(res.ok ? {} : { failure: (res.failure as ExecResult["failure"]) ?? "failed" }) };
    } catch (err) {
      return { ok: false, backend: "window_events", detail: (err as Error).message, failure: "failed" };
    }
  }

  private trustCache: { at: number; value: boolean } | null = null;

  /** Accessibility trust, cached briefly (it's checked on every observation). */
  async trustedCached(): Promise<boolean> {
    if (this.trustCache && Date.now() - this.trustCache.at < (this.trustCache.value ? 30_000 : 1500)) return this.trustCache.value;
    const value = await this.trusted(false);
    if (value && !this.trustCache?.value) this.onTrusted?.();
    this.trustCache = { at: Date.now(), value };
    return value;
  }

  /** Called when Accessibility is seen working (e.g. to remember which build was allowed). */
  onTrusted?: () => void;

  async selectedText(): Promise<string> {
    try {
      const r = await this.call<{ text?: string }>("selectedText", {}, 2000);
      return String(r.text ?? "");
    } catch {
      return "";
    }
  }

  async keyIdleSeconds(): Promise<number> {
    try {
      const r = await this.call<{ keyIdle?: number }>("activity", {}, 1500);
      return Number(r.keyIdle ?? 999);
    } catch {
      return 999;
    }
  }

  async watchClicks(on: boolean): Promise<void> {
    if (PLATFORM !== "macos") return;
    try {
      await this.call("watchClicks", { on }, 2000);
    } catch {
      // best effort
    }
  }

  /** Trusted user clicks since `since` (epoch ms), in global DIPs. */
  async clicksSince(since: number): Promise<{ x: number; y: number; t: number }[]> {
    try {
      const r = await this.call<{ clicks?: { x: number; y: number; t: number; physical?: boolean }[] }>("clicks", { since }, 1500);
      return (r.clicks ?? []).map((c) => {
        if (c.physical && PLATFORM === "windows") {
          const p = screen.screenToDipPoint({ x: c.x, y: c.y });
          return { x: p.x, y: p.y, t: c.t };
        }
        return c;
      });
    } catch {
      return [];
    }
  }

  /** Give focus back to the app the user was in (never used to take focus). */
  async restoreFocus(app: FrontApp): Promise<void> {
    try {
      await this.call("activate", { pid: app.pid, hwnd: app.hwnd }, 2000);
    } catch {
      // best effort
    }
  }

  async ocr(pngPath: string): Promise<{ text: string; box: Rect }[]> {
    if (PLATFORM !== "macos") return [];
    const r = await this.call<{ ok: boolean; lines?: { text: string; box: Rect }[] }>("ocr", { path: pngPath }, 20000);
    return r.ok ? r.lines ?? [] : [];
  }

  dispose(): void {
    this.rpc?.dispose();
  }
}

/** Derive section context for flat element lists (Windows/Linux) from group containment. */
export function addContextByContainment(elements: UIElement[]): UIElement[] {
  const groups = elements.filter((e) => (e.role === "group" || e.role === "dialog" || e.role === "form" || e.role === "toolbar") && e.label && e.bounds);
  const inside = (a: Rect, b: Rect) => a.x >= b.x - 1 && a.y >= b.y - 1 && a.x + a.w <= b.x + b.w + 1 && a.y + a.h <= b.y + b.h + 1;
  const out: UIElement[] = [];
  for (const e of elements) {
    if (e.role === "group" && !e.capabilities.length) continue;
    if (!e.context && e.bounds) {
      let best: UIElement | undefined;
      for (const g of groups) {
        if (g === e || !inside(e.bounds, g.bounds!)) continue;
        if (!best || g.bounds!.w * g.bounds!.h < best.bounds!.w * best.bounds!.h) best = g;
      }
      if (best && best.label !== e.label) e.context = best.label;
    }
    out.push(e);
  }
  return out;
}
