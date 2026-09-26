import Anthropic from "@anthropic-ai/sdk";
import type { JsonRequest, JsonResponse, LanguageModel } from "@reflex/core";
import { extractJson } from "@reflex/core";

/** USD per million tokens (input, output). Used to meter spend against the autonomy budget. */
const PRICES: Record<string, [number, number]> = {
  "claude-fable-5-1": [10, 50],
  "claude-opus-5-5": [4, 20],
  "claude-opus-5": [5, 25],
  "claude-sonnet-5": [2, 10],
  "claude-haiku-4-5": [1, 5],
};

export const CLOUD_MODELS = Object.keys(PRICES);

export function priceFor(model: string): [number, number] {
  return PRICES[model] ?? PRICES["claude-opus-5"];
}

export class CloudRefusalError extends Error {}

/**
 * Level 4 — frontier cloud reasoning (Claude). Reached deliberately: only on Pro, only
 * when enabled in settings, and only within the autonomy budget's cloud spend.
 * Screen content sent here is the structured element list (and, for vision, a screenshot
 * with the Reflex overlay masked). Never credentials: secret fields are never read.
 */
export class AnthropicModel implements LanguageModel {
  readonly tier = "cloud" as const;
  readonly supportsVision = true;

  constructor(
    private readonly apiKey: () => string | undefined,
    private readonly model: () => string,
    private readonly effort: () => "low" | "medium" | "high",
    private readonly enabled: () => boolean,
  ) {}

  get id(): string {
    return this.model();
  }

  isAvailable(): boolean {
    return this.enabled() && !!this.apiKey();
  }

  async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
    const key = this.apiKey();
    if (!key) throw new Error("No cloud API key configured.");
    const client = new Anthropic({ apiKey: key, maxRetries: 1, timeout: 60_000 });
    const model = this.model();
    const content: Anthropic.Beta.BetaContentBlockParam[] = [
      ...(req.images ?? []).map(
        (img): Anthropic.Beta.BetaImageBlockParam => ({ type: "image", source: { type: "base64", media_type: img.mediaType, data: img.dataBase64 } }),
      ),
      { type: "text", text: req.prompt },
    ];
    const t0 = Date.now();
    let response: Anthropic.Beta.BetaMessage;
    try {
      // Server-side refusal fallbacks are enabled on the frontier models that support them;
      // effort is omitted on Haiku, which doesn't accept it.
      const frontier = /^claude-(opus-5|fable-5)/.test(model);
      const format = { type: "json_schema" as const, schema: req.schema as Record<string, unknown> };
      response = await client.beta.messages.create(
        {
          model,
          max_tokens: 16000,
          ...(frontier ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
          system: req.system,
          messages: [{ role: "user", content }],
          output_config: model.startsWith("claude-haiku") ? { format } : { effort: this.effort(), format },
        },
        { signal: req.signal },
      );
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) throw new Error("The cloud API key was rejected.");
      if (err instanceof Anthropic.RateLimitError) throw new Error("The cloud model is rate limited right now.");
      if (err instanceof Anthropic.APIError) throw new Error(`Cloud error ${err.status ?? ""}: ${err.message}`.slice(0, 300));
      throw err;
    }
    if (response.stop_reason === "refusal") throw new CloudRefusalError("The cloud model declined this request.");
    if (response.stop_reason === "max_tokens") throw new Error("The cloud response was cut off.");
    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("");
    const [pin, pout] = priceFor(response.model || model);
    const u = response.usage;
    const inputTokens = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    const costUsd = ((u.input_tokens ?? 0) * pin + (u.cache_creation_input_tokens ?? 0) * pin * 1.25 + (u.cache_read_input_tokens ?? 0) * pin * 0.1 + (u.output_tokens ?? 0) * pout) / 1e6;
    return {
      value: extractJson(text) as T,
      usage: { inputTokens, outputTokens: u.output_tokens ?? 0, costUsd },
      latencyMs: Date.now() - t0,
      model: response.model || model,
    };
  }

  /** Cheap connectivity/key check for Settings. */
  async test(): Promise<{ ok: boolean; detail: string }> {
    try {
      const r = await this.generateJson<{ ok: boolean }>({
        system: "Reply with JSON.",
        prompt: 'Return {"ok": true}.',
        schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
        maxTokens: 20,
      });
      return { ok: r.value.ok === true, detail: `${r.model} answered in ${r.latencyMs} ms ($${r.usage.costUsd.toFixed(4)})` };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  }
}
