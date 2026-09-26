import type { Entitlements, PlanId } from "../types.js";

/**
 * Free vs Pro capability model (§4.1).
 *
 * Rule: everything that runs on the user's own machine is free and unrestricted — the task bar,
 * voice in and out, the Reflex cursor, local execution, Qwen3 local models, learned skills and
 * long-running tasks. Pro adds the optional cloud tier (the user's own API key, within their
 * spend budget) and cloud-assisted learning. Safety features (stop, confirmations, permission
 * kernel, audit) are never plan-gated.
 */
export const PLAN_ENTITLEMENTS: Record<PlanId, Entitlements> = {
  free: {
    plan: "free",
    voiceInput: true,
    voiceOutput: true,
    voiceSelection: true,
    wakePhrase: true,
    cloudReasoning: false,
    advancedLearning: false,
    maxSkills: Number.POSITIVE_INFINITY,
    maxTaskMinutesCap: 120,
    maxActionsPerTaskCap: 2000,
    perStepDesktopNotifications: true,
    notificationSounds: true,
    reflexLive: false,
  },
  pro: {
    plan: "pro",
    voiceInput: true,
    voiceOutput: true,
    voiceSelection: true,
    wakePhrase: true,
    cloudReasoning: true,
    advancedLearning: true,
    maxSkills: Number.POSITIVE_INFINITY,
    maxTaskMinutesCap: 120,
    maxActionsPerTaskCap: 2000,
    perStepDesktopNotifications: true,
    notificationSounds: true,
    reflexLive: false,
  },
};

export function entitlementsFor(plan: PlanId): Entitlements {
  return { ...PLAN_ENTITLEMENTS[plan] };
}

export interface PlanFeatureRow {
  feature: string;
  free: string;
  pro: string;
}

/** Human-readable comparison, shared by the desktop Account tab and the web portal pricing page. */
export const PLAN_COMPARISON: PlanFeatureRow[] = [
  { feature: "Task bar, chat context and Reflex cursor", free: "Yes", pro: "Yes" },
  { feature: "Local computer control (apps, browser, files)", free: "Yes", pro: "Yes" },
  { feature: "Local AI (Qwen3-0.6B / Qwen3-4B), works offline", free: "Yes", pro: "Yes" },
  { feature: "Voice in and out (on-device), selectable voices", free: "Yes", pro: "Yes" },
  { feature: "Learned skills", free: "Unlimited", pro: "Unlimited" },
  { feature: "Teach mode and Think mode", free: "Yes", pro: "Yes" },
  { feature: "Task runtime per task", free: "Up to 120 min / 2,000 actions", pro: "Up to 120 min / 2,000 actions" },
  { feature: "Learning from approved docs", free: "Local extraction", pro: "Local + cloud-assisted" },
  { feature: "Cloud reasoning with your own API key", free: "—", pro: "Yes, within your spend budget" },
  { feature: "Stop, confirmations, permission kernel, audit log", free: "Always included", pro: "Always included" },
];
