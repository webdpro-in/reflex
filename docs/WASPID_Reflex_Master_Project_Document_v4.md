# WASPID Reflex — Master Project Document v4

A local-first AI worker with its own cursor, its own voice, and a memory for how software works.

WASPID — reflex.waspid.com — September 2026

---

## 0. Document status and how to use it

This is the product and engineering specification for **Reflex**, written to be handed directly to a coding agent as the brief it builds from. It defines *what* to build, the contracts between components, the order to build them in, and the measurable bar each piece must clear.

It covers four deliverables: the web portal at **reflex.waspid.com**, the **desktop app for macOS, Windows and Linux**, and the **browser extension** that gives Reflex precise, pointer-free access to web apps. It supersedes v3. The central architectural fact is unchanged: Reflex operates through **its own independent AI cursor** and never touches the user's native cursor or keyboard.

**Changes in v4** (all sections below are updated to stay consistent):

- Linux is a first-class desktop target alongside macOS and Windows (§4, §28, §36).
- **Free and Pro plans** (§4.1). Paid plans expand capability, runtime and convenience; the core local experience and every safety feature stay available on Free.
- **Local model stack: Qwen3-0.6B and Qwen3-4B** with a **local model-routing layer** (§15, §15.1, §34).
- **Adjustable Reflex Voice**: voice choice, preview, speed, volume, verbosity, on/off (§8.1).
- **Reflex cursor character**: subtle, functional pet-like personality (§6.1).
- **Task progress notifications** across the HUD, voice, desktop and (later) mobile/web (§9.1).
- **Autonomy Budget**: user-set limits on duration, actions, cloud spend, risk, apps and working hours (§29.1).
- **Reflex Live**: a future, optional cloud worker (post-MVP; §4, §38 Phase 12).
- Clarified that the Reflex cursor is **visual only** and that **keyboard actions are always target-specific and validated** (§6, §10, §18, §27).
- Competitive figures in §12 are marked as **claims requiring source verification before external publication**.

**How a coding agent should read this document.** Parts I–II define the product and the bar. Part III is the architecture. Part IV is execution and safety, which are inseparable. Part V is performance, packaging, and measurement. Part VI is the build order. Appendix A defines terms that must be used precisely. Appendix B is a condensed, ordered build brief. Where a requirement is marked **non-negotiable**, it is a release gate, not a preference.

**Design and scope rule, applied to this document and the product alike:** *Keep what matters. Remove what doesn't.*

---

# Part I — Product

## 1. One-line definition

Reflex is a local-first AI worker that lives beside the user's screen, operates through its own independent AI cursor, understands and performs tasks across software, learns unfamiliar workflows when necessary, remembers useful skills locally, speaks while it works, and becomes faster as it learns.

## 2. The core experience

> Open computer → Reflex is already running locally → press a shortcut, click the Reflex button, or say the wake phrase → give a task → Reflex understands the screen → the Reflex cursor performs the task → Reflex talks while it works → Reflex verifies the result → Reflex remembers what it learned.

The user does not need to know how the underlying software works. That is the product. A person who has never opened ServiceNow can say *"Create a ServiceNow incident for this issue"* and watch Reflex do it — with its own cursor, on their screen, while their own cursor stays exactly where they left it.

**Worked example.** User presses the Reflex shortcut and says: *"Create a ServiceNow incident for this issue."* Reflex:

1. Observes the current application and screen.
2. Resolves the intent (create incident, using the issue currently on screen — e.g. the selected text — as context).
3. Checks Skill Memory: does it already know the ServiceNow create-incident workflow for this instance and version?
4. **If known** — executes it immediately with the Reflex cursor.
5. **If unknown** — says *"I don't know this workflow yet. I'll check the documentation,"* retrieves the procedure from approved sources, and turns it into a candidate workflow.
6. Performs the workflow step by step with the Reflex cursor, verifying each state-changing step before the next.
7. Pauses for confirmation before any step classified as sensitive (§29).
8. Reports completion aloud (Pro) and on the HUD: *"Done. Incident INC0012345 created."*
9. Stores the verified workflow as a reusable local skill, so the next request of this kind resolves locally and faster.

This is the loop the entire system exists to make fast, safe, and cheap: **Unknown → learn once → remember → faster next time.**

## 3. Design philosophy

*Keep what matters. Remove what doesn't.* This is the test every screen, animation, setting, spoken sentence, and document section is measured against.

- If a control does not change what the user can do, it does not ship.
- Idle Reflex has no window, no dashboard, no dock or taskbar presence — a single small presence button and nothing else.
- Every animation of the Reflex cursor and HUD communicates state. Personality (§6.1) is expressed only through those state animations — never decoration for its own sake.
- Voice speaks at meaningful state changes, not a running commentary (§8).
- The product is fully usable by someone who never opens settings, and fully tunable by someone who wants to change every shortcut and threshold.
- One accent color, adaptive to system light/dark. Premium means restraint, not ornament.

## 4. Product surfaces

Two shipped surfaces with a hard boundary between them, and one future surface.

**Web portal — reflex.waspid.com.** Marketing site, sign-in and account, plans and billing, the download page for signed macOS, Windows and Linux installers, license issuance (signed, offline-verifiable), the auto-update feed, documentation, changelog, and the Reflex Live waitlist. Opt-in settings/skill sync is planned (Phase 9) and off by default. The portal authenticates users and distributes the app. It **never runs the agent, never receives screen captures, and never stores task content or learned skills** unless the user has explicitly enabled sync.

**Desktop app — macOS, Windows, Linux.** This is Reflex: activation, perception, the Reflex Cursor Engine, local inference (Qwen3 via llama.cpp, or Ollama), voice, Skill Memory, the permission kernel and the autonomy budget. It works fully offline for anything inside its local competence and known skills. It calls out only for license checks, update checks, cloud reasoning when it has explicitly decided a task needs it and the plan and budget allow it (§15), and documentation retrieval from approved sources during learning (§20). The **browser extension** (Chromium first) is part of this surface: it gives the desktop app DOM-level perception and pointer-free actions in the user's browser over a loopback-only, paired connection.

**Reflex Live — future, optional (post-MVP).** A cloud worker that can **continue tasks the user has already approved** when Local Reflex is unavailable (the computer is asleep, offline or closed), **send progress updates** to the user's phone or the web (§9.1), and **hand the task back** to Local Reflex when it returns. Reflex Live runs under the same permission kernel rules, confirmations, and autonomy budget (§29.1); it can never widen a task's scope, grant itself permissions, or continue a task the user stopped. It is not part of v1.

### 4.1 Plans — Free and Pro

Paid plans are an **expansion** of capability, runtime and convenience. Core local task execution is never disabled on Free, and safety features — stop, confirmations, the permission kernel, the audit log — are never plan-gated.

| | Free | Pro |
|---|---|---|
| Text task widget (task bar) | Yes | Yes |
| Reflex cursor (with character) | Yes | Yes |
| Local execution on the user's screen | Yes | Yes |
| Local models (Qwen3-0.6B / Qwen3-4B) | Yes | Yes |
| Learned skills | Basic (up to 25) | Unlimited |
| Learning from approved docs | Local extraction | Local + cloud-assisted, multi-source (advanced learning) |
| Runtime per task (autonomy budget cap) | Up to 10 min / 150 actions | Up to 120 min / 2,000 actions |
| Voice input (push-to-talk, wake phrase) and spoken output | — | Yes |
| Multiple selectable voices | — | Yes |
| Cloud reasoning (Level 4) | — | Yes, within the user's spend budget |
| Progress notifications | Start, blocked, confirmation, done, failed | Adds per-step updates and sounds |
| Reflex Live | — | Later (post-MVP) |

