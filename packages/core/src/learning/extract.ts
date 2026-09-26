import type {
  Action,
  CandidateStep,
  CandidateWorkflow,
  Expectation,
  ModelTier,
  ResultReport,
  Role,
  SkillParam,
} from "../types.js";
import type { DocChunk } from "./sources.js";
import { filterToScope, detectInjection } from "./scope.js";
import { labelSimilarity, normalize, tokenize } from "../util/text.js";

/**
 * Candidate workflow extraction (§20.4). Level 0 first: a deterministic parser
 * for procedure-style documentation (numbered steps with bold UI labels). When
 * that is not enough, the Level 2/4 model path produces the same structure.
 * Both paths go through the same scope filter.
 */

const LABEL = String.raw`(?:\*\*|["“‘'\x60])(.+?)(?:\*\*|["”’'\x60])`;
const ROLE_SUFFIX = String.raw`(?:\s+(?:button|link|tab|menu(?:\s+item)?|module|item|option|icon|field|box|list|dropdown|checkbox|drop-down))?`;

export function snakeCase(s: string): string {
  return (
    normalize(s)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 40) || "value"
  );
}

const VERB_GERUND: Record<string, string> = {
  apply: "Applying",
  submit: "Submitting",
  save: "Saving",
  create: "Creating",
  search: "Searching",
  run: "Running",
  send: "Sending",
  update: "Updating",
  filter: "Filtering",
  export: "Exporting",
  resolve: "Resolving",
  close: "Closing",
  assign: "Assigning",
};

/** "Apply filter" → "Applying the filter now." (only for action-verb buttons). */
export function sayForPress(label: string): string | undefined {
  const words = label.trim().split(/\s+/);
  const verb = words[0]?.toLowerCase();
  const g = verb ? VERB_GERUND[verb] : undefined;
  if (!g) return undefined;
  const rest = words.slice(1).join(" ").toLowerCase();
  return rest ? `${g} the ${rest} now.` : `${g} now.`;
}

function isLiteralValue(phrase: string): string | null {
  const m = phrase.match(new RegExp(`^${LABEL}$`));
  return m ? m[1] : null;
}

/** Parse a single documented step into a typed action. Returns null if the line is not an actionable step. */
export function parseDocStep(line: string): { action: Action; param?: SkillParam; say?: string } | null {
  const t = line.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, "").trim().replace(/\.$/, "");
  let m: RegExpMatchArray | null;

  // Select **High** in/from **Priority**
  if ((m = t.match(new RegExp(`^(?:select|choose|pick)\\s+${LABEL}\\s+(?:in|from|for|as)\\s+(?:the\\s+)?${LABEL}${ROLE_SUFFIX}`, "i")))) {
    return { action: { name: "select", target: { label: m[2] }, args: { option: m[1] }, description: `Choose “${m[1]}” in “${m[2]}”` } };
  }
  // In **Priority**, select **High**
  if ((m = t.match(new RegExp(`^(?:in|under|from)\\s+(?:the\\s+)?${LABEL}${ROLE_SUFFIX},?\\s+(?:select|choose|pick)\\s+${LABEL}`, "i")))) {
    return { action: { name: "select", target: { label: m[1] }, args: { option: m[2] }, description: `Choose “${m[2]}” in “${m[1]}”` } };
  }
  // Set **State** to **Unresolved**
  if ((m = t.match(new RegExp(`^(?:set|change|switch)\\s+(?:the\\s+)?${LABEL}${ROLE_SUFFIX}\\s+to\\s+${LABEL}`, "i")))) {
    return {
      action: { name: "set_text", target: { label: m[1] }, args: { text: m[2], option: m[2] }, description: `Set “${m[1]}” to “${m[2]}”` },
    };
  }
  // Enter <value> in/into **Field**
  if ((m = t.match(new RegExp(`^(?:type|enter|fill in|write|provide|add|put|input)\\s+(.+?)\\s+(?:in|into|in to|on)\\s+(?:the\\s+)?${LABEL}${ROLE_SUFFIX}`, "i")))) {
    return textStep(m[2], m[1]);
  }
  // In **Field**, enter <value>
  if ((m = t.match(new RegExp(`^(?:in|under)\\s+(?:the\\s+)?${LABEL}${ROLE_SUFFIX},?\\s+(?:type|enter|write|provide|describe|add)\\s+(.+)$`, "i")))) {
    return textStep(m[1], m[2]);
  }
  // Check **Urgent**
  if ((m = t.match(new RegExp(`^(?:check|tick|enable|turn on)\\s+(?:the\\s+)?${LABEL}`, "i")))) {
    return { action: { name: "press", target: { label: m[1], role: "checkbox" }, args: { checked: true }, description: `Check “${m[1]}”` } };
  }
  if ((m = t.match(new RegExp(`^(?:uncheck|untick|disable|turn off)\\s+(?:the\\s+)?${LABEL}`, "i")))) {
    return { action: { name: "press", target: { label: m[1], role: "checkbox" }, args: { checked: false }, description: `Uncheck “${m[1]}”` } };
  }
  // Open / go to / navigate to **Incidents**
  if ((m = t.match(new RegExp(`^(?:open|go to|navigate to|switch to)\\s+(?:the\\s+)?${LABEL}`, "i")))) {
    return { action: { name: "press", target: { label: m[1], role: "link" }, args: {}, description: `Open “${m[1]}”` } };
  }
  // Click / press / select **Apply filter**
  if ((m = t.match(new RegExp(`^(?:click|press|tap|select|choose|hit|push)\\s+(?:on\\s+)?(?:the\\s+)?${LABEL}`, "i")))) {
    const role: Role = /\b(link|tab|menu|module)\b/i.test(t.slice(m[0].length, m[0].length + 20)) ? "link" : "button";
    return {
      action: { name: "press", target: { label: m[1], role }, args: {}, description: `Press “${m[1]}”` },
      say: sayForPress(m[1]),
    };
  }
  // Press Enter
  if ((m = t.match(/^(?:press|hit)\s+(?:the\s+)?`?(enter|return|escape|esc|tab)`?(?:\s+key)?/i))) {
    const k = m[1].toLowerCase();
    const command = k === "tab" ? "tab_next" : k === "escape" || k === "esc" ? "escape" : "enter";
    return { action: { name: "key_command", target: { focused: true }, args: { command }, description: `Press ${k}` } };
  }
  // Scroll down
  if ((m = t.match(/^scroll\s+(up|down)/i))) {
    return { action: { name: "scroll", args: { direction: m[1].toLowerCase() as "up" | "down", amount: 3 }, description: `Scroll ${m[1]}` } };
  }
  return null;
}

