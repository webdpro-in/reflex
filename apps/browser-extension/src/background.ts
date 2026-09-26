export {};

/**
 * Reflex extension service worker: a loopback-only bridge between the paired Reflex
 * desktop app and the content script in the active tab. It never sends page content
 * anywhere except the local Reflex app, and only when Reflex asks during a task.
 */

const PORTS = [47651, 47652, 47653, 47654];

interface TabInfo {
  tabId: number;
  windowId: number;
  url: string;
  title: string;
  focused: boolean;
  bounds: { left: number; top: number; width: number; height: number };
  zoom: number;
}

let ws: WebSocket | null = null;
let connecting = false;
let bridgeStatus: { state: "paired" | "connected" | "unpaired" | "offline"; detail?: string } = { state: "offline" };

function browserName(): string {
  const ua = navigator.userAgent;
  if (/Edg\//.test(ua)) return "Microsoft Edge";
  if (/Brave/.test(ua)) return "Brave";
  if (/OPR\//.test(ua)) return "Opera";
  return "Google Chrome";
}

async function token(): Promise<string | undefined> {
  const r = await chrome.storage.local.get("token");
  return typeof r.token === "string" ? r.token : undefined;
}

async function activeTab(): Promise<TabInfo | null> {
  const win = await chrome.windows.getLastFocused({ populate: false }).catch(() => null);
  if (!win || win.id === undefined) return null;
  const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) return null;
  const zoom = await chrome.tabs.getZoom(tab.id).catch(() => 1);
  return {
    tabId: tab.id,
    windowId: win.id,
    url: tab.url,
    title: tab.title ?? "",
    focused: !!win.focused,
    bounds: { left: win.left ?? 0, top: win.top ?? 0, width: win.width ?? 0, height: win.height ?? 0 },
    zoom,
  };
}

async function reportFocus(): Promise<void> {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  const tab = await activeTab();
  ws.send(JSON.stringify({ type: "focus", tab: tab ?? undefined }));
}

async function tabInfo(tabId: number): Promise<TabInfo> {
  const tab = await chrome.tabs.get(tabId);
  const win = await chrome.windows.get(tab.windowId);
  const zoom = await chrome.tabs.getZoom(tabId).catch(() => 1);
  return {
    tabId,
    windowId: tab.windowId,
    url: tab.url ?? "",
    title: tab.title ?? "",
    focused: !!win.focused,
    bounds: { left: win.left ?? 0, top: win.top ?? 0, width: win.width ?? 0, height: win.height ?? 0 },
    zoom,
  };
}

async function toContent(tabId: number, msg: Record<string, unknown>): Promise<unknown> {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    // Content script not present yet (tab opened before install): inject and retry once.
    await chrome.scripting.executeScript({ target: { tabId }, files: ["content.js"] });
    return chrome.tabs.sendMessage(tabId, msg);
  }
}

async function waitForLoad(tabId: number, timeoutMs = 15000): Promise<void> {
  const t0 = Date.now();
  // Give the navigation a moment to start, then wait for "complete".
  await new Promise((r) => setTimeout(r, 150));
  while (Date.now() - t0 < timeoutMs) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || tab.status === "complete") return;
    await new Promise((r) => setTimeout(r, 120));
  }
}

