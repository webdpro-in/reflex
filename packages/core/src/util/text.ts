/** Text normalization and similarity used by targeting, skill matching and retrieval. */

const STOPWORDS = new Set([
  "a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "with", "my", "me", "please",
  "all", "any", "this", "that", "these", "those", "is", "are", "be", "it", "its", "at", "by",
  "from", "as", "into", "onto", "up", "can", "you", "could", "would", "will", "i", "we", "our",
  "your", "do", "does", "just", "now", "then", "some", "there", "here",
]);

/** Lower-case, strip decoration (required markers, trailing colons, punctuation), collapse spaces. */
export function normalize(s: string | undefined | null): string {
  if (!s) return "";
  return s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[*:•…]+/g, " ")
    .replace(/[^\p{L}\p{N}'#@.\-/ ]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(s: string | undefined | null, keepStopwords = false): string[] {
  const out: string[] = [];
  for (const raw of normalize(s).split(/[\s/\-]+/)) {
    const t = raw.replace(/^[.\-']+|[.\-']+$/g, "");
    if (!t) continue;
    if (!keepStopwords && STOPWORDS.has(t)) continue;
    out.push(stem(t));
  }
  return out;
}

/** Tiny suffix stemmer — enough to equate "tickets"/"ticket", "filtered"/"filter". */
export function stem(t: string): string {
  if (t.length <= 3 || /\d/.test(t)) return t;
  if (t.endsWith("ies") && t.length > 4) return t.slice(0, -3) + "y";
  if (t.endsWith("sses")) return t.slice(0, -2);
  if (t.endsWith("ing") && t.length > 5) return t.slice(0, -3);
  if (t.endsWith("ed") && t.length > 4) return t.slice(0, -2);
  if (t.endsWith("es") && /(ch|sh|x|z|ss)es$/.test(t)) return t.slice(0, -2);
  if (t.endsWith("s") && !t.endsWith("ss") && !t.endsWith("us") && !t.endsWith("is")) return t.slice(0, -1);
  return t;
}

/** Sørensen–Dice coefficient over token sets. */
export function tokenDice(a: string, b: string): number {
  const ta = new Set(tokenize(a, true));
  const tb = new Set(tokenize(b, true));
  if (ta.size === 0 || tb.size === 0) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  return (2 * inter) / (ta.size + tb.size);
}

/** Jaro–Winkler similarity for short labels (typos, abbreviations). */
export function jaroWinkler(a: string, b: string): number {
  if (a === b) return a.length ? 1 : 0;
  if (!a.length || !b.length) return 0;
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1);
  const aM = new Array<boolean>(a.length).fill(false);
  const bM = new Array<boolean>(b.length).fill(false);
  let matches = 0;
  for (let i = 0; i < a.length; i++) {
    const lo = Math.max(0, i - range);
    const hi = Math.min(i + range + 1, b.length);
    for (let j = lo; j < hi; j++) {
      if (bM[j] || a[i] !== b[j]) continue;
      aM[i] = bM[j] = true;
      matches++;
      break;
    }
  }
  if (!matches) return 0;
  let t = 0;
  let k = 0;
  for (let i = 0; i < a.length; i++) {
    if (!aM[i]) continue;
    while (!bM[k]) k++;
    if (a[i] !== b[k]) t++;
    k++;
  }
  const jaro = (matches / a.length + matches / b.length + (matches - t / 2) / matches) / 3;
  let prefix = 0;
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  return jaro + prefix * 0.1 * (1 - jaro);
}

/**
 * Label similarity in [0,1]: exact > whole-phrase containment > token overlap > fuzzy.
 * Tuned so that "Apply filter" vs "Apply filter" = 1, "Priority" vs "Priority *" = 1,
 * "Submit" vs "Submit incident" ≈ 0.8, unrelated labels < 0.3.
 */
export function labelSimilarity(query: string, label: string): number {
  const q = normalize(query);
  const l = normalize(label);
  if (!q || !l) return 0;
  if (q === l) return 1;
  const dice = tokenDice(q, l);
  let contain = 0;
  if (l.startsWith(q + " ") || l.endsWith(" " + q)) contain = 0.8 + 0.1 * (q.length / l.length);
  else if (l.includes(q) && q.length >= 3) contain = 0.72 + 0.1 * (q.length / l.length);
  else if (q.includes(l) && l.length >= 3) contain = 0.6 + 0.2 * (l.length / q.length);
  const fuzzy = q.length <= 24 && l.length <= 24 ? jaroWinkler(q, l) : 0;
  return Math.min(1, Math.max(dice, contain, fuzzy >= 0.93 ? fuzzy - 0.05 : fuzzy * 0.6));
}

/** Truncate for HUD / speech without cutting words. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut) + "…";
}

export function quoteIfNeeded(s: string): string {
  return /\s/.test(s) ? `"${s}"` : s;
}

/** Replace `{{name}}` templates with parameter values. Unknown templates are left intact. */
export function fillTemplate(template: string, params: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (m, name: string) =>
    Object.prototype.hasOwnProperty.call(params, name) ? params[name] : m,
  );
}

export function templateParams(template: string): string[] {
  const out: string[] = [];
  for (const m of template.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

/** Simple BM25 index for approved-source documentation chunks. */
export class Bm25Index<T> {
  private docs: { item: T; tf: Map<string, number>; len: number }[] = [];
  private df = new Map<string, number>();
  private avgLen = 0;

  constructor(private readonly k1 = 1.4, private readonly b = 0.75) {}

  add(item: T, text: string): void {
    const tokens = tokenize(text);
    const tf = new Map<string, number>();
    for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
    for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
    this.docs.push({ item, tf, len: tokens.length });
    this.avgLen = this.docs.reduce((s, d) => s + d.len, 0) / this.docs.length;
  }

  get size(): number {
    return this.docs.length;
  }

  search(query: string, limit = 5): { item: T; score: number }[] {
    const q = [...new Set(tokenize(query))];
    const N = this.docs.length;
    const scored: { item: T; score: number }[] = [];
    for (const d of this.docs) {
      let score = 0;
      for (const t of q) {
        const f = d.tf.get(t);
        if (!f) continue;
        const df = this.df.get(t) ?? 0;
        const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
        score += (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * d.len) / (this.avgLen || 1)));
      }
      if (score > 0) scored.push({ item: d.item, score });
    }
    return scored.sort((a, b) => b.score - a.score).slice(0, limit);
  }
}
