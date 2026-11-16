import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/**
 * Narrow, role-scoped bridge. Renderers never get Node or Electron objects —
 * only invoke/on for an allowlist of channels. The main process re-checks the
 * sender's role on every call (defense in depth).
 */
const role = new URLSearchParams(location.search).get("role") ?? "unknown";

const COMMON = ["app:state"];
const INVOKE: Record<string, string[]> = {
  overlay: COMMON,
  presence: [...COMMON, "settings:get", "presence:click"],
  voice: [...COMMON, "voice:config"],
  hud: [...COMMON, "settings:get", "hud:reply", "hud:resize", "hud:hide", "task:control", "app:open-settings", "panel:resize", "panel:expand", "chats:new", "chats:open", "chats:delete"],
  taskbar: [...COMMON, "settings:get", "task:start", "task:control", "task:suggest", "taskbar:hide", "taskbar:ready", "taskbar:resize", "voice:listen", "app:open-settings", "app:open-practice", "taskbar:set-ui", "taskbar:attach", "voice:conversation", "chats:new", "chats:show"],
  settings: [
    ...COMMON, "settings:get", "settings:set", "task:start", "task:control", "app:open-practice", "app:open-external", "app:quit",
    "skills:list", "skills:rename", "skills:enable", "skills:delete", "models:status", "models:download", "models:cancel", "models:delete",
    "models:test", "cloud:set-key", "cloud:test", "voice:voices", "voice:preview", "voice:stop-preview", "account:status", "account:link",
    "account:sign-out", "account:dev-plan", "permissions:status", "permissions:request", "shortcut:check", "extension:pair",
    "extension:status", "extension:revoke", "audit:tail", "audit:verify", "bench:run", "bench:last",
    "diagnostics:status", "diagnostics:ai-test", "models:import",
  ],
  onboarding: [
    ...COMMON, "settings:get", "settings:set", "task:start", "app:open-practice", "app:open-settings", "app:open-external", "models:status",
    "models:download", "models:cancel", "voice:voices", "voice:preview", "permissions:status", "permissions:request", "onboarding:complete",
    "account:dev-plan", "account:link", "shortcut:check", "models:import", "diagnostics:status",
  ],
  "control-center": [
    ...COMMON,
    "live:set-session",
    "live:sign-out",
    "live:status",
    "live:set-screen-sharing",
    "task:start",
    "task:control",
    "app:open-settings",
  ],
};
const SEND: Record<string, string[]> = { voice: ["voice:event"] };

const allowedInvoke = new Set(INVOKE[role] ?? []);
const allowedSend = new Set(SEND[role] ?? []);

contextBridge.exposeInMainWorld("reflex", {
  role,
  platform: process.platform,
  invoke(channel: string, payload?: unknown): Promise<unknown> {
    if (!allowedInvoke.has(channel)) return Promise.reject(new Error(`channel not allowed: ${channel}`));
    return ipcRenderer.invoke(channel, payload);
  },
  send(channel: string, payload?: unknown): void {
    if (allowedSend.has(channel)) ipcRenderer.send(channel, payload);
  },
  on(channel: string, cb: (data: unknown) => void): () => void {
    const handler = (_e: IpcRendererEvent, data: unknown) => cb(data);
    ipcRenderer.on(channel, handler);
    return () => ipcRenderer.removeListener(channel, handler);
  },
});
