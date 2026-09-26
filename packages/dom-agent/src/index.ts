/**
 * Reflex DOM agent — perception and pointer-free actions for web pages (§19, §28 level 2).
 *
 * Runs in an isolated world (extension content script / Electron isolated world):
 * it shares the DOM with the page but not JavaScript objects, so element handles
 * (refs) are private to Reflex and page scripts cannot tamper with them.
 * It never moves the native pointer and never synthesizes OS-level input.
 */

export type DomRole =
  | "button" | "link" | "textbox" | "searchbox" | "checkbox" | "radio" | "switch" | "combobox" | "listbox" | "option"
  | "menu" | "menuitem" | "menubar" | "tab" | "tablist" | "row" | "cell" | "columnheader" | "table" | "list" | "listitem"
  | "tree" | "treeitem" | "heading" | "text" | "image" | "slider" | "spinbutton" | "scrollarea" | "toolbar" | "dialog"
  | "alert" | "group" | "window" | "form" | "navigation" | "status" | "other";

export interface DomRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DomElement {
  ref: string;
  role: DomRole;
  label: string;
  value?: string;
  description?: string;
  placeholder?: string;
  states: {
    enabled: boolean;
    visible: boolean;
    focused?: boolean;
    selected?: boolean;
    checked?: boolean;
    expanded?: boolean;
    editable?: boolean;
    required?: boolean;
    secret?: boolean;
  };
  /** Viewport CSS pixels (top-level frame coordinates). */
  rect: DomRect;
  capabilities: string[];
  path: string;
  options?: string[];
  context?: string;
  depth: number;
}

export interface DomSnapshot {
  url: string;
  title: string;
  text: string;
  selection: string;
  elements: DomElement[];
  viewport: {
    innerWidth: number;
    innerHeight: number;
    outerWidth: number;
    outerHeight: number;
    screenX: number;
    screenY: number;
    devicePixelRatio: number;
    scrollX: number;
    scrollY: number;
  };
  hasFocus: boolean;
  fingerprint: string;
  truncated: boolean;
}

export type DomAction =
  | { name: "press"; variant?: "primary" | "secondary" | "double" }
  | { name: "set_text"; text: string }
  /** Insert text at the caret (appends when there is no caret). A trailing "\n" presses Enter. */
  | { name: "type"; text: string }
  | { name: "select"; option: string }
  | { name: "key_command"; command: string }
  | { name: "scroll"; direction: "up" | "down" | "left" | "right"; amount?: number }
  | { name: "hover" };

export interface DomActResult {
  ok: boolean;
  detail: string;
  failure?: "unsupported" | "needs_user_idle" | "failed" | "target_changed";
}

export interface DomActivity {
  lastKeyAt: number;
  lastPointerAt: number;
  /** Trusted user clicks (viewport CSS px) with timestamps (epoch ms). */
  clicks: { x: number; y: number; t: number }[];
}

export interface DomAgent {
  version: string;
  snapshot(opts?: { maxElements?: number }): DomSnapshot;
  act(ref: string, action: DomAction): Promise<DomActResult>;
  activity(): DomActivity;
  rectOf(ref: string): DomRect | null;
}

const INTERACTIVE_SELECTOR = [
  "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary", "[contenteditable='']", "[contenteditable='true']",
  "[role=button]", "[role=link]", "[role=checkbox]", "[role=radio]", "[role=switch]", "[role=tab]", "[role=menuitem]",
  "[role=menuitemcheckbox]", "[role=menuitemradio]", "[role=option]", "[role=combobox]", "[role=listbox]", "[role=textbox]",
  "[role=searchbox]", "[role=treeitem]", "[role=slider]", "[role=spinbutton]", "[onclick]", "[tabindex]:not([tabindex='-1'])",
].join(",");

const INFO_SELECTOR = "h1,h2,h3,h4,h5,h6,[role=heading],[role=status],[role=alert],[aria-live=polite],[aria-live=assertive],tr,[role=row],[role=dialog],dialog[open]";

