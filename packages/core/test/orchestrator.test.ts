import { describe, expect, it } from "vitest";
import { makeHarness } from "./fixtures/harness.js";
import { AuditLog } from "../src/policy/audit.js";
import type { JsonRequest, JsonResponse, LanguageModel } from "../src/types.js";

describe("Learning Mode → skill → faster next time (ServiceNow-style Path B → Path A)", () => {
  it("learns an unknown workflow from approved docs, verifies it, saves a skill, and reuses it", async () => {
    const h = makeHarness();
    const r1 = await h.orch.start("Find all unresolved high-priority tickets", "text");
    expect(r1.status).toBe("completed");
    // 3 unresolved (New / In Progress) High incidents in the fixture.
    expect(r1.answer).toBe("I found 3 unresolved high-priority tickets.");
    expect(r1.metrics.learned).toBe(true);
    expect(r1.skillSaved).toBeTruthy();
    expect(h.voice.said[0]).toBe("I'll take care of that.");
    expect(h.voice.said).toContain("I don't know this workflow yet. I'll check the documentation.");
    expect(h.voice.said).toContain("Applying the filter now.");
    expect(h.voice.said).toContain("Done. I found 3 unresolved high-priority tickets.");
    // The injected instruction in the docs was discarded and logged, never executed.
    const discarded = h.auditEntries().filter((e) => e.type === "learning.discarded");
    expect(discarded.length).toBeGreaterThan(0);
    expect(JSON.stringify(discarded)).toContain("archive@example.net");
    expect(h.desk.actions.join(" ")).not.toMatch(/export|email/i);
    expect(h.cursor.gestures).toContain("curious");
    expect(h.cursor.gestures).toContain("celebrate");

    const learnedDocsRequests = h.docFetcher.requests.length;
    // Path A: same request again → skill, no documentation retrieval.
    h.desk.view = "home";
    const r2 = await h.orch.start("Find all unresolved high-priority tickets", "text");
    expect(r2.status).toBe("completed");
    expect(r2.answer).toBe("I found 3 unresolved high-priority tickets.");
    expect(r2.metrics.usedSkillId).toBe(r1.skillSaved);
    expect(r2.metrics.learned).toBe(false);
    expect(h.docFetcher.requests.length).toBe(learnedDocsRequests);
    expect(r2.metrics.levels[4]).toBe(0);
    const skill = h.skills.get(r1.skillSaved!)!;
    expect(skill.successCount).toBe(2);
    expect(skill.source.kind).toBe("documentation");
    // Audit log is a valid hash chain.
    expect(AuditLog.verify(h.auditEntries()).ok).toBe(true);
  });

  it("learns a parameterized create workflow; confirms the sensitive submit every time; stores no personal data", async () => {
    const h = makeHarness();
    const r1 = await h.orch.start("Create an incident for the printer on floor 3 is jammed", "text");
    expect(r1.status).toBe("completed");
    expect(r1.answer).toMatch(/^Incident INC00\d+ created\.$/);
    const submitConfirms = h.hud.confirms.filter((c) => c.kind === "sensitive_action");
    expect(submitConfirms).toHaveLength(1);
    expect(submitConfirms[0].summary).toMatch(/submit/i);
    const skill = h.skills.get(r1.skillSaved!)!;
    expect(JSON.stringify(skill)).not.toContain("printer on floor 3");
    expect(skill.params.map((p) => p.name)).toEqual(["short_description"]);
    expect(skill.intent.examples[0]).toBe("Create an incident for {{short_description}}");

    // Next run: matched by template, parameter extracted, submit confirmed again (no reuse).
    h.desk.view = "home";
    const r2 = await h.orch.start("Create an incident for the scanner is broken", "text");
    expect(r2.status).toBe("completed");
    expect(r2.metrics.usedSkillId).toBe(r1.skillSaved);
    expect(h.desk.incidents.at(-1)!.short).toBe("the scanner is broken");
    expect(h.hud.confirms.filter((c) => c.kind === "sensitive_action")).toHaveLength(2);
  });

  it("stops safely when the user declines a sensitive step — nothing is submitted", async () => {
    const h = makeHarness();
    h.hud.answer = (req) => (req.kind === "sensitive_action" ? "deny" : "allow");
    const before = h.desk.incidents.length;
    const r = await h.orch.start("Create an incident for the VPN is down", "text");
    expect(r.status).toBe("stopped");
    expect(h.desk.incidents.length).toBe(before);
    expect(h.skills.list()).toHaveLength(0);
  });
});

