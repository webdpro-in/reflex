import { describe, expect, it } from "vitest";
import { appMentioned, parseControl, parseExactCommand, parseConfirmation } from "../src/planning/rules.js";
import { ModelRouter, chainFor, NoModelAvailableError } from "../src/planning/router.js";
import { resolveTarget, isConfident } from "../src/targeting/match.js";
import { SkillMemory, MemorySkillPersistence, matchTemplate } from "../src/memory/skills.js";
import { labelSimilarity, tokenize } from "../src/util/text.js";
import { validateSchema, extractJson } from "../src/util/schema.js";
import { ToolRegistry } from "../src/tools/registry.js";
import { sentenceFor } from "../src/voice/policy.js";
import { NotificationRouter } from "../src/notify/notifications.js";
import { defaultSettings } from "../src/settings.js";
import { entitlementsFor } from "../src/plans/entitlements.js";
import { FakeDesk } from "./fixtures/fake-desk.js";
import type { LanguageModel } from "../src/types.js";

describe("Level 0 rules", () => {
  it("parses control commands deterministically", () => {
    expect(parseControl("Stop Reflex")).toBe("stop");
    expect(parseControl("stop")).toBe("stop");
    expect(parseControl("hey reflex, stop!")).toBe("stop");
    expect(parseControl("pause")).toBe("pause");
    expect(parseControl("resume")).toBe("resume");
    expect(parseControl("stop the music in Spotify and play jazz")).toBeNull();
    expect(parseConfirmation("yes, go ahead")).toBe("allow");
    expect(parseConfirmation("no don't")).toBe("deny");
  });

  it("parses exact commands and sequences", () => {
    const a = parseExactCommand("click the Apply filter button then type hello into Search")!;
    expect(a.map((x) => x.name)).toEqual(["press", "set_text"]);
    expect(a[0].target).toEqual({ label: "Apply filter", role: "button" });
    expect(parseExactCommand("select High from Priority")![0]).toMatchObject({ name: "select", args: { option: "High" } });
    expect(parseExactCommand("press enter")![0]).toMatchObject({ name: "key_command", target: { focused: true } });
    expect(parseExactCommand("open https://example.com")![0]).toMatchObject({ name: "open", args: { url: "https://example.com" } });
    expect(parseExactCommand("Find all unresolved high-priority tickets")).toBeNull();
    expect(parseExactCommand("uncheck Notify me")![0]).toMatchObject({ name: "press", args: { checked: false } });
    expect(appMentioned("Find all unresolved high-priority tickets in ServiceNow")).toBe("ServiceNow");
    expect(appMentioned("create an incident on the Practice Desk")).toBe("Practice Desk");
    expect(appMentioned("find open tickets")).toBeNull();
  });
});

describe("targeting", () => {
  it("resolves by semantic identity, with confidence and margin", () => {
    const desk = new FakeDesk();
    desk.view = "list";
    const o = desk.observe();
    const r = resolveTarget({ label: "Apply filter", role: "button" }, o)!;
    expect(r.element.label).toBe("Apply filter");
    expect(isConfident(r)).toBe(true);
    // Label variants still resolve.
    expect(resolveTarget({ label: "apply filters" }, o)!.element.label).toBe("Apply filter");
    // Nonexistent targets don't resolve confidently.
    expect(isConfident(resolveTarget({ label: "Export to PDF", role: "button" }, o))).toBe(false);
  });

  it("scores labels sensibly", () => {
    expect(labelSimilarity("Priority", "Priority *")).toBe(1);
    expect(labelSimilarity("Submit", "Submit incident")).toBeGreaterThan(0.75);
    expect(labelSimilarity("Submit", "Cancel")).toBeLessThan(0.4);
    expect(tokenize("high-priority tickets")).toEqual(["high", "priority", "ticket"]);
  });
});

describe("skill memory", () => {
  it("matches phrasing templates and extracts parameters", () => {
    expect(matchTemplate("Create an incident for {{short_description}}", "create an incident for Printer on 3 is jammed")).toEqual({
      short_description: "Printer on 3 is jammed",
    });
    expect(matchTemplate("Create an incident for {{d}}", "create an incident format")).toBeNull();
  });

  it("decays confidence when unused and flags stale skills for re-learning", () => {
    let now = Date.parse("2026-01-01");
    const mem = new SkillMemory(new MemorySkillPersistence(), () => now);
    const s = mem.add({
      name: "x",
      app: { name: "Practice Desk" },
      intent: { label: "find open incidents", normalized: "find open incidents", examples: ["find open incidents"] },
      params: [],
      steps: [],
      verifyTask: { kind: "none" },
      failures: [],
      confidence: 0.8,
      successCount: 1,
      failureCount: 0,
      lastSuccessAt: now,
      source: { kind: "documentation", learnedAt: now },
      enabled: true,
    })!;
    expect(mem.best("find open incidents", { name: "Practice Desk" })?.status).toBe("valid");
    now += 200 * 86_400_000;
    expect(mem.best("find open incidents", { name: "Practice Desk" })?.status).toBe("relearn");
    mem.setEnabled(s.id, false);
    expect(mem.best("find open incidents", { name: "Practice Desk" })).toBeNull();
    expect(() =>
      mem.add({ ...s, id: undefined, intent: { ...s.intent, normalized: "y" }, steps: [{ id: "s1", action: { name: "set_text", args: { text: "{{secret}}" } }, risk: "low", categories: [], verify: { kind: "none" } }] }),
    ).toThrow(/undeclared parameter/);
  });
});

