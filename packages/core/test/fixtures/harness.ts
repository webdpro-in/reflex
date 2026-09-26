import { AuditLog, type AuditEntry } from "../../src/policy/audit.js";
import { BudgetTracker, MemorySpendStore } from "../../src/policy/budget.js";
import { SkillMemory, MemorySkillPersistence } from "../../src/memory/skills.js";
import { DocRetriever } from "../../src/learning/sources.js";
import { ModelRouter, type ModelPool } from "../../src/planning/router.js";
import { Planner } from "../../src/planning/planner.js";
import { NotificationRouter } from "../../src/notify/notifications.js";
import { Orchestrator } from "../../src/runtime/orchestrator.js";
import { MemoryCheckpointStore } from "../../src/runtime/host.js";
import { defaultSettings, effectiveBudget, type ReflexSettings } from "../../src/settings.js";
import { entitlementsFor } from "../../src/plans/entitlements.js";
import type { Entitlements, TaskNotification } from "../../src/types.js";
import { FakeActivity, FakeCursor, FakeDesk, FakeDocs, FakeExecutor, FakeHud, FakePerception, FakeVoice } from "./fake-desk.js";
import { ComputerActivity, ComputerExecutor, ComputerPerception, FakeComputer, FakeFiles } from "./fake-computer.js";

export function makeHarness(opts: { plan?: "free" | "pro"; pool?: ModelPool; settings?: (s: ReflexSettings) => void; world?: "desk" | "computer" } = {}) {
  const desk = new FakeDesk();
  const pc = new FakeComputer();
  const files = new FakeFiles();
  const computer = opts.world === "computer";
  const settings = defaultSettings("macos");
  settings.permissions.mode = "act";
  opts.settings?.(settings);
  let entitlements: Entitlements = entitlementsFor(opts.plan ?? "pro");
  const auditLines: string[] = [];
  const audit = new AuditLog({ append: (l) => auditLines.push(l) });
  const skillsPersistence = new MemorySkillPersistence();
  const skills = new SkillMemory(skillsPersistence, Date.now, () => entitlements.maxSkills);
  const budget = new BudgetTracker(() => effectiveBudget(settings.budget, entitlements), new MemorySpendStore());
  const docFetcher = new FakeDocs();
  const docs = new DocRetriever(docFetcher);
  const pool = opts.pool ?? {};
  let orch: Orchestrator;
  const router = new ModelRouter(
    () => pool,
    () => ({
      cloudAllowed: entitlements.cloudReasoning && settings.models.routing.allowCloud,
      canSpendCloud: (usd: number) => (orch ? orch.cloudRemaining() >= usd : false),
      fastMinConfidence: settings.models.routing.fastMinConfidence,
      reasonMinConfidence: settings.models.routing.reasonMinConfidence,
    }),
    (tier, usage) => orch?.recordModelUsage(tier, usage.costUsd),
  );
  const planner = new Planner(router);
  const notificationsDelivered: TaskNotification[] = [];
  const notifications = new NotificationRouter(() => settings.notifications, () => entitlements);
  notifications.register({ channel: "hud", available: true, deliver: (n) => notificationsDelivered.push(n) });
  notifications.register({ channel: "desktop", available: true, deliver: () => {} });
  const cursor = new FakeCursor();
  const hud = new FakeHud();
  const voice = new FakeVoice();
  const executor = new FakeExecutor(desk);
  const cexec = new ComputerExecutor(pc);
  const checkpoints = new MemoryCheckpointStore();
  const granted: string[] = [];
  orch = new Orchestrator({
    perception: computer ? new ComputerPerception(pc) : new FakePerception(desk),
    executor: computer ? cexec : executor,
    ...(computer ? { files } : {}),
    cursor,
    hud,
    voice,
    notifications,
    userActivity: computer ? new ComputerActivity(pc) : new FakeActivity(desk),
    checkpoints,
    skills,
    audit,
    planner,
    docs,
    budget,
    settings: () => settings,
    entitlements: () => entitlements,
    grantAppPermission: (k) => {
      granted.push(k);
      settings.permissions.apps[k] = "allow";
    },
  });
  return {
    desk,
    pc,
    files,
    settings,
    setPlan: (p: "free" | "pro") => (entitlements = entitlementsFor(p)),
    audit,
    auditEntries: (): AuditEntry[] => auditLines.map((l) => JSON.parse(l)),
    skills,
    docFetcher,
    orch,
    cursor,
    hud,
    voice,
    executor,
    checkpoints,
    granted,
    notificationsDelivered,
  };
}