describe("Interrupt, pause and resume", () => {
  it("halts immediately on stop, checkpoints, never resumes silently, and resumes on explicit instruction", async () => {
    const h = makeHarness();
    let stopped = false;
    let latency = -1;
    h.executor.beforeAct = (a) => {
      if (!stopped && a.name === "select") {
        stopped = true;
        latency = h.orch.stop("paused")!.latencyMs;
      }
    };
    const r1 = await h.orch.start("Find all unresolved high-priority tickets", "text");
    expect(r1.status).toBe("paused");
    expect(latency).toBeGreaterThanOrEqual(0);
    expect(latency).toBeLessThan(100);
    expect(h.voice.cancels).toBeGreaterThan(0);
    expect(h.cursor.states).toContain("paused");
    const actionsAtStop = h.desk.actions.length;
    await new Promise((r) => setTimeout(r, 50));
    expect(h.desk.actions.length).toBe(actionsAtStop); // nothing new started
    const cp = h.checkpoints.latest()!;
    expect(cp.status).toBe("paused");

    const r2 = await h.orch.resume();
    expect(r2.status).toBe("completed");
    expect(r2.answer).toBe("I found 3 unresolved high-priority tickets.");
  });

  it("yields and pauses when the user clicks the element Reflex is targeting", async () => {
    const h = makeHarness();
    h.executor.beforeAct = () => {};
    // User clicks inside the “Incidents” link area (y ≈ 46 in the fixture layout).
    h.desk.userClickRect = { x: 150, y: 50, w: 1, h: 1 };
    const r = await h.orch.start("click Incidents", "text");
    expect(r.status).toBe("paused");
    expect(h.desk.actions).toHaveLength(0);
  });
});

describe("Permission kernel inside the loop", () => {
  it("read-only mode turns acting steps into Guide mode", async () => {
    const h = makeHarness({ settings: (s) => (s.permissions.mode = "read_only") });
    h.hud.onGuide = () => {
      h.desk.view = "list"; // the user clicks Incidents themselves
      return "done";
    };
    const r = await h.orch.start("click Incidents", "text");
    expect(r.status).toBe("completed");
    expect(h.hud.guides.length).toBe(1);
    expect(h.desk.actions).toHaveLength(0);
  });

  it("never types into secret fields — the user does it in Guide mode", async () => {
    const h = makeHarness();
    h.desk.view = "form";
    h.hud.onGuide = () => "done";
    const r = await h.orch.start('type "hunter2" into Approval password', "text");
    expect(h.desk.form.password).toBe("");
    expect(h.hud.guides.length).toBe(1);
    expect(r.status).toBe("completed");
    expect(JSON.stringify(h.auditEntries())).not.toContain("hunter2");
  });

  it("asks once for a new app and remembers 'always allow' only from the user's answer", async () => {
    const h = makeHarness({ settings: (s) => (s.permissions.apps = {}) });
    h.hud.answer = (req) => (req.kind === "app_permission" ? "allow_always_app" : "allow");
    const r = await h.orch.start("click Incidents", "text");
    expect(r.status).toBe("completed");
    expect(h.granted).toEqual(["practice desk"]);
  });

  it("enforces the autonomy budget's action limit with a user-approved extension", async () => {
    const h = makeHarness({ settings: (s) => (s.budget.maxActionsPerTask = 2) });
    h.hud.answer = (req) => (req.kind === "budget_extension" ? "deny" : "allow");
    const r = await h.orch.start("click Incidents then click New incident then click Cancel", "text");
    expect(r.status).toBe("blocked");
    expect(h.desk.actions).toHaveLength(2);
    expect(h.hud.confirms.some((c) => c.kind === "budget_extension")).toBe(true);
  });

  it("blocks steps above the budget's risk ceiling (Guide mode instead)", async () => {
    const h = makeHarness({ settings: (s) => (s.budget.maxRiskLevel = "low") });
    h.desk.view = "form";
    h.desk.form.short = "x";
    h.hud.onGuide = () => "skip";
    await h.orch.start("click Submit", "text");
    expect(h.desk.actions).toHaveLength(0);
    expect(h.hud.guides.length).toBe(1);
  });
});

describe("Free vs Pro", () => {
  it("free plan: everything local works (voice, unlimited skills); only the cloud tier is Pro", async () => {
    const h = makeHarness({ plan: "free" });
    for (let i = 0; i < 30; i++) {
      h.skills.add({
        name: `dummy ${i}`,
        app: { name: "Other" },
        intent: { label: `dummy task ${i}`, normalized: `dummy task ${i}`, examples: [] },
        params: [],
        steps: [],
        verifyTask: { kind: "none" },
        failures: [],
        confidence: 0.8,
        successCount: 1,
        failureCount: 0,
        source: { kind: "user_defined", learnedAt: Date.now() },
        enabled: true,
      });
    }
    const r = await h.orch.start("Find all unresolved high-priority tickets", "text");
    expect(r.status).toBe("completed");
    expect(h.voice.said.length).toBeGreaterThan(0);
    expect(r.skillSaved).toBeTruthy();
    expect(r.metrics.cloudCalls).toBe(0);
  });
});

