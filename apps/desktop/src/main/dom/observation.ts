import { createHash } from "node:crypto";
import type { DomSnapshot } from "@reflex/dom-agent";
import type { AppContext, BackendKind, ElementCapability, Rect, ScreenObservation, UIElement } from "@reflex/core";

/** Map viewport CSS pixels to global DIP screen coordinates. */
export interface ViewportMapping {
  originX: number;
  originY: number;
  zoom: number;
}

export function mapRect(r: { x: number; y: number; w: number; h: number }, m: ViewportMapping): Rect {
  return { x: m.originX + r.x * m.zoom, y: m.originY + r.y * m.zoom, w: r.w * m.zoom, h: r.h * m.zoom };
}

let obsCounter = 0;

export function domToObservation(
  snap: DomSnapshot,
  mapping: ViewportMapping,
  surfaceId: string,
  app: AppContext,
  backend: BackendKind = "dom",
): ScreenObservation {
  const elements: UIElement[] = snap.elements.map((e) => {
    const el: UIElement = {
      ref: e.ref,
      role: e.role,
      label: e.label,
      states: e.states,
      bounds: mapRect(e.rect, mapping),
      capabilities: e.capabilities as ElementCapability[],
      path: e.path,
      depth: e.depth,
    };
    if (e.value !== undefined) el.value = e.value;
    if (e.placeholder) el.placeholder = e.placeholder;
    if (e.description) el.description = e.description;
    if (e.options) el.options = e.options;
    if (e.context) el.context = e.context;
    return el;
  });
  let domain: string | undefined;
  try {
    const u = new URL(snap.url);
    domain = u.hostname === "127.0.0.1" || u.hostname === "localhost" ? undefined : u.hostname;
  } catch {
    // ignore
  }
  return {
    id: `dom${++obsCounter}`,
    takenAt: Date.now(),
    surfaceId,
    backend,
    app: { ...app, ...(domain && !app.domain ? { domain } : {}) },
    window: { title: snap.title },
    url: snap.url,
    elements,
    text: snap.text,
    ...(snap.selection ? { selection: snap.selection } : {}),
    fingerprint: createHash("sha256").update(snap.fingerprint + snap.url).digest("hex").slice(0, 32),
    layer: "structured",
  };
}

export function mapClicks(clicks: { x: number; y: number; t: number }[], m: ViewportMapping): { x: number; y: number; t: number }[] {
  return clicks.map((c) => ({ x: m.originX + c.x * m.zoom, y: m.originY + c.y * m.zoom, t: c.t }));
}
