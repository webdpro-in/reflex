import { app, BrowserWindow } from "electron";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLATFORM } from "./env.js";
import type { VoiceEvent } from "./voice/stt.js";
import { sleep, type TaskResult } from "@reflex/core";
import type { ReflexApp } from "./app.js";
import { PRACTICE_SURFACE } from "./runtime/surfaces.js";
import { roleOf } from "./ui/roles.js";
import { runCoreBenchmarks, idleSnapshot } from "./bench.js";

export const DEMO_TASKS = [
  "Find all unresolved high-priority tickets",
  "Find all unresolved high-priority tickets",
  "Create an incident for the printer on floor 3 is jammed",
  "Create an incident for the VPN keeps disconnecting",
];

async function capture(dir: string, name: string): Promise<void> {
  for (const w of BrowserWindow.getAllWindows()) {
    const role = roleOf(w.webContents) ?? "practice";
    if (!w.isVisible() || (role !== "overlay" && role !== "hud" && role !== "practice")) continue;
    try {
      const img = await w.webContents.capturePage();
      if (!img.isEmpty()) writeFileSync(join(dir, `${name}-${role}-${w.id}.png`), img.toPNG());
    } catch {
      // ignore
    }
  }
}

/**
 * `--demo`: runs the Practice Desk scenario on screen — the Reflex cursor learns the
 * workflow from in-app help, performs it, then reuses the saved skill.
 * `--selftest` additionally auto-confirms, captures screenshots, writes a report and quits.
 * Launching with --demo is the user's explicit permission for Reflex to act in the Practice Desk.
 */
export async function runDemo(r: ReflexApp, opts: { selftest: boolean }): Promise<void> {
  const dir = join(r.p.logs, "selftest");
  mkdirSync(dir, { recursive: true });
  if (r.settings.get().permissions.mode !== "act") {
    r.settings.update({ permissions: { mode: "act", apps: { ...r.settings.get().permissions.apps, "practice desk": "allow" } } });
    r.audit.record("permission.granted", { app: "practice desk", mode: "act", by: "user (--demo flag)" });
  }
  await r.openPractice();
  r.models.warm(); // what pressing the activation shortcut does
  await sleep(1500);

  let confirmTimer: NodeJS.Timeout | undefined;
  if (opts.selftest) {
    let shots = 0;
    confirmTimer = setInterval(() => {
      const c = r.hud.currentConfirmation;
      if (!c) return;
      void (async () => {
        await capture(dir, `confirm-${++shots}`);
        await sleep(900);
        r.hud.reply(c.id, "allow");
      })();
    }, 700);
  }

  const results: (TaskResult & { instruction: string; ms: number })[] = [];
  const tasks = opts.selftest ? DEMO_TASKS : DEMO_TASKS.slice(0, 3);
  for (let i = 0; i < tasks.length; i++) {
    r.tracker.set(PRACTICE_SURFACE);
    const t0 = Date.now();
    const done = new Promise<TaskResult>((resolve) => {
      const off = r.orchestrator.events.on("result", (res) => {
        off();
        resolve(res);
      });
    });
    const shotTimer = opts.selftest ? setTimeout(() => void capture(dir, `task${i + 1}-mid`), 1800) : undefined;
    void r.submitTask(tasks[i], "text");
    const res = await done;
    clearTimeout(shotTimer);
    results.push({ ...res, instruction: tasks[i], ms: Date.now() - t0 });
    if (opts.selftest) await capture(dir, `task${i + 1}-end`);
    await sleep(opts.selftest ? 2500 : 3500);
  }
  clearInterval(confirmTimer);

  const speech = opts.selftest ? await speechSelfTest(r, dir) : null;

  const report = {
    speech,
    at: new Date().toISOString(),
    plan: r.license.entitlements().plan,
    tasks: results.map((x) => ({
      instruction: x.instruction,
      status: x.status,
      answer: x.answer ?? null,
      reason: x.reason ?? null,
      ms: x.ms,
      actions: x.metrics.actions,
      levels: x.metrics.levels,
      learned: x.metrics.learned,
      usedSkill: !!x.metrics.usedSkillId,
      skillSaved: x.skillSaved ?? null,
      timeToFirstActionMs: x.metrics.firstActionAt ? x.metrics.firstActionAt - x.metrics.startedAt : null,
      confirmations: x.metrics.confirmations,
      cloudUsd: x.metrics.cloudCostUsd,
    })),
    skills: r.skills.list().map((s) => ({ name: s.name, steps: s.steps.length, successCount: s.successCount, params: s.params.map((p) => p.name) })),
    audit: r.auditSink.verify(),
    bench: [...runCoreBenchmarks(), ...idleSnapshot()],
  };
  writeFileSync(join(dir, "report.json"), JSON.stringify(report, null, 2));
  if (opts.selftest) {
    await sleep(500);
    app.quit();
  }
}

