import type { Action, KeyCommand, NavCommand, Role, SensitiveCategory, TargetDescriptor } from "../types.js";

/**
 * Level 0 — deterministic rules (§15). Exact commands, stop/pause/resume and
 * confirmations are parsed without any model: instant and predictable.
 */

export type ControlCommand = "stop" | "pause" | "resume";

const STOP_RE = /^(?:hey\s+)?(?:reflex[,\s]+)?(stop|halt|abort|cancel|stop reflex|reflex stop|stop it|stop now|emergency stop)(?:\s+(?:reflex|it|now|please))*[.!]*$/i;
const PAUSE_RE = /^(?:reflex[,\s]+)?(pause|hold on|wait|hang on|pause reflex|one moment|one second)(?:\s+(?:reflex|please))*[.!]*$/i;
const RESUME_RE = /^(?:reflex[,\s]+)?(resume|continue|go on|keep going|carry on|resume reflex|pick up where you left off)(?:\s+(?:reflex|please|the task))*[.!]*$/i;

export function parseControl(text: string): ControlCommand | null {
  const t = text.trim();
  if (STOP_RE.test(t)) return "stop";
  if (PAUSE_RE.test(t)) return "pause";
  if (RESUME_RE.test(t)) return "resume";
  return null;
}

/** Detect "stop" anywhere in a short utterance (used by the voice stop watcher). */
export function containsStop(text: string): boolean {
  return /\b(stop|halt|abort)\b/i.test(text) && text.trim().split(/\s+/).length <= 6;
}