const LANDMARK_SELECTOR = "fieldset,form,dialog,section,table,[role=dialog],[role=region],[role=group],[role=form],[role=navigation],[role=toolbar],[role=tabpanel],[role=grid],nav,main,aside";

const SECRET_AUTOCOMPLETE = /password|one-time-code|cc-number|cc-csc|cc-exp/i;

function collapse(s: string | null | undefined): string {
  return (s ?? "").replace(/\s+/g, " ").trim();
}

function clipText(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}

function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

function norm(s: string): string {
  return collapse(s).toLowerCase().replace(/[*:]+$/g, "").trim();
}

export function createDomAgent(win: Window & typeof globalThis): DomAgent {
  const doc = win.document;
  const ids = new WeakMap<Element, number>();
  const byId = new Map<number, WeakRef<Element>>();
  let nextId = 1;
  const activity: DomActivity = { lastKeyAt: 0, lastPointerAt: 0, clicks: [] };

  const listen = (d: Document) => {
    d.addEventListener("keydown", (e) => e.isTrusted && (activity.lastKeyAt = Date.now()), { capture: true, passive: true });
    d.addEventListener(
      "pointerdown",
      (e) => {
        if (!e.isTrusted) return;
        activity.lastPointerAt = Date.now();
        activity.clicks.push({ x: e.clientX, y: e.clientY, t: Date.now() });
        if (activity.clicks.length > 20) activity.clicks.shift();
      },
      { capture: true, passive: true },
    );
  };
  listen(doc);

  const refFor = (el: Element, frame: number): string => {
    let id = ids.get(el);
    if (!id) {
      id = nextId++;
      ids.set(el, id);
      byId.set(id, new WeakRef(el));
    }
    return `d${frame}:${id}`;
  };

  const resolveRef = (ref: string): Element | null => {
    const m = ref.match(/^d\d+:(\d+)$/);
    if (!m) return null;
    const el = byId.get(Number(m[1]))?.deref() ?? null;
    return el && el.isConnected ? el : null;
  };

  const layoutAvailable = (): boolean => {
    const r = doc.documentElement.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  };

  const textOfIds = (idList: string, root: Document | ShadowRoot): string =>
    idList
      .split(/\s+/)
      .map((id) => (root.getElementById ? root.getElementById(id) : doc.getElementById(id)))
      .map((e) => collapse(e?.textContent))
      .filter(Boolean)
      .join(" ");

  function accessibleName(el: Element): string {
    const root = el.getRootNode() as Document | ShadowRoot;
    const labelledby = el.getAttribute("aria-labelledby");
    if (labelledby) {
      const t = textOfIds(labelledby, root);
      if (t) return t;
    }
    const aria = collapse(el.getAttribute("aria-label"));
    if (aria) return aria;
    const tag = el.tagName.toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") {
      const input = el as HTMLInputElement;
      // Label text without the text of controls nested inside the label (e.g. <option>s).
      const labelText = (lab: Element) => {
        const clone = lab.cloneNode(true) as Element;
        clone.querySelectorAll("input,select,textarea,button").forEach((n) => n.remove());
        return collapse(clone.textContent);
      };
      if (input.id) {
        const lab = (root as Document).querySelector?.(`label[for="${CSS.escape(input.id)}"]`);
        if (lab) {
          const t = labelText(lab);
          if (t) return t;
        }
      }
      const wrap = el.closest("label");
      if (wrap) {
        const t = labelText(wrap);
        if (t) return t;
      }
      const type = (input.getAttribute("type") ?? "").toLowerCase();
      if (["submit", "button", "reset"].includes(type) && input.value) return collapse(input.value);
      if (type === "image") return collapse(input.getAttribute("alt"));
      return collapse(el.getAttribute("title")) || collapse(input.getAttribute("placeholder")) || "";
    }
    if (tag === "img") return collapse(el.getAttribute("alt")) || collapse(el.getAttribute("title"));
    if (tag === "tr" || el.getAttribute("role") === "row") {
      return clipText(
        Array.from(el.children)
          .map((c) => collapse((c as HTMLElement).innerText ?? c.textContent))
          .filter(Boolean)
          .join(" "),
        160,
      );
    }
    let text = collapse((el as HTMLElement).innerText ?? el.textContent);
    if (!text) {
      const img = el.querySelector("img[alt],svg[aria-label],[aria-label]");
      if (img) text = collapse(img.getAttribute("alt") ?? img.getAttribute("aria-label"));
    }
    return clipText(text || collapse(el.getAttribute("title")), 120);
  }

  function roleOf(el: Element): DomRole {
    const explicit = el.getAttribute("role")?.split(/\s+/)[0];
    if (explicit) {
      if (explicit === "menuitemcheckbox" || explicit === "menuitemradio") return "menuitem";
      if (explicit === "gridcell") return "cell";
      if (explicit === "grid" || explicit === "treegrid") return "table";
      if (explicit === "presentation" || explicit === "none") return "other";
      return explicit as DomRole;
    }
    const tag = el.tagName.toLowerCase();
    switch (tag) {
      case "a":
        return el.hasAttribute("href") ? "link" : "other";
      case "button":
      case "summary":
        return "button";
      case "select":
        return (el as HTMLSelectElement).multiple ? "listbox" : "combobox";
      case "textarea":
        return "textbox";
      case "input": {
        const t = ((el as HTMLInputElement).type || "text").toLowerCase();
        if (["button", "submit", "reset", "image"].includes(t)) return "button";
        if (t === "checkbox") return "checkbox";
        if (t === "radio") return "radio";
        if (t === "search") return "searchbox";
        if (t === "range") return "slider";
        if (t === "number") return "spinbutton";
        return "textbox";
      }
      case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
        return "heading";
      case "tr":
        return "row";
      case "dialog":
        return "dialog";
      case "img":
        return "image";
    }
    if ((el as HTMLElement).isContentEditable) return "textbox";
    return "button"; // onclick / tabindex elements act like buttons
  }

  function contextOf(el: Element): string | undefined {
    let n: Element | null = el.parentElement;
    for (let depth = 0; n && depth < 12; depth++, n = n.parentElement) {
      if (!n.matches(LANDMARK_SELECTOR)) continue;
      const tag = n.tagName.toLowerCase();
      if (tag === "fieldset") {
        const lg = n.querySelector(":scope > legend");
        if (lg) return collapse(lg.textContent);
      }
      if (tag === "table") {
        const cap = n.querySelector(":scope > caption");
        if (cap) return collapse(cap.textContent);
      }
      const lb = n.getAttribute("aria-labelledby");
      if (lb) {
        const t = textOfIds(lb, n.getRootNode() as Document);
        if (t) return t;
      }
      const al = collapse(n.getAttribute("aria-label"));
      if (al) return al;
      const h = n.querySelector("h1,h2,h3,h4,[role=heading]");
      if (h && h !== el) return clipText(collapse(h.textContent), 60);
    }
    return undefined;
  }

  function isSecret(el: Element): boolean {
    if (el.tagName.toLowerCase() !== "input") return false;
    const i = el as HTMLInputElement;
    return i.type === "password" || SECRET_AUTOCOMPLETE.test(i.autocomplete || i.getAttribute("autocomplete") || "");
  }

  function valueOf(el: Element, role: DomRole): string | undefined {
    const tag = el.tagName.toLowerCase();
    if (isSecret(el)) return undefined;
    if (tag === "select") {
      const s = el as HTMLSelectElement;
      return collapse(s.selectedOptions?.[0]?.textContent ?? s.value);
    }
    if (tag === "input" || tag === "textarea") {
      const t = (el as HTMLInputElement).type;
      if (t === "checkbox" || t === "radio" || t === "button" || t === "submit") return undefined;
      return (el as HTMLInputElement).value;
    }
    if ((el as HTMLElement).isContentEditable) return clipText(collapse((el as HTMLElement).innerText), 400);
    const now = el.getAttribute("aria-valuenow") ?? el.getAttribute("aria-valuetext");
    if (now) return now;
    if (role === "combobox") return collapse(el.textContent);
    return undefined;
  }

  function isVisible(el: Element, rect: DOMRect, layout: boolean): boolean {
    if (!layout) {
      const st = (el as HTMLElement).hidden || el.closest("[hidden]");
      return !st;
    }
    if (rect.width <= 0 || rect.height <= 0) return false;
    const he = el as HTMLElement & { checkVisibility?: (o?: object) => boolean };
    if (typeof he.checkVisibility === "function") return he.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const cs = win.getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0";
  }

  interface Walk {
    el: Element;
    frame: number;
    offset: { x: number; y: number };
    depth: number;
  }

  function collect(): { items: Walk[]; frames: number } {
    const items: Walk[] = [];
    const seen = new Set<Element>();
    let frames = 0;
    const visit = (root: Document | ShadowRoot, frame: number, offset: { x: number; y: number }, depth: number) => {
      root.querySelectorAll(`${INTERACTIVE_SELECTOR},${INFO_SELECTOR}`).forEach((el) => {
        if (!seen.has(el)) {
          seen.add(el);
          items.push({ el, frame, offset, depth });
        }
      });
      // Open shadow roots (web-component UIs such as ServiceNow Next Experience).
      root.querySelectorAll("*").forEach((host) => {
        const sr = (host as Element).shadowRoot;
        if (sr) visit(sr, frame, offset, depth + 1);
      });
      // Same-origin iframes.
      root.querySelectorAll("iframe,frame").forEach((f) => {
        try {
          const fd = (f as HTMLIFrameElement).contentDocument;
          if (!fd) return;
          const r = f.getBoundingClientRect();
          frames++;
          visit(fd, frames, { x: offset.x + r.left, y: offset.y + r.top }, depth + 1);
        } catch {
          // cross-origin: handled by the extension's per-frame content script
        }
      });
    };
    visit(doc, 0, { x: 0, y: 0 }, 0);
    return { items, frames };
  }

  function pathOf(el: Element, role: DomRole, label: string): string {
    const parts: string[] = [];
    let n: Element | null = el.parentElement;
    for (let i = 0; n && i < 20; i++, n = n.parentElement) {
      if (n.matches(LANDMARK_SELECTOR)) {
        const name = collapse(n.getAttribute("aria-label")) || (n.id ? `#${n.id}` : "");
        parts.unshift(`${n.getAttribute("role") ?? n.tagName.toLowerCase()}${name ? `[${clipText(name, 30)}]` : ""}`);
      }
    }
    parts.push(`${role}[${clipText(label, 40)}]`);
    return parts.join("/");
  }

  function snapshot(opts: { maxElements?: number } = {}): DomSnapshot {
    const max = opts.maxElements ?? 600;
    const layout = layoutAvailable();
    const { items } = collect();
    const els: DomElement[] = [];
    const vw = win.innerWidth || 1;
    const vh = win.innerHeight || 1;
    const active = doc.activeElement;
    for (const { el, frame, offset, depth } of items) {
      const r = el.getBoundingClientRect();
      if (!isVisible(el, r, layout)) continue;
      const role = roleOf(el);
      if (role === "other") continue;
      let label = accessibleName(el);
      if (!label && (role === "heading" || role === "row" || role === "status" || role === "alert")) label = clipText(collapse((el as HTMLElement).innerText ?? el.textContent), 160);
      const placeholder = collapse(el.getAttribute("placeholder")) || undefined;
      if (!label && !placeholder && ["button", "link", "row", "heading", "status", "alert"].includes(role) && !el.querySelector("img,svg")) continue;
      const rect = { x: r.left + offset.x, y: r.top + offset.y, w: r.width, h: r.height };
      const inViewport = !layout || (rect.x + rect.w > 0 && rect.y + rect.h > 0 && rect.x < vw && rect.y < vh);
      const input = el as HTMLInputElement;
      const disabled = (input as { disabled?: boolean }).disabled === true || el.getAttribute("aria-disabled") === "true" || !!el.closest("fieldset[disabled]");
      const editable =
        ((el.tagName === "INPUT" && !["checkbox", "radio", "button", "submit", "reset", "image", "range", "file", "color"].includes(input.type)) ||
          el.tagName === "TEXTAREA" ||
          (el as HTMLElement).isContentEditable ||
          role === "textbox" ||
          role === "searchbox") &&
        !input.readOnly &&
        !disabled;
      const checkedAttr = el.getAttribute("aria-checked");
      const states: DomElement["states"] = {
        enabled: !disabled,
        visible: inViewport,
        ...(active === el ? { focused: true } : {}),
        ...(input.type === "checkbox" || input.type === "radio" ? { checked: !!input.checked } : checkedAttr ? { checked: checkedAttr === "true" } : {}),
        ...(el.getAttribute("aria-selected") ? { selected: el.getAttribute("aria-selected") === "true" } : {}),
        ...(el.getAttribute("aria-expanded") ? { expanded: el.getAttribute("aria-expanded") === "true" } : {}),
        ...(editable ? { editable: true } : {}),
        ...(input.required || el.getAttribute("aria-required") === "true" ? { required: true } : {}),
        ...(isSecret(el) ? { secret: true } : {}),
      };
      const caps: string[] = [];
      if (["button", "link", "checkbox", "radio", "switch", "tab", "menuitem", "option", "treeitem", "row", "cell"].includes(role)) caps.push("press");
      if (editable) caps.push("set_text", "key_command");
      if (role === "combobox" || role === "listbox") caps.push("select", "press");
      caps.push("hover");
      let options: string[] | undefined;
      if (el.tagName === "SELECT") options = Array.from((el as HTMLSelectElement).options).map((o) => collapse(o.textContent)).slice(0, 80);
      const description = collapse(el.getAttribute("aria-description") ?? el.getAttribute("title")) || undefined;
      const e: DomElement = {
        ref: refFor(el, frame),
        role,
        label,
        states,
        rect,
        capabilities: caps,
        path: pathOf(el, role, label || placeholder || ""),
        depth,
      };
      const value = valueOf(el, role);
      if (value !== undefined) e.value = clipText(value, 400);
      if (placeholder) e.placeholder = placeholder;
      if (description && description !== label) e.description = description;
      if (options) e.options = options;
      const context = contextOf(el);
      if (context && context !== label) e.context = context;
      els.push(e);
    }
    // Prefer elements in the viewport when truncating.
    let truncated = false;
    let out = els;
    if (els.length > max) {
      truncated = true;
      const inView = els.filter((e) => e.states.visible);
      const rest = els.filter((e) => !e.states.visible);
      out = [...inView, ...rest].slice(0, max);
    }
    const bodyText = clipText(collapse((doc.body as HTMLElement | null)?.innerText ?? doc.body?.textContent ?? ""), 3000);
    const status = els.filter((e) => e.role === "status" || e.role === "alert" || e.role === "heading").map((e) => e.label);
    const text = [...new Set(status)].join("\n") + (bodyText ? "\n" + bodyText : "");
    const sel = win.getSelection?.()?.toString() ?? "";
    const fp = fnv1a(
      JSON.stringify([
        win.location.href,
        out.map((e) => [e.role, e.label, e.value ?? "", e.states.checked, e.states.selected, e.states.expanded, e.states.enabled]),
        status,
      ]),
    );
    return {
      url: win.location.href,
      title: doc.title,
      text: clipText(text, 4000),
      selection: clipText(collapse(sel), 2000),
      elements: out,
      viewport: {
        innerWidth: win.innerWidth,
        innerHeight: win.innerHeight,
        outerWidth: win.outerWidth,
        outerHeight: win.outerHeight,
        screenX: win.screenX,
        screenY: win.screenY,
        devicePixelRatio: win.devicePixelRatio || 1,
        scrollX: win.scrollX,
        scrollY: win.scrollY,
      },
      hasFocus: doc.hasFocus(),
      fingerprint: fp,
      truncated,
    };
  }

  const userTyping = (): boolean => Date.now() - activity.lastKeyAt < 1500 && doc.hasFocus();

  function center(el: Element): { clientX: number; clientY: number } {
    const r = el.getBoundingClientRect();
    return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
  }

  function mouse(el: Element, type: string, extra: MouseEventInit = {}): void {
    const Ctor = type.startsWith("pointer") && typeof win.PointerEvent === "function" ? win.PointerEvent : win.MouseEvent;
    el.dispatchEvent(new Ctor(type, { bubbles: true, cancelable: true, composed: true, view: win, button: 0, ...center(el), ...extra }));
  }

  function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
    const proto = el instanceof win.HTMLTextAreaElement ? win.HTMLTextAreaElement.prototype : el instanceof win.HTMLSelectElement ? win.HTMLSelectElement.prototype : win.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
  }

  function fireInput(el: Element, data: string | null): void {
    const IE = typeof win.InputEvent === "function" ? win.InputEvent : win.Event;
    el.dispatchEvent(new IE("input", { bubbles: true, composed: true, ...(IE !== win.Event ? { inputType: "insertText", data } : {}) } as EventInit));
    el.dispatchEvent(new win.Event("change", { bubbles: true, composed: true }));
  }

  function findOptionText(options: string[], want: string): number {
    const w = norm(want);
    let i = options.findIndex((o) => norm(o) === w);
    if (i < 0) i = options.findIndex((o) => norm(o).startsWith(w));
    if (i < 0) i = options.findIndex((o) => norm(o).includes(w));
    return i;
  }

  const KEY_MAP: Record<string, { key: string; code: string; keyCode: number }> = {
    enter: { key: "Enter", code: "Enter", keyCode: 13 },
    submit: { key: "Enter", code: "Enter", keyCode: 13 },
    escape: { key: "Escape", code: "Escape", keyCode: 27 },
    arrow_up: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
    arrow_down: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
    arrow_left: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
    arrow_right: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
    page_up: { key: "PageUp", code: "PageUp", keyCode: 33 },
    page_down: { key: "PageDown", code: "PageDown", keyCode: 34 },
    home: { key: "Home", code: "Home", keyCode: 36 },
    end: { key: "End", code: "End", keyCode: 35 },
  };

  /** The element with keyboard focus inside this page (through open shadow roots). */
  function focusedElement(): Element | null {
    let a: Element | null = doc.activeElement;
    while (a && (a as HTMLElement).shadowRoot?.activeElement) a = (a as HTMLElement).shadowRoot!.activeElement;
    return a && a !== doc.body ? a : null;
  }

  async function act(ref: string, action: DomAction): Promise<DomActResult> {
    const el = ref === "@focused" ? focusedElement() : resolveRef(ref);
    if (!el) return { ok: false, detail: "element is gone", failure: "target_changed" };
    const he = el as HTMLElement;
    if ((el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true") return { ok: false, detail: "element is disabled", failure: "failed" };
    try {
      if (action.name !== "hover" && action.name !== "scroll") he.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    } catch {
      // ignore
    }
    switch (action.name) {
      case "hover":
        for (const t of ["pointerover", "pointerenter", "mouseover", "mouseenter", "pointermove", "mousemove"]) mouse(el, t);
        return { ok: true, detail: "hovered" };
      case "press": {
        if (action.variant === "secondary") {
          mouse(el, "contextmenu", { button: 2 });
          return { ok: true, detail: "opened context menu" };
        }
        const times = action.variant === "double" ? 2 : 1;
        for (let i = 0; i < times; i++) {
          mouse(el, "pointerdown");
          mouse(el, "mousedown");
          mouse(el, "pointerup");
          mouse(el, "mouseup");
          he.click();
        }
        if (action.variant === "double") mouse(el, "dblclick");
        return { ok: true, detail: "pressed" };
      }
      case "set_text": {
        const tag = el.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") {
          const input = el as HTMLInputElement;
          if (input.readOnly) return { ok: false, detail: "field is read-only", failure: "failed" };
          setNativeValue(input, action.text);
          fireInput(el, action.text);
          return { ok: true, detail: "text set" };
        }
        if (he.isContentEditable) {
          // Editing rich text needs DOM focus inside this page; never while the user is typing here.
          if (userTyping()) return { ok: false, detail: "you're typing in this page", failure: "needs_user_idle" };
          he.focus({ preventScroll: true });
          const selection = win.getSelection();
          const range = doc.createRange();
          range.selectNodeContents(he);
          selection?.removeAllRanges();
          selection?.addRange(range);
          const ok = doc.execCommand?.("insertText", false, action.text);
          if (!ok) {
            he.textContent = action.text;
            fireInput(el, action.text);
          }
          return { ok: true, detail: "text set" };
        }
        return { ok: false, detail: "element is not a text field", failure: "failed" };
      }
      case "type": {
        const enter = /\n$/.test(action.text);
        const text = action.text.replace(/\n$/, "");
        if (isSecret(el)) return { ok: false, detail: "secret field", failure: "failed" };
        if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
          const input = el as HTMLInputElement;
          if (input.readOnly) return { ok: false, detail: "field is read-only", failure: "failed" };
          const start = input.selectionStart ?? input.value.length;
          const end = input.selectionEnd ?? input.value.length;
          setNativeValue(input, input.value.slice(0, start) + text + input.value.slice(end));
          input.setSelectionRange?.(start + text.length, start + text.length);
          fireInput(el, text);
        } else if (he.isContentEditable) {
          if (userTyping()) return { ok: false, detail: "you're typing in this page", failure: "needs_user_idle" };
          he.focus({ preventScroll: true });
          if (!doc.execCommand?.("insertText", false, text)) {
            he.textContent = (he.textContent ?? "") + text;
            fireInput(el, text);
          }
        } else return { ok: false, detail: "element is not a text field", failure: "failed" };
        if (enter) return act(ref, { name: "key_command", command: "enter" });
        return { ok: true, detail: "typed" };
      }
      case "select": {
        if (el.tagName === "SELECT") {
          const s = el as HTMLSelectElement;
          const texts = Array.from(s.options).map((o) => collapse(o.textContent));
          const i = findOptionText(texts, action.option);
          if (i < 0) return { ok: false, detail: `no option “${action.option}”`, failure: "failed" };
          setNativeValue(s, s.options[i].value);
          s.selectedIndex = i;
          fireInput(el, null);
          return { ok: true, detail: `selected ${texts[i]}` };
        }
        // Custom ARIA combobox/listbox: open it, then press the matching option.
        if (el.getAttribute("role") !== "listbox") {
          mouse(el, "pointerdown");
          mouse(el, "mousedown");
          mouse(el, "pointerup");
          mouse(el, "mouseup");
          he.click();
          await new Promise((r) => setTimeout(r, 120));
        }
        const controls = el.getAttribute("aria-controls") || el.getAttribute("aria-owns");
        const scope: ParentNode = (controls && doc.getElementById(controls)) || doc;
        const opts = Array.from(scope.querySelectorAll("[role=option],[role=menuitem],[role=menuitemradio]")) as HTMLElement[];
        const i = findOptionText(opts.map((o) => collapse(o.innerText ?? o.textContent)), action.option);
        if (i < 0) return { ok: false, detail: `no option “${action.option}”`, failure: "failed" };
        mouse(opts[i], "pointerdown");
        mouse(opts[i], "mousedown");
        mouse(opts[i], "pointerup");
        mouse(opts[i], "mouseup");
        opts[i].click();
        return { ok: true, detail: `selected ${action.option}` };
      }
      case "key_command": {
        const cmd = action.command;
        const input = el as HTMLInputElement;
        if (cmd === "submit" || cmd === "enter") {
          const k = KEY_MAP.enter;
          const down = new win.KeyboardEvent("keydown", { ...k, bubbles: true, cancelable: true, composed: true });
          const proceed = el.dispatchEvent(down);
          el.dispatchEvent(new win.KeyboardEvent("keypress", { ...k, bubbles: true, cancelable: true, composed: true }));
          el.dispatchEvent(new win.KeyboardEvent("keyup", { ...k, bubbles: true, cancelable: true, composed: true }));
          // Native behavior of Enter in a single-line field: implicit form submission.
          const form = input.form ?? el.closest("form");
          if (proceed && form && (el.tagName === "INPUT" || el.tagName === "SELECT")) {
            if (typeof form.requestSubmit === "function") form.requestSubmit();
            else form.submit();
          }
          return { ok: true, detail: "enter sent" };
        }
        if (cmd === "select_all" && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
          input.setSelectionRange?.(0, input.value.length);
          return { ok: true, detail: "selected all" };
        }
        if (cmd === "delete_backward" && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
          setNativeValue(input, input.value.slice(0, -1));
          fireInput(el, null);
          return { ok: true, detail: "deleted" };
        }
        if ((cmd === "arrow_down" || cmd === "arrow_up") && el.tagName === "SELECT") {
          const s = el as HTMLSelectElement;
          s.selectedIndex = Math.max(0, Math.min(s.options.length - 1, s.selectedIndex + (cmd === "arrow_down" ? 1 : -1)));
          fireInput(el, null);
          return { ok: true, detail: "moved selection" };
        }
        if (cmd === "page_up" || cmd === "page_down" || cmd === "home" || cmd === "end") {
          const sc = (el as HTMLElement).scrollHeight > (el as HTMLElement).clientHeight ? (el as HTMLElement) : doc.scrollingElement;
          if (sc) {
            if (cmd === "home") sc.scrollTop = 0;
            else if (cmd === "end") sc.scrollTop = sc.scrollHeight;
            else sc.scrollBy({ top: (cmd === "page_down" ? 1 : -1) * sc.clientHeight * 0.9 });
          }
          return { ok: true, detail: "scrolled" };
        }
        const k = KEY_MAP[cmd];
        if (k) {
          el.dispatchEvent(new win.KeyboardEvent("keydown", { ...k, bubbles: true, cancelable: true, composed: true }));
          el.dispatchEvent(new win.KeyboardEvent("keyup", { ...k, bubbles: true, cancelable: true, composed: true }));
          return { ok: true, detail: `${cmd} sent` };
        }
        // tab_next / tab_prev / undo would move or depend on real focus: Guide mode.
        return { ok: false, detail: `${cmd} needs real keyboard focus`, failure: "unsupported" };
      }
      case "scroll": {
        const amount = (action.amount ?? 3) * 120;
        const dy = action.direction === "down" ? amount : action.direction === "up" ? -amount : 0;
        const dx = action.direction === "right" ? amount : action.direction === "left" ? -amount : 0;
        const target = (el as HTMLElement).scrollHeight > (el as HTMLElement).clientHeight + 4 ? (el as HTMLElement) : doc.scrollingElement;
        target?.scrollBy({ top: dy, left: dx, behavior: "instant" as ScrollBehavior });
        return { ok: true, detail: "scrolled" };
      }
    }
  }

  return {
    version: "1.0.0",
    snapshot,
    act,
    activity: () => ({ ...activity, clicks: [...activity.clicks] }),
    rectOf(ref: string) {
      const el = resolveRef(ref);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, w: r.width, h: r.height };
    },
  };
}
