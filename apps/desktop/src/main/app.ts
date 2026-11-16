import { app, BrowserWindow, dialog, ipcMain, Notification, nativeTheme, powerMonitor, shell, systemPreferences, type IpcMainInvokeEvent } from "electron";
import { writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import {
  AuditLog,
  BudgetTracker,
  DocRetriever,
  ModelRouter,
  NotificationRouter,
  Orchestrator,
  PLAN_COMPARISON,
  Planner,
  SkillMemory,
  TaskFailure,
  effectiveBudget,
  isAmendment,
  labelSimilarity,
  parseConfirmation,
  isEchoOf,
  isNoiseTranscript,
  type VoiceCommand,
  parseControl,
  percentiles,
  redactSecrets,
  type TaskOptions,
  type NotificationEvent,
  type ReflexSettings,
  type TaskResult,
  type TaskSnapshot,
  type TaskSource,
} from "@reflex/core";
import { DEMO_MODE, IS_DEV, PLATFORM, paths, type Paths } from "./env.js";
import { appendJsonl, FileAuditSink, FileCheckpointStore, FileSkillPersistence, FileSpendStore, SettingsStore } from "./store.js";
import { Secrets } from "./secrets.js";
import { LicenseManager } from "./license.js";
import { AccessibilityAdapter, type FrontApp } from "./platform/accessibility.js";
import { PracticeDesk } from "./dom/practice.js";
import { ExtensionBridge } from "./dom/extension-bridge.js";
import { DesktopActivity, DesktopExecutor, DesktopPerception, PRACTICE_SURFACE, SurfaceTracker } from "./runtime/surfaces.js";
import { ModelManager } from "./models/manager.js";
import { CLOUD_MODELS } from "./models/cloud.js";
import { TtsEngine } from "./voice/tts.js";
import { SpeechInput, type ListenMode, type VoiceEvent } from "./voice/stt.js";
import { OverlayController } from "./ui/overlay.js";
import { HudController } from "./ui/hud.js";
import { TaskbarController } from "./ui/taskbar.js";
import { PresenceTray, type PresenceState } from "./ui/tray.js";
import { FloatingPresence } from "./ui/presence-button.js";
import { createReflexWindow } from "./ui/window-defaults.js";
import { roleOf, type WindowRole } from "./ui/roles.js";
import { Shortcuts, prettyShortcut } from "./shortcuts.js";
import { DesktopDocFetcher } from "./docs-fetcher.js";
import { idleSnapshot, runCoreBenchmarks, type BenchResult } from "./bench.js";
import { startAutoUpdates } from "./updater.js";
import { DesktopFiles } from "./files.js";
import { ChatStore } from "./chats.js";
import { rememberAccessibilityTrusted, repairAccessibilityAfterUpdate } from "./platform/permission-repair.js";
import { collectDiagnostics, runLocalAiTest } from "./diagnostics.js";
import { LiveSync, type LiveSession } from "./live/sync.js";

type Handler = (payload: any, e: IpcMainInvokeEvent) => unknown;

/** Normalize a wake-phrase candidate ("Hey, Reflex!" / "hey reflects") for fuzzy matching. */
export function matchesWakePhrase(heard: string, phrase: string): boolean {
  const h = heard.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  const p = phrase.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
  if (!h || !p) return false;
  if (h.includes(p)) return true;
  const words = h.split(" ");
  const n = p.split(" ").length;
  for (let i = 0; i + n <= words.length; i++) if (labelSimilarity(words.slice(i, i + n).join(" "), p) >= 0.82) return true;
  return false;
}

export class ReflexApp {
  readonly p: Paths = paths();
  readonly settings = new SettingsStore(this.p.settings);
  readonly secrets = new Secrets(this.p.secrets);
  readonly license = new LicenseManager(this.secrets, () => process.env.REFLEX_PORTAL_URL || this.settings.get().account.portalUrl);
  readonly auditSink = new FileAuditSink(this.p.audit);
  readonly audit = new AuditLog(this.auditSink, this.auditSink.tail());
  readonly skills = new SkillMemory(new FileSkillPersistence(this.p.skills), Date.now, () => this.license.entitlements().maxSkills);
  readonly checkpoints = new FileCheckpointStore(this.p.checkpoints);
  readonly budget = new BudgetTracker(() => effectiveBudget(this.settings.get().budget, this.license.entitlements()), new FileSpendStore(this.p.spend));
  readonly ax = new AccessibilityAdapter();
  readonly practice = new PracticeDesk();
  readonly bridge = new ExtensionBridge(this.secrets);
  readonly tracker = new SurfaceTracker(this.ax, this.practice, this.bridge);
  readonly models = new ModelManager(this.p.models, () => this.settings.get(), () => this.license.entitlements(), this.secrets);
  readonly tts = new TtsEngine();
  readonly stt = new SpeechInput(() => this.sttModel());
  readonly overlay = new OverlayController(() => this.settings.get());
  readonly hud = new HudController();
  readonly taskbar = new TaskbarController();
  readonly shortcuts = new Shortcuts({ activate: () => void this.activate("shortcut"), stop: () => this.control("stop", "shortcut") });
  readonly notifications = new NotificationRouter(() => this.settings.get().notifications, () => this.license.entitlements());
  tray!: PresenceTray;
  readonly floating = new FloatingPresence((x, y) => this.settings.update({ presence: { x, y } }));
  orchestrator!: Orchestrator;
  live!: LiveSync;
  /** The production planner (ModelRouter → Qwen3 / cloud); also used by Diagnostics' AI test. */
  planner!: Planner;
  private settingsWin: BrowserWindow | null = null;
  private controlCenterWin: BrowserWindow | null = null;
  private onboardingWin: BrowserWindow | null = null;
  private activationLatencies: number[] = [];
  private stopLatencies: number[] = [];
  private lastFront?: FrontApp;
  private lastBench: BenchResult[] = [];
  private activateStartedAt = 0;
  /** Voice: "dictate" fills the task bar; "conversation" is hands-free back-and-forth (voice mode). */
  private voiceSession: { kind: "dictate" } | { kind: "conversation"; options: TaskOptions } | null = null;
  readonly chats = new ChatStore(join(this.p.data, "chats.json"), () => this.settings.get().ui.showHistory);
  /** Live panel size while the user drags its grip (persisted when they stop). */
  private panelLayout?: { width: number; height: number; expanded: boolean };
  private panelSaveTimer?: NodeJS.Timeout;
  private speakWatch?: NodeJS.Timeout;

  private speakOpts(): { voiceId: string | null; rate: number; volume: number } {
    const v = this.settings.get().voice;
    return { voiceId: v.voiceId, rate: v.rate, volume: v.volume };
  }

  private sttModel(): string {
    const m = this.settings.get().voice.sttModel;
    return m && m !== "auto" ? m : "onnx-community/whisper-base.en";
  }

  // ───────────────────────────── Startup ─────────────────────────────

  async start(): Promise<void> {
    this.auditSink.rotateIfNeeded(this.audit);
    this.audit.record("app.started", { version: app.getVersion(), platform: PLATFORM, plan: this.license.entitlements().plan });

    const router = new ModelRouter(
      () => this.models.pool(),
      () => {
        const s = this.settings.get();
        const ent = this.license.entitlements();
        return {
          cloudAllowed: ent.cloudReasoning && s.models.routing.allowCloud,
          canSpendCloud: (usd: number) => this.orchestrator.cloudRemaining() >= usd,
          fastMinConfidence: s.models.routing.fastMinConfidence,
          reasonMinConfidence: s.models.routing.reasonMinConfidence,
        };
      },
      (tier, usage) => this.orchestrator.recordModelUsage(tier, usage.costUsd),
    );

    this.notifications.register({ channel: "hud", available: true, deliver: () => undefined });
    this.notifications.register({
      channel: "desktop",
      available: Notification.isSupported(),
      deliver: (n) => {
        const notif = new Notification({ title: n.title, body: n.body, silent: !(this.settings.get().notifications.sound && this.license.entitlements().notificationSounds) });
        notif.on("click", () => this.hud.status(n.body));
        notif.show();
      },
    });
    // Reflex Live channels exist in the contract but are not shipped in v1 (post-MVP).
    this.notifications.register({ channel: "mobile", available: false, deliver: () => undefined });
    this.notifications.register({ channel: "web", available: false, deliver: () => undefined });

    this.orchestrator = new Orchestrator({
      perception: new DesktopPerception(this.tracker, this.ax, this.practice, this.bridge),
      executor: new DesktopExecutor(this.tracker, this.ax, this.practice, this.bridge),
      cursor: this.overlay,
      hud: this.hud,
      voice: {
        say: (text) => {
          this.lastSpoken = text;
          // Remembered briefly so the microphone never takes Reflex's own voice for a request.
          this.spoken.push({ text, until: Date.now() + Math.min(15_000, text.length * 80) + 3_000 });
          this.tts.speak(text, this.speakOpts());
        },
        cancel: () => this.tts.cancel(),
      },
      notifications: this.notifications,
      userActivity: new DesktopActivity(this.tracker, this.ax, this.practice, this.bridge),
      checkpoints: this.checkpoints,
      skills: this.skills,
      audit: this.audit,
      planner: (this.planner = new Planner(router)),
      docs: new DocRetriever(new DesktopDocFetcher(this.practice)),
      files: new DesktopFiles(),
      budget: this.budget,
      settings: () => this.settings.get(),
      entitlements: () => this.license.entitlements(),
      grantAppPermission: (key) => {
        const apps = { ...this.settings.get().permissions.apps, [key]: "allow" as const };
        this.settings.update({ permissions: { apps } });
        this.audit.record("permission.granted", { app: key, by: "user" });
      },
      onMetrics: (taskId, m) => appendJsonl(this.p.metrics, { taskId, ...m, at: new Date().toISOString() }),
      voiceControl: (cmd) => this.voiceControl(cmd),
    });
    this.orchestrator.events.on("snapshot", (s) => this.onSnapshot(s));
    this.orchestrator.events.on("result", (r) => this.onResult(r));

    this.live = new LiveSync(this.secrets, join(this.p.data, "live-queue.json"), {
      submitPrompt: (prompt, mode, think) => this.submitTask(prompt, "text", { mode, think }),
      control: async (command) => {
        if (command === "resume") await this.resumeTask();
        else this.control(command, "remote");
      },
      answerApproval: (requestId, answer) => this.hud.currentConfirmation?.id === requestId && this.hud.reply(requestId, answer),
      snapshot: () => this.orchestrator.snapshot,
    });
    this.live.onStatus = (status) => {
      this.controlCenterWin?.webContents.send("live:status", status);
    };
    this.hud.onConfirmation = (request) => void this.live.syncApproval(request);
    this.hud.onConfirmationAnswer = (request, answer) => void this.live.syncApprovalAnswer(request.id, answer);
    this.audit.onRecord((entry) => void this.live.syncAudit(entry));

    this.overlay.init();
    await this.practice.start();
    await this.bridge.start();
    this.tray = new PresenceTray(
      {
        dashboard: () => this.openControlCenter(),
        ask: () => void this.activate("presence_button"),
        stop: () => this.control("stop", "tray"),
        pause: () => this.control("pause", "tray"),
        resume: () => void this.resumeTask(),
        practice: () => void this.openPractice(),
        settings: (tab) => this.openSettings(tab),
        quit: () => app.quit(),
      },
      () => this.shortcuts.state.activate ?? "",
    );
    this.applyShortcuts();
    if (this.settings.get().presence.floatingButton) this.floating.show(this.settings.get().presence);
    this.stt.onEvent = (e) => this.onVoice(e);
    this.models.onChange = () => this.broadcast("models:status", this.models.status());
    this.license.onChange = () => this.broadcastState();
    this.settings.onChange((s, prev) => this.onSettingsChanged(s, prev));
    this.hud.onPromptChange = () => this.onSnapshot(this.orchestrator.snapshot);
    // Replies appear in the panel at the top right of the display the user is on; its size is theirs to choose.
    this.hud.display = () => this.taskbar.currentDisplay;
    this.hud.layout = () => this.panelLayout ?? this.settings.get().ui.panel;
    this.hud.onUserResize = (size) => {
      const cur = this.hud.layout();
      this.panelLayout = {
        width: Math.max(320, Math.min(900, size.width ?? cur.width)),
        height: Math.max(200, Math.min(1400, size.height ?? cur.height)),
        expanded: size.expanded ?? cur.expanded,
      };
      clearTimeout(this.panelSaveTimer);
      this.panelSaveTimer = setTimeout(() => this.settings.update({ ui: { panel: this.panelLayout } }), 400);
      if (size.expanded !== undefined) this.pushChats();
    };
    // Continue the last conversation if it's recent; otherwise start fresh.
    const last = this.chats.current();
    if (last && Date.now() - last.updatedAt < 12 * 3600_000) this.orchestrator.session.load(ChatStore.toTurns(last));
    else this.chats.startNew();
    this.taskbar.onPlaced = () => this.hud.place();
    this.taskbar.onHidden = (submitted) => {
      if (!submitted && this.voiceSession?.kind === "dictate") {
        this.voiceSession = null;
        void this.stt.setMode(this.idleListenMode());
      }
      if (this.lastFront) void this.ax.restoreFocus(this.lastFront);
    };
    this.registerIpc();
    powerMonitor.on("suspend", () => void this.live.markSleeping(true));
    powerMonitor.on("resume", () => void this.live.markSleeping(false));
    powerMonitor.on("lock-screen", () => void this.live.markSleeping(true));
    powerMonitor.on("unlock-screen", () => void this.live.markSleeping(false));
    void this.live.start();
    void this.taskbar.prewarm();
    if (!IS_DEV) app.setLoginItemSettings({ openAtLogin: this.settings.get().launchAtLogin });
    void this.license.refresh();
    setInterval(() => void this.license.refresh(), 24 * 3600_000).unref();
    void this.stt.setMode(this.idleListenMode());
    startAutoUpdates((msg) => this.notifyEvent("completed", "Update ready", msg));
    // After an update of an unsigned build, re-ask for Accessibility with one switch to turn on.
    if (PLATFORM === "macos" && app.isPackaged && !DEMO_MODE) {
      this.ax.onTrusted = () => rememberAccessibilityTrusted(app.getPath("userData"));
      void repairAccessibilityAfterUpdate({
        userData: app.getPath("userData"),
        bundleId: "com.waspid.reflex",
        trusted: () => this.ax.trusted(false),
        prompt: () => this.ax.trusted(true),
      }).then((r) => r === "reprompted" && this.audit.record("permissions.reprompted", { kind: "accessibility" }));
    }

    // Keep the local models loaded so the first request is answered at once (both when RAM allows).
    setTimeout(() => this.models.warm(totalmem() >= 12 * 1024 ** 3 ? "all" : "fast"), 1500);

    if (DEMO_MODE) return;
    if (!this.settings.get().onboarding.completed) this.openOnboarding();
    else this.openControlCenter();
  }

  private applyShortcuts(): void {
    const st = this.shortcuts.apply(this.settings.get().shortcuts);
    if (st.activate && st.activate !== this.settings.get().shortcuts.activate) {
      this.hud.notice(`${prettyShortcut(this.settings.get().shortcuts.activate)} is used by another app, so Reflex is using ${prettyShortcut(st.activate)}.`, "warn");
    }
    this.broadcastState();
  }

  private idleListenMode(): ListenMode {
    const s = this.settings.get().voice;
    const ent = this.license.entitlements();
    return ent.voiceInput && ent.wakePhrase && s.inputEnabled && s.wakePhrase.enabled ? "wake" : "off";
  }

  // ───────────────────────────── Activation & tasks ─────────────────────────────

  /** Shortcut / presence button / wake phrase → task bar, already focused (and listening on Pro). */
  async activate(source: TaskSource): Promise<void> {
    if (this.taskbar.visible && !this.taskbar.pinned) {
      this.taskbar.hide(false);
      return;
    }
    this.activateStartedAt = performance.now();
    const surface = await this.tracker.capture();
    this.lastFront = this.tracker.lastFront;
    this.models.warm();
    const s = this.settings.get();
    const ent = this.license.entitlements();
    const voiceAvailable = ent.voiceInput && s.voice.inputEnabled;
    // The wake phrase opens straight into a voice conversation; the shortcut opens for typing.
    const conversation = voiceAvailable && source === "voice";
    const listen = voiceAvailable && !conversation && s.voice.listenOnActivate;
    await this.taskbar.open({
      listening: listen,
      voiceAvailable,
      surface: surface && surface.app.name !== "Desktop" ? surface.app.name : null,
      busy: this.orchestrator.busy,
      shortcut: prettyShortcut(this.shortcuts.state.activate),
      suggestions: this.suggestions(""),
      onboarding: !s.onboarding.completed,
      mode: s.ui.taskMode,
      think: s.ui.think,
      voiceMode: this.voiceSession?.kind === "conversation" || conversation,
    });
    if (conversation) await this.startConversation({ mode: s.ui.taskMode, think: s.ui.think });
    else if (listen) {
      this.voiceSession = { kind: "dictate" };
      void this.stt.setMode("command");
    }
  }

  /** Suggestions come only from the user's own learned skills and recent requests. */
  private suggestions(text: string): { text: string; kind: "skill" | "recent" | "hint" }[] {
    const out: { text: string; kind: "skill" | "recent" | "hint" }[] = [];
    const q = text.trim();
    if (!q) return out;
    const skills = this.skills.list().filter((s) => s.enabled);
    const scored = skills.map((s) => ({ s, score: labelSimilarity(q, s.intent.examples.at(-1) ?? s.intent.label) })).filter((x) => x.score > 0.35).sort((a, b) => b.score - a.score);
    for (const { s } of scored.slice(0, 3)) out.push({ text: (s.intent.examples.at(-1) ?? s.intent.label).replace(/\{\{(\w+)\}\}/g, "…"), kind: "skill" });
    const seen = new Set(out.map((o) => o.text.toLowerCase()));
    for (const t of this.orchestrator.session.list().reverse()) {
      if (out.length >= 5) break;
      if (seen.has(t.goal.toLowerCase()) || labelSimilarity(q, t.goal) < 0.35) continue;
      seen.add(t.goal.toLowerCase());
      out.push({ text: t.goal, kind: "recent" });
    }
    return out.slice(0, 5);
  }

  private taskOptions(p?: Partial<TaskOptions>): TaskOptions {
    const ui = this.settings.get().ui;
    return { mode: p?.mode === "teach" || p?.mode === "fast" ? p.mode : ui.taskMode, think: typeof p?.think === "boolean" ? p.think : ui.think };
  }

  async submitTask(text: string, source: TaskSource, options?: Partial<TaskOptions>): Promise<void> {
    const control = parseControl(text);
    if (control === "stop" || control === "pause") {
      this.control(control, source);
      return;
    }
    if (control === "resume") {
      await this.resumeTask();
      return;
    }
    const spoken = text.trim().replace(/^(actually|wait|no|oh)[,\s]+/i, "");
    // "No, don't submit it" while Reflex is asking: that's the answer to the confirmation.
    if (this.hud.currentConfirmation && parseConfirmation(spoken.replace(/^(please\s+)/i, "")) === "deny") {
      this.hud.answerCurrentConfirmation("deny");
      return;
    }
    if (this.hud.currentConfirmation && parseConfirmation(text) === "allow") {
      this.hud.answerCurrentConfirmation("allow");
      return;
    }
    if (this.orchestrator.busy) {
      // "Actually, don't send it": a constraint for the running task, applied before its next action.
      if (isAmendment(text) && this.orchestrator.amend(text)) return;
      // Reflex asked something: what you say or type next is the answer (a new request replaces the question).
      if (this.hud.answerCurrentAsk(text)) return;
      if (!this.orchestrator.waitingForUser) {
        this.hud.notice("I'm still working on the current task. Say “stop” first, or wait until it's done.", "warn");
        return;
      }
      // A new request while Reflex waits on a confirmation: drop the old task and do the new one.
      this.control("stop", source);
      for (let i = 0; i < 80 && this.orchestrator.busy; i++) await new Promise((r) => setTimeout(r, 25));
      if (this.orchestrator.busy) return;
    }
    // Work in the app the user is in *now* (voice and scripted tasks don't go through the shortcut).
    if (!this.taskbar.visible) {
      await this.tracker.capture();
      this.lastFront = this.tracker.lastFront;
    }
    await this.runTask(() => this.orchestrator.start(text, source, this.taskOptions(options)));
  }

  async resumeTask(): Promise<void> {
    await this.runTask(() => this.orchestrator.resume());
  }

  private async runTask(fn: () => Promise<TaskResult>): Promise<void> {
    const ent = this.license.entitlements();
    const v = this.settings.get().voice;
    void this.ax.watchClicks(true);
    // While working, listen only for "stop", "pause", "yes" and "no".
    if (ent.voiceInput && v.inputEnabled && v.watchDuringTasks) void this.stt.setMode("watch");
    if (this.voiceSession?.kind === "conversation") this.voicePhase("thinking");
    try {
      await fn();
    } catch (err) {
      if (err instanceof TaskFailure) {
        this.hud.show("-", "");
        this.hud.finish(err.status, err.message);
      } else {
        console.error("[reflex] task error", err);
        this.hud.show("-", "");
        this.hud.finish("failed", `Something went wrong: ${(err as Error).message}`);
      }
    } finally {
      void this.ax.watchClicks(false);
      if (this.voiceSession?.kind === "conversation") this.relistenAfterSpeech();
      else void this.stt.setMode(this.idleListenMode());
    }
  }

  // ───────────────────────────── Voice conversation (voice mode) ─────────────────────────────

  private voicePhase(phase: "listening" | "thinking" | "speaking" | "idle", text?: string): void {
    this.taskbar.send("voice:phase", { phase, ...(text ? { text } : {}) });
    if (phase === "idle") this.overlay.aura(false);
    else this.overlay.aura(true, phase);
    if (phase === "listening") this.overlay.setState("listening");
  }

  async startConversation(options: TaskOptions): Promise<{ ok: boolean; reason?: string }> {
    if (!(await this.stt.microphoneAllowed(true))) {
      return { ok: false, reason: "Microphone access is off for Reflex. Turn it on in System Settings → Privacy & Security → Microphone." };
    }
    this.voiceSession = { kind: "conversation", options };
    this.taskbar.pinned = true;
    this.voicePhase("listening");
    await this.stt.setMode("command");
    this.audit.record("voice.conversation", { on: true });
    return { ok: true };
  }

  endConversation(): void {
    if (this.voiceSession?.kind !== "conversation") return;
    this.voiceSession = null;
    this.taskbar.pinned = false;
    clearTimeout(this.speakWatch);
    this.voicePhase("idle");
    if (!this.orchestrator.busy) this.overlay.setState("idle");
    this.taskbar.send("voice:conversation-state", { on: false });
    void this.stt.setMode(this.idleListenMode());
    this.audit.record("voice.conversation", { on: false });
  }

  /** After Reflex answers out loud, listen for the next request (never while it's still speaking). */
  private relistenAfterSpeech(): void {
    clearTimeout(this.speakWatch);
    let spoke = false;
    const tick = () => {
      if (this.voiceSession?.kind !== "conversation") return;
      if (this.tts.speaking) {
        spoke = true;
        this.voicePhase("speaking");
        this.speakWatch = setTimeout(tick, 150);
        return;
      }
      // Let the room go quiet after Reflex's own voice before listening again.
      if (spoke) {
        spoke = false;
        this.speakWatch = setTimeout(tick, 450);
        return;
      }
      this.voicePhase("listening");
      void this.stt.setMode("command");
    };
    this.speakWatch = setTimeout(tick, 200);
  }

  /**
   * "Speak faster", "louder", "mute your voice", "open voice settings": the user's own request (Level 0).
   * Changes only voice preferences — the same ones as Settings → Voice — and takes effect immediately.
   */
  private voiceControl(cmd: VoiceCommand): { reply: string; speak: boolean } {
    const v = this.settings.get().voice;
    const clamp = (x: number, lo: number, hi: number) => Math.round(Math.min(hi, Math.max(lo, x)) * 100) / 100;
    switch (cmd.kind) {
      case "settings":
        this.openSettings(cmd.tab);
        return { reply: cmd.tab === "voice" ? "Here are my voice settings — pick a voice, speed and volume." : "Here are my settings.", speak: false };
      case "rate": {
        const rate = clamp(v.rate + cmd.delta, 0.5, 2);
        this.settings.update({ voice: { rate } });
        if (rate === v.rate) return { reply: `That's already my ${cmd.delta > 0 ? "fastest" : "slowest"} speed.`, speak: true };
        return { reply: `Okay — speaking ${cmd.delta > 0 ? "faster" : "slower"} (${rate.toFixed(2)}×).`, speak: true };
      }
      case "rate_reset":
        this.settings.update({ voice: { rate: 1 } });
        return { reply: "Okay — back to normal speed.", speak: true };
      case "volume": {
        const volume = clamp(v.volume + cmd.delta, 0.1, 1);
        this.settings.update({ voice: { volume } });
        return { reply: `Volume ${Math.round(volume * 100)}%.`, speak: true };
      }
      case "enabled":
        this.settings.update({ voice: { enabled: cmd.on } });
        return cmd.on
          ? { reply: "My voice is back on.", speak: true }
          : { reply: "Voice off — I'll show everything here instead. Say or type “turn your voice back on” to hear me again.", speak: false };
    }
  }

  /** Level 0 control: deterministic, preempts everything. */
  control(cmd: "stop" | "pause", source: string): void {
    this.tts.cancel();
    const r = this.orchestrator.stop(cmd === "pause" ? "paused" : "stopped", source);
    if (r) this.stopLatencies.push(r.latencyMs);
    // The emergency shortcut also ends a voice conversation; a spoken "stop" keeps listening.
    if (source === "shortcut" || source === "tray") this.endConversation();
    if (this.taskbar.visible && !this.taskbar.pinned) this.taskbar.hide(false);
  }

  private onSnapshot(s: TaskSnapshot | null): void {
    let state: PresenceState = "idle";
    if (s) {
      if (s.status === "running") state = "working";
      else if (s.status === "waiting_confirmation" || s.status === "waiting_user" || s.status === "blocked") state = "waiting";
      else if (s.status === "paused" || s.status === "stopped") state = "paused";
    }
    this.tray?.setState(state);
    this.floating.setState(state);
    this.broadcast("state", { snapshot: s });
    if (s && this.live) void this.live.syncSnapshot({ ...s, instruction: redactSecrets(s.instruction), ...(s.step ? { step: redactSecrets(s.step) } : {}) });
  }

  /** Send the chat list and the current conversation to the reply panel. */
  pushChats(): void {
    const cur = this.chats.current();
    this.hud.chats({
      list: this.chats.list(),
      current: cur ? { id: cur.id, title: cur.title, turns: cur.turns.map((t) => ({ instruction: t.instruction, status: t.status, answer: t.answer, reason: t.reason })) } : null,
      expanded: this.hud.layout().expanded,
    });
  }

  newChat(): void {
    this.chats.startNew();
    this.orchestrator.session.clear();
    this.audit.record("chat.new", {});
    this.pushChats();
  }

  private onResult(r: TaskResult): void {
    const turn = this.orchestrator.session.last();
    if (turn && turn.taskId === r.taskId) this.chats.append(turn);
    this.pushChats();
    appendJsonl(join(this.p.logs, "results.jsonl"), { taskId: r.taskId, status: r.status, answer: r.answer ? redactSecrets(r.answer) : null, reason: r.reason ? redactSecrets(r.reason) : null, skillSaved: r.skillSaved ?? null, usedSkill: r.metrics.usedSkillId ?? null, actions: r.metrics.actions, levels: r.metrics.levels, ms: (r.metrics.finishedAt ?? Date.now()) - r.metrics.startedAt, at: new Date().toISOString() });
    if (r.status === "completed" || r.status === "failed") {
      setTimeout(() => {
        if (!this.orchestrator.busy) this.overlay.setState("idle");
      }, r.status === "completed" ? 2400 : 4000);
    }
    this.broadcast("task:result", { status: r.status, answer: r.answer, reason: r.reason, skillSaved: r.skillSaved });
    if (this.live) void this.live.syncResult({ ...r, ...(r.answer ? { answer: redactSecrets(r.answer) } : {}), ...(r.reason ? { reason: redactSecrets(r.reason) } : {}) });
  }

  // ───────────────────────────── Voice ─────────────────────────────

  private lastSpoken = "";
  private spoken: { text: string; until: number }[] = [];

  /** Reflex's own speech coming back through the microphone (speakers → mic). */
  private isEcho(text: string): boolean {
    const now = Date.now();
    this.spoken = this.spoken.filter((s) => s.until > now);
    return this.spoken.some((s) => isEchoOf(text, s.text));
  }

  private onVoice(e: VoiceEvent): void {
    if (e.type === "level") {
      this.taskbar.send("voice:level", { level: e.level });
      if (this.voiceSession?.kind === "conversation") this.overlay.aura(true, "listening", e.level);
      return;
    }
    if (e.type === "loading" || e.type === "state" || e.type === "error") {
      this.taskbar.send("voice:state", e);
      if (e.type === "error") this.hud.notice(e.detail ?? "Voice input problem.", "warn");
      return;
    }
    if (e.type === "speech-start") {
      if (e.mode === "command") this.tts.cancel();
      return;
    }
    if (e.type !== "final" || !e.text) return;
    const text = e.text.trim();
    this.audit.record("voice.heard", { mode: e.mode, chars: text.length });
    // Its own voice, or what the recognizer makes of silence ("you", "Thanks for watching!"), is never a request.
    if (this.isEcho(text) || isNoiseTranscript(text)) {
      this.audit.record("voice.ignored", { mode: e.mode, why: isNoiseTranscript(text) ? "noise" : "echo" });
      if (e.mode === "command" && this.voiceSession?.kind === "conversation") this.relistenAfterSpeech();
      return;
    }
    if (e.mode === "command") {
      this.taskbar.send("voice:transcript", { text, final: true });
      const session = this.voiceSession;
      if (session?.kind === "conversation") {
        if (/^(?:stop listening|goodbye|bye|bye bye|exit voice mode|that'?s all|thanks,? that'?s all|end conversation)[.!]?$/i.test(text)) {
          this.endConversation();
          return;
        }
        if (text.length > 1) void this.submitTask(text, "voice", session.options);
        else this.relistenAfterSpeech();
        return;
      }
      // Dictation fills the task bar; the user sends it.
      this.voiceSession = null;
      return;
    }
    if (e.mode === "watch") {
      const control = parseControl(text);
      if (control === "stop" || control === "pause") return this.control(control, "voice");
      if (isAmendment(text) && this.orchestrator.amend(text)) return;
      if (control === "resume" && !this.orchestrator.busy) return void this.resumeTask();
      const answer = parseConfirmation(text);
      if (answer && this.hud.answerCurrentConfirmation(answer)) return;
      // Reflex asked a question out loud: the spoken reply answers it.
      if (this.orchestrator.waitingForUser && this.hud.answerCurrentAsk(text)) return;
      // The user talking over Reflex cuts speech off (ignore Reflex hearing itself).
      if (this.tts.speaking && labelSimilarity(text, this.lastSpoken) < 0.5) this.tts.cancel();
      return;
    }
    if (e.mode === "wake" && matchesWakePhrase(text, this.settings.get().voice.wakePhrase.phrase)) {
      void this.activate("voice");
    }
  }

  // ───────────────────────────── Windows ─────────────────────────────

  openControlCenter(): void {
    if (this.controlCenterWin && !this.controlCenterWin.isDestroyed()) {
      this.controlCenterWin.show();
      this.controlCenterWin.focus();
      return;
    }
    this.controlCenterWin = createReflexWindow("control-center", {
      width: 1280,
      height: 820,
      minWidth: 860,
      minHeight: 600,
      title: "Reflex Control Center",
      backgroundColor: "#07111b",
      ...(PLATFORM === "macos" ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 18, y: 18 } } : { autoHideMenuBar: true }),
    });
    this.controlCenterWin.once("ready-to-show", () => this.controlCenterWin?.show());
    this.controlCenterWin.on("closed", () => (this.controlCenterWin = null));
  }

  openSettings(tab?: string): void {
    if (this.settingsWin && !this.settingsWin.isDestroyed()) {
      this.settingsWin.show();
      this.settingsWin.focus();
      if (tab) this.settingsWin.webContents.send("settings:tab", tab);
      return;
    }
    this.settingsWin = createReflexWindow("settings", {
      width: 1000,
      height: 720,
      minWidth: 820,
      minHeight: 560,
      title: "Reflex Settings",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#15161a" : "#f7f7fa",
      ...(PLATFORM === "macos" ? { titleBarStyle: "hiddenInset" as const } : { autoHideMenuBar: true }),
    });
    this.settingsWin.once("ready-to-show", () => {
      this.settingsWin?.show();
      if (tab) this.settingsWin?.webContents.send("settings:tab", tab);
    });
    this.settingsWin.on("closed", () => (this.settingsWin = null));
  }

  openOnboarding(): void {
    if (this.onboardingWin && !this.onboardingWin.isDestroyed()) {
      this.onboardingWin.show();
      return;
    }
    this.onboardingWin = createReflexWindow("onboarding", {
      width: 820,
      height: 640,
      resizable: false,
      title: "Welcome to Reflex",
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#15161a" : "#f7f7fa",
      ...(PLATFORM === "macos" ? { titleBarStyle: "hiddenInset" as const } : { autoHideMenuBar: true }),
    });
    this.onboardingWin.once("ready-to-show", () => this.onboardingWin?.show());
    this.onboardingWin.on("closed", () => (this.onboardingWin = null));
  }

  async openPractice(): Promise<void> {
    await this.practice.open();
    this.tracker.set(PRACTICE_SURFACE);
  }

  private broadcast(channel: string, payload: unknown): void {
    for (const w of [this.settingsWin, this.onboardingWin, this.controlCenterWin]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
  }

  private broadcastState(): void {
    this.broadcast("app:state", this.publicState());
  }

  private onSettingsChanged(s: ReflexSettings, prev: ReflexSettings): void {
    if (JSON.stringify(s.shortcuts) !== JSON.stringify(prev.shortcuts)) this.applyShortcuts();
    if (JSON.stringify(s.cursor) !== JSON.stringify(prev.cursor)) this.overlay.refreshConfig();
    if (JSON.stringify(s.models) !== JSON.stringify(prev.models)) this.models.rebuild();
    if (s.launchAtLogin !== prev.launchAtLogin && !IS_DEV) app.setLoginItemSettings({ openAtLogin: s.launchAtLogin });
    if (s.presence.floatingButton !== prev.presence.floatingButton) {
      if (s.presence.floatingButton) this.floating.show(s.presence);
      else this.floating.hide();
    }
    if (!this.orchestrator.busy) void this.stt.setMode(this.idleListenMode());
    this.broadcast("settings:changed", s);
  }

  // ───────────────────────────── State for renderers ─────────────────────────────

  publicState(): Record<string, unknown> {
    const ent = this.license.entitlements();
    return {
      version: app.getVersion(),
      platform: PLATFORM,
      dev: IS_DEV,
      account: this.license.state(),
      entitlements: { ...ent, maxSkills: Number.isFinite(ent.maxSkills) ? ent.maxSkills : null },
      planComparison: PLAN_COMPARISON,
      shortcuts: { ...this.shortcuts.state, activateLabel: prettyShortcut(this.shortcuts.state.activate), stopLabel: prettyShortcut(this.shortcuts.state.stop) },
      snapshot: this.orchestrator?.snapshot ?? null,
      extension: { port: this.bridge.port, connected: this.bridge.connected },
      practiceOpen: this.practice.isOpen,
      budget: effectiveBudget(this.settings.get().budget, ent),
      cloudModels: CLOUD_MODELS,
    };
  }

  private async permissionsStatus(): Promise<Record<string, unknown>> {
    const ax = await this.ax.available();
    const trusted = PLATFORM === "macos" ? await this.ax.trusted(false) : ax.ok;
    if (trusted && PLATFORM === "macos" && app.isPackaged) rememberAccessibilityTrusted(app.getPath("userData"));
    return {
      platform: PLATFORM,
      accessibility: trusted,
      accessibilityDetail: ax.ok ? "" : ax.detail,
      screen: PLATFORM === "macos" ? systemPreferences.getMediaAccessStatus("screen") : "granted",
      microphone: PLATFORM === "macos" ? systemPreferences.getMediaAccessStatus("microphone") : "granted",
      tts: await this.tts.available(),
      actMode: this.settings.get().permissions.mode,
    };
  }

  // ───────────────────────────── IPC ─────────────────────────────

  private registerIpc(): void {
    const handle = (channel: string, roles: WindowRole[], fn: Handler) =>
      ipcMain.handle(channel, async (e, payload) => {
        const role = roleOf(e.sender);
        if (!role || !roles.includes(role)) throw new Error(`forbidden: ${channel}`);
        return fn(payload, e);
      });
    const ui: WindowRole[] = ["settings", "onboarding"];
    const all: WindowRole[] = ["settings", "onboarding", "hud", "taskbar", "overlay", "voice", "presence", "control-center"];

    handle("app:state", all, () => this.publicState());
    handle("settings:get", [...ui, "taskbar", "hud", "presence"], () => this.settings.get());
    handle("presence:click", ["presence"], () => {
      void this.activate("presence_button");
      return true;
    });
    // Settings (including permissions) change only through Reflex's own settings UI — never from the agent.
    handle("settings:set", ui, (patch) => {
      const next = this.settings.update(patch);
      this.audit.record("settings.changed", { keys: Object.keys(patch ?? {}) });
      return next;
    });

    // Reflex Live session secrets are accepted only from the sandboxed control center and
    // persisted through OS keychain-backed storage in the main process.
    handle("live:set-session", ["control-center"], (session: LiveSession) => this.live.setSession(session));
    handle("live:sign-out", ["control-center"], async () => {
      await this.live.signOut();
      return true;
    });
    handle("live:status", ["control-center"], () => this.live.status());
    handle("live:set-screen-sharing", ["control-center"], (p: { enabled: boolean }) => this.live.setScreenSharing(!!p?.enabled));

    // Task bar
    handle("task:start", ["taskbar", "control-center", ...ui], async (p: { text: string; mode?: string; think?: boolean }) => {
      const text = String(p?.text ?? "").slice(0, 4000);
      if (!this.taskbar.pinned) this.taskbar.hide(true);
      void this.submitTask(text, "text", { ...(p?.mode === "teach" || p?.mode === "fast" ? { mode: p.mode } : {}), ...(typeof p?.think === "boolean" ? { think: p.think } : {}) });
      return true;
    });
    handle("taskbar:set-ui", ["taskbar"], (p: { taskMode?: string; think?: boolean }) => {
      const patch: Record<string, unknown> = {};
      if (p?.taskMode === "fast" || p?.taskMode === "teach") patch.taskMode = p.taskMode;
      if (typeof p?.think === "boolean") patch.think = p.think;
      this.settings.update({ ui: patch });
      return true;
    });
    handle("taskbar:attach", ["taskbar"], async () => {
      this.taskbar.pinned = true;
      try {
        const r = await dialog.showOpenDialog({ title: "Add a file or folder for Reflex", properties: ["openFile", "openDirectory"] });
        return r.canceled ? null : (r.filePaths[0] ?? null);
      } finally {
        this.taskbar.pinned = this.voiceSession?.kind === "conversation";
      }
    });
    handle("voice:conversation", ["taskbar"], async (p: { on: boolean; mode?: string; think?: boolean }) => {
      const ent = this.license.entitlements();
      if (!ent.voiceInput || !this.settings.get().voice.inputEnabled) return { ok: false, reason: "Voice input is turned off in Settings → Voice." };
      if (!p?.on) {
        this.endConversation();
        return { ok: true };
      }
      return this.startConversation(this.taskOptions({ ...(p.mode === "teach" || p.mode === "fast" ? { mode: p.mode } : {}), ...(typeof p.think === "boolean" ? { think: p.think } : {}) }));
    });
    handle("task:control", ["taskbar", "hud", "control-center", ...ui], (p: { cmd: string }) => {
      if (p.cmd === "stop" || p.cmd === "pause") this.control(p.cmd, "button");
      else if (p.cmd === "resume") void this.resumeTask();
      return true;
    });
    handle("task:suggest", ["taskbar"], (p: { text: string }) => this.suggestions(String(p?.text ?? "")));
    handle("taskbar:hide", ["taskbar"], () => {
      this.taskbar.hide(false);
      return true;
    });
    handle("taskbar:ready", ["taskbar"], () => {
      if (this.activateStartedAt) {
        this.activationLatencies.push(performance.now() - this.activateStartedAt);
        this.activateStartedAt = 0;
      }
      return true;
    });
    handle("taskbar:resize", ["taskbar"], (p: { height: number; width?: number }) => this.taskbar.resize(Number(p?.height) || 92, Number(p?.width) || undefined));
    handle("voice:listen", ["taskbar"], async (p: { on: boolean }) => {
      const ent = this.license.entitlements();
      if (!ent.voiceInput || !this.settings.get().voice.inputEnabled) return { ok: false, reason: "Voice input is turned off in Settings → Voice." };
      if (p?.on && !(await this.stt.microphoneAllowed(true))) return { ok: false, reason: "Microphone access is off for Reflex. Turn it on in System Settings → Privacy & Security → Microphone." };
      this.voiceSession = p?.on ? { kind: "dictate" } : null;
      await this.stt.setMode(p?.on ? "command" : this.idleListenMode());
      return { ok: true };
    });

    // HUD
    handle("hud:reply", ["hud"], (p: { id: string; value: unknown }) => this.hud.reply(String(p?.id), p?.value));
    handle("hud:resize", ["hud"], (p: { height: number }) => this.hud.resize(Number(p?.height) || 120));
    handle("hud:hide", ["hud"], () => this.hud.hide());
    handle("panel:resize", ["hud"], (p: { width?: number; height?: number }) => {
      this.hud.userResize({ ...(Number(p?.width) ? { width: Number(p.width) } : {}), ...(Number(p?.height) ? { height: Number(p.height) } : {}) });
      return true;
    });
    handle("panel:expand", ["hud"], (p: { expanded: boolean }) => {
      this.hud.setExpanded(!!p?.expanded);
      return true;
    });
    handle("chats:new", ["hud", "taskbar"], () => {
      this.newChat();
      return true;
    });
    handle("chats:open", ["hud"], (p: { id: string }) => {
      const chat = this.chats.open(String(p?.id ?? ""));
      if (chat) {
        this.orchestrator.session.load(ChatStore.toTurns(chat));
        this.audit.record("chat.opened", { turns: chat.turns.length });
      }
      this.pushChats();
      return !!chat;
    });
    handle("chats:delete", ["hud"], (p: { id: string }) => {
      const wasCurrent = this.chats.current()?.id === p?.id;
      const ok = this.chats.delete(String(p?.id ?? ""));
      if (ok && wasCurrent) this.orchestrator.session.clear();
      this.pushChats();
      return ok;
    });
    handle("chats:show", ["taskbar"], async () => {
      this.taskbar.hide(false);
      await this.hud.open("chats");
      this.pushChats();
      return true;
    });

    // Common navigation
    handle("app:open-settings", ["taskbar", "hud", "onboarding", "control-center"], (p: { tab?: string }) => {
      this.taskbar.hide(false);
      this.openSettings(p?.tab);
      return true;
    });
    handle("app:open-practice", ["taskbar", ...ui], async () => {
      this.taskbar.hide(false);
      await this.openPractice();
      return true;
    });
    handle("app:open-external", ui, (p: { url: string }) => {
      const url = String(p?.url ?? "");
      if (/^https:\/\//.test(url) || /^x-apple\.systempreferences:/.test(url)) void shell.openExternal(url);
      return true;
    });
    handle("app:quit", ui, () => app.quit());

    // Skills panel (§21: view, rename, disable, delete)
    handle("skills:list", ui, () => this.skills.list());
    handle("skills:rename", ui, (p: { id: string; name: string }) => this.skills.rename(String(p.id), String(p.name)));
    handle("skills:enable", ui, (p: { id: string; enabled: boolean }) => this.skills.setEnabled(String(p.id), !!p.enabled));
    handle("skills:delete", ui, (p: { id: string }) => {
      const ok = this.skills.delete(String(p.id));
      if (ok) this.audit.record("skill.deleted", { id: p.id, by: "user" });
      return ok;
    });

    // Models
    handle("models:status", ui, async () => ({ ...this.models.status(), runtime: await this.models.runtimeInfo() }));
    handle("models:download", ui, (p: { slot: "fast" | "reason" }) => {
      void this.models.download(p.slot === "reason" ? "reason" : "fast");
      return true;
    });
    handle("models:cancel", ui, (p: { slot: "fast" | "reason" }) => this.models.cancelDownload(p.slot === "reason" ? "reason" : "fast"));
    handle("models:delete", ui, async (p: { slot: "fast" | "reason" }) => this.models.remove(p.slot === "reason" ? "reason" : "fast"));
    handle("diagnostics:status", ui, async () => collectDiagnostics(this));
    handle("diagnostics:ai-test", ui, async () => {
      const r = await runLocalAiTest(this);
      this.audit.record("diagnostics.ai_test", { ok: r.ok, checks: r.checks.map((c) => ({ name: c.name, ok: c.ok, ms: c.ms })) });
      return r;
    });
    handle("models:import", ui, async (p: { slot: "fast" | "reason" }) => this.models.importFile(p?.slot === "reason" ? "reason" : "fast"));
    handle("models:test", ui, async (p: { slot: "fast" | "reason" | "cloud" }) => {
      const pool = this.models.pool();
      const m = p.slot === "cloud" ? pool.cloud : p.slot === "reason" ? pool.reason : pool.fast;
      if (!m || !m.isAvailable()) return { ok: false, detail: "Not available — download or configure it first." };
      const t0 = performance.now();
      try {
        const r = await m.generateJson<{ kind: string; confidence: number }>({
          system: "You classify requests for a desktop assistant. Reply with JSON.",
          prompt: 'Request: "Find all unresolved high-priority tickets in ServiceNow". kind is app_task, question or unsupported.',
          schema: { type: "object", properties: { kind: { type: "string", enum: ["app_task", "question", "unsupported"] }, confidence: { type: "number" } }, required: ["kind", "confidence"], additionalProperties: false },
          maxTokens: 60,
        });
        return { ok: true, detail: `${r.model}: ${JSON.stringify(r.value)} in ${Math.round(performance.now() - t0)} ms` };
      } catch (err) {
        return { ok: false, detail: (err as Error).message };
      }
    });
    handle("cloud:set-key", ui, (p: { key: string | null }) => {
      const key = p?.key ? String(p.key).trim() : null;
      if (key && !/^sk-ant-[A-Za-z0-9_-]{10,}$/.test(key)) return { ok: false, detail: "That doesn't look like an Anthropic API key." };
      this.secrets.set("anthropicApiKey", key);
      this.audit.record("settings.cloud_key", { set: !!key });
      return { ok: true };
    });
    handle("cloud:test", ui, () => this.models.cloudModel.test());

    // Voice
    handle("voice:voices", ui, () => this.tts.listVoices());
    handle("voice:preview", ui, (p: { voiceId: string | null; rate: number; volume: number; text?: string }) => {
      const text = String(p?.text || "Hi, I'm Reflex. I'll let you know what I'm doing as I work.").slice(0, 200);
      this.tts.speak(text, { voiceId: p?.voiceId ?? null, rate: Number(p?.rate) || 1, volume: Number(p?.volume ?? 0.9) });
      return true;
    });
    handle("voice:stop-preview", ui, () => this.tts.cancel());
    ipcMain.on("voice:event", (e, payload: VoiceEvent) => {
      if (roleOf(e.sender) !== "voice") return;
      this.stt.handle(payload);
    });
    handle("voice:config", ["voice"], () => ({ model: this.sttModel() }));

    // Account & plan
    handle("account:status", ui, () => this.license.state());
    handle("account:link", ui, () => this.license.startLink());
    handle("account:sign-out", ui, () => {
      this.license.signOut();
      return this.license.state();
    });
    handle("account:dev-plan", ui, (p: { plan: "free" | "pro" | null }) => {
      const ok = this.license.setDevPlan(p?.plan ?? null);
      return { ok, state: this.publicState() };
    });

    // Permissions & onboarding
    handle("permissions:status", ui, () => this.permissionsStatus());
    handle("permissions:request", ui, async (p: { kind: "accessibility" | "screen" | "microphone" }) => {
      if (PLATFORM !== "macos") return this.permissionsStatus();
      if (p.kind === "accessibility") {
        await this.ax.trusted(true);
        void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility");
      } else if (p.kind === "microphone") {
        await systemPreferences.askForMediaAccess("microphone");
      } else if (p.kind === "screen") {
        void shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
      }
      return this.permissionsStatus();
    });
    handle("onboarding:complete", ["onboarding"], () => {
      this.settings.update({ onboarding: { completed: true } });
      this.onboardingWin?.close();
      this.openControlCenter();
      return true;
    });
    handle("shortcut:check", ui, (p: { accelerator: string }) => {
      const acc = String(p?.accelerator ?? "");
      if (acc === this.shortcuts.state.activate || acc === this.shortcuts.state.stop) return { free: true };
      return { free: Shortcuts.isFree(acc) };
    });

    // Extension pairing
    handle("extension:pair", ui, () => ({ code: this.bridge.newPairingCode(), port: this.bridge.port }));
    handle("extension:status", ui, () => ({ port: this.bridge.port, connected: this.bridge.connected }));
    handle("extension:revoke", ui, () => {
      this.bridge.revokeAll();
      return true;
    });

    // Audit & diagnostics
    handle("audit:tail", ui, (p: { limit?: number }) => this.auditSink.read(Math.min(1000, Number(p?.limit) || 200)));
    handle("audit:verify", ui, () => this.auditSink.verify());
    handle("bench:run", ui, async () => {
      const results = [...runCoreBenchmarks(), ...idleSnapshot()];
      const act = percentiles(this.activationLatencies);
      results.push({ name: "Shortcut → task bar ready", target: "< 100 ms", unit: "ms", ...act, pass: act.n ? act.p95 < 100 : undefined, note: act.n ? undefined : "press the shortcut a few times first" });
      const stop = percentiles(this.stopLatencies);
      results.push({ name: "Stop command → halt", target: "< 100 ms", unit: "ms", ...stop, pass: stop.n ? stop.p99 < 100 : undefined, note: stop.n ? undefined : "stop a running task to measure" });
      this.lastBench = results;
      writeFileSync(join(this.p.benchmarks, "latest.json"), JSON.stringify({ at: new Date().toISOString(), platform: PLATFORM, results }, null, 2));
      return results;
    });
    handle("bench:last", ui, () => this.lastBench);
  }

  notifyEvent(event: NotificationEvent, title: string, body: string): void {
    this.notifications.emit({ event, taskId: "-", title, body, at: Date.now() });
  }

  async shutdown(): Promise<void> {
    await this.live?.shutdown();
    this.shortcuts.dispose();
    this.tts.dispose();
    this.stt.dispose();
    this.ax.dispose();
    this.bridge.stop();
    this.practice.stop();
    await this.models.unloadAll();
    this.audit.record("app.stopped", {});
  }
}
