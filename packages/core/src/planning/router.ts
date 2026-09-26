import type { DecisionKind, JsonResponse, LanguageModel, Level, ModelTier, ModelUsage } from "../types.js";
import { TIER_LEVEL } from "../types.js";
import { throwIfAborted, StopError } from "../util/misc.js";

/**
 * Local model routing (§15.1). Rules → Qwen3-0.6B (fast) → Qwen3-4B (reason) → cloud.
 * The smallest capable model handles each decision; escalation happens only when a
 * tier is unavailable, errors, or returns confidence below its threshold. Cloud is
 * reached deliberately: it requires the plan entitlement, the user's setting, and
 * remaining autonomy-budget spend.
 */

export interface ModelPool {
  fast?: LanguageModel;
  reason?: LanguageModel;
  cloud?: LanguageModel;
}

export interface RouteContext {
  kind: DecisionKind;
  /** 0..1 novelty of the screen/workflow relative to known skills (§16 `novelty`). */
  novelty?: number;
  /** Number of candidate targets / options involved. */
  candidates?: number;
  /** Consecutive local failures on this step. */
  priorFailures?: number;
  /** Rough complexity of the request. */
  complexity?: "low" | "medium" | "high";
  /** Needs pixels (no usable structured UI). */
  needsVision?: boolean;
  /** Think mode: the user asked for deeper reasoning; never answer with the smallest model. */
  think?: boolean;
}

export interface RouteEnv {
  cloudAllowed: boolean;
  /** Estimated USD a cloud call would cost; checked against the autonomy budget. */
  canSpendCloud(estimateUsd: number): boolean;
  fastMinConfidence: number;
  reasonMinConfidence: number;
}

export type LocalTier = Exclude<ModelTier, "rules">;

/** Ordered escalation chain for a decision (before availability filtering). */
export function chainFor(ctx: RouteContext): LocalTier[] {
  if (ctx.needsVision) return ["cloud"];
  const failures = ctx.priorFailures ?? 0;
  switch (ctx.kind) {
    case "state":
      // Reading and summarizing the screen: the reasoning model, with the fast model as fallback.
      return ctx.complexity === "high" ? ["reason", "cloud", "fast"] : ["fast", "reason"];
    case "intent":
    case "route":
    case "yes_no":
    case "skill_match":
      // Level 1 hints: never worth loading a bigger model for.
      return ctx.complexity === "high" ? ["fast", "reason"] : ["fast"];
    case "params":
      return ["fast", "reason", "cloud"];
    case "disambiguate":
      return (ctx.candidates ?? 0) <= 8 && failures === 0 ? ["fast", "reason", "cloud"] : ["reason", "cloud"];
    case "extract_workflow":
      return ["reason", "cloud"];
    case "plan_step":
      // The 0.6B model is a last resort for planning (only when the 4B isn't installed), never in Think mode.
      if (failures >= 2) return ctx.think ? ["cloud", "reason"] : ["cloud", "reason", "fast"];
      if ((ctx.novelty ?? 0) >= 0.85 && ctx.complexity === "high") return ctx.think ? ["cloud", "reason"] : ["cloud", "reason", "fast"];
      return ctx.think ? ["reason", "cloud"] : ["reason", "cloud", "fast"];
    case "vision":
      return ["cloud"];
  }
}

export interface RoutedResult<T> {
  value: T;
  confidence: number;
  tier: LocalTier;
  level: Level;
  model: string;
  usage: ModelUsage;
  latencyMs: number;
  attempts: { tier: LocalTier; model: string; outcome: string; latencyMs: number }[];
}

export class NoModelAvailableError extends Error {
  constructor(public readonly kind: DecisionKind, public readonly attempts: RoutedResult<unknown>["attempts"]) {
    super(
      attempts.length
        ? `No model could decide “${kind}” confidently (${attempts.map((a) => `${a.tier}: ${a.outcome}`).join("; ")})`
        : `No model is available for “${kind}”`,
    );
    this.name = "NoModelAvailableError";
  }
}

export class ModelRouter {
  constructor(
    private readonly pool: () => ModelPool,
    private readonly env: () => RouteEnv,
    private readonly onUsage: (tier: LocalTier, usage: ModelUsage, model: string) => void = () => {},
  ) {}

  /** Tiers that are actually usable right now for this decision, in order. */
  plan(ctx: RouteContext, estimateCloudUsd = 0.02): LocalTier[] {
    const pool = this.pool();
    const env = this.env();
    return chainFor(ctx).filter((tier) => {
      const m = pool[tier];
      if (!m || !m.isAvailable()) return false;
      if (tier === "cloud") return env.cloudAllowed && env.canSpendCloud(estimateCloudUsd) && (!ctx.needsVision || m.supportsVision);
      return true;
    });
  }

  hasAny(ctx: RouteContext): boolean {
    return this.plan(ctx).length > 0;
  }

  /**
   * Run a decision through the escalation chain.
   * `call` returns the model's parsed value plus its self-reported confidence.
   */
  async run<T>(
    ctx: RouteContext,
    call: (model: LanguageModel, tier: LocalTier) => Promise<{ response: JsonResponse<unknown>; value: T; confidence: number }>,
    opts: { signal?: AbortSignal; estimateCloudUsd?: number; acceptBelowThreshold?: boolean } = {},
  ): Promise<RoutedResult<T>> {
    const tiers = this.plan(ctx, opts.estimateCloudUsd);
    const env = this.env();
    const pool = this.pool();
    const attempts: RoutedResult<T>["attempts"] = [];
    let fallback: RoutedResult<T> | null = null;
    for (const tier of tiers) {
      throwIfAborted(opts.signal);
      const model = pool[tier]!;
      const t0 = Date.now();
      try {
        const { response, value, confidence } = await call(model, tier);
        this.onUsage(tier, response.usage, response.model);
        const latencyMs = Date.now() - t0;
        // A fast-tier plan step only runs when no bigger model exists; its plan is still verified after acting.
        const min = tier === "fast" ? (ctx.kind === "plan_step" ? 0.5 : env.fastMinConfidence) : tier === "reason" ? env.reasonMinConfidence : 0;
        const result: RoutedResult<T> = {
          value,
          confidence,
          tier,
          level: TIER_LEVEL[tier],
          model: response.model,
          usage: response.usage,
          latencyMs,
          attempts: [...attempts, { tier, model: response.model, outcome: `ok (${confidence.toFixed(2)})`, latencyMs }],
        };
        if (confidence >= min) return result;
        attempts.push({ tier, model: response.model, outcome: `low confidence ${confidence.toFixed(2)} < ${min}`, latencyMs });
        if (!fallback || confidence > fallback.confidence) fallback = result;
      } catch (err) {
        if (err instanceof StopError || opts.signal?.aborted) throw err;
        attempts.push({ tier, model: model.id, outcome: `error: ${(err as Error).message.slice(0, 120)}`, latencyMs: Date.now() - t0 });
      }
    }
    if (fallback && opts.acceptBelowThreshold) return { ...fallback, attempts };
    throw new NoModelAvailableError(ctx.kind, attempts);
  }
}
