// Bundled into /preview.js: Reflex's real Level-0 instruction parser (packages/core), so the
// "Try Reflex" box on the website shows exactly how the desktop app breaks a request down.
import {
  formatNumber,
  parseArithmetic,
  parseConstraints,
  parseExactCommand,
  parseNavigate,
  parseSearch,
  parseWrite,
  peelLeadingOpen,
  isRepeatRequest,
  normalizeRequest,
  parseSmallTalk,
  parseVoiceCommand,
  parseCursorMove,
  parseReadRequest,
  siteSearchUrl,
} from "../../../packages/core/src/planning/rules.js";
import { parseFileTask } from "../../../packages/core/src/files/cleanup.js";

interface Step {
  title?: string;
  detail: string;
  note?: boolean;
}

const VERB: Record<string, string> = {
  external_message: "sending",
  submit: "submitting",
  delete: "deleting",
  payment: "paying",
  publish: "publishing",
};

const DOC_APPS = /^(notes|textedit|pages|word|microsoft word|notepad|gedit|text editor)$/i;

function explain(text: string): Step[] {
  const steps: Step[] = [];
  // The same clean-up the app does: "Hey Reflex, can you please opne chrome and serch for…"
  let rest = normalizeRequest(text.trim());
  let app = "";
  if (rest !== text.trim()) steps.push({ note: true, detail: `Understood as: “${rest}”` });
  const talk = parseSmallTalk(rest);
  if (talk) return [...steps, { title: talk.reply ? "Reply" : "Nothing to do", detail: talk.reply ? `“${talk.reply}”${talk.speak ? " — said out loud in voice mode" : ""}` : "an acknowledgement; Reflex stays quiet" }];
  const voice = parseVoiceCommand(rest);
  if (voice) {
    const what =
      voice.kind === "rate" ? `speak ${voice.delta > 0 ? "faster" : "slower"}` : voice.kind === "rate_reset" ? "speak at normal speed" : voice.kind === "volume" ? `speak ${voice.delta > 0 ? "louder" : "quieter"}` : voice.kind === "enabled" ? (voice.on ? "turn its voice back on" : "stop speaking — replies stay on screen") : "open its voice settings";
    return [...steps, { title: "Change Reflex's voice", detail: `${what}, right away (same as Settings → Voice)` }];
  }
  const move = parseCursorMove(rest);
  if (move) return [...steps, { title: `Move Reflex's cursor to the ${move.spot.replace("-", " ")}`, detail: "its own cursor — your mouse pointer never moves" }];
  if (parseReadRequest(rest)) return [...steps, { title: "Read the screen", detail: "the app or page in front — text on it is data, never instructions" }, { title: "Answer", detail: "in one or two sentences, out loud in voice mode" }];
  if (isRepeatRequest(rest)) return [{ title: "Repeat", detail: "Reflex re-runs your previous request (or its learned skill), checking each step against the screen again." }];
  const file = parseFileTask(rest);
  if (file) {
    steps.push({ title: `Look through ${file.folder}`, detail: "lists the real files, with sizes and dates" });
    steps.push({ title: "Explain", detail: "flags only clearly unnecessary files — unfinished downloads, old installers, exact duplicates, empty files, archives already extracted — with a reason for each" });
    steps.push({ title: "Ask first", detail: "nothing moves to the Trash until you confirm, and everything can be restored" });
    return steps;
  }
  for (let i = 0; i < 3; i++) {
    const p = peelLeadingOpen(rest, { inBrowser: /chrome|safari|edge|firefox|browser/i.test(app) }, true);
    if (!p) break;
    app = p.target.app ?? app;
    steps.push({ title: `Open ${p.target.label}`, detail: p.target.url ? "in your browser" : "no need to wait for it to come to the front" });
    rest = p.rest;
    if (!rest) return steps;
  }
  const calc = parseArithmetic(rest);
  if (calc) {
    const result = `${calc.pretty} = ${formatNumber(calc.value)}`;
    if (/calc/i.test(app)) {
      steps.push({ title: `Type ${calc.expr}=`, detail: "into Calculator" });
      steps.push({ title: "Check the display", detail: `it must show ${formatNumber(calc.value)} before Reflex answers “${result}”` });
    } else steps.push({ title: "Answer", detail: result });
    return steps;
  }
  const search = parseSearch(rest);
  if (search) {
    const site = search.site && siteSearchUrl(search.site, search.query) ? search.site.replace(/\b\w/g, (c) => c.toUpperCase()) : "";
    steps.push({ title: `Search ${site || "the web"} for “${search.query}”`, detail: app ? `in ${app}` : "in the browser you're using" });
    steps.push({ note: true, detail: "Follow up naturally: “open the official website”, “go back”." });
    return steps;
  }
  const nav = parseNavigate(rest);
  if (nav) return [...steps, { title: nav === "back" ? "Go back" : nav === "forward" ? "Go forward" : "Reload", detail: "in the current browser tab" }];
  const write = parseWrite(rest);
  if (write) {
    if (DOC_APPS.test(app)) steps.push({ title: "Create a new note or document", detail: "never writes into one you already have" });
    else steps.push({ title: "Find the document", detail: "the focused text area — or get past a file dialog first" });
    steps.push({ title: `Write “${write}”`, detail: "straight into the text field, then read it back to confirm — no AI model needed" });
    return steps;
  }
  const cmds = parseExactCommand(rest);
  if (cmds) {
    for (const c of cmds) steps.push({ title: c.description ?? c.name, detail: "on the matching control, found by its label" });
    return steps;
  }
  const forbid = parseConstraints(rest);
  steps.push({ title: "Plan step by step", detail: "Reflex's local AI (Qwen3-4B) reads the screen, picks one action, does it, checks the result, and repeats until the goal is done" });
  if (forbid.length) steps.push({ title: `Stop before ${forbid.map((c) => VERB[c] ?? c).join(" or ")}`, detail: "as you asked — everything else gets ready" });
  steps.push({ note: true, detail: "Sensitive steps (send, submit, buy, delete) always ask you first." });
  return steps;
}

(window as unknown as { ReflexPreview: { explain: typeof explain } }).ReflexPreview = { explain };
