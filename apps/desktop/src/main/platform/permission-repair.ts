import { execFile } from "node:child_process";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";

interface Marker {
  build: string;
  trusted: boolean;
}

function readMarker(path: string): Marker | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Marker;
  } catch {
    return null;
  }
}

/** This exact installed build (a new install replaces the executable). */
function buildId(): string {
  try {
    return `${app.getVersion()}:${Math.round(statSync(process.execPath).mtimeMs)}`;
  } catch {
    return app.getVersion();
  }
}

/**
 * Unsigned (ad-hoc signed) builds get a new code identity with every install, and macOS keeps showing
 * the old Accessibility switch as "on" although it no longer applies to the new build. When Reflex was
 * allowed before and an update lost that, it clears only its own stale entry and asks again with the
 * system prompt, so the user just turns the switch on — no removing and re-adding. It never re-asks for
 * the same build (if the user turned Accessibility off, that choice stands).
 */
export async function repairAccessibilityAfterUpdate(opts: {
  userData: string;
  bundleId: string;
  trusted: () => Promise<boolean>;
  prompt: () => Promise<boolean>;
}): Promise<"trusted" | "reprompted" | "untrusted"> {
  const path = join(opts.userData, "accessibility-build.json");
  const build = buildId();
  const prev = readMarker(path);
  const save = (m: Marker) => {
    try {
      writeFileSync(path, JSON.stringify(m));
    } catch {
      // not critical
    }
  };
  if (await opts.trusted()) {
    save({ build, trusted: true });
    return "trusted";
  }
  if (!prev?.trusted || prev.build === build) return "untrusted";
  await new Promise<void>((resolve) => execFile("tccutil", ["reset", "Accessibility", opts.bundleId], { timeout: 5000 }, () => resolve()));
  save({ build, trusted: false });
  await opts.prompt();
  return "reprompted";
}

/** Remember that this build is allowed (checked whenever Reflex sees Accessibility working). */
export function rememberAccessibilityTrusted(userData: string): void {
  try {
    writeFileSync(join(userData, "accessibility-build.json"), JSON.stringify({ build: buildId(), trusted: true } satisfies Marker));
  } catch {
    // not critical
  }
}
