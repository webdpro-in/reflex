import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { screen } from "electron";
import { WebSocketServer, type WebSocket } from "ws";
import type { DomActResult, DomAction, DomSnapshot } from "@reflex/dom-agent";
import type { ScreenObservation } from "@reflex/core";
import { domToObservation, mapClicks, type ViewportMapping } from "./observation.js";
import type { Secrets } from "../secrets.js";

export const BRIDGE_PORTS = [47651, 47652, 47653, 47654];

interface TabInfo {
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  focused: boolean;
  bounds: { left: number; top: number; width: number; height: number };
  zoom: number;
}

interface Client {
  id: string;
  ws: WebSocket;
  browser: string;
  active?: TabInfo;
  pending: Map<number, (v: unknown) => void>;
}

/**
 * Local bridge to the Reflex browser extension (§28 level 2: browser DOM).
 * Loopback only; the extension must be paired with a one-time code before it gets a token.
 * The extension never receives task text — only snapshot/act requests for the active tab.
 */
export class ExtensionBridge {
  private wss?: WebSocketServer;
  private clients = new Map<string, Client>();
  private pairCode: { code: string; expires: number } | null = null;
  private nextId = 1;
  port = 0;

  constructor(private readonly secrets: Secrets) {}

  async start(): Promise<void> {
    for (const port of BRIDGE_PORTS) {
      try {
        await new Promise<void>((resolve, reject) => {
          const wss = new WebSocketServer({ host: "127.0.0.1", port, maxPayload: 16 * 1024 * 1024 });
          wss.once("listening", () => {
            this.wss = wss;
            this.port = port;
            resolve();
          });
          wss.once("error", reject);
        });
        break;
      } catch {
        // try next port
      }
    }
    if (!this.wss) return;
    this.wss.on("connection", (ws, req) => {
      const origin = String(req.headers.origin ?? "");
      if (!/^(chrome|moz|safari-web)-extension:\/\//.test(origin)) {
        ws.close(1008, "origin not allowed");
        return;
      }
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const token = url.searchParams.get("token");
      const pair = url.searchParams.get("pair");
      let authed = false;
      if (token && this.validToken(token)) authed = true;
      else if (pair && this.pairCode && Date.now() < this.pairCode.expires && pair === this.pairCode.code) {
        authed = true;
        this.pairCode = null;
        const newToken = randomBytes(32).toString("hex");
        const tokens = this.tokens();
        tokens.push(newToken);
        this.secrets.set("extensionTokens", JSON.stringify(tokens.slice(-5)));
        ws.send(JSON.stringify({ type: "paired", token: newToken }));
      }
      if (!authed) {
        ws.close(1008, "not paired");
        return;
      }
      const client: Client = { id: `c${this.nextId++}`, ws, browser: "browser", pending: new Map() };
      this.clients.set(client.id, client);
      ws.on("message", (data) => this.onMessage(client, String(data)));
      ws.on("close", () => this.clients.delete(client.id));
    });
  }

  private tokens(): string[] {
    try {
      return JSON.parse(this.secrets.get("extensionTokens") ?? "[]") as string[];
    } catch {
      return [];
    }
  }

  private validToken(t: string): boolean {
    const b = Buffer.from(t);
    return this.tokens().some((x) => {
      const a = Buffer.from(x);
      return a.length === b.length && timingSafeEqual(a, b);
    });
  }

  /** A fresh 6-digit pairing code, valid for 5 minutes. */
  newPairingCode(): string {
    const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
    this.pairCode = { code, expires: Date.now() + 5 * 60_000 };
    return code;
  }

  revokeAll(): void {
    this.secrets.set("extensionTokens", null);
    for (const c of this.clients.values()) c.ws.close(1000, "revoked");
  }

  get connected(): { id: string; browser: string; active?: { url: string; title: string } }[] {
    return [...this.clients.values()].map((c) => ({ id: c.id, browser: c.browser, ...(c.active ? { active: { url: c.active.url, title: c.active.title } } : {}) }));
  }

