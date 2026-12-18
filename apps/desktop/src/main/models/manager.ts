import { copyFile, rename } from "node:fs/promises";
import { existsSync, statSync, unlinkSync } from "node:fs";
import { basename, join } from "node:path";
import { dialog } from "electron";
import type { Entitlements, ModelPool, ModelSlot, ReflexSettings } from "@reflex/core";
import { LlamaCppModel, llamaInfo, setGpuPreference } from "./llama.js";
import { OllamaModel } from "./ollama.js";
import { AnthropicModel, CloudModel, CompatibleModel } from "./cloud.js";
import type { Secrets } from "../secrets.js";
import { bundledModelsDir } from "../env.js";

export interface SlotStatus {
  slot: "fast" | "reason";
  name: string;
  file: string;
  /** Where the model is loaded from. */
  path: string;
  /** "user" = downloaded/imported into the Reflex data folder; "bundled" = shipped inside the installer. */
  source: "user" | "bundled" | "missing";
  present: boolean;
  sizeBytes: number;
  loaded: boolean;
  downloading?: { downloaded: number; total: number; speed: number };
  error?: string;
}

/**
 * Local model stack (§34, §15.1): Qwen3-0.6B (fast, Level 1) and Qwen3-4B (reason, Level 2),
 * embedded via llama.cpp or served by Ollama; plus the Level 4 cloud model.
 */
export class ModelManager {
  private embedded: { fast?: LlamaCppModel; reason?: LlamaCppModel } = {};
  private ollama: { fast?: OllamaModel; reason?: OllamaModel } = {};
  private cloud: CloudModel;
  private downloads = new Map<"fast" | "reason", { downloaded: number; total: number; speed: number; abort: AbortController }>();
  private errors = new Map<string, string>();
  onChange: () => void = () => {};

  constructor(
    private readonly dir: string,
    private readonly settings: () => ReflexSettings,
    private readonly entitlements: () => Entitlements,
    private readonly secrets: Secrets,
  ) {
    const enabled = () => this.entitlements().cloudReasoning && this.settings().models.routing.allowCloud;
    this.cloud = new CloudModel(
      () => this.settings().models.cloud.provider,
      new AnthropicModel(() => this.cloudKey(), () => this.settings().models.cloud.model, () => this.settings().models.cloud.effort, enabled),
      new CompatibleModel(() => this.cloudKey(), () => this.settings().models.cloud.baseUrl, () => this.settings().models.cloud.model, enabled),
    );
    this.rebuild();
  }

  /**
   * Resolve a model file: the user's Reflex data folder first (downloads and imports),
   * then the copy bundled inside the installer. No network is ever needed to find a model.
   */
  resolve(file: string): { path: string; source: SlotStatus["source"] } {
    const user = join(this.dir, file);
    if (existsSync(user)) return { path: user, source: "user" };
    const bundled = bundledModelsDir() ? join(bundledModelsDir()!, file) : "";
    if (bundled && existsSync(bundled)) return { path: bundled, source: "bundled" };
    return { path: user, source: "missing" };
  }

  /** Rebuild providers after settings changes (paths, backend, tags). */
  rebuild(): void {
    const s = this.settings().models;
    setGpuPreference(s.gpu);
    const keepWarm = () => this.settings().models.keepWarmMinutes;
    for (const slot of ["fast", "reason"] as const) {
      const cfg: ModelSlot = s[slot];
      const file = this.resolve(cfg.file).path;
      const cur = this.embedded[slot];
      if (!cur || cur.id !== cfg.name || cur.filePath !== file) {
        void cur?.unload();
        this.embedded[slot] = new LlamaCppModel(cfg.name, slot, file, slot === "fast" ? 4096 : 8192, keepWarm);
      }
      this.ollama[slot] = new OllamaModel(`${cfg.ollamaTag} (Ollama)`, slot, () => this.settings().models.ollamaUrl, () => this.settings().models[slot].ollamaTag);
    }
  }

  pool(): ModelPool {
    const s = this.settings().models;
    const local = s.backend === "ollama" ? this.ollama : this.embedded;
    return { fast: local.fast, reason: local.reason, cloud: this.cloud };
  }

  /** The user's cloud API key (any provider), from the OS keychain; older builds stored it as anthropicApiKey. */
  private cloudKey(): string | undefined {
    return this.secrets.get("cloudApiKey") ?? this.secrets.get("anthropicApiKey") ?? process.env.REFLEX_CLOUD_API_KEY;
  }

  get cloudModel(): CloudModel {
    return this.cloud;
  }

