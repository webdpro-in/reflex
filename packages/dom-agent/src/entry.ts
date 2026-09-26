import { createDomAgent, type DomAgent } from "./index.js";

declare global {
  // eslint-disable-next-line no-var
  var __reflexDomAgent: DomAgent | undefined;
}

// Install once per isolated world; repeated injection is a no-op.
if (!globalThis.__reflexDomAgent) {
  globalThis.__reflexDomAgent = createDomAgent(window as Window & typeof globalThis);
}