  private onMessage(client: Client, raw: string): void {
    let msg: { type?: string; id?: number; result?: unknown; browser?: string; tab?: TabInfo };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "hello" && msg.browser) client.browser = String(msg.browser).slice(0, 40);
    else if (msg.type === "focus") client.active = msg.tab;
    else if (msg.type === "result" && typeof msg.id === "number") {
      const cb = client.pending.get(msg.id);
      client.pending.delete(msg.id);
      cb?.(msg.result);
    }
  }

  /** The focused browser tab, if a paired extension reports one. */
  focusedTab(): { clientId: string; tab: TabInfo } | null {
    for (const c of this.clients.values()) if (c.active?.focused) return { clientId: c.id, tab: c.active };
    return null;
  }

  private request<T>(clientId: string, payload: Record<string, unknown>, timeoutMs = 8000): Promise<T> {
    const c = this.clients.get(clientId);
    if (!c) return Promise.reject(new Error("The browser extension disconnected."));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        c.pending.delete(id);
        reject(new Error("The browser extension did not respond."));
      }, timeoutMs);
      c.pending.set(id, (v) => {
        clearTimeout(timer);
        const r = v as { error?: string };
        if (r && typeof r === "object" && "error" in r && r.error) reject(new Error(r.error));
        else resolve(v as T);
      });
      c.ws.send(JSON.stringify({ id, ...payload }));
    });
  }

  private mapping(tab: TabInfo, viewport: DomSnapshot["viewport"]): ViewportMapping {
    const zoom = tab.zoom || 1;
    const b = tab.bounds;
    const side = Math.max(0, (b.width - viewport.innerWidth * zoom) / 2);
    const originX = b.left + side;
    const originY = b.top + Math.max(0, b.height - viewport.innerHeight * zoom - side);
    // On Windows/Linux the browser reports DIPs already; keep them within the display for safety.
    const d = screen.getDisplayNearestPoint({ x: Math.round(originX), y: Math.round(originY) });
    return { originX: Math.max(d.bounds.x - 50, originX), originY: Math.max(d.bounds.y - 50, originY), zoom };
  }

  async observe(clientId: string, tabId: number, surfaceId: string): Promise<ScreenObservation> {
    const res = await this.request<{ snapshot: DomSnapshot; tab: TabInfo }>(clientId, { type: "snapshot", tabId });
    const c = this.clients.get(clientId);
    const name = c?.browser ?? "Browser";
    return domToObservation(res.snapshot, this.mapping(res.tab, res.snapshot.viewport), surfaceId, { name });
  }

  async act(clientId: string, tabId: number, ref: string, action: DomAction): Promise<DomActResult> {
    return this.request<DomActResult>(clientId, { type: "act", tabId, ref, action }, 15000);
  }

  /** Back / forward / reload through the browser's own tab API (no keystrokes). */
  async navigate(clientId: string, tabId: number, nav: string): Promise<{ ok: boolean; detail: string; tab?: TabInfo }> {
    return this.request(clientId, { type: "navigate", tabId, nav }, 20000);
  }

  /** Open a URL in the given tab (or a new tab). Returns the tab it landed in. */
  async openUrl(clientId: string, tabId: number | null, url: string, newTab = false): Promise<{ ok: boolean; detail: string; tab: TabInfo }> {
    return this.request(clientId, { type: "open", tabId: tabId ?? 0, url, newTab }, 20000);
  }

  /** The client whose browser matches `name` ("Google Chrome", "Chrome", "Edge"…), preferring the focused one. */
  clientFor(name?: string): { clientId: string; tab?: TabInfo } | null {
    const want = (name ?? "").toLowerCase().replace(/^google\s+/, "");
    const all = [...this.clients.values()].filter((c) => !want || c.browser.toLowerCase().includes(want) || want.includes(c.browser.toLowerCase().replace(/^google\s+/, "")));
    const pick = all.find((c) => c.active?.focused) ?? all[0];
    return pick ? { clientId: pick.id, ...(pick.active ? { tab: pick.active } : {}) } : null;
  }

  async clicksSince(clientId: string, tabId: number, since: number): Promise<{ x: number; y: number; t: number }[]> {
    try {
      const res = await this.request<{ activity: { clicks: { x: number; y: number; t: number }[] }; viewport: DomSnapshot["viewport"]; tab: TabInfo }>(clientId, { type: "activity", tabId }, 2000);
      return mapClicks(res.activity.clicks.filter((c) => c.t >= since), this.mapping(res.tab, res.viewport));
    } catch {
      return [];
    }
  }

  stop(): void {
    this.wss?.close();
  }
}
