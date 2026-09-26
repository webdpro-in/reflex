import type {
  Action,
  CandidateWorkflow,
  Expectation,
  RiskLevel,
  ScreenObservation,
  SensitiveCategory,
  Skill,
  SkillParam,
  SkillSourceKind,
  SkillStep,
  UIElement,
} from "../types.js";
import { describeElement } from "../targeting/match.js";
import type { Role } from "../types.js";
import { normalize } from "../util/text.js";

export interface ExecutedStep {
  action: Action;
  element?: UIElement;
  observation: ScreenObservation;
  /** Observation after the step verified (used to derive a concrete post-condition). */
  after?: ScreenObservation;
  verify: Expectation;
  risk: RiskLevel;
  categories: SensitiveCategory[];
  say?: string;
}

const LANDMARK_ROLES: ReadonlySet<Role> = new Set<Role>(["heading", "dialog", "textbox", "searchbox", "combobox", "button", "tab", "alert"]);

/**
 * Upgrade a generic "screen changed" check to a concrete post-condition observed on the
 * first successful run (an element that appeared), so replays verify something specific.
 */
export function strengthenVerify(exp: Expectation, before: ScreenObservation, after: ScreenObservation | undefined): Expectation {
  if (!after || exp.kind !== "screen_changed") return exp;
  const key = (e: UIElement) => `${e.role}|${normalize(e.label)}`;
  const had = new Set(before.elements.map(key));
  const appeared = after.elements.filter((e) => LANDMARK_ROLES.has(e.role) && e.label && !/\d/.test(e.label) && !had.has(key(e)));
  const pick = appeared.find((e) => e.role === "heading" || e.role === "dialog") ?? appeared[0];
  if (!pick) return exp;
  return { kind: "any", of: [{ kind: "screen_changed" }, { kind: "element_present", target: { role: pick.role, label: pick.label } }] };
}

/** Replace per-run values with `{{param}}` so nothing personal is stored in the skill. */
export function templatize(text: string, params: Record<string, string>): string {
  let out = text;
  const entries = Object.entries(params)
    .filter(([, v]) => v && v.trim().length >= 2)
    .sort((a, b) => b[1].length - a[1].length);
  for (const [name, value] of entries) {
    const esc = value.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(esc, "gi"), `{{${name}}}`);
  }
  return out;
}

function templatizeExpectation(exp: Expectation, params: Record<string, string>): Expectation {
  switch (exp.kind) {
    case "value_equals":
      return { ...exp, value: templatize(exp.value, params) };
    case "text_present":
    case "text_absent":
      return { ...exp, text: templatize(exp.text, params) };
    case "all":
    case "any":
      return { ...exp, of: exp.of.map((e) => templatizeExpectation(e, params)) };
    default:
      return exp;
  }
}

export function normalizeIntent(task: string): string {
  return normalize(task).replace(/^(please|can you|could you|reflex)\s+/, "").trim();
}

/**
 * Build a trusted skill from a workflow that completed with verified outcomes (§20.8).
 * Only called after every step and the whole-task check verified.
 */
export function buildSkill(args: {
  task: string;
  app: ScreenObservation["app"];
  candidate?: CandidateWorkflow;
  executed: ExecutedStep[];
  params: Record<string, string>;
  paramDefs: SkillParam[];
  sourceKind: SkillSourceKind;
  sourceRef?: string;
  verifyTask: Expectation;
  report?: Skill["report"];
  now: number;
}): Omit<Skill, "id" | "createdAt" | "updatedAt" | "schemaVersion"> {
  const { params } = args;
  const steps: SkillStep[] = args.executed.map((e, i) => {
    const action: Action = { ...e.action, args: { ...e.action.args } };
    if (action.args.text !== undefined) action.args.text = templatize(action.args.text, params);
    if (action.args.option !== undefined) action.args.option = templatize(action.args.option, params);
    if (e.element) {
      const desc = describeElement(e.element, e.observation);
      if (desc.label) desc.label = templatize(desc.label, params);
      action.target = desc;
    }
    delete action.confidence;
    return {
      id: `s${i + 1}`,
      action,
      risk: e.risk,
      categories: e.categories,
      verify: templatizeExpectation(strengthenVerify(e.verify, e.observation, e.after), params),
      ...(e.element?.bounds ? { visualHint: { boundsHint: { ...e.element.bounds } } } : {}),
      ...(e.say ? { say: e.say } : {}),
    };
  });
  // "for the {{x}}" → "for {{x}}": the article belongs to the value the user will say next time.
  const phrasing = templatize(args.task.trim(), params).replace(/\b(the|a|an)\s+(\{\{\w+\}\})/gi, "$2");
  const usedParams = args.paramDefs.filter((p) => steps.some((s) => JSON.stringify(s.action).includes(`{{${p.name}}}`)));
  const appName = args.app.name;
  return {
    name: `${appName}: ${phrasing.replace(/\{\{(\w+)\}\}/g, "<$1>")}`.slice(0, 120),
    app: {
      name: appName,
      ...(args.app.domain ? { domain: args.app.domain } : {}),
      ...(args.app.bundleId ? { bundleId: args.app.bundleId } : {}),
      ...(args.app.version ? { version: args.app.version } : {}),
    },
    intent: { label: phrasing, normalized: normalizeIntent(phrasing), examples: [phrasing] },
    params: usedParams,
    steps,
    verifyTask: templatizeExpectation(args.verifyTask, params),
    ...(args.report ? { report: args.report } : {}),
    failures: [],
    confidence: 0.75,
    successCount: 1,
    failureCount: 0,
    lastSuccessAt: args.now,
    lastUsedAt: args.now,
    source: { kind: args.sourceKind, ...(args.sourceRef ? { ref: args.sourceRef } : {}), learnedAt: args.now },
    enabled: true,
  };
}
