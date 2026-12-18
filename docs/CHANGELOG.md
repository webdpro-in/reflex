# Changelog

## 1.3.2 — December 2026

- **macOS installers build again.** The release now runs on the macOS 15 build machine; the macOS 14 image is no longer offered.
- The browser extension is attached to the release even if one platform's build fails.

## 1.3.1 — December 2026

- **One-click download for your computer.** The website detects macOS (Apple Silicon or Intel), Windows or Linux and downloads the matching installer. A new Download section lists every format: `.dmg`, `.exe`, `.msi`, `.AppImage`, `.deb` and `.rpm`, with sizes.
- **Windows installers build again.** The build scripts no longer spawn `npm.cmd` directly, which current Node refuses on Windows.
- **Downloads never break mid-release.** While a platform is still building, the website offers that platform's previous version.

## 1.3.0 — December 2026

Reflex is now free and open source.

### Free for everyone
- **Open source under the MIT license.** The code is at https://github.com/webdpro-in/reflex.
- **Everything is free.** No plans, no paywalls and no account. Licenses and account linking are gone.
- **Local models are a free download.** Reflex Fast ships with the app; Reflex Reason is a free one-time download.

### Any AI API
- **Cloud API works with any provider (optional).** Settings → AI models → Cloud API: enter an endpoint URL, a model name and your own key. Reflex supports the common chat-completions format and the Messages format. Keys of any format are stored encrypted in your OS keychain.

### New design
- **Settings:** a quiet glass look with an icon sidebar, section cards, status pills, a light/dark switch and a version card. In narrow windows the sidebar becomes a drawer.
- **New "Open source" page** replaces Plan & account, with links to the source, issues and downloads.
- **The task bar and the reply panel are white** instead of dark.
- **Reflex's own names in the app:** the local models are called Reflex Fast and Reflex Reason, and the app no longer names other products.

### Website and control center
- **One web UI.** reflex.waspid.com serves the landing page at / and the control center at /live; the old duplicate landing page is removed.
- **No sign-up:** the control center opens straight away on sample data. Syncing your own devices is optional.
- **Light glass look on the control center**, with larger text and a menu drawer on phones.
- **Lighter desktop installer:** it now ships only the control center, not the website's videos.

## 1.2.1 — September 2026

Fixes found in a real voice session.

- A question Reflex asks can no longer keep it busy forever: with no answer for 3 minutes the task pauses (say “resume” to continue), and a new request replaces a pending confirmation instead of being refused.
- Answering a question with a new request (“open Notes and type hi”) now does that request — instantly, through the fast rules — instead of treating it as a detail for the old task.
- Spoken or typed replies go straight to an open question (voice mode included).
- The AI planner can no longer type the same text twice, and “type” aimed at a button goes to the focused text field.
- Site names are written properly in replies (“YouTube”, “GitHub”).

## 1.2.0 — September 2026

Faster, quieter and more forgiving — fixes from real use on a Mac.

### Speed
- Common requests run without any AI model, in milliseconds after the app opens: “open Notes and type hi”, “type …”, “search YouTube for …”, web searches, calculations, going back, opening apps and sites.
- Reflex no longer waits for an app to come to the front (macOS can delay that for seconds while you use another app). It types through Accessibility straight into the text field, and presses buttons and menu items directly — all of which work with the app in the background. Measured on an M-series Mac: Calculator 234×87 in 0.36 s, TextEdit File › New in 0.43 s, text insertion in 35 ms.
- Local model steps are about twice as fast: short, grammar-capped answers, fewer elements in the prompt, and Think mode reasons only before the first step and after a setback (Qwen3-4B ≈ 1.5 s per step, down from ≈ 5 s).
- Plain “open Notes” is instant (no model); learned skills never slow down requests the rules already handle.

### Voice — speaks only when needed
- No more narration: Reflex no longer says “I'll take care of that”, “Done”, “Opened Notes and typed hi”, “Stopped” or “I'll remember how to do this”. The cursor and the reply panel show progress.
- It speaks questions, confirmations, problems (first sentence only) and answers you asked for (“what is this page?”, “what time is it?”, file findings).
- Voice mode no longer hears itself: Reflex's own speech picked up by the microphone, and recognizer noise from silence (“you”, “Thanks for watching!”), are ignored instead of becoming new requests.

### Understanding
- Natural phrasing: “Hey Reflex, can you please open chrome and serch for …” — wake words, politeness and common typos are handled.
- Small talk (“hi, how are you”, “thanks”, “who are you”, “what can you do”, the time and date) is answered instantly without touching the screen.
- “What is this?”, “what's on my screen?”, “can you understand what it is?” read the screen and answer instead of asking a question back.
- “Open Notes and type hi” writes into a new note — never into a note you already have. “Move the cursor to the top left corner” moves Reflex's own cursor.
- Naming the app in your request (“open Notes and …”) counts as permission to work in it for that task; sensitive steps are still confirmed and apps you blocked stay blocked.

### Voice controls
- Change Reflex's voice anytime in Settings → Voice (voice, speed, volume — applied immediately), or just ask: “speak faster”, “talk slower”, “louder”, “quieter”, “mute your voice”, “turn your voice back on”, “change your voice” (opens Voice settings). Only voice preferences can be changed this way; permissions change only in Settings.

### Website
- New reflex.waspid.com design: an open-sky hero drawn entirely in CSS/SVG (clouds, hill, grass, flowers), a live illustration of Reflex creating a note, and new sections — What is WASPID Reflex, measured speed, voice, FAQ. Downloads fall back to GitHub directly if the site's API is unavailable. [WEBSITE.md](../WEBSITE.md) explains which folder is the live site.

### Reliability
- An app that answers Accessibility slowly (e.g. Notes with hundreds of notes) can no longer freeze Reflex: every query is time-limited, screens are read within a time budget (long lists: the visible rows only), and a stuck helper restarts itself. “open Notes” went from a 12-second failure to 0.4 s.

### Fixes
- Learned skills no longer remember a text field by its contents (which never matched again); existing skills are repaired when loaded. Stray transcriptions are never saved as skills.
- Pressing text or an icon inside a button or link presses the control.
- Clear message when there's no focused field to type into (instead of “couldn't find “target””).
- macOS: after an update of an unsigned build, Reflex clears its own stale Accessibility entry and asks again — you only turn the switch on.
- Release pipeline: unsigned macOS builds no longer fail on empty signing secrets; the Linux smoke test runs without FUSE.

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
