import type { Entitlements, PlanId } from "../types.js";

/**
 * Capability model (§4.1). Reflex is free and open source: every plan id grants everything —
 * the task bar, voice, the Reflex cursor, local execution, local models, learned skills,
 * long-running tasks, and the optional cloud tier with the user's own key for any compatible API
 * (within their spend budget). "pro" is kept only so older settings and licenses still parse.
 * Safety features (stop, confirmations, permission kernel, audit) are never gated.
 */
export const PLAN_ENTITLEMENTS: Record<PlanId, Entitlements> = {
  free: {
    plan: "free",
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
  { feature: "Local AI models, works offline, free download", free: "Yes", pro: "Yes" },
  { feature: "Voice in and out (on-device), selectable voices", free: "Yes", pro: "Yes" },
  { feature: "Learned skills", free: "Unlimited", pro: "Unlimited" },
  { feature: "Teach mode and Think mode", free: "Yes", pro: "Yes" },
  { feature: "Task runtime per task", free: "Up to 120 min / 2,000 actions", pro: "Up to 120 min / 2,000 actions" },
  { feature: "Learning from approved docs", free: "Local + cloud-assisted", pro: "Local + cloud-assisted" },
  { feature: "Cloud reasoning with your own key, any compatible API", free: "Yes, within your spend budget", pro: "Yes, within your spend budget" },
  { feature: "Stop, confirmations, permission kernel, audit log", free: "Always included", pro: "Always included" },
];
