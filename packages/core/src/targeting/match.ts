import type { ResolvedTarget, Role, ScreenObservation, TargetDescriptor, UIElement, Rect } from "../types.js";
import { labelSimilarity, normalize } from "../util/text.js";

const INTERACTIVE: ReadonlySet<Role> = new Set<Role>([
  "button", "link", "textbox", "searchbox", "checkbox", "radio", "switch", "combobox", "listbox", "option",
  "menuitem", "tab", "row", "treeitem", "slider", "spinbutton", "listitem", "cell",
]);

const SYNONYMS: Role[][] = [
  ["button", "link", "menuitem"],
  ["textbox", "searchbox", "combobox", "spinbutton"],
  ["combobox", "listbox"],
  ["option", "menuitem", "listitem", "treeitem", "row"],
  ["checkbox", "switch"],
  ["tab", "button", "link"],
  ["row", "listitem", "cell"],
];

export function roleCompatibility(want: Role | undefined, have: Role): number {
  if (!want) return 1;
  if (want === have) return 1;
  for (const group of SYNONYMS) if (group.includes(want) && group.includes(have)) return 0.85;
  return INTERACTIVE.has(have) ? 0.35 : 0.15;
}

function center(r: Rect): { x: number; y: number } {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}

/** The names an element can be referred to by, with the weight of each. */
function namesOf(el: UIElement): [string, number][] {
  const out: [string, number][] = [];
  if (el.label) out.push([el.label, 1]);
  if (el.placeholder) out.push([el.placeholder, 0.92]);
  if (el.description) out.push([el.description, 0.8]);
  if (!el.label && el.value && (el.role === "button" || el.role === "link" || el.role === "text" || el.role === "cell")) out.push([el.value, 0.85]);
  return out;
}

export function scoreElement(desc: TargetDescriptor, el: UIElement): number {
  let labelScore = 0.5;
  if (desc.label) {
    labelScore = 0;
    for (const [name, w] of namesOf(el)) labelScore = Math.max(labelScore, w * labelSimilarity(desc.label, name));
    if (labelScore < 0.5 && el.options?.length && (el.role === "combobox" || el.role === "listbox")) {
      // A select can be named by its field label only; options don't name it.
    }
  }
  const roleC = roleCompatibility(desc.role, el.role);
  let score = labelScore * (0.72 + 0.28 * roleC);
  if (!desc.label) score = 0.5 * roleC;
  if (desc.context) {
    const c = el.context ? labelSimilarity(desc.context, el.context) : 0;
    score += c >= 0.6 ? 0.05 : -0.08;
  }
  if (desc.path && el.path === desc.path) score += 0.08;
  if (!el.states.enabled) score *= 0.9;
  if (el.states.visible === false) score *= 0.7;
  if (!INTERACTIVE.has(el.role) && desc.role && INTERACTIVE.has(desc.role)) score *= 0.8;
  return Math.max(0, Math.min(1, score));
}

function readingOrder(a: UIElement, b: UIElement): number {
  if (a.bounds && b.bounds) {
    const dy = a.bounds.y - b.bounds.y;
    if (Math.abs(dy) > 6) return dy;
    return a.bounds.x - b.bounds.x;
  }
  return 0;
}

export function rankCandidates(desc: TargetDescriptor, obs: ScreenObservation, limit = 10): { element: UIElement; score: number }[] {
  const scored = obs.elements
    .map((element) => ({ element, score: scoreElement(desc, element) }))
    .filter((c) => c.score > 0.2);
  if (desc.boundsHint) {
    const hc = center(desc.boundsHint);
    for (const c of scored) {
      if (!c.element.bounds) continue;
      const ec = center(c.element.bounds);
      const d = Math.hypot(ec.x - hc.x, ec.y - hc.y);
      c.score = Math.min(1, c.score + (d < 40 ? 0.03 : 0));
    }
  }
  scored.sort((a, b) => b.score - a.score || readingOrder(a.element, b.element));
  return scored.slice(0, limit);
}

/**
 * Resolve a semantic descriptor to an element in the observation.
 * Returns null if nothing plausible exists. Confidence/margin let the caller
 * decide between acting, disambiguating (Level 2) and asking the user.
 */
