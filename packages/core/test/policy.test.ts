import { describe, expect, it } from "vitest";
import { PermissionKernel } from "../src/policy/kernel.js";
import { assessRisk, categoriesForText, redactSecrets } from "../src/policy/risk.js";
import { AuditLog, type AuditEntry } from "../src/policy/audit.js";
import { BudgetTracker, MemorySpendStore, withinWorkingHours } from "../src/policy/budget.js";
import { defaultSettings, effectiveBudget, sanitizeSettings } from "../src/settings.js";
import { entitlementsFor } from "../src/plans/entitlements.js";
import type { Action, ScreenObservation, UIElement } from "../src/types.js";

const el = (role: UIElement["role"], label: string, extra: Partial<UIElement> = {}): UIElement => ({
  ref: "r1",
  role,
  label,
  states: { enabled: true, editable: role === "textbox", ...(extra.states ?? {}) },
  capabilities: role === "textbox" ? ["set_text"] : ["press"],
  path: `w/${role}[${label}]`,
  depth: 1,
  ...extra,
});

const obs = (app = "Practice Desk", domain?: string): ScreenObservation => ({
  id: "o",
  takenAt: 0,
  surfaceId: "s",
  backend: "dom",
  app: { name: app, ...(domain ? { domain } : {}) },
  window: { title: "" },
  elements: [],
  text: "",
  fingerprint: "f",
  layer: "structured",
});

function kernel(mut?: (s: ReturnType<typeof defaultSettings>) => void) {
  const s = defaultSettings("macos");
  s.permissions.mode = "act";
  mut?.(s);
  let halted = false;
  const k = new PermissionKernel(() => ({ permissions: s.permissions, budget: s.budget, halted }));
  return { k, s, halt: () => (halted = true) };
}

const ctx = (target?: UIElement, o = obs(), seq = 1) => ({ taskId: "t", seq, observation: o, target, firstRun: false, appAllowedOnce: false });

describe("risk classification (Level 0)", () => {
  it("classifies sensitive categories and view-only safe labels", () => {
    expect(categoriesForText("Delete incident")).toContain("delete");
    expect(categoriesForText("Pay now")).toContain("payment");
    expect(categoriesForText("Send")).toContain("external_message");
    expect(categoriesForText("Submit")).toContain("submit");
    expect(categoriesForText("Apply filter")).toEqual([]);
    expect(categoriesForText("Search")).toEqual([]);
    expect(categoriesForText("Cancel")).toEqual([]);
  });

  it("treats enter in a search box as non-sensitive but enter in a form field as submit", () => {
    const a: Action = { name: "key_command", args: { command: "enter" } };
    expect(assessRisk(a, el("searchbox", "Search")).categories).toEqual([]);
    expect(assessRisk(a, el("textbox", "Comment")).categories).toEqual(["submit"]);
  });

  it("redacts dictated secrets", () => {
    expect(redactSecrets('type "hunter2" into the password field')).toBe('type "[hidden]" into the password field');
    expect(redactSecrets("my PIN is 1234 please")).toBe("my PIN is [hidden] please");
    expect(redactSecrets("type hello into Search")).toBe("type hello into Search");
  });
});

