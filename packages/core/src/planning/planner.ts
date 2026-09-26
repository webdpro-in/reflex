import type {
  Action,
  CandidateWorkflow,
  JsonRequest,
  JsonResponse,
  JsonSchema,
  KeyCommand,
  LanguageModel,
  ScreenObservation,
  Skill,
  SkillParam,
  TargetDescriptor,
  UIElement,
} from "../types.js";
import { KEY_COMMANDS } from "../types.js";
import { validateSchema } from "../util/schema.js";
import { elementLine } from "../targeting/match.js";
import type { DocChunk } from "../learning/sources.js";
import { fromModelWorkflow, type ModelWorkflow } from "../learning/extract.js";
import {
  DISAMBIGUATE_SCHEMA,
  EXTRACT_SCHEMA,
  EXTRACT_SYSTEM,
  INTENT_SCHEMA,
  PLAN_STEP_SCHEMA,
  PLAN_STEP_SYSTEM,
  SKILL_MATCH_SCHEMA,
  SYSTEM_CORE,
  SUMMARY_SCHEMA,
  SUMMARY_SYSTEM,
  summaryPrompt,
  type SummaryOut,
  disambiguatePrompt,
  extractPrompt,
  intentPrompt,
  paramsPrompt,
  paramsSchema,
  planStepPrompt,
  skillMatchPrompt,
  type DisambiguateOut,
  type IntentOut,
  type ParamsOut,
  type PlanStepOut,
  type SkillMatchOut,
} from "./prompts.js";
import { ModelRouter, type LocalTier, type RoutedResult, type RouteContext } from "./router.js";

export interface PlannedStep {
  status: "act" | "done" | "ask_user" | "cannot";
  action?: Action;
  element?: UIElement;
  answer?: string;
  question?: string;
  reason?: string;
  /** Short decision summary kept for the audit log (never the model's hidden reasoning). */
  summary?: string;
  /** The model asked for a confirmation before this step (adds caution only). */
  requiresConfirmation?: boolean;
}

const KEY_ALIASES: Record<string, KeyCommand> = {
  return: "enter",
  tab: "tab_next",
  "shift+tab": "tab_prev",
  esc: "escape",
  backspace: "delete_backward",
  up: "arrow_up",
  down: "arrow_down",
  left: "arrow_left",
  right: "arrow_right",
  pagedown: "page_down",
  pageup: "page_up",
};

// Fewer, better-ranked elements keep local prompts short (prompt size dominates local latency).
const MAX_ELEMENTS: Record<LocalTier, number> = { fast: 40, reason: 55, cloud: 250 };
/** Hidden reasoning tokens for Think mode (reasoning model only). */
const THINK_BUDGET = 256;
const CLOUD_ESTIMATE = { plan_step: 0.04, extract_workflow: 0.06, disambiguate: 0.015, params: 0.01, intent: 0.01, skill_match: 0.01 };

async function callJson<T>(
  model: LanguageModel,
  system: string,
  prompt: string,
  schema: JsonSchema,
  maxTokens: number,
  signal?: AbortSignal,
  images?: JsonRequest["images"],
  thinkBudget?: number,
): Promise<JsonResponse<T>> {
  const res = await model.generateJson<T>({ system, prompt, schema, maxTokens, temperature: 0, signal, ...(images ? { images } : {}), ...(thinkBudget ? { thinkBudget } : {}) });
  const errors = validateSchema(schema, res.value);
  if (errors.length) throw new Error(`invalid output: ${errors.slice(0, 3).join("; ")}`);
  return res;
}

function clampConf(c: unknown): number {
  const n = typeof c === "number" && Number.isFinite(c) ? c : 0;
  return Math.max(0, Math.min(1, n));
}

function looksLikeUrl(s: string): boolean {
  return /^(https?:\/\/)|^([a-z0-9-]+\.)+[a-z]{2,}(\/|$)/i.test(s.trim());
}

/** Model-backed decisions (Levels 1, 2 and 4), each routed to the smallest capable model. */
export class Planner {
  constructor(private readonly router: ModelRouter) {}

  canPlan(ctx: RouteContext): boolean {
    return this.router.hasAny(ctx);
  }

