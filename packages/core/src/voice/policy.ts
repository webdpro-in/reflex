import type { Verbosity } from "../settings.js";
import { clip } from "../util/text.js";

/**
 * Speech policy (§8). Reflex speaks at meaningful state changes only — one short
 * sentence each, never play-by-play — and never reads credentials, secrets or
 * policy-sensitive content aloud. Voice runs through the same logging path as actions.
 */

export type SpeechEvent =
  | { kind: "task_started" }
  | { kind: "skill_found"; app: string; intent: string }
  | { kind: "learning_started" }
  | { kind: "learning_found"; app: string; intent: string }
  | { kind: "learning_failed"; reason: string }
  | { kind: "step"; say: string }
  | { kind: "confirmation"; phrase: string }
  | { kind: "app_permission"; app: string }
  | { kind: "blocked"; reason: string }
  | { kind: "guide"; description: string }
  | { kind: "ask"; question: string }
  | { kind: "paused" }
  | { kind: "stopped" }
  | { kind: "completed"; result?: string }
  | { kind: "skill_saved" }
  | { kind: "failed"; reason: string };

/** Events spoken even at minimal verbosity (the user must hear them). */
const ALWAYS: ReadonlySet<SpeechEvent["kind"]> = new Set([
  "confirmation",
  "app_permission",
  "blocked",
  "guide",
  "ask",
  "completed",
  "failed",
  "stopped",
]);

const SECRET_RE = /\b(password|passcode|secret|token|api key|pin)\b\s*[:=]?\s*\S+/gi;

/** Remove anything that looks like a secret value from text that may be spoken. */
export function redactForSpeech(text: string): string {
  return text.replace(SECRET_RE, (m) => m.split(/[:=\s]/)[0] + " [hidden]");
}

export function sentenceFor(ev: SpeechEvent, verbosity: Verbosity): string | null {
  if (verbosity === "minimal" && !ALWAYS.has(ev.kind)) return null;
  let s: string | null;
  switch (ev.kind) {
    case "task_started":
      s = "I'll take care of that.";
      break;
    case "skill_found":
      s = `I know how to do this in ${ev.app}.`;
      break;
    case "learning_started":
      s = "I don't know this workflow yet. I'll check the documentation.";
      break;
    case "learning_found":
      s = `I found the ${ev.app} workflow.`;
      break;
    case "learning_failed":
      s = `I couldn't learn this from the documentation. ${ev.reason}`;
      break;
    case "step":
      s = ev.say;
      break;
    case "confirmation":
      s = ev.phrase;
      break;
    case "app_permission":
      s = `Can I work in ${ev.app}?`;
      break;
    case "blocked":
      s = `I need your help. ${ev.reason}`;
      break;
    case "guide":
      s = `Please ${ev.description.charAt(0).toLowerCase()}${ev.description.slice(1)} yourself. I'll continue after that.`;
      break;
    case "ask":
      s = ev.question;
      break;
    case "paused":
      s = "Paused.";
      break;
    case "stopped":
      s = "Stopped.";
      break;
    case "completed":
      s = ev.result ? `Done. ${ev.result}` : "Done.";
      break;
    case "skill_saved":
      s = "I'll remember how to do this.";
      break;
    case "failed":
      s = `I stopped. ${ev.reason}`;
      break;
  }
  return s ? clip(redactForSpeech(s), 220) : null;
}