describe("model router", () => {
  const model = (id: string, tier: "fast" | "reason" | "cloud", conf: number, fail = false): LanguageModel & { calls: number } => ({
    id,
    tier,
    supportsVision: tier === "cloud",
    calls: 0,
    isAvailable: () => true,
    async generateJson<T>() {
      this.calls++;
      if (fail) throw new Error("boom");
      return { value: { confidence: conf } as T, usage: { inputTokens: 1, outputTokens: 1, costUsd: tier === "cloud" ? 0.01 : 0 }, latencyMs: 1, model: id };
    },
  });

  it("routes simple decisions to the smallest model and escalates only on low confidence or errors", async () => {
    expect(chainFor({ kind: "intent" })).toEqual(["fast"]);
    // The 0.6B model is only a last-resort planner (when the 4B isn't installed), never in Think mode.
    expect(chainFor({ kind: "plan_step" })).toEqual(["reason", "cloud", "fast"]);
    expect(chainFor({ kind: "plan_step", think: true })).toEqual(["reason", "cloud"]);
    expect(chainFor({ kind: "plan_step", priorFailures: 2 })).toEqual(["cloud", "reason", "fast"]);
    expect(chainFor({ kind: "vision" })).toEqual(["cloud"]);

    const fast = model("qwen3-0.6b", "fast", 0.9);
    const reason = model("qwen3-4b", "reason", 0.9);
    const cloud = model("cloud", "cloud", 0.99);
    const env = { cloudAllowed: true, canSpendCloud: () => true, fastMinConfidence: 0.8, reasonMinConfidence: 0.7 };
    const r = new ModelRouter(() => ({ fast, reason, cloud }), () => env);
    const call = async (m: LanguageModel) => {
      const response = await m.generateJson<{ confidence: number }>({ system: "", prompt: "", schema: {}, maxTokens: 1 });
      return { response, value: m.id, confidence: response.value.confidence };
    };
    expect((await r.run({ kind: "params" }, call)).tier).toBe("fast");

    const lowFast = model("qwen3-0.6b", "fast", 0.5);
    const r2 = new ModelRouter(() => ({ fast: lowFast, reason, cloud }), () => env);
    expect((await r2.run({ kind: "params" }, call)).tier).toBe("reason");

    const broken = model("qwen3-4b", "reason", 0, true);
    const r3 = new ModelRouter(() => ({ reason: broken, cloud }), () => env);
    expect((await r3.run({ kind: "plan_step" }, call)).tier).toBe("cloud");

    // Cloud excluded when not entitled / over budget.
    const r4 = new ModelRouter(() => ({ reason: broken, cloud }), () => ({ ...env, cloudAllowed: false }));
    await expect(r4.run({ kind: "plan_step" }, call)).rejects.toBeInstanceOf(NoModelAvailableError);
    const r5 = new ModelRouter(() => ({ reason: broken, cloud }), () => ({ ...env, canSpendCloud: () => false }));
    expect(r5.plan({ kind: "plan_step" })).toEqual(["reason"]);
  });
});

describe("schemas, tools, voice, notifications", () => {
  it("validates model output and extracts JSON from chatter", () => {
    const schema = { type: "object" as const, properties: { a: { type: "string" as const, enum: ["x"] } }, required: ["a"], additionalProperties: false };
    expect(validateSchema(schema, { a: "x" })).toEqual([]);
    expect(validateSchema(schema, { a: "y" }).length).toBe(1);
    expect(validateSchema(schema, { a: "x", b: 1 }).length).toBe(1);
    expect(extractJson('<think>hmm</think>\n```json\n{"a":"x"}\n```')).toEqual({ a: "x" });
  });

  it("rejects tools that don't satisfy the typed contract", () => {
    const reg = new ToolRegistry();
    expect(() => reg.register({ contract: { name: "incomplete" } as never, run: async () => ({}) })).toThrow(/missing version/);
  });

  it("speaks only when needed and never reads secrets", () => {
    // Answers the user asked for are spoken as-is — no "Done." preamble.
    expect(sentenceFor({ kind: "answer", text: "I found 23 tickets." }, "normal")).toBe("I found 23 tickets.");
    // Minimal: only what needs the user.
    expect(sentenceFor({ kind: "answer", text: "I found 23 tickets." }, "minimal")).toBeNull();
    expect(sentenceFor({ kind: "confirmation", phrase: "Do you want me to send it?" }, "minimal")).toBe("Do you want me to send it?");
    // Problems: the first sentence only (the panel shows the rest).
    expect(sentenceFor({ kind: "failed", reason: "I can't see Notes. Open System Settings → Accessibility and turn on Reflex." }, "normal")).toBe("I can't see Notes.");
    expect(sentenceFor({ kind: "teach", say: "Your password: hunter2 is set" }, "normal")).not.toContain("hunter2");
  });

  it("routes notifications by event, settings and plan", () => {
    const s = defaultSettings("macos");
    s.notifications.desktop.working = true;
    let ent = entitlementsFor("free");
    const n = new NotificationRouter(() => s.notifications, () => ent);
    n.register({ channel: "hud", available: true, deliver: () => {} });
    n.register({ channel: "desktop", available: true, deliver: () => {} });
    n.register({ channel: "mobile", available: false, deliver: () => {} });
    expect(n.channelsFor("completed")).toEqual(["hud", "desktop"]);
    // Local features are free: per-step desktop updates too.
    expect(n.channelsFor("working")).toEqual(["hud", "desktop"]);
    s.notifications.desktop.working = false;
    expect(n.channelsFor("working")).toEqual(["hud"]);
    s.notifications.desktop.working = true;
    ent = entitlementsFor("pro");
    expect(n.channelsFor("working")).toEqual(["hud", "desktop"]);
  });
});