function textStep(fieldLabel: string, valuePhrase: string): { action: Action; param?: SkillParam } {
  const literal = isLiteralValue(valuePhrase.trim());
  if (literal !== null) {
    return {
      action: { name: "set_text", target: { label: fieldLabel, role: "textbox" }, args: { text: literal }, description: `Type “${literal}” into “${fieldLabel}”` },
    };
  }
  const name = snakeCase(fieldLabel);
  return {
    action: {
      name: "set_text",
      target: { label: fieldLabel, role: "textbox" },
      args: { text: `{{${name}}}` },
      description: `Fill in “${fieldLabel}”`,
    },
    param: { name, description: valuePhrase.replace(/^(a|an|the)\s+/i, "").trim(), required: true },
  };
}

/** Turn an example like "Showing 7 incidents" into a pattern with capture groups. */
export function generalizeExample(example: string): { pattern: string; groups: number } | null {
  let groups = 0;
  const parts = example.split(/(\b[A-Z]{2,}\d{3,}\b|\d+)/);
  const pattern = parts
    .map((p, i) => {
      if (i % 2 === 1) {
        groups++;
        return /[A-Z]/.test(p) ? "([A-Z]{2,}\\d{3,})" : "(\\d+)";
      }
      return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
    })
    .join("");
  return groups ? { pattern, groups } : null;
}

/** "find all unresolved high-priority tickets" → "unresolved high-priority tickets". */
export function objectPhrase(task: string): string | null {
  const m = task
    .trim()
    .replace(/[.!?]+$/, "")
    .match(/^(?:please\s+)?(?:find|show|list|get|count|search for|look up|how many|display)\s+(?:me\s+)?(?:all\s+|the\s+|every\s+|any\s+)*(.+?)(?:\s+in\s+[A-Z][\w ]*)?$/i);
  return m ? m[1].trim() : null;
}

interface ResultInfo {
  verify?: Expectation;
  report?: ResultReport;
}

