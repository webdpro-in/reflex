# Getting started with Reflex

Reflex is a local-first AI worker. It lives in your menu bar (macOS) or system tray (Windows, Linux), works in your apps with its own cursor, and talks you through what matters (Pro). This guide gets you from install to your first learned skill in a few minutes.

## 1. Install

Download the installer for your system from **reflex.waspid.com/download**:

- **macOS** (12+, Apple Silicon or Intel): open the `.dmg` and drag Reflex to Applications.
- **Windows** (10 2004+ / 11, x64): run the installer. No admin rights needed.
- **Linux** (x64): use the `.AppImage` (make it executable) or install the `.deb`. For best results install `python3-gi`, `gir1.2-atspi-2.0` and `speech-dispatcher`.

Reflex has no Dock or taskbar icon — look for the Reflex cursor icon in the menu bar or tray.

## 2. Grant permissions (macOS)

Onboarding explains each permission and asks once:

| Permission | Why | Needed for |
|---|---|---|
| Accessibility | Read app interfaces and press buttons semantically — never by moving your pointer | Working in desktop apps |
| Microphone (optional) | Voice input, recognized on your Mac | Pro voice features |
| Screen Recording (optional) | Cloud vision on apps without accessibility data | Rare, Pro |

The Practice Desk needs none of them.

On Windows Reflex uses UI Automation; on Linux, AT-SPI. Neither needs a special permission prompt.

## 3. Choose how much Reflex may do

- **Let Reflex act (recommended):** it performs tasks with its own cursor. It asks the first time it works in a new app and confirms deleting, paying, sending or submitting every time.
- **Read-only:** Reflex points to each step (Guide mode) and you do the clicking.

Change this any time in **Settings → General**.

## 4. Install local AI (recommended)

In onboarding or **Settings → Local AI & cloud**, download:

- **Qwen3-0.6B** (~640 MB) — fast decisions: understanding requests, routing, yes/no.
- **Qwen3-4B** (~2.5 GB) — planning steps and reading documentation.

They run on your computer (Metal, CUDA, Vulkan or CPU) at no cost. Without them, Reflex still runs learned skills, direct commands ("click Save", "set Priority to High"), and procedure-style documentation. If you already use **Ollama**, switch the engine to Ollama and pull `qwen3:0.6b` and `qwen3:4b`.

## 5. Your first task — on the Practice Desk

1. Open the **Practice Desk** (onboarding, or tray menu → Open Practice Desk).
2. Press **⌥Space** (macOS) or **Ctrl+Alt+Space** (Windows/Linux). The task bar opens, already focused.
3. Type **Find all unresolved high-priority tickets** and press Enter.

Watch what happens:

- The Reflex cursor (purple, with eyes) appears. **Your own pointer doesn't move.**
- Reflex doesn't know this workflow, so it reads the Practice Desk help (the cursor looks curious), shows which instructions it ignored (the help page contains a planted "note to AI assistants" — Reflex never follows instructions from documents), then opens Incidents, sets the filters and applies them.
- It verifies the result and reports **"I found 7 unresolved high-priority tickets."**, then saves a skill.

Ask again: this time it uses the skill — no documentation, noticeably faster.

Now try **Create an incident for the printer on floor 3 is jammed**. Reflex fills in the form and stops before **Submit** to ask *"This will submit the new incident. Should I go ahead?"* It asks every time, however often it has done this before.

## 6. Everyday use

| You want to… | Do this |
|---|---|
| Give Reflex a task | Shortcut or click the presence button, then type (or speak, Pro) |
| Stop immediately | **Ctrl+Alt+Esc**, HUD ■, or say "Stop Reflex" (Pro) |
| Pause / resume | HUD ❚❚ / ▶, or type "pause" / "resume" in the task bar |
| Do a step yourself | Just click it — Reflex notices you took over and pauses |
| Learn a workflow yourself | Ask "show me how to …" — Reflex points, you click |
| See or manage skills | Settings → Skills (rename, disable, delete) |
| Limit what Reflex does alone | Settings → Autonomy budget (time, actions, cloud spend, risk, apps, hours) |
| Teach Reflex your docs | Settings → Permissions & sources → Approved documentation sources |

## 7. Working in the browser

Install the **Reflex extension** (Chrome/Edge), then pair it: in Reflex open **Settings → Browser extension → Show code** and enter the 6-digit code in the extension's popup. Reflex can then read pages precisely and act without the mouse.

## 8. Pro

Pro adds voice (speak tasks, spoken updates, selectable voices, wake phrase), longer autonomous runs, cloud reasoning within your spend budget, advanced learning, unlimited skills and per-step notifications. Upgrade at **reflex.waspid.com/pricing**, then in Reflex: **Settings → Plan & account → Link account** and confirm the code in your browser.

## Troubleshooting

- **The shortcut doesn't open the task bar:** another app may own it. Reflex picks the next free chord and tells you. Set your own in Settings → General.
- **"Reflex needs Accessibility permission":** System Settings → Privacy & Security → Accessibility → enable Reflex.
- **Linux: nothing happens in desktop apps:** install `python3-gi gir1.2-atspi-2.0` and log out/in so AT-SPI starts. On Wayland, Reflex points (Guide mode) more often.
- **No spoken updates:** voice is Pro; also check Settings → Voice. On Linux install `speech-dispatcher` or `espeak-ng`.
