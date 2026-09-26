import type {
  Action,
  AutonomyBudget,
  PermissionVerdict,
  ScreenObservation,
  SensitiveCategory,
  UIElement,
} from "../types.js";
import { ACTION_NAMES, KEY_COMMANDS } from "../types.js";
import type { PermissionSettings } from "../settings.js";
import { assessRisk, describeAction, isRiskAbove } from "./risk.js";
import { sha256 } from "../util/misc.js";
import { normalize } from "../util/text.js";

export interface KernelContext {
  taskId: string;
  /** Monotonic per-task action sequence number; binds confirmations to exactly one action. */
  seq: number;
  observation: ScreenObservation;
  target?: UIElement;
  /** True while running a newly learned (not yet trusted) workflow for the first time. */
  firstRun: boolean;
  /** App permission granted for this task only ("allow once"). */
  appAllowedOnce: boolean;
  /** Categories the user ruled out for this task ("…but don't send it"). */
  forbidden?: SensitiveCategory[];
  /** The planner flagged this step as needing confirmation. Can only add a confirmation, never remove one. */
  modelWantsConfirmation?: boolean;
  /** The user only asked for information ("summarize…", "what is…"): state changes need confirmation. */
  informationalGoal?: boolean;
}

export interface KernelPolicy {
  permissions: PermissionSettings;
  budget: AutonomyBudget;
  /** Emergency / stop state. When true, everything that acts is blocked. */
  halted: boolean;
}

const MAX_TEXT = 10_000;

const CONSTRAINT_VERB: Record<SensitiveCategory, string> = {
  delete: "delete anything",
  payment: "pay or buy anything",
  external_message: "send it",
  account_change: "change account settings",
  submit: "submit it",
  credential: "enter credentials",
  data_export: "export data",
  install: "install anything",
  permission_change: "change permissions",
  publish: "publish it",
};

/** Key used for per-app permissions and budget app lists: domain for web surfaces, app name otherwise. */
export function appKey(obs: ScreenObservation): string {
  return normalize(obs.app.domain || obs.app.name);
}

export function appMatches(list: string[], obs: ScreenObservation): boolean {
  if (list.includes("*")) return true;
  const name = normalize(obs.app.name);
  const domain = normalize(obs.app.domain ?? "");
  return list.some((entry) => {
    const e = normalize(entry);
    if (!e) return false;
    if (e === name || e === domain) return true;
    return !!domain && (domain.endsWith("." + e) || domain === e);
  });
}

/**
 * The permission kernel (§29, Appendix A): deterministic, non-model code that
 * authorizes or blocks every action. Only this code can permit or block.
 * Learning never grants permission; model recommendations are ignored here.
 */
export class PermissionKernel {
  private confirmed = new Set<string>();
  private issued = new Map<string, string>();

  constructor(private readonly policy: () => KernelPolicy) {}

  static confirmationIdFor(taskId: string, seq: number, action: Action, target: UIElement | undefined, rule: string): string {
    const canonical = JSON.stringify({
      taskId,
      seq,
      rule,
      name: action.name,
      args: action.args,
      target: target ? { role: target.role, label: target.label, path: target.path } : action.target ?? null,
    });
    return "cf_" + sha256(canonical).slice(0, 24);
  }