  status(): { backend: string; slots: SlotStatus[]; cloud: { available: boolean; keySet: boolean; model: string } } {
    const s = this.settings().models;
    const slots: SlotStatus[] = (["fast", "reason"] as const).map((slot) => {
      const cfg = s[slot];
      const { path: file, source } = this.resolve(cfg.file);
      const present = source !== "missing";
      const d = this.downloads.get(slot);
      return {
        slot,
        name: cfg.name,
        file: cfg.file,
        path: file,
        source,
        present,
        sizeBytes: present ? statSync(file).size : 0,
        loaded: !!this.embedded[slot]?.loaded,
        ...(d ? { downloading: { downloaded: d.downloaded, total: d.total, speed: d.speed } } : {}),
        ...(this.errors.get(slot) ? { error: this.errors.get(slot) } : {}),
      };
    });
    return {
      backend: s.backend,
      slots,
      cloud: { available: this.cloud.isAvailable(), keySet: !!this.cloudKey(), model: s.cloud.model },
    };
  }

  async runtimeInfo(): Promise<{ gpu: string; ok: boolean; error?: string }> {
    return llamaInfo();
  }

  /** Download a model (resumable) from its Hugging Face URI with progress. */
  async download(slot: "fast" | "reason"): Promise<void> {
    if (this.downloads.has(slot)) return;
    const cfg = this.settings().models[slot];
    const abort = new AbortController();
    this.downloads.set(slot, { downloaded: 0, total: 0, speed: 0, abort });
    this.errors.delete(slot);
    this.onChange();
    try {
      const { createModelDownloader } = await import("node-llama-cpp");
      let lastEmit = 0;
      const downloader = await createModelDownloader({
        modelUri: cfg.uri,
        dirPath: this.dir,
        fileName: cfg.file,
        skipExisting: true,
        deleteTempFileOnCancel: false,
        onProgress: ({ totalSize, downloadedSize, averageSpeed }) => {
          this.downloads.set(slot, { downloaded: downloadedSize, total: totalSize, speed: averageSpeed, abort });
          if (Date.now() - lastEmit > 400) {
            lastEmit = Date.now();
            this.onChange();
          }
        },
      });
      await downloader.download({ signal: abort.signal });
    } catch (err) {
      if (!abort.signal.aborted) this.errors.set(slot, (err as Error).message.slice(0, 300));
    } finally {
      this.downloads.delete(slot);
      this.rebuild();
      this.onChange();
    }
  }

  cancelDownload(slot: "fast" | "reason"): void {
    this.downloads.get(slot)?.abort.abort();
  }

  async remove(slot: "fast" | "reason"): Promise<void> {
    await this.embedded[slot]?.unload();
    // Only the user's copy can be removed; a bundled model is part of the app.
    const file = join(this.dir, this.settings().models[slot].file);
    if (existsSync(file)) unlinkSync(file);
    this.rebuild();
    this.onChange();
  }

  /** Import a GGUF file the user already has (air-gapped machines, or a copy from another computer). */
  async importFile(slot: "fast" | "reason"): Promise<{ ok: boolean; detail: string }> {
    const cfg = this.settings().models[slot];
    const r = await dialog.showOpenDialog({ title: `Choose the ${cfg.name} model file (.gguf)`, properties: ["openFile"], filters: [{ name: "GGUF model", extensions: ["gguf"] }] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, detail: "cancelled" };
    const src = r.filePaths[0];
    const size = statSync(src).size;
    if (size < (slot === "fast" ? 200 : 1500) * 1024 * 1024) return { ok: false, detail: `${basename(src)} is too small to be ${cfg.name}.` };
    const dest = join(this.dir, cfg.file);
    await copyFile(src, `${dest}.partial`);
    await rename(`${dest}.partial`, dest);
    this.rebuild();
    this.onChange();
    return { ok: true, detail: `Imported ${basename(src)} as ${cfg.name}.` };
  }

  /** Load a local model now (diagnostics / warm-up). */
  async load(slot: "fast" | "reason"): Promise<void> {
    const m = this.embedded[slot];
    if (!m?.isAvailable()) throw new Error(`${this.settings().models[slot].name} is not installed`);
    await m.load();
  }

  /**
   * Predictive preloading (§35): warm the models when the task bar opens so the first decision is
   * instant. They stay warm for `keepWarmMinutes`. Never pre-executes anything.
   */
  warm(which: "all" | "fast" = "all"): void {
    if (this.settings().models.backend !== "embedded") return;
    const models = which === "fast" ? [this.embedded.fast] : [this.embedded.fast, this.embedded.reason];
    for (const m of models) if (m?.isAvailable() && !m.loaded) void m.load().catch(() => undefined);
  }

  async unloadAll(): Promise<void> {
    await Promise.all([this.embedded.fast?.unload(), this.embedded.reason?.unload()]);
  }
}