describe("permission kernel", () => {
  it("is read-only by default until action permission is granted", () => {
    const { k } = kernel((s) => (s.permissions.mode = "read_only"));
    const v = k.check({ name: "press", target: { label: "Save" }, args: {} }, ctx(el("button", "Save")));
    expect(v.decision).toBe("block");
    expect(v.rule).toBe("policy.read_only");
    expect(v.guideAllowed).toBe(true);
    // View-only interactions are still allowed.
    expect(k.check({ name: "scroll", args: { direction: "down" } }, ctx()).decision).toBe("allow");
  });

  it("requires confirmation for sensitive actions every time, bound to one action", () => {
    const { k } = kernel();
    const del = el("button", "Delete");
    const a: Action = { name: "press", target: { label: "Delete" }, args: {} };
    const v1 = k.check(a, ctx(del, obs(), 1));
    expect(v1.decision).toBe("confirm");
    expect(k.approve(v1.confirmationId!)).toBe(true);
    expect(k.check(a, ctx(del, obs(), 1)).decision).toBe("allow_with_logging");
    k.consume(v1.confirmationId);
    // The same action later (new sequence number) needs a fresh confirmation — no blanket approval.
    expect(k.check(a, ctx(del, obs(), 2)).decision).toBe("confirm");
    // Approving an id that was never issued does nothing.
    expect(k.approve("cf_forged")).toBe(false);
  });

  it("never types credentials and never sends untargeted keystrokes", () => {
    const { k } = kernel();
    const pw = el("textbox", "Password", { states: { enabled: true, editable: true, secret: true } });
    expect(k.check({ name: "set_text", target: { label: "Password" }, args: { text: "x" } }, ctx(pw)).rule).toBe("policy.credential");
    expect(k.check({ name: "key_command", args: { command: "enter" } }, ctx()).rule).toBe("policy.untargeted_keys");
    expect(k.check({ name: "key_command", target: { label: "x" }, args: { command: "paste" as never } }, ctx(el("textbox", "x"))).rule).toBe("policy.invalid_key_command");
  });

  it("asks per app, honors denies, and enforces the budget's app list and risk ceiling", () => {
    const { k } = kernel((s) => {
      s.permissions.apps = { mail: "deny" };
      s.budget.allowedApps = ["practice desk", "servicenow"];
    });
    const b = el("button", "Archive");
    expect(k.check({ name: "press", target: { label: "Archive" }, args: {} }, ctx(b, obs("Notes"))).rule).toBe("budget.app");
    expect(k.check({ name: "press", target: { label: "Archive" }, args: {} }, ctx(b, obs("Mail"))).rule).toBe("policy.app_denied");
    expect(k.check({ name: "press", target: { label: "Open" }, args: {} }, ctx(el("button", "Open"), obs("ServiceNow", "acme.service-now.com"))).rule).toBe(
      "policy.app_permission",
    );
    const { k: k2 } = kernel((s) => (s.budget.maxRiskLevel = "medium"));
    expect(k2.check({ name: "press", target: { label: "Delete" }, args: {} }, ctx(el("button", "Delete"))).rule).toBe("budget.risk");
  });

  it("blocks everything that acts while halted", () => {
    const { k, halt } = kernel();
    halt();
    expect(k.check({ name: "press", target: { label: "Save" }, args: {} }, ctx(el("button", "Save"))).rule).toBe("policy.halted");
  });

  it("first run of a learned workflow confirms state-changing steps above low risk", () => {
    const { k } = kernel((s) => (s.permissions.firstRunSkipLowRisk = false));
    const v = k.check({ name: "press", target: { label: "Save" }, args: {} }, { ...ctx(el("button", "Save")), firstRun: true });
    expect(v.rule).toBe("learning.first_run");
  });
});

describe("audit log", () => {
  it("is a tamper-evident hash chain", () => {
    const lines: string[] = [];
    const log = new AuditLog({ append: (l) => lines.push(l) });
    log.record("a", { x: 1 });
    log.record("b", { y: 2 }, "t1");
    log.record("c", {});
    const entries = lines.map((l) => JSON.parse(l) as AuditEntry);
    expect(AuditLog.verify(entries)).toEqual({ ok: true });
    const tampered = structuredClone(entries);
    tampered[1].data = { y: 3 };
    expect(AuditLog.verify(tampered).ok).toBe(false);
    expect(AuditLog.verify([entries[0], entries[2]]).ok).toBe(false);
  });
});

