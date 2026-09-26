import type { Action, RiskLevel, SensitiveCategory, UIElement } from "../types.js";
import { normalize } from "../util/text.js";
import { riskRank } from "../types.js";

/**
 * Deterministic (Level 0) risk classification. No model is consulted:
 * the category of an action comes from its type, its target's role and label,
 * and the arguments. Model risk estimates are advisory only (§16 `risk`).
 */

const CATEGORY_PATTERNS: [SensitiveCategory, RegExp][] = [
  ["credential", /\b(password|passcode|passphrase|pin code|secret key|api key|2fa code|one[- ]time code|otp|security code|cvv|cvc)\b/],
  ["payment", /\b(pay|payment|purchase|buy( now)?|checkout|check out|place order|order now|subscribe|donate|transfer funds|send money|confirm payment|add to cart and pay)\b/],
  ["delete", /\b(delete|remove|erase|trash|discard|destroy|wipe|purge|empty (the )?(trash|bin)|clear all|permanently)\b/],
  ["external_message", /\b(send|reply|reply all|forward|post|share|invite|tweet|message (them|him|her)|email (it|them)|broadcast|notify all)\b/],
  ["account_change", /\b(change password|reset password|sign out of all|close account|deactivate|delete account|two[- ]factor|security settings|update billing|payment method|change email|verify (your )?(account|identity)|confirm (your )?(account|identity)|unlock (your )?account)\b/],
  ["data_export", /\b(export|download all|download (data|records|report)|backup all|dump|extract all)\b/],
  ["install", /\b(install|uninstall|update now|upgrade now|enable extension|add extension)\b/],
  ["permission_change", /\b(grant|allow access|give access|make admin|change role|add admin|share with everyone|permissions?)\b/],
  ["publish", /\b(publish|deploy|release|go live|make public|merge)\b/],
  ["submit", /\b(submit|create|confirm|approve|reject|resolve|close (the )?(incident|ticket|case|issue)|assign|save and close|place|book|register|sign up|apply changes)\b/],
];

/** Labels that look sensitive but are view-only operations. */
const SAFE_OVERRIDES = /\b(apply filters?|filter|search|sort|refresh|reload|preview|view|open|show|expand|collapse|next page|previous page|cancel|close dialog|back)\b/;

const CATEGORY_RISK: Record<SensitiveCategory, RiskLevel> = {
  credential: "critical",
  payment: "critical",
  permission_change: "critical",
  delete: "high",
  external_message: "high",
  account_change: "high",
  data_export: "high",
  install: "high",
  publish: "high",
  submit: "medium",
};

export function categoriesForText(text: string): SensitiveCategory[] {
  const t = normalize(text);
  if (!t) return [];
  const cats: SensitiveCategory[] = [];
  for (const [cat, re] of CATEGORY_PATTERNS) if (re.test(t)) cats.push(cat);
  if (cats.length && SAFE_OVERRIDES.test(t)) {
    // "Apply filter", "Search", "Cancel" etc. are not sensitive even if a word overlaps.
    const strong = cats.filter((c) => c === "delete" || c === "payment" || c === "credential");
    return strong;
  }
  return cats;
}

export interface RiskAssessment {
  risk: RiskLevel;
  categories: SensitiveCategory[];
  /** True if the action changes application state. */
  stateChanging: boolean;
}

function maxRisk(a: RiskLevel, b: RiskLevel): RiskLevel {
  return riskRank(a) >= riskRank(b) ? a : b;
}

export function assessRisk(action: Action, target?: UIElement): RiskAssessment {
  const cats = new Set<SensitiveCategory>();
  let risk: RiskLevel = "none";
  let stateChanging = false;
  const label = target ? `${target.label} ${target.description ?? ""}` : (action.target?.label ?? "");

  switch (action.name) {
    case "move_reflex_cursor":
    case "speak":
    case "ask_user":
      return { risk: "none", categories: [], stateChanging: false };
    case "hover":
    case "scroll":
      return { risk: "none", categories: [], stateChanging: false };
    case "press": {
      stateChanging = true;
      risk = "low";
      const isToggle = target && (target.role === "checkbox" || target.role === "switch" || target.role === "radio" || target.role === "tab");
      if (!isToggle) for (const c of categoriesForText(label)) cats.add(c);
      if (target?.role === "link" && !cats.size) risk = "low";
      break;
    }
    case "set_text": {
      stateChanging = true;
      risk = "low";
      if (target?.states.secret) cats.add("credential");
      else for (const c of categoriesForText(label)) if (c === "credential") cats.add(c);
      break;
    }
    case "select": {
      stateChanging = true;
      risk = "low";
      for (const c of categoriesForText(action.args.option ?? "")) if (c !== "submit") cats.add(c);
      break;
    }
    case "key_command": {
      stateChanging = true;
      risk = "low";
      const cmd = action.args.command;
      if (cmd === "submit" || cmd === "enter") {
        const isSearch =
          target?.role === "searchbox" ||
          target?.role === "combobox" ||
          /\bsearch|filter|find|query|url|address\b/.test(normalize(label));
        if (!isSearch) cats.add("submit");
      }
      if (cmd === "delete_backward") risk = "low";
      break;
    }
    case "open": {
      stateChanging = true;
      risk = "low";
      break;
    }
    case "type_text": {
      // Keystrokes delivered to one app (never global). Typing into a secret field is a credential.
      stateChanging = true;
      risk = "low";
      if (target?.states.secret) cats.add("credential");
      else for (const c of categoriesForText(label)) if (c === "credential") cats.add(c);
      // A trailing newline submits in most apps; treat it like pressing Enter.
      if (/[\r\n]$/.test(action.args.text ?? "") && target && target.role !== "searchbox" && !/\bsearch|address|url\b/.test(normalize(label))) cats.add("submit");
      break;
    }
    case "navigate":
      // Back / forward / reload only move through pages the user already visited.
      return { risk: "none", categories: [], stateChanging: false };
    case "trash_files":
      // Recoverable from the Trash, but still a deletion: always confirmed.
      return { risk: "high", categories: ["delete"], stateChanging: true };
  }
  for (const c of cats) risk = maxRisk(risk, CATEGORY_RISK[c]);
  return { risk, categories: [...cats], stateChanging };
}

