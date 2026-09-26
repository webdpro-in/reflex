import { app } from "electron";
import {
  MemorySkillPersistence,
  PermissionKernel,
  SkillMemory,
  defaultSettings,
  percentiles,
  resolveTarget,
  type ScreenObservation,
  type UIElement,
} from "@reflex/core";
import { PLATFORM } from "./env.js";

export interface BenchResult {
  name: string;
  target?: string;
  unit: string;
  p50?: number;
  p95?: number;
  p99?: number;
  n?: number;
  value?: number | string;
  pass?: boolean;
  note?: string;
}

function time(fn: () => void, n: number): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    fn();
    out.push(performance.now() - t0);
  }
  return out;
}

function syntheticScreen(n: number, targetIndex: number): { obs: ScreenObservation; target: string } {
  const verbs = ["Open", "Edit", "Delete", "Share", "Export", "Assign", "Close", "Resolve", "Archive", "Print", "Copy", "Move", "Rename", "Tag", "Flag"];
  const nouns = ["incident", "ticket", "report", "record", "comment", "attachment", "task", "change", "problem", "request", "user", "group"];
  const els: UIElement[] = [];
  for (let i = 0; i < n; i++) {
    const combos = verbs.length * nouns.length;
    const label = `${verbs[i % verbs.length]} ${nouns[Math.floor(i / verbs.length) % nouns.length]}${i >= combos ? ` ${Math.floor(i / combos) + 1}` : ""}`;
    els.push({
      ref: `r${i}`,
      role: i % 5 === 0 ? "link" : "button",
      label,
      states: { enabled: true, visible: true },
      bounds: { x: (i % 6) * 150, y: Math.floor(i / 6) * 40, w: 140, h: 30 },
      capabilities: ["press"],
      path: `w/button[${label}]`,
      depth: 2,
    });
  }
  return {
    obs: { id: "b", takenAt: 0, surfaceId: "bench", backend: "dom", app: { name: "Bench" }, window: { title: "" }, elements: els, text: "", fingerprint: "x", layer: "structured" },
    target: els[targetIndex].label,
  };
}

/** Core benchmarks that run anywhere (§37): latency as p50/p95/p99. */
export function runCoreBenchmarks(): BenchResult[] {
  const results: BenchResult[] = [];
  // Skill lookup latency (< 20 ms target) with 250 learned skills.
  const mem = new SkillMemory(new MemorySkillPersistence());
  for (let i = 0; i < 250; i++) {
    mem.add({
      name: `skill ${i}`,
      app: { name: i % 3 ? "ServiceNow" : "Practice Desk" },
      intent: { label: `workflow number ${i} for incidents`, normalized: `workflow number ${i} for incidents`, examples: [`do workflow ${i}`, `run the ${i} incident workflow for {{name}}`] },
      params: [{ name: "name", description: "name", required: false }],
      steps: [],
      verifyTask: { kind: "none" },
      failures: [],
      confidence: 0.8,
      successCount: 1,
      failureCount: 0,
      lastSuccessAt: Date.now(),
      source: { kind: "builtin", learnedAt: Date.now() },
      enabled: true,
    });
  }
  const lookup = percentiles(time(() => mem.best("run the 137 incident workflow for Dana", { name: "ServiceNow" }), 300));
  results.push({ name: "Skill lookup latency (250 skills)", target: "< 20 ms", unit: "ms", ...lookup, pass: lookup.p95 < 20 });

  // Permission kernel latency.
  const s = defaultSettings(PLATFORM);
  s.permissions.mode = "act";
  const k = new PermissionKernel(() => ({ permissions: s.permissions, budget: s.budget, halted: false }));
  const { obs } = syntheticScreen(40, 3);
  const kern = percentiles(
    time(() => k.check({ name: "press", target: { label: "Delete incident" }, args: {} }, { taskId: "t", seq: 1, observation: obs, target: obs.elements[2], firstRun: false, appAllowedOnce: true }), 2000),
  );
  results.push({ name: "Permission kernel check", target: "deterministic, sub-ms", unit: "ms", ...kern, pass: kern.p99 < 1 });

  // Large-screen targeting accuracy and latency (20 / 60 / 150 elements).
  for (const n of [20, 60, 150]) {
    let correct = 0;
    const lat: number[] = [];
    for (let t = 0; t < n; t++) {
      const { obs: o, target } = syntheticScreen(n, t);
      const t0 = performance.now();
      const r = resolveTarget({ label: target }, o);
      lat.push(performance.now() - t0);
      if (r?.element.ref === o.elements[t].ref) correct++;
    }
    const p = percentiles(lat);
    results.push({ name: `Target selection, ${n}-element screen`, target: "measured, beat baselines", unit: "accuracy", value: +(correct / n).toFixed(3), p50: p.p50, p95: p.p95, p99: p.p99, n, pass: correct / n >= 0.99, note: "latency in ms" });
  }
  return results;
}

/** Idle resource budget snapshot (§6): CPU and resident memory across all Reflex processes. */
export function idleSnapshot(): BenchResult[] {
  const metrics = app.getAppMetrics();
  const cpu = metrics.reduce((a, m) => a + m.cpu.percentCPUUsage, 0);
  const memMb = metrics.reduce((a, m) => a + m.memory.workingSetSize, 0) / 1024;
  return [
    { name: "Idle CPU (all processes)", target: "near zero", unit: "%", value: +cpu.toFixed(2), pass: cpu < 1.5 },
    { name: "Resident memory (all processes)", target: "low; published per release", unit: "MB", value: Math.round(memMb) },
    { name: "Processes", unit: "count", value: metrics.length },
  ];
}
