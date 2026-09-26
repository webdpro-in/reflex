import { shell } from "electron";
import { execFile, spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { labelSimilarity } from "@reflex/core";
import { PLATFORM } from "../env.js";

/**
 * Typed launcher for `open` (§27): applications by name and web addresses.
 * No shell is ever invoked with user text; arguments are passed as argv.
 */

function execFileP(cmd: string, args: string[], timeout = 15000): Promise<{ stdout: string }> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve({ stdout: String(stdout) })));
  });
}

function walkFiles(dir: string, ext: string, depth = 3, out: string[] = []): string[] {
  if (depth < 0 || !existsSync(dir)) return out;
  let entries: string[] = [];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const p = join(dir, name);
    try {
      const st = statSync(p);
      if (name.toLowerCase().endsWith(ext)) out.push(p);
      else if (st.isDirectory()) walkFiles(p, ext, depth - 1, out);
    } catch {
      // ignore
    }
  }
  return out;
}

/** Everyday names → the app that provides them on each platform (first installed one wins). */
const GENERIC: Record<string, Record<"macos" | "windows" | "linux", string[]>> = {
  "text editor": { macos: ["TextEdit"], windows: ["Notepad"], linux: ["Text Editor", "gedit", "Kate", "Mousepad", "xed"] },
  "file manager": { macos: ["Finder"], windows: ["File Explorer"], linux: ["Files", "Dolphin", "Thunar", "Nemo"] },
  settings: { macos: ["System Settings", "System Preferences"], windows: ["Settings"], linux: ["Settings", "System Settings"] },
  calculator: { macos: ["Calculator"], windows: ["Calculator"], linux: ["Calculator", "gnome-calculator", "KCalc"] },
  terminal: { macos: ["Terminal"], windows: ["Windows Terminal", "Command Prompt"], linux: ["Terminal", "Konsole", "xterm"] },
};

const ALIASES: Record<string, string> = {
  chrome: "Google Chrome",
  "google chrome": "Google Chrome",
  edge: "Microsoft Edge",
  firefox: "Firefox",
  "vs code": "Visual Studio Code",
  vscode: "Visual Studio Code",
  code: "Visual Studio Code",
  word: "Microsoft Word",
  excel: "Microsoft Excel",
  powerpoint: "Microsoft PowerPoint",
  outlook: "Microsoft Outlook",
  teams: "Microsoft Teams",
  notes: "Notes",
  mail: "Mail",
  music: "Music",
  photos: "Photos",
  messages: "Messages",
  calendar: "Calendar",
  "app store": "App Store",
  explorer: "File Explorer",
  "file explorer": "File Explorer",
  notepad: "Notepad",
  paint: "Paint",
  calc: "Calculator",
};

const WIN_BUILTIN: Record<string, string[]> = {
  calculator: ["calc.exe"],
  notepad: ["notepad.exe"],
  paint: ["mspaint.exe"],
  "file explorer": ["explorer.exe"],
  "command prompt": ["cmd.exe"],
  settings: ["explorer.exe", "ms-settings:"],
};

let macAppCache: { at: number; apps: { name: string; path: string }[] } | null = null;

/** Installed macOS apps (name → bundle path), cached for a minute. */
export function macApps(): { name: string; path: string }[] {
  if (macAppCache && Date.now() - macAppCache.at < 60_000) return macAppCache.apps;
  const roots = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", join(homedir(), "Applications"), "/System/Library/CoreServices"];
  const apps: { name: string; path: string }[] = [];
  for (const root of roots) {
    let entries: string[] = [];
    try {
      entries = readdirSync(root);
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.endsWith(".app")) apps.push({ name: e.slice(0, -4), path: join(root, e) });
      else if (!e.includes(".") && root === "/Applications") {
        // One level of folders ("Microsoft Office", "Adobe …")
        try {
          for (const inner of readdirSync(join(root, e))) if (inner.endsWith(".app")) apps.push({ name: inner.slice(0, -4), path: join(root, e, inner) });
        } catch {
          // ignore
        }
      }
    }
  }
  macAppCache = { at: Date.now(), apps };
  return apps;
}

/** Best installed macOS app for a spoken name ("chrome" → Google Chrome), or null. */
export function findMacApp(name: string): { name: string; path: string } | null {
  const apps = macApps();
  const want = (ALIASES[name.toLowerCase()] ?? name).toLowerCase();
  const exact = apps.find((a) => a.name.toLowerCase() === want);
  if (exact) return exact;
  const prefix = apps.find((a) => a.name.toLowerCase().startsWith(want) || a.name.toLowerCase().endsWith(" " + want));
  if (prefix) return prefix;
  let best: { a: { name: string; path: string }; s: number } | null = null;
  for (const a of apps) {
    const s = labelSimilarity(want, a.name);
    if (!best || s > best.s) best = { a, s };
  }
  return best && best.s >= 0.82 ? best.a : null;
}

/** Candidates for an app name on this platform, most specific first. */
function candidates(name: string): string[] {
  const key = name.trim().toLowerCase();
  const generic = GENERIC[key]?.[PLATFORM];
  if (generic) return generic;
  return [ALIASES[key] ?? name.trim()];
}

