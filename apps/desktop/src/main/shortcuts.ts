import { globalShortcut } from "electron";
import { fallbackActivateShortcuts } from "@reflex/core";
import { PLATFORM } from "./env.js";

export interface ShortcutState {
  activate: string | null;
  stop: string | null;
  conflicts: string[];
}

/**
 * Global shortcuts (§5, §9) with conflict detection: if the chosen chord is already
 * taken by another app, the next free fallback is used and the user is told.
 */
export class Shortcuts {
  state: ShortcutState = { activate: null, stop: null, conflicts: [] };

  constructor(private readonly handlers: { activate: () => void; stop: () => void }) {}

  static isFree(accelerator: string): boolean {
    try {
      if (globalShortcut.isRegistered(accelerator)) return false;
      const ok = globalShortcut.register(accelerator, () => undefined);
      if (ok) globalShortcut.unregister(accelerator);
      return ok;
    } catch {
      return false;
    }
  }

  apply(preferred: { activate: string; stop: string }): ShortcutState {
    globalShortcut.unregisterAll();
    const conflicts: string[] = [];
    const tryRegister = (acc: string, fn: () => void): boolean => {
      try {
        return globalShortcut.register(acc, fn);
      } catch {
        return false;
      }
    };
    let activate: string | null = null;
    for (const acc of [preferred.activate, ...fallbackActivateShortcuts(PLATFORM).filter((a) => a !== preferred.activate)]) {
      if (tryRegister(acc, this.handlers.activate)) {
        activate = acc;
        break;
      }
      conflicts.push(acc);
    }
    // The stop shortcut is Level 0: deterministic and always first.
    let stop: string | null = null;
    for (const acc of [preferred.stop, "Control+Alt+Escape", "Control+Shift+Escape", "Alt+Shift+Escape"]) {
      if (acc === activate) continue;
      if (tryRegister(acc, this.handlers.stop)) {
        stop = acc;
        break;
      }
      if (!conflicts.includes(acc)) conflicts.push(acc);
    }
    this.state = { activate, stop, conflicts };
    return this.state;
  }

  dispose(): void {
    globalShortcut.unregisterAll();
  }
}

/** Human-readable shortcut label for menus and onboarding. */
export function prettyShortcut(acc: string | null): string {
  if (!acc) return "not set";
  if (PLATFORM !== "macos") return acc.replace(/\+/g, " + ");
  return acc
    .replace(/CommandOrControl|Command|Cmd/g, "⌘")
    .replace(/Control|Ctrl/g, "⌃")
    .replace(/Alt|Option/g, "⌥")
    .replace(/Shift/g, "⇧")
    .replace(/Escape/g, "⎋")
    .replace(/Space/g, "Space")
    .replace(/\+/g, "");
}
