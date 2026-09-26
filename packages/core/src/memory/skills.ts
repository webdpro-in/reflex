import type { AppContext, Skill, SkillFailure, SkillParam } from "../types.js";
import { newId } from "../util/misc.js";
import { labelSimilarity, normalize, templateParams, tokenize } from "../util/text.js";

export interface FailureKnowledge {
  app: string;
  intent: string;
  source?: string;
  reason: string;
  step?: string;
  at: number;
}

export interface SkillFile {
  version: 1;
  skills: Skill[];
  failureKnowledge: FailureKnowledge[];
}

export interface SkillPersistence {
  load(): SkillFile | null;
  save(file: SkillFile): void;
}

export class MemorySkillPersistence implements SkillPersistence {
  file: SkillFile | null = null;
  load(): SkillFile | null {
    return this.file ? structuredClone(this.file) : null;
  }
  save(file: SkillFile): void {
    this.file = structuredClone(file);
  }
}

export interface SkillMatch {
  skill: Skill;
  score: number;
  appMatch: number;
  intentScore: number;
  params: Record<string, string>;
  missingParams: string[];
  effectiveConfidence: number;
  /** valid = may run as a trusted plan; revalidate = run with per-step confirmation; relearn = too stale. */
  status: "valid" | "revalidate" | "relearn";
}

/** Half-life of unused skill confidence (§21: confidence decays when unused). */
const DECAY_HALF_LIFE_DAYS = 60;
const DAY = 86_400_000;