export async function launchApp(name: string): Promise<{ ok: boolean; detail: string; appName?: string }> {
  const clean = name.trim().replace(/[^\p{L}\p{N} ._+&()-]/gu, "");
  if (!clean) return { ok: false, detail: "no application name" };
  try {
    if (PLATFORM === "macos") {
      if (clean.toLowerCase() === "browser") {
        // The default browser: opening its home page brings it forward.
        await shell.openExternal("https://www.google.com/");
        return { ok: true, detail: "opened your default browser" };
      }
      for (const c of candidates(clean)) {
        const app = findMacApp(c);
        if (!app) continue;
        await execFileP("open", ["-a", app.path]);
        return { ok: true, detail: `opened ${app.name}`, appName: app.name };
      }
      return { ok: false, detail: `I couldn't find an app called “${clean}” on this Mac` };
    }
    if (PLATFORM === "windows") {
      for (const c of candidates(clean)) {
        const builtin = WIN_BUILTIN[c.toLowerCase()];
        if (builtin) {
          if (builtin[1]?.includes(":")) await shell.openExternal(builtin[1]);
          else spawn(builtin[0], [], { detached: true, stdio: "ignore", windowsHide: false }).unref();
          return { ok: true, detail: `opened ${c}`, appName: c };
        }
        const roots = [join(process.env.ProgramData ?? "C:\\ProgramData", "Microsoft\\Windows\\Start Menu\\Programs"), join(process.env.APPDATA ?? "", "Microsoft\\Windows\\Start Menu\\Programs")];
        const lnks = roots.flatMap((r) => walkFiles(r, ".lnk"));
        const want = c.toLowerCase();
        const hit = lnks.find((l) => l.toLowerCase().endsWith(`\\${want}.lnk`)) ?? lnks.find((l) => l.toLowerCase().split("\\").pop()!.startsWith(want));
        if (!hit) continue;
        const err = await shell.openPath(hit);
        if (!err) return { ok: true, detail: `opened ${c}`, appName: c };
      }
      if (clean.toLowerCase() === "browser") {
        await shell.openExternal("https://www.google.com/");
        return { ok: true, detail: "opened your default browser" };
      }
      return { ok: false, detail: `I couldn't find an app called “${clean}”` };
    }
    // Linux: find a .desktop entry by Name= and launch it through gtk-launch (no shell).
    if (clean.toLowerCase() === "browser") {
      await shell.openExternal("https://www.google.com/");
      return { ok: true, detail: "opened your default browser" };
    }
    const dirs = ["/usr/share/applications", "/usr/local/share/applications", join(homedir(), ".local/share/applications"), "/var/lib/flatpak/exports/share/applications", "/var/lib/snapd/desktop/applications"];
    for (const c of candidates(clean)) {
      const want = c.toLowerCase();
      for (const d of dirs) {
        for (const f of walkFiles(d, ".desktop", 1)) {
          let body = "";
          try {
            body = readFileSync(f, "utf8");
          } catch {
            continue;
          }
          const n = body.match(/^Name=(.+)$/m)?.[1]?.trim().toLowerCase();
          const id = f.split("/").pop()!.replace(/\.desktop$/, "");
          if (n === want || id.toLowerCase() === want || (n && n.startsWith(want))) {
            spawn("gtk-launch", [id], { detached: true, stdio: "ignore" }).unref();
            return { ok: true, detail: `opened ${c}`, appName: body.match(/^Name=(.+)$/m)?.[1]?.trim() ?? c };
          }
        }
      }
    }
    return { ok: false, detail: `I couldn't find an app called “${clean}”` };
  } catch (err) {
    return { ok: false, detail: `couldn't open ${clean}: ${(err as Error).message}` };
  }
}

function checkUrl(url: string): URL | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
  } catch {
    return null;
  }
}

/** Open a web address in the default browser, or in a specific browser app when given. */
export async function openUrl(url: string, browser?: string): Promise<{ ok: boolean; detail: string }> {
  const u = checkUrl(url);
  if (!u) return { ok: false, detail: "only web addresses can be opened" };
  if (browser && PLATFORM === "macos") {
    const app = findMacApp(browser);
    if (app) {
      await execFileP("open", ["-a", app.path, u.toString()]);
      return { ok: true, detail: `opened ${u.hostname} in ${app.name}` };
    }
  }
  if (browser && PLATFORM === "linux") {
    const bin = /chrome/i.test(browser) ? "google-chrome" : /chromium/i.test(browser) ? "chromium" : /firefox/i.test(browser) ? "firefox" : /edge/i.test(browser) ? "microsoft-edge" : "";
    if (bin) {
      const ok = await new Promise<boolean>((resolve) => {
        const p = spawn(bin, [u.toString()], { detached: true, stdio: "ignore" });
        p.on("error", () => resolve(false));
        p.on("spawn", () => {
          p.unref();
          resolve(true);
        });
      });
      if (ok) return { ok: true, detail: `opened ${u.hostname} in ${browser}` };
    }
  }
  await shell.openExternal(u.toString());
  return { ok: true, detail: `opened ${u.hostname}` };
}