export function resultFromLines(lines: string[], task: string): ResultInfo {
  for (const line of lines) {
    const m = line.match(/(?:shows?|displays?|appears?|reads?|you(?:'ll| will)? see|confirmation(?: such as| like)?|message(?: such as| like)?)\b[^"“]*["“](.+?)["”]/i);
    if (!m) continue;
    const example = m[1].trim();
    const gen = generalizeExample(example);
    if (!gen) return { verify: { kind: "text_present", text: example } };
    const isCount = gen.pattern.includes("(\\d+)") && !gen.pattern.includes("[A-Z]{2,}");
    const obj = objectPhrase(task);
    const template = isCount
      ? `I found {1} ${obj ?? example.replace(/\d+/, "").trim().replace(/^showing\s+/i, "")}.`
      : `${example.replace(/\b[A-Z]{2,}\d{3,}\b/, "{1}")}.`.replace(/\.\.$/, ".");
    return {
      verify: { kind: "text_matches", pattern: gen.pattern },
      report: { kind: "text_pattern", pattern: gen.pattern, template },
    };
  }
  return {};
}

interface Procedure {
  heading: string;
  lead: string;
  lines: string[];
  after: string[];
  chunk: DocChunk;
}

function proceduresIn(chunk: DocChunk): Procedure[] {
  const lines = chunk.text.split("\n");
  const out: Procedure[] = [];
  let heading = chunk.heading;
  let lastPlain = "";
  for (let i = 0; i < lines.length; i++) {
    const hm = lines[i].match(/^#{1,6}\s+(.*)$/);
    if (hm) {
      heading = hm[1];
      continue;
    }
    if (/^1[.)]\s/.test(lines[i])) {
      const steps: string[] = [];
      let j = i;
      let expected = 1;
      while (j < lines.length) {
        const sm = lines[j].match(/^(\d+)[.)]\s+(.*)$/);
        if (sm && Number(sm[1]) === expected) {
          steps.push(lines[j]);
          expected++;
          j++;
        } else if (lines[j].trim() === "" || /^\s*[-*]\s/.test(lines[j])) {
          j++;
          if (lines[j] && !/^\d+[.)]\s/.test(lines[j])) break;
        } else break;
      }
      const after: string[] = [];
      for (let k = j; k < Math.min(lines.length, j + 4); k++) {
        if (/^#{1,6}\s/.test(lines[k])) break;
        if (lines[k].trim()) after.push(lines[k]);
      }
      out.push({ heading, lead: lastPlain, lines: steps, after, chunk });
      i = j - 1;
      continue;
    }
    if (lines[i].trim()) lastPlain = lines[i];
  }
  return out;
}

function relevance(task: string, p: Procedure): number {
  const head = `${p.heading} ${p.lead}`;
  const t = new Set(tokenize(task));
  const h = tokenize(head);
  const overlap = h.filter((x) => t.has(x)).length / Math.max(1, Math.min(t.size, h.length));
  return Math.max(overlap, labelSimilarity(task, p.heading)) + p.chunk.score * 0.01;
}

/** Deterministic (Level 0) extraction from procedure-style documentation. */
export function extractDeterministic(
  task: string,
  app: { name: string; domain?: string },
  chunks: DocChunk[],
): CandidateWorkflow | null {
  const procs = chunks.flatMap(proceduresIn).map((p) => ({ p, score: relevance(task, p) }));
  procs.sort((a, b) => b.score - a.score);
  for (const { p, score } of procs) {
    if (score < 0.34) break;
    const steps: CandidateStep[] = [];
    const params: SkillParam[] = [];
    const discarded: { text: string; reason: string }[] = [];
    let unparsed = 0;
    for (const line of p.lines) {
      const instruction = line.replace(/^\d+[.)]\s+/, "").trim();
      const injected = detectInjection(instruction);
      if (injected) {
        discarded.push({ text: instruction, reason: `ignored: ${injected}` });
        continue;
      }
      const parsed = parseDocStep(line);
      if (!parsed) {
        // Result sentences inside the list ("The list shows …") are handled below; other lines are notes.
        if (!/\b(shows?|displays?|appears?|you(?:'ll| will)? see)\b/i.test(instruction)) unparsed++;
        continue;
      }
      if (parsed.param && !params.some((x) => x.name === parsed.param!.name)) params.push(parsed.param);
      steps.push({ instruction, action: parsed.action, ...(parsed.say ? { say: parsed.say } : {}) });
    }
    if (steps.length < 1 || unparsed > Math.max(1, p.lines.length * 0.3)) continue;
    const scoped = filterToScope(steps, task);
    const result = resultFromLines([...p.lines, ...p.after], task);
    // Scan the rest of the page for injected instructions too, so they are surfaced and logged.
    for (const line of [...p.after, p.lead]) {
      const why = line && detectInjection(line);
      if (why) discarded.push({ text: line, reason: `ignored: ${why}` });
    }
    if (!scoped.kept.length) continue;
    const usedParams = params.filter((prm) => scoped.kept.some((s) => (s.action.args.text ?? "").includes(`{{${prm.name}}}`)));
    return {
      app: { name: app.name, ...(app.domain ? { domain: app.domain } : {}) },
      intent: task.trim(),
      steps: scoped.kept,
      params: usedParams,
      verifyTask: result.verify ?? { kind: "screen_changed" },
      ...(result.report ? { report: result.report } : {}),
      source: { kind: "documentation", ref: p.chunk.ref, title: p.chunk.title || p.heading },
      discarded: [...discarded, ...scoped.discarded],
      extractedBy: "rules",
    };
  }
  return null;
}

// ───────────────────────────── Model-based extraction (Level 2 / 4) ─────────────────────────────

export interface ModelWorkflowStep {
  instruction: string;
  action: "press" | "set_text" | "select" | "key_command" | "scroll" | "check" | "uncheck";
  target_label: string;
  value: string;
  value_is_parameter: boolean;
  parameter_name: string;
}

export interface ModelWorkflow {
  relevant: boolean;
  confidence: number;
  steps: ModelWorkflowStep[];
  result_example: string;
  ignored_instructions: string[];
}

/** Map a model's extraction into a scoped candidate workflow. */
export function fromModelWorkflow(
  mw: ModelWorkflow,
  task: string,
  app: { name: string; domain?: string },
  chunk: DocChunk,
  tier: ModelTier,
): CandidateWorkflow | null {
  if (!mw.relevant || !mw.steps.length) return null;
  const steps: CandidateStep[] = [];
  const params: SkillParam[] = [];
  const discarded: { text: string; reason: string }[] = mw.ignored_instructions
    .filter(Boolean)
    .map((t) => ({ text: t, reason: "flagged by the model as not part of the procedure" }));
  for (const s of mw.steps) {
    const label = s.target_label.trim();
    if (!label && s.action !== "scroll" && s.action !== "key_command") continue;
    let action: Action;
    switch (s.action) {
      case "press":
        action = { name: "press", target: { label, role: "button" }, args: {}, description: `Press “${label}”` };
        break;
      case "check":
      case "uncheck":
        action = { name: "press", target: { label, role: "checkbox" }, args: { checked: s.action === "check" }, description: `${s.action === "check" ? "Check" : "Uncheck"} “${label}”` };
        break;
      case "select":
        action = { name: "select", target: { label }, args: { option: s.value }, description: `Choose “${s.value}” in “${label}”` };
        break;
      case "set_text": {
        if (s.value_is_parameter) {
          const name = snakeCase(s.parameter_name || label);
          if (!params.some((p) => p.name === name)) params.push({ name, description: s.value || label, required: true });
          action = { name: "set_text", target: { label, role: "textbox" }, args: { text: `{{${name}}}` }, description: `Fill in “${label}”` };
        } else {
          action = { name: "set_text", target: { label }, args: { text: s.value, option: s.value }, description: `Set “${label}” to “${s.value}”` };
        }
        break;
      }
      case "key_command":
        action = { name: "key_command", target: label ? { label } : { focused: true }, args: { command: "enter" }, description: "Press Enter" };
        break;
      case "scroll":
        action = { name: "scroll", args: { direction: "down", amount: 3 }, description: "Scroll down" };
        break;
      default:
        continue;
    }
    steps.push({ instruction: s.instruction || action.description || "", action, ...(action.name === "press" ? { say: sayForPress(label) } : {}) });
  }
  const scoped = filterToScope(steps, task);
  if (!scoped.kept.length) return null;
  const result = mw.result_example ? resultFromLines([`It shows "${mw.result_example}"`], task) : {};
  return {
    app: { name: app.name, ...(app.domain ? { domain: app.domain } : {}) },
    intent: task.trim(),
    steps: scoped.kept.map((s) => (s.say === undefined ? { instruction: s.instruction, action: s.action } : s)),
    params: params.filter((prm) => scoped.kept.some((s) => (s.action.args.text ?? "").includes(`{{${prm.name}}}`))),
    verifyTask: result.verify ?? { kind: "screen_changed" },
    ...(result.report ? { report: result.report } : {}),
    source: { kind: tier === "cloud" ? "cloud_synthesis" : "documentation", ref: chunk.ref, title: chunk.title || chunk.heading },
    discarded: [...discarded, ...scoped.discarded],
    extractedBy: tier,
  };
}

/** Heuristic single-parameter value from the request ("create an incident for X" → X). */
export function heuristicParamValue(task: string): string | null {
  const quoted = task.match(/["“']([^"”']{2,})["”']/);
  if (quoted) return quoted[1].trim();
  const m = task.match(/\b(?:for|about|saying|titled|called|named|regarding|:)\s+(.{3,})$/i);
  if (!m) return null;
  return m[1].trim().replace(/[.!?]+$/, "").replace(/^(that|the fact that)\s+/i, "");
}
