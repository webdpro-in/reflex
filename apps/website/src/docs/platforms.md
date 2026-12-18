# Supported platforms

Reflex is one app for macOS, Windows and Linux. Each platform has its own way of letting software read and operate other apps, so the level of testing differs. This page is kept honest: “verified” means tested on a real machine for this release.

| | macOS | Windows | Linux |
|---|---|---|---|
| Installer | .dmg (Apple Silicon, Intel) | .exe, .msi | .AppImage, .deb, .rpm |
| Local AI (Reflex Fast / Reflex Reason) | Metal — verified on Apple Silicon | CUDA / Vulkan / CPU | CUDA / Vulkan / CPU |
| App control | Accessibility API — verified | UI Automation | AT-SPI |
| Browser automation | Extension or accessibility | Extension or UI Automation | Extension or AT-SPI |
| Voice in (on-device) | Verified | Supported | Supported |
| Voice out | macOS voices | Windows voices (SAPI) | speech-dispatcher / espeak-ng |
| Status for this release | **Verified on a real Mac** (Apple Silicon): Calculator, Chrome, TextEdit, Downloads, stop, skills, prompt-injection and password tests | Installer built; **not yet verified on a real Windows PC** | Installers built; **not yet verified on a real Linux machine** |

## Browsers

Chrome, Edge and Brave (with the Reflex extension, or through accessibility). Safari and Firefox work through accessibility.

## Requirements

- 8 GB RAM minimum; 16 GB recommended when using Reflex Reason.
- About 4 GB free disk space with both local models.
- A GPU is optional — Reflex uses Metal, CUDA or Vulkan when available and runs on the CPU otherwise.

## Known limits

- Apps that draw their own interface without accessibility information (some games, remote desktops, canvas-based apps) can't be operated directly; Reflex points at the target and asks you to click, and can use cloud vision  to read them.
- Linux Wayland sessions restrict some window information; X11 gives the best results.
