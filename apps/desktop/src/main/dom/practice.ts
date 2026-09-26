import { BrowserWindow, shell } from "electron";
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import type { DomActResult, DomAction, DomSnapshot } from "@reflex/dom-agent";
import type { ScreenObservation } from "@reflex/core";
import { DIST_DIR, resourcePath } from "../env.js";
import { domToObservation, mapClicks, type ViewportMapping } from "./observation.js";

const WORLD_ID = 1001;
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json",
};

export const PRACTICE_APP = { name: "Practice Desk" };

/**
 * The Practice Desk: a sample IT service desk bundled with Reflex so every user can
 * try the full loop (learn from in-app help → execute → verify → remember) safely.
 * It is observed and driven exactly like any web app, through the DOM backend.
 */
export class PracticeDesk {
  private server?: Server;
  private port = 0;
  win: BrowserWindow | null = null;
  private agentCode = "";

  async start(): Promise<void> {
    if (this.server) return;
    const root = join(DIST_DIR, "practice-desk");
    this.agentCode = await readFile(resourcePath("dom-agent.js"), "utf8");
    this.server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url ?? "/", "http://127.0.0.1");
        let p = decodeURIComponent(url.pathname);
        if (p === "/" || p === "") p = "/index.html";
        const file = normalize(join(root, p));
        if (!file.startsWith(root) || !existsSync(file)) {
          res.writeHead(404, { "content-type": "text/plain" });
          res.end("not found");
          return;
        }
        const body = await readFile(file);
        res.writeHead(200, {
          "content-type": MIME[extname(file)] ?? "application/octet-stream",
          "cache-control": "no-store",
          "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
          "x-content-type-options": "nosniff",
        });
        res.end(body);
      } catch {
        res.writeHead(500);
        res.end();
      }
    });
    await new Promise<void>((resolve) => this.server!.listen(0, "127.0.0.1", resolve));
    const addr = this.server.address();
    this.port = typeof addr === "object" && addr ? addr.port : 0;
  }

  get baseUrl(): string {
    return `http://127.0.0.1:${this.port}`;
  }

  get isOpen(): boolean {
    return !!this.win && !this.win.isDestroyed();
  }

  async open(): Promise<BrowserWindow> {
    await this.start();
    if (this.isOpen) {
      this.win!.show();
      return this.win!;
    }
    this.win = new BrowserWindow({
      width: 1120,
      height: 760,
      minWidth: 760,
      minHeight: 520,
      title: "Practice Desk — Reflex",
      backgroundColor: "#f6f7fb",
      show: false,
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
    });
    this.win.webContents.setWindowOpenHandler(({ url }) => {
      void shell.openExternal(url);
      return { action: "deny" };
    });
    this.win.webContents.on("will-navigate", (e, url) => {
      if (!url.startsWith(this.baseUrl)) e.preventDefault();
    });
    this.win.on("closed", () => (this.win = null));
    await this.win.loadURL(`${this.baseUrl}/index.html`);
    this.win.show();
    return this.win;
  }

  /** Help pages for Learning Mode (approved in-app help source). */
  async helpPages(): Promise<{ url: string; html: string }[]> {
    await this.start();
    const out: { url: string; html: string }[] = [];
    for (const page of ["help.html"]) {
      const res = await fetch(`${this.baseUrl}/${page}`);
      if (res.ok) out.push({ url: `${this.baseUrl}/${page}`, html: await res.text() });
    }
    return out;
  }

  ownsWebContents(id: number): boolean {
    return this.isOpen && this.win!.webContents.id === id;
  }

  private async run<T>(expr: string): Promise<T> {
    if (!this.isOpen) throw new Error("The Practice Desk window is closed.");
    const wc = this.win!.webContents;
    const code = `(function(){ if (!globalThis.__reflexDomAgent) { ${this.agentCode} } return (${expr}); })()`;
    return (await wc.executeJavaScriptInIsolatedWorld(WORLD_ID, [{ code }], false)) as T;
  }

  mapping(): ViewportMapping {
    const cb = this.win!.getContentBounds();
    return { originX: cb.x, originY: cb.y, zoom: this.win!.webContents.getZoomFactor() };
  }

  async observe(surfaceId: string): Promise<ScreenObservation> {
    const snap = await this.run<DomSnapshot>("globalThis.__reflexDomAgent.snapshot({ maxElements: 600 })");
    return domToObservation(snap, this.mapping(), surfaceId, { ...PRACTICE_APP });
  }

  async act(ref: string, action: DomAction): Promise<DomActResult> {
    return this.run<DomActResult>(`globalThis.__reflexDomAgent.act(${JSON.stringify(ref)}, ${JSON.stringify(action)})`);
  }

  async clicksSince(since: number): Promise<{ x: number; y: number; t: number }[]> {
    if (!this.isOpen) return [];
    const a = await this.run<{ clicks: { x: number; y: number; t: number }[] }>("globalThis.__reflexDomAgent.activity()");
    return mapClicks(a.clicks.filter((c) => c.t >= since), this.mapping());
  }

  async userTypingRecently(windowMs: number): Promise<boolean> {
    if (!this.isOpen) return false;
    const a = await this.run<{ lastKeyAt: number }>("globalThis.__reflexDomAgent.activity()");
    return Date.now() - a.lastKeyAt < windowMs && this.win!.isFocused();
  }

  stop(): void {
    this.server?.close();
    this.server = undefined;
  }
}