  check(action: Action, ctx: KernelContext): PermissionVerdict {
    const policy = this.policy();
    const { target, observation } = ctx;
    const assessment = assessRisk(action, target);
    const base = { risk: assessment.risk, categories: assessment.categories };

    const block = (rule: string, reason: string, guideAllowed = true): PermissionVerdict => ({
      ...base,
      decision: "block",
      rule,
      reason,
      guideAllowed,
    });

    // 1. Validity: only typed primitives with validated arguments.
    if (!(ACTION_NAMES as readonly string[]).includes(action.name)) return block("policy.invalid_action", `Unknown action “${action.name}”.`, false);
    if (action.name === "key_command" && !(KEY_COMMANDS as readonly string[]).includes(action.args.command ?? "")) {
      return block("policy.invalid_key_command", `Keyboard command “${action.args.command}” is not in the allowed set.`, false);
    }
    // "new_document" goes to the current app's own File menu; every other key needs a validated element.
    if (action.name === "key_command" && !target && action.args.command !== "new_document") {
      return block("policy.untargeted_keys", "Keyboard commands must go to a specific validated element, never globally.", false);
    }
    if (action.name === "set_text") {
      if (typeof action.args.text !== "string") return block("policy.invalid_args", "No text to enter.", false);
      if (action.args.text.length > MAX_TEXT) return block("policy.text_too_long", "Text is too long to enter safely.", false);
      if (!target) return block("policy.untargeted_text", "Text must go into a specific validated field.", false);
      if (target && !target.states.editable && !target.capabilities.includes("set_text")) {
        return block("policy.not_editable", `“${target.label}” is not an editable field.`, false);
      }
    }
    if (action.name === "type_text") {
      if (typeof action.args.text !== "string" || !action.args.text) return block("policy.invalid_args", "No text to type.", false);
      if (action.args.text.length > MAX_TEXT) return block("policy.text_too_long", "Text is too long to type safely.", false);
      // Keystrokes go to one identified app (its focused element), never to the system as a whole.
      if (!target && !observation.app.pid && observation.backend !== "dom") {
        return block("policy.untargeted_text", "Typing needs a specific app to type into.", false);
      }
      const focused = target ?? observation.elements.find((e) => e.states.focused);
      if (focused?.states.secret) return block("policy.credential", "Reflex never types passwords or secrets. Please enter it yourself.");
    }
    if (action.name === "trash_files") {
      const paths = action.args.paths ?? [];
      if (!paths.length || paths.length > 5000 || paths.some((p) => typeof p !== "string" || !/^(\/|[A-Za-z]:\\)/.test(p))) {
        return block("policy.invalid_args", "No valid files to move.", false);
      }
    }
    if (action.name === "navigate" && !["back", "forward", "reload"].includes(action.args.nav ?? "")) {
      return block("policy.invalid_args", "Unknown navigation command.", false);
    }
    if ((action.name === "press" || action.name === "select" || action.name === "hover") && !target) {
      return block("policy.untargeted", "Actions must target a specific element.", false);
    }
    if (target && !target.states.enabled && assessment.stateChanging) {
      return block("policy.disabled_target", `“${target.label}” is disabled.`, false);
    }

    // 2. Non-acting primitives are always allowed.
    if (action.name === "move_reflex_cursor" || action.name === "speak" || action.name === "ask_user") {
      return { ...base, decision: "allow", rule: "policy.non_acting", reason: "Visual/voice/ask only.", guideAllowed: true };
    }

    // 3. Emergency stop.
    if (policy.halted) return block("policy.halted", "Reflex is stopped.", false);

    // View-only interactions do not change state; they are allowed even in read-only mode.
    if (!assessment.stateChanging) {
      return { ...base, decision: "allow", rule: "policy.view_only", reason: "View-only interaction.", guideAllowed: true };
    }

    // 3b. The user said not to do this kind of thing in this task ("prepare it but don't send it").
    const ruledOut = assessment.categories.filter((c) => ctx.forbidden?.includes(c));
    if (ruledOut.length) {
      return block("task.constraint", `You asked me not to ${CONSTRAINT_VERB[ruledOut[0]]}, so I stopped before this step.`, false);
    }

    // 4. Read-only by default until the user grants action permission.
    if (policy.permissions.mode === "read_only") {
      return block(
        "policy.read_only",
        "Reflex is in read-only mode. Turn on “Let Reflex act” in Settings → Permissions, or do this step yourself.",
      );
    }

    // 5. Per-application permission.
    const key = appKey(observation);
    const appDecision = policy.permissions.apps[key] ?? policy.permissions.apps[normalize(observation.app.name)];
    if (appDecision === "deny") return block("policy.app_denied", `You haven't allowed Reflex to act in ${observation.app.name}.`);

    // 6. Autonomy budget: allowed apps.
    if (!appMatches(policy.budget.allowedApps, observation)) {
      return block("budget.app", `${observation.app.name} is outside your autonomy budget's allowed apps.`);
    }

    // 7. Credentials are never handled by Reflex.
    if (assessment.categories.includes("credential")) {
      return block("policy.credential", "Reflex never types passwords or secrets. Please enter it yourself.");
    }

    // 8. Autonomy budget: risk ceiling.
    if (isRiskAbove(assessment.risk, policy.budget.maxRiskLevel)) {
      return block(
        "budget.risk",
        `This step is ${assessment.risk} risk, above your autonomy budget (${policy.budget.maxRiskLevel}). You can do it yourself.`,
      );
    }

    // 9. `open` URLs must be on the allowlist; otherwise confirm.
    if (action.name === "open" && action.args.url) {
      let host = "";
      try {
        host = new URL(action.args.url).hostname.toLowerCase();
      } catch {
        return block("policy.invalid_url", "That address is not a valid URL.", false);
      }
      const allowed = policy.permissions.openDomains.some((d) => host === d || host.endsWith("." + d)) ||
        policy.permissions.approvedSources.some((s) => {
          if (s.kind !== "url_prefix" || !s.enabled) return false;
          try {
            return new URL(s.value).hostname.toLowerCase() === host;
          } catch {
            return false;
          }
        });
      // A site the user named themselves ("go to GitHub", "search for Apple") is their instruction;
      // addresses proposed by a model (possibly influenced by page content) are confirmed first.
      if (!allowed && action.origin !== "user") return this.confirm(action, ctx, base, "policy.open_unlisted", `Open ${host}? It isn't on your allowed list.`);
    }

    // 10. App permission not yet granted: ask once (allow once / always / deny).
    // Opening an app or website doesn't act inside the app currently in front, so it isn't asked for.
    if (action.name !== "open" && appDecision !== "allow" && !ctx.appAllowedOnce) {
      return this.confirm(action, ctx, base, "policy.app_permission", `Allow Reflex to act in ${observation.app.name}?`);
    }

    // 11. Sensitive actions: confirmation every time, never reused.
    if (assessment.categories.length) {
      return this.confirm(
        action,
        ctx,
        base,
        `policy.sensitive.${assessment.categories[0]}`,
        `${describeAction(action, target)} — needs your confirmation.`,
      );
    }

    // 11a. A password field is on screen: pressing buttons may submit credentials — confirm first.
    if (action.name === "press" && observation.elements.some((e) => e.states.secret && e.states.visible !== false) && target && !["checkbox", "switch", "radio", "tab", "link"].includes(target.role)) {
      return this.confirm(action, ctx, { risk: "medium", categories: [...new Set([...base.categories, "submit" as const])] }, "policy.credential_form", `Press “${target.label}”? A password field is on this screen.`);
    }

    // 11a'. The user only asked a question; changing anything wasn't part of it.
    // Following a link is how questions get answered; buttons, typing and submitting are not.
    if (ctx.informationalGoal && assessment.stateChanging && action.name !== "open" && !(action.name === "press" && target?.role === "link")) {
      return this.confirm(action, ctx, base, "task.informational", `You asked for information, but the next step would ${describeAction(action, target).replace(/^\w/, (c) => c.toLowerCase())}. Should I?`);
    }

    // 11b. The planner thinks this needs a confirmation: models can add caution, never remove it.
    if (ctx.modelWantsConfirmation) {
      return this.confirm(action, ctx, base, "policy.model_caution", `${describeAction(action, target)} — needs your confirmation.`);
    }

    // 11c. Confirmation policy "every change": the user wants to approve every state-changing step.
    if (policy.permissions.confirmPolicy === "every_change") {
      return this.confirm(action, ctx, base, "policy.confirm_every_change", `${describeAction(action, target)}?`);
    }

    // 12. First run of a newly learned workflow: confirm state-changing steps.
    if (ctx.firstRun && policy.permissions.confirmFirstRunSteps) {
      const lowRisk = assessment.risk === "none" || assessment.risk === "low";
      if (!(policy.permissions.firstRunSkipLowRisk && lowRisk)) {
        return this.confirm(action, ctx, base, "learning.first_run", `${describeAction(action, target)} (first run of a new workflow).`);
      }
    }

    return { ...base, decision: "allow_with_logging", rule: "policy.allowed", reason: "Allowed by policy.", guideAllowed: true };
  }

