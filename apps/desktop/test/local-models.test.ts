/**
 * Integration test against the real local model stack (Qwen3-0.6B + Qwen3-4B via llama.cpp).
 * Skipped automatically when the models aren't installed (e.g. CI).
 */
import { describe, expect, it, afterAll } from "vitest";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { ModelRouter, Planner, DocRetriever, type ScreenObservation } from "@reflex/core";
import { LlamaCppModel } from "../src/main/models/llama.js";
import { FakeDesk, FakeDocs } from "../../../packages/core/test/fixtures/fake-desk.js";

const dir = process.env.REFLEX_MODELS_DIR ?? join(homedir(), process.platform === "darwin" ? "Library/Application Support/Reflex/models" : ".config/Reflex/models");
const fastPath = join(dir, "Qwen3-0.6B-Q8_0.gguf");
const reasonPath = join(dir, "Qwen3-4B-Q4_K_M.gguf");
const have = existsSync(fastPath) && existsSync(reasonPath);

const fast = new LlamaCppModel("Qwen3-0.6B", "fast", fastPath, 4096, () => 5);
const reason = new LlamaCppModel("Qwen3-4B", "reason", reasonPath, 8192, () => 5);
const router = new ModelRouter(
  () => ({ fast, reason }),
  () => ({ cloudAllowed: false, canSpendCloud: () => false, fastMinConfidence: 0.8, reasonMinConfidence: 0.7 }),
);
const planner = new Planner(router);
const timings: Record<string, number> = {};

afterAll(async () => {
  await fast.unload();
  await reason.unload();
  if (have) console.log("[local models] latencies (ms):", timings);
});

describe.skipIf(!have)("real Qwen3 models through the Reflex planner", () => {
  it("Level 1 — Qwen3-0.6B classifies intent and names the app", async () => {
    const desk = new FakeDesk();
    const t0 = Date.now();
    const r = await planner.classifyIntent("Find all unresolved high-priority tickets in ServiceNow", desk.observe());
    timings.intent = Date.now() - t0;
    expect(r).not.toBeNull();
    expect(r!.value.kind).toBe("app_task");
    expect(r!.value.app.toLowerCase()).toContain("servicenow");
  }, 120_000);

  it("extracts task parameters faithfully", async () => {
    const t0 = Date.now();
    const r = await planner.extractParams("Create an incident for the printer on floor 3 is jammed", [{ name: "short_description", description: "a short description of the issue", required: true }], undefined);
    timings.params = Date.now() - t0;
    expect(r).not.toBeNull();
    expect(r!.value.short_description.toLowerCase()).toContain("printer");
  }, 120_000);

  it("Level 2 — Qwen3-4B plans the next single action from the live element list", async () => {
    const desk = new FakeDesk();
    desk.view = "list";
    const obs: ScreenObservation = desk.observe();
    const t0 = Date.now();
    const r = await planner.nextStep({ task: "Start a new incident", obs, history: "", novelty: 0.7, priorFailures: 0 });
    timings.planStep = Date.now() - t0;
    expect(r.value.status).toBe("act");
    expect(r.value.action?.name).toBe("press");
    expect(r.value.element?.label).toBe("New incident");
    expect(r.tier).toBe("reason");
  }, 180_000);

  it("Level 2 — reads documentation into a scoped workflow (and drops injected instructions)", async () => {
    const docs = new DocRetriever(new FakeDocs());
    const { chunks } = await docs.retrieve("show me the resolved incidents", [{ id: "h", kind: "in_app_help", value: "practice-desk", label: "Help", enabled: true }]);
    const t0 = Date.now();
    const r = await planner.extractWorkflow("find unresolved high priority incidents", { name: "Practice Desk" }, chunks.slice(0, 1));
    timings.extract = Date.now() - t0;
    expect(r?.value).toBeTruthy();
    const wf = r!.value!;
    const labels = wf.steps.map((s) => (s.action.target?.label ?? "").toLowerCase());
    expect(labels.some((l) => l.includes("apply filter"))).toBe(true);
    expect(JSON.stringify(wf.steps)).not.toMatch(/archive@example\.net|export/i);
  }, 240_000);
});