const YES_RE = /^(yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|confirm|confirmed|proceed|please do|allow|approve|go for it|that'?s fine|continue)\b/i;
const NO_RE = /^(no|nope|nah|don'?t|do not|cancel|deny|stop|never mind|nevermind|skip|wait)\b/i;

export function parseConfirmation(text: string): "allow" | "deny" | null {
  const t = text.trim().replace(/^(reflex[,\s]+)/i, "");
  if (NO_RE.test(t)) return "deny";
  if (YES_RE.test(t)) return "allow";
  return null;
}

const KEY_NAMES: Record<string, KeyCommand> = {
  enter: "enter",
  return: "enter",
  submit: "submit",
  escape: "escape",
  esc: "escape",
  tab: "tab_next",
  "shift tab": "tab_prev",
  "shift+tab": "tab_prev",
  up: "arrow_up",
  "up arrow": "arrow_up",
  "arrow up": "arrow_up",
  down: "arrow_down",
  "down arrow": "arrow_down",
  "arrow down": "arrow_down",
  left: "arrow_left",
  "left arrow": "arrow_left",
  right: "arrow_right",
  "right arrow": "arrow_right",
  "page up": "page_up",
  "page down": "page_down",
  home: "home",
  end: "end",
  backspace: "delete_backward",
  "select all": "select_all",
  undo: "undo",
};

const ROLE_WORDS: Record<string, Role> = {
  button: "button",
  link: "link",
  tab: "tab",
  checkbox: "checkbox",
  "check box": "checkbox",
  field: "textbox",
  box: "textbox",
  "text box": "textbox",
  textbox: "textbox",
  "search box": "searchbox",
  "search field": "searchbox",
  menu: "menuitem",
  "menu item": "menuitem",
  option: "option",
  dropdown: "combobox",
  "drop down": "combobox",
  "drop-down": "combobox",
  row: "row",
  icon: "button",
};

function unquote(s: string): string {
  const t = s.trim();
  const m = t.match(/^["“'‘](.*)["”'’]$/s);
  return (m ? m[1] : t).trim();
}

/** "the Apply filter button" → { label: "Apply filter", role: "button" } */
export function parseTarget(phrase: string): TargetDescriptor {
  let p = phrase.trim().replace(/[.!?]+$/, "");
  p = p.replace(/^(on|at)\s+/i, "").replace(/^(the|a|an)\s+/i, "");
  let role: Role | undefined;
  const lower = p.toLowerCase();
  for (const word of Object.keys(ROLE_WORDS).sort((a, b) => b.length - a.length)) {
    if (lower.endsWith(" " + word)) {
      role = ROLE_WORDS[word];
      p = p.slice(0, p.length - word.length).trim();
      break;
    }
  }
  const idx = p.match(/^(first|second|third|last)\s+(.+)$/i);
  const desc: TargetDescriptor = { label: unquote(idx ? idx[2] : p) };
  if (role) desc.role = role;
  if (idx) {
    const w = idx[1].toLowerCase();
    desc.index = w === "first" ? 0 : w === "second" ? 1 : w === "third" ? 2 : 999;
  }
  return desc;
}

function looksLikeUrl(s: string): boolean {
  const t = s.trim();
  return /^https?:\/\/\S+$/i.test(t) || /^([a-z0-9-]+\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i.test(t) || /^localhost(:\d+)?(\/\S*)?$/i.test(t);
}

function toUrl(s: string): string {
  const t = s.trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

function parseOne(raw: string): Action | Action[] | null {
  const t = raw.trim().replace(/^(please|reflex,?|can you|could you)\s+/i, "").replace(/[.!]+$/, "").trim();
  if (!t) return null;
  let m: RegExpMatchArray | null;

  if ((m = t.match(/^(?:open|launch|start|go to|navigate to|visit)\s+(.+)$/i))) {
    const what = unquote(m[1]).replace(/^the\s+/i, "");
    if (looksLikeUrl(what)) return { name: "open", args: { url: toUrl(what) }, description: `Open ${what}` };
    if (/^(app|application)\s+/i.test(what) || /\b(app|application)$/i.test(what)) {
      const app = what.replace(/^(app|application)\s+/i, "").replace(/\s+(app|application)$/i, "");
      return { name: "open", args: { app }, description: `Open ${app}` };
    }
    // "open Calculator" (single app-like name). Multi-word phrases like "open the incident list" go to planning.
    if (/^[A-Z0-9][\w.+-]*(\s[A-Z0-9][\w.+-]*){0,2}$/.test(what)) return { name: "open", args: { app: what }, description: `Open ${what}` };
    return null;
  }

  if ((m = t.match(/^(?:press|hit|tap)\s+(.+?)(?:\s+(?:in|on)\s+(?:the\s+)?(.+))?$/i))) {
    const key = m[1].toLowerCase().replace(/^the\s+/, "").replace(/\s+key$/, "");
    if (KEY_NAMES[key]) {
      const target: TargetDescriptor = m[2] ? parseTarget(m[2]) : { focused: true };
      return { name: "key_command", target, args: { command: KEY_NAMES[key] }, description: `Press ${key}` };
    }
  }

  if ((m = t.match(/^(double[- ]click|right[- ]click|click|press|tap|hit|choose|push)\s+(?:on\s+)?(.+)$/i))) {
    const verb = m[1].toLowerCase();
    const target = parseTarget(m[2]);
    if (!target.label) return null;
    const variant = verb.startsWith("double") ? "double" : verb.startsWith("right") ? "secondary" : "primary";
    return { name: "press", target, args: { variant }, description: `${verb[0].toUpperCase()}${verb.slice(1)} “${target.label}”` };
  }

  if ((m = t.match(/^(?:type|enter|write|input|put)\s+(.+?)\s+(?:in|into|in to|on)\s+(?:the\s+)?(.+)$/i))) {
    const text = unquote(m[1]);
    const target = parseTarget(m[2]);
    if (!target.role) target.role = "textbox";
    return { name: "set_text", target, args: { text }, description: `Type “${text}” into “${target.label}”` };
  }

  if ((m = t.match(/^(?:fill(?:\s+in)?)\s+(?:the\s+)?(.+?)\s+with\s+(.+)$/i))) {
    const target = parseTarget(m[1]);
    const text = unquote(m[2]);
    return { name: "set_text", target, args: { text }, description: `Fill “${target.label}” with “${text}”` };
  }

  if ((m = t.match(/^(?:set|change|switch)\s+(?:the\s+)?(.+?)\s+to\s+(.+)$/i))) {
    const target = parseTarget(m[1]);
    const value = unquote(m[2]);
    // Field type is unknown until the target is resolved; the orchestrator adapts set_text ↔ select.
    return { name: "set_text", target, args: { text: value, option: value }, description: `Set “${target.label}” to “${value}”` };
  }

  if ((m = t.match(/^(?:select|choose|pick)\s+(.+?)\s+(?:in|from|for)\s+(?:the\s+)?(.+)$/i))) {
    const option = unquote(m[1]);
    const target = parseTarget(m[2]);
    return { name: "select", target, args: { option }, description: `Choose “${option}” in “${target.label}”` };
  }

  if ((m = t.match(/^(check|tick|enable|uncheck|untick|disable)\s+(.+)$/i))) {
    const on = /^(check|tick|enable)$/i.test(m[1]);
    const target = parseTarget(m[2]);
    return { name: "press", target: { ...target, role: target.role ?? "checkbox" }, args: { checked: on }, description: `${on ? "Check" : "Uncheck"} “${target.label}”` };
  }

  if ((m = t.match(/^scroll\s+(up|down|left|right)(?:\s+(?:by\s+)?(\d+))?(?:\s+(?:in|on)\s+(?:the\s+)?(.+))?$/i))) {
    const action: Action = {
      name: "scroll",
      args: { direction: m[1].toLowerCase() as "up" | "down" | "left" | "right", amount: m[2] ? Number(m[2]) : 3 },
      description: `Scroll ${m[1].toLowerCase()}`,
    };
    if (m[3]) action.target = parseTarget(m[3]);
    return action;
  }

  if ((m = t.match(/^(?:hover|mouse)\s+(?:over\s+)?(.+)$/i))) {
    const target = parseTarget(m[1]);
    return { name: "hover", target, args: {}, description: `Hover over “${target.label}”` };
  }

  if ((m = t.match(/^(?:search|look up|find)\s+(?:for\s+)?(.+?)(?:\s+in\s+(?:the\s+)?search(?:\s+box)?)?$/i)) && /^search/i.test(t)) {
    const q = unquote(m[1]);
    const target: TargetDescriptor = { role: "searchbox", label: "Search" };
    return [
      { name: "set_text", target, args: { text: q }, description: `Type “${q}” into search` },
      { name: "key_command", target, args: { command: "submit" }, description: "Run the search" },
    ];
  }

  return null;
}

/**
 * Parse an exact, fully specified command (possibly several joined by "then").
 * Returns null when any part is not an exact command — the task then goes to
 * Skill Memory and the model hierarchy instead.
 */
export function parseExactCommand(text: string): Action[] | null {
  const parts = text
    .split(/\s*(?:,\s*then|;\s*|\bthen\b|\band then\b)\s*/i)
    .map((p) => p.trim().replace(/^and\s+/i, ""))
    .filter(Boolean);
  if (!parts.length) return null;
  const out: Action[] = [];
  for (const p of parts) {
    const a = parseOne(p);
    if (!a) return null;
    out.push(...(Array.isArray(a) ? a : [a]));
  }
  return out.map((a) => ({ ...a, origin: "user" as const }));
}

/** References to on-screen context ("this issue", "the selected text"). */
export function refersToSelection(text: string): boolean {
  return /\b(this|the selected|selected|highlighted|current)\s+(issue|text|problem|error|message|item|one|ticket|email|selection)\b/i.test(text);
}

/** Level 0: an application named at the end of a request ("… in ServiceNow", "… on the Practice Desk"). */
export function appMentioned(text: string): string | null {
  const m = text
    .trim()
    .match(/\b(?:in|on|using|with|inside|from|into)\s+(?:the\s+)?([A-Z][\w.&+-]*(?:\s+[A-Z][\w.&+-]*){0,2})(?:\s+(?:app|application|portal|website|site))?\s*[.!?]?$/);
  return m ? m[1] : null;
}

// ───────────────────────────── Context-aware Level 0 (real apps) ─────────────────────────────

const BROWSER_NAME_RE = /\b(chrome|chromium|safari|firefox|edge|brave|arc|opera|vivaldi|browser)\b/i;

export function isBrowserApp(name: string | undefined): boolean {
  return !!name && BROWSER_NAME_RE.test(name);
}

/** Generic app phrases → a stable app key the desktop launcher resolves per platform. */
const GENERIC_APPS: [RegExp, string][] = [
  [/^(?:a |the |my )?(?:text editor|plain text editor|notepad|editor)$/i, "text editor"],
  [/^(?:a |the |my )?(?:web )?browser$/i, "browser"],
  [/^(?:the |my )?calculator$/i, "Calculator"],
  [/^(?:the |a )?terminal$/i, "Terminal"],
  [/^(?:the |my )?(?:file manager|files|file explorer|finder)$/i, "file manager"],
  [/^(?:the |my )?(?:system )?(?:settings|preferences|system preferences|control panel)$/i, "settings"],
];

/** Well-known sites for "go to X" in a browser. Anything else becomes a web search the planner continues from. */
const KNOWN_SITES: Record<string, string> = {
  google: "https://www.google.com",
  github: "https://github.com",
  gmail: "https://mail.google.com",
  youtube: "https://www.youtube.com",
  amazon: "https://www.amazon.com",
  apple: "https://www.apple.com",
  "apple website": "https://www.apple.com",
  wikipedia: "https://www.wikipedia.org",
  reddit: "https://www.reddit.com",
  linkedin: "https://www.linkedin.com",
  twitter: "https://x.com",
  x: "https://x.com",
  facebook: "https://www.facebook.com",
  instagram: "https://www.instagram.com",
  netflix: "https://www.netflix.com",
  "stack overflow": "https://stackoverflow.com",
  stackoverflow: "https://stackoverflow.com",
  outlook: "https://outlook.live.com",
  "google drive": "https://drive.google.com",
  "google docs": "https://docs.google.com",
  "google maps": "https://maps.google.com",
  maps: "https://maps.google.com",
  chatgpt: "https://chatgpt.com",
  claude: "https://claude.ai",
  waspid: "https://waspid.com",
};

export function knownSite(name: string): string | null {
  const k = name
    .trim()
    .toLowerCase()
    .replace(/^(the|my)\s+/, "")
    .replace(/\s+(website|site|homepage|home page|page)$/, "")
    .replace(/['’]s$/, "")
    .trim();
  return KNOWN_SITES[k] ?? null;
}

export function webSearchUrl(query: string, engine: "google" | "bing" | "duckduckgo" = "google"): string {
  const q = encodeURIComponent(query.trim());
  if (engine === "bing") return `https://www.bing.com/search?q=${q}`;
  if (engine === "duckduckgo") return `https://duckduckgo.com/?q=${q}`;
  return `https://www.google.com/search?q=${q}`;
}

export interface OpenTarget {
  app?: string;
  url?: string;
  /** Human-readable name for the HUD ("Google Chrome", "github.com"). */
  label: string;
}

/**
 * Resolve the object of "open …" / "go to …" to an app or a URL, or null when it
 * is probably something inside the current app ("open the latest issue").
 */
export function resolveOpenTarget(what: string, ctx: { inBrowser: boolean; verb: string }): OpenTarget | null {
  const raw = unquote(what).replace(/[.!?]+$/, "").trim();
  if (!raw) return null;
  if (looksLikeUrl(raw)) return { url: toUrl(raw), label: raw.replace(/^https?:\/\//i, "") };
  for (const [re, app] of GENERIC_APPS) if (re.test(raw)) return { app, label: app };
  const site = knownSite(raw);
  const goVerb = /^(go to|navigate to|visit|browse to)$/i.test(ctx.verb);
  // "go to GitHub" / "open the Apple website": a website, in the browser the user is in.
  if (site && (goVerb || ctx.inBrowser || /\b(website|site|homepage)\b/i.test(raw))) return { url: site, label: new URL(site).hostname.replace(/^www\./, "") };
  const bare = raw.replace(/^(the|my|a|an)\s+/i, "").replace(/\s+(app|application)$/i, "");
  // Browsers and named apps: short names (≤ 3 words) without pronouns or UI nouns.
  if (/\b(it|this|that|them|latest|first|last|next|previous|issue|email|message|ticket|file|folder|tab|page|link|result|window|settings page)\b/i.test(bare)) return null;
  if (bare.split(/\s+/).length > 3) return null;
  if (goVerb && ctx.inBrowser) return null;
  return { app: bare, label: bare };
}

const OPEN_VERB_RE = /^(?:please\s+|reflex,?\s+|can you\s+|could you\s+)?(open|launch|start|run|go to|navigate to|visit|browse to)\s+/i;

/**
 * Peel a leading "open X" off a compound request: "Open Chrome and search for Apple" →
 * { open Chrome, rest "search for Apple" }. The rest is planned against the new app's screen.
 */
export function peelLeadingOpen(text: string, ctx: { inBrowser: boolean }): { target: OpenTarget; action: Action; rest: string } | null {
  const t = text.trim();
  const m = t.match(OPEN_VERB_RE);
  if (!m) return null;
  const body = t.slice(m[0].length);
  // Split at the first clause boundary: ", and", " and then", " then", " and", ",".
  const sep = body.match(/^(.+?)(?:\s*,\s*(?:and\s+)?(?:then\s+)?|\s+and\s+then\s+|\s+then\s+|\s+and\s+)(.+)$/i);
  if (!sep) return null;
  // "open https://… in Chrome": a URL in a specific browser.
  const inBrowser = sep[1].match(/^(\S+)\s+in\s+(?:the\s+)?(.+)$/i);
  if (inBrowser && looksLikeUrl(inBrowser[1]) && BROWSER_NAME_RE.test(inBrowser[2])) {
    const url = toUrl(unquote(inBrowser[1]));
    const target: OpenTarget = { url, label: url.replace(/^https?:\/\//i, "") };
    const rest = sep[2].trim().replace(/^(?:and|then)\s+/i, "");
    return rest ? { target, action: openAction(target, inBrowser[2].trim()), rest } : null;
  }
  const target = resolveOpenTarget(sep[1], { inBrowser: ctx.inBrowser, verb: m[1] });
  if (!target) return null;
  const rest = sep[2].trim().replace(/^(?:and|then)\s+/i, "");
  if (!rest) return null;
  return { target, action: openAction(target), rest };
}

export function openAction(target: OpenTarget, inApp?: string): Action {
  if (target.url) {
    return { name: "open", args: { url: target.url, ...(inApp ? { app: inApp } : {}) }, description: `Open ${target.label}${inApp ? ` in ${inApp}` : ""}`, origin: "user" };
  }
  return { name: "open", args: { app: target.app }, description: `Open ${target.label}`, origin: "user" };
}

// ── Arithmetic ("calculate 234 multiplied by 87") ──

const NUM = String.raw`-?\d[\d,]*(?:\.\d+)?`;
const OP_WORDS: [RegExp, string][] = [
  [/\bmultiplied by\b|\btimes\b|[×x✕*]/gi, "*"],
  [/\bdivided by\b|\bover\b|[÷/]/gi, "/"],
  [/\bplus\b|\+/gi, "+"],
  [/\bminus\b|−/gi, "-"],
];

/** Evaluate + - * / and parentheses exactly (no eval). Returns null for anything else. */
export function evaluateArithmetic(expr: string): number | null {
  const src = expr.replace(/\s+/g, "");
  let i = 0;
  const peek = () => src[i];
  function num(): number | null {
    const m = src.slice(i).match(/^\d+(?:\.\d+)?/);
    if (!m) return null;
    i += m[0].length;
    return Number(m[0]);
  }
  function factor(): number | null {
    if (peek() === "-") {
      i++;
      const f = factor();
      return f === null ? null : -f;
    }
    if (peek() === "(") {
      i++;
      const v = sum();
      if (peek() !== ")") return null;
      i++;
      return v;
    }
    return num();
  }
  function product(): number | null {
    let v = factor();
    while (v !== null && (peek() === "*" || peek() === "/")) {
      const op = src[i++];
      const r = factor();
      if (r === null) return null;
      v = op === "*" ? v * r : v / r;
    }
    return v;
  }
  function sum(): number | null {
    let v = product();
    while (v !== null && (peek() === "+" || peek() === "-")) {
      const op = src[i++];
      const r = product();
      if (r === null) return null;
      v = op === "+" ? v + r : v - r;
    }
    return v;
  }
  const v = sum();
  return v !== null && i === src.length && Number.isFinite(v) ? v : null;
}

export interface ArithmeticRequest {
  /** Canonical keystroke expression, e.g. `234*87`. */
  expr: string;
  /** Pretty expression for the user, e.g. `234 × 87`. */
  pretty: string;
  value: number;
}

/** "calculate 234 multiplied by 87", "what's 12.5 + 7", "234*87" → an exact arithmetic request. */
export function parseArithmetic(text: string): ArithmeticRequest | null {
  const m = text
    .trim()
    .replace(/[?.!]+$/, "")
    .match(/^(?:please\s+)?(?:calculate|compute|work out|what(?:'s| is)|add up|multiply|evaluate)?\s*(.+)$/i);
  if (!m) return null;
  let body = m[1].trim();
  if (!new RegExp(NUM).test(body)) return null;
  for (const [re, op] of OP_WORDS) body = body.replace(re, ` ${op} `);
  body = body.replace(/(\d),(\d{3})/g, "$1$2").replace(/\s+/g, " ").trim();
  if (!/^[\d.+\-*/() ]+$/.test(body) || !/[+\-*/]/.test(body.replace(/^-/, ""))) return null;
  const expr = body.replace(/\s+/g, "");
  const value = evaluateArithmetic(expr);
  if (value === null) return null;
  const pretty = body.replace(/\*/g, "×").replace(/\//g, "÷").replace(/\s+/g, " ");
  return { expr, pretty, value };
}

/** Format a result the way calculators display it (up to 10 decimals, no float noise). */
export function formatNumber(v: number): string {
  const rounded = Math.round(v * 1e10) / 1e10;
  return rounded.toLocaleString("en-US", { maximumFractionDigits: 10 });
}

/** A case-insensitive pattern matching `v` as displayed with or without thousands separators. */
export function numberPattern(v: number): string {
  const plain = String(Math.round(v * 1e10) / 1e10);
  const [int, frac] = plain.replace("-", "").split(".");
  const sep = "[,\\u00a0\\u202f' ]?";
  const intPat = int.split("").join(sep);
  return `(?:^|[^\\d])${v < 0 ? "[-−]" : ""}${intPat}${frac ? `[.,]${frac}` : ""}(?![\\d])`;
}

// ── Writing text ("write: Reflex can control my computer") ──

/** "write: X", "type X" (no target field) → the text to type into the focused document. */
export function parseWrite(text: string): string | null {
  const m = text.trim().match(/^(?:please\s+)?(write|type|type out|enter|jot down)\s*(:|-)?\s*(.+)$/is);
  if (!m) return null;
  const body = m[3].trim();
  const quoted = body.match(/^["“'‘](.*)["”'’][.!]?$/s);
  // Dictation needs to be explicit: "write: …", "type: …" or quoted text. "Write an email to Sam saying …"
  // is a task for the planner, and "type hello into the Name field" is a targeted command.
  if (!m[2] && !quoted) return null;
  if (!m[2] && /\s(?:in|into|in to|on)\s+(?:the\s+|my\s+)?\S+/i.test(body.slice(quoted ? quoted[0].length - 1 : 0))) return null;
  return (quoted ? quoted[1] : body).trim() || null;
}

// ── Web search and navigation ──

/** "search for Apple", "google apple", "look up the weather" → the query. */
export function parseSearch(text: string): { query: string; web: boolean } | null {
  const m = text
    .trim()
    .replace(/[.!]+$/, "")
    .match(/^(?:please\s+)?(?:search(?: the web| online| google)?(?: for)?|google|look up|find information (?:on|about))\s+(.+?)(\s+(?:on|in|using)\s+(?:the web|google|the internet|online))?$/i);
  if (!m) return null;
  return { query: unquote(m[1]), web: !!m[2] || /^google\b/i.test(text.trim()) || /search (the web|online|google)/i.test(text) };
}

export function parseNavigate(text: string): NavCommand | null {
  const t = text.trim().toLowerCase().replace(/[.!]+$/, "").replace(/^(please|reflex,?)\s+/, "");
  if (/^(go\s+)?back(\s+(a page|one page|to the previous page))?$/.test(t)) return "back";
  if (/^(go\s+)?forward(\s+(a page|one page))?$/.test(t)) return "forward";
  if (/^(reload|refresh)(\s+(the\s+)?(page|tab))?$/.test(t)) return "reload";
  return null;
}

// ── Constraints ("…but don't send it") ──

const CONSTRAINT_PATTERNS: [SensitiveCategory, RegExp][] = [
  ["external_message", /\b(?:do not|don'?t|never|without|but not)\s+(?:actually\s+)?(?:send(?:ing)?|post(?:ing)?|reply(?:ing)?|email(?:ing)?)\b/i],
  ["submit", /\b(?:do not|don'?t|never|without|but not)\s+(?:actually\s+)?(?:submit(?:ting)?|sav(?:e|ing) (?:it|the form)|creat(?:e|ing) it|confirm(?:ing)?)\b/i],
  ["delete", /\b(?:do not|don'?t|never|without)\s+(?:actually\s+)?(?:delet(?:e|ing)|remov(?:e|ing)|trash(?:ing)?)\b/i],
  ["payment", /\b(?:do not|don'?t|never|without)\s+(?:actually\s+)?(?:buy(?:ing)?|purchas(?:e|ing)|pay(?:ing)?|check(?:ing)? out|order(?:ing)?)\b/i],
  ["publish", /\b(?:do not|don'?t|never|without)\s+(?:actually\s+)?(?:publish(?:ing)?|deploy(?:ing)?|merg(?:e|ing))\b/i],
];

/** Sensitive categories the user ruled out in this request. */
export function parseConstraints(text: string): SensitiveCategory[] {
  return CONSTRAINT_PATTERNS.filter(([, re]) => re.test(text)).map(([c]) => c);
}

/** "Actually, don't submit it" — a constraint-only amendment to the running task. */
export function isAmendment(text: string): boolean {
  const t = text.trim().replace(/^(actually|wait|oh|and|also|hmm)[,\s]+/i, "");
  return parseConstraints(t).length > 0 && t.split(/\s+/).length <= 8;
}

/** "Summarize this page", "what does this email say", "read the article" → a read-only answer from the screen. */
export function parseReadRequest(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/^(please|reflex,?|can you|could you)\s+/, "");
  const thing = String.raw`(this|the|that|it)(\s+(page|site|website|article|email|message|document|screen|window|tab|post))?`;
  return new RegExp(
    String.raw`^(summari[sz]e(\s+${thing})?|give me (a )?(short |quick )?summary(\s+of\s+${thing})?|tl;?dr|what does ${thing} say|read ${thing}( to me| out loud)?|what is ${thing} about|explain ${thing})$`,
  ).test(t);
}

/**
 * A request that only asks for information ("summarize…", "what is…", "how many…", "check whether…"):
 * nothing on screen needs to change, so any click the model proposes must be confirmed.
 */
export function isInformationalGoal(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/^(please|reflex,?|can you|could you)\s+/, "");
  if (/\b(open|go to|click|press|fill|type|write|send|submit|create|delete|remove|buy|order|book|sign|log in|login|download|install|set|change|select|choose|search)\b/.test(t)) return false;
  return /^(summari[sz]e|tl;?dr|what|which|who|when|where|how (many|much|long|old)|is there|are there|does|do i|tell me|read|explain|describe|find out|check (if|whether))\b/.test(t);
}

/** "Do the same thing again", "again", "repeat that", "same as before". */
export function isRepeatRequest(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.!?]+$/, "").replace(/^(please|reflex,?|ok|okay|now)\s+/, "");
  return /^(?:(?:do|run|repeat|redo)\s+(?:it|that|this|the same(?:\s+(?:thing|task|one))?|what you did)(?:\s+again)?|again|same again|one more time|once more|do (?:it|that) once more|repeat|the same(?: thing)? again|(?:do )?the same(?:\s+(?:thing|task))? (?:as|like) (?:before|last time|earlier|yesterday))$/.test(t);
}