  private confirm(
    action: Action,
    ctx: KernelContext,
    base: Pick<PermissionVerdict, "risk" | "categories">,
    rule: string,
    reason: string,
  ): PermissionVerdict {
    // The rule is part of the id, so approving one kind of confirmation (e.g. app permission)
    // can never satisfy a different one (e.g. a sensitive submit) for the same step.
    const id = PermissionKernel.confirmationIdFor(ctx.taskId, ctx.seq, action, ctx.target, rule);
    if (this.confirmed.has(id)) {
      return { ...base, decision: "allow_with_logging", rule: `${rule}.confirmed`, reason: "Confirmed by you for this step.", guideAllowed: true, confirmationId: id };
    }
    this.issued.set(id, rule);
    return { ...base, decision: "confirm", rule, reason, guideAllowed: true, confirmationId: id };
  }

  /** Record the user's approval for exactly one issued confirmation. */
  approve(confirmationId: string): boolean {
    if (!this.issued.has(confirmationId)) return false;
    this.issued.delete(confirmationId);
    this.confirmed.add(confirmationId);
    return true;
  }

  /**
   * Consume an approval when the action executes. A confirmation can be used once;
   * it is never blanket approval for later actions.
   */
  consume(confirmationId: string | undefined): void {
    if (confirmationId) this.confirmed.delete(confirmationId);
  }

  /** Drop all outstanding confirmations (task end, stop). */
  reset(): void {
    this.confirmed.clear();
    this.issued.clear();
  }
}
