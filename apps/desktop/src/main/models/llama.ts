import { existsSync } from "node:fs";
import type { JsonRequest, JsonResponse, JsonSchema, LanguageModel } from "@reflex/core";
import { extractJson, validateSchema } from "@reflex/core";

// node-llama-cpp is loaded lazily so the app starts (and idles) without it.
type LlamaModule = typeof import("node-llama-cpp");
type Llama = Awaited<ReturnType<LlamaModule["getLlama"]>>;
type LlamaModel = Awaited<ReturnType<Llama["loadModel"]>>;
type LlamaContext = Awaited<ReturnType<LlamaModel["createContext"]>>;
type LlamaSequence = ReturnType<LlamaContext["getSequence"]>;
type Grammar = Awaited<ReturnType<Llama["createGrammarForJsonSchema"]>>;

let modPromise: Promise<LlamaModule> | null = null;
let llamaPromise: Promise<Llama> | null = null;
let gpuPref: "auto" | false = "auto";

export function setGpuPreference(pref: "auto" | "off"): void {
  gpuPref = pref === "off" ? false : "auto";
}

async function llama(): Promise<{ mod: LlamaModule; llama: Llama }> {
  modPromise ??= import("node-llama-cpp");
  const mod = await modPromise;
  llamaPromise ??= mod.getLlama({ gpu: gpuPref, logLevel: mod.LlamaLogLevel.error });
  return { mod, llama: await llamaPromise };
}

export async function llamaInfo(): Promise<{ gpu: string; ok: boolean; error?: string }> {
  try {
    const { llama: l } = await llama();
    return { ok: true, gpu: String(l.gpu || "cpu") };
  } catch (err) {
    return { ok: false, gpu: "none", error: (err as Error).message };
  }
}

class Mutex {
  private p: Promise<void> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.p.then(fn, fn);
    this.p = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }
}

/**
 * Qwen3 running in-process through llama.cpp (Metal / CUDA / Vulkan / CPU).
 * Thinking is disabled for decisions (fast, deterministic JSON under a schema grammar).
 * The model unloads after `keepWarmMinutes` idle to honor the idle budget.
 */
export class LlamaCppModel implements LanguageModel {
  readonly supportsVision = false;
  private model?: LlamaModel;
  private context?: LlamaContext;
  /**
   * One long-lived sequence per model: llama.cpp keeps its KV cache between decisions, so the shared
   * prefix (system prompt + action guide) is evaluated once instead of on every step.
   */
  private sequence?: LlamaSequence;
  private loading?: Promise<void>;
  private grammars = new Map<string, Grammar>();
  private mutex = new Mutex();
  private idleTimer?: NodeJS.Timeout;
  lastLoadMs = 0;

  constructor(
    readonly id: string,
    readonly tier: "fast" | "reason",
    readonly filePath: string,
    private readonly contextSize: number,
    private readonly keepWarmMinutes: () => number,
  ) {}

  isAvailable(): boolean {
    return existsSync(this.filePath);
  }

  get loaded(): boolean {
    return !!this.context;
  }

  async load(): Promise<void> {
    if (this.context) return;
    this.loading ??= (async () => {
      const t0 = Date.now();
      const { llama: l } = await llama();
      this.model = await l.loadModel({ modelPath: this.filePath });
      this.context = await this.model.createContext({ contextSize: this.contextSize, sequences: 1 });
      this.lastLoadMs = Date.now() - t0;
      this.touch();
    })().finally(() => (this.loading = undefined));
    await this.loading;
  }

  async unload(): Promise<void> {
    clearTimeout(this.idleTimer);
    await this.mutex.run(async () => {
      this.grammars.clear();
      this.sequence?.dispose();
      this.sequence = undefined;
      await this.context?.dispose();
      await this.model?.dispose();
      this.context = undefined;
      this.model = undefined;
    });
  }

  private touch(): void {
    clearTimeout(this.idleTimer);
    const minutes = this.keepWarmMinutes();
    this.idleTimer = setTimeout(() => void this.unload(), Math.max(0.25, minutes) * 60_000);
    this.idleTimer.unref?.();
  }