/** Decode a 16-bit PCM mono WAV into Float32 samples. */
function wavToFloat32(buf: Buffer): Float32Array {
  let pos = 12;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === "data") {
      const n = Math.floor(size / 2);
      const out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = buf.readInt16LE(pos + 8 + i * 2) / 32768;
      return out;
    }
    pos += 8 + size + (size % 2);
  }
  return new Float32Array();
}

/** Speech-to-text check without a microphone: synthesize a command, transcribe it on-device. */
async function speechSelfTest(r: ReflexApp, dir: string): Promise<Record<string, unknown>> {
  if (PLATFORM !== "macos") return { skipped: "speech synthesis for the test input uses macOS say" };
  const phrase = "Find all unresolved high priority tickets";
  const wav = join(dir, "speech-input.wav");
  execFileSync("say", ["-v", "Samantha", "-o", wav, "--data-format=LEI16@16000", phrase]);
  const samples = wavToFloat32(readFileSync(wav));
  const t0 = Date.now();
  const prev = r.stt.onEvent;
  const result = await new Promise<Record<string, unknown>>((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, detail: "timed out (model download may be slow)" }), 240_000);
    r.stt.onEvent = (e: VoiceEvent) => {
      if (e.mode !== "file" || (e.type !== "final" && e.type !== "error")) return;
      clearTimeout(timer);
      resolve(e.type === "final" ? { ok: true, heard: e.text, expected: phrase, detail: e.detail } : { ok: false, detail: e.detail });
    };
    void r.stt.transcribeSamples(samples);
  });
  r.stt.onEvent = prev;
  return { ...result, totalMs: Date.now() - t0, audioSeconds: +(samples.length / 16000).toFixed(2) };
}

