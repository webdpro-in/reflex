import type { Expectation, ResultReport, ScreenObservation, TargetDescriptor, UIElement } from "../types.js";
import { countMatching, resolveTarget } from "../targeting/match.js";
import { normalize, fillTemplate } from "../util/text.js";
import { sleep, throwIfAborted } from "../util/misc.js";

export interface VerifyResult {
  ok: boolean;
  detail: string;
}

function present(target: TargetDescriptor, obs: ScreenObservation): boolean {
  const r = resolveTarget({ ...target, ref: undefined, boundsHint: undefined }, obs);
  return !!r && r.confidence >= 0.72;
}

function haystack(obs: ScreenObservation): string {
  const parts = [obs.text, obs.window.title];
  for (const e of obs.elements) {
    parts.push(e.label);
    if (e.value && !e.states.secret) parts.push(e.value);
  }
  return normalize(parts.join(" \n "));
}

/** Evaluate one expectation against an observation. `before` enables change detection. */
export function evaluate(exp: Expectation, obs: ScreenObservation, before?: ScreenObservation): VerifyResult {
  switch (exp.kind) {
    case "none":
      return { ok: true, detail: "no change expected" };
    case "screen_changed":
      return before && before.fingerprint === obs.fingerprint
        ? { ok: false, detail: "screen did not change" }
        : { ok: true, detail: "screen changed" };
    case "element_present":
      return present(exp.target, obs)
        ? { ok: true, detail: `“${exp.target.label ?? exp.target.role}” is visible` }
        : { ok: false, detail: `“${exp.target.label ?? exp.target.role}” is not visible` };
    case "element_absent":
      return present(exp.target, obs)
        ? { ok: false, detail: `“${exp.target.label ?? exp.target.role}” is still visible` }
        : { ok: true, detail: `“${exp.target.label ?? exp.target.role}” is gone` };
    case "value_equals": {
      const r = resolveTarget({ ...exp.target, ref: undefined, boundsHint: undefined }, obs);
      if (!r) return { ok: false, detail: `field “${exp.target.label}” not found` };
      const el = r.element;
      if (el.states.secret) return { ok: true, detail: "secret field (value not read)" };
      const actual = normalize(el.value ?? "");
      const want = normalize(exp.value);
      return actual === want || (want.length > 0 && actual.includes(want) && el.role === "combobox")
        ? { ok: true, detail: `“${el.label}” = “${el.value ?? ""}”` }
        : { ok: false, detail: `“${el.label}” is “${el.value ?? ""}”, expected “${exp.value}”` };
    }
    case "state": {
      const r = resolveTarget({ ...exp.target, ref: undefined, boundsHint: undefined }, obs);
      if (!r) return { ok: false, detail: `“${exp.target.label}” not found` };
      const v = exp.state === "enabled" ? r.element.states.enabled : !!r.element.states[exp.state];
      return v === exp.value
        ? { ok: true, detail: `“${r.element.label}” ${exp.state}=${v}` }
        : { ok: false, detail: `“${r.element.label}” ${exp.state} is ${v}, expected ${exp.value}` };
    }
    case "text_present":
      return haystack(obs).includes(normalize(exp.text))
        ? { ok: true, detail: `found “${exp.text}”` }
        : { ok: false, detail: `“${exp.text}” not on screen` };
    case "text_absent":
      return haystack(obs).includes(normalize(exp.text))
        ? { ok: false, detail: `“${exp.text}” still on screen` }
        : { ok: true, detail: `“${exp.text}” not on screen` };
    case "text_matches": {
      let re: RegExp;
      try {
        re = new RegExp(exp.pattern, "i");
      } catch {
        return { ok: false, detail: "invalid pattern" };
      }
      const sources = [obs.text, obs.window.title, ...obs.elements.map((e) => e.label), ...obs.elements.map((e) => (e.states.secret ? "" : e.value ?? ""))];
      return sources.some((s) => s && re.test(s))
        ? { ok: true, detail: `matched /${exp.pattern}/` }
        : { ok: false, detail: `no text matches /${exp.pattern}/` };
    }
    case "url_contains":
      return (obs.url ?? "").toLowerCase().includes(exp.value.toLowerCase())
        ? { ok: true, detail: `URL contains ${exp.value}` }
        : { ok: false, detail: `URL is ${obs.url ?? "unknown"}` };
    case "title_contains":
      return normalize(obs.window.title).includes(normalize(exp.value))
        ? { ok: true, detail: `title contains “${exp.value}”` }
        : { ok: false, detail: `title is “${obs.window.title}”` };
    case "all": {
      for (const e of exp.of) {
        const r = evaluate(e, obs, before);
        if (!r.ok) return r;
      }
      return { ok: true, detail: "all conditions hold" };
    }
    case "any": {
      const results = exp.of.map((e) => evaluate(e, obs, before));
      const hit = results.find((r) => r.ok);
      return hit ?? { ok: false, detail: results.map((r) => r.detail).join("; ") };
    }
  }
}

