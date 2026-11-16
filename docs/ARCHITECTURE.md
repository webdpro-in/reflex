# Reflex architecture

This is the implementation map for the [Master Project Document v4](WASPID_Reflex_Master_Project_Document_v4.md).

## Processes

```
┌──────────────────────────── Electron main process ─────────────────────────────┐
│ ReflexApp (composition root)                                                    │
│  ├─ Orchestrator  ← packages/core (the execution loop, §7/§26)                   │
│  │    ├─ PermissionKernel + BudgetTracker (Level 0, every action)                │
│  │    ├─ SkillMemory, TaskMemory, DocRetriever, Planner → ModelRouter            │
│  │    └─ Presenters: Overlay (cursor), HUD, Voice, Notifications                 │
│  ├─ Perception / Executor / UserActivity  (surfaces: Practice Desk, extension,   │
│  │    OS accessibility)                                                          │
│  ├─ ModelManager: LlamaCppModel ×2 (Qwen3-0.6B, Qwen3-4B) | Ollama | Claude      │
│  ├─ TtsEngine (say / SAPI / spd-say), SpeechInput (hidden voice window)          │
│  ├─ LicenseManager (Ed25519 tokens), Secrets (OS keychain), stores (JSON, JSONL) │
│  └─ Tray, shortcuts, task bar, settings, onboarding, extension bridge (ws)       │
└──────────────────────────────────────────────────────────────────────────────────┘
      │ JSON-lines RPC                 │ isolated world            │ loopback ws (paired)
 ReflexAX (Swift) / ReflexUIA        Practice Desk window        Browser extension
 (PowerShell+UIA) / reflex_atspi      + DOM agent                 + DOM agent
 (Python AT-SPI)
```

Renderers (overlay, HUD, task bar, settings, onboarding, voice, presence) are sandboxed, context-isolated, and talk to main only through a role-scoped preload; main re-checks each sender's role on every IPC call.

## The loop (packages/core/src/runtime/orchestrator.ts)

1. `start(text, source, {mode, think})` redacts dictated secrets, resolves conversational references against the **SessionContext** (“do the same thing again”, “delete them”), captures the surface, observes.
2. Plan:
   - **File tasks** (`files/cleanup.ts`) run on the host's `FileTools`: list → hash same-size twins → classify conservatively → explain in the HUD → ask → `trash_files` through the permission kernel → verify on disk.
   - A **learned skill** for the whole request runs first.
   - Otherwise the **prelude** peels leading “open X” clauses (`peelLeadingOpen`) and executes them, so the rest is planned against the real screen of the app that opened.
   - `resolvePlan()`: **context-aware Level 0** (`contextualPlan`: arithmetic in a calculator with on-screen verification, web search in the current browser, back/forward/reload, dictated text into the focused document) → exact commands → Level 1 intent hint + Skill Memory → Learning Mode → open-ended planning.