/** `--ui-shots`: open each Reflex window/state and save screenshots (visual QA), then quit. */
export async function captureUi(r: ReflexApp): Promise<void> {
  const dir = join(r.p.logs, "ui-shots");
  mkdirSync(dir, { recursive: true });
  const shot = async (name: string, roles?: string[]) => {
    await sleep(700);
    for (const w of BrowserWindow.getAllWindows()) {
      const role = roleOf(w.webContents);
      if (!w.isVisible() || !role || role === "overlay" || (roles && !roles.includes(role))) continue;
      const img = await w.webContents.capturePage();
      if (!img.isEmpty()) writeFileSync(join(dir, `${name}-${role}.png`), img.toPNG());
    }
  };
  const taskbarWin = () => BrowserWindow.getAllWindows().find((w) => roleOf(w.webContents) === "taskbar");
  const js = (code: string) => taskbarWin()?.webContents.executeJavaScript(code).catch(() => undefined);

  r.openOnboarding();
  await shot("onboarding");
  for (const w of BrowserWindow.getAllWindows()) if (roleOf(w.webContents) === "onboarding") w.close();
  r.openSettings("general");
  await sleep(1500);
  for (const tab of ["general", "voice", "models", "permissions", "diagnostics"]) {
    r.openSettings(tab);
    await shot(`settings-${tab}`, ["settings"]);
  }
  for (const w of BrowserWindow.getAllWindows()) if (roleOf(w.webContents) === "settings") w.close();

  // Task bar: empty, with text (send arrow), Teach + Think, voice mode.
  await r.activate("shortcut");
  await shot("taskbar-empty", ["taskbar"]);
  await js(`(() => { const i = document.getElementById("input"); i.value = "Open Chrome and search for Apple"; i.dispatchEvent(new Event("input")); })()`);
  await shot("taskbar-typed", ["taskbar"]);
  const savedUi = structuredClone(r.settings.get().ui);
  await js(`document.getElementById("mode-teach").click(); document.getElementById("think").click();`);
  await shot("taskbar-teach-think", ["taskbar"]);
  await js(`document.getElementById("mode-fast").click(); document.getElementById("think").click(); document.getElementById("input").value=""; document.getElementById("input").dispatchEvent(new Event("input")); document.getElementById("plus").click();`);
  await shot("taskbar-menu", ["taskbar"]);
  await js(`document.getElementById("plus").click();`);
  r.taskbar.send("voice:conversation-state", { on: true });
  r.taskbar.send("voice:level", { level: 0.03 });
  await shot("taskbar-voice", ["taskbar"]);
  r.taskbar.send("voice:conversation-state", { on: false });
  r.taskbar.hide(false);

  // Reply panel (top right): a confirmation with a file report, a teach step, then the expanded chat view.
  r.hud.show("ui", "Clean up my Downloads folder");
  r.hud.status("Looking through Downloads…");
  r.hud.report("3 clearly unnecessary items in Downloads (282 MB)", [
    { label: "GoogleChrome.dmg", detail: "Installer downloaded 20 days ago — the app is usually installed already", meta: "230 MB" },
    { label: "big-video.mp4.crdownload", detail: "Unfinished download that was never completed", meta: "50 MB" },
    { label: "Tax return 2025 (1).pdf", detail: "Exact duplicate of “Tax return 2025.pdf”", meta: "2.4 MB" },
  ], "Everything else in Downloads (41 items) looks worth keeping.");
  const ctl = new AbortController();
  void r.hud.confirm({ id: "cf_ui", taskId: "ui", summary: "This will move 3 items (282 MB) from Downloads to the Trash. You can restore them from the Trash. Continue?", risk: "high", categories: ["delete"], kind: "sensitive_action" }, ctl.signal).catch(() => undefined);
  await shot("panel-confirm", ["hud"]);
  ctl.abort();
  r.hud.show("ui2", "Show me how to change my wallpaper");
  const ctl2 = new AbortController();
  void r.hud.guide("Click “Wallpaper”", ctl2.signal, { canAuto: true, explain: "This section holds your desktop pictures." }).catch(() => undefined);
  await shot("panel-teach", ["hud"]);
  ctl2.abort();
  r.hud.finish("completed", "234 × 87 = 20,358");
  r.hud.setExpanded(true);
  r.hud.chats({
    list: [
      { id: "a", title: "Open Calculator and calculate 234 multiplied by 87", updatedAt: Date.now(), turns: 2, current: true },
      { id: "b", title: "Find the files in Downloads that are clearly unnecessary", updatedAt: Date.now() - 3600_000, turns: 1, current: false },
      { id: "c", title: "Open Chrome and search for Apple", updatedAt: Date.now() - 86_400_000, turns: 3, current: false },
    ],
    current: {
      id: "a",
      title: "Open Calculator and calculate 234 multiplied by 87",
      turns: [
        { instruction: "Open Calculator and calculate 234 multiplied by 87", status: "completed", answer: "234 × 87 = 20,358" },
        { instruction: "Do the same task again", status: "completed", answer: "234 × 87 = 20,358" },
      ],
    },
    expanded: true,
  });
  await shot("panel-chats", ["hud"]);
  r.hud.setExpanded(false);
  // Screenshots never change the user's own settings.
  await sleep(500);
  r.settings.update({ ui: savedUi });
  app.quit();
}
