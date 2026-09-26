import { net, protocol, session, systemPreferences, type BrowserWindow } from "electron";
import { existsSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { bundledModelsDir } from "../env.js";
import { createReflexWindow } from "../ui/window-defaults.js";
import { roleOf } from "../ui/roles.js";
import { PLATFORM } from "../env.js";

export type ListenMode = "off" | "command" | "watch" | "wake";

export interface VoiceEvent {
  type: "state" | "level" | "speech-start" | "final" | "error" | "loading";
  mode?: ListenMode | "file";
  text?: string;
  level?: number;
  detail?: string;
  progress?: number;
}

/**
 * Local speech-to-text (Pro): microphone capture, voice-activity detection and Whisper
 * running on-device (WebGPU or WASM) in a hidden window. No audio leaves the machine.
 * The microphone is released whenever Reflex is not listening (idle budget).
 */
export class SpeechInput {
  private win: BrowserWindow | null = null;
  private ready: Promise<void> | null = null;
  mode: ListenMode = "off";
  onEvent: (e: VoiceEvent) => void = () => {};

  constructor(private readonly model: () => string) {
    const allow = (wc: Electron.WebContents | null, permission: string) => permission === "media" && !!wc && roleOf(wc) === "voice";
    session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(allow(wc, permission)));
    session.defaultSession.setPermissionCheckHandler((wc, permission) => allow(wc, permission));
    // reflex-models://stt/<repo>/<file> → the speech model bundled with the app (read-only, no traversal).
    protocol.handle("reflex-models", (req) => {
      const base = bundledModelsDir();
      const url = new URL(req.url);
      const rel = decodeURIComponent(`${url.hostname}${url.pathname}`);
      const file = base ? normalize(join(base, rel)) : "";
      if (!base || !file.startsWith(base + sep) || !existsSync(file)) return new Response("not found", { status: 404 });
      return net.fetch(pathToFileURL(file).toString());
    });
  }

  /** The speech model and whether it's bundled (fully offline) or would be downloaded on first use. */
  modelInfo(): { model: string; bundled: boolean; localBase: string | null } {
    const model = this.model();
    const base = bundledModelsDir();
    const bundled = !!base && existsSync(join(base, "stt", model, "onnx", "encoder_model_quantized.onnx"));
    return { model, bundled, localBase: bundled ? "reflex-models://stt/" : null };
  }

  async microphoneAllowed(prompt: boolean): Promise<boolean> {
    if (PLATFORM !== "macos") return true;
    const st = systemPreferences.getMediaAccessStatus("microphone");
    if (st === "granted") return true;
    if (!prompt || st === "denied" || st === "restricted") return false;
    return systemPreferences.askForMediaAccess("microphone");
  }

  private ensure(): Promise<void> {
    if (this.win && !this.win.isDestroyed()) return this.ready!;
    this.win = createReflexWindow("voice", { width: 200, height: 100, show: false, skipTaskbar: true, focusable: false });
    this.ready = new Promise((resolve) => this.win!.webContents.once("did-finish-load", () => resolve()));
    this.win.on("closed", () => {
      this.win = null;
      this.ready = null;
      this.mode = "off";
    });
    return this.ready;
  }

  private idleTimer?: NodeJS.Timeout;

  /** Idle budget: free the speech model (and its GPU memory) after a while without listening. */
  private scheduleRelease(): void {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (this.mode === "off") this.win?.destroy();
    }, 3 * 60_000);
    this.idleTimer.unref?.();
  }

  async setMode(mode: ListenMode): Promise<void> {
    if (mode === this.mode) return;
    if (mode === "off") {
      this.mode = "off";
      this.win?.webContents.send("voice:cmd", { mode: "off" });
      this.scheduleRelease();
      return;
    }
    clearTimeout(this.idleTimer);
    if (!(await this.microphoneAllowed(true))) {
      this.onEvent({ type: "error", detail: "Microphone access is off for Reflex. Turn it on in System Settings → Privacy & Security → Microphone." });
      return;
    }
    await this.ensure();
    this.mode = mode;
    this.win!.webContents.send("voice:cmd", { mode, ...this.modelInfo() });
  }

  /** Transcribe 16 kHz mono samples without the microphone (diagnostics and self-test). */
  async transcribeSamples(samples: Float32Array): Promise<void> {
    await this.ensure();
    this.win!.webContents.send("voice:cmd", { mode: "file", samples, ...this.modelInfo() });
  }

  handle(e: VoiceEvent): void {
    if (e.type === "final" && this.mode === "command") this.mode = "off";
    this.onEvent(e);
  }

  dispose(): void {
    this.win?.destroy();
  }
}
