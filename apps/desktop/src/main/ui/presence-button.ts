import { screen, type BrowserWindow } from "electron";
import { createReflexWindow } from "./window-defaults.js";
import { PLATFORM } from "../env.js";
import type { PresenceState } from "./tray.js";

const SIZE = 52;

/**
 * Optional floating presence button (§6): a small, calm, always-reachable button that
 * mirrors the tray icon's state. Click opens the task bar; drag to move it.
 */
export class FloatingPresence {
  private win: BrowserWindow | null = null;
  private state: PresenceState = "idle";

  constructor(private readonly onMoved: (x: number, y: number) => void) {}

  show(pos: { x: number | null; y: number | null }): void {
    if (this.win && !this.win.isDestroyed()) return;
    const wa = screen.getPrimaryDisplay().workArea;
    const x = pos.x ?? wa.x + wa.width - SIZE - 24;
    const y = pos.y ?? wa.y + wa.height - SIZE - 120;
    this.win = createReflexWindow("presence", {
      x,
      y,
      width: SIZE,
      height: SIZE,
      transparent: true,
      frame: false,
      hasShadow: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      focusable: false,
      backgroundColor: "#00000000",
      ...(PLATFORM === "macos" ? { type: "panel" } : PLATFORM === "windows" ? { type: "toolbar" } : {}),
    });
    this.win.setAlwaysOnTop(true, "floating");
    this.win.setContentProtection(true);
    if (PLATFORM === "macos") this.win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
    this.win.webContents.once("did-finish-load", () => {
      this.win?.showInactive();
      this.setState(this.state);
    });
    this.win.on("moved", () => {
      const b = this.win?.getBounds();
      if (b) this.onMoved(b.x, b.y);
    });
  }

  hide(): void {
    this.win?.destroy();
    this.win = null;
  }

  setState(state: PresenceState): void {
    this.state = state;
    this.win?.webContents.send("presence:state", state);
  }
}
