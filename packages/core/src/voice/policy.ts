import type { Verbosity } from "../settings.js";
import { clip, tokenize } from "../util/text.js";

/**
 * Speech policy (§8). Reflex speaks only when it has to: a question or confirmation the user must
 * answer, a problem that stopped the task, or an answer the user asked for. It never narrates what it
 * is doing or what it just did ("I'll take care of that", "Opened Notes and typed hi", "Done") — the
 * cursor and the reply panel show that. It never reads credentials, secrets or policy-sensitive content aloud.
 */

export type SpeechEvent =
  | { kind: "confirmation"; phrase: string }
  | { kind: "app_permission"; app: string }
  | { kind: "ask"; question: string }
  | { kind: "blocked"; reason: string }
  | { kind: "failed"; reason: string }
  /** The user performs this step (Guide mode or Teach mode). */
  | { kind: "guide"; description: string }
  /** Teach mode's explanation of the next step. */
  | { kind: "teach"; say: string }
  /** Information the user asked for (an answer, a summary, what was found). */
  | { kind: "answer"; text: string };

/** Events that need the user: spoken at every verbosity. */
const NEEDED: ReadonlySet<SpeechEvent["kind"]> = new Set(["confirmation", "app_permission", "ask", "blocked", "failed", "guide"]);

const SECRET_RE = /\b(password|passcode|secret|token|api key|pin)\b\s*[:=]?\s*\S+/gi;

/** Remove anything that looks like a secret value from text that may be spoken. */
export function redactForSpeech(text: string): string {
  return text.replace(SECRET_RE, (m) => m.split(/[:=\s]/)[0] + " [hidden]");
}

/** The first sentence only: spoken problems stay short; the panel shows the full text. */
function firstSentence(text: string): string {
  const m = text.trim().match(/^(.+?[.!?])(\s|$)/);
  return (m ? m[1] : text).trim();
}

export function sentenceFor(ev: SpeechEvent, verbosity: Verbosity): string | null {
  // Minimal: only what the user must respond to or know went wrong.
  if (verbosity === "minimal" && !NEEDED.has(ev.kind)) return null;
  let s: string;
  switch (ev.kind) {
    case "confirmation":
      s = ev.phrase;
      break;
    case "app_permission":
      s = `Can I work in ${ev.app}?`;
      break;
    case "ask":
      s = ev.question;
      break;
    case "blocked":
    case "failed":
      s = firstSentence(ev.reason);
      break;
    case "guide":
      s = `Please ${ev.description.charAt(0).toLowerCase()}${ev.description.slice(1)} yourself.`;
      break;
    case "teach":
      s = ev.say;
      break;
    case "answer":
      s = ev.text;
      break;
  }
  s = s.trim();
  return s ? clip(redactForSpeech(s), 220) : null;
}

/**
 * True when a transcript is Reflex's own voice picked up by the microphone: (almost) all of its words
 * come from something Reflex just said, and it isn't longer than that. A reply that repeats a few words
 * of Reflex's question ("yes, send it") still counts as the user speaking.
 */
export function isEchoOf(heard: string, said: string): boolean {
  const h = tokenize(heard, true);
  const s = tokenize(said, true);
  if (!h.length || !s.length || h.length > s.length + 2) return false;
  const vocab = new Set(s);
  return h.filter((w) => vocab.has(w)).length / h.length >= 0.8;
}
