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
 * Level 4 — cloud reasoning over the Messages API format. Reached deliberately: only when
 * enabled in settings, with the user's own key, and only within the autonomy budget's cloud spend.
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
}

/**
 * Level 4 over any chat-completions compatible endpoint: the user's own base URL, key and model.
 * Spend is metered only when the user enters prices; otherwise usage is recorded at $0.
 */
export class CompatibleModel implements LanguageModel {
  readonly tier = "cloud" as const;
  readonly supportsVision = true;

  constructor(
    private readonly apiKey: () => string | undefined,
    private readonly baseUrl: () => string,
    private readonly model: () => string,
    private readonly enabled: () => boolean,
  ) {}

  get id(): string {
    return this.model() || "cloud";
  }

  isAvailable(): boolean {
    return this.enabled() && !!this.apiKey() && !!this.baseUrl() && !!this.model();
  }

  async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
    const key = this.apiKey();
    const base = this.baseUrl();
    const model = this.model();
    if (!key) throw new Error("No cloud API key configured.");
    if (!base || !model) throw new Error("Set the cloud endpoint URL and model name first.");
    const promptText = `${req.prompt}\n\nReply with one JSON object matching this JSON Schema:\n${JSON.stringify(req.schema)}`;
    const content = [
      { type: "text", text: promptText },
      ...(req.images ?? []).map((img) => ({ type: "image_url", image_url: { url: `data:${img.mediaType};base64,${img.dataBase64}` } })),
    ];
    const t0 = Date.now();
    const timeout = AbortSignal.timeout(60_000);
    const signal = req.signal ? AbortSignal.any([req.signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          max_tokens: req.maxTokens ?? 4000,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.images?.length ? content : promptText },
          ],
        }),
        signal,
      });
    } catch (err) {
      if (req.signal?.aborted) throw err;
      throw new Error(`Could not reach ${new URL(base).host}: ${(err as Error).message}`.slice(0, 300));
    }
    const body = (await res.json().catch(() => ({}))) as {
      model?: string;
      choices?: { message?: { content?: string; refusal?: string }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      error?: { message?: string };
    };
    if (res.status === 401 || res.status === 403) throw new Error("The cloud API key was rejected.");
    if (res.status === 429) throw new Error("The cloud model is rate limited right now.");
    if (!res.ok) throw new Error(`Cloud error ${res.status}: ${body.error?.message ?? res.statusText}`.slice(0, 300));
    const choice = body.choices?.[0];
    if (choice?.message?.refusal) throw new CloudRefusalError("The cloud model declined this request.");
    if (choice?.finish_reason === "length") throw new Error("The cloud response was cut off.");
    const text = choice?.message?.content ?? "";
    return {
      value: extractJson(text) as T,
      usage: { inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0, costUsd: 0 },
      latencyMs: Date.now() - t0,
      model: body.model || model,
    };
  }
}

/** The configured cloud tier: whichever API format the user picked in Settings. */
export class CloudModel implements LanguageModel {
  readonly tier = "cloud" as const;
  readonly supportsVision = true;

  constructor(
    private readonly provider: () => "compatible" | "anthropic",
    private readonly messages: AnthropicModel,
    private readonly compatible: CompatibleModel,
  ) {}

  private active(): LanguageModel {
    return this.provider() === "anthropic" ? this.messages : this.compatible;
  }

  get id(): string {
    return this.active().id;
  }

  isAvailable(): boolean {
    return this.active().isAvailable();
  }

  generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
    return this.active().generateJson<T>(req);
  }

  /** Cheap connectivity/key check for Settings. */
  async test(): Promise<{ ok: boolean; detail: string }> {
    try {
      const r = await this.generateJson<{ ok: boolean }>({
        system: "Reply with JSON.",
        prompt: 'Return {"ok": true}.',
        schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false },
        maxTokens: 40,
      });
      return { ok: r.value.ok === true, detail: `${r.model} answered in ${r.latencyMs} ms` };
    } catch (err) {
      return { ok: false, detail: (err as Error).message };
    }
  }
}