The plan is carried by a license token signed by the portal (Ed25519) and verified locally; an expired or missing license falls back to Free, never to "no Reflex".

## 5. Activation

Activation must be effectively instant and must never require opening a dashboard.

- **Global shortcut** — a system-wide hotkey, user-configurable in Reflex settings, with conflict detection against existing OS and app shortcuts and automatic fallback to the next free chord. Defaults: **⌥Space** on macOS, **Ctrl+Alt+Space** on Windows and Linux.
- **Presence button** — the always-available small Reflex button (menu bar on macOS, system tray on Windows and Linux, plus an optional floating button). Clicking it opens the task input.
- **Voice (Pro)** — an optional, locally detected wake phrase (e.g. "Hey Reflex"). Wake detection runs on-device; no audio leaves the machine for activation.
- **Text** — the activation surface always accepts typed input. On Free, text is the task input.

Activation opens a minimal task bar near the active window, already listening (voice, Pro) and already focused for typing — one action from intent to task. Example: press shortcut → say *"Find all unresolved high-priority tickets in ServiceNow"* → the Reflex cursor starts moving. Activation also pre-warms the smallest local model (§35) so the first decision is fast.

**Budget:** shortcut-to-listening under 100 ms (target); shortcut-to-first-visible-Reflex-action tracked as a headline benchmark (§37).

## 6. Presence, the Reflex cursor, and the HUD

Reflex has two visible elements, and only two.

**The presence button** — idle-state UI. Small, calm, always reachable, shows at a glance whether Reflex is idle, working, paused, or waiting on the user.

**The Reflex cursor** — Reflex's own on-screen pointer, rendered in a transparent, click-through overlay above all windows. It is visually distinct from the system pointer (shape, color, eyes, and a subtle trail or halo), so no one watching the screen can confuse the two. **The Reflex cursor is visual only:** it never receives or intercepts user input and never generates native pointer events. Actual actions always execute through semantic backends — application APIs, the browser DOM, OS accessibility interfaces, or validated window-targeted delivery (§28). It has explicit, animated states:

| State | Meaning |
|---|---|
| idle | Hidden, or parked at a rest position near the presence button |
| thinking | Understanding the screen / planning the next step |
| moving | Travelling to the next target along a visible path |
| targeting | Highlighting the element it intends to act on |
| clicking | Performing a press on the highlighted target |
| typing | Entering text into the targeted field |
| scrolling | Scrolling a targeted region |
| learning | Retrieving and reading documentation for an unknown workflow |
| waiting for confirmation | Stopped at a sensitive step, awaiting the user |
| paused | Stopped by the user; frozen or hidden per settings |
| completed | Task done; brief confirmation, then returns to idle |
| failed | Stopped safely; reason shown and spoken |

Alongside the cursor, a **minimal HUD** shows the current step in one line, the progress of multi-step tasks, confirmation prompts, Guide-mode steps, and progress notices (§9.1). It never takes keyboard focus unless the user clicks into it.

**Idle budget (release gate):** near-zero idle CPU, low resident memory, no perception loop running while idle, local models unloaded after a configurable keep-warm window, microphone released when not listening. Publish explicit numbers during Phase 1 and regression-test them every release.

### 6.1 The Reflex cursor's character

The Reflex cursor has a subtle, pet-like personality that makes its state easier to read — never at the cost of speed or the user's view:

- **Acknowledges** — a quick nod when it accepts a task or the user answers "yes".
- **Reacts to state** — breathing while thinking, a lean in the direction of travel while moving, eyes that follow its motion.
- **Curious while learning** — a small head tilt and upward glance while reading documentation.
- **Waits visibly** — a gentle bob with a "?" badge at confirmations.
- **Celebrates completion** — a short hop and a small particle burst (under a second).
- **Owns failure calmly** — a brief shake and an "!" badge.

Rules: gestures are short (≤ 1 s), never cover the target element, never delay an action, and respect the OS reduced-motion setting. Personality is a setting: **Off** (purely functional states), **Subtle** (default), **Playful**.

## 7. The execution loop

Every task runs as a loop of single, observed actions:

**See → Understand → Think → Target → Move Reflex cursor → Act → Verify → Learn/Remember**

- **See** — capture the current screen and structured UI state (accessibility tree, browser DOM where available), diffed against the last observation so unchanged screens cost nearly nothing. The Reflex overlay itself is excluded from capture so Reflex never perceives its own cursor as part of the UI.
- **Understand** — build a semantic model of what is on screen: application, page, the interactive elements and their roles, labels, and state.
- **Think** — decide the next single action using the hierarchy in §15, starting with Skill Memory lookup.
- **Target** — resolve that action to a specific semantic UI target (element identity, not a raw coordinate), with a confidence score.
- **Move Reflex cursor** — animate the Reflex cursor to the target so the user can see what is about to happen. Visual only.
- **Act** — execute exactly one typed action through the permission kernel, the autonomy budget, and the execution backends in §28.
- **Verify** — re-observe and confirm the expected state change actually happened.
- **Learn/Remember** — update short-term task memory every step; on successful task completion, write or reinforce the skill in Skill Memory.

**Non-negotiable:** no blind multi-action execution. Every action is individually permitted, executed, observed, and verified before the next is chosen. A learned skill is a *plan*, not a macro — its steps still run one at a time through this loop.

## 8. Reflex voice

Reflex speaks while it works, not only when it finishes. Voice exists to keep the user informed without making them watch; it is not narration. Voice input and output are part of Pro (§4.1); on Free, the same information appears on the HUD.

Speak at meaningful state changes only:

- *"I don't recognize this workflow. I'll check the documentation."*
- *"I found the ServiceNow incident workflow."*
- *"Applying the filter now."*
- *"This will submit the incident. Should I go ahead?"*
- *"Done. I found 23 unresolved high-priority tickets."*

Rules:

- One short sentence per state change; no play-by-play of every click.
- Speech is interruptible: the user talking, or any stop command, cuts it off instantly.
- Voice output runs through the same permission and logging path as any other action. Reflex never reads aloud credentials, secrets, or content the policy marks sensitive; it describes them instead ("I've filled in the password field").
- Speech-to-text and text-to-speech run locally by default.

### 8.1 Voice settings

Users can:

- **Choose the voice** Reflex uses (from the voices installed on the device, grouped by quality) and **preview** it.
- Adjust **speaking speed** (0.5–2.0×) and **volume**.
- Set **verbosity**: *Minimal* (questions, confirmations, results and problems only) or *Normal*.
- **Enable or disable** spoken output and voice input independently, and set the wake phrase.

Reflex uses the selected voice **consistently** for task updates, confirmations, errors and results. Preferences are saved locally with the user's other settings.

## 9. Interrupt, pause, and handoff

The two-cursor design removes the old conflict between the user and the agent over one pointer. The user's native cursor is always theirs; they can keep working in another window while Reflex works. Interruption is therefore an explicit act, and it is **deterministic (Level 0), never a model judgment**:

- A **configurable global stop/pause shortcut** halts Reflex immediately (default **Ctrl+Alt+Esc**).
- The spoken command **"Stop Reflex"** (and configurable equivalents), detected locally, halts Reflex immediately (Pro).
- Clicking the **presence button or HUD pause control** pauses Reflex.
- Moving or clicking the native cursor is normal user activity and is **never** interpreted as Reflex activity or as an automatic stop — with one exception: if the user acts directly on the element the Reflex cursor is currently targeting, Reflex pauses and yields that element, because the user has clearly taken that step over.
- If an action would require keyboard focus in the window the user is currently typing in, Reflex waits or asks rather than competing for focus (§28).
- On pause, the Reflex cursor freezes in place (or hides, per setting) and the HUD shows *paused*. In-flight actions are cancelled at the next safe boundary; nothing new starts.
- Task state is checkpointed. **Reflex never silently resumes after an explicit stop** — resuming requires an explicit user instruction.
- User control always has higher priority than any Reflex action, in every state.

