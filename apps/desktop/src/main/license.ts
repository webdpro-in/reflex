import { shell } from "electron";
import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { entitlementsFor, type Entitlements, type PlanId } from "@reflex/core";
import type { Secrets } from "./secrets.js";
import { IS_DEV, PLATFORM } from "./env.js";
import { verifyLicense, type LicenseClaims } from "./license-token.js";

export { verifyLicense, type LicenseClaims };

export interface AccountState {
  signedIn: boolean;
  email?: string;
  plan: PlanId;
  expiresAt?: number;
  source: "license" | "dev" | "free";
  linking?: { userCode: string; verifyUrl: string };
  error?: string;
}

/**
 * Account and plan (§4.1). Reflex works fully without an account on the Free plan.
 * Linking uses a device-code flow with reflex.waspid.com; the license is a signed token
 * verified locally, refreshed periodically, and never required for core local features.
 */
export class LicenseManager {
  private claims: LicenseClaims | null = null;
  private devPlan: PlanId | null = null;
  private linking?: { userCode: string; verifyUrl: string; deviceCode: string; interval: number; expiresAt: number };
  private lastError = "";
  onChange: () => void = () => {};

  constructor(private readonly secrets: Secrets, private readonly portalUrl: () => string) {
    // Plan simulation is a development-build convenience only; packaged builds use the signed license.
    const envPlan = process.env.REFLEX_PLAN;
    if (IS_DEV && (envPlan === "pro" || envPlan === "free")) this.devPlan = envPlan;
    this.load();
  }

  private deviceId(): string {
    let id = this.secrets.get("deviceId");
    if (!id) {
      id = randomUUID();
      this.secrets.set("deviceId", id);
    }
    return id;
  }

  private load(): void {
    const token = this.secrets.get("licenseToken");
    const pem = this.secrets.get("portalPublicKey");
    this.claims = token && pem ? verifyLicense(token, pem) : null;
  }

  entitlements(): Entitlements {
    if (this.devPlan) return entitlementsFor(this.devPlan);
    return entitlementsFor(this.claims?.plan ?? "free");
  }

  state(): AccountState {
    const plan = this.entitlements().plan;
    return {
      signedIn: !!this.claims,
      ...(this.claims ? { email: this.claims.email, expiresAt: this.claims.exp * 1000 } : {}),
      plan,
      source: this.devPlan ? "dev" : this.claims ? "license" : "free",
      ...(this.linking ? { linking: { userCode: this.linking.userCode, verifyUrl: this.linking.verifyUrl } } : {}),
      ...(this.lastError ? { error: this.lastError } : {}),
    };
  }

  /** Developer builds only: simulate a plan locally to test Pro features without a portal. */
  setDevPlan(plan: PlanId | null): boolean {
    if (!IS_DEV) return false;
    this.devPlan = plan;
    this.onChange();
    return true;
  }

  private async api<T>(path: string, body: unknown): Promise<T> {
    const res = await fetch(`${this.portalUrl().replace(/\/$/, "")}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as T & { error?: string };
    if (!res.ok) throw new Error(json.error ?? `Portal error ${res.status}`);
    return json;
  }

  private async ensurePublicKey(): Promise<string> {
    let pem = this.secrets.get("portalPublicKey");
    if (!pem) {
      const res = await fetch(`${this.portalUrl().replace(/\/$/, "")}/api/license/public-key`, { signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw new Error("Couldn't reach reflex.waspid.com.");
      pem = ((await res.json()) as { publicKey: string }).publicKey;
      if (!/BEGIN PUBLIC KEY/.test(pem)) throw new Error("Invalid portal key.");
      this.secrets.set("portalPublicKey", pem);
    }
    return pem;
  }

  /** Start linking: the user confirms a short code in their browser. */
  async startLink(): Promise<AccountState> {
    this.lastError = "";
    try {
      await this.ensurePublicKey();
      const r = await this.api<{ deviceCode: string; userCode: string; verifyUrl: string; interval: number; expiresIn: number }>("/api/device/start", {
        deviceId: this.deviceId(),
        deviceName: hostname().slice(0, 60),
        platform: PLATFORM,
      });
      this.linking = { ...r, expiresAt: Date.now() + r.expiresIn * 1000 };
      await shell.openExternal(`${r.verifyUrl}?code=${encodeURIComponent(r.userCode)}`);
      void this.poll();
    } catch (err) {
      this.lastError = (err as Error).message;
    }
    this.onChange();
    return this.state();
  }

  private async poll(): Promise<void> {
    while (this.linking && Date.now() < this.linking.expiresAt) {
      await new Promise((r) => setTimeout(r, Math.max(2, this.linking!.interval) * 1000));
      if (!this.linking) return;
      try {
        const r = await this.api<{ status: "pending" | "approved" | "denied"; token?: string }>("/api/device/poll", { deviceCode: this.linking.deviceCode });
        if (r.status === "approved" && r.token) {
          this.acceptToken(r.token);
          this.linking = undefined;
          this.onChange();
          return;
        }
        if (r.status === "denied") {
          this.linking = undefined;
          this.lastError = "Linking was cancelled.";
          this.onChange();
          return;
        }
      } catch (err) {
        this.lastError = (err as Error).message;
      }
    }
    if (this.linking) {
      this.linking = undefined;
      this.lastError = "The linking code expired. Try again.";
      this.onChange();
    }
  }

  private acceptToken(token: string): void {
    const pem = this.secrets.get("portalPublicKey");
    const claims = pem ? verifyLicense(token, pem) : null;
    if (!claims || claims.deviceId !== this.deviceId()) throw new Error("The portal returned an invalid license.");
    this.secrets.set("licenseToken", token);
    this.claims = claims;
  }

  /** Refresh the license (startup and daily). Offline: keep the current token until it expires. */
  async refresh(): Promise<void> {
    const token = this.secrets.get("licenseToken");
    if (!token) return;
    try {
      const r = await this.api<{ token?: string }>("/api/license/refresh", { token, deviceId: this.deviceId() });
      if (r.token) this.acceptToken(r.token);
    } catch (err) {
      this.lastError = (err as Error).message;
    }
    this.load();
    this.onChange();
  }

  signOut(): void {
    this.secrets.set("licenseToken", null);
    this.claims = null;
    this.linking = undefined;
    this.onChange();
  }
}