export const SKILL_THRESHOLDS = { match: 0.62, valid: 0.5, relearn: 0.25 };

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Match a phrasing template like "create an incident for {{short_description}}" against a request. */
export function matchTemplate(template: string, query: string): Record<string, string> | null {
  const names = templateParams(template);
  if (!names.length) return null;
  const pattern = template
    .split(/(\{\{\s*[a-zA-Z0-9_]+\s*\}\})/)
    .map((part) => (/^\{\{/.test(part) ? "(.+?)" : normalize(part)))
    .filter((p) => p !== "")
    .map((p) => {
      if (p === "(.+?)") return p;
      const body = escapeRe(p).replace(/\s+/g, "\\s+");
      // Word boundaries keep "for {{x}}" from matching "format…".
      return `${/^\w/.test(p) ? "\\b" : ""}${body}${/\w$/.test(p) ? "\\b" : ""}`;
    })
    .join("\\s*");
  const re = new RegExp(`^\\s*(?:please\\s+|can you\\s+|could you\\s+|reflex,?\\s+)?${pattern}\\s*[.!?]?\\s*$`, "i");
  const q = query.trim().replace(/\s+/g, " ");
  // Match against the normalized text but capture from the original to keep case/punctuation.
  const qNorm = normalize(q);
  const m = qNorm.match(re);
  if (!m) return null;
  const out: Record<string, string> = {};
  names.forEach((n, i) => {
    const captured = m[i + 1]?.trim() ?? "";
    const idx = q.toLowerCase().indexOf(captured.toLowerCase());
    out[n] = idx >= 0 ? q.slice(idx, idx + captured.length) : captured;
    out[n] = out[n].replace(/^["“']|["”']$/g, "").trim();
  });
  return out;
}

function intentSimilarity(query: string, phrase: string): number {
  const qt = new Set(tokenize(query));
  const pt = new Set(tokenize(phrase.replace(/\{\{[^}]+\}\}/g, " ")));
  if (!qt.size || !pt.size) return 0;
  let inter = 0;
  for (const t of pt) if (qt.has(t)) inter++;
  // Recall of the skill phrase's content words matters most; penalize extra request words mildly.
  const recall = inter / pt.size;
  const precision = inter / qt.size;
  return 0.7 * recall + 0.3 * precision;
}

export function appMatchScore(skill: Skill, app: AppContext | undefined, query: string): number {
  const sName = normalize(skill.app.name);
  const sDomain = normalize(skill.app.domain ?? "");
  if (app) {
    const aName = normalize(app.name);
    const aDomain = normalize(app.domain ?? "");
    if (sDomain && aDomain && (aDomain === sDomain || aDomain.endsWith("." + sDomain))) return 1;
    if (sName && aName && (sName === aName || labelSimilarity(sName, aName) >= 0.9)) return 1;
  }
  const q = normalize(query);
  if (sName && q.includes(sName)) return 0.75;
  return 0;
}

/**
 * A request worth remembering as a skill: at least two content words and not small talk. A stray
 * transcription ("you", "Done.") that happened to run once must never become a skill.
 */
export function isMeaningfulIntent(text: string): boolean {
  const t = normalize(text).replace(/[^a-z0-9 ]/g, " ").trim();
  if (/^(you|ok|okay|done|yes|no|thanks|thank you|hi|hello|hey|what is this|what s this)$/.test(t)) return false;
  return tokenize(text).length >= 2;
}

/**
 * Older builds described text fields by their contents (e.g. the note's text or "\u00a0\u00a0"), which never
 * matches again. Clear such labels so the step finds its field by role, place and focus.
 */
function repairTargets(skill: Skill): void {
  const typed = new Set(skill.steps.map((s) => (s.action.args.text ?? "").trim()).filter(Boolean));
  for (const step of skill.steps) {
    const t = step.action.target;
    if (!t || (t.role !== "textbox" && t.role !== "searchbox")) continue;
    const label = (t.label ?? "").replace(/\u00a0/g, " ").trim();
    // A blank label, or one that is just the text Reflex typed there, was the field's content — not its name.
    if (!label || typed.has(label)) t.label = "";
  }
}

/** Learned Skill Memory (§21): persistent, local, secret-free reusable procedures. */
export class SkillMemory {
  private file: SkillFile;

  constructor(
    private readonly persistence: SkillPersistence,
    private readonly now: () => number = Date.now,
    private readonly maxSkills: () => number = () => Number.POSITIVE_INFINITY,
  ) {
    const loaded = persistence.load();
    this.file = loaded && loaded.version === 1 ? loaded : { version: 1, skills: [], failureKnowledge: [] };
    for (const skill of this.file.skills) repairTargets(skill);
  }

  private persist(): void {
    this.persistence.save(this.file);
  }

  list(): Skill[] {
    return this.file.skills.map((s) => structuredClone(s));
  }

  get(id: string): Skill | undefined {
    const s = this.file.skills.find((x) => x.id === id);
    return s ? structuredClone(s) : undefined;
  }

  get failures(): FailureKnowledge[] {
    return [...this.file.failureKnowledge];
  }

  effectiveConfidence(skill: Skill): number {
    const lastUse = skill.lastSuccessAt ?? skill.lastUsedAt ?? skill.createdAt;
    const days = Math.max(0, (this.now() - lastUse) / DAY);
    return skill.confidence * Math.pow(0.5, days / DECAY_HALF_LIFE_DAYS);
  }

  /** Skill lookup happens before planning on every task (§21). Target: < 20 ms. */
  match(query: string, app?: AppContext): SkillMatch[] {
    const out: SkillMatch[] = [];
    for (const skill of this.file.skills) {
      if (!skill.enabled || !isMeaningfulIntent(skill.intent.label)) continue;
      const appMatch = appMatchScore(skill, app, query);
      if (appMatch === 0) continue;
      let intentScore = 0;
      let params: Record<string, string> = {};
      const phrases = [skill.intent.label, skill.intent.normalized, ...skill.intent.examples];
      for (const p of phrases) {
        const tpl = matchTemplate(p, query);
        if (tpl) {
          intentScore = Math.max(intentScore, 0.97);
          params = { ...tpl, ...params };
          continue;
        }
        intentScore = Math.max(intentScore, intentSimilarity(query, p));
      }
      const score = intentScore * (0.8 + 0.2 * appMatch);
      if (score < 0.35) continue;
      const required = skill.params.filter((p) => p.required).map((p) => p.name);
      const missingParams = required.filter((n) => !params[n]);
      const eff = this.effectiveConfidence(skill);
      const status: SkillMatch["status"] = eff >= SKILL_THRESHOLDS.valid ? "valid" : eff >= SKILL_THRESHOLDS.relearn ? "revalidate" : "relearn";
      out.push({ skill: structuredClone(skill), score, appMatch, intentScore, params, missingParams, effectiveConfidence: eff, status });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  best(query: string, app?: AppContext): SkillMatch | null {
    const [top, second] = this.match(query, app);
    if (!top || top.score < SKILL_THRESHOLDS.match) return null;
    if (second && top.score - second.score < 0.05 && top.skill.id !== second.skill.id) {
      // Ambiguous between two skills: let Level 1/2 decide, not the lexical matcher.
      return { ...top, score: top.score - 0.1 };
    }
    return top;
  }

  canAdd(): boolean {
    return this.file.skills.length < this.maxSkills();
  }

  /** Store a verified skill. Returns null if the plan's skill cap is reached. */
  add(skill: Omit<Skill, "id" | "createdAt" | "updatedAt" | "schemaVersion"> & { id?: string }): Skill | null {
    const existing = this.findSimilar(skill.app.name, skill.intent.normalized);
    const ts = this.now();
    if (existing) {
      const merged: Skill = {
        ...existing,
        ...skill,
        id: existing.id,
        intent: {
          ...skill.intent,
          examples: [...new Set([...existing.intent.examples, ...skill.intent.examples])].slice(0, 20),
        },
        successCount: existing.successCount + skill.successCount,
        failureCount: existing.failureCount + skill.failureCount,
        createdAt: existing.createdAt,
        updatedAt: ts,
        schemaVersion: 1,
      };
      this.replace(merged);
      return structuredClone(merged);
    }
    if (!this.canAdd()) return null;
    const full: Skill = { ...skill, id: skill.id ?? newId("skill"), createdAt: ts, updatedAt: ts, schemaVersion: 1 };
    assertSecretFree(full);
    this.file.skills.push(full);
    this.persist();
    return structuredClone(full);
  }

  private findSimilar(app: string, normalizedIntent: string): Skill | undefined {
    return this.file.skills.find(
      (s) => normalize(s.app.name) === normalize(app) && normalize(s.intent.normalized) === normalize(normalizedIntent),
    );
  }

  private replace(skill: Skill): void {
    assertSecretFree(skill);
    const i = this.file.skills.findIndex((s) => s.id === skill.id);
    if (i >= 0) this.file.skills[i] = skill;
    else this.file.skills.push(skill);
    this.persist();
  }

  private mutate(id: string, fn: (s: Skill) => void): Skill | undefined {
    const s = this.file.skills.find((x) => x.id === id);
    if (!s) return undefined;
    fn(s);
    s.updatedAt = this.now();
    this.persist();
    return structuredClone(s);
  }

  /** Reinforce after a verified successful run. */
  recordSuccess(id: string, phrasing?: string): Skill | undefined {
    return this.mutate(id, (s) => {
      s.successCount++;
      s.confidence = Math.min(0.99, s.confidence + (1 - s.confidence) * 0.25);
      s.lastSuccessAt = s.lastUsedAt = this.now();
      if (phrasing && !s.intent.examples.some((e) => normalize(e) === normalize(phrasing))) {
        s.intent.examples = [...s.intent.examples, phrasing].slice(-20);
      }
    });
  }

  /** A run failed (not a UI mismatch): confidence drops. */
  recordFailure(id: string, failure: Omit<SkillFailure, "at">): Skill | undefined {
    return this.mutate(id, (s) => {
      s.failureCount++;
      s.lastUsedAt = this.now();
      s.confidence = Math.max(0.05, s.confidence * 0.7);
      s.failures = [...s.failures, { ...failure, at: this.now() }].slice(-20);
    });
  }

  /** Workflow mismatch: the live UI no longer matches the skill — drop confidence sharply (§29 “skills can go stale”). */
  recordMismatch(id: string, stepId: string, reason: string): Skill | undefined {
    return this.mutate(id, (s) => {
      s.failureCount++;
      s.lastUsedAt = this.now();
      s.confidence = Math.max(0.05, s.confidence * 0.45);
      s.failures = [...s.failures, { stepId, reason: `mismatch: ${reason}`, at: this.now() }].slice(-20);
    });
  }

  /** Record a recovery that worked for a step, so future runs try it first. */
  recordRecovery(id: string, stepId: string, reason: string, recovery: string): Skill | undefined {
    return this.mutate(id, (s) => {
      s.failures = [...s.failures, { stepId, reason, recovery, at: this.now() }].slice(-20);
    });
  }

  rename(id: string, name: string): Skill | undefined {
    const clean = name.trim().slice(0, 120);
    if (!clean) return undefined;
    return this.mutate(id, (s) => (s.name = clean));
  }

  setEnabled(id: string, enabled: boolean): Skill | undefined {
    return this.mutate(id, (s) => (s.enabled = enabled));
  }

  delete(id: string): boolean {
    const before = this.file.skills.length;
    this.file.skills = this.file.skills.filter((s) => s.id !== id);
    if (this.file.skills.length !== before) {
      this.persist();
      return true;
    }
    return false;
  }

  recordFailureKnowledge(k: Omit<FailureKnowledge, "at">): void {
    this.file.failureKnowledge = [...this.file.failureKnowledge, { ...k, at: this.now() }].slice(-200);
    this.persist();
  }
}

/**
 * Skills never store credentials, secrets or personal data captured during execution;
 * values that vary per run are parameters (§21). Enforced on every write.
 */
export function assertSecretFree(skill: Skill): void {
  const paramNames = new Set(skill.params.map((p) => p.name));
  for (const step of skill.steps) {
    const t = step.action.args.text;
    if (t !== undefined) {
      const params = templateParams(t);
      const literal = t.replace(/\{\{\s*[a-zA-Z0-9_]+\s*\}\}/g, "").trim();
      if (params.some((p) => !paramNames.has(p))) throw new Error(`Skill step ${step.id} uses undeclared parameter`);
      if (literal.length > 0 && params.length === 0 && literal.length > 64) {
        throw new Error(`Skill step ${step.id} stores a long literal text; per-run values must be parameters`);
      }
    }
    if (step.categories.includes("credential")) throw new Error(`Skill step ${step.id} handles credentials`);
  }
}

export function paramList(names: string[], descriptions: Record<string, string> = {}): SkillParam[] {
  return names.map((n) => ({ name: n, description: descriptions[n] ?? n.replace(/_/g, " "), required: true }));
}