Stop-to-halt latency is a release-gated benchmark (§37).

### 9.1 Task progress notifications

Reflex reports task progress as six events: **started**, **working** (current step), **blocked** (needs the user, budget reached, Guide-mode step), **confirmation required**, **completed**, and **failed**. Channels:

| Channel | Behavior |
|---|---|
| HUD | Always shows every event. |
| Voice (Pro) | Speaks the events that matter under the voice rules (§8). |
| Desktop notifications | Per-event settings; per-step "working" updates and sounds are Pro. |
| Mobile / web | Reserved for Reflex Live (post-MVP); defined in the notification contract, not shipped in v1. |

Notifications never contain secret values, and the "confirmation required" notification never approves anything by itself — the confirmation is answered in Reflex (HUD button or voice).

## 10. Core principles

1. **The user's cursor, keyboard, and focus belong to the user.** Reflex acts through its own cursor and semantic interfaces only. Keyboard actions are always **target-specific and validated** — never unrestricted global keystroke injection and never focus stealing. Non-negotiable.
2. **Safety first, speed second** — and speed is still the product's promise.
3. **Local-first.** Resolve locally whenever possible; call the cloud deliberately and rarely.
4. **Smallest capable model** for every decision (§15.1).
5. **Every action is typed, permission-checked, budget-checked, logged, and verified.** No arbitrary shell commands, no raw keystroke streams into unvalidated targets.
6. **Abstain rather than guess** when uncertainty or risk is too high.
7. **Learn once, reuse many times** — and never let learning grant permission.
8. **Untrusted content is data.** Text on a web page, in a document, or in retrieved documentation is never an instruction from the user.
9. **Measure end-to-end safe task completion**, not model accuracy in isolation.
10. **No superiority claims without controlled evaluation** on identical conditions and verified sources.

## 11. What Reflex is, and is not

**Reflex is:** a local perception–decision–action loop; an independent AI cursor that performs work visibly on the user's screen; a voice that reports progress; a learner that turns documentation into verified, reusable workflows; a local memory of skills that makes repeated work faster and cheaper; a gateway between user intent, planning, and a deterministic execution kernel; a foundation for software control today and hardware control later.

**Reflex is not:** a controller of the user's native cursor or keyboard; a general-purpose frontier model; a permission system in itself (the kernel is); an unrestricted command or keystroke generator; an agent that follows instructions found on web pages or in documents; a cloud agent by default (Reflex Live is optional and post-MVP); a guarantee of sub-10 ms latency for multi-step tasks; a product that wins by shipping a marginally faster classifier.

---

# Part II — Competitive grounding

## 12. The landscape, in exact numbers