describe("autonomy budget", () => {
  it("caps user limits; every plan includes the cloud tier", () => {
    const s = defaultSettings("windows");
    s.budget.maxTaskMinutes = 300;
    s.budget.maxCloudSpendPerTaskUsd = 3;
    expect(effectiveBudget(s.budget, entitlementsFor("free")).maxTaskMinutes).toBe(120);
    expect(effectiveBudget(s.budget, entitlementsFor("free")).maxCloudSpendPerTaskUsd).toBe(3);
    expect(effectiveBudget(s.budget, entitlementsFor("pro")).maxTaskMinutes).toBe(120);
  });

  it("tracks duration, actions and cloud spend; time waiting for the user doesn't count", () => {
    let now = 1_000_000;
    const s = defaultSettings("linux");
    s.budget.maxTaskMinutes = 1;
    s.budget.maxActionsPerTask = 3;
    s.budget.maxCloudSpendPerTaskUsd = 0.1;
    s.budget.maxCloudSpendPerDayUsd = 0.15;
    const spend = new MemorySpendStore();
    const b = new BudgetTracker(() => s.budget, spend, () => now);
    const st = b.start("t");
    b.recordAction(st);
    b.recordAction(st);
    expect(b.check(st).ok).toBe(true);
    b.recordAction(st);
    expect(b.check(st)).toMatchObject({ ok: false, rule: "budget.actions" });
    b.extend(st, "budget.actions");
    expect(b.check(st).ok).toBe(true);
    now += 50_000;
    b.addWaiting(st, 40_000);
    expect(b.check(st).ok).toBe(true);
    now += 60_000;
    expect(b.check(st)).toMatchObject({ ok: false, rule: "budget.duration" });
    expect(b.canSpendCloud(st, 0.05)).toBe(true);
    b.recordCloud(st, 0.09);
    expect(b.canSpendCloud(st, 0.05)).toBe(false);
    const st2 = b.start("t2");
    expect(b.cloudRemaining(st2)).toBeCloseTo(0.06, 5); // daily cap shared across tasks
  });

  it("working hours, including windows that cross midnight", () => {
    const wh = { enabled: true, days: [1, 2, 3, 4, 5], start: "09:00", end: "17:00" };
    expect(withinWorkingHours(wh, new Date(2026, 8, 21, 10, 0))).toBe(true); // Monday
    expect(withinWorkingHours(wh, new Date(2026, 8, 21, 18, 0))).toBe(false);
    expect(withinWorkingHours(wh, new Date(2026, 8, 20, 10, 0))).toBe(false); // Sunday
    const night = { enabled: true, days: [5], start: "22:00", end: "06:00" };
    expect(withinWorkingHours(night, new Date(2026, 8, 25, 23, 0))).toBe(true); // Friday night
    expect(withinWorkingHours(night, new Date(2026, 8, 26, 2, 0))).toBe(true); // early Saturday belongs to Friday
    expect(withinWorkingHours(night, new Date(2026, 8, 26, 23, 0))).toBe(false);
  });
});

describe("settings sanitization", () => {
  it("fills defaults, clamps values and drops unknown keys", () => {
    const s = sanitizeSettings(
      { voice: { rate: 9, volume: -1, verbosity: "loud" }, cursor: { accent: "red" }, budget: { maxRiskLevel: "extreme", workingHours: { start: "25:00" } }, evil: true, permissions: { apps: { Mail: "allow", X: "maybe" } } },
      "macos",
    );
    expect(s.voice.rate).toBe(2);
    expect(s.voice.volume).toBe(0);
    expect(s.voice.verbosity).toBe("normal");
    expect(s.cursor.accent).toBe("#6C5CE7");
    expect(s.budget.maxRiskLevel).toBe("high");
    expect(s.budget.workingHours.start).toBe("08:00");
    expect((s as unknown as Record<string, unknown>).evil).toBeUndefined();
    expect(s.permissions.apps).toEqual({ mail: "allow" });
    expect(s.permissions.mode).toBe("read_only");
    expect(s.privacy.sync).toBe(false);
  });
});
