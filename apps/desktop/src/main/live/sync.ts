import { app, desktopCapturer, screen } from "electron";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { ConfirmationRequest, TaskResult, TaskSnapshot } from "@reflex/core";
import { PLATFORM } from "../env.js";
import { readJson, writeJsonAtomic } from "../store.js";
import type { Secrets } from "../secrets.js";
import { screenCaptureAllowed } from "../perception/capture.js";

const execFileAsync = promisify(execFile);

interface StoredConfig {
  url: string;
  publishableKey: string;
  refreshToken: string;
  userId: string;
  email?: string;
}

export interface LiveSession extends StoredConfig {
  accessToken: string;
  expiresAt?: number;
}

interface DeviceRow {
  id: string;
  user_id: string;
  installation_id: string;
  screen_sharing_enabled: boolean;
}

interface TaskRow {
  id: string;
  external_id: string;
}

interface RemoteCommand {
  id: string;
  command_type: "prompt" | "pause" | "resume" | "stop" | "refresh" | "screen_share_off";
  payload: Record<string, unknown>;
}

interface ApprovalRow {
  id: string;
  request_id: string;
  status: "approved" | "rejected";
}

interface QueuedWrite {
  id: string;
  path: string;
  method: string;
  body?: unknown;
  prefer?: string;
  at: number;
}

export interface LiveHandlers {
  submitPrompt(prompt: string, mode: "fast" | "teach", think: boolean): Promise<void>;
  control(command: "pause" | "stop" | "resume"): Promise<void> | void;
  answerApproval(requestId: string, answer: "allow" | "deny"): boolean;
  snapshot(): TaskSnapshot | null;
}

export interface LiveStatus {
  configured: boolean;
  connected: boolean;
  userId?: string;
  deviceId?: string;
  screenSharing: boolean;
  queueDepth: number;
  lastSyncAt?: number;
  error?: string;
}

function validSession(input: LiveSession): boolean {
  try {
    const url = new URL(input.url);
    return url.protocol === "https:" && input.publishableKey.startsWith("sb_") && !!input.accessToken && !!input.refreshToken && !!input.userId;
  } catch {
    return false;
  }
}

function taskStatus(status: TaskSnapshot["status"]): string {
  if (status === "waiting_confirmation") return "waiting_approval";
  if (status === "waiting_user") return "blocked";
  return status;
}

function agentStatus(status?: TaskSnapshot["status"]): string {
  if (!status) return "idle";
  if (status === "waiting_confirmation" || status === "waiting_user") return "waiting";
  if (status === "stopped") return "paused";
  return status;
}

function safeTitle(instruction: string): string {
  const clean = instruction.replace(/\s+/g, " ").trim();
  return (clean || "Reflex task").slice(0, 240);
}

/**
 * Authenticated control-plane synchronization. It deliberately contains no service key:
 * every request uses the signed-in user's JWT and remains subject to RLS.
 */
export class LiveSync {
  onStatus: (status: LiveStatus) => void = () => {};
  private config: StoredConfig | null = null;
  private accessToken = "";
  private expiresAt = 0;
  private device: DeviceRow | null = null;
  private reflexAgentId = "";
  private connected = false;
  private lastError = "";
  private lastSyncAt = 0;
  private heartbeatTimer?: NodeJS.Timeout;
  private pollTimer?: NodeJS.Timeout;
  private screenTimer?: NodeJS.Timeout;
  private screenSharing = false;
  private stopped = false;
  private writes: QueuedWrite[];

  constructor(
    private readonly secrets: Secrets,
    private readonly queuePath: string,
    private readonly handlers: LiveHandlers,
  ) {
    this.writes = readJson<QueuedWrite[]>(queuePath) ?? [];
  }

