import { app, dialog, protocol } from "electron";
import { APP_ID, DEMO_MODE, PLATFORM, SELFTEST } from "./env.js";
import { ReflexApp } from "./app.js";
import { captureUi, runDemo } from "./demo.js";

// Linux compositors need these for transparent, click-through overlays.
if (PLATFORM === "linux") {
  app.commandLine.appendSwitch("enable-transparent-visuals");
  app.commandLine.appendSwitch("disable-gpu-compositing");
}
app.commandLine.appendSwitch("disable-renderer-backgrounding");
// Multi-threaded on-device speech recognition (WASM threads need SharedArrayBuffer).
app.commandLine.appendSwitch("enable-features", "SharedArrayBuffer");
// Bundled models are served to the speech renderer from disk through a private scheme (no network).
protocol.registerSchemesAsPrivileged([{ scheme: "reflex-models", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }]);
app.setAppUserModelId(APP_ID);
app.setName("Reflex");

function taskFromArgv(argv: string[]): string | null {
  const arg = argv.find((a) => a.startsWith("--task="));
  const text = arg ? arg.slice("--task=".length).trim() : "";
  return text ? text.slice(0, 4000) : null;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let reflex: ReflexApp | null = null;

  // `Reflex --task="…"` from a script or terminal hands the task to the running Reflex (local automation);
  // otherwise a second launch just brings up Settings. (Chromium reorders switches, so the task must be
  // passed as `--task=<text>`.)
  app.on("second-instance", (_e, argv) => {
    const task = taskFromArgv(argv);
    if (task && reflex) {
      void reflex.submitTask(task, "text", { mode: argv.includes("--teach") ? "teach" : "fast", think: argv.includes("--think") });
      return;
    }
    reflex?.openControlCenter();
  });

  // Reflex lives in the menu bar / tray: closing windows never quits it.
  app.on("window-all-closed", () => undefined);

  // Dispose native resources (local models, helpers) before exiting; never exit mid-dispose.
  let quitting = false;
  app.on("before-quit", (e) => {
    if (quitting || !reflex) return;
    e.preventDefault();
    quitting = true;
    const done = () => app.exit(0);
    Promise.race([reflex.shutdown(), new Promise((r) => setTimeout(r, 4000))]).then(done, done);
  });

  app.whenReady().then(async () => {
    // No dock icon, no window when idle: a single presence button (§3).
    if (PLATFORM === "macos") app.dock?.hide();
    try {
      reflex = new ReflexApp();
      await reflex.start();
      if (process.argv.includes("--ui-shots")) await captureUi(reflex);
      else if (DEMO_MODE) await runDemo(reflex, { selftest: SELFTEST });
      else {
        const task = taskFromArgv(process.argv);
        if (task) void reflex.submitTask(task, "text", { mode: process.argv.includes("--teach") ? "teach" : "fast", think: process.argv.includes("--think") });
      }
    } catch (err) {
      console.error("[reflex] failed to start", err);
      dialog.showErrorBox("Reflex couldn't start", String((err as Error)?.stack ?? err));
      app.exit(1);
    }
  });
}
