import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { verifyLicense } from "../src/main/license-token.js";
import { loadKeys, signLicense } from "../../web-portal/src/security.ts";

describe("desktop ↔ portal license compatibility", () => {
  const dir = mkdtempSync(join(tmpdir(), "reflex-keys-"));
  const keys = loadKeys(dir);
  const now = Math.floor(Date.now() / 1000);
  const claims = { sub: "u1", email: "sam@example.com", plan: "pro" as const, deviceId: randomUUID(), iat: now, exp: now + 3600, iss: "reflex.waspid.com" as const };

  it("accepts a license signed by the portal", () => {
    expect(verifyLicense(signLicense(keys, claims), keys.publicKeyPem)).toMatchObject({ plan: "pro", email: "sam@example.com" });
  });

  it("rejects tampered, expired, or foreign-key licenses", () => {
    const token = signLicense(keys, claims);
    const [, sig] = token.split(".");
    const tampered = Buffer.from(JSON.stringify({ ...claims, plan: "pro", email: "x@example.com" })).toString("base64url") + "." + sig;
    expect(verifyLicense(tampered, keys.publicKeyPem)).toBeNull();
    expect(verifyLicense(signLicense(keys, { ...claims, exp: now - 10 }), keys.publicKeyPem)).toBeNull();
    const other = loadKeys(mkdtempSync(join(tmpdir(), "reflex-keys2-")));
    expect(verifyLicense(token, other.publicKeyPem)).toBeNull();
    rmSync(dir, { recursive: true, force: true });
  });
});