  status(): LiveStatus {
    return {
      configured: !!this.config,
      connected: this.connected,
      ...(this.config ? { userId: this.config.userId } : {}),
      ...(this.device ? { deviceId: this.device.id } : {}),
      screenSharing: this.screenSharing,
      queueDepth: this.writes.length,
      ...(this.lastSyncAt ? { lastSyncAt: this.lastSyncAt } : {}),
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  private emit(): void {
    this.onStatus(this.status());
  }

  async start(): Promise<void> {
    const stored = this.secrets.get("reflexLiveConfig");
    if (!stored) { this.emit(); return; }
    try {
      this.config = JSON.parse(stored) as StoredConfig;
      await this.refreshSession();
      await this.connect();
    } catch (err) {
      this.lastError = (err as Error).message;
      this.connected = false;
      this.emit();
    }
  }

  async setSession(session: LiveSession): Promise<LiveStatus> {
    if (!validSession(session)) throw new Error("Invalid Reflex Live session.");
    this.config = {
      url: session.url.replace(/\/$/, ""),
      publishableKey: session.publishableKey,
      refreshToken: session.refreshToken,
      userId: session.userId,
      ...(session.email ? { email: session.email } : {}),
    };
    this.accessToken = session.accessToken;
    this.expiresAt = Number(session.expiresAt || 0) * 1000;
    this.secrets.set("reflexLiveConfig", JSON.stringify(this.config));
    await this.connect();
    return this.status();
  }

  async signOut(): Promise<void> {
    if (this.device && this.config) {
      await this.request(`/rest/v1/devices?id=eq.${this.device.id}`, { method: "PATCH", body: { status: "offline", last_heartbeat_at: new Date().toISOString() } }).catch(() => undefined);
    }
    this.stopTimers();
    this.config = null;
    this.accessToken = "";
    this.device = null;
    this.reflexAgentId = "";
    this.connected = false;
    this.screenSharing = false;
    this.secrets.set("reflexLiveConfig", null);
    this.emit();
  }

  async shutdown(): Promise<void> {
    this.stopped = true;
    if (this.device && this.config) {
      await this.request(`/rest/v1/devices?id=eq.${this.device.id}`, { method: "PATCH", body: { status: "offline", last_heartbeat_at: new Date().toISOString() } }).catch(() => undefined);
    }
    this.stopTimers();
  }

  private stopTimers(): void {
    clearInterval(this.heartbeatTimer);
    clearInterval(this.pollTimer);
    clearInterval(this.screenTimer);
    this.heartbeatTimer = undefined;
    this.pollTimer = undefined;
    this.screenTimer = undefined;
  }

  private async refreshSession(): Promise<void> {
    if (!this.config) throw new Error("Reflex Live is not configured.");
    const response = await fetch(`${this.config.url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: { apikey: this.config.publishableKey, "content-type": "application/json" },
      body: JSON.stringify({ refresh_token: this.config.refreshToken }),
      signal: AbortSignal.timeout(12_000),
    });
    const json = await response.json().catch(() => ({})) as { access_token?: string; refresh_token?: string; expires_in?: number; error_description?: string; msg?: string };
    if (!response.ok || !json.access_token) throw new Error(json.error_description || json.msg || `Session refresh failed (${response.status}).`);
    this.accessToken = json.access_token;
    this.expiresAt = Date.now() + Number(json.expires_in || 3600) * 1000;
    if (json.refresh_token) {
      this.config.refreshToken = json.refresh_token;
      this.secrets.set("reflexLiveConfig", JSON.stringify(this.config));
    }
  }

  private async ensureSession(): Promise<void> {
    if (!this.config) throw new Error("Reflex Live is not configured.");
    if (!this.accessToken || Date.now() > this.expiresAt - 90_000) await this.refreshSession();
  }

  private async request<T = unknown>(path: string, options: { method?: string; body?: unknown; prefer?: string; retry?: boolean } = {}): Promise<T> {
    await this.ensureSession();
    const run = async () => fetch(`${this.config!.url}${path}`, {
      method: options.method ?? "GET",
      headers: {
        apikey: this.config!.publishableKey,
        authorization: `Bearer ${this.accessToken}`,
        "content-type": "application/json",
        ...(options.prefer ? { prefer: options.prefer } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      signal: AbortSignal.timeout(12_000),
    });
    let response = await run();
    if (response.status === 401 && options.retry !== false) {
      await this.refreshSession();
      response = await run();
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`Live API ${response.status}${detail ? `: ${detail.slice(0, 240)}` : ""}`);
    }
    this.connected = true;
    this.lastError = "";
    this.lastSyncAt = Date.now();
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  private installationId(): string {
    let id = this.secrets.get("deviceId");
    if (!id) { id = randomUUID(); this.secrets.set("deviceId", id); }
    return id;
  }

  private async connect(): Promise<void> {
    if (!this.config) return;
    this.stopped = false;
    const rows = await this.request<DeviceRow[]>("/rest/v1/devices?on_conflict=user_id,installation_id&select=*", {
      method: "POST",
      prefer: "resolution=merge-duplicates,return=representation",
      body: {
        user_id: this.config.userId,
        installation_id: this.installationId(),
        name: hostname().slice(0, 120) || "Reflex desktop",
        platform: PLATFORM,
        kind: "desktop",
        status: "online",
        app_version: app.getVersion(),
        capabilities: { tasks: true, approvals: true, remote_prompts: true, screen_frames: true, local_execution: true },
        last_connected_at: new Date().toISOString(),
        last_heartbeat_at: new Date().toISOString(),
      },
    });
    this.device = rows[0];
    if (!this.device) throw new Error("The desktop could not be registered.");
    this.screenSharing = !!this.device.screen_sharing_enabled;
    await this.registerAgents();
    await this.flushWrites();
    this.stopTimers();
    this.heartbeatTimer = setInterval(() => void this.heartbeat(), 15_000);
    this.pollTimer = setInterval(() => void this.poll(), 2_500);
    this.screenTimer = setInterval(() => void this.captureAndUploadFrame(), 4_000);
    this.heartbeatTimer.unref(); this.pollTimer.unref(); this.screenTimer.unref();
    await this.heartbeat();
    void this.poll();
    this.emit();
  }

  private async detectAgents(): Promise<{ provider: string; externalId: string; name: string; version?: string }[]> {
    const found = new Map<string, { provider: string; externalId: string; name: string; version?: string }>();
    if (PLATFORM === "windows") return [];
    try {
      const { stdout } = await execFileAsync("ps", ["-axo", "pid=,comm="], { timeout: 2500, maxBuffer: 512 * 1024 });
      for (const line of stdout.split("\n")) {
        const match = line.trim().match(/^(\d+)\s+(.+)$/);
        if (!match) continue;
        const processName = basename(match[2]).toLowerCase();
        const provider = processName.includes("claude") ? "claude" : processName.includes("codex") ? "codex" : processName.includes("cursor") ? "cursor" : null;
        if (!provider || found.has(provider)) continue;
        found.set(provider, { provider, externalId: `${provider}:process`, name: provider === "claude" ? "Claude Code" : provider === "codex" ? "OpenAI Codex" : "Cursor" });
      }
    } catch {
      // Process detection is optional; Reflex itself is still registered below.
    }
    return [...found.values()];
  }

  private async registerAgents(): Promise<void> {
    if (!this.config || !this.device) return;
    const detected = await this.detectAgents();
    const agents = [
      { provider: "reflex", external_id: "reflex:local", name: "Reflex Desktop", version: app.getVersion(), status: this.handlers.snapshot() ? "running" : "idle", capabilities: { task_state: true, events: true, approvals: true, controls: true, screen_context: true } },
      ...detected.map((agent) => ({ provider: agent.provider, external_id: agent.externalId, name: agent.name, version: agent.version ?? null, status: "running", capabilities: { process_presence: true, task_state: false, approvals: false, controls: false, integration_limit: "process presence only" } })),
    ].map((agent) => ({ ...agent, user_id: this.config!.userId, device_id: this.device!.id, last_heartbeat_at: new Date().toISOString(), last_activity_at: new Date().toISOString() }));
    const rows = await this.request<Array<{ id: string; provider: string }>>("/rest/v1/agents?on_conflict=user_id,provider,external_id&select=id,provider", { method: "POST", prefer: "resolution=merge-duplicates,return=representation", body: agents });
    this.reflexAgentId = rows.find((row) => row.provider === "reflex")?.id ?? "";
  }

  private async heartbeat(status?: "online" | "idle" | "sleeping" | "offline"): Promise<void> {
    if (!this.device || !this.config || this.stopped) return;
    const snapshot = this.handlers.snapshot();
    const next = status ?? (snapshot ? "online" : "idle");
    try {
      await this.request(`/rest/v1/devices?id=eq.${this.device.id}`, { method: "PATCH", body: { status: next, last_heartbeat_at: new Date().toISOString(), screen_sharing_enabled: this.screenSharing } });
      if (this.reflexAgentId) await this.request(`/rest/v1/agents?id=eq.${this.reflexAgentId}`, { method: "PATCH", body: { status: agentStatus(snapshot?.status), last_heartbeat_at: new Date().toISOString(), last_activity_at: snapshot ? new Date().toISOString() : undefined } });
      await this.flushWrites();
      this.emit();
    } catch (err) {
      this.connected = false;
      this.lastError = (err as Error).message;
      this.emit();
    }
  }

  async markSleeping(sleeping: boolean): Promise<void> {
    await this.heartbeat(sleeping ? "sleeping" : "online").catch(() => undefined);
    if (!sleeping) void this.poll();
  }

  private async taskRow(taskId: string): Promise<TaskRow | null> {
    const rows = await this.request<TaskRow[]>(`/rest/v1/tasks?user_id=eq.${this.config!.userId}&external_id=eq.${encodeURIComponent(taskId)}&select=id,external_id&limit=1`);
    return rows[0] ?? null;
  }

  async syncSnapshot(snapshot: TaskSnapshot | null): Promise<void> {
    if (!snapshot || !this.config || !this.device) return;
    try {
      const existing = await this.taskRow(snapshot.taskId);
      const update = {
        device_id: this.device.id,
        agent_id: this.reflexAgentId || null,
        title: safeTitle(snapshot.instruction),
        prompt: snapshot.instruction.slice(0, 8000),
        status: taskStatus(snapshot.status),
        current_activity: snapshot.step || (snapshot.status === "running" ? "Working in the active application" : undefined),
        progress_current: snapshot.progress?.index,
        progress_total: snapshot.progress?.total,
        last_activity_at: new Date().toISOString(),
      };
      let task = existing;
      if (existing) {
        await this.request(`/rest/v1/tasks?id=eq.${existing.id}`, { method: "PATCH", body: update });
      } else {
        const rows = await this.request<TaskRow[]>("/rest/v1/tasks?on_conflict=user_id,external_id&select=id,external_id", {
          method: "POST",
          prefer: "resolution=merge-duplicates,return=representation",
          body: {
          user_id: this.config.userId,
          external_id: snapshot.taskId,
          origin: "reflex",
          project_name: "Local desktop",
          environment: "local",
          started_at: new Date().toISOString(),
          ...update,
          },
        });
        task = rows[0] ?? null;
      }
      if (task) await this.writeEvent(task.id, snapshot.taskId, "status", `Task is ${taskStatus(snapshot.status).replaceAll("_", " ")}.`, { status: snapshot.status, progress: snapshot.progress });
    } catch (err) {
      this.connected = false; this.lastError = (err as Error).message; this.emit();
    }
  }

  async syncResult(result: TaskResult): Promise<void> {
    if (!this.config) return;
    try {
      const task = await this.taskRow(result.taskId);
      if (!task) return;
      const finished = new Date(result.metrics.finishedAt ?? Date.now()).toISOString();
      await this.request(`/rest/v1/tasks?id=eq.${task.id}`, { method: "PATCH", body: { status: taskStatus(result.status), final_output: result.answer?.slice(0, 20_000) ?? null, error_message: result.reason?.slice(0, 4000) ?? null, completed_at: ["completed", "failed", "stopped"].includes(result.status) ? finished : null, last_activity_at: finished } });
      await this.writeEvent(task.id, result.taskId, result.status === "failed" ? "error" : "result", result.answer || result.reason || `Task ${result.status}.`, { status: result.status, actions: result.metrics.actions }, result.status === "failed" ? "error" : "info");
    } catch (err) {
      this.connected = false; this.lastError = (err as Error).message; this.emit();
    }
  }

  async syncApproval(req: ConfirmationRequest): Promise<void> {
    if (!this.config || !this.device) return;
    try {
      const task = await this.taskRow(req.taskId);
      if (!task) return;
      await this.request("/rest/v1/approvals?on_conflict=user_id,request_id", {
        method: "POST",
        prefer: "resolution=merge-duplicates,return=minimal",
        body: {
          user_id: this.config.userId,
          task_id: task.id,
          device_id: this.device.id,
          agent_id: this.reflexAgentId || null,
          request_id: req.id,
          action_kind: req.kind,
          action_summary: req.summary,
          exact_action: { request_id: req.id, task_external_id: req.taskId, kind: req.kind, categories: req.categories, app: req.app || null },
          risk: req.risk,
          status: "pending",
          expires_at: new Date(Date.now() + 3 * 60_000).toISOString(),
        },
      });
      await this.writeEvent(task.id, req.taskId, "approval", `Approval required: ${req.summary}`, { request_id: req.id, risk: req.risk, kind: req.kind });
    } catch (err) {
      this.connected = false; this.lastError = (err as Error).message; this.emit();
    }
  }

  async syncApprovalAnswer(requestId: string, answer: "allow" | "allow_always_app" | "deny"): Promise<void> {
    if (!this.config) return;
    const status = answer === "deny" ? "rejected" : "applied";
    await this.request(`/rest/v1/approvals?user_id=eq.${this.config.userId}&request_id=eq.${encodeURIComponent(requestId)}`, { method: "PATCH", body: { status, decided_at: new Date().toISOString(), applied_at: new Date().toISOString() } }).catch(() => undefined);
  }

  async syncAudit(entry: { type: string; taskId?: string; data: Record<string, unknown>; ts: number; hash: string }): Promise<void> {
    if (!this.config || !this.device || !entry.taskId) return;
    const task = await this.taskRow(entry.taskId).catch(() => null);
    if (!task) return;
    const eventType = entry.type.includes("failed") ? "error" : entry.type.includes("action") || entry.type.includes("permission") ? "tool" : entry.type.includes("confirmation") ? "approval" : "message";
    const summary = entry.type.replaceAll(".", " ");
    await this.writeEvent(task.id, entry.taskId, eventType, summary, { ...entry.data, audit_hash: entry.hash }, eventType === "error" ? "error" : "info");
  }

  private async writeEvent(taskDbId: string, taskExternalId: string, eventType: string, summary: string, payload: unknown, level = "info"): Promise<void> {
    if (!this.config || !this.device) return;
    const idempotency = `${taskExternalId}:${eventType}:${JSON.stringify(payload).slice(0, 180)}:${Math.floor(Date.now() / 1000)}`;
    const body = { user_id: this.config.userId, task_id: taskDbId, device_id: this.device.id, event_type: eventType, level, summary: summary.slice(0, 2000), payload, idempotency_key: idempotency };
    try {
      await this.request("/rest/v1/task_events?on_conflict=user_id,idempotency_key", { method: "POST", prefer: "resolution=ignore-duplicates,return=minimal", body });
    } catch {
      this.enqueue("/rest/v1/task_events?on_conflict=user_id,idempotency_key", "POST", body, "resolution=ignore-duplicates,return=minimal");
    }
  }

  private enqueue(path: string, method: string, body?: unknown, prefer?: string): void {
    this.writes.push({ id: randomUUID(), path, method, body, prefer, at: Date.now() });
    this.writes = this.writes.slice(-2000);
    writeJsonAtomic(this.queuePath, this.writes);
    this.emit();
  }

  private async flushWrites(): Promise<void> {
    if (!this.writes.length || !this.config) return;
    const remaining: QueuedWrite[] = [];
    for (const write of this.writes) {
      try { await this.request(write.path, { method: write.method, body: write.body, prefer: write.prefer }); }
      catch { remaining.push(write); }
    }
    this.writes = remaining;
    writeJsonAtomic(this.queuePath, this.writes);
  }

  private async poll(): Promise<void> {
    if (!this.config || !this.device || this.stopped) return;
    try {
      const now = encodeURIComponent(new Date().toISOString());
      const commands = await this.request<RemoteCommand[]>(`/rest/v1/remote_commands?target_device_id=eq.${this.device.id}&status=eq.queued&expires_at=gt.${now}&order=created_at.asc&limit=8`);
      for (const command of commands) await this.applyCommand(command);
      const approvals = await this.request<ApprovalRow[]>(`/rest/v1/approvals?device_id=eq.${this.device.id}&status=in.(approved,rejected)&applied_at=is.null&expires_at=gt.${now}&order=decided_at.asc&limit=8`);
      for (const approval of approvals) {
        const applied = this.handlers.answerApproval(approval.request_id, approval.status === "approved" ? "allow" : "deny");
        await this.request(`/rest/v1/approvals?id=eq.${approval.id}`, { method: "PATCH", body: applied ? { status: "applied", applied_at: new Date().toISOString() } : { status: "failed", decision_note: "The matching local request is no longer active.", applied_at: new Date().toISOString() } });
      }
    } catch (err) {
      this.connected = false; this.lastError = (err as Error).message; this.emit();
    }
  }

  private async applyCommand(command: RemoteCommand): Promise<void> {
    await this.request(`/rest/v1/remote_commands?id=eq.${command.id}&status=eq.queued`, { method: "PATCH", body: { status: "dispatched", dispatched_at: new Date().toISOString() } });
    try {
      await this.request(`/rest/v1/remote_commands?id=eq.${command.id}`, { method: "PATCH", body: { status: "running" } });
      if (command.command_type === "prompt") {
        const prompt = String(command.payload?.prompt ?? "").trim().slice(0, 4000);
        if (!prompt) throw new Error("Remote prompt is empty.");
        const mode = command.payload?.mode === "teach" ? "teach" : "fast";
        await this.handlers.submitPrompt(prompt, mode, command.payload?.think === true);
      } else if (command.command_type === "pause" || command.command_type === "stop" || command.command_type === "resume") {
        await this.handlers.control(command.command_type);
      } else if (command.command_type === "screen_share_off") {
        await this.setScreenSharing(false);
      } else if (command.command_type === "refresh") {
        await this.heartbeat();
      }
      await this.request(`/rest/v1/remote_commands?id=eq.${command.id}`, { method: "PATCH", body: { status: "completed", completed_at: new Date().toISOString() } });
    } catch (err) {
      await this.request(`/rest/v1/remote_commands?id=eq.${command.id}`, { method: "PATCH", body: { status: "failed", error_message: String((err as Error).message).slice(0, 1000), completed_at: new Date().toISOString() } }).catch(() => undefined);
    }
  }

  async setScreenSharing(enabled: boolean): Promise<{ ok: boolean; reason?: string }> {
    if (!this.device || !this.config) return { ok: false, reason: "Sign in to Reflex Live first." };
    if (enabled && !screenCaptureAllowed()) return { ok: false, reason: "Screen Recording permission is required. Enable it in system privacy settings, then try again." };
    this.screenSharing = enabled;
    await this.request(`/rest/v1/devices?id=eq.${this.device.id}`, { method: "PATCH", body: { screen_sharing_enabled: enabled, screen_frame_updated_at: enabled ? undefined : null } });
    if (enabled) await this.captureAndUploadFrame();
    else await this.deleteFrame();
    this.emit();
    return { ok: true };
  }

  private async captureAndUploadFrame(): Promise<void> {
    if (!this.screenSharing || !this.device || !this.config || this.stopped || !screenCaptureAllowed()) return;
    try {
      const display = screen.getPrimaryDisplay();
      const aspect = display.size.width / Math.max(1, display.size.height);
      const width = 1280;
      const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width, height: Math.round(width / aspect) } });
      const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0];
      if (!source || source.thumbnail.isEmpty()) return;
      const jpeg = source.thumbnail.toJPEG(68);
      const body = Uint8Array.from(jpeg);
      await this.ensureSession();
      const path = `${this.config.userId}/${this.device.id}/latest.jpg`;
      const response = await fetch(`${this.config.url}/storage/v1/object/screen-frames/${path}`, {
        method: "POST",
        headers: { apikey: this.config.publishableKey, authorization: `Bearer ${this.accessToken}`, "content-type": "image/jpeg", "x-upsert": "true", "cache-control": "no-store" },
        body,
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error(`Screen frame upload failed (${response.status}).`);
      await this.request(`/rest/v1/devices?id=eq.${this.device.id}`, { method: "PATCH", body: { screen_frame_updated_at: new Date().toISOString() } });
    } catch (err) {
      this.lastError = (err as Error).message;
      this.emit();
    }
  }

  private async deleteFrame(): Promise<void> {
    if (!this.device || !this.config) return;
    await this.ensureSession();
    const path = `${this.config.userId}/${this.device.id}/latest.jpg`;
    await fetch(`${this.config.url}/storage/v1/object/screen-frames/${path}`, {
      method: "DELETE",
      headers: { apikey: this.config.publishableKey, authorization: `Bearer ${this.accessToken}` },
      signal: AbortSignal.timeout(12_000),
    }).catch(() => undefined);
  }
}
