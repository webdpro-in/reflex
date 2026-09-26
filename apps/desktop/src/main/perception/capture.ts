import { desktopCapturer, screen, systemPreferences } from "electron";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Rect, UIElement } from "@reflex/core";
import type { AccessibilityAdapter } from "../platform/accessibility.js";
import { PLATFORM } from "../env.js";

export function screenCaptureAllowed(): boolean {
  return PLATFORM !== "macos" || systemPreferences.getMediaAccessStatus("screen") === "granted";
}

/**
 * Perception layer 2 (§19): capture one window's region. Reflex's overlay windows are
 * content-protected, so the Reflex cursor is excluded from the image.
 */
export async function captureRegion(bounds: Rect): Promise<Buffer | null> {
  if (!screenCaptureAllowed()) return null;
  const display = screen.getDisplayMatching({ x: Math.round(bounds.x), y: Math.round(bounds.y), width: Math.round(bounds.w), height: Math.round(bounds.h) });
  const scale = display.scaleFactor || 1;
  const sources = await desktopCapturer.getSources({
    types: ["screen"],
    thumbnailSize: { width: Math.round(display.size.width * scale), height: Math.round(display.size.height * scale) },
  });
  const src = sources.find((s) => s.display_id === String(display.id)) ?? sources[0];
  if (!src || src.thumbnail.isEmpty()) return null;
  const img = src.thumbnail;
  const size = img.getSize();
  const kx = size.width / display.bounds.width;
  const ky = size.height / display.bounds.height;
  const x = Math.max(0, Math.round((bounds.x - display.bounds.x) * kx));
  const y = Math.max(0, Math.round((bounds.y - display.bounds.y) * ky));
  const w = Math.min(size.width - x, Math.round(bounds.w * kx));
  const h = Math.min(size.height - y, Math.round(bounds.h * ky));
  if (w < 20 || h < 20) return null;
  return img.crop({ x, y, width: w, height: h }).toPNG();
}

/**
 * Perception layer 3 (§19): on-device OCR of a window capture (Vision on macOS).
 * OCR elements have no semantic handle, so actions on them become Guide-mode steps.
 */
export async function ocrElements(ax: AccessibilityAdapter, png: Buffer, window: Rect): Promise<UIElement[]> {
  if (PLATFORM !== "macos") return [];
  const dir = mkdtempSync(join(tmpdir(), "reflex-ocr-"));
  const file = join(dir, "window.png");
  try {
    writeFileSync(file, png, { mode: 0o600 });
    const lines = await ax.ocr(file);
    return lines
      .filter((l) => l.text.trim().length > 0)
      .slice(0, 200)
      .map((l, i) => ({
        ref: `ocr:${i}`,
        role: "text" as const,
        label: l.text.trim().slice(0, 160),
        states: { enabled: true, visible: true },
        bounds: { x: window.x + l.box.x * window.w, y: window.y + l.box.y * window.h, w: l.box.w * window.w, h: l.box.h * window.h },
        capabilities: [],
        path: `ocr/text[${i}]`,
        depth: 1,
      }));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