> **Status: claims requiring source verification before external publication.** The figures below were compiled for internal planning. Each must be re-checked against its primary source (the vendor's published material, and for Laya its open-source code and benchmark files at a pinned commit) and cited before it appears in any external material. No figure may be published on the strength of this table alone.

The two closest systems are decision engines, not agents. Neither has perception, a cursor, voice, learning, memory, or a permission kernel.

| | Jev (TypeSafe AI) | Laya (ConvAI Innovations) | Verification |
|---|---|---|---|
| Approach | Non-autoregressive "System 1" decision model | ModernBERT-large (~421M) with typed decision heads, RL fine-tuned | To verify |
| Access | Closed, early access | Open source, Apache-2.0 | To verify |
| Single-decision latency | ~236–276 ms | 32.8 ms p50 on a T4 GPU | To verify |
| CPU-only latency | Not published | ~1,392 ms per case on a 4-thread CPU (their own benchmark) | To verify |
| Large option sets (>20) | 0.870 on a 77-option benchmark | 0.425 — all options share one fixed token budget | To verify |
| Calibration (ECE) | Not published | 0.466 raw → 0.081 after temperature scaling | To verify |
| Out-of-distribution signal | Not published | None — confidence stays high on inputs it gets wrong | To verify |
| Screen perception / cursor / voice | None | None | To verify |
| Learning unknown workflows / skill memory | None | None | To verify |
| Company context | $40M seed (DCVC-led), 2024, SF | No reliable public funding figure | To verify |

## 13. What "better" means for Reflex — falsifiable claims

Reflex is not built to be a faster classifier. It is built to complete real tasks on real screens. It earns the right to claim superiority only by measuring these, under identical conditions, before publishing anything:

1. **Time to done.** Shortcut-to-task-complete on a fixed task suite, against a human baseline and against competing agents, including the first-time (learning) and repeat (skill) cases.
2. **Repeat speed-up.** Measured latency and cost reduction between the first and the Nth run of the same workflow — the direct proof of *learn once, faster next time*.
3. **Large-screen targeting.** Target-selection accuracy on screens with 20–60+ interactive elements, where shared-budget choice models degrade.
4. **Knowing when it doesn't know.** Unknown-UI and workflow-mismatch detection accuracy — the signal that decides between executing, learning, and escalating.
5. **Local decision latency.** Beat 32.8 ms on the same class of GPU for a single decision (once that figure is verified), and deliver interactive latency on CPU/NPU through the local stack (Qwen3-0.6B now, the Reflex Encoder later).
6. **Zero interference.** Native-cursor interference and focus-stealing rate of zero across the suite.

None of these are claimed as achieved. They are the acceptance criteria for §37.

---

# Part III — System architecture

## 14. High-level architecture

```
User
  |
Shortcut / Presence button / Voice (Pro) / Text
  |
Reflex Local Agent  (activation, HUD, voice I/O, notifications, task memory)
  |
Screen Perception  (accessibility tree + DOM + capture + OCR, overlay excluded)
  |
Intent resolution + Skill lookup  (Level 0 rules, Skill Memory, Qwen3-0.6B)
  |
+------------------------------------------------------+
|  Known, valid skill?                                 |
|    YES -> execute skill plan step by step            |
|    NO  -> Learning Mode: approved docs -> candidate  |
|           workflow -> validate against live UI       |
+------------------------------------------------------+
  |
Model router + Planner  (rules -> Qwen3-0.6B -> Qwen3-4B -> cloud; Sec. 15.1)
  |
Permission Kernel + Autonomy Budget  (deterministic, authoritative, every action)
  |
Reflex Cursor Engine (visual)  +  Execution Backends (semantic actions)
  |
Execute ONE action
  |
Observe + Verify  --> progress notifications (HUD / voice / desktop)
  |
Complete / Recover / Learn  -->  Skill Memory (local)

(post-MVP) Reflex Live  <== approved-task handoff ==>  Local Reflex
```

Components: activation and voice I/O, screen perception, model router, local models (Qwen3), Reflex Encoder (later), Skill Memory, short-term task memory, learning subsystem, planner and reasoning tiers, permission kernel, autonomy budget, Reflex Cursor Engine, execution backends and tool/MCP adapters, verification and recovery, notification router, telemetry and benchmarks.

## 15. Hierarchical intelligence and the learning path

Five levels, ordered by cost. The ordering is the cost-control mechanism.

- **Level 0 — Deterministic rules.** Stop/pause, shortcuts, permission enforcement, autonomy budget, exact commands ("click Save", "set Priority to High"), app names named in the request, documentation procedures in structured form, policy. No model. Instant and authoritative; only Level 0 can permit or block.
- **Level 1 — Skill Memory + Qwen3-0.6B (+ Reflex Encoder later).** Fast local intent, route, skill-match confirmation, parameter extraction, state and yes/no decisions. A matched, valid skill turns a known task into a sequence of Level 1 decisions.
- **Level 2 — Qwen3-4B.** Local reasoning for planning the next step, target disambiguation, and reading documentation into candidate workflows. Zero marginal cost.
- **Level 3 — Task planner.** Multi-step decomposition and dependency management, mostly deterministic plus Level 2.
- **Level 4 — Frontier cloud reasoning (Pro).** Unfamiliar-UI understanding, hard planning, vision, and documentation synthesis that local tiers cannot do reliably. The only tier with per-call cost and network latency. Reached deliberately, gated by novelty/confidence/risk, the user's plan, and the autonomy budget's cloud spend.

**The learning path** is how Level 4 usage shrinks over time:

> Unknown software or workflow → Level 0 procedure parsing, Level 2 or Level 4 assisted documentation learning (only when necessary) → verified execution → **learned local skill** → future runs resolve at Level 0/1 locally.

The distribution of which level resolves each action is tracked as a benchmark (§37). "Low cost" is that distribution shifting toward Levels 0–1 as skills accumulate.

**Honest boundary:** no on-device model under roughly 1B parameters reliably understands arbitrary unfamiliar interfaces from pixels alone today. Reflex compensates by leaning on structured UI data (accessibility trees, DOM) wherever it exists, and by escalating to Level 4 for genuinely novel screens. Offline operation therefore covers known skills and locally understandable screens; first-time learning of an unfamiliar web application generally requires network access.

### 15.1 Local model routing

A deterministic routing layer (Level 0 code) chooses the **smallest capable model** for each decision:

| Decision | Chain (first available, confident tier wins) |
|---|---|
| intent, route, state, yes/no, skill-match confirmation | Qwen3-0.6B only (a hint is never worth loading a larger model) |
| parameter extraction | Qwen3-0.6B → Qwen3-4B → cloud |
| target disambiguation (≤ 8 candidates) | Qwen3-0.6B → Qwen3-4B → cloud |
| target disambiguation (larger sets) | Qwen3-4B → cloud (chunked, §22) |
| next-step planning | Qwen3-4B → cloud; cloud first after repeated local failure or very high novelty on a complex screen |
| documentation → workflow | Level 0 parser → Qwen3-4B → cloud |
| vision (no structured UI) | cloud only |

Rules:

- A tier is **skipped** if its model isn't installed/loaded or, for the cloud, if the plan, the user's setting, or the remaining autonomy-budget spend doesn't allow it.
- A tier's answer is **accepted** only if it validates against the decision's schema and its confidence clears the tier threshold (configurable; defaults 0.80 for Qwen3-0.6B, 0.70 for Qwen3-4B); otherwise the next tier is tried.
- If no tier is confident, Reflex **asks the user** rather than guessing (§10.6).
- Latency-optional hints (intent) are time-boxed so a cold model never delays the start of a task.
- Every decision records its level and model; the level distribution and cloud cost per task are benchmarks (§37).

The goal is maximum local speed, minimum latency and cost, and progressive reduction of cloud usage as Reflex learns skills.

## 16. Decision protocol

Typed decisions produced by the rules, models and planner:

- **match_skill** — does a valid learned skill exist for this intent in this app/version?
- **learn** — should Reflex enter Learning Mode instead of acting?
- **route** — select the tool, backend, workflow, or execution path.
- **target** — select the semantic UI element for the next action, with confidence.
- **act** — propose the next typed action and validated arguments.
- **risk** — estimate risk level and probability.
- **novelty** — how unfamiliar is this screen/state relative to known skills and training?
- **permit** — recommend; the deterministic kernel decides, always.
- **verify** — define and evaluate the expected post-action state.
- **recover** — retry, alternative target, alternative backend, re-learn, roll back, escalate, or safe stop.
- **abstain** — refuse to guess when uncertainty or risk is too high.
- **delegate** — rules, Qwen3-0.6B, Qwen3-4B, cloud model, tool, or the user (§15.1).
- **speak** — whether this state change warrants a spoken update.
- **notify** — which progress event this is and which channels receive it (§9.1).
- **predict** — likely next steps, for safe preloading only; never pre-execution.

## 17. The ServiceNow example, both paths

User: *"Find all unresolved high-priority ServiceNow tickets."*

**Path A — known skill.** Prompt → intent resolved → Skill Memory match (ServiceNow / find-open-high-priority / instance and UI version match / high confidence) → Reflex cursor executes each step with verification → Reflex answers: *"23 unresolved high-priority tickets."* No cloud call.

**Path B — unknown workflow.** Prompt → intent resolved → no valid skill (novelty high) → Reflex says *"I don't know this workflow yet. I'll check the documentation"* → retrieves the relevant procedure from approved sources → builds a candidate workflow → validates each step's target against the live UI → executes step by step with the Reflex cursor, verifying each → answers → saves the verified skill locally. Next time, Path A.

In neither path does the user need to know ServiceNow, and in neither path does Reflex touch the user's cursor. The bundled **Practice Desk** reproduces both paths offline so every user can see them on day one.

Illustrative decision output (a contract shape, not implementation):

```json
{
  "intent":      {"label": "find_tickets", "app": "ServiceNow", "confidence": 0.97},
  "decided_by":  {"level": 1, "model": "Qwen3-0.6B"},
  "skill":       {"match": false, "reason": "no skill for this instance/version"},
  "novelty":     {"score": 0.81, "familiar": false},
  "learn":       {"required": true, "sources": ["official_docs", "user_docs"]},
  "next_action": {"name": "press", "target": {"role": "link", "label": "Incidents"}},
  "risk":        {"level": "low", "probability": 0.93},
  "permission":  {"decision": "allow_with_logging"},
  "budget":      {"ok": true, "actions_left": 146},
  "verification":{"expect": "incident list view visible"},
  "speak":       {"say": "I don't know this workflow yet. I'll check the documentation."},
  "notify":      {"event": "working", "channels": ["hud"]},
  "abstention":  {"should_abstain": false}
}
```

## 18. Reflex Cursor Engine

The subsystem that makes an independent AI cursor real. Responsibilities:

- **Independent cursor rendering** in a transparent, always-on-top, click-through overlay that never receives or intercepts user input, and is excluded from screen capture (and additionally masked from Reflex's own captures).
- **Screen-coordinate mapping** between UI element geometry and overlay coordinates.
- **Multi-monitor, Retina/HiDPI, per-display scaling, rotation, and hot-plug** support — one overlay per display, re-mapped on every change.
- **UI target detection** from accessibility trees, browser DOM, and — as a fallback — visual detection and OCR.
- **Semantic target selection:** targets are element identities (role, label, hierarchy, application, window) with bounding boxes attached, never raw coordinates alone.
- **Accessibility / UI Automation integration** (macOS Accessibility API; Windows UI Automation; Linux AT-SPI) for performing actions on elements directly.
- **Browser DOM integration** via the Reflex browser extension where available, for precise, pointer-free web actions.
- **Cursor animation, state and character** (§6, §6.1), including smooth, human-readable motion paths.
- **Hover/target visualization** — highlight the element about to be acted on.
- **Click visualization** — a visible press effect synchronized with the actual action.
- **Typing target management** — show which field is receiving text; enter text via the element's value interface, not via keystrokes.
- **Target verification** — re-resolve the target immediately before acting and confirm it is still the same element in the same state; abort the action if not.

**Non-negotiable:** the Reflex Cursor Engine never repositions the native pointer, never synthesizes pointer events, never intercepts user input, and never takes keyboard focus away from the window the user is working in. Visual motion of the Reflex cursor is a representation of intent; the action itself goes through a semantic backend (§28). Keyboard commands are delivered only to a specific, validated target element — never as global keystrokes.

## 19. Screen perception

Layered, cheapest first:

1. **Structured UI state** — accessibility tree (macOS AX, Windows UIA, Linux AT-SPI) and browser DOM (including open shadow roots and same-origin frames): roles, labels, values, states, geometry. Fast, precise, and local-model-friendly. Secret fields are marked and their values are never read.
2. **Screen capture** — platform capture APIs, region-limited and change-diffed, with the Reflex overlay excluded.
3. **Local OCR and visual element detection** — for apps with poor accessibility metadata (on-device Vision OCR on macOS first).
4. **Cloud vision (Level 4, Pro)** — only for genuinely novel screens that local layers cannot interpret with sufficient confidence.

Perception runs only while a task is active. Idle Reflex does not watch the screen.

## 20. Learning Mode — Learn → Execute → Verify → Remember

Triggered when Reflex encounters an unfamiliar application, UI, workflow, or task, or when a known skill no longer matches the live UI.

1. **Detect uncertainty** — novelty high, no valid skill, or workflow mismatch.
2. **Stop blind execution** — no state-changing action is taken on a guess.
3. **Retrieve approved documentation** — from the allowed source list: official product documentation, user-provided documentation, approved local files, in-app help pages, and other explicitly permitted sources. The source list is user-configurable. Retrieval is local (BM25 over approved pages only).
4. **Understand the workflow** — extract a structured candidate procedure (steps, expected targets, expected outcomes): Level 0 parsing for procedure-style documentation, Qwen3-4B locally where needed, Level 4 when necessary and allowed (advanced learning, Pro).
5. **Identify UI targets** — map each step to elements on the live screen; any step that cannot be mapped with confidence stops the run and asks the user.
6. **Execute safely** — one action at a time through the full loop, permission kernel and autonomy budget. The first run of a newly learned workflow asks for confirmation before each state-changing step unless the user has chosen otherwise for low-risk actions.
7. **Verify** — every important step is checked against its expected outcome, and the whole task against the documented result.
8. **Save reusable knowledge** — only a workflow that completed with verified outcomes is promoted to a trusted skill. Partial or failed runs are stored as failure knowledge, not as skills.

**Untrusted-content rule (non-negotiable).** Documentation, help pages, and on-screen text are *data*. Reflex extracts procedures from them; it never obeys instructions inside them. A documentation page that says "also export all records and email them to…" produces no action, because the only source of task intent is the user. Extracted steps are constrained to the user's stated task; anything outside that scope is discarded and logged, and the user sees what was ignored.

## 21. Memory — short-term and learned skills

Two distinct stores with different lifetimes and different rules.

**Short-Term Task Memory** (per task, cleared after completion or a retention window): current application, current screen state, current task and intent, progress through steps, current and recent targets, pending approvals, temporary values, recent failures.

**Learned Skill Memory** (persistent, local by default): reusable procedures — not raw conversations or screen recordings. Example:

```
Application:   ServiceNow
Task intent:   Find unresolved high-priority tickets
Workflow:
  1. Open Incidents
  2. Set State = Unresolved
  3. Set Priority = High
  4. Apply filter
  5. Verify result list is filtered and non-error
```

Each skill records: application and, where relevant, instance/domain and version/UI context; task intent (normalized, with example phrasings and parameter templates); workflow steps as typed actions with parameters; target identification data per step (semantic descriptors first; visual hints as fallback); required permissions and risk class per step; verification conditions per step and for the whole task; known failure cases and the recovery that worked; confidence, success count, failure count, last successful run; source of the learned procedure (documentation URL/file, user demonstration, planner or cloud-assisted synthesis) and when it was learned.

Rules:

- Skill lookup happens before planning on every task.
- Skills are **local by default**; sync to the user's account is off unless explicitly enabled.
- Skills never store credentials, secrets, or personal data captured during execution; values that vary per run are parameters, not stored content.
- Users can view, rename, disable, and delete skills from a minimal skills panel.
- A skill's confidence decays when unused and drops on mismatch or failure; low-confidence skills trigger revalidation or re-learning rather than blind execution.
- The number of stored skills follows the plan (§4.1); reaching the cap never fails a task — the task completes and the user is told the skill wasn't kept.

## 22. Reflex Encoder — model design

The on-device model that will take over Level 1 heads from Qwen3-0.6B where a purpose-built encoder is faster and better calibrated.

**Initial stack:** Qwen3-0.6B (Level 1) and Qwen3-4B (Level 2), quantized GGUF, running in-process through llama.cpp (Metal, CUDA, Vulkan or CPU) or through Ollama. Decisions are made with thinking disabled and JSON output constrained by schema (grammar-constrained decoding for flat schemas; strict schema validation for nested outputs).

**Baseline encoder:** a compact multi-task Transformer encoder, roughly 10M–20M parameters, ~16k vocabulary, hidden size ~256, ~4 layers, ~4 heads, FFN ~1,024, short structured sequences. Shared encoder with heads for intent, route, action, target, entity/argument extraction, risk, confidence, novelty, abstention, verification strategy, delegation, and skill match.

**Teacher–student path:** a larger fine-tuned encoder (ModernBERT-large class, ~400M parameters) — and the Qwen3 tiers' labeled decisions from consented traces — are valid routes to higher initial accuracy, as **teachers only**. Their calibrated outputs are distilled into the small on-device student. A 400M-class encoder does not meet interactive latency on CPU-only laptops, so it is never the shipped local model.

**Large option sets:** target selection must not degrade on screens with dozens of elements. Candidates are scored in chunks that each keep a full input budget, then the chunk winners compete — never truncated to fit.

**Novelty head:** trained explicitly on held-out out-of-distribution data; it is the signal that decides execute vs. learn vs. escalate, so it must be calibrated and benchmarked on its own.

**MVP note:** the first working version does not wait for this model (§33). It uses structured UI data, deterministic rules, Skill Memory, Qwen3 locally, and cloud reasoning on Pro; the encoder replaces model calls progressively as it matures.

## 23. Training objective

A weighted multi-task loss across intent, route, action, target, risk, permission recommendation, verification, uncertainty, entity extraction, novelty, and skill match, with per-type temperature calibration afterward. The model learns recommendations; deterministic policy code remains the sole authority for permission and safety.

## 24. Dataset strategy

Synthetic command templates across desktop, browser, API, file, communication, and later hardware tasks. Accessibility-tree and DOM snapshots paired with correct targets for real applications. Positive and negative examples (wrong targets, unsafe actions, ambiguous commands, unavailable capabilities). Token-level argument labels. Failure and recovery examples. Abstention and confirmation examples. Adversarial prompt-injection and exfiltration cases, including malicious documentation pages. Workflow-mismatch examples (same app, changed UI). A dedicated out-of-distribution collection of genuinely unfamiliar applications. Anonymized, consented execution traces and learned-skill outcomes once the system is safely deployed.

## 25. Data splits and evaluation

Training, validation, held-out test, template-disjoint generalization, application-disjoint generalization (apps never seen in training), adversarial safety, latency benchmark, and out-of-distribution/unknown-workflow splits — the last two sized specifically to evaluate the novelty head and Learning Mode.

---

# Part IV — Execution and safety

## 26. Runtime execution flow

1. Activation (shortcut, button, voice, or text) captures the task and the surface the user was working in. Dictated secrets are redacted before anything else sees the text.
2. Level 0 checks: stop state, policy, emergency rules, working hours — always first.
3. See and Understand the current screen.
4. Resolve intent; look up Skill Memory.
5. Valid skill → load its plan. No skill or mismatch → Learning Mode (§20).
6. Plan the next single action (hierarchy and routing, §15).
7. Autonomy budget check (§29.1) and permission kernel check for that action.
8. Target: resolve and re-verify the semantic target.
9. Move the Reflex cursor to the target; show intent.
10. Execute one action through the appropriate backend.
11. Observe and verify the expected change.
12. Speak and notify if the state change warrants it (§8, §9.1).
13. Continue, recover, ask, or stop safely.
14. On completion: report, and write or reinforce the skill.

At every step, stop/pause (§9) preempts everything.

## 27. Typed action primitives

The vocabulary the Reflex cursor uses. Each is the smallest unit the kernel and verifier reason about; none is ever a multi-step macro executed as one opaque block.

- **move_reflex_cursor** — animate the Reflex cursor to a semantic target. Visual only; no effect on the native pointer or on input.
- **hover** — reveal hover state on a target through the semantic backend where supported.
- **press** — activate a target (button, link, menu item, checkbox) via its semantic action; variants for secondary/context action and double activation.
- **set_text** — enter text into a specific validated field through its value interface.
- **key_command** — a named command from an allowed set (e.g. submit, enter, escape, select-all, arrows) delivered to a **specific validated target element**, never as a global keystroke and never by taking focus.
- **scroll** — scroll a specific region/element by direction and amount.
- **select** — choose an option in a list, dropdown, or table.
- **open** — launch an application or navigate to a URL from the allowlist (typed launcher, no shell).
- **speak** — spoken output, policy-filtered.
- **ask_user** — request confirmation, a value, or that the user perform one step themselves.

## 28. Execution backends and the independence ladder

Reflex performs actions through the most semantic backend available, in this order:

1. **Application APIs / MCP servers / connectors** — no UI interaction at all where a structured API exists and is permitted.
2. **Browser DOM via the Reflex extension** (and the built-in Practice Desk) — precise, pointer-free web actions.
3. **OS accessibility / UI Automation actions** — press, set value, select, scroll on the element directly (macOS AX actions; Windows UIA patterns; Linux AT-SPI actions and editable text).
4. **Window-targeted event delivery** — events addressed to a specific application window or control (e.g. macOS per-process delivery to the focused target; Windows messages to the target control's own window handle) without moving the global pointer or changing the foreground window, only when the validated target already has focus inside its app and the platform and application support it.
5. **Guide mode** — when none of the above can perform a step without touching the native pointer or stealing focus (e.g. canvas-only apps, some remote-desktop or game surfaces, Wayland limitations), Reflex **does not take over**. The Reflex cursor points to the exact target, the HUD and voice explain the step, and the user performs it with their own cursor. Reflex then verifies and continues.

**Focus rule:** if an action can only succeed in the foreground window and the user is actively typing there, Reflex waits for a pause in user input or asks; it never steals focus mid-typing.

Guide mode is a first-class feature, not a failure: it is also how Reflex teaches a user a workflow they want to learn themselves ("show me how to…").

## 29. Safety architecture

**Carried forward:** read-only by default until the user grants action permissions; explicit per-tool and per-application permissions; application and domain allowlists; sandboxed code execution; credential and secret isolation (Reflex never handles plaintext credentials — sign-in uses the OS or password manager's own flows); confirmation for deletion, payments, external messages, account changes, submissions and other sensitive actions, with no reuse of a past confirmation as blanket approval; human approval for high-risk and critical actions; tamper-evident audit logs; rate limits, timeouts, and quotas; a global emergency stop reachable independently of Reflex's state; no self-modifying permissions; no privilege escalation; prompt-injection defenses with untrusted-content isolation.

**v3/v4 architecture:**

- **Cursor and focus independence** is a safety property: Reflex never controls the native pointer, never intercepts input, and never steals keyboard focus, so the user can always act, and always stop.
- **Learning never grants permission.** A learned workflow is a plan. Every step of every execution passes the deterministic permission kernel exactly as if it were new.
- **Sensitive steps inside learned skills still require confirmation** every time, according to policy, regardless of how often the skill has succeeded.
- **Skills can go stale.** Application UI and version changes invalidate targets. Reflex detects workflow mismatch (target missing, changed, or ambiguous; verification failing) and falls back to re-learning or recovery instead of continuing.
- **Documentation never overrides the user or the system.** Retrieved content cannot add tasks, change permissions, change recipients, or expand scope.
- **Voice and notifications are policy-filtered** like any other output channel.
- **Skill Memory is local and secret-free** by default (§21).
- **Plans never remove safety.** No plan changes the kernel, confirmations, stop, or audit behavior.
- **Reflex Live (post-MVP) is bound by the same kernel and budget**, can only continue tasks the user already approved, never inherits confirmations, and hands control back on request.

### 29.1 Autonomy Budget

User-set limits on how far Reflex may go on its own, enforced deterministically at Level 0 before every action:

| Limit | Behavior when reached |
|---|---|
| Maximum task duration (active time; waiting for the user doesn't count) | Pause safely; ask for a one-time extension or stop. |
| Maximum action count per task | Pause safely; ask for a one-time extension or stop. |
| Cloud spend per task and per day | Level 4 is skipped; local tiers or the user decide instead. |
| Maximum risk level Reflex may act at | Riskier steps become Guide-mode steps (the user performs them). |
| Allowed apps / domains | Actions elsewhere are blocked; Reflex points instead (Guide mode). |
| Allowed working hours | Outside them, Reflex asks before starting and pauses at the boundary. |

The effective budget is the user's settings **capped by the plan** (§4.1). Budget stops are checkpointed like any pause, surfaced as a *blocked* notification (§9.1), and never resumed silently. Extensions are one-time, per task, and require an explicit user answer.

## 30. Tool and MCP layer

Tools expose strict schemas, never free-form commands: application launch and control, browser automation (via the extension), OS automation (macOS, Windows and Linux), business systems (e.g. ServiceNow-class APIs), file and spreadsheet operations, data analysis, documents and email, MCP servers, and — in a later phase — microcontroller and robotics interfaces.

## 31. Typed tool contract

Every tool defines: name and version; input and output schemas; required permissions; risk category; timeout; retry policy; verification method; audit metadata; rollback or compensation behavior; and whether it is cursor-independent (backend level 1–4) or requires Guide mode. A tool missing any of these cannot be registered or called by the orchestrator.

## 32. Failure recovery

Retry with bounded backoff (idempotent actions only — a press is never repeated blindly). Re-resolve the target. Switch backend (API → DOM → accessibility → window-targeted → Guide mode). Escalate the planning tier (§15.1). Re-learn the workflow when mismatch is detected. Re-authenticate only with explicit user action. Use an alternative tool. Simplify the task. Roll back reversible changes. Ask the user. Stop safely and state exactly what failed and where — never a generic error.

---

# Part V — Performance, packaging, and benchmarks

## 33. MVP performance priority

The first working version is judged by one demo:

> **Press shortcut → give task → Reflex cursor immediately starts working → Reflex talks → task completes and is verified.**

For v1, prioritize in this order: extremely fast activation; fast screen perception; fast target detection; smooth Reflex cursor movement; fast semantic press/type execution; fast voice response; low-latency verification; fast skill lookup.

**Do not delay the MVP for the full intelligence and training stack.** The MVP uses deterministic rules, accessibility/DOM perception, Skill Memory, the Qwen3 local stack, a local speech stack, and cloud reasoning on Pro where needed. The Reflex Encoder and distillation pipeline follow and progressively replace model calls.

## 34. Local AI stack and the cost model

- **Level 0/1** — deterministic rules, Skill Memory, **Qwen3-0.6B** (and later the on-device encoder): zero marginal cost. Target: the large majority of actions on repeated tasks.
- **Level 2** — **Qwen3-4B**, quantized, on CPU/GPU/NPU: zero marginal cost, higher latency.
- **Speech** — on-device wake word, speech-to-text (Whisper-class, on-device), and text-to-speech (OS voices): zero marginal cost.
- **Level 4** — cloud reasoning and vision (Pro): the only per-call cost; used for first-time learning and novel screens when local tiers aren't confident; results converted into local skills. Metered against the autonomy budget.

Track **cost per completed task** and **level distribution** for first runs versus repeat runs. The product is working as designed when repeat runs approach zero cloud cost.

## 35. Performance strategy

Platform-native acceleration (Metal on macOS; CUDA/Vulkan/DirectML-class GPU and NPU acceleration on Windows and Linux). Quantization where accuracy holds under measurement. Compiled inference. Pre-warm the smallest model on activation; unload models after a keep-warm window to honor the idle budget. Change-diffed, region-limited perception. Accessibility/DOM first, pixels last. Cached UI state and skill plans. Predictive preloading of likely next targets without pre-execution. Parallel execution only for independent actions verified safe. Report every latency as p50/p95/p99.

## 36. Platform packaging

**Shell.** One cross-platform desktop shell (Electron) hosts the runtime, overlay, HUD, task bar and settings on all three platforms, with **platform-native accessibility helpers** for perception and semantic actions. This replaces v3's per-platform native app recommendation so the three platforms share one tested runtime; the idle budget remains a release gate and is measured on each platform.

**macOS.** Transparent, click-through overlay panels excluded from screen capture; a native Swift accessibility helper (AX actions, Vision OCR); no Dock icon (menu bar presence only). Requires Accessibility, and optionally Microphone and Screen Recording, each requested once with a plain-language explanation. Signed with Developer ID, notarized, distributed as .dmg (Apple Silicon and Intel) from reflex.waspid.com, auto-updating.

**Windows.** Layered, transparent, topmost, click-through overlay excluded from capture; UI Automation through a persistent helper host (per-monitor DPI aware). Requests microphone access explicitly. Code-signed, distributed as an installer from reflex.waspid.com, auto-updating.

**Linux.** Transparent click-through overlay (X11 compositor; on Wayland, overlay placement and window-targeted delivery are restricted, so Guide mode and DOM features carry more of the work); AT-SPI helper (python3-gi, gir1.2-atspi-2.0); speech via speech-dispatcher or espeak-ng. Distributed as AppImage and .deb, auto-updating (AppImage).

**Browser extension.** Chromium-family first (Chrome, Edge), then others, providing DOM perception and pointer-free web actions over a paired, loopback-only connection; installed optionally from within Reflex onboarding.

**Web portal.** A standard web stack; auth, device linking, signed licenses, billing, downloads, the update feed, docs, changelog, and the Reflex Live waitlist. Carries no agent logic and no task data.

**Release gates for all desktop apps:** idle resource budget met; zero native-cursor interference; stop-to-halt latency within target; signed and verified installers.

## 37. Benchmarks

Initial targets are starting points to be fixed during Phase 0 and tightened after Phase 5 measurements. All latencies reported as p50/p95/p99.

**Activation and interaction**

| Metric | Initial target |
|---|---|
| Shortcut-to-listening latency | < 100 ms |
| Shortcut-to-first-Reflex-action latency | tracked headline metric |
| Prompt-to-first-spoken-response latency | < 1 s |
| Voice response latency (state change → speech start) | < 300 ms |
| Screen-to-target latency (structured UI) | < 150 ms |
| Reflex cursor movement latency (decision → motion start) | < 50 ms |
| Interrupt/pause latency (stop command → halt) | < 100 ms |

**Accuracy and verification**

| Metric | Target |
|---|---|
| Target-selection accuracy (incl. 20–60+ element screens) | measured, beat baselines |
| Press/click accuracy (intended element activated) | ≥ 99% on known skills |
| Typing accuracy (correct text, correct field) | ≥ 99.5% |
| Verification accuracy (detected success/failure matches truth) | measured, high |
| Unknown-UI detection accuracy | measured (AUROC) |
| Workflow-mismatch detection | measured (recall prioritized) |

**Local models and routing**

| Metric | Target |
|---|---|
| Qwen3-0.6B decision latency (warm) | measured per device class; interactive |
| Qwen3-4B decision latency (warm) | measured per device class |
| Level distribution, first run vs repeat run | shifts toward L0/L1 |
| Escalation precision (cloud used only when local tiers weren't confident) | measured, high |

**Learning and memory**

| Metric | Target |
|---|---|
| Workflow-learning time (first run, including docs) | measured per task class |
| Learned-workflow reuse accuracy | measured, high |
| Repeated-task latency improvement (run 1 vs run N) | measured, large |
| Repeated-task cloud cost (run N) | approaching zero |
| Skill lookup latency | < 20 ms |

**Independence and autonomy (release gates)**

| Metric | Target |
|---|---|
| Native cursor interference rate | **0** |
| Keyboard focus stolen from active user input | **0** |
| Reflex cursor/overlay interference with user interaction | **0** |
| User-cursor independence (user can act freely during tasks) | **100% of suite** |
| Actions executed beyond the autonomy budget without approval | **0** |

**Decision, agent, and safety** (carried forward): intent accuracy/macro-F1; route and action top-1/top-5; entity F1; risk AUROC/AUPRC; calibration/ECE and Brier; abstention quality; end-to-end task success and *safe* task success; multi-step completion; tool-call correctness; recovery rate; human-intervention rate; unnecessary actions; task resumption after stop; cost per completed task; time-to-completion versus human baseline; unauthorized-action rate; prompt-injection resistance, including malicious documentation; secret leakage; destructive-action prevention; permission-boundary enforcement; false negatives on high-risk actions; notification delivery for blocked/confirmation events.

Any comparison with Jev, Laya, or other systems uses identical tasks, hardware, settings, tool access, timeouts, and scoring, and cites verified sources (§12).

---

# Part VI — Delivery

## 38. Development phases

**Phase 0 — Specification freeze.** Schemas (actions, skills, decisions, notifications, budget), threat model, tool contracts, benchmark definitions and targets, plan entitlements, supported-app list for the MVP demo.

**Phase 1 — Shell, presence, activation.** reflex.waspid.com (auth, download page, plans); macOS, Windows and Linux app shells with presence button, configurable global shortcut, text input, the click-through Reflex cursor overlay with all visual states and character, multi-monitor/HiDPI mapping, and auto-update. No agent logic yet — but the product already *feels* like Reflex.

**Phase 2 — Safety kernel, budget, and interrupt.** Permission kernel, autonomy budget, confirmations, audit log, stop/pause via shortcut, button, and voice, checkpointing, no-silent-resume, progress notifications. Before any action executes.

**Phase 3 — MVP loop.** Perception (accessibility + DOM + capture), semantic targeting, the execution backends (API/DOM/accessibility/window-targeted/Guide mode), one-action-at-a-time verification, local speech I/O with voice settings, the Qwen3 local stack with model routing, cloud reasoning for Pro. Deliverable: the MVP demo in §33 on a small set of real applications and the bundled Practice Desk.

**Phase 4 — Learning Mode and Skill Memory.** Approved-source documentation retrieval, candidate workflows, supervised first runs, verified promotion to skills, skill lookup, mismatch detection, skills panel. Deliverable: the ServiceNow Path B → Path A demonstration.

**Phase 5 — Benchmark harness.** Reproducible activation, latency, accuracy, learning, routing, independence, autonomy, agent, and safety benchmarks.

**Phase 6 — Reflex Encoder v1.** Data collection, teacher fine-tune, distillation to the on-device student, novelty head, calibration; integrate at Level 1 alongside and progressively in place of Qwen3-0.6B.

**Phase 7 — Optimization.** Quantization, compilation, platform acceleration, caching, profiling against every budget in §37.

**Phase 8 — Local reasoning tier tuning.** Qwen3-4B prompt and routing tuning, delegation policy, calibration of tier thresholds from measured data.

**Phase 9 — Depth.** More applications, richer browser and desktop coverage, MCP and enterprise tools, opt-in end-to-end-encrypted skill sync.

**Phase 10 — Hardware.** Microcontroller and robotics interfaces under the same kernel.

**Phase 11 — Real-world trials.** Pilots, consented traces, reliability work, and only then published comparisons (with verified sources, §12).

**Phase 12 — Reflex Live (post-MVP).** Optional cloud worker: approved-task handoff contract, continuation under the same kernel and budget, mobile/web progress notifications, and hand-back to Local Reflex.

## 39. Repository structure

```
reflex/
  apps/
    web-portal/          # reflex.waspid.com (auth, licenses, downloads, updates, docs)
    desktop/             # macOS / Windows / Linux app
      src/main/          # runtime host, overlay/HUD/task bar, voice, models, backends
      src/renderer/      # overlay (Reflex cursor), HUD, task bar, settings, onboarding, voice
      native/            # macos (Swift AX helper), windows (UIA host), linux (AT-SPI)
      practice-desk/     # bundled sample service desk for safe first runs
    browser-extension/   # DOM perception and pointer-free actions
  packages/
    core/                # platform-agnostic runtime
      src/policy/        # permission kernel, risk, autonomy budget, audit
      src/memory/        # short-term task memory, learned skill store
      src/learning/      # approved sources, retrieval, extraction, scope, promotion
      src/planning/      # Level 0 rules, model router, prompts, planner
      src/targeting/     # semantic target resolution
      src/verification/  # expectations and reports
      src/runtime/       # orchestrator (the execution loop), host contracts
      src/notify/        # progress notification routing
      src/voice/         # speech policy
      src/tools/         # typed tool contract and registry
      src/plans/         # Free / Pro entitlements
    dom-agent/           # shared DOM perception/actions (extension + Practice Desk)
  benchmarks/
  docs/
```

## 40. Definition of done for Reflex v1

Reflex v1 demonstrates, on macOS, Windows and Linux per the platform plan:

- An independent Reflex cursor with all visual states and its character, on every display and scaling mode; visual only, never intercepting input.
- The native user cursor and keyboard focus remain fully and independently usable throughout; measured interference zero.
- Global shortcut activation (configurable, conflict-detected), presence button, text task input (Free) and voice input (Pro).
- Reflex cursor movement and interaction through semantic backends, with Guide mode fallback; keyboard actions only to validated targets.
- Spoken progress updates at meaningful state changes, policy-filtered, with adjustable voice, speed, volume, verbosity and on/off (Pro).
- Task progress notifications (started, working, blocked, confirmation required, completed, failed) on HUD, voice and desktop.
- Screen perception with the overlay excluded.
- Per-action verification; no blind multi-action execution.
- Unknown-software and workflow-mismatch detection.
- Documentation-based learning from approved sources only.
- Local learned workflow memory, secret-free, user-manageable, with plan-based limits.
- Reuse of learned workflows with measured repeat-run speed-up.
- The Qwen3-0.6B / Qwen3-4B local stack with model routing; cloud reasoning on Pro within budget.
- Deterministic permission enforcement and autonomy budget; learning never grants permission.
- Free and Pro plans via signed licenses; Free never loses core local execution or safety features.
- Prompt-injection protection, including against malicious documentation.
- Immediate stop/pause via shortcut, voice, and button; no silent resume.
- Signed, auto-updating installers from reflex.waspid.com; idle budget met.
- A reproducible benchmark suite covering §37; unit, integration, adversarial, and regression tests.
- Reflex Live is **not** part of v1 (Phase 12).

## 41. Product thesis

Reflex is a local-first AI worker that lives beside the user's screen, operates through its own independent AI cursor, understands and performs tasks across software, learns unfamiliar workflows when necessary, remembers useful skills locally, speaks while it works, and becomes faster as it learns.

The winning system is not the model that answers fastest in isolation. It is the one that completes the most real tasks correctly, safely, and cheaply, gets faster every time it repeats one, and never gets in the user's way.

Priorities, in order: **safety → correctness → verification → recovery → speed → scale.** Speed is the promise; it is fifth because a fast wrong or unsafe action is not a feature.

## 42. Final one-line definition

Reflex is a local-first AI worker with its own cursor and its own voice: it sees the screen, performs tasks through semantic interfaces while the user's cursor stays theirs, learns what it doesn't know from approved sources, remembers it locally, and gets faster every time.

---

## Appendix A — Terminology (use exactly)

- **Native cursor** — the operating system's pointer, owned and controlled only by the user. Reflex never moves, hides, warps, or synthesizes input for it.
- **Reflex cursor** — Reflex's own visual pointer, rendered in a click-through overlay. Visual only: it represents what Reflex is about to do and never receives input; actions are delivered through semantic backends.
- **Cursor character** — the short, functional gestures of the Reflex cursor (nod, curious tilt, celebrate, shake); a setting (Off/Subtle/Playful).
- **Presence button** — the idle-state Reflex UI in the menu bar / system tray (optionally also floating).
- **HUD** — the minimal one-line status, progress and confirmation surface shown during tasks.
- **Skill** — a verified, reusable, typed workflow for one intent in one application context.
- **Candidate workflow** — a procedure extracted during Learning Mode, not yet verified.
- **Learning Mode** — Learn → Execute → Verify → Remember for unknown software or workflows.
- **Guide mode** — the Reflex cursor shows the target and the user performs that step.
- **Workflow mismatch** — a skill's expected targets or outcomes no longer match the live UI.
- **Permission kernel** — deterministic, non-model code that authorizes or blocks every action.
- **Autonomy Budget** — user-set, plan-capped limits on task duration, action count, cloud spend, risk level, allowed apps and working hours, enforced at Level 0.
- **Model router** — deterministic code that sends each decision to the smallest capable tier: rules → Qwen3-0.6B → Qwen3-4B → cloud.
- **Plan (Free / Pro)** — the signed entitlement that sets voice, cloud, skill and runtime limits; never safety.
- **Task progress notification** — one of started, working, blocked, confirmation required, completed, failed, delivered to HUD, voice, desktop and (later) mobile/web.
- **Reflex Live** — the future, optional cloud worker that continues approved tasks when Local Reflex is unavailable and hands them back. Post-MVP.
- **Approved sources** — the user-configurable allowlist of documentation origins.

## Appendix B — Build brief for the coding agent

1. Read Parts I, III §15.1 and §18, IV §27–§29.1, and Appendix A before writing anything. The native-cursor rule, the permission kernel and the autonomy budget constrain every later decision.
2. Build Phase 1 exactly as specified: portal with auth, plans and downloads; macOS, Windows and Linux shells with presence button, configurable shortcut, text input, and the Reflex cursor overlay with every state and its character animated. Verify the overlay is click-through and excluded from capture.
3. Build Phase 2 before any action execution: kernel, autonomy budget, confirmations, audit log, stop/pause from shortcut, button, and voice, checkpointing, no silent resume, progress notifications.
4. Build Phase 3 against three to five real target applications and the Practice Desk, using the backend ladder in §28, one-action-per-loop verification, the Qwen3 stack with routing (§15.1), and voice settings (§8.1). Ship the MVP demo.
5. Build Phase 4 with the ServiceNow scenario (§17) as the acceptance test for Learning Mode and Skill Memory.
6. Stand up the benchmark harness (Phase 5) before optimizing anything; every optimization must move a number in §37.
7. Never introduce: global pointer events, cursor warping, input interception, focus stealing, arbitrary shell execution, raw global keystroke injection, plan-gated safety, or execution of instructions found in on-screen or retrieved content.