export interface AwaitOptions {
  timeoutMs: number;
  intervalMs: number;
  signal?: AbortSignal;
}

/** Re-observe until the expectation holds or the timeout expires (low-latency verification). */
export async function awaitExpectation(
  observe: () => Promise<ScreenObservation>,
  exp: Expectation,
  before: ScreenObservation | undefined,
  opts: AwaitOptions,
): Promise<VerifyResult & { observation: ScreenObservation; waitedMs: number }> {
  const t0 = Date.now();
  let last: VerifyResult = { ok: false, detail: "not evaluated" };
  let obs: ScreenObservation | undefined;
  for (;;) {
    throwIfAborted(opts.signal);
    obs = await observe();
    last = evaluate(exp, obs, before);
    if (last.ok) return { ...last, observation: obs, waitedMs: Date.now() - t0 };
    if (Date.now() - t0 >= opts.timeoutMs) return { ...last, observation: obs, waitedMs: Date.now() - t0 };
    await sleep(opts.intervalMs, opts.signal);
  }
}

/** Build the spoken/HUD result from the final screen. */
export function extractReport(report: ResultReport | undefined, obs: ScreenObservation, params: Record<string, string>): string | null {
  if (!report) return null;
  switch (report.kind) {
    case "static":
      return fillTemplate(report.template, params);
    case "count": {
      const n = countMatching(report.target, obs);
      return fillTemplate(report.template.replace(/\{count\}/g, String(n)).replace(/\{1\}/g, String(n)), params);
    }
    case "text_pattern": {
      let re: RegExp;
      try {
        re = new RegExp(report.pattern, "i");
      } catch {
        return null;
      }
      const sources = [obs.text, ...obs.elements.map((e) => e.label), ...obs.elements.map((e) => e.value ?? "")];
      for (const s of sources) {
        const m = s?.match(re);
        if (m) {
          let out = report.template;
          m.forEach((g, i) => (out = out.split(`{${i}}`).join(g ?? "")));
          return fillTemplate(out, params);
        }
      }
      return null;
    }
  }
}

/** Default expectation for an action when the planner/skill did not supply one. */
export function defaultExpectation(
  action: { name: string; target?: TargetDescriptor; args: { text?: string; option?: string; checked?: boolean } },
  element?: UIElement,
): Expectation {
  if (action.name === "press" && element && (element.role === "checkbox" || element.role === "switch")) {
    return action.args.checked !== undefined
      ? { kind: "state", target: { role: element.role, label: element.label }, state: "checked", value: action.args.checked }
      : { kind: "screen_changed" };
  }
  if (action.name === "press" && element && ["link", "tab", "menuitem", "treeitem"].includes(element.role) && element.label) {
    // Navigation: the page changed, or we are on the destination already.
    return {
      kind: "any",
      of: [{ kind: "screen_changed" }, { kind: "element_present", target: { role: "heading", label: element.label } }],
    };
  }
  switch (action.name) {
    case "set_text":
      return action.target && action.args.text !== undefined
        ? { kind: "value_equals", target: action.target, value: action.args.text }
        : { kind: "screen_changed" };
    case "select":
      return action.target && action.args.option
        ? { kind: "any", of: [{ kind: "value_equals", target: action.target, value: action.args.option }, { kind: "screen_changed" }] }
        : { kind: "screen_changed" };
    case "press":
    case "key_command":
    case "open":
    case "type_text":
    case "navigate":
      return { kind: "screen_changed" };
    default:
      return { kind: "none" };
  }
}
