# WASPID Reflex

**An AI that can see, understand and act on your computer.**

Press **⌥Space** (macOS) or **Ctrl+Alt+Space** (Windows/Linux), type or say what you want, and Reflex does it in your real apps and websites with its own visible cursor — observing the screen, choosing one action at a time with local AI, acting through each app's accessibility interface, and verifying the result. Your mouse and keyboard stay yours. It works offline, learns workflows it can repeat faster, and asks before anything sensitive.

| | |
|---|---|
| Desktop app | macOS, Windows, Linux (`apps/desktop`) |
| Browser extension | Chrome / Edge / Brave — precise, pointer-free web actions (`apps/browser-extension`) |
| Website | reflex.waspid.com — landing page, live downloads, docs; deploys to Vercel (`apps/website`) |
| Account portal | Accounts and Pro licenses (Node + SQLite) (`apps/web-portal`) |
| Control center | Responsive React PWA and the desktop dashboard (`apps/reflex-ui`) |
| Reflex Live data | Supabase Auth, Postgres, Realtime, Storage, and RLS (`supabase`) |
| Runtime | Agent loop, permission kernel, conversation context, file tasks, skills, model routing (`packages/core`) |
| Local AI | Qwen3-0.6B (bundled) + Qwen3-4B via llama.cpp (Metal / CUDA / Vulkan / CPU), or Ollama |

## What it does

- **Real apps:** “Open Calculator and calculate 234 multiplied by 87” → opens Calculator, types it, reads the display, answers “234 × 87 = 20,358”.
- **Real websites:** “Open Chrome and search for Apple”, then “open the official website”, “go back” — with conversation context.
- **Real files:** “Find the files in Downloads that are clearly unnecessary” → explains each proposal; moves to the Trash only after you confirm.
- **Teach mode (📖):** points at each step and explains it; “do it for me” when you want.
- **Think mode:** the reasoning model with a private thinking budget for tricky requests.
- **Voice:** hands-free voice mode and dictation, on-device. Reflex speaks only when it needs you or has an answer you asked for — never a running commentary.
- **Safety:** confirmations for send/submit/buy/delete/publish every time; “but don't send it” is honoured; stop instantly; web pages are data, never instructions; passwords never handled.

## Quick start (development)

Requirements: Node.js 22.12+, npm 10+. On macOS, Xcode Command Line Tools (for the Swift accessibility helper).

```bash
npm install
npm run build:native -w @reflex/desktop   # macOS: accessibility helper
npm run fetch-models -w @reflex/desktop   # bundled Qwen3-0.6B + Whisper (offline)
npm run dev                               # builds and launches Reflex
```

For Reflex Live, copy `apps/reflex-ui/.env.example` to `.env.local`, set the Supabase URL and publishable key, then run `npm run control-center`. Never put a database password or service-role key in a browser environment variable. See [Reflex Live setup](docs/REFLEX_LIVE.md).

Reflex appears in the menu bar / system tray and opens onboarding on first run. Grant Accessibility on macOS (System Settings → Privacy & Security → Accessibility → Reflex) so it can work inside other apps.

## Commands

| Command | What it does |
|---|---|
| `npm test` | All tests: core runtime, real-app agent flows, DOM agent, portal, and real Qwen3 decisions + full agent loop (if the models are installed) |
| `npm run typecheck` | Type-checks every package |
| `npm run bench` | Benchmark suite |
| `npm run dist:mac` / `dist:win` / `dist:linux` | Installers into `apps/desktop/release` (each on its own OS; CI builds all) |
| `node apps/desktop/scripts/e2e.mjs "task"` | Acceptance test against the **installed** app: hands it a task and prints the result |
| `npm run website` | Builds and previews the website at http://localhost:4321 |
| `npm run control-center` | Previews the responsive Reflex Live PWA at http://localhost:5173 |

## Releases and downloads

Push a tag (`git tag v1.2.0 && git push --tags`). `.github/workflows/release.yml` builds the macOS (.dmg/.zip, Apple Silicon + Intel), Windows (.exe, .msi) and Linux (.AppImage, .deb, .rpm) installers on native runners and publishes them to GitHub Releases. The website's download section and the in-app updater read that release. See [WEBSITE.md](WEBSITE.md) — which folder is the live website (`apps/website`) and how to put it on Vercel at reflex.waspid.com.

## Free and Pro

Everything local is free and unrestricted: computer and browser control, local AI (offline), voice, unlimited skills, Teach and Think modes. **Pro** adds optional cloud reasoning with your own Anthropic API key within spend limits you set. Stop, confirmations, the permission kernel and the audit log are never plan-gated.

## Repository layout

```
apps/desktop            Electron app: task bar, HUD, cursor overlay, voice, models, platform backends
apps/desktop/native     Swift (macOS AX), PowerShell/.NET (Windows UIA), Python (Linux AT-SPI) helpers
apps/browser-extension  MV3 extension (DOM agent + paired loopback bridge)
apps/website            reflex.waspid.com (static + one serverless function; Vercel)
apps/web-portal         Account/licensing portal (Node + SQLite)
apps/reflex-ui          Shared desktop control center + mobile PWA
supabase                Reflex Live schema, RLS, Realtime and Storage migration
packages/core           The Reflex runtime (platform-agnostic, fully tested)
packages/dom-agent      Shared DOM perception and pointer-free actions
docs                    Guides, architecture, changelog, spec
```

## License

Proprietary — © 2026 WASPID. All rights reserved.