3. `runPlan()` / `runOpenEnded()` call `runStep()` for each single action: budget check → observe (blocked observations stop with the exact fix) → resolve target → adapt → **kernel** (confirmations, app permission, user constraints such as “don't send it”, model caution) → move the Reflex cursor → user-takeover check → **re-verify target** → execute via backend ladder → verify → record, checkpoint, notify. A Level 0 command that doesn't fit the screen falls back to open-ended planning. In **Teach mode** each step is shown and explained first; the user does it or chooses “do it for me”.
4. `complete()`: whole-task verification (skills, learned workflows, verified Level 0 plans) → result → reinforce or promote a skill. The turn is added to the session.
5. `stop()` is synchronous: halts the kernel, cancels speech, freezes the cursor, aborts the loop, checkpoints. Resume only on explicit instruction. `amend()` adds constraints to a running task.

## Model routing (packages/core/src/planning/router.ts)

`chainFor(decision)` gives the escalation chain; `ModelRouter.run()` skips unavailable tiers (model missing, cloud not entitled, over budget), validates every output against the decision schema, and accepts it only above the tier's confidence threshold. Local models decode with thinking disabled; flat schemas use llama.cpp JSON-schema grammars, nested schemas decode freely and are validated strictly.

## Execution backends (apps/desktop/src/main/runtime/surfaces.ts)

| Surface id | Perception | Actions |
|---|---|---|
| `dom:practice` | DOM agent in an isolated world of the Practice Desk window | DOM agent (native value setters, `click()`, `requestSubmit()`) |
| `ext:<client>:<tab>` | Browser extension content script | Same DOM agent, relayed over the paired loopback bridge |
| `ax:<pid>` | OS accessibility helper snapshot | AXPress / set AXValue / menus / scroll bars (macOS); UIA patterns (Windows); AT-SPI actions (Linux); typed text and shortcuts delivered only to that app's process (never global) |
| `desktop` | Nothing identifiable in front | Opening apps and websites only |

If no backend can act without touching the user's pointer or focus, the step becomes **Guide mode**.

## Data on disk (Reflex data folder)

| File | Contents |
|---|---|
| `settings.json` | Sanitized settings (every write validated) |
| `skills.json` | Learned skills (secret-free, parameterized) + failure knowledge |
| `checkpoints.json` | Paused/stopped task checkpoints (resume window) |
| `logs/audit.jsonl` | Tamper-evident hash-chained audit log |
| `logs/tasks.jsonl` | Per-task metrics (levels, cost, timings) |
| `cloud-spend.json` | Daily cloud spend for the autonomy budget |
| `secrets.bin` | Keychain-encrypted API key, license token, extension tokens |
| `models/` | Qwen3 GGUF files |

## Command surface (apps/desktop/src/main/ui, renderer/taskbar, renderer/hud)

The task bar is a panel at the bottom-center of the display under the pointer, anchored to the work area's bottom edge and growing upward (conversation, suggestions). Voice mode pins a compact pill and turns on a full-screen, click-through, capture-excluded aura in the overlay windows. The HUD sits directly above the bar. Dictation fills the bar; voice mode submits each utterance and re-listens after Reflex finishes speaking.

## Distribution

- `scripts/fetch-models.mjs` bundles Qwen3-0.6B and Whisper base.en (8-bit) into `resources/models` (served offline to the speech renderer over the private `reflex-models://` scheme). Qwen3-4B is downloaded once or imported.
- `scripts/after-pack.cjs` keeps only the target architecture's llama.cpp binaries; `scripts/after-sign.cjs` ad-hoc signs macOS builds when no Developer ID is configured. Electron fuses disable run-as-Node, `NODE_OPTIONS` and inspector flags.
- `.github/workflows/release.yml` builds all installers on native runners and publishes them to GitHub Releases; `apps/website/api/releases.js` serves that release to reflex.waspid.com; `electron-updater` reads the same release.

## Portal (apps/web-portal)

Node HTTP + built-in SQLite, no framework. Tables: `users`, `sessions`, `device_codes`, `devices`, `waitlist` — deliberately nothing for screen, task or skill data. Licenses are Ed25519-signed JSON claims verified offline by the desktop app; refresh re-checks the signature and that the device is still linked.

## Reflex Live control plane

`apps/reflex-ui` is built twice: into the public website at `/live` as a mobile-installable PWA, and into `apps/desktop/dist/renderer/control-center` as a sandboxed Electron window. Both use the same Supabase client and authenticated RLS contract.

The Electron main process owns `LiveSync`. After the user signs in, the renderer hands the session to main through role-scoped IPC. The refresh token is stored with Electron `safeStorage`; it is never written to settings or returned to another renderer. `LiveSync` then:

- registers the desktop and the Reflex adapter;
- mirrors real orchestrator snapshots, results, approval requests, and redacted audit events;
- sends a heartbeat every 15 seconds and reports suspend/resume explicitly;
- consumes durable mobile prompt/control commands and approval decisions;
- persists failed event writes to `live-queue.json` and reconciles them after reconnect;
- uploads one replace-in-place JPEG only while the user has enabled screen sharing from the desktop.

The cloud database is defined in `supabase/migrations`. All user tables have RLS and explicit authenticated-role grants. Realtime covers compact control-plane tables only. Screen frames live in a private Storage bucket whose first path segment must equal `auth.uid()`.

A stale heartbeat is rendered as offline, and a local task whose desktop is offline is rendered as “waiting for laptop.” No component claims that a sleeping laptop continues local execution. Independent continuation requires a separately deployed isolated worker and an explicit task handoff.
