import { app } from "electron";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Platform } from "@reflex/core";

const here = dirname(fileURLToPath(import.meta.url));

export const PLATFORM: Platform = process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux";

/** dist/ root of the built app (dist/main/index.js lives in dist/main). */
export const DIST_DIR = join(here, "..");

export function rendererPath(name: string, file = "index.html"): string {
  return join(DIST_DIR, "renderer", name, file);
}

export function preloadPath(): string {
  return join(DIST_DIR, "preload", "preload.cjs");
}

/** Bundled native helpers. Unpacked from asar in packaged builds. */
export function nativePath(...parts: string[]): string {
  const base = app.isPackaged ? join(process.resourcesPath, "native") : join(DIST_DIR, "..", "native");
  return join(base, ...parts);
}

/** Models shipped inside the installer (Qwen3-0.6B and the speech model), or null when none. */
export function bundledModelsDir(): string | null {
  const dir = app.isPackaged ? join(process.resourcesPath, "models") : join(DIST_DIR, "..", "resources", "models");
  return existsSync(dir) ? dir : null;
}

export function resourcePath(...parts: string[]): string {
  return join(DIST_DIR, "resources", ...parts);
}

export interface Paths {
  data: string;
  models: string;
  logs: string;
  settings: string;
  skills: string;
  checkpoints: string;
  audit: string;
  spend: string;
  secrets: string;
  metrics: string;
  benchmarks: string;
  cache: string;
}

export function paths(): Paths {
  const data = app.getPath("userData");
  const p: Paths = {
    data,
    models: join(data, "models"),
    logs: join(data, "logs"),
    settings: join(data, "settings.json"),
    skills: join(data, "skills.json"),
    checkpoints: join(data, "checkpoints.json"),
    audit: join(data, "logs", "audit.jsonl"),
    spend: join(data, "cloud-spend.json"),
    secrets: join(data, "secrets.bin"),
    metrics: join(data, "logs", "tasks.jsonl"),
    benchmarks: join(data, "benchmarks"),
    cache: join(data, "cache"),
  };
  for (const d of [p.models, p.logs, p.benchmarks, p.cache]) if (!existsSync(d)) mkdirSync(d, { recursive: true });
  return p;
}

export const IS_DEV = !app.isPackaged;
export const SELFTEST = process.argv.includes("--selftest");
export const DEMO_MODE = process.argv.includes("--demo") || SELFTEST || process.argv.includes("--ui-shots");
export const APP_ID = "com.waspid.reflex";
