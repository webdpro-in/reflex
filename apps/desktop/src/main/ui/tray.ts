import { Menu, Tray, nativeImage, type NativeImage } from "electron";
import { existsSync } from "node:fs";
import { resourcePath } from "../env.js";
import { PLATFORM } from "../env.js";

export type PresenceState = "idle" | "working" | "paused" | "waiting";

export interface TrayActions {
  dashboard(): void;
  ask(): void;
  stop(): void;
  pause(): void;
  resume(): void;
  practice(): void;
  settings(tab?: string): void;
  quit(): void;
}

function icon(state: PresenceState): NativeImage {
  const name = PLATFORM === "macos" ? `tray-${state}Template.png` : `tray-${state}.png`;
  const p = resourcePath("icons", name);
  const img = existsSync(p) ? nativeImage.createFromPath(p) : nativeImage.createEmpty();
  if (PLATFORM === "macos") img.setTemplateImage(true);
  return img;
}

/**
 * The presence button (§6): the only idle-state UI. Shows at a glance whether Reflex
 * is idle, working, paused, or waiting on the user. Clicking it opens the task input.
 */
export class PresenceTray {
  private tray: Tray;
  private state: PresenceState = "idle";

  constructor(private readonly actions: TrayActions, private readonly shortcutLabel: () => string) {
    this.tray = new Tray(icon("idle"));
    this.tray.setToolTip("Reflex");
    this.tray.on("click", () => this.actions.dashboard());
    this.tray.on("right-click", () => this.tray.popUpContextMenu(this.menu()));
    if (PLATFORM !== "macos") this.tray.setContextMenu(this.menu());
  }

  private menu(): Menu {
    const busy = this.state === "working" || this.state === "waiting";
    return Menu.buildFromTemplate([
      { label: "Open Control Center", click: () => this.actions.dashboard() },
      { label: "Ask Reflex…", accelerator: this.shortcutLabel(), registerAccelerator: false, click: () => this.actions.ask() },
      { type: "separator" },
      { label: "Pause", enabled: busy, click: () => this.actions.pause() },
      { label: "Stop", enabled: busy, click: () => this.actions.stop() },
      { label: "Resume last task", enabled: this.state === "paused", click: () => this.actions.resume() },
      { type: "separator" },
      { label: "Practice Desk (sandbox)", click: () => this.actions.practice() },
      { label: "Skills…", click: () => this.actions.settings("skills") },
      { label: "Settings…", click: () => this.actions.settings() },
      { type: "separator" },
      { label: "Quit Reflex", click: () => this.actions.quit() },
    ]);
  }

  setState(state: PresenceState): void {
    if (state === this.state) return;
    this.state = state;
    this.tray.setImage(icon(state));
    this.tray.setToolTip(
      state === "idle" ? "Reflex" : state === "working" ? "Reflex — working" : state === "paused" ? "Reflex — paused" : "Reflex — waiting for you",
    );
    if (PLATFORM !== "macos") this.tray.setContextMenu(this.menu());
    if (PLATFORM === "macos") this.tray.setTitle(state === "waiting" ? " ?" : "");
  }

  destroy(): void {
    this.tray.destroy();
  }
}