export function resolveTarget(desc: TargetDescriptor, obs: ScreenObservation): ResolvedTarget | null {
  if (desc.focused) {
    const focused = obs.elements.find((e) => e.states.focused);
    return focused ? { element: focused, confidence: 0.95, margin: 1, candidates: 1, descriptor: desc } : null;
  }
  if (desc.ref) {
    const exact = obs.elements.find((e) => e.ref === desc.ref);
    if (exact && (!desc.label || scoreElement({ ...desc, ref: undefined }, exact) >= 0.5)) {
      return { element: exact, confidence: 0.99, margin: 1, candidates: 1, descriptor: desc };
    }
  }
  const ranked = rankCandidates(desc, obs, 25);
  if (!ranked.length) return null;
  let chosen = ranked[0];
  // Equally-good candidates (e.g. several "Edit" buttons): use the index hint in reading order.
  const ties = ranked.filter((c) => ranked[0].score - c.score <= 0.02);
  if (ties.length > 1 && desc.index !== undefined) {
    const ordered = [...ties].sort((a, b) => readingOrder(a.element, b.element));
    chosen = ordered[Math.min(desc.index, ordered.length - 1)];
    const nonTie = ranked.find((c) => !ties.includes(c));
    return { element: chosen.element, confidence: chosen.score, margin: chosen.score - (nonTie?.score ?? 0), candidates: ranked.length, descriptor: desc };
  }
  const second = ranked.find((c) => c !== chosen && !sameElement(c.element, chosen.element));
  return {
    element: chosen.element,
    confidence: chosen.score,
    margin: chosen.score - (second?.score ?? 0),
    candidates: ranked.length,
    descriptor: desc,
  };
}

export const CONFIDENT = { min: 0.72, margin: 0.08 };

export function isConfident(t: ResolvedTarget | null): t is ResolvedTarget {
  return !!t && t.confidence >= CONFIDENT.min && (t.margin >= CONFIDENT.margin || t.candidates === 1 || t.descriptor.index !== undefined);
}

/** Semantic descriptor for storing in a skill: identity first, geometry only as a hint. */
export function describeElement(el: UIElement, obs?: ScreenObservation): TargetDescriptor {
  // A field's value is the user's content (it changes every time), never its identity.
  const editable = el.role === "textbox" || el.role === "searchbox" || (el.role === "combobox" && el.states.editable);
  const label = [el.label, el.placeholder, el.description, editable ? "" : el.value].find((x) => x && x.trim()) ?? "";
  const desc: TargetDescriptor = { role: el.role, label: label.trim() };
  if (el.context) desc.context = el.context;
  if (el.path) desc.path = el.path;
  if (obs) {
    // If other elements share the same role + label, remember which one (reading order).
    const twins = obs.elements
      .filter((e) => e.role === el.role && normalize(e.label) === normalize(el.label) && (!el.context || e.context === el.context))
      .sort(readingOrder);
    if (twins.length > 1) desc.index = Math.max(0, twins.findIndex((e) => e.ref === el.ref));
  }
  if (el.bounds) desc.boundsHint = { ...el.bounds };
  return desc;
}

function iou(a: Rect, b: Rect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** Identity check used for target re-verification immediately before acting (§18). */
export function sameElement(a: UIElement, b: UIElement): boolean {
  if (a.role !== b.role) return false;
  if (normalize(a.label) !== normalize(b.label)) return false;
  if (a.path && b.path && a.path === b.path) return true;
  if (a.bounds && b.bounds) return iou(a.bounds, b.bounds) > 0.5;
  return true;
}

export function countMatching(desc: TargetDescriptor, obs: ScreenObservation): number {
  return obs.elements.filter((e) => {
    if (desc.role && e.role !== desc.role) return false;
    if (desc.context && !(e.context && labelSimilarity(desc.context, e.context) >= 0.6)) return false;
    if (desc.label && labelSimilarity(desc.label, e.label) < 0.6) return false;
    return true;
  }).length;
}

/** Compact, model-friendly listing of elements (for Level 2/4 prompts). */
export function elementLine(el: UIElement, id: string): string {
  const bits = [`${id} ${el.role}`];
  const name = el.label || el.placeholder || "";
  bits.push(JSON.stringify(name.slice(0, 80)));
  if (el.value && !el.states.secret && el.role !== "button") bits.push(`value=${JSON.stringify(el.value.slice(0, 60))}`);
  if (el.states.secret) bits.push("secret");
  if (el.options?.length) bits.push(`options=${JSON.stringify(el.options.slice(0, 12))}`);
  if (el.context) bits.push(`in=${JSON.stringify(el.context.slice(0, 40))}`);
  if (!el.states.enabled) bits.push("disabled");
  if (el.states.checked !== undefined) bits.push(el.states.checked ? "checked" : "unchecked");
  if (el.states.selected) bits.push("selected");
  if (el.states.expanded !== undefined) bits.push(el.states.expanded ? "expanded" : "collapsed");
  if (el.states.focused) bits.push("focused");
  if (el.states.editable && el.role !== "textbox" && el.role !== "searchbox") bits.push("editable");
  return bits.join(" ");
}
