import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPublicKey, verify, randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import { createPortal, configFromEnv } from "../src/server.ts";
import { renderMarkdown } from "../src/markdown.ts";

let base = "";
let portal: ReturnType<typeof createPortal>;
const dataDir = mkdtempSync(join(tmpdir(), "reflex-portal-"));

beforeAll(async () => {
  const cfg = { ...configFromEnv(), port: 0, dataDir, baseUrl: "http://127.0.0.1", devBilling: true, stripe: undefined };
  portal = createPortal(cfg);
  await new Promise<void>((r) => portal.server.listen(0, "127.0.0.1", r));
  const port = (portal.server.address() as AddressInfo).port;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await portal.close();
  rmSync(dataDir, { recursive: true, force: true });
});

class Browser {
  cookies = new Map<string, string>();
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const res = await fetch(base + path, { ...init, headers, redirect: "manual" });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const i = kv.indexOf("=");
      const v = kv.slice(i + 1);
      if (v) this.cookies.set(kv.slice(0, i), v);
      else this.cookies.delete(kv.slice(0, i));
    }
    return res;
  }
  async form(path: string, fields: Record<string, string>): Promise<Response> {
    return this.fetch(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  }
  async csrfFrom(path: string): Promise<string> {
    const html = await (await this.fetch(path)).text();
    return html.match(/name="csrf" value="([^"]+)"/)![1];
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
const api = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("web portal", () => {
  it("serves marketing, pricing and download pages with security headers", async () => {
    for (const p of ["/", "/pricing", "/download", "/privacy", "/live", "/docs"]) {
      const res = await fetch(base + p);
      expect(res.status, p).toBe(200);
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    }
    const pricing = await (await fetch(base + "/pricing")).text();
    expect(pricing).toContain("Voice in and out (on-device), selectable voices");
    expect((await fetch(base + "/nope")).status).toBe(404);
  });

  it("rejects forms without a valid CSRF token", async () => {
    const b = new Browser();
    const res = await b.form("/signup", { email: "x@example.com", password: "long enough password", csrf: "wrong" });
    expect(res.status).toBe(400);
  });

  it("signs up, links a desktop device, issues a verifiable license, refreshes and revokes it", async () => {
    const b = new Browser();
    const csrf = await b.csrfFrom("/signup");
    const signup = await b.form("/signup", { email: "sam@example.com", password: "correct horse battery", csrf, next: "/account" });
    expect(signup.status).toBe(303);
    expect((await b.fetch("/account")).status).toBe(200);

    // Desktop app starts linking.
    const deviceId = randomUUID();
    const start: Json = await (await api("/api/device/start", { deviceId, deviceName: "Sam's MacBook", platform: "macos" })).json();
    expect(start.userCode).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    expect(((await (await api("/api/device/poll", { deviceCode: start.deviceCode })).json()) as Json).status).toBe("pending");

    // User upgrades to Pro (development billing) and approves the device in the browser.
    const accountCsrf = await b.csrfFrom("/account");
    expect((await b.form("/billing/checkout", { csrf: accountCsrf })).status).toBe(303);
    const linkPage = await (await b.fetch(`/link?code=${start.userCode}`)).text();
    expect(linkPage).toContain("Sam&#39;s MacBook");
    const linkCsrf = linkPage.match(/name="csrf" value="([^"]+)"/)![1];
    expect((await b.form("/link", { csrf: linkCsrf, code: start.userCode, decision: "approve" })).status).toBe(200);

    const polled: Json = await (await api("/api/device/poll", { deviceCode: start.deviceCode })).json();
    expect(polled.status).toBe("approved");
    const { publicKey }: Json = await (await fetch(base + "/api/license/public-key")).json();
    const [payload, sig] = polled.token.split(".");
    expect(verify(null, Buffer.from(payload), createPublicKey(publicKey), Buffer.from(sig, "base64url"))).toBe(true);
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
    expect(claims).toMatchObject({ email: "sam@example.com", plan: "pro", deviceId, iss: "reflex.waspid.com" });

    // Device codes are single-use.
    expect((await api("/api/device/poll", { deviceCode: start.deviceCode })).status).toBe(410);

    // Refresh works; a tampered token doesn't; a revoked device can't refresh.
    expect((await api("/api/license/refresh", { token: polled.token, deviceId })).status).toBe(200);
    const forged = Buffer.from(JSON.stringify({ ...claims, email: "attacker@example.com" })).toString("base64url") + "." + sig;
    expect((await api("/api/license/refresh", { token: forged, deviceId })).status).toBe(401);
    const acct = await (await b.fetch("/account")).text();
    const devId = acct.match(/\/account\/devices\/([a-z0-9-]+)\/revoke/)![1];
    const c2 = acct.match(/name="csrf" value="([^"]+)"/)![1];
    await b.form(`/account/devices/${devId}/revoke`, { csrf: c2 });
    expect((await api("/api/license/refresh", { token: polled.token, deviceId })).status).toBe(403);
  });

  it("stores no screen, task or skill data (schema check)", () => {
    const tables = (portal.db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]).map((t) => t.name).sort();
    expect(tables).toEqual(["device_codes", "devices", "sessions", "users", "waitlist"]);
  });

  it("renders markdown safely", () => {
    const r = renderMarkdown("# Title\n\nHello <script>x</script> **bold** [link](javascript:alert(1))\n\n| a | b |\n|---|---|\n| 1 | 2 |");
    expect(r.title).toBe("Title");
    expect(r.html).not.toContain("<script>");
    expect(r.html).not.toContain("javascript:");
    expect(r.html).toContain("<table>");
  });
});
