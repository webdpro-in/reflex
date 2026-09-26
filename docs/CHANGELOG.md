# Changelog

## 1.1.0 — September 2026

Reflex now works on your real computer out of the box — no sample app required.

### Agent
- Compound requests: “Open Chrome and search for Apple” opens the app, then plans the rest against what's actually on screen.
- Conversation context: follow-ups like “open the official website”, “go back”, “do the same thing again”, “delete them” resolve against earlier requests.
- New actions: typing keystrokes into one app (calculators, editors), browser back/forward/reload, opening a URL in a specific browser.
- Calculator tasks are verified on screen before Reflex answers; text written into documents is read back.
- File tasks: find clearly unnecessary files (unfinished downloads, old installers, byte-identical duplicates, empty files, extracted archives), explain each, and move to the Trash only after confirmation — verified on disk.
- Constraints: “…but don't send it” / “actually, don't submit it” stop Reflex right before that step.
- Teach mode (📖): Reflex points at and explains each step; “do it for me” performs it. Think mode: private reasoning budget on Qwen3-4B.
- Rewritten planner prompts for small local models (what the screen is, what each action means, few-shot examples); structural elements can't be clicked; the fast model is a last-resort planner when Qwen3-4B isn't installed.
- Clear, actionable errors: missing Accessibility permission, missing models, disconnected browser.

### App
- New command bar at the bottom-center of the display you're on: + menu, Ask anything, Think, dictation, voice mode (the same bar becomes a small pill + full-screen voice aura), ⚡ Fast / 📖 Teach.
- Replies in a resizable panel at the top right (drag its corner); expand it to see past chats and the whole conversation; New chat starts fresh. Cancel/Confirm confirmations; file reports with reasons.
- Faster: models stay loaded, the action guide is cached in the model's context between steps, shorter prompts, and no fixed waits on the hot path.
- Settings: live status (local model, browser agent, accessibility, voice), task-bar defaults, confirmation policy, search engine; Diagnostics with **Run Local AI Test** (real inference through the production pipeline).
- Voice, unlimited skills and long tasks are now free; Pro is the optional cloud tier.
- Offline after install: Qwen3-0.6B and Whisper base.en ship inside the installers; Qwen3-4B downloads once or can be imported.
- Security: Electron fuses disable run-as-Node, NODE_OPTIONS and inspector flags (Reflex holds Accessibility/Microphone permissions); ad-hoc signed macOS builds verify cleanly.
- Prompt-injection defense in depth: instructions aimed at AI assistants are removed from page text and reported; “summarize/read this page” never acts; questions never turn into clicks without asking; buttons next to a password field and account-verification buttons always need confirmation.
- The Practice Desk is now an optional sandbox; nothing in the agent depends on it.

### Distribution
- Installers: macOS .dmg/.zip (Apple Silicon and Intel), Windows .exe and .msi, Linux .AppImage, .deb and .rpm, built on native CI runners and published to GitHub Releases; auto-update from the same releases.
- New website for reflex.waspid.com (Vercel) with live downloads, a “Try Reflex” preview running the real parser, and documentation.

## 1.0.0 — September 2026

First release of Reflex for macOS, Windows and Linux.

### Reflex
- Independent Reflex cursor in a click-through, capture-excluded overlay on every display, with all 12 states and a subtle character (Off / Subtle / Playful).
- Task bar activation (⌥Space / Ctrl+Alt+Space) with conflict detection, presence button in the menu bar / tray, optional floating button.
- Execution loop with per-action permission checks, target re-verification and verification; no blind multi-action execution.
- Learning Mode from approved documentation, with prompt-injection defenses; verified workflows saved as local, secret-free skills; faster repeat runs.
- Local AI: Qwen3-0.6B and Qwen3-4B (embedded llama.cpp with Metal/CUDA/Vulkan/CPU, or Ollama) with smallest-capable-model routing; cloud reasoning on Pro.
- Autonomy Budget: task duration, action count, cloud spend, risk ceiling, allowed apps, working hours.
- Progress notifications: started, working, blocked, confirmation required, completed, failed (HUD, voice, desktop).
- Voice (Pro): on-device speech recognition, spoken updates with selectable voice, speed, volume and verbosity; "Stop Reflex"; optional wake phrase.
- Guide mode, including "show me how to …".
- Stop/pause from shortcut, HUD, tray and voice; checkpointed; never resumes silently.
- Tamper-evident audit log with in-app verification; in-app benchmarks.
- Practice Desk: a bundled sample service desk to try everything safely.
- Browser extension for Chrome/Edge (paired, loopback-only).

### Portal
- Accounts, Free/Pro plans, device linking with signed licenses, downloads, update feed, docs, changelog, Reflex Live waitlist.
