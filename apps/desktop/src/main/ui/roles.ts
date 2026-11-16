import type { BrowserWindow, WebContents } from "electron";

export type WindowRole = "overlay" | "hud" | "taskbar" | "settings" | "onboarding" | "voice" | "presence" | "control-center";

const roles = new Map<number, WindowRole>();

/** Register a window's role; IPC handlers authorize by the sender's registered role. */
export function registerRole(win: BrowserWindow, role: WindowRole): void {
  const id = win.webContents.id;
  roles.set(id, role);
  win.on("closed", () => roles.delete(id));
}

export function roleOf(wc: WebContents): WindowRole | undefined {
  return roles.get(wc.id);
}