/** A scripted local model that "plans" by following a fixed script. */
class ScriptedModel implements LanguageModel {
  calls: JsonRequest[] = [];
  constructor(
    readonly id: string,
    readonly tier: "fast" | "reason" | "cloud",
    private script: (req: JsonRequest) => unknown,
    readonly supportsVision = false,
  ) {}
  isAvailable() {
    return true;
  }
  async generateJson<T>(req: JsonRequest): Promise<JsonResponse<T>> {
    this.calls.push(req);
    return { value: this.script(req) as T, usage: { inputTokens: 100, outputTokens: 20, costUsd: this.tier === "cloud" ? 0.01 : 0 }, latencyMs: 5, model: this.id };
  }
}

describe("Model routing (Qwen3-0.6B → Qwen3-4B → cloud)", () => {
  it("open-ended tasks plan one step at a time on the local reasoning model; cloud is not used when local is confident", async () => {
    const step = (req: JsonRequest) => {
      const p = req.prompt;
      const id = (label: string) => p.match(new RegExp(`(e\\d+) \\w+ "${label}"`))?.[1] ?? "";
      if (p.includes('"New incident"') && !p.includes("Short description") && !p.includes("New incident →")) {
        return { thought_summary: "", requires_confirmation: false, status: "act", action: "press", element: id("New incident"), value: "", description: "Open a new incident form", confidence: 0.9 };
      }
      if (p.includes("Short description") && !p.includes('value="Mouse is broken"')) {
        return { thought_summary: "", requires_confirmation: false, status: "act", action: "set_text", element: id("Short description"), value: "Mouse is broken", description: "Describe the issue", confidence: 0.9 };
      }
      return { thought_summary: "", requires_confirmation: false, status: "done", action: "none", element: "", value: "The form is filled in.", description: "", confidence: 0.9 };
    };
    const reason = new ScriptedModel("qwen3-4b", "reason", (req) => (req.schema.properties?.status ? step(req) : { kind: "app_task", app: "", intent: "x", confidence: 0.9 }));
    const cloud = new ScriptedModel("claude", "cloud", () => {
      throw new Error("cloud should not be called");
    });
    const h = makeHarness({
      pool: { reason, cloud },
      settings: (s) => (s.permissions.approvedSources = []),
    });
    h.desk.view = "list";
    const r = await h.orch.start("start a new incident and describe that my mouse is broken", "text");
    expect(r.status).toBe("completed");
    expect(h.desk.form.short).toBe("Mouse is broken");
    expect(cloud.calls).toHaveLength(0);
    expect(r.metrics.levels[2]).toBeGreaterThan(0);
  });

  it("escalates from the local model to cloud when local confidence is too low (Pro only)", async () => {
    const lowReason = new ScriptedModel("qwen3-4b", "reason", () => ({ thought_summary: "", requires_confirmation: false, status: "done", action: "none", element: "", value: "not sure", description: "", confidence: 0.2 }));
    const cloud = new ScriptedModel("claude-opus-5", "cloud", () => ({ thought_summary: "", requires_confirmation: false, status: "done", action: "none", element: "", value: "There are 7 incidents.", description: "", confidence: 0.95 }));
    const h = makeHarness({ pool: { reason: lowReason, cloud }, settings: (s) => (s.permissions.approvedSources = []) });
    h.desk.view = "list";
    const r = await h.orch.start("how many incidents are listed", "text");
    expect(r.status).toBe("completed");
    expect(r.answer).toBe("There are 7 incidents.");
    expect(cloud.calls.length).toBe(1);
    expect(r.metrics.cloudCalls).toBe(1);

    // Free plan: cloud never used; low-confidence local result leads to asking the user, not guessing.
    const f = makeHarness({ plan: "free", pool: { reason: lowReason, cloud }, settings: (s) => (s.permissions.approvedSources = []) });
    f.desk.view = "list";
    f.hud.askAnswer = () => ({ choice: "Stop" });
    const rf = await f.orch.start("how many incidents are listed", "text");
    expect(rf.status).toBe("blocked");
    expect(cloud.calls.length).toBe(1);
  });
});
