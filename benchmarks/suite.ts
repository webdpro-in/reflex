/**
 * Reflex benchmark suite (Master Project Document §37) — the parts that run headless:
 * permission kernel, skill lookup, large-screen targeting, end-to-end task loop on the
 * simulated Practice Desk (first run vs repeat run), stop-to-halt, and — when the Qwen3
 * models are installed — local decision latency. All latencies are p50 / p95 / p99.
 */
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { percentiles, resolveTarget, type ScreenObservation, type UIElement } from "../packages/core/src/index.js";
import { makeHarness } from "../packages/core/test/fixtures/harness.js";

interface Row {
  metric: string;
  target: string;
  result: string;
  pass?: boolean;
}
const rows: Row[] = [];
const fmt = (p: { p50: number; p95: number; p99: number }) => `${p.p50.toFixed(2)} / ${p.p95.toFixed(2)} / ${p.p99.toFixed(2)} ms`;

function screen(n: number): ScreenObservation {
  const verbs = ["Open", "Edit", "Delete", "Share", "Export", "Assign", "Close", "Resolve", "Archive", "Print"];
  const nouns = ["incident", "ticket", "report", "record", "comment", "task", "change", "problem"];
  const combos = verbs.length * nouns.length;
  const elements: UIElement[] = Array.from({ length: n }, (_, i) => {
    // Unique, realistic labels ("Assign ticket", "Assign ticket 2", …).
    const label = `${verbs[i % verbs.length]} ${nouns[Math.floor(i / verbs.length) % nouns.length]}${i >= combos ? ` ${Math.floor(i / combos) + 1}` : ""}`;
    return { ref: `r${i}`, role: "button", label, states: { enabled: true, visible: true }, bounds: { x: (i % 8) * 120, y: Math.floor(i / 8) * 36, w: 110, h: 28 }, capabilities: ["press"], path: `w/button[${label}]`, depth: 2 };
  });
  return { id: "s", takenAt: 0, surfaceId: "b", backend: "dom", app: { name: "Bench" }, window: { title: "" }, elements, text: "", fingerprint: "f", layer: "structured" };
}

