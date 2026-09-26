import { createDomAgent, type DomAction } from "@reflex/dom-agent";

/**
 * Content script: runs the Reflex DOM agent in the extension's isolated world.
 * Page scripts can't see or tamper with it. It only answers requests relayed by
 * the extension's service worker from the paired Reflex desktop app.
 */
const agent = createDomAgent(window as Window & typeof globalThis);

type Req =
  | { reflex: "snapshot" }
  | { reflex: "act"; ref: string; action: DomAction }
  | { reflex: "activity" }
  | { reflex: "ping" };

chrome.runtime.onMessage.addListener((msg: Req, _sender, sendResponse) => {
  if (!msg || typeof msg !== "object" || !("reflex" in msg)) return false;
  (async () => {
    switch (msg.reflex) {
      case "ping":
        return { ok: true };
      case "snapshot":
        return { snapshot: agent.snapshot({ maxElements: 600 }) };
      case "act":
        return agent.act(msg.ref, msg.action);
      case "activity":
        return { activity: agent.activity(), viewport: agent.snapshot({ maxElements: 0 }).viewport };
    }
  })().then(sendResponse, (err) => sendResponse({ error: String(err?.message ?? err) }));
  return true;
});
