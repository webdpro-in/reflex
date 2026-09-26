import type { JsonRequest, JsonResponse, LanguageModel } from "@reflex/core";
import { extractJson } from "@reflex/core";

/** Qwen3 through a local Ollama server (alternative to the embedded runtime). */
export class OllamaModel implements LanguageModel {
  readonly supportsVision = false;
  private available = false;
  private checkedAt = 0;

  constructor(
    readonly id: string,
    readonly tier: "fast" | "reason",
    private readonly baseUrl: () => string,
    private readonly tag: () => string,
  ) {}

  isAvailable(): boolean {
    if (Date.now() - this.checkedAt > 30_000) void this.refresh();
    return this.available;
  }

  async refresh(): Promise<boolean> {
    this.checkedAt = Date.now();
    try {
      const res = await fetch(`${this.baseUrl()}/api/tags`, { signal: AbortSignal.timeout(1500) });
      const body = (await res.json()) as { models?: { name: string }[] };
      const tag = this.tag();
      this.available = !!body.models?.some((m) => m.name === tag || m.name === `${tag}:latest` || m.name.startsWith(tag));
    } catch {
      this.available = false;
    }
    return this.available;
  }

  async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
    const t0 = Date.now();
    const res = await fetch(`${this.baseUrl()}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: req.signal,
      body: JSON.stringify({
        model: this.tag(),
        stream: false,
        think: false,
        format: req.schema,
        options: { temperature: req.temperature ?? 0, num_predict: req.maxTokens },
        messages: [
          { role: "system", content: req.system },
          { role: "user", content: req.prompt },
        ],
      }),
    });
    if (!res.ok) throw new Error(`Ollama ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
    return {
      value: extractJson(body.message?.content ?? "") as T,
      usage: { inputTokens: body.prompt_eval_count ?? 0, outputTokens: body.eval_count ?? 0, costUsd: 0 },
      latencyMs: Date.now() - t0,
      model: this.id,
    };
  }
}