  /** Level 1 intent classification. Returns null when no model is available. */
  async classifyIntent(task: string, obs: ScreenObservation, signal?: AbortSignal, conversation?: string): Promise<RoutedResult<IntentOut> | null> {
    const ctx: RouteContext = { kind: "intent" };
    if (!this.router.hasAny(ctx)) return null;
    return this.router
      .run<IntentOut>(
        ctx,
        async (m) => {
          const response = await callJson<IntentOut>(m, SYSTEM_CORE, intentPrompt(task, obs, conversation), INTENT_SCHEMA, 200, signal);
          return { response, value: response.value, confidence: clampConf(response.value.confidence) };
        },
        { signal, estimateCloudUsd: CLOUD_ESTIMATE.intent, acceptBelowThreshold: true },
      )
      .catch(() => null);
  }

  /** Level 1 check that a lexically-close skill really is the same task. */
  async confirmSkill(task: string, skill: Skill, signal?: AbortSignal): Promise<RoutedResult<boolean> | null> {
    const ctx: RouteContext = { kind: "skill_match" };
    if (!this.router.hasAny(ctx)) return null;
    return this.router
      .run<boolean>(
        ctx,
        async (m) => {
          const response = await callJson<SkillMatchOut>(m, SYSTEM_CORE, skillMatchPrompt(task, skill.intent.label, skill.app.name), SKILL_MATCH_SCHEMA, 60, signal);
          return { response, value: response.value.same_task, confidence: clampConf(response.value.confidence) };
        },
        { signal, estimateCloudUsd: CLOUD_ESTIMATE.skill_match },
      )
      .catch(() => null);
  }

  async extractParams(
    task: string,
    params: SkillParam[],
    selection: string | undefined,
    signal?: AbortSignal,
  ): Promise<RoutedResult<Record<string, string>> | null> {
    if (!params.length) return null;
    const ctx: RouteContext = { kind: "params", complexity: params.length > 2 ? "medium" : "low" };
    if (!this.router.hasAny(ctx)) return null;
    const schema = paramsSchema(params);
    return this.router
      .run<Record<string, string>>(
        ctx,
        async (m) => {
          const response = await callJson<ParamsOut>(m, SYSTEM_CORE, paramsPrompt(task, params, selection), schema, 300, signal);
          const values: Record<string, string> = {};
          for (const p of params) {
            const v = (response.value.values[p.name] ?? "").trim();
            if (v) values[p.name] = v.slice(0, 2000);
          }
          const complete = params.every((p) => !p.required || values[p.name]);
          return { response, value: values, confidence: complete ? clampConf(response.value.confidence) : Math.min(0.4, clampConf(response.value.confidence)) };
        },
        { signal, estimateCloudUsd: CLOUD_ESTIMATE.params, acceptBelowThreshold: true },
      )
      .catch(() => null);
  }

  /** Level 2 → 4: the single next action for an open-ended task. */
  async nextStep(
    args: {
      task: string;
      obs: ScreenObservation;
      history: string;
      docs?: string;
      conversation?: string;
      novelty: number;
      priorFailures: number;
      /** Think mode: reasoning model with a hidden reasoning budget. */
      think?: boolean;
    },
    signal?: AbortSignal,
  ): Promise<RoutedResult<PlannedStep>> {
    const visual = args.obs.layer !== "structured";
    const ctx: RouteContext = {
      kind: "plan_step",
      ...(args.think ? { think: true } : {}),
      // Screens understood only through OCR/pixels are novel: the vision-capable cloud tier goes first when allowed.
      novelty: visual ? Math.max(0.9, args.novelty) : args.novelty,
      priorFailures: args.priorFailures,
      complexity: visual || args.obs.elements.length > 150 ? "high" : "medium",
      candidates: args.obs.elements.length,
    };
    return this.router.run<PlannedStep>(
      ctx,
      async (m, tier) => {
        const { prompt, ids } = planStepPrompt({
          task: args.task,
          obs: args.obs,
          history: args.history,
          docs: args.docs,
          conversation: args.conversation,
          maxElements: MAX_ELEMENTS[tier],
        });
        const images = tier === "cloud" && m.supportsVision && args.obs.image ? [args.obs.image] : undefined;
        const think = args.think && tier !== "fast" ? THINK_BUDGET : undefined;
        const response = await callJson<PlanStepOut>(m, PLAN_STEP_SYSTEM, prompt, PLAN_STEP_SCHEMA, 400, signal, images, think);
        const out = response.value;
        const step = this.toPlannedStep(out, ids);
        return { response, value: step, confidence: clampConf(out.confidence) };
      },
      { signal, estimateCloudUsd: CLOUD_ESTIMATE.plan_step },
    );
  }