  private async grammarFor(schema: JsonSchema): Promise<Grammar> {
    const key = JSON.stringify(schema);
    let g = this.grammars.get(key);
    if (!g) {
      const { llama: l } = await llama();
      g = await l.createGrammarForJsonSchema(toGbnfSchema(schema) as never);
      this.grammars.set(key, g);
    }
    return g;
  }

  private async prompt(req: JsonRequest, grammar: Grammar | undefined): Promise<string> {
    const { mod } = await llama();
    // Think mode: Qwen3 reasons privately (bounded budget) before answering; the reasoning is
    // discarded — only the JSON decision is returned. Otherwise it answers directly.
    const think = !!req.thinkBudget && this.tier === "reason";
    this.sequence ??= this.context!.getSequence();
    const session = new mod.LlamaChatSession({
      contextSequence: this.sequence,
      autoDisposeSequence: false,
      systemPrompt: req.system,
      chatWrapper: new mod.QwenChatWrapper({ thoughts: think ? "auto" : "discourage" }),
    });
    try {
      return await session.prompt(think ? req.prompt : `${req.prompt}\n/no_think`, {
        ...(grammar ? { grammar } : {}),
        maxTokens: (grammar ? req.maxTokens : Math.round(req.maxTokens * 1.5)) + (think ? req.thinkBudget! : 0),
        temperature: req.temperature ?? 0,
        budgets: { thoughtTokens: think ? req.thinkBudget! : 0 },
        signal: req.signal,
      });
    } finally {
      session.dispose({ disposeSequence: false });
    }
  }

  async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
    return this.mutex.run(async () => {
      await this.load();
      this.touch();
      const t0 = Date.now();
      let value: T | undefined;
      // Grammar-constrained decoding is exact for flat schemas. For nested arrays of objects the
      // grammar's fixed whitespace layout fights the model's formatting, so decode freely and
      // validate strictly (the planner rejects anything off-schema), with the grammar as fallback.
      if (!isFlatSchema(req.schema)) {
        try {
          const parsed = extractJson(await this.prompt(req, undefined));
          if (validateSchema(req.schema, parsed).length === 0) value = parsed as T;
        } catch {
          // fall back to the grammar
        }
      }
      if (value === undefined) {
        const grammar = await this.grammarFor(req.schema);
        const text = await this.prompt(req, grammar);
        try {
          value = grammar.parse(text) as T;
        } catch {
          value = extractJson(text) as T;
        }
      }
      const inputTokens = this.model!.tokenize(`${req.system}\n${req.prompt}`).length;
      return { value: value as T, usage: { inputTokens, outputTokens: 0, costUsd: 0 }, latencyMs: Date.now() - t0, model: this.id };
    });
  }
}

/**
 * node-llama-cpp's grammar supports a JSON-schema subset. Strip annotations it
 * doesn't need; all object properties are required in the grammar.
 */
export function toGbnfSchema(s: JsonSchema): Record<string, unknown> {
  if (s.anyOf) return { oneOf: s.anyOf.map(toGbnfSchema) };
  const out: Record<string, unknown> = {};
  if (s.enum) {
    out.enum = s.enum;
    return out;
  }
  if (s.type) out.type = s.type;
  if (s.description) out.description = s.description;
  if (s.type === "string" && s.maxLength) out.maxLength = s.maxLength;
  if (s.type === "object" && s.properties) {
    out.properties = Object.fromEntries(Object.entries(s.properties).map(([k, v]) => [k, toGbnfSchema(v)]));
  }
  if (s.type === "array" && s.items) out.items = toGbnfSchema(s.items);
  return out;
}

/** True when no property is an object or an array of objects (safe for grammar decoding). */
export function isFlatSchema(s: JsonSchema): boolean {
  if (s.type !== "object" || !s.properties) return true;
  return Object.values(s.properties).every((p) => {
    if (p.type === "array") return !p.items || (p.items.type !== "object" && p.items.type !== "array");
    if (p.type === "object") return Object.values(p.properties ?? {}).every((q) => q.type !== "object" && q.type !== "array");
    return true;
  });
}
