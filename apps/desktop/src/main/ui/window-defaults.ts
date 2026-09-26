import { BrowserWindow, shell, type BrowserWindowConstructorOptions } from "electron";
import { preloadPath, rendererPath, IS_DEV } from "../env.js";
import { registerRole, type WindowRole } from "./roles.js";

/** Secure defaults for every Reflex window: sandboxed, context-isolated, no Node in renderers. */
export function createReflexWindow(role: WindowRole, opts: BrowserWindowConstructorOptions, page: string = role): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    ...opts,
    webPreferences: {
      preload: preloadPath(),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      spellcheck: false,
      backgroundThrottling: role !== "voice" && role !== "overlay",
      devTools: IS_DEV,
      ...(opts.webPreferences ?? {}),
    },
  });
  registerRole(win, role);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  void win.loadFile(rendererPath(page), { query: { role } });
  return win;
}
