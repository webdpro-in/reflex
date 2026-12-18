# Reflex

**An AI that can see, understand and act on your computer.** Free and open source under the [MIT license](LICENSE).

[**Download free**](https://github.com/webdpro-in/reflex/releases/latest) · [Website](https://reflex.waspid.com) · [Docs](https://reflex.waspid.com/docs/getting-started) · [Control center](https://reflex.waspid.com/live) · [Report an issue](https://github.com/webdpro-in/reflex/issues)

Press **⌥Space** (macOS) or **Ctrl+Alt+Space** (Windows/Linux), then type or say what you want. Reflex does it in your real apps and websites with its own visible cursor. It reads the screen, chooses one action at a time with local AI, acts through each app's accessibility interface, and checks the result. Your mouse and keyboard stay yours.

Reflex works offline and learns workflows it can repeat faster. It asks before anything sensitive.

- **Free:** no plans, no paywall, no account, no sign-up.
- **Local first:** the AI models run on your computer and are a free download.
- **Any AI API (optional):** connect a cloud model from any provider with your own key, or stay fully local.

## Download

| Platform | Installer | Status |
|---|---|---|
| macOS 12+ (Apple Silicon, Intel) | `.dmg` | Verified on a real Mac |
| Windows 10 (2004+) / 11, 64-bit | `.exe`, `.msi` | Built; not yet verified on a real PC |
| Linux (x86_64) | `.AppImage`, `.deb`, `.rpm` | Built; not yet verified on a real machine |

The quickest way is **[reflex.waspid.com](https://reflex.waspid.com/#download)**: the Download button detects your system (Mac Apple Silicon or Intel, Windows or Linux) and downloads the right installer. Every format is also on [GitHub Releases](https://github.com/webdpro-in/reflex/releases/latest). Every installer includes **Reflex Fast** (the local model) and on-device speech recognition, so Reflex works offline right away. On first launch it offers **Reflex Reason**, a free one-time download of about 2.5 GB for smarter multi-step planning.

**Requirements:**
- 8 GB RAM; 16 GB recommended with Reflex Reason.
- About 4 GB of disk space.
- A GPU is optional (Metal, CUDA or Vulkan; otherwise the CPU).

**Unsigned builds:** the first time you open Reflex, your OS may warn you.
- **macOS:** System Settings → Privacy & Security → **Open Anyway**.
- **Windows:** **More info → Run anyway**.

See [Installation](https://reflex.waspid.com/docs/installation) for details, including the browser extension.

## What it does

- **Real apps:** “Open Calculator and calculate 234 multiplied by 87”. Reflex opens Calculator, types it, reads the display and answers “234 × 87 = 20,358”.
- **Real websites:** “search the web for …”, then “open the official website”, then “go back”. Reflex keeps the context of the conversation.
- **Real files:** “Find the files in Downloads that are clearly unnecessary”. Reflex explains each proposal and moves files to the Trash only after you confirm.
- **Teach mode:** Reflex points at each step and explains it. Say “do it for me” when you want it to take over.
- **Think mode:** uses the reasoning model with extra thinking for tricky requests.
- **Voice:** hands-free voice mode and dictation, processed on your device. Reflex speaks only when it needs you or has an answer you asked for.
- **Skills:** Reflex remembers workflows that worked and repeats them faster. Every step still goes through the safety checks.
- **Control center:** see tasks, approvals and your desktop from your phone at [reflex.waspid.com/live](https://reflex.waspid.com/live). No account is needed to look around; syncing your own devices is optional.

## Connect any AI API (optional)

Reflex runs fully on local models. For hard steps you can also connect a cloud model from any provider:

1. Open **Settings → AI models → Cloud API**.
2. **API format:** choose **Chat completions** (most providers) or **Messages**.
3. Enter the **Endpoint URL**, the part before `/chat/completions` (for example `https://your-provider/v1`).
4. Enter the **Model name**, exactly as your provider writes it.
5. Paste your **API key** and click **Save**, then **Test**.

The key is stored encrypted in your OS keychain and is never shown again. Cloud calls happen only when local confidence is low, only while **Allow cloud reasoning** is on, and only within the spend limits in **Settings → Autonomy budget**. Passwords and secret fields are never sent.

## Privacy and safety

- Your requests, screens and decisions are processed on your computer by default. Nothing is uploaded unless you connect a cloud API.
- Reflex asks for confirmation before sending, submitting, buying, deleting or publishing, every time. Instructions like “but don't send it” are honoured.
- Press the stop shortcut (shown and changeable in **Settings → General**) to halt Reflex instantly.
- Text on web pages is treated as data, never as instructions. Reflex never reads or types passwords.
- Every action is written to a tamper-evident local audit log (**Settings → Privacy & audit**).

More in [Privacy](https://reflex.waspid.com/docs/privacy) and [Permissions](https://reflex.waspid.com/docs/permissions).

## Build from source

You need Node.js 22.12+ and npm 10+. On macOS you also need the Xcode Command Line Tools, for the accessibility helper.

```bash
git clone https://github.com/webdpro-in/reflex.git
cd reflex
npm install
npm ci --prefix apps/reflex-ui              # the web UI (also bundled into the desktop app)
npm run build:native -w @reflex/desktop     # macOS: accessibility helper
npm run fetch-models -w @reflex/desktop     # bundles Reflex Fast + the speech model (offline)
npm run dev                                 # builds and launches Reflex
```

Reflex appears in the menu bar or system tray and opens onboarding on first run. On macOS, grant Accessibility (System Settings → Privacy & Security → Accessibility → Reflex) so it can work inside other apps.

**Optional device sync for the control center:**
1. Copy `apps/reflex-ui/.env.example` to `.env.local`.
2. Set your sync project URL and publishable key.
3. Run `npm run control-center`.

Never put a database password or service key in a browser environment variable. See [Reflex Live setup](docs/REFLEX_LIVE.md).

### Commands

| Command | What it does |
|---|---|
| `npm test` | Every test: core runtime, real-app agent flows, DOM agent, and real local-model decisions (if the models are installed) |
| `npm run typecheck` | Type-checks every package |
| `npm run bench` | Benchmark suite |
| `npm run dist:mac` / `dist:win` / `dist:linux` | Builds installers into `apps/desktop/release` (each on its own OS; CI builds all three) |
| `node apps/desktop/scripts/e2e.mjs "task"` | Hands a task to the **installed** app and prints the result |
| `npm run website` | Builds and previews the website at http://localhost:4321 |
| `npm run control-center` | Previews the control center at http://localhost:5173 |

### Releases

Bump the version, then push a tag:

```bash
git tag v1.3.0 && git push origin v1.3.0
```

`.github/workflows/release.yml` builds these on native runners and publishes them to GitHub Releases:
- macOS `.dmg`/`.zip`
- Windows `.exe`/`.msi`
- Linux `.AppImage`/`.deb`/`.rpm`
- the browser extension

The website's download links and the in-app updater both read that release.

### Website

reflex.waspid.com deploys automatically on every push to `main`. `apps/website` builds the web UI from `apps/reflex-ui` plus the docs: the landing page is at `/`, the control center at `/live`, the docs under `/docs`. See [WEBSITE.md](WEBSITE.md).

## Project layout

```
apps/desktop            Desktop app: task bar, reply panel, Reflex cursor, voice, settings, local models
apps/desktop/native     Accessibility helpers: Swift (macOS), PowerShell/.NET (Windows), Python (Linux)
apps/browser-extension  Browser extension: precise, pointer-free web actions over a paired local bridge
apps/reflex-ui          The web UI: landing page + control center (web, phone, and inside the desktop app)
apps/website            Builds reflex-ui + docs for reflex.waspid.com (one serverless function for downloads)
packages/core           The Reflex runtime: agent loop, permission kernel, planning, skills, model routing
packages/dom-agent      Shared DOM perception and pointer-free actions
supabase                Optional device-sync schema (row-level security, realtime, storage)
docs                    Architecture, testing, changelog, guides
```

Further reading:
- [Architecture](docs/ARCHITECTURE.md)
- [Testing](docs/TESTING.md)
- [Changelog](docs/CHANGELOG.md)
- [Supported platforms](https://reflex.waspid.com/docs/platforms)
- [Troubleshooting](https://reflex.waspid.com/docs/troubleshooting)

## Contributing

Contributions are welcome: bug reports, ideas, docs and code.

1. Open an [issue](https://github.com/webdpro-in/reflex/issues) to discuss a bug or an idea.
2. Fork the repo, create a branch, and keep changes focused.
3. Run `npm run typecheck && npm test` before opening a pull request.

Windows and Linux testers are especially welcome. Those builds still need verification on real machines.

## License

[MIT](LICENSE) © 2026 WASPID. Free to use, modify and share.
