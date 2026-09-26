import { screen, type BrowserWindow, type Display } from "electron";
import { createReflexWindow } from "./window-defaults.js";
import { PLATFORM } from "../env.js";
import { BOTTOM_MARGIN } from "./hud.js";

const WIDTH = 820;
const MIN_HEIGHT = 92;

/**
 * The command bar (§5): a floating bar at the bottom-center of the display the user is on,
 * already focused for typing. It grows upward (conversation, suggestions) and stays anchored
 * to the bottom edge of the work area, so it never covers the Dock/taskbar.
 */
export class TaskbarController {
  private win: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  private height = MIN_HEIGHT;
  private width = WIDTH;
  private display: Display | null = null;
  /** Voice conversation: the compact pill stays up even when another app has focus. */
  pinned = false;
  openedAt = 0;
  onHidden: (submitted: boolean) => void = () => {};
  onPlaced: () => void = () => {};

  prewarm(): Promise<void> {
    if (this.win && !this.win.isDestroyed()) return this.ready!;
    this.win = createReflexWindow("taskbar", {
      width: WIDTH,
      height: this.height,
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
      ...(PLATFORM === "macos" ? { type: "panel" } : {}),
    });
    this.win.setAlwaysOnTop(true, "pop-up-menu");
    if (PLATFORM === "macos") this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    this.win.on("blur", () => {
      if (this.win?.isVisible() && !this.pinned) this.hide(false);
    });
    this.ready = new Promise((resolve) => this.win!.webContents.once("did-finish-load", () => resolve()));
    this.win.on("closed", () => {
      this.win = null;
      this.ready = null;
    });
    return this.ready;
  }

  get visible(): boolean {
    return !!this.win?.isVisible();
  }

  /** Height the bar occupies at the bottom of the screen (0 when hidden). */
  get occupiedHeight(): number {
    return this.visible ? this.height : 0;
  }

  get currentDisplay(): Display {
    return this.display ?? screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  }

  private place(): void {
    if (!this.win || this.win.isDestroyed()) return;
    const wa = this.currentDisplay.workArea;
    const width = Math.min(this.width, wa.width - 16);
    const x = Math.round(wa.x + (wa.width - width) / 2);
    const y = Math.round(wa.y + wa.height - BOTTOM_MARGIN + 18 - this.height);
    this.win.setBounds({ x, y, width, height: this.height });
    this.onPlaced();
  }

  async open(payload: Record<string, unknown>): Promise<void> {
    this.openedAt = performance.now();
    await this.prewarm();
    if (!this.win) return;
    // The display under the user's pointer: multi-monitor setups get the bar where they are.
    this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    this.place();
    this.win.webContents.send("taskbar:open", payload);
    this.win.show();
    this.win.focus();
  }

  resize(height: number, width?: number): void {
    this.height = Math.max(MIN_HEIGHT, Math.min(640, Math.round(height)));
    if (width) this.width = Math.max(280, Math.min(WIDTH, Math.round(width)));
    this.place();
  }

  send(channel: string, payload: unknown): void {
    this.win?.webContents.send(channel, payload);
  }

  hide(submitted: boolean): void {
    if (!this.win?.isVisible()) return;
    this.win.hide();
    this.onPlaced();
    this.onHidden(submitted);
  }
}
