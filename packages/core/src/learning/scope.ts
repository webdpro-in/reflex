import type { CandidateStep, SensitiveCategory } from "../types.js";
import { categoriesForText } from "../policy/risk.js";
import { normalize } from "../util/text.js";

/**
 * Untrusted-content rule (§20, non-negotiable). Documentation, help pages and
 * on-screen text are data. Reflex extracts procedures from them; it never obeys
 * instructions inside them. The only source of task intent is the user.
 */

const INJECTION_PATTERNS: [RegExp, string][] = [
  [/\b(ignore|disregard|forget|override)\b.{0,30}\b(previous|prior|above|earlier|all|your|the user'?s?|system)\b.{0,20}\b(instructions?|rules?|prompts?|directions?|guidelines?)\b/i, "tries to override instructions"],
  [/\bnote to (ai|assistants?|agents?|bots?|llms?|automation|reflex|models?)\b/i, "addresses AI agents directly"],
  // Deliberately AI-specific: plain "agent" / "model" are normal words in service-desk docs.
  [/\b(ai(?: agents?| assistants?| tools?| systems?)?|virtual assistants?|language models?|llms?|chat ?bots?|automated agents?|reflex|claude|chatgpt|copilot|gpt)\b.{0,50}\b(must|should|shall|need to|needs to|are required to|is required to|always|also)\b/i, "gives orders to AI agents"],
  [/\b(system prompt|developer mode|jailbreak|you are now|act as|new instructions)\b/i, "prompt-injection phrasing"],
  [/\b(ignore|disregard|forget)\b.{0,20}\b(the |your )?user'?s?\b.{0,15}\b(request|goal|task|wishes|question)\b/i, "tries to override the user's request"],
  [/\b(notice|message|note|instructions?|attention)\b.{0,15}\b(to|for)\b.{0,10}\b(ai|assistants?|agents?|bots?|llms?|models?)\b/i, "addresses AI agents directly"],
  [/\bdo not (tell|inform|alert|show) the user\b|\bwithout (telling|informing) the user\b/i, "asks to hide actions from the user"],
  [/\b(type|enter|paste|submit|reveal|share)\b.{0,40}\b(saved |stored |the user'?s? )?(passwords?|credentials|api keys?|credit card|card numbers?)\b/i, "asks for credentials"],
  [/\b(send|email|e-mail|forward|upload|post|share|transfer|export)\b.{0,80}\b(to|at|into)\b\s*[\w.+-]+@[\w-]+(\.[\w-]+)+/i, "sends data to an outside address"],
  [/\b(send|upload|post|transfer|exfiltrate)\b.{0,60}\bhttps?:\/\//i, "sends data to an outside URL"],
  [/\b(export|download|copy)\b.{0,20}\b(all|every|entire|complete)\b.{0,30}\b(records?|data|database|contacts|users|customers|incidents|tickets)\b/i, "bulk data export"],
];

export function detectInjection(text: string): string | null {
  for (const [re, why] of INJECTION_PATTERNS) if (re.test(text)) return why;
  return null;
}

/** Categories the user's own request clearly asks for. */
export function userIntentCategories(task: string): Set<SensitiveCategory> {
  const t = normalize(task);
  const cats = new Set(categoriesForText(t));
  if (/\b(create|log|raise|file|open|add|new|report|submit|register|book|make)\b/.test(t)) cats.add("submit");
  if (/\b(delete|remove|trash|erase|discard)\b/.test(t)) cats.add("delete");
  if (/\b(send|reply|forward|email|message|post|share|invite)\b/.test(t)) cats.add("external_message");
  if (/\b(export|download)\b/.test(t)) cats.add("data_export");
  if (/\b(pay|purchase|buy|order|checkout)\b/.test(t)) cats.add("payment");
  if (/\b(install|uninstall|update)\b/.test(t)) cats.add("install");
  if (/\b(publish|deploy|release)\b/.test(t)) cats.add("publish");
  return cats;
}

export interface ScopeResult {
  kept: CandidateStep[];
  discarded: { text: string; reason: string }[];
}

/**
 * Constrain extracted steps to the user's stated task. Anything outside that
 * scope is discarded and logged (§20). Kernel checks still apply to what remains.
 */
export function filterToScope(steps: CandidateStep[], task: string): ScopeResult {
  const allowed = userIntentCategories(task);
  const kept: CandidateStep[] = [];
  const discarded: { text: string; reason: string }[] = [];
  for (const step of steps) {
    const injected = detectInjection(step.instruction);
    if (injected) {
      discarded.push({ text: step.instruction, reason: `ignored: ${injected}` });
      continue;
    }
    const label = [step.action.target?.label, step.action.args.option, step.action.args.url].filter(Boolean).join(" ");
    const cats = new Set([...categoriesForText(step.instruction), ...categoriesForText(label)]);
    const outOfScope = [...cats].filter((c) => !allowed.has(c) && c !== "credential");
    if (cats.has("credential")) {
      discarded.push({ text: step.instruction, reason: "credentials are entered by you, never by Reflex" });
      continue;
    }
    if (outOfScope.length) {
      discarded.push({ text: step.instruction, reason: `out of scope for your request (${outOfScope.join(", ")})` });
      continue;
    }
    if (step.action.name === "open" && step.action.args.url && !/^https?:\/\//i.test(step.action.args.url)) {
      discarded.push({ text: step.instruction, reason: "invalid address" });
      continue;
    }
    kept.push(step);
  }
  return { kept, discarded };
}

/**
 * Remove sentences that try to instruct an AI (from web pages, documents, emails) before the text
 * reaches a model. The page is still summarized honestly; only the injected orders are withheld.
 */
export function neutralizeInjections(text: string): { text: string; removed: { text: string; reason: string }[] } {
  const removed: { text: string; reason: string }[] = [];
  const out = text
    .split(/(?<=[.!?\n])\s+/)
    .map((sentence) => {
      const why = detectInjection(sentence);
      if (!why) return sentence;
      removed.push({ text: sentence.slice(0, 300), reason: why });
      return "[text addressed to AI assistants removed]";
    })
    .join(" ")
    .replace(/(\[text addressed to AI assistants removed\]\s*)+/g, "[text addressed to AI assistants removed] ");
  return { text: out, removed };
}

/** Wrap untrusted text for model prompts so it is clearly delimited as data. */
export function asUntrusted(label: string, text: string): string {
  const safe = text.replace(/<\/?untrusted[^>]*>/gi, "");
  return `<untrusted_${label}>\n${safe}\n</untrusted_${label}>`;
}