export function isRiskAbove(risk: RiskLevel, ceiling: RiskLevel): boolean {
  return riskRank(risk) > riskRank(ceiling);
}

/** A plain-language, secret-free description of an action, for HUD and confirmations. */
export function describeAction(action: Action, target?: UIElement): string {
  const name = target?.label || action.target?.label || "the target";
  const q = (s: string) => `“${s}”`;
  switch (action.name) {
    case "press":
      return action.args.variant === "secondary" ? `Open the menu for ${q(name)}` : `Press ${q(name)}`;
    case "set_text": {
      if (target?.states.secret) return `Fill in ${q(name)}`;
      const t = action.args.text ?? "";
      return `Type ${q(t.length > 40 ? t.slice(0, 39) + "…" : t)} into ${q(name)}`;
    }
    case "select":
      return `Choose ${q(action.args.option ?? "")} in ${q(name)}`;
    case "key_command":
      if (action.args.command === "new_document") return "Create a new document";
      return `Send ${action.args.command} to ${q(name)}`;
    case "scroll":
      return `Scroll ${action.args.direction ?? "down"}${target ? ` in ${q(name)}` : ""}`;
    case "hover":
      return `Hover over ${q(name)}`;
    case "open":
      return action.args.url ? `Open ${action.args.url}${action.args.app ? ` in ${action.args.app}` : ""}` : `Open ${action.args.app ?? "the app"}`;
    case "type_text": {
      if (target?.states.secret) return `Type into ${q(name)}`;
      const t = (action.args.text ?? "").replace(/[\r\n]+$/, "");
      return `Type ${q(t.length > 40 ? t.slice(0, 39) + "…" : t)}${target ? ` into ${q(name)}` : ""}`;
    }
    case "navigate":
      return action.args.nav === "forward" ? "Go forward" : action.args.nav === "reload" ? "Reload the page" : "Go back";
    case "trash_files":
      return action.description ?? `Move ${action.args.paths?.length ?? 0} items to the Trash`;
    case "speak":
      return "Speak";
    case "ask_user":
      return action.args.question ?? "Ask you";
    case "move_reflex_cursor":
      return `Point at ${q(name)}`;
  }
}

/** Confirmation phrasing for sensitive steps (voice + HUD). */
export function confirmationPhrase(action: Action, target: UIElement | undefined, categories: SensitiveCategory[]): string {
  const label = target?.label || action.target?.label || "this";
  if (action.name === "trash_files") return `This will ${(action.description ?? "move the files to the Trash").replace(/^Move/, "move")}. You can restore them from the Trash. Continue?`;
  if (categories.includes("delete")) return `This will delete “${label}”. Continue?`;
  if (categories.includes("payment")) return `This will make a payment (“${label}”). Do you want me to go ahead?`;
  if (categories.includes("external_message")) return `The message is ready. Do you want me to send it?`;
  if (categories.includes("data_export")) return `This will export data (“${label}”). Continue?`;
  if (categories.includes("account_change")) return `This will change your account settings (“${label}”). Continue?`;
  if (categories.includes("install")) return `This will install or change software (“${label}”). Continue?`;
  if (categories.includes("permission_change")) return `This will change permissions (“${label}”). Continue?`;
  if (categories.includes("publish")) return `This will publish it (“${label}”). Do you want me to go ahead?`;
  if (categories.includes("submit")) {
    const verb = normalize(label) || "submit";
    const ctx = target?.context ? normalize(target.context) : "";
    return `Everything's ready. Do you want me to ${verb}${ctx && !verb.includes(ctx) ? ` the ${ctx}` : " it"}?`;
  }
  return `${describeAction(action, target)}. Should I go ahead?`;
}

const SECRET_FIELD = String.raw`(?:password|passcode|passphrase|pin|secret|token|api key|otp|one[- ]time code|security code|cvv|cvc)`;

/**
 * Remove secret values the user may have dictated ("type hunter2 into the password field",
 * "my PIN is 1234") before the instruction reaches logs, the HUD, voice or any model.
 * Reflex never handles plaintext credentials (§29), so the value is never needed.
 */
export function redactSecrets(text: string): string {
  let out = text.replace(
    new RegExp(String.raw`(\b(?:type|enter|fill in|put|write|input|use|paste)\s+)(["“'‘]?)(.+?)\2(\s+(?:in|into|as|for|in the|into the)\s+(?:the\s+|my\s+)?[^.;\n]*?\b${SECRET_FIELD}\b)`, "gi"),
    (_m, pre: string, q: string, _v: string, post: string) => `${pre}${q}[hidden]${q}${post}`,
  );
  out = out.replace(new RegExp(String.raw`(\b${SECRET_FIELD}\b\s*(?:is|=|:|was)\s*)(["“'‘]?)(\S+?)\2(?=[\s.,;!?]|$)`, "gi"), (_m, pre: string, q: string) => `${pre}${q}[hidden]${q}`);
  return out;
}
