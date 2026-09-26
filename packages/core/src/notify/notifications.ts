import type { Entitlements, NotificationChannel, NotificationEvent, TaskNotification } from "../types.js";
import type { NotificationSettings } from "../settings.js";

export interface ChannelSink {
  readonly channel: NotificationChannel;
  /** False for channels that exist in the contract but are not shipped yet (mobile/web via Reflex Live). */
  readonly available: boolean;
  deliver(n: TaskNotification): void;
}

/**
 * Task progress notifications (§9.1): started, working (current step), blocked,
 * confirmation required, completed, failed. The HUD always shows every event;
 * desktop notifications follow the user's settings and plan; voice is handled by
 * the speech policy so nothing is spoken twice; mobile/web are reserved for Reflex Live.
 */
export class NotificationRouter {
  private sinks = new Map<NotificationChannel, ChannelSink>();

  constructor(
    private readonly settings: () => NotificationSettings,
    private readonly entitlements: () => Entitlements,
  ) {}

  register(sink: ChannelSink): void {
    this.sinks.set(sink.channel, sink);
  }

  channelsFor(event: NotificationEvent): NotificationChannel[] {
    const out: NotificationChannel[] = ["hud"];
    const s = this.settings();
    const ent = this.entitlements();
    let desktop = !!s.desktop[event];
    if (event === "working" && !ent.perStepDesktopNotifications) desktop = false;
    if (desktop) out.push("desktop");
    for (const ch of ["mobile", "web"] as const) if (this.sinks.get(ch)?.available) out.push(ch);
    return out;
  }

  emit(n: TaskNotification): NotificationChannel[] {
    const delivered: NotificationChannel[] = [];
    for (const ch of this.channelsFor(n.event)) {
      const sink = this.sinks.get(ch);
      if (!sink || !sink.available) continue;
      try {
        sink.deliver(n);
        delivered.push(ch);
      } catch (err) {
        console.error(`[reflex] notification channel ${ch} failed`, err);
      }
    }
    return delivered;
  }
}