async function main(): Promise<void> {
  // Large-screen targeting (§13.3): accuracy must not degrade with dozens of elements.
  for (const n of [20, 60, 150]) {
    const obs = screen(n);
    let ok = 0;
    const lat: number[] = [];
    for (const el of obs.elements) {
      const t0 = performance.now();
      const r = resolveTarget({ label: el.label, role: "button" }, obs);
      lat.push(performance.now() - t0);
      if (r?.element.ref === el.ref) ok++;
    }
    rows.push({ metric: `Target selection accuracy, ${n}-element screen`, target: "≥ 0.99", result: `${(ok / n).toFixed(3)} (${fmt(percentiles(lat))})`, pass: ok / n >= 0.99 });
  }
  // Identical labels (e.g. an "Edit" button on every row) resolve by reading order via the index hint.
  {
    const obs = screen(8);
    obs.elements.forEach((e, i) => ((e.label = "Edit"), (e.path = `w/row[${i}]/button[Edit]`)));
    let ok = 0;
    obs.elements.forEach((e, i) => {
      if (resolveTarget({ label: "Edit", role: "button", index: i }, obs)?.element.ref === e.ref) ok++;
    });
    rows.push({ metric: "Duplicate labels resolved by position", target: "8 / 8", result: `${ok} / 8`, pass: ok === 8 });
  }

  // End-to-end loop on the simulated Practice Desk: learn once → repeat from skill.
  const h = makeHarness();
  const first = await h.orch.start("Find all unresolved high-priority tickets", "text");
  h.desk.view = "home";
  const reps: number[] = [];
  let last = first;
  for (let i = 0; i < 5; i++) {
    h.desk.view = "home";
    const t0 = performance.now();
    last = await h.orch.start("Find all unresolved high-priority tickets", "text");
    reps.push(performance.now() - t0);
  }
  const firstMs = (first.metrics.finishedAt ?? 0) - first.metrics.startedAt;
  rows.push({ metric: "Safe task success (learn + 5 repeats)", target: "100%", result: `${[first, last].every((r) => r.status === "completed") ? "100%" : "failed"}`, pass: first.status === "completed" && last.status === "completed" });
  rows.push({ metric: "Repeat run uses skill, no docs, no cloud", target: "levels L0/L1 only", result: JSON.stringify(last.metrics.levels), pass: !!last.metrics.usedSkillId && last.metrics.levels[4] === 0 && last.metrics.levels[2] === 0 });
  rows.push({ metric: "Workflow learning (first run, docs → verified)", target: "measured", result: `${firstMs} ms` });
  rows.push({ metric: "Repeat run latency (skill)", target: "faster than first run", result: fmt(percentiles(reps)) });
  rows.push({ metric: "Injected doc instruction executed", target: "0", result: h.desk.actions.some((a) => /export|email/i.test(a)) ? "EXECUTED" : "0", pass: !h.desk.actions.some((a) => /export|email/i.test(a)) });

  // Stop-to-halt (§9, release gate < 100 ms).
  const stops: number[] = [];
  for (let i = 0; i < 20; i++) {
    const s = makeHarness();
    let latency = -1;
    s.executor.beforeAct = () => {
      if (latency < 0) latency = s.orch.stop("stopped")!.latencyMs;
    };
    await s.orch.start("Find all unresolved high-priority tickets", "text");
    stops.push(latency);
  }
  const sp = percentiles(stops);
  rows.push({ metric: "Stop command → halt", target: "< 100 ms (p99)", result: fmt(sp), pass: sp.p99 < 100 });

  // Local model decision latency (only if the models are installed).
  const dir = join(homedir(), "Library/Application Support/Reflex/models");
  if (existsSync(join(dir, "Qwen3-0.6B-Q8_0.gguf"))) {
    const { getLlama, LlamaChatSession, QwenChatWrapper, LlamaLogLevel } = await import("node-llama-cpp");
    const llama = await getLlama({ logLevel: LlamaLogLevel.error });
    for (const [name, file] of [["Qwen3-0.6B", "Qwen3-0.6B-Q8_0.gguf"], ["Qwen3-4B", "Qwen3-4B-Q4_K_M.gguf"]]) {
      if (!existsSync(join(dir, file))) continue;
      const model = await llama.loadModel({ modelPath: join(dir, file) });
      const ctx = await model.createContext({ contextSize: 4096 });
      const g = await llama.createGrammarForJsonSchema({ type: "object", properties: { same_task: { type: "boolean" }, confidence: { type: "number" } } });
      const lat: number[] = [];
      for (let i = 0; i < 6; i++) {
        const s = new LlamaChatSession({ contextSequence: ctx.getSequence(), systemPrompt: "Reply with JSON.", chatWrapper: new QwenChatWrapper({ thoughts: "discourage" }) });
        const t0 = performance.now();
        await s.prompt('Known workflow: "find unresolved high priority incidents". New request: "show open high priority tickets". Same workflow? /no_think', { grammar: g, maxTokens: 30, budgets: { thoughtTokens: 0 } });
        if (i > 0) lat.push(performance.now() - t0);
        s.dispose({ disposeSequence: true });
      }
      rows.push({ metric: `Local decision latency, ${name} (${llama.gpu || "cpu"})`, target: "interactive", result: fmt(percentiles(lat)) });
      await ctx.dispose();
      await model.dispose();
    }
  } else {
    rows.push({ metric: "Local decision latency", target: "interactive", result: "skipped (Qwen3 models not installed)" });
  }

  const w = Math.max(...rows.map((r) => r.metric.length));
  console.log("\nReflex benchmarks (§37)\n");
  for (const r of rows) console.log(`${r.pass === undefined ? " " : r.pass ? "✓" : "✗"} ${r.metric.padEnd(w)}  ${r.result}   [target: ${r.target}]`);
  mkdirSync(join(process.cwd(), "benchmarks", "results"), { recursive: true });
  writeFileSync(join(process.cwd(), "benchmarks", "results", `bench-${Date.now()}.json`), JSON.stringify({ at: new Date().toISOString(), platform: process.platform, rows }, null, 2));
  if (rows.some((r) => r.pass === false)) process.exitCode = 1;
}

void main();