async function handle(msg: { id: number; type: string; tabId: number; ref?: string; action?: unknown; nav?: string; url?: string; newTab?: boolean }): Promise<unknown> {
  switch (msg.type) {
    case "navigate": {
      if (msg.nav === "back") await chrome.tabs.goBack(msg.tabId);
      else if (msg.nav === "forward") await chrome.tabs.goForward(msg.tabId);
      else if (msg.nav === "reload") await chrome.tabs.reload(msg.tabId);
      else return { error: "unknown navigation" };
      await waitForLoad(msg.tabId);
      return { ok: true, detail: `${msg.nav} done`, tab: await tabInfo(msg.tabId) };
    }
    case "open": {
      // Only web addresses; the desktop app validated the URL through its permission kernel.
      if (!msg.url || !/^https?:\/\//i.test(msg.url)) return { error: "only web addresses can be opened" };
      let tabId = msg.tabId;
      if (msg.newTab || !tabId) {
        const tab = await chrome.tabs.create({ url: msg.url, active: true });
        tabId = tab.id!;
      } else {
        await chrome.tabs.update(tabId, { url: msg.url, active: true });
      }
      await waitForLoad(tabId);
      void reportFocus();
      return { ok: true, detail: "opened", tab: await tabInfo(tabId) };
    }
    case "snapshot": {
      const r = (await toContent(msg.tabId, { reflex: "snapshot" })) as { snapshot: unknown };
      return { snapshot: r.snapshot, tab: await tabInfo(msg.tabId) };
    }
    case "act":
      return toContent(msg.tabId, { reflex: "act", ref: msg.ref, action: msg.action });
    case "activity": {
      const r = (await toContent(msg.tabId, { reflex: "activity" })) as { activity: unknown; viewport: unknown };
      return { ...r, tab: await tabInfo(msg.tabId) };
    }
    default:
      return { error: `unknown request ${msg.type}` };
  }
}

async function connect(pairCode?: string): Promise<void> {
  if (connecting || (ws && ws.readyState === WebSocket.OPEN)) return;
  const t = await token();
  if (!t && !pairCode) {
    bridgeStatus = { state: "unpaired" };
    return;
  }
  connecting = true;
  for (const port of PORTS) {
    const url = `ws://127.0.0.1:${port}/?${pairCode ? `pair=${encodeURIComponent(pairCode)}` : `token=${encodeURIComponent(t!)}`}`;
    const ok = await new Promise<boolean>((resolve) => {
      let settled = false;
      const sock = new WebSocket(url);
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          sock.close();
          resolve(false);
        }
      }, 2500);
      sock.onopen = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        ws = sock;
        resolve(true);
      };
      sock.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(false);
        }
      };
    });
    if (ok) break;
  }
  connecting = false;
  if (!ws) {
    bridgeStatus = { state: t ? "offline" : "unpaired", detail: "Reflex desktop app not reachable" };
    return;
  }
  const sock = ws;
  bridgeStatus = { state: "connected" };
  sock.onmessage = async (ev) => {
    let msg: { id?: number; type?: string; token?: string; tabId?: number };
    try {
      msg = JSON.parse(String(ev.data));
    } catch {
      return;
    }
    if (msg.type === "paired" && msg.token) {
      await chrome.storage.local.set({ token: msg.token });
      bridgeStatus = { state: "paired" };
      return;
    }
    if (typeof msg.id !== "number") return;
    let result: unknown;
    try {
      result = await handle(msg as { id: number; type: string; tabId: number });
    } catch (err) {
      result = { error: String((err as Error)?.message ?? err) };
    }
    if (sock.readyState === WebSocket.OPEN) sock.send(JSON.stringify({ type: "result", id: msg.id, result }));
  };
  sock.onclose = (ev) => {
    ws = null;
    bridgeStatus = ev.reason === "not paired" || ev.reason === "revoked" ? { state: "unpaired", detail: ev.reason } : { state: "offline" };
    if (ev.reason === "revoked" || ev.reason === "not paired") void chrome.storage.local.remove("token");
  };
  sock.send(JSON.stringify({ type: "hello", browser: browserName(), version: chrome.runtime.getManifest().version }));
  void reportFocus();
}

chrome.tabs.onActivated.addListener(() => void reportFocus());
chrome.tabs.onUpdated.addListener((_id, info) => {
  if (info.status === "complete" || info.url) void reportFocus();
});
chrome.windows.onFocusChanged.addListener(() => void reportFocus());
chrome.windows.onBoundsChanged?.addListener(() => void reportFocus());

// Keep the bridge alive / reconnect when the desktop app restarts.
chrome.alarms.create("reflex-keepalive", { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "reflex-keepalive") void connect().then(reportFocus);
});
chrome.runtime.onStartup.addListener(() => void connect());
chrome.runtime.onInstalled.addListener(() => void connect());

chrome.runtime.onMessage.addListener((msg: { popup?: string; code?: string }, _s, sendResponse) => {
  if (!msg?.popup) return false;
  (async () => {
    if (msg.popup === "status") {
      if (!ws) await connect();
      return { ...bridgeStatus, paired: !!(await token()) };
    }
    if (msg.popup === "pair" && msg.code && /^\d{6}$/.test(msg.code)) {
      ws?.close();
      ws = null;
      await connect(msg.code);
      await new Promise((r) => setTimeout(r, 600));
      return { ...bridgeStatus, paired: !!(await token()) };
    }
    if (msg.popup === "unpair") {
      await chrome.storage.local.remove("token");
      ws?.close();
      ws = null;
      bridgeStatus = { state: "unpaired" };
      return { ...bridgeStatus, paired: false };
    }
    return bridgeStatus;
  })().then(sendResponse);
  return true;
});

void connect();