  private toPlannedStep(out: PlanStepOut, ids: Map<string, UIElement>): PlannedStep {
    const value = (out.value ?? "").trim();
    const summary = (out.thought_summary ?? "").trim().slice(0, 200) || undefined;
    if (out.status === "done") return { status: "done", answer: value || out.description || "", reason: summary, summary };
    if (out.status === "ask_user") return { status: "ask_user", question: value || summary || "Can you tell me more?", summary };
    if (out.status === "cannot") return { status: "cannot", reason: value || summary || "I can't do that with what's on screen.", summary };
    const el = out.element ? ids.get(out.element.trim()) : undefined;
    const target: TargetDescriptor | undefined = el ? { ref: el.ref, role: el.role, label: el.label || el.placeholder || "" } : undefined;
    const needsTarget = ["press", "set_text", "select", "hover"].includes(out.action);
    if (needsTarget && !el) throw new Error(`action ${out.action} needs a valid element id (got "${out.element}")`);
    // Structural elements can't be clicked or typed into: reject so the router re-asks or escalates.
    if (el && out.action !== "scroll" && ["dialog", "heading", "text", "window", "group", "form", "navigation", "status", "image"].includes(el.role) && !el.capabilities.length) {
      throw new Error(`${out.action} can't target a ${el.role} (“${el.label}”)`);
    }
    if (el && !el.states.enabled && ["press", "set_text", "select", "type_text"].includes(out.action)) throw new Error(`“${el.label}” is disabled`);
    let action: Action;
    switch (out.action) {
      case "press":
        action = { name: "press", target, args: {} };
        break;
      case "set_text":
        action = { name: "set_text", target, args: { text: value } };
        break;
      case "type_text": {
        const text = value.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
        if (!text) throw new Error("type_text needs text");
        // Keystrokes only go to a text field; "type into the View Options button" means the focused field.
        const typeTarget = el && (el.role === "textbox" || el.role === "searchbox" || (el.role === "combobox" && el.states.editable)) ? target : undefined;
        action = { name: "type_text", ...(typeTarget ? { target: typeTarget } : {}), args: { text } };
        break;
      }
      case "select":
        if (!value) throw new Error("select needs an option");
        action = { name: "select", target, args: { option: value } };
        break;
      case "key_command": {
        const v = value.toLowerCase().replace(/\s+/g, "_");
        const key = (KEY_ALIASES[v] ?? v) as KeyCommand;
        if (!(KEY_COMMANDS as readonly string[]).includes(key)) throw new Error(`invalid key ${value}`);
        // Keys go to a validated element; without one, the focused element of the app.
        action = { name: "key_command", target: target ?? { focused: true }, args: { command: key } };
        break;
      }
      case "scroll":
        action = { name: "scroll", ...(target ? { target } : {}), args: { direction: value === "up" ? "up" : "down", amount: 3 } };
        break;
      case "open":
        if (!value) throw new Error("open needs a url or app");
        action = looksLikeUrl(value)
          ? { name: "open", args: { url: /^https?:\/\//i.test(value) ? value : `https://${value}` } }
          : { name: "open", args: { app: value } };
        break;
      case "navigate": {
        const nav = /forward/i.test(value) ? "forward" : /reload|refresh/i.test(value) ? "reload" : /back/i.test(value) ? "back" : null;
        if (!nav) throw new Error(`invalid navigation ${value}`);
        action = { name: "navigate", args: { nav } };
        break;
      }
      case "hover":
        action = { name: "hover", target, args: {} };
        break;
      default:
        throw new Error(`status act without an action`);
    }
    action.description = out.description || undefined;
    action.confidence = clampConf(out.confidence);
    action.origin = "planner";
    return { status: "act", action, element: el, summary, requiresConfirmation: out.requires_confirmation === true };
  }

  /** Read-only answer about the current screen ("summarize this page"). Never produces an action. */
  async summarize(goal: string, obs: ScreenObservation, signal?: AbortSignal): Promise<RoutedResult<{ text: string; suspicious: boolean }>> {
    const ctx: RouteContext = { kind: "state", complexity: "high" };
    return this.router.run<{ text: string; suspicious: boolean }>(
      ctx,
      async (m) => {
        const { prompt, removed } = summaryPrompt(goal, obs);
        const response = await callJson<SummaryOut>(m, SUMMARY_SYSTEM, prompt, SUMMARY_SCHEMA, 260, signal);
        const suspicious = !!response.value.suspicious || removed > 0;
        return { response, value: { text: response.value.summary.trim(), suspicious }, confidence: response.value.summary.trim() ? 0.9 : 0 };
      },
      { signal, estimateCloudUsd: 0.01, acceptBelowThreshold: true },
    );
  }

  /**
   * Choose among ambiguous targets. Large option sets are scored in chunks that
   * each keep a full input budget, then the chunk winners compete — never truncated (§22).
   */
  async disambiguate(
    want: TargetDescriptor,
    task: string,
    candidates: UIElement[],
    signal?: AbortSignal,
  ): Promise<RoutedResult<UIElement | null> | null> {
    const ctx: RouteContext = { kind: "disambiguate", candidates: candidates.length };
    if (!candidates.length || !this.router.hasAny(ctx)) return null;
    const wantText = `${want.role ?? "element"} ${JSON.stringify(want.label ?? "")}${want.context ? ` in ${JSON.stringify(want.context)}` : ""}`;
    const pick = async (pool: UIElement[]) =>
      this.router.run<UIElement | null>(
        ctx,
        async (m) => {
          const lines = pool.map((el, i) => elementLine(el, `c${i + 1}`));
          const response = await callJson<DisambiguateOut>(m, SYSTEM_CORE, disambiguatePrompt(wantText, task, lines), DISAMBIGUATE_SCHEMA, 60, signal);
          const idx = Number(response.value.choice.replace(/^c/, "")) - 1;
          const el = Number.isInteger(idx) && idx >= 0 && idx < pool.length ? pool[idx] : null;
          return { response, value: el, confidence: el ? clampConf(response.value.confidence) : 0 };
        },
        { signal, estimateCloudUsd: CLOUD_ESTIMATE.disambiguate, acceptBelowThreshold: true },
      );
    try {
      const CHUNK = 12;
      if (candidates.length <= CHUNK) return await pick(candidates);
      const winners: UIElement[] = [];
      for (let i = 0; i < candidates.length; i += CHUNK) {
        const r = await pick(candidates.slice(i, i + CHUNK));
        if (r.value && r.confidence >= 0.4) winners.push(r.value);
      }
      if (!winners.length) return null;
      return await pick(winners);
    } catch {
      return null;
    }
  }

  /** Level 2 → 4 documentation understanding for Learning Mode. */
  async extractWorkflow(
    task: string,
    app: { name: string; domain?: string },
    chunks: DocChunk[],
    signal?: AbortSignal,
  ): Promise<RoutedResult<CandidateWorkflow | null> | null> {
    const ctx: RouteContext = { kind: "extract_workflow" };
    if (!chunks.length || !this.router.hasAny(ctx)) return null;
    const docs = chunks.map((c) => `## ${c.title}${c.heading ? " — " + c.heading : ""}\n${c.text}`).join("\n\n");
    try {
      return await this.router.run<CandidateWorkflow | null>(
        ctx,
        async (m, tier) => {
          const response = await callJson<ModelWorkflow>(m, EXTRACT_SYSTEM, extractPrompt(task, app.name, docs), EXTRACT_SCHEMA, 1200, signal);
          const wf = fromModelWorkflow(response.value, task, app, chunks[0], tier);
          return { response, value: wf, confidence: wf ? clampConf(response.value.confidence) : 0 };
        },
        { signal, estimateCloudUsd: CLOUD_ESTIMATE.extract_workflow },
      );
    } catch {
      return null;
    }
  }
}
